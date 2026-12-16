from __future__ import annotations

import argparse
import json
import math
import os
import random
import time
from pathlib import Path
from typing import Any

import numpy as np
import torch
import torch.distributed as dist
import torch.nn.functional as F
from torch.nn.parallel import DistributedDataParallel

from model import AILGPT, ModelConfig


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train AIL BB5 with AdamW.")
    parser.add_argument("--stage", choices=("pretrain", "sft"), default="pretrain")
    parser.add_argument("--config", type=Path, default=Path("configs/ail-bb5.json"))
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("runs/ail-bb5"))
    parser.add_argument("--backend", choices=("ddp", "deepspeed"), default="ddp")
    parser.add_argument("--deepspeed-config", type=Path)
    parser.add_argument("--max-steps", type=int, default=1000)
    parser.add_argument("--micro-batch-size", type=int, default=1)
    parser.add_argument("--gradient-accumulation-steps", type=int, default=8)
    parser.add_argument("--learning-rate", type=float, default=2.0e-4)
    parser.add_argument("--min-lr-ratio", type=float, default=0.1)
    parser.add_argument("--warmup-steps", type=int, default=100)
    parser.add_argument("--weight-decay", type=float, default=0.1)
    parser.add_argument("--adam-eps", type=float, default=1.0e-8)
    parser.add_argument("--max-grad-norm", type=float, default=1.0)
    parser.add_argument("--precision", choices=("bf16", "fp16", "fp32"), default="bf16")
    parser.add_argument("--gradient-checkpointing", action="store_true")
    parser.add_argument("--save-every", type=int, default=250)
    parser.add_argument("--eval-every", type=int, default=100)
    parser.add_argument("--eval-batches", type=int, default=8)
    parser.add_argument("--resume", type=Path, help="Native latest.pt or DeepSpeed checkpoint tag directory.")
    parser.add_argument("--init-checkpoint", type=Path, help="Load model weights only; use for pretrain-to-SFT.")
    parser.add_argument("--seed", type=int, default=42)
    return parser.parse_args()


def distributed_setup(backend: str) -> tuple[int, int, int, torch.device]:
    world_size = int(os.environ.get("WORLD_SIZE", "1"))
    rank = int(os.environ.get("RANK", "0"))
    local_rank = int(os.environ.get("LOCAL_RANK", "0"))
    use_cuda = torch.cuda.is_available()
    if use_cuda:
        torch.cuda.set_device(local_rank)
        device = torch.device("cuda", local_rank)
    else:
        device = torch.device("cpu")

    if backend == "deepspeed":
        try:
            import deepspeed  # noqa: F401
        except ImportError as exc:
            raise RuntimeError("DeepSpeed backend selected but deepspeed is not installed") from exc
        if world_size > 1 and not dist.is_initialized():
            deepspeed.init_distributed(dist_backend="nccl" if use_cuda else "gloo")
    elif world_size > 1 and not dist.is_initialized():
        dist.init_process_group(backend="nccl" if use_cuda else "gloo", init_method="env://")

    if dist.is_initialized():
        rank = dist.get_rank()
        world_size = dist.get_world_size()
    return rank, world_size, local_rank, device


def is_main(rank: int) -> bool:
    return rank == 0


def make_scheduler(optimizer: torch.optim.Optimizer, warmup: int, total: int, min_ratio: float):
    def schedule(step: int) -> float:
        if warmup > 0 and step < warmup:
            return max(1, step) / warmup
        progress = (step - warmup) / max(1, total - warmup)
        progress = min(1.0, max(0.0, progress))
        cosine = 0.5 * (1.0 + math.cos(math.pi * progress))
        return min_ratio + (1.0 - min_ratio) * cosine
    return torch.optim.lr_scheduler.LambdaLR(optimizer, schedule)


def optimizer_groups(model: torch.nn.Module, weight_decay: float) -> list[dict[str, Any]]:
    decay, no_decay = [], []
    for name, parameter in model.named_parameters():
        if not parameter.requires_grad:
            continue
        if parameter.ndim < 2 or "norm" in name.lower() or name.endswith("bias"):
            no_decay.append(parameter)
        else:
            decay.append(parameter)
    return [
        {"params": decay, "weight_decay": weight_decay},
        {"params": no_decay, "weight_decay": 0.0},
    ]


