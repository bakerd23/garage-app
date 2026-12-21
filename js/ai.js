// Claude Messages API, called straight from the browser with the user's own key.
// Streaming SSE, a real tool-use loop, image blocks, forced-tool structured output and a running cost estimate.
import { blobToBase64 } from './util.js';

export const API_URL = 'https://api.anthropic.com/v1/messages';
export const API_VERSION = '2026-10-21';
export const MODELS = {
  'claude-sonnet-5-5': { label: 'Sonnet 5.5 (balanced, default)', in: 2, out: 10 },
  'claude-opus-5-5': { label: 'Opus 5.5 (deepest analysis)', in: 4, out: 20 },
  'claude-haiku-5-5': { label: 'Haiku 5.5 (fast and cheap)', in: 0.10, out: 0.50 },
};
const KEY = 'garage-anthropic-key', USAGE = 'garage-usage', PREF = 'garage-model';
const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { } } };

export const getKey = () => ls.get(KEY) || '';
export const setKey = k => { ls.set(KEY, k ? k.trim() : null); fire(); };
export const hasKey = () => !!getKey();
export const defaultModel = () => MODELS[ls.get(PREF)] ? ls.get(PREF) : 'claude-sonnet-5-5';
export const setDefaultModel = m => ls.set(PREF, MODELS[m] ? m : null);
/** tier: 'quick' -> Haiku, 'deep' -> Opus, otherwise the user's default. */
export const modelFor = tier => tier === 'quick' ? 'claude-haiku-5-5' : tier === 'deep' ? 'claude-opus-5-5' : defaultModel();

const subs = new Set();
export const onAiChange = f => subs.add(f);
function fire() { subs.forEach(f => { try { f(); } catch { } }); }

export function usage() { try { return JSON.parse(ls.get(USAGE)) || { calls: 0, inTok: 0, outTok: 0, cost: 0, byModel: {} }; } catch { return { calls: 0, inTok: 0, outTok: 0, cost: 0, byModel: {} }; } }
export function resetUsage() { ls.set(USAGE, null); fire(); }
export function costOf(model, u) {
  const p = MODELS[model] || MODELS['claude-sonnet-5-5'];
  const inTok = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1;
  return (inTok * p.in + (u.output_tokens || 0) * p.out) / 1e6;
}
function track(model, u) {
  const s = usage(), c = costOf(model, u);
  s.calls++; s.inTok += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0); s.outTok += u.output_tokens || 0; s.cost += c;
  const m = s.byModel[model] ||= { calls: 0, cost: 0 }; m.calls++; m.cost += c; s.since ||= new Date().toISOString();
  ls.set(USAGE, JSON.stringify(s)); fire();
}

export class AiError extends Error {
  constructor(message, code, status) { super(message); this.code = code; this.status = status; }
}
function friendly(status, body) {
  const type = body?.error?.type, msg = body?.error?.message || '';
  if (status === 401 || type === 'authentication_error') return new AiError('Your Anthropic API key was rejected. Check it in Settings.', 'auth', status);
  if (status === 403 || type === 'permission_error') return new AiError('This API key is not allowed to use that model. Check your Anthropic Console.', 'permission', status);
  if (status === 429 || type === 'rate_limit_error') return new AiError('Too many requests right now (rate limit). Wait a minute and try again.', 'rate', status);
  if (status === 529 || type === 'overloaded_error') return new AiError('Claude is overloaded at the moment. Try again in a minute.', 'overloaded', status);
  if (status === 402 || /credit|billing/i.test(msg)) return new AiError('Your Anthropic account is out of credit. Add credit at console.anthropic.com.', 'billing', status);
  if (status === 413) return new AiError('That was too much to send at once. Try a smaller photo or fewer pages.', 'too_large', status);
  if (status >= 500) return new AiError('Anthropic had a server error. Try again shortly.', 'server', status);
  return new AiError(msg ? 'Claude could not do that: ' + msg : 'The request failed (' + status + ').', type || 'error', status);
}

export async function imageBlock(blob) {
  const type = /^image\/(jpeg|png|gif|webp)$/.test(blob.type) ? blob.type : 'image/jpeg';
  return { type: 'image', source: { type: 'base64', media_type: type, data: await blobToBase64(blob) } };
}

/** Parse an SSE byte stream into {event, data} objects. Exported for tests. */
export async function* sseEvents(body) {
  const reader = body.getReader(), dec = new TextDecoder(); let buf = '';
  for (; ;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      let event = 'message', data = '';
      for (const line of chunk.split(/\r?\n/)) { if (line.startsWith('event:')) event = line.slice(6).trim(); else if (line.startsWith('data:')) data += line.slice(5).trim(); }
      if (data) { try { yield { event, data: JSON.parse(data) }; } catch { } }
    }
    if (done) break;
  }
}

/**
 * One streamed Messages API call. Returns the assembled assistant message {content, stop_reason, usage, model}.
 * onText(fullTextSoFar) fires as text streams in.
 */
