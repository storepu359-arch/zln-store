'use strict';

/* ==========================================================================
   Store front — app logic (vanilla JS, no build step)
   ========================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const state = {
  settings: {},
  categories: [],
  products: [],
  paymentMethods: [],
  cart: [],
  query: '',
  categoryId: 'all',
  sort: 'featured',
  selectedPayment: '',
  proof: '',
  customer: null,
  customerOrders: [],
  modalProduct: null,
  modalQty: 1,
  orderingPaused: false,
};

/** Number for the paused-ordering WhatsApp button when the store has none set. */
const FALLBACK_WA_NUMBER = '201275027505';

const CART_KEY = 'store_cart_v1';
const LAST_ORDER_KEY = 'store_last_order_v1';

/* -------------------------------- helpers -------------------------------- */

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmt(number) {
  const n = Number(number) || 0;
  const text = n.toLocaleString('en-US');
  const symbol = String(state.settings.currency || '').trim();
  if (!symbol) return text;
  const after = state.settings.currencyPosition === 'after';
  if (after) return text + ' ' + symbol;
  return symbol.length > 2 ? symbol + ' ' + text : symbol + text;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'x-lang': getLang(), ...((options && options.headers) || {}) },
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) throw new Error((data && data.error) || t('err.generic'));
  return data;
}

