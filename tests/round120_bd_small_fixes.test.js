// 第一百二十輪 BD 組：第一百一十九輪回歸時發現的五個小問題。
// 執行方式：node tests/round120_bd_small_fixes.test.js（資料全部虛構）
//
//   BD1 職事表工作表「⚠ 未能安排」一格的備註＝狀態卡的白話原因；全部備註沒有規則代號
//   BD2 做法字眼和畫面上兩個勾選框的真正條件一致
//   BD3 〔整表輸入〕只有取消時的黃框
//   BD4 關閉〔不能服侍的日期〕：已經更新過就不再載入；仍然過時就在背景更新；更新失敗仍然標示過時
//   BD5 〔＋ 新增一筆〕〔整表輸入〕之間有間距

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { buildRound75Scene } = require('./helpers/round75_harness.js');
const { loadUiScripts } = require('./helpers/ui_loader.js');

let fail = 0;
function check(label, ok, extra) {
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 900));
}
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有執行完'); process.exitCode = 1; } });
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
// 規則代號、設定欄名、崗位編號這類內部字眼
const CODE_RE = /[A-Z]{3,}|[A-Za-z]+=[A-Za-z]+|LockPost|SkipPost/;

console.log('\n=== BD1 工作表備註 ===');
{
  const s = buildRound75Scene();
  const g = s.gas;
  const C = s.C;
  const [, D1, D2] = s.DATES;
  const R = C.RULE_SETTINGS;
  s.appendRows(s.ss, s.S.RULE_SETTINGS, [R.RULE_ID, R.LEVEL, R.ENABLED, R.SCOPE_POST_IDS, R.ON_VIOLATION, R.PRIORITY], [
    { [R.RULE_ID]: 'HARD_UNAVAILABLE', [R.LEVEL]: 'HARD', [R.ENABLED]: true, [R.ON_VIOLATION]: 'BLOCK', [R.PRIORITY]: 1 }]);
  const U = C.UNAVAILABLE;
  const away = (rows) => s.appendRows(s.ss, s.S.UNAVAILABLE, Object.keys(U).map((k) => U[k]), rows.map((x, i) => ({
    [U.UNAVAILABLE_ID]: 'U' + x[1] + i, [U.PERSON_ID]: x[0], [U.DATE_FROM]: x[1], [U.DATE_TO]: x[1],
    [U.APPLIES_TO]: 'ALL', [U.STATUS]: 'ACTIVE' })));
  away([['P9701', D1], ['P9702', D1], ['P9703', D1], ['P9702', D2], ['P9703', D2]]);

  const notesOf = (v) => {
    const sh = s.gridSheet(v);
    const keys = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
    const out = {};
    for (let r = 3; r <= sh.getLastRow(); r++) {
      const d = g.toDateString_(sh.getRange(r, 1).getValue(), s.TZ);
      keys.forEach((k, i) => { const n = sh.getRange(r, i + 1).getNote(); if (d && n) out[d + '|' + k] = n; });
    }
    return out;
  };
  const gapReason = (d) => (g.apiGetRosterFollowUp(s.Q).gaps.filter((x) => x.serviceDate === d && x.postId === 'WORSHIP')[0] || {}).reason;

  const gen = g.apiGenerateDraftExecute(s.Q);
  check('（前提）生成成功', gen.ok !== false, gen);
  const n0 = notesOf(0);
  check('（前提）那一格顯示「⚠ 未能安排」', s.getCell(0, D1, 'WORSHIP#1') === '⚠ 未能安排', s.getCell(0, D1, 'WORSHIP#1'));
  check('備註寫明名單上各人的情況', n0[D1 + '|WORSHIP#1'] === '名單上 3 人：3 人不能服侍。', n0);
  check('備註和狀態卡的原因逐字相同', !!gapReason(D1) && n0[D1 + '|WORSHIP#1'] === gapReason(D1), [n0[D1 + '|WORSHIP#1'], gapReason(D1)]);
  check('全部備註都沒有規則代號', Object.keys(n0).length > 0 && Object.keys(n0).every((k) => !CODE_RE.test(n0[k])), n0);

  // 套用申報：D2 只剩假甲可以領詩，假甲申報不能服侍 ⇒ 找不到替補
  check('（前提）D2 由假甲領詩', s.cellRow(0, D2, 'WORSHIP')[s.A.PERSON_ID] === 'P9701');
  const Q = C.REQUESTS;
  s.appendRows(s.ss, s.S.REQUESTS, [Q.REQUEST_ID, Q.QUARTER_ID, Q.SERVICE_DATE, Q.POST_NAME, Q.PERSON_NAME, Q.REQUEST_TYPE, Q.STATUS], [
    { [Q.QUARTER_ID]: s.Q, [Q.SERVICE_DATE]: D2, [Q.POST_NAME]: '領詩', [Q.PERSON_NAME]: '假甲', [Q.REQUEST_TYPE]: g.REQUEST_TYPE.CANNOT_SERVE, [Q.STATUS]: '' }]);
  const plan = g.planApplyRequests_(s.Q);
  const res = g.applyRequests_(plan, []);
  check('（前提）套用成功並有新一版', res.versionNo === 1, res);
  const n1 = notesOf(1)[D2 + '|WORSHIP#1'] || '';
  check('找不到替補的格：保留原有說明，再加名單上各人的情況', /假甲 於 .* 不能服侍/.test(n1) && n1.indexOf('名單上 3 人：3 人不能服侍。') !== -1, n1);
  check('和狀態卡的原因相同', !!gapReason(D2) && n1.indexOf(gapReason(D2)) !== -1, [n1, gapReason(D2)]);
  check('沒有規則代號', !CODE_RE.test(n1), n1);

  // 計算失敗
  const orig = g.explainGapCell_;
  const cells = [{ serviceDate: D1, postId: 'WORSHIP', slotIndex: 1, reason: '甲' }];
  g.explainGapCell_ = () => { throw new Error('讀不到'); };
  // FIXTURE-OK: 和 buildRoster_() 找不到人時寫的一樣
  const rows = [{ serviceDate: D1, postId: 'WORSHIP', slotIndex: 1, personId: '', personName: '', assignSource: 'SKIPPED', ruleFlags: ['HARD_ELIGIBILITY'] }];
  g.addGapReasons_({ serviceDates: [], posts: [] }, rows, cells);
  g.explainGapCell_ = orig;
  check('計算不到原因 ⇒ 用通用說明，不拋錯，不寫代號', cells[0].reason === '甲。' + g.GAP_REASON_FALLBACK_TEXT && !CODE_RE.test(cells[0].reason), cells);
  const locked = [Object.assign({}, rows[0], { assignSource: g.ASSIGN_SOURCE.LOCKED, ruleFlags: [] })];
  const w = g.explainGapWarnings_({ serviceDates: [], posts: [] }, { assignments: locked, warnings: [Object.assign({ ruleId: '', reason: 'x' }, { serviceDate: D1, postId: 'WORSHIP', slotIndex: 1 })] });
  check('鎖定而沒有人的格用狀態卡同一句', w[0].reason === g.LOCKED_GAP_REASON_TEXT, w);
  const kept = g.explainGapWarnings_({ serviceDates: [], posts: [] }, { assignments: [Object.assign({}, rows[0], { personId: 'P9701' })],
    warnings: [{ serviceDate: D1, postId: 'WORSHIP', slotIndex: 1, ruleId: 'SEMI_NO_CONSECUTIVE', reason: '上一週同崗位已是此人' }] });
  check('有人的格，原有的規則提示不變', kept[0].reason === '上一週同崗位已是此人');

  // 其他違規原因：同日互斥的崗位用中文名稱
  const st = g.followUpStateBuilder_(Object.assign(g.buildGeneratorContext_(s.Q), {}), []);
  const state = st({ serviceDate: D1, postId: 'READ', slotIndex: 1 });
  state.context.rules.HARD_MUTEX_GROUP = { [R.RULE_ID]: 'HARD_MUTEX_GROUP', [R.LEVEL]: 'HARD', [R.ENABLED]: true };
  state.context.posts.forEach((p) => { p.mutexGroup = 'GROUP_A'; });
  state.post = g.findPost_(state.context.posts, 'READ');
  state.weekByPerson = { P9704: ['CHAIR'] };
  state.previousWeek = { READ: ['P9704'] };
  const reasons = g.evaluateViolations_('P9704', state).map((v) => v.reason);
  check('同日已有互斥崗位：寫崗位中文名稱', reasons.indexOf('同日已安排主席，不可以再做這個崗位') !== -1, reasons);
  check('連續兩週：不寫設定欄名', reasons.indexOf('上一週同崗位已是此人') !== -1, reasons);
  check('這些原因都沒有代號', reasons.length >= 2 && reasons.every((r) => !CODE_RE.test(r)), reasons);
  check('建議表備註沒有原因時，不會退回規則代號', !/notes\[[^\]]*\][^;]*brokenRuleId/.test(read('SuggestionSheet.gs'))
    && !CODE_RE.test(g.RULE_REASON_UNKNOWN_TEXT));
  check('人手填寫的崗位由系統安排時，原因不寫設定欄名', read('FineTune.gs').indexOf("'AutoGenerate=FALSE") === -1);
}

