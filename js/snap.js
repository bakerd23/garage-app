// Snap and identify: one photo -> the AI identifies it (part, leak, warning light, tire, receipt, VIN plate, odometer...)
// and proposes where to file it. Each proposal is applied with one tap.
import * as db from './db.js';
import { S } from './db.js';
import * as ai from './ai.js';
import { md } from './md.js';
import { esc, today, uid, shrinkImage, num } from './util.js';
import { decodeVin } from './vin.js';
import { $, toast, veh, vehicles, thinking, aiErrText, needKey, vehLine } from './core.js';

let photo = null, photoId = null, actions = [];
const SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['part', 'leak', 'warning_light', 'tire', 'receipt', 'vin_plate', 'odometer', 'fuse_box', 'engine_bay', 'damage', 'other'] },
    title: { type: 'string', description: 'What it is, in a few words' },
    explanation: { type: 'string', description: 'Markdown, under 120 words: what it is, what it means, what to do next' },
    urgency: { type: 'string', enum: ['info', 'soon', 'urgent', 'stop driving'] },
    vehicleId: { type: ['string', 'null'], description: 'Which of his vehicles this is, if identifiable or selected' },
    actions: {
      type: 'array', description: 'Ways to file this in the app. Only propose actions supported by what is visible.',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['log_entry', 'set_vin', 'set_tire_size', 'set_mileage', 'add_spec', 'add_tool'] },
          label: { type: 'string', description: 'Button text, e.g. "Save VIN to Arnold"' },
          vin: { type: 'string' }, tireSize: { type: 'string' }, mileage: { type: 'number' },
          specGroup: { type: 'string' }, specName: { type: 'string' }, specValue: { type: 'string' }, toolName: { type: 'string' },
          entry: { type: 'object', properties: { title: { type: 'string' }, date: { type: ['string', 'null'] }, mileage: { type: ['number', 'null'] }, category: { type: 'string', enum: ['Maintenance', 'Repair', 'Diagnosis', 'Upgrade', 'Inspection'] }, parts: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, pn: { type: 'string' }, cost: { type: ['number', 'null'] } }, required: ['name'] } }, cost: { type: ['number', 'null'] }, notes: { type: 'string' } } },
        },
        required: ['type', 'label'],
      },
    },
  },
  required: ['kind', 'title', 'explanation', 'urgency', 'actions'],
};

export function openSnap() { $('#snapOut').innerHTML = ''; $('#snapImg').hidden = true; photo = null; $('#snap').showModal(); }

async function identify() {
  const out = $('#snapOut'); if (!photo || !needKey(out)) return;
  out.innerHTML = thinking(ai.name() + ' is looking at the photo…');
  const sel = veh($('#snapV').value);
  try {
    const r = await ai.extract({
      system: 'You are an expert mechanic looking at a photo a home mechanic just took in his garage. Identify it precisely (read any text, part numbers, tire sidewall codes like 235/60R18 and DOT dates, VINs, odometer readings, receipt line items). Then propose how to file it in his garage app.',
      content: [await ai.imageBlock(photo), { type: 'text', text: `Today is ${today()}.\nHis vehicles:\n${vehicles().map(v => '- ' + vehLine(v)).join('\n')}\n${sel ? `He selected "${sel.name}" (id ${sel.id}).` : 'No vehicle selected; infer it if the photo makes it clear, otherwise use null.'}\n${$('#snapNote').value.trim() ? 'His note: ' + $('#snapNote').value.trim() : ''}\nFor a receipt, propose a log_entry with parts and costs. For a VIN plate, propose set_vin with the exact 17 characters. For a tire, propose set_tire_size (and mention the DOT date age). For an odometer, set_mileage. For a fuse box diagram or a spec label (e.g. coolant type, A/C refrigerant label, tire placard pressures), add_spec. For a tool, add_tool.` }],
      name: 'identify_photo', description: 'Identification and filing proposals', schema: SCHEMA, max_tokens: 2500,
    });
    actions = r.actions || []; const v = veh(r.vehicleId) || sel;
    const uc = { info: '', soon: 'warn', urgent: 'bad', 'stop driving': 'bad' }[r.urgency] ?? '';
    out.innerHTML = `<div class="proposal"><div class="k">${esc(r.kind.replace(/_/g, ' '))}${v ? ' · ' + esc(v.name) : ''}</div><h3 style="margin:4px 0">${esc(r.title)} ${r.urgency !== 'info' ? `<span class="chip ${uc}">${esc(r.urgency)}</span>` : ''}</h3>${md(r.explanation)}
      ${actions.length ? '<div class="row" style="margin-top:8px">' + actions.map((a, i) => `<button class="${i ? '' : 'pri'}" data-act="${i}">${esc(a.label)}</button>`).join('') + '</div>' : ''}
      <div class="row" style="margin-top:8px"><button class="ghost" data-ask>Ask the shop assistant about it</button></div></div>`;
    out.dataset.vid = v?.id || '';
  } catch (e) { out.innerHTML = `<span class="mute">${esc(aiErrText(e))}</span>`; }
}

