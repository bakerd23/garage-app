// AI for the garage app, called straight from the browser with the user's own key.
// Two providers behind one interface:
//   - Google Gemini (default, free tier): generateContent over SSE, function calling with thought signatures
//     echoed back exactly, automatic model discovery, and fallback to the next free model when one runs out.
//   - Anthropic Claude: Messages API over SSE.
// Callers always speak the Anthropic message shape ({role, content: string | blocks}); Gemini requests and
// responses are translated here, so every feature works the same on either provider.
import { blobToBase64 } from './util.js';

const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { } } };

/* ---------- providers, keys, models ---------- */
export const PROVIDERS = {
  gemini: { label: 'Google Gemini (free)', name: 'Gemini', company: 'Google', keyHint: 'AIza...', keyRe: /^(AIza[0-9A-Za-z_-]{30,}|AQ\.[0-9A-Za-z_.-]{30,})$/, keyUrl: 'https://aistudio.google.com/apikey', keySite: 'aistudio.google.com' },
  claude: { label: 'Anthropic Claude (paid)', name: 'Claude', company: 'Anthropic', keyHint: 'sk-ant-...', keyRe: /^sk-ant-/, keyUrl: 'https://console.anthropic.com/settings/keys', keySite: 'console.anthropic.com' },
};
const PROV = 'garage-ai-provider', KEYS = { claude: 'garage-anthropic-key', gemini: 'garage-gemini-key' };
const USAGE = 'garage-usage', PREF = 'garage-model', GPREF = 'garage-gemini-model';
const GMODELS = 'garage-gemini-models', GEXH = 'garage-gemini-exhausted', GLEGACY = 'garage-gemini-legacy-schema';

export const provider = () => PROVIDERS[ls.get(PROV)] ? ls.get(PROV) : 'gemini';
export const setProvider = p => { ls.set(PROV, PROVIDERS[p] ? p : null); fire(); };
/** The display name of the AI in use ("Gemini" or "Claude"). */
export const name = () => PROVIDERS[provider()].name;
export const getKey = (p = provider()) => ls.get(KEYS[p]) || '';
export const setKey = (k, p = provider()) => { ls.set(KEYS[p], k ? k.trim() : null); if (p === 'gemini') { ls.set(GMODELS, null); ls.set(GEXH, null); } fire(); };
export const hasKey = () => !!getKey();

export const MODELS = {
  'claude-sonnet-5-5': { label: 'Sonnet 5.5 (balanced, default)', in: 2, out: 10 },
  'claude-opus-5-5': { label: 'Opus 5.5 (deepest analysis)', in: 4, out: 20 },
  'claude-haiku-5-5': { label: 'Haiku 5.5 (fast and cheap)', in: 0.10, out: 0.50 },
};
export const defaultModel = () => provider() === 'gemini' ? (ls.get(GPREF) || 'auto') : (MODELS[ls.get(PREF)] ? ls.get(PREF) : 'claude-sonnet-5-5');
export const setDefaultModel = m => provider() === 'gemini' ? ls.set(GPREF, m && m !== 'auto' ? m : null) : ls.set(PREF, MODELS[m] ? m : null);
/** tier: 'quick' (cheap and fast), 'deep' (most capable), otherwise the user's default. */
export function modelFor(tier) {
  if (provider() === 'gemini') { const pick = ls.get(GPREF); return pick && !tier ? pick : 'gemini:' + (tier || 'default'); }
  return tier === 'quick' ? 'claude-haiku-5-5' : tier === 'deep' ? 'claude-opus-5-5' : defaultModel();
}

const subs = new Set();
export const onAiChange = f => subs.add(f);
function fire() { subs.forEach(f => { try { f(); } catch { } }); }

