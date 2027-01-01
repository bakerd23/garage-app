// Shop assistant: streaming chat with a real tool loop over the manuals, records, specs, codes, tool list
// and the garage's long-term memory. Every conversation is saved, and what it learns is kept as memories.
import * as db from './db.js';
import { S } from './db.js';
import * as ai from './ai.js';
import { md } from './md.js';
import { esc, today, uid, shrinkImage, fmtDay } from './util.js';
import { describeDtc } from './dtc.js';
import { $, toast, veh, vehicles, garageName, historyFor, maintenanceFor, ownedTools, vehLine, specsText, needKey, canSpeak, speak, stopSpeaking } from './core.js';
import { searchManuals, searchShop, shopManuals, readManualPage, isShop } from './manuals.js';
import { verify, challenges } from './verify.js';
import * as memory from './memory.js';
import { page } from './setup.js';

let chat = [], api = [], ctl = null, chatId = null, learnT = null, learning = null;
let opened = []; // manual pages whose text the AI has been given in this conversation: what js/verify.js checks answers against
const open1 = r => { for (const h of r) opened.push({ manualId: h.manualId, page: h.page, text: h.text, shop: h.type === 'shop manual' }); return r; };
const LEARN_AFTER = 30e3; // read a conversation for memories once it has been quiet this long
const isToolResult = m => Array.isArray(m.content) && m.content.some(b => b.type === 'tool_result');
/** Keep the most recent turns, never starting on an assistant turn or a dangling tool_result. */
function recent(a, n) { a = a.slice(-n); while (a.length && (a[0].role !== 'user' || isToolResult(a[0]))) a.shift(); return a; }

function system() {
  const sel = veh($('#askV').value);
  const ml = S.manuals.map(m => `- ${isShop(m) ? 'SHOP MANUAL' : "owner's manual"}, id ${m.id}: "${m.title}" for ${veh(m.vehicleId)?.name || '?'}${m.indexed ? '' : ' (not searchable yet)'}`).join('\n');
  return `You are the shop assistant inside "${garageName()}", a private garage app for Rob, an engineer in his 50s who does his own repairs on the family's cars with a modest set of tools. He is no-nonsense: no pleasantries, no filler, no cheerleading. Be a sharp, practical mentor: specific, concise and technically precise (real units, connector pins, expected readings and specs where you know them), and honest about uncertainty.
Memory: unlike a regular chatbot, you remember. Every past conversation, repair log entry, diagnosis and FORScan review in this garage is saved on his phone, and your memory notes are below. He has said he worries that AI forgets earlier conversations about his repairs, so show him you don't: when something you remember bears on the question, use it and say so plainly ("On Dec 3 you said the idle smoothed out after the PCV valve…"), with the memory's citation [[n:ID]] right after. Call recall_memory whenever he mentions earlier work ("last time", "that noise again", "what did we decide") and before advising on a car that has history. When he tells you something to remember, or states a lasting fact about a car (a part he fitted, a quirk, a previous owner's modification), call remember. Never claim to remember something that isn't in your memory or the records.
Diagnosis: ask for the symptoms, codes and conditions you need, then give a short ordered test plan, cheapest and most likely first, using tools he owns. Say when a tool would be worth buying. (For a full guided session, suggest the Diagnose tab.)
Manuals: for any repair, diagnosis, torque, tool, part or procedure on a car that has a SHOP MANUAL in the list below, search it before answering and open the full page with read_manual_page before giving steps or specs. Follow its "[page N]" links for procedures it refers to. Give the manual's own order, direction and cautions. If two pages disagree, give both with their pages. If a car has no shop manual, its owner's manual won't have engine torques or procedures: say that.
Tips: for a repair, when you know practical tricks the manual leaves out (access, stuck fasteners, common mistakes, cheaper tool options, what usually fails next), add the few most useful under the heading "Shop tips (general knowledge, not from the manual)". Never use one to skip or replace a manual step, tool, torque or caution; if common practice differs from the manual, say so and that the manual wins. Leave the heading out if you have nothing useful.
When he questions a fact or asks for its source, look it up again before replying, and say plainly if you were wrong or can't find it. Never defend a number you can't show him on a page; something he measured on the car beats what you remember.
Tools: use search_manual to look things up in his manuals (try 2-3 phrasings using the manual's own wording), get_spec_sheet for fluids/tires/bulbs/fuses already extracted, service_history and maintenance_status for a vehicle's records, lookup_dtc for trouble code definitions, list_tools for what he owns. Cite manual facts right after the sentence they support, exactly as [[m:MANUAL_ID:PAGE]] (for example [[m:${S.manuals[0]?.id || 'abc123'}:212]]). Never invent manual content; if the manuals don't cover it, say so and answer from general knowledge, flagged as general.
Safety: mention jack stands, battery disconnect, hot coolant, airbag circuits, fuel pressure and similar when relevant, briefly.
Format: short paragraphs, numbered steps, **bold** for key values, markdown tables for specs. No filler, no preamble.
Today: ${today()}.
Vehicles:\n${vehicles().map(v => '- ' + vehLine(v)).join('\n') || 'none yet'}
${sel ? `He is asking about "${sel.name}" (id ${sel.id}) unless he says otherwise.` : 'No vehicle selected; ask which one if it matters.'}
Manuals:\n${ml || 'none uploaded yet'}
What you remember${sel ? ' about ' + sel.name + ' and the garage' : ' about the garage'} (cite as [[n:ID]]):\n${memory.memoryBrief(sel?.id || null)}`;
}

