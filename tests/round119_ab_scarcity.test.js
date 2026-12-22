// 第一百一十九輪批次 AB 組：平均分配顧及之後還有沒有機會（Config SCORE_POST_SCARCITY）。
// 執行方式：node tests/round119_ab_scarcity.test.js（資料全部虛構）
const { loadGasSource, FILES_FOR_GENERATOR } = require('./helpers/gas_loader');
const D = require('./helpers/round118_data');
const E = require('./helpers/round119_data');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(detail).slice(0, 900)));
  if (!ok) failed++;
}
const J = JSON.stringify;
const gas = loadGasSource(FILES_FOR_GENERATOR.concat(['MultiRun.gs', 'Tune.gs', 'Verify.gs']));
const lateOf = function (seed, o) { return E.lateContextOf(gas, seed, o); };
const run = function (c) { return gas.buildRoster_(c).assignments; };
const withStrength = function (c, scarcity, spread) {
  c.scoreWeights = Object.assign({}, c.scoreWeights, { postScarcity: scarcity }, spread === undefined ? {} : { postSpread: spread });
  return c;
};
const statOf = function (c, rows, postId) { return gas.postSpreadStats_(c, rows).filter(function (s) { return s.postId === postId; })[0]; };
const cell = function (d, postId, personId) { return { serviceDate: d, postId: postId, slotIndex: 1, personId: personId }; };
const SEEDS = [1, 2, 3, 4, 5, 6];

console.log('=== 生成：有人只有季初可以做 ===');
{
  const bad = []; let oldBad = 0;
  SEEDS.forEach(function (seed) {
    const c = lateOf(seed); const rows = run(c);
    const chair = statOf(c, rows, 'CHAIR'); const deacon = statOf(c, rows, 'DEACON');
    const v = gas.findStateViolations_(D.stateOf(rows), c);
    if (chair.max !== 1 || deacon.max > 2 || chair.uneven || deacon.uneven || v.length > 0
      || gas.summariseBlankAssignments_(rows).genuineGapCount > 0) bad.push([seed, chair, deacon, v.length]);
    const c0 = withStrength(lateOf(seed), 0); const rows0 = run(c0);
    if (statOf(c0, rows0, 'CHAIR').uneven || statOf(c0, rows0, 'DEACON').uneven) oldBad++;
  });
  check('主席 12 個主日由 12 人各做一次，當值最多 2 次；沒有「有人 2 次而有人 0 次」；沒有違反、沒有留空', bad.length === 0, J(bad.slice(0, 3)));
  check('不用這個加分 ⇒ 會出現「有人 2 次而有人 0 次」（證明是它的作用）', oldBad >= 3, oldBad);
  check('同一個 seed 結果可重現', J(run(lateOf(3))) === J(run(lateOf(3))));
}

console.log('=== 關閉、生效日期 ===');
{
  const OLD = [2605042365, 2387198582, 2780744404, 3826694771];   // 第一百一十八輪的程式用同一份資料排出來的結果
  const now = [1, 2, 3, 4].map(function (s) { return E.fingerprint(run(withStrength(lateOf(s), 0))); });
  check('SCORE_POST_SCARCITY＝0 ⇒ 逐格與之前的結果相同', J(now) === J(OLD), J(now));
  check('SCORE_POST_SPREAD＝0 ⇒ 稀缺加分亦不生效', J(run(withStrength(lateOf(1), 300, 0))) === J(run(withStrength(lateOf(1), 0, 0)))
    && gas.postScarcityStrength_({ scoreWeights: { postSpread: 0, postScarcity: 300 } }) === 0);
  const old = { startDate: '2026-10-04' };
  check('主日早於生效日期 ⇒ 沒有影響', J(run(withStrength(lateOf(2, old), 300))) === J(run(withStrength(lateOf(2, old), 0))));
  check('Config 由 SCORE_POST_SCARCITY 讀取，預設 300，有上限', gas.readScoreWeights_({ SCORE_POST_SCARCITY: 70 }).postScarcity === 70
    && gas.readScoreWeights_({}).postScarcity === 300 && gas.postScarcityStrength_({ scoreWeights: { postScarcity: 9999 } }) === gas.POST_SCARCITY_CAP
    && gas.POST_SCARCITY_CAP + gas.TEAM_WEEK_RESERVE_PENALTY < gas.RULE_LEVEL_PENALTY.SEMI_HARD);
}