/* ---------- usage ---------- */
/** Gemini's free quotas reset at midnight Pacific time, so "today" is counted on that clock. */
export const quotaDay = (d = new Date()) => { try { return d.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }); } catch { return d.toISOString().slice(0, 10); } };
const blank = () => ({ calls: 0, inTok: 0, outTok: 0, cost: 0, byModel: {}, today: { day: quotaDay(), calls: 0 } });
export function usage() {
  let s; try { s = JSON.parse(ls.get(USAGE)); } catch { }
  s = s && typeof s === 'object' ? { ...blank(), ...s } : blank();
  if (s.today?.day !== quotaDay()) s.today = { day: quotaDay(), calls: 0 };
  return s;
}
export function resetUsage() { ls.set(USAGE, null); fire(); }
const isGeminiModel = m => /^gemini|^gemma|^models\//.test(String(m || ''));
export function costOf(model, u) {
  if (isGeminiModel(model)) return 0; // free tier
  const p = MODELS[model] || MODELS['claude-sonnet-5-5'];
  const inTok = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1;
  return (inTok * p.in + (u.output_tokens || 0) * p.out) / 1e6;
}
function track(model, u) {
  const s = usage(), c = costOf(model, u);
  s.calls++; s.today.calls++; s.inTok += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0); s.outTok += u.output_tokens || 0; s.cost += c;
  const m = s.byModel[model] ||= { calls: 0, cost: 0 }; m.calls++; m.cost += c; s.since ||= new Date().toISOString();
  ls.set(USAGE, JSON.stringify(s)); fire();
}

/* ---------- errors ---------- */
export class AiError extends Error {
  constructor(message, code, status) { super(lockedText(message, code)); this.code = code; this.status = status; }
}
/** On his phone the settings are hidden, so messages that point to Settings point to the person who set it up instead. */
function lockedText(message, code) {
  let locked = false; try { locked = localStorage.getItem('garage-locked') === '1'; } catch { }
  if (!locked || !/Settings/.test(message)) return message;
  return code === 'quota' ? message.replace(/ If .*$/, '') : "The AI isn't working on this device right now. Ask whoever set up the app to send the setup link again.";
}
function claudeFriendly(status, body) {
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
/** Map a Gemini error response to a friendly AiError. Exported for tests. */
export function geminiFriendly(status, body) {
  const e = body?.error || {}, msg = String(e.message || ''), st = e.status || '', det = JSON.stringify(e.details || '');
  if (/API key not valid|API_KEY_INVALID|API key expired/i.test(msg + det)) return new AiError('Your Google AI Studio key was rejected. Check it in Settings.', 'auth', status);
  if (status === 429 || st === 'RESOURCE_EXHAUSTED') {
    const m = /"retryDelay":"(\d+(?:\.\d+)?)s"/.exec(det) || /retry in (\d+(?:\.\d+)?)\s*s/i.exec(msg);
    const err = new AiError('Gemini\'s free allowance is used up for the moment.', 'rate', 429);
    err.retryMs = m ? Math.ceil(+m[1] * 1000) : null;
    err.daily = /per.?day|PerDay|daily|limit: ?0\b/i.test(msg + det);
    return err;
  }
  if (/location is not supported|not available in your (country|region)/i.test(msg)) return new AiError('Google doesn\'t offer the free Gemini API where you are. Switch to Claude in Settings.', 'region', status);
  if (status === 403 || st === 'PERMISSION_DENIED') return new AiError('This Gemini key isn\'t allowed to do that. Make a key at aistudio.google.com/apikey and paste it in Settings.', 'permission', status);
  if (status === 404 || st === 'NOT_FOUND' || /is not found|not supported for (generateContent|streamGenerateContent)|no longer available/i.test(msg)) return new AiError('That Gemini model isn\'t available to this key.', 'model_unavailable', status);
  if (status === 400 && /parametersJsonSchema|parameters_json_schema|Unknown name "?parameters/i.test(msg)) return new AiError('Gemini rejected the tool format.', 'schema', status);
  if (status === 400 && /max_?output_?tokens/i.test(msg)) return new AiError('Gemini rejected the answer length.', 'max_tokens_param', status);
  if (status === 413 || /request payload size exceeds|too large/i.test(msg)) return new AiError('That was too much to send at once. Try a smaller photo or fewer pages.', 'too_large', status);
  if (status === 503 || st === 'UNAVAILABLE') return new AiError('Gemini is overloaded at the moment. Try again in a minute.', 'overloaded', status);
  if (status >= 500) return new AiError('Google had a server error. Try again shortly.', 'server', status);
  return new AiError(msg ? 'Gemini could not do that: ' + msg : 'The request failed (' + status + ').', 'error', status);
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
      if (data && data !== '[DONE]') { try { yield { event, data: JSON.parse(data) }; } catch { } }
    }
    if (done) { if (buf.trim().startsWith('data:')) { try { yield { event: 'message', data: JSON.parse(buf.trim().slice(5).trim()) }; } catch { } } break; }
  }
}
const sleep = (ms, signal) => new Promise((res, rej) => { const t = setTimeout(res, ms); signal?.addEventListener('abort', () => { clearTimeout(t); rej(new AiError('Stopped.', 'aborted')); }, { once: true }); });

