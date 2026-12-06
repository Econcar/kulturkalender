import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { VERSION } from '../public/version.js';

const rot = join(dirname(fileURLToPath(import.meta.url)), '..');
const läs = (fil) => readFileSync(join(rot, fil), 'utf8');

test('sw.js cachar under samma version som sidfoten visar', () => {
  // Glider de isär visar sidan en version medan cachen bär en annan, och då
  // säger sidfoten inte längre det den finns till för att säga. Det felet ser
  // dessutom ut som något helt annat: "jag pushade men det kom inte ut".
  const träff = /CACHE_VERSION = '([^']+)'/.exec(läs('public/sw.js'));

  assert.ok(träff, 'CACHE_VERSION hittades inte i sw.js');
  assert.equal(träff[1], VERSION);
});

test('versionen ser ut som en version', () => {
  assert.match(VERSION, /^v\d+$/);
});

test('varje modul sidan importerar ligger i skalet', () => {
  // En modul som saknas i skalet fungerar inte utan nät, och det märks inte
  // förrän någon står i tunnelbanan och sidan är tom.
  const sw = läs('public/sw.js');
  const moduler = new Set();

  // Båda sidornas moduler: restaurangsidan har sina egna.
  for (const sida of ['public/app.js', 'public/restauranger.js']) {
    for (const m of läs(sida).matchAll(/from '(\/[\w.-]+\.js)'/g)) moduler.add(m[1]);
  }

  assert.ok(moduler.size > 0, 'hittade inga importer att kontrollera');
  for (const modul of moduler) {
    assert.ok(sw.includes(`'${modul}'`), `${modul} importeras men saknas i sw.js SHELL`);
  }
});

test('skalet pekar inte på filer som inte finns', () => {
  // Receptbokens sidor låg kvar i SHELL långt efter att de raderats. Att
  // cache.add() tar en adress i taget gör att ett sådant fel inte syns –
  // installationen lyckas ändå, med ett hål i skalet.
  const sw = läs('public/sw.js');
  const shell = /const SHELL = \[([\s\S]*?)\];/.exec(sw);
  assert.ok(shell, 'SHELL hittades inte i sw.js');

  const adresser = [...shell[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const undantag = new Set(['/', '/index.html']); // rutter, inte filnamn

  for (const adress of adresser) {
    if (undantag.has(adress)) continue;
    // /restauranger är en sida: Cloudflare Pages serverar restauranger.html
    // under adressen utan ändelse.
    const fil = /\.[a-z]+$/.test(adress) ? adress : `${adress}.html`;
    assert.doesNotThrow(
      () => läs(join('public', fil)),
      `${adress} står i SHELL men finns inte i public/`,
    );
  }
});

test('sidorna startar först när alla variabler på toppnivå finns', () => {
  // init() stod överst i app.js och kör hämta() direkt. När `let hämtning`
  // lades till längre ned kastade varje hämtning ett ReferenceError - inne i
  // ett async-anrop, så det enda som syntes var "Hämtar …" som aldrig gick
  // över. Det stod så i drift i två månader.
  for (const [sida, start] of [['public/app.js', 'init();'], ['public/restauranger.js', 'start();']]) {
    const rader = läs(sida).split(/\r?\n/);
    const anrop = rader.findIndex((r) => r === start);
    assert.ok(anrop !== -1, `${start} hittades inte på toppnivå i ${sida}`);
    const sena = rader.slice(anrop + 1).filter((r) => /^(let|const|var) /.test(r));
    assert.deepEqual(sena, [], `${sida} deklarerar variabler efter ${start}`);
  }
});

test('service workern registreras faktiskt någonstans', () => {
  // Den fanns i ett halvår utan att köras: filen skrevs, testerna vaktade
  // den, README kallade den PWA-skal - men ingenting anropade register().
  // Testerna bevisade att sw.js var konsekvent med sig själv, inte att den
  // användes, och det gjorde felet svårare att se snarare än lättare.
  for (const sida of ['public/app.js', 'public/restauranger.js']) {
    const kod = läs(sida);
    assert.ok(kod.includes('serviceWorker'), `${sida} registrerar inte public/sw.js`);
    assert.ok(kod.includes("register('/sw.js')"), `registreringen i ${sida} pekar inte på /sw.js`);
  }
});
