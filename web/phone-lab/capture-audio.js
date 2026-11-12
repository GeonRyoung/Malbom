"use strict";

// Capture mono PCM from the same stream as the video. This avoids depending on
// whether the browser can decode its own MediaRecorder audio container later.
class CaptureAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = false;
    this.port.onmessage = ({data}) => {
      this.active = data === "start";
      if (data === "stop") this.port.postMessage({type: "stopped"});
    };
  }
  process(inputs) {
    const channels = inputs[0];
    if (this.active && channels?.length) {
      const mono = new Float32Array(channels[0].length);
      for (const channel of channels) {
        for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / channels.length;
      }
      this.port.postMessage({type: "pcm", samples: mono}, [mono.buffer]);
    }
    return true;
  }
}
registerProcessor("malbom-capture", CaptureAudio);
