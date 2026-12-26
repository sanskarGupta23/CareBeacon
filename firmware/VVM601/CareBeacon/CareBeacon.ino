/*
 * CAREBEACON - SOFTWARE RELEASE / USB DEVELOPMENT BUILD
 * Controller: VVM601 (ESP32-S3 + Quectel EC200U)
 * Data link: Jio LTE via EC200U AT-command HTTP(S)
 * Location: GNSS primary; Unwired Labs LTE-cell fallback
 * Backend: Firebase Authentication REST + Realtime Database REST
 *
 * USB is the only assumed power source in this release. No battery
 * percentage is measured or fabricated. `power_source` is written as USB.
 *
 * OLED and DHT22 code is included but disabled by default because the
 * header/display/sensor are not currently assembled. Enable in secrets.h
 * after the wiring is physically completed and verified in secrets.h.
 *
 * IMPORTANT SECURITY NOTE:
 * - DEMO_MODE uploads clearly-labelled sample sensor data.
 * - TLS verification must be enabled and a trusted CA installed before
 *   sending real wearer names, contact details or real location data.
 */

#include <Arduino.h>
#include <ArduinoJson.h>
#include <math.h>
#include "secrets.h"

#if ENABLE_OLED
  #include <Wire.h>
  #include <U8g2lib.h>
#endif
#if ENABLE_DHT22
  #include <DHT.h>
#endif

// ---------------- VVM601 / EC200U UART ----------------
static constexpr int MODEM_RX_PIN = 40;  // ESP32 RX <- EC200U TX
static constexpr int MODEM_TX_PIN = 41;  // ESP32 TX -> EC200U RX
static constexpr int MODEM_POWER_PIN = 42;
static constexpr uint32_t MODEM_BAUD = 115200;
#define SerialAT Serial1

// ---------------- Optional hardware -------------------
#if ENABLE_OLED
static constexpr int OLED_SDA_PIN = 8;
static constexpr int OLED_SCL_PIN = 9;
U8G2_SH1106_128X64_NONAME_F_HW_I2C oled(
  U8G2_R0, U8X8_PIN_NONE, OLED_SCL_PIN, OLED_SDA_PIN
);
bool oledReady = false;
#endif

#if ENABLE_DHT22
static constexpr int DHT_DATA_PIN = 4;
DHT dht(DHT_DATA_PIN, DHT22);
#endif

// ---------------- Endpoint and project config ---------
static const char FIREBASE_AUTH_URL[] =
  "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=";
static const char FIREBASE_REFRESH_URL[] =
  "https://securetoken.googleapis.com/v1/token?key=";
static const char FIREBASE_RTD_HOST[] =
  "YOUR_PROJECT_ID-default-rtdb.YOUR_REGION.firebasedatabase.app";
// Current Unwired Labs Geolocation API v2 endpoint (Asia-Pacific region).
static const char UNWIREDLABS_URL[] = "https://ap1.unwiredlabs.com/v2/process";
static const char APN[] = "JioNet";

// ---------------- Runtime state -----------------------
struct LocationFix {
  bool valid = false;
  double lat = 0;
  double lon = 0;
  double accuracyM = NAN;
  double hdop = NAN;
  String source;
  String place;
  String fallback;
  uint32_t fixAt = 0;
};

struct CellInfo {
  uint32_t tac = 0;
  uint32_t cid = 0;
  int pci = -1;
  int rsrp = -999;
  int mcc = -1;
  int mnc = -1;
  bool serving = false;
};

String firebaseIdToken;
String firebaseRefreshToken;
uint32_t firebaseTokenExpiryMs = 0;
bool firebaseAuthenticated = false;
bool modemReady = false;
bool simReady = false;
bool networkRegistered = false;
bool packetDataReady = false;
bool gnssCommandSupported = false;
bool gnssStarted = false;
bool gnssFixEver = false;
bool cellFallbackActive = false;
int csqValue = -1;
int signalDbm = -999;
String operatorName = "Jio";
String networkInfo = "Not checked";
String lastError = "";
LocationFix latestFix;

uint32_t bootMs = 0;
uint32_t lastNetworkCheckMs = 0;
uint32_t lastGnssPollMs = 0;
uint32_t lastGnssStartAttemptMs = 0;
uint32_t lastGnssFixMs = 0;
uint32_t locationBootMs = 0;
bool locationUploadPending = false;
uint32_t lastLocationUploadRetryMs = 0;
uint32_t lastCellLookupMs = 0;
uint32_t lastStatusUploadMs = 0;
uint32_t lastSensorUploadMs = 0;
uint32_t lastProfileUploadMs = 0;
uint32_t lastDisplayMs = 0;

static constexpr uint32_t GNSS_INITIAL_WINDOW_MS = 5UL * 60UL * 1000UL;
static constexpr uint32_t GNSS_RETRY_INTERVAL_MS = 15000UL;
static constexpr uint32_t GNSS_START_RETRY_MS = 60000UL;
static constexpr uint32_t LOCATION_UPLOAD_RETRY_MS = 30000UL;
static constexpr uint32_t CELL_LOOKUP_INTERVAL_MS = 120000UL;
static constexpr uint32_t STATUS_UPLOAD_INTERVAL_MS = 30000UL;
static constexpr uint32_t PROFILE_UPLOAD_INTERVAL_MS = 300000UL;
static constexpr uint32_t SENSOR_UPLOAD_INTERVAL_MS = 60000UL;
static constexpr uint32_t NETWORK_CHECK_INTERVAL_MS = 15000UL;
static constexpr uint32_t DISPLAY_INTERVAL_MS = 1000UL;
static constexpr uint32_t TOKEN_REFRESH_EARLY_MS = 5UL * 60UL * 1000UL;

