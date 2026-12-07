# Sheet template

One Google Sheet, up to four tabs. Header names are matched loosely (case, spaces and
punctuation are ignored), so `Player A` and `player_a` both work.

## Settings tab (`settings.csv`)

Two columns, `key` and `value`. Every row is optional; missing keys use the default.

| key | default | meaning |
|---|---|---|
| title | December Battle Royale | Shown on every overlay |
| subtitle | | Small line under the title |
| budget | 250 | Per drawn player, per day |
| battles_per_player | 5 | Max battles a player builds |
| house_cut_pct | 20 | Taken from the pool for the monthly leaderboard |
| split_winner_pct | 70 | Champion's share of the pool after the cut |
| split_runner_pct | 30 | Runner-up's share (defaults to 100 minus the winner's). The two should add to 100 |
| keyword | keyword | The word viewers type to enter, e.g. `BR`. A message counts only when it is exactly this word (upper or lower case both count). The default is literally `keyword` so you notice to set yours |
| keyword_prefix | | Optional, put in front of the keyword: `!` makes the entry word `!BR` |
| currency | $ | Symbol used in all amounts, up to 4 characters |
| total_days | 13 | Days in the event |
| auto_entry | | Comma list of players who start in round 2 |
| how_to_enter | | One sentence for the rules card |
| rule_extra | | One more rules card, any text |
| percent_tolerance_pct | 1 | How far off budget a percent-mode Form entry may be |

`Check and compute` (Apps Script) adds `computed_pool`, `computed_pool_after_cut`,
`computed_first_payout`, `computed_second_payout` rows. Overlays ignore them; they are for you.

## Battles tab (`battles.csv`)

One row per day.

| column | example | rules |
|---|---|---|
| day | 7 | 1 to total_days |
| date | 2026-12-07 | Optional |
| round | 2 | `1`, `2`, `semi`, `final`. The round name shows on the first day of each round. Only exactly `final` (or `grand final`) triggers the champion pop-up |
| player_a | FrostByte | `TBD` until drawn |
| player_b | TinselTank | `TBD` until drawn |
| a_result | 264.30 | Total player A won across their battles. `$` and thousands commas are fine; use a dot for cents (`1,5` reads as 15). Negative numbers count as 0 |
| b_result | 219.70 | Same for player B |
| winner | | Leave blank: filled from the higher result once the day is `done`. Type it only for a tie. Matched to player A or B ignoring case and spaces |
| status | done | `scheduled`, `next`, `live`, `done`. Blank with both results counts as `done` |
| note | Auto entry for FrostByte | Shown under tonight's matchup |

Pool maths, as the overlays do it:

- pool = sum of `a_result + b_result` for `live` and `done` days
- after cut = pool x (1 - house_cut_pct / 100)
- 1st = after cut x split_winner_pct / 100, 2nd = after cut x split_runner_pct / 100

## Responses tab (optional, from a Google Form)

A Form writes one row per submission. Suggested questions, in this order:

| Form question | type | column it creates |
|---|---|---|
| Day | Short answer, number 1 to 13 | Day |
| Your Kick name | Short answer | Your Kick name |
| Battle 1 ... Battle 5 | Short answer, number (Battle 1 required) | Battle 1 ... Battle 5 |
| Total won | Short answer, number, optional until the day is played | Total won |
| Mode | Multiple choice: Normal, Percent | Mode |
| Notes | Paragraph, optional | Notes |

Checks on every row (same rules in the overlay and in `Code.gs`):

- the day exists, both its players are already typed on the Battles tab, and the name is one of them
  (a Form entry never fills a `TBD` slot, so a stranger cannot put themselves in the bracket)
- 1 to `battles_per_player` battles, each a positive number
- battle costs add up to exactly `budget`. In percent mode the site rounds prices, so a
  total within `percent_tolerance_pct` of the budget passes with a note on the day
- total won, when given, is a number of 0 or more

Anyone with the Form link can submit under any name, so treat Form results as a draft: watch
`review.html` and correct the Battles tab if something looks wrong. A player can resubmit; the newest good entry wins. Good entries fill an empty `a_result` or
`b_result` (a value you typed on the Battles tab always wins). Failed entries are listed on
`review.html` and, with Apps Script, on a `Needs review` tab.

## Needs review tab (Apps Script writes it)

`responses_row, day, player, problem`. Rebuilt each time responses are rolled in.
