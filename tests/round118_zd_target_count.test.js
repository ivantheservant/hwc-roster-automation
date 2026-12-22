// 第一百一十八輪批次 ZD 組：排表偏好的固定目標次數（TargetCount），以及「少做」達標後真正讓其他人先做。
// 執行方式：node tests/round118_zd_target_count.test.js（資料全部虛構）
const vm = require('vm');
const { loadGasSource, FILES_FOR_GENERATOR } = require('./helpers/gas_loader');
const { buildUnavailableScene } = require('./helpers/unavailable_scene.js');
const { loadUiScripts } = require('./helpers/ui_loader.js');
const D = require('./helpers/round118_data');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(detail).slice(0, 900)));
  if (!ok) failed++;
}
const J = JSON.stringify;
const gas = loadGasSource(FILES_FOR_GENERATOR.concat(['MultiRun.gs', 'WebAppWeightEdit.gs']));

// 第一百二十輪批次 BA 組（刻意改動）：要寫回的行改用 readSheetWithRowNumbers_() 讀，替身沿用同一批假資料（沒有空白行）
gas.readSheetWithRowNumbers_ = function (name) {
  return gas.readOptionalSheet_(name).map(function (record, i) { return { sheetRow: i + 3, record: record }; });
};
gas.Utilities = { formatDate: function (d) { return d.toISOString().slice(0, 10); } };
const W = gas.COLUMNS.PERSON_POST_WEIGHT;
const OFF = { SOFT_POST_SPREAD: { Enabled: false } };
const ctxOf = function (seed, o) { return D.contextOf(gas, Object.assign({ randomSeed: seed, scoreTieEpsilon: 3 }, o || {})); };
const run = function (c) { return gas.buildRoster_(c).assignments; };
const times = function (rows, id, postId) { return rows.filter(function (a) { return a.personId === id && a.postId === postId; }).length; };
const gaps = function (rows) { return gas.summariseBlankAssignments_(rows).genuineGapCount; };
const weights = function (list) {
  const byKey = {}; const rows = list.map(function (w) { return Object.assign({ adjust: 0, targetCount: null, reason: 't' }, w); });
  rows.forEach(function (w) { byKey[w.personId + '|' + w.postId] = w; });
  return { byKey: byKey, rows: rows, invalid: [] };
};
const fixed = function (id, postId, n) { return { personId: id, postId: postId, targetCount: n, target: n }; };
const row = function (o) {
  const r = {};
  r[W.WEIGHT_ID] = o.id || 'W1'; r[W.PERSON_ID] = o.personId || 'P9001'; r[W.POST_ID] = o.postId || 'DEACON'; r[W.ADJUST] = o.adjust === undefined ? '' : o.adjust;
  if (o.target !== undefined) r[W.TARGET_COUNT] = o.target;
  r[W.REASON] = '堂委決議'; r[W.EFFECTIVE_FROM] = o.from || ''; r[W.EFFECTIVE_TO] = o.to || ''; r[W.ACTIVE] = 'TRUE'; r[W.CREATED_AT] = o.createdAt || '';
  return r;
};
const readRows = function (rows, base) {
  gas.readOptionalSheet_ = function () { return rows; };
  return gas.readActivePersonPostWeights_('2099-01-01', 'Pacific/Auckland', base);
};
const prevOf = function (n) { return { prev: { label: '上一季', byKey: { 'P9001|DEACON': n } }, historicalByKey: {}, pastQuarterCount: 1 }; };

