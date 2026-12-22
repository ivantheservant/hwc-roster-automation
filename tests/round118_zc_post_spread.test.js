// 第一百一十八輪批次 ZC 組：同一季平均分配（SOFT_POST_SPREAD）——主席、當值、報告，做兩次之前每人盡量先做一次。
// 執行方式：node tests/round118_zc_post_spread.test.js（資料全部虛構）
const { loadGasSource, FILES_FOR_GENERATOR } = require('./helpers/gas_loader');
const D = require('./helpers/round118_data');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(detail).slice(0, 900)));
  if (!ok) failed++;
}
const J = JSON.stringify;
const gas = loadGasSource(FILES_FOR_GENERATOR.concat(['MultiRun.gs', 'RuleReview.gs']));
const OFF = { SOFT_POST_SPREAD: { Enabled: false } };
const ctxOf = function (seed, o) { return D.contextOf(gas, Object.assign({ randomSeed: seed, scoreTieEpsilon: 3 }, o || {})); };
const run = function (c) { return gas.buildRoster_(c).assignments; };
const timesOf = function (rows, postId) {
  const n = {};
  rows.forEach(function (a) { if (a.postId === postId && a.personId) n[a.personId] = (n[a.personId] || 0) + 1; });
  return n;
};
const maxOf = function (n) { return Math.max.apply(null, Object.keys(n).map(function (k) { return n[k]; })); };
const countOf = function (rows, c) {
  const v = gas.findStateViolations_(D.stateOf(rows), c);
  return { hard: v.filter(function (x) { return x.severity === 'HARD'; }).length, all: v.length, gap: gas.summariseBlankAssignments_(rows).genuineGapCount };
};

console.log('=== 生成（仿 2027T1，8 個 seed）===');
{
  const bad = []; let offMax = 0;
  [1, 2, 3, 4, 5, 6, 7, 8].forEach(function (seed) {
    const c = ctxOf(seed); const rows = run(c); const k = countOf(rows, c);
    ['CHAIR', 'DEACON'].forEach(function (p) {
      const n = timesOf(rows, p);
      if (maxOf(n) > 2 || Object.keys(n).length !== c.eligibility.byPost[p].length) bad.push([seed, p, n]);
    });
    const c0 = ctxOf(seed, { ruleOverrides: OFF }); const rows0 = run(c0); const k0 = countOf(rows0, c0);
    offMax = Math.max(offMax, maxOf(timesOf(rows0, 'DEACON')));
    if (k.hard > 0 || k.all > k0.all || k.gap > k0.gap) bad.push([seed, k, k0]);
  });
  check('主席、當值每人最多 2 次，名單上每人都有排到；違反、空格沒有變多', bad.length === 0, J(bad.slice(0, 4)));
  check('關掉規則 ⇒ 仍有人做到 3 次或以上（證明是這條規則的作用）', offMax >= 3, offMax);
  check('同一個 seed 結果可重現', J(run(ctxOf(4))) === J(run(ctxOf(4))));
}

console.log('=== 生效日期、關閉、強度 ===');
{
  const old = { startDate: '2026-10-04', janAway: false };
  check('主日早於生效日期 ⇒ 結果和關掉規則逐格相同', J(run(ctxOf(1, old))) === J(run(ctxOf(1, Object.assign({ ruleOverrides: OFF }, old)))));
  const late = { ruleOverrides: { SOFT_POST_SPREAD: Object.assign({ Enabled: true }, D.params({ effectiveFrom: '2100-01-01' })) } };
  check('ParamJSON 可以改生效日期', J(run(ctxOf(1, late))) === J(run(ctxOf(1, { ruleOverrides: OFF }))));
  const zero = ctxOf(1); zero.scoreWeights.postSpread = 0;
  check('Config 強度 0 ⇒ 等於沒有這條規則', J(run(zero)) === J(run(ctxOf(1, { ruleOverrides: OFF }))));
  const only = ctxOf(1, { ruleOverrides: { SOFT_POST_SPREAD: { Enabled: true, ScopePostIDs: 'DEACON' } } });
  const n = run(only);
  check('ScopePostIDs 決定崗位（只填當值）', maxOf(timesOf(n, 'DEACON')) <= 2 && maxOf(timesOf(n, 'CHAIR')) >= 3, J([timesOf(n, 'DEACON'), timesOf(n, 'CHAIR')]));
  check('Config 強度由 SCORE_POST_SPREAD 讀取', gas.readScoreWeights_({ SCORE_POST_SPREAD: 77 }).postSpread === 77
    && gas.readScoreWeights_({}).postSpread === gas.SCORE_DEFAULTS.POST_SPREAD);
}

console.log('=== 報告 ===');
const ctx = ctxOf(1);
const d0 = ctx.serviceDates[0].serviceDate; const d1 = ctx.serviceDates[1].serviceDate; const d2 = ctx.serviceDates[2].serviceDate;
const cell = function (d, postId, personId) { return { serviceDate: d, postId: postId, slotIndex: 1, personId: personId }; };
{
  check('主席有報告身分 ⇒ 不比較；沒有 ⇒ 比較；主席空白 ⇒ 不比較', !gas.isPostSpreadCompared_(ctx, d0, 'ANNOUNCE', ['P9001'])
    && gas.isPostSpreadCompared_(ctx, d0, 'ANNOUNCE', ['P9009']) && !gas.isPostSpreadCompared_(ctx, d0, 'ANNOUNCE', []));
  const n = gas.countPostSpread_(ctx, [cell(d0, 'CHAIR', 'P9001'), cell(d0, 'ANNOUNCE', 'P9001'), cell(d1, 'CHAIR', 'P9009'), cell(d1, 'ANNOUNCE', 'P9001')], 'ANNOUNCE');
  check('報告跟主席的日子不計次數', J(n) === J({ P9001: 1 }), J(n));
}

