import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const { pathToFileURL: _p } = await import('node:url');
function urlFrom(p){ try { return pathToFileURL(p).href; } catch(e){ return p; } }
async function loadAny(cands){ for(const c of cands){ for(const p of c){ try { return await import(urlFrom(p), {with:{type:'json'}}.x ?? undefined).catch(()=>null) || await import(urlFrom(p)); } catch(e){} } } throw new Error('modules not found'); }
function tryImport(cands){ return loadAny(cands); }
// ---------- tolerant imports of PURE modules ----------
const here = path.dirname(process.argv[1] ? path.resolve(process.argv[1]) : '.');
const roots = [ here, path.join(here,'dist','ant','src'), path.join(here,'..','dist','ant','src'), path.join(here,'src'), path.join(here,'..','src') ];
const cand = n => roots.map(r=>path.join(r,n));
let journey, layout, colony;
try { journey = await tryImport(cand('journey.js')); } catch(e){ journey=null; }
try { layout  = await tryImport(cand('layout.js'));  } catch(e){ layout=null; }
try { colony  = await tryImport(cand('colony.js'));  } catch(e){ colony=null; }
// layout fallbacks (only used if module missing)
const L = layout ?? {};
const heightFn = (L.height ?? ((x,z)=>0));
const caveFn   = (L.cave   ?? ((x,y,z)=>1e9));
const wayArr   = L.WAY ?? [
  {t:0,p:[176,-84,70]},{t:10.2,p:[74.5,-62,-34]},{t:12.5,p:[74.5,-62,-34]},{t:16,p:[30,-32,12]},{t:18.45,p:[-4.5,17,-11]},
  {t:19.35,p:[-4.5,17,-11]},{t:21.6,p:[-22,0,-46]},{t:23.9,p:[-52,0,-85]},{t:26,p:[-54,0,-130]},{t:27.4,p:[-36,0,-154]},
  {t:28.8,p:[-10,0,-172]},{t:30,p:[12,0,-177]},{t:31,p:[30,0,-174]},{t:32,p:[30,0,-174]},{t:34.2,p:[47,0,-163]},
  {t:36.9,p:[59.6,0,-149.4]},{t:39.6,p:[59.6,0,-149.4]},{t:41,p:[50,0,-136]},{t:42.7,p:[41,0,-116]},{t:43.6,p:[41,0,-116]},
  {t:45.2,p:[31,0,-90]},{t:47,p:[20,0,-58]},{t:48.8,p:[9,0,-31]},{t:49.7,p:[4,0,-19]},{t:50.6,p:[1,10,-3]},{t:51.8,p:[13,-14,8.5]},
  {t:53,p:[28,-31,13]},{t:54.4,p:[10,-46,38]},{t:55.6,p:[-3,-51,46]},{t:57.4,p:[-3,-51,46]},{t:58.6,p:[-14,-52,54]},{t:60,p:[-31,-56,63.5]}
];
const EV = L.EV ?? {}; const ev=(n,d)=> (EV && EV[n]!=null)?EV[n]:d;
// ---------- basics ----------
const SR=48000, DUR=60.0, N=Math.round(SR*DUR);
const TAU=Math.PI*2;
const clamp=(x,a,b)=>x<a?a:x>b?b:x, lerp=(a,b,t)=>a+(b-a)*t, sat=x=>clamp(x,0,1);
function sstep(a,b,x){const t=sat((x-a)/(b-a));return t*t*(3-2*t);}
function sstepS(a,b,x){const t=sat((x-a)/(b-a));return t*t*t*(t*(t*6-15)+10);}
function rng(seed){let s=(seed>>>0)||1;const f=()=>{s^=s<<13;s>>>=0;s^=s>>17;s^=s<<5;s>>>=0;return s/4294967296;};
  f.range=(a,b)=>a+(b-a)*f(); f.int=(a,b)=>Math.floor(a+(b+1-a)*f()); f.sign=()=>f()<0.5?-1:1;
  f.gauss=()=>{let u=0,v=0;while(!u)u=f();while(!v)v=f();return Math.sqrt(-2*Math.log(u))*Math.cos(TAU*v);};
  f.pick=a=>a[Math.floor(f()*a.length)]; f.fork=k=>rng((s^(k*0x9E3779B9))>>>0); return f;}
// ---------- noise ----------
function white(n,r){const a=new Float32Array(n);for(let i=0;i<n;i++)a[i]=r()*2-1;return a;}
function brown(n,r){const a=new Float32Array(n);let l=0;for(let i=0;i<n;i++){l=(l+0.02*(r()*2-1))/1.02;a[i]=l*3.5;}return a;}
function pink(n,r){const a=new Float32Array(n);let b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0;
  for(let i=0;i<n;i++){const w=r()*2-1;b0=0.99886*b0+w*0.0555179;b1=0.99332*b1+w*0.0750759;b2=0.969*b2+w*0.153852;
    b3=0.8665*b3+w*0.3104856;b4=0.55*b4+w*0.5329522;b5=-0.7616*b5-w*0.016898;
    a[i]=b0+b1+b2+b3+b4+b5+b6+w*0.5362;b6=w*0.115926;
    a[i]=clamp(a[i],-1,1);} return a;}
function grainMod(n,r,rate,amt){ // amplitude grain for crunchy textures
  const a=new Float32Array(n); const k=Math.max(1,Math.round(SR/rate)); let v=1;
  for(let i=0;i<n;i+=k){ v=1-amt+amt*r(); for(let j=0;j<k&&i+j<n;j++) a[i+j]=v; } return a;}
// ---------- biquad (RBJ) ----------
function biquad(x,type,f0,q,g=0){
  const n=x.length,y=new Float32Array(n); if(f0<=0) return x;
  const w0=TAU*clamp(f0,10,SR*0.49)/SR, cw=Math.cos(w0), sw=Math.sin(w0);
  let b0=1,b1=0,b2=0,a0=1,a1=0,a2=0; const A=Math.pow(10,g/40), al=sw/(2*q);
  switch(type){
    case 'lp': b0=(1-cw)/2;b1=1-cw;b2=(1-cw)/2;a0=1+al;a1=-2*cw;a2=1-al;break;
    case 'hp': b0=(1+cw)/2;b1=-(1+cw);b2=(1+cw)/2;a0=1+al;a1=-2*cw;a2=1-al;break;
    case 'bp': b0=al;b1=0;b2=-al;a0=1+al;a1=-2*cw;a2=1-al;break;
    case 'peak': b0=1+al*A;b1=-2*cw;b2=1-al*A;a0=1+al/A;a1=-2*cw;a2=1-al/A;break;
  }
  const iB0=b0/a0,iB1=b1/a0,iB2=b2/a0,iA1=a1/a0,iA2=a2/a0;
  let x1=0,x2=0,y1=0,y2=0;
  for(let i=0;i<n;i++){const xi=x[i];const yi=iB0*xi+iB1*x1+iB2*x2-iA1*y1-iA2*y2;y[i]=yi;x2=x1;x1=xi;y2=y1;y1=yi;}
  return y;}
