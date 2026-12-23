import { AudioEngine } from './audio.js';
import { CameraManager } from './camera.js';
import { GeminiLiveClient } from './live-client.js';
import {
  NavigationMapManager,
  formatDistanceArabic,
  formatDurationArabic,
  relativeClockDirection,
} from './maps.js';
import { parseVoiceIntent } from './intents.js';
import { isAndroidNative, describeVisionDirect } from './platform-api.js';

// Progressive fallback for <dialog closedby="any"> on older browsers (Modern Web Guidance)
if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

// Progressive fallback for Invoker Commands (command / commandfor)
if (typeof HTMLButtonElement !== 'undefined' && !('commandForElement' in HTMLButtonElement.prototype)) {
  for (const btn of document.querySelectorAll('button[command][commandfor]')) {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.getAttribute('commandfor'));
      if (!target) return;
      const cmd = btn.getAttribute('command');
      if (cmd === 'show-modal' && typeof target.showModal === 'function') target.showModal();
      else if (cmd === 'close' && typeof target.close === 'function') target.close();
    });
  }
}

const el = {
  srPolite: document.getElementById('sr-polite'),
  srAssertive: document.getElementById('sr-assertive'),
  welcomeScreen: document.getElementById('welcome-screen'),
  btnStartApp: document.getElementById('btn-start-app'),
  appShell: document.getElementById('app-shell'),
  modeStatus: document.getElementById('mode-status'),
  btnLiveToggle: document.getElementById('btn-live-toggle'),
  liveToggleLabel: document.getElementById('live-toggle-label'),
  navBanner: document.getElementById('nav-banner'),
  navArrowIcon: document.getElementById('nav-arrow-icon'),
  navInstruction: document.getElementById('nav-instruction'),
  navMeta: document.getElementById('nav-meta'),
  btnSimStep: document.getElementById('btn-sim-step'),
  btnRepeatNav: document.getElementById('btn-repeat-nav'),
  btnStopNav: document.getElementById('btn-stop-nav'),
  tabCamera: document.getElementById('tab-camera'),
  tabMap: document.getElementById('tab-map'),
  liveStage: document.getElementById('live-stage'),
  cameraVideo: document.getElementById('camera-video'),
  captureCanvas: document.getElementById('capture-canvas'),
  cameraFallback: document.getElementById('camera-fallback'),
  cameraFallbackText: document.getElementById('camera-fallback-text'),
  btnRetryCamera: document.getElementById('btn-retry-camera'),
  btnFlipCamera: document.getElementById('btn-flip-camera'),
  btnTorch: document.getElementById('btn-torch'),
  compassText: document.getElementById('compass-text'),
  voiceOrb: document.getElementById('voice-orb'),
  assistantStateLabel: document.getElementById('assistant-state-label'),
  locationLabel: document.getElementById('location-label'),
  btnRecenter: document.getElementById('btn-recenter'),
  userTranscript: document.getElementById('user-transcript'),
  assistantTranscript: document.getElementById('assistant-transcript'),
  liveAudioOutput: document.getElementById('live-audio-output'),
  btnDescribe: document.getElementById('btn-describe'),
  btnWhere: document.getElementById('btn-where'),
  btnMic: document.getElementById('btn-mic'),
  micBtnLabel: document.getElementById('mic-btn-label'),
  btnGo: document.getElementById('btn-go'),
  btnRepeat: document.getElementById('btn-repeat'),
  destDialog: document.getElementById('destination-dialog'),
  destForm: document.getElementById('destination-form'),
  destInput: document.getElementById('destination-input'),
  searchResults: document.getElementById('search-results'),
  settingsDialog: document.getElementById('settings-dialog'),
  settingsForm: document.getElementById('settings-form'),
  serverKeyStatus: document.getElementById('server-key-status'),
  apiKeyInput: document.getElementById('api-key-input'),
  speechRate: document.getElementById('speech-rate'),
  speechRateVal: document.getElementById('speech-rate-val'),
  chkAutoListen: document.getElementById('chk-auto-listen'),
  chkHaptics: document.getElementById('chk-haptics'),
  chkSimMode: document.getElementById('chk-sim-mode'),
};

