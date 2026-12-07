# Stick Browser

Standalone Android browser with a built-in M5StickS3 flasher entry point.

- URL bar, back/forward/reload/home.
- Opens the CHEATLAB browser flasher by default.
- Android USB Host permission and bulk USB serial bridge exposed to the page as a Web Serial compatibility layer.
- USB device access requires an OTG adapter and a data-capable cable.

The USB bridge currently targets devices exposing bulk IN/OUT endpoints. Some ESP32-S3 USB Serial/JTAG interfaces and USB-UART adapters may require device-specific control-line handling; compatibility must be verified on the actual phone and board.

Build: `gradle -p android-browser :app:assembleDebug`.
