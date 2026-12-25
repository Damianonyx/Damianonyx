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