let toastTimer = null;
function toast(message, kind = '') {
  const el = $('#toast');
  el.textContent = message;
  el.className = 'toast ' + kind;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

function placeholderImage(text) {
  const letter = (text || '?').trim().charAt(0);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#191d2c"/><stop offset="1" stop-color="#2a2144"/></linearGradient></defs><rect width="400" height="400" fill="url(#g)"/><text x="200" y="215" font-size="120" text-anchor="middle" fill="#4b5372" font-family="sans-serif">${esc(letter)}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

const imgOf = (item) => item.image || placeholderImage(item.name);

const categoryOf = (id) => state.categories.find((c) => c.id === id);
const productOf = (id) => state.products.find((p) => p.id === id);

/* --------------------------------- boot ---------------------------------- */

async function boot() {
  try {
    const data = await api('/api/bootstrap');
    state.settings = data.settings || {};
    state.categories = data.categories || [];
    state.products = data.products || [];
    state.paymentMethods = data.paymentMethods || [];
    state.orderingPaused = data.orderingPaused === true;
  } catch (err) {
    toast(t('toast.loadFail', { msg: err.message }), 'err');
    return;
  }
  loadCart();
  await loadCustomer();
  applyDocumentLang();
  applyStaticText();
  renderChrome();
  renderCategories();
  renderFeatured();
  renderProducts();
  renderCart();
  bindEvents();
  bindAccountEvents();
  route();
}

async function loadCustomer() {
  try {
    const data = await api('/api/auth/me');
    state.customer = data.customer || null;
    state.customerOrders = data.orders || [];
  } catch {
    state.customer = null;
    state.customerOrders = [];
  }
  const link = $('#accountLink');
  if (link) link.textContent = state.customer ? (state.customer.name || t('nav.account')).split(' ')[0] : t('nav.account');
}

/** Re-render every buyer view after a language change. */
function rerenderAll() {
  applyDocumentLang();
  applyStaticText();
  renderChrome();
  renderCategories();
  renderFeatured();
  renderProducts();
  renderCart();
  renderAccount();
  if (state.modalProduct && !$('#productModal').hidden) openProduct(state.modalProduct.id);
  route();
}

window.onLangChange = rerenderAll;

function renderChrome() {
  const s = state.settings;
  const mark = (s.siteName || 'م').trim().charAt(0);
  document.title = `${s.siteName || 'المتجر'} — ${pickLang(s, 'tagline') || t('doc.suffix')}`;
  $('#brandMark').textContent = mark;
  $('#brandName').textContent = s.siteName || 'المتجر';
  applyStaticText();
  $('#brandTag').textContent = pickLang(s, 'tagline');
  $('#footerMark').textContent = mark;
  $('#footerName').textContent = s.siteName || 'المتجر';
  $('#footerName2').textContent = s.siteName || 'المتجر';
  $('#footerTag').textContent = pickLang(s, 'tagline');
  $('#year').textContent = new Date().getFullYear();

  $('#heroBadge').textContent = pickLang(s, 'heroBadge');
  $('#heroTitle').innerHTML = highlightHero(pickLang(s, 'heroTitle'));
  $('#heroSub').textContent = pickLang(s, 'heroSub');
  $('#heroCta').textContent = pickLang(s, 'heroCta') || t('hero.ctaDefault');
  $('#orderNoteText').textContent = pickLang(s, 'orderNote');

  const ticker = $('#ticker');
  const parts = String(pickLang(s, 'announcement') || '').split('•').map((part) => part.trim()).filter(Boolean);
  if (parts.length) {
    const line = parts.map((p) => `<span>${esc(p)}</span>`).join('');
    $('#tickerTrack').innerHTML = line + line;
    ticker.hidden = false;
  } else {
    ticker.hidden = true;
  }

  const contact = [];
  if (s.telegram) contact.push(`<li><a href="https://t.me/${esc(String(s.telegram).replace(/^\+/, '%2B'))}" target="_blank" rel="noopener">${esc(t('contact.telegram'))}: ${esc(String(s.telegram).startsWith('+') ? s.telegram : '@' + s.telegram)}</a></li>`);
  if (s.whatsapp) contact.push(`<li><a href="https://wa.me/${esc(s.whatsapp)}" target="_blank" rel="noopener">${esc(t('contact.whatsapp'))}: ${esc(s.phone || '+' + s.whatsapp)}</a></li>`);
  else if (s.phone && !s.whatsapp) contact.push(`<li><span>${esc(s.phone)}</span></li>`);
  if (s.email) contact.push(`<li><a href="mailto:${esc(s.email)}">${esc(s.email)}</a></li>`);
  if (s.address) contact.push(`<li><span>${esc(s.address)}</span></li>`);
  if (s.workHours) contact.push(`<li><span>${esc(s.workHours)}</span></li>`);
  const contactList = $('#footerContact');
  contactList.innerHTML = contact.join('');
  const contactCol = contactList.closest('div');
  if (contactCol) contactCol.hidden = contact.length === 0;

  $('#footerAdminLi').hidden = !s.showAdminLink;
  const demoWa = $('#demoWaBtn');
  if (demoWa) {
    const number = String(s.whatsapp || '').replace(/[^0-9]/g, '') || FALLBACK_WA_NUMBER;
    demoWa.href = `https://wa.me/${number}?text=${encodeURIComponent(t('demo.waText') + ' ' + (s.siteName || ''))}`;
  }

  const wa = $('#waFab');
  if (s.whatsapp) {
    wa.href = `https://wa.me/${s.whatsapp}?text=${encodeURIComponent(t('contact.whatsappText') + ' ' + (s.siteName || 'المتجر'))}`;
    wa.hidden = false;
  } else {
    wa.hidden = true;
  }
  const tg = $('#tgFab');
  if (tg) {
    if (s.telegram) {
      const handle = String(s.telegram);
      tg.href = 'https://t.me/' + (handle.startsWith('+') ? '%2B' + handle.slice(1) : handle);
      tg.hidden = false;
    } else {
      tg.hidden = true;
    }
  }
  const fabs = $('#fabStack');
  if (fabs) fabs.hidden = !(s.whatsapp || s.telegram);
}

function highlightHero(title) {
  const words = esc(title).split(' ');
  if (words.length < 3) return esc(title);
  const cut = Math.ceil(words.length * 0.6);
  return words.slice(0, cut).join(' ') + ' <em>' + words.slice(cut).join(' ') + '</em>';
}

/* ------------------------------- rendering ------------------------------- */

function renderHeroArt() {
  const picks = state.products.filter((p) => p.featured).slice(0, 3);
  const list = picks.length ? picks : state.products.slice(0, 3);
  if (!list.length) return;
  const cards = list.map((p) => `
    <figure class="ha-card">
      <img src="${esc(imgOf(p))}" alt="${esc(pickLang(p, 'name'))}" loading="lazy">
      <figcaption>${esc(pickLang(p, 'name'))}</figcaption>
    </figure>`).join('');
  const price = list[0] ? `<div class="ha-price">${esc(fmt(list[0].price))}</div>` : '';
  $('#heroArt').innerHTML = cards + price;
}

function renderCategories() {
  const counts = {};
  state.products.forEach((p) => { counts[p.categoryId] = (counts[p.categoryId] || 0) + 1; });
  $('#catGrid').innerHTML = state.categories.map((c) => `
    <button class="cat-tile" type="button" data-cat="${esc(c.id)}" style="--c:${esc(c.color || '#7c5cff')}">
      <span class="cat-ic">${esc(c.icon || '🏷️')}</span>
      <b>${esc(pickLang(c, 'name'))}</b>
      <small>${esc(t('count.products', { n: counts[c.id] || 0 }))}</small>
    </button>`).join('');
  renderHeroArt();
}

function productCard(p, compact) {
  const cat = categoryOf(p.categoryId);
  const off = p.oldPrice && p.oldPrice > p.price
    ? Math.round((1 - p.price / p.oldPrice) * 100)
    : 0;
  const out = p.stock <= 0;
  return `
    <article class="prod-card" data-product="${esc(p.id)}">
      <div class="prod-media">
        <img src="${esc(imgOf(p))}" alt="${esc(pickLang(p, 'name'))}" loading="lazy">
        ${off ? `<span class="badge">${esc(t('discount', { n: off }))}</span>` : ''}
        ${out ? `<span class="badge out">${esc(t('product.outBadge'))}</span>` : ''}
      </div>
      <div class="prod-body">
        <span class="prod-cat">${esc(cat ? pickLang(cat, 'name') : '')}</span>
        <h3 class="prod-name">${esc(pickLang(p, 'name'))}</h3>
        <div class="prod-foot">
          <div class="price">
            <b>${esc(fmt(p.price))}</b>
            ${off ? `<s>${esc(fmt(p.oldPrice))}</s>` : ''}
          </div>
          <button class="add-btn" type="button" data-add="${esc(p.id)}" ${out ? 'disabled' : ''} aria-label="${esc(t('product.addAria'))}">+</button>
        </div>
      </div>
    </article>`;
}

function renderFeatured() {
  const featured = state.products.filter((p) => p.featured);
  const list = featured.length ? featured : state.products.slice(0, 6);
  $('#featuredRail').innerHTML = list.map((p) => productCard(p, true)).join('');
}

function visibleProducts() {
  const q = state.query.trim().toLowerCase();
  let list = state.products.slice();
  if (state.categoryId !== 'all') list = list.filter((p) => p.categoryId === state.categoryId);
  if (q) {
    list = list.filter((p) => {
      const cat = categoryOf(p.categoryId);
      return [pickLang(p, 'name'), p.name, pickLang(p, 'description'), p.description, cat ? pickLang(cat, 'name') : '', cat ? cat.name : '']
        .join(' ').toLowerCase().includes(q);
    });
  }
  if (state.sort === 'price-asc') list.sort((a, b) => a.price - b.price);
  else if (state.sort === 'price-desc') list.sort((a, b) => b.price - a.price);
  else if (state.sort === 'new') list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  else list.sort((a, b) => Number(b.featured) - Number(a.featured) || (a.sort || 0) - (b.sort || 0));
  return list;
}

function renderProducts() {
  const chips = [{ id: 'all', name: t('cat.all'), icon: '✨' }].concat(state.categories);
  $('#filterChips').innerHTML = chips.map((c) => `
    <button class="chip ${state.categoryId === c.id ? 'active' : ''}" type="button" data-cat="${esc(c.id)}">
      ${c.icon ? esc(c.icon) + ' ' : ''}${esc(pickLang(c, 'name'))}
    </button>`).join('');

  const list = visibleProducts();
  $('#prodGrid').innerHTML = list.map((p) => productCard(p)).join('');
  $('#prodEmpty').hidden = list.length > 0;
  $('#resultCount').textContent = t('count.products', { n: list.length });
}

/* --------------------------------- cart ---------------------------------- */

function loadCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    state.cart = Array.isArray(raw) ? raw.filter((line) => productOf(line.productId)) : [];
  } catch {
    state.cart = [];
  }
}

