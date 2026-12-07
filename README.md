# Battle Royale Giveaway Tracker

Free OBS overlays for a month-long giveaway battle royale, driven by a Google Sheet you
already know how to use. Two drawn players a day, a fixed budget each, winner advances,
everything won goes into one prize pool, final two split it.

No server, no account, no install. Five HTML files you point OBS at. MIT licensed.

![Battle board](docs/board.png)

| | |
|---|---|
| ![Pool ticker](docs/ticker.png) | ![Rules card](docs/rules.png) |
| ![Winner pop-up](docs/winner.png) | ![Share card for X](docs/share.png) |

## What you get

| Page | OBS size | What it shows |
|---|---|---|
| `board.html` | 1280 x 400 | Tonight's matchup with a live tug bar, one door per day with the winner and amount, the pool and projected payouts |
| `ticker.html` | 1280 x 96 | Paid out so far, pool after the leaderboard cut, 1st and 2nd payouts, days played |
| `rules.html` | 560 x 300 | Rotates the answers chat keeps asking for: how to enter, the budget, who moves on, where the money goes, the split |
| `winner.html` | 1920 x 1080 | Pops up by itself when you mark a day `done`. The final day gets a champion card |
| `share.html` | open in Chrome | A 1600 x 900 standings card with a Download PNG button, sized for X |
| `review.html` | OBS custom dock | Streamer only: Form entries that failed the checks |

## Setup in 5 minutes

1. **Make the sheet.** New Google Sheet, then File > Import each CSV from `sheet/`
   (`settings.csv`, `battles.csv`) as its own tab, named `Settings` and `Battles`.
   Change the names and numbers to yours. Column rules are in [`sheet/SCHEMA.md`](sheet/SCHEMA.md).
2. **Publish it.** File > Share > Publish to web. Pick the `Battles` tab, choose
   *Comma-separated values (.csv)*, Publish, copy the link. Do the same for `Settings`.
   Nothing else about the sheet becomes public; only those tabs, read-only.
3. **Get the overlay links.** Open `index.html` (from the hosted copy, or locally) and paste the
   two links. It builds a link for every overlay with your refresh time and theme.
4. **Add to OBS.** Sources > + > Browser. Paste a link, set the width and height from the
   table above, tick *Refresh browser when scene becomes active*. The background is already
   transparent.
5. **Run the day.** Type results into `Battles` as they come in, set `status` to `live`
   during the battles and `done` at the end. The board updates, the winner pops up, the
   pool and payouts recalculate.

![Setup page](docs/setup.png)

### URL options

Every overlay reads the same parameters:

| Param | Example | Notes |
|---|---|---|
| `battles` | published Battles CSV link | Required unless you use `api` |
| `settings` | published Settings CSV link | Optional |
| `responses` | published Responses CSV link | Optional, for the Google Form path |
| `api` | Apps Script web app link | Replaces the three above |
| `refresh` | `20` | Seconds between reads, 5 to 600 |
| `theme` | `december`, `knockout`, `frost` | `knockout` is for the rest of the year, `frost` for bright gameplay |
| `title`, `budget`, `house_cut_pct`, `split_winner_pct`, `keyword` | | Override a setting without touching the sheet |
| `rotate` | `10` | Rules card only: seconds per card |
| `hold` | `9` | Winner pop-up only: seconds on screen |
| `preview` | `1` | Winner pop-up only: show the latest winner now, to position it |
| `scale` | `0.75` | Shrink or grow any overlay |

## When the sheet stalls

Google caches published CSVs for a few minutes and sometimes stops answering. The overlays
never go blank:

- every good read is saved in the browser source, so a restart shows the last data straight away
- a failed read keeps the last good data on screen
- a small dot in the top-right corner says what is happening: amber while reading, red with
  "Sheet not answering. Showing data from 2m ago." after three misses
- every request carries a cache-buster so you get the freshest copy Google will give

![Stalled sheet keeps the last data](docs/board-stalled-sheet.png)

For updates within seconds instead of minutes, use the Apps Script path below.

## Optional: Apps Script (faster, checks your typing)

1. In the sheet: Extensions > Apps Script. Paste [`sheet/Code.gs`](sheet/Code.gs), Save, reload the sheet.
2. A **Battle Royale** menu appears. *Set up tabs* builds empty `Settings` and `Battles` tabs if you
   are starting fresh. *Check and compute* colours bad cells red with a note, fills the winner for
   finished days, and writes the pool and payouts into `Settings`.
3. Deploy > New deployment > Web app. Execute as *Me*, access *Anyone*. Copy the `/exec` link
   and use it as `?api=` on the overlays. The overlays then read the live sheet, not the cached CSV.

## Optional: Google Form for players

Let the two drawn players enter their own battles, so you are not typing during the stream.

1. Create a Google Form with these questions: *Day*, *Your Kick name*, *Battle 1* to *Battle 5*
   (cost of each battle), *Total won*, *Mode* (Normal or Percent), *Notes*.
   Exact types are in [`sheet/SCHEMA.md`](sheet/SCHEMA.md#responses-tab-optional-from-a-google-form).
2. In the Form: Responses > Link to Sheets > your tracker sheet. Rename the new tab `Responses`.
3. Publish the `Responses` tab as CSV too and add it as `?responses=` (or use the Apps Script path,
   and add the trigger: Triggers > Add trigger > `onFormSubmit` > On form submit).

Every entry is checked: the name must be one of that day's players, at most 5 battles, and the
battle costs must add up to exactly the budget. In percent mode the site rounds prices, so a total
within 1% passes with a note (change `percent_tolerance_pct` in Settings). Good entries fill the
results on the board. Bad ones land on `review.html`, which you add in OBS under
Docks > Custom Browser Docks so only you see it.

![Needs review dock](docs/review.png)

## Run it locally

```bash
python3 -m http.server 8742 --bind 127.0.0.1
# then open
http://127.0.0.1:8742/board.html?battles=sheet/battles.csv&settings=sheet/settings.csv&responses=sheet/responses.csv
```

`test/shoot.cjs` loads every page in headless Chrome against the sample data, fails on any console
error, checks that a stalled sheet keeps the last data, and refreshes the screenshots in `docs/`:

```bash
PW=/path/to/node_modules/playwright-core node test/shoot.cjs http://127.0.0.1:8742/
```

## Files

```
board.html ticker.html rules.html winner.html   OBS browser sources
share.html                                      PNG card for X
review.html                                     streamer dock for Form problems
index.html                                      link builder
assets/core.js                                  sheet reading, maths, Form checks, stall handling
assets/theme.css                                themes and fonts
sheet/                                          CSV template, sample data, Code.gs, SCHEMA.md
```

Sample names in `sheet/` are made up.

MIT License. Made by WebWizardWill.
