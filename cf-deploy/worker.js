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
  const MAX_BYTES = 20 * 1024 * 1024; // 20 MB safety ceiling
  if (stateStr.length > MAX_BYTES) {
    return jsonResponse({ error: "Data is too large to save (over 20 MB)." }, 413);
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
      if (request.method === "GET") return handleGetState(env);
      if (request.method === "PUT") return handlePutState(request, env);
      return jsonResponse({ error: "Method not allowed." }, 405);
    }

    // Everything else (the tool's HTML/CSS/JS) is served from the static assets directory.
    return env.ASSETS.fetch(request);
  },
};
