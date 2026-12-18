# Spisal OS AI Gateway для Termux

Шлюз связывает M5StickS3 с OpenAI-совместимым локальным сервером на Android. Запросы к модели остаются на телефоне; Groq API key для локального чата не нужен.

## Установка

В Termux:

~~~bash
pkg update
pkg install python curl git
git clone https://github.com/tatarhost/cheatlab.git
cd cheatlab/termux-ai-gateway
chmod +x start.sh
~~~

Если репозиторий уже скачан, перейди в его папку.

## Запуск локальной модели

В первой сессии Termux запусти llama.cpp server на loopback-интерфейсе:

~~~bash
llama-server -m /путь/к/модели.gguf --host 127.0.0.1 --port 8000
~~~

Модель должна поддерживать OpenAI Chat Completions API.

## Запуск шлюза

Во второй сессии Termux:

~~~bash
cd cheatlab/termux-ai-gateway
bash start.sh
~~~

Шлюз выведет IP-адрес телефона и URL вида http://192.168.4.2:8765/v1. Адрес зависит от сети, поэтому используй фактический адрес из вывода.

## Подключение M5StickS3

1. Подключи телефон к Wi-Fi SPISAL-OS.
2. Открой панель http://192.168.4.1.
3. Укажи выведенный шлюзом адрес телефона в настройках локального AI.
4. Убедись, что Termux и M5StickS3 находятся в одной локальной сети.

Если Android блокирует входящие подключения, проверь разрешения Termux и локальный фаервол.

## API

- GET /health — состояние шлюза и локального сервера.
- GET /v1/models — список моделей llama.cpp.
- POST /v1/chat/completions — чат; изображения работают только с vision-моделью и поддерживающим её llama.cpp.

Шлюз не загружает модели автоматически. Распознавание аудио требует отдельного локального STT-сервера; llama-server сам по себе не гарантирует поддержку /v1/audio/transcriptions.

По умолчанию шлюз открыт для устройств в локальной сети. Используй его только в доверенной сети и не выставляй порт 8765 в публичный интернет.
