'use strict';

/**
 * Store server — zero dependencies.
 *   node server.js
 * Env: PORT (default 3000), HOST (default 0.0.0.0), ADMIN_PASSWORD (first-run admin password)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./lib/db');
const auth = require('./lib/auth');
const files = require('./lib/files');
const telegram = require('./lib/telegram');
const email = require('./lib/email');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 12 * 1024 * 1024; // 12 MB (proof screenshots arrive as base64)

/**
 * Ordering switch. While the store runs as a demo the buyer can browse, add to
 * a cart and follow an existing order, but no new order can be placed. Flip to
 * false (or run with ORDERING_PAUSED=false) to open ordering again; the checkout
 * notice in the UI follows the same constant through /api/bootstrap.
 */
const ORDERING_PAUSED = String(process.env.ORDERING_PAUSED || 'true') !== 'false';
const ORDERING_PAUSED_MSG = 'الطلب الأونلاين متوقف مؤقتًا: المتجر ده نسخة تجريبية. كلّمنا على واتساب عشان تطلب.';

const STATUSES = ['pending_payment', 'confirmed', 'shipped', 'delivered', 'rejected', 'canceled'];
const STATUS_LABELS = {
  pending_payment: 'بانتظار تأكيد الدفع',
  confirmed: 'تم تأكيد الدفع',
  shipped: 'جاهز للتسليم',
  delivered: 'تم التسليم',
  rejected: 'مرفوض',
  canceled: 'ملغي',
};

/** The order's normal path, used for the buyer's progress steps. */
const STATUS_FLOW = ['pending_payment', 'confirmed', 'shipped', 'delivered'];

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const bad = (msg) => new HttpError(400, msg);
const notFound = (msg = 'غير موجود') => new HttpError(404, msg);
const forbidden = (msg = 'مش مسموح') => new HttpError(403, msg);

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'الملف أكبر من المسموح'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(bad('صيغة البيانات غير صحيحة'));
      }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) return String(forwarded).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

/* ------------------------------- validation ----------------------- */

function str(value, max, field) {
  const out = String(value == null ? '' : value).trim();
  if (out.length > max) throw bad(`${field}: أطول من المسموح (${max} حرف)`);
  return out;
}


/* -------------------------- buyer-side messages --------------------- */
/*
 * The API speaks Arabic. The buyer side can be in English, so the messages a
 * buyer can actually hit are translated here; anything else falls back to the
 * Arabic text rather than showing a blank or a key.
 */
const ERROR_EN = {
  'السلة فاضية': 'Your cart is empty',
  'اختار طريقة دفع صحيحة': 'Choose a valid payment method',
  'ارفع صورة إثبات الدفع': 'Upload your payment proof',
  'رقم الموبايل غير صحيح': 'That mobile number is not valid',
  'الإيميل غير صحيح': 'That email is not valid',
  'منتج غير معروف في السلة': 'Unknown product in your cart',
  'منتج في السلة مش متاح': 'A product in your cart is no longer available',
  'كمية غير صحيحة': 'That quantity is not valid',
  'عدد المنتجات في الطلب كبير': 'Too many items in one order',
  'اسم تليجرام غير صحيح (مثال: zlnstore أو +9715…)': 'That Telegram username is not valid',
  'اكتب كود الطلب ورقم الموبايل': 'Enter your order code and mobile number',
  'مفيش طلب بالكود والرقم دول': 'No order matches that code and number',
  'فيه حساب بالإيميل ده بالفعل. سجّل دخول.': 'An account already uses this email. Sign in instead.',
  'الإيميل أو كلمة المرور غلط': 'Wrong email or password',
  'كلمة المرور لازم 8 حروف على الأقل': 'The password needs at least 8 characters',
  'لازم تسجل دخول': 'Please sign in first',
  'الاسم مطلوب': 'Your name is required',
  'الإيميل مطلوب': 'Your email is required',
  'محاولات كتير. استنى شوية وحاول تاني.': 'Too many attempts. Wait a moment and try again.',
  'محاولات كتير غلط. استنى 15 دقيقة وحاول تاني.': 'Too many wrong attempts. Wait 15 minutes and try again.',
  'طلبات كتير من نفس الجهاز. حاول بعد شوية.': 'Too many orders from this device. Try again shortly.',
  'حصل خطأ غير متوقع': 'Something unexpected went wrong',
  'الطلب الأونلاين متوقف مؤقتًا: المتجر ده نسخة تجريبية. كلّمنا على واتساب عشان تطلب.': 'Online ordering is paused: this store is a demo version. Message us on WhatsApp to order.',
  'الطلب مش موجود': 'Order not found',
};

function wantsEnglish(req) {
  const header = String((req.headers && req.headers['x-lang']) || '').toLowerCase();
  if (header) return header.startsWith('en');
  const query = String((req.url || '')).toLowerCase();
  return query.includes('lang=en');
}

function translateError(message, req) {
  const text = String(message || '');
  if (!text || !wantsEnglish(req)) return text;
  if (ERROR_EN[text]) return ERROR_EN[text];
  const stock = text.match(/^الكمية المتاحة من «(.+)» هي (\d+) بس$/);
  if (stock) return `Only ${stock[2]} of “${stock[1]}” are in stock`;
  const missing = text.match(/^(.+) مطلوب$/);
  if (missing && ERROR_EN[missing[1] + ' مطلوب']) return ERROR_EN[missing[1] + ' مطلوب'];
  return text;
}

function requireStr(value, max, field, min = 1) {
  const out = str(value, max, field);
  if (out.length < min) throw bad(`${field} مطلوب`);
  return out;
}

function numberIn(value, min, max, field) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw bad(`${field} لازم يكون رقم`);
  if (n < min || n > max) throw bad(`${field} لازم يكون بين ${min} و ${max}`);
  return n;
}

