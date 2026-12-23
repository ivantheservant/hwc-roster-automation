/**
 * 第九十三輪批次 TF 組：計次、計時（只量度，結果同以前一樣）。`apiGetDashboardState()` 載入開始時歸零，
 * 完成後把「建 fine-tune context 幾次、共幾秒」放入分段時間。
 */
var FINE_TUNE_CONTEXT_STATS_ = { count: 0, ms: 0, reused: 0 };

/**
 * 第九十五輪批次 VA 組：狀態卡載入（`beginRequestContextMemo_()` 範圍內）同一季度、同一版本號的 context 只建一次，
 * 之後交出深複本（`skipGrid` 的呼叫者拿到的複本 `gridValues`／`gridTypeValues` 是空物件，和以前一樣）。
 * `count` 只計真正建的次數，`reused` 計用記憶的次數。記憶沒有開 ⇒ 每次都建，和以前一樣。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {{skipGrid: boolean}=} opts 見 `buildFineTuneContextCore_()`
 * @returns {Object}
 */
function buildFineTuneContext_(quarterId, versionNo, opts) {
  const memo = REQUEST_CONTEXT_MEMO_;
  const skipGrid = !!(opts && opts.skipGrid);
  const memoKey = quarterId + '|' + typeof versionNo + '|' + versionNo;
  const hit = memo ? memo.contexts[memoKey] : null;
  if (hit && (skipGrid || !hit.skipGrid)) {
    FINE_TUNE_CONTEXT_STATS_.reused++;
    const copy = deepCloneMemoValue_(hit.context);
    if (skipGrid) {
      copy.gridValues = {};
      copy.gridTypeValues = {};
    }
    return copy;
  }
  const startedAt = Date.now();
  try {
    const context = buildFineTuneContextCore_(quarterId, versionNo, opts);
    if (memo) memo.contexts[memoKey] = { skipGrid: skipGrid, context: deepCloneMemoValue_(context) };
    return context;
  } finally {
    FINE_TUNE_CONTEXT_STATS_.count++;
    FINE_TUNE_CONTEXT_STATS_.ms += Date.now() - startedAt;
  }
}

/**
 * 讀取 fine-tune 所需的全部資料：原始版本、grid 現況、規則與名單。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {{skipGrid: boolean}=} opts 第六十七輪批次 AG／AH 組：`skipGrid=true` ⇒ 唔讀 grid 工作表
 *   （`gridValues` 係空物件）。只供**唔會疊加 grid** 嘅唯讀用途（`summariseVersionSendWarnings_()`）。
 * @returns {Object} 供 fine-tune 運算使用的 context
 */
function buildFineTuneContextCore_(quarterId, versionNo, opts) {
  const skipGrid = !!(opts && opts.skipGrid);
  const config = readConfig_();
  const timezone = config[CONFIG_KEYS.SYS_TIMEZONE] || DEFAULTS.TIMEZONE;
  const C = COLUMNS.ROSTER_ASSIGNMENTS;

  const original = readSheet_(SHEETS.ROSTER_ASSIGNMENTS)
    .filter(function (row) {
      return row[C.QUARTER_ID] === quarterId && Number(row[C.VERSION_NO]) === versionNo;
    })
    .map(function (row) {
      return {
        serviceDateId: row[C.SERVICE_DATE_ID],
        serviceDate: toDateString_(row[C.SERVICE_DATE], timezone),
        postId: row[C.POST_ID],
        slotIndex: Number(row[C.SLOT_INDEX]),
        personId: row[C.PERSON_ID],
        personName: row[C.PERSON_NAME_SNAPSHOT],
        assignSource: row[C.ASSIGN_SOURCE],
        // 第二十輪批次階段 A2：人手改動偵測要算出「呢一格本來應該渲染成
        // 咩文字」，而 `classifyGridCell_()` 要睇 `ruleFlags` 先分得出
        // SPECIAL_SKIP／STRUCTURAL_NA／MANUAL_PENDING／GENUINE_GAP。
        // 之前冇帶呢一欄，所以偵測器只可以「由文字反推人名」——
        // 見 `renderExpectedGridText_()` 嘅說明。
        ruleFlags: splitList_(row[C.RULE_FLAGS])
      };
    });

  if (original.length === 0) {
    throw new Error('找不到 ' + quarterId + ' v' + versionNo + ' 的派工紀錄');
  }

  // 第十六輪批次階段 B：身分名單與個人崗位排除。做法同
  // `buildGeneratorContext_()` 完全一致（增補後嘅名單蓋過 `eligibility.byPost`），
  // 確保「生成嗰陣容許嘅安排」同「步驟 3／5 重跑規則檢查」用同一份資料、
  // 同一套增補邏輯——唔會出現生成完全乾淨、一重跑就話違規呢種矛盾。
  const posts = readPostsNormalized_();
  const eligibility = readEligibility_();
  const roleContext = buildRoleContext_(eligibility, posts, timezone);
  eligibility.byPost = roleContext.eligibleByPost;
  const extras = readRuleExtrasContext_();

  return {
    quarterId: quarterId,
    versionNo: versionNo,
    timezone: timezone,
    original: original,
    gridValues: skipGrid ? {} : readGridPersonIds_(quarterId, versionNo, timezone),
    // 第七十五輪批次 CC 組：「類型」欄（每週標題）現況，偵測幹事有冇改（見 WeekTitles.gs）
    gridTypeValues: skipGrid ? {} : readGridTypeColumn_(buildRosterSheetName_(quarterId, versionNo), timezone),
    // （第七十四輪批次 BC 組嘅 `noticeSent` 已經拿走：第七十五輪 CD 組起人手崗位一律偵測。）
    // 第二十輪批次階段 A2：算「呢一格本來應該渲染成咩」要用嘅三樣嘢
    // （顯示標籤、逐崗位 EmptyDisplay、逐日期 ExternalOwner）。
    gridRender: buildGridRenderContext_(quarterId, timezone, posts),
    serviceDates: readServiceDatesNormalized_(quarterId, timezone),
    // 第八十五輪批次 LD 組：特別主日跳過的崗位（人手檢查／補空格的網絡要知道哪些格本來就不設）
    specialByDate: buildSpecialSundayByDate_(readSpecialSundays_(quarterId), timezone),
    posts: posts,
    eligibility: eligibility,
    roles: roleContext.roles,
    personPostExclusions: roleContext.exclusions,
    peopleById: indexPeopleById_(),
    unavailable: readUnavailableNormalized_(timezone),
    rules: readRules_(),
    // 第九十輪批次 QA 組：同日不兼任的崗位（Config SAME_DAY_EXCLUSIVE_POST_IDS）
    sameDayExclusivePostIds: readSameDayExclusivePostIds_(),
    // 第九十輪批次 QB 組：詩班名單用 Posts 哪一行（SEMI_CHOIR_SUNDAY）
    choirGroupPostId: readChoirGroupPostId_(),
    // 第一百零五輪批次 RD 組：影音組合、協唱、詩班獻詩日的例外（同生成器一樣，PostTeams.gs）
    teams: extras.teams,
    backingSingers: extras.backingSingers,
    worshipPostId: extras.worshipPostId,
    choirSundayAllowed: extras.choirSundayAllowed,
    // 第一百一十九輪批次 AB 組：平均分配的強度（和生成用同一組設定）
    scoreWeights: readScoreWeights_(config),
    maxMoves: Number(config[CONFIG_KEYS.FINETUNE_MAX_MOVES]) || DEFAULTS.FINETUNE_MAX_MOVES,
    maxPerQuarterDefault: Number(config[CONFIG_KEYS.DEFAULT_MAX_PER_QUARTER]) || 8,
    // 預設 TRUE（維持原行為：SEMI_HARD 違反一律回報）。讀一次存進 context，
    // 不要放進 findStateViolations_() 內部才讀——那個函式在 proposeMinimalFix_()／
    // findReplacementPerson_() 的候選人迴圈裡會被呼叫很多次，每次都讀一次 Config
    // 會有不必要的額外開銷。
    warnOnSemiHard: getConfig_(CONFIG_KEYS.WARN_ON_SEMI_HARD_BREAK, true) === true
  };
}

/**
 * 讀取 grid 工作表的現況，把每格的姓名解析回 PersonID。
 * 透過第 2 行的機器鍵與第 1 欄的日期定位，姓名以 resolvePersonId_() 精確比對。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {string} timezone 時區
 * @returns {Object.<string, {personId: ?string, text: string}>} 以 "date|postId|slot" 為鍵的現況
 */
function readGridPersonIds_(quarterId, versionNo, timezone) {
  const sheetName = buildRosterSheetName_(quarterId, versionNo);
  // 第九十五輪批次 VA 組：經同一次載入的記憶讀（狀態卡載入時不重讀；其他流程照舊每次讀）
  const info = readGridSheetInfo_(sheetName);
  if (!info.sheet) throw new Error('找不到工作表: ' + sheetName);

  const lastRow = info.lastRow;
  const lastCol = info.lastCol;
  const keys = readGridRangeValues_(info, sheetName, 2, 1, 1, lastCol)[0];
  const values = readGridRangeValues_(info, sheetName, 3, 1, Math.max(0, lastRow - 2), lastCol);

  const result = {};
  values.forEach(function (row) {
    const dateStr = toDateString_(row[0], timezone);
    if (!dateStr) return;
    for (let c = 3; c < keys.length; c++) {
      const key = String(keys[c] || '');
      if (key.indexOf('#') === -1) continue;
      const parts = key.split('#');
      // 這裡只取文字，不做姓名解析：
      // 解析每一格會令未改動的格也重新查一次姓名，遇到同名或別名時會解析到另一個人，
      // 造成派工在版本之間漂移（例如某人的服侍次數莫名其妙變多）。
      result[dateStr + '|' + parts[0] + '|' + parts[1]] = String(row[c] || '').trim();
    }
  });
  return result;
}

/**
 * 組出定位單一格子的鍵。SlotIndex 一律轉成字串，
 * 避免同一格在不同來源分別以數字與文字表示而查不到。
 * @param {string} serviceDate 主日日期
 * @param {string} postId 崗位 ID
 * @param {*} slotIndex 位次
 * @returns {string} 格子鍵
 */
function cellKey_(serviceDate, postId, slotIndex) {
  return serviceDate + '|' + postId + '|' + String(slotIndex);
}

/**
 * 正規化格內文字，供比對是否有人手改動使用。
 * 佔位文字（「待確認」等）與空白一律視為相同。
 * @param {*} text 格內文字
 * @returns {string} 正規化後的文字；代表未派人時回傳空字串
 */
function normalizeCellText_(text) {
  const trimmed = String(text === null || text === undefined ? '' : text).trim();
  if (trimmed === '') return '';
  return GRID_PLACEHOLDER_TEXTS.indexOf(trimmed) === -1 ? trimmed : '';
}

/**
 * 第七十六輪批次 DA 組：人手改動偵測用嘅正規化——除咗 `normalizeCellText_()` 嘅佔位文字，
 * 連 Config 可改嘅顯示標籤（`readGridCellLabels_()`：待填／不設／特殊主日／未能安排）都當空白。
 * @param {*} text 格內文字
 * @param {?Object} labels `context.gridRender.labels`
 * @returns {string}
 */
