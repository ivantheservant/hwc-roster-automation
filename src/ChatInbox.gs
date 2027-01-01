/**
 * 第一百二十六輪批次 HB 組：AI 助手自動收件——定時檢查及執行。
 *
 *   觸發器每隔幾分鐘呼叫 `chatInboxCheck_()`。大部分時候沒有新檔案，所以先看 Script Properties 和資料夾，
 *   真的有工作要做，才打開主試算表。
 *
 * ── 權限 ──────────────────────────────────────────────────────────
 *   觸發器沒有登入者。執行期間以檔案擁有人（已核對在「可以修改」的名單內）的身分去做，見 `withChatInboxActor_()`；
 *   它只在這個檔案內使用，名稱以底線結尾，網頁呼叫不到，做完一定還原。各個 api 照樣按名單核對這個人。
 *
 * ── 不會做兩次 ────────────────────────────────────────────────────
 *   每一批開始之前先寫「執行中」。之後可以開始處理而仍然見到「執行中」，即是上一次中途停了：不重做，通知提交人核對。
 *   第一百三十一輪批次 MA 組：「可以開始處理」＝拿到鎖，而且沒有另一次執行的記號（`MutationLock.gs` 的 `MUTATION_RUN_PROP`）。
 *   只靠鎖不可以：試算表很慢時，一次執行可以超過十分鐘，鎖會先失效。
 *
 * ── 先更新現況，才寄出結果 ────────────────────────────────────────
 *   提交人收到結果就會開新對話，那時 AI 讀到的「職事表現況」要是新的。所以全部批次做完、放了鎖，先更新一次現況，再逐封寄出。
 *   等候寄出的結果記在 Script Properties：更新途中超過時限而停止，下一次檢查會補寄。
 */

const CHAT_INBOX_TRIGGER_FUNCTION = 'chatInboxCheck_';
const CHAT_INBOX_STATE_PROP = 'CHAT_INBOX_STATE';
const CHAT_INBOX_SEEN_PROP = 'CHAT_INBOX_SEEN';
/** 設定的副本最多用多久；真正執行之前一定再讀一次 Config。 */
const CHAT_INBOX_MIRROR_MS = 60 * 60 * 1000;
/** 檔案未寫完、系統一直忙：過了這段時間才通知提交人。 */
const CHAT_INBOX_WAIT_MS = 30 * 60 * 1000;
/** 第一百三十三輪批次 OB 組：檔案有內容而找不到一批指令，多數是 AI 的寫法不對，不是仍在寫入。早些告訴提交人，他才知道改動沒有做；之後寫好了，照樣會執行。 */
const CHAT_INBOX_BROKEN_MS = 5 * 60 * 1000;
const CHAT_INBOX_BROKEN_TEXT = '檔案的寫法不對，沒有「#指令」這一行，系統不知道要做甚麼，所以沒有執行';
const CHAT_INBOX_NEW_CHAT_TEXT = '你要求的改動沒有做。請在 Gemini 按 New chat 開新對話，第一句寫「職事表」，再說一次要改甚麼。';
/** 開始之後過了這段時間，就不再開始新的一批或一段（Google 文件寫單次執行上限六分鐘，一次生成約三分鐘）。 */
const CHAT_INBOX_START_LIMIT_MS = 90 * 1000;
/** 等候寄出的結果，每批一個：{at, quarterId, batch, error}。沒有電郵，寄出時由 `ChatInboxLog` 讀回。 */
const CHAT_INBOX_UNSENT_PREFIX = 'CHAT_INBOX_UNSENT_';
/** 過了這段時間仍未寄出，就由之後的檢查補寄。那次執行可能仍在更新現況，所以寄出之前要先取去登記（見 `sendChatInboxResults_()`），同一個結果不會寄兩次。 */
const CHAT_INBOX_UNSENT_MS = 10 * 60 * 1000;
/** Script Properties 一格最多 9 KB。 */
const CHAT_INBOX_SEEN_MAX = 90;

const CHAT_INBOX_STATUS = { RUNNING: '執行中', PARTIAL: '未完成', DONE: '已完成', OPEN: '需要處理', WAITING: '等候確認', FAILED: '失敗', STOPPED: '未執行', BROKEN: '中斷' };
const CHAT_GENERATE_ANYWAY_TEXT = '有未確定仍然生成';
const CHAT_INBOX_ASK_FIRST_TEXT = '回到 Gemini，請它把全部改動列出來給你看。沒有問題就回覆「確定」，它會再交一次；不對就直接告訴它要改甚麼。';
const CHAT_INBOX_AGAIN_TEXT = '改正之後，請 AI 用新的批次編號再提交一次。';

// ─────────────────────────────────────────────────────────────────────
// 狀態（Script Properties）
// ─────────────────────────────────────────────────────────────────────

/** cfg＝設定的副本；active＝有未完成或中斷的一批；told＝因為等候太久而通知過的檔案。**只讀。** */
function readChatInboxState_() {
  const text = PropertiesService.getScriptProperties().getProperty(CHAT_INBOX_STATE_PROP);
  return Object.assign({ cfg: null, cfgAt: 0, active: false, told: {}, lastAt: 0, lastSeconds: 0, lastText: '' }, text ? JSON.parse(text) : {});
}

