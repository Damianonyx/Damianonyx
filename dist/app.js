'use strict';
const $=s=>document.querySelector(s);
const root=document.documentElement;
const reducedQuery=matchMedia('(prefers-reduced-motion: reduce)');
let reduced=reducedQuery.matches;
let pageVisible=!document.hidden;
const themeButton=$('#theme-toggle');
const themeQuery=matchMedia('(prefers-color-scheme: dark)');
function savedTheme(){try{const theme=localStorage.getItem('geek-theme');return theme==='dark'||theme==='light'?theme:null}catch{return null}}
function updateThemeButton(){const dark=root.dataset.theme==='dark';themeButton.setAttribute('aria-pressed',String(dark));themeButton.setAttribute('aria-label',dark?'Switch to light mode':'Switch to dark mode');$('.theme-label').textContent=dark?'Light':'Dark';$('meta[name="theme-color"]').content=dark?'#0a0a0b':'#ffffff';}
function applyTheme(theme){root.dataset.theme=theme;updateThemeButton();}
updateThemeButton();
// The device setting decides the theme until the visitor picks one. Picking
// the theme the device already uses hands control back to the device.
themeButton.addEventListener('click',()=>{const next=root.dataset.theme==='dark'?'light':'dark';const system=themeQuery.matches?'dark':'light';try{if(next===system)localStorage.removeItem('geek-theme');else localStorage.setItem('geek-theme',next)}catch{}applyTheme(next);});
themeQuery.addEventListener('change',event=>{if(!savedTheme())applyTheme(event.matches?'dark':'light')});
const menuButton=$('#menu-toggle'),mobileNav=$('#mobile-nav');
function closeMenu(){menuButton.setAttribute('aria-expanded','false');menuButton.setAttribute('aria-label','Open navigation');mobileNav.hidden=true;}
menuButton.addEventListener('click',()=>{const open=menuButton.getAttribute('aria-expanded')!=='true';menuButton.setAttribute('aria-expanded',String(open));menuButton.setAttribute('aria-label',open?'Close navigation':'Open navigation');mobileNav.hidden=!open;});
mobileNav.querySelectorAll('a').forEach(a=>a.addEventListener('click',closeMenu));
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeMenu()});
window.addEventListener('resize',()=>{if(innerWidth>760)closeMenu()},{passive:true});

// One greeting at a time. Interaction state survives visibility changes.
const greetings=[
['English','en',"Hello, welcome to Geek's corner of the Internet"],
['Español','es','Hola, bienvenido al rincón de Geek en Internet'],
['Français','fr','Bonjour, bienvenue dans le coin de Geek sur Internet'],
['中文','zh','你好，欢迎来到 Geek 的互联网小天地'],
['日本語','ja','こんにちは、Geekのインターネットの片隅へようこそ'],
['Deutsch','de','Hallo, willkommen in Geeks Ecke des Internets'],
['Türkçe','tr','Merhaba, Geek’in internetteki köşesine hoş geldiniz'],
['Pidgin','pcm',"How far, welcome to Geek own corner for Internet"]
];
const entrance=$('#entrance'),welcomeVideo=$('#hero-video');
let entered=false;
const greeting=$('#greeting'),greetingText=$('#greeting-text');
let language=0,userPaused=false,greetingVisible=true,greetingTimer=0,morphTimer=0,greetingMotionOverride=false;
function clearGreetingTimers(){clearTimeout(greetingTimer);clearTimeout(morphTimer);greeting.classList.remove('morph');}
function setLanguage(){const item=greetings[language];greetingText.textContent=item[2];greetingText.lang=item[1];$('#language-name').textContent=item[0];$('#language-index').textContent=String(language+1).padStart(2,'0')+' / 08';}
function scheduleGreeting(){clearGreetingTimers();const paused=userPaused||(reduced&&!greetingMotionOverride);greeting.setAttribute('aria-pressed',String(paused));greeting.setAttribute('aria-label',paused?greetingText.textContent+'. Resume changing greeting':greetingText.textContent+'. Pause changing greeting');if(!entered||paused||!greetingVisible||!pageVisible||!welcomeVideo.paused)return;greetingTimer=setTimeout(()=>{greeting.classList.add('morph');morphTimer=setTimeout(()=>{language=(language+1)%greetings.length;setLanguage();scheduleGreeting()},120)},760);}
greeting.addEventListener('click',()=>{if(reduced&&!greetingMotionOverride){greetingMotionOverride=true;userPaused=false}else userPaused=!userPaused;scheduleGreeting();});
new IntersectionObserver(entries=>{greetingVisible=entries[0].isIntersecting;scheduleGreeting()},{threshold:.05}).observe(greeting);
let lastScrollY=scrollY;
window.addEventListener('scroll',()=>{if(Math.abs(scrollY-lastScrollY)>1){userPaused=true;scheduleGreeting();}lastScrollY=scrollY;},{passive:true});
scheduleGreeting();