const state = {
  started: false,
  serverGeminiConfigured: false,
  clientApiKey: '',
  autoListen: true,
  lastSpokenText: 'مرحباً بك في بصير. أنا جاهز لمساعدتك في التوجيه والمشي.',
  assistantState: 'idle', // idle | listening | thinking | speaking | connecting
  liveModeActive: false,
  liveBuffer: '',
  userBuffer: '',
};

const audio = new AudioEngine();
const camera = new CameraManager(el.cameraVideo, el.captureCanvas);

const maps = new NavigationMapManager({
  mapContainerId: 'map-container',
  onLocationUpdate: (info) => {
    if (info.error) {
      el.locationLabel.textContent = info.error;
      return;
    }
    el.locationLabel.textContent = info.label || 'تم تحديد موقعك';
    if (maps.activeRoute) {
      updateNavBanner();
    }
  },
  onCompassUpdate: (deg, cardinal) => {
    el.compassText.textContent = `الاتجاه: ${cardinal} (${deg}°)`;
  },
  onRouteUpdate: (route) => {
    if (!route) {
      el.navBanner.hidden = true;
      return;
    }
    el.navBanner.hidden = false;
    el.btnSimStep.hidden = !maps.simMode;
    updateNavBanner();
  },
  onStepAdvance: (inst) => {
    if (!inst) return;
    audio.playCue(inst.cue || 'straight');
    updateNavBanner();
    const msg = inst.clockHint ? `${inst.text} اتجه ${inst.clockHint}.` : inst.text;
    say(msg, { interrupt: true });
  },
  onArrival: (name) => {
    audio.playCue('arrive');
    el.navBanner.hidden = true;
    say(`الحمد لله، وصلت إلى ${name}. تحسس المكان حولك بهدوء.`);
  },
});

const liveClient = new GeminiLiveClient({
  audioElement: el.liveAudioOutput,
  cameraManager: camera,
  onStatus: (phase, label) => {
    setOrbState(phase, label);
  },
  onTranscript: ({ source, text, isFinal }) => {
    if (source === 'user') {
      state.userBuffer = isFinal ? text : (text || state.userBuffer);
      if (state.userBuffer) {
        el.userTranscript.hidden = false;
        el.userTranscript.textContent = `أنت: ${state.userBuffer}`;
      }
      if (isFinal) state.userBuffer = '';
    } else {
      state.liveBuffer += text;
      if (isFinal && state.liveBuffer.trim()) {
        state.lastSpokenText = state.liveBuffer.trim();
        el.assistantTranscript.textContent = state.lastSpokenText;
        announce(state.lastSpokenText, 'polite');
        state.liveBuffer = '';
      } else if (state.liveBuffer.trim()) {
        el.assistantTranscript.textContent = state.liveBuffer.trim();
      }
    }
  },
  onToolCall: async (name, args) => handleLiveToolCall(name, args),
  onError: (err) => {
    console.error('Gemini Live error:', err);
    state.liveModeActive = false;
    updateLiveToggleUI();
    say(`تعذر الاستمرار في Gemini Live: ${err?.message || 'خطأ في الاتصال'}. عدت إلى الوضع المحلي الصوتي.`, {
      assertive: true,
    });
  },
});

function announce(text, urgency = 'polite') {
  const region = urgency === 'assertive' ? el.srAssertive : el.srPolite;
  if (!region) return;
  region.textContent = '';
  setTimeout(() => {
    region.textContent = text;
  }, 40);
}

function setOrbState(phase, label) {
  state.assistantState = phase;
  el.voiceOrb.className = `voice-orb state-${phase === 'connecting' ? 'thinking' : phase}`;
  el.assistantStateLabel.textContent = label || {
    idle: 'جاهز للاستماع',
    listening: 'أستمع إليك الآن…',
    thinking: 'أفكر…',
    speaking: 'بصير يتحدث…',
    connecting: 'جاري الاتصال…',
  }[phase];
  el.btnMic.setAttribute('aria-pressed', String(phase === 'listening' || state.liveModeActive));
  el.micBtnLabel.textContent = phase === 'listening' ? 'أستمع…' : state.liveModeActive ? 'حي' : 'تحدث';
}

