/**
 * 第一百二十六輪批次 HC 組：「職事表現況」文件——放在交收資料夾，給 AI 隨時讀取的現況資料。
 *
 *   只有一份，永遠是同一個檔案（ID 記在 Script Properties），每次更新整份重寫：新建立的檔案，AI 要過一段時間才搜尋得到。
 *   資料夾內的人可以編輯這個檔案，所以：寫入之後再讀一次核對；系統**永遠不會**由這份文件讀回任何資料。
 *
 * ── 甚麼時候更新 ──────────────────────────────────────────────────
 *   介面的改動完成之後只記下「要更新」，由下一次定時檢查去做，不會令介面變慢；自動收件處理完、每日自動排程亦會更新。
 *   更新失敗只記錄，不影響原本的動作。
 */

const CHAT_STATUS_DOC_PROP = 'CHAT_STATUS_DOC_ID';
const CHAT_STATUS_DIRTY_PROP = 'CHAT_STATUS_DIRTY';
/** 最近一次更新的結果：{at, seconds, length, error}。 */
const CHAT_STATUS_RESULT_PROP = 'CHAT_STATUS_RESULT';
const CHAT_STATUS_MAX_QUARTERS = 4;
const CHAT_STATUS_RECENT = 10;
/** 只因為介面有改動而更新：兩次之間最少相隔這麼久。 */
const CHAT_STATUS_GAP_MS = 10 * 60 * 1000;
/** 同一次執行已經用了這段時間，就留待下次才更新。 */
const CHAT_STATUS_LIMIT_MS = 150 * 1000;
/** 同一次執行用了這段時間，就不再加入下一季（一季約 40 秒，單次執行上限六分鐘）；欠的季度下次補上。 */
const CHAT_STATUS_FILL_MS = 220 * 1000;
const CHAT_STATUS_WARNING_TEXT = '這份文件由系統產生，不要修改；每次更新都會整份重寫，在這裏改的內容不會儲存，亦不會影響職事表。';

/** 有改動完成（放鎖時呼叫）：記下要更新。未有現況文件 ⇒ 不用記。 */
function markChatStatusDirty_() {
  const store = PropertiesService.getScriptProperties();
  if (store.getProperty(CHAT_STATUS_DOC_PROP) && !store.getProperty(CHAT_STATUS_DIRTY_PROP)) store.setProperty(CHAT_STATUS_DIRTY_PROP, '1');
}

/** 最近一次更新的結果；未更新過 ⇒ null。**只讀。** */
function readChatStatusResult_() {
  const text = PropertiesService.getScriptProperties().getProperty(CHAT_STATUS_RESULT_PROP);
  return text ? JSON.parse(text) : null;
}

/**
 * 自動收件檢查之後：需要就更新。不拋錯。
 * @param {number} started 這一次執行開始的時間
 * @param {boolean} now true＝剛處理完指令，或有人按〔現在檢查一次〕，不用等相隔時間
 * @returns {?Object} 更新的結果；沒有更新 ⇒ null
 */
function refreshChatStatusDocIfDue_(started, now) {
  const store = PropertiesService.getScriptProperties();
  const last = readChatStatusResult_();
  const time = new Date().getTime();
  const first = !store.getProperty(CHAT_STATUS_DOC_PROP);
  if (!now && !first && (!store.getProperty(CHAT_STATUS_DIRTY_PROP) || (last && time - last.at < CHAT_STATUS_GAP_MS))) return null;
  if (time - started > CHAT_STATUS_LIMIT_MS) { store.setProperty(CHAT_STATUS_DIRTY_PROP, '1'); return null; }
  return refreshChatStatusDoc_(started);
}

/** 每日自動排程之後更新一次。不拋錯。 */
function refreshChatStatusDocDaily_(started) {
  try {
    if (readChatInboxConfig_().folderId) refreshChatStatusDocIfDue_(started, true);
  } catch (err) {
    log_('WARN', '每日更新「' + CHAT_STATUS_DOC_NAME + '」失敗：' + err.message);
  }
}