function normalizeOverlayCellText_(text, labels) {
  const t = normalizeCellText_(text);
  if (!t || !labels) return t;
  return [labels.pending, labels.na, labels.specialSkip, labels.gap].indexOf(t) !== -1 ? '' : t;
}

/**
 * 比對原始版本與 grid 現況，找出人手改動，並檢查改動後的狀態違反了哪些規則。
 * @param {Object} context fine-tune 的資料集
 * @returns {{changes: Object[], violations: Object[], manualState: Object[]}} 分析結果
 */
function analyseManualState_(context) {
  // ⚠️ 第三十輪批次階段 A2：只收一個參數，但傳錯嘢入去嘅後果一樣係
  // 「行到深處先爆一個講唔出原因嘅 TypeError」。
  requireContextArg_('analyseManualState_', 1, context, ['posts', 'serviceDates']);

  const overlay = buildGridOverlayState_(context);
  return {
    changes: overlay.changes,
    unresolved: overlay.unresolved,
    violations: findStateViolations_(overlay.manualState, context),
    manualState: overlay.manualState
  };
}

/**
 * 把 grid 上嘅人手改動疊加喺 `context.original` 之上，得出「目前真正嘅狀態」。
 *
 * 第十九輪批次階段 B：由 `analyseManualState_()` 抽出嚟，因為
 * `resolveAuthoritativeState_()`（`StateSource.gs`）都要用同一套疊加邏輯。
 * **疊加邏輯全專案只可以有呢一份**——第十八輪階段 C 就係因為兩個工具
 * 各自實作同一個收窄邏輯而分岔，唔應該再犯同一個錯。
 *
 * @param {Object} context fine-tune 嘅資料集（要有 `original` 同 `gridValues`）
 * @returns {{changes: Object[], unresolved: Object[], manualState: Object[]}}
 */
function buildGridOverlayState_(context) {
  // ⚠️ 第三十輪批次階段 A2：先認「傳錯咗一個陣列（state）入嚟」呢種形狀。
  // 下面嗰個 `gridRender` 檢查係另一件事（欄位缺失），兩個都要。
  //
  // ⚠️ 必要欄位只列**呢個函式自己真係讀嘅**（`gridValues`／`original`），
  // 唔可以順手寫 `posts`——佢根本冇用到，寫咗就會擋住一啲完全合法嘅
  // 精簡 context，而個錯誤訊息仲會指去一個錯嘅方向。
  requireContextArg_('buildGridOverlayState_', 1, context, ['gridValues', 'original']);

  // 第二十輪批次階段 A2：`gridRender` 冇傳就拋錯，唔可以靜靜咁當佢空。
  //
  // 同第十八輪 `requireRoleContextField_()`、第十九輪
  // `resolveAuthoritativeState_()` 係同一套做法。呢度特別重要：
  // 如果冇咗渲染資料就退回「舊嘅反推做法」，個 bug 會靜靜咁復活，
  // 而且**淨係喺有合堂嘅季度先出現**——最難察覺嗰種。
  // ─────────────────────────────────────────────────────────────────────
  // ⚠️ 第三十五輪批次 A 組：`autoGenerateByPostId` **一樣係必要欄位**。
  // ─────────────────────────────────────────────────────────────────────
  //
  // 唔可以「冇就當全部崗位都係自動排」——噉樣就係把一個「我唔知道」
  // 靜靜當成「係」，而後果就係本輪嗰個 bug 原封不動翻生
  //（講員一填，「儲存並確認」永遠撳唔到）。
  // 呢個正正係本專案 bug class 第 2 條，唔可以喺修佢嘅時候順手種返一個。
  if (!context || !context.gridRender || !context.gridRender.labels
    || !context.gridRender.autoGenerateByPostId) {
    throw new Error(
      '人手改動偵測需要 `context.gridRender`'
      + '（顯示標籤／EmptyDisplay／AutoGenerate／ExternalOwner）。\n\n'
      + '收到的值是：' + (context && context.gridRender === undefined
        ? 'undefined（完全沒有傳）' : JSON.stringify(context && context.gridRender)) + '\n\n'
      + '⚠️ 這個欄位不可以省略。偵測人手改動的方法是「算出這一格本來應該\n'
      + '渲染成甚麼，再跟 grid 實際內容比對」，沒有這份資料就算不出來。\n\n'
      + '如果退回舊的「由 grid 文字反推人名」做法，「特殊主日」、外部負責單位\n'
      + '（英語堂／華語堂）、「待確認」這些「顯示用」文字會全部被當成\n'
      + '「認不出的人手改動」——第二十輪批次就是這樣，只要季度裏有任何合堂，\n'
      + '「把工作表的人手改動寫成新版本」就完全用不到。\n\n'
      + '修正方法：context 從 `buildFineTuneContext_()` 取得的話已經放好這個欄位；\n'
      + '自己組 context（例如測試 fixture）就用 `buildGridRenderContext_()`'
      + '（RosterWriter.gs）產生，不要自己拼。'
    );
  }

  const changes = [];
  const unresolved = [];

  // 第一百零五輪批次 RE 組：工作表上有、上一版沒有的格（例如聖餐襄禮由 4 位改為 5 位之後，舊版本只有 4 格，
  // 新寫的工作表有第 5 欄）——**只要填了字**就照樣當人手改動處理，不可以靜靜忽略。空白的不加（不會多出空格）。
  const extraCells = listGridOnlyFilledCells_(context);

  const manualState = context.original.concat(extraCells).map(function (a) {
    const key = a.serviceDate + '|' + a.postId + '|' + a.slotIndex;
    const gridText = context.gridValues[key];
    const base = {
      serviceDateId: a.serviceDateId,
      serviceDate: a.serviceDate,
      postId: a.postId,
      slotIndex: a.slotIndex
    };

    // grid 沒有這一格（例如崗位是後來加的）：照抄原值
    if (gridText === undefined) {
      return Object.assign({}, base, { personId: a.personId, isManual: false, freeText: originalFreeText_(a) });
    }

    // ─────────────────────────────────────────────────────────────────
    // ⚠️ 第三十五輪批次 A 組：`AutoGenerate = FALSE` 嘅崗位**整格略過**。
    // ─────────────────────────────────────────────────────────────────
    //
    // 講員／翻譯／獻花呢類崗位嘅值**本來就係自由文字**——外請講員
    //（例如外來嘅客席講員）根本唔喺 `NameMapping`，亦都唔應該喺。
    // 佢哋喺 `RosterAssignments` 只有 `PersonNameSnapshot`、冇 `PersonID`。
    //
    // 修正之前，下面嗰段見到「grid 有字、版本記錄解析出空」就當成
    // 一格認唔出嘅人手改動 ⇒ 整批拒絕建立新版本。
    //
    // 現場後果（2027T3）：**任何一季只要幹事填過講員，
    // 就永遠撳唔到「儲存並確認」。** 而填講員係開季前必做嘅事,
    // 即係呢條路喺真實使用上一定會踩到。
    //
    // 呢啲格嘅唯一寫入途徑係「填講員／翻譯／獻花」
    //（`PreacherTranslationFill.gs`，佢會同時寫長表同 grid），
    // **唔係 grid 人手改動**。所以佢哋唔應該參與人手改動偵測，
    // 亦都唔應該攞去 `NameMapping` 解析。
    //
    // ⚠️ 判斷由 `Posts` 嘅 `AutoGenerate` 讀出嚟，**唔用崗位 ID 白名單**
    // ——崗位會增減，寫死 ID 會喺下一次加崗位嗰陣再爆一次。
    //
    // ⚠️ 第七十四輪批次 BC 組：**呢個「整格略過」收窄咗**——只略過「grid 同版本紀錄一致」嗰啲格，
    // 而唔係永遠略過。原因：已通知過人嘅版本（正式發出／改動後重發）用〔填講員／翻譯／獻花〕填格，
    // 現在只寫 grid 工作表、**唔改 `RosterAssignments`**（見 `PreacherTranslationFill.gs`），
    // 要撳〔儲存及寄出〕先成為新一版。如果呢類崗位仍然永遠略過，grid 上嗰一格改動就偵測唔到——
    // 第七十三輪 K1 嘅「沒有偵測到任何改動」。
    // 一致（未通知過人嘅版本：填格工具同時寫長表同 grid）⇒ 下面「渲染再比對」自然相等，
    // 照舊唔算改動、唔做名字解析；有差異先當人手改動。人名認唔到（外請講員等自由文字）**唔算**
    // 「認不出」（`unresolved`），因為呢類崗位本來就容許自由文字。
    const isManualPost = context.gridRender.autoGenerateByPostId[a.postId] === false;
    // ⚠️ 第七十五輪批次 CD 組（Ivan 決定）：〔填講員／翻譯／獻花〕拿走，呢類崗位**一律喺職事表直接填**，
    // 所以**任何階段**嘅改動都要偵測到（第七十四輪 BC 組「只有已通知過人嘅版本先偵測」嘅限制拿走）。
    // 名字喺 NameMapping ⇒ 連 PersonID；唔喺（外請講員等）⇒ 照收自由文字，唔算「認不出」（見下面）。

    // ── 第二十輪批次階段 A2：比對方向由「反推」改成「渲染再比對」 ──
    //
    // 舊做法係比 `gridText` 同 `a.personName`。噉樣嘅話，任何**唔係人名
    // 嘅顯示文字**都會同空白嘅 personName 唔同，於是被當成人手改動：
    // 「特殊主日」、「英語堂」（ExternalOwner）、「⚠ 未能安排」……
    //
    // 實測（2026T4）：2026-10-04 合堂，領詩／司琴顯示「特殊主日」，
    // 令偵測器報 3 格（真改動 1 格 ＋ 誤報 2 格），而且因為嗰兩格
    // 「認唔出」而整批拒絕建立新版本——**有合堂嘅季度就完全用唔到**。
    //
    // 新做法：由 `RosterAssignments` 算出「呢一格本來應該渲染成咩」
    // （`renderExpectedGridText_()`，重用寫 grid 嗰段程式碼），
    // 同 grid 實際內容比對。相等就唔係人手改動。
    // 「特殊主日」對「特殊主日」自然相等，唔需要任何白名單。
    // ⚠️ 第七十六輪批次 DA 組：Config 嘅四個顯示標籤（待填／不設／特殊主日／未能安排）都當空白，
    // 兩邊一齊咁比。否則〔用這一版作起點〕寫返一格「（待填）」落去，就會被當成一個叫「（待填）」嘅名。
    const normalizedGrid = normalizeOverlayCellText_(gridText, context.gridRender.labels);
    const expectedText = renderExpectedGridText_(
      a, a.postId, a.serviceDate, context.gridRender);
    if (normalizedGrid === normalizeOverlayCellText_(expectedText, context.gridRender.labels)) {
      return Object.assign({}, base, { personId: a.personId, isManual: false, freeText: originalFreeText_(a) });
    }

    // 到這裡才是真正的人手改動
    const resolvedId = normalizedGrid === '' ? '' : (resolvePersonId_(normalizedGrid) || '');

    // 第二道防線：解析到嘅人同原本一樣 ⇒ 實際上冇改到嘢。
    //
    // 用途：幹事重新打咗同一個人（或者佢嘅別名），或者將來多咗一種
    // 顯示文字而上面嘅渲染比對漏咗——只要最終派工一樣，就唔應該騷擾
    // 幹事、更加唔應該擋住建立新版本。
    //
    // ⚠️ **一定要要求 `resolvedId` 非空**。如果寫成
    // `resolvedId === (a.personId || '')`，噉一個空格入面打錯字
    // （解析唔到 ⇒ `resolvedId = ''`，而原本亦係 `''`）就會**靜靜咁
    // 被當成「冇改動」**，幹事打咗嘅嘢憑空消失而且冇任何提示。
    // 呢個正正就係第十八輪嗰個 bug class（缺失被當成有意義嘅值），
    // 唔可以喺修另一個 bug 嘅時候順手種返一個。
    if (resolvedId && resolvedId === a.personId) {
      return Object.assign({}, base, { personId: a.personId, isManual: false, freeText: originalFreeText_(a) });
    }
    // 空白對空白亦都唔係改動（例如佔位文字被刪走，最終一樣係冇人）
    // ⚠️ 第七十六輪批次 DA 組：「原本係空」要睇 PersonID **同埋名字**。外請講員、名單以外嘅名、
    // 臨時幫手都只有名字冇 PersonID——淨睇 `personId` 嘅話，幹事清空嗰格會被當成「冇改動」，
    // 儲存之後個名「回魂」（第七十五輪回歸 R8：以第 0 版作起點，第 2 版仍有外請講員）。
    if (normalizedGrid === '' && !a.personId && !originalFreeText_(a)) {
      return Object.assign({}, base, { personId: '', isManual: false });
    }

    if (normalizedGrid !== '' && !resolvedId && !isManualPost) {
      unresolved.push(Object.assign({}, base, {
        text: normalizedGrid,
        // 階段 C1：訊息要講得出「本來應該係咩」，幹事先知道自己改壞咗乜
        expectedText: expectedText,
        originalName: a.personName || ''
      }));
    }

    changes.push(Object.assign({}, base, {
      originalPersonId: a.personId,
      originalName: a.personName || '',
      manualPersonId: resolvedId,
      manualText: normalizedGrid
    }));

    return Object.assign({}, base, { personId: resolvedId, isManual: true, freeText: resolvedId ? '' : normalizedGrid });
  });

  return { changes: changes, unresolved: unresolved, manualState: manualState };
}

