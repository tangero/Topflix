/**
 * Detail API - Cloudflare Pages Function
 * Returns full detail for a single content item with similar titles
 */

import { createDatabase } from '../_lib/database.js';
import { gapStart } from '../_lib/netflix-catalog.js';

function getCorsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

export async function getCatalogItem(DB, tmdbId, type) {
  try {
    const row = await DB.prepare(`
      SELECT tmdb_id, type, title, title_original, year, genre, avg_rating, tmdb_rating,
             poster_url, description, runtime, number_of_seasons, number_of_episodes,
             origin_country, first_seen, last_seen, removed_at, imdb_id, imdb_rating,
             rotten_tomatoes_rating, metacritic_rating
      FROM netflix_catalog WHERE tmdb_id = ?1 AND type = ?2
    `).bind(tmdbId, type).first();
    if (!row) return null;
    const { results: runs } = await DB.prepare(
      'SELECT run_date, type FROM netflix_catalog_runs WHERE type = ?1 AND finished_at IS NOT NULL'
    ).bind(type).all();
    let origin = [];
    try { origin = row.origin_country ? JSON.parse(row.origin_country) : []; } catch { origin = []; }
    const searchType = type === 'movie' ? 'movie' : 'tv';
    return {
      ...row,
      origin_country: origin,
      added_after: gapStart(runs, type, row.first_seen),
      streaming_providers: row.removed_at ? [] : ['netflix'],
      appearances: 0,
      last_source: 'netflix_catalog',
      tmdb_url: `https://www.themoviedb.org/${searchType}/${tmdbId}`
    };
  } catch (error) {
    // Bez migrace 0004 katalog není.
    return null;
  }
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: getCorsHeaders() });
  }

  try {
    if (!env.DB) {
      return new Response(JSON.stringify({ error: 'Database not configured' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', ...getCorsHeaders() }
      });
    }

    const url = new URL(request.url);
    const tmdbId = parseInt(url.searchParams.get('id'));
    const type = url.searchParams.get('type');

    if (!tmdbId || !type || !['movie', 'series'].includes(type)) {
      return new Response(JSON.stringify({ error: 'Missing or invalid id/type parameters' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...getCorsHeaders() }
      });
    }

    const db = createDatabase(env);

    // Get full content detail. Titul, který jen přibyl do katalogu Netflixu,
    // v archivu ještě není, ukážeme ho z katalogu.
    const item = await db.getContentByIdFull(tmdbId, type) || await getCatalogItem(env.DB, tmdbId, type);

    if (!item) {
      return new Response(JSON.stringify({ error: 'Content not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...getCorsHeaders() }
      });
    }

    // Get appearance history
    const history = await db.getAppearanceHistory(tmdbId, type, 20);

    // Get similar content
    const similar = await db.getSimilarContent(item, 6);

    return new Response(JSON.stringify({
      item,
      history,
      similar
    }), {
      headers: { 'Content-Type': 'application/json', ...getCorsHeaders() }
    });
  } catch (error) {
    console.error('Error in detail endpoint:', error.message);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', ...getCorsHeaders() }
    });
  }
}
