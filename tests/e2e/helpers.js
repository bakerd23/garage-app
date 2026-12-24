// Shared e2e helpers: app boot, Claude API mock (SSE), a tiny PDF generator and console-error capture.
import { expect } from '@playwright/test';

export async function boot(page, { key = false, hash = '', provider = 'claude', autoManuals = false } = {}) {
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  if (process.env.DEBUG_HTTP) page.on('response', async r => { if (r.status() >= 400) console.log('HTTP', r.status(), r.url(), (await r.text().catch(() => '')).slice(0, 300)); });
  // Tests never reach the real AI services: the Gemini model list is answered locally from the start, and any
  // AI request a test didn't mock fails the test. mockAI/mockClaude registered later take precedence.
  await page.route(/generativelanguage\.googleapis\.com|api\.anthropic\.com/, route => {
    const u = route.request().url();
    if (/\/v1beta\/models(\?.*)?$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: GEMINI_TEST_MODELS.map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) }) });
    errors.push('Unmocked AI request: ' + u); return route.abort();
  });
  await page.addInitScript(([k, p, am]) => {
    if (sessionStorage.getItem('booted')) return; sessionStorage.setItem('booted', '1'); // set up once; let later reloads keep what the test changed
    localStorage.setItem('garage-toured', '1');
    if (!am) localStorage.setItem('garage-auto-manuals', 'off'); // the official-manual download is tested on its own, with mocks
    if (k && p === 'claude') { localStorage.setItem('garage-ai-provider', 'claude'); localStorage.setItem('garage-anthropic-key', 'sk-ant-test-key'); }
    if (k && p === 'gemini') { localStorage.setItem('garage-ai-provider', 'gemini'); localStorage.setItem('garage-gemini-key', 'AIzaSyE2E_TEST_KEY_0123456789abcdefghijk'); }
  }, [key, provider, autoManuals]);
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
/* ---------- Gemini API mock (bridge) ----------
 * Speaks Gemini's real wire format (models list, streamGenerateContent SSE, function calls with thought
 * signatures), but lets the tests keep one handler: each Gemini request is translated into the Anthropic-shaped
 * body the handlers already inspect, and their Anthropic-shaped answers are turned back into Gemini chunks.
 * Like the real API, a request that drops a function call's thought signature is rejected with a 400.
 */
export const GEMINI_TEST_KEY = 'AIzaSyE2E_TEST_KEY_0123456789abcdefghijk';
export const GEMINI_TEST_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-pro-preview', 'gemini-3.8-live', 'text-embedding-005'];
const tierName = m => /pro/.test(m) ? 'claude-opus-5-5' : /lite/.test(m) ? 'claude-haiku-5-5' : 'claude-sonnet-5-5';
function parseClaudeSse(s) {
  const out = { text: '', tools: [], error: null }; const partial = {};
  for (const chunk of String(s).split(/\n\n/)) {
    const line = chunk.split('\n').find(l => l.startsWith('data:')); if (!line) continue;
    const d = JSON.parse(line.slice(5));
    if (d.type === 'content_block_start' && d.content_block.type === 'tool_use') { partial[d.index] = ''; out.tools.push({ index: d.index, name: d.content_block.name }); }
    if (d.type === 'content_block_delta' && d.delta.type === 'text_delta') out.text += d.delta.text;
    if (d.type === 'content_block_delta' && d.delta.type === 'input_json_delta') partial[d.index] += d.delta.partial_json;
    if (d.type === 'error') out.error = d.error;
  }
  for (const t of out.tools) t.args = partial[t.index] ? JSON.parse(partial[t.index]) : {};
  return out;
}
function geminiToClaudeBody(g, model) {
  let n = 0; const ids = [];
  const messages = (g.contents || []).map(c => ({
    role: c.role === 'model' ? 'assistant' : 'user',
    content: c.parts.filter(p => !p.thought).map(p => {
      if (p.functionCall) { const id = 'toolu_g' + (++n); ids.push(id); return { type: 'tool_use', id, name: p.functionCall.name, input: p.functionCall.args || {} }; }
      if (p.functionResponse) { const r = p.functionResponse.response || {}; const v = 'result' in r ? r.result : 'error' in r ? r.error : r; return { type: 'tool_result', tool_use_id: ids.shift(), content: typeof v === 'string' ? v : JSON.stringify(v), ...('error' in r ? { is_error: true } : {}) }; }
      if (p.inlineData) return { type: 'image', source: { type: 'base64', media_type: p.inlineData.mimeType, data: p.inlineData.data } };
      if (typeof p.text === 'string' && p.text) return { type: 'text', text: p.text };
      return null;
    }).filter(Boolean),
  }));
  const fcc = g.toolConfig?.functionCallingConfig;
  return {
    model: tierName(model), max_tokens: g.generationConfig?.maxOutputTokens || 4096, stream: true, messages,
    ...(g.systemInstruction ? { system: [{ type: 'text', text: g.systemInstruction.parts.map(p => p.text).join('\n') }] } : {}),
    ...(g.tools ? { tools: g.tools[0].functionDeclarations.map(d => ({ name: d.name, description: d.description, input_schema: d.parametersJsonSchema || d.parameters })) } : {}),
    ...(fcc?.mode === 'ANY' && fcc.allowedFunctionNames?.length === 1 ? { tool_choice: { type: 'tool', name: fcc.allowedFunctionNames[0] } } : {}),
    _geminiModel: model,
  };
}
const gData = o => `data: ${JSON.stringify(o)}\r\n\r\n`;
function geminiSse({ text = '', tools = [], error = null }, model, sigs) {
  let out = '';
  for (const t of text.match(/[\s\S]{1,14}/g) || []) out += gData({ candidates: [{ content: { role: 'model', parts: [{ text: t }] }, index: 0 }], modelVersion: model });
  if (error) return out + gData({ error: { code: 503, message: error.message || 'Overloaded', status: 'UNAVAILABLE' } });
  const parts = tools.map((t, i) => { const p = { functionCall: { name: t.name, args: t.args } }; if (i === 0) { const s = 'SIG_E2E_' + Math.random().toString(36).slice(2, 10); sigs.add(s); p.thoughtSignature = s; } return p; });
  out += gData({ candidates: [{ content: { role: 'model', parts: parts.length ? parts : [{ text: '' }] }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40, thoughtsTokenCount: 15, totalTokenCount: 175 }, modelVersion: model });
  return out;
}
const geminiError = (status, error, message) => {
  if (status === 401) return { status: 400, body: { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }] } } };
  if (status === 429) return { status: 429, body: { error: { code: 429, message: 'You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, per day', status: 'RESOURCE_EXHAUSTED' } } };
  if (status === 529) return { status: 503, body: { error: { code: 503, message: 'The model is overloaded.', status: 'UNAVAILABLE' } } };
  return { status, body: { error: { code: status, message: message || error || 'error', status: 'INTERNAL' } } };
};

