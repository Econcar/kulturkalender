import { allaRader, fail, json, options } from './_shared.js';
import { RESTAURANGFÄLT, aktuellGräns, medUtmärkelser, senast } from '../../lib/restauranger.mjs';

// Restaurangerna, för den fristående restaurangsidan.
//
// Alla på en gång och inga filter i frågan: det är ett par tusen rader, några
// tiotal kilobyte packade, och sidan filtrerar på stadsdel, typ av mat och
// namn i webbläsaren utan att fråga igen. Listan ändras en gång i veckan, så
// den cachas en timme.
//
// Bara de som setts i kartan nyligen - se AKTUELL_DAGAR i lib/restauranger.mjs.
// Samma urval gör förSidan för den lokala förhandsvisningen.
//
// Guidernas utmärkelser ligger i lib/krogbetyg.mjs och läggs på här, med
// medUtmärkelser - de byts när koden byts, inte när kartan hämtas.

export const onRequestOptions = options;

export async function onRequestGet({ env }) {
  try {
    const gräns = aktuellGräns().toISOString();
    const rader = await allaRader(
      env,
      `restaurants?select=${RESTAURANGFÄLT.join(',')},last_seen_at&last_seen_at=gte.${gräns}&order=osm_id.asc`,
    );
    const updated_at = senast(rader);
    const restaurants = medUtmärkelser(rader.map(({ last_seen_at, ...r }) => r));
    return json(
      { generated_at: new Date().toISOString(), updated_at, count: restaurants.length, restaurants },
      { maxAge: 3600 },
    );
  } catch (err) {
    return fail(err.message, 502);
  }
}
