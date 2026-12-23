/**
 * ⚠️ 第二十五輪批次階段 A 改動：**自動生成初稿預設已經關閉**
 * （Config 的 `TRIGGER_AUTO_GENERATE`，預設 FALSE）。
 *
 * 下面整段關於「GENERATE 自動生成」的說明，只在那個開關改成 TRUE 時才成立。
 * 開關是 FALSE 時（現時的上線設定），`judgeGenerateAction_()` 會在最前面
 * 就回傳 `SKIPPED_MANUAL_MODE`，**整個系統不會自己做任何動作**，
 * 這個每日檢查唯一會做的事就是「提醒幹事」。
 *
 * 為什麼改：真正操作系統的人不懂電腦。「系統靜靜幫你做了一件事」
 * 比「你撳個掣才會發生」難教很多。改成人手撳之後，失去的安全網
 * （幹事放假／病了就沒人做）由提醒維度四 `NOT_GENERATED` 補回——
 * 見 `judgeRemindAction_()`，那一個維度**不受提醒次數上限限制**。
 *
 * 自動生成那條程式碼路徑一行都沒有刪，只是在入口加了一道開關檢查。
 *
 * ─────────────────────────────────────────────────────────────────────
 *
 * 自動排程：每日檢查一次。追加階段 N 當時設計——四階段流程之下，
 * 只有「步驟 1：生成初稿」應該自動執行，步驟 2／3／4 一律要幹事人手覆核後按掣，
 * 所以這裡的自動化範圍是兩件事：
 *
 * 1. GENERATE：季度到達 GenerateOn 日期、Stage 仍是 DRAFT、且未有任何已生成版本時，
 *    自動生成一份初稿，並且只通知幹事（Config 的 MAIL_ADMIN_NOTIFY）「初稿已生成，
 *    請登入覆核後執行步驟 2」，不寄給堂委、不寄給事奉人員——寄給堂委審閱是步驟 2 的責任，
 *    要幹事看過初稿、決定沒問題了才手動執行。
 * 2. REMIND（第三輪批次下一輪的新一批階段 B 擴大範圍）：舊版只在 Stage 卡在
 *    REVIEW_SENT 太久時提醒，DRAFT（幹事還沒撳步驟 2）與 REQUESTS_APPLIED
 *    （幹事還沒撳步驟 4）停多久都完全沒有提醒，是一個真正的洞——現在改成
 *    **只要 Stage 不是 OFFICIAL_SENT，都可能被提醒**，涵蓋 DRAFT／REVIEW_SENT／
 *    REQUESTS_APPLIED 三種停滯情境。兩個獨立的觸發維度，任何一個成立就提醒
 *    （同時成立也只寄一封，不是兩封）：
 *    - 「停滯時間」：目前這個 Stage 已經停留超過 REMIND_STUCK_DAYS 日（三個
 *      Stage 共用同一個門檻）。
 *    - 「死線接近」：距離正式發出日期（Quarters.OfficialSendOn，缺省時退回
 *      LEAD_DAYS_OFFICIAL 推算）少於 REMIND_DEADLINE_DAYS 日——這是系統範圍
 *      需求第 3 項「季初前 4 週 +2 日寄提醒」的現代版本，見
 *      docs/系統範圍稽核.md。
 *    每個「季度＋Stage」組合各自獨立計算提醒次數（最多 REMIND_STUCK_MAX_COUNT
 *    次），一律只寄給幹事（同樣只寄給幹事），詳細判斷見 judgeRemindAction_()。
 *
 * OFFICIAL（正式發出）永遠不會由這裡觸發——四階段流程的步驟 4 一定要幹事在
 * 選單或 Web UI 手動執行，因為那是真正寄給全部事奉人員、不可逆的動作。
 * Mailer.gs 的 sendStage_() 有一道結構性防護（assertOfficialNotFromAutomationTrigger_()）：
 * 只要偵測到目前是在這個函式的執行期間（AUTOMATION_TRIGGER_CONTEXT_ACTIVE），
 * OFFICIAL 階段一律直接拒絕並記入 AuditLog，即使日後不小心在這裡加了一行呼叫
 * sendStage_(..., MAIL_STAGES.OFFICIAL) 也會被擋下來，不是只靠「這裡沒寫」這種
 * 容易被以後的修改破壞的保證。REMIND 的擴大範圍完全沒有改動這道防護，也沒有
 * 新增任何呼叫 sendStage_() 的路徑——REMIND 一律經 notifyAdmin_() 寄出，那個
 * 函式跟 sendStage_() 是完全獨立的兩條路徑，見下面 notifyAdminStageReminder_()
 * 與 Mailer.gs。
 *
 * 安全設計：
 * - 本檔案完全不會自己呼叫 ScriptApp.newTrigger()——那只發生在
 *   installAutomationTrigger_()，而它只被選單「安裝自動排程」呼叫，
 *   需要人手點擊並在確認視窗打字輸入「確認安裝」才會執行。
 * - DRY_RUN=TRUE 時，生成職事表版本這一步仍會真實發生（那本來就不是電郵），
 *   只有「真正寄出電郵」這一步會被攔截（notifyAdmin_() 內建的機制，見 Mailer.gs）。
 * - GENERATE 用「Stage 是否仍為 DRAFT」＋「是否已有版本」判斷有沒有執行過，
 *   比單純查 AuditLog 更可靠（就算幹事自己手動生成過，也會被正確偵測到，
 *   不會又自動生成一次）。REMIND 用 AuditLog 記錄判斷提醒過幾次、今天有沒有
 *   提醒過，TargetKey 格式是 `quarterId + '|' + stage`（含 Stage，不只
 *   quarterId），確保 Stage 前進之後提醒次數會重新從零開始算。
 */

/** 每日檢查觸發器綁定的函式名稱，安裝／查詢／移除都以此為準。 */
const AUTOMATION_TRIGGER_FUNCTION = 'dailyAutomationCheck_';

/**
 * 追加階段 N：dailyAutomationCheck_() 執行期間設為 true，讓 sendStage_() 能判斷
 * 目前是不是由自動排程觸發呼叫，藉此擋掉 OFFICIAL 階段（結構性防護，見
 * assertOfficialNotFromAutomationTrigger_()，Mailer.gs）。用 try/finally 確保
 * 無論成功或拋錯都會重設，手法跟 TemplatePreview.gs 的 PREVIEW_MODE_ACTIVE 一致。
 */
var AUTOMATION_TRIGGER_CONTEXT_ACTIVE = false;

/**
 * 追加階段 N 的結構性防護：OFFICIAL 階段永遠不可以由自動排程的每日檢查觸發，
 * 一定要幹事在選單或 Web UI 按掣才能執行。呼叫端（Mailer.gs 的 sendStage_()）
 * 在 stage === MAIL_STAGES.OFFICIAL 時呼叫這裡；只要偵測到目前是在
 * dailyAutomationCheck_() 的執行期間就直接拒絕並記入 AuditLog，留下「曾經有
 * 東西嘗試從自動排程觸發正式發出」的紀錄，方便日後追查是不是程式碼哪裡不小心接錯。
 * @param {string} quarterId 季度 ID，供 AuditLog 記錄
 * @returns {void}
 */
