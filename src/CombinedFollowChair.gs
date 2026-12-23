/**
 * 第一百二十二輪批次 DA 組：合堂主日，讀經由當日主席擔任（規則 SEMI_COMBINED_FOLLOW_CHAIR）。
 *
 * 哪些崗位要跟主席由 Config `COMBINED_FOLLOW_CHAIR_POST_IDS` 決定（預設讀經），不寫死；填 NONE ⇒ 關閉。
 * 合堂主日有兩個來源：ServiceDates.CombinedKind 有值，或者有生效中的合堂特別主日（isCombinedSunday_()）。
 * 讀主日的時候（readServiceDatesNormalized_()）已經把要跟主席的崗位寫入 `followChairPostIds`，非合堂主日是空陣列，
 * 所以生成、調整、核對、人手檢查、匯入用的是同一份設定；這裏的函式遇到空陣列立即回傳，其他主日完全不受影響。
 *
 *   主席有 PersonID     ⇒ 讀經是同一人。只限這一格，他不需要在讀經的名單上（isFollowChairPerson_()）。
 *   主席留空            ⇒ 讀經一起留空，原因是 COMBINED_FOLLOW_CHAIR（等候通知，不是「系統排不到」）。
 *   主席是名單外的文字  ⇒ 不自動填，原因是 COMBINED_FOLLOW_CHAIR_OUTSIDE，請幹事自行填寫。
 *
 * 這一格不檢查「同一崗位不連續兩週」「堂委集中在指定崗位」；詩班獻詩日用主席崗位的例外來判斷。
 * 不能服侍、暫時不做某崗位、身分要求、每人每季崗位上限照舊有效：主席當日不能讀經 ⇒ 留空並列出原因，由幹事決定。
 */

/** 跟主席的預設崗位（Config 留空時用）。 */
const COMBINED_FOLLOW_CHAIR_POST_IDS_DEFAULT = 'SCRIPTURE';

/** 留空原因：主席仍未定，等候執事會通知。不是可以違反的規則，所以不放在 RULE_IDS。 */
const COMBINED_FOLLOW_CHAIR_FLAG = 'COMBINED_FOLLOW_CHAIR';

/** 留空原因：主席是名單外的文字，系統不會自動填。 */
const COMBINED_FOLLOW_OUTSIDE_FLAG = 'COMBINED_FOLLOW_CHAIR_OUTSIDE';

/** 選主席時，候選人當日不可以做跟主席的崗位 ⇒ 先考慮其他人。和 CHAIR_ANNOUNCE_GAP_PENALTY 同級，小於準硬規則。 */
const CHAIR_FOLLOW_GAP_PENALTY = 500;

/* ───────────────────────── 設定、合堂主日 ───────────────────────── */

/**
 * 解析 Config 值。**純函式。**
 * @param {*} raw Config 值
 * @returns {string[]} PostID（去空白、去重）；NONE ⇒ []
 */
function parseCombinedFollowChairPostIds_(raw) {
  return parseCombinedNoAutoPostIds_(raw === undefined || raw === null || String(raw).trim() === ''
    ? COMBINED_FOLLOW_CHAIR_POST_IDS_DEFAULT : raw);
}

/** Config `COMBINED_FOLLOW_CHAIR_POST_IDS`；沒有這一格 ⇒ 預設值。 */
function readCombinedFollowChairPostIds_() {
  return parseCombinedFollowChairPostIds_(
    getConfig_(CONFIG_KEYS.COMBINED_FOLLOW_CHAIR_POST_IDS, COMBINED_FOLLOW_CHAIR_POST_IDS_DEFAULT));
}

/**
 * 某個主日是不是合堂主日。**純函式，讀經跟主席唯一的合堂判斷。**
 * @param {string} combinedKind ServiceDates.CombinedKind（已去空白）
 * @param {string} dateStr 主日 yyyy-MM-dd
 * @param {Object.<string, boolean>} specialDates readCombinedSpecialDates_() 的結果
 * @returns {boolean}
 */
function isCombinedSunday_(combinedKind, dateStr, specialDates) {
  return !!combinedKind || !!(specialDates || {})[dateStr];
}

/**
 * 有生效中的合堂特別主日的日期（特別主日總開關關閉 ⇒ 沒有）。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {Object.<string, boolean>}
 */
function readCombinedSpecialDates_(quarterId, timezone) {
  const out = {};
  readSpecialSundays_(quarterId).forEach(function (row) {
    if (!isTrueValue_(row[COLUMNS.SPECIAL_SUNDAYS.ACTIVE]) || !isCombinedSpecialSunday_(row)) return;
    const dateStr = toDateString_(row[COLUMNS.SPECIAL_SUNDAYS.SERVICE_DATE], timezone);
    if (dateStr) out[dateStr] = true;
  });
  return out;
}

/* ───────────────────────── 判斷 ───────────────────────── */

