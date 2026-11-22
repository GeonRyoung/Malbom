// Category-based Korean articulation calibrated to this mesh, not clinical ground truth.
const tongue=name=>({['ko_tongue_'+name]:1});
const vowel=(label,sub,weights,name,description)=>({label,sub,weights,tongueWeights:tongue(name),description,contact:false});
export const POSES={
  neutral:{label:'편안한 입',description:'입술과 혀에 힘을 빼고 쉬어요.',weights:{},tongueWeights:tongue('rest'),contact:false},
  A:vowel('ㅏ','아',{viseme_aa:1},'A','턱을 내리고 입을 벌려요. 혀는 입안 아래쪽에 두어요.'),
  EO:vowel('ㅓ','어',{viseme_aa:.66,viseme_E:.06},'EO','입술을 둥글게 하지 않아요. 혀의 뒤쪽을 ㅏ보다 조금 높여요.'),
  O:vowel('ㅗ','오',{viseme_O:1,mouthPucker:.3,mouthFunnel:.1},'O','입술을 둥글게 모아요. 혀의 뒤쪽을 높이되 ㅜ보다 낮게 두어요.'),
  U:vowel('ㅜ','우',{viseme_O:.75,viseme_U:.25,mouthPucker:.6,mouthFunnel:.15},'U','입술을 둥글고 좁게 모아요. 혀의 뒤쪽을 입천장 가까이 높여요.'),
  EU:vowel('ㅡ','으',{jawOpen:.11,mouthStretchLeft:.07,mouthStretchRight:.07},'EU','입술은 둥글게 하지 않고 좁게 벌려요. 혀의 몸통을 높여요.'),
  I:vowel('ㅣ','이',{viseme_I:.9},'I','혀의 앞쪽을 입천장 가까이 높여요. 입술을 둥글게 모으지 않아요.'),
  E:vowel('ㅔ','에',{viseme_E:.82},'E','혀의 앞쪽을 ㅣ보다 낮게 두고 입을 조금 더 벌려요.'),
  closed:{label:'ㅁ · ㅂ · ㅍ',description:'두 입술을 맞닿게 닫아요. ㅁ은 코로, ㅂ·ㅍ은 입술을 열며 숨이 나와요.',weights:{ko_lip_closed:1},tongueWeights:tongue('rest'),contact:true},
};
export const GLIDE={iA:['I','A'],iE:['I','E'],iEO:['I','EO'],iO:['I','O'],iU:['I','U'],oA:['U','A'],oE:['U','E'],uEO:['U','EO'],uI:['U','I'],euI:['EU','I']};
const BILABIAL=new Set(['B','BB','Ph','M','p']);
const ALVEOLAR=new Set(['D','DD','Th','N','t']);
const VELAR=new Set(['G','GG','Kh','NG','k']);
const AFFRICATE=new Set(['J','JJ','CHh']);
const STOPS=new Set(['B','BB','Ph','D','DD','Th','G','GG','Kh']);
const ASPIRATED=new Set(['Ph','Th','Kh','CHh']);
const CODAS=new Set(['p','t','k','NG','L']);
const VOWELS=new Set(['A','E','I','EO','EU','O','U']);
const scaled=(weights,s)=>Object.fromEntries(Object.entries(weights).map(([k,v])=>[k,v*s]));
const combine=(a,b)=>{const result={...a};for(const [k,v]of Object.entries(b))result[k]=(result[k]||0)+v;return result;};
const roundVowel=v=>v==='O'||v==='U';
function glideLips(phone){
  const [from,to]=GLIDE[phone];
  // The tongue can start at /j/ while the lips already prepare /o,u/.
  // This prevents a full spread-round cycle in words such as 무료.
  const anticipate=roundVowel(to)?.72:from==='U'?.08:.18;
  return mixWeights(POSES[from].weights,POSES[to].weights,anticipate);
}

