// Synthetic API/DOM checks. No browser rendering, codecs, or real ratings are implied.
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname,"..");
const html = fs.readFileSync(path.join(root,"web/phone-lab/review.html"),"utf8");
class Element {
  constructor(tag="div") {
    this.tagName=tag.toUpperCase(); this.children=[]; this.events=new Map(); this.attributes={};
    this.value=""; this.textContent=""; this.hidden=false; this.checked=false; this.disabled=false;
    this.paused=true; this.readyState=1; this.currentTime=0; this.duration=2; this.playbackRate=1;
  }
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  addEventListener(name,fn,options={}){const list=this.events.get(name)||[];list.push({fn,once:options.once});this.events.set(name,list);}
  removeEventListener(name,fn){this.events.set(name,(this.events.get(name)||[]).filter(row=>row.fn!==fn));}
  fire(name,event={}){for(const row of [...(this.events.get(name)||[])]){
    if(row.once)this.removeEventListener(name,row.fn);row.fn({target:this,preventDefault(){},...event});
  }}
  setAttribute(name,value){this.attributes[name]=value;}
  removeAttribute(name){delete this.attributes[name];}
  pause(){const playing=!this.paused;this.paused=true;if(playing)this.fire("pause");}
  play(){this.paused=false;this.fire("play");return Promise.resolve();}
  load(){this.currentTime=0;}
  getContext(){return {createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:image=>this.lastImage=image};}
}
const elements={};
for(const match of html.matchAll(/<([a-z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/g)){
  assert.ok(!elements[match[2]],"duplicate id "+match[2]);
  elements[match[2]]=new Element(match[1]);
}
for(const id of ["status-filter","operation-filter","split-filter"])elements[id].value="all";
elements["auto-next"].checked=true;
const radios=["acceptable","needs_practice","unassessable"].map(value=>{
  const node=new Element("input");node.type="radio";node.value=value;return node;
});
const rows=["match","substitution","deletion"].map((operation,index)=>({
  segment_id:`synthetic:${index}`,sample_id:`sample${index}`,text:"합성 fixture 문장",split:index===1?"validation":"train",
  speaker_id:`speaker${index}`,candidate_operation:operation,target_phone:"aa",predicted_phone:operation==="deletion"?null:"aa",
  state:"pending",review:{assessment_label:null,annotator_id:null,notes:"",error_type:null,reviewed_interval:null,reviewed:false},
  sample:{id:`sample${index}`,duration_sec:2},media:{kind:"prepared",audio_url:`/audio/${index}`,mouth_url:`/mouth/${index}`},
  event:{playback:{start_sec:0.2,end_sec:0.6}}
}));
const server={revision:0,links:0,saves:[],gate:null};
const revision=()=>String(server.revision);
const stats=()=>({total:rows.length,reviewed:rows.filter(row=>row.review.reviewed).length,
  pending:rows.filter(row=>!row.review.reviewed).length,drafts:rows.filter(row=>row.state==="draft").length,
  revision:revision(),feature_bundle_id:"synthetic-bundle"});
const copy=value=>structuredClone(value);
const storage=new Map();
const context=vm.createContext({document:{getElementById:id=>elements[id]||null,createElement:tag=>new Element(tag),
  querySelectorAll:selector=>selector==='input[name="assessment-label"]'?radios:[]},
  console,URL,URLSearchParams,Uint8Array,Uint8ClampedArray,AbortController,setTimeout,clearTimeout,
  requestAnimationFrame:()=>1,cancelAnimationFrame(){},localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
  window:{events:new Map(),addEventListener(name,fn){this.events.set(name,fn);}},
  atob:value=>Buffer.from(value,"base64").toString("binary"),
  fetch:async(url,options={})=>{
    let data,status=200;
    if(url.startsWith("/api/review/items?")){
      const query=new URLSearchParams(url.split("?")[1]);
      data={items:copy(rows.filter(row=>(query.get("status")==="all"||row.state===query.get("status")
        ||query.get("status")==="pending"&&row.state==="draft")
        &&(query.get("split")==="all"||query.get("split")===row.split)
        &&(query.get("operation")==="all"||query.get("operation")===row.candidate_operation))),stats:stats()};
    } else if(url.startsWith("/api/review/item?")){
      const id=new URLSearchParams(url.split("?")[1]).get("id");
      data={...copy(rows.find(row=>row.segment_id===id)),revision:revision(),feature_bundle_id:"synthetic-bundle"};
    } else if(url.startsWith("/mouth/")){
      data={encoding:"base64_uint8_grayscale",width:96,height:96,frame_count:4,total_frame_count:4,
        start_frame:0,fps:2,audio_to_video_offset_sec:0,frames_base64:Buffer.alloc(4*96*96,128).toString("base64")};
    } else if(url==="/api/review/save"){
      const payload=JSON.parse(options.body);server.saves.push(payload);
      if(server.gate){const gate=server.gate;server.gate=null;await gate;}
      if(payload.expected_revision!==revision()) {status=409;data={error:{code:"review_conflict",message:"synthetic conflict"}};}
      else{
        const row=rows.find(row=>row.segment_id===payload.segment_id);
        row.review={assessment_label:payload.assessment_label||null,annotator_id:payload.annotator_id||null,
          notes:payload.notes,error_type:payload.error_type||null,reviewed:payload.reviewed,
          reviewed_interval:payload.reviewed_start_sec!==""?[Number(payload.reviewed_start_sec),Number(payload.reviewed_end_sec)]:null};
        row.state=payload.reviewed?"reviewed":Object.values(row.review).some(Boolean)?"draft":"pending";
        server.revision+=1;
        data={saved:true,item:{...copy(row),revision:revision(),feature_bundle_id:"synthetic-bundle"},stats:stats()};
      }
    } else if(url==="/api/review/link"){
      server.links+=1;data={stats:stats(),report:{training_loss_events:0,validation_metric_events:1,
        assessment_training_ready:false,output:"synthetic/linked-only"}};
    } else throw new Error("unexpected request "+url);
    return {ok:status===200,status,json:async()=>data};
  }});
vm.runInContext(fs.readFileSync(path.join(root,"web/phone-lab/playback.js"),"utf8"),context);
vm.runInContext(fs.readFileSync(path.join(root,"web/phone-lab/phonemes.js"),"utf8"),context);
vm.runInContext(fs.readFileSync(path.join(root,"web/phone-lab/review.js"),"utf8")+
  "\nglobalThis.reviewTest={state,save,changed,flushDraft,loadItem,action,player};",context);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function idle(){for(let index=0;index<100;index++){await tick();if(!context.reviewTest.state.busy)return;}throw new Error("UI did not become idle");}
function choose(value){for(const radio of radios)radio.checked=radio.value===value;radios.find(radio=>radio.checked).fire("change");}

(async()=>{
  const ui=context.reviewTest;
  try{
    await idle();
    assert.equal(elements["review-global-error"].textContent,"");
    assert.equal(elements["target-phone"].textContent,"ㅏ");
    assert.equal(elements["predicted-phone"].textContent,"ㅏ");
    assert.equal(ui.state.item.segment_id,"synthetic:0");
    assert.ok(radios.every(radio=>!radio.checked),"model candidates must never select a human rating");
    assert.equal(elements["review-start"].value,"");
    choose("needs_practice");elements["review-notes"].value="human fixture draft";elements["review-notes"].fire("input");
    await ui.flushDraft();
    assert.equal(server.saves.at(-1).reviewed,false);
    assert.equal(rows[0].state,"draft");
    assert.equal(elements["reviewed-count"].textContent,"0");
    elements["next-review"].fire("click");await idle();
    assert.equal(ui.state.item.segment_id,"synthetic:1");
    assert.ok(radios.every(radio=>!radio.checked),"ratings must not carry over to the next event");
    assert.equal(elements["review-notes"].value,"");

    choose("acceptable");
    const savesBefore=server.saves.length;
    elements["review-form"].fire("submit");await idle();
    assert.equal(server.saves.length,savesBefore,"final rating requires a reviewer id");
    assert.ok(elements["review-save-error"].textContent.includes("평가자"));
    elements["annotator-id"].value="synthetic-reviewer";elements["annotator-id"].fire("input");
    elements["review-form"].fire("submit");await idle();
    assert.equal(server.saves.at(-1).reviewed,true);
    assert.equal(ui.state.item.segment_id,"synthetic:2");
    assert.ok(radios.every(radio=>!radio.checked));
    assert.equal(elements["annotator-id"].value,"synthetic-reviewer");
    elements["play-context"].fire("click");await tick();
    assert.equal(elements["result-audio"].currentTime,0.2);
    assert.ok(elements["selected-range"].textContent.includes("주변"));
    ui.player.stop();

    server.revision+=1;
    elements["review-notes"].value="keep my unsaved note";elements["review-notes"].fire("input");
    await assert.rejects(ui.flushDraft(),error=>error.status===409);
    assert.equal(elements["review-notes"].value,"keep my unsaved note");
    assert.equal(ui.state.blocked,true);
    elements["reload-item"].fire("click");await idle();
    assert.equal(elements["review-notes"].value,"");
    assert.equal(elements["restore-input"].hidden,false);
    elements["restore-input"].fire("click");
    assert.equal(elements["review-notes"].value,"keep my unsaved note");
    await ui.flushDraft();assert.equal(rows[2].review.notes,"keep my unsaved note");

    let release;
    server.gate=new Promise(resolve=>release=resolve);
    elements["review-notes"].value="first";ui.changed();
    const first=ui.save(false);await tick();
    elements["review-notes"].value="second";ui.changed();
    const second=ui.save(false);release();await Promise.all([first,second]);
    assert.equal(rows[2].review.notes,"second","serialized saves must retain the most recent input");
    assert.equal(ui.state.dirty,false);
    assert.equal(server.links,0,"reviewing must not automatically link or train a model");
    elements["link-labels"].fire("click");await idle();
    assert.equal(server.links,1);
    assert.ok(elements["link-result"].textContent.includes("학습은 시작하지"));
    console.log("Review UI smoke passed: no automatic ratings, draft/final distinction, reviewer required, navigation, context replay, conflict recovery, ordered saves, explicit label linking.");
  } finally {clearTimeout(ui.state.timer);ui.player.reset();}
})().catch(error=>{console.error(error);process.exitCode=1;});
