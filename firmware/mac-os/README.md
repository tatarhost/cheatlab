# CHEATLAB Mac OS 2.3.0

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


## PocketTube: YouTube на экране M5StickS3

Mac OS 2.3.0 adds a YouTube video-relay app for the StickS3.

- The Android companion app is in `apps/pockettube-bridge`.
- YouTube is played in the official embedded player inside the phone app.
- Android captures only the player area, scales it to 240×135, and sends JPEG frames over local Wi-Fi.
- The Stick decodes each frame directly to the LCD. It does not write video frames or a complete video file to Flash.
- The phone bridge sends at a target of about 6 frames per second and does not queue frames while an earlier frame is being transferred.
- The Stick accepts JPEG frames up to 48 KiB and releases each request buffer after drawing.

### Setup

1. Flash the Mac OS 2.3.0 firmware.
2. Connect the phone to the Stick access point and keep mobile data enabled, or connect both devices to the same Wi-Fi router.
3. Install the PocketTube Bridge APK from the GitHub Actions artifact.
4. Enter the Stick address (the access-point default is `192.168.4.1`), paste a YouTube link, and load it.
5. Start the video in the embedded player, then tap **НА СТИК**.

The embedded player runs on the phone; the Stick is a low-resolution remote display. Audio stays on the phone. Some videos disallow embedding, and Android may block capture of protected video surfaces. Those cases cannot be mirrored by this bridge. This is not a full YouTube browser running on the ESP32.
