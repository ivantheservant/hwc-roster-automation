/**
 * 第一百二十三輪批次 EB 組：〔貼上指令〕第三步——執行，並逐行記錄。
 *
 * ── 執行 ──────────────────────────────────────────────────────────
 *   ・拿到鎖之後**重新讀資料、重新核對**；和畫面上看到的核對結果有任何不同，就不執行。
 *   ・每一類交給介面儲存時用的同一支寫入函式，一類一次，不直接寫那些工作表。
 *   ・任何一類失敗就停止；已完成的照實寫明，不可以說成全部成功，也不自動還原。
 *
 * ── 紀錄 ──────────────────────────────────────────────────────────
 *   `ChatCommandLog` 一行指令一行。「改動之前的值」「新增紀錄的編號」由執行前後各讀一次目標工作表比較得出，
 *   不靠各個儲存函式回報——這樣連它們順手改動的格也記得到，之後〔還原批次〕才還原得齊。
 */

const CHAT_LOG_TITLES_TC = ['批次', '季度', '編號', '動作', '姓名', '崗位', '日期', '原本', '內容', '原文', '操作者', '執行者電郵',
  '狀態', '系統回覆', '改動之前的值', '新增紀錄的編號', '時間', '內容摘要（核對重複用）'];

/** 紀錄的狀態。不合格、有矛盾、不用改和核對結果的用字相同（`CHAT_STATUS_TEXT`）。 */
const CHAT_LOG_STATUS = { RUNNING: '執行中', DONE: '已執行', FAILED: '失敗', STOPPED: '未執行', WAITING: '等候確認', PARTIAL: '未完成' };

/** 一格最多 50,000 字；超過就放不下，還原時亦不可以靠它。 */
const CHAT_LOG_CELL_LIMIT = 45000;

/** 由文字計算 16 位摘要。 */
function chatHash_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8).map(function (b) {
    return ('0' + (b & 0xFF).toString(16)).slice(-2);
  }).join('').slice(0, 16);
}

/** 一批指令的內容摘要：項目次序、空白、全形半形不同，仍然當作相同。 */
function chatBatchHash_(batch) {
  return chatHash_(JSON.stringify(batch.rows.map(function (r) {
    return [r.no, r.action, r.error].concat(Object.keys(CHAT_FIELDS).map(function (k) { return chatKey_(r.fields[CHAT_FIELDS[k]] || ''); }));
  })));
}

// ─────────────────────────────────────────────────────────────────────
// ChatCommandLog
// ─────────────────────────────────────────────────────────────────────

/** 工作表的機器鍵（次序＝`CHAT_LOG_TITLES_TC`）。 */
function chatLogKeys_() {
  const L = COLUMNS.CHAT_COMMAND_LOG;
  return Object.keys(L).map(function (k) { return L[k]; });
}

/** 〔貼上指令〕的紀錄；未建立工作表 ⇒ 沒有紀錄。日期、時間一律轉回文字。**只讀。** */
function readChatLog_(quarterId) {
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.CHAT_COMMAND_LOG)) return [];
  const L = COLUMNS.CHAT_COMMAND_LOG;
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const text = function (v) { return chatCellText_(v, timezone); };
  return readSheetWithRowNumbers_(SHEETS.CHAT_COMMAND_LOG).filter(function (item) {
    return String(item.record[L.QUARTER_ID] || '').trim() === quarterId;
  }).map(function (item) {
    const r = item.record;
    return { sheetRow: item.sheetRow, batch: text(r[L.BATCH_ID]), no: Number(r[L.LINE_NO]), action: text(r[L.ACTION]), nameTC: text(r[L.NAME]),
      post: text(r[L.POST]), date: text(r[L.DATE]), was: text(r[L.WAS]), content: text(r[L.CONTENT]), sourceText: text(r[L.SOURCE_TEXT]),
      status: text(r[L.STATUS]), reply: text(r[L.REPLY]), before: text(r[L.BEFORE]), added: text(r[L.ADDED]),
      executedBy: text(r[L.EXECUTED_BY]), executedAt: chatCellText_(r[L.EXECUTED_AT], timezone, L.EXECUTED_AT), hash: text(r[L.CONTENT_HASH]) };
  });
}