console.log('=== 讀取 ===');
{
  const targets = [0, 1, 5].map(function (n) { return readRows([row({ target: 2, adjust: -1 })], prevOf(n)).byKey['P9001|DEACON'].target; });
  check('有填 TargetCount ⇒ 目標固定，不看上一季，Adjust 不計', J(targets) === '[2,2,2]', J(targets));
  const old = [undefined, '', null].map(function (t) { return readRows([row({ target: t, adjust: 1 })], prevOf(2)).byKey['P9001|DEACON']; });
  check('沒有這一欄、空白 ⇒ 照舊用 Adjust', old.every(function (e) { return e.target === 3 && e.targetCount === null; }), J(old));
  const zero = readRows([row({ target: 0 })], prevOf(3)).byKey['P9001|DEACON'];
  check('填 0 是固定 0 次，不是空白', !!zero && zero.target === 0 && zero.targetCount === 0, J(zero));
  const bad = readRows(['9', '-1', '1.5', 'x'].map(function (t, i) { return row({ target: t, id: 'W' + i, personId: 'P900' + (i + 1) }); }), prevOf(1));
  check('超出 0–8 或不是整數 ⇒ 不生效並列出', bad.rows.length === 0 && bad.invalid.length === 4 && bad.invalid[0].field === 'TargetCount' && /0 到 8/.test(bad.invalid[0].reason), J(bad));
  const own = readRows([row({ target: 2 }), row({ id: 'W2', adjust: 0, from: '2099-01-01', to: '2099-03-31' })], prevOf(1));
  check('這一季「照一般排」蓋過長期的固定次數', own.rows.length === 0, J(own.rows));
  const noBase = readRows([row({ target: 2 }), row({ personId: 'P9002', adjust: 1 })], undefined);
  check('未有基準資料：固定次數照樣算得到，Adjust 照舊是 null', noBase.byKey['P9001|DEACON'].target === 2 && noBase.byKey['P9002|DEACON'].target === null, J(noBase.byKey));
}

console.log('=== 計分 ===');
{
  const score = function (w, already) {
    return gas.computePersonPostWeightBonus_('P9001', { post: { postId: 'DEACON' }, postCount: { 'P9001|DEACON': already }, context: { personPostWeights: weights([w]) } });
  };
  const minus = { personId: 'P9001', postId: 'DEACON', adjust: -1, target: 1 };
  const plus = { personId: 'P9001', postId: 'DEACON', adjust: 1, target: 1 };
  check('固定次數、「少做」達標 ⇒ 扣分大過平均分配上限；再多扣更多', [fixed('P9001', 'DEACON', 1), minus].every(function (w) {
    return score(w, 0) === 45 && score(w, 1) === -700 && score(w, 2) === -745; }) && gas.PERSON_POST_TARGET_REACHED_PENALTY > gas.POST_SPREAD_PENALTY_CAP + 110);
  check('「多做」的計分不變（達標 0、超出每次 45）', score(plus, 0) === 45 && score(plus, 1) === 0 && score(plus, 2) === -45);
  const c = function (id, penalty, spread, bonus, semi) { return { personId: id, penalty: penalty, spread: spread, bonus: bonus, score: penalty + spread - bonus, hasHard: false,
    violations: semi ? [{ level: 'SEMI_HARD' }] : [] }; };
  const list = [c('A', 0, 0, -1300, false), c('B', 1080, 0, 0, true), c('C', 0, 450, -1200, false), c('E', 1200, 0, 0, false)];
  gas.keepSoftAdjustBelowSemi_(list, 3);
  check('這些扣分再大，也不會令系統改選違反準硬規則的人；先後次序保持', list[0].score < list[2].score && list[2].score < 1077 && list[3].score === 1200, J(list));
  const plain = [c('A', 100, 0, 20, false), c('B', 1080, 0, 0, true)];
  gas.keepSoftAdjustBelowSemi_(plain, 3);
  check('沒有這種情況 ⇒ 分數一分不變', plain[0].score === 80 && plain[1].score === 1080);
}

