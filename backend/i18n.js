'use strict';
/* =========================================================
   i18n.js — نصوص المتجر بالعربي والإنجليزي
   العربي هو الافتراضي. الإنجليزي بيتفعّل من ?lang=en
   أو من كوكي rl_lang، والاختيار بيتحفظ.
   ========================================================= */

const LANGS = ['ar', 'en'];

const DICT = {
  ar: {
    dir: 'rtl',
    htmlLang: 'ar',
    ogLocale: 'ar_EG',
    currency: 'ج.م',
    langSwitchLabel: 'EN',
    langSwitchAria: 'التبديل للإنجليزي',
    langSwitchTitle: 'English',

    'cart.aria': 'السلة',
    'cart.title': 'السلة',
    'cart.total': 'الإجمالي',
    'cart.freeShipping': 'الشحن مجاني',
    'cart.checkout': 'كمّل الطلب',
    'cart.empty': 'السلة فاضية<br>اختار منتج وابدأ الطلب',
    'cart.remove': 'حذف',
    'cart.minus': 'تقليل',
    'cart.plus': 'زيادة',
    'cart.meta': '{color} · مقاس {size}',
    'cart.close': 'إغلاق',
    'cart.unpricedLine': 'الكمية {qty} مش من كميات العروض الحالية — عدّل الكمية أو احذف السطر',
    'cart.totalIncomplete': 'الإجمالي غير مكتمل',

    'home.products': 'المنتجات',
    'home.countOne': '{n} منتج',
    'home.countMany': '{n} منتجات',
    'home.view': 'شوف المنتج',
    'home.search': 'دوّر على منتج',
    'home.sort': 'ترتيب بالسعر',
    'home.sortAsc': 'الأرخص أولاً',
    'home.sortDesc': 'الأغلى أولاً',
    'home.noResults': 'مفيش منتجات بالاسم ده',
    'home.fav': 'أضف للمفضلة',
    'home.unfav': 'شيل من المفضلة',
    'product.back': 'رجوع',
    'product.chooseSize': 'اختار المقاس',

    'product.qty': 'اختار الكمية',
    'product.qtyHint': 'كل ما تزيد، السعر يقل',
    'product.qty1': 'قطعة واحدة',
    'product.qty2': 'قطعتين',
    'product.qtyN': '{n} قطع',
    'product.stockAvailable': 'المتاح من المقاس ده: {n} قطعة',
    'product.stockOut': 'المقاس ده خلص من المخزون',
    'product.stockPick': 'اختار اللون والمقاس عشان تشوف المتاح',
    'product.qtyTotal': 'الإجمالي',
    'product.multiTitle': 'اختار الألوان والمقاسات',
    'product.multiHint': 'تقدر تختار أكتر من لون ومقاس في نفس الطلب',
    'product.offerRule': 'عرض الكمية بينطبق على نفس اللون والمقاس، وكل تركيبة بتتسعر بعرضها',
    'product.cellAvailable': 'المتاح: {n} قطعة',
    'product.cellOut': 'خلص من المخزون',
    'product.cellUncounted': 'المخزون غير متاح للعرض',
    'product.cellMissing': 'التركيبة دي مش موجودة',
    'product.cellInactive': 'التركيبة دي غير متاحة',
    'product.selectedPieces': 'المختار: {n} قطعة',
    'product.addAll': 'أضف الكل للسلة ({n})',
    'toast.pickCombo': 'اختار لون ومقاس وكمية الأول',
    'toast.comboStockMax': 'المتاح من {color} مقاس {size} {n} قطعة بس',
    'order.errTooMany': 'الطلب فيه تركيبات كتير — الحد الأقصى 20 تركيبة مختلفة. قلّل الاختيارات وجرب تاني.',
    'order.errStockCombo': 'المخزون اتغيّر وانت بتطلب: {color} مقاس {size} ما بقاش متاح بالكمية دي. راجع التركيبة دي وجرب تاني — طلبك ما اتسجلش.',
    'order.errMissingCombo': 'التركيبة دي مش موجودة: {color} مقاس {size} مش متاحة للمنتج ده. اختار لون أو مقاس تاني وجرب تاني — طلبك ما اتسجلش.',
    'order.errUnpricedCombo': 'الكمية دي مش مسعّرة: {color} مقاس {size} كميتها مش من كميات العروض. عدّل كمية التركيبة دي وجرب تاني — طلبك ما اتسجلش.',
    'order.errUnpricedCartLine': 'الكمية دي مش متاحة: {color} مقاس {size} كمية {qty} مش من كميات العروض الحالية. عدّل الكمية أو احذف السطر من السلة وجرب تاني — طلبك ما اتبعتش.',
    'order.pendingExcluded': 'تنبيه: اختيار {color} مقاس {size} مش هيتضاف للطلب ده ({reason}). سلتك زي ما هي، والاختيار لسه موجود فوق عشان تعدّله.',
    'order.reasonStock': 'الكمية بعد الدمج أكبر من المتاح',
    'order.reasonUnpriced': 'الكمية بعد الدمج مش من كميات العروض المسعّرة',
    'order.reasonMissing': 'التركيبة مش موجودة في بيانات المنتج',
    'product.save': 'توفير {amount}',
    'product.basePrice': 'السعر الأساسي',
    'product.bulkAsk': 'عايز كمية أكبر من كده؟',
    'product.bulkLink': 'كلمنا على واتساب',
    'product.color': 'اللون',
    'product.pickColor': 'اختار اللون',
    'product.size': 'المقاس',
    'product.sizeChart': 'جدول المقاسات',
    'product.sizeUnsure': 'مش متأكد من المقاس؟',
    'product.sizeUnsureChart': 'شوف جدول المقاسات فوق.',
    'product.sizeUnsureWa': 'كلمنا على واتساب وهنساعدك.',
    'product.add': 'أضف للسلة',
    'product.copy': 'انسخ لينك المنتج',
    'product.related': 'منتجات تانية',
    'product.all': 'كل المنتجات',
    'product.shipPill': 'شحن مجاني',
    'product.imageAlt': '{title} - صورة {n}',
    'product.prev': 'الصورة السابقة',
    'product.next': 'الصورة التالية',
    'product.waAsk': 'مرحبا، عايز أستفسر عن {title}',
    'product.waAskStore': 'مرحبا، عايز أستفسر عن منتجات {store}',
    'product.waBulk': 'مرحبا، عايز أطلب كمية كبيرة من {title}',

    'sp.title': 'المقاسات والأسعار',
    'sp.hint': 'نفس المقاسات والأسعار لكل المنتجات',
    'sp.sub': 'اعرف مقاسك من الطول والوزن، وشوف سعر الكمية قبل ما تطلب.',
    'sp.bestBadge': 'الأكثر طلباً',
    'sp.chartBadge': 'الطول والوزن',
    'sp.prices': 'أسعار الكمية',
    'sp.chart': 'جدول المقاسات',
    'sp.qtyCol': 'الكمية',
    'sp.priceCol': 'السعر',
    'sp.saveCol': 'توفير',
    'sp.one': 'قطعة واحدة',
    'sp.two': 'قطعتين',
    'sp.many': '{n} قطع',
    'sp.save': 'توفير {amount}',
    'sp.freeShip': 'شحن مجاني لكل المحافظات · الدفع عند الاستلام بعد المعاينة',
    'sp.none': '—',

    'size.header': 'المقاس',
    'size.noteLabel': 'ملحوظة',
    'wa.title': 'واتساب للاستفسارات والشكاوى',
    'size.height': 'الطول (سم)',
    'size.weight': 'الوزن (كجم)',

    'order.title': 'اطلب الآن',
    'order.noAccount': 'من غير حساب',
    'order.intro': 'املا بياناتك وهنوصّل طلبك للمخزن على طول، وهنتصل بيك نأكد قبل الشحن.',
    'order.name': 'الاسم',
    'order.namePh': 'اسمك بالكامل',
    'order.phone': 'رقم الموبايل',
    'order.phonePh': '01xxxxxxxxx',
    'order.gov': 'المحافظة',
    'order.govPh': 'اختار المحافظة',
    'order.address': 'العنوان بالتفصيل',
    'order.addressPh': 'المدينة - الشارع - رقم العمارة - علامة مميزة',
    'order.notes': 'ملاحظات (اختياري)',
    'order.notesPh': 'أي حاجة تحب تقولها',
    'order.submit': 'أكد الطلب',
    'order.sending': 'بيتبعت...',
    'order.cod': 'الدفع عند الاستلام بعد معاينة المنتج.',
    'order.inquiry': 'عندك سؤال قبل ما تطلب؟',
    'order.inquiryLink': 'كلمنا على واتساب',
    'order.inquiryMsg': 'مرحبا، عندي سؤال عن الطلب من {store}',
    'order.successTitle': 'طلبك وصل',
    'order.successBody': 'رقم الطلب: {id}\nهنكلمك على الرقم اللي كتبته لتأكيد الطلب. الشحن مجاني، والدفع عند الاستلام بعد المعاينة.',
    'order.successAgain': 'اطلب حاجة تانية',
    'order.notConfigured': 'استقبال الطلبات أونلاين مش متظبط دلوقتي.',
    'order.failed': 'معرفناش نتأكد إن الطلب وصل. جرب تبعت تاني، ولو المشكلة فضلت كلمنا على واتساب.',
    'order.cooldown': 'استنى شوية قبل ما تبعت طلب تاني.',
    'order.errInvalid': 'في بيانات ناقصة أو مش صح. راجع البيانات وجرب تاني.',
    'order.errRate': 'وصلتنا طلبات كتير من الرقم ده. كلمنا على واتساب.',
    'order.errBusy': 'السيرفر مشغول دلوقتي. جرب تاني بعد لحظة أو كلمنا على واتساب.',
    'order.errStock': 'المخزون اتغيّر وانت بتطلب، والكمية المطلوبة ما بقتش متاحة. راجع الكمية أو المقاس وجرب تاني — طلبك ما اتسجلش.',

    'footer.wa': 'واتساب للاستفسارات والشكاوى: {phone}',
    'footer.delivery': 'مدة التوصيل: {value}',
    'footer.exchange': 'الاستبدال: {value}',

    'nf.title': 'المنتج ده مش موجود',
    'nf.sub': 'يمكن الرابط قديم أو المنتج اتشال من المتجر.',
    'nf.cta': 'شوف كل المنتجات',
    'err.title': 'في مشكلة مؤقتة',
    'err.sub': 'جرّب تحديث الصفحة بعد شوية، أو كلمنا على واتساب.',
    'err.wa': 'واتساب',

    'noscript': 'المتجر محتاج JavaScript شغال في المتصفح.',

    'toast.pickColor': 'اختار اللون الأول',
    'toast.pickSize': 'اختار المقاس الأول',
    'toast.maxQty': 'أقصى كمية {n} قطع - كلمنا على واتساب لو عايز أكتر',
    'toast.maxQtyShort': 'أقصى كمية {n} قطع',
    'toast.qtyNA': 'الكمية دي مش متاحة',
    'toast.stockMax': 'المتاح من المقاس ده {n} قطعة بس',
    'toast.added': 'تمت الإضافة للسلة',
    'toast.cartEmpty': 'السلة فاضية',
    'toast.goingWa': 'هنكمل الطلب على واتساب',
    'toast.copied': 'تم نسخ لينك المنتج',
    'toast.link': 'اللينك: {url}',

    'valid.name': 'اكتب اسمك',
    'valid.phone': 'رقم الموبايل مش صح (مثال: 01012345678)',
    'valid.gov': 'اختار المحافظة',
    'valid.address': 'اكتب العنوان بالتفصيل',
    'valid.pickProduct': 'اختار اللون والمقاس',
    'valid.emptyCart': 'السلة فاضية - اختار منتج الأول',

    'summary.line': '• {title} - {color} - مقاس {size} - عدد {qty} = {price}',
    'summary.total': 'الإجمالي: {total} + شحن مجاني',

    'msg.title': 'طلب جديد - {store}',
    'msg.name': 'الاسم: {value}',
    'msg.phone': 'الموبايل: {value}',
    'msg.gov': 'المحافظة: {value}',
    'msg.address': 'العنوان: {value}',
    'msg.items': 'الطلب:',
    'msg.item': '• {title} - {color} - مقاس {size} - عدد {qty} - {price}',
    'msg.total': 'الإجمالي: {total}',
    'msg.shipping': 'الشحن: مجاني',
    'msg.notes': 'ملاحظات: {value}'
  },

  en: {
    dir: 'ltr',
    htmlLang: 'en',
    ogLocale: 'en_US',
    currency: 'EGP',
    langSwitchLabel: 'ع',
    langSwitchAria: 'Switch to Arabic',
    langSwitchTitle: 'العربية',

    'cart.aria': 'Cart',
    'cart.title': 'Your cart',
    'cart.total': 'Total',
    'cart.freeShipping': 'Free shipping',
    'cart.checkout': 'Continue to order',
    'cart.empty': 'Your cart is empty<br>Pick a product to start',
    'cart.remove': 'Remove',
    'cart.minus': 'Decrease',
    'cart.plus': 'Increase',
    'cart.meta': '{color} · Size {size}',
    'cart.close': 'Close',
    'cart.unpricedLine': 'Quantity {qty} is not one of the current offer quantities — adjust the quantity or remove the line',
    'cart.totalIncomplete': 'Total incomplete',

    'home.products': 'Products',
    'home.countOne': '{n} product',
    'home.countMany': '{n} products',
    'home.view': 'View product',
    'home.search': 'Search products',
    'home.sort': 'Sort by price',
    'home.sortAsc': 'Lowest price first',
    'home.sortDesc': 'Highest price first',
    'home.noResults': 'No products match that name',
    'home.fav': 'Add to favourites',
    'home.unfav': 'Remove from favourites',
    'product.back': 'Back',
    'product.chooseSize': 'Choose size',

    'product.qty': 'Choose quantity',
    'product.qtyHint': 'More pieces, lower price',
    'product.qty1': '1 piece',
    'product.qty2': '2 pieces',
    'product.qtyN': '{n} pieces',
    'product.stockAvailable': 'Available in this size: {n}',
    'product.stockOut': 'This size is out of stock',
    'product.stockPick': 'Pick a color and size to see availability',
    'product.qtyTotal': 'Total',
    'product.multiTitle': 'Choose colors and sizes',
    'product.multiHint': 'You can pick more than one color and size in the same order',
    'product.offerRule': 'Quantity offers apply per same color and size; each combination is priced by its own offer',
    'product.cellAvailable': 'Available: {n}',
    'product.cellOut': 'Out of stock',
    'product.cellUncounted': 'Stock count unavailable',
    'product.cellMissing': 'This combination does not exist',
    'product.cellInactive': 'This combination is unavailable',
    'product.selectedPieces': 'Selected: {n} pieces',
    'product.addAll': 'Add all to cart ({n})',
    'toast.pickCombo': 'Pick a color, size and quantity first',
    'toast.comboStockMax': 'Only {n} available in {color} size {size}',
    'order.errTooMany': 'Too many combinations — maximum 20 different combinations per order. Reduce your selection and try again.',
    'order.errStockCombo': 'Stock changed while you were ordering: {color} size {size} is no longer available in that quantity. Adjust that combination and try again — your order was not placed.',
    'order.errMissingCombo': 'That combination does not exist: {color} size {size} is not available for this product. Pick another color or size and try again — your order was not placed.',
    'order.errUnpricedCombo': 'That quantity is not priced: {color} size {size} quantity is not one of the offer quantities. Adjust that combination quantity and try again — your order was not placed.',
    'order.errUnpricedCartLine': 'That quantity is unavailable: {color} size {size} quantity {qty} is not one of the current offer quantities. Adjust the quantity or remove the line from your cart and try again — your order was not sent.',
    'order.pendingExcluded': 'Note: your {color} size {size} selection will not be added to this order ({reason}). Your cart is unchanged, and the selection is still above so you can adjust it.',
    'order.reasonStock': 'merged quantity exceeds available stock',
    'order.reasonUnpriced': 'merged quantity is not a priced offer quantity',
    'order.reasonMissing': 'combination is not in the product data',
    'product.save': 'Save {amount}',
    'product.basePrice': 'Base price',
    'product.bulkAsk': 'Need more than that?',
    'product.bulkLink': 'Message us on WhatsApp',
    'product.color': 'Color',
    'product.pickColor': 'Choose a color',
    'product.size': 'Size',
    'product.sizeChart': 'Size chart',
    'product.sizeUnsure': 'Not sure about your size?',
    'product.sizeUnsureChart': 'Check the size chart above.',
    'product.sizeUnsureWa': "Message us on WhatsApp and we'll help.",
    'product.add': 'Add to cart',
    'product.copy': 'Copy product link',
    'product.related': 'More products',
    'product.all': 'All products',
    'product.shipPill': 'Free shipping',
    'product.imageAlt': '{title} - image {n}',
    'product.prev': 'Previous image',
    'product.next': 'Next image',
    'product.waAsk': "Hi, I'd like to ask about {title}",
    'product.waAskStore': "Hi, I'd like to ask about {store} products",
    'product.waBulk': "Hi, I'd like to order a large quantity of {title}",

    'sp.title': 'Sizes and prices',
    'sp.hint': 'Same sizes and prices on every product',
    'sp.sub': 'Find your size by height and weight, and see the quantity price before you order.',
    'sp.bestBadge': 'Most ordered',
    'sp.chartBadge': 'Height & weight',
    'sp.prices': 'Quantity prices',
    'sp.chart': 'Size chart',
    'sp.qtyCol': 'Quantity',
    'sp.priceCol': 'Price',
    'sp.saveCol': 'You save',
    'sp.one': 'One piece',
    'sp.two': 'Two pieces',
    'sp.many': '{n} pieces',
    'sp.save': 'Save {amount}',
    'sp.freeShip': 'Free shipping to all governorates · Cash on delivery after inspection',
    'sp.none': '—',

    'size.header': 'Size',
    'size.noteLabel': 'Note',
    'wa.title': 'WhatsApp for inquiries & complaints',
    'size.height': 'Height (cm)',
    'size.weight': 'Weight (kg)',

    'order.title': 'Order now',
    'order.noAccount': 'No account needed',
    'order.intro': "Fill in your details and we'll pass your order to the store. We'll call you to confirm before shipping.",
    'order.name': 'Name',
    'order.namePh': 'Your full name',
    'order.phone': 'Mobile number',
    'order.phonePh': '01xxxxxxxxx',
    'order.gov': 'Governorate',
    'order.govPh': 'Choose your governorate',
    'order.address': 'Full address',
    'order.addressPh': 'City - street - building no. - landmark',
    'order.notes': 'Notes (optional)',
    'order.notesPh': 'Anything you would like to add',
    'order.submit': 'Place order',
    'order.sending': 'Sending...',
    'order.cod': 'Cash on delivery after you inspect the product.',
    'order.inquiry': 'A question before you order?',
    'order.inquiryLink': 'Message us on WhatsApp',
    'order.inquiryMsg': 'Hello, I have a question about my {store} order',
    'order.successTitle': 'Order received',
    'order.successBody': 'Order number: {id}\nWe will call you on the number you gave us to confirm. Free shipping, cash on delivery after inspection.',
    'order.successAgain': 'Order something else',
    'order.notConfigured': 'Online ordering is not set up right now.',
    'order.failed': "We couldn't confirm your order went through. Try again, and if it keeps failing message us on WhatsApp.",
    'order.cooldown': 'Please wait a moment before sending another order.',
    'order.errInvalid': 'Some details are missing or invalid. Check them and try again.',
    'order.errRate': 'Too many orders from this number. Please message us on WhatsApp.',
    'order.errBusy': 'The server is busy. Try again in a moment or message us on WhatsApp.',
    'order.errStock': 'Stock changed while you were ordering and that quantity is no longer available. Adjust the quantity or size and try again — your order was not placed.',

    'footer.wa': 'WhatsApp for inquiries & complaints: {phone}',
    'footer.delivery': 'Delivery time: {value}',
    'footer.exchange': 'Exchange: {value}',

    'nf.title': "This product isn't available",
    'nf.sub': 'The link may be old, or the product was removed from the store.',
    'nf.cta': 'See all products',
    'err.title': 'Temporary problem',
    'err.sub': 'Try refreshing in a moment, or message us on WhatsApp.',
    'err.wa': 'WhatsApp',

    'noscript': 'This store needs JavaScript enabled in your browser.',

    'toast.pickColor': 'Pick a color first',
    'toast.pickSize': 'Pick a size first',
    'toast.maxQty': 'Max {n} pieces - message us on WhatsApp for more',
    'toast.maxQtyShort': 'Max {n} pieces',
    'toast.qtyNA': "That quantity isn't available",
    'toast.stockMax': 'Only {n} available in this size',
    'toast.added': 'Added to cart',
    'toast.cartEmpty': 'Your cart is empty',
    'toast.goingWa': 'Continuing on WhatsApp',
    'toast.copied': 'Product link copied',
    'toast.link': 'Link: {url}',

    'valid.name': 'Enter your name',
    'valid.phone': "Mobile number isn't valid (example: 01012345678)",
    'valid.gov': 'Choose your governorate',
    'valid.address': 'Enter your full address',
    'valid.pickProduct': 'Pick a color and a size',
    'valid.emptyCart': 'Your cart is empty - pick a product first',

    'summary.line': '• {title} - {color} - Size {size} - Qty {qty} = {price}',
    'summary.total': 'Total: {total} + free shipping',

    'msg.title': 'New order - {store}',
    'msg.name': 'Name: {value}',
    'msg.phone': 'Phone: {value}',
    'msg.gov': 'Governorate: {value}',
    'msg.address': 'Address: {value}',
    'msg.items': 'Order:',
    'msg.item': '• {title} - {color} - size {size} - qty {qty} - {price}',
    'msg.total': 'Total: {total}',
    'msg.shipping': 'Shipping: Free',
    'msg.notes': 'Notes: {value}'
  }
};

