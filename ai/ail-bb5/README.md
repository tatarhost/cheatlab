# AIL BB5 — 50B parameter training pipeline

AIL BB5 is configured as a decoder-only causal language model with approximately 50.09 billion parameters.

## Architecture profile

- 66 Transformer blocks
- Hidden size 8,192
- 64 attention heads and 8 KV heads (GQA)
- SwiGLU MLP intermediate size 24,576
- RoPE and RMSNorm
- Tied token embeddings, 32,000-token BPE vocabulary
- Starter context length: 2,048 tokens

The configuration is a target architecture, not a claim that the weights have been trained.

## Training stages

1. Pre-training: next-token prediction on lawful, quality-filtered text and code corpora.
2. SFT: supervised conversations and instruction examples. The data preparation script masks user/system prompt tokens and calculates loss on assistant/tool output.
3. Preference tuning: DPO is the recommended first alignment stage because it is simpler to validate than PPO/GRPO. A DPO trainer is not included in this initial branch yet.

## AdamW recipe

- AdamW betas: (0.9, 0.95); epsilon: 1e-8
- Weight decay: 0.1 on matrix weights; no decay on biases and normalization vectors
- Linear warmup, then cosine decay to 10% of peak learning rate
- Gradient clipping at norm 1.0
- Gradient accumulation and activation checkpointing
- PyTorch scaled-dot-product attention, selecting an eligible fused/FlashAttention backend when supported

## Data preparation

Input supports a directory or a single .txt, .jsonl, or .parquet file.

Pre-training JSONL records: {"text":"...","id":"optional-id"}. Parquet should contain a text or content column.

SFT JSONL records support messages arrays or prompt/chosen pairs.

Install dependencies and prepare tokenized shards:

```bash
pip install -r requirements.txt
python prepare_data.py --input /path/to/corpus --output data/pretrain --stage pretrain
python prepare_data.py --input /path/to/dialogues --output data/sft --stage sft --tokenizer data/pretrain/tokenizer.json
```

Keep dataset source URLs, licenses, versions, filtering configuration and deduplication reports alongside every run. Do not assume ChatGPT's proprietary training corpora or internal recipe are publicly available.

## Launch

Single process / multi-GPU DDP:

```bash
torchrun --nproc_per_node=8 train.py --stage pretrain --config configs/ail-bb5.json --data-dir data/pretrain --output runs/bb5-pretrain --precision bf16 --gradient-checkpointing --max-steps 100000
```

DeepSpeed ZeRO-3 with CPU offload:

```bash
deepspeed --num_gpus=8 train.py --backend deepspeed --deepspeed-config configs/zero3-offload-bf16.json --stage pretrain --config configs/ail-bb5.json --data-dir data/pretrain --output runs/bb5-pretrain --precision bf16 --gradient-checkpointing --max-steps 100000
```

For GPUs without BF16 support, such as Tesla T4, use --precision fp16 and configs/zero3-offload-fp16.json. Changing precision does not make two T4 GPUs sufficient for practical 50B pre-training.

## Hardware reality

A 50B model needs over 100 GB just for BF16 model weights. Training also needs memory for gradients, optimizer states, activations, communication buffers and temporary tensors. ZeRO-3 and CPU offload partition or move some of this memory; they do not remove the need for substantial aggregate GPU bandwidth, host RAM, storage and fast multi-node networking.

Kaggle T4 x2 is suitable for validating the data and code path with a tiny configuration, not for training this 50B model to useful quality. Benchmark throughput and memory on the actual cluster before scaling.

Training is not started automatically by adding these files.
