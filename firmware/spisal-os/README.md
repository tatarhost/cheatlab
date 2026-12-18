# Spisal OS 1.21 — M5StickS3

Firmware for M5StickS3 (ESP32-S3, 8 MB Flash, 8 MB PSRAM).

## Native voice AI

- The M5StickS3 built-in MEMS microphone records audio locally at 16 kHz, mono, 16-bit PCM.
- A short hold of Button A starts/stops microphone capture. Button B processes a completed recording.
- The web panel can also start a five-second recording on the device.
- The firmware packages the captured audio as WAV and sends it directly from the M5StickS3 to Groq Whisper over HTTPS.
- The recognized text is sent by the firmware to the selected Groq chat model. The answer is rendered on the M5StickS3 display.
- Text and photo requests from the web panel are also sent to the device first; the device calls Groq and updates its display.
- The Groq API key is stored in the device's Preferences/NVS storage. The browser does not persist the key. It is not compiled into the firmware or committed to the repository.
- HTTPS uses the trusted CA bundle already integrated in the firmware's OTA network client.

## Wi-Fi profiles

Spisal OS retains its local SPISAL-OS setup access point and can connect to a home router or phone hotspot as a station. Up to five SSID/password profiles are stored in the Preferences/NVS partition. When a connection is lost, the firmware retries saved profiles. The profile-list API does not expose passwords.

1. Connect the phone to the device access point `SPISAL-OS`.
2. Open `http://192.168.4.1`.
3. In the Wi-Fi section, enter the phone hotspot's 2.4 GHz SSID and password.
4. The device keeps its setup access point available and joins the phone hotspot as an uplink. Internet traffic is shared to the local device panel.
5. In Groq settings, enter your API key and save it to the device. Press the test button to check connectivity and available models.

Use the key only on a trusted local connection. The local setup page is served over HTTP on the private device access point; Groq requests themselves use HTTPS with certificate validation.

## Groq endpoints

- Speech-to-text: `POST https://api.groq.com/openai/v1/audio/transcriptions`
- Chat: `POST https://api.groq.com/openai/v1/chat/completions`
- Model check: `GET https://api.groq.com/openai/v1/models`

Default model IDs are configurable in the local panel. Use IDs returned by the model check for your Groq account.

## Air Mouse

The M5StickS3 IMU gyroscope provides relative cursor movement. Button A (blue front button) is left-click and Button B is right-click. The Windows companion is built by .github/workflows/stick-mouse-exe.yml as CHEATLAB-StickMouse.exe.

## CHEATLAB Boot and OTA

The web panel offers Mac OS and Spisal OS from the CHEATLAB firmware catalog. The device fetches an HTTPS manifest, validates the ESP32-S3 target, OTA layout, file size, and SHA-256, then writes the image to the inactive OTA application slot. Saved NVS Wi-Fi and Groq settings survive ordinary OTA updates. A full flash erase can remove them.

## Build

The GitHub Pages workflow builds the firmware and publishes the full BIN, split images, and manifest at:

`https://cheatlab.fun/firmware/spisal-os/`

The browser flasher is available at:

`https://cheatlab.fun/flasher`

Do not disconnect USB or power during a flash operation.
