/**
 * 第二十三輪批次階段 E：掣 2／3／4 嘅共用前置檢查同內容閘。
 *
 * 對應 `docs/幹事介面規格.md` 第 1.5／1.7／2.6／2.7 節。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 一條總原則（規格 1.7）
 * ─────────────────────────────────────────────────────────────────────
 *
 * > **掣 1 係唯一會改動職事表內容嘅掣。掣 2／3／4 只寄信，永不改內容。**
 *
 * 所以掣 2／3／4 執行之前一律先檢查「有冇未儲存嘅改動」，有就拒絕並指去
 * 掣 1（決定 D5）。
 *
 * 點解要噉：如果掣 2 可以喺「grid 已經改咗但未儲存」嘅情況下寄出，
 * 堂委收到嘅係**舊版本嘅連結**，而幹事以為佢哋睇緊自己啱啱改完嗰版——
 * 呢種「以為寄咗新嘢、其實寄咗舊嘢」係最難察覺嘅一類錯，
 * 因為每一步睇落都成功咗。
 */

/**
 * 規格 1.5：三段式錯誤訊息。**缺一不可。**
 *
 * 只寫技術原因（例如「Stage 不符」）對幹事完全冇用——佢知道出咗事，
 * 但唔知而家個表係咩狀態，亦唔知下一步做咩。
 *
 * @param {string} whatHappened 發生了什麼
 * @param {string} currentState 現在的情況
 * @param {string[]} whatYouCanDo 你可以怎樣做（逐條）
 * @returns {string}
 */
function buildThreePartMessage_(whatHappened, currentState, whatYouCanDo) {
  return '發生了甚麼：' + whatHappened + '\n'
    + '現在的情況：' + currentState + '\n'
    + '你可以怎樣做：\n'
    + (whatYouCanDo || []).map(function (s) { return '　・' + s; }).join('\n');
}

/* ═════════════════════════════════════════════════════════════════════
 * 第四十八輪批次 A 組：**〔寄出但不儲存〕——一道特登設落嘅閘開一個缺口。**
 * ═════════════════════════════════════════════════════════════════════
 *
 * ⚠️ 呢個缺口唔係「幹事想繞過安全閘」。
 *
 *   ・公開職事表嗰條永久連結**本來就**指向最近一次儲存嗰一版。
 *     寄一條連結出去，收信嘅人睇到嘅一直都係嗰一版——寄同唔寄冇分別。
 *   ・幹事可能正喺表上試改幾格、未決定要唔要，而審閱信今日一定要出。
 *     逼佢先儲存，等於逼佢把未決定嘅嘢變成正式一版。
 *   ・表上嗰幾格未儲存嘅改動，亦都可能純粹係撞到鍵盤撞出嚟。
 *
 * 所以真正嘅風險**唔係**寄出舊嗰一版，
 * 而係**幹事以為寄出去嘅係佢啱啱改嗰一版**。
 * 整個缺口要防嘅就只有呢一件事——所以佢窄，而且留痕。
 */

/**
 * 呢一種「未儲存」可唔可以放行？**純函式。**
 *
 * ⚠️ 缺口只開得咁窄：
 *
 *   ・`gridChangeCount > 0` ＋ 其餘全部 0 ⇒ **可以**
 *   ・`unresolvedCount > 0` ⇒ **唔可以**。嗰個唔係「幹事改咗未儲存」，
 *     係「表上有系統讀唔明嘅字」——寄咗出去之後嗰幾格會變成乜，
 *     系統自己都講唔出。
 *   ・`pendingRequestCount > 0` ⇒ **唔可以**。嗰啲仲未入到表度。
 *   ・讀唔到（`-1`）⇒ **唔可以**。「查不到」唔等於「冇嘢」，
 *     而呢個方向估錯咗，就係寄一份冇人知內容嘅嘢出去。
 *
 * @param {Object} state `readDashboardUnsavedState_()` 的結果
 * @returns {{allowed: boolean, reason: string}} 不放行時 `reason` 講得出原因
 */
