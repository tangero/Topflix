// České popisy: výběr zdroje, kontrola překladu, rozpočet, opakování a doplnění do odpovědí.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from './d1shim.mjs';
import { attachDescriptions, pickSource, rejectReason, syncDescriptionsStep } from '../../functions/_lib/descriptions.js';
import { onRequest as endpoint } from '../../functions/api/descriptions-sync.js';
import { renderDetailHtml, buildMeta, factsText } from '../../public/detail-view.js';

const MIGRATIONS = ['0001_initial_schema', '0003_multi_ratings_providers', '0004_netflix_catalog_history', '0007_description_translations'].map((n) => `migrations/${n}.sql`);
const NOW = new Date('2026-12-25T12:00:00Z');
const day = (n) => new Date(NOW.getTime() + n * 86400000);
const EN = 'Doozie the dog runs a doghouse with 7 friends and learns how to share his favourite toys.';
const CS = 'Pejsek Doozie se stará o psí boudu se 7 kamarády a učí se dělit o své oblíbené hračky.';
const tr = (lang, overview, region = 'US') => ({ iso_639_1: lang, iso_3166_1: region, data: { overview } });

function setup(rows = [[1, 'series', 'Doozie', 90]]) {
  const db = createD1(MIGRATIONS);
  for (const [id, type, title, rating, desc = 'Popis není k dispozici.'] of rows) {
    db.raw.prepare('INSERT INTO content (tmdb_id, type, title, avg_rating, description, first_seen, last_seen) VALUES (?,?,?,?,?,?,?)')
      .run(id, type, title, rating, desc, '2026-12-01', '2026-12-20');
  }
  return { DB: db, TMDB_API_KEY: 't', ANTHROPIC_API_KEY: 'k' };
}

// tmdb: id -> detail nebo HTTP kód; llm: (tělo požadavku) -> text, HTTP kód nebo objekt odpovědi
function services(tmdb, llm = () => CS) {
  const calls = { tmdb: 0, llm: [] };
  const fetchImpl = async (url, init) => {
    if (String(url).includes('themoviedb')) {
      calls.tmdb++;
      const hit = tmdb[new URL(url).pathname.split('/').pop()];
      return typeof hit === 'number' ? new Response('{}', { status: hit }) : Response.json({ id: 1, overview: '', original_language: 'en', translations: { translations: [] }, ...hit });
    }
    const body = JSON.parse(init.body);
    calls.llm.push(body);
    const out = llm(body);
    if (typeof out === 'number') return Response.json({ error: { type: 'authentication_error' } }, { status: out });
    return Response.json(typeof out === 'object' ? out : {
      stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ popis: out }) }], usage: { input_tokens: 500, output_tokens: 200 }
    });
  };
  return { fetchImpl, calls };
}
const english = { translations: { translations: [tr('en', EN)] } };
const row = (env, id = 1) => env.DB.raw.prepare('SELECT * FROM description_translations WHERE tmdb_id = ?').get(id);

test('source: Czech wins, then English, then the original language, otherwise nothing', () => {
  assert.deepEqual(pickSource({ overview: 'Česky' }), { czech: 'Česky' });
  assert.deepEqual(pickSource({ translations: { translations: [tr('en', 'x'), tr('cs', 'Česky', 'CZ')] } }), { czech: 'Česky' });
  assert.deepEqual(pickSource({ original_language: 'ko', translations: { translations: [tr('ko', '한국어', 'KR'), tr('en', 'UK', 'GB'), tr('en', 'US <b>text</b>')] } }), { lang: 'en', text: 'US btext/b' });
  assert.equal(pickSource({ original_language: 'pt', translations: { translations: [tr('pt', 'Hoje vai ter 𝘂𝗺 𝗱𝗶𝗮… às 5', 'BR')] } }).text, 'Hoje vai ter um dia… às 5');
  assert.equal(pickSource({ original_language: 'ko', translations: { translations: [tr('ko', '한국어', 'KR'), tr('de', 'Deutsch', 'DE')] } }).lang, 'ko');
  assert.equal(pickSource({ original_language: 'ko', translations: { translations: [tr('de', 'Deutsch', 'DE')] } }), null);
});

test('output check rejects bad translations and accepts a good one', () => {
  const source = { lang: 'en', text: EN };
  assert.equal(rejectReason(CS, source), null);
  assert.match(rejectReason(CS.replace('7', '12'), source), /number 12/);
  assert.match(rejectReason(EN + ' ', { ...source }), /not Czech/);
  assert.match(rejectReason('Krátké.', source), /length ratio/);
  assert.match(rejectReason(`${CS} <script>`, source), /markup/);
  assert.match(rejectReason(`Zde je překlad: ${CS}`, source), /comment/);
});