// ------------------------------------------------------
// Utility helpers
// ------------------------------------------------------
static bool isFinalOK(const String &s) {
  return s.indexOf("\r\nOK\r\n") >= 0 || s.endsWith("\nOK\r\n") || s.endsWith("\r\nOK");
}
static bool hasError(const String &s) {
  return s.indexOf("\r\nERROR\r\n") >= 0 || s.indexOf("+CME ERROR:") >= 0 ||
         s.indexOf("+CMS ERROR:") >= 0;
}
static String trimCopy(String s) { s.trim(); return s; }
static bool isPlaceholder(const char *s) {
  return !s || !*s || String(s).startsWith("PASTE_");
}
static String jsonEscape(const String &in) {
  String out; out.reserve(in.length() + 8);
  for (size_t i = 0; i < in.length(); ++i) {
    char c = in[i];
    if (c == '"' || c == '\\') { out += '\\'; out += c; }
    else if (c == '\n') out += "\\n";
    else if (c == '\r') out += "\\r";
    else if (c == '\t') out += "\\t";
    else out += c;
  }
  return out;
}
static String urlEncode(const String &s) {
  const char *hex = "0123456789ABCDEF";
  String out; out.reserve(s.length() * 3);
  for (size_t i = 0; i < s.length(); ++i) {
    const uint8_t c = (uint8_t)s[i];
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
        (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '~') out += (char)c;
    else { out += '%'; out += hex[c >> 4]; out += hex[c & 0x0F]; }
  }
  return out;
}
static uint32_t parseHex(const String &value) {
  String v = value; v.trim();
  if (!v.length() || v == "-") return 0;
  return (uint32_t)strtoul(v.c_str(), nullptr, 16);
}

// Quote-aware CSV parser for modem lines containing quoted cell type/radio.
static int splitCsv(const String &line, String *out, int maxFields) {
  int count = 0; String token; bool quoted = false;
  for (size_t i = 0; i < line.length(); ++i) {
    char c = line[i];
    if (c == '"') { quoted = !quoted; continue; }
    if (c == ',' && !quoted) {
      if (count < maxFields) out[count++] = trimCopy(token);
      token = "";
    } else token += c;
  }
  if (count < maxFields) out[count++] = trimCopy(token);
  return count;
}

// ------------------------------------------------------
// Modem AT command transport
// ------------------------------------------------------
static void clearModemRx() { while (SerialAT.available()) (void)SerialAT.read(); }

static String readUntilFinal(uint32_t timeoutMs, const char *extraMarker = nullptr) {
  String response; response.reserve(512);
  uint32_t start = millis();
  while (millis() - start < timeoutMs) {
    while (SerialAT.available()) response += (char)SerialAT.read();
    if (isFinalOK(response) || hasError(response)) break;
    if (extraMarker && response.indexOf(extraMarker) >= 0) break;
    delay(2);
  }
  return response;
}

static String sendAT(const String &command, uint32_t timeoutMs = 5000) {
  clearModemRx();
  Serial.print("\n>> "); Serial.println(command);
  SerialAT.print(command); SerialAT.write('\r');
  String response = readUntilFinal(timeoutMs);
  if (response.length()) Serial.print(response);
  else Serial.println("[AT timeout]");
  return response;
}

static bool waitForPrompt(const String &command, const char *prompt, uint32_t timeoutMs, String *captured = nullptr) {
  clearModemRx();
  Serial.print("\n>> "); Serial.println(command);
  SerialAT.print(command); SerialAT.write('\r');
  String response; response.reserve(256);
  uint32_t start = millis();
  while (millis() - start < timeoutMs) {
    while (SerialAT.available()) response += (char)SerialAT.read();
    if (response.indexOf(prompt) >= 0) {
      if (captured) *captured = response;
      return true;
    }
    if (hasError(response)) break;
    delay(2);
  }
  if (captured) *captured = response;
  Serial.println(response.length() ? response : "[prompt timeout]");
  return false;
}

static String readUntilText(const char *marker, uint32_t timeoutMs) {
  String response; response.reserve(1024);
  uint32_t start = millis();
  while (millis() - start < timeoutMs) {
    while (SerialAT.available()) response += (char)SerialAT.read();
    if (response.indexOf(marker) >= 0) break;
    delay(2);
  }
  return response;
}

static bool modemPowerOn() {
  pinMode(MODEM_POWER_PIN, OUTPUT);
  // Previously used VVM601 startup pulse from the working AT test.
  digitalWrite(MODEM_POWER_PIN, LOW); delay(100);
  digitalWrite(MODEM_POWER_PIN, HIGH); delay(1000);
  digitalWrite(MODEM_POWER_PIN, LOW); delay(5000);
  SerialAT.begin(MODEM_BAUD, SERIAL_8N1, MODEM_RX_PIN, MODEM_TX_PIN);
  delay(1000);
  for (int i = 0; i < 5; ++i) {
    if (sendAT("AT", 3000).indexOf("OK") >= 0) return true;
    delay(1500);
  }
  return false;
}