function updateLiveToggleUI() {
  el.btnLiveToggle.setAttribute('aria-pressed', String(state.liveModeActive));
  el.liveToggleLabel.textContent = state.liveModeActive ? 'Gemini Live مُفعّل' : 'الوضع المحلي';
  el.modeStatus.textContent = state.liveModeActive
    ? 'متصل بـ Gemini Live 1 (صوت وكاميرا حية)'
    : hasGeminiKey()
      ? 'جاهز لتفعيل Gemini Live 1 أو التوجيه المحلي'
      : 'الوضع المحلي الصوتي والخرائطي نشط';
}

function hasGeminiKey() {
  return state.serverGeminiConfigured || Boolean(state.clientApiKey.trim());
}

function setArrowRotation(arrowType) {
  const deg = {
    straight: 0,
    'slight-right': 40,
    right: 90,
    'slight-left': -40,
    left: -90,
    uturn: 180,
    arrive: 0,
  }[arrowType] ?? 0;
  el.navArrowIcon.style.transform = `rotate(${deg}deg)`;
}

function updateNavBanner() {
  const inst = maps.getCurrentInstruction();
  if (!inst || !maps.activeRoute) return;
  el.navInstruction.textContent = inst.text;
  const rem = formatDistanceArabic(inst.remainingDistance);
  el.navMeta.textContent = `إلى ${maps.activeRoute.destinationName} • المتبقي ${rem} (${inst.durationText})${inst.clockHint ? ` • ${inst.clockHint}` : ''}`;
  setArrowRotation(inst.arrow);
}

async function say(text, { interrupt = true, assertive = false, listenAfter = false } = {}) {
  state.lastSpokenText = text;
  el.assistantTranscript.textContent = text;
  announce(text, assertive ? 'assertive' : 'polite');

  if (state.liveModeActive && liveClient.connected) {
    // Let Gemini Live speak naturally via immediate text context if needed,
    // without colliding with local TTS.
    return;
  }

  audio.stopListening();
  setOrbState('speaking', 'بصير يتحدث…');
  await audio.speak(text, { interrupt });
  setOrbState('idle', 'جاهز للاستماع');

  if (listenAfter && state.autoListen && !state.liveModeActive && audio.supportsRecognition()) {
    setTimeout(() => startLocalVoiceTurn(), 250);
  }
}

async function checkServerStatus() {
  if (isAndroidNative()) {
    try {
      const saved = window.BaseerNative.getApiKey?.() || '';
      if (saved) {
        state.clientApiKey = saved;
        el.apiKeyInput.value = saved;
      }
    } catch {
      // ignore
    }
    el.serverKeyStatus.textContent = state.clientApiKey
      ? 'مفتاح Gemini API محفوظ في جهازك. Gemini Live 1 جاهز بالدارجة الجزائرية وبصوت زفير (Zephyr).'
      : 'التطبيق راهو يشتغل مباشرة على أندرويد بالخرائط والصوت. زيد مفتاح Gemini API هنا باش يخدم Gemini Live 1 بالكاميرا وبصوت زفير (Zephyr).';
    updateLiveToggleUI();
    return;
  }
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    state.serverGeminiConfigured = Boolean(data.geminiConfigured);
    el.serverKeyStatus.textContent = state.serverGeminiConfigured
      ? `تم العثور على مفتاح GEMINI_API_KEY في الخادم. النموذج: ${data.liveModel} (صوت زفير - Zephyr).`
      : 'لا يوجد مفتاح في الخادم حالياً. يمكنك إضافة مفتاحك أدناه لتفعيل Gemini Live 1 بصوت زفير ووصف الكاميرا، أو استخدام الوضع المحلي المجاني للخرائط والصوت.';
  } catch {
    el.serverKeyStatus.textContent = 'تعذر التحقق من الخادم.';
  }
  updateLiveToggleUI();
}

