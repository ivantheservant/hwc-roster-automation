/**
 * 第一百二十六輪批次 HA 組：AI 助手自動收件——收件來源。
 *
 *   同工在 Gemini 說「提交」，Gemini 就在「職事表交收」資料夾建立一個新檔案；系統不搜尋整個雲端硬碟，只讀兩個位置：
 *     1. 「職事表交收」資料夾；
 *     2. 系統帳戶自己雲端硬碟的最外層（第一百二十七輪）。系統帳戶是這個共用資料夾的擁有人，把檔案放進去會改變「誰看得到」，
 *        雲端硬碟要人手確認，而 Gemini 不會顯示這個確認，會一直停在「Connecting to Google Drive」。所以系統帳戶提交時放在最外層。
 *   （Gemini 改不到已有的檔案，所以是一次提交一個新檔案；檔案先是空白，約 40 秒後才有內容。）
 *
 * ── 可信來源 ──────────────────────────────────────────────────────
 *   提交人＝檔案擁有人的電郵，要在「可以修改」的名單內。指令寫的「操作者」只作紀錄，不可以用來判斷權限。
 *   資料夾內其他人改得到這個檔案，所以最後修改的人不是擁有人，就不執行。
 *
 * ── 共用 ──────────────────────────────────────────────────────────
 *   用 Drive 進階服務（`Drive`，v3），因為 `DriveApp` 共用時一定會寄出通知電郵，亦讀不到最後修改的人。
 *   授權範圍和 `DriveApp` 相同，沒有增加。
 */

const CHAT_INBOX_MODE = { OFF: 'OFF', FILES: 'FILES' };
const CHAT_INBOX_FOLDER_NAME = '職事表交收';
/** 「職事表現況」文件的名稱；這個開頭的檔案永遠不當作指令。 */
const CHAT_STATUS_DOC_NAME = '職事表現況';
const CHAT_INBOX_MIME = { FOLDER: 'application/vnd.google-apps.folder', DOC: 'application/vnd.google-apps.document', TEXT: 'text/plain' };
/** Apps Script 的定時觸發器只接受這幾個分鐘數（亦接受 30，但分段的工作過了 30 分鐘就會取消，所以不用）。 */
const CHAT_INBOX_MINUTES = [1, 5, 10, 15];

const CHAT_INBOX_FILE_FIELDS = 'id,name,mimeType,createdTime,modifiedTime,owners(emailAddress),lastModifyingUser(emailAddress)';
const CHAT_INBOX_FOLDER_FIELDS = 'id,name,mimeType,trashed,driveId,ownedByMe,parents,webViewLink,permissions(id,type,role,emailAddress)';

const CHAT_INBOX_LOG_TITLES_TC = ['檔案編號', '檔案名稱', '提交人電郵', '檔案建立時間', '檔案內第幾批', '檔案內的批次編號', '季度', '紀錄用的批次編號',
  '狀態', '說明', '內容摘要（核對重複用）', '整個檔案的內容摘要', '更新時間'];

/** 自動收件的設定。每次都由 Config 讀。**只讀。** */
function readChatInboxConfig_() {
  const text = function (key) { return String(getConfig_(key, DEFAULTS[key]) || '').trim(); };
  const number = function (key) {
    const value = Number(getConfig_(key, DEFAULTS[key]));
    return value > 0 ? value : DEFAULTS[key];
  };
  const wanted = number(CONFIG_KEYS.CHAT_INBOX_INTERVAL_MINUTES);
  return {
    mode: text(CONFIG_KEYS.CHAT_INBOX_MODE).toUpperCase() === CHAT_INBOX_MODE.FILES ? CHAT_INBOX_MODE.FILES : CHAT_INBOX_MODE.OFF,
    folderId: text(CONFIG_KEYS.CHAT_INBOX_FOLDER_ID),
    prefix: text(CONFIG_KEYS.CHAT_INBOX_FILE_PREFIX) || DEFAULTS.CHAT_INBOX_FILE_PREFIX,
    hours: number(CONFIG_KEYS.CHAT_INBOX_LOOKBACK_HOURS),
    minutes: CHAT_INBOX_MINUTES.filter(function (m) { return m >= wanted; })[0] || 15
  };
}

