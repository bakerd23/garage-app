// Signal processing for the engine sound analyzer. Pure functions, tested in Node.

/** In-place radix-2 FFT. re/im are Float64Arrays of power-of-two length. */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]];[im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k], ai = im[i + k], br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ar + br; im[i + k] = ai + bi; re[i + k + len / 2] = ar - br; im[i + k + len / 2] = ai - bi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/** Averaged magnitude spectrum (Welch, Hann window, 50% overlap). Returns {mag:Float64Array, df, sampleRate}. */
export function spectrum(samples, sampleRate, size = 8192) {
  const win = new Float64Array(size); for (let i = 0; i < size; i++) win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / (size - 1));
  const mag = new Float64Array(size / 2); let count = 0;
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let off = 0; off + size <= samples.length; off += size / 2) {
    for (let i = 0; i < size; i++) { re[i] = samples[off + i] * win[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < size / 2; k++) mag[k] += Math.hypot(re[k], im[k]);
    count++;
  }
  if (count) for (let k = 0; k < mag.length; k++) mag[k] /= count;
  return { mag, df: sampleRate / size, sampleRate, frames: count };
}

/** Pick the strongest spectral peaks (local maxima, parabolic interpolation) between fMin and fMax. */
export function peaks(spec, { fMin = 20, fMax = 5000, count = 8, minSepHz = 6 } = {}) {
  const { mag, df } = spec, k0 = Math.max(2, Math.floor(fMin / df)), k1 = Math.min(mag.length - 2, Math.ceil(fMax / df));
  const sorted = Array.from(mag.slice(k0, k1)).sort((a, b) => a - b); const floor = sorted[sorted.length >> 1] || 1e-12;
  const cand = [];
  for (let k = k0; k <= k1; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1] && mag[k] > floor * 2) {
    const a = mag[k - 1], b = mag[k], c = mag[k + 1], p = .5 * (a - c) / (a - 2 * b + c || 1e-12);
    cand.push({ hz: (k + p) * df, mag: b, db: 20 * Math.log10(b / floor) });
  }
  cand.sort((x, y) => y.mag - x.mag);
  const out = [];
  for (const c of cand) { if (out.every(o => Math.abs(o.hz - c.hz) >= minSepHz)) out.push(c); if (out.length >= count) break; }
  return out.map(p => ({ hz: +p.hz.toFixed(1), db: +p.db.toFixed(1) }));
}

/**
 * Relate peaks to engine orders. Crank order 1 = RPM/60 Hz. For a 4-stroke, firing frequency = cylinders/2 orders;
 * camshaft = 0.5 order. Returns each peak with its order and a likely source label.
 */
export function orderAnalysis(pk, rpm, cylinders = 6) {
  if (!rpm || rpm < 200) return pk.map(p => ({ ...p, order: null, source: null }));
  const f1 = rpm / 60, fire = cylinders / 2;
  return pk.map(p => {
    const order = p.hz / f1, near = Math.round(order * 2) / 2, off = Math.abs(order - near);
    let source = null;
    if (p.hz > 1500) source = 'high frequency, not tied to RPM: belt squeal, bearing whine, vacuum hiss or a heat-shield buzz';
    else if (off < .08 && near <= 12) {
      if (near === .5) source = 'camshaft speed (0.5×): valvetrain tick, cam phaser, or one misfiring cylinder';
      else if (near === 1) source = 'crankshaft speed (1×): imbalance, harmonic balancer, flexplate, or a single-cylinder problem';
      else if (near === fire) source = `firing frequency (${fire}× for ${cylinders} cylinders): normal combustion pulse, exhaust note`;
      else if (near === fire * 2) source = `2× firing: exhaust or intake resonance`;
      else if (near === 1.5 && cylinders === 6) source = '1.5×: half-firing on a V6, can mean one bank is weak';
      else if (Number.isInteger(near)) source = `${near}× crank order: rotating accessory or harmonic`;
      else source = `${near}× crank order (half order): valvetrain or cylinder-to-cylinder imbalance`;
    }
    else source = 'not an engine order: likely an accessory (alternator, pulley, pump) spinning at its own ratio, or road/fan noise';
    return { ...p, order: +order.toFixed(2), source };
  });
}

/** Estimate RPM from the spectrum: choose the RPM whose firing frequency best matches a strong low peak. */
export function guessRpm(pk, cylinders = 6) {
  const fire = cylinders / 2; let best = null;
  for (const p of pk) { if (p.hz < 15 || p.hz > 400) continue; const rpm = p.hz / fire * 60; if (rpm >= 550 && rpm <= 4500 && (!best || p.db > best.db)) best = { rpm: Math.round(rpm), db: p.db }; }
  return best?.rpm || null;
}

/** Make a synthetic engine-like signal (for tests and demo). */
export function synthEngine({ rpm = 750, cylinders = 6, sampleRate = 22050, seconds = 2, squealHz = 0, tick = false } = {}) {
  const n = Math.floor(sampleRate * seconds), out = new Float32Array(n), f1 = rpm / 60, fire = f1 * cylinders / 2;
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - .5;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let v = .6 * Math.sin(2 * Math.PI * fire * t) + .25 * Math.sin(2 * Math.PI * fire * 2 * t) + .1 * Math.sin(2 * Math.PI * f1 * t);
    if (squealHz) v += .35 * Math.sin(2 * Math.PI * squealHz * t);
    if (tick) v += .3 * Math.sin(2 * Math.PI * f1 * .5 * t);
    out[i] = v + .05 * rnd();
  }
  return out;
}

/** Encode mono float samples as a 16-bit PCM WAV Blob/ArrayBuffer. */
export function wavBytes(samples, sampleRate) {
  const n = samples.length, buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, sampleRate, true); d.setUint32(28, sampleRate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); w(36, 'data'); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) d.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return buf;
}
