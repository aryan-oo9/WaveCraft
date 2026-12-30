export type CafeSection = 'intro'|'verse'|'chorus'|'bridge'|'inst'|'outro';
export type SpatialMode = 'off'|'wide'|'4d'|'8d';
export type QualityTier = 'balanced'|'high';
export type RainIntensity = 'light'|'steady'|'heavy';
export type AtmospherePreset = 'auto'|'soft'|'dense';
export type RecipeMood = 'original'|'lofi_slowed'|'nightcore_fast'|'phonk_bass';
export interface AudioEnergyFrame { overall:number; bass:number; mid:number; high:number; bins?:Float32Array|number[]; beat?:number; stereoPan?:number }
export interface TimedLyricLine { id?:number|string; text:string; startTime:number; endTime:number; section?:CafeSection }
export interface LyricCue { currentLine?:string; nextLine?:string; progress?:number; currentTime?:number; upcomingLines?:TimedLyricLine[] }
export interface CafeTrackContext { bpm?:number; playbackRate?:number; reverbMix?:number; bassBoost?:number; recipeMood?:RecipeMood; progress?:number; reactivity?:number }

// fog, rain, street, lamp, steam, cool
const SECTIONS: Record<CafeSection, number[]> = {
  intro:[1,.55,.75,.8,.6,0], verse:[.85,.8,.95,.95,.85,0], chorus:[.7,1,1.2,1.1,1,0],
  bridge:[1.1,.55,.7,.65,.55,1], inst:[.6,.9,1,.9,.8,0], outro:[.9,.35,.65,.65,.45,.3] };
// shadow rgb, warm rgb, cool rgb, tail rgb, mist, speed, slant
const MOODS: Record<RecipeMood, number[]> = {
  original:      [.024,.043,.102, 1,.62,.27, .25,.7,.8, 1,.32,.26, 1,1,0],
  lofi_slowed:   [.063,.043,.031, 1,.68,.26, .55,.5,.35, .9,.35,.2, 1.2,.7,0],
  nightcore_fast:[.031,.024,.11,  1,.66,.3,  .1,.85,1, 1,.15,.7, .75,1.4,.12],
  phonk_bass:    [.016,.024,.05,  .65,.62,.66, .25,.45,.65, .8,.02,.1, 1.1,.9,0] };

export interface DirectorInput { energy:AudioEnergyFrame; isPlaying:boolean; spatial:SpatialMode; section:CafeSection;
  rain:RainIntensity; atmosphere:AtmospherePreset; traffic:boolean; reduced:boolean; cue?:LyricCue|null; lyrics:boolean; preview:boolean; track?:CafeTrackContext }

export function createDirector() {
  return { sec:[...SECTIONS.verse], mood:[...MOODS.original], bass:0, mid:0, overall:0, pan:0, speed:0, rainT:0, steamT:0,
    carP:-1, carDir:1, carRed:0, carWait:18+Math.random()*17,
    text:'', next:'', key:'', reveal:0, fade:0, nextA:0, clock:0, lastCue:-1, age:0, lastLine:'', lineAge:0 };
}
export type DirectorState = ReturnType<typeof createDirector>;
export const passCar = (s:DirectorState) => { s.carP=0; s.carDir=s.pan<0||Math.random()<.5?1:-1; s.carRed=Math.random()<.5?1:0; s.carWait=18+Math.random()*17; };
const clamp = (v:number) => Math.min(1, Math.max(0, v));
const ease = (a:number, b:number, dt:number, tau:number) => a+(b-a)*(1-Math.exp(-dt/tau));

export function stepDirector(s:DirectorState, dt:number, i:DirectorInput) {
  const sec=SECTIONS[i.section], mood=MOODS[i.track?.recipeMood??'original'], rate=Math.max(.25,i.track?.playbackRate??1);
  s.sec=s.sec.map((v,k)=>ease(v,sec[k],dt,1.1));
  s.mood=s.mood.map((v,k)=>ease(v,mood[k],dt,.7));
  const on=i.isPlaying?1:0, e=i.energy, react=i.track?.reactivity??1;
  s.bass=ease(s.bass,e.bass*on*react,dt,.12); s.mid=ease(s.mid,e.mid*on*react,dt,.24); s.overall=ease(s.overall,e.overall*on*react,dt,.4);
  s.pan=ease(s.pan,i.spatial==='4d'||i.spatial==='8d'?e.stereoPan??0:0,dt,.7);
  s.speed=ease(s.speed,i.reduced?0:on,dt,.5);
  const tempo=Math.min(1.5,Math.max(.7,(i.track?.bpm??100)/100))*rate;
  s.rainT+=dt*s.speed*tempo*s.mood[13]*(i.rain==='heavy'?1.2:i.rain==='light'?.8:1);
  if(!i.reduced) s.steamT+=dt*(i.isPlaying?.7+s.overall*.6:.2);
  if(!i.traffic||i.reduced) s.carP=-1;
  else {
    if(s.carP>=0){ s.carP+=dt*s.speed/4.8; if(s.carP>1) s.carP=-1; }
    else if(i.isPlaying){ s.carWait-=dt*(i.section==='bridge'?.5:1); if(s.carWait<=0) passCar(s); }
  }
  stepLyrics(s,dt,i,rate);
}

function stepLyrics(s:DirectorState, dt:number, i:DirectorInput, rate:number) {
  const c=i.cue, t=c?.currentTime;
  if(t!==undefined && t!==s.lastCue){ s.clock=t; s.lastCue=t; s.age=0; }
  else if(i.isPlaying && (s.age+=dt)<.5) s.clock+=dt*rate;
  let text='', next='', key='', reveal=1, fade=1;
  const lines=c?.upcomingLines;
  if(lines?.length && t!==undefined){
    const n=lines.findIndex(l=>s.clock>=l.startTime&&s.clock<l.endTime);
    if(n>=0){
      const l=lines[n], nl=lines[n+1], el=(s.clock-l.startTime)/rate, dur=Math.max(.4,(l.endTime-l.startTime)/rate);
      const writeDur=Math.min(4.5,Math.max(1.2,dur*.65));
      text=l.text; key=String(l.id??l.startTime);
      reveal=clamp(el/writeDur); fade=clamp((dur-el)/.35);
      if(nl && (nl.startTime-l.endTime<=4 || nl.startTime-s.clock<=3.5)) next=nl.text;
    }
  } else if(c?.currentLine){
    if(c.currentLine!==s.lastLine){ s.lastLine=c.currentLine; s.lineAge=0; }
    else if(i.isPlaying){ s.lineAge+=dt; }
    const p=c.progress??.5; text=key=c.currentLine; next=c.nextLine??'';
    reveal=clamp(s.lineAge/1.8); fade=clamp((1-p)/.08);
  } else {
    s.lastLine=''; s.lineAge=0;
  }
  const show=i.lyrics && i.section!=='inst' && !!text;
  if(show){ s.text=text; s.key=key; s.next=i.preview?next:''; s.reveal=i.reduced?1:reveal; }
  s.fade=ease(s.fade,show?fade:0,dt,i.reduced?.25:.08);
  s.nextA=ease(s.nextA,show&&s.next?.5:0,dt,.2);
}
