// Shop manuals that come as a zip of linked web pages. The zip stays one file in this browser: its text is indexed
// once, and pages and pictures are read out of it when they are opened. Nothing in it is ever run, and it is never
// synced, backed up or sent anywhere whole. Only the excerpts a question needs go to the AI.
const u16 = (d, o) => d.getUint16(o, true), u32 = (d, o) => d.getUint32(o, true);
const view = async (blob, a, b) => new DataView(await blob.slice(a, b).arrayBuffer());

async function inflate(bytes, method) {
  if (method === 0) return bytes;
  if (method !== 8) throw Error('This zip uses a compression method the app cannot read.');
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}

/** The zip's table of contents: Map of path (without a shared top folder) to where its bytes are. */
export async function openZip(blob) {
  const tail0 = Math.max(0, blob.size - 65557), tail = await view(blob, tail0, blob.size); let e = tail.byteLength - 22;
  while (e >= 0 && u32(tail, e) !== 0x06054b50) e--;
  if (e < 0) throw Error('That file is not a complete zip. Try downloading it again.');
  const count = u16(tail, e + 10), size = u32(tail, e + 12), at = u32(tail, e + 16);
  if (count === 0xffff || at === 0xffffffff) throw Error('This zip is too large for the app to read.');
  const d = await view(blob, at, at + size), dec = new TextDecoder(), list = []; let o = 0;
  for (let i = 0; i < count; i++) {
    if (o + 46 > d.byteLength || u32(d, o) !== 0x02014b50) throw Error('The zip is damaged. Try downloading it again.');
    const nl = u16(d, o + 28), name = dec.decode(new Uint8Array(d.buffer, o + 46, nl));
    if (u16(d, o + 8) & 1) throw Error('The zip has a password, so the app cannot read it.');
    if (!name.endsWith('/')) list.push({ name, method: u16(d, o + 10), csize: u32(d, o + 20), size: u32(d, o + 24), at: u32(d, o + 42) });
    o += 46 + nl + u16(d, o + 30) + u16(d, o + 32);
  }
  const top = list[0]?.name.split('/')[0] + '/', strip = list.every(f => f.name.startsWith(top)) ? top.length : 0;
  return new Map(list.map(f => [f.name.slice(strip), f]));
}
const MAX_ENTRY = 40e6;
export async function readEntry(blob, f) {
  if (f.size > MAX_ENTRY) throw Error('A file in the zip is too large.');
  const h = await view(blob, f.at, f.at + 30), s = f.at + 30 + u16(h, 26) + u16(h, 28);
  return inflate(new Uint8Array(await blob.slice(s, s + f.csize).arrayBuffer()), f.method);
}

/* ---------- page text ---------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', middot: '·', plusmn: '±', reg: '®', ndash: '-', mdash: '-' };
const decode = s => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, x, n) => { try { return d ? String.fromCodePoint(+d) : x ? String.fromCodePoint(parseInt(x, 16)) : ENT[n.toLowerCase()] ?? m; } catch { return ' '; } });
const flat = s => decode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
/** Title, section path and readable text of one page. Table rows stay on one line, links keep the page they lead to. */
export function pageText(html) {
  const path = [...(/<div[^>]*class="[^"]*header"[\s\S]*?<div class="main">/i.exec(html)?.[0] || '').matchAll(/<a class="breadcrumb-part"[^>]*>([\s\S]*?)<\/a>/gi)].map(m => flat(m[1]));
  let b = html.split(/<div class="main">/i)[1] ?? /<body[^>]*>([\s\S]*)/i.exec(html)?.[1] ?? html;
  b = b.split(/<div class="[^"]*footer"/i)[0];
  const title = flat(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(b)?.[1] || /<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] || 'Page');
  b = b.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<h1[^>]*>[\s\S]*?<\/h1>/i, '')
    .replace(/<a [^>]*href="(?:\.\.\/pages\/)?(\d+)\.html[^"]*"[^>]*>([\s\S]*?)<\/a>/gi, (m, n, t) => `${t} [page ${n}]`)
    .replace(/<tr[\s\S]*?<\/tr>/gi, r => '\n' + [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => flat(c[1])).join(' | ') + '\n')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|ul|ol)>|<(li|p|div)[^>]*>/gi, '\n');
  const text = decode(b.replace(/<[^>]+>/g, '')).split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(l => l && !/^Courtesy of /.test(l)).join('\n');
  return { title, path, text };
}