// ─────────────────────────────────────────────────────────────────────
// 交收資料夾
// ─────────────────────────────────────────────────────────────────────

/** 可以提交指令的人：和幹事介面「可以修改」的名單相同（名單空白 ⇒ 只有系統帳戶）。**只讀。** */
function listChatInboxSubmitters_() {
  const list = readWebAppEmailList_(CONFIG_KEYS.WEBAPP_ALLOWED_EMAILS);
  return (list.length ? list : [String(getConfig_(CONFIG_KEYS.SCRIPT_ACCOUNT_EMAIL, '')).trim().toLowerCase()]).filter(function (e, i, all) {
    return e && all.indexOf(e) === i;
  });
}

function getChatInboxFolder_(folderId) { return Drive.Files.get(folderId, { fields: CHAT_INBOX_FOLDER_FIELDS }); }

/**
 * 這個資料夾可不可以用來收件。**只讀。**
 * @param {Object} folder `getChatInboxFolder_()` 的結果
 * @returns {string} 不可以用的原因；空字串＝可以
 */
function chatInboxFolderProblem_(folder) {
  if (folder.mimeType !== CHAT_INBOX_MIME.FOLDER) return '設定的不是資料夾';
  if (folder.trashed) return '交收資料夾已經在垃圾桶';
  if (folder.driveId) return '交收資料夾在共用雲端硬碟內，其他成員看得到；要用系統帳戶自己的雲端硬碟';
  if (!folder.ownedByMe) return '交收資料夾不是由系統帳戶擁有';
  const open = (folder.permissions || []).filter(function (p) { return p.type !== 'user'; });
  if (open.length > 0) return '交收資料夾開放給有連結的人、群組或整個網域；請在雲端硬碟把「一般存取權」改為「受限制」';
  return '';
}

/** 資料夾是不是主試算表所在的資料夾，或者和主試算表放在同一個資料夾。**只讀。** */
function isChatInboxBesideSpreadsheet_(folder) {
  const parents = Drive.Files.get(SpreadsheetApp.getActiveSpreadsheet().getId(), { fields: 'parents', supportsAllDrives: true }).parents || [];
  if (parents.indexOf(folder.id) !== -1) return true;
  const root = Drive.Files.get('root', { fields: 'id' }).id;
  return (folder.parents || []).some(function (id) { return id !== root && parents.indexOf(id) !== -1; });
}

/**
 * 令資料夾只共用給名單上的人：欠的加入，不在名單的移除。不寄出共用通知。
 * @param {Object} folder `getChatInboxFolder_()` 的結果
 * @returns {{added: string[], removed: string[], failed: string[]}} failed＝加不到的人，要人手共用
 */
function syncChatInboxShare_(folder) {
  const out = { added: [], removed: [], failed: [] };
  const users = (folder.permissions || []).filter(function (p) { return p.type === 'user'; });
  const mailOf = function (p) { return String(p.emailAddress || '').toLowerCase(); };
  const owners = users.filter(function (p) { return p.role === 'owner'; }).map(mailOf);
  const wanted = listChatInboxSubmitters_().filter(function (e) { return owners.indexOf(e) === -1; });
  users.filter(function (p) { return p.role !== 'owner' && wanted.indexOf(mailOf(p)) === -1; }).forEach(function (p) {
    Drive.Permissions.remove(folder.id, p.id);
    out.removed.push(mailOf(p));
  });
  wanted.forEach(function (email) {
    const has = users.filter(function (p) { return mailOf(p) === email; })[0];
    if (has && has.role === 'writer') return;
    try {
      if (has) Drive.Permissions.update({ role: 'writer' }, folder.id, has.id);
      else Drive.Permissions.create({ type: 'user', role: 'writer', emailAddress: email }, folder.id, { sendNotificationEmail: false });
      out.added.push(email);
    } catch (err) {
      log_('WARN', '交收資料夾共用不到給一位可以修改的人：' + err.message);
      out.failed.push(email);
    }
  });
  if (out.added.length + out.removed.length > 0) {
    writeAuditLog_({ action: 'CHAT_INBOX_SHARED', targetSheet: '', targetKey: CHAT_INBOX_FOLDER_NAME, oldValue: '移除：' + (out.removed.join('、') || '（沒有）'),
      newValue: '加入：' + (out.added.join('、') || '（沒有）'), source: 'syncChatInboxShare_', notes: '跟隨可以修改的名單；沒有寄出通知' });
  }
  return out;
}

