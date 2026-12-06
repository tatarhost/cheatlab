# Spisal OS 1.19

Firmware for M5StickS3 (ESP32-S3, 8 MB Flash, 8 MB PSRAM).

## Wi-Fi profiles

Spisal OS retains its local SPISAL-OS setup access point and can connect to a home router or phone hotspot as a station. Up to five SSID/password profiles are stored in the Preferences/NVS partition. The former single-network up_ssid / up_pass settings are migrated on first boot. When a connection is lost, the firmware retries saved profiles. The profile-list API does not expose passwords.

## Air Mouse

The M5StickS3 IMU gyroscope provides relative cursor movement. Button A (blue front button) is left-click and Button B is right-click. The Windows companion is built by .github/workflows/stick-mouse-exe.yml as CHEATLAB-StickMouse.exe. It polls the local /api/mouse/state endpoint and sends relative mouse movement and click events to Windows. A browser page cannot directly control the Windows system cursor.

The IMU is initialized after the HTTP server is ready. If initialization fails, the web panel and other system features continue to run; Air Mouse remains unavailable.

## CHEATLAB Boot and OTA

The web panel offers Mac OS and Spisal OS from the CHEATLAB firmware catalog. The device fetches an HTTPS manifest from cheatlab.fun, validates the ESP32-S3 target, the default_8MB_ota layout, file size, and SHA-256, then writes the image to the inactive OTA application slot.

The running firmware is not erased first. The new image becomes active after the write succeeds and the device reboots; the application confirms a pending image after startup. Saved NVS Wi-Fi profiles survive ordinary OTA updates. A full flash erase can still remove them.

Only CHEATLAB images produced for M5StickS3 and the matching OTA partition layout are offered. An arbitrary third-party BIN is not installed without verifying its target and partition layout.