console.log('\n=== BD2 做法字眼與真正條件 ===');
{
  const s = buildRound75Scene();
  const g = s.gas;
  g.apiGenerateDraftExecute(s.Q);
  const d = s.DATES[1];
  s.setCell(0, d, 'WORSHIP#1', '假丁');       // 人員名單有這個人，但不在領詩名單
  s.setCell(0, d, 'CHAIR#1', '臨時某人');     // 人員名單完全沒有
  const plan = g.apiSaveAndConfirmPlan(s.Q);
  const rules = plan.decisionItems.rules.filter((r) => r.serviceDate === d && r.postId === 'WORSHIP');
  const names = plan.decisionItems.names.filter((n) => n.serviceDate === d);
  check('不在這個崗位名單 ⇒ 列為「違反規則的格」，一定要遵守（要勾「保留我的安排」）', rules.length === 1 && rules[0].mustFollow === true, plan.decisionItems);
  check('不在這個崗位名單的人，不會當作找不到的名字', !names.some((n) => n.postId === 'WORSHIP'), names);
  check('人員名單完全沒有 ⇒ 列為「名單上找不到的名字」（可以選「這一季臨時幫手」）', names.length === 1 && names[0].postId === 'CHAIR', names);

  const ui = loadUiScripts(['Script.html', 'ScriptZone1.html', 'ScriptRosterFollowUp.html']);
  const text = vm.runInContext('FOLLOW_UP_WAYS.FILL_IN', ui);
  check('做法字眼', text === '直接在職事表那一格填名字，按〔檢查我的改動〕，再按〔儲存〕。不在這個崗位名單的人，要勾「保留我的安排」；'
    + '人員名單完全沒有的人，可以選「這一季臨時幫手」。', text);
  const script = read('ui/Script.html');
  check('兩個勾選框的字眼和做法一致', script.indexOf("checkLine(v, '保留我的安排，系統不要調整')") !== -1 && script.indexOf("checkLine(u, '這一季臨時幫手，不加入名單')") !== -1);
}

