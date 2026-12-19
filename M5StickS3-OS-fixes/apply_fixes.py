from pathlib import Path
import csv
import sys

if len(sys.argv) != 2:
    raise SystemExit("Usage: apply_fixes.py <extracted-source-root>")

root = Path(sys.argv[1]) / "firmware"
display_file = root / "src" / "display" / "display_mgr.cpp"
display = display_file.read_text(encoding="utf-8")

patches = (
    (
        "target() implementation",
        """    M5GFX& target() {
        return s_spriteReady ? static_cast<M5GFX&>(s_canvas) : static_cast<M5GFX&>(M5.Display);
    }""",
        """    // M5Canvas is not derived from M5GFX in current M5GFX releases.
    // Render directly to the hardware display to keep one valid graphics type.
    M5GFX& target() {
        return M5.Display;
    }""",
    ),
    (
        "endFrame() implementation",
        """    void endFrame() {
        if (s_spriteReady) {
            s_canvas.pushSprite(0, 0);
        }
    }""",
        """    void endFrame() {
        // Direct-to-display rendering needs no sprite flush.
    }""",
    ),
    (
        "sprite initialization",
        """    s_canvas.setColorDepth(16);
    s_canvas.setPsram(true);
    s_spriteReady = s_canvas.createSprite(BoardPins::SCREEN_W, BoardPins::SCREEN_H);
    return true;""",
        """    // Avoid allocating a full-screen sprite; draw directly to M5.Display.
    return true;""",
    ),
)

for label, old, new in patches:
    if old not in display:
        raise SystemExit(f"Expected {label} block was not found; source layout changed.")
    display = display.replace(old, new, 1)

display = display.replace(
    "    M5Canvas s_canvas(&M5.Display);\n    bool s_spriteReady = false;\n",
    "",
    1,
)
if "static_cast<M5GFX&>(s_canvas)" in display or "s_canvas.pushSprite" in display:
    raise SystemExit("Unsafe M5Canvas/M5GFX conversion or sprite flush remains.")
display_file.write_text(display, encoding="utf-8")
print(f"Applied display compatibility fix: {display_file}")

# M5Unified must be told which board to use when generic PlatformIO board
# metadata cannot identify the StickS3. Without this fallback, display setup
# can select the wrong board profile and leave the LCD blank.
main_file = root / "src" / "main.cpp"
main = main_file.read_text(encoding="utf-8")
old_board_setup = """    auto m5cfg = M5.config();
    m5cfg.clear_display = true;"""
new_board_setup = """    auto m5cfg = M5.config();
    // PlatformIO uses the generic ESP32-S3 DevKit board definition.
    // Force the actual M5Stack StickS3 profile for LCD and button setup.
    m5cfg.fallback_board = m5::board_t::board_M5StickS3;
    m5cfg.clear_display = true;"""
if new_board_setup not in main:
    if old_board_setup not in main:
        raise SystemExit("Could not find M5.config() setup in firmware/src/main.cpp")
    main = main.replace(old_board_setup, new_board_setup, 1)
main_file.write_text(main, encoding="utf-8")
if "m5cfg.fallback_board = m5::board_t::board_M5StickS3;" not in main:
    raise SystemExit("M5StickS3 fallback board was not applied.")
print(f"Applied explicit M5StickS3 board profile: {main_file}")

# Replace the archive's overlapping OTA layout with a verified 8 MiB layout.
# App partitions are 64 KiB aligned; all data partitions are 4 KiB aligned.
partition_file = root / "partitions.csv"
partition_csv = """# Name,   Type, SubType, Offset,   Size,    Flags
nvs,      data, nvs,     0x9000,   0x6000,
otadata,  data, ota,     0xF000,   0x2000,
app0,     app,  ota_0,   0x20000,  0x2E0000,
app1,     app,  ota_1,   0x300000,0x2E0000,
spiffs,   data, spiffs,  0x5E0000,0x210000,
coredump, data, coredump,0x7F0000,0x10000,
"""
partition_file.write_text(partition_csv, encoding="utf-8")

flash_bytes = 8 * 1024 * 1024
previous_end = 0
app_partitions = 0
with partition_file.open("r", encoding="utf-8", newline="") as stream:
    for row in csv.reader(stream, skipinitialspace=True):
        if not row or row[0].lstrip().startswith("#"):
            continue
        if len(row) < 5:
            raise SystemExit(f"Malformed partition row: {row}")
        name, kind, subtype, offset_text, size_text = [part.strip() for part in row[:5]]
        offset = int(offset_text, 0)
        size = int(size_text, 0)
        alignment = 0x10000 if kind == "app" else 0x1000
        if offset % alignment:
            raise SystemExit(f"Misaligned partition {name}: {offset_text}")
        if offset < previous_end:
            raise SystemExit(f"Overlapping partition {name}: starts at {offset_text}, previous ends at {hex(previous_end)}")
        end = offset + size
        if end > flash_bytes:
            raise SystemExit(f"Partition {name} exceeds 8 MiB flash: ends at {hex(end)}")
        previous_end = end
        if kind == "app":
            app_partitions += 1

if app_partitions != 2 or previous_end != flash_bytes:
    raise SystemExit(f"Unexpected partition layout: app partitions={app_partitions}, end={hex(previous_end)}")
print(f"Validated non-overlapping 8 MiB partition table: {partition_file}")