/**
 * 名單改動之後、每日自動排程：更新交收資料夾的共用名單。不拋錯。
 * @returns {string} 要提示的內容；沒有交收資料夾或已經更新 ⇒ 空字串
 */
function refreshChatInboxShare_() {
  const id = readChatInboxConfig_().folderId;
  if (!id) return '';
  try {
    const folder = getChatInboxFolder_(id);
    const problem = chatInboxFolderProblem_(folder);
    if (problem) return problem;
    const share = syncChatInboxShare_(folder);
    return share.failed.length ? '「' + CHAT_INBOX_FOLDER_NAME + '」資料夾有 ' + share.failed.length + ' 位未能自動共用，請人手共用。' : '';
  } catch (err) {
    log_('WARN', '更新不到交收資料夾的共用名單：' + err.message);
    return '「' + CHAT_INBOX_FOLDER_NAME + '」資料夾的共用名單未能更新，請在雲端硬碟核對。';
  }
}

/** 讀不到、不可以用或名單對不上時，統一的錯誤文字。 */
function chatInboxError_(what, actions) { return new Error(buildThreePartMessage_(what, '沒有執行任何指令。', actions)); }

/**
 * 供前端呼叫：〔建立交收資料夾〕。已經有而可以用 ⇒ 只更新共用名單。
 * @returns {{ok: boolean, created: boolean, url: string, added: string[], removed: string[], failed: string[], message: string}}
 */
function apiCreateChatInboxFolder() {
  assertWebAppRequestAllowed_();
  return withMutationLock_('建立交收資料夾', function () {
    let folder = null;
    const id = readChatInboxConfig_().folderId;
    if (id) {
      try { folder = getChatInboxFolder_(id); } catch (err) {
        throw chatInboxError_('讀不到現時設定的交收資料夾：' + err.message, ['在 Config 清空 ' + CONFIG_KEYS.CHAT_INBOX_FOLDER_ID + '，再按〔建立交收資料夾〕']);
      }
      const problem = chatInboxFolderProblem_(folder) || (isChatInboxBesideSpreadsheet_(folder) ? '交收資料夾和主試算表放在同一個資料夾' : '');
      if (problem) throw chatInboxError_(problem + '。', ['修正之後再按一次', '或者在 Config 清空 ' + CONFIG_KEYS.CHAT_INBOX_FOLDER_ID + '，再按〔建立交收資料夾〕']);
    } else {
      ensureConfigKeyRow_(CONFIG_KEYS.CHAT_INBOX_FOLDER_ID);   // 先確定寫得到設定，才建立資料夾
      // 沒有寫明上層 ⇒ 建立在系統帳戶「我的雲端硬碟」最上層
      const made = Drive.Files.create({ name: CHAT_INBOX_FOLDER_NAME, mimeType: CHAT_INBOX_MIME.FOLDER, writersCanShare: false }, null, { fields: 'id' });
      setConfigValue_(CONFIG_KEYS.CHAT_INBOX_FOLDER_ID, made.id, 'apiCreateChatInboxFolder', '自動收件：建立交收資料夾');
      resetChatInboxMirror_();
      folder = getChatInboxFolder_(made.id);
    }
    const share = syncChatInboxShare_(folder);
    return Object.assign({ ok: true, created: !id, url: folder.webViewLink || '',
      message: (id ? '交收資料夾已經存在，共用名單已核對。' : '已建立「' + CHAT_INBOX_FOLDER_NAME + '」資料夾。')
        + (share.failed.length ? '有 ' + share.failed.length + ' 位未能自動共用，請人手共用。' : '沒有寄出共用通知，請自行告訴他們。') }, share);
  });
}

