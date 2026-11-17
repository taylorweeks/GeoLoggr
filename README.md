# GeoLoggr

Automatic stat tracking for **ranked GeoGuessr Duels and Team Duels**. A Chrome extension records
every ranked game you finish into an Excel workbook, and the workbook turns those games into
statistics on what actually wins and loses you rating, with significance tests so you can tell a
real effect from luck.

> GeoLoggr is a fan project. It is not affiliated with or endorsed by GeoGuessr.

## What you get

**The extension** (Chrome or Edge, Windows or Mac)
- Always on: finish a ranked game and it's recorded. Nothing to start, stop or type.
- Records date, time, mode (NM, NMPZ, Turbo), map, rounds, both sides' final HP, ELO change,
  your rating after the game, opponent rating and a link to the game.
- Every game is cross-checked before it is written: ELO change = rating after − rating before,
  win or loss agrees with the change, and GeoGuessr's game data agrees with the summary page.
  A game that fails a check is not written; it's listed with the reason and can be re-recorded
  in one click.
- Two checkboxes choose what's recorded: Duels, Team Duels.
- If the workbook is open in Excel, games wait and are saved as soon as you close it.

**The workbook** (Excel 2019 or later, or Microsoft 365)
- **Dashboard**: current rating, win %, streak, last played, last 50 games, estimated true level,
  rating charts coloured by mode, net ELO by mode over time, and a by-mode table (break-even
  win %, edge and its p-value).
- **Duels Analysis / Team Duels Analysis**, each with p-values, a Bonferroni-corrected
  significance colour and a plain-English Signal column:
  1. All factors at once (a regression)
  2. Your level: where your rating settles if you keep playing like your last 500 games
  3. Opponents: actual vs expected wins from the two ratings (upsets, must-wins)
  4. Coming back from a break, and rating lost to decay
  5. How the previous game affects the next one
  6. Day of the week · 7. Time of day · 8. Time into the session
  9. Maps (and which mode works best on each) · 10. Match length · 11. How close the match was
- **Duels Log / Team Duels Log**: one row per game, filled in by the extension.

## Get started

1. **Download** this repository (green **Code** button → **Download ZIP**) and unzip it somewhere
   it can stay, e.g. Documents. Chrome runs the extension from this folder.
2. **Install the extension**: go to `chrome://extensions`, turn on **Developer mode** (top right),
   click **Load unpacked** and pick the `extension` folder. Pin the GeoLoggr icon.
3. **Set up the workbook**: copy `workbook/GeoLoggr.xlsx` to where you want to keep it. Click the
   GeoLoggr icon → **Open tracker page** → **Choose tracker file**, pick it, and allow Chrome to
   edit it.
4. **Play ranked.** A small "Match recorded ✓" note confirms each game. Open the workbook in Excel
   whenever you like.

After Chrome restarts it may ask once for permission to edit the file again: the icon shows a red
**!**. Open the tracker page and click **Allow saving** (choose **Allow on every visit** if offered).
More detail and troubleshooting: [extension/README.md](extension/README.md).

## Sharing your stats

- **OneDrive (easiest)**: keep `GeoLoggr.xlsx` in your OneDrive folder and share it as
  "Anyone with the link · Can view". Friends open it in their browser with everything working, and
  it updates as you play.
- **Google Sheets**: [google-sheets-sync](google-sheets-sync/) has a script that copies the workbook
  from a OneDrive link into a Google Sheet every 30 minutes, as values.

## Repository layout

| Path | What it is |
| --- | --- |
| `extension/` | The Chrome extension (Manifest V3). Load this folder unpacked. |
| `workbook/GeoLoggr.xlsx` | The blank workbook. |
| `workbook/build_workbook.py` | Generates the workbook (Python 3.9+, `pip install openpyxl`). |
| `google-sheets-sync/` | Optional Apps Script to mirror the workbook into a Google Sheet. |

To rebuild the workbook: `python workbook/build_workbook.py GeoLoggr.xlsx`. Add
`--history old.xlsx` to pre-load team duels from an older sheet named `ELO` (columns: Date, Game #,
Mode, ELO Change, rating after).

## Privacy and how it works

- The extension only talks to GeoGuessr (`www.geoguessr.com` and `game-server.geoguessr.com`),
  reading the same game data your browser already loads while you're signed in. It sends nothing
  anywhere else.
- Games are written straight into your local workbook through Chrome's File System Access API.
  Settings and a small queue of games waiting to be saved live in the extension's local storage.
- GeoGuessr's game data isn't officially documented and can change. That is why every game is
  cross-checked before it's written; if GeoGuessr changes something, games are skipped with a
  reason rather than recorded wrong.

## License

MIT, see [LICENSE](LICENSE). Includes [JSZip](https://stuk.github.io/jszip/) (MIT), see
`extension/lib/JSZIP-LICENSE.md`.
