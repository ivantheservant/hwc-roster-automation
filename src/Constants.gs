/**
 * 集中管理所有工作表名稱與欄位名稱常數，避免字串寫死在多個檔案中。
 * 修改試算表欄位時只需更新此處。
 */

const SHEETS = {
  CONFIG: 'Config',
  POSTS: 'Posts',
  NAME_MAPPING: 'NameMapping',
  NAME_ALIAS: 'NameAlias',
  ELIGIBILITY: 'Eligibility',
  SERVICE_DATES: 'ServiceDates',
  SPECIAL_SUNDAYS: 'SpecialSundays',
  UNAVAILABLE: 'Unavailable',
  RULE_SETTINGS: 'RuleSettings',
  QUARTERS: 'Quarters',
  ROSTER_VERSIONS: 'RosterVersions',
  ROSTER_ASSIGNMENTS: 'RosterAssignments',
  EMAIL_RECIPIENTS: 'EmailRecipients',
  EMAIL_TEMPLATES: 'EmailTemplates',
  SEND_LOG: 'SendLog',
  FINE_TUNE_PROPOSALS: 'FineTuneProposals',
  AUDIT_LOG: 'AuditLog',
  NAME_MAPPING_DRAFT: 'NameMapping_Draft',
  SELF_TEST_RESULT: 'SelfTest_Result',
  TUNE_RESULT: 'Tune_Result',
  MULTIRUN_RESULT: 'MultiRun_Result',
  REQUESTS: 'Requests',
  DIAGNOSTICS: 'Diagnostics',
  // 第三十二輪批次階段 B：全季流程演練嘅跨段狀態。
  // ⚠️ 用工作表唔用 `PropertiesService`——connector 讀唔到 Properties，
  // 而演練狀態正正係開發時每一輪都要讀得到嗰樣嘢。
  REHEARSAL_STATE: 'RehearsalState',
  // 階段 B（Opus 深度輪）新增：歸檔用的封存表。封存是**搬移不是刪除**——
  // 原始列完整搬到這兩張表，隨時可以人手查閱或搬回去。見 Archive.gs。
  SEND_LOG_ARCHIVE: 'SendLog_Archive',
  ROSTER_ASSIGNMENTS_ARCHIVE: 'RosterAssignments_Archive',
  // 第十一輪批次階段 A：一季一條固定連結。每個季度對應一個**獨立公開試算表
  // 檔案**（不是主試算表裡的分頁），檔案 ID／網址／發佈紀錄記在這張表。
  // 見 PublicRoster.gs 的檔頭說明。
  PUBLIC_LINKS: 'PublicLinks',
  // 第十六輪批次階段 A：教會身分名單（堂委／執事）與個人崗位排除。
  // 兩張表都是**可選的**——不存在時 readRolesSafe_()／readPersonPostExclusionsSafe_()
  // 回傳空陣列，全部相關規則自動失效，舊環境完全不受影響。見 Roles.gs 檔頭。
  ROLES: 'Roles',
  PERSON_POST_EXCLUSIONS: 'PersonPostExclusions',
  // 第七十五輪批次 CE／CF 組：幹事喺〔檢查我的改動〕／〔儲存〕逐格做嘅決定
  //（「保留我的安排，系統不要調整」／「這一季臨時幫手，不加入名單」）。第一次勾選時自動建立。
  CELL_DECISIONS: 'CellDecisions',
  // 第二十六輪批次階段 C：排表偏好（某人 × 某崗位 → 比平均多／少 N 次）。
  PERSON_POST_WEIGHT: 'PersonPostWeight',
  // 第九十八輪批次 YA 組：開季前預先安排（領詩、司琴；第一次儲存時自動建立）
  PRE_ASSIGNMENTS: 'PreAssignments',
  // 第九十八輪批次 YB 組：開季前資料基準（每個版本建立時的內容摘要；第一次用時自動建立）
  PRESEASON_BASELINES: 'PreseasonBaselines',
  // 第九十輪批次 QC 組：事奉人員在個人專屬連結申報不能服侍（幹事確認後才寫 Unavailable）。第一次提交時自動建立。
  UNAVAILABLE_SUBMISSIONS: 'UnavailableSubmissions',
  // 第一百零五輪批次 RB 組：事奉人員在個人專屬連結按〔我這一季沒有不能服侍的日子〕（一人一季一行；第一次使用時自動建立）
  UNAVAILABLE_REPLIES: 'UnavailableReplies',
  // 第一百零九輪批次 SD 組：誰收過這一季的申報連結／提醒（只記 PersonID、季度、日期、人手／自動、結果，不記電郵）
  UNAVAILABLE_INVITE_LOG: 'UnavailableInviteLog',
  // 第一百一十四輪批次 UE 組：每週事奉提醒逐人紀錄（季度、主日、PersonID、寄出日期、結果；不記電郵）。第一次寄出時自動建立
  WEEKLY_REMINDER_LOG: 'WeeklyReminderLog',
  // 第一百零五輪批次 RD 組：影音組合（每月一起服侍一次；組合週以外不做這組的崗位）——第一次使用時自動建立
  POST_TEAMS: 'PostTeams',
  // 第一百零五輪批次 RD 組：協唱（某人領詩的主日，他的協唱不擔任其他崗位）——協唱不在職事表顯示
  WORSHIP_BACKING_SINGERS: 'WorshipBackingSingers',
  // 第一百二十三輪批次 EB 組：〔貼上指令〕逐行紀錄（結果、改動之前的值；還原及現況要用）——第一次執行時自動建立
  CHAT_COMMAND_LOG: 'ChatCommandLog',
  // 第一百二十六輪批次 HA 組：自動收件——每個檔案、每一批的處理狀態（第一次處理檔案時自動建立）
  CHAT_INBOX_LOG: 'ChatInboxLog'
};

/**
 * 階段 B（Opus 深度輪）：封存時一定要保留、不可搬走的「最近幾多個季度」。
 *
 * 為什麼一定要保留最近的季度，不可以只看「季度已結束」：
 * `readPriorWeeks_()`（Generator.gs）在生成新一季時，會讀取**季度開始日之前**
 * 最後 CARRY_OVER_WEEKS 個主日的派工紀錄，用來判斷跨季界的「連續兩週同一人」。
 * 如果把緊接的上一季封存走，新一季第一週就會失去比對基準，可能排出「上季
 * 最後一週同一人、今季第一週又是他」而系統不知道。
 *
 * 預設 2＝「目前正在處理的一季」＋「它前面那一季」。CARRY_OVER_WEEKS 通常是
 * 1–2 週，一整季（約 13 週）遠遠覆蓋得到；planArchive_() 另外會檢查
 * CARRY_OVER_WEEKS 有沒有大到連保留的季度都不夠，不夠會明確警告。
 */
const ARCHIVE_KEEP_RECENT_QUARTERS = 2;

/** 執行封存時要逐字輸入的確認文字，沿用「確認重設」「確認清理」的既有慣例。 */
const ARCHIVE_CONFIRM_TEXT = '確認封存';

/**
 * 階段 B（Opus 深度輪）：「🩺 全面體檢」提示「建議規劃封存」的行數門檻。
 *
 * 這幾張表只增不減、readSheet_() 每次整表讀取（見 docs/系統範圍稽核.md 第六輪
 * 階段 D 的規模評估）。門檻的用途只是**提早提醒**，不是「超過就會壞」——
 * 現時真實資料約 762 行 SendLog，離門檻還很遠。
 */
const ARCHIVE_SIZE_HINT_ROWS = {
  SEND_LOG: 5000,
  ROSTER_ASSIGNMENTS: 10000,
  AUDIT_LOG: 10000
};

/**
 * 多次生成揀最好的時間預算（毫秒）。
 * Apps Script 上限為 6 分鐘，這裡只用 3 分鐘，其餘留給建表、寫長表與登記版本。
 */
const MULTIRUN_TIME_BUDGET_MS = 180000;

/**
 * 階段 A（Opus 深度輪）新增：generateBest_() 用來偵測「換 seed 到底有沒有令
 * 結果不同」的探測次數。
 *
 * 背景：generateBest_() 的設計是「用多個不同的 seed 各生成一份，再揀最貼近
 * 歷史基準的一份」，但 seed 唯一的用途是 pickPerson_() 裡的 `tieBreak`，
 * 而 tieBreak 只在**兩位候選人的 score 與 selectionScore 完全相等**時才會被
 * 拿來比較（見 compareCandidates_()）。selectionScore 是連續浮點數，實務上
 * 極少完全相等——用假資料實測 30 個不同 seed，30 份職事表逐格完全一樣。
 * 換言之在這種資料下，跑 20 次等於把同一份表算 20 次，白花 20 倍時間
 * （而且這是步驟 1 最耗時的部分，時間預算 3 分鐘）。
 *
 * 這個常數控制「先試幾次來判斷 seed 有沒有影響」：頭 N 次如果產生完全相同的
 * 職事表，就當作這份資料下 seed 無效、提早停止。**這個提早停止不會改變輸出**
 * ——isBetterCandidate_() 用嚴格小於（`deviation < best.deviation`）比較，
 * 一份與已有候選完全相同的職事表 deviation 必然相等、不可能勝出，所以略過
 * 它們之後選出的「最佳」跟跑足全部次數是同一份。
 *
 * 刻意做成「用實際結果判斷」而不是寫死跳過：真實資料如果真的出現同分候選人，
 * 換 seed 就會產生不同結果，這時偵測不成立、會照樣跑足設定的次數。
 */
const MULTIRUN_SEED_PROBE_ATTEMPTS = 3;

/** 參數掃描要試的組合，以及分批執行的設定。 */
/**
 * 參數掃描要試嘅值。
 *
 * ## ⚠️ 第十八輪批次階段 B：`CHAIR_DUAL_BONUS` 舊值 `[30,45,60,75]` 全部落喺飽和區
 *
 * 現象：12 組掃描結果入面，同一個 `WEIGHT_HISTORICAL` 之下，
 * `CHAIR_DUAL_BONUS` 由 30 加到 75，六項指標**四位小數完全一樣**。
 *
 * 追查結論：**參數本身有生效，只係舊 grid 全部取樣喺飽和區。** 實測掃描
 * （13 週 × 60 人 fixture，同一個 seed）：
 *
 * | 值 | 用人 | 兼任週 | 對上一個值有冇分別 |
 * |---|---|---|---|
 * | 0–10 | 43 | 0 | 冇（加分太細，壓唔過選人分數差距） |
 * | 15 | 43 | 6 | **有** |
 * | 20 | 45 | 7 | **有** |
 * | 25 | 45 | 5 | **有** |
 * | 30／45／60／75／150／500 | 45 | 5 | **完全冇**（已經飽和） |
 *
 * 機制：`score = penalty − bonus − selectionScore × selectionWeight`。
 * 呢個 bonus 係一個**固定加分**，畀所有「雙重合資格而且未達標」嘅候選人。
 * 一旦佢大過候選人之間 `selectionScore × selectionWeight` 嘅最大差距
 * （`selectionWeight` 預設 45，`selectionScore` 正規化到 0–1，所以差距上限
 * 約 45，實務上因為候選池較細通常喺 20–25 左右），全部雙重合資格嘅人
 * 就已經穩定排喺全部非雙重合資格嘅人前面——再加大**改變唔到任何次序**。
 *
 * 所以呢個參數係一個**門檻型**參數，唔係連續型：有效區間喺 0 到約 25，
 * 之後完全飽和。新 grid 改為取樣有效區間，令掃描真係比較到嘢。
 *
 * 呢個飽和點會隨資料改變（候選池大細、歷史次數分佈都會影響
 * `selectionScore` 嘅差距），所以 grid 刻意由 0 開始、跨過整個過渡區，
 * 唔係寫死一個「已知門檻」。
 */
const TUNE_GRID = {
  CHAIR_DUAL_BONUS: [0, 10, 15, 20, 25, 30],
  WEIGHT_HISTORICAL: [0.5, 0.65, 0.8]
};

/**
 * 單次執行的時間預算（毫秒）。Apps Script 上限為 6 分鐘，
 * 這裡留 2 分鐘餘裕給寫入工作表與收尾，超時就把進度存起來下次繼續。
 */
const TUNE_TIME_BUDGET_MS = 240000;

/** 存放參數掃描進度的 Script Property 鍵名。 */
const TUNE_PROGRESS_KEY = 'roster_tune_progress';

/** 存放「產生個人 PDF」批次進度的 Script Property 鍵名。 */
const PDF_BATCH_PROGRESS_KEY = 'roster_pdf_batch_progress';

/**
 * 存放步驟 5「改動後重發」批次進度的 Script Property 鍵名。獨立於
 * PDF_BATCH_PROGRESS_KEY 之外，避免跟「準備工作 ▸ 產生個人 PDF」（處理全體）
 * 的進度互相覆蓋——兩者可能在同一個季度交替執行。
 */
const PDF_RESEND_BATCH_PROGRESS_KEY = 'roster_pdf_resend_batch_progress';

/**
 * 第十一輪批次階段 D：存放幹事介面深色/淺色偏好的 User Property 鍵名——只喺
 * 瀏覽器 localStorage 唔可用（例如 HtmlService sandbox 擋咗）時，前端先會退回
 * 用呢個 key 透過 PropertiesService.getUserProperties() 讀寫（見 WebApp.gs 的
 * apiGetThemePreference()／apiSetThemePreference()，ui/Script.html 的切換邏輯）。
 */
const WEBAPP_THEME_PROPERTY_KEY = 'roster_webapp_theme';

/**
 * 「產生個人 PDF」單次執行的時間安全網（毫秒）。Apps Script 上限為 6 分鐘，
 * 這裡留 2 分鐘餘裕給收尾；即使 Config 的 PDF_BATCH_SIZE 設得太大，
 * 一批處理到接近這個時間也會提早停止並存進度，不會被硬中斷。
 */
const PDF_BATCH_TIME_BUDGET_MS = 240000;

/** 由程式動態產生的工作表名稱前綴。 */
const SHEET_PREFIXES = {
  ROSTER: 'Roster_',
  VERIFY: 'Verify_',
  TEMP_PDF: '_TempPdf_'
};