function saveCart() {
  localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
  renderCart();
}

function cartCount() {
  return state.cart.reduce((sum, line) => sum + line.qty, 0);
}

function cartSubtotal() {
  return state.cart.reduce((sum, line) => {
    const p = productOf(line.productId);
    return sum + (p ? p.price * line.qty : 0);
  }, 0);
}

/** Nothing ships: the store sells digital products. */
function shippingFor() {
  return 0;
}

function addToCart(productId, qty = 1) {
  const product = productOf(productId);
  if (!product) return;
  const line = state.cart.find((l) => l.productId === productId);
  const current = line ? line.qty : 0;
  const next = Math.min(product.stock, current + qty);
  if (next === current) {
    toast(t('toast.stockGone'), 'err');
    return;
  }
  if (line) line.qty = next;
  else state.cart.push({ productId, qty: next });
  saveCart();
  toast(t('toast.added', { name: pickLang(product, 'name') }), 'ok');
  openCart();
}

function setQty(productId, qty) {
  const product = productOf(productId);
  if (!product) return;
  const line = state.cart.find((l) => l.productId === productId);
  if (!line) return;
  const next = Math.max(0, Math.min(product.stock, Math.round(qty) || 0));
  if (next === 0) state.cart = state.cart.filter((l) => l.productId !== productId);
  else line.qty = next;
  saveCart();
}