export function poseForPhone(phone,contextVowel='A',phase='hold',coda=false){
  if(VOWELS.has(phone)||phone==='neutral'||phone==='closed')return POSES[phone];
  const v=POSES[contextVowel]||POSES.A;
  if(phase==='release'&&STOPS.has(phone))return {...v,description:'막았던 곳을 열고 다음 모음으로 이어가요.'};
  const context=scaled(v.weights,roundVowel(contextVowel)?.5:.24);
  if(BILABIAL.has(phone))return {...POSES.closed,tongueWeights:v.tongueWeights,description:phone==='M'?'두 입술을 닫고 숨을 코로 보내요.':coda?'받침 ㅂ: 두 입술을 닫은 채 끝내요. 뒤에 모음을 덧붙이지 않아요.':'두 입술을 닫았다 열어요. 평음·된소리·거센소리 차이는 입모양만으로 나타낼 수 없어요.'};
  if(ALVEOLAR.has(phone))return {weights:context,tongueWeights:tongue('alveolar_'+contextVowel),contact:true,label:'ㄴ · ㄷ · ㅌ',description:phone==='N'?'혀끝을 윗니 뒤 잇몸에 대고 숨을 코로 보내요.':'혀끝·혓날로 윗니 뒤 잇몸을 막아요.'};
  if(VELAR.has(phone))return {weights:context,tongueWeights:tongue('velar_'+contextVowel),contact:true,label:'ㄱ · ㅋ · ㅇ',description:phone==='NG'?'받침 ㅇ: 혀 뒤쪽을 여린입천장에 대고 숨을 코로 보내요.':'혀의 뒤쪽을 여린입천장에 대어 막아요. 혀끝은 위로 말지 않아요.'};
  if(phone==='R'||phone==='L')return {weights:context,tongueWeights:tongue((phone==='R'?'tap_':'lateral_')+contextVowel),contact:true,label:phone==='R'?'ㄹ · 초성':'ㄹ · 받침',description:phone==='R'?'혀끝이 윗잇몸을 짧게 한 번 건드린 뒤 떨어져요. 영어 r처럼 말아 넣지 않아요.':'혀끝은 윗잇몸에 대고 혀 양옆은 낮춰 숨길을 열어요.'};
  if(phone==='S'||phone==='SS')return {weights:combine({viseme_SS:.65},scaled(context,.35)),tongueWeights:tongue(contextVowel==='I'?'palatalRelease':'sibilant'),contact:false,label:'ㅅ · ㅆ',description:'혓날을 윗잇몸 가까이 두고 좁은 틈으로 숨을 보내요. 혀가 입 밖으로 나오지 않아요.'};
  if(AFFRICATE.has(phone))return {weights:combine({viseme_CH:.55},scaled(context,.35)),tongueWeights:tongue(phase==='release'?'palatalRelease':'palatalClosure'),contact:phase!=='release',label:'ㅈ · ㅉ · ㅊ',description:phase==='release'?'혀 앞부분을 조금 떼어 좁은 틈으로 숨을 보내요.':'혀 앞부분으로 윗잇몸 뒤쪽을 막은 뒤 좁게 열어요.'};
  if(phone==='H')return {...v,description:'입술과 혀는 다음 모음을 준비하고, 목에서 숨을 내보내요.'};
  throw new Error('지원하지 않는 음소: '+phone);
}
export function phoneWeights(phone){return poseForPhone(phone).weights;}
for(const p of ['N','NG','R','L','S'])POSES[p]={...poseForPhone(p),phone:p};