function writeChatInboxState_(state) { PropertiesService.getScriptProperties().setProperty(CHAT_INBOX_STATE_PROP, JSON.stringify(state)); }

/** 設定改了：下一次檢查要重新讀 Config。 */
function resetChatInboxMirror_() { writeChatInboxState_(Object.assign(readChatInboxState_(), { cfg: null })); }

/** 已經處理完的檔案 → 處理時的修改時間。**只讀。** */
function readChatInboxSeen_() { return JSON.parse(PropertiesService.getScriptProperties().getProperty(CHAT_INBOX_SEEN_PROP) || '{}'); }

/** 只保留仍然在檢查範圍內的檔案。放不下也不會重做：做過的以 `ChatInboxLog` 為準。 */
function writeChatInboxSeen_(seen, files) {
  const out = {};
  files.filter(function (f) { return seen[f.id]; }).slice(-CHAT_INBOX_SEEN_MAX).forEach(function (f) { out[f.id] = seen[f.id]; });
  PropertiesService.getScriptProperties().setProperty(CHAT_INBOX_SEEN_PROP, JSON.stringify(out));
}

/**
 * 執行 `fn` 期間，正在操作的人當作是 `email`；之後一定還原。只給自動收件使用。
 * @param {string} email 已核對的檔案擁有人；這裏再核對一次
 */
function withChatInboxActor_(email, fn) {
  if (!email || resolveWebAppRole_(email).role !== WEBAPP_ROLE.EDITOR) throw new Error('提交人不在可以修改的名單內');
  const was = chatInboxActorEmail_;
  chatInboxActorEmail_ = email;
  try { return fn(); } finally { chatInboxActorEmail_ = was; }
}

// ─────────────────────────────────────────────────────────────────────
// 檢查
// ─────────────────────────────────────────────────────────────────────

/** 定時觸發器呼叫的函式。出錯只記錄，下一次再試。 */
function chatInboxCheck_() {
  const started = new Date().getTime();
  const mails = [];
  let r = null;
  try {
    sendChatInboxLeftovers_(started);
    r = runChatInboxCheck_(false, mails);
  } catch (err) {
    log_('ERROR', '自動收件檢查失敗：' + err.message);
    writeChatInboxState_(Object.assign(readChatInboxState_(), { lastAt: new Date().getTime(), lastText: '檢查失敗：' + chatOneLine_(err.message) }));
  }
  finishChatInboxCheck_(started, mails, !!r && r.open, !!r && r.handled > 0);
  return r;
}

/**
 * 一次檢查的最後部分（已放鎖）：先更新現況，才寄出這次各批的結果。不拋錯：已完成的動作不受影響。
 * @param {number} started 這一次執行開始的時間
 * @param {{rec: Object, error: string}[]} mails 等候寄出的結果
 * @param {boolean} open 要不要更新現況
 * @param {boolean} now true＝不用等相隔時間
 * @returns {?Object} `refreshChatStatusDocIfDue_()` 的結果
 */
function finishChatInboxCheck_(started, mails, open, now) {
  let doc = null;
  try {
    if (open) doc = refreshChatStatusDocIfDue_(started, now);
  } catch (err) {
    log_('WARN', '更新「' + CHAT_STATUS_DOC_NAME + '」時出錯：' + err.message);
    doc = { updated: false, quarters: [], error: chatOneLine_(err.message) };
  }
  sendChatInboxResults_(mails, function (rec) { return chatStatusMailNote_(doc, rec.quarterId); });
  return doc;
}

/** 逐封寄出結果，寄出（或寄不到而已記錄）就不再等候。不拋錯。 */
function sendChatInboxResults_(mails, noteOf) {
  if (mails.length === 0) return;
  const store = PropertiesService.getScriptProperties();
  // 寄出結果會寫寄出紀錄，但不會改變現況的內容，所以不用因此再更新一次
  withChatStatusQuiet_(function () {
    withMutationLockOrContinue_('自動收件：寄出結果', 20000, function () {
      mails.forEach(function (m) {
        const key = chatInboxUnsentKey_(m.rec);
        if (store.getProperty(key) === null) { log_('INFO', '自動收件：批次 ' + m.rec.logBatch + ' 的結果已經由另一次檢查寄出'); return; }
        store.deleteProperty(key);   // 先清除才寄：寄出之後才出錯，亦不會寄第二次
        try { sendChatInboxResult_(m.rec, m.error, noteOf(m.rec)); } catch (err) { log_('WARN', '自動收件：批次 ' + m.rec.logBatch + ' 的結果寄不到：' + err.message); }
      });
    });
  });
}

function chatInboxUnsentKey_(rec) { return CHAT_INBOX_UNSENT_PREFIX + rec.quarterId + '_' + rec.logBatch; }

/** 上次執行中途停止而未寄出的結果：立即寄出，不等更新現況（可能就是停在那裏）。不拋錯：補寄不到，亦不可以令之後的檢查停下來。 */
function sendChatInboxLeftovers_(started) {
  try { sendChatInboxLeftoversNow_(started); } catch (err) { log_('WARN', '自動收件：補寄上次的結果時出錯：' + err.message); }
}

