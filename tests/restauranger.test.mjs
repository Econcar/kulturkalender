// Restaurangdelen, 2026-12-05: OSM-taggarna till rader, gränserna till
// stadsdelar, utdraget till element, och sidans filter.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  KÖK, adress, byggOmråde, cuisineTaggar, förSidan, inuti, kortnamn, köken, platsFör, restaurangRad,
  webbplats, ärRestaurang,
} from '../lib/restauranger.mjs';
import { läsElement, läsUtdrag, mittpunkt } from '../scanner/restauranger/osm.mjs';
import { FRÅGA, hämtaUtdrag, områdenUr, raderUr, svaretsRader } from '../scanner/restauranger/run.mjs';
import {
  filtrera, kartlänk, kökMedAntal, läsFilter, platsText, platsträd, skrivFilter, uppdaterad, öppettider,
} from '../public/krog.js';

// --- Typ av mat -------------------------------------------------------------

test('köken: kartans cuisine till sidans typer, i sidans ordning', () => {
  assert.deepEqual(köken({ cuisine: 'pizza;italian' }), ['Italienskt', 'Pizza']);
  assert.deepEqual(köken({ cuisine: 'Sushi; Ramen' }), ['Sushi & japanskt']);
  assert.deepEqual(köken({ cuisine: 'steak house' }), ['Kött & grill']);
  assert.deepEqual(köken({ cuisine: 'regional' }), ['Svenskt & husman']);
  // Okända taggar ger ingen typ - de står kvar i tags.
  assert.deepEqual(köken({ cuisine: 'okänd_sort' }), []);
  assert.deepEqual(köken({}), []);
});

test('köken: vegetariskt bara när hela menyn är det', () => {
  assert.deepEqual(köken({ cuisine: 'indian', 'diet:vegetarian': 'only' }), ['Indiskt & nepalesiskt', 'Vegetariskt']);
  assert.deepEqual(köken({ cuisine: 'indian', 'diet:vegetarian': 'yes' }), ['Indiskt & nepalesiskt']);
  assert.deepEqual(köken({ 'diet:vegan': 'only' }), ['Vegetariskt']);
});

test('köken: varje tagg pekar på typer som finns', () => {
  const etiketter = new Set(KÖK.map(([e]) => e));
  assert.equal(etiketter.size, KÖK.length, 'två typer med samma namn');
  for (const tagg of ['pizza', 'sushi', 'italian', 'indian', 'asian', 'japanese', 'burger', 'thai', 'regional',
    'chinese', 'pasta', 'greek', 'kebab', 'salad', 'lebanese', 'swedish', 'ramen', 'french', 'vietnamese', 'tapas',
    'korean', 'international', 'persian', 'steak_house', 'american', 'fine_dining']) {
    assert.ok(köken({ cuisine: tagg }).length, `${tagg} - en av de vanligaste i Stockholm - ger ingen typ`);
  }
  assert.deepEqual(cuisineTaggar(' Italian ; pizza,Fish and chips'), ['italian', 'pizza', 'fish_and_chips']);
});

// --- Gränserna --------------------------------------------------------------

const ruta = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];

test('område: punkt i polygon, också med hål och gränsen i flera delar', () => {
  const hel = byggOmråde({ namn: 'A', nivå: 9, vägar: [ruta(0, 0, 10, 10)] });
  assert.ok(hel.sluten);
  assert.ok(inuti(hel, 5, 5));
  assert.ok(!inuti(hel, 11, 5));

  // Samma ruta i två delar, ingen av dem sluten för sig.
  const delad = byggOmråde({ namn: 'B', nivå: 9, vägar: [[[0, 0], [10, 0], [10, 10]], [[10, 10], [0, 10], [0, 0]]] });
  assert.ok(delad.sluten);
  assert.ok(inuti(delad, 5, 5));

  // Ett hål: en sjö mitt i stadsdelen.
  const medHål = byggOmråde({ namn: 'C', nivå: 9, vägar: [ruta(0, 0, 10, 10), ruta(4, 4, 6, 6)] });
  assert.ok(inuti(medHål, 2, 2));
  assert.ok(!inuti(medHål, 5, 5));

  // En del saknas - gränsen skars av vid utdragets kant.
  const öppen = byggOmråde({ namn: 'D', nivå: 9, vägar: [[[0, 0], [10, 0], [10, 10]]] });
  assert.ok(!öppen.sluten);
});