/**
 * 第一百零五輪批次 RE 組：工作表上填了字、但上一版（`context.original`）沒有那一格的格。
 * 只收已知崗位、已知日子、序號不超過現時 `SlotCount` 的格；當作「上一版是空白」交給同一套疊加邏輯。
 * @param {Object} context fine-tune 的資料集（要有 `original`、`gridValues`、`gridRender`）
 * @returns {Object[]} 形狀同 `context.original` 一項（personId、personName 空白）
 */
function listGridOnlyFilledCells_(context) {
  const known = {};
  (context.original || []).forEach(function (a) { known[a.serviceDate + '|' + a.postId + '|' + a.slotIndex] = true; });
  const dateIdByDate = {};
  (context.serviceDates || []).forEach(function (d) { dateIdByDate[d.serviceDate] = d.serviceDateId; });
  const slotCountByPostId = {};
  (context.posts || []).forEach(function (p) { slotCountByPostId[p.postId] = Number(p.slotCount) || 1; });
  const out = [];
  Object.keys(context.gridValues || {}).forEach(function (key) {
    if (known[key]) return;
    const parts = key.split('|');
    const slotIndex = Number(parts[2]);
    if (parts.length !== 3 || !Object.prototype.hasOwnProperty.call(dateIdByDate, parts[0])
      || !slotCountByPostId[parts[1]] || !(slotIndex >= 1 && slotIndex <= slotCountByPostId[parts[1]])) return;
    if (normalizeOverlayCellText_(context.gridValues[key], context.gridRender.labels) === '') return;
    out.push({ serviceDateId: dateIdByDate[parts[0]], serviceDate: parts[0], postId: parts[1], slotIndex: slotIndex,
      personId: '', personName: '', assignSource: '', ruleFlags: [] });
  });
  return out;
}

/**
 * 第七十五輪批次 CE 組：版本紀錄嗰格冇 PersonID 但有名（外請講員、臨時幫手）⇒ 嗰個名。
 * 狀態入面帶住佢（`freeText`），「空格」先唔會把一格有名嘅格當成冇人。
 * @param {Object} a `context.original` 一項
 * @returns {string}
 */
function originalFreeText_(a) {
  if (!a || a.personId) return '';
  return String(a.personName || '').trim();
}

/**
 * 第一百零四輪批次 PB 組：這一格是否**由上一版原封不動帶過來**（上一版已經有、同一個人、今次不是系統試放）。
 *
 * 現場（週報測試季度）：領詩、司琴以前 `AutoGenerate=TRUE`，舊版本那些格是系統排（`AssignSource=AUTO`）；
 * 第九十八輪起兩個崗位改為人手（`AutoGenerate=FALSE`）⇒ 之後每次儲存都報「這個崗位不由系統排，要你自己填」
 * （`HARD_NO_AUTO_PREACHER`），幹事要逐格放行。
 *
 * 原則：**系統在這一次生成或調整中新放入的人**仍然要報（fine-tune 不可以自己為人手崗位選人）——
 * 試放的格 `assignSource = FINE_TUNED`（`substituteCell_()`），換了人的格同上一版不同，兩種都不算「帶過來」。
 * 只用在 `NO_AUTO_GENERATE` 這一條；其他規則照舊查。
 *
 * @param {Object} cell 派工狀態一格
 * @param {?Object} original 上一版同一格（`context.original`）；沒有 ⇒ null
 * @returns {boolean}
 */
function isCarriedOverFromBase_(cell, original) {
  if (!cell || !original || !cell.personId) return false;
  if (cell.assignSource === ASSIGN_SOURCE.FINE_TUNED) return false;
  return String(original.personId || '') === String(cell.personId);
}

/**
 * 檢查一份派工狀態違反了哪些規則。只檢查 RuleSettings 中 Enabled=TRUE 的規則，
 * 且只回報 HARD 與 SEMI_HARD 級別（SOFT 屬於偏好，不算「被破壞」）。
 * @param {Object[]} state 派工狀態陣列
 * @param {Object} context fine-tune 的資料集
 * @returns {Object[]} 違規清單，每項含定位資訊與 ruleId
 */
