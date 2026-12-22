'use strict';

/**
 * Order-confirmation email through a Google Apps Script endpoint running in the
 * store's own Google account.
 *
 * There is no paid domain and no card, so the mail is sent by the store's Gmail
 * account itself (Apps Script MailApp), which gives correct SPF/DKIM for that
 * address. The endpoint URL and its shared secret come from the environment.
 *
 * Env: EMAIL_ENDPOINT_URL, EMAIL_ENDPOINT_SECRET
 */

const endpoint = () => String(process.env.EMAIL_ENDPOINT_URL || '').trim();
const secret = () => String(process.env.EMAIL_ENDPOINT_SECRET || '').trim();

function configured() {
  return Boolean(endpoint() && secret());
}

/**
 * Send one email. Never throws: returns { ok, skipped?, error? } so the caller
 * can record a failure instead of pretending the mail went out.
 */
async function send({ to, subject, html, text, fromName }) {
  if (!configured()) return { ok: false, skipped: true, error: 'endpoint مش متسجل' };
  if (!to) return { ok: false, skipped: true, error: 'مفيش إيميل للعميل' };
  try {
    const res = await fetch(endpoint(), {
      method: 'POST',
      // text/plain keeps it a "simple" request: Apps Script needs no preflight
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: secret(), to, subject, html, text, fromName }),
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });
    const body = await res.text();
    let data = null;
    try { data = JSON.parse(body); } catch { /* Apps Script sometimes wraps HTML */ }
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    if (!data || data.ok !== true) return { ok: false, error: (data && data.error) || 'الطرف التاني رفض الرسالة' };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = { configured, send };
