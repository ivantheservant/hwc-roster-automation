// 第一百一十九輪批次 AC 組：〔不能服侍的日期〕▸〔整表輸入〕，及儲存之後不用再等。
// 執行方式：node tests/round119_ac_grid.test.js
//
//   AC1 純函式：連續主日合併、由一段日期拿走主日、每格狀態
//   AC2 儲存：一次寫入、只寫有改變的部分、取消不刪行、跨季日子保留、逐人一行 AuditLog、部分崗位及名單以外的人拒絕、有空白行也不會寫錯行
//   AC3 權限：只可查看的人在伺服器端被拒絕
//   AC4 畫面：篩選及找不到、加人、拖選、鍵盤、整季／清除、未儲存標示及離開提示、摘要、一次送出
//   AC5 逐筆輸入：回覆已帶回列表及人手檢查，不再另外呼叫；狀態卡在背景更新
//   AC6 已經儲存而之後讀取超時 ⇒ 寫明「已經儲存」，不寫「做不到」
// 假 ID（P97xx）、假名、假季度。

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { buildUnavailableScene, T1 } = require('./helpers/unavailable_scene.js');
const { loadUiScripts, StubNode } = require('./helpers/ui_loader.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 900));
}
const same = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want });
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有跑完'); process.exitCode = 1; } });
const [A, B, C, D] = T1;

console.log('\n=== AC1 純函式 ===');
const sc = buildUnavailableScene();
const g = sc.gas;
{
  same('★★★★★★ 連續的主日合併成一段；隔了一個主日就分開', g.mergeConsecutiveServiceDates_(T1, [D, A, B]), [{ from: A, to: B }, { from: D, to: D }]);
  same('★★★★★★ 拿走中間一個主日 ⇒ 前後各一段，切口收到最近的主日',
    g.subtractServiceDates_(A, D, [B], T1), [{ from: A, to: A }, { from: C, to: D }]);
  same('★★★★★★ 跨入上一季的部分保留（拿走本季第一個主日）',
    g.subtractServiceDates_('2098-12-14', A, [A], T1), [{ from: '2098-12-14', to: '2099-01-03' }]);
  same('★★★★★ 只剩零碎平日（沒有主日）⇒ 不保留', g.subtractServiceDates_('2099-01-05', '2099-01-14', [B], T1), []);
  same('★★★★★ 沒有切口 ⇒ 原封不動', g.subtractServiceDates_('2099-01-05', '2099-01-14', [D], T1), [{ from: '2099-01-05', to: '2099-01-14' }]);
  const cells = g.buildUnavailableGridCells_(T1, [
    { personId: 'P1', dateFrom: A, dateTo: B, appliesTo: 'POSTS' }, { personId: 'P1', dateFrom: B, dateTo: B, appliesTo: 'ALL' },
    { personId: 'P1', dateFrom: B, dateTo: B, appliesTo: 'POSTS' }, { personId: 'P2', dateFrom: C, dateTo: '', appliesTo: '' }]);
  same('★★★★★★ 每格狀態：全部崗位優先於部分崗位；空白的適用範圍當作全部', cells, { P1: { [A]: 'POSTS', [B]: 'ALL' }, P2: { [C]: 'ALL' } });
}