// ─────────────────────────────────────────────────────────────────────
// 檔案
// ─────────────────────────────────────────────────────────────────────

/**
 * 交收資料夾、以及系統帳戶自己雲端硬碟最外層，符合檔名、種類及時間的檔案，由舊至新。**只讀；不讀試算表。**
 * @param {{folderId: string, prefix: string, hours: number}} cfg
 * @returns {{id: string, name: string, mimeType: string, createdTime: string, modifiedTime: string, owner: string, editor: string}[]}
 */
function listChatInboxFiles_(cfg) {
  const since = new Date(new Date().getTime() - cfg.hours * 3600000).toISOString();
  const kinds = [CHAT_INBOX_MIME.DOC, CHAT_INBOX_MIME.TEXT];
  const files = [];
  ["'" + cfg.folderId + "' in parents", "'root' in parents and 'me' in owners"].forEach(function (place) {
    const query = place + " and trashed = false and createdTime > '" + since + "' and ("
      + kinds.map(function (m) { return "mimeType = '" + m + "'"; }).join(' or ') + ')';
    let token = null;
    do {
      const page = Drive.Files.list(Object.assign({ q: query, pageSize: 100, orderBy: 'createdTime', fields: 'nextPageToken,files(' + CHAT_INBOX_FILE_FIELDS + ')' }, token ? { pageToken: token } : {}));
      (page.files || []).forEach(function (f) { files.push(f); });
      token = page.nextPageToken || null;
    } while (token);
  });
  files.sort(function (a, b) { return a.createdTime < b.createdTime ? -1 : a.createdTime > b.createdTime ? 1 : 0; });
  return files.filter(function (f) {
    const name = String(f.name || '').trim();
    return name.indexOf(cfg.prefix) === 0 && name.indexOf(CHAT_STATUS_DOC_NAME) !== 0 && kinds.indexOf(f.mimeType) !== -1 && f.createdTime > since;
  }).map(describeChatInboxFile_);
}

/** 雲端硬碟的檔案資料 → 自動收件用的格式。**純函式。** */
function describeChatInboxFile_(f) {
  const owners = f.owners || [];
  return { id: f.id, name: String(f.name || '').trim(), mimeType: f.mimeType, createdTime: f.createdTime, modifiedTime: f.modifiedTime,
    owner: owners.length === 1 ? String(owners[0].emailAddress || '').trim().toLowerCase() : '',
    editor: String((f.lastModifyingUser || {}).emailAddress || '').trim().toLowerCase() };
}

/**
 * 這個檔案可不可以相信。**只讀。**
 * @returns {{error: string, tellOwner: boolean}} error＝不可以執行的原因；tellOwner＝擁有人在名單內，可以通知他
 */
function checkChatInboxFile_(file) {
  if (!file.owner) return { error: '讀不到檔案的擁有人', tellOwner: false };
  if (resolveWebAppRole_(file.owner).role !== WEBAPP_ROLE.EDITOR) return { error: '檔案擁有人不在可以修改的名單內', tellOwner: false };
  if (!file.editor) return { error: '讀不到最後修改這個檔案的人', tellOwner: true };
  if (file.editor !== file.owner) return { error: '檔案建立之後，被另一個人修改過', tellOwner: true };
  return { error: '', tellOwner: true };
}

/** 檔案的純文字內容。讀的期間檔案有改動 ⇒ null（下一次再看）。**只讀。** */
function readChatInboxText_(file) {
  let text;
  if (file.mimeType === CHAT_INBOX_MIME.TEXT) text = DriveApp.getFileById(file.id).getBlob().getDataAsString('UTF-8');
  else text = exportChatDocText_(file.id);
  const now = describeChatInboxFile_(Drive.Files.get(file.id, { fields: CHAT_INBOX_FILE_FIELDS }));
  return now.modifiedTime === file.modifiedTime && now.editor === file.editor && now.owner === file.owner ? text : null;
}

