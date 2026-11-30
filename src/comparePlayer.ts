import { formatDuration } from './format';

export type CompareViewMode = 'split' | 'compressed' | 'original';

export interface ComparePlayerElements {
  root: HTMLElement;
  backdrop: HTMLElement;
  stage: HTMLElement;
  originalVideo: HTMLVideoElement;
  compressedVideo: HTMLVideoElement;
  divider: HTMLElement;
  badgeOriginal: HTMLElement;
  badgeCompressed: HTMLElement;
  btnPlay: HTMLButtonElement;
  scrubber: HTMLInputElement;
  timeLabel: HTMLElement;
  btnMute: HTMLButtonElement;
  btnExpand: HTMLButtonElement;
}

export class ComparePlayer {
  private readonly el: ComparePlayerElements;
  private mode: CompareViewMode = 'split';
  private splitPct = 50;
  private expanded = false;
  private rafId = 0;
  private seeking = false;
  private dragging = false;

  constructor(el: ComparePlayerElements) {
    this.el = el;
    this.bindEvents();
    this.applySplit(50);
  }

  load(originalUrl: string, compressedUrl: string, hasAudio: boolean): void {
    this.stopLoop();
    const { originalVideo, compressedVideo, btnMute, scrubber, timeLabel } = this.el;

    originalVideo.pause();
    compressedVideo.pause();
    originalVideo.muted = true;
    compressedVideo.muted = !hasAudio;
    btnMute.classList.toggle('muted', !hasAudio);
    btnMute.disabled = !hasAudio;

    originalVideo.src = originalUrl;
    compressedVideo.src = compressedUrl;
    scrubber.value = '0';
    scrubber.style.setProperty('--pct', '0%');
    timeLabel.textContent = '0:00 / 0:00';
    this.setPlayingUI(false);

    this.setMode('split');
    this.applySplit(50);
  }

  setMode(mode: CompareViewMode): void {
    this.mode = mode;
    const { stage, divider, badgeOriginal, badgeCompressed } = this.el;
    stage.dataset.mode = mode;

    const isSplit = mode === 'split';
    divider.classList.toggle('hidden', !isSplit);
    badgeOriginal.classList.toggle('hidden', mode === 'compressed');
    badgeCompressed.classList.toggle('hidden', mode === 'original');

    if (mode === 'compressed') {
      stage.style.setProperty('--split', '0%');
    } else if (mode === 'original') {
      stage.style.setProperty('--split', '100%');
    } else {
      this.applySplit(this.splitPct);
    }
  }

  setExpanded(expanded: boolean): void {
    this.expanded = expanded;
    this.el.root.classList.toggle('expanded', expanded);
    this.el.backdrop.classList.toggle('hidden', !expanded);
    this.el.btnExpand.classList.toggle('expanded', expanded);
    this.el.btnExpand.setAttribute('aria-label', expanded ? 'Exit expanded view' : 'Expand preview');
    this.el.btnExpand.title = expanded ? 'Exit expanded view (Esc)' : 'Expand preview';
    document.body.style.overflow = expanded ? 'hidden' : '';
  }

  get isExpanded(): boolean {
    return this.expanded;
  }

  dispose(): void {
    this.setExpanded(false);
    this.stopLoop();
    this.el.originalVideo.pause();
    this.el.compressedVideo.pause();
    this.el.originalVideo.removeAttribute('src');
    this.el.compressedVideo.removeAttribute('src');
  }

  private applySplit(pct: number): void {
    const clamped = Math.max(0, Math.min(100, pct));
    this.splitPct = clamped;
    this.el.stage.style.setProperty('--split', `${clamped.toFixed(2)}%`);
    this.el.divider.setAttribute('aria-valuenow', String(Math.round(clamped)));
    this.el.badgeOriginal.style.opacity = clamped < 12 ? '0' : '1';
    this.el.badgeCompressed.style.opacity = clamped > 88 ? '0' : '1';
  }

  private setPlayingUI(playing: boolean): void {
    this.el.btnPlay.classList.toggle('playing', playing);
    this.el.btnPlay.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  }

  private updateSplitFromClientX(clientX: number): void {
    const rect = this.el.stage.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    this.applySplit(pct);
  }

