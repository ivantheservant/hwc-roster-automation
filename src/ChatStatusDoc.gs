/**
 * 第一百二十六輪批次 HC 組：「職事表現況」文件——放在交收資料夾，給 AI 隨時讀取的現況資料。
 *
 *   只有一份，永遠是同一個檔案（ID 記在 Script Properties），每次更新整份重寫：新建立的檔案，AI 要過一段時間才搜尋得到。
 *   資料夾內的人可以編輯這個檔案，所以：寫入之後再讀一次核對；系統**永遠不會**由這份文件讀回任何資料。
 *
 * ── 甚麼時候更新 ──────────────────────────────────────────────────
 *   介面的改動完成之後只記下「要更新」，由下一次定時檢查去做，不會令介面變慢；自動收件處理完、每日自動排程亦會更新。
 *   更新失敗只記錄，不影響原本的動作；結果電郵會註明現況未更新。
 */

const CHAT_STATUS_DOC_PROP = 'CHAT_STATUS_DOC_ID';
const CHAT_STATUS_DIRTY_PROP = 'CHAT_STATUS_DIRTY';
/** CHAT_STATUS_DIRTY 的內容：'1'＝有改動，相隔足夠時間才更新；這個值＝上次是因為時間不夠，下一次檢查立即補上。 */
const CHAT_STATUS_URGENT = '2';
/** 最近一次更新的結果：{at, seconds, length, error, updated, quarters, skipped}。 */
const CHAT_STATUS_RESULT_PROP = 'CHAT_STATUS_RESULT';
const CHAT_STATUS_MAX_QUARTERS = 4;
/** 第一百三十二輪批次 NB 組：對話長了，AI 會忘記寫法；它每一次都要讀這份文件，所以在最上面再提醒。系統收件時亦會核對，不是只靠這幾行。 */
const CHAT_STATUS_HOWTO_TITLE = 'AI 助手每一次回答之前先看';
const CHAT_STATUS_HOWTO_LINES = [
  '改動名單、不能服侍、暫時不做、身分、預先安排、詩班獻詩、合堂主日、排表偏好或職事表之前，先用普通說話列出全部改動，問「全部正確嗎？」，然後停下來等用戶回覆。用戶一開始已經說明要改甚麼，亦要先列出。',
  '用戶回覆確定之後，才用 Google Drive 建立一個新的 Google 文件，名稱「職事表指令_季度_批次編號」，放在 My Drive 最外層（只有系統帳戶可以這樣；其他帳戶放在「職事表交收」資料夾）。用戶的回覆有新的改動，就重新列出全部，再問一次；不可以自己代用戶寫「確定」。',
  // 第一百三十三輪批次 OC 組：只寫「第一行寫他的回覆」，AI 忘記了 Skill 就會自己想出寫法。把完整寫法放在這裏，它每次都讀得到
  '檔案的寫法，每行自成一段，不用標題，不寫其他文字。第一行：「#指令｜批次編號｜季度｜操作者=同工｜' + CHAT_REPLY_KEY + '=」，最後一項一字不改抄下用戶看過清單之後的回覆。',
  '中間每項改動一行，編號由 1 開始，例如：「1｜改職事表｜姓名=王甲｜崗位=錄影｜日期=2030-02-17｜原本=李乙｜原文=17/2 錄影改王甲」。名稱只有姓名、崗位、日期、原本、內容、原文和確認碼，沒有的不寫；動作只可以用下面「可用的動作」列出的名稱。',
  '最後一行：「#完｜批次編號｜最後編號 3」，數字是改動的總行數。批次編號是 B 加數字，不可以用下面「這一季已用過的批次編號」。建立之後再讀一次，三部分都齊全才可以說已經交給系統。',
  '系統會核對：寫法不對、沒有寫「' + CHAT_REPLY_KEY + '=」，或者那一句不是表示確定，整批都不會執行。',
  '只用這份文件回答，不要搜尋 Gmail 或其他檔案。用香港書面語簡短回答，先寫結果；回覆用戶時不用提檔案名稱、批次編號或指令寫法。'
];
const CHAT_STATUS_RECENT = 10;
/** 只因為介面有改動而更新：兩次之間最少相隔這麼久。 */
const CHAT_STATUS_GAP_MS = 10 * 60 * 1000;
/** 同一次執行已經用了這段時間，就留待下次才更新。更新至少要寫一季（約 40 秒），之後還要核對文件和寄出結果，單次執行上限六分鐘。 */
const CHAT_STATUS_LIMIT_MS = 200 * 1000;
/** 開始更新之前已經用了這段時間而有季度未列出 ⇒ 重新開始就可能夠時間，下一次檢查立即補上。 */
const CHAT_STATUS_LATE_MS = 30 * 1000;
/** 同一次執行用了這段時間，就不再加入下一季（一季約 40 秒，單次執行上限六分鐘）；欠的季度下次補上。 */
const CHAT_STATUS_FILL_MS = 220 * 1000;
/** 這些行各季不同，就算剛好相同，亦照樣寫在該季之下；其餘各季相同的行只寫一次。 */
const CHAT_STATUS_QUARTER_LABELS = ['主日', '不能服侍', '預先安排', '詩班獻詩', '合堂主日', '排表偏好'];
const CHAT_STATUS_SHARED_SECTIONS = ['參考資料', '現時資料'];
const CHAT_STATUS_SHARED_TITLE = '各季相同的資料';
const CHAT_STATUS_WARNING_TEXT = '這份文件由系統產生，不要修改；每次更新都會整份重寫，在這裏改的內容不會儲存，亦不會影響職事表。';

