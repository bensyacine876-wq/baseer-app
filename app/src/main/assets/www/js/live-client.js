// Real Gemini Live 1 (gemini-live-1) client using Live Interactions API over WebRTC
// Uses the official @google/genai web bundle served from /vendor/genai.mjs

import { createLiveSessionDirect, isAndroidNative } from './platform-api.js';

export class GeminiLiveClient {
  constructor({ audioElement, cameraManager, onToolCall, onTranscript, onStatus, onError }) {
    this.audioElement = audioElement;
    this.cameraManager = cameraManager;
    this.onToolCall = onToolCall;
    this.onTranscript = onTranscript;
    this.onStatus = onStatus;
    this.onError = onError;

    this.session = null;
    this.transport = null;
    this.micStream = null;
    this.interactionId = null;
    this.authToken = null;
    this.videoTimer = null;
    this.connected = false;
    this.running = false;
    this.clientApiKey = '';
  }

  async connect({ clientApiKey = '', locationContext = '', voice = 'Zephyr' } = {}) {
    this.clientApiKey = clientApiKey;
    this.onStatus?.('connecting', 'جاري الاتصال بـ Gemini Live بصوت زفير…');

    // 1. Create interaction and mint ephemeral interaction-scoped auth_token
    let data;
    if (isAndroidNative()) {
      data = await createLiveSessionDirect({ apiKey: clientApiKey, locationContext, voice });
    } else {
      const res = await fetch('/api/live/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientApiKey, locationContext, voice }),
      });
      data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'تعذر إنشاء جلسة Gemini Live.');
      }
    }

    this.interactionId = data.interactionId;
    this.authToken = data.authToken;

    // 2. Capture microphone audio (with echoCancellation/noiseSuppression/autoGainControl)
    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    // 3. Import official SDK web build bundled locally inside APK
    const { GoogleGenAI, InteractionWebRTCTransport } = await import('/vendor/genai.bundle.mjs');
    const clientAi = new GoogleGenAI({ apiKey: this.authToken, apiVersion: 'v1beta' });

    this.transport = new InteractionWebRTCTransport({
      mediaStream: this.micStream,
      audioElement: this.audioElement,
    });

    this.session = await clientAi.interactions.connect(
      this.interactionId,
      { transport: this.transport, api_version: 'v1beta' },
      { timeout_ms: 30000 },
    );

    this.connected = true;
    this.running = true;
    this.onStatus?.('listening', 'متصل بـ Gemini Live (صوت زفير) — اهدر درك');

    // 4. Stream camera frames at 1 FPS over DataChannel (capped <48 KiB JPEG)
    this.startVideoLoop();

    // 5. Receive loop with automatic reconnection handling
    this.consumeEvents(clientAi);
  }

  startVideoLoop() {
    this.stopVideoLoop();
    this.videoTimer = setInterval(() => {
      if (!this.connected || !this.session) return;
      if (!this.cameraManager?.isActive) return;
      const jpegB64 = this.cameraManager.captureJpegBase64(512, 42 * 1024);
      if (!jpegB64) return;
      this.session
        .send({
          event_type: 'input.video.append',
          data: jpegB64,
          mime_type: 'image/jpeg',
        })
        .catch(() => {});
    }, 1000);
  }

  stopVideoLoop() {
    if (this.videoTimer) {
      clearInterval(this.videoTimer);
      this.videoTimer = null;
    }
  }

  async consumeEvents(clientAi) {
    try {
      while (this.running && this.session) {
        for await (const event of this.session.receive()) {
          if (!this.running) break;

          const type = event.event_type;
          if (type === 'interaction.requires_reconnection') {
            this.onStatus?.('connecting', 'جاري إعادة الاتصال تلقائياً…');
            try {
              this.session.detach();
              this.session = await clientAi.interactions.connect(
                this.interactionId,
                { transport: this.transport, api_version: 'v1beta' },
                { timeout_ms: 30000 },
              );
              this.onStatus?.('listening', 'تمت إعادة الاتصال بنجاح');
              break; // restart receive loop on new session object
            } catch (err) {
              this.onError?.(err);
              await this.disconnect();
              return;
            }
          }

          if (type === 'output.transcript.delta' || type === 'output.transcript.start' || type === 'output.transcript.stop') {
            this.onTranscript?.({
              source: event.source || 'model',
              text: event.text || '',
              isFinal: event.transcription_type === 'final' || type === 'output.transcript.stop',
              type,
            });
          } else if (type === 'interaction.status_update') {
            if (event.status === 'idle') {
              this.onStatus?.('listening', 'جاهز للاستماع');
            } else if (event.status === 'in_progress') {
              this.onStatus?.('speaking', 'بصير يتحدث…');
            }
          } else if (type === 'output.interrupted') {
            this.onStatus?.('listening', 'أستمع إليك…');
          } else if (type === 'function_call') {
            const callId = event.call_id;
            const name = event.name;
            const args = event.arguments || {};
            this.onStatus?.('thinking', 'جاري تنفيذ الأمر على الخريطة…');
            try {
              const result = await this.onToolCall?.(name, args);
              await this.session.send({
                event_type: 'function_result',
                call_id: callId,
                name,
                is_error: false,
                result: typeof result === 'string' ? result : JSON.stringify(result),
              });
            } catch (err) {
              await this.session.send({
                event_type: 'function_result',
                call_id: callId,
                name,
                is_error: true,
                result: String(err?.message || 'فشل تنفيذ الأداة.'),
              });
            }
          } else if (type === 'error') {
            this.onError?.(new Error(event.error?.message || 'خطأ في جلسة Gemini Live.'));
          }
        }
      }
    } catch (err) {
      if (this.running) {
        this.onError?.(err);
      }
    } finally {
      if (this.running) {
        await this.disconnect();
      }
    }
  }

  async sendTextImmediate(text) {
    if (!this.connected || !this.session) return;
    await this.session.send({
      event_type: 'input',
      content: [{ type: 'text', text }],
      mode: 'immediate',
    });
  }

  setMuted(muted) {
    if (this.session?.transport?.setAudioEnabled) {
      this.session.transport.setAudioEnabled(!muted);
    } else if (this.micStream) {
      for (const t of this.micStream.getAudioTracks()) {
        t.enabled = !muted;
      }
    }
  }

  async disconnect() {
    this.running = false;
    this.connected = false;
    this.stopVideoLoop();

    try {
      if (this.session?.complete) {
        await this.session.complete();
      }
    } catch {
      // ignore close errors
    }
    this.session = null;

    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop();
      }
      this.micStream = null;
    }

    if (this.interactionId && this.authToken) {
      const id = this.interactionId;
      let token = this.authToken;
      this.interactionId = null;
      this.authToken = null;
      if (isAndroidNative()) {
        if (token.startsWith('auth_tokens/')) token = token.slice('auth_tokens/'.length);
        if (this.clientApiKey) {
          fetch(`https://generativelanguage.googleapis.com/v1beta/interactions/${id}/auth_tokens/${token}`, {
            method: 'DELETE',
            headers: { 'x-goog-api-key': this.clientApiKey },
          }).catch(() => {});
        }
      } else {
        fetch('/api/live/token/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ interactionId: id, authToken: token, clientApiKey: this.clientApiKey }),
        }).catch(() => {});
      }
    }

    this.onStatus?.('idle', 'الوضع المحلي');
  }
}
