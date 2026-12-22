#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <M5Unified.h>
#include <esp_system.h>
#include <math.h>
#include "ota_manager.h"
#include <time.h>
#include <esp_netif.h>
#include <lwip/ip4_addr.h>
#include <vector>
#include <ArduinoJson.h>
#include "webui.h"
#include "spisal_qrcode.h"
#include "os_version.h"

static const char *AP_SSID = "SPISAL-OS";
static const char *AP_PASSWORD = "s3study88";
static const IPAddress AP_IP(192, 168, 4, 1);
static const IPAddress AP_MASK(255, 255, 255, 0);
static const char *OS_VERSION = SPISAL_OS_VERSION;

WebServer server(80);
DNSServer portalDns;
Preferences settingsStore;

String upstreamSsid;
String upstreamPassword;
bool upstreamReady = false;
bool natEnabled = false;

static void addCorsHeaders();

static constexpr uint8_t WIFI_PROFILE_LIMIT = 5;
static String wifiProfileSsids[WIFI_PROFILE_LIMIT];
static String wifiProfilePasswords[WIFI_PROFILE_LIMIT];
static uint8_t wifiProfileCount = 0;
static int wifiProfileIndex = -1;
static uint32_t wifiRetryAt = 0;
static bool wifiManualDisconnect = false;
static const char* OTA_SPISAL_MANIFEST = "https://cheatlab.fun/firmware/spisal-os/ota.txt";
static const char* OTA_MAC_MANIFEST = "https://cheatlab.fun/firmware/mac-os/ota.txt";
static bool imuReady = false;
static bool mouseMode = false;
static float mouseTotalX = 0.0f;
static float mouseTotalY = 0.0f;
static uint32_t mouseLeftClicks = 0;
static uint32_t mouseRightClicks = 0;
static uint32_t mouseLastSampleUs = 0;
static constexpr float MOUSE_DEADZONE_DPS = 2.0f;

static constexpr uint32_t MIC_SAMPLE_RATE = 16000;
static constexpr size_t MIC_MAX_SAMPLES = 80000; // 5 seconds
static int16_t micBlock[512];
std::vector<int16_t> micPcm;
bool micActive = false;
bool micClipReady = false;
bool micProcessing = false;
String groqApiKey;
bool phoneAiEnabled = false;
String phoneAiBaseUrl = "http://192.168.4.2:8765/v1";
String groqChatModel = "qwen/qwen3.8-27b";
String groqVisionModel = "qwen/qwen3.8-27b";
String groqTranscriptionModel = "whisper-large-v3-turbo";
String groqReasoningEffort;
float groqTemperature = 0.6f;
uint16_t groqMaxTokens = 1200;
String lastTranscript;

bool easterEggPrompt = false;
bool easterEggUnlocked = false;
uint32_t secretHoldStarted = 0;
uint32_t buttonAHoldStarted = 0;
bool buttonALongHandled = false;
uint32_t buttonBHoldStarted = 0;
bool buttonBLongHandled = false;
bool showWifiQr = false;
bool ntpClockConfigured = false;
uint32_t compactStatusDrawAt = 0;

String answerText = "Подключись к Wi-Fi SPISAL-OS и открой http://192.168.4.1";
bool needsRedraw = true;
bool wifiReady = false;
bool serverReady = false;
bool safeMode = false;
size_t currentPage = 0;
std::vector<String> wrappedLines;

static void drawBootScreen(const char *stage, int progress, const char *detail) {
  const int width = M5.Display.width();
  const int height = M5.Display.height();
  const int safeProgress = constrain(progress, 0, 100);
  if (width < 32 || height < 64) {
    Serial.printf("[SPISAL] Display not ready: %d x %d\n", width, height);
    return;
  }

  // Boot splash uses the built-in font only, before the Wi-Fi stack starts.
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.fillRect(0, 0, width, 3, TFT_CYAN);
  M5.Display.drawRect(7, 7, width - 14, height - 14, TFT_DARKGREY);

  M5.Display.setTextWrap(false);
  M5.Display.setTextSize(2);
  M5.Display.setTextColor(TFT_CYAN, TFT_BLACK);
  M5.Display.setCursor(14, 17);
  M5.Display.print("SPISAL OS");

  M5.Display.setTextSize(1);
  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  M5.Display.setCursor(14, 48);
  M5.Display.print(stage);

  M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
  M5.Display.setCursor(14, 66);
  M5.Display.print(detail);

  const int barX = 14;
  const int barY = max(82, height - 42);
  const int barW = max(20, width - 28);
  M5.Display.drawRect(barX, barY, barW, 8, TFT_DARKGREY);
  const int fillW = max(0, (barW - 4) * safeProgress / 100);
  if (fillW > 0) M5.Display.fillRect(barX + 2, barY + 2, fillW, 4, TFT_CYAN);

  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  M5.Display.setCursor(barX, barY + 10);
  M5.Display.printf("BOOT %u%%", (unsigned)safeProgress);

  M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
  M5.Display.setCursor(barX, height - 18);
  M5.Display.printf("M5STICKS3  /  V%s", OS_VERSION);
}
static void bootStep(const char *stage, const char *detail, int targetProgress) {
  Serial.printf("[SPISAL] %s: %s\n", stage, detail);
  static int currentProgress = 0;
  const int target = constrain(targetProgress, currentProgress, 100);
  for (int p = currentProgress; p <= target; p += 5) {
    drawBootScreen(stage, p, detail);
    delay(22);
  }
  if (currentProgress != target) drawBootScreen(stage, target, detail);
  currentProgress = target;
}

static int utf8UnitLength(uint8_t c) {
  if ((c & 0x80) == 0) return 1;
  if ((c & 0xE0) == 0xC0) return 2;
  if ((c & 0xF0) == 0xE0) return 3;
  if ((c & 0xF8) == 0xF0) return 4;
  return 1;
}

static void wrapText() {
  wrappedLines.clear();
  String line;
  M5.Display.setTextSize(1.0f);
  const int maxWidth = M5.Display.width() - 14;

  for (size_t i = 0; i < answerText.length();) {
    const int n = min(utf8UnitLength((uint8_t)answerText[i]), (int)(answerText.length() - i));
    String unit = answerText.substring(i, i + n);
    i += n;

    if (unit == "\n") {
      wrappedLines.push_back(line);
      line = "";
      continue;
    }

    if (line.length() && M5.Display.textWidth(line + unit) > maxWidth) {
      wrappedLines.push_back(line);
      line = unit;
    } else {
      line += unit;
    }
  }
  if (line.length() || wrappedLines.empty()) wrappedLines.push_back(line);
  if (wrappedLines.size() > 600) wrappedLines.resize(600);

  const int linesPerPage = max(1, (int)((M5.Display.height() - 48) / 17));
  const size_t pages = max((size_t)1, (wrappedLines.size() + linesPerPage - 1) / linesPerPage);
  if (currentPage >= pages) currentPage = pages - 1;
}

static size_t pageCount() {
  const int linesPerPage = max(1, (int)((M5.Display.height() - 48) / 17));
  return max((size_t)1, (wrappedLines.size() + linesPerPage - 1) / linesPerPage);
}

static void renderWifiQrScreen() {
  static QRCode qr;
  static uint8_t qrBuffer[128];
  static bool generated = false;
  static bool generationFailed = false;

  if (!generated && !generationFailed) {
    const int8_t result = qrcode_initText(
      &qr, qrBuffer, 3, ECC_LOW,
      "WIFI:T:WPA;S:SPISAL-OS;P:s3study88;;"
    );
    generated = (result == 0);
    generationFailed = !generated;
  }

  M5.Display.fillScreen(TFT_WHITE);
  M5.Display.setFont(&fonts::Font0);
  M5.Display.setTextSize(1);
  M5.Display.setTextWrap(false);
  M5.Display.setTextColor(TFT_BLACK, TFT_WHITE);

  if (generationFailed) {
    M5.Display.setCursor(12, 12);
    M5.Display.print("QR GENERATION ERROR");
    M5.Display.setCursor(12, 32);
    M5.Display.print("SPISAL-OS");
    M5.Display.setCursor(12, 48);
    M5.Display.print("PASS: s3study88");
    M5.Display.setCursor(12, 64);
    M5.Display.print("192.168.4.1");
    return;
  }

  const int quietZone = 4;
  const int scale = min(3, (int)((M5.Display.height() - 4) / (qr.size + quietZone * 2)));
  const int qrPixels = (qr.size + quietZone * 2) * scale;
  const int qrX = 7;
  const int qrY = (M5.Display.height() - qrPixels) / 2;

  // Keep the four-module white quiet zone so phone cameras can detect the code.
  M5.Display.fillRect(qrX, qrY, qrPixels, qrPixels, TFT_WHITE);
  for (uint8_t y = 0; y < qr.size; ++y) {
    for (uint8_t x = 0; x < qr.size; ++x) {
      if (qrcode_getModule(&qr, x, y)) {
        M5.Display.fillRect(
          qrX + (x + quietZone) * scale,
          qrY + (y + quietZone) * scale,
          scale, scale, TFT_BLACK
        );
      }
    }
  }

  const int infoX = qrX + qrPixels + 8;
  M5.Display.setCursor(infoX, 10);
  M5.Display.print("WIFI QR");
  M5.Display.setCursor(infoX, 26);
  M5.Display.print("SPISAL-OS");
  M5.Display.setCursor(infoX, 46);
  M5.Display.print("PASSWORD");
  M5.Display.setCursor(infoX, 59);
  M5.Display.print("s3study88");
  M5.Display.setCursor(infoX, 79);
  M5.Display.print("WEB PANEL");
  M5.Display.setCursor(infoX, 92);
  M5.Display.print("192.168.4.1");
  M5.Display.setCursor(infoX, 116);
  M5.Display.print("A: HOME");
  M5.Display.setCursor(infoX, 127);
  M5.Display.print("HOLD B: MENU");
}


