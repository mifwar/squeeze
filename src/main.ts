import type { VideoCodec } from 'mediabunny';
import {
  ConversionCanceledError,
  DEFAULT_AUDIO_BITRATE,
  compressWithWebCodecs,
  computeOutputDimensions,
  detectSupportedCodecs,
  planFitSize,
  probeVideo,
  type CompressResult,
  type EncodeSettings,
  type QualityPreset,
  type VideoProbe,
} from './compressor';
import { ComparePlayer, type CompareViewMode } from './comparePlayer';
import { ProgressTracker, formatBytes, formatDuration } from './format';

type Mode = 'recommended' | 'fit' | 'custom';
type AudioMode = 'keep' | 'mute';

const RECOMMENDED_QUALITY: QualityPreset = 'low';
const RECOMMENDED_MAX_RES = 0;

const CODEC_HINTS: Record<VideoCodec, string> = {
  avc: 'Universal playback',
  hevc: 'Smaller files (modern devices)',
  vp9: 'Open web format',
  av1: 'Smallest, slower encode',
  vp8: 'Legacy web format',
  prores: 'Editing mezzanine',
};

const QUALITY_HINTS: Record<QualityPreset, string> = {
  very_low: 'Smallest file · good for chat & previews',
  low: 'Balanced size & sharpness',
  medium: 'High clarity · larger output',
  high: 'Highest quality · largest file',
};

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

function createUrlSlot() {
  let current: string | null = null;
  return {
    get value(): string | null {
      return current;
    },
    set(blob: Blob): string {
      if (current) URL.revokeObjectURL(current);
      current = URL.createObjectURL(blob);
      return current;
    },
    clear(): void {
      if (current) {
        URL.revokeObjectURL(current);
        current = null;
      }
    },
  };
}

// DOM refs
const ui = {
  themeToggle: byId<HTMLButtonElement>('theme-toggle'),
  dropzone: byId<HTMLDivElement>('dropzone'),
  fileInput: byId<HTMLInputElement>('file-input'),
  fileInputAny: byId<HTMLInputElement>('file-input-any'),
  btnBrowseFiles: byId<HTMLButtonElement>('btn-browse-files'),
  loadingBar: byId<HTMLDivElement>('loading-bar'),
  loadingText: byId<HTMLSpanElement>('loading-text'),
  loadingStats: byId<HTMLSpanElement>('loading-stats'),
  loadingFill: byId<HTMLDivElement>('loading-fill'),
  fileBar: byId<HTMLDivElement>('file-bar'),
  thumbVideo: byId<HTMLVideoElement>('thumb-video'),
  fileName: byId<HTMLDivElement>('file-name'),
  fileMeta: byId<HTMLDivElement>('file-meta'),
  btnChangeFile: byId<HTMLButtonElement>('btn-change-file'),
  btnClearFile: byId<HTMLButtonElement>('btn-clear-file'),
  recCard: byId<HTMLDivElement>('rec-card'),
  recDesc: byId<HTMLSpanElement>('rec-desc'),
  customPanel: byId<HTMLDivElement>('custom-panel'),
  fitCard: byId<HTMLDivElement>('fit-card'),
  fitCustom: byId<HTMLLabelElement>('fit-custom'),
  fitCustomInput: byId<HTMLInputElement>('fit-custom-input'),
  fitDesc: byId<HTMLSpanElement>('fit-desc'),
  codecHint: byId<HTMLSpanElement>('codec-hint'),
  qualityHint: byId<HTMLSpanElement>('quality-hint'),
  btnCompress: byId<HTMLButtonElement>('btn-compress'),
  btnCancel: byId<HTMLButtonElement>('btn-cancel'),
  progressArea: byId<HTMLDivElement>('progress-area'),
  progressStage: byId<HTMLSpanElement>('progress-stage'),
  progressStats: byId<HTMLSpanElement>('progress-stats'),
  progressFill: byId<HTMLDivElement>('progress-fill'),
  errorBanner: byId<HTMLDivElement>('error-banner'),
  resultCard: byId<HTMLElement>('result-card'),
  savingsPill: byId<HTMLSpanElement>('savings-pill'),
  reveal: byId<HTMLDivElement>('reveal'),
  revealThumb: byId<HTMLCanvasElement>('reveal-thumb'),
  revealSize: byId<HTMLSpanElement>('reveal-size'),
  resultSummary: byId<HTMLSpanElement>('result-summary'),
  resultTiming: byId<HTMLSpanElement>('result-timing'),
  barOrigVal: byId<HTMLSpanElement>('bar-orig-val'),
  barCompVal: byId<HTMLSpanElement>('bar-comp-val'),
  barCompFill: byId<HTMLDivElement>('bar-comp-fill'),
  playerSpec: byId<HTMLSpanElement>('player-spec'),
  btnDownload: byId<HTMLAnchorElement>('btn-download'),
  downloadLabel: byId<HTMLSpanElement>('download-label'),
  btnRecompress: byId<HTMLButtonElement>('btn-recompress'),
  btnShare: byId<HTMLButtonElement>('btn-share'),
};

