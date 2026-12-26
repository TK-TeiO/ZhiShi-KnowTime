// 在独立音频线程把约 40 毫秒的采样送到本机断句器，不输出到扬声器。
declare const AudioWorkletProcessor: { new (): { port: MessagePort } };
declare function registerProcessor(
  name: string,
  processor: typeof AudioWorkletProcessor,
): void;
class LocalTap extends AudioWorkletProcessor {
  chunk = new Float32Array(2048);
  position = 0;
  process(inputs: Float32Array[][]) {
    const channels = inputs[0];
    if (!channels?.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let mono = 0;
      for (const samples of channels) mono += samples[i];
      this.chunk[this.position++] = mono / channels.length;
      if (this.position === this.chunk.length) {
        this.port.postMessage(this.chunk, [this.chunk.buffer]);
        this.chunk = new Float32Array(2048);
        this.position = 0;
      }
    }
    return true;
  }
}
registerProcessor("local-voice-tap", LocalTap);
export {};
