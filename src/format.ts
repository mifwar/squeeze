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

/**
 * Tracks encoding progress and produces a jitter-free remaining-time estimate
 * by blending the overall average rate with an exponentially smoothed recent rate.
 */
export class ProgressTracker {
  private readonly startMs = performance.now();
  private lastSampleMs = this.startMs;
  private lastSampleProgress = 0;
  private smoothedRate = 0;
  private progress = 0;
  private processedSec = 0;

  update(progress: number, processedSec: number): void {
    const now = performance.now();
    const dt = (now - this.lastSampleMs) / 1000;
    const dp = progress - this.lastSampleProgress;
    if (dt >= 0.2 && dp > 0) {
      const instRate = dp / dt;
      this.smoothedRate = this.smoothedRate > 0 ? this.smoothedRate * 0.7 + instRate * 0.3 : instRate;
      this.lastSampleMs = now;
      this.lastSampleProgress = progress;
    }
    this.progress = Math.max(0, Math.min(1, progress));
    this.processedSec = processedSec;
  }

  snapshot(): { progress: number; finalizing: boolean; statsText: string } {
    const elapsed = (performance.now() - this.startMs) / 1000;
    const pct = Math.round(this.progress * 100);
    const speed =
      elapsed > 0.25 && this.processedSec > 0 ? ` · ${(this.processedSec / elapsed).toFixed(1)}×` : '';

    if (this.progress >= 0.995) {
      return { progress: this.progress, finalizing: true, statsText: `${pct}% · almost done${speed}` };
    }

    if (this.progress >= 0.03 && elapsed >= 0.5) {
      const avgRate = this.progress / elapsed;
      const rate = this.smoothedRate > 0 ? this.smoothedRate * 0.6 + avgRate * 0.4 : avgRate;
      const eta = formatEta((1 - this.progress) / rate);
      if (eta) {
        return { progress: this.progress, finalizing: false, statsText: `${pct}% · ${eta}${speed}` };
      }
    }

    return {
      progress: this.progress,
      finalizing: false,
      statsText: `${pct}% · ${elapsed.toFixed(1)}s${speed}`,
    };
  }
}
