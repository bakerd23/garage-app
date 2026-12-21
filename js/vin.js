// Offline VIN decoding: check digit, model year, manufacturer (WMI), plant and serial.
const WMI = {
  '1FA': 'Ford (car)', '1FB': 'Ford (bus)', '1FC': 'Ford (chassis)', '1FD': 'Ford (incomplete)', '1FM': 'Ford (MPV/SUV)', '1FT': 'Ford (truck)', '1FV': 'Freightliner',
  '2FA': 'Ford Canada (car)', '2FM': 'Ford Canada (MPV/SUV)', '2FT': 'Ford Canada (truck)', '3FA': 'Ford Mexico (car)', '3FM': 'Ford Mexico (MPV/SUV)', '3FT': 'Ford Mexico (truck)',
  '1ME': 'Mercury (car)', '2ME': 'Mercury Canada', '4M2': 'Mercury (MPV)', '1LN': 'Lincoln (car)', '5LM': 'Lincoln (SUV)', '2LM': 'Lincoln Canada (SUV)',
  '1C4': 'Chrysler/Jeep (MPV)', '1J4': 'Jeep (MPV)', '1J8': 'Jeep (MPV)', '1C6': 'Ram (truck)', '2C3': 'Chrysler Canada (car)', '1G1': 'Chevrolet (car)', '1GC': 'Chevrolet (truck)', '1GN': 'Chevrolet (SUV)',
  '1HG': 'Honda (US)', '2HG': 'Honda Canada', 'JHM': 'Honda Japan', '4T1': 'Toyota (US car)', '5TD': 'Toyota (US MPV)', 'JTD': 'Toyota Japan', '1N4': 'Nissan (US car)', 'WBA': 'BMW', 'WVW': 'Volkswagen', 'KNA': 'Kia', 'KMH': 'Hyundai',
};
const PLANT_FORD = { A: 'Atlanta, GA', B: 'Oakville, ON', C: 'Ontario Truck', D: 'Ohio Assembly', E: 'Kentucky Truck', F: 'Dearborn, MI', G: 'Chicago, IL', H: 'Lorain, OH', J: 'Flat Rock, MI', K: 'Kansas City, MO', L: 'Michigan Truck, Wayne MI', M: 'Cuautitlán, MX', N: 'Norfolk, VA', P: 'Twin Cities, MN', R: 'Hermosillo, MX', S: 'Allen Park (pilot)', T: 'Edison, NJ', U: 'Louisville, KY', V: 'Louisville, KY (Kentucky Truck)', W: 'Wayne, MI', X: 'St. Thomas, ON', Y: 'Wixom, MI', Z: 'Hazelwood, MO' };
const YEAR = 'ABCDEFGHJKLMNPRSTVWXY123456789';
const TRANS = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9 };
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

export function vinCheckDigit(vin) {
  let sum = 0;
  for (let i = 0; i < 17; i++) { const c = vin[i]; const v = /\d/.test(c) ? +c : TRANS[c]; if (v == null) return null; sum += v * WEIGHTS[i]; }
  const r = sum % 11; return r === 10 ? 'X' : String(r);
}

/** Model years for the 10th character; cycles every 30 years. Picks the most recent year not in the future (+1). */
export function vinYear(c, nowYear = new Date().getFullYear()) {
  const i = YEAR.indexOf(c); if (i < 0) return null;
  let y = 1980 + i; while (y + 30 <= nowYear + 1) y += 30; return y;
}

export function decodeVin(raw, nowYear) {
  const vin = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const r = { vin, valid: false, errors: [] };
  if (vin.length !== 17) { r.errors.push(`A VIN has 17 characters; this has ${vin.length}.`); return r; }
  if (/[IOQ]/.test(vin)) r.errors.push('VINs never contain I, O or Q. Check for 1, 0 or 9.');
  const cd = vinCheckDigit(vin); r.checkOk = cd === vin[8];
  if (!r.checkOk) r.errors.push(`Check digit doesn't match (expected ${cd}, found ${vin[8]}). One character may be misread.`);
  r.wmi = vin.slice(0, 3); r.maker = WMI[r.wmi] || null;
  r.country = { 1: 'United States', 4: 'United States', 5: 'United States', 2: 'Canada', 3: 'Mexico', J: 'Japan', K: 'South Korea', W: 'Germany', S: 'United Kingdom', Z: 'Italy', V: 'France/Spain', L: 'China' }[vin[0]] || null;
  r.year = vinYear(vin[9], nowYear);
  r.plantCode = vin[10]; r.plant = /^[123]F|^[12]M|^[12]L|^5LM/.test(vin) ? PLANT_FORD[vin[10]] || null : null;
  r.serial = vin.slice(11);
  r.make = /^[123]F/.test(vin) ? 'Ford' : /^[124]M/.test(vin) ? 'Mercury' : /^[125]L/.test(vin) ? 'Lincoln' : /^1J|^1C4/.test(vin) ? 'Jeep/Chrysler' : r.maker?.split(' ')[0] || null;
  r.valid = r.checkOk && !/[IOQ]/.test(vin);
  return r;
}
