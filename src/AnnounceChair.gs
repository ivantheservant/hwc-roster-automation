/**
 * 第一百一十八輪批次 ZA 組：報告跟主席（兩條規則的唯一判斷來源）。
 *
 *   SEMI_ANNOUNCE_SAME_AS_CHAIR：當日主席具備報告崗位所需身分（Posts.RequiredRoles）⇒ 報告應由同一人負責。
 *   HARD_ANNOUNCE_WHEN_CHAIR_OTHER：當日主席不具備該身分 ⇒ 報告只由 ParamJSON `fallbackRoles`（預設堂委）負責。
 *
 * 崗位配對沿用 SOFT_CHAIR_EQ_ANNOUNCE 那一行的 ScopePostIDs（第一個是主席、第二個是報告），不寫死崗位。
 * 以下情況兩條都不檢查：沒有那一行；報告崗位沒有填 RequiredRoles（沒有身分可以判斷）；主席空白（合堂、未填）；
 * 主日早於規則的生效日期（ParamJSON `effectiveFrom`，預設 2027-01-01）。
 * 主席是外請或名單外的文字（沒有 PersonID）⇒ 當作不具備身分，用第二條。
 *
 * 生成（evaluateViolations_）、〔請系統幫我調整〕及〔檢查我的改動〕（findStateViolations_）、
 * 核對（checkHardRuleViolations_）都用這裏的函式，不可以各寫一次。
 */

/** 新規則預設由這一日起生效：之前的主日（已發出或匯入的舊季度）不可以突然多出違反。 */
const RULE_EFFECTIVE_FROM_DEFAULT = '2027-01-01';

/**
 * 主席候選人會令當日報告排不到人（或違反上面兩條）時的扣分。
 * 大於一般軟規則及平均分配，小於準硬規則（1000）：人手不足時仍然可以派。
 */
const CHAIR_ANNOUNCE_GAP_PENALTY = 500;

/**
 * 一條規則的 ParamJSON（物件）。空白或解析不到 ⇒ {}（解析不到會寫 log，不會中斷排表）。
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @param {string} ruleId 規則 ID
 * @returns {Object}
 */
function readRuleParams_(rules, ruleId) {
  const rule = (rules || {})[ruleId];
  const raw = rule ? String(rule[COLUMNS.RULE_SETTINGS.PARAM_JSON] || '').trim() : '';
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    log_('WARN', ruleId + ' 的 ParamJSON 無法解析（' + err.message + '），改用預設值');
    return {};
  }
}

/**
 * 規則由哪一個主日起生效（ParamJSON `effectiveFrom`；沒有填或格式不對 ⇒ 預設日期）。
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @param {string} ruleId 規則 ID
 * @returns {string} yyyy-MM-dd
 */
function ruleEffectiveFrom_(rules, ruleId) {
  const value = String(readRuleParams_(rules, ruleId).effectiveFrom || '').trim();
  const pattern = /^\d{4}-\d{2}-\d{2}$/;
  return pattern.test(value) ? value : RULE_EFFECTIVE_FROM_DEFAULT;
}

/**
 * 有生效日期的規則，在某個主日是否生效（已啟用，而且主日不早於生效日期）。
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @param {string} ruleId 規則 ID
 * @param {string} dateStr 主日 yyyy-MM-dd
 * @returns {boolean}
 */
function isRuleActiveOn_(rules, ruleId, dateStr) {
  if (!isRuleEnabledAllowingDefault_(rules || {}, ruleId)) return false;
  return String(dateStr || '') >= ruleEffectiveFrom_(rules, ruleId);
}

/**
 * 主席、報告的崗位配對及報告所需身分。不適用 ⇒ null。
 * @param {Object} ctx 規則 context（rules、posts）
 * @returns {?{chairPostId: string, announcePostId: string, roles: string[]}}
 */
function readAnnounceChairPair_(ctx) {
  const rule = ((ctx && ctx.rules) || {})[RULE_IDS.CHAIR_EQ_ANNOUNCE];
  if (!rule) return null;
  const scope = splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (scope.length < 2) return null;
  const roles = requiredRolesOfPost_(findPost_((ctx && ctx.posts) || [], scope[1]));
  if (roles.length === 0) return null;
  return { chairPostId: scope[0], announcePostId: scope[1], roles: roles };
}

