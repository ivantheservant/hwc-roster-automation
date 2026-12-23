/**
 * 第四十一輪批次 B 組：**「檢查我的改動」＋「請系統幫我調整」。**
 *
 * ═════════════════════════════════════════════════════════════════════
 * Ivan 講的那個缺口
 * ═════════════════════════════════════════════════════════════════════
 *
 * > 我改完之後，需要檢查我的改動有沒有違反很重要的規則（一粒檢查掣），
 * > 同埋一粒掣讓系統調整整張表——例如有些空格、有些替換。
 * > 幹事可以在一張新的工作表看系統建議的版本，再撳一粒掣接受。
 * > 幹事也可以直接在那張建議版本上再改，然後再撳「調整」，
 * > 重複這個過程直到他滿意再儲存。
 * > 幹事改的用一種顏色、系統建議的用另一種顏色，全部要標示出來。
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️ 這不是從零做
 * ─────────────────────────────────────────────────────────────────────
 *
 * 系統本來就有這條路：`FineTune.gs` 的 `proposeMinimalFix_()`
 * （最小改動修復被破壞的規則）、`analyseManualState_()`（逐格比對現時
 * grid 同最新版本，算出改了甚麼、違反了甚麼、認不出甚麼）。
 *
 * 這一組做的是**把它接上主流程**，不是重新寫一套。
 * 接上去的同時，那條路就終於會被真人跑到——那本身是額外的好處：
 * `applyDecisions_()` 是第三十七輪查出「五條建立版本的路之中唯一一條
 * 從來沒有端到端跑過」那一條。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 建議表是臨時的
 * ─────────────────────────────────────────────────────────────────────
 *
 * 接受或者放棄之後一定要清走。不清走的話，試算表會慢慢積落一堆
 * `_建議` 工作表，而下一次幹事開的時候分不清哪一張是最新的。
 *
 * ⚠️ 底色只是**顯示層**。它不會影響 `RosterAssignments` 的任何一格——
 * 接受的時候讀的是格子裡面的**文字**，不是顏色。
 */

/** 建議表的名稱後綴。 */
const SUGGESTION_SHEET_SUFFIX = '_建議';

/** 幹事自己改過那些格的底色。 */
const SUGGESTION_COLOR_MANUAL = '#fff3c4';
/** 系統建議改的格的底色。 */
const SUGGESTION_COLOR_SYSTEM = '#d7e9ff';
/**
 * 幹事改過、而系統又再改一次那些格的底色（第四十三輪批次 C1）。
 *
 * ⚠️ 這一種**一定要有自己的顏色**。之前是「藍色蓋過黃色」，
 * 結果對話框報「黃色 1 格」而表上一格黃色都沒有——
 * 幹事去表上找那一格，永遠找不到。
 */
const SUGGESTION_COLOR_BOTH = '#e2d3f5';

/**
 * 第四十六輪批次 C4 組：**幹事改過、違反規則、而系統冇動**那些格。
 *
 * ⚠️ 這一種一定要同「幹事改過、沒有問題」那隻黃色分開。
 * 用同一隻黃色的話，他在表上完全分不出哪幾格有問題——
 * 而那幾格正正就是他要親自決定的。
 *
 * 用橙紅色（不是純紅）：純紅在這個專案是「硬規則違反、系統不會排」，
 * 而這裡是「你改的，系統尊重你，但你要知道」——兩件事。
 */
const SUGGESTION_COLOR_MANUAL_VIOLATION = '#ffd0b5';

/** 第八十二輪批次 IC 組：第五種顏色——系統按排表偏好微調嘅格（綠色）。 */
const SUGGESTION_COLOR_WEIGHT = '#d4f4dd';

/**
 * 建議表的名稱。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @returns {string} 工作表名稱
 */
function buildSuggestionSheetName_(quarterId, versionNo) {
  return buildRosterSheetName_(quarterId, versionNo) + SUGGESTION_SHEET_SUFFIX;
}

/**
 * 供前端呼叫：〔檢查我的改動〕。**唯讀，一格都不會寫。**
 *
 * ⚠️ 這一粒掣不改任何東西。介面上要講明——不講的話，
 * 幹事撳完不敢再撳第二次，怕改了甚麼。
 *
 * @param {string} quarterId 季度 ID
 * @returns {Object} 檢查結果
 */
function apiCheckMyChanges(quarterId) {
  assertWebAppRequestAllowed_('apiCheckMyChanges');
  return checkMyChanges_(quarterId);
}

/** `apiCheckMyChanges()` 的內容；〔貼上指令〕的「檢查我的改動」亦用這一支。**只讀。** */
function checkMyChanges_(quarterId) {
  beginSheetReadMemo_();
  try {
    const versionNo = findLatestVersionNo_(quarterId);
    if (versionNo < 0) {
      return { ok: false, message: '這一季還沒有生成過任何版本。' };
    }
    const context = buildFineTuneContext_(quarterId, versionNo);

    // ⚠️ 一定要經 `resolveAuthoritativeState_()` 並且明確傳 mode。
    //
    // 這個 context 同時有 `original`（長表）同 `gridValues`（grid 工作表），
    // 兩者在「幹事剛改過 grid」的時候並不相同。直接讀其中一份，
    // 就是第十九輪那個 bug：幹事改 grid 改極都沒有用。
    //
    // 這裡要的是 `GRID_OVERLAY`——「檢查我的改動」講的就是他改了甚麼。
    const resolved = resolveAuthoritativeState_(
      context, STATE_SOURCE.GRID_OVERLAY, 'apiCheckMyChanges');
    const analysis = {
      changes: resolved.changes,
      titleChanges: resolved.titleChanges,
      unresolved: resolved.unresolved,
      manualState: resolved.state,
      violations: findStateViolations_(resolved.state, context)
    };

    const postNames = {};
    context.posts.forEach(function (p) { postNames[p.postId] = p.postNameTC; });

    // ── 改了哪幾格 ─────────────────────────────────────────────
    // 第七十五輪批次 CC 組：改咗每週標題都要列喺「你改了這 N 格」
    // 第八十四輪批次 KB 組：同「這一次會處理」同一支（`buildMyChangeRows_()`），兩邊數字加起來一致
    const myRows = buildMyChangeRows_(context, analysis.changes, analysis.titleChanges);
    const changes = myRows.cells.concat(myRows.titles);

    // ── 第七十五輪批次 CE／CF 組：逐格決定 ─────────────────────────
    //
    // 「名單上找不到的名字」每一個有〔加入名單〕同 ☐「這一季臨時幫手，不加入名單」；
    // 「違反規則的格」每一格一個 ☐「保留我的安排，系統不要調整」。全部預設唔勾，
    // 勾咗嘅即時記住（`apiSetCellDecisions()`），換咗人就失效。
    // ⚠️ 同儲存、請系統幫我調整用同一支 `buildDecisionItems_()`。
    const decisions = buildCheckDecisionItems_(quarterId, versionNo, context, analysis);
    const unresolved = decisions.names.map(publicDecisionItem_);
    const violations = decisions.rules.map(publicDecisionItem_);

    // ── 哪幾格空了 ─────────────────────────────────────────────
    //
    // ⚠️ 只算「系統本來要排」的格。講員／翻譯／獻花本來就留白，
    // 把它們算進去會令這個清單長到沒有人看。
    // 上一版逐格的跳過原因。⚠️ 只讀 `ruleFlags`，不讀人——
    // 這個函式已經明確表過態（上面叫過 resolver），所以在這裡讀
    // `original` 拿補充資料是合法的，不是「兩份真相求其揀一份」。
    // ⚠️ 第四十三輪批次 D／G 組：用返共用嗰個定義（`listGenuineBlankCells_`）。
    // 呢一段本來喺呢度自己寫一次，而〔請系統幫我調整〕同儲存前嘅提醒
    // 各自又要一份——三份會慢慢唔一樣，而幹事會見到三個唔同嘅數字。
    const blanks = listGenuineBlankCells_(analysis.manualState || [], context)
      .map(function (b) {
        return {
          serviceDate: b.serviceDate,
          postNameTC: postNames[b.postId] || b.postId,
          slotIndex: b.slotIndex,
          // 第一百二十二輪批次 DA 組：主席已填而讀經空白 ⇒ 寫明規則
          note: combinedFollowPairOn_(context, b.serviceDate, b.postId) ? combinedFollowPhrase_(postNames[b.postId]) : ''
        };
      });

    // 第一百一十八輪批次 ZB 組：合堂主日仍等候執事會通知的格（不算空格）
    const combinedWaiting = listCombinedWaitingCells_(analysis.manualState || [], context).map(function (b) {
      return { serviceDate: b.serviceDate, postNameTC: postNames[b.postId] || b.postId, slotIndex: b.slotIndex, waitText: b.waitText };
    });

    // 第八十二輪批次 IB 組：〔請系統幫我調整〕之前要決定嘅項目（未勾嘅違反規則格、未決定嘅名）
    const undecidedCount = unresolved.filter(function (u) { return !u.checked; }).length
      + violations.filter(function (v) { return !v.checked && !v.released; }).length;
    return {
      ok: true,
      versionNo: versionNo,
      changes: changes,
      unresolved: unresolved,
      violations: violations,
      blanks: blanks,
      combinedWaiting: combinedWaiting,
      combinedWaitText: COMBINED_WAIT_TEXT_TC,
      undecidedCount: undecidedCount,
      // 第九十四輪批次 UD 組：調整確認窗那一句（有待確認的事奉人員申報才有）
      pendingAutoConfirmText: describePendingAutoConfirm_(countPendingSubmissionsForQuarterSafe_(quarterId)),
      // 第八十二輪批次 IB 組：「這一次會處理」（同結果窗同一支）
      willHandle: buildAdjustWillHandle_(quarterId, context, analysis, context.timezone),
      // 一句總結。全部乾淨的時候要講得出「可以儲存」——
      // 一個空清單不會告訴幹事下一步做甚麼。
      // 第七十五輪批次 CF 組：勾咗「保留」／「臨時幫手」或者已放行嘅格當處理好。
      allClear: unresolved.every(function (u) { return u.checked; })
        && violations.every(function (v) { return v.checked || v.released; })
        && blanks.length === 0
    };
  } finally {
    endSheetReadMemo_();
  }
}

/**
 * 第七十五輪批次 CE／CF 組：檢查、調整共用——逐格決定項目（放行紀錄、決定都讀埋）。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {Object} context fine-tune context
 * @param {{unresolved: Object[], violations: Object[]}} analysis
 * @returns {{names: Object[], rules: Object[]}}
 */
function buildCheckDecisionItems_(quarterId, versionNo, context, analysis) {
  let releaseContext = null;
  try {
    releaseContext = buildHardViolationClassContext_(quarterId, versionNo, context.unavailable);
  } catch (err) {
    log_('WARN', 'buildCheckDecisionItems_：讀不到放行紀錄，已放行的格會當未決定：' + err.message);
  }
  const decorated = (typeof decorateViolations_ === 'function')
    ? decorateViolations_(analysis.violations || [], context) : (analysis.violations || []);
  return buildDecisionItems_(context, analysis.unresolved || [], decorated,
    readCellDecisionIndex_(quarterId, context.timezone), releaseContext);
}


/**
 * 讀一張任意工作表的 grid 文字（同 `readGridPersonIds_()` 一模一樣的形狀）。
 *
 * ⚠️ 存在的理由：`readGridPersonIds_()` 寫死了讀正式那一張。
 * 建議表要用同一套疊加邏輯，就要讀得到它。
 *
 * ⚠️ **不做姓名解析**，同 `readGridPersonIds_()` 一致——
 * 逐格重新解析會令未改動的格在同名／別名的情況下漂移到另一個人。
 *
 * @param {string} sheetName 工作表名稱
 * @param {string} timezone 時區
 * @returns {Object.<string, string>} `日期|崗位|slot` → 格內文字
 */
function readGridTextFromSheet_(sheetName, timezone) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) throw new Error('找不到工作表: ' + sheetName);

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();

  // ⚠️ **不可以寫死「機器鍵在第 2 行」。**
  //
  // 正式那一張是這樣沒錯，但建議表上面多了一段圖例（Ivan 要求圖例印在表頂），
  // 所以機器鍵那一行被推低了。寫死行號的後果：讀出來全部是空的，
  // 而幹事在建議表上改的東西會靜靜消失——他改完再撳一次調整，
  // 系統會當他甚麼都沒有改過。
  //
  // 改成掃描：機器鍵那一行的特徵是「有格子含 #」（`POSTID#slot`）。
  const keyRow = findGridKeyRowByScan_(sheet, lastRow, lastCol);
  if (keyRow === -1) {
    throw new Error(buildThreePartMessage_(
      '在「' + sheetName + '」找不到機器鍵那一行（格子裏面帶 # 的那一行）。',
      '甚麼都沒有讀到，也甚麼都沒有改動。',
      ['那一行可能被刪掉了或者被改過。刪掉這一張表，再按一次「請系統幫我調整」重新產生']));
  }

  const keys = sheet.getRange(keyRow, 1, 1, lastCol).getValues()[0];
  const dataStart = keyRow + 1;
  const values = lastRow >= dataStart
    ? sheet.getRange(dataStart, 1, lastRow - dataStart + 1, lastCol).getValues() : [];

  const result = {};
  values.forEach(function (row) {
    const dateStr = toDateString_(row[0], timezone);
    // ⚠️ 第四十二輪批次 A 組：**一定要嚴格**。
    //
    // `toDateString_()` 認不出的時候會**原樣回傳**（那是它刻意的，
    // 為了讀得返歷史資料）。所以「不是空字串」不等於「是一個日期」——
    // 圖例那幾行、最底那行指紋，全部都會變成一個看起來合法的 key，
    // 而那些假 key 會令兩次指紋比對永遠對不上。
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
    for (let c = 3; c < keys.length; c++) {
      const key = String(keys[c] || '');
      if (key.indexOf('#') === -1) continue;
      const parts = key.split('#');
      result[dateStr + '|' + parts[0] + '|' + parts[1]] = String(row[c] || '').trim();
    }
  });
  return result;
}

/**
 * 機器鍵嗰一行（有格子含 `#`）喺第幾行。建議表頂有圖例，所以要掃，唔可以寫死第 2 行。
 * @param {Object} sheet 工作表
 * @param {number} lastRow 最後一行
 * @param {number} lastCol 最後一欄
 * @returns {number} 行號（1-based）；搵唔到 ⇒ -1
 */
function findGridKeyRowByScan_(sheet, lastRow, lastCol) {
  for (let r = 1; r <= Math.min(lastRow, 12); r++) {
    const row = sheet.getRange(r, 1, 1, lastCol).getValues()[0];
    if (row.some(function (v) { return String(v || '').indexOf('#') !== -1; })) return r;
  }
  return -1;
}

/**
 * 第七十八輪批次 FC 組：建議表「類型」欄（每週標題）嘅現況，形狀同 `readGridTypeColumn_()` 一樣。
 * 用機器鍵嗰行（建議表喺圖例之後）認「類型」欄，唔靠位置估；認唔到 ⇒ `{}`（當冇改）。
 * @param {string} sheetName 建議表名稱
 * @param {string} timezone 時區
 * @returns {Object.<string, string>} 日期 → 「類型」欄文字
 */
