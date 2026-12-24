# GigaCode — локальный формат GCI/1 + GCD/1

GigaCode is a browser-local, offline-first data format. It does not upload files to CHEATLAB API, create hosted links, or depend on cloud storage.

## GCI/1 — one optical image

- One PNG image contains the complete file bytes in RGB pixel channels.
- The first 8 bytes are `GCI1` magic plus a big-endian manifest length.
- The UTF-8 JSON manifest stores format/version, filename, MIME, byte size and SHA-256.
- The original file bytes follow the manifest unchanged.
- The PNG is lossless; recompression, resizing, screenshots and messaging-app image optimization may corrupt it.
- Browser implementation currently caps the embedded source file at 16 MiB and rejects decoded images above 30 million pixels.

## GCD/1 — one local container

- 8-byte header: `GCD1` magic + big-endian manifest length.
- UTF-8 JSON manifest, then original file bytes.
- File hashing is streamed in 4 MiB slices; Blob construction does not duplicate the whole file in memory.
- UI limit is 1 GiB, but actual maximum depends on available device/browser memory and storage.

## Important physical limit

A single image containing 1 GiB needs roughly 2.9 billion RGB pixels before metadata. Such an image is too large for reliable browser canvas and phone-camera decoding. GigaCode therefore uses one PNG for smaller optical transfers and one .gcd file for larger local transfers. It deliberately does not pretend a QR or one camera-readable image can carry a gigabyte.

## Privacy

File contents are processed locally in the browser. The application does not call CHEATLAB API, create public items, or generate network download links. The SHA-256 library is loaded from a CDN; for fully offline use, vendor that library locally in a later build.
