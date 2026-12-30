// 第一百二十三輪批次 EB 組：〔貼上指令〕執行及紀錄。
// 執行方式：node tests/round123_eb_chat_execute.test.js
//
//   EB1 ⚠️ 最重要：等同測試——同一組輸入，一次用介面的儲存函式，一次用指令執行，工作表內容相同（編號、時間、來源除外）
//   EB2 指紋：核對之後資料或文字有改動 ⇒ 不執行
//   EB3 只執行「可以執行」的行；紀錄每一行；改動之前的值及新增的編號足夠還原
//   EB4 重複貼上、相同編號不同內容
//   EB5 某一類失敗 ⇒ 停止，照實寫明哪些完成、哪些沒有做
//   EB6 生成初稿：同一支生成函式；仍有未處理的指令 ⇒ 先問
//   EB7 AuditLog 來源、防公式、權限、回覆沒有編號
// 假 ID（P97xx）、假名、假季度。

const { buildChatScene } = require('./helpers/chat_scene.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1800));
}
const same = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want });
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有跑完'); process.exitCode = 1; } });

const probe = buildChatScene();
const C = probe.C; const S = probe.S;
const X = C.PERSON_POST_EXCLUSIONS; const R = C.ROLES; const P = C.PRE_ASSIGNMENTS; const W = C.PERSON_POST_WEIGHT;
const L = C.CHAT_COMMAND_LOG; const A = C.AUDIT_LOG;
const DATA_SHEETS = [S.ELIGIBILITY, S.ROLES, S.PERSON_POST_EXCLUSIONS, S.UNAVAILABLE, S.SERVICE_DATES, S.PRE_ASSIGNMENTS, S.PERSON_POST_WEIGHT, S.NAME_MAPPING, S.QUARTERS, S.CONFIG];
const base = () => buildChatScene({
  roles: [{ [R.ROLE_ASSIGNMENT_ID]: 'R1', [R.PERSON_ID]: 'P9703', [R.ROLE_CODE]: 'COMMITTEE', [R.EFFECTIVE_FROM]: '2098-01-01', [R.ACTIVE]: true, [R.NOTES]: '假備註' }],
  exclusions: [{ [X.EXCLUSION_ID]: 'X1', [X.PERSON_ID]: 'P9704', [X.POST_ID]: 'CHAIR', [X.REASON]: '假原因', [X.EFFECTIVE_FROM]: '2098-06-01', [X.ACTIVE]: true }],
  preAssign: [{ [P.QUARTER_ID]: '2099T1', [P.SERVICE_DATE]: '2099-01-04', [P.POST_ID]: 'WORSHIP', [P.SLOT_INDEX]: 1, [P.PERSON_ID]: 'P9701' }],
  weights: [{ [W.WEIGHT_ID]: 'W1', [W.PERSON_ID]: 'P9702', [W.POST_ID]: 'CHAIR', [W.ADJUST]: 1, [W.REASON]: '假原因', [W.EFFECTIVE_FROM]: '2099-01-01', [W.EFFECTIVE_TO]: '2099-01-31', [W.ACTIVE]: true, [W.CREATED_AT]: '2098-12-01 09:00:00' }]
});

// 內容比較：編號、時間、建立者不計；行的次序照計
const IGNORE = [C.ELIGIBILITY.ELIGIBILITY_ID, R.ROLE_ASSIGNMENT_ID, X.EXCLUSION_ID, C.UNAVAILABLE.UNAVAILABLE_ID, C.UNAVAILABLE.CREATED_AT,
  P.UPDATED_AT, W.WEIGHT_ID, W.CREATED_AT, C.ELIGIBILITY.ADDED_AT];
function content(sc, name) {
  if (!sc.ss.getSheetByName(name)) return '（沒有這張工作表）';
  return JSON.stringify(sc.gas.readSheetWithRowNumbers_(name).map((item) => {
    const r = {};
    Object.keys(item.record).sort().forEach((k) => { if (IGNORE.indexOf(k) === -1) r[k] = sc.gas.chatCellText_(item.record[k], sc.TZ, k); });
    return [item.sheetRow, r];
  }));
}