/**
 * 主席崗位：規則 ParamJSON `chairPostId`；沒有填 ⇒ SOFT_CHAIR_EQ_ANNOUNCE 的第一個崗位（和「報告跟主席」同一個來源）。
 * @param {Object} ctx 規則 context（rules、posts）
 * @returns {string} 找不到 ⇒ ''（規則不生效）
 */
function combinedFollowChairPostIdOf_(ctx) {
  const rules = (ctx && ctx.rules) || {};
  const pairRule = rules[RULE_IDS.CHAIR_EQ_ANNOUNCE];
  const id = String(readRuleParams_(rules, RULE_IDS.COMBINED_FOLLOW_CHAIR).chairPostId || '').trim()
    || (pairRule ? splitList_(pairRule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS])[0] : '') || '';
  return id && findPost_((ctx && ctx.posts) || [], id) ? id : '';
}

/**
 * 某個主日的某個崗位是不是跟主席。**純函式**，全部入口唯一的判斷。
 * @param {Object} ctx 規則 context（rules、posts）
 * @param {Object} serviceDate 主日（有 followChairPostIds）
 * @param {string} postId 崗位
 * @returns {?{chairPostId: string, postId: string, postNameTC: string}} 不適用 ⇒ null
 */
function combinedFollowPairFor_(ctx, serviceDate, postId) {
  if (!serviceDate || (serviceDate.followChairPostIds || []).indexOf(postId) === -1) return null;
  if (!isRuleActiveOn_((ctx && ctx.rules) || {}, RULE_IDS.COMBINED_FOLLOW_CHAIR, serviceDate.serviceDate)) return null;
  const post = findPost_((ctx && ctx.posts) || [], postId);
  if (!post || isManualFillPost_(post)) return null;
  const chairPostId = combinedFollowChairPostIdOf_(ctx);
  if (!chairPostId || chairPostId === postId) return null;
  return { chairPostId: chairPostId, postId: postId, postNameTC: post.postNameTC || postId };
}

/** 同上，用日期查 context 的主日。 */
function combinedFollowPairOn_(ctx, dateStr, postId) {
  const sd = ((ctx && ctx.serviceDates) || []).filter(function (d) { return d.serviceDate === dateStr; })[0];
  return combinedFollowPairFor_(ctx, sd, postId);
}

/** 這一季有沒有主日要跟主席。沒有 ⇒ 其他函式全部不用做。 */
function hasCombinedFollowDates_(ctx) {
  return ((ctx && ctx.serviceDates) || []).some(function (d) { return (d.followChairPostIds || []).length > 0; });
}

/**
 * 某個主日的主席（包括名單外的文字）。**純函式。**
 * @param {Object[]} cells 派工 {serviceDate, postId, slotIndex, personId, freeText／personName}
 * @param {string} dateStr 主日
 * @param {string} chairPostId 主席崗位
 * @returns {Array<{personId: string, name: string}>} 按位置次序
 */
function chairsOnDate_(cells, dateStr, chairPostId) {
  return (cells || []).filter(function (c) {
    return c && c.serviceDate === dateStr && c.postId === chairPostId && (c.personId || cellFreeTextOf_(c));
  }).sort(function (a, b) { return Number(a.slotIndex) - Number(b.slotIndex); }).map(function (c) {
    return { personId: c.personId || '', name: cellFreeTextOf_(c) };
  });
}

/**
 * 名單例外的唯一判斷：這個人是不是當日主席，因此可以做這一格而不需要在名單上。**純函式。**
 * @param {?Object} follow followChairOn_()／followCellOfState_() 的結果
 * @param {string} personId 人
 * @returns {boolean}
 */
function isFollowChairPerson_(follow, personId) {
  return !!follow && !!personId && follow.chairs.some(function (c) { return c.personId === personId; });
}

/**
 * 一份派工之中，這一格跟主席的情況。**純函式。**
 * @param {Object[]} cells 派工
 * @param {Object} ctx 規則 context
 * @param {string} dateStr 主日
 * @param {string} postId 崗位
 * @returns {?{pair: Object, chairs: Array<{personId: string, name: string}>}} 不適用 ⇒ null
 */
function followChairOn_(cells, ctx, dateStr, postId) {
  const pair = combinedFollowPairOn_(ctx, dateStr, postId);
  return pair ? { pair: pair, chairs: chairsOnDate_(cells, dateStr, pair.chairPostId) } : null;
}

/**
 * 逐格查「跟主席」用的查找函式（同一格只計算一次）。整季沒有要跟主席的主日 ⇒ 一律 null。
 * @param {Object[]} cells 派工
 * @param {Object} ctx 規則 context
 * @returns {function(Object): ?Object} (格) ⇒ followChairOn_() 的結果
 */
function followChairLookup_(cells, ctx) {
  if (!hasCombinedFollowDates_(ctx)) return function () { return null; };
  const memo = {};
  return function (cell) {
    const key = cell.serviceDate + '|' + cell.postId;
    if (memo[key] === undefined) memo[key] = followChairOn_(cells, ctx, cell.serviceDate, cell.postId);
    return memo[key];
  };
}

