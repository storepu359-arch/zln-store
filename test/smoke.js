'use strict';

/* End-to-end smoke test: node test/smoke.js [baseUrl] */

const BASE = process.argv[2] || 'http://localhost:3000';
let pass = 0;
let fail = 0;
const failures = [];

function ok(name, condition, extra) {
  if (condition) {
    pass += 1;
    console.log('  ✓ ' + name);
  } else {
    fail += 1;
    failures.push(name + (extra ? ' — ' + JSON.stringify(extra).slice(0, 300) : ''));
    console.log('  ✗ ' + name + (extra ? ' — ' + JSON.stringify(extra).slice(0, 300) : ''));
  }
}

async function call(path, options = {}, cookie = '') {
  const res = await fetch(BASE + path, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(options.headers || {}),
    },
  });
  let data = null;
  const type = res.headers.get('content-type') || '';
  if (type.includes('application/json')) {
    try { data = await res.json(); } catch { data = null; }
  } else {
    data = await res.arrayBuffer();
  }
  return { status: res.status, data, headers: res.headers, type };
}

const PROOF = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

(async () => {
  console.log('\n== public storefront / defaults ==');
  const boot = await call('/api/bootstrap');
  ok('bootstrap 200', boot.status === 200);
  ok('5 categories seeded', (boot.data.categories || []).length === 5, boot.data.categories && boot.data.categories.length);
  ok('14 products seeded', (boot.data.products || []).length === 14);
  ok('4 payment methods seeded (all hidden)', (boot.data.paymentMethods || []).length === 0);
  ok('no payment method is live by default', (boot.data.paymentMethods || []).length === 0, boot.data.paymentMethods);
  ok('currency is configurable and set', typeof boot.data.settings.currency === 'string' && boot.data.settings.currency.length > 0, boot.data.settings.currency);
  ok('currency position is set', ['before', 'after'].includes(boot.data.settings.currencyPosition), boot.data.settings.currencyPosition);

  const productA = boot.data.products[0];
  const productB = boot.data.products[1];
  const stockA = productA.stock;

  console.log('\n== language layer ==');
  ok('products carry an English name', (boot.data.products[0] || {}).nameEn && boot.data.products[0].nameEn.length > 2, boot.data.products[0] && boot.data.products[0].nameEn);
  ok('categories carry an English name', (boot.data.categories[0] || {}).nameEn && boot.data.categories[0].nameEn.length > 2, boot.data.categories[0] && boot.data.categories[0].nameEn);
  ok('English description seeded', Boolean((boot.data.products[0] || {}).descriptionEn));
  ok('English store copy seeded', Boolean(boot.data.settings.heroTitleEn && boot.data.settings.taglineEn), boot.data.settings.heroTitleEn);
  ok('no shipping fee settings any more', boot.data.settings.shippingFee === undefined && boot.data.settings.freeShippingOver === undefined, Object.keys(boot.data.settings).filter((k) => /shipping/i.test(k)));
  const enError = await call('/api/auth/login', { method: 'POST', headers: { 'x-lang': 'en' }, body: JSON.stringify({ email: 'nobody@example.com', password: 'whatever1' }) });
  ok('errors come back in English when asked', enError.status === 401 && enError.data.error === 'Wrong email or password', enError.data);
  const arError = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'nobody@example.com', password: 'whatever1' }) });
  ok('errors stay Arabic by default', arError.status === 401 && /[\u0600-\u06FF]/.test(arError.data.error), arError.data);

  console.log('\n== ordering is blocked until a payment route is configured ==');
  const blocked = await call('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ customerName: 'تست', phone: '01000000000', paymentMethodId: 'pm_bank', items: [{ productId: productA.id, qty: 1 }], proof: PROOF }),
  });
  ok('order with disabled payment method rejected', blocked.status === 400, blocked.data);

  console.log('\n== admin auth + roles ==');
  const noAuth = await call('/api/admin/state');
  ok('admin state needs login', noAuth.status === 401);
  const badLogin = await call('/api/admin/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'wrong' }) });
  ok('wrong password rejected', badLogin.status === 401);

  const login = await call('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: process.env.ADMIN_PASSWORD || 'Admin@12345' }),
  });
  ok('login works', login.status === 200 && !!login.data.admin, login.data);
  ok('first account is the owner', login.data.admin.role === 'owner', login.data.admin);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  ok('session cookie set', cookie.startsWith('sid='), cookie);

  const state = await call('/api/admin/state', {}, cookie);
  ok('admin state 200', state.status === 200);
  ok('all 4 payment methods visible to admin', state.data.paymentMethods.length === 4);
  ok('orders visible to admin', state.data.orders.length >= 2);

  console.log('\n== payment route setup guard ==');
  const activateEmpty = await call(`/api/admin/payment-methods/${state.data.paymentMethods[0].id}`, {
    method: 'PUT', body: JSON.stringify({ active: true }),
  }, cookie);
  ok('cannot activate a method without a destination', activateEmpty.status === 400, activateEmpty.data);

  const configured = await call(`/api/admin/payment-methods/${state.data.paymentMethods[0].id}`, {
    method: 'PUT',
    body: JSON.stringify({ account: 'IBAN GB00 TEST 0000 1111', instructions: 'حوّل على الحساب ده وارفع صورة التحويل', active: true }),
  }, cookie);
  ok('configure + activate payment method', configured.status === 200 && configured.data.paymentMethod.active === true, configured.data);
  const publicAfter = await call('/api/bootstrap');
  ok('active method now public', publicAfter.data.paymentMethods.length === 1);

  const bilingual = await call(`/api/admin/products/${productA.id}`, {
    method: 'PUT',
    body: JSON.stringify({ nameEn: 'English product name', descriptionEn: 'English description' }),
  }, cookie);
  ok('admin can set the English name', bilingual.status === 200 && bilingual.data.product.nameEn === 'English product name', bilingual.data && bilingual.data.product && bilingual.data.product.nameEn);
  const afterBilingual = await call('/api/bootstrap');
  ok('the storefront receives both names', (afterBilingual.data.products.find((p) => p.id === productA.id) || {}).nameEn === 'English product name');
  ok('the Arabic name is untouched', (afterBilingual.data.products.find((p) => p.id === productA.id) || {}).name === productA.name);
  const fallback = await call(`/api/admin/products/${productB.id}`, { method: 'PUT', body: JSON.stringify({ nameEn: '' }) }, cookie);
  ok('English name can be cleared for the fallback', fallback.status === 200 && fallback.data.product.nameEn === '', fallback.data && fallback.data.product);

  console.log('\n== order flow ==');
  const badOrder = await call('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ customerName: 'تست', phone: '01000000000', paymentMethodId: state.data.paymentMethods[0].id, items: [{ productId: productA.id, qty: 1 }] }),
  });
  ok('order without proof rejected', badOrder.status === 400, badOrder.data);

  const orderRes = await call('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      customerName: 'أحمد تجريبي',
      phone: '01099998888',
      telegram: '@ahmed_test',
      email: 'test@example.com',
      note: 'اختبار',
      paymentMethodId: state.data.paymentMethods[0].id,
      proof: PROOF,
      items: [{ productId: productA.id, qty: 2 }, { productId: productB.id, qty: 1 }],
    }),
  });
  ok('order created', orderRes.status === 200 && !!orderRes.data.order, orderRes.data);
  const order = orderRes.data.order;
  ok('server computed total', order.total === productA.price * 2 + productB.price, { got: order.total });
  ok('order starts pending payment', order.status === 'pending_payment');
  ok('order has readable code', /^ES-[A-Z0-9]{5}$/.test(order.code), order.code);



  const afterOrder = await call('/api/bootstrap');
  ok('stock decremented', afterOrder.data.products.find((p) => p.id === productA.id).stock === stockA - 2);
  const orderRecord = (await call('/api/admin/state', {}, cookie)).data.orders.find((o) => o.code === order.code);
  ok('an order carries no shipping', orderRecord && orderRecord.shipping === undefined, orderRecord && orderRecord.shipping);
  ok('order total is just the items', orderRecord && orderRecord.total === orderRecord.subtotal, orderRecord && [orderRecord.subtotal, orderRecord.total]);

  const enOrder = await call('/api/orders', {
    method: 'POST',
    headers: { 'x-lang': 'en' },
    body: JSON.stringify({ customerName: 'English buyer', phone: '+971 50 999 8877', telegram: '@english_buyer', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: productB.id, qty: 1 }] }),
  });
  ok('an order completes with the store in English', enOrder.status === 200 && !!enOrder.data.order, enOrder.data);
  const enBad = await call('/api/orders', { method: 'POST', headers: { 'x-lang': 'en' }, body: JSON.stringify({ customerName: 'English buyer', phone: '1', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: productB.id, qty: 1 }] }) });
  ok('an English checkout gets an English validation error', enBad.status === 400 && enBad.data.error === 'That mobile number is not valid', enBad.data);

  const withTg = await call('/api/admin/state', {}, cookie);
  const savedOrder = (withTg.data.orders || []).find((o) => o.code === order.code);
  ok('buyer telegram handle saved on the order', savedOrder && savedOrder.telegram === 'ahmed_test', savedOrder && savedOrder.telegram);
  ok('no wa link for a local number until a dialing code is set', savedOrder && savedOrder.waLink === '', savedOrder && savedOrder.waLink);
  const ccSave = await call('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ countryCode: '971' }) }, cookie);
  ok('dialing code saved', ccSave.status === 200, ccSave.status);
  const withCc = await call('/api/admin/state', {}, cookie);
  const localOrder = (withCc.data.orders || []).find((o) => o.code === order.code);
  ok('local number gets the store dialing code', localOrder && localOrder.waLink === '9711099998888', localOrder && localOrder.waLink);
  const intl = await call('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ customerName: 'دولي', phone: '+44 7700 900123', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: productA.id, qty: 1 }] }),
  });
  ok('international order created', intl.status === 200, intl.data);
  const withIntl = await call('/api/admin/state', {}, cookie);
  const intlOrder = (withIntl.data.orders || []).find((o) => o.code === (intl.data.order && intl.data.order.code));
  ok('international number is left exactly as typed', intlOrder && intlOrder.waLink === '447700900123', intlOrder && intlOrder.waLink);

  console.log('\n== payment proof privacy ==');
  const track = await call(`/api/orders/track?code=${order.code}&phone=01099998888`);
  ok('track works', track.status === 200);
  ok('public tracking carries no proof', !JSON.stringify(track.data).includes('proof'), Object.keys(track.data.order));
  const adminState = await call('/api/admin/state', {}, cookie);
  const adminOrderRow = adminState.data.orders.find((o) => o.code === order.code);
  ok('admin sees a proof url, not a file path', !!adminOrderRow.proofUrl && adminOrderRow.proof === undefined, adminOrderRow.proofUrl);
  ok('proof url points at an admin route', adminOrderRow.proofUrl.startsWith('/api/admin/proofs/'), adminOrderRow.proofUrl);
  const proofAnon = await call(adminOrderRow.proofUrl);
  ok('proof is not public', proofAnon.status === 401, proofAnon.status);
  const proofAdmin = await call(adminOrderRow.proofUrl, {}, cookie);
  ok('proof loads for an authorized admin', proofAdmin.status === 200 && /image\//.test(proofAdmin.type), { status: proofAdmin.status, type: proofAdmin.type });
  const proofWrongRoute = await call(adminOrderRow.proofUrl.replace('/api/admin/proofs/', '/uploads/'));
  ok('proof is not reachable through the public upload path', proofWrongRoute.status === 404, proofWrongRoute.status);
  // The proof image itself must not be fetchable from the public image route,
  // even by someone who knows its id.
  await new Promise((r) => setTimeout(r, 300));
  let proofId = '';
  try {
    const raw = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'store.json'), 'utf8'));
    const stored = (raw.orders || []).find((o) => o.code === order.code);
    proofId = String((stored && stored.proof) || '').replace(/^file:/, '');
  } catch (err) { /* local state file not readable: the id check below is skipped */ }
  if (proofId) {
    ok('proof image gets a private id', proofId.startsWith('g_'), proofId);
    const proofDirect = await call('/files/' + proofId);
    ok('proof image is not served from the public image route', proofDirect.status === 404, proofDirect.status);
  }

  console.log('\n== order management ==');
  const confirm = await call(`/api/admin/orders/${adminOrderRow.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed', statusNote: 'تم استلام التحويل' }) }, cookie);
  ok('confirm payment', confirm.status === 200 && confirm.data.order.status === 'confirmed', confirm.data);
  const deliver = await call(`/api/admin/orders/${adminOrderRow.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'delivered' }) }, cookie);
  ok('mark delivered', deliver.data.order.status === 'delivered');

  const order2 = await call('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ customerName: 'رفض تجريبي', phone: '01011112222', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: productA.id, qty: 3 }] }),
  });
  const state2 = await call('/api/admin/state', {}, cookie);
  const row2 = state2.data.orders.find((o) => o.code === order2.data.order.code);
  const stockBeforeReject = state2.data.products.find((p) => p.id === productA.id).stock;
  await call(`/api/admin/orders/${row2.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'rejected' }) }, cookie);
  const state3 = await call('/api/admin/state', {}, cookie);
  ok('reject restores stock', state3.data.products.find((p) => p.id === productA.id).stock === stockBeforeReject + 3);

  console.log('\n== catalog management ==');
  const cat = await call('/api/admin/categories', { method: 'POST', body: JSON.stringify({ name: 'قسم اختبار', icon: '🧪', color: '#12ab34' }) }, cookie);
  ok('create category', cat.status === 200 && !!cat.data.category);
  const newCatId = cat.data.category.id;
  const prod = await call('/api/admin/products', {
    method: 'POST',
    body: JSON.stringify({ name: 'منتج اختبار', categoryId: newCatId, price: 123, stock: 7, description: 'وصف', featured: true }),
  }, cookie);
  ok('create product', prod.status === 200 && prod.data.product.price === 123);
  const newProdId = prod.data.product.id;
  const upd = await call(`/api/admin/products/${newProdId}`, { method: 'PUT', body: JSON.stringify({ price: 150, stock: 9 }) }, cookie);
  ok('update product', upd.data.product.price === 150 && upd.data.product.stock === 9);
  const delCatUsed = await call(`/api/admin/categories/${newCatId}`, { method: 'DELETE' }, cookie);
  ok('cannot delete category with products', delCatUsed.status === 409);
  const publicNow = await call('/api/bootstrap');
  ok('new product visible publicly', publicNow.data.products.some((p) => p.id === newProdId));
  ok('new category visible publicly', publicNow.data.categories.some((c) => c.id === newCatId));
  await call(`/api/admin/products/${newProdId}`, { method: 'DELETE' }, cookie);
  const delCat = await call(`/api/admin/categories/${newCatId}`, { method: 'DELETE' }, cookie);
  ok('delete empty category', delCat.status === 200);

  console.log('\n== uploaded images live in the store, not on the server disk ==');
  const imgProd = await call('/api/admin/products', {
    method: 'POST',
    body: JSON.stringify({ name: 'منتج صورة', categoryId: productA.categoryId, price: 10, stock: 1, image: PROOF }),
  }, cookie);
  ok('product with an uploaded image is created', imgProd.status === 200, imgProd.data);
  const imgUrl = imgProd.data && imgProd.data.product && imgProd.data.product.image;
  ok('uploaded image is stored by reference', /^\/files\/f_[a-f0-9]{24}$/.test(String(imgUrl)), imgUrl);
  const imgGet = await call(String(imgUrl));
  ok('stored image is served to shoppers', imgGet.status === 200 && /image\//.test(imgGet.type), { status: imgGet.status, type: imgGet.type });
  const imgMissing = await call('/files/f_000000000000000000000000');
  ok('unknown image id is 404', imgMissing.status === 404, imgMissing.status);
  if (imgProd.data && imgProd.data.product) {
    await call(`/api/admin/products/${imgProd.data.product.id}`, { method: 'DELETE' }, cookie);
  }

  console.log('\n== buyer accounts ==');
  const reg = await call('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'مشتري تجريبي', email: 'buyer1@example.com', phone: '01055556666', password: 'BuyerPass123' }),
  });
  ok('buyer can register', reg.status === 200 && !!reg.data.customer, reg.data);
  const buyerCookie = (reg.headers.get('set-cookie') || '').split(';')[0];
  ok('registration sets a session cookie', buyerCookie.startsWith('bid='), buyerCookie);
  const dupReg = await call('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'مكرر', email: 'buyer1@example.com', password: 'BuyerPass123' }),
  });
  ok('duplicate email blocked', dupReg.status === 409, dupReg.status);
  const weakPw = await call('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'ضعيف', email: 'weak@example.com', password: '123' }),
  });
  ok('short password blocked', weakPw.status === 400, weakPw.status);

  const meAnon = await call('/api/auth/me');
  ok('account page needs a sign-in', meAnon.status === 401, meAnon.status);

  const me1 = await call('/api/auth/me', {}, buyerCookie);
  ok('signed-in buyer sees their account', me1.status === 200 && me1.data.customer.email === 'buyer1@example.com', me1.data);
  ok('new account starts with no orders', Array.isArray(me1.data.orders) && me1.data.orders.length === 0, me1.data.orders && me1.data.orders.length);

  // Guest order with the buyer's email is claimed by the account.
  const guestOrder = await call('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ customerName: 'مشتري تجريبي', phone: '01055556666', email: 'buyer1@example.com', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: productB.id, qty: 1 }] }),
  });
  ok('guest can still order without signing in', guestOrder.status === 200 && !!guestOrder.data.order, guestOrder.data);
  const me2 = await call('/api/auth/me', {}, buyerCookie);
  const claimed = (me2.data.orders || []).find((o) => o.code === guestOrder.data.order.code);
  ok('guest order with the account email is claimed', !!claimed, me2.data.orders && me2.data.orders.map((o) => o.code));
  ok('account order hides the proof image', !!claimed && claimed.proof === undefined && claimed.hasProof === undefined, claimed);

  // Order placed while signed in belongs to the account.
  const signedOrder = await call('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ customerName: 'مشتري تجريبي', phone: '01055556666', email: 'buyer1@example.com', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: productB.id, qty: 1 }] }),
  }, buyerCookie);
  ok('signed-in buyer can order', signedOrder.status === 200, signedOrder.data);
  const me3 = await call('/api/auth/me', {}, buyerCookie);
  ok('order placed signed-in shows in the account', (me3.data.orders || []).some((o) => o.code === signedOrder.data.order.code));

  // A second buyer must never see the first buyer's orders.
  const reg2 = await call('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'مشتري تاني', email: 'buyer2@example.com', password: 'BuyerPass456' }),
  });
  const cookie2 = (reg2.headers.get('set-cookie') || '').split(';')[0];
  const meOther = await call('/api/auth/me', {}, cookie2);
  ok('second buyer sees an empty account', meOther.status === 200 && meOther.data.orders.length === 0, meOther.data.orders);
  const noOrderApi = await call(`/api/orders/${signedOrder.data.order.code}`, {}, cookie2);
  ok("second buyer cannot open another buyer's order", noOrderApi.status === 404 || noOrderApi.status === 401, noOrderApi.status);

  const relogin = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'buyer1@example.com', password: 'BuyerPass123' }) });
  ok('buyer can sign in with email + password', relogin.status === 200 && !!relogin.data.customer, relogin.data);
  const buyerBadLogin = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'buyer1@example.com', password: 'wrongpass1' }) });
  ok('wrong buyer password rejected', buyerBadLogin.status === 401, buyerBadLogin.status);

  console.log('\n== telegram order alerts ==');
  const tgStatus = await call('/api/admin/telegram/status', {}, cookie);
  ok('telegram status needs an admin', (await call('/api/admin/telegram/status')).status === 401);
  ok('telegram status reports the token state', tgStatus.status === 200 && typeof tgStatus.data.tokenConfigured === 'boolean', tgStatus.data);
  const bootTg = await call('/api/bootstrap');
  ok("storefront never sees the owner's chat id", bootTg.data.settings.telegramChatId === undefined && bootTg.data.settings.telegramChatLabel === undefined, Object.keys(bootTg.data.settings).filter((k) => k.startsWith('telegram')));
  ok('telegram contact name is public when set', 'telegram' in bootTg.data.settings);

  const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
  if (TOKEN) {
    const crypto = require('crypto');
    const secret = crypto.createHash('sha256').update('zln-tg:' + TOKEN).digest('hex').slice(0, 32);
    const noSecret = await call('/api/telegram/webhook', { method: 'POST', body: JSON.stringify({ message: { chat: { id: 555, username: 'owner', first_name: 'Owner' }, text: '/start' } }) });
    ok('webhook rejects a call without the telegram secret', noSecret.status === 401, noSecret.status);
    const linked = await call('/api/telegram/webhook', {
      method: 'POST',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
      body: JSON.stringify({ message: { chat: { id: 555, username: 'owner', first_name: 'Owner' }, text: '/start' } }),
    });
    ok('webhook accepts a signed /start', linked.status === 200, linked.status);
    const st = await call('/api/admin/telegram/status', {}, cookie);
    ok('/start records the owner chat', st.data.linked === true && (st.data.targets || []).some((t) => t.id === '555' && t.type === 'private'), st.data.targets);
    const orderTg = await call('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ customerName: 'عميل تليجرام', phone: '01033334444', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: productA.id, qty: 1 }] }),
    });
    ok('order still succeeds with alerts linked', orderTg.status === 200, orderTg.data);
    // several destinations: a group and a second private chat
    const groupStart = await call('/api/telegram/webhook', {
      method: 'POST',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
      body: JSON.stringify({ message: { chat: { id: -1001234567890, type: 'group', title: 'فريق المتجر' }, text: '/start@ZLNStorebot' } }),
    });
    ok('a group chat is captured', groupStart.status === 200, groupStart.status);
    const secondStart = await call('/api/telegram/webhook', {
      method: 'POST',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
      body: JSON.stringify({ message: { chat: { id: 777, type: 'private', username: 'second', first_name: 'Second' }, text: '/start' } }),
    });
    ok('a second private chat is captured', secondStart.status === 200, secondStart.status);
    const stTargets = await call('/api/admin/telegram/status', {}, cookie);
    const ids = (stTargets.data.targets || []).map((t) => t.id);
    ok('all destinations are listed', ids.length === 3 && ids.includes('-1001234567890') && ids.includes('777'), ids);
    ok('the group is marked as a group', (stTargets.data.targets.find((t) => t.id === '-1001234567890') || {}).type === 'group');
    const disableOne = await call('/api/admin/telegram/targets/-1001234567890', { method: 'POST', body: JSON.stringify({ enabled: false }) }, cookie);
    ok('a destination can be switched off', disableOne.status === 200 && disableOne.data.target.enabled === false);
    const removeOne = await call('/api/admin/telegram/targets/777', { method: 'DELETE' }, cookie);
    ok('a destination can be removed', removeOne.status === 200 && removeOne.data.remaining === 2, removeOne.data);

    // the order link inside the alert must open without an admin session
    const orderForLink = await call('/api/orders', { method: 'POST', body: JSON.stringify({ customerName: 'لينك', phone: '01011119999', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: productA.id, qty: 1 }] }) });
    const linkState = await call('/api/admin/state', {}, cookie);
    const linkOrder = linkState.data.orders.find((o) => o.code === orderForLink.data.order.code);
    const crypto2 = require('crypto');
    const secretKey = process.env.ORDER_LINK_SECRET || process.env.TELEGRAM_BOT_TOKEN || 'zln-order-link';
    const goodToken = crypto2.createHmac('sha256', secretKey).update(linkOrder.id).digest('hex').slice(0, 32);
    const publicView = await call(`/api/public/order/${linkOrder.id}?t=${goodToken}`);
    ok('order link opens without a session', publicView.status === 200 && publicView.data.order.code === linkOrder.code, publicView.status);
    const badView = await call(`/api/public/order/${linkOrder.id}?t=wrong`);
    ok('order link rejects a wrong token', badView.status === 404, badView.status);
    const anonView = await call(`/api/public/order/${linkOrder.id}`);
    ok('order link without a token is refused', anonView.status === 404, anonView.status);

    const unlink = await call('/api/admin/telegram/link', { method: 'DELETE' }, cookie);
    ok('owner can unlink the chat', unlink.status === 200);
    const st2 = await call('/api/admin/telegram/status', {}, cookie);
    ok('unlink removes every destination', st2.data.linked === false && (st2.data.targets || []).length === 0, st2.data.targets);
  }

  console.log('\n== stock + order progress ==');
  const stockProd = await call('/api/admin/products', {
    method: 'POST',
    body: JSON.stringify({ name: 'منتج مخزون', categoryId: productA.categoryId, price: 10, stock: 1 }),
  }, cookie);
  const spId = stockProd.data.product.id;
  const buyLast = await call('/api/orders', { method: 'POST', body: JSON.stringify({ customerName: 'مخزون', phone: '01077778888', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: spId, qty: 1 }] }) });
  ok('last unit can be ordered', buyLast.status === 200, buyLast.data);
  const sellOut = await call('/api/orders', { method: 'POST', body: JSON.stringify({ customerName: 'مخزون', phone: '01077778888', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: spId, qty: 1 }] }) });
  ok('sold-out product cannot be ordered', sellOut.status === 400, sellOut.status);
  const soldState = await call('/api/admin/state', {}, cookie);
  ok('stock reached zero', soldState.data.products.find((p) => p.id === spId).stock === 0);
  const afterOut = await call('/api/bootstrap');
  ok('storefront sees it out of stock', afterOut.data.products.find((p) => p.id === spId).stock === 0);
  await call(`/api/admin/products/${spId}`, { method: 'DELETE' }, cookie);

  const shipOrder = await call('/api/orders', { method: 'POST', body: JSON.stringify({ customerName: 'شحن', phone: '01066665555', paymentMethodId: state.data.paymentMethods[0].id, proof: PROOF, items: [{ productId: productB.id, qty: 1 }] }) });
  const shipId = shipOrder.data.order.code;
  const listNow = await call('/api/admin/state', {}, cookie);
  const shipRow = listNow.data.orders.find((o) => o.code === shipId);
  await call(`/api/admin/orders/${shipRow.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) }, cookie);
  const toShipped = await call(`/api/admin/orders/${shipRow.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'shipped' }) }, cookie);
  ok('admin can mark an order shipped', toShipped.status === 200 && toShipped.data.order.status === 'shipped', toShipped.data.order && toShipped.data.order.status);
  const shippedState = (await call('/api/admin/state', {}, cookie)).data;
  const shippedRow = shippedState.orders.find((o) => o.code === shipId);
  ok('admin sees the shipped state', shippedRow.status === 'shipped', shippedRow && shippedRow.status);
  ok('shipped is labelled in Arabic for the admin', shippedState.statusLabels.shipped === 'جاهز للتسليم', shippedState.statusLabels.shipped);
  const trackShipped = await call(`/api/orders/track?code=${shipId}&phone=01066665555`);
  ok('buyer sees the shipped state', trackShipped.data.order.status === 'shipped' && trackShipped.data.order.statusLabel === 'جاهز للتسليم', trackShipped.data.order.statusLabel);

  console.log('\n== settings ==');
  const set = await call('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({ currency: '€', currencyPosition: 'after', siteName: 'إسلام' }),
  }, cookie);
  ok('currency + position configurable', set.status === 200 && set.data.settings.currency === '€' && set.data.settings.currencyPosition === 'after', set.data && set.data.settings);
  const bootEuro = await call('/api/bootstrap');
  ok('storefront sees new currency', bootEuro.data.settings.currency === '€');

  console.log('\n== multi-admin + owner controls ==');
  const adm = await call('/api/admin/admins', { method: 'POST', body: JSON.stringify({ name: 'مشرف تاني', username: 'mod1', password: 'Secret12345' }) }, cookie);
  ok('owner adds a second admin', adm.status === 200 && adm.data.admin.role === 'admin', adm.data);
  const dupAdmin = await call('/api/admin/admins', { method: 'POST', body: JSON.stringify({ name: 'مكرر', username: 'mod1', password: 'Secret12345' }) }, cookie);
  ok('duplicate username blocked', dupAdmin.status === 409);

  const modLogin = await call('/api/admin/login', { method: 'POST', body: JSON.stringify({ username: 'mod1', password: 'Secret12345' }) });
  ok('second admin signs in separately', modLogin.status === 200);
  const modCookie = (modLogin.headers.get('set-cookie') || '').split(';')[0];
  const modState = await call('/api/admin/state', {}, modCookie);
  ok('second admin has full store access', modState.status === 200 && modState.data.products.length >= 13);
  const modCreateAdmin = await call('/api/admin/admins', { method: 'POST', body: JSON.stringify({ name: 'x', username: 'x1', password: 'Secret12345' }) }, modCookie);
  ok('non-owner cannot create admins', modCreateAdmin.status === 403, modCreateAdmin.data);
  const modDeleteOwner = await call(`/api/admin/admins/${login.data.admin.id}`, { method: 'DELETE' }, modCookie);
  ok('non-owner cannot revoke the owner', modDeleteOwner.status === 403);

  const promote = await call(`/api/admin/admins/${adm.data.admin.id}`, { method: 'PUT', body: JSON.stringify({ role: 'owner' }) }, cookie);
  ok('owner can promote another owner', promote.status === 200 && promote.data.admin.role === 'owner', promote.data);
  const demoteLast = await call(`/api/admin/admins/${adm.data.admin.id}`, { method: 'PUT', body: JSON.stringify({ role: 'admin' }) }, cookie);
  ok('two owners: demotion allowed', demoteLast.status === 200 && demoteLast.data.admin.role === 'admin');
  const demoteSelfLast = await call(`/api/admin/admins/${login.data.admin.id}`, { method: 'PUT', body: JSON.stringify({ role: 'admin' }) }, cookie);
  ok('last owner cannot demote themselves', demoteSelfLast.status === 409, demoteSelfLast.data);
  const delLastOwner = await call(`/api/admin/admins/${login.data.admin.id}`, { method: 'DELETE' }, cookie);
  ok('last owner cannot be deleted', delLastOwner.status === 409, delLastOwner.data);
  const delAdmin = await call(`/api/admin/admins/${adm.data.admin.id}`, { method: 'DELETE' }, cookie);
  ok('owner can revoke an admin', delAdmin.status === 200);

  const logout = await call('/api/admin/logout', { method: 'POST', body: '{}' }, cookie);
  ok('logout works', logout.status === 200);
  const afterLogout = await call('/api/admin/state', {}, cookie);
  ok('session invalid after logout', afterLogout.status === 401);

  console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed`);
  if (fail) {
    console.log('\nFailures:');
    failures.forEach((f) => console.log('  - ' + f));
    process.exit(1);
  }
})().catch((err) => {
  console.error('TEST CRASH:', err);
  process.exit(1);
});
