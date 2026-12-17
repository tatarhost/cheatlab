# CHEATLAB Kaggle reverse WebSocket tunnel

This replaces the changing public tunnel URL. Kaggle opens an outbound secure WebSocket to the CHEATLAB Worker; HTTP/OpenAI/SSE and admin calls are multiplexed over it.

## One-time Worker setup

From the worker/ directory, add one new secret. Do not overwrite an existing KAGGLE_CONFIG_ENCRYPTION_KEY: the older Kaggle configuration may already be encrypted with it, and changing it would make that value unreadable.

Generate the separate tunnel password with a cryptographically secure random generator in PowerShell:

```powershell
$bytes = New-Object byte[] 48
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$secret = [Convert]::ToBase64String($bytes)
$secret | Set-Clipboard
npx wrangler secret put KAGGLE_TUNNEL_SECRET --config .\wrangler.toml
```

Paste the clipboard value into Wrangler. Put the same value in Kaggle Notebook Secrets under the name KAGGLE_TUNNEL_SECRET. Do not put it in notebook source or GitHub.

Keep the current KAGGLE_CONFIG_ENCRYPTION_KEY unchanged. If it has never been configured, create it once using the existing CHEATLAB setup procedure before saving the local FastAPI API key. It encrypts the API key in D1; losing or replacing it makes the saved value unreadable.

## Kaggle Notebook cell

Run this after the local OpenAI-compatible FastAPI server has started and is listening on loopback (default http://127.0.0.1:8000):

```python
!pip -q install -r https://raw.githubusercontent.com/tatarhost/cheatlab/main/worker/kaggle_tunnel_requirements.txt
!wget -qO /kaggle/working/kaggle_tunnel_client.py https://raw.githubusercontent.com/tatarhost/cheatlab/main/worker/kaggle_tunnel_client.py

from kaggle_secrets import UserSecretsClient
import os

os.environ["KAGGLE_TUNNEL_SECRET"] = UserSecretsClient().get_secret("KAGGLE_TUNNEL_SECRET")
os.environ["KAGGLE_LOCAL_API_BASE"] = "http://127.0.0.1:8000"
os.environ["KAGGLE_TUNNEL_URL"] = "wss://cheatlab.tatarhost.workers.dev/api/kaggle-ai/tunnel/ws"

!python /kaggle/working/kaggle_tunnel_client.py
```

Change KAGGLE_LOCAL_API_BASE if the FastAPI server listens on another local port. Keep this notebook cell running while the GPU node should be available. The agent reconnects with exponential backoff if the WebSocket drops.

## Website admin setup

Open /kaggle-ai as a CHEATLAB administrator. The old Tunnel URL field is removed. Enter the API key used by the local FastAPI server and save it. The Worker encrypts this key before storing it in D1. The admin panel reports whether the Kaggle node is connected.

The model proxy still requires a valid CHEATLAB kag_... key backed by an active 100 SPN / 30-day subscription. The Kaggle tunnel credential is separate and only authorizes the persistent node connection.

## Protocol

Worker to Kaggle:
- req: {type,id,method,path,headers,body_b64}
- cancel: {type,id}

Kaggle to Worker:
- res_start: {type,id,status,headers}
- res_chunk: {type,id,data_b64}
- res_end: {type,id}
- res_error: {type,id,status,error}
- ping / pong

The Durable Object responds to its own JSON ping with pong. WebSocket protocol-level ping/pong is handled by Cloudflare's runtime. SSE response bytes are forwarded as stream chunks without copying upstream content-encoding, content-length, or transfer-encoding.
