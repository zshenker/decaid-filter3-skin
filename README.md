# decaid-filter3-skin

A [Decaid](https://github.com/decentespresso/decaid) skin for brewing filter coffee on a Decent DE1 with the
Filter3 basket and the Filter3 profile. It shows the brew as it runs, records what happened, and suggests a
grind change for the next brew.

Built for a tablet on the DE1 in landscape (Teclast, iPad, iPad mini). It also works in a phone or desktop
browser. Light and dark modes follow the system setting.

## What it does

- **Brew:** set coffee, dose and grind, then brew. While it runs, a compact bar shows cup weight, time, the
  current phase and time left in it, a projection of whether it reaches the stop weight before the time end,
  and Stop. The rest of the screen is a chart in four stacked panels on one time axis: weight, flow (drain,
  machine and set flow), pressure and water temperature. An optional slurry check (off by default) prompts at
  100 s (Scott Rao) or 30 s (profile notes).
- **Water check:** a brew the tank can't finish is flagged before it starts, and stopped as it starts when
  started from the machine's COFFEE button (can be turned off).
- **Review:** yield, brew time, time to first drip, Wet 3 drain rate and peak pressure are saved
  automatically. You add stars, and optionally TDS, taste and notes. With a DiFluid R2 connected to Decaid,
  a reading taken on the R2 fills TDS by itself. EY uses the cup weight after the drip finishes.
- **Next brew:** suggests how far to change the grind (for example "0.5 finer"), from a small per-bean model
  fitted to about 1,300 past brews. It works from measured EY, and before a coffee has one it falls back to
  the brew curve, the slurry check and taste. See [docs/DESIGN.md](docs/DESIGN.md#grind-advice).
  A water-only test run (no coffee in the basket) is recognised and gives no advice.
- **Rinse:** one button rinses the basket with a fixed amount of water (50 g by default, − and + beside it) at Filter3's
  starting temperature, so the machine doesn't have to cool down for it, then switches back to Filter3 on its own.
- **Status:** group temperature and its target (the profile step's temperature while brewing), tank level and the scale
  battery, with warnings only when something needs attention. While the machine warms up: "Heating · ready
  in ~0:25", estimated toward the point where the DE1 actually reports ready.
- **Sleep:** a Sleep button in the navigation puts the machine to sleep. On the tablet a black screensaver with
  the time covers the screen and dims it while the machine sleeps; tapping it wakes the machine and restores
  brightness.
- **Settings:** grinder, slurry-check timing, rinse amount and temperature, the tank's full level, theme, and the Filter3
  profile: stop weight (written to the profile and to Decaid's stop-at-weight together) and each step's time,
  flow and temperature.

See [docs/DESIGN.md](docs/DESIGN.md) for the reasoning, including a review of the Filter3 profile and of
how Decaid stops a brew.

## Install

Download `decaid-filter3-skin.zip` from the latest release, then in Decaid open **Launcher → Skins**, open the
cogwheel menu, choose **Install skin → ZIP file**, and pick the file.

To install from GitHub instead: **Install skin → GitHub Release**, then enter `zshenker/decaid-filter3-skin`.

## Develop

```bash
npm install
npm run dev          # http://localhost:5173/?gateway=<decaid-host>:8080
npm test             # unit tests
npm run build        # type-check, build to dist/, and package release/decaid-filter3-skin.zip
```

When Decaid serves the skin, it talks to the API on port 8080 of the same host. In a browser, pass
`?gateway=host:port` once; the address is remembered, and can be changed in Settings.

To work without the machine, run Decaid from its repository in replay mode, which replays a recorded Filter3
brew:

```bash
scripts/sb-dev.sh start --platform macos --real --dart-define simulate=replay --preferred-machine-id MockReplayDe1
curl -s "localhost:8080/api/v1/devices/scan?connect=true"
```

`analysis/` holds the scripts that matched past brews to a Beanconqueror export, fitted the grind model, and
copy matched readings into Decaid. They keep data in `analysis/data/`, which is not committed.

## Sync with Beanconqueror

Beanconqueror has no API, but it writes a full backup whenever its data changes (one zip per day, kept for
seven days, in `Download/Beanconqueror_export/` on the phone). Copy that zip, or a manual export, to this
computer and run:

```bash
python3 -I analysis/sync_beanconqueror.py <decaid-host>:8080 <export folder or zip>           # dry run
python3 -I analysis/sync_beanconqueror.py <decaid-host>:8080 <export folder or zip> --apply
```

It downloads new Filter3 brews from Decaid (read-only), matches them to the export, and fills in coffee, grind,
dose, cup weight, TDS and EY. Brews already imported are skipped, and brews recorded through the skin only get
fields that are still empty. It also writes the open bags (not finished, not frozen) to the skin's coffee list.
Each brew is backed up before it is changed; `import_beanconqueror.py <host> analysis/data --restore --apply`
undoes the imports.

`scripts/peek-readonly.mjs URL OUTDIR [N]` screenshots a running skin (for example the tablet's, mid-brew) with
every request other than GET and HEAD blocked, so the page cannot change the machine, workflow or store; it lists the
writes it blocked. A copy opened mid-brew starts its chart at page load and shows no stage.

`scripts/smoke.mjs` drives the built skin in headless Chrome and saves screenshots (`static`, `brew`, `rinse`,
`rinse-adopt`, which arms a rinse as another screen would and reloads, `low-water`, which fakes a low tank and
starts a brew from outside the skin, `warmup`, which replays a warm-up over a faked machine stream, `grind-default`, `saver` (as the tablet's WebView: sleep, screensaver and brightness), or `r2`, which fakes a connected
refractometer). These modes write to the Decaid they point at: use a simulated instance, never the machine. In the Decaid repository, run it through `scripts/headless-chrome.sh run -- node …`.

## Licence

MIT