function readSuggestionTypeColumn_(sheetName, timezone) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return {};
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  const keyRow = findGridKeyRowByScan_(sheet, lastRow, lastCol);
  if (keyRow === -1 || lastRow <= keyRow) return {};
  const keys = sheet.getRange(keyRow, 1, 1, WEEK_TITLE_GRID_COLUMN).getValues()[0];
  if (String(keys[WEEK_TITLE_GRID_COLUMN - 1] || '').trim() !== GRID_KEYS.TYPE) return {};
  const values = sheet.getRange(keyRow + 1, 1, lastRow - keyRow, WEEK_TITLE_GRID_COLUMN).getValues();
  const out = {};
  values.forEach(function (row) {
    const d = toDateString_(row[0], timezone);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    const v = row[WEEK_TITLE_GRID_COLUMN - 1];
    out[d] = String(v === null || v === undefined ? '' : v).trim();
  });
  return out;
}

/**
 * 第七十八輪批次 FC 組：接受建議嗰陣嘅「類型」改動——正式表上改嘅，加建議表上另外改嘅
 *（同一週兩邊都改 ⇒ 以建議表為準）。兩份都係 `detectWeekTitleChanges_()` 嘅結果。
 * @param {Object[]} fromGrid 正式表（`resolved.titleChanges`）
 * @param {Object[]} fromSuggestion 建議表
 * @returns {Object[]} 按日期排
 */
function mergeWeekTitleChanges_(fromGrid, fromSuggestion) {
  const byDate = {};
  (fromGrid || []).forEach(function (c) { byDate[c.serviceDate] = c; });
  (fromSuggestion || []).forEach(function (c) { byDate[c.serviceDate] = c; });
  return Object.keys(byDate).sort().map(function (d) { return byDate[d]; });
}

/**
 * 建議版本的內容。**純計算，不寫任何工作表。**
 *
 * ⚠️ 第四十二輪批次 A 組：起點**由呼叫端明確傳入**，
 * 不再在這裡靠「建議表在不在」猜（那個猜法就是現場那個 bug——
 * 幹事在正式表上改的兩格被當成不存在）。
 *
 * ⚠️ **每一次叫都重新讀當下那一張表**，不重用任何快照。
 * `buildFineTuneContext_()` 每次都重讀正式那一張；起點是建議表的時候，
 * `readGridTextFromSheet_()` 每次都重讀建議表。
 *
 * @param {string} quarterId 季度 ID
 * @param {Object} start `resolveSuggestionStartPoint_()` 的結果
 * @returns {Object} {versionNo, rows, manualKeys, systemKeys, notes, ...}
 */
function buildSuggestionState_(quarterId, start, allowedKeys) {
  const versionNo = start.versionNo;

  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const context = buildFineTuneContext_(quarterId, versionNo);

  if (start.source === SUGGESTION_START.SUGGESTION) {
    context.gridValues = readGridTextFromSheet_(start.suggestionSheetName, timezone);
  }
  // `SUGGESTION_START.GRID` ⇒ 原封不動用 `buildFineTuneContext_()` 讀返嚟那一份，
  // 即是正式那一張職事表當下的內容。

  // ── 一、幹事那一版（把 grid 疊加落上一版）─────────────────────
  //
  // ⚠️ 同 `apiCheckMyChanges()` 一樣，一定要明確傳 mode。
  const resolved = resolveAuthoritativeState_(
    context, STATE_SOURCE.GRID_OVERLAY, 'buildSuggestionState_');
  const analysis = {
    changes: resolved.changes,
    titleChanges: resolved.titleChanges,
    unresolved: resolved.unresolved,
    manualState: resolved.state,
    violations: findStateViolations_(resolved.state, context)
  };
  // 第九十八輪批次 YA 組：表上和開季前預先安排不同的格 ⇒ 先改成預先安排的人（預先安排空白 ⇒ 不改）；
  // 這幾格之後當作「保留」，系統改其他格去避開同日兼任
  const preAssignApplied = applyPreAssignmentsToState_(quarterId, context, analysis.manualState, timezone);
  if (preAssignApplied.changed.length > 0) analysis.violations = findStateViolations_(analysis.manualState, context);

  // ⚠️ 第七十五輪批次 CE 組（Ivan 決定）：**唔可以因為有未決定嘅名而整個拒絕**（現場 image8）。
  // 照樣調整其他格；名字嗰格（臨時幫手或者未決定）系統唔郁，並喺結果列出未決定嗰幾個。
  // 佢哋喺狀態入面冇 PersonID 但有名（`freeText`），所以唔會被當成空格去填。
  const decisionItems = buildCheckDecisionItems_(quarterId, versionNo, context, analysis);
  const undecidedNames = decisionItems.names.filter(function (n) { return !n.checked; });
  // 第八十二輪批次 IB 組：「這一次會處理」——**調整之前**嘅狀態（改動、不能服侍、偏好、空格）
  const willHandle = buildAdjustWillHandle_(quarterId, context, analysis, timezone);

  const manualKeys = {};
  analysis.changes.forEach(function (c) {
    manualKeys[cellKey_(c.serviceDate, c.postId, c.slotIndex)] = true;
  });

  // ── 二、系統的最小改動建議 ───────────────────────────────────
  //
  // ⚠️ 用返 `proposeMinimalFix_()`——**不在這裡重寫一套修復邏輯**。
  // 它已經有「循序處理、每產生一項建議就視為已生效」那一套，
  // 重寫一定會分岔。
  // ⚠️ 第四十六輪批次 C 組：把「邊幾格係幹事親手改嘅」同
  // 「邊幾格佢准咗系統動」一齊傳落去。冇傳嘅話，系統會照舊改走佢改嘅嘢。
  // 第六十七輪批次 AG 組：帶埋放行紀錄落去，已放行嘅格唔會被建議改走
  let releaseContext = null;
  try {
    releaseContext = buildHardViolationClassContext_(quarterId, versionNo, context.unavailable);
  } catch (err) {
    log_('WARN', 'buildSuggestionState_：讀不到放行紀錄，已放行的格會被當成普通違反：' + err.message);
  }
  // 第七十五輪批次 CF 組：勾咗「保留我的安排，系統不要調整」嘅格一律唔郁；其餘違反規則嘅格
  //（包括幹事自己改過而冇勾嘅）照調整。舊嘅「准系統調整我勾了的」（allowedKeys）唔再用。
  const keptKeys = {};
  decisionItems.rules.forEach(function (r) { if (r.checked) keptKeys[r.key] = true; });
  Object.keys(preAssignApplied.keys).forEach(function (k) { keptKeys[k] = true; });
  const fix = proposeMinimalFixFromState_(context, analysis, manualKeys, allowedKeys, releaseContext, keptKeys);
  const releasedCellKeys = {};
  (fix.untouchedManual || []).forEach(function (u) {
    if (u.released) releasedCellKeys[u.key] = true;
  });

  const systemKeys = {};
  const notes = {};
  const stateByKey = {};
  analysis.manualState.forEach(function (s) {
    stateByKey[cellKey_(s.serviceDate, s.postId, s.slotIndex)] = s;
  });

  // ⚠️ 第四十六輪批次 C4 組：**第三種顏色。**
  //
  // 幹事改過、違反規則、而系統冇動嗰幾格要有自己嘅顏色同備註。
  // 用返「幹事改過」嗰隻黃色嘅話，佢喺表上完全分唔出邊幾格有問題——
  // 而嗰幾格正正就係佢要親自決定嘅。
  const blockedKeys = {};
  (fix.untouchedManual || []).forEach(function (u) {
    blockedKeys[u.key] = true;
    if (preAssignApplied.keys[u.key] && !u.released) {
      notes[u.key] = '這一格違反了規則（' + u.reason + '），但這是開季前預先安排的——系統不會改動這一格。';
      return;
    }
    notes[u.key] = u.released
      ? ('這一格違反了規則（' + u.reason + '），但你已經放行'
        + (u.releasedVersionNo === null || u.releasedVersionNo === undefined ? '' : '（第 ' + u.releasedVersionNo + ' 版）')
        + '——系統不會改動這一格。')
      : (u.kept
        ? ('這一格違反了規則（' + u.reason + '），但你已經勾了「保留我的安排，系統不要調整」——系統不會改動這一格。')
        : ('你改的這一格違反了規則（' + u.reason + '）。系統沒有動它。'));
  });

  // 第八十三輪批次 JB 組：系統修好嘅格（**唔係**你人手改過嗰啲——嗰啲喺 `manualOutcomes`；
  // 按偏好微調嘅喺 `weightTune`）——結果窗用文字逐格列出，唔使開建議表先見到。
  const systemFixes = [];
  fix.proposals.forEach(function (p) {
    const key = cellKey_(p.serviceDate, p.postId, p.slotIndex);
    if (!p.suggestedPersonId) {
      // 找不到替補：不改那一格，但要在備註講明——
      // 不講的話，幹事會以為系統看不到那個問題。
      notes[key] = '這一格違反了規則（' + (p.reason || RULE_REASON_UNKNOWN_TEXT)
        + '），但系統找不到任何合資格又沒有衝突的人可以換。要你自己決定。';
      return;
    }
    const before = stateByKey[key] ? (stateByKey[key].personId || '') : '';
    if (before === p.suggestedPersonId) return;   // 冇實際改動
    if (!manualKeys[key]) {
      const fromName = before ? nameOfPersonId_(context, before) : '';
      const postObj = findPostById_(context.posts, p.postId);
      systemFixes.push({
        serviceDate: p.serviceDate, postNameTC: postObj ? postObj.postNameTC : p.postId, slotIndex: p.slotIndex,
        fromName: fromName || '（空白）', toName: p.suggestedName || nameOfPersonId_(context, p.suggestedPersonId),
        reason: systemFixReasonText_(p.brokenRuleId, p.kind, fromName, p.reason)
      });
    }
    systemKeys[key] = true;
    if (stateByKey[key]) stateByKey[key].personId = p.suggestedPersonId;
    // ⚠️ 第四十三輪批次 D 組：填空格同修違反嘅備註要寫得唔同。
    // 兩者對幹事嚟講係兩件事：一個係「系統動咗你改嘅嘢」，
    // 另一個係「系統幫你補返一格本來冇人嘅」。寫同一句就分唔出。
    notes[key] = p.kind === 'FILL_GAP'
      ? ('這一格本來排不出（⚠ 未能安排）。系統建議派 「'
        + (p.suggestedName || '（空白）') + '」。')
      : ('系統改了這一格。原因：' + trimSentenceEnd_(p.reason || RULE_REASON_UNKNOWN_TEXT)
        + '。原本是「' + (p.manualName || '（空白）') + '」，改成「'
        + (p.suggestedName || '（空白）') + '」。');
  });
  // 第九十八輪批次 YA 組：按開季前預先安排改的格（同一套「系統修好的格」列出）
  preAssignApplied.changed.forEach(function (c) {
    systemKeys[c.key] = true;
    if (!blockedKeys[c.key]) {
      notes[c.key] = '系統按開季前預先安排改了這一格。原本是「' + c.fromName + '」，改成「' + c.toName + '」。';
    }
    systemFixes.push({ serviceDate: c.serviceDate, postNameTC: c.postNameTC, slotIndex: c.slotIndex,
      fromName: c.fromName, toName: c.toName, reason: PREASSIGN_SUGGEST_REASON });
  });

  // ── 第八十二輪批次 IC 組：按排表偏好微調（修好違規、填好空格之後另做一步）──
  const weightKeys = {};
  let weightTune = { moves: [], unmet: [], outcomes: [], error: '' };
  try {
    const protectedKeys = Object.assign({}, manualKeys, keptKeys, releasedCellKeys, blockedKeys, systemKeys);
    const tuned = proposeWeightFineTune_(context, analysis.manualState, {
      weights: readWeightsForQuarterTune_(quarterId, timezone), protectedKeys: protectedKeys
    });
    weightTune = { moves: tuned.moves, unmet: tuned.unmet, outcomes: tuned.outcomes || [], error: '' };
    tuned.moves.forEach(function (m) {
      if (stateByKey[m.key]) stateByKey[m.key].personId = m.toPersonId;
      systemKeys[m.key] = true;
      weightKeys[m.key] = true;
      notes[m.key] = '系統按排表偏好微調了這一格：' + m.label + '。原本是「' + m.fromName + '」，改成「' + m.toName + '」。';
    });
  } catch (err) {
    // 讀唔到偏好唔可以令整個調整失敗——照樣出建議表，結果窗寫明「排表偏好這一次沒有處理到」
    log_('WARN', 'buildSuggestionState_：排表偏好微調做不到：' + err.message);
    weightTune.error = err.message;
  }

  // ── 第八十二輪批次 IB 組：你人手改過嘅每一格，系統點樣處理 ──
  const reasonByKey = {};
  fix.proposals.forEach(function (p) {
    // 第八十三輪批次 JB 組：同「系統修好的格」同一套原因字眼
    reasonByKey[cellKey_(p.serviceDate, p.postId, p.slotIndex)] =
      systemFixReasonText_(p.brokenRuleId, p.kind, p.manualName || '', p.reason || p.brokenRuleId || '');
  });
  preAssignApplied.changed.forEach(function (c) { reasonByKey[c.key] = PREASSIGN_SUGGEST_REASON; });
  const untouchedByKey = {};
  (fix.untouchedManual || []).forEach(function (u) { untouchedByKey[u.key] = u; });
  const tempHelperKeys = {};
  const undecidedNameKeys = {};
  decisionItems.names.forEach(function (n) {
    if (n.checked) tempHelperKeys[n.key] = true; else undecidedNameKeys[n.key] = true;
  });
  const remainingKeys = {};
  findStateViolations_(analysis.manualState, context).forEach(function (v) {
    remainingKeys[cellKey_(v.serviceDate, v.postId, v.slotIndex)] = v.reason || v.ruleId;
  });
  const postNameOf = function (postId) {
    const p = findPostById_(context.posts, postId);
    return p ? p.postNameTC : postId;
  };
  const manualOutcomes = analysis.changes.map(function (c) {
    const key = cellKey_(c.serviceDate, c.postId, c.slotIndex);
    const base = { serviceDate: c.serviceDate, postNameTC: postNameOf(c.postId), slotIndex: c.slotIndex,
      fromName: c.originalName || '（空白）', toName: c.manualText || '（空白）' };
    const u = untouchedByKey[key];
    let outcome;
    let text;
    if (systemKeys[key]) {
      const now = stateByKey[key] ? nameOfPersonId_(context, stateByKey[key].personId) : '';
      outcome = 'SYSTEM_CHANGED';
      text = '系統再改成「' + now + '」（' + (reasonByKey[key] || '按排表偏好微調') + '）';
    } else if (u && u.released) {
      outcome = 'RELEASED'; text = '系統沒有動（已放行）';
    } else if (u) {
      outcome = 'KEPT'; text = '系統沒有動（你勾了保留）';
    } else if (tempHelperKeys[key]) {
      outcome = 'TEMP_HELPER'; text = '系統沒有動（臨時幫手）';
    } else if (undecidedNameKeys[key]) {
      outcome = 'NAME_UNDECIDED'; text = '系統沒有動（名單上找不到這個名字，你還沒有決定）';
    } else if (remainingKeys[key]) {
      outcome = 'UNFIXABLE'; text = '系統找不到可以換的人（' + remainingKeys[key] + '）';
    } else {
      outcome = 'NO_VIOLATION'; text = '系統沒有動（沒有違反規則）';
    }
    return Object.assign(base, { outcome: outcome, text: text });
  });

  // ⚠️ 上一版逐格的中繼資料（`ruleFlags`／`assignSource`／原本的名字）。
  //
  // 在這裡算好，是為了令 `writeSuggestionSheet_()` 完全不用碰
  // `context.original`——那個函式沒有表過態（沒有叫 resolver），
  // 在那裡讀「兩份真相之一」就是靜靜揀了一份。
  //
  // 這幾個欄位**只是中繼資料，不是人**：搬版本的時候要原封不動帶過去
  //（第三十四／三十六／三十七輪連續三輪修的就是這件事）。
  const originalMeta = {};
  context.original.forEach(function (a) {
    originalMeta[cellKey_(a.serviceDate, a.postId, a.slotIndex)] = a;
  });

  return {
    blocked: false,
    versionNo: versionNo,
    context: context,
    originalMeta: originalMeta,
    state: analysis.manualState,
    manualKeys: manualKeys,
    systemKeys: systemKeys,
    // 第八十二輪批次 IC 組：按排表偏好微調嘅格（綠色）同結果
    weightKeys: weightKeys,
    weightTune: weightTune,
    // 第八十二輪批次 IB 組：人手改過每一格嘅處理結果、「這一次會處理」
    manualOutcomes: manualOutcomes,
    willHandle: willHandle,
    // 第八十三輪批次 JB 組：系統修好嘅格（唔係你人手改過嘅）
    systemFixes: systemFixes,
    // 第四十六輪批次 C4 組：幹事改過、違反規則、系統冇動嗰幾格（第三種顏色）。
    blockedKeys: blockedKeys,
    untouchedManual: fix.untouchedManual || [],
    notes: notes,
    unfixable: fix.unfixable,
    unfillable: fix.unfillable || [],
    gapCapped: !!fix.gapCapped,
    gapCount: fix.gapCount || 0,
    // 第六十九輪批次 AQ 組：「系統改完之後仍然違反」**唔計已放行嘅格**——嗰啲格已經喺
    // 「你改過、而違反規則嘅格」嗰段標咗「已放行（第 X 版）」，再喺呢度列一次，幹事會以為
    // 仲有一格未處理。「已放行」用 `proposeMinimalFixFromState_()` 判好嘅 `untouchedManual[].released`
    // （第六十七輪 AG 組同一支判斷），唔另寫一份。
    remainingViolations: findStateViolations_(analysis.manualState, context).filter(function (v) {
      const k = cellKey_(v.serviceDate, v.postId, v.slotIndex);
      return !releasedCellKeys[k] && !keptKeys[k];
    }),
    // 第七十五輪批次 CE 組：未決定嘅名（唔係擋住，係列出嚟）
    undecidedNames: undecidedNames.map(publicDecisionItem_)
  };
}