/** Reads every page's text. Returns [[page number, "Title\nSection path\ntext"], ...] in page order. */
export async function readZipPages(blob, progress = () => { }) {
  const zip = await openZip(blob), want = [...zip].map(([k, f]) => [/^pages\/(\d+)\.html$/.exec(k)?.[1], f]).filter(([n]) => n).sort((a, b) => a[1].at - b[1].at);
  if (!want.length) throw Error('No manual pages were found in that zip. It should be the zip of web pages, just as it was downloaded.');
  const out = [], dec = new TextDecoder(), WIN = 16e6; let i = 0;
  while (i < want.length) {
    // One big read covers many small pages: far faster than thousands of tiny reads.
    const a = want[i][1].at; let j = i; while (j < want.length && want[j][1].at + want[j][1].csize + 70000 - a < WIN) j++;
    j = Math.max(j, i + 1); const last = want[j - 1][1], buf = await blob.slice(a, last.at + last.csize + 70000).arrayBuffer(), d = new DataView(buf);
    for (let s = i; s < j; s += 200) {
      const got = await Promise.all(want.slice(s, Math.min(j, s + 200)).map(async ([n, f]) => {
        if (f.size > MAX_ENTRY) return null;
        const h = f.at - a, st = h + 30 + u16(d, h + 26) + u16(d, h + 28);
        return [+n, pageText(dec.decode(await inflate(new Uint8Array(buf, st, f.csize), f.method)))];
      }));
      // A "(Single Page)" section repeats the whole manual, so it is left out.
      for (const g of got) if (g && g[1].text && !g[1].path.some(p => /\(single page\)/i.test(p)) && !/\(single page\)/i.test(g[1].title)) out.push([g[0], `${g[1].title}\n${g[1].path.slice(3).join(' > ')}\n${g[1].text}`]);
      progress(Math.min(j, s + 200) / want.length, `Reading page ${Math.min(j, s + 200).toLocaleString()} of ${want.length.toLocaleString()}…`);
    }
    i = j;
  }
  if (!out.length) throw Error('The pages in that zip have no readable text.');
  // The same page is often filed under several sections: keep the first.
  const seen = new Set();
  return out.sort((a, b) => a[0] - b[0]).filter(([, t]) => { const i = t.indexOf('\n'), k = t.slice(0, i) + t.slice(t.indexOf('\n', i + 1)); return !seen.has(k) && seen.add(k); });
}

/* ---------- search ---------- */
const STOP = new Set('the and for with that this from your you are was what how does can not have has into when then than will its out about which where should there their jeep wrangler ford need use using'.split(' '));
const SYN = { spec: ['specification'], specs: ['specification'], torque: ['torque'], valve: ['valve'], crank: ['crankshaft'], cam: ['camshaft'], cams: ['camshaft'], harmonic: ['vibration'], balancer: ['damper'], pulley: ['pulley', 'damper'], remove: ['removal'], removing: ['removal'], replace: ['removal'], install: ['installation'], installing: ['installation'], driver: ['left'], passenger: ['right'], lifters: ['lifter'], rockers: ['rocker'], plenum: ['intake', 'manifold'], rotors: ['rotor'] };
export function terms(q) {
  const w = (String(q).toLowerCase().replace(/valve covers?/g, 'cylinder head cover').match(/[a-z0-9][a-z0-9.-]*[a-z0-9]/g) || []).filter(x => x.length > 2 && !STOP.has(x));
  return [...new Set(w.flatMap(x => SYN[x] || [x.length > 4 && /[^s]s$/.test(x) ? x.slice(0, -1) : x]))];
}
const lowCache = new WeakMap();
/** Ranks pages for a query: rare words count more, the title and section path count most, long pages are not favoured. */
export function rankPages(pages, query, limit = 5) {
  const ws = terms(query); if (!ws.length) return [];
  let low = lowCache.get(pages); if (!low) { low = pages.map(([, t]) => { const l = t.toLowerCase(), a = l.indexOf('\n'); return [l, a, l.indexOf('\n', a + 1)]; }); lowCache.set(pages, low); }
  const df = ws.map(() => 0), hits = [];
  low.forEach(([l, a, b], i) => {
    let any = 0; const f = ws.map((w, k) => { let ix = l.indexOf(w); if (ix < 0) return null; any = 1; df[k]++; let c = 0; while (ix >= 0 && c < 12) { c++; ix = l.indexOf(w, ix + w.length); } const p = l.indexOf(w); return { c, title: p < a, path: l.slice(a, b).includes(w) }; });
    if (any) hits.push({ i, f, len: l.length });
  });
  const idf = df.map(d => Math.log(1 + pages.length / (1 + d)));
  for (const h of hits) {
    let s = 0, n = 0; h.f.forEach((x, k) => { if (!x) return; n++; s += idf[k] * (x.c / (x.c + 1 + h.len / 2500) + (x.title ? 1.3 : 0) + (x.path ? .7 : 0)); });
    h.score = s * (n / ws.length) ** 1.5;
  }
  // One line holding most of the words (a row of a torque table, one step) is worth more than words scattered over a page.
  hits.sort((a, b) => b.score - a.score); const top = hits.slice(0, 80), all = idf.reduce((a, x) => a + x, 0);
  for (const h of top) {
    let best = 0; for (const l of low[h.i][0].slice(low[h.i][2] + 1).split('\n')) { let s = 0, n = 0; ws.forEach((w, k) => { if (l.includes(w)) { s += idf[k]; n++; } }); if (n > 1 && l.length < 400) best = Math.max(best, s * (l.includes(' | ') && /\d/.test(l) ? 1.25 : 1)); }
    h.score *= 1 + 1.5 * (best / all) ** 2;
  }
  return top.sort((a, b) => b.score - a.score).slice(0, limit).map(h => ({ page: pages[h.i][0], text: pages[h.i][1], score: h.score }));
}
/** The part of a page worth sending: all of a short one; for a long one its start plus the lines that match. */
export function excerpt(text, query, max = 3500) {
  if (text.length <= max) return text;
  const ws = terms(query), lines = text.split('\n'), keep = new Set([0, 1, 2, 3, 4]); let n = lines.slice(0, 5).join('\n').length;
  const sc = lines.map((l, i) => { const x = l.toLowerCase(); return [ws.reduce((a, w) => a + x.includes(w), 0), i]; }).filter(([s]) => s).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  // A table row means nothing without its table's heading row (the units), so that comes along, and first.
  const top = i => { if (!lines[i].includes(' | ')) return i; while (i > 0 && lines[i - 1].includes(' | ')) i--; return i; };
  for (const [, i] of sc) for (const k of [top(i), i, i - 1, i + 1]) if (k >= 0 && k < lines.length && !keep.has(k) && n + lines[k].length < max) { keep.add(k); n += lines[k].length + 1; }
  const ks = [...keep].sort((a, b) => a - b).filter(k => k < lines.length);
  return ks.map((k, i) => (i && ks[i - 1] !== k - 1 ? '…\n' : '') + lines[k]).join('\n') + '\n(Part of a long page. Use read_manual_page for all of it.)';
}

