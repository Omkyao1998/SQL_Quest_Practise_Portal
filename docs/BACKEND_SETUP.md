# Backend setup: Newton-only sign-in, dashboards and AI marking (one time, about 30 minutes)

The portal itself stays on GitHub Pages. Sign-in, saved progress, the faculty and admin pages and scenario marking run on a small **Google Apps Script** attached to a **Google Sheet** that you own. It's free.

**Who can get in:** only people with a **@nst.rishihood.com** or **@newtonschool.co** Google account. Google confirms the account is real and belongs to a Google Workspace; the server checks that on every sign-in. Nobody types a password or PIN.

- **@nst.rishihood.com** (students): added to the Students tab automatically at their first sign-in. No approval step. An admin can still set their batch and roll no, or Disable them.
- **@newtonschool.co** (faculty and staff): the first sign-in waits in Sign-up requests until an admin approves it as student, faculty or admin.

**How people join:**
1. Someone clicks **Sign in with Google** and picks their Newton account.
2. The first time, they're added to the **Signups** tab as *pending* and see "Waiting for approval". They can't use anything yet.
3. An admin opens **📝 Sign-up requests** and approves them as **student** (with a batch), **faculty** or **admin**, or rejects them.
4. Admins can also **pre-approve** people by email (Manage students / Manage faculty); those people go straight in at their first sign-in.

You need: a Google account to own the Sheet (a personal Gmail works best, see Troubleshooting), and (for AI marking) a free Gemini API key.

---

## Step 1: The "Sign in with Google" client (10 min, already done for the live portal)

