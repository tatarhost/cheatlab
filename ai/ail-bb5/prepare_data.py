from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path
from typing import Any, Iterator

import numpy as np
from tokenizers import Tokenizer, decoders, models, pre_tokenizers, trainers


SPECIAL_TOKENS = [
    "[UNK]", "<|endoftext|>", "<|system|>", "<|user|>", "<|assistant|>",
    "<|tool|>", "<|end|>"
]


def iter_records(source: Path, stage: str) -> Iterator[tuple[str, Any]]:
    files = [source] if source.is_file() else sorted(
        p for p in source.rglob("*")
        if p.is_file() and p.suffix.lower() in {".txt", ".jsonl", ".parquet"}
    )
    for file_path in files:
        if file_path.suffix.lower() == ".parquet":
            try:
                import pyarrow.parquet as pq
            except ImportError as exc:
                raise RuntimeError("Parquet input requires pyarrow; install the AIL BB5 requirements.") from exc
            parquet = pq.ParquetFile(file_path)
            row_number = 0
            for batch in parquet.iter_batches(batch_size=1024):
                for row in batch.to_pylist():
                    row_number += 1
                    if stage == "pretrain":
                        text = row.get("text", row.get("content", ""))
                        if isinstance(text, str) and text.strip():
                            yield str(row.get("id", f"{file_path}:{row_number}")), text
                    else:
                        messages = row.get("messages")
                        if messages is None and "prompt" in row:
                            chosen = row.get("chosen", row.get("response"))
                            if isinstance(chosen, list):
                                chosen = "\\n".join(
                                    str(item.get("content", item.get("text", "")))
                                    if isinstance(item, dict) else str(item) for item in chosen
                                )
                            if isinstance(chosen, str):
                                messages = [
                                    {"role": "user", "content": row.get("prompt", "")},
                                    {"role": "assistant", "content": chosen},
                                ]
                        if isinstance(messages, list) and messages:
                            normalized = []
                            for item in messages:
                                if not isinstance(item, dict):
                                    continue
                                role = str(item.get("role", "user")).lower()
                                content = item.get("content", item.get("text", ""))
                                if isinstance(content, str) and content.strip():
                                    normalized.append({"role": role, "content": content})
                            if normalized:
                                yield str(row.get("id", f"{file_path}:{row_number}")), normalized
            continue

        if file_path.suffix.lower() == ".txt":
            text = file_path.read_text(encoding="utf-8", errors="ignore")
            if text.strip():
                if stage == "sft":
                    yield str(file_path), [{"role": "assistant", "content": text}]
                else:
                    yield str(file_path), text
            continue

        with file_path.open("r", encoding="utf-8", errors="replace") as stream:
            for line_number, line in enumerate(stream, 1):
                line = line.strip()
                if not line:
                    continue
                try:
                    row = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if stage == "pretrain":
                    text = row if isinstance(row, str) else row.get("text", "")
                    if isinstance(text, str) and text.strip():
                        record_id = row.get("id", f"{file_path}:{line_number}") if isinstance(row, dict) else f"{file_path}:{line_number}"
                        yield str(record_id), text
                else:
                    messages = row.get("messages") if isinstance(row, dict) else None
                    if messages is None and isinstance(row, dict) and "prompt" in row and "response" in row:
                        messages = [
                            {"role": "user", "content": row["prompt"]},
                            {"role": "assistant", "content": row["response"]},
                        ]
                    if isinstance(messages, list) and messages:
                        normalized = []
                        for item in messages:
                            if not isinstance(item, dict):
                                continue
                            role = str(item.get("role", "user")).lower()
                            content = item.get("content", item.get("text", ""))
                            if isinstance(content, list):
                                content = " ".join(
                                    str(part.get("text", "")) if isinstance(part, dict) else str(part)
                                    for part in content
                                )
                            if isinstance(content, str) and content.strip():
                                normalized.append({"role": role, "content": content})
                        if normalized:
                            yield str(row.get("id", f"{file_path}:{line_number}")), normalized


def record_text(value: Any) -> str:
    if isinstance(value, str):
        return value
    return "\n".join(str(message["content"]) for message in value)


