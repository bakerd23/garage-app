// Sends a shop manual straight from one of his devices to another over the home network (WebRTC, encrypted).
// The sync service only passes the handshake, and that is blanked afterwards: the manual itself is never uploaded.
// It is saved on the receiving device in parts as it arrives, so a transfer that stops carries on where it was.
import * as db from './db.js';
import { S } from './db.js';
import { call, note } from './sync.js';
import { openZip } from './shopmanual.js';
import { $, toast, veh } from './core.js';
import { manPages, render, openManual } from './manuals.js';

const PART = 4 << 20, CHUNK = 60000, AHEAD = 4, FRESH = 15 * 60e3;
export const timing = { gather: 2500, poll: 1500, look: 4000, connect: 30e3, stall: 45e3 };
const ICE = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] };
const wait = ms => new Promise(r => setTimeout(r, ms));
const post = (what, o) => call(`/file/blobs.share-${what}/0`, { method: 'PUT', body: new Blob([JSON.stringify(o)]) });
const read = async what => { try { return await (await call(`/file/blobs.share-${what}/0`)).json(); } catch (e) { if (e.kind === 'missing') return {}; throw e; } };
const mb = n => Math.round(n / 1048576).toLocaleString();

const ST = { mode: '', text: '', p: 0, offer: null }; let run = null, looking = null;
function show(patch) {
  Object.assign(ST, patch); const c = $('#shareCard'); c.hidden = !ST.mode; if (!ST.mode) return;
  $('#shareH').textContent = ST.mode === 'send' ? 'Send to another device' : 'A manual from your other device';
  $('#shareMsg').textContent = ST.text; $('#shareProg').hidden = !(ST.p > 0); $('#shareBar').style.width = (ST.p * 100).toFixed(1) + '%';
  $('#shareGet').hidden = ST.mode !== 'offer'; $('#shareStop').textContent = ST.mode === 'done' ? 'Close' : ST.mode === 'offer' ? 'Not now' : 'Stop'; $('#shareStop').hidden = false;
}
async function awake() { try { return await Promise.race([navigator.wakeLock?.request('screen'), wait(1000)]); } catch { return null; } }
async function gathered(pc) { if (pc.iceGatheringState !== 'complete') await Promise.race([wait(timing.gather), new Promise(r => pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && r()))]); return { type: pc.localDescription.type, sdp: pc.localDescription.sdp }; }
/** Settles when the channel opens; rejects if the two devices can't reach each other. */
const opened = (pc, ch) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(Error('no-route')), timing.connect), ok = () => { clearTimeout(t); res(ch); };
  pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'failed') { clearTimeout(t); rej(Error('no-route')); } });
  ch.readyState === 'open' ? ok() : ch.addEventListener('open', ok);
});
const NO_ROUTE = "The two devices couldn't reach each other. Put both on the same home Wi-Fi (not a guest network), turn off any VPN, and try again.";

