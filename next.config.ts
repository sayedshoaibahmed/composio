import type { NextConfig } from "next";
const config: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: { "/**": ["./data/guides/*.json", "./data/samples/*.json"] },
  headers: async () => [
    { source: "/(.*)", headers: [
      { key: "x-content-type-options", value: "nosniff" },
      { key: "referrer-policy", value: "strict-origin-when-cross-origin" },
      { key: "x-frame-options", value: "DENY" },
    ] },
  ],
};
export default config;