/**
 * One streamed model call. Returns the assembled assistant message {content, stop_reason, usage, model}
 * in Anthropic shape (Gemini replies also carry _gparts, the raw parts to echo back next turn).
 * onText(fullTextSoFar) fires as text streams in.
 */
/** Tone rules sent with every request, whatever the feature: he wants plain answers, no chumminess. */
export const STYLE = 'Tone for everything you write: Rob is an engineer who wants plain, direct answers. Never address him with a nickname or term of address (no "Chief", "boss", "buddy", "champ", "pal", "my friend", "sir"), and do not use his name. No greetings, no sign-offs, no exclamation marks, no flattery or cheerleading ("Great question", "You\'ve got this", "Happy wrenching"). Start with the answer. Sound like an experienced colleague in the shop: natural, plain sentences, not clipped or robotic. If he just says thanks, a short normal reply is fine ("Anytime." or "Good luck with it.").';
/** Honesty about sources, also sent with every request. js/verify.js checks the shop assistant's answers in code as well. */
export const SOURCES = 'Sources: credit a manual (owner\'s, shop or factory service manual), a bulletin or Mopar/Ford data only if its text is in front of you in this conversation. What you know from training is general knowledge: call it that, and never name a manual as where it came from. A torque, socket or fastener size, capacity, clearance, tool number or direction of rotation that is not in the text in front of you must be labelled as unverified general knowledge, or left out.';
function withStyle(system) {
  const s = STYLE + '\n\n' + SOURCES;
  if (Array.isArray(system)) return [...system, { type: 'text', text: s }];
  return system ? system + '\n\n' + s : s;
}
export async function stream(opts) {
  opts = { ...opts, system: withStyle(opts.system) };
  try { const r = await watched(opts, provider() === 'gemini' ? geminiStream : claudeStream); record('ok'); return r; }
  catch (e) { if (!['aborted', 'no_key', 'offline'].includes(e?.code)) record('fail', e); throw e; }
}

/* ---------- no connection ---------- */
const OFFLINE = 'No internet connection, so the AI can\'t answer right now. Manuals, records and FORScan charts still work without one.';
export const offline = () => globalThis.navigator?.onLine === false;
/** How often a silent request is double-checked, and how long the check itself may take. */
export const _net = { every: 8000, wait: 6000, async probe() { // is anything reachable at all? HEAD goes past the service worker's cache
  try { await fetch('./?ping=' + Date.now(), { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout?.(this.wait) }); return true; } catch { return false; }
} };
/** One bar of signal can leave a request hanging for minutes. While no answer has started, keep checking that the internet is there. */
async function watched(opts, run) {
  if (offline()) throw new AiError(OFFLINE, 'offline');
  const ac = new AbortController(), stop = () => ac.abort(); let heard = false, lost = false, misses = 0, over = false, timer = null;
  if (opts.signal?.aborted) stop(); else opts.signal?.addEventListener('abort', stop, { once: true });
  const check = async () => {
    if (over || heard) return;
    if (offline() || !(await _net.probe())) misses++; else misses = 0;
    if (over || heard) return;
    if (misses >= 2 || offline()) { lost = true; ac.abort(); return; }
    timer = setTimeout(check, misses ? 1000 : _net.every);
  };
  if (globalThis.document) timer = setTimeout(check, _net.every);
  try { return await run({ ...opts, signal: ac.signal, onText: t => { heard = true; opts.onText?.(t); } }); }
  catch (e) {
    if (lost && !opts.signal?.aborted) throw new AiError(OFFLINE, 'offline');
    if (e?.code === 'network' && !e.partial && (offline() || (globalThis.document && !(await _net.probe())))) throw new AiError(OFFLINE, 'offline');
    throw e;
  } finally { over = true; clearTimeout(timer); opts.signal?.removeEventListener('abort', stop); }
}

