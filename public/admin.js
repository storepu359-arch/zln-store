'use strict';

/* ==========================================================================
   Admin panel — app logic
   ========================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const S = {
  admin: null,
  settings: {},
  categories: [],
  products: [],
  paymentMethods: [],
  orders: [],
  admins: [],
  stats: {},
  statusLabels: {},
  view: 'overview',
  orderFilter: 'all',
  orderQuery: '',
  productQuery: '',
  productCat: 'all',
};

const TITLES = {
  overview: ['نظرة عامة', 'ملخص المتجر والطلبات الجديدة'],
  orders: ['الطلبات', 'راجع الدفع وأكّد الطلبات'],
  products: ['المنتجات', 'أضف وعدّل وامسح منتجات المتجر'],
  categories: ['الأقسام', 'الأقسام الخمسة اللي تظهر في المتجر'],
  payments: ['طرق الدفع', 'الطرق اللي العميل بيختار منها ويحوّل عليها'],
  settings: ['إعدادات المتجر', 'الاسم، الهيرو، التواصل، الطلبات'],
  admins: ['المشرفون', 'كل المشرفين عندهم نفس الصلاحيات'],
};

/* -------------------------------- helpers -------------------------------- */

/**
 * Build a wa.me link from a phone number and the store's dialing code.
 * Buyers type numbers the way their country writes them, so a local number
 * needs the store's country code; without one we refuse to guess rather than
 * build a link to the wrong person.
 */
function waLink(phone, countryCode) {
  const raw = String(phone || '').trim();
  const cc = String(countryCode || '').replace(/\D/g, '').slice(0, 4);
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (raw.startsWith('+')) return digits;
  if (digits.startsWith('00')) return digits.slice(2);
  // Only a national number (leading 0) gets the store's dialing code; anything
  // else is used exactly as the buyer typed it.
  if (digits.startsWith('0')) return cc ? cc + digits.replace(/^0+/, '') : '';
  return digits;
}

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function fmt(n) {
  const text = (Number(n) || 0).toLocaleString('en-US');
  const symbol = String(S.settings.currency || '').trim();
  if (!symbol) return text;
  if (S.settings.currencyPosition === 'after') return text + ' ' + symbol;
  return symbol.length > 2 ? symbol + ' ' + text : symbol + text;
}

function fmtDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch { return '—'; }
}

