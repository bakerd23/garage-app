// Shared UI helpers used by every view.
import { S } from './db.js';
import { esc, okColor, ymm, remStatus, pad } from './util.js';
import { hasKey, provider } from './ai.js';
import { plain } from './md.js';

export const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let toastT;
export function toast(m) { $('#toast').textContent = m; clearTimeout(toastT); toastT = setTimeout(() => $('#toast').textContent = '', 4500); }
export function status(m) { $('#status').textContent = m || ''; }
export const veh = id => S.vehicles.find(v => v.id === id);
export const vehicles = () => [...S.vehicles].sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || String(a.name).localeCompare(b.name));
export const garageName = () => S.settings.garageName || "Rob's Garage";
/** His phone, set up from a setup link: the AI and app settings are hidden; only the giver's browser shows them. */
export const locked = () => { try { return localStorage.getItem('garage-locked') === '1'; } catch { return false; } };
export const setterName = () => S.settings.giftFrom || 'whoever set up the app';
export const thinking = t => `<span class="thinking"><span class="spin"></span>${esc(t)}</span>`;
export const aiErrText = e => e?.message || 'Something went wrong reaching the AI. Try again.';
/** Returns true if AI can run; otherwise shows a friendly message. */
export function needKey(out) {
  if (hasKey()) return true;
  if (locked()) { const m = `The AI isn't switched on on this device yet. Ask ${setterName()} to send the setup link again.`; if (out) out.innerHTML = `<div class="nokey">${esc(m)}</div>`; else toast(m); return false; }
  const m = provider() === 'gemini' ? 'Add your free Gemini key in Settings to use this.' : 'Add your Anthropic API key in Settings to use this.';
  if (out) out.innerHTML = `<div class="nokey">${m} <a href="#settings">Open Settings</a></div>`; else toast(m);
  return false;
}

export function historyFor(vid) {
  return S.services.filter(s => s.vehicleId === vid).sort((a, b) => String(b.date).localeCompare(a.date)).map(s => ({ date: s.date, mileage: s.mileage ?? null, title: s.title, category: s.category, parts: (s.parts || []).map(p => p.name + (p.pn ? ' (' + p.pn + ')' : '')).join(', '), cost: s.cost ?? null, notes: (s.notes || '').slice(0, 400) }));
}
export function maintenanceFor(v) {
  return S.reminders.filter(r => r.vehicleId === v.id).map(r => { const s = remStatus(r, v); return { item: r.title, everyMiles: r.everyMiles, everyMonths: r.everyMonths, lastDate: r.lastDate, lastMiles: r.lastMiles, dueMiles: s.dueMi, dueDate: s.dueDate ? s.dueDate.getFullYear() + '-' + pad(s.dueDate.getMonth() + 1) + '-' + pad(s.dueDate.getDate()) : null, status: s.f == null ? 'unknown' : s.f >= 1 ? 'overdue' : s.f >= .85 ? 'due soon' : 'ok', source: r.source?.book ? r.source.book + ', p. ' + r.source.page : r.source || null, ...(r.note ? { note: r.note } : {}) }; });
}
export const ownedTools = () => S.tools.filter(t => t.kind !== 'want').map(t => t.name);
export const vehLine = v => `id ${v.id}: "${v.name}", ${ymm(v) || 'model unknown'}${v.year ? '' : ' (year unknown)'}; engine ${v.engine || 'unknown'}; ${v.mileage ? v.mileage + ' mi' : 'mileage unknown'}${v.vin ? '; VIN ' + v.vin : ''}`;
export function specsText(vid) {
  const sp = S.specs.find(s => s.id === vid); if (!sp) return '';
  const out = [];
  for (const [g, items] of Object.entries(sp.groups || {})) for (const it of items || []) out.push(`${g}: ${it.name} = ${it.value}${it.page ? ' (manual p.' + it.page + ')' : ''}`);
  return out.join('\n');
}