console.log('\n=== AC2 儲存 ===');
const U = sc.C.UNAVAILABLE;
const Q1 = '2099T1';
const live = () => sc.unav().filter((r) => r[U.STATUS] === 'ACTIVE').map((r) => [r[U.PERSON_ID], g.toDateString_(r[U.DATE_FROM], sc.TZ), g.toDateString_(r[U.DATE_TO], sc.TZ)].join(' '));
{
  const before = sc.unav().length;
  const r1 = g.apiSaveUnavailableGrid({ quarterId: Q1, changes: [
    { personId: 'P9701', add: [A, B, D], remove: [] }, { personId: 'P9702', add: [C], remove: [] }] });
  check('★★★★★★ 儲存成功：2 人、4 日、3 行', r1.ok && r1.people === 2 && r1.addedDates === 4 && r1.addedRows === 3, r1);
  same('★★★★★★ 寫入的段落', live().slice(before), ['P9701 ' + A + ' ' + B, 'P9701 ' + D + ' ' + D, 'P9702 ' + C + ' ' + C]);
  const ids = sc.unav().map((r) => r[U.UNAVAILABLE_ID]);
  check('★★★★★ 編號不重複', new Set(ids).size === ids.length, ids);
  same('★★★★★★ AuditLog 逐人一行', sc.audits('UNAVAILABLE_GRID').map((x) => x[sc.C.AUDIT_LOG.TARGET_KEY]), ['P9701', 'P9702']);
  check('★★★★★★ 回覆帶回更新後的列表及人手檢查', r1.list && r1.list.grid.cells.P9702[C] === 'ALL' && typeof r1.staffingNote === 'string' && r1.refreshError === '', r1.refreshError);

  const n = sc.unav().length;
  const again = g.apiSaveUnavailableGrid({ quarterId: Q1, changes: [{ personId: 'P9701', add: [A, B], remove: [C] }] });
  check('★★★★★★ 已經是那個狀態 ⇒ 不寫（行數、AuditLog 不變）', again.ok && again.people === 0 && sc.unav().length === n && sc.audits('UNAVAILABLE_GRID').length === 2, again);

  // 令表中間有一行空白：之後的寫入仍要寫在正確的行
  const sheet = sc.ss.getSheetByName(sc.S.UNAVAILABLE);
  const blank = sheet.getLastRow() + 1;
  g.appendRowFields_(sheet, sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0], { [U.UNAVAILABLE_ID]: 'X', [U.PERSON_ID]: 'P9703' });
  g.appendRowFields_(sheet, sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0], {
    [U.UNAVAILABLE_ID]: 'CROSS', [U.PERSON_ID]: 'P9703', [U.DATE_FROM]: '2098-12-14', [U.DATE_TO]: C, [U.APPLIES_TO]: 'ALL', [U.REASON]: '外遊', [U.STATUS]: 'ACTIVE' });
  sheet.getRange(blank, 1, 1, sheet.getLastColumn()).setValues([sheet.getRange(blank, 1, 1, sheet.getLastColumn()).getValues()[0].map(() => '')]);
  const total = sheet.getLastRow();
  const r2 = g.apiSaveUnavailableGrid({ quarterId: Q1, changes: [{ personId: 'P9703', add: [], remove: [B] }] });
  check('★★★★★★ 取消一日：原本一行標為 CANCELLED，沒有刪行', r2.ok && r2.cancelledRows === 1 && r2.removedDates === 1
    && sheet.getLastRow() === total + 2 && sc.unav().filter((r) => r[U.UNAVAILABLE_ID] === 'CROSS')[0][U.STATUS] === 'CANCELLED', r2);
  same('★★★★★★ 其餘日子保留，包括上一季的部分', live().filter((t) => t.indexOf('P9703') === 0), ['P9703 2098-12-14 ' + A, 'P9703 ' + C + ' ' + C]);
  check('★★★★★ 原因一併保留', sc.unav().filter((r) => r[U.PERSON_ID] === 'P9703' && r[U.STATUS] === 'ACTIVE').every((r) => r[U.REASON] === '外遊'));
  check('★★★★★★ 表中間有空白行：其他人的紀錄沒有被誤改', live().some((t) => t === 'P9702 ' + C + ' ' + C) && live().some((t) => t === 'P9701 ' + D + ' ' + D), live());

  g.appendRowFields_(sheet, sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0], {
    [U.UNAVAILABLE_ID]: 'PART', [U.PERSON_ID]: 'P9704', [U.DATE_FROM]: A, [U.DATE_TO]: A, [U.APPLIES_TO]: 'POSTS', [U.POST_IDS]: 'WORSHIP', [U.STATUS]: 'ACTIVE' });
  // 第一百二十一輪批次 CA 組刻意改動：之前「部分崗位」的格鎖定（整次不寫），現在可以直接改為全部崗位（詳細測試在 round121_ca_grid_posts）
  const r3 = g.apiSaveUnavailableGrid({ quarterId: Q1, changes: [{ personId: 'P9704', add: [A, B], remove: [] }] });
  check('★★★★★★ 部分崗位的格改為全部崗位 ⇒ 原本的紀錄標為取消，另寫全部崗位一行', r3.ok && r3.addedDates === 1 && r3.changedDates === 1
    && sc.unav().filter((r) => r[U.UNAVAILABLE_ID] === 'PART')[0][U.STATUS] === 'CANCELLED' && live().indexOf('P9704 ' + A + ' ' + B) !== -1, r3);
  g.appendRowFields_(sheet, sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0], {
    [U.UNAVAILABLE_ID]: 'PART2', [U.PERSON_ID]: 'P9706', [U.DATE_FROM]: A, [U.DATE_TO]: A, [U.APPLIES_TO]: 'POSTS', [U.POST_IDS]: 'WORSHIP', [U.STATUS]: 'ACTIVE' });
  const m = sc.unav().length;
  const r4 = g.apiSaveUnavailableGrid({ quarterId: Q1, changes: [{ personId: 'P9799', add: [A], remove: [] }] });
  check('★★★★★★ 名單以外的人 ⇒ 拒絕，不寫', r4.ok === false && /人員名單/.test(r4.message) && sc.unav().length === m, r4);
  const list = g.apiListUnavailable(Q1, '不存在的名字');
  check('★★★★★ 整表資料不受搜尋字影響；部分崗位寫出崗位名稱', list.current.length === 0 && list.grid.cells.P9701[A] === 'ALL'
    && list.grid.cells.P9706[A] === 'POSTS' && list.grid.posts.P9706[A].join() === 'WORSHIP' && /\S/.test(list.grid.postNames.WORSHIP) && list.grid.postNames.WORSHIP !== 'WORSHIP', list.grid);

  const orig = g.buildUnavailableList_;
  g.buildUnavailableList_ = () => { throw new Error('讀不到'); };
  const r5 = g.apiSaveUnavailableGrid({ quarterId: Q1, changes: [{ personId: 'P9705', add: [A], remove: [] }] });
  const r6 = g.apiSaveUnavailable({ quarterId: Q1, personId: 'P9705', dateFrom: C, dateTo: C, appliesTo: 'ALL' });
  g.buildUnavailableList_ = orig;
  check('★★★★★★ 寫好之後讀不到列表 ⇒ 仍然是儲存成功，另外寫明未能更新', r5.ok === true && r5.list === null && r5.refreshError === '讀不到' && live().indexOf('P9705 ' + A + ' ' + A) !== -1, r5);
  check('★★★★★★ 逐筆儲存同樣', r6.ok === true && r6.list === null && r6.refreshError === '讀不到', r6);
  const r7 = g.apiSaveUnavailable({ quarterId: Q1, personId: 'P9705', dateFrom: D, dateTo: D, appliesTo: 'ALL' });
  check('★★★★★★ 逐筆儲存的回覆帶回列表及人手檢查', r7.ok && r7.list.current.some((r) => r.unavailableId === r7.unavailableId) && typeof r7.staffingNote === 'string', r7.refreshError);
}

