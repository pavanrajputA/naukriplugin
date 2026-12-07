# Resdex Candidate Manager (Chrome Extension, Manifest V3)

A local candidate database for recruiters who use **Naukri Resdex** with their own, authorised account.
It brings candidates in from **Naukri-generated Excel/CSV exports** and from **profiles you open yourself**,
removes duplicates, and exports clean Excel/CSV files.

**All data stays on your computer.** The extension has no server, makes no network requests
(`connect-src 'none'`), never reads your Naukri password, and never writes candidate details to logs.

---

## How data gets in (the permitted paths only)

| Path | What it does | What it never does |
|---|---|---|
| **1. Import Naukri export** (main path) | You select or download candidates in Resdex using Naukri's own Excel/CSV download option (this uses your plan's download quota). Then drag the file onto the dashboard or click **Import Naukri Export**. | It does not download anything from Naukri for you. |
| **2. Save profile button** | On a candidate profile you opened yourself in Resdex, click the floating **Save profile** button (or **Save profile on this tab** in the popup). It reads the details already visible on screen. | It does not click, scroll, open profiles or unlock contacts. |
| **3. Collection mode** (Start / Pause / Resume / Stop) | While a collection is **running**, every Resdex page *you* open is saved automatically: on a **search results page** all visible candidate cards (e.g. 40 per page) are saved, and on a profile page that one profile is saved. The session is logged in Collection History. Contacts are hidden on search lists, so mobile and email stay blank there. | It does not navigate, open profiles, bypass CAPTCHA/OTP/login, or skip rate limits or subscription limits. Masked contacts (e.g. `98XXXXXX10`) stay blank. |

> I could not inspect the logged-in Resdex screens or a real export file, because both need your account.
> So the importer does not depend on one fixed format. It recognises headers by name, finds the header row even
> when there are title rows above it, and after every import it shows exactly which columns it mapped and which
> it ignored. Profile-page reading uses label matching ("Current Designation", "Notice Period", …). If Naukri
> changes its layout, the import path is unaffected.

## Features

- Dashboard: Start / Pause / Resume / Stop, Import, Export Excel, Export CSV
- Stat cards: Total candidates, Duplicates detected, Failed records, Sessions; progress bar for imports and exports
- Search across all fields, filters by location, skill and source, sortable columns, pagination (25–250 rows)
- Candidate detail panel with all 18 fields; delete one, delete selected, or **Delete all data**
- Export **selected**, **filtered**, or **all** candidates (the label next to the buttons shows which)
- Duplicate detection: Profile ID → email → mobile (last 10 digits). Without any of these, it falls back to name + company + designation
  (or name + location + experience). A contact you reveal later with **View phone number** is merged into the row already saved from the search list.
  Duplicates are **merged**: blank fields are filled in, and existing data is never overwritten.
- Failed records (rows with no name and no ID/email/mobile) are logged with file, sheet, row and reason only
- State survives closing Chrome: data is in IndexedDB and the collection status is in `chrome.storage.local`
- Large files are processed in batches of 500 rows with UI yields, so Chrome doesn't freeze
- Missing values are left blank; placeholders like `N/A`, `-` and `Not Mentioned` are blanked, never guessed

