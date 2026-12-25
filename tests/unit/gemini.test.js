import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// minimal browser shims for ai.js
const store = new Map();
globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const ai = await import('../../js/ai.js');

const KEY = 'AIzaSyTEST_KEY_0123456789abcdefghijklmn';
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-pro-preview', 'gemini-3.8-live', 'text-embedding-005', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash'];

/** An SSE Response made of GenerateContentResponse chunks. */
const sse = chunks => new Response(new ReadableStream({ start(c) { const enc = new TextEncoder(); for (const x of chunks) c.enqueue(enc.encode(`data: ${JSON.stringify(x)}\r\n\r\n`)); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const um = (p = 100, c = 20, t = 5) => ({ promptTokenCount: p, candidatesTokenCount: c, thoughtsTokenCount: t, totalTokenCount: p + c + t });
const textChunks = (text, model = 'gemini-3.8-flash') => {
  const parts = text.match(/[\s\S]{1,6}/g);
  return parts.map((t, i) => ({ candidates: [{ content: { role: 'model', parts: [{ text: t }] }, ...(i === parts.length - 1 ? { finishReason: 'STOP' } : {}) }], modelVersion: model, ...(i === parts.length - 1 ? { usageMetadata: um() } : {}) }));
};
const callChunks = (calls, { sig = 'SIG_abc123', text = '' } = {}) => [
  ...(text ? [{ candidates: [{ content: { role: 'model', parts: [{ text }] } }] }] : []),
  { candidates: [{ content: { role: 'model', parts: calls.map((c, i) => ({ functionCall: { name: c.name, args: c.args, ...(c.id ? { id: c.id } : {}) }, ...(i === 0 && sig ? { thoughtSignature: sig } : {}) })) }, finishReason: 'STOP' }], usageMetadata: um(80, 30, 40) },
];
const gErr = (status, statusText, message, details) => new Response(JSON.stringify({ error: { code: status, message, status: statusText, ...(details ? { details } : {}) } }), { status, headers: { 'content-type': 'application/json' } });

let calls = [];
/** Routes the models list to `list`, and each generate call to the next queued response. */
function mockFetch(list, ...responses) {
  calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith(BASE + '/models?')) { calls.push({ url: u, init, kind: 'list' }); return typeof list === 'function' ? list() : new Response(JSON.stringify({ models: list.map(n => ({ name: 'models/' + n, supportedGenerationMethods: /embed/.test(n) ? ['embedContent'] : ['generateContent', 'countTokens'] })) }), { status: 200 }); }
    calls.push({ url: u, init, body: JSON.parse(init.body), model: decodeURIComponent(u.match(/models\/([^:]+):/)[1]), kind: 'gen' });
    const r = responses.shift(); if (!r) throw new Error('unexpected extra request to ' + u);
    return typeof r === 'function' ? r() : r;
  };
}
const gen = () => calls.filter(c => c.kind === 'gen');
beforeEach(() => { store.clear(); ai._busy.clear(); ai.setProvider('gemini'); ai.setKey(KEY); });

test('default provider is Gemini and model tiers map to Gemini chains', () => {
  store.clear(); assert.equal(ai.provider(), 'gemini'); assert.equal(ai.name(), 'Gemini');
  assert.equal(ai.modelFor('quick'), 'gemini:quick'); assert.equal(ai.modelFor('deep'), 'gemini:deep'); assert.equal(ai.modelFor(), 'gemini:default');
  ai.setProvider('claude'); assert.equal(ai.name(), 'Claude'); assert.equal(ai.modelFor('quick'), 'claude-haiku-5-5');
  ai.setProvider('gemini');
  assert.equal(ai.hasKey(), false); ai.setKey(KEY); assert.equal(ai.hasKey(), true);
  assert.equal(ai.getKey('claude'), ''); // keys are kept per provider
});

test('rankGemini: text models only, stable before preview, newest first, tier orders', () => {
  const r = ai.rankGemini([...MODELS, 'gemini-3.6-flash', 'gemini-3.6-flash-preview-09-2026', 'gemini-2.0-flash-001', 'gemini-flash-latest', 'gemini-3.8-flash-image']);
  assert.deepEqual(r.default.slice(0, 4), ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-2.5-flash', 'gemini-2.0-flash-001']);
  assert.equal(r.quick[0], 'gemini-3.5-flash-lite');
  // 3.1 pro is older than 3.8 flash, so deep starts with the newest flash
  assert.equal(r.deep[0], 'gemini-3.8-flash');
  assert.equal(ai.rankGemini(['gemini-4-pro', 'gemini-3.8-flash']).deep[0], 'gemini-4-pro');
  assert.equal(ai.rankGemini(['gemini-2.5-pro', 'gemini-3.8-flash']).deep[0], 'gemini-3.8-flash');
  assert.ok(ai.PROVIDERS.gemini.keyRe.test('AQ.Ab0TESTKEY_fake-key.0123456789abcdefghijklmnop'));
  assert.ok(ai.PROVIDERS.gemini.keyRe.test(KEY));
  for (const id of [...r.default, ...r.quick, ...r.deep]) assert.doesNotMatch(id, /live|tts|embed|image/);
  assert.ok(r.default.length <= 6);
});

test('toGeminiBody: system, images, tools as JSON Schema, forced tool, thinking headroom', () => {
  const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] };
  const b = ai.toGeminiBody({
    system: 'Be brief.', max_tokens: 1000, tools: [{ name: 'record', description: 'd', input_schema: schema }], tool_choice: { type: 'tool', name: 'record' },
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'What is this?' }] }],
  });
  assert.deepEqual(b.systemInstruction, { parts: [{ text: 'Be brief.' }] });
  assert.deepEqual(b.contents, [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }, { text: 'What is this?' }] }]);
  assert.deepEqual(b.tools, [{ functionDeclarations: [{ name: 'record', description: 'd', parametersJsonSchema: schema }] }]);
  assert.deepEqual(b.toolConfig, { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['record'] } });
  assert.equal(b.generationConfig.maxOutputTokens, 1000 + 8192);
  assert.ok(!('temperature' in b.generationConfig));
  const legacy = ai.toGeminiBody({ messages: [], tools: [{ name: 'x', description: 'd', input_schema: { type: 'object', properties: { n: { type: ['number', 'null'] }, k: { type: 'string', enum: ['a', 'b'] } }, additionalProperties: false } }] }, { legacySchema: true });
  assert.deepEqual(legacy.tools[0].functionDeclarations[0].parameters, { type: 'object', properties: { n: { type: 'number', nullable: true }, k: { type: 'string', enum: ['a', 'b'] } } });
});

