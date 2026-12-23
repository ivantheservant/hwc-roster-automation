/**
 * 核對指定版本的職事表：計算各項指標與硬規則違反情況，
 * 結果寫入 Verify_{quarterId}_v{versionNo} 工作表。
 * @param {string} quarterId 季度 ID，例如 "2026T4"
 * @param {number} versionNo 版本號
 * @returns {{report: Object, sheetName: string}} 核對報告與產生的工作表名稱
 */
function verifyRoster_(quarterId, versionNo) {
  const context = buildVerifyContext_(quarterId, versionNo);
  if (context.assignments.length === 0) {
    throw new Error('找不到 ' + quarterId + ' v' + versionNo + ' 的派工紀錄');
  }
  const report = buildVerifyReport_(context);
  const sheetName = writeVerifySheet_(quarterId, versionNo, report);
  return { report: report, sheetName: sheetName };
}

/**
 * 讀取核對所需的全部資料，整理成純函式可直接使用的 context 物件。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @returns {Object} 供 buildVerifyReport_() 使用的 context
 */
function buildVerifyContext_(quarterId, versionNo) {
  const config = readConfig_();
  const timezone = config[CONFIG_KEYS.SYS_TIMEZONE] || DEFAULTS.TIMEZONE;
  const C = COLUMNS.ROSTER_ASSIGNMENTS;

  const assignments = readSheet_(SHEETS.ROSTER_ASSIGNMENTS)
    .filter(function (row) {
      return row[C.QUARTER_ID] === quarterId && Number(row[C.VERSION_NO]) === versionNo;
    })
    .map(function (row) {
      return {
        serviceDate: toDateString_(row[C.SERVICE_DATE], timezone),
        postId: row[C.POST_ID],
        slotIndex: Number(row[C.SLOT_INDEX]),
        personId: row[C.PERSON_ID],
        personName: row[C.PERSON_NAME_SNAPSHOT],
        assignSource: row[C.ASSIGN_SOURCE]
      };
    });

  // 第十六輪批次階段 B：身分名單與個人崗位排除。三條路徑
  // （生成／步驟 3-5 重跑／核對）用同一個 `buildRoleContext_()`，
  // 見 Roles.gs 檔頭嘅 B1 說明。
  const posts = readPostsNormalized_();
  const eligibility = readEligibility_();
  const roleContext = buildRoleContext_(eligibility, posts, timezone);
  eligibility.byPost = roleContext.eligibleByPost;
  const extras = readRuleExtrasContext_();

  return {
    quarterId: quarterId,
    versionNo: versionNo,
    assignments: assignments,
    serviceDates: readServiceDatesNormalized_(quarterId, timezone),
    posts: posts,
    eligibility: eligibility,
    roles: roleContext.roles,
    personPostExclusions: roleContext.exclusions,
    unavailable: readUnavailableNormalized_(timezone),
    rules: readRules_(),
    // 第九十輪批次 QA 組：同日不兼任的崗位
    sameDayExclusivePostIds: readSameDayExclusivePostIds_(),
    // 第一百零五輪批次 RD 組：影音組合、協唱
    teams: extras.teams,
    backingSingers: extras.backingSingers,
    worshipPostId: extras.worshipPostId,
    // 違規句子用的人名（取自這一版的格）
    peopleById: assignments.reduce(function (m, a) {
      if (a.personId && !m[a.personId]) m[a.personId] = { nameTC: a.personName || a.personId };
      return m;
    }, {})
  };
}

/**
 * 核對核心：純函式，只依 context 內的資料運算，不讀寫任何工作表。
 * @param {Object} context buildVerifyContext_() 產生的資料集
 * @returns {{rows: Object[], summary: Object}} 報告列與摘要
 */
