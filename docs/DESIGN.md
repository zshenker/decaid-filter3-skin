# Filter3 skin: design

A Decaid skin for brewing filter coffee with the Decent Filter3 basket and the
Filter3 profile. Version 1 targets Filter3 only; other pour-over profiles come
later.

## Targets

| Target | Layout |
|---|---|
| Teclast tablet on the DE1, landscape (primary) | Two columns, side navigation rail |
| iPad / iPad mini on the DE1, landscape | Same as above |
| Phone, any browser | One column, bottom tab bar |
| Desktop or tablet browser | Follows width: two columns at 900 px and wider |

The look follows iOS and Android conventions: system fonts, grouped cards,
segmented controls, large touch targets (48 px), and light and dark
modes that follow the system setting, with a manual override.

## What the Filter3 brew looks like

Sources: the bundled Decaid `filter3.json`, the Filter3 profile on the
tablet, four recorded shots read from it on 2026-12-13, and Scott Rao's
Filter3 write-ups (links at the end).

- 22 g of very coarse coffee, a Filter3 paper, 3:1 pre-wet, 30 s bloom, then
  slow-flow stages with a declining temperature. Brew time is about 4 minutes.
- Targets from Rao: EY about 22–23 %, TDS 1.4–1.5 %. If the cup is too
  strong, dilute with 30–40 g of water.
- Grind is the only flow lever. Rao's check: about 100 s in, look at the
  slurry. About 50 % up the basket is right. 60 % or more means go coarser next
  time. Below 40 % means go finer. The notes in the bundled profile give a
  different check: about 30 s in, 2–4 cm of water above the grounds. The skin
  supports both and defaults to Rao's 100 s check.
- Pressure stays at 1.3–1.8 bar on the tablet's shots. An espresso pressure
  gauge has nothing to show here. What matters is cup weight, how fast the bed
  drains, and which phase is running.

### The profile on the tablet (reviewed 2026-12-13)

The tablet runs a tuned Filter3, not the bundled one:

| Step | Seconds | Flow (ml/s) tablet / bundled | Temp °C |
|---|---:|---|---:|
| Prewet | 15 (75 ml limit) | 4.6 / 5.0 | 94 |
| Bloom | 30 | 0 | 94 |
| Wet 1a | 30 | 1.2 / 1.1 | 92 |
| Wet 1b | 30 | 1.2 / 1.1 | 92 |
| Wet 2 | 60 | 1.2 / 1.1 | 90 |
| Wet 3 | 100 | 1.0 / 1.1 | 88 |
| Drawdown | 10 | 0 | 88 |

Both stop conditions are present and should stay:

- **Time end:** the steps add up to 275 s. When the last step finishes, the
  profile ends.
- **Stop at weight:** 295 g, set both as the profile's `target_weight` and
  as the workflow's `context.targetYield`.

Findings:

1. **Decaid stops at weight using `context.targetYield` only.** The
   profile's `target_weight` never stops a shot (`ShotSequencer` reads
   `workflow.context.targetYield`). The default workflow carries an espresso
   target of 36 g, so loading Filter3 without also setting the yield would stop
   the brew at 36 g. The skin always writes both values together.
2. **Weight usually wins, but the margin is small.** In three de1app shots the
   brew hit 295 g in Wet 3, at 236–257 s, well before the 275 s time end. The
   one shot brewed in Decaid (2026-12-13 08:28) ended on time at 285 g: first
   drip came at 21 s instead of 9–14 s, and every phase ran about 5–30 g
   behind. The programmed water is about 313 ml, so 295 g leaves little slack
   for retention. The skin shows which condition will trigger first and
   records which one did.
3. **`beverage_type` is `espresso` on the tablet.** The bundled profile says
   `pourover`. Decaid treats the two the same when stopping and saving a shot,
   but other tools (Visualizer and history filters) use the label. Changing it
   changes the profile hash. Left for the owner to decide.
4. **Dose is never recorded.** The de1app imports store 0 g, and the Decaid
   shot stored the 18 g workflow default. TDS, EY and rating are 0 on every
   one of about 1,330 Filter3 shots. Logging has to take almost no effort, or
   it won't happen.
5. **The machine's volume estimate is unreliable for this profile.** The
   Decaid shot reported 242 ml of water against 285 g in the cup. The skin
   uses the scale, not machine volume, for anything shown as output.

## Screens

Every element has to earn its place. The status bar shows exceptions only;
each screen has one primary action; labels are as short as the meaning allows.

### Status bar