test('toGeminiBody: tool history becomes functionCall/functionResponse with matching names and ids', () => {
  const b = ai.toGeminiBody({
    messages: [
      { role: 'user', content: 'oil?' },
      { role: 'assistant', content: [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 'toolu_1', name: 'search_manual', input: { query: 'oil' } }, { type: 'tool_use', id: 'toolu_2', name: 'service_history', input: { vehicleId: 'v1' }, _gid: 'fc-2' }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '[{"page":212}]' }, { type: 'tool_result', tool_use_id: 'toolu_2', content: 'boom', is_error: true }] },
    ],
  });
  const [u, m, r] = b.contents;
  assert.equal(u.role, 'user'); assert.equal(m.role, 'model'); assert.equal(r.role, 'user');
  assert.deepEqual(m.parts[1].functionCall, { name: 'search_manual', args: { query: 'oil' } });
  assert.equal(m.parts[1].thoughtSignature, 'skip_thought_signature_validator'); // non-Gemini history gets the documented placeholder
  assert.ok(!m.parts[2].thoughtSignature); assert.equal(m.parts[2].functionCall.id, 'fc-2');
  assert.deepEqual(r.parts[0].functionResponse, { name: 'search_manual', response: { result: [{ page: 212 }] } });
  assert.deepEqual(r.parts[1].functionResponse, { name: 'service_history', response: { error: 'boom' }, id: 'fc-2' });
});

