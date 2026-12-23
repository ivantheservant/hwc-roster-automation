/**
 * 第二十三輪批次階段 C：**只喺明確開啟期間生效**嘅 `readSheet_()` 記憶體快取。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 點解要有，同埋點解係「opt-in」而唔係一律開
 * ─────────────────────────────────────────────────────────────────────
 *
 * `apiGetDashboardState()` 要一次過算出成版嘢（四粒掣嘅狀態、未儲存改動、
 * 區二未做完項數），期間會經過幾個各自 `readSheet_()` 嘅既有函式
 * （`buildFineTuneContext_()`／`buildMailContext_()`／`readPendingRequests_()`…）。
 * 唔做嘢嘅話，`RosterAssignments`（幾百行）同 `SendLog`（只會單調增長、
 * 冇歸檔機制）喺同一次呼叫入面會被完整讀幾次——純粹浪費。
 *
 * ⚠️ **點解唔一律開快取**：全域快取會令「寫入之後再讀」讀到過時資料。
 * 本專案好多流程正正係噉（`writeAssignments_()` 之後再 `readSheet_()` 核對），
 * 一律開快取就會種一個極難查嘅 bug——而且係「靜靜讀到舊資料」呢一類，
 * 同本專案已經燒過幾次嘅 bug class 同源。
 *
 * 所以：**預設關閉**，只有明確 `beginSheetReadMemo_()` 嗰段先生效，
 * 而且一定要喺 `finally` 入面 `endSheetReadMemo_()`。
 * **只可以喺完全冇寫入嘅純讀取流程開。**
 */
let SHEET_READ_MEMO_ = null;
/** 第一百一十五輪批次 WB-0：快取期間每張工作表真正讀取用了幾毫秒（只量度，不影響結果）。 */
let SHEET_READ_MS_ = null;

/**
 * 開始 `readSheet_()` 快取。**只可以喺完全唔寫入嘅純讀取流程用**，
 * 而且一定要配 `try/finally` 確保收尾。
 * @returns {void}
 */
function beginSheetReadMemo_() {
  SHEET_READ_MEMO_ = {};
  SHEET_READ_MS_ = {};
}

/**
 * 結束 `readSheet_()` 快取，之後恢復每次都真正讀表。
 * @returns {void}
 */
function endSheetReadMemo_() {
  SHEET_READ_MEMO_ = null;
  SHEET_READ_MS_ = null;
}

/**
 * 第一百二十五輪批次 GA 組：在快取期間呼叫另一支自己會開關快取的函式——做完把原來的快取放回去。
 * 原本沒有開快取 ⇒ 完全沒有分別。
 * @param {function(): *} fn 只讀的函式
 * @returns {*} fn 的結果
 */
function withSheetReadMemoKept_(fn) {
  const memo = SHEET_READ_MEMO_;
  const ms = SHEET_READ_MS_;
  try { return fn(); } finally { if (memo) { SHEET_READ_MEMO_ = memo; SHEET_READ_MS_ = ms; } }
}

/**
 * 第一百一十五輪批次 WB-0：這一次快取期間讀得最慢的幾張工作表（頁底計時用）。**只讀量度。**
 * @param {number} n 最多幾張
 * @returns {Array<{name: string, ms: number}>}
 */
function listSlowestSheetReads_(n) {
  if (!SHEET_READ_MS_) return [];
  return Object.keys(SHEET_READ_MS_).map(function (k) { return { name: k, ms: SHEET_READ_MS_[k] }; })
    .sort(function (a, b) { return b.ms - a.ms; }).slice(0, n);
}

/**
 * 第九十七輪批次 XA 組：**一個人實際用來寄信的電郵**＝`NameMapping.Email`（出席系統）有值就用它，
 * 否則用 `ManualEmail`（幹事在〔補填電郵〕填的）。所有讀個人電郵的地方都要經這裏
 * （出席系統同步、連結本身除外——它們只管 `Email` 欄，永遠不碰 `ManualEmail`）。
 * @param {Object} row NameMapping 的一行（readSheet_／readPeople_ 的結果）
 * @returns {string} 電郵；兩欄都沒有 ⇒ 空字串
 */
function effectivePersonEmail_(row) {
  if (!row) return '';
  const M = COLUMNS.NAME_MAPPING;
  // 第一百零五輪批次 RA 組：指定寄信電郵（PreferredEmail）有值就優先
  const preferred = preferredPersonEmail_(row);
  if (preferred) return preferred;
  const hwcas = String(row[M.EMAIL] === null || row[M.EMAIL] === undefined ? '' : row[M.EMAIL]).trim();
  if (hwcas) return hwcas;
  return String(row[M.MANUAL_EMAIL] === null || row[M.MANUAL_EMAIL] === undefined ? '' : row[M.MANUAL_EMAIL]).trim();
}

/** 第一百零五輪批次 RA 組：收件人名字後面的標記（用指定寄信電郵的人）。 */
const PREFERRED_EMAIL_MARK = '（指定寄信電郵）';

/**
 * 第一百零五輪批次 RA 組：這一行的指定寄信電郵（`NameMapping.PreferredEmail`）；沒有這一欄或空白 ⇒ 空字串。
 * @param {Object} row NameMapping 的一行
 * @returns {string}
 */
function preferredPersonEmail_(row) {
  if (!row) return '';
  const v = row[COLUMNS.NAME_MAPPING.PREFERRED_EMAIL];
  return String(v === null || v === undefined ? '' : v).trim();
}

/**
 * 第一百零五輪批次 RA 組：實際寄信用的是指定寄信電郵嗎（畫面上收件人旁邊寫「指定寄信電郵」）。
 * @param {Object} row NameMapping 的一行
 * @returns {boolean}
 */
function usesPreferredEmail_(row) {
  return !!preferredPersonEmail_(row);
}

/**
 * 第一百零五輪批次 RA 組：用指定寄信電郵的人（PersonID → true）。收件人名單加標記用。**只讀。**
 * @returns {Object.<string, boolean>}
 */
function readPreferredEmailPersonIds_() {
  const out = {};
  const M = COLUMNS.NAME_MAPPING;
  readPeople_().forEach(function (row) {
    const id = String(row[M.PERSON_ID] || '').trim();
    if (id && usesPreferredEmail_(row)) out[id] = true;
  });
  return out;
}

/**
 * 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」（正式發出的人數、沒有電郵的人數、改動後重發的人數）的快取。
 * 鍵＝季度；值裏面存簽名（見 `WebAppDashboard.gs` 的 `buildDashboardCountsSignature_()`），簽名不同就當沒有快取。
 * 有效期 6 小時。任何寄出、儲存、生成、匯入、重設之後主動清除（`clearDashboardCountsCache_()`），不只靠簽名。
 */
const DASHBOARD_COUNTS_CACHE_PREFIX = 'dash_counts_v1_';
const DASHBOARD_COUNTS_CACHE_SECONDS = 21600;

/**
 * 清除某一季「第 3、4 步人數」的快取。清除失敗（例如沒有 CacheService）只會令下一次照舊計算，不拋錯。
 * @param {string} quarterId 季度 ID
 * @returns {void}
 */
function clearDashboardCountsCache_(quarterId) {
  const id = String(quarterId || '').trim();
  if (!id) return;
  try {
    CacheService.getScriptCache().remove(DASHBOARD_COUNTS_CACHE_PREFIX + id);
  } catch (err) {
    // 清不到：簽名仍然會令舊值失效
  }
}

/**
 * 第九十五輪批次 VA 組：狀態卡一次載入之內的記憶——fine-tune context（按「季度｜版本號」）及
 * 職事表工作表（`Roster_…`）的 `getRange` 讀取。
 *
 * 只由 `apiGetDashboardState()` 開（全程零寫入，而且已經在 `beginSheetReadMemo_()` 範圍內），
 * 一定要在 `finally` 裏 `endRequestContextMemo_()`。不是跨請求的全域記憶：每次載入都重新讀。
 * 其他流程（有寫入的、或者寫入之後再讀的）不開，所以行為和以前完全一樣。
 */
let REQUEST_CONTEXT_MEMO_ = null;

/** @returns {void} */
function beginRequestContextMemo_() {
  REQUEST_CONTEXT_MEMO_ = { contexts: {}, sheets: {}, ranges: {} };
}

/** @returns {void} */
function endRequestContextMemo_() {
  REQUEST_CONTEXT_MEMO_ = null;
}

/**
 * 深複本（純物件、陣列、Date）。記憶裏的東西每次交出去都是新的一份，
 * 呼叫者就地改動（例如 `planApplyRequests_()` 改 `context.unavailable`）不會影響下一個呼叫者。
 * @param {*} value 任何值
 * @returns {*}
 */
function deepCloneMemoValue_(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.prototype.toString.call(value) === '[object Date]') return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(deepCloneMemoValue_);
  const copy = {};
  Object.keys(value).forEach(function (k) { copy[k] = deepCloneMemoValue_(value[k]); });
  return copy;
}

/**
 * 第九十五輪批次 VA 組：同一次載入已經建好的 context（任何版本）裏，和季度有關、和版本無關的部分
 * （崗位、名單、身分、暫時不做、主日、特別主日、不能服侍、規則）。人手檢查用來算簽名，不用再建一次。
 * 記憶沒有開、這一季沒有建過、或者時區不同 ⇒ null（呼叫者照舊自己讀）。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 呼叫者用的時區
 * @returns {?Object} 深複本
 */
function readMemoQuarterContextParts_(quarterId, timezone) {
  const memo = REQUEST_CONTEXT_MEMO_;
  if (!memo) return null;
  const key = Object.keys(memo.contexts).filter(function (k) { return k.indexOf(quarterId + '|') === 0; })[0];
  if (!key) return null;
  const ctx = memo.contexts[key].context;
  if (ctx.timezone !== timezone) return null;
  return deepCloneMemoValue_({
    serviceDates: ctx.serviceDates,
    posts: ctx.posts,
    eligibility: ctx.eligibility,
    roles: ctx.roles,
    personPostExclusions: ctx.personPostExclusions,
    unavailable: ctx.unavailable,
    specialByDate: ctx.specialByDate,
    rules: ctx.rules,
    sameDayExclusivePostIds: ctx.sameDayExclusivePostIds
  });
}

/**
 * 職事表工作表及其大小（記憶開着時同一次載入只問一次）。
 * @param {string} sheetName 工作表名
 * @returns {{sheet: ?Object, lastRow: number, lastCol: number}} 找不到工作表 ⇒ sheet 是 null
 */
function readGridSheetInfo_(sheetName) {
  const memo = REQUEST_CONTEXT_MEMO_;
  if (memo && Object.prototype.hasOwnProperty.call(memo.sheets, sheetName)) return memo.sheets[sheetName];
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  const info = sheet
    ? { sheet: sheet, lastRow: sheet.getLastRow(), lastCol: sheet.getLastColumn() }
    : { sheet: null, lastRow: 0, lastCol: 0 };
  if (memo) memo.sheets[sheetName] = info;
  return info;
}

/**
 * 職事表工作表一個範圍的值。記憶開着時：同一範圍只讀一次；已經讀過同一起點、同一行數而欄數更多的範圍，
 * 就從那一份取頭幾欄。每次交出新的二維陣列。
 * @param {{sheet: Object}} info `readGridSheetInfo_()` 的結果
 * @param {string} sheetName 工作表名
 * @param {number} row 起始行
 * @param {number} col 起始欄
 * @param {number} numRows 行數
 * @param {number} numCols 欄數
 * @returns {Array<Array<*>>}
 */
function readGridRangeValues_(info, sheetName, row, col, numRows, numCols) {
  const memo = REQUEST_CONTEXT_MEMO_;
  if (!memo) return info.sheet.getRange(row, col, numRows, numCols).getValues();
  const prefix = sheetName + '|' + row + '|' + col + '|' + numRows + '|';
  let values = memo.ranges[prefix + numCols];
  if (!values) {
    Object.keys(memo.ranges).forEach(function (k) {
      if (values || k.indexOf(prefix) !== 0) return;
      if (Number(k.slice(prefix.length)) >= numCols) {
        values = memo.ranges[k].map(function (r) { return r.slice(0, numCols); });
      }
    });
  }
  if (!values) {
    values = info.sheet.getRange(row, col, numRows, numCols).getValues();
    memo.ranges[prefix + numCols] = values;
  }
  return values.map(function (r) { return r.slice(); });
}

