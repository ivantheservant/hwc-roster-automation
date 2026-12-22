// 第一百一十八輪批次 ZE 組：影音組合與詩班獻詩日；系統自動生成的第 0 版用〔檢查我的改動〕同一套檢查，要是 0 個「一定要遵守」的違反。
// 執行方式：node tests/round118_ze_team_choir.test.js（資料全部虛構）
const { loadGasSource, FILES_FOR_GENERATOR } = require('./helpers/gas_loader');
const D = require('./helpers/round118_data');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(detail).slice(0, 900)));
  if (!ok) failed++;
}
const J = JSON.stringify;
const gas = loadGasSource(FILES_FOR_GENERATOR.concat(['RuleExtrasCheck.gs']));
const T = gas.COLUMNS.POST_TEAMS;
const A1 = 'P9001'; const B1 = 'P9009';

/** 影音組合：A1（堂委）做音響＋錄影（組合週以外不可以），B1（主席名單上的人）做 PPT（盡量避免）；PPT 和主席同日不可以兼任。 */
function teamCtx(seed, change) {
  const c = D.contextOf(gas, { randomSeed: seed });
  c.teams = gas.normalizePostTeams_([
    { [T.TEAM_ID]: 'AV', [T.PERSON_ID]: A1, [T.POST_IDS]: 'AUDIO,VIDEO', [T.PER_MONTH]: 1, [T.OUTSIDE_TEAM_LEVEL]: 'HARD' },
    { [T.TEAM_ID]: 'AV', [T.PERSON_ID]: B1, [T.POST_IDS]: 'PPT', [T.PER_MONTH]: 1, [T.OUTSIDE_TEAM_LEVEL]: 'SOFT' }]);
  ['CHAIR', 'PPT'].forEach(function (id) { gas.findPost_(c.posts, id).mutexGroup = 'TEST_FRONT'; });
  [['AUDIO', A1], ['VIDEO', A1], ['PPT', B1]].forEach(function (x) {
    if (c.eligibility.byPost[x[0]].indexOf(x[1]) === -1) { c.eligibility.byPost[x[0]].push(x[1]); (c.eligibility.byPerson[x[1]] = c.eligibility.byPerson[x[1]] || []).push(x[0]); }
  });
  c.choirGroupPostId = 'CHOIR';
  c.eligibility.byPost.CHOIR = [B1];
  c.choirSundayAllowed = {};
  c.backingSingers = [];
  c.worshipPostId = 'WORSHIP';
  if (change) change(c);
  c.quotaByPerson = gas.computePersonQuotas_(c.eligibility, c.peopleById, c.serviceDates, c.posts, c.rules, c.maxPerQuarterDefault);
  return c;
}
const hardOf = function (r, c) { return gas.findStateViolations_(D.stateOf(r.assignments), c).filter(function (v) { return v.severity === 'HARD'; }); };
const monthOf = function (c, i) { return c.serviceDates.map(function (d) { return d.serviceDate.slice(0, 7); }).filter(function (m, k, a) { return a.indexOf(m) === k; })[i]; };
const datesIn = function (c, m) { return c.serviceDates.filter(function (d) { return d.serviceDate.slice(0, 7) === m; }); };

console.log('=== 詩班獻詩日不做組合週 ===');
{
  // 第三個月只剩獻詩日全組有空
  const onlyChoirLeft = function (c) {
    const days = datesIn(c, monthOf(c, 2));
    days.forEach(function (d, i) {
      if (i === days.length - 1) d.choirSinging = true;
      else c.unavailable = c.unavailable.concat(D.M.buildUnavailable([A1], d.serviceDate, d.serviceDate));
    });
  };
  const c = teamCtx(1, onlyChoirLeft);
  const m = monthOf(c, 2);
  const plan = gas.planTeamWeeks_(c);
  check('當月只剩獻詩日 ⇒ 該月沒有組合週，原因是詩班獻詩', plan.missing.AV.join() === m && plan.missingDetail.AV[0].reasons.CHOIR === 1, J(plan));
  const line = gas.describeTeamWeekGaps_(plan)[0];
  check('提示寫「詩班獻詩 1 個主日」', /詩班獻詩 1 個主日/.test(line), line);
  const ok = gas.planTeamWeeks_(teamCtx(1, function (x) { onlyChoirLeft(x); x.choirSundayAllowed = { [B1 + ':PPT']: true }; }));
  check('CHOIR_SUNDAY_ALLOWED 列了的照舊可以', ok.missing.AV.length === 0, J(ok));
  const off = gas.planTeamWeeks_(teamCtx(1, function (x) { onlyChoirLeft(x); x.rules.SEMI_CHOIR_SUNDAY = { RuleID: 'SEMI_CHOIR_SUNDAY', Level: 'SEMI_HARD', Enabled: false }; }));
  check('關閉詩班獻詩規則 ⇒ 沒有影響', off.missing.AV.length === 0, J(off));
  const r = gas.buildRoster_(teamCtx(1, onlyChoirLeft));
  const last = c.serviceDates[c.serviceDates.length - 1].serviceDate;
  check('獻詩日沒有派詩班成員做組合崗位，亦沒有派另一位成員', !r.assignments.some(function (a) {
    return a.serviceDate === last && ((a.personId === B1 && a.postId === 'PPT') || (a.personId === A1 && (a.postId === 'AUDIO' || a.postId === 'VIDEO')));
  }) && hardOf(r, c).length === 0);
}

