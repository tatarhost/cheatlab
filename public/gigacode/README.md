# GigaCode GCD/2

Local-only chunked container. No CHEATLAB API, upload, hosted URL or cloud storage is used.

- QR-pack input limit: 500 MB original file size.
- The .gcd container has no artificial application size limit; actual limits are browser, device, memory, disk and Blob implementation limits.
- Source is split into independent 1 MiB blocks.
- Each block is compressed with gzip/DEFLATE. If compressed data is not smaller, the original block is stored as-is.
- Records contain compression flag, original length, stored length and bytes.
- Manifest stores filename, MIME, original size, block size, SHA-256 and creation timestamp.
- Footer stores block count.
- QR frames are generated on demand from the packed container, in 1800-byte pieces. The container stores compact binary blocks, not PNG images of every QR; storing PNG images would inflate it substantially.
- A 500 MB payload implies hundreds of thousands of QR frames, so optical transfer at that scale is impractical. The .gcd container is the efficient file-to-file transfer format.
- Gzip cannot guarantee smaller output for already compressed or high-entropy files. Raw fallback prevents expansion.

Format: GCD2 header + big-endian manifest length + UTF-8 JSON + repeated records (flag, original length, stored length, payload) + GCE2 footer and record count.

Browser support requires CompressionStream/DecompressionStream gzip. SHA-256 uses hash-wasm from CDN.