/**
 * 第二十四輪批次階段 A1：由快取攞資料嗰陣**回傳淺複本**，唔回傳快取本身。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 點解要複本，同埋點解揀複本而唔揀 Object.freeze()
 * ─────────────────────────────────────────────────────────────────────
 *
 * 冇複本嘅話，快取存嘅係陣列 reference。快取開啟期間如果有人 mutate 咗
 * 攞返嚟嘅陣列或者入面嘅 row（`.sort()`／`.push()`／改 property），
 * 同一次呼叫之後再讀同一張表就會攞到**被改過嘅資料**。
 *
 * 逐個 `readSheet_()` 呼叫點掃描過（第二十四輪階段 A1）：
 * - 全部 `record[C.X] = …` 嘅賦值都係喺**新建嘅 `{}`** 上面，唔係 readSheet_ 出嚟嘅 row
 * - 四處 `.sort()` 全部喺 `.filter()`／`.map()` **之後**先排（嗰啲已經係新陣列）
 *
 * 所以**目前冇任何一處會 mutate**——呢個係將來風險，唔係現有 bug。
 *
 * **點解揀淺複本，唔揀 `Object.freeze()`：**
 *
 * | 做法 | 有人 mutate 時會點 |
 * |---|---|
 * | `Object.freeze()` | 非嚴格模式下**靜靜失敗**——改動消失，程式繼續行落去 |
 * | 淺複本（採用）| 改動只影響呼叫者自己嗰份，快取保持乾淨 |
 *
 * ⚠️ **靜靜失敗正正就係本專案已經燒過幾次嘅 bug class。** 但更決定性嘅
 * 理由係**語意一致**：冇快取嗰陣，每次 `readSheet_()` 都回傳全新物件。
 * 淺複本令**有快取同冇快取嘅行為完全一樣**；freeze 就會令兩者唔同
 * ——而且個分別只會喺「有開快取」嗰條路徑先浮現，即係
 * **測試全綠、偏偏就係實際會行嗰條路出事**。
 *
 * 成本：每次快取命中複製 N 個物件。相對於一次 `getValues()` 來回，
 * 呢個成本可以忽略。
 *
 * @param {Object[]} rows 快取入面嘅資料
 * @returns {Object[]} 淺複本（外層陣列同每一行都係新物件）
 */
function cloneMemoRows_(rows) {
  return rows.map(function (row) {
    const copy = {};
    Object.keys(row).forEach(function (k) { copy[k] = row[k]; });
    return copy;
  });
}

/**
 * 第一百一十七輪批次 YB 組：SendLog 行數（狀態卡兩部分的簽名用；寄出會加行）。在 readSheet_ 快取期間不會多讀一次。
 * @returns {number}
 */
function countSendLogRowsForSignature_() {
  return readSheet_(SHEETS.SEND_LOG).length;
}

/**
 * 通用讀表函式：第 1 行視為說明列自動跳過，第 2 行視為標題列，
 * 從第 3 行起讀取資料，回傳以標題為屬性名稱的物件陣列。
 * @param {string} sheetName 工作表名稱
 * @returns {Object[]} 物件陣列，屬性名稱對應標題列；找不到資料時回傳空陣列
 */
function readSheet_(sheetName) {
  if (SHEET_READ_MEMO_ && Object.prototype.hasOwnProperty.call(SHEET_READ_MEMO_, sheetName)) {
    return cloneMemoRows_(SHEET_READ_MEMO_[sheetName]);
  }

  const readStartedAt = Date.now();
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) {
    throw new Error('找不到工作表: ' + sheetName);
  }
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 3 || lastCol === 0) {
    // 第一百一十五輪批次 WB-0：空表一樣記住（之前每次都再讀一次）
    if (SHEET_READ_MEMO_) SHEET_READ_MEMO_[sheetName] = [];
    if (SHEET_READ_MS_) SHEET_READ_MS_[sheetName] = (SHEET_READ_MS_[sheetName] || 0) + (Date.now() - readStartedAt);
    return [];
  }

  const headers = sheet.getRange(2, 1, 1, lastCol).getValues()[0];
  const dataRows = sheet.getRange(3, 1, lastRow - 2, lastCol).getValues();

  const result = [];
  for (let r = 0; r < dataRows.length; r++) {
    const obj = {};
    let isEmpty = true;
    for (let c = 0; c < headers.length; c++) {
      const header = headers[c];
      if (!header) continue;
      const value = dataRows[r][c];
      obj[header] = value;
      if (value !== '' && value !== null) isEmpty = false;
    }
    if (!isEmpty) result.push(obj);
  }

  if (SHEET_READ_MEMO_) SHEET_READ_MEMO_[sheetName] = result;
  if (SHEET_READ_MS_) SHEET_READ_MS_[sheetName] = (SHEET_READ_MS_[sheetName] || 0) + (Date.now() - readStartedAt);
  return result;
}

/**
 * 第一百二十輪批次 BA 組：讀工作表，每一筆連同**工作表上真正的列號**。整行空白的列略過，但列號不受影響。
 *
 * ⚠️ 要用列號來寫入，一律用這一支（或 `findRowById_()`、`indexSheetRowsById_()`）。
 * 不可以用 `readSheet_()` 的次序加 3 推算——`readSheet_()` 略過空白行，
 * 表中間有一行空白，之後每一筆的列號都會少一，寫入就會寫到另一個人的一行。
 * 直接讀工作表，不經讀表快取。
 * @param {string} sheetName 工作表名
 * @returns {{sheetRow: number, record: Object}[]} 工作表不存在 ⇒ 拋錯（同 `readSheet_()`）
 */
function readSheetWithRowNumbers_(sheetName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) throw new Error('找不到工作表: ' + sheetName);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 3 || lastCol === 0) return [];
  const headers = sheet.getRange(2, 1, 1, lastCol).getValues()[0];
  const out = [];
  sheet.getRange(3, 1, lastRow - 2, lastCol).getValues().forEach(function (values, i) {
    const record = {};
    let isEmpty = true;
    headers.forEach(function (h, c) {
      if (!h) return;
      record[h] = values[c];
      if (values[c] !== '' && values[c] !== null) isEmpty = false;
    });
    if (!isEmpty) out.push({ sheetRow: i + 3, record: record });
  });
  return out;
}

/**
 * 第一百二十輪批次 BA 組：編號 → 該行（真正的列號及內容）。一次要改很多行時用，免得逐個編號各讀一次。
 * 編號空白的行不計；同一個編號出現多過一次 ⇒ 用第一筆，並記 WARN。
 * @param {string} sheetName 工作表名
 * @param {string} idColumn 編號欄名
 * @returns {Object.<string, {sheetRow: number, record: Object}>}
 */
function indexSheetRowsById_(sheetName, idColumn) {
  const byId = {};
  const duplicated = {};
  readSheetWithRowNumbers_(sheetName).forEach(function (item) {
    const id = String(item.record[idColumn] || '').trim();
    if (!id) return;
    if (Object.prototype.hasOwnProperty.call(byId, id)) { duplicated[id] = true; return; }
    byId[id] = item;
  });
  Object.keys(duplicated).forEach(function (id) {
    log_('WARN', sheetName + ' 的編號 ' + id + ' 出現多過一次，使用第一筆（第 ' + byId[id].sheetRow + ' 行）。');
  });
  return byId;
}

/**
 * 讀取 Posts 工作表，只回傳 Active=TRUE 的職位，並按 DisplayOrder 由小到大排序。
 * @param {{includeGroups: boolean}=} opts `includeGroups` ⇒ 連 ShowInRoster=FALSE 的名單組別一併回傳
 * @returns {Object[]} 職位物件陣列
 */
function readPosts_(opts) {
  // 第九十輪批次 QB 組：`ShowInRoster=FALSE` 的行（例如詩班）只作名單組別，**不是職事表崗位**——
  // 職事表欄、PDF、個人頁、公開職事表、服侍次數、人手檢查、生成、修改申報下拉、規則審閱表都經這裏讀，
  // 一律不見。只有「崗位名單」工作表（EligibilitySheetEditor.gs）傳 `{includeGroups: true}`。
  const includeGroups = !!(opts && opts.includeGroups);
  const rows = readSheet_(SHEETS.POSTS).filter(function (row) {
    return isTrueValue_(row[COLUMNS.POSTS.ACTIVE]) && (includeGroups || isPostShownInRoster_(row));
  });
  rows.sort(function (a, b) {
    return Number(a[COLUMNS.POSTS.DISPLAY_ORDER]) - Number(b[COLUMNS.POSTS.DISPLAY_ORDER]);
  });
  return rows;
}

/**
 * 第九十輪批次 QB 組：Posts 一行是不是職事表崗位。`ShowInRoster` 留空（或欄不存在）／TRUE ⇒ 是；FALSE ⇒ 只作名單組別。
 * @param {Object} row Posts 一行
 * @returns {boolean}
 */
function isPostShownInRoster_(row) {
  const v = row[COLUMNS.POSTS.SHOW_IN_ROSTER];
  if (v === undefined || v === null || v === '') return true;
  if (v === false) return false;
  return String(v).trim().toUpperCase() !== 'FALSE';
}

/**
 * 讀取 NameMapping 工作表（會友/事奉人員名冊），只回傳 Active=TRUE 的人。
 * @returns {Object[]} 人員物件陣列
 */
function readPeople_() {
  return readSheet_(SHEETS.NAME_MAPPING).filter(function (row) {
    return isTrueValue_(row[COLUMNS.NAME_MAPPING.ACTIVE]);
  });
}

/**
 * 讀取 Eligibility 工作表，建立雙向索引與歷史服侍次數對照。
 * 只計入 Active=TRUE 且 Eligible=TRUE 的紀錄。
 * @returns {{byPost: Object.<string, string[]>, byPerson: Object.<string, string[]>,
 *   historicalCount: Object.<string, Object.<string, number>>}}
 *   byPost 為 {PostID: [PersonID...]}、byPerson 為 {PersonID: [PostID...]}、
 *   historicalCount 為 {PostID: {PersonID: HistoricalCount}}
 */
