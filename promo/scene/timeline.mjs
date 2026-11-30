// Single source of truth for timing. 120 BPM: one beat = 0.5s, one bar = 2s.
export const FPS = 60;
export const DURATION = 44;
export const T = {
  squeeze: [2, 2.5, 3], logo: 4, word: 4.5, tag: 5,
  app: 6.5, drop: 8, compress: 10, result: 16,
  play: 19, expand: 22, pause: 25.5, collapse: 29.5,
  theme: 30.5, custom: 31.5, quality: 32, res: 32.5, hevc: 33, av1: 33.5, mute: 34,
  facts: 35, end: 40,
};
export const FACT_TIMES = [35, 35.5, 36, 36.5, 37];
export const CLICKS = [T.compress, T.play, T.expand, T.pause, T.collapse, T.theme, T.custom, T.quality, T.res, T.hevc, T.av1, T.mute];