/* ---------- the device that has the manual ---------- */
export async function send(id) {
  const m = S.manuals.find(x => x.id === id); if (!m || run?.sending === id) return; stop(); // a second tap leaves the request that is already out alone
  const me = run = { stop: false, pc: null, sending: id }; show({ mode: 'send', p: 0, text: 'Getting it ready…' });
  const lock = await awake(), end = Date.now() + FRESH;
  try {
    const zip = await db.getBlob(m.blobId); if (!zip) throw Error('The manual is no longer on this device.');
    const body = new Blob([zip, JSON.stringify(await manPages(m.id))]), info = { id: m.id, blobId: m.blobId, title: m.title, vehicleId: m.vehicleId, pages: m.pages, size: zip.size, total: body.size };
    for (let tries = 0; !me.stop;) {
      if (Date.now() > end) throw Error('Nothing picked it up, so this stopped. Tap Send again when the other device is ready.');
      const pc = me.pc = new RTCPeerConnection(ICE), ch = pc.createDataChannel('manual'), sid = crypto.randomUUID(); ch.binaryType = 'arraybuffer';
      await pc.setLocalDescription(await pc.createOffer()); const offer = await gathered(pc); if (me.stop) { pc.close(); break; }
      await post('answer', { none: 1 }); await post('offer', { sid, t: Date.now(), offer, info });
      show({ text: tries ? 'The connection dropped. On the other device, tap Load it here to carry on.' : 'Ready. On the other device, open Manuals in this app and tap Load it here. Both need the same Wi-Fi. Keep this page open.' });
      let a = {}; while (!me.stop && Date.now() < end) { a = await read('answer').catch(() => ({})); if (a.sid === sid) break; await wait(timing.poll); }
      if (me.stop || a.sid !== sid) { pc.close(); continue; }
      tries++; const over = give(pc, ch, body, (n) => show({ p: n / body.size, text: `Sending: ${mb(n)} of ${mb(body.size)} MB. Keep both devices open.` })); over.catch(() => { });
      try { show({ text: 'Connecting…' }); await pc.setRemoteDescription(a.answer); await opened(pc, ch); await over; show({ mode: 'done', p: 1, text: 'Done. The manual is on the other device.' }); return; }
      catch (e) { if (e.message === 'no-route') { show({ text: NO_ROUTE }); await wait(timing.look); } else if (e.said) throw e; }
      finally { pc.close(); }
    }
  } catch (e) { if (!me.stop) { console.warn('share', e); note('share', 'send: ' + (e.kind || e.message)); show({ mode: 'done', p: 0, text: e.kind === 'offline' ? 'No internet connection. The devices need it to find each other.' : e.kind ? 'The devices could not find each other just now. Try again in a minute.' : e.message }); } }
  finally { lock?.release?.().catch(() => { }); if (run === me) run = null;
    if (!run?.sending) { post('offer', { none: 1 }).catch(() => { }); post('answer', { none: 1 }).catch(() => { }); } } // never blanks a newer request
}
/** Streams the parts the other side is missing, never more than a few ahead of what it has saved. */
function give(pc, ch, body, progress) {
  return new Promise((res, rej) => {
    let got = -1, wake = () => { }, over = false; const fail = e => { over = true; wake(); rej(e); };
    ch.bufferedAmountLowThreshold = 1 << 20; ch.addEventListener('bufferedamountlow', () => wake()); ch.addEventListener('close', () => fail(Error('dropped')));
    pc.addEventListener('connectionstatechange', () => pc.connectionState === 'failed' && fail(Error('dropped')));
    ch.addEventListener('message', async e => {
      const x = JSON.parse(e.data); if (x.err) return fail(Object.assign(Error('The other device stopped: ' + x.err), { said: 1 })); if (x.done) { over = true; return res(); }
      const first = got < 0; got = x.got; progress(Math.min(body.size, got * PART)); wake(); if (!first) return;
      try {
        for (let p = got, n = Math.ceil(body.size / PART); p < n && !over; p++) {
          while (!over && p - got >= AHEAD) await new Promise(r => { wake = r; });
          const b = await body.slice(p * PART, (p + 1) * PART).arrayBuffer();
          for (let o = 0; o < b.byteLength && !over; o += CHUNK) { while (!over && ch.bufferedAmount > 4 << 20) await new Promise(r => { wake = r; }); if (!over) ch.send(b.slice(o, o + CHUNK)); }
        }
      } catch (err) { fail(err); }
    });
  });
}