/** 詩班獻詩日的例外（CHOIR_SUNDAY_ALLOWED）要用哪個崗位查：主席做的這一格用主席崗位，其他照舊。 */
function choirCheckPostId_(follow, personId, postId) {
  return isFollowChairPerson_(follow, personId) ? follow.pair.chairPostId : postId;
}

/* ───────────────────────── 文字 ───────────────────────── */

/** 規則的一句，例如「合堂主日由主席讀經」。 */
function combinedFollowPhrase_(postNameTC) {
  const name = postNameTC || '讀經';
  return name.indexOf('讀經') !== -1 ? '合堂主日由主席讀經' : '合堂主日由主席擔任' + name;
}

/** 一格的 ruleFlags 有沒有「跟主席而留空」的原因。 */
function isCombinedFollowFlags_(flags) {
  const list = flags || [];
  return list.indexOf(COMBINED_FOLLOW_CHAIR_FLAG) !== -1 || list.indexOf(COMBINED_FOLLOW_OUTSIDE_FLAG) !== -1;
}

/**
 * 等候類留空的一句（備註、公開檢視的提示、檢查結果共用）。**純函式。**
 * @param {string[]} flags 那一格的 ruleFlags
 * @param {string=} postNameTC 崗位名稱
 * @returns {string}
 */
function combinedWaitTextOf_(flags, postNameTC) {
  const list = flags || [];
  if (list.indexOf(COMBINED_FOLLOW_OUTSIDE_FLAG) !== -1) {
    return combinedFollowPhrase_(postNameTC) + '，主席不在名單上，請自行填寫' + (postNameTC || '讀經');
  }
  if (list.indexOf(COMBINED_FOLLOW_CHAIR_FLAG) !== -1) return combinedFollowPhrase_(postNameTC) + '，留待執事會通知';
  return COMBINED_WAIT_TEXT_TC;
}

/**
 * 跟主席的崗位名稱（按 Posts 次序），用「、」分隔；沒有 ⇒ ''。
 * @param {Object[]} posts 已正規化的崗位
 * @param {string[]} postIds Config 的崗位
 * @returns {string}
 */
function describeCombinedFollowPosts_(posts, postIds) {
  return describeCombinedNoAutoPosts_(posts, postIds);
}

/**
 * 〔合堂主日〕視窗的一句說明。規則關閉或讀不到 ⇒ 空字串（不影響視窗）。
 * @returns {string}
 */
function readCombinedFollowNoteSafe_() {
  try {
    const rules = readRules_();
    if (!isRuleEnabledAllowingDefault_(rules, RULE_IDS.COMBINED_FOLLOW_CHAIR)) return '';
    const posts = readPostsNormalized_();
    if (!combinedFollowChairPostIdOf_({ rules: rules, posts: posts })) return '';
    const names = describeCombinedFollowPosts_(posts, readCombinedFollowChairPostIds_());
    return names ? names + '由當日主席擔任（不需要在' + names + '名單上）；主席未定，' + names + '亦會留空。' : '';
  } catch (err) {
    log_('WARN', '合堂主日視窗讀不到跟主席的崗位：' + err.message);
    return '';
  }
}

/**
 * 規則審閱表「現時設定」一句。**純函式。**
 * @param {Object} rules RuleSettings 對照表
 * @param {Object[]} posts 已正規化的崗位
 * @param {string[]} postIds Config 的崗位
 * @returns {{text: string, active: boolean}}
 */
function describeCombinedFollowForReview_(rules, posts, postIds) {
  if (postIds.length === 0) return { text: '開着，但設定了不需要跟主席（NONE），所以實際上沒有作用', active: false };
  const names = describeCombinedFollowPosts_(posts, postIds);
  if (!names || !combinedFollowChairPostIdOf_({ rules: rules, posts: posts })) {
    return { text: '開着，但找不到主席或要跟主席的崗位，所以實際上沒有作用', active: false };
  }
  return {
    text: '有生效：由 ' + ruleEffectiveFrom_(rules, RULE_IDS.COMBINED_FOLLOW_CHAIR) + ' 起的合堂主日，' + names
      + '由當日主席擔任；主席不需要在' + names + '名單上，主席未定就一起留空',
    active: isRuleEnabledAllowingDefault_(rules, RULE_IDS.COMBINED_FOLLOW_CHAIR)
  };
}

/* ───────────────────────── 檢查、核對 ───────────────────────── */

/**
 * 這一格沒有由當日主席擔任的原因。主席留空 ⇒ 不判斷。**純函式。**
 * @param {Object} ctx 規則 context
 * @param {string} dateStr 主日
 * @param {{pair: Object, chairs: Object[]}} follow followChairOn_() 的結果
 * @param {string} personId 現時這一格的人
 * @returns {string} 空字串＝沒有違反
 */