async function apply(a, btn) {
  const vid = $('#snapOut').dataset.vid || $('#snapV').value, v = veh(vid);
  const need = () => { if (!v) { toast('Pick the vehicle first (top of this box), then tap again.'); return false; } return true; };
  try {
    if (a.type === 'set_vin') { if (!need()) return; const r = decodeVin(a.vin); const patch = { vin: r.vin }; if (r.valid && !v.year) patch.year = r.year; await db.update('vehicles', v.id, patch); toast(`VIN saved to ${v.name}${r.valid ? ' (check digit OK' + (patch.year ? ', year set to ' + r.year : '') + ')' : ' (check digit did not verify; double-check it)'}`); }
    else if (a.type === 'set_tire_size') { if (!need()) return; await db.update('vehicles', v.id, { tire: a.tireSize }); toast('Tire size saved to ' + v.name); }
    else if (a.type === 'set_mileage') { if (!need()) return; await db.update('vehicles', v.id, { mileage: num(a.mileage), mileageDate: today() }); toast('Mileage updated for ' + v.name); }
    else if (a.type === 'add_spec') { if (!need()) return; const { addSpec } = await import('./app.js'); await addSpec(v.id, a.specGroup || 'Other', { name: a.specName || 'Spec', value: a.specValue || '', note: 'From a photo' }); toast('Added to ' + v.name + "'s spec sheet"); }
    else if (a.type === 'add_tool') { await db.put('tools', { id: uid(), name: a.toolName || a.label, kind: 'own', notes: 'Added from a photo' }); toast('Added to your tools'); }
    else if (a.type === 'log_entry') {
      if (!need()) return; const e = a.entry || {}; const { saveService } = await import('./app.js');
      photoId ||= await db.putBlob(photo, 'snap.jpg');
      await saveService({ id: uid(), vehicleId: v.id, date: e.date || today(), mileage: e.mileage ?? null, category: e.category || 'Repair', title: e.title || a.label, parts: e.parts || [], cost: e.cost ?? ((e.parts || []).reduce((x, p) => x + (p.cost || 0), 0) || null), notes: e.notes || '', photoIds: [photoId], via: 'Snap' });
      toast('Logged to ' + v.name);
    }
    btn.disabled = true; btn.textContent = '✓ ' + btn.textContent;
  } catch (e) { toast(e.message || 'Could not save'); }
}

export function init() {
  $('#snapX').onclick = () => $('#snap').close();
  $('#snapFile').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; photo = await shrinkImage(f); photoId = null; const img = $('#snapImg'); img.src = URL.createObjectURL(photo); img.hidden = false; identify(); });
  $('#snapOut').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (b) apply(actions[+b.dataset.act], b);
    if (e.target.closest('[data-ask]')) { $('#snap').close(); location.hash = 'ask'; $('#askIn').value = 'About the photo I just took (' + ($('#snapOut h3')?.textContent || '').trim() + '): '; $('#askIn').focus(); }
  });
}
export function _set(p) { photo = p; }
