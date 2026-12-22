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
 * 生成（pickPerson_）和〔請系統幫我調整〕的替補次序（rankReplacementCandidates_）用同一套次數。
 */

/** 沒有填 ScopePostIDs 時的崗位。 */
const POST_SPREAD_SCOPE_DEFAULT = 'CHAIR,DEACON,ANNOUNCE';

/** 扣分上限：連同組合週預留、報告會排不到人的扣分（各 500）仍然小於準硬規則的 1000。 */
const POST_SPREAD_PENALTY_CAP = 450;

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

/**
 * 生成：替每位候選人加上平均分配的扣分（就地寫入 `spread`）。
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
  const rest = scored.filter(function (c) {
    const entry = preferences[c.personId + '|' + postId];
    return !c.hasHard && !(entry && readPersonPostCount_(state, c.personId, postId) < entry.target);
  });
  if (rest.length === 0) return;
  const least = Math.min.apply(null, rest.map(function (c) { return counts[c.personId] || 0; }));
  rest.forEach(function (c) {
    c.spread = Math.min(POST_SPREAD_PENALTY_CAP, ((counts[c.personId] || 0) - least) * strength);
  });
}

/**
 * 〔請系統幫我調整〕：替補次序用的次數。不用比較 ⇒ null。
 * @param {Object} violation 要更換的格
 * @param {Object[]} state 派工狀態
 * @param {Object} context fine-tune context
 * @returns {?Object.<string, number>}
 */
function postSpreadCountsForReplacement_(violation, state, context) {
  const pair = readAnnounceChairPair_(context);
  const chairs = pair ? state.filter(function (s) {
    return s.serviceDate === violation.serviceDate && s.postId === pair.chairPostId && s.personId;
  }).map(function (s) { return s.personId; }) : [];
  if (!isPostSpreadCompared_(context, violation.serviceDate, violation.postId, chairs)) return null;
  return countPostSpread_(context, state, violation.postId, cellKey_(violation.serviceDate, violation.postId, violation.slotIndex));
}

/** 這一季有沒有主日生效（崗位在這一季有排）。 */
function isPostSpreadActiveInQuarter_(ctx) {
  return (ctx.serviceDates || []).some(function (d) { return isRuleActiveOn_(ctx.rules || {}, RULE_IDS.POST_SPREAD, d.serviceDate); });
}

/**
 * 每個指定崗位的次數分佈（多次生成選優、軟規則量度、規則審閱表用）。沒有生效 ⇒ []。**純函式。**
 * @param {Object} ctx 規則 context（rules、posts、roles、serviceDates、eligibility）
 * @param {Object[]} assignments 派工
 * @returns {Array<{postId: string, max: number, histogram: Object.<number, number>, unused: string[], over: number}>}
 *   unused＝名單上整季 0 次的人；over＝每人超過 2 次的次數總和（排表偏好的目標多過 2 次 ⇒ 以目標計）
 */
function postSpreadStats_(ctx, assignments) {
  if (!isPostSpreadActiveInQuarter_(ctx)) return [];
  const preferences = (ctx.personPostWeights && ctx.personPostWeights.byKey) || {};
  return postSpreadScope_(ctx.rules).filter(function (id) { return !!findPost_(ctx.posts || [], id); }).map(function (postId) {
    const counts = countPostSpread_(ctx, assignments, postId);
    const histogram = {};
    let max = 0;
    let over = 0;
    Object.keys(counts).forEach(function (id) {
      histogram[counts[id]] = (histogram[counts[id]] || 0) + 1;
      max = Math.max(max, counts[id]);
      const wanted = preferences[id + '|' + postId];
      over += Math.max(0, counts[id] - Math.max(2, (wanted && wanted.target) || 0));
    });
    const pool = ((ctx.eligibility || {}).byPost || {})[postId] || [];
    return { postId: postId, max: max, over: over, histogram: histogram,
      unused: pool.filter(function (id) { return !counts[id]; }) };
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
