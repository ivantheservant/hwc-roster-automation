// 第一百一十八輪批次 ZA 組：報告跟主席——主席具備報告所需身分 ⇒ 報告由同一人負責；否則報告只由堂委負責。
// 執行方式：node tests/round118_za_announce_chair.test.js（資料全部虛構）
const { loadGasSource, FILES_FOR_GENERATOR } = require('./helpers/gas_loader');
const D = require('./helpers/round118_data');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(detail).slice(0, 900)));
  if (!ok) failed++;
}
const gas = loadGasSource(FILES_FOR_GENERATOR.concat(['Verify.gs', 'RuleReview.gs', 'DraftReviewReport.gs', 'SuggestionSheet.gs',
  'SoftRuleMetrics.gs', 'RoleImpact.gs', 'RequestsApply.gs']));
const J = JSON.stringify;
const ID = gas.RULE_IDS;
const SAME = 'SEMI_ANNOUNCE_SAME_AS_CHAIR';
const OTHER = 'HARD_ANNOUNCE_WHEN_CHAIR_OTHER';
const MINE = [SAME, OTHER];
const SEEDS = [1, 2, 3, 4, 5, 6];
const mineOf = function (state, ctx) { return gas.findStateViolations_(state, ctx).filter(function (v) { return MINE.indexOf(v.ruleId) !== -1; }); };
const hardOf = function (state, ctx) { return gas.findStateViolations_(state, ctx).filter(function (v) { return v.severity === 'HARD'; }); };