function bool(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function normalizePhone(value) {
  return String(value || '').replace(/[^\d]/g, '');
}

/**
 * wa.me number for a buyer's phone. The number is used exactly as the buyer
 * typed it; a national number (leading 0) only gets the store's dialing code,
 * which the owner sets in the admin. With no dialing code configured there is
 * no safe link, so we return '' rather than guess a country.
 */
function phoneWaLink(phone, settings) {
  const raw = String(phone || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (raw.startsWith('+')) return digits;
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('0')) {
    const cc = String((settings && settings.countryCode) || '').replace(/\D/g, '');
    return cc ? cc + digits.replace(/^0+/, '') : '';
  }
  return digits;
}

/** Telegram @username typed by a buyer. Optional, so bad input is dropped. */
function normalizeTelegramHandle(value) {
  const v = String(value == null ? '' : value)
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^(t\.me|telegram\.me)\//i, '')
    .replace(/^@/, '')
    .replace(/\/+$/, '');
  return /^[A-Za-z0-9_]{4,32}$/.test(v) ? v : '';
}

/** Settings that are safe to hand to the storefront. The owner's Telegram chat
 *  id and the bot's link state stay server-side. */
function publicSettings(settings) {
  const {
    telegramChatId, telegramChatLabel, telegramLinkedAt,
    ...rest
  } = settings;
  return rest;
}

function baseUrl(req) {
  const env = String(process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  if (env) return env;
  const proto = String((req.headers && req.headers['x-forwarded-proto']) || 'https').split(',')[0].trim();
  const host = (req.headers && req.headers.host) || 'localhost:3000';
  return `${proto}://${host}`;
}

/** A read-only order link that works for someone who is not signed into the
 *  admin (the Telegram alert may land in a group of staff). */
function orderLinkSecret() {
  return String(process.env.ORDER_LINK_SECRET || process.env.TELEGRAM_BOT_TOKEN || 'zln-order-link');
}

function orderLinkToken(orderId) {
  return crypto.createHmac('sha256', orderLinkSecret()).update(String(orderId)).digest('hex').slice(0, 32);
}

function orderLink(req, order) {
  return `${baseUrl(req)}/order/${encodeURIComponent(order.id)}?t=${orderLinkToken(order.id)}`;
}

function normalizeTelegram(value) {
  let v = String(value == null ? '' : value).trim();
  if (!v) return '';
  v = v
    .replace(/^https?:\/\//i, '')
    .replace(/^(t\.me|telegram\.me)\//i, '')
    .replace(/^@/, '')
    .replace(/\/+$/, '');
  if (!/^[A-Za-z0-9_]{4,32}$/.test(v) && !/^\+?\d{6,15}$/.test(v)) {
    throw bad('اسم تليجرام غير صحيح (مثال: zlnstore أو +9715…)');
  }
  return v;
}

function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'cat';
}

/* ------------------------------- images --------------------------- */

const IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function decodeDataUrl(dataUrl) {
  const match = /^data:([a-z/+.-]+);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!match) throw bad('الصورة غير صالحة');
  const ext = IMAGE_TYPES[match[1].toLowerCase()];
  if (!ext) throw bad('نوع الصورة غير مدعوم (PNG أو JPG أو WEBP أو GIF)');
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 5 * 1024 * 1024) throw bad('حجم الصورة أكبر من 5 ميجا');
  return { ext, buffer };
}

/**
 * Catalog images are public (they are shown on the storefront). They are kept in
 * the image store so they survive restarts and redeploys, and referenced by a
 * short /files/<id> URL so the state document stays small.
 */
async function savePublicImage(dataUrl) {
  const { ext, buffer } = decodeDataUrl(dataUrl);
  const mime = Object.keys(IMAGE_TYPES).find((k) => IMAGE_TYPES[k] === ext) || 'image/jpeg';
  const id = await files.put(buffer, mime);
  return '/files/' + id;
}

/** Payment proofs are private: they are never served by the public file route,
 *  only through the authenticated admin route. Returns "file:<id>". */
async function saveProofImage(dataUrl) {
  const { ext, buffer } = decodeDataUrl(dataUrl);
  const mime = Object.keys(IMAGE_TYPES).find((k) => IMAGE_TYPES[k] === ext) || 'image/jpeg';
  const id = await files.put(buffer, mime, 'private');
  return 'file:' + id;
}

async function normalizeImage(value, field) {
  const raw = str(value, 4 * 1024 * 1024, field);
  if (!raw) return '';
  if (raw.startsWith('data:')) return savePublicImage(raw);
  if (/^\/files\/f_[a-f0-9]{24}$/.test(raw)) return raw;
  if (/^\/uploads\/[A-Za-z0-9._-]+$/.test(raw)) return raw;
  if (/^https?:\/\//i.test(raw) && raw.length < 1000) return raw;
  throw bad(`${field}: صورة غير صالحة`);
}

/** ---------------------------- buyer accounts ------------------------ */

const BUYER_COOKIE = 'bid';

function buyerToken(req) {
  const cookies = parseCookies(req);
  return cookies[BUYER_COOKIE] || '';
}

function currentCustomer(ctx) {
  const session = auth.getCustomerSession(buyerToken(ctx.req));
  if (!session) return null;
  const state = db.getState();
  return state.customers.find((c) => c.id === session.customerId) || null;
}

function customerPublic(customer) {
  return {
    id: customer.id,
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
    telegram: customer.telegram || '',
    createdAt: customer.createdAt,
  };
}

/** A buyer only ever sees their own orders; the proof image stays admin-only. */
function customerOrder(order) {
  return {
    id: order.id,
    code: order.code,
    status: order.status,
    statusLabel: STATUS_LABELS[order.status],
    items: order.items,
    subtotal: order.subtotal,
    total: order.total,
    paymentMethodName: order.paymentMethodName,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    history: order.history,
    adminNote: order.adminNote,
  };
}

function setBuyerCookie(res, token) {
  const value = token
    ? `${BUYER_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 3600}`
    : `${BUYER_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
  const existing = res.getHeader('Set-Cookie');
  const list = existing ? (Array.isArray(existing) ? existing : [existing]) : [];
  res.setHeader('Set-Cookie', [...list, value]);
}

/** Guest orders placed with the same email belong to the account with that email. */
function claimOrdersFor(customer) {
  const state = db.getState();
  const email = String(customer.email || '').toLowerCase();
  let changed = false;
  for (const order of state.orders) {
    if (order.customerId) continue;
    if (String(order.email || '').toLowerCase() !== email) continue;
    order.customerId = customer.id;
    changed = true;
  }
  if (changed) db.save();
}

/** Linked Telegram destinations. Older states kept a single chat id; it is
 *  migrated into the list on boot. Only chats that talked to the bot are here. */
function telegramTargets() {
  const s = db.getState().settings;
  if (!Array.isArray(s.telegramTargets)) s.telegramTargets = [];
  if (!s.telegramTargets.length && s.telegramChatId) {
    s.telegramTargets.push({
      id: String(s.telegramChatId),
      type: 'private',
      title: s.telegramChatLabel || '',
      addedAt: s.telegramLinkedAt || db.nowIso(),
      enabled: true,
    });
  }
  return s.telegramTargets;
}

function upsertTelegramTarget(chat, fallbackLabel) {
  const s = db.getState().settings;
  const list = telegramTargets();
  const id = String(chat.id);
  const type = chat.type === 'group' || chat.type === 'supergroup' ? 'group' : 'private';
  const title = chat.title || [chat.username ? '@' + chat.username : '', chat.first_name || ''].filter(Boolean).join(' — ') || fallbackLabel || '';
  const existing = list.find((t) => t.id === id);
  if (existing) {
    existing.type = type;
    existing.title = title || existing.title;
    existing.enabled = true;
  } else {
    list.push({ id, type, title, addedAt: db.nowIso(), enabled: true });
  }
  s.telegramChatId = '';
  s.telegramChatLabel = '';
  s.telegramLinkedAt = '';
  db.save();
  return list;
}

function normalizeEmail(value, required = true) {
  const email = str(value, 160, 'الإيميل').toLowerCase();
  if (!email) {
    if (required) throw bad('اكتب الإيميل');
    return '';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('الإيميل غير صحيح');
  return email;
}

async function apiRegister(ctx) {
  const state = db.getState();
  const ip = clientIp(ctx.req);
  if (auth.tooManyAttempts('buyer:' + ip)) throw new HttpError(429, 'محاولات كتير. استنى شوية وحاول تاني.');
  const name = requireStr(ctx.body.name, 80, 'الاسم', 2);
  const email = normalizeEmail(ctx.body.email);
  const password = String(ctx.body.password || '');
  if (password.length < 8) throw bad('كلمة المرور لازم 8 حروف على الأقل');
  const phone = normalizePhone(ctx.body.phone || '');
  if (phone && (phone.length < 8 || phone.length > 15)) throw bad('رقم الموبايل غير صحيح');
  const telegram = normalizeTelegramHandle(ctx.body.telegram);
  if (state.customers.some((c) => c.email.toLowerCase() === email)) {
    throw new HttpError(409, 'فيه حساب بالإيميل ده بالفعل. سجّل دخول.');
  }
  const customer = {
    id: db.uid('c_'),
    name,
    email,
    phone,
    telegram,
    passwordHash: auth.hashPassword(password),
    createdAt: db.nowIso(),
    lastLoginAt: '',
  };
  state.customers.push(customer);
  db.save();
  claimOrdersFor(customer);
  setBuyerCookie(ctx.res, auth.createCustomerSession(customer.id));
  return { customer: customerPublic(customer) };
}

async function apiBuyerLogin(ctx) {
  const state = db.getState();
  const ip = clientIp(ctx.req);
  if (auth.tooManyAttempts('buyer:' + ip)) throw new HttpError(429, 'محاولات كتير غلط. استنى 15 دقيقة وحاول تاني.');
  const email = normalizeEmail(ctx.body.email);
  const password = String(ctx.body.password || '');
  const customer = state.customers.find((c) => c.email.toLowerCase() === email);
  if (!customer || !auth.verifyPassword(password, customer.passwordHash)) {
    auth.noteFailedLogin('buyer:' + ip);
    throw new HttpError(401, 'الإيميل أو كلمة المرور غلط');
  }
  auth.clearLoginAttempts('buyer:' + ip);
  customer.lastLoginAt = db.nowIso();
  db.save();
  claimOrdersFor(customer);
  setBuyerCookie(ctx.res, auth.createCustomerSession(customer.id));
  return { customer: customerPublic(customer) };
}

function apiBuyerLogout(ctx) {
  auth.destroyCustomerSession(buyerToken(ctx.req));
  setBuyerCookie(ctx.res, '');
  return { ok: true };
}

/** The account page: my profile + my orders only. */
function apiBuyerMe(ctx) {
  const customer = currentCustomer(ctx);
  if (!customer) throw new HttpError(401, 'لازم تسجل دخول');
  const state = db.getState();
  const orders = state.orders
    .filter((o) => o.customerId === customer.id)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map(customerOrder);
  return { customer: customerPublic(customer), orders };
}

/* ---------------------------- telegram alerts ---------------------- */

function money(state, amount) {
  const s = state.settings || {};
  const symbol = String(s.currency || '').trim();
  const n = Number(amount) || 0;
  const text = n.toLocaleString('en-US');
  if (!symbol) return text;
  return s.currencyPosition === 'after' ? `${text} ${symbol}` : `${symbol}${text}`;
}

function orderWaLink(order) {
  return phoneWaLink(order && order.phone, db.getState().settings);
}

function orderAlertText(order, req) {
  const state = db.getState();
  const lines = order.items.map((item) => `• ${telegram.escapeHtml(item.name)} × ${item.qty} — ${telegram.escapeHtml(money(state, item.price * item.qty))}`);
  const link = orderLink(req, order);
  return [
    `🛒 <b>طلب جديد</b> — <code>${telegram.escapeHtml(order.code)}</code>`,
    '',
    `👤 ${telegram.escapeHtml(order.customerName)}`,
    orderWaLink(order)
      ? `📱 <a href="https://wa.me/${telegram.escapeHtml(orderWaLink(order))}">${telegram.escapeHtml(order.phone)}</a>`
      : `📱 ${telegram.escapeHtml(order.phone)}`,
    order.telegram ? `✈️ <a href="https://t.me/${telegram.escapeHtml(order.telegram)}">@${telegram.escapeHtml(order.telegram)}</a>` : '',
    order.email ? `✉️ ${telegram.escapeHtml(order.email)}` : '',
    '',
    ...lines,
    '',
    `💰 الإجمالي: <b>${telegram.escapeHtml(money(state, order.total))}</b>`,
    order.paymentMethodName ? `💳 ${telegram.escapeHtml(order.paymentMethodName)}` : '',
    '',
    `<a href="${telegram.escapeHtml(link)}">افتح تفاصيل الطلب</a>`,
    `<a href="${telegram.escapeHtml(baseUrl(req) + '/admin#order=' + encodeURIComponent(order.id))}">لوحة التحكم</a>`,
  ].join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function orderEmailHtml(order, req) {
  const state = db.getState();
  const site = state.settings.siteName || 'المتجر';
  const rows = order.items.map((item) => `
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #e6e8f0">${emailEscape(item.name)} × ${item.qty}</td>
        <td style="padding:8px 0;border-bottom:1px solid #e6e8f0;text-align:left;white-space:nowrap">${emailEscape(money(state, item.price * item.qty))}</td>
      </tr>`).join('');
  const link = `${baseUrl(req)}/#/account`;
  return `<!doctype html><html dir="rtl" lang="ar"><body style="margin:0;background:#f4f5f9;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#111827">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;padding:26px">
    <h2 style="margin:0 0 6px;font-size:20px">تم استلام طلبك ✅</h2>
    <p style="margin:0 0 18px;color:#4b5563;font-size:14px">شكرًا ليك. ده ملخص طلبك من ${emailEscape(site)}.</p>
    <p style="margin:0 0 18px;font-size:15px">كود الطلب: <b style="letter-spacing:1px">${emailEscape(order.code)}</b></p>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <thead><tr><th style="text-align:right;padding-bottom:8px;color:#6b7280;font-weight:600">المنتج</th><th style="text-align:left;padding-bottom:8px;color:#6b7280;font-weight:600">السعر</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p style="margin:16px 0 0;font-size:15px">الإجمالي: <b>${emailEscape(money(state, order.total))}</b></p>
    ${order.paymentMethodName ? `<p style="margin:6px 0 0;font-size:14px;color:#4b5563">طريقة الدفع: ${emailEscape(order.paymentMethodName)}</p>` : ''}
    <p style="margin:22px 0 0"><a href="${emailEscape(link)}" style="display:inline-block;background:#4f6ef7;color:#fff;text-decoration:none;padding:11px 20px;border-radius:10px;font-size:14px">تابع طلبك من حسابك</a></p>
    <p style="margin:18px 0 0;font-size:12px;color:#6b7280">لو مش لاقي حساب، سجّل بنفس الإيميل ده وهتلاقي الطلب جواه.</p>
  </div></body></html>`;
}

function emailEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Fire-and-forget: the email must never block or fail the buyer's order, and a
 *  failure is recorded so the admin sees it instead of assuming it went out. */
function emailOrderConfirmation(order, req) {
  if (!email.configured() || !order.email) return;
  email
    .send({
      to: order.email,
      subject: `تم استلام طلبك ${order.code} — ${db.getState().settings.siteName || 'المتجر'}`,
      html: orderEmailHtml(order, req),
      text: `تم استلام طلبك ${order.code}. الإجمالي: ${money(db.getState(), order.total)}. تابع الطلب من حسابك: ${baseUrl(req)}/#/account`,
      fromName: db.getState().settings.siteName || 'المتجر',
    })
    .then((res) => {
      const s = db.getState().settings;
      if (res.ok) {
        s.emailLastAt = db.nowIso();
        s.emailLastTo = order.email;
        s.emailLastCode = order.code;
        s.emailLastError = '';
      } else if (!res.skipped) {
        s.emailLastError = String(res.error || 'فشل غير معروف').slice(0, 200);
        s.emailLastAt = db.nowIso();
        s.emailLastCode = order.code;
        console.error('order email failed:', res.error);
      }
      db.save();
    })
    .catch((err) => console.error('order email failed:', err.message));
}

/** Fire-and-forget: a failed alert must never fail the buyer's order. */
function notifyOwnerOfOrder(order, req) {
  if (!telegram.configured()) return;
  const targets = telegramTargets().filter((t) => t.enabled !== false);
  if (!targets.length) return;
  const text = orderAlertText(order, req);
  const state = db.getState();
  targets.forEach((target) => {
    telegram
      .sendMessage(target.id, text)
      .then((res) => {
        if (!res || !res.ok) {
          console.error(`telegram alert to ${target.id} rejected:`, res && res.description);
          return;
        }
        state.settings.telegramLastAlertAt = db.nowIso();
        state.settings.telegramLastAlertCode = order.code;
        state.settings.telegramLastAlertMessageId = (res.result && res.result.message_id) || '';
        db.save();
      })
      .catch((err) => console.error('telegram alert failed:', err.message));
  });
}

/** Telegram calls this when the owner presses Start (or sends anything). */
async function apiTelegramWebhook(ctx) {
  // Nothing can be linked while the bot token is missing: otherwise anyone could
  // post a chat id and redirect the owner's order alerts.
  if (!telegram.configured()) return { ok: true };
  const got = String(ctx.req.headers['x-telegram-bot-api-secret-token'] || '');
  if (got !== telegram.webhookSecret()) throw new HttpError(401, 'unauthorized');
  const message = ctx.body && ctx.body.message;
  if (!message || !message.chat || !message.chat.id) return { ok: true };

  const state = db.getState();
  const chatId = String(message.chat.id);
  const text = String(message.text || '').trim();
  const label = [
    message.chat.username ? '@' + message.chat.username : '',
    message.chat.first_name || message.chat.title || '',
  ].filter(Boolean).join(' — ');

  const isStart = text === '/start' || text.startsWith('/start ') || /^\/start@/i.test(text);
  const isGroup = message.chat.type === 'group' || message.chat.type === 'supergroup';

  if (isStart || isGroup) {
    upsertTelegramTarget(message.chat, label);
    state.settings.telegramChatId = '';
    state.settings.telegramChatLabel = '';
    state.settings.telegramLinkedAt = db.nowIso();
    // Reply without holding Telegram's webhook open: a slow API call must not
    // delay the 200 that Telegram expects.
    telegram
      .sendMessage(chatId, `تم الربط ✅\nهيوصلك هنا إشعار بكل طلب جديد على ${telegram.escapeHtml(state.settings.siteName || 'المتجر')}.`)
      .catch((err) => console.error('telegram reply failed:', err.message));
    return { ok: true };
  }

  const known = telegramTargets().some((t) => t.id === chatId);
  if (!known) {
    telegram
      .sendMessage(chatId, 'ابعت /start عشان نربط الشات ده بإشعارات المتجر.')
      .catch((err) => console.error('telegram reply failed:', err.message));
  }
  return { ok: true };
}

async function apiEmailStatus(ctx) {
  const s = db.getState().settings;
  return {
    configured: email.configured(),
    lastAt: s.emailLastAt || '',
    lastTo: s.emailLastTo || '',
    lastCode: s.emailLastCode || '',
    lastError: s.emailLastError || '',
  };
}

async function apiEmailTest(ctx) {
  const s = db.getState().settings;
  const to = str(ctx.body.to, 160, 'الإيميل') || s.email;
  if (!to) throw bad('اكتب إيميل تجريبي');
  const res = await email.send({
    to,
    subject: `رسالة تجريبية من ${s.siteName || 'المتجر'}`,
    html: `<p dir="rtl">الإيميلات شغالة ✅ — دي رسالة تجريبية من ${emailEscape(s.siteName || 'المتجر')}.</p>`,
    text: 'الإيميلات شغالة — رسالة تجريبية.',
    fromName: s.siteName || 'المتجر',
  });
  if (!res.ok) {
    s.emailLastError = String(res.error || 'فشل').slice(0, 200);
    db.save();
    throw bad('الإرسال فشل: ' + (res.error || 'خطأ غير معروف'));
  }
  s.emailLastAt = db.nowIso();
  s.emailLastTo = to;
  s.emailLastError = '';
  db.save();
  return { ok: true, to };
}

async function apiTelegramStatus(ctx) {
  const s = db.getState().settings;
  let info = null;
  let bot = null;
  if (telegram.configured()) {
    const [webhookRes, meRes] = await Promise.all([telegram.getWebhookInfo(), telegram.call('getMe', {})]);
    info = webhookRes && webhookRes.ok ? webhookRes.result : { error: webhookRes && webhookRes.description };
    bot = meRes && meRes.ok ? { username: meRes.result.username, name: meRes.result.first_name } : null;
  }
  const targets = telegramTargets().map((t) => ({
    id: t.id,
    type: t.type || 'private',
    title: t.title || '',
    enabled: t.enabled !== false,
    addedAt: t.addedAt || '',
  }));
  return {
    tokenConfigured: telegram.configured(),
    bot,
    targets,
    linked: targets.some((t) => t.enabled),
    chatLabel: s.telegramChatLabel || '',
    linkedAt: s.telegramLinkedAt || '',
    lastAlertAt: s.telegramLastAlertAt || '',
    lastAlertCode: s.telegramLastAlertCode || '',
    lastAlertMessageId: s.telegramLastAlertMessageId || '',
    lastTestAt: s.telegramLastTestAt || '',
    lastTestCount: s.telegramLastTestCount || 0,
    webhook: info,
  };
}

async function apiTelegramConnect(ctx) {
  if (!telegram.configured()) {
    throw bad('التوكن مش متسجل على السيرفر. ضيف TELEGRAM_BOT_TOKEN في متغيرات البيئة على Render الأول.');
  }
  const url = `${baseUrl(ctx.req)}/api/telegram/webhook`;
  const res = await telegram.setWebhook(url);
  if (!res.ok) throw bad('تليجرام رفض الويبهوك: ' + (res.description || 'خطأ غير معروف'));
  const info = await telegram.getWebhookInfo();
  return { ok: true, webhookUrl: url, info: (info && info.result) || null };
}

async function apiTelegramTest(ctx) {
  const s = db.getState().settings;
  const targets = telegramTargets().filter((t) => t.enabled !== false);
  if (!targets.length) throw bad('مفيش شات مربوط. افتح البوت وابعت /start أو ضيف البوت لمجموعة.');
  const text = `✅ رسالة تجريبية من ${telegram.escapeHtml(s.siteName || 'المتجر')} — الإشعارات شغالة.`;
  const results = await Promise.all(targets.map((t) => telegram.sendMessage(t.id, text)));
  const failed = results.filter((r) => !r || !r.ok);
  if (failed.length === results.length) {
    throw bad('تليجرام رفض الرسالة: ' + ((failed[0] && failed[0].description) || 'خطأ غير معروف'));
  }
  const sentCount = results.length - failed.length;
  const st = db.getState();
  st.settings.telegramLastTestAt = db.nowIso();
  st.settings.telegramLastTestCount = sentCount;
  db.save();
  return {
    ok: true,
    sent: sentCount,
    failed: failed.length,
    messageId: (results[0] && results[0].result && results[0].result.message_id) || null,
  };
}

function apiTelegramTargetToggle(ctx) {
  const list = telegramTargets();
  const target = list.find((t) => t.id === String(ctx.params.id));
  if (!target) throw notFound('الشات ده مش مربوط');
  target.enabled = ctx.body && ctx.body.enabled !== undefined ? Boolean(ctx.body.enabled) : !(target.enabled !== false);
  db.save();
  return { ok: true, target: { id: target.id, enabled: target.enabled !== false } };
}

function apiTelegramTargetRemove(ctx) {
  const s = db.getState().settings;
  const list = telegramTargets();
  const index = list.findIndex((t) => t.id === String(ctx.params.id));
  if (index === -1) throw notFound('الشات ده مش مربوط');
  list.splice(index, 1);
  s.telegramTargets = list;
  db.save();
  return { ok: true, remaining: list.length };
}

/** Read-only order details for a signed link (no admin session needed). */
function apiPublicOrder(ctx) {
  const state = db.getState();
  const order = state.orders.find((o) => o.id === String(ctx.params.id));
  const token = String(ctx.url.searchParams.get('t') || '');
  if (!order || token !== orderLinkToken(order.id)) throw notFound('الطلب مش موجود');
  return {
    order: {
      code: order.code,
      status: order.status,
      statusLabel: STATUS_LABELS[order.status],
      items: order.items,
      subtotal: order.subtotal,
      total: order.total,
      paymentMethodName: order.paymentMethodName,
      customerName: order.customerName,
      phone: order.phone,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      history: order.history,
      adminNote: order.adminNote,
    },
  };
}

/** Disconnect every destination (the "فصل الشات" button). */
function apiTelegramUnlink(ctx) {
  const s = db.getState().settings;
  s.telegramTargets = [];
  s.telegramChatId = '';
  s.telegramChatLabel = '';
  s.telegramLinkedAt = '';
  db.save();
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Admin bootstrap                                                     */
/* ------------------------------------------------------------------ */

function ensureAdmin() {
  const state = db.getState();
  if (state.admins.length) return;
  const password = process.env.ADMIN_PASSWORD || 'Admin@12345';
  state.admins.push({
    id: db.uid('a_'),
    username: 'admin',
    name: 'المدير',
    role: 'owner',
    passwordHash: auth.hashPassword(password),
    createdAt: db.nowIso(),
    lastLoginAt: '',
  });
  db.save();
  console.log('\n  أول تشغيل: تم إنشاء حساب مالك (Owner)');
  console.log('  اسم المستخدم: admin');
  console.log('  كلمة المرور:  ' + password);
  console.log('  (غيّرها من لوحة التحكم ← المشرفون)\n');
}

/* ------------------------------------------------------------------ */
/* API handlers                                                        */
/* ------------------------------------------------------------------ */

function apiBootstrap(ctx) {
  const state = db.getState();
  const categories = state.categories.filter((c) => c.active !== false).sort((a, b) => a.sort - b.sort);
  const products = state.products.filter((p) => p.active !== false).sort((a, b) => (a.sort || 0) - (b.sort || 0));
  const paymentMethods = state.paymentMethods.filter((m) => m.active !== false).sort((a, b) => a.sort - b.sort);
  return {
    settings: publicSettings(state.settings),
    categories,
    products,
    paymentMethods,
    orderingPaused: ORDERING_PAUSED,
  };
}

async function apiCreateOrder(ctx) {
  if (ORDERING_PAUSED) throw forbidden(ORDERING_PAUSED_MSG);
  const state = db.getState();
  const body = ctx.body || {};

  const customerName = requireStr(body.customerName, 80, 'الاسم', 2);
  const phone = normalizePhone(body.phone);
  if (phone.length < 8 || phone.length > 15) throw bad('رقم الموبايل غير صحيح');
  const email = str(body.email, 120, 'الإيميل');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('الإيميل غير صحيح');
  const note = str(body.note, 600, 'الملاحظات');
  const telegram = normalizeTelegramHandle(body.telegram);

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length) throw bad('السلة فاضية');
  if (rawItems.length > 40) throw bad('عدد المنتجات في الطلب كبير');

  const paymentMethod = state.paymentMethods.find((m) => m.id === body.paymentMethodId && m.active !== false);
  if (!paymentMethod) throw bad('اختار طريقة دفع صحيحة');

  let proof = '';
  if (body.proof) proof = await saveProofImage(body.proof);
  if (paymentMethod.requiresProof !== false && !proof) throw bad('ارفع صورة إثبات الدفع');

  // Merge duplicate lines, validate stock and build server-side pricing.
  const merged = new Map();
  for (const item of rawItems) {
    const productId = String(item && item.productId || '');
    const qty = Math.round(Number(item && item.qty));
    if (!productId) throw bad('منتج غير معروف في السلة');
    if (!Number.isFinite(qty) || qty < 1 || qty > 99) throw bad('كمية غير صحيحة');
    merged.set(productId, (merged.get(productId) || 0) + qty);
  }

  const items = [];
  for (const [productId, qty] of merged) {
    const product = state.products.find((p) => p.id === productId && p.active !== false);
    if (!product) throw bad('منتج في السلة مش متاح');
    if (product.stock < qty) throw bad(`الكمية المتاحة من «${product.name}» هي ${product.stock} بس`);
    items.push({
      productId: product.id,
      name: product.name,
      nameEn: product.nameEn || '',
      price: product.price,
      qty,
      image: product.image,
    });
  }

  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  // Digital products: nothing ships, so an order is just its items.

  const buyer = currentCustomer(ctx);
  const accountForEmail = email
    ? state.customers.find((c) => c.email.toLowerCase() === email.toLowerCase())
    : null;

  const order = {
    id: db.uid('o_'),
    code: db.orderCode(),
    customerId: buyer ? buyer.id : (accountForEmail ? accountForEmail.id : ''),
    customerName,
    phone,
    telegram,
    email,
    note,
    items,
    subtotal,
    total: subtotal,
    paymentMethodId: paymentMethod.id,
    paymentMethodName: paymentMethod.name,
    proof,
    status: 'pending_payment',
    adminNote: '',
    stockRestored: false,
    history: [
      {
        at: db.nowIso(),
        status: 'pending_payment',
        by: 'العميل',
        note: 'تم إنشاء الطلب ورفع إثبات الدفع',
      },
    ],
    createdAt: db.nowIso(),
    updatedAt: db.nowIso(),
  };

  const profile = buyer || accountForEmail;
  if (profile && telegram && profile.telegram !== telegram) {
    profile.telegram = telegram;
  }

  for (const item of items) {
    const product = state.products.find((p) => p.id === item.productId);
    product.stock -= item.qty;
  }

  state.orders.unshift(order);
  db.save();
  notifyOwnerOfOrder(order, ctx.req);
  emailOrderConfirmation(order, ctx.req);

  return {
    order: {
      code: order.code,
      status: order.status,
      statusLabel: STATUS_LABELS[order.status],
      total: order.total,
      items: order.items,
      paymentMethodName: order.paymentMethodName,
      createdAt: order.createdAt,
    },
  };
}

function apiTrackOrder(ctx) {
  const state = db.getState();
  const code = str(ctx.url.searchParams.get('code'), 20, 'كود الطلب').toUpperCase();
  const phone = normalizePhone(ctx.url.searchParams.get('phone'));
  if (!code || !phone) throw bad('اكتب كود الطلب ورقم الموبايل');
  const order = state.orders.find((o) => o.code.toUpperCase() === code);
  if (!order || normalizePhone(order.phone) !== phone) {
    throw notFound('مفيش طلب بالكود والرقم دول');
  }
  return {
    order: {
      code: order.code,
      status: order.status,
      statusLabel: STATUS_LABELS[order.status],
      items: order.items,
      subtotal: order.subtotal,
      total: order.total,
      paymentMethodName: order.paymentMethodName,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      history: order.history,
      adminNote: order.adminNote,
    },
  };
}

/* ------------------------------- admin auth ----------------------- */

function apiLogin(ctx) {
  const state = db.getState();
  const ip = clientIp(ctx.req);
  if (auth.tooManyAttempts(ip)) throw new HttpError(429, 'محاولات كتير غلط. استنى 15 دقيقة وحاول تاني.');
  const username = str(ctx.body.username, 60, 'اسم المستخدم').toLowerCase();
  const password = String(ctx.body.password || '');
  const admin = state.admins.find((a) => a.username.toLowerCase() === username);
  if (!admin || !auth.verifyPassword(password, admin.passwordHash)) {
    auth.noteFailedLogin(ip);
    throw new HttpError(401, 'اسم المستخدم أو كلمة المرور غلط');
  }
  auth.clearLoginAttempts(ip);
  admin.lastLoginAt = db.nowIso();
  db.save();
  const token = auth.createSession(admin.id);
  ctx.res.setHeader(
    'Set-Cookie',
    `sid=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 3600}`
  );
  return { admin: adminPublic(admin) };
}

function apiLogout(ctx) {
  auth.destroySession(ctx.token);
  ctx.res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  return { ok: true };
}

function adminPublic(admin) {
  return {
    id: admin.id,
    username: admin.username,
    name: admin.name,
    role: admin.role || 'admin',
    createdAt: admin.createdAt,
    lastLoginAt: admin.lastLoginAt,
  };
}

/** Orders never expose the stored proof path; the admin UI uses proofUrl. */
function adminOrder(order) {
  const { proof, ...rest } = order;
  return {
    ...rest,
    telegram: order.telegram || '',
    waLink: orderWaLink(order),
    hasProof: !!proof,
    proofUrl: proof ? `/api/admin/proofs/${order.id}` : '',
  };
}

async function apiGetProof(ctx) {
  const state = db.getState();
  const order = state.orders.find((o) => o.id === ctx.params.id);
  if (!order || !order.proof) throw notFound('مفيش إثبات دفع للطلب ده');
  const headers = {
    'Content-Disposition': 'inline',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };

  // New format: the image lives in the hosted image store.
  if (order.proof.startsWith('file:')) {
    const image = await files.get(order.proof.slice('file:'.length));
    if (!image) throw notFound('ملف الإثبات مش موجود');
    ctx.res.writeHead(200, { ...headers, 'Content-Type': image.mime, 'Content-Length': image.buffer.length });
    ctx.res.end(image.buffer);
    return undefined;
  }

  // Older orders kept a data URL inline in the state.
  if (order.proof.startsWith('data:')) {
    const match = /^data:([a-z0-9.+/-]+);base64,([\s\S]*)$/i.exec(order.proof);
    if (!match) throw notFound('ملف الإثبات مش موجود');
    const buffer = Buffer.from(match[2], 'base64');
    ctx.res.writeHead(200, { ...headers, 'Content-Type': match[1], 'Content-Length': buffer.length });
    ctx.res.end(buffer);
    return undefined;
  }

  // Legacy: a file name on the server disk (kept so old orders still open).
  const name = path.basename(order.proof);
  const file = path.join(db.PROOF_DIR, name);
  if (!fs.existsSync(file)) throw notFound('ملف الإثبات مش موجود');
  const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
  const ext = path.extname(name).toLowerCase();
  ctx.res.writeHead(200, { ...headers, 'Content-Type': types[ext] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(ctx.res);
  return undefined;
}

function apiAdminState(ctx) {
  const state = db.getState();
  const stats = buildStats(state);
  return {
    admin: adminPublic(ctx.admin),
    settings: state.settings,
    categories: state.categories.slice().sort((a, b) => a.sort - b.sort),
    products: state.products.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)),
    paymentMethods: state.paymentMethods.slice().sort((a, b) => a.sort - b.sort),
    orders: state.orders.map(adminOrder),
    admins: state.admins.map(adminPublic),
    stats,
    statusLabels: STATUS_LABELS,
  };
}

function buildStats(state) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const orders = state.orders;
  const paid = orders.filter((o) => o.status === 'confirmed' || o.status === 'shipped' || o.status === 'delivered');
  return {
    ordersTotal: orders.length,
    ordersToday: orders.filter((o) => new Date(o.createdAt).getTime() >= startOfToday).length,
    pending: orders.filter((o) => o.status === 'pending_payment').length,
    confirmed: orders.filter((o) => o.status === 'confirmed').length,
    shipped: orders.filter((o) => o.status === 'shipped').length,
    delivered: orders.filter((o) => o.status === 'delivered').length,
    rejected: orders.filter((o) => o.status === 'rejected' || o.status === 'canceled').length,
    revenue: paid.reduce((sum, o) => sum + (o.total || 0), 0),
    products: state.products.length,
    lowStock: state.products.filter((p) => p.active !== false && p.stock <= 3).length,
    categories: state.categories.length,
    admins: state.admins.length,
  };
}

/* ------------------------------- admin CRUD ----------------------- */

function findOrThrow(list, id, label) {
  const item = list.find((x) => x.id === id);
  if (!item) throw notFound(`${label} غير موجود`);
  return item;
}

async function apiCreateProduct(ctx) {
  const state = db.getState();
  const b = ctx.body || {};
  const category = findOrThrow(state.categories, String(b.categoryId || ''), 'القسم');
  const product = {
    id: db.uid('p_'),
    name: requireStr(b.name, 120, 'اسم المنتج', 2),
    nameEn: str(b.nameEn, 120, 'Product name (English)'),
    categoryId: category.id,
    description: str(b.description, 2000, 'الوصف'),
    descriptionEn: str(b.descriptionEn, 2000, 'Description (English)'),
    price: numberIn(b.price, 0, 1000000, 'السعر'),
    oldPrice: b.oldPrice ? numberIn(b.oldPrice, 0, 1000000, 'السعر قبل الخصم') : 0,
    stock: Math.round(numberIn(b.stock, 0, 100000, 'المخزون')),
    image: await normalizeImage(b.image, 'الصورة'),
    featured: bool(b.featured),
    active: b.active === undefined ? true : bool(b.active),
    sort: b.sort ? numberIn(b.sort, 0, 9999, 'الترتيب') : state.products.length + 1,
    createdAt: db.nowIso(),
  };
  state.products.push(product);
  db.save();
  return { product };
}

async function apiUpdateProduct(ctx) {
  const state = db.getState();
  const product = findOrThrow(state.products, ctx.params.id, 'المنتج');
  const b = ctx.body || {};
  if (b.name !== undefined) product.name = requireStr(b.name, 120, 'اسم المنتج', 2);
  if (b.categoryId !== undefined) {
    const category = findOrThrow(state.categories, String(b.categoryId), 'القسم');
    product.categoryId = category.id;
  }
  if (b.nameEn !== undefined) product.nameEn = str(b.nameEn, 120, 'Product name (English)');
  if (b.description !== undefined) product.description = str(b.description, 2000, 'الوصف');
  if (b.descriptionEn !== undefined) product.descriptionEn = str(b.descriptionEn, 2000, 'Description (English)');
  if (b.price !== undefined) product.price = numberIn(b.price, 0, 1000000, 'السعر');
  if (b.oldPrice !== undefined) product.oldPrice = b.oldPrice ? numberIn(b.oldPrice, 0, 1000000, 'السعر قبل الخصم') : 0;
  if (b.stock !== undefined) product.stock = Math.round(numberIn(b.stock, 0, 100000, 'المخزون'));
  if (b.image !== undefined) product.image = await normalizeImage(b.image, 'الصورة');
  if (b.featured !== undefined) product.featured = bool(b.featured);
  if (b.active !== undefined) product.active = bool(b.active);
  if (b.sort !== undefined) product.sort = numberIn(b.sort, 0, 9999, 'الترتيب');
  db.save();
  return { product };
}

function apiDeleteProduct(ctx) {
  const state = db.getState();
  const index = state.products.findIndex((p) => p.id === ctx.params.id);
  if (index === -1) throw notFound('المنتج غير موجود');
  state.products.splice(index, 1);
  db.save();
  return { ok: true };
}

async function apiCreateCategory(ctx) {
  const state = db.getState();
  const b = ctx.body || {};
  const name = requireStr(b.name, 60, 'اسم القسم', 2);
  const category = {
    id: db.uid('c_'),
    name,
    nameEn: str(b.nameEn, 60, 'Category name (English)'),
    slug: str(b.slug, 40, 'الرابط') || slugify(name),
    icon: str(b.icon, 8, 'الأيقونة') || '🏷️',
    color: /^#[0-9a-fA-F]{6}$/.test(String(b.color || '')) ? b.color : '#7c5cff',
    image: await normalizeImage(b.image, 'صورة القسم'),
    sort: b.sort ? numberIn(b.sort, 0, 9999, 'الترتيب') : state.categories.length + 1,
    active: b.active === undefined ? true : bool(b.active),
  };
  state.categories.push(category);
  db.save();
  return { category };
}

async function apiUpdateCategory(ctx) {
  const state = db.getState();
  const category = findOrThrow(state.categories, ctx.params.id, 'القسم');
  const b = ctx.body || {};
  if (b.name !== undefined) category.name = requireStr(b.name, 60, 'اسم القسم', 2);
  if (b.nameEn !== undefined) category.nameEn = str(b.nameEn, 60, 'Category name (English)');
  if (b.slug !== undefined) category.slug = str(b.slug, 40, 'الرابط') || category.slug;
  if (b.icon !== undefined) category.icon = str(b.icon, 8, 'الأيقونة');
  if (b.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(b.color))) category.color = b.color;
  if (b.image !== undefined) category.image = await normalizeImage(b.image, 'صورة القسم');
  if (b.sort !== undefined) category.sort = numberIn(b.sort, 0, 9999, 'الترتيب');
  if (b.active !== undefined) category.active = bool(b.active);
  db.save();
  return { category };
}

