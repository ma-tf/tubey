const SNIPPET_LIMIT = 60;

function snippet(text) {
  const line = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > SNIPPET_LIMIT ? `${line.slice(0, SNIPPET_LIMIT - 1)}…` : line;
}

const childFields = {
  CallExpression: ["arguments"],
  ConditionalExpression: ["consequent", "alternate"],
  LogicalExpression: ["left", "right"],
  BinaryExpression: ["left", "right"],
  ArrayExpression: ["elements"],
  ParenthesizedExpression: ["expression"],
  TSAsExpression: ["expression"],
  TSSatisfiesExpression: ["expression"],
  TSNonNullExpression: ["expression"],
  TSTypeAssertion: ["expression"],
  TSInstantiationExpression: ["expression"],
  ChainExpression: ["expression"],
  AwaitExpression: ["argument"],
  SequenceExpression: ["expressions"],
  TaggedTemplateExpression: ["quasi"],
  SpreadElement: ["argument"],
};

function childNodes(node) {
  if (node?.type === "ObjectExpression") {
    return (node.properties ?? []).map((property) => property.value);
  }
  return (childFields[node?.type] ?? []).flatMap((field) =>
    Array.isArray(node[field]) ? node[field] : [node[field]],
  );
}

export function dynamicComposition(node) {
  if (!node) return false;
  if (node.type === "TemplateLiteral") return (node.expressions?.length ?? 0) > 0;
  if (node.type === "BinaryExpression" && node.operator === "+") return true;
  return childNodes(node).some((child) => dynamicComposition(child));
}

function classNameExpression(node) {
  if (node.name?.type !== "JSXIdentifier" || node.name.name !== "className") return null;
  if (node.value?.type !== "JSXExpressionContainer") return null;
  const expression = node.value.expression;
  if (!expression || expression.type === "JSXEmptyExpression") return null;
  return dynamicComposition(expression) ? expression : null;
}

const noClassInterpolation = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow interpolated class names in JSX className attributes.",
    },
    messages: {
      className:
        "This className is built with interpolation. Compose complete class strings with cn() instead.",
    },
  },
  createOnce(context) {
    return {
      JSXAttribute(node) {
        const expression = classNameExpression(node);
        if (!expression) return;
        context.report({
          node: expression,
          messageId: "className",
          data: { snippet: snippet(context.sourceCode?.getText(expression)) },
        });
      },
    };
  },
};

export default {
  meta: { name: "classes" },
  rules: {
    "no-class-interpolation": noClassInterpolation,
  },
};
