# PocketTube Bridge 1.0.0

Android companion for CHEATLAB Mac OS 2.3.0 on M5StickS3.

## What it does

- Plays YouTube through the official embedded player inside Android WebView.
- Captures only the player area from the app window using Android PixelCopy.
- Downscales each frame to 240x135 and sends JPEG frames to the Stick over the local Wi-Fi network.
- Allows only one frame upload at a time. Frames that arrive while the previous frame is being sent are skipped.
- The Stick decodes each JPEG directly to the LCD and does not save video frames to Flash.

The phone decodes the YouTube stream. The M5StickS3 is a small remote display; it does not run the YouTube website or store the whole video.

## Use

1. Flash CHEATLAB Mac OS 2.3.0 to the M5StickS3.
2. Connect the phone to the Stick Wi-Fi access point and keep mobile data enabled, or connect both devices to the same Wi-Fi router.
3. Install and open PocketTube Bridge.
4. Set the Stick address (default 192.168.4.1).
5. Paste a YouTube link and tap ЗАГРУЗИТЬ.
6. Start the video in the embedded player, then tap НА СТИК.
7. Tap ОСТАНОВИТЬ ТРАНСЛЯЦИЮ when finished.

When the phone is connected to the Stick access point, Android may ask whether to remain connected without internet. Keep the local connection and allow mobile data to provide internet access. If the YouTube player does not load, connect both devices to the same router and enter the Stick LAN IP instead.

## Limits

- The video is mirrored at 240x135 and a target of about 6 frames per second to fit the tiny LCD and local Wi-Fi link.
- This is not a full YouTube browser on the ESP32. The official embedded player runs on the phone.
- Some YouTube videos disallow embedding or may display a player error.
- Android can block copying a protected video surface. If PixelCopy returns a blocked or black frame, that content cannot be mirrored by this app.
- Audio remains on the phone; video frames are sent to the Stick.
