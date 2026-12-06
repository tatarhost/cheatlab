#include <M5Unified.h>
#include "driver/rmt_rx.h"
#include "driver/rmt_tx.h"
#include "driver/rmt_encoder.h"
#include <DNSServer.h>
#include <LittleFS.h>
#include <esp_heap_caps.h>
#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <SPI.h>
#include <SD.h>
#include <esp_system.h>
#include <math.h>
#include "ota_manager.h"

static const char* AP_SSID = "MACOS-STICK";
static const char* AP_PASS = "s3study88";
static const char* VERSION = "2.8.1";
WebServer server(80);
DNSServer portalDns;
Preferences prefs;

static constexpr uint8_t WIFI_PROFILE_LIMIT = 5;
static String wifiProfileSsids[WIFI_PROFILE_LIMIT];
static String wifiProfilePasswords[WIFI_PROFILE_LIMIT];
static uint8_t wifiProfileCount = 0;
static int wifiProfileIndex = -1;
static uint32_t wifiRetryAt = 0;
static bool wifiManualDisconnect = false;
static const char* OTA_MAC_MANIFEST = "https://cheatlab.fun/firmware/mac-os/ota.txt";
static const char* OTA_SPISAL_MANIFEST = "https://cheatlab.fun/firmware/spisal-os/ota.txt";
static bool imuReady = false;
static bool mouseMode = false;
static float mouseTotalX = 0.0f;
static float mouseTotalY = 0.0f;
static uint32_t mouseLeftClicks = 0;
static uint32_t mouseRightClicks = 0;
static uint32_t mouseLastSampleUs = 0;
static constexpr float MOUSE_DEADZONE_DPS = 2.0f;

enum AppPage : uint8_t { APP_FINDER, APP_NOTES, APP_WIFI, APP_CLOCK, APP_SETTINGS, APP_ABOUT, APP_TV, APP_APPS, APP_MIRROR, APP_YOUTUBE, APP_MOUSE };
static const char* APP_NAMES[] = {"Finder", "Notes", "Wi-Fi", "Clock", "Settings", "About", "TV Remote", "AppLab", "Mirror", "YouTube", "Air Mouse"};
static const char* APP_ICONS[] = {"F", "N", "W", "C", "S", "i", "T", "A", "M", "Y", "X"};
static constexpr uint8_t APP_COUNT = 11;
uint8_t currentApp = APP_FINDER;
String noteText = "Welcome to Mac OS for M5StickS3.";
String lastAction = "System ready";
int networkCount = -1;
uint32_t lastScan = 0;
uint32_t timerDeadlineMs = 0;
bool timerActive = false;
uint32_t lastDraw = 0;
static bool videoRelayEnabled = false;
static bool videoReceiving = false;
static uint32_t videoFramesReceived = 0;
static uint32_t videoFramesInWindow = 0;
static uint32_t videoFps = 0;
static uint32_t videoFpsWindowMs = 0;
static uint32_t videoLastFrameMs = 0;
static String videoTitle = "No video";
static constexpr size_t VIDEO_MAX_JPEG_BYTES = 48 * 1024;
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

static constexpr uint8_t IR_SLOT_COUNT = 12;
static constexpr size_t IR_MAX_SYMBOLS = 256;
static constexpr size_t IR_MIN_CAPTURE_SYMBOLS = 8;
static constexpr int IR_RECEIVE_PIN = 42;
static constexpr int IR_SEND_PIN = 46;
static constexpr uint32_t IR_DEFAULT_CARRIER_HZ = 38000;
static rmt_channel_handle_t irRxChannel = NULL;
static rmt_channel_handle_t irTxChannel = NULL;
static rmt_encoder_handle_t irCopyEncoder = NULL;
static rmt_symbol_word_t irRxSymbols[IR_MAX_SYMBOLS];
static rmt_symbol_word_t irCapturedSymbols[IR_MAX_SYMBOLS];
static rmt_symbol_word_t irTxSymbols[IR_MAX_SYMBOLS];
static volatile bool irRxDone = false;
static volatile size_t irRxSymbolCount = 0;
static size_t irCapturedCount = 0;
static size_t irLastNoiseSymbols = 0;
static bool irRxReady = false;
static bool irTxReady = false;
static bool irLearning = false;
static int irLearnSlot = -1;
static String irCapturedName;
static uint32_t irLearnStartedMs = 0;
static uint32_t irCarrierHz = IR_DEFAULT_CARRIER_HZ;
static String irHardwareError;

// StickS3 Hat2 microSD SPI mapping: SCK=GPIO5, MISO=GPIO4,
// MOSI=GPIO6, CS=GPIO7. The mapping is kept separate from LCD/IR pins.
static constexpr int SD_PIN_SCK = 5;
static constexpr int SD_PIN_MISO = 4;
static constexpr int SD_PIN_MOSI = 6;
static constexpr int SD_PIN_CS = 7;
static constexpr uint32_t SD_SPI_HZ = 10000000;
static constexpr size_t SD_TEXT_LIMIT = 16384;
static constexpr uint32_t SD_UPLOAD_LIMIT = 16UL * 1024UL * 1024UL;
static SPIClass sdSPI(FSPI);
static bool sdReady = false;
static File sdUploadFile;
static bool sdUploadFailed = false;
static String sdUploadError;
static String sdUploadFinalPath;
static uint32_t sdUploadBytes = 0;
static String irPath(uint8_t id) { return String("/ir") + String(id) + ".bin"; }
static String irNameKey(uint8_t id) { return String("irn") + String(id); }
static String irDefaultName(uint8_t id) {
  static const char* names[IR_SLOT_COUNT] = {
    "Power", "Volume +", "Volume -", "Mute", "Input", "Menu",
    "Up", "Down", "Left", "Right", "OK", "Back"
  };
  return String(names[id < IR_SLOT_COUNT ? id : 0]);
}
static uint8_t irSavedCount() {
  uint8_t count = 0;
  for (uint8_t i = 0; i < IR_SLOT_COUNT; ++i) if (LittleFS.exists(irPath(i))) ++count;
  return count;
}
static void drawScreen();
static bool setupIrHardware();
static bool armIrReceive();
static void abortIrCapture();
static bool startIrCapture(uint8_t slot, const String& name);
static void processIrEvents();
static void handleIrCancel();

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


static bool irRxDoneCallback(rmt_channel_handle_t, const rmt_rx_done_event_data_t* data, void*) {
  irRxSymbolCount = data->num_symbols;
  irRxDone = true;
  return true;
}

static bool setupIrHardware() {
  M5.Speaker.end(); // The speaker amplifier must be off during IR RX.
  M5.Power.setExtOutput(true, m5::ext_none);

  rmt_rx_channel_config_t rxCfg = {
    .gpio_num = (gpio_num_t)IR_RECEIVE_PIN,
    .clk_src = RMT_CLK_SRC_DEFAULT,
    .resolution_hz = 1000000,
    .mem_block_symbols = 128,
  };
  if (rmt_new_rx_channel(&rxCfg, &irRxChannel) != ESP_OK) {
    irHardwareError = "IR receiver init failed";
    return false;
  }
  rmt_rx_event_callbacks_t callbacks = {
    .on_recv_done = irRxDoneCallback,
  };
  if (rmt_rx_register_event_callbacks(irRxChannel, &callbacks, NULL) != ESP_OK ||
      rmt_enable(irRxChannel) != ESP_OK) {
    irHardwareError = "IR receiver enable failed";
    return false;
  }
  irRxReady = true;

  rmt_tx_channel_config_t txCfg = {
    .gpio_num = (gpio_num_t)IR_SEND_PIN,
    .clk_src = RMT_CLK_SRC_DEFAULT,
    .resolution_hz = 1000000,
    .mem_block_symbols = 128,
    .trans_queue_depth = 4,
  };
  if (rmt_new_tx_channel(&txCfg, &irTxChannel) != ESP_OK) {
    irHardwareError = "IR transmitter init failed";
    return false;
  }
  rmt_carrier_config_t carrierCfg = {
    .frequency_hz = IR_DEFAULT_CARRIER_HZ,
    .duty_cycle = 0.33,
  };
  if (rmt_apply_carrier(irTxChannel, &carrierCfg) != ESP_OK) {
    irHardwareError = "IR carrier setup failed";
    return false;
  }
  rmt_copy_encoder_config_t encoderCfg = {};
  if (rmt_new_copy_encoder(&encoderCfg, &irCopyEncoder) != ESP_OK ||
      rmt_enable(irTxChannel) != ESP_OK) {
    irHardwareError = "IR transmitter enable failed";
    return false;
  }
  irTxReady = true;
  irHardwareError = "";
  return true;
}

static bool armIrReceive() {
  if (!irRxReady || irRxChannel == NULL) {
    irHardwareError = "IR receiver is not initialized";
    return false;
  }
  rmt_receive_config_t rxCfg = {
    .signal_range_min_ns = 1000,
    .signal_range_max_ns = 20000000,
  };
  esp_err_t result = rmt_receive(irRxChannel, irRxSymbols, sizeof(irRxSymbols), &rxCfg);
  if (result != ESP_OK) {
    irHardwareError = String("RMT receive start failed: ") + String((int)result);
    Serial.printf("[MACOS IR] rmt_receive failed: %d\n", (int)result);
    return false;
  }
  return true;
}

static void abortIrCapture() {
  irLearning = false;
  irRxDone = false;
  irRxSymbolCount = 0;
  if (irRxChannel != NULL) {
    rmt_disable(irRxChannel);
    rmt_enable(irRxChannel);
  }
}

static bool startIrCapture(uint8_t slot, const String& name) {
  if (!irRxReady || irRxChannel == NULL || irLearning || slot >= IR_SLOT_COUNT) {
    if (!irRxReady || irRxChannel == NULL) irHardwareError = "IR receiver is not ready";
    else if (irLearning) irHardwareError = "Receiver is already listening";
    return false;
  }
  irRxDone = false;
  irRxSymbolCount = 0;
  irCapturedCount = 0;
  irLastNoiseSymbols = 0;
  irLearnSlot = slot;
  irCapturedName = name.length() ? name : irDefaultName(slot);
  irLearnStartedMs = millis();
  irLearning = true;
  irHardwareError = "";

  if (!armIrReceive()) {
    irLearning = false;
    irLearnSlot = -1;
    return false;
  }
  lastAction = String("Waiting for original remote: ") + irCapturedName;
  currentApp = APP_TV;
  drawScreen();
  Serial.printf("[MACOS IR] Learning started on RX GPIO %d, slot %d\n",
                IR_RECEIVE_PIN, irLearnSlot);
  return true;
}

static void processIrEvents() {
  if (irRxDone) {
    irRxDone = false;
    size_t count = irRxSymbolCount;
    if (count > IR_MAX_SYMBOLS) count = IR_MAX_SYMBOLS;

    if (irLearning && count >= IR_MIN_CAPTURE_SYMBOLS) {
      memcpy(irCapturedSymbols, irRxSymbols, count * sizeof(rmt_symbol_word_t));
      irCapturedCount = count;
      irLearning = false;
      irHardwareError = "";
      lastAction = String("IR signal captured: ") + String((unsigned)count) + " symbols";
      Serial.printf("[MACOS IR] Captured %u raw symbols for slot %d\n",
                    (unsigned)count, irLearnSlot);
      drawScreen();
    } else if (irLearning) {
      // Ignore short ambient/noise bursts and keep the RMT receiver armed.
      irLastNoiseSymbols = count;
      Serial.printf("[MACOS IR] Ignored short pulse (%u symbols), still listening\n",
                    (unsigned)count);
      if (!armIrReceive()) {
        irLearning = false;
        lastAction = "IR receiver could not restart";
        drawScreen();
      }
    }
  }

  if (irLearning && millis() - irLearnStartedMs >= 30000) {
    abortIrCapture();
    lastAction = "IR learning timed out";
    irHardwareError = "No complete remote frame detected in 30 seconds";
    Serial.println("[MACOS IR] Learning timeout");
    drawScreen();
  }
}

