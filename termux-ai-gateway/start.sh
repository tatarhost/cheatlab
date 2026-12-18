#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v python >/dev/null 2>&1; then
  echo "Python не установлен. Выполни: pkg install python"
  exit 1
fi
echo "Проверяю локальную модель на 127.0.0.1:8000..."
if ! curl -fsS --max-time 3 http://127.0.0.1:8000/health >/dev/null 2>&1; then
  echo "Локальный AI-сервер не отвечает на 127.0.0.1:8000."
  echo "Сначала запусти llama-server с нужной GGUF-моделью."
  echo "Пример: llama-server -m /путь/к/модели.gguf --host 127.0.0.1 --port 8000"
  exit 1
fi
exec python server.py --upstream http://127.0.0.1:8000 --host 0.0.0.0 --port 8765
