# GeoLoggr (Chrome extension)

Fully automatic: every ranked game you finish on geoguessr.com is added to your **GeoLoggr**
workbook (`GeoLoggr.xlsx`) with no input from you: date, time, mode, map, rounds, both sides' final HP, ELO change, **your rating after the game**, opponent rating
and a link to the game. A small "Match recorded ✓" note confirms each one.

- **Duels** go to the **Duels Log** tab, **team duels** to the **Team Duels Log** tab. Two
  checkboxes (extension icon or tracker page) choose which are recorded.
- **Only correct data is written.** Each game is checked before it's recorded: ELO change =
  rating after − rating before, win or loss agrees with the change, and the game data agrees
  with the summary page. If a core check fails, the game is not written and the note says
  "Match not recorded" with the reason (also listed on the tracker page). If an extra detail
  (map, rounds, HP) can't be confirmed, it's left blank rather than guessed.
- Your rating is recorded after every game, and the workbook's ELO column uses it, so rating
  decay between sessions is picked up.

Works on **Windows and Mac** in Google Chrome (Microsoft Edge works too). The workbook needs
Excel 2019 or later, or Microsoft 365 (Windows or Mac); Apple Numbers and Google Sheets
can't run all of its formulas.

## Install (once, 2 minutes)
1. Unzip this folder somewhere it can stay (e.g. Documents). Don't delete it afterwards:
   Chrome runs the extension from this folder.
2. In Chrome go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this folder (the one with `manifest.json` in it).
4. Pin it: puzzle-piece icon in the toolbar, then the pin next to GeoLoggr.
5. Click the icon, **Open tracker page**, **Choose tracker file**, pick `GeoLoggr.xlsx`
   and allow editing. That's it.

## Playing
Just play ranked. Nothing to start, stop or type.

- **Excel open while you play?** Games wait and are saved the moment you close the workbook.
- **The icon** shows a number when games are waiting, a red **!** when Chrome needs your OK
  to edit the file (see below), and OFF when both checkboxes are unticked.
- **After Chrome restarts** it may ask once for permission to edit the file again. Click the
  icon, open the tracker page and click **Allow saving**. If Chrome offers **Allow on every
  visit**, choose it and it won't ask again. Games played before that are kept, not lost.

## If something goes wrong
- **No note after a game**: open the tracker page and read the grey status line. It shows
  what the GeoGuessr tab last saw. If it shows nothing recent, press F5 on your GeoGuessr tab.
- **"Match not recorded"**: the reason is listed on the tracker page under Not recorded.
  Nothing wrong was written. Send the reason over so the extension can be fixed.
- **File moved or renamed**: open the tracker page and click **Choose tracker file** again.
- **Last resort**: **Copy waiting games for Excel** copies them so you can paste them into the
  first empty row under the right table.

## Updating to a new version
Unzip the new version over this folder (replace the files), then click the reload arrow on
the extension's card in `chrome://extensions`.

## Good to know
- Only games you just played are recorded; opening an old summary page does nothing.
- Each game is added once, even if you reopen its summary page.
- Only the two log tables change, one new row per game. Excel recalculates everything when
  it opens the file.
- It reads GeoGuessr's game data and the summary page while you're signed in. That data isn't
  officially documented, which is why every game is cross-checked before it's written.
- Keep a backup copy of your tracker.

JSZip (MIT) is included in `lib/` to read and write the .xlsx file.
