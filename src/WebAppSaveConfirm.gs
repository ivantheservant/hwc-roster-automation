/**
 * 第二十三輪批次階段 D：掣 1「儲存並確認」。
 *
 * 對應 `docs/幹事介面規格.md` 第 2.4 節（步 1.1–1.9）。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 呢粒掣係整個介面唯一會改動職事表內容嘅掣（規格 1.7）
 * ─────────────────────────────────────────────────────────────────────
 *
 * 決定 D1：掣 1 **一次過**處理兩件事——「表上人手改動」同「`Requests`
 * 待處理申報」。點解合埋：幹事根本唔應該需要分辨呢兩者。
 * 對佢嚟講兩者都係「有嘢要入表」，分開兩粒掣只係把系統內部嘅資料結構
 * 洩漏到介面上。
 *
 * 決定 D3：喺 `REVIEW_SENT` 執行完之後 Stage 前進到 `REQUESTS_APPLIED`
 * ——否則掣 3 永遠撳唔到。
 *
 * ─────────────────────────────────────────────────────────────────────
 * Plan／Execute 分開兩個端點，而且 Execute 唔信 Plan
 * ─────────────────────────────────────────────────────────────────────
 *
 * `apiSaveAndConfirmPlan()` 純讀取、零寫入，俾前端畫確認畫面。
 * `apiSaveAndConfirmExecute()` **會重新跑一次 plan**，比對前端送嚟嘅決定
 * 係咪仲對應同一批格。
 *
 * ⚠️ 點解要重新跑：Web UI 每次請求都係獨立嘅。幹事由睇預覽到撳確認之間，
 * 可能過咗幾分鐘，期間佢自己（或者另一個分頁）可能改過 grid。
 * 照住一份過時嘅預覽寫入，就會寫入一個**冇人審視過**嘅結果——
 * 而畫面會顯示「成功」。呢種「每一步都成功、但結果唔係你以為嗰個」
 * 係最難察覺嘅一類錯。
 */

/** 掣 1 有真違反時要求逐字輸入嘅放行文字（規格 1.4：一律兩個字）。 */
const SAVE_CONFIRM_RELEASE_TEXT = '確認';

/**
 * 掣 1 步 1.1–1.6：**純讀取，零寫入。**
 *
 * @param {string} quarterId 季度 ID
 * @returns {Object} 見規格 2.4；`blocked=true` 時只有 `blockReason` 同 `unresolved` 有意義
 */
function apiSaveAndConfirmPlan(quarterId) {
  assertWebAppRequestAllowed_('apiSaveAndConfirmPlan');
  // 第九十一輪批次 RE 組：確認前那一次檢查亦分段計時（log ＋ 回傳 `timings`，前端寫入 console）。只量度，不改結果。
  const timer = startPhaseTimer_();
  const plan = buildSaveAndConfirmPlan_(quarterId, timer);
  plan.timings = timer.list();
  log_('INFO', '儲存確認前檢查分段時間（' + quarterId + '）：' + timer.summary());
  return plan;
}

/**
 * `apiSaveAndConfirmPlan()` 嘅實作本體。`apiSaveAndConfirmExecute()` 執行之前
 * 亦會再叫一次——**兩邊行同一份程式碼**，唔可以各自實作（第十九輪嘅教訓）。
 * @param {string} quarterId 季度 ID
 * @param {?Object=} timer 第九十一輪批次 RE 組：`startPhaseTimer_()`；有就分段計時（讀取各工作表、申報、規則分類、其他），
 *   **只量度**，不影響任何判斷或結果
 * @param {?Object=} out 第九十一輪批次 RC 組：有就放入 `out.context`（這一次用的 `buildFineTuneContext_()` 結果），
 *   給 `apiSaveAndConfirmExecute_locked_()` 沿用，不再建第二次。**不可以**放進回傳的 plan（plan 會送去前端）
 * @returns {Object}
 */