test('stream: URL, key header, streamed text, model version, usage counted as free', async () => {
  mockFetch(MODELS, sse(textChunks('Hello from Gemini.')));
  let seen = '';
  const msg = await ai.stream({ system: 'sys', messages: [{ role: 'user', content: 'hi' }], onText: t => seen = t });
  assert.equal(ai.textOf(msg), 'Hello from Gemini.'); assert.equal(seen, 'Hello from Gemini.');
  assert.equal(msg.stop_reason, 'end_turn');
  const c = gen()[0];
  assert.equal(c.url, `${BASE}/models/gemini-3.8-flash:streamGenerateContent?alt=sse`);
  assert.equal(c.init.headers['x-goog-api-key'], KEY); assert.equal(c.init.method, 'POST');
  assert.ok(!c.url.includes(KEY), 'key never goes in the URL');
  assert.deepEqual(c.body.contents, [{ role: 'user', parts: [{ text: 'hi' }] }]);
  const u = ai.usage(); assert.equal(u.calls, 1); assert.equal(u.today.calls, 1); assert.equal(u.inTok, 100); assert.equal(u.outTok, 25); assert.equal(u.cost, 0);
  // model list is cached: a second call doesn't fetch it again
  mockFetch(() => { throw new Error('should be cached'); }, sse(textChunks('Again.')));
  await ai.stream({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(calls.filter(c => c.kind === 'list').length, 0);
});

test('runAgent: executes tools and echoes Gemini parts back exactly, thought signature included', async () => {
  mockFetch(MODELS, sse(callChunks([{ name: 'search_manual', args: { query: 'oil capacity' } }], { text: 'Let me check. ' })), sse(textChunks('It takes 6 qt [[m:abc:212]].')));
  let ran = null;
  const r = await ai.runAgent({ messages: [{ role: 'user', content: 'oil?' }], tools: [{ name: 'search_manual', description: 'd', input_schema: { type: 'object', properties: { query: { type: 'string' } } }, run: async i => { ran = i; return [{ page: 212, text: '6.0 qt' }]; } }] });
  assert.deepEqual(ran, { query: 'oil capacity' });
  assert.equal(gen().length, 2);
  const second = gen()[1].body.contents;
  assert.equal(second[1].role, 'model');
  assert.deepEqual(second[1].parts, [{ text: 'Let me check. ' }, { functionCall: { name: 'search_manual', args: { query: 'oil capacity' } }, thoughtSignature: 'SIG_abc123' }]);
  assert.deepEqual(second[2], { role: 'user', parts: [{ functionResponse: { name: 'search_manual', response: { result: [{ page: 212, text: '6.0 qt' }] } } }] });
  assert.match(r.text, /Let me check\.[\s\S]*6 qt/);
  assert.equal(r.messages[1].content.find(b => b.type === 'tool_use').name, 'search_manual');
});

test('runAgent: parallel calls keep one signature and send all responses after the calls, with ids', async () => {
  mockFetch(MODELS, sse(callChunks([{ name: 'a', args: {}, id: 'id-a' }, { name: 'b', args: { x: 1 }, id: 'id-b' }])), sse(textChunks('Done.')));
  await ai.runAgent({ messages: [{ role: 'user', content: 'go' }], tools: ['a', 'b'].map(n => ({ name: n, description: n, input_schema: { type: 'object', properties: {} }, run: () => ({ ok: n }) })) });
  const [, model, resp] = gen()[1].body.contents;
  assert.equal(model.parts[0].thoughtSignature, 'SIG_abc123'); assert.ok(!model.parts[1].thoughtSignature);
  assert.deepEqual(resp.parts.map(p => [p.functionResponse.name, p.functionResponse.id]), [['a', 'id-a'], ['b', 'id-b']]);
});

test('extract: forced function call returns its args', async () => {
  mockFetch(MODELS, sse(callChunks([{ name: 'log_entry', args: { title: 'Brakes', cost: 64 } }])));
  const r = await ai.extract({ content: 'did brakes', name: 'log_entry', schema: { type: 'object', properties: {} } });
  assert.deepEqual(r, { title: 'Brakes', cost: 64 });
  assert.deepEqual(gen()[0].body.toolConfig.functionCallingConfig, { mode: 'ANY', allowedFunctionNames: ['log_entry'] });
});

test('quick and deep tiers start on the right model; an explicit pick goes first', async () => {
  mockFetch(MODELS, sse(textChunks('q')), sse(textChunks('d')));
  await ai.stream({ model: ai.modelFor('quick'), messages: [{ role: 'user', content: 'x' }] });
  await ai.stream({ model: ai.modelFor('deep'), messages: [{ role: 'user', content: 'x' }] });
  assert.equal(gen()[0].model, 'gemini-3.5-flash-lite'); assert.equal(gen()[1].model, 'gemini-3.8-flash');
  ai.setDefaultModel('gemini-2.5-flash'); assert.equal(ai.modelFor(), 'gemini-2.5-flash');
  mockFetch(MODELS, sse(textChunks('p')));
  await ai.stream({ model: ai.modelFor(), messages: [{ role: 'user', content: 'x' }] });
  assert.equal(gen()[0].model, 'gemini-2.5-flash');
});

test('fallback: a model out of daily quota is skipped for the day; minute limits wait and retry', async () => {
  const daily = () => gErr(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 20', [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '50000s' }]);
  mockFetch(MODELS, daily, sse(textChunks('From the next model.')));
  const msg = await ai.stream({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(ai.textOf(msg), 'From the next model.');
  assert.deepEqual(gen().map(c => c.model), ['gemini-3.8-flash', 'gemini-2.5-flash']);
  assert.deepEqual(ai.exhaustedToday(), ['gemini-3.8-flash']);
  // next request skips the exhausted model straight away
  mockFetch(MODELS, sse(textChunks('ok')));
  await ai.stream({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(gen()[0].model, 'gemini-2.5-flash');
  // per-minute limit with a short retry delay: waits and retries the same model
  const minute = () => gErr(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded for metric: requests per minute', [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '0.05s' }]);
  mockFetch(MODELS, minute, sse(textChunks('after waiting')));
  const t0 = Date.now(); const m2 = await ai.stream({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(ai.textOf(m2), 'after waiting'); assert.deepEqual(gen().map(c => c.model), ['gemini-2.5-flash', 'gemini-2.5-flash']); assert.ok(Date.now() - t0 >= 50);
});

test('all free models used up: a friendly quota error, no endless retries', async () => {
  const daily = () => gErr(429, 'RESOURCE_EXHAUSTED', 'limit: 0, per day', null);
  mockFetch(MODELS, daily, daily, daily);
  await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'quota' && /resets overnight/.test(e.message));
  assert.equal(gen().length, 3);
  mockFetch(MODELS);
  await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'quota');
  assert.equal(gen().length, 0, 'no requests once everything is known to be exhausted');
});

test('unavailable model or overload moves on; schema rejection retries with the older format', async () => {
  mockFetch(MODELS, gErr(404, 'NOT_FOUND', 'models/gemini-3.8-flash is not found for API version v1beta'), gErr(503, 'UNAVAILABLE', 'The model is overloaded.'), sse(textChunks('third time lucky')));
  const msg = await ai.stream({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(ai.textOf(msg), 'third time lucky');
  const answered = gen()[2].model, overloaded = gen()[1].model;
  // the overloaded model goes to the back of the line for the next question
  mockFetch(MODELS, sse(textChunks('quick')));
  await ai.stream({ messages: [{ role: 'user', content: 'y' }] });
  assert.equal(gen()[0].model, answered); assert.notEqual(gen()[0].model, overloaded);
  ai._busy.clear();
  store.clear(); ai.setProvider('gemini'); ai.setKey(KEY);
  mockFetch(MODELS, gErr(400, 'INVALID_ARGUMENT', 'Invalid JSON payload received. Unknown name "parametersJsonSchema" at \'tools[0].function_declarations[0]\''), sse(callChunks([{ name: 'record', args: { a: 1 } }])));
  const r = await ai.extract({ content: 'x', schema: { type: 'object', properties: { a: { type: 'number' } } } });
  assert.deepEqual(r, { a: 1 });
  assert.ok(gen()[0].body.tools[0].functionDeclarations[0].parametersJsonSchema);
  assert.ok(gen()[1].body.tools[0].functionDeclarations[0].parameters);
  assert.equal(gen()[1].model, gen()[0].model, 'same model, just the older schema format');
});

test('errors: bad key, permission, region, blocked prompt, in-stream error, network, missing key', async () => {
  mockFetch(MODELS, gErr(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }]));
  await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'auth' && /AI Studio key/.test(e.message));
  // a bad key is reported straight from the model list too
  mockFetch(() => gErr(400, 'INVALID_ARGUMENT', 'API key not valid.'));
  store.delete('garage-gemini-models');
  await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'auth');
  mockFetch(MODELS, gErr(403, 'PERMISSION_DENIED', 'Method doesn\'t allow unregistered callers.'));
  await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'permission');
  mockFetch(MODELS, gErr(400, 'FAILED_PRECONDITION', 'User location is not supported for the API use.'));
  await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'region');
  mockFetch(MODELS, sse([{ promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: um(10, 0, 0) }]));
  await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'blocked');
  mockFetch(MODELS, sse([...textChunks('Part').slice(0, 1), { error: { code: 503, message: 'overloaded', status: 'UNAVAILABLE' } }]));
  await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'overloaded' && e.partial === 'Part');
  mockFetch(MODELS, sse([{ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'MAX_TOKENS' }], usageMetadata: um(10, 0, 500) }]));
  await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'empty' && /ran out of room/.test(e.message));
  globalThis.fetch = async u => { if (String(u).includes('/models?')) return new Response(JSON.stringify({ models: [] }), { status: 200 }); throw new TypeError('Failed to fetch'); };
  await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'network');
  ai.setKey(null); await assert.rejects(ai.stream({ messages: [] }), e => e.code === 'no_key' && /free Google AI Studio key/.test(e.message));
});