// One automatic play on entry. A blocked audible start should not stop the wave.
const portrait=$('#portrait-float'),portraitAnchor=$('#portrait-anchor');
const portraitDock=$('#portrait-dock'),header=$('#site-header');
const welcomeButton=$('#hero-play'),soundButton=$('#hero-sound');
const welcomeFallback=$('#hero-fallback');

function updatePlaybackLabel(){
  const playing=!welcomeVideo.paused&&!welcomeVideo.ended;
  const action=welcomeVideo.ended?'Replay':playing?'Pause':welcomeVideo.currentTime?'Resume':'Play';
  $('#hero-play-label').textContent=action;
  welcomeButton.setAttribute('aria-label',action+' greeting');
  welcomeButton.classList.toggle('playing',playing);
  soundButton.hidden=!playing||!welcomeVideo.muted;
  welcomeButton.classList.toggle('muted',!soundButton.hidden);
}
function showPortraitFallback(){
  welcomeVideo.hidden=true;
  welcomeButton.hidden=true;
  soundButton.hidden=true;
  welcomeFallback.hidden=false;
}
async function playGreeting(automatic=false){
  welcomeVideo.muted=false;
  try{
    await welcomeVideo.play();
  }catch(error){
    if(automatic&&error.name==='NotAllowedError'){
      welcomeVideo.muted=true;
      try{
        await welcomeVideo.play();
      }catch{
        // Some power-saving modes disallow even muted playback until a tap.
        updatePlaybackLabel();
      }
    }else if(error.name!=='AbortError'){
      showPortraitFallback();
    }
  }
}
function startGreeting(){
  if(entered)return;
  if(document.hidden){
    document.addEventListener('visibilitychange',startGreeting,{once:true});
    return;
  }
  entered=true;
  entrance.hidden=true;
  scheduleGreeting();
  if(!welcomeVideo.error&&scrollY<=40&&welcomeVideo.paused&&!welcomeVideo.played.length){
    playGreeting(true);
  }
}
welcomeButton.addEventListener('click',()=>{
  if(!welcomeVideo.paused){welcomeVideo.pause();return;}
  if(welcomeVideo.ended)welcomeVideo.currentTime=0;
  playGreeting();
});
soundButton.addEventListener('click',()=>{
  // If the spoken line has started, let the visitor hear it from the beginning.
  if(welcomeVideo.currentTime>2.18)welcomeVideo.currentTime=2.1;
  welcomeVideo.muted=false;
  welcomeButton.focus({preventScroll:true});
});
welcomeVideo.addEventListener('play',()=>{
  language=0;
  setLanguage();
  scheduleGreeting();
});
welcomeVideo.addEventListener('pause',scheduleGreeting);
for(const event of ['play','pause','ended','volumechange'])welcomeVideo.addEventListener(event,updatePlaybackLabel);
welcomeVideo.addEventListener('error',showPortraitFallback);
if(!welcomeVideo.error){
  welcomeFallback.hidden=true;
  welcomeButton.hidden=false;
  welcomeVideo.hidden=false;
}

// Preserve the name reveal. A tap must call play() inside the click handler,
// since waiting for the fade can lose the browser's permission to play audio.
entrance.addEventListener('click',startGreeting);
if(reduced){
  startGreeting();
}else{
  setTimeout(()=>{
    if(entered)return;
    entrance.classList.add('is-gone');
    setTimeout(startGreeting,550);
  },1450);
}

