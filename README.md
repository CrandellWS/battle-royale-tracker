# Battle Royale Giveaway Tracker

Free stream overlays for a month-long giveaway battle royale, run from a Google Sheet.

## Set it up in 5 steps

1. **Copy the template sheet.** Make a new Google Sheet. Add two tabs named `Settings` and `Battles`,
   then File > Import the matching files from the `sheet/` folder (`settings.csv`, `battles.csv`)
   into each one. Change the names and numbers to yours.
2. **Let OBS read it.** In the sheet, click **Share**. Under General access choose
   **Anyone with the link**, role **Viewer**. Click **Copy link**.
3. **Get your overlay links.** Open the [link builder](https://crandellws.github.io/battle-royale-tracker/)
   and paste the link. Pick a look. You get one link per overlay, each with a **Copy link** button.
4. **Add them to OBS.** Sources > + > **Browser**. Paste a link, type the width and height shown next
   to it, click OK. Do this for each overlay you want. The backgrounds are already see-through.
5. **Run the day.** Type results into the `Battles` tab. Set `status` to `live` while the battles run
   and `done` when they finish. The board, pool and payouts update by themselves, and the winner
   pops up on screen.

That is all. Everything below is optional.

![Battle board](docs/board.png)

| | |
|---|---|
| ![Pool ticker](docs/ticker.png) | ![Rules card](docs/rules.png) |
| ![Winner pop-up](docs/winner.png) | ![Share card for X](docs/share.png) |

## Hosted version

The pages are plain files, so they can run from any static host. The hosted copy will live at:

**https://crandellws.github.io/battle-royale-tracker/** (placeholder: not published yet)

Open it, paste your Sheet link, and copy the overlay links into OBS. Your Sheet link stays in the
overlay links on your computer; the site has no server and stores nothing.

![Link builder](docs/setup.png)

## What you get

| Page | OBS size | What it shows |
|---|---|---|
| `board.html` | 1280 x 440 | Tonight's matchup with a live tug bar, one door per day with the winner and amount, the pool and projected payouts |
| `ticker.html` | 1280 x 96 | Paid out so far, pool after the leaderboard cut, 1st and 2nd payouts, days played |
| `rules.html` | 560 x 300 | Rotates the answers chat keeps asking for: how to enter, the budget, who moves on, where the money goes, the split |
| `winner.html` | 1920 x 1080 | Pops up by itself when you mark a day `done`. The final day gets a champion card |
| `share.html` | open in Chrome | A 1600 x 900 standings card with a Download PNG button, sized for X |
| `review.html` | OBS custom dock | Only you see it: Form entries that failed the checks |
| `index.html` | | The link builder |

Long names fit: every name shrinks to fit its space, and wraps to two lines on the day doors,
so a 25 character Kick name shows in full.

## URL options

| Param | Example | Notes |
|---|---|---|
| `sheet` | your Sheet's normal link or ID | Reads the `Battles`, `Settings` and `Responses` tabs by name |
| `tab_battles`, `tab_settings`, `tab_responses` | `Day list` | If your tabs have other names |
| `battles`, `settings`, `responses` | published CSV links | The Publish to web path, instead of `sheet` |
| `api` | Apps Script web app link | Instead of `sheet` |
| `refresh` | `20` | Seconds between reads, 5 to 600 |
| `theme` | `december`, `knockout`, `frost` | `knockout` is for the rest of the year, `frost` for bright gameplay |
| `title`, `subtitle`, `budget`, `house_cut_pct`, `split_winner_pct`, `split_runner_pct`, `keyword`, `currency`, `total_days` | | Override a setting without touching the sheet |
| `rotate` | `10` | Rules card: seconds per card |
| `hold` | `9` | Winner pop-up: seconds on screen |
| `preview` | `1` | Winner pop-up: show the latest winner now, to position it |
| `scale` | `0.75` | Shrink or grow any overlay, 0.25 to 3 |
| `dot` | `0` | Hide the small sync dot |
| `responses` | `0` | Do not read a Responses tab |

The overlays only read from Google Sheets (`docs.google.com/spreadsheets`), Apps Script
(`script.google.com/macros`) or files next to the page. Any other link is refused with a message,
so an edited overlay link cannot point your OBS at someone else's server.

## When the sheet stalls

The overlays never go blank:

- every good read is saved in the browser source, so a restart shows the last data straight away
- a failed read keeps the last good data on screen
- a small dot in the top-right corner shows what is happening: amber while reading, red with
  "Sheet not answering. Showing data from 2m ago." after three misses (hide it with `dot=0`)
- every request carries a cache-buster, and gives up after 12 seconds instead of hanging

![Stalled sheet keeps the last data](docs/board-stalled-sheet.png)

The `sheet` link reads within seconds of a change. Publish to web links can lag up to 5 minutes;
Apps Script is the fastest.

## Optional: Publish to web instead of sharing

If you would rather not share the Sheet: File > Share > Publish to web, pick the `Battles` tab,
choose *Comma-separated values (.csv)*, Publish, and paste that link in the link builder under
"other ways to connect". Repeat for `Settings`.

**Publish only the `Battles` and `Settings` tabs.** Never publish the Form's `Responses` tab: if the
Form collects email addresses, that tab holds them and publishing makes them public. Use the
`sheet` link or Apps Script for Form data, and turn off *Collect email addresses* in the Form settings.

## Optional: Apps Script (fastest, checks your typing)

1. In the sheet: Extensions > Apps Script. Paste [`sheet/Code.gs`](sheet/Code.gs), Save, reload the sheet.
   It asks for access to this one spreadsheet only.
2. A **Battle Royale** menu appears. *Set up tabs* builds empty `Settings` and `Battles` tabs if you
   are starting fresh. *Check and compute* colours bad cells red with a note, fills the winner for
   finished days, and writes the pool and payouts into `Settings`.
3. Deploy > New deployment > Web app. Execute as *Me*, access *Anyone*. Copy the `/exec` link and
   paste it in the link builder. The overlays then read the live sheet.
4. Using a Form? Add the trigger too: Triggers > Add trigger > `onFormSubmit` > From spreadsheet >
   On form submit. Without it, Form results only roll in when you pick *Roll in Form responses*.

## Optional: Google Form for players

Let the two drawn players enter their own battles, so you are not typing during the stream.

1. Create a Google Form with: *Day*, *Your Kick name*, *Battle 1* to *Battle 5* (cost of each battle),
   *Total won*, *Mode* (Normal or Percent), *Notes*. In Settings, turn **off** *Collect email addresses*.
   Exact question types are in [`sheet/SCHEMA.md`](sheet/SCHEMA.md#responses-tab-optional-from-a-google-form).
2. In the Form: Responses > Link to Sheets > your tracker sheet. Rename the new tab `Responses`.
3. With the `sheet` link it is read automatically. With Apps Script, add the trigger above.

Every entry is checked: the day's two players must already be typed on `Battles` and the name must be
one of them, at most 5 battles, and the costs must add up to exactly the budget. In percent mode the
site rounds prices, so a total within 1% passes with a note (`percent_tolerance_pct` in Settings).

Good entries fill empty results on the board. Bad ones land on `review.html`; add it in OBS under
Docks > Custom Browser Docks so only you see it. Anyone with the Form link can type any name, so
treat Form results as a draft and glance at the dock. Whatever you type on the `Battles` tab always wins.

![Needs review dock](docs/review.png)

## Run it locally

```bash
python3 -m http.server 8742 --bind 127.0.0.1
# then open
http://127.0.0.1:8742/index.html?demo=1
http://127.0.0.1:8742/board.html?battles=sheet/battles.csv&settings=sheet/settings.csv&responses=sheet/responses.csv
```

`test/shoot.cjs` loads every page in headless Chrome against the sample data, fails on any console
error, checks that no name is clipped, that a stalled sheet keeps the last data, that refused links
and markup in the sheet stay inert, and refreshes the screenshots in `docs/`:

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
assets/theme.css                                themes (fonts load from Google Fonts)
sheet/                                          CSV template, sample data, Code.gs, SCHEMA.md
test/shoot.cjs                                  headless checks and screenshots
```

Sample names in `sheet/` are made up.

MIT License. Made by WebWizardWill.
