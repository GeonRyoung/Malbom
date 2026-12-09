"use strict";

const $ = (id) => document.getElementById(id);
const state = {
  status: null, mode: "samples", samples: [], total: 0, offset: 0, limit: 20,
  selected: null, query: "", busy: false, result: null, videoFile: null,
  videoURL: null, duration: 0, roi: null, dragStart: null, sampleRequest: 0,
  searchTimer: null, elapsedTimer: null, started: 0, initializing: false,
  resultAudioBlob: null,
  recordedAudio: null, recordedDuration: null,
};
const operationLabels = {match: "일치", substitution: "대치", deletion: "생략", insertion: "삽입"};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

const playback = new SegmentPlayback({fetchJSON, formatNumber:number});
const camera = new CameraRecording({
  preview: $("camera-preview"), encodeWav: monoWav,
  onState(phase, text) {
    $("camera-preview").hidden = ["idle", "opening"].includes(phase);
    $("camera-open").hidden = phase !== "idle";
    $("record-start").hidden = phase !== "preview";
    $("record-stop").hidden = phase !== "recording";
    $("camera-close").hidden = phase === "idle";
    $("camera-status").textContent = text;
    updateRunButton();
  },
  onError(message) { showError("camera-error", message); },
  onComplete({video, audio, duration}) {
    chooseVideo(video, {audio, duration});
    $("camera-status").textContent = "녹화 완료. 아래에서 입 영역을 지정한 뒤 음소 분석하기를 눌러 주세요.";
    $("upload-subtitle").textContent = `${number(duration, 1)}초 녹화 · 영상과 음성 준비 완료`;
  },
});

function number(value, digits = 1) {
  return Number.isFinite(Number(value)) ? Number(value).toLocaleString("ko-KR", {maximumFractionDigits: digits}) : "—";
}

function percent(value) {
  return typeof value === "number" && Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : "—";
}

async function fetchJSON(path, options = {}) {
  let response;
  try { response = await fetch(path, options); }
  catch { throw new Error("로컬 서버에 연결할 수 없습니다. VS Code의 음소 테스트 웹 작업이 실행 중인지 확인한 뒤 다시 시도하세요."); }
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error(`서버 응답을 읽을 수 없습니다. (HTTP ${response.status})`); }
  if (!response.ok) throw new Error(payload?.error?.message || `분석 요청을 처리하지 못했습니다. (HTTP ${response.status})`);
  return payload;
}

function showError(id, message) {
  $(id).textContent = message || "";
  $(id).hidden = !message;
}

function applyStatus(status) {
  state.status = status;
  $("media-controls").disabled = !status.capabilities?.upload;
  $("media-mode-note").textContent = status.capabilities?.upload
    ? "로컬 연구 모드 · 녹화물을 이 PC의 Python 프로세스로 전달합니다."
    : "관측값 전용 모드입니다. 카메라 연구용 비교는 실행 시 -LocalMedia로 켤 수 있습니다.";
  const ready = Boolean(status.ready);
  $("connection").className = `status-badge ${ready ? "connected" : "failed"}`;
  $("connection-text").textContent = ready ? "모델 연결됨" : "모델 확인 필요";
  const model = status.model || {};
  const device = String(status.device || model.device || "").toUpperCase();
  $("model-label").textContent = [model.epoch ? `g2pk2 · Epoch ${model.epoch}` : "학습 모델", "AV", device].filter(Boolean).join(" · ");
  const details = [];
  if (typeof model.validation_per === "number") details.push(`전체 검증 PER ${percent(model.validation_per)}`);
  if (model.counts?.validation) details.push(`검증 ${number(model.counts.validation, 0)}문장`);
  $("model-detail").textContent = details.join(" · ") || "학습한 음소 CTC 모델";
  if (status.capabilities?.embedded_audio === false) {
    $("audio-hint").textContent = "영상 음성을 브라우저에서 읽어 사용합니다. 지원되지 않는 코덱이면 같은 시점의 WAV를 따로 선택하세요.";
  }
  updateRunButton();
}