function judgeCombinedFollowChair_(ctx, dateStr, follow, personId) {
  if (!personId || follow.chairs.length === 0 || isFollowChairPerson_(follow, personId)) return '';
  const chair = follow.chairs[0];
  const name = follow.pair.postNameTC;
  const now = '現在是' + ruleExtrasNameOf_(ctx, personId);
  if (!follow.chairs.some(function (c) { return c.personId; })) {
    return combinedFollowPhrase_(name) + '，' + sameDayHumanDate_(dateStr) + '的主席' + chair.name
      + '不在名單上，系統不會自動填，' + now + '，請自行核對。';
  }
  return combinedFollowPhrase_(name) + '，' + sameDayHumanDate_(dateStr) + '應由主席'
    + follow.chairs.filter(function (c) { return c.personId; }).map(function (c) { return ruleExtrasNameOf_(ctx, c.personId); }).join('、')
    + '擔任，' + now + '。';
}

/**
 * 整份派工違反「合堂主日跟主席」的格，掛在跟主席的那一格。**純函式。**
 * @param {Object[]} cells 派工
 * @param {Object} ctx 規則 context
 * @returns {Array<{cell: Object, ruleId: string, reason: string}>}
 */
function findCombinedFollowChairConflicts_(cells, ctx) {
  if (!hasCombinedFollowDates_(ctx)) return [];
  const followOf = followChairLookup_(cells, ctx);
  const out = [];
  (cells || []).forEach(function (c) {
    if (!c || !c.personId) return;
    const follow = followOf(c);
    const reason = follow ? judgeCombinedFollowChair_(ctx, c.serviceDate, follow, c.personId) : '';
    if (reason) out.push({ cell: c, ruleId: RULE_IDS.COMBINED_FOLLOW_CHAIR, reason: reason });
  });
  return out;
}

/* ───────────────────────── 留空的格 ───────────────────────── */

/**
 * 跟主席的一格留空時的原因旗標。**純函式。**
 * @param {{chairs: Object[]}} follow followChairOn_() 的結果
 * @returns {string} 主席有 PersonID ⇒ ''（應該有人，是真正的空格）
 */
function followBlankFlagOf_(follow) {
  if (follow.chairs.length === 0) return COMBINED_FOLLOW_CHAIR_FLAG;
  return follow.chairs.some(function (c) { return c.personId; }) ? '' : COMBINED_FOLLOW_OUTSIDE_FLAG;
}

/**
 * 建立新版本之前，按現時的主席重新寫跟主席的空格的原因（就地修改）。
 * 上一版的旗標說的是上一版的主席：填了主席之後，讀經仍然空白就是真正的空格，不可以再寫「留待通知」。
 * @param {Object[]} assignments 新版本的全部格（有 ruleFlags）
 * @param {Object} ctx 規則 context
 * @returns {void}
 */
function refreshCombinedFollowFlags_(assignments, ctx) {
  const followOf = followChairLookup_(assignments, ctx);
  assignments.forEach(function (a) {
    if (a.personId || cellFreeTextOf_(a)) return;
    const flags = a.ruleFlags || [];
    const follow = isCombinedNoAutoCell_(ctx, a.serviceDate, a.postId) ? null : followOf(a);
    // 這一週本來就不設的格不改；已經不是跟主席的格，只改仍然帶着舊原因的
    if (isIntentionallyBlankCell_(flags) || (!follow && !isCombinedFollowFlags_(flags))) return;
    const flag = follow ? followBlankFlagOf_(follow) : '';
    a.ruleFlags = [flag || RULE_IDS.ELIGIBILITY];
    a.assignSource = ASSIGN_SOURCE.SKIPPED;
  });
}

/* ───────────────────────── 調整 ───────────────────────── */

/**
 * 〔請系統幫我調整〕：跟主席的一格只會建議當日主席，不會在名單上找其他人。
 * @param {Object} violation 要處理的格（personId＝現時的人，空格 ⇒ ''）
 * @param {Object[]} state 派工狀態
 * @param {Object} context fine-tune context
 * @param {{pair: Object, chairs: Object[]}} follow followChairOn_() 的結果
 * @returns {Object} 和 findReplacementPerson_() 同一形狀
 */
