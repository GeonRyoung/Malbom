"use strict";

class CameraRecording {
  constructor({preview, onState, onComplete, onError, encodeWav, maximum = 20}) {
    Object.assign(this, {preview, onState, onComplete, onError, encodeWav, maximum});
    this.phase = "idle";
    this.generation = 0;
  }
  get active() { return this.phase !== "idle"; }
  notify(phase, text) {
    this.phase = phase;
    this.onState(phase, text);
  }
  async open() {
    if (this.active) return;
    const generation = ++this.generation;
    this.notify("opening", "카메라와 마이크 사용을 허용해 주세요.");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        throw new Error("이 브라우저에서 녹화를 사용할 수 없습니다. Chrome 또는 Edge에서 로컬 주소로 열어 주세요.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {width: {ideal: 640}, height: {ideal: 480}, frameRate: {ideal: 30, max: 30}, facingMode: "user"},
        audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false},
      });
      if (generation !== this.generation) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      if (!stream.getAudioTracks().length || !stream.getVideoTracks().length) throw new Error("카메라와 마이크가 모두 필요합니다.");
      this.preview.srcObject = stream;
      await this.preview.play();
      if (generation !== this.generation) return;
      for (const track of stream.getTracks()) track.addEventListener("ended", () => {
        if (this.phase === "recording") this.stop();
        else if (this.phase === "preview") {
          this.cancel();
          this.onError("카메라 또는 마이크 연결이 끊겼습니다. 다시 켜 주세요.");
        }
      });
      this.notify("preview", "정면을 보고 입 전체가 보이도록 준비한 뒤 녹화를 시작하세요.");
    } catch (error) {
      if (generation !== this.generation) return;
      this.cancel();
      const messages = {NotAllowedError: "카메라·마이크 권한이 필요합니다. 주소창의 권한 설정을 확인해 주세요.",
        NotFoundError: "연결된 카메라 또는 마이크를 찾지 못했습니다.", NotReadableError: "카메라·마이크를 다른 앱이 사용 중인지 확인해 주세요."};
      this.onError(messages[error.name] || error.message);
    }
  }
  async start() {
    if (this.phase !== "preview") return;
    const generation = this.generation;
    this.notify("preparing", "녹화를 준비하고 있습니다.");
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context || !window.AudioWorkletNode) throw new Error("음성 녹음을 지원하는 최신 Chrome 또는 Edge를 사용해 주세요.");
      this.audio = new Context();
      await this.audio.resume();
      await this.audio.audioWorklet.addModule("/capture-audio.js");
      if (generation !== this.generation) return;
      this.samples = [];
      this.sampleCount = 0;
      this.audioNode = new window.AudioWorkletNode(this.audio, "malbom-capture");
      this.audioNode.port.onmessage = ({data}) => {
        if (generation !== this.generation) return;
        if (data.type === "stopped") this.audioStopped?.();
        else if (data.type === "pcm") {
          this.samples.push(data.samples);
          this.sampleCount += data.samples.length;
          if (this.sampleCount >= (this.maximum + 1) * this.audio.sampleRate) this.stop();
        }
      };
      this.source = this.audio.createMediaStreamSource(this.stream);
      this.silence = this.audio.createGain();
      this.silence.gain.value = 0;
      this.source.connect(this.audioNode).connect(this.silence).connect(this.audio.destination);
      const type = ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/mp4"]
        .find(value => window.MediaRecorder.isTypeSupported(value));
      this.recorder = new window.MediaRecorder(this.stream, {...(type ? {mimeType: type} : {}), videoBitsPerSecond: 2000000});
      this.chunks = [];
      this.bytes = 0;
      this.recorder.addEventListener("dataavailable", ({data}) => {
        if (generation !== this.generation || !data.size) return;
        this.chunks.push(data);
        this.bytes += data.size;
        if (this.bytes > 120 * 1024 * 1024) this.stop();
      });
      this.recorder.addEventListener("error", () => {
        if (generation !== this.generation) return;
        this.cancel();
        this.onError("녹화 중 오류가 발생했습니다. 카메라를 다시 켜서 녹화해 주세요.");
      });
      this.recorder.addEventListener("stop", () => this.finish(generation));
      this.recorder.start(250);
      this.audioNode.port.postMessage("start");
      this.started = performance.now();
      this.notify("recording", `녹화 중 · 0초 / ${this.maximum}초`);
      this.timer = setInterval(() => {
        const elapsed = (performance.now() - this.started) / 1000;
        this.onState("recording", `녹화 중 · ${Math.floor(elapsed)}초 / ${this.maximum}초`);
        if (elapsed >= this.maximum) this.stop();
      }, 100);
    } catch (error) {
      if (generation !== this.generation) return;
      this.cancel();
      this.onError(error.message || "녹화를 시작하지 못했습니다.");
    }
  }
  stop() {
    if (this.phase !== "recording") return;
    clearInterval(this.timer);
    this.notify("stopping", "녹화한 영상과 음성을 준비하고 있습니다.");
    this.stoppedAudio = new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 2000);
      this.audioStopped = () => { clearTimeout(timer); resolve(true); };
    });
    this.audioNode.port.postMessage("stop");
    if (this.recorder.state !== "inactive") this.recorder.stop();
  }
  async finish(generation) {
    try {
      if (!this.stoppedAudio) throw new Error("녹화가 예기치 않게 중단됐습니다. 다시 녹화해 주세요.");
      if (!await this.stoppedAudio) throw new Error("녹음된 음성을 마무리하지 못했습니다. 다시 녹화해 주세요.");
      if (generation !== this.generation) return;
      const rate = this.audio.sampleRate;
      const duration = this.sampleCount / rate;
      if (duration < 0.3 || !this.bytes) throw new Error("0.3초 이상 말한 뒤 녹화를 종료해 주세요.");
      const pcm = new Float32Array(this.sampleCount);
      let offset = 0;
      for (const chunk of this.samples) { pcm.set(chunk, offset); offset += chunk.length; }
      const audio = this.encodeWav({length: pcm.length, sampleRate: rate, numberOfChannels: 1, getChannelData: () => pcm});
      const type = this.recorder.mimeType || this.chunks[0].type || "video/webm";
      const video = new File(this.chunks, `malbom-recording.${type.includes("mp4") ? "mp4" : "webm"}`, {type});
      this.cancel();
      this.onComplete({video, audio, duration});
    } catch (error) {
      if (generation !== this.generation) return;
      this.cancel();
      this.onError(error.message);
    }
  }
  cancel() {
    ++this.generation;
    clearInterval(this.timer);
    this.audioStopped?.();
    this.audioStopped = null;
    this.stoppedAudio = null;
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    this.recorder = null;
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.preview.srcObject = null;
    this.source?.disconnect();
    this.audioNode?.disconnect();
    this.silence?.disconnect();
    if (this.audio && this.audio.state !== "closed") this.audio.close().catch(() => {});
    this.audio = null;
    this.samples = [];
    this.chunks = [];
    this.notify("idle", "카메라를 켜면 여기에서 직접 녹화할 수 있습니다.");
  }
}
