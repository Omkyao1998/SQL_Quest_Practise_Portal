// Backend tests against a local stand-in for Apps Script (tools/mock_backend.js). Run: node tools/test_backend.js
const { makeContext, call, gcred, glogin } = require("./mock_backend");
let fails = 0;
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const ADMIN = "omkar.gokhale@newtonschool.co";

// ---- who can get in ----
const ctx = makeContext();
const err = (email, extra) => glogin(ctx, email, extra).error || "";
ok(/only for Newton School/.test(err("someone@gmail.com")), "a gmail.com account is refused");
ok(/only for Newton School/.test(err("fake@newtonschool.co", { hd: "" })), "a non-Workspace account claiming a newtonschool.co email is refused (no hd)");
ok(/only for Newton School/.test(err("x@newtonschool.co.evil.com", { hd: "newtonschool.co.evil.com" })), "look-alike domain refused");
ok(/only for Newton School/.test(err("y@newtonschool.co", { email_verified: "false" })), "unverified email refused");
ok(/not made for SQL Quest/.test(err("z@newtonschool.co", { aud: "someone-elses-app" })), "a token made for another app is refused");
ok(/expired/.test(err("z@newtonschool.co", { exp: String(Math.floor(Date.now() / 1000) - 10) })), "expired Google token refused");
ok(!call(ctx, { action: "googleLogin", credential: "not-a-real-token" }).ok, "garbage token refused");
["studentLogin", "facultyLogin", "changePin", "changePassword", "adminSetPin", "facultyResetPassword", "resetPin"].forEach(a =>
  ok(call(ctx, { action: a, roll: "X", pin: "1234", username: "omkar", password: "ChangeMe@123" }).error === "Unknown action", "old login action removed: " + a));
ok(ctx.__sheets.Signups.rows.length === 1, "refused sign-ins never reach the Signups tab");

// ---- first admin, pending signups, approvals ----
const adm = glogin(ctx, ADMIN, { name: "Omkar Gokhale" });
ok(adm.ok && adm.role === "admin" && adm.profile.email === ADMIN, "first admin (FIRST_ADMINS) gets admin at first sign-in");
const p1 = glogin(ctx, "riya.desai@newtonschool.co", { name: "Riya Desai" });
ok(p1.ok && p1.pending && !p1.token, "a new Newton account is added as pending, with no access");
ok(glogin(ctx, "riya.desai@newtonschool.co").pending && ctx.__sheets.Signups.rows.filter(r => r[0] === "riya.desai@newtonschool.co").length === 1, "signing in again stays pending without duplicate rows");
ok(ctx.__sheets.Signups.rows[0].join(",") === "email,name,requested,status,decided_by,decided_at,decision,last_try" && ctx.__sheets.Students.rows[0][0] === "email", "sheet headers are readable (email, not internal names)");
glogin(ctx, "arjun.mehta@newtonschool.co", { name: "Arjun Mehta" }); glogin(ctx, "priya.k@newtonschool.co", { name: "Priya K" }); glogin(ctx, "spam.person@newtonschool.co");
const sl = call(ctx, { action: "signupList", token: adm.token });
ok(sl.ok && sl.rows.filter(r => r.status === "pending").length === 4, "admin sees 4 pending signups");
ok(call(ctx, { action: "adminSummary", token: adm.token }).signups.pending === 4, "admin home counts pending signups");
ok(call(ctx, { action: "signupDecide", token: adm.token, emails: ["riya.desai@newtonschool.co", "arjun.mehta@newtonschool.co"], decision: "student", batch: "2027-A" }).count === 2, "admin approves two students into a batch");
ok(call(ctx, { action: "signupDecide", token: adm.token, emails: ["priya.k@newtonschool.co"], decision: "faculty" }).ok, "admin approves a faculty member");
ok(call(ctx, { action: "signupDecide", token: adm.token, emails: ["spam.person@newtonschool.co"], decision: "reject" }).ok, "admin rejects a request");
const rej = glogin(ctx, "spam.person@newtonschool.co");
ok(rej.pending && rej.rejected && !rej.token, "rejected person still gets no access");
const s1 = glogin(ctx, "riya.desai@newtonschool.co");
ok(s1.ok && s1.role === "student" && s1.profile.batch === "2027-A" && s1.profile.name === "Riya Desai", "approved student signs in with their batch");
const f1 = glogin(ctx, "priya.k@newtonschool.co");
ok(f1.ok && f1.role === "faculty", "approved faculty signs in as faculty");
ok(!call(ctx, { action: "signupList", token: f1.token }).ok && !call(ctx, { action: "signupDecide", token: f1.token, emails: ["spam.person@newtonschool.co"], decision: "admin" }).ok, "faculty cannot see or approve signups");
ok(!call(ctx, { action: "signupList", token: s1.token }).ok && !call(ctx, { action: "overview", token: s1.token }).ok, "students cannot reach faculty or admin data");