static bool checkSimAndNetwork() {
  String pin = sendAT("AT+CPIN?", 5000);
  simReady = pin.indexOf("+CPIN: READY") >= 0;
  String reg = sendAT("AT+CEREG?", 5000);
  int p = reg.indexOf("+CEREG:");
  networkRegistered = false;
  if (p >= 0) {
    int colon = reg.indexOf(':', p), comma = reg.indexOf(',', colon + 1);
    if (comma >= 0) {
      String stat = reg.substring(comma + 1);
      int next = stat.indexOf(','); if (next >= 0) stat = stat.substring(0, next);
      stat.trim(); int v = stat.toInt(); networkRegistered = (v == 1 || v == 5);
    }
  }
  String csq = sendAT("AT+CSQ", 4000);
  int cp = csq.indexOf("+CSQ:");
  if (cp >= 0) {
    int colon = csq.indexOf(':', cp), comma = csq.indexOf(',', colon + 1);
    if (comma > colon) {
      String v = csq.substring(colon + 1, comma); v.trim(); csqValue = v.toInt();
      signalDbm = (csqValue >= 0 && csqValue <= 31) ? (-113 + 2 * csqValue) : -999;
    }
  }
  String nw = sendAT("AT+QNWINFO", 4000);
  int n = nw.indexOf("+QNWINFO:");
  if (n >= 0) { int e = nw.indexOf('\n', n); networkInfo = trimCopy(nw.substring(n, e < 0 ? nw.length() : e)); }
  return simReady && networkRegistered;
}

static bool activatePdp() {
  String q = sendAT("AT+QIACT?", 7000);
  if (q.indexOf("+QIACT: 1,1,1") >= 0) { packetDataReady = true; return true; }
  String apn = String("AT+QICSGP=1,1,\"") + APN + "\",\"\",\"\",1";
  if (!isFinalOK(sendAT(apn, 7000))) return false;
  String act = sendAT("AT+QIACT=1", 150000);
  if (!isFinalOK(act)) Serial.println("QIACT final OK not seen; checking context state...");
  q = sendAT("AT+QIACT?", 10000);
  packetDataReady = q.indexOf("+QIACT: 1,1,1") >= 0;
  if (!packetDataReady) lastError = "PDP context inactive";
  return packetDataReady;
}

// ------------------------------------------------------
// Quectel HTTP(S) transport
// ------------------------------------------------------
static bool configureHttpTls() {
  bool ok = true;
  ok &= isFinalOK(sendAT("AT+QHTTPCFG=\"contextid\",1"));
  ok &= isFinalOK(sendAT("AT+QHTTPCFG=\"sslctxid\",1"));
  ok &= isFinalOK(sendAT("AT+QHTTPCFG=\"requestheader\",0"));
  ok &= isFinalOK(sendAT("AT+QHTTPCFG=\"responseheader\",0"));
  ok &= isFinalOK(sendAT("AT+QSSLCFG=\"sslversion\",1,3")); // TLS 1.2 on EC200U firmware.
  ok &= isFinalOK(sendAT("AT+QSSLCFG=\"ciphersuite\",1,0xFFFF"));
  sendAT("AT+QSSLCFG=\"sni\",1,1", 4000);
#if TLS_VERIFY_SERVER
  ok &= isFinalOK(sendAT("AT+QSSLCFG=\"cacert\",1,\"UFS:carebeacon-root.pem\""));
  ok &= isFinalOK(sendAT("AT+QSSLCFG=\"seclevel\",1,1")); // Server certificate verification.
#else
  if (!DEMO_MODE) {
    Serial.println("Refusing insecure TLS: DEMO_MODE must be true when TLS_VERIFY_SERVER is false.");
    return false;
  }
  Serial.println("WARNING: DEMO TLS MODE - encrypted session without server certificate validation.");
  ok &= isFinalOK(sendAT("AT+QSSLCFG=\"seclevel\",1,0"));
#endif
  return ok;
}

static bool setHttpUrl(const String &url) {
  if (url.length() < 7 || url.length() > 2048) return false;
  if (!waitForPrompt("AT+QHTTPURL=" + String(url.length()) + ",80", "CONNECT", 125000)) return false;
  SerialAT.write((const uint8_t *)url.c_str(), url.length()); // exact URL byte count; no CR/LF
  String r = readUntilFinal(90000);
  if (r.length()) Serial.print(r);
  return isFinalOK(r);
}

struct HttpResult { bool transportOk = false; int status = -1; String body; String urc; };