function canSendWithUnsavedChanges_(state) {
  const s = state || {};
  if (s.error || s.gridChangeCount < 0 || s.unresolvedCount < 0
      || s.pendingRequestCount < 0) {
    return {
      allowed: false,
      reason: '系統查不到目前有沒有未儲存的改動（' + (s.error || '原因不明') + '）。'
        + '「查不到」不等於「沒有」，所以這一次不能用「寄出但不儲存」。'
    };
  }
  if (s.unresolvedCount > 0) {
    return {
      allowed: false,
      reason: '表上有 ' + s.unresolvedCount + ' 格的文字系統認不出來。'
        + '那不是「你改了還沒儲存」，那是系統讀不懂那幾格——'
        + '寄出去之後那幾格會變成甚麼，系統自己也說不出，'
        + '所以這一次不能用「寄出但不儲存」。先去「儲存」把那幾格處理好。'
    };
  }
  if (s.pendingRequestCount > 0) {
    return {
      allowed: false,
      reason: '有 ' + s.pendingRequestCount + ' 筆修改申報還沒有處理。'
        + '那些東西還沒有進到表上，所以這一次不能用「寄出但不儲存」。'
        + '先去「儲存」處理它們。'
    };
  }
  if (!(s.gridChangeCount > 0)) {
    return { allowed: false, reason: '目前沒有未儲存的改動，不需要用這一個。' };
  }
  return { allowed: true, reason: '' };
}

/**
 * 前端到底有冇**明確**要求「寄出但不儲存」？**純函式。**
 *
 * ⚠️⚠️ **只認布林 `true`。**
 *
 * 「冇傳就當 true」、`if (sendOptions.allowUnsaved)`、
 * 或者任何預設放行嘅寫法，都會令一個**根本冇撳過嗰粒掣**嘅寄出
 * 靜靜跳過閘門——而嗰個正正就係呢道閘當初要防嗰件事。
 *
 * 特別要當心 `'false'` 呢個字串：佢係 truthy，
 * 用 `if (flag)` 寫法會靜靜放行。
 *
 * @param {Object} sendOptions 前端傳來的寄送選項
 * @returns {boolean} 只有明確 `true` 才回 true
 */
function resolveAllowUnsavedFlag_(sendOptions) {
  return !!sendOptions && sendOptions.allowUnsaved === true;
}

/**
 * 掣 2／3／4 嘅共用前置檢查（決定 D5）。三項任一成立即拋錯。
 *
 * 三項係：
 * 1. grid 上有系統認得出嘅人手改動
 * 2. grid 上有系統認不出嘅文字
 * 3. `Requests` 有待處理申報
 *
 * 第四十八輪批次 A3 組多咗第三個參數。`allowUnsaved === true` 而且
 * `canSendWithUnsavedChanges_()` 認可嗰陣唔拋錯，**但一定要回傳當時
 * 嘅狀態**——呼叫方要用佢寫紀錄。唔回傳嘅話，「寄咗第幾版、當時有
 * 幾多格未儲存」呢件事就冇人記得低。
 *
 * @param {string} quarterId 季度 ID
 * @param {string} actionName 動作名（訊息用），例如「寄給堂委審閱」
 * @param {boolean=} allowUnsaved 明確傳 `true` 才可能放行
 * @returns {Object} `{versionNo, state, released}`；
 *   `released=true` 代表係用咗缺口放行，唔係本來就冇未儲存改動
 * @throws {Error} 有未儲存改動而又冇放行時拋三段式訊息
 */
