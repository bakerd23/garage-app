// Garage memory: what the AI knows about past work, kept on this device and read before every answer.
// Sources: memory notes (learned from conversations, sessions and log reviews, or typed in by him),
// saved conversations, the repair log, diagnostic sessions, job plans and FORScan log reviews.
import * as db from './db.js';
import { S } from './db.js';
import * as ai from './ai.js';
import { esc, today, uid, fmtDay } from './util.js';
import { veh, vehicles, vehLine } from './core.js';

export const SRC = { chat: 'Conversation', diag: 'Diagnosis', job: 'Job', forscan: 'FORScan log', you: 'You told it', log: 'Repair log', ford: 'Ford maintenance guide' };
const byNew = (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (b.created || 0) - (a.created || 0);

/** Memory notes for one car (plus the ones about the whole garage), newest first. With no car: all of them. */
export function notesFor(vid) { return S.notes.filter(n => !vid || n.vehicleId === vid || !n.vehicleId).sort(byNew); }
export const chatsFor = vid => S.chats.filter(c => c.msgs?.length && (!vid || c.vehicleId === vid)).sort((a, b) => (b.updated || 0) - (a.updated || 0));

/** Counts for the "it remembers" panels. */
export function stats(vid) {
  const m = x => !vid || x.vehicleId === vid;
  return {
    notes: S.notes.filter(n => !vid || n.vehicleId === vid).length,
    chats: chatsFor(vid).length,
    repairs: S.services.filter(m).length,
    diag: S.sessions.filter(s => s.kind === 'diag' && m(s)).length,
    jobs: S.sessions.filter(s => s.kind === 'job' && m(s)).length,
    logs: S.logs.filter(m).length,
    pages: S.manuals.filter(m).reduce((a, x) => a + (x.pages || 0), 0),
  };
}
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export function statLine(vid) {
  const s = stats(vid), parts = [];
  if (s.notes) parts.push(plural(s.notes, 'memory', 'memories'));
  if (s.chats) parts.push(plural(s.chats, 'past conversation'));
  if (s.repairs) parts.push(plural(s.repairs, 'repair'));
  if (s.diag) parts.push(plural(s.diag, 'diagnosis', 'diagnoses'));
  if (s.logs) parts.push(plural(s.logs, 'saved log'));
  return parts;
}

const srcLabel = n => (SRC[n.source?.kind] || 'Note') + (n.source?.title ? ` "${n.source.title}"` : '');
/**
 * The memory block put into AI prompts: notes (citable as [[n:ID]]), recent conversation summaries and
 * concluded diagnoses. vid null means the whole garage.
 */
export function memoryBrief(vid, { max = 60, chats = 8 } = {}) {
  const ns = notesFor(vid).slice(0, max), name = id => veh(id)?.name || 'garage';
  const out = [];
  out.push(ns.length ? ns.map(n => `- [n:${n.id}] ${n.date || ''} (${n.vehicleId ? name(n.vehicleId) : 'whole garage'}; from ${srcLabel(n)}): ${n.text}`).join('\n') : '- (nothing remembered yet)');
  const cs = chatsFor(vid).filter(c => c.summary).slice(0, chats);
  if (cs.length) out.push('Earlier conversations:\n' + cs.map(c => `- ${fmtISO(c.updated)} ${c.vehicleId ? name(c.vehicleId) + ': ' : ''}"${c.title}": ${c.summary}`).join('\n'));
  const ds = S.sessions.filter(s => s.kind === 'diag' && (!vid || s.vehicleId === vid) && s.conclusion).sort(byNew).slice(0, 5);
  if (ds.length) out.push('Concluded diagnoses:\n' + ds.map(s => `- ${s.date} ${name(s.vehicleId)}: "${s.title}" → ${s.conclusion.diagnosis}${s.conclusion.confidence ? ' (' + s.conclusion.confidence + '%)' : ''}`).join('\n'));
  return out.join('\n');
}
const fmtISO = ms => { if (!ms) return ''; const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

/* ---------- search across everything remembered ---------- */
const words = s => [...new Set(String(s || '').toLowerCase().match(/[a-z0-9]{3,}/g) || [])].filter(w => !STOP.has(w));
const STOP = new Set('the and for with that this what when did was were have has had from about how why which into just than then them they you your his her our its are not but can all any out get got one two last time ago did does done make made said tell told remember recall earlier before after'.split(' '));
function score(text, qw) { const t = String(text || '').toLowerCase(); let s = 0; for (const w of qw) if (t.includes(w)) s += w.length > 4 ? 2 : 1; return s; }
const snip = (text, qw, n = 280) => {
  const t = String(text || '').replace(/\s+/g, ' '), lo = t.toLowerCase(); let i = -1;
  for (const w of qw) { i = lo.indexOf(w); if (i >= 0) break; }
  const a = Math.max(0, i - 80); return (a ? '…' : '') + t.slice(a, a + n) + (a + n < t.length ? '…' : '');
};

/** Keyword search over every remembered thing. Returns up to `limit` hits, best first, each with its source and date. */
export function recall(query, vid = null, limit = 8) {
  const qw = words(query), hits = [], mine = x => !vid || !x.vehicleId || x.vehicleId === vid;
  const add = (h, text) => { const sc = qw.length ? score(text, qw) : 1; if (sc > 0) hits.push({ ...h, score: sc, snippet: snip(text, qw) }); };
  for (const n of S.notes) if (mine(n)) add({ kind: 'memory', id: n.id, date: n.date, car: veh(n.vehicleId)?.name || null, title: srcLabel(n), cite: `[[n:${n.id}]]` }, n.text);
  for (const s of S.services) if (mine(s)) add({ kind: 'repair log', id: s.id, date: s.date, car: veh(s.vehicleId)?.name || null, title: s.title }, [s.title, s.category, (s.parts || []).map(p => p.name + ' ' + (p.pn || '')).join(' '), s.notes, s.mileage ? s.mileage + ' mi' : ''].join(' · '));
  for (const s of S.sessions) if (!vid || s.vehicleId === vid) add({ kind: s.kind === 'diag' ? 'diagnosis' : 'job plan', id: s.id, date: s.date, car: veh(s.vehicleId)?.name || null, title: s.title },
    s.kind === 'diag' ? [s.symptom, (s.codes || []).join(' '), (s.steps || []).filter(x => x.result != null).map(x => x.title + ' → ' + x.result).join('; '), s.conclusion ? 'Diagnosis: ' + s.conclusion.diagnosis + '. ' + (s.conclusion.fix || '') : '', s.status].join(' · ') : [s.request, s.summary, s.status].join(' · '));
  for (const c of S.chats) if (c.msgs?.length && (!vid || c.vehicleId === vid || !c.vehicleId)) add({ kind: 'conversation', id: c.id, date: fmtISO(c.updated), car: veh(c.vehicleId)?.name || null, title: c.title }, [c.summary, ...c.msgs.map(m => (m.role === 'user' ? 'He said: ' : 'You said: ') + m.text)].join(' \n'));
  for (const l of S.logs) if ((!vid || l.vehicleId === vid) && l.review) add({ kind: 'FORScan review', id: l.id, date: l.date, car: veh(l.vehicleId)?.name || null, title: l.name }, l.name + ' · ' + l.review);
  return hits.sort((a, b) => b.score - a.score || String(b.date).localeCompare(String(a.date))).slice(0, limit).map(({ score: _, ...h }) => h);
}

/* ---------- writing memories ---------- */
export async function remember({ vehicleId = null, text, source = { kind: 'you' }, date = today() }) {
  text = String(text || '').trim(); if (!text) return null;
  const dup = S.notes.find(n => n.vehicleId === (vehicleId || null) && n.text.toLowerCase() === text.toLowerCase()); if (dup) return dup;
  return db.put('notes', { id: uid(), vehicleId: vehicleId || null, text: text.slice(0, 600), source, date, created: Date.now() });
}
export const forget = id => db.del('notes', id);

const LEARN_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'A short title for the whole conversation, 3-7 words, like "Zorro P0171 lean code"' },
    summary: { type: 'string', description: 'One or two sentences: what was discussed and where it ended up' },
    notes: { type: 'array', description: 'New durable facts worth remembering. Empty if nothing new.', items: { type: 'object', properties: { vehicleId: { type: ['string', 'null'], description: 'Vehicle id, or null for the whole garage' }, text: { type: 'string', description: 'One self-contained sentence with dates, mileage, readings and part numbers where known' } }, required: ['text'] } },
  },
  required: ['title', 'summary', 'notes'],
};