export function buildTimeline(target){
  const {phones,phone_syl:indices,syllables:source}=target;
  if(!Array.isArray(phones)||!Array.isArray(indices)||phones.length!==indices.length||!source?.length)throw new Error('음절 정보가 없는 발음 자료입니다.');
  let time=.18;
  const events=[],syllables=source.map((s,index)=>({index,label:s.text||s.pron,pron:s.pron,start:null,end:null}));
  const vowelAt=source.map(s=>phones[s.phones.find(i=>GLIDE[phones[i]]||VOWELS.has(phones[i]))]);
  const gaps=[];let syl=-1;
  for(const ch of target.text||''){
    if(/[가-힣]/.test(ch)){syl++;gaps[syl]='';}else if(syl>=0)gaps[syl]+=ch;
  }
  const append=(phone,sourcePhone,index,duration,phase,coda,context)=>{
    const syllable=indices[index],record=syllables[syllable];
    let pose=poseForPhone(phone,context,phase,coda);
    const syllableVowel=vowelAt[syllable];
    const onsetLips=GLIDE[syllableVowel]?glideLips(syllableVowel):POSES[context].weights;
    // A tap moves the tongue. Do not pulse the jaw shut during its contact.
    if(sourcePhone==='R'||(GLIDE[syllableVowel]&&(sourcePhone==='H'||(phase==='release'&&STOPS.has(sourcePhone)))))pose={...pose,weights:onsetLips};
    if(phase==='vowel'&&GLIDE[sourcePhone]&&phone===GLIDE[sourcePhone][0])pose={...pose,weights:glideLips(sourcePhone)};
    const previous=events.at(-1);
    const breakBefore=Boolean(previous&&previous.syllable!==syllable&&/[.!?。？！;]/.test(gaps[previous.syllable]||''));
    events.push({start:time,end:time+duration,phone,source:sourcePhone,phoneIndex:index,syllable,phase,coda,breakBefore,...pose,label:record.label});
    if(record.start===null)record.start=time;
    time+=duration;record.end=time;
  };
  phones.forEach((phone,i)=>{
    const si=indices[i],row=source[si];
    if(!row)throw new Error('음소와 음절의 위치가 맞지 않습니다.');
    if(i&&si!==indices[i-1]){
      const gap=gaps[indices[i-1]]||'';
      if(/[.!?。？！]/.test(gap))time+=.3;
      else if(/[,;:]/.test(gap))time+=.18;
      else if(/\s/.test(gap))time+=.075;
    }
    const parts=GLIDE[phone]||[phone];
    const isVowel=Boolean(GLIDE[phone]||VOWELS.has(phone));
    const vowelIndex=row.phones.find(k=>GLIDE[phones[k]]||VOWELS.has(phones[k]));
    const coda=!isVowel&&(i>vowelIndex||CODAS.has(phone));
    const v=vowelAt[si]||'A';
    const context=GLIDE[v]?(coda?GLIDE[v][1]:GLIDE[v][0]):v;
    if(isVowel){
      parts.forEach((part,n)=>append(part,phone,i,parts.length===1?.32:(n===0?.105:.235),'vowel',false,part));
    }else if(phone==='R'){
      append(context,phone,i,.025,'approach',false,context);
      append(phone,phone,i,.04,'contact',false,context);
      append(context,phone,i,.035,'release',false,context);
    }else if(!coda&&(STOPS.has(phone)||AFFRICATE.has(phone))){
      append(phone,phone,i,.105,'closure',false,context);
      append(phone,phone,i,ASPIRATED.has(phone)?.075:.045,'release',false,context);
    }else append(phone,phone,i,coda?.15:(phone==='H'?.11:.17),'hold',coda,context);
  });
  return {events,syllables,duration:time+.22};
}

function mixWeights(a,b,u){
  const out={};for(const k of new Set([...Object.keys(a),...Object.keys(b)]))out[k]=(a[k]||0)*(1-u)+(b[k]||0)*u;
  return out;
}
const smooth=u=>{u=Math.max(0,Math.min(1,u));return u*u*u*(u*(u*6-15)+10);};
// Independent lip/tongue windows. Contacts retain a longer exact plateau;
// vowels spend more of their interval moving, instead of stopping each phoneme.
const edge=(e,channel)=>{
  const lipClosure=(e.weights.ko_lip_closed||0)>.9;
  const tongueContact=e.contact&&!lipClosure;
  const tap=Boolean(e.tongueWeights.ko_tongue_tap)||Object.keys(e.tongueWeights).some(k=>k.startsWith('ko_tongue_tap_'));
  const fraction=channel==='weights'?(lipClosure?.28:.46):(tongueContact?(tap?.20:.28):.44);
  const cap=channel==='weights'?(lipClosure?.065:.11):(tongueContact?.075:.10);
  return Math.min(cap,(e.end-e.start)*fraction);
};
const joined=(a,b)=>{
  if(!a||!b)return false;
  const gap=b.start-a.end;
  return gap>=-1e-6&&(gap<=1e-6||(!b.breakBefore&&gap<=.14));
};
const lead=(next,prev)=>next?Math.min(.085,prev?Math.max(0,next.start-prev.end)*.45:Math.max(0,next.start)):0;
const tail=(prev,next)=>prev?Math.min(.14,next?Math.max(0,next.start-prev.end)*.45:.14):0;
function between(a,b,time,channel){
  const start=a.end-edge(a,channel),end=b.start+edge(b,channel);
  return mixWeights(a[channel],b[channel],smooth((time-start)/(end-start)));
}
function channelAt(e,prev,next,time,channel){
  if(e){
    const enter=edge(e,channel),leave=edge(e,channel);
    if(time<e.start+enter){
      if(joined(prev,e))return between(prev,e,time,channel);
      const prepare=lead(e,prev);
      return mixWeights(POSES.neutral[channel],e[channel],smooth((time-e.start+prepare)/(prepare+enter)));
    }
    if(time>e.end-leave&&joined(e,next))return between(e,next,time,channel);
    return e[channel];
  }
  // Brief intra-phrase gaps bridge poses. Real pauses relax, then prepare the
  // next sound slightly before its audible onset. No playback-clock filtering.
  if(joined(prev,next))return between(prev,next,time,channel);
  const release=tail(prev,next),prepare=lead(next,prev);
  if(prev&&time-prev.end<release)return mixWeights(prev[channel],POSES.neutral[channel],smooth((time-prev.end)/release));
  if(next&&next.start-time<prepare)return mixWeights(POSES.neutral[channel],next[channel],smooth((time-next.start+prepare)/(prepare+edge(next,channel))));
  return POSES.neutral[channel];
}
export function sampleTimeline(timeline,seconds){
  const i=timeline.events.findIndex(e=>seconds>=e.start&&seconds<e.end);
  const e=i<0?null:timeline.events[i];
  const prev=e?timeline.events[i-1]:timeline.events.findLast(p=>p.end<=seconds);
  const next=e?timeline.events[i+1]:timeline.events.find(p=>p.start>seconds);
  const preparing=!e&&(joined(prev,next)||Boolean(next&&next.start-seconds<lead(next,prev)));
  return {...(e||POSES.neutral),event:e,preparing,
    weights:channelAt(e,prev,next,seconds,'weights'),
    tongueWeights:channelAt(e,prev,next,seconds,'tongueWeights')};
}