function assertOfficialNotFromAutomationTrigger_(quarterId) {
  if (!AUTOMATION_TRIGGER_CONTEXT_ACTIVE) return;
  writeAuditLog_({
    action: 'OFFICIAL_BLOCKED_FROM_TRIGGER',
    targetSheet: SHEETS.QUARTERS,
    targetKey: quarterId,
    source: 'dailyAutomationCheck_',
    notes: '偵測到 OFFICIAL 階段被自動排程呼叫，已拒絕執行——OFFICIAL 一律只能由選單或 Web UI 手動觸發'
  });
  throw new Error('OFFICIAL 階段不可以由自動排程觸發，必須由幹事手動執行「步驟 4：正式發出」');
}

/**
 * 每日檢查的真正入口。由時間驅動觸發器呼叫，也可以在 Apps Script 編輯器手動執行，
 * 或透過選單「⚠️⚠️ 立即執行自動排程檢查」執行（用來在不等到真正的到期日之前，
 * 確認邏輯有沒有跑錯）。
 *
 * 對每個季度逐一檢查 GENERATE 與 REMIND-stuck 兩件事；任何一項失敗都只影響那一項，
 * 不會連累同一季或其他季度的其餘檢查。OFFICIAL 完全不在這個函式的邏輯裡。
 *
 * @returns {Object[]} 本次檢查的逐項結果，每項為 {quarterId, action, outcome, detail}；
 *   outcome 為 'RAN'（本次執行了）、'RAN_ERROR'（執行失敗）、
 *   'SKIPPED_*'（各種略過原因，見 judgeGenerateAction_()／judgeRemindStuckAction_()）
 */
function dailyAutomationCheck_() {
  // 第一百一十九輪批次 AD 組：和幹事的動作排隊，不會兩邊同時加行
  const started = new Date().getTime();
  const report = withMutationLockOrContinue_('每日自動排程檢查', AUTOMATION_LOCK_WAIT_MS, runDailyAutomationSteps_);
  // 第一百二十六輪批次 HC 組：每日更新一次「職事表現況」（未有交收資料夾就甚麼都不做）；失敗只記錄
  if (typeof refreshChatStatusDocDaily_ === 'function') refreshChatStatusDocDaily_(started);
  return report;
}

/** 每日自動排程檢查的內容（見 `dailyAutomationCheck_()`）。 */
function runDailyAutomationSteps_() {
  AUTOMATION_TRIGGER_CONTEXT_ACTIVE = true;
  try {
    const config = readConfig_();
    const timezone = config[CONFIG_KEYS.SYS_TIMEZONE] || DEFAULTS.TIMEZONE;
    const today = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');
    const isDryRun = getConfig_(CONFIG_KEYS.DRY_RUN, true) !== false;
    const report = [];

    // 第一百一十一輪批次 SF 組：先為新加入的人補發個人連結（申報連結要用；只補缺少的）
    if (typeof autoSeedPersonalLinkTokens_ === 'function') {
      const seeded = autoSeedPersonalLinkTokens_('dailyAutomationCheck_');
      if (seeded > 0) report.push({ quarterId: '', action: 'PERSONAL_LINK', outcome: 'SEEDED', detail: '自動補發個人連結 ' + seeded + ' 位' });
    }

    // 第一百二十六輪批次 HB 組：直接在 Config 改了名單，交收資料夾亦要跟着更新
    if (typeof refreshChatInboxShare_ === 'function') {
      const shareNote = refreshChatInboxShare_();
      if (shareNote) report.push({ quarterId: '', action: 'CHAT_INBOX', outcome: 'ERROR', detail: shareNote });
    }

    // 第七十五輪批次 CB 組：先確保未來 N 個月內開始嘅季度已建立（逐季、寫 AuditLog）。
    // 出事唔可以令其他季度嘅檢查唔做——包 try/catch，同下面每季判斷同一種防禦。
    try {
      const ahead = ensureLookaheadQuarters_('dailyAutomationCheck_');
      if (ahead.created.length > 0) {
        report.push({ quarterId: ahead.created.join(','), action: 'LOOKAHEAD', outcome: 'CREATED',
          detail: '自動建立未來季度：' + ahead.created.join('、') });
      }
    } catch (err) {
      log_('WARN', 'dailyAutomationCheck_: 自動建立未來季度失敗，其餘照做：' + err.message);
      report.push({ quarterId: '', action: 'LOOKAHEAD', outcome: 'ERROR', detail: err.message });
    }

    readSheet_(SHEETS.QUARTERS).forEach(function (row) {
      const quarterId = row[COLUMNS.QUARTERS.QUARTER_ID];
      if (!quarterId) return;

      // 階段 C（收尾輪）新增：這一整段（算日期、兩個 judge 函式）原本完全沒有
      // try/catch 包住，只有 executeAutomationAction_() 內部 workFn() 真正執行
      // 動作那一步才有保護。如果某個季度的資料不完整到連「判斷今天要不要做」
      // 這一步都會拋錯（例如 StartDate 是完全無法辨識的自由文字，不是日期也不是
      // 空白，令 shiftDateString_() 算出 Invalid Date，Utilities.formatDate()
      // 對 Invalid Date 會直接拋錯），這一整個 forEach 迴圈會在那一季直接中斷，
      // 排在它後面的其他季度全部不會被檢查到——這正是 C2 要求核查的情境。
      // 包一層 try/catch，讓單一季度的判斷失敗只影響那一季，不拖累其他季度，
      // 跟 executeAutomationAction_() 已有的「單一動作失敗不拖累其他動作」是
      // 同一種防禦精神，只是往上多包一層。
      try {
        const schedule = computeAutomationSchedule_(row, config);

        const generateJudgment = judgeGenerateAction_(quarterId, schedule.generateDate, today);
        report.push(executeAutomationAction_(generateJudgment, today, function () {
          // 第九十四輪批次 UD 組：自動生成前一樣先自動確認該季的事奉人員申報；失敗會拋錯 ⇒ 這一次不生成
          autoConfirmPendingSubmissionsForQuarter_(quarterId, UNAVAILABLE_AUTO_CONFIRM_BY.GENERATE);
          const gen = performRosterGeneration_(quarterId);
          notifyAdminGenerateDone_(quarterId, gen, config, isDryRun);
          return '已生成 ' + gen.sheetName + '（試 ' + gen.attemptsRun + ' 次，seed=' + gen.seed + '）；已通知幹事覆核';
        }));

        const remindJudgment = judgeRemindAction_(quarterId, row, today, config);
        report.push(executeAutomationAction_(remindJudgment, today, function () {
          // 第一百一十一輪批次 SH 組：Config 關掉而沒有寄出 ⇒ 同一季同一原因只寫第一次 AuditLog（不再每日一行）
          const reasonsKey = describeRemindReasonsKey_(remindJudgment);
          if (getConfig_(CONFIG_KEYS.ADMIN_NOTIFY_STAGE_REMINDERS, false) !== true
            && hasSilentReminderLogged_(readSheet_(SHEETS.AUDIT_LOG), remindJudgment.targetKey, reasonsKey)) {
            return { skipAudit: true, notes: '階段提醒（Config 關掉，沒有寄出；同一原因已記錄過，不再寫）：' + quarterId + '（' + reasonsKey + '）' };
          }
          // 第一百零一輪批次 ZB 組：Config ADMIN_NOTIFY_STAGE_REMINDERS（預設 FALSE）關掉 ⇒ 不寄，只寫 AuditLog
          const sent = notifyAdminStageReminderIfEnabled_(quarterId, remindJudgment, config, isDryRun);
          return '第 ' + (remindJudgment.reminderCount + 1) + ' / ' + remindJudgment.maxCount
            + (sent ? ' 次提醒幹事：' : ' 次階段提醒（Config 關掉，沒有寄出）：') + quarterId + ' 停留在 ' + remindJudgment.stage
            + '（' + reasonsKey + '）';
        }));

        // 第八十五輪批次 LF 組：生成日之前 N 日自動寄季前資料（只寫 AuditLog，不寫 SendLog、不改 Stage）。
        // 出錯只影響這一項，不影響上面的生成和提醒。
        try {
          report.push(runPreseasonAutoSend_(row, today, config));
        } catch (err) {
          log_('WARN', 'dailyAutomationCheck_: 季前資料 ' + quarterId + ' 失敗：' + err.message);
          report.push({ quarterId: quarterId, action: 'PRESEASON', outcome: 'ERROR', detail: err.message });
        }

        // 第一百零五輪批次 RB 組：申報時間表（申報連結 G−14、提醒 G−3、申報期完結 G）。出錯只影響這一項。
        try {
          runUnavailableScheduleSteps_(row, today, config, isDryRun).forEach(function (r) { report.push(r); });
        } catch (err) {
          log_('WARN', 'dailyAutomationCheck_: 申報時間表 ' + quarterId + ' 失敗：' + err.message);
          report.push({ quarterId: quarterId, action: 'UNAVAILABLE_SCHEDULE', outcome: 'ERROR', detail: err.message });
        }

        // 第九十八輪批次 YB 組：已有版本、未開季 ⇒ 最新版本之後開季前資料有改動就通知幹事（同一批只通知一次）
        try {
          const changed = runPreseasonChangeNotify_(quarterId, today, config, isDryRun, 'dailyAutomationCheck_');
          delete changed.items;
          report.push(changed);
        } catch (err) {
          log_('WARN', 'dailyAutomationCheck_: 開季前資料改動 ' + quarterId + ' 失敗：' + err.message);
          report.push({ quarterId: quarterId, action: 'PRESEASON_CHANGE', outcome: 'ERROR', detail: err.message });
        }
      } catch (err) {
        writeAuditLog_({
          action: 'AUTOMATION_QUARTER_JUDGE_ERROR',
          targetSheet: SHEETS.QUARTERS,
          targetKey: quarterId,
          newValue: today,
          source: 'dailyAutomationCheck_',
          notes: err.message
        });
        log_('ERROR', 'dailyAutomationCheck_: 季度 ' + quarterId + ' 判斷階段失敗，已略過，不影響其他季度：' + err.message);
        report.push({ quarterId: quarterId, action: 'JUDGE', outcome: 'JUDGE_ERROR', detail: err.message });
      }
    });

    // 第九十輪批次 QC 組：有新的事奉人員申報 ⇒ 通知幹事一次（同一日最多一封）。出錯不影響上面各季。
    try {
      report.push(runUnavailableSubmissionNotify_(today, config, isDryRun));
    } catch (err) {
      log_('WARN', 'dailyAutomationCheck_: 事奉人員申報通知失敗：' + err.message);
      report.push({ quarterId: '', action: 'UNAVAILABLE_SUBMISSIONS', outcome: 'ERROR', detail: err.message });
    }

    // 第一百一十四輪批次 UE 組：每週事奉提醒（出錯只影響這一步）
    if (typeof runWeeklyReminderStep_ === 'function') {
      try {
        runWeeklyReminderStep_(today, config, isDryRun).forEach(function (r) { report.push(r); });
      } catch (err) {
        log_('WARN', 'dailyAutomationCheck_: 每週事奉提醒失敗：' + err.message);
        report.push({ quarterId: '', action: 'WEEKLY_REMINDER', outcome: 'ERROR', detail: err.message });
      }
    }

    // 第一百一十一輪批次 SI 組：每週備份主試算表（出錯只影響這一步）
    if (typeof dailyBackupStep_ === 'function') {
      try {
        report.push(dailyBackupStep_(today, isDryRun));
      } catch (err) {
        report.push({ quarterId: '', action: 'BACKUP', outcome: 'ERROR', detail: err.message });
      }
    }

    // 第一百零一輪批次 ZD 組：記下最近一次執行時間及結果（〔自動排程狀態〕顯示）
    recordAutomationLastRun_(report.every(function (r) { return !/ERROR/.test(String((r && r.outcome) || '')); }), summariseAutomationReport_(report));
    return report;
  } catch (err) {
    recordAutomationLastRun_(false, '執行失敗：' + err.message);
    throw err;
  } finally {
    AUTOMATION_TRIGGER_CONTEXT_ACTIVE = false;
  }
}