function buildSaveAndConfirmPlan_(quarterId, timer, out) {
  const mark = function (label) { if (timer) timer.mark(label); };
  const blocked = function (reason, extra) {
    return Object.assign({
      blocked: true, blockReason: reason, unresolved: [],
      requests: { apply: [], confirm: [], needsInput: [] },
      gridChanges: [], overlaps: [],
      violations: { real: [], kept: [], released: [], structural: [], semiHard: [], semiKept: [], semiHardNew: [],
        keptNew: [], semiKeptNew: [], releasedNew: [] },
      needsRelease: false, proposals: [], targetVersionNo: null,
      zeroChange: false, zeroChangeAction: null,
      tempHelpers: [], decisionItems: { names: [], rules: [] }, needsDecision: false, keptCount: 0,
      keptNewCount: 0, confirmReasons: [], startPoint: null
    }, extra || {});
  };

  // ── 步 1.1　取現況 ───────────────────────────────────────────
  const stage = getQuarterStage_(quarterId);
  const versionNo = findLatestVersionNo_(quarterId);
  if (versionNo < 0) {
    return blocked('NO_VERSION', {
      message: buildThreePartMessage_(
        '這一季還沒有生成過任何版本。',
        '職事表沒有任何改動。',
        ['等系統在排定日期自動生成初稿', '或者在主畫面「第 1 步：生成下一季職事表」自己生成一次'])
    });
  }

  let context;
  try {
    context = buildFineTuneContext_(quarterId, versionNo);
  } catch (err) {
    // 規格 1.1：grid 工作表被刪或改名。
    return blocked('GRID_SHEET_MISSING', {
      message: buildThreePartMessage_(
        '找不到「第 ' + versionNo + ' 版」的工作表（' + err.message + '）。',
        '職事表資料本身仍然完整（在系統內部保存着），只是你看的那張表不見了。'
          + '沒有任何改動。',
        ['在主畫面第 2 步的版本清單選一個版本，按〔用這一版作起點〕重新建立一張',
          '如果那張表只是被改了名，把名字改回原本的就可以'])
    });
  }

  // ⚠️ 第三十五輪批次 B 組（順帶）：崗位中文名。
  //
  // 本檔案原本有**三處**寫 `context.postNames ? (context.postNames[x] || x) : x`，
  // 但 `buildFineTuneContext_()` **根本冇 `postNames` 呢個欄位**
  //（只有 `buildMailContext_()` 先有）。所以三處都永遠 fallback 到 postId，
  // 幹事見到嘅係 `PREACHER#1` 呢種機器鍵——現場對話框嗰句
  // `2027-07-04　PREACHER#1　……` 就係噉嚟。
  //
  // 由 `context.posts`（真正存在）砌一次，三處共用。
  const postNameById = {};
  (context.posts || []).forEach(function (p) { postNameById[p.postId] = p.postNameTC; });
  if (out) out.context = context;

  // ── 步 1.2　認名 ─────────────────────────────────────────────
  // ⚠️ mode 必須明確傳（第十九輪）。
  const resolved = resolveAuthoritativeState_(
    context, STATE_SOURCE.GRID_OVERLAY, 'apiSaveAndConfirmPlan');
  mark('檢查：讀取各工作表');

  // ⚠️ 第七十五輪批次 CE／CG 組（Ivan 決定）：認唔出嘅名**唔再即時擋**。
  // 每一個有兩個選擇：〔加入名單〕（`apiAddPersonForUnresolvedName()`）或者
  // ☐「這一季臨時幫手，不加入名單」（`CellDecisions`，整季記住、換咗名就失效）。
  // 未決定嘅喺確認畫面即場列出，**全部決定咗先可以儲存**（execute 會再驗一次）。
  // 臨時幫手嗰格：冇 PersonID、冇電郵，只存名字；唔計服侍次數；系統唔會調整。

  // ── 步 1.3　讀待處理申報 ─────────────────────────────────────
  const requestPlan = planApplyRequests_(quarterId);
  const pick = function (category) {
    return requestPlan.results
      .filter(function (r) { return r.category === category; })
      .map(mapRequestForClient_);
  };
  const requests = { apply: pick('APPLY'), confirm: pick('CONFIRM'), needsInput: pick('NEEDS_INPUT') };

  // ── 步 1.4　合併，grid 優先 ──────────────────────────────────
  const gridChanges = resolved.changes.map(function (c) {
    return {
      serviceDate: c.serviceDate,
      postId: c.postId,
      postNameTC: postNameById[c.postId] || c.postId,
      slotIndex: c.slotIndex,
      originalName: c.originalName || '（空白）',
      manualName: c.manualText || '（空白）'
    };
  }).concat(buildWeekTitleChangeRows_(resolved.titleChanges).map(function (t) {
    // 第七十五輪批次 CC 組：改每週標題算一項改動，列喺「你改了這 N 格」
    return { serviceDate: t.serviceDate, postId: t.postId, postNameTC: t.postNameTC,
      slotIndex: t.slotIndex, isTitle: true, originalName: t.originalName, manualName: t.manualName };
  }));
  const titleChanges = resolved.titleChanges || [];

  // 同一格既有 grid 改動、又有申報 ⇒ **grid 贏**（規格 1.4）。
  // 幹事親手改嗰個係最新真相；申報係之前提交嘅。
  //
  // ⚠️ 第三十九輪批次（順手）：呢一段本來喺呢度自己寫一次，
  // 而 `applyRequests_()` 嗰邊（第三十八輪 F 組）又寫多一次。
  // 兩段答案一致，但係兩個真相來源——本專案反覆出事嗰一類。
  // 而家兩邊都叫 `findRequestGridOverlaps_()`（RequestsApply.gs）。
  //
  // ⚠️ 順帶記低第三十四輪甲2 嗰個 bug 免得有人again：原本寫 `r.postId`，
  // 但 `validateRequest_()` 回嘅係 `post`（成個崗位物件），
  // **根本冇 `postId` 呢個欄位** ⇒ 個 filter 永遠一項都唔中 ⇒
  // 規格 1.4 由頭到尾冇實作過。而家個 key 一律由 `r.post.postId` 攞。
  const postNamesById = {};
  (requestPlan.context && requestPlan.context.posts || []).forEach(function (po) {
    postNamesById[po.postId] = po.postNameTC;
  });
  const overlaps = findRequestGridOverlaps_(requestPlan, postNamesById);
  mark('檢查：申報');

  // ── 步 1.5　規則檢查（三分類 + 準硬）─────────────────────────
  // ⚠️ 參數次序：`findStateViolations_(state, context)`——**派工狀態行先**。
  // 呢一行本來寫反咗，令掣 1「儲存並確認」一撳就爆
  //（`Cannot read properties of undefined (reading 'forEach')`）。
  // 由 Prompt B 寫出嚟到第二十九輪，114 個測試冇一個經過呢條路
  // ——全部都直接叫 `findStateViolations_()`，冇一個由端點入口叫落去。
  // ⚠️ 第六十三輪批次 L 組：違規物件要補上中文崗位名同人名再回傳。
  // 舊寫法冇補，`humanViolationLine()` 於是退回顯示 `FLOWER／CHAIR／USHER`，
  // 亦冇人名——同一批改動，「檢查我的改動」係中文，「儲存及寄出」就變英文。
  // 用現成嘅 `decorateViolations_()`（RequestsApply.gs），唔另寫一份。
  const rawViolations = findStateViolations_(resolved.state, context);
  const allViolations = decorateViolations_(rawViolations, context);
  const classified = classifySaveConfirmViolations_(quarterId, versionNo, allViolations);

  // ── 第七十五輪批次 CF／CG 組：逐格決定 ─────────────────────────
  //
  // 一定要遵守嘅規則：勾咗「保留我的安排，系統不要調整」＝ 放行（取代打字放行框）；
  // 儲存時轉成現有放行紀錄（`logHardViolationRelease_()`）。「盡量避免」嘅：勾咗就唔再提，
  // 唔勾只係一句提示、唔擋。⚠️ 同〔檢查我的改動〕用同一支 `buildDecisionItems_()`。
  let saveReleaseContext = null;
  try {
    saveReleaseContext = buildHardViolationClassContext_(quarterId, versionNo, context.unavailable);
  } catch (err) {
    log_('WARN', 'buildSaveAndConfirmPlan_：讀不到放行紀錄：' + err.message);
  }
  const decisionItems = buildDecisionItems_(context, resolved.unresolved, allViolations,
    readCellDecisionIndex_(quarterId, context.timezone), saveReleaseContext);
  const keptRuleKeys = {};
  decisionItems.rules.forEach(function (r) { if (r.checked) keptRuleKeys[r.key + '§' + r.ruleId] = true; });
  const isKeptViolation = function (v) {
    return !!keptRuleKeys[v.serviceDate + '|' + v.postId + '|' + v.slotIndex + '§' + v.ruleId];
  };
  const violations = {
    real: classified.real.filter(function (v) { return !isKeptViolation(v); }),
    kept: classified.real.filter(isKeptViolation),
    released: classified.released,
    structural: classified.structural,
    semiHard: classified.semiHard.filter(function (v) { return !isKeptViolation(v); }),
    semiKept: classified.semiHard.filter(isKeptViolation)
  };
  // 第七十八輪批次 FE 組：「盡量避免」違反之中，邊啲係**今次儲存帶出嚟**（上一版冇）。
  // 快路（一切正常直接儲存）只睇呢一批；上一版已經存咗嘅照樣喺確認畫面提示，但唔會令每次儲存都彈窗。
  // ⚠️ 第八十一輪批次 HA 組：已保留／已放行嘅違反同一個道理——上一版已經係噉 ⇒ 唔算新。
  // 上一版嘅違反只計一次（`buildBaseViolationIndex_()`），四批共用。
  const needBase = violations.semiHard.length + violations.kept.length
    + violations.semiKept.length + violations.released.length > 0;
  const baseIndex = needBase ? buildBaseViolationIndex_(context, 'buildSaveAndConfirmPlan_') : null;
  violations.semiHardNew = filterNewSemiHardViolations_(violations.semiHard, context, baseIndex);
  violations.keptNew = filterNewSinceBase_(violations.kept, baseIndex);
  violations.semiKeptNew = filterNewSinceBase_(violations.semiKept, baseIndex);
  violations.releasedNew = filterNewSinceBase_(violations.released, baseIndex);
  const undecidedNames = decisionItems.names.filter(function (n) { return !n.checked; });
  const tempHelpers = decisionItems.names.filter(function (n) { return n.checked; });
  const tempHelpersNew = filterNewTempHelpers_(tempHelpers, context);
  const undecidedRuleItems = decisionItems.rules.filter(function (r) {
    return r.mustFollow && !r.checked && !r.released;
  });
  // 第八十三輪批次 JA 組：其中幾多格係「之後才申報不能服侍」（理由分開講）
  const lateUndecidedCount = undecidedRuleItems.filter(function (r) { return r.lateUnavailable; }).length;
  const lateRealCount = violations.real.filter(function (v) {
    return v.violationClass === HARD_VIOLATION_CLASS.LATE_UNAVAILABLE;
  }).length;
  mark('檢查：規則分類');

  // ── 步 1.6　三欄對照 ─────────────────────────────────────────
  const proposals = buildSaveConfirmProposals_(context, resolved, allViolations);

  // ── 第四十三輪批次 G 組：仲有幾多格冇人 ─────────────────────
  //
  // Ivan：「我編輯之後，職事表未完成（我移走咗一啲名）。
  //   建議喺真正儲存之前彈窗提醒我：而家未完成，最好唔好寄出。」
  //
  // ⚠️ 用共用嗰個定義（`listGenuineBlankCells_`，FineTune.gs），
  // 唔喺呢度自己再數一次——三個地方三個數字，幹事會以為系統時好時壞。
  const blankCells = listGenuineBlankCells_(resolved.state, context).map(function (b) {
    return {
      serviceDate: b.serviceDate,
      postId: b.postId,
      postNameTC: postNameById[b.postId] || b.postId,
      slotIndex: b.slotIndex
    };
  });

  // ── 第八十二輪批次 IF 組：最新一版之上用過〔用這一版作起點〕──────────────
  // 起點本身就係一項要儲存嘅改動：就算 grid 偵測唔到差異（例如兩版只係顯示字唔同），
  // 都唔可以當成零改動——否則幹事撳〔儲存〕只見「沒有改動」／「意見已收齊」，冇新一版。
  const startPoint = readPendingStartPointForSave_(quarterId, versionNo, context, postNameById);

  // ── 第八十一輪批次 HA 組：「為甚麼要你看一看」＝快路唔成立嘅原因，**同一份**判斷 ───
  // 前端見到 `confirmReasons` 係空就直接儲存，唔自己再判斷一次。
  const keptNewCount = violations.keptNew.length + violations.semiKeptNew.length + tempHelpersNew.length;
  const confirmReasons = buildSaveConfirmReasons_({
    realCount: violations.real.length - lateRealCount,
    undecidedRuleCount: undecidedRuleItems.length - lateUndecidedCount,
    lateUndecidedCount: Math.max(lateUndecidedCount, lateRealCount),
    undecidedNameCount: undecidedNames.length,
    semiHardNewCount: violations.semiHardNew.length,
    keptNewCount: violations.keptNew.length + violations.semiKeptNew.length,
    tempHelpersNewCount: tempHelpersNew.length,
    releasedNewCount: violations.releasedNew.length,
    requestApplyCount: requests.apply.length,
    requestConfirmCount: requests.confirm.length,
    requestNeedsInputCount: requests.needsInput.length,
    overlapCount: overlaps.length,
    blankCellCount: blankCells.length,
    gridChangeCount: gridChanges.length,
    startPointVersionNo: startPoint ? startPoint.versionNo : null,
    startPointCellCount: startPoint ? startPoint.cells.length : 0,
    baseVersionNo: versionNo
  });

  // ── 零改動路徑（D4）────────────────────────────────────────
  // 第八十二輪批次 IF 組：有起點未儲存 ⇒ 唔係零改動
  const zeroChange = resolved.changes.length === 0 && requestPlan.results.length === 0
    && titleChanges.length === 0 && !startPoint;
  mark('檢查：其他（三欄對照、空格、起點）');
  return {
    blocked: false,
    blockReason: null,
    // 第七十五輪批次 CE 組：未決定嘅名（決定項目形狀）；已決定嘅臨時幫手喺 `tempHelpers`
    unresolved: undecidedNames.map(publicDecisionItem_),
    tempHelpers: tempHelpers.map(publicDecisionItem_),
    // 第七十五輪批次 CG 組：確認畫面即場顯示嘅決定元件（同〔檢查我的改動〕同一個形狀）
    decisionItems: {
      names: undecidedNames.map(publicDecisionItem_),
      rules: undecidedRuleItems.map(publicDecisionItem_)
    },
    // 仲有未決定嘅「一定要遵守」違反或者名 ⇒ 未可以儲存
    needsDecision: undecidedNames.length > 0 || undecidedRuleItems.length > 0,
    // 你已確認保留嘅格數（唔再逐格重複提示）
    keptCount: violations.kept.length + violations.semiKept.length + tempHelpers.length,
    // 第八十一輪批次 HA 組：其中**今次新保留**嘅（上一版冇）——只有呢啲先令快路唔成立
    keptNewCount: keptNewCount,
    confirmReasons: confirmReasons,
    requests: requests,
    gridChanges: gridChanges,
    titleChanges: titleChanges,
    overlaps: overlaps,
    blankCells: blankCells,
    violations: violations,
    // ⚠️ 第七十五輪批次 CG 組：打字放行框拿走——放行由勾選決定（`needsDecision`）。
    needsRelease: false,
    proposals: proposals,
    // 第八十二輪批次 IF 組：{versionNo, basisText, cells}；冇起點 ⇒ null
    startPoint: startPoint,
    targetVersionNo: versionNo + 1,
    stage: stage,
    baseVersionNo: versionNo,
    skippedIncompleteCount: requestPlan.skippedIncompleteCount,
    zeroChange: zeroChange,
    zeroChangeAction: zeroChange ? resolveZeroChangeAction_(stage) : null
  };
}

/**
 * ⚠️ 第七十八輪批次 FE 組：**「盡量避免」違反只計今次儲存帶出嚟嘅。**
 *
 * 現場（第七十八輪回歸 H5）：第 2 版存咗一格「連續兩週」（盡量避免，幹事知道、冇勾保留），
 * 之後喺第 2 版只換一個司事（冇違規）撳〔儲存〕，照樣出「會儲存成第 3 版」確認窗——
 * 因為快路要求 `violations.semiHard` 係空，而嗰一格舊違反仍然喺表上。
 * 結果係：表上只要有一格已存嘅「盡量避免」，之後每一次儲存都彈窗。
 *
 * 同一格、同一條規則、同一個人喺上一版（`context.original`）已經違反 ⇒ 唔算新。
 * 上一版算唔到（讀表失敗等）⇒ **全部當新**（多彈一次窗只係麻煩，少彈就係靜靜改咗嘢）。
 * @param {Object[]} semiHard 今次狀態嘅「盡量避免」違反（未勾保留）
 * @param {Object} context `buildFineTuneContext_()` 嘅結果（要 `original`）
 * @param {?Object=} baseIndex `buildBaseViolationIndex_()` 已經算好嘅（冇傳 ⇒ 即場算；`null` ⇒ 算唔到）
 * @returns {Object[]} 上一版冇嘅嗰批
 */
