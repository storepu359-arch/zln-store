'use strict';

/**
 * Remote state store over HTTPS (Upstash Redis REST API).
 *
 * Render's free web service has an ephemeral disk, so the JSON state lives in a
 * hosted key-value store instead. Everything is plain fetch: no dependencies.
 *
 * Env: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN
 */

const URL_BASE = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const KEY = process.env.STATE_KEY || 'store_state';

const enabled = Boolean(URL_BASE && TOKEN);

function headers() {
  return { Authorization: `Bearer ${TOKEN}` };
}

async function getRemote() {
  if (!enabled) return null;
  const res = await fetch(`${URL_BASE}/get/${encodeURIComponent(KEY)}`, { headers: headers() });
  if (!res.ok) throw new Error(`remote get failed: ${res.status}`);
  const body = await res.json();
  if (!body || body.result == null) return null;
  return typeof body.result === 'string' ? body.result : JSON.stringify(body.result);
}

async function setRemote(json) {
  if (!enabled) return;
  const res = await fetch(`${URL_BASE}/set/${encodeURIComponent(KEY)}`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'text/plain' },
    body: json,
  });
  if (!res.ok) throw new Error(`remote set failed: ${res.status}`);
}

/* --- generic key/value access (used for stored images) --------------- */

async function getKey(key) {
  if (!enabled) return null;
  const res = await fetch(`${URL_BASE}/get/${encodeURIComponent(key)}`, { headers: headers() });
  if (!res.ok) throw new Error(`remote get failed: ${res.status}`);
  const body = await res.json();
  if (!body || body.result == null) return null;
  return typeof body.result === 'string' ? body.result : String(body.result);
}

async function setKey(key, value) {
  if (!enabled) return;
  const res = await fetch(`${URL_BASE}/set/${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'text/plain' },
    body: value,
  });
  if (!res.ok) throw new Error(`remote set failed: ${res.status}`);
}

async function delKey(key) {
  if (!enabled) return;
  const res = await fetch(`${URL_BASE}/del/${encodeURIComponent(key)}`, { method: 'POST', headers: headers() });
  if (!res.ok) throw new Error(`remote del failed: ${res.status}`);
}

module.exports = { enabled, getRemote, setRemote, getKey, setKey, delKey };
