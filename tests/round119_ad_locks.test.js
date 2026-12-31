// 第一百一十九輪批次 AD 組：加行（寫在最後一行之下）的入口全部要在鎖之內。
// 執行方式：node tests/round119_ad_locks.test.js
//
//   AD1 靜態：由每個入口（api*、選單、排程）沿呼叫關係找，去到「加行」而沿途沒有經過鎖 ⇒ 失敗。
//       新加的入口漏了加鎖，這一支會變紅；真的不用加鎖的，在 EXEMPT 寫明原因。
//   AD2 兩個動作同時加行：第二個在鎖之外被擋，不會蓋過第一個
//   AD3 放鎖之前先把寫入推到試算表；排程等不到鎖仍照做
//   AD4 編號有隨機尾碼，同一秒的兩筆不同編號
// 假 ID（P97xx）、假名。

const fs = require('fs');
const path = require('path');
const { loadGasSource } = require('./helpers/gas_loader.js');
const { buildUnavailableScene, T1 } = require('./helpers/unavailable_scene.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500));
}

const SRC = path.join(__dirname, '..', 'src');

/** 把註解和字串內容換成空白（長度不變），之後的括號配對、呼叫辨認才準確。 */
function blankOut(src) {
  let out = ''; let i = 0;
  const pad = (s) => s.replace(/[^\n]/g, ' ');
  while (i < src.length) {
    const two = src.substr(i, 2);
    if (two === '/*') { const e = src.indexOf('*/', i + 2) + 2; out += pad(src.slice(i, e)); i = e; continue; }
    if (two === '//') { let e = src.indexOf('\n', i); if (e === -1) e = src.length; out += pad(src.slice(i, e)); i = e; continue; }
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      let e = i + 1;
      while (e < src.length && src[e] !== c) { if (src[e] === '\\') e++; e++; }
      out += c + pad(src.slice(i + 1, e)) + c; i = e + 1; continue;
    }
    if (c === '/' && /[=(,:!&|?{};\n]\s*$/.test(out.slice(-20))) {   // 正則表達式
      let e = i + 1; let cls = false;
      while (e < src.length && (cls || src[e] !== '/')) { if (src[e] === '\\') e++; else if (src[e] === '[') cls = true; else if (src[e] === ']') cls = false; e++; }
      out += '/' + pad(src.slice(i + 1, e)) + '/'; i = e + 1; continue;
    }
    out += c; i++;
  }
  return out;
}

