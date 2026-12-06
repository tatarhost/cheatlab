#include <M5Unified.h>
#include <DNSServer.h>
#include <LittleFS.h>
#include <esp_heap_caps.h>
#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <esp_system.h>

static const char* AP_SSID = "MACOS-STICK";
static const char* AP_PASS = "s3study88";
static const char* VERSION = "2.0.0";
WebServer server(80);
DNSServer portalDns;
Preferences prefs;

enum AppPage : uint8_t { APP_FINDER, APP_NOTES, APP_WIFI, APP_CLOCK, APP_SETTINGS, APP_ABOUT, APP_APPS, APP_MIRROR };
static const char* APP_NAMES[] = {"Finder", "Notes", "Wi-Fi", "Clock", "Settings", "About", "AppLab", "Mirror"};
static const char* APP_ICONS[] = {"F", "N", "W", "C", "S", "i", "A", "M"};
static constexpr uint8_t APP_COUNT = 8;
uint8_t currentApp = APP_FINDER;
String noteText = "Welcome to Mac OS for M5StickS3.";
String lastAction = "System ready";
int networkCount = -1;
uint32_t lastScan = 0;
uint32_t timerDeadlineMs = 0;
bool timerActive = false;
uint32_t lastDraw = 0;
bool fullApiAccess = false;
bool scriptRunning = false;
String scriptCode, scriptName;
size_t scriptOffset = 0;
uint32_t scriptNextAt = 0;
bool scriptFirstPrint = true;
uint16_t scriptTextColor = TFT_WHITE;
static constexpr uint8_t USER_APP_LIMIT = 6;
static String appPath(uint8_t id) { return String("/app") + String(id) + ".ss"; }
static String appNameKey(uint8_t id) { return String("appn") + String(id); }

static String escJson(const String& in);
static String jsonString(const String& value) {
  return String("\"") + escJson(value) + "\"";
}
static String readAppCode(uint8_t id) {
  File f = LittleFS.open(appPath(id), "r");
  if (!f) return "";
  String code = f.readString();
  f.close();
  return code;
}
static void scriptPrint(const String& value) {
  if (scriptFirstPrint) {
    M5.Display.fillScreen(TFT_BLACK);
    M5.Display.setTextSize(1);
    M5.Display.setTextColor(scriptTextColor, TFT_BLACK);
    M5.Display.setCursor(3, 3);
    scriptFirstPrint = false;
  }
  M5.Display.setTextColor(scriptTextColor, TFT_BLACK);
  M5.Display.println(value);
}
static String scriptArgument(String value) {
  value.trim();
  if (value.length() >= 2 && value[0] == '"' && value[value.length()-1] == '"')
    value = value.substring(1, value.length()-1);
  return value;
}
static void runScriptStep() {
  if (!scriptRunning || (int32_t)(millis() - scriptNextAt) < 0) return;
  if (scriptOffset >= scriptCode.length()) {
    scriptRunning = false;
    lastAction = String("App finished: ") + scriptName;
    return;
  }
  int end = scriptCode.indexOf('\n', scriptOffset);
  if (end < 0) end = scriptCode.length();
  String line = scriptCode.substring(scriptOffset, end);
  scriptOffset = (size_t)end + 1;
  line.trim();
  if (!line.length() || line.startsWith("#")) return;
  int split = line.indexOf(' ');
  String command = split < 0 ? line : line.substring(0, split);
  String arg = split < 0 ? "" : line.substring(split + 1);
  command.toUpperCase();
  arg.trim();
  if (command == "PRINT") {
    scriptPrint(scriptArgument(arg));
  } else if (command == "CLEAR") {
    M5.Display.fillScreen(TFT_BLACK);
    scriptFirstPrint = true;
  } else if (command == "WAIT") {
    int ms = constrain(arg.toInt(), 0, 60000);
    scriptNextAt = millis() + (uint32_t)ms;
  } else if (command == "COLOR") {
    String c = arg; c.toUpperCase();
    if (c == "CYAN") scriptTextColor = TFT_CYAN;
    else if (c == "YELLOW") scriptTextColor = TFT_YELLOW;
    else if (c == "GREEN") scriptTextColor = TFT_GREEN;
    else if (c == "RED") scriptTextColor = TFT_RED;
    else scriptTextColor = TFT_WHITE;
  } else if (command == "BRIGHTNESS") {
    if (fullApiAccess) M5.Display.setBrightness((uint8_t)constrain(arg.toInt(), 1, 255));
    else scriptPrint("Permission denied: device API is locked");
  } else if (command == "WIFI") {
    if (fullApiAccess) scriptPrint(WiFi.status() == WL_CONNECTED ? WiFi.SSID() : "Wi-Fi not connected");
    else scriptPrint("Permission denied: network API is locked");
  } else if (command == "NOTE") {
    if (fullApiAccess) {
      noteText = scriptArgument(arg);
      prefs.putString("note", noteText);
      scriptPrint("Note saved");
    } else scriptPrint("Permission denied: storage API is locked");
  } else if (command == "TIMER") {
    if (fullApiAccess) {
      int seconds = constrain(arg.toInt(), 0, 3600);
      timerActive = seconds > 0;
      timerDeadlineMs = millis() + (uint32_t)seconds * 1000;
      scriptPrint("Timer updated");
    } else scriptPrint("Permission denied: system API is locked");
  } else if (command == "HELP") {
    scriptPrint("PRINT CLEAR WAIT COLOR");
    scriptPrint("BRIGHTNESS WIFI NOTE TIMER");
  } else if (command == "STOP") {
    scriptRunning = false;
    lastAction = "App stopped";
  } else {
    scriptPrint(String("Unknown command: ") + command);
  }
  scriptNextAt = millis() + 2;
}

