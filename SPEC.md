# Garage app: build spec

A Christmas gift (due December 25, 2026) for an engineer in his 50s who repairs the family's cars himself with a modest set of tools, and who is fascinated by AI. The app should make him say "wow": it's a useful garage tool and a showcase of what AI can do.

`reference/artifact-version.html` is the first version, built as a claude.ai artifact. It works there but relies on claude.ai-only APIs (`window.claude.use("db" | "assets" | "sample" | "dictation" | "tts" | "downloads")`). This repository replaces that with a standalone static site on **GitHub Pages**. Reuse its design, features and code where possible, such as the CSV parser, the expression engine, the chart, the car SVGs and the markdown renderer.

## Hard constraints

- **Static hosting only (GitHub Pages).** No server. Plain HTML/CSS/JS ES modules with no build step, or a build step that a GitHub Actions workflow runs. Libraries from a CDN, pinned to exact versions, or vendored.
- **Storage: local-first, using IndexedDB** for records, PDFs (as Blobs), photos (as Blobs) and saved logs. Add **backup export/import** (one JSON file, or a zip with blobs) so data can move between his phone and computer. Request persistent storage (`navigator.storage.persist()`). Stretch goal: optional sync.
- **AI (updated 2026-12-21): Google Gemini's free tier is the default provider; Claude stays available as a paid option in Settings.** Originally: **Anthropic Messages API called directly from the browser.** The user pastes their own API key in Settings, and it's stored only in localStorage. Never commit a key. Use header `anthropic-dangerous-direct-browser-access: true` plus `x-api-key` and `anthropic-version: 2023-06-01`. Default model `claude-sonnet-5-5`; offer `claude-opus-5-5` for the deep log analysis and `claude-haiku-5-5` for quick tasks. Stream responses (SSE). Use real tool use (a manual-search tool, service history, maintenance status, tool list) with a proper tool loop. Send images as base64 image blocks. Track token usage from each response's `usage` field and show a **running cost estimate** in Settings (Sonnet 5.5 $2/$10 per MTok in/out; Opus 5.5 $4/$20; Haiku 5.5 $0.10/$0.50). Hide or disable the AI controls, with a friendly "add your key in Settings" prompt, when no key is set. Handle errors (401, 429, overloaded) gracefully. Check the Claude API docs (platform.claude.com/docs) for the exact request format.
- **Voice:** Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) for dictation, and `speechSynthesis` for read-aloud. Feature-detect both and hide the controls when unsupported.
- **Installable PWA:** manifest plus service worker, so it works offline (everything except AI) and installs to his phone's home screen. Mobile-first: he'll use it on a phone in the garage.
- No secrets, personal emails or names in the repo. The vehicle nicknames and the gift note below are fine.

## Seed data (load on first run if the database is empty)

