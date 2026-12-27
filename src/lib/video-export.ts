export type VideoFormat = {
  mimeType: string;
  ext: "mp4" | "webm";
};

export type VideoAbortHandle = {
  cancelled: boolean;
  stop?: () => void;
};

export function pickVideoFormat(): VideoFormat | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates: VideoFormat[] = [
    { mimeType: "video/mp4;codecs=avc1.42E01E", ext: "mp4" },
    { mimeType: "video/mp4;codecs=avc1", ext: "mp4" },
    { mimeType: "video/mp4", ext: "mp4" },
    { mimeType: "video/webm;codecs=vp9", ext: "webm" },
    { mimeType: "video/webm;codecs=vp8", ext: "webm" },
    { mimeType: "video/webm", ext: "webm" },
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    } catch {}
  }
  return { mimeType: "", ext: "webm" };
}

export function canExportVideo(canvas: HTMLCanvasElement | null): boolean {
  if (!canvas) return false;
  if (typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined") return true;
  return typeof MediaRecorder !== "undefined" && typeof canvas.captureStream === "function";
}

export function easeOutCubic(t: number) {
  return 1 - (1 - t) ** 3;
}

export function easeOutQuad(t: number) {
  return 1 - (1 - t) ** 2;
}

export function popScaleCurve(u: number) {
  return u < 0.72
    ? 0.16 + easeOutCubic(u / 0.72) * 0.92
    : 1.08 - easeOutQuad((u - 0.72) / 0.28) * 0.08;
}

export function computeVideoTimings(durationSec: number) {
  const clampedSec = Math.max(3, Math.min(60, Math.round(durationSec)));
  const totalMs = clampedSec * 1000;
  const introMs = clampedSec <= 5 ? 280 : 380;
  const holdMs = Math.min(1800, Math.max(700, Math.round(totalMs * 0.18)));
  const popMs = clampedSec <= 5 ? 200 : 250;
  const revealMs = Math.max(600, totalMs - introMs - holdMs - popMs);
  return { clampedSec, totalMs, introMs, revealMs, popMs, holdMs };
}

export async function shareFileIfPossible(file: File, title: string): Promise<boolean> {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  try {
    if (typeof navigator.canShare === "function" && !navigator.canShare({ files: [file] })) {
      return false;
    }
    await navigator.share({ files: [file], title });
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return true;
    }
    return false;
  }
}

export function triggerBlobDownload(blobUrl: string, filename: string, revokeDelayMs = 20000) {
  const a = document.createElement("a");
  a.download = filename;
  a.href = blobUrl;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {}
  }, revokeDelayMs);
}

// H.264 profiles/levels ordered for universal iPhone / iOS Photos / Instagram / KakaoTalk compatibility:
// Constrained Baseline & Main with latencyMode="realtime" avoid B-frames so mp4-muxer always gets
// strictly monotonic timestamps across iOS VideoToolbox, Android MediaCodec, and Desktop GPUs.
const H264_CODEC_CANDIDATES = [
  "avc1.42e02a", // Constrained Baseline L4.2 (zero B-frames, universal iOS/Android/Instagram)
  "avc1.4d002a", // Main Profile L4.2
  "avc1.64002a", // High Profile L4.2
  "avc1.42e028", // Constrained Baseline L4.0
  "avc1.4d0028", // Main Profile L4.0
  "avc1.640028", // High Profile L4.0
  "avc1.640032", // High Profile L5.0
  "avc1.42001f", // Baseline L3.1
];

async function pickSupportedH264Config(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
  const accelModes: HardwareAcceleration[] = ["prefer-hardware", "no-preference"];
  const latencyModes: LatencyMode[] = ["realtime", "quality"];
  for (const latencyMode of latencyModes) {
    for (const hardwareAcceleration of accelModes) {
      for (const codec of H264_CODEC_CANDIDATES) {
        const cfg: VideoEncoderConfig = {
          codec,
          width,
          height,
          bitrate,
          framerate: fps,
          latencyMode,
          hardwareAcceleration,
          avc: { format: "avc" },
        };
        try {
          const res = await VideoEncoder.isConfigSupported(cfg);
          if (res.supported) return res.config ?? cfg;
        } catch {}
      }
    }
  }
  return null;
}