// Shrink the square portrait into the existing brand link. Disable the overlay
// in the header so it never steals taps from the navigation.
function portraitLayout(){
  header.classList.toggle('scrolled',scrollY>40);
  const anchor=portraitAnchor.getBoundingClientRect();
  const dock=portraitDock.getBoundingClientRect();
  const end=Math.max(180,$('#home').offsetHeight*.75);
  const p=Math.min(1,Math.max(0,(scrollY-30)/end));
  const mix=reduced?Math.floor(p):p*p*(3-2*p);
  const size=anchor.width+(dock.height-anchor.width)*mix;
  const x=anchor.left+(dock.left-anchor.left)*mix;
  const top=reduced?anchor.top:Math.max(anchor.top,dock.top);
  const y=top+(dock.top-top)*mix;
  portrait.style.width=anchor.width+'px';
  portrait.classList.add('floating');
  portrait.style.transform=`translate3d(${x}px,${y}px,0) scale(${size/anchor.width})`;
  portrait.classList.toggle('docked',p===1);
  portrait.classList.toggle('compact',size<170);
  portrait.inert=p===1;
  if(p===1&&!welcomeVideo.paused)welcomeVideo.pause();
}
let layoutFrame=0;
function schedulePortraitLayout(){
  if(layoutFrame)return;
  layoutFrame=requestAnimationFrame(()=>{layoutFrame=0;portraitLayout();});
}
window.addEventListener('scroll',schedulePortraitLayout,{passive:true});
window.addEventListener('resize',schedulePortraitLayout,{passive:true});
const portraitSizes=new ResizeObserver(schedulePortraitLayout);
portraitSizes.observe(portraitAnchor);
portraitSizes.observe(header);
reducedQuery.addEventListener('change',schedulePortraitLayout);
portraitLayout();

// The supplied topic card stays readable while its tags gently drift.
const contentCard=$('#content-card'),contentMotion=$('#content-motion');
let contentVisible=false,contentPaused=false;
function updateContentMotion(){
  contentCard.dataset.running=String(contentVisible&&!document.hidden&&!reducedQuery.matches&&!contentPaused);
  contentMotion.hidden=reducedQuery.matches;
  contentMotion.setAttribute('aria-pressed',String(contentPaused));
  contentMotion.setAttribute('aria-label',contentPaused?'Resume topic animation':'Pause topic animation');
}
contentMotion.addEventListener('click',()=>{contentPaused=!contentPaused;updateContentMotion();});
new IntersectionObserver(entries=>{contentVisible=entries[0].isIntersecting;updateContentMotion();},{threshold:.05}).observe(contentCard);
function illuminateTopics(event){
  if(reducedQuery.matches||contentPaused)return;
  const bounds=contentCard.getBoundingClientRect();
  contentCard.style.setProperty('--pointer-x',(event.clientX-bounds.left)+'px');
  contentCard.style.setProperty('--pointer-y',(event.clientY-bounds.top)+'px');
  contentCard.classList.add('pointer-near');
}
contentCard.addEventListener('pointermove',illuminateTopics,{passive:true});
contentCard.addEventListener('pointerdown',illuminateTopics,{passive:true});
contentCard.addEventListener('pointerleave',()=>contentCard.classList.remove('pointer-near'),{passive:true});
document.addEventListener('visibilitychange',updateContentMotion);
reducedQuery.addEventListener('change',()=>{contentCard.classList.remove('pointer-near');updateContentMotion();});
updateContentMotion();