// ---- pre-approval by admin ----
ok(/Only @newtonschool.co/.test(call(ctx, { action: "rosterAdd", token: adm.token, rows: [{ email: "a@gmail.com", name: "A" }] }).error), "admin can't add a non-Newton email");
const ra = call(ctx, { action: "rosterAdd", token: adm.token, rows: [{ email: "Sana.Khan@NewtonSchool.co", name: "Sana Khan", batch: "2027-B", rollNo: "NST003" }, { email: "priya.k@newtonschool.co", name: "Priya" }] });
ok(ra.ok && ra.added === 1 && ra.skipped.length === 1, "pre-approved student added (email case ignored); a staff email is skipped");
const s3 = glogin(ctx, "sana.khan@newtonschool.co");
ok(s3.ok && s3.role === "student" && s3.profile.rollNo === "NST003", "pre-approved student goes straight in at first sign-in");
ok(/Use their @newtonschool.co/.test(call(ctx, { action: "facultyAdd", token: adm.token, email: "x@gmail.com", name: "X" }).error), "faculty must have a Newton email");
ok(/is a student/.test(call(ctx, { action: "facultyAdd", token: adm.token, email: "sana.khan@newtonschool.co", name: "S" }).error), "a student email can't also be added as staff");
ok(call(ctx, { action: "facultyAdd", token: adm.token, email: "rahul.v@newtonschool.co", name: "Rahul V", role: "admin" }).ok && glogin(ctx, "rahul.v@newtonschool.co").role === "admin", "admin pre-adds another admin who goes straight in");

// ---- progress, leaderboard, scenarios (unchanged behaviour) ----
const bigState = { solved: {}, note: "x".repeat(60000) };
for (let i = 1; i <= 100; i++) bigState.solved[i] = { xp: 10 };
ok(call(ctx, { action: "saveState", token: s1.token, state: bigState, summary: { xp: 640, solved: 100, hard: 10, level: "Window Wizard" }, qsum: { s: [1, 2, 3] }, event: { type: "solve", qid: 3 } }).ok, "save large state (compressed)");
const me = call(ctx, { action: "me", token: s1.token });
ok(me.ok && Object.keys(me.state.solved).length === 100 && me.state.note.length === 60000 && me.profile.email === "riya.desai@newtonschool.co", "state round-trips intact");
ok(!call(ctx, { action: "saveState", token: adm.token, state: {} }).ok, "staff cannot save student state");
ok(!call(ctx, { action: "board", token: s1.token.slice(0, -2) + "xx" }).ok, "tampered token rejected");
const s2 = glogin(ctx, "arjun.mehta@newtonschool.co");
call(ctx, { action: "saveState", token: s2.token, state: {}, summary: { xp: 900 } });
const b = call(ctx, { action: "board", token: s1.token });
ok(b.ok && b.rows.length === 3 && b.rows[0].name === "Arjun Mehta" && !JSON.stringify(b).includes("@"), "leaderboard sorted by XP, no emails exposed");
ok(call(ctx, { action: "board", token: s1.token, batch: "2027-b" }).rows.length === 1, "leaderboard batch filter");
const goodAns = "WHERE filters rows before grouping and HAVING filters groups after aggregation. Logical order of execution: FROM, WHERE, GROUP BY, HAVING, SELECT. Example: HAVING COUNT(*) > 5 with WHERE status='delivered'. Clear simple language.";
ok(!call(ctx, { action: "submitScenario", token: s1.token, qid: "s3", answer: "too short" }).ok, "too-short answer rejected");
const sub = call(ctx, { action: "submitScenario", token: s1.token, qid: "s3", answer: goodAns });
ok(sub.ok && sub.submission.status === "ai_graded" && sub.submission.finalScore > 5, "scenario graded by (mock) AI");
call(ctx, { action: "submitScenario", token: s1.token, qid: "s3", answer: goodAns + " again" }); call(ctx, { action: "submitScenario", token: s1.token, qid: "s3", answer: goodAns + " third" });
ok(!call(ctx, { action: "submitScenario", token: s1.token, qid: "s3", answer: goodAns + " fourth" }).ok, "4th attempt blocked (max 3)");
ctx.__set("aiBusy", true);
const p = call(ctx, { action: "submitScenario", token: s2.token, qid: "d2", answer: "Atomicity means all or nothing, consistency keeps rules, isolation separates concurrent transfers, durability survives crash after commit." });
ok(p.ok && p.submission.status === "pending", "AI busy → stays pending");
ctx.__set("aiBusy", false); ctx.gradePending();
ok(call(ctx, { action: "myScenario", token: s2.token }).rows[0].status === "ai_graded", "5-minute trigger grades pending answers");
ok(call(ctx, { action: "grade", token: f1.token, id: sub.submission.id, score: 9.5, comment: "Great example" }).ok, "faculty overrides AI mark");
const ov = call(ctx, { action: "overview", token: f1.token });
const riya = ov.rows.find(r => r.roll === "riya.desai@newtonschool.co");
ok(ov.ok && riya.xp === 640 && riya.scenarioAvg > 0 && riya.activated, "faculty overview by email, with summary and scenario average");
const det = call(ctx, { action: "student", token: adm.token, roll: "riya.desai@newtonschool.co" });
ok(det.ok && det.submissions.length === 3 && det.state.solved && det.log.length >= 1, "student drill-down (also used for admin 'view as student')");
ok(call(ctx, { action: "mcqSave", token: f1.token, mcq: { bank: "de", topic: "Airflow", q: "=Airflow schedules?", opts: ["DAGs", "Tables", "Images", "Emails"], ans: 0, explain: "DAGs" } }).ok, "faculty adds MCQ");
ok(call(ctx, { action: "mcqList", token: s1.token }).rows[0].q === "Airflow schedules?", "students see custom MCQ (formula prefix stripped)");