/**
 * 某個主日「報告跟主席」有沒有生效（兩條之中任何一條）。生效 ⇒ 回傳崗位配對。
 * 生效時，舊的比例規則（SOFT_CHAIR_EQ_ANNOUNCE、SOFT_ANNOUNCE_RELIEF）不再對報告加分或扣分。
 * @param {Object} ctx 規則 context
 * @param {string} dateStr 主日
 * @returns {?{chairPostId: string, announcePostId: string, roles: string[]}}
 */
function announceChairPairOn_(ctx, dateStr) {
  const rules = (ctx && ctx.rules) || {};
  if (!isRuleActiveOn_(rules, RULE_IDS.ANNOUNCE_SAME_AS_CHAIR, dateStr)
      && !isRuleActiveOn_(rules, RULE_IDS.ANNOUNCE_CHAIR_OTHER, dateStr)) return null;
  return readAnnounceChairPair_(ctx);
}

/**
 * 主席不具備身分時，報告由哪些身分負責（ParamJSON `fallbackRoles`，預設堂委）。
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @returns {string[]} 身分代號（大寫）
 */
function announceFallbackRoles_(rules) {
  const list = readRuleParams_(rules, RULE_IDS.ANNOUNCE_CHAIR_OTHER).fallbackRoles;
  const roles = (Array.isArray(list) ? list : []).map(function (r) { return String(r).trim().toUpperCase(); }).filter(Boolean);
  return roles.length > 0 ? roles : [ROLE_CODES.COMMITTEE];
}

/** 身分代號 ⇒ 句子用的文字，例如「堂委或執事」。 */
function roleNamesText_(roleCodes) {
  return roleCodes.map(function (code) { return ROLE_LABELS_TC[code] || code; }).join('或');
}

/**
 * 某一日主席、報告的組合違反哪一條。**純函式**，兩條規則唯一的判斷。
 * @param {Object} ctx 規則 context（rules、posts、roles、peopleById）
 * @param {string} dateStr 主日
 * @param {Array<{personId: string, name: string}>} chairs 當日主席（personId 空白＝名單外的文字）
 * @param {string} announcerId 做報告的人
 * @returns {?{ruleId: string, reason: string}}
 */
function judgeAnnounceAgainstChair_(ctx, dateStr, chairs, announcerId) {
  if (!announcerId || !chairs || chairs.length === 0) return null;
  const pair = announceChairPairOn_(ctx, dateStr);
  if (!pair) return null;
  const rules = ctx.rules || {};
  const roles = requireRoleContextField_(ctx, 'roles', 'judgeAnnounceAgainstChair_');
  const nameOf = function (c) { return c.personId ? ruleExtrasNameOf_(ctx, c.personId) : c.name; };
  const holders = chairs.filter(function (c) { return c.personId && personHasAnyRoleOn_(roles, c.personId, pair.roles, dateStr); });
  const chairName = ruleExtrasPostNameOf_(ctx, pair.chairPostId);
  const announceName = ruleExtrasPostNameOf_(ctx, pair.announcePostId);
  const day = sameDayHumanDate_(dateStr);
  const announcer = ruleExtrasNameOf_(ctx, announcerId);
  if (holders.length > 0) {
    if (!isRuleActiveOn_(rules, RULE_IDS.ANNOUNCE_SAME_AS_CHAIR, dateStr)) return null;
    if (holders.some(function (c) { return c.personId === announcerId; })) return null;
    return { ruleId: RULE_IDS.ANNOUNCE_SAME_AS_CHAIR,
      reason: day + chairName + nameOf(holders[0]) + '是現任' + roleNamesText_(pair.roles) + '，'
        + announceName + '應由同一人負責，現在是' + announcer + '。' };
  }
  if (!isRuleActiveOn_(rules, RULE_IDS.ANNOUNCE_CHAIR_OTHER, dateStr)) return null;
  const fallback = announceFallbackRoles_(rules);
  if (personHasAnyRoleOn_(roles, announcerId, fallback, dateStr)) return null;
  return { ruleId: RULE_IDS.ANNOUNCE_CHAIR_OTHER,
    reason: day + chairName + nameOf(chairs[0]) + '不是現任' + roleNamesText_(pair.roles) + '，'
      + announceName + '只由' + roleNamesText_(fallback) + '負責，' + announcer + '不是現任' + roleNamesText_(fallback) + '。' };
}

/* ───────────────────────── 儲存、調整、核對 ───────────────────────── */