static void handleIrCancel() {
  if (irLearning) abortIrCapture();
  irHardwareError = "";
  lastAction = "IR learning cancelled";
  server.send(200, "application/json", "{\"ok\":true}");
}

static void handleIrList() {
  String out = "{\"items\":[";
  for (uint8_t i = 0; i < IR_SLOT_COUNT; ++i) {
    if (i) out += ",";
    bool saved = LittleFS.exists(irPath(i));
    String name = saved ? prefs.getString(irNameKey(i).c_str(), irDefaultName(i))
                        : irDefaultName(i);
    size_t symbols = 0;
    if (saved) {
      File f = LittleFS.open(irPath(i), "r");
      if (f) { symbols = f.size() / sizeof(rmt_symbol_word_t); f.close(); }
    }
    out += "{\"id\":" + String(i) + ",\"name\":" + jsonString(name) +
           ",\"saved\":" + String(saved ? "true" : "false") +
           ",\"symbols\":" + String((unsigned)symbols) + "}";
  }
  uint32_t elapsed = irLearning ? (millis() - irLearnStartedMs) / 1000 : 0;
  out += "],\"learning\":" + String(irLearning ? "true" : "false") +
         ",\"captured\":" + String(irCapturedCount > 0 ? "true" : "false") +
         ",\"capturedSymbols\":" + String((unsigned)irCapturedCount) +
         ",\"savedCount\":" + String(irSavedCount()) +
         ",\"receiverReady\":" + String(irRxReady ? "true" : "false") +
         ",\"transmitterReady\":" + String(irTxReady ? "true" : "false") +
         ",\"elapsedSeconds\":" + String(elapsed) +
         ",\"remainingSeconds\":" + String(irLearning && elapsed < 30 ? 30 - elapsed : 0) +
         ",\"noiseSymbols\":" + String((unsigned)irLastNoiseSymbols) +
         ",\"error\":" + jsonString(irHardwareError) + "}";
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleIrLearn() {
  int id = server.arg("id").toInt();
  String name = server.arg("name");
  name.trim();
  if (id < 0 || id >= IR_SLOT_COUNT) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"bad slot\"}");
    return;
  }
  if (!startIrCapture((uint8_t)id, name)) {
    String out = "{\"ok\":false,\"error\":" + jsonString(irHardwareError.length() ? irHardwareError : String("IR receiver busy or unavailable")) + "}";
    server.send(409, "application/json", out);
    return;
  }
  server.send(202, "application/json", "{\"ok\":true,\"timeoutSeconds\":30}");
}

static void handleIrSave() {
  int id = server.arg("id").toInt();
  String name = server.arg("name");
  name.trim();
  if (id < 0 || id >= IR_SLOT_COUNT || irCapturedCount == 0) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"capture a remote key first\"}");
    return;
  }
  if (!name.length()) name = irCapturedName.length() ? irCapturedName : irDefaultName((uint8_t)id);
  if (name.length() > 24) name.remove(24);
  File f = LittleFS.open(irPath((uint8_t)id), "w");
  if (!f) {
    server.send(500, "application/json", "{\"ok\":false,\"error\":\"flash storage unavailable\"}");
    return;
  }
  size_t bytes = irCapturedCount * sizeof(rmt_symbol_word_t);
  size_t written = f.write((const uint8_t*)irCapturedSymbols, bytes);
  f.close();
  if (written != bytes) {
    server.send(500, "application/json", "{\"ok\":false,\"error\":\"IR code write failed\"}");
    return;
  }
  prefs.putString(irNameKey((uint8_t)id).c_str(), name);
  lastAction = String("Saved TV key: ") + name;
  server.send(200, "application/json", "{\"ok\":true,\"id\":" + String(id) + "}");
}

static void handleIrSend() {
  if (!irTxReady || irTxChannel == NULL || irCopyEncoder == NULL) {
    server.send(503, "application/json", "{\"ok\":false,\"error\":\"IR transmitter unavailable\"}");
    return;
  }
  int id = server.arg("id").toInt();
  if (id < 0 || id >= IR_SLOT_COUNT || !LittleFS.exists(irPath((uint8_t)id))) {
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"saved key not found\"}");
    return;
  }
  int carrier = server.arg("carrier").toInt();
  if (carrier != 36000 && carrier != 38000 && carrier != 40000 && carrier != 56000)
    carrier = IR_DEFAULT_CARRIER_HZ;

  File f = LittleFS.open(irPath((uint8_t)id), "r");
  if (!f) {
    server.send(500, "application/json", "{\"ok\":false,\"error\":\"cannot read saved key\"}");
    return;
  }
  size_t bytes = f.size();
  if (bytes == 0 || bytes % sizeof(rmt_symbol_word_t) != 0 ||
      bytes > sizeof(irTxSymbols)) {
    f.close();
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"saved IR data is invalid\"}");
    return;
  }
  size_t readBytes = f.read((uint8_t*)irTxSymbols, bytes);
  f.close();
  if (readBytes != bytes) {
    server.send(500, "application/json", "{\"ok\":false,\"error\":\"cannot load saved key\"}");
    return;
  }

  if (carrier != (int)irCarrierHz) {
    if (rmt_disable(irTxChannel) != ESP_OK) {
      server.send(503, "application/json", "{\"ok\":false,\"error\":\"IR transmitter is busy\"}");
      return;
    }
    rmt_carrier_config_t carrierCfg = {
      .frequency_hz = (uint32_t)carrier,
      .duty_cycle = 0.33,
    };
    esp_err_t carrierResult = rmt_apply_carrier(irTxChannel, &carrierCfg);
    if (carrierResult != ESP_OK || rmt_enable(irTxChannel) != ESP_OK) {
      server.send(500, "application/json", "{\"ok\":false,\"error\":\"IR carrier configuration failed\"}");
      return;
    }
    irCarrierHz = (uint32_t)carrier;
  }

  rmt_transmit_config_t txCfg = { .loop_count = 0 };
  esp_err_t txResult = rmt_transmit(irTxChannel, irCopyEncoder, irTxSymbols, bytes, &txCfg);
  if (txResult != ESP_OK || rmt_tx_wait_all_done(irTxChannel, 1500) != ESP_OK) {
    server.send(500, "application/json", "{\"ok\":false,\"error\":\"IR transmission failed\"}");
    return;
  }
  String name = prefs.getString(irNameKey((uint8_t)id).c_str(), irDefaultName((uint8_t)id));
  lastAction = String("Sent TV key: ") + name;
  Serial.printf("[MACOS IR] Transmitted %s (%d symbols, %d Hz)\n", name.c_str(), (int)(bytes / sizeof(rmt_symbol_word_t)), carrier);
  server.send(200, "application/json", "{\"ok\":true}");
}

static void handleIrDelete() {
  int id = server.arg("id").toInt();
  if (id < 0 || id >= IR_SLOT_COUNT) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"bad slot\"}");
    return;
  }
  LittleFS.remove(irPath((uint8_t)id));
  prefs.remove(irNameKey((uint8_t)id).c_str());
  server.send(200, "application/json", "{\"ok\":true}");
}

static bool normalizeSdPath(String input, String& output) {
  input.trim();
  input.replace('\\', '/');
  if (!input.length()) input = "/";
  if (!input.startsWith("/")) input = "/" + input;
  if (input.length() > 160) return false;

  output = "/";
  int start = 1;
  while (start <= input.length()) {
    int end = input.indexOf('/', start);
    if (end < 0) end = input.length();
    String part = input.substring(start, end);
    if (part.length()) {
      if (part == "." || part == ".." || part.indexOf(':') >= 0 ||
          part.indexOf('\\') >= 0) return false;
      for (size_t i = 0; i < part.length(); ++i) {
        uint8_t ch = (uint8_t)part[i];
        if (ch < 32) return false;
      }
      if (output.length() > 1) output += "/";
      output += part;
    }
    start = end + 1;
  }
  return output.length() <= 160;
}

static bool mountSdCard() {
  if (sdReady) {
    SD.end();
    sdReady = false;
  }
  sdSPI.end();
  sdSPI.begin(SD_PIN_SCK, SD_PIN_MISO, SD_PIN_MOSI, SD_PIN_CS);
  sdReady = SD.begin(SD_PIN_CS, sdSPI, SD_SPI_HZ, "/sd", 5, false);
  if (!sdReady) {
    sdSPI.end();
    Serial.println("[MACOS SD] No card / mount failed (no formatting performed)");
    lastAction = "microSD not detected";
    return false;
  }
  uint8_t type = SD.cardType();
  Serial.printf("[MACOS SD] mounted, type=%u, size=%llu MB\n",
                type, (unsigned long long)(SD.cardSize() / (1024ULL * 1024ULL)));
  lastAction = "microSD mounted";
  return true;
}

static void handleSdStatus() {
  String out = "{\"ready\":" + String(sdReady ? "true" : "false");
  out += ",\"sck\":" + String(SD_PIN_SCK) + ",\"miso\":" + String(SD_PIN_MISO);
  out += ",\"mosi\":" + String(SD_PIN_MOSI) + ",\"cs\":" + String(SD_PIN_CS);
  if (sdReady) {
    uint8_t type = SD.cardType();
    const char* typeName = type == CARD_MMC ? "MMC" :
                           type == CARD_SD ? "SD" :
                           type == CARD_SDHC ? "SDHC/SDXC" : "Unknown";
    out += ",\"type\":" + jsonString(typeName);
    out += ",\"totalBytes\":" + String((unsigned long long)SD.totalBytes());
    out += ",\"usedBytes\":" + String((unsigned long long)SD.usedBytes());
    out += ",\"freeBytes\":" + String((unsigned long long)(SD.totalBytes() - SD.usedBytes()));
  } else {
    out += ",\"type\":\"none\",\"totalBytes\":0,\"usedBytes\":0,\"freeBytes\":0";
  }
  out += "}";
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleSdList() {
  if (!sdReady) { server.send(503, "application/json", "{\"ok\":false,\"error\":\"microSD is not mounted\"}"); return; }
  String path;
  if (!normalizeSdPath(server.arg("path"), path)) { server.send(400, "application/json", "{\"ok\":false,\"error\":\"invalid path\"}"); return; }
  File dir = SD.open(path);
  if (!dir || !dir.isDirectory()) {
    if (dir) dir.close();
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"folder not found\"}");
    return;
  }
  String out = "{\"path\":" + jsonString(path) + ",\"items\":[";
  bool first = true;
  uint8_t count = 0;
  File entry = dir.openNextFile();
  while (entry && count < 80) {
    String name = String(entry.name());
    int slash = name.lastIndexOf('/');
    if (slash >= 0) name = name.substring(slash + 1);
    if (name.length() && name != "." && name != "..") {
      String fullPath = path == "/" ? "/" + name : path + "/" + name;
      if (!first) out += ",";
      first = false;
      out += "{\"name\":" + jsonString(name) + ",\"path\":" + jsonString(fullPath);
      out += ",\"directory\":" + String(entry.isDirectory() ? "true" : "false");
      out += ",\"size\":" + String((unsigned long long)entry.size()) + "}";
      ++count;
    }
    entry.close();
    entry = dir.openNextFile();
  }
  if (entry) entry.close();
  dir.close();
  out += "],\"truncated\":" + String(count >= 80 ? "true" : "false") + "}";
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleSdRead() {
  if (!sdReady) { server.send(503, "application/json", "{\"ok\":false,\"error\":\"microSD is not mounted\"}"); return; }
  String path;
  if (!normalizeSdPath(server.arg("path"), path) || path == "/") {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"invalid file path\"}"); return;
  }
  File file = SD.open(path, FILE_READ);
  if (!file || file.isDirectory()) {
    if (file) file.close();
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"file not found\"}"); return;
  }
  if (file.size() > SD_TEXT_LIMIT) {
    file.close();
    server.send(413, "application/json", "{\"ok\":false,\"error\":\"text editor limit is 16 KiB; download the file instead\"}"); return;
  }
  String content;
  content.reserve(file.size() + 1);
  while (file.available()) content += (char)file.read();
  file.close();
  server.send(200, "application/json; charset=utf-8",
              "{\"ok\":true,\"path\":" + jsonString(path) + ",\"content\":" + jsonString(content) + "}");
}

