/**
 * 程式碼實際會用 getConfig_()／CONFIG_KEYS 讀取、但可能還沒出現在 Config 工作表的
 * 參數定義。選單「補建 Config 參數」只會把這裡列出、工作表目前沒有的 Key
 * 加到最後一行，絕不修改任何既有行的 Value——已經在工作表裡的設定一律維持原樣，
 * 即使跟這裡的 defaultValue 不同也不會被覆寫或刪除。
 *
 * 寫法跟 EmailTemplateSeed.gs 的 seedEmailTemplates_() 同一個手法（只 append、
 * 用既有的 Key 清單判斷要不要略過）。
 *
 * ⚠️ 這份清單曾經漏過大部分的 Key（只收錄了近幾輪追加階段新增的 5 個），
 * 導致「補建 Config 參數」對 40 幾個實際會用到的 Key 完全視而不見、誤判成
 * 「都已存在」。這是實測抓到的真實 bug（GRID_PENDING_FILL_COLOR 事件）。
 * 現在已經逐一比對全部 `getConfig_()`／`config[CONFIG_KEYS.X]` 呼叫點，
 * 補齊成一份完整清單，並在下方加了 checkConfigKeyRegistryGaps_() 自我檢查，
 * 執行「補建 Config 參數」時一律會報告 CONFIG_KEYS 裡有沒有任何 Key
 * 沒被這份清單涵蓋，不會再靜靜地漏掉。
 *
 * 【對於「正確值因人而異、猜錯有實際後果」的 Key（LEAD_DAYS_* 這類排程日數），
 * 這裡刻意不猜一個看起來合理但其實不知道對不對的數字，而是給空白 Value
 * （Type 仍然正確設定），Description 講清楚「必填，請自行填入」——空白 Value
 * 在效果上等同這一行完全不存在（getConfig_() 的 fallback 一樣會生效），
 * 所以這樣做不會比「完全沒有這個 Key」更差，卻能讓你在 Config 工作表上
 * 直接看到這個 Key 存在、需要你填，而不是要靠翻程式碼才知道。】
 *
 * 刻意寫成函式而非 const 陣列：本檔案（C 開頭）依字母序會比 Constants.gs 更早載入，
 * 若在頂層直接引用 CONFIG_KEYS／CONFIG_TYPES／DEFAULTS 會拋
 * "Cannot access 'CONFIG_KEYS' before initialization"（跟 Constants.gs 的
 * getRequiredConfigKeys_() 是同一個理由、同一種寫法）。改為函式後，
 * 這些引用只在呼叫當下才求值，那時候全部檔案都已經載入完畢。
 * @returns {Object[]} Key 定義清單
 */