export async function stream({ model, system, messages, tools, tool_choice, max_tokens = 4096, signal, onText }) {
  const key = getKey(); if (!key) throw new AiError('Add your Anthropic API key in Settings to use the AI features.', 'no_key');
  model ||= defaultModel();
  const body = { model, max_tokens, stream: true, messages };
  if (system) body.system = typeof system === 'string' ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] : system;
  if (tools?.length) body.tools = tools.map(({ name, description, input_schema }) => ({ name, description, input_schema }));
  if (tool_choice) body.tool_choice = tool_choice;
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': API_VERSION, 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw new AiError('Stopped.', 'aborted');
    throw new AiError("Couldn't reach Anthropic. Check the internet connection.", 'network');
  }
  if (!res.ok) { let j = null; try { j = await res.json(); } catch { } throw friendly(res.status, j); }
  const msg = { content: [], stop_reason: null, usage: {}, model }; const partial = {};
  let text = '';
  try {
    for await (const { data } of sseEvents(res.body)) {
      switch (data.type) {
        case 'message_start': Object.assign(msg.usage, data.message?.usage || {}); msg.model = data.message?.model || model; break;
        case 'content_block_start': msg.content[data.index] = { ...data.content_block }; if (data.content_block.type === 'tool_use') partial[data.index] = ''; break;
        case 'content_block_delta': {
          const b = msg.content[data.index], d = data.delta; if (!b) break;
          if (d.type === 'text_delta') { b.text = (b.text || '') + d.text; text += d.text; onText?.(text); }
          else if (d.type === 'input_json_delta') partial[data.index] += d.partial_json;
          break;
        }
        case 'content_block_stop': if (partial[data.index] != null) { const b = msg.content[data.index]; try { b.input = partial[data.index] ? JSON.parse(partial[data.index]) : {}; } catch { b.input = {}; } delete partial[data.index]; } break;
        case 'message_delta': if (data.delta?.stop_reason) msg.stop_reason = data.delta.stop_reason; Object.assign(msg.usage, data.usage || {}); break;
        case 'error': throw friendly(data.error?.type === 'overloaded_error' ? 529 : 500, data);
      }
    }
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e?.name === 'AbortError') { const err = new AiError('Stopped.', 'aborted'); err.partial = text; throw err; }
    throw new AiError('The connection dropped while Claude was answering. Try again.', 'network');
  } finally { if (msg.usage.input_tokens != null || msg.usage.output_tokens != null) track(msg.model || model, msg.usage); }
  msg.content = msg.content.filter(Boolean);
  return msg;
}

export const textOf = msg => msg.content.filter(b => b.type === 'text').map(b => b.text).join('');

/**
 * Agent loop: stream, run requested tools locally, send tool_result blocks back, repeat until Claude is done.
 * tools: [{name, description, input_schema, run: async input => any}]
 * Returns {text, messages, last}.
 */
export async function runAgent({ model, system, messages, tools = [], max_tokens = 4096, signal, onText, onTool, maxTurns = 8 }) {
  const convo = [...messages]; let all = '', last;
  for (let turn = 0; turn < maxTurns; turn++) {
    const before = all;
    last = await stream({ model, system, messages: convo, tools, max_tokens, signal, onText: t => onText?.(before + t) });
    const t = textOf(last); all = before + t;
    convo.push({ role: 'assistant', content: last.content });
    if (last.stop_reason !== 'tool_use') break;
    const results = [];
    for (const b of last.content.filter(b => b.type === 'tool_use')) {
      const tool = tools.find(x => x.name === b.name);
      onTool?.(b.name, b.input);
      try {
        if (!tool) throw Error('Unknown tool ' + b.name);
        const r = await tool.run(b.input || {});
        results.push({ type: 'tool_result', tool_use_id: b.id, content: typeof r === 'string' ? r : JSON.stringify(r) });
      } catch (e) { results.push({ type: 'tool_result', tool_use_id: b.id, content: String(e?.message || e), is_error: true }); }
    }
    convo.push({ role: 'user', content: results });
    if (all && !/\s$/.test(all)) all += '\n\n';
  }
  return { text: all.trim(), messages: convo, last };
}

/**
 * Structured output: force Claude to call a single tool whose input_schema is the shape we want; returns its input.
 * content may be a string or an array of content blocks (text, image).
 */
export async function extract({ model, system, content, name = 'record', description = 'Record the result.', schema, max_tokens = 4096, signal }) {
  const msg = await stream({
    model, system, max_tokens, signal,
    messages: [{ role: 'user', content: typeof content === 'string' ? content : content }],
    tools: [{ name, description, input_schema: schema }], tool_choice: { type: 'tool', name },
  });
  const b = msg.content.find(x => x.type === 'tool_use' && x.name === name);
  if (!b) throw new AiError('Claude did not return a usable answer. Try again.', 'no_tool');
  if (msg.stop_reason === 'max_tokens') b.input._truncated = true;
  return b.input;
}