async function initialize() {
  if (state.initializing || state.busy) return;
  state.initializing = true;
  $("refresh-status").disabled = true;
  showError("global-error", "");
  const results = await Promise.allSettled([fetchJSON("/api/status"), loadSamples()]);
  const messages = [];
  if (results[0].status === "fulfilled") {
    applyStatus(results[0].value);
    if (!results[0].value.ready) messages.push(results[0].value.error?.message || results[0].value.scope || "모델을 사용할 수 없습니다. 서버 터미널의 안내를 확인하세요.");
  } else {
    state.status = null;
    $("connection").className = "status-badge failed";
    $("connection-text").textContent = "연결 안 됨";
    $("model-label").textContent = "서버 연결 필요";
    $("model-detail").textContent = "VS Code에서 음소 테스트 웹 작업을 실행하세요.";
    messages.push(results[0].reason.message);
  }
  if (results[1].status === "rejected") messages.push(results[1].reason.message);
  showError("global-error", [...new Set(messages)].join("\n"));
  state.initializing = false;
  $("refresh-status").disabled = false;
  updateRunButton();
}

async function loadSamples() {
  const ticket = ++state.sampleRequest;
  $("sample-count").textContent = "샘플 불러오는 중";
  $("previous-page").disabled = true;
  $("next-page").disabled = true;
  const params = new URLSearchParams({limit: String(state.limit), offset: String(state.offset)});
  if (state.query) params.set("q", state.query);
  try {
    const payload = await fetchJSON(`/api/samples?${params}`);
    if (ticket !== state.sampleRequest) return;
    state.samples = payload.items || [];
    state.total = payload.total || 0;
    renderSamples();
    if (!state.selected && state.samples.length) selectSample(state.samples[0]);
  } catch (error) {
    if (ticket !== state.sampleRequest) return;
    $("sample-count").textContent = "불러오기 실패";
    $("sample-list").replaceChildren(element("p", "muted", "검증 샘플을 불러오지 못했습니다. 오른쪽 위 새로고침을 눌러 다시 연결하세요."));
    throw error;
  }
}

function renderSamples() {
  const list = $("sample-list");
  list.replaceChildren();
  if (!state.samples.length) list.append(element("p", "muted", "검색한 문장이 없습니다. 다른 단어나 샘플 ID로 찾아보세요."));
  for (const sample of state.samples) {
    const label = element("label", "sample-option");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "sample";
    radio.value = sample.id;
    radio.checked = state.selected?.id === sample.id;
    radio.disabled = state.busy;
    radio.addEventListener("change", () => selectSample(sample));
    const content = element("span", "sample-content");
    content.append(element("span", "sample-text", sample.text || sample.id));
    const meta = [sample.speaker_id, sample.duration_sec != null ? `${number(sample.duration_sec)}초` : "", sample.id].filter(Boolean);
    content.append(element("span", "sample-meta", meta.join(" · ")));
    label.append(radio, content);
    list.append(label);
  }
  $("sample-count").textContent = `${state.query ? "검색 결과" : "전체"} ${number(state.total, 0)}문장`;
  $("page-label").textContent = state.total ? `${number(state.offset + 1, 0)}–${number(Math.min(state.offset + state.samples.length, state.total), 0)}` : "0";
  $("previous-page").disabled = state.busy || state.offset <= 0;
  $("next-page").disabled = state.busy || state.offset + state.samples.length >= state.total;
}

function selectSample(sample) {
  if (state.busy) return;
  state.selected = sample;
  $("selected-sample").hidden = false;
  $("selected-text").textContent = sample.text || sample.id;
  $("sample-audio").pause();
  $("sample-audio").src = `/api/media/${encodeURIComponent(sample.id)}`;
  for (const radio of document.querySelectorAll('input[name="sample"]')) radio.checked = radio.value === sample.id;
  clearResult();
  updateRunButton();
}

function setMode(mode) {
  if (state.busy) return;
  if (mode !== "upload" && camera.active) camera.cancel();
  state.mode = mode;
  for (const id of ["samples", "upload"]) {
    const active = id === mode;
    $(`${id}-tab`).classList.toggle("active", active);
    $(`${id}-tab`).setAttribute("aria-selected", String(active));
    $(`${id}-tab`).tabIndex = active ? 0 : -1;
    $(`${id}-panel`).hidden = !active;
  }
  clearResult();
  updateRunButton();
}

