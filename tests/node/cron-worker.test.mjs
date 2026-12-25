// Cron worker: chyba jedné části označí celý běh za neúspěšný, ostatní části ale doběhnou.
import test from 'node:test';
import assert from 'node:assert/strict';
import cron from '../../workers/cron.js';

async function runCron(override = () => null, env = { ADMIN_API_KEY: 'k' }) {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const { pathname, search } = new URL(url);
    calls.push(pathname + search);
    return override(pathname + search) || Response.json({ movies: [], series: [], done: true, remaining: 0, weeks: 1 });
  };
  try {
    return { calls, result: await cron.scheduled({}, env, {}), error: null };
  } catch (error) {
    return { calls, result: null, error };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test('cron: a clean run succeeds', async () => {
  const { error, result } = await runCron();
  assert.equal(error, null);
  assert.deepEqual(result.errors, []);
});

test('cron: a rejected admin key fails the run, every part is still tried', async () => {
  const { error, calls } = await runCron((path) => (/sync/.test(path) ? Response.json({ error: 'Unauthorized' }, { status: 401 }) : null));
  assert.match(error.message, /netflix-catalog-sync.*401/);
  assert.match(error.message, /netflix-ids-sync.*401/);
  assert.match(error.message, /top10-history-sync.*401/);
  assert.ok(calls.some((path) => path.startsWith('/api/top10-history-sync')));
});

test('cron: a missing admin key fails the run', async () => {
  const { error } = await runCron(undefined, {});
  assert.match(error.message, /ADMIN_API_KEY missing/);
});

test('cron: films that never finish fail the run, series and details are still synced', async () => {
  const { error, calls } = await runCron((path) => (path.includes('type=movie') ? Response.json({ done: false }) : null));
  assert.match(error.message, /catalog movie not finished/);
  assert.ok(calls.some((path) => path.includes('type=series')));
  assert.ok(calls.some((path) => path.includes('action=enrich')));
});