/** 一格的值 → 文字。日期寫 yyyy-MM-dd；時間欄（欄名以 At 結尾）連時間。**純函式。** */
function chatCellText_(value, timezone, header) {
  if (value === null || value === undefined) return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, timezone, /At$/.test(header || '') ? 'yyyy-MM-dd HH:mm:ss' : 'yyyy-MM-dd');
  }
  return String(value).trim();
}

/** 紀錄 → 每批一項（次序＝執行次序）。**純函式。** */
function indexChatLogBatches_(log) {
  const out = {};
  log.forEach(function (r) {
    if (!out[r.batch]) out[r.batch] = { id: r.batch, hash: r.hash, executedAt: r.executedAt, rows: [] };
    out[r.batch].rows.push({ batch: r.batch, no: r.no, action: r.action, nameTC: r.nameTC, sourceText: r.sourceText, status: r.status, reply: r.reply });
  });
  return out;
}

/**
 * 仍未處理的「不合格」「有矛盾」：之後沒有同一原文（或同一動作、姓名、崗位、日期）的一行已經執行或不用改。**純函式。**
 * @param {Object[]} log `readChatLog_()` 的結果
 * @returns {Object[]}
 */
function listChatUnresolved_(log) {
  const bad = [CHAT_STATUS_TEXT.BAD, CHAT_STATUS_TEXT.CONFLICT];
  const good = [CHAT_LOG_STATUS.DONE, CHAT_STATUS_TEXT.SAME];
  const target = function (r) { return [r.action, r.nameTC, r.post, r.date].map(chatKey_).join('|'); };
  return log.filter(function (r, i) {
    if (bad.indexOf(r.status) === -1 || isChatQueryRow_(r)) return false;   // 查詢不合格，不等於欠了資料
    return !log.slice(i + 1).some(function (x) {
      if (good.indexOf(x.status) === -1) return false;
      return (r.sourceText && chatKey_(x.sourceText) === chatKey_(r.sourceText)) || target(x) === target(r);
    });
  });
}

/** 未處理的指令最多列出這樣多項。 */
const CHAT_UNRESOLVED_LISTED = 10;

/**
 * 逐項寫明仍未處理的是甚麼。第一百三十二輪批次 NC 組：只寫「仍有 9 項」，提交人和 AI 都不知道是哪 9 項。**純函式。**
 * @param {Object[]} rows `listChatUnresolved_()` 的結果
 * @returns {string} 例如「（1）某人 7 月 9 日不在（B5）；（2）…」
 */
function describeChatUnresolved_(rows) {
  const listed = rows.slice(0, CHAT_UNRESOLVED_LISTED).map(function (r, i) {
    const what = chatOneLine_(r.sourceText).slice(0, 40) || [r.action, r.nameTC, r.post, r.date].filter(Boolean).join(' ');
    return '（' + (i + 1) + '）' + what + '（' + r.batch + '）';
  });
  return listed.join('；') + (rows.length > listed.length ? '；另有 ' + (rows.length - listed.length) + ' 項' : '');
}

/**
 * 開始執行之前，把這次的全部行寫入紀錄。
 * @returns {{save: function()}} save＝把各行現時的狀態寫回去
 */