console.log('\n=== EB1 等同測試 ===');
{
  // 介面第 0 步的名單：在「崗位名單」那張表改名字，再按〔儲存並套用名單〕
  const listByUi = (edit) => (sc) => {
    sc.gas.apiOpenEligibilitySheet();
    const sh = sc.ss.getSheetByName('崗位名單');
    const ids = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
    edit({ add: (postId, name) => { const c = ids.indexOf(postId) + 1; let r = 3; while (sh.getRange(r, c).getValue()) r++; sh.getRange(r, c).setValue(name); },
      drop: (postId, name) => { const c = ids.indexOf(postId) + 1; for (let r = 3; r <= sh.getLastRow(); r++) if (sh.getRange(r, c).getValue() === name) sh.getRange(r, c).setValue(''); } });
    return sc.gas.apiApplyEligibilitySheet('2099T1');
  };
  const CASES = [
    ['名單加入', ['名單－加入｜姓名=假戊｜崗位=領詩、詩班'], listByUi((s) => { s.add('WORSHIP', '假戊'); s.add('CHOIR', '假戊'); })],
    ['名單移除', ['名單－移除｜姓名=假乙｜崗位=主席'], listByUi((s) => s.drop('CHAIR', '假乙'))],
    ['名單移除之後再加入', ['名單－加入｜姓名=假乙｜崗位=主席'], (sc) => listByUi((s) => s.add('CHAIR', '假乙'))(sc), (sc) => listByUi((s) => s.drop('CHAIR', '假乙'))(sc)],
    ['身分加入', ['身分－加入｜姓名=假甲｜日期=2099-01-01至2099-12-31｜內容=堂委'], (sc) => sc.gas.apiSaveRolesBatch({ quarterId: '2099T1', updates: [],
      adds: [{ key: 'n1', personId: 'P9701', roleCode: 'COMMITTEE', effectiveFrom: '2099-01-01', effectiveTo: '2099-12-31', notes: '' }] })],
    ['身分解除', ['身分－解除｜姓名=假丙｜日期=2099-01-18｜內容=堂委'], (sc) => sc.gas.apiSaveRolesBatch({ quarterId: '2099T1', adds: [],
      updates: [{ key: 'e0', id: 'R1', was: { effectiveTo: '' }, now: { effectiveTo: '2099-01-18' } }] })],
    ['暫時不做加入', ['暫時不做－加入｜姓名=假甲｜崗位=主席、讀經｜日期=2099-01-04至2099-01-25｜內容=休息'], (sc) => sc.gas.apiSaveExclusionsBatch({ quarterId: '2099T1', updates: [],
      adds: [{ key: 'n1', personId: 'P9701', postIds: ['CHAIR', 'READ'], reason: '休息', effectiveFrom: '2099-01-04', effectiveTo: '2099-01-25', notes: '' }] })],
    ['暫時不做解除', ['暫時不做－解除｜姓名=假丁｜崗位=主席｜日期=2099-01-11'], (sc) => sc.gas.apiSaveExclusionsBatch({ quarterId: '2099T1', adds: [],
      updates: [{ key: 'e0', id: 'X1', was: { effectiveTo: '' }, now: { effectiveTo: '2099-01-11' } }] })],
    ['不能服侍加入', ['不能服侍－加入｜姓名=假乙｜崗位=全部｜日期=2099-01-11至2099-01-18', '不能服侍－加入｜姓名=假丙｜崗位=讀經｜日期=2099-01-25'],
      (sc) => sc.gas.apiSaveUnavailableGrid({ quarterId: '2099T1', changes: [{ personId: 'P9702', add: ['2099-01-11', '2099-01-18'], remove: [], posts: [] },
        { personId: 'P9703', add: [], remove: [], posts: [{ date: '2099-01-25', postIds: ['READ'] }] }] })],
    ['不能服侍取消', ['不能服侍－取消｜姓名=假乙｜崗位=全部｜日期=2099-01-18'], (sc) => sc.gas.apiSaveUnavailableGrid({ quarterId: '2099T1', changes: [{ personId: 'P9702', add: [], remove: ['2099-01-18'], posts: [] }] }),
      (sc) => sc.gas.apiSaveUnavailableGrid({ quarterId: '2099T1', changes: [{ personId: 'P9702', add: ['2099-01-11', '2099-01-18'], remove: [], posts: [] }] })],
    ['詩班獻詩', ['詩班獻詩｜日期=2099-01-11、2099-01-25'], (sc) => sc.gas.apiSaveChoirSinging('2099T1', [{ serviceDate: '2099-01-11', singing: true }, { serviceDate: '2099-01-25', singing: true }])],
    ['合堂主日', ['合堂主日｜日期=2099-01-25｜內容=堂慶：四十週年'], (sc) => sc.gas.apiSaveCombinedServices('2099T1', [{ serviceDate: '2099-01-25', kind: sc.gas.readCombinedServiceKinds_().filter((k) => k.label === '堂慶')[0].code, name: '四十週年' }])],
    ['預先安排', ['預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-04', '預先安排｜姓名=假丙｜崗位=讀經｜日期=2099-01-11'], (sc) => sc.gas.apiSavePreAssignments('2099T1', [
      { serviceDate: '2099-01-04', postId: 'WORSHIP', slotIndex: 1, personId: 'P9702', freeText: '' }, { serviceDate: '2099-01-11', postId: 'READ', slotIndex: 1, personId: 'P9703', freeText: '' }])],
    ['預先安排清除', ['預先安排｜崗位=領詩｜日期=2099-01-04｜內容=清除'], (sc) => sc.gas.apiSavePreAssignments('2099T1', [{ serviceDate: '2099-01-04', postId: 'WORSHIP', slotIndex: 1, personId: '', freeText: '' }])],
    ['排表偏好', ['排表偏好｜姓名=假乙｜崗位=主席｜內容=少一次｜原文=堂委決定', '排表偏好｜姓名=假甲｜崗位=讀經｜內容=固定約 2 次｜原文=自己要求'], (sc) => sc.gas.apiSavePersonPostWeightBatch([
      { personId: 'P9702', postId: 'CHAIR', adjust: -1, reason: '堂委決定' }, { personId: 'P9701', postId: 'READ', adjust: 0, targetCount: 2, reason: '自己要求' }], { quarterId: '2099T1', applyToFuture: false })]
  ];
  CASES.forEach(([label, rows, byUi, before]) => {
    const ui = base(); const chat = base();
    if (before) { before(ui); before(chat); }
    const start = DATA_SHEETS.map((n) => content(ui, n));
    const u = byUi(ui);
    const c = chat.run(chat.batch(rows));
    const changed = DATA_SHEETS.filter((n, i) => content(ui, n) !== start[i]);
    const diff = DATA_SHEETS.filter((n) => content(ui, n) !== content(chat, n));
    check('★★★★★★ ' + label + '：指令和介面寫出來的工作表相同', u.ok !== false && c.ok === true && changed.length > 0 && diff.length === 0,
      { diff: diff, changed: changed, message: c.message, rows: c.rows, ui: diff[0] && content(ui, diff[0]).slice(0, 700), chat: diff[0] && content(chat, diff[0]).slice(0, 700) });
    same('★★★★★ ' + label + '：每一行都寫「已執行」', c.rows.map((r) => r.statusText), rows.map(() => '已執行'));
  });
}