/* ---------- is it working? (for the giver's health page: times and error codes only) ---------- */
const HEALTH = 'garage-ai-health';
export const aiHealth = () => { try { return JSON.parse(ls.get(HEALTH)) || {}; } catch { return {}; } };
function record(kind, e) {
  const h = aiHealth(); h[kind] = Date.now();
  if (kind === 'fail') { h.code = e?.code || 'error'; h.status = e?.status || 0; if (h.code === 'quota') h.quotaDay = quotaDay(); }
  ls.set(HEALTH, JSON.stringify(h));
}

/* ---------- Claude ---------- */
export const API_URL = 'https://api.anthropic.com/v1/messages';
export const API_VERSION = '2026-10-21';
// Drop our private fields (_gparts, _gid) so a conversation can move between providers.
const cleanBlocks = c => Array.isArray(c) ? c.map(b => Object.fromEntries(Object.entries(b).filter(([k]) => !k.startsWith('_')))) : c;
async function claudeStream({ model, system, messages, tools, tool_choice, max_tokens = 4096, signal, onText }) {
  const key = getKey('claude'); if (!key) throw new AiError('Add your Anthropic API key in Settings to use the AI features.', 'no_key');
  if (!model || !MODELS[model]) model = model && /haiku|quick/.test(model) ? 'claude-haiku-5-5' : model && /opus|deep/.test(model) ? 'claude-opus-5-5' : defaultModel();
  const body = { model, max_tokens, stream: true, messages: messages.map(m => ({ role: m.role, content: cleanBlocks(m.content) })) };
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
  if (!res.ok) { let j = null; try { j = await res.json(); } catch { } throw claudeFriendly(res.status, j); }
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
        case 'error': throw claudeFriendly(data.error?.type === 'overloaded_error' ? 529 : 500, data);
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

/* ---------- Gemini ---------- */
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
// Used when the model list can't be fetched. Newest first; anything the key can't use is skipped automatically.
export const GEMINI_FALLBACK = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];
const SKIP = /live|tts|image|embed|transcri|audio|aqa|imagen|veo|banana|decision|robot|computer|native|learnlm|vision|omni|lyria|genie|thinking-exp|customtools/i;

/**
 * Rank Gemini model ids into fallback chains per tier. Only gemini-<version>-<flash|flash-lite|pro> text
 * models are used; stable before preview, newest version first. Exported for tests.
 */
export function rankGemini(ids) {
  const info = [...new Set(ids)].map(id => {
    if (SKIP.test(id)) return null;
    const m = /^gemini-(\d+(?:\.\d+)?)-(flash-lite|flash|pro)(.*)$/.exec(id); if (!m) return null;
    return { id, v: +m[1], kind: m[2], pre: /preview|exp/.test(m[3]) ? 1 : 0, alias: /latest/.test(m[3]) ? 1 : 0, versioned: /^-\d{3}$/.test(m[3]) ? 1 : 0 };
  }).filter(Boolean).sort((a, b) => a.pre - b.pre || b.v - a.v || a.alias - b.alias || a.versioned - b.versioned || a.id.localeCompare(b.id));
  const of = k => info.filter(x => x.kind === k).map(x => x.id);
  const flash = of('flash'), lite = of('flash-lite'), pro = of('pro');
  const cap = a => [...new Set(a)].slice(0, 6);
  // A pro model older than the newest flash is retired or paid-only for new keys, so deep starts with flash then.
  const v = id => info.find(x => x.id === id).v;
  const proOk = pro.length && (!flash.length || v(pro[0]) >= v(flash[0]));
  return { default: cap([...flash, ...lite]), quick: cap([...lite, ...flash]), deep: cap([...(proOk ? pro.slice(0, 1) : []), ...flash, ...lite]) };
}