function filterNewSemiHardViolations_(semiHard, context, baseIndex) {
  const list = semiHard || [];
  if (list.length === 0) return [];
  const index = baseIndex !== undefined
    ? baseIndex : buildBaseViolationIndex_(context, 'filterNewSemiHardViolations_');
  return filterNewSinceBase_(list, index);
}

/**
 * 同一格、同一條規則、同一個人嘅違反鍵（新／舊比較用）。
 * @param {Object} v 違反
 * @returns {string}
 */
function baseViolationKey_(v) {
  return violationKey_(v) + '|' + (v.personId || '');
}

/**
 * 第七十八輪 FE 組／第八十一輪 HA 組：**上一版（`context.original`）已經有嘅違反**。
 * 算唔到（讀表失敗等）⇒ 回 `null`，呼叫端要**全部當新**（寧願多彈一次窗）。
 * @param {Object} context `buildFineTuneContext_()` 嘅結果
 * @param {string=} who log 用嘅呼叫者名
 * @returns {?Object<string, boolean>} `baseViolationKey_()` ⇒ true
 */
function buildBaseViolationIndex_(context, who) {
  try {
    const baseState = (context.original || []).map(function (a) {
      return {
        serviceDateId: a.serviceDateId, serviceDate: a.serviceDate, postId: a.postId,
        slotIndex: a.slotIndex, personId: a.personId || '', isManual: false, freeText: cellFreeTextOf_(a)
      };
    });
    const before = {};
    findStateViolations_(baseState, context).forEach(function (v) { before[baseViolationKey_(v)] = true; });
    return before;
  } catch (err) {
    log_('WARN', (who || 'buildBaseViolationIndex_') + ' 算不到上一版的違反，全部當新：' + err.message);
    return null;
  }
}

/**
 * 只留低上一版冇嘅違反。`baseIndex` 係 `null`（算唔到）⇒ **全部當新**。
 * @param {Object[]} list 違反
 * @param {?Object} baseIndex `buildBaseViolationIndex_()` 嘅結果
 * @returns {Object[]}
 */
function filterNewSinceBase_(list, baseIndex) {
  const l = list || [];
  if (!baseIndex) return l.slice();
  return l.filter(function (v) { return !baseIndex[baseViolationKey_(v)]; });
}

/**
 * ⚠️ 第八十一輪批次 HA 組：**今次新標記嘅臨時幫手**。上一版同一格已經係同一個名（冇 PersonID）⇒ 唔算新。
 * @param {Object[]} tempHelpers 已勾「這一季臨時幫手」嘅決定項目（`key`、`text`）
 * @param {Object} context `buildFineTuneContext_()` 嘅結果
 * @returns {Object[]}
 */
function filterNewTempHelpers_(tempHelpers, context) {
  const list = tempHelpers || [];
  if (list.length === 0) return [];
  const oldNameByKey = {};
  ((context && context.original) || []).forEach(function (o) {
    if (String(o.personId || '').trim()) return;
    const name = normalizeDecisionText_(o.personName);
    if (name) oldNameByKey[o.serviceDate + '|' + o.postId + '|' + o.slotIndex] = name;
  });
  return list.filter(function (t) { return oldNameByKey[t.key] !== t.text; });
}

/**
 * ⚠️ 第八十一輪批次 HA 組：**點解今次唔可以直接儲存**（確認窗最上面「為甚麼要你看一看」）。
 *
 * 呢一份就係快路嘅判斷：空陣列 ⇒ 前端直接儲存。之前快路喺前端（`saveIsCompletelyClean()`）
 * 自己判斷、確認窗又冇講原因——幹事見到一個窗但唔知點解要睇。
 * 只列**今次**帶來嘅（舊嘅盡量避免、舊嘅保留格照舊喺下面提示，唔放入嚟）。
 *
 * @param {Object} n 各項數目
 * @returns {Object[]} 每項 `{code, count, text}`
 */
function buildSaveConfirmReasons_(n) {
  const out = [];
  const add = function (code, count, text) { if (count > 0) out.push({ code: code, count: count, text: text }); };
  const rule = Math.max(n.realCount || 0, n.undecidedRuleCount || 0);
  add('RULE_UNDECIDED', rule, '有 ' + rule + ' 格違反「一定要遵守」的規則，你還沒有決定');
  // 第八十三輪批次 JA 組：之後才申報不能服侍——同未決定嘅真違反一樣要決定，唔會被「上一版已經係噉」濾走
  add('LATE_UNAVAILABLE_UNDECIDED', n.lateUndecidedCount || 0,
    '有 ' + (n.lateUndecidedCount || 0) + ' 格的人之後才申報不能服侍，你還沒有決定');
  add('NAME_UNDECIDED', n.undecidedNameCount || 0,
    '有 ' + (n.undecidedNameCount || 0) + ' 個名字在名單上找不到，你還沒有決定');
  add('SEMI_HARD_NEW', n.semiHardNewCount || 0,
    '今次的改動帶來 ' + (n.semiHardNewCount || 0) + ' 格「盡量避免」的違反');
  add('KEPT_NEW', n.keptNewCount || 0,
    '你新保留了 ' + (n.keptNewCount || 0) + ' 格違反規則的安排');
  add('TEMP_HELPER_NEW', n.tempHelpersNewCount || 0,
    '你新標記了 ' + (n.tempHelpersNewCount || 0) + ' 位「這一季臨時幫手」');
  add('RELEASED_NEW', n.releasedNewCount || 0,
    '今次的改動令 ' + (n.releasedNewCount || 0) + ' 格之前放行過的違反規則安排再出現');
  add('REQUEST_APPLY', n.requestApplyCount || 0,
    '有 ' + (n.requestApplyCount || 0) + ' 筆修改申報要套用');
  add('REQUEST_CONFIRM', n.requestConfirmCount || 0,
    '有 ' + (n.requestConfirmCount || 0) + ' 筆修改申報要你逐筆確認');
  add('REQUEST_NEEDS_INPUT', n.requestNeedsInputCount || 0,
    '有 ' + (n.requestNeedsInputCount || 0) + ' 筆修改申報系統看不懂');
  add('OVERLAP', n.overlapCount || 0,
    '有 ' + (n.overlapCount || 0) + ' 格你在表上改過，同時亦有修改申報');
  add('BLANK_CELLS', n.blankCellCount || 0, '還有 ' + (n.blankCellCount || 0) + ' 格沒有人');
  // 第八十二輪批次 IF 組：用舊版本作起點 ⇒ 一定出窗，寫明起點同嗰幾格
  if (n.startPointVersionNo !== null && n.startPointVersionNo !== undefined) {
    out.push({ code: 'START_POINT', count: n.startPointCellCount || 0,
      text: '你用了第 ' + n.startPointVersionNo + ' 版作起點（與第 ' + n.baseVersionNo + ' 版不同的有 '
        + (n.startPointCellCount || 0) + ' 格）' });
  }
  if (out.length === 0 && !(n.gridChangeCount > 0)) {
    out.push({ code: 'NO_GRID_CHANGE', count: 0, text: '這一次沒有你在表上改過的格' });
  }
  return out;
}

/**
 * 決定 D4：零改動時應該做咩。
 * @param {string} stage 目前 Stage
 * @returns {string} `'NOTHING'` 或 `'ADVANCE_STAGE_ONLY'`
 */
function resolveZeroChangeAction_(stage) {
  // 第八十二輪批次 IG 組：〔給所有人〕唔再要求「意見已收齊」⇒ 零改動〔儲存〕任何階段都只係「沒有改動」，
  // 唔再推進度（第二十三輪 D4 嗰個「堂委冇提意見，撳一下當作收齊」拿走）。
  return 'NOTHING';
}

/**
 * 規格 1.5 步 1.5：把違反分成四組。
 *
 * 真違反／已放行 沿用第二十一輪嘅 `classifyHardViolations_()`——
 * **唔喺呢度重新判斷一次**。結構性不適用同準硬規則按 severity／ruleId 分。
 *
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {Object[]} allViolations `findStateViolations_()` 嘅結果
 * ⚠️ 第八十三輪批次 JA 組：**「之後才申報不能服侍」（`LATE_UNAVAILABLE`）唔係已放行**——從來冇人放行過。
 * 佢歸入 `real`（未放行，要逐格決定；寄出時提醒），另外喺 `lateUnavailable` 列出方便標示。
 * 只有真正嘅放行紀錄（`releasedKeys`／`legacyReleasedKeys`）先入 `released`。
 *
 * @returns {{real: Object[], released: Object[], lateUnavailable: Object[], structural: Object[], semiHard: Object[]}}
 */
function classifySaveConfirmViolations_(quarterId, versionNo, allViolations) {
  const hard = (allViolations || []).filter(function (v) { return v.severity === RULE_LEVELS.HARD; });
  const semiHard = (allViolations || []).filter(function (v) { return v.severity === RULE_LEVELS.SEMI_HARD; });
  const structural = hard.filter(function (v) {
    return STRUCTURAL_NA_RULE_IDS.indexOf(v.ruleId) !== -1;
  });
  const judgeable = hard.filter(function (v) {
    return STRUCTURAL_NA_RULE_IDS.indexOf(v.ruleId) === -1;
  });

  let real = judgeable;
  let released = [];
  let lateUnavailable = [];
  try {
    const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
    const classified = classifyHardViolations_(
      judgeable,
      buildHardViolationClassContext_(quarterId, versionNo, readUnavailableNormalized_(timezone)));
    lateUnavailable = classified.lateUnavailable;
    real = classified.real.concat(lateUnavailable);
    released = classified.released;
  } catch (err) {
    // 分類唔到 ⇒ **一律當成真違反**，唔可以靜靜當成「已放行」。
    // 寧可多要一次打字確認，都好過把一個真違反歸類成「唔使理」。
    log_('WARN', 'classifySaveConfirmViolations_ 分類失敗，全部當真違反：' + err.message);
  }

  return { real: real, released: released, lateUnavailable: lateUnavailable,
    structural: structural, semiHard: semiHard };
}

/**
 * 規格步 1.6：三欄對照（原本／你改成／系統建議）。
 *
 * **只有「有違反 且 系統搵到替代人選」嘅格先會有建議欄**——冇違反嘅格
 * 唔應該提出建議，噉會令幹事以為自己改錯咗。
 *
 * @param {Object} context fine-tune context
 * @param {Object} resolved `resolveAuthoritativeState_()` 嘅結果
 * @param {Object[]} allViolations 全部違反
 * @returns {Object[]}
 */