static void drawCompactStatus() {
  const int width = M5.Display.width();
  if (width < 220) return;

  // Tiny monochrome status area: Omsk local time + battery percentage.
  M5.Display.setFont(&fonts::Font0);
  M5.Display.setTextSize(1);
  M5.Display.setTextWrap(false);
  M5.Display.fillRect(width - 98, 0, 98, 17, TFT_BLACK);
  M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);

  time_t nowSeconds = time(nullptr);
  struct tm localTimeInfo = {};
  char clockText[6] = "--:--";
  if (nowSeconds > 1700000000 && localtime_r(&nowSeconds, &localTimeInfo)) {
    snprintf(clockText, sizeof(clockText), "%02d:%02d",
      localTimeInfo.tm_hour, localTimeInfo.tm_min);
  }
  M5.Display.setCursor(width - 92, 6);
  M5.Display.print(clockText);

  const int batteryLevel = M5.Power.getBatteryLevel();
  M5.Display.setCursor(width - 44, 6);
  if (batteryLevel >= 0 && batteryLevel <= 100) {
    M5.Display.printf("%d%%", batteryLevel);
  } else {
    M5.Display.print("--%");
  }
  compactStatusDrawAt = millis();
}

static void renderDisplay() {
  if (showWifiQr) {
    renderWifiQrScreen();
    needsRedraw = false;
    return;
  }
  M5.Display.setFont(&fonts::efontJA_16);
  wrapText();
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  M5.Display.setTextSize(1.0f);
  M5.Display.setTextWrap(false);
  M5.Display.setCursor(7, 5);
  M5.Display.setTextColor(TFT_CYAN, TFT_BLACK);
  M5.Display.print("SPISAL OS");
  drawCompactStatus();
  M5.Display.setFont(&fonts::efontJA_16);
  M5.Display.setTextSize(1.0f);
  M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
  M5.Display.setCursor(7, 23);
  M5.Display.printf("PAGE %u/%u", (unsigned)(currentPage + 1), (unsigned)pageCount());
  M5.Display.setTextColor(micActive ? TFT_RED : TFT_DARKGREY, TFT_BLACK);
  M5.Display.setCursor(M5.Display.width() - 54, 23);
  M5.Display.print(micActive ? "MIC ON" : "MIC OFF");

  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  const int linesPerPage = max(1, (int)((M5.Display.height() - 48) / 17));
  const size_t first = currentPage * linesPerPage;
  const size_t last = min(wrappedLines.size(), first + linesPerPage);
  for (size_t i = first; i < last; ++i) {
    M5.Display.setCursor(7, 43 + (int)(i - first) * 17);
    M5.Display.print(wrappedLines[i]);
  }

  M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
  M5.Display.setCursor(7, M5.Display.height() - 15);
  M5.Display.print("HOLD A: MIC   B: PROCESS / NEXT");
  needsRedraw = false;
}


static void setApDns(esp_netif_dns_info_t dns) {
  esp_netif_t *apNetif = esp_netif_get_handle_from_ifkey("WIFI_AP_DEF");
  if (!apNetif) {
    Serial.println("[SPISAL] AP netif not found while setting DNS");
    return;
  }
  esp_netif_dhcps_stop(apNetif);
  const esp_err_t dnsResult = esp_netif_set_dns_info(apNetif, ESP_NETIF_DNS_MAIN, &dns);
  const esp_err_t optionResult = esp_netif_dhcps_option(
    apNetif, ESP_NETIF_OP_SET, ESP_NETIF_DOMAIN_NAME_SERVER, &dns, sizeof(dns));
  const esp_err_t dhcpResult = esp_netif_dhcps_start(apNetif);
  Serial.printf("[SPISAL] AP DNS=%s DHCP option=%s DHCP=%s\n",
    esp_err_to_name(dnsResult), esp_err_to_name(optionResult), esp_err_to_name(dhcpResult));
}

static bool enableInternetUplink() {
  esp_netif_t *apNetif = esp_netif_get_handle_from_ifkey("WIFI_AP_DEF");
  esp_netif_t *staNetif = esp_netif_get_handle_from_ifkey("WIFI_STA_DEF");
  if (!apNetif || !staNetif) {
    Serial.println("[SPISAL] Internet sharing: Wi-Fi netif not found");
    return false;
  }

  if (!WiFi.AP.enableNAPT(true)) {
    Serial.println("[SPISAL] NAPT unavailable in this firmware build");
    return false;
  }

  esp_netif_dns_info_t dns = {};
  const esp_err_t dnsResult = esp_netif_get_dns_info(staNetif, ESP_NETIF_DNS_MAIN, &dns);
  if (dnsResult != ESP_OK) {
    WiFi.AP.enableNAPT(false);
    Serial.printf("[SPISAL] Could not read upstream DNS: %s\n", esp_err_to_name(dnsResult));
    return false;
  }

  if (!WiFi.STA.setDefault()) {
    WiFi.AP.enableNAPT(false);
    Serial.println("[SPISAL] could not set Wi-Fi STA as default route");
    return false;
  }
  setApDns(dns);
  portalDns.stop();
  Serial.println("[SPISAL] Internet sharing enabled: AP clients route through Wi-Fi STA");
  return true;
}

static void restoreLocalPortal() {
  if (natEnabled) {
    esp_netif_t *apNetif = esp_netif_get_handle_from_ifkey("WIFI_AP_DEF");
    if (apNetif) WiFi.AP.enableNAPT(false);
    natEnabled = false;
  }
  esp_netif_t *apNetif = esp_netif_get_handle_from_ifkey("WIFI_AP_DEF");
  if (apNetif) WiFi.AP.setDefault();
  esp_netif_dns_info_t dns = {};
  dns.ip.type = ESP_IPADDR_TYPE_V4;
  IP4_ADDR(&dns.ip.u_addr.ip4, 192, 168, 4, 1);
  setApDns(dns);
  portalDns.start(53, "*", AP_IP);
  upstreamReady = false;
  Serial.println("[SPISAL] Local captive portal DNS enabled");
}


static String jsonEscape(const String& input) {
  String out;
  out.reserve(input.length() + 8);
  for (size_t i = 0; i < input.length(); ++i) {
    const char c = input[i];
    if (c == '"' || c == '\\') { out += '\\'; out += c; }
    else if (c == '\n') out += "\\n";
    else if (c == '\r') out += "\\r";
    else if ((uint8_t)c >= 0x20) out += c;
  }
  return out;
}

static void persistWifiProfiles() {
  settingsStore.putUChar("wcount", wifiProfileCount);
  for (uint8_t i = 0; i < WIFI_PROFILE_LIMIT; ++i) {
    String sk = String("wss") + i;
    String pk = String("wsp") + i;
    settingsStore.putString(sk.c_str(), i < wifiProfileCount ? wifiProfileSsids[i] : "");
    settingsStore.putString(pk.c_str(), i < wifiProfileCount ? wifiProfilePasswords[i] : "");
  }
}

static int findWifiProfile(const String& ssid) {
  for (uint8_t i = 0; i < wifiProfileCount; ++i)
    if (wifiProfileSsids[i] == ssid) return (int)i;
  return -1;
}

static bool addWifiProfile(const String& ssid, const String& password) {
  int existing = findWifiProfile(ssid);
  if (existing >= 0) {
    wifiProfilePasswords[existing] = password;
    persistWifiProfiles();
    return true;
  }
  if (wifiProfileCount >= WIFI_PROFILE_LIMIT) return false;
  wifiProfileSsids[wifiProfileCount] = ssid;
  wifiProfilePasswords[wifiProfileCount] = password;
  ++wifiProfileCount;
  persistWifiProfiles();
  return true;
}