/* أسماء المحافظات بالإنجليزي (المفتاح = الاسم العربي زي ما هو في store.json) */
const GOV_EN = {
  'القاهرة': 'Cairo',
  'الجيزة': 'Giza',
  'الإسكندرية': 'Alexandria',
  'القليوبية': 'Qalyubia',
  'الدقهلية': 'Dakahlia',
  'الشرقية': 'Sharqia',
  'الغربية': 'Gharbia',
  'المنوفية': 'Menoufia',
  'البحيرة': 'Beheira',
  'كفر الشيخ': 'Kafr El Sheikh',
  'دمياط': 'Damietta',
  'بورسعيد': 'Port Said',
  'الإسماعيلية': 'Ismailia',
  'السويس': 'Suez',
  'شمال سيناء': 'North Sinai',
  'جنوب سيناء': 'South Sinai',
  'الفيوم': 'Fayoum',
  'بني سويف': 'Beni Suef',
  'المنيا': 'Minya',
  'أسيوط': 'Assiut',
  'سوهاج': 'Sohag',
  'قنا': 'Qena',
  'الأقصر': 'Luxor',
  'أسوان': 'Aswan',
  'البحر الأحمر': 'Red Sea',
  'الوادي الجديد': 'New Valley',
  'مطروح': 'Matrouh'
};