function buildSaveConfirmProposals_(context, resolved, allViolations) {
  if (!resolved.changes || resolved.changes.length === 0) return [];

  // 第三十五輪批次 B 組（順帶）：同 `buildSaveAndConfirmPlan_()` 一樣嘅理由
  // ——`context.postNames` 唔存在，要由 `context.posts` 譯。
  const postNameById = {};
  (context.posts || []).forEach(function (p) { postNameById[p.postId] = p.postNameTC; });

  const violationByCell = {};
  (allViolations || []).forEach(function (v) {
    if (v.severity !== RULE_LEVELS.HARD) return;
    violationByCell[v.serviceDate + '|' + v.postId + '|' + v.slotIndex] = v;
  });

  // 「原本係邊個」＝**已定案版本**嘅內容，所以明確要 VERSION_OF_RECORD。
  //
  // ⚠️ 呢度特登唔直接讀 `context.original`——雖然結果一樣，但直接讀
  // 就係第十九輪嗰個「兩個真相來源、靜靜揀咗其中一個」bug class 嘅形狀。
  // 行返 `resolveAuthoritativeState_()` 呢道門，意圖就寫喺程式碼入面：
  // **呢一欄我要嘅係已定案版本，唔係 grid 上面嘅嘢。**
  // （三欄對照嘅「原本」一欄如果攞咗 grid 值，就會變成「你改成」同
  //   「原本」兩欄一模一樣，幹事完全睇唔出自己改咗啲咩。）
  const originalByKey = {};
  resolveAuthoritativeState_(context, STATE_SOURCE.VERSION_OF_RECORD, 'buildSaveConfirmProposals_')
    .state.forEach(function (a) {
      originalByKey[a.serviceDate + '|' + a.postId + '|' + a.slotIndex] = a;
    });
  const nameOf = function (personId) {
    if (!personId) return '';
    const p = context.peopleById[personId];
    return p ? p.nameTC : personId;
  };

  return resolved.changes.map(function (c) {
    const key = c.serviceDate + '|' + c.postId + '|' + c.slotIndex;
    const violation = violationByCell[key];
    const original = originalByKey[key] || {};
    let suggested = '';
    if (violation) {
      const pool = (context.eligibility.byPost[c.postId] || []).filter(function (id) {
        return id !== c.personId && id !== original.personId;
      });
      suggested = pool.length > 0 ? nameOf(pool[0]) : '';
    }
    return {
      serviceDate: c.serviceDate,
      postId: c.postId,
      postNameTC: postNameById[c.postId] || c.postId,
      slotIndex: c.slotIndex,
      original: nameOf(original.personId),
      manual: c.manualText || '',
      suggested: suggested,
      // 規格步 1.6：原本係空白時「改回原本」要禁用，畫面要寫明原因。
      canRevertToOriginal: !!original.personId,
      reason: violation ? (violation.reason || violation.ruleId) : ''
    };
  });
}

/**
 * 掣 1 步 1.7–1.9：實際寫入。
 *
 * 次序固定（規格步 1.8）：`AuditLog` 逐格 → `createRosterSheet_()` →
 * `writeAssignments_()` → `registerVersion_()` → 前進 Stage → 發佈公開連結。
 *
 * @param {string} quarterId 季度 ID
 * @param {Object} payload `{decisions, confirmedRequestRows, releaseText, cellDecisions}`
 *   cellDecisions：第一百零四輪批次 PA 組——確認窗內勾選／取消的逐格決定（同 `apiSetCellDecisions()` 同一個形狀）
 * @returns {Object} 三種結果可以分辨：完全成功／版本成功但發佈失敗／完全失敗
 */
/**
 * ⚠️ 第四十三輪批次 A 組：**同一時間只可以有一個會改動資料的動作在跑。**
 *
 * 這個薄殼只做兩件事：檢查權限、拿鎖。真正的內容在下面那一個
 * `apiSaveAndConfirmExecute_locked_()`。分開兩層是刻意的——把 `withMutationLock_()`
 * 塞進原本那個函式裡面，就要在它每一個 `return` 前面記得放鎖，
 * 而漏一個就會令整份試算表卡死到下一次執行為止。
 *
 * 理由的全文在 `src/MutationLock.gs` 檔頭。
 */
/**
 * 第九十一輪批次 RD 組：〔儲存〕完成窗出現之後，前端在背景呼叫這一支更新公開連結。**會寫入**（發佈公開檔）。
 * 已經是最新就略過（`tryPublishPublicRoster_()` 自己判斷）。權限＝可以修改（`assertWebAppRequestAllowed_()` 不帶名字）。
 * @param {string} quarterId 季度 ID
 * @returns {{ok: boolean, skipped: boolean, versionNo: number, message: string}}
 */
function apiPublishPublicRosterAfterSave(quarterId) {
  assertWebAppRequestAllowed_();
  return withMutationLock_('更新公開連結', function () {
    return publishPublicRosterAfterSave_(String(quarterId || '').trim());
  });
}

function publishPublicRosterAfterSave_(quarterId) {
  const versionNo = findLatestVersionNo_(quarterId);
  if (versionNo < 0) {
    return { ok: false, skipped: false, versionNo: versionNo, message: '這一季還沒有任何版本，沒有東西可以發佈。' };
  }
  const publish = tryPublishPublicRoster_(quarterId);
  return { ok: !publish.failed, skipped: !!publish.skipped, versionNo: versionNo, message: publish.message || '' };
}

/**
 * 第九十一輪批次 RC 組：儲存時沿用 `buildSaveAndConfirmPlan_()` 那一次的 context；季度或版本號不同 ⇒ 照舊重建。
 * @param {?Object} planContext `out.context`
 * @param {string} quarterId 季度 ID
 * @param {number} baseVersionNo plan 的基準版本
 * @returns {Object} fine-tune context
 */
function reuseSaveConfirmContext_(planContext, quarterId, baseVersionNo) {
  if (planContext && planContext.quarterId === quarterId && Number(planContext.versionNo) === Number(baseVersionNo)) {
    return planContext;
  }
  return buildFineTuneContext_(quarterId, baseVersionNo);
}

function apiSaveAndConfirmExecute(quarterId, payload) {
  assertWebAppRequestAllowed_();
  // 第一百零四輪批次 PD 組：鎖的名稱會出現在「另一個動作仍在進行，所以「…」沒有開始」——用按鈕本身的名稱
  return withMutationLock_('儲存', function () {
    return apiSaveAndConfirmExecute_locked_(quarterId, payload);
  });
}