/** 更新現況文件。不拋錯，結果寫入 Script Properties。runStarted＝這一次執行開始的時間（不寫＝現在）。@returns {{at: number, seconds: number, length: number, error: string}} */
function refreshChatStatusDoc_(runStarted) {
  const store = PropertiesService.getScriptProperties();
  const started = new Date().getTime();
  const out = { at: started, seconds: 0, length: 0, error: '' };
  try {
    const cfg = readChatInboxConfig_();
    if (!cfg.folderId) return Object.assign(out, { error: '未有交收資料夾' });
    const problem = chatInboxFolderProblem_(getChatInboxFolder_(cfg.folderId));
    if (problem) throw new Error(problem);
    const docId = openChatStatusDoc_(cfg.folderId);
    if (!docId) return Object.assign(out, { error: '有另一個動作正在進行，下次再更新' });
    store.deleteProperty(CHAT_STATUS_DIRTY_PROP);   // 先清除：讀資料期間再有改動，會再記下
    const built = buildChatStatusText_(started, (runStarted || started) + CHAT_STATUS_FILL_MS);
    const text = built.text;
    if (built.skipped.length) store.setProperty(CHAT_STATUS_DIRTY_PROP, '1');
    Drive.Files.update({ name: CHAT_STATUS_DOC_NAME }, docId, Utilities.newBlob(text, CHAT_INBOX_MIME.TEXT, CHAT_STATUS_DOC_NAME), { fields: 'id' });
    out.length = text.length;
    if (chatPlainText_(exportChatDocText_(docId)) !== chatPlainText_(text)) throw new Error('寫入之後核對，內容和系統的不同');
    const extra = listChatStatusCopies_(cfg.folderId, docId);
    if (extra > 0) out.error = '資料夾內另有 ' + extra + ' 個以「' + CHAT_STATUS_DOC_NAME + '」開頭的檔案，AI 可能讀錯；請人手刪除';
  } catch (err) {
    log_('WARN', '「' + CHAT_STATUS_DOC_NAME + '」更新失敗：' + err.message);
    out.error = chatOneLine_(err.message);
    store.setProperty(CHAT_STATUS_DIRTY_PROP, '1');
  }
  out.seconds = Math.round((new Date().getTime() - started) / 100) / 10;
  store.setProperty(CHAT_STATUS_RESULT_PROP, JSON.stringify(out));
  return out;
}

/** 比較用：不計空白及換行。**純函式。** */
function chatPlainText_(text) { return String(text).replace(/[\s\ufeff]+/g, ''); }

/** 資料夾內另外有多少個以「職事表現況」開頭的檔案。**只讀。** */
function listChatStatusCopies_(folderId, docId) {
  return listChatStatusDocs_(folderId).filter(function (f) { return f.id !== docId; }).length;
}

function listChatStatusDocs_(folderId) {
  const files = Drive.Files.list({ q: "'" + folderId + "' in parents and trashed = false", pageSize: 1000, orderBy: 'createdTime', fields: 'files(id,name,mimeType,ownedByMe)' }).files || [];
  return files.filter(function (f) { return String(f.name || '').trim().indexOf(CHAT_STATUS_DOC_NAME) === 0; });
}

/**
 * 找出現況文件，沒有才建立；同時改回位置、清除不應該有的權限。
 * @returns {string} 檔案 ID；空字串＝要建立，但有另一個動作正在進行
 */
function openChatStatusDoc_(folderId) {
  const store = PropertiesService.getScriptProperties();
  const known = store.getProperty(CHAT_STATUS_DOC_PROP);
  let file = null;
  if (known) {
    try { file = getChatStatusDoc_(known); } catch (err) { log_('WARN', '找不到原來的「' + CHAT_STATUS_DOC_NAME + '」：' + err.message); }
  }
  if (!file) {
    // 建立要在鎖之內：兩次執行同時建立，就會有兩份
    const got = withMutationLockIfFree_('建立「' + CHAT_STATUS_DOC_NAME + '」', function () {
      const old = listChatStatusDocs_(folderId).filter(function (f) { return f.ownedByMe && f.mimeType === CHAT_INBOX_MIME.DOC; })[0];
      const id = old ? old.id : Drive.Files.create({ name: CHAT_STATUS_DOC_NAME, mimeType: CHAT_INBOX_MIME.DOC, parents: [folderId], writersCanShare: false },
        Utilities.newBlob(CHAT_STATUS_WARNING_TEXT, CHAT_INBOX_MIME.TEXT, CHAT_STATUS_DOC_NAME), { fields: 'id' }).id;
      store.setProperty(CHAT_STATUS_DOC_PROP, id);
      return id;
    });
    if (!got.locked) return '';
    file = getChatStatusDoc_(got.value);
  }
  const parents = file.parents || [];
  if (file.trashed) Drive.Files.update({ trashed: false }, file.id);
  if (parents.indexOf(folderId) === -1) Drive.Files.update({}, file.id, null, { addParents: folderId, removeParents: parents.join(',') });
  const allowed = listChatInboxSubmitters_();
  (file.permissions || []).filter(function (p) {
    return p.role !== 'owner' && (p.type !== 'user' || allowed.indexOf(String(p.emailAddress || '').toLowerCase()) === -1);
  }).forEach(function (p) { Drive.Permissions.remove(file.id, p.id); });
  return file.id;
}