static HttpResult httpBodyRequest(const String &url, const String &body, bool post, bool formEncoded = false) {
  HttpResult result;
  if (!packetDataReady && !activatePdp()) return result;
  if (!isFinalOK(sendAT(String("AT+QHTTPCFG=\"contenttype\",") + (formEncoded ? "0" : "4"), 5000))) return result;
  if (!setHttpUrl(url)) return result;

  String command = String(post ? "AT+QHTTPPOST=" : "AT+QHTTPPUT=") + String(body.length()) + ",120,120";
  if (!waitForPrompt(command, "CONNECT", 125000)) return result;
  Serial.printf("Sending HTTP(S) %s body: %u bytes\n", post ? "POST" : "PUT", (unsigned)body.length());
  SerialAT.write((const uint8_t *)body.c_str(), body.length());

  String marker = post ? "+QHTTPPOST:" : "+QHTTPPUT:";
  result.urc = readUntilText(marker.c_str(), 150000);
  if (!result.urc.length()) { Serial.println("[HTTP result URC timeout]"); return result; }
  Serial.println(result.urc);

  int p = result.urc.indexOf(marker);
  if (p >= 0) {
    int colon = result.urc.indexOf(':', p);
    String values = result.urc.substring(colon + 1); values.trim();
    int comma1 = values.indexOf(',');
    int comma2 = comma1 >= 0 ? values.indexOf(',', comma1 + 1) : -1;
    if (comma1 >= 0) {
      String err = values.substring(0, comma1); err.trim();
      if (err.toInt() == 0) {
        if (comma2 >= 0) { String code = values.substring(comma1 + 1, comma2); code.trim(); result.status = code.toInt(); }
        result.transportOk = true;
      }
    }
  }

  // Read the response body when the request returns one (e.g. Firebase Auth or Unwired Labs).
  if (result.transportOk) {
    // QHTTPPOST/PUT URC has: <err>,<HTTP status>,<response body length>.
    // Skip QHTTPREAD for 204/empty responses (Firebase print=silent).
    int bodyLength = -1;
    int urcPos = result.urc.indexOf(marker);
    if (urcPos >= 0) {
      int colon = result.urc.indexOf(':', urcPos);
      String vals = result.urc.substring(colon + 1); vals.trim();
      int comma1 = vals.indexOf(',');
      int comma2 = comma1 >= 0 ? vals.indexOf(',', comma1 + 1) : -1;
      if (comma2 >= 0) { String len = vals.substring(comma2 + 1); len.trim(); bodyLength = len.toInt(); }
    }
    if (bodyLength > 0) {
      if (!waitForPrompt("AT+QHTTPREAD=80", "CONNECT", 15000)) return result;
      result.body = readUntilText("+QHTTPREAD:", 90000);
      // Strip the leading CONNECT and trailing OK/+QHTTPREAD trailer.
      int connect = result.body.indexOf("CONNECT");
      if (connect >= 0) result.body.remove(0, connect + 7);
      int trailer = result.body.indexOf("\r\nOK\r\n");
      if (trailer >= 0) result.body = result.body.substring(0, trailer);
      int markerAt = result.body.indexOf("+QHTTPREAD:");
      if (markerAt >= 0) result.body = result.body.substring(0, markerAt);
      result.body.trim();
    }
    // Never print HTTP response bodies: Firebase Auth bodies contain bearer tokens.
  }
  return result;
}

// ------------------------------------------------------
// Firebase authentication and RTDB
// ------------------------------------------------------
static bool firebaseSignIn() {
  firebaseAuthenticated = false;
  if (isPlaceholder(FIREBASE_API_KEY) || isPlaceholder(DEVICE_AUTH_EMAIL) || isPlaceholder(DEVICE_AUTH_PASSWORD)) {
    Serial.println("Fill FIREBASE_API_KEY, DEVICE_AUTH_EMAIL and DEVICE_AUTH_PASSWORD in secrets.h.");
    return false;
  }
  StaticJsonDocument<768> req;
  req["email"] = DEVICE_AUTH_EMAIL;
  req["password"] = DEVICE_AUTH_PASSWORD;
  req["returnSecureToken"] = true;
  String body; serializeJson(req, body);
  String url = String(FIREBASE_AUTH_URL) + FIREBASE_API_KEY;
  HttpResult r = httpBodyRequest(url, body, true, false);
  if (!r.transportOk || r.status != 200) {
    Serial.printf("Firebase sign-in failed. HTTP=%d modem response=%s\n", r.status, r.urc.c_str());
    return false;
  }
  StaticJsonDocument<4096> doc;
  DeserializationError err = deserializeJson(doc, r.body);
  if (err) { Serial.printf("Firebase Auth JSON parse failed: %s\n", err.c_str()); return false; }
  String uid = doc["localId"] | "";
  if (uid != EXPECTED_DEVICE_UID) {
    Serial.printf("UID mismatch. Expected %s, got %s. Refusing RTDB write.\n", EXPECTED_DEVICE_UID, uid.c_str());
    return false;
  }
  firebaseIdToken = doc["idToken"] | "";
  firebaseRefreshToken = doc["refreshToken"] | "";
  const char *expiresText = doc["expiresIn"] | "3600";
  uint32_t expiresSec = (uint32_t)strtoul(expiresText, nullptr, 10);
  firebaseTokenExpiryMs = millis() + (expiresSec > 60 ? (expiresSec - 60) * 1000UL : 300000UL);
  firebaseAuthenticated = firebaseIdToken.length() > 100;
  Serial.println(firebaseAuthenticated ? "Firebase device account authenticated; UID verified." : "Firebase ID token missing.");
  return firebaseAuthenticated;
}

