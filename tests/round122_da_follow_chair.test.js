// 第一百二十二輪批次 DA 組：合堂主日，讀經由當日主席擔任（SEMI_COMBINED_FOLLOW_CHAIR）——生成、檢查、調整的規則本身。
// 執行方式：node tests/round122_da_follow_chair.test.js（資料全部虛構）
const { loadGasSource, FILES_FOR_GENERATOR } = require('./helpers/gas_loader');
const D = require('./helpers/round118_data');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(detail).slice(0, 900)));
  if (!ok) failed++;
}
const J = JSON.stringify;
const RULE = 'SEMI_COMBINED_FOLLOW_CHAIR';
const WAIT = 'COMBINED_FOLLOW_CHAIR';
const OUTSIDE = 'COMBINED_FOLLOW_CHAIR_OUTSIDE';
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const gas = loadGasSource(FILES_FOR_GENERATOR.concat(['Verify.gs', 'SoftRuleMetrics.gs', 'SuggestionSheet.gs', 'RequestsApply.gs', 'RosterWriter.gs', 'RosterOutput.gs', 'StateSource.gs']));

/** 讀經名單和主席名單完全不重疊（和現況一樣）。 */
const READERS = Array.from({ length: 20 }, function (_, i) { return 'P90' + (30 + i); });
const setPool = function (ctx, postId, ids) {
  const E = ctx.eligibility;
  Object.keys(E.byPerson).forEach(function (id) { E.byPerson[id] = E.byPerson[id].filter(function (x) { return x !== postId; }); });
  E.byPost[postId] = ids.slice();
  E.historicalCount[postId] = {};
  ids.forEach(function (id) { (E.byPerson[id] = E.byPerson[id] || []).push(postId); E.historicalCount[postId][id] = 1; });
};
/**
 * @param {Object=} o contextOf() 的選項；另加 weeks（合堂的主日索引）、kind（主席、報告留空）、follow（崗位）
 */
const ctxOf = function (o) {
  const opt = Object.assign({ weeks: [2], kind: true, follow: ['SCRIPTURE'] }, o || {});
  const c = D.contextOf(gas, opt);
  setPool(c, 'SCRIPTURE', READERS);
  c.quotaByPerson = gas.computePersonQuotas_(c.eligibility, c.peopleById, c.serviceDates, c.posts, c.rules, c.maxPerQuarterDefault);
  c.serviceDates.forEach(function (d, i) {
    const on = opt.weeks.indexOf(i) !== -1;
    d.followChairPostIds = on ? opt.follow.slice() : [];
    d.combinedKind = on && opt.kind ? 'BAPTISM' : '';
    d.noAutoPostIds = on && opt.kind ? ['CHAIR', 'ANNOUNCE'] : [];
  });
  return c;
};
const at = function (list, date, postId) { return list.filter(function (a) { return a.serviceDate === date && a.postId === postId; })[0]; };
const hardOf = function (st, c) { return gas.findStateViolations_(st, c).filter(function (v) { return v.severity === 'HARD'; }); };
const gen = function (c) { const r = gas.buildRoster_(c); r.state = D.stateOf(r.assignments); return r; };
/** 主席、報告、讀經的真空格（這份假資料沒有 gridRender，聖餐、講員等照舊會列出，和本規則無關）。 */
const gapsOf = function (st, c) { return gas.listGenuineBlankCells_(st, c).filter(function (x) { return ['CHAIR', 'ANNOUNCE', 'SCRIPTURE'].indexOf(x.postId) !== -1; }); };
const viol = function (date, postId, personId) { return { serviceDate: date, postId: postId, slotIndex: 1, personId: personId || '', serviceDateId: '' }; };

console.log('=== 設定及合堂的定義 ===');
check('Config：預設讀經；去空白去重；NONE ⇒ 關閉', J(gas.parseCombinedFollowChairPostIds_('')) === J(['SCRIPTURE'])
  && J(gas.parseCombinedFollowChairPostIds_(' SCRIPTURE, PPT,SCRIPTURE ')) === J(['SCRIPTURE', 'PPT']) && gas.parseCombinedFollowChairPostIds_('none').length === 0);
check('合堂主日有兩個來源：種類有值，或者合堂特別主日', gas.isCombinedSunday_('BAPTISM', '2099-01-04', {}) && gas.isCombinedSunday_('', '2099-01-04', { '2099-01-04': true })
  && !gas.isCombinedSunday_('', '2099-01-04', { '2099-01-11': true }));