/** 這段期間放鎖不用記下要更新（同一次執行之內有效）。 */
let chatStatusQuiet_ = false;

function withChatStatusQuiet_(fn) {
  chatStatusQuiet_ = true;
  try { return fn(); } finally { chatStatusQuiet_ = false; }
}

/** 有改動完成（放鎖時呼叫）：記下要更新。未有現況文件 ⇒ 不用記。 */
function markChatStatusDirty_() {
  if (chatStatusQuiet_) return;
  const store = PropertiesService.getScriptProperties();
  if (store.getProperty(CHAT_STATUS_DOC_PROP) && !store.getProperty(CHAT_STATUS_DIRTY_PROP)) store.setProperty(CHAT_STATUS_DIRTY_PROP, '1');
}

/** 最近一次更新的結果；未更新過 ⇒ null。**只讀。** */
function readChatStatusResult_() {
  const text = PropertiesService.getScriptProperties().getProperty(CHAT_STATUS_RESULT_PROP);
  return text ? JSON.parse(text) : null;
}

/**
 * 結果電郵的一句：這一批的改動仍未寫入現況。空字串＝已經寫入。**純函式。**
 * @param {?Object} doc `refreshChatStatusDoc_()` 的結果；null＝這次沒有更新
 */
function chatStatusMailNote_(doc, quarterId) {
  if (doc && doc.updated && doc.quarters.indexOf(quarterId) !== -1) return '';
  const why = !doc ? '這次用時較長' : (doc.updated ? '文件已更新，但不包括這一季' : doc.error);
  return '「' + CHAT_STATUS_DOC_NAME + '」仍未更新（' + why + '）。指令的結果不受影響，系統稍後會再更新；在此之前開新對話，AI 讀到的可能是舊資料，請先看文件最上面的「最後更新時間」。';
}

