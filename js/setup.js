// The setup link: #setup=<base64url JSON {v, p: provider, k: key, f: signature, r: manuals code, s: sync code, g: 1 on the
// giver's own link, h: his sync code, for the giver's health page}>. Read before the database opens, because the sync code
// decides which garage this browser has.
//
// iPhones give an app on the Home Screen storage of its own, separate from Safari's, so the setup has to travel with the
// icon. Three ways, in case one doesn't work on his iPhone: the page address carries it (the icon saves the address), the
// cache storage holds a copy, and failing both the app asks for the link to be pasted once.
import * as ai from './ai.js';

const get = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { } };
const b64u = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
const RAW = 'garage-setup', BOX = 'garage-setup';

export const isIos = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const installed = () => !!navigator.standalone || matchMedia('(display-mode: standalone)').matches;

export function setupLink({ key, provider, from, code, sync }) {
  const d = { v: 1 }; if (key) { d.p = provider; d.k = key; } if (from) d.f = from; if (code) d.r = code; if (sync) d.s = sync;
  return location.origin + location.pathname.replace(/index\.html$/, '') + '#setup=' + b64u(JSON.stringify(d));
}
/** The contents of a setup link (or null). */
export function readLink(text) {
  const m = /[#&]setup=([A-Za-z0-9_-]+)/.exec(String(text || '')); if (!m) return null;
  try { const d = JSON.parse(unb64u(m[1])); return d && typeof d === 'object' ? { ...d, raw: m[1] } : null; } catch { return null; }
}

/** The page name in the address, without a setup that is being carried along. */
export const page = () => { const h = location.hash.slice(1).replace(/&setup=.*$/, ''); try { return decodeURIComponent(h) || 'garage'; } catch { return 'garage'; } };
/**
 * In Safari on an iPhone, keep the setup in the address so "Add to Home Screen" takes it along. Only while the install steps
 * are showing: the address holds his AI key and sync code, and he might share the page with someone.
 */
export function carry() {
  const raw = get(RAW), done = get('garage-install-tip') === 'done', there = /setup=/.test(location.hash);
  if (done && there) history.replaceState(null, '', location.pathname + location.search + '#' + page());
  if (!raw || done || there || !isIos() || installed()) return;
  history.replaceState(null, '', location.pathname + location.search + '#' + page() + '&setup=' + raw + (get('garage-toured') ? '&toured=1' : ''));
}

/**
 * Applies a setup link once, before the database opens. Returns {from, message}: the signature for the gift note, and
 * something to tell him. A link he taps always counts; one that came along with the Home Screen icon only on a first start,
 * so an old icon can't undo a newer link.
 */
export async function applySetup() {
  const carried = /&setup=/.test(location.hash); let d = readLink(location.hash), tapped = /^#setup=/.test(location.hash);
  if (carried && (get(RAW) || get('garage-giver'))) d = null;
  if (carried && d && /&toured=1/.test(location.hash)) set('garage-toured', '1');
  if (tapped || carried) history.replaceState(null, '', location.pathname + location.search + '#' + (tapped ? 'garage' : page()));
  if (tapped && !d) return { message: 'That setup link looks damaged. Ask for a new one.' };
  if (!d && !get(RAW) && !get('garage-giver') && isIos() && installed()) {
    try { const r = await (await caches.open(BOX)).match('setup'); if (r) d = readLink('#setup=' + await r.text()); } catch { }
  }
  if (!d) return {};
  // The giver trying Dad's link in their own browser would turn it into one of his devices and hide their settings.
  if (d.s && !d.g && get('garage-giver') && !get('garage-sync')) return { message: 'This is Dad\'s link, and this browser is set up as yours, so nothing changed here. To try it, open it in a private window.' };
  if (d.k && ai.PROVIDERS[d.p]) { ai.setProvider(d.p); ai.setKey(d.k, d.p); }
  if (d.r) set('garage-relay-code', String(d.r));
  if (d.h) set('garage-dad-sync', String(d.h));
  if (d.g) { set('garage-locked', ''); set('garage-giver', '1'); set('garage-sync', ''); set(RAW, ''); }
  else {
    set('garage-locked', '1'); if (d.s) set('garage-sync', String(d.s)); set(RAW, d.raw);
    if (isIos()) { try { await (await caches.open(BOX)).put('setup', new Response(d.raw)); } catch { } }
  }
  return { from: d.f ? String(d.f).slice(0, 80) : '' };
}

/** A new Home Screen app on an iPhone that the setup didn't reach. */
export const needsPaste = () => isIos() && installed() && !get(RAW) && !get('garage-giver') && !ai.hasKey();
/** Uses a pasted setup link: starts the app again on it. */
export function pasteLink(text) {
  const d = readLink(text); if (!d) return false;
  location.hash = 'setup=' + d.raw; location.reload(); return true;
}