function getConfigKeySeeds_() {
  return [
    // ---- PDF_BATCH ----
    {
      key: CONFIG_KEYS.PDF_BATCH_SIZE, type: CONFIG_TYPES.INT, group: 'PDF_BATCH',
      defaultValue: String(DEFAULTS.PDF_BATCH_SIZE),
      description: '「產生個人 PDF」每批處理的人數上限。批次設太大也有內建的時間安全網'
        + '（4 分鐘）會提早停止並存進度，不會超過 Apps Script 6 分鐘單次執行上限。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SEND_LOG_FLUSH_BATCH_SIZE, type: CONFIG_TYPES.INT, group: 'PDF_BATCH',
      defaultValue: String(DEFAULTS.SEND_LOG_FLUSH_BATCH_SIZE),
      description: '寄送流程（sendStage_()／sendResendStage_()）每處理幾個收件人就把 '
        + 'SendLog 寫入一次，不是全部寄完才一次寫入。設太大時，Apps Script 逾時中途中斷'
        + '會遺失較多筆還沒寫入的紀錄；設太小則寫入次數變多、稍微變慢。',
      editable: 'TRUE'
    },
    {
      // 第一百零九輪批次 SA 組
      key: CONFIG_KEYS.SEND_TIME_BUDGET_MS, type: CONFIG_TYPES.INT, group: 'PDF_BATCH',
      defaultValue: String(DEFAULTS.SEND_TIME_BUDGET_MS),
      description: '寄出（〔寄給堂委／執事〕〔給所有人〕〔變動的人〕〔補寄未收到的人〕）每一段最多用多少毫秒。'
        + '時間快到就停下來，把已處理的寫入 SendLog，幹事介面會自動接着寄餘下的人（不會重複寄）。'
        + 'Apps Script 每次最多 6 分鐘，預設 240000（4 分鐘），一般不用改。',
      editable: 'TRUE'
    },
    {
      // 第一百一十一輪批次 SI 組：每週備份主試算表
      key: CONFIG_KEYS.BACKUP_ENABLED, type: CONFIG_TYPES.BOOL, group: 'SYSTEM',
      defaultValue: 'TRUE',
      description: '每週把主試算表匯出一份 xlsx 備份（每日自動排程做；〔整季重設〕之前亦會先備份一次）。'
        + 'TRUE（預設）＝備份；FALSE＝每日排程不備份（整季重設之前仍然會備份）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.BACKUP_WEEKDAY, type: CONFIG_TYPES.INT, group: 'SYSTEM',
      defaultValue: String(DEFAULTS.BACKUP_WEEKDAY),
      description: '每週哪一日備份：1＝星期一 … 7＝星期日（預設 1）。那一日自動排程沒有執行，同一週之內下一次執行會補做。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.BACKUP_KEEP_COUNT, type: CONFIG_TYPES.INT, group: 'SYSTEM',
      defaultValue: String(DEFAULTS.BACKUP_KEEP_COUNT),
      description: '保留最近幾份備份（預設 8）。舊的移到垃圾桶；只清理檔名以「職事表主試算表備份_」開頭的檔，資料夾內其他檔案不會碰。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.BACKUP_FOLDER_ID, type: CONFIG_TYPES.STR, group: 'SYSTEM',
      defaultValue: '',
      description: '備份存放的資料夾 ID。留空（預設）＝在職事表資料夾（ROSTER_DRIVE_FOLDER_ID）之下自動建立「備份」資料夾。'
        + '備份有個人資料：資料夾一定要在 Shared Drive 之內（在 My Drive 會拒絕寫入）；系統不會改任何分享設定。',
      editable: 'TRUE'
    },
    {
      // 第一百一十四輪批次 UE 組：每週事奉提醒
      key: CONFIG_KEYS.WEEKLY_REMINDER_ENABLED, type: CONFIG_TYPES.BOOL, group: 'MAIL',
      defaultValue: 'FALSE',
      description: '每週事奉提醒：每週一次寄給緊接的主日有崗位的人（只限已正式發出的季度；按開放範圍）；沒有電郵的人合成一封寄幹事。'
        + 'FALSE（預設）＝不寄；上線時與其他自動寄出一併決定何時開。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.WEEKLY_REMINDER_WEEKDAY, type: CONFIG_TYPES.INT, group: 'MAIL',
      defaultValue: String(DEFAULTS.WEEKLY_REMINDER_WEEKDAY),
      description: '每週事奉提醒在星期幾寄：1＝星期一（預設）… 6＝星期六；0 或 7＝星期日（即前一個主日提醒下一個主日）。'
        + '那一日自動排程沒有執行 ⇒ 之後幾日、主日之前補寄一次；主日當日及之後不補。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.PDF_REGENERATE_IF_EXISTS, type: CONFIG_TYPES.BOOL, group: 'PDF_BATCH',
      defaultValue: 'FALSE',
      description: '「產生個人 PDF」是否強制重新產生已存在的同版本 PDF。'
        + 'TRUE＝全部重做；FALSE（預設）＝已存在的檔案略過，不重新匯出。',
      editable: 'TRUE'
    },
    // ---- GRID ----
    {
      key: CONFIG_KEYS.GRID_NOT_APPLICABLE_LABEL, type: CONFIG_TYPES.STR, group: 'GRID',
      defaultValue: DEFAULTS.GRID_NOT_APPLICABLE_LABEL,
      description: '職事表 grid 中「結構性不適用」的格子（目前只有非首主日的聖餐襄禮，'
        + '見 STRUCTURAL_NA_RULE_IDS）顯示的文字；也是 Posts.EmptyDisplay=NA 的顯示文字。'
        + '避免事奉人員誤會自己可能被派到。只影響日後新生成的版本。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.GRID_PENDING_LABEL, type: CONFIG_TYPES.STR, group: 'GRID',
      defaultValue: DEFAULTS.GRID_PENDING_LABEL,
      description: '職事表 grid 中「崗位存在、留空待人手填寫」的格子預設顯示的文字'
        + '（Posts.EmptyDisplay=PENDING，或該崗位未設定 EmptyDisplay 時的預設）。'
        + '只影響日後新生成的版本。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.GRID_SPECIAL_SKIP_LABEL, type: CONFIG_TYPES.STR, group: 'GRID',
      defaultValue: DEFAULTS.GRID_SPECIAL_SKIP_LABEL,
      description: '職事表 grid 中「這個崗位平常會自動生成，但這一週因為 SpecialSundays '
        + '標記了 SkipPostIDs 而跳過」的格子顯示的文字（見 SPECIAL_SKIP_RULE_IDS）。'
        + '跟 GRID_PENDING_LABEL 刻意不同，避免跟「這個崗位本來就永遠不自動生成」'
        + '（講員／翻譯／獻花）混淆。只影響日後新生成的版本。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.GRID_PENDING_FILL_COLOR, type: CONFIG_TYPES.STR, group: 'GRID',
      defaultValue: DEFAULTS.GRID_PENDING_FILL_COLOR,
      description: '「系統應該排但排不出」的格子底色（十六進位色碼）。同時用於生成時'
        + '找不到合資格人選的格，以及「套用修改申報」找不到合資格替補的格——'
        + '兩者語意相同（都要人手補），刻意用同一種顏色。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.GRID_GAP_LABEL, type: CONFIG_TYPES.STR, group: 'GRID',
      defaultValue: DEFAULTS.GRID_GAP_LABEL,
      description: '「系統應該排但排不出」的格子顯示的文字。刻意跟 GRID_PENDING_LABEL'
        + '（講員／翻譯／獻花那類本來就要人手填的格）用完全不同的字，'
        + '令黑白列印出來一樣分得出。只影響日後新生成的版本。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.GRID_SHOW_LEGEND, type: CONFIG_TYPES.BOOL, group: 'GRID',
      defaultValue: 'TRUE',
      description: '職事表 grid 底部是否加一段圖例，說明每種標示的意思與本季實際格數。'
        + '草稿要印給堂委看時特別有用。只影響日後新生成的版本。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.GO_LIVE_QUARTER_ID, type: CONFIG_TYPES.STR, group: 'SYSTEM',
      defaultValue: '',
      description: '哪一個季度是真正要上線那一季（例如 2027T1）。'
        + '第 1 步指向這一季的時候，確認畫面會額外加一句「這一季是實際要上線的季度」，'
        + '讓你按之前知道自己動的是那一季。留空 ＝ 不會出現那一句。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.PDF_ROSTER_ONLY, type: CONFIG_TYPES.BOOL, group: 'GRID',
      defaultValue: 'TRUE',
      description: '匯出 PDF 的時候是不是只印職事表本身，'
        + '不印底部那段「圖例（本季實際格數）」和「本季服侍次數統計」。'
        + '那兩段仍然會寫在試算表的職事表上，開表就看得到，只是不印出來。'
        + '改了即時生效，不需要重新生成版本。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.GRID_FOOTER_NOTE, type: CONFIG_TYPES.STR, group: 'GRID',
      defaultValue: DEFAULTS.GRID_FOOTER_NOTE,
      description: '職事表 grid 最底的一句備註（對照現行人手職事表底部的聯絡人字句）。'
        + '留空則不顯示。只影響日後新生成的版本。',
      editable: 'TRUE'
    },
    // ---- ATTACH ----
    {
      key: CONFIG_KEYS.ATTACH_HIGHLIGHT_PERSONAL, type: CONFIG_TYPES.BOOL, group: 'ATTACH',
      defaultValue: 'FALSE',
      description: '個人版 PDF 是否把該人獲派的格子加上藍色底色與粗體。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ATTACH_NAME_PATTERN, type: CONFIG_TYPES.STR, group: 'ATTACH',
      defaultValue: DEFAULTS.ATTACH_NAME_PATTERN,
      description: 'PDF 附件檔名樣板，支援 {QuarterID}／{VersionNo}／{PersonName}。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ATTACH_PAGE_ORIENTATION, type: CONFIG_TYPES.ENUM, group: 'ATTACH',
      defaultValue: PAGE_ORIENTATION.LANDSCAPE,
      description: 'PDF 匯出方向：LANDSCAPE（橫向，預設）或 PORTRAIT（直向）。',
      editable: 'TRUE'
    },
    // ---- PDF_EXPORT ----
    {
      key: CONFIG_KEYS.PDF_EXPORT_MAX_RETRIES, type: CONFIG_TYPES.INT, group: 'PDF_EXPORT',
      defaultValue: String(DEFAULTS.PDF_EXPORT_MAX_RETRIES),
      description: 'PDF 匯出遇到 HTTP 429／5xx 時最多重試幾次。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.PDF_EXPORT_RETRY_DELAY_MS, type: CONFIG_TYPES.INT, group: 'PDF_EXPORT',
      defaultValue: String(DEFAULTS.PDF_EXPORT_RETRY_DELAY_MS),
      description: 'PDF 匯出重試的初始等待毫秒數，每次重試前倍增。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.PDF_EXPORT_PACING_MS, type: CONFIG_TYPES.INT, group: 'PDF_EXPORT',
      defaultValue: String(DEFAULTS.PDF_EXPORT_PACING_MS),
      description: '連續匯出 PDF 之間的固定間隔毫秒數，主動降低觸發速率限制的機率。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.PDF_MIN_SIZE_BYTES, type: CONFIG_TYPES.INT, group: 'PDF_EXPORT',
      defaultValue: String(DEFAULTS.PDF_MIN_SIZE_BYTES),
      description: '追加階段 AG 新增。匯出的 PDF 檔案小於這個大小（bytes）就當作內容'
        + '空白或截斷，視為失敗並自動重試；已存在的檔案小於這個大小也不算「已產生過」，'
        + '會重新產生；寄送前也用這個門檻判斷附件是否完整，不完整記為缺件不寄出。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.STEP4_MAX_MISSING_PDF_RATIO, type: CONFIG_TYPES.DEC, group: 'PDF_EXPORT',
      defaultValue: String(DEFAULTS.STEP4_MAX_MISSING_PDF_RATIO),
      description: '第十九輪批次新增。步驟 4「正式發出」容許的個人 PDF 缺件比例上限'
        + '（0–1，預設 0.2）。缺件人數 ÷ 應收人數超過這個比例就直接中止，'
        + '不會再提供「現在繼續」的選擇。實測背景：曾經在 57／57 人全部缺件的情況下'
        + '仍然可以按「繼續」，結果全體事奉人員一個都沒有收到，而 Stage 已經前進到'
        + ' OFFICIAL_SENT，令步驟 4 無法重新執行。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SELF_TEST_QUARTER_ID, type: CONFIG_TYPES.STR, group: 'SYSTEM',
      defaultValue: '',
      description: '第二十一輪批次新增。「測試工具 ▸ 自我測試」要驗哪一個季度。'
        + '「留空」是建議做法——留空時系統會自動用「最近一個有生成過版本的季度」，'
        + '所以不會過期。只有在你想固定驗某一季（例如驗證某個歷史版本）時才填。'
        + '版本號不用填也不能填：一律驗該季的最新版本'
        + '（初稿之後的版本才是真正會寄出去的東西）。',
      editable: 'TRUE'
    },
    {
      // 第三十三輪批次階段 B1：呢一行本來漏咗。
      // `CONFIG_KEYS`（Constants.gs）有登記、`SeasonRehearsal.gs` 有讀，
      // 但呢份 seed 清單冇對應 row ⇒「維護 ▸ 補建 Config 參數」永遠建唔出佢
      // ⇒ 全面體檢每次都報同一項缺席，變成一個冇人會再理嘅長期警告。
      // 2026-08-20 實測：撳「補建 Config 參數」只加咗 1 個 Key
      //（WEBAPP_STEWARD_URL），呢個仍然缺席。
      key: CONFIG_KEYS.REHEARSAL_PROTECTED_QUARTERS, type: CONFIG_TYPES.LIST, group: 'SYSTEM',
      defaultValue: SEASON_REHEARSAL_PROTECTED_DEFAULT,
      description: '「⚠️⚠️ 全季流程演練」絕對不可以碰的季度清單，逗號分隔'
        + '（例如「2027T1,2026T4」）。演練會真正產生版本、寄 DRY_RUN 信、'
        + '改動 Stage，所以正式上線那一季、以及培訓要用的季度都必須列在這裏。'
        + '要加季度就在這一格加上去，用逗號分隔。'
        + '⚠️ 填成空白並不會變成「甚麼都不保護」——空白時系統仍然退回程式內建的預設值'
        + '（' + SEASON_REHEARSAL_PROTECTED_DEFAULT + '）。'
        + '想真正解除某一季的保護，只能把它從這一格移走，不能靠清空整格。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.COMBINED_DEFAULT_SKIP_POST_IDS, type: CONFIG_TYPES.LIST, group: 'SYSTEM',
      defaultValue: COMBINED_DEFAULT_SKIP_POST_IDS_DEFAULT,
      description: '合堂主日預設不排的崗位（PostID，逗號分隔）。'
        + '合堂那一天，主席／講員／傳譯／領詩／司琴由另一堂帶領，'
        + '所以這五個崗位不應該由本堂排。'
        + '「維護 ▸ 補填合堂跳過崗位」會把這一格的內容填進 SpecialSundays 的 '
        + 'SkipPostIDs；「準備工作 ▸ ⚠️ 產生年度合堂建議」新寫入的那幾行也會帶着它。'
        + '⚠️ 這一格填成空白就是空白——系統當成你的決定（「我不要任何合堂自動跳崗位」），'
        + '不會自動退回程式內建的那五個崗位。'
        + '某一次合堂實際上不只跳這五個（例如堂慶連司事都由英語堂負責），'
        + '在 SpecialSundays 那一行自己加上去就可以，補填工具不會覆寫已填的值。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.COMBINED_BACKFILL_BLOCKED_QUARTERS, type: CONFIG_TYPES.LIST, group: 'SYSTEM',
      defaultValue: COMBINED_BACKFILL_BLOCKED_DEFAULT,
      description: '「維護 ▸ 補填合堂跳過崗位」絕對不可以改動的季度清單，逗號分隔。'
        + '正式上線那一季必須列在這裏。'
        + '⚠️ 這一格跟「' + CONFIG_KEYS.REHEARSAL_PROTECTED_QUARTERS + '」是兩件事，'
        + '故意分開兩格：那一個守的是「演練不可以碰哪幾季」，'
        + '這一個守的是「補填工具不可以改哪幾季的資料」。'
        + '共用一格的話，日後為了演練而加減一季，就會連補填工具的保護範圍都一起改掉。'
        + '⚠️ 填成空白並不會變成「甚麼都不保護」——空白時系統仍然退回程式內建的預設值'
        + '（' + COMBINED_BACKFILL_BLOCKED_DEFAULT + '）。'
        + '想真正解除某一季的保護，只能把它從這一格移走，不能靠清空整格。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.QUARTER_RESET_BLOCKED_QUARTERS, type: CONFIG_TYPES.LIST, group: 'SYSTEM',
      defaultValue: QUARTER_RESET_BLOCKED_DEFAULT,
      description: '「維護 ▸ ⚠️⚠️ 重設季度測試資料」絕對不可以清的季度清單，逗號分隔。'
        + '正式上線那一季必須列在這裏。'
        + '⚠️ 這是全系統最危險的功能之一，清除了就無法還原。'
        + '⚠️ 這一格跟「' + CONFIG_KEYS.REHEARSAL_PROTECTED_QUARTERS + '」和'
        + '「' + CONFIG_KEYS.COMBINED_BACKFILL_BLOCKED_QUARTERS + '」是三件事，故意分開三格：'
        + '一個守「演練不可以碰哪幾季」，一個守「補填工具不可以改哪幾季」，'
        + '這一個守「清理不可以清哪幾季」。共用一格的話，日後改其中一邊'
        + '就會連另外兩件事的保護範圍都一起改掉。'
        + '⚠️ 填成空白並不會變成「甚麼都不保護」——空白時系統仍然退回程式內建的預設值'
        + '（' + QUARTER_RESET_BLOCKED_DEFAULT + '）。'
        + '想真正解除某一季的保護，只能把它從這一格移走，不能靠清空整格。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SELFTEST_QUARTER_ID, type: CONFIG_TYPES.STR, group: 'SYSTEM',
      defaultValue: SELFTEST_QUARTER_DEFAULT,
      description: '「測試工具 ▸ ⚠️ 執行自測（沙盒季度，DRY_RUN）」專用的沙盒季度。'
        + '⚠️ 自測機每一次開始執行都會把這一季整季清空（連 v0），然後從頭走一次完整流程，'
        + '所以這一格一定要填一個沒有真實資料的季度。'
        + '開始執行之前有三道關卡（不可以在 '
        + CONFIG_KEYS.QUARTER_RESET_BLOCKED_QUARTERS + ' 或 '
        + CONFIG_KEYS.REHEARSAL_PROTECTED_QUARTERS + ' 裏面、Stage 不可以是已正式發出），'
        + '但最後一道防線仍然是這一格填得對。'
        + '⚠️ 填成空白會退回程式內建的預設值（' + SELFTEST_QUARTER_DEFAULT + '），'
        + '不會變成「隨便挑一季」。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.MONKEY_SKIP_SLOW_ACTIONS, type: CONFIG_TYPES.BOOL,
      group: 'SYSTEM',
      defaultValue: 'TRUE',
      description: '「測試工具 ▸ ⚠️ 亂行機（沙盒季度，DRY_RUN）」'
        + '是否跳過產生個人 PDF 這一類很慢的動作。'
        + 'TRUE（預設）＝跳過。那條路自測機 S08（產生個人 PDF）'
        + '和 S09（正式發出，DRY_RUN）已完整驗過，不會漏測。'
        + '想它也一起亂行，就改 FALSE。'
        + '⚠️ 跳過的話，亂行機報告開頭會印一行說明跳了哪幾個動作，'
        + '不會讓人以為那條路驗過了。',
      editable: 'TRUE'
    },
    // ---- MAIL ----
    {
      key: CONFIG_KEYS.MAIL_ADMIN_NOTIFY, type: CONFIG_TYPES.EMAIL, group: 'MAIL',
      defaultValue: '',
      description: '「查無電郵」名單要通知的管理員信箱；留空則只記錄在 Logger，不寄通知。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.MAIL_REPLY_TO, type: CONFIG_TYPES.EMAIL, group: 'MAIL',
      defaultValue: '',
      description: '寄出郵件的回覆地址；留空則使用預設寄件身分。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.MAIL_SENDER_NAME, type: CONFIG_TYPES.STR, group: 'MAIL',
      defaultValue: '',
      description: '寄出郵件顯示的寄件人名稱；留空則使用預設寄件身分。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.MAIL_SUBJECT_PREFIX, type: CONFIG_TYPES.STR, group: 'MAIL',
      defaultValue: '',
      description: '郵件標題前綴，會加在每封信主旨的最前面。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.MAIL_SUMMARY_DATE_FORMAT, type: CONFIG_TYPES.STR, group: 'MAIL',
      defaultValue: DEFAULTS.MAIL_SUMMARY_DATE_FORMAT,
      description: '個人派工摘要（{AssignmentSummary}）裏日期的顯示格式。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.MAIL_SUMMARY_SEPARATOR, type: CONFIG_TYPES.STR, group: 'MAIL',
      defaultValue: DEFAULTS.MAIL_SUMMARY_SEPARATOR,
      description: '個人派工摘要裏多筆派工之間的分隔符號。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.RESEND_ONLY_CHANGED, type: CONFIG_TYPES.BOOL, group: 'MAIL',
      defaultValue: 'TRUE',
      description: 'RESEND 階段是否只寄給內容有改動的人（跟上次成功寄送比對 AssignmentHash）。'
        + 'TRUE（預設，維持原行為）＝內容沒變的人略過，記 SKIPPED_UNCHANGED；'
        + 'FALSE＝忽略比對，對每個人都強制重寄。',
      editable: 'TRUE'
    },
    {
      // 第七十七輪批次 EE 組
      key: CONFIG_KEYS.SEND_ALL_INCLUDES_FIXED, type: CONFIG_TYPES.BOOL, group: 'MAIL',
      defaultValue: 'TRUE',
      description: '幹事介面第 3 步〔給所有人〕的收件人是否包括辦公室等固定收件人（EmailRecipients 該階段的名單）。'
        + 'TRUE（預設）＝職事表上全部人＋堂委＋執事＋固定收件人；FALSE＝不加固定收件人。',
      editable: 'TRUE'
    },
    {
      // 第八十五輪批次 LF 組：季前資料自動寄出（每日檢查）開關
      key: CONFIG_KEYS.PRESEASON_AUTO_SEND, type: CONFIG_TYPES.BOOL, group: 'MAIL',
      defaultValue: 'TRUE',
      description: '生成日之前自動寄「季前資料」（事奉人員表、暫時不做某崗位、排表偏好、不能服侍的日期、合堂主日、人手檢查）給現任堂委、執事和幹事。TRUE（預設）＝每日檢查在生成日之前 PRESEASON_DAYS_BEFORE 日寄一次；FALSE＝不自動寄（仍然可以在開季前準備按〔寄出季前資料〕）。遵守 DRY_RUN 和轉寄測試地址。',
      editable: 'TRUE'
    },
    {
      // 第八十五輪批次 LF 組：季前資料在生成日之前幾日自動寄出
      key: CONFIG_KEYS.PRESEASON_DAYS_BEFORE, type: CONFIG_TYPES.INT, group: 'MAIL',
      defaultValue: '14',
      description: '季前資料在生成日（Quarters.GenerateOn）之前幾日自動寄出，預設 14。今日在「生成日 − 這個日數」到生成日前一日之間、這一季還沒有寄過、還沒有生成，才會寄。',
      editable: 'TRUE'
    },
    {
      // 第八十五輪批次 LF 組：季前資料的額外收件人
      key: CONFIG_KEYS.PRESEASON_EXTRA_RECIPIENTS, type: CONFIG_TYPES.STR, group: 'MAIL',
      defaultValue: '',
      description: '季前資料除了現任堂委、執事和幹事（MAIL_ADMIN_NOTIFY）之外，另外寄給誰。填電郵地址，多於一個就用逗號、分號、頓號或者換行分開。留空＝沒有額外收件人。',
      editable: 'TRUE'
    },
    {
      // 第八十五輪批次 LE 組：〔合堂主日〕可選的種類（代號=名稱，逗號分隔）
      key: CONFIG_KEYS.COMBINED_SERVICE_KINDS, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: 'COMBINED=合堂,BAPTISM=浸禮,ANNIVERSARY=堂慶',
      description: '開季前準備〔合堂主日〕可選的種類，格式「代號=名稱」，逗號分隔。代號寫入 ServiceDates.CombinedKind，週報系統讀取。日後要加種類（例如 MISSION=宣教主日）就在這一格加，不用改程式。留空＝退回預設三種。',
      editable: 'TRUE'
    },
    {
      // 第一百一十八輪批次 ZB 組：合堂主日不自動排的崗位
      key: CONFIG_KEYS.COMBINED_NO_AUTO_POST_IDS, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: 'CHAIR,ANNOUNCE',
      description: '〔合堂主日〕設定了種類的主日，這些崗位生成時留空，畫面寫「合堂主日，留待執事會通知」；收到通知之後由幹事在職事表填。PostID，逗號分隔。留空＝退回預設；填 NONE＝全部崗位照常自動排。',
      editable: 'TRUE'
    },
    {
      // 第一百二十二輪批次 DA 組：合堂主日由當日主席擔任的崗位（SEMI_COMBINED_FOLLOW_CHAIR）
      key: CONFIG_KEYS.COMBINED_FOLLOW_CHAIR_POST_IDS, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: 'SCRIPTURE',
      description: '合堂主日，這些崗位由當日主席擔任（主席不需要在該崗位的名單上）；主席未定，這些崗位亦會留空，畫面寫「合堂主日由主席讀經，留待執事會通知」。PostID，逗號分隔。留空＝退回預設；填 NONE＝關閉，照常自動排。',
      editable: 'TRUE'
    },
    {
      // 第九十輪批次 QA 組：同日不兼任的崗位（HARD_SAME_DAY_EXCLUSIVE）
      key: CONFIG_KEYS.SAME_DAY_EXCLUSIVE_POST_IDS, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: 'WORSHIP,PIANO',
      description: '擔任這些崗位的人，同一個主日不可以再擔任任何其他崗位。PostID，逗號分隔。',
      editable: 'TRUE'
    },
    {
      // 第九十輪批次 QB 組：詩班名單（SEMI_CHOIR_SUNDAY）
      key: CONFIG_KEYS.CHOIR_GROUP_POST_ID, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: 'CHOIR',
      description: '詩班名單用 Posts 哪一行（PostID，預設 CHOIR；那一行 ShowInRoster=FALSE，只作名單組別）。詩班獻詩的主日，這個名單上的人盡量不擔任任何職事表崗位。',
      editable: 'TRUE'
    },
    {
      // 第一百零五輪批次 RD 組：詩班獻詩日的例外、協唱
      key: CONFIG_KEYS.CHOIR_SUNDAY_ALLOWED, type: CONFIG_TYPES.LIST, group: 'SYS',
      defaultValue: "",
      description: "詩班獻詩主日的例外（逗號分隔，每項「PersonID:PostID」，例如 P0001:CHAIR）：列出的人做列出的崗位，不受「詩班獻詩的主日，詩班員盡量不擔任其他崗位」限制——可以排，但不會特別安排（不加分也不扣分）。預設空白。",
      editable: 'TRUE'
    },
    {
      // 第一百零五輪批次 RD 組：詩班獻詩日的例外、協唱
      key: CONFIG_KEYS.WORSHIP_LEADER_POST_ID, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: "WORSHIP",
      description: "「協唱」規則用哪一個崗位判斷當日的領詩（PostID，預設 WORSHIP）。協唱名單在 WorshipBackingSingers 工作表。",
      editable: 'TRUE'
    },
    {
      // 第九十輪批次 QC 組：個人專屬連結可以申報多少季
      key: CONFIG_KEYS.PERSONAL_UNAVAILABLE_QUARTERS_AHEAD, type: CONFIG_TYPES.INT, group: 'SYS',
      defaultValue: '2',
      description: '事奉人員在個人專屬連結申報不能服侍時，可以選哪些主日：未完結的季度之中最近的幾季（預設 2＝這一季和下一季）。過去的日子不可以選。',
      editable: 'TRUE'
    },
    {
      // 第九十輪批次 QC 組：申報截止日＝生成日之前幾日
      key: CONFIG_KEYS.PERSONAL_UNAVAILABLE_DEADLINE_DAYS, type: CONFIG_TYPES.INT, group: 'MAIL',
      defaultValue: '7',
      description: '〔寄出／匯出申報不能服侍日子連結〕信內寫的截止日＝那一季的生成日之前幾日（預設 7）。截止日之後提交的申報照樣收，標「截止日之後」。',
      editable: 'TRUE'
    },
    {
      // 第九十輪批次 QC 組：有新的事奉人員申報 ⇒ 每日檢查通知幹事
      key: CONFIG_KEYS.PERSONAL_UNAVAILABLE_NOTIFY, type: CONFIG_TYPES.BOOL, group: 'MAIL',
      defaultValue: 'TRUE',
      description: '有新的事奉人員申報（不能服侍）等候確認時，每日檢查通知幹事（MAIL_ADMIN_NOTIFY）及確認者（UNAVAILABLE_CONFIRMER_EMAILS）一次，同一日最多一封。TRUE（預設）＝通知；FALSE＝不通知（仍然會在〔不能服侍的日期〕和「這一季還要做的」顯示）。遵守 DRY_RUN。',
      editable: 'TRUE'
    },
    {
      // 第一百零五輪批次 RB 組：申報不能服侍日子的時間表自動化
      key: CONFIG_KEYS.UNAVAILABLE_INVITE_AUTO, type: CONFIG_TYPES.BOOL, group: 'MAIL',
      defaultValue: "FALSE",
      description: "申報不能服侍日子的時間表自動化：TRUE＝每日檢查按時間表自動寄「請確認事奉人員表」（生成日前 LIST_CONFIRM_DAYS_BEFORE_INVITE＋UNAVAILABLE_INVITE_DAYS_BEFORE_GENERATE 日）、申報連結（生成日前 UNAVAILABLE_INVITE_DAYS_BEFORE_GENERATE 日）、提醒未回覆的人（生成日前 UNAVAILABLE_REMIND_DAYS_BEFORE_DEADLINE 日）、申報期完結通知（生成日＝截止日）；FALSE（預設）＝不自動寄，全部照舊人手。只用於 UNAVAILABLE_INVITE_AUTO_FROM_QUARTER 及之後的季度。遵守 DRY_RUN 和轉寄測試地址。上線時才開。",
      editable: 'TRUE'
    },
    {
      // 第一百零五輪批次 RB 組：申報不能服侍日子的時間表自動化
      key: CONFIG_KEYS.UNAVAILABLE_INVITE_AUTO_FROM_QUARTER, type: CONFIG_TYPES.STR, group: 'MAIL',
      defaultValue: "2027T2",
      description: "申報時間表由哪一季開始用（QuarterID，預設 2027T2）。之前的季度（例如 2027T1）照舊人手：截止日、季前資料日期都照舊計，也不會自動寄任何申報信。",
      editable: 'TRUE'
    },
    {
      // 第一百零五輪批次 RB 組：申報不能服侍日子的時間表自動化
      key: CONFIG_KEYS.UNAVAILABLE_INVITE_DAYS_BEFORE_GENERATE, type: CONFIG_TYPES.INT, group: 'MAIL',
      defaultValue: "14",
      description: "申報連結在生成日之前幾日寄出（預設 14）。信內寫「請在兩星期內（截止日之前）完成」，截止日＝生成日。",
      editable: 'TRUE'
    },
    {
      // 第一百零五輪批次 RB 組：申報不能服侍日子的時間表自動化
      key: CONFIG_KEYS.LIST_CONFIRM_DAYS_BEFORE_INVITE, type: CONFIG_TYPES.INT, group: 'MAIL',
      defaultValue: "7",
      description: "「請確認事奉人員表」（季前資料）在申報連結之前幾日寄出（預設 7；即生成日前 21 日）。時間表自動化開着時，季前資料的日子用這個，不用 PRESEASON_DAYS_BEFORE。",
      editable: 'TRUE'
    },
    {
      // 第一百零五輪批次 RB 組：申報不能服侍日子的時間表自動化
      key: CONFIG_KEYS.UNAVAILABLE_REMIND_DAYS_BEFORE_DEADLINE, type: CONFIG_TYPES.INT, group: 'MAIL',
      defaultValue: "3",
      description: "截止日（生成日）之前幾日提醒一次（預設 3）：只寄給收到申報連結、但還沒有任何回覆（沒有申報、也沒有按〔我這一季沒有不能服侍的日子〕）的人。",
      editable: 'TRUE'
    },
    {
      // 第一百零五輪批次 RB 組：申報不能服侍日子的時間表自動化
      key: CONFIG_KEYS.UNAVAILABLE_QUIET_DURING_WINDOW, type: CONFIG_TYPES.BOOL, group: 'MAIL',
      defaultValue: "TRUE",
      description: "申報期內（寄申報連結到截止日）新的申報不逐次通知幹事、堂委，截止日一次過寄「申報期已完結」通知（TRUE，預設）；FALSE＝照舊逐次通知。只在時間表自動化開着時生效。",
      editable: 'TRUE'
    },
    {
      // 第九十四輪批次 UB 組：確認事奉人員申報的人
      key: CONFIG_KEYS.UNAVAILABLE_CONFIRMER_EMAILS, type: CONFIG_TYPES.LIST, group: 'WEBAPP',
      defaultValue: '',
      description: '可以確認事奉人員申報（不能服侍）的人（電郵，逗號分隔；預設空白）。可以修改幹事介面的人（WEBAPP_ALLOWED_EMAILS）本來就可以確認；'
        + '只在這個名單的人打開幹事介面只見到「事奉人員申報，確認」畫面，不可以做其他事。新的申報亦會通知這個名單。',
      editable: 'TRUE'
    },
    // ---- SYS ----
    {
      key: CONFIG_KEYS.DRY_RUN, type: CONFIG_TYPES.BOOL, group: 'SYS',
      defaultValue: 'TRUE',
      description: '全域測試模式閘門。TRUE 時一般收件人及幹事通知的寄出'
        + '都會被攔截，只寫 SendLog、不真正寄出。務必先確認無誤才改成 FALSE。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SYS_TIMEZONE, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: DEFAULTS.TIMEZONE,
      description: '系統運作採用的時區，例如 Pacific/Auckland。幾乎所有日期運算都靠這個值。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SYS_LOCALE, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: '',
      description: '必填但目前程式碼沒有任何地方實際讀取這個值（只在 validateSetup_() 的'
        + '必填清單裏）。語意不明確，故意留空不猜，請你確認正確值後自行填入。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SYS_TIMESTAMP_FORMAT, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: DEFAULTS.TIMESTAMP_FORMAT,
      description: '寫入工作表的時間戳格式。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SYS_CONFIG_CACHE_SECONDS, type: CONFIG_TYPES.INT, group: 'SYS',
      defaultValue: String(CACHE_DURATIONS.CONFIG_SECONDS),
      description: 'Config 工作表快取的秒數，缺省或無效時退回這個預設值；上限為 CacheService 本身的 21600 秒。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ROSTER_SPREADSHEET_ID, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: SpreadsheetApp.getActiveSpreadsheet().getId(),
      description: '本試算表自己的 ID（自動偵測填入，不是用猜的——這是唯一一個能安全'
        + '自動算出正確值的必填 Key）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ROSTER_DRIVE_FOLDER_ID, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: '',
      description: '存放 PDF 的 Shared Drive 資料夾 ID。留空時一般匯出會退回試算表所在'
        + '資料夾，但寄送附件（Mailer.gs）一律要求必須是 Shared Drive，留空會直接報錯。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.USER_GUIDE_URL, type: CONFIG_TYPES.STR, group: 'SYS',
      defaultValue: '',
      description: '《職事表系統使用指南》的網址（例如放在 Drive 的 Google 文件連結）。'
        + '「進階與診斷 ▸ 系統出問題時怎樣做」彈窗有值時會顯示「詳細步驟見使用指南」連結；'
        + '留空時只寫指南章名。由管理員貼一次，不可以由程式自己猜。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SCRIPT_ACCOUNT_EMAIL, type: CONFIG_TYPES.EMAIL, group: 'SYS',
      defaultValue: '',
      description: '必填，操作者帳戶，用於 v0 保護等機制的編輯者白名單。屬於帳戶設定，'
        + '不應該由程式猜測，故意留空，請你自行填入。',
      editable: 'TRUE'
    },
    // ---- AUTOMATION ----
    {
      key: CONFIG_KEYS.LEAD_DAYS_GENERATE, type: CONFIG_TYPES.INT, group: 'AUTOMATION',
      defaultValue: '',
      description: '必填，自動排程「生成職事表」在季度開始日前幾天觸發。因你的實際流程'
        + '而異，沒有安全的通用預設值，故意留空不猜，請你自行填入（Quarters 自己的 '
        + 'GenerateOn 欄留空時才會用到這個值）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.LEAD_DAYS_OFFICIAL, type: CONFIG_TYPES.INT, group: 'AUTOMATION',
      defaultValue: '',
      description: '必填，自動排程「正式寄出」在季度開始日前幾天觸發，同上，故意留空不猜。'
        + '追加階段 N 之後：OFFICIAL 已經不會由自動排程觸發（一律要幹事手動執行「步驟 4」）。'
        + '追加階段 Q 當時查證這個 Key 全專案沒有任何呼叫端讀取——但第三輪批次下一輪'
        + '（新一批階段 B）已經重新啟用它：REMIND 的「死線接近」提醒維度會用它算出來的'
        + 'officialDate（computeAutomationSchedule_()）當參考日期，所以這個 Key 現在不是'
        + '死值了，不建議移除。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.REMIND_STUCK_DAYS, type: CONFIG_TYPES.INT, group: 'AUTOMATION',
      defaultValue: String(DEFAULTS.REMIND_STUCK_DAYS),
      description: '「停滯時間」維度的門檻：Stage 停留在目前這個階段（DRAFT／'
        + 'REVIEW_SENT／REQUESTS_APPLIED 三者之一）超過幾天未前進，開始每日提醒幹事。'
        + '三個 Stage 共用同一個門檻，沒有分開設定——見 docs/系統範圍稽核.md 的說明。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.REMIND_STUCK_MAX_COUNT, type: CONFIG_TYPES.INT, group: 'AUTOMATION',
      defaultValue: String(DEFAULTS.REMIND_STUCK_MAX_COUNT),
      description: '卡在同一個 Stage 的提醒最多對幹事發送幾次（每天最多一次，'
        + '兩個觸發維度同時成立當天也只算一次），達到次數上限後不再提醒；'
        + '一旦 Stage 前進到下一個階段，這個計數會重新從零開始算。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.REMIND_DEADLINE_DAYS, type: CONFIG_TYPES.INT, group: 'AUTOMATION',
      defaultValue: String(DEFAULTS.REMIND_DEADLINE_DAYS),
      description: '「死線接近」維度的門檻：距離正式發出日期（Quarters.OfficialSendOn，'
        + '缺省時退回 LEAD_DAYS_OFFICIAL 從 StartDate 推算）少於幾天、而 Stage 仍未到'
        + 'OFFICIAL_SENT，不論目前是哪個 Stage 都開始每日提醒幹事。這是系統範圍需求'
        + '第 3 項「季初前 4 週 +2 日寄提醒」的現代版本，對象只有幹事，不寄給事奉人員，'
        + '見 docs/系統範圍稽核.md。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.TRIGGER_AUTO_GENERATE, type: CONFIG_TYPES.BOOL, group: 'AUTOMATION',
      defaultValue: BOOLEAN_TEXT.FALSE,
      description: '到期自動生成初稿。預設關閉——初稿一律由幹事在網頁上自己按〔生成初稿〕。'
        + '關閉之後系統不會自己動任何東西，全部行動由幹事發起；'
        + '「到期了還沒生成」改為由提醒信通知幹事，不會代替幹事生成。'
        + '改成 TRUE 就會回復成到期自動生成（那條程式碼路徑一直保留着）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.WEBAPP_STEWARD_URL, type: CONFIG_TYPES.STR, group: 'AUTOMATION',
      defaultValue: '',
      description: '幹事介面的網址。部署之後由管理員貼一次。留空時提醒信不附連結。'
        + '不可以由程式自己猜——這個專案有兩個部署，猜出來的可能是另一個，'
        + '而一條打不開的連結比沒有連結更差。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.QUARTER_TERM_START_MONTHS, type: CONFIG_TYPES.LIST, group: 'SCHEDULE',
      defaultValue: DEFAULTS.QUARTER_TERM_START_MONTHS,
      description: '第十七輪批次新增：T1～T4 各自由哪一個月開始，逗號分隔的四個月份數字。'
        + '預設 1,4,7,10 就是日曆季度（T1=1-3月、T2=4-6月、T3=7-9月、T4=10-12月），'
        + '跟這個 Key 加入之前寫死在程式裏的一樣，所以不改也不會有任何行為變化。'
        + '教會如果用學期制或財政年度等其他劃分，改這裏就可以，不需要改程式。'
        + '「⚠️ 新增季度」與「⚠️ 產生下一年度四個季度」兩個工具都讀這個值。'
        + '格式不正確（不是四項、或有值不在 1-12）時會整組退回預設值並記一句 WARN。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.QUARTER_LOOKAHEAD_MONTHS, type: CONFIG_TYPES.INT, group: 'SCHEDULE',
      defaultValue: String(DEFAULTS.QUARTER_LOOKAHEAD_MONTHS),
      description: '第七十五輪批次新增：提前多少個月自動建立未來季度。幹事介面每次載入（以及每日自動排程，'
        + '如果已安裝）都會檢查：開始日期在今日之後這麼多個月內的季度，如果還沒有 Quarters 與 ServiceDates '
        + '就逐季建立（日期計法與「產生下一年度四個季度」一樣）。進階與診斷有〔建立未來季度〕可以手動做一次。'
        + '預設 6；不是正整數時用 6 並記一句 WARN。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.REMIND_UNCONFIRMED_SPECIAL_DAYS, type: CONFIG_TYPES.INT, group: 'AUTOMATION',
      defaultValue: String(DEFAULTS.REMIND_UNCONFIRMED_SPECIAL_DAYS),
      description: '第十六輪批次新增（教會規則 5）：距離自動生成日期少於幾天，就開始提醒'
        + '「這一季還有未確認日期的特殊主日」。用生成日期而不是正式發出日期，因為'
        + 'SpecialSundays 的 SkipPostIDs 是在生成那一刻才套用——生成完才發現日期錯了，'
        + '整張表要重新生成。預設 7 天（生成前一星期問，還有時間去問教會）。'
        + '未確認的列是指 SpecialSundays 的 Confirmed 欄明確填了 FALSE 的列'
        + '（空白一律視為已確認，見 docs/排表規則.md）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SPECIAL_SUNDAYS_ENABLED, type: CONFIG_TYPES.BOOL, group: 'GENERATOR',
      defaultValue: 'FALSE',
      description: '第七十五輪批次新增：要不要使用 SpecialSundays（特別主日）。FALSE（預設）＝完全不讀：'
        + '生成、請系統幫我調整、核對、匯入、開季前準備清單、PDF／公開職事表／個人頁的圖例都不理會它，'
        + '每一週照常排所有崗位。合堂等要清空崗位的週，由幹事在職事表自己清空或改名；'
        + '每週標題（例如浸禮崇拜、堂慶）在職事表的「類型」欄直接改，儲存時會記住。'
        + 'SpecialSundays 工作表和資料不會被刪；改回 TRUE 就恢復舊行為。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SEND_HOUR_LOCAL, type: CONFIG_TYPES.INT, group: 'AUTOMATION',
      defaultValue: '9',
      description: '每日自動排程檢查大約在幾點執行（0-23，只保證在該小時內觸發）。'
        + '9 是程式碼裏 runInstallAutomation_() 本來就有的後備值，這裏沿用同一個值。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SEND_WEEKDAY_GUARD, type: CONFIG_TYPES.ENUM, group: 'AUTOMATION',
      defaultValue: 'NONE',
      description: '排程日期撞正星期日時的處理：NONE（不理會）／SKIP_SUNDAY（提前到星期六）'
        + '／NEXT_WEEKDAY（順延到星期一）。',
      editable: 'TRUE'
    },
    // ---- GENERATOR（排表演算法的可調參數；Generator.gs 本身未改動，這些只是它會讀的 Config）----
    {
      key: CONFIG_KEYS.CARRY_OVER_WEEKS, type: CONFIG_TYPES.INT, group: 'GENERATOR',
      defaultValue: '0',
      description: '生成新季度時，往前看幾週的既有派工紀錄作為「連續兩週」判斷的基準。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.DEFAULT_MAX_PER_QUARTER, type: CONFIG_TYPES.INT, group: 'GENERATOR',
      defaultValue: String(DEFAULTS.MAX_PER_QUARTER),
      description: '個人每季服侍次數上限的預設值（NameMapping 有個人設定時優先用個人值）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.RANDOM_SEED, type: CONFIG_TYPES.INT, group: 'GENERATOR',
      defaultValue: '0',
      description: '排表用的亂數種子，同一個 seed 配同一份資料必定產生相同結果。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SELECTION_STRATEGY, type: CONFIG_TYPES.ENUM, group: 'GENERATOR',
      defaultValue: SELECTION_STRATEGIES.LONGEST_UNSERVED,
      description: '選人策略，目前只有 LONGEST_UNSERVED（最久沒服侍者優先）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SELECTION_WEIGHT_HISTORICAL, type: CONFIG_TYPES.DEC, group: 'GENERATOR',
      defaultValue: '0',
      description: '選人分數中歷史服侍次數的加權比重（0–1）。0＝純粹最久沒服侍者優先。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SCORE_CHAIR_DUAL_BONUS, type: CONFIG_TYPES.INT, group: 'SCORE',
      defaultValue: String(SCORE_DEFAULTS.CHAIR_DUAL_BONUS),
      description: 'SOFT_CHAIR_PREFER_DUAL 的獎勵分量級。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SCORE_PREFERENCE_BONUS, type: CONFIG_TYPES.INT, group: 'SCORE',
      defaultValue: String(SCORE_DEFAULTS.PREFERENCE_BONUS),
      description: 'SOFT_CHAIR_EQ_ANNOUNCE／SOFT_ANNOUNCE_RELIEF 的獎勵分量級。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SCORE_SELECTION_WEIGHT, type: CONFIG_TYPES.INT, group: 'SCORE',
      defaultValue: String(SCORE_DEFAULTS.SELECTION_WEIGHT),
      description: '選人分數本身在總扣分中的量級。',
      editable: 'TRUE'
    },
    {
      // 第一百一十八輪批次 ZC 組：同一季平均分配的強度
      key: CONFIG_KEYS.SCORE_POST_SPREAD, type: CONFIG_TYPES.INT, group: 'SCORE',
      defaultValue: String(SCORE_DEFAULTS.POST_SPREAD),
      description: 'SOFT_POST_SPREAD（主席、當值、報告同一季平均分配）的強度：比當日可以做的人之中做得最少的一位，每多做一次扣多少分。0＝不扣分。數字愈大愈平均；上限 450 分，不會勝過準硬規則。',
      editable: 'TRUE'
    },
    {
      // 第一百一十九輪批次 AB 組：平均分配顧及之後還有沒有機會
      key: CONFIG_KEYS.SCORE_POST_SCARCITY, type: CONFIG_TYPES.INT, group: 'SCORE',
      defaultValue: String(SCORE_DEFAULTS.POST_SCARCITY),
      description: 'SOFT_POST_SPREAD 的一部分（主席、當值）：這一季未做過該崗位的人，之後可以做的主日愈少，愈早排他，'
        + '避免有人整季 0 次而有人做兩次。加分＝這個數字 ÷（1＋之後仍然可以做的主日數）。0＝不用；上限 450 分；SCORE_POST_SPREAD＝0 時亦不生效。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SCORE_TIE_EPSILON, type: CONFIG_TYPES.DEC, group: 'SCORE',
      defaultValue: String(DEFAULTS.SCORE_TIE_EPSILON),
      description: '候選人分數相差多少以內視為「同分」，令 RANDOM_SEED 的隨機決勝真正生效。'
        + '⚠️ 預設 0＝完全不啟用，排表行為與加入這個設定之前逐格一致。'
        + '改成非零值之前，請先用「查看 ▸ 試算不同 epsilon 的效果（唯讀）」在真實資料上比較。',
      editable: 'TRUE'
    },
    // ---- SOFT_METRIC（軟規則實測量度工具的判斷門檻）----
    {
      key: CONFIG_KEYS.SOFT_METRIC_RATIO_TOLERANCE, type: CONFIG_TYPES.DEC, group: 'SOFT_METRIC',
      defaultValue: String(DEFAULTS.SOFT_METRIC_RATIO_TOLERANCE),
      description: '「軟規則實測量度」判斷比例型指標（主席兼報告％、報告連續兩週％）'
        + '偏離歷史基準多少才算不正常。0.05＝相差 5 個百分點以內算正常。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SOFT_METRIC_COUNT_TOLERANCE_RATIO, type: CONFIG_TYPES.DEC, group: 'SOFT_METRIC',
      defaultValue: String(DEFAULTS.SOFT_METRIC_COUNT_TOLERANCE_RATIO),
      description: '「軟規則實測量度」判斷次數型指標（總用人數、平均次數、最高次數）的容差比例。'
        + '0.2＝跟歷史基準相差 20% 以內算正常。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.SOFT_METRIC_POST_USAGE_MIN_RATIO, type: CONFIG_TYPES.DEC, group: 'SOFT_METRIC',
      defaultValue: String(DEFAULTS.SOFT_METRIC_POST_USAGE_MIN_RATIO),
      description: '「軟規則實測量度」判斷某崗位人手是否過度集中：實際動用人數 ÷ 合資格人數'
        + '低於這個比例就標為偏低。0.5＝合資格的人整季有一半以上從未被派到就提示。',
      editable: 'TRUE'
    },
    // ---- 第一百零二輪批次 OA 組：寄出／公開職事表共用版面 ----
    {
      key: CONFIG_KEYS.ROSTER_OUTPUT_TITLE_PATTERN, type: CONFIG_TYPES.STR, group: 'PUBLIC',
      defaultValue: '粵語堂 {Year} 年 {StartMonth}-{EndMonth} 月職事表',
      description: '寄出／公開職事表（公開連結、整季 PDF、個人 PDF、紙本）的標題，支援 {Year}、{StartMonth}、{EndMonth}、{QuarterID}。第一個空格前的字（「粵語堂」）用較粗的字型。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ROSTER_OUTPUT_FOOTER_TC, type: CONFIG_TYPES.STR, group: 'PUBLIC',
      defaultValue: '* 若有任何疑問，請與{ContactName}聯絡。',
      description: '寄出／公開職事表表格下面的一行，{ContactName}＝ROSTER_CONTACT_TC。留空＝不寫這一行。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ROSTER_OUTPUT_SHOW_COUNTS, type: CONFIG_TYPES.BOOL, group: 'PUBLIC',
      defaultValue: 'TRUE',
      description: '寄出／公開職事表要不要有第 2 頁「本季服侍次數」（公開連結檔是第二張工作表「服侍次數」）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ROSTER_OUTPUT_HIGHLIGHT_STYLE, type: CONFIG_TYPES.STR, group: 'PUBLIC',
      defaultValue: 'BOLD,#C00000,BORDER',
      description: '個人 PDF 標示那個人的格的方法（逗號分隔）：BOLD＝粗體、#RRGGBB＝字色、BORDER＝粗框、BG:#RRGGBB＝底色。不建議用黃色底（黃色代表「未有人」）。',
      editable: 'TRUE'
    },
    // ---- PUBLIC（第十一輪批次階段 A：一季一條固定連結）----
    {
      key: CONFIG_KEYS.PUBLIC_ROSTER_FILE_NAME_PATTERN, type: CONFIG_TYPES.STR, group: 'PUBLIC',
      defaultValue: DEFAULTS.PUBLIC_ROSTER_FILE_NAME_PATTERN,
      description: '公開試算表檔案的命名樣板，支援 {QuarterID}。只影響「發佈公開職事表」'
        + '第一次建立檔案時的名稱，之後覆寫不會改檔名。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.PUBLIC_ROSTER_DATE_FORMAT, type: CONFIG_TYPES.STR, group: 'PUBLIC',
      defaultValue: DEFAULTS.PUBLIC_ROSTER_DATE_FORMAT,
      description: '公開／個人頁面日期欄的顯示格式，支援 {M}（月）與 {d}（日）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.PUBLIC_ROSTER_BLANK_NOTE, type: CONFIG_TYPES.STR, group: 'PUBLIC',
      defaultValue: DEFAULTS.PUBLIC_ROSTER_BLANK_NOTE,
      description: '公開／個人頁面代替「EmptyDisplay=BLANK」崗位空白格的通用說明文字'
        + '（例如獻花、翻譯）。留空則維持顯示空白。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.WEBAPP_VOLUNTEER_URL, type: CONFIG_TYPES.STR, group: 'WEBAPP',
      defaultValue: '',
      description: '事奉人員個人專屬連結那一個部署的 /exec 網址。部署完之後貼一次。留空的話，寄出的信不會有個人專屬連結（幹事只會收到一個「有 N 位沒有個人連結」的提示）。不靠程式自己去問，是因為這個專案有兩個部署，程式問到的可能是另一個。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.MAIL_REDIRECT_ALL_TO, type: CONFIG_TYPES.STR, group: 'MAIL',
      defaultValue: '',
      description: '【測試用，上線前一定要清空】填一個電郵地址，之後每一封信都會改寄到那個地址，不論 DRY_RUN 是甚麼。要填多於一個地址（例如你和另一位同工一併查看）就用逗號、分號、頓號或者換行分開，例如「a@example.invalid, b@example.invalid」。每一個地址都要是正確格式，有一個打錯就整批不寄——不會「先寄可以寄的那幾個」。主旨會加上「[原收件人：XXX]」，內文頂部會有一段紅色橫幅。用途：把 DRY_RUN 改成 FALSE 之後真正走完整條寄信路（真的產生附件、真的收到信），而不會有任何一封寄到事奉人員手上。留空＝正常寄給收件人本人。',
      editable: 'TRUE'
    },
    // ---- ICS（第十一輪批次階段 C：日曆檔）----
    {
      key: CONFIG_KEYS.ICS_SERVICE_START_TIME, type: CONFIG_TYPES.STR, group: 'ICS',
      defaultValue: DEFAULTS.ICS_SERVICE_START_TIME,
      description: '崇拜預設開始時間（HH:mm，24 小時制）。個別崗位的提早到場時間見 Posts 的 '
        + 'EarlyArrivalMinutes 欄，不在這裏設定。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ICS_SERVICE_END_TIME, type: CONFIG_TYPES.STR, group: 'ICS',
      defaultValue: DEFAULTS.ICS_SERVICE_END_TIME,
      description: '崇拜預設結束時間（HH:mm，24 小時制），日曆事件的結束時間一律用這個'
        + '（提早到場只影響開始時間，不影響結束時間）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.V0_PROTECT, type: CONFIG_TYPES.BOOL, group: 'GENERATOR',
      defaultValue: 'FALSE',
      description: '多次生成選最佳結果後，是否自動為 v0 加上保護（只留 SCRIPT_ACCOUNT_EMAIL 可編輯）。',
      editable: 'TRUE'
    },
    // ---- FINETUNE / MULTIRUN ----
    {
      key: CONFIG_KEYS.FINETUNE_MAX_MOVES, type: CONFIG_TYPES.INT, group: 'FINETUNE',
      defaultValue: String(DEFAULTS.FINETUNE_MAX_MOVES),
      description: '「檢查改動」一次最多提出幾項最小改動建議。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.WARN_ON_SEMI_HARD_BREAK, type: CONFIG_TYPES.BOOL, group: 'FINETUNE',
      defaultValue: 'TRUE',
      description: '「檢查改動」／「套用修改申報」重新執行規則檢查時，SEMI_HARD 級別的違反是否'
        + '要回報。TRUE（預設，維持原行為）＝回報；FALSE＝只回報 HARD，不理會 SEMI_HARD'
        + '（HARD 一律回報，不受這個開關影響）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.MULTIRUN_ATTEMPTS, type: CONFIG_TYPES.INT, group: 'MULTIRUN',
      defaultValue: String(DEFAULTS.MULTIRUN_ATTEMPTS),
      description: '「生成職事表」／「多次生成比較」預設嘗試幾次、選最貼近歷史基準的一份。',
      editable: 'TRUE'
    },
    // ---- WEBAPP ----
    {
      key: CONFIG_KEYS.WEBAPP_ENABLED, type: CONFIG_TYPES.BOOL, group: 'WEBAPP',
      defaultValue: 'FALSE',
      description: '追加階段 AV：Web UI 總開關。FALSE（預設）＝即使已經 deploy 成 Web App，'
        + 'doGet() 與全部 api* 函式一律拒絕運作，只回傳說明頁。要啟用 Web UI，'
        + '必須先確定 appsscript.json 的 webapp 存取權限設定正確，再把這格改成 TRUE。'
        + '不確定就保持 FALSE。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.WEBAPP_ALLOWED_EMAILS, type: CONFIG_TYPES.LIST, group: 'WEBAPP',
      defaultValue: '',
      description: '追加階段 AV：可以使用 Web UI 的電郵白名單（逗號分隔）。名單上的人可以修改。留空時只允許'
        + 'SCRIPT_ACCOUNT_EMAIL 那一個人——空白代表「只有預設那一位」，不是「任何人」。'
        + '這是 appsscript.json 部署權限之外的第二道防線，即使部署設定日後被改鬆'
        + '（例如誤設成任何人皆可存取），這一關仍然會擋住不在名單內的人。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.WEBAPP_VIEWER_EMAILS, type: CONFIG_TYPES.LIST, group: 'WEBAPP',
      defaultValue: '',
      description: '只可以查看幹事介面的人。名單上的人可以打開所有畫面，但不可以儲存、生成、寄出或改動任何資料。'
        + '可以修改的人填在 WEBAPP_ALLOWED_EMAILS。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.WEBAPP_SHOW_LOAD_TIMINGS, type: CONFIG_TYPES.BOOL, group: 'WEBAPP',
      defaultValue: 'TRUE',
      description: '幹事介面頁底是否顯示「載入 X 秒（權限、季度、狀態卡、主流程、出席系統同步、再載入）」。只是顯示，不影響任何功能；'
        + '沒有這一行時照 TRUE 處理。',
      editable: 'TRUE'
    },
    {
      // 第一百一十五輪批次 WC 組
      key: CONFIG_KEYS.WEBAPP_LOAD_TIMEOUT_SECONDS, type: CONFIG_TYPES.INT, group: 'WEBAPP',
      defaultValue: String(DEFAULTS.WEBAPP_LOAD_TIMEOUT_SECONDS),
      description: '幹事介面載入時，每一個只讀的伺服器呼叫最多等幾秒（預設 150）。超過 ⇒ 那一部分寫「載入太久」並有〔再試一次〕，'
        + '已載入的部分照樣可以用。只影響唯讀的載入，不影響儲存、寄出等會寫入的動作。',
      editable: 'TRUE'
    },
    {
      // 第一百一十七輪批次 YB 組
      key: CONFIG_KEYS.WEBAPP_DASHBOARD_PARALLEL, type: CONFIG_TYPES.BOOL, group: 'WEBAPP',
      defaultValue: 'TRUE',
      description: '幹事介面的狀態卡分成兩個同時進行的讀取（較快）。兩部分都回來、核對一致才一次過顯示，畫面內容與一個讀取時相同。'
        + 'FALSE ⇒ 照舊只用一個讀取（較慢，作為退路）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.WEBAPP_DEFAULT_QUARTER, type: CONFIG_TYPES.STR, group: 'WEBAPP',
      defaultValue: '',
      description: '幹事介面打開時預設顯示的季度（例如 2027T1）。留空（或者填的季度不存在）＝開始日在今日之後、最早的一季（下一季）；'
        + '沒有就顯示包含今日的那一季；再沒有就顯示選單第一個。網址有 quarter 時照網址。',
      editable: 'TRUE'
    },
    // 第一百二十六輪批次 HA 組：AI 助手自動收件
    {
      key: CONFIG_KEYS.CHAT_INBOX_MODE, type: CONFIG_TYPES.ENUM, group: 'WEBAPP',
      defaultValue: DEFAULTS.CHAT_INBOX_MODE,
      description: 'AI 助手自動收件：OFF（預設）＝不會自己檢查；FILES＝定時讀取「職事表交收」資料夾內的新檔案並執行。'
        + '請在幹事介面「進階與診斷」〔AI 助手自動收件〕開啟或關閉，不用在這裏改。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.CHAT_INBOX_FOLDER_ID, type: CONFIG_TYPES.STR, group: 'WEBAPP',
      defaultValue: DEFAULTS.CHAT_INBOX_FOLDER_ID,
      description: '自動收件的交收資料夾 ID。按〔建立交收資料夾〕會自動填上；不可以填主試算表所在的資料夾，亦不可以在共用雲端硬碟內。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.CHAT_INBOX_FILE_PREFIX, type: CONFIG_TYPES.STR, group: 'WEBAPP',
      defaultValue: DEFAULTS.CHAT_INBOX_FILE_PREFIX,
      description: '自動收件只處理檔名以這幾個字開頭的 Google 文件或純文字檔（預設「職事表指令」）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.CHAT_INBOX_LOOKBACK_HOURS, type: CONFIG_TYPES.INT, group: 'WEBAPP',
      defaultValue: String(DEFAULTS.CHAT_INBOX_LOOKBACK_HOURS),
      description: '自動收件只處理最近多少小時內建立的檔案（預設 48）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.CHAT_INBOX_INTERVAL_MINUTES, type: CONFIG_TYPES.INT, group: 'WEBAPP',
      defaultValue: String(DEFAULTS.CHAT_INBOX_INTERVAL_MINUTES),
      description: '自動收件每隔多少分鐘檢查一次，只可以是 1、5、10、15 或 30（預設 5）。改了之後要在〔AI 助手自動收件〕關閉再開啟才生效。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.PREASSIGN_POST_IDS, type: CONFIG_TYPES.LIST, group: 'WEBAPP',
      defaultValue: 'WORSHIP,PIANO',
      description: '開季前準備〔預先安排領詩、司琴〕可以預先安排的崗位（PostID，逗號分隔）。'
        + '填的人生成時直接放入職事表，系統排其他崗位時會避開他們同日的其他崗位。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.PRESEASON_CHANGE_NOTIFY, type: CONFIG_TYPES.BOOL, group: 'WEBAPP',
      defaultValue: 'TRUE',
      description: '已有版本、未到季初的季度，開季前資料（名單、偏好、不能服侍、合堂、預先安排、身分、規則等）'
        + '在最新版本之後有改動時，每日自動檢查寄一封電郵通知幹事。沒有這一行時照 TRUE。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.NAME_HONORIFIC_SUFFIXES, type: CONFIG_TYPES.LIST, group: 'WEBAPP',
      defaultValue: '姊妹,弟兄,傳道,牧師,師母,執事,長老',
      description: '人手貼名字（儲存並套用名單、匯入、名字配對）時，名字找不到就去掉結尾的這些尊稱再找一次（逗號分隔）。'
        + '名單上本身包含尊稱的名字照舊以完全相同優先。沒有這一行時用預設值。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ROSTER_CONTACT_TC, type: CONFIG_TYPES.STR, group: 'MAIL',
      defaultValue: '幹事',
      description: '電郵範本的 {ContactName}：有修改要聯絡的人的稱呼（例如「某某幹事」）。留空＝「幹事」。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ADMIN_NOTIFY_NO_EMAIL, type: CONFIG_TYPES.BOOL, group: 'MAIL',
      defaultValue: 'FALSE',
      description: '寄出之後有人沒有電郵時，寄一封「沒有電郵名單」通知給幹事（MAIL_ADMIN_NOTIFY）。FALSE（預設）＝不寄，只寫 AuditLog。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ADMIN_NOTIFY_STAGE_REMINDERS, type: CONFIG_TYPES.BOOL, group: 'MAIL',
      defaultValue: 'FALSE',
      description: '每日檢查發現季度停在同一階段太久、還沒有生成初稿、特殊主日日期未確認或接近正式發出日期時，寄「階段提醒」給幹事。FALSE（預設）＝不寄，只寫 AuditLog。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.ROLLOUT_AUDIENCE, type: CONFIG_TYPES.ENUM, group: 'WEBAPP',
      defaultValue: 'LEADERS',
      description: '第一階段開放範圍：LEADERS（預設）＝申報不能服侍的日子及申報連結只開放給現任堂委、執事及幹事；ALL＝全部事奉人員。',
      editable: 'TRUE'
    },
    // ---- HWCAS（會友系統同步，全部選填——留空只是代表這個同步功能還沒設定）----
    {
      key: CONFIG_KEYS.HWCAS_SPREADSHEET_ID, type: CONFIG_TYPES.STR, group: 'HWCAS',
      defaultValue: '',
      description: 'HWCAS 會友資料試算表的 ID。留空代表尚未設定，執行「從 HWCAS 取電郵」會報錯。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.HWCAS_MEMBERS_SHEET, type: CONFIG_TYPES.STR, group: 'HWCAS',
      defaultValue: DEFAULTS.HWCAS_MEMBERS_SHEET,
      description: 'HWCAS 試算表中會友名冊所在的工作表名稱。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.HWCAS_READ_COLUMNS, type: CONFIG_TYPES.LIST, group: 'HWCAS',
      defaultValue: '',
      description: '唯讀讀取 HWCAS 時只逐欄讀取的欄位清單（逗號分隔）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.HWCAS_COL_NAME, type: CONFIG_TYPES.LIST, group: 'HWCAS',
      defaultValue: '',
      description: 'HWCAS 姓名欄對應的欄名（可多個，逗號分隔）。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.HWCAS_COL_EMAIL, type: CONFIG_TYPES.STR, group: 'HWCAS',
      defaultValue: '',
      description: 'HWCAS 電郵欄對應的欄名。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.HWCAS_COL_MEMBER_NO, type: CONFIG_TYPES.STR, group: 'HWCAS',
      defaultValue: '',
      description: 'HWCAS 會眾編號欄對應的欄名。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.HWCAS_COL_LAST_ATTENDANCE, type: CONFIG_TYPES.STR, group: 'HWCAS',
      defaultValue: '',
      description: 'HWCAS 最後出席欄對應的欄名。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.HWCAS_COL_MEETING_POINT, type: CONFIG_TYPES.STR, group: 'HWCAS',
      defaultValue: '',
      description: 'HWCAS 聚會點欄對應的欄名。',
      editable: 'TRUE'
    },
    {
      key: CONFIG_KEYS.HWCAS_CONGREGATION_PREFIXES, type: CONFIG_TYPES.LIST, group: 'HWCAS',
      defaultValue: '',
      description: '會眾編號前綴對照（格式「前綴:堂會:身分」，逗號分隔多項）；留空時'
        + '退回程式內建的 HWCAS_CONGREGATION_PREFIX_DEFAULT。',
      editable: 'TRUE'
    }
  ];
}