/* dialog */
let dlgOk = null;
export function openDlg(title, body, ok, okLabel = 'Save') { $('#dlgT').textContent = title; $('#dlgB').innerHTML = body; $('#dlgOk').textContent = okLabel; dlgOk = ok; $('#dlg').showModal(); }
export function initDlg() {
  $('#dlgX').onclick = () => $('#dlg').close();
  $('#dlgForm').addEventListener('submit', async e => { e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target)); try { if (await dlgOk?.(fd) !== false) $('#dlg').close(); } catch (err) { toast(err.message || 'Could not save'); } });
}
export const fld = (n, l, v = '', t = 'text', x = '') => `<label ${x}>${l}<input name="${n}" type="${t}" value="${esc(v)}"${t === 'text' && /Miles|Months|year|mileage/i.test(n) ? ' inputmode="numeric"' : ''}></label>`;

/* car drawings */
const BODY = {
  sedan: { b: 'M10 70 L18 56 Q30 51 62 49 L84 33 Q92 29 110 29 L150 29 Q163 29 173 37 L192 49 Q221 51 228 58 L230 70 Q229 74 224 74 L16 74 Q11 74 10 70 Z', w: ['M89 35 L109 35 L109 49 L71 49 Z', 'M115 35 L148 35 Q158 35 166 41 L175 49 L115 49 Z'], wh: [[58, 72, 14], [188, 72, 14]] },
  crossover: { b: 'M10 72 L13 54 Q19 45 46 43 L74 27 Q81 23 97 23 L178 23 Q191 23 201 33 L213 45 Q226 49 228 58 L230 72 Q229 75 224 75 L16 75 Q11 75 10 72 Z', w: ['M82 29 L118 29 L118 45 L60 45 Z', 'M124 29 L172 29 Q183 29 191 37 L199 45 L124 45 Z'], wh: [[58, 73, 15], [186, 73, 15]] },
  wagon: { b: 'M9 73 L11 50 Q13 40 30 38 L52 36 L63 23 Q66 20 74 20 L213 20 Q223 20 225 29 L229 50 L231 73 Q230 76 225 76 L14 76 Q9 76 9 73 Z', w: ['M69 26 L104 26 L104 42 L57 42 Z', 'M110 26 L152 26 L152 42 L110 42 Z', 'M158 26 L209 26 Q217 26 219 33 L220 42 L158 42 Z'], wh: [[56, 74, 15], [190, 74, 15]] },
  jeep: { b: 'M12 73 L12 48 Q12 45 16 45 L40 44 L52 25 L57 25 L56 44 L86 43 L86 20 Q86 18 90 18 L212 18 Q216 18 216 22 L216 73 Q215 76 211 76 L16 76 Q12 76 12 73 Z', w: ['M93 24 L140 24 L140 42 L93 42 Z', 'M146 24 L209 24 L209 42 L146 42 Z'], wh: [[58, 73, 17], [180, 73, 17]] },
};
export function bodyOf(v) { if (BODY[v.body]) return v.body; const m = (v.model || '').toLowerCase(); if (/flex|expedition|explorer|excursion/.test(m)) return 'wagon'; if (/wrangler|bronco|cherokee/.test(m)) return 'jeep'; if (/escape|edge|ecosport|crossover|cr-?v|rav/.test(m)) return 'crossover'; return 'sedan'; }
let svgN = 0;
export function carSVG(v) {
  const B = BODY[bodyOf(v)], c = okColor(v.color), id = 'k' + (++svgN);
  return `<svg viewBox="0 0 240 96" class="car" role="img" aria-label="${esc(v.name)}"><defs><clipPath id="${id}"><path d="${B.b}"/></clipPath><linearGradient id="g${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a9bccb"/><stop offset="1" stop-color="#24313b"/></linearGradient></defs>
  <ellipse cx="120" cy="89" rx="114" ry="5" fill="rgba(0,0,0,.2)"/><path d="${B.b}" fill="${c}"/>
  <g clip-path="url(#${id})"><rect x="0" y="57" width="240" height="40" fill="rgba(0,0,0,.24)"/><rect x="0" y="54" width="240" height="2" fill="rgba(255,255,255,.25)"/></g>
  <path d="${B.b}" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="1"/>${B.w.map(w => `<path d="${w}" fill="url(#g${id})"/>`).join('')}
  ${B.wh.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r + 2}" fill="rgba(0,0,0,.35)"/><circle cx="${x}" cy="${y}" r="${r}" fill="#1a1a1a"/><circle cx="${x}" cy="${y}" r="${r * .52}" fill="#c4c7ca"/><circle cx="${x}" cy="${y}" r="${r * .16}" fill="#4a4a4a"/>`).join('')}</svg>`;
}
/** Photo (async-filled) or drawing. Elements with data-blob get their src set by hydrateBlobs(). */
export const carPic = v => v.photoId ? `<img class="ph" data-blob="${esc(v.photoId)}" alt="${esc(v.name)}" style="aspect-ratio:240/96;object-fit:cover;width:100%">` : carSVG(v);

/* vehicle selects */
export function fillVSel() {
  const vs = vehicles(), sig = vs.map(v => v.id + v.name + v.year).join();
  $$('.vsel').forEach(s => {
    if (s.dataset.sig === sig || document.activeElement === s) return;
    const val = s.value; s.dataset.sig = sig;
    s.innerHTML = (s.dataset.all ? '<option value="">All vehicles</option>' : '<option value="">Choose…</option>') + vs.map(v => `<option value="${esc(v.id)}">${esc(v.name)} · ${esc([v.year, v.model].filter(Boolean).join(' '))}</option>`).join('');
    s.value = val;
  });
}

/* ---------- voice ---------- */
const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
export const canDictate = !!SR;
export const canSpeak = 'speechSynthesis' in globalThis;
export function newRecognizer({ continuous = false, interim = true } = {}) {
  if (!SR) return null; const r = new SR(); r.lang = navigator.language || 'en-US'; r.continuous = continuous; r.interimResults = interim; return r;
}
let speakVoice = null;
export function pickVoice(name) { if (!canSpeak) return; speakVoice = speechSynthesis.getVoices().find(v => v.name === name) || null; }
export function speak(text, { onend } = {}) {
  if (!canSpeak) { onend?.(); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(plain(text).slice(0, 3000)); if (speakVoice) u.voice = speakVoice; u.rate = 1;
  u.onend = () => onend?.(); u.onerror = () => onend?.();
  speechSynthesis.speak(u);
}
export const stopSpeaking = () => { if (canSpeak) speechSynthesis.cancel(); };

/** Stops listening for certain: stop() lets the last words arrive, but iPhones can ignore it and keep the microphone open, so abort() follows. */
export function endRecognizer(rec) { try { rec?.stop(); } catch { } if (rec) setTimeout(() => { try { rec.abort(); } catch { } }, 800); }

/** Wire every .mic button (data-for = textarea id) to dictation. */
export function initMics() {
  let active = null;
  const stop = () => { const a = active; if (!a) return; active = null; a.btn.classList.remove('live'); a.btn.textContent = 'Speak'; endRecognizer(a.rec); };
  document.addEventListener('click', e => {
    const b = e.target.closest('.mic'); if (!b) return; e.preventDefault();
    if (active?.btn === b) { stop(); return; }
    stop();
    const rec = newRecognizer({ continuous: true }); if (!rec) return;
    const ta = $('#' + b.dataset.for), base = ta.value ? ta.value.replace(/\s*$/, ' ') : ''; let fin = '', wrote = ta.value;
    const mine = () => active?.rec === rec;
    rec.onresult = ev => {
      if (ta.value !== wrote) { if (mine()) stop(); return; } // sent or edited meanwhile: don't write over it
      let interim = ''; for (let i = ev.resultIndex; i < ev.results.length; i++) { const r = ev.results[i]; if (r.isFinal) fin += r[0].transcript + ' '; else interim += r[0].transcript; }
      ta.value = base + fin + interim; wrote = ta.value;
    };
    rec.onend = () => { if (mine()) stop(); };
    rec.onerror = ev => {
      if (mine() && ev.error !== 'no-speech') stop();
      const m = { 'not-allowed': 'Microphone permission was denied.', 'service-not-allowed': 'Speech recognition is turned off on this device. The microphone key on the keyboard may still work.', 'audio-capture': 'No microphone was found.', network: 'Dictation needs an internet connection.' }[ev.error]; if (m) toast(m);
    };
    try { rec.start(); active = { btn: b, rec }; b.classList.add('live'); b.textContent = 'Stop'; } catch { toast('The microphone is not available.'); }
  });
  addEventListener('hashchange', stop); addEventListener('pagehide', stop); document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  if (!canDictate) $$('.mic').forEach(b => b.hidden = true);
}
