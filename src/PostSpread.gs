/**
 * 第一百一十八輪批次 ZC 組：同一季平均分配（SOFT_POST_SPREAD）。
 *
 * 指定的崗位（RuleSettings ScopePostIDs，沒有填 ⇒ 主席、當值、報告），做兩次之前，名單上當日可以做的人盡量先做一次：
 * 每比「當日可以做的人之中做得最少的那一位」多做一次，就多扣 Config SCORE_POST_SPREAD 分。
 *
 *   ・扣分有上限（POST_SPREAD_PENALTY_CAP），小於準硬規則（1000）：不會為了平均而違反一定要遵守或準硬的規則，亦不會留空。
 *   ・報告跟主席的日子（主席有報告所需身分）不比較、不計次數；只有主席沒有該身分、要由堂委負責時才比較。
 *   ・有排表偏好（PersonPostWeight）而未達目標次數的人不扣分——偏好優先於平均。
 *   ・主日早於生效日期（ParamJSON effectiveFrom，預設 2027-01-01）⇒ 完全沒有影響。
 *   ・第一百一十九輪批次 AB 組：這一季未做過該崗位的人，之後可以做的主日愈少，愈早排他（Config SCORE_POST_SCARCITY，
 *     見 postSpreadScarcity_()）。只用於每週固定要比較的崗位（主席、當值）；報告跟主席走，不用。
 * 生成（pickPerson_）和〔請系統幫我調整〕的替補次序（rankReplacementCandidates_）用同一套次數。
 */

/** 沒有填 ScopePostIDs 時的崗位。 */
const POST_SPREAD_SCOPE_DEFAULT = 'CHAIR,DEACON,ANNOUNCE';

/** 扣分上限：連同組合週預留、報告會排不到人的扣分（各 500）仍然小於準硬規則的 1000。 */
const POST_SPREAD_PENALTY_CAP = 450;

/** 稀缺加分的上限：連同平均分配、組合週預留的扣分，仍然小於準硬規則的 1000。 */
const POST_SCARCITY_CAP = 450;

/** 規則那一行填了的崗位；沒有那一行或留空 ⇒ 預設。 */
function postSpreadScope_(rules) {
  const rule = (rules || {})[RULE_IDS.POST_SPREAD];
  const scope = rule ? splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]) : [];
  return scope.length > 0 ? scope : splitList_(POST_SPREAD_SCOPE_DEFAULT);
}

/** 報告崗位（SOFT_CHAIR_EQ_ANNOUNCE 的第二個崗位）；沒有那一行 ⇒ ''。 */
function postSpreadAnnouncePostId_(rules) {
  const rule = (rules || {})[RULE_IDS.CHAIR_EQ_ANNOUNCE];
  return (rule ? splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS])[1] : '') || '';
}

/**
 * 這個主日的這個崗位要不要比較次數。**純函式。**
 * @param {Object} ctx 規則 context（rules、posts、roles）
 * @param {string} dateStr 主日
 * @param {string} postId 崗位
 * @param {string[]} chairPersonIds 當日主席（報告才用）
 * @returns {boolean}
 */
function isPostSpreadCompared_(ctx, dateStr, postId, chairPersonIds) {
  const rules = (ctx && ctx.rules) || {};
  if (postSpreadScope_(rules).indexOf(postId) === -1 || !isRuleActiveOn_(rules, RULE_IDS.POST_SPREAD, dateStr)) return false;
  // 第一百二十二輪批次 DA 組：合堂主日跟主席的崗位由主席決定，不比較
  if (combinedFollowPairOn_(ctx, dateStr, postId)) return false;
  if (postId !== postSpreadAnnouncePostId_(rules)) return true;
  const pair = readAnnounceChairPair_(ctx);
  if (!pair || chairPersonIds.length === 0) return false;
  const roles = requireRoleContextField_(ctx, 'roles', 'isPostSpreadCompared_');
  return !chairPersonIds.some(function (id) { return personHasAnyRoleOn_(roles, id, pair.roles, dateStr); });
}

/**
 * 每人在這個崗位已做幾次（只計要比較的主日）。**純函式。**
 * @param {Object} ctx 規則 context
 * @param {Object[]} cells 派工 {serviceDate, postId, slotIndex, personId}
 * @param {string} postId 崗位
 * @param {string=} skipKey 不計的那一格（正在更換的格）
 * @returns {Object.<string, number>}
 */
