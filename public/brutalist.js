/* CHEATLAB brutalist motion controller */
(() => {
 const root=document.documentElement,reduced=matchMedia('(prefers-reduced-motion: reduce)'),fine=matchMedia('(pointer: fine)');
 let motion=!reduced.matches&&localStorage.getItem('cheatlab.motion')!=='off',raf=0,last=0,trail=[],pointer=null,wipe=null;
 const view=document.getElementById('view');
 function layer(id){const el=document.createElement('canvas');el.id=id;el.setAttribute('aria-hidden','true');document.body.append(el);return{el,ctx:el.getContext('2d'),w:0,h:0,dpr:1}}
 const tr=layer('trail-canvas'),wi=layer('wipe-canvas');
 function resize(l){l.dpr=Math.min(devicePixelRatio||1,2);l.w=innerWidth;l.h=innerHeight;l.el.width=Math.round(l.w*l.dpr);l.el.height=Math.round(l.h*l.dpr);l.el.style.width=l.w+'px';l.el.style.height=l.h+'px';l.ctx.setTransform(l.dpr,0,0,l.dpr,0,0)}
 [tr,wi].forEach(resize);addEventListener('resize',()=>[tr,wi].forEach(resize),{passive:true});
 const jobs=new Set();function schedule(){if(!raf&&!document.hidden&&motion)raf=requestAnimationFrame(tick)}
 function tick(now){raf=0;last=now;for(const fn of [...jobs])if(fn(now)===false)jobs.delete(fn);drawTrail(now);drawWipe(now);if(jobs.size||trail.length||wipe)schedule()}
 function activeSurface(){const el=document.elementFromPoint(innerWidth/2,80);return el?.closest('[data-surface]')?.dataset.surface||(root.dataset.theme==='light'?'paper':'ink')}
 function setSurface(el,s){if(!el)return;el.dataset.surface=s;el.style.setProperty('--bg',s==='ink'?'#0A0A0A':s==='stone'?'#EAEAEA':'#FFFFFF');el.style.setProperty('--fg',s==='ink'?'#FFFFFF':'#0A0A0A')}
 const header=document.querySelector('.site-header,.topbar'),topButton=null;
 const sectionIO=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){setSurface(header,e.target.dataset.surface||'ink');setSurface(document.querySelector('[data-top]'),e.target.dataset.surface||'ink')}}),{rootMargin:'-1px 0px -80% 0px',threshold:0});
 document.querySelectorAll('[data-surface]').forEach(s=>sectionIO.observe(s));
 const revealIO=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('is-revealed');revealIO.unobserve(e.target)}}),{threshold:.15});
 function scan(scope=document){scope.querySelectorAll?.('.view h1,.view h2,.view h3,.view p,.view .section-title').forEach((el,i)=>{if(el.dataset.revealInit)return;el.dataset.revealInit='1';el.classList.add('reveal-text');el.style.setProperty('--reveal-delay',Math.min(i%5,4)*40+'ms');revealIO.observe(el)});scope.querySelectorAll?.('.view .card,.view .panel,.view .row,.view .notice').forEach((el,i)=>{if(el.dataset.revealInit)return;el.dataset.revealInit='1';el.classList.add('reveal-block');el.style.setProperty('--reveal-delay',Math.min(i%4,3)*35+'ms');revealIO.observe(el)})}
 if(view){scan(view);new MutationObserver(()=>scan(view)).observe(view,{childList:true,subtree:true})}
 const logo=document.querySelector('.brand img');if(logo&&fine.matches)logo.parentElement.addEventListener('pointerenter',()=>{let n=0;const t=setInterval(()=>{n++;logo.style.transform=n<3?'translate('+(Math.random()<.5?-1:1)+'px,'+(Math.random()<.5?-1:1)+'px)':'none';if(n>=3){clearInterval(t);logo.style.transform='none'}},60)});
 if(fine.matches)addEventListener('pointermove',e=>{if(!motion||activeSurface()==='ink'||document.body.classList.contains('menu-open'))return;const x=Math.floor(e.clientX/16)*16,y=Math.floor(e.clientY/16)*16;if(pointer&&pointer.x===x&&pointer.y===y)return;pointer={x,y};trail.push({x,y,t:performance.now(),shade:Math.random()<.5?'#0A0A0A':'#4A4A4A'});if(trail.length>14)trail.shift();schedule()},{passive:true});
 function drawTrail(now){const c=tr.ctx;c.clearRect(0,0,tr.w,tr.h);if(!motion||activeSurface()==='ink'){trail=[];return}trail=trail.filter(p=>now-p.t<420);trail.forEach(p=>{const a=(now-p.t)/420,size=a<.55?16:a<.78?8:4;c.globalAlpha=1-a;c.fillStyle=p.shade;c.fillRect(p.x+(16-size)/2,p.y+(16-size)/2,size,size)});c.globalAlpha=1}
 function startWipe(){if(!motion||reduced.matches)return;wipe={start:performance.now(),phase:'in',size:innerWidth<700?32:48};schedule()}
 function drawWipe(now){if(!wipe)return;const c=wi.ctx,w=wi.w,h=wi.h,s=wipe.size,elapsed=now-wipe.start,progress=Math.min(1,elapsed/260),limit=Math.ceil(progress*(Math.ceil(w/s)+Math.ceil(h/s)));c.clearRect(0,0,w,h);wi.el.style.opacity='1';const shades=['#0A0A0A','#3A3A3A','#7A7A7A','#D9D9D9'];for(let y=0;y<Math.ceil(h/s);y++)for(let x=0;x<Math.ceil(w/s);x++){const on=x+y<=limit;if((wipe.phase==='in'&&on)||(wipe.phase==='out'&&!on)){c.fillStyle=shades[(x*3+y*5)%4];c.fillRect(x*s,y*s,s,s)}}if(elapsed>=260){if(wipe.phase==='in'){wipe.phase='out';wipe.start=now;dispatchEvent(new CustomEvent('cheatlab:wipe-peak'))}else{wipe=null;wi.el.style.opacity='0';c.clearRect(0,0,w,h)}}}
 let prev=location.hash;addEventListener('hashchange',()=>{if(location.hash!==prev){prev=location.hash;startWipe()}});
 const buttons=[document.getElementById('motionToggleDesktop'),document.getElementById('motionToggleMobile')].filter(Boolean);
 function updateMotion(){buttons.forEach(b=>{b.setAttribute('aria-pressed',String(motion));b.title=motion?'Отключить анимацию':'Включить анимацию';const s=b.querySelector('span');if(s)s.textContent=motion?'(Motion: on)':'(Motion: off)'});if(!motion){trail=[];jobs.clear();tr.ctx.clearRect(0,0,tr.w,tr.h)}else schedule()}
 buttons.forEach(b=>b.addEventListener('click',()=>{motion=!motion;try{localStorage.setItem('cheatlab.motion',motion?'on':'off')}catch{}updateMotion()}));
 reduced.addEventListener?.('change',()=>{if(reduced.matches){motion=false;updateMotion()}});
 document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;last=0}else schedule()});
 updateMotion();if(!document.querySelector('[data-top]')){const b=document.createElement('button');b.type='button';b.dataset.top='';b.dataset.surface='ink';b.className='brutal-top';b.textContent='(Top)';b.setAttribute('aria-label','Наверх');b.addEventListener('click',()=>scrollTo({top:0,behavior:reduced.matches?'auto':'smooth'}));document.body.append(b)}
})();
