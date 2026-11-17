# GeoLoggr → Google Sheets (values only)

`GeoLoggrSync.gs` is a Google Apps Script that copies your GeoLoggr workbook from a OneDrive share
link into a Google Sheet every 30 minutes. It copies every visible tab as plain values, with the
workbook's colours, bold text, number formats and column widths, so friends can view your stats in
Google Sheets. Charts and conditional colours are not copied.

## Setup (about 5 minutes)

1. **OneDrive**: right-click `GeoLoggr.xlsx` → **Share** → **Anyone with the link** + **Can view** →
   copy the link.
2. **Google**: go to [sheets.new](https://sheets.new), name the sheet, then **Extensions** →
   **Apps Script**.
3. Replace the editor's contents with `GeoLoggrSync.gs`. Paste your OneDrive link into
   `ONEDRIVE_LINK` near the top, then **Save**.
4. Choose **syncNow** next to **Run** and click **Run**. Approve access when Google asks
   (**Advanced** → **Go to … (unsafe)**: it's your own script, not a published app).
5. Choose **startAutoSync** and click **Run**. A **GeoLoggr → Sync now** menu is also added to
   the sheet.
6. Share the Google Sheet: **Share** → **Anyone with the link** → **Viewer**.

## Good to know

- Values are exactly what Excel last calculated. Raw game data (mode, change, map, rounds, HP,
  ratings) appears at the next sync. Calculated columns and the stats update after the workbook is
  next opened in Excel, which recalculates and, in a OneDrive folder, saves automatically.
- If the download fails, the error lists which OneDrive download addresses were tried.