static void handleSdDownload() {
  if (!sdReady) { server.send(503, "text/plain", "microSD is not mounted"); return; }
  String path;
  if (!normalizeSdPath(server.arg("path"), path) || path == "/") {
    server.send(400, "text/plain", "Invalid file path"); return;
  }
  File file = SD.open(path, FILE_READ);
  if (!file || file.isDirectory()) {
    if (file) file.close();
    server.send(404, "text/plain", "File not found"); return;
  }
  server.sendHeader("Content-Disposition", "attachment");
  server.streamFile(file, "application/octet-stream");
  file.close();
}

static void handleSdSave() {
  if (!sdReady) { server.send(503, "application/json", "{\"ok\":false,\"error\":\"microSD is not mounted\"}"); return; }
  String path, content = server.arg("content");
  if (!normalizeSdPath(server.arg("path"), path) || path == "/" || content.length() > SD_TEXT_LIMIT) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"invalid path or text exceeds 16 KiB\"}"); return;
  }
  File file = SD.open(path, "w");
  if (!file) { server.send(500, "application/json", "{\"ok\":false,\"error\":\"cannot open file for writing\"}"); return; }
  size_t written = file.print(content);
  file.close();
  if (written != content.length()) { server.send(500, "application/json", "{\"ok\":false,\"error\":\"write failed\"}"); return; }
  lastAction = "Saved file to microSD";
  server.send(200, "application/json", "{\"ok\":true}");
}

static void handleSdMkdir() {
  if (!sdReady) { server.send(503, "application/json", "{\"ok\":false,\"error\":\"microSD is not mounted\"}"); return; }
  String path;
  if (!normalizeSdPath(server.arg("path"), path) || path == "/") {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"invalid folder path\"}"); return;
  }
  bool ok = SD.mkdir(path);
  server.send(ok ? 200 : 409, "application/json", ok ? "{\"ok\":true}" : "{\"ok\":false,\"error\":\"could not create folder\"}");
}

static void handleSdDelete() {
  if (!sdReady) { server.send(503, "application/json", "{\"ok\":false,\"error\":\"microSD is not mounted\"}"); return; }
  String path;
  if (!normalizeSdPath(server.arg("path"), path) || path == "/") {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"invalid path\"}"); return;
  }
  File target = SD.open(path);
  if (!target) { server.send(404, "application/json", "{\"ok\":false,\"error\":\"path not found\"}"); return; }
  bool directory = target.isDirectory();
  target.close();
  bool ok = directory ? SD.rmdir(path) : SD.remove(path);
  server.send(ok ? 200 : 409, "application/json", ok ? "{\"ok\":true}" : "{\"ok\":false,\"error\":\"delete failed; folder may not be empty\"}");
}

static bool startSdUpload(String folder, const String& filename) {
  if (!sdReady || filename.length() == 0 || filename == "." || filename == ".." ||
      filename.indexOf('/') >= 0 || filename.indexOf('\\') >= 0) return false;
  String parent;
  if (!normalizeSdPath(folder, parent)) return false;
  sdUploadFinalPath = parent == "/" ? "/" + filename : parent + "/" + filename;
  sdUploadFile = SD.open(sdUploadFinalPath, FILE_WRITE);
  return (bool)sdUploadFile;
}

static void finishSdUploadResponse() {
  if (sdUploadFile) sdUploadFile.close();
  if (sdUploadFailed) {
    server.send(500, "application/json", "{\"ok\":false,\"error\":\"" + escJson(sdUploadError) + "\"}");
  } else {
    lastAction = "Uploaded file to microSD";
    server.send(200, "application/json", "{\"ok\":true,\"path\":" + jsonString(sdUploadFinalPath) + "}");
  }
  sdUploadFinalPath = "";
  sdUploadError = "";
  sdUploadFailed = false;
}

static void handleSdUploadStream() {
  HTTPUpload& upload = server.upload();
  if (upload.status == UPLOAD_FILE_START) {
    if (sdUploadFile) sdUploadFile.close();
    sdUploadBytes = 0;
    sdUploadFailed = false;
    sdUploadError = "";
    if (!sdUploadFailed && !startSdUpload(server.arg("path"), String(upload.filename))) {
      sdUploadFailed = true;
      sdUploadError = "cannot create file; check card and file name";
    }
  } else if (upload.status == UPLOAD_FILE_WRITE) {
    if (!sdUploadFailed && sdUploadFile) {
      if ((uint64_t)sdUploadBytes + upload.currentSize > SD_UPLOAD_LIMIT) {
        sdUploadFailed = true;
        sdUploadError = "upload limit is 16 MiB";
        sdUploadFile.close();
      } else {
        size_t written = sdUploadFile.write(upload.buf, upload.currentSize);
        if (written != upload.currentSize) {
          sdUploadFailed = true;
          sdUploadError = "card write failed";
          sdUploadFile.close();
        } else {
          sdUploadBytes += upload.currentSize;
        }
      }
    }
  } else if (upload.status == UPLOAD_FILE_END) {
    if (sdUploadFile) sdUploadFile.close();
  } else if (upload.status == UPLOAD_FILE_ABORTED) {
    if (sdUploadFile) sdUploadFile.close();
    sdUploadFailed = true;
    sdUploadError = "upload cancelled";
  }
}


static void persistWifiProfiles() {
  prefs.putUChar("wcount", wifiProfileCount);
  for (uint8_t i = 0; i < WIFI_PROFILE_LIMIT; ++i) {
    String sk = String("wss") + i;
    String pk = String("wsp") + i;
    prefs.putString(sk.c_str(), i < wifiProfileCount ? wifiProfileSsids[i] : "");
    prefs.putString(pk.c_str(), i < wifiProfileCount ? wifiProfilePasswords[i] : "");
  }
}

static void loadWifiProfiles() {
  wifiProfileCount = 0;
  for (uint8_t i = 0; i < WIFI_PROFILE_LIMIT; ++i) {
    String sk = String("wss") + i;
    String pk = String("wsp") + i;
    String ssid = prefs.getString(sk.c_str(), "");
    String pass = prefs.getString(pk.c_str(), "");
    if (ssid.length() && wifiProfileCount < WIFI_PROFILE_LIMIT) {
      wifiProfileSsids[wifiProfileCount] = ssid;
      wifiProfilePasswords[wifiProfileCount] = pass;
      ++wifiProfileCount;
    }
  }
  String legacySsid = prefs.getString("ssid", "");
  String legacyPass = prefs.getString("pass", "");
  if (legacySsid.length()) {
    bool found = false;
    for (uint8_t i = 0; i < wifiProfileCount; ++i)
      if (wifiProfileSsids[i] == legacySsid) found = true;
    if (!found && wifiProfileCount < WIFI_PROFILE_LIMIT) {
      wifiProfileSsids[wifiProfileCount] = legacySsid;
      wifiProfilePasswords[wifiProfileCount] = legacyPass;
      ++wifiProfileCount;
      persistWifiProfiles();
    }
    prefs.remove("ssid");
    prefs.remove("pass");
  }
}

static int findWifiProfile(const String& ssid) {
  for (uint8_t i = 0; i < wifiProfileCount; ++i)
    if (wifiProfileSsids[i] == ssid) return (int)i;
  return -1;
}

static bool addWifiProfile(const String& ssid, const String& pass) {
  int existing = findWifiProfile(ssid);
  if (existing >= 0) {
    wifiProfilePasswords[existing] = pass;
    persistWifiProfiles();
    return true;
  }
  if (wifiProfileCount >= WIFI_PROFILE_LIMIT) return false;
  wifiProfileSsids[wifiProfileCount] = ssid;
  wifiProfilePasswords[wifiProfileCount] = pass;
  ++wifiProfileCount;
  persistWifiProfiles();
  return true;
}

static bool removeWifiProfile(uint8_t index) {
  if (index >= wifiProfileCount) return false;
  const String removedSsid = wifiProfileSsids[index];
  for (uint8_t i = index; i + 1 < wifiProfileCount; ++i) {
    wifiProfileSsids[i] = wifiProfileSsids[i + 1];
    wifiProfilePasswords[i] = wifiProfilePasswords[i + 1];
  }
  --wifiProfileCount;
  wifiProfileSsids[wifiProfileCount] = "";
  wifiProfilePasswords[wifiProfileCount] = "";
  persistWifiProfiles();
  if (WiFi.status() == WL_CONNECTED && WiFi.SSID() == removedSsid) {
    WiFi.disconnect(false, false);
    wifiProfileIndex = -1;
  }
  if (wifiProfileIndex == (int)index) wifiProfileIndex = -1;
  else if (wifiProfileIndex > (int)index) --wifiProfileIndex;
  wifiRetryAt = millis() + 1000;
  return true;
}

static void startWifiProfile(uint8_t index) {
  if (index >= wifiProfileCount) return;
  wifiProfileIndex = index;
  wifiManualDisconnect = false;
  WiFi.disconnect(false, false);
  WiFi.begin(wifiProfileSsids[index].c_str(), wifiProfilePasswords[index].c_str());
  wifiRetryAt = millis() + 20000;
  lastAction = String("Connecting to ") + wifiProfileSsids[index];
}

static void serviceWifiProfiles() {
  if (WiFi.status() == WL_CONNECTED) {
    int active = findWifiProfile(WiFi.SSID());
    if (active >= 0) wifiProfileIndex = active;
    return;
  }
  if (wifiManualDisconnect || wifiProfileCount == 0 || (int32_t)(millis() - wifiRetryAt) < 0) return;
  uint8_t next = wifiProfileIndex < 0 ? 0 : (uint8_t)((wifiProfileIndex + 1) % wifiProfileCount);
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
  if (target == "mac") return CheatLabOtaManager::fetch(OTA_MAC_MANIFEST, info, error);
  if (target == "spisal") return CheatLabOtaManager::fetch(OTA_SPISAL_MANIFEST, info, error);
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
    server.send(502, "application/json", "{\"ok\":false,\"error\":" + jsonString(error) + "}");
    return;
  }
  const bool sameFamily = target == "mac";
  const bool available = sameFamily ? versionIsNewer(info.version, VERSION) : true;
  String out = "{\"ok\":true,\"name\":" + jsonString(info.name) +
    ",\"version\":" + jsonString(info.version) +
    ",\"current\":" + jsonString(VERSION) +
    ",\"updateAvailable\":" + String(available ? "true" : "false") +
    ",\"size\":" + String(info.size) + "}";
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleOtaInstall() {
  const String target = server.arg("target");
  CheatLabOtaManifest info;
  String error;
  if (!getOtaManifestForTarget(target, server.arg("manifest"), info, error)) {
    server.send(502, "application/json", "{\"ok\":false,\"error\":" + jsonString(error) + "}");
    return;
  }
  if (target == "mac" && !versionIsNewer(info.version, VERSION)) {
    server.send(409, "application/json", "{\"ok\":false,\"error\":\"Установлена последняя версия Mac OS.\"}");
    return;
  }
  lastAction = String("Installing ") + info.name + " " + info.version;
  if (!CheatLabOtaManager::install(info, error)) {
    lastAction = "OTA update failed";
    server.send(500, "application/json", "{\"ok\":false,\"error\":" + jsonString(error) + "}");
    return;
  }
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
    server.send(503, "application/json", "{\"ok\":false,\"error\":\"IMU не инициализирован; остальные функции системы работают.\"}");
    return;
  }
  mouseMode = requested;
  mouseLastSampleUs = micros();
  if (mouseMode) {
    mouseTotalX = mouseTotalY = 0.0f;
    currentApp = APP_MOUSE;
    lastAction = "Air Mouse enabled";
  } else {
    lastAction = "Air Mouse disabled";
  }
  drawScreen();
  server.send(200, "application/json", "{\"ok\":true,\"enabled\":" + String(mouseMode ? "true" : "false") + "}");
}

