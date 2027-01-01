import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// minimal browser shims for ai.js
const store = new Map();
globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const ai = await import('../../js/ai.js');

const sse = events => new Response(new ReadableStream({ start(c) { const enc = new TextEncoder(); for (const e of events) c.enqueue(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const textMsg = (text, usage = { input_tokens: 100, output_tokens: 20 }) => [
  { type: 'message_start', message: { id: 'm', model: 'claude-sonnet-5-5', content: [], usage: { input_tokens: usage.input_tokens, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'ping' },
  ...text.match(/.{1,5}/g).map(t => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })),
  { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: usage.output_tokens } }, { type: 'message_stop' }];
const toolMsg = (name, input, id = 'toolu_1') => [
  { type: 'message_start', message: { id: 'm', model: 'claude-sonnet-5-5', content: [], usage: { input_tokens: 50, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id, name, input: {} } },
  { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '' } },
  ...JSON.stringify(input).match(/.{1,7}/g).map(p => ({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: p } })),
  { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 30 } }, { type: 'message_stop' }];

let calls = [];
function mockFetch(...responses) { calls = []; globalThis.fetch = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); const r = responses.shift(); return typeof r === 'function' ? r() : r; }; }
beforeEach(() => { store.clear(); ai.setProvider('claude'); ai.setKey('sk-ant-test'); });

test('stream: request format, headers, streamed text, usage and cost tracking', async () => {
  mockFetch(sse(textMsg('Hello from Claude.')));
  let seen = '';
  const msg = await ai.stream({ system: 'sys', messages: [{ role: 'user', content: 'hi' }], onText: t => seen = t });
  assert.equal(ai.textOf(msg), 'Hello from Claude.'); assert.equal(seen, 'Hello from Claude.');
  const { url, init, body } = calls[0];
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.headers['x-api-key'], 'sk-ant-test');
  assert.equal(init.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.match(init.headers['anthropic-version'], /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(body.model, 'claude-sonnet-5-5'); assert.equal(body.stream, true); assert.ok(body.max_tokens > 0);
  assert.equal(body.system[0].text, 'sys\n\n' + ai.STYLE + '\n\n' + ai.SOURCES); // the tone and source rules ride along with every request
  assert.ok(!('temperature' in body));
  const u = ai.usage(); assert.equal(u.calls, 1); assert.equal(u.inTok, 100); assert.equal(u.outTok, 20);
  assert.ok(Math.abs(u.cost - (100 * 2 + 20 * 10) / 1e6) < 1e-12);
});
test('runAgent: executes tools and sends tool_result back', async () => {
  mockFetch(sse(toolMsg('search_manual', { query: 'oil capacity' })), sse(textMsg('It takes 6 qt [[m:abc:212]].')));
  let ran = null;
  const r = await ai.runAgent({ messages: [{ role: 'user', content: 'oil?' }], tools: [{ name: 'search_manual', description: 'd', input_schema: { type: 'object', properties: { query: { type: 'string' } } }, run: async i => { ran = i; return [{ page: 212, text: '6.0 qt' }]; } }] });
  assert.deepEqual(ran, { query: 'oil capacity' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.tools[0].name, 'search_manual'); assert.ok(!('run' in calls[0].body.tools[0]));
  const second = calls[1].body.messages;
  assert.equal(second[1].role, 'assistant'); assert.equal(second[1].content[0].type, 'tool_use');
  assert.equal(second[2].content[0].type, 'tool_result'); assert.equal(second[2].content[0].tool_use_id, 'toolu_1');
  assert.match(r.text, /6 qt/);
});
test('runAgent: tool errors are returned as is_error results', async () => {
  mockFetch(sse(toolMsg('boom', {})), sse(textMsg('Recovered.')));
  await ai.runAgent({ messages: [{ role: 'user', content: 'x' }], tools: [{ name: 'boom', description: 'd', input_schema: { type: 'object', properties: {} }, run: () => { throw Error('nope'); } }] });
  const tr = calls[1].body.messages[2].content[0]; assert.equal(tr.is_error, true); assert.equal(tr.content, 'nope');
});
test('extract: forces the tool and returns its input', async () => {
  mockFetch(sse(toolMsg('record', { a: 1, b: ['x'] })));
  const r = await ai.extract({ content: 'go', schema: { type: 'object', properties: {} } });
  assert.deepEqual(r, { a: 1, b: ['x'] }); assert.deepEqual(calls[0].body.tool_choice, { type: 'tool', name: 'record' });
});
test('errors: 401, 429, 529, in-stream overloaded, missing key, network', async () => {
  const err = (status, type) => new Response(JSON.stringify({ type: 'error', error: { type, message: 'm' } }), { status });
  for (const [s, t, code] of [[401, 'authentication_error', 'auth'], [429, 'rate_limit_error', 'rate'], [529, 'overloaded_error', 'overloaded'], [400, 'invalid_request_error', 'invalid_request_error']]) {
    mockFetch(err(s, t)); await assert.rejects(ai.stream({ messages: [] }), e => e.code === code);
  }
  mockFetch(sse([{ type: 'message_start', message: { content: [], usage: {} } }, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]));
  await assert.rejects(ai.stream({ messages: [] }), e => e.code === 'overloaded');
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(ai.stream({ messages: [] }), e => e.code === 'network');
  ai.setKey(null); await assert.rejects(ai.stream({ messages: [] }), e => e.code === 'no_key');
});
test('image blocks and model tiers', async () => {
  const b = await ai.imageBlock(new Blob([new Uint8Array([255, 216, 255])], { type: 'image/jpeg' })).catch(() => null);
  if (b) { assert.equal(b.type, 'image'); assert.equal(b.source.type, 'base64'); assert.equal(b.source.media_type, 'image/jpeg'); }
  assert.equal(ai.modelFor('quick'), 'claude-haiku-5-5'); assert.equal(ai.modelFor('deep'), 'claude-opus-5-5'); assert.equal(ai.modelFor(), 'claude-sonnet-5-5');
  assert.equal(ai.costOf('claude-opus-5-5', { input_tokens: 1e6, output_tokens: 1e6 }), 24);
});