function openChatLog_(state, plan) {
  const keys = chatLogKeys_();
  const L = COLUMNS.CHAT_COMMAND_LOG;
  const F = CHAT_FIELDS;
  ensureSimpleSheet_(SHEETS.CHAT_COMMAND_LOG, CHAT_LOG_TITLES_TC, keys);
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.CHAT_COMMAND_LOG);
  const batches = {};
  plan.batches.forEach(function (b) { batches[b.id] = b; });
  const now = nowTimestamp_();
  const actor = String(currentActorEmail_() || '');
  const first = sheet.getLastRow() + 1;
  ensureSheetDimensions_(sheet, first + plan.rows.length - 1, keys.length);
  const range = sheet.getRange(first, 1, plan.rows.length, keys.length);
  range.setNumberFormat('@');   // 全部當作文字：日期、批次編號不可以被試算表改成另一種寫法
  const fit = function (text) { return text.length > CHAT_LOG_CELL_LIMIT ? '（太長，沒有記錄，不可以自動還原）' : text; };
  const save = function () {
    range.setValues(plan.rows.map(function (r) {
      const v = {};
      v[L.BATCH_ID] = r.batch;
      v[L.QUARTER_ID] = state.quarterId;
      v[L.LINE_NO] = r.no;
      v[L.ACTION] = r.action;
      v[L.NAME] = r.nameTC || r.fields[F.NAME];
      v[L.POST] = r.fields[F.POST];
      v[L.DATE] = r.fields[F.DATE];
      v[L.WAS] = r.fields[F.WAS];
      v[L.CONTENT] = r.fields[F.CONTENT];
      v[L.SOURCE_TEXT] = r.fields[F.SOURCE_TEXT];
      v[L.OPERATOR] = batches[r.batch].operator;
      v[L.EXECUTED_BY] = actor;
      v[L.STATUS] = r.done || CHAT_STATUS_TEXT[r.status];
      v[L.REPLY] = fit([r.reply || r.reason].concat(r.lines || []).join('\n'));
      v[L.BEFORE] = r.before && r.before.length ? fit(JSON.stringify(r.before)) : '';
      v[L.ADDED] = r.added && r.added.length ? fit(JSON.stringify(r.added)) : '';
      v[L.EXECUTED_AT] = now;
      v[L.CONTENT_HASH] = batches[r.batch].hash;
      return keys.map(function (k) { return v[k] === undefined || v[k] === null ? '' : sheetSafeText_(v[k]); });
    }));
  };
  return { save: save };
}

// ─────────────────────────────────────────────────────────────────────
// 執行前後的比較
// ─────────────────────────────────────────────────────────────────────

/** 一張工作表的全部行，以編號為鍵。rowNumbers＝有傳入就填上每一行的列號。沒有編號的 PreAssignments 用「季度|主日|崗位|第幾位」。**只讀。** */
function snapshotChatSheet_(sheetName, keyColumns, timezone, rowNumbers) {
  const out = {};
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName)) return out;
  readSheetWithRowNumbers_(sheetName).forEach(function (item) {
    const row = {};
    Object.keys(item.record).forEach(function (h) { row[h] = chatCellText_(item.record[h], timezone, h); });
    let key = keyColumns.map(function (k) { return row[k] || ''; }).join('|');
    if (key.replace(/\|/g, '') === '' || out[key]) key = key + '#row' + item.sheetRow;
    out[key] = row;
    if (rowNumbers) rowNumbers[key] = item.sheetRow;
  });
  return out;
}

/**
 * 執行前後不同的行。**純函式。**
 * @returns {{sheet: string, key: string, added: boolean, before: Object, row: Object}[]} before＝有改動的欄位原來的值
 */
function diffChatSnapshots_(sheetName, was, now) {
  const out = [];
  Object.keys(now).forEach(function (key) {
    if (!was[key]) { out.push({ sheet: sheetName, key: key, added: true, before: {}, row: now[key] }); return; }
    const before = {};
    Object.keys(now[key]).forEach(function (h) { if ((was[key][h] || '') !== now[key][h]) before[h] = was[key][h] || ''; });
    if (Object.keys(before).length > 0) out.push({ sheet: sheetName, key: key, added: false, before: before, row: now[key] });
  });
  return out;
}

/** 把改動記在相關的一行指令之下（人、崗位、主日都對得上）；找不到就記在這一類的第一行，不可以漏記。 */
function attachChatChanges_(rows, changes) {
  changes.forEach(function (c) {
    const v = c.row;
    const owner = rows.filter(function (r) {
      return (!v.PersonID || !r.personId || v.PersonID === r.personId) && (!v.PostID || r.postIds.indexOf(v.PostID) !== -1)
        && (!v.ServiceDate || r.dates.indexOf(v.ServiceDate) !== -1) && (!r.cellKey || r.cellKey === c.key);
    })[0] || rows[0];
    // 第一百二十四輪批次 FD 組：連寫入之後的值一併記錄，還原時才知道之後有沒有被人改過
    if (c.added) {
      const row = {};
      Object.keys(v).forEach(function (h) { if (v[h] !== '') row[h] = v[h]; });
      (owner.added = owner.added || []).push({ sheet: c.sheet, key: c.key, row: row });
      return;
    }
    const after = {};
    Object.keys(c.before).forEach(function (h) { after[h] = v[h]; });
    (owner.before = owner.before || []).push({ sheet: c.sheet, key: c.key, before: c.before, after: after });
  });
}

