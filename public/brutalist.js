/* CHEATLAB brutalist motion controller */
(() => {
 const root=document.documentElement,reduced=matchMedia('(prefers-reduced-motion: reduce)'),fine=matchMedia('(pointer: fine)');
 let savedMotion='on';try{savedMotion=localStorage.getItem('cheatlab.motion')||'on'}catch{}
 let motion=!reduced.matches&&savedMotion!=='off',raf=0,last=0,trail=[],pointer=null,wipe=null;
 const view=document.getElementById('view');
 function layer(id){const el=document.createElement('canvas');el.id=id;el.setAttribute('aria-hidden','true');document.body.append(el);return{el,ctx:el.getContext('2d'),w:0,h:0,dpr:1}}
 const tr=layer('trail-canvas'),wi=layer('wipe-canvas');
 function resize(l){l.dpr=Math.min(devicePixelRatio||1,2);l.w=innerWidth;l.h=innerHeight;l.el.width=Math.round(l.w*l.dpr);l.el.height=Math.round(l.h*l.dpr);l.el.style.width=l.w+'px';l.el.style.height=l.h+'px';l.ctx.setTransform(l.dpr,0,0,l.dpr,0,0)}
 [tr,wi].forEach(resize);addEventListener('resize',()=>[tr,wi].forEach(resize),{passive:true});
 const jobs=new Set();function schedule(){if(!raf&&!document.hidden&&motion)raf=requestAnimationFrame(tick)}
 function tick(now){raf=0;last=now;for(const fn of [...jobs])if(fn(now)===false)jobs.delete(fn);drawTrail(now);drawWipe(now);if(jobs.size||trail.length||wipe||(pointer&&now-pointer.t<850))schedule()}
 function activeSurface(){const el=document.elementFromPoint(innerWidth/2,80);return el?.closest('[data-surface]')?.dataset.surface||(root.dataset.theme==='light'?'paper':'ink')}
 function setSurface(el,s){if(!el)return;el.dataset.surface=s;el.style.setProperty('--bg',s==='ink'?'#0A0A0A':s==='stone'?'#EAEAEA':'#FFFFFF');el.style.setProperty('--fg',s==='ink'?'#FFFFFF':'#0A0A0A')}
 const header=document.querySelector('.site-header,.topbar');
 const rail=document.querySelector('.rail'),foot=document.querySelector('.foot');
 if(rail)rail.dataset.surface='ink';
 if(header)header.dataset.surface='ink';
 if(view)view.dataset.surface='ink';
 if(foot)foot.dataset.surface='ink';
 const sectionIO={observe(){},disconnect(){}};
 const revealIO=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('is-revealed');revealIO.unobserve(e.target)}}),{threshold:.15});
 function scan(scope=document){scope.querySelectorAll?.('.view h1,.view h2,.view h3,.view p,.view .section-title').forEach((el,i)=>{if(el.dataset.revealInit)return;el.dataset.revealInit='1';el.classList.add('reveal-text');el.style.setProperty('--reveal-delay',Math.min(i%5,4)*40+'ms');revealIO.observe(el)});scope.querySelectorAll?.('.view .card,.view .panel,.view .row,.view .notice').forEach((el,i)=>{if(el.dataset.revealInit)return;el.dataset.revealInit='1';el.classList.add('reveal-block');el.style.setProperty('--reveal-delay',Math.min(i%4,3)*35+'ms');revealIO.observe(el)})}
 schedule();\n if(view){scan(view);new MutationObserver(()=>scan(view)).observe(view,{childList:true,subtree:true})}
 const logo=document.querySelector('.brand img');if(logo&&fine.matches)logo.parentElement.addEventListener('pointerenter',()=>{let n=0;const t=setInterval(()=>{n++;logo.style.transform=n<3?'translate('+(Math.random()<.5?-1:1)+'px,'+(Math.random()<.5?-1:1)+'px)':'none';if(n>=3){clearInterval(t);logo.style.transform='none'}},60)});
 if(fine.matches)addEventListener('pointermove',e=>{if(!motion||localStorage.getItem('cheatlab.cursor')==='off'||document.body.classList.contains('menu-open'))return;pointer={x:e.clientX,y:e.clientY,t:performance.now()};schedule()},{passive:true});
 function drawTrail(now){
  const c=tr.ctx;c.clearRect(0,0,tr.w,tr.h);
  if(!motion||localStorage.getItem('cheatlab.grid')==='off'){return}
  const step=Math.max(16,Math.min(64,Number(localStorage.getItem('cheatlab.gridSize'))||32)), cols=Math.ceil(tr.w/step), rows=Math.ceil(tr.h/step);
  const strength=Math.max(3,Math.min(24,Number(localStorage.getItem('cheatlab.gridOpacity'))||8))/100;\n  c.lineWidth=1;c.strokeStyle='rgba(255,255,255,'+strength+')';
  c.beginPath();
  for(let x=0;x<=cols;x++){const px=x*step;c.moveTo(px,0);c.lineTo(px,tr.h)}
  for(let y=0;y<=rows;y++){const py=y*step;c.moveTo(0,py);c.lineTo(tr.w,py)}
  c.stroke();
  if(pointer){
   const age=now-pointer.t,fade=Math.max(0,1-age/850),radius=210;
   if(fade>0){for(let y=Math.max(0,Math.floor((pointer.y-radius)/step));y<=Math.min(rows,Math.ceil((pointer.y+radius)/step));y++){
    for(let x=Math.max(0,Math.floor((pointer.x-radius)/step));x<=Math.min(cols,Math.ceil((pointer.x+radius)/step));x++){
     const px=x*step,py=y*step,dist=Math.hypot(px-pointer.x,py-pointer.y);if(dist>radius)continue;
     const a=(1-dist/radius)*fade;c.fillStyle='rgba(255,255,255,'+(a*strength*.85)+')';c.fillRect(px+1,py+1,step-2,step-2);
     if(dist<72){c.strokeStyle='rgba(255,255,255,'+(a*.9)+')';c.strokeRect(px+2,py+2,step-4,step-4)}
    }
   }}
  }
  c.globalAlpha=1;
 }
 function startWipe(){if(!motion||reduced.matches)return;wipe={start:performance.now(),phase:'in',size:innerWidth<700?32:48};schedule()}
 function drawWipe(now){if(!wipe)return;const c=wi.ctx,w=wi.w,h=wi.h,s=wipe.size,elapsed=now-wipe.start,progress=Math.min(1,elapsed/260),limit=Math.ceil(progress*(Math.ceil(w/s)+Math.ceil(h/s)));c.clearRect(0,0,w,h);wi.el.style.opacity='1';const shades=['#0A0A0A','#3A3A3A','#7A7A7A','#D9D9D9'];for(let y=0;y<Math.ceil(h/s);y++)for(let x=0;x<Math.ceil(w/s);x++){const on=x+y<=limit;if((wipe.phase==='in'&&on)||(wipe.phase==='out'&&!on)){c.fillStyle=shades[(x*3+y*5)%4];c.fillRect(x*s,y*s,s,s)}}if(elapsed>=260){if(wipe.phase==='in'){wipe.phase='out';wipe.start=now;dispatchEvent(new CustomEvent('cheatlab:wipe-peak'))}else{wipe=null;wi.el.style.opacity='0';c.clearRect(0,0,w,h)}}}
 let prev=location.hash;addEventListener('hashchange',()=>{if(location.hash!==prev){prev=location.hash;startWipe()}});
 const motionButton=document.createElement('button');
 motionButton.type='button';motionButton.id='brutalMotionToggle';motionButton.className='theme-toggle-mobile brutal-motion-toggle';
 motionButton.setAttribute('aria-label','Переключить анимацию интерфейса');motionButton.setAttribute('aria-pressed',String(motion));
 motionButton.innerHTML='<span class="brutal-motion-label">(Motion: on)</span>';
 const actions=document.querySelector('.topbar-actions');if(actions)actions.insertBefore(motionButton,actions.firstChild);
 function updateMotion(){motionButton.setAttribute('aria-pressed',String(motion));motionButton.title=motion?'Отключить анимацию интерфейса':'Включить анимацию интерфейса';motionButton.querySelector('.brutal-motion-label').textContent=motion?'(Motion: on)':'(Motion: off)';if(!motion){trail=[];jobs.clear();tr.ctx.clearRect(0,0,tr.w,tr.h);cancelAnimationFrame(raf);raf=0}else schedule()}
 window.addEventListener('cheatlab:settings-change',()=>{motion=localStorage.getItem('cheatlab.motion')!=='off'&&!reduced.matches;updateMotion()});
 motionButton.addEventListener('click',()=>{motion=!motion;try{localStorage.setItem('cheatlab.motion',motion?'on':'off')}catch{}updateMotion()});
 reduced.addEventListener?.('change',()=>{if(reduced.matches){motion=false;updateMotion()}});
 document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;last=0}else schedule()});
 updateMotion();
 // 7x9 bitmap glyph renderer. Horizontal runs become single SVG rectangles.
 const glyphs={
 A:['0111110','1100011','1100011','1111111','1100011','1100011','1100011','1100011','1100011'],
 B:['1111110','1100011','1100011','1111110','1100011','1100011','1100011','1100011','1111110'],
 C:['0111111','1100000','1100000','1100000','1100000','1100000','1100000','1100000','0111111'],
 E:['1111111','1100000','1100000','1111110','1100000','1100000','1100000','1100000','1111111'],
 H:['1100011','1100011','1100011','1111111','1100011','1100011','1100011','1100011','1100011'],
 L:['1100000','1100000','1100000','1100000','1100000','1100000','1100000','1100000','1111111'],
 T:['1111111','0011100','0011100','0011100','0011100','0011100','0011100','0011100','0011100'],
 0:['0111110','1100011','1100111','1101011','1110011','1100011','1100011','1100011','0111110'],
 1:['0011000','0111000','0011000','0011000','0011000','0011000','0011000','0011000','1111111'],
 2:['0111110','1100011','0000011','0000110','0001100','0011000','0110000','1100000','1111111'],
 3:['1111110','0000011','0000011','0001110','0000011','0000011','0000011','1100011','0111110'],
 4:['0000110','0001110','0011110','0110110','1100110','1111111','0000110','0000110','0000110'],
 5:['1111111','1100000','1100000','1111110','0000011','0000011','0000011','1100011','0111110'],
 6:['0011110','0110000','1100000','1111110','1100011','1100011','1100011','1100011','0111110'],
 7:['1111111','0000011','0000110','0001100','0011000','0011000','0011000','0011000','0011000'],
 8:['0111110','1100011','1100011','0111110','1100011','1100011','1100011','1100011','0111110'],
 9:['0111110','1100011','1100011','1100011','0111111','0000011','0000011','0000110','0111100'],
 ' ':['0000000','0000000','0000000','0000000','0000000','0000000','0000000','0000000','0000000'],
 '-':['0000000','0000000','0000000','0000000','1111111','0000000','0000000','0000000','0000000']
 };
 window.svgBitmapText=(text,bold=false,cell=4)=>{
  const chars=String(text).toUpperCase().split(' '),gap=2;let x=0,rects=[];
  for(let ci=0;ci<chars.length;ci++){
   for(const ch of chars[ci]){
    const rows=glyphs[ch]||glyphs[' '];
    rows.forEach((row,y)=>{let start=-1;for(let xx=0;xx<=7;xx++){const on=xx<7&&row[xx]==='1';if(on&&start<0)start=xx;if((!on||xx===7)&&start>=0){rects.push('<rect x="'+(x+start*cell)+'" y="'+(y*cell)+'" width="'+((xx-start)*cell+(bold?cell*.18:0))+'" height="'+cell+'"/>');start=-1}}});
    x+=7*cell+gap;
   }
   x+=cell*2;
  }
  const width=Math.max(1,x-gap),height=9*cell;
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+width+' '+height+'" width="'+width+'" height="'+height+'" shape-rendering="crispEdges" aria-hidden="true"><g fill="currentColor">'+rects.join('')+'</g></svg>';
 };
 if(logo){logo.style.display='block';const mark=logo.parentElement.querySelector('.brand-bitmap');if(mark)mark.remove();}
 if(!document.querySelector('[data-top]')){const b=document.createElement('button');b.type='button';b.dataset.top='';b.dataset.surface='ink';b.className='brutal-top';b.textContent='(Top)';b.setAttribute('aria-label','Наверх');b.addEventListener('click',()=>scrollTo({top:0,behavior:reduced.matches?'auto':'smooth'}));document.body.append(b)}
})();