static void handleApps() {
  String out = "{\"items\":[";
  bool first = true;
  for (uint8_t i = 0; i < USER_APP_LIMIT; ++i) {
    if (!first) out += ",";
    first = false;
    bool saved = LittleFS.exists(appPath(i));
    String name = saved ? prefs.getString(appNameKey(i).c_str(), String("App ") + String(i + 1))
                        : String("New app ") + String(i + 1);
    out += "{\"id\":" + String(i) + ",\"name\":" + jsonString(name) +
           ",\"saved\":" + String(saved ? "true" : "false") + "}";
  }
  out += "],\"fullApiAccess\":" + String(fullApiAccess ? "true" : "false") + "}";
  server.send(200, "application/json; charset=utf-8", out);
}
static bool validAppId(int id) { return id >= 0 && id < USER_APP_LIMIT; }
static void handleAppCode() {
  int id = server.arg("id").toInt();
  if (!validAppId(id) || !LittleFS.exists(appPath((uint8_t)id))) {
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"app not found\"}");
    return;
  }
  String name = prefs.getString(appNameKey((uint8_t)id).c_str(), String("App ") + String(id + 1));
  String out = "{\"id\":" + String(id) + ",\"name\":" + jsonString(name) + ",\"code\":" + jsonString(readAppCode((uint8_t)id)) + "}";
  server.send(200, "application/json; charset=utf-8", out);
}
static void handleAppSave() {
  int id = server.arg("id").toInt();
  String name = server.arg("name"), code = server.arg("code");
  name.trim();
  if (!validAppId(id) || !name.length() || name.length() > 24 || code.length() > 4096) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"invalid app, name or source too large\"}");
    return;
  }
  File f = LittleFS.open(appPath((uint8_t)id), "w");
  if (!f) { server.send(500, "application/json", "{\"ok\":false,\"error\":\"storage unavailable\"}"); return; }
  size_t written = f.print(code);
  f.close();
  if (written != code.length()) { server.send(500, "application/json", "{\"ok\":false,\"error\":\"write failed\"}"); return; }
  prefs.putString(appNameKey((uint8_t)id).c_str(), name);
  lastAction = String("Saved app: ") + name;
  server.send(200, "application/json", "{\"ok\":true,\"id\":" + String(id) + "}");
}
static void handleAppRun() {
  int id = server.arg("id").toInt();
  if (!validAppId(id) || !LittleFS.exists(appPath((uint8_t)id))) {
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"app not found\"}");
    return;
  }
  scriptCode = readAppCode((uint8_t)id);
  scriptName = prefs.getString(appNameKey((uint8_t)id).c_str(), String("App ") + String(id + 1));
  scriptOffset = 0;
  scriptNextAt = millis();
  scriptFirstPrint = true;
  scriptTextColor = TFT_WHITE;
  scriptRunning = true;
  currentApp = APP_APPS;
  lastAction = String("Running app: ") + scriptName;
  server.send(200, "application/json", "{\"ok\":true}");
}
static void handleAppStop() {
  scriptRunning = false;
  lastAction = "App stopped from editor";
  server.send(200, "application/json", "{\"ok\":true}");
}
static void handleAppDelete() {
  int id = server.arg("id").toInt();
  if (!validAppId(id) || !LittleFS.exists(appPath((uint8_t)id))) {
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"app not found\"}");
    return;
  }
  LittleFS.remove(appPath((uint8_t)id));
  prefs.remove(appNameKey((uint8_t)id).c_str());
  server.send(200, "application/json", "{\"ok\":true}");
}
static void handlePermissions() {
  fullApiAccess = server.arg("enabled") == "1";
  prefs.putBool("fullapi", fullApiAccess);
  lastAction = fullApiAccess ? "Full device API access enabled" : "Device APIs locked";
  server.send(200, "application/json", "{\"ok\":true}");
}
static void handleScreenFrame() {
  const int w = M5.Display.width(), h = M5.Display.height();
  const size_t bytes = (size_t)w * (size_t)h * sizeof(uint16_t);
  uint16_t* frame = (uint16_t*)heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (!frame) frame = (uint16_t*)malloc(bytes);
  if (!frame) { server.send(503, "text/plain", "frame memory unavailable"); return; }
  M5.Display.readRect(0, 0, w, h, frame);
  WiFiClient client = server.client();
  server.setContentLength(bytes);
  server.send(200, "application/octet-stream", "");
  const uint8_t* data = (const uint8_t*)frame;
  size_t offset = 0;
  while (offset < bytes && client.connected()) {
    size_t chunk = bytes - offset;
    if (chunk > 1024) chunk = 1024;
    size_t sent = client.write(data + offset, chunk);
    if (!sent) break;
    offset += sent;
  }
  free(frame);
}
static void handlePortalFallback() {
  server.sendHeader("Location", "/", true);
  server.send(302, "text/plain", "");
}


