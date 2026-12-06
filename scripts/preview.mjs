#!/usr/bin/env node
// Lokal utvecklingsserver. `npm run dev`.
//
// Serverar public/ och svarar på /api/events ur data/events.json, som
// `npm run scan:local` fyller. Finns för att Cloudflare Pages inte går att
// köra lokalt utan verktyg vi medvetet inte har beroenden till, och för att
// gränssnittet annars inte går att se förrän Supabase är uppsatt.
//
// Det här är ett titthål, inte en simulering. Det som skiljer mot drift:
//  - urvalet görs av lib/upcoming.mjs i JS, inte av SQL-vyn
//  - ingen cache, inga CORS-huvuden, ingen service worker som mellanhand
// Fälten är däremot desamma, och tests/upcoming.test.mjs vaktar det.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

import { applyFilters, nyheter, passeradeUppsättningar, upcomingEvents, upcomingProductions, venueSummary } from '../lib/upcoming.mjs';
import { FLÖDEN } from '../lib/feeds.mjs';
import { parseFeed } from '../lib/rss.mjs';
import { matchFilmReview, matchReview, matchReviewText, parseReviewUrl, reviewForPage, reviewRow } from '../lib/review-match.mjs';
import { förSidan } from '../lib/restauranger.mjs';

const rot = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC = join(rot, 'public');
const DATA = join(rot, 'data', 'events.json');
const RESTAURANGER = join(rot, 'data', 'restaurants.json');
const PORT = Number(process.env.PORT) || 8788;

const TYPER = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname === '/api/events') return events(url, res);
  if (url.pathname === '/api/venues') return venues(res);
  if (url.pathname === '/api/productions') return productions(url, res);
  if (url.pathname === '/api/news') return news(res);
  if (url.pathname === '/api/reviews') return reviews(res);
  if (url.pathname === '/api/restaurants') return restaurants(res);
  if (url.pathname === '/api/scan') {
    // Knappen startar ett GitHub Actions-jobb, och det gör bara den utrullade
    // Pages Functionen. Ett tydligt svar är bättre än en 404 som ser ut som
    // ett stavfel.
    res.writeHead(501, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      error: 'Skanningsknappen finns bara i drift. Lokalt kör du npm run scan:local i stället.',
    }));
    return;
  }

  if (url.pathname === '/api/health') {
    return json(res, { ok: true, time: new Date().toISOString(), supabase_configured: false });
  }

  await statisk(url, res);
});

/**
 * Nyheterna. Motsvarar functions/api/news.js.
 */
async function news(res) {
  const data = await läsData();
  const kommande = upcomingEvents(data);
  const uppsättningar = upcomingProductions(kommande);
  const gräns = Date.now() - 14 * 86_400_000;

  const källstart = new Map(venueSummary(kommande, { alla: data }).map((h) => [h.slug, h.first_scan_at]));
  const nya = nyheter(uppsättningar, { källstart, dygn: 14 });

  const recensioner = (await recensionsrader(uppsättningar))
    .filter((r) => r.published_at && new Date(r.published_at).getTime() >= gräns)
    .map((r) => reviewForPage(r, uppsättningar));

  json(res, { generated_at: new Date().toISOString(), days: 14, productions: nya, reviews: recensioner });
}

/**
 * Restaurangerna. Motsvarar functions/api/restaurants.js, med samma urval
 * (förSidan). Filen fylls av npm run restauranger:local.
 */
async function restaurants(res) {
  let rader = [];
  try {
    rader = JSON.parse(await readFile(RESTAURANGER, 'utf8'));
  } catch {
    // Ingen fil ännu - sidan säger själv att hämtningen inte har körts.
  }
  const { updated_at, restaurants: lista } = förSidan(rader);
  json(res, { generated_at: new Date().toISOString(), updated_at, count: lista.length, restaurants: lista });
}

/** Recensionerna. Motsvarar functions/api/reviews.js. */
async function reviews(res) {
  const uppsättningar = upcomingProductions(upcomingEvents(await läsData()));
  const recensioner = (await recensionsrader(uppsättningar)).map((r) => reviewForPage(r, uppsättningar));
  json(res, { generated_at: new Date().toISOString(), count: recensioner.length, reviews: recensioner });
}

/**
 * Rader i reviews-tabellens form, matchade mot flödena här och nu.
 *
 * Lokalt finns ingen tabell, så flödena läses på riktigt - det är ju där
 * matchningen kan visa sig vara fel, och en stubbe hade dolt just det. Samma
 * reviewRow som insamlingen använder, så formen är densamma som i drift.
 *
 * Svaret sparas en halvtimme, som i drift. Sidan frågar både /api/news och
 * /api/reviews, och tidningarna ska inte få två anrop per sidladdning.
 */
let recensionscache = { tid: 0, rader: [] };