const COLUMNS = {
  CONFIG: {
    KEY: 'Key',
    VALUE: 'Value',
    TYPE: 'Type',
    GROUP: 'Group',
    DEFAULT: 'Default',
    DESCRIPTION: 'Description',
    EDITABLE: 'Editable',
    UPDATED_AT: 'UpdatedAt',
    UPDATED_BY: 'UpdatedBy'
  },
  POSTS: {
    POST_ID: 'PostID',
    POST_NAME_TC: 'PostName_TC',
    POST_NAME_EN: 'PostName_EN',
    SLOT_COUNT: 'SlotCount',
    DISTINCT_WITHIN_POST: 'DistinctWithinPost',
    CATEGORY: 'Category',
    FREQUENCY: 'Frequency',
    AUTO_GENERATE: 'AutoGenerate',
    ALLOW_CONSECUTIVE: 'AllowConsecutive',
    MUTEX_GROUP: 'MutexGroup',
    DISPLAY_ORDER: 'DisplayOrder',
    ACTIVE: 'Active',
    NOTES: 'Notes',
    EMPTY_DISPLAY: 'EmptyDisplay',
    // 第十一輪批次階段 C：崗位提早到場分鐘數（見 PostSeed.gs 檔頭說明——
    // 為什麼是 Posts 欄而不是逐一開 Config Key）。留空視為 0（不提早）。
    EARLY_ARRIVAL_MINUTES: 'EarlyArrivalMinutes',
    // 第十六輪批次階段 B：擔任這個崗位必須具備的身分（ROLE_CODES 的值，
    // 逗號分隔＝**任何一個**符合即可，不是全部都要）。留空＝冇身分要求，
    // 呢個崗位嘅行為同以前完全一樣。
    //
    // 呢一欄就係規則 1／2 嘅「開關」：填咗先至有身分限制，冇填就當冇呢條規則。
    // 放喺 Posts 而唔係 RuleSettings，理由同 EarlyArrivalMinutes 一樣——
    // 「呢個崗位要咩身分」係崗位本身嘅屬性，逐崗位設定，Posts 本來就係
    // 「一個崗位一列」嘅資料結構。見 Roles.gs 檔頭。
    REQUIRED_ROLES: 'RequiredRoles',
    // 第八十五輪批次 LD 組：每人每季在這個崗位最多幾次（留空＝不限）。HARD_POST_MAX_PER_PERSON 用。
    MAX_PER_PERSON_PER_QUARTER: 'MaxPerPersonPerQuarter',
    // 第九十輪批次 QB 組：是否在職事表顯示。留空或 TRUE＝顯示（職事表崗位）；FALSE＝只作名單組別（例如詩班），
    // 只出現在「崗位名單」工作表，不是職事表崗位（見 readPosts_()）。
    SHOW_IN_ROSTER: 'ShowInRoster',
    // 第一百零二輪批次 OA 組：寄出／公開職事表的崗位次序（數字；留空＝用 DisplayOrder）。只影響輸出，不影響幹事的 Roster_* 工作表。
    OUTPUT_ORDER: 'OutputOrder'
  },
  NAME_MAPPING: {
    PERSON_ID: 'PersonID',
    NAME_TC: 'NameTC',
    NAME_EN: 'NameEN',
    MEMBER_NO: 'MemberNo',
    CONGREGATION: 'Congregation',
    MEMBER_TYPE: 'MemberType',
    MEETING_POINT: 'MeetingPoint',
    EMAIL: 'Email',
    EMAIL_SOURCE: 'EmailSource',
    EMAIL_VERIFIED_AT: 'EmailVerifiedAt',
    PHONE: 'Phone',
    LAST_ATTENDANCE: 'LastAttendance',
    ACTIVE: 'Active',
    MAX_PER_QUARTER: 'MaxPerQuarter',
    PREFERRED_POSTS: 'PreferredPosts',
    NOTES: 'Notes',
    SYNCED_AT: 'SyncedAt',
    // 第十一輪批次階段 B：個人專屬連結用嘅 token。見 WebAppPersonalLink.gs 檔頭說明。
    PERSONAL_LINK_TOKEN: 'PersonalLinkToken',
    // 第九十七輪批次 XA 組：幹事補填的電郵（只供職事表寄信用；出席系統同步、連結永遠不讀不寫這一欄）。
    // 第一次儲存〔補填電郵〕時自動補欄（ManualEmail.gs）。實際電郵見 SheetReader.gs 的 effectivePersonEmail_()。
    MANUAL_EMAIL: 'ManualEmail',
    // 第一百零五輪批次 RA 組：指定寄信電郵（例如堂委、執事的教會電郵）。有值就**優先**用它寄信，
    // 其次出席系統的 Email，最後 ManualEmail。出席系統同步永遠不讀不寫這一欄；第一次設定時自動補欄。
    PREFERRED_EMAIL: 'PreferredEmail'
  },
  NAME_ALIAS: {
    ALIAS_ID: 'AliasID',
    ALIAS: 'Alias',
    PERSON_ID: 'PersonID',
    ALIAS_TYPE: 'AliasType',
    SOURCE: 'Source',
    ACTIVE: 'Active',
    NOTES: 'Notes'
  },
  ELIGIBILITY: {
    ELIGIBILITY_ID: 'EligibilityID',
    PERSON_ID: 'PersonID',
    POST_ID: 'PostID',
    ELIGIBLE: 'Eligible',
    HISTORICAL_COUNT: 'HistoricalCount',
    SOURCE: 'Source',
    ADDED_BY: 'AddedBy',
    ADDED_AT: 'AddedAt',
    ACTIVE: 'Active',
    NOTES: 'Notes'
  },

  // 第十六輪批次階段 A：教會身分名單。一個人可以有多行（同時係堂委又係執事、
  // 或者卸任之後再連任），靠 EffectiveFrom／EffectiveTo 分辨邊段時間有效。
  ROLES: {
    ROLE_ASSIGNMENT_ID: 'RoleAssignmentID',
    PERSON_ID: 'PersonID',
    ROLE_CODE: 'RoleCode',
    EFFECTIVE_FROM: 'EffectiveFrom',
    EFFECTIVE_TO: 'EffectiveTo',
    ACTIVE: 'Active',
    NOTES: 'Notes'
  },

  // 第十六輪批次階段 B：個人崗位排除（規則 3）。表達「某人暫時唔做某崗位，
  // 日後解除」——解除時**填 EffectiveTo，唔好刪除成行**，噉樣舊季度嘅職事表
  // 唔會因為今日解除咗而被追溯判定為違規（同 Roles 一樣嘅道理）。
  /**
   * 第七十五輪批次 CE／CF 組：逐格決定。
   *
   * 一格一種決定一行（同一格可以同時有 KEEP 同 TEMP_HELPER 兩行）。**決定只對嗰一格嗰個名有效**：
   * `CellText` 同職事表而家嗰格（正規化後）唔同 ⇒ 失效（換咗人就要重新決定）。
   * 取消勾選 ⇒ `Status=CANCELLED`（唔刪行，留低痕跡）；重設季度測試資料 ⇒ 成季刪走。
   */
  // 第九十八輪批次 YA 組：開季前預先安排（PreAssign.gs）
  PRE_ASSIGNMENTS: {
    QUARTER_ID: 'QuarterID',
    SERVICE_DATE: 'ServiceDate',
    POST_ID: 'PostID',
    SLOT_INDEX: 'SlotIndex',
    PERSON_ID: 'PersonID',
    FREE_TEXT: 'FreeText',
    UPDATED_AT: 'UpdatedAt',
    UPDATED_BY: 'UpdatedBy'
  },
  // 第九十八輪批次 YB 組：開季前資料基準（PreseasonChange.gs）
  PRESEASON_BASELINES: {
    QUARTER_ID: 'QuarterID',
    VERSION_NO: 'VersionNo',
    CATEGORY: 'Category',
    DATA: 'Data',
    CAPTURED_AT: 'CapturedAt'
  },
  CELL_DECISIONS: {
    DECISION_ID: 'DecisionID',
    QUARTER_ID: 'QuarterID',
    SERVICE_DATE: 'ServiceDate',
    POST_ID: 'PostID',
    SLOT_INDEX: 'SlotIndex',
    KIND: 'Kind',
    CELL_TEXT: 'CellText',
    RULE_ID: 'RuleID',
    STATUS: 'Status',
    UPDATED_AT: 'UpdatedAt',
    UPDATED_BY: 'UpdatedBy'
  },
  PERSON_POST_EXCLUSIONS: {
    EXCLUSION_ID: 'ExclusionID',
    PERSON_ID: 'PersonID',
    POST_ID: 'PostID',
    REASON: 'Reason',
    EFFECTIVE_FROM: 'EffectiveFrom',
    EFFECTIVE_TO: 'EffectiveTo',
    ACTIVE: 'Active',
    NOTES: 'Notes'
  },

  /**
   * 第二十六輪批次階段 C：排表偏好。
   *
   * 一個機制搞掂堂委三條規則（「某人多做／少做某崗位幾次」）——
   * 佢哋形狀完全一樣，唔使三套邏輯。
   *
   * ⚠️ **解除一筆偏好＝填 `EffectiveTo`，唔係刪行、唔係設 Active=FALSE。**
   * 同 PersonPostExclusions 一致：要睇得返「嗰陣時係點決定嘅」。
   */
  PERSON_POST_WEIGHT: {
    WEIGHT_ID: 'WeightID',
    PERSON_ID: 'PersonID',
    POST_ID: 'PostID',
    ADJUST: 'Adjust',
    REASON: 'Reason',
    EFFECTIVE_FROM: 'EffectiveFrom',
    EFFECTIVE_TO: 'EffectiveTo',
    ACTIVE: 'Active',
    CREATED_AT: 'CreatedAt',
    CREATED_BY: 'CreatedBy',
    /** 第一百一十八輪批次 ZD 組：固定目標次數（0–8 的整數）。空白＝照舊用 Adjust；有填＝不看上一季、不計 Adjust */
    TARGET_COUNT: 'TargetCount'
  },
  SERVICE_DATES: {
    SERVICE_DATE_ID: 'ServiceDateID',
    QUARTER_ID: 'QuarterID',
    SERVICE_DATE: 'ServiceDate',
    WEEK_INDEX: 'WeekIndex',
    IS_FIRST_SUNDAY_OF_MONTH: 'IsFirstSundayOfMonth',
    SERVICE_TYPE: 'ServiceType',
    SPECIAL_ID: 'SpecialID',
    AUTO_GENERATE: 'AutoGenerate',
    NOTES: 'Notes',
    // 第七十五輪批次 CC 組：每週標題（幹事喺職事表「類型」欄改，〔儲存〕時寫入）。
    // 空白 ＝ 預設（ServiceType）。舊試算表冇呢一欄 ⇒ 第一次寫入時自動加（見 WeekTitles）。
    TITLE: 'Title',
    // 第八十五輪批次 LE 組：合堂主日（開季前準備〔合堂主日〕）。代號＝Config COMBINED_SERVICE_KINDS 的代號；
    // 名稱＝自行輸入（例如「宣教月」）。空白＝不是合堂。不影響職事表和生成，只給週報系統讀。
    COMBINED_KIND: 'CombinedKind',
    COMBINED_NAME: 'CombinedName',
    // 第九十輪批次 QB 組：詩班獻詩（開季前準備〔詩班獻詩日期〕）。TRUE＝這個主日詩班獻詩；空白＝不是。週報系統讀取。
    CHOIR_SINGING: 'ChoirSinging'
  },
  SPECIAL_SUNDAYS: {
    SPECIAL_ID: 'SpecialID',
    QUARTER_ID: 'QuarterID',
    SERVICE_DATE: 'ServiceDate',
    TYPE: 'Type',
    TITLE: 'Title',
    SKIP_POST_IDS: 'SkipPostIDs',
    LOCK_POST_IDS: 'LockPostIDs',
    EXTERNAL_OWNER: 'ExternalOwner',
    COMMUNION_OVERRIDE: 'CommunionOverride',
    TRANSLATION_REQUIRED: 'TranslationRequired',
    ACTIVE: 'Active',
    NOTES: 'Notes',
    // 第十六輪批次階段 D：日期本身係咪已經確認。
    //
    // ⚠️ **空白＝已確認**，只有明確填 FALSE 先當「未確認」——呢個方向係
    // 刻意揀嘅：呢一欄係後加嘅，如果空白當「未確認」，全部既有列一開機
    // 就會變成未確認，提醒機制即刻噴一堆假警報。判斷邏輯只有一個入口
    // `isUnconfirmedSpecialSunday_()`（AnnualCombined.gs），唔好喺其他
    // 地方另外寫一次 isTrueValue_ 判斷——方向搞錯咗就會完全相反。
    //
    // 用途：五月嗰次合堂（5 月 22 日前後）要出表時先向教會確認實際日期，
    // 年度合堂工具會寫一行建議日期並標 Confirmed=FALSE，提醒機制與生成
    // 完成畫面都會把佢揪出嚟。
    CONFIRMED: 'Confirmed'
  },
  UNAVAILABLE: {
    UNAVAILABLE_ID: 'UnavailableID',
    PERSON_ID: 'PersonID',
    DATE_FROM: 'DateFrom',
    DATE_TO: 'DateTo',
    APPLIES_TO: 'AppliesTo',
    POST_IDS: 'PostIDs',
    REASON: 'Reason',
    SOURCE: 'Source',
    STATUS: 'Status',
    CREATED_AT: 'CreatedAt',
    CREATED_BY: 'CreatedBy'
  },
  // 第九十輪批次 QC 組：事奉人員申報（見 PersonalUnavailable.gs）
  // 第一百零五輪批次 RD 組
  POST_TEAMS: {
    TEAM_ID: 'TeamID',
    PERSON_ID: 'PersonID',
    POST_IDS: 'PostIDs',
    PER_MONTH: 'PerMonth',
    OUTSIDE_TEAM_LEVEL: 'OutsideTeamLevel',
    NOTES: 'Notes',
    ACTIVE: 'Active'
  },
  WORSHIP_BACKING_SINGERS: {
    LEADER_PERSON_ID: 'LeaderPersonID',
    SINGER_PERSON_ID: 'SingerPersonID',
    SINGER_NAME: 'SingerName',
    LEVEL: 'Level',
    NOTES: 'Notes',
    ACTIVE: 'Active'
  },
  // 第一百零九輪批次 SD 組
  UNAVAILABLE_INVITE_LOG: {
    QUARTER_ID: 'QuarterID',
    PERSON_ID: 'PersonID',
    SENT_DATE: 'SentDate',
    KIND: 'Kind',
    MODE: 'Mode',
    RESULT: 'Result'
  },
  // 第一百一十四輪批次 UE 組
  WEEKLY_REMINDER_LOG: {
    QUARTER_ID: 'QuarterID',
    SERVICE_DATE: 'ServiceDate',
    PERSON_ID: 'PersonID',
    SENT_DATE: 'SentDate',
    RESULT: 'Result'
  },
  // 第一百二十三輪批次 EB 組
  CHAT_COMMAND_LOG: {
    BATCH_ID: 'BatchID',
    QUARTER_ID: 'QuarterID',
    LINE_NO: 'LineNo',
    ACTION: 'Action',
    NAME: 'Name',
    POST: 'Post',
    DATE: 'Date',
    WAS: 'Was',
    CONTENT: 'Content',
    SOURCE_TEXT: 'SourceText',
    OPERATOR: 'Operator',
    EXECUTED_BY: 'ExecutedBy',
    STATUS: 'Status',
    REPLY: 'Reply',
    BEFORE: 'Before',
    ADDED: 'Added',
    EXECUTED_AT: 'ExecutedAt',
    CONTENT_HASH: 'ContentHash'
  },
  // 第一百二十六輪批次 HA 組
  CHAT_INBOX_LOG: {
    FILE_ID: 'FileID',
    FILE_NAME: 'FileName',
    SUBMITTER: 'Submitter',
    CREATED_AT: 'FileCreatedAt',
    SEQ: 'Seq',
    BATCH_ID: 'BatchID',
    QUARTER_ID: 'QuarterID',
    LOG_BATCH_ID: 'LogBatchID',
    STATUS: 'Status',
    NOTE: 'Note',
    CONTENT_HASH: 'ContentHash',
    FILE_HASH: 'FileHash',
    UPDATED_AT: 'UpdatedAt'
  },
  // 第一百零五輪批次 RB 組
  UNAVAILABLE_REPLIES: {
    REPLY_ID: 'ReplyID',
    PERSON_ID: 'PersonID',
    QUARTER_ID: 'QuarterID',
    REPLY: 'Reply',
    REPLIED_AT: 'RepliedAt',
    STATUS: 'Status'
  },
  UNAVAILABLE_SUBMISSIONS: {
    SUBMISSION_ID: 'SubmissionID',
    PERSON_ID: 'PersonID',
    SERVICE_DATE: 'ServiceDate',
    REASON: 'Reason',
    SUBMITTED_AT: 'SubmittedAt',
    STATUS: 'Status',
    DECIDED_BY: 'DecidedBy',
    DECIDED_AT: 'DecidedAt',
    UNAVAILABLE_ID: 'UnavailableID',
    LATE: 'Late',
    // 第九十四輪批次 UA 組：只限這些崗位（逗號分隔；空白＝全部崗位）
    POST_IDS: 'PostIDs'
  },
  RULE_SETTINGS: {
    RULE_ID: 'RuleID',
    RULE_NAME: 'RuleName',
    LEVEL: 'Level',
    ENABLED: 'Enabled',
    SCOPE_POST_IDS: 'ScopePostIDs',
    TARGET_VALUE: 'TargetValue',
    TOLERANCE: 'Tolerance',
    PARAM_JSON: 'ParamJSON',
    ON_VIOLATION: 'OnViolation',
    PRIORITY: 'Priority',
    DESCRIPTION: 'Description'
  },
  QUARTERS: {
    QUARTER_ID: 'QuarterID',
    YEAR: 'Year',
    TERM: 'Term',
    START_DATE: 'StartDate',
    END_DATE: 'EndDate',
    WEEK_COUNT: 'WeekCount',
    GENERATE_ON: 'GenerateOn',
    // 追加階段 Q 查證過 RemindOn 是死欄位：全專案只有 computeAutomationSchedule_()
    // 讀過它，而且算出來的 remindDate 從沒有任何呼叫端使用（REMIND 當時已改由
    // REMIND_STUCK_DAYS／Quarters.StageUpdatedAt 驅動，不再是日期概念）。已依你的
    // 決定移除這個欄位的註冊與對應計算（computeAutomationSchedule_() 已同步移除
    // remindDate）。Quarters 工作表上原本的 RemindOn 欄本身還在（程式沒有自動刪除
    // 工作表上的欄），如果你已經人手刪掉了，這則註解可以忽略。第三輪批次下一輪
    // （新一批階段 B）的「死線接近」提醒維度改用 OfficialSendOn（下面這一欄）
    // 當參考日期，不是復活 RemindOn，見 Trigger.gs 的 judgeRemindAction_()。
    OFFICIAL_SEND_ON: 'OfficialSendOn',
    STATUS: 'Status',
    // 追加階段 T 查證過 CurrentVersion 是死欄位（沒有任何程式碼讀寫過），
    // 追加階段 I 已依你的決定移除這個欄位的註冊。「目前用哪個版本」一律由
    // findLatestVersionNo_()（RosterWriter.gs）即時掃描 RosterVersions、
    // 取 VersionNo 最大值決定；四階段流程步驟 3（RequestsApply.gs 的
    // planApplyRequests_()）也是呼叫這個函式，不依賴任何欄位。
    // Quarters 工作表上原本的 CurrentVersion 欄本身還在（程式沒有自動刪除
    // 工作表上的欄），如果你已經人手刪掉了，這則註解可以忽略。
    NOTES: 'Notes',
    STAGE: 'Stage',
    STAGE_UPDATED_AT: 'StageUpdatedAt'
  },
  // 第十一輪批次階段 A 新增：一季一條固定連結。一列對應一個季度，
  // FileID 一旦建立就終身不變（覆寫內容不換檔案，見 PublicRoster.gs）。
  PUBLIC_LINKS: {
    QUARTER_ID: 'QuarterID',
    FILE_ID: 'FileID',
    FILE_URL: 'FileUrl',
    LAST_PUBLISHED_AT: 'LastPublishedAt',
    LAST_PUBLISHED_VERSION: 'LastPublishedVersion',
    SHARING_ACCESS: 'SharingAccess',
    SHARING_PERMISSION: 'SharingPermission',
    CREATED_AT: 'CreatedAt'
  },
  ROSTER_VERSIONS: {
    VERSION_ID: 'VersionID',
    QUARTER_ID: 'QuarterID',
    VERSION_NO: 'VersionNo',
    SHEET_NAME: 'SheetName',
    BASIS: 'Basis',
    PARENT_VERSION_NO: 'ParentVersionNo',
    STATUS: 'Status',
    PROTECTED: 'Protected',
    WARNING_COUNT: 'WarningCount',
    CREATED_AT: 'CreatedAt',
    CREATED_BY: 'CreatedBy',
    NOTES: 'Notes',
    // 第七十七輪批次 EC 組：呢一版「人手改動幾多格、系統調整幾多格、以邊一版作起點」
    // （`manual=N;system=M;start=K`，見 `formatVersionChangeCounts_()`／`parseVersionChangeCounts_()`）。
    // 舊試算表冇呢一欄 ⇒ `registerVersion_()` 會喺最尾補一欄；舊版本冇數字 ⇒ 來源文字照舊。
    CHANGE_COUNTS: 'ChangeCounts'
  },
  EMAIL_RECIPIENTS: {
    RECIPIENT_ID: 'RecipientID',
    GROUP_ID: 'GroupID',
    EMAIL: 'Email',
    DISPLAY_NAME: 'DisplayName',
    STAGE: 'Stage',
    SEND_AS: 'SendAs',
    ACTIVE: 'Active',
    NOTES: 'Notes',
    ROLE: 'Role'
  },
  EMAIL_TEMPLATES: {
    TEMPLATE_ID: 'TemplateID',
    STAGE: 'Stage',
    LANG: 'Lang',
    SUBJECT: 'Subject',
    BODY_HTML: 'BodyHtml',
    BODY_PLAIN: 'BodyPlain',
    PLACEHOLDERS: 'Placeholders',
    ATTACH_TYPE: 'AttachType',
    ACTIVE: 'Active',
    UPDATED_AT: 'UpdatedAt'
  },
  SEND_LOG: {
    SEND_ID: 'SendID',
    QUARTER_ID: 'QuarterID',
    VERSION_NO: 'VersionNo',
    STAGE: 'Stage',
    RECIPIENT_TYPE: 'RecipientType',
    PERSON_ID: 'PersonID',
    EMAIL: 'Email',
    DISPLAY_NAME: 'DisplayName',
    ASSIGNMENT_HASH: 'AssignmentHash',
    ASSIGNMENT_SUMMARY: 'AssignmentSummary',
    ATTACHMENT_NAME: 'AttachmentName',
    SENT_AT: 'SentAt',
    STATUS: 'Status',
    MESSAGE_ID: 'MessageId',
    ERROR_MESSAGE: 'ErrorMessage',
    TRIGGERED_BY: 'TriggeredBy',
    // 第四十輪批次 A 組：今次用咗咩寄送選項（收件範圍／附件／日曆檔）。
    //
    // ⚠️ 現有嘅 SendLog 工作表**冇呢一欄**。`writeSendLogRows_()` 係按
    // 表頭逐欄寫（`headers.map(...)`），所以冇呢一欄嘅表照樣寫得入，
    // 只係呢一項唔會落到表上——而嗰個就係「靜靜唔見咗」。
    // 所以 `writeSendLogRows_()` 見到冇呢一欄會寫一句 WARN，
    // 而且**同一份紀錄一定會寫入 AuditLog**（嗰度係自由文字，一定寫得入）。
    SEND_OPTIONS: 'SendOptions',
    // 第四十一輪批次 H 組：轉寄測試地址生效嗰陣，**兩樣都要記**。
    // 只記其中一樣嘅話，日後查「嗰個人到底收唔收到」係查唔到嘅。
    INTENDED_EMAIL: 'IntendedEmail',
    DELIVERED_TO: 'DeliveredTo',
    // 第一百零九輪批次 SA 組：同一次寄出（可能分幾段寄完）的批次鍵；續寄時用它找出這一批已處理的人。
    // 舊行留空；缺欄時第一次分段寄出自動補欄（只在最後加欄）。
    SEND_BATCH_ID: 'SendBatchID'
  },
  FINE_TUNE_PROPOSALS: {
    PROPOSAL_ID: 'ProposalID',
    BATCH_ID: 'BatchID',
    QUARTER_ID: 'QuarterID',
    BASE_VERSION_NO: 'BaseVersionNo',
    SERVICE_DATE_ID: 'ServiceDateID',
    POST_ID: 'PostID',
    SLOT_INDEX: 'SlotIndex',
    ORIGINAL_PERSON_ID: 'OriginalPersonID',
    MANUAL_PERSON_ID: 'ManualPersonID',
    SUGGESTED_PERSON_ID: 'SuggestedPersonID',
    BROKEN_RULE_ID: 'BrokenRuleID',
    SEVERITY: 'Severity',
    REASON: 'Reason',
    DECISION: 'Decision',
    DECIDED_BY: 'DecidedBy',
    DECIDED_AT: 'DecidedAt',
    RESULT_VERSION_NO: 'ResultVersionNo'
  },
  AUDIT_LOG: {
    LOG_ID: 'LogID',
    TIMESTAMP: 'Timestamp',
    ACTOR: 'Actor',
    ACTION: 'Action',
    TARGET_SHEET: 'TargetSheet',
    TARGET_KEY: 'TargetKey',
    OLD_VALUE: 'OldValue',
    NEW_VALUE: 'NewValue',
    SOURCE: 'Source',
    NOTES: 'Notes'
  },
  ROSTER_ASSIGNMENTS: {
    ASSIGNMENT_ID: 'AssignmentID',
    QUARTER_ID: 'QuarterID',
    VERSION_NO: 'VersionNo',
    SERVICE_DATE_ID: 'ServiceDateID',
    SERVICE_DATE: 'ServiceDate',
    POST_ID: 'PostID',
    SLOT_INDEX: 'SlotIndex',
    PERSON_ID: 'PersonID',
    PERSON_NAME_SNAPSHOT: 'PersonNameSnapshot',
    ASSIGN_SOURCE: 'AssignSource',
    RULE_FLAGS: 'RuleFlags',
    LOCKED: 'Locked',
    UPDATED_AT: 'UpdatedAt',
    UPDATED_BY: 'UpdatedBy'
  },
  REQUESTS: {
    REQUEST_ID: 'RequestID',
    QUARTER_ID: 'QuarterID',
    SERVICE_DATE: 'ServiceDate',
    POST_NAME: 'PostName',
    PERSON_NAME: 'PersonName',
    REQUEST_TYPE: 'RequestType',
    STATUS: 'Status',
    RESULT_NOTE: 'ResultNote',
    CREATED_AT: 'CreatedAt',
    PROCESSED_AT: 'ProcessedAt',
    NOTES: 'Notes'
  },
  DIAGNOSTICS: {
    REPORT_NAME: 'ReportName',
    GENERATED_AT: 'GeneratedAt',
    SECTION: 'Section',
    ITEM: 'Item',
    VALUE: 'Value',
    NOTE: 'Note'
  },
  /**
   * 第三十二輪批次階段 B：演練跨段狀態。**最多一行。**
   * 演練全部行完之後成行清走——留低一行舊狀態會令下一次接續
   * 接住一個唔存在嘅演練。
   */
  REHEARSAL_STATE: {
    QUARTER_ID: 'QuarterID',
    STARTED_AT: 'StartedAt',
    SEGMENT: 'Segment',
    BASE_VERSION_NO: 'BaseVersionNo',
    STEPS_DONE: 'StepsDone',
    PDF_ROUNDS_DONE: 'PdfRoundsDone',
    PDF_DONE: 'PdfDone',
    STOPPED_BY: 'StoppedBy',
    UPDATED_AT: 'UpdatedAt',
    NOTES: 'Notes'
  }
};