test('kortnamn: genitivet bort', () => {
  assert.equal(kortnamn('Södermalms stadsdelsområde'), 'Södermalm');
  assert.equal(kortnamn('Norra innerstadens stadsdelsområde'), 'Norra innerstaden');
  assert.equal(kortnamn('Enskede-Årsta-Vantörs stadsdelsområde'), 'Enskede-Årsta-Vantör');
  assert.equal(kortnamn('Bromma stadsdelsområde'), 'Bromma');
  assert.equal(kortnamn('Järva stadsdelsområde'), 'Järva');
  assert.equal(kortnamn('Hornstull'), 'Hornstull');
  assert.equal(kortnamn(null), null);
});

// Kommunen är rutan 18.0-18.2 × 59.3-59.4. Västra halvan är Södermalm, östra
// Farsta. Hornstull är en stadsdelsgräns i västra hörnet; Farsta har inga
// stadsdelsgränser, bara förorter som punkter.
const OMRÅDEN = {
  kommun: byggOmråde({ namn: 'Stockholms kommun', nivå: 7, vägar: [ruta(18.0, 59.3, 18.2, 59.4)] }),
  nivå9: [
    byggOmråde({ namn: 'Södermalms stadsdelsområde', nivå: 9, vägar: [ruta(18.0, 59.3, 18.1, 59.4)] }),
    byggOmråde({ namn: 'Farsta stadsdelsområde', nivå: 9, vägar: [ruta(18.1, 59.3, 18.2, 59.4)] }),
  ],
  nivå10: [byggOmråde({ namn: 'Hornstull', nivå: 10, vägar: [ruta(18.0, 59.3, 18.05, 59.35)] })],
  förorter: [
    { namn: 'Hökarängen', lat: 59.35, lng: 18.13 },
    // Ligger i Södermalm - ska aldrig ges en krog i Farsta, hur nära den än är.
    { namn: 'Fel sida', lat: 59.35, lng: 18.099 },
  ],
};

test('platsFör: stadsdelsgränsen först, sedan närmaste förort, sist området', () => {
  assert.deepEqual(platsFör({ lat: 59.32, lng: 18.02 }, OMRÅDEN), { stadsdel: 'Hornstull', omrade: 'Södermalm' });
  assert.deepEqual(platsFör({ lat: 59.351, lng: 18.14 }, OMRÅDEN), { stadsdel: 'Hökarängen', omrade: 'Farsta' });
  // Utan stadsdelsgräns och utan förort inom 2,5 km: områdets namn.
  assert.deepEqual(platsFör({ lat: 59.38, lng: 18.06 }, OMRÅDEN), { stadsdel: 'Södermalm', omrade: 'Södermalm' });
  // Förorten på andra sidan gränsen räknas inte, fast den ligger närmast.
  assert.deepEqual(platsFör({ lat: 59.35, lng: 18.101 }, OMRÅDEN), { stadsdel: 'Hökarängen', omrade: 'Farsta' });
  // Utanför kommunen.
  assert.equal(platsFör({ lat: 59.35, lng: 18.3 }, OMRÅDEN), null);
});

test('platsFör: kommunens eget stadsdelsområde före en grannkommuns kommundel', () => {
  const omr = {
    nivå9: [
      byggOmråde({ namn: 'Hagalund', nivå: 9, vägar: [ruta(0, 0, 10, 10)] }),
      byggOmråde({ namn: 'Bromma stadsdelsområde', nivå: 9, vägar: [ruta(0, 0, 10, 10)] }),
    ],
  };
  assert.equal(platsFör({ lat: 5, lng: 5 }, omr).omrade, 'Bromma');
});

// --- Raden ------------------------------------------------------------------