function sendChatInboxLeftoversNow_(started) {
  const store = PropertiesService.getScriptProperties();
  const left = store.getKeys().filter(function (k) { return k.indexOf(CHAT_INBOX_UNSENT_PREFIX) === 0; })
    .map(function (k) { return Object.assign({ key: k }, JSON.parse(store.getProperty(k) || '{}')); })
    .filter(function (x) { return x.at && started - x.at > CHAT_INBOX_UNSENT_MS; });
  if (left.length === 0) return;
  const log = readChatInboxLog_();
  const mails = [];
  left.forEach(function (x) {
    const rec = log.filter(function (r) { return r.quarterId === x.quarterId && r.logBatch === x.batch && !isChatInboxRowOpen_(r); })[0];
    if (rec) mails.push({ rec: Object.assign(rec, { raw: {} }), error: x.error });
    else store.deleteProperty(x.key);   // 仍是「執行中」的，由 closeBrokenChatInbox_() 通知
  });
  sendChatInboxResults_(mails, function (rec) { return chatStatusMailNote_(null, rec.quarterId); });
}

/**
 * 檢查一次。
 * @param {boolean} manual true＝有人按〔現在檢查一次〕：收件關閉時亦檢查這一次
 * @param {Object[]} mails 做完的批次加在這裏，等候寄出結果（見 `finishChatInboxCheck_()`）
 * @returns {{text: string, handled: number, open: boolean}} handled＝處理了多少批（或不可以執行的檔案）；open＝正在收件
 */
function runChatInboxCheck_(manual, mails) {
  const started = new Date().getTime();
  const state = readChatInboxState_();
  if (manual || !state.cfg || started - state.cfgAt > CHAT_INBOX_MIRROR_MS) {
    state.cfg = readChatInboxConfig_();
    state.cfgAt = started;
  }
  // processed＝這一次真的處理過（在鎖之內）。否則「有沒有未完成的一批」以最新的為準：期間可能有另一次執行寫過，不可以用開始時讀到的蓋過它
  const finish = function (text, handled, processed) {
    if (!processed) state.active = readChatInboxState_().active;
    state.lastAt = started;
    state.lastSeconds = Math.round((new Date().getTime() - started) / 100) / 10;
    state.lastText = text;
    writeChatInboxState_(state);
    return { text: text, handled: handled || 0, open: state.cfg.mode === CHAT_INBOX_MODE.FILES && !!state.cfg.folderId };
  };
  if (state.cfg.mode === CHAT_INBOX_MODE.OFF && !manual) return finish('自動收件已關閉');
  if (!state.cfg.folderId) return finish('未有交收資料夾');

  const files = listChatInboxFiles_(state.cfg);
  const seen = readChatInboxSeen_();
  const waiting = [];
  const todo = files.filter(function (f) { return seen[f.id] !== f.modifiedTime; }).filter(function (f) {
    const age = started - new Date(f.modifiedTime).getTime();
    const old = age > CHAT_INBOX_WAIT_MS;
    let text = null;
    try { text = readChatInboxText_(f); } catch (err) { f.readError = '讀不到檔案內容：' + chatOneLine_(err.message); }
    if (text === null && !(f.readError && old)) { waiting.push(f); return false; }
    f.batches = extractChatBatches_(text || '');
    f.unfinished = isChatInboxTextUnfinished_(f.batches);
    f.broken = f.batches.length === 0 ? chatOneLine_(text || '').replace(/^\ufeff/, '').trim() : '';   // 有內容，但沒有一批指令
    if (f.unfinished && !old && !(f.broken && age > CHAT_INBOX_BROKEN_MS)) { waiting.push(f); return false; }   // 仍在寫入，不用打開主試算表
    return true;
  });
  const rest = waiting.length ? '；另有 ' + waiting.length + ' 個檔案仍未寫完，下次再看' : '';
  if (todo.length === 0 && !state.active) return finish((files.length ? '沒有新的檔案' : '沒有指令檔案') + rest);

  const work = { started: started, state: state, seen: seen, handled: 0, held: [], mails: mails };
  const got = withMutationLockIfFree_('自動收件', function () { return processChatInbox_(todo, work, manual); });
  if (!got.locked) work.held = todo.map(function (f) { return { file: f, why: '一直有另一個動作在進行' }; });
  tellChatInboxHeld_(work, files);
  if (!got.locked) return finish('有另一個動作正在進行，下次再試' + rest);
  writeChatInboxSeen_(seen, files);
  return finish(got.value || ((work.handled ? '處理了 ' + work.handled + ' 項' : '沒有新的檔案') + (work.held.length ? '；' + work.held.length + ' 個檔案要等下次' : '')
    + (state.active ? '；有一批仍未做完，下次繼續' : '') + rest), work.handled, true);
}

/** 等候太久的檔案：通知提交人一次。正在執行的檔案不算等候。 */
function tellChatInboxHeld_(work, files) {
  const told = {};
  const was = Object.assign({}, readChatInboxState_().told, work.state.told);   // 期間另一次檢查可能已經通知過
  files.forEach(function (f) { if (was[f.id]) told[f.id] = 1; });
  work.state.told = told;
  let late = work.held.filter(function (h) { return !told[h.file.id] && work.started - new Date(h.file.modifiedTime).getTime() > CHAT_INBOX_WAIT_MS; });
  if (late.length === 0) return;
  const running = readChatInboxLog_().filter(isChatInboxRowOpen_).map(function (r) { return r.fileId; });
  late = late.filter(function (h) { return running.indexOf(h.file.id) === -1; });
  if (late.length === 0) return;
  withMutationLockOrContinue_('自動收件：通知提交人', 20000, function () {
    late.forEach(function (h) {
      told[h.file.id] = 1;
      if (!checkChatInboxFile_(h.file).error) {
        mailChatInboxNotice_(h.file, '等候中', '等了超過 30 分鐘仍未執行：' + h.why + '。', '不用再提交；系統會繼續每隔幾分鐘再試，完成之後會再通知你。');
      }
    });
  });
}