function buildVerifyReport_(context) {
  const rows = [];

  const adjacency = computeAdjacentRepeatRates_(context);
  const relief = readReliefPostSetting_(context);
  rows.push(makeSectionRow_('1. 逐崗位相鄰週重複率（目標 0%，洩壓閥崗位除外）'));
  adjacency.forEach(function (item) {
    // 報告崗位是刻意設計的洩壓閥，容許連續兩週同一人，不應被當成違規
    const isRelief = relief && item.postId === relief.postId;
    const followsChair = isRelief && !!announceFollowChairStats_(context);
    const target = isRelief
      ? (followsChair ? ANNOUNCE_FOLLOW_CHAIR_NOTE : formatPercent_(relief.target) + ' ± ' + formatPercent_(relief.tolerance))
      : '0%';
    const deviates = isRelief
      ? (!followsChair && Math.abs(item.rate - relief.target) > relief.tolerance)
      : item.repeats > 0;
    rows.push(makeItemRow_(
      item.postNameTC + '（' + item.postId + '）' + (isRelief ? '　洩壓閥' : ''),
      formatPercent_(item.rate) + '　' + item.repeats + '/' + item.pairs + ' 對',
      target,
      deviates
    ));
  });

  // 統計不含洩壓閥崗位：否則報告的正常連續會令「相鄰週重複」永遠顯示未達標
  const totalRepeats = adjacency.reduce(function (sum, item) {
    if (relief && item.postId === relief.postId) return sum;
    return sum + item.repeats;
  }, 0);

  const chairEq = computeChairEqAnnounceRatio_(context);
  rows.push(makeSectionRow_('2. 主席與報告同一人的週數比例'));
  if (chairEq) {
    // ─────────────────────────────────────────────────────────────
    // ⚠️ 第三十四輪批次丙1：**跟「本季理論上限」比，唔係跟 63% 歷史基準比。**
    // ─────────────────────────────────────────────────────────────
    //
    // 63% 係仲未有身分規則嗰個年代由 78 週歷史算出嚟嘅，
    // 描述緊一個已經唔存在嘅世界。`docs/系統範圍稽核.md` 第 3265 行
    // 早已拍板要改，但當時只改咗「軟規則實測量度」
    // （`SoftRuleMetrics.gs`）——**而幹事日常會撳嗰個係「核對職事表」**，
    // 即係呢度。2026-08-20 實測仍然印住 `63.0% ± 5.0%　TRUE`。
    //
    // 判斷同措辭全部由 `resolveChairEqReference_()` ／
    // `describeChairEqReference_()` 出，同量度工具**同一個函式**。
    // ⚠️ 第三十五輪批次 C 組：**唔再判定「偏離」。**
    // 三個數並列、各自講明係咩，唯一會亮起嘅情況係「實測 > 上限」。
    // 措辭由 `describeChairEqReference_()` 出，同「軟規則實測量度」
    // **逐字相同**（D 組——第三十四輪要求過一次，但只改咗一邊）。
    const ref = resolveChairEqReference_(chairEq, context);
    const desc = describeChairEqReference_(ref, chairEq);
    rows.push(makeItemRow_(
      '同一人週數比例',
      formatPercent_(chairEq.ratio) + '　' + chairEq.same + '/' + chairEq.weeks + ' 週',
      desc.text,
      ref.deviates
    ));
    if (desc.alert) {
      rows.push(makeItemRow_('同一人週數比例（要留意）', desc.alert, '-', true));
    }
    // 第一百一十八輪批次 ZA 組：準硬規則「主席是堂委或執事 ⇒ 報告由同一人負責」逐週列出
    if (ref.followChair) {
      ref.followChair.conflicts.filter(function (x) {
        return ruleLevelOf_(context.rules, x.ruleId) !== RULE_LEVELS.HARD;
      }).forEach(function (x) { rows.push(makeItemRow_('　報告跟主席', x.reason, '0 項', true)); });
    }
  } else {
    rows.push(makeItemRow_('同一人週數比例', '無法計算（規則或資料不足）', '-', false));
  }

  // 第一百二十二輪批次 DA 組：合堂主日跟主席（準硬規則）逐週列出；整季沒有合堂 ⇒ 沒有這幾行
  findCombinedFollowChairConflicts_(context.assignments, context).filter(function (x) {
    return ruleLevelOf_(context.rules, x.ruleId) !== RULE_LEVELS.HARD;
  }).forEach(function (x) { rows.push(makeItemRow_('　合堂主日跟主席', x.reason, '0 項', true)); });

  const announce = computeAnnounceConsecutiveRatio_(context);
  rows.push(makeSectionRow_('3. 報告連續兩週同一人的相鄰 pair 比例'));
  if (announce) {
    // ⚠️ 第三十二輪批次階段 C′4：**對數做主角，百分比放括號。**
    //
    // 舊寫法係 `25.0%　3/12 對　目標 27.0% ± …`，睇落好似差咗 2 個百分點。
    // 實情係 `0.27 × 12 = 3.24` 對，而 3.24 對只可以實現為 3 對或者 4 對
    // ——25.0% 已經係命中。只講百分比會令人以為系統做錯咗嘢。
    //
    // ⚠️ 目標嗰邊用 `adjacentPairCount_(週數)`（理論上限），
    // 實測嗰邊用 `announce.pairs`（**實際數到幾多對**——有啲週可能
    // 完全冇排到人，嗰啲 pair 唔算數）。兩個數唔一定一樣，
    // 而夾硬當佢哋一樣就會令實測比例失真。
    const goal = describeAdjacentPairTarget_(announce.target, context.serviceDates.length);
    // 第三十三輪批次階段 E：兩個分母唔同嗰陣，喺實測嗰格後面加一句解釋。
    // 相同嗰陣回空字串 ⇒ 唔會多印一句廢話。
    const gap = describeAdjacentPairDenominatorGap_(
      announce.pairs, context.serviceDates.length, announce.weeksWithoutAnnounce);
    // 第一百一十八輪批次 ZA 組：報告跟主席生效 ⇒ 連續多少由主席決定，歷史基準不適用
    const followChair = announceFollowChairStats_(context);
    rows.push(makeItemRow_(
      '相鄰 pair 重複比例',
      describeAdjacentPairActual_(announce.repeats, announce.pairs) + (gap ? '　' + gap : ''),
      followChair ? ANNOUNCE_FOLLOW_CHAIR_NOTE
        : (goal.ok
          ? (goal.text + '　' + goal.note)
          : (formatPercent_(announce.target) + ' ± ' + formatPercent_(announce.tolerance))),
      followChair ? false : announce.deviates
    ));
  } else {
    rows.push(makeItemRow_('相鄰 pair 重複比例', '無法計算（規則或資料不足）', '-', false));
  }

  const dist = computeServiceDistribution_(context);
  rows.push(makeSectionRow_('4. 服侍次數分佈'));
  rows.push(makeItemRow_('總用人數', dist.peopleCount + ' 人',
    HISTORICAL_BASELINE.PEOPLE_COUNT + ' 人', dist.peopleCountDeviates));
  rows.push(makeItemRow_('平均次數', dist.average.toFixed(2) + ' 次',
    dist.averageTarget + ' 次', dist.averageDeviates));
  rows.push(makeItemRow_('最高次數', dist.maxCount + ' 次',
    dist.maxTarget + ' 次', dist.maxDeviates));
  dist.histogram.forEach(function (bucket) {
    rows.push(makeItemRow_('　服侍 ' + bucket.count + ' 次的人數', bucket.people + ' 人', '', false));
  });

  // 第二十一輪批次階段 A：硬規則違反分三類顯示。
  // 只有「真違反」先算需要處理——已放行同「版本生成後才新增的申報」
  // 照樣列出嚟，但唔會被叫做 bug（詳細理由見 HardViolationClass.gs）。
  const hard = checkHardRuleViolations_(context);
  const classified = classifyHardViolations_(
    hard.all, buildHardViolationClassContext_(
      context.quarterId, context.versionNo, context.unavailable));

  rows.push(makeSectionRow_('5. 硬規則違反檢查（分三類；只有「真違反」需要處理）'));
  rows.push(makeItemRow_('　' + HARD_VIOLATION_CLASS_LABEL.REAL,
    classified.real.length + ' 項', '0 項', classified.real.length > 0));
  rows.push(makeItemRow_('　' + HARD_VIOLATION_CLASS_LABEL.RELEASED,
    classified.released.length + ' 項', '', false));
  rows.push(makeItemRow_('　' + HARD_VIOLATION_CLASS_LABEL.LATE_UNAVAILABLE,
    classified.lateUnavailable.length + ' 項', '', false));

  hard.groups.forEach(function (group) {
    const classedItems = group.items.map(function (item) {
      return classified.items.filter(function (c) {
        return c.violationKey === buildHardViolationKey_(context.quarterId, item);
      })[0] || item;
    });
    const realCount = classedItems.filter(function (c) {
      return c.violationClass === HARD_VIOLATION_CLASS.REAL;
    }).length;
    rows.push(makeItemRow_(group.label, group.items.length + ' 項',
      '0 項（真違反）', realCount > 0));
    classedItems.forEach(function (c) {
      const tag = c.classLabel ? '［' + c.classLabel + '］' : '';
      rows.push(makeItemRow_('　' + tag + (c.text || ''), '', '',
        c.violationClass === HARD_VIOLATION_CLASS.REAL));
    });
  });

  return {
    rows: rows,
    summary: {
      adjacentRepeats: totalRepeats,
      chairEq: chairEq,
      announce: announce,
      distribution: dist,
      hardViolationCount: hard.total,
      hardViolationClass: classified
    }
  };
}

