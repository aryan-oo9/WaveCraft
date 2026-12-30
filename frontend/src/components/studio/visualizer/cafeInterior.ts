import type { DirectorState } from './cafeDirector';
const cl=(v:number,a:number,b:number)=>Math.min(b,Math.max(a,v));
export function computeLayout(W:number,H:number,sill:boolean){
  const side=sill?cl(W*.055,24,96):0, top=sill?cl(H*.065,22,68):0, bot=sill?cl(H*.125,64,130):0;
  const l=side, r=W-side, t=top, b=H-bot, ww=r-l, wh=b-t, s=cl(Math.min(ww,H)/720,.6,1.3);
  const lw=ww*.72, lh=lw*.375;
  return { W,H,sill,side,l,r,t,b,s,
    lamp:{ x:r-cl(ww*.11,56,140), y:t+cl(wh*.17,52,135) },
    mug:{ x:r-cl(ww*.12,58,155), y:b-18*s },
    lyric:{ x:l+(ww-lw)/2, y:t+wh*.48-lh/2, w:lw, h:lh } };
}
export type Layout = ReturnType<typeof computeLayout>;
type C = CanvasRenderingContext2D;
const box=(g:C,x:number,y:number,w:number,h:number,c:string|CanvasGradient)=>{ g.fillStyle=c; g.fillRect(x,y,w,h); };
const oval=(g:C,x:number,y:number,rx:number,ry:number,c:string,a=0)=>{ g.fillStyle=c; g.beginPath(); g.ellipse(x,y,rx,ry,a,0,7); g.fill(); };
const poly=(g:C,c:string,p:number[])=>{ g.fillStyle=c; g.beginPath(); g.moveTo(p[0],p[1]); for(let i=2;i<p.length;i+=2) g.lineTo(p[i],p[i+1]); g.fill(); };

export function drawBase(g:C,L:Layout,dim:number){
  g.clearRect(0,0,L.W,L.H); if(!L.sill) return;
  const {W,H,l,r,t,b,s,lamp,mug}=L;
  const wood=g.createLinearGradient(0,0,W,H); wood.addColorStop(0,'#1a0f0b'); wood.addColorStop(.6,'#2a180f'); wood.addColorStop(1,'#170d09');
  box(g,0,0,W,t,wood); box(g,0,t,l,b-t,wood); box(g,r,t,W-r,b-t,wood); box(g,0,b,W,H-b,wood);
  for(let i=0;i<26;i++) box(g,(i*137)%W*.3,b+6+(i*29)%Math.max(1,H-b-8),W*(.35+(i%5)*.1),1,'rgba(150,92,52,.14)');
  box(g,l,b,r-l,3,`rgba(255,170,90,${.5*dim})`); box(g,r,t,2,b-t,`rgba(255,170,90,${.45*dim})`); box(g,l-1,t,1,b-t,'rgba(255,170,90,.15)');
  // ivy
  for(let i=0;i<34;i++){
    const u=i/34, along=i%2===0;
    const x=l+(along?u*150*s:8*s+Math.sin(i*2.1)*9*s), y=t+(along?6*s+Math.sin(i*1.7)*10*s:u*210*s);
    oval(g,x,y,10*s*(1-u*.4),6*s*(1-u*.4),i%3?'#12301f':'#1d442a',Math.sin(i*5));
  }
  // lamp
  const {x,y}=lamp;
  g.strokeStyle='#0c0a0a'; g.lineWidth=2*s; g.beginPath(); g.moveTo(x,0); g.lineTo(x,y-30*s); g.stroke();
  g.fillStyle='#17131a'; g.beginPath(); g.ellipse(x,y,46*s,34*s,0,Math.PI,0); g.fill();
  box(g,x-46*s,y-1,92*s,3*s,`rgba(255,176,88,${.9*dim})`);
  oval(g,x,y+13*s,11*s,14*s,`rgba(255,190,100,${.35+.6*dim})`);
  oval(g,x,y+13*s,3*s,6*s,'#fff2c8');
  // books
  [['#3a1e22',0,150],['#1d2a3a',9,128]].forEach(([c,_up,w],k)=>{
    const bw=(w as number)*s, by=b-(k?18:9)*s; box(g,mug.x-bw/2+k*5*s,by,bw,10*s,c as string); box(g,mug.x-bw/2+k*5*s,by+3*s,bw,2*s,'rgba(230,205,170,.35)');
  });
  // mug
  const mw=58*s, mh=62*s, mx=mug.x-mw/2, my=mug.y-mh;
  g.strokeStyle='#cdbda4'; g.lineWidth=7*s; g.beginPath(); g.arc(mx+mw,my+mh*.45,14*s,-1.5,1.5); g.stroke();
  const cer=g.createLinearGradient(mx,0,mx+mw,0); cer.addColorStop(0,'#8d8175'); cer.addColorStop(.75,'#e9dcc4'); cer.addColorStop(1,'#ffdcae');
  poly(g,cer as unknown as string,[mx,my,mx+mw,my,mx+mw-4*s,mug.y,mx+4*s,mug.y]);
  oval(g,mug.x,my,mw/2,6*s,'#f0e4cc'); oval(g,mug.x,my,mw/2-4*s,4*s,'#2b170e');
  g.fillStyle='#4a362a'; g.font=`600 ${17*s}px Georgia,serif`; g.textAlign='center'; g.fillText('WC',mug.x,my+mh*.6);
  if(L.side>=48){
    g.save(); g.translate(r+L.side/2,t+(b-t)*.52); g.rotate(.06); const p=L.side*.7;
    box(g,-p/2,-p*.6,p,p*1.2,'#d9ccb2'); box(g,-p*.42,-p*.52,p*.84,p*.82,'#27243a'); oval(g,0,-p*.1,p*.14,p*.14,'#e59a52');
    box(g,-p*.18,-p*.68,p*.36,p*.14,'rgba(235,220,180,.55)'); g.restore();
  }
}