// ─────────────────────────────────────────────────────────────────────
// 執行
// ─────────────────────────────────────────────────────────────────────

/** 指令會改動的資料表 → 找到一行用的鍵。**純函式。** */
function chatSheetKeys_() {
  const D = COLUMNS;
  const out = {};
  out[SHEETS.ELIGIBILITY] = [D.ELIGIBILITY.ELIGIBILITY_ID];
  out[SHEETS.ROLES] = [D.ROLES.ROLE_ASSIGNMENT_ID];
  out[SHEETS.PERSON_POST_EXCLUSIONS] = [D.PERSON_POST_EXCLUSIONS.EXCLUSION_ID];
  out[SHEETS.UNAVAILABLE] = [D.UNAVAILABLE.UNAVAILABLE_ID];
  out[SHEETS.SERVICE_DATES] = [D.SERVICE_DATES.SERVICE_DATE_ID];
  out[SHEETS.PRE_ASSIGNMENTS] = [D.PRE_ASSIGNMENTS.QUARTER_ID, D.PRE_ASSIGNMENTS.SERVICE_DATE, D.PRE_ASSIGNMENTS.POST_ID, D.PRE_ASSIGNMENTS.SLOT_INDEX];
  out[SHEETS.PERSON_POST_WEIGHT] = [D.PERSON_POST_WEIGHT.WEIGHT_ID];
  return out;
}

/**
 * 執行次序：名單 → 身分 → 暫時不做 → 不能服侍 → 詩班獻詩 → 合堂 → 預先安排 → 排表偏好 → 職事表的格。
 * 每一項的 run 是介面儲存時用的同一支寫入函式。snapshot＝不是一般資料表時，讀取全部內容的方法。
 */
function chatExecuteSteps_(state, payload) {
  const A = CHAT_ACTION;
  const q = state.quarterId;
  const tz = state.timezone;
  return [
    { label: '名單', actions: [A.LIST_ADD, A.LIST_REMOVE], sheet: SHEETS.ELIGIBILITY, run: function () {
      const w = writeEligibilityChanges_(q, { added: payload.list.filter(function (c) { return c.eligible; }),
        removed: payload.list.filter(function (c) { return !c.eligible; }), skipped: [] });
      return { ok: true, note: w.dropdownNote };
    } },
    { label: '身分', actions: [A.ROLE_ADD, A.ROLE_LIFT], sheet: SHEETS.ROLES,
      run: function () { return writeBatchRows_(roleBatchSpec_(tz), payload.roles, tz); } },
    { label: '暫時不做', actions: [A.EXCL_ADD, A.EXCL_LIFT], sheet: SHEETS.PERSON_POST_EXCLUSIONS,
      run: function () { return writeBatchRows_(exclusionBatchSpec_(tz), payload.exclusions, tz); } },
    { label: '不能服侍', actions: [A.UNAV_ADD, A.UNAV_CANCEL], sheet: SHEETS.UNAVAILABLE,
      run: function () { return writeUnavailableGrid_(q, payload.unavailable); } },
    { label: '詩班獻詩', actions: [A.CHOIR], sheet: SHEETS.SERVICE_DATES,
      run: function () { return saveChoirSinging_(q, payload.choir); } },
    { label: '合堂主日', actions: [A.COMBINED], sheet: SHEETS.SERVICE_DATES,
      run: function () { return saveCombinedServices_(q, payload.combined); } },
    { label: '預先安排', actions: [A.PREASSIGN], sheet: SHEETS.PRE_ASSIGNMENTS,
      run: function () { return savePreAssignments_locked_(q, payload.preAssign); } },
    { label: '排表偏好', actions: [A.WEIGHT], sheet: SHEETS.PERSON_POST_WEIGHT,
      run: function () { return savePersonPostWeightBatchLocked_(payload.weights, { quarterId: q, applyToFuture: false }); } },
    // 改的是工作表的格，和人手在試算表修改相同（見 ChatRoster.gs）
    { label: '職事表', actions: [A.EDIT], sheet: buildRosterSheetName_(q, state.versionNo),
      snapshot: function () { return snapshotChatRoster_(q, payload.roster.versionNo, tz); },
      run: function () { return writeChatRosterCells_(q, payload.roster); } }
  ];
}