/**
 * 已知「CONFIG_KEYS 有登記、但這份補建清單刻意沒收錄」的 Key 與原因，
 * 供 checkConfigKeyRegistryGaps_() 判斷一個落差是「刻意排除、已知」還是「意外遺漏」。
 * 只收錄「目前完全沒有任何程式碼實際讀取」的 Key——不是本次 bug 的範圍
 * （bug 的定義是「程式碼用到但沒有登記」），列出來只是讓你知道它們存在。
 *
 * 追加階段 T：原本這裡列的 5 個「假設定」逐一查證過——
 * `ATTACH_FORMAT`／`HWCAS_SYNC_MODE`／`MAIL_SKIP_NO_EMAIL_ACTION` 確認沒有對應的
 * 程式邏輯可以接上，已從 CONFIG_KEYS 移除（幹事會自行刪除 Config 工作表對應的行）；
 * `RESEND_ONLY_CHANGED`／`WARN_ON_SEMI_HARD_BREAK` 找到明確對應的硬編碼位置，
 * 已接上（見 Mailer.gs 的 deliverOne_()、FineTune.gs 的 buildFineTuneContext_()），
 * 現在有程式碼實際讀取，已移到 getConfigKeySeeds_()，不再算「未使用」。
 * @returns {Object.<string, string>} {Key: 原因}
 */