test('a missing description is translated once, stored and attached', async () => {
  const env = setup();
  const { fetchImpl, calls } = services({ 1: english });
  const r = await syncDescriptionsStep(env, { now: NOW, fetchImpl });
  assert.equal(r.translated, 1); assert.equal(r.remaining, 0);
  assert.ok(Math.abs(r.cost_usd - 0.003) < 1e-9);
  assert.equal(calls.llm[0].model, 'claude-sonnet-5-6');
  assert.ok(calls.llm[0].messages[0].content.includes(EN));
  await syncDescriptionsStep(env, { now: day(1), fetchImpl });
  assert.equal(calls.llm.length, 1);

  const items = [{ tmdb_id: 1, type: 'series', description: 'Popis není k dispozici.' }, { tmdb_id: 1, type: 'movie', description: null }, { tmdb_id: 1, type: 'series', description: 'Český z TMDB' }, { tmdb_id: 1, type: 'series' }];
  await attachDescriptions(env.DB, items);
  assert.equal(items[0].description, CS); assert.equal(items[0].description_source, 'machine');
  assert.equal(items[1].description, null);
  assert.deepEqual(items[2], { tmdb_id: 1, type: 'series', description: 'Český z TMDB' });
  assert.equal('description' in items[3], false);
});

test('without a source text nothing is generated', async () => {
  const env = setup();
  const { fetchImpl, calls } = services({ 1: {} });
  assert.equal((await syncDescriptionsStep(env, { now: NOW, fetchImpl })).no_source, 1);
  assert.equal(calls.llm.length, 0);
  assert.equal((await syncDescriptionsStep(env, { now: day(3), fetchImpl })).processed, 0);
  assert.equal((await syncDescriptionsStep(env, { now: day(15), fetchImpl })).processed, 1);
});

test('a Czech text that appears on TMDB later replaces the translation, an unchanged source is not paid again', async () => {
  const env = setup();
  const tmdb = { 1: english };
  const { fetchImpl, calls } = services(tmdb);
  await syncDescriptionsStep(env, { now: NOW, fetchImpl });
  assert.equal((await syncDescriptionsStep(env, { now: day(61), fetchImpl })).unchanged, 1);
  assert.equal(calls.llm.length, 1);
  tmdb[1] = { overview: 'Lidský překlad.' };
  await syncDescriptionsStep(env, { now: day(125), fetchImpl });
  const item = { tmdb_id: 1, type: 'series', description: null };
  await attachDescriptions(env.DB, [item]);
  assert.equal(item.description, 'Lidský překlad.'); assert.equal(item.description_source, undefined);
});

test('a rejected translation shows English, is retried on other days and at most 3 times', async () => {
  const env = setup();
  const { fetchImpl, calls } = services({ 1: english }, () => `${CS} Rok 1999.`);
  for (const d of [0, 0, 1, 2, 3, 4]) await syncDescriptionsStep(env, { now: day(d), fetchImpl });
  assert.equal(calls.llm.length, 3);
  assert.equal(row(env).status, 'failed'); assert.match(row(env).note, /1999/);
  assert.ok(Math.abs(env.DB.raw.prepare('SELECT SUM(usd) s FROM llm_spend').get().s - 3 * 0.003) < 1e-9);
  const item = { tmdb_id: 1, type: 'series', description: null };
  await attachDescriptions(env.DB, [item]);
  assert.equal(item.description, EN); assert.equal(item.description_source, 'en');
});

test('refusals and cut-off answers are failures, not translations', async () => {
  for (const stop_reason of ['refusal', 'max_tokens']) {
    const env = setup();
    const { fetchImpl } = services({ 1: english }, () => ({ stop_reason, content: [{ type: 'text', text: `{"popis":"${CS}"}` }], usage: {} }));
    assert.equal((await syncDescriptionsStep(env, { now: NOW, fetchImpl })).failed, 1);
    assert.match(row(env).note, new RegExp(stop_reason));
  }
});

test('an outage of a service is reported and does not use up an attempt, other titles are saved', async () => {
  const env = setup([[1, 'series', 'A', 90], [2, 'movie', 'B', 80]]);
  const { fetchImpl } = services({ 1: english, 2: { overview: 'Česky.' } }, () => 401);
  const r = await syncDescriptionsStep(env, { now: NOW, fetchImpl });
  assert.match(r.errors[0], /Anthropic 401 authentication_error/);
  assert.equal(row(env, 1), undefined);
  assert.equal(row(env, 2).status, 'czech');
  assert.equal(r.remaining, 1);
});