Vehicles (nickname: car). Colors are the real paint colors (updated 2026-12-21); he can change them.
- Arnold: 2018 Ford Flex, gray (#7d8389)
- Eastwood: 2008 Ford Escape, white (#f2f1ec)
- Golfball: 2005 Mercury Montego, white (#f2f1ec)
- Frenchy: 2015 Jeep Wrangler, yellow (#f2c318)
- Zorro: 2013 Ford Edge, black (#1c1c1c)
- Inglewood: 2011 Ford Taurus, white (#f2f1ec)

Gift note, on the About page (first open shows a guided feature tour instead). It's editable in Settings, and the signature is blank until the giver fills it in:

> **Merry Christmas, Dad**
>
> For all the Saturdays in the garage. Every car in this family has run a little longer because of you.
>
> Now Arnold, Eastwood, Golfball, Frenchy, Zorro and Inglewood each have their own records, their manuals are in your pocket, and you've got a shop assistant that never gets tired of questions. It was built by AI, which seemed right for you.
>
> I hope you love it.

## Features (everything in the reference, plus more)

Core, from the reference: garage overview, vehicle profiles with photos, maintenance reminders (mileage and/or months, with a typical-schedule preset), service log (parts, cost, hours, notes, photos, completes reminders), AI quick-fill from text, voice or a receipt photo, CSV and printable-report export, shop-assistant chat with manual citations that open the PDF at the page, manual upload with pdf.js text extraction and search, "ask this manual", FORScan CSV import with a lane chart (drag zoom, cursor, stats, calculated channels, AI "plot this" commands, AI log analysis that zooms to findings), tool inventory and wishlist, About page with "how this was built by AI", AI maintenance forecast.

### Direction from the giver (most important)

He's already an organized person, so **this must not feel like a spreadsheet of car info.** Put the effort into useful functionality and impressive AI. Records should be **captured by AI** (voice, a photo, a FORScan log, a manual) rather than typed into forms. The forms stay as a fallback and for editing. Every main screen should have something the AI does that a plain app couldn't. Spend most of the build time on the items below, not on CRUD polish.

AI showcase features, highest priority first:
1. **Manual intelligence.** When a manual PDF is uploaded, the AI reads it and automatically builds the vehicle's spec sheet: fluid types and capacities, tire pressures, bulb types, fuse locations and the maintenance schedule, which becomes reminders. Every fact links to its page. He uploads one PDF and the car is fully set up. "Ask the manual" answers with page citations that open the PDF at the right page.
2. **Live OBD-II with an AI co-pilot** (Web Bluetooth / Web Serial ELM327, plus a simulator). It shows live gauges and charts, and the AI watches the stream and calls out anomalies in plain English ("short-term trim went to +18% at idle, which points to a vacuum leak"). It also reads, explains and clears DTCs.
3. **Diagnostic workbench.** He describes a symptom or code, and the AI runs a guided session: one test at a time, using the tools he owns, with expected readings. He records each result (by voice, a number, or a photo of the meter), and the AI updates its reasoning, showing a visible list of ranked likely causes that shifts as evidence comes in. The session is saved to the history.
4. **Hands-free job mode.** The AI produces a procedure with parts, tools, torque specs and a time estimate, then reads each step aloud. He says "next", "repeat" or "what torque?" by voice, so nothing is touched with greasy hands. Finishing the job writes the log entry automatically.
5. **Engine sound analyzer.** Record engine audio with the microphone (getUserMedia), show a live spectrogram, and compute dominant frequencies and how they relate to RPM orders (an engineer will love this). Send the frequency summary and his description to the AI for interpretation, such as a belt squeal, lifter tick, exhaust leak or bearing.
6. **Snap and identify.** A photo of a part, a leak, a warning light, a tire sidewall, a receipt or a VIN plate gets identified, and the AI files it in the right place (a log entry, a spec, the VIN on the profile).
7. **Garage briefing** on open: a short AI summary across the fleet of what's due, what was flagged recently, and suggestions such as seasonal prep.
8. **FORScan:** Ford PID names, a fuel-trim map by RPM and load, X-Y plots, trends across saved logs, AI-planned recordings, questions about a log, AI analysis that zooms to findings, "plot this" commands, before/after comparison where the AI judges whether the repair worked, and offline auto-detection of anomalies even without AI.
9. **Memory.** He worries that AI forgets earlier conversations about his repairs. Save every conversation, keep durable facts as memories (learned by the AI, or typed in by him), feed them to every AI feature, let the assistant search all past work, and show it: cite memories in answers, show what was learned, and a Memory page to see, edit and search it all.
10. **A guided tour** on first open that spotlights every feature on the real screens (no gift-note popup).

Other ideas, lower priority:
1. **Live OBD-II over Web Bluetooth / Web Serial (ELM327)** in Chrome on Android or desktop: connect to a BLE or USB ELM327 adapter, read and clear DTCs, show live PIDs (RPM, ECT, STFT/LTFT, MAF, speed, load, O2) as gauges and a scrolling chart, record a session as a log, and have the AI analyze it. Implement the AT init sequence and standard Mode 01/03/04/07 parsing. Feature-detect and degrade gracefully, and include a simulator mode so it can be demoed without an adapter.
2. **DTC lookup:** a built-in table of common generic P0xxx codes with descriptions. The AI explains a code for his specific vehicle and builds a test plan from the tools he owns.
3. **Guided diagnostic sessions:** a step-by-step "workbench" where the AI proposes one test at a time, he records each result (readings, pass/fail, photo), and the session is saved to the vehicle's history.
4. **Job planner:** the AI produces a parts list, tools needed, torque specs, time estimate and a checklist. He ticks items off during the job, and finishing it turns into a log entry.
5. Fuel-economy tracker with anomaly alerts, a cost dashboard with charts (per car per year), parts and warranty tracking, and a VIN decoder (WMI/model year from VIN characters, offline).
6. Polished FORScan tools: overlay before/after logs, export a chart as PNG, more calculated-channel helpers.

## Quality bar

- **Test everything.** Write automated tests: unit tests for the parsers and expression engine, plus end-to-end tests with Playwright against a local static server covering every page and feature, including IndexedDB persistence across reloads, backup and restore, PDF upload and search (generate a small test PDF), FORScan import, and the OBD simulator. Mock the Anthropic API in the e2e tests so the AI flows (streaming, tool loop, images, errors) are exercised without a real key. Make sure the AI request format matches the real API.
- Test at phone width (390px) and desktop, in light and dark mode. No console errors.
- Design: keep the reference's look (toolbox-red header, Barlow Condensed + Barlow, concrete-grey cards, drawn car silhouettes) and make it feel like a shipped product.
- Keep `README.md` current: what the app does, how to open it, how to get an API key, how backup works, and what each feature needs (for example, Bluetooth OBD needs Chrome on Android or desktop).
