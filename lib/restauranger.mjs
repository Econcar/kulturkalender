// Restaurangerna: från OpenStreetMaps taggar till en rad i tabellen.
//
// Restaurangdelen är fristående från evenemangen. Den har en egen tabell, en
// egen skanner (scanner/restauranger/) och en egen sida (public/restauranger.html).
// Den här filen är den rena delen, utan Node-API:er: den används av skannern,
// av Pages Functionen och av den lokala förhandsvisningen.
//
// Datan kommer från OpenStreetMap via en Overpass-server som tillåter det i
// sin robots.txt - se scanner/restauranger/run.mjs för vilka som gör det.
// Licensen är ODbL och kräver att källan anges, vilket sidfoten gör.
// Undersökt 2026-12-05: 2 354 restauranger i Stockholmsområdet, varav 58 % har
// en cuisine-tagg. Guiderna (Michelin, White Guide, Falstaff) gick inte att
// läsa automatiskt, och tidningarnas krogrecensioner finns inte i något öppet
// flöde - betygen förs därför in för hand, i lib/krogbetyg.mjs.

import { DOLDA, EGNA, MICHELIN, NIVÅER } from './krogbetyg.mjs';
import { clean } from './text.mjs';

/**
 * Typerna av mat som sidan filtrerar på, med OSM-taggarna som hör till var
 * och en. En restaurang kan hamna i flera ("italian;pizza"). Taggar som inte
 * står här ger ingen typ, men finns kvar i tags och går att lägga till senare
 * utan att något behöver hämtas om.
 *
 * Ordningen är den sidan visar knapparna i.
 */
export const KÖK = [
  ['Svenskt & husman', ['swedish', 'regional', 'local', 'scandinavian', 'nordic', 'husmanskost', 'traditional']],
  ['Fine dining', ['fine_dining']],
  ['Italienskt', ['italian', 'pasta', 'italian_pizza', 'trattoria']],
  ['Pizza', ['pizza', 'italian_pizza']],
  ['Franskt', ['french', 'bistro', 'brasserie']],
  ['Spanskt & tapas', ['spanish', 'tapas', 'basque', 'catalan']],
  ['Grekiskt & medelhav', ['greek', 'mediterranean', 'balkan', 'croatian']],
  ['Övrigt europeiskt', ['german', 'polish', 'russian', 'georgian', 'ukrainian', 'austrian', 'czech', 'hungarian',
    'british', 'irish', 'belgian', 'portuguese', 'danish', 'finnish', 'swiss', 'dutch', 'bavarian', 'armenian']],
  ['Mellanöstern', ['lebanese', 'persian', 'iranian', 'middle_eastern', 'turkish', 'kebab', 'falafel', 'syrian',
    'iraqi', 'afghan', 'kurdish', 'arab', 'arabic', 'israeli', 'shawarma']],
  ['Indiskt & nepalesiskt', ['indian', 'nepalese', 'pakistani', 'sri_lankan', 'bangladeshi', 'himalayan', 'tibetan']],
  ['Thai', ['thai']],
  ['Sushi & japanskt', ['sushi', 'japanese', 'ramen', 'izakaya', 'yakitori', 'poke']],
  ['Kinesiskt', ['chinese', 'dim_sum', 'cantonese', 'sichuan', 'dumplings', 'hot_pot', 'taiwanese']],
  ['Vietnamesiskt', ['vietnamese', 'pho', 'banh_mi']],
  ['Koreanskt', ['korean']],
  ['Övrigt asiatiskt', ['asian', 'noodle', 'malaysian', 'indonesian', 'filipino', 'singaporean', 'cambodian',
    'laotian', 'mongolian', 'burmese']],
  ['Afrikanskt', ['ethiopian', 'eritrean', 'african', 'somali', 'moroccan', 'west_african', 'nigerian']],
  ['Latinamerikanskt', ['mexican', 'tex-mex', 'tex_mex', 'latin_american', 'peruvian', 'brazilian', 'argentinian',
    'colombian', 'chilean', 'venezuelan', 'caribbean', 'cuban', 'tacos', 'burrito']],
  ['Burgare & amerikanskt', ['burger', 'american', 'diner', 'hot_dog', 'chicken', 'fried_chicken', 'wings']],
  ['Kött & grill', ['steak_house', 'barbecue', 'grill', 'meat', 'churrasco', 'steak', 'bbq']],
  ['Fisk & skaldjur', ['fish', 'seafood', 'fish_and_chips', 'oyster']],
  ['Vegetariskt', ['vegetarian', 'vegan']],
  ['Internationellt', ['international', 'fusion', 'european', 'modern', 'modern_european']],
  ['Lunch & café', ['salad', 'sandwich', 'breakfast', 'brunch', 'coffee_shop', 'soup', 'crepe', 'bagel', 'healthy',
    'bowl', 'cafe', 'lunch']],
];