function apiSaveAndConfirmExecute_locked_(quarterId, payload) {
  clearDashboardCountsCache_(quarterId);   // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取（寫入派工時再清一次）
  const input = payload || {};
  // 第八十三輪批次 JG 組：各階段計時（log ＋ 回傳 `timings`，前端寫入 console）
  const timer = startPhaseTimer_();

  // ── 0　第一百零四輪批次 PA 組：確認窗的逐格決定（保留我的安排／這一季臨時幫手）連同儲存請求一次過送來，
  //       在**同一個鎖之內**先記錄、再重新 plan——不再靠每勾一格即時寫（連續快速勾會排長隊，
  //       幹事按〔儲存〕的時候大部分還未寫入，就會被當成「未決定」；儲存期間的勾選亦會撞鎖）。
  if (Array.isArray(input.cellDecisions) && input.cellDecisions.length > 0) {
    recordCellDecisions_(quarterId, input.cellDecisions, 'apiSaveAndConfirmExecute');
    timer.mark('記錄逐格決定');
  }

  // ── 1　後端重新讀 Stage 同最新版本號，唔信前端 ────────────────
  // ── 2　重新跑一次 plan，比對前端送嚟嘅決定係咪仲對應同一批格 ──
  // 第九十一輪批次 RE 組：重新檢查分段計時（「重新檢查：讀取各工作表／申報／規則分類／其他」）
  // 第九十一輪批次 RC 組：順便取回這一次用的 fine-tune context（`planOut.context`），下面沿用
  const planOut = {};
  const plan = buildSaveAndConfirmPlan_(quarterId, prefixPhaseTimer_(timer, '重新'), planOut);
  if (plan.blocked) {
    throw new Error(plan.message || ('無法儲存：' + plan.blockReason));
  }
  assertSaveConfirmPlanStillFresh_(plan, input.decisions);

  // ── 3　第七十五輪批次 CG 組：逐格決定檢查（取代打字放行）──────────
  //
  // 後端唔信前端：重新 plan 一次，仲有未決定嘅「一定要遵守」違反或者名 ⇒ 一格都唔寫。
  if (plan.needsDecision) {
    throw new Error(buildThreePartMessage_(
      '還有 ' + plan.decisionItems.rules.length + ' 格違反了一定要遵守的規則、'
        + plan.decisionItems.names.length + ' 個名字在名單上找不到，你還沒有決定。',
      '職事表沒有任何改動，第 ' + plan.baseVersionNo + ' 版仍然是最新一版。',
      ['在確認畫面逐格勾「保留我的安排，系統不要調整」／「這一季臨時幫手，不加入名單」，或者〔加入名單〕',
        '如果是改錯了，按〔返回修改〕，回到職事表把那幾格改回去，再按「儲存」']));
  }

  // ── 零改動路徑（D4）────────────────────────────────────────
  if (plan.zeroChange) {
    return executeSaveConfirmZeroChange_(quarterId, plan);
  }

  // ── 4／5　逐格寫 AuditLog、建立新版本 ────────────────────────
  //
  // ─────────────────────────────────────────────────────────────────────
  // ⚠️ 第三十四輪批次甲1／甲2：**有申報就一定要行 applyRequests_() 嗰條路。**
  // ─────────────────────────────────────────────────────────────────────
  //
  // 修正之前呢度**淨係**叫 `materialiseManualEdits_()`，而嗰個函式只識得
  // grid 人手改動。後果（2026-08-20 實測）：
  //
  //   甲1　0 格人手改動 ＋ 有申報 ⇒ `resolved.changes` 係空陣列 ⇒
  //        `materialiseManualEdits_()` 嘅空守衛拋錯。**「幹事只填申報、
  //        完全唔碰 grid」係日常最常見嘅用法，而呢條路從來冇實作過。**
  //
  //   甲2　有 grid 改動 ＋ 有申報 ⇒ 版本建立成功、Stage 前進、公開連結重發，
  //        但**申報完全冇被套用**：`Requests` 嘅 RequestID／Status 仍然空白，
  //        AuditLog 冇任何申報紀錄，而版本備註同確認畫面都寫住「申報 1 筆」。
  //        `plan.requests.apply` 喺整個執行階段**淨係被用嚟砌嗰句備註**。
  //        ⚠️ 靜默失敗——幹事會以為事奉人員嘅申報已經處理好。
  //
  //   甲3　因此形成死鎖：掣 3 嘅閘門（正確地）擋住未處理申報，
  //        但撳掣 1 永遠處理唔完，幹事喺介面上無路可走。
  //
  // 修法冇另起爐灶。`planApplyRequests_()` ＋ `applyRequests_()` 呢條路
  // **本身就已經做齊全部嘢**，而且一直行得啱（2027T2 v1 嘅圖例正確）：
  //   ・`assignByKey` 由 GRID_OVERLAY 砌 ⇒ 人手改動已經喺入面
  //   ・`manualChanges` 逐格寫 AuditLog（MANUAL_GRID_EDIT_CARRIED）
  //   ・`ruleFlags` 原樣帶落去（甲5 嗰個 bug 喺嗰邊唔存在）
  //   ・套用完會叫 `writeRequestOutcomes_()` 回寫 Requests
  //   ・同一格既有 grid 改動又有申報 ⇒ 由 `applyDesignatedServe_()` 覆寫，
  //     而 plan 嗰邊已經計咗 `overlaps` 俾幹事睇（規格 1.4）
  //
  // 所以有申報就交返俾佢，冇申報就維持原本嗰條（已經有測試守住）。
  // **兩條路都係「建立新版本」，但唔會有兩份實作。**
  // ⚠️ 第九十一輪批次 RC 組：沿用 plan 那一次的 context，不再建第二次（第八十九輪 M17：約 4 秒）。
  // 讀碼結論：兩次之間（freshness 核對、needsDecision、零改動）**一格都沒有寫**——第一次寫入是下面的
  // `writeWeekTitles_()`；`log_()` 只寫 Logger；兩次的參數相同（plan.baseVersionNo＝plan 內的 versionNo）。
  // 季度或版本號不同（理論上不會）⇒ 照舊重建。
  const context = reuseSaveConfirmContext_(planOut.context, quarterId, plan.baseVersionNo);
  const resolved = resolveAuthoritativeState_(
    context, STATE_SOURCE.GRID_OVERLAY, 'apiSaveAndConfirmExecute');
  timer.mark('讀取最新表上狀態');

  const hasRequests = plan.requests.apply.length > 0
    || plan.requests.confirm.length > 0
    || plan.requests.needsInput.length > 0;
  const titleChanges = resolved.titleChanges || [];
  // 第七十五輪批次 CH 組：喺呢一版之上用過〔用這一版作起點〕⇒ 新一版來源寫「以第 M 版作起點」
  const startPointBasis = readStartPointBasisForSave_(quarterId, plan.baseVersionNo);
  // 第七十七輪批次 EC 組：每個新版本記低人手改動格數（存入 `RosterVersions.ChangeCounts`）。
  // 用舊版本作起點：起點那一版寫在來源，**之後再改的格**先算人手（同起點版本比，唔係同最新一版比）。
  const startPointNo = parseStartPointVersionNo_(startPointBasis);
  // 第七十八輪批次 FC 組：人手格數包括「類型」改動（同〔檢查我的改動〕「你改了這 N 格」一致）。
  // 用舊版本作起點嗰陣，類型差異大部分係起點寫入嘅，唔計（只計之後再改嘅格）。
  const changeCounts = {
    manual: startPointNo === null
      ? resolved.changes.length + titleChanges.length
      : countManualChangesBeyondStartPoint_(quarterId, startPointNo, resolved.changes, context),
    system: 0,
    startPoint: startPointNo
  };
  const versionNote = (startPointBasis ? startPointBasis + '；' : '')
    + '儲存並確認：人手改動 ' + resolved.changes.length + ' 格'
    + (titleChanges.length > 0 ? '、每週標題 ' + titleChanges.length + ' 週' : '')
    + (plan.requests.apply.length > 0 ? '、申報 ' + plan.requests.apply.length + ' 筆' : '');

  let created;
  let requestResult = null;
  try {
    // 第七十五輪批次 CC 組：每週標題先寫入 ServiceDates.Title，下面建立新一版嗰陣就會用到。
    if (titleChanges.length > 0) {
      writeWeekTitles_(quarterId, titleChanges, context.timezone, 'apiSaveAndConfirmExecute');
    }
    if (hasRequests) {
      // ⚠️ 重新 plan 一次，唔用上面個 `plan`——`buildSaveAndConfirmPlan_()`
      // 出嚟嘅係俾前端睇嘅精簡版（`mapRequestForClient_()`），
      // 而 `applyRequests_()` 要嘅係完整嘅 `results`／`assignByKey`／`context`。
      const requestPlan = planApplyRequests_(quarterId);
      requestResult = applyRequests_(
        requestPlan,
        (input.confirmedRequestRows || []),
        startPointBasis || VERSION_VALUES.BASIS_FINE_TUNE,
        versionNote,
        // 規格 1.4：同一格幹事已經親手改咗嗰啲申報，唔套用。
        // 列號由 plan 嗰邊算好（`overlaps`）——**上游決定，下游執行**。
        plan.overlaps.map(function (o) { return o.sheetRow; })
          .filter(function (row) { return row !== undefined && row !== null; }),
        changeCounts);
      created = {
        versionNo: requestResult.versionNo,
        sheetName: requestResult.sheetName,
        cellCount: resolved.changes.length
      };
    } else {
      // 第八十二輪批次 IF 組：用舊版本作起點、grid 冇偵測到差異 ⇒ 照樣建立新一版（起點本身就係改動）
      created = materialiseManualEdits_(context, resolved.changes, resolved.state, 'apiSaveAndConfirmExecute',
        { titleChangeCount: titleChanges.length, startPointVersionNo: startPointNo });
      registerVersion_(
        quarterId, created.versionNo, created.sheetName,
        startPointBasis || VERSION_VALUES.BASIS_FINE_TUNE, plan.baseVersionNo,
        plan.violations.kept.length + plan.violations.semiHard.length + plan.violations.semiKept.length,
        false, versionNote, changeCounts);
    }
  } catch (err) {
    // ─────────────────────────────────────────────────────────────
    // ⚠️ 第三十四輪批次甲4：**分開「未開始寫」同「寫到一半」。**
    // ─────────────────────────────────────────────────────────────
    //
    // 修正之前一律講「第 N 版可能只寫入了一部分」，並叫幹事去核對版本
    // 甚至回退。但甲1 嗰種失敗係喺**建立版本之前**拋嘅——實測核實
    // 一個字都冇寫入（RosterVersions 冇 v2、AuditLog 零新紀錄、Requests 未動）。
    // 把「乾淨失敗」講成需要人手善後，會令幹事去做完全不必要嘅回退，
    // 而回退本身係一個會建立新版本嘅動作。
    return buildSaveConfirmFailureResult_(quarterId, plan.baseVersionNo, err);
  }
  timer.mark(hasRequests ? '套用申報、建立新版本、寫派工' : '建立新版本、寫派工');

  // ── 第七十八輪批次 FB 組：作為起點嗰張舊表還原成佢自己嗰一版 ──
  // 有申報嗰條路 `applyRequests_()` 已經做咗（同一支），唔做兩次。
  const baseSheetRestoreFailed = requestResult
    ? (requestResult.baseSheetRestoreFailed || '')
    : restoreBaseSheetAfterNewVersion_(quarterId, plan.baseVersionNo, 'apiSaveAndConfirmExecute').failed;
  timer.mark('還原舊版本工作表');

  // ── 第五十三輪批次 B 組：**放行咗就要留低痕跡。** ────────────
  //
  // ⚠️ 修正之前，一次「打字放行硬規則違反」喺 `AuditLog` 度**冇任何紀錄**。
  // `RosterVersions` 嗰句 note 淨係寫「人手改動 N 格」，
  // 睇落同一次乾淨儲存一模一樣。
  //
  // 即係話：一個違反咗硬規則、由人手放行嘅版本，
  // 事後**冇任何方法分得出佢同一個乾淨版本嘅分別**。
  // 而放行呢個動作嘅意思就係「我知道呢度違規，我照樣要」——
  // 嗰句話唔留低，就等於冇講過。
  //
  // ⚠️ 排喺版本真係建立咗之後先寫。建立失敗嗰條路喺上面就 return 咗，
  // 唔會行到呢度——唔可以記低一次冇發生過嘅放行。
  // 第七十五輪批次 CF 組：勾咗「保留我的安排」嘅一定要遵守違反 ＝ 放行 ⇒ 轉成現有放行紀錄（整季記住）
  if (plan.violations.kept.length > 0) {
    // ⚠️ 第六十七輪批次 AG 組：**機器可讀嘅放行紀錄一定要寫**（`logHardViolationRelease_()`，
    // 同步驟 3／5、選單版本同一個格式：action=「硬規則放行」、targetKey=季度、
    // notes 有 `RELEASED_KEYS:` 6 欄 key）。之前只寫下面嗰行人類可讀嘅紀錄，
    // `readReleasedHardViolationKeys_()` 認唔出 ⇒ 同樣 3 格每一次儲存都要重新打字放行。
    try {
      logHardViolationRelease_(quarterId, 'apiSaveAndConfirmExecute（儲存：勾選保留）',
        plan.violations.kept, created.versionNo);
    } catch (err) {
      log_('WARN', '機器可讀放行紀錄寫不進 AuditLog：' + err.message);
    }
    try {
      writeAuditLog_({
        action: '放行硬規則違反',
        targetSheet: SHEETS.ROSTER_VERSIONS,
        targetKey: quarterId + ' v' + created.versionNo,
        oldValue: '第 ' + plan.baseVersionNo + ' 版',
        newValue: '放行了 ' + plan.violations.kept.length + ' 格規則違反（勾選「保留我的安排」）',
        source: 'apiSaveAndConfirmExecute',
        // ⚠️ 用 `postId`。岗位中文名嘸個 map 係
        // `buildSaveAndConfirmPlan_()` 嘅本地變數，嘸呢度拿唔到。
        notes: plan.violations.kept.map(function (v) {
          return v.serviceDate + '　' + v.postId + '#' + v.slotIndex
            + '　' + v.ruleId;
        }).join('；')
      });
    } catch (err) {
      // ⚠️ 記唔到唔可以令一次已經成功嘅儲存變成失敗——版本已經建立咗。
      log_('WARN', '放行紀錄寫不進 AuditLog：' + err.message);
    }
  }

  // ── 6　前進 Stage（只喺 REVIEW_SENT → REQUESTS_APPLIED 呢一種）──
  let stageAdvanced = false;
  if (plan.stage === QUARTER_STAGE.REVIEW_SENT) {
    advanceQuarterStage_(quarterId, QUARTER_STAGE.REQUESTS_APPLIED);
    stageAdvanced = true;
  }

  // 第四十一輪批次 C 組：逐格明細要寫崗位中文名，唔可以寫 PostID。
  // 幹事腦入面冇 `CHAIR` 呢個概念。
  const savedPostNames = {};
  readPostsNormalized_().forEach(function (po) { savedPostNames[po.postId] = po.postNameTC; });

  timer.mark('放行紀錄、進度');

  // ── 7　公開連結：第九十一輪批次 RD 組——**不再在這裏重新發佈**（第八十九輪 M17：佔 9–13 秒）。
  //     回傳 `publishPending: true`：完成窗即時出現，前端之後在背景呼叫 `apiPublishPublicRosterAfterSave()`。
  //     安全網：寄出前 `sendStage_()`／`sendResendStage_()`／`executeMakeupSend_()` 一定先經
  //     `ensurePublicLinkFreshBeforeSend_()`（過期就先重新發佈，發佈失敗就一封都不寄）；狀態卡照舊顯示「未更新」。
  //     只改〔儲存〕這一條路；生成、接受建議、用舊版本作起點、匯入照舊即時發佈（交接列出秒數）。
  const savedChanges = buildSavedChangeRowsForSave_(
    quarterId, plan.baseVersionNo, created.versionNo,
    resolved.changes, savedPostNames, hasRequests).concat(buildWeekTitleChangeRows_(titleChanges));
  timer.mark('完成窗明細（比對兩版）');
  log_('INFO', '儲存分段時間（' + quarterId + ' 第 ' + created.versionNo + ' 版）：' + timer.summary());

  return {
    timings: timer.list(),
    ok: true,
    versionCreated: true,
    versionNo: created.versionNo,
    sheetName: created.sheetName,
    baseVersionNo: plan.baseVersionNo,
    baseSheetRestoreFailed: baseSheetRestoreFailed,
    cellCount: created.cellCount,
    // 第八十二輪批次 IF 組：完成窗寫明「以第 M 版作起點」同嗰幾格
    startPointVersionNo: startPointNo,
    startPointCells: plan.startPoint ? plan.startPoint.cells : [],
    // ⚠️ 第四十一輪批次 C 組：**逐格列出來**，不是只給一個數字。
    //
    // Ivan 實測之後講：「沒有任何成功儲存的提示。需要提示幹事儲存了
    // 什麼改動，或者至少講一句『已成功儲存』。」
    //
    // 一個「套用了 3 格改動」的數字，證明不到系統改的就是他改的那三格。
    // 逐格寫「由誰改成誰」，他一眼就核對得到。
    //
    // ⚠️ 第四十二輪批次 D 組：**申報帶來那幾格也要列出來。**
    // `resolved.changes` 只有幹事親手改的那批；套用申報那條路動了哪幾格，
    // 這裡本來一句都沒有講——而那條路動的格數往往比他自己改的多。
    // 由「比對兩個版本」讀出來，不改 `applyRequests_()` 的寫入邏輯。
    savedChanges: savedChanges,
    // ⚠️ 第三十四輪批次甲2：呢兩個數而家由**真正套用嘅結果**出，
    // 唔再由 plan 嗰個「打算套用幾多筆」出。修正之前兩者永遠一樣，
    // 因為根本冇套用過——一個永遠自我印證嘅數字。
    appliedRequestCount: requestResult ? requestResult.appliedCount : 0,
    rejectedRequestCount: requestResult ? requestResult.rejectedCount : 0,
    needsInputCount: requestResult ? requestResult.needsInputCount : 0,
    releasedViolationCount: plan.violations.kept.length,
    stageAdvanced: stageAdvanced,
    // 第九十一輪批次 RD 組：公開連結之後在背景更新（apiPublishPublicRosterAfterSave）
    publishPending: true,
    publishFailed: false,
    publishError: '',
    message: ''
  };
}

