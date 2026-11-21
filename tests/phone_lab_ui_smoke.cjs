// Deterministic controller checks with an in-memory DOM/media stand-in.
// These checks do not claim browser rendering or real codec verification.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const {performance} = require("node:perf_hooks");
const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root,"web/phone-lab/index.html"),"utf8");
const all = [];

class Element {
  constructor(tag="div") {
    this.tagName=tag.toUpperCase(); this.children=[]; this.events=new Map(); this.attributes={};
    this.classList={toggle(){},add(){},remove(){}}; this.value=""; this.hidden=false;
    this.disabled=false; this.textContent=""; this.readyState=1; this.paused=true;
    this.currentTime=0; this.duration=10; this.playbackRate=1; this.src="";
    all.push(this);
  }
  append(...nodes) { this.children.push(...nodes); }
  after(...nodes) { this.following=nodes; }
  replaceChildren(...nodes) { this.children=nodes; }
  addEventListener(name,fn,options={}) {
    const listeners=this.events.get(name)||[]; listeners.push({fn,once:options.once}); this.events.set(name,listeners);
  }
  removeEventListener(name,fn) { this.events.set(name,(this.events.get(name)||[]).filter(e=>e.fn!==fn)); }
  fire(name,event={}) { for(const listener of [...(this.events.get(name)||[])]) {
    if(listener.once) this.removeEventListener(name,listener.fn); listener.fn({target:this,...event});
  } }
  setAttribute(name,value) { this.attributes[name]=value; }
  removeAttribute(name) { delete this.attributes[name]; if(name==="src") this.src=""; }
  pause() { const playing=!this.paused; this.paused=true; if(playing)this.fire("pause"); }
  play() { this.paused=false; this.fire("play"); return Promise.resolve(); }
  load() { this.readyState=1; this.currentTime=0; }
  focus() {}
  remove() {}
  getContext() { return {createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    putImageData:image=>{this.lastImage=image;}}; }
}
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
assert.equal(new Set(ids).size,ids.length,"duplicate HTML ID");
const elements=Object.fromEntries(ids.map(id=>{const node=new Element();node.id=id;return[id,node];}));
const panel=new Element();
const document={
  body:new Element("body"),
  getElementById(id){assert.ok(elements[id],`missing HTML ID ${id}`);return elements[id];},
  createElement(tag){return new Element(tag);},
  querySelector(selector){assert.equal(selector,".result-panel");return panel;},
  querySelectorAll(selector){return selector==='input[name="sample"]'?all.filter(n=>n.name==="sample"):[];},
};
const segment=(phone,index,start,end)=>({phone,phone_index:index,start_sec:start,end_sec:end,
  confidence:0.9,playback:{start_sec:Math.max(0,start-0.12),end_sec:Math.min(1,end+0.12)}});
const segments=[segment("aa",0,0.1,0.2),segment("mm",1,0.5,0.6)];
const result={sample:{id:"fixture",text:"단위 테스트 fixture",split:"validation",duration_sec:1},
  prediction:{phones:["aa","mm"],segments},reference:{phones:["aa","ii"]},
  comparison:{per:0.5,substitutions:1,deletions:0,insertions:0,alignment:[
    {reference:"aa",predicted:"aa",operation:"match",playback:segments[0].playback},
    {reference:"ii",predicted:"mm",operation:"substitution",playback:segments[1].playback,requires_review:true}]},
  alignment:{observed:{segments},reference:{status:"aligned"},requires_review:true},
  media:{kind:"prepared",audio_url:"/api/media/fixture",mouth_url:"/api/mouth/fixture",playback_offset_sec:0},
  model:{epoch:8,device:"cpu",validation_per:0.04,counts:{validation:1}},timing:{inference_sec:0.1},notices:[]};
const requests=[];
const context=vm.createContext({console,document,URL,URLSearchParams,Blob,FormData,AbortController,
  ArrayBuffer,DataView,Uint8ClampedArray,performance,setTimeout,clearTimeout,setInterval,clearInterval,
  requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},atob:value=>Buffer.from(value,"base64").toString("binary"),
  window:{addEventListener(){}, location:{search:'?returnOrigin=http%3A%2F%2Flocalhost%3A5173&nonce=12345678-1234-1234-1234-123456789012&text=나무'},
    opener:{closed:false, postMessage:(value,origin)=>{context.sent={value,origin};}}},fetch:async(url,options={})=>{
    requests.push(url); let payload;
    if(url==="/api/status") payload={ready:true,model:result.model,device:"cpu",capabilities:{samples:true,upload:true}};
    else if(url.startsWith("/api/samples?"))payload={items:[result.sample],total:1};
    else if(url==="/api/predict") {assert.equal(JSON.parse(options.body).sample_id,"fixture");payload=result;}
    else if(url.startsWith("/api/mouth/fixture?"))payload={encoding:"base64_uint8_grayscale",width:96,height:96,
      frame_count:3,total_frame_count:3,start_frame:0,fps:3,audio_to_video_offset_sec:0,
      frames_base64:Buffer.alloc(3*96*96,128).toString("base64")};
    else throw new Error("unexpected fetch "+url);
    return {ok:true,status:200,json:async()=>payload};
  }});
