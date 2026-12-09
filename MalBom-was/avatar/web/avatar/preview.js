import * as THREE from 'three';
import {GLTFLoader} from '../vendor/three/GLTFLoader.js';
import {OrbitControls} from '../vendor/three/OrbitControls.js';
import {POSES,sampleTimeline,stepPosition,articulationInfo,representativeSyllableEvent} from './poses.mjs?v=7';
import {buildSyncedTimeline,createAudioTransport} from './audio-sync.mjs?v=7';
import {createGuide} from './guide.js?v=3';
const $=id=>document.getElementById(id),viewport=$('viewport');
// Appearance is data. All looks share the exact same protected morph buffers.
const LOOKS={
 base:{label:'기준',exposure:1.30,hemi:[0xfff7e9,0x7c9687,2.10],lights:[[0xffeddd,3.10],[0xe6f5ff,1.70],[0xfff3de,2.50]]},
 l:{label:'L',exposure:1.10,hemi:[0xfff5ed,0x858b84,1.45],lights:[[0xffeee3,2.65],[0xedf3ff,1.15],[0xffefdf,1.80]]},
 a:{label:'A 자연',skin:[.57,.34,.25],lip:[.40,.145,.155],upperLip:[.48,.23,.22],warm:1,lid:.08,rough:.65,sheen:.55,exposure:1.30,hemi:[0xfff7ef,0x96908a,2.10],lights:[[0xffeddd,3.10],[0xe6f5ff,1.70],[0xfff3de,2.50]]},
 b:{label:'B 또렷',skin:[.57,.34,.25],lip:[.35,.105,.125],upperLip:[.43,.17,.17],warm:1,lid:.08,rough:.65,sheen:.55,exposure:1.30,hemi:[0xfff7ef,0x96908a,2.10],lights:[[0xffeddd,3.10],[0xe6f5ff,1.70],[0xfff3de,2.50]]},
 c:{label:'C 부드러운 일러스트',skin:[.57,.34,.25],lip:[.39,.14,.17],upperLip:[.49,.24,.235],warm:.8,lid:.05,rough:.80,sheen:.65,exposure:1.23,hemi:[0xfff7ef,0x96908a,2.60],lights:[[0xffeddd,2.70],[0xe6f5ff,1.80],[0xfff3de,2.00]]},
};
const lookQuery=globalThis.location?new URLSearchParams(location.search):new Map();
const lookName=Object.hasOwn(LOOKS,lookQuery.get('look'))?lookQuery.get('look'):'b',look=LOOKS[lookName];
const maskReview=lookQuery.get('mask')==='1';
if($('look-select')){
 $('look-select').value=lookName;
 $('look-select').onchange=()=>{const url=new URL(location.href);url.searchParams.set('look',$('look-select').value);location.assign(url);};
}
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(32,1,.05,40);
const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=look.exposure;
renderer.localClippingEnabled=true;viewport.append(renderer.domElement);
const orbit=new OrbitControls(camera,renderer.domElement);
orbit.enableDamping=true;orbit.enablePan=false;orbit.minDistance=.6;orbit.maxDistance=11;
orbit.minPolarAngle=Math.PI*.28;orbit.maxPolarAngle=Math.PI*.68;orbit.minAzimuthAngle=-Math.PI*.65;orbit.maxAzimuthAngle=Math.PI*.65;
scene.add(new THREE.HemisphereLight(...look.hemi));
for(const [[color,intensity],position]of look.lights.map((l,i)=>[l,[[-3,8,5],[3,5,3],[2,7,-3]][i]])){
 const light=new THREE.DirectionalLight(color,intensity);light.position.set(...position);scene.add(light);
}
const mouthRenderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
mouthRenderer.setPixelRatio(Math.min(devicePixelRatio,2));mouthRenderer.toneMapping=renderer.toneMapping;mouthRenderer.toneMappingExposure=renderer.toneMappingExposure;
$('mouth-viewport').append(mouthRenderer.domElement);
const mouthCamera=new THREE.PerspectiveCamera(24,1,.05,40);mouthCamera.position.set(0,5.16,3.15);mouthCamera.lookAt(0,5.16,1.14);
const clipping=[new THREE.Plane(new THREE.Vector3(-1,0,0),0)];
let meshes=[],cutMaterials=[],cutaway=false,pose=POSES.neutral,playback=null,requestID=0,aborter=null;
const guide=createGuide(viewport);
let selectedSyllable=0;
let currentEvent=null,lastTime=performance.now(),loading=false;
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
function view(name){
 const modes={front:[[0,5.45,7.4],[0,5.25,.4]],threequarter:[[4.5,5.45,5.5],[0,5.25,.4]],side:[[6.8,5.45,.5],[0,5.25,.4]],mouth:[[0,5.16,3.15],[0,5.16,1.05]],tongue:[[2.4,5.18,.95],[0,5.18,.95]]};
 const [position,target]=modes[name];cutaway=name==='tongue';viewport.parentElement.dataset.view=name;camera.fov=cutaway?26:32;camera.updateProjectionMatrix();camera.position.set(...position);orbit.target.set(...target);orbit.update();
 $('cutaway-note').hidden=!cutaway;
 document.querySelectorAll('[data-view]').forEach(b=>{b.classList.toggle('selected',b.dataset.view===name);b.setAttribute('aria-pressed',String(b.dataset.view===name));});
}
view('front');
function resize(){
 const w=viewport.clientWidth,h=viewport.clientHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
 const m=$('mouth-viewport');mouthRenderer.setSize(m.clientWidth,m.clientHeight,false);mouthCamera.aspect=m.clientWidth/m.clientHeight;mouthCamera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);resize();
