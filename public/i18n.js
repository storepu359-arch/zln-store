'use strict';

/*
 * Language layer for the buyer side.
 *
 * Arabic is the default. The choice is remembered per visitor in localStorage
 * and the document's lang/dir follow it. Content the owner types (product and
 * category names, hero copy) falls back to whichever language is filled, so a
 * half-translated store never shows a blank page.
 */

(function () {
  const STORAGE_KEY = 'zln_lang';
  const DICT = {
    'doc.suffix': { ar: 'تسوّق أونلاين', en: 'Shop online' },
    'doc.description': {
      ar: 'متجر رقمي سريع: منتجات وخدمات بأسعار واضحة، ودفع بتأكيد من الإدارة.',
      en: 'A fast online store: products and services with clear prices and payment confirmed by the store.',
    },
    'brand.tag': { ar: 'متجر رقمي', en: 'Online store' },
    'search.top': { ar: 'دوّر على منتج أو خدمة…', en: 'Search for a product or service…' },
    'search.topAria': { ar: 'بحث في المتجر', en: 'Search the store' },
    'search.inline': { ar: 'ابحث…', en: 'Search…' },
    'search.aria': { ar: 'بحث', en: 'Search' },
    'nav.track': { ar: 'تتبع طلبك', en: 'Track order' },
    'nav.account': { ar: 'حسابي', en: 'My account' },
    'nav.cartAria': { ar: 'عرض السلة', en: 'View cart' },
    'nav.home': { ar: 'الرئيسية', en: 'Home' },
    'nav.products': { ar: 'المنتجات', en: 'Products' },
    'nav.cart': { ar: 'السلة', en: 'Cart' },
    'nav.trackShort': { ar: 'تتبع', en: 'Track' },
    'lang.switch': { ar: 'English', en: 'عربي' },
    'lang.switchAria': { ar: 'تحويل اللغة للإنجليزية', en: 'Switch to Arabic' },

    'hero.point1': { ar: 'دفع بتحويل بنكي أو محفظة رقمية', en: 'Pay by bank transfer or digital wallet' },
    'hero.point2': { ar: 'تأكيد الدفع من الإدارة على طول', en: 'Payment confirmed by the store right away' },
    'hero.point3': { ar: 'دعم مباشر وسريع', en: 'Direct, fast support' },
    'hero.ctaDefault': { ar: 'تسوّق دلوقتي', en: 'Shop now' },

    'home.categories': { ar: 'الأقسام', en: 'Categories' },
    'home.categoriesSub': { ar: 'اختار القسم اللي يهمك', en: 'Pick the category you want' },
    'home.featured': { ar: 'الأكثر طلبًا', en: 'Most popular' },
    'home.featuredSub': { ar: 'منتجات مختارة بعناية', en: 'Hand-picked products' },
    'home.all': { ar: 'كل المنتجات', en: 'All products' },
    'sort.aria': { ar: 'ترتيب', en: 'Sort' },
    'sort.featured': { ar: 'الأكثر طلبًا', en: 'Most popular' },
    'sort.new': { ar: 'الأحدث', en: 'Newest' },
    'sort.priceAsc': { ar: 'الأرخص أولًا', en: 'Price: low to high' },
    'sort.priceDesc': { ar: 'الأغلى أولًا', en: 'Price: high to low' },
    'empty.title': { ar: 'مفيش نتائج', en: 'No results' },
    'empty.text': { ar: 'جرّب كلمة تانية أو اختار قسم مختلف.', en: 'Try another word or a different category.' },
    'trust1.title': { ar: 'تسليم سريع', en: 'Fast delivery' },
    'trust1.text': { ar: 'بنأكد الدفع ونبعتلك المنتج أو التفعيل في أسرع وقت.', en: 'We confirm the payment and send your item or activation right away.' },
    'trust2.title': { ar: 'دفع موثّق', en: 'Verified payment' },
    'trust2.text': { ar: 'كل طلب بيتراجع من الإدارة قبل التأكيد، ومفيش دفع من غير إثبات.', en: 'Every order is checked by the store before confirmation, and no payment goes through without proof.' },
    'trust3.title': { ar: 'دعم سريع', en: 'Quick support' },
    'trust3.text': { ar: 'أي سؤال قبل أو بعد الطلب، كلّمنا من روابط التواصل تحت وهنرد عليك.', en: 'Any question before or after your order? Use the contact links below and we will answer.' },

    'back.store': { ar: '→ رجوع للمتجر', en: '← Back to store' },
    'opt': { ar: '(اختياري)', en: '(optional)' },
    'cat.all': { ar: 'كل الأقسام', en: 'All categories' },
    'count.products': { ar: '{n} منتج', en: '{n} products' },
    'discount': { ar: 'خصم {n}%', en: '{n}% off' },
    'product.outBadge': { ar: 'خلص من المخزون', en: 'Out of stock' },
    'product.addAria': { ar: 'أضف للسلة', en: 'Add to cart' },
    'product.add': { ar: 'أضف للسلة', en: 'Add to cart' },
    'product.out': { ar: 'غير متوفر', en: 'Out of stock' },
    'product.outNow': { ar: 'غير متوفر حاليًا', en: 'Not available right now' },
    'product.low': { ar: 'آخر {n} قطع', en: 'Only {n} left' },
    'product.inStock': { ar: 'متوفر', en: 'In stock' },
    'product.descDefault': { ar: 'منتج رقمي بيتسلّم بعد تأكيد الدفع.', en: 'A digital product delivered after payment is confirmed.' },
    'product.qty': { ar: 'الكمية', en: 'Quantity' },
    'product.close': { ar: 'إغلاق', en: 'Close' },
    'product.details': { ar: 'تفاصيل المنتج', en: 'Product details' },
    'product.less': { ar: 'أقل', en: 'Fewer' },
    'product.more': { ar: 'أكتر', en: 'More' },
    'product.remove': { ar: 'احذف', en: 'Remove' },

    'cart.title': { ar: 'سلة الطلبات', en: 'Your cart' },
    'cart.empty': { ar: 'السلة فاضية', en: 'Your cart is empty' },
    'cart.emptySub': { ar: 'اختار منتج وابدأ التسوق', en: 'Pick a product to get started' },
    'cart.checkout': { ar: 'إتمام الطلب', en: 'Checkout' },
    'cart.clear': { ar: 'تفريغ السلة', en: 'Clear cart' },

    'field.name': { ar: 'الاسم', en: 'Name' },
    'field.namePh': { ar: 'اسمك الكامل', en: 'Your full name' },
    'field.nameShort': { ar: 'اسمك', en: 'Your name' },
    'field.phone': { ar: 'رقم الموبايل', en: 'Mobile number' },
    'field.phonePh': { ar: 'مثال: 971501234567', en: 'e.g. 971501234567' },
    'field.phoneOpt': { ar: 'رقم الموبايل', en: 'Mobile number' },
    'field.email': { ar: 'الإيميل', en: 'Email' },
    'field.telegram': { ar: 'اسم تليجرام', en: 'Telegram username' },
    'field.telegramPh': { ar: 'username', en: 'username' },
    'field.address': { ar: 'العنوان', en: 'Address' },
    'field.addressPh': { ar: 'الشارع والحي وأقرب علامة', en: 'Street, area and nearest landmark' },
    'field.note': { ar: 'ملاحظات', en: 'Notes' },
    'field.notePh': { ar: 'أي تفاصيل تحب تضيفها للطلب', en: 'Anything else we should know about the order' },
    'field.password': { ar: 'كلمة المرور', en: 'Password' },
    'field.passwordNew': { ar: 'كلمة المرور (8 حروف على الأقل)', en: 'Password (at least 8 characters)' },

    'checkout.title': { ar: 'إتمام الطلب', en: 'Checkout' },
    'checkout.sub': { ar: 'راجع اللي في سلتك. الطلب الأونلاين متوقف مؤقتًا في النسخة التجريبية.', en: 'Review what is in your cart. Online ordering is paused in this demo version.' },
    'demo.badge': { ar: 'نسخة تجريبية', en: 'Demo version' },
    'demo.cta': { ar: 'اطلب على واتساب', en: 'Order on WhatsApp' },
    'demo.waText': { ar: 'مرحبًا، عايز أطلب من', en: 'Hello, I would like to order from' },
    'checkout.submit': { ar: 'تأكيد الطلب', en: 'Place order' },
    'checkout.sending': { ar: 'بنرسل الطلب…', en: 'Sending…' },
    'pay.title': { ar: 'طريقة الدفع', en: 'Payment method' },
    'pay.sub': { ar: 'اختار الطريقة، حوّل المبلغ، وبعدها ارفع صورة التحويل.', en: 'Choose a method, transfer the amount, then upload the transfer screenshot.' },
    'pay.none': { ar: 'الدفع لسه مش متفعّل في المتجر. كلّمنا من روابط التواصل أو جرّب تاني بعد شوية.', en: 'Payment is not enabled in this store yet. Use the contact links or try again later.' },
    'pay.transferTo': { ar: 'حوّل المبلغ على:', en: 'Transfer the amount to:' },
    'pay.copy': { ar: 'نسخ', en: 'Copy' },
    'pay.amountDue': { ar: 'المبلغ المطلوب:', en: 'Amount due:' },
    'upload.title': { ar: 'إثبات الدفع', en: 'Payment proof' },
    'upload.sub': { ar: 'ارفع صورة من التحويل (سكرين شوت). PNG أو JPG، أقصى حجم 5 ميجا.', en: 'Upload a screenshot of the transfer. PNG or JPG, up to 5 MB.' },
    'upload.pick': { ar: 'اضغط لاختيار صورة التحويل', en: 'Tap to choose your transfer screenshot' },
    'upload.chosen': { ar: 'تم اختيار الصورة — اضغط للتغيير', en: 'Image selected — tap to change' },
    'upload.alt': { ar: 'معاينة إثبات الدفع', en: 'Payment proof preview' },
    'summary.title': { ar: 'ملخص الطلب', en: 'Order summary' },
    'summary.subtotal': { ar: 'الإجمالي الفرعي', en: 'Subtotal' },
    'summary.shipping': { ar: 'الشحن', en: 'Shipping' },
    'summary.total': { ar: 'الإجمالي', en: 'Total' },
    'summary.edit': { ar: 'تعديل السلة', en: 'Edit cart' },
    'summary.free': { ar: 'مجاني', en: 'Free' },

    'success.title': { ar: 'تم إرسال طلبك', en: 'Your order is in' },
    'success.sub': { ar: 'هنراجع إثبات الدفع ونأكد الطلب. تقدر تتابع حالته في أي وقت بالكود ده.', en: 'We will check your payment proof and confirm the order. You can follow its status any time with this code.' },
    'success.code': { ar: 'كود الطلب', en: 'Order code' },
    'success.track': { ar: 'تتبع الطلب', en: 'Track the order' },
    'success.back': { ar: 'رجوع للمتجر', en: 'Back to store' },

    'track.title': { ar: 'تتبع طلبك', en: 'Track your order' },
    'track.sub': { ar: 'اكتب كود الطلب ورقم الموبايل اللي طلبت بيه.', en: 'Enter your order code and the mobile number you ordered with.' },
    'track.code': { ar: 'كود الطلب', en: 'Order code' },
    'track.show': { ar: 'اعرض الطلب', en: 'Show order' },
    'order.paymentMethod': { ar: 'طريقة الدفع', en: 'Payment method' },
    'order.adminNote': { ar: 'ملاحظة من الإدارة:', en: 'Note from the store:' },
    'order.status': { ar: 'حالة الطلب', en: 'Order status' },
    'order.canceled': { ar: 'ملغي', en: 'Canceled' },
    'order.rejected': { ar: 'مرفوض', en: 'Rejected' },

    'account.title': { ar: 'حسابي', en: 'My account' },
    'account.sub': { ar: 'سجّل دخول عشان تشوف طلباتك وحالتها في أي وقت. الشراء من غير حساب لسه شغال عادي.', en: 'Sign in to see your orders and their status any time. You can still order without an account.' },
    'account.loginTab': { ar: 'تسجيل دخول', en: 'Sign in' },
    'account.registerTab': { ar: 'حساب جديد', en: 'Create account' },
    'account.login': { ar: 'دخول', en: 'Sign in' },
    'account.register': { ar: 'إنشاء الحساب', en: 'Create account' },
    'account.logout': { ar: 'خروج', en: 'Sign out' },
    'account.myOrders': { ar: 'طلباتي', en: 'My orders' },
    'account.noOrders': { ar: 'مفيش طلبات على الحساب ده لحد الآن.', en: 'No orders on this account yet.' },
    'account.details': { ar: 'تفاصيل وتتبع', en: 'Details & tracking' },

    'status.pending_payment': { ar: 'بانتظار تأكيد الدفع', en: 'Awaiting payment confirmation' },
    'status.confirmed': { ar: 'تم تأكيد الدفع', en: 'Payment confirmed' },
    'status.shipped': { ar: 'جاهز للتسليم', en: 'Ready' },
    'status.delivered': { ar: 'تم التسليم', en: 'Delivered' },
    'status.rejected': { ar: 'الطلب مرفوض', en: 'Order rejected' },
    'status.canceled': { ar: 'الطلب ملغي', en: 'Order canceled' },
    'step.pending_payment': { ar: 'تم الطلب', en: 'Order placed' },
    'step.confirmed': { ar: 'تم تأكيد الدفع', en: 'Payment confirmed' },
    'step.shipped': { ar: 'جاهز للتسليم', en: 'Ready' },
    'step.delivered': { ar: 'تم التسليم', en: 'Delivered' },

    'contact.telegram': { ar: 'تليجرام', en: 'Telegram' },
    'contact.whatsapp': { ar: 'واتساب', en: 'WhatsApp' },
    'contact.email': { ar: 'الإيميل', en: 'Email' },
    'contact.phone': { ar: 'الهاتف', en: 'Phone' },
    'contact.whatsappText': { ar: 'مرحبًا، عايز أستفسر عن منتج من', en: 'Hello, I would like to ask about a product from' },

    'footer.contact': { ar: 'تواصل معنا', en: 'Contact us' },
    'footer.links': { ar: 'روابط', en: 'Links' },
    'footer.home': { ar: 'الرئيسية', en: 'Home' },
    'footer.products': { ar: 'كل المنتجات', en: 'All products' },
    'footer.admin': { ar: 'لوحة التحكم', en: 'Admin panel' },
    'footer.rights': { ar: 'كل الحقوق محفوظة.', en: 'All rights reserved.' },
    'footer.payNote': { ar: 'الدفع بيتم بتحويل يدوي وتأكيد من الإدارة.', en: 'Payment is by manual transfer, confirmed by the store.' },
    'footer.credit': { ar: 'تصميم وتطوير: إسلام أحمد', en: 'Designed and built by Eslam Ahmed' },
    'footer.creditCta': { ar: 'عايز متجر زيه؟', en: 'Want a store like this?' },

    'toast.loadFail': { ar: 'تعذر تحميل المتجر: {msg}', en: 'Could not load the store: {msg}' },
    'toast.added': { ar: 'تمت إضافة «{name}» للسلة', en: 'Added “{name}” to your cart' },
    'toast.stockGone': { ar: 'الكمية المتاحة خلصت', en: 'Not enough stock left' },
    'toast.copied': { ar: 'تم النسخ', en: 'Copied' },
    'toast.copyManual': { ar: 'انسخ الرقم يدويًا', en: 'Copy the number manually' },
    'toast.cartCleared': { ar: 'تم تفريغ السلة', en: 'Cart cleared' },
    'toast.loginOk': { ar: 'تم تسجيل الدخول', en: 'Signed in' },
    'toast.logoutOk': { ar: 'تم تسجيل الخروج', en: 'Signed out' },

    'err.generic': { ar: 'حصل خطأ، جرّب تاني', en: 'Something went wrong, please try again' },
    'err.name': { ar: 'اكتب اسمك', en: 'Enter your name' },
    'err.phone': { ar: 'رقم الموبايل غير صحيح', en: 'That mobile number is not valid' },
    'err.payMethod': { ar: 'اختار طريقة الدفع', en: 'Choose a payment method' },
    'err.proof': { ar: 'ارفع صورة إثبات الدفع', en: 'Upload your payment proof' },
    'err.imageType': { ar: 'اختار صورة صحيحة', en: 'Choose a valid image' },
    'err.imageBig': { ar: 'الصورة أكبر من 8 ميجا', en: 'The image is larger than 8 MB' },
    'err.imageRead': { ar: 'تعذر قراءة الصورة', en: 'Could not read the image' },
    'checkout.stockWarn': { ar: 'المخزون اتغير: {list} — عدّل الكمية من السلة الأول.', en: 'Stock changed: {list} — adjust the quantity in your cart first.' },
    'checkout.available': { ar: 'متاح {n}', en: '{n} available' },
    'checkout.pickFirst': { ar: 'اختار طريقة الدفع الأول', en: 'Choose a payment method first' },
    'checkout.uploadProof': { ar: 'ارفع صورة إثبات الدفع الأول', en: 'Upload your payment proof first' },
    'checkout.pickMethod': { ar: 'اختار طريقة الدفع', en: 'Choose a payment method' },
    'checkout.trackHint': { ar: 'تابع طلبك في أي وقت من صفحة تتبع الطلب بالكود والرقم.', en: 'You can follow your order any time from the tracking page with your code and number.' },
    'cart.qty': { ar: 'الكمية', en: 'Quantity' },

    'op.title': { ar: 'تفاصيل الطلب', en: 'Order details' },
    'op.loading': { ar: 'جاري تحميل الطلب…', en: 'Loading your order…' },
    'op.notFound': { ar: 'الطلب مش موجود أو اللينك انتهى', en: 'This order was not found, or the link has expired' },
    'op.order': { ar: 'طلب {code}', en: 'Order {code}' },
    'op.customer': { ar: 'العميل', en: 'Customer' },
    'op.history': { ar: 'سجل الطلب', en: 'Order history' },
    'op.viewStore': { ar: 'زيارة المتجر', en: 'Visit the store' },
    'cart.remove': { ar: 'احذف', en: 'Remove' },
  };

  function readLang() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  }

  let lang = readLang();

  function dirFor(value) {
    return value === 'en' ? 'ltr' : 'rtl';
  }

  function t(key, vars) {
    const entry = DICT[key];
    let text = entry ? entry[lang] || entry.ar : key;
    if (vars) {
      Object.keys(vars).forEach((name) => {
        text = text.split('{' + name + '}').join(String(vars[name]));
      });
    }
    return text;
  }

  /** Pick the current language's value, falling back to the other one. */
  function pick(obj, base) {
    if (!obj) return '';
    const primary = lang === 'en' ? obj[base + 'En'] : obj[base];
    const secondary = lang === 'en' ? obj[base] : obj[base + 'En'];
    const value = String(primary == null ? '' : primary).trim();
    if (value) return value;
    return String(secondary == null ? '' : secondary).trim();
  }

  function applyStatic(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    scope.querySelectorAll('[data-i18n-ph]').forEach((el) => {
      el.setAttribute('placeholder', t(el.dataset.i18nPh));
    });
    scope.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      el.setAttribute('aria-label', t(el.dataset.i18nAria));
    });
    scope.querySelectorAll('[data-i18n-alt]').forEach((el) => {
      el.setAttribute('alt', t(el.dataset.i18nAlt));
    });
    const desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute('content', t('doc.description'));
  }

  function applyDocument() {
    document.documentElement.lang = lang;
    document.documentElement.dir = dirFor(lang);
    document.body.classList.toggle('lang-en', lang === 'en');
    const btn = document.getElementById('langBtn');
    if (btn) {
      btn.textContent = t('lang.switch');
      btn.setAttribute('aria-label', t('lang.switchAria'));
    }
  }

  function setLang(next) {
    lang = next === 'en' ? 'en' : 'ar';
    try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* private mode */ }
    applyDocument();
    applyStatic();
    if (typeof window.onLangChange === 'function') window.onLangChange(lang);
  }

  window.t = t;
  window.pickLang = pick;
  window.getLang = () => lang;
  window.setLang = setLang;
  window.applyStaticText = applyStatic;
  window.applyDocumentLang = applyDocument;

  // Before app.js runs: get the direction right so nothing flips after paint.
  document.documentElement.lang = lang;
  document.documentElement.dir = dirFor(lang);
})();