{
  const sc = base();
  const rowsOf = () => sc.gas.readSheet_(S.ELIGIBILITY).filter((r) => r[C.ELIGIBILITY.PERSON_ID] === 'P9702' && r[C.ELIGIBILITY.POST_ID] === 'CHAIR');
  sc.run(sc.batch(['名單－移除｜姓名=假乙｜崗位=主席']));
  sc.run(sc.batch(['名單－加入｜姓名=假乙｜崗位=主席'], 'B2'));
  check('★★★★★ 停用了再加入 ⇒ 重新啟用原有一行，不會多一行', rowsOf().length === 1 && String(rowsOf()[0][C.ELIGIBILITY.ACTIVE]).toLowerCase() === 'true', rowsOf());
}

console.log('\n=== EB2 指紋 ===');
{
  const sc = base(); const g = sc.gas;
  const text = sc.batch(['預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-04']);
  const plan = g.apiChatCommandPlan('2099T1', text);
  check('★★★★ 核對回覆有指紋、總數', plan.fingerprint.length === 16 && plan.count.READY === 1 && plan.count.BAD === 0, plan);
  same('★★★★★★ 核對不會建立紀錄或寫任何東西', [sc.log().length, !!sc.ss.getSheetByName(S.CHAT_COMMAND_LOG), sc.audits().length], [0, false, 0]);
  g.apiSavePreAssignments('2099T1', [{ serviceDate: '2099-01-04', postId: 'WORSHIP', slotIndex: 1, personId: 'P9703', freeText: '' }]);
  const before = content(sc, S.PRE_ASSIGNMENTS);
  const late = g.apiChatCommandExecute('2099T1', text, plan.fingerprint);
  check('★★★★★★ 核對之後有人改了資料 ⇒ 不執行，請重新核對', late.ok === false && late.executed === false && /請重新按〔核對〕/.test(late.message) && content(sc, S.PRE_ASSIGNMENTS) === before, late);
  const other = g.apiChatCommandExecute('2099T1', sc.batch(['詩班獻詩｜日期=2099-01-11']), plan.fingerprint);
  check('★★★★★★ 文字改了 ⇒ 不執行', other.ok === false && sc.log().length === 0, other);
  check('★★★★ 沒有指紋 ⇒ 不執行', g.apiChatCommandExecute('2099T1', text, '').ok === false);
  check('★★★★ 沒有可以執行的行 ⇒ 不執行，亦不記錄', /沒有可以執行/.test(sc.run(sc.batch(['名單－加入｜姓名=陌生人｜崗位=領詩'])).message) && sc.log().length === 0);
}