/**
 * RuleSettings 工作表中使用的 RuleID。程式以這些 ID 向 RuleSettings 查詢
 * Level / Enabled / ScopePostIDs / TargetValue / Tolerance / ParamJSON / OnViolation / Priority，
 * 所有實際參數與嚴重程度一律以工作表內容為準，此處只是 ID 名稱的單一來源。
 */
/**
 * 第十六輪批次階段 A：教會身分代號。`Roles.RoleCode` 與 `Posts.RequiredRoles`
 * 兩邊都用呢一組值，兩邊必須一致（打錯字會令規則靜靜噉唔生效——所以
 * 「身分名單概況（唯讀）」會專門檢查 `Posts.RequiredRoles` 有冇引用到
 * 完全冇人持有嘅身分代號，見 `buildRoleOverviewRows_()`）。
 *
 * 用英文代號而唔係直接用中文「堂委」／「執事」：中文字喺試算表好容易
 * 因為輸入法而變成全形／異體字，肉眼睇唔出但比對唔到（第十五輪批次已經
 * 為咗同一類問題全面加咗 `normalizeIdInput_()`）。
 */
const ROLE_CODES = {
  COMMITTEE: 'COMMITTEE',
  DEACON: 'DEACON',
  // ⚠️ 第四十六輪批次 A 組新增。Ivan 要求寄出嗰陣可以按
  // 「IT」同「幹事」揀收件人，而系統本來**冇呢兩個身分**。
  //
  // 加代號**唔等於**有人：`Roles` 表要有人填咗先會有人。
  // 冇人填嗰陣，畫面要明講「現時沒有人有這個身分」同埋去邊度加——
  // **唔可以靜靜當成幹事本人**（Ivan 明確講過）。
  IT: 'IT',
  CLERK: 'CLERK'
};

/**
 * 身分代號對應嘅中文顯示名。只用喺畀人睇嘅訊息（違規原因、報告、對話框），
 * 唔參與任何比對邏輯。呢度係**身分類別名**，唔係任何人嘅姓名。
 */
const ROLE_LABELS_TC = {
  COMMITTEE: '堂委',
  DEACON: '執事',
  IT: 'IT',
  CLERK: '幹事'
};

const RULE_IDS = {
  ELIGIBILITY: 'HARD_ELIGIBILITY',
  DISTINCT_SLOT: 'HARD_DISTINCT_SLOT',
  UNAVAILABLE: 'HARD_UNAVAILABLE',
  COMMUNION_FIRST_SUNDAY: 'HARD_COMMUNION_FIRST_SUNDAY',
  NO_AUTO_GENERATE: 'HARD_NO_AUTO_PREACHER',
  // 階段 A 新增：專門給 SpecialSundays.SkipPostIDs 造成的「這一週跳過」用，
  // 不跟 NO_AUTO_GENERATE 共用同一個 ID——這個崗位平常會自動生成，只是這一週
  // 因為特別主日而跳過，跟「這個崗位本來就永遠不自動生成」（講員／翻譯／獻花）
  // 語意不同，見 getSkipReason_()（Generator.gs）與 SPECIAL_SKIP_RULE_IDS。
  SPECIAL_SUNDAY_SKIP: 'HARD_SPECIAL_SUNDAY_SKIP',
  MUTEX_GROUP: 'HARD_MUTEX_GROUP',
  // 第十六輪批次階段 B（教會新規則 1／2）：呢個崗位要求某個身分，但獲派嘅人
  // 喺嗰個主日當日並唔持有任何一個所需身分。
  ROLE_REQUIRED: 'HARD_ROLE_REQUIRED',
  // 第十六輪批次階段 B（教會新規則 3）：PersonPostExclusions 明確排除咗
  // 呢個人做呢個崗位，而且喺嗰個主日當日仍然生效。
  PERSON_POST_EXCLUDED: 'HARD_PERSON_POST_EXCLUDED',
  // 第八十五輪批次 LD 組：Posts.MaxPerPersonPerQuarter——某人在這一季這個崗位已達上限 ⇒ 不再排他。
  POST_MAX_PER_PERSON: 'HARD_POST_MAX_PER_PERSON',
  // 第九十輪批次 QA 組：擔任 Config SAME_DAY_EXCLUSIVE_POST_IDS 崗位（領詩、司琴）的人，同一個主日不可以再擔任其他崗位
  SAME_DAY_EXCLUSIVE: 'HARD_SAME_DAY_EXCLUSIVE',
  NO_CONSECUTIVE: 'SEMI_NO_CONSECUTIVE',
  // 第九十輪批次 QB 組：詩班獻詩的主日，詩班名單上的人盡量不擔任任何職事表崗位
  CHOIR_SUNDAY: 'SEMI_CHOIR_SUNDAY',
  // 第十六輪批次階段 C（教會新規則 4）：堂委盡量集中喺指定嘅幾個崗位，
  // 其餘崗位盡量唔排。軟規則——排唔到人嗰陣仍然可以派，只係扣分。
  ROLE_POST_FOCUS: 'SOFT_ROLE_POST_FOCUS',
  CHAIR_EQ_ANNOUNCE: 'SOFT_CHAIR_EQ_ANNOUNCE',
  CHAIR_PREFER_DUAL: 'SOFT_CHAIR_PREFER_DUAL',
  ANNOUNCE_RELIEF: 'SOFT_ANNOUNCE_RELIEF',
  MAX_PER_QUARTER: 'SOFT_MAX_PER_QUARTER',
  LOAD_BALANCE: 'SOFT_LOAD_BALANCE',
  QUARTER_DISTRIBUTION: 'SOFT_QUARTER_DISTRIBUTION',
  PERSONAL_QUOTA: 'SOFT_PERSONAL_QUOTA',
  // 第一百零五輪批次 RD 組：影音組合（PostTeams）——組合週以外做這組的崗位（每人 OutsideTeamLevel：HARD／SOFT）
  TEAM_OUTSIDE_HARD: 'HARD_POST_TEAM_OUTSIDE',
  TEAM_OUTSIDE_SOFT: 'SEMI_POST_TEAM_OUTSIDE',
  // 組合週：這組的崗位由組合成員做（生成時；組合成員做不到才排其他人並提醒）
  TEAM_WEEK: 'SEMI_POST_TEAM_WEEK',
  // 組合週：可以交給另一位的那一個崗位（例如音響）——人手足夠就交給名單上另一位，不夠才由組合成員兼任
  TEAM_HANDOFF: 'SEMI_POST_TEAM_HANDOFF',
  // 第一百零五輪批次 RD 組：協唱（WorshipBackingSingers）——領詩那一日，協唱不擔任其他崗位（Level：HARD／SOFT）
  BACKING_SINGER_HARD: 'HARD_BACKING_SINGER',
  BACKING_SINGER_SOFT: 'SEMI_BACKING_SINGER',
  // 第一百一十八輪批次 ZA 組：報告跟主席（AnnounceChair.gs）——主席是堂委或執事 ⇒ 報告由同一人負責；否則只由堂委負責
  ANNOUNCE_SAME_AS_CHAIR: 'SEMI_ANNOUNCE_SAME_AS_CHAIR',
  ANNOUNCE_CHAIR_OTHER: 'HARD_ANNOUNCE_WHEN_CHAIR_OTHER',
  // 第一百一十八輪批次 ZC 組：同一季平均分配（PostSpread.gs）
  POST_SPREAD: 'SOFT_POST_SPREAD',
  // 第一百二十二輪批次 DA 組：合堂主日，讀經等崗位由當日主席擔任（CombinedFollowChair.gs）
  COMBINED_FOLLOW_CHAIR: 'SEMI_COMBINED_FOLLOW_CHAIR'
};

/**
 * 「結構性不適用」的 RuleID 清單：該崗位在該週**根本不存在**，不是「留空待填」。
 * 目前只有一種情況——非首主日的聖餐襄禮（RULE_IDS.COMMUNION_FIRST_SUNDAY）。
 *
 * 注意 RULE_IDS.NO_AUTO_GENERATE**不在**這個清單裡：AutoGenerate=FALSE 的崗位
 * （講員／翻譯／獻花）是「崗位存在、只是不自動生成，要人手填」，跟「崗位不存在」
 * 是不同概念，顯示上要分開處理（見 Posts 的 EmptyDisplay 欄，RosterWriter.gs 的
 * buildGridLayout_() 與 WebApp.gs 的 apiGetRosterGrid()）。
 *
 * 日後如果有新崗位需要同樣「結構性不適用」的處理，把對應的 RuleID 加進這個陣列即可，
 * 顯示層（isStructuralNotApplicable_() / isStructuralNotApplicableFlagsText_()）
 * 不需要另外寫死崗位名稱。
 */
const STRUCTURAL_NA_RULE_IDS = [RULE_IDS.COMMUNION_FIRST_SUNDAY];

/**
 * 第十輪批次階段 A 新增：一格職事表的五種語意分類。判斷邏輯見 Generator.gs 的
 * `classifyGridCell_()`——全系統唯一的分類來源，顯示文字、底色、圖例計數、
 * 生成完成畫面的統計全部共用。
 *
 * - `ASSIGNED`：已經有人。
 * - `STRUCTURAL_NA`：這一週根本冇呢個崗位（聖餐襄禮只喺每月第一個主日）。
 * - `SPECIAL_SKIP`：呢個崗位平時有，只係呢一週因為特別主日而唔用系統排。
 * - `MANUAL_PENDING`：崗位存在，但系統設計上就唔會自動排（講員／翻譯／獻花），
 *   **預期中要人手填**，唔係出錯。
 * - `GENUINE_GAP`：系統應該排但排唔出（例如整池人當週都唔得閒）——
 *   **唯一真正代表「有問題、要優先處理」嘅一類**。
 *
 * `MANUAL_PENDING` 同 `GENUINE_GAP` 分開係本輪最重要嘅改動：兩者以前喺表上
 * 一模一樣，堂委分唔出「本來就要人手填」同「系統排唔到」。
 */
const GRID_CELL_CLASS = {
  ASSIGNED: 'ASSIGNED',
  STRUCTURAL_NA: 'STRUCTURAL_NA',
  SPECIAL_SKIP: 'SPECIAL_SKIP',
  MANUAL_PENDING: 'MANUAL_PENDING',
  GENUINE_GAP: 'GENUINE_GAP'
};

/**
 * 階段 A 新增：「本週因特別主日而跳過」的 RuleID 清單，跟上面的
 * STRUCTURAL_NA_RULE_IDS 是兩個不同概念，不可混用：
 * - STRUCTURAL_NA：這個崗位「根本不存在」（例如非首主日的聖餐襄禮），不需要
 *   任何人處理，顯示「—」。
 * - SPECIAL_SKIP：這個崗位平常會自動生成，只是「這一週」因為 SpecialSundays
 *   標記了 SkipPostIDs 而跳過（例如合堂週的領詩／司琴改由華語堂／英語堂負責），
 *   崗位本身沒有消失，只是這一週不用系統自動排——需要跟「這個崗位本來就永遠
 *   不自動生成，要人手填」（RULE_IDS.NO_AUTO_GENERATE，講員／翻譯／獻花）
 *   區分開，否則兩者在職事表上看起來一模一樣，幹事無法一眼分辨。
 * 顯示層見 RosterWriter.gs 的 isSpecialSundaySkip_()。
 */
const SPECIAL_SKIP_RULE_IDS = [RULE_IDS.SPECIAL_SUNDAY_SKIP];

/**
 * Posts.EmptyDisplay 欄可能出現的值，決定「崗位存在但留空」的格子要顯示什麼：
 * PENDING＝GRID_PENDING_LABEL（如「待確認」）、NA＝GRID_NOT_APPLICABLE_LABEL（如「—」）、
 * BLANK＝留空字串。欄位空白或值不是這三者之一時，一律當作 PENDING。
 * 「結構性不適用」（見 STRUCTURAL_NA_RULE_IDS）的優先級高於這個欄位設定，
 * 不理該崗位的 EmptyDisplay，一律顯示 NA。
 */
const POST_EMPTY_DISPLAY = {
  PENDING: 'PENDING',
  NA: 'NA',
  BLANK: 'BLANK'
};

/** RuleSettings 的 Level 欄可能出現的值。 */
const RULE_LEVELS = {
  HARD: 'HARD',
  SEMI_HARD: 'SEMI_HARD',
  SOFT: 'SOFT'
};

/**
 * 各 Level 對應的扣分權重（純屬演算法內部的計分機制，不是業務規則）。
 * 規則屬於哪個 Level 由 RuleSettings 決定；此處只定義「HARD 比 SEMI_HARD 重」的量級。
 */
const RULE_LEVEL_PENALTY = {
  HARD: 1000000,
  SEMI_HARD: 1000,
  SOFT: 10
};

/**
 * 第十六輪批次階段 B：規則喺 `RuleSettings` 工作表**冇對應一列**時，
 * 應該當佢係邊個級別。
 *
 * 點解需要呢個 map（呢個係本輪最容易出事嘅一點，寫清楚）：
 * `makeViolation_()`（Generator.gs）同 `findStateViolations_()` 嘅 `add()`
 * （FineTune.gs）兩處都係 `rule[LEVEL] || RULE_LEVELS.SOFT`——即係**規則列
 * 唔存在就當 SOFT**。對舊有規則冇問題（佢哋全部都預期幹事已經喺
 * RuleSettings 有一列），但對本輪兩條新硬規則係致命嘅：
 * 生成器排除候選人嘅條件係 `violations.some(v => v.level === HARD)`，
 * 級別跌做 SOFT 就變成「只扣 10 分」，一個唔係堂委嘅人照樣可以被派去做報告，
 * 而且畫面上完全睇唔出有嘢唔妥。
 *
 * 兩條新硬規則刻意設計成「唔使幹事去 RuleSettings 加一列都即刻生效」，
 * 因為佢哋真正嘅開關喺資料本身：
 * - `HARD_ROLE_REQUIRED` 要 `Posts.RequiredRoles` 有填先會檢查到嘢；
 * - `HARD_PERSON_POST_EXCLUDED` 要 `PersonPostExclusions` 有列先會檢查到嘢。
 * 兩者都係「冇資料＝完全冇影響」，所以預設啟用係安全嘅，反而預設停用會令
 * 幹事以為規則已經生效但其實冇。
 *
 * 冇列喺呢個 map 嘅規則維持原本行為（fallback 仍然係 SOFT）。
 */