test('restaurangRad: kartans element till tabellens form', () => {
  const tags = {
    amenity: 'restaurant', name: 'Pelikan', cuisine: 'swedish', 'addr:street': 'Blekingegatan',
    'addr:housenumber': '40', website: 'pelikan.se', opening_hours: 'Mo-Su 16:00-24:00',
  };
  const rad = restaurangRad({ type: 'node', id: 123, lat: 59.3087123456, lon: 18.0784987654, tags },
    { stadsdel: 'Södermalm', omrade: 'Södermalm' });
  assert.deepEqual(rad, {
    osm_id: 'node/123',
    name: 'Pelikan',
    lat: 59.308712,
    lng: 18.078499,
    stadsdel: 'Södermalm',
    omrade: 'Södermalm',
    kok: ['Svenskt & husman'],
    address: 'Blekingegatan 40',
    website: 'https://pelikan.se/',
    opening_hours: 'Mo-Su 16:00-24:00',
    tags,
  });
});

test('restaurangRad: utanför kommunen, utan namn eller stängd blir ingen rad', () => {
  const plats = { stadsdel: 'X', omrade: 'X' };
  const el = (tags) => ({ type: 'node', id: 1, lat: 59.3, lon: 18, tags: { amenity: 'restaurant', name: 'Krog', ...tags } });
  assert.ok(restaurangRad(el({}), plats));
  assert.equal(restaurangRad(el({}), null), null);
  assert.equal(restaurangRad(el({ name: '  ' }), plats), null);
  assert.equal(restaurangRad(el({ disused: 'yes' }), plats), null);
  assert.equal(restaurangRad(el({ opening_hours: 'closed' }), plats), null);
  assert.equal(restaurangRad(el({ amenity: 'cafe' }), plats), null);
  assert.ok(!ärRestaurang({ amenity: 'fast_food' }));
});

test('adress och webbplats', () => {
  assert.equal(adress({ 'addr:street': 'Götgatan' }), 'Götgatan');
  assert.equal(adress({ 'addr:housenumber': '12' }), null);
  assert.equal(webbplats({ 'contact:website': 'http://exempel.se/meny' }), 'http://exempel.se/meny');
  assert.equal(webbplats({ website: 'www.exempel.se' }), 'https://www.exempel.se/');
  assert.equal(webbplats({ website: 'inte en adress med mellanslag' }), null);
  assert.equal(webbplats({}), null);
});

test('förSidan: bara de som setts nyligen, bara sidans fält', () => {
  const nu = new Date('2026-12-05T12:00:00Z');
  const rad = (osm_id, last_seen_at) => ({ osm_id, name: osm_id, lat: 1, lng: 2, kok: [], tags: { x: 1 }, last_seen_at });
  const { updated_at, restaurants } = förSidan([
    rad('node/2', '2026-11-30T05:00:00Z'),
    rad('node/1', '2026-12-01T05:00:00Z'),
    rad('node/3', '2026-10-01T05:00:00Z'), // försvann ur kartan i oktober
  ], nu);
  const ikartan = restaurants.filter((r) => !r.osm_id.startsWith('egen/'));
  assert.deepEqual(ikartan.map((r) => r.osm_id), ['node/1', 'node/2']);
  assert.deepEqual(ikartan[0].utmarkelser, []);
  // Guidens krogar som saknas i kartan följer med - se tests/krogbetyg.test.mjs.
  assert.ok(restaurants.some((r) => r.osm_id === 'egen/etoile'));
  assert.equal(updated_at, '2026-12-01T05:00:00Z');
  assert.equal(ikartan[0].tags, undefined);
  assert.equal(ikartan[0].stadsdel, null);
});

// --- Utdraget ---------------------------------------------------------------