Group temperature and the group target ("Group 93.3° / 94°"), at rest and
while brewing, when the group target is the current profile step's
temperature. The water (mix) temperature is not shown here: while pouring the
DE1 sets its mix target well below the step temperature to cool a hot group
(on 2026-12-13, 82–88° mix targets for 92° steps, while the group held within
about 1.5° of each step), so "water against its target" looked 10° off when
the brew was on target. A target below 40° is dropped. Tank percentage (in 5 %
steps, from the median of the last 30 s of level readings: the sensor swings
by about ±2.5 mm, ±80 ml, even at rest), adding
"Refill", "Too low for a brew" or "1 brew left" only when it matters. The
scale ("Scale 85%" with its battery when it reports one, amber at 20 % or
below; "No scale" when none is connected), which opens Settings at the scale.
The flow calibration line from the Auto Flow Calibration plugin's `skin`
endpoint ("Cal M×0.920", "Cal —"), refreshed by its `changed` socket, which
opens the plugin's page.

### Screensaver and brightness

Only the copy of the skin running inside Decaid's WebView on the tablet
(detected from the user agent, as Streamline does) touches the screen: the
brightness API controls the tablet whichever device calls it. The cover is a
pure function of the machine's confirmed state, so a stale frame can't undo it.

- When the machine is confirmed asleep (including when the skin loads while
  it sleeps), a black cover with the time and "Tap to wake" fills the screen
  and brightness drops to 10. The brightness in use before is remembered in
  `filter3-skin/brightness`.
- Tapping the cover wakes the machine and restores the remembered brightness
  (or 100, which hands brightness back to the OS). The cover stays down for up
  to 3 s while the wake is confirmed.
