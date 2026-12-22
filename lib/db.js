'use strict';

/**
 * Data layer: a single JSON file with atomic writes.
 * Small store, zero dependencies, easy to back up (copy data/store.json).
 *
 * Private files (payment proofs) live in data/proofs and are only ever served
 * through an authenticated admin route. Public catalog images live in uploads/.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const remote = require('./remote');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(ROOT, 'uploads');
const PROOF_DIR = path.join(DATA_DIR, 'proofs');
const DB_FILE = path.join(DATA_DIR, 'store.json');
const ASSET_DIR = path.join(ROOT, 'assets');

let state = null;
let writeQueue = Promise.resolve();

function uid(prefix) {
  return (prefix || '') + crypto.randomBytes(6).toString('hex');
}

function nowIso() {
  return new Date().toISOString();
}

function orderCode() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(5);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return 'ES-' + out;
}

/* ------------------------------------------------------------------ */
/* Seed artwork (SVG covers so the demo works with no external assets) */
/* ------------------------------------------------------------------ */

function coverSvg(icon, color, variant) {
  const rot = (variant || 1) * 23;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width="800" height="800">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0b0d13"/>
      <stop offset="1" stop-color="${color}" stop-opacity="0.22"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.72" cy="0.24" r="0.62">
      <stop offset="0" stop-color="${color}" stop-opacity="0.55"/>
      <stop offset="1" stop-color="${color}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="lines" width="34" height="34" patternUnits="userSpaceOnUse" patternTransform="rotate(${rot})">
      <line x1="0" y1="0" x2="0" y2="34" stroke="#ffffff" stroke-opacity="0.045" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="800" height="800" fill="url(#bg)"/>
  <rect width="800" height="800" fill="url(#lines)"/>
  <rect width="800" height="800" fill="url(#glow)"/>
  <circle cx="400" cy="400" r="212" fill="none" stroke="${color}" stroke-opacity="0.40" stroke-width="2"/>
  <circle cx="400" cy="400" r="286" fill="none" stroke="#ffffff" stroke-opacity="0.07" stroke-width="1"/>
  <circle cx="400" cy="400" r="152" fill="${color}" fill-opacity="0.12"/>
  <circle cx="646" cy="188" r="7" fill="${color}" fill-opacity="0.8"/>
  <circle cx="150" cy="640" r="5" fill="#ffffff" fill-opacity="0.35"/>
  <text x="400" y="410" font-size="168" text-anchor="middle" dominant-baseline="central" fill="#e9edff" fill-opacity="0.92">${icon}</text>
</svg>`;
}

function writeSeedImage(name, svg) {
  // Images live inside the state as data URLs so they survive restarts on a
  // host with an ephemeral disk (the state itself is stored remotely).
  return 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64');
}

function seedProofFile() {
  try {
    const source = path.join(ASSET_DIR, 'seed-proof.png');
    const target = path.join(PROOF_DIR, 'seed-proof.png');
    if (fs.existsSync(source) && !fs.existsSync(target)) {
      fs.copyFileSync(source, target);
    }
    return fs.existsSync(target) ? 'seed-proof.png' : '';
  } catch (err) {
    console.error('seed proof failed', err.message);
    return '';
  }
}

/* ------------------------------------------------------------------ */
/* Seed content                                                        */
/* ------------------------------------------------------------------ */

function seed() {
  const categories = [
    { id: 'c_designs', name: 'تصاميم وقوالب', slug: 'designs', icon: '🎨', color: '#7c5cff', sort: 1, active: true, image: '' },
    { id: 'c_services', name: 'خدمات رقمية', slug: 'services', icon: '⚡', color: '#22d3ee', sort: 2, active: true, image: '' },
    { id: 'c_courses', name: 'دورات تعليمية', slug: 'courses', icon: '🎓', color: '#34d399', sort: 3, active: true, image: '' },
    { id: 'c_tools', name: 'برامج وأدوات', slug: 'tools', icon: '🧩', color: '#f472b6', sort: 4, active: true, image: '' },
    { id: 'c_gifts', name: 'هدايا ومطبوعات', slug: 'gifts', icon: '🎁', color: '#fb923c', sort: 5, active: true, image: '' },
  ];
  categories.forEach((c) => {
    c.image = writeSeedImage('seed-cat-' + c.slug + '.svg', coverSvg(c.icon, c.color, c.sort));
  });

  const cat = (slug) => categories.find((c) => c.slug === slug);

  const productRows = [
    {
      name: 'قالب متجر إلكتروني جاهز',
      category: 'designs', price: 35, oldPrice: 0, stock: 100, featured: true, icon: '🛍️',
      description: 'قالب متجر كامل بالعربي RTL، متجاوب مع الموبايل، وسهل تعديل الألوان والمنتجات من غير كود.',
    },
    {
      name: 'هوية بصرية كاملة (لوجو + ألوان + خطوط)',
      category: 'designs', price: 79, oldPrice: 99, stock: 20, featured: false, icon: '🎨',
      description: 'هوية كاملة لعلامتك: 3 مقترحات لوجو، دليل ألوان وخطوط، وملفات جاهزة للطباعة والسوشيال.',
    },
    {
      name: 'باقة 10 تصاميم سوشيال ميديا',
      category: 'designs', price: 22, oldPrice: 0, stock: 60, featured: true, icon: '📱',
      description: '10 تصاميم احترافية لمنشوراتك، بمقاسات إنستجرام وفيسبوك، مع تعديل مجاني على كل تصميم.',
    },
    {
      name: 'تصميم لوجو احترافي (3 مقترحات)',
      category: 'services', price: 45, oldPrice: 0, stock: 30, featured: false, icon: '✒️',
      description: 'لوجو خاص بمشروعك مع 3 مقترحات، تعديلات لحد ما توصل للشكل اللي يعجبك، وملفات PNG وSVG.',
    },
    {
      name: 'مونتاج فيديو ريلز 30 ثانية',
      category: 'services', price: 29, oldPrice: 35, stock: 50, featured: false, icon: '🎬',
      description: 'مونتاج ريلز احترافي 30 ثانية مع مؤثرات وموسيقى، التسليم خلال 48 ساعة من استلام المواد.',
    },
    {
      name: 'إعداد صفحة أعمال على فيسبوك',
      category: 'services', price: 35, oldPrice: 0, stock: 25, featured: false, icon: '📣',
      description: 'ضبط كامل لصفحة عملك: صورة غلاف، أزرار تواصل، وصف احترافي، وأول 3 منشورات جاهزة.',
    },
    {
      name: 'دورة مونتاج للمبتدئين (6 ساعات)',
      category: 'courses', price: 24, oldPrice: 39, stock: 999, featured: true, icon: '🎓',
      description: 'دورة كاملة من الصفر: قص، ألوان، صوت، وتصدير بجودة عالية. فيديوهات مسجلة + ملفات التطبيق.',
    },
    {
      name: 'دورة تصميم جرافيك من الصفر',
      category: 'courses', price: 39, oldPrice: 0, stock: 999, featured: false, icon: '🖌️',
      description: 'أساسيات التصميم، الألوان، الخطوط، وبناء بورتفوليو. مناسبة للي عايز يبدأ شغل تصميم.',
    },
    {
      name: 'حزمة قوالب إدارة مشاريع',
      category: 'tools', price: 15, oldPrice: 0, stock: 200, featured: false, icon: '🗂️',
      description: 'قوالب جاهزة للمهام والعملاء والتقارير، تفتحها على أي أداة إدارة مشاريع أو على Excel.',
    },
    {
      name: 'قالب عرض تقديمي احترافي',
      category: 'tools', price: 12, oldPrice: 0, stock: 200, featured: false, icon: '📊',
      description: 'قالب عرض تقديمي عربي بشرائح منظمة وألوان هادئة، تعدّل النص وتستخدمه على طول.',
    },
    {
      name: 'أداة فوترة عربية — ترخيص سنة',
      category: 'tools', price: 22, oldPrice: 29, stock: 80, featured: false, icon: '🧾',
      description: 'برنامج فوترة بسيط بالعربي: فواتير، عملاء، وطباعة PDF. ترخيص سنة لجهاز واحد.',
    },
    {
      name: 'تيشيرت مطبوع بتصميمك',
      category: 'gifts', price: 18, oldPrice: 0, stock: 40, featured: true, icon: '👕',
      description: 'تيشيرت قطن بتصميمك أو تصميمنا، مقاسات من S لـ XXL، والطباعة بتستمر مع الغسيل.',
    },
    {
      name: 'مج بطباعة بهوية علامتك',
      category: 'gifts', price: 12, oldPrice: 0, stock: 60, featured: false, icon: '☕',
      description: 'مج سيراميك بطباعة اللوجو أو العبارة اللي تحبها، مناسب كهدية للعملاء والفريق.',
    },
    {
      name: 'دفتر ملاحظات بهوية علامتك',
      category: 'gifts', price: 9, oldPrice: 0, stock: 90, featured: false, icon: '📓',
      description: 'دفتر بغلاف مطبوع بهوية علامتك، ورق مسطر، ومقاس مناسب للشنطة.',
    },
  ];

  const products = productRows.map((row, i) => {
    const category = cat(row.category);
    const id = 'p_' + String(i + 1).padStart(2, '0') + crypto.randomBytes(3).toString('hex');
    const image = writeSeedImage('seed-p-' + (i + 1) + '.svg', coverSvg(row.icon, category.color, i + 2));
    return {
      id,
      name: row.name,
      categoryId: category.id,
      description: row.description,
      price: row.price,
      oldPrice: row.oldPrice || 0,
      stock: row.stock,
      image,
      featured: !!row.featured,
      active: true,
      sort: i + 1,
      createdAt: nowIso(),
    };
  });

  // Payment destinations are NOT configured out of the box: every method ships
  // disabled with an empty account, and the server refuses to enable one until
  // the owner fills in the real destination.
  const paymentMethods = [
    {
      id: 'pm_bank', name: 'تحويل بنكي', icon: '🏦', active: false, sort: 1, requiresProof: true,
      account: '',
      instructions: 'حوّل المبلغ على الحساب البنكي، وبعدها ارفع صورة التحويل هنا.',
    },
    {
      id: 'pm_wise', name: 'Wise', icon: '🌍', active: false, sort: 2, requiresProof: true,
      account: '',
      instructions: 'حوّل المبلغ على حساب Wise، وبعدها ارفع صورة التحويل.',
    },
    {
      id: 'pm_usdt', name: 'USDT (TRC20)', icon: '🪙', active: false, sort: 3, requiresProof: true,
      account: '',
      instructions: 'حوّل المبلغ على محفظة USDT، وبعدها ارفع صورة التحويل.',
    },
    {
      id: 'pm_wallet', name: 'محفظة إلكترونية', icon: '💳', active: false, sort: 4, requiresProof: true,
      account: '',
      instructions: 'حوّل المبلغ على المحفظة الإلكترونية، وبعدها ارفع صورة التحويل.',
    },
  ];

  const proof = seedProofFile();

  const orderA = products[0];
  const orderB = products[2];
  const orderC = products[4];

  const orders = [
    {
      id: uid('o_'),
      code: orderCode(),
      customerName: 'محمود عبد الرحمن',
      phone: '01012345678',
      email: '',
      address: 'الإسكندرية — العامرية',
      note: 'لو ينفع يتبعت على واتساب بعد التفعيل.',
      items: [
        { productId: orderA.id, name: orderA.name, price: orderA.price, qty: 1, image: orderA.image },
        { productId: orderB.id, name: orderB.name, price: orderB.price, qty: 1, image: orderB.image },
      ],
      subtotal: orderA.price + orderB.price,
      shipping: 0,
      total: orderA.price + orderB.price,
      paymentMethodId: 'pm_bank',
      paymentMethodName: 'تحويل بنكي',
      proof,
      status: 'pending_payment',
      adminNote: '',
      history: [
        { at: new Date(Date.now() - 3 * 3600e3).toISOString(), status: 'pending_payment', by: 'العميل', note: 'تم إنشاء الطلب ورفع إثبات الدفع' },
      ],
      createdAt: new Date(Date.now() - 3 * 3600e3).toISOString(),
      updatedAt: new Date(Date.now() - 3 * 3600e3).toISOString(),
    },
    {
      id: uid('o_'),
      code: orderCode(),
      customerName: 'سارة مصطفى',
      phone: '01198765432',
      email: 'sara@example.com',
      address: 'القاهرة — مدينة نصر',
      note: '',
      items: [{ productId: orderC.id, name: orderC.name, price: orderC.price, qty: 2, image: orderC.image }],
      subtotal: orderC.price * 2,
      shipping: 0,
      total: orderC.price * 2,
      paymentMethodId: 'pm_wise',
      paymentMethodName: 'Wise',
      proof,
      status: 'delivered',
      adminNote: 'تم إرسال الملفات على واتساب.',
      history: [
        { at: new Date(Date.now() - 30 * 3600e3).toISOString(), status: 'pending_payment', by: 'العميل', note: 'تم إنشاء الطلب ورفع إثبات الدفع' },
        { at: new Date(Date.now() - 28 * 3600e3).toISOString(), status: 'confirmed', by: 'الإدارة', note: 'تم تأكيد الدفع' },
        { at: new Date(Date.now() - 26 * 3600e3).toISOString(), status: 'delivered', by: 'الإدارة', note: 'تم التسليم على واتساب' },
      ],
      createdAt: new Date(Date.now() - 30 * 3600e3).toISOString(),
      updatedAt: new Date(Date.now() - 26 * 3600e3).toISOString(),
    },
  ];

  return {
    settings: {
      siteName: 'Z-LN Store',
      tagline: 'متجر سريع وواضح',
      currency: '$',
      currencyPosition: 'before',
      announcement: 'دفع يدوي وتأكيد من الإدارة • دعم سريع • تسليم سريع لكل الطلبات',
      heroBadge: 'تسليم بعد تأكيد الدفع',
      heroTitle: 'كل اللي محتاجه، في متجر واحد',
      heroSub: 'منتجات وخدمات مختارة بعناية، بأسعار واضحة، وتسليم على طول بعد تأكيد الدفع.',
      heroCta: 'تسوّق دلوقتي',
      whatsapp: '',
    countryCode: '',
    telegram: '',
    telegramChatId: '',
    telegramChatLabel: '',
    telegramLinkedAt: '',
      phone: '',
      email: '',
      address: '',
      workHours: '',
      social: { facebook: '', instagram: '', telegram: '', tiktok: '' },
      shippingFee: 0,
      freeShippingOver: 0,
      orderNote: 'بعد ما تبعت الطلب، هيراجع الإدارة إثبات الدفع ويأكد الطلب.',
      showAdminLink: false,
    },
    categories,
    products,
    paymentMethods,
    orders,
    admins: [],
    customers: [],
  };
}

/* ------------------------------------------------------------------ */
/* Load / save                                                         */
/* ------------------------------------------------------------------ */

function ensureDirs() {
  for (const dir of [DATA_DIR, UPLOAD_DIR, PROOF_DIR]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

function seedSettingsDefaults() {
  return {
    siteName: 'متجري',
    tagline: '',
    currency: '$',
    currencyPosition: 'before',
    announcement: '',
    heroBadge: '',
    heroTitle: '',
    heroSub: '',
    heroCta: 'تسوّق دلوقتي',
    whatsapp: '',
    countryCode: '',
    telegram: '',
    telegramChatId: '',
    telegramChatLabel: '',
    telegramLinkedAt: '',
    telegramLastAlertAt: '',
    telegramLastAlertCode: '',
    telegramLastAlertMessageId: '',
    emailLastAt: '',
    emailLastTo: '',
    emailLastCode: '',
    emailLastError: '',
    phone: '',
    email: '',
    address: '',
    workHours: '',
    shippingFee: 0,
    freeShippingOver: 0,
    orderNote: '',
    showAdminLink: true,
  };
}

function hydrate(parsed) {
  const next = parsed || {};
  next.settings = Object.assign(seedSettingsDefaults(), next.settings || {});
  next.settings.social = Object.assign({ facebook: '', instagram: '', telegram: '', tiktok: '' }, next.settings.social || {});
  next.categories = next.categories || [];
  next.products = next.products || [];
  next.paymentMethods = next.paymentMethods || [];
  next.orders = next.orders || [];
  next.admins = next.admins || [];
  next.customers = next.customers || [];
  return next;
}

/**
 * Load state once at boot: hosted store first (so data survives restarts on a
 * host with an ephemeral disk), then the local file, then fresh seed content.
 */
async function init() {
  ensureDirs();
  if (remote.enabled) {
    try {
      const raw = await remote.getRemote();
      if (raw) {
        state = hydrate(JSON.parse(raw));
        console.log('  state: loaded from the hosted store');
        return state;
      }
    } catch (err) {
      console.error('  state: hosted store unreachable, falling back to local file:', err.message);
    }
  }
  if (fs.existsSync(DB_FILE)) {
    state = hydrate(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
    if (remote.enabled) save();
    return state;
  }
  state = seed();
  save();
  return state;
}

function getState() {
  if (state) return state;
  ensureDirs();
  if (fs.existsSync(DB_FILE)) {
    state = hydrate(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
    return state;
  }
  state = seed();
  save();
  return state;
}

function save() {
  ensureDirs();
  const payload = JSON.stringify(state, null, 2);
  const compact = JSON.stringify(state);
  writeQueue = writeQueue
    .then(() => fs.promises.writeFile(DB_FILE + '.tmp', payload, 'utf8'))
    .then(() => fs.promises.rename(DB_FILE + '.tmp', DB_FILE))
    .then(() => (remote.enabled ? remote.setRemote(compact) : null))
    .catch((err) => console.error('save failed:', err.message));
  return writeQueue;
}

module.exports = {
  ROOT,
  DATA_DIR,
  UPLOAD_DIR,
  PROOF_DIR,
  DB_FILE,
  getState,
  init,
  save,
  uid,
  orderCode,
  nowIso,
};