static String escJson(const String& in) {
  String out;
  for (size_t i = 0; i < in.length(); ++i) {
    char c = in[i];
    if (c == '"' || c == '\\') { out += '\\'; out += c; }
    else if (c == '\n') out += "\\n";
    else if (c != '\r' && (uint8_t)c >= 0x20) out += c;
  }
  return out;
}

static String securityName(wifi_auth_mode_t mode) {
  switch (mode) {
    case WIFI_AUTH_OPEN: return "Open";
    case WIFI_AUTH_WEP: return "WEP";
    case WIFI_AUTH_WPA_PSK: return "WPA";
    case WIFI_AUTH_WPA2_PSK: return "WPA2";
    case WIFI_AUTH_WPA_WPA2_PSK: return "WPA/WPA2";
    case WIFI_AUTH_WPA2_ENTERPRISE: return "WPA2-Enterprise";
    case WIFI_AUTH_WPA3_PSK: return "WPA3";
    case WIFI_AUTH_WPA2_WPA3_PSK: return "WPA2/WPA3";
    default: return "Protected";
  }
}

static String stateJson() {
  String s = "{";
  s += "\"name\":\"CHEATLAB Mac OS\",";
  s += "\"version\":\"" + String(VERSION) + "\",";
  s += "\"app\":\"" + String(APP_NAMES[currentApp]) + "\",";
  s += "\"appIndex\":" + String(currentApp) + ",";
  s += "\"uptime\":" + String(millis() / 1000) + ",";
  s += "\"heap\":" + String(ESP.getFreeHeap()) + ",";
  s += "\"ap\":\"" + String(AP_SSID) + "\",";
  s += "\"apClients\":" + String(WiFi.softAPgetStationNum()) + ",";
  s += "\"staConnected\":" + String(WiFi.status() == WL_CONNECTED ? "true" : "false") + ",";
  s += "\"staSsid\":\"" + escJson(WiFi.status() == WL_CONNECTED ? WiFi.SSID() : String("")) + "\",";
  s += "\"staIp\":\"" + WiFi.localIP().toString() + "\",";
  s += "\"rssi\":" + String(WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0) + ",";
  s += "\"networks\":" + String(max(0, networkCount)) + ",";
  s += "\"timerActive\":" + String(timerActive ? "true" : "false") + ",";
  s += "\"timerSeconds\":" + String(timerActive && (int32_t)(timerDeadlineMs - millis()) > 0 ? (timerDeadlineMs - millis()) / 1000 : 0) + ",";
  s += "\"note\":\"" + escJson(noteText) + "\",";
  s += "\"lastAction\":\"" + escJson(lastAction) + "\"}";
  return s;
}

static void scanWifi() {
  lastAction = "Scanning visible Wi-Fi networks";
  WiFi.scanDelete();
  networkCount = WiFi.scanNetworks(false, true, true, 300);
  lastScan = millis();
  lastAction = networkCount >= 0 ? "Wi-Fi scan complete" : "Wi-Fi scan failed";
  Serial.printf("[MACOS] scan=%d\n", networkCount);
}

static void drawWallpaper() {
  const int w = M5.Display.width(), h = M5.Display.height();
  M5.Display.fillScreen(M5.Display.color565(13, 30, 55));
  for (int y = 18; y < h; ++y) {
    uint8_t r = 18 + (uint8_t)(y * 0.20f);
    uint8_t g = 45 + (uint8_t)(y * 0.35f);
    uint8_t b = 88 + (uint8_t)(y * 0.45f);
    M5.Display.drawFastHLine(0, y, w, M5.Display.color565(r, g, b));
  }
  M5.Display.fillEllipse(w - 26, 72, 76, 48, M5.Display.color565(40, 116, 154));
  M5.Display.fillEllipse(w - 28, 79, 58, 34, M5.Display.color565(32, 83, 132));
  M5.Display.fillEllipse(45, 114, 73, 33, M5.Display.color565(54, 118, 144));
  M5.Display.fillEllipse(45, 119, 60, 25, M5.Display.color565(28, 73, 111));
}

