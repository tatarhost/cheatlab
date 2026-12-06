#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <Update.h>
#include <esp_ota_ops.h>
#include <ctype.h>

struct CheatLabOtaManifest {
  String name;
  String version;
  String url;
  String sha256;
  uint32_t size = 0;
};

class CheatLabOtaManager {
 public:
  static bool fetch(const char* manifestUrl, CheatLabOtaManifest& out, String& error) {
    HTTPClient http;
    http.useBuiltinCACertBundle();
    http.setConnectTimeout(10000);
    http.setTimeout(18000);
    http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
    if (!http.begin(manifestUrl)) {
      error = "Не удалось открыть HTTPS-манифест.";
      return false;
    }
    const int status = http.GET();
    if (status != HTTP_CODE_OK) {
      error = String("Манифест: HTTP ") + status;
      http.end();
      return false;
    }
    String body = http.getString();
    http.end();
    if (body.length() == 0 || body.length() > 1200) {
      error = "Пустой или слишком большой манифест.";
      return false;
    }

    String values[7];
    const char* keys[7] = {"name","version","chip","url","sha256","size","layout"};
    int start = 0;
    while (start < body.length()) {
      int end = body.indexOf('\n', start);
      if (end < 0) end = body.length();
      String line = body.substring(start, end);
      line.trim();
      start = end + 1;
      if (!line.length() || line == "CHEATLAB_OTA_V1") continue;
      int equal = line.indexOf('=');
      if (equal <= 0) continue;
      String key = line.substring(0, equal);
      String value = line.substring(equal + 1);
      value.trim();
      for (int i = 0; i < 7; ++i) {
        if (key == keys[i]) values[i] = value;
      }
    }

    out.name = values[0];
    out.version = values[1];
    out.url = values[3];
    out.sha256 = values[4];
    out.size = (uint32_t)values[5].toInt();

    if (out.name.length() == 0 || out.version.length() == 0 ||
        values[2] != "ESP32-S3" || values[6] != "default_8MB_ota" ||
        !out.url.startsWith("https://cheatlab.fun/firmware/") ||
        out.sha256.length() != 64 || out.size < 10000) {
      error = "Манифест не подходит для M5StickS3 / ESP32-S3 / OTA-разметки.";
      return false;
    }
    for (size_t i = 0; i < out.sha256.length(); ++i) {
      if (!isxdigit((unsigned char)out.sha256[i])) {
        error = "Некорректная SHA-256 сумма в манифесте.";
        return false;
      }
    }
    error = "";
    return true;
  }

  static bool install(const CheatLabOtaManifest& manifest, String& error) {
    if (WiFi.status() != WL_CONNECTED) {
      error = "Сначала подключи стик к Wi-Fi с доступом в интернет.";
      return false;
    }

    HTTPClient http;
    http.useBuiltinCACertBundle();
    http.setConnectTimeout(12000);
    http.setTimeout(30000);
    http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
    if (!http.begin(manifest.url)) {
      error = "Не удалось открыть HTTPS-файл прошивки.";
      return false;
    }

    const int status = http.GET();
    if (status != HTTP_CODE_OK) {
      error = String("Загрузка прошивки: HTTP ") + status;
      http.end();
      return false;
    }
    const int contentLength = http.getSize();
    if (contentLength <= 0 || (uint32_t)contentLength != manifest.size) {
      error = "Размер BIN не совпадает с манифестом.";
      http.end();
      return false;
    }

    Update.setSHA256(manifest.sha256.c_str());
    if (!Update.begin(manifest.size, U_FLASH)) {
      error = "Не хватает места в резервном OTA-слоте или Update.begin завершился ошибкой.";
      http.end();
      return false;
    }

    WiFiClient* stream = http.getStreamPtr();
    const size_t written = Update.writeStream(*stream);
    http.end();
    if (written != manifest.size || !Update.end()) {
      error = String("BIN не прошёл проверку или запись завершилась ошибкой. Записано: ") +
              written + " из " + manifest.size + " байт.";
      Update.abort();
      return false;
    }
    error = "";
    return true;
  }

  static void markCurrentImageValid() {
    const esp_partition_t* running = esp_ota_get_running_partition();
    if (!running) return;
    esp_ota_img_states_t state;
    if (esp_ota_get_state_partition(running, &state) == ESP_OK &&
        state == ESP_OTA_IMG_PENDING_VERIFY) {
      const esp_err_t result = esp_ota_mark_app_valid_cancel_rollback();
      Serial.printf("[OTA] new image confirmation: %s\n", esp_err_to_name(result));
    }
  }
};