/** Mock both AI providers with one handler (see mockClaude for the handler contract). */
export async function mockAI(page, handler) {
  const requests = await mockClaude(page, handler);
  const sigs = new Set();
  await page.route(/generativelanguage\.googleapis\.com\/v1beta\/models(\?.*)?$/, async route => {
    expect(route.request().headers()['x-goog-api-key']).toBe(GEMINI_TEST_KEY);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: GEMINI_TEST_MODELS.map(n => ({ name: 'models/' + n, supportedGenerationMethods: /embed/.test(n) ? ['embedContent'] : ['generateContent', 'countTokens'] })) }) });
  });
  await page.route(/generativelanguage\.googleapis\.com\/v1beta\/models\/[^/]+:streamGenerateContent/, async route => {
    const req = route.request(), url = req.url(), g = req.postDataJSON(), h = req.headers();
    const model = decodeURIComponent(url.match(/models\/([^:]+):/)[1]);
    expect(h['x-goog-api-key']).toBe(GEMINI_TEST_KEY); expect(url).toContain('alt=sse'); expect(url).not.toContain(GEMINI_TEST_KEY);
    expect(GEMINI_TEST_MODELS).toContain(model); expect(model).not.toMatch(/live|embed/);
    expect(Array.isArray(g.contents)).toBe(true);
    for (const c of g.contents) { expect(['user', 'model']).toContain(c.role); expect(c.parts.length).toBeGreaterThan(0); }
    for (const d of g.tools?.[0]?.functionDeclarations || []) { expect(d.name).toMatch(/^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/); expect((d.parametersJsonSchema || d.parameters)?.type).toBe('object'); }
    // the real API rejects a function call turn whose first call lost its thought signature
    for (const c of g.contents.filter(c => c.role === 'model')) {
      const first = c.parts.find(p => p.functionCall);
      if (first && !sigs.has(first.thoughtSignature) && first.thoughtSignature !== 'skip_thought_signature_validator')
        return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 400, message: `Function call is missing a thought_signature in functionCall parts.`, status: 'INVALID_ARGUMENT' } }) });
    }
    const body = geminiToClaudeBody(g, model);
    requests.push({ body, headers: h, gemini: g });
    const r = await handler(body, requests.length);
    if (r?.status) { const e = geminiError(r.status, r.error, r.message); return route.fulfill({ status: e.status, contentType: 'application/json', body: JSON.stringify(e.body) }); }
    const parsed = typeof r === 'string' ? { text: r, tools: [] } : parseClaudeSse(r.sse);
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: geminiSse(parsed, model, sigs) });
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

/** Memory tests count from an empty memory: removes the built-in Ford schedule notes a new garage starts with. */
export async function withoutFordNotes(page) {
  await page.evaluate(async () => { const { db, S } = window.__garage; for (const n of S.notes.filter(n => n.source?.kind === 'ford')) await db.del('notes', n.id); });
}