console.log('=== 之後仍然可以做的主日 ===');
{
  const c = lateOf(1);
  const ds = c.serviceDates; const last = ds.length - 1;
  const at = function (i) { return ds[i].serviceDate; };
  const bonus = function (i, id, counts, cells) { return gas.postSpreadScarcity_(c, at(i), 'CHAIR', [id], counts || {}, cells || [])[id]; };
  check('加分＝300 ÷（1＋之後可以做的主日數）；最後一個主日合堂不計', bonus(0, 'P9011') === 300 / 12 && bonus(2, 'P9012') === 300 && bonus(3, 'P9010') === 150,
    J([bonus(0, 'P9011'), bonus(2, 'P9012'), bonus(3, 'P9010')]));
  check('最後一個主日 ⇒ 全數加分', bonus(last, 'P9011') === 300, bonus(last, 'P9011'));
  check('做過 ⇒ 沒有加分', bonus(3, 'P9010', { P9010: 1 }) === undefined);
  check('報告跟主席走 ⇒ 沒有加分', J(gas.postSpreadScarcity_(c, at(3), 'ANNOUNCE', ['P9001'], {}, [])) === '{}');
  c.preAssignments = {}; c.sameDayExclusivePostIds = ['WORSHIP', 'PIANO'];
  c.preAssignments[gas.cellKey_(at(4), 'WORSHIP', 1)] = cell(at(4), 'WORSHIP', 'P9010');
  check('已預先安排領詩的主日不計', bonus(3, 'P9010') === 300, bonus(3, 'P9010'));
  c.preAssignments = {};
  check('〔請系統幫我調整〕：職事表已填領詩的主日亦不計', bonus(3, 'P9010', {}, [cell(at(4), 'WORSHIP', 'P9010')]) === 300);
  c.choirGroupPostId = 'CHOIR'; c.eligibility.byPost.CHOIR = ['P9010']; ds[4].choirSinging = true;
  check('詩班獻詩日，詩班成員不計', bonus(3, 'P9010') === 300);
  c.choirSundayAllowed = { 'P9010:CHAIR': true };
  check('詩班獻詩日有例外的人照計', bonus(3, 'P9010') === 150);
  ds[4].choirSinging = false;
  c.specialByDate = {}; c.specialByDate[at(4)] = { skipPostIds: ['CHAIR'], lockPostIds: [] };
  check('特別主日不設主席的主日不計', bonus(3, 'P9010') === 300);
  c.specialByDate = {};
  c.personPostExclusions = [{ personId: 'P9011', postId: 'CHAIR', effectiveFrom: at(1), effectiveTo: '' }];
  check('暫時不做這個崗位的主日不計', bonus(0, 'P9011') === 300, bonus(0, 'P9011'));
}

console.log('=== 規則及偏好優先 ===');
{
  const c = lateOf(1);
  const state = function (extra) {
    return { context: Object.assign({}, c, extra || {}), post: gas.findPost_(c.posts, 'CHAIR'), serviceDate: c.serviceDates[4], weekByPost: {},
      assignments: [cell(c.serviceDates[0].serviceDate, 'CHAIR', 'P9002')], postCount: { 'P9002|CHAIR': 1 } };
  };
  const semi = [{ ruleId: 'X', level: 'SEMI_HARD' }];
  const spreadOf = function (list, extra) { gas.applyPostSpread_(list, state(extra)); return list.map(function (x) { return x.spread; }); };
  const P = function (id, o) { return Object.assign({ personId: id, hasHard: false, violations: [] }, o || {}); };
  check('違反硬規則、準硬規則的人不加分', J(spreadOf([P('P9010', { hasHard: true }), P('P9010', { violations: semi }), P('P9002')])) === J([0, 0, 200]),
    J(spreadOf([P('P9010', { hasHard: true }), P('P9010', { violations: semi }), P('P9002')])));
  check('可以選的人全部違反準硬規則 ⇒ 他們之間照樣先排機會少的人', spreadOf([P('P9010', { violations: semi }), P('P9011', { violations: semi })])[0] === -300);
  const pref = function (id, target) { const k = {}; k[id + '|CHAIR'] = { target: target, adjust: -1 }; return { personPostWeights: { byKey: k } }; };
  check('偏好已達目標（0 次）⇒ 不加分', spreadOf([P('P9010'), P('P9011')], pref('P9010', 0))[0] === 0);
  const s = spreadOf([P('P9002'), P('P9010')], pref('P9002', 3));
  check('偏好未達目標 ⇒ 不會被機會少的人壓後', s[0] === s[1] && s[1] === -300, J(s));
  // 準硬規則：機會少的人不會因加分而勝過沒有違反的人
  const away = lateOf(2); const dates = away.serviceDates.map(function (x) { return x.serviceDate; });
  away.choirGroupPostId = 'CHOIR'; away.eligibility.byPost.CHOIR = ['P9012']; [0, 1, 2].forEach(function (i) { away.serviceDates[i].choirSinging = true; });
  const rows = run(away);
  check('只剩詩班獻詩日可以做的人 ⇒ 仍然不排（有其他人）', rows.filter(function (a) { return a.personId === 'P9012' && dates.indexOf(a.serviceDate) < 3; }).length === 0);
}
{
  // 人手不足：主席名單只有兩人可以 ⇒ 不留空
  const c = lateOf(1);
  const all = c.eligibility.byPost.CHAIR;
  c.unavailable = D.M.buildUnavailable(all.slice(2), c.serviceDates[0].serviceDate, c.serviceDates[12].serviceDate);
  const chair = run(c).filter(function (a) { return a.postId === 'CHAIR' && a.serviceDate !== c.serviceDates[12].serviceDate; });
  check('人手不足 ⇒ 照樣再排，不留空', chair.length === 12 && chair.every(function (a) { return !!a.personId; }), J(chair.map(function (a) { return a.personId; })));
}