static void drawTopBar() {
  const int w = M5.Display.width();
  const uint16_t bar = M5.Display.color565(25, 30, 40);
  M5.Display.fillRect(0, 0, w, 18, bar);
  M5.Display.setTextSize(1);
  M5.Display.setTextColor(TFT_WHITE, bar);
  M5.Display.setCursor(5, 5);
  M5.Display.print("CHEATLAB  Mac OS");
  M5.Display.setCursor(w - 85, 5);
  M5.Display.printf("%s  %um", WiFi.status() == WL_CONNECTED ? "WiFi" : "OFF", (unsigned)(millis() / 60000));
}

static void drawDock() {
  const int w = M5.Display.width();
  const int dockW = w - 8, dockH = 29;
  const int x = 4, y = M5.Display.height() - dockH - 4;
  M5.Display.fillRoundRect(x, y, dockW, dockH, 8, M5.Display.color565(45, 58, 77));
  M5.Display.drawRoundRect(x, y, dockW, dockH, 8, M5.Display.color565(165, 190, 218));
  for (uint8_t i = 0; i < APP_COUNT; ++i) {
    const int ix = x + 4 + i * 28;
    const bool active = i == currentApp;
    const uint16_t bg = active ? M5.Display.color565(230, 238, 248) : M5.Display.color565(88, 125, 162);
    M5.Display.fillRoundRect(ix, y + 4, 25, 20, 5, bg);
    M5.Display.setTextColor(active ? TFT_BLACK : TFT_WHITE, bg);
    M5.Display.setTextSize(1);
    M5.Display.setCursor(ix + 9, y + 10);
    M5.Display.print(APP_ICONS[i]);
    if (active) M5.Display.fillCircle(ix + 12, y - 2, 1, TFT_WHITE);
  }
}

static void drawWindow() {
  const int w = M5.Display.width();
  const int x = 8, y = 25, ww = w - 16, wh = 77;
  const uint16_t panel = M5.Display.color565(232, 238, 246);
  const uint16_t text = M5.Display.color565(32, 42, 56);
  M5.Display.fillRoundRect(x, y, ww, wh, 6, panel);
  M5.Display.drawRoundRect(x, y, ww, wh, 6, M5.Display.color565(255,255,255));
  M5.Display.fillCircle(x + 9, y + 7, 3, M5.Display.color565(255,95,86));
  M5.Display.fillCircle(x + 19, y + 7, 3, M5.Display.color565(255,189,46));
  M5.Display.fillCircle(x + 30, y + 7, 3, M5.Display.color565(39,201,63));
  M5.Display.setTextColor(text, panel);
  M5.Display.setTextSize(1);
  M5.Display.setCursor(x + 43, y + 4);
  M5.Display.print(APP_NAMES[currentApp]);
  M5.Display.setCursor(x + 8, y + 20);
  switch (currentApp) {
    case APP_FINDER:
      M5.Display.print("Macintosh HD");
      M5.Display.setCursor(x + 8, y + 37); M5.Display.print("Documents   Downloads   System");
      M5.Display.setCursor(x + 8, y + 54); M5.Display.print("Control from your phone.");
      break;
    case APP_NOTES:
      M5.Display.print("Notes from your phone:");
      M5.Display.setCursor(x + 8, y + 39); M5.Display.print(noteText.substring(0, 27));
      break;
    case APP_WIFI:
      M5.Display.printf("Visible networks: %d", max(0, networkCount));
      M5.Display.setCursor(x + 8, y + 38);
      M5.Display.print(WiFi.status() == WL_CONNECTED ? WiFi.SSID() : "Not connected");
      M5.Display.setCursor(x + 8, y + 55); M5.Display.print("A: scan   Phone: network list");
      break;
    case APP_CLOCK:
      M5.Display.printf("Uptime %lu sec", (unsigned long)(millis() / 1000));
      M5.Display.setCursor(x + 8, y + 38);
      if (timerActive && (int32_t)(timerDeadlineMs - millis()) > 0)
        M5.Display.printf("Timer: %lu sec", (unsigned long)((timerDeadlineMs - millis()) / 1000));
      else M5.Display.print("Timer is idle");
      break;
    case APP_SETTINGS:
      M5.Display.print("Display: 240 x 135");
      M5.Display.setCursor(x + 8, y + 38); M5.Display.printf("Wi-Fi clients: %u", WiFi.softAPgetStationNum());
      M5.Display.setCursor(x + 8, y + 55); M5.Display.print("Control from phone browser");
      break;
    case APP_ABOUT:
      M5.Display.print("CHEATLAB Mac OS 2.0.0");
      M5.Display.setCursor(x + 8, y + 38); M5.Display.print("ESP32-S3 / M5StickS3");
      M5.Display.setCursor(x + 8, y + 55); M5.Display.printf("Free heap: %u KB", ESP.getFreeHeap()/1024);
      break;
    case APP_APPS:
      M5.Display.print("AppLab / StickScript");
      M5.Display.setCursor(x + 8, y + 38); M5.Display.print(scriptRunning ? scriptName : "Ready for app");
      M5.Display.setCursor(x + 8, y + 55); M5.Display.print(fullApiAccess ? "System API: enabled" : "System API: locked");
      break;
    case APP_MIRROR:
      M5.Display.print("Screen Mirror");
      M5.Display.setCursor(x + 8, y + 38); M5.Display.print("Live view in browser");
      M5.Display.setCursor(x + 8, y + 55); M5.Display.print("Open the device panel");
      break;
  }
}