const TAGG_TILL_KÖK = new Map();
for (const [etikett, taggar] of KÖK) {
  for (const tagg of taggar) TAGG_TILL_KÖK.set(tagg, [...(TAGG_TILL_KÖK.get(tagg) ?? []), etikett]);
}

/** "Italian; Pizza" till ['italian', 'pizza']. */
export function cuisineTaggar(värde) {
  return String(värde ?? '')
    .split(/[;,]/)
    .map((t) => t.trim().toLowerCase().replace(/\s+/g, '_'))
    .filter(Boolean);
}

/**
 * Typerna av mat för en restaurang, i KÖK-ordning. diet:vegetarian=only och
 * diet:vegan=only gör den vegetarisk; "yes" betyder bara att det finns något
 * vegetariskt på menyn, och det har de flesta.
 */
export function köken(tags = {}) {
  const valda = new Set();
  for (const tagg of cuisineTaggar(tags.cuisine)) {
    for (const etikett of TAGG_TILL_KÖK.get(tagg) ?? []) valda.add(etikett);
  }
  if (tags['diet:vegetarian'] === 'only' || tags['diet:vegan'] === 'only') valda.add('Vegetariskt');
  return KÖK.map(([etikett]) => etikett).filter((e) => valda.has(e));
}

// --- Stadsdelar -----------------------------------------------------------------

/**
 * Ett område ur kartans gränser: namn, nivå och kanterna som en platt lista
 * [x1, y1, x2, y2, ...] med x = longitud. vägar är gränsens delar, var och en
 * en lista av [lon, lat].
 *
 * Delarna behöver inte sättas ihop till ringar. Punkt-i-polygon räknar hur
 * många kanter en stråle från punkten korsar, och det fungerar på en lös hög
 * kanter så länge de tillsammans sluter sig - också med hål (inner).
 * sluten säger om de gör det: varje ändpunkt ska förekomma ett jämnt antal
 * gånger. En gräns som skurits av vid utdragets kant gör det inte.
 */
export function byggOmråde({ namn, nivå, vägar }) {
  const kanter = [];
  const ändar = new Map();
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];

  for (const väg of vägar) {
    if (väg.length < 2) continue;
    for (const ände of [väg[0], väg.at(-1)]) {
      const k = `${ände[0]},${ände[1]}`;
      ändar.set(k, (ändar.get(k) ?? 0) + 1);
    }
    for (let i = 0; i < väg.length; i += 1) {
      const [x, y] = väg[i];
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      if (i) kanter.push(väg[i - 1][0], väg[i - 1][1], x, y);
    }
  }

  return {
    namn,
    nivå,
    kanter: Float64Array.from(kanter),
    ram: [minX, minY, maxX, maxY],
    sluten: kanter.length > 0 && [...ändar.values()].every((n) => n % 2 === 0),
  };
}

/** Ligger punkten (lon, lat) inom området? */
export function inuti(område, x, y) {
  const [minX, minY, maxX, maxY] = område.ram;
  if (x < minX || x > maxX || y < minY || y > maxY) return false;

  const k = område.kanter;
  let inne = false;
  for (let i = 0; i < k.length; i += 4) {
    const [x1, y1, x2, y2] = [k[i], k[i + 1], k[i + 2], k[i + 3]];
    if ((y1 > y) !== (y2 > y) && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) inne = !inne;
  }
  return inne;
}

/**
 * "Södermalms stadsdelsområde" till "Södermalm". Kartan skriver namnen i
 * genitiv - "Kungsholmens", "Norra innerstadens" - men inte alla: "Bromma
 * stadsdelsområde", "Järva stadsdelsområde". Ett s före ordet är genitivet.
 */
