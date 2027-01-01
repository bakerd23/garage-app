// A tiny made-up shop manual zip for tests (invented procedures and numbers, not from any real manual).
import { deflateRawSync, crc32 as crc } from 'node:zlib';
const crc32 = crc || (b => { let c, r = ~0; for (const x of b) { c = (r ^ x) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; r = (r >>> 8) ^ c; } return ~r >>> 0; });
export function makeZip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const raw = Buffer.from(data), z = deflateRawSync(raw), n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46), sum = crc32(raw);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(sum, 14); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(sum, 16); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, z); dir.push(c, n); at += 30 + n.length + z.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22), k = Object.keys(files).length;
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(k, 8); e.writeUInt16LE(k, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}
const page = (title, path, body) => `<!DOCTYPE html><html><head><title>${title}</title></head><body><div class="theme-colors header">${['Home', 'Make', '2015', 'Testcar', ...path].map(p => `<a class="breadcrumb-part" href="1.html">${p}</a>`).join(' &gt;&gt; ')}</div><div class="main"><h1>${title}</h1>${body}</div><div class="footer">foot</div><script src="../script.js"></script></body></html>`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const table = '<table><tr><th>DESCRIPTION</th><th>N.m</th><th>Ft. Lbs.</th><th>In. Lbs.</th></tr><tr><td>Camshaft Widget Cap - M6</td><td>7.5</td><td>-</td><td>66</td></tr><tr><td>Crankshaft Gizmo Damper &amp; Hub</td><td>61</td><td>45</td><td>-</td></tr></table>';
export const SHOP_FILES = {
  'Car/index.html': '<h1>Index</h1>', 'Car/script.js': 'window.parent.__ran = 1',
  'Car/pages/10.html': page('Gizmo Damper: Removal', ['Repair', 'Engine', 'Removal'], '<ol><li>Hold the damper with special tool #12345-1. Refer to <a href="../pages/30.html#x">TORQUE SPECIFICATIONS</a>.</li><li>Turn the crankshaft clockwise.<img src="../images/fig.png" onerror="window.parent.__ran=2"></li></ol><script>window.parent.__ran = 3</script><a href="javascript:window.parent.__ran=4">x</a>'),
  'Car/pages/20.html': page('Sealant Notes', ['Repair', 'Engine', 'Notes'], '<p>Assemble within 20 minutes.</p>'),
  'Car/pages/30.html': page('Torque Specifications', ['Repair', 'Engine', 'Specifications'], table),
  'Car/pages/40.html': page('Torque Specifications', ['Repair', 'Cooling', 'Specifications'], table),
  'Car/pages/50.html': page('Gizmo Damper: Removal', ['Repair (Single Page)', 'Engine'], '<p>Copy.</p>'),
  'Car/images/fig.png': PNG,
};