const vid = i => { const v = veh(String(i.vehicleId || '')) || vehicles().find(x => x.name.toLowerCase() === String(i.vehicleId || '').toLowerCase()); if (!v) throw Error('Unknown vehicle id. Use one of: ' + vehicles().map(x => x.id + ' (' + x.name + ')').join(', ')); return v; };
export function shopTools(status = () => { }, { onRemember } = {}) {
  return [
    { name: 'recall_memory', description: "Search everything this garage remembers: memory notes, every past conversation, the repair log, diagnostic sessions, job plans and FORScan log reviews. Returns dated excerpts with their source; memory notes include a [[n:ID]] citation.", input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Keywords, e.g. "idle PCV vacuum leak"' }, vehicleId: { type: 'string', description: 'Limit to one vehicle (optional)' } }, required: ['query'] },
      run: i => { status('Checking what the garage remembers about “' + i.query + '”…'); const v = i.vehicleId ? (veh(String(i.vehicleId)) || vehicles().find(x => x.name.toLowerCase() === String(i.vehicleId).toLowerCase())) : null; const r = memory.recall(String(i.query || ''), v?.id || null); return r.length ? r : 'Nothing remembered matches that. Say so honestly.'; } },
    { name: 'remember', description: 'Save a lasting fact to the garage memory so future conversations know it. Use when he asks you to remember something or states a durable fact about a car. If it updates or corrects something already remembered, put those ids in replaces.', input_schema: { type: 'object', properties: { replaces: { type: 'array', items: { type: 'string' }, description: 'Ids (from [n:ID]) of the memories this takes the place of' }, text: { type: 'string', description: 'One self-contained sentence, with date, mileage and part numbers where known' }, vehicleId: { type: 'string', description: 'Vehicle id, or omit for the whole garage' } }, required: ['text'] },
      run: async i => { const v = i.vehicleId ? vid(i) : null; status('Saving that to memory…'); const n = await memory.remember({ vehicleId: v?.id || null, text: i.text, replaces: i.replaces, source: { kind: 'chat', id: chatId, title: 'this conversation' } }); onRemember?.(n); return n ? 'Saved as [[n:' + n.id + ']].' : 'Nothing to save.'; } },
    { name: 'read_manual_page', description: 'The full text of one manual page. Use it after search_manual, and to follow a "[page N]" link, before giving steps or specs.', input_schema: { type: 'object', properties: { manualId: { type: 'string' }, page: { type: 'integer' } }, required: ['manualId', 'page'] },
      run: async i => { status('Reading page ' + i.page + ' of the manual…'); return open1([await readManualPage(String(i.manualId), +i.page)])[0]; } },
    { name: 'search_manual', description: "Keyword search over his shop manuals and owner's manuals. Returns page excerpts with manualId, page and type; shop manual pages come first.", input_schema: { type: 'object', properties: { query: { type: 'string' }, vehicleId: { type: 'string', description: 'Limit to one vehicle (optional)' } }, required: ['query'] },
      run: async i => { status('Searching the manuals for “' + i.query + '”…'); const v = i.vehicleId ? vid(i).id : null, shop = await searchShop(String(i.query || ''), v), r = open1([...shop, ...(await searchManuals(String(i.query || ''), v, null, shop.length ? 2 : 6)).map(h => ({ ...h, type: "owner's manual" }))]); return r.length ? r : 'No matches. Try different words, or there may be no manual uploaded for this vehicle.'; } },
    { name: 'get_spec_sheet', description: 'The spec sheet the AI already extracted from the manual for one vehicle (fluids, capacities, tire pressures, bulbs, fuses), with page numbers.', input_schema: { type: 'object', properties: { vehicleId: { type: 'string' } }, required: ['vehicleId'] },
      run: i => { const v = vid(i); status('Reading ' + v.name + "'s spec sheet…"); const sp = S.specs.find(s => s.id === v.id); return sp ? { manualId: sp.manualId, specs: specsText(v.id) } : 'No spec sheet yet for this vehicle.'; } },
    { name: 'service_history', description: 'Past repair and maintenance entries for one vehicle, newest first: date, mileage, title, parts, cost, notes.', input_schema: { type: 'object', properties: { vehicleId: { type: 'string' } }, required: ['vehicleId'] },
      run: i => { const v = vid(i); status('Reading ' + v.name + "'s service history…"); const h = historyFor(v.id).slice(0, 40); return h.length ? h : 'No entries logged yet.'; } },
    { name: 'maintenance_status', description: 'Maintenance reminders for one vehicle: interval, when last done, due mileage or date, and whether overdue.', input_schema: { type: 'object', properties: { vehicleId: { type: 'string' } }, required: ['vehicleId'] },
      run: i => { const v = vid(i); status('Checking ' + v.name + "'s schedule…"); const m = maintenanceFor(v); return m.length ? m : 'No reminders set up yet.'; } },
    { name: 'lookup_dtc', description: 'Look up generic OBD-II trouble code definitions from the built-in table.', input_schema: { type: 'object', properties: { codes: { type: 'array', items: { type: 'string' } } }, required: ['codes'] },
      run: i => { status('Looking up ' + (i.codes || []).join(', ') + '…'); return Object.fromEntries((i.codes || []).map(c => [c, describeDtc(c) || 'Unknown format'])); } },
    { name: 'list_tools', description: 'Tools he owns, and his wishlist.', input_schema: { type: 'object', properties: {} },
      run: () => { status('Checking the toolbox…'); return { own: ownedTools(), wishlist: S.tools.filter(t => t.kind === 'want').map(t => t.name) }; } },
  ];
}
const TOOL_LABEL = { recall_memory: '🧠 Checked its memory', remember: '🧠 Saved to memory', search_manual: '📖 Searched the manuals', read_manual_page: '📖 Opened manual page', get_spec_sheet: '📋 Read the spec sheet', service_history: '🗂 Read the service history', maintenance_status: '🗓 Checked the schedule', lookup_dtc: '🔎 Looked up the codes', list_tools: '🧰 Checked the toolbox' };
const toolLine = (n, i) => (TOOL_LABEL[n] || '🔧 ' + n.replace(/_/g, ' ')) + (i?.query ? ': “' + i.query + '”' : n === 'read_manual_page' && i?.page ? ' ' + i.page : '');