/**
 * 有工作要做（在鎖之內執行）。
 * @returns {string} 不可以收件的原因；空字串＝已處理
 */
function processChatInbox_(todo, work, manual) {
  const cfg = readChatInboxConfig_();
  work.state.cfg = cfg;
  if (cfg.mode === CHAT_INBOX_MODE.OFF && !manual) return '自動收件已關閉';
  const folder = getChatInboxFolder_(cfg.folderId);
  const problem = chatInboxFolderProblem_(folder) || (isChatInboxBesideSpreadsheet_(folder) ? '交收資料夾和主試算表放在同一個資料夾' : '');
  if (problem) return '沒有收件：' + problem;
  syncChatInboxShare_(folder);

  const late = function () { return new Date().getTime() - work.started > CHAT_INBOX_START_LIMIT_MS; };
  work.late = late;
  readChatInboxLog_().forEach(function (row) {
    if (row.status === CHAT_INBOX_STATUS.RUNNING) { closeBrokenChatInbox_(row); work.handled++; }
    if (row.status === CHAT_INBOX_STATUS.PARTIAL && !late()) { continueChatInbox_(row, work); work.handled++; }
  });
  todo.forEach(function (f) {
    if (late()) { work.held.push({ file: f, why: '前面的檔案需要較長時間' }); return; }
    if (processChatInboxFile_(f, work)) work.seen[f.id] = f.modifiedTime;
  });
  work.state.active = readChatInboxLog_().some(isChatInboxRowOpen_);
  return '';
}

/** 這一批還要再處理：未完成，或者中途停了。**純函式。** */
function isChatInboxRowOpen_(row) { return row.status === CHAT_INBOX_STATUS.RUNNING || row.status === CHAT_INBOX_STATUS.PARTIAL; }

// ─────────────────────────────────────────────────────────────────────
// 一個檔案
// ─────────────────────────────────────────────────────────────────────

/** @returns {boolean} 這個檔案已經處理完，內容沒有改動就不用再看 */
function processChatInboxFile_(file, work) {
  const trust = checkChatInboxFile_(file);
  const stop = function (status, note, next, tell) { stopChatInboxFile_(file, status, note, next, tell); work.handled++; return true; };
  if (trust.error) {
    return stop(CHAT_INBOX_STATUS.STOPPED, trust.error, '為安全起見，這個檔案不會執行。請在 AI 再說一次「提交」，用新的批次編號建立新的檔案；檔案建立之後，請不要讓其他人修改。', trust.tellOwner);
  }
  if (file.readError) return stop(CHAT_INBOX_STATUS.STOPPED, file.readError, '請在 AI 再說一次「提交」，建立新的檔案。', true);
  if (file.broken) return stop(CHAT_INBOX_STATUS.STOPPED, CHAT_INBOX_BROKEN_TEXT, CHAT_INBOX_NEW_CHAT_TEXT, true);
  if (file.unfinished) {
    const why = file.batches.length === 0 ? '檔案內沒有「#指令」' : '檔案未寫完，欠最後一行「#完」';
    return stop(CHAT_INBOX_STATUS.STOPPED, why, '等了 30 分鐘仍然不完整，所以沒有執行。請在 AI 再說一次「提交」，建立新的檔案。', true);
  }
  const all = readChatInboxLog_();
  const fileHash = chatInboxFileHash_(file.batches);
  const mine = all.filter(function (r) { return r.fileId === file.id && r.seq > 0; });
  const twin = mine.length ? null : all.filter(function (r) { return r.fileId !== file.id && r.seq > 0 && r.fileHash === fileHash; })[0];
  if (twin) return stop(CHAT_INBOX_STATUS.STOPPED, '內容和檔案「' + twin.fileName + '」完全相同，所以沒有再執行', '如果真的要再做一次，請 AI 用新的批次編號再提交。', true);

  let prev = null;
  for (let i = 0; i < file.batches.length; i++) {
    const b = file.batches[i];
    const hash = chatBatchHash_(b);
    const old = mine.filter(function (r) { return r.batch === b.id && r.hash === hash; })[0];
    if (old && isChatInboxRowOpen_(old)) return false;
    if (old) { prev = old; continue; }
    if (work.late()) { work.held.push({ file: file, why: '前面的指令需要較長時間' }); return false; }
    const rec = { fileId: file.id, fileName: file.name, submitter: file.owner, createdAt: file.createdTime, seq: i + 1, batch: b.id, quarterId: b.quarterId, logBatch: '',
      status: '', note: '', hash: hash, fileHash: fileHash };
    if (!runChatInboxBatch_(file, b, rec, prev, work)) return false;
    work.handled++;
    mine.push(rec);
    prev = rec;
  }
  return true;
}