function findStateViolations_(state, context) {
  // ⚠️ 第三十輪批次階段 A2：參數次序防線。**唔會自動糾正**——見 ArgShape.gs。
  requireStateArg_('findStateViolations_', 1, state, 'context');
  requireContextArg_('findStateViolations_', 2, context, ['posts', 'serviceDates', 'rules']);

  const violations = [];
  const rules = context.rules;
  const postById = {};
  context.posts.forEach(function (p) { postById[p.postId] = p; });
  const dateInfo = {};
  context.serviceDates.forEach(function (d) { dateInfo[d.serviceDate] = d; });
  const orderedDates = context.serviceDates.map(function (d) { return d.serviceDate; });

  const byDatePost = {};
  const quarterCount = {};
  state.forEach(function (s) {
    if (!s.personId) return;
    if (!byDatePost[s.serviceDate]) byDatePost[s.serviceDate] = {};
    if (!byDatePost[s.serviceDate][s.postId]) byDatePost[s.serviceDate][s.postId] = [];
    byDatePost[s.serviceDate][s.postId].push(s);
    quarterCount[s.personId] = (quarterCount[s.personId] || 0) + 1;
  });

  // ⚠️ 第六十三輪批次 K 組：每一格嘅來源（系統排定定人手放）。
  // 只有 `NO_AUTO_GENERATE` 用到，所以上一版嘅索引**要用先整**——
  // 呢個函式喺搵替補嘅迴圈入面會被叫好多次。
  //
  // 次序：
  //   1. 格本身帶住 `assignSource` ⇒ 用佢（搵替補試放嘅格係 `FINE_TUNED`）
  //   2. `isManual` ⇒ 幹事喺 grid 改嘅
  //   3. 同上一版**同一個人** ⇒ 搬上一版嘅來源
  //   4. 其餘 ⇒ 唔知（`isNoAutoGenerateViolation_()` 當系統排，即舊行為）
  let originalByKey = null;
  // 上一版（context.original）同一格；沒有上一版 ⇒ null
  const originalOf = function (cell) {
    if (!Array.isArray(context.original)) return null;
    if (!originalByKey) {
      originalByKey = {};
      context.original.forEach(function (a) {
        originalByKey[cellKey_(a.serviceDate, a.postId, a.slotIndex)] = a;
      });
    }
    return originalByKey[cellKey_(cell.serviceDate, cell.postId, cell.slotIndex)] || null;
  };
  const sourceOf = function (cell) {
    if (cell.assignSource) return cell.assignSource;
    if (cell.isManual) return ASSIGN_SOURCE.MANUAL;
    if (!Array.isArray(context.original)) return null;
    const o = originalOf(cell);
    // ⚠️ 換咗人就唔可以搬上一版嘅來源——上一版係人手填，唔等於今次都係
    if (o && o.personId === cell.personId) return o.assignSource || null;
    return null;
  };

  // 第一百二十二輪批次 DA 組：合堂主日由當日主席做的格（CombinedFollowChair.gs）
  const followOf = followChairLookup_(state, context);
  const isByChair = function (cell) { return isFollowChairPerson_(followOf(cell), cell.personId); };

  const add = function (cell, ruleId, reason) {
    const rule = rules[ruleId] || {};
    violations.push({
      serviceDateId: cell.serviceDateId,
      serviceDate: cell.serviceDate,
      postId: cell.postId,
      slotIndex: cell.slotIndex,
      personId: cell.personId,
      isManual: cell.isManual,
      ruleId: ruleId,
      // 第十六輪批次階段 B：同 `makeViolation_()`（Generator.gs）一樣，
      // RuleSettings 冇對應一列時查 `RULE_DEFAULT_LEVELS`。兩處必須一致，
      // 否則同一條規則喺生成同重跑檢查會被當成兩個唔同級別。
      severity: String(rule[COLUMNS.RULE_SETTINGS.LEVEL]
        || RULE_DEFAULT_LEVELS[ruleId] || RULE_LEVELS.SOFT).toUpperCase(),
      reason: reason
    });
  };

  state.forEach(function (cell) {
    if (!cell.personId) return;
    const post = postById[cell.postId];

    // 第七十三輪批次 BB 組：人手填嘅崗位（AutoGenerate=FALSE）唔查名單——見 `isEligibilityCheckedPost_()`
    // 第一百二十二輪批次 DA 組：合堂主日由當日主席做的讀經，不用在名單上
    if (isRuleEnabled_(rules, RULE_IDS.ELIGIBILITY) && isEligibilityCheckedPost_(post) && !isByChair(cell)) {
      const pool = context.eligibility.byPost[cell.postId] || [];
      if (pool.indexOf(cell.personId) === -1) {
        // 第七十輪批次 AY 組：畫面文字唔用內部表名
        add(cell, RULE_IDS.ELIGIBILITY, '不在這個崗位的名單上');
      } else {
        // 第八十五輪批次 LC 組：只經「堂委」「執事」取得資格 ⇒ 那一日要仍然是那個身分
        const roleFailure = eligibilityRoleTokenFailure_(context, cell.postId, cell.personId, cell.serviceDate);
        if (roleFailure) add(cell, RULE_IDS.ELIGIBILITY, roleFailure);
      }
    }
    if (isRuleEnabled_(rules, RULE_IDS.UNAVAILABLE)
        && isPersonUnavailable_(cell.personId, cell.serviceDate, cell.postId, context.unavailable)) {
      add(cell, RULE_IDS.UNAVAILABLE, '該日已表明不能服侍');
    }
    // 第九十輪批次 QB 組：詩班獻詩的主日，詩班名單上的人盡量不擔任崗位（準硬規則）
    if (isChoirSundayConflict_(context, cell.personId, !!(dateInfo[cell.serviceDate] || {}).choirSinging, cell.serviceDate,
      choirCheckPostId_(followOf(cell), cell.personId, cell.postId))) {
      const choirPerson = (context.peopleById || {})[cell.personId];
      add(cell, RULE_IDS.CHOIR_SUNDAY, buildChoirSundayReason_(choirPerson ? choirPerson.nameTC : cell.personId, cell.serviceDate));
    }
    if (post && post.frequency === POST_FREQUENCY.FIRST_SUNDAY && isRuleEnabled_(rules, RULE_IDS.COMMUNION_FIRST_SUNDAY)) {
      const info = dateInfo[cell.serviceDate];
      if (info && !info.isFirstSundayOfMonth) {
        add(cell, RULE_IDS.COMMUNION_FIRST_SUNDAY, '出現在非每月第一主日');
      }
    }
    // ⚠️ 第六十三輪批次 K 組：人手填嘅講員／翻譯／獻花**唔係**違反。
    // 判斷只有一份——見 `isNoAutoGenerateViolation_()`（Generator.gs）。
    // 第一百零四輪批次 PB 組：由上一版原封不動帶過來的格（見 `isCarriedOverFromBase_()`）不報——
    // 崗位後來才改為人手（AutoGenerate=FALSE），舊版本由系統排的格不是「這一次系統排」。
    if (isRuleEnabled_(rules, RULE_IDS.NO_AUTO_GENERATE)
        && isNoAutoGenerateViolation_(post, sourceOf(cell))
        && !isCarriedOverFromBase_(cell, originalOf(cell))) {
      add(cell, RULE_IDS.NO_AUTO_GENERATE, '這個崗位由人手填寫，不應該由系統安排');
    }

    // ---- 第十六輪批次階段 B：教會新規則 1／2（身分限制）----
    // 呢條係本輪最需要涵蓋到重跑檢查嘅規則：幹事可以喺 grid 直接打一個名，
    // 生成器管唔到，所以只有呢度（步驟 3／5 重跑）同 Verify.gs 捉得到。
    if (post && isRuleEnabledAllowingDefault_(rules, RULE_IDS.ROLE_REQUIRED)) {
      const required = requiredRolesOfPost_(post);
      // 第十八輪批次階段 A2：`undefined` 一律拋錯，唔可以當成空陣列
      if (required.length > 0
          && !personHasAnyRoleOn_(
            requireRoleContextField_(context, 'roles', 'findStateViolations_'),
            cell.personId, required, cell.serviceDate)) {
        // 第十七輪批次階段 D1：訊息由 Roles.gs 嘅共用函式產生，四處一致
        add(cell, RULE_IDS.ROLE_REQUIRED,
          buildRoleRequiredReason_(post, required, cell.serviceDate));
      }
    }

    // ---- 第十六輪批次階段 B：教會新規則 3（個別人士的崗位限制）----
    if (post && isRuleEnabledAllowingDefault_(rules, RULE_IDS.PERSON_POST_EXCLUDED)) {
      const exclusion = findActivePersonPostExclusion_(
        requireRoleContextField_(context, 'personPostExclusions', 'findStateViolations_'),
        cell.personId, cell.postId, cell.serviceDate);
      if (exclusion) {
        add(cell, RULE_IDS.PERSON_POST_EXCLUDED,
          buildPersonPostExcludedReason_(post, exclusion));
      }
    }
  });

  // 第八十五輪批次 LD 組：每人每季在某崗位的上限（Posts.MaxPerPersonPerQuarter）。
  // 按日期次序數，超出上限的那幾格（第 N+1 次起）逐格報。
  {
    const orderOf = {};
    orderedDates.forEach(function (d, i) { orderOf[d] = i; });
    const byPersonPost = {};
    state.forEach(function (cell) {
      if (!cell.personId) return;
      const k = cell.personId + '|' + cell.postId;
      if (!byPersonPost[k]) byPersonPost[k] = [];
      byPersonPost[k].push(cell);
    });
    Object.keys(byPersonPost).forEach(function (k) {
      const cells = byPersonPost[k];
      const post = postById[cells[0].postId];
      const limit = postMaxPerPersonOf_(rules, post);
      if (limit === null || cells.length <= limit) return;
      cells.slice().sort(function (a, b) {
        return ((orderOf[a.serviceDate] || 0) - (orderOf[b.serviceDate] || 0)) || (a.slotIndex - b.slotIndex);
      }).slice(limit).forEach(function (cell) {
        add(cell, RULE_IDS.POST_MAX_PER_PERSON, buildPostMaxPerPersonReason_(post, cells.length, limit));
      });
    });
  }

  // 第九十輪批次 QA 組：同日不兼任（領詩、司琴）——違反掛在那個人當日**其他崗位**的格（錨那一格不掛），
  // 所以〔請系統幫我調整〕會保留人手填的領詩／司琴，改另一格。見 SameDayExclusive.gs。
  // `context.sameDayExclusivePostIds` 由 `buildFineTuneContext_()` 放入；自組的 context（測試）沒有 ⇒ 不檢查。
  if (isSameDayExclusiveActive_(rules, context.sameDayExclusivePostIds)) {
    findSameDayExclusiveConflicts_(state, context.sameDayExclusivePostIds, context.posts).forEach(function (x) {
      const person = (context.peopleById || {})[x.cell.personId];
      const anchorPost = postById[x.anchor.postId];
      const cellPost = postById[x.cell.postId];
      add(x.cell, RULE_IDS.SAME_DAY_EXCLUSIVE, buildSameDayExclusiveReason_(
        person ? person.nameTC : x.cell.personId, x.cell.serviceDate,
        anchorPost ? anchorPost.postNameTC : x.anchor.postId, cellPost ? cellPost.postNameTC : x.cell.postId));
    });
  }

  // 第一百零五輪批次 RD 組：影音組合（組合週以外）、協唱。context 沒有 teams／backingSingers（自組的 context）⇒ 不檢查。
  findTeamAndSingerConflicts_(state, context).forEach(function (x) { add(x.cell, x.ruleId, x.reason); });

  // 第一百一十八輪批次 ZA 組：報告跟主席——違反掛在報告那一格（AnnounceChair.gs）
  findAnnounceChairConflicts_(state, context).forEach(function (x) { add(x.cell, x.ruleId, x.reason); });

  // 第一百二十二輪批次 DA 組：合堂主日跟主席——違反掛在讀經那一格
  findCombinedFollowChairConflicts_(state, context).forEach(function (x) { add(x.cell, x.ruleId, x.reason); });

  // 次數上限每人只回報一次，掛在該人最後一個主日的格上。
  // 若放在逐格迴圈內，一個做了 9 次的人會產生 9 項違規，把提案清單淹沒。
  if (isRuleEnabled_(rules, RULE_IDS.MAX_PER_QUARTER)) {
    const dateOrder = {};
    orderedDates.forEach(function (d, i) { dateOrder[d] = i; });

    const lastCellByPerson = {};
    state.forEach(function (cell) {
      // 第一百二十二輪批次 DA 組：跟主席的格不可以單獨換人，所以不掛在那一格（主席那一格仍然在）
      if (!cell.personId || isByChair(cell)) return;
      const current = lastCellByPerson[cell.personId];
      if (!current || (dateOrder[cell.serviceDate] || 0) >= (dateOrder[current.serviceDate] || 0)) {
        lastCellByPerson[cell.personId] = cell;
      }
    });

    Object.keys(lastCellByPerson).forEach(function (personId) {
      const limit = resolveAssignmentLimit_(personId, context);
      const used = quarterCount[personId] || 0;
      if (used > limit) {
        add(lastCellByPerson[personId], RULE_IDS.MAX_PER_QUARTER,
          '本季共 ' + used + ' 次，超過上限 ' + limit);
      }
    });
  }

  // 同週同崗位重複
  if (isRuleEnabled_(rules, RULE_IDS.DISTINCT_SLOT)) {
    Object.keys(byDatePost).forEach(function (dateStr) {
      Object.keys(byDatePost[dateStr]).forEach(function (postId) {
        const post = postById[postId];
        if (!post || !post.distinctWithinPost) return;
        const seen = {};
        byDatePost[dateStr][postId].forEach(function (cell) {
          if (seen[cell.personId]) {
            add(cell, RULE_IDS.DISTINCT_SLOT, '同週同崗位重複派了同一人');
          }
          seen[cell.personId] = true;
        });
      });
    });
  }

  // 連續兩週同一人
  if (isRuleEnabled_(rules, RULE_IDS.NO_CONSECUTIVE)) {
    for (let i = 1; i < orderedDates.length; i++) {
      const prevDate = orderedDates[i - 1];
      const curDate = orderedDates[i];
      const prevPosts = byDatePost[prevDate] || {};
      const curPosts = byDatePost[curDate] || {};
      Object.keys(curPosts).forEach(function (postId) {
        const post = postById[postId];
        if (!post || post.allowConsecutive === ALLOW_CONSECUTIVE.ALLOW) return;
        const prevPeople = (prevPosts[postId] || []).map(function (c) { return c.personId; });
        curPosts[postId].forEach(function (cell) {
          // 第一百二十二輪批次 DA 組：其中一週是合堂主日由主席做 ⇒ 不算連續
          if (prevPeople.indexOf(cell.personId) !== -1 && !isByChair(cell)
              && !isByChair({ serviceDate: prevDate, postId: postId, personId: cell.personId })) {
            add(cell, RULE_IDS.NO_CONSECUTIVE, '上一週同崗位已是此人');
          }
        });
      });
    }
  }

  // HARD 一律回報；SEMI_HARD 預設也回報，可用 Config 的 WARN_ON_SEMI_HARD_BREAK=FALSE
  // 關閉（context.warnOnSemiHard，見 buildFineTuneContext_()）。另有白名單的 SOFT
  // 規則固定回報，不受這個開關影響，它們的 severity 維持 SOFT，不會被當成硬規則違反。
  return violations.filter(function (v) {
    if (v.severity === RULE_LEVELS.HARD) return true;
    if (v.severity === RULE_LEVELS.SEMI_HARD && context.warnOnSemiHard) return true;
    return FINETUNE_REPORTED_SOFT_RULES.indexOf(v.ruleId) !== -1;
  });
}

/**
 * 針對被破壞的規則計算最小改動方案，最多提出 Config 的 FINETUNE_MAX_MOVES 個建議。
 * 優先改動「非人手改過」的格，以尊重幹事的意圖；
 * 若違規格本身就是人手改動，才回頭建議改該格。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @returns {{batchId: string, proposals: Object[], changes: Object[], violations: Object[]}} 建議方案
 */