async function startCameraSafe() {
  try {
    await camera.start();
    el.cameraFallback.hidden = true;
    el.btnTorch.hidden = !camera.hasTorch();
  } catch {
    el.cameraFallback.hidden = false;
    el.cameraFallbackText.textContent = 'تعذر تشغيل الكاميرا. اسمح بالوصول للكاميرا أو تابع بالخريطة والصوت.';
    el.btnTorch.hidden = true;
  }
}

async function toggleGeminiLive() {
  if (state.liveModeActive) {
    await liveClient.disconnect();
    state.liveModeActive = false;
    updateLiveToggleUI();
    audio.playCue('stop');
    say('حبّست وضع Gemini Live ورجعت للوضع المحلي.');
    return;
  }

  if (!hasGeminiKey()) {
    el.settingsDialog.showModal();
    announce('زيد مفتاح Gemini API باش نشغّل لك Gemini Live بصوت زفير.', 'polite');
    return;
  }

  audio.stopSpeaking();
  audio.stopListening();
  try {
    const locCtx = await maps.getFullLocationSummary();
    await liveClient.connect({
      clientApiKey: state.clientApiKey,
      locationContext: locCtx,
      voice: 'Zephyr',
    });
    state.liveModeActive = true;
    updateLiveToggleUI();
    audio.playCue('start');
  } catch (err) {
    state.liveModeActive = false;
    updateLiveToggleUI();
    say(`ما قدرتش نشغّل Gemini Live: ${err?.message || 'تثبت من المفتاح والإنترنت'}.`, { assertive: true });
  }
}

async function handleLiveToolCall(name, args) {
  switch (name) {
    case 'get_current_location': {
      return maps.getFullLocationSummary();
    }
    case 'find_nearby_place': {
      const category = args?.category || 'صيدلية';
      const items = await maps.findNearby(category);
      if (!items.length) return `لم أجد ${category} قريبة منك حالياً.`;
      const first = items[0];
      const rel = relativeClockDirection(first.bearing, maps.heading);
      if (args?.start_navigation) {
        const route = await maps.startRouteTo(first);
        const firstStep = maps.getCurrentInstruction();
        audio.playCue(firstStep?.cue || 'start');
        return `وجدت ${first.name} على بعد ${formatDistanceArabic(route.distanceMeters)} (${formatDurationArabic(route.durationSeconds)}). بدأت التوجيه الآن. ${firstStep?.text || ''}`;
      }
      const list = items
        .slice(0, 3)
        .map((p) => `${p.name} على بعد ${formatDistanceArabic(p.distanceMeters)}`)
        .join('، ثم ');
      return `أقرب النتائج لفئة ${category}: ${list}. الأقرب هو ${first.name} ${rel}.`;
    }
    case 'start_walking_route': {
      const destQuery = args?.destination || '';
      const results = await maps.searchPlaces(destQuery);
      if (!results.length) return `لم أجد مكاناً باسم ${destQuery}.`;
      const target = results[0];
      const route = await maps.startRouteTo(target);
      const firstStep = maps.getCurrentInstruction();
      audio.playCue(firstStep?.cue || 'start');
      return `تم حساب المسار إلى ${target.name}، المسافة ${formatDistanceArabic(route.distanceMeters)} والزمن حوالي ${formatDurationArabic(route.durationSeconds)}. ${firstStep?.text || ''}`;
    }
    case 'stop_navigation': {
      maps.stopRoute();
      audio.playCue('stop');
      return 'تم إيقاف التوجيه الصوتي.';
    }
    case 'repeat_instruction': {
      const inst = maps.getCurrentInstruction();
      return inst ? inst.text : state.lastSpokenText;
    }
    case 'get_navigation_status': {
      const inst = maps.getCurrentInstruction();
      if (!inst || !maps.activeRoute) return 'لا يوجد مسار ملاحة نشط حالياً.';
      return `أنت متجه إلى ${maps.activeRoute.destinationName}. المتبقي ${formatDistanceArabic(inst.remainingDistance)} (${inst.durationText}). الخطوة الحالية: ${inst.text}`;
    }
    default:
      return 'أداة غير معروفة.';
  }
}

