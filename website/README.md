# CareBeacon — Cyberpunk Dashboard v6

A minimal caregiver dashboard built with plain HTML, CSS and JavaScript. It uses Firebase Authentication + Realtime Database and Globe.gl for the interactive Earth visualization.

## Visual direction

- Minimal greeting and caregiver nickname on the upper left, with device status on the upper right.
- Large interactive Earth on the right, using the `earth-night.jpg` night-side texture from the three-globe examples. The texture contains visible clusters of city lights; there are no decorative electric lightning effects.
- Blue atmospheric glow around the globe and a night-sky texture behind it.
- Drag with a mouse or finger to rotate through 360 degrees. Zoom and panning remain disabled; the globe stays at a fixed viewing distance.
- A single device location marker appears only when real coordinates are available in Firebase.
- Scrolling descends from the Earth into deep space. A fixed canvas behind the whole page, hero included, draws three depth layers of twinkling stars, nebula clouds and a few faint distant galaxies with scroll parallax, so the hero flows straight into the scroll sections with no visible edge. Stars stretch slightly with scroll speed. It stays muted, not bright.
- Sections A–E follow in order. Each has its own line icon (atmosphere arc, thermometer and droplet, crosshair, signal arcs, pulse line), also used in the depth rail on the right edge (desktop) for jumping between them. Panels fly in from different directions and settle into fixed layouts. Reduced-motion preferences are respected.
- A closing footer continues the theme.

## Scroll sections

| Section | Content |
|---|---|
| A · Leaving the atmosphere | Transition from the globe: atmospheric limb glow, streaks, preview of what follows. |
| B · Live environment | Temperature and humidity panels with gauges, animated numbers on real updates and a sparkline of readings seen this session. |
| C · Location intelligence | Source badge (GPS or LTE cell-tower estimate), coordinates, accuracy, last location update, and a globe-grid lens centred on the fix. "Show on the globe" scrolls up and turns the hero Earth to the device. |
| D · Device connection | LTE status, signal strength bars, device state, last Firebase update, plus a wearable → LTE → Firebase → dashboard link diagram. |
| E · Recent activity | Timeline of real events only (see below). |

### Activity timeline
Events in live mode are created only from data that actually arrives from Firebase: sensor readings, location fixes, online/offline flips, LTE status changes, and the stored `last_seen` time on first load. Stored `location_history` records are also displayed alongside session events with a clear `LOCATION HISTORY` vs `THIS SESSION` label. Each entry is marked with a cyan dot (time comes from the device) or an amber dot (time is when this page noticed the change). In Demo Mode, simulated events are kept strictly in browser memory and never touch Firebase.

## Run locally

1. Extract the ZIP.
2. Open the folder in VS Code.
3. Start `index.html` with Live Server (or any local static HTTP server).
4. Keep an internet connection for Google Fonts, Globe.gl, Earth textures and Firebase SDK CDN resources.

Do not use `file://` by double-clicking the HTML. The Firebase SDK is loaded as an ES module and should be served over HTTP/HTTPS.

## Configure Firebase

Open `app.js` and replace **all placeholder values** in `firebaseConfig` in your local copy:

```js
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
```

No real Firebase project identifiers or API keys are committed to this repository. While any required placeholder remains, the dashboard stays safely offline with zero Firebase network calls.

The Firebase web configuration is not a substitute for Realtime Database security rules. Create a separate caregiver account in Firebase Authentication and grant that account read access to `devices/device_001` (see `../docs/firebase-rules.template.json`).

The dashboard listens to:

```text
devices/device_001/
  profile/
    name
    registered_place
    emergency_contact
    power_source
    profile_source
    test_mode
  data/
    temperature_c
    humidity_percent
    reading_source    ("DHT22" or "DUMMY_TEST")
    test_mode
    updated_at
  status/
    online
    last_seen
    updated_at
    power_source
    battery_percent   (optional, finite 0-100 only; never fabricated)
    location_source   ("GNSS", "CELL_UNWIREDLABS", or "PENDING")
    lte_status | network_status | registration
    network_type | rat
    operator | carrier
    signal_dbm | rssi_dbm | rssi | csq | signal_percent
  gps/
    latitude
    longitude
    source            ("GNSS", or contains "cell" / "tower" / "lte" / "unwired")
    accuracy          (optional, metres)
    hdop              (optional, shown when accuracy is absent)
    place             (optional)
    fallback          (optional boolean)
    timestamp
  location_history/   (bounded query: orderByKey + limitToLast(200))
    <entry_key>/      (same shape as gps/)
```