function getChatStatusDoc_(id) { return Drive.Files.get(id, { fields: 'id,name,trashed,parents,permissions(id,type,role,emailAddress)' }); }

// ─────────────────────────────────────────────────────────────────────
// 內容
// ─────────────────────────────────────────────────────────────────────

/**
 * 整份文件。**只讀。**
 * @param {number} started 開始更新的時間；寫在文件內的就是這個時間，之後的改動未必包括在內
 * @param {number} until 過了這個時間就不再加入下一季（至少有一季）
 * @returns {{text: string, skipped: string[]}} skipped＝時間不夠，沒有列出的季度
 */
function buildChatStatusText_(started, until) {
  beginSheetReadMemo_();
  try {
    const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
    const log = readChatInboxLog_();
    const quarters = listChatStatusQuarters_(log, timezone);
    const parts = [];
    const skipped = [];
    quarters.forEach(function (q) {
      if (parts.length > 0 && new Date().getTime() > until) { skipped.push(q); return; }
      let text;
      try { text = buildChatSituation_(q, { withoutRules: true }); } catch (err) {
        log_('WARN', '「' + CHAT_STATUS_DOC_NAME + '」讀不到 ' + q + '：' + err.message);
        text = '（這一季暫時讀不到，請在幹事介面查看）';
      }
      parts.push('════════ ' + q + ' ════════\n\n' + text);
    });
    let rules;
    try { rules = listChatRuleLines_(timezone); } catch (err) { rules = ['（暫時讀不到，請在幹事介面查看）']; }
    return { skipped: skipped, text: scrubChatText_([
      [CHAT_STATUS_DOC_NAME, '最後更新時間｜' + Utilities.formatDate(new Date(started), timezone, 'yyyy-MM-dd HH:mm:ss'), CHAT_STATUS_WARNING_TEXT,
        '這份文件包括的季度｜' + quarters.filter(function (q) { return skipped.indexOf(q) === -1; }).join('、') + (skipped.length ? '（' + skipped.join('、') + ' 這次時間不夠，沒有列出）' : '')].join('\n'),
      '【最近處理結果】\n' + (listChatInboxRecent_(log, CHAT_STATUS_RECENT).map(function (r) { return [r.at, r.file, r.batch, r.quarterId, r.status, r.note].filter(Boolean).join('｜'); }).join('\n') || '（沒有）'),
      '【規則】\n' + rules.join('\n')
    ].concat(parts).join('\n\n')) + '\n' };
  } finally {
    endSheetReadMemo_();
  }
}

/** 最近幾次自動收件的結果，由新至舊；不包括提交人的電郵。**純函式。** */
function listChatInboxRecent_(log, limit) {
  return log.slice().sort(function (a, b) { return a.updatedAt < b.updatedAt ? 1 : (a.updatedAt > b.updatedAt ? -1 : b.sheetRow - a.sheetRow); }).slice(0, limit).map(function (r) {
    return { at: r.updatedAt, file: r.fileName, batch: r.logBatch ? '批次 ' + r.logBatch : (r.batch ? '批次 ' + r.batch : ''), quarterId: r.quarterId, status: r.status, note: chatOneLine_(r.note).slice(0, 200) };
  });
}

/** 要列出的季度：現時、之後兩季，再加最近自動收件提到的，最多四季；最近提到的排在前面。**只讀。** */
function listChatStatusQuarters_(log, timezone) {
  const today = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');
  const all = listQuarterRowsForSelect_(timezone).filter(function (x) { return x.quarterId && x.startDate; }).sort(function (a, b) { return a.startDate < b.startDate ? -1 : 1; });
  const ids = all.map(function (x) { return x.quarterId; });
  const started = all.filter(function (x) { return x.startDate <= today; }).length;
  const near = ids.slice(Math.max(0, started - 1)).slice(0, 3);
  const asked = listChatInboxRecent_(log, CHAT_STATUS_RECENT).map(function (r) { return r.quarterId; }).filter(function (q) { return ids.indexOf(q) !== -1; });
  const unique = function (list) { return list.filter(function (q, i) { return list.indexOf(q) === i; }); };
  const picked = unique(near.concat(asked)).slice(0, CHAT_STATUS_MAX_QUARTERS);
  return unique(asked.concat(near)).filter(function (q) { return picked.indexOf(q) !== -1; });
}
