# SQL Quest: architecture

This page explains how SQL Quest is put together, for anyone who wants to maintain, extend or copy it. The [README](../README.md) has the short version and a diagram.

## 1. The big picture

SQL Quest is three free pieces:

1. **A static single-page app** on GitHub Pages. It's one `index.html` that holds the code, the styles and all the content (questions, MCQs, lessons, experiences, the practice database).
2. **A Google Apps Script web app** (`backend/Code.gs`). It runs as the owner's Google account and answers JSON requests from the page.
3. **A Google Sheet** that the script is bound to. It is the database: one tab per table.

The page talks to the script with `fetch(POST)` and a `text/plain` body, which avoids a CORS preflight. Every request is `{ action, token, ...data }`. Every response is `{ ok: true, ... }` or `{ ok: false, error: "plain-English message" }`.

### What runs where

| Concern | Runs in | Why |
|---|---|---|
| Checking SQL answers | Browser (sql.js) | Instant, no server cost, works offline |
| XP, levels, badges, streaks | Browser | Calculated from the student's own state |
| Sign-in check, roles, sessions | Apps Script | Must be trusted, so never decided in the browser |
| Saved progress, leaderboard | Apps Script + Sheet | Shared across devices and students |
| AI marking of written answers | Apps Script → Gemini | The API key must stay secret |
| Imports from Google Sheets | Apps Script | Reads sheets with the owner's Viewer access |

### Offline mode

If `data/config.json` has no `backend_url`, the page runs without sign-in. Progress stays in the browser, and faculty pages explain how to set up the backend. The tests use this mode too.

## 2. Front end (`src/`)

`tools/build.py` puts `src/template.html`, `src/app.js`, the JSON content, `data/schema.sql` and the sql.js WebAssembly file into one `index.html`. The content is embedded as JSON; the wasm file is base64.

### Routing

Hash routes, handled by `route()`:

| Route | Page |
|---|---|
| `#/welcome`, `#/login`, `#/pending` | Front door, Google sign-in, waiting-for-approval |
| `#/home` | Student dashboard: Continue button, Today panel (daily goal + 7-day streak), route map, company readiness, My scores, leaderboard |
| `#/list`, `#/q/:id` | SQL practice list and question page |
| `#/mcq`, `#/oa`, `#/scenario`, `#/learn`, `#/exp`, `#/guide`, `#/sandbox`, `#/badges`, `#/board` | MCQs, mock OA, scenario answers, lessons, experiences, cheat sheet, playground, badges, leaderboard |
| `#/f/overview`, `#/f/student/:email`, `#/f/questions`, `#/f/review`, `#/f/mcq`, `#/f/import`, `#/f/team` | Faculty pages |
| `#/admin`, `#/admin/signups`, `#/admin/students`, `#/admin/faculty`, `#/admin/log` | Admin pages |

Staff-only routes send students away. Admin routes send plain faculty away. The server enforces the same rules again on every action, so the page checks are only for convenience.

### Student state

One object `S` holds the student's progress:
- `solved` (with timestamp, XP and query), `attempts`, `hints`, `revealed`
- `mcq`, `scenario`, `oa`, `days` (for streaks), `badges`, `lessonRead`, `profile`

It's saved to `localStorage` after every change. For signed-in students, `LB.push()` sends it to the server about 4 seconds later, so quick answers are batched into one call. When the server copy comes back, `mergeState(local, server)` keeps the best of both, so a student switching between laptop and phone never loses progress.

### The SQL checker

1. Load the practice database into sql.js once.
2. Run the student's query, then run the stored solution.
3. Compare column names and rows. Row order is compared only when the question says order matters.
4. Show the result, the expected output, and the right feedback: wrong columns, wrong row count or wrong values.

### Talking to the server (`Api`)

- `Api.call(action, data)` is for writes. It clears the read cache and shows the loading bar.
- `Api.read(action, data)` is for reads.
  - It returns a cached copy at once if there is one, and refreshes it in the background.
  - The page only re-renders if the data changed and the person isn't typing.
  - Identical requests that are already in flight are shared.
- Sign-in and `me` return `extras` (custom MCQs, scenario submissions, imported scores) in the same response, so the dashboard needs no further calls.

## 3. Back end (`backend/Code.gs`)

### Configuration (top of the file)

| Constant | Meaning |
|---|---|
| `ALLOWED_DOMAIN` | Staff domain (`newtonschool.co`): the first sign-in needs admin approval |
| `STUDENT_DOMAINS` | Student domains (`nst.rishihood.com`): signed in as students automatically |
| `GOOGLE_CLIENT_ID` | The OAuth client the ID tokens must be issued for |
| `FIRST_ADMINS` | Who becomes admin when the sheet has no admin yet |
| `OWNER_EMAIL` | The account the script runs as; faculty share sheets with it for imports |
| `PORTAL_URL` | Where the server fetches scenario rubrics from (the live site) |

Secrets live only in **Script Properties**:
- `SECRET` (session signing) is made by `setup()`.
- `GEMINI_API_KEY` is optional, and turns on AI marking.
- `GEMINI_MODEL` is optional.

### Actions

