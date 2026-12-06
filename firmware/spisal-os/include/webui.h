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
  <div><div class="brand">SPISAL OS</div><div class="sub">M5STICKS3 · GROQ AI TERMINAL</div></div>
  <div class="status" id="status">CONNECTING…</div>
</header>

<section class="card">
  <h2>ПОДКЛЮЧЕНИЕ GROQ API</h2>
  <p class="hint">Вставь Groq API-ключ. Он хранится только в браузере этого телефона и передаётся Worker по HTTPS. Worker не записывает ключ в базу или логи.</p>
  <label for="groqKey">Groq API-ключ</label>
  <input id="groqKey" type="password" maxlength="512" autocomplete="off" spellcheck="false" placeholder="gsk_…">
  <details id="groqOptions" open>
    <summary>НАСТРОЙКИ ПОДКЛЮЧЕНИЯ И МОДЕЛЕЙ</summary>
    <label for="groqBaseUrl">API Base URL</label>
    <input id="groqBaseUrl" type="url" autocomplete="off" spellcheck="false" value="https://api.groq.com/openai/v1">
    <p class="hint">Используется официальный HTTPS endpoint Groq. Адрес должен быть https://api.groq.com/openai/v1.</p>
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
  <textarea id="question" placeholder="Напиши вопрос или приложи фотографию. Голос записывай на телефоне…"></textarea>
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
  <h2>МИКРОФОН ТЕЛЕФОНА</h2>
  <div class="statusline"><span>ТЕЛЕФОН = МИКРОФОН И КАМЕРА</span><span class="pill" id="phoneMicState">MIC READY</span></div>
  <div class="row">
    <button class="secondary" id="phoneMic">ЗАПИСАТЬ ГОЛОС (5 СЕК.)</button>
    <button class="secondary" id="phoneAudioPick">ВЫБРАТЬ АУДИО</button>
  </div>
  <input id="phoneAudio" type="file" accept="audio/*,.wav,.mp3,.m4a,.webm,.ogg,.mp4" capture="user" style="display:none">
  <p class="hint">Голос записывается на телефоне. Распознавание и ответ отправляются на M5StickS3. Сам стик остаётся экраном: ответ показывается только на его дисплее, без озвучивания и дублирования текста на телефоне.</p>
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
  SPISAL OS 1.20 · Телефон используется для ввода текста, фото и голоса. Ответ показывается только на экране M5StickS3. Секрет: удерживай A+B 8 секунд, отпусти и нажми A для подтверждения; B отменяет. Пасхалка полностью без звука.
</footer>
</main>