const comparePlayer = new ComparePlayer({
  root: byId<HTMLDivElement>('compare-player'),
  backdrop: byId<HTMLDivElement>('compare-backdrop'),
  stage: byId<HTMLDivElement>('compare-stage'),
  originalVideo: byId<HTMLVideoElement>('compare-original'),
  compressedVideo: byId<HTMLVideoElement>('compare-compressed'),
  divider: byId<HTMLDivElement>('compare-divider'),
  badgeOriginal: byId<HTMLSpanElement>('badge-original'),
  badgeCompressed: byId<HTMLSpanElement>('badge-compressed'),
  btnPlay: byId<HTMLButtonElement>('btn-play'),
  scrubber: byId<HTMLInputElement>('compare-scrubber'),
  timeLabel: byId<HTMLSpanElement>('compare-time'),
  btnMute: byId<HTMLButtonElement>('btn-mute'),
  btnExpand: byId<HTMLButtonElement>('btn-expand'),
});

const fileUrl = createUrlSlot();
const resultUrl = createUrlSlot();

const state = {
  mode: 'recommended' as Mode,
  file: null as File | null,
  probe: null as VideoProbe | null,
  supportedCodecs: [] as VideoCodec[],
  custom: {
    codec: 'avc' as VideoCodec,
    quality: RECOMMENDED_QUALITY as QualityPreset,
    maxShortSide: RECOMMENDED_MAX_RES,
    audio: 'keep' as AudioMode,
  },
  fitMiB: 25,
  previewMode: 'split' as CompareViewMode,
  busy: false,
  abortController: null as AbortController | null,
  lastResult: null as CompressResult | null,
};

function getRecommendedCodec(): VideoCodec {
  return state.supportedCodecs.includes('avc') ? 'avc' : (state.supportedCodecs[0] ?? 'avc');
}

function codecLabel(codec: VideoCodec): string {
  return codec === 'avc' ? 'H.264 MP4' : `${codec.toUpperCase()} MP4`;
}

function recommendedSettings(): EncodeSettings {
  return {
    codec: getRecommendedCodec(),
    quality: RECOMMENDED_QUALITY,
    maxShortSide: RECOMMENDED_MAX_RES,
    audioBitrate: DEFAULT_AUDIO_BITRATE,
  };
}

/** The settings the current mode would encode with. Throws when the mode can't plan for this file. */
function getActiveSettings(): EncodeSettings {
  switch (state.mode) {
    case 'recommended':
      return recommendedSettings();
    case 'fit': {
      if (!state.probe) throw new Error('Fit size needs the video’s length, which couldn’t be read. Try Recommended.');
      const plan = planFitSize(state.probe, state.fitMiB);
      // Already under the target: the size isn't a constraint, so compress like Recommended (full resolution).
      return plan.alreadyFits ? recommendedSettings() : { codec: getRecommendedCodec(), ...plan.settings };
    }
    case 'custom':
      return {
        codec: state.custom.codec,
        quality: state.custom.quality,
        maxShortSide: state.custom.maxShortSide,
        audioBitrate: state.custom.audio === 'mute' ? null : DEFAULT_AUDIO_BITRATE,
      };
  }
}