/** 一格的名單外文字（沒有 PersonID 而有名字）：fine-tune 狀態用 freeText，核對及派工結果用 personName。 */
function cellFreeTextOf_(cell) {
  if (!cell || cell.personId) return '';
  return String(cell.freeText || cell.personName || '').trim();
}

/**
 * 一份派工狀態（全部格）違反「報告跟主席」的格——掛在報告那一格。**純函式。**
 * @param {Object[]} cells {serviceDate, postId, slotIndex, personId, freeText／personName}
 * @param {Object} ctx 規則 context
 * @returns {Array<{cell: Object, ruleId: string, reason: string}>}
 */
function findAnnounceChairConflicts_(cells, ctx) {
  const pair = readAnnounceChairPair_(ctx);
  if (!pair) return [];
  const chairsByDate = {};
  const announceCells = [];
  (cells || []).forEach(function (c) {
    if (!c) return;
    if (c.postId === pair.chairPostId) {
      const text = cellFreeTextOf_(c);
      if (c.personId || text) {
        (chairsByDate[c.serviceDate] = chairsByDate[c.serviceDate] || []).push({ personId: c.personId || '', name: text });
      }
    } else if (c.postId === pair.announcePostId && c.personId) {
      announceCells.push(c);
    }
  });
  const out = [];
  announceCells.forEach(function (c) {
    const hit = judgeAnnounceAgainstChair_(ctx, c.serviceDate, chairsByDate[c.serviceDate] || [], c.personId);
    if (hit) out.push({ cell: c, ruleId: hit.ruleId, reason: hit.reason });
  });
  return out;
}

/** 規則在 RuleSettings 的級別（沒有那一行 ⇒ RULE_DEFAULT_LEVELS ⇒ SOFT）。 */
function ruleLevelOf_(rules, ruleId) {
  const rule = (rules || {})[ruleId] || {};
  return String(rule[COLUMNS.RULE_SETTINGS.LEVEL] || RULE_DEFAULT_LEVELS[ruleId] || RULE_LEVELS.SOFT).toUpperCase();
}

/**
 * 補空格（人手網絡）之後，「報告跟主席」的違反有沒有變多（一定要遵守的、全部的，兩個數都不可以增加）。**純函式。**
 * @returns {boolean} true＝沒有變多
 */
function announceChairNotWorse_(ctx, before, after) {
  const count = function (cells) {
    const list = findAnnounceChairConflicts_(cells, ctx);
    return { all: list.length,
      hard: list.filter(function (x) { return ruleLevelOf_(ctx.rules, x.ruleId) === RULE_LEVELS.HARD; }).length };
  };
  const a = count(before);
  const b = count(after);
  return b.hard <= a.hard && b.all <= a.all;
}

/**
 * 補空格時把主席、報告兩格固定（連同空白的），避免網絡把其中一格換走而製造新違反。**純函式。**
 * @param {Object} ctx 規則 context
 * @param {Object[]} cells 要有 `fixed`
 * @returns {Object[]} 新陣列；沒有生效的主日照舊
 */
function fixAnnounceChairCells_(ctx, cells) {
  return cells.map(function (c) {
    const pair = announceChairPairOn_(ctx, c.serviceDate);
    if (!pair || (c.postId !== pair.chairPostId && c.postId !== pair.announcePostId)) return c;
    return Object.assign({}, c, { fixed: true });
  });
}

/* ───────────────────────── 調整：換主席時報告一併換 ───────────────────────── */

/**
 * 主席改為 `chairPersonId` 會令報告違反規則時，找一個可以一併更換的報告人選。
 * 主席具備身分 ⇒ 報告就是同一人；不具備 ⇒ 在 `fallbackRoles` 之中找（排序同 rankReplacementCandidates_()）。
 * @param {Object[]} state 目前的派工狀態
 * @param {Object} chairCell 主席那一格（serviceDate、postId、slotIndex）
 * @param {string} chairPersonId 新主席
 * @param {Object} context fine-tune context
 * @param {{isClean: function(Object[], string[]): boolean, isLocked: (function(Object): boolean)=}} opts
 *   isClean(試算狀態, 換了的格的鍵)＝沒有新違反；isLocked(格)＝這一格不可以改（保留、已放行、預先安排）
 * @returns {?{state: Object[], pair: Object}} 做不到 ⇒ null
 */