/**
 * 計算一個季度的自動生成有效觸發日期（generateDate，實際驅動 judgeGenerateAction_()），
 * 以及（僅供參考，追加階段 Q 查證後確認目前沒有任何畫面在用）正式寄送的名義日期
 * officialDate。
 *
 * 優先採用 Quarters 工作表自己的 GenerateOn／OfficialSendOn 欄——該表的說明列本來就
 * 寫明這些欄「由 Config 的日數自動算出，可人手改寫」，所以若幹事已經手動調整過
 * 某季的日期（例如避開假期），這裡必須尊重那個調整，不能自作主張重新計算蓋過去。
 * 只有在該欄留空時，才用 Config 的 LEAD_DAYS_GENERATE／OFFICIAL 從 StartDate 推算。
 *
 * 算出後再套用 SEND_WEEKDAY_GUARD：如果剛好落在星期日，依設定順延或提前。
 *
 * 追加階段 N：officialDate 這個名義日期不再用於判斷是否自動觸發（OFFICIAL 永遠不
 * 自動觸發）。追加階段 Q 查證：officialDate／LEAD_DAYS_OFFICIAL 目前全專案沒有任何
 * 呼叫端讀取——`{OfficialSendDate}` 這個郵件 placeholder 走的是完全不同的路徑
 * （Mailer.gs 的 buildMailContext_() 直接讀 Quarters 的 OfficialSendOn 原始欄位，
 * 不經過這裡、也不會退回用 LEAD_DAYS_OFFICIAL 推算），所以雖然 OfficialSendOn
 * 這個欄位還活著，這裡算出來的 officialDate／LEAD_DAYS_OFFICIAL 其實已經是死值，
 * 是否要一併清除待你決定，這次沒有動（remindDate／LEAD_DAYS_REMIND 已依你的指示
 * 移除，見下方）。
 *
 * 原本這裡還會算 remindDate（REMIND 的名義日期），追加階段 Q 查證後確認全專案
 * 沒有任何呼叫端讀取（REMIND 已經完全由 REMIND_STUCK_DAYS 驅動，不再是日期概念），
 * 已依你的指示移除這段計算，連同 LEAD_DAYS_REMIND／RemindOn 一併從註冊移除。
 *
 * @param {Object} quarterRow Quarters 的一列資料（readSheet_ 的物件格式）
 * @param {Object.<string, *>} config readConfig_() 的結果
 * @returns {{generateDate: string, officialDate: string}} 生成的有效日期、正式寄送的名義日期
 */