/** 整個檔案都不執行：記錄一次；tell＝同時通知擁有人。同一個檔案、同一原因不會通知第二次。 */
function stopChatInboxFile_(file, status, note, next, tell) {
  const hash = chatHash_(note);
  if (readChatInboxLog_().some(function (r) { return r.fileId === file.id && r.seq === 0 && r.hash === hash; })) return;
  const rec = { fileId: file.id, fileName: file.name, submitter: file.owner, createdAt: file.createdTime, seq: 0, batch: '', quarterId: '', logBatch: '', status: status, note: note, hash: hash, fileHash: '' };
  writeChatInboxLog_(rec);
  if (!tell) return;
  const failed = mailChatInboxNotice_(file, status, note + '。', next,
    file.broken ? ['檔案的內容：' + file.broken.slice(0, 200)] : (file.batches || []).reduce(function (all, b) { return all.concat(chatRawLines_(b)); }, []));
  if (failed) writeChatInboxLog_(Object.assign(rec, { note: note + '（通知沒有寄出：' + failed + '）' }));
}

/** 寄一封通知給檔案擁有人（已核對在名單內）。statusNote＝現況未更新的說明（可以不寫）。回傳寄不到的原因；空字串＝已寄出。 */
function mailChatInboxNotice_(file, status, what, next, commands, statusNote) {
  const error = chatMailToError_(file.owner);
  if (error) return error;
  const ids = (file.batches || []).map(function (b) { return b.id; }).filter(Boolean);
  const known = /^\d{4}T[1-4]$/;
  const quarter = (file.batches || []).map(function (b) { return b.quarterId; }).filter(function (q) { return known.test(q); })[0] || '';
  try {
    sendChatSelfMail_(quarter, file.owner, { templateId: CHAT_RESULT_TEMPLATE_ID, status: status, batchId: ids.join('、') || '未能讀取',
      summary: '檔案「' + file.name + '」：' + what,
      sections: [{ title: '需要處理的項目', lines: [what] }].concat(commands && commands.length ? [{ title: '執行結果', lines: ['整批沒有執行。'].concat(commands) }] : [],
        [{ title: '下一步可以做甚麼', lines: [next] }], statusNote ? [{ title: CHAT_STATUS_DOC_NAME, lines: [statusNote] }] : []),
      note: '自動收件：檔案「' + file.name + '」' + status });
    return '';
  } catch (err) {
    log_('WARN', '自動收件的通知寄不到：' + err.message);
    return chatOneLine_(err.message);
  }
}

// ─────────────────────────────────────────────────────────────────────
// 一批指令
// ─────────────────────────────────────────────────────────────────────

/** 這一季未用過的批次編號：B1 用過 ⇒ B1-2、B1-3……。**純函式。** */
function uniqueChatBatchId_(id, used) {
  if (used.indexOf(id) === -1) return id;
  let n = 2;
  while (used.indexOf(id + '-' + n) !== -1) n++;
  return id + '-' + n;
}

/** 這一批是生成初稿，而且寫明有未確定仍然生成。**純函式。** */
function isChatGenerateAnyway_(batch) {
  return batch.rows.some(function (r) { return r.action === CHAT_ACTION.GENERATE && chatKey_(r.fields[CHAT_FIELDS.CONTENT] || '') === chatKey_(CHAT_GENERATE_ANYWAY_TEXT); });
}

/** 一批的原指令：{編號: 那一行文字}。**純函式。** */
function chatRawRows_(batch) {
  const out = {};
  (batch.rows || []).forEach(function (r) { if (r.raw) out[r.no] = r.raw; });
  return out;
}

/** 整批沒有執行時附在通知內的原指令（確認碼略去）。**純函式。** */
function chatRawLines_(batch) {
  return (batch.rows || []).filter(function (r) { return r.raw; }).map(function (r) { return scrubChatFixText_('原指令：' + r.raw); });
}

/** 前一批的結果令這一批不可以執行的原因；空字串＝可以。**純函式。** */
function chatInboxBlockedBy_(prev, batch) {
  if (!prev || prev.status === CHAT_INBOX_STATUS.DONE) return '';
  const head = '同一個檔案的前一批（' + prev.batch + '）';
  if (prev.status === CHAT_INBOX_STATUS.WAITING) return head + '仍然等候確認，所以這一批沒有執行。前一批完成之後，請 AI 用新的批次編號再提交這一批';
  if (prev.status !== CHAT_INBOX_STATUS.OPEN) return head + '沒有完成，所以這一批沒有執行。處理好前一批之後，請 AI 用新的批次編號再提交這一批';
  if (isChatGenerateAnyway_(batch)) return '';
  return head + '有不合格或有矛盾的指令，所以這一批沒有執行。先改正那些指令，再請 AI 用新的批次編號提交這一批；如果要生成初稿，而仍然有未確定的資料，可以寫「內容=' + CHAT_GENERATE_ANYWAY_TEXT + '」';
}

/**
 * 核對及執行一批，和〔貼上指令〕用同一支函式。rec 會填上結果。
 * @returns {boolean} false＝未做完或要等下一次
 */
