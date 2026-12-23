// Robust Arabic voice intent parser supporting MSA + Algerian/Maghrebi everyday phrasing

function normalizeArabic(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // remove diacritics
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NEARBY_CATEGORIES = [
  { key: 'صيدلية', words: ['صيدليه', 'فارماسي', 'فرماسي', 'دواء', 'pharmacy'] },
  { key: 'مسجد', words: ['مسجد', 'جامع', 'مصلي', 'mosque'] },
  { key: 'مستشفى', words: ['مستشفي', 'سبيطار', 'عياده', 'طبيب', 'كلينيك', 'hospital', 'clinic'] },
  { key: 'مخبز', words: ['مخبز', 'مخبزه', 'خبز', 'بولونجري', 'bakery'] },
  { key: 'محطة حافلات', words: ['محطه', 'حافلات', 'بوس', 'طاكسي', 'ترام', 'ميترو', 'اريت', 'bus', 'station'] },
  { key: 'متجر', words: ['متجر', 'سوبرماركت', 'حانوت', 'بقاله', 'سوبيرات', 'دكان', 'supermarket'] },
  { key: 'بنك', words: ['بنك', 'صراف', 'بريد', 'بوسطه', 'bank', 'atm', 'post'] },
  { key: 'مقهى', words: ['مقهي', 'قهوه', 'كافي', 'cafe'] },
  { key: 'مطعم', words: ['مطعم', 'اكل', 'ريستو', 'restaurant'] },
  { key: 'حديقة', words: ['حديقه', 'جرده', 'بارك', 'park'] },
  { key: 'شرطة', words: ['شرطه', 'كوميساريه', 'مركز شرطه', 'police'] },
];

export function parseVoiceIntent(rawText) {
  const text = normalizeArabic(rawText);
  if (!text) return { type: 'unknown', raw: rawText };

  // Stop navigation
  if (/(اوقف|وقف|الغاء|الغي|حبس|خلاص|انهي|ستوب|stop)/.test(text) && /(توجيه|مسار|ملاحه|طريق|مشوار|$)/.test(text)) {
    return { type: 'stop_navigation', raw: rawText };
  }

  // Repeat instruction
  if (/(كرر|اعيد|عيد|عاود|مرة اخرى|مرة ثانية|ممكن تعيد|وش قلت|repeat)/.test(text)) {
    return { type: 'repeat', raw: rawText };
  }

  // Navigation status
  if (/(كم بقي|شحال بقي|قداش بقي|الخطوه القادمه|اين اذهب|حاله المسار|وين ندور)/.test(text)) {
    return { type: 'nav_status', raw: rawText };
  }

  // Where am I
  if (/(اين انا|وين راني|وين انا|موقعي|ما هو عنواني|اسم الشارع|فين انا|where am i)/.test(text)) {
    return { type: 'where_am_i', raw: rawText };
  }

  // What is ahead / Camera scene description
  if (
    /(ماذا يوجد امامي|وش كاين قدامي|واش كاين قدامي|شنو قدامي|صف لي|امامي|الكاميرا|شوف قدامي|هل يوجد عائق|اوصف|what is ahead|describe)/.test(
      text,
    )
  ) {
    return { type: 'describe_scene', raw: rawText };
  }

  // Navigate to nearby category ("خذني إلى أقرب صيدلية" or "أقرب مسجد")
  const wantsGo = /(خذني|وديني|ديني|اريد الذهاب|وجهني|ارشدني|وصلني|ناخذ طريق|نروح ل|الذهاب الي|روح ل|take me|go to)/.test(text);
  const wantsNearby = /(اقرب|قريب|قريبة|قرب|nearby|closest|nearest)/.test(text);

  if (wantsNearby) {
    const matchedCat = NEARBY_CATEGORIES.find((cat) => cat.words.some((w) => text.includes(w)));
    if (matchedCat) {
      return { type: 'nearby', category: matchedCat.key, startNavigation: true, raw: rawText };
    }
  }

  // Navigate to explicit destination
  const destPatterns = [
    /(?:خذني|وديني|ديني|وجهني|ارشدني|وصلني|اريد الذهاب|الذهاب|نروح|اذهب)\s+(?:الي|لل|ل|عند|نحو|على)?\s*(.+)$/,
    /(?:طريق|مسار)\s+(?:الي|لل|ل)?\s*(.+)$/,
  ];
  for (const rx of destPatterns) {
    const m = text.match(rx);
    if (m && m[1]) {
      const cleaned = m[1]
        .replace(/^(اقرب|ال|لل|ل(?=\S{3,}))\s*/g, '')
        .replace(/^(اقرب|ال|لل)\s*/g, '')
        .trim();
      const withoutLeadingL = cleaned.replace(/^ل(?=(مسجد|جامع|صيدليه|فارماسي|فرماسي|مستشفي|سبيطار|مخبز|مخبزه|محطه|متجر|سوبرماركت|بنك|بريد|مقهي|مطعم|حديقه|شرطه))/, '');
      if (withoutLeadingL.length >= 2) {
        const matchedCat = NEARBY_CATEGORIES.find((cat) =>
          cat.words.some((w) => withoutLeadingL === w || withoutLeadingL === `اقرب ${w}` || (withoutLeadingL.startsWith(w) && withoutLeadingL.length <= w.length + 2)),
        );
        if (matchedCat) {
          return { type: 'nearby', category: matchedCat.key, startNavigation: true, raw: rawText };
        }
        return { type: 'navigate', destination: withoutLeadingL, raw: rawText };
      }
    }
  }

  // Bare category mention implies nearby search
  if (wantsGo || text.split(' ').length <= 3) {
    const matchedCat = NEARBY_CATEGORIES.find((cat) => cat.words.some((w) => text.includes(w)));
    if (matchedCat) {
      return { type: 'nearby', category: matchedCat.key, startNavigation: wantsGo, raw: rawText };
    }
  }

  return { type: 'chat', raw: rawText };
}