console.log('=== 生成 ===');
const ctx = D.contextOf(gas, { randomSeed: 1 });
const first = gas.buildRoster_(ctx);
{
  let bad = 0; let hard = 0; let blanks = 0; let sameDays = 0; let otherDays = 0;
  SEEDS.forEach(function (seed) {
    const c = D.contextOf(gas, { randomSeed: seed, scoreTieEpsilon: 3 });
    const st = D.stateOf(gas.buildRoster_(c).assignments);
    bad += mineOf(st, c).length;
    hard += hardOf(st, c).length;
    c.serviceDates.forEach(function (d) {
      const chair = D.cellOf(st, d.serviceDate, 'CHAIR').personId;
      const ann = D.cellOf(st, d.serviceDate, 'ANNOUNCE').personId;
      if (!chair || !ann) { blanks++; return; }
      if (D.HOLDERS.indexOf(chair) !== -1) { if (ann === chair) sameDays++; }
      else if (D.COMMITTEE.indexOf(ann) !== -1) otherDays++;
    });
  });
  check('多個 seed：兩條規則 0 項、一定要遵守 0 項、主席報告 0 空格', bad === 0 && hard === 0 && blanks === 0, J([bad, hard, blanks]));
  check('兩種主日都有出現：主席是堂委或執事由同一人；其他人做主席由堂委', sameDays > 0 && otherDays > 0
    && sameDays + otherDays === SEEDS.length * 13, J([sameDays, otherDays]));
}
check('同一個 seed 結果相同', J(gas.buildRoster_(D.contextOf(gas, { randomSeed: 1 })).assignments) === J(first.assignments));
{
  const off = {}; off[SAME] = { Enabled: 'FALSE' }; off[OTHER] = { Enabled: 'FALSE' };
  const early = {}; MINE.forEach(function (id) { early[id] = { Enabled: 'TRUE', ParamJSON: J({ effectiveFrom: '2100-01-01' }) }; });
  const run = function (o) { return gas.buildRoster_(D.contextOf(gas, { randomSeed: 1, ruleOverrides: o })).assignments; };
  check('關掉兩條，與「未到生效日期」結果逐格相同；而且同開着時不同', J(run(off)) === J(run(early)) && J(run(off)) !== J(first.assignments));
}
{
  // 主席名單只有一位執事及一位其他人；執事當日不可以做報告（只針對報告申報）⇒ 先考慮其他人做主席
  const c = D.contextOf(gas, { randomSeed: 1, weekCount: 1, janAway: false,
    unavailable: D.M.buildUnavailable(['P9007'], '2099-01-01', '2099-01-31', ['ANNOUNCE']) });
  c.eligibility.byPost.CHAIR = ['P9007', 'P9009'];
  c.eligibility.historicalCount.CHAIR = { P9007: 10, P9009: 1 };
  const st = D.stateOf(gas.buildRoster_(c).assignments);
  check('主席人選會令報告排不到同一人 ⇒ 先選其他人做主席', D.cellOf(st, '2099-01-04', 'CHAIR').personId === 'P9009', J(D.cellOf(st, '2099-01-04', 'CHAIR')));
  c.eligibility.byPost.CHAIR = ['P9007'];
  const only = D.stateOf(gas.buildRoster_(c).assignments);
  check('只有他可以做主席 ⇒ 照排主席；報告由另一位做，列準硬規則而不留空',
    D.cellOf(only, '2099-01-04', 'CHAIR').personId === 'P9007' && !!D.cellOf(only, '2099-01-04', 'ANNOUNCE').personId
    && J(mineOf(only, c).map(function (v) { return v.ruleId; })) === J([SAME]), J(mineOf(only, c)));
}
{
  // 其他人做主席，而當日沒有堂委可以做報告（執事有空）⇒ 留空，不違反硬規則
  const c = D.contextOf(gas, { randomSeed: 1, weekCount: 1, janAway: false,
    unavailable: D.M.buildUnavailable(D.COMMITTEE, '2099-01-01', '2099-01-31') });
  c.eligibility.byPost.CHAIR = ['P9009'];
  const st = D.stateOf(gas.buildRoster_(c).assignments);
  check('沒有堂委可以做報告 ⇒ 留空，不排執事', D.cellOf(st, '2099-01-04', 'CHAIR').personId === 'P9009'
    && !D.cellOf(st, '2099-01-04', 'ANNOUNCE').personId, J(D.cellOf(st, '2099-01-04', 'ANNOUNCE')));
}
{
  const c = D.contextOf(gas, { randomSeed: 1 });
  const pre = function (postId, personId, freeText) {
    return { serviceDate: '2099-01-11', postId: postId, slotIndex: 1, personId: personId || '', freeText: freeText || '' };
  };
  c.preAssignments = { '2099-01-11|CHAIR|1': pre('CHAIR', '', '外請講員') };
  let r = D.stateOf(gas.buildRoster_(c).assignments);
  check('預先安排了外請主席 ⇒ 報告由堂委做', D.COMMITTEE.indexOf(D.cellOf(r, '2099-01-11', 'ANNOUNCE').personId) !== -1);
  c.preAssignments = { '2099-01-11|ANNOUNCE|1': pre('ANNOUNCE', 'P9008') };
  r = D.stateOf(gas.buildRoster_(c).assignments);
  check('預先安排了報告（執事）⇒ 主席就選他', D.cellOf(r, '2099-01-11', 'CHAIR').personId === 'P9008'
    && D.cellOf(r, '2099-01-11', 'ANNOUNCE').personId === 'P9008', J(D.cellOf(r, '2099-01-11', 'CHAIR')));
}