static bool firebaseRefresh() {
  if (firebaseRefreshToken.length() == 0) return firebaseSignIn();
  String body = "grant_type=refresh_token&refresh_token=" + urlEncode(firebaseRefreshToken);
  String url = String(FIREBASE_REFRESH_URL) + FIREBASE_API_KEY;
  HttpResult r = httpBodyRequest(url, body, true, true);
  if (!r.transportOk || r.status != 200) {
    Serial.printf("Firebase token refresh failed (HTTP %d); re-authenticating.\n", r.status);
    firebaseAuthenticated = false;
    return firebaseSignIn();
  }
  StaticJsonDocument<4096> doc;
  if (deserializeJson(doc, r.body)) { firebaseAuthenticated = false; return false; }
  String uid = doc["user_id"] | "";
  if (uid != EXPECTED_DEVICE_UID) { Serial.println("UID mismatch during refresh."); return false; }
  firebaseIdToken = doc["id_token"] | "";
  String newRefresh = doc["refresh_token"] | "";
  if (newRefresh.length()) firebaseRefreshToken = newRefresh;
  const char *expiresText = doc["expires_in"] | "3600";
  uint32_t expiresSec = (uint32_t)strtoul(expiresText, nullptr, 10);
  firebaseTokenExpiryMs = millis() + (expiresSec > 60 ? (expiresSec - 60) * 1000UL : 300000UL);
  firebaseAuthenticated = firebaseIdToken.length() > 100;
  return firebaseAuthenticated;
}

static bool ensureFirebaseAuth() {
  if (!firebaseAuthenticated) return firebaseSignIn();
  if ((int32_t)(millis() - firebaseTokenExpiryMs) >= 0) return firebaseRefresh();
  return true;
}

static bool firebasePut(const String &path, const String &json) {
  if (!ensureFirebaseAuth()) return false;
  String url = String("https://") + FIREBASE_RTD_HOST + path + ".json?auth=" + firebaseIdToken + "&print=silent";
  HttpResult r = httpBodyRequest(url, json, false, false);
  bool ok = r.transportOk && (r.status == 200 || r.status == 204);
  Serial.printf("RTDB PUT %s -> HTTP %d (%s)\n", path.c_str(), r.status, ok ? "OK" : "FAILED");
  return ok;
}

static String firebaseTimestampJson(const String &field = "timestamp") {
  (void)field;
  return "{\".sv\":\"timestamp\"}";
}

static bool uploadProfile() {
  StaticJsonDocument<512> doc;
  doc["name"] = PROFILE_NAME;
  doc["registered_place"] = PROFILE_REGISTERED_PLACE;
  doc["emergency_contact"] = PROFILE_EMERGENCY_CONTACT;
  doc["power_source"] = "USB";
  doc["profile_source"] = "FIRMWARE_CONFIG";
  doc["test_mode"] = DEMO_MODE;
  String body; serializeJson(doc, body);
  return firebasePut("/devices/device_001/profile", body);
}

static bool uploadStatus() {
  StaticJsonDocument<768> doc;
  doc["online"] = (networkRegistered && packetDataReady);
  doc["network_status"] = networkRegistered ? "registered" : "searching";
  doc["network_type"] = "LTE Cat-1";
  doc["operator"] = operatorName;
  if (signalDbm != -999) doc["signal_dbm"] = signalDbm;
  if (csqValue >= 0 && csqValue <= 31) doc["csq"] = csqValue;
  doc["power_source"] = "USB";
  doc["last_seen"][".sv"] = "timestamp";
  doc["updated_at"][".sv"] = "timestamp";
  doc["test_mode"] = DEMO_MODE;
  doc["location_source"] = latestFix.valid ? latestFix.source : "PENDING";
  String body; serializeJson(doc, body);
  return firebasePut("/devices/device_001/status", body);
}

static bool uploadSensorData() {
  StaticJsonDocument<512> doc;
  bool hasSensor = false;
#if ENABLE_DHT22
  float h = dht.readHumidity();
  float t = dht.readTemperature();
  if (!isnan(h) && !isnan(t)) {
    doc["temperature_c"] = t;
    doc["humidity_percent"] = h;
    doc["reading_source"] = "DHT22";
    doc["test_mode"] = false;
    hasSensor = true;
  }
#endif
#if DEMO_MODE && ENABLE_DUMMY_SENSOR_DATA
  if (!hasSensor) {
    doc["temperature_c"] = DUMMY_TEMPERATURE_C;
    doc["humidity_percent"] = DUMMY_HUMIDITY_PERCENT;
    doc["reading_source"] = "DUMMY_TEST";
    doc["test_mode"] = true;
    hasSensor = true;
  }
#endif
  if (!hasSensor) return false;
  doc["updated_at"][".sv"] = "timestamp";
  String body; serializeJson(doc, body);
  return firebasePut("/devices/device_001/data", body);
}