function swapAnnounceWithChair_(state, chairCell, chairPersonId, context, opts) {
  const pair = announceChairPairOn_(context, chairCell.serviceDate);
  if (!pair || chairCell.postId !== pair.chairPostId) return null;
  const target = state.filter(function (s) {
    return s.serviceDate === chairCell.serviceDate && s.postId === pair.announcePostId && s.personId;
  })[0];
  if (!target || target.kept || (opts.isLocked && opts.isLocked(target))) return null;
  if (isCombinedNoAutoCell_(context, target.serviceDate, target.postId)) return null; // 批次 ZB 組：合堂主日的報告不自動改
  const chairKey = cellKey_(chairCell.serviceDate, chairCell.postId, chairCell.slotIndex);
  const targetKey = cellKey_(target.serviceDate, target.postId, target.slotIndex);
  const withChair = substituteCell_(state, chairKey, chairPersonId);
  const roles = requireRoleContextField_(context, 'roles', 'swapAnnounceWithChair_');
  const same = personHasAnyRoleOn_(roles, chairPersonId, pair.roles, target.serviceDate);
  const pool = ((context.eligibility || {}).byPost || {})[pair.announcePostId] || [];
  const fallback = announceFallbackRoles_(context.rules);
  const choices = same ? [chairPersonId]
    : rankReplacementCandidates_(pool, target, withChair, context).order.filter(function (id) {
      return personHasAnyRoleOn_(roles, id, fallback, target.serviceDate);
    });
  for (let i = 0; i < choices.length; i++) {
    if (choices[i] === target.personId || pool.indexOf(choices[i]) === -1 || !context.peopleById[choices[i]]) continue;
    const trial = substituteCell_(withChair, targetKey, choices[i]);
    if (exceedsAssignmentLimit_(choices[i], trial, context)) continue;
    if (!opts.isClean(trial, [chairKey, targetKey])) continue;
    const chairPost = ruleExtrasPostNameOf_(context, pair.chairPostId);
    const announcePost = ruleExtrasPostNameOf_(context, pair.announcePostId);
    const chairName = ruleExtrasNameOf_(context, chairPersonId);
    return { state: trial, pair: {
      key: targetKey, serviceDateId: target.serviceDateId, serviceDate: target.serviceDate, postId: target.postId,
      slotIndex: target.slotIndex, fromPersonId: target.personId, personId: choices[i],
      ruleId: same ? RULE_IDS.ANNOUNCE_SAME_AS_CHAIR : RULE_IDS.ANNOUNCE_CHAIR_OTHER,
      reason: chairPost + '改為' + chairName + '，' + announcePost + (same ? '跟' + chairPost + '由同一人負責' : '改由'
        + roleNamesText_(fallback) + '負責') + '，所以兩格要一併更換（一起接受或一起拒絕）'
    } };
  }
  return null;
}

/* ───────────────────────── 生成 ───────────────────────── */

/**
 * 生成時某一日、某崗位已經定下的人：這一週已排的，加上預先安排及鎖定而未輪到的格。
 * @param {Object} state 排表狀態
 * @param {string} postId 崗位
 * @returns {Array<{personId: string, name: string}>}
 */
function plannedPeopleOnPost_(state, postId) {
  const d = state.serviceDate.serviceDate;
  const placed = (state.weekByPost || {})[postId] || [];
  const ctx = state.context;
  const special = (ctx.specialByDate || {})[d] || {};
  if ((special.skipPostIds || []).indexOf(postId) !== -1) return [];
  const out = placed.map(function (id) { return { personId: id, name: '' }; });
  const add = function (personId, name) {
    if (!personId && !name) return;
    if (personId && out.some(function (x) { return x.personId === personId; })) return;
    out.push({ personId: personId || '', name: name || '' });
  };
  const post = findPost_(ctx.posts, postId);
  for (let slot = 1; slot <= (post ? post.slotCount : 1); slot++) {
    const pre = (ctx.preAssignments || {})[cellKey_(d, postId, slot)];
    if (pre && (pre.personId || pre.freeText)) { add(pre.personId, pre.freeText); continue; }
    if ((special.lockPostIds || []).indexOf(postId) === -1) continue;
    const locked = (ctx.existingAssignments || {})[d + '|' + postId + '|' + slot];
    if (locked) add(locked.personId, locked.personName);
  }
  return out;
}

