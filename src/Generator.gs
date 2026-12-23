/**
 * 讀取排表所需的全部資料，整理成純函式可直接使用的 context 物件。
 * 所有日期在此階段一律正規化為 yyyy-MM-dd 字串，讓核心運算不需再碰時區。
 * @param {string} quarterId 季度 ID
 * @returns {Object} 供 buildRoster_() 使用的 context
 */
function buildGeneratorContext_(quarterId) {
  const config = readConfig_();
  const timezone = config[CONFIG_KEYS.SYS_TIMEZONE] || DEFAULTS.TIMEZONE;

  const quarter = findQuarter_(quarterId);
  if (!quarter) {
    throw new Error('找不到季度: ' + quarterId + '（請檢查 Quarters 工作表）');
  }

  const serviceDates = readServiceDatesNormalized_(quarterId, timezone);
  const posts = readPostsNormalized_();

  const peopleById = {};
  readPeople_().forEach(function (row) {
    const personId = row[COLUMNS.NAME_MAPPING.PERSON_ID];
    const rawMax = row[COLUMNS.NAME_MAPPING.MAX_PER_QUARTER];
    peopleById[personId] = {
      personId: personId,
      nameTC: row[COLUMNS.NAME_MAPPING.NAME_TC],
      maxPerQuarter: (rawMax === '' || rawMax === null || rawMax === undefined) ? null : Number(rawMax)
    };
  });

  // Status 非 ACTIVE 的請假紀錄視為已撤回，不納入判斷。
  const unavailable = readUnavailableNormalized_(timezone);

  // Active=FALSE 的特別主日（例如範例列）不套用。
  // 第六十三輪批次 B 組：同「開季前準備」用同一個函式（buildSpecialSundayByDate_）。
  const specialByDate = buildSpecialSundayByDate_(readSpecialSundays_(quarterId), timezone);

  const carryOverWeeks = Number(config[CONFIG_KEYS.CARRY_OVER_WEEKS]) || 0;
  const quarterStart = toDateString_(quarter[COLUMNS.QUARTERS.START_DATE], timezone);
  const priorInfo = readPriorWeeksInfo_(quarterStart, carryOverWeeks, timezone,
    serviceDates.length > 0 ? serviceDates[0].serviceDate : quarterStart);

  const rules = readRules_();
  const eligibility = readEligibility_();
  const maxPerQuarterDefault = Number(config[CONFIG_KEYS.DEFAULT_MAX_PER_QUARTER]) || DEFAULTS.MAX_PER_QUARTER;

  // 第十六輪批次階段 B：身分名單（堂委／執事）與個人崗位排除。
  // `eligibility.byPost` 用增補後嘅版本蓋過原本嗰個——噉樣下游全部讀
  // `context.eligibility.byPost` 嘅地方（候選池、`HARD_ELIGIBILITY` 檢查、
  // 崗位動用率統計……）自動睇到同一份增補後嘅名單，唔使逐個呼叫點去改，
  // 亦都唔會有邊個地方漏咗改而同其他地方對唔上。
  // `historicalCount` 不會被增補；沒有記錄的人在計分和計配額時用其他人的中位數代替
  //（第一百一十八輪批次 ZF 組，見 fillMissingHistoricalCounts_()），這裏保留真實數字。
  const roleContext = buildRoleContext_(eligibility, posts, timezone);
  eligibility.byPost = roleContext.eligibleByPost;

  // 第一百零五輪批次 RD 組：影音組合、協唱、詩班獻詩日的例外（PostTeams.gs）
  const extras = readRuleExtrasContext_();

  return {
    quarterId: quarterId,
    serviceDates: serviceDates,
    posts: posts,
    eligibility: eligibility,
    roles: roleContext.roles,
    personPostExclusions: roleContext.exclusions,
    peopleById: peopleById,
    teams: extras.teams,
    backingSingers: extras.backingSingers,
    worshipPostId: extras.worshipPostId,
    choirSundayAllowed: extras.choirSundayAllowed,
    unavailable: unavailable,
    specialByDate: specialByDate,
    rules: rules,
    // 第九十輪批次 QA 組：同日不兼任的崗位（Config SAME_DAY_EXCLUSIVE_POST_IDS）
    sameDayExclusivePostIds: readSameDayExclusivePostIds_(),
    // 第九十八輪批次 YA 組：開季前預先安排（領詩、司琴）——鍵＝date|postId|slot
    preAssignments: readPreAssignments_(quarterId, timezone),
    // 第九十輪批次 QB 組：詩班名單用 Posts 哪一行（SEMI_CHOIR_SUNDAY）
    choirGroupPostId: readChoirGroupPostId_(),
    // 第一百零九輪批次 SB 組：只用緊接這一季第一個主日的上一季主日（見 readPriorWeeksInfo_()）
    priorWeeks: priorInfo.weeks,
    priorWeeksNote: describePriorWeeksGap_(priorInfo),
    existingAssignments: readQuarterAssignments_(quarterId, timezone),
    quotaByPerson: computePersonQuotas_(eligibility, peopleById, serviceDates, posts, rules, maxPerQuarterDefault),
    maxPerQuarterDefault: maxPerQuarterDefault,
    selectionStrategy: String(config[CONFIG_KEYS.SELECTION_STRATEGY] || SELECTION_STRATEGIES.LONGEST_UNSERVED).toUpperCase(),
    historicalWeight: readHistoricalWeight_(config),
    scoreWeights: readScoreWeights_(config),
    randomSeed: Number(config[CONFIG_KEYS.RANDOM_SEED]) || 0,
    // 第九輪批次階段 B：分數容差。負數一律當 0（不啟用），避免打錯符號時
    // 產生無法預期的比較行為。見 compareCandidates_()／pickEpsilonWinner_()。
    scoreTieEpsilon: Math.max(0,
      readNumericConfig_(config, CONFIG_KEYS.SCORE_TIE_EPSILON, DEFAULTS.SCORE_TIE_EPSILON)),
    // 第二十六輪批次階段 C：排表偏好。
    // ⚠️ 張表空／未建立 ⇒ byKey 係 {} ⇒ 每次加 0 ⇒ **排表結果同以前
    // 逐個位元一樣**（見 PersonPostWeight.gs 檔頭嘅安全性質）。
    // 參考日期用季初：一筆偏好生唔生效，應該睇「呢一季開始嗰陣」，
    // 唔係「今日執行生成嗰陣」——後者會令同一季喺唔同日重跑出唔同結果。
    // ⚠️ 第二十八輪批次階段 A：**一定要傳基準資料**。
    // 冇基準就冇目標次數，而冇目標次數嘅 entry 會令
    // `computePersonPostWeightBonus_()` 拋錯——特登拋錯而唔係回 0，
    // 因為回 0 會令整個偏好機制靜靜失效而排表結果睇落完全正常
    //（上一輪就係噉樣過咗一整輪都冇人發現）。
    personPostWeights: readActivePersonPostWeights_(
      toDateString_(quarter[COLUMNS.QUARTERS.START_DATE], timezone), timezone,
      buildWeightBaselineData_(quarterId, timezone))
  };
}

/**
 * 為每個人計算本季的「應有次數」配額，按其歷史服侍次數佔全體的比例分配。
 *
 * 取代「每人上限 = 全體平均」的做法：歷史分佈是右偏的，大部分人每季只服侍 1–3 次，
 * 另有一小群核心事奉人員做到 7–8 次。用單一平均值當上限會把核心事奉人員壓在平均線附近。
 *
 * 配額 = (該人全崗位 HistoricalCount 總和 / 全體總和) × 本季可派格數 × 配額倍率
 * 四捨五入後，最少 1 次，最多不超過該人的 MaxPerQuarter（個人值或 Config 預設）。
 * 全部崗位都沒有歷史次數的人，用其他人配額的中位數（第一百一十八輪批次 ZF 組）。
 *
 * @param {Object} eligibility readEligibility_() 的結果
 * @param {Object.<string, Object>} peopleById 在職人員索引
 * @param {Object[]} serviceDates 本季的主日清單
 * @param {Object[]} posts 崗位清單
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @param {number} maxPerQuarterDefault Config 的每季次數上限預設值
 * @returns {Object.<string, number>} {PersonID: 本季配額}
 */
function computePersonQuotas_(eligibility, peopleById, serviceDates, posts, rules, maxPerQuarterDefault) {
  const totalSlots = countAssignableSlots_(serviceDates, posts);
  const multiplier = readQuotaMultiplier_(rules);

  const personTotals = {};
  let grandTotal = 0;
  Object.keys(eligibility.historicalCount).forEach(function (postId) {
    const byPerson = eligibility.historicalCount[postId];
    Object.keys(byPerson).forEach(function (personId) {
      if (!peopleById[personId]) return;
      personTotals[personId] = (personTotals[personId] || 0) + byPerson[personId];
      grandTotal += byPerson[personId];
    });
  });

  const personMaxOf = function (personId) {
    const person = peopleById[personId];
    return (person && person.maxPerQuarter !== null && !isNaN(person.maxPerQuarter))
      ? person.maxPerQuarter : maxPerQuarterDefault;
  };
  const quotas = {};
  Object.keys(personTotals).forEach(function (personId) {
    const share = grandTotal === 0 ? 0 : personTotals[personId] / grandTotal;
    const raw = Math.round(share * totalSlots * multiplier);
    quotas[personId] = Math.max(1, Math.min(personMaxOf(personId), raw));
  });
  if (grandTotal === 0) return quotas; // 全部人都沒有記錄 ⇒ 大家相同

  // 第一百一十八輪批次 ZF 組：全部崗位都沒有記錄的人（新加入名單），以前配額只有 1 次，第二次起就被扣分。
  // 改為用其他人配額的中位數；有部分崗位有記錄的人照舊；個人上限照舊優先。
  const recordedQuotas = {};
  Object.keys(personTotals).forEach(function (personId) {
    if (isHistoricalCountRecorded_(personTotals[personId])) recordedQuotas[personId] = quotas[personId];
  });
  const listed = {};
  Object.keys(personTotals).forEach(function (personId) { listed[personId] = true; });
  Object.keys(eligibility.byPost || {}).forEach(function (postId) {
    const post = findPost_(posts, postId);
    if (!post || !post.autoGenerate) return;
    eligibility.byPost[postId].forEach(function (personId) { if (peopleById[personId]) listed[personId] = true; });
  });
  const filled = fillMissingHistoricalCounts_(Object.keys(listed), recordedQuotas);
  Object.keys(listed).forEach(function (personId) {
    if (recordedQuotas[personId] !== undefined) return;
    quotas[personId] = Math.max(1, Math.min(personMaxOf(personId), Math.round(filled[personId])));
  });
  return quotas;
}

/**
 * 計算本季實際可自動派工的格數，作為配額分配的總量。
 * 排除 AutoGenerate=FALSE 的崗位與主日，以及不在當週的 FIRST_SUNDAY 崗位。
 * @param {Object[]} serviceDates 本季的主日清單
 * @param {Object[]} posts 崗位清單
 * @returns {number} 可派工的格數
 */
function countAssignableSlots_(serviceDates, posts) {
  let total = 0;
  serviceDates.forEach(function (date) {
    if (!date.autoGenerate) return;
    posts.forEach(function (post) {
      if (!post.autoGenerate) return;
      if (post.frequency === POST_FREQUENCY.AS_NEEDED) return;
      if (post.frequency === POST_FREQUENCY.FIRST_SUNDAY && !date.isFirstSundayOfMonth) return;
      total += post.slotCount;
    });
  });
  return total;
}

/**
 * 讀取 SOFT_PERSONAL_QUOTA 的配額倍率（TargetValue）。
 * 規則不存在或未啟用時回傳 1.0，配額計算本身不受影響
 * （是否採用配額扣分由 isRuleEnabled_ 另行判斷）。
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @returns {number} 配額倍率
 */
function readQuotaMultiplier_(rules) {
  const rule = rules[RULE_IDS.PERSONAL_QUOTA];
  if (!rule) return 1;
  const value = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
  return isNaN(value) || value <= 0 ? 1 : value;
}

/**
 * 讀取三個計分量級。三個 Key 都是選填：缺少、留空或數值無效時採用 SCORE_DEFAULTS。
 * 讓量級可在 Config 調校，不需要改動程式碼。
 * @param {Object.<string, *>} config readConfig_() 的結果
 * @returns {{chairDualBonus: number, preferenceBonus: number, selectionWeight: number}} 計分量級
 */
function readScoreWeights_(config) {
  return {
    chairDualBonus: readNumericConfig_(config, CONFIG_KEYS.SCORE_CHAIR_DUAL_BONUS, SCORE_DEFAULTS.CHAIR_DUAL_BONUS),
    preferenceBonus: readNumericConfig_(config, CONFIG_KEYS.SCORE_PREFERENCE_BONUS, SCORE_DEFAULTS.PREFERENCE_BONUS),
    selectionWeight: readNumericConfig_(config, CONFIG_KEYS.SCORE_SELECTION_WEIGHT, SCORE_DEFAULTS.SELECTION_WEIGHT),
    postSpread: readNumericConfig_(config, CONFIG_KEYS.SCORE_POST_SPREAD, SCORE_DEFAULTS.POST_SPREAD),
    postScarcity: readNumericConfig_(config, CONFIG_KEYS.SCORE_POST_SCARCITY, SCORE_DEFAULTS.POST_SCARCITY)
  };
}

/**
 * 讀取一個選填的數值型 Config，缺少或無效時回傳預設值。
 * @param {Object.<string, *>} config readConfig_() 的結果
 * @param {string} key Config 的 Key
 * @param {number} fallback 預設值
 * @returns {number} 讀到的數值或預設值
 */
function readNumericConfig_(config, key, fallback) {
  const raw = config[key];
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number(raw);
  return isNaN(parsed) ? fallback : parsed;
}

/**
 * 讀取 Config 的 SELECTION_WEIGHT_HISTORICAL（歷史服侍次數的加權比重）。
 * 此 Key 為選填：缺少、留空或數值無效時一律回傳 0，
 * 即完全按「最久沒服侍者優先」排序，行為與未設定此權重時相同。
 * @param {Object.<string, *>} config readConfig_() 的結果
 * @returns {number} 介於 0 與 1 之間的權重
 */