let toastTimer = null;
function toast(message, kind = '') {
  const el = $('#toast');
  el.textContent = message;
  el.className = 'toast ' + kind;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

async function api(path, method = 'GET', body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    credentials: 'same-origin',
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (res.status === 401) {
    showLogin();
    throw new Error('انتهت الجلسة، سجّل دخول تاني');
  }
  if (!res.ok) throw new Error((data && data.error) || 'حصل خطأ');
  return data || {};
}

/* -------------------------------- boot ----------------------------------- */

async function boot() {
  try {
    await loadState();
    showApp();
  } catch {
    showLogin();
  }
}

async function loadState() {
  const data = await api('/api/admin/state');
  S.admin = data.admin;
  S.settings = data.settings;
  S.categories = data.categories;
  S.products = data.products;
  S.paymentMethods = data.paymentMethods;
  S.orders = data.orders;
  S.admins = data.admins;
  S.stats = data.stats;
  S.statusLabels = data.statusLabels || {};
}

function showLogin() {
  $('#loginScreen').hidden = false;
  $('#adminApp').hidden = true;
  $('#loginName').textContent = 'لوحة التحكم';
  closeModal();
}

function showApp() {
  $('#loginScreen').hidden = true;
  $('#adminApp').hidden = false;
  $('#sideName').textContent = S.settings.siteName || 'المتجر';
  $('#sideMark').textContent = (S.settings.siteName || 'م').charAt(0);
  $('#loginMark').textContent = (S.settings.siteName || 'م').charAt(0);
  $('#userName').textContent = S.admin.name || S.admin.username;
  $('#userHandle').textContent = '@' + S.admin.username;
  $('#userAvatar').textContent = (S.admin.name || S.admin.username).charAt(0);
  document.title = 'لوحة التحكم — ' + (S.settings.siteName || 'المتجر');
  render();
  openOrderFromHash();
}

/** /admin#order=<id> (the link inside a Telegram order alert) opens that order. */
function openOrderFromHash() {
  const match = /^#order=(.+)$/.exec(location.hash || '');
  if (!match) return;
  const id = decodeURIComponent(match[1]);
  const order = (S.orders || []).find((o) => o.id === id);
  if (!order) return;
  S.view = 'orders';
  render();
  openOrder(id);
  history.replaceState(null, '', location.pathname + location.search);
}

/* ----------------------------- telegram alerts --------------------------- */

async function refreshTelegramState() {
  const box = $('#tgState');
  if (!box) return;
  try {
    const data = await api('/api/admin/telegram/status');
    if (!data.tokenConfigured) {
      box.className = 'tg-state warn';
      box.innerHTML = 'التوكن مش متسجل على السيرفر — ضيف <code>TELEGRAM_BOT_TOKEN</code> في متغيرات البيئة على الاستضافة.';
      return;
    }
    const targets = data.targets || [];
    if (targets.length) {
      const bot = data.bot && data.bot.username ? `<div class="muted small">البوت: @${esc(data.bot.username)}</div>` : '';
      const last = data.lastAlertAt
        ? `<div class="muted small">آخر إشعار: ${esc(data.lastAlertCode || '')} — ${esc(new Date(data.lastAlertAt).toLocaleString('ar-EG'))}</div>`
        : '<div class="muted small">لسه مفيش إشعار اتبعت من ساعة الربط.</div>';
      const lastTest = data.lastTestAt
        ? `<div class="muted small">آخر رسالة تجريبية: وصلت لـ ${esc(String(data.lastTestCount || 0))} وجهة — ${esc(new Date(data.lastTestAt).toLocaleString('ar-EG'))}</div>`
        : '';
      box.className = 'tg-state ok';
      box.innerHTML = `الشاتات المربوطة ✅${bot}${last}${lastTest}<ul class="tg-targets">${targets.map((t) => `
        <li class="${t.enabled ? 'on' : 'off'}">
          <span>${t.type === 'group' ? '👥 جروب' : '👤 شات خاص'} — ${esc(t.title || t.id)}</span>
          <span class="tg-target-actions">
            <button class="mini-btn" type="button" data-tg-target="${esc(t.id)}" data-tg-enabled="${t.enabled ? '0' : '1'}">${t.enabled ? 'إيقاف' : 'تفعيل'}</button>
            <button class="mini-btn" type="button" data-tg-remove="${esc(t.id)}">حذف</button>
          </span>
        </li>`).join('')}</ul>`;
    } else {
      box.className = 'tg-state warn';
      box.innerHTML = 'البوت متسجل لكن الشات مش مربوط — افتح البوت في تليجرام وابعت <code>/start</code>.';
    }
  } catch (err) {
    box.className = 'tg-state warn';
    box.textContent = err.message;
  }
}

async function refreshEmailState() {
  const box = $('#emailState');
  if (!box) return;
  try {
    const data = await api('/api/admin/email/status');
    if (!data.configured) {
      box.className = 'tg-state warn';
      box.innerHTML = 'الإيميل مش متسجل على السيرفر — لازم <code>EMAIL_ENDPOINT_URL</code> و<code>EMAIL_ENDPOINT_SECRET</code>.';
      return;
    }
    if (data.lastError) {
      box.className = 'tg-state warn';
      box.innerHTML = `آخر محاولة فشلت: ${esc(data.lastError)}`;
      return;
    }
    box.className = 'tg-state ok';
    box.innerHTML = data.lastAt
      ? `شغال ✅ آخر إيميل: ${esc(data.lastCode || '')} إلى ${esc(data.lastTo || '')} — ${esc(new Date(data.lastAt).toLocaleString('ar-EG'))}`
      : 'متسجل وجاهز — لسه مفيش إيميل اتبعت.';
  } catch (err) {
    box.className = 'tg-state warn';
    box.textContent = err.message;
  }
}

async function emailAction(action) {
  try {
    if (action === 'test') {
      await api('/api/admin/email/test', { method: 'POST', body: '{}' });
      toast('تم إرسال رسالة تجريبية');
    }
    await refreshEmailState();
  } catch (err) {
    toast(err.message, 'err');
    await refreshEmailState();
  }
}

async function telegramTargetAction(id, payload) {
  try {
    if (payload) {
      await api('/api/admin/telegram/targets/' + encodeURIComponent(id), { method: 'POST', body: JSON.stringify(payload) });
      toast(payload.enabled ? 'تم تفعيل الشات' : 'تم إيقاف الشات');
    } else {
      await api('/api/admin/telegram/targets/' + encodeURIComponent(id), { method: 'DELETE' });
      toast('تم حذف الشات');
    }
    await refreshTelegramState();
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function telegramAction(action) {
  try {
    if (action === 'connect') {
      const res = await api('/api/admin/telegram/connect', { method: 'POST', body: '{}' });
      toast('تم ربط البوت بالموقع');
      await refreshTelegramState();
      return res;
    }
    if (action === 'test') {
      const sent = await api('/api/admin/telegram/test', { method: 'POST', body: '{}' });
      toast(sent && sent.failed ? `وصلت لـ ${sent.sent} وجهة، وفشلت ${sent.failed}` : 'تم إرسال رسالة تجريبية لكل الوجهات');
      return;
    }
    if (action === 'unlink') {
      await api('/api/admin/telegram/link', { method: 'DELETE' });
      toast('تم فصل الشات');
      await refreshTelegramState();
      return;
    }
    await refreshTelegramState();
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* -------------------------------- render --------------------------------- */

function render() {
  const [title, sub] = TITLES[S.view] || TITLES.overview;
  $('#pageTitle').textContent = title;
  $('#pageSub').textContent = sub;
  $$('#sideNav button').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === S.view));

  const pending = S.orders.filter((o) => o.status === 'pending_payment').length;
  const badge = $('#navOrdersBadge');
  badge.textContent = pending;
  badge.hidden = pending === 0;

  const panels = {
    overview: renderOverview,
    orders: renderOrders,
    products: renderProducts,
    categories: renderCategories,
    payments: renderPayments,
    settings: renderSettings,
    admins: renderAdmins,
  };
  $('#panel').innerHTML = (panels[S.view] || renderOverview)();
}

/* ------------------------------- overview -------------------------------- */

function renderOverview() {
  const s = S.stats;
  const recent = S.orders.slice(0, 6);
  const low = S.products.filter((p) => p.stock <= 3);
  const setup = [];
  if (!String(S.settings.whatsapp || '').trim() && !String(S.settings.phone || '').trim() && !String(S.settings.email || '').trim()) {
    setup.push(['أضف وسيلة تواصل', 'رقم واتساب أو إيميل يظهر للعميل في المتجر', 'settings']);
  }
  if (!S.paymentMethods.some((m) => m.active)) {
    setup.push(['فعّل طريقة دفع واحدة على الأقل', 'أضف بيانات الحساب الحقيقية بعد تأكيد بلد العميل، وبعدها فعّلها', 'payments']);
  }
  if (S.admins.length === 1) {
    setup.push(['أضف مشرف تاني', 'كل مشرف بيدخل بحسابه، والمالك يقدر يسحب صلاحيته في أي وقت', 'admins']);
  }
  const setupCard = setup.length ? `
    <div class="panel-card setup-card">
      <h2>قبل ما تفتح المتجر للعميل</h2>
      <ul class="setup-list">
        ${setup.map(([title, hint, view]) => `<li><span class="setup-dot">•</span><div><b>${esc(title)}</b><div class="muted small">${esc(hint)}</div></div><button class="mini-btn" type="button" data-view-link="${view}">افتح</button></li>`).join('')}
      </ul>
    </div>` : '';

  return `
    ${setupCard}
    <div class="stat-grid">
      <div class="stat"><div class="k">طلبات بانتظار التأكيد</div><div class="v warn">${s.pending || 0}</div><div class="hint">محتاجة مراجعة الدفع</div></div>
      <div class="stat"><div class="k">طلبات النهاردة</div><div class="v">${s.ordersToday || 0}</div><div class="hint">من إجمالي ${s.ordersTotal || 0} طلب</div></div>
      <div class="stat"><div class="k">إيرادات مؤكدة</div><div class="v gold">${esc(fmt(s.revenue))}</div><div class="hint">مدفوع ومؤكد فقط</div></div>
      <div class="stat"><div class="k">تم التسليم</div><div class="v ok">${s.delivered || 0}</div><div class="hint">${s.confirmed || 0} مؤكد قيد التسليم</div></div>
      <div class="stat"><div class="k">المنتجات</div><div class="v">${s.products || 0}</div><div class="hint">${s.lowStock || 0} مخزونهم قليل</div></div>
    </div>

    <div class="panel-card">
      <div class="panel-head">
        <h2>أحدث الطلبات</h2>
        <button class="mini-btn" type="button" data-view-link="orders">كل الطلبات</button>
      </div>
      ${recent.length ? `<div class="table-wrap"><table class="data">
        <thead><tr><th>الكود</th><th>العميل</th><th>الإجمالي</th><th>الحالة</th><th>التاريخ</th><th></th></tr></thead>
        <tbody>
          ${recent.map((o) => `
            <tr>
              <td class="num-cell"><b>${esc(o.code)}</b></td>
              <td><div class="cell-name">${esc(o.customerName)}</div><div class="cell-sub">${esc(o.phone)}</div></td>
              <td class="num-cell">${esc(fmt(o.total))}</td>
              <td><span class="status-pill ${esc(o.status)}">${esc(S.statusLabels[o.status] || o.status)}</span></td>
              <td class="cell-sub">${esc(fmtDate(o.createdAt))}</td>
              <td><div class="row-actions"><button class="mini-btn" type="button" data-order="${esc(o.id)}">فتح</button></div></td>
            </tr>`).join('')}
        </tbody>
      </table></div>` : '<p class="muted">مفيش طلبات لسه.</p>'}
    </div>

    ${low.length ? `<div class="panel-card">
      <div class="panel-head"><h2>مخزون قليل</h2></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>المنتج</th><th>المخزون</th><th></th></tr></thead>
        <tbody>${low.map((p) => `
          <tr>
            <td><div class="cell-name">${esc(p.name)}</div></td>
            <td class="num-cell">${p.stock}</td>
            <td><div class="row-actions"><button class="mini-btn" type="button" data-edit-product="${esc(p.id)}">تعديل</button></div></td>
          </tr>`).join('')}</tbody>
      </table></div>
    </div>` : ''}
  `;
}

/* -------------------------------- orders --------------------------------- */

function orderItemsTotal(order) {
  return order.items.reduce((sum, item) => sum + item.price * item.qty, 0);
}

function renderOrders() {
  const filters = [
    ['all', 'الكل'],
    ['pending_payment', 'بانتظار التأكيد'],
    ['confirmed', 'مؤكد'],
    ['delivered', 'تم التسليم'],
    ['rejected', 'مرفوض'],
    ['canceled', 'ملغي'],
  ];
  const q = S.orderQuery.trim().toLowerCase();
  const list = S.orders.filter((o) => {
    if (S.orderFilter !== 'all' && o.status !== S.orderFilter) return false;
    if (!q) return true;
    return (o.code + ' ' + o.customerName + ' ' + o.phone + ' ' + (o.paymentMethodName || '')).toLowerCase().includes(q);
  });

  return `
    <div class="toolbar">
      <input class="grow" type="search" placeholder="ابحث بالكود أو الاسم أو الموبايل…" value="${esc(S.orderQuery)}" data-filter="orderQuery">
      ${filters.map(([key, label]) => `<button class="chip ${S.orderFilter === key ? 'active' : ''}" type="button" data-order-filter="${key}">${label}</button>`).join('')}
    </div>
    <div class="panel-card">
      ${list.length ? `<div class="table-wrap"><table class="data">
        <thead><tr><th>الكود</th><th>العميل</th><th>المنتجات</th><th>الإجمالي</th><th>الدفع</th><th>الحالة</th><th>التاريخ</th><th></th></tr></thead>
        <tbody>${list.map((o) => `
          <tr>
            <td class="num-cell"><b>${esc(o.code)}</b></td>
            <td><div class="cell-name">${esc(o.customerName)}</div><div class="cell-sub">${esc(o.phone)}</div></td>
            <td class="cell-sub">${esc(o.items.map((i) => i.name).join('، ').slice(0, 60))}${o.items.length > 1 ? ` (${o.items.length})` : ''}</td>
            <td class="num-cell">${esc(fmt(o.total))}</td>
            <td class="cell-sub">${esc(o.paymentMethodName || '—')}</td>
            <td><span class="status-pill ${esc(o.status)}">${esc(S.statusLabels[o.status] || o.status)}</span></td>
            <td class="cell-sub">${esc(fmtDate(o.createdAt))}</td>
            <td><div class="row-actions"><button class="mini-btn" type="button" data-order="${esc(o.id)}">تفاصيل</button></div></td>
          </tr>`).join('')}</tbody>
      </table></div>` : '<p class="muted" style="padding:20px 0">مفيش طلبات مطابقة.</p>'}
    </div>`;
}

function openOrder(id) {
  const order = S.orders.find((o) => o.id === id);
  if (!order) return;
  const actions = [];
  if (order.status === 'pending_payment') {
    actions.push(`<button class="btn primary sm" type="button" data-order-status="confirmed" data-id="${esc(order.id)}">تأكيد الدفع</button>`);
    if (order.status === 'confirmed') {
      actions.push(`<button class="btn primary sm" type="button" data-order-status="shipped" data-id="${esc(order.id)}">جاهز للتسليم</button>`);
    }
    if (order.status === 'shipped') {
      actions.push(`<button class="btn primary sm" type="button" data-order-status="delivered" data-id="${esc(order.id)}">تم التسليم</button>`);
    }
    actions.push(`<button class="btn ghost sm" type="button" data-order-status="rejected" data-id="${esc(order.id)}">رفض الطلب</button>`);
  } else if (order.status === 'confirmed') {
    actions.push(`<button class="btn primary sm" type="button" data-order-status="delivered" data-id="${esc(order.id)}">تم التسليم</button>`);
    actions.push(`<button class="btn ghost sm" type="button" data-order-status="canceled" data-id="${esc(order.id)}">إلغاء</button>`);
  } else {
    actions.push(`<button class="btn ghost sm" type="button" data-order-status="pending_payment" data-id="${esc(order.id)}">رجّعه لانتظار الدفع</button>`);
  }

  const body = `
    <div class="order-head" style="margin-top:0;border-top:0;padding-top:0">
      <div><span class="muted small">كود الطلب</span><br><b style="font-size:18px;letter-spacing:1px">${esc(order.code)}</b></div>
      <span class="status-pill ${esc(order.status)}">${esc(S.statusLabels[order.status] || order.status)}</span>
    </div>
    <div class="detail-grid">
      <div class="detail-item"><div class="k">العميل</div><div class="v">${esc(order.customerName)}</div></div>
      <div class="detail-item"><div class="k">الموبايل</div><div class="v">${(() => {
        const link = order.waLink || waLink(order.phone, S.settings.countryCode);
        return link
          ? `<a href="https://wa.me/${esc(link)}" target="_blank" rel="noopener">${esc(order.phone)} ↗</a>`
          : `<span>${esc(order.phone)}</span>`;
      })()}</div></div>
      <div class="detail-item"><div class="k">تليجرام</div><div class="v">${order.telegram
        ? `<a href="https://t.me/${esc(order.telegram)}" target="_blank" rel="noopener">@${esc(order.telegram)} ↗</a>`
        : '—'}</div></div>
      <div class="detail-item"><div class="k">الإيميل</div><div class="v">${esc(order.email || '—')}</div></div>
      <div class="detail-item"><div class="k">طريقة الدفع</div><div class="v">${esc(order.paymentMethodName || '—')}</div></div>
      <div class="detail-item"><div class="k">تاريخ الطلب</div><div class="v">${esc(fmtDate(order.createdAt))}</div></div>
    </div>
    ${order.note ? `<div class="pay-details"><h4>ملاحظات العميل</h4><p>${esc(order.note)}</p></div>` : ''}
    <h3 style="font-size:14px;margin:18px 0 10px">المنتجات</h3>
    <div class="table-wrap"><table class="data" style="min-width:0">
      <thead><tr><th>المنتج</th><th>السعر</th><th>الكمية</th><th>الإجمالي</th></tr></thead>
      <tbody>${order.items.map((item) => `
        <tr>
          <td><div class="cell-name">${esc(item.name)}</div></td>
          <td class="num-cell">${esc(fmt(item.price))}</td>
          <td class="num-cell">${item.qty}</td>
          <td class="num-cell">${esc(fmt(item.price * item.qty))}</td>
        </tr>`).join('')}</tbody>
    </table></div>
    <div class="summary-row" style="margin-top:10px"><span>الإجمالي الفرعي</span><b>${esc(fmt(order.subtotal))}</b></div>
    <div class="summary-row total"><span>الإجمالي</span><b>${esc(fmt(order.total))}</b></div>

    <h3 style="font-size:14px;margin:18px 0 10px">إثبات الدفع</h3>
    ${order.hasProof ? `<img class="proof-img" src="${esc(order.proofUrl)}" alt="إثبات الدفع" data-zoom="${esc(order.proofUrl)}">` : '<p class="muted">مفيش إثبات دفع مرفوع.</p>'}

    <h3 style="font-size:14px;margin:18px 0 8px">ملاحظة الإدارة</h3>
    <textarea id="adminNote" rows="2" style="width:100%;background:rgba(255,255,255,.04);border:1px solid var(--line-strong);border-radius:11px;padding:10px 12px;color:var(--text);font-family:inherit;font-size:13px" placeholder="ملاحظة داخلية أو رسالة للعميل (بتظهر له في تتبع الطلب)">${esc(order.adminNote || '')}</textarea>
    <div class="status-actions" style="margin-top:12px">
      ${actions.join('')}
      <button class="mini-btn" type="button" data-save-note="${esc(order.id)}">حفظ الملاحظة</button>
    </div>

    <h3 style="font-size:14px;margin:20px 0 8px">سجل الطلب</h3>
    <ul class="timeline">
      ${order.history.slice().reverse().map((h) => `
        <li><div class="tl-title">${esc(S.statusLabels[h.status] || h.status)}</div>
        <div class="tl-meta">${esc(fmtDate(h.at))} — ${esc(h.by || '')}${h.note ? ' — ' + esc(h.note) : ''}</div></li>`).join('')}
    </ul>`;

  openModal('تفاصيل الطلب ' + order.code, body);
}

/* ------------------------------- products -------------------------------- */

function renderProducts() {
  const q = S.productQuery.trim().toLowerCase();
  const list = S.products.filter((p) => {
    if (S.productCat !== 'all' && p.categoryId !== S.productCat) return false;
    if (!q) return true;
    return (p.name + ' ' + p.description).toLowerCase().includes(q);
  });
  const catName = (id) => (S.categories.find((c) => c.id === id) || {}).name || '—';

  return `
    <div class="toolbar">
      <input class="grow" type="search" placeholder="ابحث في المنتجات…" value="${esc(S.productQuery)}" data-filter="productQuery">
      <select data-filter="productCat">
        <option value="all">كل الأقسام</option>
        ${S.categories.map((c) => `<option value="${esc(c.id)}" ${S.productCat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
      </select>
      <button class="btn primary sm" type="button" data-new-product>+ منتج جديد</button>
    </div>
    <div class="panel-card">
      ${list.length ? `<div class="table-wrap"><table class="data">
        <thead><tr><th></th><th>المنتج</th><th>القسم</th><th>السعر</th><th>المخزون</th><th>مميز</th><th>الحالة</th><th></th></tr></thead>
        <tbody>${list.map((p) => `
          <tr>
            <td><img class="thumb" src="${esc(p.image || '')}" alt="" onerror="this.style.visibility='hidden'"></td>
            <td><div class="cell-name">${esc(p.name)}</div><div class="cell-sub">${esc((p.description || '').slice(0, 48))}${(p.description || '').length > 48 ? '…' : ''}</div></td>
            <td class="cell-sub">${esc(catName(p.categoryId))}</td>
            <td class="num-cell">${esc(fmt(p.price))}${p.oldPrice ? `<div class="cell-sub"><s>${esc(fmt(p.oldPrice))}</s></div>` : ''}</td>
            <td class="num-cell">${p.stock <= 0 ? '<span class="pill-tag off">خلص</span>' : p.stock <= 3 ? `<span class="pill-tag" style="background:rgba(255,176,32,.14);color:#ffce7a">${p.stock}</span>` : p.stock}</td>
            <td>${p.featured ? '<span class="pill-tag on">مميز</span>' : '<span class="cell-sub">—</span>'}</td>
            <td>${p.active ? '<span class="pill-tag on">ظاهر</span>' : '<span class="pill-tag off">مخفي</span>'}</td>
            <td><div class="row-actions">
              <button class="mini-btn" type="button" data-edit-product="${esc(p.id)}">تعديل</button>
              <button class="mini-btn danger" type="button" data-del-product="${esc(p.id)}">حذف</button>
            </div></td>
          </tr>`).join('')}</tbody>
      </table></div>` : '<p class="muted" style="padding:20px 0">مفيش منتجات مطابقة.</p>'}
    </div>`;
}

function openProductForm(id) {
  const product = id ? S.products.find((p) => p.id === id) : null;
  const value = (key, fallback = '') => (product && product[key] !== undefined ? product[key] : fallback);
  const body = `
    <form data-form="product" data-id="${product ? esc(product.id) : ''}">
      <div class="form-grid">
        <label class="field span2"><span>اسم المنتج (عربي)</span><input name="name" required maxlength="120" value="${esc(value('name'))}"></label>
        <label class="field span2"><span>اسم المنتج (إنجليزي — اختياري)</span><input name="nameEn" maxlength="120" value="${esc(value('nameEn'))}" placeholder="Product name in English"></label>
        <label class="field"><span>القسم</span>
          <select name="categoryId">
            ${S.categories.map((c) => `<option value="${esc(c.id)}" ${value('categoryId') === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </label>
        <label class="field"><span>المخزون</span><input name="stock" type="number" min="0" step="1" value="${esc(value('stock', 0))}"></label>
        <label class="field"><span>السعر (${esc(S.settings.currency || 'ج.م')})</span><input name="price" type="number" min="0" step="0.5" required value="${esc(value('price', ''))}"></label>
        <label class="field"><span>السعر قبل الخصم (اختياري)</span><input name="oldPrice" type="number" min="0" step="0.5" value="${esc(value('oldPrice') || '')}"></label>
        <label class="field"><span>الترتيب</span><input name="sort" type="number" min="0" step="1" value="${esc(value('sort', 0))}"></label>
        <div class="field"></div>
        <div class="img-picker span2">
          <img id="productImgPreview" src="${esc(value('image') || '')}" alt="">
          <div class="ip-body">
            <label class="ghost-btn sm" style="cursor:pointer;justify-content:center">
              رفع صورة من الجهاز
              <input type="file" accept="image/*" data-img-file data-preview="productImgPreview" hidden>
            </label>
            <input type="text" placeholder="أو رابط صورة https://…" data-img-url data-preview="productImgPreview">
            <input type="hidden" name="image" value="${esc(value('image'))}">
          </div>
        </div>
        <label class="field span2"><span>الوصف (عربي)</span><textarea name="description" rows="4" maxlength="2000">${esc(value('description'))}</textarea></label>
        <label class="field span2"><span>الوصف (إنجليزي — اختياري)</span><textarea name="descriptionEn" rows="4" maxlength="2000" placeholder="Description in English">${esc(value('descriptionEn'))}</textarea></label>
        <label class="check span2"><input type="checkbox" name="featured" ${value('featured') ? 'checked' : ''}> منتج مميز (يظهر في «الأكثر طلبًا»)</label>
        <label class="check span2"><input type="checkbox" name="active" ${value('active', true) ? 'checked' : ''}> ظاهر في المتجر</label>
      </div>
      <div class="form-actions">
        <button class="btn ghost" type="button" data-close-modal>إلغاء</button>
        <button class="btn primary" type="submit">حفظ المنتج</button>
      </div>
    </form>`;
  openModal(product ? 'تعديل منتج' : 'منتج جديد', body);
}

async function saveProduct(form) {
  const fd = new FormData(form);
  const id = form.dataset.id;
  const payload = {
    name: fd.get('name'),
    nameEn: fd.get('nameEn') || '',
    categoryId: fd.get('categoryId'),
    description: fd.get('description'),
    descriptionEn: fd.get('descriptionEn') || '',
    price: Number(fd.get('price')),
    oldPrice: Number(fd.get('oldPrice')) || 0,
    stock: Number(fd.get('stock')) || 0,
    sort: Number(fd.get('sort')) || 0,
    image: fd.get('image') || '',
    featured: fd.get('featured') === 'on',
    active: fd.get('active') === 'on',
  };
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    if (id) await api(`/api/admin/products/${id}`, 'PUT', payload);
    else await api('/api/admin/products', 'POST', payload);
    await loadState();
    closeModal();
    render();
    toast(id ? 'تم تحديث المنتج' : 'تمت إضافة المنتج', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    submit.disabled = false;
  }
}

/* ------------------------------ categories ------------------------------- */

function renderCategories() {
  const counts = {};
  S.products.forEach((p) => { counts[p.categoryId] = (counts[p.categoryId] || 0) + 1; });
  return `
    <div class="toolbar">
      <span class="muted small">${S.categories.length} أقسام — بتظهر بالترتيب ده في المتجر</span>
      <button class="btn primary sm" type="button" data-new-category style="margin-inline-start:auto">+ قسم جديد</button>
    </div>
    <div class="cat-admin-grid">
      ${S.categories.map((c) => `
        <div class="cat-admin" style="--c:${esc(c.color || '#7c5cff')}">
          <span class="cat-ic">${esc(c.icon || '🏷️')}</span>
          <div class="ca-body">
            <b>${esc(c.name)}</b>
            <small>${counts[c.id] || 0} منتج • ترتيب ${c.sort} ${c.active ? '' : '• مخفي'}</small>
          </div>
          <div class="row-actions">
            <button class="mini-btn" type="button" data-edit-category="${esc(c.id)}">تعديل</button>
            <button class="mini-btn danger" type="button" data-del-category="${esc(c.id)}">حذف</button>
          </div>
        </div>`).join('')}
    </div>`;
}

function openCategoryForm(id) {
  const cat = id ? S.categories.find((c) => c.id === id) : null;
  const v = (key, fallback = '') => (cat && cat[key] !== undefined ? cat[key] : fallback);
  const body = `
    <form data-form="category" data-id="${cat ? esc(cat.id) : ''}">
      <div class="form-grid">
        <label class="field span2"><span>اسم القسم (عربي)</span><input name="name" required maxlength="60" value="${esc(v('name'))}"></label>
        <label class="field span2"><span>اسم القسم (إنجليزي — اختياري)</span><input name="nameEn" maxlength="60" value="${esc(v('nameEn'))}" placeholder="Category name in English"></label>
        <label class="field"><span>أيقونة (إيموجي)</span><input name="icon" maxlength="4" value="${esc(v('icon', '🏷️'))}"></label>
        <label class="field"><span>لون القسم</span><input name="color" type="color" value="${esc(v('color', '#7c5cff'))}" style="height:44px;padding:4px"></label>
        <label class="field"><span>الترتيب</span><input name="sort" type="number" min="0" step="1" value="${esc(v('sort', S.categories.length + 1))}"></label>
        <label class="field"><span>الرابط (اختياري)</span><input name="slug" maxlength="40" value="${esc(v('slug'))}"></label>
        <label class="check span2"><input type="checkbox" name="active" ${v('active', true) ? 'checked' : ''}> ظاهر في المتجر</label>
      </div>
      <div class="form-actions">
        <button class="btn ghost" type="button" data-close-modal>إلغاء</button>
        <button class="btn primary" type="submit">حفظ القسم</button>
      </div>
    </form>`;
  openModal(cat ? 'تعديل قسم' : 'قسم جديد', body);
}

async function saveCategory(form) {
  const fd = new FormData(form);
  const id = form.dataset.id;
  const payload = {
    name: fd.get('name'),
    nameEn: fd.get('nameEn') || '',
    icon: fd.get('icon'),
    color: fd.get('color'),
    sort: Number(fd.get('sort')) || 0,
    slug: fd.get('slug') || '',
    active: fd.get('active') === 'on',
  };
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    if (id) await api(`/api/admin/categories/${id}`, 'PUT', payload);
    else await api('/api/admin/categories', 'POST', payload);
    await loadState();
    closeModal();
    render();
    toast('تم حفظ القسم', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    submit.disabled = false;
  }
}

/* ------------------------------- payments -------------------------------- */

function renderPayments() {
  return `
    <div class="toolbar">
      <span class="muted small">${S.paymentMethods.length} طرق دفع — العميل بيختار واحدة ويحوّل عليها</span>
      <button class="btn primary sm" type="button" data-new-payment style="margin-inline-start:auto">+ طريقة دفع</button>
    </div>
    ${S.paymentMethods.map((m) => `
      <div class="panel-card">
        <div class="panel-head" style="margin-bottom:8px">
          <h2 style="display:flex;align-items:center;gap:10px">
            <span class="pay-ic">${esc(m.icon || '💳')}</span> ${esc(m.name)}
            ${m.active ? '<span class="pill-tag on">مفعّلة</span>' : '<span class="pill-tag off">مخفية</span>'}
          </h2>
          <div class="row-actions">
            <button class="mini-btn" type="button" data-edit-payment="${esc(m.id)}">تعديل</button>
            <button class="mini-btn danger" type="button" data-del-payment="${esc(m.id)}">حذف</button>
          </div>
        </div>
        <div class="pay-account" style="max-width:520px"><span>${esc(m.account || '—')}</span></div>
        <p class="muted small" style="margin-top:10px">${esc(m.instructions || '')}</p>
      </div>`).join('') || '<p class="muted">مفيش طرق دفع.</p>'}`;
}

function openPaymentForm(id) {
  const method = id ? S.paymentMethods.find((m) => m.id === id) : null;
  const v = (key, fallback = '') => (method && method[key] !== undefined ? method[key] : fallback);
  const body = `
    <form data-form="payment" data-id="${method ? esc(method.id) : ''}">
      <div class="form-grid">
        <label class="field"><span>اسم طريقة الدفع</span><input name="name" required maxlength="60" value="${esc(v('name'))}"></label>
        <label class="field"><span>أيقونة (إيموجي)</span><input name="icon" maxlength="4" value="${esc(v('icon', '💳'))}"></label>
        <label class="field span2"><span>بيانات الحساب / الرقم اللي العميل يحوّل عليه</span><input name="account" maxlength="200" value="${esc(v('account'))}"></label>
        <label class="field span2"><span>تعليمات الدفع</span><textarea name="instructions" rows="3" maxlength="800">${esc(v('instructions'))}</textarea></label>
        <label class="field"><span>الترتيب</span><input name="sort" type="number" min="0" value="${esc(v('sort', S.paymentMethods.length + 1))}"></label>
        <label class="check"><input type="checkbox" name="active" ${v('active', true) ? 'checked' : ''}> مفعّلة في المتجر</label>
        <label class="check span2"><input type="checkbox" name="requiresProof" ${v('requiresProof', true) ? 'checked' : ''}> إثبات الدفع مطلوب</label>
      </div>
      <div class="form-actions">
        <button class="btn ghost" type="button" data-close-modal>إلغاء</button>
        <button class="btn primary" type="submit">حفظ</button>
      </div>
    </form>`;
  openModal(method ? 'تعديل طريقة دفع' : 'طريقة دفع جديدة', body);
}

async function savePayment(form) {
  const fd = new FormData(form);
  const id = form.dataset.id;
  const payload = {
    name: fd.get('name'),
    icon: fd.get('icon'),
    account: fd.get('account'),
    instructions: fd.get('instructions'),
    sort: Number(fd.get('sort')) || 0,
    active: fd.get('active') === 'on',
    requiresProof: fd.get('requiresProof') === 'on',
  };
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    if (id) await api(`/api/admin/payment-methods/${id}`, 'PUT', payload);
    else await api('/api/admin/payment-methods', 'POST', payload);
    await loadState();
    closeModal();
    render();
    toast('تم حفظ طريقة الدفع', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    submit.disabled = false;
  }
}

/* ------------------------------- settings -------------------------------- */

function renderSettings() {
  const s = S.settings;
  setTimeout(refreshTelegramState, 0);
  setTimeout(refreshEmailState, 0);
  return `
    <form data-form="settings">
      <div class="panel-card">
        <h2>معلومات المتجر</h2>
        <div class="form-grid">
          <label class="field"><span>اسم المتجر</span><input name="siteName" required maxlength="40" value="${esc(s.siteName)}"></label>
          <label class="field"><span>العملة</span><input name="currency" maxlength="8" value="${esc(s.currency)}" placeholder="$ أو USD أو €"></label>
          <label class="field"><span>مكان رمز العملة</span>
            <select name="currencyPosition">
              <option value="before" ${s.currencyPosition === 'after' ? '' : 'selected'}>قبل السعر (${esc(s.currency || '$')}19)</option>
              <option value="after" ${s.currencyPosition === 'after' ? 'selected' : ''}>بعد السعر (19 ${esc(s.currency || '$')})</option>
            </select>
          </label>
          <label class="field span2"><span>وصف قصير (تحت الاسم)</span><input name="tagline" maxlength="120" value="${esc(s.tagline)}"></label>
          <label class="field span2"><span>وصف قصير بالإنجليزي (اختياري)</span><input name="taglineEn" maxlength="120" value="${esc(s.taglineEn || '')}" placeholder="Short description in English"></label>
          <label class="field span2"><span>الشريط المتحرك أعلى الصفحة (افصل بين الجمل بـ •)</span><input name="announcement" maxlength="300" value="${esc(s.announcement)}"></label>
          <label class="field span2"><span>الشريط المتحرك بالإنجليزي (اختياري)</span><input name="announcementEn" maxlength="300" value="${esc(s.announcementEn || '')}" placeholder="Ticker lines in English, separated by •"></label>
        </div>
      </div>

      <div class="panel-card">
        <h2>قسم الهيرو (أول حاجة الزائر يشوفها)</h2>
        <div class="form-grid">
          <label class="field"><span>شارة صغيرة</span><input name="heroBadge" maxlength="60" value="${esc(s.heroBadge)}"></label>
          <label class="field"><span>نص زر التسوق</span><input name="heroCta" maxlength="40" value="${esc(s.heroCta)}"></label>
          <label class="field span2"><span>العنوان الرئيسي</span><input name="heroTitle" maxlength="120" value="${esc(s.heroTitle)}"></label>
          <label class="field span2"><span>النص التوضيحي</span><textarea name="heroSub" rows="2" maxlength="300">${esc(s.heroSub)}</textarea></label>
          <label class="field"><span>شارة صغيرة بالإنجليزي (اختياري)</span><input name="heroBadgeEn" maxlength="60" value="${esc(s.heroBadgeEn || '')}" placeholder="Small badge in English"></label>
          <label class="field"><span>نص زر التسوق بالإنجليزي (اختياري)</span><input name="heroCtaEn" maxlength="40" value="${esc(s.heroCtaEn || '')}" placeholder="Shop now"></label>
          <label class="field span2"><span>العنوان الرئيسي بالإنجليزي (اختياري)</span><input name="heroTitleEn" maxlength="120" value="${esc(s.heroTitleEn || '')}" placeholder="Hero title in English"></label>
          <label class="field span2"><span>النص التوضيحي بالإنجليزي (اختياري)</span><textarea name="heroSubEn" rows="2" maxlength="300" placeholder="Hero text in English">${esc(s.heroSubEn || '')}</textarea></label>
        </div>
      </div>

      <div class="panel-card">
        <h2>التواصل</h2>
        <div class="form-grid">
          <label class="field"><span>رقم واتساب (بصيغة دولية بدون +)</span><input name="whatsapp" maxlength="15" value="${esc(s.whatsapp)}" placeholder="971501234567"></label>
          <label class="field"><span>اسم مستخدم تليجرام (بدون @)</span><input name="telegram" maxlength="32" value="${esc(s.telegram || '')}" placeholder="zlnstore"></label>
          <label class="field"><span>كود الدولة لأرقام العملاء (مثال 971) — بيتضاف بس للأرقام المحلية، ومحتاجه عشان لينك واتساب يشتغل في الطلبات</span><input name="countryCode" maxlength="4" inputmode="numeric" value="${esc(s.countryCode || '')}" placeholder="اختياري"></label>
          <label class="field"><span>رقم الهاتف المعروض</span><input name="phone" maxlength="40" value="${esc(s.phone)}"></label>
          <label class="field"><span>الإيميل</span><input name="email" type="email" maxlength="120" value="${esc(s.email)}"></label>
          <label class="field"><span>العنوان</span><input name="address" maxlength="200" value="${esc(s.address)}"></label>
          <label class="field"><span>مواعيد العمل</span><input name="workHours" maxlength="120" value="${esc(s.workHours)}"></label>
        </div>
      </div>

      <div class="panel-card">
        <h2>الطلبات</h2>
        <div class="form-grid">
          <label class="field span2"><span>ملاحظة تظهر تحت زر الطلب</span><textarea name="orderNote" rows="2" maxlength="400">${esc(s.orderNote)}</textarea></label>
          <label class="field span2"><span>نفس الملاحظة بالإنجليزي (اختياري)</span><textarea name="orderNoteEn" rows="2" maxlength="400" placeholder="Order note in English">${esc(s.orderNoteEn || '')}</textarea></label>
          <label class="check span2"><input type="checkbox" name="showAdminLink" ${s.showAdminLink ? 'checked' : ''}> إظهار رابط لوحة التحكم في فوتر المتجر</label>
        </div>
      </div>

      <div class="panel-card">
        <h2>إشعارات الطلبات على تليجرام</h2>
        <p class="muted small">كل طلب جديد يوصلك عليه رسالة على تليجرام فيها الكود والمنتجات والإجمالي وبيانات العميل ولينك يفتح الطلب في اللوحة.</p>
        <div class="tg-state" id="tgState">جاري التحقق…</div>
        <div class="tg-actions">
          <button class="btn ghost" type="button" data-tg="status">تحديث الحالة</button>
          <button class="btn ghost" type="button" data-tg="connect">ربط البوت بالموقع</button>
          <button class="btn ghost" type="button" data-tg="test">رسالة تجريبية</button>
          <button class="btn ghost" type="button" data-tg="unlink">فصل الشات</button>
        </div>
        <ol class="tg-steps">
          <li>اعمل بوت من <b>@BotFather</b> في تليجرام وابعتله <code>/newbot</code> وخذ التوكن.</li>
          <li>ضيف التوكن في متغيرات البيئة على الاستضافة باسم <code>TELEGRAM_BOT_TOKEN</code>.</li>
          <li>اضغط <b>ربط البوت بالموقع</b> هنا.</li>
          <li>افتح البوت في تليجرام وابعت <code>/start</code> — الشات هيتسجل تلقائي وتظهر الحالة «متصل».</li>
        </ol>
      </div>

      <div class="panel-card">
        <h2>إيميلات تأكيد الطلب</h2>
        <p class="muted small">كل طلب جديد بيتبعت للعميل إيميل فيه كود الطلب والمنتجات والإجمالي ولينك يتابع منه. الإيميل بيخرج من حساب المتجر على Google.</p>
        <div class="tg-state" id="emailState">جاري التحقق…</div>
        <div class="tg-actions">
          <button class="btn ghost" type="button" data-email="status">تحديث الحالة</button>
          <button class="btn ghost" type="button" data-email="test">إرسال رسالة تجريبية</button>
        </div>
      </div>

      <div class="form-actions" style="margin-bottom:40px">
        <button class="btn primary" type="submit">حفظ الإعدادات</button>
      </div>
    </form>`;
}

async function saveSettings(form) {
  const fd = new FormData(form);
  const payload = {
    siteName: fd.get('siteName'),
    currency: fd.get('currency'),
    currencyPosition: fd.get('currencyPosition'),
    tagline: fd.get('tagline'),
    announcement: fd.get('announcement'),
    announcementEn: fd.get('announcementEn') || '',
    heroBadge: fd.get('heroBadge'),
    heroBadgeEn: fd.get('heroBadgeEn') || '',
    heroCta: fd.get('heroCta'),
    heroCtaEn: fd.get('heroCtaEn') || '',
    taglineEn: fd.get('taglineEn') || '',
    heroTitle: fd.get('heroTitle'),
    heroTitleEn: fd.get('heroTitleEn') || '',
    heroSub: fd.get('heroSub'),
    heroSubEn: fd.get('heroSubEn') || '',
    whatsapp: fd.get('whatsapp'),
    countryCode: fd.get('countryCode'),
    telegram: fd.get('telegram'),
    phone: fd.get('phone'),
    email: fd.get('email'),
    address: fd.get('address'),
    workHours: fd.get('workHours'),
    orderNote: fd.get('orderNote'),
    orderNoteEn: fd.get('orderNoteEn') || '',
    showAdminLink: fd.get('showAdminLink') === 'on',
  };
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    await api('/api/admin/settings', 'PUT', payload);
    await loadState();
    showApp();
    render();
    toast('تم حفظ الإعدادات', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    submit.disabled = false;
  }
}

/* -------------------------------- admins --------------------------------- */

function renderAdmins() {
  const isOwner = S.admin.role === 'owner';
  const owners = S.admins.filter((a) => a.role === 'owner').length;
  return `
    <div class="toolbar">
      <span class="muted small">${isOwner ? 'أنت المالك: تضيف مشرفين، تسحب صلاحيتهم، وتغيّر كلمات المرور' : 'إدارة المشرفين صلاحية المالك بس — باقي الصلاحيات كاملة ليك'}</span>
      ${isOwner ? '<button class="btn primary sm" type="button" data-new-admin style="margin-inline-start:auto">+ مشرف جديد</button>' : ''}
    </div>
    <div class="panel-card">
      <div class="table-wrap"><table class="data">
        <thead><tr><th>الاسم</th><th>اسم المستخدم</th><th>الدور</th><th>آخر دخول</th><th>تاريخ الإضافة</th><th></th></tr></thead>
        <tbody>${S.admins.map((a) => {
          const role = a.role === 'owner' ? 'owner' : 'admin';
          const isSelf = a.id === S.admin.id;
          const canPromote = isOwner && !isSelf && role !== 'owner';
          const canDemote = isOwner && !isSelf && role === 'owner' && owners > 1;
          const canDelete = isOwner && !(role === 'owner' && owners <= 1);
          return `
          <tr>
            <td><div class="cell-name">${esc(a.name)} ${isSelf ? '<span class="pill-tag on">أنت</span>' : ''}</div></td>
            <td class="cell-sub">@${esc(a.username)}</td>
            <td>${role === 'owner' ? '<span class="pill-tag gold">مالك</span>' : '<span class="pill-tag">مشرف</span>'}</td>
            <td class="cell-sub">${esc(fmtDate(a.lastLoginAt))}</td>
            <td class="cell-sub">${esc(fmtDate(a.createdAt))}</td>
            <td><div class="row-actions">
              ${isOwner ? `<button class="mini-btn" type="button" data-edit-admin="${esc(a.id)}">تعديل</button>` : ''}
              ${canPromote ? `<button class="mini-btn" type="button" data-admin-role="owner" data-id="${esc(a.id)}">تعيين كمالك</button>` : ''}
              ${canDemote ? `<button class="mini-btn" type="button" data-admin-role="admin" data-id="${esc(a.id)}">تحويل لمشرف</button>` : ''}
              ${canDelete ? `<button class="mini-btn danger" type="button" data-del-admin="${esc(a.id)}">حذف</button>` : ''}
            </div></td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
      <p class="muted small" style="margin-top:12px">المالك الوحيد مينفعش يتحذف أو يتحول لمشرف، عشان محدش يقفل المتجر على الكل.</p>
    </div>

    <div class="panel-card" style="max-width:520px">
      <h2>تغيير كلمة المرور</h2>
      <form data-form="password">
        <div class="form-grid" style="grid-template-columns:1fr">
          <label class="field"><span>كلمة المرور الحالية</span><input name="current" type="password" autocomplete="current-password" required></label>
          <label class="field"><span>كلمة المرور الجديدة (8 حروف على الأقل)</span><input name="next" type="password" autocomplete="new-password" minlength="8" required></label>
        </div>
        <div class="form-actions"><button class="btn primary" type="submit">تغيير كلمة المرور</button></div>
      </form>
    </div>`;
}

function openAdminForm(id) {
  if (S.admin.role !== 'owner') {
    toast('إدارة المشرفين صلاحية المالك بس', 'err');
    return;
  }
  const admin = id ? S.admins.find((a) => a.id === id) : null;
  const body = `
    <form data-form="admin" data-id="${admin ? esc(admin.id) : ''}">
      <div class="form-grid">
        <label class="field"><span>الاسم</span><input name="name" required maxlength="60" value="${esc(admin ? admin.name : '')}"></label>
        <label class="field"><span>اسم المستخدم (إنجليزي)</span><input name="username" required maxlength="40" value="${esc(admin ? admin.username : '')}" ${admin ? 'disabled' : ''} placeholder="ahmed"></label>
        <label class="field span2"><span>${admin ? 'كلمة مرور جديدة (اختياري)' : 'كلمة المرور (8 حروف على الأقل)'}</span><input name="password" type="password" ${admin ? '' : 'required'} minlength="8" autocomplete="new-password"></label>
        <p class="muted small span2">كل مشرف عنده نفس الصلاحيات الكاملة: الطلبات، المنتجات، الأقسام، طرق الدفع، الإعدادات، وإدارة المشرفين.</p>
      </div>
      <div class="form-actions">
        <button class="btn ghost" type="button" data-close-modal>إلغاء</button>
        <button class="btn primary" type="submit">حفظ</button>
      </div>
    </form>`;
  openModal(admin ? 'تعديل مشرف' : 'مشرف جديد', body);
}

async function saveAdmin(form) {
  const fd = new FormData(form);
  const id = form.dataset.id;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    if (id) {
      const payload = { name: fd.get('name') };
      if (fd.get('password')) payload.password = fd.get('password');
      await api(`/api/admin/admins/${id}`, 'PUT', payload);
    } else {
      await api('/api/admin/admins', 'POST', {
        name: fd.get('name'),
        username: fd.get('username'),
        password: fd.get('password'),
      });
    }
    await loadState();
    closeModal();
    render();
    toast('تم حفظ المشرف', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    submit.disabled = false;
  }
}

/* --------------------------------- modal --------------------------------- */

function openModal(title, content, foot = '') {
  $('#modalTitle').textContent = title;
  $('#modalContent').innerHTML = content;
  $('#modalFoot').innerHTML = foot;
  $('#modalBox').hidden = false;
  $('#modalOverlay').hidden = false;
  document.body.classList.add('no-scroll');
  const first = $('#modalContent').querySelector('input, textarea, select');
  if (first && window.innerWidth > 720) setTimeout(() => first.focus(), 60);
}

function closeModal() {
  $('#modalBox').hidden = true;
  $('#modalOverlay').hidden = true;
  $('#modalContent').innerHTML = '';
  $('#modalFoot').innerHTML = '';
  document.body.classList.remove('no-scroll');
}

/* -------------------------------- confirm -------------------------------- */

let confirmResolve = null;
function askConfirm(message, danger = true) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    const body = `
      <p style="font-size:14px;line-height:1.7">${esc(message)}</p>
      <div class="form-actions" style="margin-top:18px">
        <button class="btn ghost" type="button" data-confirm="0">إلغاء</button>
        <button class="btn ${danger ? 'primary' : 'primary'}" type="button" data-confirm="1">تأكيد</button>
      </div>`;
    openModal('تأكيد', body);
  });
}

/* -------------------------------- events --------------------------------- */

async function handleAction(target) {
  const orderBtn = target.closest('[data-order]');
  if (orderBtn) return openOrder(orderBtn.dataset.order);

  const statusBtn = target.closest('[data-order-status]');
  if (statusBtn) {
    const id = statusBtn.dataset.id;
    const status = statusBtn.dataset.orderStatus;
    const labels = { confirmed: 'تأكيد الدفع', delivered: 'تسليم الطلب', rejected: 'رفض الطلب', canceled: 'إلغاء الطلب', pending_payment: 'إرجاع الطلب لانتظار الدفع' };
    try {
      const noteEl = $('#adminNote');
      const body = { status };
      if (noteEl && noteEl.value.trim()) body.statusNote = noteEl.value.trim();
      await api(`/api/admin/orders/${id}`, 'PATCH', body);
      await loadState();
      closeModal();
      render();
      toast(`تم ${labels[status] || 'تحديث الطلب'}`, 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
    return;
  }

  const saveNote = target.closest('[data-save-note]');
  if (saveNote) {
    try {
      await api(`/api/admin/orders/${saveNote.dataset.saveNote}`, 'PATCH', { adminNote: $('#adminNote').value });
      await loadState();
      render();
      toast('تم حفظ الملاحظة', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
    return;
  }

  if (target.closest('[data-new-product]')) return openProductForm(null);
  const editProduct = target.closest('[data-edit-product]');
  if (editProduct) return openProductForm(editProduct.dataset.editProduct);
  const delProduct = target.closest('[data-del-product]');
  if (delProduct) {
    const product = S.products.find((p) => p.id === delProduct.dataset.delProduct);
    if (!(await askConfirm(`حذف «${product ? product.name : 'المنتج'}» نهائيًا؟ الطلبات القديمة مش هتتأثر.`))) return;
    try {
      await api(`/api/admin/products/${delProduct.dataset.delProduct}`, 'DELETE');
      await loadState();
      render();
      toast('تم حذف المنتج', 'ok');
    } catch (err) { toast(err.message, 'err'); }
    return;
  }

  if (target.closest('[data-new-category]')) return openCategoryForm(null);
  const editCat = target.closest('[data-edit-category]');
  if (editCat) return openCategoryForm(editCat.dataset.editCategory);
  const delCat = target.closest('[data-del-category]');
  if (delCat) {
    if (!(await askConfirm('حذف القسم؟ لازم يكون فاضي من المنتجات.'))) return;
    try {
      await api(`/api/admin/categories/${delCat.dataset.delCategory}`, 'DELETE');
      await loadState();
      render();
      toast('تم حذف القسم', 'ok');
    } catch (err) { toast(err.message, 'err'); }
    return;
  }

  if (target.closest('[data-new-payment]')) return openPaymentForm(null);
  const editPay = target.closest('[data-edit-payment]');
  if (editPay) return openPaymentForm(editPay.dataset.editPayment);
  const delPay = target.closest('[data-del-payment]');
  if (delPay) {
    if (!(await askConfirm('حذف طريقة الدفع دي؟'))) return;
    try {
      await api(`/api/admin/payment-methods/${delPay.dataset.delPayment}`, 'DELETE');
      await loadState();
      render();
      toast('تم حذف طريقة الدفع', 'ok');
    } catch (err) { toast(err.message, 'err'); }
    return;
  }

  if (target.closest('[data-new-admin]')) return openAdminForm(null);
  const roleBtn = target.closest('[data-admin-role]');
  if (roleBtn) {
    const role = roleBtn.dataset.adminRole;
    try {
      await api(`/api/admin/admins/${roleBtn.dataset.id}`, 'PUT', { role });
      await loadState();
      render();
      toast(role === 'owner' ? 'تم تعيين مالك جديد' : 'تم تحويل الحساب لمشرف', 'ok');
    } catch (err) { toast(err.message, 'err'); }
    return;
  }

  const editAdmin = target.closest('[data-edit-admin]');
  if (editAdmin) return openAdminForm(editAdmin.dataset.editAdmin);
  const delAdmin = target.closest('[data-del-admin]');
  if (delAdmin) {
    const admin = S.admins.find((a) => a.id === delAdmin.dataset.delAdmin);
    if (!(await askConfirm(`حذف المشرف «${admin ? admin.name : ''}»؟`))) return;
    try {
      const res = await api(`/api/admin/admins/${delAdmin.dataset.delAdmin}`, 'DELETE');
      if (res.deletedSelf) { showLogin(); return; }
      await loadState();
      render();
      toast('تم حذف المشرف', 'ok');
    } catch (err) { toast(err.message, 'err'); }
    return;
  }

  const emailBtn = target.closest('[data-email]');
  if (emailBtn) { emailAction(emailBtn.dataset.email); return; }
  const tgTarget = target.closest('[data-tg-target]');
  if (tgTarget) { telegramTargetAction(tgTarget.dataset.tgTarget, { enabled: tgTarget.dataset.tgEnabled === '1' }); return; }
  const tgRemove = target.closest('[data-tg-remove]');
  if (tgRemove) { telegramTargetAction(tgRemove.dataset.tgRemove, null); return; }
  const tgBtn = target.closest('[data-tg]');
  if (tgBtn) { telegramAction(tgBtn.dataset.tg); return; }
  const viewLink = target.closest('[data-view-link]');
  if (viewLink) { S.view = viewLink.dataset.viewLink; render(); return; }

  const navBtn = target.closest('[data-view]');
  if (navBtn) { S.view = navBtn.dataset.view; render(); return; }

  const filterBtn = target.closest('[data-order-filter]');
  if (filterBtn) { S.orderFilter = filterBtn.dataset.orderFilter; render(); return; }

  if (target.closest('[data-close-modal]')) { closeModal(); return; }
  if (target.closest('[data-confirm]')) {
    const answer = target.closest('[data-confirm]').dataset.confirm === '1';
    closeModal();
    if (confirmResolve) { confirmResolve(answer); confirmResolve = null; }
    return;
  }
  if (target.closest('[data-zoom]')) window.open(target.closest('[data-zoom]').dataset.zoom, '_blank');
}

function bindEvents() {
  document.addEventListener('click', (event) => {
    const action = event.target.closest(
      '[data-order],[data-order-status],[data-save-note],[data-new-product],[data-edit-product],[data-del-product],' +
      '[data-new-category],[data-edit-category],[data-del-category],[data-new-payment],[data-edit-payment],[data-del-payment],' +
      '[data-new-admin],[data-edit-admin],[data-del-admin],[data-admin-role],[data-view-link],[data-view],[data-order-filter],[data-close-modal],' +
      '[data-confirm],[data-zoom]'
    );
    if (action) {
      event.preventDefault();
      handleAction(action);
    }
  });

  document.addEventListener('submit', (event) => {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    const kind = form.dataset.form;
    if (kind === 'product') saveProduct(form);
    else if (kind === 'category') saveCategory(form);
    else if (kind === 'payment') savePayment(form);
    else if (kind === 'settings') saveSettings(form);
    else if (kind === 'admin') saveAdmin(form);
    else if (kind === 'password') changePassword(form);
  });

  document.addEventListener('input', (event) => {
    const filter = event.target.dataset.filter;
    if (!filter) return;
    S[filter] = event.target.value;
    render();
    const again = document.querySelector(`[data-filter="${filter}"]`);
    if (again && again.type === 'search') {
      again.focus();
      const value = again.value;
      again.value = '';
      again.value = value;
    }
  });

  document.addEventListener('change', async (event) => {
    const fileInput = event.target.closest('[data-img-file]');
    if (fileInput) {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        const dataUrl = await readImage(file);
        const form = fileInput.closest('form');
        form.querySelector('input[name="image"]').value = dataUrl;
        const preview = document.getElementById(fileInput.dataset.preview);
        if (preview) preview.src = dataUrl;
        const urlInput = form.querySelector('[data-img-url]');
        if (urlInput) urlInput.value = '';
      } catch (err) {
        toast(err.message, 'err');
      }
      return;
    }
    const urlInput = event.target.closest('[data-img-url]');
    if (urlInput) {
      const form = urlInput.closest('form');
      form.querySelector('input[name="image"]').value = urlInput.value.trim();
      const preview = document.getElementById(urlInput.dataset.preview);
      if (preview) preview.src = urlInput.value.trim();
      return;
    }
    const filter = event.target.closest('[data-filter]');
    if (filter && filter.tagName === 'SELECT') {
      S[filter.dataset.filter] = filter.value;
      render();
    }
  });

  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const errorBox = $('#loginError');
    errorBox.hidden = true;
    const btn = $('#loginBtn');
    btn.disabled = true;
    btn.textContent = 'بندخل…';
    try {
      await api('/api/admin/login', 'POST', {
        username: form.username.value.trim(),
        password: form.password.value,
      });
      await loadState();
      showApp();
      toast('أهلاً ' + (S.admin.name || ''), 'ok');
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'دخول';
    }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/admin/logout', 'POST', {}); } catch { /* ignore */ }
    showLogin();
  });

  $('#refreshBtn').addEventListener('click', async () => {
    try {
      await loadState();
      render();
      toast('تم التحديث', 'ok');
    } catch (err) { toast(err.message, 'err'); }
  });

  $('#modalClose').addEventListener('click', closeModal);
  $('#modalOverlay').addEventListener('click', closeModal);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeModal();
  });
}

async function changePassword(form) {
  const fd = new FormData(form);
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    await api('/api/admin/password', 'POST', { current: fd.get('current'), next: fd.get('next') });
    form.reset();
    toast('تم تغيير كلمة المرور، سجّل دخول تاني', 'ok');
    setTimeout(showLogin, 1200);
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    submit.disabled = false;
  }
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\//.test(file.type)) return reject(new Error('اختار صورة صحيحة'));
    if (file.size > 8 * 1024 * 1024) return reject(new Error('الصورة أكبر من 8 ميجا'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(reader.result);
      img.onload = () => {
        const max = 1200;
        let { width, height } = img;
        if (width > max || height > max) {
          const scale = max / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

bindEvents();
boot();