- On load or wake with brightness still at or below 10 (left by a sleep, or by
  another skin's screensaver), it is restored. A brightness set elsewhere
  above 10 is left alone.
- Touching the skin sends a presence heartbeat (`POST
  /api/v1/machine/heartbeat`, at most every 30 s) so Decaid's auto-sleep timer
  counts it as use.
- The wake-lock is left to Decaid.

On a tablet-sized screen the brew screen does not scroll, and the page never
bounces or scrolls past its edges. Text is not selectable outside inputs.

### Navigation rail

Brew, History, Settings at the top. At the bottom, Sleep (Wake while asleep;
disabled during a brew or rinse) and, inside the Decaid app, a button back to
the Decaid dashboard. Status chips also appear for "Not connected", "Asleep",
"Heating", "Rinsing", "Busy", "Needs attention" and "No scale".

### Brew (home)

Two columns on the tablet: a control card on the left and the chart on the
right. One column on a phone.

**Ready** (left card):

- Scale weight with Tare.
- Coffee (recent names, or New…), Dose (step 0.5 g, with the expected cup as a
  hint, see *Cup estimate*) and Grind. These write straight to the workflow context, so
  Decaid saves them with the shot. With nothing set, Dose is 22 g and Grind is
  the last grind used, or 2.0; a grind of 0 or below counts as not set. When
  Filter3 is loaded without a grind, the skin writes the grind it shows into
  the workflow, so a brew that is never reviewed still records it.
- "Press COFFEE to start" on a machine with a group-head controller (the
  tablet's DE1Pro has one: Decaid cannot start a brew remotely, see
  `doc/device-notes/de1.md`), or a Start button otherwise. When the machine is
  not ready, this line becomes "Asleep" with Wake, "Heating · ready in ~0:25"
  over "Group 77° / 94°" (see *Warm-up*), "Busy" or "Refill the water tank." When the usable water (above the DE1's refill
  point) is less than the Filter3 profile's programmed water, it becomes "Not
  enough water to finish a brew: about 118 ml short. Refill the tank." and
  Start is not offered. See *Water check*.
- "− Rinse 50 g +", shown only when the machine is ready and Filter3 is loaded.
  The arrows change the rinse amount in 10 g steps (20–200 g) and save it.
- Under the card, the last brew: "Last brew · 3:39 PM", "18.0 g · grind 6.5 ·
  295 g in 3:59", "★★★★ · TDS 1.42", and "Next: grind finer" or "Next: grind
  coarser" when the last review suggests a change. Tapping it opens that brew
  in History. It sits on the left so the chart can use the full height.

**Chart** (right): the last brew in full, with the same panels as during a
brew, down to the bottom of the screen.

**Brewing** gives the chart the whole width. A compact bar above it holds:

1. Cup weight against the stop weight ("228 / 295 g") and the timer, both
   36 px.
2. The current phase and the time left in it: "Drawdown · 1:15 left".
3. After 60 % of the time end, a projection: "Done ~3:51", or in amber
   "Ends 4:35, short of 295 g". Earlier projections were misleading, so none
   is shown.
4. "High pressure: bed may be clogging" above 2.5 bar.
5. Stop, tinted red, at the right.
6. The slurry check, only if turned on in Settings (off by default).

The chart fills the rest of the screen height. It is four stacked panels
sharing one time axis, rather than one chart with several y-axes: Weight (with
the stop-weight line and phase labels), Flow (drain in g/s, machine flow and
set flow in ml/s), Pressure (bar) and Temperature: the group against the
profile step's temperature, with the water (mix) temperature as a thin grey
line for context; targets below 40° are dropped. Each panel's header names its
lines with a colour swatch and shows the latest value, or the value under the
cursor on a desktop, where the panels share one crosshair. Phase bands run
through every panel and the current phase is tinted. The last brew is no
longer drawn under a live brew. Colours: weight keeps the skin's coffee
brown; drain blue and machine flow aqua (checked for colour-blind separation
in light and dark); pressure green; group temperature red; targets dashed
grey; water temperature thin grey.

A Filter3 brew stopped before 30 s is treated as abandoned: no review, and it
does not replace the last brew.

**Rinse** replaces both columns with one card: the target ("Target 50 g")
from the moment it is armed, with − and + until it starts (each change saves
the amount and updates the armed rinse's targets, in order), then once the rinse is running, the water
dispensed (machine flow added up over time; at the rinse's 4 ml/s it read
about 4 % low on 2026-12-13) and the cup weight, with a bar towards the target
that follows the cup weight when the scale is connected, since that is what
stops the rinse, and the water dispensed otherwise. Stop (or Cancel before it starts, with "Press COFFEE to rinse."). Then "Back to
Filter3…" and straight back to the home screen: no review, and the rinse never
becomes the last brew. If restoring fails: "Couldn't switch back to Filter3."
with Load Filter3.

**Banners**, one at a time: "Can't reach Decaid." with Retry (plus "Check the
address in Settings." in a browser); "X is loaded." with Load Filter3;
"Stop weight is 36 g, not 295 g." with "Use 295 g".

**Review** opens as a sheet when a Filter3 brew ends. The measured metrics are
already saved by then, so the sheet only asks for what a person knows:

- "How was it?", with a badge only for "Ended on time" or "Stopped by hand".
- Stars first, focused.
- Yield, Time, Ratio.
- One summary row, "Coffee · 18.0 g · grind 6.5", with Edit for corrections.
- Slurry, only when the slurry check is on or was answered, then TDS with a target range derived
  from dose and cup weight (or the EY once entered), taste chips and one-line
  notes.
- With a DiFluid R2 connected to Decaid, a Measure button. The sheet also
  listens to the R2's reading stream (`ws/v1/sensors/{id}/snapshot`), so a
  reading taken with the button on the R2 fills TDS by itself. The hint then
  shows "R2 · EY 22.4 %". The R2 can connect after the sheet opens; the skin
  looks for it every 5 s.
- Yield is the cup weight once the drip has stopped, not the weight when the
  machine stopped. The recording ends when the pump stops, with the cup still
  gaining 1–1.5 g/s, and 13–72 g more had drained into the cup on the first
  skin-recorded brews. After a brew the skin keeps watching the scale, whether
  or not the sheet is open. Watching ends when the reading falls 20 g below
  the recent median (the cup was lifted or the scale tared), the scale
  disconnects, a new brew starts, or 3 minutes pass; the yield is the median of
  the last three readings that follow the drip. From 0.1.18 there is no early
  "settled" end. It needed 5 s of readings within 0.3 g/s and 1 g, and two
  brews in Dec 2026 paused for about 7 s at under 0.2 g/s, then drained another
  4.5–5 g; replaying Dec 21 at even 0.5 s spacing, it ended at 7 s with 5.8 g
  still to come. It rarely fired only because its window had to span exactly
  5 s, which the Lunar's uneven ~4.5 readings a second almost never did. Only readings that
  follow the drip count towards the yield: each may rise by at most 2 g plus
  2 g/s since the last one, and fall by at most 1 g. A press on the carafe, such
  as grabbing it before lifting, is skipped, and a new level that holds for 3 s
  is followed. While it watches, the sheet shows "Yield · draining" and the
  median of the last three such readings. The first brew on 0.1.11 (Dec 18) was
  saved as `lifted` at 370.6 g, 76 g above the end of the recording. That gives
  (cup + 2 × dose) ÷ reported water of 1.29, above the 1.18 median of past
  full-cup weights and the 1.17–1.25 of the earlier skin-recorded brews. The
  lift used the last three raw readings, which could include the press of
  grabbing the carafe; 0.1.12 skips those and keeps a trace, so a case like
  this can be checked. The result is saved
  as `extras.filter3.cup` (table below). When it isn't `interrupted` and has
  a weight, it also becomes `actualYield`, which is used for EY, ratio and the
  TDS range. If this screen already saved the review, `actualYield` and
  `drinkEy` are updated. Nothing else's value is replaced: there is no hand
  entry for yield, and a cup weight Beanconqueror sync filled before the review
  was saved is left alone until Done, which saves the skin's yield as it always
  has. Sync refreshes the open brew's notes and workflow but keeps the brew's
  own timestamp: before 0.1.18 it replaced the brew with the saved shot, whose
  timestamp is written differently, so the watch no longer matched it and
  the cup weight was never saved (Dec 23, when the backup arrived 7 s after
  the brew). On skin-recorded brews the measured cup weight wins over Beanconqueror's,
  because sync only fills empty fields. This replaced keeping the highest reading while the sheet was
  open, which counted any lift or press on the cup.
- A sticky footer with the advice and Done. The backdrop and Escape do
  nothing: Done is the only exit, and it never loses data because nothing is
  required.

### Cup estimate

Shown under Dose on the brew screen and under Stop at weight in Settings,
only while Filter3 is loaded. It never changes when or how a brew stops.

- "Cup ≈ 302 g · 1:13.7": the stop weight plus the median weight the cup
  gained after the stop (drained cup weight minus `finalWeightG`) in the last
  five Filter3 brews that stopped at weight and have a `lifted` or `timeout`
  cup result. Water-only runs and gains outside 0–25 g (a carafe grab, a
  reading taken too early) are left out. With fewer than three such brews it
  shows the plain ratio of stop weight to dose instead. On the tablet's brews
  of 20–28 Dec the median was 7.2 g.
- "May end 4:35, short of 315 g / In 2 of last 5 brews": each of the last five
  brews that stopped at weight or on time is projected forward from where it
  stopped (`brewTimeS`, `finalWeightG`) to the current stop weight, at its
  Wet 3 cup gain rate capped at the programmed Wet 3 flow (past the stop the
  cup can't keep gaining faster than the pump delivers). A brew counts as
  short when the projection passes the profile's time end. Needs three such
  brews, and warns only when at least two of them count as short. On the
  tablet's brews no stop weight up to 308 g is flagged, 315 g flags 2 of 5
  and 330 g 4 of 5.
- Why two, not one: replaying all 1,350 Filter3 brews on the tablet
  (Feb 2025 to Dec 2026), a brew ended short of its stop weight 5% of the
  time after 0 of 5 flags, 19% after 1, 44% after 2 and about 55% after 3 or
  more. Warning at one flag was right 35% of the time and fired on a third
  of brews; at two it was right 49% of the time, false warnings fell from
  280 to 114, and the share of short brews caught fell from 78% to 58%.
- The recent brews come with the coffee list (`GET /api/v1/shots`, last 60
  Filter3 shots), and reload when a cup result is saved.

### History

Grouped by day (Today, Yesterday, Dec 11), newest first, loading more on
scroll. Each row: time, coffee and grind, "295 g · 1:16.4", brew time with an
amber "On time" badge when the time end stopped it, stars and TDS. Missing
values stay blank. A brew opens the chart, "Weight by phase", first drip, Wet 3
drain against the set flow, peak pressure, and the same review form with Save.

### Settings

Ordered by how often each is needed while brewing filter coffee.

- Scale & machine: the machine's connection (Reconnect when it is not
  connected), then the scales Decaid knows: connected first, then the
  preferred one, nearby ones and remembered ones that are not nearby, with
  Connect, Disconnect and Forget, and Scan (discovery only). Connecting a scale
  as the primary scale saves it as `preferredScaleId`, so Decaid reconnects it
  on its own; forgetting the preferred scale clears it. The list follows
  `ws /ws/v1/devices`.
- Stop at weight: Decaid settings that apply to every skin, said so below
  them. Look-ahead (`weightFlowMultiplier`, 0–3 in 0.1 steps, default 1.0),
  "Need a scale to start" (`blockOnNoScale`), and "Scale when the machine
  sleeps" (`scalePowerMode`: Stay on, Display off, Disconnect). Display off is
  offered only for scales that can turn their display off (Decent, Half
  Decent, Skale, WeighMaster), as in Streamline; for others a saved Display
  off shows as Disconnect, which is what Decaid does for them.
- Brewing: grinder, grind step (0.1, 0.5, 1), slurry check (Off by default,
  30 s, 100 s).
- Water tank: "Full tank" with the tank's current volume, "Set to now" (from
  the smoothed level) and Reset, so the percentage matches the actual tank, and "Stop a brew without enough water" (on by
  default).
- Rinse: amount, and temperature: Filter3's starting temperature (default) or a
  set one.
- Wake & sleep: each wake schedule by time, with its days and keep-awake
  time below and an On/Off switch; the time is editable. "Sleep when idle"
  (`userPresenceEnabled`) and, when on, "Sleep after" (5–240 min). Adding
  schedules, days and keep-awake time stay in Streamline.
- Beanconqueror: the last sync.
- Plugins: every installed plugin, Auto Flow Calibration first, with its
  version, an On/Off switch (`POST /api/v1/plugins/{id}/enable|disable`, which
  Decaid keeps across restarts) and Open for a loaded plugin with an HTTP `ui`
  endpoint. A page opens over the skin in an iframe at
  `/api/v1/plugins/{id}/ui?embed=1&theme=light|dark`. The skin listens for the
  page's `streamline:size`, `streamline:close` and `streamline:ready` messages
  (only from that frame and the API origin). A page that asks to fit (the
  calibration page's `fit: true`) is shown at its own size without a skin
  header; others get a header with Close. Tapping outside or Escape closes
  either, and the calibration page also closes when a brew or rinse starts.
- Appearance: System, Light, Dark.
- Profile: Stop at weight (writes `context.targetYield` and the
  profile's `target_weight` together, with the expected cup and the
  time-end warning from *Cup estimate* below it), then a table of step time, flow and
  temperature, with "Ends 4:35 · 313 ml" below. Edits show a sticky Revert /
  Save bar.
- Connection, only when the page is opened outside Decaid.
- Decaid, only inside the Decaid app: Switch skin, a list of the other
  installed skins (Streamline.js preselected) that calls
  `window.decentApp.switchSkin(id)`; Decaid then serves that skin and makes it
  the default. Decaid settings: `window.decentApp.exitToDashboard()` for
  everything the skin does not copy (calibration of sensors, maintenance,
  firmware, uploads, plugin settings).

Deferred: a list-detail History layout for desktop, and keyboard shortcuts
(such as T to tare).

## What to track

The aim is to answer "what do I change next time?" with as few taps as
possible.

Measured automatically and saved under `annotations.extras.filter3` as soon as
the shot record exists, so history shows trends without downloading every
trace:

| Field | Why |
|---|---|
| `brewTimeS` | Overall extraction time; the time end caps it |
| `stopReason` | `weight`, `time` or `manual`. Ending on time means the bed held water (grind too fine, or too much coffee) |
| `firstDripS` | Seconds to 2 g in the cup. A cheap proxy for bed and paper resistance |
| `phaseWeights` | Cup weight at the end of each step; shows where a brew fell behind |
| `drainRateWet3` | Mean weight flow in Wet 3 against the programmed flow: above it the bed is draining a backlog, at it the bed is at equilibrium |
| `peakPressureBar` | Bed resistance and clogging |
| `slurry` | The live slurry check: low, ok or high |
| `cup` | The cup after the brew: `status` (`settled`, `lifted`, `timeout`, `disconnected` or `interrupted`), `weightG` (the settled median, or for the others the median of the last three readings; null if the cup was already off the scale), `drainG` (that weight minus `finalWeightG`, the weight at the end of the recording) `afterS` (seconds from the end of the brew to the result), and from 0.1.12 `trace`: the readings after the brew as `[seconds, grams, g/s]`, two a second, at most 400. Only `settled` means the drip had stopped; from 0.1.18 it is no longer produced, and `lifted` or `timeout` is the normal end. Brews from before 0.1.11 have no `cup` |

Entered on the review sheet:

| Field | Stored in |
|---|---|
| Coffee, dose, grind | `workflow.context.coffeeName`, `targetDoseWeight`, `grinderSetting`, `grinderModel`; dose also in `annotations.actualDoseWeight` |
| TDS (%), optional | `annotations.drinkTds`; EY = TDS × yield ÷ dose, in `drinkEy` |
| Rating, 1–5 stars | `annotations.enjoyment` (stars × 2; Decaid uses 0–10) |
| Taste | `extras.filter3.taste`: sweet, clean, sour, bitter, weak, strong, muddy, astringent |
| Notes | `annotations.espressoNotes` |

Beans and grinders are not tracked through Decaid's bean and grinder records:
the owner logs those in Beanconqueror, so the skin keeps a plain coffee name
and grind setting that line up with it.

### Water-only runs

A run with no coffee in the basket (a water test) is recognised from Prewet:
the cup catches at least half of the water pumped in Prewet (at least 20 ml,
weighed). With coffee the bed holds it: in four recorded brews the cup caught
1–11 % by the end of Prewet; a water-only run caught 104 %. Such a run is saved
with `waterOnly: true`, the review says "No coffee detected" and skips grind
advice, it never updates "Next", and it is left out of a bean's grind model.
The last-brew line marks it "water only".

### Grind advice

An analysis of 1,330 past Filter3 brews, matched to their Beanconqueror entries
(`analysis/`), found:

- One 0.1 step on the EG-1 changes EY by about 0.05 %. Brew-to-brew noise at an
  unchanged grind is about 0.6 % EY.
- Machine signals barely respond to grind. They explain about 2.5 % of EY
  variation within a bean. Only two are useful flags:
  - under 60 g at 100 s points to high EY;
  - reaching the stop weight before 3:30 points to low EY.
- Ending on time is not under-extraction: such brews average +0.5 % EY.
- Rao's TDS 1.4–1.5 doesn't fit a 22 g, ~305 g cup. The review's TDS hint is
  derived from the 22–23 % EY band, the dose and the cup weight instead.
- de1app stops about 1.6 g short of the stop weight, so a final weight within
  4 g of it, before the time end, counts as a weight stop.

The advice (`src/domain/advice.ts`) uses a small per-bean model.

- **State.** The model estimates the EY a bean gives at its first grind
  setting, with an uncertainty. It assumes −0.5 % EY per grind unit coarser,
  starts a new bean at 22 % ± 1, uses a per-brew noise variance of 0.81, and
  adds 0.02 variance per day.
- **Advice at the current grind.** It suggests no change when the predicted
  EY is within 0.5 of 22.5, or when the error is less than one standard
  deviation. Otherwise it suggests up to 0.5 finer or coarser, with medium or
  high confidence.
- **History.** The estimate is rebuilt from the coffee's saved brews in
  Decaid, so TDS added later in History counts. The Ready screen recomputes
  the advice from whatever grind is set, so a change already made is credited.
- **Before a bean has an EY,** the advice falls back to the brew signals with
  low confidence ("Next: try finer"): the two flags above, ending on time,
  the slurry check and taste.

A back-test on brews after the April 2026 burr change, with the model fitted
on the brews before it:

- It predicted the next brew's EY to within 0.62 on average, against 0.76 for
  "same as last brew".
- When confident, it agreed with the owner's own grind changes 76–78 % of the
  time.

Past brews were given their Beanconqueror coffee, grind, dose, cup weight,
TDS and EY with `analysis/import_beanconqueror.py`, so the model starts with
history. New brews are synced on the tablet: an iPhone Shortcut posts Beanconqueror's
automatic backup zip (base64, about 150 KB) to the store key `bc-inbox` when
Beanconqueror closes, and the skin running in the tablet's WebView, checking every 5 s, processes
it (`src/domain/bcsync.ts`). It is a port of the Python pipeline (`bc_load`,
`match`, `import_beanconqueror`): `test/bc-parity.test.ts` checks that it pairs
exactly the same brews as `match.py` across the whole private history and
imports the same readings (the test skips when that data is absent). To stay
light it only considers Filter3 brews from the last 30 days that carry no
`extras.beanconqueror` and are not water-only, against Beanconqueror Filter3
brews not already imported; a brew's final weight comes from the skin's
saved metrics, or from its record when the skin did not record it. The inbox
is claimed (deleted) before processing, an identical backup (same content
hash) is only noted as checked, and the result goes to `bc-sync` for Settings.
`analysis/sync_beanconqueror.py` does the same from a computer. Both only fill
empty fields on brews recorded through the skin, and write the open bags and
the names of archived coffees (finished or frozen, with no open bag of the
same name) to the skin store key `coffees`, open bags newest added first. When there are
open bags, the coffee picker lists the current coffee and the open bags, up
to 12 names, compared without regard to case or spacing. With none, it lists
the current coffee, the five most recent coffees from brew history, names
typed on the tablet, and then the older history, leaving out archived names
other than the current coffee. The key also holds `frozen`: beans frozen
and not thawed or finished, most recently frozen first. **Frozen…**, always
last in the picker, lists them in a sheet. On the brew screen the choice is a
one-off: `memory.oneOff` keeps the coffee, dose and grind to return to, and
when a Filter3 brew of that coffee finishes the skin restores them. Choosing
any other coffee clears it. The review of a brew whose coffee is no longer
the brew screen's coffee changes neither the brew inputs nor the remembered
grind advice. A `bc-sync` status without `format: 4` was
written before this list was saved, so the next send of the same backup is
read again. Copies of the skin that do not process the inbox poll `bc-sync`
and reload the coffee list when `syncedAt` changes. Each imported brew carries `annotations.extras.beanconqueror` with
the source brew id. The script backs up each record before writing and can
restore it with `--restore`.

The parameters are aggregate statistics; the brew data itself stays out of
the repository (`analysis/data/` is ignored).

## Warm-up

A DE1 never reports a `heating` state through Decaid: while it warms up it
reports `idle` with substate `preparingForShot` (the firmware's heat-water-tank,
heat-water-heater and stabilize-mix-temperature substates), and plain `idle`
once it is ready. The skin shows Heating for that substate and for `heating`,
`preheating` and `booting`, and trusts the machine once it says idle.

The DE1 reports ready with the group head about 10 °C below its target, not at
the target (decentespresso/decaid#1396). The bundled time-to-ready plugin
counts to the full target, so on this machine it reads 40-90 s high in the
second half of a warm-up and can jump from 50 s to 150 s at the bend in the
heating curve. The skin therefore makes its own estimate toward the target
minus 10 °C, once the group has risen 0.5 °C over at least 8 s. On this
machine the group heats at about 0.7 °C/s up to about 63 °C, then at about
0.3 °C/s (two recorded warm-ups, from 19 °C and 42 °C; see the comment on
#1396). Below 66 °C the estimate uses those two speeds. From 66 °C on, once
the 12 s window is clear of the bend, it uses the group temperature's
measured rate over the last 12 s. Replayed against both recordings it stays
within 9 s of when the machine reported ready, from about 10 s after waking.
A rate-only estimate read 33-44 s low before the bend and started near
750 s. The two speeds are this machine's: another DE1 may need different
constants, and the saved warm-ups (below) are there to check them.
`test/warmup-replay.test.ts` replays any recordings saved under
`analysis/data/warmups-*/`. The countdown ticks every second and only jumps when
a new estimate differs by more than 8 s. It reads "ready in ~0:25", then
"almost ready" in the last 5 s, or as soon as the mix water comes within 3 °C
of the group target: in the #1396 recording the mix temperature jumped from 79
to 92 °C in the 10 s before ready.

Every warm-up the skin sees is recorded to the Decaid key-value store as
`filter3-skin/warmups` (the newest 15). Each record holds the start time, the
state before warming (`sleeping` for a cold start, `idle` for a reheat), the
group target and starting temperature, one sample a second of
`[seconds, group °C, mix °C, shown estimate]`, and when and at what
temperatures the machine reported ready. Nothing is sent to the machine. A
second screen recording the same warm-up is skipped (records starting within
60 s of each other count as one), as are warm-ups under 5 s. These are the
recordings #1396 asks for, and the data a two-phase estimator would need. Read
them with `curl http://<tablet>:8080/api/v1/store/filter3-skin/warmups`.

## Water check

The tank chip and the start guard use the same numbers. Usable water is the
level converted to millilitres minus the DE1's refill point (below it the DE1
stops and asks for water). A brew needs the Filter3 profile's programmed water,
the sum of flow × time over its steps (313 ml for the stock profile); the
rinse is optional and not counted. For example, 22.6 mm with a 15 mm refill
point is 732 − 537 = 195 ml usable, 118 ml short.

When a brew needs more than is usable, the ready card says so and Start is not
offered. On the tablet's DE1Pro the COFFEE button starts the shot on the
machine, so the skin cannot refuse it. With "Stop a brew without enough water"
on, the skin stops such a brew the moment it begins and shows "Stopped: about
118 ml short of what this brew needs. Refill the tank." Decaid still saves
that second-long shot to history. Rinse is disabled when the usable water is
less than the rinse amount.

## Rinse

One button runs a fixed-output rinse through the basket, then returns to
Filter3.

1. Save the current workflow and the time it was armed to the Decaid key-value
   store (`filter3-skin/rinse-restore`) before changing anything, so a reload or
   crash can still restore it.
2. Load a one-step rinse profile (`beverage_type: cleaning`, flow 4 ml/s,
   the temperature of Filter3's first step (94 °C on the tablet; 92 °C if that
   can't be read, or the temperature set in Settings), a 60 ml volume limit and a 30 s backstop) with
   `context.targetYield = 50` and `context.targetWaterVolume = 50`. Decaid stops
   at 50 g with a scale, or at 50 ml of machine volume if the scale drops out.
   Cleaning brews are not saved to history.
3. On a machine with a group-head controller, prompt to press COFFEE. Otherwise
   request the `espresso` state.
4. When the shot-state feed reports `finished`, or the machine returns to idle,
   restore the saved workflow and clear the marker. Cancel restores it
   straight away.
5. Several screens can have the skin open at once (the tablet, a phone, a
   laptop). Every screen follows workflow changes from `ws/v1/app/events`, so
   when one arms a rinse the others show it as armed too.
6. An armed rinse that nobody starts within 5 minutes is restored to Filter3.
7. At start-up, a screen decides from the marker and the loaded workflow
   (`rinseRecovery`): a rinse armed less than 5 minutes ago is adopted, an older
   one is restored, and a stale marker with Filter3 already loaded is deleted
   without touching the workflow. Restoring only rewrites the workflow while the
   rinse profile is still loaded. An earlier version restored any marker at
   start-up, so opening the skin on a second screen undid a rinse armed on the
   tablet, and COFFEE then ran Filter3.

## Data sources

| Need | Endpoint |
|---|---|
| Machine telemetry, about 10 Hz | `ws /ws/v1/machine/snapshot` |
| Cup weight and flow | `ws /ws/v1/scale/snapshot` |
| Shot phase and stop reason | `ws /ws/v1/machine/shotState` |
| Workflow changes from any source | `ws /ws/v1/app/events` |
| Workflow | `GET/PUT /api/v1/workflow` |
| Group-head controller | `GET /api/v1/machine/info` (`GHC`) |
| Start or stop | `PUT /api/v1/machine/state/{espresso,idle}` |
| Tare | `PUT /api/v1/scale/tare` |
| History | `GET /api/v1/shots?profileTitle=Filter3`, `GET/PUT /api/v1/shots/{id}` |
| Beans, grinders | `/api/v1/beans`, `/api/v1/grinders` |
| Skin state | `/api/v1/store/filter3-skin/*` (survives a change of skin origin) |
| Water level | `ws /ws/v1/machine/waterLevels` |
| Scales and machine | `ws /ws/v1/devices`, `GET /api/v1/devices`, `POST /api/v1/devices/scan`, `PUT /api/v1/devices/{connect,disconnect,forget}` |
| Preferred scale, stop-at-weight settings | `GET/POST /api/v1/settings` (`preferredScaleId`, `weightFlowMultiplier`, `blockOnNoScale`, `scalePowerMode`) |
| Wake and sleep | `GET/POST /api/v1/presence/settings`, `PUT /api/v1/presence/schedules/{id}` |
| Plugins | `GET /api/v1/plugins`, `POST /api/v1/plugins/{id}/enable`, `/disable`, `/api/v1/plugins/{id}/ui` |
| Other skins | `GET /api/v1/webui/skins`, `window.decentApp.switchSkin` |
| Flow calibration line | `GET /api/v1/plugins/auto-flow-cal.reaplugin/skin`, `ws /ws/v1/plugins/auto-flow-cal.reaplugin/changed` |

The gateway is the page's host on port 8080 when Decaid serves the skin. In a
browser it comes from `?gateway=host:port`, then from Settings.

## Development and testing

- Pure logic (profile timeline, metrics, advice, rinse profile) has Vitest
  unit tests.
- Runtime checks use a local Decaid in replay mode, which replays a recorded
  Filter3 brew:
  `scripts/sb-dev.sh start --platform macos --real --dart-define simulate=replay --preferred-machine-id MockReplayDe1`.
  The replay recording numbers its frames from 1 where the DE1 numbers them
  from 0, so phase labels in replay are one step ahead. Real brews are not
  affected.
- Nothing writes to the tablet or the DE1 without the owner's approval.

## Sources

- Bundled profile: `assets/defaultProfiles/filter3.json` in decentespresso/decaid
- [Scott Rao makes Filter3 coffee](https://decentespresso.com/blog/scott_rao_makes_filter3_coffee_)
- [Filter3 basket explained](https://decentespresso.com/blog/filter3_basket_explained_with_kaffee_macher_and_scott_rao)
- [Filter3 basket (Scott Rao)](https://www.scottrao.com/products/filter3-basket)
- [Decent filter basket](https://decentespresso.com/filter_basket)