function runChatInboxBatch_(file, batch, rec, prev, work) {
  const S = CHAT_INBOX_STATUS;
  const q = batch.quarterId;
  const bad = batch.error || (findQuarter_(q) ? '' : '系統沒有「' + q + '」這一季');
  if (bad) {
    Object.assign(rec, { status: S.STOPPED, note: '整批沒有執行：' + bad });
    writeChatInboxLog_(rec);
    const failed = mailChatInboxNotice_(Object.assign({}, file, { batches: [batch] }), S.STOPPED, '批次 ' + batch.id + ' 整批沒有執行：' + bad + '。', CHAT_INBOX_AGAIN_TEXT, chatRawLines_(batch));
    if (failed) writeChatInboxLog_(Object.assign(rec, { note: rec.note + '（通知沒有寄出：' + failed + '）' }));
    return true;
  }
  // 第一百三十二輪批次 NA 組：AI 談了幾句之後會忘記先問。提交人未確定過的改動，一定由系統擋住，不可以只靠 AI 記得。
  const unasked = chatAskFirstProblem_(batch);
  if (unasked) {
    Object.assign(rec, { status: S.STOPPED, note: unasked });
    writeChatInboxLog_(rec);
    const failed = mailChatInboxNotice_(Object.assign({}, file, { batches: [batch] }), S.STOPPED, unasked + '。', CHAT_INBOX_ASK_FIRST_TEXT, chatRawLines_(batch));
    if (failed) writeChatInboxLog_(Object.assign(rec, { note: rec.note + '（通知沒有寄出：' + failed + '）' }));
    return true;
  }
  const other = readChatJobs_(q).filter(function (j) { return !isChatJobExpired_(j); })[0];
  if (other) {
    work.held.push({ file: file, why: '這一季的批次 ' + other.batch + '「' + other.action + '」還未完成' });
    return false;
  }

  rec.logBatch = uniqueChatBatchId_(batch.id, Object.keys(indexChatLogBatches_(readChatLog_(q))));
  rec.status = S.RUNNING;
  writeChatInboxLog_(rec);
  writeChatInboxState_(Object.assign(work.state, { active: true }));   // 中途停了，下一次才知道要處理
  SpreadsheetApp.flush();   // 超過時間上限時，未寫出的內容會失去
  const copy = Object.assign(JSON.parse(JSON.stringify(batch)), { id: rec.logBatch });
  rec.raw = chatRawRows_(batch);   // 只在這一次執行用（結果通知附原指令），不寫入紀錄
  try {
    withChatInboxActor_(rec.submitter, function () {
      withAuditSourcePrefix_('自動收件：', function () {
        const built = buildChatPlan_(q, [copy]);
        const why = chatInboxBlockedBy_(prev, batch);
        const res = why ? { executed: false, message: why }
          : executeChatCommands_(q, null, built.plan.fingerprint, { built: built, generateAnyway: isChatGenerateAnyway_(batch) });
        // 三段式訊息只取第一段；怎樣改正已寫在結果電郵
        rec.note = chatOneLine_(String(res.message).split('\n現在的情況：')[0].replace(/^發生了甚麼：/, ''));
        if (res.executed) return;
        // 沒有執行亦要有紀錄，結果通知才列得出每一行
        built.plan.rows.forEach(function (r) { if (r.status === CHAT_STATUS.READY) { r.done = CHAT_LOG_STATUS.STOPPED; r.reply = rec.note; } });
        openChatLog_(built.state, built.plan).save();
      });
    });
  } catch (err) {
    finishChatInboxBatch_(rec, '執行時出錯：' + chatOneLine_(err.message), work);
    return true;
  }
  return continueChatInbox_(rec, work);
}

/** 做分段的工作，直至這一批完成或時間不夠。@returns {boolean} true＝這一批已經有結果 */
function continueChatInbox_(rec, work) {
  const mine = function () { const job = readChatJobs_(rec.quarterId)[0]; return job && job.batch === rec.logBatch ? job : null; };
  try {
    withChatInboxActor_(rec.submitter, function () {
      withAuditSourcePrefix_('自動收件：', function () {
        while (mine() && !work.late() && !isChatJobExpired_(mine())) rec.note = chatOneLine_(continueChatJob_(rec.quarterId).message);
      });
    });
  } catch (err) {
    finishChatInboxBatch_(rec, '執行時出錯：' + chatOneLine_(err.message), work);
    return true;
  }
  const job = mine();
  if (job && !isChatJobExpired_(job)) {
    writeChatInboxLog_(Object.assign(rec, { status: CHAT_INBOX_STATUS.PARTIAL }));
    return false;
  }
  finishChatInboxBatch_(rec, job ? '「' + job.action + '」過了 30 分鐘仍未做完，已經停止' : '', work);
  return true;
}

/** 上一次執行到一半停了：不重做，只通知。只可以在鎖之內、確定沒有另一次執行仍在進行時呼叫（見 `withMutationLockIfFree_()`）。 */
function closeBrokenChatInbox_(rec) {
  Object.assign(rec, { status: CHAT_INBOX_STATUS.BROKEN, note: '執行到一半停止了，多數是超過單次執行的時間上限；已做的部分沒有還原，系統亦不會自動重做' });
  writeChatInboxLog_(rec);
  mailChatInboxNotice_({ name: rec.fileName, owner: rec.submitter, batches: [{ id: rec.logBatch, quarterId: rec.quarterId }] }, rec.status, '批次 ' + rec.logBatch + ' ' + rec.note + '。',
    '請在幹事介面〔貼上指令〕按〔最近的批次〕，看清楚哪些已經做了；未做的，請 AI 用新的批次編號再提交。');
}

