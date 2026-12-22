'use strict';

/*
 * Proves admin and buyer sessions survive a server restart.
 *
 * Starts a tiny stand-in for the hosted key-value store (the same REST shape
 * Upstash exposes), boots the store against it, signs in, kills the process,
 * boots it again and checks both sessions still work.
 *
 * Run: node test/session-persist.js
 */

const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const STORE_PORT = 3210;
const KV_PORT = 3211;
const ADMIN_PASSWORD = 'PersistOwner12345';

let pass = 0;
let fail = 0;
function ok(name, condition, extra) {
  if (condition) {
    pass += 1;
    console.log('  ✓ ' + name);
  } else {
    fail += 1;
    console.log('  ✗ ' + name + (extra ? ' — ' + JSON.stringify(extra).slice(0, 300) : ''));
  }
}

/* --- stand-in key/value store ---------------------------------------- */

const kv = new Map();
const kvServer = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const send = (body) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (parts[0] === 'get' && parts[1]) return send({ result: kv.has(parts[1]) ? kv.get(parts[1]) : null });
  if (parts[0] === 'del' && parts[1]) {
    kv.delete(parts[1]);
    return send({ result: 1 });
  }
  if (parts[0] === 'set' && parts[1]) {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      kv.set(parts[1], body);
      send({ result: 'OK' });
    });
    return undefined;
  }
  res.writeHead(404).end('{}');
  return undefined;
});

/* --- the store itself ------------------------------------------------- */

let child = null;

function startStore() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      env: {
        ...process.env,
        PORT: String(STORE_PORT),
        ADMIN_PASSWORD,
        UPSTASH_REDIS_REST_URL: `http://localhost:${KV_PORT}`,
        UPSTASH_REDIS_REST_TOKEN: 'test-token',
        STATE_KEY: 'test_state',
        TELEGRAM_BOT_TOKEN: '',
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
    child.on('exit', (code) => {
      if (code !== 0 && code !== null && !out.includes('شغّال على')) reject(new Error('server exited: ' + code + '\n' + out.slice(-400)));
    });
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
    },
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data, setCookie: res.headers.getSetCookie ? res.headers.getSetCookie() : [] };
}

function cookieOf(result, name) {
  for (const raw of result.setCookie || []) {
    const first = raw.split(';')[0];
    if (first.startsWith(name + '=')) return first;
  }
  return '';
}

(async () => {
  await new Promise((resolve) => kvServer.listen(KV_PORT, resolve));
  try {
    console.log('\n== boot, sign in, restart ==');
    await startStore();

    const adminLogin = await call('/api/admin/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: ADMIN_PASSWORD }) });
    ok('admin signs in', adminLogin.status === 200, adminLogin.status);
    const adminCookie = cookieOf(adminLogin, 'sid');
    ok('admin cookie issued', Boolean(adminCookie));

    const email = `persist${Date.now()}@example.com`;
    const buyer = await call('/api/auth/register', { method: 'POST', body: JSON.stringify({ name: 'مشتري', email, password: 'BuyerPass12345', phone: '01000000000' }) });
    ok('buyer registers', buyer.status === 200 || buyer.status === 201, buyer.status);
    const buyerCookie = cookieOf(buyer, 'bid');
    ok('buyer cookie issued', Boolean(buyerCookie));

    // Let the queued session write reach the store before the process dies.
    await new Promise((resolve) => setTimeout(resolve, 400));

    await stopStore();

    console.log('\n== after restart ==');
    await startStore();

    const adminMe = await call('/api/admin/state', {}, adminCookie);
    ok('admin still signed in after restart', adminMe.status === 200, adminMe.status);

    const buyerMe = await call('/api/auth/me', {}, buyerCookie);
    ok('buyer still signed in after restart', buyerMe.status === 200, buyerMe.status);

    const logout = await call('/api/admin/logout', { method: 'POST', body: '{}' }, adminCookie);
    ok('admin signs out', logout.status === 200, logout.status);
    const afterLogout = await call('/api/admin/state', {}, adminCookie);
    ok('signed-out admin session is refused', afterLogout.status === 401, afterLogout.status);
    await stopStore();
    await startStore();
    const afterLogoutRestart = await call('/api/admin/state', {}, adminCookie);
    ok('sign-out survives a restart too', afterLogoutRestart.status === 401, afterLogoutRestart.status);
  } catch (err) {
    fail += 1;
    console.log('  ✗ unexpected error — ' + err.message);
  } finally {
    await stopStore();
    kvServer.close();
  }
  console.log(`\n${fail ? 'FAILED' : 'ALL PASS'} — ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
