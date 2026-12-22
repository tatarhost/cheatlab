#pragma once
#include <pgmspace.h>

static const char SPISAL_WEB_PAGE[] PROGMEM = R"SPISALHTML(
<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#090909">
<title>Spisal OS</title>
<style>
:root{color-scheme:dark;--bg:#080808;--panel:#121212;--line:#303030;--text:#f4f4f4;--muted:#929292;--accent:#d8f36a}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
main{width:min(760px,100%);margin:auto;padding:12px 12px max(24px,env(safe-area-inset-bottom))}
header{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);padding:10px 2px 14px;margin-bottom:12px;gap:12px}
.brand{font-size:20px;font-weight:850;letter-spacing:.1em}.sub{color:var(--muted);font-size:11px;letter-spacing:.08em}
.status{border:1px solid var(--line);padding:6px 8px;font-size:11px;color:var(--accent);white-space:nowrap}
.card{background:var(--panel);border:1px solid var(--line);padding:14px;margin:10px 0}
h2{font-size:12px;letter-spacing:.13em;margin:0 0 12px;color:#ddd}
label{display:block;color:#bbb;font-size:12px;margin:11px 0 5px}
textarea,input,select{width:100%;border:1px solid #444;background:#090909;color:#fff;padding:12px;font:inherit;border-radius:0;outline:none}
textarea{min-height:84px;resize:vertical}
input[type=file]{padding:9px;font-size:12px}
button{border:1px solid #eee;background:#eee;color:#080808;padding:12px 14px;font-weight:800;font-size:12px;letter-spacing:.04em;border-radius:0;cursor:pointer}
button.secondary{background:#171717;color:#eee;border-color:#444}
button.danger{background:#241414;color:#ffcaca;border-color:#633}
button:disabled{opacity:.45}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.row button{flex:1}
small,.hint{color:var(--muted);font-size:11px}
#toast{min-height:22px;color:var(--accent);font-size:12px;margin-top:8px}
#preview{max-width:100%;max-height:210px;display:none;margin-top:10px;border:1px solid var(--line)}
.statusline{color:#aaa;font-size:12px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
details summary{cursor:pointer;color:#bbb;font-size:12px;font-weight:700}.profile-list{display:grid;gap:6px;margin:10px 0}.wifi-profile{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 9px;border:1px solid var(--line);font-size:12px}.wifi-profile .active{color:var(--accent)}.wifi-profile button{width:auto;padding:7px 10px;margin:0}
footer{padding:10px 2px;color:#666;font-size:10px;line-height:1.55}
.pill{display:inline-block;border:1px solid #3b3b3b;padding:3px 7px;font-size:10px;color:#bbb}
@media(min-width:650px){main{padding-top:24px}.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}}
</style>
</head>
<body>
<main>
<header>
  <div><div class="brand">SPISAL OS</div><div class="sub">M5STICKS3 · PHONE LOCAL AI</div></div>
  <div class="status" id="status">CONNECTING…</div>
</header>

<section class="card">
  <h2>ПОДКЛЮЧЕНИЕ GROQ API</h2>
  <p class="hint">Можно использовать локальную модель на Android через Termux — тогда Groq API-ключ не нужен. Для облачного режима оставь переключатель выключенным.</p>
  <label><input id="phoneAiEnabled" type="checkbox" style="width:auto;margin-right:8px">ОБРАБАТЫВАТЬ AI НА ТЕЛЕФОНЕ (TERMUX)</label>
  <label for="phoneAiBaseUrl">Локальный AI URL</label>
  <input id="phoneAiBaseUrl" type="url" autocomplete="off" spellcheck="false" value="http://192.168.4.2:8765/v1">
  <p class="hint">В Termux запусти termux-ai-gateway/start.sh и вставь сюда Phone LAN URL из вывода. Пример: http://192.168.4.2:8765/v1</p>
  <label for="groqKey">Groq API-ключ</label>
  <input id="groqKey" type="password" maxlength="512" autocomplete="off" spellcheck="false" placeholder="gsk_…">
  <details id="groqOptions" open>
    <summary>НАСТРОЙКИ ПОДКЛЮЧЕНИЯ И МОДЕЛЕЙ</summary>
    <label for="groqBaseUrl">API Base URL</label>
    <input id="groqBaseUrl" type="url" autocomplete="off" spellcheck="false" readonly value="https://api.groq.com/openai/v1">
    <p class="hint">Используется официальный адрес Groq: https://api.groq.com/openai/v1. Запросы к моделям отправляет сам M5StickS3.</p>
    <div class="two">
      <div>
        <label for="groqChatModel">Модель для текста</label>
        <input id="groqChatModel" list="groqModels" maxlength="160" autocomplete="off" value="qwen/qwen3.8-27b">
      </div>
      <div>
        <label for="groqVisionModel">Модель для фотографий</label>
        <input id="groqVisionModel" list="groqModels" maxlength="160" autocomplete="off" value="qwen/qwen3.8-27b">
      </div>
    </div>
    <label for="groqAudioModel">Модель для распознавания голоса</label>
    <input id="groqAudioModel" list="groqModels" maxlength="160" autocomplete="off" value="whisper-large-v3-turbo">
    <datalist id="groqModels"></datalist>
    <p class="hint" id="groqModelInfo">Список доступных моделей загрузится после проверки API-ключа.</p>
    <div class="two">
      <div>
        <label for="groqReasoning">Режим рассуждения</label>
        <select id="groqReasoning">
          <option value="">AUTO — настройка модели</option>
          <option value="none">NONE — быстрее</option>
          <option value="low">LOW</option>
          <option value="medium">MEDIUM</option>
          <option value="high">HIGH — подробнее</option>
        </select>
      </div>
      <div>
        <label for="groqTemperature">Температура (0–2)</label>
        <input id="groqTemperature" type="number" min="0" max="2" step="0.1" value="0.6">
      </div>
    </div>
    <label for="groqMaxTokens">Максимум токенов ответа (64–8192)</label>
    <input id="groqMaxTokens" type="number" min="64" max="8192" step="64" value="1200">
  </details>
  <div class="row">
    <button id="saveGroq">СОХРАНИТЬ И ПРОВЕРИТЬ</button>
    <button class="secondary" id="clearGroq">УДАЛИТЬ КЛЮЧ</button>
  </div>
  <div class="statusline"><span>СТАТУС КЛЮЧА</span><span class="pill" id="groqState">KEY REQUIRED</span></div>
  <p class="hint">Создать ключ: <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">console.groq.com/keys</a>. Не отправляй ключ в сообщения.</p>
</section>

<section class="card">
  <div class="statusline"><span>ЛОКАЛЬНАЯ ПАНЕЛЬ</span><span class="pill" id="deviceState">DEVICE READY</span><span class="pill" id="cloudState">GROQ KEY REQUIRED</span></div>
  <h2 style="margin-top:12px">ЗАДАЙ ВОПРОС SPISAL AI</h2>
  <textarea id="question" placeholder="Напиши вопрос или приложи фотографию. Голос записывай на самом M5StickS3…"></textarea>
  <label for="photo">Фотография с телефона</label>
  <input id="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment">
  <img id="preview" alt="Предпросмотр фото">
  <div class="row">
    <button id="ask">ОТПРАВИТЬ В AI</button>
    <button class="secondary" id="clear">ОЧИСТИТЬ</button>
  </div>
  <div id="toast"></div>
</section>

<section class="card">
  <h2>ВСТРОЕННЫЙ МИКРОФОН M5STICKS3</h2>
  <div class="statusline"><span>ЗАПИСЬ НА САМОМ УСТРОЙСТВЕ</span><span class="pill" id="stickMicState">MIC READY</span></div>
  <div class="row"><button class="secondary" id="stickMic">ЗАПИСАТЬ ГОЛОС НА СТИКЕ · 5 СЕК.</button></div>
  <div id="micTranscript" class="hint"></div>
  <p class="hint">M5StickS3 записывает звук встроенным MEMS-микрофоном. Затем сам стик отправляет WAV в Groq Whisper, получает текст, задаёт вопрос выбранной модели и выводит ответ на дисплей. Также можно удерживать кнопку A на стике около 1,2 секунды, чтобы включить или остановить запись; после записи нажми B для обработки.</p>
</section>

<div class="two">
<section class="card">
  <h2>ПОДКЛЮЧИТЬ МОЮ РАЗДАЧУ К M5STICK</h2>
  <div class="statusline"><span>ИНТЕРНЕТ ДЛЯ SPISAL AI</span><span class="pill" id="uplinkState">LOCAL ONLY</span></div>
  <label for="ssid">Название твоей точки доступа (SSID)</label>
  <input id="ssid" maxlength="32" autocomplete="off" placeholder="Например, AndroidAP">
  <label for="password">Пароль раздачи</label>
  <input id="password" maxlength="63" type="password" autocomplete="off" placeholder="Пароль от 8 символов">
  <div class="row">
    <button class="secondary" id="saveWifi">ПОДКЛЮЧИТЬ МОЮ РАЗДАЧУ</button>
    <button class="danger" id="clearWifi">УДАЛИТЬ ВСЕ СЕТИ</button>
  </div>
  <div id="wifiProfiles" class="profile-list">Сохранённые сети загружаются…</div>
  <p class="hint">Включи хот-спот 2,4 ГГц, затем добавь его имя и пароль. Можно сохранить до пяти сетей: стик будет пробовать их автоматически после потери связи. Пароли хранятся в NVS памяти стика и не показываются в списке. «Удалить все сети» очищает сохранённые профили.</p>
</section>

<section class="card">
  <h2>СВЯЗЬ С УСТРОЙСТВОМ</h2>
  <div id="netInfo" class="hint">Проверяю состояние точки доступа…</div>
  <div class="row"><button class="secondary" id="netDiagBtn">ПРОВЕРИТЬ DNS И HTTPS</button></div>
  <div id="netDiag" class="hint" style="white-space:pre-wrap;margin:10px 0">Диагностика ещё не запускалась.</div>
  <p class="hint">Проверка показывает состояние Wi-Fi, шлюза, DNS, NTP и обычного HTTPS-соединения. Она не меняет сетевые настройки.</p>
  <p class="hint">QR для подключения к SPISAL-OS показывается на физическом дисплее M5StickS3 сразу после запуска. Нажми A, чтобы открыть обычный экран; удерживай B одну секунду, чтобы снова показать или скрыть QR.</p>
  <p class="hint">Сеть: <b>SPISAL-OS</b> · Пароль: <b>s3study88</b> · Панель: <b>http://192.168.4.1</b></p>
</section>
</div>

<section class="card" id="mouseCard">
  <h2>AIR MOUSE · ГИРОСКОП</h2>
  <div class="statusline"><span>УПРАВЛЕНИЕ НАКЛОНОМ STICKS3</span><span class="pill" id="mouseState">IMU READY / OFF</span></div>
  <p class="hint">Поворачивай корпус стика, чтобы двигать курсор Windows. Синяя передняя кнопка A — ЛКМ, кнопка B — ПКМ.</p>
  <div class="row"><button id="mouseEnable">ВКЛЮЧИТЬ AIR MOUSE</button><button class="secondary" id="mouseDisable">ВЫКЛЮЧИТЬ</button></div>
  <p class="hint">Для системного курсора запусти <a href="https://github.com/tatarhost/cheatlab/actions/workflows/stick-mouse-exe.yml" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">CHEATLAB StickMouse для Windows</a> и укажи IP стика. Оба устройства должны быть в одной Wi-Fi сети.</p>
</section>

<section class="card" id="otaCard">
  <h2>CHEATLAB BOOT · ОБНОВЛЕНИЯ</h2>
  <p class="hint">Проверяй наши прошивки по HTTPS. Новая версия записывается в свободный OTA-слот; текущая система остаётся на месте до завершения проверки.</p>
  <div class="row">
    <select id="otaTarget" aria-label="Выбрать прошивку"><option value="spisal">Spisal OS</option><option value="mac">CHEATLAB Mac OS</option><option value="custom">Внешняя прошивка по HTTPS</option></select>
    <button id="otaCheck">ПРОВЕРИТЬ</button>
  </div>
  <input id="customOtaManifest" type="url" maxlength="512" placeholder="https://example.com/sticks3/ota.txt" aria-label="Ссылка на внешний OTA-манифест">
  <p class="hint">Внешний манифест: CHEATLAB_OTA_V1, chip=ESP32-S3, layout=default_8MB_ota, HTTPS BIN URL, размер и SHA-256. Загружай только прошивки от доверенного автора.</p>
  <div id="otaStatus" class="hint">Подключи стик к Wi-Fi с интернетом.</div>
  <button id="otaInstall" disabled>УСТАНОВИТЬ ВЫБРАННУЮ СИСТЕМУ</button>
  <p class="hint">Устанавливаются только проверенные образы CHEATLAB для M5StickS3 с подходящей OTA-разметкой. Произвольные чужие BIN нельзя безопасно ставить без проверки совместимости.</p>
</section>

<footer>
  SPISAL OS 1.21 · Встроенный микрофон, Groq Whisper и AI-запросы работают с M5StickS3. Телефон нужен для Wi-Fi и настройки ключа. Ответ показывается на дисплее стика. Секрет: удерживай A+B 8 секунд; B отменяет.
</footer>
</main>

<script>
(function(){
'use strict';
const WORKER='https://cheatlab.tatarhost.workers.dev';
const $=id=>document.getElementById(id);
let imageData=null;
let history=[];
let lastCloudCheck=0;
const DEFAULT_GROQ_CONFIG={
  baseUrl:'https://api.groq.com/openai/v1',
  phoneAiEnabled:false,
  phoneAiBaseUrl:'http://192.168.4.2:8765/v1',
  chatModel:'qwen/qwen3.8-27b',
  visionModel:'qwen/qwen3.8-27b',
  transcriptionModel:'whisper-large-v3-turbo',
  reasoningEffort:'',
  temperature:0.6,
  maxCompletionTokens:1200
};
let groqApiKey='';
let groqConfig={...DEFAULT_GROQ_CONFIG};
// The API key is stored on the device, not in browser storage.
try{localStorage.removeItem('spisal_groq_api_key');}catch(_){}
try{
  const saved=JSON.parse(localStorage.getItem('spisal_groq_config')||'{}');
  if(saved&&typeof saved==='object'&&!Array.isArray(saved))groqConfig={...DEFAULT_GROQ_CONFIG,...saved};
}catch(_){}
function toast(message){$('toast').textContent=message;}
function readGroqConfig(){
  return {
    baseUrl:$('groqBaseUrl').value.trim()||DEFAULT_GROQ_CONFIG.baseUrl,
    phoneAiEnabled:$('phoneAiEnabled').checked,
    phoneAiBaseUrl:$('phoneAiBaseUrl').value.trim()||DEFAULT_GROQ_CONFIG.phoneAiBaseUrl,
    chatModel:$('groqChatModel').value.trim()||DEFAULT_GROQ_CONFIG.chatModel,
    visionModel:$('groqVisionModel').value.trim()||DEFAULT_GROQ_CONFIG.visionModel,
    transcriptionModel:$('groqAudioModel').value.trim()||DEFAULT_GROQ_CONFIG.transcriptionModel,
    reasoningEffort:$('groqReasoning').value,
    temperature:Number($('groqTemperature').value),
    maxCompletionTokens:Number($('groqMaxTokens').value)
  };
}
function applyGroqConfig(config){
  $('groqBaseUrl').value=config.baseUrl;
  $('phoneAiEnabled').checked=!!config.phoneAiEnabled;
  $('phoneAiBaseUrl').value=config.phoneAiBaseUrl||DEFAULT_GROQ_CONFIG.phoneAiBaseUrl;
  $('groqChatModel').value=config.chatModel;
  $('groqVisionModel').value=config.visionModel;
  $('groqAudioModel').value=config.transcriptionModel;
  $('groqReasoning').value=config.reasoningEffort||'';
  $('groqTemperature').value=String(config.temperature);
  $('groqMaxTokens').value=String(config.maxCompletionTokens);
}
function persistGroqConfig(config){
  groqConfig=config;
  try{localStorage.setItem('spisal_groq_config',JSON.stringify(config));}catch(_){}
}
function updateGroqModels(models){
  const list=$('groqModels');
  list.replaceChildren();
  const ids=Array.isArray(models)?models:[];
  ids.forEach(id=>{
    if(typeof id!=='string')return;
    const option=document.createElement('option');
    option.value=id;
    list.appendChild(option);
  });
  $('groqModelInfo').textContent=ids.length
    ? 'API доступен. Найдено моделей: '+ids.length+'. Начни вводить ID модели для подсказок.'
    : 'API ответил, но список моделей пуст.';
}
async function verifyGroqKey(){
  const response=await localPost('/api/groq/test','','');
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw new Error(data.error||('Проверка Groq завершилась с HTTP '+response.status));
  updateGroqModels(data.models);
  if(groqConfig.phoneAiEnabled&&Array.isArray(data.models)&&data.models.length){
    const available=data.models;
    const current=$('groqChatModel').value.trim();
    const selected=available.includes(current)?current:available[0];
    $('groqChatModel').value=selected;
    $('groqVisionModel').value=selected;
    groqConfig={...groqConfig,chatModel:selected,visionModel:selected};
    persistGroqConfig(groqConfig);
  }
  return data;
}
applyGroqConfig(groqConfig);
$('groqKey').value='';
$('saveGroq').addEventListener('click',async()=>{
  const key=$('groqKey').value.trim();
  const config=readGroqConfig();
  if(!config.phoneAiEnabled&&key.length&&key.length<20){toast('Проверь Groq API-ключ.');return;}
  if(config.phoneAiEnabled&&config.phoneAiBaseUrl.indexOf('http://')!==0){toast('Локальный URL должен начинаться с http://');return;}
  const button=$('saveGroq');button.disabled=true;
  $('groqState').textContent='SAVING TO STICK…';
  try{
    const payload={api_key:key,phoneAiEnabled:config.phoneAiEnabled,phoneAiBaseUrl:config.phoneAiBaseUrl,chatModel:config.chatModel,visionModel:config.visionModel,transcriptionModel:config.transcriptionModel,reasoningEffort:config.reasoningEffort,temperature:config.temperature,maxCompletionTokens:config.maxCompletionTokens};
    await localPost('/api/groq/config',JSON.stringify(payload),'application/json');
    groqApiKey='';
    $('groqKey').value='';
    persistGroqConfig(config);
    const data=await verifyGroqKey();
    $('groqState').textContent=(config.phoneAiEnabled?'PHONE AI':'CONNECTED')+' · '+data.models.length+' MODELS';
    $('cloudState').textContent=config.phoneAiEnabled?'PHONE AI ONLINE':'GROQ ONLINE · DEVICE';
    $('cloudState').style.color='var(--accent)';
    const chosen=[config.chatModel,config.visionModel,config.transcriptionModel];
    const missing=chosen.filter(model=>!data.models.includes(model));
    const note=missing.length?' Не найдена модель: '+missing.join(', ')+'. Проверь ID модели.':' Модели доступны.';
    toast(config.phoneAiEnabled?'Телефонный AI подключён. Запросы чата идут в Termux, API-ключ не нужен.'+note:'Ключ сохранён в памяти M5StickS3. Браузер ключ не хранит.'+note);
    lastCloudCheck=Date.now();
  }catch(error){
    $('groqState').textContent='CONNECTION ERROR';
    $('cloudState').textContent=config.phoneAiEnabled?'PHONE AI ERROR':'GROQ ERROR';
    $('cloudState').style.color='#ff7777';
    toast(error.message);
  }finally{button.disabled=false;}
});
$('clearGroq').addEventListener('click',async()=>{
  try{
    await localPost('/api/groq/config',JSON.stringify({clear_key:true}),'application/json');
    groqApiKey='';$('groqKey').value='';
    $('groqState').textContent='KEY REMOVED';
    $('cloudState').textContent='GROQ KEY REQUIRED';
    $('cloudState').style.color='var(--muted)';
    toast('Ключ удалён из памяти M5StickS3.');
  }catch(error){toast(error.message);}
});
function escText(value){return String(value||'').trim();}
async function localPost(path,body,contentType){
  let response;
  try{
    response=await fetch(path,{method:'POST',headers:contentType?{'Content-Type':contentType}:{},body:body,cache:'no-store'});
  }catch(error){
    const reason=String(error&&error.message||'');
    throw new Error(/failed to fetch|networkerror|load failed/i.test(reason)
      ? 'Нет связи со стиком. Проверь, что телефон подключён к Wi-Fi SPISAL-OS и открыта http://192.168.4.1.'
      : (reason||'Ошибка локального подключения.'));
  }
  if(!response.ok){
    const raw=await response.text().catch(()=>'');
    let message=raw;
    try{
      const data=raw?JSON.parse(raw):{};
      message=data.error||data.message||data.detail||raw;
    }catch(_){}
    message=String(message||('HTTP '+response.status)).slice(0,700);
    throw new Error('HTTP '+response.status+': '+message);
  }
  return response;
}
async function sendToStick(text){
  const value=escText(text);
  if(!value)return;
  const response=await localPost('/api/text',value,'text/plain;charset=UTF-8');
  if(!response.ok)throw new Error('Не удалось показать ответ на экране стика.');
}
async function encodePhoto(file){
  const objectUrl=URL.createObjectURL(file);
  try{
    const img=new Image();
    await new Promise((resolve,reject)=>{
      img.onload=resolve;img.onerror=()=>reject(new Error('Не удалось открыть фото.'));
      img.src=objectUrl;
    });
    const scale=Math.min(1,1280/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=canvas.getContext('2d',{alpha:false});
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',0.72);
  }finally{URL.revokeObjectURL(objectUrl);}
}
$('photo').addEventListener('change',async()=>{
  imageData=null;
  const file=$('photo').files&&$('photo').files[0];
  if(!file){$('preview').style.display='none';return;}
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)){toast('Выбери JPEG, PNG или WebP.');return;}
  if(file.size>15*1024*1024){toast('Фото слишком большое. Выбери изображение поменьше.');return;}
  try{
    imageData=await encodePhoto(file);
    $('preview').src=imageData;
    $('preview').style.display='block';
    toast('Фото готово к отправке.');
  }catch(error){toast(error.message);}
});
function networkErrorText(error){
  const message=String(error&&error.message||error||'');
  if(error instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(message)){
    return 'НЕ УДАЛОСЬ СВЯЗАТЬСЯ С GROQ. Проверь интернет на телефоне и доступность сервиса, затем повтори запрос.';
  }
  return message || 'Неизвестная ошибка сети.';
}
async function askAI(message,photo){
  const button=$('ask');button.disabled=true;
  const activeConfig=readGroqConfig();
  toast(photo?'M5StickS3 отправляет фото в '+activeConfig.visionModel+'…':'M5StickS3 отправляет запрос в '+activeConfig.chatModel+'…');
  try{
    const response=await localPost('/api/ai/chat',JSON.stringify({
      message:message||'',image:photo||'',history:history.slice(-8)
    }),'application/json');
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok)throw new Error(data.error||('AI HTTP '+response.status));
    const answer=escText(data.answer);
    if(!answer)throw new Error('ИИ вернул пустой ответ.');
    history.push({role:'user',content:message||'Проанализируй фотографию'});
    history.push({role:'assistant',content:answer});
    $('question').value='';
    imageData=null;
    $('photo').value='';
    $('preview').style.display='none';
    toast('ГОТОВО. Groq обработал запрос на M5StickS3; ответ показан на дисплее.');
  }catch(error){toast(error.message);}
  finally{button.disabled=false;}
}
$('ask').addEventListener('click',()=>askAI($('question').value.trim(),imageData));
$('clear').addEventListener('click',async()=>{
  $('question').value='';
  imageData=null;$('photo').value='';$('preview').style.display='none';
  try{await localPost('/api/clear','','');}catch(_){}
  toast('Поле очищено. Экран стика очищен.');
});
let micPollTimer=null;
let micProcessBusy=false;
async function pollStickMic(){
  try{
    const response=await fetch('/api/status',{cache:'no-store'});
    const state=await response.json();
    if(state.micActive){
      $('stickMicState').textContent='RECORDING…';
      return;
    }
    if(state.micReady&&!micProcessBusy){
      micProcessBusy=true;
      $('stickMicState').textContent='GROQ PROCESSING…';
      $('micTranscript').textContent='Запись отправлена в Groq Whisper с самого устройства…';
      try{
        const resultResponse=await localPost('/api/mic/process','','');
        const result=await resultResponse.json().catch(()=>({}));
        if(!resultResponse.ok||!result.ok)throw new Error(result.error||'Не удалось обработать запись.');
        $('micTranscript').textContent='Распознано: '+(result.transcript||'');
        $('stickMicState').textContent='AI ANSWER ON DISPLAY';
        toast('Голос распознан, ответ отправлен на дисплей M5StickS3.');
      }catch(error){
        $('stickMicState').textContent='MIC ERROR';
        toast(error.message);
      }finally{
        micProcessBusy=false;
        if(micPollTimer){clearInterval(micPollTimer);micPollTimer=null;}
        $('stickMic').disabled=false;
      }
    }
  }catch(error){
    $('stickMicState').textContent='DEVICE OFFLINE';
    if(micPollTimer){clearInterval(micPollTimer);micPollTimer=null;}
    $('stickMic').disabled=false;
    toast(error.message);
  }
}
$('stickMic').addEventListener('click',async()=>{
  const button=$('stickMic');button.disabled=true;
  try{
    const statusResponse=await fetch('/api/status',{cache:'no-store'});
    const status=await statusResponse.json();
    if(status.micActive){
      toast('Микрофон уже записывает. Дождись окончания записи.');
      button.disabled=false;
      return;
    }
    await localPost('/api/mic/toggle','','');
    $('stickMicState').textContent='RECORDING…';
    $('micTranscript').textContent='Говори рядом с микрофоном стика. Запись длится до 5 секунд.';
    toast('M5StickS3 записывает голос встроенным микрофоном…');
    if(micPollTimer)clearInterval(micPollTimer);
    micPollTimer=setInterval(pollStickMic,400);
  }catch(error){
    button.disabled=false;
    $('stickMicState').textContent='MIC ERROR';
    toast(error.message);
  }
});
$('saveWifi').addEventListener('click',async()=>{
  const ssid=$('ssid').value.trim();
  const password=$('password').value;
  if(!ssid){toast('Укажи имя Wi-Fi сети.');return;}
  const button=$('saveWifi');button.disabled=true;
  try{
    const body=new URLSearchParams({ssid,password});
    const response=await localPost('/api/wifi',body,'application/x-www-form-urlencoded;charset=UTF-8');
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'Не удалось сохранить Wi-Fi.');
    toast('Сеть сохранена. Стик подключается; SPISAL-OS остаётся включённой.');await loadWifiProfiles();
  }catch(error){toast(error.message);}
  finally{button.disabled=false;}
});
$('clearWifi').addEventListener('click',async()=>{
  try{await localPost('/api/wifi/clear','','');toast('Все сохранённые Wi-Fi сети удалены.');await loadWifiProfiles();}
  catch(error){toast(error.message);}
});
async function loadWifiProfiles(){
  try{
    const response=await fetch('/api/wifi/profiles',{cache:'no-store'});
    const data=await response.json();
    const root=$('wifiProfiles');root.replaceChildren();
    if(!data.items||!data.items.length){root.textContent='Сохранённых сетей пока нет.';return;}
    data.items.forEach(item=>{
      const row=document.createElement('div');row.className='wifi-profile';
      const name=document.createElement('span');
      name.textContent=item.ssid+(item.connected?' · ПОДКЛЮЧЕНО':'');
      if(item.connected)name.className='active';
      const forget=document.createElement('button');forget.className='secondary';forget.textContent='ЗАБЫТЬ';
      forget.addEventListener('click',async()=>{
        try{
          const body=new URLSearchParams({index:item.index});
          const response=await localPost('/api/wifi/forget',body,'application/x-www-form-urlencoded;charset=UTF-8');
          if(!response.ok)throw new Error('Не удалось удалить сеть.');
          await loadWifiProfiles();toast('Профиль Wi-Fi удалён.');
        }catch(error){toast(error.message);}
      });
      row.append(name,forget);root.append(row);
    });
  }catch(error){$('wifiProfiles').textContent='Не удалось загрузить список сетей.';}
}
async function setMouseMode(enabled){
  try{
    const body=new URLSearchParams({enabled:enabled?'1':'0'});
    const response=await localPost('/api/mouse/enable',body,'application/x-www-form-urlencoded;charset=UTF-8');
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Ошибка IMU');
    $('mouseState').textContent=data.enabled?'AIR MOUSE ON · A=ЛКМ · B=ПКМ':'IMU READY / OFF';
  }catch(error){$('mouseState').textContent='IMU ERROR';toast(error.message);}
}
async function refreshMouseState(){
  try{
    const response=await fetch('/api/mouse/state',{cache:'no-store'});
    const data=await response.json();
    $('mouseState').textContent=data.enabled?'AIR MOUSE ON · A=ЛКМ · B=ПКМ':'IMU READY / OFF';
  }catch(_){$('mouseState').textContent='IMU OFFLINE';}
}
let otaAvailable=false;
let otaTargetChecked='';
async function checkOta(){
  const target=$('otaTarget').value;
  const manifest=target==='custom'?$('customOtaManifest').value.trim():'';
  if(target==='custom'&&!manifest.startsWith('https://')){$('otaStatus').textContent='Введи HTTPS-ссылку на внешний OTA-манифест.';return;}
  $('otaStatus').textContent='Проверяю OTA-манифест через HTTPS…';
  $('otaInstall').disabled=true;otaAvailable=false;
  try{
    const params=new URLSearchParams({target,manifest});
    const response=await fetch('/api/update/check?'+params.toString(),{cache:'no-store'});
    const data=await response.json();
    if(!response.ok||!data.ok)throw new Error(data.error||'Ошибка проверки');
    otaTargetChecked=target;otaAvailable=!!data.updateAvailable;
    $('otaStatus').textContent=data.name+' · версия '+data.version+' · установлена '+data.current+(otaAvailable?' · есть обновление':' · уже актуально');
    $('otaInstall').disabled=!otaAvailable;
  }catch(error){$('otaStatus').textContent='Проверка не удалась: '+error.message;}
}
async function installOta(){
  if(!otaAvailable||otaTargetChecked!==$('otaTarget').value)return;
  if(!confirm('Установить '+$('otaTarget').selectedOptions[0].textContent+'? Стик перезапустится.'))return;
  $('otaInstall').disabled=true;
  $('otaStatus').textContent='Загружаю и проверяю BIN. Не отключай питание…';
  try{
    const manifest=otaTargetChecked==='custom'?$('customOtaManifest').value.trim():'';
    const body=new URLSearchParams({target:otaTargetChecked,manifest});
    const response=await localPost('/api/update/install',body,'application/x-www-form-urlencoded;charset=UTF-8');
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'OTA не установлено.');
    $('otaStatus').textContent=data.restarting?'Обновление записано. Перезагрузка…':'Готово.';
  }catch(error){$('otaStatus').textContent='Обновление не установлено: '+error.message;$('otaInstall').disabled=false;}
}
$('mouseEnable').addEventListener('click',()=>setMouseMode(true));
$('mouseDisable').addEventListener('click',()=>setMouseMode(false));
$('otaCheck').addEventListener('click',checkOta);
$('otaInstall').addEventListener('click',installOta);

async function refreshStatus(){
  try{
    const response=await fetch('/api/status',{cache:'no-store'});
    const data=await response.json();
    $('status').textContent=data.connected?'PHONE CONNECTED':'LOCAL DEVICE';
    $('deviceState').textContent=data.ready?'DEVICE READY':'DEVICE ERROR';
    $('uplinkState').textContent=data.staConnected?'INTERNET LINK':'LOCAL ONLY';
    $('netInfo').textContent='Точка: '+data.ssid+' · Адрес: '+data.ip+' · Устройств: '+data.clients+' · Интернет стика: '+(data.staConnected?data.upstreamIp:'не подключён');
  }catch(_){
    $('status').textContent='DEVICE OFFLINE';
    $('deviceState').textContent='NO CONNECTION';
  }
}
async function runNetworkDiagnostics(){
  const button=$('netDiagBtn');
  button.disabled=true;
  button.textContent='ПРОВЕРЯЮ…';
  $('netDiag').textContent='Проверяю Wi-Fi, DNS, NTP и HTTPS…';
  try{
    const response=await fetch('/api/net/diagnostics',{cache:'no-store'});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok)throw new Error(data.error||('HTTP '+response.status));
    const wifi=data.wifi||{},dns=data.dns||{},clock=data.clock||{},https=data.https||{};
    const lines=[
      'Wi-Fi: '+(wifi.connected?'подключён к '+(wifi.ssid||'сети'):'не подключён'),
      'Сигнал: '+(wifi.connected?wifi.rssi+' dBm':'—'),
      'IP: '+(wifi.ip||'—'),
      'Шлюз: '+(wifi.gateway||'—'),
      'DNS: '+(wifi.dns1||'—')+(wifi.dns2?' / '+wifi.dns2:''),
      'DNS example.com: '+(dns.tested?(dns.exampleComOk?'OK · '+dns.exampleComIp:'ошибка'):'не проверялся'),
      'DNS api.groq.com: '+(dns.tested?(dns.groqApiOk?'OK · '+dns.groqApiIp:'ошибка разрешения'):'не проверялся'),
      'Часы NTP: '+(clock.synchronized?'синхронизированы':'не синхронизированы'),
      'HTTPS example.com: '+(https.tested?(https.ok?'OK · HTTP '+https.status:'ошибка · '+(https.error||('HTTP '+https.status))):'не проверялся')
    ];
    $('netDiag').textContent=lines.join('\\n');
  }catch(error){
    $('netDiag').textContent='Диагностика не удалась: '+error.message;
  }finally{
    button.disabled=false;
    button.textContent='ПРОВЕРИТЬ DNS И HTTPS';
  }
}
$('netDiagBtn').addEventListener('click',runNetworkDiagnostics);

async function checkCloud(){
  const now=Date.now();
  if(now-lastCloudCheck<15000)return;
  lastCloudCheck=now;
  try{
    const response=await fetch('/api/groq/status',{cache:'no-store'});
    const data=await response.json();
    if(!data.configured){
      $('cloudState').textContent='GROQ KEY REQUIRED';
      $('cloudState').style.color='var(--muted)';
      $('groqState').textContent='NOT CONFIGURED ON STICK';
      return;
    }
    $('cloudState').textContent='GROQ KEY ON DEVICE';
    $('cloudState').style.color='var(--accent)';
    $('groqState').textContent='SAVED IN M5STICKS3';
  }catch(error){
    $('cloudState').textContent='DEVICE OFFLINE';
    $('cloudState').style.color='#ff7777';
  }
}
refreshStatus();
loadWifiProfiles();
refreshMouseState();
void checkCloud();
setInterval(()=>{void refreshStatus();void loadWifiProfiles();void refreshMouseState();void checkCloud();},5000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden){void refreshStatus();void checkCloud();}});
})();
</script>
</body>
</html>
)SPISALHTML";
