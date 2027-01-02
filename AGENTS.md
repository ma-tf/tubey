# Agents

Tubey is a standalone React single-page app that gives a Still or a Video (an
image or video file the user loads) a custom post-processing effect. It uses
Vite+ (`vp`) for tooling and Tailwind CSS v4 for styles.

## Commands

- **`vp install`** — Install dependencies (run after pulling)
- **`vp dev`** — Start the dev server
- **`vp build`** — Production build into `dist/`
- **`vp preview`** — Serve the production build
- **`vp check`** — Format, lint and type check; `vp check --fix` applies fixes
- **`vp test`** — Run the Vitest suite
- **`vp run golden:verify`** — Check renders are byte-exact against the goldens

`vp <name>` runs a Vite+ built-in; `vp run <name>` runs a `package.json` script.
Vite+ docs live in `node_modules/vite-plus/docs`.

## Layout

- `src/features/tube/` — the effect: components, hook, renderer, WebGL2
  shader and the main worker (`tube.worker.ts`)
- `src/features/tube/source.ts` — the kinds of Source (Still, Video) and how
  a file is told apart
- `src/features/tube/video.ts` — the opened-Video interface the renderer
  uses, Video failures and the presented timeline
- `src/features/tube/video-input.ts`, `video-decoder.ts`, `video-encoder.ts`
  — the only modules that import `mediabunny`: opening a container,
  decoding a Frame, and probing and running a Video Export
- `src/features/tube/video-export.ts` — Video Export without a browser: its
  types, format and bitrate choice, even sizes, the resolution choices, the
  sound outcome, the conversion timing and the time-remaining estimate
- `src/features/tube/render-pool.ts`, `render.worker.ts` — the render workers
  a Video Export treats its Frames on, and the worker each one runs
- `src/features/tube/frame-window.ts` — keeps the Frames of a Video Export in
  order, and bounds how many are in flight, while render workers treat them
- `src/features/tube/stages.ts` — the switchable Stages of the Effect and
  their saved choice
- `src/features/tube/export-files.ts`, `export-sweep.ts` — temporary Export
  files in the origin private file system, and their clean-up
- `src/components/ui/` — UI components (`button`, `card`, `dialog`,
  `dropdown-menu`, `empty`, `image-comparison`)
- `src/styles/global.css` — Tailwind entry and theme tokens
- `src/assets/grain.avif` — grain texture, imported so Vite hashes it
- `src/assets/examples/` — gallery images, with sources in `CREDITS.md`
- `scripts/linter-rules/` — custom Oxlint rules
- `GLOSSARY.md` — the domain terms (Source, Still, Video, Frame, Screen,
  Export, Effect, Stage); use them in code, tests, commits and docs. UI copy
  keeps plain words ("image", "video", "frame")
- `docs/adr/` — architecture decision records

Video runs only in workers, through WebCodecs. It has no main-thread
fallback (`docs/adr/0001-video-through-webcodecs.md`): the local transport
passes no Video dependencies, so such browsers handle Stills only.

Import through the path aliases (`@/`, `@assets/`, `@components/`,
`@features/`), not relative paths. The one exception is a worker URL, which
stays relative so Vite emits the worker chunk.

## Conventions

- Never write code comments, unless the user explicitly asks for one.
- Use British English for documentation and UI copy. Technical terms and API
  names keep their original spelling (for example CSS `color`).
- Import Phosphor icons with the `Icon` postfix (`UploadSimpleIcon`); the bare
  name is a deprecated alias. The `icons/require-icon-postfix` rule enforces it.
- Commits follow conventional commits (`type(scope): subject`), checked by
  commitlint: header and body lines at most 100 characters, body at most 200
  in total.
- `AGENTS.md` and `README.md` are capped at 5000 characters
  (`docs/max-chars`); split a file rather than grow it.
- Git hooks live in `.vite-hooks`: pre-commit runs `vp staged`, commit-msg
  runs commitlint and pre-push runs `vp test`. Run `vp hooks enable` in a
  fresh clone.