function apiDeleteCategory(ctx) {
  const state = db.getState();
  const category = findOrThrow(state.categories, ctx.params.id, 'القسم');
  const used = state.products.filter((p) => p.categoryId === category.id).length;
  if (used) throw new HttpError(409, `القسم فيه ${used} منتج. انقلهم لقسم تاني أو احذفهم الأول.`);
  state.categories = state.categories.filter((c) => c.id !== category.id);
  db.save();
  return { ok: true };
}

function apiCreatePaymentMethod(ctx) {
  const state = db.getState();
  const b = ctx.body || {};
  const method = {
    id: db.uid('pm_'),
    name: requireStr(b.name, 60, 'اسم طريقة الدفع', 2),
    icon: str(b.icon, 8, 'الأيقونة') || '💳',
    account: str(b.account, 200, 'بيانات الحساب'),
    instructions: str(b.instructions, 800, 'التعليمات'),
    requiresProof: b.requiresProof === undefined ? true : bool(b.requiresProof),
    active: b.active === undefined ? true : bool(b.active),
    sort: b.sort ? numberIn(b.sort, 0, 9999, 'الترتيب') : state.paymentMethods.length + 1,
  };
  if (method.active && !method.account.trim()) throw bad('أضف بيانات الحساب قبل تفعيل طريقة الدفع');
  state.paymentMethods.push(method);
  db.save();
  return { paymentMethod: method };
}

