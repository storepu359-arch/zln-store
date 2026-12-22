'use strict';

/** Overridable so tests can point the bot calls at a local stub. */
const API_BASE = String(process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');

/**
 * Telegram bot helpers for order alerts.
 *
 * The bot token comes from the environment only (TELEGRAM_BOT_TOKEN); nothing is
 * stored in the repo, and every helper no-ops when the token is missing so the
 * store keeps working before the bot is set up.
 */

const crypto = require('crypto');

function token() {
  return String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function configured() {
  return Boolean(token());
}

/** Secret Telegram must echo back on every webhook call (derived from the token). */
function webhookSecret() {
  return crypto.createHash('sha256').update('zln-tg:' + token()).digest('hex').slice(0, 32);
}

async function call(method, payload) {
  const key = token();
  if (!key) return { ok: false, description: 'TELEGRAM_BOT_TOKEN مش متسجل' };
  try {
    const res = await fetch(`${API_BASE}/bot${key}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json().catch(() => null);
    if (!body) return { ok: false, description: `رد غير مفهوم من تليجرام (${res.status})` };
    return body;
  } catch (err) {
    return { ok: false, description: err.message };
  }
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function sendMessage(chatId, text) {
  if (!chatId) return { ok: false, description: 'مفيش شات مربوط' };
  return call('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });
}

async function setWebhook(url) {
  return call('setWebhook', {
    url,
    secret_token: webhookSecret(),
    allowed_updates: ['message'],
    drop_pending_updates: true,
  });
}

async function getWebhookInfo() {
  return call('getWebhookInfo', {});
}

module.exports = {
  configured,
  webhookSecret,
  call,
  escapeHtml,
  sendMessage,
  setWebhook,
  getWebhookInfo,
};