  private syncTimeUI(): void {
    const { compressedVideo, originalVideo, scrubber, timeLabel } = this.el;
    const dur = compressedVideo.duration;
    const cur = compressedVideo.currentTime;

    if (Number.isFinite(dur) && dur > 0) {
      if (!this.seeking) {
        const pct = (cur / dur) * 100;
        scrubber.value = String(pct);
        scrubber.style.setProperty('--pct', `${pct.toFixed(2)}%`);
      }
      timeLabel.textContent = `${formatDuration(cur)} / ${formatDuration(dur)}`;
    }

    // Keep original video frame-locked during playback
    if (
      !compressedVideo.paused &&
      originalVideo.readyState >= 2 &&
      Math.abs(originalVideo.currentTime - cur) > 0.08
    ) {
      originalVideo.currentTime = cur;
    }
  }

  private startLoop(): void {
    this.stopLoop();
    const tick = () => {
      this.syncTimeUI();
      if (!this.el.compressedVideo.paused) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private async togglePlay(): Promise<void> {
    const { compressedVideo, originalVideo } = this.el;
    if (compressedVideo.paused) {
      if (compressedVideo.ended) {
        compressedVideo.currentTime = 0;
        originalVideo.currentTime = 0;
      } else {
        originalVideo.currentTime = compressedVideo.currentTime;
      }
      await Promise.allSettled([compressedVideo.play(), originalVideo.play()]);
      this.setPlayingUI(true);
      this.startLoop();
    } else {
      compressedVideo.pause();
      originalVideo.pause();
      originalVideo.currentTime = compressedVideo.currentTime;
      this.setPlayingUI(false);
      this.stopLoop();
      this.syncTimeUI();
    }
  }

  private bindEvents(): void {
    const { stage, divider, compressedVideo, originalVideo, btnPlay, scrubber, btnMute } = this.el;

    // Drag split handle (mouse + touch)
    const onPointerDown = (e: PointerEvent) => {
      if (this.mode !== 'split') return;
      this.dragging = true;
      stage.setPointerCapture(e.pointerId);
      this.updateSplitFromClientX(e.clientX);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.updateSplitFromClientX(e.clientX);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (stage.hasPointerCapture(e.pointerId)) {
        stage.releasePointerCapture(e.pointerId);
      }
    };

    stage.addEventListener('pointerdown', onPointerDown);
    stage.addEventListener('pointermove', onPointerMove);
    stage.addEventListener('pointerup', onPointerUp);
    stage.addEventListener('pointercancel', onPointerUp);

    // Keyboard control on divider
    divider.addEventListener('keydown', (e) => {
      if (this.mode !== 'split') return;
      const step = e.shiftKey ? 10 : 2;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.applySplit(this.splitPct - step);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.applySplit(this.splitPct + step);
      }
    });

    // Playback controls
    btnPlay.addEventListener('click', () => void this.togglePlay());

    btnMute.addEventListener('click', () => {
      compressedVideo.muted = !compressedVideo.muted;
      btnMute.classList.toggle('muted', compressedVideo.muted);
    });

    this.el.btnExpand.addEventListener('click', () => {
      this.setExpanded(!this.expanded);
    });

    this.el.backdrop.addEventListener('click', () => {
      this.setExpanded(false);
    });

    scrubber.addEventListener('input', () => {
      this.seeking = true;
      const dur = compressedVideo.duration;
      const pct = Number(scrubber.value);
      scrubber.style.setProperty('--pct', `${pct.toFixed(2)}%`);
      if (Number.isFinite(dur) && dur > 0) {
        const target = (pct / 100) * dur;
        compressedVideo.currentTime = target;
        originalVideo.currentTime = target;
        this.el.timeLabel.textContent = `${formatDuration(target)} / ${formatDuration(dur)}`;
      }
    });
    scrubber.addEventListener('change', () => {
      this.seeking = false;
    });

    compressedVideo.addEventListener('loadedmetadata', () => this.syncTimeUI());
    compressedVideo.addEventListener('ended', () => {
      originalVideo.pause();
      this.setPlayingUI(false);
      this.stopLoop();
      this.syncTimeUI();
    });
  }
}
