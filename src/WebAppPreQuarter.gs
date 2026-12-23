/**
 * 第二十三輪批次階段 F：區二「開季前準備」嘅未做完項數。
 *
 * 對應 `docs/幹事介面規格.md` 第三節。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 「未做完 N 項」係項數，唔係格數
 * ─────────────────────────────────────────────────────────────────────
 *
 * N ＝ 五項之中 `count > 0` 嘅**項數**。每項各自回傳自己嘅 count，
 * 由前端決定點顯示。噉樣「還有 3 項未做」呢個數字先至穩定——
 * 如果用格數，講員未填 12 週就會顯示「還有 12 項未做」，
 * 幹事會以為有十二件唔同嘅事要做。
 *
 * ⚠️ 五項全部**唔阻擋任何一粒掣**（規格 3.1 表格最右一欄），
 * 只喺掣 2 完成畫面提一句。呢啲係「表會有空格」嘅提醒，
 * 唔係「唔准出表」——出唔出係幹事嘅決定。
 *
 * 名單檢查（3.4 節四條提示）**唔計入 N**——佢哋跟人唔跟季，
 * 混入季度性嘅「開季前準備」會令 N 永遠清唔到零。
 */

/**
 * 判斷一行 `SpecialSundays` 係咪合堂類。
 *
 * 合堂喺本專案冇獨立嘅 Type 代碼（第十六輪決定唔分開處理，見
 * `AnnualCombined.gs` 檔頭 D4），一律靠 `Type`／`Title` 含「合堂」兩個字辨認。
 * @param {Object} row SpecialSundays 一行
 * @returns {boolean}
 */
function isCombinedServiceRow_(row) {
  const S = COLUMNS.SPECIAL_SUNDAYS;
  const text = String(row[S.TYPE] || '') + '　' + String(row[S.TITLE] || '');
  return text.indexOf('合堂') !== -1;
}

/** 第七十五輪批次 CD 組：講員／翻譯／獻花未填時嘅提示。 */
const MANUAL_FILL_HINT_TC = '生成之後在職事表直接填';

/**
 * 第一百一十二輪批次 UB 組：清單項目屬哪個階段。
 * BEFORE＝生成之前就做得到（特別主日確認、合堂跳過崗位）；
 * AFTER＝要生成之後才做得到（講員、翻譯、獻花、領詩、司琴等在職事表直接填）。
 */
const PRE_QUARTER_PHASE = { BEFORE: 'BEFORE', AFTER: 'AFTER' };

/** 第九十一輪批次 RA 組：講員／翻譯／獻花以外的人手填寫崗位，清單項目 id＝這個前綴＋PostID。 */
const MANUAL_EMPTY_ITEM_PREFIX = 'manualEmpty_';

/**
 * 區二五項各自嘅 count。**純計算，唔碰任何 Google API**，方便離線測試。
 *
 * @param {Object} input 已經讀好嘅資料
 * @param {Object[]} input.specialRows 本季 `SpecialSundays` 嘅列（呼叫端已篩季度）
 * @param {Object[]} input.serviceDates 本季主日 `{serviceDate, translationRequired}`
 * @param {Object.<string, boolean>} input.filledByDatePost `日期|崗位` ⇒ 有冇填咗人
 * @param {?string} input.preacherPostId 講員崗位 ID（搵唔到傳 null）
 * @param {?string} input.translationPostId 翻譯崗位 ID
 * @param {?string} input.flowerPostId 獻花崗位 ID
 * @returns {{undoneItemCount: number, items: Object[]}}
 */
