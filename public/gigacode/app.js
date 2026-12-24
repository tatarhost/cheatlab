(() => {
'use strict';
const $ = id => document.getElementById(id);
const MAX_BYTES = 1024 * 1024 * 1024;
const FRAME_BYTES = 900;
const MAX_FRAMES = 500;
let selectedFile = null, frames = [], frameIndex = 0, currentPayload = '', scanStream = null, scanTimer = null;
const received = new Map();
let receiveMeta = null, lastScannedPayload = '', serverMaxBytes = 25 * 1024 * 1024;
const API = (document.querySelector('meta[name="cheatlab-api"]')?.content || '').replace(/\/+$/, '');
function clientId(){let id='';try{id=localStorage.getItem('cheatlab.client')||'';if(!/^[A-Za-z0-9_-]{16,64}$/.test(id)){const b=crypto.getRandomValues(new Uint8Array(24));id=btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');localStorage.setItem('cheatlab.client',id);}}catch{}return id||('gcd'+crypto.randomUUID().replace(/-/g,''));}
const CLIENT=clientId();
function sessionToken(){try{const x=JSON.parse(localStorage.getItem('cheatlab.session')||'null');return typeof x?.token==='string'?x.token:'';}catch{return '';}}
async function apiCall(path,{method='GET',body,headers={}}={}){if(!API)throw Error('Не настроен адрес CHEATLAB API.');const h={'x-cheatlab-client':CLIENT,...headers};const token=sessionToken();if(token)h['x-cheatlab-session']=token;if(body&&!(body instanceof Blob))h['content-type']='application/json';const res=await fetch(API+path,{method,headers:h,body:body===undefined?undefined:body instanceof Blob?body:JSON.stringify(body),cache:'no-store'});let data={};try{data=await res.json();}catch{}if(!res.ok){const e=Error(data.error||('HTTP '+res.status));e.status=res.status;e.data=data;throw e;}return data;}
async function loadServerLimit(){try{const cfg=await apiCall('/api/config');serverMaxBytes=Number(cfg.limits?.maxFileBytes)||serverMaxBytes;$('file-sub').textContent='Любой тип файла · лимит сервера '+fmt(serverMaxBytes);}catch{$('file-sub').textContent='Любой тип файла · сервер CHEATLAB';}}


const fmt = n => n < 1024 ? n+' B' : n < 1048576 ? (n/1024).toFixed(1)+' KB' : n < 1073741824 ? (n/1048576).toFixed(2)+' MB' : (n/1073741824).toFixed(2)+' GB';
const bytesToB64 = bytes => { let out=''; const step=0x8000; for(let i=0;i<bytes.length;i+=step) out+=String.fromCharCode(...bytes.subarray(i,i+step)); return btoa(out); };
const b64ToBytes = s => { const raw=atob(s); const out=new Uint8Array(raw.length); for(let i=0;i<raw.length;i++) out[i]=raw.charCodeAt(i); return out; };
async function hashBytes(bytes){if(!window.hashwasm)throw Error('Модуль SHA-256 не загрузился.');const h=await window.hashwasm.createSHA256();h.init();h.update(bytes);return h.digest('hex');}
async function hashFile(file,offset=0){if(!window.hashwasm)throw Error('Модуль SHA-256 не загрузился.');const h=await window.hashwasm.createSHA256();h.init();const step=4*1024*1024;for(let p=offset;p<file.size;p+=step){h.update(new Uint8Array(await file.slice(p,Math.min(file.size,p+step)).arrayBuffer()));$('progress').style.width=((p-offset)/Math.max(1,file.size-offset)*100)+'%';}return h.digest('hex');}
const safeName = name => (name || 'gigacode.bin').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,180) || 'gigacode.bin';
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function setNote(id,msg){$(id).textContent=msg;}
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.tab,.panel').forEach(x=>x.classList.remove('active'));b.classList.add('active');$('panel-'+b.dataset.tab).classList.add('active');}));
document.querySelectorAll('input[name="mode"]').forEach(r=>r.addEventListener('change',()=>{document.querySelectorAll('.mode').forEach(x=>x.classList.toggle('selected',x.querySelector('input').checked));}));
$('file').addEventListener('change',e=>chooseFile(e.target.files[0]));
const drop=$('drop');['dragenter','dragover'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.style.borderColor='var(--accent)';}));['dragleave','drop'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.style.borderColor='';}));drop.addEventListener('drop',e=>chooseFile(e.dataTransfer.files[0]));
function chooseFile(file){if(!file)return;if(file.size>MAX_BYTES){setNote('encode-note','Файл больше 1 ГБ.');return;}selectedFile=file;$('file-title').textContent=file.name;$('file-sub').textContent=fmt(file.size)+' · '+(file.type||'неизвестный тип')+' · лимит сервера '+fmt(serverMaxBytes);$('file-meta').hidden=false;$('file-meta').textContent='Выбран: '+file.name+' / '+fmt(file.size);}
async function buildContainer(file,hash){const manifest={format:'GCD',version:1,id:crypto.randomUUID(),name:safeName(file.name),mime:file.type||'application/octet-stream',size:file.size,sha256:hash,created:new Date().toISOString()};const json=new TextEncoder().encode(JSON.stringify(manifest));const head=new Uint8Array(8);head.set([71,67,68,49]);new DataView(head.buffer).setUint32(4,json.length,false);return {manifest,blob:new Blob([head,json,file],{type:'application/vnd.gigacode'})};}
function renderFrame(){if(!frames.length)return;const payload=frames[frameIndex];currentPayload=payload;$('qr').innerHTML='';if(!window.QRCode){setNote('encode-note','QR-библиотека не загрузилась. Проверь подключение к интернету и обнови страницу.');return;}try{new QRCode($('qr'),{text:payload,width:256,height:256,colorDark:'#000000',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M});}catch(e){setNote('encode-note','Этот кадр слишком большой для QR. Попробуй меньший файл.');return;}$('counter').textContent=(frameIndex+1)+' / '+frames.length;$('frame-controls').hidden=frames.length===1;$('progress').style.width=((frameIndex+1)/frames.length*100)+'%';}
$('encode').addEventListener('click',async()=>{try{const text=$('text-data').value;let file=selectedFile;if(!file&&text)file=new File([new TextEncoder().encode(text)],'message.txt',{type:'text/plain'});if(!file){setNote('encode-note','Сначала выбери файл или введи текст.');return;}if(file.size>MAX_BYTES)throw Error('Размер больше 1 ГБ.');$('encode').disabled=true;$('encode').textContent='Обработка…';$('output').hidden=true;setNote('encode-note','Считаю SHA-256 потоково, без загрузки всего файла в память…');const hash=await hashFile(file);const packed=await buildContainer(file,hash);window.gcdBlob=packed.blob;window.gcdName=safeName(file.name)+'.gcd';$('download-gcd').disabled=false;
const mode=document.querySelector('input[name="mode"]:checked').value;const m=packed.manifest;const total=Math.max(1,Math.ceil(file.size/FRAME_BYTES));
if(mode==='single'){if(file.size<=1200){frames=['GCD1S|'+bytesToB64(new Uint8Array(await file.arrayBuffer()))];setNote('encode-note','Один QR содержит все данные.');}else{frames=['GCD1R|'+btoa(unescape(encodeURIComponent(JSON.stringify({format:'GCD',version:1,id:m.id,name:m.name,size:m.size,sha256:hash,container:'GCD1 .gcd'}))))];setNote('encode-note','Один QR содержит паспорт данных, не сам большой файл. Скачай контейнер .gcd для передачи содержимого.');}}
else if(total>MAX_FRAMES){frames=['GCD1R|'+btoa(unescape(encodeURIComponent(JSON.stringify({format:'GCD',version:1,id:m.id,name:m.name,size:m.size,sha256:hash,container:'GCD1 .gcd',frames:total}))))];setNote('encode-note','Для полного файла требуется '+total.toLocaleString('ru-RU')+' кадров — это выше лимита предпросмотра в '+MAX_FRAMES+'. Контейнер .gcd содержит весь файл.');}
else{frames=[];for(let i=0;i<total;i++){const chunk=new Uint8Array(await file.slice(i*FRAME_BYTES,Math.min(file.size,(i+1)*FRAME_BYTES)).arrayBuffer());frames.push('GCD1P|'+m.id+'|'+i+'|'+total+'|'+hash+'|'+bytesToB64(chunk));$('progress').style.width=((i+1)/total*100)+'%';}setNote('encode-note','Создано '+total+' QR-кадров. Считай каждый кадр по порядку.');}
frameIndex=0;$('output').hidden=false;$('output-title').textContent=file.name;$('output').scrollIntoView({behavior:'smooth',block:'start'});renderFrame();
}catch(e){setNote('encode-note','Ошибка: '+e.message);}finally{$('encode').disabled=false;$('encode').innerHTML='Создать GigaCode <span>↗</span>'; }});
$('download-gcd').addEventListener('click',()=>{if(window.gcdBlob)download(window.gcdBlob,window.gcdName||'data.gcd');});
$('prev').addEventListener('click',()=>{if(frameIndex>0){frameIndex--;renderFrame();}});
$('next').addEventListener('click',()=>{if(frameIndex<frames.length-1){frameIndex++;renderFrame();}});
$('save-frame').addEventListener('click',()=>{const canvas=$('qr').querySelector('canvas'),img=$('qr').querySelector('img');if(canvas)canvas.toBlob(b=>download(b,'gigacode-'+(frameIndex+1)+'.png'));else if(img){const a=document.createElement('a');a.href=img.src;a.download='gigacode-'+(frameIndex+1)+'.png';a.click();}});
$('copy-payload').addEventListener('click',async()=>{if(currentPayload){await navigator.clipboard.writeText(currentPayload);setNote('encode-note','Данные кадра скопированы.');}});
$('gcd-file').addEventListener('change',async e=>{const f=e.target.files[0];if(!f)return;try{const out=await unpackContainer(f);download(out.data,out.manifest.name);setNote('read-note','Файл восстановлен и проверен: '+out.manifest.name+' ('+fmt(out.data.size)+').');}catch(err){setNote('read-note','Ошибка контейнера: '+err.message);}});
async function unpackContainer(file){const head=new Uint8Array(await file.slice(0,8).arrayBuffer());if(head.length!==8||String.fromCharCode(...head.slice(0,4))!=='GCD1')throw Error('неверная сигнатура GCD1');const len=new DataView(head.buffer).getUint32(4,false);if(len>1024*1024)throw Error('слишком большой манифест');const start=8+len;const manifest=JSON.parse(new TextDecoder().decode(await file.slice(8,start).arrayBuffer()));if(manifest.format!=='GCD'||manifest.version!==1)throw Error('неподдерживаемая версия');const data=file.slice(start);if(data.size!==manifest.size)throw Error('размер не совпадает');if(await hashFile(data)!==manifest.sha256)throw Error('SHA-256 не совпадает');return {manifest,data};}
function updateReceive(){const total=receiveMeta?.total||0;$('received-count').textContent=received.size+' / '+total;$('receive-progress').style.width=(total?received.size/total*100:0)+'%';$('assemble').disabled=!total||received.size!==total;}
async function acceptPayload(payload){if(/^https:\/\//i.test(payload)){let u;try{u=new URL(payload);}catch{throw Error('Некорректная ссылка в QR.');}if(!['cheatlab.fun','www.cheatlab.fun','cheatlab.tatarhost.workers.dev'].includes(u.hostname)||!(u.pathname.startsWith('/f/') && /^[A-Za-z0-9]{4,16}$/.test(u.pathname.slice(3)))){throw Error('QR содержит неизвестную ссылку.');}const box=$('scan-result');box.hidden=false;box.replaceChildren();const strong=document.createElement('strong');strong.textContent='Файл GigaCode найден';const info=document.createElement('div');info.textContent='Нажми кнопку, чтобы скачать исходный файл.';const a=document.createElement('a');a.href=u.href;a.textContent='Скачать файл';a.className='btn primary';a.rel='noopener';a.target='_self';box.append(strong,info,a);setNote('read-note','Ссылка распознана. Можно скачивать файл.');stopScan();return;}if(payload.startsWith('GCD1S|')){const bytes=b64ToBytes(payload.slice(6));download(new Blob([bytes]),'gigacode.bin');setNote('read-note','Получен одиночный код. Данные сохранены.');return;}if(payload.startsWith('GCD1R|')){try{const info=JSON.parse(decodeURIComponent(escape(atob(payload.slice(6)))));setNote('read-note','Это QR-паспорт файла '+info.name+' ('+fmt(info.size)+'). Для восстановления нужен соответствующий контейнер .gcd.');}catch(e){setNote('read-note','QR-паспорт GigaCode. Нужен файл .gcd.');}return;}if(!payload.startsWith('GCD1P|')){setNote('read-note','Это не кадр данных GigaCode (GCD1P).');return;}const p=payload.split('|');if(p.length!==6)throw Error('неверный кадр');const [,id,index,total,hash,b64]=p;const i=Number(index),n=Number(total);if(!Number.isInteger(i)||!Number.isInteger(n)||n<1||n>MAX_FRAMES||i<0||i>=n)throw Error('неверный номер кадра');if(receiveMeta&&receiveMeta.id!==id)throw Error('сначала очисти предыдущую последовательность');receiveMeta={id,total:n,hash};received.set(i,b64ToBytes(b64));updateReceive();setNote('read-note','Кадр '+(i+1)+' получен.');}
$('assemble').addEventListener('click',async()=>{try{const parts=[];for(let i=0;i<receiveMeta.total;i++){if(!received.has(i))throw Error('не хватает кадра '+i);parts.push(received.get(i));}const size=parts.reduce((s,p)=>s+p.length,0),all=new Uint8Array(size);let offset=0;for(const p of parts){all.set(p,offset);offset+=p.length;}if(await hashBytes(all)!==receiveMeta.hash)throw Error('контрольная сумма не совпала');download(new Blob([all]),'gigacode-restored.bin');setNote('read-note','Файл собран и проверен SHA-256.');}catch(e){setNote('read-note','Ошибка сборки: '+e.message);}});
$('start-scan').addEventListener('click',startScan);$('stop-scan').addEventListener('click',stopScan);
async function startScan(){if(!navigator.mediaDevices?.getUserMedia){setNote('read-note','Камера недоступна. Нужен HTTPS и разрешение браузера.');return;}if(!window.jsQR){setNote('read-note','Модуль сканирования не загрузился.');return;}try{scanStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});const video=$('video');video.srcObject=scanStream;await video.play();$('start-scan').disabled=true;$('stop-scan').disabled=false;scanTimer=setInterval(scanFrame,180);}catch(e){setNote('read-note','Не удалось включить камеру: '+e.message);}}
function scanFrame(){const video=$('video'),canvas=$('scan-canvas');if(video.readyState!==video.HAVE_ENOUGH_DATA)return;canvas.width=video.videoWidth;canvas.height=video.videoHeight;const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(video,0,0,canvas.width,canvas.height);const data=ctx.getImageData(0,0,canvas.width,canvas.height);const code=jsQR(data.data,data.width,data.height,{inversionAttempts:'dontInvert'});if(code?.data&&code.data!==lastScannedPayload){lastScannedPayload=code.data;acceptPayload(code.data).catch(e=>setNote('read-note',e.message));}}
function stopScan(){if(scanTimer)clearInterval(scanTimer);scanTimer=null;if(scanStream)scanStream.getTracks().forEach(t=>t.stop());scanStream=null;$('video').srcObject=null;$('start-scan').disabled=false;$('stop-scan').disabled=true;}

