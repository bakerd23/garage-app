// Puts the official manual PDFs into the relay's private KV storage, under the file names in js/catalog.js.
//   node relay/upload.mjs <folder of PDFs> [--local]
// --local fills the storage used by `wrangler dev` for testing instead of the real one.
import { execFileSync } from 'node:child_process';
import { statSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OFFICIAL } from '../js/catalog.js';

const dir = resolve(process.argv[2] || ''), where = process.argv.includes('--local') ? '--local' : '--remote';
const here = dirname(fileURLToPath(import.meta.url));
const missing = OFFICIAL.filter(e => !existsSync(join(dir, e.file)));
if (missing.length) { console.error('Missing in ' + dir + ':\n  ' + missing.map(e => e.file).join('\n  ')); process.exit(1); }
const win = process.platform === 'win32', npx = win ? 'npx.cmd' : 'npx'; // on Windows the arguments pass through cmd.exe, which needs JSON quoted
for (const e of OFFICIAL) {
  const p = join(dir, e.file), size = statSync(p).size;
  execFileSync(npx, ['wrangler', 'kv', 'key', 'put', e.file, '--path', p, '--binding', 'MANUALS', where, '--metadata', win ? '"{\\"size\\":' + size + '}"' : JSON.stringify({ size })], { cwd: here, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' });
  console.log(`stored ${e.file} (${(size / 1048576).toFixed(1)} MB)`);
}