async function handleWhereAmI() {
  audio.playCue('listen');
  setOrbState('thinking', 'أحدد موقعك…');
  const summary = await maps.getFullLocationSummary();
  let extra = '';
  try {
    const nearby = await maps.findNearby('صيدلية', 400);
    if (nearby.length > 0) {
      extra = ` وبالقرب منك ${nearby[0].name} على بعد ${formatDistanceArabic(nearby[0].distanceMeters)}.`;
    }
  } catch {
    // ignore optional nearby landmark error
  }
  await say(summary + extra, { listenAfter: true });
}

async function handleDescribeScene(question = '') {
  if (state.liveModeActive && liveClient.connected) {
    await liveClient.sendTextImmediate(question || 'صف ما يوجد أمامي الآن مع ذكر أي عوائق أولاً.');
    return;
  }

  if (!camera.isActive) {
    await say('الكاميرا غير مفعلة حالياً. اضغط على تشغيل الكاميرا لأتمكن من وصف ما أمامك.', { listenAfter: false });
    return;
  }

  if (!hasGeminiKey()) {
    await say(
      'الكاميرا تعمل الآن، ولكن وصف ما يوجد أمامك بالذكاء الاصطناعي يحتاج إلى مفتاح Gemini API. افتح الإعدادات لإضافة مفتاحك أو شغّل الخادم بمتغير GEMINI_API_KEY. في الأثناء، تعمل جميع ميزات الموقع والخريطة والتوجيه الصوتي مجاناً.',
      { listenAfter: false },
    );
    return;
  }

  const jpegB64 = camera.captureJpegBase64(768, 220 * 1024);
  if (!jpegB64) {
    await say('تعذر التقاط صورة واضحة من الكاميرا. حاول مجدداً بعد ثانية.');
    return;
  }

  audio.playCue('listen');
  setOrbState('thinking', 'راني نشوف واش كاين قدامك…');
  try {
    const locCtx = await maps.getFullLocationSummary();
    let description;
    if (isAndroidNative()) {
      description = await describeVisionDirect({
        apiKey: state.clientApiKey,
        imageBase64: jpegB64,
        question,
        locationContext: locCtx,
      });
    } else {
      const res = await fetch('/api/vision/describe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: jpegB64,
          question,
          locationContext: locCtx,
          clientApiKey: state.clientApiKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تحليل الصورة.');
      description = data.description;
    }
    await say(description, { listenAfter: true });
  } catch (err) {
    await say(`ما قدرتش نوصف الصورة: ${err?.message || 'مشكل في الاتصال'}.`, { assertive: true });
  }
}

async function handleNavigateQuery(query) {
  setOrbState('thinking', 'أبحث عن الوجهة…');
  try {
    const results = await maps.searchPlaces(query);
    if (!results.length) {
      await say(`لم أجد نتيجة لمكان باسم ${query}. جرب اسماً آخر أو اختر من الأماكن القريبة.`, { listenAfter: true });
      return;
    }
    await startGuidanceTo(results[0]);
  } catch (err) {
    await say(`تعذر البحث في الخرائط: ${err?.message || 'خطأ في الاتصال'}.`, { assertive: true });
  }
}

async function handleNearbyCategory(category, autoStart = true) {
  setOrbState('thinking', `أبحث عن أقرب ${category}…`);
  try {
    const results = await maps.findNearby(category);
    if (!results.length) {
      await say(`لم أجد ${category} قريبة من موقعك حالياً.`, { listenAfter: true });
      return;
    }
    if (autoStart) {
      await startGuidanceTo(results[0]);
    } else {
      const top = results.slice(0, 3);
      const summary = top
        .map((r) => `${r.name} على بعد ${formatDistanceArabic(r.distanceMeters)}`)
        .join('، ثم ');
      await say(`أقرب ${category} إليك: ${summary}. قل "خذني إلى" لبدء التوجيه.`, { listenAfter: true });
    }
  } catch (err) {
    await say(`تعذر البحث عن ${category}: ${err?.message || 'تأكد من تحديد الموقع أولاً'}.`, { assertive: true });
  }
}

async function startGuidanceTo(destination) {
  try {
    const route = await maps.startRouteTo(destination);
    const first = maps.getCurrentInstruction();
    audio.playCue(first?.cue || 'start');
    if (el.destDialog.open) el.destDialog.close();
    const msg = `بدأت التوجيه إلى ${route.destinationName}. المسافة ${formatDistanceArabic(route.distanceMeters)}، والوقت المتوقع ${formatDurationArabic(route.durationSeconds)}. ${first?.text || ''} انتبه دائماً للطريق واستخدم عصاك البيضاء.`;
    await say(msg, { listenAfter: false });
  } catch (err) {
    await say(`تعذر حساب المسار: ${err?.message || 'خطأ غير معروف'}.`, { assertive: true });
  }
}

async function handleUserUtterance(text) {
  el.userTranscript.hidden = false;
  el.userTranscript.textContent = `أنت: ${text}`;

  if (state.liveModeActive && liveClient.connected) {
    await liveClient.sendTextImmediate(text);
    return;
  }

  const intent = parseVoiceIntent(text);
  switch (intent.type) {
    case 'where_am_i':
      await handleWhereAmI();
      break;
    case 'describe_scene':
      await handleDescribeScene(text);
      break;
    case 'nearby':
      await handleNearbyCategory(intent.category, intent.startNavigation);
      break;
    case 'navigate':
      await handleNavigateQuery(intent.destination);
      break;
    case 'stop_navigation':
      if (maps.activeRoute) {
        maps.stopRoute();
        audio.playCue('stop');
        await say('تم إيقاف التوجيه الصوتي. أينما احتجت المساعدة، أنا معك.', { listenAfter: false });
      } else {
        await say('لا يوجد توجيه نشط حالياً.', { listenAfter: false });
      }
      break;
    case 'repeat':
      await say(maps.getCurrentInstruction()?.text || state.lastSpokenText, { listenAfter: false });
      break;
    case 'nav_status': {
      const inst = maps.getCurrentInstruction();
      if (!inst || !maps.activeRoute) {
        await say('لا يوجد مسار مشي نشط حالياً. قل "خذني إلى" متبوعاً باسم المكان.');
      } else {
        await say(
          `المتبقي إلى ${maps.activeRoute.destinationName} هو ${formatDistanceArabic(inst.remainingDistance)} (${inst.durationText}). ${inst.text}`,
        );
      }
      break;
    }
    default:
      await say(
        `سمعتك تقول: "${text}". يمكنك أن تقول: "أين أنا؟" أو "ماذا يوجد أمامي؟" أو "خذني إلى أقرب صيدلية"، أو تفعيل Gemini Live من الأعلى لمحادثة صوتية مفتوحة.`,
        { listenAfter: false },
      );
      break;
  }
}

function startLocalVoiceTurn() {
  if (state.liveModeActive) {
    audio.playCue('listen');
    return;
  }
  if (!audio.supportsRecognition()) {
    el.destDialog.showModal();
    say('متصفحك لا يدعم التعرف التلقائي على الصوت، يمكنك استخدام الأزرار أو كتابة وجهتك هنا.');
    return;
  }
  audio.stopSpeaking();
  audio.playCue('listen');
  setOrbState('listening', 'أستمع إليك…');
  audio.startListening({
    onInterim: (interim) => {
      el.userTranscript.hidden = false;
      el.userTranscript.textContent = `أنت: ${interim}`;
    },
    onResult: (finalText) => {
      handleUserUtterance(finalText);
    },
    onError: (err) => {
      if (err === 'no-speech' || err === 'aborted') {
        setOrbState('idle', 'جاهز للاستماع');
        return;
      }
      setOrbState('idle', 'جاهز للاستماع');
      announce('لم أتمكن من التقاط الصوت. اضغط تحدث للمحاولة مجدداً.', 'polite');
    },
    onState: (listening) => {
      if (!listening && state.assistantState === 'listening') {
        setOrbState('idle', 'جاهز للاستماع');
      }
    },
  });
}

function switchMobileView(view) {
  el.liveStage.dataset.mobileView = view;
  el.tabCamera.classList.toggle('is-active', view === 'camera');
  el.tabCamera.setAttribute('aria-pressed', String(view === 'camera'));
  el.tabMap.classList.toggle('is-active', view === 'map');
  el.tabMap.setAttribute('aria-pressed', String(view === 'map'));
  if (view === 'map') maps.invalidateSize();
}

function renderSearchResults(results) {
  el.searchResults.innerHTML = '';
  if (!results.length) {
    const li = document.createElement('li');
    li.className = 'field-hint';
    li.textContent = 'لم يتم العثور على نتائج. جرب كلمة أخرى أو فعّل الموقع التجريبي.';
    el.searchResults.appendChild(li);
    return;
  }
  for (const r of results) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-result-btn';
    const title = document.createElement('span');
    title.className = 'search-result-title';
    title.textContent = r.name;
    const sub = document.createElement('span');
    sub.className = 'search-result-sub';
    const dist = r.distanceMeters != null ? `${formatDistanceArabic(r.distanceMeters)} • ` : '';
    sub.textContent = `${dist}${r.address || r.displayName || ''}`;
    btn.append(title, sub);
    btn.addEventListener('click', () => startGuidanceTo(r));
    li.appendChild(btn);
    el.searchResults.appendChild(li);
  }
}