static void handleMouseState() {
  String out = "{\"enabled\":" + String(mouseMode ? "true" : "false");
  out += ",\"x\":" + String(mouseTotalX, 4);
  out += ",\"y\":" + String(mouseTotalY, 4);
  out += ",\"left\":" + String((unsigned long)mouseLeftClicks);
  out += ",\"right\":" + String((unsigned long)mouseRightClicks);
  out += ",\"imuReady\":" + String(imuReady ? "true" : "false");
  out += ",\"ip\":" + jsonString(WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : WiFi.softAPIP().toString());
  out += "}";
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleWifiProfiles() {
  String out = "{\"items\":[";
  for (uint8_t i = 0; i < wifiProfileCount; ++i) {
    if (i) out += ",";
    out += "{\"index\":" + String(i) + ",\"ssid\":" + jsonString(wifiProfileSsids[i]) +
           ",\"connected\":" + String(WiFi.status() == WL_CONNECTED && WiFi.SSID() == wifiProfileSsids[i] ? "true" : "false") + "}";
  }
  out += "],\"limit\":" + String(WIFI_PROFILE_LIMIT) + "}";
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleWifiForget() {
  int index = server.arg("index").toInt();
  if (index < 0 || index >= wifiProfileCount || !removeWifiProfile((uint8_t)index)) {
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"saved network not found\"}");
    return;
  }
  server.send(200, "application/json", "{\"ok\":true}");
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
  s += "\"apIp\":" + jsonString(WiFi.softAPIP().toString()) + ",";
  s += "\"staConnected\":" + String(WiFi.status() == WL_CONNECTED ? "true" : "false") + ",";
  s += "\"staSsid\":\"" + escJson(WiFi.status() == WL_CONNECTED ? WiFi.SSID() : String("")) + "\",";
  s += "\"staIp\":\"" + WiFi.localIP().toString() + "\",";
  s += "\"rssi\":" + String(WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0) + ",";
  s += "\"wifiProfiles\":" + String(wifiProfileCount) + ",";
  s += "\"mouseEnabled\":" + String(mouseMode ? "true" : "false") + ",";
  s += "\"networks\":" + String(max(0, networkCount)) + ",";
  s += "\"irSaved\":" + String(irSavedCount()) + ",";
  s += "\"sdReady\":" + String(sdReady ? "true" : "false") + ",";
  s += "\"timerActive\":" + String(timerActive ? "true" : "false") + ",";
  s += "\"timerSeconds\":" + String(timerActive && (int32_t)(timerDeadlineMs - millis()) > 0 ? (timerDeadlineMs - millis()) / 1000 : 0) + ",";
  s += "\"note\":\"" + escJson(noteText) + "\",";
  s += "\"videoRelayEnabled\":" + String(videoRelayEnabled ? "true" : "false") + ",";
  s += "\"videoReceiving\":" + String(videoReceiving ? "true" : "false") + ",";
  s += "\"videoFrames\":" + String((unsigned long)videoFramesReceived) + ",";
  s += "\"videoFps\":" + String((unsigned long)videoFps) + ",";
  s += "\"videoTitle\":" + jsonString(videoTitle) + ",";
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
  const int step = (dockW - 8) / APP_COUNT;
  const int iconW = step - 2;
  for (uint8_t i = 0; i < APP_COUNT; ++i) {
    const int ix = x + 4 + i * step;
    const bool active = i == currentApp;
    const uint16_t bg = active ? M5.Display.color565(230, 238, 248) : M5.Display.color565(88, 125, 162);
    M5.Display.fillRoundRect(ix, y + 4, iconW, 20, 5, bg);
    M5.Display.setTextColor(active ? TFT_BLACK : TFT_WHITE, bg);
    M5.Display.setTextSize(1);
    M5.Display.setCursor(ix + (iconW - 6) / 2, y + 10);
    M5.Display.print(APP_ICONS[i]);
    if (active) M5.Display.fillCircle(ix + iconW / 2, y - 2, 1, TFT_WHITE);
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
      M5.Display.print("Home Wi-Fi / router");
      M5.Display.setCursor(x + 8, y + 38);
      M5.Display.print(WiFi.status() == WL_CONNECTED ? WiFi.SSID() : "Not connected");
      M5.Display.setCursor(x + 8, y + 55);
      M5.Display.print(WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : "Set network in browser");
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
      M5.Display.print("CHEATLAB Mac OS 2.5.0");
      M5.Display.setCursor(x + 8, y + 38); M5.Display.print("ESP32-S3 / M5StickS3");
      M5.Display.setCursor(x + 8, y + 55); M5.Display.printf("Free heap: %u KB", ESP.getFreeHeap()/1024);
      break;
    case APP_TV:
      M5.Display.print("Universal IR remote");
      M5.Display.setCursor(x + 8, y + 38); M5.Display.printf("Saved buttons: %u", irSavedCount());
      M5.Display.setCursor(x + 8, y + 55);
      M5.Display.print(irLearning ? "Learning original remote" : "Train keys in browser panel");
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
    case APP_YOUTUBE:
      M5.Display.print("PocketTube video relay");
      M5.Display.setCursor(x + 8, y + 38);
      M5.Display.printf("Frames: %lu   FPS: %lu", (unsigned long)videoFramesReceived, (unsigned long)videoFps);
      M5.Display.setCursor(x + 8, y + 55);
      M5.Display.print(videoRelayEnabled ? (videoReceiving ? "Browser is sending video" : "Waiting for browser frames") : "Open PocketTube on PC");
      break;
    case APP_MOUSE:
      M5.Display.print(mouseMode ? "AIR MOUSE ACTIVE" : "Air Mouse / IMU");
      M5.Display.setCursor(x + 8, y + 38); M5.Display.print("A: LEFT CLICK");
      M5.Display.setCursor(x + 8, y + 55); M5.Display.print("B: RIGHT CLICK");
      break;
  }
}

static void drawScreen() {
  drawWallpaper();
  drawTopBar();
  drawWindow();
  drawDock();
}



static bool isPocketTubeOriginAllowed() {
  const String origin = server.header("Origin");
  return origin == "https://cheatlab.fun" ||
         origin == "https://www.cheatlab.fun" ||
         origin == "https://tatarhost.github.io";
}

static void sendPocketTubeCorsHeaders() {
  if (isPocketTubeOriginAllowed()) {
    server.sendHeader("Access-Control-Allow-Origin", server.header("Origin"));
  }
  server.sendHeader("Vary", "Origin");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  server.sendHeader("Access-Control-Max-Age", "600");
}

static void handlePocketTubePreflight() {
  if (!isPocketTubeOriginAllowed()) {
    server.send(403, "text/plain", "Origin not allowed");
    return;
  }
  sendPocketTubeCorsHeaders();
  server.send(204, "text/plain", "");
}

static void handleVideoStart() {
  String title = server.arg("title");
  title.trim();
  if (!title.length()) title = "YouTube";
  if (title.length() > 48) title.remove(48);
  videoTitle = title;
  videoRelayEnabled = true;
  videoReceiving = false;
  videoFramesReceived = 0;
  videoFramesInWindow = 0;
  videoFps = 0;
  videoFpsWindowMs = millis();
  videoLastFrameMs = 0;
  currentApp = APP_YOUTUBE;
  lastAction = "PocketTube relay started";
  drawScreen();
  server.send(200, "application/json", "{\"ok\":true}");
}

static void handleVideoStop() {
  videoRelayEnabled = false;
  videoReceiving = false;
  videoTitle = "No video";
  lastAction = "PocketTube relay stopped";
  if (currentApp == APP_YOUTUBE) drawScreen();
  server.send(200, "application/json", "{\"ok\":true}");
}

static void handleVideoStatus() {
  uint32_t age = videoLastFrameMs ? millis() - videoLastFrameMs : 0;
  String out = "{\"enabled\":";
  out += videoRelayEnabled ? "true" : "false";
  out += ",\"receiving\":";
  out += videoReceiving ? "true" : "false";
  out += ",\"frames\":" + String((unsigned long)videoFramesReceived);
  out += ",\"fps\":" + String((unsigned long)videoFps);
  out += ",\"lastFrameAgeMs\":" + String((unsigned long)age);
  out += ",\"title\":" + jsonString(videoTitle);
  out += ",\"ip\":" + jsonString(WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : WiFi.softAPIP().toString());
  out += "}";
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json; charset=utf-8", out);
}

static void handleVideoFrame() {
  if (!videoRelayEnabled) {
    server.send(409, "application/json", "{\"ok\":false,\"error\":\"start the relay first\"}");
    return;
  }
  String jpeg = server.arg("plain");
  const size_t bytes = jpeg.length();
  if (bytes < 4 || bytes > VIDEO_MAX_JPEG_BYTES) {
    server.send(413, "application/json", "{\"ok\":false,\"error\":\"JPEG frame size must be 4..49152 bytes\"}");
    return;
  }
  const uint8_t* data = reinterpret_cast<const uint8_t*>(jpeg.c_str());
  if (data[0] != 0xFF || data[1] != 0xD8 ||
      data[bytes - 2] != 0xFF || data[bytes - 1] != 0xD9) {
    server.send(415, "application/json", "{\"ok\":false,\"error\":\"invalid JPEG frame\"}");
    return;
  }

  // Decode the new JPEG directly from the request buffer. The previous frame
  // is never written to flash and is released as soon as this handler returns.
  M5.Display.drawJpg(data, (uint32_t)bytes, 0, 0,
                     M5.Display.width(), M5.Display.height());
  videoReceiving = true;
  videoLastFrameMs = millis();
  ++videoFramesReceived;
  ++videoFramesInWindow;
  if (videoFpsWindowMs == 0) videoFpsWindowMs = videoLastFrameMs;
  if (videoLastFrameMs - videoFpsWindowMs >= 1000) {
    videoFps = videoFramesInWindow;
    videoFramesInWindow = 0;
    videoFpsWindowMs = videoLastFrameMs;
  }
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", "{\"ok\":true}");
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
  if (currentApp != APP_YOUTUBE) {
    videoRelayEnabled = false;
    videoReceiving = false;
  }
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
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"Проверь SSID и пароль Wi-Fi (8–63 символа).\"}");
    return;
  }
  if (!addWifiProfile(ssid, pass)) {
    server.send(409, "application/json", "{\"ok\":false,\"error\":\"Сохранено максимум 5 сетей. Удали одну из сохранённых.\"}");
    return;
  }
  wifiManualDisconnect = false;
  const int index = findWifiProfile(ssid);
  if (index >= 0) startWifiProfile((uint8_t)index);
  server.send(202, "application/json", "{\"ok\":true,\"saved\":true}");
}