function lp1(x,fc){const n=x.length,y=new Float32Array(n);const a=1-Math.exp(-TAU*clamp(fc,10,SR*0.49)/SR);
  let s=0;for(let i=0;i<n;i++){s+=a*(x[i]-s);y[i]=s;}return y;}
// one-pole smoother over control points
function ctrlSmooth(vals,hz){const a=1-Math.exp(-TAU*hz/SR);const y=new Float32Array(vals.length);let s=vals[0];
  for(let i=0;i<vals.length;i++){s+=a*(vals[i]-s);y[i]=s;}return y;}
// ---------- event / voice placement ----------
// buffers: dry L,R and send L,R (tunnel), send2 L,R (forest)
const dryL=new Float32Array(N), dryR=new Float32Array(N);
const tuL=new Float32Array(N), tuR=new Float32Array(N); // tunnel send
const foL=new Float32Array(N), foR=new Float32Array(N); // forest send
// listener state per sample
const listL=new Float32Array(N), listR=new Float32Array(N), listU=new Float32Array(N), listF=new Float32Array(N);
const indA=new Float32Array(N); // indoor 0..1
function buildListener(){
  const F = (journey?.at)? journey : null;
  // sample every 4 samples then fill by holds
  const step=4; const eye=new Float32Array(N), fwd=new Float32Array(N);
  let indoorAt = (t)=> (t<19.2||t>50.5)?1:0;
  if(F){ try{
    for(let i=0;i<N;i+=step){ const t=i/SR; let f=F.at(t);
      const e=f.eye, fw=f.fwd;
      eye[i]=e[0];eye[i+1]=e[1];eye[i+2]=e[2];
      fwd[i]=fw[0];fwd[i+1]=fw[1];fwd[i+2]=fw[2];
      indA[i]=sat(f.indoor||0);
    }
    // fill gaps
    for(let i=0;i<N;i++){ if(i%step===0) continue; const j=i-i%step;
      eye[i]=eye[j];eye[i+1]=eye[j+1];eye[i+2]=eye[j+2]; fwd[i]=fwd[j];fwd[i+1]=fwd[j+1];fwd[i+2]=fwd[j+2]; indA[i]=indA[j]; }
    // fallback indoor from height/cave
    for(let i=0;i<N;i+=step){ if(!(indA[i]>0||indA[i]<1)){ const t=i/SR; indA[i]=indoorAt(t);} }
    for(let i=0;i<N;i++) if(i%step) indA[i]=indA[i-i%step];
    // listener frame from eye+fwd
    for(let i=0;i<N;i+=3){
      const ex=eye[i],ey=eye[i+1],ez=eye[i+2];
      let fx=fwd[i],fy=fwd[i+1],fz=fwd[i+2]; const fl=Math.hypot(fx,fy,fz)||1; fx/=fl;fy/=fl;fz/=fl;
      // up approx world Y (tiny animal, head pitch small)
      let ux=0,uy=1,uz=0;
      let rx=fy*uz-fz*uy, ry=fz*ux-fx*uz, rz=fx*uy-fy*ux; const rl=Math.hypot(rx,ry,rz)||1; rx/=rl;ry/=rl;rz/=rl;
      ux=ry*fz-rz*fy; uy=rz*fx-rx*fz; uz=rx*fy-ry*fx;
      listL[i]=rx;listL[i+1]=ry;listL[i+2]=rz; listU[i]=ux;listU[i+1]=uy;listU[i+2]=uz; listF[i]=fx;listF[i+1]=fy;listF[i+2]=fz;
    }
    for(let i=0;i<N;i++){ const j=i-i%3; listL[i]=listL[j];listR[i]=listR[j];listU[i]=listU[j];listF[i]=listF[j]; }
    // also store eye for panning
    globalThis.__eye=eye;
  }catch(e){ globalThis.__eye=null; } }
  else { for(let i=0;i<N;i+=3){ listL[i]=1;listU[i+1]=1;listF[i+2]=-1; } for(let i=0;i<N;i++){const j=i-i%3;listL[i]=listL[j];listU[i]=listU[j];listF[i]=listF[j];} globalThis.__eye=null; }
}
buildListener();
function ind(t){ const i=clamp(Math.round(t*SR),0,N-1); return indA[i]; }
function eyeAt(t){ if(!globalThis.__eye) return [0,0,0]; const i=clamp(Math.round(t*SR),0,N-1)*1; const e=globalThis.__eye;
  // eye array is flat per-sample triples only when sampled every step; approximate by indexing
  return [e[i*3]??0,e[i*3+1]??0,e[i*3+2]??0]; }