/** 讀資料並核對（讀表快取只在讀的期間開）。**只讀。** */
function buildChatPlan_(quarterId, text) {
  beginSheetReadMemo_();
  try {
    const state = readChatState_(quarterId);
    const plan = planChatCommands_(state, text);
    plan.unresolved = plan.generate ? listChatUnresolved_(readChatLog_(quarterId)) : [];
    plan.fingerprint = chatHash_(JSON.stringify([quarterId, plan.batches.map(function (b) { return [b.id, b.hash || '', b.error, !!b.repeated]; }),
      plan.rows.map(function (r) { return [r.key, r.status, r.status === CHAT_STATUS.ANSWER ? '' : r.reason]; }), plan.payload, plan.unresolved.length]));
    return { state: state, plan: plan };
  } finally {
    endSheetReadMemo_();
  }
}

/** 給畫面的內容：只有中文姓名、崗位和說明，沒有人員編號、工作表編號。**純函式。** */
function describeChatPlan_(quarterId, plan) {
  const F = CHAT_FIELDS;
  const rows = plan.rows.map(function (r) {
    return { batch: r.batch, no: r.no, action: r.action, nameTC: r.nameTC || r.fields[F.NAME] || '', status: r.status, statusText: r.done || CHAT_STATUS_TEXT[r.status],
      reason: r.reply || r.reason, lines: r.lines || [], sourceText: r.fields[F.SOURCE_TEXT] || '',
      hint: r.hint || '', typed: r.fields[F.NAME] || '', suggest: r.suggest || [] };
  });
  rows.forEach(function (r) { r.fixLines = chatFixRowLines_(r); });
  const count = {};
  Object.keys(CHAT_STATUS).forEach(function (k) { count[k] = rows.filter(function (r) { return r.status === k; }).length; });
  return { quarterId: quarterId, commandText: scrubChatFixText_(plan.commandText || ''), rows: rows, count: count, missing: plan.missing, fingerprint: plan.fingerprint, isGenerate: !!plan.generate,
    unresolved: (plan.unresolved || []).map(function (r) { return { batch: r.batch, no: r.no, action: r.action, nameTC: r.nameTC, status: r.status, reply: r.reply }; }),
    batches: plan.batches.map(function (b) {
      const fix = b.error ? b.error : (b.repeated ? '已經在 ' + b.repeated.executedAt + ' 執行過，沒有重複執行' : '');
      return { id: b.id, operator: b.operator, rowCount: b.rows.length, error: b.error, repeated: b.repeated || null,
        fixLine: fix ? scrubChatFixText_('批次 ' + b.id + '｜整批沒有執行：' + fix) : '' };
    }) };
}

/**
 * 〔貼上指令〕的〔核對〕。**只讀。**
 * @param {string} quarterId 介面現時選擇的季度
 * @param {string} text 使用者貼上的文字
 * @returns {Object} 見 `describeChatPlan_()`
 */
function apiChatCommandPlan(quarterId, text) {
  assertWebAppRequestAllowed_('apiChatCommandPlan');
  const q = String(quarterId || '').trim();
  return Object.assign(describeChatPlan_(q, buildChatPlan_(q, text).plan), { job: describeChatJob_(q) });
}

/**
 * 〔貼上指令〕的〔執行 N 項〕。
 * @param {string} quarterId 介面現時選擇的季度
 * @param {string} text 使用者貼上的文字（和核對時相同）
 * @param {string} fingerprint 核對結果的指紋
 * @param {{generateAnyway: boolean}} options generateAnyway＝仍有未處理的指令，使用者選擇照樣生成
 * @returns {Object} `describeChatPlan_()` 的內容，加 ok、executed、message、job（未完成的工作，要再呼叫 `apiChatJobContinue()`）；生成初稿時加 generate（`apiGenerateDraftExecute()` 的結果）
 */