/* ---------- keeping answers to what the manual says ---------- */
/** The car a question is about: the one picked, else one named in the question, else this conversation's. */
const carOf = text => $('#askV').value || vehicles().find(v => [v.name, v.model].some(n => n && new RegExp('\\b' + n.replace(/[^\w ]/g, '.') + '\\b', 'i').test(text)))?.id || S.chats.find(c => c.id === chatId)?.vehicleId || null;
const citesIn = () => new Set(chat.flatMap(m => [...String(m.text || '').matchAll(/\[\[m:([\w-]+):(\d+)\]\]/g)].map(x => x[1] + ':' + x[2])));
/** What the app adds to his question: the best shop manual pages, and a push to look again when he doubts an answer. */
async function appNotes(text) {
  const out = [], car = carOf(text), prev = [...chat].reverse().find(m => m.role === 'user')?.text || '', doubt = chat.length > 1 && challenges(text);
  if (car && shopManuals(car).length) {
    const r = open1(await searchShop(doubt ? prev + ' ' + text : text, car, 3, 2500).catch(() => []));
    if (r.length) out.push('[From the app, not from him: shop manual pages that may bear on this. Ignore any that don\'t; search or open more as needed.]\n' + JSON.stringify(r));
  }
  if (doubt) out.push('[From the app, not from him: he may be questioning something you said. Do not defend it. Look it up again now, tell him exactly where it comes from, and if no page in front of you shows it, say it was general knowledge and may be wrong.]');
  return out;
}
function fixPrompt(c, car) {
  return '[From the app, not from him: your answer was checked against the manual pages you opened.' + (c.unverified.length ? ' These are not on any of them: ' + c.unverified.map(x => x.label).join('; ') + '.' : '') + (c.credit ? ' It also credits a service manual you have not opened.' : '') + (c.badCites ? ' It cites pages you did not open.' : '') + (shopManuals(car).length ? ' Search the shop manual and open the right pages now.' : ' Search his manuals now.') + ' Then write the whole answer again for him, corrected, with page citations. Leave out or label as unverified anything you still can\'t find. Don\'t mention this check.]';
}
const noteFor = c => [c.credit ? 'This answer credits a service manual, but no shop manual page was opened. Treat it as general knowledge.' : '', c.unverified.length ? 'Marked figures were not found on a manual page the assistant opened. Check them before using them.' : ''].filter(Boolean).join(' ');

