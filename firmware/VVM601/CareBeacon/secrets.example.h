#pragma once

// Copy this file to secrets.h and fill in locally. DO NOT commit secrets.h.
#define FIREBASE_API_KEY "PASTE_FIREBASE_WEB_API_KEY_HERE"
#define DEVICE_AUTH_EMAIL "PASTE_DEVICE_AUTH_EMAIL_HERE"
#define DEVICE_AUTH_PASSWORD "PASTE_DEVICE_AUTH_PASSWORD_HERE"
#define EXPECTED_DEVICE_UID "6Lkyw7jcUHc1BcxSlYlhxAYs1Sf1"
#define UNWIREDLABS_API_TOKEN "PASTE_UNWIREDLABS_API_TOKEN_HERE"

// Demo profile only. Replace locally if needed; never commit real personal details.
#define PROFILE_NAME "DEMO WEARER"
#define PROFILE_REGISTERED_PLACE "DEMO LOCATION"
#define PROFILE_EMERGENCY_CONTACT "NOT CONFIGURED"

// Demo telemetry values. These are test values, never real sensor measurements.
#define DUMMY_TEMPERATURE_C 25.4
#define DUMMY_HUMIDITY_PERCENT 48.2

// Development defaults: USB powered, no OLED/DHT hardware needed for the software test.
#define ENABLE_GNSS 1
#define ENABLE_CELL_FALLBACK 1
#define ENABLE_OLED 0
#define ENABLE_DHT22 0
#define ENABLE_DUMMY_SENSOR_DATA 1
#define DEMO_MODE 1

// DEVELOPMENT ONLY: TLS is encrypted but certificate validation is OFF.
// Set TLS_VERIFY_SERVER to 1 only after uploading a trusted CA certificate to EC200U UFS.
#define TLS_VERIFY_SERVER 0