export function kortnamn(namn) {
  if (!namn) return null;
  const m = /^(.*?)\s+stadsdelsområde$/i.exec(namn.trim());
  return m ? m[1].replace(/s$/, '') : namn.trim();
}

/** Avstånd i meter, platt jord - tillräckligt inom en stad. */
export function meter(a, b) {
  const lat = ((a.lat + b.lat) / 2) * (Math.PI / 180);
  const dx = (a.lng - b.lng) * 111_320 * Math.cos(lat);
  const dy = (a.lat - b.lat) * 110_540;
  return Math.hypot(dx, dy);
}

const FÖRORT_MAX_METER = 2500;

/**
 * Stadsdel och stadsdelsområde för en punkt, eller null om punkten ligger
 * utanför kommunen.
 *
 * Stadsdelsområdena (nivå 9) täcker hela kommunen. Stadsdelarna (nivå 10)
 * finns bara för en del av den i kartan: innerstaden och västra och södra
 * ytterstaden. Saknas en stadsdelsgräns tas närmaste förort (place=suburb)
 * inom samma stadsdelsområde - "Farsta", "Hökarängen", "Kista" - så länge den
 * ligger inom 2,5 km. Annars blir stadsdelen stadsdelsområdets namn.
 *
 * Flera nivå 9-områden kan innehålla punkten, för grannkommunernas
 * kommundelar har samma nivå. Kommunens egna, de som heter "... stadsdelsområde",
 * går först.
 */
export function platsFör({ lat, lng }, { kommun = null, nivå9 = [], nivå10 = [], förorter = [] } = {}) {
  if (kommun && !inuti(kommun, lng, lat)) return null;

  const områden = nivå9.filter((o) => inuti(o, lng, lat))
    .sort((a, b) => Number(/stadsdelsområde$/i.test(b.namn)) - Number(/stadsdelsområde$/i.test(a.namn)));
  const område = områden[0] ?? null;

  let stadsdel = nivå10.find((o) => inuti(o, lng, lat))?.namn ?? null;
  if (!stadsdel) {
    let bäst = null;
    for (const f of förorter) {
      if (område && !inuti(område, f.lng, f.lat)) continue;
      const m = meter({ lat, lng }, f);
      if (m <= FÖRORT_MAX_METER && (!bäst || m < bäst.m)) bäst = { namn: f.namn, m };
    }
    stadsdel = bäst?.namn ?? kortnamn(område?.namn);
  }

  return { stadsdel, omrade: kortnamn(område?.namn) };
}

// --- Raden ----------------------------------------------------------------------

/** Är elementet en restaurang som är i drift? */
export function ärRestaurang(tags = {}) {
  if (tags.amenity !== 'restaurant') return false;
  return !['yes', 'closed'].includes(tags.disused) && tags.opening_hours !== 'closed';
}

/** "Götgatan 12", eller null. */
export function adress(tags = {}) {
  const gata = clean(tags['addr:street']);
  if (!gata) return null;
  const nr = clean(tags['addr:housenumber']);
  return nr ? `${gata} ${nr}` : gata;
}

/** Webbplatsen, med https:// om taggen saknar protokoll. */
export function webbplats(tags = {}) {
  const url = clean(tags.website ?? tags['contact:website'] ?? tags.url);
  if (!url) return null;
  const full = /^https?:\/\//i.test(url) ? url : `https://${url.replace(/^\/+/, '')}`;
  try {
    return new URL(full).href;
  } catch {
    return null;
  }
}

const sexDecimaler = (n) => Math.round(n * 1e6) / 1e6;

/**
 * Ett element till en rad i tabellen restaurants, eller null.
 *
 * el är { type, id, lat, lon, tags } - för en way eller relation är lat/lon
 * mittpunkten. plats är det platsFör gav; null betyder utanför kommunen, och
 * då blir det ingen rad. tags sparas hela: tolkningen kan förbättras utan att
 * något behöver hämtas om, samma princip som raw i events.
 */
export function restaurangRad(el, plats) {
  if (!plats || !ärRestaurang(el.tags)) return null;
  const name = clean(el.tags.name ?? el.tags['name:sv']);
  if (!name || !Number.isFinite(el.lat) || !Number.isFinite(el.lon)) return null;

  return {
    osm_id: `${el.type}/${el.id}`,
    name,
    lat: sexDecimaler(el.lat),
    lng: sexDecimaler(el.lon),
    stadsdel: plats.stadsdel,
    omrade: plats.omrade,
    kok: köken(el.tags),
    address: adress(el.tags),
    website: webbplats(el.tags),
    opening_hours: clean(el.tags.opening_hours),
    tags: el.tags,
  };
}