function getConfigKeyKnownUnusedKeys_() {
  return {};
}

/**
 * 自我檢查：比對 CONFIG_KEYS 的完整登記清單與 getConfigKeySeeds_() 實際涵蓋的範圍，
 * 找出任何「CONFIG_KEYS 有、補建清單沒有」的落差，分成「已知且無害」（見
 * getConfigKeyKnownUnusedKeys_()）與「未預期」兩類。「未預期」代表日後又發生了
 * 跟 GRID_PENDING_FILL_COLOR 同一種疏漏——新增了 Config Key 但忘記把它加進
 * getConfigKeySeeds_()。這個檢查不需要真的去解析程式碼原始碼（Apps Script 環境
 * 沒有簡單的方法讀自己的原始碼），改用 CONFIG_KEYS 本身當作「程式碼用到的 Key」的
 * 可靠代理——目前逐一核對過，CONFIG_KEYS 之外沒有任何 getConfig_() 呼叫用到別的
 * Key 名稱，所以只要日後新 Key 都照專案慣例先加進 CONFIG_KEYS，這個檢查就抓得到。
 * @returns {{unexpectedGaps: string[], knownGaps: Object[]}}
 *   unexpectedGaps 為需要留意的 Key 名稱；knownGaps 每項為 {key, reason}
 */