function apiUpdatePaymentMethod(ctx) {
  const state = db.getState();
  const method = findOrThrow(state.paymentMethods, ctx.params.id, 'طريقة الدفع');
  const b = ctx.body || {};
  if (b.name !== undefined) method.name = requireStr(b.name, 60, 'اسم طريقة الدفع', 2);
  if (b.icon !== undefined) method.icon = str(b.icon, 8, 'الأيقونة');
  if (b.account !== undefined) method.account = str(b.account, 200, 'بيانات الحساب');
  if (b.instructions !== undefined) method.instructions = str(b.instructions, 800, 'التعليمات');
  if (b.requiresProof !== undefined) method.requiresProof = bool(b.requiresProof);
  if (b.active !== undefined) method.active = bool(b.active);
  if (b.sort !== undefined) method.sort = numberIn(b.sort, 0, 9999, 'الترتيب');
  if (method.active && !String(method.account || '').trim()) {
    throw bad('أضف بيانات الحساب قبل تفعيل طريقة الدفع');
  }
  db.save();
  return { paymentMethod: method };
}

function apiDeletePaymentMethod(ctx) {
  const state = db.getState();
  const method = findOrThrow(state.paymentMethods, ctx.params.id, 'طريقة الدفع');
  state.paymentMethods = state.paymentMethods.filter((m) => m.id !== method.id);
  db.save();
  return { ok: true };
}

