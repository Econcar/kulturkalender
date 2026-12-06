// Guidernas utmärkelser för Stockholms restauranger, inlagda för hand.
//
// Restaurangerna kommer ur OpenStreetMap (scanner/restauranger). Den här
// filen säger vilka av dem som är bra, och läggs ovanpå när listan lämnas ut
// - av functions/api/restaurants.js och den lokala förhandsvisningen, med
// medUtmärkelser i lib/restauranger.mjs. Ingenting här skrivs till databasen.
//
// Michelin 2026
// -------------
// Guiden för Stockholm presenterades 1 juni 2026. Michelins webbplats spärrar
// automatiska besök, så listan är sammanställd 2026-12-06 ur andrahandskällor
// - stockholmtourism.org, restaurantstockholm.com, feastjournal.com,
// amitylux.com, Wikipedia och Michelins egna sidor som de syns i sökmotorer -
// och en krog är med bara när flera av dem är överens. Utelämnat: Smak (bara
// en källa), gröna stjärnor (fasas ut) och de rekommenderade utan utmärkelse
// (ingen källa har hela listan).
//
// Nästa guide kommer i juni. Byt då ut MICHELIN och MICHELIN_ÅR och pröva
// sidan lokalt.
//
// Länkarna går till krogens sida i guiden där adressen är känd, annars till
// guidens lista för stjärnkrogar eller Bib Gourmand. Adresserna gissas inte:
// Michelin lägger ibland till ett nummer sist (celeste-1209889).

export const MICHELIN_ÅR = 2026;

const KROG = 'https://guide.michelin.com/se/en/stockholm-region/stockholm/restaurant/';
const STJÄRNLISTAN = 'https://guide.michelin.com/se/en/stockholm-region/stockholm/restaurants/all-starred';
const BIBLISTAN = 'https://guide.michelin.com/se/en/stockholm-region/stockholm/restaurants/bib-gourmand';

/** Nivåerna, bäst först. rang används för sorteringen. */
export const NIVÅER = {
  'tre stjärnor': { rang: 1, text: 'Michelin ★★★' },
  'två stjärnor': { rang: 2, text: 'Michelin ★★' },
  'en stjärna': { rang: 3, text: 'Michelin ★' },
  'Bib Gourmand': { rang: 4, text: 'Bib Gourmand' },
};

const stjärna = (nivå) => (osm_id, namn, sida) => ({
  osm_id, namn, kalla: 'Michelin', niva: nivå, ar: MICHELIN_ÅR, url: sida ? KROG + sida : STJÄRNLISTAN,
});
const tre = stjärna('tre stjärnor');
const två = stjärna('två stjärnor');
const en = stjärna('en stjärna');
const bib = (osm_id, namn, sida) => ({
  osm_id, namn, kalla: 'Michelin', niva: 'Bib Gourmand', ar: MICHELIN_ÅR, url: sida ? KROG + sida : BIBLISTAN,
});

/**
 * Utmärkelserna. osm_id är restaurangens id i kartan, eller "egen/…" för de
 * som saknas där (EGNA nedan). namn står med för läsbarhetens skull och för
 * testet som ser att id:t pekar på rätt krog.
 */
export const MICHELIN = [
  tre('node/6584506985', 'Frantzén', 'frantzen'),

  två('way/34838648', 'AIRA', 'aira'),

  en('node/485959211', 'Operakällaren'),
  en('node/1962273874', 'Ekstedt', 'ekstedt'),
  en('node/3865874043', 'Sushi Sho'),
  en('egen/etoile', 'Etoile', 'etoile'),
  en('egen/celeste', 'Celeste', 'celeste-1209889'),
  en('node/13613006456', 'Dashi', 'dashi'),
  en('node/1670527703', 'Ergo'),
  en('node/2104735590', 'NOUR'),
  en('egen/adam-albin', 'ADAM ALBIN', 'adam-albin'),
  en('egen/seafood-gastro', 'Seafood Gastro', 'seafood-gastro'),

  bib('node/12017343177', 'Allegrine'),
  bib('node/503503211', 'Lilla Ego'),
  bib('node/1258634101', 'Restaurang Triton'),
  bib('node/4061229459', 'Babette'),
  bib('egen/bar-agrikultur', 'Bar Agrikultur', 'bar-agrikultur'),
  bib('node/13360391634', 'Ärla'),
  bib('node/503503251', 'Rolfs kök'),
  bib('node/434482090', 'Matbaren'),
];

/**
 * Krogar i guiden som inte finns i kartan. Platsen är adressens punkt i
 * OpenStreetMap (eller Nominatims, för Skånegatan 79), och stadsdelen är den
 * platsFör ger för punkten - samma som skannern skulle ha gett.
 *
 * Om någon lägger in krogen i kartan tar medUtmärkelser den i stället och
 * hoppar över raden här - se samma i lib/restauranger.mjs.
 */
export const EGNA = [
  {
    osm_id: 'egen/etoile', name: 'Etoile', lat: 59.34952, lng: 18.043758,
    stadsdel: 'Vasastaden', omrade: 'Norra innerstaden', kok: ['Fine dining'],
    address: 'Norra Stationsgatan 51', website: null, opening_hours: null,
  },
  {
    osm_id: 'egen/celeste', name: 'Celeste', lat: 59.316441, lng: 18.057757,
    stadsdel: 'Södermalm', omrade: 'Södermalm', kok: ['Fine dining'],
    address: 'Torkel Knutssonsgatan 24', website: null, opening_hours: null,
  },
  {
    // Flyttade från Östermalm under 2025 och bytte stavning; Michelins
    // "Årets öppning" 2026.
    osm_id: 'egen/adam-albin', name: 'ADAM ALBIN', lat: 59.329805, lng: 18.068782,
    stadsdel: 'Norrmalm', omrade: 'Norra innerstaden', kok: ['Fine dining'],
    address: 'Regeringsgatan 2', website: 'https://adamalbin.se/', opening_hours: null,
  },
  {
    // Inne på Grand Hôtel, som Matbaren - samma punkt.
    osm_id: 'egen/seafood-gastro', name: 'Seafood Gastro', lat: 59.329403, lng: 18.076121,
    stadsdel: 'Norrmalm', omrade: 'Norra innerstaden', kok: ['Fisk & skaldjur'],
    address: 'Södra Blasieholmshamnen 6', website: null, opening_hours: null,
  },
  {
    osm_id: 'egen/bar-agrikultur', name: 'Bar Agrikultur', lat: 59.312831, lng: 18.083171,
    stadsdel: 'Södermalm', omrade: 'Södermalm', kok: ['Svenskt & husman'],
    address: 'Skånegatan 79', website: null, opening_hours: null,
  },
];

/**
 * Krogar i kartan som inte ska visas, med varför. från är dagen de försvinner
 * - utan den gäller det redan. Kartan rättas ofta efter en tid; då kan raden
 * tas bort här.
 */
export const DOLDA = [
  { osm_id: 'node/4256193595', namn: 'Adam/Albin', varför: 'flyttade 2025 till Regeringsgatan 2 (ADAM ALBIN ovan)' },
  { osm_id: 'node/485959211', namn: 'Operakällaren', från: '2027-01-01', varför: 'stänger vid årsskiftet för flera års renovering' },
];