function checkConfigKeyRegistryGaps_() {
  const seeded = {};
  getConfigKeySeeds_().forEach(function (s) { seeded[s.key] = true; });
  const knownUnused = getConfigKeyKnownUnusedKeys_();

  const unexpectedGaps = [];
  const knownGaps = [];
  Object.keys(CONFIG_KEYS).forEach(function (name) {
    const key = CONFIG_KEYS[name];
    if (seeded[key]) return;
    if (knownUnused[key]) {
      knownGaps.push({ key: key, reason: knownUnused[key] });
    } else {
      unexpectedGaps.push(key);
    }
  });
  return { unexpectedGaps: unexpectedGaps, knownGaps: knownGaps };
}

/**
 * 檢查 Config 工作表目前缺少哪些程式碼會用到的 Key（只讀，不寫入），
 * 同時附上 checkConfigKeyRegistryGaps_() 的自我檢查結果，以及反方向的檢查：
 * 工作表上有、但 CONFIG_KEYS 完全沒有登記的 Key（extraInSheet）——
 * 追加階段 J 新增，用途是日後從 CONFIG_KEYS 移除一個 Key 時（例如這次的
 * ATTACH_FORMAT／HWCAS_SYNC_MODE／MAIL_SKIP_NO_EMAIL_ACTION），工作表上
 * 對應的行不會自動消失，這裡會主動點名，提醒你去手動刪除那一行，
 * 而不是要你自己回想「上次是不是有 Key 被移除了」。
 * @returns {{missing: Object[], registryGaps: {unexpectedGaps: string[], knownGaps: Object[]},
 *   extraInSheet: string[]}}
 *   missing 為缺少的 Key 定義清單（getConfigKeySeeds_() 的子集）；
 *   extraInSheet 為工作表有、CONFIG_KEYS 沒有登記的 Key 名稱清單
 */