/* ---------- the device that wants it ---------- */
const have = i => S.manuals.some(m => m.id === i.id || (m.kind === 'zip' && m.vehicleId === i.vehicleId && m.size === i.size));
async function look() {
  if (run || $('#v-manuals').hidden || document.hidden || !db.syncCode() || ST.mode === 'done') return;
  const o = await read('offer').catch(() => null); if (!o || run) return;
  const ok = o.sid && o.info && Math.abs(Date.now() - o.t) < FRESH + 5 * 60e3 && !have(o.info) && o.sid !== ST.no;
  if (ok) show({ mode: 'offer', offer: o, p: 0, text: `“${o.info.title}” for ${veh(o.info.vehicleId)?.name || 'your garage'} (${mb(o.info.total)} MB) is ready to load here, straight from your other device. Stay on the same Wi-Fi and keep this page open.` });
  else if (ST.mode === 'offer') show({ mode: '', offer: null });
}
export async function receive(o = ST.offer) {
  if (!o || run) return; const me = run = { stop: false, pc: null }, i = o.info, lock = await awake(), key = `xfer-${i.blobId}-${i.total}-`; let at = 0;
  show({ mode: 'get', p: 0, text: 'Connecting…' });
  try {
    await navigator.storage?.persist?.().catch(() => { });
    const rows = (await db.all('blobs')).filter(b => b.part), used = new Set((await db.all('blobs')).flatMap(b => b.parts || [])), mine = new Set();
    for (const r of rows) if (r.id.startsWith(key)) mine.add(r.id); else if (!used.has(r.id)) await db.delBlob(r.id); // left over from a transfer that was given up
    const n = Math.ceil(i.total / PART); while (at < n && mine.has(key + at)) at++;
    const pc = me.pc = new RTCPeerConnection(ICE), chp = new Promise(r => pc.addEventListener('datachannel', e => r(e.channel)));
    await pc.setRemoteDescription(o.offer); await pc.setLocalDescription(await pc.createAnswer()); await post('answer', { sid: o.sid, answer: await gathered(pc) });
    const ch = await Promise.race([chp, wait(timing.connect).then(() => { throw Error('no-route'); })]); ch.binaryType = 'arraybuffer';
    await new Promise((res, rej) => {
      let buf = [], size = 0, next = at, saving = Promise.resolve(), idle; const quiet = () => { clearTimeout(idle); idle = setTimeout(() => rej(Error('dropped')), timing.stall); };
      const say = x => ch.readyState === 'open' && ch.send(JSON.stringify(x)), full = () => size === Math.min(PART, i.total - next * PART);
      ch.addEventListener('message', e => {
        quiet(); buf.push(e.data); size += e.data.byteLength; if (!full()) return;
        const blob = new Blob(buf), k = next++; buf = []; size = 0;
        saving = saving.then(() => db.putRaw('blobs', { id: key + k, blob, size: blob.size, part: 1, local: 1 }, { local: true })).then(() => { at = k + 1; say({ got: at }); show({ p: at / n, text: `Loading: ${mb(Math.min(i.total, at * PART))} of ${mb(i.total)} MB. Keep this page open.` }); if (at === n) { clearTimeout(idle); res(); } });
        saving.catch(rej);
      });
      ch.addEventListener('close', () => { clearTimeout(idle); saving.then(() => at === n ? res() : rej(Error('dropped')), rej); });
      const hi = () => { quiet(); say({ got: at }); if (at === n) { clearTimeout(idle); res(); } }; ch.readyState === 'open' ? hi() : ch.addEventListener('open', hi);
      me.fail = err => { say({ err }); }; me.done = () => say({ done: 1 });
    });
    show({ text: 'Finishing up…' }); const parts = Array.from({ length: n }, (_, k) => key + k);
    await db.putRaw('blobs', { id: i.blobId, parts, size: i.size, type: 'application/zip', local: 1 }, { local: true });
    const whole = await db.getBlob(i.blobId, true), pages = JSON.parse(await whole.slice(i.size).text()); await openZip(await db.getBlob(i.blobId));
    await db.delPages(i.id); await db.putBundles(i.id, pages);
    await db.put('manuals', { id: i.id, kind: 'zip', local: 1, vehicleId: i.vehicleId, title: i.title, blobId: i.blobId, size: i.size, created: Date.now(), pages: i.pages, indexed: true });
    me.done(); await wait(300); show({ mode: 'done', p: 1, text: `Done: ${i.pages.toLocaleString()} pages are searchable on this device.` }); render(); openManual(i.id);
  } catch (e) {
    const full = /quota/i.test(e?.name + ' ' + e?.message), lost = ['dropped', 'no-route'].includes(e?.message); if (!lost && !me.stop) { console.warn('share', e); note('share', e?.message); me.fail?.(full ? 'it is out of space.' : 'it could not save the manual.'); await wait(300); }
    if (!me.stop) show({ mode: 'done', p: 0, text: e?.message === 'no-route' ? NO_ROUTE : e?.message === 'dropped' ? 'The connection dropped. What arrived is saved: tap Close, wait for Load it here to come back, and tap it to carry on.' : full ? `There isn't enough free space on this device. It needs about ${mb(i.total * 1.1)} MB.` : 'The manual could not be saved here (' + (e?.message || 'error') + ').' });
  } finally { me.pc?.close(); lock?.release?.().catch(() => { }); if (run === me) run = null; }
}
export function stop() { if (run) { run.stop = true; run.pc?.close(); run = null; } show({ mode: '', no: ST.mode === 'offer' ? ST.offer?.sid : ST.no, offer: null, p: 0 }); }

export function init() {
  $('#shareGet').onclick = () => receive(); $('#shareStop').onclick = stop;
  $('#manList').addEventListener('click', e => { const b = e.target.closest('[data-sendman]'); if (!b) return; if (!globalThis.RTCPeerConnection) return toast("This browser can't send manuals."); send(b.dataset.sendman); $('#shareCard').scrollIntoView({ block: 'center' }); toast('Getting the manual ready to send. Watch the card on this page.'); });
  if (globalThis.RTCPeerConnection) looking ??= setInterval(look, timing.look);
}