// ---- admin controls ----
ok(call(ctx, { action: "studentUpdate", token: adm.token, roll: "riya.desai@newtonschool.co", name: "Riya D", batch: "2027-C", rollNo: "NST001" }).ok
  && call(ctx, { action: "adminStudents", token: adm.token }).rows.find(r => r.roll === "riya.desai@newtonschool.co").rollNo === "NST001", "admin edits name, batch and roll number");
ok(call(ctx, { action: "studentsBulk", token: adm.token, rolls: ["arjun.mehta@newtonschool.co"], op: "disable" }).ok && /disabled/.test(err("arjun.mehta@newtonschool.co"))
  && !call(ctx, { action: "saveState", token: s2.token, state: {}, summary: {} }).ok, "disabled student is blocked at sign-in and on save");
ok(call(ctx, { action: "studentsBulk", token: adm.token, rolls: ["arjun.mehta@newtonschool.co"], op: "enable" }).ok && glogin(ctx, "arjun.mehta@newtonschool.co").role === "student", "re-enabled student can sign in");
ok(call(ctx, { action: "studentsBulk", token: adm.token, rolls: ["sana.khan@newtonschool.co"], op: "delete" }).count === 1 && glogin(ctx, "sana.khan@newtonschool.co").pending, "a deleted student who signs in again is pending again");
ok(call(ctx, { action: "facultyUpdate", token: adm.token, username: "priya.k@newtonschool.co", role: "admin" }).ok && call(ctx, { action: "adminSummary", token: f1.token }).ok, "promotion applies to an existing session");
ok(call(ctx, { action: "facultyUpdate", token: adm.token, username: "priya.k@newtonschool.co", role: "faculty" }).ok && !call(ctx, { action: "adminSummary", token: f1.token }).ok, "demotion applies at once");
ok(call(ctx, { action: "facultyUpdate", token: adm.token, username: "priya.k@newtonschool.co", status: "disabled" }).ok && !call(ctx, { action: "overview", token: f1.token }).ok && /disabled/.test(err("priya.k@newtonschool.co")), "disabled faculty blocked");
ok(!call(ctx, { action: "facultyUpdate", token: adm.token, username: ADMIN, role: "faculty" }).ok && !call(ctx, { action: "facultyRemove", token: adm.token, username: ADMIN }).ok, "admin can't demote or delete self");
ok(call(ctx, { action: "signupRemove", token: adm.token, emails: ["spam.person@newtonschool.co"] }).count === 1, "admin can clear a signup request");
const lg = call(ctx, { action: "adminLog", token: adm.token });
ok(lg.ok && lg.rows.some(r => r.type === "signup") && lg.rows.some(r => /approved as student/.test(r.detail)), "signups and approvals are logged");
const noAdmins = makeContext();
ok(glogin(noAdmins, "someone.else@newtonschool.co").pending && glogin(noAdmins, ADMIN).role === "admin", "only FIRST_ADMINS emails can claim admin on an empty sheet");

// ---- no AI key ----
const noAi = makeContext({ noAi: true });
const a2 = glogin(noAi, ADMIN);
call(noAi, { action: "rosterAdd", token: a2.token, rows: [{ email: "x1@newtonschool.co", name: "X" }] });
const x = glogin(noAi, "x1@newtonschool.co");
ok(call(noAi, { action: "submitScenario", token: x.token, qid: "b3", answer: "3000 students, 80% present, 60% visit canteen, 1.5 purchases each, 75% UPI share gives about 1,770 transactions." }).submission.status === "pending", "no API key → submission waits for faculty");

