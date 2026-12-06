// Läser ett OSM-utdrag i XML och plockar ut restaurangerna och gränserna de
// ska sorteras in i.
//
// I drift är utdraget Overpass svar på frågan i run.mjs, runt 1,5 MB. Det
// läses tre gånger, för vad som behövs ur en omgång står först i nästa:
//
//   1. allt  - restauranger (noder, vägar, relationer), förorter och gränser.
//              Vilka vägar gränserna består av står först i relationerna.
//   2. vägar - nodlistorna för gränsernas vägar.
//   3. noder - koordinaterna för de noder vägarna består av.
//
// Omgångarna bryr sig inte om i vilken ordning elementen står, så samma kod
// läser också ett helt utdrag från osmium (.osm.gz, noder först) - då utan att
// hålla mer än det som behövs i minnet.
//
// Tolkningen är radbaserad och inte en XML-parser. Den förutsätter att varje
// element står på egna rader, vilket Overpass, osmium och osmconvert alltid
// skriver - tests/restauranger.test.mjs har ett utdrag i samma form.

import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';

import { decodeEntities } from '../../lib/text.mjs';
import { ärRestaurang } from '../../lib/restauranger.mjs';

const START = /^<(node|way|relation)\s([^>]*?)(\/?)>/;
const TAGG = /^<tag k="([^"]*)" v="([^"]*)"/;
const ND = /^<nd ref="(\d+)"/;
const MEDLEM = /^<member type="(\w+)" ref="(\d+)" role="([^"]*)"/;
const attribut = (text, namn) => new RegExp(`(?:^|\\s)${namn}="([^"]*)"`).exec(text)?.[1];

/** Raderna i en .osm.gz-fil. */
export function raderUrFil(fil) {
  return createInterface({ input: createReadStream(fil).pipe(createGunzip()), crlfDelay: Infinity });
}

/**
 * Anropar påElement med { type, id, lat?, lon?, tags, nds?, members? } för
 * varje element av typerna i typer. rader är vilken asynkron eller vanlig
 * följd av rader som helst.
 *
 * nod(id, lat, lon) är en snabbväg för koordinatomgången: anges den hoppas
 * nodernas taggar över helt, och elementet byggs aldrig.
 */
export async function läsElement(rader, { typer = ['node', 'way', 'relation'], påElement = () => {}, nod = null } = {}) {
  const vill = new Set(typer);
  let el = null;

  for await (const rå of rader) {
    const rad = rå.trimStart();
    if (rad.charCodeAt(0) !== 60) continue; // '<'

    if (el) {
      if (rad.startsWith('<tag ')) {
        const m = TAGG.exec(rad);
        if (m) el.tags[decodeEntities(m[1])] = decodeEntities(m[2]);
        continue;
      }
      if (rad.startsWith('<nd ')) {
        const m = ND.exec(rad);
        if (m && el.nds) el.nds.push(Number(m[1]));
        continue;
      }
      if (rad.startsWith('<member ')) {
        const m = MEDLEM.exec(rad);
        if (m && el.members) el.members.push({ type: m[1], ref: Number(m[2]), role: m[3] });
        continue;
      }
      if (rad.startsWith(`</${el.type}>`)) {
        påElement(el);
        el = null;
        continue;
      }
    }

    const m = START.exec(rad);
    if (!m) continue;
    const [, typ, attr, självstängd] = m;
    if (!vill.has(typ)) {
      el = null;
      continue;
    }

    const id = Number(attribut(attr, 'id'));
    if (typ === 'node' && nod) {
      nod(id, Number(attribut(attr, 'lat')), Number(attribut(attr, 'lon')));
      continue;
    }

    const nytt = { type: typ, id, tags: {} };
    if (typ === 'node') {
      nytt.lat = Number(attribut(attr, 'lat'));
      nytt.lon = Number(attribut(attr, 'lon'));
    }
    if (typ === 'way') nytt.nds = [];
    if (typ === 'relation') nytt.members = [];

    if (självstängd) påElement(nytt);
    else el = nytt;
  }
}

const ärGräns = (t) => t.boundary === 'administrative' && ['7', '9', '10'].includes(t.admin_level) && t.name;

