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
:root{color-scheme:dark;--bg:#090909;--panel:#141414;--line:#303030;--text:#f4f4f4;--muted:#929292}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
main{width:min(760px,100%);margin:auto;padding:20px 16px 42px}
header{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);padding:10px 0 18px;margin-bottom:18px}
.brand{font-size:21px;font-weight:800;letter-spacing:.08em}.sub{color:var(--muted);font-size:12px}
.status{border:1px solid var(--line);padding:6px 9px;font-size:12px;color:#b9e8c1}
h2{font-size:14px;letter-spacing:.1em;margin:0 0 12px;color:#ddd}
.card{background:var(--panel);border:1px solid var(--line);padding:16px;margin:12px 0}
label{display:block;color:#bbb;font-size:13px;margin:12px 0 6px}
textarea,input,select{width:100%;border:1px solid #444;background:#090909;color:#fff;padding:12px;font:inherit;border-radius:0;outline:none}
textarea{min-height:110px;resize:vertical}
input[type=file]{padding:9px;font-size:13px}
button{border:1px solid #eee;background:#eee;color:#080808;padding:12px 15px;font-weight:750;font-size:13px;letter-spacing:.04em;border-radius:0;cursor:pointer}
button.secondary{background:#171717;color:#eee;border-color:#444}
button:disabled{opacity:.5}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.row button{flex:1}
small,.hint{color:var(--muted);font-size:12px}
#preview{max-width:100%;max-height:210px;display:none;margin-top:10px;border:1px solid var(--line)}
#result{white-space:pre-wrap;overflow-wrap:anywhere;min-height:58px;background:#080808;border:1px solid var(--line);padding:12px;color:#fff}
#toast{min-height:22px;color:#cfcfcf;font-size:12px;margin-top:9px}
details summary{cursor:pointer;color:#bbb;font-size:13px}
footer{padding-top:16px;color:#666;font-size:11px}
@media(min-width:650px){main{padding-top:30px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}}
</style>
</head>
<body>
<main>
<header><div><div class="brand">SPISAL OS</div><div class="sub">M5StickS3 · PHONE LINK</div></div><div class="status" id="status">DEVICE CHECK…</div></header>
<section class="card">
<h2>КРАТКИЙ УЧЕБНЫЙ ПОМОЩНИК</h2>
<label for="question">Вопрос или условие задачи</label>
<textarea id="question" placeholder="Напиши вопрос или вставь условие задачи…"></textarea>
<label for="photo">Фото задания</label>
<input id="photo" type="file" accept="image/*" capture="environment">
<img id="preview" alt="Предпросмотр фото">
<div class="row"><button id="ask">ОБРАБОТАТЬ С ПОМОЩЬЮ ИИ</button><button class="secondary" id="mic">🎙 ДИКТОВКА</button></div>
<p class="hint">Голосовая диктовка использует распознавание речи браузера. Фото и текст отправляются выбранному AI-провайдеру только после нажатия кнопки.</p>
<div id="toast"></div>
</section>
<section class="card">
<h2>ОТВЕТ НА УСТРОЙСТВО</h2>
<div id="result">Здесь появится краткий ответ. Он автоматически передастся на экран M5StickS3.</div>
<div class="row"><button class="secondary" id="send">ПОКАЗАТЬ НА M5STICK</button><button class="secondary" id="clear">ОЧИСТИТЬ</button></div>
</section>
<section class="card">
<details open>
<summary>Настройка онлайн-нейросети</summary>
<label for="endpoint">OpenAI-compatible endpoint</label>
<input id="endpoint" type="url" placeholder="https://your-provider.example/v1">
<label for="model">Модель</label>
<input id="model" type="text" placeholder="model-name">
<label for="key">API-токен (если провайдер его требует)</label>
<input id="key" type="password" autocomplete="off" placeholder="Необязательно, зависит от провайдера">
<p class="hint">Устройство не хранит токен: запрос к AI выполняется в браузере телефона. Endpoint должен разрешать CORS и поддерживать chat/completions с изображениями. Наличие бесплатной модели не означает доступ без авторизации.</p>
</details>
</section>
<footer>Spisal OS · работает через Wi-Fi точку M5StickS3. Не используй ответы вместо понимания материала; проверь решение и разберись в объяснении.</footer>
</main>
<script>
const $=id=>document.getElementById(id);
let photoData=null;
const toast=t=>{$('toast').textContent=t};
async function refreshStatus(){
 try{const r=await fetch('/api/status',{cache:'no-store'});const d=await r.json();$('status').textContent=d.connected?'M5STICK ONLINE':'DEVICE READY';}
 catch(e){$('status').textContent='DEVICE OFFLINE';}
}
$('photo').addEventListener('change',()=>{
 const f=$('photo').files[0];photoData=null;
 if(!f){$('preview').style.display='none';return;}
 const reader=new FileReader();reader.onload=()=>{photoData=reader.result;$('preview').src=photoData;$('preview').style.display='block';};reader.readAsDataURL(f);
});
async function sendToStick(text){
 if(!text.trim()){toast('Сначала получи или введи текст ответа.');return false;}
 const r=await fetch('/api/text',{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:text});
 if(!r.ok)throw new Error('M5Stick ответил HTTP '+r.status);
 toast('Ответ отправлен на экран M5StickS3.');return true;
}
$('send').onclick=async()=>{try{await sendToStick($('result').textContent);}catch(e){toast(e.message);}};
$('clear').onclick=async()=>{await fetch('/api/clear',{method:'POST'});$('result').textContent='Ожидаю новый вопрос…';toast('Экран очищен.');};
$('ask').onclick=async()=>{
 const question=$('question').value.trim();
 if(!question&&!photoData){toast('Добавь текст вопроса или фото.');return;}
 const endpoint=$('endpoint').value.trim().replace(/\/+$/,'');
 const model=$('model').value.trim();
 if(!endpoint||!model){toast('Чтобы отправить запрос онлайн, укажи endpoint и модель провайдера.');return;}
 const button=$('ask');button.disabled=true;toast('Отправляю запрос выбранной модели…');
 try{
  const content=[{type:'text',text:'Помоги разобраться с учебным заданием. Дай краткий ответ и короткое понятное объяснение. Вопрос: '+(question||'Распознай задание на изображении и объясни решение.')}];
  if(photoData)content.push({type:'image_url',image_url:{url:photoData}});
  const headers={'Content-Type':'application/json'};
  const key=$('key').value.trim();if(key)headers.Authorization='Bearer '+key;
  const response=await fetch(endpoint+'/chat/completions',{method:'POST',headers,body:JSON.stringify({model,temperature:0.2,max_tokens:450,messages:[{role:'user',content}]})});
  if(!response.ok)throw new Error('AI HTTP '+response.status+' — проверь endpoint, доступ и CORS.');
  const data=await response.json();
  let answer=data.choices?.[0]?.message?.content;
  if(Array.isArray(answer))answer=answer.map(x=>x.text||'').join('\\n');
  if(typeof answer!=='string'||!answer.trim())throw new Error('Провайдер вернул пустой ответ.');
  $('result').textContent=answer.trim();
  await sendToStick(answer.trim());
 }catch(e){toast('Ошибка: '+e.message);}
 finally{button.disabled=false;}
};
const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
if(Speech){
 const rec=new Speech();rec.lang='ru-RU';rec.interimResults=false;rec.maxAlternatives=1;
 $('mic').onclick=()=>{try{rec.start();toast('Слушаю…');}catch(e){toast('Микрофон уже запущен или недоступен.');}};
 rec.onresult=e=>{$('question').value+=($('question').value?' ':'')+e.results[0][0].transcript;toast('Текст распознан.');};
 rec.onerror=e=>toast('Ошибка микрофона: '+e.error);
 rec.onend=()=>{};
}else{$('mic').disabled=true;$('mic').title='Этот браузер не поддерживает Web Speech API.';}
refreshStatus();setInterval(refreshStatus,4000);
</script>
</body></html>
)SPISALHTML";