static bool uploadLocation(const LocationFix &fix) {
  if (!fix.valid) return false;
  StaticJsonDocument<768> doc;
  doc["latitude"] = fix.lat;
  doc["longitude"] = fix.lon;
  doc["source"] = fix.source;
  if (isfinite(fix.accuracyM)) doc["accuracy"] = fix.accuracyM;
  if (isfinite(fix.hdop)) doc["hdop"] = fix.hdop;
  if (fix.place.length()) doc["place"] = fix.place;
  if (fix.fallback.length()) doc["fallback"] = fix.fallback;
  doc["timestamp"][".sv"] = "timestamp";
  String body; serializeJson(doc, body);
  bool ok = firebasePut("/devices/device_001/gps", body);
  if (ok) {
    String key = String("e_") + String(esp_random(), HEX) + String(millis(), HEX);
    String historyPath = String("/devices/device_001/location_history/") + key;
    firebasePut(historyPath, body);
  }
  return ok;
}

// ------------------------------------------------------
// GNSS: primary positioning
// ------------------------------------------------------
static bool startGnss() {
  lastGnssStartAttemptMs = millis();
#if !ENABLE_GNSS
  Serial.println("GNSS disabled in secrets.h.");
  return false;
#else
  // Some EC200U firmware/variants expose a separate GNSS power command.
  // Try it first; if unsupported, continue to the standard QGPS start.
  String power = sendAT("AT+QGPSPOWER=1", 5000);
  if (!isFinalOK(power) && hasError(power)) {
    Serial.println("QGPSPOWER is not supported/rejected by this firmware; probing QGPS.");
  }

  String q = sendAT("AT+QGPS?", 4000);
  if (q.indexOf("+QGPS: 1") >= 0) {
    gnssCommandSupported = true; gnssStarted = true; return true;
  }

  String r = sendAT("AT+QGPS=1", 7000);
  if (isFinalOK(r) || r.indexOf("+QGPS: 1") >= 0) {
    gnssCommandSupported = true; gnssStarted = true; return true;
  }

  gnssCommandSupported = false;
  gnssStarted = false;
  Serial.println("GNSS start unavailable/rejected; LTE cell fallback remains enabled and GNSS start will be retried.");
  return false;
#endif
}

static bool readGnssFix(LocationFix &fix) {
#if !ENABLE_GNSS
  return false;
#else
  if (!gnssStarted) return false;
  String r = sendAT("AT+QGPSLOC=2", 7000);
  int p = r.indexOf("+QGPSLOC:");
  if (p < 0 || r.indexOf("ERROR") >= 0) return false;
  int lineEnd = r.indexOf('\n', p);
  String payload = r.substring(r.indexOf(':', p) + 1, lineEnd < 0 ? r.length() : lineEnd);
  String fields[16]; int count = splitCsv(payload, fields, 16);
  if (count < 11) return false;
  double lat = fields[1].toDouble();
  double lon = fields[2].toDouble();
  double hdop = fields[3].toDouble();
  int fixType = fields[5].toInt();
  int satellites = fields[10].toInt();
  if (!isfinite(lat) || !isfinite(lon) || fabs(lat) > 90 || fabs(lon) > 180 || fixType < 2) return false;
  fix.valid = true;
  fix.lat = lat; fix.lon = lon;
  fix.hdop = isfinite(hdop) ? hdop : NAN;
  // EC200U reports HDOP, not a guaranteed metre accuracy. Keep accuracy unset.
  fix.accuracyM = NAN;
  fix.source = "GNSS";
  fix.place = "GNSS position";
  fix.fallback = "";
  fix.fixAt = millis();
  lastGnssFixMs = fix.fixAt;
  Serial.printf("GNSS fix: %.6f, %.6f | HDOP %.1f | fix %d | satellites %d\n", lat, lon, hdop, fixType, satellites);
  return true;
#endif
}

// ------------------------------------------------------
// LTE cell information -> Unwired Labs location API
// ------------------------------------------------------
static int parseCellInfo(const String &raw, CellInfo *cells, int maxCells, int &mcc, int &mnc) {
  int count = 0;
  int pos = 0;
  while (pos < (int)raw.length() && count < maxCells) {
    int q = raw.indexOf("+QCELLINFO:", pos);
    if (q < 0) break;
    int e = raw.indexOf('\n', q);
    String line = trimCopy(raw.substring(q + 11, e < 0 ? raw.length() : e));
    pos = e < 0 ? raw.length() : e + 1;
    String f[20]; int n = splitCsv(line, f, 20);
    if (n < 13 || !f[1].equalsIgnoreCase("LTE")) continue;
    bool serving = f[0].indexOf("servingcell") >= 0;
    CellInfo c;
    c.serving = serving;
    c.mcc = f[2].toInt();
    c.mnc = f[3].toInt();
    c.tac = parseHex(f[4]);
    c.cid = parseHex(f[5]);
    c.pci = f[6].toInt();
    c.rsrp = (f[10] == "-") ? -999 : f[10].toInt();
    if (c.cid == 0 || c.mcc < 0 || c.mnc < 0 || c.tac > 65535 || c.pci < 0 || c.pci > 503) continue;
    if (count == 0 || serving) { mcc = c.mcc; mnc = c.mnc; }
    if (serving && count > 0) {
      // Insert the serving cell at index 0; neighbours follow it.
      for (int k = count; k > 0; --k) cells[k] = cells[k - 1];
      cells[0] = c;
      ++count;
    } else {
      cells[count++] = c;
    }
  }
  // Keep serving cell first; if no serving record, do not call API.
  if (count > 0 && !cells[0].serving) return 0;
  return count;
}