function planPreQuarterChecklist_(input) {
  const S = COLUMNS.SPECIAL_SUNDAYS;
  const specialRows = input.specialRows || [];
  const serviceDates = input.serviceDates || [];
  const filled = input.filledByDatePost || {};

  // 只計 Active=TRUE 嘅列——Active=FALSE 代表幹事已經決定唔用呢一列
  // （例如今年冇堂慶），冇必要再叫佢去確認一個唔會用嘅日期。
  const activeSpecials = specialRows.filter(function (row) {
    return isTrueValue_(row[S.ACTIVE]);
  });

  // ⚠️ **方向唔可以搞反。** `Confirmed` 空白＝已確認，只有明確 FALSE 先算未確認。
  // 判斷入口只有 `isUnconfirmedSpecialSunday_()` 一個，唔喺呢度另外寫一次
  // `isTrueValue_` 判斷——搞錯方向會令全部既有列一開機就報「未確認」。
  const specialUnconfirmed = activeSpecials.filter(isUnconfirmedSpecialSunday_).length;

  const combinedNoSkip = activeSpecials.filter(function (row) {
    return isCombinedServiceRow_(row)
      && String(row[S.SKIP_POST_IDS] || '').trim() === '';
  }).length;

  // ⚠️ 第六十三輪批次 B 組：特別主日 `SkipPostIDs` 入面嘅崗位，嗰週**本來就唔設**，
  // 唔計「未填」。讀同生成器同一份（`buildSpecialSundayByDate_()`）。
  const specialByDate = buildSpecialSundayByDate_(specialRows, input.timezone);
  const isSkipped = function (serviceDate, postId) {
    const special = specialByDate[serviceDate];
    return !!special && special.skipPostIds.indexOf(postId) !== -1;
  };

  const countEmptyWeeks = function (postId, onlyWhen) {
    if (!postId) return 0;   // 搵唔到呢個崗位 ⇒ 冇嘢可以未填
    return serviceDates.filter(function (d) {
      if (onlyWhen && !onlyWhen(d)) return false;
      if (isSkipped(d.serviceDate, postId)) return false;
      return !filled[d.serviceDate + '|' + postId];
    }).length;
  };

  // 第七十五輪批次 CC 組：特別主日關咗（`specialEnabled === false`）⇒ 唔再列「特別主日日期未確認」
  //「合堂未指定跳過崗位」兩項。冇傳（舊呼叫端／純函式測試）⇒ 照舊列。
  const specialItems = input.specialEnabled === false ? [] : [
    { id: 'specialUnconfirmed', label: '特別主日日期未確認', count: specialUnconfirmed, phase: PRE_QUARTER_PHASE.BEFORE },
    { id: 'combinedNoSkip', label: '合堂未指定跳過崗位', count: combinedNoSkip, phase: PRE_QUARTER_PHASE.BEFORE }
  ];
  const items = specialItems.concat([
    // 第七十五輪批次 CD 組：提示「生成之後在職事表直接填」（〔填講員／翻譯／獻花〕已拿走）
    { id: 'preacherEmpty', label: '講員未填', count: countEmptyWeeks(input.preacherPostId), hint: MANUAL_FILL_HINT_TC, phase: PRE_QUARTER_PHASE.AFTER },
    {
      id: 'translationEmpty',
      label: '翻譯未填',
      count: countEmptyWeeks(input.translationPostId, function (d) { return d.translationRequired === true; }),
      hint: MANUAL_FILL_HINT_TC,
      phase: PRE_QUARTER_PHASE.AFTER
    },
    { id: 'flowerEmpty', label: '獻花未填', count: countEmptyWeeks(input.flowerPostId), hint: MANUAL_FILL_HINT_TC, phase: PRE_QUARTER_PHASE.AFTER }
  ]).concat((input.otherManualPosts || []).map(function (p) {
    // 第九十一輪批次 RA 組：其他人手填寫的崗位（Posts.AutoGenerate=FALSE，例如領詩、司琴）逐個列出
    // 第一百一十九輪批次 AE 組：合堂主日由合堂安排，不算未填
    const combined = p.combinedDates || [];
    return { id: MANUAL_EMPTY_ITEM_PREFIX + p.postId, label: p.postNameTC + '未填',
      count: countEmptyWeeks(p.postId, function (d) { return combined.indexOf(d.serviceDate) === -1; }),
      hint: MANUAL_FILL_HINT_TC + (combined.length === 0 ? '' : '；' + combined.map(sameDayHumanDate_).join('、') + '是合堂主日，由合堂安排'),
      phase: PRE_QUARTER_PHASE.AFTER };
  })).concat((input.combinedPosts || []).length === 0 ? [] : [{
    // 第一百一十八輪批次 ZB 組：合堂主日的主席、報告等，仍有幾格等候執事會通知
    id: 'combinedWait',
    label: '合堂主日的' + input.combinedPosts.map(function (p) { return p.postNameTC; }).join('、') + '（留待執事會通知）',
    count: input.combinedPosts.reduce(function (sum, p) {
      return sum + countEmptyWeeks(p.postId, function (d) { return (d.noAutoPostIds || []).indexOf(p.postId) !== -1; });
    }, 0),
    hint: '收到通知之後在職事表直接填',
    phase: PRE_QUARTER_PHASE.AFTER
  }]).concat((input.combinedFollowPosts || []).map(function (p) {
    // 第一百二十二輪批次 DA 組：合堂主日由主席擔任的崗位（讀經）
    return {
      id: 'combinedFollow_' + p.postId,
      label: '合堂主日的' + p.postNameTC + '（由主席擔任）',
      count: countEmptyWeeks(p.postId, function (d) { return p.dates.indexOf(d.serviceDate) !== -1; }),
      hint: '填了主席之後，按〔請系統幫我調整〕會填上同一人',
      phase: PRE_QUARTER_PHASE.AFTER
    };
  }));

  // 第一百一十二輪批次 UB 組（Ivan 決定）：還沒有生成（`input.generated === false`）⇒ 標題數字只計現階段做得到的項目
  // （BEFORE）；「生成之後才做」的項目另外數（afterGenerationCount）。已經生成，或呼叫端沒有傳（舊呼叫端）⇒ 全部計。
  const generated = input.generated !== false;
  const undone = items.filter(function (i) { return i.count > 0; });
  const counted = generated ? undone : undone.filter(function (i) { return i.phase !== PRE_QUARTER_PHASE.AFTER; });
  return {
    // N ＝ count > 0 嘅**項數**，唔係全部 count 加埋。
    undoneItemCount: counted.length,
    // 生成之前：生成之後才做的項目有幾項未做（已經生成 ⇒ 0，因為已經計入 undoneItemCount）
    afterGenerationCount: generated ? 0 : undone.length - counted.length,
    generated: generated,
    items: items
  };
}