function readHistoricalWeight_(config) {
  const raw = config[CONFIG_KEYS.SELECTION_WEIGHT_HISTORICAL];
  if (raw === undefined || raw === null || raw === '') return 0;
  const parsed = Number(raw);
  if (isNaN(parsed)) return 0;
  return Math.min(1, Math.max(0, parsed));
}

/**
 * 在 Quarters 工作表中尋找指定季度。
 * @param {string} quarterId 季度 ID
 * @returns {?Object} 該季度的資料列；找不到時回傳 null
 */
function findQuarter_(quarterId) {
  const rows = readSheet_(SHEETS.QUARTERS);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][COLUMNS.QUARTERS.QUARTER_ID] === quarterId) return rows[i];
  }
  return null;
}

/**
 * 讀取季度開始日之前最後 N 個主日的派工紀錄，用於跨季界的「連續兩週」判斷。
 * 同一個主日若有多個版本，只取版本號最大的那一版。
 * @param {string} quarterStartDate 季度開始日，格式 yyyy-MM-dd
 * @param {number} carryOverWeeks 要往前看的主日數
 * @param {string} timezone 時區
 * @returns {Array<Object.<string, string[]>>} 由舊到新排列，每個元素為 {postId: [personId...]}
 */
function readPriorWeeks_(quarterStartDate, carryOverWeeks, timezone, firstServiceDate) {
  if (carryOverWeeks <= 0) return [];
  return readPriorWeeksInfo_(quarterStartDate, carryOverWeeks, timezone, firstServiceDate).weeks;
}

/**
 * 第一百零九輪批次 SB 組：跨季「上一週」基準——**只用緊接這一季的主日。**
 *
 * 之前取「季度開始日之前、有登記版本」的全部主日，排序後取最後 N 個，沒有核對是否緊接這一季。
 * 上一季不在系統（例如人手排而未匯入）⇒ 會靜靜用更早的主日當「上一週」：應該擋的連續兩週擋不到，
 * 不相關的人反而受影響。現在只接受距離這一季第一個主日不超過 `CARRY_OVER_WEEKS × 7 ＋ 6` 日的主日
 * （某一週因合堂而沒有資料屬正常，所以用日數判斷，不要求逐週連續）。
 * 〔生成〕、〔請系統幫我調整〕、儲存檢查都經 `buildGeneratorContext_()` 用這一支。
 *
 * @param {string} quarterStartDate 季度開始日 yyyy-MM-dd
 * @param {number} carryOverWeeks CARRY_OVER_WEEKS
 * @param {string} timezone 時區
 * @param {string=} firstServiceDate 這一季第一個主日（缺 ⇒ 用季度開始日）
 * @returns {{weeks: Array<Object.<string, string[]>>, dates: string[], latestDate: string, carryOverWeeks: number, short: boolean}}
 */
function readPriorWeeksInfo_(quarterStartDate, carryOverWeeks, timezone, firstServiceDate) {
  const empty = { weeks: [], dates: [], latestDate: '', carryOverWeeks: carryOverWeeks, short: carryOverWeeks > 0 };
  if (!(carryOverWeeks > 0)) return { weeks: [], dates: [], latestDate: '', carryOverWeeks: 0, short: false };

  // ⚠️⚠️ 第六十三輪批次 I 組：**只用 `RosterVersions` 有登記嘅版本。**
  //
  // 舊寫法按「每個主日最大 VersionNo」取上季最後幾週，**唔核對有冇登記**。
  // 現場：`RosterAssignments` 有 273 行 `2026T4 VersionNo=2`，而 `RosterVersions`
  // 只有 2026T4 嘅 v0／v1（一個寫咗一半嘅孤兒版本，見 J 組）。今次剛好只差
  // 2026-11-15 一格，唔喺 `CARRY_OVER_WEEKS=2` 範圍內，所以 2027T1 生成冇受
  // 影響——但嗰個係運氣：差嘅格一落喺最後兩週，「連續兩週」就會用一份
  // 從來冇確認過嘅安排去判斷。
  const registered = readRegisteredVersionKeys_();
  // 第一百一十五輪批次 WB-2：同一個日期值只換算一次（toDateString_ 用 Utilities.formatDate，很慢；
  // 季度越後，之前的派工紀錄越多——2028T3 要逐行換算幾千次，狀態卡多等十多秒）。
  // 只在這一次呼叫內記住；換算結果與逐行呼叫 toDateString_ 完全相同。
  const dateTextMemo = {};
  const dateTextOf = function (value) {
    const key = Object.prototype.toString.call(value) === '[object Date]' ? 'd' + value.getTime() : 's' + String(value);
    if (!Object.prototype.hasOwnProperty.call(dateTextMemo, key)) dateTextMemo[key] = toDateString_(value, timezone);
    return dateTextMemo[key];
  };
  const rows = readSheet_(SHEETS.ROSTER_ASSIGNMENTS).filter(function (row) {
    const dateStr = dateTextOf(row[COLUMNS.ROSTER_ASSIGNMENTS.SERVICE_DATE]);
    if (!dateStr || dateStr >= quarterStartDate) return false;
    return registered[registeredVersionKey_(
      row[COLUMNS.ROSTER_ASSIGNMENTS.QUARTER_ID], row[COLUMNS.ROSTER_ASSIGNMENTS.VERSION_NO])] === true;
  });
  if (rows.length === 0) return empty;

  // 每個主日只保留最大版本號的紀錄
  const maxVersionByDate = {};
  rows.forEach(function (row) {
    const dateStr = dateTextOf(row[COLUMNS.ROSTER_ASSIGNMENTS.SERVICE_DATE]);
    const versionNo = Number(row[COLUMNS.ROSTER_ASSIGNMENTS.VERSION_NO]) || 0;
    if (maxVersionByDate[dateStr] === undefined || versionNo > maxVersionByDate[dateStr]) {
      maxVersionByDate[dateStr] = versionNo;
    }
  });

  const byDate = {};
  rows.forEach(function (row) {
    const dateStr = dateTextOf(row[COLUMNS.ROSTER_ASSIGNMENTS.SERVICE_DATE]);
    if ((Number(row[COLUMNS.ROSTER_ASSIGNMENTS.VERSION_NO]) || 0) !== maxVersionByDate[dateStr]) return;
    const personId = row[COLUMNS.ROSTER_ASSIGNMENTS.PERSON_ID];
    if (!personId) return;
    const postId = row[COLUMNS.ROSTER_ASSIGNMENTS.POST_ID];
    if (!byDate[dateStr]) byDate[dateStr] = {};
    if (!byDate[dateStr][postId]) byDate[dateStr][postId] = [];
    byDate[dateStr][postId].push(personId);
  });

  const sortedDates = Object.keys(byDate).sort();
  const anchor = firstServiceDate || quarterStartDate;
  const maxGap = carryOverWeeks * 7 + 6;
  const near = sortedDates.filter(function (d) {
    const gap = daysBetween_(d, anchor);
    return gap > 0 && gap <= maxGap;
  });
  const used = near.slice(-carryOverWeeks);
  return {
    weeks: used.map(function (d) { return byDate[d]; }), dates: used,
    latestDate: sortedDates.length ? sortedDates[sortedDates.length - 1] : '',
    carryOverWeeks: carryOverWeeks, short: used.length < carryOverWeeks
  };
}

/**
 * 第一百零九輪批次 SB 組：上一季資料不足時的提示（生成確認窗、完成窗、「這一季還要做的」同一句）。**純函式。**
 * @param {{carryOverWeeks: number, short: boolean, latestDate: string}} info readPriorWeeksInfo_() 的結果
 * @returns {string} 不用提示 ⇒ 空字串
 */
function describePriorWeeksGap_(info) {
  if (!info || !(info.carryOverWeeks > 0) || !info.short) return '';
  return '系統內找不到上一季最後 ' + info.carryOverWeeks + ' 週的職事表'
    + (info.latestDate ? '（最近一個有資料的主日是 ' + info.latestDate + '）' : '（系統內沒有更早的職事表）')
    + '。這一季頭一兩週不會核對『同一崗位連續兩週』。如果上一季是人手排的，請先匯入。';
}

/**
 * 第一百零九輪批次 SB 組：某一季的提示（不用建立整個生成 context）。讀不到 ⇒ 空字串（提示不可以變成阻擋）。
 * @param {string} quarterId
 * @returns {string}
 */
function computePriorWeeksNoteForQuarter_(quarterId) {
  try {
    const config = readConfig_();
    const timezone = config[CONFIG_KEYS.SYS_TIMEZONE] || DEFAULTS.TIMEZONE;
    const quarter = findQuarter_(quarterId);
    if (!quarter) return '';
    const quarterStart = toDateString_(quarter[COLUMNS.QUARTERS.START_DATE], timezone);
    const dates = readServiceDatesNormalized_(quarterId, timezone);
    return describePriorWeeksGap_(readPriorWeeksInfo_(quarterStart, Number(config[CONFIG_KEYS.CARRY_OVER_WEEKS]) || 0, timezone,
      dates.length > 0 ? dates[0].serviceDate : quarterStart));
  } catch (err) {
    log_('WARN', '算不到上一季資料提示：' + err.message);
    return '';
  }
}

/**
 * 第六十三輪批次 I／J 組：`RosterVersions` 登記咗嘅（季度, 版本）。
 * @returns {Object.<string, boolean>} `registeredVersionKey_()` 為鍵
 */
function readRegisteredVersionKeys_() {
  const V = COLUMNS.ROSTER_VERSIONS;
  const out = {};
  readSheet_(SHEETS.ROSTER_VERSIONS).forEach(function (row) {
    out[registeredVersionKey_(row[V.QUARTER_ID], row[V.VERSION_NO])] = true;
  });
  return out;
}

/**
 * （季度, 版本）嘅鍵。版本號一律轉數字，`'2'` 同 `2` 係同一個。
 * @param {*} quarterId 季度 ID
 * @param {*} versionNo 版本號
 * @returns {string}
 */
function registeredVersionKey_(quarterId, versionNo) {
  return String(quarterId || '').trim() + '|' + Number(versionNo);
}

/**
 * 讀取指定季度已存在的派工紀錄，供 LockPostIDs 保留現有值使用。
 * 同一格若有多個版本，只取版本號最大的那一版。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {Object.<string, Object>} 以 "serviceDate|postId|slotIndex" 為鍵的紀錄對照
 */
function readQuarterAssignments_(quarterId, timezone) {
  const rows = readSheet_(SHEETS.ROSTER_ASSIGNMENTS).filter(function (row) {
    return row[COLUMNS.ROSTER_ASSIGNMENTS.QUARTER_ID] === quarterId;
  });
  const result = {};
  rows.forEach(function (row) {
    const dateStr = toDateString_(row[COLUMNS.ROSTER_ASSIGNMENTS.SERVICE_DATE], timezone);
    const key = dateStr + '|' + row[COLUMNS.ROSTER_ASSIGNMENTS.POST_ID] + '|' + row[COLUMNS.ROSTER_ASSIGNMENTS.SLOT_INDEX];
    const versionNo = Number(row[COLUMNS.ROSTER_ASSIGNMENTS.VERSION_NO]) || 0;
    if (!result[key] || versionNo >= result[key].versionNo) {
      result[key] = {
        versionNo: versionNo,
        personId: row[COLUMNS.ROSTER_ASSIGNMENTS.PERSON_ID],
        personName: row[COLUMNS.ROSTER_ASSIGNMENTS.PERSON_NAME_SNAPSHOT]
      };
    }
  });
  return result;
}

/**
 * 排表核心：純函式，只依 context 內的資料運算，不讀寫任何工作表。
 * 逐週、逐崗位（依 DisplayOrder）、逐 slot 派人。
 * @param {Object} context buildGeneratorContext_() 產生的資料集
 * @returns {{assignments: Object[], warnings: Object[]}} 派工結果與警告清單
 */