function assertNoUnsavedChanges_(quarterId, actionName, allowUnsaved) {
  const versionNo = findLatestVersionNo_(quarterId);
  const state = readDashboardUnsavedState_(quarterId, versionNo);
  if (!state.hasAny) return { versionNo: versionNo, state: state, released: false };

  // ── 第四十八輪批次 A3 組：缺口 ────────────────────────────────
  //
  // ⚠️ 兩個條件**都**要成立：
  //   一、前端明確傳咗 `true`（`resolveAllowUnsavedFlag_()`）
  //   二、呢一種未儲存本身放得行（`canSendWithUnsavedChanges_()`）
  //
  // 放行條件唔喺呢度再寫一次——同一件事兩個算法，一定會分岔，
  // 而分岔咗之後前端會畫一粒撳咗拋錯嘅掣。
  // ⚠️ `=== true`。呼叫方已經用 `resolveAllowUnsavedFlag_()` 把
  // 前端傳嚟嗰個值收窄成布林；呢度再守一次，唔認 truthy。
  if (allowUnsaved === true) {
    const verdict = canSendWithUnsavedChanges_(state);
    if (verdict.allowed) {
      return { versionNo: versionNo, state: state, released: true };
    }
    // ⚠️ 唔可以靜靜當成「冇放行」跌落去下面嗰段通用訊息——
    // 幹事撳咗〔寄出但不儲存〕，佢要知嘅係**點解呢一次唔得**。
    throw new Error(buildThreePartMessage_(
      verdict.reason,
      '「' + actionName + '」沒有執行，沒有寄出任何電郵。'
        + '你在表上的東西一格都沒有動。',
      ['先按「儲存」，把表上的東西處理好，之後再按「' + actionName + '」',
        '如果那些東西是打錯的，把那幾格改回原樣']));
  }

  const bits = [];
  if (state.gridChangeCount > 0) bits.push('你在表上改了 ' + state.gridChangeCount + ' 格');
  if (state.unresolvedCount > 0) bits.push('有 ' + state.unresolvedCount + ' 格的文字系統認不出');
  if (state.pendingRequestCount > 0) bits.push('有 ' + state.pendingRequestCount + ' 筆修改申報未處理');
  // 讀唔到（-1）嗰種情況：唔可以講「零改動」，要誠實講「查不到」。
  if (bits.length === 0) bits.push('系統查不到目前有沒有未儲存的改動（' + (state.error || '原因不明') + '）');

  throw new Error(buildThreePartMessage_(
    bits.join('，') + '，未儲存。',
    '職事表沒有任何改動，第 ' + (versionNo < 0 ? '—' : versionNo)
      + ' 版仍然是最新一版。「' + actionName + '」沒有執行，沒有寄出任何電郵。',
    [
      '先按「儲存」，把改動儲存成新一版，之後再按「' + actionName + '」',
      '如果那些改動是打錯的，把那幾格改回原樣，這個按鈕就會重新亮起'
    ]
  ));
}

/**
 * 規格 2.6 第 2 層：掣 3 防重複。
 *
 * `SendLog` 內呢個季度**不論版本、不論 `DRY_RUN`** 只要有任何 `OFFICIAL`
 * 紀錄即拒絕。
 *
 * ⚠️ 點解要「不論版本」：正式發出係一季一次嘅動作。如果按版本判斷，
 * 幹事只要建多一個版本就可以再「正式發出」一次，全體事奉人員會收到第二封
 * 「正式」通知——對佢哋嚟講就係「究竟邊封先算數」。
 *
 * ⚠️ 點解要「不論 DRY_RUN」：DRY_RUN 紀錄代表呢個動作**已經行過一次**。
 * 測試模式下行過，之後轉真實模式再行，中間如果冇人記得清 SendLog，
 * 系統應該提出嚟俾人知，而唔係靜靜再寄一次。
 *
 * @param {string} quarterId 季度 ID
 * @returns {void}
 * @throws {Error} 已經有 OFFICIAL 紀錄時拋三段式訊息
 */
function assertNeverOfficiallySent_(quarterId) {
  const info = summariseOfficialSendLogRows_(quarterId);
  const count = info.count;
  const lastSentAt = info.lastSentAt;
  if (count === 0) return;

  throw new Error(buildThreePartMessage_(
    '這一季已經正式發出過了（寄出記錄有 ' + count + ' 筆'
      + (lastSentAt ? '，最後一次是 ' + lastSentAt : '') + '）。',
    '沒有寄出任何電郵，職事表沒有任何改動。',
    [
      '如果之後有改動要通知事奉人員，用第 3 步的〔變動的人〕——只會寄給安排真的改過的人',
      '如果你認為這是誤判（例如之前只是測試模式試行），'
        + '要先請管理員清除那些寄出紀錄，這個按鈕才會重新亮起'
    ]
  ));
}

/**
 * 這一季 SendLog 的 OFFICIAL 紀錄（任何狀態）。〔給所有人〕的把關及第一百一十輪批次 TB-2 組
 * 〔不再繼續這一批〕之後的進度判斷用同一個數。
 * @param {string} quarterId
 * @param {Object[]=} rows SendLog 各行（測試可以傳入）
 * @returns {{count: number, lastSentAt: string}}
 */
