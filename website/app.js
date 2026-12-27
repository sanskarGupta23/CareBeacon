// CareBeacon v6 — minimal cyberpunk caregiver view with a scroll journey through space.
// Replace all placeholder values in firebaseConfig below in your local copy before connecting.

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getDatabase,
  ref,
  onValue,
  query,
  orderByKey,
  limitToLast
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

const DEVICE_PATH = 'devices/device_001';
const DEFAULT_NICKNAME = 'Sanskar';
const STALE_THRESHOLD_MS = 90 * 1000;
const HISTORY_LIMIT = 200;
const firebaseConfig = {
  apiKey: 'PASTE_YOUR_FIREBASE_WEB_API_KEY_HERE',
  authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
  databaseURL: 'https://YOUR_PROJECT_ID-default-rtdb.YOUR_REGION.firebasedatabase.app',
  projectId: 'YOUR_PROJECT_ID',
  storageBucket: 'YOUR_PROJECT_ID.firebasestorage.app',
  messagingSenderId: 'YOUR_MESSAGING_SENDER_ID',
  appId: 'YOUR_FIREBASE_APP_ID',
  measurementId: 'YOUR_MEASUREMENT_ID'
};

// ---------------------------------------------------------------
// SITE CONFIG — footer links. These are PLACEHOLDERS: nothing is invented.
// Leave a value as '' and the footer shows a clearly marked CONFIG tag instead.
// ---------------------------------------------------------------
const SITE_CONFIG = {
  contactEmail: '',       // e.g. 'name@example.com'
  repositoryUrl: 'https://github.com/sanskarGupta23/CareBeacon',
  privacyPolicyUrl: '',   // full https:// URL of your privacy policy
  termsOfUseUrl: '',      // full https:// URL of your terms of use
  aboutUrl: '',           // optional: leave '' to use the built-in About dialog
  copyrightHolder: 'CareBeacon'  // name shown after the © symbol
};

const $ = (id) => document.getElementById(id);
let auth = null;
let database = null;
let unsubscribeFns = [];
let deviceSections = { profile: {}, status: {}, data: {}, gps: {}, location_history: {} };
let globe = null;
let globeReady = false;
let toastTimer = null;
let latestLocation = null;
let connectedUser = null;
let lastLocationKey = null;
let demoMode = false;
let demoTimer = null;
let demoTick = 0;
let demoUseCellFallback = false;
let demoHistory = [];

function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('visible'), 3200);
}

function greeting() {
  const hour = new Date().getHours();
  const label = hour < 12 ? 'Good morning,' : hour < 18 ? 'Good afternoon,' : 'Good evening,';
  $('greetingText').textContent = label;
  $('greetingName').textContent = DEFAULT_NICKNAME;
}

greeting();

function setDeviceStatus(state, message) {
  const button = $('connectButton');
  const led = $('statusLed');
  const pulse = document.querySelector('.status-pulse');
  const isOnline = state === 'DEVICE CONNECTED' || state === 'DEVICE ACTIVE';
  const isStale = state === 'DEVICE STALE';
  $('statusText').textContent = state;
  button.classList.toggle('connected', isOnline);
  button.classList.toggle('stale', isStale);
  led.classList.toggle('connected', isOnline);
  led.classList.toggle('stale', isStale);
  if (pulse) {
    pulse.classList.toggle('connected', isOnline);
    pulse.classList.toggle('stale', isStale);
  }
  $('heroDeviceStatus').textContent = message;

  const connectionValue = $('connectionValue');
  const connectionNote = $('connectionNote');
  const connectionCard = $('connectionCard');
  const rawLabel = state.replace('DEVICE ', '');
  const shortLabel = rawLabel.charAt(0) + rawLabel.slice(1).toLowerCase();
  if (connectionValue) connectionValue.textContent = demoMode ? `${shortLabel} (Demo)` : shortLabel;
  if (connectionNote) connectionNote.textContent = message;
  if (connectionCard) {
    connectionCard.classList.toggle('is-online', isOnline);
    connectionCard.classList.toggle('is-stale', isStale);
  }
  const diagram = $('linkDiagram');
  if (diagram) diagram.classList.toggle('is-live', isOnline);
  if (demoMode) document.title = '◐ CareBeacon · Demo mode';
  else if (isStale) document.title = '◐ CareBeacon · Device stale';
  else document.title = isOnline ? '● CareBeacon · Device active' : 'CareBeacon — Connected Care';
  const footerText = $('footerStatusText');
  if (footerText) {
    footerText.textContent = demoMode ? `Demo mode · ${rawLabel.toLowerCase()}` : `Device ${rawLabel.toLowerCase()}`;
    $('footerLed').classList.toggle('connected', isOnline);
    $('footerLed').classList.toggle('stale', isStale);
  }
}

function openModal() {
  $('firebaseModal').classList.add('open');
  $('firebaseModal').setAttribute('aria-hidden', 'false');
  $('emailInput').focus();
}

function closeModal() {
  $('firebaseModal').classList.remove('open');
  $('firebaseModal').setAttribute('aria-hidden', 'true');
  $('loginError').textContent = '';
}

function isPlaceholderConfigValue(value) {
  const s = String(value || '').trim();
  return !s || /PASTE_|YOUR_|REPLACE_/i.test(s);
}

function isFirebaseConfigured() {
  return !isPlaceholderConfigValue(firebaseConfig.apiKey)
    && !isPlaceholderConfigValue(firebaseConfig.authDomain)
    && !isPlaceholderConfigValue(firebaseConfig.databaseURL)
    && !isPlaceholderConfigValue(firebaseConfig.projectId)
    && /^https:\/\/.+firebasedatabase\.app|^https:\/\/.+firebaseio\.com/i.test(String(firebaseConfig.databaseURL || '').trim());
}

function pick(...values) {
  return values.find(value => value !== undefined && value !== null && value !== '');
}