/**
 * Restaurangerna och gränserna ur ett utdrag.
 *
 * källa(omgång) ger raderna för en omgång - en ny läsning av filen varje gång.
 * Returnerar { restauranger, gränser, förorter } där restaurangerna har
 * lat/lon (mittpunkten för vägar och relationer) och gränserna har sina
 * vägar som listor av [lon, lat].
 */
export async function läsUtdrag(källa, { log = () => {} } = {}) {
  const restaurangNoder = [];
  const restaurangVägar = [];
  const restaurangRelationer = [];
  const gränser = [];
  const förorter = [];

  // 1. Allt.
  await läsElement(källa(1), {
    påElement(el) {
      const t = el.tags;
      if (el.type === 'node') {
        if (ärRestaurang(t)) restaurangNoder.push(el);
        else if (t.place === 'suburb' && t.name) förorter.push({ namn: t.name, lat: el.lat, lng: el.lon });
      } else if (el.type === 'way') {
        if (ärRestaurang(t)) restaurangVägar.push(el);
      } else if (ärGräns(t)) {
        gränser.push(el);
      } else if (ärRestaurang(t)) {
        restaurangRelationer.push(el);
      }
    },
  });
  log(`  omgång 1: ${restaurangNoder.length} restauranger som punkter, ${restaurangVägar.length} som byggnader, `
    + `${restaurangRelationer.length} som relationer, ${gränser.length} gränser, ${förorter.length} förorter`);

  // 2. Vägarna i gränserna och i restaurangrelationerna.
  const vägarSomBehövs = new Set();
  for (const r of [...gränser, ...restaurangRelationer]) {
    for (const m of r.members) if (m.type === 'way' && m.role !== 'subarea') vägarSomBehövs.add(m.ref);
  }
  const vägar = new Map();
  await läsElement(källa(2), {
    typer: ['way'],
    påElement(el) {
      if (vägarSomBehövs.has(el.id)) vägar.set(el.id, el.nds);
    },
  });
  log(`  omgång 2: ${vägar.size} av ${vägarSomBehövs.size} gränsvägar`);

  // 3. Koordinaterna.
  const noderSomBehövs = new Set();
  for (const w of restaurangVägar) for (const n of w.nds) noderSomBehövs.add(n);
  for (const nds of vägar.values()) for (const n of nds) noderSomBehövs.add(n);
  const koordinater = new Map();
  await läsElement(källa(3), {
    typer: ['node'],
    nod(id, lat, lon) {
      if (noderSomBehövs.has(id)) koordinater.set(id, [lon, lat]);
    },
  });
  log(`  omgång 3: ${koordinater.size} av ${noderSomBehövs.size} noder`);

  const punkter = (nds) => nds.map((n) => koordinater.get(n)).filter(Boolean);

  const restauranger = [
    ...restaurangNoder,
    ...restaurangVägar.map((w) => ({ ...w, ...mittpunkt(punkter(w.nds)) })),
    ...restaurangRelationer.map((r) => ({
      ...r,
      ...mittpunkt(r.members.filter((m) => m.type === 'way' && m.role !== 'inner')
        .flatMap((m) => punkter(vägar.get(m.ref) ?? []))),
    })),
  ].filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon));

  const gränsdata = gränser.map((r) => ({
    namn: r.tags.name,
    nivå: Number(r.tags.admin_level),
    vägar: r.members
      .filter((m) => m.type === 'way' && m.role !== 'subarea' && vägar.has(m.ref))
      .map((m) => punkter(vägar.get(m.ref))),
  }));

  return { restauranger, gränser: gränsdata, förorter };
}

/**
 * Medelpunkten av en byggnads hörn. Den sista punkten i en sluten väg är
 * densamma som den första och räknas bara en gång.
 */
export function mittpunkt(punkter) {
  const p = punkter.length > 1 && punkter[0][0] === punkter.at(-1)[0] && punkter[0][1] === punkter.at(-1)[1]
    ? punkter.slice(0, -1)
    : punkter;
  if (!p.length) return { lat: NaN, lon: NaN };
  return {
    lon: p.reduce((s, [x]) => s + x, 0) / p.length,
    lat: p.reduce((s, [, y]) => s + y, 0) / p.length,
  };
}
