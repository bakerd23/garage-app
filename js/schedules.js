// Factory maintenance schedules built into the app, for cars whose schedule was a separate booklet rather than
// part of the owner's manual. Facts only, transcribed from the booklet with its page numbers, so the reminders and
// the AI work from Ford's own intervals without the booklet itself being stored.

const FORD_2008 = "Ford 2008 Scheduled Maintenance Guide";

export const SCHEDULES = [
  {
    car: { name: 'Eastwood', year: 2008, make: 'Ford', model: 'Escape' },
    book: FORD_2008 + ' (Normal Schedule: Trucks, Fullsize Vans & SUVs, which covers the Escape)',
    items: [
      { item: 'Change engine oil and filter', everyMiles: 7500, everyMonths: 6, page: 5, note: 'Normal schedule maximum. Towing, heavy idling, dusty roads or off-road: every 5,000 mi or 6 months (p. 42-44).' },
      { item: 'Rotate tires and check tread depth', everyMiles: 7500, everyMonths: null, page: 15, note: 'Every 5,000 mi when towing or on dusty or unpaved roads (p. 42, 44).' },
      { item: 'Inspect brakes, steering, suspension, cooling hoses, CV boots and exhaust', everyMiles: 15000, everyMonths: null, page: 15, note: 'Brake pads, rotors, drums, lines and parking brake; steering linkage and ball joints; engine cooling system and hoses; half shaft boots; exhaust and heat shields. Brakes every 5,000 mi with heavy idling or low-speed driving (p. 43).' },
      { item: 'Replace cabin air filter', everyMiles: 15000, everyMonths: null, page: 15, note: 'If equipped. More often on dusty roads (p. 44).' },
      { item: 'Replace engine air filter', everyMiles: 30000, everyMonths: null, page: 16, note: 'Inspected at the 15,000 mi visits in between. As required on dusty roads (p. 44).' },
      { item: 'Replace fuel filter', everyMiles: 30000, everyMonths: null, page: 16, note: 'Every 15,000 mi with heavy idling, low-speed driving or dusty roads (p. 43-44).' },
      { item: 'Replace spark plugs', everyMiles: 90000, everyMonths: null, page: 23, note: 'Every 60,000 mi with heavy idling or long low-speed driving (p. 43).' },
      { item: 'Inspect drive belt', everyMiles: 30000, everyMonths: null, page: 23, note: 'Listed at 90,000 and 120,000 mi. Replace at 150,000 mi if not replaced in the last 100,000 mi (p. 28).' },
      { item: 'Replace PCV valve', everyMiles: 105000, everyMonths: null, page: 24, note: 'Light trucks under 6,000 lb GVW (the Escape), except 3V engines.' },
      { item: 'Change engine coolant (Motorcraft Premium Gold)', everyMiles: 45000, everyMonths: 36, page: 5, note: 'First change at 6 years or 105,000 mi, then every 3 years or 45,000 mi, whichever comes first.' },
      { item: 'Change automatic transaxle fluid', everyMiles: 150000, everyMonths: null, page: 28, note: 'Fluid and filter (no filter on the CD4E). Every 30,000 mi when towing, heavy idling, dusty roads or off-road (p. 42-44).' },
      { item: 'Change transfer case (PTU) fluid', everyMiles: 150000, everyMonths: null, page: 28, note: 'Four-wheel drive only. Every 60,000 mi when towing, heavy idling, dusty roads or off-road (p. 42-44).' },
    ],
    notes: [
      `${FORD_2008}, owner checks (p. 8). Every month: all lights, tire wear and pressure including the spare, engine oil level, washer fluid. Every 6 months: belts and seat latches, power steering fluid, wipers and washers, parking brake, lubricate hinges, latches and locks, door weatherstrips and drain holes, warning lamps, coolant level and strength, battery connections.`,
      `${FORD_2008}, special operating conditions (p. 42-45). Use these shorter intervals only if the car is mostly driven this way. Towing or car-top carrier: oil and filter every 5,000 mi or 6 months, tires every 5,000 mi, transaxle fluid every 30,000 mi, transfer case every 60,000 mi. Heavy idling or long low-speed driving: oil every 5,000 mi, 6 months or 200 engine hours, brakes and tires every 5,000 mi, fuel filter every 15,000 mi, transaxle fluid every 30,000 mi, spark plugs and transfer case every 60,000 mi. Dusty or unpaved roads: oil every 5,000 mi or 6 months, tires every 5,000 mi, fuel filter every 15,000 mi, transaxle fluid every 30,000 mi, air and cabin filters as required. Off-road: oil and tires every 5,000 mi or 6 months, transaxle fluid every 30,000 mi.`,
    ],
  },
];

const match = (c, v) => String(v.name).toLowerCase() === c.name.toLowerCase()
  || (+v.year === c.year && String(v.make).toLowerCase() === c.make.toLowerCase() && String(v.model).toLowerCase() === c.model.toLowerCase());

/** The built-in schedule for a car, if there is one. */
export const scheduleFor = v => v && SCHEDULES.find(s => match(s.car, v)) || null;