<script>
(function(){
'use strict';
const WORKER='https://cheatlab.tatarhost.workers.dev';
const $=id=>document.getElementById(id);
let imageData=null;
let history=[];
let phoneMicRecorder=null;
let phoneMicStream=null;
let phoneMicChunks=[];
let phoneMicTimer=null;
let audioProcessing=false;
let lastCloudCheck=0;
const DEFAULT_GROQ_CONFIG={
  baseUrl:'https://api.groq.com/openai/v1',
  chatModel:'qwen/qwen3.8-27b',
  visionModel:'qwen/qwen3.8-27b',
  transcriptionModel:'whisper-large-v3-turbo',
  reasoningEffort:'',
  temperature:0.6,
  maxCompletionTokens:1200
};
let groqApiKey='';
let groqConfig={...DEFAULT_GROQ_CONFIG};
try{groqApiKey=localStorage.getItem('spisal_groq_api_key')||'';}catch(_){}
try{
  const saved=JSON.parse(localStorage.getItem('spisal_groq_config')||'{}');
  if(saved&&typeof saved==='object'&&!Array.isArray(saved))groqConfig={...DEFAULT_GROQ_CONFIG,...saved};
}catch(_){}
function toast(message){$('toast').textContent=message;}
function groqKey(){return groqApiKey;}
function readGroqConfig(){
  return {
    baseUrl:$('groqBaseUrl').value.trim()||DEFAULT_GROQ_CONFIG.baseUrl,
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
async function verifyGroqKey(key,config){
  const query=new URLSearchParams({baseUrl:config.baseUrl});
  const response=await fetch(WORKER+'/api/spisal/status?'+query.toString(),{
    method:'GET',headers:{'x-groq-api-key':key},cache:'no-store'
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw new Error(data.error||('Проверка Groq завершилась с HTTP '+response.status));
  updateGroqModels(data.models);
  return data;
}
applyGroqConfig(groqConfig);
$('groqKey').value=groqApiKey;
$('saveGroq').addEventListener('click',async()=>{
  const key=$('groqKey').value.trim();
  const config=readGroqConfig();
  if(key.length<20){toast('Вставь действующий Groq API-ключ.');return;}
  const button=$('saveGroq');button.disabled=true;
  $('groqState').textContent='CHECKING…';
  try{
    const data=await verifyGroqKey(key,config);
    groqApiKey=key;
    persistGroqConfig(config);
    let persisted=true;
    try{localStorage.setItem('spisal_groq_api_key',key);}catch(_){persisted=false;}
    $('groqState').textContent='CONNECTED · '+data.models.length+' MODELS';
    $('cloudState').textContent='GROQ ONLINE';
    $('cloudState').style.color='var(--accent)';
    const chosen=[config.chatModel,config.visionModel,config.transcriptionModel];
    const missing=chosen.filter(model=>!data.models.includes(model));
    const note=missing.length?' Не найдена модель: '+missing.join(', ')+'. Выбери доступную из подсказок.':' Все выбранные модели есть в списке.';
    toast((persisted?'Настройки и ключ сохранены в этом браузере.':'Настройки применены до закрытия страницы.')+note);
    lastCloudCheck=0;
  }catch(error){
    $('groqState').textContent=/Groq API 401:|Groq API 403:/i.test(error.message)?'KEY REJECTED':'CONNECTION ERROR';
    $('cloudState').textContent='GROQ ERROR';
    $('cloudState').style.color='#ff7777';
    toast(error.message);
  }finally{button.disabled=false;}
});
$('clearGroq').addEventListener('click',()=>{
  groqApiKey='';
  $('groqKey').value='';
  try{localStorage.removeItem('spisal_groq_api_key');}catch(_){}
  $('groqState').textContent='KEY REMOVED';
  $('cloudState').textContent='GROQ KEY REQUIRED';
  $('cloudState').style.color='var(--muted)';
  toast('Ключ удалён из браузера этого телефона. Настройки моделей сохранены.');
});
function escText(value){return String(value||'').trim();}
async function localPost(path,body,contentType){
  const response=await fetch(path,{method:'POST',headers:contentType?{'Content-Type':contentType}:{},body:body});
  if(!response.ok)throw new Error('ESP HTTP '+response.status);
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
  if(!groqKey()){toast('Сначала добавь и проверь Groq API-ключ в настройках выше.');return;}
  const button=$('ask');button.disabled=true;
  const activeConfig=readGroqConfig();
  toast(photo?'Модель '+activeConfig.visionModel+' анализирует фотографию…':'Отправляю запрос в '+activeConfig.chatModel+'…');
  try{
    let response;
    try{
      response=await fetch(WORKER+'/api/spisal/chat',{
        method:'POST',
        headers:{'Content-Type':'application/json','x-groq-api-key':groqKey()},
        cache:'no-store',
        body:JSON.stringify({message:message||'',image:photo||'',history:history.slice(-8),config:activeConfig})
      });
    }catch(error){throw new Error(networkErrorText(error));}
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||('AI HTTP '+response.status));
    const answer=escText(data.answer);
    if(!answer)throw new Error('ИИ вернул пустой ответ.');
    try{
      await sendToStick(answer);
    }catch(error){
      throw new Error('ИИ ответил, но стик не принял ответ. Открой панель через http://192.168.4.1 и проверь Wi-Fi.');
    }
    history.push({role:'user',content:message||'Проанализируй фотографию'});
    history.push({role:'assistant',content:answer});
    $('question').value='';
    imageData=null;
    $('photo').value='';
    $('preview').style.display='none';
    toast('ГОТОВО. Ответ отправлен на дисплей M5StickS3.');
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
$('phoneAudioPick').addEventListener('click',()=>$('phoneAudio').click());
async function toWav16k(blob){
  const AudioCtx=window.AudioContext||window.webkitAudioContext;
  if(!AudioCtx)throw new Error('Этот браузер не умеет обработать аудио. Выбери WAV-файл.');
  const context=new AudioCtx();
  try{
    const input=await blob.arrayBuffer();
    const decoded=await context.decodeAudioData(input.slice(0));
    const rate=16000;
    const count=Math.max(1,Math.min(80000,Math.floor(decoded.duration*rate)));
    const bytes=new ArrayBuffer(44+count*2);
    const view=new DataView(bytes);
    const put=(offset,text)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i));};
    put(0,'RIFF');view.setUint32(4,36+count*2,true);put(8,'WAVE');put(12,'fmt ');
    view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
    view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);view.setUint16(32,2,true);
    view.setUint16(34,16,true);put(36,'data');view.setUint32(40,count*2,true);
    const channels=Array.from({length:decoded.numberOfChannels},(_,i)=>decoded.getChannelData(i));
    const step=decoded.sampleRate/rate;
    for(let i=0;i<count;i++){
      const pos=i*step;const idx=Math.floor(pos);const frac=pos-idx;
      let sample=0;
      for(const channel of channels){
        const a=channel[Math.min(idx,channel.length-1)]||0;
        const b=channel[Math.min(idx+1,channel.length-1)]||a;
        sample+=(a+(b-a)*frac)/channels.length;
      }
      sample=Math.max(-1,Math.min(1,sample));
      view.setInt16(44+i*2,sample<0?sample*32768:sample*32767,true);
    }
    return new Blob([bytes],{type:'audio/wav'});
  }finally{await context.close().catch(()=>{});}
}
async function transcribePhoneAudio(blob){
  if(!groqKey()){toast('Сначала добавь и проверь Groq API-ключ в настройках выше.');return;}
  if(audioProcessing)return;
  audioProcessing=true;
  $('phoneMic').disabled=true;
  $('phoneAudioPick').disabled=true;
  try{
    toast('Обрабатываю запись с телефона…');
    const wav=await toWav16k(blob);
    if(wav.size>220000)throw new Error('Запись длиннее 5 секунд. Сделай короткую запись.');
    toast('Распознаю голос…');
    let response;
    try{
      const audioConfig=readGroqConfig();
      const audioQuery=new URLSearchParams({baseUrl:audioConfig.baseUrl,model:audioConfig.transcriptionModel});
      response=await fetch(WORKER+'/api/spisal/transcribe?'+audioQuery.toString(),{
        method:'POST',headers:{'Content-Type':'audio/wav','x-groq-api-key':groqKey()},cache:'no-store',body:wav
      });
    }catch(error){throw new Error(networkErrorText(error));}
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||('STT HTTP '+response.status));
    const transcript=escText(data.text);
    if(!transcript)throw new Error('Речь не распознана.');
    $('question').value=transcript;
    toast('Распознано. Отправляю вопрос на M5StickS3…');
    await askAI(transcript,null);
  }catch(error){toast(error.message);}
  finally{
    audioProcessing=false;
    $('phoneMic').disabled=false;
    $('phoneAudioPick').disabled=false;
    $('phoneMic').textContent='ЗАПИСАТЬ ГОЛОС (5 СЕК.)';
    $('phoneMicState').textContent='MIC READY';
  }
}
$('phoneAudio').addEventListener('change',async()=>{
  const file=$('phoneAudio').files&&$('phoneAudio').files[0];
  if(!file)return;
  await transcribePhoneAudio(file);
  $('phoneAudio').value='';
});
$('phoneMic').addEventListener('click',async()=>{
  if(phoneMicRecorder&&phoneMicRecorder.state==='recording'){
    phoneMicRecorder.stop();
    return;
  }
  if(!window.isSecureContext||!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia||typeof MediaRecorder==='undefined'){
    toast('HTTP-панель не даёт браузеру прямой доступ к микрофону. Открою запись аудио средствами телефона.');
    $('phoneAudio').click();
    return;
  }
  try{
    phoneMicStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    phoneMicChunks=[];
    const preferred=['audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'].find(type=>MediaRecorder.isTypeSupported(type));
    phoneMicRecorder=new MediaRecorder(phoneMicStream,preferred?{mimeType:preferred}:{});
    phoneMicRecorder.ondataavailable=event=>{if(event.data&&event.data.size)phoneMicChunks.push(event.data);};
    phoneMicRecorder.onerror=()=>{toast('Ошибка записи микрофона телефона.');};
    phoneMicRecorder.onstop=()=>{
      if(phoneMicTimer){clearTimeout(phoneMicTimer);phoneMicTimer=null;}
      const mime=phoneMicRecorder&&phoneMicRecorder.mimeType||'audio/webm';
      const clip=new Blob(phoneMicChunks,{type:mime});
      if(phoneMicStream)phoneMicStream.getTracks().forEach(track=>track.stop());
      phoneMicStream=null;phoneMicRecorder=null;
      $('phoneMic').textContent='ЗАПИСАТЬ ГОЛОС (5 СЕК.)';
      $('phoneMicState').textContent='PROCESSING';
      void transcribePhoneAudio(clip);
    };
    phoneMicRecorder.start();
    $('phoneMic').textContent='ЗАПИСЬ…';
    $('phoneMicState').textContent='MIC ON';
    toast('Говори. Запись автоматически закончится через 5 секунд.');
    phoneMicTimer=setTimeout(()=>{
      if(phoneMicRecorder&&phoneMicRecorder.state==='recording')phoneMicRecorder.stop();
    },5000);
  }catch(error){
    if(phoneMicStream)phoneMicStream.getTracks().forEach(track=>track.stop());
    phoneMicStream=null;phoneMicRecorder=null;
    toast('Не удалось открыть микрофон: '+error.message+'. Попробуй выбрать аудиозапись.');
    $('phoneAudio').click();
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
async function checkCloud(){
  const now=Date.now();
  if(now-lastCloudCheck<60000)return;
  lastCloudCheck=now;
  const key=groqKey();
  if(!key){
    $('cloudState').textContent='GROQ KEY REQUIRED';
    $('cloudState').style.color='var(--muted)';
    $('groqState').textContent='NOT CONNECTED';
    return;
  }
  try{
    const data=await verifyGroqKey(key,readGroqConfig());
    $('cloudState').textContent='GROQ ONLINE';
    $('cloudState').style.color='var(--accent)';
    $('groqState').textContent='CONNECTED · '+data.models.length;
  }catch(error){
    $('cloudState').textContent='GROQ ERROR';
    $('cloudState').style.color='#ff7777';
    $('groqState').textContent=String(error.message||'CHECK FAILED').slice(0,42);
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