test('thought-only and signature-only parts stay hidden but are echoed', async () => {
  mockFetch(MODELS, sse([
    { candidates: [{ content: { role: 'model', parts: [{ text: 'planning…', thought: true }] } }] },
    { candidates: [{ content: { role: 'model', parts: [{ text: 'Answer' }] } }] },
    { candidates: [{ content: { role: 'model', parts: [{ text: '', thoughtSignature: 'S2' }] }, finishReason: 'STOP' }], usageMetadata: um() },
  ]));
  const msg = await ai.stream({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(ai.textOf(msg), 'Answer');
  assert.deepEqual(msg._gparts, [{ text: 'planning…', thought: true }, { text: 'Answer' }, { text: '', thoughtSignature: 'S2' }]);
  const echo = ai.toGeminiBody({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: msg.content, _gparts: msg._gparts }, { role: 'user', content: 'more' }] });
  assert.deepEqual(echo.contents[1].parts, msg._gparts);
});

test('Claude requests never carry Gemini-only fields when a chat switches provider', async () => {
  ai.setProvider('claude'); ai.setKey('sk-ant-test');
  let body;
  globalThis.fetch = async (u, init) => { body = JSON.parse(init.body); return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":1}}}\n\nevent: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n')); c.close(); } }), { status: 200 }); };
  await ai.stream({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: [{ type: 'tool_use', id: 'gcall_1', name: 't', input: {}, _gid: 'g' }], _gparts: [{ functionCall: { name: 't' } }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'gcall_1', content: 'r' }] }] });
  assert.ok(!('_gparts' in body.messages[1])); assert.ok(!('_gid' in body.messages[1].content[0]));
  assert.equal(ai.usage().cost > 0, true);
});