/** 在介面執行的一批：不會令畫面等候更新，只註明。未有現況文件，或者已經更新 ⇒ 空字串。**只讀。** */
function chatStatusUiNote_() {
  const store = PropertiesService.getScriptProperties();
  return store.getProperty(CHAT_STATUS_DOC_PROP) && store.getProperty(CHAT_STATUS_DIRTY_PROP)
    ? chatStatusMailNote_({ updated: false, error: '在介面執行的指令，由下一次自動檢查更新' }, '') : '';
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
  const dirty = store.getProperty(CHAT_STATUS_DIRTY_PROP);
  if (!now && !first && (!dirty || (dirty !== CHAT_STATUS_URGENT && last && time - last.at < CHAT_STATUS_GAP_MS))) return null;
  if (time - started > CHAT_STATUS_LIMIT_MS) { store.setProperty(CHAT_STATUS_DIRTY_PROP, CHAT_STATUS_URGENT); return null; }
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

/** 更新現況文件。不拋錯，結果寫入 Script Properties。runStarted＝這一次執行開始的時間（不寫＝現在）。@returns {{at: number, seconds: number, length: number, error: string, updated: boolean, quarters: string[], skipped: string[]}} updated＝已寫入並核對；quarters＝列出了的季度 */
function refreshChatStatusDoc_(runStarted) {
  const store = PropertiesService.getScriptProperties();
  const started = new Date().getTime();
  const out = { at: started, seconds: 0, length: 0, error: '', updated: false, quarters: [], skipped: [] };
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
    if (built.skipped.length) store.setProperty(CHAT_STATUS_DIRTY_PROP, runStarted && started - runStarted > CHAT_STATUS_LATE_MS ? CHAT_STATUS_URGENT : '1');
    Drive.Files.update({ name: CHAT_STATUS_DOC_NAME }, docId, Utilities.newBlob(text, CHAT_INBOX_MIME.TEXT, CHAT_STATUS_DOC_NAME), { fields: 'id' });
    out.length = text.length;
    if (chatPlainText_(exportChatDocText_(docId)) !== chatPlainText_(text)) throw new Error('寫入之後核對，內容和系統的不同');
    Object.assign(out, { updated: true, quarters: built.listed, skipped: built.skipped });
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
 * @returns {{text: string, listed: string[], skipped: string[]}} listed＝列出了而讀得到的季度；skipped＝時間不夠，沒有列出的季度
 */
function buildChatStatusText_(started, until) {
  beginSheetReadMemo_();
  try {
    const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
    const log = readChatInboxLog_();
    const chosen = listChatStatusQuarters_(log, timezone);
    const quarters = chosen.list;
    const parts = [];
    const skipped = [];
    quarters.forEach(function (q) {
      if (parts.length > 0 && new Date().getTime() > until) { skipped.push(q); return; }
      let text;
      let ok = true;
      try { text = buildChatSituation_(q, { withoutRules: true }); } catch (err) {
        log_('WARN', '「' + CHAT_STATUS_DOC_NAME + '」讀不到 ' + q + '：' + err.message);
        ok = false;
        text = '（這一季暫時讀不到，請在幹事介面查看）';
      }
      parts.push({ quarterId: q, text: text, ok: ok });
    });
    const shared = splitChatSharedLines_(parts);
    let rules;
    try { rules = listChatRuleLines_(timezone); } catch (err) { rules = ['（暫時讀不到，請在幹事介面查看）']; }
    return { skipped: skipped, listed: parts.filter(function (p) { return p.ok; }).map(function (p) { return p.quarterId; }), text: scrubChatText_([
      [CHAT_STATUS_DOC_NAME, '最後更新時間｜' + Utilities.formatDate(new Date(started), timezone, 'yyyy-MM-dd HH:mm:ss'), CHAT_STATUS_WARNING_TEXT,
        '這份文件包括的季度｜' + quarters.filter(function (q) { return skipped.indexOf(q) === -1; }).join('、') + (skipped.length ? '（' + skipped.join('、') + ' 這次時間不夠，沒有列出）' : '')]
        .concat(chosen.cut.length ? ['沒有列出的季度｜' + chosen.cut.join('、') + '（文件最多列出 ' + CHAT_STATUS_MAX_QUARTERS + ' 季；要看就請同工在幹事介面查看）'] : []).join('\n'),
      '【' + CHAT_STATUS_HOWTO_TITLE + '】\n' + CHAT_STATUS_HOWTO_LINES.join('\n'),
      '【最近處理結果】\n' + (listChatInboxRecent_(log, CHAT_STATUS_RECENT).map(function (r) { return [r.at, r.file, r.batch, r.quarterId, r.status, r.note].filter(Boolean).join('｜'); }).join('\n') || '（沒有）'),
      '【規則】\n' + rules.join('\n')
    ].concat(shared.lines.length ? ['【' + CHAT_STATUS_SHARED_TITLE + '】\n' + shared.lines.join('\n')] : [], shared.texts.map(function (text, i) {
      return '════════ ' + parts[i].quarterId + ' ════════\n\n' + text;
    }), skipped.map(function (q) {
      return '════════ ' + q + ' ════════\n\n（這次時間不夠，沒有列出這一季；不是沒有資料，系統稍後會補上。現在要看，請在幹事介面查看）';
    })).join('\n\n')) + '\n' };
  } finally {
    endSheetReadMemo_();
  }
}

/**
 * 名單、人員等資料每一季都一樣，四季合共佔三分之一：抽出來只寫一次，各季之下寫明在哪裏看。**純函式。**
 * 只抽出「每一季都有、而且逐字相同」的行；讀不到的季度不計。少過兩季 ⇒ 照原文。
 * @param {{text: string, ok: boolean}[]} parts 每季〔複製現況〕的文字
 * @returns {{lines: string[], texts: string[]}}
 */
function splitChatSharedLines_(parts) {
  const readable = parts.filter(function (p) { return p.ok; });
  const texts = parts.map(function (p) { return p.text; });
  if (readable.length < 2) return { lines: [], texts: texts };
  const sectionOf = function (text, title) {
    const head = '【' + title + '】\n';
    const at = text.indexOf(head);
    if (at === -1) return null;
    const from = at + head.length;
    const end = text.indexOf('\n\n', from);
    return { from: from, to: end === -1 ? text.length : end, lines: text.slice(from, end === -1 ? text.length : end).split('\n') };
  };
  const lines = [];
  CHAT_STATUS_SHARED_SECTIONS.forEach(function (title) {
    const all = readable.map(function (p) { return sectionOf(p.text, title); });
    if (all.some(function (s) { return !s; })) return;
    const same = all[0].lines.filter(function (line, i) {
      const cut = line.indexOf('｜');
      return cut !== -1 && CHAT_STATUS_QUARTER_LABELS.indexOf(line.slice(0, cut)) === -1 && all[0].lines.indexOf(line) === i
        && all.every(function (s) { return s.lines.indexOf(line) !== -1; });
    });
    if (same.length === 0) return;
    same.forEach(function (line) { lines.push(line); });
    parts.forEach(function (p, i) {
      const s = p.ok ? sectionOf(texts[i], title) : null;
      if (!s) return;
      const rest = s.lines.filter(function (line) { return same.indexOf(line) === -1; });
      texts[i] = texts[i].slice(0, s.from) + ['（其餘見最上面的【' + CHAT_STATUS_SHARED_TITLE + '】）'].concat(rest).join('\n') + texts[i].slice(s.to);
    });
  });
  return { lines: lines, texts: texts };
}

/** 最近幾次自動收件的結果，由新至舊；不包括提交人的電郵。**純函式。** */
function listChatInboxRecent_(log, limit) {
  return log.slice().sort(function (a, b) { return a.updatedAt < b.updatedAt ? 1 : (a.updatedAt > b.updatedAt ? -1 : b.sheetRow - a.sheetRow); }).slice(0, limit).map(function (r) {
    return { at: r.updatedAt, file: r.fileName, batch: r.logBatch ? '批次 ' + r.logBatch : (r.batch ? '批次 ' + r.batch : ''), quarterId: r.quarterId, status: r.status, note: chatOneLine_(r.note).slice(0, 500) };
  });
}

/** 要列出的季度：現時、之後兩季，再加最近自動收件提到的，最多四季；最近提到的排在前面。cut＝超過四季而沒有列出的。**只讀。** @returns {{list: string[], cut: string[]}} */
function listChatStatusQuarters_(log, timezone) {
  const today = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');
  const all = listQuarterRowsForSelect_(timezone).filter(function (x) { return x.quarterId && x.startDate; }).sort(function (a, b) { return a.startDate < b.startDate ? -1 : 1; });
  const ids = all.map(function (x) { return x.quarterId; });
  const started = all.filter(function (x) { return x.startDate <= today; }).length;
  const near = ids.slice(Math.max(0, started - 1)).slice(0, 3);
  const asked = listChatInboxRecent_(log, CHAT_STATUS_RECENT).map(function (r) { return r.quarterId; }).filter(function (q) { return ids.indexOf(q) !== -1; });
  const unique = function (list) { return list.filter(function (q, i) { return list.indexOf(q) === i; }); };
  const picked = unique(near.concat(asked)).slice(0, CHAT_STATUS_MAX_QUARTERS);
  const wanted = unique(asked.concat(near));
  return { list: wanted.filter(function (q) { return picked.indexOf(q) !== -1; }), cut: wanted.filter(function (q) { return picked.indexOf(q) === -1; }) };
}