function apiUpdateOrder(ctx) {
  const state = db.getState();
  const order = findOrThrow(state.orders, ctx.params.id, 'الطلب');
  const b = ctx.body || {};
  let changed = false;

  if (b.status !== undefined) {
    const next = String(b.status);
    if (!STATUSES.includes(next)) throw bad('حالة غير معروفة');
    if (next !== order.status) {
      const closing = next === 'rejected' || next === 'canceled';
      const wasClosing = order.status === 'rejected' || order.status === 'canceled';
      if (closing && !wasClosing && !order.stockRestored) {
        for (const item of order.items) {
          const product = state.products.find((p) => p.id === item.productId);
          if (product) product.stock += item.qty;
        }
        order.stockRestored = true;
      }
      if (!closing && wasClosing && order.stockRestored) {
        for (const item of order.items) {
          const product = state.products.find((p) => p.id === item.productId);
          if (product) product.stock = Math.max(0, product.stock - item.qty);
        }
        order.stockRestored = false;
      }
      order.history.push({
        at: db.nowIso(),
        status: next,
        by: ctx.admin.name || ctx.admin.username,
        note: str(b.statusNote, 300, 'ملاحظة') || '',
      });
      order.status = next;
      changed = true;
    }
  }

  if (b.adminNote !== undefined) {
    order.adminNote = str(b.adminNote, 600, 'ملاحظة الإدارة');
    changed = true;
  }

  if (changed) {
    order.updatedAt = db.nowIso();
    db.save();
  }
  return { order };
}

