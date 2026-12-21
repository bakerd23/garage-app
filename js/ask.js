// Shop assistant: streaming chat with a real tool loop over the manuals, records, specs, codes and tool list.
import { S } from './db.js';
import * as ai from './ai.js';
import { md } from './md.js';
import { esc, today, shrinkImage } from './util.js';
import { describeDtc } from './dtc.js';
import { $, toast, veh, vehicles, garageName, historyFor, maintenanceFor, ownedTools, vehLine, specsText, needKey, canSpeak, speak, stopSpeaking } from './core.js';
import { searchManuals } from './manuals.js';

let chat = [], api = [], ctl = null;
const isToolResult = m => Array.isArray(m.content) && m.content.some(b => b.type === 'tool_result');
/** Keep the most recent turns, never starting on an assistant turn or a dangling tool_result. */
function recent(a, n) { a = a.slice(-n); while (a.length && (a[0].role !== 'user' || isToolResult(a[0]))) a.shift(); return a; }

function system() {
  const sel = veh($('#askV').value);
  const ml = S.manuals.map(m => `- manual id ${m.id}: "${m.title}" for ${veh(m.vehicleId)?.name || '?'}${m.indexed ? '' : ' (not searchable yet)'}`).join('\n');
  return `You are the shop assistant inside "${garageName()}", a private garage app for an engineer in his 50s who does his own repairs on the family's cars with a modest set of tools. Be a sharp, practical mentor: specific, concise and technically precise (real units, connector pins, expected readings and specs where you know them), and honest about uncertainty.
Diagnosis: ask for the symptoms, codes and conditions you need, then give a short ordered test plan, cheapest and most likely first, using tools he owns. Say when a tool would be worth buying. (For a full guided session, suggest the Diagnose tab.)
Tools: use search_manual to look things up in his uploaded owner's manuals (try 2-3 phrasings using the manual's own wording), get_spec_sheet for fluids/tires/bulbs/fuses already extracted, service_history and maintenance_status for a vehicle's records, lookup_dtc for trouble code definitions, list_tools for what he owns. Cite manual facts right after the sentence they support, exactly as [[m:MANUAL_ID:PAGE]] (for example [[m:${S.manuals[0]?.id || 'abc123'}:212]]). Never invent manual content; if the manuals don't cover it, say so and answer from general knowledge, flagged as general.
Safety: mention jack stands, battery disconnect, hot coolant, airbag circuits, fuel pressure and similar when relevant, briefly.
Format: short paragraphs, numbered steps, **bold** for key values, markdown tables for specs. No filler, no preamble.
Today: ${today()}.
Vehicles:\n${vehicles().map(v => '- ' + vehLine(v)).join('\n') || 'none yet'}
${sel ? `He is asking about "${sel.name}" (id ${sel.id}) unless he says otherwise.` : 'No vehicle selected; ask which one if it matters.'}
Manuals:\n${ml || 'none uploaded yet'}`;
}

