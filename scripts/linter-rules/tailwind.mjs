import path from "node:path";

export function maxMdVariants(source) {
  const found = source.match(/max-md:[^\s"'`]+/g);
  if (!found) return null;
  return [...new Set(found)].join(", ");
}

const noMaxMd = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow max-md: variant classes in favour of mobile-first md: variants.",
    },
    messages: {
      maxMd:
        'Write mobile-first: use the base classes for the small-screen layout and layer "md:" variants over them, not "max-md:" (found {{variants}}).',
    },
  },
  createOnce(context) {
    return {
      Program(node) {
        const filename = path.relative(context.cwd, context.filename ?? "");
        if (!filename.startsWith(`src${path.sep}`)) return;
        const variants = maxMdVariants(context.sourceCode?.text ?? "");
        if (!variants) return;
        context.report({ node, messageId: "maxMd", data: { variants } });
      },
    };
  },
};

export default {
  meta: { name: "tailwind" },
  rules: {
    "no-max-md": noMaxMd,
  },
};