function findFollowChairReplacement_(violation, state, context, follow) {
  const phrase = combinedFollowPhrase_(follow.pair.postNameTC);
  const none = function (why) { return { personId: '', reason: phrase + '，' + why }; };
  const flag = followBlankFlagOf_(follow);
  if (flag === COMBINED_FOLLOW_CHAIR_FLAG) return none('主席仍未填，請先填主席');
  if (flag) return none('主席不在名單上，系統不會自動填，請自行填寫' + follow.pair.postNameTC);

  const key = cellKey_(violation.serviceDate, violation.postId, violation.slotIndex);
  const taken = state.filter(function (s) {
    return s.serviceDate === violation.serviceDate && s.postId === violation.postId && s.personId
      && cellKey_(s.serviceDate, s.postId, s.slotIndex) !== key;
  }).map(function (s) { return s.personId; });
  const existing = {};
  findStateViolations_(state, context).forEach(function (v) { existing[violationKey_(v)] = true; });
  const blocked = [];
  const choices = follow.chairs.filter(function (c) { return c.personId && taken.indexOf(c.personId) === -1; });
  for (let i = 0; i < choices.length; i++) {
    const id = choices[i].personId;
    const name = nameOfPersonId_(context, id);
    const hard = findStateViolations_(substituteCell_(state, key, id), context).filter(function (v) {
      if (v.severity !== RULE_LEVELS.HARD) return false;
      return cellKey_(v.serviceDate, v.postId, v.slotIndex) === key || !existing[violationKey_(v)];
    });
    if (hard.length > 0) {
      blocked.push('主席' + name + '：' + joinReasonParts_(hard.map(function (v) { return v.reason; })));
      continue;
    }
    if (id === violation.personId) continue;
    return { personId: id, reason: phrase + '，建議改派 ' + name, paired: null, pairs: [], sameDayPostIds: [], sameDayNote: '' };
  }
  return none((blocked.length > 0 ? blocked.join('；') + '，' : '') + '需要由你決定由誰擔任');
}

/**
 * 主席改為 `chairPersonId` 時，把跟主席的格一併改為同一人（空白的一併填上）。
 * @param {Object[]} state 目前的派工狀態
 * @param {Object} chairCell 主席那一格
 * @param {string} chairPersonId 新主席
 * @param {Object} context fine-tune context
 * @param {{isLocked: (function(Object): boolean)=}} opts isLocked(格)＝這一格不可以改（保留、已放行）
 * @returns {{state: Object[], pairs: Object[]}} state 已包括新主席；沒有要一併更換的格 ⇒ pairs 是空陣列
 */
function swapFollowersOfChair_(state, chairCell, chairPersonId, context, opts) {
  const chairKey = cellKey_(chairCell.serviceDate, chairCell.postId, chairCell.slotIndex);
  let next = substituteCell_(state, chairKey, chairPersonId);
  const pairs = [];
  const sd = (context.serviceDates || []).filter(function (d) { return d.serviceDate === chairCell.serviceDate; })[0];
  ((sd && sd.followChairPostIds) || []).forEach(function (postId) {
    const pair = combinedFollowPairFor_(context, sd, postId);
    if (!pair || pair.chairPostId !== chairCell.postId || isCombinedNoAutoCell_(context, sd.serviceDate, postId)) return;
    const special = (context.specialByDate || {})[sd.serviceDate] || {};
    if (getSkipReason_(findPost_(context.posts, postId), sd, { skipPostIds: special.skipPostIds || [] }, context.rules)) return;
    const follow = followChairOn_(next, context, sd.serviceDate, postId);
    const cells = next.filter(function (s) { return s.serviceDate === sd.serviceDate && s.postId === postId; });
    if (cells.some(function (s) { return s.personId === chairPersonId; })) return;
    const target = cells.filter(function (s) { return s.personId && !isFollowChairPerson_(follow, s.personId); })[0]
      || cells.filter(function (s) { return !s.personId && !cellFreeTextOf_(s); })[0];
    if (!target || target.kept || (opts && opts.isLocked && opts.isLocked(target))) return;
    const key = cellKey_(target.serviceDate, target.postId, target.slotIndex);
    next = substituteCell_(next, key, chairPersonId);
    pairs.push({
      key: key, serviceDateId: target.serviceDateId, serviceDate: target.serviceDate, postId: postId,
      slotIndex: target.slotIndex, fromPersonId: target.personId || '', personId: chairPersonId,
      ruleId: RULE_IDS.COMBINED_FOLLOW_CHAIR,
      reason: ruleExtrasPostNameOf_(context, pair.chairPostId) + '改為' + ruleExtrasNameOf_(context, chairPersonId) + '，'
        + combinedFollowPhrase_(pair.postNameTC) + '，所以兩格要一併更換（一起接受或一起拒絕）'
    });
  });
  return { state: next, pairs: pairs };
}

/**
 * 換主席時，跟主席的崗位及報告一併更換（swapAnnounceWithChair_() 只處理報告）。
 * @param {Object[]} state 目前的派工狀態
 * @param {Object} chairCell 主席那一格
 * @param {string} chairPersonId 新主席
 * @param {Object} context fine-tune context
 * @param {{isClean: function(Object[], string[]): boolean, isLocked: (function(Object): boolean)=}} opts 同 swapAnnounceWithChair_()
 * @returns {?{state: Object[], pairs: Object[]}} 做不到 ⇒ null
 */