function apiDeleteOrder(ctx) {
  const state = db.getState();
  const index = state.orders.findIndex((o) => o.id === ctx.params.id);
  if (index === -1) throw notFound('الطلب غير موجود');
  state.orders.splice(index, 1);
  db.save();
  return { ok: true };
}

function apiUpdateSettings(ctx) {
  const state = db.getState();
  const b = ctx.body || {};
  const s = state.settings;
  if (b.siteName !== undefined) s.siteName = requireStr(b.siteName, 40, 'اسم المتجر', 1);
  if (b.tagline !== undefined) s.tagline = str(b.tagline, 120, 'الوصف القصير');
  if (b.currency !== undefined) s.currency = requireStr(b.currency, 8, 'العملة', 1);
  if (b.currencyPosition !== undefined) s.currencyPosition = b.currencyPosition === 'after' ? 'after' : 'before';
  if (b.announcement !== undefined) s.announcement = str(b.announcement, 300, 'الشريط المتحرك');
  if (b.announcementEn !== undefined) s.announcementEn = str(b.announcementEn, 300, 'Ticker (English)');
  if (b.heroBadge !== undefined) s.heroBadge = str(b.heroBadge, 60, 'شارة الهيرو');
  if (b.heroBadgeEn !== undefined) s.heroBadgeEn = str(b.heroBadgeEn, 60, 'Hero badge (English)');
  if (b.heroTitle !== undefined) s.heroTitle = str(b.heroTitle, 120, 'عنوان الهيرو');
  if (b.heroTitleEn !== undefined) s.heroTitleEn = str(b.heroTitleEn, 120, 'Hero title (English)');
  if (b.heroSub !== undefined) s.heroSub = str(b.heroSub, 300, 'نص الهيرو');
  if (b.heroSubEn !== undefined) s.heroSubEn = str(b.heroSubEn, 300, 'Hero text (English)');
  if (b.heroCta !== undefined) s.heroCta = str(b.heroCta, 40, 'زر الهيرو');
  if (b.whatsapp !== undefined) s.whatsapp = normalizePhone(b.whatsapp).slice(0, 15);
  if (b.countryCode !== undefined) s.countryCode = normalizePhone(b.countryCode).slice(0, 4);
  if (b.telegram !== undefined) s.telegram = normalizeTelegram(b.telegram);
  if (b.phone !== undefined) s.phone = str(b.phone, 40, 'الهاتف');
  if (b.email !== undefined) s.email = str(b.email, 120, 'الإيميل');
  if (b.address !== undefined) s.address = str(b.address, 200, 'العنوان');
  if (b.workHours !== undefined) s.workHours = str(b.workHours, 120, 'مواعيد العمل');
  if (b.taglineEn !== undefined) s.taglineEn = str(b.taglineEn, 120, 'Tagline (English)');
  if (b.heroCtaEn !== undefined) s.heroCtaEn = str(b.heroCtaEn, 40, 'Hero button (English)');
  if (b.orderNote !== undefined) s.orderNote = str(b.orderNote, 400, 'ملاحظة الطلب');
  if (b.orderNoteEn !== undefined) s.orderNoteEn = str(b.orderNoteEn, 400, 'Order note (English)');
  if (b.showAdminLink !== undefined) s.showAdminLink = bool(b.showAdminLink);
  if (b.social && typeof b.social === 'object') {
    s.social = {
      facebook: str(b.social.facebook, 300, 'فيسبوك'),
      instagram: str(b.social.instagram, 300, 'إنستجرام'),
      telegram: str(b.social.telegram, 300, 'تليجرام'),
      tiktok: str(b.social.tiktok, 300, 'تيك توك'),
    };
  }
  db.save();
  return { settings: s };
}

