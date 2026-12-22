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
const ID_RE = /^f_[a-f0-9]{24}$/;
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

/** Store an image and return its id. Throws on an oversized or empty image. */
async function put(buffer, mime) {
  if (!buffer || !buffer.length) throw new Error('الصورة فاضية');
  if (buffer.length > MAX_BYTES) throw new Error('حجم الصورة كبير، اختار صورة أصغر');
  const id = 'f_' + crypto.randomBytes(12).toString('hex');
  const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
  if (remote.enabled) {
    await remote.setKey(KEY_PREFIX + id, dataUrl);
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
    dataUrl = await remote.getKey(KEY_PREFIX + id);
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
    await remote.delKey(KEY_PREFIX + id);
    return;
  }
  const file = localPath(id);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

module.exports = { put, get, remove, isId, MAX_BYTES };