export function playbackWindow(timeline,repeat='none',selected=0){
  const syllable=timeline.syllables[selected];
  if(repeat==='syllable'&&syllable){
    return {start:Math.max(0,syllable.start-.15),end:syllable.end+.18,
      events:timeline.events.filter(e=>e.syllable===selected)};
  }
  return {start:0,end:timeline.duration,events:timeline.events};
}
export function stepPosition(timeline,position,direction,events=timeline.events){
  const midpoints=events.map(e=>(e.start+e.end)/2);
  return direction>0?(midpoints.find(t=>t>position+.001)??midpoints.at(-1)):
    (midpoints.findLast(t=>t<position-.001)??midpoints[0]);
}
export function representativeSyllableEvent(timeline,index){
  const events=timeline.events.filter(e=>e.syllable===index);
  // A glide's first event is its approach (e.g. I in /jo/). Hold the
  // nucleus/destination instead, inside its full-pose plateau, not a blend.
  return events.findLast(e=>e.phase==='vowel')||events.find(e=>e.phase==='contact')||events[0]||null;
}
export function articulationInfo(p){
  if(p.label===POSES.neutral.label)return {region:'rest',place:'편안한 입',phase:'쉬기',airflow:'혀와 입술에 힘 빼기'};
  const dominant=Object.entries(p.tongueWeights||{}).sort((a,b)=>b[1]-a[1])[0]?.[0]||'';
  const gesture=dominant.replace('ko_tongue_','').split('_')[0];
  const source=p.source||p.phone;
  const closed=(p.weights?.ko_lip_closed||0)>.9;
  const region=closed?'lips':['alveolar','tap','lateral'].includes(gesture)?'alveolar':gesture==='velar'?'velar':gesture.startsWith('palatal')?'palatal':'vowel';
  const nasal=['M','N','NG'].includes(source);
  const phase=p.coda?'받침 유지':p.phase==='closure'?'막기':p.phase==='release'?'열기':p.phase==='contact'?'짧은 접촉':p.phase==='approach'?'접촉 준비':p.phase==='vowel'?'모음 연결':'위치 살펴보기';
  const place={lips:'두 입술',alveolar:'혀끝 · 윗잇몸',velar:'혀 뒤 · 여린입천장',palatal:'혀 앞 · 입천장 앞쪽',vowel:'혀 높이 · 입술 모양'}[region];
  return {region,place,phase,airflow:nasal?'코로 숨 내보내기':p.coda&&['p','t','k'].includes(source)?'막은 채 끝내기':p.phase==='closure'?'숨길을 잠깐 막기':gesture==='lateral'?'혀 양옆으로 숨길 열기':'입으로 숨 내보내기'};
}
