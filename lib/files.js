'use strict';

/**
 * Image storage that survives restarts and redeploys.
 *
 * Uploaded pictures (payment proofs, product photos, category photos) used to be
 * written to the server disk, which is wiped on every restart on a free host.
 * They now live in the hosted key-value store, one key per image, so the state
 * document stays small and each write stays well inside the request limit.
 *
 * Local development (no hosted store configured) keeps the same API but writes
 * to data/files/.
 *
 * Env: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN (through lib/remote.js)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const remote = require('./remote');

const DIR = path.join(__dirname, '..', 'data', 'files');
const KEY_PREFIX = 'file:';
const PRIVATE_KEY_PREFIX = 'proof:';
const ID_RE = /^[fg]_[a-f0-9]{24}$/;
const PRIVATE_ID_RE = /^g_[a-f0-9]{24}$/;
const MAX_BYTES = 4 * 1024 * 1024;

function ensureDir() {
  if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });
}

function localPath(id) {
  return path.join(DIR, id + '.txt');
}

function isId(value) {
  return ID_RE.test(String(value || ''));
}

/**
 * Store an image and return its id. Throws on an oversized or empty image.
 * kind "private" (payment proofs) gets a g_ id and its own key prefix, and the
 * public /files/ route refuses it: proofs are only served to a signed-in admin.
 */
async function put(buffer, mime, kind = 'public') {
  if (!buffer || !buffer.length) throw new Error('الصورة فاضية');
  if (buffer.length > MAX_BYTES) throw new Error('حجم الصورة كبير، اختار صورة أصغر');
  const isPrivate = kind === 'private';
  const id = (isPrivate ? 'g_' : 'f_') + crypto.randomBytes(12).toString('hex');
  const key = (isPrivate ? PRIVATE_KEY_PREFIX : KEY_PREFIX) + id;
  const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
  if (remote.enabled) {
    await remote.setKey(key, dataUrl);
  } else {
    ensureDir();
    fs.writeFileSync(localPath(id), dataUrl, 'utf8');
  }
  return id;
}

/** Read an image back: { mime, buffer } or null when it is gone. */
async function get(id) {
  if (!isId(id)) return null;
  let dataUrl = null;
  if (remote.enabled) {
    const key = (PRIVATE_ID_RE.test(id) ? PRIVATE_KEY_PREFIX : KEY_PREFIX) + id;
    dataUrl = await remote.getKey(key);
  } else {
    const file = localPath(id);
    if (fs.existsSync(file)) dataUrl = fs.readFileSync(file, 'utf8');
  }
  if (!dataUrl) return null;
  const match = /^data:([a-z0-9.+/-]+);base64,([\s\S]*)$/i.exec(dataUrl);
  if (!match) return null;
  return { mime: match[1].toLowerCase(), buffer: Buffer.from(match[2], 'base64') };
}

async function remove(id) {
  if (!isId(id)) return;
  if (remote.enabled) {
    await remote.delKey((PRIVATE_ID_RE.test(id) ? PRIVATE_KEY_PREFIX : KEY_PREFIX) + id);
    return;
  }
  const file = localPath(id);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

function isPrivateId(id) {
  return PRIVATE_ID_RE.test(String(id || ''));
}

module.exports = { put, get, remove, isId, isPrivateId, MAX_BYTES };