vm.runInContext(fs.readFileSync(path.join(root,"web/phone-lab/playback.js"),"utf8"),context);
vm.runInContext(fs.readFileSync(path.join(root,"web/phone-lab/phonemes.js"),"utf8"),context);
vm.runInContext(fs.readFileSync(path.join(root,"web/phone-lab/recording.js"),"utf8"),context);
vm.runInContext(fs.readFileSync(path.join(root,"web/phone-lab/app.js"),"utf8")+
  "\nglobalThis.uiTest={state,runAnalysis,renderResult,playback,monoWav,canvasPoint,pipelineBridge,setMode};",context);

(async()=>{
  const ui=context.uiTest;
  try {
    await new Promise(resolve=>setImmediate(resolve));
    ui.setMode('samples');
    assert.equal(elements["run-button"].disabled,false);
    await ui.runAnalysis();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(elements["result-per"].textContent,"50.00%");
    assert.equal(elements["prediction-phones"].children[0].tagName,"BUTTON");
    assert.equal(elements["prediction-phones"].children[0].textContent,"ㅏ");
    assert.equal(elements["reference-phones"].children[1].textContent,"ㅣ");
    assert.ok(elements["prediction-phones"].children[0].title.includes("aa"));
    assert.equal(elements["alignment-grid"].children.length,2);
    assert.equal(elements["alignment-grid"].children[1].children[1].textContent,"ㅁ");
    assert.equal(elements["segments-body"].children[0].children[0].textContent,"ㅏ");
    assert.equal(elements["result-mouth"].lastImage.data[0],128);
    assert.equal(elements["result-mouth"].lastImage.data[3],255);
    await ui.playback.play({start_sec:0.1,end_sec:0.3},"fixture segment");
    assert.equal(elements["result-audio"].currentTime,0.1);
    assert.equal(elements["result-audio"].paused,false);
    elements["result-audio"].currentTime=0.31; elements["result-audio"].fire("timeupdate");
    assert.equal(elements["result-audio"].paused,true,"range playback must stop at end");

    const deletion=structuredClone(result);
    deletion.prediction.phones=["aa"]; deletion.alignment.observed.segments=[segments[0]];
    deletion.comparison.alignment[1]={reference:"ii",predicted:null,operation:"deletion",time_status:"context_only",
      start_sec:null,end_sec:null,playback:{start_sec:0.2,end_sec:0.5},requires_review:true};
    ui.renderResult(deletion);
    elements["alignment-grid"].children[1].fire("click");
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(elements["result-audio"].currentTime,0.2);
    assert.ok(elements["selected-range"].textContent.includes("주변 구간"));

    ui.playback.setup({...result,media:{kind:"upload",playback_offset_sec:5}},"blob:test-video",new Blob(["fixture"]));
    await ui.playback.play({start_sec:0.2,end_sec:0.4},"offset fixture");
    assert.equal(elements["result-audio"].currentTime,5.2);
    assert.equal(elements["result-video"].currentTime,5.2);
    assert.equal(elements["result-video"].muted,true);
    elements["result-audio"].fire("pause");
    assert.ok(ui.playback.activeWindow,"stale pause event must not cancel new playback");
    elements["result-audio"].currentTime=5.41; elements["result-audio"].fire("timeupdate");
    assert.equal(elements["result-audio"].paused,true);
    assert.equal(elements["result-video"].paused,true);

    ui.playback.setup(result,null,null);
    elements["result-audio"].readyState=0;
    const pending=ui.playback.play({start_sec:0.1,end_sec:0.3},"stale fixture");
    ui.playback.setup(result,null,null);
    elements["result-audio"].fire("loadedmetadata");
    await pending;
    assert.equal(elements["result-audio"].paused,true,"old media request must not start a new result");

    const wav=ui.monoWav({length:3,sampleRate:48000,numberOfChannels:1,getChannelData:()=>new Float32Array([-1,0,1])});
    const bytes=Buffer.from(await wav.arrayBuffer());
    assert.equal(bytes.toString("ascii",0,4),"RIFF"); assert.equal(bytes.readUInt32LE(24),48000);
    assert.equal(bytes.readInt16LE(44),-32768); assert.equal(bytes.readInt16LE(48),32767);
    ui.state.mode='upload';
    ui.state.result={...result,sample:{id:'upload',text:'다른 문장'}};
    ui.pipelineBridge.fire('click');
    assert.equal(context.sent,undefined,'wrong content must not be sent');
    ui.state.result={...result,sample:{id:'upload',text:'나무'}};
    ui.state.busy=true; ui.pipelineBridge.fire('click');
    assert.equal(context.sent,undefined,'busy result must not be sent');
    ui.state.busy=false; ui.pipelineBridge.fire('click');
    assert.equal(context.sent.origin,'http://localhost:5173');
    assert.equal(context.sent.value.nonce,'12345678-1234-1234-1234-123456789012');
    assert.equal(context.sent.value.result.sample.text,'나무');
    assert.equal(context.sent.value.type,'malbom-phone-result');
    console.log("UI controller smoke passed: playback, recording helpers and explicit local pipeline handoff.");
  } finally { ui.playback.reset(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
