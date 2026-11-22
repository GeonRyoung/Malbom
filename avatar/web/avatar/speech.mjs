// Browser/OS TTS. Timing is independent of the avatar's estimated phoneme timing.
export function createSpeech({synth=globalThis.speechSynthesis,Utterance=globalThis.SpeechSynthesisUtterance,onStatus=()=>{},onVoices=()=>{}}={}){
  let current=null,generation=0,paused=false,watchdog=null;
  const supported=Boolean(synth&&Utterance);
  const clearWatchdog=()=>{if(watchdog!==null){clearTimeout(watchdog);watchdog=null;}};
  const voices=()=>supported?synth.getVoices().filter(v=>/^ko(?:[-_]|$)/i.test(v.lang)).sort((a,b)=>Number(b.localService)-Number(a.localService)||Number(b.default)-Number(a.default)):[];
  const refreshVoices=()=>{
    onVoices(voices());
    if(!supported)onStatus('unavailable','이 브라우저에서는 음성 읽기를 지원하지 않아요. Chrome 또는 Edge에서 열어 주세요.');
  };
  function cancel(){
    generation++;clearWatchdog();current=null;paused=false;
    if(supported){synth.cancel();if(synth.paused)synth.resume();}
    if(supported)onStatus('idle','한국어 음성 준비됨');
    else onStatus('unavailable','이 브라우저에서는 음성 읽기를 지원하지 않아요. Chrome 또는 Edge에서 열어 주세요.');
  }
  function speak(text,{rate=1,voiceURI=''}={}){
    cancel();
    if(!supported){refreshVoices();return false;}
    if(!text.trim())return false;
    const id=generation,utterance=new Utterance(text);
    const available=voices();const selected=available.find(v=>v.voiceURI===voiceURI)||available[0];
    if(selected)utterance.voice=selected;
    utterance.lang=selected?.lang||'ko-KR';utterance.rate=Math.max(.1,Math.min(10,Number(rate)||1));utterance.volume=1;
    current=utterance;
    utterance.onstart=()=>{if(id!==generation)return;clearWatchdog();onStatus(paused?'paused':'speaking',paused?'음성 일시정지':'한국어 음성 재생 중');};
    utterance.onend=()=>{if(id!==generation)return;clearWatchdog();current=null;paused=false;onStatus('ended','음성 재생 완료');};
    utterance.onerror=event=>{
      if(id!==generation)return;clearWatchdog();current=null;paused=false;
      const message=event.error==='not-allowed'?'음성만 듣기 버튼을 눌러 음성을 시작해 주세요.':
        ['language-unavailable','voice-unavailable','synthesis-unavailable'].includes(event.error)?'한국어 음성을 사용할 수 없어요. 다른 한국어 목소리를 선택하거나 Windows 한국어 음성 설치를 확인해 주세요.':'음성을 재생하지 못했어요. 음성만 듣기를 다시 눌러 주세요.';
      onStatus('error',message);
    };
    onStatus('pending','음성 준비 중…');
    watchdog=setTimeout(()=>{
      if(id!==generation||!current)return;
      cancel();onStatus('error','음성 시작이 지연되고 있어요. 음성만 듣기를 다시 눌러 주세요.');
    },12000);
    try{synth.speak(utterance);}catch(error){utterance.onerror({error:error.name});}
    return true;
  }
  function pause(){if(current&&!paused){paused=true;synth.pause();onStatus('paused','음성 일시정지');}}
  function resume(){if(current&&paused){paused=false;synth.resume();onStatus('speaking','한국어 음성 재생 중');}}
  synth?.addEventListener?.('voiceschanged',refreshVoices);
  return {supported,refreshVoices,speak,cancel,pause,resume,get busy(){return current!==null;},get paused(){return paused;},
    dispose(){cancel();synth?.removeEventListener?.('voiceschanged',refreshVoices);}};
}