console.log('\n=== EB3 混合批、紀錄 ===');
{
  const sc = base(); const g = sc.gas;
  const rows = ['名單－加入｜姓名=假戊｜崗位=領詩｜原文=戊可以領詩', '名單－加入｜姓名=陌生人｜崗位=領詩｜原文=新人', '不能服侍－加入｜姓名=假乙｜崗位=全部｜日期=2099-01-12｜原文=12/1',
    '不能服侍－加入｜姓名=假丙｜崗位=全部｜日期=2099-01-18｜原文=18/1 不在', '預先安排｜姓名=假丙｜崗位=領詩｜日期=2099-01-18｜原文=丙領詩', '預先安排｜姓名=假戊｜崗位=領詩｜日期=2099-01-04｜原本=假甲｜原文=戊代甲',
    '名單－加入｜姓名=假甲｜崗位=領詩｜原文=甲領詩', '不能服侍－加入｜姓名=假乙｜崗位=讀經｜日期=2099-01-25｜原文=乙 25/1'];
  const r = sc.run('請看：\n' + sc.batch(rows));
  same('★★★★★★ 只執行正確的行', r.rows.map((x) => x.statusText), ['已執行', '不合格', '不合格', '有矛盾', '有矛盾', '已執行', '不用改', '已執行']);
  check('★★★★★ 全部可以執行的都完成 ⇒ ok，寫明項數', r.ok === true && r.message === '已執行 3 項。另有 1 項不用改，沒有改動。', r.message);
  same('★★★★★★ 有矛盾的不能服侍沒有寫入', sc.unav().map((x) => x[C.UNAVAILABLE.PERSON_ID]), ['P9702']);
  const log = sc.log();
  same('★★★★★★ 每一行都有紀錄', log.map((x) => [Number(x[L.LINE_NO]), x[L.STATUS]]), r.rows.map((x) => [x.no, x.statusText]));
  same('★★★★★ 紀錄的內容', [log[5][L.BATCH_ID], log[5][L.QUARTER_ID], log[5][L.ACTION], log[5][L.NAME], log[5][L.POST], g.chatCellText_(log[5][L.DATE], sc.TZ), log[5][L.WAS], log[5][L.SOURCE_TEXT], log[5][L.OPERATOR], log[5][L.EXECUTED_BY]],
    ['B1', '2099T1', '預先安排', '假戊', '領詩', '2099-01-04', '假甲', '戊代甲', '假同工', 'k@example.invalid']);
  const was = JSON.parse(log[5][L.BEFORE]);
  check('★★★★★★ 改動之前的值足夠還原（原本是哪一個人）', was.length === 1 && was[0].sheet === S.PRE_ASSIGNMENTS && was[0].key === '2099T1|2099-01-04|WORSHIP|1' && was[0].before[P.PERSON_ID] === 'P9701', was);
  const added = JSON.parse(log[0][L.ADDED]);
  const E = C.ELIGIBILITY;
  check('★★★★★★ 新增紀錄的編號對得上工作表', added.length === 1 && g.readSheet_(S.ELIGIBILITY).some((x) => x[E.ELIGIBILITY_ID] === added[0].key && x[E.PERSON_ID] === 'P9705'), added);
  const unavAdded = JSON.parse(log[7][L.ADDED]);
  same('★★★★★★ 不能服侍記在自己的一行', unavAdded.map((x) => x.key), sc.unav().map((x) => x[C.UNAVAILABLE.UNAVAILABLE_ID]));
  same('★★★★★ 沒有執行的行沒有改動之前的值', [1, 2, 3, 4, 6].map((i) => String(log[i][L.BEFORE] || '') + String(log[i][L.ADDED] || '')), ['', '', '', '', '']);

  const pair = base();
  pair.run(pair.batch(['預先安排｜姓名=假丙｜崗位=讀經｜日期=2099-01-25', '預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-04']));
  same('★★★★★★ 同一類幾行：各行只記自己的改動', pair.log().map((x) => [x[L.ADDED] ? JSON.parse(x[L.ADDED])[0].key : '', x[L.BEFORE] ? JSON.parse(x[L.BEFORE])[0].key : '']),
    [['2099T1|2099-01-25|READ|1', ''], ['', '2099T1|2099-01-04|WORSHIP|1']]);

  const two = base();
  two.gas.apiSaveUnavailableGrid({ quarterId: '2099T1', changes: [{ personId: 'P9702', add: ['2099-01-11', '2099-01-18'], remove: [], posts: [] }] });
  const oldId = two.unav()[0][C.UNAVAILABLE.UNAVAILABLE_ID];
  two.run(two.batch(['不能服侍－取消｜姓名=假乙｜崗位=全部｜日期=2099-01-11']));
  const l2 = two.log()[0];
  check('★★★★★★ 取消不能服侍（原有一行拆開）：舊行原來的狀態、新行的編號都有記錄',
    JSON.parse(l2[L.BEFORE])[0].key === oldId && JSON.parse(l2[L.BEFORE])[0].before[C.UNAVAILABLE.STATUS] === 'ACTIVE' && JSON.parse(l2[L.ADDED]).length === 1, l2);
}