function buildRoster_(context) {
  const rules = context.rules;
  const random = makeSeededRandom_(context.randomSeed);
  const assignments = [];
  const warnings = [];

  /** @type {Object.<string, number>} 每人本季已派次數 */
  const quarterCount = {};
  // 第二十六輪批次階段 C：逐個 (人|崗位) 數本季已排幾多次，
  // 供排表偏好嘅「遞減加分」用（見 computePersonPostWeightBonus_()）。
  const postCount = {};
  /** @type {Object.<string, string>} 每人最後一次服侍的日期（yyyy-MM-dd） */
  const lastServed = {};

  // 用季前 CARRY_OVER_WEEKS 週的紀錄，作為第一週的「上一週」基準
  let previousWeek = context.priorWeeks.length > 0
    ? context.priorWeeks[context.priorWeeks.length - 1]
    : {};

  // 第一百零五輪批次 RD 組：先為每個影音組合選定組合週（沒有填 PostTeams ⇒ 空計劃，排表結果不變）
  const teamPlan = planTeamWeeks_(context);

  // 各條比例型 SOFT 規則的達成率追蹤
  // dualQualified / dualAssigned 供 SOFT_CHAIR_PREFER_DUAL 使用
  const ratioState = {
    chairEqAnnounce: 0,
    announceConsecutive: 0,
    weeksCounted: 0,
    dualQualified: 0,
    dualAssigned: 0
  };

  for (let w = 0; w < context.serviceDates.length; w++) {
    const serviceDate = context.serviceDates[w];
    const special = context.specialByDate[serviceDate.serviceDate] || { skipPostIds: [], lockPostIds: [] };
    /** @type {Object.<string, string[]>} 本週已派人：{postId: [personId...]} */
    const weekByPost = {};
    /** @type {Object.<string, string[]>} 本週已派人：{personId: [postId...]} */
    const weekByPerson = {};

    // 第一百一十八輪批次 ZE 組：這一日有計劃的組合週 ⇒ 先記下現況，做不到全組服侍就還原重排
    const undo = Object.keys(teamPlan.byTeam).some(function (id) { return teamPlan.byTeam[id].indexOf(serviceDate.serviceDate) !== -1; })
      ? { assignments: assignments.length, warnings: warnings.length,
        maps: [quarterCount, postCount, lastServed, ratioState].map(function (m) { return { target: m, copy: Object.assign({}, m) }; }) }
      : null;

    ratioState.weeksCounted++;

    // 第九十輪批次 QA 組：這一週鎖定格裏已經有人的同日不兼任崗位（領詩、司琴）——
    // 鎖定格按崗位次序才登記，排在它前面的崗位也要先避開那個人。
    const sameDayReserved = buildSameDayReservedForWeek_(context, serviceDate, special);

    // 第一百二十二輪批次 DA 組：合堂主日先排主席，緊接着排跟主席的崗位（其他主日的次序不變）
    const weekPosts = postsInFollowOrder_(context, serviceDate);
    const weekStart = assignments.length;
    for (let p = 0; p < weekPosts.length; p++) {
      const post = weekPosts[p];
      const skipReason = getSkipReason_(post, serviceDate, special, rules);

      for (let slot = 1; slot <= post.slotCount; slot++) {
        const baseRow = {
          serviceDateId: serviceDate.serviceDateId,
          serviceDate: serviceDate.serviceDate,
          postId: post.postId,
          slotIndex: slot
        };

        // 第九十八輪批次 YA 組：開季前預先安排的格直接放入（不設的格——特別主日 SkipPostIDs 等——照舊留空）
        const preAssigned = findPreAssignedCell_(context, baseRow, skipReason);
        if (preAssigned) {
          const preName = preAssigned.personId
            ? (context.peopleById[preAssigned.personId] ? context.peopleById[preAssigned.personId].nameTC : preAssigned.personId)
            : preAssigned.freeText;
          assignments.push(makeAssignment_(baseRow, preAssigned.personId, preName, ASSIGN_SOURCE.PREASSIGNED, []));
          if (preAssigned.personId) {
            registerAssigned_(preAssigned.personId, post, serviceDate, weekByPost, weekByPerson, quarterCount, lastServed, postCount);
          }
          continue;
        }

        if (skipReason) {
          assignments.push(makeAssignment_(baseRow, '', '', ASSIGN_SOURCE.SKIPPED, [skipReason.ruleId]));
          continue;
        }

        if (special.lockPostIds.indexOf(post.postId) !== -1) {
          const locked = context.existingAssignments[
            serviceDate.serviceDate + '|' + post.postId + '|' + slot
          ];
          const lockedPersonId = locked ? locked.personId : '';
          const lockedName = lockedPersonId
            ? (context.peopleById[lockedPersonId] ? context.peopleById[lockedPersonId].nameTC : locked.personName)
            : '';
          assignments.push(makeAssignment_(baseRow, lockedPersonId, lockedName, ASSIGN_SOURCE.LOCKED, []));
          if (!lockedPersonId) {
            warnings.push(makeWarning_(baseRow, '', '這個崗位在這個特別主日已鎖定，但沒有現有的人可以保留，需要人手填寫'));
          } else {
            registerAssigned_(lockedPersonId, post, serviceDate, weekByPost, weekByPerson, quarterCount, lastServed, postCount);
          }
          continue;
        }

        const outcome = pickPerson_({
          context: context,
          post: post,
          slot: slot,
          serviceDate: serviceDate,
          weekByPost: weekByPost,
          weekByPerson: weekByPerson,
          sameDayReserved: sameDayReserved,
          previousWeek: previousWeek,
          quarterCount: quarterCount,
          postCount: postCount,
          lastServed: lastServed,
          ratioState: ratioState,
          random: random,
          assignments: assignments,
          teamPlan: teamPlan
        });

        // 第一百二十二輪批次 DA 組：主席未定 ⇒ 讀經一起留空，等候通知（不是「系統排不到」，沒有警告）
        if (outcome.waitFlag) {
          assignments.push(makeAssignment_(baseRow, '', '', ASSIGN_SOURCE.SKIPPED, [outcome.waitFlag]));
          continue;
        }

        if (!outcome.personId) {
          assignments.push(makeAssignment_(baseRow, '', '', ASSIGN_SOURCE.SKIPPED, [RULE_IDS.ELIGIBILITY]));
          warnings.push(makeWarning_(baseRow, RULE_IDS.ELIGIBILITY, outcome.reason));
          continue;
        }

        const person = context.peopleById[outcome.personId];
        const violatedIds = outcome.violations.map(function (v) { return v.ruleId; });
        assignments.push(makeAssignment_(
          baseRow,
          outcome.personId,
          person ? person.nameTC : outcome.personId,
          outcome.forced ? ASSIGN_SOURCE.FORCED : ASSIGN_SOURCE.AUTO,
          violatedIds
        ));

        // OnViolation 為 IGNORE 的規則不產生警告，只影響排序
        outcome.violations.forEach(function (v) {
          if (v.onViolation === ON_VIOLATION.IGNORE) return;
          warnings.push(makeWarning_(baseRow, v.ruleId, v.reason));
        });

        registerAssigned_(outcome.personId, post, serviceDate, weekByPost, weekByPerson, quarterCount, lastServed, postCount);
        updateRatioState_(post, outcome.personId, weekByPost, previousWeek, rules, ratioState, context.eligibility);
      }
    }

    if (undo && cancelIncompleteTeamWeeks_(teamPlan, context, serviceDate.serviceDate, weekByPerson).length > 0) {
      assignments.length = undo.assignments;
      warnings.length = undo.warnings;
      undo.maps.forEach(function (m) {
        Object.keys(m.target).forEach(function (k) { delete m.target[k]; });
        Object.assign(m.target, m.copy);
      });
      w--;   // 重排同一個主日（每次最少取消一個組合，所以一定會完結）
      continue;
    }
    if (weekPosts !== context.posts) restorePostOrder_(context, assignments, weekStart);
    previousWeek = withoutFollowChairs_(context, serviceDate, weekByPost);
  }

  // 第八十五輪批次 LD 組：貪心法之後補空格——留空數不可以多過人手檢查的最少留空數
  const result = { assignments: assignments, warnings: warnings, teamPlan: teamPlan };
  result.blankRepair = repairRosterBlanksWithStaffingFlow_(context, result);
  // 第一百二十二輪批次 DA 組：補空格補上了合堂主日的主席 ⇒ 讀經跟着填上
  fillFollowersAfterRepair_(context, result);
  // 第一百二十輪 BD 組：排不到人的格，備註和完成窗、狀態卡用同一個原因（按補空格之後的整份表計算）
  result.warnings = explainGapWarnings_(context, result);
  return result;
}

/**
 * 第九十輪批次 QA 組：這一週鎖定格（SpecialSundays.LockPostIDs）裏已經有人的同日不兼任崗位。
 * @param {Object} context 生成器 context
 * @param {Object} serviceDate 主日
 * @param {Object} special 該主日的特別安排
 * @returns {Object.<string, string>} {PersonID: PostID}
 */
function buildSameDayReservedForWeek_(context, serviceDate, special) {
  const out = {};
  const ids = context.sameDayExclusivePostIds;
  if (!isSameDayExclusiveActive_(context.rules, ids)) return out;
  (special.lockPostIds || []).forEach(function (postId) {
    if (ids.indexOf(postId) === -1) return;
    const post = findPost_(context.posts, postId);
    const slots = post ? post.slotCount : 1;
    for (let slot = 1; slot <= slots; slot++) {
      const locked = (context.existingAssignments || {})[serviceDate.serviceDate + '|' + postId + '|' + slot];
      if (locked && locked.personId && !out[locked.personId]) out[locked.personId] = postId;
    }
  });
  // 第九十八輪批次 YA 組：開季前預先安排的領詩、司琴也一樣先保留（這一日不設的崗位不算）
  const pre = context.preAssignments || {};
  Object.keys(pre).sort().forEach(function (k) {
    const c = pre[k];
    if (c.serviceDate !== serviceDate.serviceDate || !c.personId || ids.indexOf(c.postId) === -1) return;
    if ((special.skipPostIds || []).indexOf(c.postId) !== -1) return;
    if (!out[c.personId]) out[c.personId] = c.postId;
  });
  return out;
}

/**
 * 第九十八輪批次 YA 組：這一格的開季前預先安排（可以放入的才回傳）。
 * 只在「沒有不設原因」或「不設原因只是系統不自動派人（NO_AUTO_GENERATE）、合堂留待通知（COMBINED_NO_AUTO）」時放入——
 * 特別主日 SkipPostIDs、每月第一主日限定等結構性不設的格照舊留空。
 * @param {Object} context 生成器 context
 * @param {Object} baseRow {serviceDate, postId, slotIndex}
 * @param {?{ruleId: string}} skipReason getSkipReason_() 的結果
 * @returns {?{personId: string, freeText: string}}
 */
function findPreAssignedCell_(context, baseRow, skipReason) {
  const pre = (context.preAssignments || {})[cellKey_(baseRow.serviceDate, baseRow.postId, baseRow.slotIndex)];
  if (!pre || (!pre.personId && !pre.freeText)) return null;
  if (skipReason && skipReason.ruleId !== RULE_IDS.NO_AUTO_GENERATE
      && skipReason.ruleId !== COMBINED_NO_AUTO_FLAG) return null;
  return pre;
}

/**
 * 排同日不兼任崗位時，這個人今日已經有的其他崗位（中文名，「、」分隔）。
 * @param {Object} state 排表狀態
 * @param {string} personId 候選人
 * @param {string} postId 正在排的崗位
 * @returns {string}
 */
function describeSameDayOtherPosts_(state, personId, postId) {
  const ids = (state.weekByPerson[personId] || []).filter(function (id) { return id !== postId; });
  const reserved = (state.sameDayReserved || {})[personId];
  if (reserved && reserved !== postId && ids.indexOf(reserved) === -1) ids.push(reserved);
  return ids.map(function (id) {
    const p = findPost_(state.context.posts, id);
    return p ? p.postNameTC : id;
  }).join('、') || '其他崗位';
}

/**
 * 判斷某崗位在某個主日是否整格留空，並回傳對應的規則 ID。
 * 只有在 RuleSettings 中該規則 Enabled=TRUE 時才生效。
 * @param {Object} post 崗位資料
 * @param {Object} serviceDate 主日資料
 * @param {Object} special 該主日的特別安排（skipPostIds / lockPostIds）
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @returns {?{ruleId: string, reason: string}} 需留空時回傳原因；否則回傳 null
 */
function getSkipReason_(post, serviceDate, special, rules) {
  // ⚠️⚠️ 第六十三輪批次 B 組：**次序係重點。**
  //
  //   1. 每月第一主日限定（結構性不適用）——永遠排最前
  //   2. 特別主日嘅 `SkipPostIDs`
  //   3. `AutoGenerate = FALSE`／`AS_NEEDED`
  //
  // 舊次序係 3 排喺 2 前面。講員、翻譯、獻花 `AutoGenerate = FALSE`，
  // 所以永遠拎到 `HARD_NO_AUTO_PREACHER`，`SkipPostIDs` 寫咗
  // `PREACHER,TRANSLATOR` 都冇作用。
  //
  // 現場（`2027T4` v0，2027-10-03，`SkipPostIDs=CHAIR,PREACHER,TRANSLATOR,WORSHIP,PIANO`）：
  // CHAIR／WORSHIP／PIANO 係 `HARD_SPECIAL_SUNDAY_SKIP`，但 PREACHER／TRANSLATOR
  // 係 `HARD_NO_AUTO_PREACHER`，公開版顯示「待確認」；「講員未填」永遠多數一週，
  // 填講員畫面叫幹事去填一個本來唔設嘅講員。
  //
  // ⚠️ 已經生成咗嘅版本**唔回頭改**——呢個只影響之後生成嘅。
  if (post.frequency === POST_FREQUENCY.FIRST_SUNDAY
      && !serviceDate.isFirstSundayOfMonth
      && isRuleEnabled_(rules, RULE_IDS.COMMUNION_FIRST_SUNDAY)) {
    return { ruleId: RULE_IDS.COMMUNION_FIRST_SUNDAY, reason: '此崗位只在每月第一個主日安排' };
  }
  if (special.skipPostIds.indexOf(post.postId) !== -1) {
    // 階段 A：獨立的 ruleId（不共用 NO_AUTO_GENERATE），讓顯示層可以把「這個崗位
    // 平常會自動生成，只是這一週因為特別主日而跳過」跟「這個崗位本來就永遠不
    // 自動生成」分開標示，見 SPECIAL_SKIP_RULE_IDS。
    return { ruleId: RULE_IDS.SPECIAL_SUNDAY_SKIP, reason: '此崗位在該特別主日的 SkipPostIDs 名單內' };
  }
  if (!post.autoGenerate && isRuleEnabled_(rules, RULE_IDS.NO_AUTO_GENERATE)) {
    return { ruleId: RULE_IDS.NO_AUTO_GENERATE, reason: '此崗位 AutoGenerate=FALSE，系統不自動派人' };
  }
  if (post.frequency === POST_FREQUENCY.AS_NEEDED) {
    return { ruleId: RULE_IDS.NO_AUTO_GENERATE, reason: '此崗位 Frequency=AS_NEEDED，按需要人手安排' };
  }
  // 第一百一十八輪批次 ZB 組：合堂主日，留待執事會通知
  if (isCombinedNoAutoPost_(post, serviceDate)) {
    return { ruleId: COMBINED_NO_AUTO_FLAG, reason: COMBINED_WAIT_TEXT_TC };
  }
  if (!serviceDate.autoGenerate) {
    return { ruleId: RULE_IDS.NO_AUTO_GENERATE, reason: '該主日 AutoGenerate=FALSE' };
  }
  return null;
}

