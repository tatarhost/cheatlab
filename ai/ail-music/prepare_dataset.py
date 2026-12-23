"""Download the CC0 IMSLP MIDI subset and prepare local training files."""
from __future__ import annotations
import json, re, sys
from pathlib import Path

ROOT = Path("ai/ail-music")
DATA = ROOT / "dataset"
DATA.mkdir(parents=True, exist_ok=True)
MAX_FILES = 400

def main():
    try:
        from datasets import load_dataset
    except Exception as exc:
        raise SystemExit(f"Cannot import Hugging Face datasets: {exc}")
    print("Loading TiMauzi/imslp-midi-cc0-1.0 (CC0-1.0) ...", flush=True)
    ds = load_dataset("TiMauzi/imslp-midi-cc0-1.0", split="train")
    saved = 0
    for i, row in enumerate(ds):
        if saved >= MAX_FILES:
            break
        raw = row.get("midi")
        if isinstance(raw, dict):
            raw = raw.get("bytes")
        if not isinstance(raw, (bytes, bytearray)) or len(raw) < 32:
            continue
        title = str(row.get("file_name") or row.get("title") or f"piece_{i}")
        safe = re.sub(r"[^A-Za-z0-9_-]+", "_", title).strip("_")[:60] or f"piece_{i}"
        path = DATA / f"hf_cc0_{saved:04d}_{safe}.mid"
        path.write_bytes(raw)
        saved += 1
        if saved % 25 == 0:
            print(f"Prepared {saved} MIDI files", flush=True)
    info = {
        "dataset": "TiMauzi/imslp-midi-cc0-1.0",
        "dataset_license": "CC0-1.0",
        "source": "https://huggingface.co/datasets/TiMauzi/imslp-midi-cc0-1.0",
        "files_prepared": saved,
        "max_files": MAX_FILES,
    }
    (ROOT / "dataset-source.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    print(json.dumps(info, indent=2), flush=True)
    if saved < 2:
        raise SystemExit("Dataset download returned fewer than 2 usable MIDI files.")

if __name__ == "__main__":
    main()