async function recensionsrader(kommande) {
  if (Date.now() - recensionscache.tid < 30 * 60_000) return recensionscache.rader;

  // Också det som spelats nyss, som insamlingen i drift: en konsert
  // recenseras dagen efter.
  const sedda = new Set(kommande.map((p) => p.production_key));
  const uppsättningar = [
    ...kommande,
    ...passeradeUppsättningar(await läsData()).filter((p) => !sedda.has(p.production_key)),
  ];

  const rader = [];
  for (const [publicist, adress] of FLÖDEN) {
    try {
      const svar = await fetch(adress);
      if (!svar.ok) continue;
      for (const post of parseFeed(await svar.text())) {
        // Adressen först, texten sedan - som insamlingen i drift.
        const träff = (parseReviewUrl(post.url).isReview
          && (matchReview(post, uppsättningar) ?? matchFilmReview(post, uppsättningar)))
          || matchReviewText(post, uppsättningar);
        if (!träff) continue;
        const p = uppsättningar.find((u) => u.production_key === träff.production_key);
        rader.push(reviewRow({ ...post, publisher: publicist }, träff, p));
      }
    } catch {
      // En tidning som inte svarar ska inte dölja resten.
    }
  }
  recensionscache = { tid: Date.now(), rader };
  return rader;
}

/** Uppsättningarna. Motsvarar vyn upcoming_productions. */
async function productions(url, res) {
  const p = url.searchParams;
  let rader = upcomingProductions(upcomingEvents(await läsData()));

  const venue = p.get('venue');
  if (venue) rader = rader.filter((r) => r.venue_slug === venue);

  const category = p.get('category');
  if (category) rader = rader.filter((r) => r.category === category);

  const q = (p.get('q') ?? '').toLowerCase();
  if (q.length >= 2) {
    rader = rader.filter((r) => `${r.title ?? ''} ${r.description ?? ''} ${r.venue ?? ''}`
      .toLowerCase()
      .includes(q));
  }

  // Samma ordning som functions/api/productions.js: scen, sedan start.
  rader = [...rader].sort((a, b) => String(a.venue).localeCompare(String(b.venue), 'sv')
    || String(a.first_at).localeCompare(String(b.first_at))
    || String(a.production_key).localeCompare(String(b.production_key)));

  const limit = Number(p.get('limit')) || 100;
  const offset = Number(p.get('offset')) || 0;
  const träffar = rader.slice(offset, offset + limit);

  json(res, { generated_at: new Date().toISOString(), count: träffar.length, productions: träffar });
}

async function venues(res) {
  // upcomingEvents först: vyn venue_summary räknar bara kommande, inte
  // inställda. Räknar man råraderna får husen med sig hela sin historik.
  const sammanställning = venueSummary(upcomingEvents(await läsData()));
  json(res, {
    generated_at: new Date().toISOString(),
    count: sammanställning.length,
    venues: sammanställning,
  });
}

async function läsData() {
  try {
    return JSON.parse(await readFile(DATA, 'utf8'));
  } catch {
    return [];
  }
}

async function events(url, res) {
  const p = url.searchParams;
  let rader;
  try {
    rader = JSON.parse(await readFile(DATA, 'utf8'));
  } catch {
    // Ingen fil ännu. Tom lista är rätt svar – sidan säger då själv att
    // skannern inte har körts, vilket är precis vad som har hänt.
    return json(res, { generated_at: new Date().toISOString(), count: 0, events: [] });
  }

  const träffar = applyFilters(upcomingEvents(rader), {
    category: p.get('category'),
    venue: p.get('venue'),
    from: p.get('from'),
    to: p.get('to'),
    q: p.get('q'),
    limit: Number(p.get('limit')) || 60,
    offset: Number(p.get('offset')) || 0,
  });

  json(res, { generated_at: new Date().toISOString(), count: träffar.length, events: träffar });
}

async function statisk(url, res) {
  // /restauranger är restauranger.html, som hos Cloudflare Pages.
  const rel = url.pathname === '/' ? '/index.html' : extname(url.pathname) ? url.pathname : `${url.pathname}.html`;
  // normalize + strippade ../ så att en adress inte kan ta sig ur public/.
  const fil = join(PUBLIC, normalize(rel).replace(/^(\.\.[/\\])+/, ''));

  try {
    const kropp = await readFile(fil);
    res.writeHead(200, { 'content-type': TYPER[extname(fil)] ?? 'application/octet-stream' });
    res.end(kropp);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Finns inte');
  }
}

function json(res, kropp) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(kropp));
}

server.listen(PORT, () => {
  console.log(`Kulturkalendern på http://localhost:${PORT}`);
  console.log(`Data ur ${DATA}`);
  console.log('Fyll den med: npm run scan:local');
});
