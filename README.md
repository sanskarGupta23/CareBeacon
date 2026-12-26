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
│           └── secrets.example.h
├── website/
│   └── index.html
├── .gitignore
└── README.md
```

---

## Setup (Local Development)

1. **Configure local secrets (never committed):**
   - Copy `firmware/VVM601/CareBeacon/secrets.example.h` → `firmware/VVM601/CareBeacon/secrets.h`.
   - Fill in your Firebase Web API key, device auth email/password, Unwired Labs API token, and wearer profile placeholders **locally**.
   - In `CareBeacon.ino`, replace `FIREBASE_RTD_HOST` with your own Firebase Realtime Database hostname.
2. **Install Arduino libraries:**
   - `ArduinoJson` (Benoit Blanchon)
   - `U8g2` (olikraus) — *only when OLED is connected*
   - `DHT sensor library` + `Adafruit Unified Sensor` — *only when DHT22 is connected*
3. **Flash via Arduino IDE:**
   - Board: `ESP32S3 Dev Module` · USB CDC On Boot: `Enabled` · Flash: `16MB` · PSRAM: `OPI PSRAM` · Serial Monitor: `115200`
4. **Apply Firebase RTDB rules:**
   - Use `docs/firebase-rules.template.json` after replacing `PASTE_CAREGIVER_UID_HERE` with your caregiver Auth UID.

---

## Security & Scope Notes

- Default demo configuration uses `DEMO_MODE=1`, dummy sensor readings, and `TLS_VERIFY_SERVER=0` (encrypted, **without** certificate verification). **Do not send real personal or location data in demo mode.**
- Before real-world testing, enable `TLS_VERIFY_SERVER=1`, upload a trusted root CA (`UFS:carebeacon-root.pem`), and rotate any demo geolocation token.
- `secrets.h` is strictly excluded via `.gitignore`.
- **Not a medical diagnostic or emergency-response device.**

---

## Roadmap

- [x] VVM601 firmware USB development build & Jio LTE registration
- [x] Initial Firebase RTDB schema, auth flow & dashboard HTML
- [ ] Add `website/styles.css`, `website/app.js`, and setup/test docs
- [ ] Complete hardware assembly (headers, SH1106 OLED, DHT22, 18650 + BMS power)
- [ ] Run and log end-to-end GNSS, Unwired Labs, Firebase RTDB, and TLS verification tests