static void drawScreen() {
  drawWallpaper();
  drawTopBar();
  drawWindow();
  drawDock();
}

static void handleState() {
  server.send(200, "application/json; charset=utf-8", stateJson());
}

static void handleApp() {
  int index = server.arg("app").toInt();
  if (index < 0 || index >= APP_COUNT) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"bad app\"}");
    return;
  }
  currentApp = (uint8_t)index;
  lastAction = String("Opened ") + APP_NAMES[currentApp];
  drawScreen();
  server.send(200, "application/json", "{\"ok\":true}");
}

static void handleNote() {
  noteText = server.arg("note");
  if (noteText.length() > 160) noteText.remove(160);
  prefs.putString("note", noteText);
  currentApp = APP_NOTES;
  drawScreen();
  lastAction = "Note updated from phone";
  server.send(200, "application/json", "{\"ok\":true}");
}

static void handleTimer() {
  int seconds = constrain(server.arg("seconds").toInt(), 0, 3600);
  timerActive = seconds > 0;
  timerDeadlineMs = millis() + (uint32_t)seconds * 1000;
  currentApp = APP_CLOCK;
  drawScreen();
  lastAction = seconds ? "Timer started" : "Timer stopped";
  server.send(200, "application/json", "{\"ok\":true}");
}

static void handleScan() {
  scanWifi();
  String out = "{\"count\":" + String(max(0, networkCount)) + ",\"items\":[";
  for (int i = 0; i < networkCount; ++i) {
    if (i) out += ",";
    out += "{\"ssid\":\"" + escJson(WiFi.SSID(i)) + "\",";
    out += "\"rssi\":" + String(WiFi.RSSI(i)) + ",";
    out += "\"channel\":" + String(WiFi.channel(i)) + ",";
    out += "\"security\":\"" + securityName(WiFi.encryptionType(i)) + "\"}";
  }
  out += "]}";
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleWifiConnect() {
  String ssid = server.arg("ssid"), pass = server.arg("password");
  ssid.trim();
  if (!ssid.length() || ssid.length() > 32 || pass.length() > 63 ||
      (pass.length() && pass.length() < 8)) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"Check network credentials\"}");
    return;
  }
  prefs.putString("ssid", ssid);
  prefs.putString("pass", pass);
  WiFi.begin(ssid.c_str(), pass.c_str());
  lastAction = "Connecting to Wi-Fi";
  server.send(202, "application/json", "{\"ok\":true}");
}

static void handleWifiDisconnect() {
  WiFi.disconnect(false, false);
  prefs.remove("ssid");
  prefs.remove("pass");
  lastAction = "Disconnected from Wi-Fi";
  server.send(200, "application/json", "{\"ok\":true}");
}