console.log('\n=== AC3 權限 ===');
{
  const origAssert = g.assertWebAppRequestAllowed_;
  const seen = [];
  g.assertWebAppRequestAllowed_ = (name) => { seen.push(name); if (name === undefined) throw new Error('你只有查看權限，不可以改動。'); };
  const n = sc.unav().length;
  let err = null;
  try { g.apiSaveUnavailableGrid({ quarterId: Q1, changes: [{ personId: 'P9705', add: [B], remove: [] }] }); } catch (e) { err = e; }
  g.assertWebAppRequestAllowed_ = origAssert;
  check('★★★★★★ 只可查看的人儲存 ⇒ 伺服器端拒絕，一格都不寫', err && /查看權限/.test(err.message) && sc.unav().length === n && seen.length === 1);
}

// ── 介面 ──────────────────────────────────────────────────────────
const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }
const FILES = ['Script.html', 'ScriptZone1.html', 'ScriptZone2.html', 'ScriptZone3.html', 'ScriptBatchInput.html', 'ScriptUnavailableGrid.html'];

function makeUi() {
  const ui = loadUiScripts(FILES);
  const env = { ui: ui, calls: [], timers: [], dash: [] };
  ui.setTimeout = (cb, ms) => { env.timers.push({ cb: cb, ms: ms }); return env.timers.length; };
  ui.setInterval = () => 0; ui.clearInterval = () => {};
  env.q = (expr) => vm.runInContext(expr, ui);
  env.list = {
    quarterStart: '2099-01-01', quarterEnd: '2099-03-31', today: '2099-01-02', posts: [], past: [], cancelled: [], submissions: { items: [], error: '' },
    people: [{ personId: 'P9701', nameTC: '假甲', nameEN: 'Alpha' }, { personId: 'P9702', nameTC: '假乙', nameEN: 'Beta' },
      { personId: 'P9703', nameTC: '假丙', nameEN: 'Gamma' }, { personId: 'P9704', nameTC: '假甲乙', nameEN: 'Delta' }],
    current: [{ personId: 'P9702', personName: '假乙', unavailableId: 'U1', dateFrom: A, dateTo: A, appliesTo: 'ALL', postIds: [], inQuarter: true }],
    grid: { dates: T1.slice(), cells: { P9702: { [A]: 'ALL', [C]: 'POSTS' } }, posts: { P9702: { [C]: ['WORSHIP'] } }, postNames: { WORSHIP: '領詩' }, aliases: { P9703: ['小三'] }, versionNo: -1, error: '' }
  };
  env.serve = (fn) => Promise.resolve(fn === 'apiListUnavailable' ? JSON.parse(JSON.stringify(env.list)) : {});
  ui.callServerRaw_ = (fn, ...args) => { env.calls.push([fn].concat(args)); return env.serve(fn, ...args); };
  ui.loadDashboard = () => { env.dash.push(1); return env.dashLoad ? env.dashLoad() : (env.q('dashboardStale_ = false'), Promise.resolve()); };
  env.q("currentQuarterId = '2099T1'");
  env.body = () => ui.document.getElementById('modalBody').textContent;
  env.title = () => ui.document.getElementById('modalTitle').textContent;
  env.press = (label) => {
    const all = ui.document.getElementById('modalActions').flatten().concat(ui.document.getElementById('modalBody').flatten());
    const b = all.filter((n) => n.tagName === 'BUTTON' && n.textContent === label)[0];
    if (!b) throw new Error('沒有按鈕：' + label + '｜' + env.title());
    b.fire('click');
  };
  env.cell = (pid, d) => env.q('ugNodes_.cells')[pid][d];
  env.input = () => env.q('ugNodes_.input');
  env.count = () => env.q('ugNodes_.count').textContent;
  env.names = () => env.calls.map((c) => c[0]);
  return env;
}