console.log('=== 選優、調整 ===');
{
  const base = { hardViolations: 0, spreadUneven: 0, spreadOver: 0, deviation: 9 };
  const w = function (o) { return Object.assign({}, base, o); };
  check('多次生成：「有人 0 次而有人 2 次」的版本排在後面；硬違反仍然優先', gas.isBetterCandidate_(base, w({ spreadUneven: 1, deviation: 0 }))
    && !gas.isBetterCandidate_(w({ spreadUneven: 2, deviation: 0 }), w({ spreadUneven: 1, spreadOver: 1 }))
    && !gas.isBetterCandidate_(w({ hardViolations: 1 }), w({ spreadUneven: 3 })));
  const c = lateOf(1);
  const at = function (i) { return c.serviceDates[i].serviceDate; };
  c.unavailable = c.unavailable.concat(D.M.buildUnavailable(['P9013'], at(0), at(11)));   // 只有合堂那一日可以
  const rows = [cell(at(0), 'CHAIR', 'P9002'), cell(at(5), 'CHAIR', 'P9002')];
  const s = statOf(c, rows, 'CHAIR');
  check('整季不能服侍、只有合堂日可以的人不算 0 次', s.noChance.join() === 'P9013' && s.unused.indexOf('P9013') === -1 && s.uneven === 11, J(s));
  c.personPostWeights = { byKey: { 'P9002|CHAIR': { target: 2, adjust: 1 }, 'P9011|CHAIR': { target: 0, adjust: -1 } } };
  check('偏好要做 2 次的人做 2 次 ⇒ 不算不平均', statOf(c, rows, 'CHAIR').uneven === 0);
  c.personPostWeights.byKey = { 'P9011|CHAIR': { target: 0, adjust: -1 } };
  check('偏好 0 次的人不算不平均', statOf(c, rows, 'CHAIR').uneven === 10);
  const q = gas.evaluateRosterQuality_(c, { assignments: rows, warnings: [] }, null, gas.readTuneBaseline_(c.rules));
  check('量度用同一個數字', q.spreadUneven === 10, q.spreadUneven);

  const c2 = lateOf(1);
  const v = cell(at(3), 'CHAIR', '');
  const order = function (ctx) { return gas.rankReplacementCandidates_(['P9002', 'P9004', 'P9010'], v, [v, cell(at(0), 'CHAIR', 'P9002')], ctx).order; };
  check('〔請系統幫我調整〕：先考慮未做過而之後機會少的人，做過的排最後', J(order(c2)) === J(['P9010', 'P9004', 'P9002']), J(order(c2)));
  check('強度 0 ⇒ 次序照舊', J(order(withStrength(lateOf(1), 0))) === J(['P9004', 'P9010', 'P9002']));
}

console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
process.exit(failed === 0 ? 0 : 1);