function countPostSpread_(ctx, cells, postId, skipKey) {
  const counts = {};
  const followed = {};
  if (postId === postSpreadAnnouncePostId_(ctx.rules)) {
    const pair = readAnnounceChairPair_(ctx);
    cells.forEach(function (c) {
      if (!pair || !c.personId || c.postId !== pair.chairPostId) return;
      if (!isPostSpreadCompared_(ctx, c.serviceDate, postId, [c.personId])) followed[c.serviceDate] = true;
    });
  }
  // 第一百二十二輪批次 DA 組：合堂主日跟主席的那一日不計次數
  (ctx.serviceDates || []).forEach(function (sd) {
    if (combinedFollowPairFor_(ctx, sd, postId)) followed[sd.serviceDate] = true;
  });
  cells.forEach(function (c) {
    if (c.postId !== postId || !c.personId || followed[c.serviceDate]) return;
    if (skipKey && cellKey_(c.serviceDate, c.postId, c.slotIndex) === skipKey) return;
    counts[c.personId] = (counts[c.personId] || 0) + 1;
  });
  return counts;
}

/** 強度（每多做一次扣多少分）。負數或讀不到 ⇒ 預設。 */
function postSpreadStrength_(ctx) {
  const v = ((ctx && ctx.scoreWeights) || {}).postSpread;
  return typeof v === 'number' && v >= 0 ? v : SCORE_DEFAULTS.POST_SPREAD;
}

/** 稀缺加分的強度。負數或讀不到 ⇒ 預設；平均分配本身關了（SCORE_POST_SPREAD＝0）⇒ 0。 */
function postScarcityStrength_(ctx) {
  if (postSpreadStrength_(ctx) === 0) return 0;
  const v = ((ctx && ctx.scoreWeights) || {}).postScarcity;
  return Math.min(POST_SCARCITY_CAP, typeof v === 'number' && v >= 0 ? v : SCORE_DEFAULTS.POST_SCARCITY);
}

/**
 * 已經定了的同日不兼任崗位（領詩、司琴）：預先安排，以及派工裏已有的。**純函式。**
 * @param {Object} ctx 規則 context
 * @param {Object[]} cells 派工 {serviceDate, postId, personId}
 * @returns {Object.<string, string[]>} {'日期|PersonID': [PostID]}
 */
function fixedExclusivePostsByDay_(ctx, cells) {
  const ids = ctx.sameDayExclusivePostIds;
  const out = {};
  if (!isSameDayExclusiveActive_(ctx.rules, ids)) return out;
  const pre = ctx.preAssignments || {};
  Object.keys(pre).map(function (k) { return pre[k]; }).concat(cells || []).forEach(function (c) {
    if (!c.personId || ids.indexOf(c.postId) === -1) return;
    const k = c.serviceDate + '|' + c.personId;
    (out[k] = out[k] || []).push(c.postId);
  });
  return out;
}

/**
 * 這個主日這個人可不可以做這個崗位（只看已知的事實，不理會其他人怎樣排）。**純函式。**
 * 不可以：該日不設或不自動排這個崗位（合堂、特別主日、鎖定）、已預先安排了別人、他不能服侍、當日沒有所需身分、
 * 暫時不做這個崗位、已定了同日不兼任的崗位（領詩、司琴）、是當日領詩的協唱、詩班獻詩日的詩班成員（沒有例外）。
 * @param {Object} ctx 規則 context
 * @param {Object} post 崗位
 * @param {string} personId 人
 * @param {Object} sd 主日
 * @param {Object.<string, string[]>} fixed fixedExclusivePostsByDay_() 的結果
 * @returns {boolean}
 */
function canServePostOn_(ctx, post, personId, sd, fixed) {
  const d = sd.serviceDate;
  const rules = ctx.rules || {};
  const special = (ctx.specialByDate || {})[d] || {};
  if (getSkipReason_(post, sd, { skipPostIds: special.skipPostIds || [] }, rules)) return false;
  if ((special.lockPostIds || []).indexOf(post.postId) !== -1) return false;
  const pre = (ctx.preAssignments || {})[cellKey_(d, post.postId, 1)];
  if (pre && post.slotCount === 1 && (pre.personId || pre.freeText) && pre.personId !== personId) return false;
  if (isRuleEnabled_(rules, RULE_IDS.UNAVAILABLE) && isPersonUnavailable_(personId, d, post.postId, ctx.unavailable || [])) return false;
  if ((fixed[d + '|' + personId] || []).some(function (id) { return id !== post.postId; })) return false;
  if (isChoirSundayConflict_(ctx, personId, !!sd.choirSinging, d, post.postId)) return false;
  if (eligibilityRoleTokenFailure_(ctx, post.postId, personId, d)) return false;
  const required = isRuleEnabledAllowingDefault_(rules, RULE_IDS.ROLE_REQUIRED) ? requiredRolesOfPost_(post) : [];
  if (required.length > 0 && !personHasAnyRoleOn_(requireRoleContextField_(ctx, 'roles', 'canServePostOn_'), personId, required, d)) return false;
  if (isRuleEnabledAllowingDefault_(rules, RULE_IDS.PERSON_POST_EXCLUDED)
      && findActivePersonPostExclusion_(requireRoleContextField_(ctx, 'personPostExclusions', 'canServePostOn_'), personId, post.postId, d)) return false;
  const singer = backingSingerEntryFor_(ctx, personId, preassignedLeadersOn_(ctx, d));
  return !(singer && singer.level === POST_TEAM_LEVELS.HARD);
}