function computeAutomationSchedule_(quarterRow, config) {
  const timezone = config[CONFIG_KEYS.SYS_TIMEZONE] || DEFAULTS.TIMEZONE;
  const startDate = toDateString_(quarterRow[COLUMNS.QUARTERS.START_DATE], timezone);
  const guardMode = String(config[CONFIG_KEYS.SEND_WEEKDAY_GUARD] || 'NONE').toUpperCase();

  const resolve = function (storedValue, leadDaysKey) {
    const stored = toDateString_(storedValue, timezone);
    if (stored) return stored;
    const leadDays = Number(config[leadDaysKey]);
    if (!startDate || isNaN(leadDays)) return '';
    return shiftDateString_(startDate, leadDays);
  };

  const nominalGenerate = resolve(quarterRow[COLUMNS.QUARTERS.GENERATE_ON], CONFIG_KEYS.LEAD_DAYS_GENERATE);
  const nominalOfficial = resolve(quarterRow[COLUMNS.QUARTERS.OFFICIAL_SEND_ON], CONFIG_KEYS.LEAD_DAYS_OFFICIAL);

  return {
    generateDate: nominalGenerate ? applyWeekdayGuard_(nominalGenerate, guardMode) : '',
    officialDate: nominalOfficial ? applyWeekdayGuard_(nominalOfficial, guardMode) : ''
  };
}

/**
 * 依 Config 的 SEND_WEEKDAY_GUARD 調整落在星期日的日期。
 *
 * 這是對「NONE / SKIP_SUNDAY / NEXT_WEEKDAY」三個列舉值的具體解讀（Config 的
 * Description 只寫「撞正主日時的處理」，沒有進一步定義方向）：
 *   NONE         — 不調整，星期日照常執行
 *   SKIP_SUNDAY  — 提前一天（星期六），即「跳過」星期日本身
 *   NEXT_WEEKDAY — 順延一天（星期一），即取「下一個平日」
 * 若這個解讀跟你的原意不同，只需要改這個函式，不影響其他任何邏輯。
 *
 * @param {string} dateStr 原始日期，格式 yyyy-MM-dd
 * @param {string} guardMode SEND_WEEKDAY_GUARD 的值
 * @returns {string} 調整後的日期
 */
function applyWeekdayGuard_(dateStr, guardMode) {
  if (guardMode !== 'SKIP_SUNDAY' && guardMode !== 'NEXT_WEEKDAY') return dateStr;
  if (!isSundayDate_(dateStr)) return dateStr;
  return shiftDateString_(dateStr, guardMode === 'NEXT_WEEKDAY' ? 1 : -1);
}

/**
 * 純判斷：GENERATE（自動生成初稿）今天要不要觸發，不執行任何動作、不寫入任何東西。
 * 追加階段 N：條件除了到期日之外，還要求 Stage 仍是 DRAFT（代表幹事還沒手動生成過、
 * 也還沒進入審閱），且這一季目前完全沒有已生成的版本——避免跟幹事手動執行
 * 「步驟 1」或選單「生成職事表」的結果衝突、重複生成。用實際狀態（Stage／版本）
 * 判斷「有沒有做過」，比單純查 AuditLog 更可靠。
 * @param {string} quarterId 季度 ID
 * @param {string} targetDate 有效的 GenerateOn 日期；空字串代表無法判斷
 * @param {string} today 今天的日期字串
 * @returns {{quarterId: string, action: string, targetDate: string, outcome: string, detail: string}}
 *   outcome 為 'SKIPPED_NO_DATE'／'SKIPPED_NOT_DUE'／'SKIPPED_STAGE'／'SKIPPED_HAS_VERSION'／'WOULD_RUN'
 */
function judgeGenerateAction_(quarterId, targetDate, today) {
  const action = AUTOMATION_ACTIONS.GENERATE;
  const base = { quarterId: quarterId, action: action, targetDate: targetDate || '' };

  // 第二十五輪批次階段 A：總開關。預設 FALSE ⇒ 永遠唔會自動生成。
  //
  // ⚠️ 呢道檢查特登擺喺**最前面**，喺任何其他判斷之前。
  // 如果擺喺後面（例如日期檢查之後），「開關關咗」就會變成一個
  // 罕有嘅 outcome——只有喺剛好到期嗰日先見得到；平時檢查報告顯示
  // 「尚未到期」，幹事會以為「到咗期就會自己生成」，直到嗰日先發現唔會。
  // 擺喺最前面，`SKIPPED_MANUAL_MODE` 就係**每一日**嘅答案，
  // 唯讀檢查報告任何時候睇都講同一件事。
  if (getConfig_(CONFIG_KEYS.TRIGGER_AUTO_GENERATE, DEFAULTS.TRIGGER_AUTO_GENERATE) !== true) {
    return Object.assign({}, base, {
      outcome: 'SKIPPED_MANUAL_MODE',
      detail: '自動生成已關閉（Config 的 TRIGGER_AUTO_GENERATE＝FALSE），'
        + '改為提醒幹事自己生成——初稿一律由幹事在幹事介面第 1 步按生成職事表的按鈕'
    });
  }

  if (!targetDate) {
    return Object.assign({}, base, { outcome: 'SKIPPED_NO_DATE', detail: '沒有可用的日期（Quarters 未填且 Config 的 LEAD_DAYS_GENERATE 推算不出來）' });
  }
  if (today < targetDate) {
    return Object.assign({}, base, { outcome: 'SKIPPED_NOT_DUE', detail: '有效日期 ' + targetDate + '，尚未到期' });
  }
  const stage = getQuarterStage_(quarterId);
  if (stage !== QUARTER_STAGE.DRAFT) {
    return Object.assign({}, base, {
      outcome: 'SKIPPED_STAGE',
      detail: 'Stage 目前是「' + stage + '」，不是 DRAFT，代表已經生成過或已進入後續流程，不會重複生成'
    });
  }
  if (findLatestVersionNo_(quarterId) >= 0) {
    return Object.assign({}, base, { outcome: 'SKIPPED_HAS_VERSION', detail: '已經有生成過的版本，不會重複生成' });
  }
  return Object.assign({}, base, {
    outcome: 'WOULD_RUN',
    detail: '有效日期 ' + targetDate + '，Stage=DRAFT 且尚未有版本，今天執行檢查會觸發生成初稿'
  });
}

/**
 * 依 Stage 找出「這個 Stage 已經停留多久」的參考起始日期，供「停滯時間」這個
 * 觸發維度使用。REVIEW_SENT／REQUESTS_APPLIED 用 Quarters.StageUpdatedAt——
 * 這兩個 Stage 都是由 advanceQuarterStage_() 明確寫入的，時間點可靠。
 *
 * DRAFT 特別處理：DRAFT 是預設狀態，在 GENERATE 自動生成之前，
 * StageUpdatedAt 很可能完全空白（從未被 advanceQuarterStage_() 寫過）——
 * 這種情況不代表「卡住」，只是「還沒到生成日期」，本來就不需要停滯提醒
 * （死線接近那個維度不受影響，仍然會正常判斷）。所以 DRAFT 改用「最新版本的
 * 建立時間」（RosterVersions.CreatedAt）當參考點：版本已經生成，代表
 * GENERATE 已經跑完、輪到幹事按「步驟 2」了，這個時間點才是「幹事開始需要
 * 行動」的真正起點。如果連版本都還沒有，回傳空字串，呼叫端會正確判斷成
 * 「這個維度無法判斷」，不會誤判成距離很近或很遠。
 * @param {string} quarterId 季度 ID
 * @param {string} stage 目前的 Stage
 * @param {Object} quarterRow Quarters 的一列資料
 * @param {string} timezone 時區名稱
 * @returns {string} yyyy-MM-dd 參考日期；無法判斷時回傳空字串
 */