/**
 * 讀取洩壓閥崗位的設定（SOFT_ANNOUNCE_RELIEF）。
 * 該崗位容許連續兩週同一人，目標比例由 RuleSettings 決定，不應以 0% 為目標。
 * @param {Object} context 核對用的資料集
 * @returns {?{postId: string, target: number, tolerance: number}} 設定；規則不存在時回傳 null
 */
function readReliefPostSetting_(context) {
  const rule = context.rules[RULE_IDS.ANNOUNCE_RELIEF];
  if (!rule || !isRuleEnabled_(context.rules, RULE_IDS.ANNOUNCE_RELIEF)) return null;

  const scope = splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (scope.length === 0) return null;

  const target = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
  if (isNaN(target)) return null;

  return {
    postId: scope[0],
    target: target,
    tolerance: Number(rule[COLUMNS.RULE_SETTINGS.TOLERANCE]) || 0
  };
}

/**
 * 建立 {postId: {serviceDate: [personId...]}} 索引，只計入實際有派人的格子。
 * @param {Object[]} assignments 派工紀錄
 * @returns {Object.<string, Object.<string, string[]>>} 崗位／日期／人員索引
 */
function buildPostWeekMap_(assignments) {
  const map = {};
  assignments.forEach(function (a) {
    if (!a.personId) return;
    if (!map[a.postId]) map[a.postId] = {};
    if (!map[a.postId][a.serviceDate]) map[a.postId][a.serviceDate] = [];
    map[a.postId][a.serviceDate].push(a.personId);
  });
  return map;
}

