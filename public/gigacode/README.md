# GigaCode — GCD/1 prototype

GigaCode is an experimental browser-based file container and optical transport prototype.

## Current implementation

- `.gcd` container: 8-byte header (`GCD1` magic + big-endian manifest length), UTF-8 JSON manifest, then original file bytes.
- Manifest fields: format, version, UUID, safe filename, MIME type, byte size, SHA-256, creation time.
- File hashing is streamed in 4 MiB slices through hash-wasm; the whole input file is not loaded into RAM for hashing.
- Container creation uses Blob parts and preserves the original File as a Blob part.
- Single QR: embeds tiny payloads (up to 1,200 bytes); larger payloads produce a metadata/manifest QR and require the accompanying `.gcd` container.
- Multi QR: 900-byte data chunks with frame index, total count, transfer ID and SHA-256. Prototype preview is capped at 500 frames (about 450 KB before framing overhead).
- Decoder supports .gcd validation and multi-frame QR capture using the camera on HTTPS.

## Important limits

1 GB is the target size for the binary `.gcd` container, not the capacity of one QR image. A single physical QR cannot practically hold 1 GB. Multi-QR optical transfer of 1 GB would require over a million frames at the current chunk size and is not a practical transport. For large files, transfer the `.gcd` container as a file; later versions can add a network/storage transport or a higher-density tiled optical format.

## Run

Open `public/gigacode/index.html` through the CHEATLAB site over HTTPS. QR generation and SHA-256 use CDN libraries; file contents remain in the browser. Camera scanning requires HTTPS and camera permission.

## Next milestones

- Automated tests for container parsing, truncated input, malformed manifest, wrong checksum and frame ordering.
- Resume/persist received frames in IndexedDB.
- Add a proper GCD1R resolver/transport instead of metadata-only reference codes.
- Add parity/redundancy for missing or damaged optical frames.
- Evaluate a tiled high-density optical format separately from standard QR.

## Hosted QR file sharing (CHEATLAB integration)

The web page now has a hosted-share action:

1. Select any file type in the browser.
2. The page reads the active CHEATLAB API upload limit from `GET /api/config`.
3. It creates an unlisted CHEATLAB item with a random access key, then uploads the original file through the existing `POST /api/items` and `POST /api/items/:id/files` endpoints.
4. The generated QR contains a protected download URL. Scanning it on another device reveals a download link to the original bytes.

The API's configured per-file limit is authoritative. The current Worker configuration asks for 50 MiB, but the effective limit can be lower when the Worker is using the KV fallback (currently capped at about 25 MiB). This integration accepts arbitrary file types, not arbitrary unlimited sizes. It does not claim 1 GB upload support.

The share is unlisted and protected by a random access key in the QR URL. It remains on CHEATLAB until the publication/file is deleted; automatic expiration is not implemented yet.
