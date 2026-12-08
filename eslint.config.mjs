import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

const config = [
  { ignores: [".next/", ".test-build/", "node_modules/", "next-env.d.ts", "demo/", "docs/"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // jsx-ast-utils crashes on BigInt literals (aria-valuenow={percent});
      // the rule cannot parse integer money math, so it is off.
      "jsx-a11y/role-supports-aria-props": "off",
    },
  },
];

export default config;
