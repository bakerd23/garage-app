// Memory page: what the garage remembers, where each memory came from, and a search across all of it.
import * as db from './db.js';
import { S } from './db.js';
import { esc, fmtDay } from './util.js';
import { $, toast, veh, vehicles, openDlg } from './core.js';
import * as memory from './memory.js';
import * as ask from './ask.js';

const srcChip = n => `<span class="chip">${esc(memory.SRC[n.source?.kind] || 'Note')}</span>`;
export function noteRow(n, { car = false } = {}) {
  const v = veh(n.vehicleId), from = n.source?.kind === 'chat' && S.chats.some(c => c.id === n.source.id) ? ` <button type="button" class="ghost small" data-chat="${esc(n.source.id)}">Open conversation</button>` : '';
  return `<div class="item memitem" data-note="${esc(n.id)}"><div><div>${esc(n.text)}</div><div class="small mute">${srcChip(n)} ${esc(fmtDay(n.date))}${car ? ' · ' + esc(v?.name || 'Whole garage') : ''}${n.source?.title && n.source.kind !== 'you' && n.source.title !== 'this conversation' ? ' · ' + esc(n.source.title) : ''}${from}</div></div>
    <div class="row" style="gap:4px;flex-wrap:nowrap"><button type="button" class="ghost small" data-medit="${esc(n.id)}">Edit</button><button type="button" class="ghost small" data-mdel="${esc(n.id)}">Forget</button></div></div>`;
}

function renderFigs() {
  const s = memory.stats(null);
  $('#memFigs').innerHTML = [[s.notes, 'Memories'], [s.chats, 'Saved conversations'], [s.repairs, 'Repairs logged'], [s.diag + s.jobs, 'Diagnoses and jobs'], [s.logs, 'Saved logs'], [s.pages.toLocaleString(), 'Manual pages it can search']]
    .map(([n, l]) => `<div class="fig"><div class="n">${esc(n)}</div><div class="mute">${esc(l)}</div></div>`).join('');
}
function renderList() {
  const f = $('#memFilter').value, groups = [...vehicles().map(v => ({ id: v.id, name: v.name })), { id: null, name: 'Whole garage' }].filter(g => !f || g.id === f);
  const html = groups.map(g => { const ns = S.notes.filter(n => (n.vehicleId || null) === g.id).sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.created || 0) - (a.created || 0)); return ns.length ? `<h3 class="memcar">${esc(g.name)} <span class="small mute">${ns.length}</span></h3><div class="list">${ns.map(n => noteRow(n)).join('')}</div>` : ''; }).join('');
  $('#memList').innerHTML = html || `<p class="mute">Nothing yet${f ? ' for ' + esc(veh(f)?.name || 'this car') : ''}. Memories appear here after conversations in the shop assistant, diagnostic sessions and FORScan reviews. You can also type one in above.</p>`;
  const cs = memory.chatsFor(f || null);
  $('#memChats').innerHTML = cs.length ? cs.map(c => `<div class="item"><div><b>${esc(c.title)}</b><div class="small mute">${esc(veh(c.vehicleId)?.name || 'Garage')} · ${esc(fmtDay(c.date))} · ${c.msgs.length} messages</div>${c.summary ? `<div class="small">${esc(c.summary)}</div>` : ''}</div><button type="button" class="ghost" data-chat="${esc(c.id)}">Continue</button></div>`).join('') : '<p class="mute">Conversations in the shop assistant are saved here.</p>';
}
function renderHits() {
  const q = $('#memQ').value.trim(), box = $('#memHits'); if (!q) { box.innerHTML = ''; return; }
  const hits = memory.recall(q, $('#memFilter').value || null, 12);
  box.innerHTML = `<h2>Found ${hits.length ? hits.length : 'nothing'} for “${esc(q)}”</h2>` + (hits.length ? `<div class="list">${hits.map(h => {
    const open = h.kind === 'conversation' ? `<button type="button" class="ghost" data-chat="${esc(h.id)}">Open</button>` : h.kind === 'diagnosis' ? `<button type="button" class="ghost" data-diag="${esc(h.id)}">Open</button>` : h.kind === 'FORScan review' ? `<button type="button" class="ghost" data-log="${esc(h.id)}">Plot</button>` : '';
    return `<div class="item"><div><span class="chip">${esc(h.kind)}</span> <b>${esc(h.title)}</b><div class="small mute">${esc(h.car || 'Garage')} · ${esc(fmtDay(h.date) || '')}</div><div class="small">${esc(h.snippet)}</div></div>${open}</div>`;
  }).join('')}</div>` : '<p class="mute">Try other words: a part, a code, a symptom or a car.</p>');
}

export function render() { renderFigs(); renderList(); renderHits(); }
export function enter() { render(); }

let delArm = {};
export async function handleClick(e) {
  const c = e.target.closest('[data-chat]'); if (c) { ask.openChat(c.dataset.chat); return true; }
  const d = e.target.closest('[data-diag]'); if (d) { location.hash = 'diagnose'; const wb = await import('./workbench.js'); setTimeout(() => wb.open(d.dataset.diag), 0); return true; }
  const l = e.target.closest('[data-log]'); if (l) { location.hash = 'forscan'; const fs = await import('./forscan-view.js'); setTimeout(() => fs.loadSaved(l.dataset.log), 0); return true; }
  const ed = e.target.closest('[data-medit]'); if (ed) {
    const n = S.notes.find(x => x.id === ed.dataset.medit); if (!n) return true;
    openDlg('Edit memory', `<label style="grid-column:1/-1">What it should remember<textarea name="text" style="min-height:110px">${esc(n.text)}</textarea></label><label style="grid-column:1/-1">Car<select name="vehicleId"><option value="">Whole garage</option>${vehicles().map(v => `<option value="${esc(v.id)}"${v.id === n.vehicleId ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>`,
      async fd => { const t = String(fd.text || '').trim(); if (!t) { toast('Type something, or use Forget instead.'); return false; } await db.put('notes', { ...n, edited: 1, text: t.slice(0, 600), vehicleId: fd.vehicleId || null }); toast('Memory updated'); });
    return true;
  }
  const dl = e.target.closest('[data-mdel]'); if (dl) {
    const id = dl.dataset.mdel;
    if (Date.now() - (delArm[id] || 0) > 4000) { delArm[id] = Date.now(); dl.textContent = 'Tap again'; setTimeout(() => { if (dl.isConnected) dl.textContent = 'Forget'; }, 4000); return true; }
    await memory.forget(id); toast('Forgotten'); return true;
  }
  return false;
}

export function init() {
  $('#v-memory').addEventListener('click', handleClick);
  $('#memAdd').addEventListener('submit', async e => {
    e.preventDefault(); const t = $('#memText').value.trim(); if (!t) return toast('Type what it should remember.');
    await memory.remember({ vehicleId: $('#memV').value || null, text: t, source: { kind: 'you' } });
    $('#memText').value = ''; toast('Remembered. The AI will read this before it answers.');
  });
  $('#memQ').addEventListener('input', renderHits);
  $('#memFilter').addEventListener('change', render);
}