/**
 * ⚠️⚠️ 第六十三輪批次 K 組：**`NO_AUTO_GENERATE` 嘅唯一判斷。**
 *
 * 現場（2026-10-20 瀏覽器實測，`2028T2` v0）：經「填講員／翻譯／獻花」
 * 填咗 3 格獻花（人名喺 `NameMapping`，所以有 PersonID）。之後撳
 * 「儲存及寄出」，確認畫面列出：
 *
 *   ⚠ 違反了一定要遵守的規則：3 格
 *   4 月 2 日　FLOWER——這個崗位不由系統排，要你自己填
 *
 * ——幹事**正正就係**自己填咗，系統反而話佢違反「要你自己填」。
 * 之後**每一次**儲存、套用申報都要打字「確認」放行。放行本來係畀
 * 「真正違反規則」用嘅，變成日常噪音，幹事會習慣性亂放行。
 *
 * 成因：舊寫法係「`AutoGenerate = FALSE` 嘅崗位**凡有 PersonID 就報**」，
 * 唔理係邊個放落去。外請講員冇 PersonID 所以冇事；獻花、會友做講員／翻譯
 * 全部中招。
 *
 * 規則：**系統自己排咗**先算違反；人手放（`HUMAN_ASSIGN_SOURCES`）一律唔算。
 *
 * ⚠️ 來源**唔知**（`null`／空）一律當系統排——即係保留舊行為。
 * 呢個係刻意嘅：fine-tune 搵替補嗰陣試放一個人落去，嗰格就係
 * 「系統揀嘅人」，一定要照報，否則系統會自己建議一個講員。
 *
 * ⚠️ 兩個入口都要叫呢支，唔可以各自寫：
 *   `findStateViolations_()`（FineTune.gs）——儲存、套用申報、提案、回退
 *   `checkHardRuleViolations_()`（Verify.gs）——核對職事表
 *
 * @param {?Object} post 崗位（`readPostsNormalized_()` 形狀）
 * @param {?string} assignSource 呢一格嘅來源；唔知就傳 `null`
 * @returns {boolean} 係咪違反
 */
function isNoAutoGenerateViolation_(post, assignSource) {
  if (!post || post.autoGenerate) return false;
  return HUMAN_ASSIGN_SOURCES.indexOf(assignSource) === -1;
}

/**
 * 第七十三輪批次 BB 組：「不在這個崗位的名單上」（`RULE_IDS.ELIGIBILITY`）要唔要查。
 *
 * 講員／翻譯／獻花係人手填（`Posts.AutoGenerate = FALSE`），任何會友都可以做，
 * 唔存在「要喺名單上」呢回事——查咗只會令放行框變成日常噪音（第七十一輪現場：獻花填一位
 * 唔喺獻花名單上嘅會友，之後每次儲存都要打字放行）。所以人手填嘅崗位**唔查名單**。
 * 按 `AutoGenerate` 欄判斷，**唔寫死崗位名或 PostID**（崗位會增減）。
 * 搵唔到崗位資料（`post` 為空）⇒ 照舊要查（保守）。
 *
 * ⚠️ 只有名單呢一條唔查；其他規則（不能服侍、同日衝突、身分限制……）照舊。
 * 兩個入口都要叫呢支，唔可以各自寫：
 *   `findStateViolations_()`（FineTune.gs）——儲存、檢查我的改動、請系統幫我調整、匯入檢查、提案、回退
 *   `checkHardRuleViolations_()`（Verify.gs）——核對職事表
 *
 * @param {?Object} post 崗位（`readPostsNormalized_()` 形狀）
 * @returns {boolean} true＝要查名單
 */
function isEligibilityCheckedPost_(post) {
  return !post || !!post.autoGenerate;
}

/**
 * 為單一 slot 挑選人選：先以 HARD 規則篩選，再依違規扣分與選人策略排序。
 *
 * 階段 A（Opus 深度輪）修正：若所有候選人都違反 HARD 規則，**留空並發出
 * 警告**，不再「改選違規最輕者並標記為 forced」。
 *
 * 原本的 forced 機制會令系統在候選人池非空、但每個人都違反至少一條 HARD
 * 規則時（最典型：整個崗位池當週全部表明不能服侍），自動指派其中一人，
 * 即時造成 HARD 規則違反——雖然步驟 3／5 之後會透過「確認放行」關卡要求
 * 幹事人手確認才能前進 Stage，但違反本身在生成當下已經發生，不是「留空
 * 待人手處理」。這跟系統「絕不自動違反硬規則，寧可留空」的設計原則不一致，
 * 已在 `docs/系統範圍稽核.md` 記錄為本輪找到的演算法問題並修正。
 *
 * 修正後：`candidates.length === 0`（完全沒有合資格人選）與「有候選人池，
 * 但全部都違反 HARD 規則」現在是同一種結果——留空、`ASSIGN_SOURCE.SKIPPED`、
 * 產生警告，交給 `summariseBlankAssignments_()` 歸入「系統應該排但排不出」
 * 的「真正缺口」統計，讓幹事在步驟 1 的完成畫面就直接看到，需要人手指派。
 *
 * @param {Object} state 目前的排表狀態（context / post / slot / 各項累計資料）
 * @returns {{personId: string, violations: Object[], forced: boolean, reason: string}} 挑選結果
 */
function pickPerson_(state) {
  // 第一百二十二輪批次 DA 組：合堂主日跟主席的崗位由當日主席擔任，不在名單上選人
  const follow = followCellOfState_(state);
  if (follow) return pickFollowChairPerson_(state, follow);

  const pool = state.context.eligibility.byPost[state.post.postId] || [];
  const candidates = pool.filter(function (personId) {
    return !!state.context.peopleById[personId];
  });

  if (candidates.length === 0) {
    return {
      personId: '',
      violations: [],
      forced: false,
      reason: '此崗位在名單上沒有任何在職的合資格人選'
    };
  }

  // 依 PersonID 排序後才抽亂數，確保同一 RANDOM_SEED 每次產生相同結果
  const sorted = candidates.slice().sort();
  const historicalByPost = state.context.eligibility.historicalCount[state.post.postId] || {};
  // 第一百一十八輪批次 ZF 組：沒有歷史次數的人用同一崗位其他人的中位數計分
  const historicalForScore = fillMissingHistoricalCounts_(sorted, historicalByPost);
  const scored = sorted.map(function (personId) {
    const violations = evaluateViolations_(personId, state);
    const lastServed = state.lastServed[personId] || '';
    return {
      personId: personId,
      violations: violations,
      penalty: sumPenalty_(violations),
      bonus: computeBonus_(personId, state),
      hasHard: violations.some(function (v) { return v.level === RULE_LEVELS.HARD; }),
      lastServed: lastServed,
      staleness: lastServed ? daysBetween_(lastServed, state.serviceDate.serviceDate) : null,
      historicalCount: historicalByPost[personId] || 0,
      historicalForScore: historicalForScore[personId],
      tieBreak: state.random()
    };
  });
  applySelectionScores_(scored, state.context.historicalWeight);
  // 第一百一十八輪批次 ZC 組：同一季平均分配
  applyPostSpread_(scored, state);

  // 選人分數要真正參與計分，而不是只做同分時的決勝。
  // 否則 SOFT_QUARTER_DISTRIBUTION 一旦扣分，任何選人偏好都會被壓過，
  // 令服侍次數卡在 3-5 次，永遠達不到歷史上核心事奉人員 8 次的水平。
  scored.forEach(function (c) {
    c.score = c.penalty + c.spread - c.bonus - (c.selectionScore * state.context.scoreWeights.selectionWeight);
  });
  // 第一百一十八輪批次 ZC／ZD 組：這些扣分不可以勝過準硬規則
  keepSoftAdjustBelowSemi_(scored, state.context.scoreTieEpsilon || 0);

  const clean = scored.filter(function (c) { return !c.hasHard; });
  if (clean.length === 0) {
    return {
      personId: '',
      violations: [],
      forced: false,
      // 第一百二十輪 BD 組：不寫規則代號。逐人原因在生成完成後按整份表計算（explainGapWarnings_）
      reason: '名單上的人當日全部不能擔任這個崗位，系統留空，不會為了填滿而違反一定要遵守的規則'
    };
  }
  const finalists = clean;

  // 第九輪批次階段 B：epsilon 容差（Config 的 SCORE_TIE_EPSILON，預設 0＝不啟用）。
  // 排序保留給下面的 trace 顯示用；真正的優勝者一律由 pickEpsilonWinner_() 決定，
  // 原因見該函式的說明（sort 遇上不可傳遞的比較函式會有「近似鏈」問題）。
  const epsilon = state.context.scoreTieEpsilon || 0;
  finalists.sort(function (a, b) { return compareCandidates_(a, b, state.context.selectionStrategy, epsilon); });
  const winner = pickEpsilonWinner_(finalists, state.context.selectionStrategy, epsilon);

  if (state.context.trace) {
    state.context.trace.push({
      serviceDate: state.serviceDate.serviceDate,
      postId: state.post.postId,
      slotIndex: state.slot,
      winner: winner.personId,
      ratioState: {
        weeksCounted: state.ratioState.weeksCounted,
        chairEqAnnounce: state.ratioState.chairEqAnnounce,
        announceConsecutive: state.ratioState.announceConsecutive,
        dualQualified: state.ratioState.dualQualified,
        dualAssigned: state.ratioState.dualAssigned
      },
      candidates: finalists.slice(0, TRACE_CANDIDATE_LIMIT).map(function (c) {
        return {
          personId: c.personId,
          penalty: c.penalty,
          bonus: c.bonus,
          spread: c.spread,
          selectionScore: c.selectionScore,
          historicalCount: c.historicalCount,
          historicalForScore: c.historicalForScore,
          staleness: c.staleness,
          score: c.score,
          violations: c.violations.map(function (v) { return v.ruleId; })
        };
      })
    });
  }

  return {
    personId: winner.personId,
    violations: winner.violations,
    // clean 只保留 !hasHard 的候選人，走到這裡代表 winner 一定沒有 HARD 違反
    // （最多只有 SEMI_HARD／SOFT），forced 永遠是 false——上面 clean.length===0
    // 的分支已經處理了「全部候選人都違反 HARD 規則」的情況，不會再走到這裡。
    forced: false,
    reason: ''
  };
}

/**
 * 比較兩位候選人的優先次序：規則扣分少者優先，其次選人分數高者優先，最後用 seeded 亂數。
 *
 * 第九輪批次階段 B 新增 `epsilon` 參數（分數容差），用來根治「RANDOM_SEED 完全
 * 沒有作用」這個問題：`score = penalty - bonus - selectionScore × selectionWeight`，
 * 其中 `selectionScore` 是連續浮點數，兩個人的 score 實務上幾乎不可能剛好相等，
 * 所以 `a.score !== b.score` 幾乎永遠成立，`tieBreak`（唯一用到 seed 的地方）
 * 永遠輪不到——實測 30 個不同 seed 產生逐格完全相同的職事表，`generateBest_()`
 * 跑 20 次等於把同一份表算 20 次。
 *
 * **epsilon = 0 時，本函式的行為跟加入這個參數之前逐字相同**：
 * `Math.abs(a.score - b.score) > 0` 跟原本的 `a.score !== b.score` 是同一個條件
 * （兩數不等 ⟺ 差的絕對值大於 0）。這是刻意的——預設值就是 0，不啟用時
 * 排表結果一格都不會變，要真的改變行為必須由幹事自己在 Config 設定非零值。
 *
 * @param {Object} a 候選人 A 的評分結果
 * @param {Object} b 候選人 B 的評分結果
 * @param {string} strategy 選人策略；非 LONGEST_UNSERVED 時只用亂數決定
 * @param {number=} epsilon 分數容差，差距在這個範圍內視為同分；預設 0（不啟用）
 * @returns {number} 排序用的比較值
 */
function compareCandidates_(a, b, strategy, epsilon) {
  const eps = (epsilon > 0) ? epsilon : 0;
  if (Math.abs(a.score - b.score) > eps) return a.score - b.score;
  // 只在**沒有**啟用容差時才保留 selectionScore 這一層。
  //
  // 原因（離線測試實際抓到的問題）：只對 score 加容差是不夠的——`selectionScore`
  // 本身也是連續浮點數，兩個人幾乎不可能相等，所以同分群組內的決勝權只是從
  // 「score」轉移到「selectionScore」，`tieBreak`（唯一用到 seed 的地方）
  // 一樣永遠輪不到，換 seed 照樣產生逐格相同的表，等於白做。
  // 第一版改動就是這樣寫，測試量度到「容差確實改變了排表結果，但 30 個 seed
  // 仍然只產生 1 份表」，才發現這一層。
  //
  // 而且這一層在容差生效時本來就是重複計算：`score` 的定義是
  // `penalty - bonus - selectionScore × selectionWeight`，**已經包含了
  // selectionScore**。既然兩個人的 score 差距在容差之內、視為「一樣好」，
  // 就不應該再拿已經算進去的同一個訊號決勝一次，應該直接交給 seed 亂數。
  //
  // eps === 0 時這一層原封不動保留，所以預設行為跟加入容差之前逐字相同。
  if (eps === 0 && strategy === SELECTION_STRATEGIES.LONGEST_UNSERVED
    && a.selectionScore !== b.selectionScore) {
    return b.selectionScore - a.selectionScore;
  }
  return a.tieBreak - b.tieBreak;
}

/**
 * 從候選人中挑出優勝者，容差版本。
 *
 * 為什麼不直接用 `finalists.sort(compareCandidates_)[0]`：加了 epsilon 之後，
 * `compareCandidates_()` 不再是一個**可傳遞**（transitive）的比較函式——
 * a≈b、b≈c 不代表 a≈c（a 與 c 可能相差 2×epsilon）。把不可傳遞的比較函式交給
 * `Array.prototype.sort()`，結果雖然仍然可重現（同一組輸入必定得出同一個輸出），
 * 但可能經由「近似鏈」讓一個分數遠差於最佳者的候選人排到第一——epsilon 越大
 * 越容易發生。那等於在幹事完全不知情的情況下降低排表品質。
 *
 * 這裡改為明確定義：**只有「跟最佳分數相差不超過 epsilon」的候選人才算同分**，
 * 同分群組之內再用 selectionScore 與 tieBreak 決勝。這樣：
 * - 優勝者永遠不會比最佳分數差超過 epsilon（差距有明確上界，不會被鏈式放大）；
 * - 同分群組內任何兩人的分數差最多是 epsilon，所以群組內用
 *   `compareCandidates_()` 排序時，一律走到 selectionScore／tieBreak 那兩層，
 *   等於一個真正可傳遞的排序，不會有上面那個問題；
 * - **epsilon = 0 時結果跟舊寫法逐字相同**：群組＝分數剛好等於最低分的那些人，
 *   再按 selectionScore 高者優先、tieBreak 細者優先，正是原本
 *   `sort(compareCandidates_)[0]` 會挑出來的同一個人。
 *
 * @param {Object[]} finalists 已濾走 HARD 違反的候選人（至少一個）
 * @param {string} strategy 選人策略
 * @param {number} epsilon 分數容差
 * @returns {Object} 優勝的候選人
 */