function proposeMinimalFix_(quarterId, versionNo) {
  const context = buildFineTuneContext_(quarterId, versionNo);
  const analysis = analyseManualState_(context);
  const batchId = 'FT-' + quarterId + '-v' + versionNo + '-'
    + compactTimestamp_();

  // 以 BaseVersion 的派工作為 OriginalPersonID 的來源。
  // key 一律經 cellKey_() 產生，避免 SlotIndex 有時是數字有時是文字而查不到。
  const originalByKey = {};
  context.original.forEach(function (a) {
    originalByKey[cellKey_(a.serviceDate, a.postId, a.slotIndex)] = a;
  });

  const proposals = [];
  const unfixable = [];
  const handled = {};

  // 循序處理：每產生一項建議就把它視為已生效，再據此計算下一項。
  // 否則逐項獨立計算會出現「兩項提案都建議同一人」而製造出新的連續兩週違反。
  let workingState = analysis.manualState;

  while (proposals.length < context.maxMoves) {
    const violations = findStateViolations_(workingState, context);
    const violation = violations.filter(function (v) {
      return !handled[cellKey_(v.serviceDate, v.postId, v.slotIndex)];
    })[0];
    if (!violation) break;

    const key = cellKey_(violation.serviceDate, violation.postId, violation.slotIndex);
    handled[key] = true;

    // 第九十輪批次 QA 組：同日兼任而這一格亦是人手填的崗位 ⇒ 不改（同 SuggestionSheet.gs）
    const replacement = isManualOnlyRuleViolation_(violation, context.posts)
      ? { personId: '', reason: manualOnlyRuleNote_(violation) }
      : findReplacementPerson_(violation, workingState, context);
    const original = originalByKey[key] || {};
    if (!original.personId) {
      log_('WARN', 'proposeMinimalFix_: 找不到 ' + key + ' 在 v' + versionNo
        + ' 的原始派工，OriginalPersonID 會留空，該行不能使用 REVERT_ORIGINAL');
    }

    const post = findPostById_(context.posts, violation.postId);
    proposals.push({
      batchId: batchId,
      quarterId: quarterId,
      baseVersionNo: versionNo,
      serviceDateId: violation.serviceDateId,
      serviceDate: violation.serviceDate,
      postId: violation.postId,
      postNameTC: post ? post.postNameTC : violation.postId,
      slotIndex: violation.slotIndex,
      slotCount: post ? post.slotCount : 1,
      severityLevel: violation.severity,
      suggestedName: replacement.personId
        ? nameOfPersonId_(context, replacement.personId) : '',
      manualName: nameOfPersonId_(context, violation.personId),
      originalPersonId: original.personId || '',
      manualPersonId: violation.personId,
      suggestedPersonId: replacement.personId,
      brokenRuleId: violation.ruleId,
      severity: violation.severity,
      // 第九十一輪批次 RB 組：違規原因本身以「。」結尾，直接接「；」會變成「。；」
      reason: joinReasonParts_([violation.reason, replacement.reason])
    });

    if (replacement.personId) {
      // 把這項建議套進工作狀態，令下一項建議看得見它的影響
      workingState = substituteCell_(workingState, key, replacement.personId);
      // 第一百一十八輪批次 ZA 組：換主席要連報告（第一百二十二輪：及合堂主日的讀經）一併換——緊接着列出，要一起接受或一起拒絕
      (replacement.pairs || []).forEach(function (pr) {
        const pairPost = findPostById_(context.posts, pr.postId);
        const pairOriginal = originalByKey[pr.key] || {};
        proposals.push({
          batchId: batchId, quarterId: quarterId, baseVersionNo: versionNo,
          serviceDateId: pr.serviceDateId, serviceDate: pr.serviceDate, postId: pr.postId,
          postNameTC: pairPost ? pairPost.postNameTC : pr.postId, slotIndex: pr.slotIndex,
          slotCount: pairPost ? pairPost.slotCount : 1,
          severityLevel: violation.severity,
          suggestedName: nameOfPersonId_(context, pr.personId), manualName: nameOfPersonId_(context, pr.fromPersonId),
          originalPersonId: pairOriginal.personId || '', manualPersonId: pr.fromPersonId, suggestedPersonId: pr.personId,
          brokenRuleId: pr.ruleId, severity: violation.severity, reason: pr.reason
        });
        workingState = substituteCell_(workingState, pr.key, pr.personId);
      });
    } else {
      unfixable.push({
        serviceDate: violation.serviceDate,
        postId: violation.postId,
        slotIndex: violation.slotIndex,
        ruleId: violation.ruleId,
        reason: replacement.reason
      });
    }
  }

  return {
    batchId: batchId,
    proposals: proposals,
    unfixable: unfixable,
    changes: analysis.changes,
    unresolved: analysis.unresolved,
    violations: analysis.violations
  };
}

/**
 * 依 PostID 在崗位清單中尋找崗位。
 * @param {Object[]} posts 崗位清單
 * @param {string} postId 崗位 ID
 * @returns {?Object} 崗位資料；找不到時回傳 null
 */
function findPostById_(posts, postId) {
  for (let i = 0; i < posts.length; i++) {
    if (posts[i].postId === postId) return posts[i];
  }
  return null;
}

/**
 * 依 PersonID 取得中文姓名，供提案清單顯示。
 * @param {Object} context fine-tune 的資料集
 * @param {string} personId 對象的 PersonID
 * @returns {string} 中文姓名；查不到時回傳 PersonID 或「（空白）」
 */
function nameOfPersonId_(context, personId) {
  if (!personId) return '（空白）';
  const person = context.peopleById[personId];
  return person ? person.nameTC : personId;
}

/**
 * 統計某批次各種 Decision 的數量，供「套用決定」在執行前檢查有無未決定的行。
 * @param {string} batchId 批次 ID
 * @returns {{total: number, pending: number, byDecision: Object.<string, number>}} 統計結果
 */
function summariseBatchDecisions_(batchId) {
  const C = COLUMNS.FINE_TUNE_PROPOSALS;
  const rows = readSheet_(SHEETS.FINE_TUNE_PROPOSALS).filter(function (row) {
    return row[C.BATCH_ID] === batchId;
  });

  const byDecision = {};
  let pending = 0;
  rows.forEach(function (row) {
    const decision = String(row[C.DECISION] || '').trim().toUpperCase() || FINETUNE_DECISION.PENDING;
    byDecision[decision] = (byDecision[decision] || 0) + 1;
    if (decision === FINETUNE_DECISION.PENDING) pending++;
  });

  return { total: rows.length, pending: pending, byDecision: byDecision };
}

/**
 * 回傳一份把指定格換成另一人的新狀態陣列，原陣列不受影響。
 * @param {Object[]} state 目前的派工狀態
 * @param {string} key 要替換的格子鍵（cellKey_ 產生）
 * @param {string} personId 新的 PersonID
 * @returns {Object[]} 新的狀態陣列
 */
function substituteCell_(state, key, personId) {
  return state.map(function (s) {
    if (cellKey_(s.serviceDate, s.postId, s.slotIndex) !== key) return s;
    return {
      serviceDateId: s.serviceDateId,
      serviceDate: s.serviceDate,
      postId: s.postId,
      slotIndex: s.slotIndex,
      personId: personId,
      isManual: s.isManual,
      // ⚠️ 第六十三輪批次 K 組：呢個人係**系統揀**嘅（搵替補／提案）。
      // 唔寫明嘅話，`findStateViolations_()` 會搬上一版嘅來源——
      // 上一版係人手填嘅講員，就會當成人手，然後系統自己建議一個講員。
      assignSource: ASSIGN_SOURCE.FINE_TUNED
    };
  });
}

/**
 * 為違規的格子尋找替代人選：在該崗位的合資格名單中，
 * 找一位不會造成任何 HARD／SEMI_HARD 違規的人。
 * @param {Object} violation 違規紀錄
 * 第一百一十八輪批次 ZA 組：換主席會令報告違反「報告跟主席」時，連報告一併換——回傳值多一項 `paired`
 *（報告那一格改給誰、原因）；呼叫端一定要兩格一起套用。
 * 第一百二十二輪批次 DA 組：合堂主日的讀經亦要跟主席，所以可能多過一格——`pairs` 是全部要一併更換的格（`paired`＝第一項）。
 * @param {Object[]} state 目前的派工狀態
 * @param {Object} context fine-tune 的資料集
 * @param {{isLocked: function(Object): boolean}=} opts isLocked(格)＝這一格不可以一併更換（保留、已放行、預先安排）
 * @returns {{personId: string, reason: string, paired: ?Object, pairs: Object[]}} 建議人選；找不到時 personId 為空字串
 */
function findReplacementPerson_(violation, state, context, opts) {
  // 第一百一十八輪批次 ZB 組：合堂主日不自動排的崗位——不自動填，人手填了的亦不更改
  if (isCombinedNoAutoCell_(context, violation.serviceDate, violation.postId)) {
    return { personId: '', reason: COMBINED_WAIT_TEXT_TC + '，系統不會自動安排，需要人手處理' };
  }
  // ⚠️ 第三十輪批次階段 A2：同 `findStateViolations_()` 一樣收 `(…, state, context)`。
  requireStateArg_('findReplacementPerson_', 2, state, 'context');
  requireContextArg_('findReplacementPerson_', 3, context, ['eligibility']);
  // 第一百二十二輪批次 DA 組：合堂主日跟主席的崗位只會建議當日主席
  const follow = followChairOn_(state, context, violation.serviceDate, violation.postId);
  if (follow) return findFollowChairReplacement_(violation, state, context, follow);

  const key = cellKey_(violation.serviceDate, violation.postId, violation.slotIndex);
  // ⚠️ 第六十五輪批次 Z 組：合資格嘅人之間點揀——見 rankReplacementCandidates_()。
  // 「邊個合資格」下面嘅檢查一個都冇改。
  const ranking = rankReplacementCandidates_(
    context.eligibility.byPost[violation.postId] || [], violation, state, context);
  const pool = ranking.order;

  // 先記下目前已存在的違規，之後只拒絕「新增」的違規，
  // 不會因為表上別處本來就有的問題而否決一個本身可行的人選。
  const existingKeys = {};
  findStateViolations_(state, context).forEach(function (v) {
    existingKeys[violationKey_(v)] = true;
  });

  let quotaBlocked = 0;
  let sideEffectBlocked = 0;

  const suggest = function (candidate, pairs) {
    const person = context.peopleById[candidate];
    const name = person ? person.nameTC : candidate;
    // 第六十五輪批次 Z 組：冇更好嘅人選、揀中嘅人同日已經有另一個崗位 ⇒ 講出嚟
    const sameDayPostIds = ranking.sameDayPostIds[candidate] || [];
    const sameDayNote = describeSameDayDuty_(name, sameDayPostIds, context);
    return {
      personId: candidate,
      reason: '建議改派 ' + name + (sameDayNote ? '（' + sameDayNote + '）' : ''),
      paired: pairs[0] || null,
      pairs: pairs,
      sameDayPostIds: sameDayPostIds,
      sameDayNote: sameDayNote
    };
  };
  // 第一百二十二輪批次 DA 組：可以做主席、但當日不能一併讀經的人——沒有更好的人選才用
  let chairOnly = '';

  for (let i = 0; i < pool.length; i++) {
    const candidate = pool[i];
    if (candidate === violation.personId) continue;
    if (!context.peopleById[candidate]) continue;

    const trial = substituteCell_(state, key, candidate);

    // MAX_PER_QUARTER 是 SOFT 級別，不會出現在 findStateViolations_ 的結果，
    // 所以要另外檢查，否則建議會令某人的次數超出上限。
    if (exceedsAssignmentLimit_(candidate, trial, context)) {
      quotaBlocked++;
      continue;
    }

    // 換了的格不可以仍然違反；換人亦可能在相鄰週製造新的違反，所以要檢查整張表而不只是目標格
    const problemsOf = function (trialState, changedKeys) {
      const list = findStateViolations_(trialState, context);
      const broken = list.filter(function (v) {
        return changedKeys.indexOf(cellKey_(v.serviceDate, v.postId, v.slotIndex)) !== -1;
      });
      return { broken: broken, introduced: list.filter(function (v) { return !existingKeys[violationKey_(v)]; }) };
    };
    const problems = problemsOf(trial, [key]);
    if (problems.broken.length > 0) continue;
    let pairs = [];
    const followers = swapFollowersOfChair_(state, violation, candidate, context, opts).pairs.length;
    if (problems.introduced.length > 0 || followers > 0) {
      // 第一百一十八輪批次 ZA 組：換的是主席 ⇒ 試把報告（合堂主日連讀經）一併換
      const swapped = swapAllWithChair_(state, violation, candidate, context, {
        isLocked: opts && opts.isLocked,
        isClean: function (trialState, changedKeys) {
          const p = problemsOf(trialState, changedKeys);
          return p.broken.length === 0 && p.introduced.length === 0;
        }
      });
      if (!swapped) {
        if (problems.introduced.length === 0) chairOnly = chairOnly || candidate;
        else sideEffectBlocked++;
        continue;
      }
      pairs = swapped.pairs;
    }
    return suggest(candidate, pairs);
  }
  if (chairOnly) return suggest(chairOnly, []);

  const notes = [];
  if (quotaBlocked > 0) notes.push(quotaBlocked + ' 人會超出次數上限');
  if (sideEffectBlocked > 0) notes.push(sideEffectBlocked + ' 人會造成其他格新違反');
  return {
    personId: '',
    reason: '找不到不衝突的人選' + (notes.length > 0 ? '（' + notes.join('、') + '）' : '') + '，需要人手處理'
  };
}