function resolveRemindReferenceDate_(quarterId, stage, quarterRow, timezone) {
  if (stage === QUARTER_STAGE.DRAFT) {
    const versionNo = findLatestVersionNo_(quarterId);
    if (versionNo < 0) return '';
    return findLatestVersionCreatedDate_(quarterId, versionNo, timezone);
  }
  return toDateString_(quarterRow[COLUMNS.QUARTERS.STAGE_UPDATED_AT], timezone);
}

/**
 * 讀出 RosterVersions 中指定版本的建立日期（正規化為 yyyy-MM-dd）。
 * 跟 WebAppFlow.gs 的 findVersionCreatedAt_() 不同——那個函式回傳的是
 * String() 直接轉換的原始值（給畫面顯示用，可能是完整時間戳文字），這裡
 * 需要的是可以直接餵給 daysBetween_() 的純日期字串，所以另外用
 * toDateString_() 正規化，不重用那個函式的輸出。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {string} timezone 時區名稱
 * @returns {string} yyyy-MM-dd；找不到時回傳空字串
 */
function findLatestVersionCreatedDate_(quarterId, versionNo, timezone) {
  const V = COLUMNS.ROSTER_VERSIONS;
  let found = '';
  readSheet_(SHEETS.ROSTER_VERSIONS).forEach(function (row) {
    if (row[V.QUARTER_ID] === quarterId && Number(row[V.VERSION_NO]) === versionNo) {
      found = toDateString_(row[V.CREATED_AT], timezone);
    }
  });
  return found;
}

/**
 * 純判斷：REMIND 今天要不要對這個季度提醒幹事，不執行任何動作、不寫入任何東西。
 * 新一輪（第三輪批次下一輪）擴大範圍：只要 Stage 不是 OFFICIAL_SENT 都可能被
 * 提醒（舊版只顧 REVIEW_SENT 一種），兩個獨立的觸發維度，任何一個成立就提醒：
 *
 * - 「停滯時間」（STUCK）：目前 Stage 已經停留超過 REMIND_STUCK_DAYS 日
 *   （見 resolveRemindReferenceDate_() 決定參考日期）。
 * - 「死線接近」（DEADLINE）：距離正式發出日期（computeAutomationSchedule_()
 *   算出的 officialDate）少於 REMIND_DEADLINE_DAYS 日——這是系統範圍需求
 *   第 3 項的現代版本，不需要任何前提（不要求已生成版本），是三個 Stage
 *   共同的最後一道安全網。
 *
 * 兩個維度同時成立時，`reasons` 陣列會同時包含 'STUCK' 與 'DEADLINE'，
 * 但仍然只是同一次 WOULD_RUN、只會寄一封信（呼叫端只呼叫一次 workFn()）。
 *
 * 提醒次數上限：用 AuditLog 裡 TargetKey=`quarterId + '|' + stage` 的
 * action=TRIGGER_REMIND 紀錄判斷提醒過幾次、今天有沒有提醒過（見
 * readReminderLog_()）——每個「季度＋Stage」組合各自獨立計算，Stage 前進
 * 之後次數會重新從零開始算。
 *
 * @param {string} quarterId 季度 ID
 * @param {Object} quarterRow Quarters 的一列資料（readSheet_ 的物件格式）
 * @param {string} today 今天的日期字串
 * @param {Object} config readConfig_() 的結果
 * @returns {{quarterId: string, action: string, targetKey: string, stage: string, targetDate: string,
 *   outcome: string, detail: string, reasons: string[], reminderCount: number, maxCount: number,
 *   daysStuck: (number|null), daysUntilDeadline: (number|null), stuckDays: (number|undefined),
 *   deadlineDays: (number|undefined)}}
 *   outcome 為 'SKIPPED_NOT_STUCK'（Stage 已經是 OFFICIAL_SENT）／'SKIPPED_NOT_DUE'／
 *   'SKIPPED_MAX_REACHED'／'SKIPPED_DONE'／'WOULD_RUN'
 */