function asDate(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return new Date(value < 1e12 ? value * 1000 : value);
  if (typeof value === 'string') {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && value.trim() !== '') return new Date(numeric < 1e12 ? numeric * 1000 : numeric);
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function freshness(value) {
  const date = asDate(value);
  if (!date) return 'NO LIVE DATA';
  const mins = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (mins < 1) return 'UPDATED JUST NOW';
  if (mins < 60) return `UPDATED ${mins} MIN AGO`;
  if (mins < 1440) return `UPDATED ${Math.floor(mins / 60)} HR AGO`;
  return `UPDATED ${Math.floor(mins / 1440)} DAYS AGO`;
}

function normalizeLocationEntry(entry, fallbackSource = 'GNSS', key = '') {
  if (!entry || typeof entry !== 'object') return null;
  const lat = Number(pick(entry.latitude, entry.lat, entry.location?.lat));
  const lng = Number(pick(entry.longitude, entry.lng, entry.lon, entry.location?.lng));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const rawSource = String(pick(entry.source, fallbackSource, 'GNSS')).trim();
  const source = rawSource.toLowerCase();
  const accuracy = Number(pick(entry.accuracy, entry.accuracy_m, entry.acc));
  const hdop = Number(pick(entry.hdop, entry.HDOP));
  const place = primitive(entry.place, entry.address, entry.location_name);
  const fallback = entry.fallback === true || String(entry.fallback).toLowerCase() === 'true';
  const timestamp = asDate(pick(entry.timestamp, entry.updated_at, entry.time));
  return {
    key: String(key || ''),
    lat,
    lng,
    source,
    rawSource: rawSource || 'GNSS',
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
    hdop: Number.isFinite(hdop) && hdop > 0 ? hdop : null,
    place: place ? String(place).trim() : '',
    fallback,
    timestamp
  };
}

function normalizeLocation(device) {
  const gps = device?.gps || {};
  const status = device?.status || {};
  return normalizeLocationEntry(gps, pick(status.location_source, 'GNSS'), 'current');
}

function normalizeLocationHistory(rawHistory) {
  if (!rawHistory || typeof rawHistory !== 'object') return [];
  const entries = Array.isArray(rawHistory)
    ? rawHistory.map((v, i) => [String(i), v])
    : Object.entries(rawHistory);
  const normalized = [];
  for (const [k, v] of entries) {
    const item = normalizeLocationEntry(v, 'GNSS', k);
    if (item) normalized.push(item);
  }
  normalized.sort((a, b) => {
    const ta = a.timestamp ? a.timestamp.getTime() : 0;
    const tb = b.timestamp ? b.timestamp.getTime() : 0;
    if (tb !== ta) return tb - ta;
    return b.key.localeCompare(a.key);
  });
  return normalized.slice(0, HISTORY_LIMIT);
}

function parseBatteryPercent(status) {
  const raw = num(primitive(status?.battery_percent, status?.battery_pct, status?.battery));
  return Number.isFinite(raw) && raw >= 0 && raw <= 100 ? raw : null;
}

function isDummySensorData(data) {
  if (!data || typeof data !== 'object') return false;
  const src = String(data.reading_source || '').trim().toUpperCase();
  const flag = data.test_mode === true || String(data.test_mode || '').trim().toLowerCase() === 'true';
  return flag || src === 'DUMMY_TEST';
}

function sensorNoteText(data, hasValue) {
  if (!hasValue) return demoMode ? 'Waiting for simulated reading' : 'Waiting for sensor reading';
  if (demoMode) return 'Simulated demo value (frontend-only)';
  if (isDummySensorData(data)) return 'Dummy test value (DUMMY_TEST)';
  const src = String(data?.reading_source || '').trim().toUpperCase();
  if (src === 'DHT22') return 'DHT22 sensor reading';
  return src ? `Reading source: ${src}` : 'Latest reading (source unspecified)';
}

function evaluateHeartbeatStatus(online, hasAnyUpdate, heartbeatDate) {
  if (!online) {
    return hasAnyUpdate
      ? { state: 'DEVICE CONNECTED', message: 'The wearable has reported in (currently offline flag).' }
      : { state: 'DEVICE OFFLINE', message: 'Firebase is connected; waiting for the wearable.' };
  }
  if (!heartbeatDate) {
    return {
      state: 'DEVICE STALE',
      message: 'Online flag is set, but no valid device heartbeat timestamp is available (> 90 s check).'
    };
  }
  const ageMs = Date.now() - heartbeatDate.getTime();
  if (ageMs > STALE_THRESHOLD_MS) {
    return {
      state: 'DEVICE STALE',
      message: `Last heartbeat ${relTime(heartbeatDate)} (> 90 s). Waiting for the next check-in.`
    };
  }
  return {
    state: 'DEVICE ACTIVE',
    message: demoMode
      ? 'Simulated wearable heartbeat is active inside demo mode.'
      : 'Your wearable is active and sending updates.'
  };
}

const EARTH_TEXTURE_URL = 'https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-night.jpg';
const EARTH_BUMP_URL = 'https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-topology.png';
const CAMERA_ALTITUDE = 1.75;

function initGlobe() {
  const container = $('globeViz');
  if (!container || typeof window.Globe !== 'function') {
    toast('The 3D globe could not load. Check your internet connection.');
    return;
  }

  try {
    const width = Math.max(300, container.clientWidth || 640);
    const height = Math.max(300, container.clientHeight || 540);

    globe = window.Globe()(container)
      .width(width)
      .height(height)
      .backgroundColor('rgba(0,0,0,0)')
      .globeImageUrl(EARTH_TEXTURE_URL)
      .bumpImageUrl(EARTH_BUMP_URL)
      .showAtmosphere(true)
      .atmosphereColor('#00cfff')
      .atmosphereAltitude(0.22)
      .showGraticules(false)
      .pointsData([])
      .pointLat('lat')
      .pointLng('lng')
      .pointColor('color')
      .pointAltitude(0.025)
      .pointRadius(0.34)
      .pointResolution(28)
      .pointsMerge(false)
      .ringsData([])
      .ringLat('lat')
      .ringLng('lng')
      .ringColor(d => t => {
        const base = d.color === '#ffba52' ? '255,186,82' : '0,234,255';
        return `rgba(${base},${Math.max(0, 0.75 * (1 - t))})`;
      })
      .ringMaxRadius(3.1)
      .ringPropagationSpeed(1.5)
      .ringRepeatPeriod(1700)
      .enablePointerInteraction(true)
      .onGlobeReady(() => {
        globeReady = true;
        enableGlobeRotation();
        if (latestLocation) plotLocation(latestLocation, true);
      });

    // Enhance the NASA Black Marble city-light texture without painting artificial points.
    const globeSurface = globe.globeMaterial();
    globeSurface.bumpScale = 5;
    globeSurface.shininess = 10;
    if (globeSurface.specular && typeof globeSurface.specular.set === 'function') {
      globeSurface.specular.set('#12304a');
    }

    globe.pointOfView({ lat: 18, lng: 8, altitude: CAMERA_ALTITUDE }, 0);
    enableGlobeRotation();
    window.addEventListener('resize', resizeGlobe, { passive: true });
  } catch (error) {
    console.error('Globe initialization failed:', error);
    toast('Could not initialize the 3D globe. Check the browser console.');
  }
}

function enableGlobeRotation() {
  if (!globe) return;
  try {
    const controls = globe.controls();
    controls.enabled = true;
    controls.enableRotate = true;
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.48;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.32;
    controls.minDistance = globe.camera().position.length();
    controls.maxDistance = globe.camera().position.length();
    controls.update();
  } catch (error) {
    console.warn('Could not enable globe rotation:', error);
  }
}

function resizeGlobe() {
  if (!globe) return;
  const container = $('globeViz');
  globe.width(Math.max(280, container.clientWidth || 640))
    .height(Math.max(280, container.clientHeight || 540));
}

function plotLocation(location, orient = false) {
  if (!globe || !globeReady || !location) return;
  const isCell = isCellSource(location.source);
  const color = isCell ? '#ffba52' : '#00eaff';
  const marker = [{ lat: location.lat, lng: location.lng, color }];
  globe.pointsData(marker).ringsData(marker);
  $('globeCaption').textContent = isCell ? 'LTE CELL ESTIMATE · DEVICE POSITION' : 'GNSS FIX · DEVICE POSITION';
  $('globeCaption').parentElement?.classList.toggle('cell', isCell);
  $('locationLegend').hidden = false;
  $('locationLegend').classList.toggle('cell', isCell);
  $('locationLegendText').textContent = isCell ? 'APPROXIMATE CELL LOCATION' : 'GNSS DEVICE LOCATION';

  // Keep the camera at a fixed distance; only rotate toward the new position.
  const key = `${location.lat.toFixed(3)}:${location.lng.toFixed(3)}`;
  if (orient && key !== lastLocationKey) {
    const controls = globe.controls();
    controls.autoRotate = false;
    globe.pointOfView({ lat: location.lat, lng: location.lng, altitude: CAMERA_ALTITUDE }, 1100);
    lastLocationKey = key;
    window.setTimeout(() => {
      if (globe) globe.controls().autoRotate = true;
    }, 1300);
  }
}

function renderLocation(location) {
  latestLocation = location;
  const badge = $('locBadge');
  const placeEl = $('locPlace');
  if (!location) {
    $('locationSourceValue').textContent = 'Awaiting a fix';
    $('locationNote').textContent = 'Waiting for location fix';
    $('globeCaption').textContent = 'GLOBAL VIEW · AWAITING LOCATION';
    $('globeCaption').parentElement?.classList.remove('cell');
    $('locationLegend').hidden = true;
    $('locationLegend').classList.remove('cell');
    badge.textContent = 'No fix yet';
    badge.className = 'source-badge';
    $('locCoords').textContent = 'No coordinates received yet';
    placeEl.textContent = '';
    placeEl.hidden = true;
    $('locMethod').textContent = '—';
    $('locAccuracy').textContent = '—';
    $('viewOnEarth').disabled = true;
    $('copyCoords').disabled = true;
    const maps = $('openMaps'); maps.removeAttribute('href'); maps.setAttribute('aria-disabled', 'true');
    live.locTime = null;
    renderLens(null);
    refreshTimes();
    if (globe && globeReady) globe.pointsData([]).ringsData([]);
    return;
  }

  const isCell = isCellSource(location.source);
  const methodLabel = isCell
    ? (location.fallback
      ? `LTE cell-tower fallback · ${location.rawSource} (approximate)`
      : `LTE cell-tower estimate · ${location.rawSource} (approximate)`)
    : `Satellite positioning (${location.rawSource.toUpperCase()})`;
  const accuracyLabel = location.accuracy !== null
    ? `± ${formatDistance(location.accuracy)}`
    : (location.hdop !== null ? `HDOP ${location.hdop.toFixed(1)}` : 'Not reported');

  $('locationSourceValue').textContent = isCell ? 'LTE cell estimate' : 'GNSS fix';
  $('locationNote').textContent = isCell
    ? 'Approximate tower position — not a satellite fix'
    : 'Satellite position from GNSS receiver';
  badge.textContent = isCell ? 'CELL · approximate' : 'GNSS fix';
  badge.className = `source-badge ${isCell ? 'cell' : 'gps'}`;
  $('locCoords').textContent = formatCoords(location.lat, location.lng);
  if (location.place) {
    placeEl.textContent = location.place;
    placeEl.hidden = false;
  } else {
    placeEl.textContent = '';
    placeEl.hidden = true;
  }
  $('locMethod').textContent = methodLabel;
  $('locAccuracy').textContent = accuracyLabel;
  $('viewOnEarth').disabled = false;
  $('copyCoords').disabled = false;
  const maps = $('openMaps');
  maps.href = `https://www.google.com/maps?q=${location.lat.toFixed(6)},${location.lng.toFixed(6)}`;
  maps.target = '_blank'; maps.rel = 'noopener noreferrer'; maps.setAttribute('aria-disabled', 'false');
  live.locTime = location.timestamp;
  renderLens(location);
  refreshTimes();
  plotLocation(location, true);
}

function renderProfile(profile, status) {
  const name = primitive(profile?.name);
  const place = primitive(profile?.registered_place);
  const contact = primitive(profile?.emergency_contact);
  const powerSource = primitive(status?.power_source, profile?.power_source);
  const batteryPct = parseBatteryPercent(status);

  $('wearerName').textContent = name ? String(name) : 'Not configured';
  $('wearerPlace').textContent = place ? String(place) : 'Not configured';
  $('wearerContact').textContent = contact ? String(contact) : 'Not configured';

  const powerParts = [];
  if (powerSource) powerParts.push(String(powerSource));
  if (batteryPct !== null) powerParts.push(`${Math.round(batteryPct)}% battery`);
  $('wearerPower').textContent = powerParts.length ? powerParts.join(' · ') : 'Not reported';
}

/* ---------- v6 helpers ---------- */
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const num = (v) => (v === undefined || v === null || v === '' ? NaN : Number(v));
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const SVG_NS = 'http://www.w3.org/2000/svg';

const live = {
  tempHist: [], humHist: [], sensorKey: null, locKey: null, online: null, netStatus: null,
  firstSnapshot: true, updatedAt: null, locTime: null, receivedAt: null, fbAt: null,
  heartbeatAt: null, hasAnyUpdate: false, locationHistory: []
};
const activity = [];
const activityKeys = new Set();

function isCellSource(source) { return /cell|tower|lte|unwired/.test(String(source)); }

// Ignore obviously invalid device clocks (e.g. milliseconds since boot).
function deviceDate(value) {
  const date = value instanceof Date ? value : asDate(value);
  return date && date.getFullYear() >= 2020 ? date : null;
}

function relTime(date) {
  const s = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s} sec ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

function clockTime(date) {
  return date.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatCoords(lat, lng) {
  return `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? 'E' : 'W'}`;
}

function formatDistance(meters) {
  return meters >= 1000 ? `${(meters / 1000).toFixed(meters >= 10000 ? 0 : 1)} km` : `${Math.round(meters)} m`;
}

function animateNumber(el, to, decimals = 1, duration = 900) {
  const prev = parseFloat(el.dataset.value);
  el.dataset.value = String(to);
  cancelAnimationFrame(el._raf);
  const changed = !Number.isFinite(prev) || prev !== to;
  if (!changed) { el.textContent = to.toFixed(decimals); return false; }
  if (!Number.isFinite(prev) || reduceMotion) { el.textContent = to.toFixed(decimals); return true; }
  const t0 = performance.now();
  const step = (now) => {
    const t = clamp((now - t0) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = (prev + (to - prev) * eased).toFixed(decimals);
    if (t < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
  return true;
}

function pulsePanel(panel) {
  panel.classList.remove('updated');
  void panel.offsetWidth;
  panel.classList.add('updated');
  clearTimeout(panel._pulse);
  panel._pulse = setTimeout(() => panel.classList.remove('updated'), 1400);
}

const METRICS = {
  temp: { value: 'temperatureValue', note: 'temperatureNote', gauge: 'tempGauge', chip: 'tempChip', panel: 'tempPanel', spark: 'tempSpark', sparkNote: 'tempSparkNote', min: 0, max: 50, unit: '°C' },
  hum: { value: 'humidityValue', note: 'humidityNote', gauge: 'humGauge', chip: 'humChip', panel: 'humPanel', spark: 'humSpark', sparkNote: 'humSparkNote', min: 0, max: 100, unit: '%' }
};

function renderSpark(m, hist) {
  const line = $(m.spark);
  line.closest('svg').toggleAttribute('hidden', hist.length < 2);
  if (hist.length < 2) {
    line.setAttribute('points', '');
    $(m.sparkNote).textContent = 'Trend appears after two readings';
    return;
  }
  const values = hist.map(h => h.v);
  const lo = Math.min(...values), hi = Math.max(...values);
  const span = hi - lo || 1;
  line.setAttribute('points', hist.map((h, i) => `${((i / (hist.length - 1)) * 120).toFixed(1)},${(27 - ((h.v - lo) / span) * 24).toFixed(1)}`).join(' '));
  $(m.sparkNote).textContent = `${hist.length} readings this session · ${lo.toFixed(1)}–${hi.toFixed(1)} ${m.unit}`;
}

function renderMetric(m, value, hist, online, { isDummy = false, isStale = false, noteText = '' } = {}) {
  const panel = $(m.panel);
  const chip = $(m.chip);
  if (Number.isFinite(value)) {
    const changed = animateNumber($(m.value), value, 1);
    $(m.gauge).style.strokeDashoffset = String(100 - clamp((value - m.min) / (m.max - m.min)) * 100);
    panel.classList.add('has-value');
    $(m.note).textContent = noteText || 'Latest reading';
    if (demoMode) {
      chip.textContent = 'Demo data';
      chip.className = 'chip demo';
    } else if (isDummy) {
      chip.textContent = 'Dummy test';
      chip.className = 'chip demo';
    } else if (online && !isStale) {
      chip.textContent = 'Live';
      chip.className = 'chip live';
    } else if (isStale) {
      chip.textContent = 'Stale (>90s)';
      chip.className = 'chip stale';
    } else {
      chip.textContent = 'Last reading';
      chip.className = 'chip stale';
    }
    if (changed) pulsePanel(panel);
  } else {
    cancelAnimationFrame($(m.value)._raf);
    $(m.value).textContent = '—';
    $(m.value).dataset.value = '';
    $(m.gauge).style.strokeDashoffset = '100';
    panel.classList.remove('has-value');
    $(m.note).textContent = noteText || 'Waiting for sensor reading';
    chip.textContent = 'Waiting';
    chip.className = 'chip';
  }
  renderSpark(m, hist);
}

/* ---------- Network + signal parsing (only what the device actually reports) ---------- */
function primitive(...values) { return values.find(v => v !== undefined && v !== null && v !== '' && typeof v !== 'object'); }

function parseNetwork(device) {
  const src = { ...(device?.status || {}), ...(device?.network || {}) };
  const raw = primitive(src.lte_status, src.network_status, src.registration, src.lte, src.network);
  const tech = primitive(src.network_type, src.rat, src.access_technology);
  const operator = primitive(src.operator, src.carrier);
  const detailParts = [tech && String(tech).toUpperCase(), operator && String(operator)].filter(Boolean);

  if (raw === undefined) {
    return { text: 'Not reported', tone: 'none', detail: detailParts.join(' · ') || 'The wearable has not sent LTE status.' };
  }
  let text, tone;
  if (typeof raw === 'boolean' || /^(true|false)$/i.test(String(raw))) {
    const ok = raw === true || String(raw).toLowerCase() === 'true';
    text = ok ? 'Connected' : 'Disconnected';
    tone = ok ? 'good' : 'bad';
  } else {
    const s = String(raw).toLowerCase();
    text = String(raw).replace(/[_-]+/g, ' ').trim();
    text = text.charAt(0).toUpperCase() + text.slice(1);
    if (/denied|disconnected|offline|lost|no (service|network)|unregistered|not registered/.test(s)) tone = 'bad';
    else if (/search|connecting|pending|unknown|idle/.test(s)) tone = 'warn';
    else if (/regist|home|roam|connected|online|attached|ok|ready/.test(s)) tone = 'good';
    else tone = 'none';
  }
  return { text, tone, detail: detailParts.join(' · ') || 'Reported by the wearable' };
}

function parseSignal(device) {
  const src = { ...(device?.status || {}), ...(device?.network || {}) };
  let dbm = NaN, csq = NaN, pct = NaN;
  const d = num(primitive(src.signal_dbm, src.rssi_dbm));
  if (Number.isFinite(d)) dbm = d;
  const c = num(src.csq);
  if (Number.isFinite(c) && c >= 0 && c <= 31) csq = c;
  const r = num(src.rssi);
  if (Number.isFinite(r)) {
    if (r < 0) dbm = Number.isFinite(dbm) ? dbm : r;
    else if (r <= 31 && !Number.isFinite(csq)) csq = r;
  }
  const s = num(src.signal_strength);
  if (Number.isFinite(s)) { if (s < 0) dbm = Number.isFinite(dbm) ? dbm : s; else if (s <= 100) pct = s; }
  const p = num(src.signal_percent);
  if (Number.isFinite(p) && p >= 0 && p <= 100) pct = p;
  if (!Number.isFinite(dbm) && Number.isFinite(csq)) dbm = -113 + 2 * csq;

  let bars = null, text = '—', extra = '';
  if (Number.isFinite(dbm)) {
    bars = dbm >= -65 ? 5 : dbm >= -75 ? 4 : dbm >= -85 ? 3 : dbm >= -95 ? 2 : dbm >= -105 ? 1 : 0;
    text = `${Math.round(dbm)} dBm`;
    if (Number.isFinite(csq)) extra = ` · CSQ ${csq}`;
  } else if (Number.isFinite(pct)) {
    bars = Math.round(pct / 20);
    text = `${Math.round(pct)}%`;
  }
  if (bars === null) return { bars: 0, text: '—', label: 'Not reported' };
  const label = ['No signal', 'Very weak', 'Weak', 'Fair', 'Good', 'Excellent'][bars];
  return { bars, text, label: label + extra };
}

function renderNetwork(net) {
  $('netStatus').textContent = net.text;
  $('netDetail').textContent = net.detail;
  const tile = $('tileNetwork');
  tile.classList.remove('tone-good', 'tone-warn', 'tone-bad');
  if (net.tone !== 'none') tile.classList.add(`tone-${net.tone}`);
}

function renderSignal(sig) {
  const bars = $('sigBars');
  [...bars.children].forEach((bar, i) => bar.classList.toggle('on', i < sig.bars));
  bars.classList.toggle('weak', sig.bars > 0 && sig.bars <= 2);
  $('signalValue').textContent = sig.text;
  $('signalLabel').textContent = sig.label;
}

/* ---------- Location lens (orthographic grid centred on the latest fix) ---------- */
let lensKey = null;
let landRings = null;

// Decode a (quantised) TopoJSON land layer into plain [lng, lat] rings.
function decodeTopoRings(topo) {
  const tf = topo.transform;
  const arcs = topo.arcs.map(arc => {
    let x = 0, y = 0;
    return arc.map(([a, b]) => {
      if (tf) { x += a; y += b; return [x * tf.scale[0] + tf.translate[0], y * tf.scale[1] + tf.translate[1]]; }
      return [a, b];
    });
  });
  const arcPoints = (i) => (i >= 0 ? arcs[i] : arcs[~i].slice().reverse());
  const ringFrom = (idxs) => {
    const pts = [];
    idxs.forEach(i => { const a = arcPoints(i); for (let k = pts.length ? 1 : 0; k < a.length; k++) pts.push(a[k]); });
    return pts;
  };
  const rings = [];
  const obj = topo.objects.land || Object.values(topo.objects)[0];
  const geoms = obj.type === 'GeometryCollection' ? obj.geometries : [obj];
  for (const g of geoms) {
    if (g.type === 'Polygon') g.arcs.forEach(ring => rings.push(ringFrom(ring)));
    else if (g.type === 'MultiPolygon') g.arcs.forEach(poly => poly.forEach(ring => rings.push(ringFrom(ring))));
  }
  return rings;
}

function loadLand() {
  fetch('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-110m.json')
    .then(res => (res.ok ? res.json() : Promise.reject(new Error('land data unavailable'))))
    .then(topo => { landRings = decodeTopoRings(topo); lensKey = null; renderLens(latestLocation); })
    .catch(() => { /* the lens simply keeps its grid-only look */ });
}

function renderLens(location) {
  const lat0 = location ? location.lat : 18;
  const lng0 = location ? location.lng : 8;
  const marker = $('lensMarker');
  marker.style.display = location ? '' : 'none';
  marker.classList.toggle('cell', !!location && isCellSource(location.source));
  $('lensWait').style.display = location ? 'none' : '';
  const key = `${lat0.toFixed(2)}:${lng0.toFixed(2)}`;
  if (key === lensKey) return;
  lensKey = key;

  const R = 140, cx = 160, cy = 160, rad = Math.PI / 180;
  const p0 = lat0 * rad, l0 = lng0 * rad;
  const project = (lat, lng) => {
    const p = lat * rad, l = lng * rad - l0;
    const cosc = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l);
    if (cosc < 0) return null;
    return [cx + R * Math.cos(p) * Math.sin(l), cy - R * (Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l))];
  };
  const toPath = (points) => {
    let d = '', pen = false;
    for (const pt of points) {
      if (!pt) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  const grid = $('lensGrid');
  grid.replaceChildren();
  const add = (d, cls) => {
    if (!d) return;
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    if (cls) path.setAttribute('class', cls);
    grid.appendChild(path);
  };
  for (let lat = -75; lat <= 75; lat += 15) {
    const pts = [];
    for (let lng = -180; lng <= 180; lng += 4) pts.push(project(lat, lng));
    add(toPath(pts), lat === 0 ? 'eq' : '');
  }
  for (let lng = -180; lng < 180; lng += 15) {
    const pts = [];
    for (let lat = -90; lat <= 90; lat += 4) pts.push(project(lat, lng));
    add(toPath(pts), '');
  }

  const landLayer = $('lensLand');
  landLayer.replaceChildren();
  if (landRings) {
    let d = '';
    for (const ring of landRings) {
      let anyVisible = false;
      const pts = ring.map(([lng, lat]) => {
        const p = lat * rad, l = lng * rad - l0;
        const cosc = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l);
        let x = R * Math.cos(p) * Math.sin(l);
        let y = R * (Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l));
        if (cosc >= 0) anyVisible = true;
        else { const m = Math.hypot(x, y) || 1; x = (x / m) * R; y = (y / m) * R; }
        return `${(cx + x).toFixed(1)} ${(cy - y).toFixed(1)}`;
      });
      if (anyVisible && pts.length > 2) d += `M${pts.join('L')}Z`;
    }
    if (d) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      landLayer.appendChild(path);
    }
  }
}

/* ---------- Activity timeline (real events only) ---------- */
const ACTIVITY_ICONS = { location: '⌖', connection: '⌁', sensor: '◈' };
let activityFilter = 'all';

function logActivity(type, title, detail, date, basis, origin = 'SESSION_TIMELINE') {
  const key = `${origin}|${type}|${title}|${detail}|${date.getTime()}`;
  if (activityKeys.has(key)) return null;
  activityKeys.add(key);
  const item = { type, title, detail, date, basis, origin, key };
  activity.push(item);
  activity.sort((a, b) => b.date - a.date);
  if (activity.length > 60) { const removed = activity.pop(); activityKeys.delete(removed.key); }
  return item;
}

function historyItemToRow(h) {
  const isCell = isCellSource(h.source);
  const d = deviceDate(h.timestamp);
  const accPart = h.accuracy !== null
    ? `± ${formatDistance(h.accuracy)}`
    : (h.hdop !== null ? `HDOP ${h.hdop.toFixed(1)}` : '');
  const parts = [formatCoords(h.lat, h.lng)];
  if (accPart) parts.push(accPart);
  if (h.place) parts.push(h.place);
  if (isCell) parts.push('approximate');
  return {
    origin: 'LOCATION_HISTORY',
    type: 'location',
    title: isCell ? 'Stored cell estimate' : 'Stored GNSS fix',
    detail: parts.join(' · '),
    date: d,
    basis: d ? 'device' : 'seen',
    source: h.rawSource,
    lat: h.lat,
    lng: h.lng,
    accuracy: h.accuracy,
    hdop: h.hdop,
    place: h.place,
    key: `HIST|${h.key}|${h.lat.toFixed(5)}|${h.lng.toFixed(5)}`
  };
}

function renderActivity(newKeys = new Set()) {
  const list = $('activityList');
  list.replaceChildren();

  const histRows = live.locationHistory.map(historyItemToRow);
  const combined = [...activity.map(a => ({ ...a, origin: a.origin || 'SESSION_TIMELINE' })), ...histRows];
  combined.sort((a, b) => (b.date ? b.date.getTime() : 0) - (a.date ? a.date.getTime() : 0));

  const counts = { all: combined.length, location: 0, connection: 0, sensor: 0 };
  combined.forEach(a => { counts[a.type] += 1; });
  Object.keys(counts).forEach(k => { $(`cnt-${k}`).textContent = String(counts[k]); });

  const histSummary = $('historySummary');
  if (histSummary) {
    const hCount = live.locationHistory.length;
    histSummary.textContent = hCount
      ? `Stored history: ${hCount} record${hCount === 1 ? '' : 's'} · Session: ${activity.length}`
      : `Stored history: 0 records · Session: ${activity.length}`;
  }

  $('exportActivity').disabled = combined.length === 0;
  $('activityEmpty').textContent = combined.length
    ? 'No events of this type yet.'
    : 'No activity yet. Location updates, connection changes and sensor readings appear here as the wearable reports them.';

  for (const item of combined.slice(0, 80)) {
    if (activityFilter !== 'all' && item.type !== activityFilter) continue;
    const li = document.createElement('li');
    if (newKeys.has(item.key)) li.className = 'is-new';
    const icon = document.createElement('span');
    icon.className = `tl-icon ${item.type}`;
    icon.textContent = ACTIVITY_ICONS[item.type];
    icon.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'tl-title';
    title.textContent = item.title;
    const originTag = document.createElement('span');
    originTag.className = `tl-origin ${item.origin === 'LOCATION_HISTORY' ? 'history' : 'session'}`;
    originTag.textContent = item.origin === 'LOCATION_HISTORY' ? 'LOCATION HISTORY' : 'THIS SESSION';
    title.appendChild(originTag);
    const detail = document.createElement('div');
    detail.className = 'tl-detail';
    detail.textContent = item.detail;
    body.append(title, detail);
    const time = document.createElement('div');
    time.className = 'tl-time';
    if (item.date) {
      const rel = document.createElement('b');
      rel.dataset.ts = String(item.date.getTime());
      rel.textContent = relTime(item.date);
      const mark = document.createElement('i');
      if (item.basis === 'seen') mark.className = 'seen';
      time.append(rel, mark, document.createTextNode(clockTime(item.date)));
    } else {
      time.append(document.createTextNode('No timestamp'));
    }
    li.append(icon, body, time);
    list.appendChild(li);
  }
  $('activityFoot').hidden = combined.length === 0;
}

function buildCsvContent() {
  const esc = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const header = ['record_origin', 'time_iso', 'time_source', 'type', 'source', 'latitude', 'longitude', 'accuracy_m', 'hdop', 'place', 'title', 'detail'];
  const histRows = live.locationHistory.map(h => {
    const isCell = isCellSource(h.source);
    const d = deviceDate(h.timestamp);
    return [
      'LOCATION_HISTORY',
      d ? d.toISOString() : '',
      d ? 'device' : 'missing',
      'location',
      h.rawSource,
      h.lat.toFixed(6),
      h.lng.toFixed(6),
      h.accuracy !== null ? String(Math.round(h.accuracy)) : '',
      h.hdop !== null ? h.hdop.toFixed(2) : '',
      h.place || '',
      isCell ? 'Stored cell estimate' : 'Stored GNSS fix',
      h.fallback ? 'LTE cell-tower fallback' : (isCell ? 'Approximate cell-tower estimate' : 'GNSS satellite fix')
    ];
  });
  const sessionRows = activity.map(a => [
    'SESSION_TIMELINE',
    a.date.toISOString(),
    a.basis === 'device' ? 'device' : 'seen_by_dashboard',
    a.type,
    a.source || '',
    a.lat !== undefined ? a.lat.toFixed(6) : '',
    a.lng !== undefined ? a.lng.toFixed(6) : '',
    a.accuracy !== undefined && a.accuracy !== null ? String(Math.round(a.accuracy)) : '',
    a.hdop !== undefined && a.hdop !== null ? a.hdop.toFixed(2) : '',
    a.place || '',
    a.title,
    a.detail
  ]);
  return [header, ...histRows, ...sessionRows].map(row => row.map(esc).join(',')).join('\r\n');
}

function exportActivityCsv() {
  if (!activity.length && !live.locationHistory.length) return;
  const csv = buildCsvContent();
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  const tag = demoMode ? 'demo-' : '';
  link.download = `carebeacon-${tag}history-and-activity-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setupActivityTools() {
  document.querySelectorAll('.filter').forEach(btn => btn.addEventListener('click', () => {
    activityFilter = btn.dataset.filter;
    document.querySelectorAll('.filter').forEach(b => { const on = b === btn; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    renderActivity();
  }));
  $('exportActivity').addEventListener('click', exportActivityCsv);
}

function trackActivity({ temperature, humidity, updatedAt, location, online, net, lastSeen, hasData, isDummySensor, readingSource }) {
  if (!hasData) return;
  const now = new Date();
  const fresh = new Set();
  const first = live.firstSnapshot;
  live.firstSnapshot = false;
  const add = (...args) => { const item = logActivity(...args); if (item && !first) fresh.add(item.key); };

  const dUpdated = deviceDate(updatedAt);
  if (Number.isFinite(temperature) || Number.isFinite(humidity)) {
    const key = `${updatedAt}|${temperature}|${humidity}|${readingSource}`;
    if (key !== live.sensorKey) {
      live.sensorKey = key;
      const t = dUpdated || now;
      if (Number.isFinite(temperature)) { live.tempHist.push({ v: temperature, t }); if (live.tempHist.length > 40) live.tempHist.shift(); }
      if (Number.isFinite(humidity)) { live.humHist.push({ v: humidity, t }); if (live.humHist.length > 40) live.humHist.shift(); }
      const parts = [];
      if (Number.isFinite(temperature)) parts.push(`${temperature.toFixed(1)} °C`);
      if (Number.isFinite(humidity)) parts.push(`${humidity.toFixed(1)} % humidity`);
      if (demoMode) parts.push('simulated demo data');
      else if (isDummySensor) parts.push('DUMMY_TEST (not a sensor reading)');
      else if (readingSource) parts.push(readingSource);
      const label = demoMode
        ? 'Simulated reading'
        : (isDummySensor ? 'Dummy test reading' : 'Sensor reading');
      add('sensor', label, parts.join(' · ') + (dUpdated ? '' : ' · no device timestamp'), t, dUpdated ? 'device' : 'seen');
    }
  }

  if (location) {
    const key = `${location.lat.toFixed(5)}|${location.lng.toFixed(5)}|${location.timestamp ? location.timestamp.getTime() : ''}|${location.source}`;
    if (key !== live.locKey) {
      live.locKey = key;
      const isCell = isCellSource(location.source);
      const acc = location.accuracy !== null
        ? ` · ± ${formatDistance(location.accuracy)}`
        : (location.hdop !== null ? ` · HDOP ${location.hdop.toFixed(1)}` : '');
      const place = location.place ? ` · ${location.place}` : '';
      const t = location.timestamp && deviceDate(location.timestamp) ? location.timestamp : now;
      const item = logActivity(
        'location',
        isCell ? 'Location estimate · LTE cell tower' : 'Location fix · GNSS',
        formatCoords(location.lat, location.lng) + acc + place + (isCell ? ' · approximate' : ''),
        t,
        location.timestamp ? 'device' : 'seen'
      );
      if (item) {
        Object.assign(item, {
          source: location.rawSource,
          lat: location.lat,
          lng: location.lng,
          accuracy: location.accuracy,
          hdop: location.hdop,
          place: location.place
        });
        if (!first) fresh.add(item.key);
      }
    }
  }

  if (live.online !== null && online !== live.online) {
    add('connection', online ? 'Device came online' : 'Device went offline', 'Reported by the wearable’s online flag', now, 'seen');
  }
  live.online = online;

  if (live.netStatus !== null && net.text !== live.netStatus && net.tone !== 'none') {
    add('connection', `LTE status: ${net.text}`, net.detail, now, 'seen');
  }
  if (net.tone !== 'none') live.netStatus = net.text;

  const dSeen = deviceDate(lastSeen);
  if (first && dSeen) add('connection', 'Device last seen', 'Stored last-seen time from Firebase', dSeen, 'device');

  renderActivity(fresh);
}

/* ---------- Relative-time refresh + 90-second stale heartbeat check ---------- */
function refreshTimes() {
  const fb = live.fbAt;
  $('lastSync').textContent = fb ? freshness(fb.getTime()) : 'NO LIVE DATA';
  $('lastReceived').textContent = fb
    ? `Device time ${clockTime(fb)}${live.receivedAt ? ` · received here ${live.receivedAt.toLocaleTimeString()}` : ''}`
    : 'Nothing received on this page yet.';
  $('envUpdated').textContent = live.updatedAt ? `Last reading ${clockTime(live.updatedAt)} · ${relTime(live.updatedAt)}` : 'No sensor reading yet.';
  if (live.locTime && deviceDate(live.locTime)) $('locUpdated').textContent = `${clockTime(live.locTime)} · ${relTime(live.locTime)}`;
  else $('locUpdated').textContent = latestLocation ? 'No timestamp from device' : '—';
  document.querySelectorAll('#activityList b[data-ts]').forEach(el => { el.textContent = relTime(new Date(Number(el.dataset.ts))); });

  if (live.hasAnyUpdate && live.online !== null) {
    const hb = evaluateHeartbeatStatus(live.online, live.hasAnyUpdate, live.heartbeatAt);
    setDeviceStatus(hb.state, hb.message);
  }
}

function renderDevice(device) {
  const profile = device?.profile || {};
  const data = device?.data || {};
  const status = device?.status || {};
  const hasData = Object.keys(profile).length > 0 || Object.keys(data).length > 0 || Object.keys(status).length > 0 || Object.keys(device?.gps || {}).length > 0;
  const temperatureRaw = pick(data.temperature_c, data.temperature, data.temp_c);
  const humidityRaw = pick(data.humidity_percent, data.humidity, data.humidity_pct);
  const temperature = num(temperatureRaw);
  const humidity = num(humidityRaw);
  const updatedAt = pick(data.updated_at, status.last_seen, status.updated_at);
  const online = status.online === true || String(status.online).toLowerCase() === 'true';
  const location = normalizeLocation(device);
  const net = parseNetwork(device);
  const isDummySensor = isDummySensorData(data);
  const readingSource = primitive(data.reading_source) ? String(data.reading_source).trim() : '';

  if (device && Object.prototype.hasOwnProperty.call(device, 'location_history')) {
    live.locationHistory = normalizeLocationHistory(device.location_history);
  }

  if (hasData) live.receivedAt = new Date();
  live.hasAnyUpdate = hasData;
  live.updatedAt = deviceDate(pick(data.updated_at, status.updated_at, status.last_seen));
  const stamps = [deviceDate(updatedAt), deviceDate(status.last_seen), deviceDate(status.updated_at), location && deviceDate(location.timestamp)].filter(Boolean);
  live.fbAt = stamps.length ? new Date(Math.max(...stamps.map(d => d.getTime()))) : null;
  live.heartbeatAt = deviceDate(pick(status.last_seen, status.updated_at)) || live.fbAt;

  const hb = hasData
    ? evaluateHeartbeatStatus(online, hasData, live.heartbeatAt)
    : { state: 'DEVICE OFFLINE', message: connectedUser ? 'Firebase is connected; waiting for the wearable.' : 'Your wearable is waiting to connect.' };
  const isStale = hb.state === 'DEVICE STALE';

  $('demoDataBadge').hidden = !(demoMode || isDummySensor);
  $('demoDataBadge').textContent = demoMode
    ? 'DEMO MODE · SIMULATED DATA · NOT A SENSOR READING'
    : 'DEMO DATA · NOT A SENSOR READING';

  renderProfile(profile, status);
  trackActivity({
    temperature,
    humidity,
    updatedAt,
    location,
    online,
    net,
    lastSeen: status.last_seen,
    hasData,
    isDummySensor,
    readingSource
  });

  renderMetric(METRICS.temp, temperature, live.tempHist, online, {
    isDummy: isDummySensor,
    isStale,
    noteText: sensorNoteText(data, Number.isFinite(temperature))
  });
  renderMetric(METRICS.hum, humidity, live.humHist, online, {
    isDummy: isDummySensor,
    isStale,
    noteText: sensorNoteText(data, Number.isFinite(humidity))
  });
  renderNetwork(net);
  renderSignal(parseSignal(device));
  setDeviceStatus(hb.state, hb.message);
  renderLocation(location);
  if (!hasData) renderActivity();
  refreshTimes();
}

function resetLiveState() {
  Object.assign(live, {
    tempHist: [], humHist: [], sensorKey: null, locKey: null, online: null, netStatus: null,
    firstSnapshot: true, updatedAt: null, locTime: null, receivedAt: null, fbAt: null,
    heartbeatAt: null, hasAnyUpdate: false, locationHistory: []
  });
  activity.length = 0;
  activityKeys.clear();
  renderActivity();
  renderDevice({});
}

/* ---------- Deep-space canvas: stars, nebulae and distant galaxies with scroll parallax ---------- */
function setupSpaceCanvas() {
  const canvas = $('spaceCanvas');
  const journey = $('journey');
  if (!canvas || !journey || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, stars = [], nebulae = [], galaxies = [];
  let lastY = window.scrollY, vel = 0, alpha = 0, raf = 0;
  let px = 0, py = 0, tx = 0, ty = 0, shoot = null, nextShoot = 3500;
  window.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch') return; tx = e.clientX / (W || 1) - 0.5; ty = e.clientY / (H || 1) - 0.5; }, { passive: true });

  let seed = 0xC0FFEE;
  const rng = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  function nebulaSprite(rgb) {
    const s = document.createElement('canvas');
    s.width = 520; s.height = 360;
    const g = s.getContext('2d');
    for (let i = 0; i < 6; i++) {
      const x = 120 + rng() * 280, y = 80 + rng() * 200, r = 90 + rng() * 110;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `rgba(${rgb},${0.55 - i * 0.03})`);
      grad.addColorStop(0.5, `rgba(${rgb},.16)`);
      grad.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, s.width, s.height);
    }
    return s;
  }

  function galaxySprite(hue) {
    const s = document.createElement('canvas');
    s.width = s.height = 220;
    const g = s.getContext('2d');
    g.translate(110, 110);
    const halo = g.createRadialGradient(0, 0, 0, 0, 0, 100);
    halo.addColorStop(0, `hsla(${hue},80%,78%,.55)`);
    halo.addColorStop(0.18, `hsla(${hue},70%,60%,.2)`);
    halo.addColorStop(1, `hsla(${hue},70%,50%,0)`);
    g.fillStyle = halo;
    g.fillRect(-110, -110, 220, 220);
    for (let arm = 0; arm < 2; arm++) {
      for (let i = 0; i < 420; i++) {
        const t = i / 420, r = 6 + t * 92, a = t * 4.2 + arm * Math.PI;
        const spread = 4 + t * 16;
        const x = r * Math.cos(a) + (rng() - 0.5) * spread, y = r * Math.sin(a) + (rng() - 0.5) * spread;
        g.fillStyle = `hsla(${hue + t * 30},80%,${70 - t * 14}%,${(1 - t) * 0.35})`;
        g.beginPath(); g.arc(x, y, 0.5 + rng() * 1.4, 0, 6.283); g.fill();
      }
    }
    return s;
  }

  function build() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seed = 0xC0FFEE;
    const colors = ['235,248,255', '235,248,255', '235,248,255', '120,215,255', '180,160,255', '255,225,180'];
    const count = clamp(Math.round((W * H) / 3200), 150, 520);
    stars = Array.from({ length: count }, () => ({
      x: rng() * W, y: rng() * H * 1.4, z: 0.04 + Math.pow(rng(), 1.7) * 0.66,
      r: 0.4 + rng() * 1.0, a: 0.4 + rng() * 0.55, tw: 0.6 + rng() * 1.8, ph: rng() * 6.28,
      c: colors[Math.floor(rng() * colors.length)]
    }));
    const defs = [
      { rgb: '0,125,210', x: 0.12, y: 0.15, w: 1.0, par: 0.1, a: 0.5 },
      { rgb: '110,60,215', x: 0.82, y: 0.5, w: 1.1, par: 0.14, a: 0.46 },
      { rgb: '0,160,170', x: 0.55, y: 0.95, w: 0.8, par: 0.18, a: 0.3 },
      { rgb: '170,55,150', x: 0.2, y: 1.3, w: 0.8, par: 0.12, a: 0.26 },
      { rgb: '30,90,210', x: 0.88, y: 1.7, w: 1.0, par: 0.16, a: 0.4 }
    ];
    nebulae = defs.map(d => {
      const w = Math.min(W * 0.9, 980) * d.w;
      return { ...d, sprite: nebulaSprite(d.rgb), px: d.x * W - w / 2, w, h: w * 0.7, rot: (rng() - 0.5) * 0.8, ny: d.y * H };
    });
    galaxies = [
      { sprite: galaxySprite(205), x: 0.78, y: 0.3, size: 150, par: 0.2, tilt: 0.45, rot: 0.5, a: 0.55 },
      { sprite: galaxySprite(275), x: 0.14, y: 0.9, size: 120, par: 0.26, tilt: 0.38, rot: -0.6, a: 0.5 },
      { sprite: galaxySprite(185), x: 0.62, y: 1.45, size: 170, par: 0.15, tilt: 0.5, rot: 0.2, a: 0.45 }
    ];
  }

  const wrap = (v, p) => ((v % p) + p) % p;

  function draw(time) {
    const y = window.scrollY;
    const fxOn = !document.body.classList.contains('fx-off');
    px += ((fxOn ? tx : 0) - px) * 0.05; py += ((fxOn ? ty : 0) - py) * 0.05;
    const dy = y - lastY; lastY = y;
    vel += (dy - vel) * 0.2;
    // The starfield now runs behind the whole page, hero included.
    if (alpha !== 1) { alpha = 1; canvas.style.opacity = '1'; }

    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#030710'); bg.addColorStop(1, '#02040b');
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    ctx.globalCompositeOperation = 'lighter';
    for (const n of nebulae) {
      const period = H + n.h * 1.6;
      const ny = wrap(n.ny - y * n.par, period) - n.h * 0.8;
      ctx.save();
      ctx.globalAlpha = n.a * 0.34;
      ctx.translate(n.px + n.w / 2 - px * n.par * 160, ny + n.h / 2 - py * n.par * 90);
      ctx.rotate(n.rot);
      ctx.drawImage(n.sprite, -n.w / 2, -n.h / 2, n.w, n.h);
      ctx.restore();
    }
    for (const g of galaxies) {
      const size = g.size * (W < 700 ? 0.7 : 1);
      const period = H + size * 2;
      const gy = wrap(g.y * H - y * g.par, period) - size;
      ctx.save();
      ctx.globalAlpha = g.a * 0.4;
      ctx.translate(g.x * W - px * g.par * 160, gy - py * g.par * 90);
      ctx.rotate(g.rot);
      ctx.scale(1, g.tilt);
      ctx.drawImage(g.sprite, -size / 2, -size / 2, size, size);
      ctx.restore();
    }

    const t = reduceMotion ? 0 : time / 1000;
    const period = H * 1.4;
    for (const s of stars) {
      const sy = wrap(s.y - y * s.z, period) - py * s.z * 36;
      const sx = s.x - px * s.z * 60;
      if (sy > H + 20) continue;
      const tw = reduceMotion ? 1 : 0.72 + 0.28 * Math.sin(t * s.tw + s.ph);
      const a = Math.min(1, s.a * (0.4 + s.z * 0.95)) * tw * 0.85;
      const size = s.r * (0.6 + s.z);
      ctx.fillStyle = `rgba(${s.c},${a.toFixed(3)})`;
      const streak = s.z > 0.5 && !reduceMotion && fxOn ? clamp(Math.abs(vel) * s.z * 0.3, 0, 7) : 0;
      if (streak > 2) {
        ctx.fillRect(sx - size / 2, vel > 0 ? sy : sy - streak, size, size + streak);
      } else if (size > 1.15) {
        ctx.beginPath(); ctx.arc(sx, sy, size, 0, 6.283); ctx.fill();
      } else {
        ctx.fillRect(sx - size / 2, sy - size / 2, size, size);
      }
    }

    // Occasional shooting star.
    if (fxOn && !reduceMotion) {
      if (!shoot && time > nextShoot) {
        const ang = (24 + Math.random() * 16) * Math.PI / 180;
        shoot = { x: W * (0.35 + Math.random() * 0.65), y: H * Math.random() * 0.45, vx: -Math.cos(ang), vy: Math.sin(ang), t0: time, life: 900 + Math.random() * 400 };
      }
      if (shoot) {
        const k = (time - shoot.t0) / shoot.life;
        if (k >= 1) { shoot = null; nextShoot = time + 6000 + Math.random() * 9000; }
        else {
          const dist = k * Math.min(W, 900) * 0.9;
          const hx = shoot.x + shoot.vx * dist, hy = shoot.y + shoot.vy * dist;
          const len = 120 * (1 - k * 0.4);
          const tx2 = hx - shoot.vx * len, ty2 = hy - shoot.vy * len;
          const grad = ctx.createLinearGradient(hx, hy, tx2, ty2);
          const a = Math.sin(k * Math.PI) * 0.8;
          grad.addColorStop(0, `rgba(225,246,255,${a.toFixed(3)})`);
          grad.addColorStop(1, 'rgba(120,200,255,0)');
          ctx.strokeStyle = grad; ctx.lineWidth = 1.4;
          ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx2, ty2); ctx.stroke();
        }
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  let scheduled = false;
  const loop = (time) => { draw(time); raf = requestAnimationFrame(loop); };
  const once = () => { if (scheduled) return; scheduled = true; requestAnimationFrame((t) => { scheduled = false; draw(t); }); };

  build();
  if (reduceMotion) {
    draw(0);
    window.addEventListener('scroll', once, { passive: true });
  } else {
    raf = requestAnimationFrame(loop);
    document.addEventListener('visibilitychange', () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(loop);
    });
  }
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { build(); draw(performance.now()); }, 150); }, { passive: true });
}

/* ---------- Journey: section progress, parallax vars, depth rail, reveal ---------- */
function setupJourney() {
  const journey = $('journey');
  const footer = $('footer');
  const rail = $('depthRail');
  if (!journey) return;
  const sections = [...journey.querySelectorAll('.j-section')];
  const links = [...rail.querySelectorAll('a')];
  let pending = false;

  const thread = $('thread');
  const threadNodes = [];
  const layoutThread = () => {
    thread.querySelectorAll('.thread-node').forEach(n => n.remove());
    threadNodes.length = 0;
    sections.forEach(s => {
      const el = document.createElement('i');
      el.className = 'thread-node';
      const top = s.offsetTop + 44;
      el.style.top = `${top}px`;
      thread.appendChild(el);
      threadNodes.push({ el, top });
    });
  };
  layoutThread();
  window.addEventListener('resize', () => { layoutThread(); request(); }, { passive: true });
  window.addEventListener('load', () => { layoutThread(); request(); });

  // Soft light that follows the cursor across glass panels.
  journey.addEventListener('pointermove', (e) => {
    const panel = e.target.closest && e.target.closest('.panel');
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    panel.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    panel.style.setProperty('--my', `${e.clientY - rect.top}px`);
  }, { passive: true });

  const update = () => {
    pending = false;
    const vh = window.innerHeight;
    let active = null, best = Infinity;
    for (const section of sections) {
      const r = section.getBoundingClientRect();
      if (!reduceMotion) section.style.setProperty('--sp', clamp((vh - r.top) / (vh + r.height)).toFixed(3));
      const d = Math.abs(r.top + r.height / 2 - vh / 2);
      if (r.top < vh * 0.6 && r.bottom > vh * 0.4 && d < best) { best = d; active = section.id; }
    }
    const jr = journey.getBoundingClientRect();
    const fr = footer.getBoundingClientRect();
    rail.classList.toggle('show', jr.top < vh * 0.4 && fr.top > vh * 0.7);
    links.forEach(a => a.classList.toggle('active', a.dataset.target === active));

    // Camera-style pull-away from the hero.
    if (!reduceMotion) {
      const heroEl = $('home');
      document.querySelector('.app-shell').style.setProperty('--hp', clamp(window.scrollY / (heroEl.offsetHeight * 0.85)).toFixed(3));
    }
    // Signal thread progress.
    const passed = vh * 0.55 - jr.top;
    journey.style.setProperty('--tp', clamp(passed / jr.height).toFixed(4));
    threadNodes.forEach(n => n.el.classList.toggle('lit', passed >= n.top));
  };
  const request = () => { if (!pending) { pending = true; requestAnimationFrame(update); } };
  update();
  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', request, { passive: true });

  // Panels fly in from different directions, then settle into their layout.
  const items = [...document.querySelectorAll('[data-from]')];
  items.forEach(item => {
    const siblings = [...item.parentElement.children].filter(n => n.hasAttribute('data-from'));
    item.style.setProperty('--d', `${siblings.indexOf(item) * 0.16}s`);
  });
  if (!('IntersectionObserver' in window)) { items.forEach(i => i.classList.add('is-visible')); return; }
  document.body.classList.add('reveal-ready');
  const observer = new IntersectionObserver((entries, obs) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      obs.unobserve(entry.target);
    });
  }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });
  items.forEach(item => observer.observe(item));
}

/* ---------- Footer + info dialogs (no invented contact, legal or repository details) ---------- */
const SITE_INFO = {
  about: {
    kicker: 'ABOUT',
    title: 'About CareBeacon',
    paragraphs: [
      'CareBeacon is a caregiver dashboard for a connected wearable. It shows the wearable’s temperature and humidity, its latest position (GPS, or an approximate LTE cell-tower estimate) and the state of its connection.',
      'The wearable sends its readings to Firebase Realtime Database, and this page reads them live once a caregiver signs in. Nothing on the page is simulated.',
      'CareBeacon is a prototype. It is not a medical diagnostic or emergency-response system.'
    ]
  },
  repo: { title: 'GitHub repository', key: 'repositoryUrl', what: 'a repository link' },
  privacy: { title: 'Privacy Policy', key: 'privacyPolicyUrl', what: 'a privacy policy' },
  terms: { title: 'Terms of Use', key: 'termsOfUseUrl', what: 'terms of use' },
  contact: { title: 'Contact', key: 'contactEmail', what: 'a contact address' }
};
let infoOpener = null;

function openInfo(kind, opener) {
  const info = SITE_INFO[kind];
  if (!info) return;
  infoOpener = opener || null;
  $('infoKicker').textContent = info.kicker || 'NOT CONFIGURED';
  $('infoTitle').textContent = info.title;
  const body = $('infoBody');
  body.replaceChildren();
  if (info.paragraphs) {
    info.paragraphs.forEach(text => { const p = document.createElement('p'); p.textContent = text; body.appendChild(p); });
  } else {
    const p = document.createElement('p');
    p.textContent = `This project has not published ${info.what} yet.`;
    const note = document.createElement('p');
    note.className = 'placeholder-note';
    note.append('Placeholder. Set ');
    const code = document.createElement('code');
    code.textContent = `SITE_CONFIG.${info.key}`;
    note.append(code, ' at the top of app.js and this link will go live.');
    body.append(p, note);
  }
  $('infoModal').classList.add('open');
  $('infoModal').setAttribute('aria-hidden', 'false');
  $('closeInfo').focus();
}

function closeInfo() {
  $('infoModal').classList.remove('open');
  $('infoModal').setAttribute('aria-hidden', 'true');
  if (infoOpener) infoOpener.focus();
}

function setupFx() {
  const btn = $('fxToggle');
  let stored = null;
  try { stored = localStorage.getItem('cb_fx'); } catch (e) { /* storage unavailable */ }
  const apply = (on) => {
    document.body.classList.toggle('fx-off', !on);
    btn.setAttribute('aria-pressed', String(on));
    btn.querySelector('b').textContent = on ? 'On' : 'Off';
  };
  apply(stored ? stored === 'on' : !reduceMotion);
  btn.addEventListener('click', () => {
    const next = document.body.classList.contains('fx-off');
    apply(next);
    try { localStorage.setItem('cb_fx', next ? 'on' : 'off'); } catch (e) { /* ignore */ }
  });
}

function setupBoot() {
  const boot = $('boot');
  if (!boot) return;
  let seen = false;
  try { seen = sessionStorage.getItem('cb_booted') === '1'; sessionStorage.setItem('cb_booted', '1'); } catch (e) { /* ignore */ }
  if (reduceMotion || seen || document.body.classList.contains('fx-off')) {
    boot.remove();
    document.body.classList.add('booted');
    return;
  }
  const finish = () => {
    if (boot.classList.contains('done')) return;
    boot.classList.add('done');
    document.body.classList.add('booted');
    setTimeout(() => boot.remove(), 1300);
  };
  boot.querySelectorAll('.boot-line').forEach((line, i) => setTimeout(() => line.classList.add('on'), 300 + i * 520));
  setTimeout(finish, 2200);
  ['pointerdown', 'keydown'].forEach(ev => window.addEventListener(ev, finish, { once: true }));
}

function setupClock() {
  const tick = () => {
    const now = new Date();
    $('clockLocal').textContent = now.toLocaleTimeString([], { hour12: false });
    $('clockUtc').textContent = now.toISOString().slice(11, 19);
  };
  tick();
  setInterval(tick, 1000);
}

$('copyCoords').addEventListener('click', async () => {
  if (!latestLocation) return;
  const text = `${latestLocation.lat.toFixed(6)}, ${latestLocation.lng.toFixed(6)}`;
  try { await navigator.clipboard.writeText(text); toast('Coordinates copied'); }
  catch (e) { toast(`Coordinates: ${text}`); }
});

function setupFooter() {
  $('copyright').textContent = `© ${new Date().getFullYear()} ${SITE_CONFIG.copyrightHolder || 'CareBeacon'}`;
  const isUrl = (v) => /^https?:\/\//i.test(String(v || '').trim());
  const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());

  document.querySelectorAll('[data-link]').forEach(a => {
    const kind = a.dataset.link;
    const info = SITE_INFO[kind];
    let href = null;
    if (kind === 'about') href = isUrl(SITE_CONFIG.aboutUrl) ? SITE_CONFIG.aboutUrl.trim() : null;
    else if (kind === 'contact') href = isEmail(SITE_CONFIG.contactEmail) ? `mailto:${SITE_CONFIG.contactEmail.trim()}` : null;
    else href = isUrl(SITE_CONFIG[info.key]) ? SITE_CONFIG[info.key].trim() : null;

    if (href) {
      a.href = href;
      if (href.startsWith('http')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      return;
    }
    if (kind !== 'about') {
      const tag = document.createElement('span');
      tag.className = 'cfg-tag';
      tag.textContent = 'CONFIG';
      tag.title = `Placeholder: set SITE_CONFIG.${info.key} in app.js`;
      a.appendChild(tag);
    }
    a.addEventListener('click', (event) => { event.preventDefault(); openInfo(kind, a); });
  });

  $('closeInfo').addEventListener('click', closeInfo);
  $('infoModal').addEventListener('click', (event) => { if (event.target === $('infoModal')) closeInfo(); });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if ($('infoModal').classList.contains('open')) closeInfo();
    else if ($('firebaseModal').classList.contains('open')) closeModal();
  });
}

$('viewOnEarth').addEventListener('click', () => {
  if (!latestLocation) return;
  window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  window.setTimeout(() => { lastLocationKey = null; plotLocation(latestLocation, true); }, reduceMotion ? 0 : 700);
});

/* ---------- Frontend-only Demo Mode (isolated; never touches Firebase) ---------- */
function buildDemoSnapshot() {
  const now = Date.now();
  const t = demoTick;
  const latOffset = Math.sin(t * 0.45) * 0.0018;
  const lngOffset = Math.cos(t * 0.35) * 0.0014;
  const temp = Number((26.4 + Math.sin(t * 0.5) * 1.1).toFixed(1));
  const hum = Number((54.2 + Math.cos(t * 0.4) * 3.2).toFixed(1));
  const gps = demoUseCellFallback
    ? {
        latitude: 22.7196 + latOffset,
        longitude: 75.8577 + lngOffset,
        source: 'CELL_UNWIREDLABS',
        accuracy: 680,
        place: 'Simulated area · Indore (approximate cell tower)',
        fallback: true,
        timestamp: now
      }
    : {
        latitude: 22.7196 + latOffset,
        longitude: 75.8577 + lngOffset,
        source: 'GNSS',
        hdop: Number((1.2 + Math.abs(Math.sin(t * 0.3)) * 0.5).toFixed(1)),
        place: 'Simulated route · Indore',
        fallback: false,
        timestamp: now
      };
  return {
    profile: {
      name: 'Demo Wearer',
      registered_place: 'Home · Indore (Simulated)',
      emergency_contact: 'Demo Contact (Placeholder)',
      power_source: 'USB',
      profile_source: 'FRONTEND_DEMO',
      test_mode: true
    },
    status: {
      online: true,
      network_status: 'registered',
      network_type: 'LTE Cat-1',
      operator: 'Demo Carrier',
      signal_dbm: -74 + Math.round(Math.sin(t * 0.6) * 4),
      csq: 19 + Math.round(Math.sin(t * 0.6) * 2),
      power_source: 'USB',
      location_source: gps.source,
      test_mode: true,
      last_seen: now,
      updated_at: now
    },
    data: {
      temperature_c: temp,
      humidity_percent: hum,
      reading_source: 'DUMMY_TEST',
      test_mode: true,
      updated_at: now
    },
    gps,
    location_history: demoHistory.reduce((acc, item, i) => {
      acc[`demo_${String(i).padStart(3, '0')}`] = item;
      return acc;
    }, {})
  };
}

function seedDemoHistory() {
  const now = Date.now();
  demoHistory = [
    { latitude: 22.7172, longitude: 75.8551, source: 'GNSS', hdop: 1.4, place: 'Simulated point 1 · Start', fallback: false, timestamp: now - 18 * 60 * 1000 },
    { latitude: 22.7179, longitude: 75.8558, source: 'GNSS', hdop: 1.3, place: 'Simulated point 2 · Lane A', fallback: false, timestamp: now - 14 * 60 * 1000 },
    { latitude: 22.7186, longitude: 75.8569, source: 'CELL_UNWIREDLABS', accuracy: 740, place: 'Simulated point 3 · Cell fallback', fallback: true, timestamp: now - 10 * 60 * 1000 },
    { latitude: 22.7191, longitude: 75.8572, source: 'GNSS', hdop: 1.2, place: 'Simulated point 4 · Park', fallback: false, timestamp: now - 6 * 60 * 1000 },
    { latitude: 22.7195, longitude: 75.8575, source: 'GNSS', hdop: 1.1, place: 'Simulated point 5 · Gate', fallback: false, timestamp: now - 2 * 60 * 1000 }
  ];
}

function startDemoMode() {
  if (demoMode) return;
  closeModal();
  unsubscribeFromDevice();
  clearInterval(demoTimer);
  demoMode = true;
  demoTick = 0;
  demoUseCellFallback = false;
  resetLiveState();
  seedDemoHistory();

  $('demoModeBanner').hidden = false;
  $('demoModeButton').classList.add('active');
  $('demoModeButton').textContent = 'DEMO ACTIVE';
  $('demoToggleSource').textContent = 'Switch to LTE cell fallback';
  $('actSubtitle').textContent = 'DEMO MODE active — simulated events stay strictly in your browser and never touch Firebase.';

  renderDevice(buildDemoSnapshot());
  demoTimer = setInterval(() => {
    if (!demoMode) return;
    demoTick += 1;
    renderDevice(buildDemoSnapshot());
  }, 4000);
  toast('Demo mode started. Simulated data stays local to your browser.');
}

function exitDemoMode() {
  if (!demoMode) return;
  clearInterval(demoTimer);
  demoTimer = null;
  demoMode = false;
  demoHistory = [];
  demoUseCellFallback = false;

  $('demoModeBanner').hidden = true;
  $('demoModeButton').classList.remove('active');
  $('demoModeButton').textContent = 'DEMO MODE';
  $('actSubtitle').textContent = 'Only real reports from the wearable. Nothing is simulated.';

  resetLiveState();
  if (connectedUser && database) {
    subscribeToDevice();
    toast('Exited demo mode. Resuming live Firebase view.');
  } else {
    setDeviceStatus('DEVICE OFFLINE', 'Your wearable is waiting to connect.');
    toast('Exited demo mode.');
  }
}

function toggleDemoLocationSource() {
  if (!demoMode) return;
  demoUseCellFallback = !demoUseCellFallback;
  $('demoToggleSource').textContent = demoUseCellFallback ? 'Switch to GNSS fix' : 'Switch to LTE cell fallback';
  demoTick += 1;
  renderDevice(buildDemoSnapshot());
  toast(demoUseCellFallback ? 'Demo showing LTE cell-tower fallback (approximate).' : 'Demo showing GNSS satellite fix.');
}

/* ---------- Firebase subscription (bounded location_history) ---------- */
function unsubscribeFromDevice() {
  unsubscribeFns.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } });
  unsubscribeFns = [];
}

function configureFirebase() {
  if (!isFirebaseConfigured()) {
    console.info('Firebase is not configured. CareBeacon is showing its offline state.');
    return;
  }

  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    database = getDatabase(app);
    onAuthStateChanged(auth, (user) => {
      connectedUser = user;
      if (!user) {
        unsubscribeFromDevice();
        if (!demoMode) {
          resetLiveState();
          setDeviceStatus('DEVICE OFFLINE', 'Your wearable is waiting to connect.');
        }
        return;
      }
      closeModal();
      const displayName = user.displayName || user.email?.split('@')[0] || DEFAULT_NICKNAME;
      $('greetingName').textContent = displayName.split(/[._-]/)[0];
      if (!demoMode) subscribeToDevice();
    });
  } catch (error) {
    console.error('Firebase initialization error:', error);
    toast('Firebase could not initialize. Check app.js configuration.');
  }
}

function subscribeToDevice() {
  if (!database || !connectedUser || demoMode) return;
  unsubscribeFromDevice();
  deviceSections = { profile: {}, status: {}, data: {}, gps: {}, location_history: {} };

  const onReadError = (error) => {
    console.error('Realtime Database read failed:', error);
    $('loginError').textContent = 'Signed in, but database access was denied. Check caregiver read rules for devices/device_001.';
    toast('Database read denied. Caregiver permissions need updating.');
    setDeviceStatus('DEVICE OFFLINE', 'Firebase access needs caregiver read permission.');
  };

  const emit = () => {
    if (demoMode) return;
    renderDevice(deviceSections);
  };

  ['profile', 'status', 'data', 'gps'].forEach((section) => {
    const unsub = onValue(ref(database, `${DEVICE_PATH}/${section}`), (snapshot) => {
      deviceSections[section] = snapshot.val() || {};
      emit();
    }, onReadError);
    unsubscribeFns.push(unsub);
  });

  const histQuery = query(ref(database, `${DEVICE_PATH}/location_history`), orderByKey(), limitToLast(HISTORY_LIMIT));
  const unsubHist = onValue(histQuery, (snapshot) => {
    deviceSections.location_history = snapshot.val() || {};
    emit();
  }, onReadError);
  unsubscribeFns.push(unsubHist);
}

$('demoModeButton').addEventListener('click', () => {
  if (demoMode) exitDemoMode();
  else startDemoMode();
});
$('modalDemoButton').addEventListener('click', startDemoMode);
$('exitDemoMode').addEventListener('click', exitDemoMode);
$('demoToggleSource').addEventListener('click', toggleDemoLocationSource);

$('connectButton').addEventListener('click', () => {
  if (!isFirebaseConfigured()) toast('Replace the Firebase config placeholders in app.js, then reload to connect.');
  openModal();
});
$('closeModal').addEventListener('click', closeModal);
$('firebaseModal').addEventListener('click', (event) => {
  if (event.target === $('firebaseModal')) closeModal();
});
$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('loginError').textContent = '';
  if (!auth) {
    $('loginError').textContent = 'Firebase is not configured. Replace the placeholder firebaseConfig values in app.js and reload.';
    return;
  }
  const button = $('loginSubmit');
  button.disabled = true;
  button.innerHTML = 'CONNECTING… <span>◌</span>';
  try {
    await signInWithEmailAndPassword(auth, $('emailInput').value.trim(), $('passwordInput').value);
    $('passwordInput').value = '';
    toast('Signed in. Waiting for device_001…');
  } catch (error) {
    console.error(error);
    const messages = {
      'auth/invalid-credential': 'Email or password is incorrect.',
      'auth/invalid-email': 'Enter a valid email address.',
      'auth/too-many-requests': 'Too many attempts. Try again later.',
      'auth/network-request-failed': 'Network error. Check your internet connection.'
    };
    $('loginError').textContent = messages[error.code] || error.message;
  } finally {
    button.disabled = false;
    button.innerHTML = 'SIGN IN & CONNECT <span>→</span>';
  }
});

setDeviceStatus('DEVICE OFFLINE', 'Your wearable is waiting to connect.');
setupFx();
setupBoot();
setupSpaceCanvas();
setupJourney();
setupFooter();
setupActivityTools();
setupClock();
loadLand();
setInterval(refreshTimes, 15000);
initGlobe();
renderDevice({});
configureFirebase();