async function encodeViaWebCodecsMp4(opts: {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  totalMs: number;
  fps: number;
  bitrate: number;
  drawFrame: (elapsedMs: number) => void;
  onProgress: (pct: number) => void;
  abort: VideoAbortHandle;
}): Promise<{ blob: Blob; ext: "mp4" } | null> {
  const { canvas, width, height, totalMs, fps, bitrate, drawFrame, onProgress, abort } = opts;
  const config = await pickSupportedH264Config(width, height, fps, bitrate);
  if (!config || abort.cancelled) return null;

  const { Muxer, ArrayBufferTarget } = await import("mp4-muxer");
  if (abort.cancelled) return null;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: "avc",
      width,
      height,
      frameRate: fps,
    },
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });

  let encoderError: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: err => {
      encoderError = err;
    },
  });

  encoder.configure(config);
  abort.stop = () => {
    try {
      if (encoder.state !== "closed") encoder.close();
    } catch {}
  };

  const totalFrames = Math.max(2, Math.ceil((totalMs / 1000) * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);
  const frameStepMs = 1000 / fps;
  let lastPct = -1;
  let lastYieldAt = performance.now();

  try {
    for (let i = 0; i <= totalFrames; i++) {
      if (abort.cancelled || encoderError) break;

      const elapsedMs = Math.min(totalMs + 400, i * frameStepMs);
      drawFrame(elapsedMs);

      const frame = new VideoFrame(canvas, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      });
      try {
        encoder.encode(frame, { keyFrame: i === 0 || i % (fps * 2) === 0 });
      } finally {
        frame.close();
      }

      const pct = Math.min(99, Math.round((i / totalFrames) * 99));
      if (pct !== lastPct) {
        lastPct = pct;
        onProgress(pct);
      }

      // Backpressure + keep UI responsive & live preview smoothly painted
      while (!abort.cancelled && !encoderError && encoder.encodeQueueSize > 8) {
        await new Promise(r => window.setTimeout(r, 8));
      }
      const now = performance.now();
      if (now - lastYieldAt >= 28) {
        lastYieldAt = now;
        await new Promise<void>(r => window.requestAnimationFrame(() => r()));
      }
    }

    if (abort.cancelled) return null;
    if (encoderError) throw encoderError;

    await encoder.flush();
    if (abort.cancelled) return null;
    encoder.close();

    muxer.finalize();
    onProgress(100);
    return {
      blob: new Blob([target.buffer], { type: "video/mp4" }),
      ext: "mp4",
    };
  } finally {
    try {
      if (encoder.state !== "closed") encoder.close();
    } catch {}
  }
}

async function encodeViaMediaRecorder(opts: {
  canvas: HTMLCanvasElement;
  totalMs: number;
  fps: number;
  bitrate: number;
  drawFrame: (elapsedMs: number) => void;
  onProgress: (pct: number) => void;
  abort: VideoAbortHandle;
}): Promise<{ blob: Blob; ext: "mp4" | "webm" } | null> {
  const { canvas, totalMs, fps, bitrate, drawFrame, onProgress, abort } = opts;
  const fmt = pickVideoFormat();
  if (!fmt || typeof canvas.captureStream !== "function") return null;

  let stream: MediaStream | null = null;
  let rafId = 0;

  try {
    drawFrame(0);
    onProgress(0);

    stream = canvas.captureStream(fps);
    const recorderOpts: MediaRecorderOptions = { videoBitsPerSecond: bitrate };
    if (fmt.mimeType) recorderOpts.mimeType = fmt.mimeType;
    const recorder = new MediaRecorder(stream, recorderOpts);
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = e => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const recordingDone = new Promise<Blob>((resolve, reject) => {
      recorder.onerror = () => reject(new Error("영상 녹화 중 오류가 발생했습니다."));
      recorder.onstop = () => {
        const finalType = recorder.mimeType || fmt.mimeType || `video/${fmt.ext}`;
        resolve(new Blob(chunks, { type: finalType }));
      };
    });

    abort.stop = () => {
      window.cancelAnimationFrame(rafId);
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {}
      }
    };

    recorder.start();
    const startAt = performance.now();
    let lastPct = -1;

    await new Promise<void>(resolve => {
      const tick = (now: number) => {
        if (abort.cancelled) {
          resolve();
          return;
        }
        const elapsed = now - startAt;
        drawFrame(elapsed);
        const pct = Math.min(100, Math.round((elapsed / totalMs) * 100));
        if (pct !== lastPct) {
          lastPct = pct;
          onProgress(pct);
        }
        if (elapsed >= totalMs) {
          drawFrame(totalMs + 400);
          window.setTimeout(resolve, 120);
        } else {
          rafId = window.requestAnimationFrame(tick);
        }
      };
      rafId = window.requestAnimationFrame(tick);
    });

    if (recorder.state !== "inactive") {
      recorder.stop();
    }
    const blob = await recordingDone;
    if (abort.cancelled || !blob.size) return null;
    const ext: "mp4" | "webm" = blob.type.includes("mp4") ? "mp4" : fmt.ext;
    return { blob, ext };
  } finally {
    window.cancelAnimationFrame(rafId);
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
    }
  }
}

/**
 * Encodes a canvas animation to a universal, iPhone-compatible standard MP4 (H.264 + fastStart moov).
 * Uses WebCodecs VideoEncoder + mp4-muxer when available (non-fragmented MP4, faster than real-time,
 * exact constant 30fps, plays natively in iOS Photos / QuickTime / KakaoTalk / Instagram),
 * and gracefully falls back to MediaRecorder on older browsers.
 */
export async function encodeCanvasVideo(opts: {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  totalMs: number;
  fps?: number;
  bitrate?: number;
  drawFrame: (elapsedMs: number) => void;
  onProgress: (pct: number) => void;
  abort: VideoAbortHandle;
}): Promise<{ blob: Blob; ext: "mp4" | "webm" } | null> {
  const fps = opts.fps ?? 30;
  const bitrate = opts.bitrate ?? 6_000_000;

  try {
    const wcResult = await encodeViaWebCodecsMp4({ ...opts, fps, bitrate });
    if (wcResult || opts.abort.cancelled) return wcResult;
  } catch {
    if (opts.abort.cancelled) return null;
    // Fall back cleanly to MediaRecorder if WebCodecs fails on a specific GPU/driver
  }

  return encodeViaMediaRecorder({
    canvas: opts.canvas,
    totalMs: opts.totalMs,
    fps,
    bitrate,
    drawFrame: opts.drawFrame,
    onProgress: opts.onProgress,
    abort: opts.abort,
  });
}