static bool locateByCellTowers(LocationFix &fix) {
#if !ENABLE_CELL_FALLBACK
  return false;
#else
  if (isPlaceholder(UNWIREDLABS_API_TOKEN)) {
    Serial.println("Unwired Labs token missing in secrets.h; cell fallback cannot resolve coordinates.");
    return false;
  }
  String raw = sendAT("AT+QCELLINFO?", 12000);
  if (raw.indexOf("+QCELLINFO:") < 0) {
    Serial.println("No QCELLINFO records received.");
    return false;
  }
  CellInfo cells[7]; int mcc = -1, mnc = -1;
  int count = parseCellInfo(raw, cells, 7, mcc, mnc);
  if (count <= 0) { Serial.println("No valid LTE serving cell parsed from QCELLINFO."); return false; }

  StaticJsonDocument<1536> req;
  req["token"] = UNWIREDLABS_API_TOKEN;
  req["radio"] = "lte";
  req["mcc"] = mcc;
  req["mnc"] = mnc;
  req["address"] = 1;
  req["accept-language"] = "en";
  JsonArray arr = req.createNestedArray("cells");
  for (int i = 0; i < count; ++i) {
    JsonObject c = arr.createNestedObject();
    c["lac"] = cells[i].tac;   // Unwired Labs uses `lac` for LTE TAC.
    c["cid"] = cells[i].cid;   // Hex modem ECI converted to decimal integer.
    c["psc"] = cells[i].pci;   // LTE PCI.
    if (cells[i].rsrp != -999) c["signal"] = cells[i].rsrp;
  }
  String body; serializeJson(req, body);
  HttpResult r = httpBodyRequest(UNWIREDLABS_URL, body, true, false);
  if (!r.transportOk || r.status != 200) {
    Serial.printf("Unwired Labs HTTP failure: %d\n", r.status);
    return false;
  }
  StaticJsonDocument<3072> response;
  DeserializationError err = deserializeJson(response, r.body);
  if (err) { Serial.printf("Unwired Labs JSON parse error: %s\n", err.c_str()); return false; }
  String status = response["status"] | "error";
  if (status != "ok") {
    Serial.printf("Unwired Labs error: %s\n", (const char *)(response["message"] | "unknown"));
    return false;
  }
  double lat = response["lat"] | NAN;
  double lon = response["lon"] | NAN;
  if (!isfinite(lat) || !isfinite(lon) || fabs(lat) > 90 || fabs(lon) > 180) return false;
  fix.valid = true; fix.lat = lat; fix.lon = lon;
  fix.accuracyM = response["accuracy"] | NAN;
  fix.hdop = NAN;
  fix.source = "CELL_UNWIREDLABS";
  fix.place = response["address"] | "Cell-tower estimate";
  fix.fallback = response["fallback"] | "";
  fix.fixAt = millis();
  Serial.printf("Cell estimate: %.6f, %.6f | accuracy %.0f m | %s\n", lat, lon, fix.accuracyM, fix.place.c_str());
  return true;
#endif
}

// ------------------------------------------------------
// OLED output (optional; local profile values, USB power)
// ------------------------------------------------------
#if ENABLE_OLED
static void initOled() {
  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN);
  Wire.setClock(100000);
  oled.begin();
  oled.setFont(u8g2_font_5x8_tf);
  oledReady = true;
}
static void updateOled() {
  if (!oledReady) return;
  oled.clearBuffer();
  oled.drawStr(0, 8, "CAREBEACON");
  String nameLine = String("NAME: ") + PROFILE_NAME;
  String placeLine = String("PLACE: ") + PROFILE_REGISTERED_PLACE;
  String contactLine = String("CONTACT: ") + PROFILE_EMERGENCY_CONTACT;
  nameLine = nameLine.substring(0, 24);
  placeLine = placeLine.substring(0, 24);
  contactLine = contactLine.substring(0, 24);
  oled.drawStr(0, 21, nameLine.c_str());
  oled.drawStr(0, 33, placeLine.c_str());
  oled.drawStr(0, 45, contactLine.c_str());
  oled.drawStr(0, 59, "POWER: USB");
  oled.sendBuffer();
}
#endif

// ------------------------------------------------------
// Main workflow
// ------------------------------------------------------
static void publishIfChangedOrFirst(LocationFix &candidate) {
  if (!candidate.valid) return;
  bool changed = !latestFix.valid || fabs(latestFix.lat - candidate.lat) > 0.00001 ||
                 fabs(latestFix.lon - candidate.lon) > 0.00001 || latestFix.source != candidate.source;
  latestFix = candidate;
  if (changed) locationUploadPending = true;
  if (locationUploadPending && packetDataReady && firebaseAuthenticated &&
      (lastLocationUploadRetryMs == 0 || millis() - lastLocationUploadRetryMs >= LOCATION_UPLOAD_RETRY_MS)) {
    lastLocationUploadRetryMs = millis();
    if (uploadLocation(latestFix)) locationUploadPending = false;
  }
}