/** 拿走 `withMutationLock_(…)`（及 OrContinue、IfFree）括號內的全部內容——那裏已經在鎖之內。 */
function removeLocked(body) {
  const re = /withMutationLock(?:OrContinue|IfFree)?_\(/g;
  let out = ''; let last = 0; let m;
  while ((m = re.exec(body))) {
    let depth = 1; let e = m.index + m[0].length;
    while (e < body.length && depth > 0) { if (body[e] === '(') depth++; else if (body[e] === ')') depth--; e++; }
    out += body.slice(last, m.index);
    last = e; re.lastIndex = e;
  }
  return out + body.slice(last);
}

const APPENDS = /getLastRow\(\)\s*(?:,\s*\d+\s*\))?\s*\+\s*\d|\blastRow\s*\+\s*1|\.appendRow\(/;
const WRITES = /\.setValues?\(|\.appendRow\(/;

function scan(sources) {
  const fns = {};
  const strings = {};
  Object.keys(sources).forEach((file) => {
    const clean = blankOut(sources[file]);
    (sources[file].match(/'[A-Za-z][A-Za-z0-9]*_'/g) || []).forEach((s) => { strings[s.slice(1, -1)] = true; });
    const re = /^function ([A-Za-z0-9_]+)\s*\(/gm; const at = []; let m;
    while ((m = re.exec(clean))) at.push([m[1], m.index]);
    at.forEach((x, i) => {
      const whole = clean.slice(x[1] + ('function ' + x[0]).length, i + 1 < at.length ? at[i + 1][1] : clean.length);
      fns[x[0]] = { file: file, whole: whole, body: removeLocked(whole), ownLock: /getDocumentLock\(|getScriptLock\(/.test(whole) };
    });
  });
  const names = Object.keys(fns);
  const calledBy = {};
  names.forEach((n) => {
    fns[n].calls = Array.from(new Set((fns[n].body.match(/[A-Za-z_][A-Za-z0-9_]*(?=\s*\()/g) || []))).filter((x) => fns[x] && x !== n);
    // 有沒有人提到它，要看整個函式（包括在鎖之內的部分、當作參數傳入的）
    (fns[n].whole.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).forEach((c) => { if (c !== n) calledBy[c] = true; });
    fns[n].appends = APPENDS.test(fns[n].body) && WRITES.test(fns[n].body);
  });
  // 入口：公開函式、沒有人直接呼叫的、或者以名字（字串）登記的（選單、觸發器）
  const entries = names.filter((n) => !/_$/.test(n) || !calledBy[n] || (strings[n] && /^(run|daily|on)/.test(n)));
  const out = [];
  entries.forEach((n) => {
    const seen = {}; const queue = [[n, n]];
    while (queue.length) {
      const [x, trail] = queue.shift();
      if (seen[x]) continue;
      seen[x] = true;
      if (fns[x].ownLock) continue;
      // AuditLog 是紀錄：每個動作（包括不改資料的）都會寫，見 EXEMPT 的說明
      if (x === 'writeAuditLogs_') continue;
      if (fns[x].appends) { out.push({ entry: n, trail: trail }); break; }
      fns[x].calls.forEach((c) => queue.push([c, trail + ' > ' + c]));
    }
  });
  return { hits: out };
}

/** 不用加鎖的入口，逐個寫明原因。 */
const SELFTEST = '測試工具：只寫自己的結果表（每次先清空再寫），由一個人執行，不寫職事表資料';
const EXEMPT = {
  runMonkeyFromMenu_: SELFTEST, runMonkeyResumeFromMenu_: SELFTEST,
  runSelfTestMachineFromMenu_: SELFTEST, runSelfTestMachineResumeFromMenu_: SELFTEST, runSelfTestRerunFailedFromMenu_: SELFTEST
};

console.log('\n=== AD1 靜態：全部加行的入口都在鎖之內 ===');
{
  const sources = {};
  fs.readdirSync(SRC).filter((f) => /\.gs$/.test(f)).forEach((f) => { sources[f] = fs.readFileSync(path.join(SRC, f), 'utf8'); });
  const r = scan(sources);
  if (process.argv[2] === '--list') { r.hits.forEach((h) => console.log(h.trail)); }
  const bad = r.hits.filter((h) => !EXEMPT[h.entry]);
  check('★★★★★★ 沒有任何入口可以不經過鎖就加行', bad.length === 0, bad.map((h) => h.trail).join('\n      '));
  const unused = Object.keys(EXEMPT).filter((k) => !r.hits.some((h) => h.entry === k));
  check('★★★★ 例外名單沒有過期的項目', unused.length === 0, unused);

  // 這一支真的捉得到：新入口漏鎖、鎖在旁邊但加行在外面
  const fake = Object.assign({}, sources, { 'Fake.gs': "function apiFakeAdd(p) {\n  withMutationLock_('x', function () { return 1; });\n  appendRowFields_(p.a, p.b, p.c);\n}\n" });
  check('★★★★★★ 新入口漏了加鎖 ⇒ 捉得到（就算同一個函式另有一段在鎖之內）', scan(fake).hits.some((h) => h.entry === 'apiFakeAdd'));
  const good = Object.assign({}, sources, { 'Fake.gs': "function apiFakeAdd(p) {\n  return withMutationLock_('加（一）', function () { return appendRowFields_(p.a, p.b, p.c); });\n}\n" });
  check('★★★★★ 加了鎖 ⇒ 不會誤報', !scan(good).hits.some((h) => h.entry === 'apiFakeAdd'));
}

console.log('\n=== AD2 同時加行 ===');
const sc = buildUnavailableScene({ extraFiles: ['MutationLock.gs'] });
const g = sc.gas;
const U = sc.C.UNAVAILABLE;
const one = (id, d) => ({ quarterId: '2099T1', personId: id, dateFrom: d, dateTo: d, appliesTo: 'ALL' });
{
  let held = false; let flushed = 0; const order = [];
  g.LockService.getDocumentLock = () => ({
    tryLock: () => { if (held) return false; held = true; order.push('lock'); return true; },
    releaseLock: () => { held = false; order.push('release'); }
  });
  const ss = g.SpreadsheetApp.getActiveSpreadsheet();
  g.SpreadsheetApp = { getActiveSpreadsheet: () => ss, flush: () => { flushed++; order.push('flush'); } };
  // 第一個動作寫到一半（已經計好寫在哪一行）時，第二個動作進來
  const orig = g.compactTimestamp_;
  let second = null; let inside = 0;
  g.compactTimestamp_ = () => {
    if (inside++ === 0) { try { const depth = g.withMutationLock_; second = tryAsOther(depth); } catch (e) { second = e; } }
    return '20990101000000';
  };
  // 模擬另一次執行：另一份程式、同一把鎖、同一份試算表
  function tryAsOther() {
    const other = buildOther();
    return other.apiSaveUnavailable(one('P9702', T1[1]));
  }
  function buildOther() {
    const o = buildUnavailableScene({ extraFiles: ['MutationLock.gs'] }).gas;
    o.LockService = g.LockService; o.SpreadsheetApp = g.SpreadsheetApp;
    o.compactTimestamp_ = () => '20990101000000';
    return o;
  }
  const before = sc.unav().length;
  const r1 = g.apiSaveUnavailable(one('P9701', T1[0]));
  check('★★★★★★ 第一個動作未完，第二個被擋，講明甚麼都沒有改動', second instanceof Error || (second && /另一個動作仍在進行/.test(second.message)), String(second && second.message));
  check('★★★★★★ 第一個動作的一行完整', r1.ok && sc.unav().length === before + 1 && sc.unav()[before][U.PERSON_ID] === 'P9701');
  check('★★★★★★ 放鎖之前先寫出緩衝', order.slice(0, 3).join() === 'lock,flush,release', order);
  const r2 = g.apiSaveUnavailable(one('P9702', T1[1]));
  check('★★★★★★ 之後再做 ⇒ 成功；同一秒的兩筆編號不同', r2.ok && r1.unavailableId !== r2.unavailableId && /^UNAV-20990101000000-[0-9a-f]{6}$/.test(r2.unavailableId), [r1.unavailableId, r2.unavailableId]);
  // 更新後的列表在放鎖之後才讀
  let lockedWhileReading = false; let reads = 0;
  const origList = g.buildUnavailableList_;
  g.buildUnavailableList_ = (a, b) => { reads++; lockedWhileReading = lockedWhileReading || held; return origList(a, b); };
  g.apiSaveUnavailable(one('P9703', T1[2]));
  check('★★★★★ 讀更新後的列表時已經放鎖（不阻礙下一筆）', reads === 1 && lockedWhileReading === false);
  g.buildUnavailableList_ = origList;
  g.compactTimestamp_ = orig;
}

console.log('\n=== AD3 每日排程 ===');
{
  const m = loadGasSource(['Constants.gs', 'Utils.gs', 'MutationLock.gs']);
  const log = [];
  m.log_ = (level, msg) => log.push(level + ' ' + msg);
  m.SpreadsheetApp = { flush: () => {} };
  // 第一百三十一輪批次 MA 組：拿到鎖之後會在 Script Properties 留下「正在執行」的記號
  const props = {};
  m.PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => (props[k] === undefined ? null : props[k]), setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; } }) };
  m.Utilities = { getUuid: () => 'u1' };
  const waits = [];
  m.LockService = { getDocumentLock: () => ({ tryLock: (ms) => { waits.push(ms); return true; }, releaseLock: () => log.push('release') }) };
  let nested = null;
  m.withMutationLockOrContinue_('每日', 60000, () => { nested = m.withMutationLock_('內層', () => 'ok'); });
  check('★★★★★★ 等一段時間拿鎖；內層不會自己鎖死自己', waits.join() === '60000' && nested === 'ok' && log.join() === 'release', [waits, log]);
  log.length = 0;
  m.LockService = { getDocumentLock: () => ({ tryLock: () => false, releaseLock: () => log.push('release') }) };
  check('★★★★★★ 等不到 ⇒ 照做並記錄，不可以令當日的生成、提醒全部不做', m.withMutationLockOrContinue_('每日', 60000, () => 'done') === 'done' && log.length === 1 && /照樣執行/.test(log[0]), log);
  const trig = fs.readFileSync(path.join(SRC, 'Trigger.gs'), 'utf8');
  check('★★★★★ 每日自動排程檢查用這一支', /function dailyAutomationCheck_\(\) \{[\s\S]{0,160}const report = withMutationLockOrContinue_\('每日自動排程檢查', AUTOMATION_LOCK_WAIT_MS, runDailyAutomationSteps_\);[\s\S]{0,260}return report;\s*\}/.test(trig));
}

console.log('\n=== AD4 編號 ===');
{
  const ids = {};
  for (let i = 0; i < 200; i++) ids[g.randomIdSuffix_()] = true;
  check('★★★★ 尾碼是 6 個十六進位字元，200 次基本上不重複', Object.keys(ids).every((x) => /^[0-9a-f]{6}$/.test(x)) && Object.keys(ids).length >= 199);
  const bare = [];
  fs.readdirSync(SRC).filter((f) => /^WebApp.*\.gs$/.test(f)).forEach((f) => {
    fs.readFileSync(path.join(SRC, f), 'utf8').split('\n').forEach((l, i) => {
      // EXCL-、ROLE- 由 allocate…Id_() 對照現有編號逐個加一，不會重複
      if (/'(UNAV|ALIAS|ELIG|WGT)-' \+ compactTimestamp_\(\)(?! \+ '-' \+ randomIdSuffix_\(\))/.test(l)) bare.push(f + ':' + (i + 1));
    });
  });
  check('★★★★★ 幹事介面加行的編號全部有隨機尾碼', bare.length === 0, bare);
}

console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILURE(S)'}`);
process.exit(fail === 0 ? 0 : 1);
