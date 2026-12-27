#pragma once

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <string>

// Minimal host-side Arduino String compatibility shim for unit testing cb_parsers.h.
class String {
public:
  std::string s;
  String() = default;
  String(const char *c) : s(c ? c : "") {}
  String(const std::string &str) : s(str) {}

  size_t length() const { return s.size(); }
  const char *c_str() const { return s.c_str(); }
  char operator[](size_t i) const { return s[i]; }

  String &operator+=(char c) { s.push_back(c); return *this; }
  String &operator+=(const char *c) { if (c) s += c; return *this; }
  bool operator==(const char *other) const { return s == (other ? other : ""); }

  void trim() {
    auto notSpace = [](unsigned char ch) { return !std::isspace(ch); };
    s.erase(s.begin(), std::find_if(s.begin(), s.end(), notSpace));
    s.erase(std::find_if(s.rbegin(), s.rend(), notSpace).base(), s.end());
  }
  void toUpperCase() {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return (char)std::toupper(c); });
  }
  bool startsWith(const char *prefix) const {
    if (!prefix) return false;
    std::string p(prefix);
    return s.size() >= p.size() && s.compare(0, p.size(), p) == 0;
  }
  bool equalsIgnoreCase(const char *other) const {
    if (!other) return false;
    std::string o(other);
    if (s.size() != o.size()) return false;
    for (size_t i = 0; i < s.size(); ++i) {
      if (std::tolower((unsigned char)s[i]) != std::tolower((unsigned char)o[i])) return false;
    }
    return true;
  }
  int indexOf(char c, int from = 0) const {
    if (from < 0 || (size_t)from >= s.size()) return -1;
    auto p = s.find(c, (size_t)from);
    return p == std::string::npos ? -1 : (int)p;
  }
  int indexOf(const char *sub, int from = 0) const {
    if (!sub || from < 0 || (size_t)from >= s.size()) return -1;
    auto p = s.find(sub, (size_t)from);
    return p == std::string::npos ? -1 : (int)p;
  }
  String substring(int begin, int end = -1) const {
    if (begin < 0) begin = 0;
    if ((size_t)begin >= s.size()) return String("");
    if (end < 0 || (size_t)end > s.size()) end = (int)s.size();
    if (end <= begin) return String("");
    return String(s.substr((size_t)begin, (size_t)(end - begin)));
  }
  int toInt() const { return (int)std::strtol(s.c_str(), nullptr, 10); }
  double toDouble() const { return std::strtod(s.c_str(), nullptr); }
};