function readEligibility_() {
  const rows = readSheet_(SHEETS.ELIGIBILITY);
  const byPost = {};
  const byPerson = {};
  const historicalCount = {};
  const explicitlyExcluded = {};
  // 第八十五輪批次 LC 組：崗位名單上的「堂委」「執事」（PersonID＝`ROLE:…`）另外存，
  // 不放入 byPost／byPerson（那兩個只有真人）；展開由 `buildRoleContext_()` 按 Roles 做。
  const rolesByPost = {};
  // 第八十五輪批次 LC 組：全部行（包括 Active=FALSE）的歷史次數——名字被「堂委」取代之後，
  // 那一行停用了，但經身分加入的人要沿用這個數（見 EligibilityRoles.gs）。
  const historicalCountAll = {};
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rawPersonId = row[COLUMNS.ELIGIBILITY.PERSON_ID];
    const rawPostId = row[COLUMNS.ELIGIBILITY.POST_ID];
    const roleCode = parseEligibilityRoleToken_(rawPersonId);
    if (rawPersonId && rawPostId && !roleCode) {
      const n = Number(row[COLUMNS.ELIGIBILITY.HISTORICAL_COUNT]) || 0;
      if (!historicalCountAll[rawPostId]) historicalCountAll[rawPostId] = {};
      historicalCountAll[rawPostId][rawPersonId] = Math.max(historicalCountAll[rawPostId][rawPersonId] || 0, n);
    }
    if (!isTrueValue_(row[COLUMNS.ELIGIBILITY.ACTIVE])) continue;
    const personId = rawPersonId;
    const postId = rawPostId;
    if (!personId || !postId) continue;
    if (roleCode) {
      if (!isTrueValue_(row[COLUMNS.ELIGIBILITY.ELIGIBLE])) continue;
      if (!rolesByPost[postId]) rolesByPost[postId] = [];
      if (rolesByPost[postId].indexOf(roleCode) === -1) rolesByPost[postId].push(roleCode);
      continue;
    }

    // 第十六輪批次階段 B 新增：`Active=TRUE` 但 `Eligible=FALSE` 的行，語意是
    // 幹事**明確**寫低「呢個人唔好排呢個崗位」，跟「根本沒有這一行」（從來
    // 沒有人考慮過）是兩回事。以前兩者的結果一樣（都是不在 byPost 裡），
    // 所以無須分辨；但身分名單上線之後，一個持有所需身分的人會被
    // `buildRoleAugmentedEligibleByPost_()` 自動補進候選池——如果不記住這個
    // 明確的否決，幹事寫落的 `Eligible=FALSE` 會被身分規則靜靜噉推翻。
    if (!isTrueValue_(row[COLUMNS.ELIGIBILITY.ELIGIBLE])) {
      if (!explicitlyExcluded[postId]) explicitlyExcluded[postId] = {};
      explicitlyExcluded[postId][personId] = true;
      continue;
    }

    if (!byPost[postId]) byPost[postId] = [];
    byPost[postId].push(personId);
    if (!byPerson[personId]) byPerson[personId] = [];
    byPerson[personId].push(postId);
    if (!historicalCount[postId]) historicalCount[postId] = {};
    historicalCount[postId][personId] = Number(row[COLUMNS.ELIGIBILITY.HISTORICAL_COUNT]) || 0;
  }
  return {
    byPost: byPost,
    byPerson: byPerson,
    historicalCount: historicalCount,
    explicitlyExcluded: explicitlyExcluded,
    rolesByPost: rolesByPost,
    historicalCountAll: historicalCountAll
  };
}

/**
 * 第九十五輪批次 VE 組：崗位 ID → 中文名（包括名單組別）。列出 `Unavailable` 的地方用來寫崗位名稱。
 * @returns {Object.<string, string>}
 */
function readPostNameIndexAll_() {
  const out = {};
  readPostsNormalized_({ includeGroups: true }).forEach(function (p) { out[p.postId] = p.postNameTC || p.postId; });
  return out;
}

/**
 * 第九十五輪批次 VE 組：崗位名稱（多個用「、」）；找不到崗位才用編號。
 * @param {string[]} postIds 崗位 ID
 * @param {Object.<string, string>} nameById `readPostNameIndexAll_()` 的結果
 * @returns {string}
 */
function describePostNamesById_(postIds, nameById) {
  return (postIds || []).map(function (id) { return (nameById || {})[id] || id; }).join('、');
}

/**
 * 讀取 Posts 並正規化為排表與核對邏輯共用的物件格式（只含 Active=TRUE，按 DisplayOrder 排序）。
 * @returns {Object[]} 正規化後的崗位物件陣列
 */
function readPostsNormalized_(opts) {
  return readPosts_(opts).map(function (row) {
    return {
      postId: row[COLUMNS.POSTS.POST_ID],
      postNameTC: row[COLUMNS.POSTS.POST_NAME_TC],
      slotCount: Number(row[COLUMNS.POSTS.SLOT_COUNT]) || 1,
      distinctWithinPost: isTrueValue_(row[COLUMNS.POSTS.DISTINCT_WITHIN_POST]),
      frequency: String(row[COLUMNS.POSTS.FREQUENCY] || POST_FREQUENCY.WEEKLY).toUpperCase(),
      autoGenerate: isTrueValue_(row[COLUMNS.POSTS.AUTO_GENERATE]),
      allowConsecutive: String(row[COLUMNS.POSTS.ALLOW_CONSECUTIVE] || ALLOW_CONSECUTIVE.ALLOW).toUpperCase(),
      mutexGroup: String(row[COLUMNS.POSTS.MUTEX_GROUP] || '').trim(),
      displayOrder: Number(row[COLUMNS.POSTS.DISPLAY_ORDER]),
      emptyDisplay: row[COLUMNS.POSTS.EMPTY_DISPLAY],
      earlyArrivalMinutes: Number(row[COLUMNS.POSTS.EARLY_ARRIVAL_MINUTES]) || 0,
      // 第十六輪批次階段 B：擔任這個崗位所需的身分（逗號分隔＝任一符合即可）。
      // 欄不存在時 row[...] 是 undefined，`splitList_()` 會得出空陣列＝沒有要求，
      // 所以未補建這一欄的舊環境完全不受影響。
      requiredRoles: String(row[COLUMNS.POSTS.REQUIRED_ROLES] || '').trim(),
      // 第八十五輪批次 LD 組：每人每季最多幾次；留空（或欄不存在）＝不限（null）
      maxPerPersonPerQuarter: parsePostMaxPerPerson_(row[COLUMNS.POSTS.MAX_PER_PERSON_PER_QUARTER]),
      // 第九十輪批次 QB 組：FALSE＝只作名單組別（只有 `{includeGroups: true}` 才會讀到）
      showInRoster: isPostShownInRoster_(row)
    };
  });
}

/**
 * 第八十五輪批次 LD 組：`Posts.MaxPerPersonPerQuarter` 的值。留空／不是數字／負數 ⇒ null（不限）。
 * @param {*} raw 原值
 * @returns {?number}
 */
function parsePostMaxPerPerson_(raw) {
  if (raw === '' || raw === null || raw === undefined) return null;
  const n = Number(raw);
  if (isNaN(n) || n < 0) return null;
  return Math.floor(n);
}

/**
 * 讀取指定季度的 ServiceDates 並正規化，按 WeekIndex 由小到大排序。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區名稱
 * @returns {Object[]} 正規化後的主日物件陣列
 */
function readServiceDatesNormalized_(quarterId, timezone) {
  // 第一百一十八輪批次 ZB 組：合堂主日不自動排的崗位（有合堂主日才讀 Config）
  let noAuto = null;
  // 第一百二十二輪批次 DA 組：合堂主日由當日主席擔任的崗位（合堂包括合堂特別主日；有合堂主日才讀 Config）
  let follow = null;
  const specialDates = readCombinedSpecialDates_(quarterId, timezone);
  const rows = readServiceDates_(quarterId).map(function (row) {
    const kind = row[COLUMNS.SERVICE_DATES.COMBINED_KIND];
    const combinedKind = String(kind === undefined || kind === null ? '' : kind).trim().toUpperCase();
    const serviceDate = toDateString_(row[COLUMNS.SERVICE_DATES.SERVICE_DATE], timezone);
    const combined = isCombinedSunday_(combinedKind, serviceDate, specialDates);
    if (combinedKind && noAuto === null) noAuto = readCombinedNoAutoPostIds_();
    if (combined && follow === null) follow = readCombinedFollowChairPostIds_();
    return {
      serviceDateId: row[COLUMNS.SERVICE_DATES.SERVICE_DATE_ID],
      serviceDate: serviceDate,
      weekIndex: Number(row[COLUMNS.SERVICE_DATES.WEEK_INDEX]),
      isFirstSundayOfMonth: isTrueValue_(row[COLUMNS.SERVICE_DATES.IS_FIRST_SUNDAY_OF_MONTH]),
      serviceType: row[COLUMNS.SERVICE_DATES.SERVICE_TYPE],
      specialId: row[COLUMNS.SERVICE_DATES.SPECIAL_ID],
      autoGenerate: isTrueValue_(row[COLUMNS.SERVICE_DATES.AUTO_GENERATE]),
      // 第九十輪批次 QB 組：詩班獻詩（欄不存在 ⇒ false）
      choirSinging: isTrueValue_(row[COLUMNS.SERVICE_DATES.CHOIR_SINGING]),
      combinedKind: combinedKind,
      noAutoPostIds: combinedKind ? noAuto.slice() : [],
      followChairPostIds: combined ? follow.slice() : []
    };
  });
  rows.sort(function (a, b) { return a.weekIndex - b.weekIndex; });
  return rows;
}

/**
 * 讀取 Unavailable 並正規化，只保留 Status=ACTIVE 的紀錄。
 * @param {string} timezone 時區名稱
 * @returns {Object[]} 正規化後的不可服侍時段陣列
 */
/**
 * 第三十四輪批次乙3：**「呢一筆不能服侍算唔算生效」——全系統唯一嘅判斷。**
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️ 點解要抽出嚟
 * ─────────────────────────────────────────────────────────────────────
 *
 * 2026-08-20 實測：把一行改成 `CANCELLED` 之後，**排表引擎已經正確咁忽略咗佢**
 *（呢個函式下面嗰個 filter），但幹事畫面「不能服侍的日期」照樣把佢列喺
 * 「生效中」——因為 `WebAppUnavailable.gs` 嗰邊由頭到尾**完全冇睇 `Status`**，
 * 只係按日期分「生效中」同「過期」。
 *
 * 兩層對「生效」有兩套理解，而且**係危險嗰個方向**：
 * 幹事會以為一條已經取消嘅限制仍然生效，於是唔敢派嗰個人。
 * 呢個係本專案 bug class 第 3 條。
 *
 * 而家兩邊都叫呢一個函式。要改「點先算生效」就改呢度一個地方。
 *
 * @param {Object} row `readUnavailable_()` 出嚟嘅一列
 * @returns {boolean} 生效（`Status` 係 ACTIVE）先回 true
 */
function isUnavailableRowActive_(row) {
  return String(row[COLUMNS.UNAVAILABLE.STATUS] || '').trim().toUpperCase()
    === UNAVAILABLE_VALUES.STATUS_ACTIVE;
}

function readUnavailableNormalized_(timezone) {
  return readUnavailable_()
    .filter(isUnavailableRowActive_)
    .map(function (row) {
      return {
        personId: row[COLUMNS.UNAVAILABLE.PERSON_ID],
        dateFrom: toDateString_(row[COLUMNS.UNAVAILABLE.DATE_FROM], timezone),
        dateTo: toDateString_(row[COLUMNS.UNAVAILABLE.DATE_TO], timezone),
        appliesTo: String(row[COLUMNS.UNAVAILABLE.APPLIES_TO] || UNAVAILABLE_VALUES.APPLIES_TO_ALL).toUpperCase(),
        postIds: splitList_(row[COLUMNS.UNAVAILABLE.POST_IDS]),
        // 第二十一輪批次階段 A：硬規則違反三分類要判斷「呢行申報係咪
        // 版本生成之後先新增」，所以要帶埋建立時間。原值照傳（唔喺呢度
        // 格式化）——`toEpochMillis_()` 會處理 Date 物件同字串兩種情況。
        createdAt: row[COLUMNS.UNAVAILABLE.CREATED_AT]
      };
    });
}

/**
 * 第一百二十三輪批次 EA 組：全部有效別名，逐行一項。`readNameAlias_()` 以別名為鍵，兩個人同一個別名時只留下一個，
 * 不可以用來判斷「是否剛好一個人」。
 * @returns {{alias: string, personId: string}[]}
 */
function readNameAliasPairs_() {
  const A = COLUMNS.NAME_ALIAS;
  return readSheet_(SHEETS.NAME_ALIAS).filter(function (row) {
    return isTrueValue_(row[A.ACTIVE]) && row[A.ALIAS] && row[A.PERSON_ID];
  }).map(function (row) { return { alias: String(row[A.ALIAS]).trim(), personId: String(row[A.PERSON_ID]).trim() }; });
}

/**
 * 讀取 NameAlias 工作表，建立 Alias 到 PersonID 的對照。只計入 Active=TRUE 的紀錄。
 * @returns {Object.<string, string>} {alias: personId}
 */
function readNameAlias_() {
  const rows = readSheet_(SHEETS.NAME_ALIAS);
  const map = {};
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!isTrueValue_(row[COLUMNS.NAME_ALIAS.ACTIVE])) continue;
    const alias = row[COLUMNS.NAME_ALIAS.ALIAS];
    const personId = row[COLUMNS.NAME_ALIAS.PERSON_ID];
    if (!alias || !personId) continue;
    map[alias] = personId;
  }
  return map;
}

