// Guided tour: on first open, walks through every part of the app, spotlighting the real controls on each page.
// Replay it any time from About or Settings.
import { S } from './db.js';
import { $, vehicles, garageName, locked, setterName } from './core.js';
import { esc } from './util.js';
import * as ai from './ai.js';

const DONE = 'garage-toured';
const steps = () => {
  const ns = vehicles().map(v => v.name), cars = ns.length > 1 ? ns.slice(0, -1).join(', ') + ' and ' + ns[ns.length - 1] : ns[0] || 'your cars';
  const from = S.settings.giftFrom;
  return [
    { title: `Welcome to ${garageName()}`, text: `A two-minute tour of what this app does. Tap <b>Next</b> to walk through it, or skip it. It only shows this once; replay it any time from Settings or the About page.${from ? `<br><span class="mute">Set up for you by ${esc(from)}.</span>` : ''}` },
    { view: 'garage', sel: '#cars', title: 'Every car has its own page', text: `${esc(cars)} are already set up. Tap a car for its maintenance schedule, a spec sheet read out of its owner's manual (oil, capacities, tire pressures, bulbs, with page numbers), its full history and an AI forecast of what's likely to wear out next.` },
    { view: 'garage', sel: '#memCard', title: 'It remembers', text: `Most AI chatbots forget everything when you close them. This one doesn't. Every conversation, repair, diagnosis and FORScan review is saved on this phone, and the AI writes down what matters (readings, parts, what was ruled out, what you planned). It reads those memories before every answer, so you never explain a car's story twice.` },
    { view: 'garage', sel: '#brief', title: 'A daily briefing', text: `Each day the AI looks over every car's schedule, history and open problems and tells you what matters this week, plus a seasonal tip.` },
    { view: 'garage', sel: '#fab', title: 'Snap anything', text: `Photograph a part, a leak, a warning light, a tire sidewall, a receipt or the VIN sticker. The AI identifies it and files it in the right place: the VIN goes on the car, a receipt becomes a log entry.` },
    { view: 'ask', sel: '#v-ask .chat', title: 'The shop assistant', text: `Ask anything, by typing or with the <b>Speak</b> button. It searches the owner's manuals and links the exact page, reads each car's history and your tool list, looks at photos, and remembers past conversations. Try "What did we decide about Zorro's idle?"` },
    { view: 'diagnose', sel: '#wbStart', title: 'Diagnose a problem step by step', text: `Describe the symptom or codes. The AI gives one test at a time using tools you own, with the exact reading a healthy car should show. You enter what you measured (or snap the meter), and the list of likely causes re-ranks until it's confident.` },
    { view: 'job', sel: '#jobForm', title: 'Hands-free jobs', text: `Name a job and the AI plans it: parts, tools, torque specs from the manual, and steps. Hands-free mode reads each step aloud and listens for "next", "repeat" or "what's the torque?", so you can keep your gloves on. Finishing logs the job.` },
    { view: 'forscan', sel: '#fsCanvas', title: 'FORScan logs', text: `Export a data log from FORScan as CSV and open it here. Drag to zoom, plot any channel or a calculated one, and see fuel trims mapped by RPM and load. Automatic checks run offline; the AI reads the whole log, points to what's wrong, and compares before and after a repair.` },
    { view: 'forscan', sel: '#fsPlan', title: 'Not sure what to record?', text: `Describe the problem and the AI tells you which FORScan PIDs to log and how to drive the car to catch it.` },
    { view: 'live', sel: '#v-live .conn', title: 'Live engine data', text: `With a Bluetooth or USB ELM327 adapter, see live gauges and let the AI co-pilot call out anything odd. It reads and explains trouble codes too. The simulator shows how it works without a car.` },
    { view: 'sound', sel: '#sndRec', title: 'Engine sound analyzer', text: `Hold the phone near a noise. It draws the sound and matches each peak to engine speed, which helps tell a lifter tick from a pulley or an exhaust leak. The AI explains what it hears.` },
    { view: 'manuals', sel: '#manList', title: 'Owner\'s manuals', text: `The owner's manual for every car is here, every page searchable. The assistant uses them to answer and cites the page; yellow page links open the manual right there.` },
    { view: 'log', sel: '#qfText', title: 'Logging work takes one sentence', text: `Say what you did ("front pads on Zorro at 98,450, Motorcraft pads $64") or snap the receipt, and the AI fills in the entry. Logged work updates the maintenance schedule.` },
    { view: 'memory', sel: '#memAdd', title: 'See and edit what it knows', text: `The Memory page lists everything it remembers about each car and where each memory came from. Tell it something to remember, fix anything it got wrong, or search every past conversation and repair.` },
    { view: 'guide', sel: '#guideList', title: 'Setup guide', text: `This page shows what can go into the app (past repairs, tools, car details, things the AI should know) and how much is in so far. Nothing has to be entered today: add things as you remember them, and the AI uses whatever is here. It's on the garage page any time.` },
    { title: 'That\'s the tour', text: `${ai.hasKey() ? 'The AI is switched on and ready.' : locked() ? `The AI isn't switched on yet. Ask ${esc(setterName())} to send the setup link again.` : 'Add an AI key in Settings to switch on the AI features.'} A good first try: open the shop assistant and ask about a car. Replay this tour any time from Settings or the About page.` },
  ];
};

let i = 0, list = [], els = null, onKey = null, onMove = null;
function build() {
  if (els) return els;
  const root = document.createElement('div'); root.id = 'tour'; root.hidden = true;
  root.innerHTML = `<div class="tour-hole" id="tourHole"></div><div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tourT"><div class="small mute" id="tourN"></div><h3 id="tourT"></h3><p id="tourX"></p><div class="row"><button type="button" class="ghost" id="tourSkip">Skip tour</button><span style="flex:1"></span><button type="button" id="tourBack">Back</button><button type="button" class="pri" id="tourNext">Next</button></div></div>`;
  document.body.appendChild(root);
  els = { root, hole: root.querySelector('#tourHole'), card: root.querySelector('.tour-card') };
  root.querySelector('#tourSkip').onclick = () => end();
  root.querySelector('#tourBack').onclick = () => go(i - 1);
  root.querySelector('#tourNext').onclick = () => i >= list.length - 1 ? end() : go(i + 1);
  return els;
}
function place() {
  const s = list[i]; if (!s || !els) return;
  const t = s.sel && document.querySelector(s.sel), card = els.card, hole = els.hole, narrow = innerWidth < 720;
  const r = t && t.getClientRects().length ? t.getBoundingClientRect() : null;
  if (!r) { hole.style.cssText = `left:50%;top:40%;width:0;height:0`; card.classList.add('center'); card.style.cssText = ''; return; }
  card.classList.remove('center');
  const p = 8, top = Math.max(4, r.top - p), left = Math.max(4, r.left - p), w = Math.min(innerWidth - 8, r.width + 2 * p), h = Math.min(innerHeight - 8, r.height + 2 * p);
  hole.style.cssText = `left:${left}px;top:${top}px;width:${w}px;height:${h}px`;
  if (narrow) { card.style.cssText = top + h / 2 > innerHeight * .55 ? 'top:12px;bottom:auto' : 'bottom:12px;top:auto'; return; }
  const cw = Math.min(420, innerWidth - 24), ch = card.offsetHeight || 220;
  let y, x = Math.min(Math.max(12, left), innerWidth - cw - 12);
  if (top + h + 12 + ch < innerHeight) y = top + h + 12;
  else if (top - ch - 12 > 0) y = top - ch - 12;
  else { // too tall for above or below: beside it, or in the corner it covers least
    y = Math.min(Math.max(12, top + 12), innerHeight - ch - 12);
    if (left - cw - 16 > 0) x = left - cw - 16; else if (left + w + cw + 16 < innerWidth) x = left + w + 16; else { x = innerWidth - cw - 12; y = innerHeight - ch - 12; }
  }
  card.style.cssText = `left:${x}px;top:${Math.max(12, y)}px;width:${cw}px`;
}
function go(n) {
  i = Math.max(0, Math.min(list.length - 1, n)); const s = list[i];
  if (s.view && location.hash.slice(1) !== s.view) location.hash = s.view;
  els.root.querySelector('#tourN').textContent = `${i + 1} of ${list.length}`;
  els.root.querySelector('#tourT').textContent = s.title;
  els.root.querySelector('#tourX').innerHTML = s.text;
  els.root.querySelector('#tourBack').hidden = i === 0;
  els.root.querySelector('#tourNext').textContent = i === 0 ? 'Start the tour' : i === list.length - 1 ? 'Done' : 'Next';
  els.root.querySelector('#tourSkip').hidden = i === list.length - 1;
  // Wait for the page to switch, then bring the control into view and spotlight it.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const t = s.sel && document.querySelector(s.sel);
    if (t && t.getClientRects().length) { const r = t.getBoundingClientRect(); if (r.top < 70 || r.bottom > innerHeight - 40) t.scrollIntoView({ block: r.height > innerHeight * .6 ? 'start' : 'center', behavior: 'instant' }); }
    place(); els.root.querySelector('#tourNext').focus({ preventScroll: true });
  }));
}
export function startTour() {
  build(); list = steps(); els.root.hidden = false; document.body.classList.add('touring');
  onKey = e => { if (e.key === 'Escape') end(); else if (e.key === 'ArrowRight') els.root.querySelector('#tourNext').click(); else if (e.key === 'ArrowLeft' && i > 0) go(i - 1); };
  onMove = () => place();
  addEventListener('keydown', onKey); addEventListener('resize', onMove); addEventListener('scroll', onMove, true);
  go(0);
}
export function end() {
  if (!els) return; els.root.hidden = true; document.body.classList.remove('touring');
  removeEventListener('keydown', onKey); removeEventListener('resize', onMove); removeEventListener('scroll', onMove, true);
  try { localStorage.setItem(DONE, '1'); } catch { }
  if (location.hash.slice(1) !== 'garage') location.hash = 'garage';
}
export const isTouring = () => !!els && !els.root.hidden;
/** First open only: show the tour (not on links that skip it, and not twice). */
export function maybeTour() {
  let seen = false; try { seen = localStorage.getItem(DONE) === '1'; } catch { }
  if (seen || /[?&]notour/.test(location.search)) return;
  startTour();
}