/**
 * ⚠️⚠️ 第六十五輪批次 Z 組：**替補人選嘅排序**（只決定「幾個合資格嘅人之間揀邊個」）。
 *
 * 現場：`findReplacementPerson_()` 本來把候選池按 PersonID 排序，**第一個**通過全部
 * 檢查嘅人就係答案 ⇒ 替補永遠落喺同一批 PersonID 較細嘅人身上，直到撞次數上限或者
 * 連續兩週先換人。兩次實測都揀咗同日已經做主席嘅同一位會友去做司事（`Posts` 冇設
 * `MutexGroup`，所以唔算違反任何規則）。
 *
 * 生成器嘅計分（`pickPerson_()`，Generator.gs）靠住排表過程中嘅狀態（`weekByPost`、
 * `ratioState`、`lastServed`……），fine-tune 嘅 state 冇呢啲，搬唔過嚟——所以寫一個
 * 簡單、可重現嘅排序：
 *
 *   ① 同日冇其他崗位優先
 *   ② 這一季格數少優先（負荷平衡，同生成器「平均分配」嘅方向一致）
 *   ③ PersonID（保證同一個輸入永遠同一個答案）
 *
 * ⚠️ 主席兼報告（`SOFT_CHAIR_EQ_ANNOUNCE`）：規則啟用而且空格係主席／報告其中一個時，
 * 同日做緊**另一個**嘅人唔當作「同日有其他崗位」——嗰個係規則鼓勵嘅配搭，
 * 唔可以因為第①點而被推到後面；亦唔會出「同日亦擔任」提示。
 *
 * 純函式，唔改 state。
 *
 * @param {string[]} pool 合資格嘅 PersonID
 * @param {Object} violation 要填嘅格（`serviceDate`／`postId`／`slotIndex`）
 * @param {Object[]} state 派工狀態
 * @param {Object} context fine-tune 的資料集
 * @returns {{order: string[], sameDayPostIds: Object.<string, string[]>}}
 */
function rankReplacementCandidates_(pool, violation, state, context) {
  const key = cellKey_(violation.serviceDate, violation.postId, violation.slotIndex);
  const partner = chairAnnouncePartnerPostId_(violation.postId, context);
  const sameDay = {};
  const quarterCount = {};
  state.forEach(function (s) {
    if (!s.personId) return;
    quarterCount[s.personId] = (quarterCount[s.personId] || 0) + 1;
    if (s.serviceDate !== violation.serviceDate) return;
    if (cellKey_(s.serviceDate, s.postId, s.slotIndex) === key) return;
    if (partner && s.postId === partner) return;
    if (!sameDay[s.personId]) sameDay[s.personId] = [];
    if (sameDay[s.personId].indexOf(s.postId) === -1) sameDay[s.personId].push(s.postId);
  });
  const busy = function (id) { return sameDay[id] && sameDay[id].length > 0 ? 1 : 0; };
  // 第一百一十八輪批次 ZC 組：同一季平均分配的崗位，先考慮這個崗位做得較少的人
  const spread = postSpreadForReplacement_(violation, state, context, pool) || { counts: {}, scarcity: {} };
  const order = pool.slice().sort(function (a, b) {
    const da = busy(a) - busy(b);
    if (da !== 0) return da;
    const ds = (spread.counts[a] || 0) - (spread.counts[b] || 0);
    if (ds !== 0) return ds;
    // 第一百一十九輪批次 AB 組：同是未做過，之後可以做的主日較少的人先考慮
    const dr = (spread.scarcity[b] || 0) - (spread.scarcity[a] || 0);
    if (dr !== 0) return dr;
    const dq = (quarterCount[a] || 0) - (quarterCount[b] || 0);
    if (dq !== 0) return dq;
    return a < b ? -1 : (a > b ? 1 : 0);
  });
  return { order: order, sameDayPostIds: sameDay };
}

/**
 * 第六十五輪批次 Z 組：主席兼報告規則下，`postId` 嘅拍檔崗位；唔適用回空字串。
 * @param {string} postId 崗位
 * @param {Object} context fine-tune 的資料集
 * @returns {string}
 */
function chairAnnouncePartnerPostId_(postId, context) {
  const rules = context.rules || {};
  // 第一百一十八輪批次 ZA 組：「報告跟主席」開啟時一樣是拍檔（就算比例規則已關）
  const followChair = readAnnounceChairPair_(context);
  if (followChair && (isRuleEnabledAllowingDefault_(rules, RULE_IDS.ANNOUNCE_SAME_AS_CHAIR))) {
    if (postId === followChair.chairPostId) return followChair.announcePostId;
    if (postId === followChair.announcePostId) return followChair.chairPostId;
  }
  if (!isRuleEnabled_(rules, RULE_IDS.CHAIR_EQ_ANNOUNCE)) return '';
  const scope = splitList_(rules[RULE_IDS.CHAIR_EQ_ANNOUNCE][COLUMNS.RULE_SETTINGS.SCOPE_POST_IDS]);
  if (scope.length < 2) return '';
  if (postId === scope[0]) return scope[1];
  if (postId === scope[1]) return scope[0];
  return '';
}

/**
 * 第六十五輪批次 Z 組：例如「P9012 同日亦擔任 主席」（畫面用中文名）。冇就回空字串。
 * @param {string} name 被揀中嘅人嘅名
 * @param {string[]} postIds 同日其他崗位
 * @param {Object} context fine-tune 的資料集（用 `posts` 揾中文名）
 * @returns {string}
 */
function describeSameDayDuty_(name, postIds, context) {
  if (!postIds || postIds.length === 0) return '';
  const names = postIds.map(function (postId) {
    const post = (context.posts || []).filter(function (p) { return p.postId === postId; })[0];
    return post ? (post.postNameTC || postId) : postId;
  });
  return name + ' 同日亦擔任 ' + names.join('、');
}

/**
 * 組出用於比對違規是否相同的鍵：同一格、同一條規則視為同一項違規。
 * @param {Object} violation 違規紀錄
 * @returns {string} 違規鍵
 */
function violationKey_(violation) {
  return cellKey_(violation.serviceDate, violation.postId, violation.slotIndex) + '|' + violation.ruleId;
}

/**
 * 檢查某人在指定狀態下的服侍次數是否超出其上限。
 * 上限取個人的 MaxPerQuarter，沒有設定時用 SOFT_MAX_PER_QUARTER 的 TargetValue，
 * 再退回 Config 的 DEFAULT_MAX_PER_QUARTER。
 * @param {string} personId 要檢查的 PersonID
 * @param {Object[]} state 派工狀態（已套用擬議的替換）
 * @param {Object} context fine-tune 的資料集
 * @returns {boolean} 是否超出上限
 */
function exceedsAssignmentLimit_(personId, state, context) {
  // ⚠️ 第三十輪批次階段 A2：同上。
  requireStateArg_('exceedsAssignmentLimit_', 2, state, 'context');
  requireContextArg_('exceedsAssignmentLimit_', 3, context, ['peopleById']);

  const limit = resolveAssignmentLimit_(personId, context);
  let count = 0;
  state.forEach(function (s) { if (s.personId === personId) count++; });
  return count > limit;
}

/**
 * 取得某人的每季次數上限：優先用 NameMapping 的個人 MaxPerQuarter，
 * 其次用 SOFT_MAX_PER_QUARTER 的 TargetValue，最後退回 Config 的 DEFAULT_MAX_PER_QUARTER。
 * @param {string} personId 對象的 PersonID
 * @param {Object} context fine-tune 的資料集
 * @returns {number} 次數上限
 */
function resolveAssignmentLimit_(personId, context) {
  const person = context.peopleById[personId];
  const rule = context.rules[RULE_IDS.MAX_PER_QUARTER];
  const ruleTarget = rule ? Number(rule[COLUMNS.RULE_SETTINGS.TARGET_VALUE]) : NaN;
  const personMax = (person && person.maxPerQuarter !== null && person.maxPerQuarter !== undefined
    && !isNaN(person.maxPerQuarter))
    ? Number(person.maxPerQuarter)
    : NaN;

  if (!isNaN(personMax)) return personMax;
  return isNaN(ruleTarget) ? context.maxPerQuarterDefault : ruleTarget;
}

/**
 * 把建議方案寫入 FineTuneProposals 工作表（附加在現有資料之後），Decision 欄留空待決定。
 * @param {Object} result proposeMinimalFix_() 的結果
 * @returns {number} 寫入的列數
 */
