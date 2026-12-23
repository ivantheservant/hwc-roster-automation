/**
 * 第一百二十五輪批次 GA 組：〔貼上指令〕要分段做的工作（寄出、產生 PDF）。
 *
 * 單次執行有六分鐘上限，寄出或產生幾十份 PDF 一次做不完。所以〔執行〕只登記工作，之後逐段呼叫
 * `apiChatJobContinue()`，每一段都重新拿鎖；中途關了頁面，再打開〔貼上指令〕可以繼續。
 *
 * 同一季同一時間只可以有一批工作，次序記在 Script Properties；每項做完或失敗就除去，結果寫回 `ChatCommandLog` 那一行。
 */

const CHAT_JOB_TYPE = { SEND: 'SEND', PDF: 'PDF', PAPER: 'PAPER', DOWNLOAD: 'DOWNLOAD', MAIL_PDF: 'MAIL_PDF', MAIL_ME: 'MAIL_ME' };
const CHAT_JOB_PROP_PREFIX = 'CHAT_JOB_';

/** 這一季未完成的工作（次序＝執行次序）。**只讀。** */
function readChatJobs_(quarterId) {
  const text = PropertiesService.getScriptProperties().getProperty(CHAT_JOB_PROP_PREFIX + quarterId);
  return text ? JSON.parse(text) : [];
}

function writeChatJobs_(quarterId, jobs) {
  const store = PropertiesService.getScriptProperties();
  if (jobs.length === 0) store.deleteProperty(CHAT_JOB_PROP_PREFIX + quarterId);
  else store.setProperty(CHAT_JOB_PROP_PREFIX + quarterId, JSON.stringify(jobs));
}

/** 記下現時這一項（第一項）的進度。 */
function updateChatJob_(quarterId, job) { writeChatJobs_(quarterId, [job].concat(readChatJobs_(quarterId).slice(1))); }

/** 仍未開始寄出、又過了 30 分鐘的工作：不可以再做，亦不可以阻住新的指令。**純函式。** */
function isChatJobExpired_(job) { return !job.sending && new Date().getTime() > job.expiresAt; }

/** 登記一項工作。回傳給 `runChatFlow_()` 的結果。 */
function startChatJob_(quarterId, row, data, reply) {
  const jobs = readChatJobs_(quarterId);
  const old = jobs.filter(function (j) { return j.batch !== row.batch && !isChatJobExpired_(j); })[0];
  if (old) return { ok: false, reply: '批次 ' + old.batch + ' 的「' + old.action + '」還未完成；請先在〔貼上指令〕按〔繼續未完成的指令〕' };
  jobs.filter(function (j) { return j.batch !== row.batch; }).forEach(function (j) {
    writeChatLogResult_(quarterId, { batch: j.batch, no: j.no, statusText: CHAT_LOG_STATUS.FAILED, reason: '過了 30 分鐘仍未繼續，已經取消', lines: [] });
  });
  writeChatJobs_(quarterId, jobs.filter(function (j) { return j.batch === row.batch; }).concat([Object.assign({ batch: row.batch, no: row.no, action: row.action,
    expiresAt: new Date().getTime() + CHAT_CONFIRM_SECONDS * 1000 }, data)]));
  return { ok: true, running: true, reply: reply };
}

/** 給畫面看的未完成工作；沒有 ⇒ null。**只讀。** */
function describeChatJob_(quarterId) {
  const job = readChatJobs_(quarterId)[0];
  return job ? { batch: job.batch, no: job.no, action: job.action, progress: job.progress || '' } : null;
}

/**
 * 供前端呼叫：做未完成工作的下一段。
 * @param {string} quarterId 季度 ID
 * @returns {{done: boolean, ok: boolean, message: string, row: Object}} done＝false ⇒ 仍有未完成的，要再呼叫一次
 */
function apiChatJobContinue(quarterId) {
  assertWebAppRequestAllowed_();
  const q = String(quarterId || '').trim();
  return withMutationLock_('執行指令', function () { return continueChatJob_(q); });
}

/** `apiChatJobContinue()` 的內容（在鎖之內執行）。 */
function continueChatJob_(quarterId) {
  const job = readChatJobs_(quarterId)[0];
  if (!job) throw new Error(buildThreePartMessage_('這一季沒有未完成的指令。', '甚麼都沒有執行。', ['按〔最近的批次〕看上次的結果']));
  return withAuditSourcePrefix_('指令 ' + job.batch + '：', function () {
    let step;
    try { step = runChatJobSegment_(quarterId, job); } catch (err) { step = { done: true, ok: false, reply: err.message }; }
    const reply = chatOneLine_(step.reply);
    if (step.done) writeChatJobs_(quarterId, readChatJobs_(quarterId).slice(1));
    else {
      job.progress = reply;
      job.expiresAt = new Date().getTime() + CHAT_CONFIRM_SECONDS * 1000;
      updateChatJob_(quarterId, job);
    }
    const row = { batch: job.batch, no: job.no, action: job.action, reason: reply, lines: step.lines || [],
      statusText: !step.done ? CHAT_LOG_STATUS.PARTIAL : (step.ok ? CHAT_LOG_STATUS.DONE : CHAT_LOG_STATUS.FAILED) };
    writeChatLogResult_(quarterId, row);
    row.fixLines = chatFixRowLines_(row);
    if (step.done) {
      writeAuditLog_({ action: 'CHAT_COMMAND_JOB', targetSheet: SHEETS.CHAT_COMMAND_LOG, targetKey: quarterId + '|' + job.batch, oldValue: '',
        newValue: '「' + job.action + '」' + row.statusText, source: 'apiChatJobContinue', notes: reply });
    }
    return { done: readChatJobs_(quarterId).length === 0, ok: !step.done || step.ok, message: '「' + job.action + '」：' + reply, row: row };
  });
}

function runChatJobSegment_(quarterId, job) {
  return job.type === CHAT_JOB_TYPE.SEND ? runChatSendSegment_(quarterId, job) : runChatDeliverySegment_(quarterId, job);
}

/** 把結果寫回 `ChatCommandLog` 的一行。 */
function writeChatLogResult_(quarterId, row) {
  const L = COLUMNS.CHAT_COMMAND_LOG;
  const hit = readChatLog_(quarterId).filter(function (r) { return r.batch === row.batch && r.no === row.no; })[0];
  if (!hit) return;
  const t = openSheetForEdit_(SHEETS.CHAT_COMMAND_LOG);
  const v = {};
  v[L.STATUS] = row.statusText;
  v[L.REPLY] = sheetSafeText_([row.reason].concat(row.lines).join('\n'));
  writeRowFields_(t.sheet, t.headers, hit.sheetRow, v);
}
