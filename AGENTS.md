# Agents

Tubey is a standalone React single-page app that gives an image a custom
post-processing effect. It uses Vite+ (`vp`) for tooling and Tailwind CSS v4
for styles.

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
  shader and the worker (`tube.worker.ts`)
- `src/components/ui/` — UI components (`button`, `card`, `dialog`,
  `dropdown-menu`, `empty`, `image-comparison`)
- `src/styles/global.css` — Tailwind entry and theme tokens
- `src/assets/grain.avif` — grain texture, imported so Vite hashes it
- `src/assets/examples/` — gallery images, with sources in `CREDITS.md`
- `scripts/linter-rules/` — custom Oxlint rules

Import through the path aliases (`@/`, `@assets/`, `@components/`,
`@features/`), not relative paths. The one exception is the worker URL in
`transport.ts`, which stays relative so Vite emits the worker chunk.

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