/** The model ids this key can use for generateContent (cached for a day). */
export async function geminiModels({ force = false, signal } = {}) {
  const key = getKey('gemini'); if (!key) return [];
  if (!force) { try { const c = JSON.parse(ls.get(GMODELS)); if (c && c.k === key.slice(-6) && Date.now() - c.at < 864e5 && c.ids?.length) return c.ids; } catch { } }
  let res;
  try { res = await fetch(`${GEMINI_BASE}/models?pageSize=1000`, { headers: { 'x-goog-api-key': key }, signal }); }
  catch (e) { if (e?.name === 'AbortError') throw new AiError('Stopped.', 'aborted'); return GEMINI_FALLBACK; }
  if (!res.ok) { let j = null; try { j = await res.json(); } catch { } const err = geminiFriendly(res.status, j); if (err.code === 'auth' || err.code === 'permission' || err.code === 'region') throw err; return GEMINI_FALLBACK; }
  let j = null; try { j = await res.json(); } catch { }
  const ids = (j?.models || []).filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')).map(m => String(m.name || '').replace(/^models\//, '')).filter(Boolean);
  if (!ids.length) return GEMINI_FALLBACK;
  ls.set(GMODELS, JSON.stringify({ at: Date.now(), k: key.slice(-6), ids }));
  return ids;
}
const exhausted = () => { try { const e = JSON.parse(ls.get(GEXH)) || {}; return e.day === quotaDay() ? e : { day: quotaDay(), m: {} }; } catch { return { day: quotaDay(), m: {} }; } };
function markExhausted(model) { const e = exhausted(); e.m[model] = 1; ls.set(GEXH, JSON.stringify(e)); fire(); }
/** Models that ran out of free quota today (reset at midnight Pacific). */
export const exhaustedToday = () => Object.keys(exhausted().m);

// Models that just answered "high demand" are tried last for a few minutes, so the next question doesn't wait on them again.
const busy = new Map(), BUSY_MS = 5 * 60e3;
const isBusy = m => Date.now() - (busy.get(m) || -Infinity) < BUSY_MS;
/** Exported for tests. */
export const _busy = busy;

async function chainFor(model, signal) {
  const m = String(model || '');
  const explicit = m && !m.startsWith('gemini:') && m !== 'auto' && /^gem/.test(m) ? m : null;
  const tier = m.startsWith('gemini:') ? m.slice(7) : 'default';
  const ranked = rankGemini(await geminiModels({ signal }));
  let chain = ranked[tier] || ranked.default;
  if (!chain.length) chain = rankGemini(GEMINI_FALLBACK)[tier] || GEMINI_FALLBACK;
  if (explicit) chain = [explicit, ...chain.filter(x => x !== explicit)];
  const ex = exhausted().m;
  chain = chain.filter(x => !ex[x]);
  return [...chain.filter(x => !isBusy(x)), ...chain.filter(isBusy)];
}

/** Convert a JSON Schema to the OpenAPI subset of the older `parameters` field. Exported for tests. */
export function toOpenApi(s) {
  if (!s || typeof s !== 'object') return s;
  const o = {};
  let type = s.type;
  if (Array.isArray(type)) { const t = type.filter(x => x !== 'null'); if (t.length < type.length) o.nullable = true; type = t[0] || 'string'; }
  if (type) o.type = type;
  for (const k of ['description', 'enum', 'format', 'minimum', 'maximum', 'minItems', 'maxItems', 'required', 'nullable']) if (s[k] != null) o[k] = s[k];
  if (o.enum) o.enum = o.enum.filter(x => x != null).map(String);
  if (s.items) o.items = toOpenApi(s.items);
  if (s.properties) o.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toOpenApi(v)]));
  if (o.type === 'object' && !o.properties) o.properties = {};
  return o;
}

const textOfContent = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('\n') : String(c ?? '');
function asResponse(c) {
  const s = textOfContent(c);
  try { const v = JSON.parse(s); if (v && typeof v === 'object') return Array.isArray(v) ? { result: v } : v; } catch { }
  return { result: s };
}

