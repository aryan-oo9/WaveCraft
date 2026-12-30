import { useEffect, useRef, type MutableRefObject } from 'react';
import { createDirector, stepDirector, passCar, type AudioEnergyFrame, type SpatialMode, type CafeSection, type QualityTier,
  type RainIntensity, type AtmospherePreset, type LyricCue, type CafeTrackContext } from './cafeDirector';
import { computeLayout, drawBase, drawLive, type Layout } from './cafeInterior';

export interface RainyCafeProps {
  energyRef: MutableRefObject<AudioEnergyFrame>; isPlaying: boolean; accentColor?: string; spatialMode: SpatialMode;
  section?: CafeSection; quality?: QualityTier; showLyrics?: boolean; nextLinePreview?: boolean; lyricCue?: LyricCue|null;
  rainIntensity?: RainIntensity; showCafeSill?: boolean; showTraffic?: boolean; showInteriorReflections?: boolean;
  atmosphere?: AtmospherePreset; reducedMotion?: boolean; trackContext?: CafeTrackContext; className?: string;
}

const VS='attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const FS=`precision highp float;
uniform vec2 uRes; uniform vec3 uBounds; uniform vec4 uWin,uBox,uLy,uAmt; uniform vec3 uCar,uShadow,uWarm,uCool,uTail;
uniform float uTime,uRainT,uBass,uPan,uSlant,uHigh,uRefl,uRtl,uSplitY; uniform sampler2D uLyric,uWipe;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
float rect(vec2 p,vec2 a,vec2 b,float s){vec2 v=smoothstep(a-s,a+s,p)*(1.-smoothstep(b-s,b+s,p));return v.x*v.y;}
vec3 street(vec2 p,float blur,float asp){
  float s=.002+blur*.018; float road=smoothstep(.60,.64,p.y);
  vec3 c=mix(uShadow*.65,uShadow*1.9,smoothstep(0.,.6,p.y));
  for(int k=0;k<2;k++){float fk=float(k),n=9.+fk*6.,x=p.x*n+fk*3.7,top=.25+fk*.12+h(vec2(floor(x),fk))*.18;
    float m=smoothstep(top-s,top+s,p.y); c=mix(c,uShadow*(.85-fk*.3),m);
    vec2 g=vec2(x*5.,p.y*38.); float lit=step(.86,h(floor(g)+fk));
    c+=m*lit*mix(uWarm,uCool,step(.75,h(floor(g).yx)))*rect(fract(g),vec2(.25),vec2(.7),.1+blur*.4)*.28;}
  float cafe=rect(p,vec2(.12,.39),vec2(.36,.61),s);
  vec3 in_=uWarm*(.75-.9*abs(p.y-.48));
  in_*=1.-.6*(1.-smoothstep(.003,.006+s,abs(fract((p.x-.12)*12.5)-.5)*.08));
  float sil=0.; for(int k=0;k<2;k++){vec2 q=(p-vec2(.19+.1*float(k),.55))*vec2(asp,1.);
    sil=max(sil,1.-smoothstep(.022-s,.022+s,length(q))); sil=max(sil,rect(q,vec2(-.032,.018),vec2(.032,.08),s));}
  c=mix(c,in_*(1.-.8*sil),cafe);
  c=mix(c,uWarm*.22,rect(p,vec2(.11,.36),vec2(.37,.39),s));
  c+=uWarm*.22*exp(-length((p-vec2(.24,.5))*vec2(4.,6.)));
  vec2 rp=p; rp.x+=sin(p.y*160.+uTime*1.4)*(.0015+uBass*.006);
  vec3 rc=uShadow*.55+uWarm*.4*rect(rp,vec2(.13,.60),vec2(.35,1.),.02+s)*exp(-max(0.,p.y-.62)*5.)*(.7+.3*sin(p.y*90.));
  c=mix(c,rc,road);
  c+=(uWarm*.14+uShadow*.35)*exp(-pow((p.y-.62)*28.,2.));
  for(int i=0;i<12;i++){ if(uHigh<.5&&i>=8)break; float f=float(i);
    vec2 o=vec2(fract(.07+f*.618),.4+h(vec2(f,3.))*.18);
    vec3 col=mod(f,4.)<2.?uWarm:(mod(f,4.)<3.?uCool:uTail);
    float r=mix(.008,.03,blur)*(.7+h(vec2(f,9.))*.7)*(1.+uBass*.08);
    float dx=(rp.x-o.x)*asp/(r*.9);
    vec3 rBokeh=col*exp(-dx*dx)*exp(-max(0.,p.y-.62)*4.5)*(.2+.14*sin(p.y*120.+f*4.));
    float d=length((p-o)*vec2(asp,1.));
    vec3 sBokeh=col*(1.-smoothstep(r*(1.-.2-blur*.6),r*1.15,d))*mix(.75,.4,blur);
    c+=mix(sBokeh,rBokeh,road);}
  if(uCar.z>.5){vec3 col=mix(vec3(1.,.91,.75),uTail,uCar.y);
    for(int k=0;k<2;k++){vec2 q=(p-vec2(uCar.x+float(k)*.055,.61))*vec2(asp,1.); c+=col*exp(-length(q)/(.012+blur*.025))*.8;}
    c+=col*.3*exp(-abs(p.x-uCar.x-.028)*9.)*exp(-abs(p.y-.72)*9.);}
  return c*uAmt.z;
}
// xy normal, z drop, w wet trail
vec4 drops(vec2 q,vec2 cell,float speed,float seed,float dens,float merge){
  vec2 g=q/cell; float col=floor(g.x)+seed; g.y-=uRainT*speed*(.6+h(vec2(col,1.)))+h(vec2(col,2.))*9.;
  vec2 id=vec2(floor(g.x)+seed,floor(g.y)),f=fract(g)-.5; float n=h(id); if(n>dens)return vec4(0.);
  float x=(h(id+7.)-.5)*.4+sin(g.y*6.+n*20.)*.07;
  vec2 d=vec2(f.x-x,f.y-.2)*cell; float r=cell.x*(.12+.06*h(id+3.));
  float m=fract(uRainT*.12+n*5.); r*=1.+.25*merge*step(.75,m);
  vec2 e=d; if(e.y<0.)e.y*=.68; vec2 nm=e/r; float mask=1.-smoothstep(.82,1.,length(nm));
  if(merge>.5&&m<.75){vec2 a=(d+vec2(0.,cell.y*.34*(1.-m/.75)))/(r*.6); float sm=1.-smoothstep(.82,1.,length(a)); if(sm>mask){mask=sm;nm=a;}}
  float tr=(1.-smoothstep(r*.3,r*.7,abs(d.x)))*step(d.y,0.)*smoothstep(-cell.y*.7,0.,d.y);
  return vec4(nm*mask,mask,tr);
}
void main(){
  vec2 uv=vec2(gl_FragCoord.x/uRes.x,1.-gl_FragCoord.y/uRes.y), size=uWin.zw-uWin.xy, p=(uv-uWin.xy)/size;
  float asp=size.x*uRes.x/(size.y*uRes.y);
  vec2 q=vec2(p.x*asp,p.y); q.x-=q.y*(uPan*.08+uSlant);
  vec4 a=drops(q,vec2(.062,.17),.55,11.,.6*uAmt.y,0.), b=drops(q,vec2(.13,.33),.2,47.,.55*uAmt.y,1.);
  vec4 d=b.z>a.z?b:a; float trail=max(a.w,b.w);
  vec2 lu=(uv-uBox.xy)/uBox.zw; float inBox=step(0.,lu.x)*step(lu.x,1.)*step(0.,lu.y)*step(lu.y,1.);
  vec4 tx=texture2D(uLyric,lu)*inBox;
  float lo=uBounds.x, hi=uBounds.y;
  float lineCenterY=uLy.w>1.5?(lu.y<uSplitY?uSplitY*.55:(uSplitY+uBounds.z)*.5):.39;
  float slant=(lu.y-lineCenterY)*.22+(noise(lu*26.)-.5)*.03;
  float x=lu.x+slant;
  if(uRtl>.5){x=(1.-lu.x)+slant;lo=1.-uBounds.y;hi=1.-uBounds.x;}
  float pLine=uLy.w>1.5?(lu.y<uSplitY?clamp(uLy.x*2.,0.,1.):(lu.y>uBounds.z?clamp((uLy.x-.85)/.15,0.,1.):clamp((uLy.x-.5)*2.,0.,1.))):uLy.x;
  float edge=mix(lo-.06,hi+.07,pLine), sw=1.-smoothstep(edge-.06,edge,x);
  float activeSweep=step(.01,pLine)*(1.-step(.99,pLine));
  float glint=activeSweep*exp(-pow((x-edge)*28.,2.))*tx.r;
  float fresh=smoothstep(edge-.08,edge-.01,x)*sw*activeSweep;
  float lineReveal=uLy.w>1.5?(uLy.x<.5?clamp(uLy.x*2.,0.,1.):clamp((uLy.x-.5)*2.,0.,1.)):uLy.x;
  float activeCenterY=uLy.w>1.5?(uLy.x<.5?uSplitY*.55:(uSplitY+uBounds.z)*.5):.39;
  float tipEdge=mix(lo-.06,hi+.07,lineReveal);
  float tipX=uRtl>.5?(1.-tipEdge):tipEdge;
  float tipY=activeCenterY+sin(tipEdge*42.)*.055;
  vec2 tipDiff=(lu-vec2(tipX,tipY))*vec2(uBox.z*uRes.x/max(1.,uBox.w*uRes.y),1.);
  float tipFade=smoothstep(0.,.08,lineReveal)*(1.-smoothstep(.92,1.,lineReveal))*uLy.y;
  float tipGlow=inBox*tipFade*exp(-dot(tipDiff,tipDiff)*1800.);
  float stroke=tx.r*sw*uLy.y, next=tx.g*uLy.z, halo=tx.b*uLy.y;
  float ed=min(min(p.x,1.-p.x)*asp,min(p.y,1.-p.y));
  float wipe=texture2D(uWipe,uv).r;
  float fog=clamp(uAmt.x*(.55+.45*smoothstep(.3,0.,ed)),0.,1.);
  fog*=(1.-halo*.6)*(1.-wipe*.9)*(1.-trail*.75)*(1.-stroke*.92)*(1.-tipGlow*.65);
  vec3 c=street(p,fog,asp);
  c=mix(c,uShadow*1.6+vec3(.02,.028,.05),fog*.38);
  c+=fog*step(.93,h(floor(q*110.)))*(1.-smoothstep(.1,.4,length(fract(q*110.)-.5)))*.14;
  c*=1.+stroke*.25;
  if(d.z>0.){float k=1.-.65*step(.2,stroke);
    vec3 in_=street(p-d.xy*vec2(.032,.052)*k,.05,asp)*1.45+uWarm*.08+vec3(.04,.06,.1);
    float spec=pow(max(dot(d.xy,normalize(vec2(-.5,-.85))),0.),4.5);
    in_+=spec*(uWarm*.7+.25+uCar.z*.2)*.55;
    in_+=smoothstep(.65,.95,d.y)*.18*(uWarm*.7+vec3(.12,.16,.24));
    in_*=1.-.18*smoothstep(.45,1.,d.y);
    c=mix(c,in_,d.z*k);}
  c*=1.-halo*.3*(1.-stroke);
  vec2 px=vec2(2.5/1024.,2.5/384.);
  float nb=min(texture2D(uLyric,lu+px).r,texture2D(uLyric,lu-px).r)*sw*uLy.y;
  c=mix(c,vec3(1.,.95,.86),stroke*.68+next*.65);
  c+=clamp(stroke-nb,0.,1.)*uWarm*(.55+fresh*.35);
  c+=fresh*tx.r*uLy.y*uWarm*.14;
  c+=glint*uLy.y*(uWarm*.55+vec3(.18,.15,.1));
  c+=tipGlow*(uWarm*.28+vec3(.06,.05,.04));
  if(uRefl>.5){c+=uWarm*uAmt.w*.11*exp(-length((p-vec2(.86-uPan*.03,.2))*vec2(9.,7.)));
    c+=uWarm*.035*smoothstep(.86,1.,p.y)*uAmt.w;}
  c=c/(1.+c*.18)*1.1;
  gl_FragColor=vec4(c+(h(uv*uRes)-.5)/255.,1.);
}`;

const FONT='"Kalam","Segoe Print","Bradley Hand","Noto Sans Devanagari","Noto Sans Gurmukhi","Noto Nastaliq Urdu",cursive';
const RTL=/[\u0590-\u08FF]/;
function wrap(g:CanvasRenderingContext2D,text:string,max:number){
  const out=['']; for(const w of text.split(/\s+/)){ const n=(out[out.length-1]+' '+w).trim(); if(g.measureText(n).width>max&&out[out.length-1]) out.push(w); else out[out.length-1]=n; }
  return out;
}
function paintMask(g:CanvasRenderingContext2D,text:string,next:string):[number,number,number,number,number]{
  g.globalCompositeOperation='source-over'; g.fillStyle='#000'; g.fillRect(0,0,1024,384);
  g.globalCompositeOperation='lighter'; g.textAlign='center'; g.textBaseline='middle';
  let size=76, lines:string[]=[];
  do{ g.font=`600 ${size}px ${FONT}`; lines=wrap(g,text,920); size-=6; }while(lines.length>2&&size>34);
  size+=6; const lh=size*1.52, y0=150-(lines.length-1)*lh/2, w=Math.min(940,Math.max(...lines.map(l=>g.measureText(l).width)));
  for(let i=0;i<9;i++){
    g.save(); g.translate(512+Math.sin(i*2.3)*w*.3,150+Math.cos(i*3.1)*22); g.scale(Math.max(1.4,w/300),1);
    const r=g.createRadialGradient(0,0,20,0,0,115+(i%3)*14); r.addColorStop(0,'rgba(0,0,255,.45)'); r.addColorStop(1,'rgba(0,0,255,0)');
    g.fillStyle=r; g.fillRect(-200,-200,400,400); g.restore();
  }
  g.fillStyle=g.strokeStyle='#f00'; g.shadowColor='#f00'; g.shadowBlur=2; g.lineCap='round';
  lines.forEach((l,i)=>g.fillText(l,512,y0+i*lh,940));
  let splitY=150/384;
  if(lines.length>=2){
    const m1=g.measureText(lines[0]), m2=g.measureText(lines[1]);
    const d1=m1.actualBoundingBoxDescent||size*.35, a2=m2.actualBoundingBoxAscent||size*.75;
    splitY=((y0+d1)+(y0+lh-a2))*.5/384;
  }
  const uy=y0+(lines.length-1)*lh+size*.78; g.lineWidth=3; g.beginPath(); g.moveTo(512-w*.38,uy+3); g.quadraticCurveTo(512,uy-5,512+w*.4,uy); g.stroke();
  g.fillStyle='#0f0'; g.shadowBlur=0; g.font=`400 36px ${FONT}`;
  if(next) g.fillText(next,512,Math.min(362,uy+48),900);
  return [(512-w/2)/1024,(512+w/2)/1024,lines.length,(uy-6)/384,splitY];
}

export default function RainyCafeVisualizer(props: RainyCafeProps){
  const host=useRef<HTMLDivElement>(null), live=useRef(props), sr=useRef<HTMLDivElement>(null);
  live.current=props;
  useEffect(()=>{
    const el=host.current!;
    const make=()=>{ const c=document.createElement('canvas'); c.style.cssText='position:absolute;inset:0;width:100%;height:100%'; el.appendChild(c); return c; };
    const glC=make(), baseC=make(), liveC=make();
    const gl=glC.getContext('webgl',{antialias:false,alpha:false,depth:false,stencil:false,powerPreference:'high-performance'});
    if(!gl){ el.textContent='This scene needs WebGL, which this browser has turned off or does not support.'; return; }
    const prog=gl.createProgram()!;
    const shaders=([[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,FS]] as const).map(([type,src])=>{
      const s=gl.createShader(type)!; gl.shaderSource(s,src); gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
      gl.attachShader(prog,s); return s; });
    gl.linkProgram(prog); gl.useProgram(prog);
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const loc=gl.getAttribLocation(prog,'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
    const cache:Record<string,WebGLUniformLocation|null>={};
    const U=(n:string)=>n in cache?cache[n]:(cache[n]=gl.getUniformLocation(prog,n));
    const canvas2d=(w:number,h:number)=>{ const c=document.createElement('canvas'); c.width=w; c.height=h; const g=c.getContext('2d')!; g.fillStyle='#000'; g.fillRect(0,0,w,h); return {c,g}; };
    const mask=canvas2d(1024,384), wipe=canvas2d(192,108);
    const upload=(unit:number,c:HTMLCanvasElement)=>{ gl.activeTexture(gl.TEXTURE0+unit); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,c); };
    const textures=[mask,wipe].map((m,unit)=>{
      const t=gl.createTexture(); gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,t);
      for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); upload(unit,m.c); return t; });
    gl.uniform1i(U('uLyric'),0); gl.uniform1i(U('uWipe'),1);

    const d=createDirector(), b2=baseC.getContext('2d')!, l2=liveC.getContext('2d')!;
    let L:Layout, key='', painted='', bounds:[number,number,number,number,number]=[.2,.8,1,.65,150/384], raf=0, last=performance.now();
    let dim=1, dimTarget=1, hover=false, hidden=false, wipeLeft=0, prev:{x:number,y:number}|null=null, baseDim=-1;
    const frame=(now:number)=>{
      raf=requestAnimationFrame(frame);
      const P=live.current, dt=Math.min(.05,(now-last)/1000); last=now;
      const W=el.clientWidth, H=el.clientHeight; if(!W||!H) return;
      const sill=P.showCafeSill??true, high=P.quality==='high', reduced=!!P.reducedMotion;
      const k=[W,H,sill,high,devicePixelRatio].join();
      if(k!==key){ key=k; L=computeLayout(W,H,sill);
        const dpr=Math.min(devicePixelRatio,high?1.5:1.25);
        for(const c of [glC,baseC,liveC]){ c.width=Math.round(W*dpr); c.height=Math.round(H*dpr); }
        b2.setTransform(dpr,0,0,dpr,0,0); l2.setTransform(dpr,0,0,dpr,0,0); gl.viewport(0,0,glC.width,glC.height); baseDim=-1; }
      const section=P.section??'verse', rain=P.rainIntensity??'steady', atmo=P.atmosphere??'auto';
      stepDirector(d,dt,{energy:P.energyRef.current,isPlaying:P.isPlaying,spatial:P.spatialMode,section,rain,atmosphere:atmo,
        traffic:P.showTraffic??true,reduced,cue:P.lyricCue,lyrics:(P.showLyrics??true)&&!hidden,preview:P.nextLinePreview??true,track:P.trackContext});
      dim+=(dimTarget-dim)*Math.min(1,dt*5);
      if(Math.abs(dim-baseDim)>.04){ drawBase(b2,L,dim); baseDim=dim; }
      drawLive(l2,L,d,dim,hover);
      const text=d.text+'\n'+d.next;
      if(d.text&&text!==painted){ painted=text; bounds=paintMask(mask.g,d.text,d.next); upload(0,mask.c); if(sr.current) sr.current.textContent=d.text; }
      if(wipeLeft>0){ wipeLeft-=dt; wipe.g.fillStyle=`rgba(0,0,0,${wipeLeft<=0||reduced?1:dt*.8})`; wipe.g.fillRect(0,0,192,108); upload(1,wipe.c); }
      const m=d.mood, f=(n:string,v:number)=>gl.uniform1f(U(n),v);
      gl.uniform2f(U('uRes'),glC.width,glC.height); gl.uniform3f(U('uBounds'),bounds[0],bounds[1],bounds[3]);
      gl.uniform4f(U('uWin'),L.l/W,L.t/H,L.r/W,L.b/H);
      gl.uniform4f(U('uBox'),L.lyric.x/W,L.lyric.y/H,L.lyric.w/W,L.lyric.h/H);
      gl.uniform4f(U('uLy'),d.reveal,d.fade,d.nextA,bounds[2]);
      gl.uniform4f(U('uAmt'), d.sec[0]*m[12]*(atmo==='soft'?.65:atmo==='dense'?1.3:1),
        d.sec[1]*(rain==='light'?.55:rain==='heavy'?1.45:1),
        d.sec[2]*(1+(d.overall-.4)*.12)*(P.spatialMode==='wide'?1.06:1), dim*d.sec[3]*(1+(d.mid-.4)*.22));
      const cool=d.sec[5];
      gl.uniform3f(U('uShadow'),m[0]*(1-cool*.2),m[1],m[2]*(1+cool*.25));
      gl.uniform3f(U('uWarm'),m[3],m[4],m[5]); gl.uniform3f(U('uCool'),m[6],m[7],m[8]); gl.uniform3f(U('uTail'),m[9],m[10],m[11]);
      gl.uniform3f(U('uCar'),d.carDir>0?-.25+d.carP*1.5:1.25-d.carP*1.5,d.carRed,d.carP>=0?1:0);
      f('uTime',reduced?0:d.rainT); f('uRainT',d.rainT); f('uBass',reduced?0:d.bass); f('uPan',d.pan); f('uSlant',m[14]);
      f('uHigh',high?1:0); f('uRefl',(P.showInteriorReflections??true)?1:0); f('uRtl',RTL.test(d.text)?1:0); f('uSplitY',bounds[4]);
      gl.drawArrays(gl.TRIANGLES,0,3);
    };
    raf=requestAnimationFrame(frame);
    const at=(e:MouseEvent)=>{ const r=el.getBoundingClientRect(); return {x:e.clientX-r.left,y:e.clientY-r.top}; };
    const inGlass=(p:{x:number,y:number})=>!!L&&p.x>L.l&&p.x<L.r&&p.y>L.t&&p.y<L.b;
    const onLamp=(p:{x:number,y:number})=>!!L&&L.sill&&Math.hypot(p.x-L.lamp.x,p.y-L.lamp.y)<55*L.s;
    const move=(e:PointerEvent)=>{
      const p=at(e); hover=!!L&&L.sill&&Math.hypot(p.x-L.mug.x,p.y-L.mug.y+30*L.s)<55*L.s; el.style.cursor=onLamp(p)?'pointer':'default';
      if(!inGlass(p)||live.current.reducedMotion){ prev=null; return; }
      const q={x:p.x/L.W*192,y:p.y/L.H*108}, from=prev??q, n=Math.ceil(Math.hypot(q.x-from.x,q.y-from.y)/3)||1; prev=q;
      for(let i=1;i<=n;i++){ const x=from.x+(q.x-from.x)*i/n, y=from.y+(q.y-from.y)*i/n, r=wipe.g.createRadialGradient(x,y,1,x,y,7);
        r.addColorStop(0,'rgba(255,255,255,.8)'); r.addColorStop(1,'rgba(255,255,255,0)'); wipe.g.fillStyle=r; wipe.g.fillRect(x-7,y-7,14,14); }
      wipeLeft=4.5;
    };
    const leave=()=>{ prev=null; hover=false; };
    const click=(e:MouseEvent)=>{ if(onLamp(at(e))) dimTarget=dimTarget<1?1:.4; };
    const dbl=(e:MouseEvent)=>{ const p=at(e); if(inGlass(p)&&!onLamp(p)) hidden=!hidden; };
    const car=()=>{ if(!live.current.reducedMotion&&(live.current.showTraffic??true)) passCar(d); };
    el.addEventListener('pointermove',move); el.addEventListener('pointerleave',leave); el.addEventListener('click',click);
    el.addEventListener('dblclick',dbl); el.addEventListener('cafe:traffic',car);
    return ()=>{
      cancelAnimationFrame(raf);
      el.removeEventListener('pointermove',move); el.removeEventListener('pointerleave',leave); el.removeEventListener('click',click);
      el.removeEventListener('dblclick',dbl); el.removeEventListener('cafe:traffic',car);
      textures.forEach(t=>gl.deleteTexture(t)); gl.deleteBuffer(buf); shaders.forEach(s=>gl.deleteShader(s)); gl.deleteProgram(prog);
      gl.getExtension('WEBGL_lose_context')?.loseContext(); glC.remove(); baseC.remove(); liveC.remove();
    };
  },[]);
  return (<div className={props.className} style={{position:'relative',width:'100%',height:'100%',overflow:'hidden',background:'#050814',touchAction:'none'}}>
    <div ref={host} data-cafe style={{position:'absolute',inset:0}}/>
    <div ref={sr} aria-live="polite" style={{position:'absolute',width:1,height:1,overflow:'hidden',clipPath:'inset(50%)'}}/>
  </div>);
}