const RULE_DEFAULT_LEVELS = {
  [RULE_IDS.ROLE_REQUIRED]: RULE_LEVELS.HARD,
  [RULE_IDS.PERSON_POST_EXCLUDED]: RULE_LEVELS.HARD,
  [RULE_IDS.POST_MAX_PER_PERSON]: RULE_LEVELS.HARD,
  // 第九十輪批次 QA 組：同日不兼任（領詩、司琴）
  [RULE_IDS.SAME_DAY_EXCLUSIVE]: RULE_LEVELS.HARD,
  // 第九十輪批次 QB 組：詩班獻詩（準硬規則：避開，找不到其他人才排並提醒）
  [RULE_IDS.CHOIR_SUNDAY]: RULE_LEVELS.SEMI_HARD,
  // 第一百零五輪批次 RD 組：影音組合、協唱（沒有填 PostTeams／WorshipBackingSingers ⇒ 完全沒有影響）
  [RULE_IDS.TEAM_OUTSIDE_HARD]: RULE_LEVELS.HARD,
  [RULE_IDS.TEAM_OUTSIDE_SOFT]: RULE_LEVELS.SEMI_HARD,
  [RULE_IDS.TEAM_WEEK]: RULE_LEVELS.SEMI_HARD,
  [RULE_IDS.TEAM_HANDOFF]: RULE_LEVELS.SEMI_HARD,
  [RULE_IDS.BACKING_SINGER_HARD]: RULE_LEVELS.HARD,
  [RULE_IDS.BACKING_SINGER_SOFT]: RULE_LEVELS.SEMI_HARD,
  // 第一百一十八輪批次 ZA 組：報告跟主席
  [RULE_IDS.ANNOUNCE_SAME_AS_CHAIR]: RULE_LEVELS.SEMI_HARD,
  [RULE_IDS.ANNOUNCE_CHAIR_OTHER]: RULE_LEVELS.HARD,
  [RULE_IDS.POST_SPREAD]: RULE_LEVELS.SOFT,
  // 第一百二十二輪批次 DA 組：合堂主日跟主席
  [RULE_IDS.COMBINED_FOLLOW_CHAIR]: RULE_LEVELS.SEMI_HARD
};

/**
 * 第十六輪批次階段 B：`RuleSettings` 冇對應一列時，預設當佢**啟用**嘅規則。
 * 理由同 `RULE_DEFAULT_LEVELS` 一樣（見上面），判斷入口係
 * `isRuleEnabledAllowingDefault_()`（Generator.gs）——其餘全部規則一律繼續用
 * `isRuleEnabled_()`（冇列＝停用），呢個行為冇改過。
 */
const RULE_DEFAULT_ENABLED = {
  [RULE_IDS.ROLE_REQUIRED]: true,
  [RULE_IDS.PERSON_POST_EXCLUDED]: true,
  // 第八十五輪批次 LD 組：和 HARD_ROLE_REQUIRED 一樣預設開啟；RuleSettings 有行就照該行
  [RULE_IDS.POST_MAX_PER_PERSON]: true,
  // 第九十輪批次 QA 組：同日不兼任——預設開啟；RuleSettings 有行就照該行
  [RULE_IDS.SAME_DAY_EXCLUSIVE]: true,
  // 第九十輪批次 QB 組：詩班獻詩——預設開啟；沒有勾任何主日／詩班名單空白 ⇒ 完全沒有影響
  [RULE_IDS.CHOIR_SUNDAY]: true,
  // 第一百零五輪批次 RD 組：預設開啟；開關其實在資料（PostTeams、WorshipBackingSingers 沒有填 ⇒ 沒有影響）
  [RULE_IDS.TEAM_OUTSIDE_HARD]: true,
  [RULE_IDS.TEAM_OUTSIDE_SOFT]: true,
  [RULE_IDS.TEAM_WEEK]: true,
  [RULE_IDS.TEAM_HANDOFF]: true,
  [RULE_IDS.BACKING_SINGER_HARD]: true,
  [RULE_IDS.BACKING_SINGER_SOFT]: true,
  // 第一百一十八輪批次 ZA 組：報告跟主席——預設開啟，由生效日期起（ParamJSON effectiveFrom，預設 2027-01-01）；
  // 報告崗位沒有填 RequiredRoles ⇒ 完全沒有影響
  [RULE_IDS.ANNOUNCE_SAME_AS_CHAIR]: true,
  [RULE_IDS.ANNOUNCE_CHAIR_OTHER]: true,
  // 第一百一十八輪批次 ZC 組：同一季平均分配——預設開啟，由生效日期起
  [RULE_IDS.POST_SPREAD]: true,
  // 第一百二十二輪批次 DA 組：合堂主日跟主席——預設開啟，由生效日期起；沒有合堂主日 ⇒ 完全沒有影響
  [RULE_IDS.COMBINED_FOLLOW_CHAIR]: true
};

/**
 * 排表計分的三個量級，全部可在 Config 覆寫（見 CONFIG_KEYS.SCORE_*）。
 * 這裡只是 Config 沒有設定時採用的預設值，程式一律經 readScoreWeights_() 取值。
 *
 * 參考關係：SOFT_QUARTER_DISTRIBUTION 的扣分約 40、SOFT_MAX_PER_QUARTER 約 60。
 * 獎勵分大於 40 才能突破「每季平均 3.3 次」的壓制；大於 60 則會連個人季度上限也蓋過。
 */
const SCORE_DEFAULTS = {
  CHAIR_DUAL_BONUS: 30,
  PREFERENCE_BONUS: 50,
  SELECTION_WEIGHT: 45,
  // 第一百一十八輪批次 ZC 組：同一季平均分配，每多做一次扣幾多分（按量度決定）
  POST_SPREAD: 200,
  // 第一百一十九輪批次 AB 組：這一季未做過該崗位的人，之後機會愈少愈早排（強度 ÷（1＋之後可以做的主日數））
  POST_SCARCITY: 300
};

/**
 * 第二十六輪批次階段 C：排表偏好每一級（`Adjust` 每 ±1）嘅分數量級。
 *
 * 量級點揀：同 `SELECTION_WEIGHT`（45）同一個數量級，令一級偏好大致等於
 * 「壓過一次選人偏好」，即係大約一次派工嘅分別。太細（例如 5）幾乎冇效果、
 * 太大（例如 500）就會變成一條實際上唔可以違反嘅硬規則——而
 * `Adjust` **設計上係 soft**，永遠唔可以壓過硬規則。
 *
 * ⚠️ 就算調到好大都**唔可能**壓過硬規則：硬規則係喺
 * `clean = scored.filter(!hasHard)` 嗰度**先隔走**候選人，
 * 之後先比分數。所以呢個數字只影響「合規嘅人之間邊個優先」。
 */
const PERSON_POST_WEIGHT_STEP = 45;

/** `Adjust` 容許嘅範圍。超出範圍嘅行會被當成資料錯誤，唔會靜靜夾到範圍內。 */
const PERSON_POST_WEIGHT_MIN = -3;
const PERSON_POST_WEIGHT_MAX = 3;

/** 第一百一十八輪批次 ZD 組：`TargetCount`（固定目標次數）容許的範圍。 */
const PERSON_POST_TARGET_MIN = 0;
const PERSON_POST_TARGET_MAX = 8;

/**
 * 第一百一十八輪批次 ZD 組：已達目標次數（TargetCount，或者 Adjust 是負數）仍要再排時的扣分，每多一次再加 PERSON_POST_WEIGHT_STEP。
 * 要大過平均分配的上限（POST_SPREAD_PENALTY_CAP）加一般軟規則扣分，名單上其他當日可以做的人才會先做；
 * 不會勝過準硬規則——見 `keepSoftAdjustBelowSemi_()`。
 */
const PERSON_POST_TARGET_REACHED_PENALTY = 700;

/** 診斷用的 trace 每格最多記錄多少個候選人。 */
const TRACE_CANDIDATE_LIMIT = 6;

/**
 * RosterAssignments 的 AssignSource 欄可能出現的值。
 *
 * ⚠️ `FORCED` 是**歷史值，新生成的職事表不會再出現**：階段 A（Opus 深度輪）
 * 修正了 pickPerson_()——原本在「候選人池非空、但每個人都違反至少一條 HARD
 * 規則」時會硬派違規最輕的一個並標記 FORCED，即場造成硬規則違反；現在改為
 * 留空並發出警告（見 Generator.gs 的 pickPerson_() 說明）。
 *
 * 這個值**刻意保留不移除**：修正之前生成的版本（已經寫進 RosterAssignments
 * 的歷史資料）可能仍然含有 AssignSource=FORCED 的列，顯示層
 * （RosterWriter.gs 的 applyCellMarks_()、WebApp.gs 的 apiGetRosterGrid()）
 * 要繼續認得它，否則翻查舊版本時那些格會顯示不正常。
 */
const ASSIGN_SOURCE = {
  AUTO: 'AUTO',
  FORCED: 'FORCED',
  SKIPPED: 'SKIPPED',
  LOCKED: 'LOCKED',
  MANUAL: 'MANUAL',
  FINE_TUNED: 'FINE_TUNED',
  // 第九十八輪批次 YA 組：開季前預先安排（〔預先安排領詩、司琴〕）直接放入的格——人決定的
  PREASSIGNED: 'PREASSIGNED'
};

/**
 * 第六十三輪批次 K 組：**邊啲來源係「人決定嘅」。**
 *
 * `MANUAL`　幹事喺 grid 改、經「填講員／翻譯／獻花」寫入、申報指定嘅人
 * `LOCKED`　幹事喺 `Locks` 預先鎖定
 *
 * 其餘（`AUTO`／`FORCED`／`FINE_TUNED`）係系統自己揀嘅人。
 *
 * ⚠️ 用途只得一個：`isNoAutoGenerateViolation_()`（Generator.gs）。
 * `AutoGenerate = FALSE` 嘅崗位（講員／翻譯／獻花）本來就係**要人手填**，
 * 人手填咗唔係違反——系統自己排咗先係。
 */
const HUMAN_ASSIGN_SOURCES = [ASSIGN_SOURCE.MANUAL, ASSIGN_SOURCE.LOCKED, ASSIGN_SOURCE.PREASSIGNED];

/**
 * Quarters.Stage 欄可能出現的值：四階段流程的狀態機，只能依此順序前進，不可倒退。
 * REQUESTS_APPLIED 可以重複停留（步驟 3「套用修改申報」可以執行多次）。
 * Stage 只可由 FourStageFlow.gs 的四個步驟函式改動，其他地方一律只讀。
 */
const QUARTER_STAGE = {
  DRAFT: 'DRAFT',
  REVIEW_SENT: 'REVIEW_SENT',
  REQUESTS_APPLIED: 'REQUESTS_APPLIED',
  OFFICIAL_SENT: 'OFFICIAL_SENT'
};

/** QUARTER_STAGE 的順序，索引越大代表越後面的階段；requireQuarterStage_() 用來檢查合法性。 */
const QUARTER_STAGE_ORDER = [
  QUARTER_STAGE.DRAFT,
  QUARTER_STAGE.REVIEW_SENT,
  QUARTER_STAGE.REQUESTS_APPLIED,
  QUARTER_STAGE.OFFICIAL_SENT
];

/** Requests.RequestType 欄可能出現的兩個值（下拉選單直接顯示這兩個中文字串）。 */
const REQUEST_TYPE = {
  CANNOT_SERVE: '不能服侍',
  DESIGNATED_SERVE: '指定服侍'
};

/** Requests.Status 欄可能出現的值。留空視同 PENDING（見 RequestsApply.gs）。 */
const REQUEST_STATUS = {
  PENDING: 'PENDING',
  APPLIED: 'APPLIED',
  REJECTED: 'REJECTED',
  NEEDS_INPUT: 'NEEDS_INPUT'
};

/** 職事表 grid 工作表第 2 行機器鍵中，日期相關欄位的固定鍵名。 */
const GRID_KEYS = {
  DATE: '_DATE',
  WEEK: '_WEEK',
  TYPE: '_TYPE'
};

/** 職事表 grid 工作表的標示底色。 */
const GRID_COLORS = {
  HEADER: '#D9EAD3',
  WARNING: '#FFF2CC',
  FORCED: '#F9CB9C',
  SKIPPED: '#EFEFEF',
  SPECIAL_SKIP: '#D9D2E9',
  STATS_HEADER: '#D9D9D9',
  PERSONAL_HIGHLIGHT: '#CFE2F3'
};

/**
 * 核對報告用的歷史基準值（來自 2025 T1 – 2026 T3 的實際服侍記錄）。
 * 平均次數與每季上限另有 RuleSettings 的 TargetValue 可查，此處只保留人數基準。
 */
const HISTORICAL_BASELINE = {
  PEOPLE_COUNT: 62,
  AVG_PER_PERSON: 3.3,
  MAX_PER_PERSON: 8,
  PEOPLE_TOLERANCE_RATIO: 0.2
};

/**
 * 歷史上每季服侍次數的實際分佈：{次數: 人數}，合計 62 人、平均 3.3、最高 8。
 *
 * 注意這個分佈明顯右偏，不是集中在平均值附近：
 * 大部分人每季只服侍 1–3 次，另有一小群核心事奉人員做到 7–8 次。
 * 所以「每人上限 = 全體平均」的做法會同時壓住核心事奉人員的次數與兼任比例。
 */
const HISTORICAL_BASELINE_DISTRIBUTION = {
  1: 17, 2: 11, 3: 14, 4: 7, 5: 2, 6: 1, 7: 3, 8: 7
};

/** 電郵寄送的階段。 */
const MAIL_STAGES = {
  GENERATE: 'GENERATE',
  REMIND: 'REMIND',
  OFFICIAL: 'OFFICIAL',
  RESEND: 'RESEND',
  REVIEW: 'REVIEW',
  // 第一百二十五輪批次 GC 組：〔貼上指令〕寄給提交的人自己的信，不是寄給事奉人員或堂委的紀錄
  RESULT: 'RESULT'
};

/**
 * 階段代號對應嘅中文顯示名。**只用喺畀人睇嘅字**，唔參與任何比對。
 *
 * ⚠️ 第四十六輪批次 B3 組：寄出紀錄要逐行寫住「寄咗邊一種」。
 * 喺畫面寫死一份對照表就會同呢度分岔，而分岔嘅後果係
 * 一個階段顯示成一串英文代號。
 */
const SEND_STAGE_LABELS_TC = {
  GENERATE: '生成通知',
  REMIND: '提醒',
  OFFICIAL: '正式發出給全體',
  RESEND: '改動後重發',
  REVIEW: '寄給堂委審閱',
  RESULT: '結果通知（只寄給提交的人自己）'
};

/**
 * EmailRecipients.Role 欄可能出現的值，供四階段流程的「步驟 2：寄給堂委審閱」判斷
 * 收件人。REVIEWER＝這次要收到審閱信；ALL＝一般收件人（沿用既有 Stage 欄的邏輯，
 * 不受這個新概念影響）。
 */
const RECIPIENT_ROLE = {
  REVIEWER: 'REVIEWER',
  ALL: 'ALL'
};

/** SendLog 的 Status 欄可能出現的值。 */
const MAIL_STATUS = {
  SENT: 'SENT',
  DRY_RUN: 'DRY_RUN',
  SKIPPED_NO_EMAIL: 'SKIPPED_NO_EMAIL',
  SKIPPED_UNCHANGED: 'SKIPPED_UNCHANGED',
  FAILED: 'FAILED',
  ERROR_PDF: 'ERROR_PDF',
  ERROR_PDF_MISSING: 'ERROR_PDF_MISSING',
  // 第六十七輪批次 AF 組：匯入人手編好的職事表時幹事話「已經在系統外寄給全體」——
  // 系統**冇寄過**，只係為每一位有派工嘅人寫一行基準（hash 照現有算法），
  // 令之後「改動後重發」只寄真正改咗嘅人、補寄唔會當佢哋未收到。
  EXTERNAL: 'EXTERNAL'
};

/**
 * 第三十三輪批次階段 A：步驟 5「改動後重發」判定「這個人為什麼要收信」的理由。
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️ 這個列舉存在的理由：**上游決定，下游執行。**
 * ─────────────────────────────────────────────────────────────────────
 *
 * `computeResendDiff_()`（ResendFlow.gs）是「誰要收信」的唯一真相來源。
 * 它已經知道每一個人要收信的原因，`deliverOne_()`（Mailer.gs）**不可以
 * 重新判斷一次**——第三十二輪的實測就是被這件事咬到：`deliverOne_()`
 * 自己用 hash 再判斷一次，把上游已經決定要寄的人擋了下來，
 * 令「補上電郵之後的第一封信」永遠寄不出去。
 *
 * 用具名理由而不是一個 `forceSend` 布林值：日後一定會有第三、第四種
 * 「內容沒變但仍然要寄」的情況（例如範本文字改了、個人 PDF 重新產生過），
 * 到時只需要在這裡加一個值，不需要再想一次布林值的語意該不該反轉。
 * 理由本身也是可以寫進報告與 SendLog 給人看的文字。
 */
const RESEND_NOTIFY_REASON = {
  /** 派工內容跟上次寄出時不同（hash 變了）——步驟 5 最常見的情況。 */
  ASSIGNMENT_CHANGED: 'ASSIGNMENT_CHANGED',
  /**
   * 派工內容一格都沒變，但上次因為 NameMapping 查無電郵被略過
   * （`SKIPPED_NO_EMAIL`），而現在電郵已經補上。
   * 對這個人來說這其實是**第一次**真正收到通知，不可以因為內容沒變而略過。
   */
  FIRST_NOTIFY_AFTER_EMAIL_ADDED: 'FIRST_NOTIFY_AFTER_EMAIL_ADDED',
  /**
   * 第八十一輪批次 HB 組：上一次正式發出／改動後重發嗰一版**冇任何安排**（所以當時冇收信），
   * 今次新加入咗崗位。冇舊 hash 都一定要寄——佢就係〔變動的人〕最需要通知嘅人。
   */
  NEW_ASSIGNMENT: 'NEW_ASSIGNMENT'
};

