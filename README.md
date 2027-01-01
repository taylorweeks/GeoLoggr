# GeoLoggr

A Chrome extension for **ranked GeoGuessr Duels and Team Duels**. It records every ranked game you
finish (NM, NMPZ, Turbo and Moving) and shows what actually wins and loses you rating, without mistaking luck for a pattern.

Everything stays in your browser. No spreadsheet, no account, no server.

> GeoLoggr is a fan project. It is not affiliated with or endorsed by GeoGuessr.

## Get started

1. **Download** this repository (green **Code** button → **Download ZIP**) and unzip it somewhere it
   can stay, e.g. Documents. Chrome runs the extension from this folder.
2. Go to `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked** and
   pick the `extension` folder. Pin the GeoLoggr icon.
3. **Play ranked.** A small "Match recorded ✓" note confirms each game.
4. Click the icon → **Open dashboard**.

Needs Chrome or Edge 123 or later, on Windows, Mac or Linux.

### Coming from version 4 (the Excel version)

1. Close the workbook in Excel and check the GeoLoggr icon shows no number, so no game is still waiting
   to be saved.
2. In `chrome://extensions`, **Remove** the old GeoLoggr, then follow the steps above.
3. Dashboard → **Import & export** → choose your `GeoLoggr.xlsx`. Both logs are recognised.

## Bringing in an old spreadsheet

**Import & export** reads `.xlsx`, `.csv`, or cells pasted from Excel or Google Sheets.

- You need a **date**, a **mode** and the **ELO change** for each game. A rating after each game can
  stand in for the change. Time, map, opponent rating, rounds and HP are optional.
- Your own headings are fine. It works out which column is which, you can correct it, and it asks when
  it can't tell (duels or team duels? is 3/4 March or April?).
- Dates written once per day are filled down, and newest-first sheets are turned round.
- You see what will be added before anything is saved. Rows it can't read are listed with the reason.
- **Undo** removes everything an import added.

## Two computers

Save a backup on one computer and import it on the other, in both directions. (You can also export only duels or
only team duels.) Games are combined:
nothing is overwritten, and a game that's already there isn't added twice, even if one copy came from a
spreadsheet and the other was recorded live.

**Keep a backup.** Removing the extension from Chrome deletes its data. Turn on **Automatic backup** in Settings to save
one to `Downloads/GeoLoggr` every week (Chrome asks for permission to save files). Otherwise the dashboard reminds you
when a good number of games aren't backed up.

## Rounds of past games

New games are saved with their rounds. For games that have a GeoGuessr link, **Rounds → Get the rounds** reads them from
GeoGuessr while you're signed in. Games from a spreadsheet without links can't get them. To add a single game, paste its
link under **Games → Add a game**.

## What's in the dashboard

| Page | What it shows |
| --- | --- |
| Overview | Rating, record, streak, true level, what stands out, each mode, recent games and sessions |
| Progress | Rating against true level, form, net ELO by mode, a day-by-day calendar, months, records, biggest climbs and falls |
| Sessions | ELO by game of the session, how sessions end, warming up and fading, breaks, slow and fast starts |
| Breakdowns | Mode, switching modes, time of day, weekday, after a win or loss, all of them together, and how matches end |
| Rounds | How you do round by round, one disaster or a steady leak, comebacks, what a bad round does to the next, and the same questions as Breakdowns with every round as a result |
| Strength | Your true level overall and by mode, win chance by opponent, ELO by your own rating |
| Maps | Every map: win %, ELO a game, best mode, and whether new maps cost you |
| Outlook | Where your rating may go in the next 100 games, the chance of reaching a target, and whether your streaks mean anything |
| Games | Every game: search, sort, add, edit, delete; games that failed a check; places where a game looks missing |

The sun and moon button in the top right switches between light and dark. Settings can hide Moving games everywhere. They're still recorded quietly, so your rating stays right.

### How it decides what's real

- **ELO per game, not win %.** ELO already allows for who you played, so a "bad Tuesday" can't just be
  tougher opponents on Tuesdays.
- **Corrected for your level at the time.** During a slump everything you do looks bad. Comparisons take out the part
  that only came from your rating being above or below your true level just then.
- **The groups are fixed in advance** and the same for everyone. None were picked by looking at results.
- **Sessions count.** Games in one sitting aren't independent, so uncertainty is measured across
  sessions as well as games.
- **Many comparisons, one standard.** "Clearly" means the result holds up after allowing for every
  comparison made (false-discovery rate under 5%). "Maybe" means it could still be luck.

In the tests, 150 simulated players whose results were pure luck got a "Clearly" about 2% of the time.

### How the estimates work

- **Opponent strength.** A win pays K × (1 − your chance of winning) and a loss costs K × that chance, so the ELO
  change alone tells how strong the opponent was, even in games where that wasn't saved. This is only used once
  your fully recorded games fit the formula to within rounding.
- **True level** is treated as something unseen that drifts slowly, with every result a noisy look at it. How fast it
  drifts is learned from your own games.
- **Rounds** are only kept when the scores, the HP and the winner all agree with each other. They also sharpen the true
  level, once they clearly follow it and predict results at least as well. In simulations that cuts its error by 10 to 20%
  while a player's strength is changing.
- **The forecast** plays your next games out 2,000 times from there. In the tests, its 80% range holds about 80% of
  the time.

## Privacy

The extension only talks to GeoGuessr (`www.geoguessr.com` and `game-server.geoguessr.com`), reading the
game data your browser already loads while you're signed in. During a game it only checks whether the
game has ended. It sends nothing anywhere else.

GeoGuessr's game data isn't officially documented and can change. Every game is checked against the
summary page before it's saved; if they disagree, it's listed under **Games → Not recorded** with the
reason instead of being recorded wrong.

## If something goes wrong

- **No note after a game**: Settings → Recording shows the last thing a GeoGuessr tab reported. If it's
  old, refresh your GeoGuessr tab.
- **A red ! on the icon**: a game failed a check. Open Games to see why and click **Record now**.
- **Possible missing games**: your rating moved between two recorded games with nothing to explain it. Team
  ratings only change by playing, so a game is missing there. Duels ratings can drop on their own after time
  away, so those drops aren't flagged.
- **Updating**: in `chrome://extensions`, open GeoLoggr's **Details** and look at **Loaded from**: that is the
  folder Chrome uses. Replace the files in it with the ones from the new `extension` folder, then click the
  reload arrow on the extension's card and check the version number. Your games stay.
- **"Record now" doesn't work**: click **Copy report** beside it and include that when you report the problem. It
  holds game details, but no names.

## Development

```
extension/
  core/      no browser UI: games, storage, reading files, reading GeoGuessr, and the statistics
             (derive: facts about each game · compare: is it real? · insight: estimates and descriptions ·
             rounds: inside a game)
  app/       the dashboard: one file per page in views/, the add/edit form in game-form.js,
             shared parts in pieces.js, charts.js and ui.js
  popup/     the toolbar popup
  content/   runs on geoguessr.com and notices finished games
  background.js
tests/
```

No dependencies and no build step. `npm test` runs the core tests (Node 22+). `npm run test:browser`
runs the real extension in Chromium against a stand-in for GeoGuessr (needs Playwright).

The `key` in `manifest.json` gives the extension the same identity on every computer and in any folder,
so moving the folder doesn't lose your games. Don't remove it.

## License

MIT, see [LICENSE](LICENSE).