static void loadWifiProfiles() {
  wifiProfileCount = 0;
  for (uint8_t i = 0; i < WIFI_PROFILE_LIMIT; ++i) {
    String sk = String("wss") + i;
    String pk = String("wsp") + i;
    String ssid = settingsStore.getString(sk.c_str(), "");
    String password = settingsStore.getString(pk.c_str(), "");
    if (ssid.length()) {
      wifiProfileSsids[wifiProfileCount] = ssid;
      wifiProfilePasswords[wifiProfileCount] = password;
      ++wifiProfileCount;
    }
  }

  // Migrate the previous single-network format.
  String legacySsid = settingsStore.getString("up_ssid", "");
  String legacyPassword = settingsStore.getString("up_pass", "");
  if (legacySsid.length()) {
    if (findWifiProfile(legacySsid) < 0 && wifiProfileCount < WIFI_PROFILE_LIMIT) {
      wifiProfileSsids[wifiProfileCount] = legacySsid;
      wifiProfilePasswords[wifiProfileCount] = legacyPassword;
      ++wifiProfileCount;
      persistWifiProfiles();
    }
    settingsStore.remove("up_ssid");
    settingsStore.remove("up_pass");
  }
  upstreamSsid = "";
  upstreamPassword = "";
}

static bool removeWifiProfile(uint8_t index) {
  if (index >= wifiProfileCount) return false;
  const String removed = wifiProfileSsids[index];
  for (uint8_t i = index; i + 1 < wifiProfileCount; ++i) {
    wifiProfileSsids[i] = wifiProfileSsids[i + 1];
    wifiProfilePasswords[i] = wifiProfilePasswords[i + 1];
  }
  --wifiProfileCount;
  wifiProfileSsids[wifiProfileCount] = "";
  wifiProfilePasswords[wifiProfileCount] = "";
  persistWifiProfiles();
  if (WiFi.status() == WL_CONNECTED && WiFi.SSID() == removed) {
    WiFi.disconnect(false, false);
    upstreamReady = false;
    restoreLocalPortal();
    wifiProfileIndex = -1;
  }
  if (wifiProfileIndex == (int)index) wifiProfileIndex = -1;
  else if (wifiProfileIndex > (int)index) --wifiProfileIndex;
  wifiManualDisconnect = false;
  wifiRetryAt = millis() + 1000;
  return true;
}

static void startWifiProfile(uint8_t index) {
  if (index >= wifiProfileCount) return;
  if (natEnabled) restoreLocalPortal();
  wifiProfileIndex = index;
  upstreamSsid = wifiProfileSsids[index];
  upstreamPassword = wifiProfilePasswords[index];
  upstreamReady = false;
  WiFi.disconnect(false, false);
  WiFi.begin(upstreamSsid.c_str(), upstreamPassword.c_str());
  wifiRetryAt = millis() + 25000;
  Serial.printf("[SPISAL] trying saved Wi-Fi profile %u/%u: %s\n",
                (unsigned)(index + 1), (unsigned)wifiProfileCount, upstreamSsid.c_str());
}

static void serviceWifiProfiles() {
  if (WiFi.status() == WL_CONNECTED) {
    int active = findWifiProfile(WiFi.SSID());
    if (active >= 0) {
      wifiProfileIndex = active;
      upstreamSsid = wifiProfileSsids[active];
      upstreamPassword = wifiProfilePasswords[active];
    }
    return;
  }
  if (wifiManualDisconnect || wifiProfileCount == 0 ||
      (int32_t)(millis() - wifiRetryAt) < 0) return;
  uint8_t next = wifiProfileIndex < 0 ? 0 :
    (uint8_t)((wifiProfileIndex + 1) % wifiProfileCount);
  startWifiProfile(next);
}

static bool versionIsNewer(const String& latest, const String& current) {
  size_t pa = 0, pb = 0;
  while (pa < latest.length() || pb < current.length()) {
    int ea = latest.indexOf('.', pa); if (ea < 0) ea = latest.length();
    int eb = current.indexOf('.', pb); if (eb < 0) eb = current.length();
    const int a = latest.substring(pa, ea).toInt();
    const int b = current.substring(pb, eb).toInt();
    if (a != b) return a > b;
    pa = ea + 1;
    pb = eb + 1;
  }
  return false;
}

static bool getOtaManifestForTarget(const String& target, const String& manifestUrl, CheatLabOtaManifest& info, String& error) {
  if (target == "spisal") return CheatLabOtaManager::fetch(OTA_SPISAL_MANIFEST, info, error);
  if (target == "mac") return CheatLabOtaManager::fetch(OTA_MAC_MANIFEST, info, error);
  if (target == "custom") {
    String url = manifestUrl;
    url.trim();
    if (!url.startsWith("https://") || url.length() > 512 || url.indexOf('@') >= 0) {
      error = "Внешний манифест должен иметь HTTPS-адрес (до 512 символов).";
      return false;
    }
    return CheatLabOtaManager::fetch(url.c_str(), info, error);
  }
  error = "Неизвестная система.";
  return false;
}

