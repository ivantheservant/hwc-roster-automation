/**
 * 第一百一十九輪批次 AF 組：生成之後「有沒有問題、是哪一格、為甚麼、可以怎樣做」。
 *
 * 完成窗、狀態卡、職事表工作表「⚠ 未能安排」一格的備註（第一百二十輪 BD 組）用同一個計算：讀最新一版的派工紀錄，再用生成器現有的逐人規則判斷
 * （`evaluateViolations_()`）即時計算，不另寫一套規則，亦不記住生成當時的文字——
 * 所以那些格填好、儲存之後，提示自然消失。
 *
 *   gaps       系統應該排而排不到人的格（`summariseBlankAssignments_()` 的 genuineGapCells）
 *   accepted   為免留空而違反「除非人手不足」規則的格（只列系統排的，不列人手填、預先安排的）
 *   softCount  未能完全做到「盡量」規則的格數（只有總數）
 *   teamNotes  影音組合在某些月份沒有共同主日（不是錯誤，只說明情況）
 */

/** 逐人不能擔任的原因（一定遵守的規則）⇒ 短句，放在「N 人」之後。 */
const FOLLOW_UP_BLOCK_LABELS = {
  [RULE_IDS.UNAVAILABLE]: '不能服侍',
  [RULE_IDS.ELIGIBILITY]: '當日沒有所需身分',
  [RULE_IDS.ROLE_REQUIRED]: '當日沒有所需身分',
  [RULE_IDS.PERSON_POST_EXCLUDED]: '暫時不做這個崗位',
  [RULE_IDS.DISTINCT_SLOT]: '已在同一崗位的另一格',
  [RULE_IDS.TEAM_OUTSIDE_HARD]: '只在影音組合週事奉',
  [RULE_IDS.BACKING_SINGER_HARD]: '當日要協唱',
  [RULE_IDS.CHOIR_SUNDAY]: '當日詩班獻詩',
  [RULE_IDS.POST_MAX_PER_PERSON]: '這一季已達這個崗位的次數上限',
  [RULE_IDS.MAX_PER_QUARTER]: '這一季已達次數上限',
  [RULE_IDS.NO_CONSECUTIVE]: '上一個主日已做這個崗位',
  [RULE_IDS.ANNOUNCE_CHAIR_OTHER]: '當日主席不是堂委或執事，報告只由堂委負責'
};

/** 「除非人手不足」的規則 ⇒ 完成窗寫的規則內容。 */
const FOLLOW_UP_RULE_TEXT = {
  [RULE_IDS.NO_CONSECUTIVE]: '連續兩個主日做同一個崗位',
  [RULE_IDS.CHOIR_SUNDAY]: '詩班獻詩的主日，詩班成員仍要擔任崗位',
  [RULE_IDS.TEAM_OUTSIDE_SOFT]: '影音組合不是一起事奉的主日，仍做組合的崗位',
  [RULE_IDS.TEAM_WEEK]: '影音組合一起事奉的主日，這個崗位由其他人做',
  [RULE_IDS.TEAM_HANDOFF]: '影音組合一起事奉的主日，這個崗位未能交給名單上另一位',
  [RULE_IDS.BACKING_SINGER_SOFT]: '領詩當日的協唱仍要擔任其他崗位',
  [RULE_IDS.ANNOUNCE_SAME_AS_CHAIR]: '報告沒有和主席由同一人負責',
  [RULE_IDS.COMBINED_FOLLOW_CHAIR]: '合堂主日的讀經沒有由主席擔任'
};

const FOLLOW_UP_AVAILABLE_LABEL = '當日可以做';
/** 特別主日鎖定了崗位，而那一格沒有現有的人。 */
const LOCKED_GAP_REASON_TEXT = '這個特別主日鎖定了這個崗位，但沒有現有的人可以保留。';
/** 計算不到逐人原因時的說法（不可以退回規則代號）。 */
const GAP_REASON_FALLBACK_TEXT = '系統找不到當日可以擔任這個崗位的人，需要人手處理。';

/**
 * 一個崗位某一格的名稱（多過一格才加編號）。
 * @param {Object[]} posts
 * @param {string} postId
 * @param {number} slotIndex
 * @returns {string}
 */
function followUpCellName_(posts, postId, slotIndex) {
  const post = findPost_(posts, postId);
  if (!post) return postId;
  return post.postNameTC + (post.slotCount > 1 ? String(slotIndex) : '');
}

/**
 * 由全季派工重建某一格的排表狀態（不計那一格自己），交給 `evaluateViolations_()` 用。**純函式。**
 * @param {Object} context 生成器 context
 * @param {Object[]} assignments 全季派工
 * @returns {function(Object): Object} (派工) ⇒ state
 */