function judgeRemindAction_(quarterId, quarterRow, today, config) {
  const action = AUTOMATION_ACTIONS.REMIND;
  const stage = getQuarterStage_(quarterId);
  const targetKey = quarterId + '|' + stage;
  const base = { quarterId: quarterId, action: action, targetKey: targetKey, stage: stage, targetDate: '' };
  const maxCount = getConfig_(CONFIG_KEYS.REMIND_STUCK_MAX_COUNT, DEFAULTS.REMIND_STUCK_MAX_COUNT);

  if (stage === QUARTER_STAGE.OFFICIAL_SENT) {
    return Object.assign({}, base, {
      outcome: 'SKIPPED_NOT_STUCK', detail: 'Stage 已經是 OFFICIAL_SENT，這一季不需要提醒',
      reasons: [], reminderCount: 0, maxCount: maxCount, daysStuck: null, daysUntilDeadline: null
    });
  }

  const timezone = config[CONFIG_KEYS.SYS_TIMEZONE] || DEFAULTS.TIMEZONE;
  // 第一百一十一輪批次 SH 組：季度結束日已過 ⇒ 不再提醒（任何原因）
  const quarterEnd = toDateString_(quarterRow ? quarterRow[COLUMNS.QUARTERS.END_DATE] : '', timezone);
  if (quarterEnd && today > quarterEnd) {
    return Object.assign({}, base, {
      outcome: 'SKIPPED_QUARTER_ENDED', detail: '這一季已經在 ' + quarterEnd + ' 結束，不再提醒',
      reasons: [], reminderCount: 0, maxCount: maxCount, daysStuck: null, daysUntilDeadline: null
    });
  }
  const reminderLog = readReminderLog_(quarterId, stage, timezone);
  const reminderCount = reminderLog.length;
  const schedulePeek = computeAutomationSchedule_(quarterRow, config);

  // ── 維度四（第二十五輪批次階段 A2）：到期咗但仍然完全冇版本 ──────
  //
  // 自動生成關咗之後，「幹事放假／病咗／唔記得」就冇任何安全網——
  // 一季會靜靜咁完全冇人排。呢個維度就係嗰道網。
  //
  // ⚠️ **呢一個維度特登唔受 maxCount 上限限制**，同其餘三個唔同。
  // 理由：其餘三個維度講嘅係「你慢咗」——提三次之後幹事已經知道，
  // 再提落去只係嘈。呢個維度講嘅係「**完全冇人做過呢件事**」，
  // 而家連自動生成都關咗，冇咗呢個提醒就真係冇任何嘢會發生。
  // 一封唔停嘅提醒信好煩，但「成季冇職事表而冇人知」係災難。
  //
  // 停止條件係「生成咗」——唔係「提夠次數」。幹事撳一次掣就永遠唔會再收。
  // 如果係一個唔會再用嘅舊季度（例如培訓用嘅），就清空佢嘅 GenerateOn，
  // 呢個維度即刻唔會再觸發（見 HANDOFF.md 上線前檢查）。
  const notGeneratedTriggered = !!schedulePeek.generateDate
    && today >= schedulePeek.generateDate
    && findLatestVersionNo_(quarterId) < 0;

  // 第一百一十一輪批次 SH 組：第一個主日已過而仍然沒有版本 ⇒ 改為每 7 日一次，內容改為「這一季已經開始……請匯入」。
  // 第一個主日之前照舊每日一次，直至生成。
  let quarterStarted = false;
  let firstServiceDate = '';
  if (notGeneratedTriggered) {
    firstServiceDate = findFirstServiceDateForRemind_(quarterId, quarterRow, timezone);
    quarterStarted = !!firstServiceDate && today >= firstServiceDate;
    const lastReminded = reminderLog.length ? reminderLog.slice().sort()[reminderLog.length - 1] : '';
    if (quarterStarted && lastReminded && daysBetween_(lastReminded, today) < REMIND_STARTED_INTERVAL_DAYS) {
      return Object.assign({}, base, {
        outcome: 'SKIPPED_NOT_DUE',
        detail: '這一季已經開始（第一個主日 ' + firstServiceDate + '）而沒有版本：每 ' + REMIND_STARTED_INTERVAL_DAYS
          + ' 日提醒一次，上一次是 ' + lastReminded,
        reasons: [], reminderCount: reminderCount, maxCount: maxCount, daysStuck: null, daysUntilDeadline: null,
        quarterStarted: true, firstServiceDate: firstServiceDate
      });
    }
  }

  if (!notGeneratedTriggered && reminderCount >= maxCount) {
    return Object.assign({}, base, {
      outcome: 'SKIPPED_MAX_REACHED',
      detail: '目前 Stage「' + stage + '」已提醒 ' + reminderCount + ' 次，達到上限 ' + maxCount + ' 次，不再提醒',
      reasons: [], reminderCount: reminderCount, maxCount: maxCount, daysStuck: null, daysUntilDeadline: null
    });
  }
  if (reminderLog.indexOf(today) !== -1) {
    return Object.assign({}, base, {
      outcome: 'SKIPPED_DONE', detail: '今天已經就 Stage「' + stage + '」提醒過',
      reasons: [], reminderCount: reminderCount, maxCount: maxCount, daysStuck: null, daysUntilDeadline: null
    });
  }

  // 維度一：停滯時間
  const stuckDays = getConfig_(CONFIG_KEYS.REMIND_STUCK_DAYS, DEFAULTS.REMIND_STUCK_DAYS);
  const referenceDate = resolveRemindReferenceDate_(quarterId, stage, quarterRow, timezone);
  let daysStuck = null;
  let stuckTriggered = false;
  if (referenceDate) {
    daysStuck = daysBetween_(referenceDate, today);
    stuckTriggered = daysStuck >= stuckDays;
  }

  // 維度二：死線接近
  const deadlineDays = getConfig_(CONFIG_KEYS.REMIND_DEADLINE_DAYS, DEFAULTS.REMIND_DEADLINE_DAYS);
  const schedule = computeAutomationSchedule_(quarterRow, config);
  let daysUntilDeadline = null;
  let deadlineTriggered = false;
  if (schedule.officialDate) {
    daysUntilDeadline = daysBetween_(today, schedule.officialDate);
    deadlineTriggered = daysUntilDeadline <= deadlineDays;
  }

  // 維度三（第十六輪批次階段 D2）：這一季仲有未確認日期嘅特殊主日。
  //
  // 點解要併入呢個既有機制而唔係另建一套（任務明確要求）：呢度已經有齊
  // 「每個季度＋Stage 各自計提醒次數」「今日提醒過就唔會再提」「上限
  // REMIND_STUCK_MAX_COUNT 次」「一律經 notifyAdmin_() 寄、絕對唔會誤寄畀
  // 事奉人員」全部保護。另開一套等於要重新實作呢四樣嘢，而且會變成同一日
  // 幹事收到兩封唔同嘅提醒信。
  //
  // 觸發時機用**生成日期**（generateDate）而唔係正式發出日期：五月嗰次
  // 合堂嘅日期一定要喺生成之前確認好，因為 SkipPostIDs 係喺生成嗰陣先
  // 套用落去——生成完先發現日期錯咗就要成張表重新生成。預設提前 7 日。
  const unconfirmedLeadDays = getConfig_(
    CONFIG_KEYS.REMIND_UNCONFIRMED_SPECIAL_DAYS, DEFAULTS.REMIND_UNCONFIRMED_SPECIAL_DAYS);
  let unconfirmedSpecials = [];
  let daysUntilGenerate = null;
  let unconfirmedTriggered = false;
  if (schedule.generateDate) {
    daysUntilGenerate = daysBetween_(today, schedule.generateDate);
    if (daysUntilGenerate <= unconfirmedLeadDays) {
      // 只喺真係接近生成日期先讀工作表——每日對每個季度都讀一次
      // SpecialSundays 係冇必要嘅開銷。
      unconfirmedSpecials = listUnconfirmedSpecialSundays_(quarterId, timezone);
      unconfirmedTriggered = unconfirmedSpecials.length > 0;
    }
  }

  const daysSinceGenerateDue = notGeneratedTriggered
    ? daysBetween_(schedulePeek.generateDate, today) : null;

  const reasons = [];
  if (notGeneratedTriggered) reasons.push('NOT_GENERATED');
  if (stuckTriggered) reasons.push('STUCK');
  if (deadlineTriggered) reasons.push('DEADLINE');
  if (unconfirmedTriggered) reasons.push('UNCONFIRMED_SPECIAL');

  if (reasons.length === 0) {
    const stuckDetail = referenceDate
      ? '已停留 ' + daysStuck + ' 天（門檻 ' + stuckDays + ' 天）'
      : '沒有可用的參考時間，停滯維度無法判斷';
    const deadlineDetail = schedule.officialDate
      ? '距離正式發出日期 ' + daysUntilDeadline + ' 天（門檻 ' + deadlineDays + ' 天）'
      : '沒有可用的正式發出日期，死線維度無法判斷';
    const unconfirmedDetail = schedule.generateDate
      ? '距離生成日期 ' + daysUntilGenerate + ' 天（門檻 ' + unconfirmedLeadDays
        + ' 天），未確認的特殊主日 ' + unconfirmedSpecials.length + ' 個'
      : '沒有可用的生成日期，未確認特殊主日維度無法判斷';
    const notGeneratedDetail = schedulePeek.generateDate
      ? '生成日期 ' + schedulePeek.generateDate + '（'
        + (today >= schedulePeek.generateDate ? '已到期，但已經有版本' : '未到期') + '）'
      : '沒有可用的生成日期，未生成初稿維度無法判斷';
    return Object.assign({}, base, {
      outcome: 'SKIPPED_NOT_DUE',
      detail: '目前 Stage「' + stage + '」：' + notGeneratedDetail + '；'
        + stuckDetail + '；' + deadlineDetail + '；' + unconfirmedDetail,
      reasons: [], reminderCount: reminderCount, maxCount: maxCount,
      daysStuck: daysStuck, daysUntilDeadline: daysUntilDeadline,
      daysUntilGenerate: daysUntilGenerate, unconfirmedSpecials: unconfirmedSpecials,
      daysSinceGenerateDue: null
    });
  }

  return Object.assign({}, base, {
    outcome: 'WOULD_RUN',
    detail: notGeneratedTriggered
      // 呢個維度冇上限，所以唔可以寫「第 N / M 次」——寫咗就係講緊
      // 一個唔存在嘅上限，幹事會以為「再等幾日就唔會再嘈」。
      ? '第 ' + (reminderCount + 1) + ' 次提醒（' + reasons.join('＋')
        + (quarterStarted
          ? '；這一季已經開始（第一個主日 ' + firstServiceDate + '）而系統內沒有職事表，每 ' + REMIND_STARTED_INTERVAL_DAYS + ' 日提醒一次，直到生成、匯入或這一季結束）'
          : '；未生成初稿這一項沒有次數上限，直到生成為止）')
      : '第 ' + (reminderCount + 1) + ' / ' + maxCount + ' 次提醒（' + reasons.join('＋') + '）',
    reasons: reasons, reminderCount: reminderCount, maxCount: maxCount,
    daysStuck: daysStuck, daysUntilDeadline: daysUntilDeadline, stuckDays: stuckDays,
    deadlineDays: deadlineDays,
    daysUntilGenerate: daysUntilGenerate, unconfirmedLeadDays: unconfirmedLeadDays,
    unconfirmedSpecials: unconfirmedSpecials,
    generateDueDate: schedulePeek.generateDate || '',
    daysSinceGenerateDue: daysSinceGenerateDue,
    quarterStarted: quarterStarted,
    firstServiceDate: firstServiceDate
  });
}