console.log('=== 生成（仿 2027T1）===');
{
  const bad = []; let maxOff = 0;
  [1, 2, 3, 4].forEach(function (seed) {
    const base = run(ctxOf(seed, { ruleOverrides: OFF }));
    const heavy = D.HOLDERS.slice().sort(function (a, b) { return times(base, b, 'DEACON') - times(base, a, 'DEACON'); })[0];
    maxOff = Math.max(maxOff, times(base, heavy, 'DEACON'));
    [1, 2].forEach(function (n) {
      const rows = run(ctxOf(seed, { ruleOverrides: OFF, personPostWeights: weights([fixed(heavy, 'DEACON', n)]) }));
      if (times(rows, heavy, 'DEACON') !== n || gaps(rows) !== gaps(base)) bad.push([seed, heavy, n, times(rows, heavy, 'DEACON')]);
    });
    const three = run(ctxOf(seed, { personPostWeights: weights([fixed('P9003', 'DEACON', 3)]) }));
    if (times(three, 'P9003', 'DEACON') !== 3) bad.push([seed, 'P9003 三次', times(three, 'P9003', 'DEACON')]);
  });
  check('固定 1 次、2 次、3 次都準確（3 次時優先於平均分配），空格沒有變多', bad.length === 0 && maxOff >= 4, J([maxOff, bad]));
  const minusOne = run(ctxOf(1, { personPostWeights: weights([{ personId: 'P9003', postId: 'DEACON', adjust: -1, target: 1 }]) }));
  check('「少一次」目標 1 次 ⇒ 結果是 1 次', times(minusOne, 'P9003', 'DEACON') === 1, times(minusOne, 'P9003', 'DEACON'));
  const c = ctxOf(1, { janAway: false, personPostWeights: weights([fixed('P9001', 'DEACON', 1)]) });
  c.unavailable = D.M.buildUnavailable(D.HOLDERS.slice(1), c.serviceDates[0].serviceDate, c.serviceDates[12].serviceDate, ['DEACON']);
  gas.findPost_(c.posts, 'DEACON').allowConsecutive = 'ALLOW';
  const alone = run(c);
  check('其他人全部不能做 ⇒ 仍然排第 2 次或以上', times(alone, 'P9001', 'DEACON') >= 6, times(alone, 'P9001', 'DEACON'));
  check('沒有偏好 ⇒ 逐格相同', J(run(ctxOf(2))) === J(run(ctxOf(2, { personPostWeights: weights([]) }))));
  const cells = ctxOf(1).serviceDates.slice(0, 3).map(function (d) { return { serviceDate: d.serviceDate, postId: 'DEACON', slotIndex: 1, personId: 'P9003' }; });
  const over = function (w) { return gas.postSpreadStats_(ctxOf(1, { personPostWeights: weights(w) }), cells).filter(function (s) { return s.postId === 'DEACON'; })[0].over; };
  check('多次生成選優：固定 3 次的人做 3 次不算不平均', over([]) === 1 && over([fixed('P9003', 'DEACON', 3)]) === 0);
}

console.log('=== 文字、報告 ===');
{
  check('寫法一致', gas.describeWeightPreference_({ adjust: 0, targetCount: 2 }) === '固定約 2 次' && gas.describeWeightPreference_({ adjust: -1 }) === '少 1 次'
    && gas.describeWeightPreference_({ adjust: 0 }) === '一般');
  const rep = function (w, n) {
    const rows = []; for (let i = 0; i < n; i++) rows.push({ personId: 'P9001', postId: 'DEACON', serviceDate: '2099-01-0' + (i + 1) });
    return gas.buildPersonPostWeightReport_(rows, weights([w]), {}, {}, null);
  };
  const r = rep(fixed('P9001', 'DEACON', 2), 1); const o = rep(fixed('P9001', 'DEACON', 1), 2);
  check('目標、未達標原因照樣列出', r.rows[0].targetCount === 2 && /^未達標：/.test(r.rows[0].gapText) && /上一季 不看（固定次數）　偏好 固定約 2 次　今季目標 2 次/.test(r.lines.join('\n')), J(r));
  check('多過目標：寫明先排其他人、沒有人可以做才再排', /^比目標多 1 次：.*系統會先排其他當日可以做的人/.test(o.rows[0].gapText), o.rows[0].gapText);
  check('畫面：固定次數不寫上一季', gas.describeWeightBaseline_({ baseline: 5, source: 'PREV_QUARTER', label: 'x' }, '當值堂委', 2, true) === '固定次數（不看上一季）　→　今季目標 2 次');
}

console.log('=== 儲存、還原、範圍 ===');
{
  const quarter = { startDate: '2099-01-01', endDate: '2099-03-31' };
  const plan = function (change, rows, future) { return gas.planPersonPostWeightWrites_([Object.assign({ personId: 'P9001', postId: 'DEACON', adjust: 0, reason: 'r' }, change)], rows, quarter, future); };
  const have = [{ sheetRow: 3, weightId: 'W1', personId: 'P9001', postId: 'DEACON', adjust: 0, targetCount: 2, effectiveFrom: '', effectiveTo: '', active: true }];
  const a = plan({ targetCount: 1 }, [], false).adds[0];
  check('只限這一季：寫 TargetCount、Adjust=0、有結束日', a.targetCount === 1 && a.adjust === 0 && a.effectiveTo === '2099-03-31', J(a));
  const f = plan({ targetCount: 3 }, have, true);
  check('之後各季都用：解除舊行再加長期行', f.releases.length === 1 && f.releases[0].wasTargetCount === 2 && f.adds.length === 1 && f.adds[0].targetCount === 3 && f.adds[0].effectiveTo === '', J(f));
  check('沒有改變 ⇒ 不寫；由固定改為「少一次」、「一般」⇒ 要寫', plan({ targetCount: 2 }, have, false).skipped === 1 && plan({ targetCount: 2 }, have, true).skipped === 1
    && plan({ adjust: -1 }, have, false).adds.length === 1 && plan({}, have, false).adds[0].targetCount === null);
  const back = plan({}, have, true);
  check('還原為一般（以後）⇒ 只解除，不加行', back.releases.length === 1 && back.adds.length === 0, J(back));
}

