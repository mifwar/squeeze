export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDuration(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return '0:00';
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export function formatEta(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.ceil(sec);
  if (total < 60) return `~${total}s left`;
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return rem > 0 ? `~${mins}m ${rem}s left` : `~${mins}m left`;
}

const WINDOW_MS = 6000;
const DISPLAY_INTERVAL_MS = 1000;

/**
 * Tracks encoding progress and produces a calm, non-jumpy ETA even when
 * hardware encoders flush frames in uneven bursts (e.g. 4K GOPs on mobile).
 */
export class ProgressTracker {
  private readonly startMs = performance.now();
  private readonly samples: Array<{ t: number; p: number }> = [{ t: this.startMs, p: 0 }];
  private progress = 0;
  private processedSec = 0;
  private smoothedEtaSec: number | null = null;
  private displayedEtaSec: number | null = null;
  private lastDisplayMs = 0;

  update(progress: number, processedSec: number): void {
    const now = performance.now();
    const clamped = Math.max(this.progress, Math.min(1, progress));
    this.progress = clamped;
    this.processedSec = processedSec;

    const last = this.samples[this.samples.length - 1];
    if (!last || now - last.t >= 400) {
      this.samples.push({ t: now, p: clamped });
      const cutoff = now - WINDOW_MS;
      while (this.samples.length > 2 && this.samples[1]!.t < cutoff) {
        this.samples.shift();
      }
    }

    const elapsedSec = (now - this.startMs) / 1000;
    if (clamped >= 0.04 && elapsedSec >= 1.5 && clamped < 0.995) {
      const oldest = this.samples[0]!;
      const winDt = (now - oldest.t) / 1000;
      const winDp = clamped - oldest.p;

      const avgRate = clamped / elapsedSec;
      const winRate = winDt >= 1.5 && winDp > 0 ? winDp / winDt : avgRate;
      const rate = avgRate * 0.6 + winRate * 0.4;

      if (rate > 0) {
        const rawEta = (1 - clamped) / rate;
        this.smoothedEtaSec =
          this.smoothedEtaSec === null ? rawEta : this.smoothedEtaSec * 0.85 + rawEta * 0.15;
      }
    }
  }

  snapshot(): { progress: number; finalizing: boolean; statsText: string } {
    const now = performance.now();
    const elapsedSec = (now - this.startMs) / 1000;
    const pct = Math.round(this.progress * 100);
    const speed =
      elapsedSec > 0.5 && this.processedSec > 0
        ? ` · ${(this.processedSec / elapsedSec).toFixed(1)}×`
        : '';

    if (this.progress >= 0.995) {
      return { progress: this.progress, finalizing: true, statsText: `${pct}% · almost done${speed}` };
    }

    if (this.smoothedEtaSec !== null) {
      if (this.displayedEtaSec === null || now - this.lastDisplayMs >= DISPLAY_INTERVAL_MS) {
        this.displayedEtaSec = this.smoothedEtaSec;
        this.lastDisplayMs = now;
      }
      const eta = formatEta(this.displayedEtaSec);
      if (eta) {
        return { progress: this.progress, finalizing: false, statsText: `${pct}% · ${eta}${speed}` };
      }
    }

    return {
      progress: this.progress,
      finalizing: false,
      statsText: `${pct}% · ${elapsedSec.toFixed(1)}s${speed}`,
    };
  }
}
