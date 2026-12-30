# Filter3 for Decaid

A [Decaid](https://github.com/decentespresso/decaid) skin for brewing filter coffee on a Decent DE1 with the
[Filter3 basket](https://decentespresso.com/filter_basket) and the Filter3 profile. It shows the brew as it runs,
weighs the cup once it has drained, and suggests a grind change for the next brew.

Built for a tablet on the DE1 in landscape (Teclast, iPad, iPad mini). It also works in a phone or desktop
browser. Light and dark modes follow the system setting.

![The brew screen: coffee, dose and grind on the left, the last brew's chart on the right](docs/screenshots/brew.png)

## What it does

- **Brew:** set coffee, dose and grind, then brew. Before you start, the skin shows the cup weight to expect
  (the stop weight plus what your recent brews drained after the stop) and warns when recent brews suggest the
  profile would end before reaching the stop weight. While it runs, a compact bar shows cup weight, time, the
  current phase and time left in it, a projection of whether it reaches the stop weight before the time end,
  and Stop. The rest of the screen is a chart in four stacked panels on one time axis: weight, flow (drain,
  machine and set flow), pressure and water temperature. An optional slurry check (off by default) prompts at
  100 s (Scott Rao) or 30 s (profile notes).
- **Water check:** a brew the tank can't finish is flagged before it starts, and stopped as it starts when
  started from the machine's COFFEE button (can be turned off).
- **Review:** yield, brew time, time to first drip, Wet 3 drain rate and peak pressure are saved
  automatically. You add stars, and optionally TDS, taste and notes. With a DiFluid R2 connected to Decaid,
  a reading taken on the R2 fills TDS by itself. Yield is the cup weight once the drip has stopped: the skin
  keeps watching the scale after the brew and saves the weight when the carafe is lifted, or after 3 minutes
  if it stays on the scale.
- **Next brew:** suggests how far to change the grind (for example "0.5 finer"), from a small per-bean model
  built from that coffee's brews in Decaid. It works from measured EY, and before a coffee has one it falls
  back to the brew curve, the slurry check and taste. Its settings come from about 1,300 Filter3 brews on a
  Weber EG-1 (about 0.5 % EY per grind unit), so on another grinder treat the size of the step as a guide.
  See [docs/DESIGN.md](docs/DESIGN.md#grind-advice). A water-only test run (no coffee in the basket) is
  recognised and gives no advice.
- **History:** every Filter3 brew, grouped by day, with its chart, phase weights and the same review form, so
  TDS measured later still counts towards the advice.
- **Rinse:** one button rinses the basket with a fixed amount of water (50 g by default, − and + beside it) at
  Filter3's starting temperature, so the machine doesn't have to cool down for it, then switches back to
  Filter3 on its own.
- **Status:** group temperature and its target (the profile step's temperature while brewing), tank level, the
  scale battery and the flow calibration, with warnings only when something needs attention. Tapping the scale
  chip (or "No scale") opens the scale settings; tapping the calibration chip opens the Auto Flow Calibration
  plugin over the skin. While the machine warms up: "Heating · ready in ~0:25", estimated toward the point
  where the DE1 actually reports ready.
- **Sleep:** a Sleep button in the navigation puts the machine to sleep. On the tablet a black screensaver with
  the time covers the screen and dims it while the machine sleeps; tapping it wakes the machine and restores
  brightness.
- **Beanconqueror:** an iPhone Shortcut sends Beanconqueror's backup to the tablet whenever Beanconqueror
  closes. The skin fills coffee, grind, dose and TDS into matching brews and lists your open bags in the
  coffee picker ([below](#sync-with-beanconqueror)).
- **Settings:** the scale and machine first (scan, connect, disconnect and forget scales; the scale you connect
  becomes Decaid's preferred scale), then Decaid's stop-at-weight settings (look-ahead, needing a scale to start,
  and what the scale does while the machine sleeps; these apply to every skin), grinder, slurry-check timing, the
  tank's full level, rinse amount and temperature, wake times and sleeping when idle, Beanconqueror, every plugin
  with an on/off switch and its page (Auto Flow Calibration first), theme, and the Filter3 profile: stop weight
  (written to the profile and to Decaid's stop-at-weight together) and each step's time, flow and temperature.
  Inside the Decaid app, the **Decaid** section at the bottom switches to another installed skin or goes to
  Decaid's own dashboard for everything else.

See [docs/DESIGN.md](docs/DESIGN.md) for the reasoning, including a review of the Filter3 profile and of
how Decaid stops a brew.

## Screenshots

The screenshots come from Decaid's simulator, replaying a recorded Filter3 brew, with made-up coffees.

| | |
|---|---|
| ![A brew in progress: weight, time, phase and time left above the live chart](docs/screenshots/brewing.png) | ![The review after a brew: stars, yield, time, ratio, TDS with EY, taste and the grind advice](docs/screenshots/review.png) |
| Brewing | Review and grind advice |
| ![History grouped by day, with coffee, grind, yield, ratio, time, stars and TDS](docs/screenshots/history.png) | ![A past brew's chart beside its review](docs/screenshots/brew-detail.png) |
| History | A past brew |
| ![Settings: wake times, sleeping when idle, Beanconqueror sync status and plugins](docs/screenshots/settings.png) | ![The brew screen in dark mode](docs/screenshots/brew-dark.png) |
| Settings | Dark mode |

On a phone it switches to one column with a tab bar:

<img src="docs/screenshots/phone.png" alt="The brew screen on a phone" width="260">

## What you need

- A Decent DE1 running [Decaid](https://github.com/decentespresso/decaid) (tested with 0.9.6-beta.1), on the
  tablet or another device.
- A scale Decaid supports. Without one the skin still brews, but there is no stop at weight, cup weight or
  drain curve.
- The Filter3 basket and paper filters, and Decaid's Filter3 profile. If another profile is loaded, the brew
  screen offers **Load Filter3**, which takes the last Filter3 you used or Decaid's own.
- Optional: a DiFluid R2 for TDS, the Auto Flow Calibration plugin (bundled with Decaid), and Beanconqueror on
  an iPhone.

## Install

Download `decaid-filter3-skin.zip` from the [latest release](https://github.com/zshenker/decaid-filter3-skin/releases/latest),
then in Decaid open **Launcher → Skins**, open the cogwheel menu, choose **Install skin → ZIP file**, and pick
the file.

To install from GitHub instead: **Install skin → GitHub Release**, then enter `zshenker/decaid-filter3-skin`.
Installing a new version the same way updates it; if Decaid then opens its default skin instead, set Filter3
as the default again under **Launcher → Skins**.

## Sync with Beanconqueror

Beanconqueror has no API, but it rewrites a full backup zip whenever its data changes. An iPhone Shortcut sends
that backup straight to Decaid on the tablet each time Beanconqueror is closed, and the skin on the tablet does the
rest. No other computer is involved.

**On the tablet (the skin, automatically).** Every 5 seconds the skin checks Decaid's store key
`filter3-skin/bc-inbox`. When a backup is there, it:

- skips it if it is identical to the last one it processed (Settings shows when it last checked);
- matches Filter3 brews from the last 30 days that have no Beanconqueror data yet to Beanconqueror Filter3 brews,
  by time and cup weight, the same way the analysis scripts do;
- fills in coffee, roaster, grinder, grind, dose, cup weight, TDS and EY. On brews recorded through the skin it only
  fills fields that are still empty, so nothing entered on the tablet is replaced;
- updates the coffee picker: it lists the open bags (not finished, not frozen), newest added first, and the coffee
  chosen for the current brew. Coffees from brew history are offered only when Beanconqueror has no open bags, and
  then without the ones it has archived. **Frozen…** at the bottom of the list opens the frozen beans (frozen, not
  thawed, not finished) for a single brew: once that brew finishes, the brew screen goes back to the previous coffee,
  dose and grind, and that coffee's grind advice is kept;
- keeps a copy of each brew's previous values in `filter3-skin/bc-import-backup`, and the result in
  `filter3-skin/bc-sync`.

Only the copy of the skin running on the tablet processes the inbox, and never during a brew or rinse. Other copies
reload the coffee list within seconds of a sync.

**On the iPhone (once).** Build the shortcut on a Mac and AirDrop it to the iPhone:

```bash
python3 -I scripts/beanconqueror-shortcut.py <tablet>:8080 /tmp/unsigned.shortcut
shortcuts sign --mode anyone --input /tmp/unsigned.shortcut --output "Send Beanconqueror to Decaid.shortcut"
```

On import the iPhone asks for the home Wi-Fi name and the folder: Files › On My iPhone › Beanconqueror ›
Download › Beanconqueror_export, which holds one `Beanconqueror_automatic_export_…` zip per day (confirmed on an
iPhone on 2026-12-14). Signing goes through Apple's service. Or create the same shortcut by hand, named "Send
Beanconqueror to Decaid":

1. **Get Network Details** (Wi-Fi, Network Name), then **If** it is your home network (the rest goes inside the If).
2. **Get Contents of Folder**: Files › On My iPhone › Beanconqueror › Download › Beanconqueror_export.
3. **Filter Files**: Name begins with `Beanconqueror_automatic_export`, sort by Last Modified Date, Latest First,
   limit 1.
4. **Base64 Encode** the file, with Line Breaks set to **None**.
5. **Get Contents of URL**: `http://<tablet>:8080/api/v1/store/filter3-skin/bc-inbox`, Method **POST**,
   Request Body **JSON** with `name` (the file's Name), `sentAt` (Current Date) and `zipBase64` (the Base64
   Encoded text).

Then, under Automation, add **App › Beanconqueror › Is Closed › Run Immediately**, running that shortcut. Give the
tablet a fixed address in your router so the URL keeps working. Away from home the shortcut does nothing; the next
close at home sends a newer backup.

**From a computer (fallback).** `analysis/sync_beanconqueror.py` does the same from a manual or automatic export
on this computer:

```bash
python3 -I analysis/sync_beanconqueror.py <decaid-host>:8080 <export folder or zip>           # dry run
python3 -I analysis/sync_beanconqueror.py <decaid-host>:8080 <export folder or zip> --apply
```

It considers every Filter3 brew, not just the last 30 days, and backs up each brew to
`analysis/data/bc_import_backup.jsonl`; `import_beanconqueror.py <host> analysis/data --restore --apply` undoes it.

## Develop

```bash
npm install
DECAID_GATEWAY=http://<decaid-host>:8080 npm run dev   # then open http://localhost:5173/?gateway=localhost:5173
npm test             # unit tests
npm run build        # type-check, build to dist/, and package release/decaid-filter3-skin.zip
```

When Decaid serves the skin, it talks to the API on port 8080 of the same host. In a browser, pass
`?gateway=host:port` once; the address is remembered, and can be changed in Settings.

Current Decaid refuses API requests from pages it didn't serve, so a dev server can't call it directly. `npm run dev`
and `vite preview` forward `/api` and `/ws` to `DECAID_GATEWAY` (default `http://localhost:8080`), strip the
`Origin` header, and refuse other origins, as Decaid's skin docs describe. Point the page at the dev server itself
with `?gateway=localhost:5173` (or `:4173` for the preview). `scripts/smoke.mjs` sends its own API calls with plain
HTTP requests, because Node's `fetch` adds browser headers that Decaid refuses.

To work without the machine, run Decaid from its repository in replay mode, which replays a recorded Filter3
brew:

```bash
scripts/sb-dev.sh start --platform macos --real --dart-define simulate=replay --preferred-machine-id MockReplayDe1
curl -s "localhost:8080/api/v1/devices/scan?connect=true"
```

`analysis/` holds the scripts that matched past brews to a Beanconqueror export, fitted the grind model, and
copy matched readings into Decaid. They keep data in `analysis/data/`, which is not committed.

`scripts/peek-readonly.mjs URL OUTDIR [N]` screenshots a running skin (for example the tablet's, mid-brew) with
every request other than GET and HEAD blocked, so the page cannot change the machine, workflow or store; it lists the
writes it blocked. A copy opened mid-brew starts its chart at page load and shows no stage.

`scripts/smoke.mjs` drives the built skin in headless Chrome and saves screenshots (`static`, `brew`, `rinse`,
`rinse-adopt`, which arms a rinse as another screen would and reloads, `low-water`, which fakes a low tank and
starts a brew from outside the skin, `warmup`, which replays a warm-up over a faked machine stream, `grind-default`, `saver` (as the tablet's WebView: sleep, screensaver and brightness), `bc-sync` (as the tablet: sends a made-up Beanconqueror backup for the latest simulated brew, then the same one again), or `r2`, which fakes a connected
refractometer). These modes write to the Decaid they point at: use a simulated instance, never the machine. In the Decaid repository, run it through `scripts/headless-chrome.sh run -- node …`.

## Licence

MIT