function planConfigKeySeed_() {
  const existingKeys = {};
  readSheet_(SHEETS.CONFIG).forEach(function (row) {
    const key = row[COLUMNS.CONFIG.KEY];
    if (key) existingKeys[String(key)] = true;
  });
  const registeredKeys = {};
  Object.keys(CONFIG_KEYS).forEach(function (name) { registeredKeys[CONFIG_KEYS[name]] = true; });
  const extraInSheet = Object.keys(existingKeys).filter(function (key) { return !registeredKeys[key]; }).sort();

  return {
    missing: getConfigKeySeeds_().filter(function (s) { return !existingKeys[s.key]; }),
    registryGaps: checkConfigKeyRegistryGaps_(),
    extraInSheet: extraInSheet
  };
}

/**
 * 追加階段 P：逐行核對 Config 工作表的實際內容，只讀不寫，供「檢查 Config 行數
 * （唯讀）」使用。跟 planConfigKeySeed_() 的差異：那邊用 readSheet_()（會靜靜略過
 * 整行全空的列，也不記錄列號，且用物件當 Set 判斷 Key 存不存在時，同一個 Key
 * 出現兩次會被合併成一次、完全看不出來），這裡改用 getRange().getValues() 逐格
 * 讀取、自己保留列號，才有辦法回報「哪一列是空白」「哪個 Key 重複、重複在哪幾列」
 * 這種 planConfigKeySeed_() 天生看不到的資訊。
 * @returns {{totalDataRows: number, keyedRowCount: number, blankKeyRows: number[],
 *   duplicateKeys: Object.<string, number[]>, distinctKeyCount: number,
 *   extraInSheet: string[], missingFromSheet: string[]}}
 *   totalDataRows 為第 3 行起的資料列總數；blankKeyRows 為 Key 欄空白的列號；
 *   duplicateKeys 為 {Key: 出現的列號陣列}，只列出現 2 次以上的 Key；
 *   extraInSheet／missingFromSheet 為工作表與 CONFIG_KEYS 兩邊互相沒有的 Key
 */
