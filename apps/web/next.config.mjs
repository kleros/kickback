import process from "node:process";

/**
 * The paths src/middleware.ts skips (keep in step with its matcher). None is a page, so they get a fixed policy that
 * allows nothing. Every other path gets the middleware's per-request policy, so a response never carries both.
 */
export const STATIC_CSP_SOURCES = [
  "/api/:path*",
  "/_next/static/:path*",
  "/_next/image",
  "/favicon.ico",
  "/icon.png",
  "/event/:contract/opengraph-image",
];
export const STATIC_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // a separate build folder per dev server, so several local test servers can run side by side
  distDir: process.env.NEXT_DIST_DIR || ".next",
  async headers() {
    // the pages' Content-Security-Policy is set per request in src/middleware.ts (each page has its own script nonce)
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      ...STATIC_CSP_SOURCES.map((source) => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: STATIC_CSP }],
      })),
    ];
  },
  images: {
    remotePatterns: [],
  },
  webpack: (config) => {
    // Grab the existing rule that handles SVG imports
    const fileLoaderRule = config.module.rules.find((rule) => rule.test?.test?.(".svg"));

    config.module.rules.push(
      // Reapply the existing rule, but only for svg imports ending in ?url
      {
        ...fileLoaderRule,
        test: /\.svg$/i,
        resourceQuery: /url/, // *.svg?url
      },
      // Convert all other *.svg imports to React components
      {
        test: /\.svg$/i,
        issuer: fileLoaderRule.issuer,
        resourceQuery: { not: [...fileLoaderRule.resourceQuery.not, /url/] }, // exclude if *.svg?url
        use: [
          {
            loader: "@svgr/webpack",
            options: {
              // svgr's own defaults, keeping the viewBox (an undersized icon clips
              // without it); prefixIds keeps inlined icons' clipPath ids from colliding.
              svgoConfig: {
                plugins: [{ name: "preset-default", params: { overrides: { removeViewBox: false } } }, "prefixIds"],
              },
            },
          },
        ],
      },
    );

    // Modify the file loader rule to ignore *.svg, since we have it handled now.
    fileLoaderRule.exclude = /\.svg$/i;

    // Wallet SDKs we deliberately don't ship.
    const unusedWalletSdks = [
      "@base-org/account",
      "@coinbase/wallet-sdk",
      "@metamask/connect-evm",
      "@walletconnect/ethereum-provider",
      "accounts",
      "porto",
      "porto/internal",
    ];

    config.resolve.alias = {
      ...config.resolve.alias,
      ...Object.fromEntries(unusedWalletSdks.map((pkg) => [pkg, false])),
    };

    return config;
  },
};

export default nextConfig;
