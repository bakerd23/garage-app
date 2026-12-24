# Rob's Garage

A garage app for a home mechanic, built as a Christmas present. It keeps every car's manuals, records and specs on your phone and computer, and puts AI to work as a shop assistant, diagnostician and co-pilot. The AI runs on **Google's Gemini for free** by default, with Anthropic's Claude available as a paid upgrade in Settings. The point is that the AI does the paperwork: you upload a manual, take a photo, say what you did, or plug in an OBD adapter, and the app files it.

**Open it:** https://bakerd23.github.io/garage-app/

## What it does

| Screen | What happens |
| --- | --- |
| **Garage** | The six cars (Arnold, Eastwood, Golfball, Frenchy, Zorro, Inglewood), what's due, recent work, spending per car, and a short **AI briefing** each day. |
| **Manuals** | Upload an owner's manual PDF. Every page is read on the phone so it can be searched. Then the AI reads it and **builds the car's spec sheet** (oil, coolant, transmission fluid, tire pressures, lug torque, bulbs, fuses) and **its maintenance schedule as reminders**, each one linked to its page. "Ask this manual" answers with page links that open the PDF at that page. |
| **Ask** | The shop assistant. It searches your manuals, reads each car's history, schedule, spec sheet and your tool list, looks at photos, and cites manual pages. Every conversation is saved and can be continued later, and it **remembers** (below). |
| **Memory** | What the AI knows about each car, and where each memory came from: conversations, diagnoses, FORScan reviews, or things he typed in. Edit or forget any of it, add one by voice, and search every past conversation, repair and diagnosis at once. |
| **Diagnose** | Describe a symptom or code. The AI runs one test at a time using tools you own, with the reading you should expect. Record each result as a number, pass/fail, by voice, or with a photo of the meter, and watch the ranked list of likely causes shift. Sessions are saved; the conclusion can be logged and turned into a job. |
| **Jobs** | The AI plans a job: parts (with part numbers), tools, torque specs, steps and time. **Hands-free mode** reads each step aloud and listens for "next", "back", "repeat", "torque", "parts" or any question. Finishing writes the log entry and updates the matching reminders. |
| **Live OBD** | Connect a Bluetooth LE or USB ELM327 adapter (or run the built-in **simulator**, with scenarios like a vacuum leak or a stuck thermostat). Live gauges and chart, a co-pilot that calls out problems in plain English (optionally with AI commentary every 90 seconds on Gemini, 30 on Claude), read/explain/clear trouble codes, and record a drive to analyze later. |
| **Sound** | Record 8 seconds of engine noise. You get a spectrogram, the strongest frequencies, and how each relates to engine orders at the RPM you enter (firing frequency, half-order, crank order, belt/bearing range). The AI interprets it. |
| **FORScan** | Import a FORScan data-log CSV (Ford PID names like `SHRTFT1`, `LONGFT2`, `VPWR`, `TFT` and misfire counters are understood). Lane chart with drag-to-zoom, cursor readout, calculated channels, **offline automatic checks** (fuel trims, bank 1 vs bank 2, warm-up, idle stability, O2 switching, charging voltage, transmission temperature, misfire counters, knock), a **fuel trim map** by RPM and load that names the pattern (vacuum leak, fuel delivery, MAF), an **X-Y plot**, a table of **this car's saved logs over time**, **"What should I record?"** (the AI picks the PIDs and the drive for a symptom), questions about the log answered in plain English, "plot fuel trims above 2000 rpm" by typing, a full **AI log analysis** (the strongest available model) that zooms to each finding, and **before/after comparison** where the AI judges whether the repair worked. Export PNG or CSV. |
| **Snap** (red camera button) | A photo of a part, leak, warning light, tire sidewall, receipt, VIN plate or odometer. The AI identifies it and offers to file it: VIN to the profile, tire size, mileage, a spec, or a log entry from a receipt. |
| **Log** | Say what you did, or snap the receipt, and the AI fills in the entry. Search, CSV export and a printable service history. |
| **Tools** | Tools on hand and a wishlist (a photo of the toolbox fills it in). The workbench and job planner only use tools you own. |
| **Settings / About** | AI service and key, usage meter, backup, theme, voice, the gift note, and the app tour. |

### First open: a tour
The first time the app opens it walks through every feature on the real screens, spotlighting each control with a short explanation (about two minutes, skippable). It shows once per device; replay it from About or Settings.