function renderCart() {
  const count = cartCount();
  const badge = $('#cartCount');
  badge.textContent = count;
  badge.hidden = count === 0;
  const mobileBadge = $('#bnBadge');
  mobileBadge.textContent = count;
  mobileBadge.hidden = count === 0;

  const body = $('#cartBody');
  if (!state.cart.length) {
    body.innerHTML = `<div class="cart-empty"><div class="ic">🛒</div><p>${esc(t('cart.empty'))}</p><p class="small muted">${esc(t('cart.emptySub'))}</p></div>`;
    $('#cartFoot').hidden = true;
    return;
  }
  $('#cartFoot').hidden = false;
  body.innerHTML = state.cart.map((line) => {
    const p = productOf(line.productId);
    if (!p) return '';
    return `
      <div class="cart-line">
        <img src="${esc(imgOf(p))}" alt="${esc(pickLang(p, 'name'))}">
        <div class="cl-body">
          <div class="nm">${esc(pickLang(p, 'name'))}</div>
          <div class="pr">${esc(fmt(p.price))}</div>
          <div class="cl-foot">
            <div class="qty">
              <button type="button" data-dec="${esc(p.id)}" aria-label="${esc(t('product.less'))}">−</button>
              <input value="${line.qty}" readonly aria-label="${esc(t('cart.qty'))}">
              <button type="button" data-inc="${esc(p.id)}" aria-label="${esc(t('product.more'))}">+</button>
            </div>
            <span class="line-total">${esc(fmt(p.price * line.qty))}</span>
          </div>
        </div>
        <button class="rm" type="button" data-remove="${esc(p.id)}" aria-label="${esc(t('cart.remove'))}">✕</button>
      </div>`;
  }).join('');
  $('#cartTotal').textContent = fmt(cartSubtotal());
}

function openCart() {
  $('#cartDrawer').classList.add('open');
  $('#cartDrawer').setAttribute('aria-hidden', 'false');
  $('#drawerOverlay').hidden = false;
  document.body.classList.add('no-scroll');
}

function closeCart() {
  $('#cartDrawer').classList.remove('open');
  $('#cartDrawer').setAttribute('aria-hidden', 'true');
  $('#drawerOverlay').hidden = true;
  document.body.classList.remove('no-scroll');
}

/* ----------------------------- product modal ----------------------------- */

function openProduct(id) {
  const p = productOf(id);
  if (!p) return;
  state.modalProduct = p;
  state.modalQty = 1;
  const cat = categoryOf(p.categoryId);
  $('#modalMedia').innerHTML = `<img src="${esc(imgOf(p))}" alt="${esc(pickLang(p, 'name'))}">`;
  $('#modalCat').textContent = cat ? pickLang(cat, 'name') : '';
  $('#modalName').textContent = pickLang(p, 'name');
  $('#modalPrice').textContent = fmt(p.price);
  const old = $('#modalOld');
  if (p.oldPrice && p.oldPrice > p.price) { old.textContent = fmt(p.oldPrice); old.hidden = false; }
  else old.hidden = true;
  $('#modalDesc').textContent = pickLang(p, 'description') || t('product.descDefault');
  const stock = $('#modalStock');
  stock.className = 'modal-stock' + (p.stock <= 0 ? ' out' : p.stock <= 3 ? ' low' : '');
  stock.textContent = p.stock <= 0 ? t('product.outNow') : p.stock <= 3 ? t('product.low', { n: p.stock }) : t('product.inStock');
  $('#qtyValue').value = 1;
  const addBtn = $('#modalAdd');
  addBtn.disabled = p.stock <= 0;
  addBtn.textContent = p.stock <= 0 ? t('product.out') : t('product.add');
  $('#productModal').hidden = false;
  $('#productOverlay').hidden = false;
  document.body.classList.add('no-scroll');
}

function closeProduct() {
  $('#productModal').hidden = true;
  $('#productOverlay').hidden = true;
  document.body.classList.remove('no-scroll');
}

function bumpQty(delta) {
  const p = state.modalProduct;
  if (!p) return;
  state.modalQty = Math.max(1, Math.min(p.stock || 1, state.modalQty + delta));
  $('#qtyValue').value = state.modalQty;
}

/* ------------------------------- checkout -------------------------------- */