/**
 * 第三十四輪批次甲4：儲存失敗之後，**先查清楚到底寫咗幾多**，先至講文案。
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️ 點解要分
 * ─────────────────────────────────────────────────────────────────────
 *
 * 原本一律講「第 N 版可能只寫入了一部分……去核對／或者回退」。
 * 但甲1 嗰種失敗（空守衛拋錯）係喺**建立版本之前**發生，
 * 實測核實一個字都冇寫入。把乾淨失敗講成需要人手善後，
 * 會令幹事去做一次完全不必要嘅回退——而回退本身會建立新版本，
 * 即係一句嚇人嘅文案製造咗一個真正嘅多餘版本。
 *
 * 判斷方法係**去睇實際狀態**，唔係靠估：
 *   ・`RosterVersions` 有冇登記到新版本
 *   ・grid 工作表存唔存在（登記之前就已經建立咗）
 * 兩樣都冇 ⇒ 乾淨，可以直接再試。
 *
 * ⚠️ 查唔到嗰陣（連查都失敗）**一律當成「可能寫咗一半」**——
 * 呢個方向嘅錯比較安全：叫人核對一次，好過叫人放心而其實有半套資料。
 *
 * @param {string} quarterId 季度 ID
 * @param {number} baseVersionNo 失敗之前嘅最新版本號
 * @param {Error} err 原本嘅錯誤
 * @returns {Object} 失敗結果（`ok: false`）
 */
/**
 * 第七十七輪批次 EC 組：用舊版本作起點之後，幹事**再改**咗幾多格——同起點版本（第 K 版）比，
 * 唔係同最新一版比（同最新一版比嘅話，起點寫入嗰啲格全部會被當成人手改動）。
 * 比較用同一把尺：`normalizeOverlayCellText_()`（Config 顯示標籤當空白）；PersonID 一樣就當一樣。
 * @param {string} quarterId 季度 ID
 * @param {number} startPointNo 起點版本號
 * @param {Object[]} changes `resolveAuthoritativeState_()` 嘅 `changes`
 * @param {Object} context fine-tune context（要 `timezone`、`gridRender.labels`）
 * @returns {number}
 */
function countManualChangesBeyondStartPoint_(quarterId, startPointNo, changes, context) {
  const A = COLUMNS.ROSTER_ASSIGNMENTS;
  const labels = context && context.gridRender ? context.gridRender.labels : null;
  const byKey = {};
  readSheet_(SHEETS.ROSTER_ASSIGNMENTS).forEach(function (row) {
    if (String(row[A.QUARTER_ID] || '').trim() !== quarterId) return;
    if (Number(row[A.VERSION_NO]) !== Number(startPointNo)) return;
    const key = cellKey_(toDateString_(row[A.SERVICE_DATE], context.timezone),
      String(row[A.POST_ID] || '').trim(), Number(row[A.SLOT_INDEX]));
    byKey[key] = {
      personId: String(row[A.PERSON_ID] || '').trim(),
      name: String(row[A.PERSON_NAME_SNAPSHOT] || '').trim()
    };
  });
  return (changes || []).filter(function (c) {
    const was = byKey[cellKey_(c.serviceDate, c.postId, c.slotIndex)] || { personId: '', name: '' };
    if (c.manualPersonId && c.manualPersonId === was.personId) return false;
    return normalizeOverlayCellText_(c.manualText, labels) !== normalizeOverlayCellText_(was.name, labels);
  }).length;
}

/**
 * 第八十二輪批次 IF 組：最新一版之上未儲存嘅「以第 M 版作起點」，連同起點同最新一版**真正唔同**嘅格。
 *
 * 格嘅比較直接用 `RosterAssignments`（起點版本 vs 最新一版），唔靠 grid 偵測——
 * 儲存窗／完成窗要講得出「以第 M 版作起點」帶咗邊幾格返嚟。
 * 讀唔到 ⇒ 照舊當冇起點（`readStartPointBasisForSave_()` 已經 WARN）；比較失敗 ⇒ 格清單空、起點照計。
 * @param {string} quarterId 季度 ID
 * @param {number} baseVersionNo 最新一版
 * @param {Object} context fine-tune context（要 `timezone`、`gridRender.labels`）
 * @param {Object.<string,string>} postNameById 崗位中文名
 * @returns {?{versionNo: number, basisText: string, cells: Object[]}}
 */
function readPendingStartPointForSave_(quarterId, baseVersionNo, context, postNameById) {
  const basisText = readStartPointBasisForSave_(quarterId, baseVersionNo);
  const no = parseStartPointVersionNo_(basisText);
  if (no === null) return null;
  let cells = [];
  try {
    cells = listStartPointCellDiffs_(quarterId, no, baseVersionNo, context, postNameById);
  } catch (err) {
    log_('WARN', 'readPendingStartPointForSave_ 比較第 ' + no + ' 版與第 ' + baseVersionNo + ' 版失敗：' + err.message);
  }
  return { versionNo: no, basisText: basisText, cells: cells };
}

/**
 * 第八十二輪批次 IF 組：兩個版本之間唔同嘅格（PersonID 一樣 ⇒ 一樣；冇 PersonID 就比名字，顯示標籤當空白）。
 * @param {string} quarterId 季度 ID
 * @param {number} startNo 起點版本
 * @param {number} baseNo 最新一版
 * @param {Object} context fine-tune context
 * @param {Object.<string,string>} postNameById 崗位中文名
 * @returns {Object[]} `{serviceDate, postId, postNameTC, slotIndex, baseName, startName}`
 */
function listStartPointCellDiffs_(quarterId, startNo, baseNo, context, postNameById) {
  const A = COLUMNS.ROSTER_ASSIGNMENTS;
  const labels = context && context.gridRender ? context.gridRender.labels : null;
  const byVersion = {};
  byVersion[startNo] = {};
  byVersion[baseNo] = {};
  readSheet_(SHEETS.ROSTER_ASSIGNMENTS).forEach(function (row) {
    if (String(row[A.QUARTER_ID] || '').trim() !== quarterId) return;
    const v = Number(row[A.VERSION_NO]);
    if (!byVersion[v]) return;
    const serviceDate = toDateString_(row[A.SERVICE_DATE], context.timezone);
    const postId = String(row[A.POST_ID] || '').trim();
    const slotIndex = Number(row[A.SLOT_INDEX]);
    byVersion[v][cellKey_(serviceDate, postId, slotIndex)] = {
      serviceDate: serviceDate, postId: postId, slotIndex: slotIndex,
      personId: String(row[A.PERSON_ID] || '').trim(),
      name: normalizeOverlayCellText_(String(row[A.PERSON_NAME_SNAPSHOT] || '').trim(), labels)
    };
  });
  const out = [];
  Object.keys(byVersion[baseNo]).forEach(function (key) {
    const b = byVersion[baseNo][key];
    const s = byVersion[startNo][key] || { personId: '', name: '' };
    if (b.personId && b.personId === s.personId) return;
    if (!b.personId && !s.personId && b.name === s.name) return;
    out.push({ serviceDate: b.serviceDate, postId: b.postId, postNameTC: (postNameById || {})[b.postId] || b.postId,
      slotIndex: b.slotIndex, baseName: b.name, startName: s.name });
  });
  out.sort(function (x, y) {
    return x.serviceDate < y.serviceDate ? -1 : x.serviceDate > y.serviceDate ? 1
      : (x.postId < y.postId ? -1 : x.postId > y.postId ? 1 : x.slotIndex - y.slotIndex);
  });
  return out;
}

