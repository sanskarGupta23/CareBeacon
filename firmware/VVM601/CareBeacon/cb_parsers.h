#pragma once

#include <math.h>
#include <stdint.h>
#include <stdlib.h>

#ifdef ARDUINO
  #include <Arduino.h>
#else
  #include "mock_arduino.h"
#endif

struct CbCellInfo {
  uint32_t tac = 0;
  uint32_t cid = 0;
  int pci = -1;
  int rsrp = -999;
  int mcc = -1;
  int mnc = -1;
  bool serving = false;
};

struct CbGnssParsed {
  bool valid = false;
  double lat = 0;
  double lon = 0;
  double hdop = NAN;
  int fixType = 0;
  int satellites = 0;
};

static inline String cbTrimCopy(String s) {
  s.trim();
  return s;
}

// Rejects null, empty/whitespace-only, and PASTE_/YOUR_/REPLACE_ placeholder values (case-insensitive).
static inline bool cbIsPlaceholder(const char *s) {
  if (!s) return true;
  String v(s);
  v.trim();
  if (v.length() == 0) return true;
  String upper = v;
  upper.toUpperCase();
  return upper.startsWith("PASTE_") || upper.startsWith("YOUR_") || upper.startsWith("REPLACE_");
}

static inline uint32_t cbParseHex(const String &value) {
  String v = value;
  v.trim();
  if (!v.length() || v == "-") return 0;
  return (uint32_t)strtoul(v.c_str(), nullptr, 16);
}

// Quote-aware CSV parser for modem lines containing quoted cell type/radio.
static inline int cbSplitCsv(const String &line, String *out, int maxFields) {
  int count = 0;
  String token;
  bool quoted = false;
  for (size_t i = 0; i < line.length(); ++i) {
    char c = line[i];
    if (c == '"') {
      quoted = !quoted;
      continue;
    }
    if (c == ',' && !quoted) {
      if (count < maxFields) out[count++] = cbTrimCopy(token);
      token = "";
    } else {
      token += c;
    }
  }
  if (count < maxFields) out[count++] = cbTrimCopy(token);
  return count;
}

static inline int cbParseCellInfo(const String &raw, CbCellInfo *cells, int maxCells, int &mcc, int &mnc) {
  int count = 0;
  int pos = 0;
  while (pos < (int)raw.length() && count < maxCells) {
    int q = raw.indexOf("+QCELLINFO:", pos);
    if (q < 0) break;
    int e = raw.indexOf('\n', q);
    String line = cbTrimCopy(raw.substring(q + 11, e < 0 ? raw.length() : e));
    pos = e < 0 ? raw.length() : e + 1;
    String f[20];
    int n = cbSplitCsv(line, f, 20);
    if (n < 13 || !f[1].equalsIgnoreCase("LTE")) continue;
    bool serving = f[0].indexOf("servingcell") >= 0;
    CbCellInfo c;
    c.serving = serving;
    c.mcc = f[2].toInt();
    c.mnc = f[3].toInt();
    c.tac = cbParseHex(f[4]);
    c.cid = cbParseHex(f[5]);
    c.pci = f[6].toInt();
    c.rsrp = (f[10] == "-") ? -999 : f[10].toInt();
    if (c.cid == 0 || c.mcc < 0 || c.mnc < 0 || c.tac > 65535 || c.pci < 0 || c.pci > 503) continue;
    if (count == 0 || serving) {
      mcc = c.mcc;
      mnc = c.mnc;
    }
    if (serving && count > 0) {
      for (int k = count; k > 0; --k) cells[k] = cells[k - 1];
      cells[0] = c;
      ++count;
    } else {
      cells[count++] = c;
    }
  }
  if (count > 0 && !cells[0].serving) return 0;
  return count;
}

static inline CbGnssParsed cbParseGnssLoc(const String &raw) {
  CbGnssParsed out;
  int p = raw.indexOf("+QGPSLOC:");
  if (p < 0 || raw.indexOf("ERROR") >= 0) return out;
  int lineEnd = raw.indexOf('\n', p);
  String payload = raw.substring(raw.indexOf(':', p) + 1, lineEnd < 0 ? raw.length() : lineEnd);
  String fields[16];
  int count = cbSplitCsv(payload, fields, 16);
  if (count < 11) return out;
  double lat = fields[1].toDouble();
  double lon = fields[2].toDouble();
  double hdop = fields[3].toDouble();
  int fixType = fields[5].toInt();
  int satellites = fields[10].toInt();
  if (!isfinite(lat) || !isfinite(lon) || fabs(lat) > 90 || fabs(lon) > 180 || fixType < 2) return out;
  out.valid = true;
  out.lat = lat;
  out.lon = lon;
  out.hdop = isfinite(hdop) ? hdop : NAN;
  out.fixType = fixType;
  out.satellites = satellites;
  return out;
}