function summariseOfficialSendLogRows_(quarterId, rows) {
  const C = COLUMNS.SEND_LOG;
  let lastSentAt = '';
  let count = 0;
  (rows || readSheet_(SHEETS.SEND_LOG)).forEach(function (row) {
    if (String(row[C.QUARTER_ID] || '').trim() !== quarterId) return;
    if (String(row[C.STAGE] || '').trim() !== MAIL_STAGES.OFFICIAL) return;
    count++;
    const sentAt = String(row[C.SENT_AT] || '');
    if (sentAt && sentAt > lastSentAt) lastSentAt = sentAt;
  });
  return { count: count, lastSentAt: lastSentAt };
}

/**
 * @param {string} quarterId
 * @returns {number} 這一季 SendLog 的 OFFICIAL 紀錄數
 */
function countOfficialSendLogRows_(quarterId) {
  return summariseOfficialSendLogRows_(quarterId).count;
}

/**
 * 規格 2.7 內容閘：比對最新版本每人嘅派工摘要與上次寄出時記錄嘅
 * `AssignmentHash`，回傳逐個有改動嘅人。
 *
 * 沿用 `computeResendDiff_()`（`ResendFlow.gs`）——**唔喺呢度重寫一次比對
 * 邏輯**。第十八輪就係因為「兩個工具各自實作同一個判斷」而分岔咗。
 *
 * 呢度加嘅係「改咗邊幾格、原本／而家」——規格 2.7 明確要求確認畫面
 * 唔可以只寫數字：`這是幹事唯一一次可以人眼看出「係咪真係想改咁多人」
 * 的關口`。
 *
 * @param {string} quarterId 季度 ID
 * @returns {{versionNo: number, changed: Object[], context: Object}}
 */
/**
 * 第二十六輪批次階段 A2-2：呢一季有冇公開連結。**純讀取。**
 *
 * ⚠️ 呢個係「唔好靜靜滑過去」嘅一個具體實作：查唔到就要有一個
 * **明確嘅缺失狀態**回出去，唔係一個空字串。呼叫方（掣 2 嘅前置檢查、
 * 前端）憑呢個決定擋唔擋。
 * @param {string} quarterId 季度 ID
 * @returns {{hasLink: boolean, fileUrl: string, checkFailed: boolean, error: string}}
 */
function readPublicLinkState_(quarterId) {
  try {
    const row = findPublicLinkRow_(quarterId);
    const url = row && row.fileUrl ? String(row.fileUrl).trim() : '';
    return { hasLink: url !== '', fileUrl: url, checkFailed: false, error: '' };
  } catch (err) {
    // ⚠️ 讀唔到 ≠ 冇連結。**唔可以當成「冇連結」**（會無謂擋住幹事），
    // 亦**唔可以當成「有連結」**（會放行一封空連結嘅信）。
    // 所以另開一個 `checkFailed` 狀態，由呼叫方誠實顯示「查不到」。
    log_('WARN', 'readPublicLinkState_ 讀不到 PublicLinks：' + err.message);
    return { hasLink: false, fileUrl: '', checkFailed: true, error: err.message };
  }
}

/**
 * 掣 2「寄給堂委審閱」嘅前置檢查：冇公開連結就拒絕執行。
 *
 * ⚠️ 呢道關卡同 `Mailer.gs` 嗰道（`assertPublicRosterUrlAvailableForStage_()`）
 * **唔係重複**，兩道嘅角色唔同：
 *   呢一道　早，畀到一個有用嘅畫面（附「立即發佈」掣），
 *          而且喺撳確認之前就講，唔使幹事行完成個流程先撞板
 *   嗰一道　深，喺真正寄信之前最後一刻擋，涵蓋選單版同任何其他呼叫端
 *
 * 只有前者嘅話，選單版仍然會寄出空連結；只有後者嘅話，幹事會喺確認畫面
 * 之後先見到錯誤，而且冇一粒掣可以即刻補救。
 * @param {string} quarterId 季度 ID
 * @returns {void} 缺連結時拋出三段式錯誤
 */
