// Single Worker entry point (Cloudflare's current unified Workers + Static Assets model —
// the file-based Pages "functions/" folder is not used here; everything under /api/* is
// handled directly in this fetch handler, and everything else falls through to the static
// assets in ./public (your tool's HTML/CSS/JS).
//
// One shared workspace, no projects, no accounts: a single fixed row in D1. Open link, no
// password — whoever has the page URL can read and write it, and everyone sees the same data.

const ROW_ID = "shared";

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function ensureSchema(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS app_state (
      id TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`
  ).run();
}

async function handleGetState(env) {
  await ensureSchema(env);
  const row = await env.DB.prepare("SELECT state, updated_at FROM app_state WHERE id = ?")
    .bind(ROW_ID)
    .first();
  if (!row) return jsonResponse({ state: { v: 1 }, updated_at: null });
  let state;
  try {
    state = JSON.parse(row.state);
  } catch (e) {
    state = { v: 1 };
  }
  return jsonResponse({ state, updated_at: row.updated_at });
}

async function handlePutState(request, env) {
  await ensureSchema(env);
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }
  if (!body || typeof body.state === "undefined") {
    return jsonResponse({ error: "Body must include 'state'." }, 400);
  }
  const stateStr = JSON.stringify(body.state);
  // D1 caps a single TEXT column at 2,000,000 bytes — well below our 20 MB sanity ceiling, so
  // check this specific, realistic limit explicitly rather than only the generous one.
  const D1_ROW_LIMIT = 2 * 1000 * 1000;
  const MAX_BYTES = 20 * 1024 * 1024;
  if (stateStr.length > MAX_BYTES) {
    return jsonResponse({ error: "Data is too large to save (over 20 MB)." }, 413);
  }
  if (stateStr.length > D1_ROW_LIMIT) {
    return jsonResponse({
      error: "The data is too large to save as one piece (" + stateStr.length +
        " bytes, limit ~2,000,000). This usually means the uploaded Layout Paper file's parsed " +
        "data is very large — tell Claude this happened so the save format can be split up.",
    }, 413);
  }

  await env.DB.prepare(
    `INSERT INTO app_state (id, state, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`
  )
    .bind(ROW_ID, stateStr)
    .run();

  const row = await env.DB.prepare("SELECT updated_at FROM app_state WHERE id = ?")
    .bind(ROW_ID)
    .first();

  return jsonResponse({ ok: true, updated_at: row ? row.updated_at : null });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/state") {
      try {
        if (request.method === "GET") return await handleGetState(env);
        if (request.method === "PUT") return await handlePutState(request, env);
        return jsonResponse({ error: "Method not allowed." }, 405);
      } catch (err) {
        // Never let an uncaught exception fall through to Cloudflare's default (non-JSON)
        // error page — the page's own fetch() calls always expect JSON back, so an HTML/plain
        // error page there shows up client-side as a confusing "Unexpected end of JSON input"
        // instead of the real problem. Surface the actual message instead.
        const msg = (err && err.message) ? String(err.message) : String(err);
        return jsonResponse({ error: "Server error: " + msg }, 500);
      }
    }

    // Everything else (the tool's HTML/CSS/JS) is served from the static assets directory.
    return env.ASSETS.fetch(request);
  },
};