test('quotaDay uses the Pacific calendar', () => {
  assert.equal(ai.quotaDay(new Date('2026-12-21T07:30:00Z')), '2026-12-20'); // 11:30 pm PST
  assert.equal(ai.quotaDay(new Date('2026-12-21T08:30:00Z')), '2026-12-21');
});

test('a model that stalls is given up on after a while and the next one answers', async () => {
  const was = ai._timing.attemptMs; ai._timing.attemptMs = 60;
  try {
    const hang = init => new Response(new ReadableStream({ start(c) { init.signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError'))); } }), { status: 200 });
    mockFetch(MODELS, () => hang(calls.at(-1).init), sse(textChunks('from the next model')));
    const msg = await ai.stream({ messages: [{ role: 'user', content: 'x' }] });
    assert.equal(ai.textOf(msg), 'from the next model');
    assert.notEqual(gen()[1].model, gen()[0].model);
    // Every model stalling ends in a plain message, not an endless spinner.
    ai._busy.clear();
    mockFetch(MODELS, ...Array.from({ length: 12 }, () => () => hang(calls.at(-1).init)));
    await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'y' }] }), e => e.code === 'timeout' && /took too long/.test(e.message));
  } finally { ai._timing.attemptMs = was; }
});

test('an overloaded model that never starts answering is skipped quickly; if all are slow the first is asked again for longer', async () => {
  const was = { ...ai._timing }; Object.assign(ai._timing, { firstMs: 40, heavyMs: 40, againMs: 2000 }); ai._busy.clear();
  const silent = () => new Promise((_, rej) => calls.at(-1).init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
  try {
    mockFetch(MODELS, silent, sse(textChunks('quick one')));
    assert.equal(ai.textOf(await ai.stream({ messages: [{ role: 'user', content: 'x' }] })), 'quick one'); assert.notEqual(gen()[1].model, gen()[0].model);
    ai._busy.clear(); mockFetch(MODELS, sse(textChunks('ok'))); await ai.stream({ messages: [{ role: 'user', content: 'x' }] });
    const n = (await ai.geminiModels()).length; let asked = 0, answered = false; ai._busy.clear();
    mockFetch(MODELS, ...Array.from({ length: n + 3 }, () => () => { asked++; const m = calls.at(-1).url; if (calls.filter(c => c.url === m).length === 2) { answered = true; return sse(textChunks('slow but fine')); } return silent(); }));
    assert.equal(ai.textOf(await ai.stream({ messages: [{ role: 'user', content: 'x' }] })), 'slow but fine'); assert.ok(answered && asked > 2);
    // A connection that fails at once is still reported as a connection problem.
    ai._busy.clear(); mockFetch(MODELS, () => { throw new TypeError('Load failed'); });
    await assert.rejects(ai.stream({ messages: [{ role: 'user', content: 'x' }] }), e => e.code === 'network');
  } finally { Object.assign(ai._timing, was); ai._busy.clear(); }
});

test('every request carries the tone rules: no nicknames like "Chief", no cheerleading', async () => {
  mockFetch(MODELS, sse(textChunks('ok')), sse(textChunks('ok')));
  await ai.stream({ system: 'You are the shop assistant.', messages: [{ role: 'user', content: 'x' }] });
  await ai.stream({ messages: [{ role: 'user', content: 'y' }] });
  const sys = gen().map(c => c.body.systemInstruction.parts[0].text);
  assert.match(sys[0], /^You are the shop assistant\.\n\nTone for everything you write/);
  assert.match(sys[1], /Never address him with a nickname[\s\S]*"Chief"/);
});
