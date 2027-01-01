import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

const src = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url));

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@/": src(""),
      "@assets": src("assets"),
      "@components": src("components"),
      "@features": src("features"),
    },
  },
  worker: {
    format: "es",
  },
  test: {
    exclude: ["**/node_modules/**", "**/.git/**", ".claude/**"],
  },
  optimizeDeps: {
    exclude: ["@jsquash/avif", "@jsquash/jxl"],
  },
  fmt: {
    ignorePatterns: [".claude/**"],
    sortTailwindcss: {
      functions: ["cn"],
      preserveWhitespace: false,
      stylesheet: "./src/styles/global.css",
    },
    sortImports: {
      groups: [
        "type-import",
        ["value-builtin", "value-external"],
        "type-internal",
        "value-internal",
        ["type-parent", "type-sibling", "type-index"],
        ["value-parent", "value-sibling", "value-index"],
        "unknown",
      ],
    },
    sortPackageJson: true,
  },
  lint: {
    ignorePatterns: [".claude/**"],
    jsPlugins: [
      { name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
      { name: "shadcn", specifier: "@shadcn/lint" },
      {
        name: "icons",
        specifier: fileURLToPath(new URL("./scripts/linter-rules/icons.mjs", import.meta.url)),
      },
      {
        name: "tailwind",
        specifier: fileURLToPath(new URL("./scripts/linter-rules/tailwind.mjs", import.meta.url)),
      },
      {
        name: "modules",
        specifier: fileURLToPath(new URL("./scripts/linter-rules/modules.mjs", import.meta.url)),
      },
      {
        name: "classes",
        specifier: fileURLToPath(new URL("./scripts/linter-rules/classes.mjs", import.meta.url)),
      },
      {
        name: "types",
        specifier: fileURLToPath(new URL("./scripts/linter-rules/types.mjs", import.meta.url)),
      },
      {
        name: "docs",
        specifier: fileURLToPath(new URL("./scripts/linter-rules/docs.mjs", import.meta.url)),
      },
    ],
    options: { typeAware: true, typeCheck: true },
    rules: {
      "shadcn/no-arbitrary-values": "error",
      "shadcn/no-inline-styles": "error",
      "shadcn/no-raw-colors": "error",
      "shadcn/no-restyle": "error",
      "shadcn/no-unknown-classes": "error",
      "shadcn/require-static-classes": "error",
      "tailwind/no-max-md": "error",
      "icons/require-icon-postfix": "error",
      "modules/no-barrel-exports": "error",
      "classes/no-class-interpolation": "error",
      "types/no-react-namespace": "error",
      "docs/max-chars": ["error", { limit: 5000 }],
      "vite-plus/prefer-vite-plus-imports": "error",
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["./*", "../*"],
              message: "Use a path alias (e.g. @features/...) instead of ./ relative imports",
            },
          ],
        },
      ],
    },
    overrides: [
      {
        files: ["src/components/ui/**"],
        rules: {
          "modules/no-barrel-exports": "off",
          "shadcn/no-restyle": "off",
          "shadcn/no-arbitrary-values": "off",
          "shadcn/require-static-classes": "off",
        },
      },
    ],
  },
  staged: {
    "*.{css,html,js,json,md,mjs,mts,ts,tsx,yaml,yml}": "vp check --fix",
    "{AGENTS,README}.md": () => "vp lint scripts/linter-rules/docs.mjs",
  },
});