/**
 * 生成器（evaluateViolations_）：排報告時對照當日主席；報告已經定下（預先安排、鎖定、先排）而正在排主席時亦對照。
 * @param {string} personId 候選人
 * @param {Object} state 排表狀態
 * @returns {Object[]} makeViolation_() 的違規物件
 */
function evaluateAnnounceChairRules_(personId, state) {
  const d = state.serviceDate.serviceDate;
  const pair = announceChairPairOn_(state.context, d);
  if (!pair) return [];
  const out = [];
  const push = function (hit) { if (hit) out.push(makeViolation_(state.context.rules, hit.ruleId, hit.reason)); };
  if (state.post.postId === pair.announcePostId) {
    push(judgeAnnounceAgainstChair_(state.context, d, plannedPeopleOnPost_(state, pair.chairPostId), personId));
  } else if (state.post.postId === pair.chairPostId) {
    const chairs = plannedPeopleOnPost_(state, pair.chairPostId).concat([{ personId: personId, name: '' }]);
    plannedPeopleOnPost_(state, pair.announcePostId).forEach(function (a) {
      if (a.personId) push(judgeAnnounceAgainstChair_(state.context, d, chairs, a.personId));
    });
  }
  return out;
}

/** 某人當日可不可以做報告（只看一定要遵守的條件，供選主席時預先核對）。 */
function canTakeAnnounceOn_(state, personId, announcePost) {
  const ctx = state.context;
  const d = state.serviceDate.serviceDate;
  const rules = ctx.rules;
  if (!ctx.peopleById[personId]) return false;
  if ((ctx.eligibility.byPost[announcePost.postId] || []).indexOf(personId) === -1) return false;
  if (isRuleEnabled_(rules, RULE_IDS.UNAVAILABLE) && isPersonUnavailable_(personId, d, announcePost.postId, ctx.unavailable)) return false;
  if (eligibilityRoleTokenFailure_(ctx, announcePost.postId, personId, d)) return false;
  if (isRuleEnabledAllowingDefault_(rules, RULE_IDS.PERSON_POST_EXCLUDED)
      && findActivePersonPostExclusion_(ctx.personPostExclusions || [], personId, announcePost.postId, d)) return false;
  const limit = postMaxPerPersonOf_(rules, announcePost);
  if (limit !== null && ((state.postCount || {})[personId + '|' + announcePost.postId] || 0) >= limit) return false;
  return !(state.sameDayReserved || {})[personId];
}

/**
 * 選主席時的扣分：選了這個人之後，當日報告會排不到人（或者要違反規則）⇒ 先考慮其他人。
 * @param {string} personId 主席候選人
 * @param {Object} state 排表狀態
 * @returns {number} 負數或 0（加在 computeBonus_()）
 */
function computeChairAnnounceGapBonus_(personId, state) {
  const ctx = state.context;
  const d = state.serviceDate.serviceDate;
  const pair = announceChairPairOn_(ctx, d);
  if (!pair || state.post.postId !== pair.chairPostId) return 0;
  const announcePost = findPost_(ctx.posts, pair.announcePostId);
  const special = (ctx.specialByDate || {})[d] || { skipPostIds: [], lockPostIds: [] };
  if (getSkipReason_(announcePost, state.serviceDate, { skipPostIds: special.skipPostIds || [] }, ctx.rules)) return 0;
  if (plannedPeopleOnPost_(state, pair.announcePostId).length > 0) return 0; // 報告已定下：由 evaluateAnnounceChairRules_() 判斷
  const roles = requireRoleContextField_(ctx, 'roles', 'computeChairAnnounceGapBonus_');
  if (personHasAnyRoleOn_(roles, personId, pair.roles, d)) {
    return canTakeAnnounceOn_(state, personId, announcePost) ? 0 : -CHAIR_ANNOUNCE_GAP_PENALTY;
  }
  const fallback = announceFallbackRoles_(ctx.rules);
  const ok = (ctx.eligibility.byPost[pair.announcePostId] || []).some(function (id) {
    return id !== personId && personHasAnyRoleOn_(roles, id, fallback, d) && canTakeAnnounceOn_(state, id, announcePost);
  });
  return ok ? 0 : -CHAIR_ANNOUNCE_GAP_PENALTY;
}

/* ───────────────────────── 核對、量度的說明 ───────────────────────── */

