// Small shared helpers. Pure functions are safe to import in Node tests.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const pad = n => String(n).padStart(2, '0');
export const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
export const parseDay = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
export const fmtDay = s => { const d = parseDay(s); return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };
export const num = v => { const n = parseFloat(String(v ?? '').replace(/[,$\s]/g, '')); return isFinite(n) ? n : null; };
export const mi = n => n == null ? '—' : Math.round(n).toLocaleString() + ' mi';
export const money = n => '$' + Math.round(n || 0).toLocaleString();
export const money2 = n => '$' + (n || 0).toFixed(2);
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const ymm = v => [v.year, v.make, v.model, v.trim].filter(Boolean).join(' ');
export const okColor = c => /^#[0-9a-f]{3,8}$/i.test(c || '') ? c : '#8a8f94';
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const fmtT = s => { if (s < 60) return s.toFixed(1) + 's'; const r = Math.round(s); return Math.floor(r / 60) + 'm ' + String(r % 60).padStart(2, '0') + 's'; };
export const fmtV = v => !isFinite(v) ? '—' : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
export const r3 = v => isFinite(v) ? +(+v).toPrecision(4) : null;
export function lb(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; a[m] < x ? lo = m + 1 : hi = m; } return lo; }

/** Reminder status: fraction of interval used (>=1 overdue), due mileage and date. */
export function remStatus(r, v, now = Date.now()) {
  const cm = v?.mileage; let fM = null, fT = null, dueMi = null, dueDate = null;
  if (r.everyMiles && r.lastMiles != null) { dueMi = r.lastMiles + +r.everyMiles; if (cm != null) fM = (cm - r.lastMiles) / r.everyMiles; }
  if (r.everyMonths && r.lastDate) { const d = parseDay(r.lastDate); if (d) { const due = new Date(d); due.setMonth(due.getMonth() + +r.everyMonths); dueDate = due; fT = (now - d) / (due - d); } }
  const f = Math.max(fM ?? -1, fT ?? -1);
  return { f: f < 0 ? null : f, dueMi, dueDate };
}
export const remLabel = f => f == null ? 'Set when last done' : f >= 1 ? 'Overdue' : f >= .85 ? 'Due soon' : 'OK';
export const remClass = f => f == null ? '' : f >= 1 ? 'bad' : f >= .85 ? 'warn' : 'ok';

/** Parse "name | pn | cost" lines. */
export function parseParts(t) { return String(t || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [name, pn, cost] = l.split('|').map(x => x.trim()); return { name: name || '', pn: pn || '', cost: num(cost) }; }); }
export const partsText = ps => (ps || []).map(p => [p.name, p.pn || '', p.cost ?? ''].join(' | ').replace(/( \| )+$/, '')).join('\n');
export const csvCell = x => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

export function blobToBase64(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
}
export function base64ToBlob(b64, type) { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type }); }

/** Downscale an image file to a JPEG blob (max side px). */
export async function shrinkImage(file, max = 1568, q = .85) {
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
    return await new Promise(r => c.toBlob(b => r(b || file), 'image/jpeg', q));
  } catch { return file; }
}

export function download(name, data, type = 'text/plain') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