async function bootApp() {
  if (state.started) return;
  state.started = true;
  audio.unlock();
  audio.playCue('start');

  el.welcomeScreen.hidden = true;
  el.appShell.hidden = false;

  maps.initMap();
  maps.invalidateSize();
  maps.startCompass();
  maps.startGps();

  await Promise.allSettled([checkServerStatus(), startCameraSafe()]);

  // Auto-start Gemini Live immediately if key is configured!
  if (hasGeminiKey()) {
    await toggleGeminiLive();
  } else {
    await say(
      'مرحبا بيك في بصير. قول مثلا: وين راني، ولا ديني لأقرب فرماسي، ولا عبز على ماذا أمامي. إذا تحب نهدر معاك بصوت زفير والكاميرا المباشرة، زيد مفتاح Gemini في الإعدادات.',
      { listenAfter: true },
    );
  }
}

// Event Listeners
el.btnStartApp.addEventListener('click', bootApp);
el.btnLiveToggle.addEventListener('click', toggleGeminiLive);
el.btnRetryCamera.addEventListener('click', startCameraSafe);

el.btnFlipCamera.addEventListener('click', async () => {
  try {
    await camera.flip();
    el.cameraFallback.hidden = true;
    el.btnTorch.hidden = !camera.hasTorch();
    announce(camera.facingMode === 'environment' ? 'تم التبديل إلى الكاميرا الخلفية' : 'تم التبديل إلى الكاميرا الأمامية');
  } catch {
    announce('تعذر تبديل الكاميرا');
  }
});

