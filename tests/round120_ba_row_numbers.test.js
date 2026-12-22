// 第一百二十輪批次 BA 組：工作表中間有空白行時，仍然要寫到正確的一行。
// 執行方式：node tests/round120_ba_row_numbers.test.js
//
//   BA1 找行：一行、兩行、最後有空白行；找不到、編號空白、編號重複
//   BA2 真入口：修改、取消、解除（及其他要找行寫回的入口）寫到正確的一行，其他行逐格不變；找不到編號時不寫入
//   BA3 靜態：不可以由 readSheet_() 的次序推算列號
// 假 ID（P97xx）、假名、假季度。

const fs = require('fs');
const path = require('path');
const { buildUnavailableScene, tok, T1 } = require('./helpers/unavailable_scene.js');
const { seedSheet } = require('./helpers/mock_sheets_realistic.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200));
}
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有跑完'); process.exitCode = 1; } });

/** 全部格的內容（第 1 行起）。 */
const dump = (sheet) => sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues()
  .map((r) => r.map((v) => (v instanceof Date ? v.toISOString() : String(v))));
/** 在指定列號插入 n 行空白，下面的行下移。 */
function insertBlank(sheet, at, n) {
  const cols = sheet.getLastColumn();
  const below = sheet.getRange(at, 1, sheet.getLastRow() - at + 1, cols).getValues();
  const blanks = Array.from({ length: n }, () => Array(cols).fill(''));
  sheet.getRange(at, 1, below.length + n, cols).setValues(blanks.concat(below));
}
/** 三種空白行的位置。每張假資料表有四筆（第 3 至 6 行），要改的是第三筆。 */
const LAYOUTS = {
  '中間有一行空白': (sh) => insertBlank(sh, 4, 1),
  '中間有兩行空白': (sh) => insertBlank(sh, 4, 2),
  '中間及最後都有空白行': (sh) => { insertBlank(sh, 5, 1); sh.getRange(sh.getLastRow() + 1, 1, 2, sh.getLastColumn()).setValues([0, 0].map(() => Array(sh.getLastColumn()).fill(''))); }
};
// 第一百二十一輪批次 CB／CC 組：〔暫時不做某崗位〕〔身分〕改用多筆輸入的入口，原意（只改正確的一行）不變
const one = (id, was, now) => ({ adds: [], updates: [{ key: 'k', id: id, was: was, now: now }] });
const EXTRA = ['WebAppExclusions.gs', 'WebAppRoles.gs', 'ManualEmail.gs', 'WebAppEligibility.gs', 'WebAppWeightEdit.gs', 'CombinedSkipBackfill.gs',
  'WebAppPreQuarterEdit.gs', 'WebAppRuleReview.gs', 'WebAppHwcas.gs'];
const scene = () => {
  const sc = buildUnavailableScene({ extraFiles: EXTRA });
  sc.logs = [];
  sc.gas.log_ = (level, msg) => sc.logs.push(level + ' ' + msg);
  return sc;
};
const seed = (sc, key, rows) => {
  const cols = Object.keys(sc.C[key]).map((k) => sc.C[key][k]);
  const old = sc.ss.getSheetByName(sc.S[key]);
  if (old) old.clear();
  return seedSheet(sc.ss, sc.S[key], ['說明'], cols, rows);
};
const IDS = ['P9701', 'P9702', 'P9703', 'P9704'];