function updateRunButton() {
  const ready = Boolean(state.status?.ready);
  const available = state.mode === "samples" ? Boolean(state.selected) : Boolean(state.videoFile && state.roi);
  const capability = state.mode === "samples" ? state.status?.capabilities?.samples !== false : state.status?.capabilities?.upload !== false;
  $("run-button").disabled = state.busy || camera.active || !ready || !available || !capability;
  for (const id of ["camera-open", "record-start", "record-stop", "camera-close"]) $(id).disabled = state.busy;
  $("audio-file").disabled = state.busy || Boolean(state.recordedAudio);
  $("run-label").textContent = state.busy ? "분석 중…" : "음소 분석하기";
  $("run-icon").textContent = state.busy ? "◌" : "▷";
  let hint = state.mode === "samples" ? "실제 학습 모델로 선택한 문장을 분석합니다." : "선택한 영상과 음성으로 AV 모델을 실행합니다.";
  if (!ready) hint = "모델 연결을 확인한 뒤 분석할 수 있습니다.";
  else if (!capability) hint = "서버에서 이 입력 방식을 사용할 수 없습니다.";
  else if (state.mode === "samples" && !state.selected) hint = "테스트할 검증 문장을 선택하세요.";
  else if (state.mode === "upload" && !state.videoFile) hint = "정면에서 말하는 짧은 영상을 선택하세요.";
  else if (state.mode === "upload" && !state.roi) hint = "영상에서 입 영역을 선택하세요.";
  else if (state.mode === "upload" && state.status?.capabilities?.max_clip_seconds) hint = `한 번에 ${state.status.capabilities.max_clip_seconds}초 이하 구간을 분석합니다.`;
  if (state.busy) hint = "첫 영상 분석은 모델을 불러오는 시간이 추가될 수 있습니다.";
  else if (camera.active) hint = "녹화를 종료한 뒤 입 영역을 지정하고 분석하세요.";
  $("run-hint").textContent = hint;
}

function clearResult() {
  playback.reset();
  state.resultAudioBlob = null;
  state.result = null;
  $("result-content").hidden = true;
  $("empty-result").hidden = false;
  $("export-result").disabled = true;
  showError("result-error", "");
}

function setBusy(busy) {
  state.busy = busy;
  document.body.classList.toggle("is-busy", busy);
  document.querySelector(".result-panel").setAttribute("aria-busy", String(busy));
  $("analysis-progress").hidden = !busy;
  $("refresh-status").disabled = busy;
  for (const control of document.querySelectorAll(".input-panel input, .input-panel textarea, .tabs button, #clear-roi")) control.disabled = busy;
  $("previous-page").disabled = busy || state.offset <= 0;
  $("next-page").disabled = busy || state.offset + state.samples.length >= state.total;
  if (busy) {
    state.started = performance.now();
    $("elapsed-time").textContent = "0초";
    state.elapsedTimer = setInterval(() => { $("elapsed-time").textContent = `${Math.floor((performance.now() - state.started) / 1000)}초`; }, 500);
  } else {
    clearInterval(state.elapsedTimer);
    state.elapsedTimer = null;
  }
  updateRunButton();
}

function updateProgress(title, detail) {
  $("progress-title").textContent = title;
  $("progress-detail").textContent = detail;
}

function selectedInterval() {
  const start = Number($("start-sec").value || 0);
  const endRaw = $("end-sec").value;
  const end = endRaw === "" ? state.duration : Number(endRaw);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > state.duration + 0.05) throw new Error("분석할 시작·종료 시간을 영상 길이 안에서 지정하세요.");
  const maximum = state.status?.capabilities?.max_clip_seconds;
  if (maximum && end - start > maximum + 0.01) throw new Error(`분석 구간은 ${maximum}초 이하여야 합니다. 시작·종료 시간을 줄여주세요.`);
  return {start, end};
}

function monoWav(buffer) {
  const samples = buffer.length;
  const bytes = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(bytes);
  const writeText = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  writeText(0, "RIFF"); view.setUint32(4, 36 + samples * 2, true); writeText(8, "WAVE");
  writeText(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * 2, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); writeText(36, "data"); view.setUint32(40, samples * 2, true);
  const channels = Array.from({length: buffer.numberOfChannels}, (_, c) => buffer.getChannelData(c));
  for (let i = 0; i < samples; i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i];
    sample = Math.max(-1, Math.min(1, sample / channels.length));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
  }
  return new Blob([bytes], {type: "audio/wav"});
}