static void handleWifiDisconnect() {
  WiFi.disconnect(false, false);
  wifiManualDisconnect = true;
  lastAction = "Wi-Fi disconnected; saved profiles kept";
  server.send(200, "application/json", "{\"ok\":true,\"savedProfiles\":" + String(wifiProfileCount) + "}");
}

static const char PAGE[] PROGMEM = R"HTML(
<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#101820"><title>CHEATLAB Mac OS · TV Remote</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#090e16;color:#eef3f8;font:15px system-ui;padding:14px;background-image:radial-gradient(ellipse at 75% 8%,#244b61 0,transparent 42%),linear-gradient(145deg,#080d14,#142638);min-height:100vh}
main{max-width:980px;margin:auto}h1{font-size:25px;margin:6px 0}h2{font-size:18px;margin:2px 0 12px}.muted{color:#a7bacb}.card{border:1px solid #7691a655;background:#b9cddd18;backdrop-filter:blur(16px);padding:15px;margin:12px 0;border-radius:12px;box-shadow:0 10px 28px #0004}
button,input,textarea,select{font:inherit;padding:11px;background:#102338;color:#eef6ff;border:1px solid #7898b577;border-radius:8px;width:100%;margin:5px 0}button{cursor:pointer;background:linear-gradient(#587f9f,#2c506d);font-weight:650}button:active{filter:brightness(1.2)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px}.grid button{min-height:54px}
.sd-files{display:grid;gap:6px;margin:10px 0}.sd-entry{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:6px;align-items:center;padding:7px;border:1px solid #7898b533;background:#071321}.sd-entry button,.sd-entry a{width:auto;margin:0;padding:7px 9px;font-size:12px;text-decoration:none}.sd-entry .sd-open{overflow:hidden;text-overflow:ellipsis;text-align:left;white-space:nowrap}.sd-entry small{font-size:10px;opacity:.7}.sd-editor{border:1px solid #7898b533;padding:10px;margin-top:12px}.sd-editor label{display:block;color:#a7bacb;font-size:10px;letter-spacing:1px;margin:8px 0 3px}.sd-editor textarea{width:100%;min-height:180px}.sd-toolbar{display:flex;justify-content:space-between;align-items:center;gap:8px;color:#a7bacb;font-size:11px}
.tv-remote-card{background:linear-gradient(155deg,#101d2d,#08121e 78%);border:1px solid #6f91b055;padding:18px}body.remote-only{padding:10px;background:#070a0e}body.remote-only main{max-width:540px;padding:0 0 24px}body.remote-only main>section:not(#tvRemotePanel){display:none!important}body.remote-only main>h1,body.remote-only main>p{display:none!important}body.remote-only #tvRemotePanel{display:block!important;margin:0;min-height:calc(100vh - 20px);padding:14px;border-color:#26394c}body.remote-only .tv-remote-body{margin:8px auto 12px;padding:12px;border-radius:18px}body.remote-only .remote-grid{grid-template-rows:repeat(6, minmax(54px, 9vh));gap:7px;max-width:340px}body.remote-only .remote-grid button{font-size:13px;touch-action:manipulation;user-select:none;-webkit-tap-highlight-color:transparent}body.remote-only .tv-learn-box{padding:11px}body.remote-only .tv-title-row h2{font-size:23px}body.remote-only .tv-remote-card>small{display:block;line-height:1.45}
.tv-title-row{display:flex;justify-content:space-between;align-items:flex-start;gap:14px}.tv-title-row h2{font-size:25px;letter-spacing:-.7px;margin:2px 0 5px}.tv-title-row p{margin:0 0 14px;max-width:440px;font-size:13px}
.tv-eyebrow{font-size:10px;letter-spacing:2px;color:#7eb9e7;font-weight:800}.tv-online-pill{border:1px solid #78a7d855;color:#aedcff;border-radius:20px;padding:7px 10px;font-size:10px;letter-spacing:1px;white-space:nowrap;margin-top:8px}
.tv-remote-body{max-width:460px;margin:10px auto 16px;padding:16px;background:linear-gradient(165deg,#17283c,#0b1726);border:1px solid #9bbbd522;border-radius:24px;box-shadow:inset 0 1px 0 #ffffff12,0 16px 35px #0005}
.tv-device-label{display:flex;justify-content:space-between;gap:8px;font-size:9px;letter-spacing:1.5px;color:#7294b2;font-weight:800;padding:0 7px 9px}
.remote-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:repeat(6,58px);gap:8px;max-width:360px;margin:0 auto 15px}
.remote-grid button{width:100%;height:100%;min-height:0;margin:0;padding:4px;border-radius:17px;border:1px solid #8aacca2c;background:linear-gradient(155deg,#335776,#1a344e);color:#eaf5ff;font-size:12px;line-height:1.15;white-space:pre-line;box-shadow:inset 0 1px 0 #ffffff14,0 4px 8px #0004}
.remote-grid button:active{transform:scale(.97);filter:brightness(1.3)}
.remote-grid button.missing{background:linear-gradient(155deg,#172a3d,#122235);border:1px dashed #7e9bb855;color:#70869a;box-shadow:none}
.remote-grid button.power-key{background:linear-gradient(155deg,#b34e58,#702e3a);border-color:#ff9e9e55;color:white}
.remote-grid button.nav-key{border-radius:50%;font-size:15px;background:linear-gradient(155deg,#3b6586,#1e405e)}
.remote-grid button.ok-key{border-radius:50%;background:linear-gradient(155deg,#9ab9d2,#587d9e);color:#07111b;font-weight:900}
.remote-grid button[data-id="0"]{grid-area:1/3}
.remote-grid button[data-id="5"]{grid-area:1/1}
.remote-grid button[data-id="11"]{grid-area:1/2}
.remote-grid button[data-id="6"]{grid-area:2/2}
.remote-grid button[data-id="8"]{grid-area:3/1}
.remote-grid button[data-id="10"]{grid-area:3/2}
.remote-grid button[data-id="9"]{grid-area:3/3}
.remote-grid button[data-id="7"]{grid-area:4/2}
.remote-grid button[data-id="1"]{grid-area:5/1}
.remote-grid button[data-id="3"]{grid-area:5/3}
.remote-grid button[data-id="2"]{grid-area:6/1}
.remote-grid button[data-id="4"]{grid-area:6/3}
.tv-learn-box{padding:14px;background:#081522;border:1px solid #76a3c633;border-radius:16px}
.tv-learn-heading{display:flex;align-items:center;justify-content:space-between;font-size:13px;margin:0 2px 7px}.tv-learn-heading span{font-size:9px;letter-spacing:1px;color:#8ab9dc}
.tv-learn-status{font-size:12px;min-height:35px;padding:8px 10px;color:#a8d7fb;background:#132b40;border-radius:9px;margin:7px 0;line-height:1.45}
.tv-learn-status.waiting{color:#ffe0a2;background:#3c2d16}.tv-learn-status.captured{color:#a7f3ca;background:#103427}.tv-learn-status.error{color:#ffb5b5;background:#3a1c24}
.tv-remote-card button:disabled{opacity:.42;cursor:not-allowed;filter:grayscale(.4)}
.tv-remote-card .tv-stop{background:linear-gradient(#584454,#3c2736)}.tv-remote-card .tv-delete{background:linear-gradient(#563f49,#392a33)}
.row{display:grid;grid-template-columns:1fr 1fr;gap:8px}.pill{display:inline-block;padding:4px 8px;border:1px solid #ffffff44;border-radius:20px;color:#c6e8ff;font-size:12px}
textarea{min-height:180px;resize:vertical;font:13px ui-monospace,monospace;line-height:1.55}.codehelp{font:12px ui-monospace,monospace;white-space:pre-wrap;background:#071321;padding:10px;border-radius:8px;color:#c9e8ff}
#screen{width:100%;max-width:720px;aspect-ratio:16/9;object-fit:contain;background:#02060a;border:1px solid #9bb9d677;border-radius:8px;image-rendering:pixelated}
small{color:#b4cadb}.tab{margin-right:5px}.status{min-height:24px;color:#9fd7ff}.check{display:flex;align-items:center;gap:10px}.check input{width:auto}.net{border-top:1px solid #ffffff24;padding:8px 0}.profile-list{display:grid;gap:6px;margin:10px 0}.wifi-profile{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px;border:1px solid #7898b533;background:#071321;font-size:12px}.wifi-profile button{width:auto;padding:6px 9px;margin:0}.wifi-profile .active{color:#a7f3ca}
</style></head><body><main>
<h1>CHEATLAB Mac OS <span class="pill" id="version">M5StickS3</span></h1>
<p class="muted">Локальная панель устройства · ПК и телефон · для быстрого пульта откройте адрес с ?remote=1</p>
<section class="card"><div class="row"><b id="device">Подключение…</b><span class="pill" id="online">ONLINE</span></div><div id="state" class="muted">Получение состояния устройства…</div></section>
<section class="card"><h2>Рабочий стол</h2><div class="grid" id="apps"></div></section>
<section class="card" id="mouseCard">
<h2>AIR MOUSE · ГИРОСКОП</h2>
<p class="muted">Поворачивай StickS3, чтобы двигать курсор Windows. Синяя передняя кнопка A — ЛКМ, кнопка B — ПКМ.</p>
<div class="row"><b id="mouseStatus" class="status">IMU READY / OFF</b><button onclick="setMouseMode(true)">Включить мышь</button></div>
<div class="row"><button onclick="setMouseMode(false)">Выключить мышь</button><a href="https://github.com/tatarhost/cheatlab/actions/workflows/stick-mouse-exe.yml">StickMouse для Windows</a></div>
<small>Для системного курсора запусти StickMouse на ПК и укажи IP стика. Сайт сам не имеет права управлять курсором Windows.</small>
</section>
<section class="card" id="otaCard">
<h2>CHEATLAB BOOT · ОБНОВЛЕНИЯ</h2>
<p class="muted">Проверка наших прошивок через HTTPS. Новая версия пишется в свободный OTA-слот; работающая система не стирается заранее.</p>
<div class="row"><select id="otaTarget"><option value="mac">CHEATLAB Mac OS</option><option value="spisal">Spisal OS</option><option value="custom">Внешняя прошивка по HTTPS</option></select><button onclick="checkOta()">Проверить обновления</button></div>
<label for="customOtaManifest">Внешний OTA-манифест (только HTTPS)</label>
<input id="customOtaManifest" type="url" maxlength="512" placeholder="https://example.com/sticks3/ota.txt" autocomplete="off">
<small>Манифест должен содержать CHEATLAB_OTA_V1, chip=ESP32-S3, layout=default_8MB_ota, URL BIN, размер и SHA-256. Устанавливай только прошивку от доверенного автора.</small>
<div id="otaStatus" class="status">Подключи стик к Wi-Fi с интернетом.</div>
<button id="otaInstall" onclick="installOta()" disabled>Установить выбранную систему</button>
<small>Устанавливаются только проверенные сборки CHEATLAB для M5StickS3 и подходящей OTA-разметки. Неизвестные сторонние BIN не прошиваются автоматически.</small>
</section>
<section class="card" id="sdCard">
<h2>microSD · Диспетчер файлов</h2>
<p class="muted">Карта памяти через HAT2 · просмотр, папки, текстовые файлы, загрузка и скачивание.</p>
<div class="row"><b id="sdStatus" class="status">Проверяем карту…</b><button onclick="mountSD()">Повторить подключение</button></div>
<div class="row"><input id="sdPath" value="/" placeholder="Путь к папке"><button onclick="openSDPath()">Открыть папку</button></div>
<div class="row"><input id="sdFolderName" maxlength="48" placeholder="Новая папка"><button onclick="createSDFolder()">Создать папку</button></div>
<div id="sdFiles" class="sd-files">Список файлов появится здесь.</div>
<div class="row"><input id="sdUploadFiles" type="file" multiple><button onclick="uploadSDFiles()">Загрузить на карту</button></div>
<div class="sd-editor">
<label for="sdFileName">ИМЯ ТЕКСТОВОГО ФАЙЛА</label>
<input id="sdFileName" maxlength="64" placeholder="Например, notes.txt">
<label for="sdEditor">СОДЕРЖИМОЕ · РЕДАКТОР ДО 16 КБ</label>
<textarea id="sdEditor" spellcheck="false" placeholder="Выбери текстовый файл или создай новый…"></textarea>
<div class="row"><button onclick="saveSDFile()">Сохранить текст</button><button onclick="newSDFile()">Новый файл</button></div>
<div id="sdMessage" class="status"></div>
</div>
<small>Карта не форматируется автоматически. Если модуль не определяется, проверь посадку HAT, питание и SPI-пины. Загрузка одного файла ограничена 16 МиБ.</small>
</section>
<section class="card tv-remote-card" id="tvRemotePanel">
<div class="tv-title-row"><div><div class="tv-eyebrow">CHEATLAB · ИК-ПУЛЬТ</div><h2>Универсальный пульт</h2><p class="muted">Управляй телевизором с телефона. Сигналы можно обучить с оригинального пульта любой марки, включая совместимые модели Sber.</p></div><div class="tv-online-pill" id="tvHardware">IR CHECK</div></div>
<div class="tv-remote-body">
<div class="tv-device-label"><span>TV REMOTE · 12 КОМАНД</span><span id="tvSavedCount">0 / 12 KEYS</span></div>
<div id="tvKeys" class="remote-grid"></div>
<div class="tv-learn-box" id="tvLearnBox">
<div class="tv-learn-heading"><b>Добавить команды своего ТВ</b><span id="tvLearnStep">ШАГ 1 / 2</span></div>
<div class="row"><select id="tvSlot" aria-label="Кнопка пульта"></select><input id="tvName" maxlength="24" placeholder="Название кнопки"></div>
<div class="row"><button id="learnTvButton" onclick="learnTVKey()">СЧИТАТЬ СИГНАЛ</button><button id="saveTVButton" onclick="saveTVKey()" disabled>СОХРАНИТЬ</button></div>
<div class="row"><select id="irCarrier" aria-label="Частота ИК"><option value="36000">36 kHz</option><option value="38000" selected>38 kHz</option><option value="40000">40 kHz</option><option value="56000">56 kHz</option></select><button class="tv-stop" onclick="cancelTVLearn()">ОТМЕНИТЬ</button></div>
<div id="tvLearnStatus" class="tv-learn-status">Выбери кнопку и нажми «Считать сигнал».</div>
</div>
<div class="row"><button class="tv-delete" onclick="deleteTVKey()">Удалить выбранный сигнал</button><button onclick="loadTVKeys()">Обновить список</button></div>
</div>
<small>Сначала выбери пустую кнопку → «Считать сигнал» → нажми эту кнопку на родном пульте, направив его на стик с расстояния более 30 см → «Сохранить». Для управления наведи ИК-окно стика на телевизор. Сохранённые команды остаются в памяти после перезагрузки.</small>
</section>
<section class="card"><h2>Screen Mirror · трансляция дисплея</h2><canvas id="screen" width="240" height="135"></canvas><div class="row"><button onclick="startMirror()">Включить трансляцию</button><button onclick="stopMirror()">Остановить</button></div><small>Показывает фактическое изображение LCD M5StickS3 в браузере.</small></section>
<section class="card"><h2>▶ PocketTube · YouTube на M5StickS3</h2>
<p class="muted">Открой PocketTube на ПК. Браузер захватывает вкладку YouTube и передаёт на стик кадры 240×135. Устройство не сохраняет видео на Flash.</p>
<div class="row"><button onclick="openVideoApp()">Открыть YouTube на стике</button><button onclick="stopVideoRelay()">Остановить трансляцию</button></div>
<div id="videoInfo" class="status">Ожидание веб-клиента PocketTube на ПК.</div>
<small>Открой https://cheatlab.fun/pockettube.html на ПК. Оба устройства должны быть в одной домашней Wi-Fi сети. Не оставляй ПК подключённым к MACOS-STICK: точка доступа нужна только для первоначальной настройки.</small>
</section>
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
<section class="card" id="wifiCard">
<h2>Wi-Fi / Домашняя сеть</h2>
<p class="muted">Подключи стик к тому же роутеру, что и ПК. Тогда ПК останется в интернете — подключаться к точке MACOS-STICK для обычной работы не нужно.</p>
<div class="row"><input id="ssid" placeholder="Имя домашней сети (SSID)" autocomplete="off"><input id="password" type="password" placeholder="Пароль Wi-Fi" autocomplete="new-password"></div>
<div class="row"><button onclick="connectWifi()">Подключить стик к роутеру</button><button onclick="disconnectWifi()">Отключить Wi-Fi</button></div>
<div id="wifiStatus" class="status">Проверяем подключение…</div>
<div class="profile-list" id="wifiProfiles">Сохранённые сети загружаются…</div>
<div id="msg" class="status"></div>
<small>Стик хранит до пяти сетей и паролей в памяти устройства и автоматически перебирает сохранённые сети при потере связи. Пароли в списке не отображаются.</small>
</section>
<section class="card"><h2>Таймер</h2><div class="row"><input id="seconds" type="number" min="1" max="3600" value="60"><button onclick="timer()">Запустить</button></div><button onclick="stopTimer()">Остановить</button></section>
</main><script>
const $=id=>document.getElementById(id);
if(new URLSearchParams(location.search).get("remote")==="1")document.body.classList.add("remote-only");
const appNames=['Finder','Notes','Wi-Fi','Clock','Settings','About','TV Remote','AppLab','Mirror','YouTube','Air Mouse'];
const appIcons=['📁','📝','📶','⏱','⚙','ⓘ','📺','⌘','▣','▶','🖱'];
$('apps').replaceChildren(...appNames.map((name,i)=>{const b=document.createElement('button');b.textContent=appIcons[i]+' '+name;b.onclick=()=>post('/api/app',{app:i}).then(refresh).catch(showError);return b;}));
async function post(path,data){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(data)});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'HTTP '+r.status);return d;}
function showError(e){$('msg').textContent='Ошибка: '+e.message;}
async function refresh(){try{const d=await(await fetch('/api/state',{cache:'no-store'})).json();$('device').textContent=d.name+' '+d.version;$('version').textContent='v'+d.version;$('online').textContent=d.staConnected?'ROUTER CONNECTED':'SETUP AP';$('state').textContent='Открыто: '+d.app+' · RAM: '+d.heap+' байт · Клиентов точки: '+d.apClients+' · '+d.lastAction;if($('wifiStatus'))$('wifiStatus').textContent=d.staConnected?'ПОДКЛЮЧЕНО К '+d.staSsid+' · IP СТИКА: '+d.staIp+' · СИГНАЛ '+d.rssi+' dBm':'НЕ ПОДКЛЮЧЕНО К РОУТЕРУ · Точка настройки: '+d.apIp;if(document.activeElement!==$('note'))$('note').value=d.note;if($('videoInfo'))$('videoInfo').textContent=d.videoRelayEnabled?(d.videoReceiving?'Передача идёт · '+d.videoFps+' FPS · кадров: '+d.videoFrames:'Режим включён · ожидание кадров от браузера'):'Трансляция выключена';}catch(e){$('online').textContent='OFFLINE';$('state').textContent='Нет связи со стиком.';if($('wifiStatus'))$('wifiStatus').textContent='Не удалось обновить состояние Wi-Fi.';}}
async function openVideoApp(){try{await post('/api/app',{app:9});$('videoInfo').textContent='Открой страницу PocketTube в браузере ПК и запусти трансляцию.';refresh();}catch(e){showError(e);}}
async function stopVideoRelay(){try{await post('/api/video/stop',{});$('videoInfo').textContent='Трансляция остановлена.';refresh();}catch(e){showError(e);}}
async function saveNote(){try{await post('/api/note',{note:$('note').value});$('msg').textContent='Заметка сохранена.';refresh();}catch(e){showError(e);}}
async function timer(){try{await post('/api/timer',{seconds:$('seconds').value});$('msg').textContent='Таймер запущен.';refresh();}catch(e){showError(e);}}
async function stopTimer(){try{await post('/api/timer',{seconds:0});refresh();}catch(e){showError(e);}}
let wifiPollTimer=null;
async function connectWifi(){const ssid=$('ssid').value.trim();if(!ssid){$('msg').textContent='Введи имя домашней Wi-Fi сети.';return;}try{await post('/api/wifi/connect',{ssid,password:$('password').value});$('msg').textContent='Подключение начато. Стик проверит сеть до 25 секунд.';$('wifiStatus').textContent='ПОДКЛЮЧАЕМСЯ К '+ssid+'…';if(wifiPollTimer)clearInterval(wifiPollTimer);let checks=0;wifiPollTimer=setInterval(async()=>{checks++;await refresh();try{const d=await(await fetch('/api/state',{cache:'no-store'})).json();if(d.staConnected){clearInterval(wifiPollTimer);wifiPollTimer=null;$('msg').textContent='Готово. Запомни IP стика: '+d.staIp+'; теперь подключи ПК к обычному роутеру.';$('ssid').value='';$('password').value='';}else if(checks>=25){clearInterval(wifiPollTimer);wifiPollTimer=null;$('msg').textContent='Пока нет соединения. Проверь пароль, частоту 2.4 ГГц и доступность роутера.';}}catch(e){if(checks>=25){clearInterval(wifiPollTimer);wifiPollTimer=null;$('msg').textContent='Связь с панелью потеряна. Возможно, точка доступа сменила канал: верни ПК на домашний Wi-Fi и попробуй открыть панель по IP стика.';}}},1000);}catch(e){showError(e);}}
async function disconnectWifi(){if(wifiPollTimer){clearInterval(wifiPollTimer);wifiPollTimer=null;}try{await post('/api/wifi/disconnect',{});$('msg').textContent='Стик отключён от домашнего роутера.';refresh();}catch(e){showError(e);}}
async function loadWifiProfiles(){
  try{
    const d=await(await fetch('/api/wifi/profiles',{cache:'no-store'})).json();
    const root=$('wifiProfiles');root.replaceChildren();
    if(!d.items||!d.items.length){root.textContent='Сохранённых сетей пока нет.';return;}
    for(const x of d.items){
      const row=document.createElement('div');row.className='wifi-profile';
      const name=document.createElement('span');name.textContent=x.ssid+(x.connected?' · ПОДКЛЮЧЕНО':'');if(x.connected)name.className='active';
      const forget=document.createElement('button');forget.textContent='Забыть';
      forget.onclick=async()=>{try{await post('/api/wifi/forget',{index:x.index});await loadWifiProfiles();}catch(e){showError(e);}};
      row.append(name,forget);root.append(row);
    }
  }catch(e){$('wifiProfiles').textContent='Не удалось загрузить список сетей.';}
}
async function setMouseMode(enabled){
  try{const d=await post('/api/mouse/enable',{enabled:enabled?'1':'0'});$('mouseStatus').textContent=d.enabled?'AIR MOUSE ON · A=ЛКМ · B=ПКМ':'AIR MOUSE OFF';}
  catch(e){$('mouseStatus').textContent='Ошибка IMU: '+e.message;}
}
async function refreshMouseStatus(){
  try{const d=await(await fetch('/api/mouse/state',{cache:'no-store'})).json();$('mouseStatus').textContent=d.enabled?'AIR MOUSE ON · A=ЛКМ · B=ПКМ':'IMU READY / OFF';}
  catch(e){$('mouseStatus').textContent='IMU недоступен.';}
}
let otaCheckedTarget='';
let otaAvailable=false;
async function checkOta(){
  const target=$('otaTarget').value;
  const manifest=target==='custom'?$('customOtaManifest').value.trim():'';
  if(target==='custom'&&!manifest.startsWith('https://')){$('otaStatus').textContent='Введи HTTPS-ссылку на OTA-манифест.';return;}
  $('otaStatus').textContent='Проверяю OTA-манифест…';$('otaInstall').disabled=true;otaAvailable=false;
  try{
    const params=new URLSearchParams({target,manifest});
    const d=await(await fetch('/api/update/check?'+params.toString(),{cache:'no-store'})).json();
    if(!d.ok)throw new Error(d.error||'Ошибка проверки');
    otaCheckedTarget=target;otaAvailable=!!d.updateAvailable;
    $('otaStatus').textContent=d.name+' · версия '+d.version+' · установлена '+d.current+(otaAvailable?' · есть обновление':' · актуально');
    $('otaInstall').disabled=!otaAvailable;
  }catch(e){$('otaStatus').textContent='Проверка не удалась: '+e.message;}
}
async function installOta(){
  if(!otaAvailable||otaCheckedTarget!==$('otaTarget').value)return;
  if(!confirm('Установить '+$('otaTarget').selectedOptions[0].textContent+'? Стик перезапустится.'))return;
  $('otaInstall').disabled=true;$('otaStatus').textContent='Загружаю и проверяю BIN. Не отключай питание…';
  try{const manifest=otaCheckedTarget==='custom'?$('customOtaManifest').value.trim():'';const d=await post('/api/update/install',{target:otaCheckedTarget,manifest});$('otaStatus').textContent=d.restarting?'Обновление записано. Перезагрузка…':'Готово.';}
  catch(e){$('otaStatus').textContent='Обновление не установлено: '+e.message;$('otaInstall').disabled=false;}
}


const tvDefaultNames=['Power','Volume +','Volume -','Mute','Input','Menu','Up','Down','Left','Right','OK','Back'];
$('tvSlot').replaceChildren(...tvDefaultNames.map((name,i)=>{const o=document.createElement('option');o.value=i;o.textContent=(i+1)+'. '+name;return o;}));
$('tvSlot').addEventListener('change',()=>{$('tvName').value=tvDefaultNames[Number($('tvSlot').value)||0];});
$('tvSlot').dispatchEvent(new Event('change'));
let irPollTimer=null;
let irLastState=null;
function chooseTVSlot(id){$('tvSlot').value=String(id);$('tvSlot').dispatchEvent(new Event('change'));$('tvLearnStatus').textContent='Выбрана кнопка '+tvDefaultNames[id]+'. Нажми «Считать сигнал».';$('tvLearnBox').scrollIntoView({behavior:'smooth',block:'center'});}
function setTVStatus(text,kind=''){const el=$('tvLearnStatus');el.textContent=text;el.className='tv-learn-status '+kind;}
async function loadTVKeys(){
  try{
    const d=await(await fetch('/api/ir/list',{cache:'no-store'})).json();irLastState=d;
    const items=d.items||[];
    $('tvKeys').replaceChildren(...items.map(x=>{
      const b=document.createElement('button');b.dataset.id=x.id;
      const label=x.saved?x.name:x.name+'\n+ обучить';
      b.textContent=label;
      b.className=x.saved?'saved':'missing';
      if(x.id===0)b.classList.add('power-key');
      if([6,7,8,9].includes(x.id))b.classList.add('nav-key');
      if(x.id===10)b.classList.add('ok-key');
      b.setAttribute('aria-label',(x.saved?'Отправить ':'Обучить ')+x.name);
      b.onclick=()=>x.saved?sendTVKey(x.id):chooseTVSlot(x.id);
      return b;
    }));
    $('tvSavedCount').textContent=d.savedCount+' / 12 KEYS';
    $('tvHardware').textContent=!d.receiverReady?'RX OFF':!d.transmitterReady?'TX OFF':'IR READY';
    $('tvHardware').style.color=(!d.receiverReady||!d.transmitterReady)?'#ffb5b5':'#a9e7c7';
    $('saveTVButton').disabled=!d.captured;
    $('learnTvButton').disabled=!d.receiverReady||d.learning;
    $('tvLearnStep').textContent=d.learning?'СЛУШАЮ · '+d.remainingSeconds+' СЕК':'ШАГ 1 / 2';
    if(!d.receiverReady)setTVStatus(d.error||'IR-приёмник не готов. Перезагрузи стик.','error');
    else if(d.learning){
      const noise=d.noiseSymbols?' · короткий шум отброшен':'';
      setTVStatus('Приём включён. Нажми кнопку на оригинальном пульте, направив его на стик. Осталось '+d.remainingSeconds+' сек.'+noise,'waiting');
    }else if(d.captured)setTVStatus('Сигнал захвачен: '+d.capturedSymbols+' импульсов. Теперь нажми «Сохранить».','captured');
    else if(d.error)setTVStatus(d.error,'error');
    else setTVStatus('Готов к обучению. Выбери кнопку на пульте и нажми «Считать сигнал».');
    if(d.learning&&!irPollTimer)irPollTimer=setInterval(loadTVKeys,250);
    if(!d.learning&&irPollTimer){clearInterval(irPollTimer);irPollTimer=null;}
  }catch(e){setTVStatus('Нет связи с ИК-приёмником: '+e.message,'error');}
}
async function learnTVKey(){
  try{
    if(irPollTimer){clearInterval(irPollTimer);irPollTimer=null;}
    setTVStatus('Включаю ИК-приёмник…','waiting');
    $('learnTvButton').disabled=true;
    await post('/api/ir/learn',{id:$('tvSlot').value,name:$('tvName').value});
    await loadTVKeys();
  }catch(e){setTVStatus('Не удалось начать обучение: '+e.message,'error');}
  finally{$('learnTvButton').disabled=!!(irLastState&&(!irLastState.receiverReady||irLastState.learning));}
}
async function saveTVKey(){
  try{
    await post('/api/ir/save',{id:$('tvSlot').value,name:$('tvName').value});
    setTVStatus('Сигнал сохранён. Нажми соответствующую кнопку на виртуальном пульте, чтобы отправить его телевизору.','captured');
    await loadTVKeys();
  }catch(e){setTVStatus('Не удалось сохранить: '+e.message,'error');}
}
async function sendTVKey(id){
  const key=(irLastState?.items||[]).find(x=>x.id===id);
  if(!key||!key.saved){chooseTVSlot(id);return;}
  setTVStatus('Отправляю ИК-команду «'+key.name+'» на телевизор…','waiting');
  try{
    await post('/api/ir/send',{id,carrier:$('irCarrier').value});
    setTVStatus('Команда «'+key.name+'» отправлена. Направь ИК-окно стика на телевизор.','captured');
  }catch(e){setTVStatus('Ошибка отправки: '+e.message,'error');}
}
async function deleteTVKey(){
  try{
    await post('/api/ir/delete',{id:$('tvSlot').value});
    setTVStatus('Сохранённая команда удалена.');
    await loadTVKeys();
  }catch(e){setTVStatus(e.message,'error');}
}
async function cancelTVLearn(){
  try{
    await post('/api/ir/cancel',{});
    if(irPollTimer){clearInterval(irPollTimer);irPollTimer=null;}
    setTVStatus('Обучение отменено.');
    await loadTVKeys();
  }catch(e){setTVStatus(e.message,'error');}
}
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
let sdCurrentPath='/';
let sdEditingPath='';
const sdBytes=n=>{if(!n)return '0 B';const u=['B','KB','MB','GB'];let i=0,v=n;while(v>=1024&&i<u.length-1){v/=1024;i++;}return v.toFixed(i?1:0)+' '+u[i];};
async function sdApi(path,opts={}){const r=await fetch(path,Object.assign({cache:'no-store'},opts));const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||('HTTP '+r.status));return d;}
async function mountSD(){ $('sdStatus').textContent='Подключаем microSD…';try{await sdApi('/api/sd/mount',{method:'POST'});await refreshSD();}catch(e){$('sdStatus').textContent='Карта не найдена: '+e.message;$('sdFiles').textContent='Проверь HAT2 и нажми «Повторить подключение».';}}
async function refreshSD(){try{const d=await sdApi('/api/sd/status');if(!d.ready){$('sdStatus').textContent='microSD не обнаружена · SPI GPIO '+d.sck+'/'+d.miso+'/'+d.mosi+'/'+d.cs;$('sdFiles').textContent='Карта не смонтирована. Проверь подключение модуля и нажми повторное подключение.';return;}$('sdStatus').textContent=d.type+' · Всего '+sdBytes(d.totalBytes)+' · Занято '+sdBytes(d.usedBytes)+' · Свободно '+sdBytes(d.freeBytes);await listSD(sdCurrentPath);}catch(e){$('sdStatus').textContent='Ошибка microSD: '+e.message;}}
async function listSD(path){sdCurrentPath=path||'/';$('sdPath').value=sdCurrentPath;$('sdFiles').textContent='Читаем папку…';try{const d=await sdApi('/api/sd/list?path='+encodeURIComponent(sdCurrentPath));const root=$('sdFiles');root.replaceChildren();if(sdCurrentPath!=='/'){const up=document.createElement('button');up.className='sd-open';up.textContent='↑ ..';up.onclick=()=>listSD(sdCurrentPath.substring(0,sdCurrentPath.lastIndexOf('/'))||'/');root.append(up);}if(!d.items.length){const empty=document.createElement('small');empty.textContent='Папка пустая';root.append(empty);}for(const item of d.items){const row=document.createElement('div');row.className='sd-entry';const open=document.createElement('button');open.className='sd-open';open.textContent=(item.directory?'📁 ':'📄 ')+item.name;open.onclick=()=>item.directory?listSD(item.path):openSDFile(item.path);row.append(open);const meta=document.createElement('small');meta.textContent=item.directory?'ПАПКА':sdBytes(item.size);row.append(meta);const actions=document.createElement('span');const down=document.createElement('a');down.href='/api/sd/download?path='+encodeURIComponent(item.path);down.textContent='↓';down.title='Скачать';actions.append(down);const del=document.createElement('button');del.textContent='×';del.title='Удалить';del.onclick=()=>deleteSDPath(item.path,item.directory);actions.append(del);row.append(actions);root.append(row);}if(d.truncated){const note=document.createElement('small');note.textContent='Показаны первые 80 элементов.';root.append(note);}}catch(e){$('sdFiles').textContent='Ошибка: '+e.message;}}
async function openSDPath(){await listSD($('sdPath').value.trim()||'/');}
async function openSDFile(path){try{const d=await sdApi('/api/sd/read?path='+encodeURIComponent(path));sdEditingPath=path;$('sdFileName').value=path.substring(path.lastIndexOf('/')+1);$('sdEditor').value=d.content;$('sdMessage').textContent='Открыт '+path+' · текстовый редактор';$('sdEditor').scrollIntoView({behavior:'smooth',block:'center'});}catch(e){$('sdMessage').textContent=e.message+' — можно скачать файл кнопкой ↓.';}}
function newSDFile(){sdEditingPath='';$('sdFileName').value='notes.txt';$('sdEditor').value='';$('sdMessage').textContent='Новый текстовый файл в папке '+sdCurrentPath;}
async function saveSDFile(){const name=$('sdFileName').value.trim();if(!name||name.includes('/')||name.includes('\\\\')){$('sdMessage').textContent='Введи корректное имя файла без слешей.';return;}const path=sdEditingPath||((sdCurrentPath==='/'?'':sdCurrentPath)+'/'+name);try{await sdApi('/api/sd/save',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({path,content:$('sdEditor').value})});sdEditingPath=path;$('sdMessage').textContent='Сохранено: '+path;await listSD(sdCurrentPath);}catch(e){$('sdMessage').textContent='Не удалось сохранить: '+e.message;}}
async function createSDFolder(){const name=$('sdFolderName').value.trim();if(!name||name.includes('/')||name.includes('\\\\'))return;const path=(sdCurrentPath==='/'?'':sdCurrentPath)+'/'+name;try{await sdApi('/api/sd/mkdir',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({path})});$('sdFolderName').value='';await listSD(sdCurrentPath);}catch(e){$('sdMessage').textContent=e.message;}}
async function deleteSDPath(path,isDir){if(!confirm('Удалить '+(isDir?'папку':'файл')+' '+path+'?'))return;try{await sdApi('/api/sd/delete',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({path})});if(sdEditingPath===path){sdEditingPath='';$('sdEditor').value='';}$('sdMessage').textContent='Удалено: '+path;await listSD(sdCurrentPath);}catch(e){$('sdMessage').textContent='Не удалось удалить: '+e.message;}}
async function uploadSDFiles(){const files=[...$('sdUploadFiles').files];if(!files.length){$('sdMessage').textContent='Сначала выбери файлы.';return;}for(const file of files){try{const form=new FormData();form.append('file',file,file.name);const r=await fetch('/api/sd/upload?path='+encodeURIComponent(sdCurrentPath),{method:'POST',body:form});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||('HTTP '+r.status));$('sdMessage').textContent='Загружен '+file.name;}catch(e){$('sdMessage').textContent='Ошибка '+file.name+': '+e.message;return;}}$('sdUploadFiles').value='';await listSD(sdCurrentPath);}

let mirrorTimer=null;
async function mirrorFrame(){try{const r=await fetch('/api/screen/frame',{cache:'no-store'});if(!r.ok)throw new Error('frame '+r.status);const b=await r.arrayBuffer();const pix=new Uint16Array(b);const canvas=$('screen'),ctx=canvas.getContext('2d');const image=ctx.createImageData(240,135);for(let i=0;i<pix.length&&i<240*135;i++){const p=pix[i];const k=i*4;image.data[k]=((p>>11)&31)*255/31;image.data[k+1]=((p>>5)&63)*255/63;image.data[k+2]=(p&31)*255/31;image.data[k+3]=255;}ctx.putImageData(image,0,0);}catch(e){$('appStatus').textContent='Зеркалирование: '+e.message;}}
function startMirror(){if(mirrorTimer)return;mirrorFrame();mirrorTimer=setInterval(mirrorFrame,250);}
function stopMirror(){if(mirrorTimer){clearInterval(mirrorTimer);mirrorTimer=null;}}
refresh();loadApps().then(loadApp);loadTVKeys();refreshSD();loadWifiProfiles();refreshMouseStatus();setInterval(()=>{refresh();loadWifiProfiles();refreshMouseStatus();},5000);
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
  M5.Speaker.end();
  M5.Display.setRotation(1);
  M5.Display.setBrightness(220);
  prefs.begin("macos", false);
  loadWifiProfiles();
  fullApiAccess = prefs.getBool("fullapi", false);
  noteText = prefs.getString("note", noteText);
  if (!LittleFS.begin(true)) Serial.println("[MACOS] LittleFS mount failed");
  if (!mountSdCard()) Serial.println("[MACOS SD] Insert/check the Hat2 SD module and use Retry in File Manager");
  if (!setupIrHardware()) Serial.printf("[MACOS] IR hardware unavailable: %s\n", irHardwareError.c_str());
  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleep(false);
  IPAddress apIP(192, 168, 4, 1), apMask(255, 255, 255, 0);
  WiFi.softAPConfig(apIP, apIP, apMask);
  WiFi.softAP(AP_SSID, AP_PASS, 6, false, 4);
  portalDns.start(53, "*", apIP);
  Serial.println("[MACOS] Captive portal DNS started");
  if (wifiProfileCount) {
    wifiProfileIndex = -1;
    wifiRetryAt = millis() + 1000;
    serviceWifiProfiles();
  }

  server.on("/", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/api/state", HTTP_GET, handleState);
  server.on("/api/app", HTTP_POST, handleApp);
  server.on("/api/note", HTTP_POST, handleNote);
  server.on("/api/timer", HTTP_POST, handleTimer);
  server.on("/api/scan", HTTP_GET, handleScan);
  server.on("/api/wifi/connect", HTTP_POST, handleWifiConnect);
  server.on("/api/wifi/disconnect", HTTP_POST, handleWifiDisconnect);
  server.on("/api/wifi/profiles", HTTP_GET, handleWifiProfiles);
  server.on("/api/wifi/forget", HTTP_POST, handleWifiForget);
  server.on("/api/update/check", HTTP_GET, handleOtaCheck);
  server.on("/api/update/install", HTTP_POST, handleOtaInstall);
  server.on("/api/mouse/enable", HTTP_POST, handleMouseEnable);
  server.on("/api/mouse/state", HTTP_GET, handleMouseState);
  server.on("/api/apps", HTTP_GET, handleApps);
  server.on("/api/apps/code", HTTP_GET, handleAppCode);
  server.on("/api/apps/save", HTTP_POST, handleAppSave);
  server.on("/api/apps/run", HTTP_POST, handleAppRun);
  server.on("/api/apps/stop", HTTP_POST, handleAppStop);
  server.on("/api/apps/delete", HTTP_POST, handleAppDelete);
  server.on("/api/permissions", HTTP_POST, handlePermissions);
  server.on("/api/screen/frame", HTTP_GET, handleScreenFrame);
  server.on("/api/video/start", HTTP_OPTIONS, handlePocketTubePreflight);
  server.on("/api/video/stop", HTTP_OPTIONS, handlePocketTubePreflight);
  server.on("/api/video/status", HTTP_OPTIONS, handlePocketTubePreflight);
  server.on("/api/video/frame", HTTP_OPTIONS, handlePocketTubePreflight);
  server.on("/api/video/start", HTTP_POST, []() { sendPocketTubeCorsHeaders(); handleVideoStart(); });
  server.on("/api/video/stop", HTTP_POST, []() { sendPocketTubeCorsHeaders(); handleVideoStop(); });
  server.on("/api/video/status", HTTP_GET, []() { sendPocketTubeCorsHeaders(); handleVideoStatus(); });
  server.on("/api/video/frame", HTTP_POST, []() { sendPocketTubeCorsHeaders(); handleVideoFrame(); });
  server.on("/api/ir/list", HTTP_GET, handleIrList);
  server.on("/api/ir/learn", HTTP_POST, handleIrLearn);
  server.on("/api/ir/save", HTTP_POST, handleIrSave);
  server.on("/api/ir/send", HTTP_POST, handleIrSend);
  server.on("/api/ir/delete", HTTP_POST, handleIrDelete);
  server.on("/api/ir/cancel", HTTP_POST, handleIrCancel);
  server.on("/api/sd/status", HTTP_GET, handleSdStatus);
  server.on("/api/sd/mount", HTTP_POST, [](){ bool ok = mountSdCard(); server.send(ok ? 200 : 503, "application/json", ok ? "{\"ok\":true}" : "{\"ok\":false,\"error\":\"microSD mount failed\"}"); });
  server.on("/api/sd/list", HTTP_GET, handleSdList);
  server.on("/api/sd/read", HTTP_GET, handleSdRead);
  server.on("/api/sd/download", HTTP_GET, handleSdDownload);
  server.on("/api/sd/save", HTTP_POST, handleSdSave);
  server.on("/api/sd/mkdir", HTTP_POST, handleSdMkdir);
  server.on("/api/sd/delete", HTTP_POST, handleSdDelete);
  server.on("/api/sd/upload", HTTP_POST, finishSdUploadResponse, handleSdUploadStream);
  server.on("/generate_204", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/gen_204", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/hotspot-detect.html", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/library/test/success.html", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/connecttest.txt", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/ncsi.txt", HTTP_GET, [](){ server.send_P(200, "text/html; charset=utf-8", PAGE); });
  const char* requestHeaders[] = {"Origin", "Access-Control-Request-Method", "Access-Control-Request-Headers"};
  server.collectHeaders(requestHeaders, 3);
  server.onNotFound([]() {
    if (server.method() == HTTP_OPTIONS) {
      handlePocketTubePreflight();
      return;
    }
    handlePortalFallback();
  });
  server.begin();
  imuReady = M5.Imu.begin(nullptr, m5::board_t::board_M5StickS3);
  Serial.printf("[MACOS] IMU initialized after HTTP startup: %s\n", imuReady ? "yes" : "no");
  CheatLabOtaManager::markCurrentImageValid();
  drawScreen();
  Serial.printf("[MACOS] Mac OS %s ready at http://192.168.4.1\n", VERSION);
}

void loop() {
  M5.update();
  updateMouseMotion();
  processIrEvents();
  portalDns.processNextRequest();
  server.handleClient();
  serviceWifiProfiles();
  runScriptStep();
  const bool btnA = M5.BtnA.wasPressed();
  const bool btnB = M5.BtnB.wasPressed();
  if (mouseMode) {
    if (btnA) ++mouseLeftClicks;   // Blue/front button = left mouse click.
    if (btnB) ++mouseRightClicks; // Other button = right mouse click.
  } else {
    if (btnA) {
      currentApp = (currentApp + 1) % APP_COUNT;
      if (currentApp != APP_YOUTUBE) {
        videoRelayEnabled = false;
        videoReceiving = false;
      }
      drawScreen();
    }
    if (btnB) {
      if (currentApp == APP_WIFI) scanWifi();
      else if (currentApp == APP_YOUTUBE) { videoRelayEnabled = false; videoReceiving = false; }
      else if (currentApp == APP_NOTES) { noteText = "Hello from M5StickS3"; prefs.putString("note", noteText); }
      else if (currentApp == APP_CLOCK) timerActive = false;
      else if (currentApp == APP_APPS) scriptRunning = false;
      else if (currentApp == APP_MOUSE) {
        mouseMode = true;
        mouseLastSampleUs = micros();
        lastAction = "Air Mouse enabled";
      }
      lastAction = String("Selected ") + APP_NAMES[currentApp];
      drawScreen();
    }
  }
  if (timerActive && (int32_t)(millis() - timerDeadlineMs) >= 0) {
    timerActive = false;
    lastAction = "Timer finished";
  }
  if (millis() - lastDraw > 1000) {
    lastDraw = millis();
    if (currentApp == APP_CLOCK || currentApp == APP_WIFI || currentApp == APP_TV || currentApp == APP_YOUTUBE || currentApp == APP_MOUSE) {
      if (currentApp == APP_YOUTUBE && videoReceiving && millis() - videoLastFrameMs > 1800) {
        videoReceiving = false;
        lastAction = "Waiting for next YouTube frame";
        drawScreen();
      } else if (currentApp != APP_YOUTUBE || !videoReceiving) {
        drawScreen();
      }
    }
  }
  delay(5);
}
