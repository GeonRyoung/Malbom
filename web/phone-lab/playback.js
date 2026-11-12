"use strict";

class SegmentPlayback {
  constructor(options = {}) {
    this.element = options.element || (id => document.getElementById(id));
    this.request = options.fetchJSON;
    this.formatNumber = options.formatNumber || ((value, digits = 2) => Number(value).toLocaleString("ko-KR", {maximumFractionDigits:digits}));
    this.error = (id, message) => { const node = this.element(id); node.textContent = message || ""; node.hidden = !message; };
    this.audio = this.element("result-audio"); this.video = this.element("result-video");
    this.generation = 0; this.cache = new Map(); this.requests = new Map();
    this.selected = null; this.activeWindow = null; this.master = null;
    this.timer = null; this.animation = null; this.audioURL = null;
    for (const media of [this.audio, this.video]) {
      media.addEventListener("play", () => {
        if (media !== this.master) return;
        this.syncVideo(true); this.armEndTimer(); this.startLoop();
      });
      media.addEventListener("pause", () => {
        if (media !== this.master || !media.paused) return;
        this.activeWindow = null; clearTimeout(this.timer); cancelAnimationFrame(this.animation);
        if (this.master !== this.video) this.video.pause();
        this.drawMouth();
      });
      for (const event of ["timeupdate", "seeked", "loadedmetadata"]) media.addEventListener(event, () => {
        if (media !== this.master) return;
        this.checkEnd(); this.syncVideo(event !== "timeupdate"); this.drawMouth();
        if (!media.paused) this.armEndTimer();
      });
      media.addEventListener("ratechange", () => { if (media === this.master) this.armEndTimer(); });
      media.addEventListener("seeking", () => {
        if (media !== this.master || !this.activeWindow) return;
        const relative = media.currentTime - this.offset;
        if (relative < this.activeWindow.start_sec - 0.03 || relative > this.activeWindow.end_sec + 0.03) {
          this.activeWindow = null; clearTimeout(this.timer);
        }
      });
    }
    this.element("replay-segment").addEventListener("click", () => { if (this.selected) this.play(this.selected.window, this.selected.label); });
    this.element("stop-segment").addEventListener("click", () => this.stop());
  }

  stop() {
    this.activeWindow = null; clearTimeout(this.timer); cancelAnimationFrame(this.animation);
    this.audio.pause(); this.video.pause();
  }

  reset() {
    this.stop(); this.generation += 1;
    for (const request of this.requests.values()) request.controller.abort();
    this.requests.clear(); this.cache.clear(); this.metadata = null; this.previewFailed = false;
    if (this.audioURL) URL.revokeObjectURL(this.audioURL);
    this.audioURL = null; this.master = null; this.selected = null;
    this.mouthURL = null; this.duration = 0; this.offset = 0;
    for (const media of [this.audio, this.video]) { media.removeAttribute("src"); media.load(); media.hidden = true; }
    this.element("playback-section").hidden = true; this.element("mouth-preview-wrap").hidden = true;
    this.element("replay-segment").disabled = true; this.element("selected-range").textContent = "재생할 음소를 선택하세요.";
    this.error("playback-error", "");
  }

  setup(result, videoURL, audioBlob) {
    this.reset();
    const source = result.media || (result.sample?.split === "validation" ? {
      kind: "prepared", audio_url: `/api/media/${encodeURIComponent(result.sample.id)}`,
    } : {kind:"upload"});
    this.duration = Number(result.sample?.duration_sec || 0);
    this.offset = Number(source.playback_offset_sec || 0);
    if (source.kind === "prepared" && source.audio_url) {
      this.audio.src = source.audio_url; this.audio.hidden = false; this.master = this.audio;
      this.mouthURL = source.mouth_url;
      this.element("mouth-preview-wrap").hidden = !this.mouthURL;
    } else if (videoURL) {
      this.video.src = videoURL; this.video.hidden = false;
      this.video.muted = Boolean(audioBlob); this.video.controls = !audioBlob;
      this.master = this.video;
      if (audioBlob) {
        this.audioURL = URL.createObjectURL(audioBlob);
        this.audio.src = this.audioURL; this.audio.hidden = false; this.master = this.audio;
      }
    }
    this.element("playback-section").hidden = !this.master;
    if (this.mouthURL) this.drawMouth();
  }