/**
 * Read a saved conversation and keep what's worth remembering: a title, a summary, and new memory notes.
 * Only the turns since the last time it was read are new; earlier turns are context. Returns the new notes.
 */
export async function learnFromChat(chat) {
  const msgs = chat?.msgs || [], from = chat.learned || 0;
  if (!ai.hasKey() || msgs.length < 2 || from >= msgs.length || !msgs.some((m, i) => i >= from && m.role === 'assistant' && m.text)) return [];
  const vids = new Set([chat.vehicleId, ...vehicles().filter(v => msgs.some(m => m.text.toLowerCase().includes(v.name.toLowerCase()))).map(v => v.id)].filter(Boolean));
  const existing = S.notes.filter(n => !n.vehicleId || vids.has(n.vehicleId)).map(n => `- ${veh(n.vehicleId)?.name || 'garage'}: ${n.text}`).join('\n') || '(none)';
  const convo = msgs.map((m, i) => `${i < from ? '(earlier) ' : ''}${m.role === 'user' ? 'HE' : 'ASSISTANT'}: ${m.text.slice(0, 2500)}`).join('\n\n');
  const r = await ai.extract({
    model: ai.modelFor('quick'), max_tokens: 1500,
    system: 'You keep the long-term memory of a home mechanic\'s garage app, so future conversations can pick up where this one left off.',
    content: `Today: ${today()}.\nVehicles:\n${vehicles().map(v => '- ' + vehLine(v)).join('\n')}\n\nAlready remembered (do not repeat these):\n${existing}\n\nConversation (turns marked "(earlier)" were already read):\n${convo}\n\nWrite down only durable facts about HIS cars and HIS work that a mechanic friend would want to recall next time: symptoms he reported and when, readings and test results, codes, what he did or replaced (with part numbers, mileage and dates), what was ruled out, decisions, plans ("will replace the PCV valve this weekend"), and his preferences. Skip general advice, manual facts and anything already remembered. If a fact updates an earlier one, write the updated version. Zero notes is a fine answer.`,
    name: 'remember', description: 'Save the conversation summary and new memories', schema: LEARN_SCHEMA,
  });
  const added = [];
  for (const n of (r.notes || []).slice(0, 8)) {
    // null means the whole garage; an id or a car's name means that car; anything unrecognized goes to the car this conversation was about.
    const vid = n.vehicleId == null || n.vehicleId === '' ? null : veh(String(n.vehicleId)) ? String(n.vehicleId) : (vehicles().find(v => v.name.toLowerCase() === String(n.vehicleId).toLowerCase())?.id ?? (vids.size === 1 ? [...vids][0] : null));
    const saved = await remember({ vehicleId: vid, text: n.text, source: { kind: 'chat', id: chat.id, title: r.title || chat.title } });
    if (saved && !added.includes(saved)) added.push(saved);
  }
  const cur = S.chats.find(c => c.id === chat.id) || chat;
  await db.put('chats', { ...cur, title: r.title || cur.title, summary: r.summary || cur.summary || '', learned: msgs.length });
  return added;
}

/** Memory citations [[n:ID]] become chips naming where the memory came from. */
export function decorate(html) {
  return String(html).replace(/<a href="#memory" class="mcite" data-note="([\w-]+)">memory<\/a>/g, (all, id) => {
    const n = S.notes.find(x => x.id === id); if (!n) return '';
    return `<a href="#memory" class="mcite" data-note="${esc(id)}" title="${esc(n.text)}">remembered · ${esc(fmtDay(n.date) || 'earlier')}</a>`;
  });
}