check('規則預設開啟、準硬規則，登記在三張表', gas.RULE_IDS.COMBINED_FOLLOW_CHAIR === RULE && gas.RULE_DEFAULT_LEVELS[RULE] === 'SEMI_HARD' && gas.RULE_DEFAULT_ENABLED[RULE] === true);

console.log('=== 生成：主席留待通知 ⇒ 讀經一起留空 ===');
{
  const bad = [];
  SEEDS.forEach(function (seed) {
    const c = ctxOf({ randomSeed: seed });
    const day = c.serviceDates[2].serviceDate;
    const r = gen(c);
    const read = at(r.assignments, day, 'SCRIPTURE');
    if (read.personId || J(read.ruleFlags) !== J([WAIT]) || read.assignSource !== 'SKIPPED') bad.push(['read', seed, read]);
    if (r.warnings.some(function (w) { return w.serviceDate === day && w.postId === 'SCRIPTURE'; })) bad.push(['warn', seed]);
    const b = gas.summariseBlankAssignments_(r.assignments);
    if (b.combinedWaitCount !== 3 || b.combinedFollowCount !== 1 || b.genuineGapCount !== 0) bad.push(['count', seed, b]);
    if (hardOf(r.state, c).length) bad.push(['hard', seed]);
    if (gapsOf(r.state, c).length) bad.push(['gap', seed]);
    r.assignments.forEach(function (a) {
      if (a.postId === 'SCRIPTURE' && a.serviceDate !== day && READERS.indexOf(a.personId) === -1) bad.push(['other', seed, a.serviceDate, a.personId]);
    });
    const order = r.assignments.filter(function (a) { return a.serviceDate === day; }).map(function (a) { return a.postId; });
    const plain = r.assignments.filter(function (a) { return a.serviceDate === c.serviceDates[3].serviceDate && a.postId !== 'COMMUNION'; }).map(function (a) { return a.postId; });
    if (J(order.filter(function (p) { return p !== 'COMMUNION'; })) !== J(plain)) bad.push(['order', seed]);
  });
  check('讀經留空並有獨立原因；沒有警告；不計入未能安排；其他主日照名單排；崗位次序不變（12 個 seed）', bad.length === 0, J(bad.slice(0, 5)));
}