### Excel output
Sheet **Candidates**: the specified columns
`Candidate Name | Mobile | Email | Designation | Company | Experience | Location | Skills | Education | Current CTC | Expected CTC | Notice Period | Profile URL | Added Date`
(mobile numbers are stored as text so Excel doesn't turn them into `9.87E+09`).
Sheet **All Fields**: all 18 fields, including Relevant Experience, Preferred Location, Profile Summary and Profile ID.
CSV uses the same 14 columns, is UTF-8 with BOM (opens correctly in Excel), and protects against formula injection.

## Install on a Mac (Load unpacked)

1. Open **Google Chrome** and go to `chrome://extensions`.
2. Turn on **Developer mode** (toggle at the top right).
3. Click **Load unpacked**.
4. Select this folder: `naukriplugin` (the one that contains `manifest.json`).
5. Click the puzzle icon in the Chrome toolbar and **pin** “Resdex Candidate Manager”.
6. If a Resdex tab was already open, **refresh it once** so the Save profile button appears.

To update after code changes: on `chrome://extensions`, click the **↻ reload** icon on the extension card, then refresh any Resdex tabs.

## Install on another computer

1. Open https://github.com/pavanrajputA/naukriplugin → green **Code** button → **Download ZIP**
   (or `git clone https://github.com/pavanrajputA/naukriplugin.git`).
2. Double-click the ZIP to unzip it, and move the folder somewhere permanent, e.g. `Documents`.
   Chrome loads the extension from this folder, so don't delete it.
3. Follow **Install on a Mac** above and choose the unzipped folder.
   On Windows the steps are the same: `chrome://extensions` → Developer mode → Load unpacked.
4. Data does **not** travel with the extension (each computer has its own local database).
   To move candidates: **Export Excel** on the old computer → **Import Naukri Export** on the new one.
   Duplicates are skipped automatically.
5. Updating later: download the new ZIP (or `git pull`), replace the folder, then click ↻ reload on
   `chrome://extensions` and refresh the Resdex tab.

## Daily use

1. Log in to Resdex yourself and run your search with Resdex filters.
2. **Bulk:** select candidates and use Naukri's own download/export, then import the file into the dashboard
   (popup → **Open Dashboard** → **Import Naukri Export**, or drag and drop).
3. **One by one:** open a profile, then click **Save profile** (bottom-right of the page).
4. **Session:** click **Start Collection**, open the profiles you want, then click **Stop**. Badge `REC` means running, `II` means paused.
5. Export with **Export Excel** / **Export CSV**. Tick checkboxes to export only selected candidates.

## Testing

**Automated (Node 18+; no installation needed):**
```bash
node --test tests/
```
These tests cover header detection, column mapping, experience/education fallbacks, masked/placeholder values,
duplicate keys and merge rules.

**Manual checklist:**
1. Dashboard → Import `tests/sample-naukri-export.csv` (fictional data). Expect **3 added, 1 duplicate, 1 failed**.
   The report lists the mapped columns. “Test Candidate Three” has a blank mobile number because it was masked.
2. Import the same file again. Expect **0 added**; the duplicate count goes up.
3. Search `pune`, filter by location, sort by a column, change rows per page, page through.
4. Open the detail panel (click a name). Delete one candidate; select several → **Delete selected**.
5. Export Excel and CSV with and without a selection; open both in Excel/Numbers and check the columns.
6. In Resdex, open a candidate profile and click **Save profile**: a green toast appears and the candidate shows up in the dashboard.
7. Click **Start Collection**, open two profiles, **Pause**, open another (it is *not* saved), **Resume**, **Stop**.
   Check **Collection History**.
8. Quit Chrome while a collection is running, then reopen it: the status is still running and the data is still there.
9. **Privacy & Data → Delete all data**: every counter returns to 0.

If **Save profile** misses a field on real Resdex pages, the label wording on the page probably differs.
Add it to the `LABELS` list at the top of `content/content.js` and reload the extension.

## Files

```
manifest.json          MV3 config (storage, unlimitedStorage, host: resdex.naukri.com only)
background.js          Service worker: collection state, badge, saves captured profiles
lib/fields.js          Field list, header aliases, normalisation, dedupe keys (pure, unit-tested)
lib/db.js              IndexedDB: candidates, sessions, failures
lib/xlsx.full.min.js   SheetJS 0.20.3 (bundled locally: MV3 forbids remote code)
content/content.js     Resdex page: Save profile button, reads visible profile details
popup/                 Toolbar popup: status, quick controls, open dashboard
dashboard/             Full CRM dashboard
tests/                 Unit tests + fictional sample export
```

## Privacy & compliance notes

- Use only data you are permitted to access under your Naukri subscription and Naukri's terms, and handle
  candidate data in line with applicable data-protection law (for example India's DPDP Act).
- Data is stored in this Chrome profile's IndexedDB. Removing the extension deletes it.