def normalize_for_dedupe(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def create_tokenizer(source: Path, stage: str, vocab_size: int, save_path: Path) -> Tokenizer:
    tokenizer = Tokenizer(models.BPE(unk_token="[UNK]"))
    tokenizer.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tokenizer.decoder = decoders.ByteLevel()
    trainer = trainers.BpeTrainer(
        vocab_size=vocab_size,
        min_frequency=2,
        special_tokens=SPECIAL_TOKENS,
        show_progress=True,
    )

    def text_stream() -> Iterator[str]:
        for _, value in iter_records(source, stage):
            text = record_text(value).strip()
            if text:
                yield text

    tokenizer.train_from_iterator(text_stream(), trainer=trainer)
    tokenizer.save(str(save_path))
    return tokenizer


def encode_sft(messages: list[dict[str, str]], tokenizer: Tokenizer) -> tuple[list[int], list[int]]:
    token_ids: list[int] = []
    loss_mask: list[int] = []
    eos_id = tokenizer.token_to_id("<|endoftext|>")
    end_id = tokenizer.token_to_id("<|end|>")
    if eos_id is None or end_id is None:
        raise RuntimeError("Tokenizer is missing required AIL special tokens")

    for message in messages:
        role = message["role"]
        if role not in {"system", "user", "assistant", "tool"}:
            role = "user"
        header = tokenizer.encode(f"<|{role}|>\n").ids
        body = tokenizer.encode(message["content"]).ids
        token_ids.extend(header)
        loss_mask.extend([0] * len(header))
        token_ids.extend(body)
        # Train on assistant/tool output; do not spend loss on user/system prompts.
        body_is_target = role in {"assistant", "tool"}
        loss_mask.extend([1 if body_is_target else 0] * len(body))
        token_ids.append(end_id)
        loss_mask.append(1 if body_is_target else 0)

    token_ids.append(eos_id)
    loss_mask.append(1)
    return token_ids, loss_mask


def main() -> None:
    parser = argparse.ArgumentParser(description="Prepare AIL B3 token/mask binary shards.")
    parser.add_argument("--input", required=True, type=Path, help="A .txt/.jsonl file or a directory.")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--stage", choices=("pretrain", "sft"), default="pretrain")
    parser.add_argument("--tokenizer", type=Path, help="Existing tokenizer.json; omit to train a new BPE tokenizer.")
    parser.add_argument("--vocab-size", type=int, default=32000)
    parser.add_argument("--min-chars", type=int, default=80)
    parser.add_argument("--validation-percent", type=int, default=2)
    parser.add_argument("--max-docs", type=int, default=0, help="0 means no document limit.")
    args = parser.parse_args()

    if not args.input.exists():
        raise FileNotFoundError(args.input)
    if not 0 <= args.validation_percent <= 20:
        raise ValueError("validation-percent must be between 0 and 20")
    args.output.mkdir(parents=True, exist_ok=True)

    tokenizer_path = args.tokenizer or (args.output / "tokenizer.json")
    if tokenizer_path.exists():
        tokenizer = Tokenizer.from_file(str(tokenizer_path))
    else:
        tokenizer = create_tokenizer(args.input, args.stage, args.vocab_size, tokenizer_path)
    eos_id = tokenizer.token_to_id("<|endoftext|>")
    if eos_id is None:
        raise RuntimeError("Tokenizer must contain <|endoftext|>; retrain it with this script")

    paths = {}
    streams = {}
    counts = {"train_documents": 0, "validation_documents": 0, "duplicates": 0, "filtered": 0}
    token_counts = {"train_tokens": 0, "validation_tokens": 0}
    seen: set[str] = set()
    for split in ("train", "val"):
        token_path = args.output / f"{split}.bin"
        mask_path = args.output / f"{split}.mask.bin"
        paths[split] = (token_path, mask_path)
        streams[split] = (token_path.open("wb"), mask_path.open("wb"))

    try:
        for index, (record_id, value) in enumerate(iter_records(args.input, args.stage), 1):
            if args.max_docs and index > args.max_docs:
                break
            text = record_text(value).strip()
            if len(text) < args.min_chars:
                counts["filtered"] += 1
                continue
            normalized = normalize_for_dedupe(text)
            digest = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
            if digest in seen:
                counts["duplicates"] += 1
                continue
            seen.add(digest)

            split_hash = int(hashlib.sha256(record_id.encode("utf-8")).hexdigest()[:8], 16) % 100
            split = "val" if split_hash < args.validation_percent else "train"
            if args.stage == "pretrain":
                ids = tokenizer.encode(text).ids + [eos_id]
                mask = [1] * len(ids)
            else:
                ids, mask = encode_sft(value, tokenizer)
            if not ids:
                counts["filtered"] += 1
                continue

            np.asarray(ids, dtype=np.uint32).tofile(streams[split][0])
            np.asarray(mask, dtype=np.uint8).tofile(streams[split][1])
            counts[f"{'validation' if split == 'val' else 'train'}_documents"] += 1
            token_counts[f"{'validation' if split == 'val' else 'train'}_tokens"] += len(ids)
    finally:
        for pair in streams.values():
            for stream in pair:
                stream.close()

    if token_counts["train_tokens"] < 4:
        raise RuntimeError("Not enough training tokens. Add more source data or lower --min-chars.")
    if token_counts["validation_tokens"] < 2:
        raise RuntimeError("Validation split is empty. Add more data or adjust --validation-percent.")

    manifest = {
        "project": "AIL B3",
        "stage": args.stage,
        "tokenizer": str(tokenizer_path),
        "tokenizer_vocab_size": tokenizer.get_vocab_size(),
        "dtype": "uint32",
        "mask_dtype": "uint8",
        **counts,
        **token_counts,
        "loss_mask": "assistant/tool tokens only" if args.stage == "sft" else "all tokens",
    }
    (args.output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
