// Maps, GPS, Compass, OpenStreetMap geocoding, Overpass POI, OSRM walking routing & Arabic guidance
import {
  isAndroidNative,
  reverseGeocodeDirect,
  searchPlacesDirect,
  findNearbyDirect,
  routeDirect,
} from './platform-api.js';

const DEMO_START = { lat: 36.7729, lon: 3.0588, label: 'ساحة البريد المركزي، الجزائر الوسطى (وضع تجريبي)' };

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDegrees(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function cardinalArabic(deg) {
  if (!Number.isFinite(deg)) return 'غير محدد';
  const dirs = ['الشمال', 'الشمال الشرقي', 'الشرق', 'الجنوب الشرقي', 'الجنوب', 'الجنوب الغربي', 'الغرب', 'الشمال الغربي'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

export function relativeClockDirection(targetBearing, userHeading) {
  if (!Number.isFinite(targetBearing)) return '';
  if (!Number.isFinite(userHeading)) {
    return `باتجاه ${cardinalArabic(targetBearing)}`;
  }
  const diff = (((targetBearing - userHeading) % 360) + 360) % 360;
  const hour = Math.round(diff / 30) % 12 || 12;
  if (hour === 12) return 'مباشرة أمامك (الساعة 12)';
  if (hour === 6) return 'خلفك (الساعة 6)';
  if (hour >= 1 && hour <= 5) return `على يمينك (الساعة ${hour})`;
  return `على يسارك (الساعة ${hour})`;
}

export function formatDistanceArabic(meters) {
  const m = Math.round(meters || 0);
  if (m < 10) return 'بضع خطوات';
  if (m < 1000) return `${m} متراً`;
  const km = (m / 1000).toFixed(1).replace('.0', '');
  return `${km} كيلومتر`;
}

export function formatDurationArabic(seconds) {
  const mins = Math.max(1, Math.round((seconds || 0) / 60));
  if (mins === 1) return 'دقيقة واحدة';
  if (mins === 2) return 'دقيقتين';
  if (mins <= 10) return `${mins} دقائق`;
  return `${mins} دقيقة`;
}

export function translateStepArabic(step) {
  const road = step.name ? ` في ${step.name}` : '';
  const dist = step.distance > 0 ? formatDistanceArabic(step.distance) : '';
  const mod = step.modifier || '';
  const type = step.type || '';

  if (type === 'arrive') {
    return { text: 'لقد وصلت إلى وجهتك. تحسس محيطك بعنايتك.', arrow: 'arrive', cue: 'arrive' };
  }
  if (type === 'depart') {
    return {
      text: `ابدأ المشي${road}${dist ? ` لمسافة ${dist}` : ''}.`,
      arrow: 'straight',
      cue: 'straight',
    };
  }
  if (type === 'roundabout' || type === 'rotary') {
    return { text: `عند الدوار، تابع السير${road}${dist ? ` لمسافة ${dist}` : ''}.`, arrow: 'straight', cue: 'straight' };
  }

  let turnPhrase = 'تابع السير مباشرة';
  let arrow = 'straight';
  let cue = 'straight';

  if (mod === 'left') {
    turnPhrase = 'انعطف يساراً';
    arrow = 'left';
    cue = 'turn_left';
  } else if (mod === 'sharp left') {
    turnPhrase = 'انعطف انعطافاً حاداً إلى اليسار';
    arrow = 'left';
    cue = 'turn_left';
  } else if (mod === 'slight left') {
    turnPhrase = 'مل قليلاً إلى اليسار';
    arrow = 'slight-left';
    cue = 'turn_left';
  } else if (mod === 'right') {
    turnPhrase = 'انعطف يميناً';
    arrow = 'right';
    cue = 'turn_right';
  } else if (mod === 'sharp right') {
    turnPhrase = 'انعطف انعطافاً حاداً إلى اليمين';
    arrow = 'right';
    cue = 'turn_right';
  } else if (mod === 'slight right') {
    turnPhrase = 'مل قليلاً إلى اليمين';
    arrow = 'slight-right';
    cue = 'turn_right';
  } else if (mod === 'uturn') {
    turnPhrase = 'استدر للخلف';
    arrow = 'uturn';
    cue = 'alert';
  }

  return {
    text: `${turnPhrase}${road}${dist ? ` ثم سر ${dist}` : ''}.`,
    arrow,
    cue,
  };
}

export class NavigationMapManager {
  constructor({ mapContainerId, onLocationUpdate, onCompassUpdate, onRouteUpdate, onStepAdvance, onArrival }) {
    this.mapContainerId = mapContainerId;
    this.onLocationUpdate = onLocationUpdate;
    this.onCompassUpdate = onCompassUpdate;
    this.onRouteUpdate = onRouteUpdate;
    this.onStepAdvance = onStepAdvance;
    this.onArrival = onArrival;

    this.map = null;
    this.userMarker = null;
    this.destMarker = null;
    this.routeLine = null;
    this.accuracyCircle = null;

    this.watchId = null;
    this.simMode = false;
    this.coords = null; // { lat, lon, accuracy }
    this.heading = null;
    this.address = null;
    this.lastReverseAt = 0;

    this.activeRoute = null; // { destinationName, destination, distanceMeters, durationSeconds, geometry, steps, currentStepIdx }
  }

  initMap() {
    if (this.map || !window.L) return;
    this.map = window.L.map(this.mapContainerId, {
      zoomControl: true,
      attributionControl: true,
    }).setView([DEMO_START.lat, DEMO_START.lon], 15);

    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(this.map);
  }

  invalidateSize() {
    if (this.map) {
      setTimeout(() => this.map.invalidateSize(), 120);
    }
  }

  setSimMode(enabled) {
    this.simMode = Boolean(enabled);
    if (this.simMode) {
      this.stopGps();
      this.updatePosition(DEMO_START.lat, DEMO_START.lon, 10, true);
      this.heading = 0;
      this.onCompassUpdate?.(0, 'الشمال');
    } else {
      this.startGps();
    }
  }

  startCompass() {
    const handler = (event) => {
      let heading = null;
      if (typeof event.webkitCompassHeading === 'number') {
        heading = event.webkitCompassHeading;
      } else if (typeof event.alpha === 'number') {
        heading = (360 - event.alpha) % 360;
      }
      if (heading !== null && Number.isFinite(heading)) {
        this.heading = Math.round(heading);
        this.onCompassUpdate?.(this.heading, cardinalArabic(this.heading));
      }
    };

    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      DeviceOrientationEvent.requestPermission()
        .then((res) => {
          if (res === 'granted') {
            window.addEventListener('deviceorientation', handler, true);
          }
        })
        .catch(() => {});
    } else {
      window.addEventListener('deviceorientation', handler, true);
    }
  }

  startGps() {
    if (this.simMode) return;
    if (!navigator.geolocation) {
      this.onLocationUpdate?.({ error: 'المتصفح لا يدعم تحديد الموقع GPS.' });
      return;
    }

    this.stopGps();
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)) {
          this.heading = Math.round(pos.coords.heading);
          this.onCompassUpdate?.(this.heading, cardinalArabic(this.heading));
        }
        this.updatePosition(latitude, longitude, accuracy, false);
      },
      () => {
        if (!this.coords) {
          this.onLocationUpdate?.({
            error: 'تعذر الوصول إلى إشارة GPS. يمكنك تفعيل الموقع التجريبي من الإعدادات للتجربة.',
          });
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 4000,
        timeout: 12000,
      },
    );
  }

  stopGps() {
    if (this.watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
  }

  async updatePosition(lat, lon, accuracy = 15, isDemo = false) {
    this.coords = { lat, lon, accuracy, isDemo };

    if (this.map && window.L) {
      const latLng = [lat, lon];
      if (!this.userMarker) {
        this.userMarker = window.L.circleMarker(latLng, {
          radius: 10,
          color: '#0A0D12',
          weight: 3,
          fillColor: '#4CC9F0',
          fillOpacity: 1,
        })
          .addTo(this.map)
          .bindPopup('موقعك الحالي');
        this.accuracyCircle = window.L.circle(latLng, {
          radius: Math.min(accuracy || 20, 80),
          color: '#4CC9F0',
          weight: 1,
          fillOpacity: 0.12,
        }).addTo(this.map);
        this.map.setView(latLng, 16);
      } else {
        this.userMarker.setLatLng(latLng);
        this.accuracyCircle?.setLatLng(latLng).setRadius(Math.min(accuracy || 20, 80));
      }
    }

    // Reverse geocode sparingly (every 15 seconds or on first fix)
    const now = Date.now();
    if (!this.address || now - this.lastReverseAt > 15000 || isDemo) {
      this.lastReverseAt = now;
      await this.refreshAddress();
    }

    this.onLocationUpdate?.({
      lat,
      lon,
      accuracy,
      isDemo,
      address: this.address,
      label: this.formatShortLocation(),
    });

    if (this.activeRoute) {
      this.checkRouteProgress(lat, lon);
    }
  }

  recenter() {
    if (this.map && this.coords) {
      this.map.setView([this.coords.lat, this.coords.lon], 16, { animate: true });
    }
  }

  async refreshAddress() {
    if (!this.coords) return null;
    try {
      if (isAndroidNative()) {
        this.address = await reverseGeocodeDirect(this.coords.lat, this.coords.lon);
        return this.address;
      }
      const res = await fetch(`/api/map/reverse?lat=${this.coords.lat}&lon=${this.coords.lon}`);
      if (!res.ok) return null;
      const data = await res.json();
      this.address = data;
      return data;
    } catch {
      return null;
    }
  }

  formatShortLocation() {
    if (!this.coords) return 'جاري تحديد موقعك…';
    if (!this.address) {
      return this.coords.isDemo ? DEMO_START.label : `الموقع: ${this.coords.lat.toFixed(4)}, ${this.coords.lon.toFixed(4)}`;
    }
    const parts = [this.address.road, this.address.suburb, this.address.city].filter(Boolean);
    const unique = [...new Set(parts)];
    const text = unique.join('، ') || this.address.name || this.address.displayName;
    return this.coords.isDemo ? `${text} (موقع تجريبي)` : text;
  }

  async getFullLocationSummary() {
    if (!this.coords) {
      return 'مازال ما تحددش موقعك. تأكد باللي GPS راهو شغّال ولا فعّل الموقع التجريبي من الإعدادات.';
    }
    if (!this.address) {
      await this.refreshAddress();
    }
    const placeText = this.formatShortLocation();
    const headingText = Number.isFinite(this.heading)
      ? `وراك متوجه الآن نحو ${cardinalArabic(this.heading)}.`
      : '';
    return `راك الآن في ${placeText}. ${headingText}`.trim();
  }

  async searchPlaces(query) {
    if (isAndroidNative()) {
      return searchPlacesDirect(query, this.coords?.lat, this.coords?.lon);
    }
    const params = new URLSearchParams({ q: query });
    if (this.coords) {
      params.set('lat', String(this.coords.lat));
      params.set('lon', String(this.coords.lon));
    }
    const res = await fetch(`/api/map/search?${params.toString()}`);
    if (!res.ok) throw new Error('تعذر البحث في الخرائط.');
    const data = await res.json();
    return data.results || [];
  }

  async findNearby(category, radius = 1500) {
    if (!this.coords) {
      throw new Error('لم يتم تحديد موقعك بعد.');
    }
    if (isAndroidNative()) {
      return findNearbyDirect(this.coords.lat, this.coords.lon, category, radius);
    }
    const params = new URLSearchParams({
      lat: String(this.coords.lat),
      lon: String(this.coords.lon),
      category,
      radius: String(radius),
    });
    const res = await fetch(`/api/map/nearby?${params.toString()}`);
    if (!res.ok) throw new Error('تعذر البحث عن الأماكن القريبة.');
    const data = await res.json();
    return data.results || [];
  }

  async startRouteTo(destination) {
    if (!this.coords) {
      throw new Error('لم يتم تحديد موقعك الحالي بعد.');
    }
    let route;
    if (isAndroidNative()) {
      route = await routeDirect(this.coords.lat, this.coords.lon, destination.lat, destination.lon);
    } else {
      const params = new URLSearchParams({
        fromLat: String(this.coords.lat),
        fromLon: String(this.coords.lon),
        toLat: String(destination.lat),
        toLon: String(destination.lon),
      });
      const res = await fetch(`/api/map/route?${params.toString()}`);
      if (!res.ok) throw new Error('تعذر حساب مسار المشي.');
      route = await res.json();
    }

    const steps = (route.steps || []).map((s) => ({
      ...s,
      ar: translateStepArabic(s),
    }));

    this.activeRoute = {
      destinationName: destination.name || 'الوجهة المطلوبة',
      destination,
      distanceMeters: route.distanceMeters,
      durationSeconds: route.durationSeconds,
      geometry: route.geometry || [],
      steps,
      currentStepIdx: 0,
      fallbackDirectLine: Boolean(route.fallbackDirectLine),
    };

    if (this.map && window.L) {
      if (this.routeLine) this.map.removeLayer(this.routeLine);
      if (this.destMarker) this.map.removeLayer(this.destMarker);

      if (this.activeRoute.geometry.length > 0) {
        this.routeLine = window.L.polyline(this.activeRoute.geometry, {
          color: '#F5B700',
          weight: 6,
          opacity: 0.92,
        }).addTo(this.map);
      }

      this.destMarker = window.L.circleMarker([destination.lat, destination.lon], {
        radius: 10,
        color: '#0A0D12',
        weight: 3,
        fillColor: '#10D088',
        fillOpacity: 1,
      })
        .addTo(this.map)
        .bindPopup(this.activeRoute.destinationName);

      if (this.routeLine) {
        this.map.fitBounds(this.routeLine.getBounds(), { padding: [44, 44] });
      }
    }

    this.onRouteUpdate?.(this.activeRoute);
    return this.activeRoute;
  }

  stopRoute() {
    this.activeRoute = null;
    if (this.map) {
      if (this.routeLine) {
        this.map.removeLayer(this.routeLine);
        this.routeLine = null;
      }
      if (this.destMarker) {
        this.map.removeLayer(this.destMarker);
        this.destMarker = null;
      }
    }
    this.onRouteUpdate?.(null);
  }

  getCurrentInstruction() {
    if (!this.activeRoute) return null;
    const step = this.activeRoute.steps[this.activeRoute.currentStepIdx];
    if (!step) return null;
    const rel = relativeClockDirection(step.bearingAfter, this.heading);
    return {
      text: step.ar.text,
      arrow: step.ar.arrow,
      cue: step.ar.cue,
      clockHint: rel,
      remainingDistance: this.getRemainingDistance(),
      durationText: formatDurationArabic(this.getRemainingDistance() / 1.2),
      stepIndex: this.activeRoute.currentStepIdx,
      totalSteps: this.activeRoute.steps.length,
    };
  }

  getRemainingDistance() {
    if (!this.activeRoute || !this.coords) return 0;
    return Math.round(
      haversineMeters(
        this.coords.lat,
        this.coords.lon,
        this.activeRoute.destination.lat,
        this.activeRoute.destination.lon,
      ),
    );
  }

  checkRouteProgress(lat, lon) {
    if (!this.activeRoute) return;
    const destDist = haversineMeters(lat, lon, this.activeRoute.destination.lat, this.activeRoute.destination.lon);
    if (destDist <= 18) {
      const name = this.activeRoute.destinationName;
      this.stopRoute();
      this.onArrival?.(name);
      return;
    }

    const nextIdx = this.activeRoute.currentStepIdx + 1;
    const nextStep = this.activeRoute.steps[nextIdx];
    if (nextStep?.location) {
      const d = haversineMeters(lat, lon, nextStep.location.lat, nextStep.location.lon);
      if (d <= 22) {
        this.activeRoute.currentStepIdx = nextIdx;
        this.onStepAdvance?.(this.getCurrentInstruction());
      }
    }
  }

  /**
   * Indoor demo helper: advance simulated user smoothly to next turn on active route.
   */
  simulateNextStep() {
    if (!this.activeRoute) return null;
    const nextIdx = this.activeRoute.currentStepIdx + 1;
    const nextStep = this.activeRoute.steps[nextIdx];
    if (!nextStep) {
      const dest = this.activeRoute.destination;
      this.updatePosition(dest.lat, dest.lon, 5, true);
      return null;
    }
    this.activeRoute.currentStepIdx = nextIdx;
    if (nextStep.location) {
      this.coords = { lat: nextStep.location.lat, lon: nextStep.location.lon, accuracy: 8, isDemo: true };
      this.userMarker?.setLatLng([this.coords.lat, this.coords.lon]);
      this.map?.panTo([this.coords.lat, this.coords.lon]);
      if (Number.isFinite(nextStep.bearingAfter)) {
        this.heading = Math.round(nextStep.bearingAfter);
        this.onCompassUpdate?.(this.heading, cardinalArabic(this.heading));
      }
    }
    if (nextStep.type === 'arrive') {
      const name = this.activeRoute.destinationName;
      this.stopRoute();
      this.onArrival?.(name);
      return null;
    }
    const inst = this.getCurrentInstruction();
    this.onStepAdvance?.(inst);
    return inst;
  }
}
