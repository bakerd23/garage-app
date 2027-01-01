// Checks the AI's answers against the manual pages it really opened. This is plain code, not the AI judging itself:
// a torque, tool size, capacity or tool number has to be on one of those pages, next to the same subject, or it is marked.
const NUM = '\\d+(?:[.,]\\d+)?';
const UNITS = [
  ['inlb', '(?:in(?:ch)?[-.\\s·]*(?:lbs?|pounds?)\\b\\.?|lbs?[-.\\s·]*in\\b)', /in(?:ch)?[-.\s·]*(?:lbs?|pounds?)\b|lbs?[-.\s·]*in\b/i],
  ['ftlb', '(?:f(?:oo)?t[-.\\s·]*(?:lbs?|pounds?)\\b\\.?|lbs?[-.\\s·]*ft\\b)', /f(?:oo)?t[-.\s·]*(?:lbs?|pounds?)\b|lbs?[-.\s·]*ft\b/i],
  ['nm', 'N[\\s.·•*-]?m\\b', /\bN[\s.·•*-]?m\b/i],
  ['mm', '(?:mm\\b|millimet(?:er|re)s?\\b)', /mm\b|millimet/i],
  ['deg', '(?:°(?!\\s*[FC]\\b)|degrees?\\b(?!\\s*[FC]\\b))', /°|degree/i],
  ['psi', 'psi\\b', /psi\b/i],
  ['qt', '(?:qts?\\b|quarts?\\b)', /qts?\b|quart/i],
];
// "7.4 - 11 ft-lbs" and "**24mm**": an optional first number of a range, the number, then the unit.
const CLAIM = UNITS.map(([u, s, ev]) => ({ u, ev, re: new RegExp(`(?<![\\w.])(?:(${NUM})\\s*(?:-|–|to)\\s*)?(${NUM})\\s*-?\\s*${s}`, 'gi') }));
const TOOL = /\b(?:special )?tools?\b[^.\n]{0,40}?#?\s*((?:C-)?\d{4,5}[A-Z]?(?:-\d+)?)\b|\b(?:Miller|Mopar)\s+#?((?:C-)?\d{4,5}[A-Z]?(?:-\d+)?)\b/gi;
const WEAK = new Set('torque torqued tighten tightened spec specs specification specifications bolt bolts nuts socket sockets wrench correct standard manual factory service engine remove removal install installation installed lbs page pages step with your this that from into should must need needs using used uses size large small then they have been when before after only also each same other left right front rear number note table description general verified vehicle jeep wrangler ford driver passenger side'.split(' '));
const subject = s => new Set((String(s).toLowerCase().match(/[a-z]{4,}/g) || []).filter(w => !WEAK.has(w)).map(w => w.replace(/s$/, '')));
const val = s => parseFloat(String(s).replace(',', '.'));
const clean = s => String(s).replace(/\[\[[^\]]*\]\]/g, ' ').replace(/[*_`]/g, '');

/** Every checkable number in an answer, with the line (and heading above it) that says what it is for. */
export function claims(text) {
  const out = []; let head = '', at = 0;
  for (const raw of String(text || '').split('\n')) {
    const line = clean(raw), start = at; at += raw.length + 1;
    if (/^\s*#{1,4}\s/.test(raw) || /^\s*\*\*[^*]+\*\*:?\s*$/.test(raw)) head = line;
    for (const { u, re } of CLAIM) for (const m of line.matchAll(re)) for (const n of [m[1], m[2]]) if (n) out.push({ unit: u, value: val(n), label: m[0].trim(), line, head, start, end: at - 1 });
    for (const m of line.matchAll(TOOL)) out.push({ unit: 'tool', value: (m[1] || m[2]).toUpperCase(), label: m[1] || m[2], line, head, start, end: at - 1 });
  }
  return out;
}

function supports(c, page) {
  const txt = String(page).replace(/[‐-–]/g, '-');
  if (c.unit === 'tool') { const want = c.value.replace(/^C-/, ''); return [...txt.toUpperCase().matchAll(/\b(?:C-)?(\d{4,5}[A-Z]?(?:-\d+)?)\b/g)].some(m => m[1] === want || (!want.includes('-') && m[1].split('-')[0] === want)); }
  const ev = CLAIM.find(x => x.u === c.unit).ev; if (!ev.test(txt)) return false;
  const lines = txt.split('\n'), title = subject(lines.slice(0, 2).join(' ')), subj = subject(c.line), want = subj.size ? subj : subject(c.head);
  for (let i = 0; i < lines.length; i++) for (const m of lines[i].matchAll(new RegExp(`(?<![\\w.])${NUM}(?![\\w]*\\.\\d)`, 'g'))) {
    if (Math.abs(val(m[0]) - c.value) > 1e-9) continue;
    const after = lines[i].slice(m.index + m[0].length, m.index + m[0].length + 14), row = lines[i].includes(' | ');
    let unitOk = new RegExp('^\\s*-?\\s*(?:' + UNITS.find(x => x[0] === c.unit)[1] + ')', 'i').test(after);
    if (!unitOk && row) { // a table: the unit is in the heading of the same column
      const col = lines[i].slice(0, m.index).split(' | ').length - 1;
      for (let h = i - 1; h >= 0 && (lines[h].includes(' | ') || lines[h] === '…'); h--) if (ev.test(lines[h].split(' | ')[col] || '')) { unitOk = true; break; }
    }
    if (!unitOk) continue;
    const near = subject(lines.slice(Math.max(0, i - (row ? 0 : 2)), i + 1).join(' ')); if (!row) title.forEach(w => near.add(w));
    if ([...want].some(w => near.has(w))) return true;
  }
  return false;
}

const DENY = /\b(no|not|don't|doesn't|didn't|isn't|wasn't|can't|cannot|without|never|neither|get|buy|obtain|upload|check|verify|consult|refer|if you|look (?:it )?up|subscription)\b/i;
const CREDIT = /\b(factory (?:service|repair|shop) manual|service manual|shop manual|workshop manual|FSM|factory spec(?:ification)?s?|service data|Mopar spec(?:ification)?s?)\b/i;

/**
 * pages: [{manualId, page, text, shop}] the AI opened. known: citations already in this conversation ("id:page").
 * Returns {text, unverified, credit}: the text with citations to unopened pages removed and unproven numbers marked.
 */
export function verify(text, pages, { known = new Set() } = {}) {
  let bad = 0;
  const seen = new Set([...pages.map(p => p.manualId + ':' + p.page), ...known]);
  let t = String(text || '').replace(/ ?\[\[unverified[^\]]*\]\]/g, '').replace(/\s?\[\[m:([\w-]+):(\d+)\]\]/g, (m, id, p) => { if (seen.has(id + ':' + p)) return m; bad++; return ''; });
  const un = claims(t).filter(c => !pages.some(p => supports(c, p.text)));
  const credit = !pages.some(p => p.shop) && t.split(/(?<=[.!?])\s+|\n/).some(s => CREDIT.test(s) && !DENY.test(s));
  const ends = [...new Set(un.map(c => c.end))].sort((a, b) => b - a);
  for (const e of ends) { const line = t.slice(t.lastIndexOf('\n', e - 1) + 1, e), row = /\|\s*$/.test(line), at = row ? t.lastIndexOf('|', e - 1) : e; t = t.slice(0, at).replace(/[ \t]+$/, '') + ` [[unverified: ${[...new Set(un.filter(c => c.end === e).map(c => c.label))].join(', ')}]]` + (row ? ' ' : '') + t.slice(at); }
  return { text: t, unverified: [...new Map(un.map(c => [c.label.toLowerCase(), c])).values()], credit, badCites: bad };
}

/** He's questioning something: the answer should be looked up again, not defended. */
export const challenges = q => /\b(are you sure|(?:what|where).{0,25}\bsource|where did you (?:get|find)|how do you know|confirm|double.?check|other sources|(?:that|this|it)(?:'s| is| was) (?:wrong|incorrect|not right|not correct)|(?:doesn't|didn't|does not|did not) fit|too (?:small|big|large)|do you have access|have access to|i (?:read|saw|heard)|says? (?:it's|it is|\d))\b/i.test(q);
