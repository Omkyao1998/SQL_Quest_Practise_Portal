const sheetCell = v => (typeof v === "string" ? (v[0] === "'" ? v.slice(1) : /^[=+\-@]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? "#ERROR!" : v) : v);   // how Google Sheets stores typed text
// Local stand-in for Google Apps Script so backend/Code.gs can be tested without deploying.
// Usage: node tools/mock_backend.js [port]   → serves the API at http://127.0.0.1:<port>/exec
// The Gemini API is faked: score depends on how many rubric keywords the answer mentions.
const fs = require("fs"), path = require("path"), vm = require("vm"), http = require("http"), crypto = require("crypto"), zlib = require("zlib");
const ROOT = path.join(__dirname, "..");

const CLIENT_ID = (fs.readFileSync(path.join(ROOT, "backend", "Code.gs"), "utf8").match(/const GOOGLE_CLIENT_ID = "([^"]+)"/) || [])[1];
const gcred = (email, extra) => "test|" + JSON.stringify(Object.assign({ email }, extra || {}));   // a fake Google sign-in for tests
const glogin = (ctx, email, extra) => call(ctx, { action: "googleLogin", credential: gcred(email, extra) });
function makeContext(opts = {}) {
  const sheets = opts.sheets || {}, props = opts.props || { GEMINI_API_KEY: opts.noAi ? "" : "test-key" }, cache = {};
  let aiBusy = !!opts.aiBusy;
  function Sheet(name) { this.name = name; this.rows = []; this.maxCols = 26; }
  Sheet.prototype = {
    appendRow(a) { this.maxCols = Math.max(this.maxCols, a.length); this.rows.push(a.map(sheetCell)); },
    setFrozenRows() {},
    getDataRange() { const s = this; s.fullReads = (s.fullReads || 0) + 1; return { getValues: () => s.rows.map(r => r.slice()) }; },
    deleteRow(r) { this.rows.splice(r - 1, 1); },
    getLastColumn() { return this.rows.length ? Math.max(...this.rows.map(r => r.length)) : 0; },
    getLastRow() { return this.rows.length; },
    getMaxColumns() { return this.maxCols; },
    insertColumnsAfter(after, n) { this.maxCols += n; },
    getRange(r, c, nr, nc) { const s = this; if (c - 1 + (nc || 1) > s.maxCols) throw new Error("The coordinates of the range are outside the dimensions of the sheet."); return { getValues() { if ((nr || 1) > 1 && (nc || 1) > 1) s.fullReads = (s.fullReads || 0) + 1; const out = []; for (let i = 0; i < (nr || 1); i++) { const row = s.rows[r - 1 + i] || []; const o = []; for (let j = 0; j < (nc || 1); j++) o.push(row[c - 1 + j] === undefined ? "" : row[c - 1 + j]); out.push(o); } return out; }, getValue() { const row = s.rows[r - 1] || []; return row[c - 1] === undefined ? "" : row[c - 1]; }, setValue(v) { const row = s.rows[r - 1] || (s.rows[r - 1] = []); row[c - 1] = sheetCell(v); }, setValues(v) { for (let i = 0; i < v.length; i++) { const row = s.rows[r - 1 + i] || (s.rows[r - 1 + i] = []); for (let j = 0; j < v[i].length; j++) row[c - 1 + j] = sheetCell(v[i][j]); } } }; },
  };
  const ss = { getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = new Sheet(n)) };
  const blob = (bytes, type) => ({ bytes: Buffer.from(bytes), getBytes() { return this.bytes; }, getDataAsString() { return this.bytes.toString("utf8"); } });
  const subjective = fs.readFileSync(path.join(ROOT, "data", "subjective.json"), "utf8");
  const ctx = {
    console, JSON, Math, Date, String, Number, Object, Array, Error, encodeURIComponent, Boolean,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: k => (cache[k] && cache[k].exp > Date.now() ? cache[k].v : null), put: (k, v, sec) => { cache[k] = { v, exp: Date.now() + (sec || 600) * 1000 }; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: s => ({ content: s, setMimeType() { return this; }, getContent() { return this.content; } }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: "sha256" },
      computeDigest: (alg, s) => [...crypto.createHash("sha256").update(s, "utf8").digest()],
      computeHmacSha256Signature: (v, k) => [...crypto.createHmac("sha256", k).update(v, "utf8").digest()],
      base64Encode: b => Buffer.from(typeof b === "string" ? Buffer.from(b, "utf8") : b).toString("base64"),
      base64EncodeWebSafe: b => Buffer.from(typeof b === "string" ? Buffer.from(b, "utf8") : b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
      base64Decode: s => [...Buffer.from(s, "base64")],
      base64DecodeWebSafe: s => [...Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64")],
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, tz, fmt) => d.toISOString().slice(0, 10),
      newBlob: (d, type) => blob(typeof d === "string" ? Buffer.from(d, "utf8") : d, type),
      gzip: b => blob(zlib.gzipSync(b.getBytes())),
      ungzip: b => blob(zlib.gunzipSync(b.getBytes())),
    },
    UrlFetchApp: {
      fetch(url, o) {
        if (url.indexOf("https://oauth2.googleapis.com/tokeninfo?id_token=") === 0) {     // fake Google: credential = "test|" + JSON of claims
          const cred = decodeURIComponent(url.split("id_token=")[1]);
          if (cred.indexOf("test|") !== 0) return { getResponseCode: () => 400, getContentText: () => '{"error":"invalid_token"}' };
          const c = JSON.parse(cred.slice(5)), email = String(c.email || "");
          const claims = Object.assign({ aud: CLIENT_ID, iss: "https://accounts.google.com", exp: String(Math.floor(Date.now() / 1000) + 3600), email_verified: "true", hd: email.split("@")[1], name: email.split("@")[0] }, c);
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(claims) };
        }
        if (url.indexOf("data/subjective.json") >= 0) return { getResponseCode: () => 200, getContentText: () => subjective };
        const m = url.match(/data\/(questions|mcq)\.json$/);
        if (m) { const txt = fs.readFileSync(path.join(ROOT, "data", m[1] + ".json"), "utf8"); return { getResponseCode: () => 200, getContentText: () => txt }; }
        if (aiBusy) return { getResponseCode: () => 429, getContentText: () => "busy" };
        const prompt = JSON.parse(o.payload).contents[0].parts[0].text;
        const answer = (prompt.split("<answer>")[1] || "").split("</answer>")[0].toLowerCase();
        const crit = prompt.split("RUBRIC:")[1].split("REFERENCE ANSWER")[0].trim().split("\n").filter(Boolean).map(l => {
          const m = l.match(/^\d+\. (.*) \(([\d.]+) marks\)$/); return { point: m[1], max: +m[2] };
        });
        const criteria = crit.map(c => {
          const words = c.point.toLowerCase().match(/[a-z]{5,}/g) || [];
          const hit = words.filter(w => answer.includes(w)).length / Math.max(1, words.length);
          return { point: c.point, max: c.max, awarded: Math.round(c.max * Math.min(1, hit * 1.5) * 2) / 2, comment: hit > 0.3 ? "Covered." : "Missing or thin." };
        });
        const text = JSON.stringify({ criteria, score: 0, strengths: ["Clear structure"], improve: ["Add a concrete example"], summary: "Mock feedback." });
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) };
      },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "backend", "Code.gs"), "utf8"), ctx);
  if (!opts.skipSetup) ctx.setup();
  ctx.__props = props;
  ctx.__set = (k, v) => { if (k === "aiBusy") aiBusy = v; else props[k] = v; };
  ctx.__sheets = sheets;
  return ctx;
}