/**
 * 規格 3.4：名單檢查嘅四條唯讀提示。**唔計入 N。**
 *
 * @param {Object} input 已經讀好嘅資料
 * @param {Object[]} input.assignments 最新版本嘅派工（`{personId}`）
 * @param {Object.<string, Object>} input.peopleById `NameMapping` 索引
 * @param {Object[]} input.roleRows `Roles` 全部列
 * @param {string} input.quarterStartDate 本季開始日 `yyyy-MM-dd`
 * @param {Object.<string, number>} input.eligibleCountByPost 逐崗位合資格人數
 * @returns {Object[]} 每項 `{id, label, count}`
 */
function planPreQuarterPeopleHints_(input) {
  const assignments = input.assignments || [];
  const peopleById = input.peopleById || {};
  const usedIds = {};
  assignments.forEach(function (a) {
    if (a.personId) usedIds[a.personId] = true;
  });
  const usedIdList = Object.keys(usedIds);

  const noEmail = usedIdList.filter(function (id) {
    const p = peopleById[id];
    return !!p && !String(p.email || '').trim();
  }).length;

  const notInNameList = usedIdList.filter(function (id) { return !peopleById[id]; }).length;

  // 第二十六輪批次階段 D3：電郵格式睇落唔對。
  //
  // ⚠️ 呢個同「冇電郵」係兩件唔同嘅事：冇電郵嘅人，系統知道佢收唔到；
  // **格式錯嘅人，系統以為佢收到**——寄出去會靜靜失敗，
  // 而 SendLog 只會記一個技術錯誤，冇人會覺得有問題。
  //
  // ⚠️ 第二十八輪批次階段 C2：**檢查範圍由「本季表上嘅人」改成
  // 「名單上全部在職嘅人」。**
  //
  // Ivan 實測：名單上有一位嘅電郵結尾多咗一個句號，但呢一項報 0。
  // 格式檢查本身係啱嘅（`isPlausibleEmail_()` 捉得到），
  // 問題係**檢查範圍**——嗰位本季啱啱冇被排到，所以完全冇被檢查過。
  //
  // 呢一節嘅框架本來就係「跟人不跟季」（見畫面上嗰句），
  // 而一個打錯咗嘅電郵係一個**同季度無關**嘅資料錯誤：
  // 佢會喺嗰個人下一次被排到嗰陣先靜靜失敗，而嗰陣先發現就太遲。
  //
  // `noEmail` 冇一齊改：嗰一項嘅意思真係「**本季表上**有人會被略過」，
  // 範圍係本季，改咗就變成另一件事。
  const emailCheckIds = (input.allActivePersonIds && input.allActivePersonIds.length > 0)
    ? input.allActivePersonIds : usedIdList;
  const badEmailPeople = emailCheckIds.filter(function (id) {
    const p = peopleById[id];
    const email = p ? String(p.email || '').trim() : '';
    return email !== '' && !isPlausibleEmail_(email);
  }).map(function (id) {
    return { personId: id, nameTC: (peopleById[id] || {}).nameTC || id };
  });

  const R = COLUMNS.ROLES;
  const expiredRoles = (input.roleRows || []).filter(function (row) {
    if (!isTrueValue_(row[R.ACTIVE])) return false;
    const personId = String(row[R.PERSON_ID] || '').trim();
    if (!usedIds[personId]) return false;   // 唔喺表上就唔關本季事
    const to = String(row[R.EFFECTIVE_TO] || '').trim();
    return to !== '' && to < input.quarterStartDate;
  }).length;

  const thinPosts = Object.keys(input.eligibleCountByPost || {}).filter(function (postId) {
    return input.eligibleCountByPost[postId] < 3;
  }).length;

  return [
    { id: 'noEmail', label: '表上有人沒有電郵，正式發出時會略過', count: noEmail },
    {
      id: 'badEmailFormat',
      // 講明範圍係「名單上」而唔係「表上」——兩者喺呢一頁上面同時出現，
      // 唔講清楚嘅話幹事會以為兩項數字應該一致。
      label: '名單上有人的電郵格式看起來不對',
      count: badEmailPeople.length,
      // 逐個列出——只講數字嘅話，幹事要自己喺 89 個人入面搵。
      people: badEmailPeople
    },
    { id: 'notInNameList', label: '表上有名字不在人員名單', count: notInNameList },
    { id: 'expiredRole', label: '有人的堂委／執事身分已過期', count: expiredRoles },
    { id: 'thinEligibility', label: '有崗位的合資格人數少於 3 人', count: thinPosts }
  ];
}