function pickEpsilonWinner_(finalists, strategy, epsilon) {
  const eps = (epsilon > 0) ? epsilon : 0;

  let bestScore = finalists[0].score;
  for (let i = 1; i < finalists.length; i++) {
    if (finalists[i].score < bestScore) bestScore = finalists[i].score;
  }

  const tied = finalists.filter(function (c) { return c.score <= bestScore + eps; });
  tied.sort(function (a, b) { return compareCandidates_(a, b, strategy, eps); });
  return tied[0];
}

/**
 * 第一百一十八輪批次 ZF 組：一個歷史次數算不算「有記錄」。
 * 新增資格時系統寫 0（WebAppEligibility.gs、RequestsApply.gs），所以空白和 0 都是「沒有記錄」，不是「真的做過 0 次」。
 * @param {*} count Eligibility.HistoricalCount
 * @returns {boolean}
 */
function isHistoricalCountRecorded_(count) {
  return Number(count) > 0;
}

/**
 * 一組數字的中位數；空陣列回傳 0。
 * @param {number[]} values 數字
 * @returns {number}
 */
function medianOf_(values) {
  if (!values || values.length === 0) return 0;
  const sorted = values.slice().sort(function (a, b) { return a - b; });
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * 第一百一十八輪批次 ZF 組：沒有記錄的人用其他人（有記錄）的中位數代替。**純函式**，不改傳入的資料。
 * 只用於計分，不寫回工作表，亦不用於畫面顯示。全部人都沒有記錄 ⇒ 全部是 0（大家相同）。
 * 選人計分（pickPerson_）和配額（computePersonQuotas_）共用這一支，不可以各寫一次。
 * @param {string[]} personIds 要計分的人
 * @param {Object.<string, number>} countByPerson {PersonID: 有記錄的數字}
 * @returns {Object.<string, number>} {PersonID: 計分用的數字}
 */
function fillMissingHistoricalCounts_(personIds, countByPerson) {
  const source = countByPerson || {};
  const median = medianOf_(personIds
    .filter(function (id) { return isHistoricalCountRecorded_(source[id]); })
    .map(function (id) { return Number(source[id]); }));
  const out = {};
  personIds.forEach(function (id) {
    out[id] = isHistoricalCountRecorded_(source[id]) ? Number(source[id]) : median;
  });
  return out;
}

/**
 * 計算每位候選人的選人分數，分數越高越優先。
 * 由兩個正規化為 0–1 的分項按 Config 的 SELECTION_WEIGHT_HISTORICAL 加權合併：
 * 歷史服侍次數（Eligibility.HistoricalCount）與距上次服侍的天數。
 * 權重 0 等同純粹「最久沒服侍者優先」，權重 1 則強烈偏好歷史次數高的核心事奉人員。
 * @param {Object[]} scored 候選人評分結果陣列，會就地補上 selectionScore
 * @param {number} historicalWeight 歷史次數的加權比重（0 至 1）
 * @returns {void}
 */
function applySelectionScores_(scored, historicalWeight) {
  if (scored.length === 0) return;

  // 從未服侍者視為比所有已服侍者再久一週，確保排在最前
  let maxStaleness = 0;
  scored.forEach(function (c) {
    if (c.staleness !== null && c.staleness > maxStaleness) maxStaleness = c.staleness;
  });
  const stalenessValues = scored.map(function (c) {
    return c.staleness === null ? maxStaleness + 7 : c.staleness;
  });

  const recencyNorm = normalizeValues_(stalenessValues);
  const historicalNorm = normalizeValues_(scored.map(function (c) {
    return c.historicalForScore === undefined ? c.historicalCount : c.historicalForScore;
  }));

  scored.forEach(function (c, i) {
    c.selectionScore = historicalWeight * historicalNorm[i] + (1 - historicalWeight) * recencyNorm[i];
  });
}

/**
 * 把一組數值線性正規化到 0 至 1 之間。所有數值相同時一律回傳 0（由後續條件決勝）。
 * @param {number[]} values 原始數值陣列
 * @returns {number[]} 正規化後的陣列，長度與輸入相同
 */
function normalizeValues_(values) {
  let min = Infinity;
  let max = -Infinity;
  values.forEach(function (v) {
    if (v < min) min = v;
    if (v > max) max = v;
  });
  const span = max - min;
  return values.map(function (v) { return span === 0 ? 0 : (v - min) / span; });
}

/**
 * 計算候選人的偏好獎勵分：目前只有 SOFT_CHAIR_EQ_ANNOUNCE 會給獎勵。
 * 當「主席兼報告」的比例仍低於 RuleSettings 的 TargetValue 時，
 * 本週主席在派報告時會取得獎勵分，使其優先於一般候選人。
 * @param {string} personId 候選人的 PersonID
 * @param {Object} state 目前的排表狀態
 * @returns {number} 獎勵分（正數，計分時會被扣除）；不適用時回傳 0
 */
function computeBonus_(personId, state) {
  return computeChairEqAnnounceBonus_(personId, state)
    + computeAnnounceReliefBonus_(personId, state)
    + computeChairPreferDualBonus_(personId, state)
    // 第一百一十八輪批次 ZA 組：選了這位主席，當日報告會排不到人 ⇒ 先考慮其他人
    // 第一百二十二輪批次 DA 組：合堂主日，選了這位主席而他當日不能讀經，一樣先考慮其他人（兩項只扣一次，仍然小於準硬規則）
    + Math.min(computeChairAnnounceGapBonus_(personId, state), computeChairFollowGapBonus_(personId, state))
    // 第一百一十八輪批次 ZE 組：組合週當日先留成員做組合崗位
    + computeTeamWeekReserveBonus_(personId, state)
    // 第二十六輪批次階段 C：排表偏好。
    // ⚠️ 冇對應偏好行 ⇒ 回 0 ⇒ 加落去係恆等元 ⇒ 分數逐個位元不變。
    // 而且**結構上唔可能壓過硬規則**：pickPerson_() 係先隔走
    // hasHard 嘅候選人，之後先比分數（見 PersonPostWeight.gs 檔頭）。
    + computePersonPostWeightBonus_(personId, state);
}

/**
 * SOFT_CHAIR_PREFER_DUAL 的獎勵分：派主崗位時，偏好同時具備配對崗位資格的候選人。
 *
 * 背景：若主崗位平均分給全部合資格者，其中不少人並無配對崗位的資格，
 * 兼任比例的理論上限就會被壓低，令 SOFT_CHAIR_EQ_ANNOUNCE 的目標無法達成。
 * 累計比例達標後即停止加分，讓只具單一資格的人仍有出場機會。
 *
 * 崗位完全由 RuleSettings 決定：主崗位取自本規則的 ScopePostIDs，
 * 配對崗位取自 SOFT_CHAIR_EQ_ANNOUNCE 的 ScopePostIDs 中的另一個崗位。
 * RuleSettings 沒有這條規則時一律回傳 0，行為與未加入此規則時相同。
 *
 * @param {string} personId 候選人的 PersonID
 * @param {Object} state 目前的排表狀態
 * @returns {number} 獎勵分；不適用時回傳 0
 */
function computeChairPreferDualBonus_(personId, state) {
  const rules = state.context.rules;
  if (!isRuleEnabled_(rules, RULE_IDS.CHAIR_PREFER_DUAL)) return 0;
  if (announceChairPairOn_(state.context, state.serviceDate.serviceDate)) return 0;

  const rule = rules[RULE_IDS.CHAIR_PREFER_DUAL];
  const scope = splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (scope.indexOf(state.post.postId) === -1) return 0;

  const partnerPostId = findPartnerPostId_(rules, state.post.postId);
  if (!partnerPostId) return 0;

  const partnerPool = state.context.eligibility.byPost[partnerPostId] || [];
  if (partnerPool.indexOf(personId) === -1) return 0;

  const target = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
  if (isNaN(target)) return 0;

  // 分母包含正在決定的這一週
  const denominator = state.ratioState.dualAssigned + 1;
  return isBehindTargetPace_(state.ratioState.dualQualified, denominator, target)
    ? state.context.scoreWeights.chairDualBonus : 0;
}

/**
 * 在 SOFT_CHAIR_EQ_ANNOUNCE 的 ScopePostIDs 中，找出與指定崗位配對的另一個崗位。
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @param {string} postId 目前的崗位 ID
 * @returns {string} 配對崗位 ID；找不到時回傳空字串
 */
function findPartnerPostId_(rules, postId) {
  const pairRule = rules[RULE_IDS.CHAIR_EQ_ANNOUNCE];
  if (!pairRule) return '';
  const pair = splitList_(pairRule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (pair.indexOf(postId) === -1) return '';
  const partner = pair.filter(function (id) { return id !== postId; });
  return partner.length > 0 ? partner[0] : '';
}

/**
 * SOFT_CHAIR_EQ_ANNOUNCE 的獎勵分：累計比例落後於目標進度時，
 * 本週主席在派報告時取得獎勵，使其優先於一般候選人。
 * @param {string} personId 候選人的 PersonID
 * @param {Object} state 目前的排表狀態
 * @returns {number} 獎勵分；不適用時回傳 0
 */
function computeChairEqAnnounceBonus_(personId, state) {
  const rules = state.context.rules;
  if (!isRuleEnabled_(rules, RULE_IDS.CHAIR_EQ_ANNOUNCE)) return 0;
  // 第一百一十八輪批次 ZA 組：「報告跟主席」生效的主日，舊的比例規則不再加分或扣分（以下幾支同樣處理）
  if (announceChairPairOn_(state.context, state.serviceDate.serviceDate)) return 0;

  const rule = rules[RULE_IDS.CHAIR_EQ_ANNOUNCE];
  const scope = splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (scope.length < 2 || state.post.postId !== scope[1]) return 0;

  const chairThisWeek = state.weekByPost[scope[0]] || [];
  if (chairThisWeek.indexOf(personId) === -1) return 0;

  const target = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
  if (isNaN(target)) return 0;

  return isBehindTargetPace_(state.ratioState.chairEqAnnounce, state.ratioState.weeksCounted, target)
    ? state.context.scoreWeights.preferenceBonus : 0;
}

/**
 * SOFT_ANNOUNCE_RELIEF 的獎勵分：報告連續兩週同一人的比例落後於目標進度時，
 * 上週的報告人在本週取得獎勵。
 *
 * 沒有這個獎勵的話，LONGEST_UNSERVED 會一直把「最久沒服侍的人」推上來，
 * 上週剛服侍過的人永遠排最後，令連續比例固定停在 0%。
 *
 * @param {string} personId 候選人的 PersonID
 * @param {Object} state 目前的排表狀態
 * @returns {number} 獎勵分；不適用時回傳 0
 */
function computeAnnounceReliefBonus_(personId, state) {
  const rules = state.context.rules;
  if (!isRuleEnabled_(rules, RULE_IDS.ANNOUNCE_RELIEF)) return 0;
  if (announceChairPairOn_(state.context, state.serviceDate.serviceDate)) return 0;

  const rule = rules[RULE_IDS.ANNOUNCE_RELIEF];
  const scope = splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (scope.indexOf(state.post.postId) === -1) return 0;

  const lastWeek = state.previousWeek[state.post.postId] || [];
  if (lastWeek.indexOf(personId) === -1) return 0;

  const target = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
  if (isNaN(target)) return 0;

  return isBehindTargetPace_(state.ratioState.announceConsecutive, state.ratioState.weeksCounted, target)
    ? state.context.scoreWeights.preferenceBonus : 0;
}

/**
 * 判斷某個累計數量是否落後於目標比例的進度。
 *
 * 用「累計數 < 目標比例 × 已處理週數」而不是「加一格後的比例 <= 目標」，
 * 後者在第一週必定成立不了（1/1 永遠大於任何小於 1 的目標），會白白浪費一週，
 * 而且會令整季的達成率長期低於目標。
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️⚠️ 第三十二輪批次階段 C′：`weeksCounted` 同量度介面刻意唔一致
 * ─────────────────────────────────────────────────────────────────────
 *
 * **這個函式是 greedy pass 內部的「節流參數」，不是量度。**
 *
 * 量度介面（`Verify.gs` 品質統計、`RuleReview.gs` 規則審閱表）一律用
 * 相鄰對數 `週數 − 1`（＝ `adjacentPairCount_()`）——兩者必須一致，
 * 而且已經一致。
 *
 * 引擎這裡繼續用 `weeksCounted`（＝ 13 而不是 12）是**刻意保留**的：
 *
 *   ・第三十二輪實測 15 個 seed，改成 `weeksCounted − 1` 會令
 *     **15 張職事表全部改變**，並且連鎖影響主席／報告是否同一人
 *     （seed 1：30.8% → 38.5%）——而目標指標**零改善**
 *     （新舊都是 4 對／33.3%）。
 *   ・現場實測：所有已生成版本之中，報告連續 **25.0% 出現 20 次、
 *     33.3% 出現 3 次**，平均 3.13 對。目標 `0.27 × 12 = 3.24` 對。
 *     **引擎現場已經命中目標。**
 *   ・12 對之下，3.24 對只能實現為 3 對或 4 對。25% 與 33% 的分別
 *     就是一對——那是量化雜訊，任何分母微調都不可能排出 27%。
 *
 * 換言之：改它要付「每一季排表結果全部改變」的代價，換回來的只是
 * 一個寫法一致，而它想改善的東西本來就沒有壞。
 *
 * ⚠️ **不要「順手」把這裡改成 `adjacentPairCount_()`。**
 * `tests/announce_pair_denominator_impact.test.js` 會擋住，
 * 而那條測試的檔頭寫住完整的實測數字。
 *
 * @param {number} count 目前累計數量
 * @param {number} weeksCounted 已處理的週數
 * @param {number} target 目標比例（0 至 1）
 * @returns {boolean} 是否落後於進度（落後就應該給獎勵）
 */
function isBehindTargetPace_(count, weeksCounted, target) {
  return count < target * weeksCounted;
}

/**
 * 檢查某位候選人違反了哪些規則。每條規則的 Level / OnViolation / Priority / 參數
 * 一律從 RuleSettings 讀取；規則 Enabled=FALSE 時完全跳過。
 * @param {string} personId 候選人的 PersonID
 * @param {Object} state 目前的排表狀態
 * @returns {Object[]} 違規清單，每項為 {ruleId, level, priority, onViolation, reason}
 */
function evaluateViolations_(personId, state) {
  const rules = state.context.rules;
  const post = state.post;
  const violations = [];
  // 第一百二十二輪批次 DA 組：合堂主日由當日主席做的這一格，不用在名單上，亦不檢查連續兩週、堂委集中崗位
  const follow = followCellOfState_(state);
  const byChair = isFollowChairPerson_(follow, personId);

  if (isRuleEnabled_(rules, RULE_IDS.UNAVAILABLE)
      && isPersonUnavailable_(personId, state.serviceDate.serviceDate, post.postId, state.context.unavailable)) {
    violations.push(makeViolation_(rules, RULE_IDS.UNAVAILABLE, '當事人已表明該日不能服侍'));
  }

  // 第八十五輪批次 LC 組：只經「堂委」「執事」取得資格的人，要那一日仍然是那個身分
  if (!byChair && isRuleEnabled_(rules, RULE_IDS.ELIGIBILITY) && isEligibilityCheckedPost_(post)) {
    const roleFailure = eligibilityRoleTokenFailure_(state.context, post.postId, personId, state.serviceDate.serviceDate);
    if (roleFailure) violations.push(makeViolation_(rules, RULE_IDS.ELIGIBILITY, roleFailure));
  }

  if (isRuleEnabled_(rules, RULE_IDS.DISTINCT_SLOT) && post.distinctWithinPost) {
    const already = state.weekByPost[post.postId] || [];
    if (already.indexOf(personId) !== -1) {
      violations.push(makeViolation_(rules, RULE_IDS.DISTINCT_SLOT, '同週同崗位的其他位已派此人'));
    }
  }

  // ---- 第十六輪批次階段 B：教會新規則 1／2（身分限制）----
  // 判斷一律以**該主日當日**為準（唔係今日），所以換屆之後重新核對舊季度
  // 唔會將當時合法嘅安排追溯判定為違規。見 Roles.gs 檔頭嘅 A3 說明。
  if (isRuleEnabledAllowingDefault_(rules, RULE_IDS.ROLE_REQUIRED)) {
    const required = requiredRolesOfPost_(post);
    // 第十八輪批次階段 A2：`undefined` 一律拋錯，唔可以當成空陣列
    if (required.length > 0
        && !personHasAnyRoleOn_(
          requireRoleContextField_(state.context, 'roles', 'evaluateViolations_'),
          personId, required, state.serviceDate.serviceDate)) {
      violations.push(makeViolation_(rules, RULE_IDS.ROLE_REQUIRED,
        buildRoleRequiredReason_(post, required, state.serviceDate.serviceDate)));
    }
  }

  // ---- 第十六輪批次階段 B：教會新規則 3（個別人士的崗位限制）----
  if (isRuleEnabledAllowingDefault_(rules, RULE_IDS.PERSON_POST_EXCLUDED)) {
    const exclusion = findActivePersonPostExclusion_(
      requireRoleContextField_(state.context, 'personPostExclusions', 'evaluateViolations_'),
      personId, post.postId, state.serviceDate.serviceDate);
    if (exclusion) {
      violations.push(makeViolation_(rules, RULE_IDS.PERSON_POST_EXCLUDED,
        buildPersonPostExcludedReason_(post, exclusion)));
    }
  }

  // 第九十輪批次 QB 組：詩班獻詩的主日，詩班名單上的人盡量不排（準硬規則：扣分，找不到其他人才排並提醒）
  if (isChoirSundayConflict_(state.context, personId, !!state.serviceDate.choirSinging, state.serviceDate.serviceDate,
    choirCheckPostId_(follow, personId, post.postId))) {
    const choirPerson = state.context.peopleById[personId];
    violations.push(makeViolation_(rules, RULE_IDS.CHOIR_SUNDAY,
      buildChoirSundayReason_(choirPerson ? choirPerson.nameTC : personId, state.serviceDate.serviceDate)));
  }

  // 第九十輪批次 QA 組：同日不兼任（領詩、司琴）
  const sameDayIds = state.context.sameDayExclusivePostIds;
  if (isSameDayExclusiveActive_(rules, sameDayIds)) {
    const anchorPostId = sameDayExclusiveAnchorForCandidate_(post.postId, state.weekByPerson[personId] || [],
      (state.sameDayReserved || {})[personId] || null, sameDayIds);
    if (anchorPostId) {
      const person = state.context.peopleById[personId];
      const anchorPost = findPost_(state.context.posts, anchorPostId);
      // 正在排的就是同日不兼任崗位 ⇒「已經是<今日其他崗位>，同日不可以再做<這個崗位>」
      const already = anchorPostId === post.postId
        ? describeSameDayOtherPosts_(state, personId, post.postId)
        : (anchorPost ? anchorPost.postNameTC : anchorPostId);
      violations.push(makeViolation_(rules, RULE_IDS.SAME_DAY_EXCLUSIVE, buildSameDayExclusiveReason_(
        person ? person.nameTC : personId, state.serviceDate.serviceDate, already, post.postNameTC)));
    }
  }

  // 第一百零五輪批次 RD 組：影音組合、協唱（PostTeams.gs）
  evaluateTeamAndSingerViolations_(personId, state).forEach(function (v) { violations.push(v); });

  // 第一百一十八輪批次 ZA 組：報告跟主席（AnnounceChair.gs）
  evaluateAnnounceChairRules_(personId, state).forEach(function (v) { violations.push(v); });

  // 第一百二十二輪批次 DA 組：合堂主日跟主席（CombinedFollowChair.gs）
  evaluateCombinedFollowRules_(personId, state).forEach(function (v) { violations.push(v); });

  if (isRuleEnabled_(rules, RULE_IDS.MUTEX_GROUP) && post.mutexGroup) {
    const postsThisWeek = state.weekByPerson[personId] || [];
    const clash = postsThisWeek.filter(function (otherPostId) {
      const other = findPost_(state.context.posts, otherPostId);
      return other && other.mutexGroup === post.mutexGroup;
    });
    if (clash.length > 0) {
      violations.push(makeViolation_(rules, RULE_IDS.MUTEX_GROUP,
        '同日已安排' + clash.map(function (id) { return findPost_(state.context.posts, id).postNameTC; }).join('、')
          + '，不可以再做這個崗位'));
    }
  }

  // 第八十五輪批次 LD 組：Posts.MaxPerPersonPerQuarter——這一季這個崗位已達上限 ⇒ 不再排他
  const postLimit = postMaxPerPersonOf_(rules, post);
  if (postLimit !== null) {
    const usedOnPost = ((state.postCount || {})[personId + '|' + post.postId] || 0)
      + (byChair ? 0 : reservedFollowCount_(state, personId));
    if (usedOnPost >= postLimit) {
      violations.push(makeViolation_(rules, RULE_IDS.POST_MAX_PER_PERSON,
        buildPostMaxPerPersonReason_(post, usedOnPost, postLimit)));
    }
  }

  if (isRuleEnabled_(rules, RULE_IDS.MAX_PER_QUARTER)) {
    const person = state.context.peopleById[personId];
    const rule = rules[RULE_IDS.MAX_PER_QUARTER];
    const ruleTarget = rule ? Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]) : NaN;
    const limit = (person && person.maxPerQuarter !== null && !isNaN(person.maxPerQuarter))
      ? person.maxPerQuarter
      : (isNaN(ruleTarget) ? state.context.maxPerQuarterDefault : ruleTarget);
    const used = state.quarterCount[personId] || 0;
    if (used >= limit) {
      violations.push(makeViolation_(rules, RULE_IDS.MAX_PER_QUARTER,
        '本季已排 ' + used + ' 次，已達上限 ' + limit));
    }
  }

  if (!byChair && isRuleEnabled_(rules, RULE_IDS.NO_CONSECUTIVE) && post.allowConsecutive !== ALLOW_CONSECUTIVE.ALLOW) {
    const lastWeekSamePost = state.previousWeek[post.postId] || [];
    if (lastWeekSamePost.indexOf(personId) !== -1) {
      violations.push(makeViolation_(rules, RULE_IDS.NO_CONSECUTIVE,
        '上一週同崗位已是此人'));
    }
  }

  // 啟用 SOFT_PERSONAL_QUOTA 時，改用每人各自的配額；
  // SOFT_QUARTER_DISTRIBUTION 便退為整體參考指標，不再逐人扣分。
  if (isRuleEnabled_(rules, RULE_IDS.PERSONAL_QUOTA)) {
    const quotaViolation = evaluatePersonalQuota_(personId, state);
    if (quotaViolation) violations.push(quotaViolation);
  } else if (isRuleEnabled_(rules, RULE_IDS.QUARTER_DISTRIBUTION)) {
    const rule = rules[RULE_IDS.QUARTER_DISTRIBUTION];
    const target = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
    const tolerance = Number(rule[COLUMNS.RULE_SETTINGS.TOLERANCE]) || 0;
    const used = state.quarterCount[personId] || 0;
    if (!isNaN(target) && used >= target + tolerance) {
      violations.push(makeViolation_(rules, RULE_IDS.QUARTER_DISTRIBUTION,
        '本季已排 ' + used + ' 次，高於歷史平均 ' + target));
    }
  }

  const roleFocus = byChair ? null : evaluateRolePostFocus_(personId, state);
  if (roleFocus) violations.push(roleFocus);

  const chairEq = evaluateChairEqAnnounce_(personId, state);
  if (chairEq) violations.push(chairEq);

  const relief = evaluateAnnounceRelief_(personId, state);
  if (relief) violations.push(relief);

  return violations;
}

