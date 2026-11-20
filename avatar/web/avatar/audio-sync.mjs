import {buildTimeline} from './poses.mjs?v=7';

export function buildSyncedTimeline(payload){
  const base=buildTimeline(payload.target),spans=payload.phoneTimings;
  if(!Array.isArray(spans)||spans.length!==payload.target.phones.length||!Number.isFinite(payload.duration)||payload.duration<=0)throw new Error('음성과 음소 시간표가 맞지 않습니다.');
  for(const [i,p]of spans.entries()){
    if(p.phone!==payload.target.phones[i]||!Number.isFinite(p.start)||!Number.isFinite(p.end)||p.start<0||p.end<=p.start||p.end>payload.duration+.001||(i&&p.start<spans[i-1].end-.001))throw new Error('음소 시간표에 잘못된 재생 구간이 있습니다.');
  }
  const events=base.events.map(e=>{
    const span=spans[e.phoneIndex],parts=base.events.filter(p=>p.phoneIndex===e.phoneIndex);
    const start=parts[0].start,end=parts.at(-1).end;
    const map=t=>span.start+(t-start)/(end-start)*(span.end-span.start);
    return {...e,start:map(e.start),end:map(e.end),timingInferred:span.inferred};
  });
  const syllables=base.syllables.map(s=>{
    const group=events.filter(e=>e.syllable===s.index);
    return {...s,start:group[0].start,end:group.at(-1).end};
  });
  return {events,syllables,duration:payload.duration,text:payload.target.text};
}

// Audio.currentTime is the ONLY playback clock, including muted preview.
export function createAudioTransport({audio=new Audio(),onState=()=>{}}={}){
  let generation=0,ready=false,loadingCancel=null;
  audio.preload='auto';audio.preservesPitch=true;
  audio.addEventListener('error',()=>{if(ready)onState('error','음성 파일을 재생하지 못했습니다. 다시 재생해 주세요.');});
  async function load(url){
    stop();const id=generation;onState('loading','음성 파일 불러오는 중…');
    await new Promise((resolve,reject)=>{
      let timer;
      const clean=()=>{clearTimeout(timer);audio.removeEventListener('loadedmetadata',loaded);audio.removeEventListener('error',failed);loadingCancel=null;};
      const loaded=()=>{clean();if(id!==generation){reject(new Error('cancelled'));return;}ready=true;resolve();};
      const failed=()=>{clean();reject(new Error('음성 파일을 불러오지 못했습니다.'));};
      loadingCancel=()=>{clean();reject(new Error('cancelled'));};
      audio.addEventListener('loadedmetadata',loaded);audio.addEventListener('error',failed);
      timer=setTimeout(failed,15000);audio.src=url;audio.load();
    });
  }
  async function play(){
    if(!ready)return false;
    const id=generation;
    try{await audio.play();if(id!==generation)return false;onState('playing','음성 시간에 맞춰 재생 중');return true;}
    catch(error){if(id!==generation)return false;onState('error','재생 버튼을 다시 눌러 음성을 시작해 주세요.');return false;}
  }
  function pause(){audio.pause();if(ready)onState('paused','음성·입모양 일시정지');}
  function stop(){generation++;loadingCancel?.();ready=false;audio.pause();audio.removeAttribute('src');audio.load();}
  function seek(time){if(ready)audio.currentTime=Math.max(0,Math.min(audio.duration,time));}
  function rate(value){audio.playbackRate=Math.max(.25,Math.min(2,Number(value)||1));}
  function mute(value){audio.muted=Boolean(value);}
  return {load,play,pause,stop,seek,rate,mute,get time(){return ready?audio.currentTime:0;},get duration(){return ready?audio.duration:0;},get ended(){return audio.ended;},get paused(){return audio.paused;},get ready(){return ready;}};
}
