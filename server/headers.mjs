// The one place response headers are defined. `vite preview`, vercel.json and the
// nginx config are all built from this file.

const csp = (rules) =>
  Object.entries(rules)
    .map(([k, v]) => (v ? `${k} ${v}` : k))
    .join('; ');

// The page people see. It never parses file contents, and it has no reason to
// build HTML from strings, so Trusted Types is on with no policies allowed.
export const shellCsp = csp({
  'default-src': "'none'",
  'script-src': "'self'",
  'style-src': "'self'",
  'font-src': "'self'",
  'img-src': "'self' data:",
  'connect-src': "'self'",
  'frame-src': "'self'",
  'manifest-src': "'self'",
  'base-uri': "'none'",
  'form-action': "'none'",
  'frame-ancestors': "'none'",
  'require-trusted-types-for': "'script'",
  'trusted-types': "'none'",
});

// The sealed frame that parses files. `sandbox` without allow-same-origin gives
// it an origin of its own. connect-src lists local schemes only, so there is no
// network destination it can reach.
export const frameCsp = csp({
  sandbox: 'allow-scripts',
  'default-src': "'none'",
  'script-src': "'self' 'wasm-unsafe-eval'",
  'style-src': "'self' 'unsafe-inline'",
  'font-src': "'self' blob: data:",
  'img-src': 'blob: data:',
  'media-src': 'blob: data:',
  'connect-src': 'blob: data:',
  'worker-src': 'blob:',
  'frame-src': "'none'",
  'base-uri': "'none'",
  'form-action': "'none'",
  'frame-ancestors': "'self'",
});

const off = [
  'accelerometer', 'autoplay', 'camera', 'display-capture', 'geolocation',
  'gyroscope', 'hid', 'magnetometer', 'microphone', 'midi', 'payment',
  'publickey-credentials-get', 'screen-wake-lock', 'serial', 'usb',
  'xr-spatial-tracking',
];

export const common = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': off.map((f) => `${f}=()`).join(', '),
  'Strict-Transport-Security': 'max-age=31536000',
  'X-DNS-Prefetch-Control': 'off',
};

export const shell = {
  ...common,
  'Content-Security-Policy': shellCsp,
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-cache',
};

export const frame = {
  ...common,
  'Content-Security-Policy': frameCsp,
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-cache',
};

// The frame's origin is opaque, so its module scripts are cross-origin requests.
export const assets = {
  ...common,
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'public, max-age=31536000, immutable',
};

// Closes what CSP leaves open: preconnect, DNS lookups, peer connections and
// links to this site with data in the address. The frame may fetch its own
// scripts and nothing else. Chrome enforces it; other browsers ignore it so far.
export const allowlist = (...hosts) => `(${hosts.flatMap((h) => [`"https://${h}/assets/*"`, `"http://${h}/assets/*"`]).join(' ')})`;

/**
 * Only the home page gets the page's own rules. Everything else gets the sealed
 * ones, so an odd spelling of frame.html that a server still understands
 * ("/frame%2Ehtml") comes with its walls.
 */
export function headersFor(path, host) {
  if (path.startsWith('/assets/')) return assets;
  if (path === '/' || path === '/index.html') return shell;
  return { ...frame, 'Connection-Allowlist': allowlist(host) };
}
