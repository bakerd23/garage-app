# Dad's Garage

A garage app for a home mechanic, built as a Christmas present. It keeps every car's manuals, records and specs on your phone, and puts Claude (Anthropic's AI) to work as a shop assistant, diagnostician and co-pilot. The point is that the AI does the paperwork: you upload a manual, take a photo, say what you did, or plug in an OBD adapter, and the app files it.

**Open it:** https://bakerd23.github.io/garage-app/

## What it does

| Screen | What happens |
| --- | --- |
| **Garage** | The six cars (Arnold, Eastwood, Golfball, Frenchy, Zorro, Englewood), what's due, recent work, spending per car, and a short **AI briefing** each day. |
| **Manuals** | Upload an owner's manual PDF. Every page is read on the phone so it can be searched. Then Claude reads it and **builds the car's spec sheet** (oil, coolant, transmission fluid, tire pressures, lug torque, bulbs, fuses) and **its maintenance schedule as reminders**, each one linked to its page. "Ask this manual" answers with page links that open the PDF at that page. |
| **Ask** | The shop assistant. It searches your manuals, reads each car's history, schedule, spec sheet and your tool list, looks at photos, and cites manual pages. |
| **Diagnose** | Describe a symptom or code. Claude runs one test at a time using tools you own, with the reading you should expect. Record each result as a number, pass/fail, by voice, or with a photo of the meter, and watch the ranked list of likely causes shift. Sessions are saved; the conclusion can be logged and turned into a job. |
| **Jobs** | Claude plans a job: parts (with part numbers), tools, torque specs, steps and time. **Hands-free mode** reads each step aloud and listens for "next", "back", "repeat", "torque", "parts" or any question. Finishing writes the log entry and updates the matching reminders. |
| **Live OBD** | Connect a Bluetooth LE or USB ELM327 adapter (or run the built-in **simulator**, with scenarios like a vacuum leak or a stuck thermostat). Live gauges and chart, a co-pilot that calls out problems in plain English (optionally with Claude commenting every 30 seconds), read/explain/clear trouble codes, and record a drive to analyze later. |
| **Sound** | Record 8 seconds of engine noise. You get a spectrogram, the strongest frequencies, and how each relates to engine orders at the RPM you enter (firing frequency, half-order, crank order, belt/bearing range). Claude interprets it. |
| **FORScan** | Import a FORScan data-log CSV. Lane chart with drag-to-zoom, cursor readout, calculated channels, **offline automatic checks** (fuel trims, warm-up, idle stability, O2 switching), "plot fuel trims above 2000 rpm" by typing, a full **AI log analysis** (Opus) that zooms to each finding, and **before/after comparison** where Claude judges whether the repair worked. Export PNG or CSV. |
| **Snap** (red camera button) | A photo of a part, leak, warning light, tire sidewall, receipt, VIN plate or odometer. Claude identifies it and offers to file it: VIN to the profile, tire size, mileage, a spec, or a log entry from a receipt. |
| **Log** | Say what you did, or snap the receipt, and Claude fills in the entry. Search, CSV export and a printable service history. |
| **Tools** | Tools on hand and a wishlist (a photo of the toolbox fills it in). The workbench and job planner only use tools you own. |
| **Settings / About** | API key and cost meter, backup, theme, voice, the gift note. |

## Put it on your phone

- **iPhone (Safari):** open the link, tap Share, then **Add to Home Screen**.
- **Android (Chrome):** open the link, tap the ⋮ menu, then **Install app** (or Add to Home screen).

It then opens full-screen like an app and works offline, except for the AI features.

## Turn on the AI (Anthropic API key)

The AI features use your own Anthropic account, billed per use. Normal home use is typically a few dollars a month.

1. Go to **https://console.anthropic.com** and sign up (this is separate from a Claude.ai subscription).
2. Under **Billing**, add credit. The minimum is **$5**.
3. Under **API Keys**, click **Create Key**, give it a name like "Garage", and copy it (it starts with `sk-ant-`).
4. In the app, open **Settings**, paste the key, tap **Save key**, then **Test**.

The key is stored only in that browser on that device and is sent only to Anthropic. Settings shows a running estimate of what you've spent (your Anthropic Console shows the real bill). Rough costs: a shop-assistant answer is about 1-3 cents; building a spec sheet from a manual is about 10-15 cents; an Opus log analysis is about 5-10 cents; the daily briefing is a fraction of a cent.