/** 第一百一十一輪批次 SH 組：這一季已經開始而沒有版本時，「未生成」提醒的間隔（日）。 */
const REMIND_STARTED_INTERVAL_DAYS = 7;

/**
 * 第一百一十一輪批次 SH 組：這一季第一個主日（ServiceDates；沒有 ⇒ Quarters.StartDate）。讀不到 ⇒ ''。
 * @param {string} quarterId
 * @param {Object} quarterRow
 * @param {string} timezone
 * @returns {string}
 */
function findFirstServiceDateForRemind_(quarterId, quarterRow, timezone) {
  try {
    const dates = readServiceDatesNormalized_(quarterId, timezone);
    if (dates.length > 0) return dates[0].serviceDate;
  } catch (err) {
    log_('WARN', '讀不到 ' + quarterId + ' 的主日，改用季度開始日：' + err.message);
  }
  return toDateString_(quarterRow ? quarterRow[COLUMNS.QUARTERS.START_DATE] : '', timezone) || '';
}

/**
 * 第一百一十一輪批次 SH 組：提醒的原因（AuditLog 用；「已開始」與「未開始」當作不同原因）。**純函式。**
 * @param {Object} judgment judgeRemindAction_() 的結果
 * @returns {string}
 */
function describeRemindReasonsKey_(judgment) {
  return (judgment.reasons || []).join('＋') + (judgment.quarterStarted ? '（這一季已開始）' : '');
}

/**
 * 第一百一十一輪批次 SH 組：同一季同一個 Stage、同一原因，Config 關掉而沒有寄出的提醒是否已經記錄過。**純函式。**
 * @param {Object[]} auditRows AuditLog 各行
 * @param {string} targetKey 'quarterId|stage'
 * @param {string} reasonsKey describeRemindReasonsKey_()
 * @returns {boolean}
 */
function hasSilentReminderLogged_(auditRows, targetKey, reasonsKey) {
  const C = COLUMNS.AUDIT_LOG;
  const tail = '（' + reasonsKey + '）';
  return (auditRows || []).some(function (r) {
    if (r[C.ACTION] !== AUTOMATION_ACTIONS.REMIND || r[C.TARGET_KEY] !== targetKey) return false;
    const notes = String(r[C.NOTES] || '');
    return notes.indexOf('Config 關掉，沒有寄出') !== -1 && notes.slice(-tail.length) === tail;
  });
}

/**
 * 讀取這個「季度＋Stage」組合過去每一次提醒成功送出的日期清單，用來判斷
 * 提醒過幾次（陣列長度）與今天有沒有提醒過（indexOf(today)）。
 * TargetKey 用 `quarterId + '|' + stage`（不是單純 quarterId）——這樣同一季度
 * 在不同 Stage 各自有自己的提醒次數配額，不會被上一個 Stage 用剩的次數拖累，
 * 也不會被下一個 Stage 提早扣掉配額。
 * @param {string} quarterId 季度 ID
 * @param {string} stage 目前的 Stage
 * @param {string} timezone 時區名稱
 * @returns {string[]} 已成功提醒的日期（yyyy-MM-dd）清單
 */
function readReminderLog_(quarterId, stage, timezone) {
  const rows = readSheet_(SHEETS.AUDIT_LOG);
  const C = COLUMNS.AUDIT_LOG;
  const key = quarterId + '|' + stage;
  return rows
    .filter(function (row) { return row[C.ACTION] === AUTOMATION_ACTIONS.REMIND && row[C.TARGET_KEY] === key; })
    .map(function (row) { return toDateString_(row[C.NEW_VALUE], timezone); })
    .filter(function (d) { return !!d; });
}

/**
 * 執行單一自動排程動作，附帶到期判斷與防重複執行。判斷邏輯完全委派給呼叫端傳入的
 * judgment（來自 judgeGenerateAction_() 或 judgeRemindAction_()），這裡只負責
 * 在判斷結果是 WOULD_RUN 時才真正呼叫 workFn() 並寫入 AuditLog。
 * @param {Object} judgment judgeGenerateAction_() 或 judgeRemindAction_() 的結果
 * @param {string} today 今天的日期字串
 * @param {function(): string} workFn 實際要執行的動作，回傳供 AuditLog 記錄的說明文字
 * @returns {{quarterId: string, action: string, outcome: string, detail: string}} 本次判斷與執行結果
 */
function executeAutomationAction_(judgment, today, workFn) {
  if (judgment.outcome !== 'WOULD_RUN') return judgment;

  // targetKey 用 judgment 自帶的值（GENERATE 是純 quarterId；REMIND 是
  // `quarterId + '|' + stage`，見 judgeRemindAction_()），不是每個 judge 函式
  // 都用同一種 key 格式，這裡不假設、直接沿用呼叫端算好的值。
  const targetKey = judgment.targetKey || judgment.quarterId;

  try {
    const result = workFn();
    // 第一百一十一輪批次 SH 組：workFn 回 {skipAudit: true, notes} ⇒ 照做但不寫 AuditLog（例如同一原因已記錄過的「沒有寄出」）
    if (result && typeof result === 'object' && result.skipAudit) {
      return Object.assign({}, judgment, { outcome: 'RAN_SILENT', detail: result.notes || '' });
    }
    const notes = result;
    writeAuditLog_({
      action: judgment.action,
      targetSheet: SHEETS.QUARTERS,
      targetKey: targetKey,
      newValue: today,
      source: 'dailyAutomationCheck_',
      notes: notes || ''
    });
    log_('INFO', 'dailyAutomationCheck_: ' + judgment.action + ' 完成 → ' + judgment.quarterId + '（' + notes + '）');
    return Object.assign({}, judgment, { outcome: 'RAN', detail: notes || '' });
  } catch (err) {
    // 刻意不寫入與成功時相同的 action 名稱：GENERATE 靠 Stage／版本狀態判斷、
    // REMIND 靠這裡的紀錄判斷，寫成功名稱以外的值讓兩者都不會誤判為「已完成過」，
    // 下次每日檢查會自動重試，直到成功或人手介入為止。
    writeAuditLog_({
      action: judgment.action + '_ERROR',
      targetSheet: SHEETS.QUARTERS,
      targetKey: targetKey,
      newValue: today,
      source: 'dailyAutomationCheck_',
      notes: err.message
    });
    log_('ERROR', 'dailyAutomationCheck_: ' + judgment.action + ' 失敗 → ' + judgment.quarterId + '：' + err.message);
    return Object.assign({}, judgment, { outcome: 'RAN_ERROR', detail: err.message });
  }
}

/**
 * 追加階段 M（追加階段 N、第三輪批次下一輪的新一批階段 B 都配合新設計改寫過
 * 內容）：組出「如果今天執行每日檢查會發生什麼事」的完整報告內容，供
 * 「檢查自動排程條件（唯讀）」與「⚠️⚠️ 立即執行自動排程檢查」的確認視窗
 * 共用——兩邊顯示的內容保證一字不差，因為都是呼叫這同一個函式，且底層判斷
 * 都經過 judgeGenerateAction_()／judgeRemindAction_()。這個函式本身只讀取，
 * 不寫入任何東西。
 * @returns {{lines: string[], anyWouldRun: boolean, today: string, isDryRun: boolean}}
 */