el.btnTorch.addEventListener('click', async () => {
  const on = await camera.toggleTorch();
  el.btnTorch.setAttribute('aria-pressed', String(on));
  announce(on ? 'تم تشغيل الفلاش' : 'تم إطفاء الفلاش');
});

el.tabCamera.addEventListener('click', () => switchMobileView('camera'));
el.tabMap.addEventListener('click', () => switchMobileView('map'));
el.btnRecenter.addEventListener('click', () => {
  maps.recenter();
  announce('تم تمركز الخريطة على موقعك');
});

el.btnDescribe.addEventListener('click', () => handleDescribeScene());
el.btnWhere.addEventListener('click', handleWhereAmI);
el.btnRepeat.addEventListener('click', () => {
  const inst = maps.getCurrentInstruction();
  say(inst ? inst.text : state.lastSpokenText);
});
el.btnRepeatNav.addEventListener('click', () => {
  const inst = maps.getCurrentInstruction();
  if (inst) say(`${inst.text} ${inst.clockHint || ''}`);
});
el.btnStopNav.addEventListener('click', () => {
  maps.stopRoute();
  audio.playCue('stop');
  say('تم إيقاف التوجيه الصوتي.');
});
el.btnSimStep.addEventListener('click', () => {
  maps.simulateNextStep();
});

