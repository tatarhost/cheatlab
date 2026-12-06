#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <Update.h>
#include <esp_ota_ops.h>
#include <mbedtls/sha256.h>
#include <ctype.h>

// Arduino-ESP32 3.3.9 exposes the built-in Mozilla CA bundle through the
// protected NetworkClientSecure state and attach_ssl_certificate_bundle().
class CheatLabSecureClient : public NetworkClientSecure {
 public:
  CheatLabSecureClient() : NetworkClientSecure() {
    attach_ssl_certificate_bundle(sslclient.get(), true);
    _use_ca_bundle = true;
    _use_insecure = false;
  }
};

struct CheatLabOtaManifest {
  String name;
  String version;
  String url;
  String sha256;
  uint32_t size = 0;
};

class CheatLabOtaManager {
  static String digestHex(const uint8_t digest[32]) {
    static const char HEX[] = "0123456789abcdef";
    String output;
    output.reserve(64);
    for (size_t i = 0; i < 32; ++i) {
      output += HEX[(digest[i] >> 4) & 0x0F];
      output += HEX[digest[i] & 0x0F];
    }
    return output;
  }

  static bool validManifestUrl(const String& url) {
    return url.startsWith("https://cheatlab.fun/firmware/mac-os/") ||
           url.startsWith("https://cheatlab.fun/firmware/spisal-os/");
  }

 public:
  static bool fetch(const char* manifestUrl, CheatLabOtaManifest& out, String& error) {
    if (WiFi.status() != WL_CONNECTED) {
      error = "Сначала подключи стик к Wi-Fi с доступом в интернет.";
      return false;
    }

    CheatLabSecureClient secure;
    HTTPClient http;
    http.setConnectTimeout(12000);
    http.setTimeout(18000);
    http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
    if (!http.begin(secure, String(manifestUrl))) {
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

      const int equal = line.indexOf('=');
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
        !validManifestUrl(out.url) || out.sha256.length() != 64 ||
        out.size < 10000) {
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
    if (!validManifestUrl(manifest.url) || manifest.size < 10000 ||
        manifest.sha256.length() != 64) {
      error = "Недопустимый адрес или параметры прошивки.";
      return false;
    }

    CheatLabSecureClient secure;
    HTTPClient http;
    http.setConnectTimeout(12000);
    http.setTimeout(30000);
    http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
    if (!http.begin(secure, manifest.url)) {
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

    // Update.begin(U_FLASH) selects the inactive OTA app slot; it never
    // erases the currently running image.
    if (!Update.begin(manifest.size, U_FLASH)) {
      error = String("Не удалось открыть резервный OTA-слот: ") + Update.errorString();
      http.end();
      return false;
    }

    mbedtls_sha256_context sha;
    mbedtls_sha256_init(&sha);
    if (mbedtls_sha256_starts_ret(&sha, 0) != 0) {
      mbedtls_sha256_free(&sha);
      Update.abort();
      http.end();
      error = "Не удалось запустить SHA-256.";
      return false;
    }

    NetworkClient* stream = http.getStreamPtr();
    uint8_t buffer[1024];
    uint32_t total = 0;
    uint32_t lastProgressAt = millis();
    bool failed = false;
    String failure;

    while (total < manifest.size) {
      if (!stream || !http.connected() && stream->available() <= 0) {
        if (millis() - lastProgressAt > 30000) {
          failed = true;
          failure = "Загрузка прервалась до получения полного BIN.";
          break;
        }
        delay(2);
        continue;
      }

      const int available = stream->available();
      if (available <= 0) {
        if (millis() - lastProgressAt > 30000) {
          failed = true;
          failure = "Тайм-аут при получении BIN.";
          break;
        }
        delay(2);
        continue;
      }

      size_t wanted = (size_t)available;
      if (wanted > sizeof(buffer)) wanted = sizeof(buffer);
      if (wanted > manifest.size - total) wanted = manifest.size - total;

      const size_t received = stream->readBytes(buffer, wanted);
      if (received == 0) {
        delay(2);
        continue;
      }

      if (mbedtls_sha256_update_ret(&sha, buffer, received) != 0) {
        failed = true;
        failure = "Ошибка SHA-256 во время загрузки.";
        break;
      }

      const size_t written = Update.write(buffer, received);
      if (written != received) {
        failed = true;
        failure = String("Ошибка записи OTA-слота: ") + Update.errorString();
        break;
      }

      total += (uint32_t)received;
      lastProgressAt = millis();
      delay(1);
    }

    uint8_t digest[32] = {};
    if (!failed && mbedtls_sha256_finish_ret(&sha, digest) != 0) {
      failed = true;
      failure = "Не удалось завершить SHA-256.";
    }
    mbedtls_sha256_free(&sha);
    http.end();

    if (!failed && digestHex(digest) != manifest.sha256) {
      failed = true;
      failure = "SHA-256 не совпадает с манифестом. Обновление отменено.";
    }

    if (failed || total != manifest.size) {
      Update.abort();
      error = failure.length() ? failure :
        String("Получен неполный BIN: ") + total + " из " + manifest.size + " байт.";
      return false;
    }

    if (!Update.end()) {
      error = String("Не удалось завершить OTA: ") + Update.errorString();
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