static void handleOtaCheck() {
  const String target = server.arg("target");
  CheatLabOtaManifest info;
  String error;
  if (!getOtaManifestForTarget(target, server.arg("manifest"), info, error)) {
    addCorsHeaders();
    server.send(502, "application/json", "{\"ok\":false,\"error\":\"" + jsonEscape(error) + "\"}");
    return;
  }
  const bool available = target == "spisal"
    ? versionIsNewer(info.version, OS_VERSION) : true;
  String out = "{\"ok\":true,\"name\":\"" + jsonEscape(info.name) + "\",\"version\":\"" + jsonEscape(info.version) +
    "\",\"current\":\"" + jsonEscape(String(OS_VERSION)) + "\",\"updateAvailable\":" +
    String(available ? "true" : "false") + ",\"size\":" + String(info.size) + "}";
  addCorsHeaders();
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleOtaInstall() {
  const String target = server.arg("target");
  CheatLabOtaManifest info;
  String error;
  if (!getOtaManifestForTarget(target, server.arg("manifest"), info, error)) {
    addCorsHeaders();
    server.send(502, "application/json", "{\"ok\":false,\"error\":\"OTA manifest unavailable\"}");
    return;
  }
  if (target == "spisal" && !versionIsNewer(info.version, OS_VERSION)) {
    addCorsHeaders();
    server.send(409, "application/json", "{\"ok\":false,\"error\":\"Установлена последняя версия Spisal OS.\"}");
    return;
  }
  if (!CheatLabOtaManager::install(info, error)) {
    addCorsHeaders();
    server.send(500, "application/json", "{\"ok\":false,\"error\":\"OTA install failed\"}");
    return;
  }
  addCorsHeaders();
  server.send(200, "application/json", "{\"ok\":true,\"restarting\":true}");
  delay(800);
  ESP.restart();
}

static void updateMouseMotion() {
  if (!mouseMode || !imuReady) return;
  const uint32_t now = micros();
  if (!mouseLastSampleUs) { mouseLastSampleUs = now; return; }
  const float dt = min(0.05f, (now - mouseLastSampleUs) / 1000000.0f);
  mouseLastSampleUs = now;
  if (dt <= 0.0f || !M5.Imu.update()) return;
  const auto data = M5.Imu.getImuData();
  float horizontal = data.gyro.y;
  float vertical = data.gyro.x;
  if (fabsf(horizontal) < MOUSE_DEADZONE_DPS) horizontal = 0.0f;
  if (fabsf(vertical) < MOUSE_DEADZONE_DPS) vertical = 0.0f;
  mouseTotalX += horizontal * dt;
  mouseTotalY += vertical * dt;
}

static void handleMouseEnable() {
  const bool requested = server.arg("enabled") == "1";
  if (requested && !imuReady) {
    server.send(503, "application/json", "{\"ok\":false,\"error\":\"IMU не инициализирован; остальные функции Spisal OS работают.\"}");
    return;
  }
  mouseMode = requested;
  mouseLastSampleUs = micros();
  if (mouseMode) {
    mouseTotalX = mouseTotalY = 0.0f;
  }
  server.send(200, "application/json", "{\"ok\":true,\"enabled\":" + String(mouseMode ? "true" : "false") + "}");
}

static void handleMouseState() {
  String out = "{\"enabled\":" + String(mouseMode ? "true" : "false");
  out += ",\"x\":" + String(mouseTotalX, 4);
  out += ",\"y\":" + String(mouseTotalY, 4);
  out += ",\"left\":" + String((unsigned long)mouseLeftClicks);
  out += ",\"right\":" + String((unsigned long)mouseRightClicks);
  out += ",\"imuReady\":" + String(imuReady ? "true" : "false");
  out += ",\"ip\":\"" + WiFi.localIP().toString() + "\"}";
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleWifiProfiles() {
  String out = "{\"items\":[";
  for (uint8_t i = 0; i < wifiProfileCount; ++i) {
    if (i) out += ",";
    out += "{\"index\":" + String(i) + ",\"ssid\":\"" + jsonEscape(wifiProfileSsids[i]) +
      "\",\"connected\":" + String(WiFi.status() == WL_CONNECTED && WiFi.SSID() == wifiProfileSsids[i] ? "true" : "false") + "}";
  }
  out += "],\"limit\":" + String(WIFI_PROFILE_LIMIT) + "}";
  addCorsHeaders();
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleWifiForget() {
  int index = server.arg("index").toInt();
  if (index < 0 || index >= wifiProfileCount || !removeWifiProfile((uint8_t)index)) {
    addCorsHeaders();
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"saved network not found\"}");
    return;
  }
  addCorsHeaders();
  server.send(200, "application/json", "{\"ok\":true}");
}



static void startMicCapture() {
  if (micActive) return;
  micPcm.clear();
  micPcm.reserve(MIC_MAX_SAMPLES);
  micClipReady = false;
  M5.Mic.begin();
  delay(120);
  if (!M5.Mic.isEnabled()) {
    M5.Mic.end();
    Serial.println("[SPISAL] microphone start failed: M5.Mic.isEnabled() is false");
    answerText = "Микрофон не запустился. Проверь M5StickS3.";
    needsRedraw = true;
    return;
  }
  micActive = true;
  answerText = "MIC ON\nГовори до 5 секунд.\nУдержи A ещё раз, чтобы закончить.";
  currentPage = 0;
  needsRedraw = true;
  Serial.println("[SPISAL] microphone enabled by explicit user action");
}

static void stopMicCapture() {
  if (!micActive) return;
  M5.Mic.end();
  micActive = false;
  micClipReady = !micPcm.empty();
  answerText = micClipReady
    ? "Голос записан.\nОтправляю на распознавание..."
    : "Запись не получилась. Попробуй ещё раз.";
  currentPage = 0;
  needsRedraw = true;
  Serial.printf("[SPISAL] microphone stopped; samples=%u\n", (unsigned)micPcm.size());
}

static void toggleMicCapture() {
  if (micActive) stopMicCapture();
  else startMicCapture();
}

static void captureMicBlock() {
  if (!micActive) return;
  if (M5.Mic.record(micBlock, 512, MIC_SAMPLE_RATE)) {
    const size_t available = MIC_MAX_SAMPLES - micPcm.size();
    const size_t count = min((size_t)512, available);
    for (size_t i = 0; i < count; ++i) micPcm.push_back(micBlock[i]);
    if (micPcm.size() >= MIC_MAX_SAMPLES) stopMicCapture();
  }
}

static void appendLe16(std::vector<uint8_t> &out, uint16_t value) {
  out.push_back((uint8_t)(value & 0xff));
  out.push_back((uint8_t)((value >> 8) & 0xff));
}

static void appendLe32(std::vector<uint8_t> &out, uint32_t value) {
  out.push_back((uint8_t)(value & 0xff));
  out.push_back((uint8_t)((value >> 8) & 0xff));
  out.push_back((uint8_t)((value >> 16) & 0xff));
  out.push_back((uint8_t)((value >> 24) & 0xff));
}

static std::vector<uint8_t> buildMicWav() {
  std::vector<uint8_t> wav;
  const uint32_t dataBytes = (uint32_t)(micPcm.size() * sizeof(int16_t));
  wav.reserve(44 + dataBytes);
  wav.insert(wav.end(), {'R','I','F','F'});
  appendLe32(wav, 36 + dataBytes);
  wav.insert(wav.end(), {'W','A','V','E','f','m','t',' '});
  appendLe32(wav, 16);
  appendLe16(wav, 1);
  appendLe16(wav, 1);
  appendLe32(wav, MIC_SAMPLE_RATE);
  appendLe32(wav, MIC_SAMPLE_RATE * 2);
  appendLe16(wav, 2);
  appendLe16(wav, 16);
  wav.insert(wav.end(), {'d','a','t','a'});
  appendLe32(wav, dataBytes);
  const uint8_t *raw = reinterpret_cast<const uint8_t *>(micPcm.data());
  wav.insert(wav.end(), raw, raw + dataBytes);
  return wav;
}



static String groqErrorMessage(const String &response, int statusCode) {
  JsonDocument doc;
  if (!deserializeJson(doc, response)) {
    String message = doc["error"]["message"] | "";
    if (!message.length()) message = doc["message"] | "";
    String type = doc["error"]["type"] | "";
    String code = doc["error"]["code"] | "";
    if (message.length()) {
      if (type.length()) message += " [" + type + "]";
      if (code.length()) message += " [" + code + "]";
      return "Groq HTTP " + String(statusCode) + ": " + message;
    }
  }
  String raw = response;
  raw.trim();
  if (raw.length() > 260) raw = raw.substring(0, 260) + "...";
  if (statusCode <= 0) {
    return "Не удалось установить HTTPS-соединение с Groq: " +
      String(HTTPClient::errorToString(statusCode));
  }
  return "Groq HTTP " + String(statusCode) +
    (raw.length() ? ": " + raw : ": пустой ответ сервера");
}

static bool ensureNetworkClock(String &error, uint32_t timeoutMs = 15000) {
  if (WiFi.status() != WL_CONNECTED) {
    error = "Нет Wi-Fi-подключения к интернету.";
    return false;
  }

  time_t now = time(nullptr);
  if (now >= 1700000000) {
    error = "";
    return true;
  }

  Serial.println("[NET] Clock is not synchronized; requesting NTP from multiple servers.");
  configTzTime("OMST-6", "time.cloudflare.com", "pool.ntp.org", "time.google.com");
  const uint32_t started = millis();
  while (static_cast<uint32_t>(millis() - started) < timeoutMs) {
    delay(200);
    now = time(nullptr);
    if (now >= 1700000000) {
      Serial.printf("[NET] NTP synchronized, epoch=%lld\\n", (long long)now);
      error = "";
      return true;
    }
  }

  error = "Часы стика ещё не синхронизированы по NTP. Проверь доступ к DNS и интернету, затем повтори проверку.";
  Serial.printf("[NET] NTP timeout; epoch=%lld, dns=%s\\n",
                (long long)now, WiFi.dnsIP(0).toString().c_str());
  return false;
}

static bool groqPost(const String &path, const String &contentType,
                     const uint8_t *payload, size_t payloadSize,
                     String &response, String &error) {
  if (phoneAiEnabled) {
    if (!phoneAiBaseUrl.startsWith("http://") || phoneAiBaseUrl.length() > 180) {
      error = "Некорректный адрес локального AI-шлюза.";
      return false;
    }
    HTTPClient http;
    WiFiClient plain;
    http.setConnectTimeout(8000);
    http.setTimeout(180000);
    const String url = phoneAiBaseUrl + path;
    if (!http.begin(plain, url)) {
      error = "Не удалось открыть локальный AI-шлюз телефона: " + url;
      return false;
    }
    http.addHeader("Content-Type", contentType);
    http.addHeader("Connection", "close");
    const int code = http.POST(const_cast<uint8_t *>(payload), payloadSize);
    if (code > 0) response = http.getString();
    else Serial.printf("[PHONE-AI] request failed: %s (%d)\n",
                       HTTPClient::errorToString(code).c_str(), code);
    http.end();
    if (code < 200 || code >= 300) {
      error = "Локальный AI HTTP " + String(code) + ": " +
        (response.length() ? response.substring(0, 240) : String(HTTPClient::errorToString(code)));
      return false;
    }
    return true;
  }

  if (groqApiKey.length() < 20) { error = "Сначала сохрани Groq API key в настройках."; return false; }
  if (WiFi.status() != WL_CONNECTED) { error = "Нет интернет-соединения. Подключи стик к раздаче телефона."; return false; }
  String clockError;
  if (!ensureNetworkClock(clockError, 15000)) {
    error = clockError;
    return false;
  }
  const time_t now = time(nullptr);
  IPAddress groqAddress;
  if (WiFi.hostByName("api.groq.com", groqAddress) != 1) {
    error = "DNS не смог найти api.groq.com. DNS-сервер: " +
      WiFi.dnsIP(0).toString() + ". Проверь DNS в настройках Wi-Fi.";
    Serial.printf("[GROQ] DNS lookup failed; DNS=%s, IP=%s\\n",
                  WiFi.dnsIP(0).toString().c_str(), WiFi.localIP().toString().c_str());
    return false;
  }
  Serial.printf("[GROQ] api.groq.com -> %s\n", groqAddress.toString().c_str());
  CheatLabSecureClient secure;
  HTTPClient http;
  http.setConnectTimeout(20000);
  http.setTimeout(45000);
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  const String url = "https://api.groq.com/openai/v1" + path;
  if (!http.begin(secure, url)) { error = "Не удалось открыть HTTPS-соединение с Groq."; return false; }
  http.addHeader("Authorization", "Bearer " + groqApiKey);
  http.addHeader("Content-Type", contentType);
  http.addHeader("Connection", "close");
  const int code = http.POST(const_cast<uint8_t *>(payload), payloadSize);
  if (code > 0) response = http.getString();
  else Serial.printf("[GROQ] HTTPS request failed: %s (%d), DNS=%s, epoch=%lld\n",
                     HTTPClient::errorToString(code).c_str(), code,
                     groqAddress.toString().c_str(), (long long)now);
  http.end();
  if (code < 200 || code >= 300) {
    error = groqErrorMessage(response, code);
    return false;
  }
  return true;
}

static bool groqTranscribe(const std::vector<uint8_t> &wav, String &transcript, String &error) {
  if (wav.empty()) { error = "Аудиозапись пустая."; return false; }
  const String boundary = "----SpisalOSGroqVoiceBoundary7f3a9c";
  String body;
  body.reserve(wav.size() + 700);
  body += "--" + boundary + "\r\n";
  body += "Content-Disposition: form-data; name=\"model\"\r\n\r\n";
  body += groqTranscriptionModel + "\r\n";
  body += "--" + boundary + "\r\n";
  body += "Content-Disposition: form-data; name=\"language\"\r\n\r\nru\r\n";
  body += "--" + boundary + "\r\n";
  body += "Content-Disposition: form-data; name=\"response_format\"\r\n\r\njson\r\n";
  body += "--" + boundary + "\r\n";
  body += "Content-Disposition: form-data; name=\"file\"; filename=\"spisal-voice.wav\"\r\n";
  body += "Content-Type: audio/wav\r\n\r\n";
  body.concat(reinterpret_cast<const char *>(wav.data()), (unsigned int)wav.size());
  body += "\r\n--" + boundary + "--\r\n";

  String response;
  if (!groqPost("/audio/transcriptions", "multipart/form-data; boundary=" + boundary,
                reinterpret_cast<const uint8_t *>(body.c_str()), body.length(), response, error)) return false;
  JsonDocument doc;
  if (deserializeJson(doc, response)) { error = "Groq Whisper вернул некорректный JSON."; return false; }
  transcript = doc["text"] | "";
  transcript.trim();
  if (!transcript.length()) { error = "Groq не распознал речь."; return false; }
  return true;
}

static bool groqChat(const String &message, const String &image,
                     const JsonDocument &context, String &answer, String &error) {
  if (!message.length() && !image.length()) { error = "Пустой запрос."; return false; }
  JsonDocument request;
  request["model"] = image.length() ? groqVisionModel : groqChatModel;
  request["temperature"] = groqTemperature;
  if (phoneAiEnabled) request["max_tokens"] = groqMaxTokens;
  else request["max_completion_tokens"] = groqMaxTokens;
  if (!phoneAiEnabled && groqReasoningEffort.length()) request["reasoning_effort"] = groqReasoningEffort;
  JsonArray messages = request["messages"].to<JsonArray>();
  JsonObject systemMessage = messages.add<JsonObject>();
  systemMessage["role"] = "system";
  systemMessage["content"] = "Ты полезный русскоязычный ассистент Spisal OS. Отвечай ясно, безопасно и по делу.";
  size_t added = 0;
  JsonArrayConst history = context["history"].as<JsonArrayConst>();
  for (JsonVariantConst item : history) {
    if (added >= 8) break;
    String role = item["role"] | "";
    String content = item["content"] | "";
    if ((role == "user" || role == "assistant") && content.length()) {
      JsonObject entry = messages.add<JsonObject>();
      entry["role"] = role;
      entry["content"] = content;
      ++added;
    }
  }
  JsonObject userMessage = messages.add<JsonObject>();
  userMessage["role"] = "user";
  if (image.length()) {
    JsonArray content = userMessage["content"].to<JsonArray>();
    JsonObject textPart = content.add<JsonObject>();
    textPart["type"] = "text";
    textPart["text"] = message.length() ? message : "Опиши это изображение.";
    JsonObject imagePart = content.add<JsonObject>();
    imagePart["type"] = "image_url";
    imagePart["image_url"]["url"] = image;
  } else {
    userMessage["content"] = message;
  }

  String payload;
  payload.reserve(1200 + image.length());
  serializeJson(request, payload);
  String response;
  if (!groqPost("/chat/completions", "application/json",
                reinterpret_cast<const uint8_t *>(payload.c_str()), payload.length(), response, error)) return false;
  JsonDocument result;
  if (deserializeJson(result, response)) { error = "Groq вернул некорректный JSON."; return false; }
  JsonVariantConst content = result["choices"][0]["message"]["content"];
  if (content.is<const char *>()) {
    answer = content.as<String>();
  } else if (content.is<JsonArrayConst>()) {
    for (JsonVariantConst part : content.as<JsonArrayConst>()) {
      String text = part["text"] | "";
      if (text.length()) { if (answer.length()) answer += "\n"; answer += text; }
    }
  }
  answer.trim();
  if (!answer.length()) { error = "Groq вернул пустой ответ."; return false; }
  return true;
}

static bool processMicClip(String &transcript, String &answer, String &error) {
  if (micProcessing) { error = "Запрос уже обрабатывается."; return false; }
  if (!micClipReady || micPcm.empty()) { error = "Сначала запиши голос на микрофон M5StickS3."; return false; }
  if (phoneAiEnabled) {
    error = "Для локального голоса нужен отдельный STT-сервер на телефоне. Локальный чат уже доступен.";
    return false;
  }
  if (groqApiKey.length() < 20) { error = "Сначала добавь Groq API key в настройках."; return false; }
  if (WiFi.status() != WL_CONNECTED) { error = "Подключи стик к интернету через раздачу телефона."; return false; }

  micProcessing = true;
  answerText = "GROQ WHISPER\nРаспознаю голос...";
  currentPage = 0;
  needsRedraw = true;
  std::vector<uint8_t> wav = buildMicWav();
  const bool sttOk = groqTranscribe(wav, transcript, error);
  micClipReady = false;
  micPcm.clear();
  if (!sttOk) {
    answerText = "ОШИБКА РАСПОЗНАВАНИЯ\n" + error;
    needsRedraw = true;
    micProcessing = false;
    return false;
  }

  lastTranscript = transcript;
  answerText = "РЕЧЬ РАСПОЗНАНА\n" + transcript + "\n\nSPISAL AI думает...";
  needsRedraw = true;
  JsonDocument emptyContext;
  const bool chatOk = groqChat(transcript, "", emptyContext, answer, error);
  if (chatOk) {
    answerText = "YOU:\n" + transcript + "\n\nSPISAL AI:\n" + answer;
  } else {
    answerText = "РЕЧЬ:\n" + transcript + "\n\nОШИБКА GROQ:\n" + error;
  }
  currentPage = 0;
  needsRedraw = true;
  micProcessing = false;
  return chatOk;
}

static void handleGroqConfig() {
  JsonDocument doc;
  if (deserializeJson(doc, server.arg("plain"))) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"invalid_json\"}");
    return;
  }
  String key = doc["api_key"] | "";
  key.trim();
  phoneAiEnabled = doc["phoneAiEnabled"] | phoneAiEnabled;
  String phoneUrl = doc["phoneAiBaseUrl"] | phoneAiBaseUrl;
  phoneUrl.trim();
  if (phoneUrl.startsWith("http://") && phoneUrl.length() <= 180 && phoneUrl.endsWith("/v1")) {
    phoneAiBaseUrl = phoneUrl;
    settingsStore.putString("phone_ai_url", phoneAiBaseUrl);
  }
  settingsStore.putBool("phone_ai_on", phoneAiEnabled);
  const bool clearKey = doc["clear_key"] | false;
  if (key.length() && (key.length() < 20 || key.length() > 512)) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"Проверь API-ключ Groq.\"}");
    return;
  }
  if (clearKey) {
    groqApiKey = "";
    settingsStore.remove("groq_key");
  } else if (key.length()) {
    groqApiKey = key;
    settingsStore.putString("groq_key", groqApiKey);
  }

  String chatModel = doc["chatModel"] | groqChatModel;
  String visionModel = doc["visionModel"] | groqVisionModel;
  String audioModel = doc["transcriptionModel"] | groqTranscriptionModel;
  chatModel.trim(); visionModel.trim(); audioModel.trim();
  if (chatModel.length() && chatModel.length() <= 160) { groqChatModel = chatModel; settingsStore.putString("groq_chat", groqChatModel); }
  if (visionModel.length() && visionModel.length() <= 160) { groqVisionModel = visionModel; settingsStore.putString("groq_vision", groqVisionModel); }
  if (audioModel.length() && audioModel.length() <= 160) { groqTranscriptionModel = audioModel; settingsStore.putString("groq_audio", groqTranscriptionModel); }
  groqReasoningEffort = doc["reasoningEffort"] | groqReasoningEffort;
  if (groqReasoningEffort.length() > 16) groqReasoningEffort = "";
  settingsStore.putString("groq_reasoning", groqReasoningEffort);
  float temperature = doc["temperature"] | groqTemperature;
  int maxTokens = doc["maxCompletionTokens"] | groqMaxTokens;
  groqTemperature = constrain(temperature, 0.0f, 2.0f);
  groqMaxTokens = constrain(maxTokens, 64, 8192);
  settingsStore.putFloat("groq_temp", groqTemperature);
  settingsStore.putUShort("groq_tokens", groqMaxTokens);
  server.send(200, "application/json", "{\"ok\":true,\"saved\":true,\"stored_on_device\":true}");
}