console.log('=== 生成：主席由系統排出 ⇒ 讀經同一人 ===');
{
  const bad = [];
  let outside = 0;
  SEEDS.forEach(function (seed) {
    // 只有合堂特別主日（沒有設定種類）⇒ 主席照常自動排
    const c = ctxOf({ randomSeed: seed, kind: false, weeks: [2, 3, 8] });
    const r = gen(c);
    [2, 3, 8].forEach(function (i) {
      const day = c.serviceDates[i].serviceDate;
      const chair = at(r.assignments, day, 'CHAIR').personId;
      const read = at(r.assignments, day, 'SCRIPTURE').personId;
      if (!chair || chair !== read) bad.push(['pair', seed, day, chair, read]);
      if (READERS.indexOf(read) === -1) outside++;
    });
    if (gas.findStateViolations_(r.state, c).some(function (v) { return v.severity === 'HARD' || v.ruleId === RULE; })) bad.push(['violation', seed]);
    if (gas.summariseBlankAssignments_(r.assignments).genuineGapCount !== 0) bad.push(['gap', seed]);
    if (gas.checkHardRuleViolations_(Object.assign({}, c, { assignments: r.assignments })).all.length) bad.push(['verify', seed]);
    const n = {};
    c.serviceDates.forEach(function (d) { const id = at(r.assignments, d.serviceDate, 'CHAIR').personId; n[id] = (n[id] || 0) + 1; });
    if (Object.keys(n).some(function (id) { return n[id] > 1; })) bad.push(['spread', seed, n]);
    if (r.warnings.some(function (w) { return w.postId === 'SCRIPTURE' && READERS.indexOf(w.personId) === -1 && w.personId; })) bad.push(['warn', seed]);
  });
  check('讀經＝主席（連續兩個合堂主日也一樣）；沒有必須遵守的違反；沒有空格；主席仍然每人最多一次（12 個 seed）', bad.length === 0, J(bad.slice(0, 5)));
  check('主席全部不在讀經名單上，仍然合格', outside === SEEDS.length * 3, outside);

  // 崗位次序是讀經在前、主席在後 ⇒ 仍然先定主席
  const first = [];
  SEEDS.forEach(function (seed) {
    const c = ctxOf({ randomSeed: seed, kind: false });
    c.posts = [gas.findPost_(c.posts, 'SCRIPTURE')].concat(c.posts.filter(function (p) { return p.postId !== 'SCRIPTURE'; }));
    const r = gen(c);
    const day = c.serviceDates[2].serviceDate;
    const chair = at(r.assignments, day, 'CHAIR').personId;
    if (!chair || at(r.assignments, day, 'SCRIPTURE').personId !== chair) first.push([seed, chair, at(r.assignments, day, 'SCRIPTURE')]);
    if (r.assignments.filter(function (a) { return a.serviceDate === day; })[0].postId !== 'SCRIPTURE') first.push(['order', seed]);
    const seq = gas.postsInFollowOrder_(c, c.serviceDates[2]).map(function (p) { return p.postId; });
    if (seq.indexOf('SCRIPTURE') !== seq.indexOf('CHAIR') + 1 || seq.length !== c.posts.length) first.push(['seq', seq]);
  });
  check('讀經排在主席之前的崗位次序，結果一樣，輸出次序不變（12 個 seed）', first.length === 0, J(first.slice(0, 3)));

  // 名單用身分表示（例如「堂委」）而主席當日已沒有那個身分
  const role = ctxOf({ randomSeed: 1, kind: false });
  const pre = role.serviceDates[2].serviceDate;
  role.eligibility.roleOnlyByPost = { SCRIPTURE: { P9009: ['COMMITTEE'] } };
  role.preAssignments = {};
  role.preAssignments[gas.cellKey_(pre, 'CHAIR', 1)] = { serviceDate: pre, postId: 'CHAIR', slotIndex: 1, personId: 'P9009', name: '' };
  check('主席只因身分在讀經名單而當日已不是該身分 ⇒ 仍由主席讀經', at(gen(role).assignments, pre, 'SCRIPTURE').personId === 'P9009', J(at(gen(role).assignments, pre, 'SCRIPTURE')));
}

console.log('=== 生成：主席已預先安排、鎖定 ===');
{
  const bad = [];
  SEEDS.forEach(function (seed) {
    const c = ctxOf({ randomSeed: seed });
    const day = c.serviceDates[2].serviceDate;
    const key = gas.cellKey_(day, 'CHAIR', 1);
    c.preAssignments = {};
    c.preAssignments[key] = { serviceDate: day, postId: 'CHAIR', slotIndex: 1, personId: 'P9009', name: '' };
    const r = gen(c);
    if (at(r.assignments, day, 'CHAIR').personId !== 'P9009' || at(r.assignments, day, 'SCRIPTURE').personId !== 'P9009') bad.push([seed, at(r.assignments, day, 'SCRIPTURE')]);
    if (hardOf(r.state, c).length) bad.push(['hard', seed]);
  });
  check('預先安排的主席 ⇒ 讀經同一人（12 個 seed）', bad.length === 0, J(bad.slice(0, 4)));

  const c = ctxOf({ randomSeed: 3 });
  const day = c.serviceDates[2].serviceDate;
  const lock = function (cell) {
    c.specialByDate[day] = { skipPostIds: [], lockPostIds: ['CHAIR'], title: '' };
    c.existingAssignments = {};
    c.existingAssignments[gas.cellKey_(day, 'CHAIR', 1)] = Object.assign({ serviceDate: day, postId: 'CHAIR', slotIndex: 1 }, cell);
    return at(gen(c).assignments, day, 'SCRIPTURE');
  };
  // FIXTURE-OK: 鎖定的格是生成器的輸入（上一版已有的人），不是在模擬生成器寫出的結果
  check('鎖定的主席 ⇒ 讀經同一人', lock({ personId: 'P9010', personName: '', assignSource: 'MANUAL' }).personId === 'P9010');
  const out = lock({ personId: '', personName: '名單外講員', assignSource: 'MANUAL' });
  check('主席是名單外的文字 ⇒ 不自動填，寫明請自行填寫，不算空格', !out.personId && J(out.ruleFlags) === J([OUTSIDE])
    && gas.combinedWaitTextOf_(out.ruleFlags, '讀經') === '合堂主日由主席讀經，主席不在名單上，請自行填寫讀經'
    && gas.classifyGridCell_(out) === gas.GRID_CELL_CLASS.MANUAL_PENDING, J(out));
}

