import { M4Synth } from './synth.js';

// AudioWorkletProcessor that drives the procedural M4 engine synth.
// Incoming messages: { set: params } updates synth parameters,
// { hit: [type, opts] } triggers a one-shot sound.
class M4SynthProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.synth = new M4Synth(sampleRate);
    // Scratch buffers for one render quantum (128 frames); grown if needed.
    this.scratchL = new Float32Array(128);
    this.scratchR = new Float32Array(128);

    this.port.onmessage = (event) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.set !== undefined) this.synth.set(data.set);
      if (Array.isArray(data.hit) && data.hit.length > 0) {
        this.synth.trigger(data.hit[0], data.hit[1]);
      }
    };
  }

  process(inputs, outputs) {
    const output = outputs[0];
    const frames = output[0].length;
    if (frames > this.scratchL.length) {
      this.scratchL = new Float32Array(frames);
      this.scratchR = new Float32Array(frames);
    }
    const L = this.scratchL;
    const R = this.scratchR;
    this.synth.process(L, R, frames);

    if (output.length > 1) {
      // Stereo output: fill both channels.
      output[0].set(L.subarray(0, frames));
      output[1].set(R.subarray(0, frames));
    } else {
      // Mono output: write the average of the two channels.
      const mono = output[0];
      for (let i = 0; i < frames; i++) mono[i] = (L[i] + R[i]) * 0.5;
    }
    return true;
  }
}

registerProcessor('m4-synth', M4SynthProcessor);