Models: Sonnet 5.5 by default, Opus 5.5 for deep FORScan analysis, Haiku 5.5 for quick jobs (briefing, live co-pilot). You can change the default in Settings.

## Backup

Everything lives on the device you're using (in the browser's storage), not in the cloud. To keep it safe, or to move it between phone and computer:

1. **Settings → Download backup** saves one `.json` file with everything, including manuals and photos.
2. On the other device, **Settings → Restore from file**. Restoring replaces what's on that device.

Do a backup now and then, and email it to yourself or put it in a cloud drive. Installing the app to the home screen also tells the browser not to clear its storage.

## What each feature needs

| Feature | Needs |
| --- | --- |
| Records, manuals, search, FORScan plotting and offline checks, sound analyzer, OBD simulator | Any modern browser. Works offline. |
| Anything with Claude | An API key in Settings and an internet connection. |
| **Bluetooth OBD** | Chrome or Edge on **Android, Windows, Mac or ChromeOS**, and a **Bluetooth Low Energy** ELM327 adapter (for example Vgate iCar Pro BLE, OBDLink CX, Veepeak BLE). Cheap "classic Bluetooth" adapters can't be reached from a web page. **iPhones can't do Web Bluetooth at all.** |
| **USB OBD** | Chrome or Edge on a computer, and a USB ELM327 cable. |
| Voice dictation and hands-free commands | Chrome, Edge or Safari (microphone permission). Firefox doesn't support it. |
| Read-aloud | Almost every browser. |
| Sound recording | Microphone permission. Hold the phone near the noise, away from fan noise. |

FORScan itself runs on a Windows laptop. Export a log there (Data Log → save as CSV), then import the CSV on the FORScan page.

## Decisions made while building

- **Hosting:** a plain static site on GitHub Pages (no build step, no server). Data never leaves the device except AI requests to Anthropic.
- **API version:** requests use `anthropic-version: 2026-10-21`, the current version per Anthropic's docs (the spec mentioned 2023-06-01, which still works; the newer one is recommended). Requests send no `temperature`, which that version removed.
- **Structured AI output** uses forced tool calls (the model must fill in a JSON schema), so spec sheets, plans and diagnoses are reliable to parse.
- **Manual intelligence** sends Claude the ~40 most relevant pages (found by on-device keyword search), not the whole PDF, to keep each setup to roughly 10-15 cents.
- **Seed data:** the six cars load on first run. Engines are filled in only where known (Flex 3.5L V6, Montego 3.0L V6). Frenchy, Zorro and Englewood have no year yet: the cards show "year?". A VIN photo via Snap fills in the year automatically.
- **Gift note:** shown full-screen the first time the app opens and on the About page. The signature is blank; fill it in under Settings → Gift note.
- **Restore replaces** everything rather than merging, so the result is predictable.
- **pdf.js 3.11.174** is included in the repository (`vendor/`) so manuals work offline.

## For developers

```
npm install
npx playwright install chromium
npm test            # unit tests (node:test) + Playwright end-to-end tests
npm run serve       # http://localhost:4173
```

- `js/` holds plain ES modules: `ai.js` (Messages API client: SSE streaming, tool loop, image blocks, cost tracking), `db.js` (IndexedDB and backup), `forscan.js` (CSV parser, expression engine, anomaly checks), `obd.js` (ELM327 protocol, BLE/USB transports, simulator), `dsp.js` (FFT, peaks, engine orders), `vin.js`, `dtc.js`, `md.js`, and one module per screen.
- Tests: `tests/unit` (parsers, expression engine, OBD parsing and simulator, DSP, the API client with a mocked `fetch`), and `tests/e2e` (every page at 390px and desktop in light and dark with no console errors, IndexedDB persistence across reloads, backup/restore, PDF upload/search/viewer with a generated PDF, FORScan import and tools, the OBD simulator, the sound analyzer, and every AI flow with the Anthropic API mocked at the network layer: streaming, the tool loop, images, structured output and errors).
- GitHub Actions runs everything on each push (`.github/workflows/test.yml`).
- `reference/artifact-version.html` is the original claude.ai prototype this grew from.
