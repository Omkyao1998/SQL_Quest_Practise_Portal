# SQL Quest

A gamified SQL and data-interview practice portal for placement preparation, built for Newton School students applying to data roles in India (Data Analyst, Business Analyst, BI Analyst, Data Science and Data Engineering).

**▶ Live portal: https://omkyao1998.github.io/SQL_Quest_Practise_Portal/**

Students practise interview-style SQL on a real SQL engine that runs in the browser, take MCQs and timed mock OAs, write scenario answers that are marked by AI, and climb a class leaderboard. Faculty track progress, review marks, add MCQs and import student lists and scores from Google Sheets. Admins manage who gets in.

The whole system runs free: GitHub Pages for the website, Google Apps Script for the server, and a Google Sheet as the database.

---

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Main components](#main-components)
- [How the key flows work](#how-the-key-flows-work)
- [Data model](#data-model-the-google-sheet)
- [Security](#security)
- [Repository layout](#repository-layout)
- [Run, build and test](#run-build-and-test)
- [Setup and docs](#setup-and-docs)

---

## Features

**For students**
- **100 SQL questions** in 8 worlds: Basics → Aggregation → Joins → Subqueries & CTEs → Window functions → Dates & cleaning → Business cases → Data science SQL. Each has 3 hints, a full solution with explanation, a MySQL note, and what the interviewer is checking. Each is tagged with companies whose JDs ask for that skill.
- **Instant checking**: queries run on SQLite (compiled to WebAssembly) inside the browser and are compared with the model answer.
- **160 MCQs**: DBMS & SQL (100), Big Data (30), Data Engineering (30), plus any MCQs faculty add.
- **Mock OA**: 3 SQL questions and 10 MCQs in 30 minutes.
- **Scenario questions**: 24 written answers, marked out of 10 against a rubric by AI (Gemini) and reviewed by faculty.
- **Big Data & DE lessons**: 16 short lessons and 22 interview Q&As.
- **Interview experiences**: 39 real data-role interviews, summarised with links to the originals.
- **Game layer**: XP, levels, daily goal and streak, badges, a route map of the 8 worlds, and a class leaderboard with a podium.
- **My scores**: marks, attendance and ratings that faculty import from Google Sheets.
- **Playground** to run any query on the practice tables.

**For faculty**
- Class overview with filters and CSV export, plus a drill-down per student (questions solved, queries written, scenario answers, imported scores).
- Question analytics: which questions students get stuck on.
- Review queue for AI-marked scenario answers, with mark overrides.
- MCQ manager to add questions to the bank.
- **Import from Google Sheets**: connect a class list (creates and updates students) or a marks sheet (any columns). It previews before importing, re-syncs every hour, has a Show/Hide switch for students, and accepts .xlsx/.csv upload as a fallback.

**For admins**
- Sign-up requests (approve as student, faculty or admin), manage students and faculty, activity log, system check.
- "View as student" to see exactly what a student sees.

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Student / faculty browser"]
    UI["Single-page app<br/>(index.html: HTML + CSS + JS + all content)"]
    SQL["SQLite in WebAssembly<br/>(sql.js)"]
    LS["localStorage<br/>(progress cache, session)"]
    UI <--> SQL
    UI <--> LS
  end

  GH["GitHub Pages<br/>(static hosting)"] -- "serves index.html" --> UI
  GIS["Google Identity Services<br/>(Sign in with Google)"] -- "ID token" --> UI

  UI -- "JSON over HTTPS POST<br/>(one action per call)" --> GAS

  subgraph Google["Google (free tier)"]
    GAS["Apps Script web app<br/>(backend/Code.gs)"]
    SHEET[("Google Sheet<br/>Students · Faculty · Signups · Submissions<br/>CustomMCQ · Imports · Scores · Log")]
    TRIG["Time triggers<br/>(AI marking every 5 min, sheet sync hourly)"]
    EXT[("Faculty's Google Sheets<br/>(class lists, marks)")]
    GAS <--> SHEET
    TRIG --> GAS
    GAS -- "reads (Viewer access)" --> EXT
  end

  GAS -- "verify ID token" --> TOK["Google tokeninfo"]
  GAS -- "rubric marking" --> GEM["Gemini API"]
  GAS -- "fetch scenario rubrics" --> GH
```

**Why it's built this way**
- **No paid server.** GitHub Pages hosts the site. Apps Script runs the server code under the owner's Google account, and a Google Sheet stores the data. All three are free, and faculty can open the data in a tool they already use.
- **SQL runs in the browser.** Checking a query needs no server call, so practice is instant and works even when the server is slow or offline.
- **One self-contained page.** `tools/build.py` bundles the questions, lessons, MCQs, schema and code into a single `index.html`. A student downloads it once and every page after that opens instantly.
- **The server is only for shared things**: sign-in, saved progress across devices, the leaderboard, AI marking, faculty and admin tools, and imports.

---

## Main components

| Component | Where | What it does |
|---|---|---|
| Page template + styles | `src/template.html` | Page shell, design system (indigo frame, marigold rewards), responsive layout and phone bottom bar |
| App logic | `src/app.js` | Router, all views, the SQL checker, XP and badges, the API client with caching, Google sign-in, faculty, admin and import pages |
| Content | `data/*.json`, `data/schema.sql` | Questions with solutions, MCQs, scenario questions and rubrics, lessons, interview experiences, and the practice database (20 tables) |
| SQL engine | `vendor/sql-wasm.*` | SQLite compiled to WebAssembly (sql.js), embedded in the page |
| Build | `tools/build.py` | Validates the content and bundles everything into `index.html`; puts in the backend URL and Google client ID from `data/config.json` |
| Content tool | `tools/qtool.py` | Lists, adds and edits questions and experiences; `check` runs every model solution against the schema |
| Backend | `backend/Code.gs` | Apps Script web app: Google sign-in check, sessions, roles, progress sync, leaderboard, AI marking, faculty, admin and import actions |
| Backend stand-in | `tools/mock_backend.js` | Runs `Code.gs` in Node with fake Sheets, Google sign-in and Gemini, for tests and local trials |
| Tests | `tools/test_*.py`, `tools/test_backend.js`, `tools/audit_portal.py` | Server logic tests, browser end-to-end tests (offline and online), and a page-by-page audit at desktop and phone widths |
| Privacy notice | `privacy.html` | What is collected and why |

### Inside the page (`src/app.js`)

- **Router**: hash-based (`#/home`, `#/q/12`, `#/f/import`, …). It guards staff-only and admin-only pages.
- **State `S`**: solved questions, attempts, hints, MCQ answers, streak days, badges and OA history. It's cached in `localStorage` and synced to the server for signed-in students. A merge rule keeps the best of the local and server copies, so switching devices never loses progress.
- **Checker**: runs the student's query and the model solution on the same tables, then compares columns and rows (order too, when the question asks for it).
- **API client**:
  - `Api.call` for writes; `Api.read` for reads, which shows a cached copy instantly and refreshes in the background.
  - Duplicate requests are merged, and a thin loading bar shows while anything is in flight.
  - Sign-in returns everything the dashboard needs (progress, MCQs, scenario marks, scores) in one trip.

### Inside the server (`backend/Code.gs`)

- **One entry point**: `doPost` dispatches `{ action, token, ... }` to about 35 actions:
  - Sign-in: `googleLogin`, `me`
  - Students: `saveState`, `board`, `submitScenario`, …
  - Faculty: `overview`, `student`, `grade`, `mcqSave`, `import*`
  - Admin: `signup*`, `faculty*`, `students*`, `adminLog`
- **Table helpers**:
  - `table_` reads a tab as objects and re-checks a row's key before writing, in case rows moved.
  - `rowByKey_` reads one row by email without loading the whole tab.
  - Big columns are skipped on ordinary reads.
- **Triggers**:
  - `gradePending` (every 5 minutes) sends waiting scenario answers to Gemini with the rubric.
  - `syncImports` (hourly) re-reads connected Google Sheets.
- **Safety helpers**: `cell_` and `clean_` stop text from turning into spreadsheet formulas; `withLock_` serialises writes that must not overlap.

---

## How the key flows work

**Sign-in**
1. The student clicks *Sign in with Google*, and Google returns a signed ID token.
2. The server checks the token with Google, including audience, expiry, verified email and Workspace domain.
3. What happens next depends on the account:
   - **@nst.rishihood.com** accounts become students automatically.
   - **@newtonschool.co** accounts wait in *Sign-up requests* until an admin approves them (or the admin pre-approved them).
   - Anything else is refused.
4. The server returns a signed session (HMAC, 14 days) plus the dashboard data, all in the same response.

**Practising**
- Every check happens in the browser.
- Progress saves locally at once, and is sent to the server a few seconds later in one batched call.
- The leaderboard is cached on the server for 30 seconds.

**Scenario answers**
1. The student submits an answer, and the server stores it as *pending*.
2. A trigger sends it to Gemini with the rubric and model answer, and stores the mark and feedback.
3. Faculty can review the mark and override it.

**Import from Google Sheets**
1. Faculty paste a sheet link, and the server opens the sheet and guesses which column is which.
2. **Check** is a dry run that shows what will be added, updated and skipped (with reasons).
3. **Import** writes students to the Students tab, or scores to the Scores tab (one row per student per import), in a single write.
4. Connected sheets re-sync every hour or on *Sync now*. Scores for students who haven't signed in yet are kept until they do.

---

## Data model (the Google Sheet)

| Tab | One row per | Key columns |
|---|---|---|
| Students | student | email, name, batch, roll_no, status, xp, level, solved, streak, … (summary columns for the leaderboard), state (full progress as JSON, gzipped when large) |
| Faculty | faculty or admin | email, name, role (faculty/admin), status, last_login |
| Signups | first-time staff sign-in | email, name, status (pending/approved/rejected), decided_by |
| Submissions | scenario answer | student_email, qid, attempt, answer, status, ai_score, ai_feedback, faculty_score, final_score |
| CustomMCQ | faculty-added MCQ | bank, topic, question, options, answer, explanation, active |
| Imports | connected sheet or uploaded file | name, kind (students/scores), url, tab, column mapping, show to students, last_sync |
| Scores | student × scores import | email, import_id, data (column → value) |
| Log | event | time, who, type, detail |

The practice database for SQL questions (20 tables: employees, orders, food_orders, app_events, trades, shipments, loan_applications, …) is separate. It lives in `data/schema.sql` and is loaded into the browser.

---

## Security

- **Only Newton School accounts.** Google sign-in is checked on the server on every login: the token must be for this app, unexpired, email-verified, and from a Google Workspace account on an allowed domain. There are no passwords or PINs.
- **Roles are checked on every call.** For faculty and admin actions, the role is read fresh from the sheet, not trusted from the session token, so removing someone takes effect immediately.
- **Sessions** are signed with a secret that lives only in Apps Script's Script Properties, as does the Gemini API key. Neither is in this repository.
- **The Google Sheet stays private** to the owner. The Apps Script URL is public, but every action needs a valid session.
- **Spreadsheet formula injection is blocked.** Any text starting with `= + - @` is stored as plain text.
- **Students never see** other students' emails or private marks. Imported scores are shown to a student only when faculty switch *Show* on.

---

## Repository layout

```
├── index.html            ← built page served by GitHub Pages (generated, don't edit)
├── privacy.html
├── src/
│   ├── template.html     ← page shell + CSS
│   └── app.js            ← all front-end logic
├── data/
│   ├── questions.json    ← 100 SQL questions with solutions, hints, explanations
│   ├── mcq.json          ← 160 MCQs
│   ├── subjective.json   ← 24 scenario questions + rubrics + model answers
│   ├── learn.json        ← Big Data & DE lessons and interview Q&A
│   ├── experiences.json  ← 39 interview experiences
│   ├── schema.sql        ← practice database (20 tables)
│   ├── meta.json         ← worlds, levels, badges
│   └── config.json       ← backend URL + Google client ID
├── backend/
│   └── Code.gs           ← Apps Script server
├── vendor/               ← sql.js (SQLite in WebAssembly)
├── tools/                ← build, content tool, mock backend, tests, audit
└── docs/                 ← setup guides, updating guide, architecture, question index
```

---

## Run, build and test

```bash
python3 tools/qtool.py check          # every model solution runs and returns the expected shape
python3 tools/build.py                # builds index.html
node tools/test_backend.js            # server logic against a local Apps Script stand-in (110+ checks)
python3 tools/test_portal.py          # browser tests, offline mode
python3 tools/test_portal_backend.py  # browser tests with sign-in, faculty, admin and import flows
python3 tools/audit_portal.py         # opens every page at desktop and phone widths and reports problems
```

The browser tests need Playwright (`pip install playwright && playwright install chromium`).

To try the server locally, run `node tools/mock_backend.js 8799` and build with `SQLQ_BACKEND=http://127.0.0.1:8799/exec`.

---

## Setup and docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): a deeper look at the design, every server action, and how to extend it
- [docs/BACKEND_SETUP.md](docs/BACKEND_SETUP.md): set up your own copy (Google Sheet, Apps Script, Google sign-in, Gemini key), plus everyday admin tasks and Import from Google Sheets
- [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md): overview for mentors and a 4-week plan
- [docs/UPDATING.md](docs/UPDATING.md): add questions, MCQs, scenario questions, lessons and experiences
- [docs/question_index.csv](docs/question_index.csv): every SQL question with world, level and tags

**For students:** open the live link, click *Sign in with Google* with your **@nst.rishihood.com** account, and start with Basics Camp.
**For faculty:** sign in with your **@newtonschool.co** account. The first time, an admin approves you.

All practice data is fictional. Company names on questions show where a skill appears in job descriptions, not that the company asked that exact question.

---

Created and maintained by **Omkar Gokhale**, Data Engineer and SME, Newton School.