async function extractBrowserAudio(file) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) throw new Error("이 브라우저에서 영상의 음성을 읽을 수 없습니다. 같은 시점부터 녹음된 WAV 파일을 '별도 음성 파일'에 선택하세요.");
  let context;
  try {
    context = new AudioContextClass();
    const audio = await context.decodeAudioData(await file.arrayBuffer());
    if (!audio.length || !audio.numberOfChannels) throw new Error("empty audio");
    return monoWav(audio);
  } catch {
    throw new Error("영상의 음성을 읽지 못했습니다. 브라우저가 이 코덱을 지원하지 않거나 음성 트랙이 없을 수 있습니다. 같은 시점부터 녹음된 WAV 파일을 '별도 음성 파일'에 선택해 다시 분석하세요.");
  } finally {
    if (context && context.state !== "closed") await context.close().catch(() => {});
  }
}

async function runAnalysis() {
  if (state.busy || $("run-button").disabled) return;
  clearResult();
  $("empty-result").hidden = true;
  setBusy(true);
  try {
    let result;
    if (state.mode === "samples") {
      updateProgress("선택한 문장의 음소를 분석하고 있습니다.", "학습된 CTC 출력부로 실제 예측 음소열을 계산합니다.");
      result = await fetchJSON("/api/predict", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({sample_id: state.selected.id})});
    } else {
      const {start, end} = selectedInterval();
      const form = new FormData();
      form.append("video", state.videoFile);
      if (state.recordedAudio) form.append("camera_recording", "1");
      form.append("roi", JSON.stringify(state.roi));
      form.append("start_sec", String(start));
      form.append("end_sec", String(end));
      const reference = $("reference-text").value.trim();
      if (reference) form.append("reference_text", reference);
      const audioFile = state.recordedAudio || $("audio-file").files[0];
      if (audioFile) { form.append("audio", audioFile); state.resultAudioBlob = audioFile; }
      else if (!state.status?.capabilities?.embedded_audio) {
        updateProgress("영상의 음성을 준비하고 있습니다.", "브라우저에서 음성 트랙을 읽어 WAV로 변환합니다.");
        state.resultAudioBlob = await extractBrowserAudio(state.videoFile);
        form.append("audio", state.resultAudioBlob, "video-audio.wav");
      }
      updateProgress("영상과 음성에서 음소를 분석하고 있습니다.", "입 영역의 영상 특징과 음성 특징을 결합해 실제 AV 모델을 실행합니다.");
      result = await fetchJSON("/api/predict-upload", {method: "POST", body: form});
    }
    state.result = result;
    renderResult(result);
  } catch (error) {
    $("empty-result").hidden = false;
    showError("result-error", error.message || "분석 중 오류가 발생했습니다. 입력을 확인하고 다시 시도하세요.");
  } finally {
    setBusy(false);
  }
}

function appendPhones(target, phones) {
  target.replaceChildren();
  if (!phones?.length) {
    target.append(element("span", "muted", "출력된 음소가 없습니다."));
    return;
  }
  for (const [index,phone] of phones.entries()) {
    const segment = target.id === "prediction-phones" ? state.result?.alignment?.observed?.segments?.[index] : null;
    const label = KoreanPhones.label(phone);
    const chip = element(segment ? "button" : "span", "phone-chip", label);
    if (segment) { chip.type = "button"; chip.classList.add("phone-play"); chip.addEventListener("click", () => playback.play(segment.playback, `인식 음소 ${label}`)); }
    chip.title = KoreanPhones.detail(phone);
    chip.setAttribute("aria-label", label);
    target.append(chip);
  }
}

