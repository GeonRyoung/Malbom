const el=id=>document.getElementById(id);
const flags={dictionary_corrected:"사전 보정",homograph_review:"동형어 검토",dictionary_morphology_unresolved:"형태 확인 필요",sentence_context_preserved:"문맥 발음 유지",word_alignment_review:"어절 경계 확인 필요"};
let latest=0;
async function run(){
  const serial=++latest;
  el("result").hidden=true;
  el("status").textContent="변환 중…";
  el("submit").disabled=true;
  try {
    const response=await fetch("/api/label",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:el("sentence").value})});
    const r=await response.json();
    if(serial!==latest)return;
    if(!response.ok)throw new Error(r.error?.message||"변환 요청을 처리할 수 없습니다.");
    el("norm").textContent=r.normalized;
    el("raw").textContent=r.raw;
    el("canonical").textContent=r.surface;
    el("phones").textContent=r.phones.join(" ");
    el("items").replaceChildren();
    for(const word of r.words){
      const tr=document.createElement("tr");
      const cells=[word.word,word.canonical,word.phones.join(" "),word.alternatives.join(" / ")||"—",word.flags.filter(x=>flags[x]).map(x=>flags[x]).join(" · ")||"—"];
      for(const text of cells){const td=document.createElement("td");td.textContent=text;tr.append(td);}
      el("items").append(tr);
    }
    el("result").hidden=false;el("status").textContent="";
  }catch(e){if(serial===latest)el("status").textContent=e.message;}
  finally{if(serial===latest)el("submit").disabled=false;}
}
el("form").addEventListener("submit",e=>{e.preventDefault();run();});
for(const b of document.querySelectorAll("[data-example]"))b.addEventListener("click",()=>{el("sentence").value=b.dataset.example;run();});
run();

el("obs-demo").addEventListener("click", async () => {
  const button = el("obs-demo");
  button.disabled = true;
  try {
    const sample = await fetch("/examples/observations.json");
    if (!sample.ok) throw new Error("예제 데이터를 불러오지 못했어요.");
    const response = await fetch("/api/compare-observations", {
      method: "POST", headers: {"Content-Type":"application/json"}, body: await sample.text()
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || "분석이 실패했어요.");
    el("obs-result").textContent = result.sentence_feedback.summary;
  } catch (err) {
    el("obs-result").textContent = err.message;
  } finally {
    button.disabled = false;
  }
});