console.log('=== 組合週先保留組合崗位 ===');
{
  let kept = 0; let cancelled = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const c = teamCtx(seed);
    const planned = gas.planTeamWeeks_(c).byTeam.AV.length;
    const r = gas.buildRoster_(c);
    kept += r.teamPlan.byTeam.AV.length;
    cancelled += planned - r.teamPlan.byTeam.AV.length;
  }
  check('人手足夠時，組合週不會因為成員做了主席而取消（8 個 seed）', cancelled === 0 && kept === 24, J([kept, cancelled]));
}

console.log('=== 做不到全組服侍 ⇒ 取消並重排 ===');
{
  // 主席名單只有 B1 ⇒ 每週都要他做主席，所以永遠做不到 PPT
  const onlyB1Chair = function (c) { c.eligibility.byPost.CHAIR = [B1]; };
  const c = teamCtx(3, onlyB1Chair);
  const r = gas.buildRoster_(c);
  check('三個月都取消，寫入提示', r.teamPlan.byTeam.AV.length === 0 && r.teamPlan.missing.AV.length === 3
    && gas.describeTeamWeekGaps_(r.teamPlan).every(function (x) { return /原定的組合週有成員排不到組合崗位 1 個主日/.test(x); }), J(r.teamPlan));
  check('重排之後沒有派「組合週以外不可以做」的成員', !r.assignments.some(function (a) { return a.personId === A1 && (a.postId === 'AUDIO' || a.postId === 'VIDEO'); })
    && hardOf(r, c).length === 0, J(hardOf(r, c).slice(0, 2)));
  const count = c.serviceDates.length * c.posts.reduce(function (n, p) { return n + p.slotCount; }, 0);
  const keys = {};
  r.assignments.forEach(function (a) { keys[gas.cellKey_(a.serviceDate, a.postId, a.slotIndex)] = true; });
  check('重排沒有重複或漏掉格', r.assignments.length === count && Object.keys(keys).length === count, J([r.assignments.length, count]));
  const over = {};
  r.assignments.forEach(function (a) { if (a.personId) over[a.personId] = (over[a.personId] || 0) + 1; });
  check('同一個 seed 結果可重現', J(gas.buildRoster_(teamCtx(3, onlyB1Chair)).assignments) === J(r.assignments));
}

console.log('=== 補空格不可以換來「一定要遵守」的違反 ===');
{
  const c = teamCtx(1);
  const d = c.serviceDates[0].serviceDate;
  const cell = function (postId, personId) { return { serviceDate: d, postId: postId, slotIndex: 1, personId: personId }; };
  check('一項盡量避免的換一項一定要遵守的 ⇒ 不接受', gas.teamAndSingerNotWorse_(c, [cell('PPT', B1)], [cell('AUDIO', A1)]) === false
    && gas.teamAndSingerNotWorse_(c, [cell('AUDIO', A1)], [cell('PPT', B1)]) === true);
}

console.log('=== 通用：第 0 版 0 個「一定要遵守」的違反（多 seed、多種情況）===');
{
  const cases = {
    '有獻詩日、1 月兩位堂委不能服侍': function (c) { [2, 6, 11].forEach(function (i) { c.serviceDates[i].choirSinging = true; }); },
    '合堂主日': function (c) { c.serviceDates[4].combinedKind = 'COMBINED'; c.serviceDates[4].noAutoPostIds = ['CHAIR', 'ANNOUNCE']; },
    '主席名單只有 3 人（人手緊張）': function (c) { c.eligibility.byPost.CHAIR = [B1, A1, 'P9010']; },
    '協唱': function (c) { c.backingSingers = [{ leaderId: c.eligibility.byPost.WORSHIP[0], singerId: B1, singerName: '', level: 'HARD' }]; }
  };
  Object.keys(cases).forEach(function (name) {
    const bad = [];
    [11, 12, 13, 14, 15].forEach(function (seed) {
      const c = teamCtx(seed, cases[name]);
      hardOf(gas.buildRoster_(c), c).forEach(function (v) { bad.push([seed, v.serviceDate, v.postId, v.ruleId]); });
    });
    check(name + '：5 個 seed 共 0 項', bad.length === 0, bad.length + ' ' + J(bad.slice(0, 4)));
  });
}

console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
process.exit(failed === 0 ? 0 : 1);