function controls(){
 $('play').disabled=loading||!meshes.length;$('play').innerHTML=loading?'음성·입모양 준비 중…':'<span>▶</span> 처음부터 재생';
 $('listen').disabled=loading;$('stop').disabled=!playback&&!loading;$('pause').disabled=!playback;
 $('scrub').disabled=!playback;$('step-prev').disabled=!playback;$('step-next').disabled=!playback;$('repeat').disabled=!playback;
 $('play-syllable').disabled=!playback;
 $('pause').textContent=playback?.paused?'이어 재생':'일시정지';
}
const transport=createAudioTransport({onState(state,message){
 if(state==='error'&&playback)playback.paused=true;
 $('speech-status').textContent=message;$('speech-status').dataset.state=state;controls();
}});
function stop(){
 ++requestID;aborter?.abort();aborter=null;transport.stop();loading=false;playback=null;currentEvent=null;
 $('timeline').replaceChildren();$('scrub').min=0;$('scrub').value=0;$('play-time').textContent='0.0초';
 $('syllable-inspector').hidden=true;
 $('speech-status').textContent='음성 파일의 재생 위치에 입모양을 맞춥니다.';controls();
}
function describe(p){
 $('pose-label').textContent=p.label;$('pose-description').textContent=p.description;
 const info=articulationInfo(p);$('phase-label').textContent=info.phase;$('place-label').textContent=info.place;$('airflow-label').textContent=info.airflow;
}
function activeWindow(){
 if(playback.oneSyllable||$('repeat').value==='syllable'){
  const s=playback.syllables[selectedSyllable];
  // Exact audio slice: padding would play the neighbouring syllable too.
  return {start:s.start,end:s.end,events:playback.events.filter(e=>e.syllable===selectedSyllable)};
 }
 return {start:0,end:playback.duration,events:playback.events};
}
async function resumePlayback(){
 if(!playback)return;
 const record=playback;
 record.inspectEvent=null;currentEvent=undefined;
 transport.rate($('speed').value);transport.mute(!$('tts-enabled').checked&&!record.audioOnly);
 const ok=await transport.play();if(playback!==record)return;
 record.paused=!ok;controls();
}
function seek(position,inspectEvent=null){
 if(!playback)return;
 transport.pause();playback.paused=true;playback.inspectEvent=inspectEvent;
 const window=activeWindow();transport.seek(Math.max(window.start,Math.min(window.end,position)));
 playback.position=transport.time;currentEvent=undefined;controls();updatePlayback();
}
function inspectSyllable(index){
 if(!playback)return;
 const event=representativeSyllableEvent(playback,index);if(!event)return;
 selectedSyllable=index;playback.audioOnly=false;playback.oneSyllable=false;
 seek((event.start+event.end)/2,event);
 $('syllable-inspector').hidden=false;
 $('syllable-title').textContent=event.label+' · 대표 입모양';
 $('syllable-note').textContent='모음의 완성된 위치에 멈췄어요. 시작 자음부터 끝까지는 아래 버튼으로 확인하세요.';
 $('play-syllable').textContent='▶ '+event.label+' 전체 동작 보기';
 $('speech-status').textContent=event.label+' 입모양 고정 · 음성도 같은 위치에서 멈췄어요.';
}
$('play-syllable').onclick=async()=>{
 if(!playback)return;
 playback.audioOnly=false;playback.oneSyllable=true;
 seek(activeWindow().start);await resumePlayback();
};
function step(direction){if(playback)seek(stepPosition(playback,playback.position,direction,activeWindow().events));}
$('step-prev').onclick=()=>step(-1);$('step-next').onclick=()=>step(1);
$('repeat').onchange=()=>{if(playback){playback.oneSyllable=false;seek(activeWindow().start);void resumePlayback();}};
function selectPose(name){
 stop();pose=POSES[name];describe(pose);
 document.querySelectorAll('[data-pose]').forEach(b=>{const active=b.dataset.pose===name;b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active));});
}
for(const name of ['A','E','I','O','U','EU','EO']){
 const p=POSES[name],button=document.createElement('button');button.type='button';button.dataset.pose=name;button.innerHTML=p.label+'<small>'+p.sub+'</small>';$('vowels').append(button);
}
document.querySelectorAll('[data-pose]').forEach(b=>{b.disabled=true;b.addEventListener('click',()=>selectPose(b.dataset.pose));});
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>view(b.dataset.view)));
$('reset-view').onclick=()=>view('front');
$('strength').oninput=()=>{$('strength-value').textContent=$('strength').value+'%';};
$('stop').onclick=()=>selectPose('neutral');
$('pause').onclick=async()=>{
 if(!playback)return;
 if(playback.paused){if(playback.position>=activeWindow().end-.0001)seek(activeWindow().start);await resumePlayback();}
 else {transport.pause();playback.paused=true;playback.position=transport.time;updatePlayback();controls();}
};
$('scrub').oninput=()=>seek(Number($('scrub').value));
$('speed').onchange=()=>transport.rate($('speed').value);
$('tts-enabled').onchange=()=>transport.mute(!$('tts-enabled').checked&&!playback?.audioOnly);
function clearText(){selectPose('neutral');$('text-error').hidden=true;$('pronunciation').textContent='재생을 누르면 음성과 입모양을 함께 준비합니다.';}
document.querySelectorAll('[data-text]').forEach(b=>b.onclick=()=>{clearText();$('text').value=b.dataset.text;});
$('text').addEventListener('input',clearText);
function updatePlayback(){
 const held=playback.paused&&playback.inspectEvent;
 const sampled=held?{...held,event:held}:sampleTimeline(activeWindow(),playback.position),e=sampled.event;
 pose=playback.audioOnly?POSES.neutral:sampled;
 const displayKey=playback.audioOnly?'voice-only':(e||(sampled.preparing?'prepare':null));
 if(displayKey!==currentEvent){
  currentEvent=displayKey;
  for(const [n,el]of [...$('timeline').children].entries()){
   const active=n===e?.syllable;el.classList.toggle('active',active);el.classList.toggle('loop-selected',$('repeat').value==='syllable'&&n===selectedSyllable);
   if(active)el.setAttribute('aria-current','true');else el.removeAttribute('aria-current');
  }
  describe(playback.audioOnly?POSES.neutral:(e||(sampled.preparing?{...sampled,label:'다음 발음 준비',description:'입술과 혀가 다음 소리로 이어집니다.'}:POSES.neutral)));
  if(!playback.audioOnly&&sampled.preparing)$('phase-label').textContent='발음 연결';
  if(held)$('phase-label').textContent='대표 입모양';
 }
 const window=activeWindow();$('scrub').min=window.start;$('scrub').max=window.end;$('scrub').value=playback.position;
 $('play-time').textContent=playback.position.toFixed(2)+' / '+playback.duration.toFixed(2)+'초';
}
async function startPlayback(audioOnly=false){
 stop();const text=$('text').value.trim();if(!text)return;
 const id=++requestID;aborter=new AbortController();loading=true;controls();$('text-error').hidden=true;
 $('speech-status').textContent='한국어 음성과 음소 시간표를 만드는 중…';
 try{
  const response=await fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text}),signal:aborter.signal});
  const payload=await response.json();if(!response.ok)throw new Error(payload.message||'음성 시간표를 준비하지 못했습니다.');
  if(id!==requestID)return;
  const timeline=buildSyncedTimeline(payload);
  await transport.load(payload.audioUrl);if(id!==requestID)return;
  if(Math.abs(transport.duration-timeline.duration)>.03)throw new Error('음성 파일 길이와 시간표가 맞지 않습니다. 다시 재생해 주세요.');
  playback={...timeline,position:0,paused:true,audioOnly};selectedSyllable=0;currentEvent=undefined;loading=false;
  $('voice').options[0].textContent=payload.voice+' · 동기화 음성';
  $('timeline').replaceChildren(...playback.syllables.map(s=>{
   const button=document.createElement('button');button.type='button';button.textContent=s.label;button.title=s.label+' · 발음 '+s.pron;button.setAttribute('aria-label',s.label+' 음절 살펴보기');
   button.dataset.start=s.start;button.dataset.end=s.end;
   button.onclick=()=>inspectSyllable(s.index);return button;
  }));
  $('pronunciation').textContent='['+payload.target.pron+'] · 실제 음성 시간에 맞춘 입모양'+(payload.inferredPhones?' · 일부 음소 경계 보간':'');
  $('sync-note').textContent=payload.inferredPhones?'음성 엔진 시간표 기준 · 일부 일치하지 않는 음소 경계는 주변 구간에서 보간합니다.':'음성 엔진의 음소 시간표와 실제 오디오 재생 위치로 움직입니다.';
  transport.seek(activeWindow().start);playback.position=transport.time;controls();updatePlayback();
  document.querySelectorAll('[data-pose]').forEach(b=>{b.classList.remove('selected');b.setAttribute('aria-pressed','false');});
  await resumePlayback();
 }catch(error){
  if(id!==requestID||error.name==='AbortError')return;
  stop();$('text-error').hidden=false;$('text-error').textContent=error.message;$('speech-status').textContent='음성 준비 실패 · 다시 재생해 주세요.';
 }
}
$('text-form').onsubmit=event=>{event.preventDefault();return startPlayback(false);};
$('listen').onclick=()=>startPlayback(true);
try{
 const gltf=await new GLTFLoader().loadAsync('assets/malbom-head.glb?v=M1');scene.add(gltf.scene);
 const legacy=lookName==='base'||lookName==='l';
 const comparison=legacy?await new GLTFLoader().loadAsync('assets/comparison-accessories.glb?v=M1'):null;
 const comparisonMeshes=new Map();comparison?.scene.traverse(o=>{if(o.isMesh)comparisonMeshes.set(o.userData.appearanceName,o);});
 const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
 gltf.scene.traverse(object=>{
  if(!object.isMesh)return;if(object.morphTargetDictionary)meshes.push(object);
  if(legacy){
   const name=object.userData.appearanceName;
   const accessory=comparisonMeshes.get(lookName+'_'+name);
   if(accessory){object.geometry=accessory.geometry;object.material=accessory.material;}
   const parameters=gltf.scene.userData.legacyMaterials[lookName][name];
   const pbr=parameters.pbrMetallicRoughness||{};
   object.material=object.material.clone();
   object.material.color.setRGB(...(pbr.baseColorFactor||[1,1,1]).slice(0,3));
   object.material.roughness=pbr.roughnessFactor??1;
   const color=object.geometry.getAttribute('_'+lookName+'_color');
   if(color)object.geometry.setAttribute('color',color);
   object.material.vertexColors=!!object.geometry.getAttribute('color');
  }else if(object.name==='Face'){
   const features=object.geometry.getAttribute('_appearance'),colors=object.geometry.getAttribute('color');
   for(let i=0;i<colors.count;i++){
    const w=features.getX(i),cavity=features.getY(i),warm=features.getZ(i)*look.warm,lid=features.getW(i)*look.lid;
    let color=mix(look.skin,[.63,.30,.25],warm);color=mix(color,[.34,.22,.17],lid);
    const upper=THREE.MathUtils.smoothstep(object.geometry.getAttribute('position').getY(i),5.159,5.174);
    color=mix(color,mix(look.lip,look.upperLip,upper),w);color=mix(color,[.055,.012,.018],cavity);
    colors.setXYZ(i,...color);
   }
   colors.needsUpdate=true;
  }else if(object.name.startsWith('Eyebrow'))object.material.color.setRGB(.065,.038,.027);
  if(maskReview){
   object.visible=object.name==='Face';
   if(object.visible){
    const colors=object.geometry.getAttribute('color'),features=object.geometry.getAttribute('_appearance');
    for(let i=0;i<colors.count;i++){
     let w=features.getX(i);
     if(legacy){
      const original=object.geometry.getAttribute('_legacy_masks');
      w=lookName==='base'?original.getX(i):original.getY(i);
     }
     colors.setXYZ(i,.055+.945*w,.055,.055+.945*w);
    }
    colors.needsUpdate=true;object.material=new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:false,side:THREE.DoubleSide});
   }
  }
  if(object.name==='Face'){
   object.material.roughness=legacy?(lookName==='l'?.60:object.material.roughness):look.rough;
   if(!maskReview&&lookName!=='base'){
   object.material.onBeforeCompile=shader=>{
    if(!legacy){
     shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute vec4 _appearance; varying float vLipMask;');
     shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvLipMask=_appearance.x;');
     shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying float vLipMask;');
    }
    shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
     #ifdef USE_COLOR
      float lipSheen=${legacy?'(1.0-smoothstep(0.15,0.28,vColor.g))*smoothstep(0.20,0.34,vColor.r)':'vLipMask'};
      roughnessFactor=mix(roughnessFactor,${legacy?'0.40':look.sheen.toFixed(2)},lipSheen);
     #endif`);
   };
   object.material.customProgramCacheKey=()=> 'malbom-lip-sheen-M-'+lookName;
   }
  }
  const isTongue=object.morphTargetDictionary?.ko_tongue_A!==undefined;object.userData.isTongue=isTongue;
  if(!isTongue){const clone=m=>{const material=m.clone();material.onBeforeCompile=m.onBeforeCompile;material.customProgramCacheKey=m.customProgramCacheKey;material.side=THREE.DoubleSide;cutMaterials.push(material);return material;};object.material=Array.isArray(object.material)?object.material.map(clone):clone(object.material);}
 });
 if(!meshes.some(m=>m.morphTargetDictionary?.ko_tongue_alveolar_I!==undefined))throw new Error('연결 조음 데이터가 없는 이전 모델입니다. 새로고침해 주세요.');
 $('fallback').hidden=true;$('model-status').textContent='말봄 · '+look.label+' · 연결 조음 준비됨';document.querySelectorAll('[data-pose]').forEach(b=>b.disabled=false);selectPose('neutral');
}catch(error){$('model-status').textContent='모델을 불러오지 못했어요';$('load-error').hidden=false;$('load-error').textContent='정면 렌더링을 대신 표시합니다. '+error.message;}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&playback){transport.pause();playback.paused=true;playback.position=transport.time;controls();}});
globalThis.addEventListener?.('pagehide',()=>transport.stop());
function animate(now){
 const dt=Math.min((now-lastTime)/1000,.05);lastTime=now;
 if(playback){
  const window=activeWindow();
  if(!playback.paused){
   playback.position=transport.time;
   if(playback.position>=window.end||transport.ended){
    if(playback.oneSyllable){
     inspectSyllable(selectedSyllable);
     $('speech-status').textContent='선택 음절 재생 완료 · 대표 입모양을 다시 고정했어요.';
    }else if($('repeat').value!=='none'){
     transport.seek(window.start);playback.position=transport.time;
     if(transport.paused){playback.paused=true;void resumePlayback();}
    }else {
     playback.position=window.end;transport.pause();playback.paused=true;controls();
     $('speech-status').textContent='음성·입모양 재생 완료';
    }
   }
  }
  updatePlayback();
 }
 const strength=Number($('strength').value)/100;
 for(const mesh of meshes){
  const weights=mesh.userData.isTongue?pose.tongueWeights:pose.weights;
  for(const [name,i]of Object.entries(mesh.morphTargetDictionary)){
   // Scale consistently through a blended boundary; metadata changes at the
   // phoneme boundary must not suddenly change the geometry's amplitude.
   const scale=mesh.userData.isTongue||name==='ko_lip_closed'?1:strength;
   const desired=(weights[name]||0)*scale;
   mesh.morphTargetInfluences[i]=playback||reduced?desired:THREE.MathUtils.lerp(mesh.morphTargetInfluences[i],desired,1-Math.exp(-dt*25));
  }
 }
 orbit.update();guide.update(camera,cutaway,articulationInfo(pose).region);for(const m of cutMaterials)m.clippingPlanes=cutaway?clipping:null;renderer.render(scene,camera);
 for(const m of cutMaterials)m.clippingPlanes=null;mouthRenderer.render(scene,mouthCamera);requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