/**
 * 評估 SOFT_PERSONAL_QUOTA：以該人自己的配額（按歷史比例分配）判斷是否已排太多。
 *
 * 未達配額時完全不扣分，讓核心事奉人員能自然做到 7–8 次；
 * 超出配額後按超出幅度遞增扣分，避免一個人無限制地被連續選中。
 *
 * @param {string} personId 候選人的 PersonID
 * @param {Object} state 目前的排表狀態
 * @returns {?Object} 違規物件；未超出配額時回傳 null
 */
function evaluatePersonalQuota_(personId, state) {
  const rules = state.context.rules;
  const rule = rules[RULE_IDS.PERSONAL_QUOTA];
  const quota = state.context.quotaByPerson[personId];
  if (!quota) return null;

  const tolerance = Number(rule[COLUMNS.RULE_SETTINGS.TOLERANCE]) || 0;
  const allowed = quota * (1 + tolerance);
  const used = state.quarterCount[personId] || 0;
  if (used < allowed) return null;

  // 超出越多，扣分倍率越高
  const overage = Math.floor(used - allowed) + 1;
  return makeViolation_(rules, RULE_IDS.PERSONAL_QUOTA,
    '本季已排 ' + used + ' 次，超出個人配額 ' + quota + '（容差後 ' + allowed.toFixed(1) + '）',
    overage);
}

/**
 * 第十六輪批次階段 C：評估 `SOFT_ROLE_POST_FOCUS`（教會新規則 4）——
 * 現任堂委盡量集中喺指定嘅幾個崗位（主席、報告、當值堂委、聖餐襄禮），
 * 其餘崗位盡量唔排，避免負擔過重。
 *
 * ## C1：點解係軟規則而唔係硬規則
 *
 * 教會嘅講法係「**盡量**集中」，唔係「不得擔任」。如果做成硬規則，一個
 * 人手緊絀嘅主日（例如當日得三個人有空，其中兩個係堂委）會直接排唔到人，
 * 留低一個 `GENUINE_GAP` 要幹事人手補——結果反而更差，而且違背咗規則本身
 * 「避免負擔過重」嘅原意（排唔到人最後仲係要搵人補）。所以做成扣分：
 * 有其他人選嗰陣自然唔會揀堂委，冇其他人選嗰陣照樣排得出。
 *
 * ## C2：強度可配置
 *
 * 扣分 = `(SOFT 基礎分 10 + max(0, 100 − Priority)) × TargetValue`
 * （見 `sumPenalty_()`）。`TargetValue` 就係強度倍率：
 * - `1`（預設）＝跟一般軟規則同級，只係一個輕微偏好；
 * - `5`～`10`＝明顯偏好，通常足以令有其他人選時一定唔揀堂委；
 * - 調得太大（例如 100）會令堂委喺其餘崗位幾乎等同硬規則，人手緊絀時
 *   仍然排得出，但會壓過其他軟規則（例如次數平衡），要小心。
 * 建議由 `5` 開始試，用「軟規則實測量度」睇實際效果再調。
 *
 * ## 設定放喺邊
 *
 * - `ScopePostIDs`＝**集中嘅四個崗位**（唔係要避開嘅崗位）。用「白名單」
 *   而唔係「黑名單」，因為日後新增崗位時，白名單嘅預設行為係「新崗位
 *   堂委都應該少做」，正正就係規則 4 嘅原意；黑名單就要記得逐個補上去。
 * - `ParamJSON`＝`{"roles":["COMMITTEE"]}`，即係呢條規則針對邊個身分。
 *   留空／解析失敗時預設 `["COMMITTEE"]`（堂委），因為規則 4 講嘅就係堂委。
 *
 * @param {string} personId 候選人的 PersonID
 * @param {Object} state 目前的排表狀態
 * @returns {?Object} 違規物件；不適用或不違規時回傳 null
 */
