"use strict";

const $ = id => document.getElementById(id);
const labels = {acceptable:"목표에 가까움", needs_practice:"연습 권장", unassessable:"판단 어려움"};
const operations = {match:"일치 후보", substitution:"대치 후보", deletion:"생략 후보", insertion:"삽입 후보"};
const states = {pending:"검토 대기", draft:"초안", reviewed:"검수 완료"};
const radios = () => [...document.querySelectorAll('input[name="assessment-label"]')];
const state = {items:[], item:null, revision:null, bundleId:null, stats:null,
  dirty:false, version:0, timer:null, saves:Promise.resolve(), busy:false, blocked:false, recovery:null};

function message(id, value) { $(id).textContent = value || ""; $(id).hidden = !value; }
async function fetchJSON(url, options = {}) {
  const response = await fetch(url, {cache:"no-store", ...options});
  let data;
  try { data = await response.json(); }
  catch { throw new Error("서버 응답을 읽지 못했습니다. 서버 연결을 확인해 주세요."); }
  if (!response.ok) {
    const error = new Error(data.error?.message || data.error || "요청을 처리하지 못했습니다.");
    error.status = response.status; error.code = data.error?.code || data.code; throw error;
  }
  return data;
}
const player = new SegmentPlayback({fetchJSON});

function stats(value) {
  state.stats = value; state.revision = value.revision; state.bundleId = value.feature_bundle_id;
  for (const name of ["total","reviewed","pending"]) $(`${name}-count`).textContent = value[name].toLocaleString("ko-KR");
  $("draft-count").textContent = value.drafts.toLocaleString("ko-KR");
  $("link-labels").disabled = state.busy || !value.reviewed || state.blocked;
}

function renderList() {
  const list = $("review-list"); list.replaceChildren();
  $("visible-count").textContent = `${state.items.length}개`;
  if (!state.items.length) {
    const empty = document.createElement("p"); empty.className = "muted";
    empty.textContent = "이 조건에 맞는 후보가 없습니다."; list.append(empty);
  }
  for (const item of state.items) {
    const button = document.createElement("button"); button.type = "button";
    button.className = "review-list-item"; button.disabled = state.busy;
    button.setAttribute("aria-pressed", String(item.segment_id === state.item?.segment_id));
    const top = document.createElement("span"); top.className = "review-list-item-top";
    top.textContent = `${KoreanPhones.label(item.target_phone)} → ${KoreanPhones.label(item.predicted_phone)} · ${operations[item.candidate_operation]}`;
    top.title = `목표 ${KoreanPhones.detail(item.target_phone)}, 예측 ${KoreanPhones.detail(item.predicted_phone)}`;
    const text = document.createElement("strong"); text.className = "review-list-text"; text.textContent = item.text;
    const meta = document.createElement("small"); meta.className = "queue-item-meta";
    meta.textContent = `${item.split === "train" ? "학습" : "검증"} · ${item.speaker_id} · ${states[item.state]}`;
    button.append(top,text,meta); button.addEventListener("click", () => action(async () => {
      await flushDraft(); await loadItem(item.segment_id);
    })); list.append(button);
  }
  const index = state.items.findIndex(row => row.segment_id === state.item?.segment_id);
  $("previous-review").disabled = state.busy || index <= 0;
  $("next-review").disabled = state.busy || index < 0 || index >= state.items.length - 1;
  $("item-position").textContent = index >= 0 ? `${index + 1} / ${state.items.length}` : "";
}

function formValue() {
  return {assessment_label:radios().find(input => input.checked)?.value || "",
    annotator_id:$("annotator-id").value.trim(), notes:$("review-notes").value,
    error_type:$("error-type").value, reviewed_start_sec:$("review-start").value,
    reviewed_end_sec:$("review-end").value};
}
function fillForm(review) {
  for (const input of radios()) input.checked = input.value === review.assessment_label;
  $("annotator-id").value = review.annotator_id || rememberedReviewer();
  $("review-notes").value = review.notes || "";
  $("error-type").value = review.error_type || "";
  $("review-start").value = review.reviewed_interval?.[0] ?? "";
  $("review-end").value = review.reviewed_interval?.[1] ?? "";
}
function rememberedReviewer() {
  try { return localStorage.getItem("malbom-reviewer") || ""; } catch { return ""; }
}
function rememberReviewer() {
  try { localStorage.setItem("malbom-reviewer", $("annotator-id").value.trim()); } catch { /* optional preference */ }
}