function renderSentenceFeedback(feedback, alignment) {
  const section = $("sentence-feedback");
  section.hidden = !feedback;
  if (!feedback) return;
  const {text, findings, words} = feedback;
  const line = $("feedback-sentence");
  line.replaceChildren();
  $("feedback-count").textContent = findings.length ? `인식 차이 ${findings.length}건` : "정답";
  const guide = feedback.normalized ? "숫자·영문을 한글로 풀어 쓴 문장입니다. " : "";
  $("feedback-guide").textContent = guide + (findings.length ? "밑줄 친 글자를 누르면 설명을 볼 수 있어요. ＋는 소리가 추가로 인식된 경계예요." : "");
  $("feedback-summary").textContent = feedback.summary;
  const panel = $("feedback-details");
  function details(items) {
    panel.replaceChildren();
    items.forEach(f => {
      const row = element("div", "feedback-detail");
      row.append(element("strong", "", f.title + " · " + operationLabels[f.operation]), element("p", "", [f.message, f.practice].filter(Boolean).join(" ")));
      if (f.note) row.append(element("small", "field-hint", f.note));
      const clip = alignment[f.event]?.playback;
      if (clip) {
        const play = element("button", "text-button", "▶ 주변 구간 재생");
        play.type = "button";
        play.onclick = () => playback.play(clip, f.title);
        row.append(play);
      }
      panel.append(row);
    });
    if (items.length && items.length < findings.length) {
      const all = element("button", "text-button", "차이 전체 보기");
      all.type = "button";
      all.onclick = () => select(null, findings);
      panel.append(all);
    }
  }
  function select(button, items) {
    for (const b of line.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === button));
    details(items);
  }
  function marker(parent, label, items) {
    const b = element("button", "feedback-mark", label);
    b.type = "button";
    b.setAttribute("aria-label", items[0].title + " · " + items.map(f => operationLabels[f.operation]).join(", "));
    b.setAttribute("aria-pressed", "false");
    b.onclick = () => select(b, items);
    parent.append(b);
  }
  let group = line;
  for (let i = 0; i <= text.length; i++) {
    const edges = findings.filter(f => f.boundary && f.start === i);
    if (edges.length) marker(line, "＋", edges);
    if (i === text.length) break;
    const wi = words.findIndex(w => w.start <= i && i < w.end);
    if (wi < 0) group = line;
    else if (i === words[wi].start || edges.length) {
      group = element("span", findings.some(f => f.word_index === wi) ? "feedback-word affected" : "feedback-word");
      line.append(group);
    }
    const items = findings.filter(f => !f.boundary && f.start != null && f.start <= i && i < f.end);
    if (items.length) marker(group, text[i], items);
    else group.append(document.createTextNode(text[i]));
  }
  details(findings);
}

