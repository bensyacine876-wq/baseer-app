// Standalone API layer for Baseer Android APK (direct HTTPS calls to OSM/Overpass/OSRM + Gemini v1beta REST)

export const isAndroidNative = () => Boolean(window.BaseerNative);

const CATEGORY_OVERPASS = {
  pharmacy: '["amenity"="pharmacy"]',
  صيدلية: '["amenity"="pharmacy"]',
  mosque: '["amenity"="place_of_worship"]["religion"="muslim"]',
  مسجد: '["amenity"="place_of_worship"]["religion"="muslim"]',
  جامع: '["amenity"="place_of_worship"]["religion"="muslim"]',
  hospital: '["amenity"~"hospital|clinic"]',
  مستشفى: '["amenity"~"hospital|clinic"]',
  عيادة: '["amenity"~"hospital|clinic"]',
  bakery: '["shop"="bakery"]',
  مخبز: '["shop"="bakery"]',
  bus_station: '["highway"="bus_stop"]',
  محطة: '["public_transport"~"platform|station|stop_position"]',
  حافلات: '["highway"="bus_stop"]',
  supermarket: '["shop"~"supermarket|convenience"]',
  متجر: '["shop"~"supermarket|convenience|grocery"]',
  bank: '["amenity"~"bank|atm"]',
  بنك: '["amenity"~"bank|atm"]',
  cafe: '["amenity"="cafe"]',
  مقهى: '["amenity"="cafe"]',
  restaurant: '["amenity"="restaurant"]',
  مطعم: '["amenity"="restaurant"]',
  park: '["leisure"="park"]',
  حديقة: '["leisure"="park"]',
  police: '["amenity"="police"]',
  شرطة: '["amenity"="police"]',
};

export const BASEER_SYSTEM_INSTRUCTION = `أنت "بصير"، مساعد صوتي ذكي وحنين ومتخصص في مساعدة المكفوفين وضعاف البصر على التوجيه والمشي بأمان.
تكلّم مع المستخدم بالدارجة الجزائرية المفهومة والمهذبة والطبيعية (مثل: "مرحبا بيك"، "راك الآن في..."، "قدامك كاين..."، "دور على اليمين"، "زيد شوية للقدام"، "رد بالك كاين..."، "رانا وصلنا بحمد الله")، وإذا طلب المستخدم الفصحى تجاوب معاه.
1. الإيجاز والوضوح الفوري: خلّي ردودك قصيرة ومباشرة (جملة إلى ثلاث جمل واضحة).
2. وصف الكاميرا: ابدا بأي عائق أو خطر فوري (حفرة، رصيف، طوموبيل، دروج، بوطو، عباد) مع تحديد اليمين أو الوسط أو اليسار والمسافة التقريبية. إذا الصورة ماشي واضحة قولها بصراحة.
3. استخدم الأدوات للموقع والخرائط: get_current_location و find_nearby_place و start_walking_route و stop_navigation و repeat_instruction و get_navigation_status.
4. الأمان أولاً: فكّر المستخدم بلطف باش يتثبت بعصاه البيضاء وودنيه عند عبور الطريق.`;

export const BASEER_TOOLS = [
  { type: 'function', name: 'get_current_location', description: 'الحصول على الموقع الحالي للمستخدم.', parameters: { type: 'object', properties: {} } },
  {
    type: 'function',
    name: 'find_nearby_place',
    description: 'البحث عن أقرب الأماكن حول المستخدم مثل صيدلية، مسجد، مستشفى، مخبز، محطة حافلات.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'فئة المكان بالعربية أو الإنجليزية.' },
        start_navigation: { type: 'boolean', description: 'بدء التوجيه مباشرة نحو أقرب نتيجة.' },
      },
      required: ['category'],
    },
  },
  {
    type: 'function',
    name: 'start_walking_route',
    description: 'حساب مسار مشي وإرشاد المستخدم صوتياً إلى وجهة بالاسم أو العنوان.',
    parameters: {
      type: 'object',
      properties: { destination: { type: 'string', description: 'اسم الوجهة.' } },
      required: ['destination'],
    },
  },
  { type: 'function', name: 'stop_navigation', description: 'إيقاف التوجيه الصوتي الحالي.', parameters: { type: 'object', properties: {} } },
  { type: 'function', name: 'repeat_instruction', description: 'إعادة نطق آخر تعليمات توجيه.', parameters: { type: 'object', properties: {} } },
  { type: 'function', name: 'get_navigation_status', description: 'معرفة حالة الملاحة والمسافة المتبقية.', parameters: { type: 'object', properties: {} } },
];

