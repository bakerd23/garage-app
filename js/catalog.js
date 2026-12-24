// Official owner's manuals for the family's cars, loaded on the phone the first time the app opens.
// They are the automakers' free PDFs. Ford's server doesn't let web apps download them, so a copy of each
// is kept in private storage on the giver's Cloudflare account (relay/worker.js), handed out only with the
// secret code that comes in the setup link. Without the code the app tries the automaker's server directly,
// which works for Mopar (the Jeep).

/** Address of the deployed relay (relay/worker.js). Not a secret. */
export const RELAY = 'https://garage-relay.dads-garage.workers.dev';

/** The relay in use: RELAY, unless this browser was pointed at a test relay (localStorage garage-relay). */
export const relayBase = () => { try { return localStorage.getItem('garage-relay') || RELAY; } catch { return RELAY; } };
/** The secret code for the relay, saved from the setup link. */
export const relayCode = () => { try { return localStorage.getItem('garage-relay-code') || ''; } catch { return ''; } };

const FORD = 'https://www.fordservicecontent.com/Ford_Content/';

/** One entry per official document. `car` picks the vehicle by year, make and model, or by name. */
export const OFFICIAL = [
  { car: { name: 'Arnold', year: 2018, make: 'Ford', model: 'Flex' }, title: "2018 Ford Flex Owner's Manual", file: 'Arnold-2018-Ford-Flex-Owners-Manual.pdf', url: FORD + 'Catalog/owner_information/2018-Ford-Flex-Owners-Manual-version-2_om_EN-US-EN-CA_02_2018.pdf', mb: 6.3 },
  { car: { name: 'Eastwood', year: 2008, make: 'Ford', model: 'Escape' }, title: "2008 Ford Escape Owner's Manual", file: 'Eastwood-2008-Ford-Escape-Owners-Manual.pdf', url: FORD + 'catalog/owner_guides/08204og3e.pdf', mb: 2.7 },
  { car: { name: 'Eastwood', year: 2008, make: 'Ford', model: 'Escape' }, title: '2008 Ford Escape Maintenance Guide', file: 'Eastwood-2008-Ford-Escape-Maintenance-Guide.pdf', url: FORD + 'catalog/owner_guides/08frdmg3e.pdf', mb: 0.3 },
  { car: { name: 'Golfball', year: 2005, make: 'Mercury', model: 'Montego' }, title: "2005 Mercury Montego Owner's Manual", file: 'Golfball-2005-Mercury-Montego-Owners-Manual.pdf', url: FORD + 'catalog/owner_guides/05mgoog2e.pdf', mb: 2.3 },
  { car: { name: 'Frenchy', year: 2015, make: 'Jeep', model: 'Wrangler' }, title: "2015 Jeep Wrangler Owner's Manual", file: 'Frenchy-2015-Jeep-Wrangler-Owners-Manual.pdf', url: 'https://vehicleinfo.mopar.com/assets/publications/en-us/Jeep/2015/Wrangler/255.pdf', mb: 5.7 },
  { car: { name: 'Zorro', year: 2013, make: 'Ford', model: 'Edge' }, title: "2013 Ford Edge Owner's Manual", file: 'Zorro-2013-Ford-Edge-Owners-Manual.pdf', url: FORD + 'catalog/owner_guides/13edgom4e.pdf', mb: 7.4 },
  { car: { name: 'Inglewood', year: 2011, make: 'Ford', model: 'Taurus' }, title: "2011 Ford Taurus Owner's Manual", file: 'Inglewood-2011-Ford-Taurus-Owners-Manual.pdf', url: FORD + 'catalog/owner_guides/11tauog3e.pdf', mb: 2.7 },
];

/** Where the app downloads an entry: the private relay when this phone has the code, otherwise the automaker. */
export function fetchUrl(entry, relay = relayBase(), code = relayCode()) {
  return code && entry.file ? relay.replace(/\/$/, '') + '/m/' + encodeURIComponent(entry.file) + '?t=' + encodeURIComponent(code) : entry.url;
}

const norm = s => String(s ?? '').trim().toLowerCase();
/** The garage's vehicle for an entry: same year, make and model first (survives a rename), then same name. */
export function carFor(entry, vehicles) {
  const c = entry.car;
  return vehicles.find(v => String(v.year) === String(c.year) && norm(v.make) === norm(c.make) && norm(v.model) === norm(c.model))
    || vehicles.find(v => norm(v.name) === norm(c.name)) || null;
}