function evaluateRolePostFocus_(personId, state) {
  const rules = state.context.rules;
  if (!isRuleEnabled_(rules, RULE_IDS.ROLE_POST_FOCUS)) return null;

  const rule = rules[RULE_IDS.ROLE_POST_FOCUS];
  const focusPostIds = splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  // 一個崗位都冇填＝設定未完成。呢種情況下每一格都會扣分（因為「唔喺白名單」
  // 永遠成立），會令排表結果離奇噉偏，所以直接當規則未生效。
  if (focusPostIds.length === 0) return null;

  // 已經喺集中崗位之內＝正正就係我哋想要嘅安排，唔扣分
  if (focusPostIds.indexOf(state.post.postId) !== -1) return null;

  const focusRoles = readRoleFocusRoles_(rule);
  // 第十八輪批次階段 A3：同樣唔可以用 `|| []`——規則 4 係軟規則，漏傳嘅話
  // 唔會爆錯，只會令**每個堂委都被當成「唔係堂委」**，扣分完全唔會觸發，
  // 靜靜噉令規則 4 失效而冇任何跡象。
  if (!personHasAnyRoleOn_(
    requireRoleContextField_(state.context, 'roles', 'evaluateRolePostFocus_'),
    personId, focusRoles, state.serviceDate.serviceDate)) {
    return null; // 唔係目標身分（例如唔係堂委）＝呢條規則同佢無關
  }

  const strength = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
  const multiplier = (isNaN(strength) || strength <= 0) ? 1 : strength;

  return makeViolation_(rules, RULE_IDS.ROLE_POST_FOCUS,
    describeRoleCodes_(focusRoles) + '應盡量集中在指定崗位，'
      + state.post.postNameTC + ' 不在集中範圍內（軟規則，人手不足時仍可排）',
    multiplier);
}

/**
 * 讀取 `SOFT_ROLE_POST_FOCUS` 的 `ParamJSON`，取出這條規則針對哪些身分。
 * 解析失敗一律退回 `[COMMITTEE]`（堂委）而不是拋錯——ParamJSON 打錯一個
 * 逗號就令整個排表流程中斷，代價遠大於用一個合理預設值繼續。
 * @param {Object} rule RuleSettings 中 SOFT_ROLE_POST_FOCUS 那一列
 * @returns {string[]} 身分代號陣列（已大寫）
 */
function readRoleFocusRoles_(rule) {
  const fallback = [ROLE_CODES.COMMITTEE];
  const raw = String(rule[COLUMNS.RULE_SETTINGS.PARAM_JSON] || '').trim();
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.roles) || parsed.roles.length === 0) return fallback;
    return parsed.roles.map(function (r) { return String(r).trim().toUpperCase(); });
  } catch (err) {
    log_('WARN', 'SOFT_ROLE_POST_FOCUS 的 ParamJSON 無法解析（' + err.message
      + '），改用預設值 ' + JSON.stringify(fallback));
    return fallback;
  }
}

/**
 * 評估 SOFT_CHAIR_EQ_ANNOUNCE：主席與報告由同一人擔任的比例要貼近 TargetValue。
 * ScopePostIDs 第一個為主席崗位、第二個為報告崗位，比例與容差皆由 RuleSettings 決定。
 * 比例未達標時，本週主席會被優先選為報告；已達標則反過來扣分。
 * @param {string} personId 候選人的 PersonID
 * @param {Object} state 目前的排表狀態
 * @returns {?Object} 違規物件；不適用或不違規時回傳 null
 */
function evaluateChairEqAnnounce_(personId, state) {
  const rules = state.context.rules;
  if (!isRuleEnabled_(rules, RULE_IDS.CHAIR_EQ_ANNOUNCE)) return null;
  if (announceChairPairOn_(state.context, state.serviceDate.serviceDate)) return null;

  const rule = rules[RULE_IDS.CHAIR_EQ_ANNOUNCE];
  const scope = splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (scope.length < 2) return null;

  const chairPostId = scope[0];
  const announcePostId = scope[1];
  if (state.post.postId !== announcePostId) return null;

  const chairThisWeek = state.weekByPost[chairPostId] || [];
  if (chairThisWeek.indexOf(personId) === -1) return null;

  const target = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
  const tolerance = Number(rule[COLUMNS.RULE_SETTINGS.TOLERANCE]) || 0;
  if (isNaN(target)) return null;

  // 只有「已超前進度且超出容差」才扣分；落後進度時交由 computeChairEqAnnounceBonus_ 給獎勵
  if (isBehindTargetPace_(state.ratioState.chairEqAnnounce, state.ratioState.weeksCounted, target + tolerance)) {
    return null;
  }
  const achieved = state.ratioState.chairEqAnnounce / Math.max(1, state.ratioState.weeksCounted);

  return makeViolation_(rules, RULE_IDS.CHAIR_EQ_ANNOUNCE,
    '主席兼報告的比例已達 ' + achieved.toFixed(2) + '，高於目標 ' + target);
}

/**
 * 評估 SOFT_ANNOUNCE_RELIEF：報告崗位容許連續兩週同一人，但比例不超過 TargetValue。
 * 這是排不出人時的洩壓閥；比例超標後才開始扣分。
 * @param {string} personId 候選人的 PersonID
 * @param {Object} state 目前的排表狀態
 * @returns {?Object} 違規物件；不適用或不違規時回傳 null
 */
function evaluateAnnounceRelief_(personId, state) {
  const rules = state.context.rules;
  if (!isRuleEnabled_(rules, RULE_IDS.ANNOUNCE_RELIEF)) return null;
  if (announceChairPairOn_(state.context, state.serviceDate.serviceDate)) return null;

  const rule = rules[RULE_IDS.ANNOUNCE_RELIEF];
  const scope = splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (scope.indexOf(state.post.postId) === -1) return null;

  const lastWeek = state.previousWeek[state.post.postId] || [];
  if (lastWeek.indexOf(personId) === -1) return null;

  const target = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
  const tolerance = Number(rule[COLUMNS.RULE_SETTINGS.TOLERANCE]) || 0;
  if (isNaN(target)) return null;

  // 同上：落後進度時不扣分，交由 computeAnnounceReliefBonus_ 給獎勵
  if (isBehindTargetPace_(state.ratioState.announceConsecutive, state.ratioState.weeksCounted, target + tolerance)) {
    return null;
  }
  const achieved = state.ratioState.announceConsecutive / Math.max(1, state.ratioState.weeksCounted);

  return makeViolation_(rules, RULE_IDS.ANNOUNCE_RELIEF,
    '報告連續兩週同一人的比例已達 ' + achieved.toFixed(2) + '，高於目標 ' + target);
}

/**
 * 在派人成功後更新各條比例型 SOFT 規則的達成率計數。
 * @param {Object} post 剛派完的崗位
 * @param {string} personId 獲派者的 PersonID
 * @param {Object.<string, string[]>} weekByPost 本週各崗位已派人
 * @param {Object.<string, string[]>} previousWeek 上一週各崗位的派人
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @param {Object} ratioState 比例累計狀態，會就地更新
 * @param {Object} eligibility readEligibility_() 的結果，用於判斷是否具備配對崗位資格
 * @returns {void}
 */