/**
 * 讀取指定季度的 ServiceDates（主日日期清單）。
 * @param {string} quarterId 季度 ID，例如 "2026T4"
 * @returns {Object[]} 該季度的主日物件陣列
 */
function readServiceDates_(quarterId) {
  return readSheet_(SHEETS.SERVICE_DATES).filter(function (row) {
    return row[COLUMNS.SERVICE_DATES.QUARTER_ID] === quarterId;
  });
}

/**
 * 第七十五輪批次 CC 組：特別主日用唔用（Config `SPECIAL_SUNDAYS_ENABLED`，預設 FALSE）。
 *
 * ⚠️ 讀唔到 Config 都當 FALSE（Ivan 已決定拿走特別主日；靜靜開返舊行為反而會令
 * 幹事見到佢以為已經冇咗嘅「特殊主日」）。
 * @returns {boolean}
 */
function isSpecialSundaysEnabled_() {
  try {
    return getConfig_(CONFIG_KEYS.SPECIAL_SUNDAYS_ENABLED, DEFAULTS.SPECIAL_SUNDAYS_ENABLED) === true;
  } catch (err) {
    return false;
  }
}

/**
 * 讀取指定季度的 SpecialSundays（特別主日安排）。
 * @param {string} quarterId 季度 ID，例如 "2026T4"
 * @returns {Object[]} 該季度的特別主日物件陣列
 */
function readSpecialSundays_(quarterId) {
  // 第七十五輪批次 CC 組：關咗（預設）⇒ 一律當冇特別主日。呢度係生成、調整、核對、匯入、
  // 角色影響、軟規則量度、grid 標題／外部單位索引嘅共同入口，所以只喺呢度關一次。
  if (!isSpecialSundaysEnabled_()) return [];
  return readSheet_(SHEETS.SPECIAL_SUNDAYS).filter(function (row) {
    return row[COLUMNS.SPECIAL_SUNDAYS.QUARTER_ID] === quarterId;
  });
}

/**
 * 讀取 Unavailable 工作表（請假／不可用時段），回傳所有紀錄。
 * @returns {Object[]} 不可用時段物件陣列
 */
function readUnavailable_() {
  return readSheet_(SHEETS.UNAVAILABLE);
}

/**
 * 讀取 RuleSettings 工作表，回傳以 RuleID 為鍵的規則物件對照表。
 * @returns {Object.<string, Object>} {ruleId: 規則物件}
 */
function readRules_() {
  const rows = readSheet_(SHEETS.RULE_SETTINGS);
  const map = {};
  for (let i = 0; i < rows.length; i++) {
    const ruleId = rows[i][COLUMNS.RULE_SETTINGS.RULE_ID];
    if (!ruleId) continue;
    map[ruleId] = rows[i];
  }
  return map;
}

/**
 * 判斷儲存格的布林值，同時處理實際布林值與 "TRUE"/"FALSE" 字串。
 * @param {*} value 儲存格原始值
 * @returns {boolean} 是否視為 TRUE
 */
function isTrueValue_(value) {
  if (value === true) return true;
  return String(value).trim().toUpperCase() === 'TRUE';
}

/**
 * 第六十三輪批次 A 組：這一季某一版喺 `RosterAssignments` 最後一次改動嘅時間。
 *
 * 「過期」嘅兩個判斷都靠佢：公開連結（`evaluatePublicLinkFreshness_()`）
 * 同個人 PDF（`isPersonalPdfStale_()`）。填講員／翻譯／獻花係直接改最新版本
 *（唔造新版本），所以只有 `UpdatedAt` 先睇得出「內容喺發佈／產生之後改過」。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {string} timezone 時區
 * @returns {?string} `yyyy-MM-dd HH:mm:ss`；一格都冇時間就回 null
 */
function readLatestAssignmentUpdatedAt_(quarterId, versionNo, timezone) {
  const A = COLUMNS.ROSTER_ASSIGNMENTS;
  let max = null;
  readSheet_(SHEETS.ROSTER_ASSIGNMENTS).forEach(function (row) {
    if (String(row[A.QUARTER_ID] || '').trim() !== quarterId) return;
    if (Number(row[A.VERSION_NO]) !== Number(versionNo)) return;
    const t = normalizeSheetTimestamp_(row[A.UPDATED_AT], timezone);
    if (t && (max === null || t > max)) max = t;
  });
  return max;
}

/**
 * 第六十三輪批次 B 組：**特別主日逐日嘅安排——生成器同「開季前準備」共用。**
 *
 * 只計 `Active = TRUE`（Active=FALSE 代表幹事已經決定唔用呢一列）。
 *
 * ⚠️ 「開季前準備」本來自己數「講員未填」，完全唔理特別主日
 *（`SkipPostIDs` 有 `PREACHER` 嗰週照計「未填」）。佢同生成器一定要讀
 * 同一份——各寫一份嘅話，生成器話嗰週唔設講員，開季前準備就話未填。
 *
 * @param {Object[]} specialRows `SpecialSundays` 嘅列（呼叫端已篩季度）
 * @param {string} timezone 時區
 * @returns {Object.<string, {specialId: string, skipPostIds: string[], lockPostIds: string[]}>}
 */
function buildSpecialSundayByDate_(specialRows, timezone) {
  const S = COLUMNS.SPECIAL_SUNDAYS;
  const byDate = {};
  (specialRows || [])
    .filter(function (row) { return isTrueValue_(row[S.ACTIVE]); })
    .forEach(function (row) {
      const dateStr = toDateString_(row[S.SERVICE_DATE], timezone);
      if (!dateStr) return;
      byDate[dateStr] = {
        specialId: row[S.SPECIAL_ID],
        skipPostIds: splitList_(row[S.SKIP_POST_IDS]),
        lockPostIds: splitList_(row[S.LOCK_POST_IDS])
      };
    });
  return byDate;
}

/**
 * 第七十四輪批次 BC 組：這一個版本有冇**已經通知過人**（正式發出或改動後重發）。
 *
 * 現場（第七十三輪 K1）：2028T3 已正式發出，〔填講員／翻譯／獻花〕仍然直接改寫已寄出那一版嘅
 * `RosterAssignments`，結果寄出紀錄同內容對唔上，而且「只寄給安排有改動的人」拿最新版同「上次寄出的版本」
 * 比較——兩者係同一版 ⇒ 填獻花嗰位會友永遠收唔到通知。
 *
 * 判斷：`SendLog` 有呢一版（`VersionNo`）嘅 `OFFICIAL` 或 `RESEND` 紀錄，而且 Status 屬「已收到」
 * （`isNoticeReceivedRecord_()`＝SENT／DRY_RUN／SKIPPED_UNCHANGED／EXTERNAL，補寄工具同一個共用判斷，
 * 唔另寫一套）。**按版本判斷**：已正式發出之後存成新一版（未寄）就恢復照舊直接填。
 *
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {Object[]=} sendLogRows 選填；唔傳就自己讀 SendLog
 * @returns {boolean}
 */
function isVersionNoticeSent_(quarterId, versionNo, sendLogRows) {
  if (!quarterId || versionNo === undefined || versionNo === null) return false;
  const C = COLUMNS.SEND_LOG;
  if (!sendLogRows) {
    // 連 SendLog 工作表都未建立 ⇒ 從來冇寄過任何嘢；其他讀取失敗唔吞，照樣拋出（唔可以靜靜當成「未寄」）
    if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.SEND_LOG)) return false;
  }
  return (sendLogRows || readSheet_(SHEETS.SEND_LOG)).some(function (row) {
    if (String(row[C.QUARTER_ID] || '').trim() !== quarterId) return false;
    if (Number(row[C.VERSION_NO]) !== Number(versionNo)) return false;
    const stage = String(row[C.STAGE] || '').trim();
    if (stage !== MAIL_STAGES.OFFICIAL && stage !== MAIL_STAGES.RESEND) return false;
    return isNoticeReceivedRecord_({ status: String(row[C.STATUS] || '').trim() });
  });
}

/* ═════════════════════════════════════════════════════════════════════
 * 第七十五輪批次 CC 組：每週標題（放喺 SheetReader.gs：全部測試同入口都會載入呢個檔）
 * ═════════════════════════════════════════════════════════════════════ */

/**
 * 第七十五輪批次 CC 組：**每週標題可以喺職事表直接改。**
 *
 * ═════════════════════════════════════════════════════════════════════
 * Ivan 嘅決定
 * ═════════════════════════════════════════════════════════════════════
 *
 * 「確認特別主日」可唔可以拿走？崗位跟職事表，未有就由幹事喺介面填；
 * 喺介面都可以改嗰一週嘅標題（浸禮崇拜、堂慶……），少一個功能，易用易學。
 *
 * 所以：特別主日預設關閉（`SPECIAL_SUNDAYS_ENABLED`），而職事表工作表嘅「類型」欄
 *（現時寫「主日崇拜」）由幹事直接改。〔儲存〕時：
 *
 *   ・「類型」欄同預期唔同 ⇒ 算一項改動（出現喺「你改了這 N 格」）
 *   ・寫入 `ServiceDates.Title`（空白 ＝ 預設；改返預設 ⇒ 清空）
 *   ・之後每一版職事表、公開職事表、個人 PDF、個人頁都用呢個標題
 *
 * ⚠️ 「預期」＝ 呢一週而家應該顯示乜（`Title` 有值就係佢，否則 `ServiceType`
 *（＋特別主日名稱，如果仲開住））。比對嘅係**顯示文字**，同人手改動偵測
 *「渲染再比對」係同一個做法（第二十輪 A2）。
 *
 * ⚠️ 舊版本嘅工作表唔會改——佢哋嘅「類型」欄保留當時顯示嘅標題。
 *「用某一版作起點」（CH 組）會連「類型」欄一齊抄，所以儲存時標題會跟返嗰一版。
 */

/** 職事表工作表「類型」欄嘅位置（第 3 欄；第 1 欄日期、第 2 欄週次）。 */
const WEEK_TITLE_GRID_COLUMN = 3;

/**
 * 呢一季每週嘅自訂標題 `{yyyy-MM-dd: Title}`（只含有值嘅週）。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {Object.<string, string>}
 */
function buildWeekTitleIndex_(quarterId, timezone) {
  const S = COLUMNS.SERVICE_DATES;
  const index = {};
  readServiceDates_(quarterId).forEach(function (row) {
    const title = String(row[S.TITLE] === undefined || row[S.TITLE] === null ? '' : row[S.TITLE]).trim();
    if (!title) return;
    const d = toDateString_(row[S.SERVICE_DATE], timezone);
    if (d) index[d] = title;
  });
  return index;
}

/**
 * 「類型」欄應該顯示嘅文字。純函式。
 * @param {*} serviceType `ServiceDates.ServiceType`
 * @param {string=} specialTitle 特別主日名稱（關咗就係空）
 * @param {string=} weekTitle `ServiceDates.Title`
 * @returns {string}
 */
function resolveWeekTypeText_(serviceType, specialTitle, weekTitle) {
  const t = String(weekTitle || '').trim();
  return t || describeServiceType_(serviceType, specialTitle);
}

/**
 * 每一週「類型」欄應該顯示嘅文字 `{yyyy-MM-dd: 文字}`。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {Object.<string, string>}
 */
function buildTypeTextByDate_(quarterId, timezone) {
  const S = COLUMNS.SERVICE_DATES;
  const specialTitles = buildSpecialSundayTitleIndex_(quarterId, timezone);
  const out = {};
  readServiceDates_(quarterId).forEach(function (row) {
    const d = toDateString_(row[S.SERVICE_DATE], timezone);
    if (!d) return;
    out[d] = resolveWeekTypeText_(row[S.SERVICE_TYPE], specialTitles[d], row[S.TITLE]);
  });
  return out;
}

