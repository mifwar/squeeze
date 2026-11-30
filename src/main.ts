import type { VideoCodec } from 'mediabunny';
import {
  ConversionCanceledError,
  compressWithWebCodecs,
  computeOutputDimensions,
  detectSupportedCodecs,
  probeVideo,
  type CompressResult,
  type QualityPreset,
  type VideoProbe,
} from './compressor';
import { ComparePlayer, type CompareViewMode } from './comparePlayer';
import { ProgressTracker, formatBytes, formatDuration } from './format';

type Mode = 'recommended' | 'custom';
type AudioMode = 'keep' | 'mute';

interface ActiveConfig {
  codec: VideoCodec;
  quality: QualityPreset;
  maxShortSide: number;
  muteAudio: boolean;
}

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
  high: 'Near-lossless · minimal compression',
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
  engineStatus: byId<HTMLSpanElement>('engine-status'),
  engineStatusText: byId<HTMLSpanElement>('engine-status-text'),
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
  resultSummary: byId<HTMLSpanElement>('result-summary'),
  resultTiming: byId<HTMLDivElement>('result-timing'),
  barOrigVal: byId<HTMLSpanElement>('bar-orig-val'),
  barCompVal: byId<HTMLSpanElement>('bar-comp-val'),
  barCompFill: byId<HTMLDivElement>('bar-comp-fill'),
  playerSpec: byId<HTMLSpanElement>('player-spec'),
  btnDownload: byId<HTMLAnchorElement>('btn-download'),
  downloadLabel: byId<HTMLSpanElement>('download-label'),
  btnRecompress: byId<HTMLButtonElement>('btn-recompress'),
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
  previewMode: 'split' as CompareViewMode,
  busy: false,
  abortController: null as AbortController | null,
  lastResult: null as CompressResult | null,
};

function getRecommendedCodec(): VideoCodec {
  return state.supportedCodecs.includes('avc') ? 'avc' : (state.supportedCodecs[0] ?? 'avc');
}

function getActiveConfig(): ActiveConfig {
  if (state.mode === 'recommended') {
    return {
      codec: getRecommendedCodec(),
      quality: RECOMMENDED_QUALITY,
      maxShortSide: RECOMMENDED_MAX_RES,
      muteAudio: false,
    };
  }
  return {
    codec: state.custom.codec,
    quality: state.custom.quality,
    maxShortSide: state.custom.maxShortSide,
    muteAudio: state.custom.audio === 'mute',
  };
}

function showError(msg: string | null) {
  ui.errorBanner.classList.toggle('hidden', !msg);
  ui.errorBanner.textContent = msg ?? '';
}

function updateRecommendedSummary() {
  const codec = getRecommendedCodec();
  const codecLabel = codec === 'avc' ? 'H.264 MP4' : `${codec.toUpperCase()} MP4`;

  if (!state.probe) {
    ui.recDesc.textContent = `Balanced quality · Original resolution · Plays everywhere (${codecLabel})`;
    return;
  }

  const { width, height } = state.probe;
  const out = computeOutputDimensions(width, height, RECOMMENDED_MAX_RES);
  const resText = out.scaled ? `Scales ${width}×${height} → ${out.width}×${out.height}` : `Keeps ${width}×${height}`;
  ui.recDesc.textContent = `${resText} · Balanced quality · ${codecLabel}`;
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
  const isCustom = mode === 'custom';
  ui.recCard.classList.toggle('hidden', isCustom);
  ui.customPanel.classList.toggle('open', isCustom);
  if (isCustom) {
    requestAnimationFrame(() => {
      ui.customPanel.querySelectorAll<HTMLElement>('.segmented').forEach(positionThumb);
    });
  }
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

  const config = getActiveConfig();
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
    renderResult(result);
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

function renderResult(res: CompressResult) {
  const sec = res.elapsedMs / 1000;
  const speed = res.durationSec > 0 ? ` · ${(res.durationSec / sec).toFixed(1)}× realtime` : '';
  const ratio = res.outputBytes / res.inputBytes;
  const diffPct = (1 - ratio) * 100;
  const isLarger = diffPct < 0;

  ui.savingsPill.textContent = isLarger ? `+${Math.abs(diffPct).toFixed(1)}%` : `-${diffPct.toFixed(1)}%`;
  ui.savingsPill.classList.toggle('larger', isLarger);
  ui.resultSummary.textContent = `${formatBytes(res.inputBytes)} → ${formatBytes(res.outputBytes)}`;
  ui.resultTiming.textContent = `${sec.toFixed(2)}s${speed}`;

  ui.barOrigVal.textContent = formatBytes(res.inputBytes);
  ui.barCompVal.textContent = formatBytes(res.outputBytes);
  ui.barCompFill.classList.toggle('larger', isLarger);
  ui.barCompFill.style.width = '100%';

  state.previewMode = 'split';
  setSegmentedValue('preview', 'split');

  const stem = (state.file?.name || 'video').replace(/\.[^.]+$/, '');
  ui.btnDownload.href = resultUrl.value ?? '#';
  ui.btnDownload.download = `${stem}_compressed.mp4`;
  ui.btnDownload.classList.remove('saved');
  ui.downloadLabel.textContent = `Download MP4 (${formatBytes(res.outputBytes)})`;

  ui.resultCard.classList.remove('hidden');
  if (fileUrl.value && resultUrl.value) {
    const hasAudio = Boolean(state.probe?.hasAudio) && !getActiveConfig().muteAudio;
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
ui.themeToggle.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('squeeze-theme', next);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#0b0b0d' : '#f6f6f4');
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
  } else if (e.key === 'Enter' && state.file && !state.busy && document.activeElement?.tagName !== 'BUTTON') {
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
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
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

  if (typeof VideoEncoder === 'undefined') {
    ui.engineStatus.classList.add('unsupported');
    ui.engineStatusText.textContent = 'WebCodecs unavailable';
    showError('Your browser does not support the WebCodecs API. Try Chrome, Safari, Edge, or Firefox.');
    await sharedPromise;
    return;
  }

  const supported = await detectSupportedCodecs();
  state.supportedCodecs = supported;
  if (supported.length === 0) {
    ui.engineStatus.classList.add('unsupported');
    ui.engineStatusText.textContent = 'No encoders found';
    await sharedPromise;
    return;
  }

  ui.engineStatus.classList.add('ready');
  ui.engineStatusText.textContent = 'WebCodecs Ready';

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