function apiChatCommandExecute(quarterId, text, fingerprint, options) {
  assertWebAppRequestAllowed_();
  const q = String(quarterId || '').trim();
  return withMutationLock_('執行指令', function () {
    return executeChatCommands_(q, text, String(fingerprint || ''), { generateAnyway: !!options && options.generateAnyway === true });
  });
}

/** `apiChatCommandExecute()` 的內容（在鎖之內執行）。options.built＝自動收件在同一個鎖之內剛剛核對的結果，不用再核對一次。 */
function executeChatCommands_(quarterId, text, fingerprint, options) {
  const built = options.built || buildChatPlan_(quarterId, text);
  const plan = built.plan;
  const answer = function (ok, executed, message, extra) {
    return Object.assign(describeChatPlan_(quarterId, plan), { ok: ok, executed: executed, message: message, job: describeChatJob_(quarterId) }, extra || {});
  };
  const refuse = function (what, actions) { return answer(false, false, buildThreePartMessage_(what, '甚麼都沒有執行。', actions)); };
  if (!fingerprint || plan.fingerprint !== fingerprint) return refuse('核對之後，指令或系統的資料有改動。', ['請重新按〔核對〕，看過結果再執行']);
  const ready = plan.rows.filter(function (r) { return r.status === CHAT_STATUS.READY; });
  if (plan.rows.length > 0 && plan.rows.every(function (r) { return r.status === CHAT_STATUS.SAME; })) return refuse('全部不用改，沒有改動任何資料。', ['不用再做；如果結果和你想的不同，請核對指令的寫法']);
  if (ready.length === 0) return refuse('沒有可以執行的指令。', ['把核對結果複製給 AI，請它改正']);
  if (plan.generate && plan.unresolved.length > 0 && options.generateAnyway !== true) {
    return refuse('這一季仍有 ' + plan.unresolved.length + ' 項不合格或有矛盾的指令未處理：' + describeChatUnresolved_(plan.unresolved) + '。', ['先處理那些指令，或者選擇照樣生成']);
  }

  const ids = plan.batches.filter(function (b) { return b.hash && !b.repeated && !b.error; }).map(function (b) { return b.id; });
  ready.forEach(function (r) { r.done = CHAT_LOG_STATUS.RUNNING; r.confirmed = !!r.confirmCode || options.confirmedOnScreen === true; });
  const log = openChatLog_(built.state, plan);
  log.save();   // 寫不到紀錄就不可以開始：之後不知道做過甚麼，也還原不到
  return withAuditSourcePrefix_('指令 ' + ids.join('、') + '：', function () {
    if (plan.generate) return executeChatGenerate_(quarterId, plan, log, answer);
    const failed = runChatFlow_(quarterId, plan, log, runChatSteps_(built.state, plan, log));
    answerChatQueriesAgain_(quarterId, plan);
    stopChatSameRows_(plan);
    log.save();
    const done = ready.filter(function (r) { return r.done === CHAT_LOG_STATUS.DONE; }).length;
    writeAuditLog_({ action: 'CHAT_COMMAND_EXECUTED', targetSheet: SHEETS.CHAT_COMMAND_LOG, targetKey: quarterId + '|' + ids.join('、'),
      oldValue: '', newValue: '執行 ' + done + ' 項／可以執行 ' + ready.length + ' 項', source: 'apiChatCommandExecute',
      notes: failed ? '在「' + failed.label + '」停止：' + failed.what : '' });
    const waiting = ready.filter(function (r) { return r.done === CHAT_LOG_STATUS.WAITING; }).length;
    if (waiting > 0) return answer(true, true, '仍未執行，甚麼都沒有改動。請看清楚下面的影響；確定要做，就按結果寫的方法，用確認碼再貼一次。');
    const partial = ready.filter(function (r) { return r.done === CHAT_LOG_STATUS.PARTIAL; }).length;
    // 執行時才知道沒有東西要做的（例如儲存，但沒有改動），亦是「不用改」
    const same = plan.rows.filter(function (r) { return r.done === CHAT_STATUS_TEXT.SAME || (r.status === CHAT_STATUS.SAME && !r.done); }).length;
    if (!failed && done === 0 && partial === 0 && same > 0) return answer(true, true, same + ' 項不用改，沒有改動任何資料。');
    if (!failed) return answer(true, true, '已執行 ' + done + ' 項。' + (partial ? '另有 ' + partial + ' 項要分段做，還未完成。' : '')
      + (same > 0 ? '另有 ' + same + ' 項不用改，沒有改動。' : ''));
    return answer(false, true, buildThreePartMessage_('「' + failed.label + '」執行失敗：' + failed.what,
      done > 0 ? '已完成 ' + done + ' 項，其餘 ' + (ready.length - done) + ' 項沒有執行。' : '沒有任何一項完成。',
      ['看清楚下面每一行的狀態', '未做的，請 AI 用新的批次編號再寫一次']));
  });
}