function writeProposals_(result) {
  if (result.proposals.length === 0) return 0;
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.FINE_TUNE_PROPOSALS);
  if (!sheet) throw new Error('找不到工作表: ' + SHEETS.FINE_TUNE_PROPOSALS);

  const headers = sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0];
  const C = COLUMNS.FINE_TUNE_PROPOSALS;

  const rows = result.proposals.map(function (p, i) {
    const record = {};
    record[C.PROPOSAL_ID] = p.batchId + '-' + (i + 1);
    record[C.BATCH_ID] = p.batchId;
    record[C.QUARTER_ID] = p.quarterId;
    record[C.BASE_VERSION_NO] = p.baseVersionNo;
    record[C.SERVICE_DATE_ID] = p.serviceDateId;
    record[C.POST_ID] = p.postId;
    record[C.SLOT_INDEX] = p.slotIndex;
    record[C.ORIGINAL_PERSON_ID] = p.originalPersonId;
    record[C.MANUAL_PERSON_ID] = p.manualPersonId;
    record[C.SUGGESTED_PERSON_ID] = p.suggestedPersonId;
    record[C.BROKEN_RULE_ID] = p.brokenRuleId;
    record[C.SEVERITY] = p.severity;
    record[C.REASON] = p.reason;
    record[C.DECISION] = FINETUNE_DECISION.PENDING;
    record[C.DECIDED_BY] = '';
    record[C.DECIDED_AT] = '';
    record[C.RESULT_VERSION_NO] = '';
    return headers.map(function (h) { return record[h] === undefined ? '' : record[h]; });
  });

  const startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
  applyDecisionValidation_(sheet, headers);
  applyTimestampFormat_(sheet, headers, [C.DECIDED_AT], startRow, rows.length);
  return rows.length;
}

/**
 * 在 Decision 欄加上下拉選單，只容許 schema 定義的四個值。
 *
 * 套用範圍是**整欄**（第 3 行到 sheet.getMaxRows()），不是只套用在剛寫入的那幾行——
 * 這是 Q-3 測試在 Requests 發現同類問題（資料驗證只套在建立時的某幾行，其餘既有列
 * 沒有驗證，一旦被手動清掉就沒有補救機制）後，回頭稽核全專案 setDataValidation()
 * 呼叫點時一併抓到並修正的。每次呼叫都重新覆蓋整欄，即使某幾行的驗證被手動清掉，
 * 下一次寫入提案或套用決定時都會自動補回來。
 * @param {Sheet} sheet FineTuneProposals 工作表
 * @param {string[]} headers 標題列
 * @returns {void}
 */
function applyDecisionValidation_(sheet, headers) {
  const decisionColumn = headers.indexOf(COLUMNS.FINE_TUNE_PROPOSALS.DECISION) + 1;
  if (decisionColumn === 0) return;

  const rule = SpreadsheetApp.newDataValidation()
    .requireValueInList(FINETUNE_DECISION_OPTIONS, true)
    .setAllowInvalid(false)
    .setHelpText('請選擇：PENDING（未決定）／KEEP_MANUAL（保留你的改動）／'
      + 'ACCEPT_SUGGESTED（採用系統建議）／REVERT_ORIGINAL（還原為系統原本排的人）')
    .build();
  sheet.getRange(3, decisionColumn, Math.max(1, sheet.getMaxRows() - 2), 1).setDataValidation(rule);
}

/**
 * 按 FineTuneProposals 中該批次的 Decision 欄產生新版本。
 * Decision=ACCEPT 採用 SuggestedPersonID，其餘一律保留幹事的人手改動。
 * @param {string} batchId 批次 ID
 * @returns {{sheetName: string, versionNo: number, accepted: number, total: number}} 新版本資訊
 */
function applyDecisions_(batchId) {
  const C = COLUMNS.FINE_TUNE_PROPOSALS;
  const proposalRows = readSheet_(SHEETS.FINE_TUNE_PROPOSALS).filter(function (row) {
    return row[C.BATCH_ID] === batchId;
  });
  if (proposalRows.length === 0) throw new Error('找不到批次: ' + batchId);

  const quarterId = proposalRows[0][C.QUARTER_ID];
  const baseVersionNo = Number(proposalRows[0][C.BASE_VERSION_NO]);
  const context = buildFineTuneContext_(quarterId, baseVersionNo);
  const analysis = analyseManualState_(context);

  // 逐格的決定；沒有提案的格一律照抄，不會經過任何排表運算
  const decisionByKey = {};
  proposalRows.forEach(function (row) {
    const key = cellKey_(row[C.SERVICE_DATE_ID], row[C.POST_ID], row[C.SLOT_INDEX]);
    decisionByKey[key] = {
      decision: String(row[C.DECISION] || '').trim().toUpperCase(),
      suggested: String(row[C.SUGGESTED_PERSON_ID] || '').trim(),
      original: String(row[C.ORIGINAL_PERSON_ID] || '').trim(),
      manual: String(row[C.MANUAL_PERSON_ID] || '').trim()
    };
  });

  const originalByKey = {};
  context.original.forEach(function (a) {
    originalByKey[cellKey_(a.serviceDate, a.postId, a.slotIndex)] = a;
  });

  let acceptedCount = 0;
  let revertedCount = 0;
  let manualKeptCount = 0;
  // ⚠️ 第三十九輪批次（順手）：「揀咗採用系統建議，但系統搵唔到替補」
  // 本來同「幹事自己揀咗保留現況」一齊計入 `manualKept`。
  //
  // 兩件事完全唔同：後者係佢自己嘅決定，前者係**佢揀咗一樣嘢，
  // 而系統做唔到**。合埋一齊計，畫面就只會話佢「沿用你的改動 N 項」，
  // 而佢會以為系統照佢意思做咗——實際上嗰幾格一格都冇郁過。
  //
  // 保留現況本身係啱嘅（搵唔到替補係「排唔到」，唔係「唔使人做」，
  // 靜靜洗成空白會令一格服侍冇人知就冇咗）。要修嘅係**冇講**。
  const noReplacement = [];
  const revertBlocked = [];

  const assignments = analysis.manualState.map(function (s) {
    const decisionKey = cellKey_(s.serviceDateId, s.postId, s.slotIndex);
    const entry = decisionByKey[decisionKey];
    const originalRow = originalByKey[cellKey_(s.serviceDate, s.postId, s.slotIndex)] || {};

    // 預設：完全照抄目前狀態（BaseVersionNo 的派工，加上幹事已作的人手改動）
    let personId = s.personId;
    let source = s.isManual ? ASSIGN_SOURCE.MANUAL : (originalRow.assignSource || ASSIGN_SOURCE.AUTO);

    if (entry) {
      if (entry.decision === FINETUNE_DECISION.ACCEPT_SUGGESTED && entry.suggested) {
        personId = entry.suggested;
        source = ASSIGN_SOURCE.FINE_TUNED;
        acceptedCount++;
      } else if (entry.decision === FINETUNE_DECISION.REVERT_ORIGINAL) {
        // OriginalPersonID 為空時不可還原，否則會把該格洗成空白
        const fallbackOriginal = entry.original || originalRow.personId || '';
        if (!fallbackOriginal) {
          revertBlocked.push({
            key: decisionKey,
            serviceDate: s.serviceDate,
            postId: s.postId,
            slotIndex: s.slotIndex
          });
          manualKeptCount++;
        } else {
          personId = fallbackOriginal;
          source = originalRow.assignSource || ASSIGN_SOURCE.AUTO;
          revertedCount++;
        }
      } else if (entry.decision === FINETUNE_DECISION.ACCEPT_SUGGESTED) {
        // 行到呢度即係 `entry.suggested` 係空 —— 系統搵唔到替補。
        // 保留現況（見上面 `noReplacement` 嘅說明），但要記低同報返出去。
        noReplacement.push({
          serviceDate: s.serviceDate,
          postId: s.postId,
          postNameTC: (findPostById_(context.posts, s.postId) || {}).postNameTC || s.postId,
          slotIndex: s.slotIndex,
          personName: (context.peopleById[s.personId] || {}).nameTC || ''
        });
        manualKeptCount++;
      } else {
        // KEEP_MANUAL 與 PENDING 都保留幹事的現況，即上面的預設值
        manualKeptCount++;
      }
    }

    const person = context.peopleById[personId];
    // ─────────────────────────────────────────────────────────────────
    // ⚠️ 第三十六輪批次：**呢度係第五條建立版本嘅路，而且兩樣都壞。**
    // ─────────────────────────────────────────────────────────────────
    //
    // 全系統一共有五條路會 `writeAssignments_()` 建立新版本：
    //   1. `performRosterGeneration_()`（MultiRun.gs）　　生成初稿
    //   2. `applyRequests_()`（RequestsApply.gs）　　　　 套用申報
    //   3. `materialiseManualEdits_()`（StateSource.gs）　純人手改動
    //   4. `applyDecisions_()`（**呢度**）　　　　　　　　 微調提案
    //   5. `apiRollbackExecute()`（WebAppRollback.gs）　　回到上一個版本
    //
    // 之前三輪逐個修 2、3，但**冇人數過總共有幾多條**，所以呢一條
    // 由頭到尾冇被查過。佢兩個 bug 都有：
    //
    //   `personName: person ? person.nameTC : ''`
    //     ⇒ 非自動崗位（講員／翻譯／獻花）嘅自由文字蒸發（同 A 組一樣）
    //   `ruleFlags: []`
    //     ⇒ 跳過原因整批丟失，格子分類全部倒入「未能安排」（同甲5 一樣）
    //
    // 兩條都照返已經驗證過嘅寫法：認唔到人而且唔係今次改動 ⇒ 原封不動搬。
    const touchedByDecision = !!(entry
      && entry.decision !== FINETUNE_DECISION.KEEP_MANUAL
      && entry.decision !== FINETUNE_DECISION.PENDING);
    return {
      serviceDateId: s.serviceDateId,
      serviceDate: s.serviceDate,
      postId: s.postId,
      slotIndex: s.slotIndex,
      personId: personId || '',
      personName: person
        ? person.nameTC
        : ((s.isManual || touchedByDecision) ? '' : (originalRow.personName || '')),
      // ⚠️ 第三十八輪批次 D 組：**冇 PersonID 唔等於「冇人服侍」。**
      //
      // 原本呢度寫 `personId ? source : ASSIGN_SOURCE.SKIPPED`。
      // 後果：一格由 `apiSavePreacherTranslationEntry()` 填咗自由文字嘅講員
      // （有 PersonNameSnapshot、`assignSource = MANUAL`、冇 PersonID，因為
      // 外請講員唔喺 NameMapping），一撳「套用決定」就被壓成 `SKIPPED`。
      //
      // 呢個同第三十七輪喺 `materialiseManualEdits_()` 修好嗰個
      // 一模一樣，只係當時冇一齊改呢條路——因為第五條路一直冇端到端測過。
      //
      // 規則同嗰邊一致：唔係今次改動嘅格，**來源原封不動搬**。
      assignSource: personId
        ? source
        : ((s.isManual || touchedByDecision)
          ? ASSIGN_SOURCE.SKIPPED
          : (originalRow.assignSource || ASSIGN_SOURCE.SKIPPED)),
      // 呢一格今次真係被改過 ⇒ 舊嘅跳過原因唔再適用（佢描述緊舊嗰個佔用者）；
      // 冇被改過 ⇒ 原因原封不動保留。同 `materialiseManualEdits_()` 一致。
      ruleFlags: (s.isManual || touchedByDecision) ? [] : ((originalRow.ruleFlags || []).slice())
    };
  });

  revertBlocked.forEach(function (blocked) {
    writeAuditLog_({
      action: 'FINETUNE_REVERT_BLOCKED',
      targetSheet: SHEETS.FINE_TUNE_PROPOSALS,
      targetKey: batchId + ' / ' + blocked.key,
      oldValue: '',
      newValue: '',
      source: 'applyDecisions_',
      notes: 'Decision 為 REVERT_ORIGINAL 但 OriginalPersonID 為空，已略過該行以免寫入空值'
    });
  });

  refreshCombinedFollowFlags_(assignments, context); // 第一百二十二輪批次 DA 組：讀經留空的原因按現時的主席寫

  const newVersionNo = findLatestVersionNo_(quarterId) + 1;
  const remainingViolations = findStateViolations_(
    assignments.map(function (a) {
      return {
        serviceDateId: a.serviceDateId,
        serviceDate: a.serviceDate,
        postId: a.postId,
        slotIndex: a.slotIndex,
        personId: a.personId,
        freeText: cellFreeTextOf_(a),
        isManual: false
      };
    }),
    context
  );
  const warnings = remainingViolations.map(function (v) {
    return makeWarning_(v, v.ruleId, v.reason);
  });

  const sheetName = createRosterSheet_(quarterId, newVersionNo, assignments, warnings);
  writeAssignments_(quarterId, newVersionNo, assignments);
  registerVersion_(quarterId, newVersionNo, sheetName, VERSION_VALUES.BASIS_FINE_TUNE, baseVersionNo, warnings.length, false);
  // 第七十八輪批次 FB 組：起點嗰張舊表還原成佢自己嗰一版
  restoreBaseSheetAfterNewVersion_(quarterId, baseVersionNo, 'applyDecisions_');
  markProposalsApplied_(batchId, newVersionNo);
  const archived = archiveOldProposals_(batchId);

  // ── 第五十五輪批次 A 組：**造完版本一定要更新公開連結。** ──────
  //
  // ⚠️ 呢一條係由**資料嗰邊**數出嚟嘅——`registerVersion_()` 一共有
  // 六個真呼叫點，而由「某支函式嘅 caller」數起嗰陣完全見唔到佢。
  //
  // 唔發佈嘅話，幹事喺「微調 ▸ 套用決定」改完，收到連結嗰班人
  // 見到嘅仍然係上一版，而中間冇任何一個畫面提示過。
  //
  // ⚠️ 用**同一支** `tryPublishPublicRoster_()`。發佈失敗唔算套用失敗
  //（版本已經真係建立咗），但要帶返出去畀呼叫端講。
  const publish = tryPublishPublicRoster_(quarterId);

  return {
    // ⚠️ 呼叫端一定要顯示——寫 log 等於冇人知。
    publishFailed: !!publish.failed,
    publishMessage: publish.failed
      ? describePublishAfterGenerate_(publish, newVersionNo, quarterId) : '',
    sheetName: sheetName,
    versionNo: newVersionNo,
    accepted: acceptedCount,
    reverted: revertedCount,
    manualKept: manualKeptCount,
    // ⚠️ 呢個係 `manualKept` 入面「唔係佢自己揀」嗰一批，逐格列出嚟。
    // 呼叫端一定要顯示——見上面 `noReplacement` 嘅說明。
    noReplacement: noReplacement,
    revertBlocked: revertBlocked,
    archived: archived,
    total: proposalRows.length
  };
}