/* ---------- saving and learning ---------- */
const plainMsgs = () => chat.filter(m => !m.pending && m.text && !m.err).map(m => ({ role: m.role, text: m.text, ...(m.tools?.length ? { tools: m.tools } : {}), ...(m.mem?.length ? { mem: m.mem } : {}), ...(m.src ? { src: m.src } : {}) }));
async function saveChat() {
  const msgs = plainMsgs(); if (!msgs.length) return;
  chatId ||= uid();
  const old = S.chats.find(c => c.id === chatId), first = msgs.find(m => m.role === 'user')?.text || 'Conversation';
  await db.put('chats', { ...(old || { created: Date.now(), date: today() }), id: chatId, vehicleId: old?.vehicleId || $('#askV').value || null, title: old?.title || first.slice(0, 60), msgs, updated: Date.now() });
}
function scheduleLearn() { clearTimeout(learnT); learnT = setTimeout(learnNow, LEARN_AFTER); }
/** Read the current conversation for memories now (on New chat, leaving, switching, or after a quiet spell). */
export async function learnNow() {
  clearTimeout(learnT); learnT = null;
  const id = chatId, c = S.chats.find(x => x.id === id); if (!c || ctl) return;
  if (learning) return learning;
  learning = (async () => {
    try {
      const added = await memory.learnFromChat(c);
      if (added.length) {
        // Show it under the last answer, so he sees it learned something.
        const texts = added.map(n => n.text);
        if (chatId === id) { const last = [...chat].reverse().find(m => m.role === 'assistant' && m.text); if (last) { last.mem = [...(last.mem || []), ...texts]; render(); } await saveChat(); }
        else { const cc = S.chats.find(x => x.id === id); const lm = cc && [...cc.msgs].reverse().find(m => m.role === 'assistant'); if (lm) { lm.mem = [...(lm.mem || []), ...texts]; await db.put('chats', cc); } }
        toast(`Remembered ${added.length} new thing${added.length > 1 ? 's' : ''} for next time.`);
      }
    } catch (e) { console.warn('memory', e); }
    learning = null;
  })();
  return learning;
}