function buildAutomationCheckReport_() {
  const config = readConfig_();
  const timezone = config[CONFIG_KEYS.SYS_TIMEZONE] || DEFAULTS.TIMEZONE;
  const today = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');
  const isDryRun = getConfig_(CONFIG_KEYS.DRY_RUN, true) !== false;
  const triggers = listAutomationTriggers_();
  const adminEmail = String(config[CONFIG_KEYS.MAIL_ADMIN_NOTIFY] || '');

  const lines = [];
  lines.push('今天（' + timezone + '）：' + today);
  lines.push('已安裝的觸發器：' + triggers.length + ' 個'
    + (triggers.length > 0
      ? '（函式：' + AUTOMATION_TRIGGER_FUNCTION + '，Apps Script 不提供精確的下次執行時間，只保證每 24 小時內於設定的小時觸發一次）'
      : '（未安裝，自動排程目前不會自己執行任何動作）'));
  lines.push('DRY_RUN：' + (isDryRun ? 'TRUE（今天若執行，不會真正寄出電郵）' : 'FALSE（今天若執行，會真正寄出電郵！）'));
  lines.push('幹事通知信箱（MAIL_ADMIN_NOTIFY）：' + (adminEmail || '⚠ 未設定，通知只會寫入 Logger，不會有人收到'));
  lines.push('');
  // 第二十五輪批次階段 A2：呢句話原本寫死咗「自動排程會生成初稿」。
  // 開關關咗之後嗰句就係假嘅——而呢份報告嘅**唯一用途**就係
  // 「話俾幹事知系統會自己做啲乜」，講錯咗等於報告冇咗價值。
  const autoGenerateOn = getConfig_(
    CONFIG_KEYS.TRIGGER_AUTO_GENERATE, DEFAULTS.TRIGGER_AUTO_GENERATE) === true;
  lines.push('自動生成初稿（TRIGGER_AUTO_GENERATE）：'
    + (autoGenerateOn
      ? 'TRUE（開啟——到期會自動生成，只通知幹事）'
      : 'FALSE（關閉——系統不會自己生成任何初稿，一律要幹事在幹事介面第 1 步按生成職事表的按鈕）'));
  lines.push('');
  lines.push(autoGenerateOn
    ? '自動排程只做兩件事：到期自動生成初稿（只通知幹事）、'
      + 'Stage 停滯或死線接近時提醒幹事（只通知幹事，涵蓋 DRAFT／REVIEW_SENT／'
      + 'REQUESTS_APPLIED 三種情況）。'
      + '正式發出永遠不會由這裏觸發，一律要幹事在「步驟 4」手動執行。'
    : '自動排程只做一件事：提醒幹事（只通知幹事，不會代替幹事做任何動作）。'
      + '提醒的情況包括：到期了還沒生成初稿、Stage 停滯、死線接近、'
      + '還有未確認日期的特殊主日。'
      + '生成初稿與正式發出都一律要幹事親自操作。');
  lines.push('');

  let anyWouldRun = false;

  const quarterRows = readSheet_(SHEETS.QUARTERS).filter(function (row) {
    return !!row[COLUMNS.QUARTERS.QUARTER_ID];
  });
  if (quarterRows.length === 0) {
    lines.push('Quarters 工作表沒有資料，沒有任何季度可檢查。');
  }

  quarterRows.forEach(function (row) {
    const quarterId = row[COLUMNS.QUARTERS.QUARTER_ID];
    const schedule = computeAutomationSchedule_(row, config);

    lines.push('【' + quarterId + '】');

    const generateJudgment = judgeGenerateAction_(quarterId, schedule.generateDate, today);
    let genLine = '　生成初稿：' + (schedule.generateDate || '（未設定日期）');
    if (generateJudgment.outcome === 'WOULD_RUN') {
      anyWouldRun = true;
      genLine += '　→ 今天執行檢查會觸發';
    } else if (generateJudgment.outcome === 'SKIPPED_MANUAL_MODE') {
      genLine += '　（自動生成已關閉，一律由幹事親自操作）';
    } else if (generateJudgment.outcome === 'SKIPPED_STAGE' || generateJudgment.outcome === 'SKIPPED_HAS_VERSION') {
      genLine += '　（已生成過或已進入後續流程）';
    } else if (generateJudgment.outcome === 'SKIPPED_NOT_DUE') {
      genLine += '　（尚未到期）';
    } else {
      genLine += '　（沒有可用日期）';
    }
    lines.push(genLine);

    const remindJudgment = judgeRemindAction_(quarterId, row, today, config);
    let remindLine = '　提醒（目前 Stage：' + remindJudgment.stage + '）：';
    if (remindJudgment.outcome === 'SKIPPED_NOT_STUCK') {
      remindLine += '不適用（' + remindJudgment.detail + '）';
    } else if (remindJudgment.outcome === 'WOULD_RUN') {
      anyWouldRun = true;
      remindLine += '→ 今天執行檢查會觸發（' + remindJudgment.reasons.join('＋') + '），' + remindJudgment.detail;
    } else {
      remindLine += remindJudgment.detail + '（已提醒 ' + remindJudgment.reminderCount + ' / ' + remindJudgment.maxCount + ' 次）';
    }
    lines.push(remindLine);

    lines.push('　正式發出：一律由幹事在「步驟 4」手動執行，不會被自動排程觸發');
    lines.push('');
  });

  return { lines: lines, anyWouldRun: anyWouldRun, today: today, isDryRun: isDryRun };
}

/**
 * 安裝每日自動排程觸發器。會先移除同名的舊觸發器，避免重複安裝造成一天執行兩次。
 * 本函式只應該由選單「安裝自動排程」（經過確認視窗）呼叫，不應該在其他地方自動呼叫。
 * @returns {{hour: number}} 實際採用的觸發小時
 */
function installAutomationTrigger_() {
  removeAutomationTriggers_();

  const config = readConfig_();
  const rawHour = Number(config[CONFIG_KEYS.SEND_HOUR_LOCAL]);
  const hour = isNaN(rawHour) ? 9 : Math.min(23, Math.max(0, Math.round(rawHour)));

  ScriptApp.newTrigger(AUTOMATION_TRIGGER_FUNCTION)
    .timeBased()
    .everyDays(1)
    .atHour(hour)
    .create();

  return { hour: hour };
}

/**
 * 移除所有綁定到 dailyAutomationCheck_ 的觸發器。
 * @returns {number} 移除的觸發器數目
 */
function removeAutomationTriggers_() {
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === AUTOMATION_TRIGGER_FUNCTION) {
      ScriptApp.deleteTrigger(trigger);
      removed++;
    }
  });
  return removed;
}

/**
 * 列出目前綁定到 dailyAutomationCheck_ 的觸發器。
 * @returns {Object[]} 觸發器摘要陣列
 */
function listAutomationTriggers_() {
  return ScriptApp.getProjectTriggers()
    .filter(function (trigger) { return trigger.getHandlerFunction() === AUTOMATION_TRIGGER_FUNCTION; })
    .map(function (trigger) {
      return { uniqueId: trigger.getUniqueId(), eventType: String(trigger.getEventType()) };
    });
}
