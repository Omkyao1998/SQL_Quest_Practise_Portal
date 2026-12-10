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

// ---- @nst.rishihood.com students get in automatically ----
{
  const R = makeContext(); const ra = glogin(R, ADMIN, { name: "Omkar Gokhale" });
  const st = glogin(R, "aarav.shah@nst.rishihood.com", { name: "Aarav Shah" });
  ok(st.ok && st.role === "student" && st.token && !st.pending && st.profile.email === "aarav.shah@nst.rishihood.com", "an @nst.rishihood.com account signs in as a student straight away");
  ok(R.__sheets.Students.rows.filter(r => r[0] === "aarav.shah@nst.rishihood.com").length === 1 && R.__sheets.Signups.rows.length === 1, "it is added to the Students tab once (not to Signups)");
  ok(glogin(R, "aarav.shah@nst.rishihood.com").ok && R.__sheets.Students.rows.filter(r => r[0] === "aarav.shah@nst.rishihood.com").length === 1, "signing in again uses the same row");
  ok(call(R, { action: "saveState", token: st.token, state: { mark: "rh" }, summary: { xp: 15 } }).ok && call(R, { action: "me", token: st.token }).state.mark === "rh", "their progress saves like any student");
  ok(/only for Newton School/.test(glogin(R, "fake@nst.rishihood.com", { hd: "" }).error || ""), "a non-Workspace account with an nst.rishihood.com email is refused");
  ok(/only for Newton School/.test(glogin(R, "x@rishihood.com").error || "") && /only for Newton School/.test(glogin(R, "x@nst.rishihood.com.evil.in").error || ""), "other rishihood or look-alike domains are refused");
  call(R, { action: "setStatus", token: ra.token, roll: "aarav.shah@nst.rishihood.com", status: "disabled" });
  ok(/disabled/.test(glogin(R, "aarav.shah@nst.rishihood.com").error || ""), "admin can still block an auto-added student (Disable)");
  ok(call(R, { action: "rosterAdd", token: ra.token, rows: [{ email: "meera.iyer@nst.rishihood.com", name: "Meera Iyer", batch: "2027-B", rollNo: "RH01" }] }).added === 1
    && glogin(R, "meera.iyer@nst.rishihood.com").profile.batch === "2027-B", "admin can pre-add nst.rishihood.com students with a batch");
  ok(call(R, { action: "facultyAdd", token: ra.token, email: "mentor@nst.rishihood.com", name: "Mentor", role: "faculty" }).ok && glogin(R, "mentor@nst.rishihood.com").role === "faculty", "an nst.rishihood.com person added as faculty signs in as faculty, not student");
  ok(glogin(R, "new.staff@newtonschool.co").pending, "@newtonschool.co accounts still wait for admin approval");
}