console.log('\n=== 檢查、核對同一套判斷 ===');
const DAY = '2099-02-08';
const st0 = D.stateOf(first.assignments);
check('（準備）這一份沒有任何違反', gas.findStateViolations_(st0, ctx).length === 0, J(gas.findStateViolations_(st0, ctx)));
const withCells = function (state, date, chair, announce) {
  return state.map(function (s) {
    if (s.serviceDate !== date) return Object.assign({}, s);
    if (s.postId === 'CHAIR') return Object.assign({}, s, chair);
    if (s.postId === 'ANNOUNCE') return Object.assign({}, s, announce);
    // 當日其他崗位先清空，避免兼任影響
    return Object.assign({}, s, { personId: '' });
  });
};
const P = function (id) { return { personId: id, freeText: '' }; };
const verifyOf = function (state, c) {
  const rows = state.map(function (s) {
    return Object.assign({}, s, { personName: s.personId ? c.peopleById[s.personId].nameTC : s.freeText });
  });
  const vctx = Object.assign({}, c, { assignments: rows, versionNo: 0 });
  return { hard: gas.checkHardRuleViolations_(vctx).all.filter(function (x) { return MINE.indexOf(x.ruleId) !== -1; }).length,
    all: gas.announceFollowChairStats_(vctx) };
};
const cases = [
  ['主席執事、報告同一人', P('P9007'), P('P9007'), null],
  ['主席堂委、報告另一位堂委', P('P9001'), P('P9002'), SAME],
  ['主席不是堂委執事、報告堂委', P('P9009'), P('P9002'), null],
  ['主席不是堂委執事、報告執事', P('P9009'), P('P9007'), OTHER],
  ['主席空白（合堂、未填）', P(''), P('P9007'), null],
  ['主席外請（名單外文字）、報告執事', { personId: '', freeText: '外請講員' }, P('P9007'), OTHER],
  ['報告空白', P('P9001'), P(''), null]
];
cases.forEach(function (x) {
  const st = withCells(st0, DAY, x[1], x[2]);
  const v = mineOf(st, ctx);
  const ver = verifyOf(st, ctx);
  // 生成的判斷：主席已排，試排這位報告
  let gen = null;
  if (x[2].personId) {
    const c = Object.assign({}, ctx);
    c.preAssignments = { [DAY + '|CHAIR|1']: { personId: x[1].personId, freeText: x[1].freeText } };
    gen = gas.evaluateAnnounceChairRules_(x[2].personId, { context: c, serviceDate: { serviceDate: DAY }, weekByPost: {},
      post: ctx.posts.filter(function (p) { return p.postId === 'ANNOUNCE'; })[0] }).map(function (y) { return y.ruleId; });
  }
  check(x[0] + ' ⇒ ' + (x[3] || '沒有違反') + '（檢查、核對、生成一致）',
    J(v.map(function (y) { return y.ruleId + y.postId + y.serviceDate; })) === J(x[3] ? [x[3] + 'ANNOUNCE' + DAY] : [])
    && ver.hard === (x[3] === OTHER ? 1 : 0) && ver.all.conflicts.length === (x[3] ? 1 : 0)
    && (gen === null || J(gen) === J(x[3] ? [x[3]] : [])), J([v, ver, gen]));
});
{
  const v = mineOf(withCells(st0, DAY, P('P9001'), P('P9002')), ctx)[0];
  check('準硬規則；原因有崗位名、人名及原因', v.severity === 'SEMI_HARD'
    && v.reason === '2 月 8 日主席測甲01是現任堂委或執事，報告應由同一人負責，現在是測甲02。', v.reason);
  const h = mineOf(withCells(st0, DAY, P('P9009'), P('P9007')), ctx)[0];
  check('硬規則；原因', h.severity === 'HARD'
    && h.reason === '2 月 8 日主席測甲09不是現任堂委或執事，報告只由堂委負責，測甲07不是現任堂委。', h.reason);
}
{
  const over = function (o) { return D.contextOf(gas, { randomSeed: 1, ruleOverrides: o }); };
  const badSame = withCells(st0, DAY, P('P9001'), P('P9002'));
  const badOther = withCells(st0, DAY, P('P9009'), P('P9007'));
  check('RuleSettings 關掉 ⇒ 沒有影響', mineOf(badSame, over({ [SAME]: { Enabled: 'FALSE' } })).length === 0
    && mineOf(badOther, over({ [OTHER]: { Enabled: 'FALSE' } })).length === 0);
  check('改級別 ⇒ 照改', mineOf(badSame, over({ [SAME]: { Level: 'HARD' } }))[0].severity === 'HARD');
  check('fallbackRoles 可以改', mineOf(badOther, over({ [OTHER]: { Level: 'HARD', ParamJSON: J({ fallbackRoles: ['COMMITTEE', 'DEACON'] }) } })).length === 0);
  check('生效日期之前不報（ParamJSON）', mineOf(badSame, over({ [SAME]: { Level: 'SEMI_HARD', ParamJSON: J({ effectiveFrom: '2099-02-09' }) } })).length === 0
    && mineOf(badSame, over({ [SAME]: { Level: 'SEMI_HARD', ParamJSON: J({ effectiveFrom: '2099-02-08' }) } })).length === 1);
  const old = D.contextOf(gas, { startDate: '2026-10-04', quarterId: '2026T4', janAway: false });
  old.roles = D.COMMITTEE.map(function (id) { return D.role(id, 'COMMITTEE', '2020-01-01'); });
  const oldBad = [['CHAIR', 'P9001'], ['ANNOUNCE', 'P9002']].map(function (x) {
    return { serviceDateId: 'S', serviceDate: '2026-12-27', postId: x[0], slotIndex: 1, personId: x[1] }; });
  check('預設生效日期 2027-01-01：2026 年的季度不會多出違反', mineOf(oldBad, old).length === 0 && gas.announceFollowChairStats_(
    Object.assign({}, old, { assignments: oldBad })) === null);
  const next = oldBad.map(function (s) { return Object.assign({}, s, { serviceDate: '2027-01-03' }); });
  check('2027-01-03 起 ⇒ 報', mineOf(next, old).length === 1);
}
{
  // 換屆：P9001 的堂委任期到 2099-02-08 為止
  const roles = D.COMMITTEE.slice(1).map(function (id) { return D.role(id, 'COMMITTEE'); })
    .concat([D.role('P9001', 'COMMITTEE', '2090-01-01', '2099-02-08')]);
  const c = D.contextOf(gas, { roles: roles });
  const onDay = function (d) {
    return mineOf(withCells(st0, d, P('P9001'), P('P9002')), c).filter(function (v) { return v.serviceDate === d; }).map(function (v) { return v.ruleId; }); };
  check('身分以主日當日為準：任期最後一日仍是堂委；之後就要由堂委做報告',
    J(onDay('2099-02-08')) === J([SAME]) && J(onDay('2099-02-15')) === J([]), J([onDay('2099-02-08'), onDay('2099-02-15')]));
}
{
  const c = D.contextOf(gas, { randomSeed: 1 });
  c.posts.forEach(function (p) { delete p.requiredRoles; });
  check('報告崗位沒有設定身分要求 ⇒ 兩條都不檢查', mineOf(withCells(st0, DAY, P('P9001'), P('P9002')), c).length === 0);
}