function swapAllWithChair_(state, chairCell, chairPersonId, context, opts) {
  const followed = swapFollowersOfChair_(state, chairCell, chairPersonId, context, opts);
  const keys = followed.pairs.map(function (p) { return p.key; });
  if (keys.length > 0) {
    const chairKey = cellKey_(chairCell.serviceDate, chairCell.postId, chairCell.slotIndex);
    if (opts.isClean(followed.state, [chairKey].concat(keys))) return followed;
  }
  const swapped = swapAnnounceWithChair_(followed.state, chairCell, chairPersonId, context, {
    isLocked: opts.isLocked,
    isClean: function (trial, changed) { return opts.isClean(trial, changed.concat(keys)); }
  });
  return swapped ? { state: swapped.state, pairs: followed.pairs.concat([swapped.pair]) } : null;
}

/**
 * 儲存前檢查：這一格可以建議哪些人。合堂主日跟主席的格只會建議當日主席，其他格照名單。
 * @param {Object[]} state 派工狀態
 * @param {Object} context fine-tune context
 * @param {{serviceDate: string, postId: string}} cell 那一格
 * @returns {string[]} PersonID
 */
function suggestPoolFor_(state, context, cell) {
  const follow = followChairOn_(state, context, cell.serviceDate, cell.postId);
  return follow ? follow.chairs.map(function (c) { return c.personId; }).filter(Boolean)
    : (context.eligibility.byPost[cell.postId] || []);
}

/**
 * 名單下拉選單：合堂主日跟主席的那幾格，選單列出主席名單上的人（當日主席不一定在讀經名單上），再列原本的名單。
 * 沒有合堂主日 ⇒ 不做任何事。
 * @param {{rules: Object, posts: Object[], serviceDates: Object[]}} ctx 規則 context（空物件＝不適用）
 * @param {string} postId 這一欄（行）的崗位
 * @param {string[]} names 原本的選單
 * @param {function(string): string[]} namesOfPost (崗位)⇒ 名單上的名字（可以有空值）
 * @param {function(string): ?Object} cellOf (主日)⇒ 那一格的 Range；找不到 ⇒ null
 * @returns {number} 另外設定了幾格
 */
function applyFollowChairDropdowns_(ctx, postId, names, namesOfPost, cellOf) {
  if (!hasCombinedFollowDates_(ctx)) return 0;
  let count = 0;
  ctx.serviceDates.forEach(function (sd) {
    const pair = combinedFollowPairFor_(ctx, sd, postId);
    const range = pair ? cellOf(sd.serviceDate) : null;
    if (!range) return;
    const seen = {};
    const options = namesOfPost(pair.chairPostId).filter(Boolean).sort().concat(names).filter(function (n) {
      if (seen[n]) return false;
      seen[n] = true;
      return true;
    }).slice(0, GRID_DROPDOWN_MAX_OPTIONS);
    range.setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(options, true)
      .setAllowInvalid(true)
      .setHelpText(combinedFollowPhrase_(pair.postNameTC) + '：請填當日主席，他不需要在' + pair.postNameTC + '的名單上。')
      .build());
    count++;
  });
  return count;
}

/* ───────────────────────── 生成 ───────────────────────── */

/**
 * 生成時正在排的這一格跟主席的情況（主席包括預先安排、鎖定、本週已排的）。
 * @param {Object} state 排表狀態
 * @returns {?{pair: Object, chairs: Object[]}}
 */
function followCellOfState_(state) {
  const pair = combinedFollowPairFor_(state.context, state.serviceDate, state.post.postId);
  return pair ? { pair: pair, chairs: plannedPeopleOnPost_(state, pair.chairPostId) } : null;
}

/**
 * 合堂主日排崗位的次序：先主席，緊接着跟主席的崗位，其餘照 Posts 次序。其他主日 ⇒ 原來的陣列。
 * @param {Object} context 生成器 context
 * @param {Object} serviceDate 主日
 * @returns {Object[]} 崗位
 */
function postsInFollowOrder_(context, serviceDate) {
  const followers = context.posts.filter(function (p) { return !!combinedFollowPairFor_(context, serviceDate, p.postId); });
  if (followers.length === 0) return context.posts;
  const chairPostId = combinedFollowChairPostIdOf_(context);
  const out = [];
  context.posts.forEach(function (p) {
    if (followers.indexOf(p) !== -1) return;
    out.push(p);
    if (p.postId === chairPostId) followers.forEach(function (f) { out.push(f); });
  });
  return out;
}

/**
 * 一個主日排完之後，把派工排回 Posts 次序（次序沒有變過 ⇒ 不動）。就地修改。
 * @param {Object} context 生成器 context
 * @param {Object[]} assignments 全部派工
 * @param {number} from 這個主日由第幾項開始
 * @returns {void}
 */
function restorePostOrder_(context, assignments, from) {
  const order = {};
  context.posts.forEach(function (p, i) { order[p.postId] = i; });
  const week = assignments.splice(from).sort(function (a, b) {
    return (order[a.postId] - order[b.postId]) || (a.slotIndex - b.slotIndex);
  });
  week.forEach(function (a) { assignments.push(a); });
}