console.log('=== 主席當日不能讀經 ⇒ 列出原因，由幹事決定 ===');
{
  const c = ctxOf({ randomSeed: 4 });
  const day = c.serviceDates[2].serviceDate;
  c.preAssignments = {};
  c.preAssignments[gas.cellKey_(day, 'CHAIR', 1)] = { serviceDate: day, postId: 'CHAIR', slotIndex: 1, personId: 'P9009', name: '' };
  c.personPostExclusions = [{ personId: 'P9009', postId: 'SCRIPTURE', effectiveFrom: '2090-01-01', effectiveTo: '', reason: '' }];
  const r = gen(c);
  const read = at(r.assignments, day, 'SCRIPTURE');
  check('暫時不做讀經的主席 ⇒ 留空，當作未能安排，不改排其他人', !read.personId && J(read.ruleFlags) === J(['HARD_ELIGIBILITY'])
    && gas.summariseBlankAssignments_(r.assignments).genuineGapCount === 1, J(read));
  const why = gas.explainGapCell_(gas.followUpStateBuilder_(c, r.assignments)(read));
  check('原因只列主席，寫明由幹事決定', why.people.length === 1 && why.reason.indexOf('合堂主日由主席讀經') === 0 && why.reason.indexOf('由你決定') !== -1, J(why));
  const rep = gas.findReplacementPerson_(viol(day, 'SCRIPTURE'), r.state, c);
  check('調整亦不建議其他人', !rep.personId && rep.reason.indexOf('需要由你決定由誰擔任') !== -1, J(rep));

  // 系統自己選主席時，先選當日可以讀經的人
  const bad = [];
  SEEDS.forEach(function (seed) {
    const x = ctxOf({ randomSeed: seed, kind: false });
    x.personPostExclusions = D.HOLDERS.concat(D.CHAIR_OTHERS.slice(0, 3)).map(function (id) {
      return { personId: id, postId: 'SCRIPTURE', effectiveFrom: '2090-01-01', effectiveTo: '', reason: '' };
    });
    const g = gen(x);
    const d = x.serviceDates[2].serviceDate;
    if (at(g.assignments, d, 'SCRIPTURE').personId !== at(g.assignments, d, 'CHAIR').personId) bad.push([seed, at(g.assignments, d, 'CHAIR').personId]);
  });
  check('系統選主席時，先選當日可以一併讀經的人（12 個 seed）', bad.length === 0, J(bad));
}

