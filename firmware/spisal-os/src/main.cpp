#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <M5Unified.h>
#include <esp_system.h>
#include <vector>
#include "webui.h"
#include "os_version.h"

static const char *AP_SSID = "SPISAL-OS";
static const char *AP_PASSWORD = "s3study88";
static const IPAddress AP_IP(192, 168, 4, 1);
static const IPAddress AP_MASK(255, 255, 255, 0);
static const char *OS_VERSION = SPISAL_OS_VERSION;

WebServer server(80);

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

  const int linesPerPage = max(1, (M5.Display.height() - 48) / 17);
  const size_t pages = max((size_t)1, (wrappedLines.size() + linesPerPage - 1) / linesPerPage);
  if (currentPage >= pages) currentPage = pages - 1;
}

static size_t pageCount() {
  const int linesPerPage = max(1, (M5.Display.height() - 48) / 17);
  return max((size_t)1, (wrappedLines.size() + linesPerPage - 1) / linesPerPage);
}

static void renderDisplay() {
  M5.Display.setFont(&fonts::efontJA_16);
  wrapText();
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  M5.Display.setTextSize(1.0f);
  M5.Display.setTextWrap(false);
  M5.Display.setCursor(7, 5);
  M5.Display.setTextColor(TFT_CYAN, TFT_BLACK);
  M5.Display.print("SPISAL OS");
  M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
  M5.Display.setCursor(7, 23);
  M5.Display.printf("PAGE %u/%u", (unsigned)(currentPage + 1), (unsigned)pageCount());

  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  const int linesPerPage = max(1, (M5.Display.height() - 48) / 17);
  const size_t first = currentPage * linesPerPage;
  const size_t last = min(wrappedLines.size(), first + linesPerPage);
  for (size_t i = first; i < last; ++i) {
    M5.Display.setCursor(7, 43 + (int)(i - first) * 17);
    M5.Display.print(wrappedLines[i]);
  }

  M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
  M5.Display.setCursor(7, M5.Display.height() - 15);
  M5.Display.print("A: PREV       B: NEXT");
  needsRedraw = false;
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
  json += ",\"clients\":" + String(clients) + "}";
  server.send(200, "application/json; charset=utf-8", json);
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
  currentPage = 0;
  needsRedraw = true;
  server.send(200, "application/json; charset=utf-8", "{\"ok\":true}");
}

static void handleClear() {
  addCorsHeaders();
  answerText = "Ожидаю новый учебный вопрос...";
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
  cfg.internal_mic = false;
  cfg.internal_spk = false;
  cfg.internal_imu = false;
  cfg.internal_rtc = false;
  M5.begin(cfg);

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
  WiFi.mode(WIFI_AP);
  WiFi.setSleep(false);
  bootStep("STARTING WI-FI", "Preparing access point", 38);

  const bool configOk = WiFi.softAPConfig(AP_IP, AP_IP, AP_MASK);
  wifiReady = configOk && WiFi.softAP(AP_SSID, AP_PASSWORD, 6, false, 1);
  Serial.printf("[SPISAL] AP config=%s, AP start=%s\n",
                configOk ? "OK" : "FAILED",
                wifiReady ? "OK" : "FAILED");
  bootStep("WI-FI INITIALIZED",
           wifiReady ? "Access point is ready" : "Access point start failed",
           72);

  server.on("/", HTTP_GET, handleRoot);
  server.on("/api/status", HTTP_GET, handleStatus);
  server.on("/api/text", HTTP_POST, handleText);
  server.on("/api/clear", HTTP_POST, handleClear);
  server.on("/api/text", HTTP_OPTIONS, handleOptions);
  server.on("/api/status", HTTP_OPTIONS, handleOptions);
  server.onNotFound(handleNotFound);
  server.begin();
  serverReady = true;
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
  needsRedraw = true;
}

void loop() {
  M5.update();

  if (safeMode) {
    // Keep the diagnostic screen stable; no network or dynamic UI work runs.
    delay(10);
    return;
  }

  if (serverReady) server.handleClient();

  if (M5.BtnA.wasPressed() && currentPage > 0) {
    currentPage--;
    needsRedraw = true;
  }
  if (M5.BtnB.wasPressed() && currentPage + 1 < pageCount()) {
    currentPage++;
    needsRedraw = true;
  }
  if (needsRedraw) renderDisplay();
  delay(5);
}
