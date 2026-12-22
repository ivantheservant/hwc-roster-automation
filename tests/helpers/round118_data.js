// 第一百一十八輪：仿 2027 年第一季人手情況的假資料（全部虛構），供 ZA、ZB、ZC、ZE 各組測試及量度共用。
// 主席名單 13 人（6 位堂委、2 位執事、5 位其他人）；報告、當值名單 8 人（堂委、執事），兩個崗位要求堂委或執事身分；
// 1 月有 2 位堂委整個月不能服侍。日期用 2099 年（晚於新規則的生效日期）。
const M = require('./mock_roster_data');

const COMMITTEE = ['P9001', 'P9002', 'P9003', 'P9004', 'P9005', 'P9006'];
const DEACONS = ['P9007', 'P9008'];
const CHAIR_OTHERS = ['P9009', 'P9010', 'P9011', 'P9012', 'P9013'];
const HOLDERS = COMMITTEE.concat(DEACONS);

const role = function (personId, roleCode, from, to) {
  return { personId: personId, roleCode: roleCode, effectiveFrom: from || '2090-01-01', effectiveTo: to || '' };
};

/** 規則參數（ParamJSON）覆寫用。 */
const params = function (o) { return { ParamJSON: JSON.stringify(o) }; };

/**
 * @param {Object} gas 載入了 src 的沙箱（用來計算配額）
 * @param {Object=} options 同 buildGeneratorContextMock()；另加 startDate、janAway（預設 true）
 */
function contextOf(gas, options) {
  const o = Object.assign({ personIdPrefix: 'P9' }, options || {});
  const ctx = M.buildGeneratorContextMock(o);
  ctx.posts.forEach(function (p) {
    if (p.postId === 'ANNOUNCE' || p.postId === 'DEACON') p.requiredRoles = 'COMMITTEE,DEACON';
  });
  const E = ctx.eligibility;
  const setPool = function (postId, ids, history) {
    Object.keys(E.byPerson).forEach(function (id) { E.byPerson[id] = E.byPerson[id].filter(function (x) { return x !== postId; }); });
    E.byPost[postId] = ids.slice();
    E.historicalCount[postId] = {};
    ids.forEach(function (id, i) {
      (E.byPerson[id] = E.byPerson[id] || []).push(postId);
      E.historicalCount[postId][id] = history[i];
    });
  };
  // 以往次數：一位執事沒有做過主席、一位堂委沒有做過報告（新加入名單的人，沒有記錄）
  setPool('CHAIR', HOLDERS.concat(CHAIR_OTHERS), [8, 6, 5, 3, 6, 4, 0, 2, 7, 5, 4, 3, 1]);
  setPool('ANNOUNCE', HOLDERS, [9, 7, 6, 4, 5, 0, 3, 2]);
  setPool('DEACON', HOLDERS, [10, 9, 8, 7, 6, 5, 4, 3]);
  if (!o.roles) {
    ctx.roles = COMMITTEE.map(function (id) { return role(id, 'COMMITTEE'); })
      .concat(DEACONS.map(function (id) { return role(id, 'DEACON'); }));
  }
  if (o.janAway !== false) {
    const y = ctx.serviceDates[0].serviceDate.slice(0, 4);
    ctx.unavailable = ctx.unavailable.concat(M.buildUnavailable(['P9005', 'P9006'], y + '-01-01', y + '-01-31'));
  }
  ctx.quotaByPerson = gas.computePersonQuotas_(E, ctx.peopleById, ctx.serviceDates, ctx.posts, ctx.rules, ctx.maxPerQuarterDefault);
  return ctx;
}

/** 派工結果 ⇒ findStateViolations_() 用的狀態。 */
const stateOf = function (assignments) {
  return assignments.map(function (a) {
    return { serviceDateId: a.serviceDateId, serviceDate: a.serviceDate, postId: a.postId, slotIndex: a.slotIndex,
      personId: a.personId || '', freeText: a.personId ? '' : (a.freeText || ''), isManual: false };
  });
};

const cellOf = function (state, date, postId, slot) {
  return state.filter(function (s) { return s.serviceDate === date && s.postId === postId && s.slotIndex === (slot || 1); })[0];
};

module.exports = { M: M, COMMITTEE: COMMITTEE, DEACONS: DEACONS, CHAIR_OTHERS: CHAIR_OTHERS, HOLDERS: HOLDERS,
  role: role, params: params, contextOf: contextOf, stateOf: stateOf, cellOf: cellOf };