console.log('=== 名單例外只限這一格 ===');
{
  const c = ctxOf({ randomSeed: 1 });
  const day = c.serviceDates[2].serviceDate;
  const other = c.serviceDates[5].serviceDate;
  const r = gen(c);
  const set = function (st, date, postId, id) { const x = D.cellOf(st, date, postId); x.personId = id; x.isManual = true; return st; };
  const idsAt = function (st, date, postId) {
    return gas.findStateViolations_(st, c).filter(function (v) { return v.serviceDate === date && v.postId === postId; }).map(function (v) { return v.ruleId; });
  };
  const verifyAt = function (st, date, postId) {
    return gas.checkHardRuleViolations_(Object.assign({}, c, { assignments: st })).all.filter(function (v) { return J(v).indexOf(postId) !== -1 || J(v).indexOf('讀經') !== -1; }).length;
  };
  const fresh = function () { return set(D.stateOf(r.assignments), day, 'CHAIR', 'P9009'); };
  const ok = set(fresh(), day, 'SCRIPTURE', 'P9009');
  check('當日主席做讀經 ⇒ 合格（檢查、核對一致）', idsAt(ok, day, 'SCRIPTURE').length === 0 && verifyAt(ok, day, 'SCRIPTURE') === 0, J(idsAt(ok, day, 'SCRIPTURE')));
  const notChair = set(fresh(), day, 'SCRIPTURE', 'P9011');
  check('不是主席又不在名單上 ⇒ 仍不合格，亦違反跟主席', idsAt(notChair, day, 'SCRIPTURE').indexOf('HARD_ELIGIBILITY') !== -1
    && idsAt(notChair, day, 'SCRIPTURE').indexOf(RULE) !== -1 && verifyAt(notChair, day, 'SCRIPTURE') > 0, J(idsAt(notChair, day, 'SCRIPTURE')));
  const reader = set(fresh(), day, 'SCRIPTURE', READERS[0]);
  const hit = gas.findStateViolations_(reader, c).filter(function (v) { return v.ruleId === RULE; });
  check('在名單上而不是主席 ⇒ 只違反跟主席（準硬規則，可以保留），原因寫明', hit.length === 1 && hit[0].severity === 'SEMI_HARD'
    && hit[0].postId === 'SCRIPTURE' && /合堂主日由主席讀經/.test(hit[0].reason) && idsAt(reader, day, 'SCRIPTURE').indexOf('HARD_ELIGIBILITY') === -1, J(hit));
  const otherDay = D.stateOf(r.assignments);
  set(otherDay, other, 'SCRIPTURE', D.cellOf(otherDay, other, 'CHAIR').personId);
  check('其他主日，主席不在讀經名單 ⇒ 照舊不合格', idsAt(otherDay, other, 'SCRIPTURE').indexOf('HARD_ELIGIBILITY') !== -1
    && verifyAt(otherDay, other, 'SCRIPTURE') > 0 && idsAt(otherDay, other, 'SCRIPTURE').indexOf(RULE) === -1);
  check('主席留空而讀經有人 ⇒ 不判斷', !gas.findStateViolations_(set(D.stateOf(r.assignments), day, 'SCRIPTURE', READERS[0]), c).some(function (v) { return v.ruleId === RULE; }));

  // 詩班獻詩日：容許做主席的詩班員，同日讀經亦容許
  const choir = Object.assign({}, c, { choirPersonIds: ['P9009'] });
  const orig = gas.isChoirSundayConflict_;
  const asked = [];
  gas.isChoirSundayConflict_ = function (ctx, id, singing, date, postId) { if (date === day && id === 'P9009') asked.push(postId); return false; };
  gas.findStateViolations_(ok, choir);
  gas.isChoirSundayConflict_ = orig;
  check('詩班獻詩日：讀經這一格用主席的例外判斷', asked.length >= 2 && asked.every(function (p) { return p === 'CHAIR'; }), J(asked));
}

console.log('=== 連續兩週、堂委集中、平均分配不誤報 ===');
{
  const c = ctxOf({ randomSeed: 2, janAway: false });
  const r = gen(c);
  const d = c.serviceDates.map(function (x) { return x.serviceDate; });
  setPool(c, 'SCRIPTURE', READERS.concat(['P9001']));
  const st = D.stateOf(r.assignments);
  D.cellOf(st, d[2], 'CHAIR').personId = 'P9001';
  [d[1], d[2], d[3]].forEach(function (x) { D.cellOf(st, x, 'SCRIPTURE').personId = 'P9001'; });
  const con = function (ctx) {
    return gas.findStateViolations_(st, ctx).filter(function (v) { return v.ruleId === 'SEMI_NO_CONSECUTIVE' && v.postId === 'SCRIPTURE' && v.personId === 'P9001'; }).length;
  };
  check('前後兩週都是同一人讀經 ⇒ 不當連續兩週；非合堂則照舊', con(c) === 0 && con(ctxOf({ randomSeed: 2, janAway: false, weeks: [] })) >= 1, J([con(c)]));
  const wk = { SCRIPTURE: ['P9001'], CHAIR: ['P9001'] };
  check('生成時看上一週亦不計主席兼任', J(gas.withoutFollowChairs_(c, c.serviceDates[2], wk).SCRIPTURE) === '[]' && gas.withoutFollowChairs_(c, c.serviceDates[3], wk) === wk);
  const s = ctxOf({ randomSeed: 2, follow: ['DEACON'] });
  const cells = [{ serviceDate: d[2], postId: 'DEACON', slotIndex: 1, personId: 'P9001' }, { serviceDate: d[4], postId: 'DEACON', slotIndex: 1, personId: 'P9001' }];
  check('跟主席的一格不參與平均分配比較，亦不計次數', !gas.isPostSpreadCompared_(s, d[2], 'DEACON', []) && gas.isPostSpreadCompared_(s, d[4], 'DEACON', [])
    && gas.countPostSpread_(s, cells, 'DEACON').P9001 === 1, J(gas.countPostSpread_(s, cells, 'DEACON')));
}