| Group | Actions | Who |
|---|---|---|
| Health | `ping` | anyone |
| Sign-in | `googleLogin`, `me` | anyone with a Google token / session |
| Student | `saveState`, `board`, `myScenario`, `submitScenario`, `mcqList` | student (board: any signed-in user) |
| Faculty | `overview`, `student`, `submissions`, `grade`, `regrade`, `mcqSave` | faculty, admin |
| Import | `importPeek`, `importRun` (with `dryRun`), `importList`, `importSync`, `importUpdate`, `importRemove`, `importView` | faculty, admin |
| Admin | `adminSummary`, `adminStudents`, `studentUpdate`, `studentsBulk`, `rosterAdd`, `setStatus`, `facultyList`, `facultyAdd`, `facultyUpdate`, `facultyRemove`, `signupList`, `signupDecide`, `signupRemove`, `adminLog` | admin |

### Triggers

| Function | When | What |
|---|---|---|
| `gradePending` | every 5 minutes (made by `setup()`) | Marks waiting scenario answers with Gemini and retries failed ones |
| `syncImports` | hourly (made when the first sheet is connected) | Re-reads every connected Google Sheet with its saved column choices |

### Working with the Sheet

- **`sheet_(ss, name)`** creates a missing tab with its header row, and widens a tab if a newer version added columns.
- **`table_(name)`** reads a tab as objects. It skips the heavy `state` column of Students unless that column is needed. Before writing a row, it checks the row's key again; if someone deleted a row meanwhile, it finds the row again instead of overwriting the wrong one.
- **`rowByKey_(name, key)`** reads column A plus one row. Sign-in and progress saves use it, so they stay fast as the class grows.
- **`withLock_`** guards writes that touch many rows at once (imports, approvals, roster changes). Ordinary progress saves don't need it, because each one touches only that student's row.
- **Leaderboard** results are cached for 30 seconds per batch, and any roster change clears the cache.

### Sign-in in detail

1. The page gets an ID token from Google Identity Services.
2. `verifyGoogle_` sends it to `oauth2.googleapis.com/tokeninfo` and requires all of these:
   - `aud` = our client ID
   - issuer = Google
   - not expired
   - `email_verified`
   - email on an allowed domain
   - `hd` (Workspace domain) present, and equal to `newtonschool.co` for staff
3. The server then routes the person:
   - **Faculty/admin row exists** → staff session.
   - **Student row exists** → student session, plus progress.
   - **Student domain** → create the Students row, then student session.
   - **Otherwise** → a *pending* row in Signups, which an admin decides.
4. Sessions are `base64(payload).HMAC-SHA256`, with a 14-day expiry. For staff, the role is read again from the Faculty tab on every call.

### Import from Google Sheets in detail

1. **`importPeek`** opens the sheet by its link (`SpreadsheetApp.openById`).
   - It finds the header row: the first row with two or more filled cells.
   - It returns the tabs, column titles, the first rows, and a guess of which column is email, name, batch and roll no.
2. **`importRun` with `dryRun`** builds a plan without changing anything:
   - Students list: who's new, who's updated, and who's skipped and why (wrong domain, a faculty account, or a repeated email).
   - Scores: match each row by email, or by roll no via the Students tab; students who haven't signed in yet are kept for later.
3. **`importRun`** applies the plan:
   - Students are added or updated through the same code as admin pre-approval.
   - Scores replace that import's rows in the Scores tab in a single write.
   - The connection (link, tab and column choices) is saved in Imports.
4. **`syncImports` / `importSync`** repeat step 3 with the saved settings. When "all columns" was chosen, columns added to the sheet later come in too.
5. **Uploaded .xlsx/.csv files** are parsed in the browser (CSV directly; .xlsx with SheetJS, loaded only when needed). The rows are sent with the request. Uploaded files can't be re-synced.

## 4. Testing

| Test | What it covers |
|---|---|
| `tools/qtool.py check` | Every model solution runs on the schema and returns the stated columns |
| `tools/test_backend.js` | Runs the real `Code.gs` in a Node VM with fake Sheets, tokeninfo, Gemini and external sheets: sign-in rules, roles, approvals, progress safety, formula injection, speed (one-trip sign-in, no full-table reads on save), imports |
| `tools/test_portal.py` | Offline-mode browser test of every student page |
| `tools/test_portal_backend.py` | Full browser run against the mock backend with a stubbed Google button: student, faculty and admin flows, imports, leaderboard |
| `tools/audit_portal.py` | Opens every route as each role at 1320px and 390px widths; reports errors, empty pages, overflow and failed requests |

## 5. Extending it

- **Content** (questions, MCQs, lessons, experiences): see [UPDATING.md](UPDATING.md). Rebuild with `tools/build.py`.
- **A new server action**:
  1. Add it to `ACTIONS` in `Code.gs` and call `auth_(d.token, "student" | "faculty" | "admin")` first.
  2. Add a test in `tools/test_backend.js`.
  3. If it only reads, add its name to `READS` in `src/app.js` so the page caches it.
- **A new Sheet tab**: add it to `SHEETS`. `sheet_()` creates it the first time it's used.
- **Deploying server changes**: paste `Code.gs` into Apps Script → Save → Deploy → Manage deployments → Edit → Version: New version → Deploy. The URL stays the same.

## 6. Limits to know

- **Speed:** each Apps Script call takes about 1–1.5 seconds. The page hides this with caching, one-trip sign-in and background saves, but it can't remove it.
- **Apps Script quotas (free):** 6 minutes per execution, about 20,000 URL fetches a day, and 30 simultaneous executions. That's plenty for a few hundred active students.
- **Sheet size:** 10 million cells per spreadsheet. A student's state is gzipped when large to fit the 50,000-character cell limit.
- **The question bank is public** in this repository, so students could read solutions in the source. Hints and solutions cost XP in the app; the mock OA and scenario answers are the real tests.