/**
 * 同 `proposeMinimalFix_()` 一樣，但用一份**已經算好的** analysis，
 * 不再自己叫一次 `buildFineTuneContext_()`。
 *
 * ⚠️ 存在的理由：這裡的起點可能是建議表（不是正式那一張），
 * 而 `proposeMinimalFix_()` 寫死了自己去讀正式那一張。
 * 兩者的修復邏輯必須是同一段——所以這裡**不重寫**，
 * 只是把「起點從哪裡來」這一件事抽出來。
 *
 * @param {Object} context fine-tune context（`gridValues` 可能已被換掉）
 * @param {Object} analysis `analyseManualState_(context)` 的結果
 * @returns {Object} {proposals, unfixable}
 */
function proposeMinimalFixFromState_(context, analysis, manualKeys, allowedKeys, releaseContext, keptKeys) {
  const proposals = [];
  const unfixable = [];
  // ⚠️ 第六十七輪批次 AG 組：**已放行嘅格一律唔動**（就算幹事勾咗「准系統調整」）。
  // 放行嘅意思係「我知道呢度違規，我照樣要」；系統調整嗰陣自己改走佢，
  // 等於推翻一個佢已經明確做咗嘅決定。列出嚟，標「已放行（第 X 版）」。
  const isReleased = function (violation) {
    if (!releaseContext || violation.severity !== RULE_LEVELS.HARD) return null;
    try {
      const c = classifyHardViolations_([violation], releaseContext);
      return c.released.length > 0 ? c.released[0] : null;
    } catch (err) {
      return null;
    }
  };
  // ⚠️ 第四十六輪批次 C 組：**幹事親手改過嘅格，一律唔動。**
  //
  // Ivan 嘅原話：「如果 admin 輸入了違反規則的東西，〔請系統幫我調整〕
  // 不應該改動 admin 修改過的東西；如果違反規則或者有什麼奇怪，
  // 要提示 admin，並問他需不需要系統也一併調整。」
  //
  // 呢個係一條**原則**，唔係一個選項：
  //
  //   > 系統改壞幹事親手做嘅決定，比排錯更差。
  //
  // 佢改一格，係因為佢知道一啲系統唔知道嘅事（某人嗰日要返工、
  // 某人主動要求、牧養上嘅考慮）。系統見到佢違反規則就自己改走，
  // 等於推翻一個佢唔明白嘅決定。
  const manual = manualKeys || {};
  const allowed = allowedKeys || {};
  const untouchedManual = [];
  const handled = {};
  // 第一百一十八輪批次 ZA 組：換主席要連報告一併換時，勾了保留、已放行的報告格不可以一併換
  const isPairLocked = function (cell) {
    const k = cellKey_(cell.serviceDate, cell.postId, cell.slotIndex);
    if (keptKeys ? !!keptKeys[k] : (manual[k] && !allowed[k])) return true;
    return findStateViolations_(workingState, context).some(function (v) {
      return cellKey_(v.serviceDate, v.postId, v.slotIndex) === k && !!isReleased(v);
    });
  };
  let workingState = analysis.manualState.map(function (s) {
    return Object.assign({}, s);
  });

  while (proposals.length < context.maxMoves) {
    const violations = findStateViolations_(workingState, context);
    const violation = violations.filter(function (v) {
      return !handled[cellKey_(v.serviceDate, v.postId, v.slotIndex)];
    })[0];
    if (!violation) break;

    const key = cellKey_(violation.serviceDate, violation.postId, violation.slotIndex);
    handled[key] = true;

    const releasedItem = isReleased(violation);
    if (releasedItem) {
      const postR = findPostById_(context.posts, violation.postId);
      untouchedManual.push({
        key: key,
        serviceDate: violation.serviceDate,
        postId: violation.postId,
        postNameTC: postR ? postR.postNameTC : violation.postId,
        slotIndex: violation.slotIndex,
        personId: violation.personId,
        personName: nameOfPersonId_(context, violation.personId),
        ruleId: violation.ruleId,
        severity: violation.severity,
        reason: violation.reason || violation.ruleId,
        released: true,
        releasedVersionNo: releasedItem.releasedVersionNo === undefined ? null : releasedItem.releasedVersionNo
      });
      continue;
    }

    // ⚠️ 第七十五輪批次 CF 組（Ivan 決定）：有傳 `keptKeys` ⇒ **只有勾咗「保留我的安排」嘅格唔郁**，
    // 幹事改過而冇勾嘅照調整（原則由「親手改過一律唔動」改為「勾咗先唔動」，預設唔勾）。
    // 冇傳（舊呼叫端）⇒ 照舊：親手改過而冇明確准許 ⇒ 唔改，改為提示。
    const untouchable = keptKeys ? !!keptKeys[key] : (manual[key] && !allowed[key]);
    if (untouchable) {
      const post = findPostById_(context.posts, violation.postId);
      untouchedManual.push({
        key: key,
        serviceDate: violation.serviceDate,
        postId: violation.postId,
        postNameTC: post ? post.postNameTC : violation.postId,
        slotIndex: violation.slotIndex,
        personId: violation.personId,
        personName: nameOfPersonId_(context, violation.personId),
        ruleId: violation.ruleId,
        severity: violation.severity,
        reason: violation.reason || violation.ruleId,
        kept: !!keptKeys
      });
      continue;
    }

    // 第九十輪批次 QA 組：同日兼任而這一格亦是人手填的崗位（例如同一人做領詩又做司琴）⇒ 系統不改，
    // 列入「需要人手處理」（兩格都是幹事照音樂部名單填的）。
    // 第九十輪批次 QB 組：詩班獻詩而這一格是人手填的崗位（例如詩班員做領詩）⇒ 一樣不改，只提醒
    const replacement = isManualOnlyRuleViolation_(violation, context.posts)
      ? { personId: '', reason: manualOnlyRuleNote_(violation) }
      : findReplacementPerson_(violation, workingState, context, { isLocked: isPairLocked });
    const post = findPostById_(context.posts, violation.postId);
    proposals.push({
      serviceDate: violation.serviceDate,
      postId: violation.postId,
      postNameTC: post ? post.postNameTC : violation.postId,
      slotIndex: violation.slotIndex,
      manualName: nameOfPersonId_(context, violation.personId),
      suggestedPersonId: replacement.personId,
      suggestedName: replacement.personId
        ? nameOfPersonId_(context, replacement.personId) : '',
      brokenRuleId: violation.ruleId,
      // ⚠️ 第四十四輪批次 H1 第 4 項：**先講「為什麼」，才講「改成什麼」。**
      //
      // 本來寫 `replacement.reason || violation.reason || violation.ruleId`，
      // 而 `replacement.reason` 幾乎一定有值（「建議改派 ○○」）——
      // 所以 `violation.reason`（真正的原因，例如「上一週同崗位已是此人」）
      // **由頭到尾沒有機會出現**。格註於是讀成：
      //
      //     系統改了這一格。原因：建議改派 試甲。原本是「試丙」，改成「試甲」。
      //
      // 「原因：建議改派 試甲」是一句同義反覆——它答的是「改成什麼」，
      // 而 Ivan 要的是「為什麼改」。
      //
      // `FineTune.gs` 那一份（`proposeMinimalFix_()`）本來就寫對了
      //（`violation.reason + '；' + replacement.reason`）。這裡是同一個概念
      // 的第二份，而且是走了樣那一份。現在跟回它。
      // 第九十一輪批次 RB 組：每段結尾的標點先去掉，不會出現「。；」
      reason: joinReasonParts_([violation.reason, replacement.reason]) || violation.ruleId
    });

    if (!replacement.personId) {
      unfixable.push({
        serviceDate: violation.serviceDate,
        postId: violation.postId,
        slotIndex: violation.slotIndex,
        ruleId: violation.ruleId
      });
      continue;
    }
    // 把這一項視為已生效，再算下一項——否則逐項獨立計算會出現
    // 「兩項建議都指同一個人」而製造出新的違反。
    workingState.forEach(function (s) {
      if (cellKey_(s.serviceDate, s.postId, s.slotIndex) !== key) return;
      s.personId = replacement.personId;
    });
    // 第一百一十八輪批次 ZA 組：報告（及合堂主日的讀經）一併換，緊接着列出
    (replacement.pairs || []).forEach(function (pr) { proposals.push(applyPairedAnnounce_(pr, workingState, context)); });
  }

  // ── 第四十三輪批次 D 組：順埋手處理「⚠ 未能安排」嗰啲格 ──────
  //
  // ⚠️ 一定要排喺修違反**之後**：先修好壞嘅，再填空嘅。
  // 倒轉做嘅話，填空嗰陣會參考住一個仲有違反嘅狀態，
  // 而填落去嗰個人有機會啱啱好令嗰個違反更難修。
  // 第九十輪批次 QA 組：勾了保留／已放行／系統不動的格，補空格的網絡一律當固定格——
  // 否則網絡會把「模型認為不合法」的格（例如保留了的同日兼任）當成空格、把人調走，等於推翻幹事的決定。
  const untouchedKeys = {};
  untouchedManual.forEach(function (u) { untouchedKeys[u.key] = true; });
  workingState.forEach(function (s) {
    if (untouchedKeys[cellKey_(s.serviceDate, s.postId, s.slotIndex)]) s.kept = true;
  });
  const gap = proposeGapFills_(context, workingState, { isLocked: isPairLocked });

  return {
    proposals: proposals.concat(gap.proposals),
    unfixable: unfixable,
    // 第四十六輪批次 C3 組：幹事改過、違反規則、而系統**冇動**嗰幾格。
    untouchedManual: untouchedManual,
    unfillable: gap.unfillable,
    gapCapped: gap.capped,
    gapCount: gap.gapCount
  };
}

/**
 * 供前端呼叫：〔請系統幫我調整〕。**會寫入（建立／重建那一張建議表）。**
 *
 * ⚠️ 它**不會**碰 `RosterAssignments`。建議表是一張獨立的工作表，
 * 幹事撳〔接受這個建議版本〕之前，正式資料一格都沒有變。
 *
 * ⚠️ 第四十二輪批次 A 組：起點每次重新判斷。兩張表都改過的時候
 * **回一個 `needsChoice`，由幹事揀**——不自己靜靜揀一張。
 *
 * @param {string} quarterId 季度 ID
 * @param {string=} startFrom `GRID` 或者 `SUGGESTION`（幹事在小窗揀的答案）
 * @returns {Object} {ok, sheetName, url, manualCount, systemCount, ...}
 */
/**
 * ⚠️ 第四十三輪批次 A 組：**同一時間只可以有一個會改動資料的動作在跑。**
 *
 * 這個薄殼只做兩件事：檢查權限、拿鎖。真正的內容在下面那一個
 * `apiBuildSuggestion_locked_()`。分開兩層是刻意的——把 `withMutationLock_()`
 * 塞進原本那個函式裡面，就要在它每一個 `return` 前面記得放鎖，
 * 而漏一個就會令整份試算表卡死到下一次執行為止。
 *
 * 理由的全文在 `src/MutationLock.gs` 檔頭。
 */
function apiBuildSuggestion(quarterId, startFrom, allowKeys) {
  assertWebAppRequestAllowed_();
  return withMutationLock_('請系統幫我調整', function () {
    return apiBuildSuggestion_locked_(quarterId, startFrom, allowKeys);
  });
}