function followUpStateBuilder_(context, assignments) {
  const byDate = {};
  assignments.forEach(function (a) {
    if (a.personId) (byDate[a.serviceDate] = byDate[a.serviceDate] || []).push(a);
  });
  const dates = context.serviceDates.map(function (d) { return d.serviceDate; });
  const postsOf = function (list) {
    const out = {};
    list.forEach(function (a) { (out[a.postId] = out[a.postId] || []).push(a.personId); });
    return out;
  };
  // 組合週＝那一日全組都做着組合的崗位（和儲存檢查同一個定義）
  const teamPlan = { byTeam: {}, handoff: {}, missing: {} };
  ((context.teams && context.teams.list) || []).forEach(function (team) {
    teamPlan.byTeam[team.teamId] = dates.filter(function (d) { return isFullTeamOn_(team, byDate[d] || []); });
    teamPlan.handoff[team.teamId] = teamHandoffPostId_({ members: teamPlanMembers_(context, team) }, context.posts);
  });
  const prior = context.priorWeeks || [];
  return function (cell) {
    const others = assignments.filter(function (a) { return a.personId && a !== cell; });
    const today = (byDate[cell.serviceDate] || []).filter(function (a) { return a !== cell; });
    const weekByPerson = {};
    today.forEach(function (a) { (weekByPerson[a.personId] = weekByPerson[a.personId] || []).push(a.postId); });
    const quarterCount = {};
    const postCount = {};
    others.forEach(function (a) {
      quarterCount[a.personId] = (quarterCount[a.personId] || 0) + 1;
      postCount[a.personId + '|' + a.postId] = (postCount[a.personId + '|' + a.postId] || 0) + 1;
    });
    const i = dates.indexOf(cell.serviceDate);
    return {
      context: context,
      post: findPost_(context.posts, cell.postId),
      slot: cell.slotIndex,
      serviceDate: context.serviceDates[i],
      weekByPost: postsOf(today),
      weekByPerson: weekByPerson,
      sameDayReserved: {},
      previousWeek: i > 0 ? withoutFollowChairs_(context, context.serviceDates[i - 1], postsOf(byDate[dates[i - 1]] || [])) : (prior.length > 0 ? prior[prior.length - 1] : {}),
      quarterCount: quarterCount,
      postCount: postCount,
      lastServed: {},
      ratioState: { chairEqAnnounce: 0, announceConsecutive: 0, weeksCounted: 0, dualQualified: 0, dualAssigned: 0 },
      teamPlan: teamPlan
    };
  };
}

/**
 * 某一日全組是不是都做着自己的組合崗位。**純函式。**
 * @param {Object} team 組合
 * @param {Object[]} rows 那一日的派工
 * @returns {boolean}
 */
function isFullTeamOn_(team, rows) {
  return isFullTeamServing_(team, function (id) {
    return rows.filter(function (a) { return a.personId === id; }).map(function (a) { return a.postId; });
  });
}

/**
 * 一格排不到人的原因：名單上每一位的情況及統計。**純函式**（用 `evaluateViolations_()` 判斷）。
 * @param {Object} state `followUpStateBuilder_()` 的結果
 * @returns {{reason: string, people: string[]}}
 */
function explainGapCell_(state) {
  const ctx = state.context;
  // 第一百二十二輪批次 DA 組：合堂主日跟主席的格只看當日主席
  const follow = followCellOfState_(state);
  if (follow && follow.chairs.some(function (c) { return c.personId; })) return explainFollowGap_(state, follow);
  const pool = (ctx.eligibility.byPost[state.post.postId] || []).filter(function (id) { return !!ctx.peopleById[id]; });
  if (pool.length === 0) return { reason: '名單上沒有人。', people: [] };
  const counts = {};
  const order = [];
  const people = pool.map(function (id) {
    const hard = evaluateViolations_(id, state).filter(function (v) { return v.level === RULE_LEVELS.HARD; })[0];
    const label = !hard ? FOLLOW_UP_AVAILABLE_LABEL : describeFollowUpBlock_(hard, id, state);
    if (!counts[label]) { counts[label] = 0; order.push(label); }
    counts[label]++;
    return ctx.peopleById[id].nameTC + '：' + label;
  });
  order.sort(function (a, b) { return counts[b] - counts[a]; });
  return {
    reason: '名單上 ' + pool.length + ' 人：' + order.map(function (l) { return counts[l] + ' 人' + l; }).join('、') + '。',
    people: people
  };
}