### Setup guide
A page (linked from the Garage page, Settings and the tour) listing what can go in: car details, past repairs, tools on hand, when things were last done, things the AI should know, a baseline FORScan log, extra manuals. Each part says why it helps the AI, gives examples, shows how much is in so far, and links to where it's added. Nothing is required up front; he can add things as he remembers them.

### It remembers
Regular chatbots forget a conversation when it ends. Here, every conversation is saved. When one goes quiet (or he starts a new chat or leaves the page), the AI reads it and writes down what's worth keeping: symptoms and when, readings, what was ruled out, parts fitted with part numbers and mileage, and plans. A concluded diagnosis and each FORScan review are written down too. Those memories go into the shop assistant, workbench, job planner, forecast, briefing and FORScan analysis, and the assistant can search every past conversation, repair, diagnosis and log review. When it uses a memory it says so, with a "remembered · date" chip. He sees "Remembered for next time" under an answer when it learns something, and the Memory page shows all of it.

## Put it on your phone

The Garage page shows these steps until the app has its icon.

- **iPhone (Safari):** open the link, tap **Share** (tap **•••** first if it isn't in the toolbar), then **Add to Home Screen**, then **Add**. Open the app from its new icon after that.
- **Android and computers (Chrome, Edge):** tap **Add it** on the Garage page, or use the browser menu's **Install app**.

It then opens full-screen like an app and works offline, except for the AI features. An iPhone keeps an icon's storage apart from Safari's, so the setup travels with the icon and his records arrive by sync; if the setup doesn't make it across, the app asks for the link to be pasted once.

## Turn on the AI (free, with Gemini)

The AI features use Google's **Gemini API free tier** by default, so nothing is billed.

1. Go to **https://aistudio.google.com/apikey** and sign in with any Google account.
2. Click **Create API key** and copy it (it starts with `AIza` or `AQ.`).
3. In the app, open **Settings**, check **AI service** says *Google Gemini (free)*, paste the key, tap **Save key**, then **Test**.

How the free tier works in the app:

- **Daily allowance.** Google gives each free key a daily allowance per model (the exact numbers are in AI Studio under rate limits, and Google changes them from time to time). The app asks Google which models the key can use, starts with the best one, and **moves to the next free model by itself** when one runs out. If every free model is used up, it says so and everything resets at midnight Pacific time. Settings shows today's request count and which models are used up.
- **Model tiers.** Quick jobs (the daily briefing, the live co-pilot) start on the lightest Flash-Lite model to save the allowance; deep FORScan analysis tries the strongest model first; everything else uses the best Flash model. You can pin a specific model in Settings.
- **Privacy.** On the free tier, Google may use what's sent to improve its products. Keep private details out of questions; car data, manuals and photos of parts are fine.
- The key is stored only in that browser on that device and is sent only to Google.

### Switching to Claude (paid, optional)

If he ends up using it a lot and the free allowance gets in the way, switch **Settings → AI service** to *Anthropic Claude*:

1. Sign up at **https://console.anthropic.com** (separate from a Claude.ai subscription) and add credit under **Billing** (minimum **$5**; leave auto-reload off so it can never spend more than you load).
2. Under **API Keys**, create a key (it starts with `sk-ant-`), paste it in Settings, **Save key**, **Test**.

Each service keeps its own key, so switching back and forth doesn't lose either. Settings shows a running cost estimate for Claude (the Anthropic Console has the real bill). Rough costs: a shop-assistant answer is about 3-8 cents; building a spec sheet from a manual about 10-15 cents; a deep log analysis 10-20 cents; the daily briefing a fraction of a cent. Typical use is a few dollars a month. Models on Claude: Sonnet 5.5 by default, Opus 5.5 for deep analysis, Haiku 5.5 for quick jobs.

## Setting up Dad's phone without touching it

His phone is **locked** to the car side of the app: a phone set up from the link hides the AI service, key, model, usage, gift note, garage name and the send-link card. He keeps everything about the cars, plus sync, backup, theme, text size, voice, the tour and the setup guide. AI errors there say to ask whoever set it up for a new link instead of pointing to settings he can't see. To show the full settings on a locked device, open the app's address with `#giver` on the end.

In **Settings → Send the app to Dad** on your own computer, make one link and text it to him. The same link goes on his phone and his computer. Tapping it opens the garage with the AI key already saved and your name on the gift note. Then the official owner's manuals download by themselves and get read on his phone (a progress card on the Garage page; he can use the app meanwhile). The link's contents stay after the `#`, which browsers never send to GitHub, and the app clears it from the address bar once read. The one exception is Safari on an iPhone, where the address keeps it while the "Put the garage on your Home Screen" steps are showing, so the icon can carry it. Anyone with the link can use his AI key and open his garage, so it shouldn't be passed on.

The manuals are the automakers' free PDFs. Mopar lets web apps download directly; Ford doesn't, so a copy of each sits in private storage on the giver's Cloudflare account (`relay/worker.js`, Workers KV, free). The relay hands a file out only with the secret code carried in the setup link; nothing about it is public. To set it up: `cd relay`, `npx wrangler login`, create the KV namespace and put its id in `wrangler.toml`, `node upload.mjs <pdf folder>`, `npx wrangler secret put CODE`, `npx wrangler deploy`, then put the worker's address in `RELAY` in `js/catalog.js`.

### Sync

A link made in a browser that has the relay code also carries a random **sync code** for his garage. Every device opened with it shares that garage: cars, repairs, reminders, notes, conversations, memories, diagnoses, jobs, tools, photos, FORScan logs and manuals he uploaded. (The official manuals download on each device instead.) It is also the backup: after a lost phone or cleared browser, open the link again and everything returns.

- Runs on the same Cloudflare worker, in a SQLite-backed Durable Object (free plan). Every request needs the family code and the garage's sync code; browsers are only let in from this app's address; sizes are limited.
- The latest edit to a record wins. Deletes are remembered so nothing comes back. Edits made offline wait on the device and go out later.
- The giver's own browser keeps its own garage and never mixes with his. Opening his link there changes nothing; use a private window to try it.
- Links made later from the same browser open the same garage. From another browser, paste an earlier link into the send card first.
- The AI key, theme, text size and usage counts stay on each device.
- Whoever owns the Cloudflare account could technically read what's stored there. It isn't end-to-end encrypted.

**Settings → Is it working for him?** (giver only) shows, per device: last used, whether the AI is answering, whether the free daily limit was hit, manuals ready, and recent error messages. Quoted text, links and keys are stripped from errors, and no questions, answers or records are shown. His Settings page says this is visible.

## Manuals pack

Manuals can be loaded ahead of time as one **pack file**: the PDFs plus the text of every page, already read and indexed, each tagged with its car. On the phone, open **Manuals → Choose pack file** (or **Settings → Restore from file**) and pick it. A pack only adds manuals: it matches each to its car by name, never replaces anything, and loading it twice adds nothing.

To make one: put the PDFs in a folder, named `<Car>-<title>.pdf` (for example `Arnold-2018-Ford-Flex-Owners-Manual.pdf`), then run `node tools/make-pack.mjs <folder> <pack.json>`. It runs the app locally and uploads each PDF through the real Manuals page. Owner's manuals belong to the automakers, so packs are for loading on your own device and stay out of this public repo.

## Backup

With sync on, a current copy of the garage is always in the Cloudflare storage. Without it, everything lives only in this browser. Either way a backup file is worth having now and then:

1. **Settings → Download backup** saves one `.json` file with everything, including manuals and photos.
2. **Settings → Restore from file** puts it back. Restoring replaces what's there, on every synced device.

## What each feature needs

| Feature | Needs |
| --- | --- |
| Records, manuals, search, FORScan plotting and offline checks, sound analyzer, OBD simulator | Any modern browser. Works offline. |
| Anything with AI | A free Gemini key (or a Claude key) in Settings and an internet connection. |
| **Bluetooth OBD** | Chrome or Edge on **Android, Windows, Mac or ChromeOS**, and a **Bluetooth Low Energy** ELM327 adapter (for example Vgate iCar Pro BLE, OBDLink CX, Veepeak BLE). Cheap "classic Bluetooth" adapters can't be reached from a web page. **iPhones can't do Web Bluetooth at all.** |
| **USB OBD** | Chrome or Edge on a computer, and a USB ELM327 cable. |
| Voice dictation and hands-free commands | Chrome, Edge or Safari (microphone permission). Firefox doesn't support it. |
| Read-aloud | Almost every browser. |
| Sound recording | Microphone permission. Hold the phone near the noise, away from fan noise. |

FORScan itself runs on a Windows laptop. Export a log there (Data Log → save as CSV), then import the CSV on the FORScan page.

## Decisions made while building

- **Hosting:** a plain static site on GitHub Pages (no build step, no server). Data leaves the device only as AI requests to the service picked in Settings (Google or Anthropic) and, with a setup link, as sync to the giver's own Cloudflare storage.
- **Gemini by default (free).** `js/ai.js` keeps one Anthropic-shaped interface for every feature and translates to Gemini's `streamGenerateContent` (SSE) underneath: system instructions, images as `inlineData`, tools as `functionDeclarations` with `parametersJsonSchema` (falling back to the older OpenAPI `parameters` if a model rejects it), forced structured output via `functionCallingConfig` mode `ANY`, and Gemini's **thought signatures echoed back exactly** as received (required for multi-step tool use on Gemini 3 and later). Models are discovered from the key's model list and ranked into per-tier fallback chains; a model that hits its daily free quota is skipped until midnight Pacific, short per-minute limits wait and retry. Gemini's thinking counts against the output limit, so requests leave 8k tokens of headroom.
- **Claude API version:** requests use `anthropic-version: 2026-10-21`, the current version per Anthropic's docs (the spec mentioned 2023-06-01, which still works; the newer one is recommended). Requests send no `temperature`, which that version removed.
- **Structured AI output** uses forced tool calls (the model must fill in a JSON schema), so spec sheets, plans and diagnoses are reliable to parse.
- **Manual intelligence** sends the AI the ~40 most relevant pages (found by on-device keyword search), not the whole PDF, which keeps each setup to roughly 10-15 cents on Claude and well within Gemini's free limits.
- **Seed data:** the six cars load on first run. Engines are filled in only where known (Flex 3.5L V6, Montego 3.0L V6). All six years are known; a car added later without one shows "year?" until a VIN photo via Snap fills it in.
- **Gift note:** on the About page (the first open shows the feature tour instead). The signature is blank; fill it in under Settings → Gift note.
- **Restore replaces** everything rather than merging, so the result is predictable.
- **pdf.js 3.11.174** is included in the repository (`vendor/`) so manuals work offline.

## For developers

```
npm install
npx playwright install chromium
npm test            # unit tests (node:test) + Playwright end-to-end tests
npm run serve       # http://localhost:4173
```

- `js/` holds plain ES modules: `ai.js` (Gemini and Claude clients behind one interface: SSE streaming, tool loop, image blocks, model fallback, usage tracking), `db.js` (IndexedDB and backup), `forscan.js` (CSV parser, expression engine, anomaly checks), `obd.js` (ELM327 protocol, BLE/USB transports, simulator), `dsp.js` (FFT, peaks, engine orders), `vin.js`, `dtc.js`, `md.js`, and one module per screen.
- Tests: `tests/unit` (parsers, expression engine, OBD parsing and simulator, DSP, both AI clients with a mocked `fetch`, including Gemini request translation, thought-signature echo, quota fallback and errors), and `tests/e2e` (every page at 390px and desktop in light and dark with no console errors, IndexedDB persistence across reloads, backup/restore, PDF upload/search/viewer with a generated PDF, FORScan import and tools, the OBD simulator, the sound analyzer, and every AI flow run twice, once against a mocked Anthropic API and once against a mocked Gemini API that speaks Gemini's wire format and, like the real one, rejects a tool turn whose thought signature was dropped).
- Sync tests run the real `relay/worker.js` in Node, with `node:sqlite` standing in for the Durable Object (`tests/cloud.js`), and drive two browsers against it. Node 22.13 or later.
- The app shell is served from the device first (`sw.js`), so **every change to an app file needs a new version**: bump `VERSION` in `sw.js` and `APP_VERSION` in `js/app.js`, and set `SHELL_HASH` to what `tests/unit/shell.test.js` prints. An update shows the second time the app is opened.
- FORScan's CSV layout isn't documented and no genuine export was on hand, so `parseLog` is tested on every plausible variation (separators, decimal commas, ms and clock time, units rows, gaps, encodings, 450,000 rows).
- GitHub Actions runs everything on each push (`.github/workflows/test.yml`).
- `reference/artifact-version.html` is the original claude.ai prototype this grew from.