/* أسماء الألوان بالإنجليزي — بالمفتاح (id) أو بالاسم العربي */
const COLOR_EN = {
  navy: 'Navy', 'كحلي': 'Navy',
  beige: 'Beige', 'بيج': 'Beige',
  grey: 'Grey', 'رمادي': 'Grey', 'رمادي فاتح': 'Light grey',
  black: 'Black', 'أسود': 'Black', 'اسود': 'Black',
  olive: 'Olive', 'زيتي': 'Olive', 'كارجو': 'Olive',
  white: 'White', 'أبيض': 'White', 'ابيض': 'White',
  brown: 'Brown', 'بني': 'Brown',
  blue: 'Blue', 'أزرق': 'Blue', 'ازرق': 'Blue',
  green: 'Green', 'أخضر': 'Green', 'اخضر': 'Green',
  red: 'Red', 'أحمر': 'Red', 'احمر': 'Red',
  camel: 'Camel', 'جملي': 'Camel'
};

function normalizeLang(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return '';
  return s.indexOf('en') === 0 ? 'en' : (s.indexOf('ar') === 0 ? 'ar' : '');
}

function isLang(v) {
  return LANGS.indexOf(v) !== -1;
}

function dirOf(lang) {
  return lang === 'en' ? 'ltr' : 'rtl';
}

function dict(lang) {
  return DICT[lang] || DICT.ar;
}

function t(lang, key, vars) {
  const table = dict(lang);
  let s = table[key];
  if (s == null) s = DICT.ar[key];
  if (s == null) return '';
  if (vars) {
    s = String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? '' : String(vars[k])));
  }
  return s;
}

function governorateName(name, lang) {
  if (lang !== 'en') return name;
  return GOV_EN[String(name || '').trim()] || name;
}

function colorName(color, lang) {
  if (lang !== 'en' || !color) return color && color.name ? color.name : '';
  const byId = color.id ? COLOR_EN[color.id] : '';
  if (byId) return byId;
  return COLOR_EN[String(color.name || '').trim()] || color.name;
}

module.exports = { LANGS, DICT, GOV_EN, COLOR_EN, normalizeLang, isLang, dirOf, dict, t, governorateName, colorName };