console.log('\n=== BA1 找行 ===');
Object.keys(LAYOUTS).forEach((name) => {
  const sc = scene(); const g = sc.gas; const U = sc.C.UNAVAILABLE;
  const sheet = seed(sc, 'UNAVAILABLE', IDS.map((id, i) => ({ [U.UNAVAILABLE_ID]: 'U' + (i + 1), [U.PERSON_ID]: id })));
  LAYOUTS[name](sheet);
  const bad = ['U1', 'U2', 'U3', 'U4'].filter((id) => {
    const f = g.findRowById_(sc.S.UNAVAILABLE, U.UNAVAILABLE_ID, id);
    return sheet.getRange(f.sheetRow, 1).getValue() !== id || f.record[U.UNAVAILABLE_ID] !== id;
  });
  check('★★★★★★ ' + name + '：四個編號都找到自己的一行', bad.length === 0, bad);
});
{
  const sc = scene(); const g = sc.gas; const U = sc.C.UNAVAILABLE;
  const sheet = seed(sc, 'UNAVAILABLE', [['U1', 'P9701'], ['', 'P9702'], ['U3', 'P9703'], ['U3', 'P9704']]
    .map((x) => ({ [U.UNAVAILABLE_ID]: x[0], [U.PERSON_ID]: x[1] })));
  insertBlank(sheet, 4, 1);
  const none = g.findRowById_(sc.S.UNAVAILABLE, U.UNAVAILABLE_ID, 'U9');
  check('★★★★★★ 找不到 ⇒ sheetRow＝-1、record＝null', none.sheetRow === -1 && none.record === null, none);
  check('★★★★★★ 編號空白 ⇒ 當作找不到，不會配對到沒有編號的一行', g.findRowById_(sc.S.UNAVAILABLE, U.UNAVAILABLE_ID, ' ').sheetRow === -1);
  check('★★★★★ 沒有重複時不記 WARN', sc.logs.length === 0, sc.logs);
  const dup = g.findRowById_(sc.S.UNAVAILABLE, U.UNAVAILABLE_ID, 'U3');
  check('★★★★★★ 編號重複 ⇒ 用第一筆（第 6 行），並記 WARN', dup.sheetRow === 6 && dup.record[U.PERSON_ID] === 'P9703'
    && sc.logs.length === 1 && /^WARN .*U3.*出現 2 次/.test(sc.logs[0]), { dup: dup, logs: sc.logs });
  sc.logs.length = 0;
  const index = g.indexSheetRowsById_(sc.S.UNAVAILABLE, U.UNAVAILABLE_ID);
  check('★★★★★★ 一次過對照表：同樣用第一筆並記 WARN，沒有編號的行不計', index.U3.sheetRow === 6 && Object.keys(index).join() === 'U1,U3'
    && sc.logs.length === 1 && /^WARN /.test(sc.logs[0]), { index: index, logs: sc.logs });
}