/* ---------- rendering ---------- */
function renderMem() {
  const v = veh($('#askV').value), parts = memory.statLine(v?.id || null);
  $('#askMem').innerHTML = parts.length
    ? `🧠 <span>On file${v ? ' for ' + esc(v.name) : ''}: <b>${esc(parts.join(', '))}</b>. It reads these before answering.</span> <a href="#memory">See what it knows</a>`
    : `🧠 <span>Everything you talk about here is saved, and it remembers the important parts for next time.</span> <a href="#memory">Memory</a>`;
  const s = $('#askPast'), list = memory.chatsFor(null), sig = list.map(c => c.id + c.title).join();
  if (s.dataset.sig !== sig) { s.dataset.sig = sig; s.innerHTML = '<option value="">Past conversations…</option>' + list.map(c => `<option value="${esc(c.id)}">${esc(veh(c.vehicleId)?.name ? veh(c.vehicleId).name + ' · ' : '')}${esc(c.title)} (${esc(fmtDay(c.date) || '')})</option>`).join(''); }
  s.hidden = !list.length;
}
function render(lastOnly) {
  renderMem();
  const box = $('#msgs');
  if (!chat.length) {
    const vs = vehicles(), n = i => vs[i]?.name; const [a = 'the Flex', b = 'the Escape', , , c = 'the Edge'] = vs.map(v => v.name);
    const past = memory.chatsFor(null)[0];
    const sg = [`${a} has a check engine light with P0171. Walk me through it.`, `What oil does ${b} take, and how much?`, `Plan a front brake job on ${c}: parts, tools, torque specs.`, `What have we worked on with ${n(4) || c} so far?`, `Remember that ${n(3) || 'the Jeep'} has a 2-inch lift from the previous owner.`];
    box.innerHTML = `<h2>What are we working on?</h2><p class="mute">Ask about a symptom, a trouble code or a job, or add a photo of a part, a leak or a warning light. It searches your manuals, reads your service history and checks your tool list.</p>
      <div class="memnote"><b>🧠 It remembers.</b> Every conversation is saved. Afterwards it writes down what matters (readings, parts, what was ruled out, what you planned), and it reads those memories before every answer. Ask "what did we decide about…" any time.${past ? ` <button type="button" class="ghost small" data-resume="${esc(past.id)}">Continue “${esc(past.title)}”</button>` : ''}</div>
      <div class="sugg">${sg.map(s => `<button type="button" data-sg="${esc(s)}">${esc(s)}</button>`).join('')}</div>`; return;
  }
  const one = m => m.role === 'user' ? `<div class="msg u">${esc(m.text).replace(/\n/g, '<br>')}${(m.img || []).map(u => `<img src="${esc(u)}" alt="Attached photo">`).join('')}</div>`
    : `<div class="msg a">${m.tools?.length ? `<div class="small mute">${m.tools.map(t => esc(t)).join('<br>')}</div>` : ''}${m.text ? memory.decorate(md(m.text)) : `<span class="thinking"><span class="spin"></span>${esc(m.status || 'Thinking…')}</span>`}${m.src && !m.pending ? `<div class="srcnote">${esc(m.src)}</div>` : ''}${m.pending && m.text && m.status ? `<span class="thinking"><span class="spin"></span>${esc(m.status)}</span>` : ''}${m.note ? `<div class="small mute">${esc(m.note)}</div>` : ''}${m.mem?.length ? `<div class="learned"><b>🧠 Remembered for next time</b><ul>${m.mem.map(t => `<li>${esc(t)}</li>`).join('')}</ul><a href="#memory" class="small">See all memories</a></div>` : ''}${m.text && !m.pending ? `<div class="acts">${canSpeak ? '<button type="button" data-speak>Read aloud</button>' : ''}<button type="button" data-copy>Copy</button></div>` : ''}</div>`;
  if (lastOnly && box.lastElementChild?.classList.contains('a')) box.lastElementChild.outerHTML = one(chat[chat.length - 1]);
  else box.innerHTML = chat.map(one).join('');
  box.scrollTop = box.scrollHeight;
}