console.log('=== 調整 ===');
{
  const c = ctxOf({ randomSeed: 1 });
  const day = c.serviceDates[2].serviceDate;
  const r = gen(c);
  const base = function (chair, read) {
    const st = D.stateOf(r.assignments);
    const a = D.cellOf(st, day, 'CHAIR'); a.personId = chair || ''; a.isManual = true;
    const b = D.cellOf(st, day, 'SCRIPTURE'); b.personId = read || '';
    return st;
  };
  const f = gas.findReplacementPerson_(viol(day, 'SCRIPTURE'), base('P9009'), c);
  check('主席已填、讀經空白 ⇒ 建議同一人', f.personId === 'P9009' && f.reason.indexOf('合堂主日由主席讀經') === 0, J(f));
  check('主席已填、讀經空白 ⇒ 算空格；主席未填 ⇒ 不算', gapsOf(base('P9009'), c).length === 1 && gapsOf(base(''), c).length === 0);
  const old = gas.findReplacementPerson_(viol(day, 'SCRIPTURE', 'P9009'), base('P9010', 'P9009'), c);
  check('換了主席而讀經仍是舊主席 ⇒ 建議一併更換', old.personId === 'P9010', J(old));
  const none = gas.findReplacementPerson_(viol(day, 'SCRIPTURE'), base(''), c);
  check('主席未填 ⇒ 不建議任何人', !none.personId && /請先填主席/.test(none.reason), J(none));
  const text = base('');
  D.cellOf(text, day, 'CHAIR').freeText = '名單外講員';
  const ext = gas.findReplacementPerson_(viol(day, 'SCRIPTURE'), text, c);
  check('主席是名單外的文字 ⇒ 不自動填，請自行填寫', !ext.personId && /自行填寫讀經/.test(ext.reason)
    && gapsOf(text, c).length === 0, J(ext));
  const waiting = gas.listCombinedWaitingCells_(base(''), c);
  check('等候清單：讀經有自己的一句', waiting.length === 3 && waiting.filter(function (w) { return w.postId === 'SCRIPTURE'; })[0].waitText === '合堂主日由主席讀經，留待執事會通知', J(waiting));

  // 系統自己換主席（只有合堂特別主日，主席照常自動排）
  const k = ctxOf({ randomSeed: 1, kind: false });
  const g = gen(k);
  const kd = k.serviceDates[2].serviceDate;
  const was = D.cellOf(g.state, kd, 'CHAIR').personId;
  k.unavailable = k.unavailable.concat(D.M.buildUnavailable([was], kd, kd));
  const sw = gas.findReplacementPerson_(viol(kd, 'CHAIR', was), g.state, k);
  const pair = (sw.pairs || []).filter(function (p) { return p.postId === 'SCRIPTURE'; });
  check('換主席 ⇒ 讀經一併更換，原因寫明兩格要一起接受', sw.personId && sw.personId !== was && pair.length === 1 && pair[0].personId === sw.personId
    && pair[0].fromPersonId === was && /一併更換/.test(pair[0].reason), J(sw));
  const kept = g.state.map(function (s) { return s.serviceDate === kd && s.postId === 'SCRIPTURE' ? Object.assign({}, s, { kept: true }) : s; });
  const next = was === 'P9010' ? 'P9011' : 'P9010';
  check('幹事選擇保留的讀經 ⇒ 不會自動更改', gas.swapFollowersOfChair_(kept, viol(kd, 'CHAIR'), next, k, {}).pairs.length === 0
    && gas.swapFollowersOfChair_(g.state, viol(kd, 'CHAIR'), next, k, { isLocked: function (s) { return s.postId === 'SCRIPTURE'; } }).pairs.length === 0
    && gas.swapFollowersOfChair_(g.state, viol(kd, 'CHAIR'), next, k, {}).pairs.length === 1);

  // 新版本的留空原因要按現時的主席寫
  // FIXTURE-OK: 只測純函式怎樣改寫旗標；真入口寫入的旗標由 round122_da_entries 驗證
  const flags = [{ serviceDate: day, postId: 'CHAIR', slotIndex: 1, personId: 'P9009', ruleFlags: [] },
    { serviceDate: day, postId: 'SCRIPTURE', slotIndex: 1, personId: '', personName: '', assignSource: 'SKIPPED', ruleFlags: [WAIT] }];
  gas.refreshCombinedFollowFlags_(flags, c);
  const now = flags[1].ruleFlags;
  flags[0].personId = ''; flags[0].personName = '';
  gas.refreshCombinedFollowFlags_(flags, c);
  check('建立新版本時按現時的主席重寫原因', J(now) === J(['HARD_ELIGIBILITY']) && J(flags[1].ruleFlags) === J([WAIT]), J([now, flags[1].ruleFlags]));
}

