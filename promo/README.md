# Squeeze promo

Separate from the app: own `package.json`, not part of the Vite build or the deploy.

```sh
bun install && (cd .. && bun run build)
bun run capture                # macOS 15+, screen recording permission: films mifwar.com, runs it through the live app (page network blocked)
sh capture/frames.sh           # frames used by the scene (needed once per capture)
bun run music                  # assets/music.wav
bun run render                 # out/squeeze-promo.mp4 (1080p60) + -4k.mp4
bun run render vertical        # out/squeeze-promo-vertical.mp4 (1080x1920)
bun run render --still 3,17.8  # preview frames
```

- `scene/` is the real app (`../dist`) in an iframe, driven frame by frame. `scene/timeline.mjs` holds all timing; `music.mjs` reads it too.
- The compression numbers on screen come from `assets/run.json`, the log of a real run. Re-capturing changes the numbers hard-coded in `scene/` (23.96, 3.19, 86.7).
- The progress bar replays that log 1:1. It is the third, warmed-up run; the first took 8.65s.