function apiBuildSuggestion_locked_(quarterId, startFrom, allowKeys) {
  // ⚠️ 第四十六輪批次 C3 組：`allowKeys` ＝ 幹事**明確勾咗**
  // 准系統調整嗰幾格。冇傳 ⇒ 一格都唔准動（**預設尊重佢嘅決定**）。
  //
  // 呢個預設值係整組嘅重點。預設「全部准」就等於行返舊行為，
  // 而多咗嗰個清單只會變成一個佢唔會細睇嘅畫面。
  const allowedKeys = {};
  (Array.isArray(allowKeys) ? allowKeys : []).forEach(function (k) {
    const key = String(k || '').trim();
    if (key) allowedKeys[key] = true;
  });

  const versionNo = findLatestVersionNo_(quarterId);
  if (versionNo < 0) {
    throw new Error(buildThreePartMessage_(
      '這一季還沒有生成過任何版本。', '甚麼都沒有改動。', ['先在第 1 步生成職事表']));
  }

  // 第九十四輪批次 UD 組：調整前把該季等候確認的事奉人員申報自動確認，然後才讀資料。失敗會拋三段式錯誤（停下）。
  autoConfirmPendingSubmissionsForQuarter_(quarterId, UNAVAILABLE_AUTO_CONFIRM_BY.SUGGEST);

  const start = suggestionStep_('判斷這一次的起點是哪一張表', function () {
    return resolveSuggestionStartPoint_(quarterId, versionNo, startFrom);
  });
  if (start.needsChoice) {
    return {
      ok: false,
      needsChoice: true,
      versionNo: versionNo,
      gridSheetName: start.gridSheetName,
      suggestionSheetName: start.suggestionSheetName,
      reason: start.reason,
      message: start.reason === 'NO_FINGERPRINT'
        ? '系統看不出上一次的建議表是由哪一版算出來的（那一張可能是舊版本，'
          + '或者最底那一行被刪掉了）。要用哪一張做起點，請你決定。'
        : '你在兩張表上都改過。要用哪一張做起點，請你決定——'
          + '選了其中一張，另一張上面的改動這一次不會計算在內。'
    };
  }

  const built = suggestionStep_('讀取那一張表並且計算建議', function () {
    return buildSuggestionState_(quarterId, start, allowedKeys);
  });
  if (built.blocked) {
    return {
      ok: false,
      blocked: true,
      unresolved: built.unresolved,
      message: buildThreePartMessage_(
        built.message,
        '甚麼都沒有改動，也沒有建立建議表。',
        ['先在職事表把那幾格的名字改成正確的寫法',
          '或者按第 2 步的〔儲存〕，確認窗內有〔立即加入這個人〕'])
    };
  }

  // ═════════════════════════════════════════════════════════════════
  // ⚠️ 第四十三輪批次 B 組：**建議表同現況一模一樣就不要建立。**
  // ═════════════════════════════════════════════════════════════════
  //
  // 現場（Ivan 找出的重現條件）：撳〔儲存我的修改〕之後**即刻**撳
  // 〔請系統幫我調整〕⇒ 出錯。
  //
  // 重現出來的形狀是這樣：剛剛儲存完，grid 同版本紀錄已經一致，
  // 所以幹事改動是 0 格；那一版又沒有任何規則違反，所以系統建議也是 0 格。
  // 但系統**照樣建立一張建議表**——一張同正式表一模一樣的表。
  // 然後幹事撳〔接受這個建議版本〕，下游就拋：
  //
  //     materialiseManualEdits_() 沒有收到任何人手改動，不應該建立新版本
  //
  // 即是：介面給了他一張表同一粒〔接受〕，而那粒掣**一定會失敗**。
  // 那正正是這幾輪一直在殺的東西——一個接了一半的介面。
  //
  // ⚠️ 判斷用「兩邊都是 0」，不是「幹事改動是 0」：
  // 第四十三輪 D 組之後，幹事一格都沒有改，系統仍然可能為
  //「⚠ 未能安排」那些格提出建議——那一種是有內容的，要照樣建立。
  const manualCount = Object.keys(built.manualKeys).length;
  const systemCount = Object.keys(built.systemKeys).length;
  if (manualCount === 0 && systemCount === 0) {
    return {
      ok: false,
      nothingToDo: true,
      versionNo: built.versionNo,
      remaining: [],
      message: '你現在看着的第 ' + built.versionNo + ' 版，與版本紀錄完全一樣'
        + '（沒有未儲存的改動），系統也找不到任何需要調整的地方。'
        + '所以沒有建立建議表——建立一張與正式表一模一樣的表，'
        + '接受它的時候一定會失敗。'
    };
  }

  const sheetName = buildSuggestionSheetName_(quarterId, built.versionNo);
  const written = suggestionStep_('寫入建議工作表', function () {
    return writeSuggestionSheet_(quarterId, built, sheetName);
  });

  // ── 記低這一次的兩個指紋 ────────────────────────────────────
  //
  // ⚠️ 建議表那一個指紋要**讀返出嚟先算**，不可以用寫入之前那份資料算。
  // 用同一個 `readGridTextFromSheet_()` 讀，下一次比對才會是同一把尺；
  // 兩把尺的話，幹事一格都沒有改，系統都會以為他改過。
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  suggestionStep_('記低這一次的起點指紋', function () {
    const gridFp = fingerprintGridText_(
      readGridTextFromSheet_(start.gridSheetName, timezone));
    const suggestionFp = fingerprintGridText_(
      readGridTextFromSheet_(sheetName, timezone));
    writeSuggestionFingerprints_(
      SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName), gridFp, suggestionFp,
      // 第七十七輪批次 EC 組：順手記低「幹事改咗幾多格、系統動咗幾多格」，接受嗰陣寫入版本來源
      { manual: manualCount, system: systemCount });
  });

  writeAuditLog_({
    action: 'SUGGESTION_BUILT',
    targetSheet: sheetName,
    targetCell: '',
    oldValue: '起點：' + (start.source === SUGGESTION_START.SUGGESTION
      ? start.suggestionSheetName : start.gridSheetName),
    newValue: '幹事改了 ' + Object.keys(built.manualKeys).length + ' 格，系統再改了 '
      + Object.keys(built.systemKeys).length + ' 格'
  });

  return {
    ok: true,
    versionNo: built.versionNo,
    sheetName: sheetName,
    url: buildGridSheetUrl_(sheetName),
    // ⚠️ 畫面上一定要講明起點——讓幹事一眼核對得到。
    // 不講的話，「系統有沒有計算我剛才改的那幾格」這條問題他答不出。
    startSource: start.source,
    startSheetName: start.source === SUGGESTION_START.SUGGESTION
      ? start.suggestionSheetName : start.gridSheetName,
    startNote: describeSuggestionStart_(start),
    manualCount: Object.keys(built.manualKeys).length,
    systemCount: Object.keys(built.systemKeys).length,
    // ⚠️ 第四十三輪批次 C1：畫面那三個數字**由實際上了色的格數出來**。
    // `manualCount`／`systemCount` 是「幹事改過幾多格」「系統動過幾多格」
    // ——那兩個仍然有用（A 組那條「第二次要認到 4 格」就是靠它），
    // 但它們**不等於表上有幾多格黃、幾多格藍**：同一格兩邊都算一次。
    // 畫面只可以讀 `colourCounts`，否則又是兩個真相來源。
    colourCounts: written.colourCounts,
    // ⚠️ 第四十六輪批次 C3 組：**幹事改過、違反規則、而系統沒有動**
    // 那幾格要逐格列出來，讓他自己決定要不要讓系統調整。
    //
    // 預設**全部不勾**——一個預設勾好的清單，等於系統仍然在替他決定，
    // 只是多了一個他不會細看的畫面。
    untouchedManual: (built.untouchedManual || []).map(function (u) {
      return {
        key: u.key,
        serviceDate: u.serviceDate,
        postNameTC: u.postNameTC,
        slotIndex: u.slotIndex,
        personName: u.personName,
        ruleId: u.ruleId,
        reason: u.reason,
        // 第六十七輪批次 AG 組：已放行嘅格——畫面標「已放行（第 X 版）」、冇勾選框
        released: u.released === true,
        releasedVersionNo: u.releasedVersionNo === undefined ? null : u.releasedVersionNo,
        // 第七十五輪批次 CF 組：勾咗「保留我的安排」嘅格
        kept: u.kept === true
      };
    }),
    // 第七十五輪批次 CE 組：未決定嘅名——嗰幾格冇郁，要幹事決定（加入名單或臨時幫手）
    undecidedNames: built.undecidedNames || [],
    // ⚠️ 系統改完之後仍然違反規則的格**一定要講出來**。
    // 不講的話，幹事會以為「系統調整過 ＝ 一定沒問題」，
    // 然後直接接受——而那幾格其實仍然是壞的。
    remaining: (built.remainingViolations || []).map(function (v) {
      return {
        serviceDate: v.serviceDate,
        postNameTC: (written.postNames[v.postId] || v.postId),
        slotIndex: v.slotIndex,
        personName: v.personName || '',
        ruleId: v.ruleId,
        reason: v.reason || ''
      };
    }),
    unfixableCount: (built.unfixable || []).length,
    // ⚠️ 第四十三輪批次 D 組：填唔到嗰啲格**一定要逐格講**，
    // 而且要講原因——「仲有 N 格填唔到」對幹事嚟講唔知下一步做乜。
    unfillable: (built.unfillable || []).map(function (u) {
      return {
        serviceDate: u.serviceDate,
        postNameTC: u.postNameTC,
        slotIndex: u.slotIndex,
        reason: u.reason
      };
    }),
    gapCapped: !!built.gapCapped,
    gapCount: built.gapCount || 0,
    // 第八十二輪批次 IB 組：「這一次會處理」＋你人手改過嘅每一格點樣處理
    willHandle: built.willHandle,
    manualOutcomes: built.manualOutcomes || [],
    // 第八十三輪批次 JB 組：系統修好的格（逐格：日期 崗位：原本 → 改成（原因））
    systemFixes: built.systemFixes || [],
    // 第八十二輪批次 IC 組：按排表偏好微調咗邊幾格；做唔到嘅原因
    weightTune: {
      moves: ((built.weightTune || {}).moves || []).map(function (m) {
        return { serviceDate: m.serviceDate, postNameTC: m.postNameTC, slotIndex: m.slotIndex,
          fromName: m.fromName, toName: m.toName, label: m.label,
          weightKey: m.weightPersonId + '|' + m.weightPostId };
      }),
      unmet: ((built.weightTune || {}).unmet || []).map(function (u) { return u.text; }),
      // 第八十四輪批次 KC 組：每一項偏好一句（三選一）；`weightKey` 對返上面嘅 moves
      outcomes: ((built.weightTune || {}).outcomes || []).map(function (oc) {
        return { kind: oc.kind, text: oc.text, moveCount: oc.moveCount, weightKey: oc.personId + '|' + oc.postId };
      }),
      error: (built.weightTune || {}).error || ''
    }
  };
}

/**
 * 把建議版本寫成一張工作表：兩種底色 ＋ 逐格備註 ＋ 表頂圖例。
 *
 * ⚠️ 底色純粹是顯示層。接受的時候讀的是格子裡面的**文字**，不是顏色——
 * 靠顏色做判斷的話，幹事在表上改動一格（顏色不會跟著變）就會全錯。
 *
 * @param {string} quarterId 季度 ID
 * @param {Object} built `buildSuggestionState_()` 的結果
 * @param {string} sheetName 要寫的工作表名稱
 * @returns {{postNames: Object}} 給呼叫端用的崗位中文名對照
 */
