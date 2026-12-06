# CHEATLAB Mac OS 2.0.0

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