static const char PAGE[] PROGMEM = R"HTML(
<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#101820"><title>CHEATLAB Mac OS</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#090e16;color:#eef3f8;font:15px system-ui;padding:14px;background-image:radial-gradient(ellipse at 75% 8%,#244b61 0,transparent 42%),linear-gradient(145deg,#080d14,#142638);min-height:100vh}
main{max-width:980px;margin:auto}h1{font-size:25px;margin:6px 0}h2{font-size:18px;margin:2px 0 12px}.muted{color:#a7bacb}.card{border:1px solid #7691a655;background:#b9cddd18;backdrop-filter:blur(16px);padding:15px;margin:12px 0;border-radius:12px;box-shadow:0 10px 28px #0004}
button,input,textarea,select{font:inherit;padding:11px;background:#102338;color:#eef6ff;border:1px solid #7898b577;border-radius:8px;width:100%;margin:5px 0}button{cursor:pointer;background:linear-gradient(#587f9f,#2c506d);font-weight:650}button:active{filter:brightness(1.2)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px}.grid button{min-height:54px}.row{display:grid;grid-template-columns:1fr 1fr;gap:8px}.pill{display:inline-block;padding:4px 8px;border:1px solid #ffffff44;border-radius:20px;color:#c6e8ff;font-size:12px}
textarea{min-height:180px;resize:vertical;font:13px ui-monospace,monospace;line-height:1.55}.codehelp{font:12px ui-monospace,monospace;white-space:pre-wrap;background:#071321;padding:10px;border-radius:8px;color:#c9e8ff}
#screen{width:100%;max-width:720px;aspect-ratio:16/9;object-fit:contain;background:#02060a;border:1px solid #9bb9d677;border-radius:8px;image-rendering:pixelated}
small{color:#b4cadb}.tab{margin-right:5px}.status{min-height:24px;color:#9fd7ff}.check{display:flex;align-items:center;gap:10px}.check input{width:auto}.net{border-top:1px solid #ffffff24;padding:8px 0}
</style></head><body><main>
<h1>CHEATLAB Mac OS <span class="pill" id="version">M5StickS3</span></h1>
<p class="muted">Локальная панель устройства · ПК и телефон · портал открывается автоматически при подключении к сети стика</p>
<section class="card"><div class="row"><b id="device">Подключение…</b><span class="pill" id="online">ONLINE</span></div><div id="state" class="muted">Получение состояния устройства…</div></section>
<section class="card"><h2>Рабочий стол</h2><div class="grid" id="apps"></div></section>
<section class="card"><h2>Screen Mirror · трансляция дисплея</h2><canvas id="screen" width="240" height="135"></canvas><div class="row"><button onclick="startMirror()">Включить трансляцию</button><button onclick="stopMirror()">Остановить</button></div><small>Показывает фактическое изображение LCD M5StickS3 в браузере.</small></section>
<section class="card"><h2>AppLab · редактор приложений</h2><p class="muted">Пиши программу на StickScript на ПК или телефоне, сохраняй её в память стика и запускай без перепрошивки.</p>
<div class="row"><select id="appSelect" aria-label="Приложение"><option value="0">App 1</option></select><input id="appName" maxlength="24" value="My App" placeholder="Название приложения"></div>
<textarea id="code" spellcheck="false"># StickScript v1
CLEAR
COLOR CYAN
PRINT "Hello from M5StickS3!"
WAIT 1000
COLOR WHITE
PRINT "App is running"
</textarea>
<div class="row"><input id="importFile" type="file" accept=".ss,.txt,text/plain" aria-label="Открыть файл StickScript"><button onclick="exportApp()">Скачать .ss</button></div>
<div class="row"><button onclick="saveApp()">Сохранить</button><button onclick="runApp()">Запустить</button></div><div class="row"><button onclick="stopApp()">Остановить приложение</button><button onclick="deleteApp()">Удалить приложение</button></div>
<div class="codehelp">Команды StickScript:
PRINT "текст"       вывести текст
CLEAR              очистить экран
WAIT 1000          пауза в миллисекундах
COLOR CYAN         цвет: WHITE/CYAN/YELLOW/GREEN/RED
BRIGHTNESS 180     яркость (нужен доступ к API)
WIFI               имя подключённой сети (API)
NOTE "текст"       сохранить заметку (API)
TIMER 30           запустить таймер (API)
HELP               список команд
STOP               остановить приложение</div>
<div class="check"><input type="checkbox" id="fullApi"><label for="fullApi">Разрешить полный системный API приложений</label></div>
<small>Открывает приложениям доступ к доступным API дисплея, Wi‑Fi, таймера и памяти заметок. Это не Linux-root и не разрешение на произвольную прошивку микроконтроллера.</small>
<div id="appStatus" class="status"></div></section>
<section class="card"><h2>Заметки</h2><textarea id="note" maxlength="160" placeholder="Текст заметки"></textarea><button onclick="saveNote()">Сохранить на устройстве</button></section>
<section class="card"><h2>Wi-Fi</h2><div class="row"><input id="ssid" placeholder="Имя сети"><input id="password" type="password" placeholder="Пароль сети"></div><div class="row"><button onclick="connectWifi()">Подключиться</button><button onclick="disconnectWifi()">Отключиться</button></div><button onclick="scan()">Сканировать сети</button><div id="nets"></div><div id="msg" class="status"></div></section>
<section class="card"><h2>Таймер</h2><div class="row"><input id="seconds" type="number" min="1" max="3600" value="60"><button onclick="timer()">Запустить</button></div><button onclick="stopTimer()">Остановить</button></section>
</main><script>
const $=id=>document.getElementById(id);
const appNames=['Finder','Notes','Wi-Fi','Clock','Settings','About','AppLab','Mirror'];
const appIcons=['📁','📝','📶','⏱','⚙','ⓘ','⌘','▣'];
$('apps').replaceChildren(...appNames.map((name,i)=>{const b=document.createElement('button');b.textContent=appIcons[i]+' '+name;b.onclick=()=>post('/api/app',{app:i}).then(refresh).catch(showError);return b;}));
async function post(path,data){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(data)});if(!r.ok)throw new Error('HTTP '+r.status);return r.json();}
function showError(e){$('msg').textContent='Ошибка: '+e.message;}
async function refresh(){try{const d=await(await fetch('/api/state',{cache:'no-store'})).json();$('device').textContent=d.name+' '+d.version;$('version').textContent='v'+d.version;$('online').textContent=d.staConnected?'WIFI CONNECTED':'LOCAL DEVICE';$('state').textContent='Открыто: '+d.app+' · Uptime: '+d.uptime+' сек. · Свободно RAM: '+d.heap+' байт · Клиентов: '+d.apClients+' · Сети: '+d.networks+' · Wi-Fi: '+d.staSsid+' · '+d.lastAction;if(document.activeElement!==$('note'))$('note').value=d.note;}catch(e){$('online').textContent='OFFLINE';$('state').textContent='Нет связи со стиком.';}}
async function saveNote(){try{await post('/api/note',{note:$('note').value});$('msg').textContent='Заметка сохранена.';refresh();}catch(e){showError(e);}}
async function timer(){try{await post('/api/timer',{seconds:$('seconds').value});$('msg').textContent='Таймер запущен.';refresh();}catch(e){showError(e);}}
async function stopTimer(){try{await post('/api/timer',{seconds:0});refresh();}catch(e){showError(e);}}
async function scan(){ $('nets').textContent='Сканирование…';try{const d=await(await fetch('/api/scan')).json();$('nets').replaceChildren(...d.items.map(n=>{const el=document.createElement('div');el.className='net';el.textContent=(n.ssid||'(скрытая сеть)')+' · '+n.rssi+' dBm · CH '+n.channel+' · '+n.security;return el;}));if(!d.items.length)$('nets').textContent='Сети не найдены.';refresh();}catch(e){$('nets').textContent='Ошибка сканирования.';}}
async function connectWifi(){try{await post('/api/wifi/connect',{ssid:$('ssid').value,password:$('password').value});$('msg').textContent='Подключение начато.';refresh();}catch(e){showError(e);}}
async function disconnectWifi(){try{await post('/api/wifi/disconnect',{});$('msg').textContent='Wi-Fi отключён.';refresh();}catch(e){showError(e);}}
async function loadApps(){try{const d=await(await fetch('/api/apps')).json();const items=d.items||[];const options=[...items.map(a=>{const o=document.createElement('option');o.value=a.id;o.textContent=a.name;return o;})];$('appSelect').replaceChildren(...options);if(!items.length){const o=document.createElement('option');o.value='0';o.textContent='Новое приложение';$('appSelect').append(o);} $('fullApi').checked=!!d.fullApiAccess;}catch(e){$('appStatus').textContent='Не удалось загрузить список приложений.';}}
async function loadApp(){const id=$('appSelect').value;try{const r=await fetch('/api/apps/code?id='+encodeURIComponent(id));if(!r.ok){$('appName').value='My App';return;}const d=await r.json();$('appName').value=d.name;$('code').value=d.code;}catch(e){$('appStatus').textContent=e.message;}}
async function saveApp(){try{const d=await post('/api/apps/save',{id:$('appSelect').value,name:$('appName').value,code:$('code').value});$('appStatus').textContent='Приложение сохранено во Flash-память стика.';await loadApps();$('appSelect').value=d.id??$('appSelect').value;}catch(e){$('appStatus').textContent='Ошибка сохранения: '+e.message;}}
function exportApp(){const blob=new Blob([$('code').value],{type:'text/plain;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=($('appName').value||'app').replace(/[^a-z0-9_-]/gi,'_')+'.ss';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('importFile').addEventListener('change',async()=>{const f=$('importFile').files[0];if(!f)return;$('code').value=await f.text();$('appName').value=f.name.replace(/\.(ss|txt)$/i,'').slice(0,24);$('appStatus').textContent='Файл загружен в редактор. Нажми «Сохранить» для записи на стик.';});
async function runApp(){try{await post('/api/apps/run',{id:$('appSelect').value});$('appStatus').textContent='Приложение запущено на стике.';refresh();}catch(e){$('appStatus').textContent='Ошибка запуска: '+e.message;}}
async function stopApp(){try{await post('/api/apps/stop',{});$('appStatus').textContent='Приложение остановлено.';}catch(e){$('appStatus').textContent=e.message;}}
async function deleteApp(){if(!confirm('Удалить приложение со стика?'))return;try{await post('/api/apps/delete',{id:$('appSelect').value});$('appStatus').textContent='Приложение удалено.';await loadApps();}catch(e){$('appStatus').textContent=e.message;}}
$('appSelect').addEventListener('change',loadApp);
$('fullApi').addEventListener('change',async()=>{try{await post('/api/permissions',{enabled:$('fullApi').checked?'1':'0'});$('appStatus').textContent=$('fullApi').checked?'Системный API разрешён.':'Системный API заблокирован.';}catch(e){$('appStatus').textContent=e.message;}});
let mirrorTimer=null;
async function mirrorFrame(){try{const r=await fetch('/api/screen/frame',{cache:'no-store'});if(!r.ok)throw new Error('frame '+r.status);const b=await r.arrayBuffer();const pix=new Uint16Array(b);const canvas=$('screen'),ctx=canvas.getContext('2d');const image=ctx.createImageData(240,135);for(let i=0;i<pix.length&&i<240*135;i++){const p=pix[i];const k=i*4;image.data[k]=((p>>11)&31)*255/31;image.data[k+1]=((p>>5)&63)*255/63;image.data[k+2]=(p&31)*255/31;image.data[k+3]=255;}ctx.putImageData(image,0,0);}catch(e){$('appStatus').textContent='Зеркалирование: '+e.message;}}
function startMirror(){if(mirrorTimer)return;mirrorFrame();mirrorTimer=setInterval(mirrorFrame,250);}
function stopMirror(){if(mirrorTimer){clearInterval(mirrorTimer);mirrorTimer=null;}}
refresh();loadApps().then(loadApp);setInterval(refresh,3000);
</script></body></html>
)HTML";

void setup() {
  Serial.begin(115200);
  auto cfg = M5.config();
  cfg.fallback_board = m5::board_t::board_M5StickS3;
  cfg.internal_mic = false;
  cfg.internal_spk = false;
  cfg.internal_imu = false;
  cfg.internal_rtc = false;
  M5.begin(cfg);
  M5.Display.setRotation(1);
  M5.Display.setBrightness(220);
  prefs.begin("macos", false);
  fullApiAccess = prefs.getBool("fullapi", false);
  noteText = prefs.getString("note", noteText);
  if (!LittleFS.begin(true)) Serial.println("[MACOS] LittleFS mount failed");
  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleep(false);
  IPAddress apIP(192, 168, 4, 1), apMask(255, 255, 255, 0);
  WiFi.softAPConfig(apIP, apIP, apMask);
  WiFi.softAP(AP_SSID, AP_PASS, 6, false, 4);
  portalDns.start(53, "*", apIP);
  Serial.println("[MACOS] Captive portal DNS started");
  String saved = prefs.getString("ssid", "");
  String pass = prefs.getString("pass", "");
  if (saved.length()) WiFi.begin(saved.c_str(), pass.c_str());

  server.on("/", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/api/state", HTTP_GET, handleState);
  server.on("/api/app", HTTP_POST, handleApp);
  server.on("/api/note", HTTP_POST, handleNote);
  server.on("/api/timer", HTTP_POST, handleTimer);
  server.on("/api/scan", HTTP_GET, handleScan);
  server.on("/api/wifi/connect", HTTP_POST, handleWifiConnect);
  server.on("/api/wifi/disconnect", HTTP_POST, handleWifiDisconnect);
  server.on("/api/apps", HTTP_GET, handleApps);
  server.on("/api/apps/code", HTTP_GET, handleAppCode);
  server.on("/api/apps/save", HTTP_POST, handleAppSave);
  server.on("/api/apps/run", HTTP_POST, handleAppRun);
  server.on("/api/apps/stop", HTTP_POST, handleAppStop);
  server.on("/api/apps/delete", HTTP_POST, handleAppDelete);
  server.on("/api/permissions", HTTP_POST, handlePermissions);
  server.on("/api/screen/frame", HTTP_GET, handleScreenFrame);
  server.on("/generate_204", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/gen_204", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/hotspot-detect.html", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/library/test/success.html", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/connecttest.txt", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/ncsi.txt", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.onNotFound(handlePortalFallback);
  server.begin();
  drawScreen();
  Serial.printf("[MACOS] Mac OS %s ready at http://192.168.4.1\n", VERSION);
}

void loop() {
  M5.update();
  portalDns.processNextRequest();
  server.handleClient();
  runScriptStep();
  if (M5.BtnA.wasPressed()) {
    currentApp = (currentApp + 1) % APP_COUNT;
    drawScreen();
  }
  if (M5.BtnB.wasPressed()) {
    if (currentApp == APP_WIFI) scanWifi();
    else if (currentApp == APP_NOTES) { noteText = "Hello from M5StickS3"; prefs.putString("note", noteText); }
    else if (currentApp == APP_CLOCK) timerActive = false;
    else if (currentApp == APP_APPS) scriptRunning = false;
    lastAction = String("Selected ") + APP_NAMES[currentApp];
    drawScreen();
  }
  if (timerActive && (int32_t)(millis() - timerDeadlineMs) >= 0) {
    timerActive = false;
    lastAction = "Timer finished";
  }
  if (millis() - lastDraw > 1000) {
    lastDraw = millis();
    if (currentApp == APP_CLOCK || currentApp == APP_WIFI) drawScreen();
  }
  delay(5);
}