// Proof of work: each category is a folder. One opens at a time and lays its works out below.
const folderGrid=$('.folders'),folders=[...document.querySelectorAll('.folder')];
function setFolder(folder,open){folder.setAttribute('aria-expanded',String(open));document.getElementById(folder.getAttribute('aria-controls')).classList.toggle('is-open',open);}
folders.forEach(folder=>folder.addEventListener('click',()=>{
  const opening=folder.getAttribute('aria-expanded')!=='true',before=folder.getBoundingClientRect().top;
  folders.forEach(other=>setFolder(other,other===folder&&opening));
  folderGrid.classList.toggle('has-open',opening);
  // Closing a panel above this folder moves it up; keep it where the visitor tapped.
  const shift=folder.getBoundingClientRect().top-before;
  if(Math.abs(shift)>1)scrollTo({top:scrollY+shift,behavior:'instant'});
}));

// The flower exists only in the closing dialog and starts on visitor activation.
const bloomDialog=$('#bloom-dialog'),bloomTrigger=$('#bloom-trigger'),flower=$('#flower'),flowerStill=$('#flower-still');
let oldOverflow='';
function openBloom(){oldOverflow=document.body.style.overflow;bloomDialog.showModal();document.body.style.overflow='hidden';flower.currentTime=0;flower.hidden=reduced;flowerStill.hidden=!reduced;if(!reduced){flower.play().catch(()=>{flower.hidden=true;flowerStill.hidden=false;});}$('#bloom-close').focus();}
function closeBloom(){if(bloomDialog.open)bloomDialog.close();}
bloomTrigger.addEventListener('click',openBloom);$('#bloom-close').addEventListener('click',closeBloom);
bloomDialog.addEventListener('close',()=>{flower.pause();document.body.style.overflow=oldOverflow;bloomTrigger.focus();});
bloomDialog.addEventListener('click',e=>{if(e.target===bloomDialog){const b=bloomDialog.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)closeBloom();}});
$('#bloom-replay').addEventListener('click',()=>{flowerStill.hidden=true;flower.hidden=false;flower.currentTime=0;flower.play().catch(()=>{flower.hidden=true;flowerStill.hidden=false;});});
flower.addEventListener('error',()=>{if(bloomDialog.open){flower.hidden=true;flowerStill.hidden=false;}});

const navigationLinks=[...document.querySelectorAll('.desktop-nav a')];
new IntersectionObserver(entries=>{for(const e of entries){if(e.isIntersecting){navigationLinks.forEach(a=>a.classList.toggle('active',a.hash==='#'+e.target.id));}}},{rootMargin:'-15% 0px -60% 0px',threshold:0}).observe($('#about'));
// Socials has no link of its own; while it is on screen, Contact is the nearest.
for(const [id,link] of [['archive','archive'],['model-tests','model-tests'],['projects','projects'],['audience','audience'],['socials','contact'],['contact','contact']])new IntersectionObserver(entries=>{if(entries[0].isIntersecting)navigationLinks.forEach(a=>a.classList.toggle('active',a.hash==='#'+link));},{rootMargin:'-15% 0px -60% 0px',threshold:0}).observe(document.getElementById(id));

reducedQuery.addEventListener('change',e=>{reduced=e.matches;greetingMotionOverride=false;if(reduced&&bloomDialog.open){flower.pause();flower.hidden=true;flowerStill.hidden=false;}scheduleGreeting();});
document.addEventListener('visibilitychange',()=>{pageVisible=!document.hidden;scheduleGreeting();if(!pageVisible){flower.pause();welcomeVideo.pause();}else if(bloomDialog.open&&!reduced&&!flower.ended)flower.play().catch(()=>{});});
// Keep the address available without displaying a second contact line.
const copyEmailButton = $('#copy-email');
const copyEmailStatus = $('#copy-email-status');
let copyEmailReset;
copyEmailButton.hidden = false;
copyEmailButton.addEventListener('click', async () => {
  const address = document.querySelector('.contact-email a').getAttribute('href').slice(7);
  clearTimeout(copyEmailReset);
  copyEmailStatus.textContent = '';
  copyEmailButton.disabled = true;
  try {
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      const field = document.createElement('textarea');
      field.value = address;
      field.readOnly = true;
      field.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.append(field);
      try {
        field.select();
        if (!document.execCommand('copy')) throw new Error('Copy unavailable');
      } finally {
        field.remove();
      }
    }
    copyEmailStatus.textContent = 'Email copied';
  } catch {
    copyEmailStatus.textContent = 'Unable to copy';
  } finally {
    copyEmailButton.disabled = false;
    copyEmailButton.focus({ preventScroll: true });
    copyEmailReset = setTimeout(() => { copyEmailStatus.textContent = ''; }, 3000);
  }
});