/**
 * 第一百一十九輪批次 AB 組：未做過這個崗位的人的加分＝強度 ÷（1＋這個主日之後仍然可以做的主日數）。**純函式。**
 * 生成和〔請系統幫我調整〕共用。報告（跟主席走）、強度 0 ⇒ 全部沒有加分。
 * 有排表偏好的人：已達目標（例如固定 0 次）⇒ 不加；未達目標 ⇒ 不低於其他人的加分（偏好優先，不會因為這個加分而被壓後）。
 * @param {Object} ctx 規則 context
 * @param {string} dateStr 正在排的主日
 * @param {string} postId 崗位
 * @param {string[]} personIds 候選人
 * @param {Object.<string, number>} counts 每人這一季在這個崗位已做幾次
 * @param {Object[]} cells 派工（找已定了的領詩、司琴）
 * @returns {Object.<string, number>} {PersonID: 加分}；沒有加分的人不列
 */
function postSpreadScarcity_(ctx, dateStr, postId, personIds, counts, cells) {
  const out = {};
  const strength = postScarcityStrength_(ctx);
  const post = findPost_(ctx.posts || [], postId);
  if (strength === 0 || !post || postId === postSpreadAnnouncePostId_(ctx.rules)) return out;
  const later = (ctx.serviceDates || []).filter(function (sd) { return sd.serviceDate > dateStr; });
  const fixed = fixedExclusivePostsByDay_(ctx, cells);
  const preferences = (ctx.personPostWeights && ctx.personPostWeights.byKey) || {};
  const waiting = [];
  let most = 0;
  personIds.forEach(function (id) {
    const entry = preferences[id + '|' + postId];
    if (entry && (counts[id] || 0) < entry.target) { waiting.push(id); return; }
    if (entry || counts[id]) return;
    const chances = later.filter(function (sd) { return canServePostOn_(ctx, post, id, sd, fixed); }).length;
    out[id] = strength / (1 + chances);
    most = Math.max(most, out[id]);
  });
  if (most > 0) waiting.forEach(function (id) { out[id] = most; });
  return out;
}

/**
 * 生成：替每位候選人加上平均分配的扣分（就地寫入 `spread`；未做過而之後機會少的人是負數＝加分）。
 * @param {Object[]} scored 候選人（personId、hasHard）
 * @param {Object} state 排表狀態（要有 assignments：這一季已派的格）
 * @returns {void}
 */
function applyPostSpread_(scored, state) {
  scored.forEach(function (c) { c.spread = 0; });
  const ctx = state.context;
  const postId = state.post.postId;
  const strength = postSpreadStrength_(ctx);
  if (strength === 0 || !state.assignments) return;
  const pair = readAnnounceChairPair_(ctx);
  const chairs = pair ? (state.weekByPost[pair.chairPostId] || []) : [];
  if (!isPostSpreadCompared_(ctx, state.serviceDate.serviceDate, postId, chairs)) return;
  const counts = countPostSpread_(ctx, state.assignments, postId);
  const preferences = (ctx.personPostWeights && ctx.personPostWeights.byKey) || {};
  applyPostScarcity_(scored, state, counts);
  const rest = scored.filter(function (c) {
    const entry = preferences[c.personId + '|' + postId];
    return !c.hasHard && !(entry && readPersonPostCount_(state, c.personId, postId) < entry.target);
  });
  if (rest.length === 0) return;
  const least = Math.min.apply(null, rest.map(function (c) { return counts[c.personId] || 0; }));
  rest.forEach(function (c) {
    c.spread += Math.min(POST_SPREAD_PENALTY_CAP, ((counts[c.personId] || 0) - least) * strength);
  });
}

/** 稀缺加分寫入 `spread`（負數）。違反準硬規則的人不加，除非可以選的人全部都違反。 */
function applyPostScarcity_(scored, state, counts) {
  const usable = scored.filter(function (c) { return !c.hasHard; });
  const clean = usable.filter(function (c) {
    return !(c.violations || []).some(function (v) { return v.level === RULE_LEVELS.SEMI_HARD; });
  });
  const group = clean.length > 0 ? clean : usable;
  const bonus = postSpreadScarcity_(state.context, state.serviceDate.serviceDate, state.post.postId,
    group.map(function (c) { return c.personId; }), counts, state.assignments);
  group.forEach(function (c) { c.spread -= bonus[c.personId] || 0; });
}