/** 「報告連續兩週」一項的基準說明：報告跟主席之後，不再同歷史基準比較。 */
const ANNOUNCE_FOLLOW_CHAIR_NOTE = '報告跟主席（主席有報告所需身分就由同一人做報告），連續多少由主席的安排決定，歷史基準不適用';

/**
 * 一份派工之中，報告跟主席的情況。這一季沒有一個主日生效 ⇒ null。**純函式。**
 * @param {Object} ctx 核對 context（assignments、serviceDates、rules、posts、roles）
 * @returns {?{withRole: number, same: number, other: number, conflicts: Object[]}}
 *   withRole＝主席具備身分的主日；same＝其中報告是同一人的；other＝主席不具備身分的主日；conflicts＝違反
 */
function announceFollowChairStats_(ctx) {
  const pair = readAnnounceChairPair_(ctx);
  if (!pair || !(ctx.serviceDates || []).some(function (d) { return !!announceChairPairOn_(ctx, d.serviceDate); })) return null;
  const roles = requireRoleContextField_(ctx, 'roles', 'announceFollowChairStats_');
  const byDate = {};
  (ctx.assignments || []).forEach(function (a) {
    if (a.postId !== pair.chairPostId && a.postId !== pair.announcePostId) return;
    if (!a.personId && !cellFreeTextOf_(a)) return;
    const d = byDate[a.serviceDate] = byDate[a.serviceDate] || { chairs: [], announcers: [] };
    (a.postId === pair.chairPostId ? d.chairs : d.announcers).push(a.personId || '');
  });
  const out = { withRole: 0, same: 0, other: 0,
    rolesText: roleNamesText_(pair.roles), fallbackText: roleNamesText_(announceFallbackRoles_(ctx.rules)),
    conflicts: findAnnounceChairConflicts_(ctx.assignments || [], ctx) };
  Object.keys(byDate).forEach(function (date) {
    const d = byDate[date];
    if (d.chairs.length === 0 || !announceChairPairOn_(ctx, date)) return;
    const holders = d.chairs.filter(function (id) { return id && personHasAnyRoleOn_(roles, id, pair.roles, date); });
    if (holders.length === 0) { out.other++; return; }
    out.withRole++;
    if (d.announcers.some(function (id) { return holders.indexOf(id) !== -1; })) out.same++;
  });
  return out;
}

/**
 * 量度、核對、草稿覆核報告共用的一句（取代「歷史基準」那一段）。
 * @param {{withRole: number, same: number, other: number, rolesText: string, fallbackText: string}} s
 *   announceFollowChairStats_() 的結果
 * @returns {string}
 */
function describeAnnounceFollowChair_(s) {
  return '報告跟主席：主席是' + s.rolesText + '的 ' + s.withRole + ' 個主日，有 ' + s.same + ' 個由同一人做報告；其餘 '
    + s.other + ' 個主日主席不是' + s.rolesText + '，報告由' + s.fallbackText + '負責（歷史基準不適用）';
}

/**
 * 規則審閱表用：現時設定的一句（逐條規則各自的生效日期及身分）。
 * @param {Object} rules RuleSettings 對照表
 * @param {Object[]} posts 已正規化的崗位
 * @returns {{same: string, other: string, active: boolean}} 沒有生效 ⇒ active＝false，兩句寫明原因
 */
function describeAnnounceChairForReview_(rules, posts) {
  const pair = readAnnounceChairPair_({ rules: rules, posts: posts });
  if (!pair) {
    const off = '開着，但報告崗位沒有設定身分要求，所以實際上沒有作用';
    return { same: off, other: off, active: false };
  }
  const from = function (id) { return '有生效：由 ' + ruleEffectiveFrom_(rules, id) + ' 起的主日，'; };
  const rolesText = roleNamesText_(pair.roles);
  return {
    same: from(RULE_IDS.ANNOUNCE_SAME_AS_CHAIR) + '主席是' + rolesText + '，報告由同一人負責',
    other: from(RULE_IDS.ANNOUNCE_CHAIR_OTHER) + '主席不是' + rolesText + '，報告只由'
      + roleNamesText_(announceFallbackRoles_(rules)) + '負責',
    active: isRuleEnabledAllowingDefault_(rules, RULE_IDS.ANNOUNCE_SAME_AS_CHAIR)
      || isRuleEnabledAllowingDefault_(rules, RULE_IDS.ANNOUNCE_CHAIR_OTHER)
  };
}
