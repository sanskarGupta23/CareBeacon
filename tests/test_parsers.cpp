#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "../firmware/VVM601/CareBeacon/cb_parsers.h"

static int passed = 0;

static void check(bool cond, const char *name) {
  if (!cond) {
    fprintf(stderr, "FAIL: %s\n", name);
    exit(1);
  }
  ++passed;
}

static void test_placeholders() {
  check(cbIsPlaceholder(nullptr), "null is placeholder");
  check(cbIsPlaceholder(""), "empty is placeholder");
  check(cbIsPlaceholder("   \t\n "), "whitespace is placeholder");
  check(cbIsPlaceholder("PASTE_FIREBASE_WEB_API_KEY_HERE"), "PASTE_ uppercase");
  check(cbIsPlaceholder("  paste_device_uid_here "), "paste_ lowercase trimmed");
  check(cbIsPlaceholder("YOUR_PROJECT_ID"), "YOUR_ prefix");
  check(cbIsPlaceholder("your_token"), "your_ lowercase");
  check(cbIsPlaceholder("REPLACE_WITH_KEY"), "REPLACE_ prefix");
  check(!cbIsPlaceholder("UFS:carebeacon-root.pem"), "real UFS path accepted");
  check(!cbIsPlaceholder("abc123def456"), "real value accepted");
}

static void test_hex() {
  check(cbParseHex("") == 0, "empty hex -> 0");
  check(cbParseHex("-") == 0, "dash hex -> 0");
  check(cbParseHex(" 1A2b ") == 0x1A2Bu, "trimmed mixed-case hex");
  check(cbParseHex("000F") == 15u, "leading zero hex");
  check(cbParseHex("01B2C3D4") == 0x01B2C3D4u, "32-bit ECI hex");
}

static void test_csv() {
  String out[8];
  int n = cbSplitCsv("\"servingcell\",\"LTE\",405,863,1A2B,00ABCDEF,123", out, 8);
  check(n == 7, "csv count 7");
  check(out[0] == "servingcell", "quoted field 0 stripped");
  check(out[1] == "LTE", "quoted field 1 stripped");
  check(out[4] == "1A2B", "field 4 preserved");

  String out2[4];
  int n2 = cbSplitCsv("\"a,b\", c , \"d\" , e , extra", out2, 4);
  check(n2 == 4, "csv respects maxFields");
  check(out2[0] == "a,b", "comma inside quotes preserved");
  check(out2[1] == "c", "spaces trimmed");
  check(out2[3] == "e", "last accepted field");
}

static void test_cell_info() {
  CbCellInfo cells[7];
  int mcc = -1, mnc = -1;

  // Serving cell listed after neighbour -> serving must be moved to index 0.
  String raw =
      "+QCELLINFO: \"neighbourcell\",\"LTE\",405,863,1A2B,00001002,200,100,10,-80,-95,-12,-3\r\n"
      "+QCELLINFO: \"servingcell\",\"LTE\",405,863,1A2B,00001001,100,100,10,-70,-85,-10,20\r\n"
      "+QCELLINFO: \"neighbourcell\",\"GSM\",405,863,1A2B,00001003,50,100,10,-90,-,-,-\r\n"
      "+QCELLINFO: \"neighbourcell\",\"LTE\",405,863,1FFFF,00001004,100,100,10,-80,-90,-10,0\r\n"; // bad tac > 65535
  int count = cbParseCellInfo(raw, cells, 7, mcc, mnc);
  check(count == 2, "two valid LTE cells (GSM & bad TAC skipped)");
  check(cells[0].serving && cells[0].cid == 0x1001u, "serving cell placed at index 0");
  check(cells[0].tac == 0x1A2Bu && cells[0].pci == 100 && cells[0].rsrp == -85, "serving cell fields");
  check(!cells[1].serving && cells[1].cid == 0x1002u, "neighbour cell at index 1");
  check(mcc == 405 && mnc == 863, "mcc/mnc extracted");

  // Neighbour only (no serving cell) -> must return 0.
  String noServing =
      "+QCELLINFO: \"neighbourcell\",\"LTE\",405,863,1A2B,00001002,200,100,10,-80,-,-12,-3\r\n";
  check(cbParseCellInfo(noServing, cells, 7, mcc, mnc) == 0, "rejects neighbour-only QCELLINFO");

  // Dash RSRP becomes -999.
  String dashRsrp =
      "+QCELLINFO: \"servingcell\",\"LTE\",405,863,0010,000000AA,55,0,0,0,-,0,0\r\n";
  check(cbParseCellInfo(dashRsrp, cells, 7, mcc, mnc) == 1 && cells[0].rsrp == -999, "dash RSRP -> -999");

  // Invalid PCI (>503) skipped.
  String badPci =
      "+QCELLINFO: \"servingcell\",\"LTE\",405,863,0010,000000AA,504,0,0,0,-80,0,0\r\n";
  check(cbParseCellInfo(badPci, cells, 7, mcc, mnc) == 0, "invalid PCI skipped");
}

static void test_gnss_loc() {
  String ok = "+QGPSLOC: 092750.0,23.259933,77.412615,1.2,520.0,3,0.0,0.0,0.0,271226,07\r\nOK\r\n";
  CbGnssParsed g = cbParseGnssLoc(ok);
  check(g.valid, "valid 3D GNSS fix");
  check(fabs(g.lat - 23.259933) < 1e-6 && fabs(g.lon - 77.412615) < 1e-6, "GNSS lat/lon");
  check(fabs(g.hdop - 1.2) < 1e-6 && g.fixType == 3 && g.satellites == 7, "GNSS hdop/fix/sats");

  String noFix = "+CME ERROR: 516\r\n";
  check(!cbParseGnssLoc(noFix).valid, "CME ERROR rejected");

  String badLat = "+QGPSLOC: 092750.0,99.0,77.4,1.2,520.0,2,0.0,0.0,0.0,271226,04\r\nOK\r\n";
  check(!cbParseGnssLoc(badLat).valid, "out-of-range latitude rejected");

  String fix1 = "+QGPSLOC: 092750.0,23.2,77.4,1.2,520.0,1,0.0,0.0,0.0,271226,03\r\nOK\r\n";
  check(!cbParseGnssLoc(fix1).valid, "fixType < 2 rejected");
}

int main() {
  test_placeholders();
  test_hex();
  test_csv();
  test_cell_info();
  test_gnss_loc();
  printf("ALL %d ASSERTIONS PASSED\n", passed);
  return 0;
}
