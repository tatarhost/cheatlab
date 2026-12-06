# CHEATLAB Mac OS 2.8.0

Firmware target: M5StickS3 (ESP32-S3).

## AppLab language: StickScript

StickScript is a small line-oriented command language interpreted by the firmware. Programs are edited in the local web panel from a phone or PC, saved to the device flash filesystem, and run without rebuilding the firmware.

Example:

```text
# First StickScript app
CLEAR
COLOR CYAN
PRINT "Hello from M5StickS3!"
WAIT 1000
COLOR WHITE
PRINT "App is running"
```

Supported commands:

| Command | Purpose |
| --- | --- |
| `PRINT "text"` | Write one line to the LCD |
| `CLEAR` | Clear the LCD |
| `WAIT 1000` | Pause for milliseconds (0–60000) |
| `COLOR CYAN` | Set WHITE, CYAN, YELLOW, GREEN, or RED text |
| `BRIGHTNESS 180` | Set display brightness; requires System API access |
| `WIFI` | Show connected Wi-Fi SSID; requires System API access |
| `NOTE "text"` | Save the device note; requires System API access |
| `TIMER 30` | Start a timer in seconds; requires System API access |
| `HELP` | Print supported commands |
| `STOP` | Stop the current application |

A maximum of six app source files is stored under the device's LittleFS data partition. Each source file is limited to 4096 characters.

## Local portal

The firmware starts an access point and a DNS captive portal. Android, iOS, Windows, and macOS connectivity checks are routed to the local control panel at `http://192.168.4.1`.

## Screen Mirror

The browser panel polls `/api/screen/frame` and decodes the LCD's RGB565 pixels into a canvas. This is a local network stream; it is not routed through the public site.

## System API permissions

System API access is disabled by default and can be enabled in AppLab. It currently exposes only the firmware APIs documented above. This is not a Linux root account and does not permit arbitrary firmware, bootloader, or flash partition writes.

## Build

The repository's Pages workflow builds the Mac OS firmware and publishes the merged `mac-os.bin` with its bootloader and partition image.

## TV Remote: обучаемый ИК-пульт

Mac OS 2.1.0 adds a browser-based TV Remote app for the StickS3's integrated infrared hardware.

- IR receiver: GPIO 42 (RMT RX).
- IR transmitter: GPIO 46 (RMT TX).
- Up to 12 learned buttons are stored as raw RMT symbol data in LittleFS.
- The web panel can learn, name, save, send, and delete captured buttons from a phone or PC.
- Selectable transmit carrier: 36, 38, 40, or 56 kHz; 38 kHz is the default.
- The receiver uses the ESP32 RMT peripheral. The speaker amplifier is disabled while the IR receiver is active, as required by the StickS3 hardware documentation.

Training steps: choose a slot, press **Считать оригинальную кнопку**, point the original remote at the StickS3 and press one key, then press **Сохранить сигнал**. The saved button appears in the remote button grid.

The receiver should be aligned with the original remote and kept at least 30 cm away during learning. This is an IR remote feature: Bluetooth or 2.4 GHz radio remotes are not supported. Some IR remotes can use unusual carrier frequencies or waveforms longer than the capture buffer, so compatibility with every television is not guaranteed.


## TV Remote: updated learning and control

Mac OS 2.2.0 includes a visual remote keypad with Power, volume, mute, input, menu, navigation, OK, and Back slots. Each slot can be learned from an original infrared remote and saved to the device. Tapping a saved key in the browser panel transmits its captured waveform through the built-in IR transmitter.

The learning flow keeps the RMT receiver active for up to 30 seconds. Short noise bursts are ignored and the receiver is re-armed, following the M5Stack StickS3 RMT receive example. The panel reports receiver/transmitter readiness, elapsed/remaining time, captured symbol count, and any initialization/receive errors.

The raw signal is saved in LittleFS and replayed using the selected 36, 38, 40, or 56 kHz carrier. The original remote must use infrared; Bluetooth and RF remotes are not supported. Physical reception range and compatibility still need to be verified on the device and television.


## PocketTube Web: browser-only video relay

Mac OS 2.5.0 supports PocketTube Web at `https://cheatlab.fun/pockettube.html`. No Android APK or browser extension is needed.

- The desktop browser plays YouTube in the embedded player and captures the PocketTube tab after the user grants screen-capture permission.
- Frames are reduced to 240×135 and posted to the Stick over the local Wi-Fi network.
- The Stick decodes one JPEG directly to the LCD. It does not save frames or the whole video to Flash.
- The sender allows only one frame upload at a time; it does not queue older frames.
- The firmware accepts JPEG frames up to 48 KiB and exposes the STA IP address in the Wi-Fi page, state API and small LCD Wi-Fi app.

### Recommended network setup — do not leave the PC on the Stick access point