/** Build a Gemini generateContent body from an Anthropic-shaped request. Exported for tests. */
export function toGeminiBody({ system, messages = [], tools, tool_choice, max_tokens = 4096 }, { legacySchema = false, noMax = false } = {}) {
  const calls = {}; // tool_use id -> {name, gid}
  const contents = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    let parts = [];
    if (role === 'model' && Array.isArray(m._gparts) && m._gparts.length) {
      // Echo Gemini's own parts exactly as received, thought signatures included.
      parts = m._gparts.map(p => ({ ...p }));
      for (const b of Array.isArray(m.content) ? m.content : []) if (b.type === 'tool_use') calls[b.id] = { name: b.name, gid: b._gid };
    } else if (typeof m.content === 'string') { if (m.content) parts.push({ text: m.content }); }
    else {
      let firstCall = true;
      for (const b of m.content || []) {
        if (b.type === 'text' && b.text) parts.push({ text: b.text });
        else if (b.type === 'image' && b.source?.data) parts.push({ inlineData: { mimeType: b.source.media_type || 'image/jpeg', data: b.source.data } });
        else if (b.type === 'tool_use') {
          calls[b.id] = { name: b.name, gid: b._gid };
          const p = { functionCall: { name: b.name, args: b.input || {} } }; if (b._gid) p.functionCall.id = b._gid;
          // History that didn't come from Gemini has no signature; this documented placeholder lets it validate.
          if (firstCall) { p.thoughtSignature = 'skip_thought_signature_validator'; firstCall = false; }
          parts.push(p);
        } else if (b.type === 'tool_result') {
          const c = calls[b.tool_use_id] || { name: 'tool' };
          const p = { functionResponse: { name: c.name, response: b.is_error ? { error: textOfContent(b.content) } : asResponse(b.content) } }; if (c.gid) p.functionResponse.id = c.gid;
          parts.push(p);
        }
      }
    }
    if (!parts.length) continue;
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role && role === 'user') prev.parts.push(...parts); else contents.push({ role, parts });
  }
  const body = { contents };
  const sys = typeof system === 'string' ? system : Array.isArray(system) ? system.map(b => b.text || '').join('\n') : '';
  if (sys) body.systemInstruction = { parts: [{ text: sys }] };
  // Gemini's thinking counts against maxOutputTokens, so leave generous headroom above the visible answer length.
  if (!noMax) body.generationConfig = { maxOutputTokens: Math.min(65536, max_tokens + 8192) };
  if (tools?.length) body.tools = [{ functionDeclarations: tools.map(t => legacySchema ? { name: t.name, description: t.description, parameters: toOpenApi(t.input_schema) } : { name: t.name, description: t.description, parametersJsonSchema: t.input_schema }) }];
  if (tool_choice?.type === 'tool') body.toolConfig = { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [tool_choice.name] } };
  else if (tool_choice?.type === 'any') body.toolConfig = { functionCallingConfig: { mode: 'ANY' } };
  else if (tool_choice?.type === 'none') body.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
  return body;
}

