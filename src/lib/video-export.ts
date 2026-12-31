export type VideoFormat = {
  mimeType: string;
  ext: "mp4" | "webm";
};

export type VideoAbortHandle = {
  cancelled: boolean;
  stop?: () => void;
};

export function align16(n: number): number {
  return Math.max(16, Math.round(n / 16) * 16);
}

export function fitVideoDims(cssW: number, cssH: number, maxPixels: number, maxDpr = 2): { outW: number; outH: number } {
  const dpr = Math.min(maxDpr, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const area = Math.max(1, cssW * cssH);
  const scaleByPixels = Math.sqrt(maxPixels / area);
  const scale = Math.min(dpr, scaleByPixels);
  let outW = align16(cssW * scale);
  let outH = align16(cssH * scale);
  while (outW * outH > maxPixels * 1.04 && outW > 32 && outH > 32) {
    outW = align16(outW * 0.94);
    outH = align16(outH * 0.94);
  }
  return { outW, outH };
}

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

export function computeVideoTimings(durationSec: number, maxSec = 60) {
  const clampedSec = Math.max(3, Math.min(maxSec, Math.round(durationSec)));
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

// H.264 profiles/levels ordered for universal iPhone / Android / Instagram / KakaoTalk compatibility.
const H264_CODEC_CANDIDATES = [
  "avc1.42e01f", // Constrained Baseline L3.1 (universal Android/iOS <= 720p, zero B-frames)
  "avc1.42e028", // Constrained Baseline L4.0
  "avc1.42e02a", // Constrained Baseline L4.2
  "avc1.4d002a", // Main Profile L4.2
  "avc1.64002a", // High Profile L4.2
  "avc1.4d0028", // Main Profile L4.0
  "avc1.640028", // High Profile L4.0
  "avc1.42001f", // Baseline L3.1
];

async function pickSupportedH264Config(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  hardwareAcceleration: HardwareAcceleration,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  const latencyModes: LatencyMode[] = ["realtime", "quality"];
  for (const latencyMode of latencyModes) {
    for (const codec of H264_CODEC_CANDIDATES) {
      // Skip Level 3.1 (0x1f) if resolution exceeds its 3,600 macroblock limit
      if (codec.endsWith("1f") && macroblocks > 3600) continue;
      const cfg: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate,
        bitrateMode: "variable",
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
  return null;
}

function withTimeout<T>(promise: Promise<T>, ms: number, msg: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(msg)), ms);
    promise.then(
      val => {
        window.clearTimeout(timer);
        resolve(val);
      },
      err => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function encodeViaWebCodecsMp4(opts: {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  totalMs: number;
  fps: number;
  bitrate: number;
  hardwareAcceleration: HardwareAcceleration;
  drawFrame: (elapsedMs: number) => void;
  onProgress: (pct: number) => void;
  abort: VideoAbortHandle;
}): Promise<{ blob: Blob; ext: "mp4" } | null> {
  const { canvas, width, height, totalMs, fps, bitrate, hardwareAcceleration, drawFrame, onProgress, abort } = opts;
  const config = await pickSupportedH264Config(width, height, fps, bitrate, hardwareAcceleration);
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
  let chunkCount = 0;
  let lastOutputAt = performance.now();

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addVideoChunk(chunk, meta);
        chunkCount++;
        lastOutputAt = performance.now();
      } catch (err) {
        encoderError = err;
      }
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
  let lastPaintAt = performance.now();
  const STALL_MS = 2000;

  try {
    for (let i = 0; i <= totalFrames; i++) {
      if (abort.cancelled || encoderError || encoder.state === "closed") break;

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

      // Keep Android MediaCodec's small (~4-slot) input buffer pool from ever overflowing:
      // allow at most 1 queued frame at a time and detect stalls within 2s so we cleanly fail over to software H.264.
      const waitStarted = performance.now();
      while (!abort.cancelled && !encoderError && (encoder.state as string) !== "closed" && encoder.encodeQueueSize > 1) {
        if (performance.now() - Math.max(waitStarted, lastOutputAt) > STALL_MS) {
          throw new Error("VideoEncoder queue stalled");
        }
        await new Promise(r => window.setTimeout(r, 8));
      }

      // Yield briefly every frame on slow drains or every 2 frames so encoder IPC & cancel button always respond
      const now = performance.now();
      if (encoder.encodeQueueSize > 0 || i % 2 === 1 || now - lastPaintAt >= 32) {
        lastPaintAt = now;
        await new Promise(r => window.setTimeout(r, 0));
      }
    }

    if (abort.cancelled) return null;
    if (encoderError) throw encoderError;

    await withTimeout(encoder.flush(), 4500, "VideoEncoder flush timed out");
    if (abort.cancelled) return null;
    encoder.close();

    if (chunkCount === 0) {
      throw new Error("VideoEncoder emitted zero chunks");
    }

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
 * Encodes a canvas animation to a universal, iPhone/Android/Instagram-compatible standard MP4
 * (non-fragmented H.264 + fastStart moov).
 * 1) Tries WebCodecs hardware H.264 first (fastest).
 * 2) If hardware stalls or fails (e.g. Qualcomm/Exynos Android MediaCodec quirks), automatically
 *    retries WebCodecs software H.264 so output is STILL a standard fastStart MP4.
 * 3) Falls back to MediaRecorder only if WebCodecs is unavailable.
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
  onResetForRetry?: () => void;
}): Promise<{ blob: Blob; ext: "mp4" | "webm" } | null> {
  const fps = opts.fps ?? 30;
  const bitrate = opts.bitrate ?? 4_500_000;

  // Attempt 1: Hardware-accelerated WebCodecs H.264
  try {
    const hwResult = await encodeViaWebCodecsMp4({
      ...opts,
      fps,
      bitrate,
      hardwareAcceleration: "prefer-hardware",
    });
    if (hwResult || opts.abort.cancelled) return hwResult;
  } catch {
    if (opts.abort.cancelled) return null;
  }

  // Attempt 2: Software WebCodecs H.264 (never stalls on Android MediaCodec, still produces standard MP4!)
  try {
    opts.onResetForRetry?.();
    const swResult = await encodeViaWebCodecsMp4({
      ...opts,
      fps,
      bitrate,
      hardwareAcceleration: "prefer-software",
    });
    if (swResult || opts.abort.cancelled) return swResult;
  } catch {
    if (opts.abort.cancelled) return null;
  }

  // Attempt 3: Legacy MediaRecorder fallback
  opts.onResetForRetry?.();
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