/**
 * 一格派工紀錄 ⇒ 排不到人的原因。完成窗、狀態卡、工作表備註全部經這裏。**純函式。**
 * @param {function(Object): Object} stateOf `followUpStateBuilder_()` 的結果
 * @param {Object} cell 派工紀錄
 * @returns {{reason: string, people: string[]}}
 */
function explainGapAssignment_(stateOf, cell) {
  return cell.assignSource === ASSIGN_SOURCE.LOCKED
    ? { reason: LOCKED_GAP_REASON_TEXT, people: [] }
    : explainGapCell_(stateOf(cell));
}

/**
 * 逐格寫出排不到人的原因，供工作表備註使用。計算失敗不可以令生成或套用失敗 ⇒ 改用一句通用說明。
 * @param {Object} context 生成器或 fine-tune context
 * @param {Object[]} assignments 全季派工（最後結果）
 * @returns {function({serviceDate: string, postId: string, slotIndex: number}): ?string}
 *   回傳 null ＝ 那一格不是「未能安排」
 */
function gapReasonLookup_(context, assignments) {
  const keyOf = function (c) { return cellKey_(c.serviceDate, c.postId, c.slotIndex); };
  const gaps = {};
  try {
    summariseBlankAssignments_(assignments).genuineGapCells.forEach(function (c) { gaps[keyOf(c)] = true; });
  } catch (err) {
    log_('WARN', 'gapReasonLookup_：分不出哪些格排不到人：' + err.message);
  }
  let byKey = null;
  let stateOf = null;
  return function (cell) {
    const key = keyOf(cell);
    if (!gaps[key]) return null;
    try {
      if (!stateOf) {
        // fine-tune context 沒有個人配額（「盡量」規則才用到，不影響排不到人的原因）
        stateOf = followUpStateBuilder_(Object.assign({ quotaByPerson: {} }, context), assignments);
        byKey = {};
        assignments.forEach(function (a) { byKey[keyOf(a)] = a; });
      }
      return explainGapAssignment_(stateOf, byKey[key]).reason;
    } catch (err) {
      log_('WARN', 'gapReasonLookup_：' + key + ' 計算不到原因：' + err.message);
      return GAP_REASON_FALLBACK_TEXT;
    }
  };
}

/**
 * 套用申報之後找不到替補的格：在原有的說明後面加上名單上各人的情況。就地修改。
 * @param {Object} context fine-tune context（已包括今次申報的不能服侍日子）
 * @param {Object[]} assignments 套用之後的全季派工
 * @param {Array<{serviceDate: string, postId: string, slotIndex: number, reason: string}>} cells 待補格
 * @returns {void}
 */
function addGapReasons_(context, assignments, cells) {
  if (cells.length === 0) return;
  const reasonOf = gapReasonLookup_(context, assignments);
  cells.forEach(function (c) { c.reason += '。' + (reasonOf(c) || GAP_REASON_FALLBACK_TEXT); });
}

/**
 * 生成之後：排不到人的格，警告（＝工作表備註）改用最後結果計算的原因。
 * 生成途中的原因只反映當時排到哪裏，和完成窗、狀態卡按整份表計算的不會一樣。
 * @param {Object} context 生成器 context
 * @param {{assignments: Object[], warnings: Object[]}} roster `buildRoster_()` 的結果
 * @returns {Object[]} 新的警告清單
 */
function explainGapWarnings_(context, roster) {
  const reasonOf = gapReasonLookup_(context, roster.assignments);
  return roster.warnings.map(function (w) {
    const reason = reasonOf(w);
    return reason === null ? w : Object.assign({}, w, { reason: reason });
  });
}

/** 一項違規 ⇒ 短句。同日已有其他崗位的，寫出是哪個崗位。 */
function describeFollowUpBlock_(violation, personId, state) {
  if (violation.ruleId === RULE_IDS.SAME_DAY_EXCLUSIVE || violation.ruleId === RULE_IDS.MUTEX_GROUP) {
    const names = (state.weekByPerson[personId] || []).map(function (id) { return followUpCellName_(state.context.posts, id, ''); });
    return names.length > 0 ? '當日已安排' + names.join('、') : '當日已有其他崗位';
  }
  return FOLLOW_UP_BLOCK_LABELS[violation.ruleId] || violation.reason;
}

/**
 * 一個主日不可以一起事奉的原因，寫明是哪一位。**純函式。**
 * @param {Object} context 生成器 context
 * @param {Object[]} blocks `teamWeekBlocksOn_()` 的結果
 * @param {number} memberCount 組合人數
 * @returns {string} 例如「甲、乙不能服侍」「甲領詩」「詩班獻詩」
 */