// --- Till sidan -----------------------------------------------------------------

/** Fälten sidan får. tags stannar i databasen. */
export const RESTAURANGFÄLT = ['osm_id', 'name', 'lat', 'lng', 'stadsdel', 'omrade', 'kok', 'address', 'website', 'opening_hours'];

/**
 * En restaurang som inte setts i kartan på så här många dagar räknas som
 * stängd. Utdraget kommer en gång i veckan; tre missade veckor är ett mönster,
 * en missad är en körning som fallerat.
 */
export const AKTUELL_DAGAR = 28;

export const aktuellGräns = (nu = new Date()) => new Date(nu.getTime() - AKTUELL_DAGAR * 86_400_000);

/**
 * Det sidan visar: aktuella restauranger med RESTAURANGFÄLT, och när listan
 * senast hämtades. Samma urval som functions/api/restaurants.js gör i frågan,
 * här för den lokala förhandsvisningen.
 */
export function förSidan(rader, nu = new Date()) {
  const gräns = aktuellGräns(nu).getTime();
  const aktuella = (rader ?? []).filter((r) => new Date(r.last_seen_at).getTime() >= gräns);
  return {
    updated_at: senast(aktuella),
    restaurants: medUtmärkelser(aktuella.map((r) => Object.fromEntries(RESTAURANGFÄLT.map((f) => [f, r[f] ?? null]))), { nu })
      .sort((a, b) => a.osm_id.localeCompare(b.osm_id)),
  };
}

/** "Restaurang Triton" och "TRITON" till "triton" - för att känna igen samma krog. */
export function namnnyckel(namn) {
  return String(namn ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^(restaurang|restaurant)\s+/, '')
    .replace(/[^a-z0-9]/g, '');
}

/** En egen rad räknas som samma krog som en i kartan med samma namn så här nära. */
export const SAMMA_KROG_METER = 250;

/**
 * Raderna som sidan ska visa, med guidernas utmärkelser (lib/krogbetyg.mjs):
 *
 *   - de DOLDA tas bort, från sitt datum om de har ett,
 *   - de EGNA - krogar i guiden som saknas i kartan - läggs till, utom när
 *     kartan har fått en krog med samma namn i närheten; då är det den som
 *     får utmärkelsen,
 *   - varje rad får utmarkelser: [{ kalla, niva, ar, url }], bäst först.
 *
 * Datumet jämförs i UTC, så en dold krog kan försvinna en timme för tidigt.
 */
export function medUtmärkelser(rader, { nu = new Date(), utmärkelser = MICHELIN, egna = EGNA, dolda = DOLDA } = {}) {
  const idag = nu.toISOString().slice(0, 10);
  const borta = new Set(dolda.filter((d) => !d.från || d.från <= idag).map((d) => d.osm_id));
  const kvar = (rader ?? []).filter((r) => !borta.has(r.osm_id));

  const id = new Map();
  const tillagda = [];
  for (const e of egna) {
    const nyckel = namnnyckel(e.name);
    const ikartan = kvar.find((r) => namnnyckel(r.name) === nyckel && meter(r, e) <= SAMMA_KROG_METER);
    if (ikartan) id.set(e.osm_id, ikartan.osm_id);
    else tillagda.push({ ...e });
  }

  const per = new Map();
  for (const { osm_id, namn, ...u } of utmärkelser) {
    const mål = id.get(osm_id) ?? osm_id;
    per.set(mål, [...(per.get(mål) ?? []), u]);
  }
  const rang = (u) => NIVÅER[u.niva]?.rang ?? 99;

  return [...kvar, ...tillagda].map((r) => ({
    ...r,
    utmarkelser: (per.get(r.osm_id) ?? []).sort((a, b) => rang(a) - rang(b)),
  }));
}

/** Senaste last_seen_at bland raderna, eller null. */
export function senast(rader) {
  let max = null;
  for (const r of rader ?? []) if (r.last_seen_at && (!max || r.last_seen_at > max)) max = r.last_seen_at;
  return max;
}