static void connectAndAuthenticate() {
  Serial.println("\n=== CAREBEACON USB SOFTWARE BUILD ===");
  Serial.println("Power source: USB | LTE upload: Jio SIM | No battery monitor");
  modemReady = modemPowerOn();
  if (!modemReady) { lastError = "Modem not responding"; return; }
  sendAT("ATE0", 3000);
  sendAT("AT+CMEE=2", 3000);
  sendAT("ATI", 5000);
  if (!checkSimAndNetwork()) { lastError = "SIM not ready or LTE not registered"; return; }
  if (!activatePdp()) { lastError = "LTE packet data activation failed"; return; }
  if (!configureHttpTls()) { lastError = "HTTP/TLS configuration failed"; return; }
  firebaseAuthenticated = firebaseSignIn();
  if (!firebaseAuthenticated) { lastError = "Firebase sign-in failed"; return; }
  lastProfileUploadMs = millis();
  uploadProfile();
  lastStatusUploadMs = millis();
  uploadStatus();
  lastSensorUploadMs = millis();
  uploadSensorData();
  startGnss();
  locationBootMs = millis();
  Serial.println("Startup complete. GNSS acquisition window: 5 minutes.");
}

void setup() {
  Serial.begin(115200);
  delay(1500);
  bootMs = millis();
  locationBootMs = bootMs;
#if ENABLE_OLED
  initOled(); updateOled();
#endif
#if ENABLE_DHT22
  dht.begin();
#endif
  connectAndAuthenticate();
  lastNetworkCheckMs = millis();
  lastGnssPollMs = 0;
  lastCellLookupMs = 0;
}

void loop() {
  const uint32_t now = millis();

  // Recover modem/network after a transient registration loss.
  if (now - lastNetworkCheckMs >= NETWORK_CHECK_INTERVAL_MS) {
    lastNetworkCheckMs = now;
    if (!modemReady || !checkSimAndNetwork() || !packetDataReady) {
      Serial.println("LTE link check failed; retrying PDP activation.");
      modemReady = true; // UART is still initialized; do not repeat power pulse.
      packetDataReady = activatePdp();
    }
    if (packetDataReady && !firebaseAuthenticated) {
      if (firebaseSignIn()) {
        lastProfileUploadMs = now;
        uploadProfile();
        lastStatusUploadMs = now;
        uploadStatus();
      }
    }
  }

  // Retry GNSS startup periodically if the module/firmware rejected the last attempt.
  if (ENABLE_GNSS && !gnssStarted &&
      (lastGnssStartAttemptMs == 0 || now - lastGnssStartAttemptMs >= GNSS_START_RETRY_MS)) {
    startGnss();
  }

  // GNSS is polled continuously in the background. A valid fix replaces cell estimates.
  if (gnssStarted && now - lastGnssPollMs >= GNSS_RETRY_INTERVAL_MS) {
    lastGnssPollMs = now;
    LocationFix gps;
    if (readGnssFix(gps)) {
      gnssFixEver = true;
      cellFallbackActive = false;
      publishIfChangedOrFirst(gps);
    }
  }

  const bool initialWindowElapsed = (now - locationBootMs) >= GNSS_INITIAL_WINDOW_MS;
  const bool recentGnss = gnssFixEver && (now - lastGnssFixMs) < CELL_LOOKUP_INTERVAL_MS;
  const bool shouldUseCell = initialWindowElapsed && !recentGnss;
  if (ENABLE_CELL_FALLBACK && shouldUseCell && packetDataReady &&
      now - lastCellLookupMs >= CELL_LOOKUP_INTERVAL_MS) {
    lastCellLookupMs = now;
    LocationFix cell;
    if (locateByCellTowers(cell)) {
      cellFallbackActive = true;
      publishIfChangedOrFirst(cell);
    }
  }

  if (packetDataReady && firebaseAuthenticated &&
      (lastProfileUploadMs == 0 || now - lastProfileUploadMs >= PROFILE_UPLOAD_INTERVAL_MS)) {
    lastProfileUploadMs = now; // rate-limit retries even when the RTDB write fails
    uploadProfile();
  }

  if (packetDataReady && firebaseAuthenticated &&
      (lastStatusUploadMs == 0 || now - lastStatusUploadMs >= STATUS_UPLOAD_INTERVAL_MS)) {
    lastStatusUploadMs = now;
    uploadStatus();
  }

  if (packetDataReady && firebaseAuthenticated &&
      (lastSensorUploadMs == 0 || now - lastSensorUploadMs >= SENSOR_UPLOAD_INTERVAL_MS)) {
    lastSensorUploadMs = now;
    uploadSensorData();
  }

  if (locationUploadPending && packetDataReady && firebaseAuthenticated &&
      (lastLocationUploadRetryMs == 0 || now - lastLocationUploadRetryMs >= LOCATION_UPLOAD_RETRY_MS)) {
    lastLocationUploadRetryMs = now;
    if (uploadLocation(latestFix)) locationUploadPending = false;
  }

#if ENABLE_OLED
  if (now - lastDisplayMs >= DISPLAY_INTERVAL_MS) {
    lastDisplayMs = now;
    updateOled();
  }
#endif

  delay(20);
}