### Honesty & Reliability Features
- **Demo data badge:** Shows an amber `DEMO DATA · NOT A SENSOR READING` badge when `data.test_mode` is `true` or `data.reading_source` is `DUMMY_TEST`. Dummy values are never labeled as `DHT22` readings.
- **90-second stale heartbeat:** Uses actual device timestamps (`status.last_seen` / `status.updated_at`). If `online` is `true` and more than 90 seconds have elapsed (or no valid device timestamp exists), the dashboard switches to amber `DEVICE STALE`.
- **Battery reporting:** Battery percentage is displayed only when a finite `0–100` measurement exists; otherwise only `power_source` (e.g., `USB`) is shown.
- **CSV export:** Exports a unified CSV with a `record_origin` column clearly separating stored `LOCATION_HISTORY` records from live `SESSION_TIMELINE` entries, with formula-injection escaping.

### Frontend-Only Demo Mode
Click **DEMO MODE** in the topbar (or **Try Demo Mode · No Login Required** inside the sign-in modal) to preview the dashboard with simulated telemetry, wearer profile, GNSS ↔ LTE cell-tower fallback toggle, and sample `location_history`. Demo Mode requires no Firebase credentials, never writes to Firebase, and displays an unmistakable amber banner until exited.

Anything the wearable does not send is shown as "Not reported". Nothing is guessed. Timestamps may be Unix seconds, Unix milliseconds or ISO strings; values before 2020 are ignored as invalid device clocks. Signal bars are an approximate dBm mapping (-65 and above = 5 bars, then every 10 dB).

The location normalizer also accepts `gps.lat`, `gps.lng`, `gps.lon`, and `status.location_source`.

## Cinematic layer and extra features (v6.1)

**Cinematic**
- Boot sequence on first visit of a session (skippable with any key or click). A CSS failsafe hides it even if JavaScript fails.
- Staggered hero entrance, then a camera-style pull-away: hero text and Earth drift and fade as you scroll.
- Film look: soft vignette and light grain over the whole page.
- Rack-focus reveals: panels and headings arrive from blur into focus, from different directions.
- Starfield reacts to the mouse (depth parallax) and an occasional shooting star crosses the sky.
- A glowing signal thread runs down the left side of the journey, lighting a node at each section (desktop).
- Glass panels have a soft light that follows the cursor. Empty states show quiet "listening" scan animations.
- Footer: orbiting satellite, plus a live local and UTC clock.

**Features**
- Location lens now draws real continents (Natural Earth land data, loaded from the jsDelivr CDN). If the data cannot load, it keeps the grid-only look.
- Location actions: Copy coordinates and Open in Maps (opens Google Maps in a new tab, only when you click).
- Activity timeline filters (All, Location, Connection, Sensor) with counts, `LOCATION HISTORY` vs `THIS SESSION` labels, and Export CSV separating both via `record_origin`.
- Browser tab title shows when the device is active.
- Footer "Cinematic effects" switch turns the boot, grain, shooting stars, thread head and mouse parallax off. It is saved in this browser, and defaults to off if the visitor prefers reduced motion.

## Footer links (placeholders)

The footer never invents contact, repository or legal details. Fill in `SITE_CONFIG` at the top of `app.js`:

```js
const SITE_CONFIG = {
  contactEmail: '',      // 'name@example.com'
  repositoryUrl: 'https://github.com/sanskarGupta23/CareBeacon',
  privacyPolicyUrl: '',  // https:// URL
  termsOfUseUrl: '',     // https:// URL
  aboutUrl: '',          // optional; '' uses the built-in About dialog
  copyrightHolder: 'CareBeacon'
};
```

Until a value is set, its link shows an amber `CONFIG` tag and opens a "not published yet" dialog. Privacy Policy and Terms of Use text is not included; you need to provide your own.

## Nickname

Change `DEFAULT_NICKNAME` near the top of `app.js` to the caregiver's preferred nickname. Once authenticated, a Firebase Auth display name (or email prefix) is used when available.

## Location display

- GPS positions are displayed in cyan.
- Cell-tower estimates are displayed in amber and labelled approximate.
- No marker is shown until real coordinates arrive.

## Important behaviour

- The initial offline state does not invent sensor readings or a device location. Click the status pill to open caregiver sign-in.
- `DEVICE ACTIVE` is shown when Firebase reports `status.online === true` and the device heartbeat is within 90 seconds.
- `DEVICE STALE` is shown (amber) when `status.online === true` but the last valid device heartbeat is older than 90 seconds or missing.
- `DEVICE CONNECTED` is shown when data has been received but the online flag is false.
- `DEVICE OFFLINE` is shown when no recent device upload is available.
- The prototype is not a medical diagnostic or emergency-response system.