function renderCheckout() {
  if (!state.cart.length) {
    location.hash = '#/';
    return;
  }
  applyOrderingState();
  if (state.customer) {
    const form = $('#checkoutForm');
    if (form) {
      const set = (name, value) => {
        const input = form.querySelector(`[name="${name}"]`);
        if (input && !input.value && value) input.value = value;
      };
      set('customerName', state.customer.name);
      set('phone', state.customer.phone);
      set('email', state.customer.email);
      set('telegram', state.customer.telegram);
    }
  }
  const subtotal = cartSubtotal();
  const shipping = 0;
  $('#summaryItems').innerHTML = state.cart.map((line) => {
    const p = productOf(line.productId);
    return `<div class="summary-item">
      <img src="${esc(imgOf(p))}" alt="">
      <span class="si-name">${esc(pickLang(p, 'name'))} <span class="si-qty">× ${line.qty}</span></span>
      <span class="si-price">${esc(fmt(p.price * line.qty))}</span>
    </div>`;
  }).join('');
  $('#sumSubtotal').textContent = fmt(subtotal);
  $('#sumTotal').textContent = fmt(subtotal);

  $('#payList').innerHTML = state.paymentMethods.map((m) => `
    <label class="pay-option ${state.selectedPayment === m.id ? 'selected' : ''}">
      <input type="radio" name="payment" value="${esc(m.id)}" ${state.selectedPayment === m.id ? 'checked' : ''}>
      <span class="pay-ic">${esc(m.icon || '💳')}</span>
      <span>
        <b>${esc(m.name)}</b>
        <small>${esc((m.instructions || '').slice(0, 60))}${(m.instructions || '').length > 60 ? '…' : ''}</small>
      </span>
    </label>`).join('');

  const noPayments = state.paymentMethods.length === 0;
  const noneBox = $('#payNone');
  if (noneBox) noneBox.hidden = !noPayments;

  // A product can sell out while it sits in a cart: say so before checkout.
  const short = state.cart
    .map((line) => ({ product: productOf(line.productId), qty: line.qty }))
    .filter((line) => line.product && line.qty > line.product.stock);
  const stockBox = $('#stockWarn');
  if (stockBox) {
    if (short.length) {
      stockBox.hidden = false;
      stockBox.innerHTML = esc(t('checkout.stockWarn', {
        list: short.map((line) => `${pickLang(line.product, 'name')} (${t('checkout.available', { n: line.product.stock })})`).join('، '),
      }));
    } else {
      stockBox.hidden = true;
      stockBox.textContent = '';
    }
  }

  const placeBtn = $('#placeOrderBtn');
  if (placeBtn) placeBtn.disabled = noPayments || short.length > 0;
  renderPayDetails();
}

/**
 * Ordering is paused while the store runs as a demo: the checkout shows the
 * notice with the WhatsApp button in place of the order form.
 */
function applyOrderingState() {
  const card = $('#demoPauseCard');
  const form = $('#checkoutForm');
  if (!card || !form) return;
  card.hidden = !state.orderingPaused;
  form.hidden = state.orderingPaused;
}