/**
 * 計算每個崗位的相鄰週重複率：連續兩個主日出現同一人的比例。
 * 多人崗位（例如司事、司數）只要兩週的人員有交集就算重複。
 * @param {Object} context 核對用的資料集
 * @returns {Object[]} 每個崗位的 {postId, postNameTC, pairs, repeats, rate}
 */
function computeAdjacentRepeatRates_(context) {
  const map = buildPostWeekMap_(context.assignments);
  const dates = context.serviceDates.map(function (d) { return d.serviceDate; });

  return context.posts.map(function (post) {
    const byDate = Object.assign({}, map[post.postId] || {});
    // 第一百二十二輪批次 DA 組：合堂主日由主席做的那一格，不計算連續兩週
    context.serviceDates.forEach(function (sd) {
      if (combinedFollowPairFor_(context, sd, post.postId)) delete byDate[sd.serviceDate];
    });
    let pairs = 0;
    let repeats = 0;
    for (let i = 1; i < dates.length; i++) {
      const prev = byDate[dates[i - 1]];
      const cur = byDate[dates[i]];
      if (!prev || !cur || prev.length === 0 || cur.length === 0) continue;
      pairs++;
      const overlap = cur.some(function (p) { return prev.indexOf(p) !== -1; });
      if (overlap) repeats++;
    }
    return {
      postId: post.postId,
      postNameTC: post.postNameTC,
      pairs: pairs,
      repeats: repeats,
      rate: pairs === 0 ? 0 : repeats / pairs
    };
  }).filter(function (item) { return item.pairs > 0; });
}

/**
 * 計算主席與報告由同一人擔任的週數比例。
 * 兩個崗位 ID 與目標值皆取自 RuleSettings 的 SOFT_CHAIR_EQ_ANNOUNCE。
 * @param {Object} context 核對用的資料集
 * @returns {?Object} {same, weeks, ratio, target, tolerance, deviates}；規則不存在時回傳 null
 */
function computeChairEqAnnounceRatio_(context) {
  const rule = context.rules[RULE_IDS.CHAIR_EQ_ANNOUNCE];
  if (!rule) return null;
  const scope = splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (scope.length < 2) return null;

  const map = buildPostWeekMap_(context.assignments);
  const chairByDate = map[scope[0]] || {};
  const announceByDate = map[scope[1]] || {};

  let weeks = 0;
  let same = 0;
  context.serviceDates.forEach(function (d) {
    const chair = chairByDate[d.serviceDate];
    const announce = announceByDate[d.serviceDate];
    if (!chair || !announce || chair.length === 0 || announce.length === 0) return;
    weeks++;
    if (announce.some(function (p) { return chair.indexOf(p) !== -1; })) same++;
  });
  if (weeks === 0) return null;

  const target = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
  const tolerance = Number(rule[COLUMNS.RULE_SETTINGS.TOLERANCE]) || 0;
  const ratio = same / weeks;
  return {
    same: same,
    weeks: weeks,
    ratio: ratio,
    target: target,
    tolerance: tolerance,
    deviates: isNaN(target) ? false : Math.abs(ratio - target) > tolerance
  };
}

/**
 * 計算報告崗位連續兩週同一人的相鄰 pair 比例。
 * 崗位 ID 與目標值取自 RuleSettings 的 SOFT_ANNOUNCE_RELIEF。
 * @param {Object} context 核對用的資料集
 * @returns {?Object} {repeats, pairs, ratio, target, tolerance, deviates}；規則不存在時回傳 null
 */
