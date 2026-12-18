from pathlib import Path
import sys

if len(sys.argv) != 2:
    raise SystemExit("Usage: apply_fixes.py <extracted-source-root>")
source = Path(sys.argv[1]) / "firmware" / "src" / "display" / "display_mgr.cpp"
text = source.read_text(encoding="utf-8")

old_target = """    M5GFX& target() {
        return s_spriteReady ? static_cast<M5GFX&>(s_canvas) : static_cast<M5GFX&>(M5.Display);
    }"""
new_target = """    // M5Canvas is not derived from M5GFX in current M5GFX releases.
    // Render directly to the hardware display to keep one valid graphics type.
    M5GFX& target() {
        return M5.Display;
    }"""

old_end = """    void endFrame() {
        if (s_spriteReady) {
            s_canvas.pushSprite(0, 0);
        }
    }"""
new_end = """    void endFrame() {
        // Direct-to-display rendering needs no sprite flush.
    }"""

old_init = """    s_canvas.setColorDepth(16);
    s_canvas.setPsram(true);
    s_spriteReady = s_canvas.createSprite(BoardPins::SCREEN_W, BoardPins::SCREEN_H);
    return true;"""
new_init = """    // Avoid allocating a full-screen sprite; draw directly to M5.Display.
    return true;"""

for label, old, new in (
    ("target() implementation", old_target, new_target),
    ("endFrame() implementation", old_end, new_end),
    ("sprite initialization", old_init, new_init),
):
    if old not in text:
        raise SystemExit(f"Expected {label} block was not found; source layout changed.")
    text = text.replace(old, new, 1)

text = text.replace("    M5Canvas s_canvas(&M5.Display);\n    bool s_spriteReady = false;\n", "", 1)
if "static_cast<M5GFX&>(s_canvas)" in text or "s_canvas.pushSprite" in text:
    raise SystemExit("Unsafe M5Canvas/M5GFX conversion or sprite flush remains.")

source.write_text(text, encoding="utf-8")
print(f"Applied M5Canvas compatibility fix: {source}")


# Repair overlapping partition offsets in the archived CSV. Blank only an
# explicit offset that overlaps the previous partition; PlatformIO will place
# it at the next valid aligned address.
import csv

partition_file = Path(sys.argv[1]) / "firmware" / "partitions.csv"
rows = []
previous_end = 0
with partition_file.open("r", encoding="utf-8", newline="") as stream:
    for raw in stream:
        stripped = raw.strip()
        if not stripped or stripped.startswith("#"):
            rows.append(raw)
            continue
        fields = next(csv.reader([raw], skipinitialspace=True))
        while len(fields) < 6:
            fields.append("")
        name, kind, subtype, offset, size, flags = fields[:6]
        try:
            size_value = int(size.strip(), 0)
        except ValueError:
            rows.append(raw)
            continue
        if offset.strip():
            offset_value = int(offset.strip(), 0)
            if offset_value < previous_end:
                print(
                    f"Fixing overlapping partition {name.strip()}: "
                    f"{offset.strip()} -> auto"
                )
                fields[3] = ""
                raw = ",".join(fields).rstrip() + "\n"
                offset_value = (previous_end + 0xFFFF) & ~0xFFFF if kind.strip() == "app" else (previous_end + 0xFFF) & ~0xFFF
        else:
            offset_value = (previous_end + 0xFFFF) & ~0xFFFF if kind.strip() == "app" else (previous_end + 0xFFF) & ~0xFFF
        previous_end = max(previous_end, offset_value + size_value)
        rows.append(raw)

partition_file.write_text("".join(rows), encoding="utf-8")
print(f"Validated partition layout: {partition_file}")