{
  const saved = []; const audits = []; let ensured = 0;
  const Q = gas.COLUMNS.QUARTERS;
  gas.assertWebAppRequestAllowed_ = function () {};
  gas.getConfig_ = function (k, d) { return d; };
  gas.findQuarterRowInfo_ = function () { const v = {}; v[Q.START_DATE] = '2099-01-01'; v[Q.END_DATE] = '2099-03-31'; return { values: v }; };
  gas.buildQuarterLabel_ = function (id) { return id; };
  gas.buildPersonNameIndex_ = function () { return {}; };
  gas.readPosts_ = function () { return []; };
  gas.buildThreePartMessage_ = function (a, b, c) { return [a, b].concat(c).join('；'); };
  gas.Session = { getActiveUser: function () { return { getEmail: function () { return ''; } }; } };
  gas.nowTimestamp_ = gas.compactTimestamp_ = function () { return '20990101'; };
  gas.openSheetForEdit_ = function () { return { sheet: {}, headers: [] }; };
  gas.ensureWeightTargetColumn_ = function () { ensured++; return true; };
  gas.appendRowFields_ = function (s, h, r) { saved.push(r); };
  gas.writeZone3Audit_ = function (e) { audits.push(e); };
  gas.readOptionalSheet_ = function () { return []; };
  const save = function (change) { return gas.apiSavePersonPostWeightBatch([Object.assign({ personId: 'P9001', postId: 'DEACON', adjust: 0, reason: 'r' }, change)], { quarterId: 'Q', applyToFuture: true }); };
  save({ adjust: 1, targetCount: '' });
  check('一般的偏好照舊儲存：TargetCount 留空，不會加欄', saved.length === 1 && saved[0][W.ADJUST] === 1 && saved[0][W.TARGET_COUNT] === '' && ensured === 0, J(saved));
  save({ targetCount: 2 });
  check('固定次數寫入 TargetCount 欄（未有就先補欄），AuditLog 寫明', saved.length === 2 && saved[1][W.TARGET_COUNT] === 2 && saved[1][W.ADJUST] === 0 && ensured === 1
    && /^TargetCount=2（/.test(audits[1].newValue), J([saved[1], audits[1]]));
  const bad = save({ targetCount: 9 });
  check('超出範圍 ⇒ 甚麼都不儲存', bad.ok === false && saved.length === 2, J(bad));
}

console.log('=== 工作表 ===');
{
  const sc = buildUnavailableScene({});
  const g = sc.gas; const S = g.SHEETS.PERSON_POST_WEIGHT;
  const oldSheet = sc.ss.getSheetByName(S); if (oldSheet) sc.ss.deleteSheet(oldSheet);
  check('未建立工作表 ⇒ 不加欄、不報錯', g.isWeightTargetColumnMissing_() === false && g.ensureWeightTargetColumn_() === false);
  const keys = g.getPersonPostWeightHeaderKeys_();
  check('新欄在最後，標題與鍵數目一致', keys[keys.length - 1] === 'TargetCount' && keys.length === g.PERSON_POST_WEIGHT_HEADERS_TC.length);
  const sh = sc.ss.insertSheet(S);
  const oldKeys = keys.slice(0, -1);
  sh.getRange(1, 1, 1, oldKeys.length).setValues([g.PERSON_POST_WEIGHT_HEADERS_TC.slice(0, -1)]);
  sh.getRange(2, 1, 1, oldKeys.length).setValues([oldKeys]);
  sh.getRange(3, 1, 1, oldKeys.length).setValues([['W1', 'P9701', 'CHAIR', 1, 'r', '', '', 'TRUE', '', '']]);
  const before = J(sh.getRange(1, 1, 3, oldKeys.length).getValues());
  const read = g.readActivePersonPostWeights_('2099-01-01', sc.TZ, { prev: null, historicalByKey: {}, pastQuarterCount: 0 });
  check('舊工作表（沒有這一欄）照樣讀得到', read.rows.length === 1 && read.rows[0].target === 1, J(read));
  check('補欄一次，再按不會重複', g.isWeightTargetColumnMissing_() === true && g.ensureWeightTargetColumn_() === true && g.ensureWeightTargetColumn_() === false
    && sh.getLastColumn() === keys.length && sh.getRange(2, keys.length).getValue() === 'TargetCount');
  check('原有內容不變，新欄沒有填任何人', J(sh.getRange(1, 1, 3, oldKeys.length).getValues()) === before && String(sh.getRange(3, keys.length).getValue()) === '');
}