function computeAnnounceConsecutiveRatio_(context) {
  const rule = context.rules[RULE_IDS.ANNOUNCE_RELIEF];
  if (!rule) return null;
  const scope = splitList_(rule[COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (scope.length === 0) return null;

  const map = buildPostWeekMap_(context.assignments);
  const byDate = map[scope[0]] || {};
  const dates = context.serviceDates.map(function (d) { return d.serviceDate; });

  let pairs = 0;
  let repeats = 0;
  for (let i = 1; i < dates.length; i++) {
    const prev = byDate[dates[i - 1]];
    const cur = byDate[dates[i]];
    if (!prev || !cur || prev.length === 0 || cur.length === 0) continue;
    pairs++;
    if (cur.some(function (p) { return prev.indexOf(p) !== -1; })) repeats++;
  }
  if (pairs === 0) return null;

  // 第三十三輪批次階段 E：**兩個分母唔同嗰陣要講得出點解。**
  //
  // 目標嗰邊用 `adjacentPairCount_(週數)`（理論值 `週數 − 1`），
  // 實測嗰邊用上面數到嘅 `pairs`（兩邊都真正排到人嘅 pair）。
  // 有週次冇排報告嗰陣兩者會唔同，而**嗰個唔同係有意義嘅**。
  // 但淨係印兩個數、唔解釋，讀嘅人會以為係 bug。
  //
  // 喺呢度順手數埋「有幾多週完全冇排到報告」——只有呢度攞得到逐個主日
  // 嘅資料。淨係靠 pair 數係**推唔返**出週數嘅（中間少一週會斷兩對、
  // 頭尾少一週只斷一對），夾硬推就係作一個數出嚟。
  let weeksWithoutAnnounce = 0;
  dates.forEach(function (d) {
    const cell = byDate[d];
    if (!cell || cell.length === 0) weeksWithoutAnnounce++;
  });

  const target = Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]);
  const tolerance = Number(rule[COLUMNS.RULE_SETTINGS.TOLERANCE]) || 0;
  const ratio = repeats / pairs;
  return {
    repeats: repeats,
    pairs: pairs,
    ratio: ratio,
    target: target,
    tolerance: tolerance,
    // 階段 E：供 describeAdjacentPairDenominatorGap_() 解釋兩個分母點解唔同。
    weeksCounted: dates.length,
    weeksWithoutAnnounce: weeksWithoutAnnounce,
    deviates: isNaN(target) ? false : Math.abs(ratio - target) > tolerance
  };
}

/**
 * 計算本季服侍次數分佈：次數對人數的對照表、總用人數、平均次數與最高次數。
 * 平均次數與最高次數的目標值分別取自 SOFT_QUARTER_DISTRIBUTION 與 SOFT_MAX_PER_QUARTER。
 * @param {Object} context 核對用的資料集
 * @returns {Object} 分佈統計與各項是否偏離基準
 */
function computeServiceDistribution_(context) {
  const counts = {};
  context.assignments.forEach(function (a) {
    if (!a.personId) return;
    counts[a.personId] = (counts[a.personId] || 0) + 1;
  });

  const personIds = Object.keys(counts);
  const values = personIds.map(function (id) { return counts[id]; });
  const total = values.reduce(function (sum, v) { return sum + v; }, 0);
  const peopleCount = personIds.length;
  const average = peopleCount === 0 ? 0 : total / peopleCount;
  const maxCount = values.reduce(function (m, v) { return v > m ? v : m; }, 0);

  const buckets = {};
  values.forEach(function (v) { buckets[v] = (buckets[v] || 0) + 1; });
  const histogram = Object.keys(buckets)
    .map(function (k) { return { count: Number(k), people: buckets[k] }; })
    .sort(function (a, b) { return a.count - b.count; });

  const distRule = context.rules[RULE_IDS.QUARTER_DISTRIBUTION];
  const maxRule = context.rules[RULE_IDS.MAX_PER_QUARTER];
  const averageTarget = distRule ? Number(distRule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]) : HISTORICAL_BASELINE.AVG_PER_PERSON;
  const averageTolerance = distRule ? (Number(distRule[COLUMNS.RULE_SETTINGS.TOLERANCE]) || 0) : DEFAULTS.QUARTER_DISTRIBUTION_TOLERANCE;
  const maxTarget = maxRule ? Number(maxRule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]) : HISTORICAL_BASELINE.MAX_PER_PERSON;

  const peopleTolerance = HISTORICAL_BASELINE.PEOPLE_COUNT * HISTORICAL_BASELINE.PEOPLE_TOLERANCE_RATIO;

  return {
    peopleCount: peopleCount,
    average: average,
    maxCount: maxCount,
    histogram: histogram,
    averageTarget: averageTarget,
    maxTarget: maxTarget,
    peopleCountDeviates: Math.abs(peopleCount - HISTORICAL_BASELINE.PEOPLE_COUNT) > peopleTolerance,
    averageDeviates: !isNaN(averageTarget) && Math.abs(average - averageTarget) > averageTolerance,
    maxDeviates: !isNaN(maxTarget) && maxCount > maxTarget
  };
}

