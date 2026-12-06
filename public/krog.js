// Restaurangsidans logik utan DOM: filter, grupperingar och texter. Ligger
// skilt från restauranger.js för att det ska gå att testa med node --test -
// samma uppdelning som api.js och format.js har mot app.js.

/** Hur många kort som ritas innan "Visa fler". */
export const SIDSTORLEK = 50;

const sv = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'sv');

/**
 * Guidernas nivåer, bäst först - samma som NIVÅER i lib/krogbetyg.mjs, som
 * sidan inte kan läsa. tests/restauranger.test.mjs ser att de är lika.
 */
export const NIVÅER = {
  'tre stjärnor': { rang: 1, text: 'Michelin ★★★' },
  'två stjärnor': { rang: 2, text: 'Michelin ★★' },
  'en stjärna': { rang: 3, text: 'Michelin ★' },
  'Bib Gourmand': { rang: 4, text: 'Bib Gourmand' },
};

/**
 * Filtren ur adressfältet. plats är "område:Södermalm" eller
 * "stadsdel:Hornstull"; bra är sant för "Bara bra krogar".
 */
export function läsFilter(search = '') {
  const p = new URLSearchParams(search);
  return { q: p.get('q') ?? '', plats: p.get('plats') ?? '', kok: p.get('kok') ?? '', bra: p.get('bra') === '1' };
}

/** Filtren till en frågesträng, tomma utelämnade. */
export function skrivFilter({ q = '', plats = '', kok = '', bra = false } = {}) {
  const p = new URLSearchParams();
  if (q.trim()) p.set('q', q.trim());
  if (plats) p.set('plats', plats);
  if (kok) p.set('kok', kok);
  if (bra) p.set('bra', '1');
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Texten sökrutan prövas mot: namn, plats, adress och typ av mat. */
function sökbar(r) {
  return [r.name, r.stadsdel, r.omrade, r.address, ...(r.kok ?? [])].filter(Boolean).join(' ').toLowerCase();
}

/** Krogen har en utmärkelse i någon guide. */
export const ärBra = (r) => (r.utmarkelser ?? []).length > 0;

/** Den bästa utmärkelsens rang, 1 för tre stjärnor - eller Infinity. */
export function bästaRang(r) {
  return Math.min(Infinity, ...(r.utmarkelser ?? []).map((u) => NIVÅER[u.niva]?.rang ?? 99));
}

/** "Michelin ★ 2026" - texten på märket. */
export function utmärkelseText(u) {
  return [NIVÅER[u.niva]?.text ?? u.niva, u.ar].filter(Boolean).join(' ');
}

/**
 * Restaurangerna som matchar filtren, i bokstavsordning - med "Bara bra
 * krogar" de bästa först. Sökningen kräver att varje ord finns någonstans:
 * "thai söder" hittar thairestaurangerna på Södermalm.
 */
export function filtrera(rader, { q = '', plats = '', kok = '', bra = false } = {}) {
  const ord = q.toLowerCase().split(/\s+/).filter(Boolean);
  const [platstyp, platsnamn] = plats.includes(':') ? [plats.slice(0, plats.indexOf(':')), plats.slice(plats.indexOf(':') + 1)] : ['', ''];

  return (rader ?? [])
    .filter((r) => {
      if (platstyp === 'område' && r.omrade !== platsnamn) return false;
      if (platstyp === 'stadsdel' && r.stadsdel !== platsnamn) return false;
      if (kok && !(r.kok ?? []).includes(kok)) return false;
      if (bra && !ärBra(r)) return false;
      if (!ord.length) return true;
      const text = sökbar(r);
      return ord.every((o) => text.includes(o));
    })
    .sort((a, b) => (bra ? bästaRang(a) - bästaRang(b) : 0) || sv(a.name, b.name) || sv(a.osm_id, b.osm_id));
}

/**
 * Stadsdelsområdena med sina stadsdelar och antalet restauranger i varje,
 * för rullistan. Båda nivåerna i bokstavsordning.
 */
export function platsträd(rader) {
  const områden = new Map();
  for (const r of rader ?? []) {
    const namn = r.omrade ?? 'Övrigt';
    const o = områden.get(namn) ?? { område: namn, antal: 0, stadsdelar: new Map() };
    o.antal += 1;
    if (r.stadsdel) o.stadsdelar.set(r.stadsdel, (o.stadsdelar.get(r.stadsdel) ?? 0) + 1);
    områden.set(namn, o);
  }
  return [...områden.values()]
    .sort((a, b) => sv(a.område, b.område))
    .map((o) => ({
      område: o.område,
      antal: o.antal,
      stadsdelar: [...o.stadsdelar].map(([namn, antal]) => ({ namn, antal })).sort((a, b) => sv(a.namn, b.namn)),
    }));
}

/** Typerna av mat bland raderna, flest först. */
export function kökMedAntal(rader) {
  const antal = new Map();
  for (const r of rader ?? []) for (const k of r.kok ?? []) antal.set(k, (antal.get(k) ?? 0) + 1);
  return [...antal].map(([kok, n]) => ({ kok, antal: n })).sort((a, b) => b.antal - a.antal || sv(a.kok, b.kok));
}

/**
 * "Michelinguiden" eller "Michelinguiden och DN" - guiderna bland raderna,
 * för texten under filtret.
 */
export function guider(rader) {
  const namn = [...new Set((rader ?? []).flatMap((r) => (r.utmarkelser ?? []).map((u) => u.kalla)))];
  const ord = namn.map((n) => (n === 'Michelin' ? 'Michelinguiden' : n));
  return ord.length > 1 ? `${ord.slice(0, -1).join(', ')} och ${ord.at(-1)}` : (ord[0] ?? '');
}

/** "Hornstull, Södermalm" - eller bara det ena när de är lika eller det andra saknas. */
export function platsText(r) {
  if (r.stadsdel && r.omrade && r.stadsdel !== r.omrade) return `${r.stadsdel}, ${r.omrade}`;
  return r.stadsdel ?? r.omrade ?? '';
}

const DAGAR = { Mo: 'mån', Tu: 'tis', We: 'ons', Th: 'tor', Fr: 'fre', Sa: 'lör', Su: 'sön', PH: 'helgdagar' };

/**
 * Kartans öppettider på svenska: "Mo-Fr 11:00-22:00; Sa 12:00-23:00" blir
 * "mån–fre 11–22, lör 12–23". Det som inte känns igen står kvar som det är -
 * hellre engelska förkortningar än en gissning.
 */
export function öppettider(text) {
  if (!text) return null;
  if (text.trim() === '24/7') return 'dygnet runt';
  return text
    .replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g, (d) => DAGAR[d])
    .replace(/\b(off|closed)\b/gi, 'stängt')
    .replace(/(\d{2}):00\b/g, (_, h) => String(Number(h)))
    .replace(/(\d{2}):(\d{2})/g, (_, h, m) => `${Number(h)}.${m}`)
    .replace(/(?<=[a-zåäö\d])\s*-\s*(?=[a-zåäö\d])/g, '–')
    .replace(/\s*;\s*/g, ', ');
}

/** Platsen på OpenStreetMaps karta. */
export function kartlänk(r) {
  return `https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lng}#map=18/${r.lat}/${r.lng}`;
}

/** "29 november" ur en tidsstämpel, eller null. */
export function uppdaterad(iso, nu = new Date()) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const år = d.getFullYear() === nu.getFullYear() ? undefined : 'numeric';
  return d.toLocaleDateString('sv-SE', { day: 'numeric', month: 'long', year: år, timeZone: 'Europe/Stockholm' });
}