const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 25; i++) await tick(); }

function makeUi() {
  const ui = loadUiScripts(['Script.html', 'ScriptZone1.html', 'ScriptZone2.html', 'ScriptZone3.html', 'ScriptBatchInput.html', 'ScriptUnavailableGrid.html']);
  ui.setTimeout = () => 0; ui.setInterval = () => 0; ui.clearInterval = () => {}; ui.clearTimeout = () => {};
  const env = { ui: ui, calls: [], dash: 0, load: null, inserted: null };
  // 假 DOM 對不存在的元素會自動造一個；這一行要和真瀏覽器一樣，未插入之前找不到
  const byId = ui.document.getElementById;
  ui.document.getElementById = (id) => (id === 'dashboardUpdating' ? env.inserted : byId(id));
  byId('statusText').insertAdjacentElement = (where, node) => { if (where === 'beforebegin') env.inserted = node; };
  env.q = (e) => vm.runInContext(e, ui);
  env.q("currentQuarterId = '2099T1'");
  env.q('unavailableData = ' + JSON.stringify({ quarterStart: '2099-01-01', quarterEnd: '2099-03-31', today: '2099-01-02', posts: [], past: [], cancelled: [],
    people: [{ personId: 'P9701', nameTC: '假甲', nameEN: '' }], current: [], grid: { dates: ['2099-01-04', '2099-01-11'], cells: { P9701: { '2099-01-04': 'ALL' } }, partial: {}, aliases: {}, versionNo: 3, error: '' } }));
  ui.unavailableConfirmInlineNodes_ = () => [];
  ui.callServerRaw_ = (fn) => { env.calls.push(fn); return Promise.resolve({ ok: true }); };
  ui.loadDashboard = () => { env.dash++; return env.load ? env.load() : (env.q('dashboardStale_ = false; dashboardLoadFailed_ = false'), Promise.resolve()); };
  env.nodes = () => ui.document.getElementById('modalActions').flatten().concat(ui.document.getElementById('modalBody').flatten());
  env.press = (label) => {
    const b = env.nodes().filter((n) => n.tagName === 'BUTTON' && n.textContent === label)[0];
    if (!b) throw new Error('沒有按鈕：' + label);
    b.fire('click');
  };
  env.busy = () => ui.document.body.classList.contains('is-busy');
  env.closed = () => env.q('modalOpen') === false;
  env.note = () => { const n = env.inserted; return n && !n.hidden && n.textContent ? n.textContent : ''; };
  return env;
}