/** 第八十一輪批次 HB 組：新加入嘅人喺〔變動的人〕／改動後重發確認窗「原本：」嗰一行。 */
const RESEND_NEW_JOINER_PREVIOUS_TEXT = '（上一次沒有安排）';

/**
 * 第八十二輪批次 II 組（Ivan 決定）：幹事介面唔再有任何「重新生成初稿」。
 * 一季已經生成過、要重來或者回到之前嘅內容 ⇒ 統一指去呢兩個入口（前端 `REDO_QUARTER_HINT` 同一句）。
 */
const REDO_QUARTER_HINT_TEXT = '要整季重來，用「常用設定 ▸ 整季重設」之後再生成；'
  + '要回到之前的內容，用第 2 步版本下拉〔用這一版作起點〕';

/**
 * 第三十三輪批次階段 A2：`readLastSendRecordByPerson_()`（Mailer.gs）認定
 * 「這個人上一次已經確實被處理過」的 Status 白名單，以及每一個的理由。
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️ 抽成常數的理由：這份名單原本只寫在 `readLastSendRecordByPerson_()`
 * 的檔頭註解裡，是一段隨時會跟程式碼脫節的散文。而它決定的是
 * 「步驟 5 拿什麼當比對基準」——基準錯了，整個步驟 5 就會靜靜地
 * 重複騷擾人或者永遠漏掉人，兩種都沒有錯誤訊息。
 * ─────────────────────────────────────────────────────────────────────
 *
 * | Status | 收不收 | 理由 |
 * | --- | --- | --- |
 * | `SENT` | ✅ | 真正寄出成功。 |
 * | `DRY_RUN` | ✅ | 模擬模式下完整計算過派工與 hash，只是沒有真的寄。 |
 * | `SKIPPED_NO_EMAIL` | ✅ | 查無電郵而略過，但派工與 hash 一樣完整計算過。**必須收**：不收的話，一個本來就沒有電郵、派工又完全沒變的人，會因為「查不到基準」被永遠誤判成「有改動」而重複出現。 |
 * | `SKIPPED_UNCHANGED` | ✅ | 第三十三輪階段 A 修好 `deliverOne_()` 之後，這個狀態的意思才變乾淨：「上一輪確實有基準、而且真的沒有改動」。詳見 `docs/系統範圍稽核.md` 第三十三輪階段 A2 的判斷。 |
 * | `EXTERNAL` | ✅ | 第六十七輪 AF 組：匯入人手編好的職事表時幹事聲明「已在系統外寄給全體」。系統沒有寄，但那一版的派工與 hash 完整算過，正正就是要拿來做之後「只寄有改動的人」的基準。 |
 * | `FAILED`／`ERROR_PDF`／`ERROR_PDF_MISSING` | ❌ | 處理中途出錯，當時算出來的 hash 可能不完整或不可信，不可以當下次比對的基準。 |
 *
 * ⚠️ 加新 Status 到 `MAIL_STATUS` 時，一定要回來這裡決定它算不算基準。
 * `tests/resend_baseline_statuses.test.js` 會擋住「加了新 Status 但沒有在這裡表態」。
 */
const RESEND_BASELINE_STATUSES = [
  MAIL_STATUS.SENT,
  MAIL_STATUS.DRY_RUN,
  MAIL_STATUS.SKIPPED_NO_EMAIL,
  MAIL_STATUS.SKIPPED_UNCHANGED,
  MAIL_STATUS.EXTERNAL
];

/**
 * `RESEND_BASELINE_STATUSES` 刻意排除的 Status 與理由（給測試對照用，
 * 令「漏了表態」與「刻意排除」可以分辨）。
 */
const RESEND_NON_BASELINE_STATUSES = {
  FAILED: '寄送失敗，當時的 hash 未必完整',
  ERROR_PDF: '個人 PDF 產生失敗，當時的派工計算可能中斷',
  ERROR_PDF_MISSING: '個人 PDF 缺件，同上'
};

/**
 * 追加階段 AO：computeAssignmentHash_()（Mailer.gs）給「沒有任何派工」的人用的固定
 * 標記，取代原本回傳的空字串。原因：SendLog.AssignmentHash 欄若寫入空字串，跟這一欄
 * 「從來沒有被寫過」的真正空白儲存格在讀出來時完全無法分辨（兩者 getValues() 都是
 * ''），這種歧義在步驟 5「改動後重發」逐輪比對 hash 時會變成脆弱的隱性假設。改用這個
 * 固定、非空、跟真正的 16 位十六進位雜湊明顯不同的字串，讀寫兩邊都用同一個常數比對，
 * 不再依賴空字串巧合相等。
 */
const ASSIGNMENT_HASH_EMPTY = 'NO_ASSIGNMENTS';

/**
 * 會眾編號前綴對照的預設值，格式為「前綴:堂會:身分」。
 * Config 的 HWCAS_CONGREGATION_PREFIXES 一旦設定就以 Config 為準，此處只是後備。
 */
const HWCAS_CONGREGATION_PREFIX_DEFAULT = [
  '10:粵語堂:會友',
  '15:粵語堂:非會友',
  '30:英語堂:會友',
  '35:英語堂:非會友',
  '50:國語堂:會友',
  '55:國語堂:非會友'
];

/** NameMapping_Draft 工作表的欄位名稱。 */
const DRAFT_COLUMNS = {
  HWCAS_ROW: 'HWCAS 行號',
  HWCAS_NAME: 'HWCAS 姓名',
  HWCAS_EMAIL: 'HWCAS 電郵',
  MEMBER_NO: '會眾編號',
  LAST_ATTENDANCE: '最後出席',
  MEETING_POINT: '聚會點',
  PERSON_ID: 'PersonID',
  NAME_TC: 'NameMapping 姓名',
  EXISTING_EMAIL: '現有電郵',
  MATCH_TYPE: '配對結果',
  ACTION: '建議動作',
  NOTE: '備註'
};

/** HWCAS 電郵來源在 NameMapping.EmailSource 欄的標示值。 */
const EMAIL_SOURCE_HWCAS = 'HWCAS';

/** 試算表的地區設定（紐西蘭），令日期以 dd/MM/yyyy 而非美式 MM/dd/yyyy 顯示。 */
const SPREADSHEET_LOCALE_NZ = 'en_NZ';

/** 已套用的 fine-tune 提案封存工作表名稱。 */
const FINETUNE_ARCHIVE_SHEET = 'FineTuneProposals_Archive';

/**
 * 自動排程動作在 AuditLog 使用的 Action 值。GENERATE／REMIND 由 Trigger.gs 的
 * judgeGenerateAction_()／judgeRemindAction_() 使用，分別對應「同一季只成功
 * 生成一次初稿」與「目前這個 Stage 提醒過幾次、今天提醒過沒有」的判斷——REMIND
 * 的 AuditLog TargetKey 是 `quarterId + '|' + stage`，不是單純 quarterId，
 * 見 judgeRemindAction_() 與 readReminderLog_()。
 * OFFICIAL 追加階段 N 之後不再由自動排程使用（正式發出永遠只能由幹事手動觸發），
 * 保留這個值只是為了跟 Config 的 LEAD_DAYS_OFFICIAL 命名對應，不代表還有程式碼
 * 會拿它去查 AuditLog；真正阻擋自動觸發 OFFICIAL 的是 Trigger.gs 的
 * assertOfficialNotFromAutomationTrigger_()，寫入 AuditLog 時用的是另一個獨立的
 * 'OFFICIAL_BLOCKED_FROM_TRIGGER' 字串，不是這裡的 OFFICIAL。
 */
const AUTOMATION_ACTIONS = {
  GENERATE: 'TRIGGER_GENERATE',
  REMIND: 'TRIGGER_REMIND',
  OFFICIAL: 'TRIGGER_OFFICIAL'
};

/** 未填寫資料時常見的佔位文字標記，validateSetup_() 用來偵測未完成設定的欄位。 */
const PLACEHOLDER_MARKER = '請填入';

/** HWCAS 配對初稿的配對結果類型。 */
const HWCAS_MATCH = {
  EXACT: 'EXACT',
  ALIAS: 'ALIAS',
  AMBIGUOUS: 'AMBIGUOUS',
  NONE: 'NONE',
  MISSING_IN_HWCAS: 'MISSING_IN_HWCAS',
  /** 第九十三輪批次 TC 組：出席系統的名字是 4 個中文字，去掉第一個字（例如夫姓）之後剛好配到一個人。**只作候選。** */
  SURNAME_DROPPED: 'SURNAME_DROPPED'
};

/**
 * FineTuneProposals 的 Decision 欄可能出現的值，與資料表 schema 一致。
 * PENDING = 未決定；KEEP_MANUAL = 保留幹事的改動；
 * ACCEPT_SUGGESTED = 採用系統建議；REVERT_ORIGINAL = 還原為系統原本排的人。
 */
const FINETUNE_DECISION = {
  PENDING: 'PENDING',
  KEEP_MANUAL: 'KEEP_MANUAL',
  ACCEPT_SUGGESTED: 'ACCEPT_SUGGESTED',
  REVERT_ORIGINAL: 'REVERT_ORIGINAL'
};

/**
 * 即使級別是 SOFT，fine-tune 仍要回報的規則。
 *
 * 幹事人手改動有可能令某人超出每季次數上限，但 SOFT_MAX_PER_QUARTER 的級別是 SOFT，
 * 預設會被 findStateViolations_ 的 HARD／SEMI_HARD 過濾掉，變成完全不提示。
 * 這些規則回報時 Severity 仍維持 SOFT，不會污染核對報表的硬規則統計。
 */
const FINETUNE_REPORTED_SOFT_RULES = [
  RULE_IDS.MAX_PER_QUARTER
];

/** Decision 欄下拉選單的選項次序。 */
const FINETUNE_DECISION_OPTIONS = [
  FINETUNE_DECISION.PENDING,
  FINETUNE_DECISION.KEEP_MANUAL,
  FINETUNE_DECISION.ACCEPT_SUGGESTED,
  FINETUNE_DECISION.REVERT_ORIGINAL
];

/**
 * grid 格內代表「沒有派人」的佔位文字。
 * 比對幹事改動時，這些文字與空白一律視為相同，否則整季幾十個留空格會被誤判為人手改動。
 */
const GRID_PLACEHOLDER_TEXTS = ['待確認', '另行安排', '-', '—', '－', 'N/A', 'n/a'];

const CACHE_KEYS = {
  CONFIG: 'roster_config_cache'
};

const CACHE_DURATIONS = {
  CONFIG_SECONDS: 300
};

/**
 * Config 工作表中所有 Key 的名稱。程式一律透過此處存取，不直接寫字面值。
 */