console.log('=== 畫面 ===');
(async function () {
  const ui = loadUiScripts(['Script.html', 'ScriptZone1.html', 'ScriptZone2.html', 'ScriptZone3.html', 'ScriptZone4.html', 'ScriptMainFlow.html', 'ScriptSendPaper.html',
    'ScriptSuggestion.html', 'ScriptRollback.html']);
  vm.runInContext("currentQuarterId = '2099T1'; runAction = async function (l, fn) { await fn(); }; getDashboard = async function () { return { latestVersion: null }; };", ui);
  const calls = [];
  const person = { personId: 'P9701', nameTC: '假甲', adjust: 0, targetCount: 5, scope: 'QUARTER', scopeText: '只限這一季', reason: 'r', baselineText: 'b', thisQuarterCount: null, gapText: '', quarterLoad: null };
  ui.callServerMutating = async function (name) { calls.push({ name: name, args: Array.prototype.slice.call(arguments, 1) }); return { ok: true, added: 1, released: 0, scopeText: 'x' }; };
  ui.callServer = async function () { return { loadAvailable: true, invalid: [], quarterId: '2099T1', quarterLabel: '2099年1-3月', choices: gas.PERSON_POST_WEIGHT_CHOICES,
    posts: [{ postId: 'CHAIR', postNameTC: '主席', people: [person] }] }; };
  const tick = async function () { for (let i = 0; i < 8; i++) await new Promise(function (r) { setImmediate(r); }); };
  await ui.openWeights(); await tick();
  vm.runInContext("weightPostFilter = 'CHAIR'; renderWeights();", ui); await tick();
  const body = ui.document.getElementById('modalBody');
  const options = body.flatten().filter(function (n) { return n.tagName === 'OPTION' && /次/.test(n.textContent); });
  const label = options.map(function (n) { return n.textContent; });
  check('選項有「固定約 1／2／3 次」，舊選項名稱不變', ['多兩次', '多一次', '少一次', '少兩次', '固定約 1 次', '固定約 2 次', '固定約 3 次'].every(function (t) { return label.indexOf(t) !== -1; }), J(label));
  check('工作表填了 5 次 ⇒ 顯示「固定約 5 次」並已選取，寫明生效中', options.some(function (n) { return n.textContent === '固定約 5 次' && n.selected; }) && /目前生效中（只限這一季）/.test(body.textContent));
  const sel = body.flatten().filter(function (n) { return n.tagName === 'SELECT'; }).slice(-1)[0];
  sel.value = 'T2'; sel.fire('change');
  check('選「固定約 2 次」⇒ 算新增', J(vm.runInContext('weightChanges', ui)) === '{"P9701|CHAIR":{"adjust":0,"reason":"r","targetCount":2}}', J(vm.runInContext('weightChanges', ui)));
  ui.confirmWeightBatch(); await tick();
  check('確認畫面寫「→ 固定約 2 次」', /主席　→ 固定約 2 次/.test(body.textContent), body.textContent);
  ui.document.getElementById('modalActions').flatten().filter(function (n) { return n.tagName === 'BUTTON' && n.textContent === '確定儲存'; })[0].fire('click'); await tick();
  check('儲存時傳 targetCount', calls.length === 1 && calls[0].args[0][0].targetCount === 2 && calls[0].args[0][0].adjust === 0, J(calls));
  console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
  process.exit(failed === 0 ? 0 : 1);
})();