// ---- import from Google Sheets ----
{
  const LIST_ID = "1ClassListSheetForTests0000000000", MARKS_ID = "1MarksSheetForTests00000000000000";
  const external = {
    [LIST_ID]: { title: "Class list", tabs: { "Sheet1": [["", "", ""], ["Sr", "Student Name", "Mail ID", "Section", "Roll Number"],
      ["1", "Kabir Rao", "Kabir.Rao@nst.rishihood.com", "2027-A", "RH101"], ["2", "Isha Nair", "isha.nair@nst.rishihood.com", "2027-B", "RH102"],
      ["3", "Gmail Guy", "guy@gmail.com", "2027-B", "RH103"], ["4", "Omkar", "omkar.gokhale@newtonschool.co", "", ""], ["5", "Kabir again", "kabir.rao@nst.rishihood.com", "", ""], ["", "", "", "", ""]] } },
    [MARKS_ID]: { title: "Marks", tabs: { "Mock 1": [["Roll Number", "Name", "SQL (40)", "Aptitude", "Remark"], ["RH101", "Kabir", "34", "-2", "=cmd|' /C calc'!A0"], ["RH102", "Isha", "28", "20", "Good"], ["RH999", "Nobody", "1", "1", ""]] } },
  };
  const R = makeContext({ external }); const A = glogin(R, ADMIN, { name: "Omkar Gokhale" });
  const F = (() => { call(R, { action: "facultyAdd", token: A.token, email: "prof.x@newtonschool.co", name: "Prof X", role: "faculty" }); return glogin(R, "prof.x@newtonschool.co"); })();
  const url = id => "https://docs.google.com/spreadsheets/d/" + id + "/edit#gid=0";
  const st = glogin(R, "sana.khan@nst.rishihood.com", { name: "Sana Khan" });
  ok(call(R, { action: "importPeek", token: st.token, url: url(LIST_ID) }).error === "Faculty login required", "students can't use the import tools");
  ok(/full link of a Google Sheet/.test(call(R, { action: "importPeek", token: F.token, url: "hello" }).error), "a bad link gets a clear message");
  ok(/Share.*owner@example.com/.test(call(R, { action: "importPeek", token: F.token, url: url("1NotSharedSheet0000000000000000000") }).error), "a sheet that isn't shared says who to share it with");
  const pk = call(R, { action: "importPeek", token: F.token, url: url(LIST_ID) });
  ok(pk.ok && pk.headers.join("|") === "Sr|Student Name|Mail ID|Section|Roll Number" && pk.total === 5 && pk.tabs[0] === "Sheet1", "peek finds the header row (skipping blank rows) and counts rows");
  ok(pk.guess.email === "Mail ID" && pk.guess.name === "Student Name" && pk.guess.batch === "Section" && pk.guess.rollNo === "Roll Number", "peek guesses which column is which");
  const smap = { email: "Mail ID", name: "Student Name", batch: "Section", rollNo: "Roll Number" };
  const dry = call(R, { action: "importRun", token: F.token, kind: "students", url: url(LIST_ID), map: smap, dryRun: true });
  ok(dry.ok && dry.add === 2 && dry.update === 0 && dry.skipped.length === 3 && !R.__sheets.Students.rows.some(r => r[0] === "kabir.rao@nst.rishihood.com"), "check shows 2 new + 3 skipped and changes nothing");
  ok(dry.skipped.map(x => x.reason).join(";").match(/not a .*email.*faculty.*repeated/), "skip reasons: wrong domain, faculty account, repeated email");
  const imp = call(R, { action: "importRun", token: F.token, kind: "students", name: "Class list", url: url(LIST_ID), map: smap });
  ok(imp.ok && imp.add === 2 && R.__sheets.Students.rows.find(r => r[0] === "kabir.rao@nst.rishihood.com")[2] === "2027-A", "faculty imports students from a sheet (email lower-cased, batch set)");
  ok(R.__sheets.Imports.rows.length === 2 && R.__triggers.indexOf("syncImports") >= 0, "the sheet is saved as a connection and hourly auto-sync is switched on");
  ok(glogin(R, "kabir.rao@nst.rishihood.com").profile.rollNo === "RH101", "an imported student signs in with their batch and roll no already set");
  // scores by roll no
  const sm = { key: "roll_no", keyCol: "Roll Number", allCols: false, cols: ["SQL (40)", "Aptitude", "Remark"] };
  const sd = call(R, { action: "importRun", token: F.token, kind: "scores", name: "Mock test 1", url: url(MARKS_ID), tab: "Mock 1", map: sm, dryRun: true });
  ok(sd.ok && sd.students === 2 && sd.skipped.length === 1 && /doesn't match/.test(sd.skipped[0].reason), "scores check matches by roll no and flags unknown roll nos");
  const si = call(R, { action: "importRun", token: F.token, kind: "scores", name: "Mock test 1", url: url(MARKS_ID), tab: "Mock 1", map: sm, show: true });
  ok(si.ok && R.__sheets.Scores.rows.length === 3, "scores are stored, one row per student");
  const k = glogin(R, "kabir.rao@nst.rishihood.com"), ks = k.extras.scores;
  ok(ks.length === 1 && ks[0].name === "Mock test 1" && ks[0].items[0][0] === "SQL (40)" && ks[0].items[0][1] === "34", "the student gets their scores with sign-in (no extra trip)");
  ok(ks[0].items[1][1] === "-2" && R.__sheets.Scores.rows.slice(1).every(r => String(r[2]).charAt(0) === "{"), "a negative mark keeps its sign; formula-like text stays plain text inside the stored data");
  ok(call(R, { action: "student", token: F.token, roll: "isha.nair@nst.rishihood.com" }).scores[0].items[0][1] === "28", "faculty see a student's scores on their page");
  const lst = call(R, { action: "importList", token: F.token });
  ok(lst.ok && lst.owner === "owner@example.com" && lst.rows.length === 2 && lst.rows[0].kind === "scores" && lst.rows[0].show, "faculty see connected sheets and which account to share with");
  const sid = lst.rows[0].id;
  ok(call(R, { action: "importUpdate", token: F.token, id: sid, show: false }).ok && glogin(R, "kabir.rao@nst.rishihood.com").extras.scores.length === 0, "hiding an import hides it from students");
  ok(call(R, { action: "student", token: F.token, roll: "kabir.rao@nst.rishihood.com" }).scores.length === 1, "...but faculty still see it");
  // sync picks up edits; re-import replaces rather than duplicates
  external[MARKS_ID].tabs["Mock 1"][1][2] = "38";
  const sy = call(R, { action: "importSync", token: F.token, id: sid });
  ok(sy.ok && R.__sheets.Scores.rows.length === 3 && call(R, { action: "importView", token: F.token, id: sid }).rows.find(x => x.email === "kabir.rao@nst.rishihood.com").values["SQL (40)"] === "38", "Sync now picks up edited marks without duplicating rows");
  const v = call(R, { action: "importView", token: F.token, id: sid });
  ok(v.ok && v.columns.length === 3 && v.rows.length === 2 && v.rows[0].name, "faculty can view all students' values for an import");
  // scores by email from an uploaded file (no sheet link)
  const up = call(R, { action: "importRun", token: A.token, kind: "scores", name: "Attendance", headers: ["Email", "Attendance %"], data: [["kabir.rao@nst.rishihood.com", "92%"], ["new.kid@nst.rishihood.com", "80%"], ["x@gmail.com", "1"]], map: { key: "email", keyCol: "Email", allCols: true } });
  ok(up.ok && up.students === 2 && up.later === 1 && up.skippedCount === 1, "uploaded-file scores match by email; students who haven't signed in yet are kept for later");
  ok(glogin(R, "new.kid@nst.rishihood.com").extras.scores.find(x => x.name === "Attendance").items[0][1] === "80%", "a student who signs in later sees scores imported before they joined");
  ok(/uploaded file/.test(call(R, { action: "importSync", token: A.token, id: up.id }).error || ""), "an uploaded-file import can't be synced (asks to upload again)");
  // remove
  ok(call(R, { action: "importRemove", token: F.token, id: sid }).ok && !R.__sheets.Scores.rows.slice(1).some(r => r[1] === sid) && R.__sheets.Scores.rows.slice(1).filter(r => r[0]).length === 2, "removing a scores import removes only its scores");
  ok(R.__sheets.Students.rows.some(r => r[0] === "kabir.rao@nst.rishihood.com"), "students added from a list stay when things are disconnected");
  // auto sync
  external[LIST_ID].tabs["Sheet1"].push(["6", "Late Joiner", "late.joiner@nst.rishihood.com", "2027-C", "RH106"]);
  R.syncImports();
  ok(R.__sheets.Students.rows.some(r => r[0] === "late.joiner@nst.rishihood.com"), "the hourly auto-sync adds students newly typed into the connected sheet");
  ok(/Choose the column/.test(call(R, { action: "importRun", token: F.token, kind: "students", url: url(LIST_ID), map: { email: "Nope" }, dryRun: true }).error), "a wrong column choice gets a clear message");
}

console.log(fails ? fails + " FAILED" : "ALL PASSED");
process.exit(fails ? 1 : 0);