function planConfigRowAudit_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.CONFIG);
  if (!sheet) throw new Error('找不到工作表: ' + SHEETS.CONFIG);

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  const totalDataRows = Math.max(0, lastRow - 2);

  const headers = lastCol > 0 ? sheet.getRange(2, 1, 1, lastCol).getValues()[0] : [];
  const keyCol = headers.indexOf(COLUMNS.CONFIG.KEY);
  if (keyCol === -1) throw new Error('Config 工作表缺少 Key 欄（第 2 行標題列找不到 "' + COLUMNS.CONFIG.KEY + '"）');

  const values = totalDataRows > 0 ? sheet.getRange(3, 1, totalDataRows, lastCol).getValues() : [];
  const rowsByKey = {};
  const blankKeyRows = [];

  values.forEach(function (row, i) {
    const sheetRow = i + 3;
    const key = String(row[keyCol] || '').trim();
    if (!key) {
      blankKeyRows.push(sheetRow);
      return;
    }
    if (!rowsByKey[key]) rowsByKey[key] = [];
    rowsByKey[key].push(sheetRow);
  });

  const duplicateKeys = {};
  Object.keys(rowsByKey).forEach(function (key) {
    if (rowsByKey[key].length > 1) duplicateKeys[key] = rowsByKey[key];
  });

  const registeredKeys = {};
  Object.keys(CONFIG_KEYS).forEach(function (name) { registeredKeys[CONFIG_KEYS[name]] = true; });
  const sheetKeys = Object.keys(rowsByKey);
  const extraInSheet = sheetKeys.filter(function (key) { return !registeredKeys[key]; }).sort();
  const missingFromSheet = Object.keys(registeredKeys).filter(function (key) { return !rowsByKey[key]; }).sort();

  return {
    totalDataRows: totalDataRows,
    keyedRowCount: totalDataRows - blankKeyRows.length,
    blankKeyRows: blankKeyRows,
    duplicateKeys: duplicateKeys,
    distinctKeyCount: sheetKeys.length,
    extraInSheet: extraInSheet,
    missingFromSheet: missingFromSheet
  };
}