function updateRatioState_(post, personId, weekByPost, previousWeek, rules, ratioState, eligibility) {
  const dualRule = rules[RULE_IDS.CHAIR_PREFER_DUAL];
  if (dualRule) {
    const scope = splitList_(dualRule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
    if (scope.indexOf(post.postId) !== -1) {
      ratioState.dualAssigned++;
      const partnerPostId = findPartnerPostId_(rules, post.postId);
      const partnerPool = partnerPostId ? (eligibility.byPost[partnerPostId] || []) : [];
      if (partnerPool.indexOf(personId) !== -1) ratioState.dualQualified++;
    }
  }

  const chairRule = rules[RULE_IDS.CHAIR_EQ_ANNOUNCE];
  if (chairRule) {
    const scope = splitList_(chairRule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
    if (scope.length >= 2 && post.postId === scope[1]) {
      const chairThisWeek = weekByPost[scope[0]] || [];
      if (chairThisWeek.indexOf(personId) !== -1) ratioState.chairEqAnnounce++;
    }
  }

  const reliefRule = rules[RULE_IDS.ANNOUNCE_RELIEF];
  if (reliefRule) {
    const scope = splitList_(reliefRule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
    if (scope.indexOf(post.postId) !== -1) {
      const lastWeek = previousWeek[post.postId] || [];
      if (lastWeek.indexOf(personId) !== -1) ratioState.announceConsecutive++;
    }
  }
}

/**
 * 把一次成功派工登記到本週與全季的各項累計資料中。
 * @param {string} personId 獲派者的 PersonID
 * @param {Object} post 崗位資料
 * @param {Object} serviceDate 主日資料
 * @param {Object.<string, string[]>} weekByPost 本週各崗位已派人，會就地更新
 * @param {Object.<string, string[]>} weekByPerson 本週各人已派崗位，會就地更新
 * @param {Object.<string, number>} quarterCount 每人本季次數，會就地更新
 * @param {Object.<string, string>} lastServed 每人最後服侍日期，會就地更新
 * @returns {void}
 */
function registerAssigned_(personId, post, serviceDate, weekByPost, weekByPerson, quarterCount, lastServed, postCount) {
  if (!weekByPost[post.postId]) weekByPost[post.postId] = [];
  weekByPost[post.postId].push(personId);
  if (!weekByPerson[personId]) weekByPerson[personId] = [];
  weekByPerson[personId].push(post.postId);
  quarterCount[personId] = (quarterCount[personId] || 0) + 1;
  lastServed[personId] = serviceDate.serviceDate;
  // 第二十六輪批次階段 C：postCount 係選填參數——舊呼叫端唔傳都唔會爆。
  if (postCount) {
    const key = personId + '|' + post.postId;
    postCount[key] = (postCount[key] || 0) + 1;
  }
}

/**
 * 判斷某人在指定日期、指定崗位是否處於不可服侍狀態。
 * AppliesTo=ALL 代表所有崗位；否則只涵蓋 PostIDs 欄列出的崗位。
 * @param {string} personId 要檢查的 PersonID
 * @param {string} dateStr 主日日期，格式 yyyy-MM-dd
 * @param {string} postId 崗位 ID
 * @param {Object[]} unavailableRows 已正規化的 Unavailable 資料
 * @returns {boolean} 是否不可服侍
 */
function isPersonUnavailable_(personId, dateStr, postId, unavailableRows) {
  for (let i = 0; i < unavailableRows.length; i++) {
    const row = unavailableRows[i];
    if (row.personId !== personId) continue;
    if (row.dateFrom && dateStr < row.dateFrom) continue;
    if (row.dateTo && dateStr > row.dateTo) continue;
    if (row.appliesTo === UNAVAILABLE_VALUES.APPLIES_TO_ALL || row.postIds.length === 0) return true;
    if (row.postIds.indexOf(postId) !== -1) return true;
  }
  return false;
}

/**
 * 依 RuleSettings 的 Level 與 Priority 計算違規總扣分。
 * Level 決定量級（HARD 遠大於 SEMI_HARD 遠大於 SOFT），Priority 數字越小加權越重。
 * @param {Object[]} violations 違規清單
 * @returns {number} 扣分總和
 */
function sumPenalty_(violations) {
  let total = 0;
  for (let i = 0; i < violations.length; i++) {
    const base = RULE_LEVEL_PENALTY[violations[i].level] || RULE_LEVEL_PENALTY.SOFT;
    const priority = Number(violations[i].priority);
    const weight = isNaN(priority) ? 0 : Math.max(0, 100 - priority);
    const multiplier = violations[i].multiplier || 1;
    total += (base + weight) * multiplier;
  }
  return total;
}

/**
 * 依 RuleSettings 的內容組出一個違規物件。
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @param {string} ruleId 規則 ID
 * @param {string} reason 違規原因描述
 * @param {number=} multiplier 扣分倍率，用於「超出越多扣越重」的遞增扣分；預設 1
 * @returns {{ruleId: string, level: string, priority: number, onViolation: string,
 *   reason: string, multiplier: number}} 違規物件
 */
function makeViolation_(rules, ruleId, reason, multiplier) {
  const rule = rules[ruleId] || {};
  return {
    ruleId: ruleId,
    // 第十六輪批次階段 B：RuleSettings 冇對應一列時嘅級別改為查
    // `RULE_DEFAULT_LEVELS`（冇登記嘅規則仍然 fallback 做 SOFT，行為不變）。
    // 點解一定要噉做，見 Constants.gs 嗰個 map 上面嘅說明——兩條新硬規則
    // 如果跌返做 SOFT，生成器就唔會將違規者排除，一個唔係堂委嘅人照樣
    // 排得到做報告，而畫面上完全睇唔出。
    level: String(rule[COLUMNS.RULE_SETTINGS.LEVEL]
      || RULE_DEFAULT_LEVELS[ruleId] || RULE_LEVELS.SOFT).toUpperCase(),
    priority: Number(rule[COLUMNS.RULE_SETTINGS.PRIORITY]),
    onViolation: String(rule[COLUMNS.RULE_SETTINGS.ON_VIOLATION] || ON_VIOLATION.WARN).toUpperCase(),
    reason: reason,
    multiplier: (multiplier === undefined || isNaN(multiplier)) ? 1 : Math.max(1, multiplier)
  };
}

/**
 * 判斷某條規則在 RuleSettings 中是否存在且 Enabled=TRUE。
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @param {string} ruleId 規則 ID
 * @returns {boolean} 是否啟用
 */
function isRuleEnabled_(rules, ruleId) {
  const rule = rules[ruleId];
  if (!rule) return false;
  return isTrueValue_(rule[COLUMNS.RULE_SETTINGS.ENABLED]);
}

/**
 * 同 `isRuleEnabled_()` 一樣，但**規則喺 RuleSettings 完全冇一列時，
 * 查 `RULE_DEFAULT_ENABLED` 決定預設值**（目前只有第十六輪批次新增嘅兩條
 * 身分硬規則預設啟用）。有列嗰陣一律以 `Enabled` 欄為準，幹事仍然可以
 * 明確停用。
 *
 * 點解只有呢兩條規則需要噉樣：佢哋真正嘅開關喺資料本身（`Posts.RequiredRoles`
 * 有冇填、`PersonPostExclusions` 有冇列），冇資料就完全冇影響。反過來如果
 * 沿用「冇列＝停用」，幹事補建咗工作表、填好名單、填好 RequiredRoles 之後
 * 規則仍然唔生效，而且冇任何地方會提示佢仲差一步去 RuleSettings 加一列——
 * 呢種「睇落做齊咗但其實冇生效」正正係最危險嘅失敗方式。
 *
 * @param {Object.<string, Object>} rules RuleSettings 對照表
 * @param {string} ruleId 規則 ID
 * @returns {boolean} 是否啟用
 */
function isRuleEnabledAllowingDefault_(rules, ruleId) {
  const rule = rules[ruleId];
  if (!rule) return RULE_DEFAULT_ENABLED[ruleId] === true;
  return isTrueValue_(rule[COLUMNS.RULE_SETTINGS.ENABLED]);
}

/**
 * 依 PostID 在崗位清單中尋找崗位。
 * @param {Object[]} posts 崗位清單
 * @param {string} postId 崗位 ID
 * @returns {?Object} 崗位資料；找不到時回傳 null
 */
function findPost_(posts, postId) {
  for (let i = 0; i < posts.length; i++) {
    if (posts[i].postId === postId) return posts[i];
  }
  return null;
}

/**
 * 組出一筆派工結果。
 * @param {Object} baseRow 含 serviceDateId / serviceDate / postId / slotIndex 的基本資料
 * @param {string} personId 獲派者的 PersonID，留空表示未派人
 * @param {string} personName 獲派者姓名快照
 * @param {string} assignSource 派工來源，見 ASSIGN_SOURCE
 * @param {string[]} ruleFlags 相關的規則 ID 清單
 * @returns {Object} 派工結果物件
 */
function makeAssignment_(baseRow, personId, personName, assignSource, ruleFlags) {
  return {
    serviceDateId: baseRow.serviceDateId,
    serviceDate: baseRow.serviceDate,
    postId: baseRow.postId,
    slotIndex: baseRow.slotIndex,
    personId: personId,
    personName: personName,
    assignSource: assignSource,
    ruleFlags: ruleFlags
  };
}

/**
 * 組出一筆警告紀錄。
 * @param {Object} baseRow 含 serviceDate / postId / slotIndex 的基本資料
 * @param {string} ruleId 相關規則 ID
 * @param {string} reason 警告原因描述
 * @returns {{serviceDate: string, postId: string, slotIndex: number, ruleId: string, reason: string}} 警告物件
 */
function makeWarning_(baseRow, ruleId, reason) {
  return {
    serviceDate: baseRow.serviceDate,
    postId: baseRow.postId,
    slotIndex: baseRow.slotIndex,
    ruleId: ruleId,
    reason: reason
  };
}

/**
 * 階段 C 新增：把生成結果的「留空格子」拆成四種語意完全不同的類別，取代原本
 * 一律含糊算進同一個「blank」數字的做法（`MultiRun.gs` 的
 * `genResult.assignments.length - assigned`）。
 *
 * - **structuralNa**（結構性不適用，不需要任何人處理）：崗位在這一週根本不存在
 *   （目前只有非首主日的聖餐襄禮，見 STRUCTURAL_NA_RULE_IDS）。
 * - **specialSkip**（因特別主日而跳過，通常不需要人處理，但幹事應該知道）：
 *   崗位平常會自動生成，只是這一週被 SpecialSundays.SkipPostIDs 標記跳過
 *   （見 SPECIAL_SKIP_RULE_IDS）。
 * - **manualPending**（待人手填寫，系統設計上本來就不自動生成）：
 *   講員／翻譯／獻花這類 Posts.AutoGenerate=FALSE 或 Frequency=AS_NEEDED 的崗位，
 *   或整個主日 ServiceDates.AutoGenerate=FALSE。這是幹事**預期中**要做的事，
 *   不是系統出錯。
 * - **genuineGap**（系統應該排但排不出，真正的問題）：完全找不到合資格人選
 *   （RULE_IDS.ELIGIBILITY）或 LockPostIDs 鎖定的崗位沒有現有人選可保留——
 *   這是唯一真正代表「系統有問題、幹事要優先處理」的類別。
 *
 * @param {Object[]} assignments performRosterGeneration_() 的派工結果（in-memory，
 *   含 ruleFlags；已寫入 RosterAssignments 之後這個欄位不一定完整保留，
 *   這個函式只適合在生成當下的 in-memory 結果上呼叫）
 * @returns {{structuralNaCount: number, specialSkipCount: number,
 *   manualPendingCount: number, genuineGapCount: number,
 *   genuineGapCells: Object[], totalBlank: number}}
 */
function summariseBlankAssignments_(assignments) {
  let structuralNaCount = 0;
  let specialSkipCount = 0;
  let manualPendingCount = 0;
  // 第一百一十八輪批次 ZB 組：其中合堂主日留待執事會通知的格（已計入 manualPendingCount）
  let combinedWaitCount = 0;
  // 第一百二十二輪批次 DA 組：其中「由主席讀經」而等候主席的格（已計入 combinedWaitCount）
  let combinedFollowCount = 0;
  let genuineGapCount = 0;
  const genuineGapCells = [];

  assignments.forEach(function (a) {
    // 第十輪批次階段 A：分類判斷抽成 classifyGridCell_()，本函式與 grid 顯示層
    // （RosterWriter.gs 的文字與底色）共用同一個判斷，不會出現「統計說是待人手
    // 填、但表上畫成排不出」這種兩邊各自判斷而漂移的情況。
    const cellClass = classifyGridCell_(a);

    // ⚠️ 第四十輪批次 F4：這一行本來寫 `if (a.personId) return;`。
    //
    // `ASSIGNED` 有**兩種**：有 PersonID、或者有自由文字
    //（第三十七輪批次 A 組加的——外請講員不在 NameMapping，只有名字）。
    // 只認第一種的話，一格填好的講員會跌落最後那個 else，
    // 被當成「系統應該排但排不出」——而 grid 那邊同一格顯示他的名字。
    //
    // 兩邊講不同的話，幹事會見到「未能安排 N 格」但表上明明有人，
    // 然後去追一個不存在的問題。這正是第三十八輪 E 組同一類的東西。
    //
    // 改成問分類器：它是全系統唯一的分類來源，兩種 ASSIGNED 它都認得。
    if (cellClass === GRID_CELL_CLASS.ASSIGNED) return;

    if (cellClass === GRID_CELL_CLASS.STRUCTURAL_NA) {
      structuralNaCount++;
    } else if (cellClass === GRID_CELL_CLASS.SPECIAL_SKIP) {
      specialSkipCount++;
    } else if (cellClass === GRID_CELL_CLASS.MANUAL_PENDING) {
      manualPendingCount++;
      if (isCombinedWaitFlags_(a.ruleFlags)) combinedWaitCount++;
      if (isCombinedFollowFlags_(a.ruleFlags)) combinedFollowCount++;
    } else {
      // 涵蓋 RULE_IDS.ELIGIBILITY（完全找不到合資格人選）與 LockPostIDs
      // 鎖定但沒有現有人選可保留（assignSource=LOCKED，ruleFlags 為空陣列）
      // 兩種情況——都是「系統應該排但排不出」的真正問題。
      genuineGapCount++;
      genuineGapCells.push({
        serviceDate: a.serviceDate, postId: a.postId, slotIndex: a.slotIndex,
        reason: a.assignSource === ASSIGN_SOURCE.LOCKED
          ? 'LockPostIDs 鎖定但沒有現有人選可保留'
          : '找不到合資格人選'
      });
    }
  });

  return {
    structuralNaCount: structuralNaCount,
    specialSkipCount: specialSkipCount,
    manualPendingCount: manualPendingCount,
    combinedWaitCount: combinedWaitCount,
    combinedFollowCount: combinedFollowCount,
    genuineGapCount: genuineGapCount,
    genuineGapCells: genuineGapCells,
    totalBlank: structuralNaCount + specialSkipCount + manualPendingCount + genuineGapCount
  };
}

/**
 * 第十輪批次階段 A 新增：把一格職事表分類成五種語意之一。**全系統唯一的分類
 * 判斷來源**——grid 的顯示文字、grid 的底色、圖例的計數、生成完成畫面的
 * 「留空格子分類」統計，全部走這一個函式。
 *
 * 存在的理由（2026T4 草稿要印俾堂委睇，這是本輪最重要的一件事）：
 * 修正前，「講員／翻譯／獻花」（本來就不由系統排）與「系統應該排但排不出」
 * 兩類在 grid 同 PDF 上**完全一模一樣**——同樣顯示 `GRID_PENDING_LABEL`
 * 的文字、同樣是 `GRID_COLORS.SKIPPED` 灰底。唯一分別是後者有一個儲存格
 * 批註，而批註喺 PDF 只會變成頁尾註腳，一格格對唔返上去。
 * 結果就是堂委睇住一份表，分唔出邊啲空格「本來就要人手填」、邊啲係
 * 「系統排唔到」——第一反應好可能係「呢個系統排唔出嘢」。
 *
 * 分類次序與 `summariseBlankAssignments_()` 完全一致（那個函式現在直接呼叫
 * 本函式），確保「統計講幾多格」與「表上畫成點」永遠對得上。
 *
 * @param {?Object} assignment 派工結果（含 personId／assignSource／ruleFlags）；
 *   傳 null／undefined 代表該格根本沒有紀錄，視為待人手填寫
 * @returns {string} GRID_CELL_CLASS 五個值之一
 */
function classifyGridCell_(assignment) {
  if (!assignment) return GRID_CELL_CLASS.MANUAL_PENDING;
  // ─────────────────────────────────────────────────────────────────────
  // ⚠️ 第三十七輪批次 A 組：**「解析唔到人」唔等於「呢一格冇嘢」。**
  // ─────────────────────────────────────────────────────────────────────
  //
  // 原本只睇 `personId`。但「填講員／翻譯／獻花」寫入嘅外請講員
  // **根本冇 `PersonID`**（佢唔喺 `NameMapping`，亦都唔應該喺）——
  // 佢只有 `PersonNameSnapshot` 一個自由文字。
  //
  // 於是嗰一格：`personId=''`、`personName='（某位客席講員）'`、
  // `assignSource=MANUAL`（`apiSavePreacherTranslationEntry()` 咁寫）、
  // `ruleFlags='HARD_NO_AUTO_PREACHER'`。
  //
  // 落到下面：唔係 STRUCTURAL_NA、唔係 SPECIAL_SKIP，
  // 而 MANUAL_PENDING 嗰條要求 `assignSource === SKIPPED`（而家係 MANUAL）
  // ⇒ **跌落 GENUINE_GAP**：一格幹事親手填咗人名嘅格，
  // 被系統報成「搵唔到合資格而當日又有空嘅人」。
  //
  // 現場（2027T3）：填一個講員之後，同一版嘅圖例即刻由
  // `待確認 39／未能安排 0` 變成 `待確認 38／未能安排 1`
  // ——**一格都未複製過**，corruption 就喺填嗰一刻發生。
  //
  // ⚠️ 而且只有 `ASSIGNED` 會渲染人名（見 `resolveGridCellText_()`），
  // 其餘四類一律出固定標籤。所以判錯類 ＝ 個名喺 grid 同 PDF 上消失。
  //
  // 呢個係本專案 bug class 第 2 條最直接嗰個形態：
  // **把「我解析唔到佢係邊個」當成「呢度冇人」。**
  //
  // 判斷改成：有 `personId` **或者**有非空嘅 `personName` ⇒ 呢一格有人。
  const freeText = String(assignment.personName || '').trim();
  if (assignment.personId || freeText) return GRID_CELL_CLASS.ASSIGNED;

  const flags = assignment.ruleFlags || [];
  if (flags.some(function (id) { return STRUCTURAL_NA_RULE_IDS.indexOf(id) !== -1; })) {
    return GRID_CELL_CLASS.STRUCTURAL_NA;
  }
  if (flags.some(function (id) { return SPECIAL_SKIP_RULE_IDS.indexOf(id) !== -1; })) {
    return GRID_CELL_CLASS.SPECIAL_SKIP;
  }
  // ─────────────────────────────────────────────────────────────────
  // ⚠️ 第三十八輪批次 E 組：**「本來就唔由系統排」係睇 RuleFlags，唔係睇來源。**
  // ─────────────────────────────────────────────────────────────────
  //
  // 原本呢度要求 `assignSource === SKIPPED` 先當「待確認」。
  // 後果：一格講員一旦被寫成 `MANUAL`（幹事用側邊欄填過），之後個名
  // 因為任何原因變返空白，佢就**唔再符合呢個條件**，跌落「未能安排」。
  //
  // 「未能安排」嘅意思係「系統要排，但排唔到」。一格帶住
  // `NO_AUTO_GENERATE` 嘅格**系統由頭到尾都冇打算排佢**，
  // 講佢「未能安排」係講錯嘢——而且會嚇親幹事（PDF 圖例會多咗紅字）。
  //
  // 呢個就係 2026-08-20 現場 2027T3 v7 見到嗰個
  // 「待確認 37 ／ 未能安排 2，而 37 + 2 = 39（全部非自動崗位）」嘅成因：
  // 嗰兩格係填過講員嘅格，`AssignSource` 停留喺 `MANUAL`。
  //
  // ⚠️ 呢度只影響**空白**嘅格——有 PersonID 或者有自由文字嘅上面已經
  // 早走咗（ASSIGNED），所以放寬呢個條件唔會把有人嘅格算錯。
  if (flags.indexOf(RULE_IDS.NO_AUTO_GENERATE) !== -1 || isCombinedWaitFlags_(flags)) {
    return GRID_CELL_CLASS.MANUAL_PENDING;
  }
  return GRID_CELL_CLASS.GENUINE_GAP;
}

/**
 * 建立可重現的 seeded 亂數產生器（mulberry32）。
 * 同一個 seed 必定產生相同的數列，確保排表結果可重現。
 * @param {number} seed 亂數種子，取自 Config 的 RANDOM_SEED
 * @returns {function(): number} 回傳 0 至 1 之間亂數的函式
 */
function makeSeededRandom_(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