console.log('=== 扣分 ===');
{
  const scored = function () { return ['P9001', 'P9002', 'P9003', 'P9004'].map(function (id) { return { personId: id, hasHard: id === 'P9004' }; }); };
  const rows = [];
  ctx.serviceDates.slice(0, 6).forEach(function (d) { rows.push(cell(d.serviceDate, 'DEACON', 'P9001')); });
  rows.push(cell(ctx.serviceDates[6].serviceDate, 'DEACON', 'P9002'));
  const stateOf = function (extra) {
    // 第一百一十九輪：這裏只核對做得多的扣分，稀缺加分（SCORE_POST_SCARCITY）另有 round119_ab_scarcity 測試
    return { context: Object.assign({}, ctx, { scoreWeights: Object.assign({}, ctx.scoreWeights, { postScarcity: 0 }) }, extra || {}), post: gas.findPost_(ctx.posts, 'DEACON'), serviceDate: ctx.serviceDates[8], weekByPost: {}, assignments: rows,
      postCount: { 'P9001|DEACON': 6, 'P9002|DEACON': 1 } };
  };
  const s = scored(); gas.applyPostSpread_(s, stateOf());
  check('做得愈多扣愈多，有上限而且小於準硬規則；不可以做的人不計', s[2].spread === 0 && s[1].spread === 200 && s[0].spread === 450 && s[3].spread === 0
    && gas.POST_SPREAD_PENALTY_CAP + Math.max(gas.TEAM_WEEK_RESERVE_PENALTY, gas.CHAIR_ANNOUNCE_GAP_PENALTY) < gas.RULE_LEVEL_PENALTY.SEMI_HARD, J(s));
  const p = scored(); gas.applyPostSpread_(p, stateOf({ personPostWeights: { byKey: { 'P9001|DEACON': { target: 8, adjust: 2 }, 'P9002|DEACON': { target: 1, adjust: 1 } } } }));
  check('排表偏好未達目標 ⇒ 不扣分（優先於平均）；已達目標 ⇒ 照平均', p[0].spread === 0 && p[1].spread === 200, J(p));
}
{
  // 除了一人之外，當值名單全季不能服侍 ⇒ 仍然派他，不會因為平均而留空
  const c = ctxOf(1, { janAway: false });
  const last = c.serviceDates[c.serviceDates.length - 1].serviceDate;
  c.unavailable = D.M.buildUnavailable(D.HOLDERS.slice(1), c.serviceDates[0].serviceDate, last, ['DEACON']);
  gas.findPost_(c.posts, 'DEACON').allowConsecutive = 'ALLOW';
  const n = timesOf(run(c), 'DEACON');
  const c0 = ctxOf(1, { janAway: false, ruleOverrides: OFF }); c0.unavailable = c.unavailable; gas.findPost_(c0.posts, 'DEACON').allowConsecutive = 'ALLOW';
  check('只有一人可以做 ⇒ 照派，次數和關掉規則一樣', n.P9001 >= 8 && J(n) === J(timesOf(run(c0), 'DEACON')), J(n));
}

console.log('=== 調整、多次生成選優、說明 ===');
{
  const st = [cell(d0, 'DEACON', 'P9001'), cell(d1, 'DEACON', 'P9001'), cell(d2, 'DEACON', '')]
    .concat(ctx.serviceDates.slice(3, 7).map(function (d) { return cell(d.serviceDate, 'SCRIPTURE', 'P9002'); }));
  const order = function (c) { return gas.rankReplacementCandidates_(['P9001', 'P9002'], cell(d2, 'DEACON', ''), st, c).order; };
  check('〔請系統幫我調整〕先考慮這個崗位做得較少的人（規則關掉 ⇒ 照全季總次數）', J(order(ctx)) === J(['P9002', 'P9001'])
    && J(order(ctxOf(1, { ruleOverrides: OFF }))) === J(['P9001', 'P9002']), J(order(ctx)));
  // 第一百一十九輪：稀缺加分設為 0，單獨核對崗位次數（兩者在這個場景會得出同一個次序）
  const noScarcity = Object.assign({}, ctx, { scoreWeights: Object.assign({}, ctx.scoreWeights, { postScarcity: 0 }) });
  check('不用稀缺加分時，仍然先考慮這個崗位做得較少的人', J(order(noScarcity)) === J(['P9002', 'P9001']), J(order(noScarcity)));
  check('多次生成：沒有硬違反的前提下，先選平均分配較好的', gas.isBetterCandidate_({ hardViolations: 0, spreadOver: 0, deviation: 9 }, { hardViolations: 0, spreadOver: 1, deviation: 1 })
    && !gas.isBetterCandidate_({ hardViolations: 1, spreadOver: 0, deviation: 0 }, { hardViolations: 0, spreadOver: 5, deviation: 9 }));
  const s = gas.postSpreadStats_(ctx, [cell(d0, 'DEACON', 'P9001'), cell(d1, 'DEACON', 'P9001'), cell(d2, 'DEACON', 'P9001')]).filter(function (x) { return x.postId === 'DEACON'; })[0];
  check('分佈：最多次數、超過 2 次的總數、整季 0 次的人', s.max === 3 && s.over === 1 && s.unused.length === 7, J(s));
  const line = gas.describePostSpreadForReview_(ctx.rules, ctx.posts);
  check('規則審閱表寫出生效日期及崗位', /由 2027-01-01 起的主日，主席、/.test(line), line);
}

console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
process.exit(failed === 0 ? 0 : 1);