console.log('=== 關閉、生效日期、其他主日 ===');
{
  const bad = [];
  SEEDS.forEach(function (seed) {
    const none = ctxOf({ randomSeed: seed, follow: [] });
    const read = at(gen(none).assignments, none.serviceDates[2].serviceDate, 'SCRIPTURE');
    if (READERS.indexOf(read.personId) === -1) bad.push(['none', seed, read]);
    const off = ctxOf({ randomSeed: seed, ruleOverrides: { SEMI_COMBINED_FOLLOW_CHAIR: { Enabled: false } } });
    off.rules[RULE] = { RuleID: RULE, Level: 'SEMI_HARD', Enabled: false, ParamJSON: '' };
    const later = ctxOf({ randomSeed: seed });
    later.rules[RULE] = { RuleID: RULE, Level: 'SEMI_HARD', Enabled: true, ParamJSON: '{"effectiveFrom":"2199-01-01"}' };
    const want = J(gen(none).assignments);
    if (J(gen(off).assignments) !== want) bad.push(['off', seed]);
    if (J(gen(later).assignments) !== want) bad.push(['later', seed]);
  });
  check('NONE、規則關閉、未到生效日期 ⇒ 讀經照名單排，三者逐格相同', bad.length === 0, J(bad.slice(0, 5)));
  const c = ctxOf({ randomSeed: 1 });
  const day = c.serviceDates[2].serviceDate;
  const old = Object.assign({}, c, { serviceDates: [Object.assign({}, c.serviceDates[2], { serviceDate: '2026-12-27' })] });
  const cells = [{ serviceDate: '2026-12-27', postId: 'CHAIR', slotIndex: 1, personId: 'P9009' }, { serviceDate: '2026-12-27', postId: 'SCRIPTURE', slotIndex: 1, personId: READERS[0] }];
  const cur = cells.map(function (x) { return Object.assign({}, x, { serviceDate: day }); });
  check('2027-01-01 之前的主日不會多出違反', gas.findCombinedFollowChairConflicts_(cells, old).length === 0 && gas.findCombinedFollowChairConflicts_(cur, c).length === 1);
  const text = gas.describeCombinedFollowForReview_(c.rules, c.posts, ['SCRIPTURE']);
  check('規則審閱表：寫明生效日期及崗位；NONE ⇒ 寫明沒有作用', text.active && text.text.indexOf('2027-01-01') !== -1 && text.text.indexOf('讀經') !== -1
    && !gas.describeCombinedFollowForReview_(c.rules, c.posts, []).active, J(text));
}

console.log('=== 每季上限、人手檢查 ===');
{
  const c = ctxOf({ randomSeed: 1 });
  const model = gas.buildStaffingModel_(c, null);
  const n = model.slots.filter(function (s) { return s.serviceDate === c.serviceDates[2].serviceDate && s.postId === 'SCRIPTURE'; }).length;
  check('人手檢查：合堂主日的讀經不計入人手需要，並寫明', n === 0 && J(model.notes || []).indexOf('由當日主席擔任') !== -1, J([n, model.notes]));
  const day = c.serviceDates[2].serviceDate;
  c.preAssignments = {};
  c.preAssignments[gas.cellKey_(day, 'CHAIR', 1)] = { serviceDate: day, postId: 'CHAIR', slotIndex: 1, personId: 'P9009', name: '' };
  const state = { context: c, serviceDate: c.serviceDates[0], post: gas.findPost_(c.posts, 'SCRIPTURE') };
  check('每季崗位上限：先替之後的合堂主日留起一次', gas.reservedFollowCount_(state, 'P9009') === 1 && gas.reservedFollowCount_(state, 'P9010') === 0
    && gas.reservedFollowCount_(Object.assign({}, state, { serviceDate: c.serviceDates[4] }), 'P9009') === 0);
}

console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
process.exit(failed === 0 ? 0 : 1);
