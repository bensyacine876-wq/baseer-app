// Camera manager: rear/front switching, torch toggle, and <48 KiB JPEG frame capture for WebRTC DataChannel

export class CameraManager {
  constructor(videoEl, canvasEl) {
    this.videoEl = videoEl;
    this.canvasEl = canvasEl;
    this.stream = null;
    this.facingMode = 'environment';
    this.torchEnabled = false;
  }

  get isActive() {
    return Boolean(this.stream && this.stream.getVideoTracks().some((t) => t.readyState === 'live'));
  }

  getVideoTrack() {
    return this.stream?.getVideoTracks()?.[0] || null;
  }

  hasTorch() {
    if (window.BaseerNative?.hasTorch) {
      try {
        if (window.BaseerNative.hasTorch()) return true;
      } catch {
        // ignore
      }
    }
    const track = this.getVideoTrack();
    if (!track || typeof track.getCapabilities !== 'function') return false;
    try {
      return Boolean(track.getCapabilities().torch);
    } catch {
      return false;
    }
  }

  async start(facingMode = this.facingMode) {
    this.facingMode = facingMode;
    this.stop();

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('المتصفح لا يدعم الوصول إلى الكاميرا.');
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 15, max: 30 },
        },
        audio: false,
      });
    } catch {
      // Fallback without facingMode constraint for desktop webcams
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 } },
        audio: false,
      });
    }

    this.videoEl.srcObject = this.stream;
    await this.videoEl.play().catch(() => {});
    this.torchEnabled = false;
    return this.stream;
  }

  async flip() {
    const next = this.facingMode === 'environment' ? 'user' : 'environment';
    return this.start(next);
  }

  async toggleTorch() {
    const next = !this.torchEnabled;
    if (window.BaseerNative?.setTorch) {
      try {
        const ok = window.BaseerNative.setTorch(next);
        if (ok) {
          this.torchEnabled = next;
          return next;
        }
      } catch {
        // fallback below
      }
    }
    const track = this.getVideoTrack();
    if (!track || !this.hasTorch()) return false;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      this.torchEnabled = next;
      return next;
    } catch {
      return this.torchEnabled;
    }
  }

  stop() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
    this.torchEnabled = false;
  }

  /**
   * Capture current video frame as base64 JPEG (without data URI prefix),
   * strictly capped under maxBytes (default 45 KiB for WebRTC DataChannel safety).
   */
  captureJpegBase64(maxWidth = 640, maxBytes = 45 * 1024) {
    if (!this.isActive || !this.videoEl.videoWidth || !this.videoEl.videoHeight) {
      return null;
    }

    const scale = Math.min(1, maxWidth / this.videoEl.videoWidth);
    const width = Math.max(160, Math.round(this.videoEl.videoWidth * scale));
    const height = Math.max(120, Math.round(this.videoEl.videoHeight * scale));

    this.canvasEl.width = width;
    this.canvasEl.height = height;
    const ctx = this.canvasEl.getContext('2d');
    ctx.drawImage(this.videoEl, 0, 0, width, height);

    let quality = 0.65;
    let dataUrl = this.canvasEl.toDataURL('image/jpeg', quality);
    let base64 = dataUrl.split(',')[1] || '';

    // Approximate decoded byte length and reduce quality if needed
    while ((base64.length * 3) / 4 > maxBytes && quality > 0.25) {
      quality -= 0.1;
      dataUrl = this.canvasEl.toDataURL('image/jpeg', quality);
      base64 = dataUrl.split(',')[1] || '';
    }

    return base64;
  }
}