function buildSaveConfirmFailureResult_(quarterId, baseVersionNo, err) {
  const targetVersionNo = baseVersionNo + 1;

  let wroteSomething = true;   // 查唔到就當寫咗（安全方向）
  try {
    const registered = findLatestVersionNo_(quarterId) > baseVersionNo;
    const sheetExists = !!SpreadsheetApp.getActiveSpreadsheet()
      .getSheetByName(buildRosterSheetName_(quarterId, targetVersionNo));
    wroteSomething = registered || sheetExists;
  } catch (probeErr) {
    log_('WARN', '儲存失敗之後查不到寫入狀態，一律當作「可能只寫了一半」：' + probeErr.message);
  }

  if (!wroteSomething) {
    return {
      ok: false,
      versionCreated: false,
      publishFailed: false,
      partialWrite: false,
      message: buildThreePartMessage_(
        '儲存沒有做成（' + err.message + '）。',
        '沒有任何東西被寫入——第 ' + targetVersionNo + ' 版沒有建立，'
          + '職事表、修改申報、Stage 全部維持原樣，第 ' + baseVersionNo + ' 版仍然是最新一版。'
          + '沒有寄出任何電郵。',
        ['直接再按一次「儲存」就可以，不需要做任何清理',
          '如果再試仍然一樣，把上面整段文字交給開發者'])
    };
  }

  // 規格步 1.8：**最危險嘅一種。** 版本可能只寫咗一部分。
  // ⚠️ 一定要 **唔前進 Stage、唔發佈公開連結**——半套資料唔應該
  // 一路推落去令堂委／事奉人員睇到。
  return {
    ok: false,
    versionCreated: false,
    publishFailed: false,
    partialWrite: true,
    message: buildThreePartMessage_(
      '儲存到一半失敗了（' + err.message + '）。',
      '第 ' + targetVersionNo + ' 版可能只寫入了一部分。'
        + 'Stage 沒有前進，公開連結沒有更新，沒有寄出任何電郵。',
      ['去「進階與診斷 ▸ 系統出問題時怎樣做」找到最新版，核對第 ' + targetVersionNo + ' 版是否完整',
        '或者在主畫面第 2 步的版本清單選第 ' + baseVersionNo + ' 版，按〔用這一版作起點〕退回去'])
  };
}

/**
 * 決定 D4 嘅零改動路徑。
 * @param {string} quarterId 季度 ID
 * @param {Object} plan plan 結果
 * @returns {Object}
 */
function executeSaveConfirmZeroChange_(quarterId, plan) {
  // 第八十二輪批次 IG 組：零改動一律乜都唔做（第二十三輪 D4 嗰條推進度嘅路拿走）
  return {
    ok: true, versionCreated: false, publishFailed: false, stageAdvanced: false,
    zeroChange: true,
    message: '沒有偵測到任何改動，不需要儲存，沒有建立新版本。'
      + (plan.stage === QUARTER_STAGE.OFFICIAL_SENT
        ? '這一季已經正式發出過了。' : '要正式發出，按第 3 步〔給所有人〕。')
  };
}

/**
 * 比對前端送嚟嘅 `decisions` 係咪仲對應同一批格。
 *
 * ⚠️ 對唔上 ⇒ 拋錯，**唔可以就住寫落去**。詳細理由見檔頭。
 * @param {Object} plan 重新跑出嚟嘅 plan
 * @param {Object[]} decisions 前端送嚟嘅逐格決定
 * @returns {void}
 */
function assertSaveConfirmPlanStillFresh_(plan, decisions) {
  if (!decisions || decisions.length === 0) return;   // 冇送決定就冇嘢要比對

  const currentKeys = {};
  (plan.proposals || []).forEach(function (p) {
    currentKeys[p.serviceDate + '|' + p.postId + '|' + p.slotIndex] = true;
  });
  (plan.gridChanges || []).forEach(function (g) {
    currentKeys[g.serviceDate + '|' + g.postId + '|' + g.slotIndex] = true;
  });

  const stale = decisions.filter(function (d) {
    return !currentKeys[d.serviceDate + '|' + d.postId + '|' + d.slotIndex];
  });
  if (stale.length === 0) return;

  throw new Error(
    '職事表在你確認的期間被改動過，剛才的預覽已經過期。'
    + '請關掉這個畫面重新按一次「儲存」。');
}

/**
 * 第五十二輪批次 A 組：**造完版本之後嗰一句「公開連結點樣」。**
 *
 * ⚠️ 四個造版本嘅入口，之前只有一個（`apiGenerateDraftExecute_locked_()`）
 * 真係會去更新公開連結。其餘三個造完版本就完——而公開連結嘅畫面文案
 * 自己寫住：
 *
 *     這是唯一一條連結。它永遠指向你最近一次「儲存我的修改」的版本。
 *
 * 幹事重新生成一次，然後同堂委講「連結已經更新」，
 * 而堂委開連結見到嘅係舊嗰一版——**中間冇任何一個畫面提示過**。
 * 呢個係靜默嘅錯，唔係會報錯嘅錯。
 *
 * ⚠️ 呢一支**只負責砌嗰句字**，發佈本身仍然行
 * `tryPublishPublicRoster_()`——同一件事唔可以有第二個做法。
 * 呢一組 bug 嘅成因就係「同一件事四個地方做，其中三個漏咗」；
 * 再各自補一次只會把四個分岔變成四個新分岔。
 *
 * @param {Object} publish `tryPublishPublicRoster_()` 的結果
 * @param {number} versionNo 剛剛造出來的版本號
 * @param {string} quarterId 季度 ID
 * @returns {string} 要顯示給幹事看的一段字；成功時是一句簡短的確認
 */
function describePublishAfterGenerate_(publish, versionNo, quarterId) {
  if (!publish || !publish.failed) {
    return '公開連結已經更新到第 ' + versionNo + ' 版（連結地址不變）。';
  }
  // ⚠️ **唔可以只寫 log。** 寫 log 等於冇人知。
  //
  // 而且要講得出「收到連結嗰班人而家見到嘅係邊一版」——
  // 淨係講「發佈失敗」，幹事唔知嚴唔嚴重。
  let publishedVersion = '（查不到）';
  try {
    const P = COLUMNS.PUBLIC_LINKS;
    const row = readSheet_(SHEETS.PUBLIC_LINKS).filter(function (r) {
      return String(r[P.QUARTER_ID] || '').trim() === quarterId;
    })[0];
    publishedVersion = row ? ('第 ' + Number(row[P.LAST_PUBLISHED_VERSION]) + ' 版')
      : '（這一季還沒有發佈過公開連結）';
  } catch (err) {
    publishedVersion = '（查不到：' + err.message + '）';
  }
  return '⚠️ 職事表已經生成第 ' + versionNo + ' 版，'
    + '但公開連結沒有更新成功——\n'
    + '　 收到連結的人現在看到的仍然是' + publishedVersion + '。\n'
    + '　 請按「⚠️ 發佈公開職事表（一季一條固定連結）」重試一次。\n'
    + '　 失敗原因：' + publish.message;
}

/**
 * 發佈公開連結，把失敗降級成「唔算全盤失敗」（規格步 1.9）。
 *
 * ⚠️ 第五十五輪批次 A 組：**已經發佈咗最新嗰一版就唔使再發一次。**
 *
 * 點解要有呢一道：`applyRequests_()` 而家自己會發佈（見嗰邊嘅註解），
 * 而「儲存並確認」有申報嗰條路會行過 `applyRequests_()` 之後
 * 自己再發佈一次。冇呢一道嘅話，最常撳嗰粒掣就會**發佈兩次**。
 *
 * 而發佈唔係平嘢——`publishPublicRoster_()` 要砌成份公開內容、
 * 開／寫一個外部試算表、再讀分享設定。
 *
 * 呢一道只係讀一行 `PublicLinks`，成本低得多。
 *
 * ⚠️ 查唔到就**照發**。查唔到當成「已經發咗」係最差嗰種錯：
 * 收到連結嘅人會一直見住舊版，而冇任何一個畫面提示過。
 *
 * ⚠️ `apiRepublishPublicLink()`（幹事撳「重試」嗰粒）行嘅係
 * `publishPublicRoster_()`，**唔經呢一道**——重試就係要迫佢再發一次。
 *
 * @param {string} quarterId 季度 ID
 * @returns {{failed: boolean, message: string, skipped: (boolean|undefined)}}
 */
function tryPublishPublicRoster_(quarterId) {
  try {
    if (publicLinkAlreadyAtLatest_(quarterId)) {
      return { failed: false, message: '', skipped: true };
    }
  } catch (err) {
    // 查唔到 ⇒ 照發。
    log_('WARN', '查不到公開連結目前是哪一版，照樣發佈一次：' + err.message);
  }
  try {
    publishPublicRoster_(quarterId);
    return { failed: false, message: '' };
  } catch (err) {
    log_('WARN', 'tryPublishPublicRoster_ 失敗（版本已儲存，不當作全盤失敗）：' + err.message);
    return { failed: true, message: err.message };
  }
}

/**
 * 公開連結而家指住嘅，係咪已經係最新嗰一版？
 *
 * ⚠️ 查唔到／未發佈過一律回 `false`（＝要發）。
 *
 * @param {string} quarterId 季度 ID
 * @returns {boolean}
 */
function publicLinkAlreadyAtLatest_(quarterId) {
  // ⚠️ 第六十三輪批次 A 組：「最新」唔止係版本號一樣——
  // 同一版之後有人改過（填講員／翻譯／獻花）都唔係最新。
  // 判斷只有一份：`evaluatePublicLinkFreshness_()`。
  const f = evaluatePublicLinkFreshness_(quarterId);
  return f.latestVersionNo >= 0 && f.rowExists && !f.stale;
}