const BLOCKED = /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION|IMAGE_/;
let callSeq = 0;
async function readGemini(res, model, onText) {
  const msg = { content: [], stop_reason: null, usage: {}, model, _gparts: [] };
  let text = '', fin = null, um = null;
  const raw = msg._gparts;
  const plainText = p => typeof p?.text === 'string' && !p.thought && !p.thoughtSignature && Object.keys(p).length === 1;
  try {
    for await (const { data } of sseEvents(res.body)) {
      if (data.error) throw geminiFriendly(data.error.code || 500, { error: data.error });
      if (data.promptFeedback?.blockReason) throw new AiError('Gemini declined that request (' + data.promptFeedback.blockReason.toLowerCase().replace(/_/g, ' ') + '). Try rewording it.', 'blocked');
      if (data.usageMetadata) um = data.usageMetadata;
      if (data.modelVersion) msg.model = String(data.modelVersion).replace(/^models\//, '');
      const c = data.candidates?.[0];
      for (const p of c?.content?.parts || []) {
        // raw copy for echoing back: merge plain streamed text fragments, keep everything else exactly
        if (plainText(p) && plainText(raw[raw.length - 1])) raw[raw.length - 1] = { text: raw[raw.length - 1].text + p.text };
        else raw.push(structuredClone(p));
        if (p.thought) continue;
        if (typeof p.text === 'string' && p.text) {
          const last = msg.content[msg.content.length - 1];
          if (last?.type === 'text') last.text += p.text; else msg.content.push({ type: 'text', text: p.text });
          text += p.text; onText?.(text);
        }
        if (p.functionCall) {
          const fc = p.functionCall;
          const b = { type: 'tool_use', id: 'gcall_' + Date.now().toString(36) + '_' + (++callSeq), name: fc.name, input: fc.args && typeof fc.args === 'object' ? fc.args : {} };
          if (fc.id) b._gid = fc.id;
          msg.content.push(b);
        }
      }
      if (c?.finishReason) fin = c.finishReason;
    }
  } catch (e) {
    if (e instanceof AiError) { e.partial = text; throw e; }
    if (e?.name === 'AbortError') { const err = new AiError('Stopped.', 'aborted'); err.partial = text; throw err; }
    const err = new AiError('The connection dropped while Gemini was answering. Try again.', 'network'); err.partial = text; throw err;
  } finally {
    if (um) { msg.usage = { input_tokens: um.promptTokenCount || 0, output_tokens: (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0) }; track(msg.model, msg.usage); }
  }
  const hasTool = msg.content.some(b => b.type === 'tool_use');
  if (fin === 'MALFORMED_FUNCTION_CALL' && !hasTool) throw new AiError('Gemini tripped over its own answer format. Try again.', 'malformed');
  if (fin && BLOCKED.test(fin) && !text && !hasTool) throw new AiError('Gemini declined to answer that (' + fin.toLowerCase().replace(/_/g, ' ') + '). Try rewording it.', 'blocked');
  if (!text && !hasTool) throw new AiError(fin === 'MAX_TOKENS' ? 'Gemini ran out of room before answering. Try a shorter question.' : 'Gemini returned an empty answer. Try again.', 'empty');
  msg.stop_reason = hasTool ? 'tool_use' : fin === 'MAX_TOKENS' ? 'max_tokens' : 'end_turn';
  return msg;
}

/** How long one model gets to answer before the next one is tried (free-tier models sometimes stall for minutes). */
// firstMs: how long a model gets to start answering before the next one is tried. Heavy requests (deep analysis, whole
// spec sheets) think longer before the first word, so they get heavyMs. If every model is slow, the first two are asked
// again with againMs, just under the 60 s after which an iPhone drops a silent request.
export const _timing = { attemptMs: 180e3, firstMs: 12e3, heavyMs: 45e3, againMs: 55e3 };
async function geminiStream({ model, system, messages, tools, tool_choice, max_tokens = 4096, signal, onText }) {
  const key = getKey('gemini'); if (!key) throw new AiError('Add your free Google AI Studio key in Settings to use the AI features.', 'no_key');
  const chain = await chainFor(model || modelFor(), signal);
  if (!chain.length) throw quotaError();
  const opts = { legacySchema: ls.get(GLEGACY) === '1', noMax: false };
  const heavy = model === 'gemini:deep' || (tool_choice && tool_choice.type !== 'auto') || JSON.stringify(messages).length > 60000;
  const queue = chain.map(m => ({ m, wait: heavy ? _timing.heavyMs : _timing.firstMs })); let again = 0;
  let lastErr = null;
  for (const { m, wait, last } of queue) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const body = toGeminiBody({ system, messages, tools, tool_choice, max_tokens }, opts);
      const ac = new AbortController(); let timedOut = false;
      const stop = () => ac.abort(); signal?.addEventListener('abort', stop, { once: true });
      const giveUp = () => { timedOut = true; ac.abort(); }, sent = Date.now(); let timer = setTimeout(giveUp, Math.min(wait, _timing.attemptMs));
      const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', stop); };
      const stalled = () => { done(); busy.set(m, Date.now()); lastErr = new AiError("Google's free AI took too long to answer. Try again in a few minutes.", 'timeout'); };
      let res;
      try {
        res = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(m)}:streamGenerateContent?alt=sse`, {
          method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
        });
      } catch (e) {
        if (timedOut || (e?.name !== 'AbortError' && Date.now() - sent > 10e3)) { // no answer yet, or the phone dropped a silent request: try the next model
          stalled(); if (!last && again < 2) { again++; queue.push({ m, wait: _timing.againMs, last: true }); } break;
        }
        done();
        if (e?.name === 'AbortError') throw new AiError('Stopped.', 'aborted');
        throw new AiError("Couldn't reach Google. Check the internet connection.", 'network');
      }
      clearTimeout(timer); timer = setTimeout(giveUp, _timing.attemptMs); // it has started: let it finish
      if (res.ok) {
        try { const msg = await readGemini(res, m, onText); done(); return msg; }
        catch (e) { if (timedOut) { stalled(); break; } done(); if (signal?.aborted) throw new AiError('Stopped.', 'aborted'); throw e; }
      }
      done();
      let j = null; try { j = await res.json(); } catch { }
      const err = geminiFriendly(res.status, j);
      if (err.code === 'schema' && tools?.length && !opts.legacySchema) { opts.legacySchema = true; ls.set(GLEGACY, '1'); continue; }
      if (err.code === 'max_tokens_param' && !opts.noMax) { opts.noMax = true; continue; }
      if (err.code === 'rate') {
        lastErr = err;
        if (!err.daily && err.retryMs != null && err.retryMs <= 20000 && attempt < 2) { await sleep(err.retryMs + 300, signal); continue; }
        if (err.daily || err.retryMs == null || err.retryMs > 60000) markExhausted(m);
        break; // try the next free model
      }
      if (err.code === 'model_unavailable') { markExhausted(m); lastErr = err; break; }
      if (err.code === 'overloaded' || err.code === 'server') { busy.set(m, Date.now()); lastErr = err; break; }
      throw err;
    }
  }
  if (lastErr && lastErr.code !== 'rate' && lastErr.code !== 'model_unavailable') throw lastErr;
  throw quotaError();
}
function quotaError() {
  return new AiError('Today\'s free Gemini allowance is used up. It resets overnight (midnight Pacific time). If this happens often, Claude can be switched on in Settings.', 'quota', 429);
}

/* ---------- shared helpers ---------- */
export const textOf = msg => msg.content.filter(b => b.type === 'text').map(b => b.text).join('');

/**
 * Agent loop: stream, run requested tools locally, send tool_result blocks back, repeat until the model is done.
 * tools: [{name, description, input_schema, run: async input => any}]
 * Returns {text, messages, last}.
 */
export async function runAgent({ model, system, messages, tools = [], max_tokens = 4096, signal, onText, onTool, maxTurns = 8 }) {
  const convo = [...messages]; let all = '', last;
  for (let turn = 0; turn < maxTurns; turn++) {
    const before = all;
    last = await stream({ model, system, messages: convo, tools, max_tokens, signal, onText: t => onText?.(before + t) });
    const t = textOf(last); all = before + t;
    const am = { role: 'assistant', content: last.content }; if (last._gparts) am._gparts = last._gparts;
    convo.push(am);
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
 * Structured output: force the model to call a single tool whose input_schema is the shape we want; returns its input.
 * content may be a string or an array of content blocks (text, image).
 */
export async function extract({ model, system, content, name: toolName = 'record', description = 'Record the result.', schema, max_tokens = 4096, signal }) {
  const msg = await stream({
    model, system, max_tokens, signal,
    messages: [{ role: 'user', content }],
    tools: [{ name: toolName, description, input_schema: schema }], tool_choice: { type: 'tool', name: toolName },
  });
  const b = msg.content.find(x => x.type === 'tool_use' && x.name === toolName);
  if (!b) throw new AiError(name() + ' did not return a usable answer. Try again.', 'no_tool');
  if (msg.stop_reason === 'max_tokens') b.input._truncated = true;
  return b.input;
}