1. For the one-time setup, use a phone (not the PC): connect the phone to `MACOS-STICK` and open the Stick's local panel at `http://192.168.4.1`.
2. In **Wi-Fi / Домашняя сеть**, enter the SSID and password of the same home router that your PC uses.
3. Wait until the device reports that it is connected. Note the **STA IP** displayed in the Wi-Fi panel or on the Stick LCD.
4. Reconnect the PC to its normal home Wi-Fi. Do not use `MACOS-STICK` for everyday operation: the ESP32 shares one radio channel between its AP and station connection, so the setup access point can change channel as it joins the router and clients may be disconnected.
5. Open PocketTube on the PC, enter the Stick's STA IP (for example `192.168.1.120`), press **Подключить** and allow access to the local network if the browser asks.

This keeps the PC online during normal use. You only need the Stick access point for initial Wi-Fi setup or recovery.

### Browser and video limitations

The PocketTube page requests the Screen Capture API and captures the browser tab; it does not read video pixels directly from the cross-origin YouTube iframe. Use a current desktop browser that supports screen capture and HTTPS-to-local-network access. The page marks browser capabilities and reports connection errors. Some YouTube videos disallow embedding or have protected video surfaces that cannot be captured. Audio remains on the PC.

Chrome/Edge's Local Network Access flow requires an HTTPS page, an explicit `targetAddressSpace: "local"` fetch hint, standard CORS headers, and user permission. Other browsers may implement these rules differently; when a request to the Stick is blocked, try a current Chrome or Edge build. Do not disable browser security settings to force the connection.

## microSD via M5StickS3 Hat2

Mac OS 2.7.0 adds SPI microSD support for compatible StickS3 Hat2 SD modules.

- SPI clock: GPIO 5 (SCK)
- SPI MISO: GPIO 4
- SPI MOSI: GPIO 6
- Chip select: GPIO 7
- The firmware mounts the card at startup and exposes capacity/free-space information in the local web panel.
- The File Manager supports browsing folders, creating folders, viewing/editing plain text files up to 16 KiB, uploading files up to 16 MiB per file, downloading files, and deleting files or empty folders.
- The firmware never formats a card automatically. Format it as FAT32 on a computer if the card is new or uses an unsupported filesystem.
- If the card is inserted after boot, use the reconnect button in the File Manager.
- This pin mapping is for common StickS3 Hat2 SPI microSD wiring. HATs with a different PCB pinout may require changing the SD_PIN_* constants in src/main.cpp.
- Other peripherals sharing the Hat2 SPI bus may need coordinated chip-select wiring and must not drive the bus at the same time.


## Air Mouse, multi-network Wi-Fi and CHEATLAB Boot

Mac OS 2.8.0 adds three system features:

- **Air Mouse:** the StickS3 IMU gyroscope provides relative cursor movement. Button A (blue front button) is left click; Button B is right click. The small Windows companion CHEATLAB-StickMouse.exe polls the device's local /api/mouse/state endpoint and sends relative mouse movement/clicks to Windows. A browser page alone cannot control the Windows system cursor.
- **Wi-Fi profiles:** up to five SSID/password profiles are kept in Preferences/NVS. The firmware migrates the former single saved network, keeps the setup access point active, and tries stored profiles again after a connection loss. Passwords are not returned by the profile-list API.
- **CHEATLAB Boot:** /api/update/check reads the CHEATLAB OTA manifest and /api/update/install installs the selected CHEATLAB Mac OS or Spisal OS image from HTTPS. The manifest limits images to ESP32-S3, default_8MB_ota, and the cheatlab.fun/firmware/ path; the firmware size and SHA-256 are checked before reboot.

The firmware is written to the inactive OTA application slot. The running image is not erased first. The new image becomes active only after the OTA write completes; the app marks itself valid after the system starts. NVS preferences are separate from the application image and survive normal OTA updates. A full flash erase or reformat can still remove saved networks.

The built-in IMU is initialized after the HTTP server has started. If the IMU is unavailable, the rest of Mac OS and its web panel continue to work; Air Mouse reports that the sensor is unavailable.

The device keeps its local setup portal available while joining a router. When connected to a router, use the displayed STA IP to open the panel from the same LAN. ESP32 AP+STA shares one Wi-Fi radio, so the setup access point can change channel as the router connection is established.


### External OTA manifests

The Boot panel also accepts a third-party HTTPS manifest URL. The manifest must use the same line format as CHEATLAB_OTA_V1 and declare chip=ESP32-S3, layout=default_8MB_ota, an HTTPS BIN URL, the exact file size, and a 64-character SHA-256 digest. The TLS certificate is validated and the downloaded BIN is hashed while streaming into the inactive OTA slot. Images outside the declared partition size are rejected by the updater. This is intended for third-party builds that explicitly support this exact M5StickS3 OTA layout; it is not a generic flasher for arbitrary ESP32 devices.