/* ---------- showing a page ---------- */
const MIME = { jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', svg: 'image/svg+xml' };
const TAGS = new Set('DIV SPAN P A B I U EM STRONG SUP SUB BR HR H1 H2 H3 H4 H5 H6 UL OL LI TABLE THEAD TBODY TFOOT TR TD TH CAPTION COLGROUP COL IMG DL DT DD PRE CODE'.split(' '));
const ATTR = new Set(['class', 'colspan', 'rowspan', 'align', 'valign', 'alt', 'start']);
/** One page as a safe, self-contained document: known tags only, pictures embedded, links carrying just a page number. */
export async function pageDoc(blob, zip, n) {
  const f = zip.get(`pages/${n}.html`); if (!f) throw Error('there is no page ' + n + ' in this manual');
  const src = new DOMParser().parseFromString(new TextDecoder().decode(await readEntry(blob, f)), 'text/html'), root = src.querySelector('.main') || src.body, urls = [];
  for (const el of [...root.querySelectorAll('*')]) {
    if (!TAGS.has(el.tagName)) { el.remove(); continue; }
    const href = el.getAttribute('href') || '', img = el.tagName === 'IMG' ? el.getAttribute('src') || '' : '';
    for (const a of [...el.attributes]) if (!ATTR.has(a.name)) el.removeAttribute(a.name);
    const pg = /(?:^|\/)(\d+)\.html/.exec(href); if (pg) { el.setAttribute('href', '#'); el.dataset.pg = pg[1]; }
    if (el.tagName === 'IMG') {
      const k = decodeURIComponent(img.replace(/^(\.\.\/|\.\/)+/, '')), z = zip.get(k), type = MIME[k.split('.').pop().toLowerCase()];
      if (!z || !type || /^icons\//.test(k)) { el.remove(); continue; }
      const u = URL.createObjectURL(new Blob([await readEntry(blob, z)], { type })); urls.push(u); el.setAttribute('src', u);
    }
  }
  const css = 'body{font:16px/1.5 system-ui,sans-serif;margin:14px;color:#151515;background:#fff}h1{font-size:20px}img{max-width:100%;height:auto;display:block;margin:6px 0}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #bbb;padding:4px 8px;text-align:left}.CAUTION,.WARNING{border-left:5px solid #c62828;background:#fdecea;padding:6px 10px;margin:8px 0}.NOTE{border-left:5px solid #888;background:#f3f3f3;padding:6px 10px;margin:8px 0}.imageCourtesyNote{font-size:12px;color:#666}li{margin:6px 0}a{color:#0b57d0}';
  return { html: `<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob:; style-src 'unsafe-inline'"><style>${css}</style><body>${root.innerHTML}`, urls };
}