export function drawLive(g:C,L:Layout,d:DirectorState,dim:number,hover:boolean){
  const {s,lamp,mug}=L, R=150*s, top=mug.y-62*s;
  g.clearRect(lamp.x-R-8,lamp.y+13*s-R-8,(R+8)*2,(R+8)*2);
  g.clearRect(mug.x-84*s,top-205*s,168*s,220*s);
  if(!L.sill) return;
  const breath=dim*d.sec[3]*(1+(d.mid-.4)*.22);
  g.globalCompositeOperation='lighter';
  for(const [rad,a] of [[R,.14],[R*.35,.3]]){
    const gr=g.createRadialGradient(lamp.x,lamp.y+13*s,0,lamp.x,lamp.y+13*s,rad);
    gr.addColorStop(0,`rgba(255,158,68,${a*breath})`); gr.addColorStop(1,'rgba(255,158,68,0)');
    box(g,lamp.x-rad,lamp.y+13*s-rad,rad*2,rad*2,gr);
  }
  g.globalCompositeOperation='source-over';
  g.lineCap='round';
  for(let k=0;k<3;k++){
    const x=mug.x+(k-1)*12*s, T=d.steamT+k*2.1, h=(130+k*20)*s*d.sec[4]+20*s;
    const a=Math.sin(T*1.3)*18*s, c=Math.sin(T*.8+2)*24*s+d.pan*30*s;
    const gr=g.createLinearGradient(0,top,0,top-h);
    gr.addColorStop(0,'rgba(255,232,204,0)'); gr.addColorStop(.2,`rgba(255,232,204,${hover?.3:.19})`); gr.addColorStop(1,'rgba(255,232,204,0)');
    g.strokeStyle=gr;
    for(const w of [hover?14:11,5]){ g.lineWidth=w*s; g.beginPath(); g.moveTo(x,top-4*s); g.bezierCurveTo(x+a,top-h*.35,x-a+c*.4,top-h*.65,x+c,top-h); g.stroke(); }
  }
  g.strokeStyle=`rgba(255,190,110,${.35*breath})`; g.lineWidth=1.5*s; g.beginPath(); g.ellipse(mug.x,top,29*s,6*s,0,0,7); g.stroke();
}
