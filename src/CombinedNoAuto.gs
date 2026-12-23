/**
 * 第一百一十八輪批次 ZB 組：合堂主日（ServiceDates.CombinedKind 有值）有些崗位不自動排，留待執事會通知。
 *
 * 崗位由 Config `COMBINED_NO_AUTO_POST_IDS` 決定（預設主席、報告），不寫死。
 * 和特別主日（SpecialSundays.SkipPostIDs）是兩件事：那是「這一週不設這個崗位」；這裏崗位照樣要有人，只是由執事會決定。
 *
 *   生成：留空，原因寫 COMBINED_NO_AUTO（和「系統排不到」分開，不當空格警告）。
 *   〔請系統幫我調整〕：不自動填，亦不更改人手填了的格。
 *   畫面：「合堂主日，留待執事會通知」；公開職事表及寄出版面照現有「待確認」。
 */

/** 不自動排的預設崗位（Config 留空時用）。 */
const COMBINED_NO_AUTO_POST_IDS_DEFAULT = 'CHAIR,ANNOUNCE';

/** Config 填這個字 ⇒ 全部崗位照常自動排（留空會退回預設，所以要有一個明確的寫法）。 */
const COMBINED_NO_AUTO_NONE = 'NONE';

/** 留空原因的旗標（RosterAssignments.RuleFlags）。只是留空的原因，不是可以違反的規則，所以不放在 RULE_IDS。 */
const COMBINED_NO_AUTO_FLAG = 'COMBINED_NO_AUTO';

/** 留空的原因（畫面用）。 */
const COMBINED_WAIT_TEXT_TC = '合堂主日，留待執事會通知';

/**
 * 解析 Config 值。**純函式。**
 * @param {*} raw Config 值
 * @returns {string[]} PostID（去空白、去重）
 */
function parseCombinedNoAutoPostIds_(raw) {
  const out = [];
  splitList_(raw === undefined || raw === null || raw === '' ? COMBINED_NO_AUTO_POST_IDS_DEFAULT : raw).forEach(function (id) {
    if (id.toUpperCase() !== COMBINED_NO_AUTO_NONE && out.indexOf(id) === -1) out.push(id);
  });
  return out;
}

/** Config `COMBINED_NO_AUTO_POST_IDS`。 */
function readCombinedNoAutoPostIds_() {
  return parseCombinedNoAutoPostIds_(getConfig_(CONFIG_KEYS.COMBINED_NO_AUTO_POST_IDS, COMBINED_NO_AUTO_POST_IDS_DEFAULT));
}

/**
 * 某個主日的某個崗位是不是「合堂、不自動排」。**純函式。**本來就人手填的崗位不算（它有自己的原因）。
 * @param {Object} post 崗位（正規化）
 * @param {Object} serviceDate 主日（readServiceDatesNormalized_()，有 noAutoPostIds）
 * @returns {boolean}
 */
function isCombinedNoAutoPost_(post, serviceDate) {
  if (!post || !serviceDate || isManualFillPost_(post)) return false;
  return (serviceDate.noAutoPostIds || []).indexOf(post.postId) !== -1;
}

/**
 * 同上，用日期及 PostID 查 context。
 * @param {Object} context 要有 serviceDates、posts
 * @param {string} dateStr 主日
 * @param {string} postId 崗位
 * @returns {boolean}
 */
function isCombinedNoAutoCell_(context, dateStr, postId) {
  const sd = ((context && context.serviceDates) || []).filter(function (d) { return d.serviceDate === dateStr; })[0];
  return isCombinedNoAutoPost_(findPost_((context && context.posts) || [], postId), sd);
}

/** 一格的 ruleFlags 有沒有「合堂主日，留待執事會通知」（包括第一百二十二輪的「讀經跟主席」）。 */
function isCombinedWaitFlags_(flags) {
  return (flags || []).indexOf(COMBINED_NO_AUTO_FLAG) !== -1 || isCombinedFollowFlags_(flags);
}

/**
 * 這一格留空時要寫的原因旗標：人手崗位、合堂不自動排 ⇒ 各自的原因；其他 ⇒ 沒有。
 * 幹事清空一格、替補找不到人的時候用（令新版本不會把它當成「系統排不到」）。
 * @param {Object} context fine-tune context
 * @param {string} dateStr 主日
 * @param {string} postId 崗位
 * @param {Object[]} state 全部格（第一百二十二輪批次 DA 組：要知道當日主席是誰）
 * @returns {string[]}
 */
function blankReasonFlagsOf_(context, dateStr, postId, state) {
  const auto = context && context.gridRender && context.gridRender.autoGenerateByPostId;
  if (auto && auto[postId] === false) return [RULE_IDS.NO_AUTO_GENERATE];
  if (isCombinedNoAutoCell_(context, dateStr, postId)) return [COMBINED_NO_AUTO_FLAG];
  const follow = followChairOn_(state, context, dateStr, postId);
  const flag = follow ? followBlankFlagOf_(follow) : '';
  return flag ? [flag] : [];
}

/**
 * 合堂主日仍未填的格（等候執事會通知）。**純函式。**
 * @param {Object[]} state 派工狀態
 * @param {Object} context fine-tune context
 * @returns {Object[]} {serviceDate, postId, slotIndex, waitText}
 */
function listCombinedWaitingCells_(state, context) {
  const out = [];
  (state || []).forEach(function (s) {
    if (isCellFilled_(s.personId, s.freeText)) return;
    const flags = blankReasonFlagsOf_(context, s.serviceDate, s.postId, state);
    if (!isCombinedWaitFlags_(flags)) return;
    const post = findPost_(context.posts || [], s.postId);
    out.push({ serviceDate: s.serviceDate, postId: s.postId, slotIndex: s.slotIndex,
      waitText: combinedWaitTextOf_(flags, post ? post.postNameTC : '') });
  });
  return out;
}

/** 留空時顯示甚麼：合堂留待通知的格一律照「待確認」顯示（不理會該崗位的 EmptyDisplay）。 */
function emptyDisplayOfCell_(assignment, emptyDisplay) {
  return assignment && isCombinedWaitFlags_(assignment.ruleFlags) ? POST_EMPTY_DISPLAY.PENDING : emptyDisplay;
}

/**
 * 這些崗位的中文名稱（按 Posts 次序），用「、」分隔；沒有 ⇒ 空字串。**純函式。**
 * @param {Object[]} posts 已正規化的崗位
 * @param {string[]} postIds Config 的崗位
 * @returns {string}
 */
function describeCombinedNoAutoPosts_(posts, postIds) {
  return (posts || []).filter(function (p) { return postIds.indexOf(p.postId) !== -1 && !isManualFillPost_(p); })
    .map(function (p) { return p.postNameTC || p.postId; }).join('、');
}

/**
 * 〔合堂主日〕視窗的一句說明。讀不到崗位 ⇒ 空字串（不影響視窗）。
 * @returns {string}
 */
function readCombinedNoAutoNoteSafe_() {
  try {
    const names = describeCombinedNoAutoPosts_(readPostsNormalized_(), readCombinedNoAutoPostIds_());
    return names ? '這些主日的' + names + '不會自動排，留待執事會通知；收到通知之後，在職事表直接填。' : '';
  } catch (err) {
    log_('WARN', '合堂主日視窗讀不到不自動排的崗位：' + err.message);
    return '';
  }
}