function renderPayDetails() {
  const method = state.paymentMethods.find((m) => m.id === state.selectedPayment);
  const box = $('#payDetails');
  if (!method) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = `
    <h4>${esc(t('pay.transferTo'))}</h4>
    <div class="pay-account">
      <span>${esc(method.account || '—')}</span>
      <button class="copy-btn" type="button" data-copy="${esc(method.account || '')}">${esc(t('pay.copy'))}</button>
    </div>
    <p>${esc(method.instructions || '')}</p>
    <p class="small muted">${esc(t('pay.amountDue'))} <b style="color:var(--gold)">${esc(fmt(cartSubtotal()))}</b></p>`;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(t('err.imageRead')));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(reader.result);
      img.onload = () => {
        const max = 1400;
        let { width, height } = img;
        if (width > max || height > max) {
          const scale = max / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#0b0d14';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        try {
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        } catch {
          resolve(reader.result);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function submitOrder(event) {
  event.preventDefault();
  const form = event.target;
  const errorBox = $('#checkoutError');
  errorBox.hidden = true;

  const payload = {
    customerName: form.customerName.value.trim(),
    phone: form.phone.value.trim(),
    email: form.email.value.trim(),
    telegram: form.telegram ? form.telegram.value.trim() : '',
    note: form.note.value.trim(),
    paymentMethodId: state.selectedPayment,
    proof: state.proof,
    items: state.cart.map((line) => ({ productId: line.productId, qty: line.qty })),
  };

  if (payload.customerName.length < 2) return showCheckoutError(t('err.name'));
  if (payload.phone.replace(/\D/g, '').length < 8) return showCheckoutError(t('err.phone'));
  if (!payload.paymentMethodId) return showCheckoutError(t('err.payMethod'));
  if (!payload.proof) return showCheckoutError(t('err.proof'));

  const btn = $('#placeOrderBtn');
  btn.disabled = true;
  btn.textContent = t('checkout.sending');
  try {
    const data = await api('/api/orders', { method: 'POST', body: JSON.stringify(payload) });
    const order = data.order;
    sessionStorage.setItem(LAST_ORDER_KEY, JSON.stringify(order));
    state.cart = [];
    saveCart();
    showSuccess(order, payload.phone);
    location.hash = '#/success';
  } catch (err) {
    showCheckoutError(err.message);
    btn.disabled = false;
    btn.textContent = t('checkout.submit');
  }
}

function showCheckoutError(message) {
  const box = $('#checkoutError');
  box.textContent = message;
  box.hidden = false;
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function showSuccess(order, phone) {
  $('#successCode').textContent = order.code;
  $('#successTotal').textContent = fmt(order.total);
  $('#successItems').innerHTML = order.items.map((item) => `
    <div class="summary-item">
      <img src="${esc(item.image || placeholderImage(item.name))}" alt="">
      <span class="si-name">${esc(pickLang(item, 'name'))} <span class="si-qty">× ${item.qty}</span></span>
      <span class="si-price">${esc(fmt(item.price * item.qty))}</span>
    </div>`).join('');
  const link = $('#successTrack');
  link.href = '#/track';
  link.dataset.code = order.code;
  link.dataset.phone = phone || '';
}

/* -------------------------------- tracking ------------------------------- */

async function runTrack(code, phone) {
  const box = $('#trackResult');
  const errorBox = $('#trackError');
  errorBox.hidden = true;
  box.hidden = true;
  try {
    const data = await api(`/api/orders/track?code=${encodeURIComponent(code)}&phone=${encodeURIComponent(phone)}`);
    const order = data.order;
    box.innerHTML = `
      <div class="order-head">
        <div><span class="muted small">${esc(t('track.code'))}</span><br><b>${esc(order.code)}</b></div>
        <span class="status-pill ${esc(order.status)}">${esc(order.statusLabel)}</span>
      </div>
      <div class="summary-items">
        ${order.items.map((item) => `
          <div class="summary-item">
            <img src="${esc(item.image || placeholderImage(item.name))}" alt="">
            <span class="si-name">${esc(pickLang(item, 'name'))} <span class="si-qty">× ${item.qty}</span></span>
            <span class="si-price">${esc(fmt(item.price * item.qty))}</span>
          </div>`).join('')}
      </div>
      <div class="summary-row"><span>${esc(t('order.paymentMethod'))}</span><b>${esc(order.paymentMethodName || '—')}</b></div>
      <div class="summary-row total"><span>${esc(t('summary.total'))}</span><b>${esc(fmt(order.total))}</b></div>
      ${order.adminNote ? `<div class="pay-details"><h4>${esc(t('order.adminNote'))}</h4><p>${esc(order.adminNote)}</p></div>` : ''}
      <h3 style="margin:22px 0 0;font-size:15px">${esc(t('order.status'))}</h3>
      <ul class="timeline">
        ${order.history.map((h) => `
          <li>
            <div class="tl-title">${esc(statusText(h.status))}</div>
            <div class="tl-meta">${esc(formatDate(h.at))} — ${esc(h.by || '')}</div>
            ${h.note ? `<div class="tl-meta">${esc(h.note)}</div>` : ''}
          </li>`).join('')}
      </ul>`;
    box.hidden = false;
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.hidden = false;
  }
}

function statusText(status) {
  return ({
    pending_payment: t('status.pending_payment'),
    confirmed: t('status.confirmed'),
    shipped: t('status.shipped'),
    delivered: t('status.delivered'),
    rejected: t('status.rejected'),
    canceled: t('status.canceled'),
  })[status] || status;
}

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString('ar-EG-u-nu-latn', {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return '';
  }
}

/* -------------------------------- account -------------------------------- */

const ORDER_FLOW = [
  ['pending_payment', t('step.pending_payment')],
  ['confirmed', t('step.confirmed')],
  ['shipped', t('step.shipped')],
  ['delivered', t('step.delivered')],
];

/** A simple progress line: done steps in blue, the current one highlighted. */
function orderSteps(order) {
  if (order.status === 'canceled' || order.status === 'rejected') {
    return `<p class="acc-stopped">${esc(statusText(order.status))}</p>`;
  }
  const index = Math.max(0, ORDER_FLOW.findIndex(([key]) => key === order.status));
  return `<ol class="acc-steps">${ORDER_FLOW.map(([key, label], i) => {
    const cls = i < index ? 'done' : i === index ? 'now' : '';
    return `<li class="${cls}"><span></span>${esc(label)}</li>`;
  }).join('')}</ol>`;
}

function renderAccount() {
  const authBox = $('#accountAuth');
  const panel = $('#accountPanel');
  if (!authBox || !panel) return;
  const loggedIn = !!state.customer;
  authBox.hidden = loggedIn;
  panel.hidden = !loggedIn;
  if (!loggedIn) return;

  $('#accName').textContent = state.customer.name || t('account.title');
  $('#accEmail').textContent = state.customer.email || '';
  const orders = state.customerOrders || [];
  $('#accOrders').innerHTML = orders.length
    ? orders.map((order) => `
      <article class="acc-order">
        <div class="acc-order-top">
          <b>${esc(order.code)}</b>
          <span class="pill ${esc(order.status)}">${esc(order.statusLabel || order.status)}</span>
        </div>
        <p class="muted small">${esc(new Date(order.createdAt).toLocaleString('ar-EG'))} — ${esc(fmt(order.total))}</p>
        <ul class="acc-items">
          ${order.items.map((item) => `<li>${esc(pickLang(item, 'name'))} × ${item.qty}</li>`).join('')}
        </ul>
        ${orderSteps(order)}
        <button class="ghost-btn sm" type="button" data-track-order="${esc(order.code)}">${esc(t('account.details'))}</button>
      </article>`).join('')
    : `<p class="muted">${esc(t('account.noOrders'))}</p>`;
}

async function afterBuyerAuth(data) {
  state.customer = data.customer || null;
  $('#accError').hidden = true;
  await loadCustomer();
  renderAccount();
  if (location.hash.startsWith('#/account')) {
    toast(t('toast.loginOk'), 'ok');
  }
}

function bindAccountEvents() {
  document.addEventListener('click', async (event) => {
    const tab = event.target.closest('[data-acc-tab]');
    if (tab) {
      const which = tab.dataset.accTab;
      $$('.acc-tab').forEach((el) => el.classList.toggle('active', el === tab));
      $('#accLoginForm').hidden = which !== 'login';
      $('#accRegisterForm').hidden = which !== 'register';
      $('#accError').hidden = true;
      return;
    }
    const trackBtn = event.target.closest('[data-track-order]');
    if (trackBtn) {
      const code = trackBtn.dataset.trackOrder;
      const input = $('#trackForm [name="code"]');
      if (input) input.value = code;
      const phone = $('#trackForm [name="phone"]');
      if (phone && state.customer && state.customer.phone) phone.value = state.customer.phone;
      location.hash = '#/track';
      return;
    }
    if (event.target.closest('#accLogout')) {
      try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); } catch { /* ignore */ }
      state.customer = null;
      state.customerOrders = [];
      await loadCustomer();
      renderAccount();
      toast(t('toast.logoutOk'));
      return;
    }
  });

  const loginForm = $('#accLoginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const fd = new FormData(loginForm);
      try {
        const data = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: fd.get('email'), password: fd.get('password') }),
        });
        loginForm.reset();
        await afterBuyerAuth(data);
      } catch (err) {
        const box = $('#accError');
        box.textContent = err.message;
        box.hidden = false;
      }
    });
  }

  const registerForm = $('#accRegisterForm');
  if (registerForm) {
    registerForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const fd = new FormData(registerForm);
      try {
        const data = await api('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            name: fd.get('name'),
            email: fd.get('email'),
            phone: fd.get('phone'),
            telegram: fd.get('telegram'),
            password: fd.get('password'),
          }),
        });
        registerForm.reset();
        await afterBuyerAuth(data);
      } catch (err) {
        const box = $('#accError');
        box.textContent = err.message;
        box.hidden = false;
      }
    });
  }
}