static void handleGroqStatus() {
  JsonDocument doc;
  doc["ok"] = true;
  doc["configured"] = phoneAiEnabled || groqApiKey.length() >= 20;
  doc["phoneAiEnabled"] = phoneAiEnabled;
  doc["phoneAiBaseUrl"] = phoneAiBaseUrl;
  doc["chatModel"] = groqChatModel;
  doc["visionModel"] = groqVisionModel;
  doc["transcriptionModel"] = groqTranscriptionModel;
  doc["reasoningEffort"] = groqReasoningEffort;
  String out;
  serializeJson(doc, out);
  addCorsHeaders();
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleGroqTest() {
  HTTPClient http;
  WiFiClient plain;
  CheatLabSecureClient secure;
  http.setConnectTimeout(12000);
  http.setTimeout(30000);
  bool opened = false;

  if (phoneAiEnabled) {
    opened = http.begin(plain, phoneAiBaseUrl + "/models");
  } else {
    if (groqApiKey.length() < 20) {
      server.send(400, "application/json; charset=utf-8",
        "{\\"ok\\":false,\\"error\\":\\"Сначала сохрани Groq API key в настройках.\\"}");
      return;
    }
    if (WiFi.status() != WL_CONNECTED) {
      server.send(503, "application/json; charset=utf-8",
        "{\\"ok\\":false,\\"error\\":\\"Стик не подключён к Wi-Fi с интернетом.\\"}");
      return;
    }

    String clockError;
    if (!ensureNetworkClock(clockError, 15000)) {
      server.send(503, "application/json; charset=utf-8",
        "{\\"ok\\":false,\\"error\\":\\"" + jsonEscape(clockError) + "\\"}");
      return;
    }

    IPAddress address;
    if (WiFi.hostByName("api.groq.com", address) != 1) {
      const String message = "DNS не разрешает api.groq.com. DNS-сервер: " +
        WiFi.dnsIP(0).toString() + ".";
      server.send(502, "application/json; charset=utf-8",
        "{\\"ok\\":false,\\"error\\":\\"" + jsonEscape(message) + "\\"}");
      return;
    }
    Serial.printf("[GROQ] test DNS api.groq.com -> %s\\n", address.toString().c_str());
    opened = http.begin(secure, "https://api.groq.com/openai/v1/models");
    if (opened) http.addHeader("Authorization", "Bearer " + groqApiKey);
  }

  if (!opened) {
    server.send(400, "application/json; charset=utf-8",
      "{\\"ok\\":false,\\"error\\":\\"Проверь локальный AI URL, Wi-Fi и настройки ключа.\\"}");
    return;
  }
  const int code = http.GET();
  String response = code > 0 ? http.getString() : "";
  http.end();
  if (code < 200 || code >= 300) {
    server.send(502, "application/json", "{\"ok\":false,\"error\":\"" + jsonEscape(groqErrorMessage(response, code)) + "\"}");
    return;
  }
  JsonDocument source;
  JsonDocument result;
  if (deserializeJson(source, response)) {
    server.send(502, "application/json", "{\"ok\":false,\"error\":\"Некорректный JSON от AI-сервера.\"}");
    return;
  }
  result["ok"] = true;
  JsonArray models = result["models"].to<JsonArray>();
  for (JsonVariantConst item : source["data"].as<JsonArrayConst>()) {
    String id = item["id"] | "";
    if (id.length()) models.add(id);
  }
  String out;
  serializeJson(result, out);
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleAiChat() {
  const String raw = server.arg("plain");
  if (raw.length() > 350000) {
    server.send(413, "application/json", "{\"ok\":false,\"error\":\"image_or_request_too_large\"}");
    return;
  }
  JsonDocument input;
  if (deserializeJson(input, raw)) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"invalid_json\"}");
    return;
  }
  String message = input["message"] | "";
  String image = input["image"] | "";
  if (message.length() > 3500 || image.length() > 300000) {
    server.send(413, "application/json", "{\"ok\":false,\"error\":\"request_too_large\"}");
    return;
  }
  String answer, error;
  if (!groqChat(message, image, input, answer, error)) {
    JsonDocument result;
    result["ok"] = false;
    result["error"] = error;
    String out;
    serializeJson(result, out);
    server.send(502, "application/json; charset=utf-8", out);
    return;
  }
  answerText = answer;
  showWifiQr = false;
  currentPage = 0;
  needsRedraw = true;
  JsonDocument result;
  result["ok"] = true;
  result["answer"] = answer;
  String out;
  serializeJson(result, out);
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleMicProcess() {
  String transcript, answer, error;
  const bool ok = processMicClip(transcript, answer, error);
  JsonDocument result;
  result["ok"] = ok;
  result["transcript"] = transcript;
  result["answer"] = answer;
  if (!ok) result["error"] = error;
  String out;
  serializeJson(result, out);
  server.send(ok ? 200 : 502, "application/json; charset=utf-8", out);
}

static void handleWifiConfig() {
  String ssid = server.arg("ssid");
  String password = server.arg("password");
  ssid.trim();
  if (!ssid.length() || ssid.length() > 32 || password.length() > 63
      || (password.length() > 0 && password.length() < 8)) {
    server.send(400, "application/json; charset=utf-8",
      "{\"ok\":false,\"error\":\"Проверь SSID и пароль Wi-Fi (8–63 символа).\"}");
    return;
  }
  if (!addWifiProfile(ssid, password)) {
    server.send(409, "application/json; charset=utf-8",
      "{\"ok\":false,\"error\":\"Сохранено максимум 5 сетей. Удали одну из сохранённых.\"}");
    return;
  }
  wifiManualDisconnect = false;
  const int index = findWifiProfile(ssid);
  if (index >= 0) startWifiProfile((uint8_t)index);
  server.send(202, "application/json; charset=utf-8",
    "{\"ok\":true,\"saved\":true,\"message\":\"Сеть сохранена. Точка SPISAL-OS останется включённой.\"}");
}

static void handleWifiClear() {
  for (uint8_t i = 0; i < WIFI_PROFILE_LIMIT; ++i) {
    wifiProfileSsids[i] = "";
    wifiProfilePasswords[i] = "";
  }
  wifiProfileCount = 0;
  persistWifiProfiles();
  settingsStore.remove("up_ssid");
  settingsStore.remove("up_pass");
  upstreamSsid = "";
  upstreamPassword = "";
  wifiManualDisconnect = true;
  WiFi.disconnect(false, false);
  restoreLocalPortal();
  server.send(200, "application/json; charset=utf-8", "{\"ok\":true,\"deletedAll\":true}");
}

static void handleMicToggle() {
  const bool wasActive = micActive;
  toggleMicCapture();
  if (!wasActive && !micActive) {
    server.send(503, "application/json; charset=utf-8",
      "{\"ok\":false,\"micActive\":false,\"error\":\"Встроенный микрофон не инициализировался. Перезапусти стик и проверь прошивку.\"}");
    return;
  }
  server.send(200, "application/json; charset=utf-8",
    micActive ? "{\"ok\":true,\"micActive\":true}" : "{\"ok\":true,\"micActive\":false}");
}

static void handleMicClip() {
  if (!micClipReady || micPcm.empty()) {
    server.send(409, "application/json; charset=utf-8", "{\"error\":\"no recording ready\"}");
    return;
  }
  std::vector<uint8_t> wav = buildMicWav();
  WiFiClient client = server.client();
  server.sendHeader("Content-Disposition", "inline; filename=spisal-voice.wav");
  server.setContentLength(wav.size());
  server.send(200, "audio/wav", "");
  size_t sent = 0;
  while (sent < wav.size() && client.connected()) {
    const size_t n = client.write(wav.data() + sent, wav.size() - sent);
    if (!n) break;
    sent += n;
    delay(0);
  }
  Serial.printf("[SPISAL] delivered microphone WAV bytes=%u/%u\n",
    (unsigned)sent, (unsigned)wav.size());
  micClipReady = false;
  micPcm.clear();
}

static void addCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  server.sendHeader("Cache-Control", "no-store");
}