const CONFIG_KEYS = {
  LEAD_DAYS_GENERATE: 'LEAD_DAYS_GENERATE',
  // 追加階段 Q：LEAD_DAYS_REMIND 查證後確認是死 Key（唯一讀它的
  // computeAutomationSchedule_() 算出來的 remindDate 從沒有任何呼叫端使用），
  // 已依你的決定移除註冊，連同種子清單（ConfigSeed.gs）一併移除。
  // REMIND 當時重新定義為「Stage 卡在 REVIEW_SENT 太久」的提醒，不再是日期概念。
  // 第三輪批次的下一輪（新一批 A-F 階段 B）再擴大：REMIND 現在涵蓋
  // DRAFT／REVIEW_SENT／REQUESTS_APPLIED 三種停滯情境（不只 REVIEW_SENT 一種），
  // 且新增 REMIND_DEADLINE_DAYS 這個獨立維度（見下）——但這次新增的死線判斷
  // 用的是 OfficialSendOn／LEAD_DAYS_OFFICIAL 算出來的日期，不是重新加回
  // LEAD_DAYS_REMIND，兩者概念不同：LEAD_DAYS_REMIND 是「季度開始後第幾日」，
  // 這次的死線判斷是「距離實際正式發出日期還有幾日」，語意更直接、也不需要
  // 復活一個已經查證過是死 Key 的東西。詳見 Trigger.gs 的 judgeRemindAction_()。
  LEAD_DAYS_OFFICIAL: 'LEAD_DAYS_OFFICIAL',
  REMIND_STUCK_DAYS: 'REMIND_STUCK_DAYS',
  REMIND_STUCK_MAX_COUNT: 'REMIND_STUCK_MAX_COUNT',
  // 新增：REMIND 的「死線接近」維度門檻（天數）。距離 Quarters.OfficialSendOn
  // （缺省時退回 Config 的 LEAD_DAYS_OFFICIAL 從 StartDate 推算）少於這個天數、
  // 而 Stage 仍未到 OFFICIAL_SENT，不論目前是哪個 Stage 都會觸發提醒——這是
  // 系統範圍需求第 3 項「季初前 4 週 +2 日寄提醒」的現代版本，對象改成只提醒
  // 幹事（不是事奉人員），見 docs/系統範圍稽核.md。
  REMIND_DEADLINE_DAYS: 'REMIND_DEADLINE_DAYS',
  // 第二十五輪批次階段 A：到期自動生成初稿嘅總開關，預設 FALSE（關）。
  //
  // 點解預設關：真正操作系統嘅人唔識電腦。「系統靜靜幫你做咗一件事」
  // 比「你撳個掣先會發生」難教好多——幹事開頁見到已經有咗一份初稿，
  // 佢冇辦法分辨「係我上次撳咗」定「係系統自己做」，亦唔知應該信邊個。
  // 改成人手撳之後，**系統唔會自己動任何嘢**，全部行動由幹事發起。
  //
  // ⚠️ 自動生成嗰條程式碼路徑**完全冇刪**，只係喺入口加咗呢道開關。
  // 嗰條路徑已經測試過，將來想開返就改呢個值即刻有；而且符合本專案
  // 「一切須可配置，不可寫死」嘅原則——「唔要自動生成」係一個**決定**，
  // 唔應該用「刪走程式碼」去表達，否則改主意就要重新寫一次。
  //
  // 失去嘅安全網（幹事放假／病咗就冇人生成）由提醒 trigger 補返：
  // GenerateOn 到期而仍然冇任何版本，會每日提醒幹事去撳掣，見 Trigger.gs。
  TRIGGER_AUTO_GENERATE: 'TRIGGER_AUTO_GENERATE',
  // 第二十五輪批次階段 D：幹事介面嘅網址，供提醒信附連結用。
  //
  // 點解要一個 Config key 而唔係喺程式碼度問：呢個專案有兩個部署
  // （事奉人員個人連結、幹事介面），`ScriptApp.getService().getUrl()` 只會回
  // 其中一個，而且喺 trigger 執行環境回嘅可能係 head 部署。
  // **一條打唔開嘅連結對一個唔識電腦嘅人比冇連結更差**——佢會以為系統壞咗。
  //
  // 所以唔靠估：由管理員部署完之後貼一次。留空就唔附連結（只附試算表）。
  WEBAPP_STEWARD_URL: 'WEBAPP_STEWARD_URL',
  // 第四十一輪批次 E 組：**事奉人員**部署嘅 `/exec` 網址（個人專屬連結用）。
  //
  // 同上面嗰個一樣，唔靠 `ScriptApp.getService().getUrl()` 去估——
  // 呢個專案有兩個部署，嗰個函式只會回其中一個，而喺 trigger 環境
  // 回嘅可能係 head 部署。
  //
  // 個人連結嘅格式：`<呢個網址>?p=<PersonalLinkToken>&q=<QuarterID>`。
  // 留空 ⇒ 每一封信都唔會有個人專屬連結，而寄出報告會講明有幾多位
  // 收唔到（唔可以靜靜略過）。
  WEBAPP_VOLUNTEER_URL: 'WEBAPP_VOLUNTEER_URL',
  // 第十七輪批次階段 C：T1～T4 各自由邊個月開始（逗號分隔嘅四個月份數字）。
  //
  // 點解要放 Config 而唔係寫死：教會嘅季度劃分未必係日曆季度（可能係學期制
  // 或者財政年度）。原本 `QUARTER_TERM_START_MONTH`（NewQuarterWizard.gs）
  // 係寫死嘅常數，改一次要改程式、重新 push——而呢個係一個**純粹嘅教會慣例**，
  // 完全應該由幹事自己喺試算表決定。預設值 `1,4,7,10` 就係原本寫死嗰套
  // （T1=1-3月、T2=4-6月、T3=7-9月、T4=10-12月），所以唔設定嘅話行為不變。
  QUARTER_TERM_START_MONTHS: 'QUARTER_TERM_START_MONTHS',
  // 第七十五輪批次 CB 組：提前幾多個月自動建立未來季度（Quarters＋ServiceDates）。
  // 幹事介面載入時、每日自動排程、進階與診斷〔建立未來季度〕都用（見 AnnualQuarters.gs）。
  QUARTER_LOOKAHEAD_MONTHS: 'QUARTER_LOOKAHEAD_MONTHS',
  // 第十六輪批次階段 D：提醒幹事「呢一季仲有未確認日期嘅特殊主日」嘅提前日數。
  // 距離自動生成日期（computeAutomationSchedule_() 算出嘅 generateDate）
  // 仲有唔夠呢個日數、而該季 SpecialSundays 有 Confirmed=FALSE 嘅列，
  // 就會觸發提醒。預設 7 日（生成前一星期），符合教會新規則第 5 條
  // 「5 月嗰次合堂要出表時先確認」——出表前一星期問，仲有時間去問。
  REMIND_UNCONFIRMED_SPECIAL_DAYS: 'REMIND_UNCONFIRMED_SPECIAL_DAYS',
  // 第七十五輪批次 CC 組（Ivan 決定）：特別主日完全拿走。FALSE（預設）⇒ 生成、調整、核對、匯入、
  // 開季前準備清單、圖例全部**唔讀** `SpecialSundays`，每一週照常排所有崗位。工作表同資料照留。
  // 每週標題（浸禮崇拜、堂慶……）改為由幹事喺職事表「類型」欄直接改（存 `ServiceDates.Title`）。
  SPECIAL_SUNDAYS_ENABLED: 'SPECIAL_SUNDAYS_ENABLED',
  SEND_HOUR_LOCAL: 'SEND_HOUR_LOCAL',
  SEND_WEEKDAY_GUARD: 'SEND_WEEKDAY_GUARD',
  SYS_TIMEZONE: 'SYS_TIMEZONE',
  SYS_LOCALE: 'SYS_LOCALE',
  SYS_TIMESTAMP_FORMAT: 'SYS_TIMESTAMP_FORMAT',
  ROSTER_SPREADSHEET_ID: 'ROSTER_SPREADSHEET_ID',
  ROSTER_DRIVE_FOLDER_ID: 'ROSTER_DRIVE_FOLDER_ID',
  // 第七十輪批次 AW 組：《職事表系統使用指南》嘅網址（「系統出問題時怎樣做」彈窗用）。
  // 預設空白；有值就顯示連結，空白就寫指南章名。
  USER_GUIDE_URL: 'USER_GUIDE_URL',
  SCRIPT_ACCOUNT_EMAIL: 'SCRIPT_ACCOUNT_EMAIL',
  DRY_RUN: 'DRY_RUN',
  HWCAS_SPREADSHEET_ID: 'HWCAS_SPREADSHEET_ID',
  HWCAS_MEMBERS_SHEET: 'HWCAS_MEMBERS_SHEET',
  HWCAS_READ_COLUMNS: 'HWCAS_READ_COLUMNS',
  HWCAS_COL_NAME: 'HWCAS_COL_NAME',
  HWCAS_COL_EMAIL: 'HWCAS_COL_EMAIL',
  HWCAS_COL_MEMBER_NO: 'HWCAS_COL_MEMBER_NO',
  HWCAS_COL_LAST_ATTENDANCE: 'HWCAS_COL_LAST_ATTENDANCE',
  HWCAS_COL_MEETING_POINT: 'HWCAS_COL_MEETING_POINT',
  HWCAS_CONGREGATION_PREFIXES: 'HWCAS_CONGREGATION_PREFIXES',
  MAIL_SENDER_NAME: 'MAIL_SENDER_NAME',
  MAIL_REPLY_TO: 'MAIL_REPLY_TO',
  MAIL_ADMIN_NOTIFY: 'MAIL_ADMIN_NOTIFY',
  MAIL_SUBJECT_PREFIX: 'MAIL_SUBJECT_PREFIX',
  MAIL_SUMMARY_DATE_FORMAT: 'MAIL_SUMMARY_DATE_FORMAT',
  MAIL_SUMMARY_SEPARATOR: 'MAIL_SUMMARY_SEPARATOR',
  ATTACH_HIGHLIGHT_PERSONAL: 'ATTACH_HIGHLIGHT_PERSONAL',
  ATTACH_NAME_PATTERN: 'ATTACH_NAME_PATTERN',
  ATTACH_PAGE_ORIENTATION: 'ATTACH_PAGE_ORIENTATION',
  SYS_CONFIG_CACHE_SECONDS: 'SYS_CONFIG_CACHE_SECONDS',
  PDF_EXPORT_MAX_RETRIES: 'PDF_EXPORT_MAX_RETRIES',
  PDF_EXPORT_RETRY_DELAY_MS: 'PDF_EXPORT_RETRY_DELAY_MS',
  PDF_EXPORT_PACING_MS: 'PDF_EXPORT_PACING_MS',
  // 追加階段 AG：PDF 匯出偶爾會回傳 HTTP 200 但內容是空白或截斷的檔案，
  // 這個門檻用來判斷「檔案是不是小得不正常」，見 PdfExport.gs 的 fetchWithRetry_()。
  PDF_MIN_SIZE_BYTES: 'PDF_MIN_SIZE_BYTES',
  // 第十九輪批次階段 C1：步驟 4 容許嘅個人 PDF 缺件比例上限
  STEP4_MAX_MISSING_PDF_RATIO: 'STEP4_MAX_MISSING_PDF_RATIO',
  // 第二十一輪批次階段 B：自我測試要驗邊一季。留空 = 用最近一個
  // 有生成過版本嘅季度（所以唔會過期）。
  SELF_TEST_QUARTER_ID: 'SELF_TEST_QUARTER_ID',
  // 第二十九輪批次階段 D：唔准做「全季流程演練」嘅季度（逗號分隔）。
  // ⚠️ 留空／未補建**唔等於冇保護**——`SeasonRehearsal.gs` 有一個寫死嘅
  // 預設清單，讀唔到就用嗰個。只靠 Config 嘅話，一個被清走嘅 key
  // 就等於保護消失，而畫面上完全睇唔出。
  REHEARSAL_PROTECTED_QUARTERS: 'REHEARSAL_PROTECTED_QUARTERS',

  // 第四十七輪批次 D 組：合堂主日預設跳過嘅崗位（逗號分隔 PostID）。
  //
  // 合堂嗰日，主席／講員／傳譯／領詩／司琴由另一堂帶領。呢件事每次都一樣，
  // 但系統一直交咗畀幹事逐次記得人手填 `SkipPostIDs`。
  //
  // ⚠️ 呢一格填成空白**係一個有意思嘅決定**（「我唔想任何合堂自動跳崗位」），
  // 所以空白就係空白，唔會退回內建預設——同下面嗰個相反。
  COMBINED_DEFAULT_SKIP_POST_IDS: 'COMBINED_DEFAULT_SKIP_POST_IDS',

  // 「補填合堂跳過崗位」絕對唔可以碰嘅季度（逗號分隔）。
  //
  // ⚠️ **另開一格，唔重用 `REHEARSAL_PROTECTED_QUARTERS`。**
  // 嗰一個守嘅係「演練唔可以碰邊幾季」，呢一個守嘅係「補填工具唔可以改
  // 邊幾季嘅資料」。今日啱啱好重疊，唔代表日後都重疊；共用一格嘅話，
  // 日後有人為咗演練而加減一季，就會靜靜連補填工具嘅保護範圍都改埋。
  //
  // ⚠️ 呢一格同上面相反：填成空白**唔會**變成「乜都唔保護」，仍然退回內建預設。
  COMBINED_BACKFILL_BLOCKED_QUARTERS: 'COMBINED_BACKFILL_BLOCKED_QUARTERS',

  // 第四十七輪批次 E 組：「⚠️⚠️ 重設季度測試資料」絕對唔可以碰嘅季度（逗號分隔）。
  //
  // ⚠️ 又係另開一格。呢一個守嘅係「清理唔可以清邊幾季」，
  // 同演練、同補填工具嗰兩格都係唔同嘅事。
  // ⚠️ 填成空白**唔會**變成「乜都唔擋」，仍然退回內建預設（`2026T4`）。
  QUARTER_RESET_BLOCKED_QUARTERS: 'QUARTER_RESET_BLOCKED_QUARTERS',

  // 第四十九輪批次 第 1 層：自測機專用嘅沙盒季度。
  //
  // ⚠️ 自測機每次開跑都會把佢**整季清乾淨**，所以呢一格填錯就係
  // 真係清咗一季真資料。開跑之前有三道閘（受保護清單 ×2、Stage）擋住，
  // 但最後一道防線仍然係呢一格填得啱。
  SELFTEST_QUARTER_ID: 'SELFTEST_QUARTER_ID',

  // 第六十一輪批次 C 組：亂行機跳唔跳過「好慢」嗰幾個動作。
  //
  // ⚠️ **一定要做成開關，唔可以寫死或者刪走嗰個動作。**
  // 「而家唔跑」同「以後都唔跑」係兩件事。刪走咗嘅話，
  // 兩個月之後冇人記得亂行機本來行過嗰條路。
  //
  // ⚠️ 亦都因為噉，報告開頭一定要印一行講明跳咗邊幾個——
  // 否則一份「50 步、零失敗」嘅報告會令人以為嗰條路驗過。
  MONKEY_SKIP_SLOW_ACTIONS: 'MONKEY_SKIP_SLOW_ACTIONS',
  PDF_BATCH_SIZE: 'PDF_BATCH_SIZE',
  // 階段 G 新增：sendStage_()／sendResendStage_() 每處理幾個收件人就把 SendLog
  // 寫入一次，縮小 Apps Script 逾時時遺失紀錄的範圍，見 Mailer.gs 的說明。
  SEND_LOG_FLUSH_BATCH_SIZE: 'SEND_LOG_FLUSH_BATCH_SIZE',
  // 第一百零九輪批次 SA 組：寄出路徑每一段的時間預算（毫秒）；超過就停，寫好 SendLog，由幹事介面接着寄（見 SendBatch.gs）
  SEND_TIME_BUDGET_MS: 'SEND_TIME_BUDGET_MS',
  // 第一百一十一輪批次 SI 組：每週備份主試算表（SpreadsheetBackup.gs）
  BACKUP_ENABLED: 'BACKUP_ENABLED',
  BACKUP_WEEKDAY: 'BACKUP_WEEKDAY',
  BACKUP_KEEP_COUNT: 'BACKUP_KEEP_COUNT',
  BACKUP_FOLDER_ID: 'BACKUP_FOLDER_ID',
  // 第一百一十四輪批次 UE 組：每週事奉提醒（WeeklyReminder.gs）
  WEEKLY_REMINDER_ENABLED: 'WEEKLY_REMINDER_ENABLED',
  WEEKLY_REMINDER_WEEKDAY: 'WEEKLY_REMINDER_WEEKDAY',
  PDF_REGENERATE_IF_EXISTS: 'PDF_REGENERATE_IF_EXISTS',
  GRID_NOT_APPLICABLE_LABEL: 'GRID_NOT_APPLICABLE_LABEL',
  GRID_PENDING_LABEL: 'GRID_PENDING_LABEL',
  GRID_PENDING_FILL_COLOR: 'GRID_PENDING_FILL_COLOR',
  // 第十輪批次階段 A 新增：草稿印俾堂委睇時的呈現設定。
  // GRID_GAP_LABEL＝「系統應該排但排不出」的格子文字（跟「待人手填」分開）；
  // GRID_SHOW_LEGEND＝是否在 grid 底部加圖例（連每一類的實際格數）；
  // GRID_FOOTER_NOTE＝表格最底的一句備註（對照現行人手職事表的聯絡人一行）。
  GRID_GAP_LABEL: 'GRID_GAP_LABEL',
  GRID_SHOW_LEGEND: 'GRID_SHOW_LEGEND',
  GRID_FOOTER_NOTE: 'GRID_FOOTER_NOTE',
  // 第四十二輪批次 C 組：**哪一季是真正要上線那一季。**
  //
  // Ivan 留了一個季度做真正上線（現時是 2027T1）。第 1 步指向它的時候，
  // 確認畫面要額外講一句，讓他撳之前知道自己動的是那一季。
  //
  // ⚠️ 不可以寫死在程式裡面——那是教會的資料，而且每年都不同。
  // 留空（預設）就完全不會出現那一句，行為同今日一模一樣。
  GO_LIVE_QUARTER_ID: 'GO_LIVE_QUARTER_ID',
  // 第四十一輪批次 F 組：PDF 只印職事表本身。
  //
  // Ivan 實測：「個人專屬連結、PDF……只要職事表本身就夠。
  // 不需要『圖例（本季實際格數）』、『本季服侍次數統計』。」
  //
  // ⚠️ 刻意做成「匯出的時候截住」而不是「不寫入 grid」：
  // 那兩段在**試算表上**是有用的（幹事自己核對格數、核對誰做得多），
  // 只是印出來給事奉人員的那一份不需要。不寫入的話，
  // 他連自己想看的時候都看不到，那是拿走一個他現在有的東西。
  PDF_ROSTER_ONLY: 'PDF_ROSTER_ONLY',
  // 階段 A 新增：特別主日（SpecialSundays.SkipPostIDs）跳過的格子專用標籤，
  // 跟「這個崗位本來就不自動生成」（講員／翻譯／獻花等）的 GRID_PENDING_LABEL
  // 區分開——同一個崗位平常會自動生成，只是「這一週」因為特別主日而跳過，
  // 語意跟「永遠不自動生成」不同，見 RosterWriter.gs 的 isSpecialSundaySkip_()。
  GRID_SPECIAL_SKIP_LABEL: 'GRID_SPECIAL_SKIP_LABEL',
  DEFAULT_MAX_PER_QUARTER: 'DEFAULT_MAX_PER_QUARTER',
  SELECTION_STRATEGY: 'SELECTION_STRATEGY',
  SELECTION_WEIGHT_HISTORICAL: 'SELECTION_WEIGHT_HISTORICAL',
  SCORE_CHAIR_DUAL_BONUS: 'SCORE_CHAIR_DUAL_BONUS',
  SCORE_PREFERENCE_BONUS: 'SCORE_PREFERENCE_BONUS',
  SCORE_SELECTION_WEIGHT: 'SCORE_SELECTION_WEIGHT',
  // 第一百一十八輪批次 ZC 組：SOFT_POST_SPREAD 的強度
  SCORE_POST_SPREAD: 'SCORE_POST_SPREAD',
  // 第一百一十九輪批次 AB 組：平均分配顧及之後還有沒有機會
  SCORE_POST_SCARCITY: 'SCORE_POST_SCARCITY',
  MULTIRUN_ATTEMPTS: 'MULTIRUN_ATTEMPTS',
  RANDOM_SEED: 'RANDOM_SEED',
  CARRY_OVER_WEEKS: 'CARRY_OVER_WEEKS',
  V0_PROTECT: 'V0_PROTECT',
  RESEND_ONLY_CHANGED: 'RESEND_ONLY_CHANGED',
  // 第七十七輪批次 EE 組：〔給所有人〕要唔要連辦公室等固定收件人（EmailRecipients）一齊寄
  SEND_ALL_INCLUDES_FIXED: 'SEND_ALL_INCLUDES_FIXED',
  // 第八十五輪批次 LF 組：季前資料自動寄出（每日檢查）開關
  PRESEASON_AUTO_SEND: 'PRESEASON_AUTO_SEND',
  // 第八十五輪批次 LF 組：季前資料在生成日之前幾日自動寄出
  PRESEASON_DAYS_BEFORE: 'PRESEASON_DAYS_BEFORE',
  // 第八十五輪批次 LF 組：季前資料的額外收件人
  PRESEASON_EXTRA_RECIPIENTS: 'PRESEASON_EXTRA_RECIPIENTS',
  // 第八十五輪批次 LE 組：〔合堂主日〕可選的種類（代號=名稱，逗號分隔）
  COMBINED_SERVICE_KINDS: 'COMBINED_SERVICE_KINDS',
  // 第一百一十八輪批次 ZB 組：合堂主日不自動排的崗位（PostID，逗號分隔）
  COMBINED_NO_AUTO_POST_IDS: 'COMBINED_NO_AUTO_POST_IDS',
  // 第一百二十二輪批次 DA 組：合堂主日由當日主席擔任的崗位（PostID，逗號分隔）
  COMBINED_FOLLOW_CHAIR_POST_IDS: 'COMBINED_FOLLOW_CHAIR_POST_IDS',
  // 第九十輪批次 QA 組：同日不兼任的崗位（PostID，逗號分隔）
  SAME_DAY_EXCLUSIVE_POST_IDS: 'SAME_DAY_EXCLUSIVE_POST_IDS',
  // 第九十輪批次 QB 組：詩班名單用哪一個 Posts 行（PostID，預設 CHOIR）
  CHOIR_GROUP_POST_ID: 'CHOIR_GROUP_POST_ID',
  // 第一百零五輪批次 RD 組：詩班獻詩日的例外、協唱
  CHOIR_SUNDAY_ALLOWED: 'CHOIR_SUNDAY_ALLOWED',
  WORSHIP_LEADER_POST_ID: 'WORSHIP_LEADER_POST_ID',
  // 第九十輪批次 QC 組：事奉人員在個人專屬連結申報不能服侍
  PERSONAL_UNAVAILABLE_QUARTERS_AHEAD: 'PERSONAL_UNAVAILABLE_QUARTERS_AHEAD',
  PERSONAL_UNAVAILABLE_DEADLINE_DAYS: 'PERSONAL_UNAVAILABLE_DEADLINE_DAYS',
  PERSONAL_UNAVAILABLE_NOTIFY: 'PERSONAL_UNAVAILABLE_NOTIFY',
  // 第九十四輪批次 UB 組：可以確認事奉人員申報（不能服侍）的人（電郵，逗號分隔；預設空白）。
  // 確認者＝這個名單＋可以修改的人；只在這個名單的人打開幹事介面只見到確認畫面。見 WebApp.gs。
  UNAVAILABLE_CONFIRMER_EMAILS: 'UNAVAILABLE_CONFIRMER_EMAILS',
  // 第一百零五輪批次 RB 組：申報不能服侍日子的時間表自動化
  UNAVAILABLE_INVITE_AUTO: 'UNAVAILABLE_INVITE_AUTO',
  UNAVAILABLE_INVITE_AUTO_FROM_QUARTER: 'UNAVAILABLE_INVITE_AUTO_FROM_QUARTER',
  UNAVAILABLE_INVITE_DAYS_BEFORE_GENERATE: 'UNAVAILABLE_INVITE_DAYS_BEFORE_GENERATE',
  LIST_CONFIRM_DAYS_BEFORE_INVITE: 'LIST_CONFIRM_DAYS_BEFORE_INVITE',
  UNAVAILABLE_REMIND_DAYS_BEFORE_DEADLINE: 'UNAVAILABLE_REMIND_DAYS_BEFORE_DEADLINE',
  UNAVAILABLE_QUIET_DURING_WINDOW: 'UNAVAILABLE_QUIET_DURING_WINDOW',
  FINETUNE_MAX_MOVES: 'FINETUNE_MAX_MOVES',
  WARN_ON_SEMI_HARD_BREAK: 'WARN_ON_SEMI_HARD_BREAK',
  // 追加階段 AV：Web UI 的總開關。預設 FALSE——即使已經 deploy 成 Web App，
  // doGet() 與全部 api* 函式都會拒絕運作，直到幹事自己把這格改成 TRUE。
  // 見 WebApp.gs 的 assertWebAppEnabled_()。
  WEBAPP_ENABLED: 'WEBAPP_ENABLED',
  // 追加階段 AV：Web UI 呼叫者白名單（電郵，逗號分隔）。留空時退回只允許
  // SCRIPT_ACCOUNT_EMAIL 那一個人——空白絕不代表「任何人皆可」。
  // 見 WebApp.gs 的 assertApiCallerAuthorized_()。
  WEBAPP_ALLOWED_EMAILS: 'WEBAPP_ALLOWED_EMAILS',
  // 第八十七輪批次 NB 組：只可以查看幹事介面的人（電郵，逗號分隔；預設空白）。見 WebApp.gs。
  WEBAPP_VIEWER_EMAILS: 'WEBAPP_VIEWER_EMAILS',
  // 第九十三輪批次 TF 組：幹事介面頁底顯示載入時間（預設 TRUE；程式預設值，不用寫入工作表也生效）
  WEBAPP_SHOW_LOAD_TIMINGS: 'WEBAPP_SHOW_LOAD_TIMINGS',
  // 第一百一十五輪批次 WC 組：幹事介面載入時每一個伺服器呼叫最多等幾秒（超過就顯示〔再試一次〕）
  WEBAPP_LOAD_TIMEOUT_SECONDS: 'WEBAPP_LOAD_TIMEOUT_SECONDS',
  // 第一百一十七輪批次 YB 組：狀態卡分成兩個同時進行的唯讀呼叫（預設 TRUE；FALSE ⇒ 照舊一個呼叫）
  WEBAPP_DASHBOARD_PARALLEL: 'WEBAPP_DASHBOARD_PARALLEL',
  // 第九十六輪批次 WC 組：幹事介面打開時（網址沒有 quarter）預設顯示的季度（預設空白＝下一季；程式預設值，不用寫入工作表）
  WEBAPP_DEFAULT_QUARTER: 'WEBAPP_DEFAULT_QUARTER',
  // 第一百二十六輪批次 HA 組：AI 助手自動收件（ChatInbox.gs、ChatInboxSource.gs）
  CHAT_INBOX_MODE: 'CHAT_INBOX_MODE',
  CHAT_INBOX_FOLDER_ID: 'CHAT_INBOX_FOLDER_ID',
  CHAT_INBOX_FILE_PREFIX: 'CHAT_INBOX_FILE_PREFIX',
  CHAT_INBOX_LOOKBACK_HOURS: 'CHAT_INBOX_LOOKBACK_HOURS',
  CHAT_INBOX_INTERVAL_MINUTES: 'CHAT_INBOX_INTERVAL_MINUTES',
  // 第九十八輪批次 YA 組：可以開季前預先安排的崗位（預設 WORSHIP,PIANO；程式預設值）
  PREASSIGN_POST_IDS: 'PREASSIGN_POST_IDS',
  // 第九十八輪批次 YB 組：已有版本之後開季前資料改動 ⇒ 電郵通知幹事（預設 TRUE；程式預設值）
  PRESEASON_CHANGE_NOTIFY: 'PRESEASON_CHANGE_NOTIFY',
  // 第一百零一輪批次 ZA-3：人手貼名字時可以去掉的結尾尊稱（預設 姊妹,弟兄,傳道,牧師,師母,執事,長老；程式預設值）
  NAME_HONORIFIC_SUFFIXES: 'NAME_HONORIFIC_SUFFIXES',
  // 第一百零一輪批次 ZE 組：第一階段開放範圍（LEADERS＝只開放給堂委、執事及幹事；ALL＝全部事奉人員）
  ROLLOUT_AUDIENCE: 'ROLLOUT_AUDIENCE',
  // 第一百零一輪批次 ZB 組：幹事通知「階段提醒」四種開關（預設 FALSE；關掉時只寫 AuditLog）
  ADMIN_NOTIFY_STAGE_REMINDERS: 'ADMIN_NOTIFY_STAGE_REMINDERS',
  // 第一百零一輪批次 ZB 組：幹事通知「沒有電郵名單」開關（預設 FALSE；關掉時只寫 AuditLog）
  ADMIN_NOTIFY_NO_EMAIL: 'ADMIN_NOTIFY_NO_EMAIL',
  // 第一百零一輪批次 ZB 組：電郵範本 {ContactName}（有修改要聯絡的人的稱呼；預設「幹事」）
  ROSTER_CONTACT_TC: 'ROSTER_CONTACT_TC',
  // 第一百零二輪批次 OA 組：寄出／公開職事表共用版面（RosterOutput.gs）
  ROSTER_OUTPUT_TITLE_PATTERN: 'ROSTER_OUTPUT_TITLE_PATTERN',
  ROSTER_OUTPUT_FOOTER_TC: 'ROSTER_OUTPUT_FOOTER_TC',
  ROSTER_OUTPUT_SHOW_COUNTS: 'ROSTER_OUTPUT_SHOW_COUNTS',
  ROSTER_OUTPUT_HIGHLIGHT_STYLE: 'ROSTER_OUTPUT_HIGHLIGHT_STYLE',
  // 第九輪批次階段 A：軟規則實測量度工具的三個判斷門檻（見 SoftRuleMetrics.gs）。
  // 刻意做成可配置而不是寫死——不同季度的人手鬆緊差很遠，「差多少才算偏離」
  // 本來就應該由幹事按實際情況調整。
  SOFT_METRIC_RATIO_TOLERANCE: 'SOFT_METRIC_RATIO_TOLERANCE',
  SOFT_METRIC_COUNT_TOLERANCE_RATIO: 'SOFT_METRIC_COUNT_TOLERANCE_RATIO',
  SOFT_METRIC_POST_USAGE_MIN_RATIO: 'SOFT_METRIC_POST_USAGE_MIN_RATIO',
  // 第九輪批次階段 B：候選人分數的「視為同分」容差，令 RANDOM_SEED 的
  // tieBreak 真正參與決勝（見 Generator.gs 的 compareCandidates_()／
  // pickEpsilonWinner_()）。**預設 0＝行為與加入這個 Key 之前完全一致**，
  // 要真的啟用必須由幹事自己改成非零值，而且應該先用「試算不同 epsilon
  // 的效果（唯讀）」在真實資料上比較過再改。
  SCORE_TIE_EPSILON: 'SCORE_TIE_EPSILON',
  // 第十一輪批次階段 A：一季一條固定連結。公開試算表檔案的命名樣板，
  // 支援 {QuarterID}。見 PublicRoster.gs。
  PUBLIC_ROSTER_FILE_NAME_PATTERN: 'PUBLIC_ROSTER_FILE_NAME_PATTERN',
  // 第十三輪批次階段 A4：公開/個人頁面日期欄嘅顯示格式。純字串代入
  // （{M}＝月、{d}＝日），刻意唔用 Utilities.formatDate()——後者要真正
  // GAS 環境，令產生呢個標籤嘅函式冧唔到再係純函式（見 RosterWriter.gs
  // 嘅 formatShortDateLabel_()）。實測發現寫死數字字串（例如 "3"）會被
  // Google 試算表自動判斷成數字格式顯示做 "3.0"，改用帶中文字嘅樣板
  // 令儲存格內容一定唔會被誤判成數字。
  PUBLIC_ROSTER_DATE_FORMAT: 'PUBLIC_ROSTER_DATE_FORMAT',
  // 第十三輪批次階段 A6：公開/個人頁面嗰啲 Posts.EmptyDisplay=BLANK 嘅崗位
  // （例如獻花、翻譯——刻意留空、唔想每格都顯示「（待填）」），喺幹事介面
  // 留白冇問題（幹事知道呢啲係人手安排），但對外公開嘅版面成行留白冇任何
  // 說明，事奉人員會誤以為漏咗嘢。呢個 Key 提供一句通用嘅說明文字，喺公開/
  // 個人頁面代替空白（幹事介面完全唔受影響，仍然顯示空白）。
  PUBLIC_ROSTER_BLANK_NOTE: 'PUBLIC_ROSTER_BLANK_NOTE',
  // 第十一輪批次階段 C：ICS 日曆事件的預設崇拜時間（HH:mm，24 小時制，
  // Pacific/Auckland）。個別崗位的提早到場時間見 Posts 的 EarlyArrivalMinutes 欄
  // （見 PostSeed.gs 檔頭說明——為什麼改用 Posts 欄而不是逐一開 Config Key）。
  // 第四十一輪批次 H 組：**安全地真正寄一次信。**
  //
  // 有值嗰陣，每一封信嘅收件人一律改成嗰個地址，**唔理 DRY_RUN 係咩**。
  // 於是 `DRY_RUN = FALSE` ＋ 呢個設定，就可以走完整條寄信路
  //（真係產生附件、真係經過 MailApp、真係收到信），
  // 而**冇任何一封會去到事奉人員手上**。
  //
  // ⚠️ 佢最壞嘅失敗方式唔係「轉寄唔到」，係**唔記得閂**——
  // 上線之後幹事撳「正式發出」，全體一封都收唔到，
  // 而報告會話「已寄出 51 封」。所以介面、主旨、內文、SendLog、
  // 上線前檢查五處都要大聲講，見 MailRedirect.gs。
  MAIL_REDIRECT_ALL_TO: 'MAIL_REDIRECT_ALL_TO',
  ICS_SERVICE_START_TIME: 'ICS_SERVICE_START_TIME',
  ICS_SERVICE_END_TIME: 'ICS_SERVICE_END_TIME'
};