/* --------------------------------- router -------------------------------- */

function showView(id) {
  $$('.view').forEach((view) => { view.hidden = view.id !== id; });
}

function route() {
  const hash = location.hash || '#/';
  if (hash.startsWith('#/checkout')) {
    showView('view-checkout');
    renderCheckout();
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    return;
  }
  if (hash.startsWith('#/success')) {
    const saved = sessionStorage.getItem(LAST_ORDER_KEY);
    showView('view-success');
    if (saved) {
      try {
        const order = JSON.parse(saved);
        const phone = $('#successTrack').dataset.phone || '';
        showSuccess(order, phone);
      } catch { /* ignore */ }
    }
    window.scrollTo(0, 0);
    return;
  }
  if (hash.startsWith('#/account')) {
    showView('view-account');
    loadCustomer().then(renderAccount);
    window.scrollTo(0, 0);
    return;
  }
  if (hash.startsWith('#/track')) {
    showView('view-track');
    window.scrollTo(0, 0);
    return;
  }
  showView('view-home');
  if (hash === '#products') {
    const el = $('#products');
    if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  }
}

/* --------------------------------- events -------------------------------- */

function bindEvents() {
  const langBtn = $('#langBtn');
  if (langBtn) {
    langBtn.addEventListener('click', () => {
      setLang(getLang() === 'ar' ? 'en' : 'ar');
    });
  }
  document.addEventListener('click', (event) => {
    const addBtn = event.target.closest('[data-add]');
    if (addBtn) {
      event.stopPropagation();
      addToCart(addBtn.dataset.add, 1);
      return;
    }
    const card = event.target.closest('[data-product]');
    if (card) { openProduct(card.dataset.product); return; }

    const catBtn = event.target.closest('[data-cat]');
    if (catBtn) {
      state.categoryId = catBtn.dataset.cat;
      renderProducts();
      const el = $('#products');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const inc = event.target.closest('[data-inc]');
    if (inc) { const line = state.cart.find((l) => l.productId === inc.dataset.inc); if (line) setQty(line.productId, line.qty + 1); return; }
    const dec = event.target.closest('[data-dec]');
    if (dec) { const line = state.cart.find((l) => l.productId === dec.dataset.dec); if (line) setQty(line.productId, line.qty - 1); return; }
    const rm = event.target.closest('[data-remove]');
    if (rm) { setQty(rm.dataset.remove, 0); return; }

    const copy = event.target.closest('[data-copy]');
    if (copy) {
      const text = copy.dataset.copy;
      navigator.clipboard?.writeText(text).then(
        () => toast(t('toast.copied'), 'ok'),
        () => toast(t('toast.copyManual'), 'err')
      );
      return;
    }
  });

  $('#cartBtn').addEventListener('click', openCart);
  $('#cartBtnMobile').addEventListener('click', openCart);
  $('#cartClose').addEventListener('click', closeCart);
  $('#drawerOverlay').addEventListener('click', closeCart);
  $('#productClose').addEventListener('click', closeProduct);
  $('#productOverlay').addEventListener('click', closeProduct);

  $('#qtyMinus').addEventListener('click', () => bumpQty(-1));
  $('#qtyPlus').addEventListener('click', () => bumpQty(1));
  $('#qtyValue').addEventListener('change', (event) => {
    const p = state.modalProduct;
    const value = Math.max(1, Math.min(p ? p.stock || 1 : 1, Math.round(Number(event.target.value) || 1)));
    state.modalQty = value;
    event.target.value = value;
  });
  $('#modalAdd').addEventListener('click', () => {
    if (!state.modalProduct) return;
    addToCart(state.modalProduct.id, state.modalQty);
    closeProduct();
  });

  $('#goCheckout').addEventListener('click', () => {
    closeCart();
    location.hash = '#/checkout';
  });
  $('#clearCart').addEventListener('click', () => {
    state.cart = [];
    saveCart();
    toast(t('toast.cartCleared'));
  });

  $('#sortSelect').addEventListener('change', (event) => {
    state.sort = event.target.value;
    renderProducts();
  });

  $$('.js-search').forEach((input) => {
    input.addEventListener('input', (event) => {
      state.query = event.target.value;
      $$('.js-search').forEach((other) => { if (other !== event.target) other.value = event.target.value; });
      renderProducts();
    });
  });

  $('#checkoutForm').addEventListener('submit', submitOrder);

  $('#payList').addEventListener('change', (event) => {
    if (event.target.name !== 'payment') return;
    state.selectedPayment = event.target.value;
    $$('.pay-option').forEach((opt) => opt.classList.toggle('selected', opt.querySelector('input').value === state.selectedPayment));
    renderPayDetails();
  });

  $('#proofDrop').addEventListener('click', () => $('#proofInput').click());
  $('#proofInput').addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast(t('err.imageType'), 'err'); return; }
    if (file.size > 8 * 1024 * 1024) { toast(t('err.imageBig'), 'err'); return; }
    try {
      state.proof = await fileToDataUrl(file);
      const preview = $('#proofPreview');
      preview.src = state.proof;
      preview.hidden = false;
      $('.drop-ic').hidden = true;
      $('.drop-txt').textContent = t('upload.chosen');
      $('#proofDrop').classList.add('filled');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('#trackForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    runTrack(form.code.value.trim(), form.phone.value.trim());
  });

  $('#successTrack').addEventListener('click', () => {
    const link = $('#successTrack');
    setTimeout(() => {
      const codeInput = $('#trackForm').code;
      const phoneInput = $('#trackForm').phone;
      if (link.dataset.code) codeInput.value = link.dataset.code;
      if (link.dataset.phone) phoneInput.value = link.dataset.phone;
      if (codeInput.value && phoneInput.value) runTrack(codeInput.value, phoneInput.value);
    }, 60);
  });

  window.addEventListener('hashchange', route);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { closeCart(); closeProduct(); }
  });
}

boot();
