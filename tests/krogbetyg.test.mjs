// Guidernas utmärkelser, 2026-12-06: listan i lib/krogbetyg.mjs, hur den
// läggs på kartans krogar, och "Bara bra krogar" på sidan.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { DOLDA, EGNA, MICHELIN, MICHELIN_ÅR, NIVÅER } from '../lib/krogbetyg.mjs';
import { KÖK, RESTAURANGFÄLT, medUtmärkelser, namnnyckel } from '../lib/restauranger.mjs';
import * as krog from '../public/krog.js';

const { NIVÅER: SIDANS_NIVÅER, filtrera, guider, läsFilter, skrivFilter, utmärkelseText, ärBra } = krog;

// --- Listan -----------------------------------------------------------------

test('listan: giltiga id, nivåer och länkar, ingen krog två gånger', () => {
  const id = MICHELIN.map((u) => u.osm_id);
  assert.equal(new Set(id).size, id.length);
  for (const u of MICHELIN) {
    assert.match(u.osm_id, /^(node|way|relation)\/\d+$|^egen\/[a-z0-9-]+$/, u.namn);
    assert.ok(NIVÅER[u.niva], `${u.namn}: okänd nivå ${u.niva}`);
    assert.equal(u.kalla, 'Michelin');
    assert.equal(u.ar, MICHELIN_ÅR);
    assert.match(u.url, /^https:\/\/guide\.michelin\.com\/se\/en\/stockholm-region\/stockholm\/restaurants?\//, u.namn);
  }
});

test('listan: varje egen krog har en utmärkelse och en rad, med sidans alla fält', () => {
  const egnaId = EGNA.map((e) => e.osm_id);
  assert.deepEqual(
    MICHELIN.filter((u) => u.osm_id.startsWith('egen/')).map((u) => u.osm_id).sort(),
    [...egnaId].sort(),
  );
  const kök = new Set(KÖK.map(([namn]) => namn));
  for (const e of EGNA) {
    assert.deepEqual(Object.keys(e).sort(), [...RESTAURANGFÄLT].sort(), e.name);
    assert.ok(e.lat > 59.2 && e.lat < 59.45 && e.lng > 17.75 && e.lng < 18.2, `${e.name} ligger i Stockholm`);
    for (const k of e.kok) assert.ok(kök.has(k), `${e.name}: okänd typ av mat ${k}`);
  }
});

test('listan: de dolda har id och ett datum i rätt form', () => {
  for (const d of DOLDA) {
    assert.match(d.osm_id, /^(node|way|relation)\/\d+$/);
    if (d.från) assert.match(d.från, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(d.varför);
  }
});

test('sidans nivåer är desamma som listans', () => {
  assert.deepEqual(SIDANS_NIVÅER, NIVÅER);
});

// Det lokala utdraget (npm run restauranger:local) finns inte i GitHub, så
// testet körs bara här - och fångar en krog som bytt id eller namn i kartan.
const UTDRAG = new URL('../data/restaurants.json', import.meta.url);
test('listan: id:na pekar på rätt krog i kartan', { skip: !existsSync(UTDRAG) && 'inget lokalt utdrag' }, () => {
  const kartan = new Map(JSON.parse(readFileSync(UTDRAG, 'utf8')).map((r) => [r.osm_id, r]));
  for (const u of MICHELIN.filter((x) => !x.osm_id.startsWith('egen/'))) {
    const r = kartan.get(u.osm_id);
    assert.ok(r, `${u.namn} (${u.osm_id}) finns inte i utdraget`);
    assert.equal(namnnyckel(r.name), namnnyckel(u.namn), `${u.osm_id} heter ${r.name}`);
  }
});

// --- medUtmärkelser ---------------------------------------------------------

const UTM = [
  { osm_id: 'node/1', namn: 'Ett', kalla: 'Michelin', niva: 'Bib Gourmand', ar: 2026, url: 'u1' },
  { osm_id: 'node/1', namn: 'Ett', kalla: 'Michelin', niva: 'en stjärna', ar: 2026, url: 'u1b' },
  { osm_id: 'egen/tva', namn: 'Två', kalla: 'Michelin', niva: 'två stjärnor', ar: 2026, url: 'u2' },
  { osm_id: 'node/9', namn: 'Saknas', kalla: 'Michelin', niva: 'en stjärna', ar: 2026, url: 'u9' },
];
const TVÅ = { osm_id: 'egen/tva', name: 'Två', lat: 59.33, lng: 18.07, kok: [] };
const rad = (osm_id, name, lat = 59.3, lng = 18.0) => ({ osm_id, name, lat, lng, kok: [] });

test('medUtmärkelser: utmärkelserna på rätt rad, bäst först, och tomt för de andra', () => {
  const ut = medUtmärkelser([rad('node/1', 'Ett'), rad('node/2', 'Annan')], { utmärkelser: UTM, egna: [], dolda: [] });
  assert.deepEqual(ut[0].utmarkelser.map((u) => u.niva), ['en stjärna', 'Bib Gourmand']);
  assert.equal(ut[0].utmarkelser[0].namn, undefined);
  assert.equal(ut[0].utmarkelser[0].osm_id, undefined);
  assert.deepEqual(ut[1].utmarkelser, []);
  // En utmärkelse vars krog inte finns ger ingen rad.
  assert.equal(ut.length, 2);
});

test('medUtmärkelser: en egen krog läggs till, utom när kartan har fått den', () => {
  const utan = medUtmärkelser([rad('node/1', 'Ett')], { utmärkelser: UTM, egna: [TVÅ], dolda: [] });
  assert.deepEqual(utan.map((r) => r.osm_id), ['node/1', 'egen/tva']);
  assert.equal(utan[1].utmarkelser[0].niva, 'två stjärnor');

  // I kartan, samma namn med annan stavning, 100 m bort: kartans rad får den.
  const med = medUtmärkelser([rad('node/1', 'Ett'), rad('node/5', 'Restaurang TVÅ', 59.3309, 18.07)], { utmärkelser: UTM, egna: [TVÅ], dolda: [] });
  assert.deepEqual(med.map((r) => r.osm_id), ['node/1', 'node/5']);
  assert.equal(med[1].utmarkelser[0].niva, 'två stjärnor');

  // Samma namn i andra änden av stan är en annan krog.
  const långt = medUtmärkelser([rad('node/5', 'Två', 59.25, 18.07)], { utmärkelser: UTM, egna: [TVÅ], dolda: [] });
  assert.deepEqual(långt.map((r) => r.osm_id), ['node/5', 'egen/tva']);
  assert.deepEqual(långt[0].utmarkelser, []);
});

test('medUtmärkelser: de dolda försvinner, de med datum först från det', () => {
  const dolda = [{ osm_id: 'node/2', varför: 'flyttat' }, { osm_id: 'node/3', från: '2027-01-01', varför: 'stänger' }];
  const rader = [rad('node/1', 'Ett'), rad('node/2', 'Två'), rad('node/3', 'Tre')];
  const id = (nu) => medUtmärkelser(rader, { nu: new Date(nu), utmärkelser: [], egna: [], dolda }).map((r) => r.osm_id);
  assert.deepEqual(id('2026-12-31T12:00:00Z'), ['node/1', 'node/3']);
  assert.deepEqual(id('2027-01-01T12:00:00Z'), ['node/1']);
});

test('namnnyckel: versaler, accenter, "Restaurang" och skiljetecken spelar ingen roll', () => {
  assert.equal(namnnyckel('Restaurang Triton'), 'triton');
  assert.equal(namnnyckel('ergo.'), namnnyckel('Ergo'));
  assert.equal(namnnyckel('Frantzén'), 'frantzen');
  assert.equal(namnnyckel('ADAM ALBIN'), namnnyckel('Adam/Albin'));
});

// --- Sidan ------------------------------------------------------------------

const m = (niva) => ({ kalla: 'Michelin', niva, ar: 2026, url: 'x' });
const KROGAR = [
  { osm_id: 'node/1', name: 'Bistro', omrade: 'Södermalm', stadsdel: 'Södermalm', kok: ['Franskt'], utmarkelser: [m('Bib Gourmand')] },
  { osm_id: 'node/2', name: 'Annan', omrade: 'Södermalm', stadsdel: 'Södermalm', kok: ['Franskt'], utmarkelser: [] },
  { osm_id: 'node/3', name: 'Toppen', omrade: 'Norra innerstaden', stadsdel: 'Norrmalm', kok: ['Fine dining'], utmarkelser: [m('tre stjärnor')] },
  { osm_id: 'node/4', name: 'Allé', omrade: 'Norra innerstaden', stadsdel: 'Norrmalm', kok: ['Fine dining'], utmarkelser: [m('en stjärna')] },
  { osm_id: 'node/5', name: 'Gammal', omrade: 'Södermalm', stadsdel: 'Södermalm', kok: [] },
];

test('Bara bra krogar: bara de med utmärkelse, bäst först, och med de andra filtren', () => {
  const namn = (f) => filtrera(KROGAR, f).map((r) => r.name);
  assert.deepEqual(namn({ bra: true }), ['Toppen', 'Allé', 'Bistro']);
  assert.deepEqual(namn({ bra: true, plats: 'område:Södermalm' }), ['Bistro']);
  assert.deepEqual(namn({ bra: true, kok: 'Fine dining' }), ['Toppen', 'Allé']);
  // Utan filtret: bokstavsordning som förut, och rader utan fältet går bra.
  assert.deepEqual(namn({}), ['Allé', 'Annan', 'Bistro', 'Gammal', 'Toppen']);
  assert.equal(ärBra(KROGAR[4]), false);
});

test('Bara bra krogar i adressfältet', () => {
  assert.equal(läsFilter('?bra=1').bra, true);
  assert.equal(läsFilter('?bra=0').bra, false);
  assert.equal(läsFilter('').bra, false);
  assert.equal(skrivFilter({ bra: true }), '?bra=1');
  assert.equal(skrivFilter({ bra: false }), '');
});

test('märkets text och guiderna i statusraden', () => {
  assert.equal(utmärkelseText(m('tre stjärnor')), 'Michelin ★★★ 2026');
  assert.equal(utmärkelseText(m('Bib Gourmand')), 'Bib Gourmand 2026');
  assert.equal(utmärkelseText({ kalla: 'DN', niva: '4/5' }), '4/5');
  assert.equal(guider(KROGAR), 'Michelinguiden');
  assert.equal(guider([...KROGAR, { utmarkelser: [{ kalla: 'DN' }] }, { utmarkelser: [{ kalla: 'SvD' }] }]), 'Michelinguiden, DN och SvD');
  assert.equal(guider([]), '');
});
