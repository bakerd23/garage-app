// Tiny, safe markdown renderer. Input is HTML-escaped first, then a small subset of markdown is applied.
// Manual citations written as [[m:MANUAL_ID:PAGE]] become yellow page chips that open the PDF.
import { esc } from './util.js';

export function inline(s) {
  return s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
    .replace(/\[\[m:([\w-]+):(\d+)\]\]/g, '<a href="#manuals" class="cite" data-man="$1" data-pg="$2">p.&nbsp;$2</a>')
    .replace(/\[\[unverified(?:: ([^\]]*))?\]\]/g, (m, x) => `<span class="unv" title="Not found on a manual page the assistant opened">${x ? x + ' ' : ''}not verified</span>`)
    .replace(/\[\[n:([\w-]+)\]\]/g, '<a href="#memory" class="mcite" data-note="$1">memory</a>');
}

export function md(src) {
  const lines = esc(src).split('\n'); let out = '', list = null, para = [], inCode = false, code = [], table = null;
  const fP = () => { if (para.length) { out += '<p>' + inline(para.join(' ')) + '</p>'; para = []; } };
  const fL = () => { if (list) { out += `<${list.t}>` + list.items.map(i => '<li>' + inline(i) + '</li>').join('') + `</${list.t}>`; list = null; } };
  const fT = () => {
    if (table) {
      const rows = table.filter(r => !/^\s*\|?\s*:?-{2,}/.test(r));
      const cells = r => r.replace(/^\s*\||\|\s*$/g, '').split('|').map(c => inline(c.trim()));
      out += '<div class="scroll"><table class="mdt">' + rows.map((r, i) => '<tr>' + cells(r).map(c => i ? `<td>${c}</td>` : `<th>${c}</th>`).join('') + '</tr>').join('') + '</table></div>';
      table = null;
    }
  };
  for (const l of lines) {
    if (/^\s*```/.test(l)) { if (inCode) { out += '<pre>' + code.join('\n') + '</pre>'; code = []; inCode = false; } else { fP(); fL(); fT(); inCode = true; } continue; }
    if (inCode) { code.push(l); continue; }
    let m;
    if (/^\s*\|.*\|\s*$/.test(l)) { fP(); fL(); (table ||= []).push(l); continue; } else fT();
    if ((m = /^\s*#{1,4}\s+(.*)/.exec(l))) { fP(); fL(); out += '<h4>' + inline(m[1]) + '</h4>'; continue; }
    if ((m = /^\s*[-*•]\s+(.*)/.exec(l))) { fP(); if (list?.t !== 'ul') { fL(); list = { t: 'ul', items: [] }; } list.items.push(m[1]); continue; }
    if ((m = /^\s*\d+[.)]\s+(.*)/.exec(l))) { fP(); if (list?.t !== 'ol') { fL(); list = { t: 'ol', items: [] }; } list.items.push(m[1]); continue; }
    if (!l.trim()) { fP(); fL(); continue; }
    if (list && /^\s{2,}/.test(l)) { list.items[list.items.length - 1] += ' ' + l.trim(); continue; }
    fL(); para.push(l);
  }
  if (inCode) out += '<pre>' + code.join('\n') + '</pre>'; fP(); fL(); fT(); return out;
}

/** Strip markdown and citations for speech. */
export const plain = s => String(s || '').replace(/\[\[m:[\w-]+:(\d+)\]\]/g, '(page $1)').replace(/\[\[unverified(?:: ([^\]]*))?\]\]/g, (m, x) => `(${x ? x + ' ' : ''}not verified)`).replace(/\[\[n:[\w-]+\]\]/g, '').replace(/[*#`|]/g, '').replace(/\n{2,}/g, '\n');