el.btnMic.addEventListener('click', () => {
  if (state.liveModeActive) {
    const currentlyMuted = liveClient.micStream?.getAudioTracks()?.[0]?.enabled === false;
    liveClient.setMuted(!currentlyMuted);
    announce(currentlyMuted ? 'تم تشغيل الميكروفون' : 'تم كتم الميكروفون مؤقتاً');
    return;
  }
  if (audio.isListening) {
    audio.stopListening();
    audio.playCue('stop');
    setOrbState('idle', 'جاهز للاستماع');
    return;
  }
  if (audio.isSpeaking) {
    audio.stopSpeaking();
  }
  startLocalVoiceTurn();
});

el.destForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = el.destInput.value.trim();
  if (!q) return;
  el.searchResults.innerHTML = '<li class="field-hint">جاري البحث عن الأماكن…</li>';
  try {
    const results = await maps.searchPlaces(q);
    renderSearchResults(results);
    if (results.length > 0) {
      announce(`تم العثور على ${results.length} نتائج. الأقرب ${results[0].name}.`);
    }
  } catch (err) {
    el.searchResults.innerHTML = `<li class="field-hint">${err?.message || 'تعذر البحث'}</li>`;
  }
});

for (const btn of document.querySelectorAll('.quick-place-btn')) {
  btn.addEventListener('click', async () => {
    const cat = btn.dataset.category;
    if (!maps.coords) {
      maps.setSimMode(true);
      el.chkSimMode.checked = true;
      announce('تم تفعيل الموقع التجريبي مؤقتاً لأن إشارة GPS غير متاحة.');
    }
    el.searchResults.innerHTML = `<li class="field-hint">جاري البحث عن أقرب ${cat}…</li>`;
    try {
      const results = await maps.findNearby(cat);
      renderSearchResults(results);
      if (results.length > 0) {
        announce(`وجدت ${results.length} نتائج لقسم ${cat}. الأقرب ${results[0].name}.`);
      }
    } catch (err) {
      el.searchResults.innerHTML = `<li class="field-hint">${err?.message || 'تعذر البحث'}</li>`;
    }
  });
}

el.speechRate.addEventListener('input', () => {
  const val = Number(el.speechRate.value);
  el.speechRateVal.textContent = val.toFixed(1);
  audio.speechRate = val;
});

el.settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  state.clientApiKey = el.apiKeyInput.value.trim();
  if (isAndroidNative() && window.BaseerNative?.saveApiKey) {
    try {
      window.BaseerNative.saveApiKey(state.clientApiKey);
    } catch {
      // ignore
    }
  }
  state.autoListen = el.chkAutoListen.checked;
  audio.hapticsEnabled = el.chkHaptics.checked;
  audio.speechRate = Number(el.speechRate.value);

  const simWanted = el.chkSimMode.checked;
  if (simWanted !== maps.simMode) {
    maps.setSimMode(simWanted);
    el.btnSimStep.hidden = !simWanted;
  }

  updateLiveToggleUI();
  el.settingsDialog.close();
  announce('تم حفظ الإعدادات بنجاح.');
});

// Keyboard shortcuts for effortless blind accessibility
document.addEventListener('keydown', (e) => {
  if (!state.started) return;
  if (e.target.matches('input, textarea, select')) return;
  if (el.destDialog.open || el.settingsDialog.open) return;

  const key = e.key.toLowerCase();
  if (e.code === 'Space') {
    e.preventDefault();
    el.btnMic.click();
  } else if (key === 'c') {
    handleDescribeScene();
  } else if (key === 'l') {
    handleWhereAmI();
  } else if (key === 'g') {
    el.destDialog.showModal();
  } else if (key === 'm') {
    const next = el.liveStage.dataset.mobileView === 'map' ? 'camera' : 'map';
    switchMobileView(next);
  } else if (key === 'r') {
    el.btnRepeat.click();
  } else if (key === 's' && maps.activeRoute) {
    el.btnStopNav.click();
  }
});

// Ensure returnValue is reset on close (Modern Web Guidance)
for (const d of [el.destDialog, el.settingsDialog]) {
  d.addEventListener('close', () => {
    d.returnValue = '';
  });
}
