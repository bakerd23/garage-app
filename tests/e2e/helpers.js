// Shared e2e helpers: app boot, Claude API mock (SSE), a tiny PDF generator and console-error capture.
import { expect } from '@playwright/test';

export async function boot(page, { key = false, hash = '' } = {}) {
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(k => { localStorage.setItem('garage-welcomed', '1'); if (k) localStorage.setItem('garage-anthropic-key', 'sk-ant-test-key'); }, key);
  await page.goto('/#' + (hash || (key ? 'settings' : 'garage')));
  await page.waitForFunction(() => window.__garage?.ready && window.__garage.S.ready);
  return errors;
}

/* ---------- Claude API mock ---------- */
const ev = e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
const start = (n = 120) => ({ type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, usage: { input_tokens: n, output_tokens: 1 } } });
export function sseText(text) {
  return [start(), { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'ping' },
    ...(text.match(/[\s\S]{1,12}/g) || []).map(t => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })),
    { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 40 } }, { type: 'message_stop' }].map(ev).join('');
}
export function sseTool(name, input, { id = 'toolu_' + Math.random().toString(36).slice(2, 8), text = '' } = {}) {
  const blocks = []; let i = 0;
  if (text) blocks.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text } }, { type: 'content_block_stop', index: i++ });
  const json = JSON.stringify(input);
  blocks.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id, name, input: {} } },
    ...(json.match(/[\s\S]{1,20}/g) || []).map(p => ({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: p } })),
    { type: 'content_block_stop', index: i });
  return [start(), ...blocks, { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 60 } }, { type: 'message_stop' }].map(ev).join('');
}
/**
 * Route api.anthropic.com. handler(body, n) returns {sse} | {status, error} | string (text reply).
 * Every request is checked for the real API's required shape.
 */
export async function mockClaude(page, handler) {
  const requests = [];
  await page.route('https://api.anthropic.com/v1/messages', async route => {
    const req = route.request(), body = req.postDataJSON(), h = req.headers();
    requests.push({ body, headers: h });
    expect(h['x-api-key']).toBe('sk-ant-test-key');
    expect(h['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(h['anthropic-version']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.model).toMatch(/^claude-(sonnet|opus|haiku)-5-5$/);
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.stream).toBe(true);
    expect(Array.isArray(body.messages)).toBe(true);
    for (const t of body.tools || []) { expect(t.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/); expect(t.input_schema?.type).toBe('object'); }
    const r = await handler(body, requests.length);
    if (r?.status) return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify({ type: 'error', error: { type: r.error || 'api_error', message: r.message || 'error' } }) });
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: typeof r === 'string' ? sseText(r) : r.sse });
  });
  return requests;
}
export const lastUserText = body => { const m = body.messages[body.messages.length - 1]; return typeof m.content === 'string' ? m.content : m.content.filter(b => b.type === 'text').map(b => b.text).join(' '); };
export const forced = body => body.tool_choice?.type === 'tool' ? body.tool_choice.name : null;

/* ---------- tiny PDF generator ---------- */
export function makePdf(pages) {
  const objs = []; const add = s => { objs.push(s); return objs.length; };
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pagesId = objs.length + 1 + pages.length * 2 + 0; // computed after
  const kids = [];
  const contentIds = [];
  for (const lines of pages) {
    const stream = 'BT /F1 12 Tf 50 740 Td 16 TL ' + lines.map(l => `(${l.replace(/[()\\]/g, '\\$&')}) '`).join(' ') + ' ET';
    contentIds.push(add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`));
  }
  const pagesObj = objs.length + pages.length + 1;
  for (const c of contentIds) kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${c} 0 R >>`));
  add(`<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`);
  const catalog = add(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${x}\n%%EOF`;
  void pagesId;
  return Buffer.from(out, 'latin1');
}
export const MANUAL_PAGES = [
  ['2018 Flex Owner Manual', 'Introduction', 'Read this manual carefully.'],
  ['Tire Pressure', 'Recommended cold tire pressure 35 psi front and rear.', 'Tire size 235/60R18 103H.', 'Wheel lug nut torque 150 lb-ft.'],
  ['Capacities and Specifications', 'Engine oil capacity 6.0 quarts with filter.', 'Engine oil specification SAE 5W-20 Motorcraft WSS-M2C945-A.', 'Engine coolant Motorcraft Orange 12.4 quarts.'],
  ['Bulb Specification Chart', 'Headlamp low beam H11.', 'Stop and tail lamp 3157K.'],
  ['Fuse Panel', 'Fuse 12 20A Cigar lighter power point.', 'Fuse 7 15A Wipers.'],
  ['Scheduled Maintenance', 'Replace engine air filter every 30,000 miles.', 'Rotate tires every 7,500 miles.', 'Change engine oil and filter every 7,500 miles or 6 months.'],
];
export const TINY_JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
export const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
