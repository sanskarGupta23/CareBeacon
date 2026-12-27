<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/banner-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./assets/banner-light.svg">
  <img alt="CareBeacon — Assistive IoT Location Tracker" src="./assets/banner-dark.svg" width="100%">
</picture>

<br/><br/>

![Status](https://img.shields.io/badge/Software-USB%20Dev%20Build-2d6a4f?style=flat-square)
![Hardware](https://img.shields.io/badge/Hardware-Working%20On%20It-ff5c35?style=flat-square)
![Platform](https://img.shields.io/badge/Board-VVM601%20(ESP32--S3%20%2B%20EC200U)-141418?style=flat-square)
![Cloud](https://img.shields.io/badge/Backend-Firebase%20RTDB-141418?style=flat-square)

</div>

<br/>

**CareBeacon** *(formerly the Alzheimer's assistive IoT tracker)* is a wearable/portable caregiver-tracking prototype combining a **VVM601 board (ESP32-S3 + Quectel EC200U LTE/GNSS)**, **Firebase Realtime Database**, and a **CareBeacon web dashboard**.

> **Current Release:** Software-only initial release. Hardware assembly, battery/BMS integration, and field validation are actively **in progress**.

---

## Project Status

| Area | Status | Notes |
| :--- | :--- | :--- |
| **Firmware (`CareBeacon.ino`)** | 🟢 **USB Dev Build** | Modem UART/LTE setup, Firebase Auth REST + token refresh, GNSS-first + Unwired Labs cell fallback, optional OLED/DHT22 hooks |
| **LTE Registration (Jio)** | 🟢 **Confirmed** | Verified via serial output (`JioNet` APN, PDP context 1) |
| **Web Dashboard (`website/`)** | 🟡 **Partial Upload** | `index.html` is committed; matching `styles.css` & `app.js` will be added in an upcoming update |
| **Hardware Assembly & Power** | 🟠 **Working On It** | Running on **USB power only** today. Header soldering, SH1106 OLED, DHT22 wiring, and 2-cell 18650 + BMS/buck power stage are not yet assembled or validated |
| **GNSS / Firebase / Cell API Logs** | 🟠 **Pending Test Logs** | Will be marked passed once verified end-to-end on real hardware |

---

## Hardware *(Working On It)*

The diagram below is a **proposed circuit-design reference** — **not** the final assembled device. Current development runs over **USB power only** (`power_source: "USB"` in firmware; no battery percentage reported yet).

<div align="center">
  <a href="https://github.com/sanskarGupta23/CareBeacon/blob/main/docs/proposed-circuit-diagram.png">
    <img src="https://raw.githubusercontent.com/sanskarGupta23/CareBeacon/main/docs/proposed-circuit-diagram.png" alt="Proposed CareBeacon circuit design (work in progress)" width="100%">
  </a>
  <br/>
  <sub><em>Proposed circuit reference (click to open full resolution) — 18650/BMS/buck stage, OLED, and DHT22 assembly are still in progress.</em></sub>
</div>

Planned hardware components:
- **Main board:** VVM601 (ESP32-S3 + Quectel EC200U cellular/GNSS)
- **Connectivity:** Jio LTE SIM + external GNSS antenna
- **Display & Sensor (optional, pending validation):** 128×64 I2C SH1106 OLED, DHT22 temperature/humidity sensor
- **Power (planned):** 2-cell 18650 battery pack with BMS & buck converter

---

## Firmware Highlights

- **Verified VVM601 pin mapping:** `GPIO42` modem power pulse · `GPIO40` ESP32 RX ← modem TX · `GPIO41` ESP32 TX → modem RX
- **EC200U HTTPS AT stack:** `QHTTPCFG`, `QSSLCFG`, `QHTTPURL`, `QHTTPPOST`, `QHTTPPUT`, `QHTTPREAD`
- **Firebase Email/Password Auth:** signs in via REST API, validates returned UID, and refreshes ID tokens automatically
- **Hybrid location strategy:** tries **GNSS** first (5-min initial acquisition + background polling), falling back to **`AT+QCELLINFO?`** (up to 7 LTE cells) via **Unwired Labs Geolocation API v2** (`CELL_UNWIREDLABS`)
- **Explicit honesty flags:** demo sensor values are tagged `DUMMY_TEST` and `test_mode: true`; OLED & DHT22 default to disabled in `secrets.example.h` until physically verified

---

## Repository Structure

```text
CareBeacon/
├── .github/
│   └── workflows/
│       └── carebeacon-ci.yml
├── assets/
│   ├── banner-dark.svg
│   └── banner-light.svg
├── docs/
│   ├── firebase-rules.template.json
│   └── proposed-circuit-diagram.png
├── firmware/
│   └── VVM601/
│       └── CareBeacon/
│           ├── CareBeacon.ino
│           ├── cb_parsers.h
│           └── secrets.example.h
├── scripts/
│   └── check_secrets.py
├── tests/
│   ├── mock_arduino.h
│   └── test_parsers.cpp
├── website/
│   └── index.html
├── .gitignore
└── README.md
```

---

## Setup (Local Development)

1. **Configure local secrets (never committed):**
   - Copy `firmware/VVM601/CareBeacon/secrets.example.h` → `firmware/VVM601/CareBeacon/secrets.h`.
   - Fill in `FIREBASE_API_KEY`, `FIREBASE_RTD_HOST`, `DEVICE_AUTH_EMAIL`, `DEVICE_AUTH_PASSWORD`, `EXPECTED_DEVICE_UID`, `UNWIREDLABS_API_TOKEN`, and wearer profile placeholders **locally** inside `secrets.h`.
2. **Install Arduino libraries:**
   - `ArduinoJson` (Benoit Blanchon)
   - `U8g2` (olikraus) — *only when OLED is connected*
   - `DHT sensor library` + `Adafruit Unified Sensor` — *only when DHT22 is connected*
3. **Flash via Arduino IDE:**
   - Board: `ESP32S3 Dev Module` · USB CDC On Boot: `Enabled` · Flash: `16MB` · PSRAM: `OPI PSRAM` · Serial Monitor: `115200`
4. **Apply Firebase RTDB rules:**
   - Use `docs/firebase-rules.template.json` after replacing **both** `PASTE_CAREGIVER_UID_HERE` (read-only dashboard account) and `PASTE_DEVICE_UID_HERE` (write-only wearable device account).

---

## Security & Scope Notes

- **Fail-closed TLS defaults:** `secrets.example.h` defaults to `TLS_VERIFY_SERVER=1`, `ALLOW_INSECURE_TLS_DEV=0`, and `CA_CERT_UFS_PATH="UFS:carebeacon-root.pem"`. `DEMO_MODE=1` alone does **not** authorize insecure TLS.
- **Explicit insecure dev opt-in:** Dummy-data USB testing without an uploaded CA certificate requires setting `TLS_VERIFY_SERVER=0`, `ALLOW_INSECURE_TLS_DEV=1`, **and** `DEMO_MODE=1` in local `secrets.h` — use **disposable test credentials and dummy data only**, never real accounts or locations.
- **Hardware TLS status:** Server-verified TLS has **not** yet been validated on hardware because no CA certificate has been uploaded to the EC200U UFS yet. `AT+QSSLCFG="ciphersuite",1,0xFFFF` is retained unchanged as the documented EC200U default pending firmware revision testing.
- **Device UID vs Caregiver UID:** `EXPECTED_DEVICE_UID` (`.write` rules) identifies the dedicated wearable device Auth account; `PASTE_CAREGIVER_UID_HERE` (`.read` rules only) identifies the separate caregiver dashboard account.
- **Auth & logging hygiene:** `firebasePut()` performs at most **one** bounded HTTP `401` token refresh/retry, clears token state on failure/mismatch, and never logs tokens, passwords, or raw response bodies.
- **Location history retention (future policy targets only — not implemented):** `HISTORY_RETENTION_DAYS=14` and `HISTORY_MAX_ENTRIES=500` in `secrets.example.h` are planning targets only; firmware does **not** automatically enforce limits or delete RTDB records.
- **CI & local verification:**
  - Secret scanner (redacts all values): `python3 scripts/check_secrets.py`
  - Host-side C++ parser unit tests (`37` assertions): `g++ -std=c++17 -Wall -Wextra -Werror -Itests tests/test_parsers.cpp -o /tmp/test_parsers && /tmp/test_parsers`
  - Automated on push/PR via `.github/workflows/carebeacon-ci.yml` (rejects committed `secrets.h`, runs scanner + parser tests, and compiles with pinned `arduino-cli 1.6.1` + `esp32:esp32@3.3.12`).
- `secrets.h` is strictly excluded via `.gitignore`.
- **Not a medical diagnostic or emergency-response device.**

---

## Roadmap

- [x] VVM601 firmware USB development build & Jio LTE registration
- [x] Initial Firebase RTDB schema, auth flow & dashboard HTML
- [x] Phase 1A Security Baseline (fail-closed TLS, placeholder hygiene, parser unit tests, secret scanner & pinned ESP32-S3 CI)
- [ ] Add `website/styles.css`, `website/app.js`, and setup/test docs
- [ ] Complete hardware assembly (headers, SH1106 OLED, DHT22, 18650 + BMS power)
- [ ] Run and log end-to-end GNSS, Unwired Labs, Firebase RTDB, and TLS verification tests