function renderResult(result) {
  state.result = result;
  const prediction = result.prediction || {};
  const reference = result.reference;
  const comparison = result.comparison;
  renderSentenceFeedback(result.sentence_feedback, comparison?.alignment || []);
  playback.setup(result, state.videoURL, state.resultAudioBlob);
  $("playback-caption").textContent = result.alignment
    ? "아래 음소나 비교 칸을 누르면 주변 소리와 함께 재생합니다. 시간은 분석 구간 기준입니다."
    : "시간 정렬 결과가 없습니다. 웹 서버를 종료하고 다시 실행한 뒤 분석해 주세요.";
  $("empty-result").hidden = true;
  $("result-content").hidden = false;
  $("export-result").disabled = false;
  $("result-text").textContent = result.sample?.text || result.sample?.id || "업로드한 영상";
  const meta = [];
  if (result.sample?.split === "validation") meta.push("검증 샘플");
  if (result.sample?.duration_sec != null) meta.push(`입력 ${number(result.sample.duration_sec, 2)}초`);
  if (result.model?.epoch) meta.push(`Epoch ${result.model.epoch}`);
  if (result.model?.device) meta.push(String(result.model.device).toUpperCase());
  if (result.timing?.inference_sec != null) meta.push(`추론 ${number(result.timing.inference_sec, 2)}초`);
  $("result-meta").textContent = meta.join(" · ");
  $("result-per").textContent = comparison ? percent(comparison.per) : "—";
  $("per-detail").textContent = comparison ? "원본 음소 비교 기준 · 삽입 포함" : "목표 문장 없이 음소 인식만 수행";
  for (const key of ["substitutions", "deletions", "insertions"]) $("result-" + key).textContent = comparison ? number(comparison[key], 0) : "—";
  appendPhones($("prediction-phones"), prediction.phones);
  $("prediction-count").textContent = `${number(prediction.phones?.length || 0, 0)}개`;
  $("reference-section").hidden = !reference;
  $("chosen-variants").textContent = (reference?.selected_alternatives || []).map(v => v.word + " → [" + v.accepted + "]").join(" · ");
  if (reference) appendPhones($("reference-phones"), reference.phones);
  $("alignment-section").hidden = !comparison;
  $("alignment-grid").replaceChildren();
  if (comparison) {
    const ignored = new Set(result.sentence_feedback?.ignored_insertion_events);
    for (const [index, item] of (comparison.alignment || []).entries()) {
      if (ignored.has(index)) continue;
      const operation = Object.hasOwn(operationLabels, item.operation) ? item.operation : "match";
      const cell = element("button", `alignment-cell ${operation}`);
      cell.type = "button";
      const label = operation === "match" ? "일치" : `${operationLabels[operation]} 후보`;
      const context = item.time_status === "context_only" ? " · 주변 구간" : "";
      cell.title = `${label}: 목표 ${KoreanPhones.detail(item.reference)}, 예측 ${KoreanPhones.detail(item.predicted)}${context}`;
      cell.setAttribute("aria-label", `${label}: 목표 ${KoreanPhones.label(item.reference, "없음")}, 예측 ${KoreanPhones.label(item.predicted, "없음")}${context}`);
      cell.append(element("span", "", KoreanPhones.label(item.reference)), element("span", "", KoreanPhones.label(item.predicted)));
      cell.append(element("small", "event-operation", label + context));
      cell.disabled = !item.playback;
      cell.addEventListener("click", () => {
        for (const button of $("alignment-grid").children) button.setAttribute("aria-pressed", "false");
        cell.setAttribute("aria-pressed", "true"); playback.play(item.playback, label + context);
      });
      $("alignment-grid").append(cell);
    }
  }
  const quality = result.alignment;
  $("alignment-quality").hidden = !quality?.requires_review;
  $("alignment-quality").textContent = quality?.reference?.status === "unavailable"
    ? "목표 음소의 시간 정렬을 완성하지 못했습니다. 관측된 음소와 주변 구간을 확인해 주세요."
    : "인식 차이 또는 불확실한 정렬이 포함돼 있습니다. 해당 구간을 듣고 확인해 주세요. 발음 오류 판정은 아직 수행하지 않습니다.";
  const segments = result.alignment?.observed?.segments || (Array.isArray(prediction.segments) ? prediction.segments : []);
  $("segments-section").hidden = !segments.length;
  $("segments-section").open = false;
  $("segments-body").replaceChildren();
  for (const segment of segments) {
    const row = element("tr");
    for (const value of [KoreanPhones.label(segment.phone), `${number(segment.start_sec, 3)}초`, `${number(segment.end_sec, 3)}초`, percent(segment.confidence)]) row.append(element("td", "", value));
    row.children[0].title = KoreanPhones.detail(segment.phone);
    const control = element("td"), button = element("button", "text-button", "▶ 재생");
    button.type = "button"; button.disabled = !segment.playback;
    button.setAttribute("aria-label", `${KoreanPhones.label(segment.phone)} 음소 구간 재생`);
    button.addEventListener("click", () => playback.play(segment.playback, `인식 음소 ${KoreanPhones.label(segment.phone)}`));
    control.append(button); row.append(control); $("segments-body").append(row);
  }
  $("result-notices").replaceChildren();
  for (const notice of result.notices || []) $("result-notices").append(element("p", "", notice));
}

function drawROI() {
  const canvas = $("roi-canvas");
  const video = $("upload-video");
  if (!canvas.width || !video.videoWidth || video.readyState < 2) return;
  const context = canvas.getContext("2d");
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  if (state.roi) {
    const {x, y, width, height} = state.roi;
    context.fillStyle = "rgba(10, 32, 20, 0.42)";
    context.beginPath();
    context.rect(0, 0, canvas.width, canvas.height);
    context.rect(x + width, y, -width, height);
    context.fill("evenodd");
    context.strokeStyle = "#8ce2ab";
    context.lineWidth = Math.max(2, canvas.width / 250);
    context.strokeRect(x, y, width, height);
    const handle = Math.max(4, canvas.width / 90);
    context.fillStyle = "#d5ffe1";
    for (const [cornerX, cornerY] of [[x, y], [x + width, y], [x, y + height], [x + width, y + height]]) context.fillRect(cornerX - handle / 2, cornerY - handle / 2, handle, handle);
  }
  $("roi-prompt").hidden = Boolean(state.roi);
}

