/**
 * Descriptions Sync - admin endpoint (Cloudflare Pages)
 * Jedna dávka českých popisů pro tituly, které je na TMDB nemají.
 * Cron ji volá opakovaně, dokud remaining není 0.
 *
 * POST /api/descriptions-sync?limit=10
 * POST /api/descriptions-sync?limit=10&dry=1   (přeloží, neuloží a vrátí texty ke kontrole)
 */

import { requireAdminAuth, safeErrorResponse } from '../_lib/auth.js';
import { syncDescriptionsStep } from '../_lib/descriptions.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json' }
});

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authError = requireAdminAuth(request, env);
  if (authError) return authError;
  if (!env.DB || !env.TMDB_API_KEY || !env.ANTHROPIC_API_KEY) {
    return json({ error: 'Server configuration error (DB, TMDB_API_KEY, ANTHROPIC_API_KEY)' }, 500);
  }

  try {
    const url = new URL(request.url);
    const limit = Math.max(1, Math.min(parseInt(url.searchParams.get('limit') || '10', 10) || 10, 20));
    const result = await syncDescriptionsStep(env, { limit, dry: url.searchParams.get('dry') === '1' });
    // Hotové překlady jsou uložené i při chybě. Stav 502 ukáže výpadek služby nebo vyčerpaný rozpočet v cronu.
    if (result.errors.length) return json({ error: result.errors[0], ...result }, 502);
    return json(result);
  } catch (error) {
    return safeErrorResponse(error);
  }
}
