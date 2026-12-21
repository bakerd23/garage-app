import { chromium } from '@playwright/test';
const b = await chromium.launch(); const p = await b.newPage();
const errs = []; p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); }); p.on('pageerror', e => errs.push('pageerror: ' + e.message));
await p.goto('http://localhost:4173/?nowelcome');
await p.waitForFunction(() => window.__garage?.ready, null, { timeout: 8000 }).catch(e => errs.push('not ready'));
for (const v of ['garage','ask','diagnose','job','live','sound','forscan','manuals','log','tools','settings','about']) { await p.goto('http://localhost:4173/?nowelcome#' + v); await p.waitForTimeout(400); }
console.log(errs.join('\n') || 'no errors');
// icons
await p.setViewportSize({ width: 512, height: 512 });
await p.goto('http://localhost:4173/icons/icon.svg'); await p.screenshot({ path: 'icons/icon-512.png' });
await p.setViewportSize({ width: 192, height: 192 }); await p.goto('http://localhost:4173/index.html?nowelcome'); await p.setContent('<style>body{margin:0}</style><img src="http://localhost:4173/icons/icon.svg" width=192 height=192>'); await p.waitForTimeout(300); await p.screenshot({ path: 'icons/icon-192.png' });
await b.close();