// Ett utdrag i osmiums form: ett element per rad, noder, vägar, relationer.
const UTDRAG = `<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="osmium/1.16.0">
  <bounds minlat="59.1" minlon="17.54" maxlat="59.57" maxlon="18.56"/>
  <node id="1" version="1" lat="59.3" lon="18.0"/>
  <node id="2" version="1" lat="59.3" lon="18.2"/>
  <node id="3" version="1" lat="59.4" lon="18.2"/>
  <node id="4" version="1" lat="59.4" lon="18.0"/>
  <node id="10" version="3" lat="59.32" lon="18.05">
    <tag k="amenity" v="restaurant"/>
    <tag k="name" v="Pelikan &amp; Co"/>
    <tag k="cuisine" v="swedish"/>
  </node>
  <node id="11" version="1" lat="59.5" lon="18.5">
    <tag k="amenity" v="restaurant"/>
    <tag k="name" v="Utanför"/>
  </node>
  <node id="12" version="1" lat="59.36" lon="18.12">
    <tag k="place" v="suburb"/>
    <tag k="name" v="Hökarängen"/>
  </node>
  <node id="20" version="1" lat="59.36" lon="18.1"/>
  <node id="21" version="1" lat="59.36" lon="18.12"/>
  <node id="22" version="1" lat="59.38" lon="18.12"/>
  <node id="23" version="1" lat="59.38" lon="18.1"/>
  <way id="100" version="1">
    <nd ref="1"/>
    <nd ref="2"/>
    <nd ref="3"/>
  </way>
  <way id="101" version="1">
    <nd ref="3"/>
    <nd ref="4"/>
    <nd ref="1"/>
  </way>
  <way id="200" version="1">
    <nd ref="20"/>
    <nd ref="21"/>
    <nd ref="22"/>
    <nd ref="23"/>
    <nd ref="20"/>
    <tag k="amenity" v="restaurant"/>
    <tag k="name" v="Saluhallen"/>
    <tag k="cuisine" v="fish"/>
  </way>
  <relation id="300" version="1">
    <member type="way" ref="100" role="outer"/>
    <member type="way" ref="101" role="outer"/>
    <member type="node" ref="4" role="admin_centre"/>
    <tag k="admin_level" v="7"/>
    <tag k="boundary" v="administrative"/>
    <tag k="name" v="Stockholms kommun"/>
  </relation>
  <relation id="301" version="1">
    <member type="way" ref="100" role="outer"/>
    <member type="way" ref="101" role="outer"/>
    <tag k="admin_level" v="9"/>
    <tag k="boundary" v="administrative"/>
    <tag k="name" v="Farsta stadsdelsområde"/>
  </relation>
</osm>`.split('\n');

test('läsElement: element, taggar med entiteter och självstängda noder', async () => {
  const element = [];
  await läsElement(UTDRAG, { påElement: (el) => element.push(el) });
  const pelikan = element.find((e) => e.id === 10);
  assert.equal(pelikan.tags.name, 'Pelikan & Co');
  assert.equal(pelikan.lat, 59.32);
  assert.deepEqual(element.find((e) => e.id === 1), { type: 'node', id: 1, tags: {}, lat: 59.3, lon: 18 });
  assert.deepEqual(element.find((e) => e.id === 100).nds, [1, 2, 3]);
  assert.deepEqual(element.find((e) => e.id === 300).members[2], { type: 'node', ref: 4, role: 'admin_centre' });

  const koordinater = [];
  await läsElement(UTDRAG, { typer: ['node'], nod: (id, lat, lon) => koordinater.push([id, lat, lon]) });
  assert.equal(koordinater.length, 11);
  assert.deepEqual(koordinater[0], [1, 59.3, 18]);
});

test('läsUtdrag och raderUr: hela vägen från fil till rader', async () => {
  const omgångar = [];
  const utdrag = await läsUtdrag((n) => {
    omgångar.push(n);
    return UTDRAG;
  });
  assert.deepEqual(omgångar, [1, 2, 3]);
  assert.equal(utdrag.gränser.length, 2);
  assert.deepEqual(utdrag.förorter, [{ namn: 'Hökarängen', lat: 59.36, lng: 18.12 }]);

  const saluhallen = utdrag.restauranger.find((r) => r.id === 200);
  assert.ok(Math.abs(saluhallen.lat - 59.37) < 1e-9);
  assert.ok(Math.abs(saluhallen.lon - 18.11) < 1e-9);

  // Saluhallen ligger 1,2 km från förorten och får den. Pelikan ligger 4 km
  // bort och får områdets namn. Restaurangen utanför kommunen kommer inte med.
  const rader = raderUr(utdrag, { minst: 1 });
  assert.deepEqual(rader.map((r) => [r.osm_id, r.name, r.stadsdel, r.omrade, r.kok.join()]), [
    ['node/10', 'Pelikan & Co', 'Farsta', 'Farsta', 'Svenskt & husman'],
    ['way/200', 'Saluhallen', 'Hökarängen', 'Farsta', 'Fisk & skaldjur'],
  ]);
});