(async function () {
  console.log('\n=== AC4 畫面 ===');
  const e = makeUi();
  e.ui.openUnavailableGrid();
  await settle();
  check('★★★★★ 打開：有現有紀錄的人一行，全部崗位的格預先打勾，指定崗位的格寫崗位名稱', e.title() === '不能服侍的日期：整表輸入'
    && e.cell('P9702', A).textContent === '✓' && e.cell('P9702', C).textContent === '領詩' && !e.q('ugNodes_.cells').P9701, e.body());

  const type = (text, enter) => { e.input().value = text; e.input().fire('input'); if (enter) e.input().fire('keydown', { key: 'Enter' }); };
  type('不存在');
  check('★★★★★★ 找不到 ⇒ 打字時即時寫明', e.body().indexOf('人員名單內找不到「不存在」，沒有加入') !== -1, e.body());
  type('不存在', true);
  check('★★★★★★ 找不到再按 Enter ⇒ 沒有加行，提示仍在', e.q('ug_.order.length') === 1 && e.body().indexOf('找不到「不存在」') !== -1);
  same('★★★★★ 篩選：完全相同先於包含', e.q("matchPeople_(ug_.people, '假甲').map((p) => p.personId)"), ['P9701', 'P9704']);
  same('★★★★★ 篩選：英文名、別名都可以', [e.q("matchPeople_(ug_.people, 'gam')[0].personId"), e.q("matchPeople_(ug_.people, '小三')[0].personId")], ['P9703', 'P9703']);
  e.input().fire('keydown', { key: 'Enter', isComposing: true });
  type('假甲', true);
  check('★★★★★★ Enter 加一行（最上面），焦點跳到第一個主日，輸入框清空', e.q('ug_.order[0]') === 'P9701' && StubNode.focused === e.cell('P9701', A) && e.input().value === '');
  type('假甲', true);
  check('★★★★★ 已經有那一行 ⇒ 不重複加', e.q('ug_.order.length') === 2);

  // 拖選
  e.cell('P9701', A).fire('mousedown', { button: 0 });
  e.cell('P9701', D).fire('mouseover', { buttons: 1 });
  check('★★★★★★ 按住拖過 ⇒ 由起點到終點全部勾選（中間跳過的格也算）', T1.every((d) => e.cell('P9701', d).textContent === '✓') && e.count() === '有 4 項未儲存', e.count());
  e.cell('P9701', B).fire('mouseover', { buttons: 1 });
  check('★★★★★ 拖回頭 ⇒ 離開範圍的格還原', e.count() === '有 2 項未儲存' && e.cell('P9701', D).textContent === '', e.count());
  e.q('ugDragEnd_()');
  e.cell('P9701', C).fire('mouseover', { buttons: 0 });
  check('★★★★★ 放開之後滑過不再勾選', e.count() === '有 2 項未儲存');
  check('★★★★★★ 未儲存的格有標示', /ug-dirty/.test(e.cell('P9701', A).className) && !/ug-dirty/.test(e.cell('P9702', A).className));

  // 鍵盤
  const table = () => e.ui.document.getElementById('modalBody').flatten().filter((n) => n.tagName === 'TABLE')[0];
  const key = (k) => table().fire('keydown', { key: k, target: StubNode.focused });
  e.q("ugFocus_('P9701', '" + A + "')");
  key('ArrowDown');
  check('★★★★★★ 方向鍵移動', StubNode.focused === e.cell('P9702', A));
  key(' ');
  check('★★★★★★ 空白鍵取消勾選；取消了的格有標示', e.cell('P9702', A).textContent === '－' && e.count() === '有 3 項未儲存', e.count());
  key('ArrowRight'); key('ArrowRight'); key(' ');
  // 第一百二十一輪批次 CA 組刻意改動：指定崗位的格不再鎖定。看過之後還原，下面的數字照舊
  const restore = () => { e.q("ugSet_('P9702', '" + C + "', ugWas_('P9702', '" + C + "')); ugPaintCell_('P9702', '" + C + "'); ugPaintCount_()"); };
  check('★★★★★★ 指定崗位的格按了 ⇒ 改為全部崗位', StubNode.focused === e.cell('P9702', C) && e.cell('P9702', C).textContent === '✓' && e.count() === '有 4 項未儲存');
  restore();
  key('Enter');
  check('★★★★ 格內按 Enter 返回輸入名字', StubNode.focused === e.input());

  // 整季／清除
  const rowBtn = (label, i) => e.ui.document.getElementById('modalBody').flatten().filter((n) => n.tagName === 'BUTTON' && n.textContent === label)[i];
  rowBtn('整季', 1).fire('click');
  check('★★★★★ 〔整季〕：每一格都改為全部崗位', T1.every((d) => e.cell('P9702', d).textContent === '✓'));
  rowBtn('清除', 1).fire('click');
  check('★★★★★ 〔清除〕', e.cell('P9702', B).textContent === '' && e.cell('P9702', A).textContent === '－' && e.cell('P9702', C).textContent === '－');
  restore();

  // 離開提示
  let left = 0;
  e.ui.requestCloseModal(() => { left++; });
  check('★★★★★★ 有未儲存的改動 ⇒ 離開之前先問，不會直接離開', left === 0 && e.title() === '還有未儲存的改動' && /有 3 項未儲存/.test(e.body()), e.title());
  e.press('返回繼續輸入');
  check('★★★★★★ 返回之後輸入仍在', e.title() === '不能服侍的日期：整表輸入' && e.count() === '有 3 項未儲存');
  const boot = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'ScriptBoot.html'), 'utf8');
  check('★★★★★ 背景、Esc、換季度、重新整理、關閉分頁全部有把關', (boot.match(/requestCloseModal\(/g) || []).length === 4 && /beforeunload[\s\S]{0,80}hasUnsavedInput_\(\)/.test(boot));

  // 摘要、一次送出
  e.calls.length = 0;
  e.press('儲存');
  check('★★★★★★ 先顯示摘要：逐人新增及取消哪些日期，未送出', e.title() === '確定要儲存嗎' && e.body().indexOf('假甲：新增 1 月 4 日、1 月 11 日') !== -1
    && e.body().indexOf('假乙：取消 1 月 4 日') !== -1 && e.calls.length === 0, e.body());
  check('★★★★ 未有版本 ⇒ 不提〔請系統幫我調整〕', e.body().indexOf('請系統幫我調整') === -1);
  e.press('返回繼續輸入');
  e.q('ug_.versionNo = 2');
  e.press('儲存');
  check('★★★★★★ 這一季已有版本 ⇒ 提示要按〔請系統幫我調整〕', /第 2 版[\s\S]*請系統幫我調整/.test(e.body()), e.body());
  const newList = JSON.parse(JSON.stringify(e.list));
  newList.grid.cells = { P9701: { [A]: 'ALL', [B]: 'ALL' }, P9702: { [C]: 'POSTS' } };
  let release;
  e.serve = (fn) => (fn === 'apiSaveUnavailableGrid' ? Promise.resolve({ ok: true, people: 2, addedDates: 2, removedDates: 1, list: newList, staffingNote: '人手提醒', refreshError: '' }) : Promise.resolve({}));
  e.dashLoad = () => new Promise((r) => { release = () => { e.q('dashboardStale_ = false'); r(); }; });
  e.press('確定儲存');
  await settle();
  same('★★★★★★ 只呼叫一次儲存，不再另外讀列表及人手檢查', e.names(), ['apiSaveUnavailableGrid']);
  same('★★★★★★ 送出的內容只有改了的格', e.calls[0][1], { quarterId: '2099T1', changes: [{ personId: 'P9701', add: [A, B], remove: [] }, { personId: 'P9702', add: [], remove: [A] }] });
  check('★★★★★★ 儲存之後：寫明已經儲存、沒有未儲存的格、有人手提醒', e.body().indexOf('已經儲存：2 人，新增 2 日，取消 1 日。') !== -1
    && e.count() === '沒有未儲存的改動' && e.body().indexOf('人手提醒') !== -1, e.body());
  check('★★★★★★ 狀態卡在背景更新中，畫面沒有鎖住', e.dash.length === 1 && !e.ui.document.body.classList.contains('is-busy'));
  release(); await settle();
  e.ui.requestCloseModal(() => { left++; });
  check('★★★★★ 沒有未儲存的改動 ⇒ 直接離開', left === 1);

  console.log('\n=== AC5 逐筆輸入 ===');
  {
    const x = makeUi();
    x.ui.unavailableConfirmInlineNodes_ = () => [];
    x.q('unavailableData = ' + JSON.stringify(x.list));
    const list2 = JSON.parse(JSON.stringify(x.list));
    list2.current.push({ personId: 'P9703', personName: '假丙', unavailableId: 'U2', dateFrom: B, dateTo: B, appliesTo: 'ALL', postIds: [], inQuarter: true });
    x.serve = () => Promise.resolve({ ok: true, created: true, list: list2, staffingNote: '', refreshError: '' });
    let done;
    x.dashLoad = () => new Promise((r) => { done = () => { x.q('dashboardStale_ = false'); r(); }; });
    x.ui.confirmSaveUnavailable({ appliesTo: 'ALL', postIds: [] }, { dateFrom: B, dateTo: B, coveredDates: [B], conflicts: [] }, '假丙');
    x.press('確定儲存');
    await settle();
    same('★★★★★★ 儲存一筆只呼叫一次伺服器', x.names(), ['apiSaveUnavailable']);
    check('★★★★★★ 列表即時有新的一筆，可以即時按〔＋ 新增一筆〕（畫面沒有鎖住，狀態卡仍在背景更新）', x.title() === '不能服侍的日期' && x.body().indexOf('假丙') !== -1
      && x.body().indexOf('已經儲存：假丙') !== -1 && !x.ui.document.body.classList.contains('is-busy') && x.dash.length === 1, x.body());
    // 背景更新期間再儲存一筆 ⇒ 第一次的結果不算最新，完成後補讀一次
    x.ui.confirmSaveUnavailable({ appliesTo: 'ALL', postIds: [] }, { dateFrom: C, dateTo: C, coveredDates: [C], conflicts: [] }, '假丙');
    x.press('確定儲存');
    await settle();
    check('★★★★★ 背景更新期間再儲存 ⇒ 不會同時多開一個更新', x.dash.length === 1 && x.names().length === 2);
    x.q('dashboardStale_ = true');
    const first = done; first(); x.q('dashboardStale_ = true');
    await settle();
    check('★★★★★★ 之後補讀一次', x.dash.length === 2);
    done(); await settle();
  }

  console.log('\n=== AC6 已經儲存而讀取超時 ===');
  {
    const x = makeUi();
    const timeout = () => { const err = new Error('載入太久'); err.loadTimeout = true; err.timeoutSeconds = 150; return err; };
    x.serve = () => Promise.resolve({ ok: true });
    x.ui.runAction('儲存中', async () => { await x.ui.callServerMutating('apiSaveUnavailable', {}); throw timeout(); });
    await settle();
    check('★★★★★★ 標題及內文寫明已經儲存，不寫「做不到」，不叫人再按一次', x.title() === '已經儲存，只是未能更新畫面' && /不用再儲存一次/.test(x.body())
      && x.body().indexOf('做不到') === -1 && x.body().indexOf('再按一次剛才的按鈕') === -1, x.title() + x.body());
    x.ui.runAction('儲存中', async () => { throw timeout(); });
    await settle();
    check('★★★★★ 沒有儲存成功 ⇒ 照舊寫做不到', x.title() === '「儲存」做不到', x.title());
    x.serve = () => Promise.resolve({ ok: false });
    x.ui.runAction('儲存中', async () => { await x.ui.callServerMutating('apiSaveUnavailable', {}); throw timeout(); });
    await settle();
    check('★★★★★★ 伺服器說沒有儲存 ⇒ 不可以寫已經儲存', x.title() === '「儲存」做不到', x.title());
    // 背景更新失敗：視窗內寫明已經儲存
    x.serve = () => Promise.resolve({ ok: true });
    x.dashLoad = () => Promise.reject(timeout());
    x.ui.openModal('某個畫面', [], []);
    x.ui.runAction('儲存中', async () => { await x.ui.callServerMutating('apiSaveUnavailable', {}); x.ui.refreshInBackgroundAfterAction(); });
    await settle();
    check('★★★★★★ 背景更新狀態卡超時 ⇒ 視窗內寫「已經儲存，只是未能更新畫面」，視窗沒有被換走', x.title() === '某個畫面'
      && /已經儲存，只是未能更新畫面/.test(x.ui.document.getElementById('modalStatus').textContent), x.ui.document.getElementById('modalStatus').textContent);
  }

  finished = true;
  console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILURE(S)'}`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => { console.log('FAIL  ' + err.stack); process.exit(1); });
