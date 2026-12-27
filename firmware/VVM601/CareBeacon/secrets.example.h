#pragma once

// Copy this file to secrets.h and fill in locally. DO NOT commit secrets.h.
//
// Device UID vs Caregiver UID:
// - EXPECTED_DEVICE_UID: Firebase Auth UID of the dedicated *wearable device* account.
//   This account is write-only for /devices/device_001/* in firebase-rules.template.json.
// - Caregiver UID (used ONLY in Firebase RTDB rules, NOT in firmware): the separate
//   Firebase Auth UID used by the caregiver web dashboard for read-only access.
#define FIREBASE_API_KEY "PASTE_FIREBASE_WEB_API_KEY_HERE"
#define FIREBASE_RTD_HOST "PASTE_FIREBASE_RTDB_HOST_HERE"
#define DEVICE_AUTH_EMAIL "PASTE_DEVICE_AUTH_EMAIL_HERE"
#define DEVICE_AUTH_PASSWORD "PASTE_DEVICE_AUTH_PASSWORD_HERE"
#define EXPECTED_DEVICE_UID "PASTE_DEVICE_UID_HERE"
#define UNWIREDLABS_API_TOKEN "PASTE_UNWIREDLABS_API_TOKEN_HERE"

// Demo profile only. Replace locally if needed; never commit real personal details.
#define PROFILE_NAME "DEMO WEARER"
#define PROFILE_REGISTERED_PLACE "DEMO LOCATION"
#define PROFILE_EMERGENCY_CONTACT "NOT CONFIGURED"

// Demo telemetry values. These are test values, never real sensor measurements.
#define DUMMY_TEMPERATURE_C 25.4
#define DUMMY_HUMIDITY_PERCENT 48.2

// Hardware & feature flags (OLED and DHT22 remain disabled until physically verified).
#define ENABLE_GNSS 1
#define ENABLE_CELL_FALLBACK 1
#define ENABLE_OLED 0
#define ENABLE_DHT22 0
#define ENABLE_DUMMY_SENSOR_DATA 1
#define DEMO_MODE 1

// TLS safety configuration (FAIL-CLOSED by default):
// - TLS_VERIFY_SERVER 1 requires CA_CERT_UFS_PATH uploaded to the EC200U UFS first.
// - ALLOW_INSECURE_TLS_DEV 0 keeps insecure TLS DISABLED by default.
//   DEMO_MODE alone does NOT authorize insecure TLS.
// - Set TLS_VERIFY_SERVER 0 AND ALLOW_INSECURE_TLS_DEV 1 (with DEMO_MODE 1) ONLY for
//   disposable test credentials and dummy data. NEVER use real Firebase credentials,
//   real wearer info, or real location data without server-certificate verification.
#define TLS_VERIFY_SERVER 1
#define ALLOW_INSECURE_TLS_DEV 0
#define CA_CERT_UFS_PATH "UFS:carebeacon-root.pem"

// Location history retention — FUTURE POLICY TARGETS ONLY (not implemented).
// Firmware does NOT enforce these limits or automatically delete RTDB history records.
#define HISTORY_RETENTION_DAYS 14
#define HISTORY_MAX_ENTRIES 500