/**
 * 核心讀取層運作所需的必填 Config Key。
 * validateSetup_() 會檢查這些 Key 是否有已解析的值（Value 或 Default）。
 *
 * 刻意寫成函式而非 const 陣列：Apps Script 會把所有 .gs 檔案的頂層程式碼
 * 按檔名字母序依次求值，const 之間一旦有前向引用就會拋
 * "Cannot access X before initialization"，連 onOpen 都無法執行。
 * 改為函式後，CONFIG_KEYS 只在呼叫當下才被讀取，永遠不會早於它的定義。
 *
 * @returns {string[]} 必填的 Config Key 清單
 */
function getRequiredConfigKeys_() {
  return [
    CONFIG_KEYS.LEAD_DAYS_GENERATE,
    CONFIG_KEYS.LEAD_DAYS_OFFICIAL,
    CONFIG_KEYS.SEND_HOUR_LOCAL,
    CONFIG_KEYS.SYS_TIMEZONE,
    CONFIG_KEYS.SYS_LOCALE,
    CONFIG_KEYS.ROSTER_SPREADSHEET_ID,
    CONFIG_KEYS.SCRIPT_ACCOUNT_EMAIL,
    CONFIG_KEYS.DRY_RUN,
    CONFIG_KEYS.DEFAULT_MAX_PER_QUARTER,
    CONFIG_KEYS.SELECTION_STRATEGY
  ];
}

/**
 * 第四十八輪批次 B 組：一個 Config 值「由邊度嚟」。
 *
 * ⚠️ `DEFAULT` 同 `MISSING` 對 `getConfig_()` 嚟講一模一樣，
 * 而對幹事嚟講差好遠：
 *   `DEFAULT` ＝ 張表有嗰一行、格係空白　⇒ 佢搵得到嗰一格去填
 *   `MISSING` ＝ 張表**根本冇嗰一行**　　⇒ 佢點搵都搵唔到
 */
const CONFIG_VALUE_SOURCES = {
  SHEET: 'SHEET',
  DEFAULT: 'DEFAULT',
  MISSING: 'MISSING',
  // ⚠️ 第四個：嗰一格有，但係型別認唔出。
  // 扮成 `MISSING` 就會叫幹事去跑「補建 Config 參數」——
  // 而嗰一行本來就喺度，跑幾多次都唔會有分別。
  ERROR: 'ERROR'
};

/** Config 工作表 Type 欄可能出現的值。 */
const CONFIG_TYPES = {
  INT: 'INT',
  DEC: 'DEC',
  BOOL: 'BOOL',
  LIST: 'LIST',
  STR: 'STR',
  ENUM: 'ENUM',
  EMAIL: 'EMAIL'
};

/**
 * 第七十五輪批次 CE／CF 組：逐格決定嘅種類。
 *   KEEP　　　　「保留我的安排，系統不要調整」（違反規則嘅格）。一定要遵守嘅規則勾咗 ＝ 放行；
 *   　　　　　　儲存時轉成現有嘅放行紀錄（`logHardViolationRelease_()`），之後整季記住。
 *   TEMP_HELPER「這一季臨時幫手，不加入名單」（系統排嘅崗位填咗名單上搵唔到嘅名）。
 *   　　　　　　嗰格只存名字（冇 PersonID、冇電郵）；系統唔會調整、唔計服侍次數。
 */
const CELL_DECISION_KIND = {
  KEEP: 'KEEP',
  TEMP_HELPER: 'TEMP_HELPER'
};

/** 逐格決定嘅狀態。 */
const CELL_DECISION_STATUS = {
  ACTIVE: 'ACTIVE',
  CANCELLED: 'CANCELLED'
};

/** Posts 的 Frequency 欄可能出現的值。 */
const POST_FREQUENCY = {
  WEEKLY: 'WEEKLY',
  FIRST_SUNDAY: 'FIRST_SUNDAY',
  AS_NEEDED: 'AS_NEEDED'
};

/** Posts 的 AllowConsecutive 欄可能出現的值。 */
const ALLOW_CONSECUTIVE = {
  ALLOW: 'ALLOW',
  WARN: 'WARN',
  BLOCK: 'BLOCK'
};

/** RuleSettings 的 OnViolation 欄可能出現的值。 */
const ON_VIOLATION = {
  BLOCK: 'BLOCK',
  WARN: 'WARN',
  IGNORE: 'IGNORE'
};

/** Unavailable 的 AppliesTo 與 Status 欄可能出現的值。 */
const UNAVAILABLE_VALUES = {
  APPLIES_TO_ALL: 'ALL',
  STATUS_ACTIVE: 'ACTIVE',
  // 第三十四輪批次乙2：本來 `apiSaveUnavailable()` 直接寫死字串 'CANCELLED'，
  // 而讀嗰邊（`readUnavailableNormalized_()`）淨係認 ACTIVE，兩邊各自寫一次
  // 就係兩個真相來源。而家寫成常數，兩邊都讀同一個。
  // ⚠️ 一律停用，**唔刪**——刪咗就冇咗紀錄。
  STATUS_CANCELLED: 'CANCELLED'
};

/** Config 的 SELECTION_STRATEGY 可能出現的值。 */
const SELECTION_STRATEGIES = {
  LONGEST_UNSERVED: 'LONGEST_UNSERVED'
};

/** Config 的 ATTACH_PAGE_ORIENTATION 可能出現的值。 */
const PAGE_ORIENTATION = {
  PORTRAIT: 'PORTRAIT',
  LANDSCAPE: 'LANDSCAPE'
};

/** EmailTemplates 的 AttachType 欄可能出現的值。 */
const ATTACH_TYPE = {
  NONE: 'NONE',
  FULL_PDF: 'FULL_PDF',
  PERSONAL_PDF: 'PERSONAL_PDF'
};

/** SendLog 的 RecipientType 欄與 EmailRecipients 的 SendAs 欄可能出現的值。 */
const RECIPIENT_TYPE = {
  LIST: 'LIST',
  PERSON: 'PERSON'
};

/** EmailRecipients 的 SendAs 欄可能出現的值。 */
const SEND_AS = {
  TO: 'TO',
  CC: 'CC',
  BCC: 'BCC'
};

/** RosterVersions 的 Basis 與 Status 欄可能出現的值。 */
const VERSION_VALUES = {
  BASIS_AUTO_GENERATE: 'AUTO_GENERATE',
  BASIS_FINE_TUNE: 'FINE_TUNE',
  BASIS_REQUESTS_APPLIED: 'REQUESTS_APPLIED',
  // 步驟 5「改動後重發」：套用 Requests 產生新版本時用這個 Basis 標記，
  // 跟步驟 3 的 REQUESTS_APPLIED 區分開來（同樣是套用 Requests，但發生在
  // OFFICIAL_SENT 之後，語意上是「已經正式發出、這是後續改動」）。
  BASIS_RESEND: 'RESEND',
  // 第六十七輪批次 AF 組：由人手編好嘅職事表匯入（`RosterImport.gs`）。
  // 版本說明文字見 `VERSION_BASIS_LABELS`（WebAppDashboard.gs）。
  BASIS_IMPORT: 'IMPORT',
  // 第七十五輪批次 CH 組：接受〔請系統幫我調整〕嘅建議表（之前寫 FINE_TUNE，版本下拉分唔出）
  BASIS_SUGGESTION: 'SUGGESTION',
  STATUS_DRAFT: 'DRAFT'
};

/** 工作表儲存格中代表布林值的文字。 */
const BOOLEAN_TEXT = {
  TRUE: 'TRUE',
  FALSE: 'FALSE'
};

/** 職事表 grid 與統計區使用的中文標籤。 */
const GRID_LABELS = {
  DATE: '日期',
  WEEK: '週次',
  TYPE: '類型',
  // 第十輪批次階段 A：由「待確認」改為「（待填）」。「待確認」讀落似係
  // 「系統唔肯定」，而呢一類其實係**預期中要人手填**（講員／翻譯／獻花），
  // 系統完全冇出錯。加括號亦令佢喺表上一眼睇得出唔係人名。
  PENDING: '（待填）',
  // 第十輪批次階段 A 新增：真正排唔出嘅格。刻意同 PENDING 用完全唔同嘅字，
  // 而且帶一個 ⚠ 符號——即使印成黑白，一眼都分得出。
  GAP: '⚠ 未能安排',
  STATS_TITLE: '本季服侍次數統計',
  LEGEND_TITLE: '圖例（本季實際格數）',
  NAME: '姓名',
  PERSON_ID: 'PersonID',
  COUNT: '次數',
  FULL_VERSION: '完整版',
  // 第十二輪批次階段 A：公開/個人頁面轉置版面（崗位做列、日期做欄）
  // 左上角崗位欄嘅標題。
  POST_COLUMN: '崗位'
};

/** Web App 使用的 HTML 檔案名稱。 */
const UI_FILES = {
  INDEX: 'ui/Index',
  STYLE: 'ui/Style',
  SCRIPT: 'ui/Script',
  // 第十一輪批次階段 B：個人專屬連結的唯讀頁面，見 WebAppPersonalLink.gs。
  PERSONAL_ROSTER: 'ui/PersonalRoster'
};

/** 自我測試的結果類型。 */
const SELF_TEST_RESULT = {
  PASS: 'PASS',
  FAIL: 'FAIL',
  ERROR: 'ERROR'
};

/** 自我測試結果工作表的標示底色。 */
const SELF_TEST_COLORS = {
  PASS: '#D9EAD3',
  FAIL: '#FCE8E6',
  ERROR: '#F9CB9C'
};

/**
 * ⚠️ 第二十一輪批次階段 B：`SELF_TEST_TARGET` **已移除**，唔好加返。
 *
 * 原本係 `{ QUARTER_ID: '2026T4', VERSION_NO: 0 }`，兩個問題：
 *
 * 1. **寫死年份會過期。** 每過一季，自我測試就係喺驗一個舊季度，
 *    而唔係驗「而家用緊嗰個」。實測就係噉：2026T4 v0 生成之後
 *    先套用嘅申報寫入咗一行 Unavailable，令測試 7 追溯報失敗，
 *    但嗰個版本喺生成當日完全合規。
 * 2. **寫死 `VERSION_NO: 0`** 令佢永遠只驗初稿。初稿之後嘅版本
 *    （套用申報、人手改動）先係真正會寄出去嘅嘢，反而冇驗。
 *
 * 而家由 `resolveSelfTestTarget_()`（SelfTest.gs）決定：
 * 季度讀 Config 嘅 `SELF_TEST_QUARTER_ID`（冇設定就用最近一個有生成過
 * 版本嘅季度），版本一律用**該季最新版本**。
 */