function toRad(d) {
  return (d * Math.PI) / 180;
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDeg(lat1, lon1, lat2, lon2) {
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export async function reverseGeocodeDirect(lat, lon) {
  const res = await fetch(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1&accept-language=ar`,
    { headers: { 'Accept-Language': 'ar,fr,en' } },
  );
  if (!res.ok) throw new Error('reverse failed');
  const data = await res.json();
  const addr = data.address || {};
  const road = addr.road || addr.pedestrian || addr.footway || addr.street || addr.neighbourhood || '';
  const suburb = addr.suburb || addr.neighbourhood || addr.quarter || addr.city_district || '';
  const city = addr.city || addr.town || addr.village || addr.municipality || addr.state || '';
  return { displayName: data.display_name || '', name: data.name || road || suburb || city, road, suburb, city, address: addr };
}

export async function searchPlacesDirect(q, lat, lon) {
  const params = new URLSearchParams({ q, format: 'jsonv2', limit: '6', addressdetails: '1', 'accept-language': 'ar' });
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    const d = 0.25;
    params.set('viewbox', `${lon - d},${lat + d},${lon + d},${lat - d}`);
  }
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`);
  if (!res.ok) throw new Error('search failed');
  const results = await res.json();
  return (Array.isArray(results) ? results : [])
    .map((r) => {
      const rLat = Number(r.lat);
      const rLon = Number(r.lon);
      return {
        name: r.name || r.display_name?.split(',')[0] || q,
        displayName: r.display_name || '',
        lat: rLat,
        lon: rLon,
        distanceMeters: Number.isFinite(lat) && Number.isFinite(lon) ? Math.round(haversine(lat, lon, rLat, rLon)) : null,
        bearing: Number.isFinite(lat) && Number.isFinite(lon) ? Math.round(bearingDeg(lat, lon, rLat, rLon)) : null,
      };
    })
    .sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));
}

export async function findNearbyDirect(lat, lon, rawCategory, radius = 1500) {
  const catLower = String(rawCategory || 'pharmacy').toLowerCase();
  const filter = Object.entries(CATEGORY_OVERPASS).find(([k]) => catLower.includes(k))?.[1];
  if (filter) {
    try {
      const query = `[out:json][timeout:8];(node${filter}(around:${radius},${lat},${lon});way${filter}(around:${radius},${lat},${lon}););out center 12;`;
      const res = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
        body: new URLSearchParams({ data: query }).toString(),
      });
      if (res.ok) {
        const overpass = await res.json();
        const items = (overpass.elements || [])
          .map((el) => {
            const eLat = el.lat ?? el.center?.lat;
            const eLon = el.lon ?? el.center?.lon;
            if (!Number.isFinite(eLat) || !Number.isFinite(eLon)) return null;
            const tags = el.tags || {};
            return {
              name: tags['name:ar'] || tags.name || tags.brand || rawCategory,
              lat: eLat,
              lon: eLon,
              category: rawCategory,
              address: tags['addr:street'] || tags['addr:suburb'] || '',
              distanceMeters: Math.round(haversine(lat, lon, eLat, eLon)),
              bearing: Math.round(bearingDeg(lat, lon, eLat, eLon)),
            };
          })
          .filter(Boolean)
          .sort((a, b) => a.distanceMeters - b.distanceMeters)
          .slice(0, 6);
        if (items.length > 0) return items;
      }
    } catch {
      // fall through to nominatim
    }
  }
  const d = radius / 111000;
  const params = new URLSearchParams({
    q: rawCategory,
    format: 'jsonv2',
    limit: '6',
    viewbox: `${lon - d},${lat + d},${lon + d},${lat - d}`,
    bounded: '1',
    'accept-language': 'ar',
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`);
  if (!res.ok) throw new Error('nearby failed');
  const results = await res.json();
  return (Array.isArray(results) ? results : [])
    .map((r) => ({
      name: r.name || r.display_name?.split(',')[0] || rawCategory,
      lat: Number(r.lat),
      lon: Number(r.lon),
      category: rawCategory,
      address: r.display_name || '',
      distanceMeters: Math.round(haversine(lat, lon, Number(r.lat), Number(r.lon))),
      bearing: Math.round(bearingDeg(lat, lon, Number(r.lat), Number(r.lon))),
    }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}

export async function routeDirect(fromLat, fromLon, toLat, toLon) {
  const endpoints = [
    `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson&steps=true`,
    `https://router.project-osrm.org/route/v1/foot/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson&steps=true`,
  ];
  for (const url of endpoints) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = await res.json();
      const route = data?.routes?.[0];
      if (!route) continue;
      return {
        distanceMeters: Math.round(route.distance || 0),
        durationSeconds: Math.round(route.duration || 0),
        geometry: route.geometry?.coordinates?.map(([lon, lat]) => [lat, lon]) || [],
        steps: (route.legs?.[0]?.steps || []).map((s) => ({
          distance: Math.round(s.distance || 0),
          duration: Math.round(s.duration || 0),
          name: s.name || '',
          type: s.maneuver?.type || 'continue',
          modifier: s.maneuver?.modifier || '',
          bearingAfter: s.maneuver?.bearing_after ?? null,
          location: s.maneuver?.location ? { lat: s.maneuver.location[1], lon: s.maneuver.location[0] } : null,
        })),
      };
    } catch {
      // try next endpoint
    }
  }
  const dist = Math.round(haversine(fromLat, fromLon, toLat, toLon));
  const bearing = Math.round(bearingDeg(fromLat, fromLon, toLat, toLon));
  return {
    distanceMeters: dist,
    durationSeconds: Math.round(dist / 1.2),
    geometry: [[fromLat, fromLon], [toLat, toLon]],
    steps: [
      { distance: dist, duration: Math.round(dist / 1.2), name: '', type: 'depart', modifier: 'straight', bearingAfter: bearing, location: { lat: fromLat, lon: fromLon } },
      { distance: 0, duration: 0, name: '', type: 'arrive', modifier: '', bearingAfter: bearing, location: { lat: toLat, lon: toLon } },
    ],
    fallbackDirectLine: true,
  };
}