console.log('\n=== 請系統幫我調整 ===');
const fixOf = function (state, c, kept) {
  const cc = Object.assign({}, c, { maxMoves: 20, original: [] });
  return gas.proposeMinimalFixFromState_(cc, { manualState: state }, {}, {}, null, kept || {});
};
const applyAll = function (state, proposals) {
  const st = state.map(function (s) { return Object.assign({}, s); });
  proposals.forEach(function (p) { if (p.suggestedPersonId) D.cellOf(st, p.serviceDate, p.postId, p.slotIndex).personId = p.suggestedPersonId; });
  return st;
};
{
  const bad = st0.map(function (s) { return Object.assign({}, s); });
  const day = ctx.serviceDates.map(function (d) { return d.serviceDate; }).filter(function (d) {
    return D.HOLDERS.indexOf(D.cellOf(st0, d, 'CHAIR').personId) !== -1; })[2];
  const chair = D.cellOf(bad, day, 'CHAIR').personId;
  const timesOf = function (id) { return bad.filter(function (s) { return s.personId === id; }).length; };
  const sub = D.COMMITTEE.filter(function (id) { return id !== chair && !bad.some(function (s) { return s.serviceDate === day && s.personId === id; }); })
    .sort(function (a, b) { return timesOf(a) - timesOf(b); })[0];
  D.cellOf(bad, day, 'ANNOUNCE').personId = sub;
  const r = fixOf(bad, ctx);
  check('報告改為另一位堂委 ⇒ 建議改回主席本人', r.proposals.length === 1 && r.proposals[0].postId === 'ANNOUNCE'
    && r.proposals[0].suggestedPersonId === chair, J(r.proposals));
  const keep = fixOf(bad, ctx, { [day + '|ANNOUNCE|1']: true });
  check('勾了保留我的安排 ⇒ 不改', keep.proposals.length === 0 && keep.untouchedManual.length === 1, J(keep));

  // 主席當日不能服侍 ⇒ 主席、報告一併換，兩項連續列出
  // 第一百一十八輪批次 ZC 組（刻意改動）：平均分配之後主席人選不同，改用主席是執事的主日——新主席無論是誰，報告都一定要換
  const pairDate = ctx.serviceDates.map(function (d) { return d.serviceDate; }).filter(function (d) {
    return D.DEACONS.indexOf(D.cellOf(st0, d, 'CHAIR').personId) !== -1; })[0];
  const pairChair = D.cellOf(st0, pairDate, 'CHAIR').personId;
  const pairDay = function (kept) {
    const c = D.contextOf(gas, { randomSeed: 1, unavailable: D.M.buildUnavailable([pairChair], pairDate, pairDate, ['CHAIR']) });
    return { c: c, r: fixOf(st0, c, kept) };
  };
  const x = pairDay();
  const ps = x.r.proposals;
  check('換主席 ⇒ 報告緊接着一併換，寫明原因', ps.length === 2 && ps[0].postId === 'CHAIR' && ps[1].postId === 'ANNOUNCE'
    && ps[1].kind === 'PAIR_ANNOUNCE' && ps[0].serviceDate === ps[1].serviceDate && /兩格要一併更換/.test(ps[1].reason), J(ps));
  const after = applyAll(st0, ps);
  check('套用兩項之後，沒有任何新違反', gas.findStateViolations_(after, x.c).length === 0, J(gas.findStateViolations_(after, x.c)));
  const cc = Object.assign({}, x.c, { maxMoves: 20, original: [] });
  const one = gas.findReplacementPerson_({ serviceDate: pairDate, postId: 'CHAIR', slotIndex: 1, personId: pairChair }, st0, cc, { isLocked: function () { return true; } });
  check('報告那一格不可以動 ⇒ 不會只換主席而製造新違反', !one.paired && (!one.personId
    || mineOf(gas.substituteCell_(st0, pairDate + '|CHAIR|1', one.personId), x.c).length === 0), J(one));
}
{
  // 排表偏好：P9009 主席要多一次 ⇒ 換主席時報告一併換
  const c = Object.assign({}, ctx, { maxMoves: 20, original: gas.buildRoster_(ctx).assignments });
  const n = st0.filter(function (s) { return s.postId === 'CHAIR' && s.personId === 'P9009'; }).length;
  const t = gas.proposeWeightFineTune_(c, st0, { weights: { rows: [{ personId: 'P9009', postId: 'CHAIR', adjust: 1, target: n + 1 }] }, protectedKeys: {} });
  const st = st0.map(function (s) { return Object.assign({}, s); });
  t.moves.forEach(function (m) { D.cellOf(st, m.serviceDate, m.postId, m.slotIndex).personId = m.toPersonId; });
  check('按排表偏好多排一次主席：不會製造「報告跟主席」的違反', t.moves.length >= 1 && mineOf(st, c).length === 0
    && st.filter(function (s) { return s.postId === 'CHAIR' && s.personId === 'P9009'; }).length === n + 1, J(t));
  const pairMoves = t.moves.filter(function (m) { return m.paired; });
  check('要換報告的，兩格都列出', pairMoves.every(function (m) { return t.moves.some(function (y) { return y.serviceDate === m.serviceDate && y.postId === 'CHAIR'; }); })
    && (t.moves.length === 1 || pairMoves.length >= 1), J(t.moves));
}
{
  // 補空格：清空主席及報告，網絡補上之後不可以多出違反
  const st = st0.map(function (s) {
    return Object.assign({}, s, (s.serviceDate === DAY && (s.postId === 'CHAIR' || s.postId === 'ANNOUNCE')) ? { personId: '' } : {}); });
  const c = Object.assign({}, ctx, { maxMoves: 20, original: [] });
  const r = fixOf(st, c);
  const after = applyAll(st, r.proposals);
  check('補主席、報告的空格 ⇒ 補上而且沒有違反', !!D.cellOf(after, DAY, 'CHAIR').personId && !!D.cellOf(after, DAY, 'ANNOUNCE').personId
    && mineOf(after, c).length === 0, J([r.proposals, mineOf(after, c)]));
}
{
  const cells = [{ serviceDate: DAY, postId: 'CHAIR', slotIndex: 1, personId: 'P9009' }, { serviceDate: DAY, postId: 'ANNOUNCE', slotIndex: 1, personId: '' }];
  const filled = [cells[0], Object.assign({}, cells[1], { personId: 'P9007' })];
  check('補空格把關：違反變多 ⇒ 不接受；沒有變多 ⇒ 接受', gas.announceChairNotWorse_(ctx, cells, filled) === false
    && gas.announceChairNotWorse_(ctx, filled, cells) === true && gas.announceChairNotWorse_(ctx, filled, filled) === true);
  const real = gas.augmentAssignmentsWithStaffingFlow_;
  let calls = [];
  gas.augmentAssignmentsWithStaffingFlow_ = function (c2, list) {
    calls.push(list);
    return calls.length === 1 ? { changes: [{ serviceDate: DAY, postId: 'ANNOUNCE', slotIndex: 1, from: '', to: 'P9007' }], blanksBefore: 1, blanksAfter: 0 }
      : { changes: [], blanksBefore: 1, blanksAfter: 1 };
  };
  const r = gas.augmentKeepingAnnounceChair_(ctx, cells);
  gas.augmentAssignmentsWithStaffingFlow_ = real;
  check('變多 ⇒ 固定主席、報告再補一次', calls.length === 2 && calls[1].every(function (x) { return x.fixed === true; }) && r.changes.length === 0, J(calls));
}