// ---- class-size load: saves must not read whole sheets ----
const L = makeContext();
const la = glogin(L, ADMIN);
call(L, { action: "rosterAdd", token: la.token, rows: Array.from({ length: 300 }, (_, i) => ({ email: "s" + i + "@newtonschool.co", name: "Student " + i, batch: i % 2 ? "A" : "B" })) });
const lt = glogin(L, "s150@newtonschool.co").token;
const st0 = L.__sheets.Students.fullReads || 0, lg0 = L.__sheets.Log.fullReads || 0;
for (let k = 0; k < 20; k++) call(L, { action: "saveState", token: lt, state: { note: "x".repeat(20000) }, summary: { xp: k }, event: { type: "solve", qid: k } });
ok((L.__sheets.Students.fullReads || 0) === st0 && (L.__sheets.Log.fullReads || 0) === lg0, "20 saves read one row each, never the whole Students or Log sheet");
ok(L.__sheets.Students.rows.find(r => r[0] === "s150@newtonschool.co")[7] === 19, "single-row save writes the right row");
const b1 = call(L, { action: "board", token: lt }), r0 = L.__sheets.Students.fullReads;
call(L, { action: "board", token: lt });
ok(b1.rows.length === 1 && L.__sheets.Students.fullReads === r0, "leaderboard served from a 30-second cache, only students who signed in");
glogin(L, "s7@newtonschool.co");
ok(call(L, { action: "board", token: lt }).rows.length === 2, "cache refreshes when another student signs in");

// ---- sheet safety ----
const H = makeContext();
const ha = glogin(H, ADMIN);
call(H, { action: "rosterAdd", token: ha.token, rows: [{ email: "h1@newtonschool.co", name: "+Plus Name", batch: "-B" }] });
ok(!H.__sheets.Students.rows.flat().includes("#ERROR!"), "text starting with + or - never becomes a broken formula");
const W = makeContext();
W.__sheets.Signups.maxCols = 4; W.__sheets.Signups.rows.forEach(r => r.length = Math.min(r.length, 4));
const W2 = makeContext({ sheets: W.__sheets, props: W.__props, skipSetup: true });
ok(glogin(W2, "new.person@newtonschool.co").pending && W.__sheets.Signups.maxCols >= 8, "a too-narrow tab is widened automatically");

// ---- speed: one trip at sign-in, light reads, no lost data ----
const Q = makeContext();
const qa = glogin(Q, ADMIN);
call(Q, { action: "mcqSave", token: qa.token, mcq: { bank: "dbms", topic: "Keys", q: "Primary key allows NULL?", opts: ["No", "Yes", "Sometimes", "Only once"], ans: 0 } });
call(Q, { action: "rosterAdd", token: qa.token, rows: Array.from({ length: 50 }, (_, i) => ({ email: "q" + i + "@newtonschool.co", name: "Q " + i, batch: "A" })) });
ok(qa.extras && qa.extras.mcq.length === 0 && glogin(Q, ADMIN).extras.mcq.length === 1, "staff sign-in brings custom MCQs in the same trip");
const r0q = Q.__sheets.Students.fullReads || 0;
const q1 = glogin(Q, "q10@newtonschool.co");
ok(q1.ok && q1.extras.mcq.length === 1 && Array.isArray(q1.extras.subs) && (Q.__sheets.Students.fullReads || 0) === r0q, "student sign-in: one trip with MCQs and answers, without reading the whole class");
call(Q, { action: "saveState", token: q1.token, state: { solved: { 1: { xp: 10 } }, mark: "keep-me" }, summary: { xp: 10 } });
call(Q, { action: "studentUpdate", token: qa.token, roll: "q10@newtonschool.co", name: "Q Ten", batch: "B", rollNo: "R10" });
call(Q, { action: "studentsBulk", token: qa.token, rolls: ["q10@newtonschool.co"], op: "batch", batch: "C" });
const meq = call(Q, { action: "me", token: q1.token });
ok(meq.state && meq.state.mark === "keep-me" && meq.profile.batch === "C" && meq.extras.mcq.length === 1, "admin edits never wipe a student's saved progress; refresh is one trip too");
ok(call(Q, { action: "studentsBulk", token: qa.token, rolls: ["q2@newtonschool.co", "q3@newtonschool.co"], op: "delete" }).count === 2
  && call(Q, { action: "saveState", token: q1.token, state: { mark: "after-delete" }, summary: { xp: 20 } }).ok
  && call(Q, { action: "me", token: q1.token }).state.mark === "after-delete" && Q.__sheets.Students.rows.find(r => r[0] === "q11@newtonschool.co")[23] !== "after-delete", "rows moving after a delete: saves still land on the right student");
ok(call(Q, { action: "student", token: qa.token, roll: "q10@newtonschool.co" }).state.mark === "after-delete", "student detail (and view-as-student) still sees full progress");

console.log(fails ? fails + " FAILED" : "ALL PASSED");
process.exit(fails ? 1 : 0);
