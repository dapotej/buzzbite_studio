"use client";
import { ArrayBufferTarget, Muxer } from "mp4-muxer";

// Records anything drawn on a canvas, frame by frame, plus a soundtrack, into an MP4 in the browser.

async function pickVideoCodec(w: number, h: number): Promise<{ codec: string; mux: "avc" | "vp9" } | null> {
  if (typeof VideoEncoder === "undefined") return null;
  for (const c of [{ codec: "avc1.640033", mux: "avc" as const }, { codec: "avc1.640032", mux: "avc" as const }, { codec: "avc1.4d0033", mux: "avc" as const }, { codec: "vp09.00.41.08", mux: "vp9" as const }]) {
    if ((await VideoEncoder.isConfigSupported({ codec: c.codec, width: w, height: h, bitrate: 8_000_000, framerate: 30 })).supported) return c;
  }
  return null;
}
export async function pickAudioCodec(): Promise<{ codec: string; mux: "aac" | "opus"; sampleRate: number } | null> {
  if (typeof AudioEncoder === "undefined") return null;
  for (const c of [{ codec: "mp4a.40.2", mux: "aac" as const, sampleRate: 44100 }, { codec: "opus", mux: "opus" as const, sampleRate: 48000 }]) {
    if ((await AudioEncoder.isConfigSupported({ codec: c.codec, sampleRate: c.sampleRate, numberOfChannels: 2, bitrate: 128_000 })).supported) return c;
  }
  return null;
}

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** The AAC-LC header (AudioSpecificConfig) players need to decode the sound: object type 2, rate, channels. */
export function aacConfig(sampleRate: number, channels: number): Uint8Array {
  const i = AAC_RATES.indexOf(sampleRate);
  return new Uint8Array([(2 << 3) | (i >> 1), ((i & 1) << 7) | (channels << 3)]);
}

function asBytes(d: AllowSharedBufferSource | undefined): Uint8Array | null {
  if (!d) return null;
  return d instanceof ArrayBuffer || d instanceof SharedArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
}

/**
 * Hands AAC from the browser's AudioEncoder to the MP4 muxer safely. Some browsers (Safari especially)
 * leave out the AAC header or give a wrong one, or frame each chunk with ADTS headers; the MP4 then has
 * sound nothing can decode, and Instagram refuses the upload. So the header is checked and, when it
 * isn't plain AAC-LC at our rate and channels, replaced with the standard one; ADTS headers are stripped.
 */
export function aacToMuxer(muxer: Muxer<ArrayBufferTarget>, sampleRate: number, channels: number) {
  const ours = aacConfig(sampleRate, channels);
  let first = true;
  return (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => {
    let data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    if (data.length > 9 && data[0] === 0xff && (data[1] & 0xf6) === 0xf0) data = data.subarray(data[1] & 1 ? 7 : 9);
    let m = meta;
    if (first) {
      first = false;
      const given = asBytes(meta?.decoderConfig?.description);
      const ok = !!given && given.length >= 2 && given[0] === ours[0] && (given[1] & 0xf8) === ours[1];
      m = { ...meta, decoderConfig: { codec: "mp4a.40.2", sampleRate, numberOfChannels: channels, description: ok ? given : ours } };
    }
    muxer.addAudioChunkRaw(data, chunk.type, chunk.timestamp, chunk.duration ?? Math.round((1024 / sampleRate) * 1e6), m);
  };
}

/**
 * `draw(ctx, t)` paints the frame at t seconds; `sound(sampleRate)` returns the mixed soundtrack.
 * Returns the MP4 and which sound codec was used ("aac" is what Instagram expects).
 */
export async function recordCanvas(opts: {
  width: number; height: number; seconds: number; fps?: number;
  draw: (ctx: CanvasRenderingContext2D, t: number) => void | Promise<void>;
  sound?: (sampleRate: number) => Promise<AudioBuffer | null>;
  onProgress?: (f: number) => void;
}): Promise<{ blob: Blob; audio: "aac" | "opus" | null }> {
  const fps = opts.fps ?? 30;
  const video = await pickVideoCodec(opts.width, opts.height);
  if (!video) throw new Error("This browser can't record video. Use a recent Chrome, Edge or Safari.");
  const audio = opts.sound ? await pickAudioCodec() : null;
  const mixed = audio && opts.sound ? await opts.sound(audio.sampleRate) : null;

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: video.mux, width: opts.width, height: opts.height },
    ...(audio && mixed ? { audio: { codec: audio.mux, sampleRate: audio.sampleRate, numberOfChannels: 2 } } : {}),
    fastStart: "in-memory",
  });
  let failure: unknown = null;
  const venc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => (failure = e) });
  venc.configure({ codec: video.codec, width: opts.width, height: opts.height, bitrate: 8_000_000, framerate: fps });
  const canvas = document.createElement("canvas");
  canvas.width = opts.width; canvas.height = opts.height;
  const ctx = canvas.getContext("2d")!;
  const frames = Math.ceil(opts.seconds * fps);
  try {
    for (let f = 0; f < frames; f++) {
      if (failure) throw failure;
      await opts.draw(ctx, f / fps);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((f * 1e6) / fps), duration: Math.round(1e6 / fps) });
      venc.encode(frame, { keyFrame: f % (fps * 2) === 0 });
      frame.close();
      while (venc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
      opts.onProgress?.(((f + 1) / frames) * (mixed ? 0.9 : 1));
    }
    await venc.flush();
    if (audio && mixed) {
      const aenc = new AudioEncoder({
        output: audio.mux === "aac" ? aacToMuxer(muxer, audio.sampleRate, 2) : (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (e) => (failure = e),
      });
      aenc.configure({ codec: audio.codec, sampleRate: audio.sampleRate, numberOfChannels: 2, bitrate: 128_000, ...(audio.mux === "aac" ? { aac: { format: "aac" as const } } : {}) });
      const [left, right] = [mixed.getChannelData(0), mixed.getChannelData(mixed.numberOfChannels > 1 ? 1 : 0)];
      for (let i = 0; i < left.length; i += 1024) {
        const n = Math.min(1024, left.length - i);
        const planar = new Float32Array(n * 2);
        planar.set(left.subarray(i, i + n), 0);
        planar.set(right.subarray(i, i + n), n);
        const data = new AudioData({ format: "f32-planar", sampleRate: audio.sampleRate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / audio.sampleRate) * 1e6), data: planar });
        aenc.encode(data);
        data.close();
      }
      await aenc.flush();
      aenc.close();
      opts.onProgress?.(1);
    }
    if (failure) throw failure;
    muxer.finalize();
  } finally {
    if (venc.state !== "closed") venc.close();
  }
  return { blob: new Blob([muxer.target.buffer], { type: "video/mp4" }), audio: audio && mixed ? audio.mux : null };
}