function writeSuggestionSheet_(quarterId, built, sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const existing = ss.getSheetByName(sheetName);
  if (existing) ss.deleteSheet(existing);
  const sheet = ss.insertSheet(sheetName);

  const context = built.context;
  const postNames = {};
  context.posts.forEach(function (p) { postNames[p.postId] = p.postNameTC; });

  // 把狀態轉成 `createRosterSheet_()` 要的形狀，再用同一個版面產生器——
  // 不另寫一套版面，否則建議表同正式表會慢慢長得不一樣。
  const assignments = built.state.map(function (s) {
    // 用上游算好的中繼資料——這個函式刻意完全不碰 `context.original`
    // （理由見 `buildSuggestionState_()` 裡面 `originalMeta` 的說明）。
    const orig = built.originalMeta[cellKey_(s.serviceDate, s.postId, s.slotIndex)] || {};
    const person = context.peopleById[s.personId];
    return {
      serviceDateId: s.serviceDateId || orig.serviceDateId,
      serviceDate: s.serviceDate,
      postId: s.postId,
      slotIndex: s.slotIndex,
      personId: s.personId || '',
      // 第七十五輪批次 CE 組：冇 PersonID 而有名（臨時幫手、未決定、外請講員）⇒ 照寫個名
      personName: person ? person.nameTC : (String(s.freeText || '').trim() || (s.isManual ? '' : (orig.personName || ''))),
      assignSource: orig.assignSource || ASSIGN_SOURCE.AUTO,
      ruleFlags: (orig.ruleFlags || []).slice()
    };
  });

  const layout = buildGridLayout_(quarterId, assignments);

  // ── 表頂圖例（兩種顏色的意思）───────────────────────────────
  //
  // ⚠️ 圖例一定要印出來，不可以要人自己猜。兩隻淺色本身分不出意思。
  const legend = [
    ['這是建議版本，不是正式版本。你在這裏改甚麼都不會影響正式職事表。'],
    // ⚠️ 第四十三輪批次 C1：**三種顏色，不是兩種。**
    //
    // 現場：對話框報「黃色格 1 格／藍色格 1 格」，而張表上一格黃色都沒有。
    // 成因是同一格既被幹事改過、又被系統再改一次——兩個數字各自算對了，
    // 而上色那一段只上得到一種，藍色蓋過黃色。
    //
    // 即是**對話框報告了一個表上沒有的數字**。這是第二次
    //（上一次是第四十二輪那句「系統會用你改完那一版做起點」）。
    // 修法不是改上色次序（那樣只會反過來蓋走藍色），是**開多一種顏色**，
    // 令每一個數字都對得住表上一種真正存在的東西。
    // ⚠️ 第四十六輪批次 C4 組：第四種顏色。
    // 「你改的、違反規則、系統沒有動」一定要同「你改的、沒有問題」分開
    // ——同一隻黃色的話，他在表上完全分不出哪幾格有問題，
    // 而那幾格正正就是他要親自決定的。
    ['黃色格 ＝ 你自己改過的', '藍色格 ＝ 系統建議改的',
      '紫色格 ＝ 你改過，而系統又再改了一次',
      '橙色格 ＝ 你改過、違反了規則，而系統沒有動它',
      // 第八十二輪批次 IC 組
      '綠色格 ＝ 系統按排表偏好微調的'],
    ['系統改過的格，把滑鼠停在上面會看到它為甚麼改。'],
    // ⚠️ 第四十二輪批次 A 組：這一句以前是**假的**——系統當時只會用
    // 第一次那個快照。現在真的做得到（見 `resolveSuggestionStartPoint_()`），
    // 而且有測試釘住。任何一句「系統會…」都要有一條測試證明它真的會。
    ['改完可以回介面再按一次「請系統幫我調整」，'
      + '系統會重新讀這一張表做起點再算一次。'],
    ['如果你改的是正式那一張職事表（不是這一張），'
      + '系統就會用正式那一張做起點。兩張都改過的話，它會問你要用哪一張。']
  ];
  legend.forEach(function (line, i) {
    const width = Math.max(3, line.length);
    sheet.getRange(i + 1, 1, 1, width).setValues(
      [line.concat(new Array(Math.max(0, width - line.length)).fill(''))]);
  });
  sheet.getRange(2, 1).setBackground(SUGGESTION_COLOR_MANUAL);
  sheet.getRange(2, 2).setBackground(SUGGESTION_COLOR_SYSTEM);
  sheet.getRange(2, 3).setBackground(SUGGESTION_COLOR_BOTH);
  // 第四十六輪批次 C4 組：第四格 ＝ 你改的、違反規則、系統沒有動。
  sheet.getRange(2, 4).setBackground(SUGGESTION_COLOR_MANUAL_VIOLATION);
  sheet.getRange(2, 5).setBackground(SUGGESTION_COLOR_WEIGHT);
  sheet.getRange(1, 1, legend.length, 1).setFontWeight('bold');

  const headerRow = legend.length + 1;

  // ── 表身（同正式表一樣的欄位）───────────────────────────────
  const grid = [layout.headers, layout.keys].concat(layout.rows);
  sheet.getRange(headerRow, 1, grid.length, layout.keys.length).setValues(grid);
  sheet.getRange(headerRow, 1, 1, layout.keys.length)
    .setFontWeight('bold').setBackground(GRID_COLORS.HEADER);
  sheet.hideRows(headerRow + 1);
  sheet.setFrozenRows(headerRow + 1);

  // ── 兩種底色 ＋ 逐格備註 ─────────────────────────────────────
  const dataStart = headerRow + 2;
  // ⚠️ 第四十三輪批次 C1：**上色的時候順手數。**
  //
  // 對話框那三個數字一定要由「實際上了色的格」數出來，
  // 不可以由 `manualKeys`／`systemKeys` 各自 `Object.keys().length` 算——
  // 那樣就是兩個真相來源，而現場那個 bug 正正是兩邊對不上。
  const colourCounts = { manual: 0, system: 0, both: 0, manualViolation: 0, weight: 0 };
  layout.rows.forEach(function (row, r) {
    const dateStr = String(row[0]);
    for (let c = 3; c < layout.keys.length; c++) {
      const key = String(layout.keys[c] || '');
      if (key.indexOf('#') === -1) continue;
      const parts = key.split('#');
      const cellKey = cellKey_(dateStr, parts[0], Number(parts[1]));
      const cell = sheet.getRange(dataStart + r, c + 1);
      // ⚠️ 第四十三輪批次 C1：**三種情況，三種顏色，一個都不可以蓋走。**
      //
      // 舊寫法是「系統改過的蓋過幹事改過的」。理由當時寫得很順：
      // 「對他來講最重要的資訊是『系統動過我改的那一格』」。
      // 但後果是對話框報的「黃色 N 格」在表上根本找不到——
      // 而幹事第一件事就是去表上找那 N 格。
      const isManual = built.manualKeys[cellKey] === true;
      const isSystem = built.systemKeys[cellKey] === true;
      const isBlocked = (built.blockedKeys || {})[cellKey] === true;
      // ⚠️ 「幹事改過、違反規則、系統冇動」要**排喺最前判斷**。
      // 佢一定同時係 `isManual`，所以放後面就會永遠被黃色蓋走，
      // 而對話框報嘅「橙色 N 格」喺表上一格都搵唔到——
      // 呢個正正就係第四十三輪 C1 嗰個 bug 嘅形狀。
      // 第八十二輪批次 IC 組：按排表偏好微調嘅格（只會係系統排嘅格，唔會同人手改過重疊）
      const isWeight = (built.weightKeys || {})[cellKey] === true;
      if (isBlocked) {
        cell.setBackground(SUGGESTION_COLOR_MANUAL_VIOLATION);
        colourCounts.manualViolation++;
      } else if (isWeight) {
        cell.setBackground(SUGGESTION_COLOR_WEIGHT);
        colourCounts.weight++;
      } else if (isManual && isSystem) {
        cell.setBackground(SUGGESTION_COLOR_BOTH);
        colourCounts.both++;
      } else if (isSystem) {
        cell.setBackground(SUGGESTION_COLOR_SYSTEM);
        colourCounts.system++;
      } else if (isManual) {
        cell.setBackground(SUGGESTION_COLOR_MANUAL);
        colourCounts.manual++;
      }
      if (built.notes[cellKey]) cell.setNote(built.notes[cellKey]);
    }
  });

  sheet.autoResizeColumns(1, layout.keys.length);

  // ⚠️ 第四十三輪批次 C3：欄闊同正式表一樣，用**同一個函式**。
  // 建議表就是要幹事在上面改，兩張表看起來不同會令他覺得是兩件事。
  try {
    applyGridColumnWidthsForA4_(sheet, layout, dataStart);
  } catch (err) {
    log_('WARN', 'writeSuggestionSheet_：未能設定欄寬（建議表本身已經建立好）：' + err.message);
  }

  // ⚠️ 第四十三輪批次 C2：**建議表都要有下拉選單。**
  // Ivan 就是要在這一張上面直接再改——正式表有選單而這一張沒有，
  // 他改到一半就會發現「這一張難用過那一張」。
  //
  // ⚠️ 機器鍵行**不是第 2 行**（表頂有圖例），所以要明確傳行號。
  // 失敗不可以令建議表建立失敗——選單是輔助。
  let dropdownResult = null;
  try {
    dropdownResult = applyNameDropdownsToSheet_(sheet, sheetName, headerRow + 1, quarterId);
  } catch (err) {
    log_('WARN', 'writeSuggestionSheet_：名單下拉選單套用不到（建議表本身已經建立好）：'
      + err.message);
    dropdownResult = { failed: true, error: err.message, columns: [], skipped: [] };
  }

  return { postNames: postNames, colourCounts: colourCounts, dropdownResult: dropdownResult };
}

/**
 * 供前端呼叫：〔接受這個建議版本〕。**會建立正式新版本。**
 *
 * ⚠️ 走的是 `materialiseManualEdits_()`——即是「儲存我的修改」那一條
 * 已經在真實環境跑過、而且第三十六／三十七輪逐個欄位修好過的路。
 * **不另寫一套建立版本的邏輯**：那樣就變成第六條路，而前面五條
 * 每一條都出過同一類的 bug。
 *
 * @param {string} quarterId 季度 ID
 * @returns {Object} 結果
 */
/**
 * ⚠️ 第四十三輪批次 A 組：**同一時間只可以有一個會改動資料的動作在跑。**
 *
 * 這個薄殼只做兩件事：檢查權限、拿鎖。真正的內容在下面那一個
 * `apiAcceptSuggestion_locked_()`。分開兩層是刻意的——把 `withMutationLock_()`
 * 塞進原本那個函式裡面，就要在它每一個 `return` 前面記得放鎖，
 * 而漏一個就會令整份試算表卡死到下一次執行為止。
 *
 * 理由的全文在 `src/MutationLock.gs` 檔頭。
 */
function apiAcceptSuggestion(quarterId) {
  assertWebAppRequestAllowed_();
  return withMutationLock_('接受建議版本', function () {
    return apiAcceptSuggestion_locked_(quarterId);
  });
}

function apiAcceptSuggestion_locked_(quarterId) {
  const versionNo = findLatestVersionNo_(quarterId);
  const sheetName = buildSuggestionSheetName_(quarterId, versionNo);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName(sheetName)) {
    throw new Error(buildThreePartMessage_(
      '找不到建議表「' + sheetName + '」。',
      '甚麼都沒有改動。',
      ['可能已經接受過或者放棄過了，按「重新整理」看看',
        '或者再按一次「請系統幫我調整」']));
  }

  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const context = buildFineTuneContext_(quarterId, versionNo);
  // ⚠️ 建議表**就是**這一次要儲存的 grid。把它當成 gridValues 餵落去，
  // 下游那一條路就完全不用知道有「建議表」這一回事。
  context.gridValues = readGridTextFromSheet_(sheetName, timezone);
  // 第七十七輪批次 EC 組：人手／系統各改咗幾多格——用建立建議表嗰陣記低嘅數字（唔另寫一套比對）。
  // ⚠️ 要喺建立新版本**之前**讀：建立新版本嗰陣建議表會被清走。舊建議表冇數字 ⇒ null，來源照寫「系統調整」。
  const fp = readSuggestionFingerprints_(sheetName);
  const resolved = resolveAuthoritativeState_(
    context, STATE_SOURCE.GRID_OVERLAY, 'apiAcceptSuggestion');
  // ⚠️ 第七十八輪批次 FC 組：**「類型」欄（每週標題）嘅改動都要帶入新版本。**
  //
  // 現場（第七十七輪回歸 G9／G10）：〔檢查我的改動〕話「你改了這 5 格」（包括類型），
  // 接受建議之後只存咗 4 格，新一版類型返返原本——類型嗰格靜靜丟咗。
  // 用同〔檢查我的改動〕同一份 `detectWeekTitleChanges_()`：正式表上改嘅（`resolved.titleChanges`），
  // 加建議表上另外改嘅（同一週以建議表為準）。
  const titleChanges = mergeWeekTitleChanges_(resolved.titleChanges, detectWeekTitleChanges_({
    gridTypeValues: readSuggestionTypeColumn_(sheetName, timezone),
    gridRender: context.gridRender
  }));
  // 人手格數包括類型改動（同〔檢查我的改動〕「你改了這 N 格」一致）
  const changeCounts = fp && fp.counts
    ? { manual: fp.counts.manual + titleChanges.length, system: fp.counts.system, startPoint: null } : null;
  // 第七十五輪批次 CE 組：勾咗「這一季臨時幫手」嘅名唔擋；未決定嘅先擋。
  const acceptIndex = readCellDecisionIndex_(quarterId, timezone);
  const undecided = resolved.unresolved.filter(function (u) {
    return !acceptIndex.isTempHelper(u.serviceDate + '|' + u.postId + '|' + u.slotIndex, u.text);
  });
  if (undecided.length > 0) {
    throw new Error(buildThreePartMessage_(
      '建議表上有 ' + undecided.length + ' 格的名字在名單上找不到，而且你還沒有決定。',
      '甚麼都沒有儲存，建議表也留着沒有動。',
      ['按〔檢查我的改動〕，在「名單上找不到的名字」選〔加入名單〕或者勾「這一季臨時幫手，不加入名單」',
        '或者回去建議表把那幾格改成正確的寫法，再按一次接受']));
  }

  // ⚠️ 第四十三輪批次 B 組：零改動要**在這裡擋住並且講人話**。
  // 不擋的話，下游 `materialiseManualEdits_()` 會拋一句寫給開發者看的
  // 「沒有收到任何人手改動，不應該建立新版本」——幹事看見那一句
  // 只會以為系統壞了，而其實是他沒有東西可以儲存。
  if (resolved.changes.length === 0 && titleChanges.length === 0) {
    discardSuggestionSheet_(quarterId, versionNo);
    return {
      ok: false,
      nothingToDo: true,
      versionNo: versionNo,
      baseVersionNo: versionNo,
      cellCount: 0,
      savedChanges: [],
      message: '建議表的內容與第 ' + versionNo + ' 版一模一樣，沒有東西可以儲存。'
        + '那一張建議表已經清除，職事表一格都沒有改動。'
    };
  }

  // 第七十八輪批次 FC 組：同〔儲存〕一樣，每週標題先寫入 ServiceDates.Title，下面建立新一版嗰陣就會用到
  if (titleChanges.length > 0) {
    writeWeekTitles_(quarterId, titleChanges, timezone, 'apiAcceptSuggestion');
  }
  const created = materialiseManualEdits_(
    context, resolved.changes, resolved.state, 'apiAcceptSuggestion',
    { titleChangeCount: titleChanges.length });
  // ⚠️ 參數次序：第 7 個係 isProtected，第 8 個先係 notes。
  // 傳漏一個就會把說明寫落「有冇保護」嗰一欄，而畫面睇落完全正常。
  // 第八十八輪批次：新版本的父版本＝建議所根據的版本（versionNo）；用具名變數，參數次序檢查才分得出
  const parentVersionNo = versionNo;
  registerVersion_(
    quarterId, created.versionNo, created.sheetName,
    // 第七十五輪批次 CH 組：版本下拉要分得出「系統調整」同「人手改動」
    VERSION_VALUES.BASIS_SUGGESTION, parentVersionNo, 0, false,
    '接受系統建議版本：' + resolved.changes.length + ' 格'
      + (titleChanges.length > 0 ? '、每週標題 ' + titleChanges.length + ' 週' : '')
      + (changeCounts ? '（人手 ' + changeCounts.manual + '、系統 ' + changeCounts.system + '）' : ''),
    changeCounts);

  // ⚠️ 建議表一定要清走。留著的話會積落一堆 `_建議`，
  // 而下一次幹事分不清哪一張是最新的。
  discardSuggestionSheet_(quarterId, versionNo);

  // 第七十八輪批次 FB 組：幹事喺正式表（第 versionNo 版嗰張）改過嘅格，還原成第 versionNo 版
  const baseSheetRestore = restoreBaseSheetAfterNewVersion_(quarterId, versionNo, 'apiAcceptSuggestion');

  const publish = tryPublishPublicRoster_(quarterId);

  writeAuditLog_({
    action: 'SUGGESTION_ACCEPTED',
    targetSheet: created.sheetName,
    targetCell: '',
    oldValue: 'v' + versionNo,
    newValue: 'v' + created.versionNo + '（' + created.cellCount + ' 格）'
  });

  // ⚠️ 第四十二輪批次 D 組：**逐格列出來**，不是只給一個數字。
  // 「已經接受建議，儲存成第 10 版（2 格改動）」證明不到系統動的
  // 就是他改的那兩格。三個儲存出口共用 `buildSavedChangeRows_()`。
  const acceptPostNames = {};
  (context.posts || []).forEach(function (p) { acceptPostNames[p.postId] = p.postNameTC; });

  return {
    ok: true,
    versionNo: created.versionNo,
    baseVersionNo: versionNo,
    baseSheetRestoreFailed: baseSheetRestore.failed,
    cellCount: created.cellCount,
    savedChanges: buildSavedChangeRows_(
      (resolved.changes || []).map(function (c) {
        return {
          serviceDate: c.serviceDate, postId: c.postId, slotIndex: c.slotIndex,
          fromName: c.originalName, toName: c.manualText
        };
      }), acceptPostNames, 'MANUAL').concat(buildWeekTitleChangeRows_(titleChanges)),
    publishFailed: publish.failed,
    publishError: publish.message,
    message: '已經接受建議，儲存成第 ' + created.versionNo + ' 版（'
      + created.cellCount + ' 格改動）。'
  };
}

/**
 * 供前端呼叫：〔放棄，回到我自己那一版〕。**只刪建議表。**
 * @param {string} quarterId 季度 ID
 * @returns {Object} 結果
 */