console.log('\n=== BA2 真入口 ===');
// 每項：seed 建表（四筆，第三筆是目標）、run 執行、rowOf 目標的編號欄及編號、want 目標那一行要變成甚麼
const ACTIONS = [
  { name: '〔不能服侍的日期〕修改', key: 'UNAVAILABLE', idCol: 'UNAVAILABLE_ID', id: 'U3', seed: seedUnav,
    run: (g) => g.apiSaveUnavailable({ quarterId: '2099T1', unavailableId: 'U3', personId: 'P9703', dateFrom: T1[2], dateTo: T1[2], appliesTo: 'ALL', reason: '新原因' }),
    want: (r, C) => r[C.REASON] === '新原因' && r[C.STATUS] === 'ACTIVE' },
  { name: '〔不能服侍的日期〕取消', key: 'UNAVAILABLE', idCol: 'UNAVAILABLE_ID', id: 'U3', seed: seedUnav,
    run: (g) => g.apiSaveUnavailable({ quarterId: '2099T1', unavailableId: 'U3', personId: 'P9703', dateFrom: T1[0], dateTo: T1[0], appliesTo: 'ALL', reason: '舊原因', active: false }),
    want: (r, C) => r[C.STATUS] === 'CANCELLED' },
  { name: '〔不能服侍的日期〕修改：編號不存在', key: 'UNAVAILABLE', none: true, seed: seedUnav,
    run: (g) => g.apiSaveUnavailable({ quarterId: '2099T1', unavailableId: 'U9', personId: 'P9703', dateFrom: T1[2], dateTo: T1[2], appliesTo: 'ALL', reason: '新原因' }) },
  { name: '〔暫時不做某崗位〕修改', key: 'PERSON_POST_EXCLUSIONS', idCol: 'EXCLUSION_ID', id: 'X3', seed: seedExcl,
    run: (g) => g.apiSaveExclusionsBatch(one('X3', { reason: '舊原因', postId: 'CHAIR' }, { reason: '新原因', postId: 'READ' })),
    want: (r, C) => r[C.REASON] === '新原因' && r[C.POST_ID] === 'READ' },
  { name: '〔暫時不做某崗位〕解除', key: 'PERSON_POST_EXCLUSIONS', idCol: 'EXCLUSION_ID', id: 'X3', seed: seedExcl,
    run: (g) => g.apiSaveExclusionsBatch(one('X3', { effectiveTo: '' }, { effectiveTo: '2099-02-01' })),
    want: (r, C, g, tz) => g.toDateString_(r[C.EFFECTIVE_TO], tz) === '2099-02-01' && r[C.REASON] === '舊原因' },
  { name: '〔暫時不做某崗位〕解除：編號不存在', key: 'PERSON_POST_EXCLUSIONS', none: true, seed: seedExcl, run: (g) => g.apiSaveExclusionsBatch(one('X9', { effectiveTo: '' }, { effectiveTo: '2099-02-01' })) },
  { name: '身分修改', key: 'ROLES', idCol: 'ROLE_ASSIGNMENT_ID', id: 'R3',
    seed: (sc) => { const R = sc.C.ROLES; return seed(sc, 'ROLES', IDS.map((id, i) => ({ [R.ROLE_ASSIGNMENT_ID]: 'R' + (i + 1), [R.PERSON_ID]: id, [R.ROLE_CODE]: 'DEACON', [R.ACTIVE]: true }))); },
    run: (g) => g.apiSaveRolesBatch(one('R3', { roleCode: 'DEACON' }, { roleCode: 'COMMITTEE' })),
    want: (r, C) => r[C.ROLE_CODE] === 'COMMITTEE' },
  { name: '別名修改', key: 'NAME_ALIAS', idCol: 'ALIAS_ID', id: 'A3',
    seed: (sc) => { const A = sc.C.NAME_ALIAS; return seed(sc, 'NAME_ALIAS', IDS.map((id, i) => ({ [A.ALIAS_ID]: 'A' + (i + 1), [A.ALIAS]: '別名' + i, [A.PERSON_ID]: id, [A.ACTIVE]: true }))); },
    run: (g) => g.apiSaveAlias({ aliasId: 'A3', alias: '新別名', personId: 'P9703' }),
    want: (r, C) => r[C.ALIAS] === '新別名' },
  { name: '人員修改', key: 'NAME_MAPPING', idCol: 'PERSON_ID', id: 'P9703', seed: seedPeople,
    run: (g) => g.apiSavePerson({ personId: 'P9703', nameTC: '假丙二' }), want: (r, C) => r[C.NAME_TC] === '假丙二' },
  { name: '補填電郵', key: 'NAME_MAPPING', idCol: 'PERSON_ID', id: 'P9703', seed: seedPeople,
    run: (g) => { g.clearDashboardCountsCache_ = () => {}; g.apiGetManualEmailView = () => ({}); return g.apiSaveManualEmails('2099T1', [{ personId: 'P9703', email: 'new@example.invalid' }]); },
    want: (r, C) => r[C.MANUAL_EMAIL] === 'new@example.invalid' },
  { name: '出席系統同步', key: 'NAME_MAPPING', idCol: 'PERSON_ID', id: 'P9703', seed: seedPeople,
    run: (g) => { g.readHwcasByMemberNo_ = () => ({ byNo: { [g.memberNoKey_('10003')]: { email: 'sync@example.invalid', lastAttendance: '', meetingPoint: '' } } }); g.syncPeopleFromHwcasByMemberNo_(); return { ok: true }; },
    want: (r, C) => r[C.EMAIL] === 'sync@example.invalid' },
  { name: '事奉人員名單取消勾選', key: 'ELIGIBILITY', idCol: 'ELIGIBILITY_ID', id: 'E3',
    seed: (sc) => { const E = sc.C.ELIGIBILITY; return seed(sc, 'ELIGIBILITY', IDS.map((id, i) => ({ [E.ELIGIBILITY_ID]: 'E' + (i + 1), [E.PERSON_ID]: id, [E.POST_ID]: 'READ', [E.ELIGIBLE]: true, [E.ACTIVE]: true }))); },
    run: (g) => g.apiSaveEligibilityBatch([{ personId: 'P9703', postId: 'READ', eligible: false }]),
    want: (r, C) => String(r[C.ACTIVE]).toUpperCase() === 'FALSE' },
  { name: '排表偏好解除舊行', key: 'PERSON_POST_WEIGHT', idCol: 'WEIGHT_ID', id: 'W3', appends: true,
    seed: (sc) => { const W = sc.C.PERSON_POST_WEIGHT; return seed(sc, 'PERSON_POST_WEIGHT', IDS.map((id, i) => ({ [W.WEIGHT_ID]: 'W' + (i + 1), [W.PERSON_ID]: id, [W.POST_ID]: 'READ', [W.ADJUST]: 1, [W.REASON]: '舊', [W.EFFECTIVE_FROM]: '2098-01-01', [W.ACTIVE]: true }))); },
    run: (g) => g.apiSavePersonPostWeightBatch([{ personId: 'P9703', postId: 'READ', adjust: 2, reason: '新' }], { quarterId: '2099T1', applyToFuture: true }),
    want: (r, C, g, tz) => g.toDateString_(r[C.EFFECTIVE_TO], tz) === '2098-12-31' },
  { name: '確認事奉人員申報', key: 'UNAVAILABLE_SUBMISSIONS', idCol: 'SUBMISSION_ID', id: 'S3', seed: seedSubs,
    run: (g) => g.apiDecideUnavailableSubmissions(['S3'], 'REJECT'), want: (r, C) => r[C.STATUS] === 'REJECTED' },
  { name: '申報撤回（個人連結）', key: 'UNAVAILABLE_SUBMISSIONS', idCol: 'SUBMISSION_ID', id: 'S3', seed: seedSubs,
    run: (g) => g.personalWithdrawUnavailable(tok(3), '2099T1', 'S3'), want: (r, C) => r[C.STATUS] === 'WITHDRAWN' },
  { name: '合堂跳過崗位補填', key: 'SPECIAL_SUNDAYS', idCol: 'SPECIAL_ID', id: 'SP3',
    seed: (sc) => { const X = sc.C.SPECIAL_SUNDAYS; return seed(sc, 'SPECIAL_SUNDAYS', IDS.map((id, i) => ({ [X.SPECIAL_ID]: 'SP' + (i + 1), [X.QUARTER_ID]: '2099T1', [X.SERVICE_DATE]: T1[i], [X.TYPE]: i === 2 ? '合堂' : '浸禮', [X.ACTIVE]: true }))); },
    run: (g) => { const plan = g.planCombinedSkipBackfill_(); g.executeCombinedSkipBackfill_(plan); return { ok: plan.willFill.length === 1 }; },
    want: (r, C) => String(r[C.SKIP_POST_IDS]).indexOf('CHAIR') === 0 }
];
function seedUnav(sc) {
  const U = sc.C.UNAVAILABLE;
  return seed(sc, 'UNAVAILABLE', IDS.map((id, i) => ({ [U.UNAVAILABLE_ID]: 'U' + (i + 1), [U.PERSON_ID]: id, [U.DATE_FROM]: T1[0], [U.DATE_TO]: T1[0], [U.APPLIES_TO]: 'ALL', [U.REASON]: '舊原因', [U.STATUS]: 'ACTIVE' })));
}
function seedExcl(sc) {
  const X = sc.C.PERSON_POST_EXCLUSIONS;
  return seed(sc, 'PERSON_POST_EXCLUSIONS', IDS.map((id, i) => ({ [X.EXCLUSION_ID]: 'X' + (i + 1), [X.PERSON_ID]: id, [X.POST_ID]: 'CHAIR', [X.REASON]: '舊原因', [X.EFFECTIVE_FROM]: '2098-12-01', [X.ACTIVE]: true })));
}
function seedPeople(sc) {
  const N = sc.C.NAME_MAPPING;
  return seed(sc, 'NAME_MAPPING', IDS.map((id, i) => ({ [N.PERSON_ID]: id, [N.NAME_TC]: '假名' + i, [N.EMAIL]: 'old' + i + '@example.invalid', [N.MEMBER_NO]: '1000' + (i + 1), [N.ACTIVE]: true })));
}
function seedSubs(sc) {
  const B = sc.C.UNAVAILABLE_SUBMISSIONS;
  return seed(sc, 'UNAVAILABLE_SUBMISSIONS', IDS.map((id, i) => ({ [B.SUBMISSION_ID]: 'S' + (i + 1), [B.PERSON_ID]: id, [B.SERVICE_DATE]: T1[1], [B.STATUS]: 'PENDING', [B.SUBMITTED_AT]: '2098-12-01 10:00:00' })));
}
ACTIONS.forEach((a) => Object.keys(LAYOUTS).forEach((name) => {
  const sc = scene(); const g = sc.gas; const C = sc.C[a.key];
  const sheet = a.seed(sc);
  LAYOUTS[name](sheet);
  // 有些入口會先補欄（例如 ManualEmail）；標題行以外、目標行以外，原有的格一格都不可以變
  const before = dump(sheet);
  let res; let err = '';
  try { res = a.run(g); } catch (e) { err = e.message; }
  const after = dump(sheet);
  const changed = before.map((r, i) => i).filter((i) => before[i].some((v, c) => v !== after[i][c]));
  if (a.none) {
    check('★★★★★★ ' + a.name + '（' + name + '）⇒ 拒絕，一格都沒有寫', res && res.ok === false && changed.length === 0 && after.length === before.length, { res: res, err: err, changed: changed });
    return;
  }
  const idAt = before[1].indexOf(C[a.idCol]);
  const targetAt = before.findIndex((r) => r[idAt] === a.id);
  const rec = {};
  sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0].forEach((h, c) => { rec[h] = sheet.getRange(targetAt + 1, c + 1).getValue(); });
  check('★★★★★★ ' + a.name + '（' + name + '）⇒ 只改了正確的一行，其他行逐格不變',
    !err && res && res.ok !== false && JSON.stringify(changed) === JSON.stringify([targetAt]) && a.want(rec, C, g, sc.TZ)
    && (a.appends || after.length === before.length), { res: res, err: err, changedRows: changed.map((i) => i + 1), want: targetAt + 1, rec: rec });
}));
{
  const sc = scene(); const g = sc.gas; const X = sc.C.SPECIAL_SUNDAYS;
  const sheet = seed(sc, 'SPECIAL_SUNDAYS', IDS.map((id, i) => ({ [X.SPECIAL_ID]: 'SP' + (i + 1), [X.QUARTER_ID]: '2099T1', [X.SERVICE_DATE]: T1[i], [X.TYPE]: '浸禮', [X.ACTIVE]: true })));
  insertBlank(sheet, 4, 2);
  const rows = g.apiListSpecialSundays('2099T1').rows;
  check('★★★★★★ 特別主日列表交給畫面的列號是真正的列號', rows.length === 4 && rows.every((r) => sheet.getRange(r.sheetRow, 1).getValue() === r.specialId), rows.map((r) => [r.specialId, r.sheetRow]));
}