test('the 30-day budget stops paid calls', async () => {
  const env = { ...setup([[1, 'series', 'A', 90], [2, 'movie', 'B', 80]]), DESCRIPTIONS_BUDGET_USD: '0.047' };
  const { fetchImpl, calls } = services({ 1: english, 2: english });
  await syncDescriptionsStep(env, { now: NOW, limit: 1, fetchImpl });
  const r = await syncDescriptionsStep(env, { now: NOW, limit: 1, fetchImpl });
  assert.match(r.errors[0], /budget/);
  assert.equal(calls.llm.length, 1);
  // po 30 dnech se stará útrata přestane počítat
  assert.equal((await syncDescriptionsStep(env, { now: day(31), limit: 1, fetchImpl })).translated, 1);
});

test('budget 0 turns paid calls off and a dry run counts towards the budget', async () => {
  const { fetchImpl, calls } = services({ 1: english });
  await syncDescriptionsStep({ ...setup(), DESCRIPTIONS_BUDGET_USD: '0' }, { now: NOW, fetchImpl });
  assert.equal(calls.llm.length, 0);
  const env = { ...setup(), DESCRIPTIONS_BUDGET_USD: '0.047' };
  await syncDescriptionsStep(env, { now: NOW, dry: true, fetchImpl });
  assert.match((await syncDescriptionsStep(env, { now: NOW, fetchImpl })).errors[0], /budget/);
});

test('a broken response body does not throw away the other translations', async () => {
  const env = setup([[1, 'series', 'A', 90], [2, 'series', 'B', 80]]);
  const { fetchImpl } = services({ 1: english, 2: english });
  let n = 0;
  const broken = async (url, init) => (String(url).includes('anthropic') && ++n === 2 ? new Response('{"cont', { status: 200 }) : fetchImpl(url, init));
  const r = await syncDescriptionsStep(env, { now: NOW, fetchImpl: broken });
  assert.equal(r.translated, 1); assert.match(r.errors[0], /unreadable response/); assert.equal(r.remaining, 1);
});

test('dry run returns the texts and stores nothing', async () => {
  const env = setup();
  const { fetchImpl } = services({ 1: english });
  const r = await syncDescriptionsStep(env, { now: NOW, dry: true, fetchImpl });
  assert.equal(r.samples[0].translation, CS); assert.equal(r.samples[0].source, EN);
  assert.equal(row(env), undefined);
});

test('endpoint needs the admin key and the API key', async () => {
  const call = (env, auth) => endpoint({ request: new Request('https://x/api/descriptions-sync', { method: 'POST', headers: auth ? { Authorization: 'Bearer a' } : {} }), env });
  const env = { ...setup([]), ADMIN_API_KEY: 'a' };
  assert.equal((await call(env, false)).status, 401);
  assert.equal((await call({ ...env, ANTHROPIC_API_KEY: '' }, true)).status, 500);
  assert.equal((await call(env, true)).status, 200);
});

test('without migration 0007 pages still work', async () => {
  const db = createD1(MIGRATIONS.slice(0, 3));
  const item = { tmdb_id: 1, type: 'movie', description: 'Popis není k dispozici.' };
  await attachDescriptions(db, [item]);
  assert.equal(item.description, null);
});

test('title page: note for a machine translation, facts instead of the placeholder', () => {
  const opts = { shareUrl: 'https://x/', titlePath: () => null };
  const item = { tmdb_id: 1, type: 'series', title: 'Doozie', year: 2026, genre: 'Animovaný', number_of_seasons: 1, number_of_episodes: 7, avg_rating: 90, description: null, streaming_providers: ['netflix'] };
  assert.equal(factsText(item), 'Seriál z roku 2026, 1 řada, 7 dílů. Žánr: Animovaný.');
  assert.match(renderDetailHtml(item, [], [], opts), /1 řada, 7 dílů/);
  assert.equal(buildMeta(item, 'u').description, 'Doozie na Netflixu. Seriál z roku 2026, 1 řada, 7 dílů. Žánr: Animovaný. Hodnocení 90 %.');
  assert.match(buildMeta({ ...item, streaming_providers: ['disney'] }, 'u').description, /^Doozie\. Seriál/);
  assert.equal(buildMeta({ ...item, description: 'Krátký popis filmu.' }, 'u').description, 'Krátký popis filmu.');
  assert.match(buildMeta({ ...item, description: 'slovo '.repeat(40) }, 'u').description, /slovo…$/);
  assert.match(renderDetailHtml({ ...item, description: CS, description_source: 'machine' }, [], [], opts), /Strojový překlad/);
  assert.match(renderDetailHtml({ ...item, description: EN, description_source: 'en' }, [], [], opts), /lang="en"/);
  assert.doesNotMatch(renderDetailHtml({ ...item, description: CS }, [], [], opts), /description-note/);
});
