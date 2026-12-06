// Restaurangsidan. Hämtar alla restauranger en gång från /api/restaurants
// och filtrerar i webbläsaren - listan är ett par tusen rader och ändras en
// gång i veckan. Filtren står i adressfältet, som på kalendersidan, så att en
// sökning går att dela och överlever en omladdning.

import { parseResponse } from '/api.js';
import { SIDSTORLEK, filtrera, kartlänk, kökMedAntal, läsFilter, platsText, platsträd, skrivFilter, uppdaterad, öppettider } from '/krog.js';
import { VERSION } from '/version.js';

const el = {
  meta: document.getElementById('meta'),
  freshness: document.getElementById('freshness'),
  search: document.getElementById('search'),
  plats: document.getElementById('plats'),
  kok: document.getElementById('kok'),
  status: document.getElementById('status'),
  results: document.getElementById('results'),
  more: document.getElementById('more'),
};

const state = { ...läsFilter(location.search), visade: SIDSTORLEK };
let alla = [];

el.meta.textContent = `Sidversion ${VERSION}`;

function status(text, tone = 'ok') {
  el.status.textContent = text;
  el.status.dataset.tone = tone;
}

function sparaFilter() {
  history.replaceState(null, '', `${location.pathname}${skrivFilter(state)}`);
}

// --- Rullistan och knapparna ----------------------------------------------------

function ritaPlatser() {
  const val = [new Option(`Hela Stockholm (${alla.length})`, '')];
  for (const o of platsträd(alla)) {
    const grupp = document.createElement('optgroup');
    grupp.label = o.område;
    grupp.append(new Option(`Hela ${o.område} (${o.antal})`, `område:${o.område}`));
    for (const s of o.stadsdelar) {
      // En stadsdel som heter som sitt område är redan "Hela …".
      if (s.namn === o.område && o.stadsdelar.length === 1) continue;
      grupp.append(new Option(`${s.namn} (${s.antal})`, `stadsdel:${s.namn}`));
    }
    val.push(grupp);
  }
  el.plats.replaceChildren(...val);
  el.plats.value = state.plats;
  // Ett filter i adressen som inte längre finns - en stadsdel utan
  // restauranger - släpps i stället för att ge en tom lista utan förklaring.
  if (el.plats.value !== state.plats) state.plats = '';
}

/**
 * Knapparna för typ av mat, med antal inom vald stadsdel. Ett kök som inte
 * finns där göms inte - det står med noll, så att det syns varför listan blir
 * tom om man väljer det.
 */
function ritaKök() {
  const inomPlats = filtrera(alla, { plats: state.plats });
  const antal = new Map(kökMedAntal(inomPlats).map((k) => [k.kok, k.antal]));
  const kök = kökMedAntal(alla).map((k) => k.kok);

  const knapp = (värde, text) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = text;
    b.setAttribute('aria-pressed', String(state.kok === värde));
    b.addEventListener('click', () => {
      state.kok = state.kok === värde ? '' : värde;
      uppdatera();
    });
    return b;
  };

  el.kok.replaceChildren(
    knapp('', 'Alla'),
    ...kök.map((k) => knapp(k, `${k} ${antal.get(k) ?? 0}`)),
  );
}

// --- Listan ---------------------------------------------------------------------

function kort(r) {
  const li = document.createElement('li');
  li.className = 'card';
  const kropp = document.createElement('div');
  kropp.className = 'cardbody';

  const h2 = document.createElement('h2');
  if (r.website) {
    const a = document.createElement('a');
    a.href = r.website;
    a.rel = 'noopener';
    a.target = '_blank';
    a.textContent = r.name;
    h2.append(a);
  } else {
    h2.textContent = r.name;
  }
  kropp.append(h2);

  const rad = (text) => {
    const p = document.createElement('p');
    p.className = 'facts';
    p.textContent = text;
    kropp.append(p);
  };

  rad([platsText(r), r.address].filter(Boolean).join(' · '));
  if (r.kok?.length) rad(r.kok.join(', '));
  const tider = öppettider(r.opening_hours);
  if (tider) rad(`Öppet ${tider}`);

  const knappar = document.createElement('div');
  knappar.className = 'kortknappar';
  const länk = (href, text) => {
    const a = document.createElement('a');
    a.className = 'ticket';
    a.href = href;
    a.rel = 'noopener';
    a.target = '_blank';
    a.textContent = text;
    knappar.append(a);
  };
  if (r.website) länk(r.website, 'Webbplats');
  länk(kartlänk(r), 'Karta');
  kropp.append(knappar);

  li.append(kropp);
  return li;
}

function ritaLista() {
  const träffar = filtrera(alla, state);
  el.results.replaceChildren(...träffar.slice(0, state.visade).map(kort));
  el.more.hidden = träffar.length <= state.visade;

  if (!träffar.length) {
    status('Inga restauranger matchar. Pröva en annan stadsdel eller ta bort filtret för typ av mat.', 'warn');
  } else {
    status(`${träffar.length} ${träffar.length === 1 ? 'restaurang' : 'restauranger'}`);
  }
}

function uppdatera() {
  state.visade = SIDSTORLEK;
  sparaFilter();
  ritaKök();
  ritaLista();
}

// --- Start ----------------------------------------------------------------------

el.search.value = state.q;
let timer = null;
el.search.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    state.q = el.search.value;
    uppdatera();
  }, 150);
});

el.plats.addEventListener('change', () => {
  state.plats = el.plats.value;
  uppdatera();
});

el.more.addEventListener('click', () => {
  state.visade += SIDSTORLEK;
  ritaLista();
});

async function start() {
  try {
    const data = await parseResponse(await fetch('/api/restaurants'), { nyckel: 'restaurants' });
    alla = data.restaurants;
    const datum = uppdaterad(data.updated_at);
    el.freshness.textContent = datum ? `Hämtat ur OpenStreetMap ${datum}.` : '';
    if (!alla.length) {
      status('Inga restauranger ännu – hämtningen har inte körts.', 'warn');
      return;
    }
    ritaPlatser();
    uppdatera();
  } catch (err) {
    status(`Kunde inte hämta restaurangerna: ${err.message}`, 'error');
  }
}

start();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Utan service worker fungerar sidan ändå, bara inte utan nät.
    });
  });
}