/**
 * 跟主席的一格由誰擔任：當日主席。不在名單上找其他人。
 * @param {Object} state 排表狀態
 * @param {{pair: Object, chairs: Object[]}} follow followCellOfState_() 的結果
 * @returns {{personId: string, violations: Object[], forced: boolean, reason: string, waitFlag: string}}
 *   waitFlag 有值 ⇒ 留空等候（不是「系統排不到」）；否則 personId 空白 ⇒ 主席當日不能擔任，reason 是原因
 */
function pickFollowChairPerson_(state, follow) {
  const none = { personId: '', violations: [], forced: false, reason: '', waitFlag: '' };
  const flag = followBlankFlagOf_(follow);
  if (flag) return Object.assign(none, { waitFlag: flag });
  const taken = (state.weekByPost || {})[state.post.postId] || [];
  const personId = follow.chairs.map(function (c) { return c.personId; }).filter(function (id) {
    return id && taken.indexOf(id) === -1;
  })[0];
  if (!personId) return Object.assign(none, { waitFlag: COMBINED_FOLLOW_CHAIR_FLAG });
  if (!state.context.peopleById[personId]) return Object.assign(none, { waitFlag: COMBINED_FOLLOW_OUTSIDE_FLAG });
  const violations = evaluateViolations_(personId, state);
  if (violations.some(function (v) { return v.level === RULE_LEVELS.HARD; })) {
    return Object.assign(none, { reason: combinedFollowPhrase_(follow.pair.postNameTC) + '，但主席當日不能擔任，需要由你決定' });
  }
  // 人選已經由主席決定，「盡量」一類的規則不用再提醒
  return Object.assign(none, { personId: personId,
    violations: violations.filter(function (v) { return v.level !== RULE_LEVELS.SOFT; }) });
}

/**
 * 生成器（evaluateViolations_）的準硬規則：
 * 排跟主席的崗位而不是當日主席；或者跟主席的崗位已經定下（預先安排、鎖定），而正在排的主席是另一人。
 * @param {string} personId 候選人
 * @param {Object} state 排表狀態
 * @returns {Object[]} makeViolation_() 的違規物件
 */
function evaluateCombinedFollowRules_(personId, state) {
  const sd = state.serviceDate;
  const postIds = sd.followChairPostIds || [];
  if (postIds.length === 0) return [];
  const ctx = state.context;
  const reasons = [];
  const own = followCellOfState_(state);
  if (own) reasons.push(judgeCombinedFollowChair_(ctx, sd.serviceDate, own, personId));
  postIds.forEach(function (postId) {
    const pair = combinedFollowPairFor_(ctx, sd, postId);
    if (!pair || pair.chairPostId !== state.post.postId) return;
    const chairs = plannedPeopleOnPost_(state, pair.chairPostId).concat([{ personId: personId, name: '' }]);
    plannedPeopleOnPost_(state, postId).forEach(function (p) {
      reasons.push(judgeCombinedFollowChair_(ctx, sd.serviceDate, { pair: pair, chairs: chairs }, p.personId));
    });
  });
  return reasons.filter(Boolean).map(function (r) { return makeViolation_(ctx.rules, RULE_IDS.COMBINED_FOLLOW_CHAIR, r); });
}

/**
 * 選主席時的扣分：這個人當日不可以做跟主席的崗位（例如暫時不做讀經）⇒ 先考慮其他人。
 * @param {string} personId 主席候選人
 * @param {Object} state 排表狀態
 * @returns {number} 負數或 0
 */
function computeChairFollowGapBonus_(personId, state) {
  const sd = state.serviceDate;
  const blocked = (sd.followChairPostIds || []).some(function (postId) {
    const pair = combinedFollowPairFor_(state.context, sd, postId);
    if (!pair || pair.chairPostId !== state.post.postId || plannedPeopleOnPost_(state, postId).length > 0) return false;
    const special = (state.context.specialByDate || {})[sd.serviceDate] || {};
    const post = findPost_(state.context.posts, postId);
    if (getSkipReason_(post, sd, { skipPostIds: special.skipPostIds || [] }, state.context.rules)) return false;
    const weekByPost = Object.assign({}, state.weekByPost);
    weekByPost[pair.chairPostId] = (weekByPost[pair.chairPostId] || []).concat([personId]);
    const weekByPerson = Object.assign({}, state.weekByPerson);
    weekByPerson[personId] = (weekByPerson[personId] || []).concat([pair.chairPostId]);
    return evaluateViolations_(personId, Object.assign({}, state, {
      post: post, slot: 1, weekByPost: weekByPost, weekByPerson: weekByPerson
    })).some(function (v) { return v.level === RULE_LEVELS.HARD; });
  });
  return blocked ? -CHAIR_FOLLOW_GAP_PENALTY : 0;
}