function apiDiscardSuggestion(quarterId) {
  assertWebAppRequestAllowed_();
  return discardSuggestion_(quarterId);
}

/** `apiDiscardSuggestion()` 的內容；〔貼上指令〕的「放棄調整」亦用這一支。 */
function discardSuggestion_(quarterId) {
  const versionNo = findLatestVersionNo_(quarterId);
  const removed = discardSuggestionSheet_(quarterId, versionNo);
  return {
    ok: true,
    removed: removed,
    message: removed
      ? '已經放棄建議版本。你自己那一版（職事表上的內容）一格都沒有改過。'
      : '本來就沒有建議表。甚麼都沒有改動。'
  };
}

/**
 * 刪走建議表。找不到不算錯——可能已經接受過或者放棄過。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @returns {boolean} 有沒有真的刪走
 */
function discardSuggestionSheet_(quarterId, versionNo) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(buildSuggestionSheetName_(quarterId, versionNo));
  if (!sheet) return false;
  ss.deleteSheet(sheet);
  return true;
}

/**
 * 供前端呼叫：這一季現在有沒有建議表。**純讀取。**
 *
 * ⚠️ 主流程要用它來決定第 2 步顯示甚麼。有建議表而畫面不講，
 * 幹事會在正式表上改，然後發現改動不見了（因為下一次調整會以建議表為起點）。
 *
 * @param {string} quarterId 季度 ID
 * @returns {Object} {hasSuggestion, sheetName, url}
 */
function apiGetSuggestionState(quarterId) {
  assertWebAppRequestAllowed_('apiGetSuggestionState');
  const versionNo = findLatestVersionNo_(quarterId);
  if (versionNo < 0) return { hasSuggestion: false, sheetName: '', url: '' };
  const sheetName = buildSuggestionSheetName_(quarterId, versionNo);
  const has = !!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  return {
    hasSuggestion: has,
    sheetName: has ? sheetName : '',
    url: has ? buildGridSheetUrl_(sheetName) : ''
  };
}

/* ═════════════════════════════════════════════════════════════════════
 * 第四十二輪批次 A 組：**每一次撳〔請系統幫我調整〕都要重新讀當下的表。**
 * ═════════════════════════════════════════════════════════════════════
 *
 * ─────────────────────────────────────────────────────────────────────
 * 現場（2026-08-21 晚）
 * ─────────────────────────────────────────────────────────────────────
 *
 *   1. 改兩格 → 撳調整 → 建議表出現，報「你自己改過的（2 格）」
 *   2. 撳〔稍後再決定〕
 *   3. **在正式那一張職事表再改另外兩格**
 *   4. 再撳調整 ⇒ 系統仍然報 2 格，把第 3 步那兩格當成不存在
 *
 * 成因：上一輪寫成「建議表存在 ⇒ 一律以建議表做起點」。
 * 而建議表是第 1 步那一刻的**快照**——幹事之後在正式表上改的東西
 * 完全不在裡面。
 *
 * ⚠️ 但真正嚴重的不是漏了兩格，是**建議表上面自己寫住**：
 *
 *   「改完可以回介面再撳一次『請系統幫我調整』，
 *     系統會用你改完之後這一版做起點再算一次。」
 *
 * 介面明文承諾了一件系統不會做的事。**這比沒有這個功能更差**——
 * 沒有功能他會自己想辦法，有一句假承諾他會相信它，然後照著做，
 * 而系統靜靜地做另一件事。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 這一輪的做法
 * ─────────────────────────────────────────────────────────────────────
 *
 * 起點不再靠「建議表在不在」猜，改成**逐張表比對指紋**：
 *
 * | 正式表改過 | 建議表改過 | 起點 |
 * |---|---|---|
 * | ✗ | ✗ | 建議表（重撳一次結果一樣，這樣最穩定） |
 * | ✓ | ✗ | **正式表**（就是現場那個情況） |
 * | ✗ | ✓ | 建議表 |
 * | ✓ | ✓ | **問幹事**，不自己揀 |
 *
 * ⚠️ 最後那一行是刻意的。兩張表都改過的時候，任何一個自動選擇都會
 * 靜靜丟掉他其中一批改動——而他不會知道。**寧可多問一次。**
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️ 指紋放在哪裡，為什麼
 * ─────────────────────────────────────────────────────────────────────
 *
 * 放在**建議表自己最底那一行**（`[起點指紋]` 開頭），不是
 * `PropertiesService`。理由：
 *
 *   • Properties 是一份**離開了那張表的**狀態。幹事手動刪走建議表之後，
 *     Properties 仍然留著一組指向一張不存在的表的指紋——
 *     那正正是這個專案一直在殺的「兩個真相來源」。
 *   • 指紋跟表一齊生、一齊死，就不可能對不上。
 *
 * ⚠️ 那一行讀不到（舊的建議表、或者被人刪走了）⇒ **當成兩張都改過**，
 * 即是問幹事。不可以猜——猜錯的代價是靜靜丟掉他的改動。
 */

/**
 * 一份 grid 文字的指紋。**同一份內容一定出同一個字串。**
 *
 * ⚠️ 一定要排序。`Object.keys()` 的次序在規格上沒有保證，
 * 靠它的話，同一份內容有機會算出兩個指紋 ⇒ 系統會以為幹事改過，
 * 然後每次都問他一條沒有意義的問題。
 *
 * @param {Object.<string, string>} map `readGridTextFromSheet_()` 的結果
 * @returns {string} 指紋
 */
function fingerprintGridText_(map) {
  const keys = Object.keys(map || {}).sort();
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  keys.forEach(function (k) {
    // ⚠️ 第四十四輪批次：呢兩個分隔符本來係**原始控制字元**（0x00／0x01）
    // 直接嵌喺原始碼入面——`git` 因此把成個檔當成 binary（`grep` 搵唔到嘢），
    // 而任何一次編輯器來回都可能靜靜噉丟咗佢哋，令指紋整批變值。
    // 改成跳脫寫法：**算出嚟嘅值完全一樣**，只係唔再有原始控制字元。
    const s = k + '\u0000' + String(map[k] === undefined ? '' : map[k]) + '\u0001';
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = (h1 ^ c) * 16777619 >>> 0;
      h2 = (h2 + c * 31 + (h2 << 5)) >>> 0;
    }
  });
  return keys.length + '-' + h1.toString(16) + h2.toString(16);
}

/** 建議表最底那一行的標記。 */
const SUGGESTION_FINGERPRINT_MARK = '[起點指紋]';

/**
 * 把這一次的兩個指紋寫落建議表最底。
 *
 * ⚠️ `readGridTextFromSheet_()` 只收「第一欄係嚴格 `yyyy-MM-dd`」那些行，
 * 所以這一行不可能被當成資料讀入去。
 *
 * @param {Sheet} sheet 建議表
 * @param {string} gridFp 產生這一次建議的時候，正式表的指紋
 * @param {string} suggestionFp 剛剛寫好的建議表本身的指紋
 */
function writeSuggestionFingerprints_(sheet, gridFp, suggestionFp, counts) {
  const row = sheet.getLastRow() + 2;
  // 第七十七輪批次 EC 組：第 4、5 格＝幹事改咗幾多格、系統動咗幾多格（接受建議嗰陣寫入版本來源）
  const manual = counts ? Math.round(Number(counts.manual)) || 0 : '';
  const system = counts ? Math.round(Number(counts.system)) || 0 : '';
  sheet.getRange(row, 1, 1, 5).setValues([[SUGGESTION_FINGERPRINT_MARK, gridFp, suggestionFp, manual, system]]);
  sheet.hideRows(row);
}

/**
 * 讀返那兩個指紋。**讀不到就回 `null`，不猜。**
 *
 * @param {string} sheetName 建議表名稱
 * @returns {{gridFp: string, suggestionFp: string, counts: ?{manual: number, system: number}}|null}
 *   `counts`＝建立建議表嗰陣幹事改咗幾多格、系統動咗幾多格（第七十七輪批次 EC 組）；舊建議表冇 ⇒ null
 */
function readSuggestionFingerprints_(sheetName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return null;
  const lastRow = sheet.getLastRow();
  for (let r = lastRow; r >= 1 && r > lastRow - 6; r--) {
    const row = sheet.getRange(r, 1, 1, 5).getValues()[0];
    if (String(row[0] || '').trim() !== SUGGESTION_FINGERPRINT_MARK) continue;
    const gridFp = String(row[1] || '').trim();
    const suggestionFp = String(row[2] || '').trim();
    if (!gridFp || !suggestionFp) return null;
    const manual = String(row[3] === null || row[3] === undefined ? '' : row[3]).trim();
    const system = String(row[4] === null || row[4] === undefined ? '' : row[4]).trim();
    const counts = manual === '' || system === '' || isNaN(Number(manual)) || isNaN(Number(system))
      ? null : { manual: Number(manual), system: Number(system) };
    return { gridFp: gridFp, suggestionFp: suggestionFp, counts: counts };
  }
  return null;
}

/** 起點的兩種來源。 */
const SUGGESTION_START = { GRID: 'GRID', SUGGESTION: 'SUGGESTION' };

/**
 * 這一次要以哪一張表做起點。**每一次撳都重新讀，不重用任何快照。**
 *
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {string=} requested 幹事在「兩張都改過」的小窗揀了哪一張
 * @returns {Object} {source, needsChoice, gridChanged, suggestionChanged, ...}
 */
function resolveSuggestionStartPoint_(quarterId, versionNo, requested) {
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const gridName = buildRosterSheetName_(quarterId, versionNo);
  const suggestionName = buildSuggestionSheetName_(quarterId, versionNo);
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const base = {
    gridSheetName: gridName,
    suggestionSheetName: suggestionName,
    versionNo: versionNo
  };

  if (!ss.getSheetByName(suggestionName)) {
    // 冇建議表 ⇒ 起點一定係正式表。冇任何歧義。
    return Object.assign({}, base, {
      source: SUGGESTION_START.GRID,
      hasSuggestion: false,
      needsChoice: false,
      gridChanged: false,
      suggestionChanged: false,
      reason: 'NO_SUGGESTION'
    });
  }

  const gridFpNow = fingerprintGridText_(readGridTextFromSheet_(gridName, timezone));
  const suggestionFpNow = fingerprintGridText_(readGridTextFromSheet_(suggestionName, timezone));
  const stored = readSuggestionFingerprints_(suggestionName);

  // ⚠️ 幹事明確揀過就照佢揀嗰個。呢個係「兩張都改過」嗰個小窗嘅答案。
  if (requested === SUGGESTION_START.GRID || requested === SUGGESTION_START.SUGGESTION) {
    return Object.assign({}, base, {
      source: requested,
      hasSuggestion: true,
      needsChoice: false,
      gridChanged: !stored || stored.gridFp !== gridFpNow,
      suggestionChanged: !stored || stored.suggestionFp !== suggestionFpNow,
      reason: 'OPERATOR_CHOSE'
    });
  }

  if (!stored) {
    // ⚠️ 讀唔到指紋（舊嘅建議表、或者最底嗰行俾人刪咗）
    // ⇒ 唔可以猜。問返幹事。
    return Object.assign({}, base, {
      source: '',
      hasSuggestion: true,
      needsChoice: true,
      gridChanged: true,
      suggestionChanged: true,
      reason: 'NO_FINGERPRINT'
    });
  }

  const gridChanged = stored.gridFp !== gridFpNow;
  const suggestionChanged = stored.suggestionFp !== suggestionFpNow;

  if (gridChanged && suggestionChanged) {
    return Object.assign({}, base, {
      source: '',
      hasSuggestion: true,
      needsChoice: true,
      gridChanged: true,
      suggestionChanged: true,
      reason: 'BOTH_CHANGED'
    });
  }

  return Object.assign({}, base, {
    // 兩張都冇改過 ⇒ 用建議表（重撳一次結果一樣，最穩定）。
    // 只有正式表改過 ⇒ 用正式表（就係現場嗰個情況）。
    source: gridChanged ? SUGGESTION_START.GRID : SUGGESTION_START.SUGGESTION,
    hasSuggestion: true,
    needsChoice: false,
    gridChanged: gridChanged,
    suggestionChanged: suggestionChanged,
    reason: gridChanged ? 'GRID_CHANGED'
      : (suggestionChanged ? 'SUGGESTION_CHANGED' : 'NEITHER_CHANGED')
  });
}

/**
 * 起點那一句人話。**畫面上一定要講**，讓幹事一眼核對得到。
 * @param {Object} start `resolveSuggestionStartPoint_()` 的結果
 * @returns {string} 一句
 */
function describeSuggestionStart_(start) {
  if (start.source === SUGGESTION_START.SUGGESTION) {
    return '這一次的起點是建議表「' + start.suggestionSheetName + '」'
      + (start.suggestionChanged ? '（你在上面改過）' : '（跟上一次一樣，沒有改過）') + '。';
  }
  return '這一次的起點是職事表「' + start.gridSheetName + '」（第 '
    + start.versionNo + ' 版）'
    + (start.gridChanged ? '，包括你剛才在上面改的那幾格' : '') + '。';
}

/**
 * 第四十三輪批次 B 組：清走**其他版本**那些建議表。
 *
 * ⚠️ 只清「不是這一版」那些。這一版自己那一張要留著——
 * 幹事有可能正正是在那一張上面改東西。
 *
 * ⚠️ 名字比對要**嚴格**：`Roster_<季度>_v<數字>_建議`。
 * 用 `indexOf('_建議')` 之類的寬鬆比對，會連幹事自己開的
 * 「2028T1_建議名單」這種表都刪掉——刪一張他自己的表，
 * 比留低幾張過時的建議表差得多。
 *
 * @param {string} quarterId 季度 ID
 * @param {number} keepVersionNo 要留低那一版
 * @returns {string[]} 清走了哪幾張
 */
function discardStaleSuggestionSheets_(quarterId, keepVersionNo) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const prefix = SHEET_PREFIXES.ROSTER + quarterId + '_v';
  const keep = buildSuggestionSheetName_(quarterId, keepVersionNo);
  const removed = [];
  ss.getSheets().forEach(function (sheet) {
    const name = sheet.getName();
    if (name === keep) return;
    if (name.indexOf(prefix) !== 0) return;
    const rest = name.slice(prefix.length);
    if (!/^\d+_建議$/.test(rest)) return;
    ss.deleteSheet(sheet);
    removed.push(name);
  });
  if (removed.length > 0) {
    log_('INFO', '清除過時的建議表：' + removed.join('、'));
  }
  return removed;
}