function requireOwner(ctx) {
  if ((ctx.admin.role || 'admin') !== 'owner') {
    throw forbidden('إدارة المشرفين صلاحية المالك بس');
  }
}

function ownerCount(state) {
  return state.admins.filter((a) => (a.role || 'admin') === 'owner').length;
}

function apiCreateAdmin(ctx) {
  requireOwner(ctx);
  const state = db.getState();
  const b = ctx.body || {};
  const username = requireStr(b.username, 40, 'اسم المستخدم', 3).toLowerCase();
  if (!/^[a-z0-9._-]+$/.test(username)) throw bad('اسم المستخدم بالإنجليزي والأرقام بس');
  if (state.admins.some((a) => a.username.toLowerCase() === username)) throw new HttpError(409, 'اسم المستخدم محجوز');
  const password = String(b.password || '');
  if (password.length < 8) throw bad('كلمة المرور لازم 8 حروف على الأقل');
  const admin = {
    id: db.uid('a_'),
    username,
    name: requireStr(b.name, 60, 'الاسم', 2),
    role: 'admin',
    passwordHash: auth.hashPassword(password),
    createdAt: db.nowIso(),
    lastLoginAt: '',
  };
  state.admins.push(admin);
  db.save();
  return { admin: adminPublic(admin) };
}

function apiUpdateAdmin(ctx) {
  requireOwner(ctx);
  const state = db.getState();
  const admin = findOrThrow(state.admins, ctx.params.id, 'المشرف');
  const b = ctx.body || {};
  if (b.name !== undefined) admin.name = requireStr(b.name, 60, 'الاسم', 2);
  if (b.role !== undefined) {
    const nextRole = b.role === 'owner' ? 'owner' : 'admin';
    const currentRole = admin.role || 'admin';
    if (nextRole !== currentRole) {
      if (currentRole === 'owner' && ownerCount(state) <= 1) {
        throw new HttpError(409, 'لازم يفضل مالك واحد على الأقل للمتجر');
      }
      admin.role = nextRole;
    }
  }
  if (b.password !== undefined) {
    const password = String(b.password || '');
    if (password.length < 8) throw bad('كلمة المرور لازم 8 حروف على الأقل');
    admin.passwordHash = auth.hashPassword(password);
    if (admin.id !== ctx.admin.id) auth.destroySessionsFor(admin.id);
  }
  db.save();
  return { admin: adminPublic(admin) };
}

function apiDeleteAdmin(ctx) {
  requireOwner(ctx);
  const state = db.getState();
  const admin = findOrThrow(state.admins, ctx.params.id, 'المشرف');
  if ((admin.role || 'admin') === 'owner' && ownerCount(state) <= 1) {
    throw new HttpError(409, 'مينفعش تحذف المالك الوحيد للمتجر');
  }
  if (state.admins.length <= 1) throw new HttpError(409, 'لازم يفضل مشرف واحد على الأقل');
  state.admins = state.admins.filter((a) => a.id !== admin.id);
  auth.destroySessionsFor(admin.id);
  db.save();
  return { ok: true, deletedSelf: admin.id === ctx.admin.id };
}

function apiChangePassword(ctx) {
  const state = db.getState();
  const admin = findOrThrow(state.admins, ctx.admin.id, 'المشرف');
  const current = String((ctx.body || {}).current || '');
  const next = String((ctx.body || {}).next || '');
  if (!auth.verifyPassword(current, admin.passwordHash)) throw bad('كلمة المرور الحالية غلط');
  if (next.length < 8) throw bad('كلمة المرور الجديدة لازم 8 حروف على الأقل');
  admin.passwordHash = auth.hashPassword(next);
  db.save();
  auth.destroySessionsFor(admin.id);
  return { ok: true };
}