const vid = i => { const v = veh(String(i.vehicleId || '')) || vehicles().find(x => x.name.toLowerCase() === String(i.vehicleId || '').toLowerCase()); if (!v) throw Error('Unknown vehicle id. Use one of: ' + vehicles().map(x => x.id + ' (' + x.name + ')').join(', ')); return v; };
export function shopTools(status = () => { }) {
  return [
    { name: 'search_manual', description: "Keyword search over the owner's manual PDFs he uploaded. Returns up to 6 page excerpts with manualId and page.", input_schema: { type: 'object', properties: { query: { type: 'string' }, vehicleId: { type: 'string', description: 'Limit to one vehicle (optional)' } }, required: ['query'] },
      run: async i => { status('Searching the manuals for “' + i.query + '”…'); const r = await searchManuals(String(i.query || ''), i.vehicleId ? String(i.vehicleId) : null); return r.length ? r : 'No matches. Try different words, or there may be no manual uploaded for this vehicle.'; } },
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

function render(lastOnly) {
  const box = $('#msgs');
  if (!chat.length) {
    const ns = vehicles().map(v => v.name); const [a = 'the Flex', b = 'the Escape', , , c = 'the Edge'] = ns;
    const sg = [`${a} has a check engine light with P0171. Walk me through it.`, `What oil does ${b} take, and how much?`, `Plan a front brake job on ${c}: parts, tools, torque specs.`, `What's the most common thing to go wrong on each of my cars?`];
    box.innerHTML = `<h2>What are we working on?</h2><p class="mute">Ask about a symptom, a trouble code or a job. Add a photo of a part, a leak or a warning light. The assistant searches your manuals, reads your service history and checks your tool list.</p><div class="sugg">${sg.map(s => `<button type="button" data-sg="${esc(s)}">${esc(s)}</button>`).join('')}</div>`; return;
  }
  const one = m => m.role === 'user' ? `<div class="msg u">${esc(m.text).replace(/\n/g, '<br>')}${(m.img || []).map(u => `<img src="${esc(u)}" alt="Attached photo">`).join('')}</div>`
    : `<div class="msg a">${m.tools?.length ? `<div class="small mute">${m.tools.map(t => '🔧 ' + esc(t)).join('<br>')}</div>` : ''}${m.text ? md(m.text) : `<span class="thinking"><span class="spin"></span>${esc(m.status || 'Thinking…')}</span>`}${m.note ? `<div class="small mute">${esc(m.note)}</div>` : ''}${m.text && !m.pending ? `<div class="acts">${canSpeak ? '<button type="button" data-speak>Read aloud</button>' : ''}<button type="button" data-copy>Copy</button></div>` : ''}</div>`;
  if (lastOnly && box.lastElementChild?.classList.contains('a')) box.lastElementChild.outerHTML = one(chat[chat.length - 1]);
  else box.innerHTML = chat.map(one).join('');
  box.scrollTop = box.scrollHeight;
}

async function send(e) {
  e.preventDefault(); const text = $('#askIn').value.trim(); if (!text || ctl) return; if (!needKey()) return;
  const files = [...$('#askPhoto').files].slice(0, 4);
  const content = [];
  for (const f of files) content.push(await ai.imageBlock(await shrinkImage(f)));
  content.push({ type: 'text', text });
  chat.push({ role: 'user', text, img: files.map(f => URL.createObjectURL(f)) });
  api.push({ role: 'user', content });
  const a = { role: 'assistant', text: '', pending: true, tools: [] }; chat.push(a);
  $('#askIn').value = ''; $('#askPhoto').value = ''; $('#askPh').textContent = ''; render();
  ctl = new AbortController(); $('#askStop').hidden = false; $('#askSend').disabled = true;
  try {
    const r = await ai.runAgent({
      system: system(), messages: recent(api, 24), tools: shopTools(s => { a.status = s; render(true); }), signal: ctl.signal, max_tokens: 4096,
      onText: t => { a.text = t; render(true); }, onTool: (n, i) => { a.tools.push(n.replace(/_/g, ' ') + (i?.query ? ': “' + i.query + '”' : '')); render(true); },
    });
    a.text = r.text; api = recent(r.messages, 40);
    if (r.last?.stop_reason === 'max_tokens') a.note = 'The answer was cut short. Ask it to continue.';
  } catch (err) {
    a.text = err.partial || a.text || ''; a.note = err.code === 'aborted' ? 'Stopped.' : err.message; if (!a.text) a.err = true;
    api.pop(); // drop the user turn that failed so the next try is clean
  }
  a.pending = false; ctl = null; $('#askStop').hidden = true; $('#askSend').disabled = !ai.hasKey(); render();
}

export function init() {
  $('#msgs').addEventListener('click', e => {
    const sg = e.target.closest('[data-sg]'); if (sg) { $('#askIn').value = sg.dataset.sg; $('#askIn').focus(); return; }
    const el = e.target.closest('.msg'); if (!el) return; const m = chat[[...$('#msgs').children].indexOf(el)]; if (!m) return;
    if (e.target.closest('[data-speak]')) speak(m.text);
    if (e.target.closest('[data-copy]')) navigator.clipboard.writeText(m.text).then(() => toast('Copied'), () => toast('Could not copy'));
  });
  $('#askPhoto').addEventListener('change', e => $('#askPh').textContent = e.target.files.length ? e.target.files.length + ' photo attached' : '');
  $('#askIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#askForm').requestSubmit(); } });
  $('#askNew').onclick = () => { ctl?.abort(); chat = []; api = []; stopSpeaking(); render(); };
  $('#askStop').onclick = () => ctl?.abort();
  $('#askForm').addEventListener('submit', send);
  render();
}
export function enter() { if (!chat.length) render(); }
/** Start a chat with a prefilled question (used by other screens). */
export function askAbout(text, vehicleId) { location.hash = 'ask'; setTimeout(() => { if (vehicleId) $('#askV').value = vehicleId; $('#askIn').value = text; $('#askIn').focus(); }, 0); }
