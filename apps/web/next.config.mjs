import { stellarAdapter } from "./stellar-adapter.mjs";

export default {
  transpilePackages: ["@fuse/core"],
  webpack(config) {
    config.resolve.alias["@metamask/connect-stellar$"] = stellarAdapter;
    return config;
  },
  devIndicators: false,
  poweredByHeader: false,
  async redirects() {
    // Preserve existing payment links, including their destination and amount.
    return ["to", "asset", "amount"].map((key) => ({
      source: "/",
      has: [{ type: "query", key }],
      destination: "/app",
      permanent: false,
    }));
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Content-Security-Policy",
            value:
              "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
          },
        ],
      },
    ];
  },
};