  async ready(media) {
    if (media.readyState >= 1) return;
    await new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); media.removeEventListener("loadedmetadata", loaded); media.removeEventListener("error", failed); };
      const loaded = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error("재생할 파일을 읽지 못했습니다. 영상을 다시 선택하거나 서버 연결을 확인하세요.")); };
      const timer = setTimeout(failed, 10000);
      media.addEventListener("loadedmetadata", loaded, {once:true});
      media.addEventListener("error", failed, {once:true});
    });
  }

  async play(window, label) {
    if (!this.master || !window) return;
    const generation = this.generation;
    try {
      await this.ready(this.master);
      if (generation !== this.generation) return;
      const available = Number.isFinite(this.master.duration) ? this.master.duration - this.offset : this.duration;
      const start = Math.max(0, Number(window.start_sec));
      const end = Math.min(this.duration, available, Number(window.end_sec));
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error("이 구간은 재생할 수 없습니다.");
      this.stop(); this.element("sample-audio")?.pause(); this.element("upload-video")?.pause();
      this.selected = {window:{start_sec:start,end_sec:end},label};
      this.master.currentTime = this.offset + start;
      this.activeWindow = this.selected.window;
      this.element("replay-segment").disabled = false;
      const source = this.offset ? ` · 원본 ${this.formatNumber(this.offset + start, 2)}–${this.formatNumber(this.offset + end, 2)}초` : "";
      this.element("selected-range").textContent = `${label} · ${this.formatNumber(start, 2)}–${this.formatNumber(end, 2)}초${source}`;
      this.error("playback-error", "");
      await this.master.play();
      if (generation !== this.generation) return;
      this.syncVideo(true); this.armEndTimer(); this.startLoop();
    } catch (error) {
      if (generation === this.generation) { this.stop(); this.error("playback-error", error.message || "재생 버튼을 다시 눌러주세요."); }
    }
  }

  checkEnd() {
    if (this.master && this.activeWindow && this.master.currentTime >= this.offset + this.activeWindow.end_sec) this.stop();
  }

  armEndTimer() {
    clearTimeout(this.timer);
    if (!this.master || !this.activeWindow || this.master.paused) return;
    const remaining = (this.offset + this.activeWindow.end_sec - this.master.currentTime) / (this.master.playbackRate || 1);
    const generation = this.generation;
    this.timer = setTimeout(() => { if (generation === this.generation) { this.stop(); this.drawMouth(); } }, Math.max(0, remaining * 1000));
  }

  startLoop() {
    cancelAnimationFrame(this.animation);
    const draw = () => {
      if (!this.master || this.master.paused) return;
      this.checkEnd(); this.syncVideo(); this.drawMouth();
      if (!this.master.paused) this.animation = requestAnimationFrame(draw);
    };
    this.animation = requestAnimationFrame(draw);
  }

  syncVideo(force = false) {
    if (this.master !== this.audio || this.video.hidden || this.video.readyState < 1) return;
    if (force || Math.abs(this.video.currentTime - this.audio.currentTime) > 0.08) this.video.currentTime = this.audio.currentTime;
    this.video.playbackRate = this.audio.playbackRate;
    if (!this.audio.paused && this.video.paused) this.video.play().catch(() => {
      this.error("playback-error", "음성은 재생 중이지만 영상을 재생하지 못했습니다. 원본 영상 형식을 확인해 주세요.");
    });
  }

  async chunk(start) {
    if (this.cache.has(start)) return this.cache.get(start);
    if (this.requests.has(start)) return this.requests.get(start).promise;
    const generation = this.generation;
    const controller = new AbortController();
    const promise = (async () => {
      try {
        const data = await this.request(`${this.mouthURL}?start=${start}&count=90`, {signal:controller.signal});
        if (generation !== this.generation) return null;
        const bytes = Uint8Array.from(atob(data.frames_base64), char => char.charCodeAt(0));
        if (data.encoding !== "base64_uint8_grayscale" || bytes.length !== data.width * data.height * data.frame_count) throw new Error("입 영상 응답이 올바르지 않습니다.");
        const value = {data,bytes}; this.metadata = data; this.cache.set(start, value);
        while (this.cache.size > 3) this.cache.delete(this.cache.keys().next().value);
        return value;
      } finally { if (generation === this.generation) this.requests.delete(start); }
    })();
    this.requests.set(start,{controller,promise});
    return promise;
  }

  async drawMouth() {
    if (!this.master || !this.mouthURL || this.previewFailed) return;
    const generation = this.generation;
    const time = Math.max(0, this.master.currentTime - this.offset);
    try {
      if (!this.metadata && !(await this.chunk(0))) return;
      if (generation !== this.generation) return;
      const meta = this.metadata;
      const index = Math.max(0, Math.min(meta.total_frame_count - 1,
        Math.floor((time + meta.audio_to_video_offset_sec) * meta.fps)));
      const chunk = await this.chunk(Math.floor(index / 90) * 90);
      if (!chunk || generation !== this.generation || Math.abs(this.master.currentTime - this.offset - time) > 0.1) return;
      const {data,bytes} = chunk;
      const canvas = this.element("result-mouth"), context = canvas.getContext("2d");
      const image = context.createImageData(data.width,data.height);
      const offset = (index - data.start_frame) * data.width * data.height;
      for (let pixel = 0; pixel < data.width * data.height; pixel++) {
        image.data[4 * pixel] = image.data[4 * pixel + 1] = image.data[4 * pixel + 2] = bytes[offset + pixel];
        image.data[4 * pixel + 3] = 255;
      }
      context.putImageData(image,0,0);
    } catch (error) {
      if (generation === this.generation) {
        this.previewFailed = true;
        this.error("playback-error", "입 영역 영상을 불러오지 못했습니다. 음성 구간은 재생할 수 있습니다.");
      }
    }
  }
}