(async function () {
  console.log('\n=== BD3 只有取消時的黃框 ===');
  {
    const e = makeUi();
    const yellow = () => e.nodes().filter((n) => /vio-warn/.test(n.className || '')).map((n) => n.textContent).join('|');
    e.q('ug_ = buildUnavailableGridState_(unavailableData, null)');
    e.q("ugSet_('P9701', '2099-01-04', false); ugConfirmSave_()");
    check('只有取消', yellow() === '這一季已經有職事表（第 3 版），不會自己改。取消之後，要按〔請系統幫我調整〕或者自己在職事表填名字，才會安排這些人。', yellow());
    e.q("ugSet_('P9701', '2099-01-11', true); ugConfirmSave_()");
    check('有新增（包括同時有取消）⇒ 照舊寫系統才會避開這些日期', yellow() === '這一季已經有職事表（第 3 版），不會自己改。儲存之後要按〔請系統幫我調整〕，系統才會避開這些日期。', yellow());
  }

  console.log('\n=== BD4 關閉時不鎖畫面 ===');
  for (const show of ["renderUnavailable('')", 'unavailableShowAll_ = true; renderUnavailable(\'\')', 'ug_ = buildUnavailableGridState_(unavailableData, null); renderUnavailableGrid()']) {
    const name = /Grid/.test(show) ? '整表輸入' : (/ShowAll/.test(show) ? '列表（全部季度）' : '列表');
    const e = makeUi();
    e.q(show);
    e.press('關閉');
    check(name + '：已經是最新 ⇒ 立即關閉，不再載入，不鎖畫面', e.closed() && e.dash === 0 && !e.busy(), [e.closed(), e.dash, e.busy()]);

    // 儲存之後背景更新仍在進行 ⇒ 關閉不會再開一次
    let release;
    e.load = () => new Promise((r) => { release = () => { e.q('dashboardStale_ = false'); r(); }; });
    e.q(show);
    e.ui.runAction('儲存中', async () => { await e.ui.callServerMutating('apiSaveUnavailable', {}); e.ui.refreshInBackgroundAfterAction(); });
    await settle();
    check(name + '：背景更新期間，狀態卡寫明是更新之前的資料', e.dash === 1 && /更新之前的資料/.test(e.note()), e.note());
    e.press('關閉');
    await settle();
    check(name + '：更新中關閉 ⇒ 不鎖畫面，不重複載入', e.closed() && e.dash === 1 && !e.busy(), [e.closed(), e.dash, e.busy()]);
    release(); await settle();
    check(name + '：更新完成 ⇒ 標示消失', e.note() === '' && e.q('dashboardStale_') === false, e.note());

    // 仍然過時 ⇒ 關閉時在背景更新
    e.q(show);
    e.q('dashboardStale_ = true');
    e.press('關閉');
    await tick();
    check(name + '：仍然過時 ⇒ 關閉後在背景更新，不鎖畫面', e.closed() && e.dash === 2 && !e.busy() && /更新之前的資料/.test(e.note()), [e.dash, e.busy(), e.note()]);
    release(); await settle();

    // 上一次載入失敗 ⇒ 關閉時再試
    e.q(show);
    e.q('dashboardLoadFailed_ = true');
    e.press('關閉');
    await tick();
    check(name + '：上一次更新失敗 ⇒ 關閉時在背景再試', e.dash === 3 && !e.busy());
    release(); await settle();
  }
  {
    // 用真正的 loadDashboard()：背景更新失敗，狀態卡仍然標示過時
    const ui = loadUiScripts(['Script.html', 'ScriptZone1.html', 'ScriptZone2.html', 'ScriptZone3.html', 'ScriptBatchInput.html', 'ScriptUnavailableGrid.html']);
    ui.setTimeout = () => 0; ui.setInterval = () => 0; ui.clearInterval = () => {}; ui.clearTimeout = () => {};
    const q = (e) => vm.runInContext(e, ui);
    q("currentQuarterId = '2099T1'; dashboardState_ = { quarterId: '2099T1' }; dashboardStale_ = true");
    ui.fetchDashboardState_ = () => Promise.reject(new Error('載入太久'));
    ui.prefetchMainFlowState_ = () => {};
    q('modalOpen = true; closeModalKeepScreen_()');
    await settle();
    const box = ui.document.getElementById('loadFailureNotice');
    check('背景更新失敗 ⇒ 頁頂寫明數字可能不是最新', box.hidden === false && /畫面上的數字可能不是最新的/.test(box.textContent), box.textContent);
    check('背景更新失敗 ⇒ 仍然當作過時，不會當作已更新', q('dashboardStale_') === true && q('dashboardLoadFailed_') === true);
    check('背景更新失敗 ⇒ 沒有鎖住畫面', !ui.document.body.classList.contains('is-busy'));
  }

  console.log('\n=== BD5 按鈕間距 ===');
  {
    const e = makeUi();
    e.q("renderUnavailable('')");
    const box = e.nodes().filter((n) => (n.childNodes || n.children || []).some((c) => c.tagName === 'BUTTON' && c.textContent === '整表輸入'))[0];
    const classes = String((box || {}).className || '').split(/\s+/);
    check('兩個按鈕在同一行，行的樣式有間距', !!box && classes.indexOf('row') !== -1 && /\.row \{[^}]*display: flex;[^}]*gap: \d+px/.test(read('ui/Style.html')), classes);
    check('兩個按鈕名稱不變', ['＋ 新增一筆', '整表輸入'].every((t) => e.nodes().some((n) => n.tagName === 'BUTTON' && n.textContent === t)));
  }

  finished = true;
  console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILURE(S)'}`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => { console.log('FAIL  ' + err.stack); process.exit(1); });