async function loadItem(id) {
  const item = await fetchJSON(`/api/review/item?id=${encodeURIComponent(id)}`);
  state.item = item; state.revision = item.revision; state.bundleId = item.feature_bundle_id;
  state.dirty = false; state.blocked = false; state.version += 1;
  $("review-empty").hidden = true; $("review-content").hidden = false;
  $("review-text").textContent = item.text;
  $("review-meta").textContent = `${item.split === "train" ? "학습 자료" : "검증 자료"} · 화자 ${item.speaker_id} · ${item.sample_id}`;
  $("item-state").textContent = states[item.state];
  $("target-phone").textContent = KoreanPhones.label(item.target_phone, "∅ (목표 없음)");
  $("predicted-phone").textContent = KoreanPhones.label(item.predicted_phone, "∅ (인식 없음)");
  $("target-phone").title = KoreanPhones.detail(item.target_phone);
  $("predicted-phone").title = KoreanPhones.detail(item.predicted_phone);
  $("candidate-note").textContent = `${operations[item.candidate_operation]} · ${item.candidate_operation === "deletion"
    ? "실제 발음 구간이 확인되지 않아 주변 구간을 재생합니다. 생략으로 확정된 결과가 아닙니다."
    : "CTC 인식과 목표의 비교 결과입니다. 이 정보만으로 발음의 정오를 판단하지 마세요."}`;
  fillForm(item.review);
  for (const id of ["review-start","review-end"]) $(id).max = item.sample.duration_sec;
  $("save-status").textContent = item.review.reviewed ? `검수 완료 · 평가자 ${item.review.annotator_id}`
    : item.state === "draft" ? "저장된 초안입니다. 검수 완료 저장 전에는 학습 라벨로 쓰이지 않습니다." : "저장할 판정을 선택하세요.";
  message("review-save-error", "");
  $("restore-input").hidden = !state.recovery || state.recovery.segment_id !== id;
  player.setup({sample:item.sample, media:item.media});
  $("play-context").disabled = !item.event.playback;
  $("play-context").textContent = item.candidate_operation === "deletion" ? "주변 구간 재생" : "후보 구간 재생";
  renderList();
}

async function loadQueue(preferred = state.item?.segment_id, fallback = 0) {
  const query = new URLSearchParams({status:$("status-filter").value, split:$("split-filter").value,
    operation:$("operation-filter").value, q:$("review-search").value});
  const data = await fetchJSON(`/api/review/items?${query}`);
  state.items = data.items; stats(data.stats);
  const selected = state.items.find(item => item.segment_id === preferred) || state.items[Math.min(fallback,state.items.length-1)];
  if (selected) await loadItem(selected.segment_id);
  else {
    player.reset(); state.item = null; state.dirty = false;
    $("review-content").hidden = true; $("review-empty").hidden = false; renderList();
  }
}

function setBusy(value) {
  state.busy = value;
  for (const id of ["decision-fields","annotator-id","error-type","review-notes","review-start","review-end",
    "set-start","set-end","save-draft","save-reviewed","reload-item","restore-input",
    "status-filter","operation-filter","split-filter","review-search"]) $(id).disabled = value;
  if (state.stats) stats(state.stats);
  renderList();
}
async function action(operation) {
  if (state.busy) return;
  setBusy(true); message("review-global-error", "");
  try { await operation(); }
  catch (error) { message("review-global-error", error.message); }
  finally { setBusy(false); }
}

function validateInput(value, reviewed) {
  if (reviewed && (!labels[value.assessment_label] || !value.annotator_id)) throw new Error("판정과 평가자 ID를 입력한 뒤 검수 완료로 저장해 주세요.");
  const start = value.reviewed_start_sec, end = value.reviewed_end_sec;
  if (Boolean(start) !== Boolean(end) || (start !== "" && !(Number.isFinite(Number(start)) && Number.isFinite(Number(end))
    && Number(start) >= 0 && Number(end) > Number(start) && Number(end) <= state.item.sample.duration_sec))) {
    throw new Error("확인한 시작·종료 시각을 모두 입력하고 녹음 길이 안의 구간인지 확인해 주세요.");
  }
}

function save(reviewed) {
  clearTimeout(state.timer);
  if (!state.item) return Promise.resolve();
  const itemId = state.item.segment_id, version = state.version, value = formValue();
  const job = state.saves.then(async () => {
    if (state.blocked) throw new Error("저장 충돌이 있습니다. 최신 저장 내용을 불러온 뒤 입력을 확인해 주세요.");
    validateInput(value, reviewed);
    $("save-status").textContent = reviewed ? "검수 결과 저장 중…" : "초안 저장 중…";
    const result = await fetchJSON("/api/review/save", {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({...value, segment_id:itemId, reviewed, feature_bundle_id:state.bundleId, expected_revision:state.revision})});
    stats(result.stats);
    const index = state.items.findIndex(item => item.segment_id === itemId);
    if (index >= 0) state.items[index] = result.item;
    if (state.item?.segment_id === itemId) {
      state.item = result.item;
      if (state.version === version) state.dirty = false;
      $("item-state").textContent = states[result.item.state];
      $("save-status").textContent = state.dirty ? "새 입력이 있습니다. 저장 대기 중…"
        : reviewed ? `검수 완료 저장됨 · 평가자 ${value.annotator_id}` : "초안 저장됨 · 아직 학습 라벨로 사용하지 않습니다.";
      message("review-save-error", "");
    }
    renderList(); return result;
  });
  state.saves = job.catch(error => {
    if (error.status === 409) state.blocked = true;
    message("review-save-error", error.message);
    $("save-status").textContent = "저장되지 않았습니다. 현재 입력은 화면에 남아 있습니다.";
    if (state.stats) stats(state.stats);
  });
  return job;
}