// AI Model Tests as a fanned deck. `at` is the place in the deck as a running
// number; every card's pose follows from its distance to it, so buttons, keys and
// swipes can interrupt each other at any moment.
{
  const deck=$('#model-deck'),list=deck.querySelector('.model-grid'),cards=[...list.children],n=cards.length;
  const prev=deck.querySelector('.deck-prev'),next=deck.querySelector('.deck-next');
  const count=document.querySelector('.deck-count'),open=document.querySelector('.deck-open');
  const mix=(a,b,t)=>a+(b-a)*t;
  // Pose at rest for a card 0, 1, 2 and 3 places from the front.
  const REST=[{x:0,s:1,r:0,o:1},{x:.17,s:.87,r:3,o:1},{x:.285,s:.76,r:4.6,o:.6},{x:.3,s:.68,r:4.6,o:0}];
  let at=0,goal=0,speed=0,front=-1,frame=0,last=0,press=null,drag=null,dragged=false;
  const tilt={x:0,y:0,on:0,tx:0,ty:0,ton:0};
  const wrap=v=>((v%n)+n)%n;

  function place(){
    const w=cards[0].offsetWidth;
    cards.forEach((card,i)=>{
      let d=wrap(i-at+n/2)-n/2;
      const a=Math.min(Math.abs(d),3),k=Math.min(Math.floor(a),2),t=a-k,side=Math.sign(d);
      const p=REST[k],q=REST[k+1];
      let x=side*mix(p.x,q.x,t)*w,turnY=0,turnX=0,scale=mix(p.s,q.s,t),z=100-Math.round(a*20)-(d<0?1:0);
      // Between the front and the first place on the left a card swings out and round.
      if(d<0&&d>-1){const swing=Math.sin(Math.PI*-d);x-=swing*.8*w;turnY=-28*swing;if(d>-.5)z=200;}
      if(a<.5){const f=(1-a*2)*tilt.on;turnY+=tilt.x*9*f;turnX-=tilt.y*7*f;scale*=1+.035*f;card.style.setProperty('--glow',f.toFixed(3));card.style.setProperty('--gx',((tilt.x+1)*50).toFixed(1)+'%');card.style.setProperty('--gy',((tilt.y+1)*50).toFixed(1)+'%');}
      else card.style.setProperty('--glow',0);
      // Safari sorts tilted neighbours by depth, not z-index. Each card gets a depth of
      // its own, and the size and place that perspective would take are given back.
      const depth=-60*a-(d<=-.5?90:0),keep=1-depth/1300;x*=keep;scale*=keep;
      card.style.transform=`translate3d(${x.toFixed(2)}px,0,${depth.toFixed(1)}px) rotateX(${turnX.toFixed(2)}deg) rotateY(${turnY.toFixed(2)}deg) rotate(${(side*mix(p.r,q.r,t)).toFixed(2)}deg) scale(${scale.toFixed(4)})`;
      card.style.opacity=mix(p.o,q.o,t).toFixed(3);
      card.style.visibility=a>=2.99?'hidden':'';
      card.style.zIndex=z;
    });
  }
  function name(){
    const i=wrap(Math.round(goal));
    if(i===front)return;
    front=i;
    cards.forEach((card,j)=>{card.inert=j!==i;});
    const link=cards[i].querySelector('.mini-link'),label=link.textContent;
    count.textContent=`${i+1} of ${n}`;
    open.textContent=label.slice(label.indexOf('. ')+2);
    open.href=link.href;open.target=link.target;open.rel=link.rel;
  }
  function step(now){
    const dt=Math.min((now-last)/1000||.016,.034);last=now;
    if(!drag){const pull=14;speed+=(pull*pull*(goal-at)-2*pull*speed)*dt;at+=speed*dt;}
    const ease=1-Math.exp(-dt*12);
    tilt.x+=(tilt.tx-tilt.x)*ease;tilt.y+=(tilt.ty-tilt.y)*ease;tilt.on+=(tilt.ton-tilt.on)*ease;
    const still=!drag&&Math.abs(goal-at)<.0008&&Math.abs(speed)<.008&&Math.abs(tilt.ton-tilt.on)<.004&&Math.abs(tilt.tx-tilt.x)+Math.abs(tilt.ty-tilt.y)<.004;
    if(still){at=goal=wrap(goal);speed=0;tilt.on=tilt.ton;}
    place();
    frame=still?0:requestAnimationFrame(step);
  }
  const wake=()=>{if(!frame){last=performance.now();frame=requestAnimationFrame(step);}};
  function go(by){
    goal=Math.round(goal)+by;name();
    if(reduced){at=goal=wrap(goal);speed=0;place();}else wake();
  }

  prev.addEventListener('click',()=>go(-1));
  next.addEventListener('click',()=>go(1));
  deck.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();const inCard=list.contains(document.activeElement);go(e.key==='ArrowLeft'?-1:1);if(inCard)cards[front].querySelector('.mini-link').focus({preventScroll:true});}});

  // A click beside the front card brings the nearest card on that side forward.
  list.addEventListener('click',e=>{
    if(dragged){e.preventDefault();e.stopPropagation();dragged=false;return;}
    if(!cards[front].contains(e.target)){const b=cards[front].getBoundingClientRect();go(e.clientX<b.left+b.width/2?-1:1);}
  },true);
  list.addEventListener('dragstart',e=>e.preventDefault());

  list.addEventListener('pointerdown',e=>{if(e.button)return;dragged=false;drag=null;press={id:e.pointerId,x:e.clientX,y:e.clientY,at};});
  list.addEventListener('pointermove',e=>{
    if(press&&e.pointerId===press.id){
      const dx=e.clientX-press.x;
      if(!drag&&Math.abs(dx)>8&&Math.abs(dx)>Math.abs(e.clientY-press.y)){drag={x:e.clientX,t:e.timeStamp,v:0};press.x=e.clientX;press.at=at;dragged=true;tilt.ton=0;list.setPointerCapture(e.pointerId);}
      if(drag){
        const w=cards[0].offsetWidth*.9,dtm=Math.max(e.timeStamp-drag.t,1);
        drag.v=mix(drag.v,-(e.clientX-drag.x)/w/dtm*1000,.4);drag.x=e.clientX;drag.t=e.timeStamp;
        at=press.at-Math.max(-1,Math.min(1,(e.clientX-press.x)/w));wake();return;
      }
    }
    if(e.pointerType==='mouse'&&!reduced){
      const b=list.getBoundingClientRect(),w=cards[0].offsetWidth,x=(e.clientX-b.left-b.width/2)/(w/2),y=(e.clientY-b.top-b.height/2)/(b.height/2);
      const inside=Math.abs(x)<=1.02&&Math.abs(y)<=1.02;
      tilt.ton=inside?1:0;if(inside){tilt.tx=Math.max(-1,Math.min(1,x));tilt.ty=Math.max(-1,Math.min(1,y));}
      wake();
    }
  });
  const release=e=>{
    if(!press||e.pointerId!==press.id)return;
    const start=Math.round(press.at);press=null;
    if(!drag)return;
    const moved=at-start,v=drag.v;speed=v;drag=null;
    goal=start+(Math.abs(v)>.6?Math.sign(v):Math.abs(moved)>.35?Math.sign(moved):0);
    name();
    if(reduced){at=goal=wrap(goal);speed=0;place();}else wake();
    setTimeout(()=>{dragged=false;},0);
  };
  list.addEventListener('pointerup',release);
  list.addEventListener('pointercancel',release);
  list.addEventListener('pointerleave',()=>{if(!drag){tilt.ton=0;tilt.tx=tilt.ty=0;if(!reduced)wake();}});

  deck.classList.add('is-deck');
  for(const el of [prev,next,count,open])el.hidden=false;
  name();place();
  new ResizeObserver(()=>{if(!frame)place();}).observe(list);
}
