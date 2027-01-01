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
const SIDES = ['front', 'rear', 'left', 'right', 'driver', 'passenger', 'upper', 'lower', 'inner', 'outer', 'intake', 'exhaust'], NEG = /\b(not|no|never|without|isn't|wasn't|didn't|won't)\b/i;
const facts = (t, vid) => {
  const v = veh(vid), own = new Set(words([v?.name, v?.year, v?.make, v?.model, 'rob'].join(' ')));
  const day = /\b\d{4}-\d{2}-\d{2}\b/g, all = (String(t).replace(day, ' ').toLowerCase().match(/[a-z0-9.]*[a-z0-9]/g) || []);
  return { w: new Set(words(all.join(' ')).filter(w => !own.has(w))), n: new Set(all.filter(x => /\d/.test(x) && !own.has(x))), d: new Set(String(t).match(day) || []), s: SIDES.filter(x => all.includes(x)).join(), neg: NEG.test(t) };
};
const within = (a, b) => [...a].every(x => b.has(x));
/** Is b the same memory as a, told again or brought up to date? Different numbers, sides or days mean it is another fact. */
export function sameMemory(a, b, vid = null) {
  const x = facts(a, vid), y = facts(b, vid), small = Math.min(x.w.size, y.w.size); if (small < 3 || x.s !== y.s) return false;
  if (!(within(x.n, y.n) || within(y.n, x.n)) || !(within(x.d, y.d) || within(y.d, x.d))) return false;
  return [...x.w].filter(w => y.w.has(w)).length / small >= .8;
}
/** Only memories the app wrote from a conversation can be rewritten by it. What he typed or edited, and Ford's schedule, stay as they are. */
const own = (n, vid) => n && n.source?.kind === 'chat' && !n.edited && (n.vehicleId || null) === (vid || null);
/** Puts a newer version in place of one or more memories. The first keeps its id, so older citations still work, and the old wording is kept in `was`. */
async function supersede(olds, text, source, date) {
  const [keep, ...rest] = olds, was = [...olds.flatMap(n => [...(n.was || []), { text: n.text, date: n.date }])].slice(-20);
  const n = await db.put('notes', { ...keep, text: text.slice(0, 600), source, date, updated: Date.now(), was });
  for (const o of rest) await db.del('notes', o.id);
  return n;
}
export async function remember({ vehicleId = null, text, source = { kind: 'you' }, date = today(), replaces = [] }) {
  text = String(text || '').trim(); if (!text) return null;
  if (source.kind === 'chat') {
    const ids = new Set((Array.isArray(replaces) ? replaces : []).map(x => String(x).replace(/^\[*n:|\]+$/g, '')));
    const named = S.notes.filter(n => ids.has(n.id) && own(n, vehicleId)), like = S.notes.filter(n => !named.includes(n) && own(n, vehicleId) && sameMemory(n.text, text, vehicleId)).sort(byNew);
    const olds = [...named, ...like];
    if (olds.length) {
      const o = olds[0], a = facts(text, vehicleId), b = facts(o.text, vehicleId);
      if (olds.length === 1 && !named.length && a.neg === b.neg && within(a.w, b.w) && within(a.n, b.n)) return o; // nothing new in it
      return supersede(olds, text, source, date);
    }
  }
  const dup = S.notes.find(n => n.vehicleId === (vehicleId || null) && n.text.toLowerCase() === text.toLowerCase()); if (dup) return dup;
  return db.put('notes', { id: uid(), vehicleId: vehicleId || null, text: text.slice(0, 600), source, date, created: Date.now() });
}
export const forget = id => db.del('notes', id);

const LEARN_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'A short title for the whole conversation, 3-7 words, like "Zorro P0171 lean code"' },
    summary: { type: 'string', description: 'One or two sentences: what was discussed and where it ended up' },
    notes: { type: 'array', description: 'New or changed durable facts worth remembering. Empty if nothing new.', items: { type: 'object', properties: { replaces: { type: 'array', items: { type: 'string' }, description: 'Ids of every remembered item this one updates, corrects or repeats. They are removed and this takes their place. Empty for a brand new fact.' }, vehicleId: { type: ['string', 'null'], description: 'Vehicle id, or null for the whole garage' }, text: { type: 'string', description: 'One self-contained sentence with dates, mileage, readings and part numbers where known' } }, required: ['text'] } },
  },
  required: ['title', 'summary', 'notes'],
};

/**
 * Read a saved conversation and keep what's worth remembering: a title, a summary, and new memory notes.
 * Only the turns since the last time it was read are new; earlier turns are context. Returns the notes added or updated.
 */
export async function learnFromChat(chat) {
  const msgs = chat?.msgs || [], from = chat.learned || 0;
  if (!ai.hasKey() || msgs.length < 2 || from >= msgs.length || !msgs.some((m, i) => i >= from && m.role === 'assistant' && m.text)) return [];
  const vids = new Set([chat.vehicleId, ...vehicles().filter(v => msgs.some(m => m.text.toLowerCase().includes(v.name.toLowerCase()))).map(v => v.id)].filter(Boolean));
  const existing = S.notes.filter(n => !n.vehicleId || vids.has(n.vehicleId)).map(n => `- [${n.id}] ${veh(n.vehicleId)?.name || 'garage'}: ${n.text}`).join('\n') || '(none)';
  const convo = msgs.map((m, i) => `${i < from ? '(earlier) ' : ''}${m.role === 'user' ? 'HE' : 'ASSISTANT'}: ${m.text.slice(0, 2500)}`).join('\n\n');
  const r = await ai.extract({
    model: ai.modelFor('quick'), max_tokens: 1500,
    system: 'You keep the long-term memory of a home mechanic\'s garage app, so future conversations can pick up where this one left off.',
    content: `Today: ${today()}.\nVehicles:\n${vehicles().map(v => '- ' + vehLine(v)).join('\n')}\n\nAlready remembered (do not repeat these):\n${existing}\n\nConversation (turns marked "(earlier)" were already read):\n${convo}\n\nWrite down only durable facts about HIS cars and HIS work that a mechanic friend would want to recall next time: symptoms he reported and when, readings and test results, codes, what he did or replaced (with part numbers, mileage and dates), what was ruled out, decisions, plans ("will replace the PCV valve this weekend"), and his preferences. Skip general advice, manual facts and anything already remembered. Never record a torque, size, product choice or procedure as fact because the ASSISTANT said it: only what he did, measured or decided. Keep one memory per subject: when something already remembered has moved on (a plan changed, a part arrived, a job was finished, a fact was corrected), write one complete up-to-date version and list the ids it takes the place of in "replaces". Don't write a new version just to reword it. Zero notes is a fine answer.`,
    name: 'remember', description: 'Save the conversation summary and new memories', schema: LEARN_SCHEMA,
  });
  const added = [];
  for (const n of (r.notes || []).slice(0, 8)) {
    // null means the whole garage; an id or a car's name means that car; anything unrecognized goes to the car this conversation was about.
    const vid = n.vehicleId == null || n.vehicleId === '' ? null : veh(String(n.vehicleId)) ? String(n.vehicleId) : (vehicles().find(v => v.name.toLowerCase() === String(n.vehicleId).toLowerCase())?.id ?? (vids.size === 1 ? [...vids][0] : null));
    const before = JSON.stringify(S.notes), saved = await remember({ vehicleId: vid, text: n.text, replaces: n.replaces, source: { kind: 'chat', id: chat.id, title: r.title || chat.title } });
    if (saved && JSON.stringify(S.notes) !== before) { const i = added.findIndex(x => x.id === saved.id); i >= 0 ? added[i] = saved : added.push(saved); }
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