static void handleRoot() {
  addCorsHeaders();
  server.send_P(200, "text/html; charset=utf-8", SPISAL_WEB_PAGE);
}


static void handleStatus() {
  addCorsHeaders();
  const uint8_t clients = WiFi.softAPgetStationNum();
  String json = "{\"device\":\"M5StickS3\",\"name\":\"Spisal OS\",\"version\":\"";
  json += OS_VERSION;
  json += "\",\"ip\":\"192.168.4.1\",\"ready\":";
  json += wifiReady ? "true" : "false";
  json += ",\"connected\":";
  json += clients > 0 ? "true" : "false";
  json += ",\"clients\":" + String(clients);
  json += ",\"ssid\":\"SPISAL-OS\"";
  json += ",\"staConnected\":" + String(WiFi.status() == WL_CONNECTED ? "true" : "false");
  json += ",\"upstreamIp\":\"" + WiFi.localIP().toString() + "\"";
  json += ",\"wifiProfiles\":" + String(wifiProfileCount);
  json += ",\"mouseEnabled\":" + String(mouseMode ? "true" : "false");
  json += ",\"micActive\":" + String(micActive ? "true" : "false");
  json += ",\"micReady\":" + String(micClipReady ? "true" : "false");
  json += ",\"micSamples\":" + String(micPcm.size());
  json += ",\"micProcessing\":" + String(micProcessing ? "true" : "false");
  json += ",\"groqConfigured\":" + String(groqApiKey.length() >= 20 ? "true" : "false") + "}";
  server.send(200, "application/json; charset=utf-8", json);
}