async function uploadAndCreateShare(){
 const file=selectedFile;if(!file){setNote('encode-note','Сначала выбери файл.');return;}
 if(file.size>serverMaxBytes){setNote('encode-note','Файл '+fmt(file.size)+' превышает лимит сервера '+fmt(serverMaxBytes)+'. Пока сервер принимает файлы до указанного лимита; тип файла не ограничен.');return;}
 const button=$('upload-share');button.disabled=true;button.textContent='Загрузка файла…';
 let itemId='',secret='';
 try{
  setNote('encode-note','Создаю защищённую публикацию CHEATLAB…');
  const accessKey=Array.from(crypto.getRandomValues(new Uint8Array(24))).map(x=>x.toString(16).padStart(2,'0')).join('');
  const payload={type:'file',title:safeName(file.name).slice(0,120),body:'Файл передан через GigaCode.',visibility:'unlisted',accessKey,keyHint:'GigaCode'};
  let created;
  try{created=await apiCall('/api/items',{method:'POST',body:payload});}
  catch(err){
   const challenge=err?.data?.captcha;
   if(err.status!==403||!challenge?.token||!challenge?.q)throw err;
   const answer=window.prompt('Проверка CHEATLAB: '+challenge.q);
   if(answer===null||!answer.trim())throw Error('Публикация отменена: проверка не пройдена.');
   created=await apiCall('/api/items',{method:'POST',body:{...payload,captchaToken:challenge.token,captchaAnswer:answer.trim()}});
  }
  itemId=created.item.id;secret=created.secret;
  setNote('encode-note','Загружаю '+file.name+' ('+fmt(file.size)+') на сервер…');
  const uploaded=await apiCall('/api/items/'+itemId+'/files',{method:'POST',body:file,headers:{'x-filename':encodeURIComponent(file.name)}});
  const fileId=uploaded.file.id;
  const downloadUrl=API+'/f/'+fileId+'?key='+encodeURIComponent(accessKey);
  frames=[downloadUrl];frameIndex=0;lastScannedPayload='';
  $('output').hidden=false;$('output-title').textContent=file.name;$('counter').textContent='DOWNLOAD QR';
  $('share-link').hidden=false;$('share-link').replaceChildren();
  const strong=document.createElement('strong');strong.textContent='Файл загружен и готов к скачиванию';
  const info=document.createElement('div');info.textContent=fmt(file.size)+' · '+file.name;
  const a=document.createElement('a');a.href=downloadUrl;a.textContent='Открыть ссылку скачивания';a.target='_blank';a.rel='noopener';
  $('share-link').append(strong,info,a);
  $('output').scrollIntoView({behavior:'smooth',block:'start'});renderFrame();
  setNote('encode-note','Готово. QR содержит защищённую ссылку на файл. Отсканируй его другим устройством, чтобы скачать оригинал.');
 }catch(err){
  if(itemId&&secret){try{await apiCall('/api/items/'+itemId,{method:'DELETE',headers:{'x-cheatlab-secret':secret}});}catch{}}
  setNote('encode-note','Не удалось создать QR: '+err.message);
 }finally{button.disabled=false;button.innerHTML='Загрузить файл и создать QR <span>↗</span>';}
}
$('upload-share').addEventListener('click',uploadAndCreateShare);
loadServerLimit();

window.addEventListener('pagehide',stopScan);
})();