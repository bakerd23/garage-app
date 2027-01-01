// Setup guide: what can go into the garage, why each part helps the AI, and how much is in so far.
// Nothing here is required up front; every step stays open so things can be added as they come to mind.
import { S } from './db.js';
import { $, vehicles } from './core.js';
import { esc } from './util.js';

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** The guide's steps with live counts. Exported for tests. */
export function steps() {
  const vs = vehicles(), n = vs.length || 1;
  const noMiles = vs.filter(v => !v.mileage), noVin = vs.filter(v => !v.vin);
  const svc = S.services.length, carsWithSvc = new Set(S.services.map(s => s.vehicleId)).size;
  const tools = S.tools.filter(t => t.kind !== 'want').length;
  const rem = S.reminders.filter(r => r.lastDate || r.lastMiles != null), remAll = S.reminders.length;
  const notes = S.notes.filter(x => x.source?.kind === 'you').length, allNotes = S.notes.length;
  const logs = S.logs.length, mans = S.manuals.length;
  const firstCar = (noMiles[0] || noVin[0] || vs[0])?.id;
  return [
    { id: 'cars', icon: '🚗', title: 'Car details',
      why: 'Current mileage matters most: it is how the app knows what maintenance is due. The VIN pins down the exact engine and trim, so specs and parts answers are for your car and not a close cousin.',
      ideas: ['Odometer reading (update it now and then, or just mention it when logging work)', 'VIN: snap the sticker in the driver\'s door jamb with the camera button and it fills itself in', 'Engine, if the AI should not have to guess'],
      done: vs.length - noMiles.length, of: vs.length,
      stat: noMiles.length ? `Mileage set on ${vs.length - noMiles.length} of ${vs.length} cars` : `Mileage set on all ${vs.length} cars${noVin.length ? `; ${plural(noVin.length, 'VIN')} still missing` : ''}`,
      acts: [firstCar ? { href: `#car-${firstCar}~profile`, label: noMiles.length ? `Add ${vs.find(v => v.id === firstCar)?.name}'s mileage` : 'Open a car' } : { href: '#garage', label: 'Open the garage' }] },
    { id: 'history', icon: '🔧', title: 'Past repairs and maintenance',
      why: 'The history is what lets the AI say "the plugs were done 40,000 miles ago" or "that sensor was replaced last spring, so look elsewhere." Rough dates and mileage are fine.',
      ideas: ['Oil changes, brakes, tires, batteries, belts, fluids', 'Bigger repairs and what fixed them, including the ones that didn\'t work', 'Shop visits: snap the invoice and it fills in the entry', 'One sentence is enough: "Rear pads on Arnold around 85k, spring 2025"'],
      done: carsWithSvc, of: vs.length,
      stat: svc ? `${plural(svc, 'entry', 'entries')} across ${plural(carsWithSvc, 'car')}` : 'Nothing logged yet',
      acts: [{ href: '#log', label: 'Log past work' }] },
    { id: 'tools', icon: '🧰', title: 'Tools on hand',
      why: 'Test plans and job plans only use tools that are on this list, and say so when a job needs something that isn\'t. Add tools as you come across them; a photo of an open drawer works.',
      ideas: ['Meters and testers (multimeter, test light, vacuum or fuel pressure gauge, compression tester)', 'Torque wrenches and their ranges', 'Specialty tools (pullers, spring compressors, scan tools)', 'A wishlist, so the AI can tell when a tool would pay for itself'],
      done: Math.min(tools, 12), of: 12,
      stat: tools ? `${plural(tools, 'tool')} listed` : 'No tools listed yet',
      acts: [{ href: '#tools', label: 'Add tools' }] },
    { id: 'schedule', icon: '📅', title: 'When things were last done',
      why: 'Each car\'s maintenance schedule comes from its owner\'s manual. Telling it when each item was last done turns the schedule into real due dates and reminders. Logging work fills these in automatically.',
      ideas: ['Last oil change, air filter, coolant, transmission fluid, spark plugs', 'Skip anything unknown; it will ask again when it matters'],
      done: rem.length, of: remAll || n,
      stat: remAll ? `${rem.length} of ${remAll} schedule items have a last-done date` : 'Schedules appear once the manuals have been read',
      acts: [{ href: vs[0] ? `#car-${vs[0].id}` : '#garage', label: 'Open a car\'s schedule' }] },
    { id: 'memory', icon: '🧠', title: 'Things the AI should know',
      why: 'Anything that doesn\'t fit a log entry: quirks, ongoing problems, what a previous shop said. The AI reads these before every answer. It also writes its own memories from conversations, and they can be corrected here.',
      ideas: ['"Zorro idles rough when cold, only in winter"', '"Golfball burns about a quart between changes"', '"Spare set of brake pads for Arnold on the shelf"', 'Aftermarket parts or modifications'],
      done: allNotes, of: Math.max(allNotes, 6),
      stat: allNotes ? `${plural(allNotes, 'memory', 'memories')} on file${notes ? `, ${notes} added by hand` : ''}` : 'Nothing remembered yet',
      acts: [{ href: '#memory', label: 'Tell it something' }] },
    { id: 'forscan', icon: '📈', title: 'A baseline FORScan log',
      why: 'A short log of each car running well (idle, then a gentle drive) gives later logs something to compare against, so the AI can say what changed rather than guess what\'s normal.',
      ideas: ['Use "What should I record?" on the FORScan page for the list of channels', 'Save the log to the car so it shows up in trends'],
      done: new Set(S.logs.map(l => l.vehicleId)).size, of: vs.length,
      stat: logs ? `${plural(logs, 'log')} saved` : 'No logs saved yet',
      acts: [{ href: '#forscan', label: 'Open FORScan' }] },
    { id: 'manuals', icon: '📖', title: 'Owner\'s manuals',
      why: 'Already loaded for every car. Other PDFs can be added too, like a parts diagram, and so can a shop manual as a PDF or a zip of web pages. The assistant looks in the shop manual first for repairs.',
      ideas: [],
      done: mans, of: Math.max(mans, vs.length),
      stat: mans ? `${plural(mans, 'manual')} on file` : 'Downloading…',
      acts: [{ href: '#manuals', label: 'Open manuals' }] },
  ];
}

/** Steps with something in them, and the next one worth doing, for the garage card. */
export function progress() {
  const st = steps(), started = st.filter(s => s.done > 0).length;
  const next = st.find(s => s.done === 0) || st.find(s => s.done < s.of);
  return { started, total: st.length, next };
}

export function render() {
  $('#guideList').innerHTML = steps().map(s => `<div class="gstep" id="g-${s.id}">
    <span class="gi" aria-hidden="true">${s.icon}</span>
    <div><h3>${esc(s.title)}</h3>
      <div class="small gstat${s.done ? '' : ' none'}">${esc(s.stat)}</div>
      <p class="small">${esc(s.why)}</p>
      ${s.ideas.length ? `<ul class="small mute">${s.ideas.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
    </div>
    <div class="gact">${s.acts.map(a => `<a class="btn" href="${esc(a.href)}">${esc(a.label)}</a>`).join('')}</div>
  </div>`).join('');
}

export function renderCard() {
  const p = progress();
  $('#guideCardN').textContent = `${p.started} of ${p.total}`;
  $('#guideCardTxt').textContent = p.next ? `What history, tools and notes can go in, and why. Add things whenever you remember them. Next idea: ${p.next.title.toLowerCase()}.` : 'Everything has something in it. Keep adding as you go.';
}