static void handleNetworkDiagnostics() {
  JsonDocument result;
  const bool connected = WiFi.status() == WL_CONNECTED;
  const time_t now = time(nullptr);

  result["ok"] = true;
  JsonObject wifi = result["wifi"].to<JsonObject>();
  wifi["connected"] = connected;
  wifi["ssid"] = connected ? WiFi.SSID() : "";
  wifi["rssi"] = connected ? WiFi.RSSI() : 0;
  wifi["ip"] = connected ? WiFi.localIP().toString() : "";
  wifi["gateway"] = connected ? WiFi.gatewayIP().toString() : "";
  wifi["dns1"] = connected ? WiFi.dnsIP(0).toString() : "";
  wifi["dns2"] = connected ? WiFi.dnsIP(1).toString() : "";

  JsonObject clock = result["clock"].to<JsonObject>();
  clock["synchronized"] = now >= 1700000000;
  clock["epoch"] = (long long)now;

  JsonObject dns = result["dns"].to<JsonObject>();
  JsonObject https = result["https"].to<JsonObject>();
  if (!connected) {
    dns["tested"] = false;
    https["tested"] = false;
  } else {
    IPAddress exampleAddress;
    const bool dnsOk = WiFi.hostByName("example.com", exampleAddress) == 1;
    dns["tested"] = true;
    dns["exampleComOk"] = dnsOk;
    dns["exampleComIp"] = dnsOk ? exampleAddress.toString() : "";
    IPAddress groqAddress;
    const bool groqDnsOk = WiFi.hostByName("api.groq.com", groqAddress) == 1;
    dns["groqApiOk"] = groqDnsOk;
    dns["groqApiIp"] = groqDnsOk ? groqAddress.toString() : "";

    CheatLabSecureClient secure;
    HTTPClient http;
    http.setConnectTimeout(8000);
    http.setTimeout(10000);
    const bool opened = http.begin(secure, "https://example.com/");
    if (!opened) {
      https["tested"] = true;
      https["ok"] = false;
      https["error"] = "Не удалось создать HTTPS-клиент.";
    } else {
      const int code = http.GET();
      https["tested"] = true;
      https["ok"] = code >= 200 && code < 400;
      https["status"] = code;
      if (code < 0) https["error"] = HTTPClient::errorToString(code);
      http.end();
    }
  }

  addCorsHeaders();
  String out;
  serializeJson(result, out);
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleText() {
  addCorsHeaders();
  String incoming = server.arg("plain");
  incoming.trim();
  if (!incoming.length()) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"empty text\"}");
    return;
  }
  if (incoming.length() > 3500) {
    server.send(413, "application/json", "{\"ok\":false,\"error\":\"text too long\"}");
    return;
  }
  answerText = incoming;
  showWifiQr = false;
  currentPage = 0;
  needsRedraw = true;
  server.send(200, "application/json; charset=utf-8", "{\"ok\":true}");
}

static void handleClear() {
  addCorsHeaders();
  answerText = "Ожидаю новый учебный вопрос...";
  showWifiQr = false;
  currentPage = 0;
  needsRedraw = true;
  server.send(200, "application/json", "{\"ok\":true}");
}

static void handleOptions() {
  addCorsHeaders();
  server.send(204);
}

static void handleNotFound() {
  addCorsHeaders();
  server.sendHeader("Location", "http://192.168.4.1/", true);
  server.send(302, "text/plain", "");
}