function writeROIInputs() {
  for (const name of ["x", "y", "width", "height"]) $("roi-" + name).value = state.roi ? String(state.roi[name]) : "";
}

function readROIInputs() {
  if (state.busy || !state.videoFile) return;
  const values = Object.fromEntries(["x", "y", "width", "height"].map((key) => [key, Number($("roi-" + key).value)]));
  const video = $("upload-video");
  if (Object.values(values).every(Number.isInteger) && values.width >= 8 && values.height >= 8 && values.x >= 0 && values.y >= 0 && values.x + values.width <= video.videoWidth && values.y + values.height <= video.videoHeight) {
    state.roi = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Math.round(v)]));
    showError("result-error", "");
  } else {
    state.roi = null;
  }
  drawROI();
  updateRunButton();
}

function canvasPoint(event) {
  const canvas = $("roi-canvas");
  const bounds = canvas.getBoundingClientRect();
  return {x: Math.max(0, Math.min(canvas.width, Math.round((event.clientX - bounds.left) / bounds.width * canvas.width))), y: Math.max(0, Math.min(canvas.height, Math.round((event.clientY - bounds.top) / bounds.height * canvas.height)))};
}

function updateDrag(event) {
  if (!state.dragStart) return;
  const point = canvasPoint(event);
  const width = Math.abs(point.x - state.dragStart.x);
  const height = Math.abs(point.y - state.dragStart.y);
  state.roi = width >= 8 && height >= 8 ? {x: Math.min(point.x, state.dragStart.x), y: Math.min(point.y, state.dragStart.y), width, height} : null;
  writeROIInputs();
  drawROI();
  updateRunButton();
}

function chooseVideo(file, recorded = null) {
  if (!file || state.busy) return;
  const maximum = state.status?.capabilities?.max_upload_bytes;
  if (maximum && file.size > maximum) { showError("result-error", `영상 파일이 너무 큽니다. ${number(maximum / 1024 / 1024, 0)}MB 이하 파일을 선택하세요.`); return; }
  if (camera.active) camera.cancel();
  clearResult();
  state.videoFile = file;
  state.recordedAudio = recorded?.audio || null;
  state.recordedDuration = recorded?.duration || null;
  $("audio-file").value = "";
  $("audio-file").disabled = Boolean(state.recordedAudio);
  state.roi = null;
  state.duration = 0;
  state.dragStart = null;
  writeROIInputs();
  $("video-tools").hidden = false;
  $("upload-title").textContent = file.name;
  $("upload-subtitle").textContent = `${number(file.size / 1024 / 1024, 1)} MB · 다른 파일을 선택하려면 클릭`;
  $("roi-prompt").hidden = false;
  $("roi-prompt").textContent = "영상 프레임 불러오는 중";
  $("start-sec").value = "0";
  $("end-sec").value = "";
  const video = $("upload-video");
  video.pause();
  if (state.videoURL) URL.revokeObjectURL(state.videoURL);
  state.videoURL = URL.createObjectURL(file);
  video.src = state.videoURL;
  video.load();
  updateRunButton();
}