/**
 * 公開職事表／個人頁／匯入表嗰種「日期下面寫一行標題」用嘅索引：
 * 特別主日名稱（開住先有）再由每週自訂標題蓋過。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {Object.<string, string>}
 */
function buildDisplayTitleIndex_(quarterId, timezone) {
  const merged = Object.assign({}, buildSpecialSundayTitleIndex_(quarterId, timezone));
  const weekTitles = buildWeekTitleIndex_(quarterId, timezone);
  Object.keys(weekTitles).forEach(function (d) { merged[d] = weekTitles[d]; });
  return merged;
}

/**
 * 讀職事表工作表嘅「類型」欄 `{yyyy-MM-dd: 文字}`。
 * @param {string} sheetName 工作表名
 * @param {string} timezone 時區
 * @returns {Object.<string, string>}
 */
function readGridTypeColumn_(sheetName, timezone) {
  // ⚠️ 讀唔到「類型」欄唔可以令整個 context 建唔到（人手改動偵測仲要照做）——
  // 工作表本身唔見咗嘅話，`readGridPersonIds_()` 已經會大聲拋錯。呢度只係少咗標題偵測，記 WARN。
  try {
    return readGridTypeColumnUnsafe_(sheetName, timezone);
  } catch (err) {
    log_('WARN', 'readGridTypeColumn_ 讀不到「類型」欄（每週標題改動這次偵測不到）：' + err.message);
    return {};
  }
}

/**
 * `readGridTypeColumn_()` 嘅本體（會拋錯）。
 * @param {string} sheetName 工作表名
 * @param {string} timezone 時區
 * @returns {Object.<string, string>}
 */
function readGridTypeColumnUnsafe_(sheetName, timezone) {
  // 第九十五輪批次 VA 組：經同一次載入的記憶讀（狀態卡載入時不重讀；其他流程照舊每次讀）
  const info = readGridSheetInfo_(sheetName);
  if (!info.sheet) throw new Error('找不到工作表: ' + sheetName);
  const lastRow = info.lastRow;
  if (lastRow < 3) return {};
  const keys = readGridRangeValues_(info, sheetName, 2, 1, 1, WEEK_TITLE_GRID_COLUMN)[0];
  // ⚠️ 用第 2 行機器鍵確認第 3 欄真係「類型」，唔係靠位置估。
  if (String(keys[WEEK_TITLE_GRID_COLUMN - 1] || '').trim() !== GRID_KEYS.TYPE) return {};
  const values = readGridRangeValues_(info, sheetName, 3, 1, lastRow - 2, WEEK_TITLE_GRID_COLUMN);
  const out = {};
  values.forEach(function (row) {
    const d = toDateString_(row[0], timezone);
    if (d) out[d] = String(row[WEEK_TITLE_GRID_COLUMN - 1] === null || row[WEEK_TITLE_GRID_COLUMN - 1] === undefined
      ? '' : row[WEEK_TITLE_GRID_COLUMN - 1]).trim();
  });
  return out;
}

/**
 * 「類型」欄有冇被改過。**純運算**（資料由 `buildFineTuneContext_()` 放好）。
 *
 * `context.gridTypeValues` 冇 ⇒ 呢個 context 冇讀 grid（例如 `skipGrid`）⇒ 冇改動。
 * 有 grid 但冇 `context.gridRender.typeTextByDate` ⇒ **拋錯**：唔知預期係乜就唔可以靜靜當冇改。
 * @param {Object} context fine-tune context
 * @returns {Object[]} 每項 `{serviceDate, fromTitle, toTitle}`
 */
function detectWeekTitleChanges_(context) {
  const grid = context && context.gridTypeValues;
  if (!grid || Object.keys(grid).length === 0) return [];
  const expected = context.gridRender && context.gridRender.typeTextByDate;
  if (!expected) {
    throw new Error('偵測每週標題改動需要 `context.gridRender.typeTextByDate`（每週「類型」欄本來應該顯示甚麼）。'
      + '用 `buildGridRenderContext_()` 產生，不要自己拼。');
  }
  const out = [];
  Object.keys(grid).sort().forEach(function (d) {
    if (!Object.prototype.hasOwnProperty.call(expected, d)) return;   // 唔係呢一季嘅日期
    const now = String(grid[d] || '').trim();
    const want = String(expected[d] || '').trim();
    if (now !== want) out.push({ serviceDate: d, fromTitle: want, toTitle: now });
  });
  return out;
}

/**
 * 確保 `ServiceDates` 有「Title」一欄（第 1 行中文標題、第 2 行機器鍵）。冇就加喺最尾。
 * @param {Sheet} sheet ServiceDates 工作表
 * @returns {number} 「Title」欄嘅欄號（1-based）
 */
function ensureServiceDatesTitleColumn_(sheet) {
  const lastCol = sheet.getLastColumn();
  const keys = sheet.getRange(2, 1, 1, lastCol).getValues()[0].map(function (k) { return String(k || '').trim(); });
  const at = keys.indexOf(COLUMNS.SERVICE_DATES.TITLE);
  if (at !== -1) return at + 1;
  const col = lastCol + 1;
  sheet.getRange(1, col).setValue('每週標題（空白＝預設）');
  sheet.getRange(2, col).setValue(COLUMNS.SERVICE_DATES.TITLE);
  return col;
}

/**
 * 把「類型」欄嘅改動寫入 `ServiceDates.Title`。**會寫入**（逐週寫 AuditLog）。
 *
 * 改成同預設（`ServiceType`＋特別主日名稱）一樣 ⇒ 清空 Title（即係「改返預設」）。
 * 改成空白 ⇒ 都係清空（「類型」欄唔可以冇字——下一版會顯示預設）。
 * @param {string} quarterId 季度 ID
 * @param {Object[]} titleChanges `detectWeekTitleChanges_()` 嘅結果
 * @param {string} timezone 時區
 * @param {string} source 呼叫者（AuditLog）
 * @returns {number} 寫咗幾多週
 */
function writeWeekTitles_(quarterId, titleChanges, timezone, source) {
  if (!titleChanges || titleChanges.length === 0) return 0;
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.SERVICE_DATES);
  if (!sheet) throw new Error('找不到工作表: ' + SHEETS.SERVICE_DATES);
  const titleCol = ensureServiceDatesTitleColumn_(sheet);
  const lastCol = sheet.getLastColumn();
  const keys = sheet.getRange(2, 1, 1, lastCol).getValues()[0].map(function (k) { return String(k || '').trim(); });
  const S = COLUMNS.SERVICE_DATES;
  const qCol = keys.indexOf(S.QUARTER_ID);
  const dCol = keys.indexOf(S.SERVICE_DATE);
  const tCol = keys.indexOf(S.SERVICE_TYPE);
  const lastRow = sheet.getLastRow();
  if (lastRow < 3) return 0;
  const values = sheet.getRange(3, 1, lastRow - 2, lastCol).getValues();
  const specialTitles = buildSpecialSundayTitleIndex_(quarterId, timezone);
  const byDate = {};
  titleChanges.forEach(function (c) { byDate[c.serviceDate] = c; });

  let written = 0;
  values.forEach(function (row, i) {
    if (String(row[qCol] || '').trim() !== quarterId) return;
    const d = toDateString_(row[dCol], timezone);
    const change = byDate[d];
    if (!change) return;
    const defaultText = describeServiceType_(row[tCol], specialTitles[d]);
    const newTitle = (change.toTitle === '' || change.toTitle === defaultText) ? '' : change.toTitle;
    sheet.getRange(i + 3, titleCol).setValue(sheetSafeText_(newTitle));   // 第一百零九輪批次 SC 組：不可以變成公式
    written++;
    writeAuditLog_({
      action: 'WEEK_TITLE_CHANGED',
      targetSheet: SHEETS.SERVICE_DATES,
      targetKey: quarterId + '|' + d,
      oldValue: change.fromTitle,
      newValue: newTitle || ('（預設）' + defaultText),
      source: source || 'writeWeekTitles_',
      notes: '幹事在職事表「類型」欄改了每週標題'
    });
  });
  return written;
}

/** 第七十八輪批次 FB 組：儲存新版本之後舊表還原唔到嘅 AuditLog 動作名。 */
const BASE_SHEET_RESTORE_FAILED_ACTION = 'BASE_SHEET_RESTORE_FAILED';

/**
 * ⚠️ 第七十八輪批次 FB 組：**新版本建立之後，把作為起點嗰張舊表還原成佢自己嗰一版。**
 *
 * 現場（第七十七輪回歸 G12）：幹事喺 `Roster_2028T3_v0` 上直接改咗 5 格 → 儲存成第 1 版
 *（新表 `_v1`）。`_v0` 上面嗰 5 格人手改動一直留住，〔查看這一版〕揀第 0 版見到嘅係人手改過嘅
 * 內容；而儲存完成窗寫「第 0 版原封不動保留」。幹事改嘅係最新嗰張表，新版本寫入新表，
 * 所以舊表要喺呢度還原（`writeVersionContentIntoSheet_()`，連「類型」欄）。
 *
 * 所有建立新版本、而又以一張舊表作起點嘅路都要叫：〔儲存〕、接受建議、套用修改申報
 *（`applyRequests_()`）、回退、匯入、選單「套用決定」。生成（`MultiRun.gs`）唔用舊表，唔叫。
 *
 * ⚠️ 還原失敗**唔可以**令儲存失敗——新版本已經建立咗。記 AuditLog，回傳原因俾完成窗
 * 講一句「第 K 版的工作表未能還原，查看時系統會再試」（〔查看這一版〕嗰陣會再還原一次）。
 * @param {string} quarterId 季度 ID
 * @param {?number} baseVersionNo 作為起點嘅舊版本號（冇 ⇒ 乜都唔做）
 * @param {string} source 呼叫者（AuditLog）
 * @returns {{restoredCells: number, failed: string}}
 */
function restoreBaseSheetAfterNewVersion_(quarterId, baseVersionNo, source) {
  const out = { restoredCells: 0, failed: '' };
  if (baseVersionNo === null || baseVersionNo === undefined || baseVersionNo === '') return out;
  const base = Number(baseVersionNo);
  if (isNaN(base) || base < 0) return out;
  try {
    const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
    const sheetName = findVersionRowForPicker_(quarterId, base).sheetName;
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
    if (!sheet) throw new Error('找不到工作表「' + sheetName + '」');
    const r = writeVersionContentIntoSheet_(quarterId, base, sheet, timezone);
    out.restoredCells = r.cellCount + r.titleCount;
  } catch (err) {
    out.failed = String((err && err.message) || err);
    log_('WARN', 'restoreBaseSheetAfterNewVersion_ 第 ' + base + ' 版的工作表未能還原：' + out.failed);
    try {
      writeAuditLog_({
        action: BASE_SHEET_RESTORE_FAILED_ACTION,
        targetSheet: buildRosterSheetName_(quarterId, base),
        targetKey: quarterId + '-v' + base,
        oldValue: '',
        newValue: '',
        source: source || 'restoreBaseSheetAfterNewVersion_',
        notes: '新版本已經建立；第 ' + base + ' 版的工作表未能還原（' + out.failed + '），查看時系統會再試'
      });
    } catch (logErr) {
      log_('WARN', '還原失敗紀錄寫不進 AuditLog：' + logErr.message);
    }
  }
  return out;
}

/** 「類型」欄改動喺逐格清單入面用嘅假崗位鍵（唔會撞到任何真崗位 ID）。 */
const WEEK_TITLE_POST_KEY = '__TITLE__';
/** 「類型」欄改動喺清單入面顯示嘅名。 */
const WEEK_TITLE_LABEL_TC = '類型（每週標題）';

/**
 * 把標題改動砌成「你改了這 N 格」清單嘅行（三個畫面三種欄名都填齊）。
 * @param {Object[]} titleChanges `detectWeekTitleChanges_()` 嘅結果
 * @returns {Object[]}
 */