/** Config 未設定時程式採用的預設值。 */
const DEFAULTS = {
  TIMEZONE: 'Pacific/Auckland',
  TIMESTAMP_FORMAT: 'yyyy-MM-dd HH:mm:ss',
  MAX_PER_QUARTER: 8,
  ATTACH_NAME_PATTERN: '{QuarterID}_{VersionNo}_粵語堂職事表_{PersonName}.pdf',
  HWCAS_MEMBERS_SHEET: 'Members',
  FINETUNE_MAX_MOVES: 6,
  QUARTER_DISTRIBUTION_TOLERANCE: 0.5,
  MULTIRUN_ATTEMPTS: 20,
  // 第九輪批次階段 C：由 'dd/MM' 改為 'M月d日'。
  // 'dd/MM' 對習慣 MM/dd 的讀者有月日歧義——「03/04」究竟是 3 月 4 日還是
  // 4 月 3 日分不出。而事奉人員就是靠個人信裡這一行去記自己邊個禮拜要返，記錯
  // 日期的代價很實際（當日冇人到位）。'M月d日' 對中文讀者完全沒有歧義，
  // 也不受地區慣例影響。CJK 字元在 SimpleDateFormat 屬於字面字元，
  // 不是格式符號（只有 ASCII 字母才是），所以「月」「日」會原樣輸出。
  // ⚠️ 這是程式碼預設值。如果 Config 工作表已經有 MAIL_SUMMARY_DATE_FORMAT
  // 這一行，工作表的值優先，要一併改才會生效——見 docs/電郵範本樣本.md。
  MAIL_SUMMARY_DATE_FORMAT: 'M月d日',
  MAIL_SUMMARY_SEPARATOR: '；',
  PDF_EXPORT_MAX_RETRIES: 4,
  PDF_EXPORT_RETRY_DELAY_MS: 1000,
  /**
   * 每份個人 PDF 匯出之間嘅間隔（毫秒）。
   *
   * 第十九輪批次階段 E：由 500 改成 1500，根據 2026-08-17 嘅 57 份實測推算。
   *
   * **實測數字**（57 份、真實環境、pacing = 500ms）：
   * | 項目 | 總計 | 每份 |
   * |---|---|---|
   * | 設定 highlight 格式 | 55.7 秒 | 0.98 秒 |
   * | 呼叫匯出 | 189.6 秒 | 3.33 秒 |
   * | **重試前等待** | **285.0 秒** | **5.00 秒** |
   * | 總耗時 | 530.3 秒 | 9.30 秒 |
   *
   * 重試次數 **47**（57 份入面大部分至少撞過一次速率限制），
   * 平均每次重試等 6.1 秒。**超過一半嘅總時間係喺度等重試。**
   *
   * **推算**：如果加大 pacing 可以令重試接近零，
   * 總耗時 ≈ highlight + 匯出 + pacing × 份數：
   * | pacing | 額外 pacing 時間 | 重試歸零時嘅總計 |
   * |---|---|---|
   * | 500ms（舊值） | — | 274 秒（但實際係 530 秒，因為重試冇歸零）|
   * | 1000ms | +29 秒 | 302 秒 |
   * | **1500ms** | **+57 秒** | **331 秒** |
   * | 2000ms | +86 秒 | 359 秒 |
   *
   * 揀 1500ms 嘅理由：**損益平衡點好低**。目前重試等待係 285 秒，
   * 而 1500ms 只係多付 57 秒 pacing——即係話，就算加大 pacing 只能夠
   * 消除 **20%** 嘅重試，都已經打和；消除得多過 20% 就係淨賺。
   * 呢個係一個唔對稱嘅賭注，向上空間（省約 200 秒）遠大過下行風險。
   *
   * ⚠️ **呢個係推算，唔係實測結論。** pacing 加大到底會消除幾多重試，
   * 要真實跑一次先知——Google 端嘅速率限制冇公開參數。
   * 下次跑完「產生個人 PDF」，睇完成對話框嗰行重試次數：
   *   • 明顯跌（例如 47 → 10 以下）⇒ 有效，可以再試調大或者維持
   *   • 冇乜分別 ⇒ 唔係 pacing 嘅問題，調返 500ms 慳返嗰 57 秒
   *
   * ⚠️ 改呢度**只改程式碼預設值**。試算表 Config 已經有呢一行嘅話，
   * 工作表嘅值優先，要 Ivan 自己去改先會生效。
   */
  PDF_EXPORT_PACING_MS: 1500,
  PDF_BATCH_SIZE: 25,
  SEND_LOG_FLUSH_BATCH_SIZE: 15,
  SEND_TIME_BUDGET_MS: 240000,
  // 第一百一十一輪批次 SI 組
  BACKUP_ENABLED: true,
  BACKUP_WEEKDAY: 1,
  BACKUP_KEEP_COUNT: 8,
  BACKUP_FOLDER_ID: '',
  // 第一百一十四輪批次 UE 組
  WEEKLY_REMINDER_ENABLED: false,
  WEEKLY_REMINDER_WEEKDAY: 1,
  // 第一百一十五輪批次 WC 組
  WEBAPP_LOAD_TIMEOUT_SECONDS: 150,
  // 第一百一十七輪批次 YB 組
  WEBAPP_DASHBOARD_PARALLEL: true,
  // 第一百二十六輪批次 HA 組
  CHAT_INBOX_MODE: 'OFF',
  CHAT_INBOX_FOLDER_ID: '',
  CHAT_INBOX_FILE_PREFIX: '職事表指令',
  CHAT_INBOX_LOOKBACK_HOURS: 48,
  CHAT_INBOX_INTERVAL_MINUTES: 5,
  GRID_NOT_APPLICABLE_LABEL: '—',
  GRID_PENDING_LABEL: GRID_LABELS.PENDING,
  GRID_SPECIAL_SKIP_LABEL: '特殊主日',
  // 刻意跟 GRID_COLORS.WARNING（#FFF2CC）不同色：這格是「空格，需要人手補」，
  // WARNING 是「已經有人，但觸發規則警告」，兩者語意完全不同，2027T1 實測時
  // 曾經因為兩者同色（都是 #FFF2CC）被幹事誤認、也曾讓 listPendingBackfillCells_()
  // 的底色比對邏輯誤判（已改為讀 RosterAssignments 資料層，見 RequestsApply.gs）。
  // 這裡改色是為了讓人眼也分得出來，屬於雙重防線的第二層。
  GRID_PENDING_FILL_COLOR: '#F4CCCC',
  // 第十輪批次階段 A：草稿呈現設定。GRID_GAP_LABEL 跟 GRID_PENDING_LABEL
  // 刻意用完全不同的字，令黑白列印一樣分得出；圖例預設開啟；
  // 底部備註刻意用不含任何姓名／電郵的通用句子（public repo 規則）。
  GRID_GAP_LABEL: GRID_LABELS.GAP,
  GRID_SHOW_LEGEND: true,
  GRID_FOOTER_NOTE: '如未能按上表服侍，請盡早聯絡幹事安排調動。',
  // 第四十一輪批次 F 組：預設**開啟**（即是 PDF 只印職事表本身）。
  // 這是 Ivan 直接要求的，不是推論。要看圖例同統計，
  // 開試算表那一張 grid 就有——那兩段一格都沒有被拿走。
  PDF_ROSTER_ONLY: true,
  // 第四十二輪批次 C 組：留空 ＝ 冇指定上線季度，完全唔會出現嗰一句。
  GO_LIVE_QUARTER_ID: '',
  REMIND_STUCK_DAYS: 3,
  REMIND_STUCK_MAX_COUNT: 3,
  REMIND_DEADLINE_DAYS: 7,
  // 第二十五輪批次階段 A：到期自動生成初稿。預設 false＝關閉，初稿一律由
  // 幹事在網頁上自己撳掣生成。見 CONFIG_KEYS.TRIGGER_AUTO_GENERATE 嘅說明。
  TRIGGER_AUTO_GENERATE: false,
  // 第二十五輪批次階段 D：留空＝提醒信唔附幹事介面連結。
  // 見 CONFIG_KEYS.WEBAPP_STEWARD_URL 嘅說明。
  WEBAPP_STEWARD_URL: '',
  USER_GUIDE_URL: '',
  WEBAPP_VOLUNTEER_URL: '',
  // 第十六輪批次階段 D：生成前幾多日開始提醒「仲有未確認日期嘅特殊主日」。
  REMIND_UNCONFIRMED_SPECIAL_DAYS: 7,
  // 第七十五輪批次 CC 組：預設唔用特別主日
  SPECIAL_SUNDAYS_ENABLED: false,
  // 第十七輪批次階段 C：T1～T4 各自嘅起始月份（日曆季度）。
  QUARTER_TERM_START_MONTHS: '1,4,7,10',
  // 第七十五輪批次 CB 組：Ivan 要求「提前大約半年」
  QUARTER_LOOKAHEAD_MONTHS: 6,
  PDF_MIN_SIZE_BYTES: 10240,
  /**
   * 第十九輪批次階段 C1：步驟 4 容許嘅個人 PDF 缺件比例（0–1）。
   *
   * 0.2 ＝ 五個人入面最多一個缺件仲可以繼續（會有警告）。超過就直接擋，
   * 唔會再畀「現在繼續」呢個選擇。
   *
   * 點解唔係 0（有缺件就擋）：少量缺件係合理嘅營運情況，一刀切全擋會令
   * 幹事為咗一個人卡住成季，跟住就會想辦法繞過個關卡。關卡越嚴，
   * 被繞過嘅機會越大。
   *
   * 點解唔係更寬鬆：實測嗰次係 57 / 57（100%）——即係全體事奉人員一個都
   * 收唔到，而 Stage 照樣鎖死。任何一個合理門檻都攔得住呢種情況，
   * 0.2 只係一個保守嘅起點，有需要可以喺 Config 調。
   */
  STEP4_MAX_MISSING_PDF_RATIO: 0.2,
  // 第九輪批次階段 A：軟規則實測量度的三個判斷門檻（見 SoftRuleMetrics.gs）。
  // 比例型 ±5 個百分點、次數型 ±20%（沿用 HISTORICAL_BASELINE.PEOPLE_TOLERANCE_RATIO
  // 一直在用的同一個寬鬆度）、崗位動用率下限 50%（合資格的人整季有一半以上
  // 從未被派到，就值得看一眼是不是人手過度集中）。
  SOFT_METRIC_RATIO_TOLERANCE: 0.05,
  SOFT_METRIC_COUNT_TOLERANCE_RATIO: 0.2,
  SOFT_METRIC_POST_USAGE_MIN_RATIO: 0.5,
  // 第九輪批次階段 B：**預設 0，代表完全不啟用**，選人行為與加入這個機制
  // 之前逐格完全一致（見 Generator.gs 的 compareCandidates_() 說明）。
  SCORE_TIE_EPSILON: 0,
  // 第十一輪批次階段 A：公開試算表檔案的預設命名樣板。
  PUBLIC_ROSTER_FILE_NAME_PATTERN: '{QuarterID} 粵語堂職事表（公開版）',
  // 第一百零二輪批次 OA 組：寄出／公開職事表共用版面（RosterOutput.gs）
  ROSTER_OUTPUT_TITLE_PATTERN: '粵語堂 {Year} 年 {StartMonth}-{EndMonth} 月職事表',
  ROSTER_OUTPUT_FOOTER_TC: '* 若有任何疑問，請與{ContactName}聯絡。',
  ROSTER_OUTPUT_SHOW_COUNTS: true,
  ROSTER_OUTPUT_HIGHLIGHT_STYLE: 'BOLD,#C00000,BORDER',
  // 第十一輪批次階段 C：預設崇拜時間 10:45–12:00（Ivan 已確認）。
  ICS_SERVICE_START_TIME: '10:45',
  ICS_SERVICE_END_TIME: '12:00',
  // 第十三輪批次階段 A4：預設「M月d日」（例如「1月3日」）——實測發現純數字
  // 標籤會被試算表自動格式化成 "3.0"，帶中文字嘅樣板保證唔會被誤判做數字。
  PUBLIC_ROSTER_DATE_FORMAT: '{M}月{d}日',
  // 第十三輪批次階段 A6：獻花／翻譯呢類 EmptyDisplay=BLANK 崗位喺公開/個人
  // 頁面代替空白嘅通用說明文字。
  PUBLIC_ROSTER_BLANK_NOTE: '由會友另行安排，非本系統自動排定'
};

/**
 * REMIND 提醒訊息裡「下一步應該撳邊個選單項」的對照——單一事實來源，避免
 * Trigger.gs／Mailer.gs 各自寫一份、日後改一邊漏一邊。只涵蓋會被提醒的三個
 * Stage（DRAFT／REVIEW_SENT／REQUESTS_APPLIED）；OFFICIAL_SENT 不會被提醒，
 * 不需要在這裡有對應項。
 */
const STAGE_NEXT_ACTION = {};
// 第一百零一輪批次 ZD-3：寫幹事介面的做法（不再寫試算表選單的路徑）
STAGE_NEXT_ACTION[QUARTER_STAGE.DRAFT] = '在幹事介面第 3 步按〔寄給堂委／執事〕';
STAGE_NEXT_ACTION[QUARTER_STAGE.REVIEW_SENT] = '在幹事介面第 2 步按〔請系統幫我調整〕（會一併套用修改申報），檢查後按〔儲存〕';
STAGE_NEXT_ACTION[QUARTER_STAGE.REQUESTS_APPLIED] = '在幹事介面第 3 步按〔給所有人〕（正式發出）';

/** CacheService 的最大 TTL（秒），Config 的 SYS_CONFIG_CACHE_SECONDS 不可超過這個上限。 */
const CACHE_MAX_TTL_SECONDS = 21600;

/**
 * 第十九輪批次階段 E：每份個人 PDF 嘅平均耗時（秒），
 * 用嚟喺對話框事先講「需時約幾耐」，令幹事唔會以為系統當咗機。
 *
 * 來源：2026-08-17 嘅 57 份真實環境實測（530.3 秒 ÷ 57 ≈ 9.3）。
 * **已包含撞速率限制之後嘅重試等待**，唔係理論值——所以呢個數字
 * 會隨 `PDF_EXPORT_PACING_MS` 嘅調整而變。下次實測之後記得回填。
 */
const PERSONAL_PDF_SECONDS_PER_FILE = 9.3;

/**
 * 第十九輪批次階段 E2：重試次數 ÷ 份數超過呢個比例，就喺完成對話框
 * 提示「大部分匯出撞到速率限制」。
 *
 * 0.5 嘅理由：實測係 47 / 57 ≈ 0.82，明顯要提示；而偶爾一兩次重試
 * （例如 2 / 57 ≈ 0.04）係正常波動，唔應該每次都嘈。
 */
const PDF_RETRY_RATIO_HINT_THRESHOLD = 0.5;

/**
 * 第六十七輪批次 AJ 組：可編輯試算表副本（系統出問題時手動繼續用）。
 *
 * 放喺現有 PDF 根資料夾（`ROSTER_DRIVE_FOLDER_ID`，一定係 Shared Drive）下面
 * `<季度>/<EDITABLE_COPY_FOLDER_NAME>/`，檔名
 * `<季度>_第<N>版_<EDITABLE_COPY_FILE_LABEL>_<yyyyMMdd-HHmm>`。見 `EditableCopy.gs`。
 */
const EDITABLE_COPY_FOLDER_NAME = '可編輯副本';
const EDITABLE_COPY_FILE_LABEL = '職事表_可編輯副本';
/** 檔名尾嗰個時間戳格式（`Utilities.formatDate`）。 */
const EDITABLE_COPY_TIMESTAMP_FORMAT = 'yyyyMMdd-HHmm';
/** 公開 repo 入面嗰份指引嘅檔名——「進階與診斷 ▸ 系統出問題時怎樣做」會提。 */
const RECOVERY_GUIDE_DOC_NAME = 'docs/系統出問題時手動繼續.md';

/**
 * 第六十七輪批次 AF 組：匯入人手編好嘅職事表（`RosterImport.gs`）。
 *
 * 匯入範本工作表 `匯入_<季度>`：每一行係一個崗位嘅一個位置、每一欄係一個主日
 *（同舊式人手職事表同一個方向，方便整塊貼上）。
 */
const IMPORT_SHEET_PREFIX = '匯入_';
/** 範本第 1 欄（崗位名）同第 2 欄（機器鍵 `POST#slot`，隱藏）。 */
const IMPORT_LABEL_COLUMNS = 2;
/** 範本第 1 行係日期標題、第 2 行係日期機器鍵（隱藏）；第 3 行起係崗位。 */
const IMPORT_HEADER_ROWS = 2;
/** 結構性不適用／特別主日跳過嘅格寫呢個字、塗灰。匯入時入面有人名會被忽略。 */
const IMPORT_NA_MARK = '—';
const IMPORT_NA_BACKGROUND = '#E0E0E0';
/** 匯入成為版本要打字確認；有硬規則違反要放行時改打後者（兼作放行紀錄）。 */
const IMPORT_CONFIRM_TEXT = '確認匯入';
const IMPORT_RELEASE_CONFIRM_TEXT = '確認放行';
/** 版本紀錄上嘅說明文字。 */
const IMPORT_VERSION_NOTE = '由人手職事表匯入';

/**
 * 第七十七輪批次 EE 組：第 3 步三粒掣。前端放入 `sendOptions.sendMode`，後端只用嚟
 *   ・寫 `notifyReasonByPerson` 嘅理由文字（〔給所有人〕喺正式發出之後：每一位都要收到）
 *   ・改動後重發嗰幾個入口判斷「冇人改過都要寄」（`resendHasExplicitRecipients_()`）
 * 收件人本身一律仍然行 `PICK`＋`pickedKeys`。
 */
const SEND_MODE = {
  /** 〔給所有人〕：職事表上全部人＋堂委＋執事（＋固定收件人，按 Config） */
  ALL: 'ALL',
  /** 〔變動的人〕：同上一次寄出嘅版本比較、安排有改動嘅人 */
  CHANGED: 'CHANGED',
  /** 〔選擇其他〕：幹事自己勾 */
  PICK: 'PICK',
  /** 第八十二輪批次 IG 組：〔寄給堂委／執事〕：審閱本，收件人由後端算（堂委＋執事＋IT＋幹事＋審閱固定名單＋登入者本人） */
  COMMITTEE: 'COMMITTEE'
};

/** 第八十二輪批次 IG 組：〔變動的人〕灰色時嘅原因（前端同一句）。 */
const RESEND_NEEDS_OFFICIAL_TEXT = '要先用〔給所有人〕正式發出一次';