function changed() {
  if (!state.item || state.busy) return;
  state.dirty = true; state.version += 1; clearTimeout(state.timer);
  $("save-status").textContent = "초안 저장 대기 중…";
  if (!state.blocked) state.timer = setTimeout(() => { save(false).catch(() => {}); },750);
}
async function flushDraft() {
  clearTimeout(state.timer); await state.saves;
  if (state.dirty) await save(false);
}

for (const input of [...radios(), ...["annotator-id","error-type","review-notes","review-start","review-end"].map($)]) {
  input.addEventListener(input.type === "radio" || input.tagName === "SELECT" ? "change" : "input", changed);
}
$("annotator-id").addEventListener("input", rememberReviewer);
$("save-draft").addEventListener("click", () => action(() => save(false)));
$("review-form").addEventListener("submit", event => {
  event.preventDefault(); action(async () => {
    clearTimeout(state.timer); await state.saves;
    const index = state.items.findIndex(item => item.segment_id === state.item?.segment_id);
    const next = state.items[index+1]?.segment_id;
    await save(true);
    if ($("auto-next").checked) await loadQueue(next || state.item.segment_id, index);
  });
});
for (const [id, step] of [["previous-review",-1],["next-review",1]]) $(id).addEventListener("click", () => action(async () => {
  const index = state.items.findIndex(item => item.segment_id === state.item?.segment_id);
  const target = state.items[index+step]; if (!target) return;
  await flushDraft(); await loadItem(target.segment_id);
}));
for (const id of ["status-filter","operation-filter","split-filter"]) $(id).addEventListener("change", () => action(async () => {
  await flushDraft(); await loadQueue();
}));
let searchTimer;
$("review-search").addEventListener("input", () => {
  clearTimeout(searchTimer); searchTimer = setTimeout(() => action(async () => {
    await flushDraft(); await loadQueue();
  }),300);
});
$("reload-item").addEventListener("click", () => action(async () => {
  clearTimeout(state.timer); await state.saves;
  if (state.dirty) state.recovery = {segment_id:state.item.segment_id, value:formValue()};
  await loadQueue();
}));
$("restore-input").addEventListener("click", () => {
  if (state.recovery?.segment_id !== state.item?.segment_id) return;
  const value = state.recovery.value;
  fillForm({...value,reviewed_interval:value.reviewed_start_sec !== "" ? [value.reviewed_start_sec,value.reviewed_end_sec] : null});
  changed(); $("restore-input").hidden = true;
});
$("play-context").addEventListener("click", () => player.play(state.item?.event.playback,
  state.item?.candidate_operation === "deletion" ? "생략 후보 주변" : "후보 구간"));
$("play-utterance").addEventListener("click", () => {
  if (state.item) player.play({start_sec:0,end_sec:state.item.sample.duration_sec}, "문장 전체");
});
for (const [id, field] of [["set-start","review-start"],["set-end","review-end"]]) $(id).addEventListener("click", () => {
  if (!state.item || !player.master || state.busy) return;
  $(field).value = Math.min(state.item.sample.duration_sec, Math.max(0,player.master.currentTime-player.offset)).toFixed(2); changed();
});
$("link-labels").addEventListener("click", () => action(async () => {
  await flushDraft();
  const result = await fetchJSON("/api/review/link", {method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({feature_bundle_id:state.bundleId, expected_revision:state.revision})});
  stats(result.stats);
  const report = result.report;
  message("link-result", `검수 라벨 연결 완료 · 학습 ${report.training_loss_events}개 / 검증 ${report.validation_metric_events}개. `
    + `${report.assessment_training_ready ? "학습·검증 라벨이 연결됐습니다. 표본 수와 분포를 검토한 뒤 학습하세요." : "학습과 검증용 판정 라벨을 더 검수해 주세요."} 모델 학습은 시작하지 않았습니다. 저장 위치: ${report.output}`);
}));
window.addEventListener("beforeunload", event => { if (state.dirty) { event.preventDefault(); event.returnValue = ""; } });
window.addEventListener("pagehide", () => player.reset());

action(async () => {
  await loadQueue(); $("review-connection").textContent = "로컬 검수 연결됨";
}).catch(error => message("review-global-error", error.message));