function buildWeekTitleChangeRows_(titleChanges) {
  return (titleChanges || []).map(function (c) {
    return {
      serviceDate: c.serviceDate,
      postId: WEEK_TITLE_POST_KEY,
      postNameTC: WEEK_TITLE_LABEL_TC,
      slotIndex: 1,
      isTitle: true,
      originalName: c.fromTitle || '（空白）',
      manualName: c.toTitle || '（空白，改回預設）',
      fromName: c.fromTitle || '（空白）',
      toName: c.toTitle || '（空白，改回預設）',
      source: 'MANUAL'
    };
  });
}

/**
 * 第七十四輪批次 BC 組：grid 文字係咪「幹事填咗人」（唔係空白、唔係佔位文字）。
 * 佔位文字用 `GRID_PLACEHOLDER_TEXTS`、`GRID_LABELS.PENDING`、`GRID_LABELS.GAP`——同寫 grid 嗰邊同一份。
 * @param {*} value 儲存格值
 * @returns {boolean}
 */
function isGridCellFilledByPerson_(value) {
  const text = String(value === null || value === undefined ? '' : value).trim();
  if (!text) return false;
  if (GRID_PLACEHOLDER_TEXTS.indexOf(text) !== -1) return false;
  if (text === GRID_LABELS.PENDING || text === GRID_LABELS.GAP) return false;
  // 第七十五輪批次 CD 組：開季前準備而家照工作表計——Config 可改嘅四個顯示標籤
  //（待填／不設／特殊主日／未能安排）都唔係人名。
  try {
    const labels = readGridCellLabels_();
    if ([labels.pending, labels.na, labels.specialSkip, labels.gap].indexOf(text) !== -1) return false;
  } catch (err) { /* 讀唔到 Config ⇒ 只靠上面兩道 */ }
  return true;
}

/**
 * 第七十四輪批次 BC 組：讀最新版本 grid 工作表上，講員／翻譯／獻花**已經有人名**嘅格子。
 * 只喺「已通知過人嘅版本」用（呢啲格只寫咗工作表，未寫入 `RosterAssignments`，要撳
 * 〔儲存及寄出〕先成為新一版）。純讀取；工作表唔存在 ⇒ 空物件。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {string[]} postIds 要讀嘅崗位 ID
 * @param {string} timezone 時區
 * @returns {Object.<string, string>} `yyyy-MM-dd|postId|slotIndex` → 工作表上嘅文字
 */
function readGridFilledManualCells_(quarterId, versionNo, postIds, timezone) {
  const out = {};
  // 第九十五輪批次 VA 組：經同一次載入的記憶讀（和 fine-tune context 讀同一個範圍）
  const sheetName = buildRosterSheetName_(quarterId, versionNo);
  const info = readGridSheetInfo_(sheetName);
  if (!info.sheet) return out;
  const lastRow = info.lastRow;
  const lastCol = info.lastCol;
  if (lastRow < 3 || lastCol < 1) return out;
  const keys = readGridRangeValues_(info, sheetName, 2, 1, 1, lastCol)[0];
  const body = readGridRangeValues_(info, sheetName, 3, 1, lastRow - 2, lastCol);
  body.forEach(function (row) {
    const date = toDateString_(row[0], timezone);
    if (!date) return;
    keys.forEach(function (key, ci) {
      const m = /^(.+)#(\d+)$/.exec(String(key || ''));
      if (!m || postIds.indexOf(m[1]) === -1) return;
      if (!isGridCellFilledByPerson_(row[ci])) return;
      out[date + '|' + m[1] + '|' + Number(m[2])] = String(row[ci]).trim();
    });
  });
  return out;
}

/* ═════════════════════════════════════════════════════════════════════
 * 第七十五輪批次 CE／CF 組：逐格決定（讀）
 * ═════════════════════════════════════════════════════════════════════
 *
 * 寫入喺 `CellDecisions.gs`（`apiSetCellDecisions()`）。讀放喺呢度：檢查、調整、儲存、
 * 寄出都要用，而全部入口都會載入 SheetReader.gs。
 */

/**
 * 正規化格內文字（決定有冇失效就係比呢個）。同人手改動偵測同一個規則（`normalizeCellText_()`）。
 * @param {*} text 格內文字
 * @returns {string}
 */
function normalizeDecisionText_(text) {
  const t = String(text === null || text === undefined ? '' : text).trim();
  return GRID_PLACEHOLDER_TEXTS.indexOf(t) === -1 ? t : '';
}

/**
 * 讀一季**生效中**嘅逐格決定。冇 `CellDecisions` 工作表 ⇒ 空（未有人勾過）。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {Object[]} 每項 `{key, serviceDate, postId, slotIndex, kind, cellText, ruleId}`
 */
function readActiveCellDecisions_(quarterId, timezone) {
  let exists = false;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    exists = !!(ss && ss.getSheetByName && ss.getSheetByName(SHEETS.CELL_DECISIONS));
  } catch (err) {
    exists = false;
  }
  if (!exists) return [];
  const D = COLUMNS.CELL_DECISIONS;
  return readSheet_(SHEETS.CELL_DECISIONS).filter(function (row) {
    return String(row[D.QUARTER_ID] || '').trim() === quarterId
      && String(row[D.STATUS] || '').trim() === CELL_DECISION_STATUS.ACTIVE;
  }).map(function (row) {
    const serviceDate = toDateString_(row[D.SERVICE_DATE], timezone);
    const postId = String(row[D.POST_ID] || '').trim();
    const slotIndex = Number(row[D.SLOT_INDEX]) || 1;
    return {
      key: serviceDate + '|' + postId + '|' + slotIndex,
      serviceDate: serviceDate, postId: postId, slotIndex: slotIndex,
      kind: String(row[D.KIND] || '').trim(),
      cellText: normalizeDecisionText_(row[D.CELL_TEXT]),
      ruleId: String(row[D.RULE_ID] || '').trim()
    };
  });
}

/**
 * 逐格決定索引。`isKept(key, text)`／`isTempHelper(key, text)`：**格內而家嘅文字要同決定嗰陣一樣**先算數。
 * @param {Object[]} decisions `readActiveCellDecisions_()` 嘅結果
 * @returns {{isKept: function(string, string): boolean, isTempHelper: function(string, string): boolean, list: Object[]}}
 */
function buildCellDecisionIndex_(decisions) {
  const byKind = {};
  (decisions || []).forEach(function (d) {
    byKind[d.kind + '§' + d.key] = d.cellText;
  });
  const match = function (kind, key, text) {
    const k = kind + '§' + key;
    return Object.prototype.hasOwnProperty.call(byKind, k)
      && byKind[k] === normalizeDecisionText_(text);
  };
  return {
    list: decisions || [],
    isKept: function (key, text) { return match(CELL_DECISION_KIND.KEEP, key, text); },
    isTempHelper: function (key, text) { return match(CELL_DECISION_KIND.TEMP_HELPER, key, text); }
  };
}

/**
 * 讀一季嘅決定索引（讀唔到 ⇒ 空索引＋WARN；**唔可以當成「全部已決定」**）。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {Object} `buildCellDecisionIndex_()` 嘅結果
 */
function readCellDecisionIndex_(quarterId, timezone) {
  try {
    return buildCellDecisionIndex_(readActiveCellDecisions_(quarterId, timezone));
  } catch (err) {
    log_('WARN', 'readCellDecisionIndex_ 讀不到逐格決定，全部當未決定：' + err.message);
    return buildCellDecisionIndex_([]);
  }
}

/**
 * 某一格職事表上而家嘅文字（決定比對用）。`context.gridValues` 冇嗰格 ⇒ 用版本紀錄嘅名。
 * @param {Object} context fine-tune context
 * @param {string} key `date|post|slot`
 * @returns {string}
 */
function currentCellTextForDecision_(context, key) {
  if (context && context.gridValues && Object.prototype.hasOwnProperty.call(context.gridValues, key)) {
    return normalizeDecisionText_(context.gridValues[key]);
  }
  const a = ((context && context.original) || []).filter(function (o) {
    return o.serviceDate + '|' + o.postId + '|' + o.slotIndex === key;
  })[0];
  return a ? normalizeDecisionText_(a.personName) : '';
}

/**
 * 第七十五輪批次 CE／CF 組：把「認唔出嘅名」同「違反規則嘅格」砌成逐格決定項目。
 *
 * ⚠️ 三個畫面（檢查我的改動、儲存、請系統幫我調整）一定要用同一份——
 * 否則一個畫面話「已確認」，另一個話「未決定」。
 *
 * @param {Object} context fine-tune context
 * @param {Object[]} unresolved overlay 嘅 unresolved
 * @param {Object[]} violations 違反（HARD＋SEMI_HARD；結構性不適用會略過）
 * @param {Object} decisionIndex `buildCellDecisionIndex_()`
 * @param {?Object} releaseContext `buildHardViolationClassContext_()`（讀唔到 ⇒ null，當冇放行）
 * @returns {{names: Object[], rules: Object[]}}
 */
function buildDecisionItems_(context, unresolved, violations, decisionIndex, releaseContext) {
  const postNameById = {};
  (context.posts || []).forEach(function (p) { postNameById[p.postId] = p.postNameTC; });
  const names = (unresolved || []).map(function (u) {
    const key = u.serviceDate + '|' + u.postId + '|' + u.slotIndex;
    const text = normalizeDecisionText_(u.text);
    return {
      kind: CELL_DECISION_KIND.TEMP_HELPER, key: key,
      serviceDate: u.serviceDate, postId: u.postId, postNameTC: postNameById[u.postId] || u.postId,
      slotIndex: u.slotIndex, cellText: text, text: text, expectedText: u.expectedText || '',
      checked: decisionIndex.isTempHelper(key, text)
    };
  });
  const rules = [];
  const seen = {};
  (violations || []).forEach(function (v) {
    if (v.severity !== RULE_LEVELS.HARD && v.severity !== RULE_LEVELS.SEMI_HARD) return;
    if (STRUCTURAL_NA_RULE_IDS.indexOf(v.ruleId) !== -1) return;
    const key = v.serviceDate + '|' + v.postId + '|' + v.slotIndex;
    const dedupe = key + '§' + v.ruleId;
    if (seen[dedupe]) return;
    seen[dedupe] = true;
    const cellText = currentCellTextForDecision_(context, key);
    let released = null;
    let late = false;
    if (v.severity === RULE_LEVELS.HARD && releaseContext) {
      try {
        const c = classifyHardViolations_([v], releaseContext);
        // ⚠️ 第八十三輪批次 JA 組：「之後才申報不能服侍」**唔係已放行**（冇人放行過）——
        // 佢係一格未決定嘅「一定要遵守」違反，有勾選框；勾咗＝放行（儲存時寫放行紀錄）。
        released = c.released.length > 0 ? c.released[0] : null;
        late = c.lateUnavailable.length > 0;
      } catch (err) {
        released = null;
      }
    }
    rules.push({
      kind: CELL_DECISION_KIND.KEEP, key: key,
      serviceDate: v.serviceDate, postId: v.postId,
      postNameTC: v.postNameTC || postNameById[v.postId] || v.postId,
      slotIndex: v.slotIndex, personId: v.personId || '', personName: v.personName || cellText,
      cellText: cellText, ruleId: v.ruleId, severity: v.severity,
      mustFollow: v.severity === RULE_LEVELS.HARD, reason: v.reason || '',
      released: !!released,
      releasedVersionNo: (released && released.releasedVersionNo !== undefined) ? released.releasedVersionNo : null,
      lateUnavailable: late,
      lateLabel: late ? HARD_VIOLATION_CLASS_LABEL.LATE_UNAVAILABLE : '',
      lateNote: late ? lateUnavailableNote_(v.serviceDate) : '',
      checked: !released && decisionIndex.isKept(key, cellText),
      violation: v
    });
  });
  return { names: names, rules: rules };
}

/**
 * 第八十三輪批次 JA 組：「之後才申報不能服侍」嗰一格嘅說明句（逐格決定項目用）。
 * @param {string} serviceDate `yyyy-MM-dd`
 * @returns {string}
 */