test('raderUr: ett trasigt utdrag skriver ingenting', async () => {
  const utdrag = await läsUtdrag(() => UTDRAG);
  assert.throws(() => raderUr(utdrag), /bara 2 restauranger.*minst 1000/);
  assert.throws(() => områdenUr([]), /Stockholms kommun saknas/);
  assert.throws(
    () => områdenUr([{ namn: 'Stockholms kommun', nivå: 7, vägar: [[[18, 59.3], [18.2, 59.3]]] }]),
    /ofullständig/,
  );
});

// private.coffee och kumi.systems svarade så här 2026-12-06 - med status 200.
const FELSIDA = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
<head><title>OSM3S Response</title></head>
<body>
<p><strong style="color:#FF0000">Error</strong>: runtime error: open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base Unix_Socket::7 </p>
</body>
</html>`;

test('svaretsRader: ett utdrag blir rader, en felsida eller ett avbrott ett fel', () => {
  assert.equal(svaretsRader(UTDRAG.join('\n')).length, UTDRAG.length);
  assert.throws(() => svaretsRader(FELSIDA), /servern svarade med ett fel: runtime error: open64/);
  assert.throws(() => svaretsRader(''), /inget OSM-utdrag/);
  const avbrutet = '<?xml version="1.0"?>\n<osm version="0.6">\n<remark> runtime error: Query timed out in "query" </remark>\n</osm>';
  assert.throws(() => svaretsRader(avbrutet), /Overpass avbröt: runtime error: Query timed out/);
});

test('hämtaUtdrag: nästa server när en säger nej, svarar fel eller inte svarar', async () => {
  const frågade = [];
  const rader = await hämtaUtdrag({
    servrar: ['https://a.example/api/interpreter', 'https://b.example/api/interpreter',
      'https://c.example/api/interpreter', 'https://d.example/api/interpreter'],
    robotsOk: async (url) => !url.startsWith('https://a.'),
    hämta: async (url, init) => {
      frågade.push(url);
      assert.equal(init.method, 'POST');
      assert.equal(new URLSearchParams(init.body).get('data'), FRÅGA);
      if (url.startsWith('https://b.')) return { text: async () => FELSIDA };
      if (url.startsWith('https://c.')) throw new Error('HTTP 504');
      return { text: async () => UTDRAG.join('\n') };
    },
  });
  // a frågas aldrig: robots.txt säger nej.
  assert.deepEqual(frågade.map((u) => new URL(u).host), ['b.example', 'c.example', 'd.example']);
  assert.equal(rader.length, UTDRAG.length);

  await assert.rejects(
    hämtaUtdrag({ servrar: ['https://b.example/x'], robotsOk: async () => true, hämta: async () => ({ text: async () => FELSIDA }) }),
    /ingen Overpass-server gav ett utdrag \(b\.example: servern svarade med ett fel/,
  );
});

test('frågan: inte overpass-api.de, vars robots.txt förbjuder /api/', async () => {
  const { SERVRAR } = await import('../scanner/restauranger/run.mjs');
  assert.ok(SERVRAR.every((u) => !u.includes('overpass-api.de')));
  assert.match(FRÅGA, /area\["name"="Stockholms kommun"\]\["admin_level"="7"\]/);
});

test('mittpunkt: en sluten byggnads första hörn räknas en gång', () => {
  assert.deepEqual(mittpunkt([[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]), { lon: 1, lat: 1 });
  assert.ok(Number.isNaN(mittpunkt([]).lat));
});

// --- Sidan ------------------------------------------------------------------

const KROGAR = [
  { osm_id: 'node/1', name: 'Thai Kitchen', stadsdel: 'Hornstull', omrade: 'Södermalm', kok: ['Thai'], address: 'Långholmsgatan 1' },
  { osm_id: 'node/2', name: 'Ångbåten', stadsdel: 'Södermalm', omrade: 'Södermalm', kok: ['Svenskt & husman', 'Fisk & skaldjur'] },
  { osm_id: 'node/3', name: 'Bangkok', stadsdel: 'Vasastaden', omrade: 'Norra innerstaden', kok: ['Thai'] },
  { osm_id: 'node/4', name: 'Anonym', stadsdel: 'Vasastaden', omrade: 'Norra innerstaden', kok: [] },
];

test('filtrera: stadsdel, område, typ av mat och sökord, i bokstavsordning', () => {
  const namn = (filter) => filtrera(KROGAR, filter).map((r) => r.name);
  assert.deepEqual(namn({}), ['Anonym', 'Bangkok', 'Thai Kitchen', 'Ångbåten']);
  assert.deepEqual(namn({ plats: 'område:Södermalm' }), ['Thai Kitchen', 'Ångbåten']);
  assert.deepEqual(namn({ plats: 'stadsdel:Hornstull' }), ['Thai Kitchen']);
  assert.deepEqual(namn({ kok: 'Thai' }), ['Bangkok', 'Thai Kitchen']);
  assert.deepEqual(namn({ kok: 'Thai', plats: 'område:Norra innerstaden' }), ['Bangkok']);
  // Varje ord någonstans: typen av mat och stadsdelen.
  assert.deepEqual(namn({ q: 'thai söder' }), ['Thai Kitchen']);
  assert.deepEqual(namn({ q: 'LÅNGHOLMS' }), ['Thai Kitchen']);
  assert.deepEqual(namn({ q: 'fisk' }), ['Ångbåten']);
});

test('platsträd och kökMedAntal', () => {
  assert.deepEqual(platsträd(KROGAR), [
    { område: 'Norra innerstaden', antal: 2, stadsdelar: [{ namn: 'Vasastaden', antal: 2 }] },
    { område: 'Södermalm', antal: 2, stadsdelar: [{ namn: 'Hornstull', antal: 1 }, { namn: 'Södermalm', antal: 1 }] },
  ]);
  assert.deepEqual(kökMedAntal(KROGAR), [
    { kok: 'Thai', antal: 2 },
    { kok: 'Fisk & skaldjur', antal: 1 },
    { kok: 'Svenskt & husman', antal: 1 },
  ]);
});

test('platsText, öppettider och kartlänk', () => {
  assert.equal(platsText(KROGAR[0]), 'Hornstull, Södermalm');
  assert.equal(platsText(KROGAR[1]), 'Södermalm');
  assert.equal(platsText({ omrade: 'Farsta' }), 'Farsta');

  assert.equal(öppettider('Mo-Fr 11:00-22:00; Sa 12:00-23:30; Su off'), 'mån–fre 11–22, lör 12–23.30, sön stängt');
  assert.equal(öppettider('24/7'), 'dygnet runt');
  assert.equal(öppettider('Tu-Sa 17:00-01:00; PH off'), 'tis–lör 17–1, helgdagar stängt');
  assert.equal(öppettider(null), null);

  assert.equal(kartlänk({ lat: 59.3, lng: 18.07 }), 'https://www.openstreetmap.org/?mlat=59.3&mlon=18.07#map=18/59.3/18.07');
});

test('filtren i adressfältet åt båda hållen', () => {
  const filter = { q: 'thai', plats: 'område:Norra innerstaden', kok: 'Fisk & skaldjur', bra: true };
  assert.deepEqual(läsFilter(skrivFilter(filter)), filter);
  assert.equal(skrivFilter({}), '');
  assert.equal(skrivFilter({ q: '  ' }), '');
});

test('uppdaterad: datumet utan år i år, med år annars', () => {
  const nu = new Date('2026-12-05T12:00:00Z');
  assert.equal(uppdaterad('2026-11-30T05:40:00Z', nu), '30 november');
  assert.equal(uppdaterad('2025-11-30T05:40:00Z', nu), '30 november 2025');
  assert.equal(uppdaterad(null, nu), null);
});
