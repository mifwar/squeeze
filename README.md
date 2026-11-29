# Squeeze

Fast, private, 100% client-side video compressor powered by the browser's hardware-accelerated **WebCodecs API** and [`mediabunny`](https://github.com/Vanilagy/mediabunny).

## Features

- **Zero uploads:** Everything is decoded, scaled, and re-encoded locally in your browser.
- **Recommended & Custom modes:** One-click smart defaults (`Balanced · Max 1080p · H.264 MP4`) or custom codec (`H.264`, `HEVC`, `VP9`, `AV1`), quality, max resolution, and audio mute.
- **Live ETA & A/B preview:** Synced progress bar with smoothed remaining-time estimate, before/after size comparison, and side-by-side Compressed / Original playback.
- **Light & dark mode:** Respects system theme with manual toggle.

## Development

```sh
bun install
bun run dev
```

## Deploy

```sh
bun run deploy
```

Made by [mifwar](https://mifwar.com).
