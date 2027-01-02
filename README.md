# Tubey

Gives an image or a video the look of a cathode-ray tube screen and saves the
result. Rendering runs in a Web Worker on an `OffscreenCanvas` with a WebGL2
shader. A Still (an image) falls back to the main thread when the browser lacks
either.

A Video is decoded and encoded in the worker with WebCodecs, its Export is
rendered on further workers where cores allow, and it has no main-thread
fallback: browsers without WebCodecs or worker canvas support handle
Stills only. [ADR 0001](docs/adr/0001-video-through-webcodecs.md) records why,
and [GLOSSARY.md](GLOSSARY.md) defines the project's terms (Source, Still,
Video, Frame, Screen, Export, Effect, Stage).

## Getting started

Requires the [Vite+](https://viteplus.dev) `vp` CLI.

```sh
vp install
vp hooks enable
vp dev
```

| Command      | Does                           |
| ------------ | ------------------------------ |
| `vp dev`     | Starts the dev server          |
| `vp build`   | Builds into `dist/`            |
| `vp preview` | Serves the production build    |
| `vp check`   | Formats, lints and type checks |
| `vp test`    | Runs the tests                 |

## Licence

Source code is licensed under the GNU Affero General Public License v3.0 only.
See [LICENSE](LICENSE).