1. [console.cloud.google.com](https://console.cloud.google.com) → create a project (e.g. "SQL Quest").
2. **Google Auth Platform → Branding**: app name, support email, home page (your portal link) and privacy policy (`…/privacy.html`). Audience: **External**, then **Publish app** (only basic sign-in is used, so Google doesn't need to review it).
3. **Clients → Create client → Web application**. Authorized JavaScript origin: `https://<your-github-username>.github.io`. Copy the **client ID** (ends in `.apps.googleusercontent.com`). No client secret is needed.
4. Put the client ID in `data/config.json` (`google_client_id`) and in `backend/Code.gs` (`GOOGLE_CLIENT_ID`).

## Step 2: Create the Sheet and paste the script (5 min)

1. Make a Google Sheet, then **Extensions → Apps Script**.
2. Delete everything in `Code.gs` and paste the whole of [`backend/Code.gs`](../backend/Code.gs).
3. At the top, check:
   ```js
   const ALLOWED_DOMAIN = "newtonschool.co";      // needs admin approval
   const STUDENT_DOMAINS = ["nst.rishihood.com"]; // become students automatically
   const GOOGLE_CLIENT_ID = "…apps.googleusercontent.com";
   const FIRST_ADMINS = ["omkar.gokhale@newtonschool.co"];
   ```
   `FIRST_ADMINS` become admin automatically while the sheet has no active admin. Add more admins later from the portal.
4. 💾 **Save**, choose **setup** in the function dropdown and click **▶ Run**. Allow the permissions (**Advanced → Go to project → Allow**: "unsafe" only means Google hasn't reviewed your own script).

Setup creates the tabs **Students, Faculty, Signups, Submissions, CustomMCQ, Log**, writes the first admin row and starts a 5-minute timer that re-tries AI marking.

## Step 3: Gemini API key for AI marking (5 min)

1. [aistudio.google.com](https://aistudio.google.com) → **Get API key → Create API key**.
2. Apps Script → **⚙ Project Settings → Script properties → Add script property**: `GEMINI_API_KEY` = your key. Optional: `GEMINI_MODEL` (default `gemini-2.5-flash`).

> Keep the key private: never paste it into the portal, GitHub or chat. Without a key, everything still works and scenario answers wait for faculty to mark.

## Step 4: Deploy as a web app (3 min)

**Deploy → New deployment → Web app** · Execute as: **Me** · Who has access: **Anyone** → **Deploy**, and copy the URL ending in `/exec`.

"Anyone" only means browsers can reach the script. Every request still needs a signed session that the server issues only after a verified Google sign-in from an allowed domain (plus an admin approval for @newtonschool.co accounts).

## Step 5: Connect the portal (1 min)

Put the URL in `data/config.json` (`backend_url`), run `python3 tools/build.py` and push (or ask Claude).

## Step 6: First sign-in (2 min)

Open the portal, click **Sign in with your Newton School account** and use the FIRST_ADMINS email. You land on the **🛡️ Admin panel**. Then:
- **Pre-approve students**: Manage students → paste `email, name, batch, roll no` (one per line; copy the columns from Excel).
- **Add faculty/admins**: Manage faculty → email, name, role.
- **Share the link**. Anyone else from Newton who signs in appears in **📝 Sign-up requests** for you to approve.

---

## Everyday use

| Task | Where |
|---|---|
| Approve or reject people who signed in | 📝 Sign-up requests (admins) |
| Pre-approve, edit (batch, roll no), disable or delete students | 🎓 Manage students (admins) |
| See the portal exactly as a student sees it (read only) | 🎓 Manage students → 👁 View |
| Add or manage faculty and admins | 👩‍🏫 Manage faculty (admins) |
| Every student's progress, CSV export | 📋 Students |
| Questions the class is stuck on | 📈 Question analytics |
| Check or change AI marks | ✅ Review answers |
| Add your own MCQs | ➕ MCQ manager |
| AI key, marking queue, waiting sign-ups | 🛡️ Admin home → System check |

The Google Sheet is the raw data (emails are in the first column). You can sort or filter it, but don't rename the tabs or the header row.

## Import from Google Sheets

Faculty and admins: **Import from Sheets** in the menu.

1. **Pick what's in the sheet.**
   - **Students list:** an email column, plus name, batch and roll no if you have them. New students get accounts. Students already on SQL Quest get their details updated.
   - **Scores:** any columns, such as test marks, attendance or mock-interview ratings. Rows are matched to students by email or by roll no. To match by roll no, import the students list (with roll nos) first.
2. **Share the sheet** with the script's Google account (`OWNER_EMAIL` at the top of Code.gs, currently omkar1998.skg@gmail.com) as a **Viewer**. Then paste its link and click **Open sheet**.
   - No link, or your Workspace blocks sharing outside the organisation? Use **upload a file (.xlsx or .csv)** instead.
   - An .xlsx stored in Drive must first be opened and saved as a Google Sheet (File > Save as Google Sheets).
3. **Check the guessed columns.** Click **Check** to see what will happen. Nothing changes yet, and skipped rows are listed with the reason. Then click **Import**.

**What happens after the import:**
- Connected sheets are read again **every hour**, and whenever you click **Sync now**, so you can keep editing the sheet. Uploaded files aren't kept connected; upload the file again to update them.
- **Show/Hide** decides whether students see a scores import on their dashboard. Faculty always see it on the student's page and under **View**.
- **Remove** disconnects the sheet. A scores import's scores are removed from SQL Quest; students added from a list stay. Your sheet itself is never changed.
- Scores for students who haven't signed in yet are kept. They see them at their first sign-in.
- Two new tabs hold the data: **Imports** (one row per connected sheet) and **Scores** (one row per student per scores import).

## Updating the script later

Paste the new `Code.gs`, Save, then **Deploy → Manage deployments → ✏ Edit → Version: New version → Deploy**. The URL stays the same.

## Troubleshooting

- **"SQL Quest is only for Newton School"**: the person signed in with a personal Gmail or another domain. They must pick their @nst.rishihood.com (students) or @newtonschool.co (staff) account in Google's account chooser.
- **"Access blocked" from Google when a Newton user signs in**: the Newton Google Workspace admin may restrict third-party sign-in apps. Ask them to allow the "SQL Quest" app (it only asks for name and email).
- **"Who has access" doesn't offer "Anyone"**: common on college Workspace accounts. Own the Sheet and script with a personal Gmail instead (that's how the live portal runs).
- **Someone was deleted and signs in again**: they land in Sign-up requests as pending again.
- **Locked out of every admin account**: in the Faculty tab, set a row's `role` to `admin` and `status` to `active`, or delete all admin rows and sign in with a FIRST_ADMINS email.
- **Answers stay "Waiting for AI"**: check `GEMINI_API_KEY`. Busy periods are queued and retried every 5 minutes.
- **"Please sign in again"**: sessions last 14 days. Disabling an account or changing a role takes effect on the person's very next action.
- **Privacy**: names, emails, progress and answers live only in your Google Sheet; scenario answers are sent to Google's Gemini API for marking. Keep the Sheet shared with no one. The portal's privacy notice is at `privacy.html`.
- **Honest limits**: the question bank and model answers are part of the public page files on GitHub, so a determined outsider could read them without signing in. The sign-in lock protects accounts, progress, answers, marks and the leaderboard. XP is calculated in the browser; treat marks as practice signals and run formal assessments in a proctored setting.