/** 一份 Google 文件的純文字。**只讀。** */
function exportChatDocText_(docId) {
  const res = UrlFetchApp.fetch('https://docs.google.com/document/d/' + docId + '/export?format=txt',
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('讀不到文件內容（HTTP ' + res.getResponseCode() + '）');
  return res.getBlob().getDataAsString('UTF-8');
}

/** 內容還未寫完：沒有「#指令」，或者有一批欠「#完」。**純函式。** */
function isChatInboxTextUnfinished_(batches) {
  return batches.length === 0 || batches.some(function (b) { return b.unfinished; });
}

/**
 * 整個檔案的內容摘要：同一批次編號、季度及指令 ⇒ 相同；操作者及其他文字不計。
 * 第一百三十二輪批次 NA 組：因為未確定而不執行的檔案另外標明，之後得到確定再交同樣的內容，才不會當作重複。
 */
function chatInboxFileHash_(batches) {
  return chatHash_(JSON.stringify(batches.map(function (b) {
    return [b.id, b.quarterId, b.error, chatBatchHash_(b)].concat(chatAskFirstProblem_(b) ? ['未確定'] : []);
  })));
}

// ─────────────────────────────────────────────────────────────────────
// ChatInboxLog
// ─────────────────────────────────────────────────────────────────────

function chatInboxLogKeys_() {
  const L = COLUMNS.CHAT_INBOX_LOG;
  return Object.keys(L).map(function (k) { return L[k]; });
}

/** 全部處理紀錄（次序＝加入次序）；未建立工作表 ⇒ 沒有。**只讀。** */
function readChatInboxLog_() {
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.CHAT_INBOX_LOG)) return [];
  const L = COLUMNS.CHAT_INBOX_LOG;
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  return readSheetWithRowNumbers_(SHEETS.CHAT_INBOX_LOG).map(function (item) {
    const at = function (key) { return chatCellText_(item.record[key], timezone, key); };
    return { sheetRow: item.sheetRow, fileId: at(L.FILE_ID), fileName: at(L.FILE_NAME), submitter: at(L.SUBMITTER), createdAt: at(L.CREATED_AT), seq: Number(at(L.SEQ)) || 0,
      batch: at(L.BATCH_ID), quarterId: at(L.QUARTER_ID), logBatch: at(L.LOG_BATCH_ID), status: at(L.STATUS), note: at(L.NOTE),
      hash: at(L.CONTENT_HASH), fileHash: at(L.FILE_HASH), updatedAt: at(L.UPDATED_AT) };
  });
}

/** 寫入一行：同一檔案、批次編號、內容摘要相同 ⇒ 更新原來的一行，否則加一行。 */
function writeChatInboxLog_(rec) {
  const L = COLUMNS.CHAT_INBOX_LOG;
  const keys = chatInboxLogKeys_();
  ensureSimpleSheet_(SHEETS.CHAT_INBOX_LOG, CHAT_INBOX_LOG_TITLES_TC, keys);
  const old = readChatInboxLog_().filter(function (r) { return r.fileId === rec.fileId && r.batch === rec.batch && r.hash === rec.hash; })[0];
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.CHAT_INBOX_LOG);
  const at = old ? old.sheetRow : sheet.getLastRow() + 1;
  ensureSheetDimensions_(sheet, at, keys.length);
  const v = {};
  v[L.FILE_ID] = rec.fileId; v[L.FILE_NAME] = rec.fileName; v[L.SUBMITTER] = rec.submitter; v[L.CREATED_AT] = rec.createdAt; v[L.SEQ] = rec.seq;
  v[L.BATCH_ID] = rec.batch; v[L.QUARTER_ID] = rec.quarterId; v[L.LOG_BATCH_ID] = rec.logBatch; v[L.STATUS] = rec.status; v[L.NOTE] = rec.note;
  v[L.CONTENT_HASH] = rec.hash; v[L.FILE_HASH] = rec.fileHash; v[L.UPDATED_AT] = nowTimestamp_();
  const range = sheet.getRange(at, 1, 1, keys.length);
  range.setNumberFormat('@');
  range.setValues([keys.map(function (k) { return v[k] === undefined || v[k] === null ? '' : sheetSafeText_(String(v[k])); })]);
}