/** 由 `ChatCommandLog` 得出這一批的結果，寫入紀錄，並登記等候寄出結果。error＝中途出錯的原因。 */
function finishChatInboxBatch_(rec, error, work) {
  const S = CHAT_INBOX_STATUS;
  const L = CHAT_LOG_STATUS;
  const rows = readChatLog_(rec.quarterId).filter(function (r) { return r.batch === rec.logBatch; });
  const has = function (list) { return rows.some(function (r) { return list.indexOf(r.status) !== -1; }); };
  if (error || rows.length === 0 || has([L.FAILED, L.RUNNING, L.PARTIAL])) rec.status = S.FAILED;
  else if (has([L.STOPPED])) rec.status = S.STOPPED;
  else if (has([L.WAITING])) rec.status = S.WAITING;
  else rec.status = has([CHAT_STATUS_TEXT.BAD, CHAT_STATUS_TEXT.CONFLICT]) ? S.OPEN : S.DONE;
  if (error) rec.note = error;
  const bad = [CHAT_STATUS_TEXT.BAD, CHAT_STATUS_TEXT.CONFLICT].map(function (s) { return { name: s, count: rows.filter(function (r) { return r.status === s; }).length }; })
    .filter(function (x) { return x.count > 0; }).map(function (x) { return x.name + ' ' + x.count + ' 項'; }).join('、');
  if (bad && rec.note.indexOf(bad) === -1) rec.note = rec.note.replace(/。$/, '') + '；' + bad;
  // 先登記才寫紀錄：兩者之間停了，紀錄仍是「執行中」，會由 closeBrokenChatInbox_() 通知
  PropertiesService.getScriptProperties().setProperty(chatInboxUnsentKey_(rec), JSON.stringify({ at: new Date().getTime(), quarterId: rec.quarterId, batch: rec.logBatch, error: String(error || '').slice(0, 1000) }));   // 一格最多 9 KB
  writeChatInboxLog_(rec);
  work.mails.push({ rec: rec, error: error });
}

/** 把一批的結果電郵給提交人。statusNote＝現況未更新的說明；空字串＝已更新。 */
function sendChatInboxResult_(rec, error, statusNote) {
  const rows = readChatLog_(rec.quarterId).filter(function (r) { return r.batch === rec.logBatch; });
  const source = '指令來自檔案「' + rec.fileName + '」' + (rec.logBatch === rec.batch ? '' : '；檔案內的批次編號是 ' + rec.batch + '，這一季已經用過，所以紀錄寫作 ' + rec.logBatch);
  let failed = '';
  if (rows.length === 0 || error) {
    failed = mailChatInboxNotice_({ name: rec.fileName, owner: rec.submitter, batches: [{ id: rec.logBatch, quarterId: rec.quarterId }] }, rec.status, '批次 ' + rec.logBatch + '：' + rec.note + '。',
      '請在幹事介面〔貼上指令〕按〔最近的批次〕，看清楚哪些已經做了。' + CHAT_INBOX_AGAIN_TEXT, null, statusNote);
  } else {
    const mail = sendChatResultMail_(rec.quarterId, rec.logBatch, rec.submitter, source, rec.raw, statusNote);
    if (!mail.sent) failed = mail.message;
  }
  if (failed) writeChatInboxLog_(Object.assign(rec, { note: rec.note + '（通知沒有寄出：' + failed + '）' }));
}

// ─────────────────────────────────────────────────────────────────────
// 開啟、關閉、現在檢查一次
// ─────────────────────────────────────────────────────────────────────

function listChatInboxTriggers_() {
  return ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === CHAT_INBOX_TRIGGER_FUNCTION; });
}

function removeChatInboxTriggers_() {
  const list = listChatInboxTriggers_();
  list.forEach(function (t) { ScriptApp.deleteTrigger(t); });
  return list.length;
}

function setChatInboxMode_(mode, source) {
  ensureConfigKeyRow_(CONFIG_KEYS.CHAT_INBOX_MODE);
  setConfigValue_(CONFIG_KEYS.CHAT_INBOX_MODE, mode, source, '自動收件：' + (mode === CHAT_INBOX_MODE.OFF ? '關閉' : '開啟'));
  resetChatInboxMirror_();
}

