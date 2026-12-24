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