function describeTeamWeekBlocks_(context, blocks, memberCount) {
  if (blocks.some(function (b) { return b.kind === 'COMBINED'; })) return '合堂或這一週不用排';
  const nameOf = function (id) { return context.peopleById[id] ? context.peopleById[id].nameTC : id; };
  const groups = [];
  blocks.forEach(function (b) {
    const post = b.postId ? followUpCellName_(context.posts, b.postId, '') : '';
    const text = { UNAVAILABLE: '不能服侍', PREASSIGNED: post, BACKING: '協唱', CHOIR: '參加詩班獻詩', OTHER: post + '已預先安排其他人' }[b.kind];
    let g = groups.filter(function (x) { return x.text === text; })[0];
    if (!g) { g = { kind: b.kind, text: text, names: [] }; groups.push(g); }
    g.names.push(nameOf(b.personId));
  });
  return groups.map(function (g) {
    if (g.kind === 'OTHER') return g.text;
    if (g.kind === 'CHOIR' && g.names.length === memberCount) return '詩班獻詩';
    return g.names.join('、') + g.text;
  }).join('；');
}

/**
 * 影音組合在哪些月份沒有一起事奉，為甚麼，以及那些月份的崗位有沒有留空。**純函式。**
 * @param {Object} context 生成器 context
 * @param {Object[]} assignments 全季派工
 * @param {Object[]} gapCells 排不到人的格
 * @returns {Array<{text: string, warn: boolean, days: string[]}>} 每個組合最多一項
 */
function buildTeamNotes_(context, assignments, gapCells) {
  const out = [];
  ((context.teams && context.teams.list) || []).forEach(function (team) {
    const members = teamPlanMembers_(context, team);
    if (members.length < 2) return;
    const months = [];
    const byMonth = {};
    context.serviceDates.forEach(function (sd) {
      const m = sd.serviceDate.slice(0, 7);
      if (!byMonth[m]) { byMonth[m] = []; months.push(m); }
      byMonth[m].push(sd);
    });
    const missing = months.filter(function (m) {
      return !byMonth[m].some(function (sd) {
        return isFullTeamOn_({ members: members }, assignments.filter(function (a) { return a.serviceDate === sd.serviceDate; }));
      });
    });
    if (missing.length === 0) return;
    let allBlocked = true;
    const days = [];
    missing.forEach(function (m) {
      byMonth[m].forEach(function (sd) {
        const blocks = teamWeekBlocksOn_(context, members, sd);
        if (blocks.length === 0) allBlocked = false;
        days.push(sameDayHumanDate_(sd.serviceDate) + '：' + (blocks.length > 0
          ? describeTeamWeekBlocks_(context, blocks, members.length)
          : '名單上可以，但有成員要做其他崗位，或者組合的崗位由其他人做'));
      });
    });
    const count = { 2: '兩', 3: '三', 4: '四' };
    const how = count[members.length] || (' ' + members.length + ' ');
    const names = members.map(function (x) { return context.peopleById[x.personId].nameTC; }).join('、');
    const monthText = missing.map(function (m) { return Number(m.slice(5)) + ' 月'; }).join('、');
    const these = missing.length === 1 ? '這個月' : '這' + (count[missing.length] || missing.length) + '個月';
    const postIds = [];
    members.forEach(function (x) { x.postIds.forEach(function (id) { if (postIds.indexOf(id) === -1) postIds.push(id); }); });
    const blank = gapCells.filter(function (c) { return postIds.indexOf(c.postId) !== -1 && missing.indexOf(c.serviceDate.slice(0, 7)) !== -1; });
    out.push({
      text: names + '在 ' + monthText
        + (allBlocked ? '沒有' + how + '人都可以的主日，所以' + these + '沒有安排他們一起事奉。' : '沒有安排到一起事奉。')
        + (blank.length === 0
          ? postIds.map(function (id) { return followUpCellName_(context.posts, id, ''); }).join('、') + '已由其他人擔任，沒有留空。'
          : '其中 ' + blank.map(function (c) { return sameDayHumanDate_(c.serviceDate) + '的' + followUpCellName_(context.posts, c.postId, c.slotIndex); }).join('、') + '留空。'),
      warn: blank.length > 0,
      days: days
    });
  });
  return out;
}

/**
 * 全部跟進事項。**純函式。**
 * @param {Object} context 生成器 context
 * @param {Object[]} assignments 全季派工（serviceDate、postId、slotIndex、personId、personName、assignSource、ruleFlags）
 * @returns {{gaps: Object[], accepted: string[], softCount: number, teamNotes: Object[]}}
 */