// place a mono source buffer x (Float32Array) at start sample s0 with pan and distance and indoor
function place(x, s0, {pan=0, gain=1, dist=1, indoor=null, hp=0, lp=0, bp=0, bq=1, peakG=0, revT=1, revF=1}={}){
  if(s0>=N||s0+x.length<=0) return;
  let src=x;
  if(bp) src=biquad(src,'bp',bp,bq,0);
  if(hp) src=biquad(src,'hp',hp,0.707,0);
  if(lp) src=biquad(src,'lp',lp,0.707,0);
  if(peakG) src=biquad(src,'peak',peakG[0],peakG[1],peakG[2]);
  // distance attenuation: 1/(1+d/dref) with tiny-ear reference
  const att = gain/(1+dist*0.16);
  if(att<1e-5) return;
  const i0=Math.max(0,s0), i1=Math.min(N, s0+src.length);
  // pan: -1 left .. 1 right; equal power + head shadow lp by direction
  const c=Math.cos(pan*Math.PI*0.5), s=Math.sin(pan*Math.PI*0.5);
  const gl=c*att, gr=s*att;
  // head shadow: more lp when source to side/behind
  const side=Math.abs(pan); const hs=1-side*0.35;
  let delay=0;
  const useRev = (indoor==null)? ind(s0/SR) : indoor;
  const gT = att*revT*(0.25+0.75*useRev), gF=att*revF*(1.0-0.75*useRev);
  const revL = Math.min(tuL.length, i1);
  for(let i=i0;i<i1;i++){
    const v=src[i-s0]*att;
    const vgl=v*gl, vgr=v*gr;
    dryL[i]+=vgl; dryR[i]+=vgr;
    if(useRev>0.02){ const k=i-s0; const dl=Math.round(k*0.00035*side*SR); // tiny ITD in sends approx
      if(i+dl<tuL.length){ tuL[i+dl]+=v*gT*0.7; tuR[i+dl]+=v*gT*0.7; } }
    if((1-useRev)>0.02){ foL[i]+=v*gF*0.5; foR[i]+=v*gF*0.5; }
  }
}
// stereo place (array L,R already)
function placeSt(xL,xR,s0,{gain=1,indoor=null,revT=1,revF=1,panSpread=0.4}={}){
  if(s0>=N||s0+xL.length<=0) return; const i0=Math.max(0,s0), i1=Math.min(N,s0+xL.length);
  const useRev=(indoor==null)?ind(s0/SR):indoor;
  for(let i=i0;i<i1;i++){ const k=i-s0; dryL[i]+=xL[k]*gain; dryR[i]+=xR[k]*gain;
    tuL[i]+=xL[k]*gain*revT*(0.25+0.75*useRev)*0.4; tuR[i]+=xR[k]*gain*revT*(0.25+0.75*useRev)*0.4;
    foL[i]+=xL[k]*gain*revF*(1-0.75*useRev)*0.3; foR[i]+=xR[k]*gain*revF*(1-0.75*useRev)*0.3; }
}
// ---------- FDN reverb ----------
function fdn(inputL,inputR,{decay=0.35,bright=0.5,boxy=false,early=0.02}){
  const n=inputL.length; const outL=new Float32Array(n), outR=new Float32Array(n);
  const lines=8; const delays=[]; const buf=[]; const idx=new Int32Array(lines);
  const base=[19,29,37,53,71,89,107,131];
  for(let i=0;i<lines;i++){ const d=Math.round(base[i]*(SR/48000)*(boxy?1.0:1.15)*(0.9+0.2*((i*37)%7)/7));
    delays.push(d); buf.push(new Float32Array(d+1)); idx[i]=0; }
  // damping one-pole per line
  const damp=new Float32Array(lines); for(let i=0;i<lines;i++) damp[i]=1-Math.exp(-TAU*(boxy?900:2600)/SR);
  const dLine=new Float32Array(lines);
  const g=Math.pow(10,-3/(decay*SR/delays[0]*delays[0]/1000)); // approx per-line gain
  const lineGain=new Float32Array(lines); for(let i=0;i<lines;i++) lineGain[i]=Math.exp(-6.91*delays[i]/(decay*SR));
  // input matrix and output matrix (Hadamard-ish)
  const M=[[1,-1,1,-1,1,-1,1,-1],[1,1,-1,-1,1,1,-1,-1],[1,1,1,1,-1,-1,-1,-1],[1,-1,-1,1,1,-1,-1,1],
           [1,1,-1,1,-1,-1,1,-1],[1,-1,1,1,-1,1,-1,-1],[1,1,1,-1,-1,-1,1,1],[1,-1,-1,-1,1,1,1,-1]];
  const inGain=0.32;
  for(let i=0;i<n;i++){
    // read
    let sumL=0,sumR=0;
    for(let l=0;l<lines;l++){ const b=buf[l], di=idx[l]; const v=b[di];
      sumL+=v*M[0][l]; sumR+=v*M[1][l]; }
    // feedback
    for(let l=0;l<lines;l++){ const b=buf[l], di=idx[l];
      let fb=0; for(let k=0;k<lines;k++) fb+=M[k+2][l]*(l%2? sumL:sumR);
      fb*=0.125;
      const inpL=inputL[i]*inGain, inpR=inputR[i]*inGain;
      const src=(fb*lineGain[l]+ (inpL+inpR)*0.5*lineGain[l]);
      dLine[l]+=damp[l]*(src-dLine[l]);
      b[di]=dLine[l];
      idx[l]=(di+1)%delays[l];
    }
    // early
    outL[i]=sumL*0.5; outR[i]=sumR*0.5;
  }
  return [outL,outR];
}
// ---------- footsteps surface timbre ----------
function footTick(surface,r){
  const n=Math.round(SR*(surface==='stone'?0.006:surface==='twig'?0.012:surface==='leaf'?0.014:0.009));
  let a=white(n,r);
  if(surface==='soil'){ a=biquad(a,'bp',r.range(2200,3600),1.1,0); a=biquad(a,'lp',4200,0.7,0);
    // crumbly grains
    const g=grainMod(n,r,2600,0.8); for(let i=0;i<n;i++) a[i]*=g[i];
  } else if(surface==='stone'){ a=biquad(a,'bp',r.range(2630,2830),2.2,0); a=biquad(a,'hp',1200,0.7,0);
    a=biquad(a,'peak',4800,1.5,3); }
  else if(surface==='twig'){ // woody knock
    let k=white(n,r); k=biquad(k,'bp',r.range(700,1200),3.5,0);
    let body=white(n,r); body=biquad(body,'lp',900,1.2,0);
    for(let i=0;i<n;i++){ const e=Math.exp(-i/(SR*0.004)); a[i]=k[i]*0.7*e+body[i]*0.5*e; } }
  else { // leaf/litter papery
    a=biquad(a,'bp',r.range(3500,6500),0.9,0);
    const g=grainMod(n,r,5200,0.9); for(let i=0;i<n;i++) a[i]*=g[i];
    a=biquad(a,'hp',1800,0.7,0); }
  // soft body thump 140 Hz
  const th=white(n,r); const th2=biquad(th,'lp',140,1.4,0);
  for(let i=0;i<n;i++){ const e=Math.exp(-i/(SR*0.004)); a[i]+=th2[i]*0.35*e; }
  // click transient envelope
  for(let i=0;i<n;i++){ const t=i/SR; const env=Math.exp(-t/(surface==='soil'?0.0035:0.0022)); a[i]*=env; }
  return a;
}
function surfAt(t){ // 0 soil, stone, twig, leaf windows from contract
  if(t>=23.3&&t<24.4) return 'twig';
  if(t>=26.3&&t<28.3) return 'stone';
  if(t>=28.8&&t<31.0) return 'leaf';
  return 'soil';
}
// ---------- layer 1: underground bed ----------
function bedUnderground(){
  const n=N; const out=new Float32Array(n);
  const r=rng(101);
  // rumble: brown 30-90 Hz breathing
  const br=brown(n,r); const rum=biquad(br,'lp',90,0.7,0); const rum2=biquad(rum,'hp',30,0.7,0);
  // breathing
  for(let i=0;i<n;i++){ const t=i/SR; const br2=0.6+0.4*Math.sin(TAU*0.07*t)+0.15*Math.sin(TAU*0.021*t+1);
    rum2[i]*=br2; }
  const g0=(t)=> (t<19.5?1:0) + (t>50.5?1:0); // windows
  for(let i=0;i<n;i++){ const t=i/SR; let g=0;
    g+= sstepS(0.2,1.2,t)*(1-sstepS(19.0,19.6,t));
    g+= sstepS(50.2,51.0,t)*(1-sstepS(59.2,60.0,t));
    out[i]+=rum2[i]*0.55*g; }
  // faint air movement
  const pn=pink(n,r); const air=biquad(pn,'bp',700,0.6,0); const air2=biquad(air,'bp',1400,1.2,-6);
  for(let i=0;i<n;i++){ const t=i/SR; let g=0;
    g+= sstepS(0.3,1.5,t)*(1-sstepS(19.0,19.6,t));
    g+= sstepS(50.3,51.2,t)*(1-sstepS(59.2,60.0,t));
    out[i]+=air2[i]*0.05*g; }
  // collective scuttle: dense granular ticks 2-7 kHz
  const sc=new Float32Array(n);
  const r2=rng(202);
  let t=0.4;
  while(t<19.2){ const dens=0.5+0.5*Math.sin(TAU*0.11*t); // density mod
    const cnt=Math.floor(20+dens*90);
    for(let k=0;k<cnt;k++){ const tt=t+r2()*0.02; if(tt>19.2) break;
      const s0=Math.round(tt*SR); const nn=Math.round(SR*r2().range(0.0006,0.0022));
      let g=white(nn,r2); g=biquad(g,'bp',r2.range(2000,7000),1.4,0);
      for(let i=0;i<nn;i++){ const e=Math.exp(-i/(SR*0.0008)); g[i]*=e*r2().range(0.01,0.05); }
      // pan random
      const pan=r2()*2-1; const c=Math.cos(pan*Math.PI/2), s=Math.sin(pan*Math.PI/2);
      for(let i=0;i<nn;i++){ const idx=s0+i; if(idx<n){ sc[idx]+=g[i]*0.10*c; } }
    }
    t+=0.02;
  }
  let t2=50.6; const r3=rng(203);
  while(t2<59.6){ const cnt=Math.floor(20+60*r3());
    for(let k=0;k<cnt;k++){ const tt=t2+r3()*0.03; if(tt>59.6) break;
      const s0=Math.round(tt*SR); const nn=Math.round(SR*r3().range(0.0006,0.002));
      let g=white(nn,r3); g=biquad(g,'bp',r3.range(2000,7000),1.4,0);
      for(let i=0;i<nn;i++){ g[i]*=Math.exp(-i/(SR*0.0008))*r3().range(0.01,0.05); }
      const pan=r3()*2-1; const c=Math.cos(pan*Math.PI/2);
      for(let i=0;i<nn;i++){ const idx=s0+i; if(idx<n) sc[idx]+=g[i]*0.10*c; }
    }
    t2+=0.025;
  }
  for(let i=0;i<n;i++) out[i]+=sc[i];
  // sporadic soil trickles
  const r4=rng(303);
  for(let e=0;e<26;e++){ const st=r4().range(0.5,19.0); const s0=Math.round(st*SR); const len=Math.round(SR*r4().range(0.05,0.22));
    let g=white(len,r4); g=biquad(g,'bp',r4.range(1500,4000),1.2,0);
    const g2=grainMod(len,r4,1800,0.85); for(let i=0;i<len;i++) g[i]*=g2[i]*Math.exp(-i/(SR*0.09))*r4().range(0.02,0.06);
    const pan=r4()*2-1, c=Math.cos(pan*Math.PI/2), s=Math.sin(pan*Math.PI/2);
    for(let i=0;i<len;i++){ const idx=s0+i; if(idx<n){ out[idx]+=g[i]*0.6*c; } }
  }
  // place as stereo (mono bed)
  for(let i=0;i<n;i++){ dryL[i]+=out[i]*0.9; dryR[i]+=out[i]*0.9;
    tuL[i]+=out[i]*0.5; tuR[i]+=out[i]*0.5; }
}
// ---------- layer 2: our steps ----------
function ourSteps(){
  let falls=[];
  if(journey?.footfalls) { try{ falls=journey.footfalls(0,60)||[]; }catch(e){ falls=[]; } }
  if(!falls.length && journey?.track){ // derive from gait if possible
    try{ const g=journey.gait; if(g?.footfalls) falls=g.footfalls(0,60)||[]; }catch(e){}
  }
  if(!falls.length){ // fallback: synthesize plausible footfalls from waypoints speed
    const r=rng(404); let t=0;
    while(t<60){ // crude: 3 steps/s when moving
      const moving = !((t>10.2&&t<12.5)||(t>18.45&&t<19.35)||(t>31&&t<32)||(t>36.9&&t<39.6)||(t>42.7&&t<43.6)||(t>55.6&&t<57.4));
      if(moving && t>19.4 && t<50.4){ for(let k=0;k<3;k++){ falls.push({t:t+k*0.008+r()*0.01, leg:(k*2)%6}); } }
      t+=0.33;
    }
  }
  const r=rng(505);
  for(const f of falls){ const t=f.t; if(t<0||t>60) continue;
    const s0=Math.round(t*SR);
    const surf=surfAt(t);
    const leg=f.leg|0; const side=(leg===0||leg===2||leg===4)?-1:1;
    const spd = (journey?.at)? (()=>{try{return clamp(journey.at(t).speed/8,0.2,1.5);}catch(e){return 0.6;}})() : 0.7;
    const x=footTick(surf,r);
    const pan=side*0.55 + (r()*0.2-0.1);
    const g=0.16*clamp(spd,0.3,1.2)*(surf==='soil'?1:surf==='stone'?1.1:surf==='twig'?0.9:0.8);
    place(x,s0,{pan,gain:g,dist:0.3,indoor:ind(t),revT:0.8,revF:0.7});
  }
}
// ---------- layer 3: other ants ----------
function otherAnts(){
  if(!colony?.buildColony) return;
  let C; try{ C=colony.buildColony(); }catch(e){ return; }
  const ants=C?.ants||[]; const r=rng(606);
  const eye = globalThis.__eye;
  function eyeAt2(t){ if(!eye) return [0,0,0]; const i=clamp(Math.round(t*SR),0,N-1); return [eye[i*3]??0,eye[i*3+1]??0,eye[i*3+2]??0]; }
  for(let ai=0; ai<ants.length; ai++){
    const a=ants[ai]; let falls=[];
    try{ if(a.gait?.footfalls) falls=a.gait.footfalls(0,60)||[]; }catch(e){}
    if(!falls.length) continue;
    for(const f of falls){ const t=f.t; if(t<0||t>60) continue;
      let pose=null; try{ pose=C.pose(ai,t,{}); }catch(e){}
      if(!pose||pose.visible===false) continue;
      const p=pose.p; const e=eyeAt2(t); const dx=p[0]-e[0],dy=p[1]-e[1],dz=p[2]-e[2];
      const d=Math.hypot(dx,dy,dz); if(d>45) continue;
      // pan in listener frame
      const li=clamp(Math.round(t*SR),0,N-1);
      const rx=listL[li*3]??1, ry=listL[li*3+1]??0, rz=listL[li*3+2]??0;
      const fx=listF[li*3]??0, fy=listF[li*3+1]??0, fz=listF[li*3+2]??-1;
      const right=(dx*rx+dy*ry+dz*rz)/ (d||1); const fwd=(dx*fx+dy*fy+dz*fz)/(d||1);
      const pan=clamp(right*1.2,-1,1); const dist=d*0.25;
      const s0=Math.round(t*SR); const nn=Math.round(SR*r.range(0.0005,0.0016));
      let g=white(nn,r); g=biquad(g,'bp',r.range(2500,6500),1.6,0);
      for(let i=0;i<nn;i++) g[i]*=Math.exp(-i/(SR*0.0007))*r.range(0.02,0.07);
      place(g,s0,{pan,gain:0.10/(1+dist*0.4),dist:dist*0.5,indoor:ind(t),revT:0.9,revF:0.5});
    }
  }
  // stridulation chirps during antennation + random nursery
  const chirp=(t0,dur,pulseRate,carrier,pan,gain,indoor)=>{ const s0=Math.round(t0*SR); const n=Math.round(SR*dur);
    const np=Math.floor(dur*pulseRate); const out=new Float32Array(n);
    const rr=rng(Math.round(t0*1000)+7);
    for(let k=0;k<np;k++){ const ps=Math.round(k/pulseRate*SR); const pn=Math.round(SR*rr.range(0.0015,0.004));
      let g=white(pn,rr); g=biquad(g,'bp',carrier*rr.range(0.9,1.1),3,0);
      for(let i=0;i<pn;i++){ const e=Math.exp(-i/(SR*0.001)); g[i]*=e; const idx=ps+i; if(idx<n) out[idx]+=g[i]; } }
    // amp env
    for(let i=0;i<n;i++){ const t=i/SR; out[i]*=Math.sin(Math.PI*sat(t/dur))*gain; }
    place(out,s0,{pan,gain:1,dist:0.6,indoor,revT:0.9,revF:0.5});
  };
  // antennation events
  for(const [a,b] of [[42.7,43.5],[55.8,57.0]]){ const rr=rng(Math.round(a*97));
    for(let k=0;k<3;k++){ const t0=a+rr()*(b-a-0.1); chirp(t0, rr().range(0.06,0.14), rr().range(60,90), rr().range(3000,6000), rr()*2-1, 0.05, ind(t0)); } }
  // random nursery chirps 0-10 s
  const rr=rng(707);
  for(let k=0;k<10;k++){ const t0=rr().range(0.5,9.5); chirp(t0, rr().range(0.05,0.12), rr().range(60,90), rr().range(3000,5500), rr()*2-1, 0.03, 1); }
  // wet clicking of nurses (soft)
  for(let k=0;k<14;k++){ const t0=rr().range(0.3,9.8); const s0=Math.round(t0*SR); const nn=Math.round(SR*0.01);
    let g=white(nn,rr); g=biquad(g,'bp',rr.range(900,1600),2.5,0);
    for(let i=0;i<nn;i++) g[i]*=Math.exp(-i/(SR*0.002))*rr.range(0.03,0.08);
    place(g,s0,{pan:rr()*2-1,gain:0.5,dist:0.8,indoor:1,revT:0.9,revF:0.4}); }
}
// ---------- layer 4: digging ----------
function dig(){
  const r=rng(808);
  // scraping 10.3-12.4
  const s0=Math.round(10.3*SR), len=Math.round(SR*2.1);
  let sc=white(len,r); sc=biquad(sc,'bp',2600,0.9,0); sc=biquad(sc,'lp',6000,0.7,0);
  const gm=grainMod(len,r,1400,0.85);
  for(let i=0;i<len;i++){ const t=i/SR; const env=sstepS(0,0.08,t)*(1-sstepS(1.8,2.1,t));
    sc[i]*=gm[i]*env*0.16; }
  // slight movement
  for(let i=0;i<len;i++){ const t=i/SR; sc[i]*=0.7+0.3*Math.sin(TAU*3.1*t); }
  place(sc,s0,{pan:0.1,gain:1,dist:0.4,indoor:1,revT:1,revF:0.4});
  // two bites: crunch clusters
  const crunch=(t0,pan,gain)=>{ const s0=Math.round(t0*SR); const n=Math.round(SR*0.16);
    const out=new Float32Array(n); const rr=rng(Math.round(t0*1000));
    const cnt=30+Math.floor(rr()*30);
    for(let k=0;k<cnt;k++){ const st=Math.round(rr()*SR*0.13); const nn=Math.round(SR*rr().range(0.0008,0.003));
      let g=white(nn,rr); g=biquad(g,'bp',rr.range(1500,6000),1.2,0);
      for(let i=0;i<nn;i++){ g[i]*=Math.exp(-i/(SR*0.0012))*rr.range(0.05,0.16); const idx=st+i; if(idx<n) out[idx]+=g[i]; } }
    for(let i=0;i<n;i++){ const t=i/SR; out[i]*=Math.exp(-t/0.05)*gain; }
    place(out,s0,{pan,gain:1,dist:0.35,indoor:1,revT:1,revF:0.4}); };
  crunch(ev('DIG_BITE1',10.75),0.15,1.0);
  crunch(ev('DIG_BITE1',10.75)+0.55,-0.1,0.8);
  // tearing pull 11.0-11.3
  { const s0=Math.round(11.0*SR); const n=Math.round(SR*0.3); let g=white(n,r);
    g=biquad(g,'bp',900,1.4,0); const gm=grainMod(n,r,900,0.7);
    for(let i=0;i<n;i++){ const t=i/SR; g[i]*=gm[i]*Math.sin(Math.PI*sat(t/0.3))*0.12; }
    place(g,s0,{pan:0,gain:1,dist:0.4,indoor:1,revT:1,revF:0.4}); }
  // CLUMP_FREE crumbling + grains raining
  { const t0=ev('CLUMP_FREE',11.95); const s0=Math.round(t0*SR); const n=Math.round(SR*0.9);
    const out=new Float32Array(n); const rr=rng(909);
    for(let k=0;k<140;k++){ const st=Math.round(Math.pow(rr(),1.6)*SR*0.8); const nn=Math.round(SR*rr().range(0.0006,0.0025));
      let g=white(nn,rr); g=biquad(g,'bp',rr.range(2000,7000),1.5,0);
      for(let i=0;i<nn;i++){ g[i]*=Math.exp(-i/(SR*0.001))*rr.range(0.03,0.1); const idx=st+i; if(idx<n) out[idx]+=g[i]; } }
    for(let i=0;i<n;i++){ const t=i/SR; out[i]*=Math.exp(-t/0.35); }
    place(out,s0,{pan:0.05,gain:1,dist:0.4,indoor:1,revT:1,revF:0.4}); }
  // CLUMP_DROP 18.85 thud + trickle
  { const t0=ev('CLUMP_DROP',18.85); const s0=Math.round(t0*SR);
    let th=white(Math.round(SR*0.12),r); th=biquad(th,'lp',180,1.2,0);
    for(let i=0;i<th.length;i++) th[i]*=Math.exp(-i/(SR*0.03))*0.5;
    place(th,s0,{pan:0,gain:1,dist:0.3,indoor:1,revT:1,revF:0.5});
    const n=Math.round(SR*0.6); const out=new Float32Array(n); const rr=rng(111);
    for(let k=0;k<60;k++){ const st=Math.round(rr()*SR*0.4); const nn=Math.round(SR*rr().range(0.0008,0.003));
      let g=white(nn,rr); g=biquad(g,'bp',rr.range(1800,5000),1.3,0);
      for(let i=0;i<nn;i++){ g[i]*=Math.exp(-i/(SR*0.0015))*rr.range(0.03,0.09); const idx=st+i; if(idx<n) out[idx]+=g[i]; } }
    for(let i=0;i<n;i++) out[i]*=Math.exp(-i/(SR*0.25));
    place(out,s0,{pan:0,gain:0.8,dist:0.4,indoor:1,revT:1,revF:0.4}); }
  // two presses (soft)
  for(const t0 of [18.45,19.0]){ const s0=Math.round(t0*SR); let g=white(Math.round(SR*0.08),r);
    g=biquad(g,'lp',300,1.1,0); for(let i=0;i<g.length;i++) g[i]*=Math.exp(-i/(SR*0.02))*0.25;
    place(g,s0,{pan:0,gain:1,dist:0.35,indoor:1,revT:1,revF:0.5}); }
}
// ---------- layer 5: outside ----------
function outside(){
  const r=rng(1212);
  const s0=Math.round(19.2*SR), len=Math.round(SR*31.6), n=len;
  // breeze: pink noise slow gusts 200-2500
  const pn=pink(n,r); let br=biquad(pn,'lp',2500,0.5,0); br=biquad(br,'hp',200,0.6,0);
  for(let i=0;i<n;i++){ const t=i/SR+19.2; const gust=0.5+0.5*Math.sin(TAU*0.09*t+1.3)+0.25*Math.sin(TAU*0.031*t);
    br[i]*=clamp(gust,0,1.4); }
  // rustle: papery grains 2-9 kHz following gusts
  const ru=new Float32Array(n); const rr=rng(1313);
  let t=0;
  while(t<31.6){ const tt=19.2+t; const gust=0.5+0.5*Math.sin(TAU*0.09*tt+1.3)+0.25*Math.sin(TAU*0.031*tt);
    const cnt=Math.floor(3+gust*22);
    for(let k=0;k<cnt;k++){ const st=Math.round((t+rr()*0.04)*SR); const nn=Math.round(SR*rr().range(0.001,0.006));
      let g=white(nn,rr); g=biquad(g,'bp',rr.range(2000,9000),0.9,0);
      for(let i=0;i<nn;i++){ g[i]*=Math.exp(-i/(SR*0.002))*rr.range(0.02,0.09); const idx=st+i; if(idx<n) ru[idx]+=g[i]; } }
    t+=0.04;
  }
  // distant crickets/grasshoppers: several voices 4-7 kHz pulsed chirps far L/R low
  const cri=new Float32Array(n);
  for(let v=0;v<5;v++){ const vr=rng(1400+v); const pan=vr()<0.5?-1:1; const c=Math.cos(pan*Math.PI/2), s=Math.sin(pan*Math.PI/2);
    let t=vr().range(0,3); const rate=vr().range(2.5,5);
    while(t<31.6){ const st=Math.round(t*SR); const dur=vr().range(0.08,0.2); const nn=Math.round(SR*dur);
      const carrier=vr().range(4000,7000); const pulses=Math.floor(dur*vr().range(20,40));
      for(let k=0;k<pulses;k++){ const ps=st+Math.round(k/pulses*nn); const pn2=Math.round(SR*0.002);
        let g=white(pn2,vr); g=biquad(g,'bp',carrier*vr.range(0.95,1.05),4,0);
        for(let i=0;i<pn2;i++){ g[i]*=Math.exp(-i/(SR*0.0008))*vr.range(0.01,0.04); const idx=ps+i;
          if(idx<n){ cri[idx]+=g[i]*c*0.7; } } }
      t+=1/rate*(0.7+0.6*vr()); }
  }
  // distant birds: very faint high chirps
  const bird=new Float32Array(n);
  for(let v=0;v<4;v++){ const vr=rng(1500+v); const pan=vr()<0.5?-0.8:0.8; const c=Math.cos(pan*Math.PI/2), s=Math.sin(pan*Math.PI/2);
    let t=vr().range(0,20);
    while(t<31){ const st=Math.round(t*SR); const dur=vr().range(0.05,0.14); const nn=Math.round(SR*dur);
      const f0=vr().range(5000,8000), f1=f0*vr.range(0.8,1.3);
      for(let i=0;i<nn;i++){ const ph=TAU*(f0+(f1-f0)*i/nn)*i/SR; const env=Math.sin(Math.PI*i/nn);
        const val=Math.sin(ph)*env*vr.range(0.004,0.012); const idx=st+i; if(idx<n){ bird[idx]+=val*c; } }
      t+=vr().range(3,9); } }
  // bee/fly passing L->R 22.6-24.6 sawtooth-ish 190-230 doppler
  { const t0=22.6,t1=24.6,dur=t1-t0; const nn=Math.round(SR*dur); const out=new Float32Array(nn);
    let ph=0; for(let i=0;i<nn;i++){ const u=i/nn; const f=lerp(230,190,u); ph+=TAU*f/SR;
      // sawtooth-ish with harmonics
      let v=0; for(let h=1;h<=6;h++) v+=Math.sin(ph*h)/h;
      const bell=Math.sin(Math.PI*u); const wob=1+0.06*Math.sin(TAU*7*i/SR);
      out[i]=v*0.12*bell*wob; }
    // pan sweep + doppler amp
    for(let i=0;i<nn;i++){ const u=i/nn; const pan=lerp(-1,1,u); const c=Math.cos(pan*Math.PI/2), s=Math.sin(pan*Math.PI/2);
      const idx=s0+Math.round(dur*0+ i); if(idx<n){ /*placeholder*/ } }
    // place with moving pan by rendering L/R manually
    for(let i=0;i<nn;i++){ const u=i/nn; const pan=lerp(-1,1,u); const c=Math.cos(pan*Math.PI/2), s=Math.sin(pan*Math.PI/2);
      const idx=s0+i; if(idx<N){ dryL[idx]+=out[i]*c*0.5; dryR[idx]+=out[i]*s*0.5; } }
  }
  // gnat at 33.6
  { const t0=33.6; const s0g=Math.round(t0*SR); const nn=Math.round(SR*0.5); const out=new Float32Array(nn);
    let ph=0; for(let i=0;i<nn;i++){ const f=210+30*Math.sin(TAU*9*i/SR); ph+=TAU*f/SR;
      out[i]=Math.sin(ph)*0.05*Math.sin(Math.PI*i/nn); }
    for(let i=0;i<nn;i++){ const pan=0.3; const c=Math.cos(pan*Math.PI/2), s=Math.sin(pan*Math.PI/2);
      const idx=s0g+i; if(idx<N){ dryL[idx]+=out[i]*c; dryR[idx]+=out[i]*s; } } }
  // falling leaf dry tap at 26.6
  { const s0l=Math.round(26.6*SR); let g=white(Math.round(SR*0.05),r);
    g=biquad(g,'bp',3200,1.1,0); for(let i=0;i<g.length;i++) g[i]*=Math.exp(-i/(SR*0.006))*0.14;
    place(g,s0l,{pan:0.2,gain:1,dist:0.5,indoor:0,revT:0.4,revF:0.8}); }
  // under arch leaf 28.9-30.6: muffle + close rustle
  // (handled by outdoor closing filter at mix; add close rustle here)
  { const s0a=Math.round(28.9*SR); const nn=Math.round(SR*1.7); const out=new Float32Array(nn); const rr2=rng(1616);
    let t=0; while(t<1.7){ const st=Math.round(t*SR); const n2=Math.round(SR*rr2.range(0.002,0.008));
      let g=white(n2,rr2); g=biquad(g,'bp',rr2.range(2500,8000),0.9,0);
      for(let i=0;i<n2;i++){ g[i]*=Math.exp(-i/(SR*0.002))*rr2.range(0.05,0.14); const idx=st+i; if(idx<nn) out[idx]+=g[i]; }
      t+=rr2().range(0.02,0.08); }
    for(let i=0;i<nn;i++){ const idx=s0a+i; if(idx<N){ dryL[idx]+=out[i]*0.6; dryR[idx]+=out[i]*0.6; } } }
  // outdoor window gain: open at 19.5-20.6, close at 50.4
  for(let i=0;i<n;i++){ const tt=19.2+i/SR;
    let g=sstepS(19.5,20.6,tt)*(1-sstepS(49.8,50.4,tt));
    const v=(br[i]*0.5+ru[i]*0.5+cri[i]*0.5+bird[i]*0.5)*g;
    const idx=s0+i; if(idx<N){ dryL[idx]+=v*0.9; dryR[idx]+=v*0.9;
      foL[idx]+=v*0.4; foR[idx]+=v*0.4; } }
  // closing: outdoor sound low-pass 12k->500 within 1.2 s and fade as muffled daylight until 53
  // apply a dedicated closing bus
  const c0=Math.round(50.4*SR), cl=Math.round(SR*2.6);
  const clL=new Float32Array(cl), clR=new Float32Array(cl);
  for(let i=0;i<cl;i++){ const idx=c0+i; if(idx<N){ clL[i]=dryL[idx]; clR[i]=dryR[idx]; } }
  let cLp=biquad(clL,'lp',12000,0.7,0); let cRp=biquad(clR,'lp',12000,0.7,0);
  for(let i=0;i<cl;i++){ const t=i/SR; const fc=lerp(12000,500,sstepS(0,1.2,t));
    // one-pole per-sample lp with time-varying fc
    const a=1-Math.exp(-TAU*fc/SR); // approximate via static per chunk is fine; do simple
  }
  // simpler: two static stages crossfaded
  const openL=biquad(clL,'lp',12000,0.7,0), openR=biquad(clR,'lp',12000,0.7,0);
  const shutL=biquad(clL,'lp',500,0.7,0), shutR=biquad(clR,'lp',500,0.7,0);
  for(let i=0;i<cl;i++){ const t=i/SR; const w=sstepS(0,1.2,t); const fade=1-sstepS(0.4,2.6,t);
    const idx=c0+i; if(idx<N){ dryL[idx]=(openL[i]*(1-w)+shutL[i]*w)*fade; dryR[idx]=(openR[i]*(1-w)+shutR[i]*w)*fade; } }
}
// ---------- layer 6: bread ----------
function bread(){
  const r=rng(1717);
  // antenna taps 37-37.7
  for(let k=0;k<5;k++){ const t0=37.05+k*0.12+r()*0.05; const s0=Math.round(t0*SR);
    const nn=Math.round(SR*0.01); let g=white(nn,r); g=biquad(g,'bp',r.range(1800,3500),2,0);
    for(let i=0;i<nn;i++) g[i]*=Math.exp(-i/(SR*0.0015))*r.range(0.05,0.1);
    place(g,s0,{pan:r()*0.6-0.3,gain:0.7,dist:0.35,indoor:0,revT:0.4,revF:0.8}); }
  // bite crunches: crisp dry crumb crackle 1.5-8 kHz
  const crunch=(t0,gain)=>{ const s0=Math.round(t0*SR); const n=Math.round(SR*0.28);
    const out=new Float32Array(n); const rr=rng(Math.round(t0*1000)+3);
    const cnt=120+Math.floor(rr()*120);
    for(let k=0;k<cnt;k++){ const st=Math.round(Math.pow(rr(),1.4)*SR*0.24); const nn=Math.round(SR*rr.range(0.0005,0.0022));
      let g=white(nn,rr); g=biquad(g,'bp',rr.range(1500,8000),1.0,0);
      for(let i=0;i<nn;i++){ g[i]*=Math.exp(-i/(SR*0.0009))*rr.range(0.04,0.14); const idx=st+i; if(idx<n) out[idx]+=g[i]; } }
    for(let i=0;i<n;i++){ const t=i/SR; out[i]*=Math.exp(-t/0.07)*gain; }
    place(out,s0,{pan:0.05,gain:1,dist:0.3,indoor:0,revT:0.4,revF:0.8}); };
  crunch(ev('BREAD_BITE1',37.7),1.0);
  crunch(38.3,0.9);
  // spongy tear 39.1
  { const s0=Math.round(ev('BREAD_FREE',39.1)*SR); const n=Math.round(SR*0.4);
    let g=white(n,r); g=biquad(g,'bp',700,0.9,0); g=biquad(g,'lp',2500,0.7,0);
    const gm=grainMod(n,r,600,0.6);
    for(let i=0;i<n;i++){ const t=i/SR; g[i]*=gm[i]*Math.sin(Math.PI*sat(t/0.4))*0.14; }
    place(g,s0,{pan:0,gain:1,dist:0.35,indoor:0,revT:0.4,revF:0.8}); }
  // bread touch
  { const s0=Math.round(ev('BREAD_TOUCH',37.0)*SR); let g=white(Math.round(SR*0.04),r);
    g=biquad(g,'bp',2400,1.5,0); for(let i=0;i<g.length;i++) g[i]*=Math.exp(-i/(SR*0.004))*0.1;
    place(g,s0,{pan:0,gain:1,dist:0.35,indoor:0,revT:0.4,revF:0.8}); }
}
// ---------- layer 7: crew 44-47.5 from left ----------
function crew(){
  const r=rng(1818);
  const s0=Math.round(44*SR), n=Math.round(SR*3.5);
  // dragging/scraping
  let sc=white(n,r); sc=biquad(sc,'bp',1400,0.8,0); sc=biquad(sc,'lp',4000,0.7,0);
  const gm=grainMod(n,r,700,0.8);
  for(let i=0;i<n;i++){ const t=i/SR; const env=sstepS(0,0.2,t)*(1-sstepS(3.1,3.5,t));
    sc[i]*=gm[i]*env*0.1; }
  // many feet
  const feet=new Float32Array(n); const rr=rng(1919);
  for(let k=0;k<260;k++){ const st=Math.round(rr()*n); const nn=Math.round(SR*rr.range(0.0006,0.002));
    let g=white(nn,rr); g=biquad(g,'bp',rr.range(2000,6000),1.4,0);
    for(let i=0;i<nn;i++){ g[i]*=Math.exp(-i/(SR*0.0009))*rr.range(0.02,0.07); const idx=st+i; if(idx<n) feet[idx]+=g[i]; } }
  for(let i=0;i<n;i++){ const v=(sc[i]+feet[i]*0.7)*0.8; const idx=s0+i;
    if(idx<N){ const pan=-0.7; const c=Math.cos((pan+1)*Math.PI/4), s=Math.sin((pan+1)*Math.PI/4);
      dryL[idx]+=v*c; dryR[idx]+=v*s; tuL[idx]+=v*0.4*c; tuR[idx]+=v*0.4*s; } }
}
// ---------- render all ----------
bedUnderground();
ourSteps();
otherAnts();
dig();
outside();
bread();
crew();
// ---------- reverb ----------
// tunnel send -> fdn tunnel
const tR=fdn(tuL,tuR,{decay:0.35,bright:0.5,boxy:true});
// forest send -> fdn forest
const fR=fdn(foL,foR,{decay:0.12,bright:1.0,boxy:false});
for(let i=0;i<N;i++){ const w=indA[i];
  dryL[i]+=tR[0][i]*0.5*w + fR[0][i]*0.35*(1-w);
  dryR[i]+=tR[1][i]*0.5*w + fR[1][i]*0.35*(1-w);
}
// ---------- fades, DC block ----------
for(let i=0;i<N;i++){ const t=i/SR;
  let g=1; g*=sstepS(0,0.3,t); g*=1-sstepS(59.4,60.0,t);
  dryL[i]*=g; dryR[i]*=g;
}
// DC block
function dcblock(x){ let y=new Float32Array(x.length); let s=0; const a=1-Math.exp(-TAU*8/SR);
  let xs=0; for(let i=0;i<x.length;i++){ xs+=a*(x[i]-xs); y[i]=xs; } return y; }