console.log('\n=== EB4 重複貼上 ===');
{
  const sc = base(); const g = sc.gas;
  const text = sc.batch(['名單－加入｜姓名=假戊｜崗位=領詩｜原文=x', '名單－加入｜姓名=陌生人｜崗位=領詩｜原文=y']);
  sc.run(text);
  const before = DATA_SHEETS.map((n) => content(sc, n));
  const again = g.apiChatCommandPlan('2099T1', text.replace('姓名=假戊｜崗位=領詩', '崗位= 領詩 ｜姓名=假戊'));
  check('★★★★★★ 同一批再貼 ⇒ 不再執行，回覆上一次的結果', again.rows.length === 0 && again.batches[0].repeated.rows.map((x) => x.status).join() === '已執行,不合格', again);
  check('★★★★★★ 硬要執行亦不會再做', g.apiChatCommandExecute('2099T1', text, again.fingerprint).ok === false && JSON.stringify(DATA_SHEETS.map((n) => content(sc, n))) === JSON.stringify(before) && sc.log().length === 2);
  const diff = g.apiChatCommandPlan('2099T1', sc.batch(['名單－加入｜姓名=假庚｜崗位=領詩']));
  check('★★★★★★ 編號相同、內容不同 ⇒ 不執行，請 AI 用新的編號', diff.rows.length === 0 && /已經用過，而內容不同；請 AI 用新的批次編號/.test(diff.batches[0].error), diff.batches);
  check('★★★★★ 同一編號在另一季可以用', g.apiChatCommandPlan('2099T2', sc.batch(['詩班獻詩｜日期=2099-04-05'], 'B1', '2099T2')).count.READY === 1);
  const mixed = sc.run(text + '\n' + sc.batch(['詩班獻詩｜日期=2099-01-11'], 'B2'));
  same('★★★★★ 舊的一批連同新的一批貼上 ⇒ 只執行新的', [mixed.ok, mixed.rows.map((x) => x.batch + x.statusText), sc.log().length], [true, ['B2已執行'], 3]);
}

