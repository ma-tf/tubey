# Video through WebCodecs, with no fallback

Tubey is a static site with no server and no cross-origin isolation headers, so a Video has to be
decoded, processed and encoded in the browser. We use WebCodecs for decoding and encoding and
`mediabunny` for reading and writing containers, and Video is simply unavailable in browsers
without WebCodecs or without worker canvas support: they stay Stills-only.

## Considered Options

- **ffmpeg.wasm**: works everywhere, but costs roughly a 30 MB download and encodes many times
  slower. Its multithreaded build needs cross-origin isolation, which GitHub Pages cannot provide.
- **`MediaRecorder` on a canvas stream**: records in real time only, drops frames under load and
  cannot keep the Source's exact frame timing.
- **A main-thread fallback for Video**: every browser with WebCodecs also has worker canvas
  support, so the fallback would be code no browser runs.
