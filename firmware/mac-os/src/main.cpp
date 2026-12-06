#include <M5Unified.h>
#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <esp_system.h>

static const char* AP_SSID = "MACOS-STICK";
static const char* AP_PASS = "s3study88";
static const char* VERSION = "1.0.0";
WebServer server(80);
Preferences prefs;

enum AppPage : uint8_t { APP_FINDER, APP_NOTES, APP_WIFI, APP_CLOCK, APP_SETTINGS, APP_ABOUT };
static const char* APP_NAMES[] = {"Finder", "Notes", "Wi-Fi", "Clock", "Settings", "About"};
static const char* APP_ICONS[] = {"F", "N", "W", "C", "S", "i"};
static constexpr uint8_t APP_COUNT = 6;
uint8_t currentApp = APP_FINDER;
String noteText = "Welcome to Mac OS for M5StickS3.";
String lastAction = "System ready";
int networkCount = -1;
uint32_t lastScan = 0;
uint32_t timerDeadlineMs = 0;
bool timerActive = false;
uint32_t lastDraw = 0;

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
  const int dockW = 204, dockH = 29;
  const int x = (w - dockW) / 2, y = M5.Display.height() - dockH - 4;
  M5.Display.fillRoundRect(x, y, dockW, dockH, 8, M5.Display.color565(45, 58, 77));
  M5.Display.drawRoundRect(x, y, dockW, dockH, 8, M5.Display.color565(165, 190, 218));
  for (uint8_t i = 0; i < APP_COUNT; ++i) {
    const int ix = x + 7 + i * 32;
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
      M5.Display.print("CHEATLAB Mac OS 1.0.0");
      M5.Display.setCursor(x + 8, y + 38); M5.Display.print("ESP32-S3 / M5StickS3");
      M5.Display.setCursor(x + 8, y + 55); M5.Display.printf("Free heap: %u KB", ESP.getFreeHeap()/1024);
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
<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mac OS · M5StickS3</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0b1524;color:#edf4ff;font:15px system-ui;padding:16px;background-image:radial-gradient(ellipse at 75% 15%,#285d82 0,transparent 45%),linear-gradient(140deg,#08101e,#193b60)}
main{max-width:760px;margin:auto}h1{font-size:25px;margin:6px 0}p,.muted{color:#aabbd0}.card{border:1px solid #7e9fbd66;background:#cbd9e52a;backdrop-filter:blur(16px);padding:15px;margin:12px 0;border-radius:15px;box-shadow:0 10px 30px #0003}
button,input,textarea{font:inherit;padding:12px;background:#10263d;color:#eef6ff;border:1px solid #7898b577;border-radius:10px;width:100%;margin:5px 0}
button{cursor:pointer;background:linear-gradient(#729bbd,#365f84);font-weight:600}button:active{filter:brightness(1.2)}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.grid button{min-height:58px}.row{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.net{display:flex;justify-content:space-between;gap:10px;border-top:1px solid #ffffff24;padding:10px 0}.pill{display:inline-block;padding:4px 8px;border:1px solid #ffffff44;border-radius:20px;color:#c6e8ff;font-size:12px}
textarea{min-height:90px;resize:vertical}small{color:#c3d6e8}
</style></head><body><main>
<h1>Mac OS · CHEATLAB</h1><p>Пульт управления M5StickS3. Подключись к Wi-Fi <b>MACOS-STICK</b> и открой <b>http://192.168.4.1</b></p>
<section class="card"><div class="row"><b id="name">Mac OS 1.0.0</b><span class="pill" id="link">DEVICE ONLINE</span></div><div id="status" class="muted">Загрузка состояния…</div></section>
<section class="card"><h2>Приложения</h2><div class="grid" id="apps"></div></section>
<section class="card"><h2>Заметки</h2><textarea id="note" maxlength="160" placeholder="Напиши текст, который появится на дисплее стика"></textarea><button onclick="saveNote()">Отправить на стик</button></section>
<section class="card"><h2>Таймер</h2><div class="row"><input id="seconds" type="number" min="1" max="3600" value="60" aria-label="Секунды"><button onclick="timer()">Запустить</button></div><button onclick="stopTimer()">Остановить таймер</button></section>
<section class="card"><h2>Wi-Fi обзор</h2><p class="muted">Показывает видимые сети и их параметры. Сканирование пассивное.</p><button onclick="scan()">Сканировать сети</button><div id="nets"></div></section>
<section class="card"><h2>Своя Wi-Fi сеть</h2><input id="ssid" placeholder="Имя своей сети"><input id="password" type="password" placeholder="Пароль"><div class="row"><button onclick="connectWifi()">Подключиться</button><button onclick="disconnectWifi()">Отключиться</button></div><div id="msg" class="muted"></div></section>
</main><script>
const $=id=>document.getElementById(id);
const appNames=['Finder','Notes','Wi-Fi','Clock','Settings','About'];
const appIcons=['📁','📝','📶','⏱','⚙','ⓘ'];
$('apps').replaceChildren(...appNames.map((name,i)=>{const b=document.createElement('button');b.textContent=appIcons[i]+' '+name;b.onclick=()=>post('/api/app',{app:i});return b;}));
async function post(path,data){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(data)});if(!r.ok)throw new Error('HTTP '+r.status);return r.json();}
async function refresh(){try{const d=await(await fetch('/api/state',{cache:'no-store'})).json();$('name').textContent=d.name+' '+d.version;$('link').textContent=d.staConnected?'WIFI CONNECTED':'LOCAL DEVICE';$('status').textContent='Приложение: '+d.app+' · Uptime: '+d.uptime+' сек. · Свободная память: '+d.heap+' байт · Клиентов панели: '+d.apClients+' · Сети: '+d.networks+' · Wi-Fi: '+d.staSsid+' · '+d.lastAction;if(document.activeElement!==$('note'))$('note').value=d.note;}catch(e){$('link').textContent='OFFLINE';$('status').textContent='Нет связи со стиком.';}}
async function saveNote(){try{await post('/api/note',{note:$('note').value});$('msg').textContent='Заметка отправлена на экран.';refresh();}catch(e){$('msg').textContent='Ошибка: '+e.message;}}
async function timer(){try{await post('/api/timer',{seconds:$('seconds').value});$('msg').textContent='Таймер запущен.';refresh();}catch(e){$('msg').textContent=e.message;}}
async function stopTimer(){try{await post('/api/timer',{seconds:0});refresh();}catch(e){$('msg').textContent=e.message;}}
async function scan(){ $('nets').textContent='Сканирование…';try{const d=await(await fetch('/api/scan')).json();$('nets').replaceChildren(...d.items.map(n=>{const el=document.createElement('div');el.className='net';const a=document.createElement('span');a.textContent=n.ssid||'(скрытая сеть)';const b=document.createElement('small');b.textContent=n.rssi+' dBm · CH '+n.channel+' · '+n.security;el.append(a,b);return el;}));if(!d.items.length)$('nets').textContent='Сети не найдены.';refresh();}catch(e){$('nets').textContent='Ошибка сканирования.';}}
async function connectWifi(){try{await post('/api/wifi/connect',{ssid:$('ssid').value,password:$('password').value});$('msg').textContent='Подключение запущено.';refresh();}catch(e){$('msg').textContent='Ошибка: '+e.message;}}
async function disconnectWifi(){try{await post('/api/wifi/disconnect',{});$('msg').textContent='Wi-Fi отключён.';refresh();}catch(e){$('msg').textContent=e.message;}}
refresh();setInterval(refresh,3000);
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
  noteText = prefs.getString("note", noteText);
  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleep(false);
  WiFi.softAP(AP_SSID, AP_PASS);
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
  server.onNotFound([](){ server.send(404, "text/plain", "Not found"); });
  server.begin();
  drawScreen();
  Serial.printf("[MACOS] Mac OS %s ready at http://192.168.4.1\n", VERSION);
}

void loop() {
  M5.update();
  server.handleClient();
  if (M5.BtnA.wasPressed()) {
    currentApp = (currentApp + 1) % APP_COUNT;
    drawScreen();
  }
  if (M5.BtnB.wasPressed()) {
    if (currentApp == APP_WIFI) scanWifi();
    else if (currentApp == APP_NOTES) { noteText = "Hello from M5StickS3"; prefs.putString("note", noteText); }
    else if (currentApp == APP_CLOCK) timerActive = false;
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