$("upload-video").addEventListener("loadedmetadata", () => {
  const video = $("upload-video");
  state.duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : state.recordedDuration;
  if (!state.duration || state.duration <= 0) {
    showError("result-error", "영상 길이를 확인하지 못했습니다. 다른 영상으로 다시 시도해 주세요.");
    return;
  }
  $("roi-canvas").width = video.videoWidth;
  $("roi-canvas").height = video.videoHeight;
  $("video-info").textContent = `${video.videoWidth} × ${video.videoHeight}px · ${number(state.duration, 2)}초 · 입 영역은 원본 픽셀 기준`;
  $("roi-x").max = String(video.videoWidth - 1);
  $("roi-y").max = String(video.videoHeight - 1);
  $("roi-width").max = String(video.videoWidth);
  $("roi-height").max = String(video.videoHeight);
  $("start-sec").max = String(state.duration);
  $("end-sec").max = String(state.duration);
  const maximum = state.status?.capabilities?.max_clip_seconds;
  $("end-sec").value = String(Math.min(state.duration, maximum || state.duration));
  $("roi-prompt").textContent = "입 전체를 감싸도록 선택";
  if (state.duration > 0.1) video.currentTime = Math.min(0.1, state.duration / 2);
  drawROI();
});
for (const eventName of ["loadeddata", "seeked", "pause"]) $("upload-video").addEventListener(eventName, drawROI);
$("upload-video").addEventListener("error", () => { state.roi = null; updateRunButton(); showError("result-error", "이 브라우저에서 영상을 열 수 없습니다. MP4(H.264) 또는 WebM 파일로 다시 선택하세요."); });
$("video-file").addEventListener("change", (event) => chooseVideo(event.target.files[0]));
$("camera-open").addEventListener("click", () => { if (!state.busy) { showError("camera-error", ""); camera.open(); } });
$("record-start").addEventListener("click", () => { if (!state.busy) camera.start(); });
$("record-stop").addEventListener("click", () => camera.stop());
$("camera-close").addEventListener("click", () => camera.cancel());
$("clear-roi").addEventListener("click", () => { if (!state.busy) { state.roi = null; writeROIInputs(); drawROI(); updateRunButton(); } });
for (const key of ["x", "y", "width", "height"]) $("roi-" + key).addEventListener("input", readROIInputs);
$("roi-canvas").addEventListener("pointerdown", (event) => {
  if (state.busy || !state.videoFile || $("upload-video").readyState < 2) return;
  event.preventDefault();
  $("upload-video").pause();
  state.dragStart = canvasPoint(event);
  $("roi-canvas").setPointerCapture(event.pointerId);
});
$("roi-canvas").addEventListener("pointermove", updateDrag);
$("roi-canvas").addEventListener("pointerup", (event) => { updateDrag(event); state.dragStart = null; });
$("roi-canvas").addEventListener("pointercancel", () => { state.dragStart = null; });
$("drop-zone").addEventListener("dragover", (event) => { event.preventDefault(); if (!state.busy) $("drop-zone").classList.add("dragging"); });
$("drop-zone").addEventListener("dragleave", () => $("drop-zone").classList.remove("dragging"));
$("drop-zone").addEventListener("drop", (event) => { event.preventDefault(); $("drop-zone").classList.remove("dragging"); chooseVideo(event.dataTransfer.files[0]); });
for (const mode of ["samples", "upload"]) {
  $(`${mode}-tab`).addEventListener("click", () => setMode(mode));
  $(`${mode}-tab`).addEventListener("keydown", (event) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const target = event.key === "Home" ? "samples" : event.key === "End" ? "upload" : mode === "samples" ? "upload" : "samples";
      setMode(target);
      $(`${target}-tab`).focus();
    }
  });
}
$("sample-search").addEventListener("input", () => {
  clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(async () => {
    state.query = $("sample-search").value.trim();
    state.offset = 0;
    try { await loadSamples(); } catch (error) { showError("global-error", error.message); }
  }, 250);
});
for (const [id, direction] of [["previous-page", -1], ["next-page", 1]]) $(id).addEventListener("click", async () => {
  if (state.busy) return;
  state.offset = Math.max(0, state.offset + direction * state.limit);
  try { await loadSamples(); } catch (error) { showError("global-error", error.message); }
});
$("run-button").addEventListener("click", runAnalysis);
$("refresh-status").addEventListener("click", initialize);
$("export-result").addEventListener("click", () => {
  if (!state.result) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(state.result, null, 2) + "\n"], {type: "application/json;charset=utf-8"}));
  const anchor = element("a");
  anchor.href = url;
  anchor.download = `malbom-phones-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
window.addEventListener("beforeunload", () => { camera.cancel(); playback.reset(); if (state.videoURL) URL.revokeObjectURL(state.videoURL); });
window.addEventListener("pagehide", () => camera.cancel());
if (window.location?.hash === "#upload") setMode("upload");
initialize();