/**
 * 讀試算表，組出 `planPreQuarterChecklist_()`／`planPreQuarterPeopleHints_()`
 * 需要嘅輸入。**純讀取。**
 * @param {string} quarterId 季度 ID
 * @returns {Object}
 */
function buildPreQuarterChecklistInputs_(quarterId) {
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const S = COLUMNS.SPECIAL_SUNDAYS;

  // 第七十五輪批次 CC 組：特別主日關咗 ⇒ 當冇（清單唔列兩項、唔會因 SkipPostIDs 而少計）
  const specialEnabled = isSpecialSundaysEnabled_();
  const specialRows = !specialEnabled ? [] : readOptionalSheetRows_(SHEETS.SPECIAL_SUNDAYS).filter(function (row) {
    return String(row[S.QUARTER_ID] || '').trim() === quarterId;
  });

  // ⚠️ `TranslationRequired` 喺 `SpecialSundays`，**唔喺 `ServiceDates`**
  // （`readServiceDatesNormalized_()` 完全冇呢一欄）。要靠日期夾埋兩張表。
  // 冇對應特別主日嗰啲主日 ⇒ 唔需要翻譯。
  const translationRequiredByDate = {};
  specialRows.forEach(function (row) {
    if (!isTrueValue_(row[S.ACTIVE])) return;
    const d = toDateString_(row[S.SERVICE_DATE], timezone);
    if (d && isTrueValue_(row[S.TRANSLATION_REQUIRED])) translationRequiredByDate[d] = true;
  });

  const serviceDates = readServiceDatesNormalized_(quarterId, timezone).map(function (d) {
    return {
      serviceDate: d.serviceDate,
      translationRequired: translationRequiredByDate[d.serviceDate] === true,
      noAutoPostIds: d.noAutoPostIds || [],
      followChairPostIds: d.followChairPostIds || []
    };
  });

  const postIds = findPreacherTranslationPostIds_();
  // 第九十一輪批次 RA 組：講員／翻譯／獻花以外、每週都要人手填的崗位（Posts.AutoGenerate=FALSE，不是 AS_NEEDED）
  const knownManual = [postIds.preacherPostId, postIds.translationPostId, postIds.flowerPostId].filter(Boolean);
  const posts = readPostsNormalized_();
  // 第一百一十八輪批次 ZB 組：合堂主日留待執事會通知的崗位（這一季有合堂主日才有）
  const combinedPosts = posts.filter(function (p) {
    return serviceDates.some(function (d) { return isCombinedNoAutoPost_(p, d); });
  }).map(function (p) { return { postId: p.postId, postNameTC: p.postNameTC || p.postId }; });
  // 第一百二十二輪批次 DA 組：合堂主日由主席擔任的崗位（已列入上面「留待執事會通知」的不重複）
  const followContext = { rules: readRules_(), posts: posts, serviceDates: serviceDates };
  const combinedFollowPosts = !hasCombinedFollowDates_(followContext) ? [] : posts.map(function (p) {
    return { postId: p.postId, postNameTC: p.postNameTC || p.postId, dates: serviceDates.filter(function (d) {
      return combinedFollowPairFor_(followContext, d, p.postId) && !isCombinedNoAutoPost_(p, d);
    }).map(function (d) { return d.serviceDate; }) };
  }).filter(function (p) { return p.dates.length > 0; });
  const otherManualPosts = posts.filter(function (p) {
    return p.autoGenerate === false && p.frequency !== POST_FREQUENCY.AS_NEEDED && knownManual.indexOf(p.postId) === -1;
  }).map(function (p) { return { postId: p.postId, postNameTC: p.postNameTC || p.postId }; });
  // 第一百一十九輪批次 AE 組：領詩、司琴在合堂主日由合堂安排（和〔預先安排領詩、司琴〕畫面同一個判斷）
  const preAssignIds = readPreAssignPosts_().map(function (p) { return p.postId; });
  const blockedOf = buildPreAssignBlockedLookup_(quarterId, timezone);
  otherManualPosts.forEach(function (p) {
    if (preAssignIds.indexOf(p.postId) === -1) return;
    const dates = serviceDates.map(function (d) { return d.serviceDate; }).filter(function (d) { return blockedOf(d, p.postId) === '合堂'; });
    if (dates.length > 0) p.combinedDates = dates;
  });

  // 「有冇填咗人」：
  // ⚠️ 第七十五輪批次 CD 組（Ivan 決定）：講員／翻譯／獻花一律喺職事表直接填，
  // 所以**照最新職事表工作表計**（`isGridCellFilledByPerson_()` 認佔位文字，唔會把「待填」當人名）。
  // 讀唔到工作表（例如被改名）⇒ 退返資料層（`RosterAssignments`），唔可以當全部未填。
  const versionNo = findLatestVersionNo_(quarterId);
  const filledByDatePost = {};
  const manualPostIds = knownManual.concat(otherManualPosts.concat(combinedPosts, combinedFollowPosts).map(function (p) { return p.postId; }));
  const gridExists = versionNo >= 0 && !!SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName(buildRosterSheetName_(quarterId, versionNo));
  if (gridExists) {
    const onSheet = readGridFilledManualCells_(quarterId, versionNo, manualPostIds, timezone);
    Object.keys(onSheet).forEach(function (key) {
      const parts = key.split('|');
      filledByDatePost[parts[0] + '|' + parts[1]] = true;
    });
  } else if (versionNo >= 0) {
    const A = COLUMNS.ROSTER_ASSIGNMENTS;
    readSheet_(SHEETS.ROSTER_ASSIGNMENTS).forEach(function (row) {
      if (String(row[A.QUARTER_ID] || '').trim() !== quarterId) return;
      if (Number(row[A.VERSION_NO]) !== versionNo) return;
      if (!String(row[A.PERSON_ID] || '').trim()
        && !String(row[A.PERSON_NAME_SNAPSHOT] || '').trim()) return;
      filledByDatePost[toDateString_(row[A.SERVICE_DATE], timezone) + '|' + row[A.POST_ID]] = true;
    });
  } else {
    // 第一百一十九輪批次 AE 組：還未生成 ⇒ 已在〔預先安排領詩、司琴〕填好的主日不算未填（生成時會放入職事表）
    const pre = readPreAssignmentsSafe_(quarterId, timezone);
    Object.keys(pre).forEach(function (k) { filledByDatePost[pre[k].serviceDate + '|' + pre[k].postId] = true; });
  }

  return {
    specialEnabled: specialEnabled,
    specialRows: specialRows,
    serviceDates: serviceDates,
    filledByDatePost: filledByDatePost,
    preacherPostId: postIds.preacherPostId,
    translationPostId: postIds.translationPostId,
    flowerPostId: postIds.flowerPostId,
    otherManualPosts: otherManualPosts,
    combinedPosts: combinedPosts,
    combinedFollowPosts: combinedFollowPosts,
    versionNo: versionNo,
    // 第一百一十二輪批次 UB 組：已經有版本（生成過）？
    generated: versionNo >= 0,
    timezone: timezone
  };
}

