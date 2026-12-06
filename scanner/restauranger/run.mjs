#!/usr/bin/env node
// Hämtar Stockholms restauranger ur OpenStreetMap och sparar dem i
// restaurants-tabellen.
//
// Körs av .github/workflows/restauranger.yml en gång i veckan. Lokalt:
//
//   npm run restauranger:local                 frågar Overpass, skriver data/restaurants.json
//   node scanner/restauranger/run.mjs --fil X.osm[.gz] --out data/restaurants.json
//
// Källan är en Overpass-server, frågad en gång i veckan med en enda fråga:
// restaurangerna, förorterna och gränserna inom kommunen, med de vägar och
// noder de består av. Svaret är runt 1,5 MB.
//
// Vilka servrar som får frågas avgörs av deras robots.txt, undersökt
// 2026-12-06:
//   overpass-api.de        Disallow: /api/ - frågas inte.
//   BBBikes utdrag         Disallow: /*.gz$, /*.pbf$ och alla andra datafiler.
//                          Var källan i en dag; spärren i skannern stoppade
//                          första körningen.
//   openstreetmap.fr       ingen robots.txt. Svarade på 4 s med dagsfärsk data.
//   private.coffee, kumi   ingen robots.txt. Svarade med en HTML-felsida och
//                          status 200 - svaretsRader känner igen den.
//   maps.mail.ru           robots.txt utan regler. Svarade 504.
// De frågas i den ordningen, och den första som ger ett riktigt utdrag vinner.

import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';

import { fetchWithRetry, isAllowedByRobots } from '../../lib/http.mjs';
import { byggOmråde, platsFör, restaurangRad } from '../../lib/restauranger.mjs';
import { clean } from '../../lib/text.mjs';
import { createClient } from '../lib/supabase.mjs';
import { läsUtdrag, raderUrFil } from './osm.mjs';

export const KOMMUN = 'Stockholms kommun';

export const SERVRAR = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

/**
 * Frågan. `>` tar med det relationerna och vägarna består av - gränsernas
 * vägar och deras noder, byggnadernas hörn - så att läsUtdrag kan räkna fram
 * mittpunkter och stadsdelar ur svaret ensamt. Grannkommunernas kommundelar
 * följer med på köpet och sorteras bort av platsFör.
 */
export const FRÅGA = `[out:xml][timeout:300];
area["name"="${KOMMUN}"]["admin_level"="7"]->.k;
(
  nwr["amenity"="restaurant"](area.k);
  node["place"="suburb"](area.k);
  rel(area.k)["boundary"="administrative"]["admin_level"~"^(9|10)$"];
  rel["name"="${KOMMUN}"]["admin_level"="7"];
)->.a;
(.a; >;);
out body;`;

/**
 * Svaret till rader, eller ett fel som säger vad som gick snett. En server
 * som inte når sin databas svarar 200 med en HTML-sida och felet i en <p>;
 * en fråga som tar för lång tid ger ett utdrag med en <remark>.
 */
export function svaretsRader(text) {
  const början = String(text ?? '').slice(0, 2000);
  if (!/<osm[\s>]/.test(början)) {
    const fel = clean(/Error<\/strong>:([\s\S]*?)<\/p>/.exec(text ?? '')?.[1]);
    throw new Error(fel ? `servern svarade med ett fel: ${fel}` : 'svaret var inget OSM-utdrag');
  }
  const anmärkning = /<remark>([\s\S]*?)<\/remark>/.exec(text);
  if (anmärkning) throw new Error(`Overpass avbröt: ${clean(anmärkning[1])}`);
  return text.split(/\r?\n/);
}

/** Utdraget från den första servern som ger ett, som rader. */
export async function hämtaUtdrag({ servrar = SERVRAR, hämta = fetchWithRetry, robotsOk = isAllowedByRobots, log: logg = () => {} } = {}) {
  const fel = [];
  for (const url of servrar) {
    const värd = new URL(url).host;
    try {
      if (!(await robotsOk(url))) throw new Error('robots.txt tillåter det inte');
      const svar = await hämta(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(FRÅGA)}`,
        timeoutMs: 360_000,
        retries: 1,
      });
      const rader = svaretsRader(await svar.text());
      logg(`  ${värd}: ${rader.length} rader`);
      return rader;
    } catch (err) {
      fel.push(`${värd}: ${err.message}`);
      logg(`  ${värd}: ${err.message}`);
    }
  }
  throw new Error(`ingen Overpass-server gav ett utdrag (${fel.join('; ')})`);
}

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

function rapport(rader) {
  const medKök = rader.filter((r) => r.kok.length).length;
  log(`${rader.length} restauranger i ${KOMMUN}, ${medKök} med typ av mat (${Math.round((100 * medKök) / rader.length)} %).`);
  const per = new Map();
  for (const r of rader) per.set(r.omrade ?? '(inget område)', (per.get(r.omrade ?? '(inget område)') ?? 0) + 1);
  for (const [område, n] of [...per].sort((a, b) => b[1] - a[1])) log(`  ${String(n).padStart(4)}  ${område}`);
}

async function main() {
  const fil = flagga('--fil');
  const ut = flagga('--out');

  const start = Date.now();
  let källa;
  if (fil) {
    log(`Läser ${fil} …`);
    källa = () => (fil.endsWith('.gz') ? raderUrFil(fil) : createInterface({ input: createReadStream(fil), crlfDelay: Infinity }));
  } else {
    log('Frågar Overpass …');
    const rader = await hämtaUtdrag({ log });
    källa = () => rader;
  }
  const utdrag = await läsUtdrag(källa, { log });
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
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scanner/restauranger/run.mjs')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