function assertPublicLinkReady_(quarterId) {
  const state = readPublicLinkState_(quarterId);
  if (state.hasLink) return;

  if (state.checkFailed) {
    throw new Error(buildThreePartMessage_(
      '查不到這一季有沒有公開連結（' + state.error + '）。',
      '一封都沒有寄出。這不代表沒有連結，只代表系統現在看不到。',
      [
        '重新整理這一頁再試一次',
        '如果一直查不到，去「進階與診斷 ▸ 重新發佈公開連結」發佈一次'
      ]));
  }

  throw new Error(buildThreePartMessage_(
    '這一季（' + quarterId + '）還沒有公開連結。',
    '一封都沒有寄出。如果照樣寄，堂委會收到一封連結是空白的信，'
      + '而畫面上不會有任何提示。',
    [
      '按下面的「立即發佈」，發佈好之後會自動回到這裏',
      '或者去「進階與診斷 ▸ 重新發佈公開連結」'
    ]));
}

/**
 * 階段 A2-4：重新發佈公開連結。**會寫入**（建立／更新公開試算表）。
 *
 * 本來只有試算表選單有。掣 2 嘅錯誤訊息指去呢度，所以呢一輪一定要有。
 * @param {string} quarterId 季度 ID
 * @returns {Object}
 */
function apiRepublishPublicLink(quarterId) {
  assertWebAppRequestAllowed_();
  const versionNo = findLatestVersionNo_(quarterId);
  if (versionNo < 0) {
    return {
      ok: false,
      message: buildThreePartMessage_(
        '這一季還沒有任何版本，沒有東西可以發佈。',
        '甚麼都沒有改動。',
        ['先在第 1 步按生成職事表的按鈕'])
    };
  }
  try {
    withMutationLock_('更新公開連結', function () { return publishPublicRoster_(quarterId); });
    const state = readPublicLinkState_(quarterId);
    return { ok: true, fileUrl: state.fileUrl, versionNo: versionNo };
  } catch (err) {
    return {
      ok: false,
      message: buildThreePartMessage_(
        '發佈公開連結失敗（' + err.message + '）。',
        '職事表本身沒有受影響，只是公開連結沒有更新。',
        [
          '重新整理這一頁再試一次',
          '如果一直失敗，把這句錯誤訊息交給開發者'
        ])
    };
  }
}

function planResendChangedPersons_(quarterId) {
  const versionNo = findLatestVersionNo_(quarterId);
  if (versionNo < 0) throw new Error('找不到 ' + quarterId + ' 已生成的版本。');

  const context = buildMailContext_(quarterId, versionNo, MAIL_STAGES.RESEND);
  const changed = computeResendDiff_(context).map(function (c) {
    return {
      personId: c.personId,
      nameTC: c.nameTC,
      hasAssignments: c.hasAssignments,
      // 第六十三輪批次 R 組：安排真係改咗（有舊 hash 而且唔同），定係上次冇收到。
      // 確認框同狀態卡嘅標題數字只計前者。理由見 `isArrangementChangedSinceLastSend_()`。
      arrangementChanged: isArrangementChangedSinceLastSend_(c),
      firstNotifyDueToEmail: !!c.firstNotifyDueToEmail,
      hasEmail: !!(context.peopleById[c.personId] && context.peopleById[c.personId].email),
      // 規格 2.7：確認畫面要列得出「改了哪幾格」，唔可以只寫數字——
      // 呢個係幹事唯一一次可以人眼睇出「係咪真係想改咁多人」嘅關口。
      //
      // 第二十五輪批次階段 D：「原本係咩」而家攞到喇。
      // `buildMailContext_()` 加咗 `lastSummaryByPerson`，讀 SendLog 嘅
      // `AssignmentSummary` 欄——嗰欄一直都有寫入，只係從來冇讀返出嚟。
      //
      // ⚠️ 攞唔到嗰啲（第一次收信、或者舊紀錄冇填 summary）**一律
      // 保持空字串，唔會擺一個似層層嘅值落去**（例如攞現在嗰個當原本、
      // 或者寫「無」）。前端見到空字串會顯示「（上次的安排沒有記錄）」
      // ——講「冇記錄」係誠實嘅，扮到有得比較就會令幹事以為自己核對過。
      previousSummary: (context.lastSummaryByPerson || {})[c.personId] || '',
      newJoiner: c.newJoiner === true,
      // ─────────────────────────────────────────────────────────────
      // ⚠️ 第三十四輪批次丙3：**兩邊要用同一個日期 formatter。**
      // ─────────────────────────────────────────────────────────────
      //
      // 2026-08-20 實測：同一格派工、零改動，畫面卻顯示
      //
      //   原本：26/12 司琴
      //   現在：2027-12-26　司琴
      //
      // 幹事會以為真係改咗。成因：`previousSummary` 來自 SendLog 嘅
      // `AssignmentSummary`（由 `buildAssignmentSummary_()` 砌，用 Config
      // 嘅 `MAIL_SUMMARY_DATE_FORMAT`，即 `dd/MM`），而 `currentSummary`
      // 喺呢度用原始 `serviceDate` 直接砌（`yyyy-MM-dd`）。
      //
      // 而家直接叫**同一個函式** `buildAssignmentSummary_()`——
      // 唔係喺呢度照抄一次佢嘅格式（照抄就係第二個真相來源，
      // 而 Config 改咗格式之後又會再對唔上）。
      currentSummary: buildAssignmentSummary_(
        c.assignments || [], context.postNames, context.timezone)
    };
  });

  // ⚠️ 第八十一輪批次 HB 組：新加入（基準版本冇安排）⇒「原本」明寫「上一次沒有安排」，唔係「沒有記錄」
  changed.forEach(function (c) {
    if (c.newJoiner) c.previousSummary = RESEND_NEW_JOINER_PREVIOUS_TEXT;
  });
  const arrangementChangedCount = changed.filter(function (c) { return c.arrangementChanged; }).length;
  return {
    versionNo: versionNo,
    changed: changed,
    context: context,
    // 第六十三輪批次 R 組
    arrangementChangedCount: arrangementChangedCount,
    notReceivedCount: changed.length - arrangementChangedCount,
    // 第七十八輪批次 FA 組：唔喺改動名單入面嘅收件人（〔給所有人〕）都要有「現在」
    currentByPerson: buildCurrentArrangementByPerson_(context)
  };
}