/**
 * 供前端呼叫：區二「開季前準備」嘅五項 count ＋ 四條名單提示。**純讀取。**
 * @param {string} quarterId 季度 ID
 * @returns {{undoneItemCount: number, items: Object[], peopleHints: Object[]}}
 */
function apiGetPreQuarterChecklist(quarterId) {
  assertWebAppRequestAllowed_('apiGetPreQuarterChecklist');

  const inputs = buildPreQuarterChecklistInputs_(quarterId);
  const checklist = planPreQuarterChecklist_(inputs);

  let peopleHints = [];
  try {
    peopleHints = planPreQuarterPeopleHints_(buildPreQuarterPeopleHintInputs_(quarterId, inputs));
  } catch (err) {
    // 名單提示唔計入 N，讀失敗唔應該令成個區二冧——但一定要留低痕跡，
    // 唔可以靜靜當成「四項都係 0」（噉樣畫面會顯示「名單全部冇問題」，
    // 就係把「讀唔到」當成「冇事」嗰個 bug class）。
    log_('WARN', 'planPreQuarterPeopleHints_ 失敗，區二名單提示以「無法檢查」顯示：' + err.message);
    peopleHints = [{ id: 'unavailable', label: '名單檢查暫時無法執行（' + err.message + '）', count: -1 }];
  }

  return {
    undoneItemCount: checklist.undoneItemCount,
    afterGenerationCount: checklist.afterGenerationCount,
    generated: checklist.generated,
    items: checklist.items,
    peopleHints: peopleHints
  };
}