/**
 * 把除了指定批次以外的提案搬到 FineTuneProposals_Archive，令主表只保留最新一批。
 * 封存表不存在時自動建立，並沿用主表的標題列。
 * @param {string} keepBatchId 要保留在主表的批次 ID
 * @returns {number} 已搬走的行數
 */
function archiveOldProposals_(keepBatchId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEETS.FINE_TUNE_PROPOSALS);
  if (!sheet) return 0;

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 3) return 0;

  const headers = sheet.getRange(2, 1, 1, lastCol).getValues()[0];
  const batchColumn = headers.indexOf(COLUMNS.FINE_TUNE_PROPOSALS.BATCH_ID) + 1;
  if (batchColumn === 0) return 0;

  const values = sheet.getRange(3, 1, lastRow - 2, lastCol).getValues();
  const keepRows = [];
  const archiveRows = [];
  values.forEach(function (row) {
    const isEmpty = row.every(function (cell) { return cell === '' || cell === null; });
    if (isEmpty) return;
    if (String(row[batchColumn - 1]) === keepBatchId) {
      keepRows.push(row);
    } else {
      archiveRows.push(row);
    }
  });
  if (archiveRows.length === 0) return 0;

  const archive = ss.getSheetByName(FINETUNE_ARCHIVE_SHEET) || createProposalArchive_(ss, headers);
  const archiveStartRow = archive.getLastRow() + 1;
  archive.getRange(archiveStartRow, 1, archiveRows.length, lastCol).setValues(archiveRows);
  applyTimestampFormat_(archive, headers, [COLUMNS.FINE_TUNE_PROPOSALS.DECIDED_AT],
    archiveStartRow, archiveRows.length);

  // 重寫主表的資料區：只留下要保留的批次。
  // 一併 clearFormat()：保留行會被搬到新的行號，若不清除就會沿用該位置原本那行的格式，
  // 導致剛才在 markProposalsApplied_ 設好的時間戳格式失效（DecidedAt 又變回只顯示日期）。
  sheet.getRange(3, 1, lastRow - 2, lastCol)
    .clearContent()
    .clearDataValidations()
    .clearFormat();

  if (keepRows.length > 0) {
    sheet.getRange(3, 1, keepRows.length, lastCol).setValues(keepRows);
    applyDecisionValidation_(sheet, headers);
    applyTimestampFormat_(sheet, headers, [COLUMNS.FINE_TUNE_PROPOSALS.DECIDED_AT],
      3, keepRows.length);
  }
  return archiveRows.length;
}

/**
 * 建立提案封存工作表，沿用主表的標題列。
 * @param {Spreadsheet} ss 試算表
 * @param {string[]} headers 主表的標題列
 * @returns {Sheet} 新建立的封存工作表
 */
function createProposalArchive_(ss, headers) {
  const archive = ss.insertSheet(FINETUNE_ARCHIVE_SHEET);
  archive.getRange(1, 1).setValue('已套用的 fine-tune 提案封存，由「套用決定」自動搬入，僅供查閱。');
  archive.getRange(2, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground(GRID_COLORS.HEADER);
  archive.setFrozenRows(2);
  return archive;
}

/**
 * 在 FineTuneProposals 回填該批次的 DecidedBy / DecidedAt / ResultVersionNo。
 * @param {string} batchId 批次 ID
 * @param {number} resultVersionNo 產生的新版本號
 * @returns {void}
 */
function markProposalsApplied_(batchId, resultVersionNo) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.FINE_TUNE_PROPOSALS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 3) return;

  const headers = sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0];
  const C = COLUMNS.FINE_TUNE_PROPOSALS;
  const batchCol = headers.indexOf(C.BATCH_ID) + 1;
  const decidedByCol = headers.indexOf(C.DECIDED_BY) + 1;
  const decidedAtCol = headers.indexOf(C.DECIDED_AT) + 1;
  const resultCol = headers.indexOf(C.RESULT_VERSION_NO) + 1;
  if (batchCol === 0) return;

  const batchValues = sheet.getRange(3, batchCol, lastRow - 2, 1).getValues();
  const actor = Session.getActiveUser().getEmail();
  const now = nowTimestamp_();

  batchValues.forEach(function (row, i) {
    if (row[0] !== batchId) return;
    const rowNumber = i + 3;
    if (decidedByCol > 0) sheet.getRange(rowNumber, decidedByCol).setValue(actor);
    if (decidedAtCol > 0) {
      sheet.getRange(rowNumber, decidedAtCol).setValue(now);
      applyTimestampFormat_(sheet, headers, [C.DECIDED_AT], rowNumber, 1);
    }
    if (resultCol > 0) sheet.getRange(rowNumber, resultCol).setValue(resultVersionNo);
  });
}

/**
 * 這一格是不是「本來就應該留白」。
 *
 * @param {string[]} flags 那一格的 `ruleFlags`
 * @returns {boolean} 是不是正常留白
 */
function isIntentionallyBlankCell_(flags) {
  const f = flags || [];
  if (f.indexOf(RULE_IDS.NO_AUTO_GENERATE) !== -1) return true;
  if (f.some(function (id) { return STRUCTURAL_NA_RULE_IDS.indexOf(id) !== -1; })) return true;
  if (f.some(function (id) { return SPECIAL_SKIP_RULE_IDS.indexOf(id) !== -1; })) return true;
  return false;
}

/**
 * 第四十三輪批次 D／G 組：**真正「應該有人而冇人」嗰啲格。**
 *
 * ⚠️ 呢個係「空格」嘅**唯一**定義。三個地方要用同一份：
 *   〔檢查我的改動〕　列出仲有幾多格冇人
 *   〔請系統幫我調整〕試住幫佢填
 *   儲存前嘅提醒　　　「呢一版仲有 N 格冇人，寄出嘅話對方會見到空格」
 *
 * 三個地方各寫一次嘅話，三個數字會慢慢唔一樣——而幹事會以為
 * 系統時好時壞。
 *
 * @param {Object[]} state 派工狀態
 * @param {Object} context fine-tune context（要有 original 欄位）
 * @returns {Object[]} 每項 {serviceDate, postId, slotIndex}
 */
function listGenuineBlankCells_(state, context) {
  requireStateArg_('listGenuineBlankCells_', 1, state, 'context');
  const flagsByKey = {};
  (context.original || []).forEach(function (a) {
    flagsByKey[cellKey_(a.serviceDate, a.postId, a.slotIndex)] = a.ruleFlags || [];
  });
  const autoByPost = (context.gridRender && context.gridRender.autoGenerateByPostId) || null;
  const followOf = followChairLookup_(state, context);
  return (state || []).filter(function (s) {
    // 第七十五輪批次 CE 組／第七十六輪批次 DB 組：有名而冇 PersonID（臨時幫手、外請講員、未決定嘅名）唔係空格。
    // 「有冇人」只有一個定義：`isCellFilled_()`（SheetReader.gs）。
    if (isCellFilled_(s.personId, s.freeText)) return false;
    // 第七十七輪批次 EH 組（第七十六輪 F2）：人手崗位（`Posts.AutoGenerate=FALSE`：講員／翻譯／獻花）
    // 本來就留畀幹事填，清空咗唔算「沒有人」——按 `Posts` 判斷，唔靠上一版嘅原因旗標
    //（上一版嗰格有名就冇旗標，先會被當成真空格）。
    if (autoByPost && autoByPost[s.postId] === false) return false;
    // 第一百一十八輪批次 ZB 組：合堂主日留待執事會通知——按現時的合堂設定，不靠上一版的旗標
    //（生成之後才設定合堂、或者之後取消合堂，都以現時設定為準）
    if (isCombinedNoAutoCell_(context, s.serviceDate, s.postId)) return false;
    // 第一百二十二輪批次 DA 組：讀經跟主席——主席未定或不在名單上就不算空格；主席已填而讀經空白才是
    const follow = followOf(s);
    if (follow && followBlankFlagOf_(follow)) return false;
    return !isIntentionallyBlankCell_(
      flagsByKey[cellKey_(s.serviceDate, s.postId, s.slotIndex)]);
  }).map(function (s) {
    return { serviceDate: s.serviceDate, postId: s.postId, slotIndex: s.slotIndex };
  });
}