def load_memmap(path: Path, dtype: Any) -> np.memmap:
    if not path.is_file():
        raise FileNotFoundError(f"Missing prepared data file: {path}")
    if path.stat().st_size == 0:
        raise RuntimeError(f"Prepared data file is empty: {path}")
    return np.memmap(path, mode="r", dtype=dtype)


def sample_batch(tokens: np.memmap, masks: np.memmap | None, batch_size: int,
                 seq_len: int, device: torch.device) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor | None]:
    max_start = len(tokens) - seq_len - 1
    if max_start <= 0:
        raise RuntimeError(
            f"Dataset has {len(tokens)} tokens but needs at least {seq_len + 2}; "
            "use more data or a shorter context."
        )
    starts: list[int] = []
    for _ in range(batch_size):
        chosen = None
        for _attempt in range(128):
            start = random.randrange(max_start)
            if masks is None or np.any(masks[start + 1:start + seq_len + 1]):
                chosen = start
                break
        if chosen is None:
            raise RuntimeError("Could not sample a training window containing target tokens.")
        starts.append(chosen)

    x = torch.stack([
        torch.from_numpy(np.asarray(tokens[start:start + seq_len], dtype=np.int64))
        for start in starts
    ]).to(device, non_blocking=True)
    y = torch.stack([
        torch.from_numpy(np.asarray(tokens[start + 1:start + seq_len + 1], dtype=np.int64))
        for start in starts
    ]).to(device, non_blocking=True)
    loss_mask = None
    if masks is not None:
        loss_mask = torch.stack([
            torch.from_numpy(np.asarray(masks[start + 1:start + seq_len + 1], dtype=np.float32))
            for start in starts
        ]).to(device, non_blocking=True)
    return x, y, loss_mask


def token_loss(logits: torch.Tensor, targets: torch.Tensor,
               loss_mask: torch.Tensor | None) -> torch.Tensor:
    vocab = logits.shape[-1]
    losses = F.cross_entropy(
        logits.float().reshape(-1, vocab),
        targets.reshape(-1),
        reduction="none",
    ).view_as(targets)
    if loss_mask is None:
        return losses.mean()
    weights = loss_mask.to(dtype=losses.dtype)
    return (losses * weights).sum() / weights.sum().clamp_min(1.0)


def amp_context(device: torch.device, precision: str):
    if device.type != "cuda" or precision == "fp32":
        return torch.autocast(device_type=device.type, enabled=False)
    dtype = torch.bfloat16 if precision == "bf16" else torch.float16
    return torch.autocast(device_type="cuda", dtype=dtype)


@torch.no_grad()
def evaluate(model: torch.nn.Module, tokens: np.memmap, masks: np.memmap | None,
             args: argparse.Namespace, device: torch.device, rank: int) -> float:
    model.eval()
    total_loss = torch.zeros((), device=device, dtype=torch.float64)
    total_batches = torch.zeros((), device=device, dtype=torch.float64)
    for _ in range(args.eval_batches):
        x, y, mask = sample_batch(
            tokens, masks, args.micro_batch_size,
            model.module.config.max_position_embeddings if hasattr(model, "module")
            else model.config.max_position_embeddings,
            device,
        )
        with amp_context(device, args.precision):
            logits = model(x)
            loss = token_loss(logits, y, mask)
        total_loss += loss.detach().double()
        total_batches += 1
    if dist.is_initialized():
        dist.all_reduce(total_loss, op=dist.ReduceOp.SUM)
        dist.all_reduce(total_batches, op=dist.ReduceOp.SUM)
    model.train()
    return (total_loss / total_batches.clamp_min(1)).item()


def save_native_checkpoint(path: Path, model: torch.nn.Module,
                           optimizer: torch.optim.Optimizer,
                           scheduler: torch.optim.lr_scheduler.LRScheduler,
                           scaler: torch.amp.GradScaler, step: int,
                           best_val_loss: float, config: ModelConfig,
                           args: argparse.Namespace) -> None:
    raw_model = model.module if hasattr(model, "module") else model
    payload = {
        "model": raw_model.state_dict(),
        "optimizer": optimizer.state_dict(),
        "scheduler": scheduler.state_dict(),
        "scaler": scaler.state_dict(),
        "global_step": step,
        "best_validation_loss": best_val_loss,
        "model_config": config.__dict__,
        "training_args": vars(args) | {
            key: str(value) for key, value in vars(args).items() if isinstance(value, Path)
        },
        "torch_rng_state": torch.get_rng_state(),
        "python_rng_state": random.getstate(),
        "numpy_rng_state": np.random.get_state(),
        "cuda_rng_state": torch.cuda.get_rng_state_all() if torch.cuda.is_available() else None,
    }
    temporary = path.with_suffix(".tmp")
    torch.save(payload, temporary)
    os.replace(temporary, path)


