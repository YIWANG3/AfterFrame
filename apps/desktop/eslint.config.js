const { dirname, resolve } = require("node:path");
const js = require("@eslint/js");
const globals = require("globals");
const reactHooks = require("eslint-plugin-react-hooks");

// Components take their layer from the ladder in src/ui/zIndex.js
// (style={{ zIndex: Z.x }}), never from a Tailwind `z-[…]` literal: 28 of
// those, with 17 different numbers, once sat beside a ladder only ui/Modal
// read. Flags the literal in a string or a template.
const noZIndexLiteral = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const message = "Use the Z ladder (src/ui/zIndex.js) as style={{ zIndex: Z.x }} instead of a z-[…] class.";
    return {
      Literal(node) {
        if (typeof node.value === "string" && node.value.includes("z-[")) context.report({ node, message });
      },
      TemplateElement(node) {
        if (node.value.raw.includes("z-[")) context.report({ node, message });
      },
    };
  },
};

// Feature modules (features/<id>/, see features/README.md) hold renderer code
// under renderer/ and main-process code under electron/; each tree gets the
// same rules as src/ and electron/ respectively, and their manifests the
// shared-ESM rules.
const RENDERER_FILES = ["src/**/*.{js,jsx}", "features/index.js", "features/**/renderer/**/*.{js,jsx}"];

// The editor's edit is a document of nodes. Its words from before that are in two places, each
// with readers of its own: the tests' (doc/testing/ and render/testing/, state/testing/ with
// them), and the one a stored frame template is written in, which doc/userTemplate.js alone
// makes. src/testing/ is no such folder: it is the built app's own, for the specs.
const TESTS = ["**/*.test.{js,jsx}", "src/components/editor/**/testing/**"];
const OF_TESTS = {
  leadsTo: /\/src\/components\/editor\/(?:.+\/)?testing\//,
  message: "Only tests import what is in the editor's testing/ folders.",
};
const TEMPLATE_WORDS = {
  leadsTo: /\/src\/components\/editor\/doc\/templateLayers(?:\.js)?$/,
  message: "Only doc/userTemplate.js reads doc/templateLayers.js: the words a stored template is in.",
};

// Flags an import of what is another's to read, given as [{ leadsTo, message }]: by the file its
// path leads to, however that is said, and in an `import()` too, which no-restricted-imports
// passes by.
const noImportOf = {
  meta: { type: "problem", schema: [{ type: "array" }] },
  create(context) {
    const check = ({ source }) => {
      const path = source?.type === "TemplateLiteral" ? source.quasis.map(({ value }) => value.cooked).join("*") : source?.value;
      if (typeof path !== "string" || !path.startsWith(".")) return;
      const file = resolve(dirname(context.filename), path.replace(/\?.*$/, "")).replaceAll("\\", "/");
      for (const { leadsTo, message } of context.options[0]) {
        if (leadsTo.test(file)) context.report({ node: source, message });
      }
    };
    return { ImportDeclaration: check, ExportNamedDeclaration: check, ExportAllDeclaration: check, ImportExpression: check };
  },
};

const sharedRules = {
  ...js.configs.recommended.rules,
  "no-unused-vars": ["error", {
    argsIgnorePattern: "^_",
    caughtErrorsIgnorePattern: "^_",
    varsIgnorePattern: "^_",
    // `const { drop, ...rest } = obj` is how you omit a key; the named binding
    // is the point, not an oversight.
    ignoreRestSiblings: true,
  }],
  "no-useless-assignment": "error",
  "no-empty": ["error", { allowEmptyCatch: true }],
};

module.exports = [
  {
    ignores: [
      "dist/**",
      "release/**",
      "node_modules/**",
      "playwright-report/**",
      "test-results/**",
      "e2e/.artifacts/**",
      "native/bin/**",
    ],
  },
  {
    files: RENDERER_FILES,
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      ...sharedRules,
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    // The preload bridge is reachable ONLY through src/api. Everything else
    // calls api.* so the facade stays the single inventory (api/apiSurface.test.js
    // pins it to preload and the web bridge); a component reaching for
    // window.mediaWorkspace directly is how four preload methods went missing
    // from the facade unnoticed.
    files: RENDERER_FILES,
    ignores: ["src/api/**", "src/web-main.jsx"],
    rules: {
      "no-restricted-syntax": ["error", {
        selector: 'MemberExpression[object.name="window"][property.name="mediaWorkspace"]',
        message: "Use api.* (src/api) instead of window.mediaWorkspace — see api/client.js.",
      }],
    },
  },
  {
    files: RENDERER_FILES,
    plugins: { afterframe: { rules: { "no-z-index-literal": noZIndexLiteral, "no-import-of": noImportOf } } },
    rules: { "afterframe/no-z-index-literal": "error" },
  },
  {
    // The back door (editorTestApi.js) puts a spec's nodes by a test's module.
    files: RENDERER_FILES,
    ignores: [...TESTS, "src/components/editor/editorTestApi.js"],
    rules: { "afterframe/no-import-of": ["error", [OF_TESTS, TEMPLATE_WORDS]] },
  },
  {
    files: ["src/components/editor/doc/userTemplate.js"],
    rules: { "afterframe/no-import-of": ["error", [OF_TESTS]] },
  },
  {
    // Node ESM dev scripts.
    files: ["scripts/**/*.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.node },
    rules: sharedRules,
  },
  {
    // Cross-process pure modules: ESM for Vite, require(esm)'d by main.
    files: ["shared/**/*.mjs", "features/**/*.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    rules: sharedRules,
  },
  {
    files: [
      "electron/**/*.js",
      "features/**/electron/**/*.js",
      "*.config.js",
      "*.cjs",
      "scripts/**/*.cjs",
    ],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: globals.node,
    },
    rules: sharedRules,
  },
];