/**
 * 「同一崗位不連續兩週」看上一週的人時，不計主席兼任的那一格。其他主日 ⇒ 原來的物件。
 * @param {Object} context 規則 context
 * @param {Object} serviceDate 上一個主日
 * @param {Object.<string, string[]>} weekByPost 那一週各崗位的人
 * @returns {Object.<string, string[]>}
 */
function withoutFollowChairs_(context, serviceDate, weekByPost) {
  let out = weekByPost;
  ((serviceDate && serviceDate.followChairPostIds) || []).forEach(function (postId) {
    const pair = combinedFollowPairFor_(context, serviceDate, postId);
    if (!pair || !weekByPost[postId]) return;
    const chairs = weekByPost[pair.chairPostId] || [];
    out = Object.assign({}, out);
    out[postId] = weekByPost[postId].filter(function (id) { return chairs.indexOf(id) === -1; });
  });
  return out;
}

/**
 * 每人每季在某崗位有上限時，之後的合堂主日已經預先安排他做主席 ⇒ 先替那一格留起次數，
 * 否則前面的主日用完上限，合堂那一日的讀經就會排不到。
 * @param {Object} state 排表狀態
 * @param {string} personId 人
 * @returns {number} 之後要留起的次數
 */
function reservedFollowCount_(state, personId) {
  const ctx = state.context;
  const pre = ctx.preAssignments || {};
  return (ctx.serviceDates || []).filter(function (sd) {
    if (sd.serviceDate <= state.serviceDate.serviceDate) return false;
    const pair = combinedFollowPairFor_(ctx, sd, state.post.postId);
    if (!pair) return false;
    return Object.keys(pre).some(function (k) {
      return pre[k].serviceDate === sd.serviceDate && pre[k].postId === pair.chairPostId && pre[k].personId === personId;
    });
  }).length;
}

/**
 * 補空格（人手網絡）用：跟主席的格不放入網絡，有人的跟主席的格及當日主席固定。**純函式。**
 * @param {Object} ctx 規則 context
 * @param {Object[]} cells 要有 fixed
 * @returns {Object[]} 新陣列；沒有合堂主日 ⇒ 原來的陣列
 */
function fixFollowChairCells_(ctx, cells) {
  if (!hasCombinedFollowDates_(ctx)) return cells;
  const chairKeys = {};
  ctx.serviceDates.forEach(function (sd) {
    (sd.followChairPostIds || []).forEach(function (postId) {
      const pair = combinedFollowPairFor_(ctx, sd, postId);
      if (!pair) return;
      chairKeys[sd.serviceDate + '|' + pair.chairPostId] = true;
      chairKeys[sd.serviceDate + '|' + postId] = true;
    });
  });
  return cells.map(function (c) {
    return c.personId && chairKeys[c.serviceDate + '|' + c.postId] ? Object.assign({}, c, { fixed: true }) : c;
  });
}

/**
 * 補空格之後，如果網絡補上了主席，讀經跟着填上（就地修改）。
 * @param {Object} context 生成器 context
 * @param {{assignments: Object[], warnings: Object[]}} result 排表結果
 * @returns {void}
 */
function fillFollowersAfterRepair_(context, result) {
  if (!hasCombinedFollowDates_(context)) return;
  result.assignments.forEach(function (a) {
    if (a.personId || !isCombinedFollowFlags_(a.ruleFlags)) return;
    const follow = followChairOn_(result.assignments, context, a.serviceDate, a.postId);
    if (!follow || followBlankFlagOf_(follow)) return;
    const outcome = pickFollowChairPerson_(followUpStateBuilder_(context, result.assignments)(a), follow);
    if (outcome.waitFlag) return;
    a.ruleFlags = outcome.personId ? outcome.violations.map(function (v) { return v.ruleId; }) : [RULE_IDS.ELIGIBILITY];
    if (!outcome.personId) {
      result.warnings.push(makeWarning_(a, RULE_IDS.ELIGIBILITY, outcome.reason));
      return;
    }
    a.personId = outcome.personId;
    a.personName = context.peopleById[outcome.personId].nameTC;
    a.assignSource = ASSIGN_SOURCE.AUTO;
  });
}

/**
 * 跟主席的一格排不到人的原因：只看當日主席，不列名單上其他人。
 * @param {Object} state followUpStateBuilder_() 的結果
 * @param {{pair: Object, chairs: Object[]}} follow followCellOfState_() 的結果
 * @returns {{reason: string, people: string[]}}
 */
function explainFollowGap_(state, follow) {
  const people = follow.chairs.filter(function (c) { return c.personId; }).map(function (c) {
    const hard = evaluateViolations_(c.personId, state).filter(function (v) { return v.level === RULE_LEVELS.HARD; })[0];
    return ruleExtrasNameOf_(state.context, c.personId) + '：'
      + (hard ? describeFollowUpBlock_(hard, c.personId, state) : FOLLOW_UP_AVAILABLE_LABEL);
  });
  return { reason: combinedFollowPhrase_(follow.pair.postNameTC) + '。主席' + people.join('、') + '，需要由你決定。', people: people };
}
