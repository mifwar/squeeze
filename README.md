# Squeeze

Compresses video on your device using the browser's **WebCodecs API** and [Mediabunny](https://github.com/Vanilagy/mediabunny).

**[squeeze.mifwar.com](https://squeeze.mifwar.com)**

## Features

- **Never uploaded:** video is decoded, scaled and re-encoded in your browser.
- **Recommended mode:** smart defaults that keep the original resolution (Balanced, H.264 MP4).
- **Fit size mode:** aim for 10, 25 or 50 MB (or your own size), with an estimate before you start; lowers the resolution only when needed.
- **Custom mode:** quality, max resolution (1080p / 720p / 480p), codec (H.264, HEVC, VP9, AV1, where the browser can encode them) and audio mute.
- **Before / after comparison:** synchronized split-screen slider with an expandable theater view.
- **Live progress:** remaining-time estimate, encode speed and size comparison.
- **Installable PWA:** works offline after the first visit.
- **Android share target:** share a video straight to Squeeze from another app once installed.
- **Light and dark themes:** follows the system, with a manual toggle.

## Limits

- Needs a browser with WebCodecs. Available codecs and speed depend on your device and browser.
- The compressed file is held in memory until you download it, so very large outputs are bounded by available RAM.
- One video at a time.

## Privacy

Your video never leaves your device. The site is hosted on Cloudflare, which, like any web host, receives visitors' IP addresses to serve pages. Cloudflare Web Analytics counts page views and load speed without cookies, storage or fingerprinting; it never receives your videos.

## Development

```sh
bun install
bun run dev
```

The promo video's source is in [`promo/`](promo/).

## Deploy

```sh
bun run deploy
```

## License

[MIT](LICENSE). Mediabunny is used unmodified under [MPL-2.0](https://www.mozilla.org/en-US/MPL/2.0/); see [third-party notices](public/third-party-notices.txt).

Made by [mifwar](https://mifwar.com).
