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
#answer{white-space:pre-wrap;overflow-wrap:anywhere;min-height:60px;background:#080808;border:1px solid var(--line);padding:12px;color:#fff}
#toast{min-height:22px;color:var(--accent);font-size:12px;margin-top:8px}
#preview{max-width:100%;max-height:210px;display:none;margin-top:10px;border:1px solid var(--line)}
.statusline{color:#aaa;font-size:12px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
details summary{cursor:pointer;color:#bbb;font-size:12px;font-weight:700}
footer{padding:10px 2px;color:#666;font-size:10px;line-height:1.55}
.pill{display:inline-block;border:1px solid #3b3b3b;padding:3px 7px;font-size:10px;color:#bbb}
.qr-row{display:flex;align-items:center;gap:14px;margin-top:12px}
#deviceWifiQr{width:184px;height:184px;flex:0 0 184px;padding:8px;background:#fff;border:1px solid #444}
#deviceWifiQr img,#deviceWifiQr canvas{display:block;width:100%;height:100%;image-rendering:pixelated}
.qr-copy{min-width:0;color:var(--muted);font-size:11px}
.qr-copy b{display:block;color:var(--text);font-size:13px;margin-bottom:5px}
.qr-copy code{color:var(--text);overflow-wrap:anywhere}
@media(max-width:420px){.qr-row{align-items:flex-start;gap:10px}#deviceWifiQr{width:136px;height:136px;flex-basis:136px}}
@media(min-width:650px){main{padding-top:24px}.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}}
</style>
</head>
<body>
<main>
<header>
  <div><div class="brand">SPISAL OS</div><div class="sub">M5STICKS3 · PRIVATE AI TERMINAL</div></div>
  <div class="status" id="status">CONNECTING…</div>
</header>

<section class="card">
  <div class="statusline"><span>ЛОКАЛЬНАЯ ПАНЕЛЬ</span><span class="pill" id="deviceState">DEVICE READY</span></div>
  <h2 style="margin-top:12px">ЗАДАЙ ВОПРОС SPISAL AI</h2>
  <textarea id="question" placeholder="Напиши вопрос. Можно приложить фотографию или записать голос на M5StickS3…"></textarea>
  <label for="photo">Фотография с телефона</label>
  <input id="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment">
  <img id="preview" alt="Предпросмотр фото">
  <div class="row">
    <button id="ask">ОТПРАВИТЬ В AI</button>
    <button class="secondary" id="clear">ОЧИСТИТЬ</button>
  </div>
  <div id="answer">Здесь появится краткий ответ.</div><div id="toast"></div>
</section>

<section class="card">
  <h2>ГОЛОСОВОЙ РЕЖИМ</h2>
  <div class="statusline"><span>МИКРОФОН M5STICKS3</span><span class="pill" id="micState">MIC OFF</span></div>
  <div class="row">
    <button class="secondary" id="micToggle">ВКЛЮЧИТЬ МИКРОФОН НА ESP</button>
    <button class="secondary" id="micProcess">ОТПРАВИТЬ ПОСЛЕДНЮЮ ЗАПИСЬ</button>
  </div>
  <p class="hint">Микрофон выключен после запуска. Включай его кнопкой здесь или удержанием A на стике 1,2 секунды. Запись длится максимум 5 секунд; повторное удержание A останавливает её раньше. Распознавание выполняется онлайн.</p>
  <label><input id="speak" type="checkbox" checked style="width:auto;margin-right:6px">Озвучивать ответ на телефоне</label>
  <p class="hint">Звук идёт только из телефона. Динамик M5StickS3 прошивка не запускает.</p>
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
    <button class="danger" id="clearWifi">ОТКЛЮЧИТЬ</button>
  </div>
  <p class="hint">Включи на телефоне хот-спот 2,4 ГГц, затем введи сюда его имя и пароль. M5Stick подключится к нему и передаст интернет устройствам в сети SPISAL-OS. Пароль хранится в памяти стика; кнопка «Отключить» удаляет его. Если телефон не умеет одновременно раздавать Wi-Fi и быть подключённым к SPISAL-OS, открой эту панель со второго устройства.</p>
</section>

<section class="card">
  <h2>СВЯЗЬ С УСТРОЙСТВОМ</h2>
  <div class="qr-row">
    <div id="deviceWifiQr" aria-label="QR-код подключения к Wi-Fi SPISAL-OS"></div>
    <div class="qr-copy"><b>Подключение к SPISAL-OS</b>Отсканируй QR камерой телефона и подтверди подключение.<br><br>Сеть: <code>SPISAL-OS</code><br>Пароль: <code>s3study88</code><br>Панель: <code>http://192.168.4.1</code></div>
  </div>
  <div id="netInfo" class="hint">Проверяю состояние точки доступа…</div>
  <p class="hint">QR генерируется прямо на устройстве. После подключения открой панель автоматически или перейди на адрес 192.168.4.1.</p>
</section>
</div>

<section class="card">
  <details>
    <summary>НАСТРОЙКА AIL API KEY</summary>
    <label for="key">Личный API-ключ CHEATLAB AIL</label>
    <input id="key" type="password" autocomplete="off" placeholder="ail_…">
    <div class="row"><button class="secondary" id="saveKey">СОХРАНИТЬ КЛЮЧ НА ТЕЛЕФОНЕ</button></div>
    <p class="hint">Нужен один личный ключ из раздела AIL AI → API Keys в CHEATLAB. Он хранится только в браузере телефона и не записывается в прошивку. Endpoint и модель уже настроены через CHEATLAB Workers AI.</p>
  </details>
</section>

<footer>
  SPISAL OS 1.10 · AI использует интернет и ваш личный AIL API key. Фото и голос отправляются в CHEATLAB Workers AI только после действия пользователя. Секрет: удерживай A+B 8 секунд, отпусти и нажми A для подтверждения; B отменяет. Пасхалка полностью без звука.
</footer>
</main>

<script src="/qrcode.js?v=1"></script>
<script>
(function(){
'use strict';
const WORKER='https://cheatlab.tatarhost.workers.dev';
const $=id=>document.getElementById(id);
let apiKey='';
let imageData=null;
let history=[];
let micClipProcessing=false;
let lastMicReady=false;
try{apiKey=localStorage.getItem('spisal.ail.api-key')||'';}catch(_){}
$('key').value=apiKey;
try{
  if(window.QRCode && $('deviceWifiQr')){
    new QRCode($('deviceWifiQr'),{
      text:'WIFI:T:WPA;S:SPISAL-OS;P:s3study88;;',
      width:168,height:168,
      colorDark:'#000000',colorLight:'#ffffff',
      correctLevel:QRCode.CorrectLevel.M
    });
  }
}catch(_){$('deviceWifiQr').textContent='QR не удалось создать';}

function toast(message){$('toast').textContent=message;}
function escText(value){return String(value||'').trim();}
function apiHeaders(extra){
  const headers=Object.assign({},extra||{});
  if(apiKey)headers['x-ail-api-key']=apiKey;
  return headers;
}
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
function say(text){
  if(!$('speak').checked||!('speechSynthesis' in window))return;
  try{
    speechSynthesis.cancel();
    const utterance=new SpeechSynthesisUtterance(text);
    utterance.lang='ru-RU';
    utterance.rate=1;
    speechSynthesis.speak(utterance);
  }catch(_){}
}
function showAnswer(text){
  $('answer') && ($('answer').textContent=text);
  $('question').value='';
  say(text);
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
async function askAI(message,photo){
  if(!apiKey){toast('Сначала добавь личный AIL API key в настройках ниже.');document.querySelector('details').open=true;return;}
  const button=$('ask');button.disabled=true;
  toast(photo?'Анализирую фотографию…':'Отправляю вопрос в AIL…');
  try{
    const response=await fetch(WORKER+'/api/ail/chat',{
      method:'POST',
      headers:apiHeaders({'Content-Type':'application/json'}),
      body:JSON.stringify({message:message||'',image:photo||'',history:history.slice(-8)})
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||('AI HTTP '+response.status));
    const answer=escText(data.answer);
    if(!answer)throw new Error('AI вернул пустой ответ.');
    history.push({role:'user',content:message||'Проанализируй фотографию'});
    history.push({role:'assistant',content:answer});
    $('answer').textContent=answer;
    try{await sendToStick(answer);}catch(error){toast('Ответ готов, но экран ESP недоступен: '+error.message);say(answer);return;}
    toast('Ответ готов и показан на M5StickS3.');
    say(answer);
  }catch(error){toast('Ошибка AI: '+error.message);}
  finally{button.disabled=false;}
}
$('ask').addEventListener('click',()=>askAI($('question').value.trim(),imageData));
$('clear').addEventListener('click',async()=>{
  $('question').value='';$('answer').textContent='Здесь появится краткий ответ.';
  imageData=null;$('photo').value='';$('preview').style.display='none';
  try{await localPost('/api/clear','','');}catch(_){}
  toast('Поле очищено.');
});
$('saveKey').addEventListener('click',()=>{
  apiKey=$('key').value.trim();
  try{localStorage.setItem('spisal.ail.api-key',apiKey);}catch(_){}
  toast(apiKey?'AIL API key сохранён на телефоне.':'Ключ удалён.');
});
$('micToggle').addEventListener('click',async()=>{
  try{
    await localPost('/api/mic/toggle','','');
    toast('Команда микрофону отправлена.');
    await refreshStatus();
  }catch(error){toast(error.message);}
});
$('micProcess').addEventListener('click',()=>{void processMicClip();});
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
    toast('Подключаюсь к твоей раздаче. Следи за статусом INTERNET LINK; сеть SPISAL-OS останется включённой.');
  }catch(error){toast(error.message);}
  finally{button.disabled=false;}
});
$('clearWifi').addEventListener('click',async()=>{
  try{await localPost('/api/wifi/clear','','');toast('Сохранённая сеть удалена.');}
  catch(error){toast(error.message);}
});
async function processMicClip(){
  if(micClipProcessing)return;
  if(!apiKey){toast('Чтобы отправить голос в AI, сначала добавь AIL API key.');document.querySelector('details').open=true;return;}
  micClipProcessing=true;
  $('micProcess').disabled=true;
  try{
    const clipResponse=await fetch('/api/mic/clip',{cache:'no-store'});
    if(!clipResponse.ok)throw new Error('Запись пока не готова.');
    const clip=await clipResponse.blob();
    toast('Распознаю голос…');
    const transcriptResponse=await fetch(WORKER+'/api/ail/transcribe',{
      method:'POST',
      headers:apiHeaders({'Content-Type':'audio/wav'}),
      body:clip
    });
    const transcriptData=await transcriptResponse.json().catch(()=>({}));
    if(!transcriptResponse.ok)throw new Error(transcriptData.error||('STT HTTP '+transcriptResponse.status));
    const transcript=escText(transcriptData.text);
    if(!transcript)throw new Error('Речь не распознана.');
    $('question').value=transcript;
    toast('Распознано: '+transcript);
    await askAI(transcript,null);
  }catch(error){toast(error.message);}
  finally{micClipProcessing=false;$('micProcess').disabled=false;lastMicReady=false;await refreshStatus();}
}
async function refreshStatus(){
  try{
    const response=await fetch('/api/status',{cache:'no-store'});
    const data=await response.json();
    $('status').textContent=data.connected?'PHONE CONNECTED':'LOCAL DEVICE';
    $('deviceState').textContent=data.ready?'DEVICE READY':'DEVICE ERROR';
    $('micState').textContent=data.micActive?'MIC ON':data.micReady?'VOICE READY':'MIC OFF';
    $('micToggle').textContent=data.micActive?'ВЫКЛЮЧИТЬ МИКРОФОН НА ESP':'ВКЛЮЧИТЬ МИКРОФОН НА ESP';
    $('uplinkState').textContent=data.staConnected?'INTERNET LINK':'LOCAL ONLY';
    $('netInfo').textContent='Точка: '+data.ssid+' · Адрес: '+data.ip+' · Устройств: '+data.clients+' · Интернет: '+(data.staConnected?data.upstreamIp:'не подключён');
    if(data.micReady&&!lastMicReady&&!micClipProcessing)void processMicClip();
    lastMicReady=!!data.micReady;
  }catch(_){
    $('status').textContent='DEVICE OFFLINE';
    $('deviceState').textContent='NO CONNECTION';
  }
}
refreshStatus();
setInterval(refreshStatus,900);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshStatus();});
})();
</script>
</body>
</html>
)SPISALHTML";