/**
 * 檢查所有硬規則是否被違反。任何一項有結果都代表排表程式有 bug。
 * @param {Object} context 核對用的資料集
 * @returns {{groups: Object[], total: number}} 各項檢查的結果與違反總數
 */
function checkHardRuleViolations_(context) {
  // 第十八輪批次階段 A2：`undefined` 唔可以當成「冇人持有任何身分」，
  // 詳細理由見 `requireRoleContextField_()`（Roles.gs）。
  const roles = requireRoleContextField_(context, 'roles', 'checkHardRuleViolations_');
  const exclusions = requireRoleContextField_(
    context, 'personPostExclusions', 'checkHardRuleViolations_');

  const postById = {};
  context.posts.forEach(function (p) { postById[p.postId] = p; });
  const dateInfo = {};
  context.serviceDates.forEach(function (d) { dateInfo[d.serviceDate] = d; });

  const notEligible = [];
  const unavailableHits = [];
  const notFirstSunday = [];
  const autoGenerateHits = [];
  // 第十六輪批次階段 B：教會新規則 1／2／3
  const roleViolations = [];
  const exclusionViolations = [];
  // 第一百二十二輪批次 DA 組：合堂主日由當日主席做的格，不用在名單上
  const followOf = followChairLookup_(context.assignments, context);

  // 第二十一輪批次階段 A：違反項目由「一句字串」改成**結構化物件**。
  //
  // 點解要改：分類（真違反／已放行／版本生成後才新增嘅申報）要用明確嘅 key
  // 比對——季度＋服侍日期＋PostID＋SlotIndex＋PersonID＋RuleID。
  // 如果項目只係一句 `2026-11-08 ANNOUNCE#1 某某：某某原因`，就只可以靠
  // 訊息文字比對，而訊息文字係會改嘅（第十七輪就改過一次措辭）——
  // 一改就會靜靜咁對唔上，然後所有已放行嘅項目都會變返「真違反」。
  //
  // `text` 欄保留原本嘅顯示字串，所以顯示層完全唔使改語氣。
  const mk = function (a, ruleId, reason) {
    return {
      serviceDate: a.serviceDate,
      postId: a.postId,
      slotIndex: a.slotIndex,
      personId: a.personId,
      personName: a.personName || '',
      ruleId: ruleId,
      reason: reason,
      text: a.serviceDate + ' ' + a.postId + '#' + a.slotIndex
        + ' ' + (a.personName || a.personId) + '：' + reason
    };
  };

  context.assignments.forEach(function (a) {
    if (!a.personId) return;
    const post = postById[a.postId];

    const pool = context.eligibility.byPost[a.postId] || [];
    // 第七十三輪批次 BB 組：人手填嘅崗位（AutoGenerate=FALSE）唔查名單——見 `isEligibilityCheckedPost_()`
    const byChair = isFollowChairPerson_(followOf(a), a.personId);
    if (!byChair && isEligibilityCheckedPost_(post) && pool.indexOf(a.personId) === -1) {
      notEligible.push(mk(a, RULE_IDS.ELIGIBILITY, '不在這個崗位的名單上'));
    } else if (!byChair && isEligibilityCheckedPost_(post)) {
      // 第八十五輪批次 LC 組：只經「堂委」「執事」取得資格 ⇒ 那一日要仍然是那個身分
      const roleFailure = eligibilityRoleTokenFailure_(context, a.postId, a.personId, a.serviceDate);
      if (roleFailure) notEligible.push(mk(a, RULE_IDS.ELIGIBILITY, roleFailure));
    }

    if (post) {
      // 第十七輪批次階段 D1：訊息由 Roles.gs 嘅共用函式產生，同生成器、
      // 步驟 3／5 重跑檢查、fine-tune 提案四處一模一樣。
      const required = requiredRolesOfPost_(post);
      if (required.length > 0
          && !personHasAnyRoleOn_(roles, a.personId, required, a.serviceDate)) {
        roleViolations.push(mk(a, RULE_IDS.ROLE_REQUIRED,
          buildRoleRequiredReason_(post, required, a.serviceDate)));
      }
      const exclusion = findActivePersonPostExclusion_(
        exclusions, a.personId, a.postId, a.serviceDate);
      if (exclusion) {
        exclusionViolations.push(mk(a, RULE_IDS.PERSON_POST_EXCLUDED,
          buildPersonPostExcludedReason_(post, exclusion)));
      }
    }
    if (isPersonUnavailable_(a.personId, a.serviceDate, a.postId, context.unavailable)) {
      unavailableHits.push(mk(a, RULE_IDS.UNAVAILABLE, '該日已表明不能服侍'));
    }
    if (post && post.frequency === POST_FREQUENCY.FIRST_SUNDAY) {
      const info = dateInfo[a.serviceDate];
      if (info && !info.isFirstSundayOfMonth) {
        notFirstSunday.push(mk(a, RULE_IDS.COMMUNION_FIRST_SUNDAY, '出現在非每月第一主日'));
      }
    }
    // ⚠️ 第六十三輪批次 K 組：人手填嘅講員／翻譯／獻花唔係違反。
    // 同 `findStateViolations_()` 叫同一支——見 `isNoAutoGenerateViolation_()`。
    if (isNoAutoGenerateViolation_(post, a.assignSource || null)) {
      autoGenerateHits.push(mk(a, RULE_IDS.NO_AUTO_GENERATE, 'AutoGenerate=FALSE 的崗位卻被派人'));
    }
  });

  const duplicates = [];
  const map = buildPostWeekMap_(context.assignments);
  context.posts.forEach(function (post) {
    if (!post.distinctWithinPost) return;
    const byDate = map[post.postId] || {};
    Object.keys(byDate).forEach(function (dateStr) {
      const people = byDate[dateStr];
      const seen = {};
      people.forEach(function (personId) {
        if (seen[personId]) {
          duplicates.push({
            serviceDate: dateStr,
            postId: post.postId,
            // 同週重複係「呢個崗位喺呢一日有兩個人」，唔屬於單一 slot，
            // slotIndex 留空；分類 key 一樣拼得出，唔會同其他項目撞。
            slotIndex: '',
            personId: personId,
            personName: '',
            ruleId: RULE_IDS.DISTINCT_SLOT,
            reason: '同週重複派了 ' + personId,
            text: dateStr + ' ' + post.postId + '：同週重複派了 ' + personId
          });
        }
        seen[personId] = true;
      });
    });
  });

  // 第八十五輪批次 LD 組：每人每季在某崗位的上限（超出的那幾格，按日期次序）
  const postMaxHits = [];
  {
    const byPersonPost = {};
    context.assignments.forEach(function (a) {
      if (!a.personId) return;
      const k = a.personId + '|' + a.postId;
      if (!byPersonPost[k]) byPersonPost[k] = [];
      byPersonPost[k].push(a);
    });
    Object.keys(byPersonPost).forEach(function (k) {
      const list = byPersonPost[k];
      const post = postById[list[0].postId];
      const limit = postMaxPerPersonOf_(context.rules || {}, post);
      if (limit === null || list.length <= limit) return;
      list.slice().sort(function (a, b) { return a.serviceDate < b.serviceDate ? -1 : (a.serviceDate > b.serviceDate ? 1 : 0); })
        .slice(limit).forEach(function (a) {
          postMaxHits.push(mk(a, RULE_IDS.POST_MAX_PER_PERSON, buildPostMaxPerPersonReason_(post, list.length, limit)));
        });
    });
  }

  // 第九十輪批次 QA 組：同日不兼任（領詩、司琴）——違反掛在那個人當日其他崗位的格（同 findStateViolations_()）
  const sameDayHits = [];
  if (isSameDayExclusiveActive_(context.rules || {}, context.sameDayExclusivePostIds)) {
    findSameDayExclusiveConflicts_(context.assignments, context.sameDayExclusivePostIds, context.posts)
      .forEach(function (x) {
        const anchorPost = postById[x.anchor.postId];
        const cellPost = postById[x.cell.postId];
        sameDayHits.push(mk(x.cell, RULE_IDS.SAME_DAY_EXCLUSIVE, buildSameDayExclusiveReason_(
          x.cell.personName || x.cell.personId, x.cell.serviceDate,
          anchorPost ? anchorPost.postNameTC : x.anchor.postId, cellPost ? cellPost.postNameTC : x.cell.postId)));
      });
  }

  // 第一百零五輪批次 RD 組：影音組合（組合週以外，HARD 的成員）、協唱（HARD）
  const teamSingerHits = [];
  findTeamAndSingerConflicts_(context.assignments, context).forEach(function (x) {
    if (RULE_DEFAULT_LEVELS[x.ruleId] !== RULE_LEVELS.HARD) return;
    teamSingerHits.push(mk(x.cell, x.ruleId, x.reason));
  });

  // 第一百一十八輪批次 ZA 組：報告跟主席（一定要遵守的那一級；準硬規則見第 2 節）
  const announceChairHits = [];
  findAnnounceChairConflicts_(context.assignments, context).forEach(function (x) {
    if (ruleLevelOf_(context.rules, x.ruleId) !== RULE_LEVELS.HARD) return;
    announceChairHits.push(mk(x.cell, x.ruleId, x.reason));
  });

  // 第一百二十二輪批次 DA 組：合堂主日跟主席（預設是準硬規則，見第 2 節；RuleSettings 改成 HARD 才列在這裏）
  const followChairHits = [];
  findCombinedFollowChairConflicts_(context.assignments, context).forEach(function (x) {
    if (ruleLevelOf_(context.rules, x.ruleId) !== RULE_LEVELS.HARD) return;
    followChairHits.push(mk(x.cell, x.ruleId, x.reason));
  });

  const groups = [
    { label: '不在這個崗位的名單上', items: notEligible },
    { label: '違反 Unavailable', items: unavailableHits },
    { label: '同週 DistinctWithinPost 重複', items: duplicates },
    { label: '第一主日限定崗位出現在其他週', items: notFirstSunday },
    { label: 'AutoGenerate=FALSE 崗位被派人', items: autoGenerateHits },
    { label: '違反身分限制（崗位的身分要求 RequiredRoles）', items: roleViolations },
    { label: '違反個人崗位限制（規則 3）', items: exclusionViolations },
    { label: '超過每人每季崗位上限', items: postMaxHits },
    { label: '同日兼任（擔任領詩、司琴等同日不兼任崗位的人當日另有崗位）', items: sameDayHits },
    { label: '影音組合在組合週以外做組合崗位／協唱在領詩那一日有其他崗位', items: teamSingerHits },
    { label: '報告跟主席：主席沒有報告所需身分時，報告只由指定身分負責', items: announceChairHits },
    { label: '合堂主日跟主席：讀經等崗位應由當日主席擔任', items: followChairHits }
  ];
  const total = groups.reduce(function (sum, g) { return sum + g.items.length; }, 0);
  // `all` 係全部項目攤平——分類函式要一次過睇晒，唔應該逐 group 各自分類
  // （逐 group 分類嘅話，同一項可能喺唔同 group 得到唔同分類）。
  const all = groups.reduce(function (acc, g) { return acc.concat(g.items); }, []);
  return { groups: groups, total: total, all: all };
}