/** 〔AI 助手自動收件〕畫面的內容。**只讀。** */
function apiGetChatInboxView() {
  const role = assertWebAppRequestAllowed_('apiGetChatInboxView');
  assertEditorOnlyRead_(role, 'AI 助手自動收件');   // 有提交人的電郵
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const at = function (ms) { return ms ? Utilities.formatDate(new Date(ms), timezone, 'yyyy-MM-dd HH:mm:ss') : ''; };
  const cfg = readChatInboxConfig_();
  const state = readChatInboxState_();
  const submitters = listChatInboxSubmitters_();
  const out = { mode: cfg.mode, minutes: cfg.minutes, hours: cfg.hours, prefix: cfg.prefix, folderName: CHAT_INBOX_FOLDER_NAME, statusDocName: CHAT_STATUS_DOC_NAME,
    submitters: submitters, notShared: [], folderUrl: '', folderProblem: '', installed: null, triggerError: '',
    lastAt: at(state.lastAt), lastSeconds: state.lastSeconds, lastText: state.lastText,
    recent: listChatInboxRecent_(readChatInboxLog_(), CHAT_STATUS_RECENT), doc: null };
  try { out.installed = listChatInboxTriggers_().length > 0; } catch (err) { out.triggerError = chatOneLine_(err.message); }
  if (cfg.folderId) {
    try {
      const folder = getChatInboxFolder_(cfg.folderId);
      out.folderUrl = folder.webViewLink || '';
      out.folderProblem = chatInboxFolderProblem_(folder);
      const has = (folder.permissions || []).filter(function (p) { return p.role === 'owner' || p.role === 'writer'; }).map(function (p) { return String(p.emailAddress || '').toLowerCase(); });
      out.notShared = submitters.filter(function (e) { return has.indexOf(e) === -1; });
    } catch (err) { out.folderProblem = '讀不到交收資料夾：' + chatOneLine_(err.message); }
  }
  const docId = PropertiesService.getScriptProperties().getProperty(CHAT_STATUS_DOC_PROP);
  const last = readChatStatusResult_();
  if (docId) out.doc = { url: 'https://docs.google.com/document/d/' + docId + '/edit', at: last ? at(last.at) : '', error: last ? last.error : '' };
  return out;
}

/** 〔開啟〕自動收件：檢查資料夾，然後安裝定時觸發器。只可以由幹事介面的按鈕呼叫。 */
function apiOpenChatInbox() {
  assertWebAppRequestAllowed_();
  return withMutationLock_('開啟自動收件', function () {
    const cfg = readChatInboxConfig_();
    if (!cfg.folderId) throw chatInboxError_('未有交收資料夾，所以未開啟。', ['先按〔建立交收資料夾〕']);
    const folder = getChatInboxFolder_(cfg.folderId);
    const problem = chatInboxFolderProblem_(folder) || (isChatInboxBesideSpreadsheet_(folder) ? '交收資料夾和主試算表放在同一個資料夾' : '');
    if (problem) throw chatInboxError_(problem + '，所以未開啟。', ['修正之後再按〔開啟〕']);
    const share = syncChatInboxShare_(folder);
    removeChatInboxTriggers_();
    setChatInboxMode_(CHAT_INBOX_MODE.FILES, 'apiOpenChatInbox');
    try {
      ScriptApp.newTrigger(CHAT_INBOX_TRIGGER_FUNCTION).timeBased().everyMinutes(cfg.minutes).create();
    } catch (err) {
      setChatInboxMode_(CHAT_INBOX_MODE.OFF, 'apiOpenChatInbox');
      throw chatInboxError_('安裝不到定時檢查：' + err.message, ['稍後再按〔開啟〕', '一直不行的話，把這一段訊息複製給開發者']);
    }
    writeAuditLog_({ action: 'CHAT_INBOX_OPENED', targetSheet: '', targetKey: '', newValue: '每 ' + cfg.minutes + ' 分鐘檢查一次', source: 'apiOpenChatInbox', notes: '幹事介面〔AI 助手自動收件〕' });
    return { ok: true, minutes: cfg.minutes, failed: share.failed, message: '已開啟，每 ' + cfg.minutes + ' 分鐘檢查一次。' + (share.failed.length ? '有 ' + share.failed.length + ' 位未能自動共用資料夾，請人手共用。' : '') };
  });
}

/** 〔關閉〕自動收件。先改設定，移除觸發器失敗亦不會再執行。 */
function apiCloseChatInbox() {
  assertWebAppRequestAllowed_();
  return withMutationLock_('關閉自動收件', function () {
    setChatInboxMode_(CHAT_INBOX_MODE.OFF, 'apiCloseChatInbox');
    const n = removeChatInboxTriggers_();
    writeAuditLog_({ action: 'CHAT_INBOX_CLOSED', targetSheet: '', targetKey: '', newValue: '移除 ' + n + ' 個定時檢查', source: 'apiCloseChatInbox', notes: '幹事介面〔AI 助手自動收件〕' });
    return { ok: true, removed: n, message: '已關閉。之後不會再自動讀取交收資料夾；資料夾及檔案保留。' };
  });
}

/** 〔現在檢查一次〕：收件關閉時亦可以用，只檢查這一次。 */
function apiCheckChatInboxNow() {
  assertWebAppRequestAllowed_();
  const started = new Date().getTime();
  const mails = [];
  sendChatInboxLeftovers_(started);
  let r;
  try { r = runChatInboxCheck_(true, mails); } catch (err) {
    finishChatInboxCheck_(started, mails, false, false);   // 之前已做完的批次，結果照樣寄出
    throw err;
  }
  const hasFolder = !!readChatInboxState_().cfg.folderId;
  const doc = finishChatInboxCheck_(started, mails, hasFolder, true);
  return { ok: true, handled: r.handled, docError: doc ? doc.error : '',
    message: r.text + '。' + (doc ? (doc.error ? '「' + CHAT_STATUS_DOC_NAME + '」：' + doc.error + '。' : '「' + CHAT_STATUS_DOC_NAME + '」已更新。') : hasFolder ? '這次用時較長，「' + CHAT_STATUS_DOC_NAME + '」仍未更新；請再按一次〔現在檢查一次〕。' : '') };
}

