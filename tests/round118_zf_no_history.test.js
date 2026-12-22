// 第一百一十八輪批次 ZF 組：沒有以往次數的人（空白或 0）不可以當作「真的做過 0 次」而排在最後。
// 執行方式：node tests/round118_zf_no_history.test.js（資料全部虛構）
const { loadGasSource } = require('./helpers/gas_loader');
const M = require('./helpers/mock_roster_data');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + detail));
  if (!ok) failed++;
}
const gas = loadGasSource();
const J = JSON.stringify;

console.log('=== 中位數代替 ===');
check('有記錄的照舊，空白及 0 用有記錄的人的中位數',
  J(gas.fillMissingHistoricalCounts_(['A', 'B', 'C', 'D', 'E'], { A: 9, B: 3, C: 5, D: 0 })) === J({ A: 9, B: 3, C: 5, D: 5, E: 5 }));
check('有記錄的人數是雙數 ⇒ 中間兩個的平均', gas.fillMissingHistoricalCounts_(['A', 'B', 'C'], { A: 2, B: 6 }).C === 4);
check('全部人都沒有記錄 ⇒ 全部是 0（大家相同）', J(gas.fillMissingHistoricalCounts_(['A', 'B'], { A: 0 })) === J({ A: 0, B: 0 }));
const src = { A: 9, B: 0 };
gas.fillMissingHistoricalCounts_(['A', 'B'], src);
check('不改傳入的資料', J(src) === J({ A: 9, B: 0 }));

console.log('\n=== 配額 ===');
const people = M.buildPeople(6, 'P9');
const posts = M.buildPosts();
const dates = M.buildServiceDates('2099T1', '2099-01-04', 13);
const rules = M.buildRules();
const elig = {
  byPost: { CHAIR: ['P9001', 'P9002', 'P9003', 'P9004', 'P9005'], SCRIPTURE: ['P9006', 'P9002'] },
  historicalCount: { CHAIR: { P9001: 20, P9002: 20, P9003: 20, P9004: 0 }, SCRIPTURE: { P9006: 0, P9002: 0 } }
};
const q = gas.computePersonQuotas_(elig, people, dates, posts, rules, 8);
check('寫 0 的人（P9004）、沒有那一行的人（P9005）、只有一個崗位的新人（P9006）配額＝其他人的中位數',
  q.P9001 > 1 && q.P9004 === q.P9001 && q.P9005 === q.P9001 && q.P9006 === q.P9001, J(q));
people.P9004.maxPerQuarter = 2;
check('個人上限照舊優先', gas.computePersonQuotas_(elig, people, dates, posts, rules, 8).P9004 === 2);
people.P9004.maxPerQuarter = null;
const none = { byPost: { CHAIR: ['P9001', 'P9002'] }, historicalCount: { CHAIR: { P9001: 0, P9002: 0 } } };
check('全部人都沒有記錄 ⇒ 照舊（每人 1 次）', J(gas.computePersonQuotas_(none, people, dates, posts, rules, 8)) === J({ P9001: 1, P9002: 1 }));

console.log('\n=== 生成 ===');
function ctxOf(seed, zeroIds) {
  const ctx = M.buildGeneratorContextMock({ randomSeed: seed, personIdPrefix: 'P9' });
  // 名單 8 人，其他人的歷史次數相同（4 次）；名單上兩位新人一位寫 0、一位沒有那一行
  ctx.eligibility.byPost.TRAFFIC = pool;
  pool.forEach(function (id) { ctx.eligibility.historicalCount.TRAFFIC[id] = 4; });
  zeroIds.forEach(function (x) { ctx.eligibility.historicalCount[x[0]][x[1]] = x[2]; });
  ctx.quotaByPerson = gas.computePersonQuotas_(ctx.eligibility, ctx.peopleById, ctx.serviceDates, ctx.posts, ctx.rules, 8);
  return ctx;
}
const base = M.buildGeneratorContextMock({ personIdPrefix: 'P9' });
const pool = base.eligibility.byPost.TRAFFIC.slice(0, 8);
const newcomers = [['TRAFFIC', pool[3], 0], ['TRAFFIC', pool[4], undefined]];
const r = gas.buildRoster_(ctxOf(1, newcomers));
const countOf = function (res, postId, id) {
  return res.assignments.filter(function (a) { return a.postId === postId && a.personId === id; }).length;
};
check('交通指揮名單上沒有記錄的兩位新人，這一季都有機會', newcomers.every(function (x) { return countOf(r, 'TRAFFIC', x[1]) > 0; }),
  J(newcomers.map(function (x) { return countOf(r, 'TRAFFIC', x[1]); })));
check('同一個 seed 結果相同', J(gas.buildRoster_(ctxOf(1, newcomers)).assignments) === J(r.assignments));

console.log('\n=== 停用舊行：經身分加入的人沿用舊數字，不用中位數 ===');
const roleElig = { historicalCount: { CHAIR: { P9001: 2, P9002: 2 } }, historicalCountAll: { CHAIR: { P9003: 9 } } };
gas.carryHistoricalCountForRoleExpansion_(roleElig, { CHAIR: { P9003: ['DEACON'], P9004: ['DEACON'] } });
const f = gas.fillMissingHistoricalCounts_(['P9001', 'P9002', 'P9003', 'P9004'], roleElig.historicalCount.CHAIR);
check('有停用舊行 ⇒ 9；從來沒有那一行 ⇒ 中位數 2', f.P9003 === 9 && f.P9004 === 2, J(f));

console.log(failed ? '\n有 ' + failed + ' 項失敗' : '\n全部通過');
process.exit(failed ? 1 : 0);