void setup() {
  Serial.begin(115200);
  const uint32_t serialWaitStart = millis();
  while (!Serial && millis() - serialWaitStart < 1200) delay(10);
  delay(100);
  Serial.println();
  const int resetReason = (int)esp_reset_reason();
  Serial.printf("[SPISAL OS %s] boot\n", OS_VERSION);
  Serial.printf("[SPISAL] reset reason=%d\n", resetReason);

  // Initialize only the display and buttons first. Optional peripherals are
  // intentionally skipped so a fault in audio/IMU setup cannot block boot.
  auto cfg = M5.config();
  cfg.fallback_board = m5::board_t::board_M5StickS3;
  // The M5StickS3 MEMS microphone is enabled for native voice capture.
  cfg.internal_mic = true;
  cfg.internal_spk = false;
  cfg.internal_imu = false;
  cfg.internal_rtc = false;
  M5.begin(cfg);
  Serial.println("[SPISAL] native M5StickS3 microphone enabled; Groq AI runs from device");

  M5.Display.setRotation(1);
  M5.Display.setBrightness(220);
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setTextWrap(false);
  M5.Display.setTextSize(2);
  M5.Display.setTextColor(TFT_CYAN, TFT_BLACK);
  M5.Display.setCursor(8, 12);
  M5.Display.print("SPISAL OS");
  M5.Display.setTextSize(1);
  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  M5.Display.setCursor(8, 42);
  M5.Display.printf("VERSION %s", OS_VERSION);
  M5.Display.setCursor(8, 60);
  M5.Display.printf("RESET REASON %d", resetReason);
  Serial.printf("[SPISAL] display initialized: %d x %d\n",
                M5.Display.width(), M5.Display.height());

  // Hold Button A while powering on to bypass Wi-Fi and enter a stable
  // diagnostic screen. This separates display/firmware startup from Wi-Fi.
  M5.update();
  safeMode = M5.BtnA.isPressed();
  if (safeMode) {
    answerText = String("Spisal OS ") + OS_VERSION + " SAFE MODE\nWi-Fi отключён для диагностики.\nПерезапусти устройство без удержания A, чтобы включить Wi-Fi.";
    bootStep("SAFE MODE", "Wi-Fi startup skipped", 100);
    needsRedraw = false;
    Serial.println("[SPISAL] SAFE MODE: Button A held; Wi-Fi not started.");
    return;
  }

  bootStep("STARTING SYSTEM", "Display and buttons initialized", 15);

  // Start the access point only after the display has shown a visible boot
  // state. No captive DNS server is needed; open http://192.168.4.1 directly.
  Serial.println("[SPISAL] starting Wi-Fi AP");
  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  settingsStore.begin("spisal-os", false);
  groqApiKey = settingsStore.getString("groq_key", "");
  phoneAiEnabled = settingsStore.getBool("phone_ai_on", false);
  phoneAiBaseUrl = settingsStore.getString("phone_ai_url", "http://192.168.4.2:8765/v1");
  groqChatModel = settingsStore.getString("groq_chat", "qwen/qwen3.8-27b");
  groqVisionModel = settingsStore.getString("groq_vision", "qwen/qwen3.8-27b");
  groqTranscriptionModel = settingsStore.getString("groq_audio", "whisper-large-v3-turbo");
  groqReasoningEffort = settingsStore.getString("groq_reasoning", "");
  groqTemperature = settingsStore.getFloat("groq_temp", 0.6f);
  groqMaxTokens = settingsStore.getUShort("groq_tokens", 1200);
  loadWifiProfiles();
  bootStep("STARTING WI-FI", "Preparing access point", 38);

  const bool configOk = WiFi.softAPConfig(AP_IP, AP_IP, AP_MASK);
  wifiReady = configOk && WiFi.softAP(AP_SSID, AP_PASSWORD, 6, false, 4);
  Serial.printf("[SPISAL] AP config=%s, AP start=%s, SSID=%s, IP=%s\n",
                configOk ? "OK" : "FAILED",
                wifiReady ? "OK" : "FAILED",
                AP_SSID, WiFi.softAPIP().toString().c_str());
  if (wifiReady) {
    portalDns.start(53, "*", AP_IP);
    Serial.println("[SPISAL] captive portal DNS started");
  }
  if (wifiProfileCount) {
    wifiProfileIndex = -1;
    wifiRetryAt = millis() + 1000;
    serviceWifiProfiles();
  }
  bootStep("WI-FI INITIALIZED",
           wifiReady ? "Access point is ready" : "Access point start failed",
           72);

  server.on("/", HTTP_GET, handleRoot);
  server.on("/generate_204", HTTP_GET, handleRoot);
  server.on("/gen_204", HTTP_GET, handleRoot);
  server.on("/hotspot-detect.html", HTTP_GET, handleRoot);
  server.on("/library/test/success.html", HTTP_GET, handleRoot);
  server.on("/connecttest.txt", HTTP_GET, handleRoot);
  server.on("/ncsi.txt", HTTP_GET, handleRoot);
  server.on("/redirect", HTTP_GET, handleRoot);
  server.on("/api/status", HTTP_GET, handleStatus);
  server.on("/api/net/diagnostics", HTTP_GET, handleNetworkDiagnostics);
  server.on("/api/wifi", HTTP_POST, handleWifiConfig);
  server.on("/api/wifi/clear", HTTP_POST, handleWifiClear);
  server.on("/api/wifi/profiles", HTTP_GET, handleWifiProfiles);
  server.on("/api/wifi/forget", HTTP_POST, handleWifiForget);
  server.on("/api/update/check", HTTP_GET, handleOtaCheck);
  server.on("/api/update/install", HTTP_POST, handleOtaInstall);
  server.on("/api/mouse/enable", HTTP_POST, handleMouseEnable);
  server.on("/api/mouse/state", HTTP_GET, handleMouseState);
  server.on("/api/mic/toggle", HTTP_POST, handleMicToggle);
  server.on("/api/mic/clip", HTTP_GET, handleMicClip);
  server.on("/api/mic/process", HTTP_POST, handleMicProcess);
  server.on("/api/groq/config", HTTP_POST, handleGroqConfig);
  server.on("/api/groq/status", HTTP_GET, handleGroqStatus);
  server.on("/api/groq/test", HTTP_POST, handleGroqTest);
  server.on("/api/ai/chat", HTTP_POST, handleAiChat);
  server.on("/api/text", HTTP_POST, handleText);
  server.on("/api/clear", HTTP_POST, handleClear);
  server.on("/api/text", HTTP_OPTIONS, handleOptions);
  server.on("/api/status", HTTP_OPTIONS, handleOptions);
  server.onNotFound(handleNotFound);
  server.begin();
  serverReady = true;
  imuReady = M5.Imu.begin(nullptr, m5::board_t::board_M5StickS3);
  Serial.printf("[SPISAL] IMU initialized after HTTP startup: %s\n", imuReady ? "yes" : "no");
  CheatLabOtaManager::markCurrentImageValid();
  Serial.println("[SPISAL] HTTP server started");

  bootStep("STARTING WEB PANEL", "HTTP server is ready", 94);
  answerText = wifiReady
    ? String("Spisal OS ") + OS_VERSION + " запущена.\nWi-Fi: SPISAL-OS\nПароль: s3study88\nАдрес: 192.168.4.1"
    : String("Spisal OS ") + OS_VERSION + " запущена, но Wi-Fi не стартовал.\nПроверь Serial 115200.";
  bootStep(wifiReady ? "SYSTEM READY" : "WI-FI ERROR",
           wifiReady ? "Open 192.168.4.1 on phone" : "Check Wi-Fi and Serial log",
           100);
  Serial.printf("[SPISAL] startup complete, Wi-Fi=%s\n",
                wifiReady ? "ready" : "failed");
  delay(150);
  showWifiQr = wifiReady;
  needsRedraw = true;
}

void loop() {
  M5.update();
  updateMouseMotion();
  serviceWifiProfiles();

  // NTP has no blocking wait; the clock becomes valid after the Wi-Fi uplink is online.
  if (WiFi.status() == WL_CONNECTED && !ntpClockConfigured) {
    configTzTime("OMST-6", "pool.ntp.org", "time.cloudflare.com");
    ntpClockConfigured = true;
    Serial.println("[SPISAL] NTP clock sync requested (Omsk, UTC+6)");
  }

  if (WiFi.status() == WL_CONNECTED && !upstreamReady) {
    upstreamReady = true;
    natEnabled = enableInternetUplink();
    if (!natEnabled) {
      upstreamReady = false;
      Serial.println("[SPISAL] uplink connected but internet sharing could not be enabled; local portal stays active");
    }
  } else if (WiFi.status() != WL_CONNECTED && upstreamReady) {
    restoreLocalPortal();
  }

  if (!upstreamReady) portalDns.processNextRequest();

  if (safeMode) {
    // Keep the diagnostic screen stable; no network or dynamic UI work runs.
    delay(10);
    return;
  }

  if (serverReady) server.handleClient();
  captureMicBlock();

  if (mouseMode) {
    // The front blue Button A is the left mouse button; Button B is right.
    if (M5.BtnA.wasPressed()) ++mouseLeftClicks;
    if (M5.BtnB.wasPressed()) ++mouseRightClicks;
  } else {
  // A short A press turns the page. A deliberate 1.2 s hold toggles the
  // on-device microphone. It is always OFF after boot.
  const bool aPressed = M5.BtnA.isPressed();
  const bool bPressed = M5.BtnB.isPressed();
  if (aPressed && !bPressed) {
    if (!buttonAHoldStarted) buttonAHoldStarted = millis();
    if (!buttonALongHandled && millis() - buttonAHoldStarted >= 1200) {
      if (!easterEggPrompt) toggleMicCapture();
      buttonALongHandled = true;
    }
  } else if (!aPressed && buttonAHoldStarted) {
    if (easterEggPrompt && !buttonALongHandled) {
      easterEggPrompt = false;
      easterEggUnlocked = true;
      answerText = "SPISAL / NULL MODE\\nYou found the quiet room.\\nNo sound. No shortcuts. Just you.";
      currentPage = 0;
      needsRedraw = true;
    } else if (showWifiQr && !buttonALongHandled) {
      showWifiQr = false;
      needsRedraw = true;
    } else if (!buttonALongHandled && !easterEggPrompt && currentPage > 0) {
      currentPage--;
      needsRedraw = true;
    }
    buttonAHoldStarted = 0;
    buttonALongHandled = false;
  }
  // A+B held for 8 seconds only opens a confirmation prompt. A confirms,
  // B cancels. There is no audio or speaker output.
  if (aPressed && bPressed) {
    if (!secretHoldStarted) secretHoldStarted = millis();
    if (!easterEggPrompt && !easterEggUnlocked
        && millis() - secretHoldStarted >= 8000) {
      easterEggPrompt = true;
      answerText = "SECRET FOUND\nRelease buttons, then tap A.\nTap B to cancel.";
      currentPage = 0;
      needsRedraw = true;
      Serial.println("[SPISAL] Easter egg confirmation requested");
    }
  } else {
    secretHoldStarted = 0;
  }

  if (bPressed && !aPressed) {
    if (!buttonBHoldStarted) buttonBHoldStarted = millis();
    if (!buttonBLongHandled && millis() - buttonBHoldStarted >= 1000) {
      buttonBLongHandled = true;
      if (!easterEggPrompt) {
        showWifiQr = !showWifiQr;
        needsRedraw = true;
      }
    }
  } else if (!bPressed && buttonBHoldStarted) {
    buttonBHoldStarted = 0;
    if (!buttonBLongHandled) {
      if (easterEggPrompt) {
        easterEggPrompt = false;
        answerText = "Easter egg cancelled.";
        needsRedraw = true;
      } else if (micClipReady && !micProcessing) {
        String transcript, answer, error;
        processMicClip(transcript, answer, error);
      } else if (!showWifiQr && !easterEggUnlocked && currentPage + 1 < pageCount()) {
        currentPage++;
        needsRedraw = true;
      }
    }
    buttonBLongHandled = false;
  }

  }

  if (needsRedraw) {
    renderDisplay();
  } else if (!showWifiQr && millis() - compactStatusDrawAt >= 15000) {
    drawCompactStatus();
  }
  delay(2);
}
