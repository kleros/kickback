/**
 * The pages' Content-Security-Policy. Scripts come only from this site's own files, or inline with this request's
 * nonce (Next and the theme script carry it): an inline script or event handler injected into a page never runs,
 * whether through the HTML or a script element added later. Styles stay inline (React and the wallet modal set them).
 */
export function buildCsp(nonce: string, dev = process.env.NODE_ENV === "development"): string {
  const rpcUrls = [
    "https://rpc.mevblocker.io",
    "https://ethereum-sepolia-rpc.publicnode.com",
    process.env.NEXT_PUBLIC_MAINNET_RPC,
    process.env.NEXT_PUBLIC_SEPOLIA_RPC,
    process.env.NEXT_PUBLIC_LOCAL_RPC_URL || "http://127.0.0.1:8545",
  ];
  const rpcOrigins = rpcUrls
    .filter((value): value is string => !!value)
    .flatMap((value) => {
      try {
        return [new URL(value).origin];
      } catch {
        return [];
      }
    });
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "frame-src https://www.google.com https://secure.walletconnect.org",
    "img-src 'self' data: blob: https://cdn.kleros.link",
    "font-src 'self' data: https://fonts.reown.com",
    "style-src 'self' 'unsafe-inline'",
    `script-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-eval'" : ""}`,
    `connect-src 'self' ${[...new Set(rpcOrigins)].join(" ")} https://cdn.kleros.link https://kleros-api.netlify.app https://*.walletconnect.com https://*.walletconnect.org wss://*.walletconnect.com wss://*.walletconnect.org https://*.reown.com wss://*.reown.com https://api.web3modal.org`,
  ].join("; ");
}