def main() -> None:
    args = parse_args()
    if args.max_steps <= 0 or args.micro_batch_size <= 0 or args.gradient_accumulation_steps <= 0:
        raise ValueError("Step and batch-size values must be positive")
    if args.backend == "deepspeed" and args.deepspeed_config is None:
        raise ValueError("--deepspeed-config is required for the DeepSpeed backend")

    ds_config = None
    if args.backend == "deepspeed":
        ds_config = json.loads(args.deepspeed_config.read_text(encoding="utf-8"))
        ds_config["train_micro_batch_size_per_gpu"] = args.micro_batch_size
        ds_config["gradient_accumulation_steps"] = args.gradient_accumulation_steps
        ds_config["gradient_clipping"] = args.max_grad_norm
        ds_config.setdefault("bf16", {})["enabled"] = args.precision == "bf16"
        ds_config.setdefault("fp16", {})["enabled"] = args.precision == "fp16"

    rank, world_size, local_rank, device = distributed_setup(args.backend)
    random.seed(args.seed + rank)
    np.random.seed(args.seed + rank)
    torch.manual_seed(args.seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(args.seed)

    config = ModelConfig.from_json(args.config)
    seq_len = config.max_position_embeddings
    train_tokens = load_memmap(args.data_dir / "train.bin", np.uint32)
    val_tokens = load_memmap(args.data_dir / "val.bin", np.uint32)
    train_mask_path = args.data_dir / "train.mask.bin"
    val_mask_path = args.data_dir / "val.mask.bin"
    train_masks = load_memmap(train_mask_path, np.uint8) if args.stage == "sft" else None
    val_masks = load_memmap(val_mask_path, np.uint8) if args.stage == "sft" else None
    if args.stage == "sft" and (train_masks is None or len(train_masks) != len(train_tokens)):
        raise RuntimeError("SFT requires matching train.mask.bin and train.bin files")

    args.output.mkdir(parents=True, exist_ok=True)
    if is_main(rank):
        (args.output / "run-config.json").write_text(
            json.dumps({
                "stage": args.stage, "model": config.__dict__, "max_steps": args.max_steps,
                "optimizer": "AdamW", "betas": [0.9, 0.95],
                "weight_decay": args.weight_decay, "learning_rate": args.learning_rate,
                "warmup_steps": args.warmup_steps, "schedule": "cosine",
                "min_lr_ratio": args.min_lr_ratio, "precision": args.precision,
                "backend": args.backend, "world_size": world_size,
                "gradient_accumulation_steps": args.gradient_accumulation_steps,
                "micro_batch_size": args.micro_batch_size,
            }, indent=2), encoding="utf-8"
        )

    if args.backend == "deepspeed":
        import deepspeed
        if device.type != "cuda":
            raise RuntimeError("DeepSpeed ZeRO training requires CUDA GPUs in this AIL configuration")
        if args.precision == "bf16" and not torch.cuda.is_bf16_supported():
            raise RuntimeError("This GPU does not support BF16. Use --precision fp16 (e.g. Tesla T4).")
        zero_stage = int(ds_config.get("zero_optimization", {}).get("stage", 0))
        if zero_stage == 3:
            with deepspeed.zero.Init(config_dict_or_path=ds_config):
                model = AILGPT(config)
        else:
            model = AILGPT(config)
            model.to(device)
        model.gradient_checkpointing = args.gradient_checkpointing
    else:
        if args.precision == "bf16" and device.type == "cuda" and not torch.cuda.is_bf16_supported():
            raise RuntimeError("This GPU does not support BF16. Use --precision fp16.")
        model = AILGPT(config).to(device)
        model.gradient_checkpointing = args.gradient_checkpointing

    if args.init_checkpoint:
        initial = torch.load(args.init_checkpoint, map_location="cpu", weights_only=False)
        weights = initial.get("model", initial)
        missing, unexpected = model.load_state_dict(weights, strict=False)
        if unexpected:
            raise RuntimeError(f"Unexpected checkpoint keys: {unexpected[:8]}")
        if missing:
            raise RuntimeError(f"Checkpoint is missing model keys: {missing[:8]}")

    if args.backend == "deepspeed":
        optimizer = torch.optim.AdamW(
            optimizer_groups(model, args.weight_decay),
            lr=args.learning_rate, betas=(0.9, 0.95), eps=args.adam_eps,
        )
        scheduler = make_scheduler(optimizer, args.warmup_steps, args.max_steps, args.min_lr_ratio)
        engine, optimizer, _, scheduler = deepspeed.initialize(
            model=model, optimizer=optimizer, lr_scheduler=scheduler,
            config=ds_config, dist_init_required=False,
        )
        model_for_training = engine
        scaler = torch.amp.GradScaler("cuda", enabled=False)
    else:
        if world_size > 1:
            model = DistributedDataParallel(
                model, device_ids=[local_rank] if device.type == "cuda" else None,
                output_device=local_rank if device.type == "cuda" else None,
                find_unused_parameters=False,
            )
        model_for_training = model
        optimizer = torch.optim.AdamW(
            optimizer_groups(model_for_training, args.weight_decay),
            lr=args.learning_rate, betas=(0.9, 0.95), eps=args.adam_eps,
        )
        scheduler = make_scheduler(optimizer, args.warmup_steps, args.max_steps, args.min_lr_ratio)
        scaler = torch.amp.GradScaler(
            "cuda", enabled=(device.type == "cuda" and args.precision == "fp16")
        )

    start_step = 0
    best_val_loss = float("inf")
    if args.resume:
        if args.backend == "deepspeed":
            resume_path = args.resume
            load_dir, tag = str(resume_path.parent), resume_path.name
            loaded_path, client_state = model_for_training.load_checkpoint(load_dir, tag=tag)
            if not loaded_path:
                raise RuntimeError(f"Could not load DeepSpeed checkpoint: {args.resume}")
            start_step = int((client_state or {}).get("global_step", 0))
            best_val_loss = float((client_state or {}).get("best_validation_loss", best_val_loss))
        else:
            checkpoint_data = torch.load(args.resume, map_location="cpu", weights_only=False)
            raw_model = model_for_training.module if hasattr(model_for_training, "module") else model_for_training
            raw_model.load_state_dict(checkpoint_data["model"])
            optimizer.load_state_dict(checkpoint_data["optimizer"])
            scheduler.load_state_dict(checkpoint_data["scheduler"])
            scaler.load_state_dict(checkpoint_data.get("scaler", {}))
            start_step = int(checkpoint_data["global_step"])
            best_val_loss = float(checkpoint_data.get("best_validation_loss", best_val_loss))
            if "torch_rng_state" in checkpoint_data:
                torch.set_rng_state(checkpoint_data["torch_rng_state"])
            if "python_rng_state" in checkpoint_data:
                random.setstate(checkpoint_data["python_rng_state"])
            if "numpy_rng_state" in checkpoint_data:
                np.random.set_state(checkpoint_data["numpy_rng_state"])
            if torch.cuda.is_available() and checkpoint_data.get("cuda_rng_state") is not None:
                torch.cuda.set_rng_state_all(checkpoint_data["cuda_rng_state"])

    if is_main(rank):
        raw_model = model_for_training.module if hasattr(model_for_training, "module") else model_for_training
        print(json.dumps({
            "event": "training_started", "stage": args.stage,
            "parameters": raw_model.parameter_count(),
            "device": str(device), "world_size": world_size,
            "global_batch_size": args.micro_batch_size * args.gradient_accumulation_steps * world_size,
            "start_step": start_step, "target_steps": args.max_steps,
            "optimizer": "AdamW", "betas": [0.9, 0.95],
        }), flush=True)

    metrics_path = args.output / "metrics.jsonl"
    started = time.time()
    model_for_training.train()
    global_step = start_step

    while global_step < args.max_steps:
        step_started = time.time()
        if args.backend == "deepspeed":
            for _micro in range(args.gradient_accumulation_steps):
                x, y, mask = sample_batch(
                    train_tokens, train_masks, args.micro_batch_size, seq_len, device
                )
                with amp_context(device, args.precision):
                    logits = model_for_training(x)
                    loss = token_loss(logits, y, mask)
                model_for_training.backward(loss)
                model_for_training.step()
            global_step += 1
        else:
            optimizer.zero_grad(set_to_none=True)
            accumulated_loss = 0.0
            for micro in range(args.gradient_accumulation_steps):
                x, y, mask = sample_batch(
                    train_tokens, train_masks, args.micro_batch_size, seq_len, device
                )
                sync_context = (
                    model_for_training.no_sync()
                    if hasattr(model_for_training, "no_sync") and micro < args.gradient_accumulation_steps - 1
                    else torch.enable_grad()
                )
                with sync_context:
                    with amp_context(device, args.precision):
                        logits = model_for_training(x)
                        loss = token_loss(logits, y, mask)
                    scaled_loss = loss / args.gradient_accumulation_steps
                    scaler.scale(scaled_loss).backward()
                accumulated_loss += loss.detach().float().item()
            scaler.unscale_(optimizer)
            raw_model = model_for_training.module if hasattr(model_for_training, "module") else model_for_training
            torch.nn.utils.clip_grad_norm_(raw_model.parameters(), args.max_grad_norm)
            scaler.step(optimizer)
            scaler.update()
            scheduler.step()
            global_step += 1

        if global_step % args.eval_every == 0 or global_step == args.max_steps:
            val_loss = evaluate(
                model_for_training, val_tokens, val_masks, args, device, rank
            )
            if val_loss < best_val_loss:
                best_val_loss = val_loss
                if args.backend == "deepspeed":
                    model_for_training.save_checkpoint(
                        str(args.output / "deepspeed"),
                        tag=f"best-{global_step:08d}",
                        client_state={"global_step": global_step, "best_validation_loss": best_val_loss},
                    )
                elif is_main(rank):
                    raw_model = model_for_training.module if hasattr(model_for_training, "module") else model_for_training
                    torch.save({"model": raw_model.state_dict(), "global_step": global_step,
                                "best_validation_loss": best_val_loss, "model_config": config.__dict__},
                               args.output / "best-model.pt")
            if is_main(rank):
                train_loss_value = accumulated_loss / args.gradient_accumulation_steps if args.backend != "deepspeed" else float(loss.detach().item())
                record = {
                    "step": global_step, "stage": args.stage,
                    "train_loss": round(train_loss_value, 6),
                    "validation_loss": round(val_loss, 6),
                    "best_validation_loss": round(best_val_loss, 6),
                    "learning_rate": optimizer.param_groups[0]["lr"],
                    "step_seconds": round(time.time() - step_started, 3),
                    "elapsed_seconds": round(time.time() - started, 1),
                    "tokens_seen_estimate": global_step * args.micro_batch_size
                        * args.gradient_accumulation_steps * world_size * seq_len,
                }
                with metrics_path.open("a", encoding="utf-8") as stream:
                    stream.write(json.dumps(record) + "\n")
                print(json.dumps(record), flush=True)

        should_save = global_step % args.save_every == 0 or global_step == args.max_steps
        if should_save:
            if args.backend == "deepspeed":
                model_for_training.save_checkpoint(
                    str(args.output / "deepspeed"),
                    tag=f"step-{global_step:08d}",
                    client_state={"global_step": global_step, "best_validation_loss": best_val_loss},
                )
            elif is_main(rank):
                save_native_checkpoint(
                    args.output / "latest.pt", model_for_training, optimizer,
                    scheduler, scaler, global_step, best_val_loss, config, args,
                )
                save_native_checkpoint(
                    args.output / f"step-{global_step:08d}.pt", model_for_training,
                    optimizer, scheduler, scaler, global_step, best_val_loss, config, args,
                )

    if dist.is_initialized():
        dist.barrier()
    if is_main(rank):
        summary = {
            "project": "AIL BB5", "stage": args.stage, "status": "completed",
            "global_step": global_step, "best_validation_loss": best_val_loss,
            "elapsed_seconds": round(time.time() - started, 1),
            "optimizer": "AdamW", "betas": [0.9, 0.95],
            "precision": args.precision, "backend": args.backend,
            "output": str(args.output),
        }
        (args.output / "summary.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        print("AIL_BB5_TRAINING_FINISHED " + json.dumps(summary), flush=True)
    if dist.is_initialized():
        dist.destroy_process_group()


if __name__ == "__main__":
    main()