/**
 * 第四十三輪批次 D 組：**「⚠ 未能安排」那些格，也試著找人填。**
 *
 * ═════════════════════════════════════════════════════════════════════
 * Ivan 的原話
 * ═════════════════════════════════════════════════════════════════════
 *
 * > 系統幫我調整 → 為什麼不安排那些「⚠ 未能安排」？它應該做得到。
 *
 * 他是對的。`proposeMinimalFix_()` 本來只處理「幹事改動造成的規則違反」
 * ——一格**根本沒有人**不算違反（`findStateViolations_()` 開頭第一句就是
 * `if (!cell.personId) return;`），所以那些格由頭到尾沒有被看過一眼。
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️ 哪些格**不算**「未能安排」
 * ─────────────────────────────────────────────────────────────────────
 *
 * 三種留白是**正常的**，一格都不可以自動派人：
 *
 *   `NO_AUTO_GENERATE`　　講員／翻譯／獻花——本來就是人手填
 *   結構性不適用　　　　　例如非首主日的聖餐襄禮
 *   特別主日跳過　　　　　那一週那個崗位由別的單位負責
 *
 * 派人落去這三種格，是**製造**一個錯，不是修一個錯。
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️ 找不到人的格要講出來，而且要講**為什麼**
 * ─────────────────────────────────────────────────────────────────────
 *
 * 只講「還有 N 格填不到」，幹事下一步做什麼都不知道。
 * `findReplacementPerson_()` 本來就分得出三種原因（沒有合資格的人／
 * 全部都超出次數上限／全部都會造成新的違反），照實轉出去。
 */

/** 一次最多為幾多格空格找人。理由見下面。 */
/* ═════════════════════════════════════════════════════════════════════
 * 第八十二輪批次 IC 組：〔請系統幫我調整〕按排表偏好微調
 * ═════════════════════════════════════════════════════════════════════
 *
 * 修好違規、填好空格之後**另做一步**：每一項生效中嘅偏好（`readActivePersonPostWeights_()`，
 * 參考日期＝季度開始日，同生成一樣嘅優先次序）比較目標次數（`computeWeightTarget_()`）同實際次數：
 *   少過目標 ⇒ 喺嗰個崗位搵一格**系統排嘅格**換成呢個人
 *   多過目標 ⇒ 把佢喺嗰個崗位一格系統排嘅格，換畀另一位合資格、負荷較低嘅人
 *
 * 只郁「系統排嘅格」：幹事改過、已保留、已放行、臨時幫手、人手填崗位（AutoGenerate=FALSE）、
 * 人手來源（`HUMAN_ASSIGN_SOURCES`）、今次調整已經改過嘅格一律唔郁。
 * 每一次換人都要通過全部規則（`findStateViolations_()` 唔可以多一個新違規——包括其他人）
 * 同次數上限（`exceedsAssignmentLimit_()`）；換人揀選用 `rankReplacementCandidates_()`（第六十五輪 Z 組嗰套）。
 * 每項偏好換到目標為止；唔會令另一位有偏好嘅人偏離佢嘅目標；全部次序固定 ⇒ 同一個輸入同一個結果。
 */

/**
 * 第八十二輪批次 IB 組：〔請系統幫我調整〕「這一次會處理」——〔檢查我的改動〕、「調整之前」視窗、
 * 結果窗**同一支**。用調整之前嘅狀態算：
 *   你在表上改了 N 格（逐格）；「不能服侍的日期」令這一版 K 格的人那一日不能服侍（逐格，系統會換人）；
 *   這一季生效中的排表偏好 P 項；空格 B 格（系統會試填）
 * 讀唔到偏好 ⇒ `weights.error`（唔拋）。
 * @param {string} quarterId 季度 ID
 * @param {Object} context fine-tune context
 * @param {{changes: Object[], violations: Object[], manualState: Object[]}} analysis 調整之前
 * @param {string} timezone 時區
 * @returns {Object}
 */
function buildAdjustWillHandle_(quarterId, context, analysis, timezone) {
  const postNameOf = function (postId) {
    const p = findPostById_(context.posts, postId);
    return p ? p.postNameTC : postId;
  };
  // 第八十四輪批次 KB 組：同〔檢查我的改動〕同一支；每週標題另列（系統不會調整）
  const myRows = buildMyChangeRows_(context, analysis.changes, analysis.titleChanges);
  const gridChanges = myRows.cells;
  const unavailableCells = (analysis.violations || []).filter(function (v) {
    return v.ruleId === RULE_IDS.UNAVAILABLE;
  }).map(function (v) {
    const personName = nameOfPersonId_(context, v.personId);
    return { serviceDate: v.serviceDate, postNameTC: postNameOf(v.postId), slotIndex: v.slotIndex,
      personName: personName,
      // 第八十三輪批次 JB 組：同結果窗「系統修好的格」同一套原因字眼
      reason: systemFixReasonText_(v.ruleId, '', personName, v.reason) };
  });
  let weights = { count: 0, items: [], error: '' };
  try {
    const w = readWeightsForQuarterTune_(quarterId, timezone);
    weights = {
      count: w.rows.length,
      items: w.rows.map(function (r) {
        return { personName: nameOfPersonId_(context, r.personId), postNameTC: postNameOf(r.postId),
          adjust: r.adjust, preferenceText: describeWeightPreference_(r), target: r.target };
      }),
      error: ''
    };
  } catch (err) {
    log_('WARN', 'buildAdjustWillHandle_ 讀不到排表偏好：' + err.message);
    weights.error = err.message;
  }
  let blankCount = 0;
  try {
    blankCount = listGenuineBlankCells_(analysis.manualState || [], context).length;
  } catch (err) {
    log_('WARN', 'buildAdjustWillHandle_ 數不到空格：' + err.message);
  }
  return { gridChanges: gridChanges, titleChanges: myRows.titles, unavailableCells: unavailableCells,
    weights: weights, blankCount: blankCount };
}

/**
 * 第八十四輪批次 KB 組：幹事喺表上改咗嘅格——〔檢查我的改動〕（兩段相加）同「這一次會處理」
 *（格、每週標題分開兩行）**同一個計算來源**，唔各自 map。
 * @param {Object} context fine-tune context（要 `posts`）
 * @param {Object[]} changes `resolveAuthoritativeState_()` 嘅 `changes`
 * @param {Object[]=} titleChanges `resolveAuthoritativeState_()` 嘅 `titleChanges`
 * @returns {{cells: Object[], titles: Object[]}}
 */
function buildMyChangeRows_(context, changes, titleChanges) {
  const postNames = {};
  (context.posts || []).forEach(function (p) { postNames[p.postId] = p.postNameTC; });
  return {
    cells: (changes || []).map(function (c) {
      return {
        serviceDate: c.serviceDate,
        postNameTC: postNames[c.postId] || c.postId,
        slotIndex: c.slotIndex,
        // ⚠️ 空白要講得出是空白。寫一個空字串落畫面，
        // 幹事會以為系統壞了或者自己看漏。
        fromName: c.originalName || '（空白）',
        toName: c.manualText || '（空白）'
      };
    }),
    titles: buildWeekTitleChangeRows_(titleChanges).map(function (t) {
      return { serviceDate: t.serviceDate, postNameTC: t.postNameTC, slotIndex: t.slotIndex,
        isTitle: true, fromName: t.fromName, toName: t.toName };
    })
  };
}

/** 沒有原因文字時的說法——備註不可以寫規則代號（第一百二十輪 BD 組）。 */
const RULE_REASON_UNKNOWN_TEXT = '不符合排表規則';

/**
 * 第八十三輪批次 JB 組：系統改一格嘅原因（人話）——「調整之前」同結果窗共用，唔各自寫。
 * @param {string} ruleId 違反咗嘅規則（填空格時可以空）
 * @param {string} kind 建議種類（`FILL_GAP`＝空格，系統填上）
 * @param {string} personName 原本嗰個人
 * @param {string=} fallback 其他規則嘅原因句（`reason`）
 * @returns {string}
 */
function systemFixReasonText_(ruleId, kind, personName, fallback) {
  if (kind === 'FILL_GAP') return '空格，系統填上';
  // 第八十五輪批次 LD 組：為了填空格把這一格的人調開
  if (kind === 'MAKE_ROOM') return '騰出人手填空格';
  // 第一百一十八輪批次 ZA 組：換主席時報告一併換
  if (kind === 'PAIR_ANNOUNCE') return fallback || ruleId || '';
  if (ruleId === RULE_IDS.UNAVAILABLE) return (personName ? personName + ' ' : '') + '該日不能服侍';
  if (ruleId === RULE_IDS.NO_CONSECUTIVE) return '連續兩週';
  if (ruleId === RULE_IDS.ELIGIBILITY) return '不在這個崗位的名單上';
  return fallback || ruleId || '';
}

/** 一次調整最多按偏好換幾多格（安全上限；正常一季遠低過呢個數）。 */
const WEIGHT_TUNE_MAX_MOVES = 30;

/**
 * 呢一季生效中嘅排表偏好（參考日期＝季度開始日；有基準先有目標次數）。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {{rows: Object[]}}
 */
function readWeightsForQuarterTune_(quarterId, timezone) {
  const quarterRow = findQuarter_(quarterId);
  const refDate = quarterRow ? toDateString_(quarterRow[COLUMNS.QUARTERS.START_DATE], timezone) : '';
  return readActivePersonPostWeights_(refDate, timezone, buildWeightBaselineData_(quarterId, timezone));
}

/**
 * 按偏好微調。**唔改傳入嘅 state**——回一串換人（呼叫端自己套落去）。
 * @param {Object} context fine-tune context
 * @param {Object[]} state 修好違規、填好空格之後嘅狀態
 * @param {{weights: {rows: Object[]}, protectedKeys: Object.<string, boolean>}} opts
 * @returns {{moves: Object[], unmet: Object[], outcomes: Object[]}} `outcomes`（第八十四輪批次 KC 組）：
 *   每一項生效中嘅偏好一句——`TUNED` 微調了 N 格／`MET` 已達到目標，不用微調／`UNMET` 做不到（原因）
 */
function proposeWeightFineTune_(context, state, opts) {
  const o = opts || {};
  const protectedKeys = o.protectedKeys || {};
  const byWeightKey = function (a, b) {
    const ka = a.personId + '|' + a.postId;
    const kb = b.personId + '|' + b.postId;
    return ka < kb ? -1 : (ka > kb ? 1 : 0);
  };
  const hasTarget = function (w) { return w.target !== null && w.target !== undefined && !isNaN(Number(w.target)); };
  const allRows = ((o.weights && o.weights.rows) || []).slice().sort(byWeightKey);
  const rows = allRows.filter(hasTarget);
  const moves = [];
  const unmet = [];
  const outcomes = [];
  const postName = function (postId) {
    const p = findPostById_(context.posts, postId);
    return p ? p.postNameTC : postId;
  };
  // 第八十四輪批次 KC 組：算唔到目標嘅偏好都要有一句（唔可以靜靜冇咗）
  allRows.filter(function (w) { return !hasTarget(w); }).forEach(function (w) {
    outcomes.push({ personId: w.personId, postId: w.postId, kind: 'UNMET', moveCount: 0,
      text: nameOfPersonId_(context, w.personId) + '的' + postName(w.postId) + '：算不到這一季的目標次數，系統沒有按它微調。' });
  });
  if (rows.length === 0) return { moves: moves, unmet: unmet, outcomes: outcomes };

  const weightByKey = {};
  rows.forEach(function (w) { weightByKey[w.personId + '|' + w.postId] = w; });
  const originalByKey = {};
  (context.original || []).forEach(function (a) {
    originalByKey[cellKey_(a.serviceDate, a.postId, a.slotIndex)] = a;
  });
  const autoByPost = (context.gridRender && context.gridRender.autoGenerateByPostId) || {};
  const keyOf = function (s) { return cellKey_(s.serviceDate, s.postId, s.slotIndex); };
  const movedKeys = {};
  let work = state.map(function (s) { return Object.assign({}, s); });

  const isSystemCell = function (s) {
    const k = keyOf(s);
    if (protectedKeys[k] || movedKeys[k] || s.isManual) return false;
    if (autoByPost[s.postId] === false) return false;
    if (isCombinedNoAutoCell_(context, s.serviceDate, s.postId)) return false; // 第一百一十八輪批次 ZB 組
    const orig = originalByKey[k];
    if (orig && HUMAN_ASSIGN_SOURCES.indexOf(String(orig.assignSource || '')) !== -1) return false;
    return true;
  };
  // 第一百二十二輪批次 DA 組：合堂主日跟主席的格不可以單獨按偏好換人（換主席時才一併換）
  const isMovable = function (s) { return isSystemCell(s) && !combinedFollowPairOn_(context, s.serviceDate, s.postId); };
  const countOf = function (personId, postId) {
    return work.filter(function (s) { return s.personId === personId && s.postId === postId; }).length;
  };
  const loadOf = function (personId) {
    return work.filter(function (s) { return s.personId === personId; }).length;
  };
  // 同一格、同一條規則、**同一個人** ⇒ 同一個違反（換咗人之後嗰格嘅違反係另一個人嘅，算新）
  const vKey = function (v) { return violationKey_(v) + '|' + String(v.personId || ''); };
  const existing = {};
  findStateViolations_(work, context).forEach(function (v) { existing[vKey(v)] = true; });
  // 另一位有偏好嘅人會唔會因為呢一換而偏離佢嘅目標
  const breaksOther = function (personId, postId, delta) {
    const w = weightByKey[personId + '|' + postId];
    if (!w) return false;
    const c = countOf(personId, postId);
    return delta < 0 ? (c - 1 < Number(w.target)) : (c + 1 > Number(w.target));
  };
  const isCleanTrial = function (trial) {
    return findStateViolations_(trial, context).every(function (v) { return existing[vKey(v)]; });
  };
  // 第一百一十八輪批次 ZA 組：換主席要連報告一併換（pair）；報告那一格不是系統排的、或者會令另一項偏好偏離目標 ⇒ 不換
  const tryMove = function (key, newPersonId, cell) {
    const trial = substituteCell_(work, key, newPersonId);
    if (exceedsAssignmentLimit_(newPersonId, trial, context)) return null;
    if (isCleanTrial(trial)) return { state: trial, pairs: [] };
    const swapped = swapAllWithChair_(work, cell, newPersonId, context, {
      isLocked: function (c) { return !isSystemCell(c) || breaksOther(c.personId, c.postId, -1); },
      isClean: isCleanTrial
    });
    if (!swapped || swapped.pairs.some(function (pr) { return breaksOther(pr.personId, pr.postId, +1); })) return null;
    return swapped;
  };
  const apply = function (cell, toPersonId, w, direction) {
    const key = keyOf(cell);
    const done = tryMove(key, toPersonId, cell);
    if (!done) return false;
    moves.push({
      key: key, serviceDate: cell.serviceDate, postId: cell.postId, postNameTC: postName(cell.postId),
      slotIndex: cell.slotIndex, fromPersonId: cell.personId, toPersonId: toPersonId,
      fromName: nameOfPersonId_(context, cell.personId), toName: nameOfPersonId_(context, toPersonId),
      weightPersonId: w.personId, weightPostId: w.postId, direction: direction,
      label: nameOfPersonId_(context, w.personId) + '的' + postName(w.postId)
        + '（排表偏好' + (hasFixedTarget_(w) ? describeWeightPreference_(w)
          : (Number(w.adjust) > 0 ? '多' : '少') + Math.abs(Number(w.adjust)) + '次') + '，目標 ' + w.target + ' 次）'
    });
    movedKeys[key] = true;
    done.pairs.forEach(function (pr) {
      moves.push({
        key: pr.key, serviceDate: pr.serviceDate, postId: pr.postId, postNameTC: postName(pr.postId), slotIndex: pr.slotIndex,
        fromPersonId: pr.fromPersonId, toPersonId: pr.personId,
        fromName: nameOfPersonId_(context, pr.fromPersonId), toName: nameOfPersonId_(context, pr.personId),
        weightPersonId: w.personId, weightPostId: w.postId, direction: direction, paired: true,
        label: nameOfPersonId_(context, w.personId) + '的' + postName(w.postId) + '按偏好更換；' + pr.reason
      });
      movedKeys[pr.key] = true;
    });
    work = done.state;
    return true;
  };
  const describeUnmet = function (w, count, why) {
    unmet.push({
      personId: w.personId, postId: w.postId, target: Number(w.target), actual: count,
      text: nameOfPersonId_(context, w.personId) + '的' + postName(w.postId) + '：目標 ' + w.target + ' 次，現時 '
        + count + ' 次，' + why
    });
  };

  // 第八十四輪批次 KC 組：每一項偏好一句（微調了 N 格／已達到目標，不用微調／做不到）
  const recordOutcome = function (w, movesBefore, unmetBefore, count) {
    const n = moves.length - movesBefore;
    const label = nameOfPersonId_(context, w.personId) + '的' + postName(w.postId);
    if (unmet.length > unmetBefore) {
      outcomes.push({ personId: w.personId, postId: w.postId, kind: 'UNMET', moveCount: n, text: unmet[unmet.length - 1].text });
    } else if (count !== Number(w.target)) {
      // 撞到 `WEIGHT_TUNE_MAX_MOVES` 未做完
      describeUnmet(w, count, '這一次可以換的格數已到上限（' + WEIGHT_TUNE_MAX_MOVES + ' 格），未做完。');
      outcomes.push({ personId: w.personId, postId: w.postId, kind: 'UNMET', moveCount: n, text: unmet[unmet.length - 1].text });
    } else if (n > 0) {
      outcomes.push({ personId: w.personId, postId: w.postId, kind: 'TUNED', moveCount: n,
        text: label + '：微調了 ' + n + ' 格（目標 ' + w.target + ' 次，現時 ' + count + ' 次）' });
    } else {
      outcomes.push({ personId: w.personId, postId: w.postId, kind: 'MET', moveCount: 0,
        text: label + '：目標 ' + w.target + ' 次，現時 ' + count + ' 次，已達到目標，不用微調' });
    }
  };

  rows.forEach(function (w) {
    const movesBefore = moves.length;
    const unmetBefore = unmet.length;
    tuneOne(w);
    recordOutcome(w, movesBefore, unmetBefore, countOf(w.personId, w.postId));
  });
  outcomes.sort(byWeightKey);
  return { moves: moves, unmet: unmet, outcomes: outcomes };

  function tuneOne(w) {
    const target = Number(w.target);
    let count = countOf(w.personId, w.postId);
    const eligible = ((context.eligibility.byPost || {})[w.postId] || []).indexOf(w.personId) !== -1;
    // ── 少過目標：換一格系統排嘅格畀佢 ──
    while (count < target && moves.length < WEIGHT_TUNE_MAX_MOVES) {
      if (!eligible || !context.peopleById[w.personId]) {
        describeUnmet(w, count, '他不在這個崗位的事奉人員名單上，系統不可以排他。');
        return;
      }
      const cells = work.filter(function (s) {
        return s.postId === w.postId && s.personId && s.personId !== w.personId && isMovable(s)
          && !breaksOther(s.personId, s.postId, -1);
      }).sort(function (a, b) {
        // 負荷較高嘅人嗰格先換（令次數更平均）；同負荷 ⇒ 日期、位置
        const dl = loadOf(b.personId) - loadOf(a.personId);
        if (dl !== 0) return dl;
        return keyOf(a) < keyOf(b) ? -1 : (keyOf(a) > keyOf(b) ? 1 : 0);
      });
      let done = false;
      for (let i = 0; i < cells.length && !done; i++) done = apply(cells[i], w.personId, w, 'UP');
      if (!done) { describeUnmet(w, count, '找不到可以換而不違反規則的格。'); return; }
      count = countOf(w.personId, w.postId);
    }
    // ── 多過目標：把佢一格系統排嘅格換畀別人 ──
    while (count > target && moves.length < WEIGHT_TUNE_MAX_MOVES) {
      const cells = work.filter(function (s) {
        return s.postId === w.postId && s.personId === w.personId && isMovable(s);
      }).sort(function (a, b) { return keyOf(a) < keyOf(b) ? -1 : (keyOf(a) > keyOf(b) ? 1 : 0); });
      let done = false;
      for (let i = 0; i < cells.length && !done; i++) {
        const cell = cells[i];
        const pool = (context.eligibility.byPost || {})[w.postId] || [];
        const ranking = rankReplacementCandidates_(pool,
          { serviceDate: cell.serviceDate, postId: cell.postId, slotIndex: cell.slotIndex, personId: w.personId }, work, context);
        for (let j = 0; j < ranking.order.length && !done; j++) {
          const candidate = ranking.order[j];
          if (candidate === w.personId || !context.peopleById[candidate]) continue;
          if (breaksOther(candidate, w.postId, +1)) continue;
          done = apply(cell, candidate, w, 'DOWN');
        }
      }
      if (!done) { describeUnmet(w, count, '找不到可以換給別人而不違反規則的格。'); return; }
      count = countOf(w.personId, w.postId);
    }
  }
}