function showError(msg: string | null) {
  ui.errorBanner.classList.toggle('hidden', !msg);
  ui.errorBanner.textContent = msg ?? '';
}

function updateRecommendedSummary() {
  const label = codecLabel(getRecommendedCodec());

  if (!state.probe) {
    ui.recDesc.textContent = `Balanced quality · Original resolution · Plays everywhere (${label})`;
    return;
  }

  const { width, height } = state.probe;
  const out = computeOutputDimensions(width, height, RECOMMENDED_MAX_RES);
  const resText = out.scaled ? `Scales ${width}×${height} → ${out.width}×${out.height}` : `Keeps ${width}×${height}`;
  ui.recDesc.textContent = `${resText} · Balanced quality · ${label}`;
}

function updateFitSummary() {
  if (!state.probe) {
    ui.fitDesc.textContent = 'Pick a video to see the estimate';
    return;
  }
  const plan = planFitSize(state.probe, state.fitMiB);
  const { width, height } = state.probe;
  const out = computeOutputDimensions(width, height, plan.settings.maxShortSide);
  const res = out.scaled ? `Scales to ${out.width}×${out.height}` : `Keeps ${width}×${height}`;
  ui.fitDesc.textContent = plan.alreadyFits
    ? `${formatBytes(state.probe.sizeBytes)} is already under ${state.fitMiB} MB. Compressing can still shrink it at full resolution.`
    : `≈ ${formatBytes(plan.estimatedBytes)} · ${res} · ${codecLabel(getRecommendedCodec())}`;
}