/**
 * 把核對報告寫入 Verify_{quarterId}_v{versionNo} 工作表；同名工作表會被重建。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {Object} report buildVerifyReport_() 的結果
 * @returns {string} 工作表名稱
 */
function writeVerifySheet_(quarterId, versionNo, report) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetName = SHEET_PREFIXES.VERIFY + quarterId + '_v' + versionNo;

  const existing = ss.getSheetByName(sheetName);
  if (existing) ss.deleteSheet(existing);
  const sheet = ss.insertSheet(sheetName);

  const header = ['項目', '實際值', '目標／歷史基準'];
  const values = [header].concat(report.rows.map(function (r) {
    return [r.label, r.actual, r.target];
  }));
  sheet.getRange(1, 1, values.length, 3).setValues(values);

  sheet.getRange(1, 1, 1, 3).setFontWeight('bold').setBackground(GRID_COLORS.HEADER);

  const backgrounds = report.rows.map(function (r) {
    if (r.kind === 'section') {
      return [GRID_COLORS.STATS_HEADER, GRID_COLORS.STATS_HEADER, GRID_COLORS.STATS_HEADER];
    }
    if (r.deviates) return [GRID_COLORS.WARNING, GRID_COLORS.WARNING, GRID_COLORS.WARNING];
    return [null, null, null];
  });
  if (backgrounds.length > 0) {
    sheet.getRange(2, 1, backgrounds.length, 3).setBackgrounds(backgrounds);
  }

  report.rows.forEach(function (r, i) {
    if (r.kind === 'section') sheet.getRange(i + 2, 1).setFontWeight('bold');
  });

  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, 3);
  return sheetName;
}

/**
 * 建立一列區段標題。
 * @param {string} label 區段名稱
 * @returns {{kind: string, label: string, actual: string, target: string, deviates: boolean}} 報告列
 */
function makeSectionRow_(label) {
  return { kind: 'section', label: label, actual: '', target: '', deviates: false };
}

/**
 * 建立一列一般項目。
 * @param {string} label 項目名稱
 * @param {string} actual 實際值
 * @param {string} target 目標或歷史基準
 * @param {boolean} deviates 是否偏離目標
 * @returns {{kind: string, label: string, actual: string, target: string, deviates: boolean}} 報告列
 */
function makeItemRow_(label, actual, target, deviates) {
  return { kind: 'item', label: label, actual: actual, target: target, deviates: deviates };
}

/**
 * 把 0 至 1 的比例格式化為百分比字串。
 * @param {number} ratio 比例值
 * @returns {string} 例如 "63.2%"
 */
function formatPercent_(ratio) {
  if (ratio === null || ratio === undefined || isNaN(ratio)) return '-';
  return (ratio * 100).toFixed(1) + '%';
}