function lateUnavailableNote_(serviceDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(serviceDate || ''));
  const day = m ? (Number(m[2]) + '月' + Number(m[3]) + '日') : String(serviceDate || '');
  return '這個人在這一版儲存之後才申報 ' + day + ' 不能服侍。不勾的話，〔請系統幫我調整〕會換人。';
}

/**
 * 逐格決定項目送去前端嘅形狀（唔帶內部嘅 `violation` 物件）。
 * @param {Object} item `buildDecisionItems_()` 嘅一項
 * @returns {Object}
 */
function publicDecisionItem_(item) {
  const out = {};
  Object.keys(item).forEach(function (k) { if (k !== 'violation') out[k] = item[k]; });
  return out;
}

/* 第七十五輪批次 CH 組：〔用這一版作起點〕嘅 AuditLog 標記（寫：`WebAppRollback.gs`；讀：儲存）。 */
/** AuditLog「以舊版本作起點」標記嘅 action。TargetKey＝季度、OldValue＝寫入時最新版本號、NewValue＝起點版本號。 */
const VERSION_START_POINT_ACTION = 'VERSION_START_POINT';

/**
 * 儲存嗰陣：最新一版（`baseVersionNo`）之上有冇「以第 M 版作起點」。
 * 只認**最後一個**而且係喺 `baseVersionNo` 之上寫嘅標記——之後有任何新版本，
 * 基準版本號就唔同，舊標記自然唔再算。
 * @param {Array[]} auditRows `readSheet_(SHEETS.AUDIT_LOG)`
 * @param {string} quarterId 季度 ID
 * @param {number} baseVersionNo 儲存時嘅基準版本
 * @returns {?number} 起點版本號；冇就 null
 */
function findStartPointForSave_(auditRows, quarterId, baseVersionNo, guards) {
  const C = COLUMNS.AUDIT_LOG;
  const g = guards || {};
  let found = null;
  (auditRows || []).forEach(function (r) {
    if (String(r[C.ACTION] || '') !== VERSION_START_POINT_ACTION) return;
    if (String(r[C.TARGET_KEY] || '').trim() !== quarterId) return;
    if (Number(r[C.OLD_VALUE]) !== Number(baseVersionNo)) return;
    // 第七十七輪批次 EH 組（第七十六輪 F1）：標記要**唔早過**基準版本嘅建立時間、亦唔早過該季最後一次重設
    // ——否則重設之前留低嘅舊標記，重新生成到同一個版本號嗰陣會被當成今次嘅起點。
    const ts = normalizeSheetTimestamp_(r[C.TIMESTAMP], g.timezone);
    if (ts) {
      if (g.versionCreatedAt && ts < g.versionCreatedAt) return;
      if (g.lastResetAt && ts < g.lastResetAt) return;
    }
    const m = Number(r[C.NEW_VALUE]);
    if (!isNaN(m)) found = m;
  });
  return found;
}

/** 第七十七輪批次 EH 組：重設季度測試資料完成嗰陣寫嘅 AuditLog action（`QuarterReset.gs`）。 */
const QUARTER_RESET_AFTER_ACTION = 'QUARTER_RESET_BATCH_AFTER';

/**
 * 該季最後一次重設嘅時間（`yyyy-MM-dd HH:mm:ss`）；冇就 null。
 * @param {Array[]} auditRows `readSheet_(SHEETS.AUDIT_LOG)`
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {?string}
 */
function findLastQuarterResetAt_(auditRows, quarterId, timezone) {
  const C = COLUMNS.AUDIT_LOG;
  let last = null;
  (auditRows || []).forEach(function (r) {
    if (String(r[C.ACTION] || '') !== QUARTER_RESET_AFTER_ACTION) return;
    if (String(r[C.TARGET_KEY] || '').trim() !== quarterId) return;
    const ts = normalizeSheetTimestamp_(r[C.TIMESTAMP], timezone);
    if (ts && (last === null || ts > last)) last = ts;
  });
  return last;
}

/**
 * 某一版嘅建立時間（`RosterVersions.CreatedAt`，`yyyy-MM-dd HH:mm:ss`）；搵唔到就 null。
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @param {string} timezone 時區
 * @returns {?string}
 */
function readVersionCreatedAtForStartPoint_(quarterId, versionNo, timezone) {
  const V = COLUMNS.ROSTER_VERSIONS;
  const row = readSheet_(SHEETS.ROSTER_VERSIONS).filter(function (r) {
    return String(r[V.QUARTER_ID] || '').trim() === quarterId && Number(r[V.VERSION_NO]) === Number(versionNo);
  })[0];
  return row ? normalizeSheetTimestamp_(row[V.CREATED_AT], timezone) : null;
}

/**
 * 儲存用嘅來源文字：有起點 ⇒「以第 M 版作起點」；冇 ⇒ null（照用 `BASIS_FINE_TUNE`）。
 * 讀唔到 AuditLog 唔可以令儲存失敗 ⇒ WARN、當冇。
 * @param {string} quarterId 季度 ID
 * @param {number} baseVersionNo 基準版本
 * @returns {?string}
 */
/**
 * 第七十七輪批次 EC 組：由「以第 M 版作起點」呢句攞返 M。唔係呢句（或者 null）⇒ null。
 * @param {?string} basisText `readStartPointBasisForSave_()` 嘅結果
 * @returns {?number}
 */
function parseStartPointVersionNo_(basisText) {
  const m = /^以第 (\d+) 版作起點$/.exec(String(basisText || '').trim());
  return m ? Number(m[1]) : null;
}

/**
 * 第七十七輪批次 EC 組：`RosterVersions.ChangeCounts` 嘅寫法——`manual=N;system=M;start=K`（K 可以空白）。
 * 冇數字（舊路徑、重新生成、匯入……）⇒ 空字串。
 * @param {?{manual: number, system: number, startPoint: ?number}} counts
 * @returns {string}
 */
function formatVersionChangeCounts_(counts) {
  if (!counts) return '';
  const n = function (v) {
    const rounded = Math.round(Number(v));
    return isNaN(rounded) || rounded < 0 ? 0 : rounded;
  };
  const start = counts.startPoint === null || counts.startPoint === undefined || counts.startPoint === ''
    ? '' : String(Math.round(Number(counts.startPoint)));
  return 'manual=' + n(counts.manual) + ';system=' + n(counts.system) + ';start=' + start;
}

/**
 * 第七十七輪批次 EC 組：讀返 `ChangeCounts`。認唔出（舊版本空白）⇒ null——**唔猜**，來源文字照舊。
 * @param {*} value 試算表嗰格
 * @returns {?{manual: number, system: number, startPoint: ?number}}
 */
function parseVersionChangeCounts_(value) {
  const text = String(value === null || value === undefined ? '' : value).trim();
  if (text === '') return null;
  const out = { manual: 0, system: 0, startPoint: null };
  let seen = false;
  text.split(';').forEach(function (part) {
    const kv = part.split('=');
    if (kv.length !== 2) return;
    const key = kv[0].trim();
    const val = kv[1].trim();
    if (key === 'manual' || key === 'system') {
      const num = Number(val);
      if (!isNaN(num)) { out[key] = num; seen = true; }
    } else if (key === 'start') {
      const num = Number(val);
      out.startPoint = val === '' || isNaN(num) ? null : num;
    }
  });
  return seen ? out : null;
}

function readStartPointBasisForSave_(quarterId, baseVersionNo) {
  try {
    const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
    const auditRows = readSheet_(SHEETS.AUDIT_LOG);
    // 第七十七輪批次 EH 組（F1）：標記要唔早過基準版本建立時間、亦唔早過該季最後一次重設
    const m = findStartPointForSave_(auditRows, quarterId, baseVersionNo, {
      timezone: timezone,
      versionCreatedAt: readVersionCreatedAtForStartPoint_(quarterId, baseVersionNo, timezone),
      lastResetAt: findLastQuarterResetAt_(auditRows, quarterId, timezone)
    });
    return m === null ? null : '以第 ' + m + ' 版作起點';
  } catch (err) {
    log_('WARN', 'readStartPointBasisForSave_ 讀不到 AuditLog：' + err.message);
    return null;
  }
}

/**
 * 第七十五輪批次 CP 組：PersonID → 中文名（唯讀；確認清單用）。讀唔到就回空物件、記 WARN。
 * @returns {Object.<string, string>}
 */
function readPersonNameIndex_() {
  const out = {};
  try {
    const N = COLUMNS.NAME_MAPPING;
    readSheet_(SHEETS.NAME_MAPPING).forEach(function (r) {
      const id = String(r[N.PERSON_ID] || '').trim();
      if (id) out[id] = String(r[N.NAME_TC] || '').trim();
    });
  } catch (err) {
    log_('WARN', 'readPersonNameIndex_ 讀不到人員名單：' + err.message);
  }
  return out;
}

/**
 * 第七十五輪批次 CP 組：AuditLog 入面「重設季度測試資料」嘅 Action（`executeQuarterReset_()` 寫）。
 * 呢一行就係「放行失效」嘅標記。
 */
const QUARTER_RESET_AUDIT_ACTION = '重設季度測試資料';

/**
 * 呢一季**最後一次**重設喺 AuditLog 第幾行（陣列索引）；冇重設過 ⇒ -1。
 * AuditLog 只會加、唔會改，行嘅次序就係時間次序。
 * @param {Array[]} auditRows `readSheet_(SHEETS.AUDIT_LOG)`
 * @param {string} quarterId 季度 ID
 * @returns {number}
 */
function lastQuarterResetAuditIndex_(auditRows, quarterId) {
  const C = COLUMNS.AUDIT_LOG;
  let at = -1;
  (auditRows || []).forEach(function (row, i) {
    if (String(row[C.ACTION] || '') === QUARTER_RESET_AUDIT_ACTION
      && String(row[C.TARGET_KEY] || '').trim() === quarterId) at = i;
  });
  return at;
}

/**
 * 第七十六輪批次 DB 組：一格「有冇人」嘅**唯一**定義——有 PersonID，或者有名字
 * （外請講員、名單以外嘅名、這一季臨時幫手都只有名字）。所有「N 格沒有人」都經呢度。
 * @param {*} personId PersonID
 * @param {*} name 名字（PersonNameSnapshot／狀態嘅 freeText）
 * @returns {boolean}
 */
function isCellFilled_(personId, name) {
  if (String(personId === null || personId === undefined ? '' : personId).trim()) return true;
  return String(name === null || name === undefined ? '' : name).trim() !== '';
}

/* ═════════════════════════════════════════════════════════════════════
 * 第七十六輪批次 DC 組：通知不到嘅人——寄出窗「收不到電郵」同第 4 步紙本名單**同一份**
 * ═════════════════════════════════════════════════════════════════════ */

/** 臨時幫手冇 PersonID：紙本名單／個人 PDF 用「NAME:名字」做佢嘅鍵。 */
const TEMP_HELPER_PAPER_KEY_PREFIX = 'NAME:';

/**
 * 紙本鍵 → 臨時幫手名字；唔係臨時幫手嘅鍵 ⇒ 空字串。
 * @param {*} key 紙本名單嘅鍵（PersonID 或 `NAME:名字`）
 * @returns {string}
 */
function tempHelperNameFromPaperKey_(key) {
  const k = String(key === null || key === undefined ? '' : key);
  return k.indexOf(TEMP_HELPER_PAPER_KEY_PREFIX) === 0 ? k.slice(TEMP_HELPER_PAPER_KEY_PREFIX.length).trim() : '';
}

/**
 * 呢一版有份服侍嘅人，分成：冇電郵（名單上）、有電郵、臨時幫手、外請（只數）。**純讀取。**
 *
 * ⚠️ 寄出窗「這幾位收不到電郵」（`buildUnreachablePeople_()`）同第 4 步紙本名單
 * （`apiGetPaperListState()`）都經呢度——兩邊人數一定一樣。
 *   ・有 PersonID ⇒ 睇 `NameMapping`（`readPeople_()`）有冇電郵
 *   ・冇 PersonID 有名，喺系統排嘅崗位（`Posts.AutoGenerate = TRUE`）⇒ 臨時幫手（CE 組）
 *   ・冇 PersonID 有名，喺人手崗位（例如外請講員）⇒ 唔列名，只數
 * @param {string} quarterId 季度 ID
 * @param {number} versionNo 版本號
 * @returns {{noEmail: Object[], withEmail: Object[], tempHelpers: Object[], externalNameCount: number}}
 *   前三份每筆 `{personId, nameTC, cellCount}`；臨時幫手嘅 `personId` 係 `NAME:名字`，另有 `tempHelper: true`
 */
