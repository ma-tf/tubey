# Tubey

Shows an image through a cathode-ray screen, as broadcast phosphor dots on
tilted glass, and saves the result as a PNG. Rendering runs in a Web Worker on
an `OffscreenCanvas` with a WebGL2 shader, and falls back to the main thread
when the browser lacks either.

Extracted from the CRT page on [m4t.tf](https://m4t.tf).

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
