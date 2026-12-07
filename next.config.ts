import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  typescript: { tsconfigPath: "tsconfig.app.json" },
  outputFileTracingIncludes: { "/demo": ["./demo/demo-snapshot.json"] },
};

export default config;