/**
 * 〔請系統幫我調整〕：替補次序用的次數。不用比較 ⇒ null。
 * @param {Object} violation 要更換的格
 * @param {Object[]} state 派工狀態
 * @param {Object} context fine-tune context
 * @param {string[]} pool 可以考慮的人
 * @returns {?{counts: Object.<string, number>, scarcity: Object.<string, number>}} scarcity＝同是未做過的人，之後機會較少的先考慮
 */
function postSpreadForReplacement_(violation, state, context, pool) {
  const pair = readAnnounceChairPair_(context);
  const chairs = pair ? state.filter(function (s) {
    return s.serviceDate === violation.serviceDate && s.postId === pair.chairPostId && s.personId;
  }).map(function (s) { return s.personId; }) : [];
  if (!isPostSpreadCompared_(context, violation.serviceDate, violation.postId, chairs)) return null;
  const counts = countPostSpread_(context, state, violation.postId, cellKey_(violation.serviceDate, violation.postId, violation.slotIndex));
  return { counts: counts, scarcity: postSpreadScarcity_(context, violation.serviceDate, violation.postId, pool, counts, state) };
}

/** 這一季有沒有主日生效（崗位在這一季有排）。 */
function isPostSpreadActiveInQuarter_(ctx) {
  return (ctx.serviceDates || []).some(function (d) { return isRuleActiveOn_(ctx.rules || {}, RULE_IDS.POST_SPREAD, d.serviceDate); });
}

/**
 * 每個指定崗位的次數分佈（多次生成選優、軟規則量度、規則審閱表用）。沒有生效 ⇒ []。**純函式。**
 * @param {Object} ctx 規則 context（rules、posts、roles、serviceDates、eligibility）
 * @param {Object[]} assignments 派工
 * @returns {Array<{postId: string, max: number, histogram: Object.<number, number>, unused: string[], noChance: string[], over: number, uneven: number}>}
 *   unused＝名單上整季 0 次的人（這一季沒有一個主日可以做的人另列 noChance，不算 0 次）；
 *   uneven＝有人做了 2 次或以上（超過排表偏好的目標）時，仍然 0 次的人數（報告跟主席走，不計；偏好目標是 0 次的人不計）；
 *   over＝每人超過 2 次的次數總和（排表偏好的目標多過 2 次 ⇒ 以目標計）
 */
function postSpreadStats_(ctx, assignments) {
  if (!isPostSpreadActiveInQuarter_(ctx)) return [];
  const preferences = (ctx.personPostWeights && ctx.personPostWeights.byKey) || {};
  const fixed = fixedExclusivePostsByDay_(ctx, assignments);
  return postSpreadScope_(ctx.rules).filter(function (id) { return !!findPost_(ctx.posts || [], id); }).map(function (postId) {
    const post = findPost_(ctx.posts, postId);
    const counts = countPostSpread_(ctx, assignments, postId);
    const histogram = {};
    let max = 0;
    let over = 0;
    let repeated = false;
    Object.keys(counts).forEach(function (id) {
      histogram[counts[id]] = (histogram[counts[id]] || 0) + 1;
      max = Math.max(max, counts[id]);
      const wanted = preferences[id + '|' + postId];
      over += Math.max(0, counts[id] - Math.max(2, (wanted && wanted.target) || 0));
      if (counts[id] > Math.max(1, (wanted && wanted.target) || 0)) repeated = true;
    });
    const pool = ((ctx.eligibility || {}).byPost || {})[postId] || [];
    const unused = [];
    const noChance = [];
    pool.filter(function (id) { return !counts[id]; }).forEach(function (id) {
      const could = ctx.serviceDates.some(function (sd) { return canServePostOn_(ctx, post, id, sd, fixed); });
      (could ? unused : noChance).push(id);
    });
    const waiting = unused.filter(function (id) {
      const wanted = preferences[id + '|' + postId];
      return !(wanted && wanted.target <= 0);
    });
    return { postId: postId, max: max, over: over, histogram: histogram, unused: unused, noChance: noChance,
      uneven: repeated && postId !== postSpreadAnnouncePostId_(ctx.rules) ? waiting.length : 0 };
  });
}

/**
 * 規則審閱表「現時設定」一句。**純函式。**
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @param {Object[]} posts 崗位
 * @returns {string}
 */
function describePostSpreadForReview_(rules, posts) {
  const names = postSpreadScope_(rules).map(function (id) {
    const post = findPost_(posts || [], id);
    return post ? (post.postNameTC || id) : '';
  }).filter(Boolean);
  return names.length === 0 ? '開着，但沒有設定崗位，所以實際上沒有作用'
    : '有生效：由 ' + ruleEffectiveFrom_(rules, RULE_IDS.POST_SPREAD) + ' 起的主日，' + names.join('、');
}