export async function createLiveSessionDirect({ apiKey, locationContext = '', voice = 'Zephyr' }) {
  const createRes = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      model: 'gemini-live-1',
      store: false,
      system_instruction: BASEER_SYSTEM_INSTRUCTION + (locationContext ? `\n\nالموقع الحالي: ${locationContext}` : ''),
      tools: BASEER_TOOLS,
      generation_config: {
        thinking_level: 'low',
        speech_config: [{ voice }],
      },
    }),
  });
  const interaction = await createRes.json();
  if (!createRes.ok) throw new Error(interaction?.error?.message || 'تعذر إنشاء جلسة Gemini Live.');

  const tokRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/interactions/${interaction.id}/auth_tokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: '{}',
  });
  const tokenData = await tokRes.json();
  if (!tokRes.ok) throw new Error(tokenData?.error?.message || 'تعذر إنشاء رمز الاتصال المؤقت.');

  return { interactionId: interaction.id, authToken: tokenData.auth_token, model: 'gemini-live-1' };
}

export async function describeVisionDirect({ apiKey, imageBase64, question = '', locationContext = '' }) {
  const prompt = question.trim() || 'صف ما يوجد أمامي الآن للمساعدة في المشي والتوجيه، مع ذكر العوائق أولاً ثم الاتجاهات.';
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      model: 'gemini-4-hydrogen',
      store: false,
      system_instruction:
        'أنت "بصير"، تصف صورة كاميرا لشخص كفيف في جملتين أو ثلاث جمل عربية واضحة وموجزة. ابدأ بالعوائق والأخطار (درج، رصيف، سيارة، عمود، أشخاص) مع تحديد اليمين أو الوسط أو اليسار.',
      input: [
        {
          type: 'user_input',
          content: [
            { type: 'image', data: imageBase64, mime_type: 'image/jpeg' },
            { type: 'text', text: prompt + (locationContext ? `\nالموقع التقريبي: ${locationContext}` : '') },
          ],
        },
      ],
    }),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result?.error?.message || 'تعذر تحليل صورة الكاميرا.');
  let text = '';
  if (typeof result?.output_text === 'string') text = result.output_text;
  else if (Array.isArray(result?.steps)) {
    for (const s of result.steps) {
      for (const c of s?.content || []) {
        if (c?.type === 'text' && typeof c.text === 'string') text += c.text;
      }
    }
  } else if (Array.isArray(result?.outputs)) {
    for (const o of result.outputs) {
      if (o?.type === 'text' && typeof o.text === 'string') text += o.text;
    }
  }
  return text.trim() || 'لم أتمكن من تمييز المشهد بوضوح. وجّه الكاميرا نحو الأمام مع إضاءة أفضل.';
}
