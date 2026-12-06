// Restaurangsidans logik utan DOM: filter, grupperingar och texter. Ligger
// skilt från restauranger.js för att det ska gå att testa med node --test -
// samma uppdelning som api.js och format.js har mot app.js.

/** Hur många kort som ritas innan "Visa fler". */
export const SIDSTORLEK = 50;

const sv = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'sv');

/** Filtren ur adressfältet. plats är "område:Södermalm" eller "stadsdel:Hornstull". */
export function läsFilter(search = '') {
  const p = new URLSearchParams(search);
  return { q: p.get('q') ?? '', plats: p.get('plats') ?? '', kok: p.get('kok') ?? '' };
}

/** Filtren till en frågesträng, tomma utelämnade. */
export function skrivFilter({ q = '', plats = '', kok = '' } = {}) {
  const p = new URLSearchParams();
  if (q.trim()) p.set('q', q.trim());
  if (plats) p.set('plats', plats);
  if (kok) p.set('kok', kok);
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Texten sökrutan prövas mot: namn, plats, adress och typ av mat. */
function sökbar(r) {
  return [r.name, r.stadsdel, r.omrade, r.address, ...(r.kok ?? [])].filter(Boolean).join(' ').toLowerCase();
}

/**
 * Restaurangerna som matchar filtren, i bokstavsordning. Sökningen kräver att
 * varje ord finns någonstans: "thai söder" hittar thairestaurangerna på
 * Södermalm.
 */
export function filtrera(rader, { q = '', plats = '', kok = '' } = {}) {
  const ord = q.toLowerCase().split(/\s+/).filter(Boolean);
  const [platstyp, platsnamn] = plats.includes(':') ? [plats.slice(0, plats.indexOf(':')), plats.slice(plats.indexOf(':') + 1)] : ['', ''];

  return (rader ?? [])
    .filter((r) => {
      if (platstyp === 'område' && r.omrade !== platsnamn) return false;
      if (platstyp === 'stadsdel' && r.stadsdel !== platsnamn) return false;
      if (kok && !(r.kok ?? []).includes(kok)) return false;
      if (!ord.length) return true;
      const text = sökbar(r);
      return ord.every((o) => text.includes(o));
    })
    .sort((a, b) => sv(a.name, b.name) || sv(a.osm_id, b.osm_id));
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