console.log('\n=== BA3 靜態：不可以由 readSheet_() 的次序推算列號 ===');
/**
 * 找出「某個次序＋3」的寫法，追到那個次序來自哪一批資料。只有直接由工作表讀的（getRange(…).getValues()）才安全。
 * @returns {string[]} 每項「檔案:行號 函式 程式碼」
 */
function scanRowArithmetic(sources, exempt) {
  const out = [];
  Object.keys(sources).forEach((file) => {
    const lines = sources[file].split(/\r?\n/);
    let fnName = ''; let fnStart = 0;
    lines.forEach((line, n) => {
      const f = /^function (\w+)/.exec(line);
      if (f) { fnName = f[1]; fnStart = n; }
      const code = line.replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/\/\/.*$/, '');
      if (/^\s*\*/.test(line) || /^\s*\/\*/.test(line)) return;
      const m = /(?:\b(\w+)|[\])])\s*\+\s*(?:3|[A-Z_]*FIRST_DATA_ROW)\b(?!\s*[*.\d])|\b3\s*\+\s*([A-Za-z_]\w*)/.exec(code);
      if (!m) return;
      if (exempt[file + ':' + fnName]) return;
      let index = (m[1] || m[2] || '').trim();
      const body = lines.slice(fnStart, n + 1);
      // rowIndex = i：由迴圈的次序抄過來
      const copied = body.join('\n').match(new RegExp('\\b' + index + '\\s*=\\s*([A-Za-z_]\\w*)\\s*;'));
      if (copied) index = copied[1];
      let source = '';
      for (let k = body.length - 1; k >= 0 && !source && index; k--) {
        const each = new RegExp('([\\w.()\\[\\], +\\-*]*)\\.(?:forEach|map|filter|some)\\(function \\(\\w*,\\s*' + index + '\\)').exec(body[k]);
        const loop = new RegExp('for \\((?:let|var) ' + index + ' = [^;]*?(?:(\\w+)\\.length - 1)?;\\s*' + index + '\\s*(?:<=?\\s*(\\w+)(?:\\.length)?|>= 0)').exec(body[k]);
        if (each) source = each[1].trim() || '?';
        else if (loop) source = loop[1] || loop[2] || '?';
      }
      const name = source.split(/[.(\s]/).pop() ? source.replace(/^.*?(\w+)$/, '$1') : source;
      const text = body.join('\n');
      const direct = /getValues\(\)$/.test(source)
        || (/^\w+$/.test(name) && new RegExp('\\b' + name + '\\s*=[^;]*?getRange\\([^;]*?getValues\\(\\)').test(text) && !new RegExp('\\b' + name + '\\s*=[^;]*readSheet_\\(').test(text));
      if (!direct) out.push(file + ':' + (n + 1) + ' ' + fnName + ' ｜' + line.trim());
    });
  });
  return out;
}
/** 追不到來源、但逐個讀過是安全的，寫明原因。 */
const EXEMPT = {
  'EmailRecipientsSeed.gs:planEmailRecipientsRoleSeed_': '次序是 dataRowCount（第 3 行到最後一行的行數），逐行直接讀',
  'PostSeed.gs:planPostEmptyDisplaySeed_': '次序是 dataRowCount，逐行直接讀',
  'PostSeed.gs:planPostEarlyArrivalMinutesSeed_': '次序是 dataRowCount，逐行直接讀',
  'QuarterStage.gs:planQuartersStageSeed_': '次序是 dataRowCount，逐行直接讀',
  'RosterWriter.gs:buildGridLayout_': '不是讀表：計算新職事表每一格的位置，整張表由系統自己寫',
  'PdfExport.gs:locatePersonCells_': '次序來自 buildGridIndex_() 回傳的 values，那裏由第 3 行起直接讀工作表',
  'Tune.gs:writeTuneSheet_': '不是讀表：量度表由系統整張重寫，計算說明文字放在哪一行'
};
const sources = {};
const SRC = path.join(__dirname, '..', 'src');
fs.readdirSync(SRC).filter((f) => /\.gs$/.test(f)).forEach((f) => { sources[f] = fs.readFileSync(path.join(SRC, f), 'utf8'); });
{
  const bad = scanRowArithmetic(sources, EXEMPT);
  if (process.argv[2] === '--list') console.log(bad.join('\n'));
  check('★★★★★★ src/ 內沒有由 readSheet_() 的次序推算列號', bad.length === 0, bad.join('\n      '));
  const hitAnyway = scanRowArithmetic(sources, {});
  const stale = Object.keys(EXEMPT).filter((k) => !hitAnyway.some((h) => h.indexOf(k.split(':')[0]) === 0 && h.indexOf(' ' + k.split(':')[1] + ' ') !== -1));
  check('★★★★★ 例外清單沒有過期的項目', stale.length === 0, stale);
  const samples = {
    'a.gs': 'function a_() {\n  readSheet_(S.X).forEach(function (row, i) {\n    out.push(i + 3);\n  });\n}',
    'b.gs': 'function b_() {\n  const rows = readSheet_(S.X);\n  for (let i = 0; i < rows.length; i++) {\n    if (rows[i].id === x) return i + 3;\n  }\n}',
    'c.gs': 'function c_(plan) {\n  plan.items.forEach(function (item) {\n    sheet.getRange(item.rowIndex + 3, 2).setValue(1);\n  });\n}',
    'd.gs': 'function d_() {\n  const rows = readOptionalSheet_(S.X)\n    .map(function (row, index) {\n      return { sheetRow: index + 3 };\n    });\n}',
    'e.gs': 'function e_() {\n  const at = readSheet_(S.X).map(idOf).indexOf(id);\n  sheet.getRange(3 + at, 1).setValue(1);\n}'
  };
  const hits = scanRowArithmetic(samples, {}).map((h) => h[0]).join('');
  check('★★★★★★ 五種由次序推算列號的寫法都捉得到', hits === 'abcde', hits);
  const good = { 'g.gs': 'function g_() {\n  const values = sheet.getRange(3, 1, 5, 2).getValues();\n  values.forEach(function (row, i) {\n    sheet.getRange(i + 3, 1).setValue(1);\n  });\n}' };
  check('★★★★★ 直接由工作表讀的寫法不會誤報', scanRowArithmetic(good, {}).length === 0);
}

finished = true;
console.log('\n' + (fail === 0 ? 'ALL PASS' : fail + ' FAILED'));
process.exitCode = fail === 0 ? 0 : 1;