function splitVersionPeopleForNotice_(quarterId, versionNo) {
  const A = COLUMNS.ROSTER_ASSIGNMENTS;
  const N = COLUMNS.NAME_MAPPING;
  const emailById = {};
  const nameById = {};
  readPeople_().forEach(function (row) {
    const id = String(row[N.PERSON_ID] || '').trim();
    if (!id) return;
    emailById[id] = effectivePersonEmail_(row);   // 第九十七輪批次 XA 組：實際電郵（出席系統的 Email，沒有才用幹事補填的 ManualEmail）
    nameById[id] = String(row[N.NAME_TC] || '').trim();
  });
  const autoByPost = {};
  readPostsNormalized_().forEach(function (p) { autoByPost[p.postId] = p.autoGenerate === true; });

  const countById = {};
  const tempCount = {};
  const external = {};
  readSheet_(SHEETS.ROSTER_ASSIGNMENTS).forEach(function (row) {
    if (String(row[A.QUARTER_ID] || '').trim() !== quarterId) return;
    if (Number(row[A.VERSION_NO]) !== versionNo) return;
    const id = String(row[A.PERSON_ID] || '').trim();
    if (id) {
      countById[id] = (countById[id] || 0) + 1;
      return;
    }
    const name = String(row[A.PERSON_NAME_SNAPSHOT] || '').trim();
    if (!name || GRID_PLACEHOLDER_TEXTS.indexOf(name) !== -1) return;
    if (autoByPost[String(row[A.POST_ID] || '').trim()] === true) tempCount[name] = (tempCount[name] || 0) + 1;
    else external[name] = true;
  });

  const noEmail = [];
  const withEmail = [];
  Object.keys(countById).forEach(function (id) {
    const entry = {
      personId: id,
      // ⚠️ 查不到名字**不可以**當成空白略過——那樣幹事會少印一份，而且完全不知道少了誰。
      nameTC: nameById[id] || ('（NameMapping 查不到這個編號：' + id + '）'),
      cellCount: countById[id]
    };
    if (emailById[id]) withEmail.push(entry); else noEmail.push(entry);
  });
  const tempHelpers = Object.keys(tempCount).map(function (name) {
    return { personId: TEMP_HELPER_PAPER_KEY_PREFIX + name, nameTC: name, cellCount: tempCount[name], tempHelper: true };
  });
  const byName = function (a, b) {
    return a.nameTC < b.nameTC ? -1 : (a.nameTC > b.nameTC ? 1 : 0);
  };
  return {
    noEmail: noEmail.sort(byName), withEmail: withEmail.sort(byName),
    tempHelpers: tempHelpers.sort(byName), externalNameCount: Object.keys(external).length
  };
}

/* ═════════════════════════════════════════════════════════════════════
 * 第七十七輪批次 EG 組：出席系統同步嘅狀態同「安全同步」——放喺呢度係因為主畫面（`WebAppDashboard.gs`）
 * 同每一條寄出路（`WebAppFlow.gs`／`WebAppZone4.gs`）都會叫，而佢哋唔一定載入 `HwcasSync.gs`。
 * 真正讀出席系統、寫 NameMapping 嘅 `syncPeopleFromHwcasByMemberNo_()` 仍然喺 `HwcasSync.gs`；
 * 佢唔存在（例如測試只載入部分檔案）⇒ `runHwcasSyncSafely_()` 當成「讀不到出席系統」，唔拋。
 * ═════════════════════════════════════════════════════════════════════ */

/** Script Properties 嘅鍵：上次同步時間（epoch ms）、顯示文字、上次錯誤。 */
const HWCAS_SYNC_LAST_AT_KEY = 'HWCAS_SYNC_LAST_AT';
const HWCAS_SYNC_LAST_TEXT_KEY = 'HWCAS_SYNC_LAST_TEXT';
const HWCAS_SYNC_LAST_ERROR_KEY = 'HWCAS_SYNC_LAST_ERROR';
/** 寄出之前：10 分鐘內已更新過就略過。 */
const HWCAS_SYNC_MIN_INTERVAL_MS = 10 * 60 * 1000;

/**
 * 第九十五輪批次 VB 組：打開幹事介面時的同步正在進行（拿着 DocumentLock）。這段時間按改動按鈕被鎖拒絕，
 * `withMutationLock_()` 講這一句，而不是「另一個動作仍在進行」。記號放 CacheService（兩分鐘自動過期，
 * 同步中途出錯也不會一直留着）。
 */
const HWCAS_SYNC_RUNNING_CACHE_KEY = 'HWCAS_SYNC_RUNNING';
const HWCAS_SYNC_RUNNING_TTL_SECONDS = 120;
const HWCAS_SYNC_BUSY_TEXT = '出席系統正在同步（約十秒），請稍後再按。';

/**
 * @param {boolean} running 開始（true）／完成（false）
 * @returns {void}
 */
function markHwcasSyncRunning_(running) {
  try {
    const cache = CacheService.getScriptCache();
    if (running) cache.put(HWCAS_SYNC_RUNNING_CACHE_KEY, String(Date.now()), HWCAS_SYNC_RUNNING_TTL_SECONDS);
    else cache.remove(HWCAS_SYNC_RUNNING_CACHE_KEY);
  } catch (err) {
    // 記號寫不到只會令訊息變回「另一個動作仍在進行」，不影響同步
  }
}

/** @returns {boolean} 打開幹事介面時的同步是不是正在進行 */
function isHwcasSyncRunning_() {
  try {
    return !!CacheService.getScriptCache().get(HWCAS_SYNC_RUNNING_CACHE_KEY);
  } catch (err) {
    return false;
  }
}

/**
 * 會眾編號嘅比對鍵：去前綴單引號、去空白；全數字就補足 5 位（出席系統有時係數字 1234，名單係 '01234）。
 * @param {*} raw
 * @returns {string}
 */
function memberNoKey_(raw) {
  let text = String(raw === null || raw === undefined ? '' : raw).trim().replace(/^'/, '').trim();
  if (/^\d+$/.test(text) && text.length < 5) text = ('00000' + text).slice(-5);
  return text;
}

/** Script Properties（讀唔到就當冇紀錄——唔可以令主畫面失敗）。 */
function readHwcasSyncStatus_() {
  try {
    const p = PropertiesService.getScriptProperties();
    return {
      lastAtMs: Number(p.getProperty(HWCAS_SYNC_LAST_AT_KEY)) || 0,
      lastText: String(p.getProperty(HWCAS_SYNC_LAST_TEXT_KEY) || ''),
      lastError: String(p.getProperty(HWCAS_SYNC_LAST_ERROR_KEY) || '')
    };
  } catch (err) {
    return { lastAtMs: 0, lastText: '', lastError: '' };
  }
}

function writeHwcasSyncStatus_(fields) {
  try {
    const p = PropertiesService.getScriptProperties();
    Object.keys(fields).forEach(function (k) { p.setProperty(k, String(fields[k])); });
  } catch (err) {
    log_('WARN', 'HWCAS 同步狀態寫不入 Script Properties：' + err.message);
  }
}

/** 讀唔到出席系統嗰陣畫面同寄出確認窗都講呢一句。 */
function buildHwcasUnavailableNotice_(lastText) {
  return '讀不到出席系統，暫時用上次（' + (lastText || '沒有紀錄') + '）的電郵。';
}

/**
 * 安全噉同步一次：讀唔到出席系統**唔拋錯**（記低錯誤，畫面講一句）；10 分鐘內已更新過（而且唔係 `force`）就略過。
 * ⚠️ 呼叫端負責鎖（幹事介面載入：`apiSyncPeopleFromHwcas()` 用 tryLock；寄出路已經喺鎖入面）。
 * @param {{force: boolean}=} opts
 * @returns {Object} {ok, skipped, updated, …, notice}
 */
function runHwcasSyncSafely_(opts) {
  const o = opts || {};
  const status = readHwcasSyncStatus_();
  if (o.force !== true && status.lastAtMs > 0 && Date.now() - status.lastAtMs < HWCAS_SYNC_MIN_INTERVAL_MS) {
    return { ok: true, skipped: 'recent', updated: 0, syncedAtText: status.lastText, notice: '' };
  }
  try {
    const r = syncPeopleFromHwcasByMemberNo_();
    const fields = {};
    fields[HWCAS_SYNC_LAST_AT_KEY] = Date.now();
    fields[HWCAS_SYNC_LAST_TEXT_KEY] = r.syncedAtText;
    fields[HWCAS_SYNC_LAST_ERROR_KEY] = '';
    writeHwcasSyncStatus_(fields);
    return Object.assign({ ok: true, skipped: '', notice: '' }, r);
  } catch (err) {
    log_('WARN', '出席系統同步失敗（照用上次的電郵）：' + err.message);
    const fields = {};
    fields[HWCAS_SYNC_LAST_ERROR_KEY] = err.message;
    writeHwcasSyncStatus_(fields);
    return { ok: false, skipped: '', updated: 0, error: err.message, syncedAtText: status.lastText,
      notice: buildHwcasUnavailableNotice_(status.lastText) };
  }
}

/** 寄出路（已經喺鎖入面）：建立收件名單之前同步一次，10 分鐘內已更新過就略過。**唔會令寄出失敗。** */
function syncPeopleFromHwcasBeforeSend_() {
  const r = runHwcasSyncSafely_({ force: false });
  // 第一百一十一輪批次 SF 組：各種寄出（申報連結、季前資料、職事表、補寄）之前補發個人連結
  if (typeof autoSeedPersonalLinkTokens_ === 'function') autoSeedPersonalLinkTokens_('寄出前');
  return r;
}

/** 寄出確認窗要講嘅一句（上次讀唔到出席系統 ⇒ 講；冇事 ⇒ 空字串）。 */
function readHwcasNoticeForSend_() {
  const s = readHwcasSyncStatus_();
  return s.lastError ? buildHwcasUnavailableNotice_(s.lastText) : '';
}

/**
 * 狀態卡嗰兩句。
 * @returns {{syncedAtText: string, line: string, errorText: string}}
 */
function describeHwcasSyncForDashboard_() {
  const s = readHwcasSyncStatus_();
  let when = s.lastText;
  try {
    const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
    const today = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');
    if (when.indexOf(today) === 0) when = '今日 ' + when.slice(11, 16);
  } catch (err) { /* 照用原文 */ }
  return {
    syncedAtText: s.lastText,
    errorText: s.lastError ? buildHwcasUnavailableNotice_(s.lastText) : '',
    line: s.lastError
      ? buildHwcasUnavailableNotice_(s.lastText)
      : (s.lastText ? '電郵已由出席系統更新（' + when + '）' : '')
  };
}

/**
 * 狀態卡「N 位收不到電郵（沒有連結出席系統或者出席系統沒有電郵）」——只數 Active 嘅人。**純讀取。**
 * @returns {{noEmail: number, unlinked: number}}
 */
function countPeopleEmailGaps_() {
  const M = COLUMNS.NAME_MAPPING;
  let noEmail = 0;
  let unlinked = 0;
  try {
    readPeople_().forEach(function (row) {
      if (!effectivePersonEmail_(row)) noEmail++;   // 第九十七輪批次 XA 組：實際電郵（出席系統的 Email，沒有才用幹事補填的 ManualEmail）
      if (!memberNoKey_(row[M.MEMBER_NO])) unlinked++;
    });
  } catch (err) {
    log_('WARN', 'countPeopleEmailGaps_：' + err.message);
  }
  return { noEmail: noEmail, unlinked: unlinked };
}