const Lf=dcblock(dryL), Rf=dcblock(dryR);
// ---------- K-weighted loudness ----------
function kWeight(x){ // stage1 high shelf + stage2 high pass (BSMF approximations)
  let y=biquad(x,'peak',1681,0.7,4.0); y=biquad(y,'hp',38,0.5,0); return y; }
function meanSq(x){ let s=0; for(let i=0;i<x.length;i++) s+=x[i]*x[i]; return s/x.length; }
const KwL=kWeight(Lf), KwR=kWeight(Rf);
const loudness = 10*Math.log10( (meanSq(KwL)+meanSq(KwR))*0.5 + 1e-12 ) - 0.691;
// normalise to -20 LUFS
const target=-20; const gainDb=target-loudness; const gLin=Math.pow(10,gainDb/20);
for(let i=0;i<N;i++){ Lf[i]*=gLin; Rf[i]*=gLin; }
// soft limiter to -1.5 dBFS
const ceil=Math.pow(10,-1.5/20);
function softLimit(x){ for(let i=0;i<x.length;i++){ const v=x[i];
  if(Math.abs(v)>ceil){ x[i]=Math.sign(v)*(ceil + (Math.abs(v)-ceil)*0.15); } } return x; }
softLimit(Lf); softLimit(Rf);
// hard clip safety
for(let i=0;i<N;i++){ Lf[i]=clamp(Lf[i],-1,1); Rf[i]=clamp(Rf[i],-1,1); }
// final peak
let peak=0; for(let i=0;i<N;i++){ peak=Math.max(peak,Math.abs(Lf[i]),Math.abs(Rf[i])); }
// ---------- WAV ----------
function writeWav(file){ const bytes=44+N*4; const b=Buffer.alloc(bytes);
  b.write('RIFF',0); b.writeUInt32LE(bytes-8,4); b.write('WAVE',8); b.write('fmt ',12);
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(2,22); b.writeUInt32LE(SR,24);
  b.writeUInt32LE(SR*4,28); b.writeUInt16LE(4,32); b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(N*4,40);
  let o=44; for(let i=0;i<N;i++){ const l=Math.round(clamp(Lf[i],-1,1)*32767), r=Math.round(clamp(Rf[i],-1,1)*32767);
    b.writeInt16LE(l,o); b.writeInt16LE(r,o+2); o+=4; }
  fs.writeFileSync(file,b); }
const out=process.argv[2]||'out.wav';
writeWav(out);
// ---------- report ----------
console.log('file',out,'samples',N,'dur',DUR);
console.log('RMS per 5 s (dBFS):');
for(let s=0;s<60;s+=5){ const a=Math.round(s*SR), b2=Math.round((s+5)*SR);
  let sum=0,c=0; for(let i=a;i<b2;i++){ sum+=Lf[i]*Lf[i]+Rf[i]*Rf[i]; c+=2; }
  const rms=Math.sqrt(sum/c); console.log(` ${s.toString().padStart(2)}-${(s+5).toString().padStart(2)}s  ${(20*Math.log10(rms+1e-12)).toFixed(1)}`); }
const loud2 = 10*Math.log10((meanSq(kWeight(Lf))+meanSq(kWeight(Rf)))*0.5+1e-12)-0.691;
console.log('final peak dBFS', (20*Math.log10(peak+1e-12)).toFixed(2), 'loudness LUFS', loud2.toFixed(1));