const GAP_FILL_MAX_CELLS = 40;

/**
 * 第一百一十八輪批次 ZA 組：把「換主席時一併換的報告」套入工作狀態（就地修改），並回傳要緊接着列出的那一項建議。
 * @param {Object} pair `findReplacementPerson_()` 回傳的 `paired`
 * @param {Object[]} workingState 工作狀態
 * @param {Object} context fine-tune context
 * @returns {Object} 建議（kind＝PAIR_ANNOUNCE）
 */
function applyPairedAnnounce_(pair, workingState, context) {
  workingState.forEach(function (s) {
    if (cellKey_(s.serviceDate, s.postId, s.slotIndex) !== pair.key) return;
    s.personId = pair.personId;
    s.freeText = '';
  });
  const post = findPostById_(context.posts, pair.postId);
  return {
    serviceDate: pair.serviceDate, postId: pair.postId, postNameTC: post ? post.postNameTC : pair.postId,
    slotIndex: pair.slotIndex, manualName: nameOfPersonId_(context, pair.fromPersonId),
    suggestedPersonId: pair.personId, suggestedName: nameOfPersonId_(context, pair.personId),
    brokenRuleId: pair.ruleId, kind: 'PAIR_ANNOUNCE', reason: pair.reason
  };
}


/**
 * 為「系統應該排但排不出」那些格找人。
 *
 * ⚠️ 每找到一個人就**當成已經生效**再算下一格——否則逐格獨立計算，
 * 兩格會指向同一個人而製造出新的違反。這跟
 * `proposeMinimalFixFromState_()` 修違反那一段是同一個做法。
 *
 * @param {Object} context fine-tune context
 * @param {Object[]} workingState 已經套用完「修違反」那一批的狀態
 * @param {{isLocked: function(Object): boolean}=} opts 補主席空格而要一併換報告時，哪些格不可以換
 * @returns {{proposals: Object[], unfillable: Object[], capped: boolean}}
 */
function proposeGapFills_(context, workingState, opts) {
  // ⚠️ 用共用嗰個定義（FineTune.gs）。三個地方各寫一次嘅話，
  // 三個數字會慢慢唔一樣，而幹事會以為系統時好時壞。
  const gaps = listGenuineBlankCells_(workingState, context);

  const proposals = [];
  let unfillable = [];
  // ⚠️ 有上限，而且**一定要講出來**。`findReplacementPerson_()` 每個候選人
  // 都會重跑一次整張表的規則檢查，幾十格 × 幾十個人就會撞爆
  // Apps Script 的六分鐘上限——而撞爆的樣子是「撳完之後什麼都沒有發生」。
  const capped = gaps.length > GAP_FILL_MAX_CELLS;
  const todo = capped ? gaps.slice(0, GAP_FILL_MAX_CELLS) : gaps.slice();

  // 途中可能加入新的一格（合堂主日的讀經），所以逐格取，不用 forEach
  const handleGap = function (cell) {
    const key = cellKey_(cell.serviceDate, cell.postId, cell.slotIndex);
    const post = findPostById_(context.posts, cell.postId);
    const found = findReplacementPerson_({
      serviceDate: cell.serviceDate,
      postId: cell.postId,
      slotIndex: cell.slotIndex,
      personId: ''
    }, workingState, context, opts);

    if (!found.personId) {
      unfillable.push({
        serviceDate: cell.serviceDate,
        postId: cell.postId,
        postNameTC: post ? post.postNameTC : cell.postId,
        slotIndex: cell.slotIndex,
        // ⚠️ 原因照實轉出去。「填不到」三個字對幹事完全沒有用——
        // 他要知道的是「去加一個人」還是「去改一改不能服侍的日期」。
        reason: found.reason || '系統找不到合資格而當日又排得到的人。'
      });
      return;
    }

    proposals.push({
      serviceDate: cell.serviceDate,
      postId: cell.postId,
      postNameTC: post ? post.postNameTC : cell.postId,
      slotIndex: cell.slotIndex,
      manualName: '',
      suggestedPersonId: found.personId,
      suggestedName: nameOfPersonId_(context, found.personId),
      brokenRuleId: '',
      kind: 'FILL_GAP',
      reason: combinedFollowPairOn_(context, cell.serviceDate, cell.postId)
        ? combinedFollowPhrase_(post ? post.postNameTC : '') + '，當日主席是 ' + nameOfPersonId_(context, found.personId) + '。'
        : '這一格本來排不出（⚠ 未能安排），系統找到 '
          + nameOfPersonId_(context, found.personId) + ' 可以做。'
    });

    workingState.forEach(function (s) {
      if (cellKey_(s.serviceDate, s.postId, s.slotIndex) !== key) return;
      s.personId = found.personId;
    });
    (found.pairs || []).forEach(function (pr) { proposals.push(applyPairedAnnounce_(pr, workingState, context)); });
    // 第一百二十二輪批次 DA 組：補上了主席而讀經未能一併填 ⇒ 讀經由等候變成空格，要列出原因
    if (hasCombinedFollowDates_(context)) {
      const known = {};
      todo.forEach(function (c) { known[cellKey_(c.serviceDate, c.postId, c.slotIndex)] = true; });
      listGenuineBlankCells_(workingState, context).forEach(function (c) {
        if (c.serviceDate === cell.serviceDate && !known[cellKey_(c.serviceDate, c.postId, c.slotIndex)]
            && combinedFollowPairOn_(context, c.serviceDate, c.postId)) todo.push(c);
      });
    }
  };
  for (let i = 0; i < todo.length; i++) handleGap(todo[i]);

  // 第八十五輪批次 LD 組：逐格找不到人的空格，再用人手檢查的網絡補（可能要把別格的人調開）——
  // 留空數不可以多過人手檢查算出的最少留空數。人手填的格不改。
  if (unfillable.length > 0) {
    let flow = { changes: [] };
    try {
      flow = augmentGapFillsWithStaffingFlow_(context, workingState);
    } catch (err) {
      log_('WARN', 'augmentGapFillsWithStaffingFlow_ 失敗，照舊逐格結果：' + err.message);
    }
    const filledByFlow = {};
    flow.changes.forEach(function (ch) {
      const post = findPostById_(context.posts, ch.postId);
      const toName = nameOfPersonId_(context, ch.to);
      if (!ch.from) filledByFlow[cellKey_(ch.serviceDate, ch.postId, ch.slotIndex)] = true;
      proposals.push({
        serviceDate: ch.serviceDate,
        postId: ch.postId,
        postNameTC: post ? post.postNameTC : ch.postId,
        slotIndex: ch.slotIndex,
        manualName: ch.from ? nameOfPersonId_(context, ch.from) : '',
        suggestedPersonId: ch.to,
        suggestedName: toName,
        brokenRuleId: '',
        kind: ch.from ? 'MAKE_ROOM' : 'FILL_GAP',
        reason: ch.from
          ? '為了令其他排不出的格有人，這一格改由 ' + toName + ' 做（原本的人調去填空格）。'
          : '這一格本來排不出（⚠ 未能安排），系統把其他格的人調開之後，' + toName + ' 可以做。'
      });
    });
    unfillable = unfillable.filter(function (u) { return !filledByFlow[cellKey_(u.serviceDate, u.postId, u.slotIndex)]; });
  }

  return {
    proposals: proposals,
    unfillable: unfillable,
    capped: capped,
    gapCount: gaps.length,
    triedCount: todo.length
  };
}

/**
 * 第四十四輪批次 A 組：**每一步都要講得出自己叫什麼名。**
 *
 * ═════════════════════════════════════════════════════════════════════
 * 為什麼要有這個
 * ═════════════════════════════════════════════════════════════════════
 *
 * Ivan 撳〔請系統幫我調整〕撞到三次同一句：
 *
 *     Failed due to illegal value in property: 1
 *
 * 那一句是 Google 那邊拋的，**完全講不出是哪一步、哪一格**。
 * 三輪過去，那三次的資訊量加起來仍然是零。
 *
 * ⚠️ 這個包裝不會令錯誤消失。它做的是把
 *
 *     Failed due to illegal value in property: 1
 *
 * 變成
 *
 *     要留意：在「寫入建議工作表」這一步出錯。
 *     系統原本的訊息：Failed due to illegal value in property: 1
 *     現在的情況：建議表沒有做好；職事表一格都沒有改動。
 *     你可以怎樣做：把上面整段複製給開發者⋯⋯
 *
 * 一句「是哪一步」，就把下一次的排查由三輪縮成一輪。
 *
 * ⚠️ **不可以吞掉。** 這裡一定要重新拋——吞掉就會變成
 * 「撳完什麼都沒有發生」，而那是最難查的一種失敗。
 *
 * @param {string} label 這一步叫什麼（人話）
 * @param {Function} fn 這一步做什麼
 * @returns {*} `fn()` 的回傳值
 */
function suggestionStep_(label, fn) {
  try {
    return fn();
  } catch (err) {
    const raw = (err && err.message) ? err.message : String(err);
    // 已經是三段式訊息（我們自己拋的）就原封不動——包多一層只會
    // 令幹事讀到兩段重複的說明。
    if (raw.indexOf('發生了甚麼：') !== -1) throw err;
    throw new Error(buildThreePartMessage_(
      '在「' + label + '」這一步出錯。\n　系統原本的訊息：' + raw,
      '建議表沒有做好。職事表一格都沒有改動。',
      ['再按一次——這一類錯誤有時是暫時的',
        '仍然不行的話，把上面整段（包括「' + label + '」那幾個字）複製給開發者',
        '想繼續改職事表的話，直接開職事表改就可以，這一個錯不影響它']));
  }
}