function buildRosterFollowUp_(context, assignments) {
  const stateOf = followUpStateBuilder_(context, assignments);
  const keyOf = function (c) { return cellKey_(c.serviceDate, c.postId, c.slotIndex); };
  const known = {};
  context.serviceDates.forEach(function (d) { known[d.serviceDate] = true; });
  const usable = assignments.filter(function (a) { return known[a.serviceDate] && !!findPost_(context.posts, a.postId); });
  const byKey = {};
  usable.forEach(function (a) { byKey[keyOf(a)] = a; });
  const gapCells = summariseBlankAssignments_(usable).genuineGapCells;

  const gaps = gapCells.map(function (c) {
    const cell = byKey[keyOf(c)];
    const why = explainGapAssignment_(stateOf, cell);
    return { serviceDate: c.serviceDate, postId: c.postId, slotIndex: c.slotIndex,
      label: sameDayHumanDate_(c.serviceDate) + '　' + followUpCellName_(context.posts, c.postId, c.slotIndex),
      reason: why.reason, people: why.people };
  });

  const accepted = [];
  let softCount = 0;
  usable.forEach(function (a) {
    if (!a.personId || (a.assignSource !== ASSIGN_SOURCE.AUTO && a.assignSource !== ASSIGN_SOURCE.FORCED)) return;
    const semi = [];
    evaluateViolations_(a.personId, stateOf(a)).forEach(function (v) {
      const text = FOLLOW_UP_RULE_TEXT[v.ruleId] || v.reason;
      if (v.level === RULE_LEVELS.SEMI_HARD && semi.indexOf(text) === -1) semi.push(text);
    });
    if (semi.length > 0) {
      accepted.push(sameDayHumanDate_(a.serviceDate) + '　' + followUpCellName_(context.posts, a.postId, a.slotIndex) + '：'
        + (context.peopleById[a.personId] ? context.peopleById[a.personId].nameTC : a.personName) + '（' + semi.join('；') + '）');
    }
    if ((a.ruleFlags || []).some(function (id) {
      const rule = (context.rules || {})[id] || {};
      return ruleLevelOf_(context.rules, id) === RULE_LEVELS.SOFT
        && String(rule[COLUMNS.RULE_SETTINGS.ON_VIOLATION] || ON_VIOLATION.WARN).toUpperCase() !== ON_VIOLATION.IGNORE;
    })) softCount++;
  });
  return { gaps: gaps, accepted: accepted, softCount: softCount, teamNotes: buildTeamNotes_(context, usable, gapCells) };
}

/**
 * 讀某一版的派工，計算跟進事項。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @returns {Object} `buildRosterFollowUp_()` 的結果，加 versionNo
 */
function readRosterFollowUp_(quarterId, versionNo) {
  const context = buildGeneratorContext_(quarterId);
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const C = COLUMNS.ROSTER_ASSIGNMENTS;
  const rows = readSheet_(SHEETS.ROSTER_ASSIGNMENTS).filter(function (r) {
    return r[C.QUARTER_ID] === quarterId && Number(r[C.VERSION_NO]) === Number(versionNo);
  }).map(function (r) {
    return { serviceDate: toDateString_(r[C.SERVICE_DATE], timezone), postId: r[C.POST_ID], slotIndex: Number(r[C.SLOT_INDEX]),
      personId: r[C.PERSON_ID] || '', personName: r[C.PERSON_NAME_SNAPSHOT] || '', assignSource: r[C.ASSIGN_SOURCE],
      ruleFlags: splitList_(r[C.RULE_FLAGS]) };
  });
  const out = buildRosterFollowUp_(context, rows);
  out.versionNo = Number(versionNo);
  return out;
}

/** 生成完成窗用：計算失敗不可以令已經成功的生成變成失敗 ⇒ 回傳 {error}。 */
function readRosterFollowUpSafe_(quarterId, versionNo) {
  try {
    return readRosterFollowUp_(quarterId, versionNo);
  } catch (err) {
    log_('WARN', '計算排不到人的格失敗：' + err.message);
    return { error: err.message };
  }
}

/**
 * 供前端呼叫：狀態卡的跟進事項（按最新一版即時計算）。**純讀取。**
 * @param {string} quarterId 季度 ID
 * @returns {?Object} 未有版本 ⇒ null
 */
function apiGetRosterFollowUp(quarterId) {
  assertWebAppRequestAllowed_('apiGetRosterFollowUp');
  beginSheetReadMemo_();
  try {
    const id = String(quarterId || '').trim();
    const versionNo = findLatestVersionNo_(id);
    return versionNo < 0 ? null : readRosterFollowUp_(id, versionNo);
  } finally {
    endSheetReadMemo_();
  }
}