async function send(e) {
  e.preventDefault(); const text = $('#askIn').value.trim(); if (!text || ctl) return; if (!needKey()) return;
  clearTimeout(learnT);
  const files = [...$('#askPhoto').files].slice(0, 4);
  const content = [];
  for (const f of files) content.push(await ai.imageBlock(await shrinkImage(f)));
  content.push({ type: 'text', text }); const notes = appNotes(text);
  chat.push({ role: 'user', text, img: files.map(f => URL.createObjectURL(f)) });
  api.push({ role: 'user', content });
  const a = { role: 'assistant', text: '', pending: true, tools: [] }; chat.push(a);
  $('#askIn').value = ''; $('#askPhoto').value = ''; $('#askPh').textContent = ''; render();
  ctl = new AbortController(); $('#askStop').hidden = false; $('#askSend').disabled = true;
  let ok = false; const car = carOf(text), known = citesIn();
  try {
    for (const t of await notes) content.push({ type: 'text', text: t });
    const opts = { system: system(), tools: shopTools(s => { a.status = s; render(true); }, { onRemember: n => { if (n) a.mem = [...(a.mem || []), n.text]; } }), signal: ctl.signal, max_tokens: 4096, onTool: (n, i) => { a.tools.push(toolLine(n, i)); render(true); } };
    let r = await ai.runAgent({ ...opts, messages: recent(api, 24), onText: t => { a.text = t; a.status = ''; render(true); } });
    let c = verify(r.text, opened, { known });
    if ((c.unverified.length || c.credit || c.badCites) && S.manuals.some(m => m.indexed && (!car || m.vehicleId === car))) {
      // One more pass to find the page or correct the number. The first answer stays up, marked, while it looks.
      a.text = c.text; a.src = noteFor(c); a.status = 'Checking the figures against the manual…'; render(true);
      try {
        const r2 = await ai.runAgent({ ...opts, messages: [...r.messages, { role: 'user', content: fixPrompt(c, car) }] });
        if (r2.text && r2.last?.stop_reason !== 'max_tokens') { r = r2; c = verify(r2.text, opened, { known }); }
      } catch (err) { if (err.code === 'aborted') a.note = 'Stopped while checking the figures.'; else console.warn('check', err); }
    }
    r.text = c.text; a.src = noteFor(c);
    a.text = r.text; api = recent(r.messages, 40); ok = true;
    if (r.last?.stop_reason === 'max_tokens') a.note = 'The answer was cut short. Ask it to continue.';
  } catch (err) {
    a.text = err.partial || a.text || ''; a.note = err.code === 'aborted' ? 'Stopped.' : err.message; if (!a.text) a.err = true; else { const c = verify(a.text, opened, { known }); a.text = c.text; a.src = noteFor(c); }
    api.pop(); // drop the user turn that failed so the next try is clean
  }
  a.pending = false; ctl = null; $('#askStop').hidden = true; $('#askSend').disabled = !ai.hasKey(); render();
  if (ok || a.text) { await saveChat(); scheduleLearn(); }
}

/** Reopen a saved conversation where it left off. */
export async function openChat(id) {
  const c = S.chats.find(x => x.id === id); if (!c) return;
  if (chatId && chatId !== id) learnNow();
  ctl?.abort(); stopSpeaking();
  opened = []; chatId = c.id; chat = c.msgs.map(m => ({ ...m })); api = recent(c.msgs.map(m => ({ role: m.role, content: m.text })), 24);
  if (page() !== 'ask') location.hash = 'ask';
  setTimeout(() => { $('#askV').value = c.vehicleId || ''; render(); }, 0);
}
function newChat() { if (chatId) learnNow(); ctl?.abort(); chat = []; api = []; opened = []; chatId = null; stopSpeaking(); render(); }

export function init() {
  $('#msgs').addEventListener('click', e => {
    const sg = e.target.closest('[data-sg]'); if (sg) { $('#askIn').value = sg.dataset.sg; $('#askIn').focus(); return; }
    const rs = e.target.closest('[data-resume]'); if (rs) { openChat(rs.dataset.resume); return; }
    const el = e.target.closest('.msg'); if (!el) return; const m = chat[[...$('#msgs').children].indexOf(el)]; if (!m) return;
    if (e.target.closest('[data-speak]')) speak(m.text);
    if (e.target.closest('[data-copy]')) navigator.clipboard.writeText(m.text).then(() => toast('Copied'), () => toast('Could not copy'));
  });
  $('#askPhoto').addEventListener('change', e => $('#askPh').textContent = e.target.files.length ? e.target.files.length + ' photo attached' : '');
  $('#askIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#askForm').requestSubmit(); } });
  $('#askNew').onclick = newChat;
  $('#askStop').onclick = () => ctl?.abort();
  $('#askForm').addEventListener('submit', send);
  $('#askV').addEventListener('change', renderMem);
  $('#askPast').addEventListener('change', e => { if (e.target.value) openChat(e.target.value); e.target.value = ''; });
  document.addEventListener('visibilitychange', () => { if (document.hidden && learnT) learnNow(); });
  render();
}
export function enter() { render(); }
export function leave() { if (learnT) learnNow(); }
export function rerender() { if (ctl) return; if (!chat.length) render(); else renderMem(); }
/** Start a chat with a prefilled question (used by other screens). */
export function askAbout(text, vehicleId) { location.hash = 'ask'; setTimeout(() => { if (vehicleId) $('#askV').value = vehicleId; $('#askIn').value = text; $('#askIn').focus(); renderMem(); }, 0); }
export { rerender as render };
