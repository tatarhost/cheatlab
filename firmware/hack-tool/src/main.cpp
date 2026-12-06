#include <M5Unified.h>
#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <esp_system.h>

static const char* AP_SSID = "CHEATLAB-HACKTOOL";
static const char* AP_PASS = "s3study88";
static const char* VERSION = "1.0.0";
WebServer server(80);
Preferences prefs;
uint32_t lastDraw = 0;
uint32_t lastScan = 0;
int networkCount = -1;
int page = 0;
bool scanRunning = false;
String lastAction = "Ready";

static String jsonEscape(const String& in) {
  String out;
  out.reserve(in.length() + 8);
  for (size_t i = 0; i < in.length(); ++i) {
    char c = in[i];
    if (c == '"' || c == '\\') { out += '\\'; out += c; }
    else if ((uint8_t)c >= 0x20) out += c;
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

static void doScan() {
  if (scanRunning) return;
  scanRunning = true;
  lastAction = "Scanning nearby Wi-Fi";
  WiFi.scanDelete();
  networkCount = WiFi.scanNetworks(false, true, false, 300);
  lastScan = millis();
  scanRunning = false;
  lastAction = networkCount >= 0 ? "Wi-Fi scan complete" : "Wi-Fi scan failed";
  Serial.printf("[HACKTOOL] scan result=%d\n", networkCount);
}

static String statusJson() {
  String s = "{";
  s += "\"name\":\"CHEATLAB Hack Tool\",";
  s += "\"version\":\"" + String(VERSION) + "\",";
  s += "\"chip\":\"ESP32-S3\",";
  s += "\"uptime\":" + String(millis() / 1000) + ",";
  s += "\"heap\":" + String(ESP.getFreeHeap()) + ",";
  s += "\"ap\":\"" + String(AP_SSID) + "\",";
  s += "\"apClients\":" + String(WiFi.softAPgetStationNum()) + ",";
  s += "\"staConnected\":" + String(WiFi.status() == WL_CONNECTED ? "true" : "false") + ",";
  s += "\"staSsid\":\"" + jsonEscape(WiFi.status() == WL_CONNECTED ? WiFi.SSID() : String("")) + "\",";
  s += "\"staIp\":\"" + WiFi.localIP().toString() + "\",";
  s += "\"rssi\":" + String(WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0) + ",";
  s += "\"networks\":" + String(networkCount) + ",";
  s += "\"lastAction\":\"" + jsonEscape(lastAction) + "\"}";
  return s;
}

static void handleScan() {
  if (!scanRunning && (networkCount < 0 || millis() - lastScan > 15000)) doScan();
  String out = "{\"count\":" + String(max(0, networkCount)) + ",\"items\":[";
  for (int i = 0; i < networkCount; ++i) {
    if (i) out += ",";
    out += "{\"ssid\":\"" + jsonEscape(WiFi.SSID(i)) + "\",";
    out += "\"rssi\":" + String(WiFi.RSSI(i)) + ",";
    out += "\"channel\":" + String(WiFi.channel(i)) + ",";
    out += "\"security\":\"" + securityName(WiFi.encryptionType(i)) + "\"}";
  }
  out += "]}";
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleConnect() {
  String ssid = server.arg("ssid"); String pass = server.arg("password");
  ssid.trim();
  if (!ssid.length() || ssid.length() > 32 || pass.length() > 63 || (pass.length() && pass.length() < 8)) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"Check network name and password\"}");
    return;
  }
  prefs.putString("ssid", ssid); prefs.putString("pass", pass);
  WiFi.begin(ssid.c_str(), pass.c_str());
  lastAction = "Connecting to your Wi-Fi";
  server.send(202, "application/json", "{\"ok\":true}");
}

static void handleDisconnect() {
  WiFi.disconnect(false, false);
  prefs.remove("ssid"); prefs.remove("pass");
  lastAction = "Disconnected from saved Wi-Fi";
  server.send(200, "application/json", "{\"ok\":true}");
}

static const char PAGE[] PROGMEM = R"HTML(
<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CHEATLAB Hack Tool</title><style>
*{box-sizing:border-box}body{margin:0;background:#090909;color:#eee;font:15px system-ui;padding:18px}
main{max-width:760px;margin:auto}h1{font-size:26px;margin:8px 0}p,.muted{color:#999}
.card{border:1px solid #333;padding:15px;margin:12px 0;background:#111}
button,input{font:inherit;padding:12px;background:#171717;color:#eee;border:1px solid #555;width:100%;margin:5px 0}
button{cursor:pointer}button:active{background:#333}.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
.net{display:grid;grid-template-columns:1fr auto;gap:6px;border-top:1px solid #333;padding:10px 0}
small{color:#999}.bar{height:5px;background:#333;margin-top:5px}.bar i{display:block;height:5px;background:#ddd}
</style><main><h1>CHEATLAB / HACK TOOL</h1><p>Пассивная диагностика Wi-Fi и состояние устройства. Только просмотр эфира и проверка собственных сетей.</p>
<section class="card"><h2>Устройство</h2><div id="status">Загрузка…</div><button onclick="refresh()">Обновить статус</button></section>
<section class="card"><h2>Wi-Fi обзор</h2><p class="muted">Сканирование видимых сетей: имя, уровень сигнала, канал и тип защиты.</p><button onclick="scan()">Сканировать сети</button><div id="nets">Нажми «Сканировать сети».</div></section>
<section class="card"><h2>Подключить свою сеть</h2><input id="ssid" placeholder="Имя своей Wi-Fi сети"><input id="pass" type="password" placeholder="Пароль"><button onclick="connect()">Подключиться</button><button onclick="disconnect()">Отключиться</button><div id="msg" class="muted"></div></section>
<section class="card"><h2>Управление</h2><div class="grid"><button onclick="fetch('/api/scan').then(()=>scan())">Обновить скан</button><button onclick="refresh()">Обновить статус</button></div><p class="muted">Точка доступа: CHEATLAB-HACKTOOL · пароль: s3study88 · адрес: 192.168.4.1</p></section>
</main><script>
const $=id=>document.getElementById(id);
async function refresh(){try{const d=await(await fetch('/api/status')).json();$('status').innerHTML='Версия: '+d.version+'<br>Время работы: '+d.uptime+' сек.<br>Свободная память: '+d.heap+' байт<br>Клиенты панели: '+d.apClients+'<br>Wi-Fi STA: '+(d.staConnected?'подключено':'не подключено')+'<br>Сеть: '+d.staSsid+'<br>IP: '+d.staIp+'<br>RSSI: '+d.rssi+' dBm';}catch(e){$('status').textContent='Нет связи с устройством';}}
async function scan(){ $('nets').textContent='Сканирую…';try{const d=await(await fetch('/api/scan')).json();$('nets').replaceChildren();for(const n of d.items){const el=document.createElement('div');el.className='net';const a=document.createElement('div');a.textContent=n.ssid||'(скрытая сеть)';const b=document.createElement('small');b.textContent=n.rssi+' dBm · CH '+n.channel+' · '+n.security;const bar=document.createElement('div');bar.className='bar';const fill=document.createElement('i');fill.style.width=Math.max(2,Math.min(100,(n.rssi+100)*1.5))+'%';bar.append(fill);a.append(document.createElement('br'),b,bar);el.append(a);$('nets').append(el);}if(!d.items.length)$('nets').textContent='Сети не найдены.';}catch(e){$('nets').textContent='Ошибка сканирования';}}
async function connect(){const body=new URLSearchParams({ssid:$('ssid').value,password:$('pass').value});const r=await fetch('/api/connect',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});$('msg').textContent=r.ok?'Подключение запущено. Панель останется доступной.':'Не удалось подключиться: проверь данные.';refresh();}
async function disconnect(){await fetch('/api/disconnect',{method:'POST'});$('msg').textContent='Сеть отключена.';refresh();}
refresh();setInterval(refresh,5000);
</script></html>
)HTML";

static void drawScreen() {
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setTextColor(TFT_CYAN, TFT_BLACK);
  M5.Display.setTextSize(2); M5.Display.setCursor(5, 6); M5.Display.print("HACK TOOL");
  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  M5.Display.setTextSize(1);
  M5.Display.setCursor(5, 34); M5.Display.printf("Wi-Fi networks: %d", max(0, networkCount));
  M5.Display.setCursor(5, 50); M5.Display.printf("AP clients: %d", WiFi.softAPgetStationNum());
  M5.Display.setCursor(5, 66); M5.Display.printf("STA: %s", WiFi.status() == WL_CONNECTED ? "CONNECTED" : "OFFLINE");
  M5.Display.setCursor(5, 82); M5.Display.printf("Heap: %u KB", ESP.getFreeHeap() / 1024);
  M5.Display.setTextColor(TFT_YELLOW, TFT_BLACK);
  M5.Display.setCursor(5, 104); M5.Display.print("CHEATLAB-HACKTOOL");
  M5.Display.setCursor(5, 120); M5.Display.print("192.168.4.1");
  M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
  M5.Display.setCursor(5, 142); M5.Display.print("A: SCAN   B: REFRESH");
}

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
  prefs.begin("hacktool", false);
  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleep(false);
  WiFi.softAP(AP_SSID, AP_PASS);
  String saved = prefs.getString("ssid", "");
  String pass = prefs.getString("pass", "");
  if (saved.length()) WiFi.begin(saved.c_str(), pass.c_str());
  server.on("/", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/api/status", HTTP_GET, [](){ server.send(200, "application/json; charset=utf-8", statusJson()); });
  server.on("/api/scan", HTTP_GET, handleScan);
  server.on("/api/connect", HTTP_POST, handleConnect);
  server.on("/api/disconnect", HTTP_POST, handleDisconnect);
  server.onNotFound([](){ server.send(404, "text/plain", "Not found"); });
  server.begin();
  drawScreen();
  Serial.printf("[HACKTOOL] v%s ready at http://192.168.4.1\n", VERSION);
}

void loop() {
  M5.update();
  server.handleClient();
  if (M5.BtnA.wasPressed()) { doScan(); drawScreen(); }
  if (M5.BtnB.wasPressed()) { drawScreen(); }
  if (millis() - lastDraw > 1000) { lastDraw = millis(); drawScreen(); }
  delay(5);
}
