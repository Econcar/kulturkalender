#!/usr/bin/env node
// Hämtar Stockholms restauranger ur OpenStreetMap och sparar dem i
// restaurants-tabellen.
//
// Körs av .github/workflows/restauranger.yml en gång i veckan, dagen efter
// att BBBike byggt om utdraget. Lokalt:
//
//   npm run restauranger:local               laddar ned och skriver data/restaurants.json
//   node scanner/restauranger/run.mjs --fil X.osm.gz --out data/restaurants.json
//
// Utdraget sparas i systemets tillfälliga mapp och inte i projektet: det är
// 119 MB, och projektmappen ligger i Google Drive.

import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { fetchWithRetry, isAllowedByRobots } from '../../lib/http.mjs';
import { byggOmråde, platsFör, restaurangRad } from '../../lib/restauranger.mjs';
import { createClient } from '../lib/supabase.mjs';
import { läsUtdrag, raderUrFil } from './osm.mjs';

export const UTDRAG = 'https://download.bbbike.org/osm/bbbike/Stockholm/Stockholm.osm.gz';
export const KOMMUN = 'Stockholms kommun';

/**
 * Färre än så här är ett trasigt utdrag och inte en stad som slutat äta ute.
 * 2026-12-05 fanns cirka 2 000 restauranger inom kommunen. Hellre en vecka
 * utan uppdatering än att halva listan märks som stängd.
 */
export const MINST = 1000;

const log = (...delar) => console.log(...delar);
const flagga = (namn) => {
  const i = process.argv.indexOf(namn);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
};

/**
 * Gränserna till områden. Kommunen måste finnas och vara sluten - utan den går
 * det inte att avgöra vad som ligger i Stockholm, och då ska ingenting
 * skrivas. Stadsdelar som inte sluter sig tas bort; deras restauranger får
 * närmaste förort i stället.
 */
export function områdenUr(gränser, { kommunnamn = KOMMUN, log: logg = () => {} } = {}) {
  const områden = gränser.map(byggOmråde);
  const kommun = områden.find((o) => o.nivå === 7 && o.namn === kommunnamn);
  if (!kommun?.sluten) throw new Error(`${kommunnamn} saknas eller är ofullständig i utdraget`);

  const öppna = områden.filter((o) => o.nivå !== 7 && !o.sluten);
  if (öppna.length) logg(`  ofullständiga gränser, hoppas över: ${öppna.map((o) => o.namn).join(', ')}`);

  const slutna = områden.filter((o) => o.sluten);
  return {
    kommun,
    nivå9: slutna.filter((o) => o.nivå === 9),
    nivå10: slutna.filter((o) => o.nivå === 10),
  };
}

/** Utdraget till rader, med plats och typ av mat. */
export function raderUr({ restauranger, gränser, förorter }, { minst = MINST, log: logg = () => {} } = {}) {
  const områden = { ...områdenUr(gränser, { log: logg }), förorter };
  const sedda = new Set();
  const rader = [];
  for (const el of restauranger) {
    const rad = restaurangRad(el, platsFör({ lat: el.lat, lng: el.lon }, områden));
    if (!rad || sedda.has(rad.osm_id)) continue;
    sedda.add(rad.osm_id);
    rader.push(rad);
  }
  if (rader.length < minst) {
    throw new Error(`bara ${rader.length} restauranger i ${KOMMUN} (minst ${minst}) - utdraget ser trasigt ut`);
  }
  return rader;
}

async function laddaNed(url, fil) {
  if (!(await isAllowedByRobots(url))) throw new Error(`robots.txt tillåter inte ${url}`);
  const svar = await fetchWithRetry(url, { timeoutMs: 600_000, retries: 2 });
  await mkdir(dirname(fil), { recursive: true });
  await pipeline(Readable.fromWeb(svar.body), createWriteStream(fil));
}

function rapport(rader) {
  const medKök = rader.filter((r) => r.kok.length).length;
  log(`${rader.length} restauranger i ${KOMMUN}, ${medKök} med typ av mat (${Math.round((100 * medKök) / rader.length)} %).`);
  const per = new Map();
  for (const r of rader) per.set(r.omrade ?? '(inget område)', (per.get(r.omrade ?? '(inget område)') ?? 0) + 1);
  for (const [område, n] of [...per].sort((a, b) => b[1] - a[1])) log(`  ${String(n).padStart(4)}  ${område}`);
}

async function main() {
  const egenFil = flagga('--fil');
  const ut = flagga('--out');
  const fil = egenFil ?? join(tmpdir(), 'kulturkalender', 'Stockholm.osm.gz');

  if (!egenFil) {
    log(`Laddar ned ${UTDRAG} …`);
    await laddaNed(UTDRAG, fil);
  }

  log(`Läser ${fil} …`);
  const start = Date.now();
  const utdrag = await läsUtdrag(() => raderUrFil(fil), { log });
  log(`  klart på ${Math.round((Date.now() - start) / 1000)} s`);

  const rader = raderUr(utdrag, { log });
  rapport(rader);

  if (ut) {
    // Som databasen: last_seen_at sätts vid skrivningen, och en restaurang
    // som fanns i förra filen men inte i den här står kvar med sitt gamla
    // datum - förhandsvisningen ska kunna visa samma urval som sidan.
    const nu = new Date().toISOString();
    let förra = [];
    try {
      förra = JSON.parse(await readFile(ut, 'utf8'));
    } catch {
      // Ingen fil sedan förut.
    }
    const nya = new Set(rader.map((r) => r.osm_id));
    const alla = [
      ...förra.filter((r) => !nya.has(r.osm_id)),
      ...rader.map((r) => ({ ...r, last_seen_at: nu })),
    ];
    await mkdir(dirname(ut), { recursive: true });
    await writeFile(ut, `${JSON.stringify(alla)}\n`);
    log(`Skrivet till ${ut}.`);
  } else {
    const n = await createClient().upsertRestaurants(rader);
    log(`${n} restauranger sparade i databasen.`);
  }

  if (!egenFil) await rm(fil, { force: true });
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scanner/restauranger/run.mjs')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