function call(ctx, body) { return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent()); }

if (require.main === module) {
  const port = +process.argv[2] || 8799;
  const ctx = makeContext();
  // seed a roster so the UI can be tried immediately (first admin signs in; three students pre-approved)
  const adm = glogin(ctx, "omkar.gokhale@newtonschool.co", { name: "Omkar Gokhale" });
  call(ctx, { action: "rosterAdd", token: adm.token, rows: [{ email: "riya.desai@newtonschool.co", name: "Riya Desai", batch: "2027-A" }, { email: "arjun.mehta@newtonschool.co", name: "Arjun Mehta", batch: "2027-A" }, { email: "sana.khan@newtonschool.co", name: "Sana Khan", batch: "2027-B" }] });
  http.createServer((req, res) => {
    const h = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" };
    if (req.method === "OPTIONS") { res.writeHead(204, h); return res.end(); }
    let b = ""; req.on("data", c => b += c); req.on("end", () => {
      if (req.method === "POST" && b.indexOf('"__control"') >= 0) { const c = JSON.parse(b); ctx.__set(c.key, c.value); res.writeHead(200, h); return res.end('{"ok":true}'); }
      const out = req.method === "POST" ? ctx.doPost({ postData: { contents: b } }) : ctx.doGet({ parameter: {} });
      res.writeHead(200, h); res.end(out.getContent());
    });
  }).listen(port, "127.0.0.1", () => console.log("mock backend on http://127.0.0.1:" + port + "/exec"));
}
module.exports = { makeContext, call, gcred, glogin, CLIENT_ID };