console.log('\n=== EB5 某一類失敗 ===');
{
  const sc = base(); const g = sc.gas;
  const rows = ['詩班獻詩｜日期=2099-01-11', '不能服侍－加入｜姓名=假乙｜崗位=讀經｜日期=2099-01-25', '名單－加入｜姓名=假戊｜崗位=領詩', '預先安排｜姓名=假丙｜崗位=領詩｜日期=2099-01-25'];
  const save = g.saveChoirSinging_;
  g.saveChoirSinging_ = function () { throw new Error('假的失敗'); };
  const r = sc.run(sc.batch(rows));
  g.saveChoirSinging_ = save;
  same('★★★★★★ 次序：名單 → 不能服侍 → 詩班獻詩（失敗）→ 預先安排（沒有做）', r.rows.map((x) => x.statusText), ['失敗', '已執行', '已執行', '未執行']);
  check('★★★★★★ 不可以說成全部成功；寫明完成了多少', r.ok === false && r.executed === true && /「詩班獻詩」執行失敗：假的失敗/.test(r.message) && /已完成 2 項，其餘 2 項沒有執行/.test(r.message), r.message);
  same('★★★★★★ 失敗之後的一類真的沒有寫入', g.readPreAssignments_('2099T1', sc.TZ)[g.cellKey_('2099-01-25', 'WORSHIP', 1)], undefined);
  same('★★★★★ 紀錄和畫面一致', sc.log().map((x) => x[L.STATUS]), ['失敗', '已執行', '已執行', '未執行']);

  const no = base();
  no.gas.ensureSimpleSheet_ = function () { throw new Error('建立不到'); };
  let threw = '';
  const before = DATA_SHEETS.map((n) => content(no, n));
  try { no.run(no.batch(['名單－加入｜姓名=假戊｜崗位=領詩'])); } catch (err) { threw = err.message; }
  check('★★★★★★ 寫不到紀錄 ⇒ 完全不開始', threw === '建立不到' && JSON.stringify(DATA_SHEETS.map((n) => content(no, n))) === JSON.stringify(before), threw);
}

{
  const sc = base(); const g = sc.gas;
  g.openChatLog_ = function () { return { save: function () { throw new Error('寫不到紀錄'); } }; };
  const before = content(sc, S.ELIGIBILITY);
  let threw = '';
  try { sc.run(sc.batch(['名單－加入｜姓名=假戊｜崗位=領詩'])); } catch (err) { threw = err.message; }
  check('★★★★★★ 第一次寫紀錄失敗 ⇒ 一格資料都沒有改', threw === '寫不到紀錄' && content(sc, S.ELIGIBILITY) === before, threw);
}

