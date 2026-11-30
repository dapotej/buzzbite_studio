"use client";

// Plays a mixed soundtrack through a plain <audio> element rather than Web Audio: iPhones mute
// Web Audio when the ring/silent switch is on, but media elements still play.

/** Encodes an AudioBuffer as a 16-bit stereo WAV. */
export function wavBlob(buf: AudioBuffer): Blob {
  const ch = Math.min(2, buf.numberOfChannels), rate = buf.sampleRate, n = buf.length;
  const data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); data.setUint32(4, 36 + n * ch * 2, true); str(8, "WAVE");
  str(12, "fmt "); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
  data.setUint32(24, rate, true); data.setUint32(28, rate * ch * 2, true); data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true);
  str(36, "data"); data.setUint32(40, n * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const s = Math.max(-1, Math.min(1, chans[c][i])); data.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
  return new Blob([data.buffer], { type: "audio/wav" });
}

/** An <audio> element ready to play the soundtrack. Call `release()` when done with it. */
export function soundtrack(buf: AudioBuffer): { audio: HTMLAudioElement; release: () => void } {
  // Safari 17+: let page audio play like media even on silent.
  try { (navigator as Navigator & { audioSession?: { type: string } }).audioSession!.type = "playback"; } catch { /* not supported */ }
  const url = URL.createObjectURL(wavBlob(buf));
  const audio = new Audio(url);
  audio.preload = "auto";
  audio.setAttribute("playsinline", "");
  return { audio, release: () => { audio.pause(); audio.removeAttribute("src"); URL.revokeObjectURL(url); } };
}
