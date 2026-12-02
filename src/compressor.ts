import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_LOW,
  QUALITY_MEDIUM,
  QUALITY_VERY_LOW,
  Quality,
  getEncodableVideoCodecs,
  type VideoCodec,
} from 'mediabunny';

export { ConversionCanceledError };

export type QualityPreset = 'very_low' | 'low' | 'medium' | 'high';

export interface VideoProbe {
  width: number;
  height: number;
  durationSec: number;
  codec: string | null;
  hasAudio: boolean;
  sizeBytes: number;
}

/** What to encode to. Everything a mode decides, nothing about the file or the run. */
export interface EncodeSettings {
  codec: VideoCodec;
  /** A quality preset, or an exact video bitrate in bps (Fit size). */
  quality: QualityPreset | { bitrate: number };
  maxShortSide: number; // 0 = original
  /** AAC bitrate in bps; null drops the audio track. */
  audioBitrate: number | null;
}

export const DEFAULT_AUDIO_BITRATE = 128_000;

export interface CompressOptions extends EncodeSettings {
  file: Blob;
  hardwareAcceleration: 'no-preference' | 'prefer-hardware' | 'prefer-software';
  signal?: AbortSignal;
  onProgress?: (progress: number, processedTime: number) => void;
}

export interface CompressResult {
  blob: Blob;
  elapsedMs: number;
  inputBytes: number;
  outputBytes: number;
  durationSec: number;
  width: number;
  height: number;
  outWidth: number;
  outHeight: number;
  codec: VideoCodec;
}

const QUALITY_MAP: Record<QualityPreset, Quality> = {
  very_low: QUALITY_VERY_LOW,
  low: QUALITY_LOW,
  medium: QUALITY_MEDIUM,
  high: QUALITY_HIGH,
};

export function computeOutputDimensions(
  width: number,
  height: number,
  maxShortSide: number
): { width: number; height: number; scaled: boolean } {
  let outWidth = Math.ceil(width / 2) * 2;
  let outHeight = Math.ceil(height / 2) * 2;
  let scaled = false;

  if (maxShortSide > 0) {
    const shortSide = Math.min(width, height);
    if (shortSide > maxShortSide) {
      const ratio = maxShortSide / shortSide;
      outWidth = Math.max(2, Math.floor((width * ratio) / 2) * 2);
      outHeight = Math.max(2, Math.floor((height * ratio) / 2) * 2);
      scaled = true;
    }
  }

  return { width: outWidth, height: outHeight, scaled };
}

const MIB = 1024 * 1024;
const RES_STEPS = [1080, 720, 480, 360];

export interface FitPlan {
  settings: Omit<EncodeSettings, 'codec'>;
  estimatedBytes: number;
  alreadyFits: boolean;
}

/** Bitrates and resolution that land the output just under `targetMiB`. */
export function planFitSize(probe: VideoProbe, targetMiB: number): FitPlan {
  const estimatedBytes = targetMiB * MIB * 0.95; // 5% headroom for container overhead + rate drift
  const totalBps = (estimatedBytes * 8) / Math.max(probe.durationSec, 0.1);
  const audioBitrate = probe.hasAudio ? (totalBps < 1_000_000 ? 64_000 : DEFAULT_AUDIO_BITRATE) : null;
  const videoBitrate = Math.max(100_000, Math.floor(totalBps - (audioBitrate ?? 0)));

  // ponytail: assumes 30 fps and a 0.05 bits-per-pixel floor; per-codec floors if AV1/HEVC users see blur
  const shortSide = Math.min(probe.width, probe.height);
  const fits = (side: number) => {
    const { width, height } = computeOutputDimensions(probe.width, probe.height, side);
    return videoBitrate / (width * height * 30) >= 0.05;
  };
  let maxShortSide = 0;
  if (!fits(0)) {
    maxShortSide = RES_STEPS.find((s) => s < shortSide && fits(s)) ?? 360;
  }

  return {
    settings: { quality: { bitrate: videoBitrate }, maxShortSide, audioBitrate },
    estimatedBytes,
    alreadyFits: probe.sizeBytes <= targetMiB * MIB,
  };
}

export async function detectSupportedCodecs(): Promise<VideoCodec[]> {
  if (typeof VideoEncoder === 'undefined') return [];
  return getEncodableVideoCodecs(['hevc', 'avc', 'vp9', 'av1']);
}

export async function probeVideo(file: Blob): Promise<VideoProbe> {
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  });
  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      throw new Error('No readable video track found.');
    }
    const audioTrack = await input.getPrimaryAudioTrack();
    const durationSec = (await input.computeDuration()) || 0;
    return {
      width: videoTrack.displayWidth,
      height: videoTrack.displayHeight,
      durationSec,
      codec: videoTrack.codec,
      hasAudio: Boolean(audioTrack),
      sizeBytes: file.size,
    };
  } finally {
    input.dispose();
  }
}

export async function compressWithWebCodecs(opts: CompressOptions): Promise<CompressResult> {
  const start = performance.now();

  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(opts.file),
  });

  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      throw new Error('No readable video track found in this file.');
    }

    const durationSec = (await input.computeDuration()) || 0;
    const width = videoTrack.displayWidth;
    const height = videoTrack.displayHeight;
    const { width: outWidth, height: outHeight } = computeOutputDimensions(
      width,
      height,
      opts.maxShortSide
    );

    const target = new BufferTarget();
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });

    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      showWarnings: false,
      video: {
        codec: opts.codec,
        quality:
          typeof opts.quality === 'string'
            ? QUALITY_MAP[opts.quality]
            : new Quality({ bitrate: opts.quality.bitrate, bitrateMode: 'constant' }),
        width: outWidth,
        height: outHeight,
        fit: 'fill',
        hardwareAcceleration: opts.hardwareAcceleration,
        forceTranscode: true,
      },
      audio: opts.audioBitrate === null ? { discard: true } : { codec: 'aac', bitrate: opts.audioBitrate },
    });

    if (!conversion.isValid) {
      const reasons = conversion.discardedTracks
        .map((d) => `${d.track.type}: ${d.reason}`)
        .join('; ');
      throw new Error(`Unsupported configuration: ${reasons || 'try switching codec'}`);
    }

    if (opts.onProgress) {
      conversion.onProgress = opts.onProgress;
    }

    const onAbort = () => {
      void conversion.cancel();
    };
    if (opts.signal) {
      if (opts.signal.aborted) {
        await conversion.cancel();
        throw new ConversionCanceledError();
      }
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      await conversion.execute();
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
    }

    const buffer = target.buffer;
    if (!buffer) {
      throw new Error('Encoding produced an empty file.');
    }

    const elapsedMs = performance.now() - start;
    const blob = new Blob([buffer], { type: 'video/mp4' });

    return {
      blob,
      elapsedMs,
      inputBytes: opts.file.size,
      outputBytes: blob.size,
      durationSec,
      width,
      height,
      outWidth,
      outHeight,
      codec: opts.codec,
    };
  } finally {
    input.dispose();
  }
}
