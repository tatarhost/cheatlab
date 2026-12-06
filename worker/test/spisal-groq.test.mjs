import assert from 'node:assert/strict';
import { handleAil } from '../src/ail.js';

const API_KEY = 'gsk_unit_test_key_not_real';
const BASE = 'https://api.groq.com/openai/v1';
const env = { STORE: { throttle: async () => true } };
const originalFetch = globalThis.fetch;

async function readJson(response) {
  return await response.json();
}

try {
  // A missing key is a setup state, not an upstream API failure.
  {
    const response = await handleAil(
      new Request('https://worker.test/api/spisal/status'),
      env,
    );
    const data = await readJson(response);
    assert.equal(response.status, 200);
    assert.equal(data.configured, false);
  }

  // The key check returns the models available to that key instead of
  // requiring one hard-coded model ID to be present.
  {
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), BASE + '/models');
      assert.equal(init.headers.Authorization, 'Bearer ' + API_KEY);
      return new Response(JSON.stringify({
        object: 'list',
        data: [
          { id: 'openai/gpt-oss-20b', active: true },
          { id: 'qwen/qwen3.8-27b', active: true },
          { id: 'whisper-large-v3-turbo', active: true },
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const response = await handleAil(
      new Request('https://worker.test/api/spisal/status?baseUrl=' + encodeURIComponent(BASE), {
        headers: { 'x-groq-api-key': API_KEY },
      }),
      env,
    );
    const data = await readJson(response);
    assert.equal(response.status, 200);
    assert.equal(data.ok, true);
    assert.deepEqual(data.models, [
      'openai/gpt-oss-20b',
      'qwen/qwen3.8-27b',
      'whisper-large-v3-turbo',
    ]);
  }

  // A custom non-Groq URL is rejected before any outbound request.
  {
    globalThis.fetch = async () => { throw new Error('fetch must not be called'); };
    const response = await handleAil(
      new Request('https://worker.test/api/spisal/status?baseUrl=' + encodeURIComponent('https://127.0.0.1/openai/v1'), {
        headers: { 'x-groq-api-key': API_KEY },
      }),
      env,
    );
    const data = await readJson(response);
    assert.equal(response.status, 400);
    assert.match(data.error, /официальный адрес/i);
  }

  // Chat uses the selected model and inference parameters from the phone UI.
  {
    let sentBody;
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), BASE + '/chat/completions');
      sentBody = JSON.parse(init.body);
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'Привет со стороны Groq' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const response = await handleAil(
      new Request('https://worker.test/api/spisal/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-groq-api-key': API_KEY,
          'cf-connecting-ip': '192.0.2.1',
        },
        body: JSON.stringify({
          message: 'Привет',
          config: {
            baseUrl: BASE,
            chatModel: 'openai/gpt-oss-20b',
            visionModel: 'qwen/qwen3.8-27b',
            temperature: 0.4,
            maxCompletionTokens: 512,
            reasoningEffort: 'low',
          },
        }),
      }),
      env,
    );
    const data = await readJson(response);
    assert.equal(response.status, 200);
    assert.equal(data.answer, 'Привет со стороны Groq');
    assert.equal(sentBody.model, 'openai/gpt-oss-20b');
    assert.equal(sentBody.temperature, 0.4);
    assert.equal(sentBody.max_completion_tokens, 512);
    assert.equal(sentBody.reasoning_effort, 'low');
  }

  // Image requests use the separately selected vision model.
  {
    let sentBody;
    globalThis.fetch = async (_input, init) => {
      sentBody = JSON.parse(init.body);
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'На фото объект.' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const response = await handleAil(
      new Request('https://worker.test/api/spisal/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-groq-api-key': API_KEY,
          'cf-connecting-ip': '192.0.2.2',
        },
        body: JSON.stringify({
          message: 'Что на фото?',
          image: 'data:image/jpeg;base64,aGVsbG8=',
          config: { baseUrl: BASE, visionModel: 'qwen/qwen3.8-27b' },
        }),
      }),
      env,
    );
    const data = await readJson(response);
    assert.equal(response.status, 200);
    assert.equal(data.answer, 'На фото объект.');
    assert.equal(sentBody.model, 'qwen/qwen3.8-27b');
    assert.equal(sentBody.messages.at(-1).content[1].image_url.url, 'data:image/jpeg;base64,aGVsbG8=');
  }

  // Speech transcription uses the selected audio model.
  {
    let sentModel;
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), BASE + '/audio/transcriptions');
      sentModel = init.body.get('model');
      return new Response(JSON.stringify({ text: 'тестовая запись' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    };
    const response = await handleAil(
      new Request('https://worker.test/api/spisal/transcribe?baseUrl=' + encodeURIComponent(BASE) + '&model=whisper-large-v3', {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav', 'x-groq-api-key': API_KEY },
        body: new Uint8Array(64),
      }),
      env,
    );
    const data = await readJson(response);
    assert.equal(response.status, 200);
    assert.equal(data.text, 'тестовая запись');
    assert.equal(sentModel, 'whisper-large-v3');
  }

  console.log('Spisal Groq configuration tests passed.');
} finally {
  globalThis.fetch = originalFetch;
}
