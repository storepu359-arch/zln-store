'use strict';

/*
 * Checks what the order alert actually contains: one-tap WhatsApp and Telegram
 * links to the buyer, built from what the buyer typed.
 *
 * The bot calls are pointed at a local stub, so nothing is sent to Telegram.
 *
 * Run: node test/alert-links.js
 */

const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const STORE_PORT = 3220;
const TG_PORT = 3221;
const ADMIN_PASSWORD = 'AlertOwner12345';
const PROOF = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let pass = 0;
let fail = 0;
function ok(name, condition, extra) {
  if (condition) {
    pass += 1;
    console.log('  ✓ ' + name);
  } else {
    fail += 1;
    console.log('  ✗ ' + name + (extra ? ' — ' + JSON.stringify(extra).slice(0, 400) : ''));
  }
}

/* --- stand-in Telegram API -------------------------------------------- */

const sent = [];
const tgServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let parsed = {};
    try { parsed = JSON.parse(body); } catch { parsed = {}; }
    sent.push({ url: req.url, text: parsed.text || '', chatId: parsed.chat_id });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, result: { message_id: sent.length } }));
  });
});

/* --- the store --------------------------------------------------------- */

let child = null;

function startStore() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      env: {
        ...process.env,
        PORT: String(STORE_PORT),
        ADMIN_PASSWORD,
        TELEGRAM_BOT_TOKEN: '111111:TEST',
        TELEGRAM_API_BASE: `http://localhost:${TG_PORT}`,
        UPSTASH_REDIS_REST_URL: '',
        UPSTASH_REDIS_REST_TOKEN: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const onData = (chunk) => {
      out += chunk.toString();
      if (out.includes('شغّال على')) resolve();
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    setTimeout(() => reject(new Error('server did not start in time:\n' + out.slice(-400))), 20000);
  });
}

function stopStore() {
  return new Promise((resolve) => {
    if (!child) return resolve();
    child.on('exit', () => resolve());
    child.kill('SIGKILL');
    return undefined;
  });
}

async function call(pathname, options = {}, cookie = '') {
  const res = await fetch(`http://localhost:${STORE_PORT}${pathname}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(options.headers || {}),
    },
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data, setCookie: res.headers.getSetCookie ? res.headers.getSetCookie() : [] };
}

(async () => {
  await new Promise((resolve) => tgServer.listen(TG_PORT, resolve));
  try {
    await startStore();

    const login = await call('/api/admin/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: ADMIN_PASSWORD }) });
    const cookie = (login.setCookie[0] || '').split(';')[0];
    ok('admin signs in', login.status === 200 && cookie.startsWith('sid='), login.status);

    // Link a destination the way a real chat does, then activate a payment route.
    const startMessage = { message: { chat: { id: 777, type: 'private', username: 'buyer_bot_owner', first_name: 'Owner' }, text: '/start' } };
    const noSecret = await call('/api/telegram/webhook', { method: 'POST', body: JSON.stringify(startMessage) });
    ok('webhook without the secret is refused', noSecret.status === 401, noSecret.status);

    const secret = require('crypto').createHash('sha256').update('zln-tg:111111:TEST').digest('hex').slice(0, 32);
    const linked = await call('/api/telegram/webhook', {
      method: 'POST',
      body: JSON.stringify(startMessage),
      headers: { 'x-telegram-bot-api-secret-token': secret },
    });
    ok('a real /start links the chat', linked.status === 200, linked.status);

    const state = await call('/api/admin/state', {}, cookie);
    const method = state.data.paymentMethods[0];
    const activated = await call(`/api/admin/payment-methods/${method.id}`, {
      method: 'PUT',
      body: JSON.stringify({ account: 'IBAN GB00 TEST 0000 1111', instructions: 'حوّل على الحساب ده', active: true }),
    }, cookie);
    ok('payment method activated for the test', activated.status === 200, activated.data);

    const product = (await call('/api/bootstrap')).data.products[0];

    console.log('\n== an order with an international phone and a Telegram handle ==');
    const order = await call('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        customerName: 'سارة',
        phone: '+20 101 234 5678',
        telegram: '@sara_store',
        paymentMethodId: method.id,
        proof: PROOF,
        items: [{ productId: product.id, qty: 1 }],
      }),
    });
    ok('order created', order.status === 200, order.data);

    await new Promise((resolve) => setTimeout(resolve, 300));

    const alert = sent.find((m) => String(m.chatId) === '777' && m.text.includes('🛒'));
    ok('the alert reached the linked chat', Boolean(alert), sent.map((m) => m.chatId));
    const text = alert ? alert.text : '';
    ok('alert links the buyer on WhatsApp', text.includes('https://wa.me/201012345678'), text.slice(0, 300));
    ok('alert links the buyer on Telegram', text.includes('https://t.me/sara_store'), text.slice(0, 300));
    ok('alert still carries the order page and admin links', text.includes('/order/') && text.includes('/admin#order='), text.slice(-300));

    const saved = (await call('/api/admin/state', {}, cookie)).data.orders.find((o) => o.code === (order.data.order && order.data.order.code));
    ok('admin order keeps the handle', saved && saved.telegram === 'sara_store', saved && saved.telegram);
    ok('admin order carries the WhatsApp link', saved && saved.waLink === '201012345678', saved && saved.waLink);

    console.log('\n== a local number with no dialing code set ==');
    const local = await call('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ customerName: 'محلي', phone: '01012345678', paymentMethodId: method.id, proof: PROOF, items: [{ productId: product.id, qty: 1 }] }),
    });
    ok('local order created', local.status === 200, local.data);
    const localSaved = (await call('/api/admin/state', {}, cookie)).data.orders.find((o) => o.code === (local.data.order && local.data.order.code));
    ok('no link is invented without a dialing code', localSaved && localSaved.waLink === '', localSaved && localSaved.waLink);

    const withCode = await call('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ countryCode: '971' }) }, cookie);
    ok('dialing code saved', withCode.status === 200, withCode.status);
    const afterCode = (await call('/api/admin/state', {}, cookie)).data.orders.find((o) => o.code === (local.data.order && local.data.order.code));
    ok('local number gets the store dialing code', afterCode && afterCode.waLink === '9711012345678', afterCode && afterCode.waLink);

    console.log('\n== checkout never blocks on the Telegram field ==');
    const noTg = await call('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ customerName: 'بدون تليجرام', phone: '+971 50 123 4567', paymentMethodId: method.id, proof: PROOF, items: [{ productId: product.id, qty: 1 }] }),
    });
    ok('order without a Telegram handle is accepted', noTg.status === 200, noTg.data);
    const badTg = await call('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ customerName: 'اسم غلط', phone: '+971 50 123 4568', telegram: 'not a handle!!', paymentMethodId: method.id, proof: PROOF, items: [{ productId: product.id, qty: 1 }] }),
    });
    ok('a bad Telegram handle does not block the order', badTg.status === 200, badTg.data);
    const badSaved = (await call('/api/admin/state', {}, cookie)).data.orders.find((o) => o.code === (badTg.data.order && badTg.data.order.code));
    ok('a bad handle is dropped instead of linked', badSaved && badSaved.telegram === '', badSaved && badSaved.telegram);
  } catch (err) {
    fail += 1;
    console.log('  ✗ unexpected error — ' + err.message);
  } finally {
    await stopStore();
    tgServer.close();
  }
  console.log(`\n${fail ? 'FAILED' : 'ALL PASS'} — ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