/**
 * 組出名單提示需要嘅輸入。分開一個函式係為咗令上面嘅 try/catch 範圍夠窄，
 * 唔會意外吞埋 checklist 本身嘅錯誤。
 * @param {string} quarterId 季度 ID
 * @param {Object} baseInputs `buildPreQuarterChecklistInputs_()` 嘅結果
 * @returns {Object}
 */
function buildPreQuarterPeopleHintInputs_(quarterId, baseInputs) {
  const A = COLUMNS.ROSTER_ASSIGNMENTS;
  const assignments = baseInputs.versionNo < 0 ? [] : readSheet_(SHEETS.ROSTER_ASSIGNMENTS)
    .filter(function (row) {
      return String(row[A.QUARTER_ID] || '').trim() === quarterId
        && Number(row[A.VERSION_NO]) === baseInputs.versionNo;
    })
    .map(function (row) { return { personId: String(row[A.PERSON_ID] || '').trim() }; });

  const peopleById = indexPeopleById_();

  const quarterRow = findQuarter_(quarterId);
  const quarterStartDate = quarterRow
    ? toDateString_(quarterRow[COLUMNS.QUARTERS.START_DATE], baseInputs.timezone) : '';

  const eligibility = readEligibility_();
  const eligibleCountByPost = {};
  // 第八十五輪批次 LC 組：名單上的「堂委」「執事」按季度開始日的現任展開
  const rolesForCount = Object.keys(eligibility.rolesByPost || {}).length > 0
    ? (readRolesForDisplay_(baseInputs.timezone).roles || []) : [];
  Object.keys(eligibility.byPost || {}).concat(Object.keys(eligibility.rolesByPost || {})).forEach(function (postId) {
    eligibleCountByPost[postId] = expandEligibilityOnDate_(eligibility, rolesForCount, postId, quarterStartDate).length;
  });

  // 第二十八輪批次階段 C2：電郵格式檢查要看**全部在職嘅人**，唔止本季表上嗰批。
  // ⚠️ 已停用嘅人唔檢查——佢哋唔會再被排，個電郵冇機會用到，
  // 而報一堆已停用嘅人只會令真正要處理嗰幾個淹沒咗。
  const M = COLUMNS.NAME_MAPPING;
  const allActivePersonIds = readSheet_(SHEETS.NAME_MAPPING)
    .filter(function (row) { return isTrueValue_(row[M.ACTIVE]); })
    .map(function (row) { return String(row[M.PERSON_ID] || '').trim(); })
    .filter(function (id) { return id !== ''; });

  return {
    assignments: assignments,
    peopleById: peopleById,
    allActivePersonIds: allActivePersonIds,
    roleRows: readOptionalSheetRows_(SHEETS.ROLES),
    quarterStartDate: quarterStartDate,
    eligibleCountByPost: eligibleCountByPost
  };
}