/**
 * ⚠️ 第七十八輪批次 FA 組：**這一版每一位嘅現時安排**（唔淨係改動名單入面嗰幾位）。
 *
 * 現場（第七十七輪回歸 G23）：正式發出之後〔給所有人〕確認窗「這一次會寄給的 54 位」，
 * 每一位（包括明明有崗位嘅）都寫「現在：（這一季沒有安排）」——因為只有
 * `planResendChangedPersons_()` 嘅改動名單有 `currentSummary`，其餘收件人落空。
 *
 * 用**同一個** `buildAssignmentSummary_()`（第三十四輪丙3：兩邊日期格式要一致）。
 * 唔喺回傳入面嘅人＝這一版真係冇崗位。
 *
 * @param {Object} context `buildMailContext_()` 的結果（要 `assignmentsByPerson`）
 * @returns {Object.<string, {hasAssignments: boolean, currentSummary: string}>}
 */
function buildCurrentArrangementByPerson_(context) {
  const out = {};
  const byPerson = (context && context.assignmentsByPerson) || {};
  Object.keys(byPerson).forEach(function (personId) {
    const assignments = byPerson[personId] || [];
    if (assignments.length === 0) return;
    out[personId] = {
      hasAssignments: true,
      currentSummary: buildAssignmentSummary_(assignments, context.postNames, context.timezone)
    };
  });
  return out;
}

/**
 * ⚠️⚠️ 第六十五輪批次 Y 組：改動後重發確認框——**「這一次會寄」同「這一次唔寄」分開。**
 *
 * 現場（回歸測試 R1.2、R4.20）：確認框「上次正式發出時沒有收到的 54 位」逐人一行
 * 「現在：……」，整個框要捲好長先見到輸入格；真正會收到信嘅兩個接手人藏喺嗰
 * 54 人入面；「安排有改動」一段只得失去兩格嗰一位。第六十三輪 R 組把兩類人分開咗，
 * 但冇分「這一次會寄」同「這一次唔寄」。
 *
 *   willSend　　　　　　　　這一次真正會收到信嘅人（＝ 收件人解析器嘅結果），逐個列，
 *   　　　　　　　　　　　　每人帶佢嘅改動：有舊 hash ⇒ 原本／現在；冇舊 hash ⇒
 *   　　　　　　　　　　　　收件人頁同一份 `changeNotes`（版本比較）
 *   changedNotSent　　　　　安排真係改咗、但這一次冇揀嘅人——逐個列，寫明唔會收到
 *   notReceivedNotSent*　　上次冇收到、這一次都唔寄——**只出人數**（名另外收埋）
 *
 * 純函式，唔讀任何工作表。
 *
 * @param {Object[]} changed `planResendChangedPersons_().changed`
 * @param {Object[]} recipients `resolveActualRecipientsFromContext_()` 嘅結果
 * @param {Object.<string, string[]>} changeNotesByPerson
 *   `listChangedPersonsBetweenVersions_()` 嘅結果（攞唔到就傳 `{}`）
 * @param {Object=} currentByPerson 第七十八輪批次 FA 組：`buildCurrentArrangementByPerson_()`
 *   嘅結果。唔喺改動名單入面嘅收件人用佢嘅「現在」；冇傳 ⇒ `hasAssignments: null`
 *  （攞唔到資料，畫面寫「現在的安排沒有記錄」，唔可以扮冇安排）
 * @returns {{willSend: Object[], changedNotSent: Object[],
 *   notReceivedNotSentCount: number, notReceivedNotSentNames: string[]}}
 */