console.log('\n=== 舊比例規則、量度、規則審閱 ===');
{
  const state = { context: ctx, serviceDate: { serviceDate: DAY }, post: ctx.posts[1], weekByPost: { CHAIR: ['P9001'] },
    ratioState: { bothAssigned: 4, sameCount: 4, dualAssigned: 0, dualQualified: 0, announcePairs: 4, announceRepeats: 4 } };
  check('比例規則（主席兼報告、報告連續、優先選兼任者）不再加分或扣分', gas.computeChairEqAnnounceBonus_('P9001', state) === 0
    && gas.computeAnnounceReliefBonus_('P9001', state) === 0 && gas.evaluateChairEqAnnounce_('P9001', state) === null
    && gas.evaluateAnnounceRelief_('P9001', state) === null
    && gas.computeChairPreferDualBonus_('P9001', Object.assign({}, state, { post: ctx.posts[0] })) === 0);
  const vctx = Object.assign({}, ctx, { assignments: first.assignments.map(function (a) { return Object.assign({ personName: '' }, a); }), versionNo: 0 });
  const eq = gas.computeChairEqAnnounceRatio_(vctx);
  const text = gas.describeChairEqReference_(gas.resolveChairEqReference_(eq, vctx), eq).text;
  check('量度：不再寫「歷史基準：63%」，改寫報告跟主席的情況', text.indexOf('歷史基準：') === -1
    && /報告跟主席：主席是堂委或執事的 \d+ 個主日，有 \d+ 個由同一人做報告；其餘 \d+ 個主日/.test(text), text);
  const R = gas.COLUMNS.RULE_SETTINGS;
  const info = gas.describeAnnounceChairForReview_(ctx.rules, ctx.posts);
  const built = gas.buildRuleReviewSheetRows_(Object.keys(ctx.rules).map(function (k) { return ctx.rules[k]; }), 13, { announceChair: info });
  const row = function (t) { return built.rows.filter(function (x) { return x[1] === t; })[0] || []; };
  check('規則審閱表：兩條都列出，現時設定寫生效日期及身分', row('主席是堂委或執事時，報告由同一人負責')[3]
    === '有生效：由 2027-01-01 起的主日，主席是堂委或執事，報告由同一人負責'
    && row('主席不是堂委或執事時，報告只由堂委負責')[3] === '有生效：由 2027-01-01 起的主日，主席不是堂委或執事，報告只由堂委負責', J([row('主席是堂委或執事時，報告由同一人負責')]));
  check('規則審閱表：舊比例規則寫明不再影響排表', /不再影響排表/.test(row('主席和報告盡量由同一位擔任')[2]) && /不再影響排表/.test(row('報告可以連續兩週由同一個人擔任')[2]));
  check('草稿覆核報告有說明', [SAME, OTHER].every(function (id) { return gas.describeRuleForCommittee_(id) !== '規則檢查'; }));
}

console.log(failed ? '\n有 ' + failed + ' 項失敗' : '\n全部通過');
process.exit(failed ? 1 : 0);
