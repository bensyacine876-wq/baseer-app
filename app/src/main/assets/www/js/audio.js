// Web Audio earcons, stereo directional cues, haptics, Arabic TTS & SpeechRecognition

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.speechRate = 1.0;
    this.hapticsEnabled = true;
    this.recognition = null;
    this.isListening = false;
    this.isSpeaking = false;
    this.selectedVoice = null;
    this._onVoicesChanged = () => this.pickArabicVoice();
    if ('speechSynthesis' in window) {
      this.pickArabicVoice();
      window.speechSynthesis.addEventListener('voiceschanged', this._onVoicesChanged);
    }
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  pickArabicVoice() {
    if (!('speechSynthesis' in window)) return;
    const voices = window.speechSynthesis.getVoices();
    const arVoices = voices.filter((v) => /^ar\b/i.test(v.lang));
    this.selectedVoice =
      arVoices.find((v) => /DZ|MA|TN|EG|SA|AE/i.test(v.lang)) || arVoices[0] || null;
  }

  vibrate(pattern) {
    if (!this.hapticsEnabled) return;
    if (window.BaseerNative?.vibrate) {
      try {
        window.BaseerNative.vibrate(JSON.stringify(Array.isArray(pattern) ? pattern : [pattern]));
        return;
      } catch {
        // fallback below
      }
    }
    if (typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // ignore unsupported vibration errors
      }
    }
  }

  /**
   * Play a gentle earcon or stereo directional beacon.
   * @param {'start'|'listen'|'stop'|'turn_left'|'turn_right'|'straight'|'arrive'|'alert'} kind
   */
  playCue(kind) {
    this.unlock();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const makeTone = (freq, startOffset, duration, panValue = 0, type = 'sine', gainPeak = 0.08) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

      osc.connect(gain);
      if (typeof this.ctx.createStereoPanner === 'function') {
        const panner = this.ctx.createStereoPanner();
        panner.pan.setValueAtTime(panValue, now + startOffset);
        gain.connect(panner);
        panner.connect(this.ctx.destination);
      } else {
        gain.connect(this.ctx.destination);
      }

      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    switch (kind) {
      case 'start':
        makeTone(440, 0, 0.14);
        makeTone(660, 0.12, 0.18);
        this.vibrate([40, 40, 40]);
        break;
      case 'listen':
        makeTone(520, 0, 0.1, 0, 'sine', 0.06);
        makeTone(700, 0.08, 0.12, 0, 'sine', 0.06);
        this.vibrate(25);
        break;
      case 'stop':
        makeTone(520, 0, 0.1, 0, 'sine', 0.05);
        makeTone(360, 0.09, 0.14, 0, 'sine', 0.05);
        this.vibrate(35);
        break;
      case 'turn_left':
        makeTone(580, 0, 0.13, -0.85, 'triangle', 0.1);
        makeTone(480, 0.15, 0.16, -0.95, 'triangle', 0.1);
        this.vibrate([70, 50, 70]);
        break;
      case 'turn_right':
        makeTone(480, 0, 0.13, 0.85, 'triangle', 0.1);
        makeTone(580, 0.15, 0.16, 0.95, 'triangle', 0.1);
        this.vibrate([120]);
        break;
      case 'straight':
        makeTone(540, 0, 0.14, 0, 'sine', 0.06);
        this.vibrate(30);
        break;
      case 'arrive':
        makeTone(523, 0, 0.14, 0, 'sine', 0.09);
        makeTone(659, 0.13, 0.14, 0, 'sine', 0.09);
        makeTone(784, 0.26, 0.28, 0, 'sine', 0.1);
        this.vibrate([80, 60, 80, 60, 140]);
        break;
      case 'alert':
        makeTone(320, 0, 0.16, 0, 'sawtooth', 0.04);
        makeTone(320, 0.2, 0.16, 0, 'sawtooth', 0.04);
        this.vibrate([100, 60, 100]);
        break;
      default:
        break;
    }
  }

  stopSpeaking() {
    if (window.BaseerNative?.stopSpeaking) {
      try {
        window.BaseerNative.stopSpeaking();
      } catch {
        // ignore
      }
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.isSpeaking = false;
  }

  /**
   * Speak Arabic text via native Android TTS or Web Speech API.
   * @param {string} text
   * @param {{ interrupt?: boolean, onStart?: () => void, onEnd?: () => void }} opts
   */
  speak(text, opts = {}) {
    const clean = String(text || '').trim();
    if (!clean) {
      opts.onEnd?.();
      return Promise.resolve();
    }

    if (window.BaseerNative?.speak) {
      return new Promise((resolve) => {
        this.isSpeaking = true;
        opts.onStart?.();
        const finish = () => {
          this.isSpeaking = false;
          opts.onEnd?.();
          resolve();
        };
        window.__baseerOnTtsDone = finish;
        try {
          window.BaseerNative.speak(clean, this.speechRate);
        } catch {
          finish();
        }
      });
    }

    if (!('speechSynthesis' in window)) {
      opts.onEnd?.();
      return Promise.resolve();
    }

    if (opts.interrupt !== false) {
      window.speechSynthesis.cancel();
    }

    return new Promise((resolve) => {
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = this.selectedVoice?.lang || 'ar-DZ';
      if (this.selectedVoice) utter.voice = this.selectedVoice;
      utter.rate = this.speechRate;
      utter.pitch = 1.0;

      utter.onstart = () => {
        this.isSpeaking = true;
        opts.onStart?.();
      };
      const done = () => {
        this.isSpeaking = false;
        opts.onEnd?.();
        resolve();
      };
      utter.onend = done;
      utter.onerror = done;

      try {
        window.speechSynthesis.speak(utter);
      } catch {
        done();
      }
    });
  }

  supportsRecognition() {
    return Boolean(window.BaseerNative?.startSpeechRecognition || window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  /**
   * Start listening for one Arabic voice utterance.
   * @param {{ onResult: (text: string) => void, onInterim?: (text: string) => void, onError?: (err: string) => void, onState?: (listening: boolean) => void }} handlers
   */
  startListening(handlers) {
    if (window.BaseerNative?.startSpeechRecognition) {
      this.stopListening();
      this.isListening = true;
      handlers.onState?.(true);
      window.__baseerOnSpeechPartial = (txt) => handlers.onInterim?.(String(txt || '').trim());
      window.__baseerOnSpeechResult = (txt) => {
        this.isListening = false;
        handlers.onState?.(false);
        handlers.onResult(String(txt || '').trim());
      };
      window.__baseerOnSpeechError = (err) => {
        this.isListening = false;
        handlers.onState?.(false);
        handlers.onError?.(String(err || 'unknown'));
      };
      try {
        window.BaseerNative.startSpeechRecognition();
        return true;
      } catch {
        this.isListening = false;
        handlers.onState?.(false);
        handlers.onError?.('start-failed');
        return false;
      }
    }

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      handlers.onError?.('unsupported');
      return false;
    }

    this.stopListening();

    const rec = new SR();
    rec.lang = 'ar-DZ';
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let handledFinal = false;

    rec.onstart = () => {
      this.isListening = true;
      handlers.onState?.(true);
    };

    rec.onresult = (event) => {
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          finalText += transcript;
        } else {
          interim += transcript;
        }
      }
      if (interim && handlers.onInterim) {
        handlers.onInterim(interim.trim());
      }
      if (finalText.trim() && !handledFinal) {
        handledFinal = true;
        handlers.onResult(finalText.trim());
      }
    };

    rec.onerror = (event) => {
      if (event.error === 'aborted' || event.error === 'no-speech') {
        handlers.onError?.(event.error);
        return;
      }
      handlers.onError?.(event.error || 'unknown');
    };

    rec.onend = () => {
      this.isListening = false;
      this.recognition = null;
      handlers.onState?.(false);
    };

    this.recognition = rec;
    try {
      rec.start();
      return true;
    } catch {
      this.isListening = false;
      this.recognition = null;
      handlers.onState?.(false);
      handlers.onError?.('start-failed');
      return false;
    }
  }

  stopListening() {
    if (window.BaseerNative?.stopSpeechRecognition) {
      try {
        window.BaseerNative.stopSpeechRecognition();
      } catch {
        // ignore
      }
    }
    if (this.recognition) {
      try {
        this.recognition.abort();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    this.isListening = false;
  }
}
