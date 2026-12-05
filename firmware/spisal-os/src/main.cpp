#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <M5Unified.h>
#include <vector>
#include "webui.h"

static const char *AP_SSID = "SPISAL-OS";
static const char *AP_PASSWORD = "s3study88"; // Change this before sharing the firmware.
static const IPAddress AP_IP(192, 168, 4, 1);
static const IPAddress AP_MASK(255, 255, 255, 0);

WebServer server(80);
DNSServer dnsServer;

String answerText = "Подключись к Wi-Fi SPISAL-OS и открой http://192.168.4.1";
bool needsRedraw = true;
size_t currentPage = 0;
std::vector<String> wrappedLines;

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
  int count = 0;
  M5.Display.setFont(&fonts::efontJA_16);
  M5.Display.setTextSize(1.0f);
  const int maxWidth = M5.Display.width() - 14;

  for (size_t i = 0; i < answerText.length();) {
    const int n = min(utf8UnitLength((uint8_t)answerText[i]), (int)(answerText.length() - i));
    String unit = answerText.substring(i, i + n);
    i += n;

    if (unit == "\n") {
      wrappedLines.push_back(line);
      line = "";
      count = 0;
      continue;
    }

    if (line.length() && M5.Display.textWidth(line + unit) > maxWidth) {
      wrappedLines.push_back(line);
      line = unit;
      count = 1;
    } else {
      line += unit;
      count++;
    }
  }
  if (line.length() || wrappedLines.empty()) wrappedLines.push_back(line);
  if (wrappedLines.size() > 600) wrappedLines.resize(600);

  const int linesPerPage = max(1, (M5.Display.height() - 48) / 17);
  const size_t pageCount = max((size_t)1, (wrappedLines.size() + linesPerPage - 1) / linesPerPage);
  if (currentPage >= pageCount) currentPage = pageCount - 1;
}

static size_t pageCount() {
  const int linesPerPage = max(1, (M5.Display.height() - 48) / 17);
  return max((size_t)1, (wrappedLines.size() + linesPerPage - 1) / linesPerPage);
}

static void renderDisplay() {
  wrapText();
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  M5.Display.setFont(&fonts::efontJA_16);
  M5.Display.setTextSize(1.0f);
  M5.Display.setTextWrap(false);
  M5.Display.setCursor(7, 5);
  M5.Display.setTextColor(TFT_CYAN, TFT_BLACK);
  M5.Display.print("SPISAL OS");
  M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
  M5.Display.setCursor(7, 23);
  M5.Display.printf("PAGE %u/%u", (unsigned)(currentPage + 1), (unsigned)pageCount());

  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  M5.Display.setCursor(7, 43);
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
  String json = "{\"device\":\"M5StickS3\",\"name\":\"Spisal OS\",\"ip\":\"192.168.4.1\",\"connected\":";
  json += WiFi.softAPgetStationNum() > 0 ? "true" : "false";
  json += ",\"clients\":" + String(WiFi.softAPgetStationNum()) + "}";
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
  auto cfg = M5.config();
  M5.begin(cfg);
  M5.Display.setRotation(1);
  M5.Display.setBrightness(160);
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  M5.Display.setFont(&fonts::efontJA_16);
  M5.Display.setTextSize(1.0f);
  M5.Display.setCursor(10, 28);
  M5.Display.println("SPISAL OS");
  M5.Display.setCursor(10, 52);
  M5.Display.println("Starting Wi-Fi...");

  WiFi.mode(WIFI_AP);
  WiFi.softAPConfig(AP_IP, AP_IP, AP_MASK);
  bool apOk = WiFi.softAP(AP_SSID, AP_PASSWORD, 6, false, 4);

  dnsServer.start(53, "*", AP_IP);
  server.on("/", HTTP_GET, handleRoot);
  server.on("/api/status", HTTP_GET, handleStatus);
  server.on("/api/text", HTTP_POST, handleText);
  server.on("/api/clear", HTTP_POST, handleClear);
  server.on("/api/text", HTTP_OPTIONS, handleOptions);
  server.on("/api/status", HTTP_OPTIONS, handleOptions);
  server.onNotFound(handleNotFound);
  server.begin();

  answerText = apOk
    ? "Wi-Fi готов.\nСеть: SPISAL-OS\nПароль: s3study88\nСайт: 192.168.4.1"
    : "Не удалось запустить Wi-Fi точку.";
  needsRedraw = true;
}

void loop() {
  dnsServer.processNextRequest();
  server.handleClient();
  M5.update();

  if (M5.BtnA.wasPressed() && currentPage > 0) {
    currentPage--;
    needsRedraw = true;
  }
  if (M5.BtnB.wasPressed() && currentPage + 1 < pageCount()) {
    currentPage++;
    needsRedraw = true;
  }
  if (needsRedraw) renderDisplay();
  delay(2);
}