function apiUpload(ctx) {
  const url = saveDataUrlImage((ctx.body || {}).dataUrl);
  return { url };
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

const routes = [
  { method: 'GET', path: '/api/bootstrap', handler: apiBootstrap },
  { method: 'POST', path: '/api/orders', handler: apiCreateOrder },
  { method: 'POST', path: '/api/auth/register', handler: apiRegister },
  { method: 'POST', path: '/api/auth/login', handler: apiBuyerLogin },
  { method: 'POST', path: '/api/auth/logout', handler: apiBuyerLogout },
  { method: 'GET', path: '/api/auth/me', handler: apiBuyerMe },
  { method: 'POST', path: '/api/telegram/webhook', handler: apiTelegramWebhook },
  { method: 'GET', path: '/api/admin/telegram/status', handler: apiTelegramStatus, admin: true },
  { method: 'POST', path: '/api/admin/telegram/connect', handler: apiTelegramConnect, admin: true },
  { method: 'POST', path: '/api/admin/telegram/test', handler: apiTelegramTest, admin: true },
  { method: 'DELETE', path: '/api/admin/telegram/link', handler: apiTelegramUnlink, admin: true },
  { method: 'POST', path: '/api/admin/telegram/targets/:id', handler: apiTelegramTargetToggle, admin: true },
  { method: 'DELETE', path: '/api/admin/telegram/targets/:id', handler: apiTelegramTargetRemove, admin: true },
  { method: 'GET', path: '/api/public/order/:id', handler: apiPublicOrder },
  { method: 'GET', path: '/api/admin/email/status', handler: apiEmailStatus, admin: true },
  { method: 'POST', path: '/api/admin/email/test', handler: apiEmailTest, admin: true },
  { method: 'GET', path: '/api/orders/track', handler: apiTrackOrder },
  { method: 'POST', path: '/api/admin/login', handler: apiLogin },
  { method: 'POST', path: '/api/admin/logout', handler: apiLogout, admin: true },
  { method: 'GET', path: '/api/admin/state', handler: apiAdminState, admin: true },
  { method: 'GET', path: '/api/admin/proofs/:id', handler: apiGetProof, admin: true },
  { method: 'POST', path: '/api/admin/upload', handler: apiUpload, admin: true },
  { method: 'POST', path: '/api/admin/products', handler: apiCreateProduct, admin: true },
  { method: 'PUT', path: '/api/admin/products/:id', handler: apiUpdateProduct, admin: true },
  { method: 'DELETE', path: '/api/admin/products/:id', handler: apiDeleteProduct, admin: true },
  { method: 'POST', path: '/api/admin/categories', handler: apiCreateCategory, admin: true },
  { method: 'PUT', path: '/api/admin/categories/:id', handler: apiUpdateCategory, admin: true },
  { method: 'DELETE', path: '/api/admin/categories/:id', handler: apiDeleteCategory, admin: true },
  { method: 'POST', path: '/api/admin/payment-methods', handler: apiCreatePaymentMethod, admin: true },
  { method: 'PUT', path: '/api/admin/payment-methods/:id', handler: apiUpdatePaymentMethod, admin: true },
  { method: 'DELETE', path: '/api/admin/payment-methods/:id', handler: apiDeletePaymentMethod, admin: true },
  { method: 'PATCH', path: '/api/admin/orders/:id', handler: apiUpdateOrder, admin: true },
  { method: 'DELETE', path: '/api/admin/orders/:id', handler: apiDeleteOrder, admin: true },
  { method: 'PUT', path: '/api/admin/settings', handler: apiUpdateSettings, admin: true },
  { method: 'POST', path: '/api/admin/admins', handler: apiCreateAdmin, admin: true },
  { method: 'PUT', path: '/api/admin/admins/:id', handler: apiUpdateAdmin, admin: true },
  { method: 'DELETE', path: '/api/admin/admins/:id', handler: apiDeleteAdmin, admin: true },
  { method: 'POST', path: '/api/admin/password', handler: apiChangePassword, admin: true },
];

function matchRoute(method, pathname) {
  for (const route of routes) {
    if (route.method !== method) continue;
    const want = route.path.split('/');
    const got = pathname.split('/');
    if (want.length !== got.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < want.length; i += 1) {
      if (want[i].startsWith(':')) params[want[i].slice(1)] = decodeURIComponent(got[i]);
      else if (want[i] !== got[i]) { ok = false; break; }
    }
    if (ok) return { route, params };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Static files                                                        */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function serveFile(res, filePath, { cache = false } = {}) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('الصفحة غير موجودة');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': cache ? 'public, max-age=604800' : 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

/** Payment proofs live in the same store but are never served from the public
 *  /files/ route, even to someone who guesses or is given their id. */
function isPrivateImage(id) {
  if (files.isPrivateId(id)) return true;
  const state = db.getState();
  return (state.orders || []).some((order) => order.proof === 'file:' + id);
}

async function serveStoredImage(res, id) {
  let image = null;
  if (isPrivateImage(id)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('الصورة مش موجودة');
    return;
  }
  try {
    image = await files.get(id);
  } catch (err) {
    console.error('image read failed:', err.message);
  }
  if (!image) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('الصورة مش موجودة');
    return;
  }
  res.writeHead(200, {
    'Content-Type': image.mime,
    'Content-Length': image.buffer.length,
    'Cache-Control': 'public, max-age=604800',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(image.buffer);
}

/**
 * Old orders and the seed data point at files on the server disk. Copy anything
 * still on disk into the hosted image store once, so it survives the next
 * restart, and rewrite the reference.
 */
async function migrateDiskImages() {
  const state = db.getState();
  let changed = false;
  for (const order of state.orders) {
    if (!order.proof || order.proof.startsWith('file:') || order.proof.startsWith('data:')) continue;
    const name = path.basename(order.proof);
    // Older orders kept a file name on the server disk; the bundled sample proof
    // is also accepted so the seeded orders stay viewable on a fresh host.
    const file = [path.join(db.PROOF_DIR, name), path.join(__dirname, 'assets', name)].find((p) => fs.existsSync(p));
    if (!file) continue;
    try {
      const buffer = fs.readFileSync(file);
      const ext = path.extname(file).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
      const id = await files.put(buffer, mime, 'private');
      order.proof = 'file:' + id;
      changed = true;
    } catch (err) {
      console.error('proof migration skipped:', err.message);
    }
  }
  if (changed) db.save();
}

function handleStatic(req, res, pathname) {
  if (pathname === '/' || pathname === '/index.html') {
    return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
  }
  if (pathname.startsWith('/order/')) {
    return serveFile(res, path.join(PUBLIC_DIR, 'order.html'));
  }
  if (pathname === '/admin' || pathname === '/admin/') {
    return serveFile(res, path.join(PUBLIC_DIR, 'admin.html'));
  }
  if (pathname.startsWith('/uploads/')) {
    const name = path.basename(pathname);
    if (!/^[A-Za-z0-9._-]+$/.test(name)) return serveFile(res, '/nonexistent');
    return serveFile(res, path.join(db.UPLOAD_DIR, name), { cache: true });
  }
  if (pathname.startsWith('/files/')) {
    return serveStoredImage(res, pathname.slice('/files/'.length));
  }
  const safe = pathname.replace(/^\/+/, '');
  if (safe.includes('..')) return serveFile(res, '/nonexistent');
  return serveFile(res, path.join(PUBLIC_DIR, safe));
}

/* ------------------------------------------------------------------ */
/* Order spam guard                                                    */
/* ------------------------------------------------------------------ */

const orderAttempts = new Map();
function checkOrderRate(ip) {
  const now = Date.now();
  const entry = orderAttempts.get(ip) || { count: 0, first: now };
  if (now - entry.first > 60 * 60 * 1000) {
    entry.count = 0;
    entry.first = now;
  }
  entry.count += 1;
  orderAttempts.set(ip, entry);
  if (entry.count > 25) throw new HttpError(429, 'طلبات كتير من نفس الجهاز. حاول بعد شوية.');
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

// In-memory counters for the liveness route, so the store's own log stream
// proves the external keep-alive checks are arriving.
let healthPings = 0;
let healthLastPing = null;

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let pathname = url.pathname;
  try { pathname = decodeURIComponent(pathname); } catch { /* keep raw */ }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');

  // Liveness probe for the external uptime monitor. Deliberately cheap: no
  // session, no state read, no database round-trip, so pinging it every few
  // minutes costs nothing and cannot be used to probe the store.
  if (pathname === '/health') {
    healthPings += 1;
    healthLastPing = new Date().toISOString();
    // Logged so the host's own log stream shows each external check arriving,
    // which is how the keep-alive monitor is verified from the server side.
    console.log(`[health] ping #${healthPings} ${healthLastPing} uptime=${Math.round(process.uptime())}s`);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({
      ok: true,
      uptime: Math.round(process.uptime()),
      pings: healthPings,
      lastPing: healthLastPing,
    }));
    return;
  }

  const match = matchRoute(req.method, pathname);

  if (!match) {
    if (pathname.startsWith('/api/')) return json(res, 404, { error: 'مسار غير موجود' });
    return handleStatic(req, res, pathname);
  }

  const ctx = { req, res, url, params: match.params, body: {}, token: parseCookies(req).sid, admin: null };

  try {
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) ctx.body = await readBody(req);

    if (match.route.admin) {
      const session = auth.getSession(ctx.token);
      if (!session) throw new HttpError(401, 'لازم تسجل دخول');
      const state = db.getState();
      const admin = state.admins.find((a) => a.id === session.adminId);
      if (!admin) {
        auth.destroySession(ctx.token);
        throw new HttpError(401, 'الحساب ده مش موجود');
      }
      ctx.admin = admin;
    }

    if (req.method === 'POST' && pathname === '/api/orders') checkOrderRate(clientIp(req));

    const result = await match.route.handler(ctx);
    if (result !== undefined) json(res, 200, result);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[api]', pathname, err);
    json(res, status, { error: translateError(err.message || 'حصل خطأ غير متوقع', req) });
  } finally {
    if (process.env.LOG_REQUESTS) console.log(req.method, pathname, res.statusCode, Date.now() - started + 'ms');
  }
});

setInterval(auth.pruneSessions, 30 * 60 * 1000).unref();

db.init()
  .then(() => migrateDiskImages())
  .then(() => auth.initSessions())
  .then(async () => {
    if (telegram.configured() && process.env.PUBLIC_BASE_URL) {
      const url = `${String(process.env.PUBLIC_BASE_URL).replace(/\/+$/, '')}/api/telegram/webhook`;
      const res = await telegram.setWebhook(url);
      console.log(res.ok ? `  telegram: webhook set to ${url}` : `  telegram: webhook failed — ${res.description}`);
    }
  })
  .then(() => {
    ensureAdmin();
    server.listen(PORT, HOST, () => {
      console.log(`\n  متجر ${db.getState().settings.siteName} شغّال على http://localhost:${PORT}`);
      console.log(`  لوحة التحكم: http://localhost:${PORT}/admin\n`);
    });
  })
  .catch((err) => {
    console.error('failed to start:', err);
    process.exit(1);
  });

process.on('SIGINT', () => {
  db.save().finally(() => process.exit(0));
});