// Segmented control helpers
function getSegmented(name: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-segmented="${name}"]`);
  if (!el) throw new Error(`Missing segmented control "${name}"`);
  return el;
}

function positionThumb(group: HTMLElement) {
  const thumb = group.querySelector<HTMLElement>('.seg-thumb');
  const active = group.querySelector<HTMLButtonElement>('.seg-btn.active');
  if (!thumb || !active || active.offsetWidth === 0) return;
  thumb.style.width = `${active.offsetWidth}px`;
  thumb.style.transform = `translateX(${active.offsetLeft}px)`;
}

function setSegmentedValue(name: string, value: string) {
  const group = getSegmented(name);
  group.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.value === value);
  });
  requestAnimationFrame(() => positionThumb(group));
}

function bindSegmented<T extends string>(
  name: string,
  onSelect: (value: T) => void,
  allowWhileBusy = false
) {
  const group = getSegmented(name);
  const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('.seg-btn'));
  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled || (state.busy && !allowWhileBusy)) return;
      buttons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      positionThumb(group);
      onSelect((btn.dataset.value ?? '') as T);
    });
  });
  requestAnimationFrame(() => positionThumb(group));
}

function setMode(mode: Mode) {
  state.mode = mode;
  ui.recCard.classList.toggle('hidden', mode !== 'recommended');
  ui.fitCard.classList.toggle('hidden', mode !== 'fit');
  ui.customPanel.classList.toggle('open', mode === 'custom');
  // Controls that were hidden had no width to place their thumb; positionThumb skips the still-hidden ones.
  requestAnimationFrame(() => document.querySelectorAll<HTMLElement>('.segmented').forEach(positionThumb));
}

function setFileLoading(message: string | null, loaded = 0, total = 0) {
  if (message) {
    ui.loadingText.textContent = message;
    ui.dropzone.classList.add('hidden');
    ui.fileBar.classList.add('hidden');
    ui.loadingBar.classList.remove('hidden');

    if (total > 0) {
      const ratio = Math.max(0, Math.min(1, loaded / total));
      ui.loadingFill.classList.remove('indeterminate');
      ui.loadingFill.style.transform = `scaleX(${ratio})`;
      ui.loadingStats.textContent = `${Math.round(ratio * 100)}% · ${formatBytes(loaded)} / ${formatBytes(total)}`;
    } else if (loaded > 0) {
      ui.loadingFill.classList.add('indeterminate');
      ui.loadingFill.style.transform = '';
      ui.loadingStats.textContent = formatBytes(loaded);
    } else {
      ui.loadingFill.classList.add('indeterminate');
      ui.loadingFill.style.transform = '';
      ui.loadingStats.textContent = '';
    }
  } else {
    ui.loadingBar.classList.add('hidden');
  }
}

// File lifecycle
async function selectFile(file: File) {
  showError(null);
  resultUrl.clear();
  state.lastResult = null;
  ui.resultCard.classList.add('hidden');
  ui.btnCompress.disabled = true;

  state.file = file;
  const url = fileUrl.set(file);

  setFileLoading(`Loading ${file.name}…`, file.size, 0);
  ui.thumbVideo.src = url;

  const thumbReady = new Promise<void>((resolve) => {
    const done = () => resolve();
    ui.thumbVideo.addEventListener('loadedmetadata', done, { once: true });
    ui.thumbVideo.addEventListener('error', done, { once: true });
    window.setTimeout(done, 500);
  });

  try {
    const [probe] = await Promise.all([probeVideo(file), thumbReady]);
    state.probe = probe;
    setFileLoading(`Loading ${file.name}…`, file.size, file.size);
    ui.fileName.textContent = file.name;
    ui.fileMeta.textContent = [
      `${probe.width}×${probe.height}`,
      formatDuration(probe.durationSec),
      probe.codec?.toUpperCase(),
      formatBytes(probe.sizeBytes),
    ]
      .filter(Boolean)
      .join(' · ');
  } catch (err) {
    state.probe = null;
    ui.fileName.textContent = file.name;
    ui.fileMeta.textContent = formatBytes(file.size);
    showError(err instanceof Error ? err.message : String(err));
  }

  setFileLoading(null);
  ui.fileBar.classList.remove('hidden');
  ui.btnCompress.disabled = false;
  updateRecommendedSummary();
  updateFitSummary();
}

function clearFile() {
  if (state.busy) return;
  comparePlayer.dispose();
  fileUrl.clear();
  resultUrl.clear();
  state.file = null;
  state.probe = null;
  state.lastResult = null;
  ui.fileInput.value = '';
  ui.fileInputAny.value = '';
  ui.thumbVideo.removeAttribute('src');
  ui.fileBar.classList.add('hidden');
  ui.resultCard.classList.add('hidden');
  ui.progressArea.classList.add('hidden');
  ui.dropzone.classList.remove('hidden');
  ui.btnCompress.disabled = true;
  updateRecommendedSummary();
  updateFitSummary();
  showError(null);
}

function updatePlayerSpec() {
  const res = state.lastResult;
  if (!res) return;
  if (state.previewMode === 'original') {
    ui.playerSpec.textContent = `${res.width}×${res.height} · Original · ${formatBytes(res.inputBytes)}`;
  } else {
    ui.playerSpec.textContent = `${res.outWidth}×${res.outHeight} · ${res.codec.toUpperCase()} · ${formatBytes(res.outputBytes)}`;
  }
}

// Compression
async function runCompression() {
  if (!state.file || state.busy) return;

  let config: EncodeSettings;
  try {
    config = getActiveSettings();
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
    return;
  }
  showError(null);
  state.busy = true;
  ui.btnCompress.disabled = true;
  ui.btnChangeFile.disabled = true;
  ui.btnClearFile.disabled = true;
  ui.btnCancel.classList.remove('hidden');
  ui.progressArea.classList.remove('hidden');
  ui.progressFill.style.transform = 'scaleX(0)';
  ui.progressStage.textContent = `Compressing (${config.codec.toUpperCase()})…`;
  ui.progressStats.textContent = '0% · 0.0s';

  const controller = new AbortController();
  state.abortController = controller;

  const tracker = new ProgressTracker();
  const renderProgress = () => {
    const snap = tracker.snapshot();
    ui.progressFill.style.transform = `scaleX(${snap.progress})`;
    ui.progressStats.textContent = snap.statsText;
    if (snap.finalizing) ui.progressStage.textContent = 'Finalizing MP4…';
  };
  const timer = window.setInterval(renderProgress, 100);

  try {
    const result = await compressWithWebCodecs({
      file: state.file,
      ...config,
      hardwareAcceleration: 'no-preference',
      signal: controller.signal,
      onProgress: (p, processedSec) => {
        tracker.update(p, processedSec);
        renderProgress();
      },
    });

    state.lastResult = result;
    resultUrl.set(result.blob);
    renderResult(result, config.audioBitrate !== null && Boolean(state.probe?.hasAudio));
  } catch (err) {
    showError(err instanceof ConversionCanceledError ? 'Compression canceled.' : err instanceof Error ? err.message : String(err));
  } finally {
    window.clearInterval(timer);
    state.busy = false;
    state.abortController = null;
    ui.btnCompress.disabled = !state.file;
    ui.btnChangeFile.disabled = false;
    ui.btnClearFile.disabled = false;
    ui.btnCancel.classList.add('hidden');
    ui.progressArea.classList.add('hidden');
  }
}

function outputName(): string {
  return `${(state.file?.name || 'video').replace(/\.[^.]+$/, '')}_compressed.mp4`;
}

function resultFile(res: CompressResult): File {
  return new File([res.blob], outputName(), { type: 'video/mp4' });
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let revealFrame = 0;

/** The signature moment: the file chip shrinks while its size and the percentage count to the result. */
function playReveal(res: CompressResult) {
  const isLarger = res.outputBytes > res.inputBytes;
  const render = (t: number) => {
    const bytes = res.inputBytes + (res.outputBytes - res.inputBytes) * t;
    const pct = Math.abs(1 - bytes / res.inputBytes) * 100;
    ui.savingsPill.textContent = `${isLarger ? '+' : '−'}${pct.toFixed(1)}%`;
    ui.revealSize.textContent = formatBytes(Math.round(bytes));
  };

  ui.revealThumb.getContext('2d')?.drawImage(ui.thumbVideo, 0, 0, ui.revealThumb.width, ui.revealThumb.height);
  ui.savingsPill.classList.toggle('larger', isLarger);
  cancelAnimationFrame(revealFrame);
  ui.reveal.classList.remove('play');
  if (reducedMotion.matches || isLarger) {
    render(1);
    return;
  }
  void ui.reveal.offsetWidth; // restart the CSS shrink
  ui.reveal.classList.add('play');

  const start = performance.now();
  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / 1100);
    render(1 - Math.pow(1 - t, 3)); // ease-out cubic, matches the chip's shrink
    if (t < 1) revealFrame = requestAnimationFrame(tick);
  };
  render(0);
  revealFrame = requestAnimationFrame(tick);
}

function renderResult(res: CompressResult, hasAudio: boolean) {
  const sec = res.elapsedMs / 1000;
  const speed = res.durationSec > 0 ? ` · ${(res.durationSec / sec).toFixed(1)}× faster than playback` : '';
  const ratio = res.outputBytes / res.inputBytes;
  const isLarger = ratio > 1;

  playReveal(res);
  // The bars already show both sizes; this line only speaks up when the result got bigger.
  ui.resultSummary.textContent = 'Your original is already smaller. Keep it.';
  ui.resultSummary.classList.toggle('hidden', !isLarger);
  ui.resultTiming.textContent = `Done in ${sec.toFixed(1)}s${speed}`;

  ui.barOrigVal.textContent = formatBytes(res.inputBytes);
  ui.barCompVal.textContent = formatBytes(res.outputBytes);
  ui.barCompFill.classList.toggle('larger', isLarger);
  ui.barCompFill.style.width = '100%';

  state.previewMode = 'split';
  setSegmentedValue('preview', 'split');

  ui.btnDownload.href = resultUrl.value ?? '#';
  ui.btnDownload.download = outputName();
  ui.btnDownload.classList.remove('saved');
  ui.downloadLabel.textContent = isLarger ? 'Download anyway' : `Download MP4 (${formatBytes(res.outputBytes)})`;
  ui.btnShare.classList.toggle('hidden', isLarger || !navigator.canShare?.({ files: [resultFile(res)] }));

  ui.resultCard.classList.remove('hidden');
  if (fileUrl.value && resultUrl.value) {
    comparePlayer.load(fileUrl.value, resultUrl.value, hasAudio);
  }
  updatePlayerSpec();

  void ui.barCompFill.offsetWidth;
  requestAnimationFrame(() => {
    const targetPct = Math.max(2, Math.min(100, ratio * 100));
    ui.barCompFill.style.width = `${targetPct.toFixed(1)}%`;
  });
}

// Event bindings
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme(theme: 'light' | 'dark') {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b0b0d' : '#f6f6f4');
}
ui.themeToggle.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  // Picking the system's own theme clears the override, so the app follows the system again.
  try {
    if (next === (systemDark.matches ? 'dark' : 'light')) localStorage.removeItem('squeeze-theme');
    else localStorage.setItem('squeeze-theme', next);
  } catch {}
});
systemDark.addEventListener('change', (e) => {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem('squeeze-theme');
  } catch {}
  if (!stored) applyTheme(e.matches ? 'dark' : 'light');
});

ui.dropzone.addEventListener('click', () => ui.fileInput.click());
ui.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    ui.fileInput.click();
  }
});
ui.btnBrowseFiles.addEventListener('click', (e) => {
  e.stopPropagation();
  ui.fileInputAny.click();
});
ui.btnChangeFile.addEventListener('click', () => ui.fileInput.click());
ui.btnClearFile.addEventListener('click', clearFile);
ui.fileInput.addEventListener('change', () => {
  const file = ui.fileInput.files?.[0];
  if (file) void selectFile(file);
});
ui.fileInputAny.addEventListener('change', () => {
  const file = ui.fileInputAny.files?.[0];
  if (file) void selectFile(file);
});

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  ui.dropzone.classList.add('drag-over');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) ui.dropzone.classList.remove('drag-over');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  ui.dropzone.classList.remove('drag-over');
  if (state.busy) return;
  const file = e.dataTransfer?.files?.[0];
  if (file) void selectFile(file);
});

ui.btnCompress.addEventListener('click', () => void runCompression());
ui.btnCancel.addEventListener('click', () => state.abortController?.abort());
ui.btnRecompress.addEventListener('click', () => {
  setSegmentedValue('mode', 'custom');
  setMode('custom');
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

ui.btnShare.addEventListener('click', () => {
  if (!state.lastResult) return;
  navigator.share({ files: [resultFile(state.lastResult)] }).catch((err: unknown) => {
    if (!(err instanceof DOMException && err.name === 'AbortError')) showError('Couldn’t open sharing. Use Download instead.');
  });
});

ui.btnDownload.addEventListener('click', () => {
  ui.btnDownload.classList.add('saved');
  const prev = ui.downloadLabel.textContent;
  ui.downloadLabel.textContent = 'Saved';
  window.setTimeout(() => {
    ui.btnDownload.classList.remove('saved');
    ui.downloadLabel.textContent = prev || 'Download MP4';
  }, 1600);
});

window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    if (!state.busy) ui.fileInput.click();
  } else if (e.key === 'Enter' && state.file && !state.busy && (!document.activeElement || document.activeElement === document.body)) {
    void runCompression();
  } else if (e.key === 'Escape') {
    if (comparePlayer.isExpanded) {
      comparePlayer.setExpanded(false);
    } else if (state.busy) {
      state.abortController?.abort();
    }
  }
});

window.addEventListener('resize', () => {
  document.querySelectorAll<HTMLElement>('.segmented').forEach(positionThumb);
});
window.addEventListener('pagehide', () => {
  fileUrl.clear();
  resultUrl.clear();
});

function claimSharedVideoFromSW(
  sw: ServiceWorker,
  onProgress: (loaded: number, total: number) => void
): Promise<File | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => resolve(null), 120_000);
    channel.port1.onmessage = (event) => {
      const msg = event.data as { type?: string; loaded?: number; total?: number; file?: unknown } | null;
      if (msg?.type === 'progress') {
        onProgress(msg.loaded ?? 0, msg.total ?? 0);
        return;
      }
      if (msg?.type === 'done') {
        window.clearTimeout(timeout);
        resolve(msg.file instanceof File ? msg.file : null);
      }
    };
    sw.postMessage({ type: 'claim-shared-video' }, [channel.port2]);
  });
}

async function consumeSharedVideo() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('shared') !== '1' || !('serviceWorker' in navigator)) return;

  window.history.replaceState({}, '', '/');
  setFileLoading('Loading shared video…');
  try {
    const reg = await navigator.serviceWorker.ready;
    const sw = navigator.serviceWorker.controller ?? reg.active;
    if (!sw) {
      setFileLoading(null);
      ui.dropzone.classList.remove('hidden');
      return;
    }

    const file = await claimSharedVideoFromSW(sw, (loaded, total) => {
      setFileLoading('Loading shared video…', loaded, total);
    });
    if (!file) {
      setFileLoading(null);
      ui.dropzone.classList.remove('hidden');
      return;
    }

    await selectFile(file);
  } catch {
    setFileLoading(null);
    ui.dropzone.classList.remove('hidden');
    showError('Could not load the shared video. Try picking it directly.');
  }
}

// Init
async function init() {
  if (/Android/i.test(navigator.userAgent)) ui.btnBrowseFiles.classList.remove('hidden');

  if ('serviceWorker' in navigator) {
    if (import.meta.env.PROD) {
      void navigator.serviceWorker.register('/sw.js').catch(() => {});
    } else {
      // Dev files keep their names, so a cache-first worker would serve stale code.
      void navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => void r.unregister()));
      void window.caches?.keys().then((keys) => keys.forEach((k) => void caches.delete(k)));
    }
  }

  bindSegmented<Mode>('mode', setMode);
  bindSegmented<QualityPreset>('quality', (q) => {
    state.custom.quality = q;
    ui.qualityHint.textContent = QUALITY_HINTS[q] || '';
  });
  bindSegmented<string>('res', (r) => {
    state.custom.maxShortSide = Number(r);
  });
  bindSegmented<VideoCodec>('codec', (c) => {
    state.custom.codec = c;
    ui.codecHint.textContent = CODEC_HINTS[c] || '';
  });
  bindSegmented<'10' | '25' | '50' | 'custom'>('target', (t) => {
    const isCustom = t === 'custom';
    ui.fitCustom.classList.toggle('hidden', !isCustom);
    if (isCustom) ui.fitCustomInput.focus();
    state.fitMiB = isCustom ? Number(ui.fitCustomInput.value) || 25 : Number(t);
    updateFitSummary();
  });
  ui.fitCustomInput.addEventListener('input', () => {
    const v = Number(ui.fitCustomInput.value);
    if (v > 0) {
      state.fitMiB = v;
      updateFitSummary();
    }
  });
  bindSegmented<AudioMode>('audio', (a) => {
    state.custom.audio = a;
  });
  bindSegmented<CompareViewMode>(
    'preview',
    (p) => {
      state.previewMode = p;
      comparePlayer.setMode(p);
      updatePlayerSpec();
    },
    true
  );

  // Start loading any shared video immediately in parallel with codec detection
  const sharedPromise = consumeSharedVideo();

  const supported = await detectSupportedCodecs(); // [] when WebCodecs is missing entirely
  state.supportedCodecs = supported;
  if (supported.length === 0) {
    showError('This browser can’t compress video. Update it, or try Chrome, Safari, Edge, or Firefox.');
    await sharedPromise;
    return;
  }

  const codecGroup = getSegmented('codec');
  codecGroup.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
    const c = btn.dataset.value as VideoCodec;
    if (!supported.includes(c)) {
      btn.disabled = true;
      btn.title = `${c.toUpperCase()} encoding is not supported by this browser`;
    }
  });

  if (!supported.includes(state.custom.codec) && supported[0]) {
    state.custom.codec = supported[0];
    setSegmentedValue('codec', state.custom.codec);
  }
  ui.codecHint.textContent = CODEC_HINTS[state.custom.codec] || '';
  updateRecommendedSummary();
  await sharedPromise;
}

void init();