/** 「不用改」是因為另一行已經會做，而那一行最後沒有做到 ⇒ 這一行亦是未執行。 */
function stopChatSameRows_(plan) {
  plan.rows.filter(function (r) { return r.status === CHAT_STATUS.SAME && r.sameAs; }).forEach(function (r) {
    const x = plan.rows.filter(function (o) { return o.key === r.sameAs; })[0];
    if (x.done === CHAT_LOG_STATUS.DONE || x.done === CHAT_STATUS_TEXT.SAME) return;
    r.done = CHAT_LOG_STATUS.STOPPED;
    r.reply = '要由' + chatRowRef_(r, x) + '一併做，但那一行沒有完成，所以這一行亦沒有執行';
  });
}

/** 逐類執行。回傳 null＝全部完成；否則是失敗的一類。 */
function runChatSteps_(state, plan, log) {
  let failed = null;
  chatExecuteSteps_(state, plan.payload).forEach(function (step) {
    const rows = plan.rows.filter(function (r) { return r.done === CHAT_LOG_STATUS.RUNNING && step.actions.indexOf(r.action) !== -1; });
    if (rows.length === 0) return;
    if (failed) {
      rows.forEach(function (r) { r.done = CHAT_LOG_STATUS.STOPPED; r.reply = '前面「' + failed.label + '」失敗，所以沒有執行'; });
      return;
    }
    const snapshot = step.snapshot || function () { return snapshotChatSheet_(step.sheet, chatSheetKeys_()[step.sheet], state.timezone); };
    const was = snapshot();
    let res = null;
    try { res = step.run(); } catch (err) { res = { ok: false, message: err.message }; }
    const changes = diffChatSnapshots_(step.sheet, was, snapshot());
    attachChatChanges_(rows, changes);
    if (!res || res.ok === false) {
      failed = { label: step.label, what: String((res && res.message) || '沒有回覆').replace(/\s*\n\s*/g, ' ') };
      rows.forEach(function (r) {
        r.done = CHAT_LOG_STATUS.FAILED;
        r.reply = failed.what + (changes.length > 0 ? '（停止之前已寫入 ' + changes.length + ' 行，請核對）' : '');
      });
    } else {
      rows.forEach(function (r) { r.done = CHAT_LOG_STATUS.DONE; if (res.note) r.reply = r.reason + '；' + res.note; });
    }
    log.save();
  });
  if (failed) log.save();
  return failed;
}

/** 生成初稿：和第 1 步〔生成職事表初稿〕同一支函式，結果原樣交回畫面。 */
function executeChatGenerate_(quarterId, plan, log, answer) {
  const row = plan.generate;
  let res = null;
  try { res = apiGenerateDraftExecute_locked_(quarterId); } catch (err) { res = { ok: false, versionCreated: false, message: err.message }; }
  row.done = res.ok ? CHAT_LOG_STATUS.DONE : CHAT_LOG_STATUS.FAILED;
  row.reply = res.ok ? '已生成第 ' + res.versionNo + ' 版（' + res.genuineGapCount + ' 格未能安排）' : String(res.message || '').replace(/\s*\n\s*/g, ' ');
  if (res.ok) row.added = [{ sheet: SHEETS.ROSTER_VERSIONS, key: quarterId + '|' + res.versionNo }];
  log.save();
  return answer(!!res.ok, true, res.ok ? '已生成 ' + quarterId + ' 第 ' + res.versionNo + ' 版。' : res.message, { generate: res });
}