console.log('\n=== EB6 生成初稿 ===');
{
  const sc = base(); const g = sc.gas;
  let calls = 0;
  g.apiGenerateDraftExecute_locked_ = function (q) { calls++; return { ok: true, versionCreated: true, versionNo: 0, genuineGapCount: 2, q: q }; };
  sc.run(sc.batch(['詩班獻詩｜日期=2099-01-11｜原文=a', '名單－加入｜姓名=陌生人｜崗位=領詩｜原文=新人領詩']));
  const text = sc.batch(['生成初稿'], 'B2');
  const plan = g.apiChatCommandPlan('2099T1', text);
  check('★★★★★★ 仍有不合格的指令 ⇒ 核對時列出', plan.isGenerate && plan.unresolved.length === 1 && plan.unresolved[0].nameTC === '陌生人', plan);
  const ask = g.apiChatCommandExecute('2099T1', text, plan.fingerprint);
  check('★★★★★★ 未確認照樣生成 ⇒ 不生成', ask.ok === false && calls === 0 && /1 項不合格或有矛盾的指令未處理/.test(ask.message), ask);
  const go = g.apiChatCommandExecute('2099T1', text, plan.fingerprint, { generateAnyway: true });
  check('★★★★★★ 確認之後用現有的生成函式，結果原樣交回', go.ok === true && calls === 1 && go.generate.versionNo === 0 && go.generate.q === '2099T1', go);
  same('★★★★★ 紀錄生成的版本', JSON.parse(sc.log()[2][L.ADDED]), [{ sheet: S.ROSTER_VERSIONS, key: '2099T1|0' }]);
  sc.run(sc.batch(['名單－加入｜姓名=假戊｜崗位=領詩｜原文=新人領詩'], 'B3'));
  same('★★★★★ 同一原文之後已經執行 ⇒ 不再算未處理', g.apiChatCommandPlan('2099T1', sc.batch(['生成初稿'], 'B4')).unresolved, []);
  g.apiGenerateDraftExecute_locked_ = function () { return { ok: false, message: '生成不到' }; };
  const badGen = sc.run(sc.batch(['生成初稿'], 'B5'));
  check('★★★★★ 生成失敗 ⇒ 照實寫失敗', badGen.ok === false && badGen.rows[0].statusText === '失敗' && /生成不到/.test(badGen.message), badGen);
}

console.log('\n=== EB7 稽核、防公式、權限、不顯示編號 ===');
{
  const sc = base(); const g = sc.gas;
  const r = sc.run(sc.batch(['暫時不做－加入｜姓名=假甲｜崗位=主席｜日期=2099-01-04至2099-01-25｜內容==1+1｜原文==HYPERLINK("x")', '詩班獻詩｜日期=2099-01-11']));
  const audits = sc.audits();
  check('★★★★★★ 稽核紀錄的來源全部註明由哪一批指令執行', audits.length >= 3 && audits.every((a) => /^指令 B1：/.test(a[A.SOURCE])), audits.map((a) => a[A.SOURCE]));
  g.apiSaveChoirSinging('2099T1', [{ serviceDate: '2099-01-18', singing: true }]);
  same('★★★★★★ 執行之後，人手儲存的來源回復正常', sc.audits('CHOIR_SINGING_CHANGED').pop()[A.SOURCE], 'apiSaveChoirSinging');
  const F = [];
  const sheet = sc.ss.getSheetByName(S.CHAT_COMMAND_LOG);
  const orig = g.sheetSafeText_;
  g.sheetSafeText_ = function (v) { F.push(v); return orig(v); };
  sc.run(sc.batch(['詩班獻詩｜日期=2099-01-25｜原文==1+2'], 'B2'));
  g.sheetSafeText_ = orig;
  check('★★★★★★ 使用者的文字寫入紀錄前經過防公式處理', F.indexOf('=1+2') !== -1 && sheet.getLastRow() >= 5, F);
  const text = JSON.stringify(r);
  check('★★★★★★ 回覆沒有人員編號、崗位代號、工作表名稱或電郵', !/P97\d\d|CHAIR|example\.invalid|ServiceDates|UnavailableID/.test(text), text);

  g.assertWebAppRequestAllowed_ = function (name) { if (!name) throw new Error('你只有查看權限，不可以改動。'); };
  let threw = '';
  try { g.apiChatCommandExecute('2099T1', 'x', 'y'); } catch (err) { threw = err.message; }
  check('★★★★★★ 只可查看的人不可以執行', /只有查看權限/.test(threw), threw);
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : '\n有 ' + fail + ' 項失敗');
process.exitCode = fail === 0 ? 0 : 1;