/**
 * ⚠️⚠️ 第六十三輪批次 A 組：**公開連結係咪「過期」——唯一嘅判斷。**
 *
 * 現場（`2027T4`）：v0 喺 11:20:43 生成，公開連結 11:20:51 自動發佈；
 * 之後 11:21–11:23 經「填講員／翻譯／獻花」填咗 12 週講員、4 週獻花。
 * 一個月之後讀公開試算表：標題仍然係「更新時間：2026-09-08 11:20:51」，
 * **13 週講員全部「待確認」**。
 *
 * 成因：填講員係直接改最新版本（唔造新版本），而全系統只有「造新版本」
 * 嗰幾條路先會發佈；`publicLinkAlreadyAtLatest_()` 舊寫法只比版本號，
 * 所以就算有人叫佢發佈，佢都會以為「已經係最新」而略過。
 *
 * 實際後果：正常流程「生成 → 填講員 → 寄給堂委審閱」，審閱信信末嗰條
 * 永久連結開出嚟，講員一欄全部「待確認」——堂委會以為幹事未填。
 *
 * 「過期」＝任何一樣：
 *   ・`LastPublishedVersion` ≠ 最新版本號（`VERSION`）
 *   ・最新版本喺 `RosterAssignments` 嘅最大 `UpdatedAt` ＞ `LastPublishedAt`
 *     （`EDITED_AFTER_PUBLISH`）
 *   ・`LastPublishedAt` 讀唔到（`UNKNOWN_PUBLISH_TIME`）——寧可重發一次
 *
 * ⚠️ 冇連結（從來未發佈過）**唔叫過期**，係另一個狀態（`hasLink: false`），
 * 由 `assertPublicLinkReady_()` 同 Mailer 嗰道關卡處理。
 *
 * ⚠️ 下面每一處都叫呢一支，唔可以各自寫：
 *   `tryPublishPublicRoster_()` 嘅「已經係最新」、寄出前
 *   （`ensurePublicLinkFreshBeforeSend_()`）、Dashboard 嘅 `publicLink.stale`。
 *
 * @param {string} quarterId 季度 ID
 * @returns {{hasLink: boolean, rowExists: boolean, stale: boolean, reason: string, message: string,
 *   latestVersionNo: number, publishedVersionNo: ?number,
 *   lastEditAt: string, lastPublishedAt: string}}
 */
function evaluatePublicLinkFreshness_(quarterId) {
  const latest = findLatestVersionNo_(quarterId);
  const row = findPublicLinkRow_(quarterId);
  const hasLink = !!(row && String(row.fileUrl || '').trim());
  const publishedNo = row ? Number(row.lastPublishedVersion) : NaN;
  const out = {
    hasLink: hasLink, rowExists: !!row, stale: false, reason: '', message: '',
    latestVersionNo: latest,
    publishedVersionNo: isFinite(publishedNo) && row && row.lastPublishedVersion !== ''
      ? publishedNo : null,
    lastEditAt: '', lastPublishedAt: ''
  };
  if (latest < 0 || !row) return out;

  if (out.publishedVersionNo === null || out.publishedVersionNo !== latest) {
    out.stale = true;
    out.reason = 'VERSION';
    out.message = '公開連結顯示的是'
      + (out.publishedVersionNo === null ? '一個查不到的版本' : ('第 ' + out.publishedVersionNo + ' 版'))
      + '，最新是第 ' + latest + ' 版。';
    return out;
  }

  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const publishedAt = normalizeSheetTimestamp_(
    row.lastPublishedAtRaw !== undefined ? row.lastPublishedAtRaw : row.lastPublishedAt, timezone);
  const lastEditAt = readLatestAssignmentUpdatedAt_(quarterId, latest, timezone);
  out.lastPublishedAt = publishedAt || '';
  out.lastEditAt = lastEditAt || '';

  // 冇任何 `UpdatedAt` ⇒ 判斷唔到內容新舊，只可以靠版本號（上面已經過咗）
  if (!lastEditAt) return out;

  if (!publishedAt) {
    out.stale = true;
    out.reason = 'UNKNOWN_PUBLISH_TIME';
    out.message = '查不到公開連結上一次是甚麼時候發佈的，為安全起見當作未更新。';
    return out;
  }
  if (lastEditAt > publishedAt) {
    out.stale = true;
    out.reason = 'EDITED_AFTER_PUBLISH';
    out.message = '公開連結在 ' + publishedAt + ' 發佈，之後在 ' + lastEditAt
      + ' 這一版有格子改過（例如填了人手填寫的崗位），公開連結上看不到。';
  }
  return out;
}

/**
 * ⚠️⚠️ 第六十三輪批次 A 組：**寄出之前，公開連結一定要係最新。**
 *
 * 步驟 2／4／5 嘅寄出（`executeStep2_()`／`executeStep4Send_()`／
 * `executeStep5Send_()`——網頁、選單、彩排全部行呢三支）一開頭叫。
 *
 *   過期 ⇒ 先 `tryPublishPublicRoster_()`
 *   發佈失敗 ⇒ 三段式訊息擋住，**一封都唔寄**
 *   冇連結 ⇒ 唔理（`assertPublicLinkReady_()`／Mailer 嗰道會擋）
 *   查唔到係咪最新 ⇒ 照發一次（同 `tryPublishPublicRoster_()` 一樣嘅取向）
 *
 * ⚠️ 填講員之後**唔會**每一格都重發佈——一格一次會慢到用唔到。
 * 所以先至要喺「寄出」呢個收件人真係會開連結嘅時刻補。
 *
 * @param {string} quarterId 季度 ID
 * @returns {{republished: boolean, freshness: Object}}
 */
function ensurePublicLinkFreshBeforeSend_(quarterId) {
  let freshness;
  try {
    freshness = evaluatePublicLinkFreshness_(quarterId);
  } catch (err) {
    log_('WARN', '寄出前查不到公開連結是不是最新，照樣重新發佈一次：' + err.message);
    freshness = { hasLink: true, stale: true, reason: 'CHECK_FAILED',
      message: '查不到公開連結是不是最新（' + err.message + '）。' };
  }
  if (!freshness.hasLink || !freshness.stale) return { republished: false, freshness: freshness };

  const publish = tryPublishPublicRoster_(quarterId);
  if (publish.failed) {
    throw new Error(buildThreePartMessage_(
      '公開連結未更新到最新內容（' + freshness.message + '），而重新發佈失敗（' + publish.message + '）。',
      '一封都沒有寄出。如果照樣寄，收件人開連結看到的是舊內容。',
      [
        '按主畫面上的「立即重新發佈」再試',
        '或者去「進階與診斷 ▸ 重新發佈公開連結」',
        '發佈好之後再寄一次'
      ]));
  }
  return { republished: !publish.skipped, freshness: freshness };
}

/**
 * ⚠️ 第六十五輪批次 Z 組：申報帶嚟嘅改動，接手嘅人同日喺新版本仲有其他崗位 ⇒
 * 喺嗰一行加 `sameDayNote`（例如「P9012 同日亦擔任 主席」——畫面用中文名）。
 *
 * 現場：兩次實測「不能服侍」嘅替補都揀咗同日已經做主席嘅人去做司事，
 * 儲存完成畫面一個字都冇提。
 *
 * @param {Object[]} rows `buildSavedChangeRows_(diffs, …)` 嘅結果（同 `diffs` 一一對應，**就地加**）
 * @param {Object[]} diffs `diffVersionAssignments_()` 嘅結果
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 新版本
 * @param {Object.<string, string>} postNames `postId` → 崗位中文名
 * @returns {Object[]} 同一個 `rows`
 */
function noteRequestSameDayDuties_(rows, diffs, quarterId, versionNo, postNames) {
  const A = COLUMNS.ROSTER_ASSIGNMENTS;
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const byPersonDate = {};
  readSheet_(SHEETS.ROSTER_ASSIGNMENTS).forEach(function (row) {
    if (String(row[A.QUARTER_ID] || '').trim() !== quarterId) return;
    if (Number(row[A.VERSION_NO]) !== Number(versionNo)) return;
    const personId = String(row[A.PERSON_ID] || '').trim();
    if (!personId) return;
    const k = personId + '|' + toDateString_(row[A.SERVICE_DATE], timezone);
    (byPersonDate[k] = byPersonDate[k] || []).push({ postId: row[A.POST_ID], slotIndex: Number(row[A.SLOT_INDEX]) });
  });
  (diffs || []).forEach(function (d, i) {
    const row = rows[i];
    if (!row || !d.toPersonId) return;
    const others = (byPersonDate[d.toPersonId + '|' + d.serviceDate] || []).filter(function (c) {
      return !(c.postId === d.postId && Number(c.slotIndex) === Number(d.slotIndex));
    });
    if (others.length === 0) return;
    const names = [];
    others.forEach(function (c) {
      const n = (postNames || {})[c.postId] || c.postId;
      if (names.indexOf(n) === -1) names.push(n);
    });
    row.sameDayNote = (row.toName || d.toPersonId) + ' 同日亦擔任 ' + names.join('、');
  });
  return rows;
}

/**
 * 第四十二輪批次 D 組：這一次儲存了什麼，逐格。
 *
 * ⚠️ 兩批來源要分得清：
 *   `MANUAL`　幹事自己在 grid 上改的（`resolved.changes`）
 *   `REQUEST` 套用修改申報帶來的（比對兩個版本讀出來）
 *
 * ⚠️ 同一格兩邊都有 ⇒ **幹事那一批贏**。那是第四十輪定下的規矩
 *（`plan.overlaps`：幹事已經親手改過那些格，申報不套用）。
 * 顯示次序要同實際行為一致，否則畫面會講一件事而系統做另一件事。
 *
 * ⚠️ 比對失敗不可以令整個儲存變成失敗——版本已經寫好了。
 * 退回「只列幹事那一批」，並且在 log 講一句。
 *
 * @param {string} quarterId 季度 ID
 * @param {number} baseVersionNo 舊版本
 * @param {number} newVersionNo 新版本
 * @param {Object[]} manualChanges `resolved.changes`
 * @param {Object.<string, string>} postNames `postId` → 崗位中文名
 * @param {boolean} hasRequests 這一次有沒有走套用申報那一條
 * @returns {Object[]} 逐格清單
 */
function buildSavedChangeRowsForSave_(
  quarterId, baseVersionNo, newVersionNo, manualChanges, postNames, hasRequests) {
  const manual = buildSavedChangeRows_(manualChanges, postNames, 'MANUAL');
  if (!hasRequests) return manual;

  let fromRequests = [];
  try {
    const diffs = diffVersionAssignments_(quarterId, baseVersionNo, newVersionNo);
    fromRequests = buildSavedChangeRows_(diffs, postNames, 'REQUEST');
    // 第六十五輪批次 Z 組：申報帶嚟嘅替補同日已經有另一個崗位 ⇒ 儲存完成畫面講出嚟
    noteRequestSameDayDuties_(fromRequests, diffs, quarterId, newVersionNo, postNames);
  } catch (err) {
    log_('WARN', 'buildSavedChangeRowsForSave_ 未能比對兩個版本（版本本身已經儲存好）：'
      + err.message);
    return manual;
  }
  return mergeSavedChangeRows_(manual, fromRequests);
}
