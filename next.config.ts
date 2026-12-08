import type { NextConfig } from "next";

const config: NextConfig = {
  async headers() {
    return [
      {
        source: "/recap/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  poweredByHeader: false,
  devIndicators: false,
  typescript: { tsconfigPath: "tsconfig.app.json" },
  outputFileTracingIncludes: { "/demo": ["./demo/demo-snapshot.json"] },
};

export default config;