function buildResendConfirmGroups_(changed, recipients, changeNotesByPerson, currentByPerson) {
  const notes = changeNotesByPerson || {};
  const changedById = {};
  (changed || []).forEach(function (c) { changedById[c.personId] = c; });
  const describe = function (c, extra) {
    let hasAssignments = c.hasAssignments !== false;
    let currentSummary = c.currentSummary || '';
    if (!extra.inChangedList && !extra.isListRecipient) {
      const now = currentByPerson ? currentByPerson[c.personId] : undefined;
      hasAssignments = currentByPerson ? !!now : null;
      currentSummary = now ? now.currentSummary : '';
    }
    return {
      personId: c.personId || '',
      nameTC: extra.nameTC || c.nameTC || c.personId || '',
      isListRecipient: !!extra.isListRecipient,
      inChangedList: !!extra.inChangedList,
      arrangementChanged: !!extra.inChangedList && c.arrangementChanged !== false,
      hasAssignments: hasAssignments,
      hasEmail: extra.hasEmail,
      firstNotifyDueToEmail: !!c.firstNotifyDueToEmail,
      previousSummary: c.previousSummary || '',
      currentSummary: currentSummary,
      changeNotes: (c.personId && notes[c.personId]) ? notes[c.personId].slice() : []
    };
  };

  const willSendIds = {};
  const willSend = (recipients || []).map(function (r) {
    if (r.personId) willSendIds[r.personId] = true;
    const c = r.personId ? changedById[r.personId] : null;
    return describe(c || { personId: r.personId || '', nameTC: '' }, {
      nameTC: r.displayName || (c ? c.nameTC : '') || r.personId || r.email,
      isListRecipient: r.type === RECIPIENT_TYPE.LIST,
      inChangedList: !!c,
      hasEmail: !!String(r.email || '').trim()
    });
  });

  const changedNotSent = [];
  const notReceivedNotSentNames = [];
  (changed || []).forEach(function (c) {
    if (willSendIds[c.personId]) return;
    if (c.arrangementChanged === false) {
      notReceivedNotSentNames.push(c.nameTC || c.personId);
      return;
    }
    changedNotSent.push(describe(c, { inChangedList: true, hasEmail: !!c.hasEmail }));
  });

  return {
    willSend: willSend,
    changedNotSent: changedNotSent,
    notReceivedNotSentCount: notReceivedNotSentNames.length,
    notReceivedNotSentNames: notReceivedNotSentNames
  };
}

/**
 * 第六十五輪批次 Y 組：相對上一次寄出嗰版，逐個人改咗乜（收件人頁同一份）。
 * 攞唔到（從來未寄過、讀表失敗）⇒ `{}`，確認框退回顯示「現在：……」。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 最新版本號
 * @returns {Object.<string, string[]>}
 */
function readResendChangeNotes_(quarterId, versionNo) {
  try {
    const lastSent = findLastSentSnapshot_(quarterId);
    return lastSent ? listChangedPersonsBetweenVersions_(quarterId, lastSent.versionNo, versionNo) : {};
  } catch (err) {
    log_('WARN', '改動後重發確認框：讀不到版本比較（' + err.message + '），改為只顯示現在的安排');
    return {};
  }
}