/**
 * 把缺少的 Key 定義寫入 Config（附加在現有資料之後）。
 * 只新增，絕不覆寫或改動任何既有行；呼叫前應先用 planConfigKeySeed_() 確認清單。
 * @param {Object[]} missing 要新增的 Key 定義清單
 * @returns {number} 實際寫入的行數
 */
function seedConfigKeys_(missing) {
  if (missing.length === 0) return 0;
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.CONFIG);
  if (!sheet) throw new Error('找不到工作表: ' + SHEETS.CONFIG);

  const headers = sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0];
  const C = COLUMNS.CONFIG;
  const now = nowTimestamp_();
  const actor = Session.getActiveUser().getEmail();

  const rows = missing.map(function (s) {
    const record = {};
    record[C.KEY] = s.key;
    record[C.VALUE] = s.defaultValue;
    record[C.TYPE] = s.type;
    record[C.GROUP] = s.group;
    record[C.DEFAULT] = s.defaultValue;
    record[C.DESCRIPTION] = s.description;
    record[C.EDITABLE] = s.editable;
    record[C.UPDATED_AT] = now;
    record[C.UPDATED_BY] = actor;
    return headers.map(function (h) { return record[h] === undefined ? '' : record[h]; });
  });

  const targetRow = sheet.getLastRow() + 1;
  sheet.getRange(targetRow, 1, rows.length, headers.length).setValues(rows);
  applyTimestampFormat_(sheet, headers, [C.UPDATED_AT], targetRow, rows.length);
  return rows.length;
}
