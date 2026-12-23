// Cloudflare Worker: hands the garage app the family's owner's manuals on first open.
// The PDFs are the automakers' free official manuals, kept in this account's private KV storage
// (Ford's server doesn't let web apps download them directly). A file is handed out only with the
// secret code that travels in the setup link, so this is private storage for one family, not a public mirror.
//
//   GET /m/<file>.pdf?t=<code>
// Bindings: MANUALS (KV namespace with the PDFs, keyed by file name), CODE (secret).

const APP_ORIGINS = ['https://bakerd23.github.io'];
const allowed = o => APP_ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o || '');

/** Compares two strings in time that doesn't depend on where they differ. */
function same(a, b) {
  a = String(a || ''); b = String(b || '');
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0 && a.length > 0;
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    const cors = allowed(origin) ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {};
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } });
    if (req.method !== 'GET') return new Response('Only GET', { status: 405, headers: cors });
    const url = new URL(req.url);
    if (url.pathname === '/') return new Response('Garage manuals. Nothing to see here.', { headers: cors });
    const m = url.pathname.match(/^\/m\/([A-Za-z0-9._-]+\.pdf)$/);
    if (!m) return new Response('Not found', { status: 404, headers: cors });
    if (!env.CODE || !same(url.searchParams.get('t'), env.CODE)) return new Response('Not allowed', { status: 403, headers: cors });
    const { value, metadata } = await env.MANUALS.getWithMetadata(m[1], { type: 'stream' });
    if (!value) return new Response('Not found', { status: 404, headers: cors });
    const h = new Headers(cors);
    h.set('Content-Type', 'application/pdf');
    if (metadata?.size) h.set('Content-Length', String(metadata.size));
    h.set('Cache-Control', 'private, max-age=86400');
    return new Response(value, { status: 200, headers: h });
  },
};
