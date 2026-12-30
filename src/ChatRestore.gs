/**
 * 第一百二十四輪批次 FD 組：〔貼上指令〕還原批次。
 *
 * ── 還原甚麼 ──────────────────────────────────────────────────────
 *   只靠 `ChatCommandLog` 記下的「改動之前的值」「新增紀錄的編號」，由最後一行起倒序還原。
 *   ・改過的欄位寫回原來的值。
 *   ・新增的紀錄不刪行：不能服侍改為取消，預先安排清空，其餘停用（和介面的做法相同，不再生效）。
 *   ・一行指令是一個單位：這一行寫過的任何一項，之後被人改過，整行都不還原，並寫明現時的值。
 *
 * ── 不還原甚麼 ────────────────────────────────────────────────────
 *   已生成、已儲存的版本不會刪除；已寄出的信不可以收回。改過的職事表格，已儲存成新一版之後亦不還原。
 */

/** 新增的紀錄停用時要寫的欄位（不刪行）。 */
function chatRestoreRemoveFields_(sheetName) {
  const D = COLUMNS;
  const out = {};
  if (sheetName === SHEETS.UNAVAILABLE) out[D.UNAVAILABLE.STATUS] = UNAVAILABLE_VALUES.STATUS_CANCELLED;
  else if (sheetName === SHEETS.PRE_ASSIGNMENTS) { out[D.PRE_ASSIGNMENTS.PERSON_ID] = ''; out[D.PRE_ASSIGNMENTS.FREE_TEXT] = ''; }
  else out.Active = 'false';
  return out;
}

/** 兩個文字的值是否相同（TRUE／true 當作相同）。**純函式。** */
function isSameChatValue_(a, b) {
  const plain = function (v) {
    const t = String(v === undefined || v === null ? '' : v);
    const low = t.toLowerCase();
    return low === 'true' || low === 'false' ? low : t;
  };
  return plain(a) === plain(b);
}

/** 紀錄的文字 → 寫入一格的值。**純函式。** */
function chatValueOfText_(text) {
  if (/^true$/i.test(text)) return true;
  if (/^false$/i.test(text)) return false;
  if (/^-?\d{1,6}(\.\d+)?$/.test(text)) return Number(text);
  return sheetSafeText_(text);
}

/** 一張資料表或最新一版職事表的全部內容。**只讀。** */
function readChatRestoreSheet_(state, name) {
  const keys = chatSheetKeys_()[name];
  return keys ? snapshotChatSheet_(name, keys, state.timezone) : snapshotChatRoster_(state.quarterId, state.versionNo, state.timezone);
}

/**
 * 一行紀錄有沒有可以還原的資料。只看紀錄本身，不比較現時的值；〔最近的批次〕決定有沒有〔還原〕亦用這一支。
 * @param {Object} r `ChatCommandLog` 的一行
 * @param {function(string): boolean} known 這張工作表現時可不可以還原
 * @returns {{skip: string, changed: ?Object[]}} skip＝不可以還原的原因；兩樣都沒有＝這一行沒有改動過資料
 */
function readChatRestoreRow_(r, known) {
  const no = function (text) { return { skip: text, changed: null }; };
  if (r.status === CHAT_LOG_STATUS.RUNNING) return no('執行時中斷，沒有紀錄；請在幹事介面核對');
  if (r.status === CHAT_LOG_STATUS.DONE && [CHAT_ACTION.START_POINT, CHAT_ACTION.RESET, CHAT_ACTION.DISCARD].indexOf(r.action) !== -1) return no('這個動作不可以還原');
  if ([CHAT_LOG_STATUS.DONE, CHAT_LOG_STATUS.PARTIAL].indexOf(r.status) !== -1 && (chatSendModes_()[r.action] || r.action === CHAT_ACTION.PUBLISH)) return no('已經寄出或發佈，不可以收回');
  if (!r.before && !r.added) return { skip: '', changed: null };
  let changed;
  try {
    changed = (r.before ? JSON.parse(r.before) : []).concat((r.added ? JSON.parse(r.added) : []).map(function (a) { return Object.assign({ isNew: true }, a); }));
  } catch (err) { return no('改動的內容太多，沒有記錄；請在幹事介面處理'); }
  // 要寫明用哪一版，照寫才可以執行：儲存出來的一版 ⇒ 之前的一版；職事表的格 ⇒ 當時那一版
  const back = function (versionNo) { return chatTaughtLine_(CHAT_ACTION.START_POINT, chatVersionField_(versionNo)); };
  const saved = changed.filter(function (c) { return c.sheet === SHEETS.ROSTER_VERSIONS; })[0];
  if (saved) {
    const versionNo = Number(String(saved.key).split('|')[1]);
    return no('已生成或已儲存的版本不會刪除；請用' + (versionNo > 0 ? back(versionNo - 1) + '或' : '') + '「' + CHAT_ACTION.RESET + '」');
  }
  if (changed.some(function (c) { return !(c.isNew ? c.row : c.after); })) return no('執行時沒有記錄改動之後的值，不可以自動還原；請在幹事介面處理');
  const gone = changed.filter(function (c) { return !known(c.sheet); })[0];
  if (gone) return no('職事表之後已儲存成新一版；請用' + back(Number((/v(\d+)$/.exec(gone.sheet) || [])[1] || 0)));
  return { skip: '', changed: changed };
}

/** 「內容=第 N 版」。**純函式。** */
function chatVersionField_(versionNo) {
  const out = {};
  out[CHAT_FIELDS.CONTENT] = '第 ' + versionNo + ' 版';
  return out;
}

/** 可以還原的工作表：指令會寫的資料表，及最新一版的職事表。 */
function isChatRestoreSheet_(quarterId, versionNo, name) { return !!chatSheetKeys_()[name] || name === buildRosterSheetName_(quarterId, versionNo); }

/**
 * 計算怎樣還原一批。**只讀。**
 * @param {Object} state 現有資料
 * @param {string} batchId 要還原的批次
 * @returns {{writes: Object[], items: Object[], lines: string[], skipped: number, skippedNos: number[], same: number, error: string}}
 *   writes＝要寫的欄位 {sheet, key, fields}；items＝有記錄的每一項；lines＝逐行說明
 */
function planChatRestore_(state, batchId) {
  const out = { writes: [], items: [], lines: [], skipped: 0, skippedNos: [], same: 0, error: '' };
  const log = readChatLog_(state.quarterId).filter(function (r) { return r.batch === batchId; });
  if (log.length === 0) { out.error = '這一季沒有批次 ' + batchId; return out; }
  const known = function (name) { return isChatRestoreSheet_(state.quarterId, state.versionNo, name); };
  const sheets = {};
  const rowsOf = function (name) { return sheets[name] || (sheets[name] = readChatRestoreSheet_(state, name)); };
  const skip = function (r, text) { out.skipped++; out.skippedNos.push(r.no); out.lines.push('不會還原｜第 ' + r.no + ' 行｜' + r.action + (r.nameTC ? '｜' + r.nameTC : '') + '｜' + text); };

  log.slice().reverse().forEach(function (r) {
    const read = readChatRestoreRow_(r, known);
    if (read.skip) { skip(r, read.skip); return; }
    if (!read.changed) return;
    const changed = read.changed;
    const todo = changed.map(function (c) {
      const now = rowsOf(c.sheet)[c.key];
      const back = c.isNew ? chatRestoreRemoveFields_(c.sheet) : c.before;
      const wrote = c.isNew ? c.row : c.after;
      const is = function (values) { return !!now && Object.keys(values).every(function (h) { return isSameChatValue_(now[h], values[h]); }); };
      return { change: c, now: now, back: back, done: is(back), ok: is(wrote) };
    });
    todo.forEach(function (t) { out.items.push({ no: r.no, action: r.action, sheet: t.change.sheet, key: t.change.key, back: t.back }); });
    if (todo.every(function (t) { return t.done; })) { out.same++; return; }
    const moved = todo.filter(function (t) { return !t.ok && !t.done; });
    if (moved.length > 0) {
      skip(r, '之後已被改過，現時是：' + moved.map(function (t) { return t.now ? describeChatRestoreRow_(state, t.change, t.now) : '（找不到這項紀錄）'; }).join('；'));
      return;
    }
    todo.filter(function (t) { return !t.done; }).forEach(function (t) {
      out.writes.push({ sheet: t.change.sheet, key: t.change.key, fields: t.back });
      out.lines.push('會還原｜第 ' + r.no + ' 行｜' + r.action + '｜' + describeChatRestoreRow_(state, t.change, t.now) + ' → '
        + (t.change.isNew ? '取消這項新增' : describeChatRestoreFields_(state, t.back)));
      Object.assign(t.now, t.back);   // 同一批較早的一行，要和還原到這一步之後的值比較
    });
  });
  if (out.writes.length + out.same + out.skipped === 0) out.error = '批次 ' + batchId + ' 沒有改動過任何資料';
  return out;
}

/** 一項紀錄：誰、哪個崗位、哪一日，連同改過的欄位現時的值。原因、備註不寫出來。 */
function describeChatRestoreRow_(state, change, row) {
  const post = row.PostID ? chatPostNames_(state, [row.PostID]) : '';
  const from = row.ServiceDate || row.DateFrom || '';
  const date = from ? sameDayHumanDate_(from) + (row.DateTo && row.DateTo !== from ? '至' + sameDayHumanDate_(row.DateTo) : '') : '';
  const cell = change.sheet === SHEETS.PRE_ASSIGNMENTS || row.Text !== undefined;
  const who = cell ? '' : (state.nameIndex[row.PersonID] || '');
  const fields = {};
  Object.keys(change.isNew ? chatRestoreRemoveFields_(change.sheet) : change.before).forEach(function (h) { fields[h] = row[h]; });
  return [who, date + post, describeChatRestoreFields_(state, fields)].filter(Boolean).join(' ');
}

/** 欄位的值寫成白話。**純函式。** */
function describeChatRestoreFields_(state, fields) {
  const yes = function (v) { return isSameChatValue_(v, 'true'); };
  const empty = function (v) { return v || '（沒有）'; };
  const text = {
    PersonID: function (v) { return v ? state.nameIndex[v] || '（找不到這個人）' : ''; }, FreeText: function (v) { return v; }, Text: function (v) { return v || '（未填）'; },
    Active: function (v) { return yes(v) ? '生效' : '已停用'; }, Eligible: function (v) { return yes(v) ? '可以服侍' : '不可以服侍'; },
    Status: function (v) { return v === UNAVAILABLE_VALUES.STATUS_CANCELLED ? '已取消' : '生效'; },
    EffectiveFrom: function (v) { return '由 ' + empty(v); }, EffectiveTo: function (v) { return v ? '至 ' + v : '沒有結束日'; },
    ChoirSinging: function (v) { return yes(v) ? '詩班獻詩' : '沒有詩班獻詩'; },
    CombinedKind: function (v) { return v ? (state.combinedKinds.filter(function (k) { return k.code === v; })[0] || {}).label || '合堂' : '不是合堂'; },
    CombinedName: function (v) { return v; }
  };
  const said = Object.keys(fields).filter(function (h) { return text[h]; }).map(function (h) { return text[h](fields[h]); }).filter(Boolean);
  if (said.length > 0) return said.join('、');
  return fields.PersonID !== undefined || fields.FreeText !== undefined ? '（沒有）' : '其他資料';
}

/** 還原批次的影響（兩步確認的第一步）。 */
function describeChatRestore_(state, batchId) {
  const p = planChatRestore_(state, batchId);
  if (p.error) return { bad: p.error };
  if (p.writes.length === 0) {
    return p.skipped > 0 ? { bad: '批次 ' + batchId + ' 沒有可以還原的資料', lines: p.lines } : { same: '批次 ' + batchId + ' 的資料已經是執行之前的樣子' };
  }
  return { what: '還原批次 ' + batchId + '：' + p.writes.length + ' 項資料回復執行之前的值' + (p.skipped ? '，另有 ' + p.skipped + ' 行不會還原' : '')
    + '。已寄出的信不可以收回', lines: p.lines };
}

/**
 * 執行還原（在鎖之內）。寫入之後重新讀取，逐項和執行之前比較。
 * @returns {{ok: boolean, reply: string, lines: string[], before: Object[], added: Object[]}} before＝這次還原改動了甚麼（寫入紀錄）
 */
function runChatRestore_(quarterId, batchId) {
  const state = readChatState_(quarterId);
  const p = planChatRestore_(state, batchId);
  if (p.error || p.writes.length === 0) return { ok: false, reply: p.error || '批次 ' + batchId + ' 沒有可以還原的資料' };
  const touched = p.writes.map(function (w) { return w.sheet; }).filter(function (s, i, all) { return all.indexOf(s) === i; });
  const roster = buildRosterSheetName_(quarterId, state.versionNo);
  const read = function (name) { return readChatRestoreSheet_(state, name); };
  const holder = {};   // 記下這次還原改動了甚麼：格式和一般指令相同
  let failed = '';
  touched.forEach(function (name) {
    if (failed) return;
    const writes = p.writes.filter(function (w) { return w.sheet === name; });
    const was = read(name);
    if (name === roster) {
      const res = writeChatRosterCells_(quarterId, { versionNo: state.versionNo, cells: writes.map(function (w) {
        const k = w.key.split('|');
        return { key: w.key, serviceDate: k[0], postId: k[1], slotIndex: Number(k[2]), was: was[w.key].Text, text: w.fields.Text };
      }) });
      if (!res.ok) failed = res.message;
    } else {
      writeChatRestoreRows_(quarterId, batchId, name, state.timezone, writes);
    }
    attachChatChanges_([Object.assign(holder, { personId: '', postIds: [], dates: [] })], diffChatSnapshots_(name, was, read(name)));
  });
  if (touched.indexOf(SHEETS.ELIGIBILITY) !== -1 && state.versionNo >= 0) {
    // 名單改了，職事表上的下拉選單要跟着更新；更新不到不影響已經還原的資料
    try { applyGridNameDropdowns_(quarterId, state.versionNo); } catch (err) { log_('WARN', '還原批次之後，下拉選單未能更新：' + err.message); }
  }

  // 和執行之前逐項比較
  const now = {};
  const differ = p.items.filter(function (it) {
    now[it.sheet] = now[it.sheet] || read(it.sheet);
    const row = now[it.sheet][it.key];
    return !row || Object.keys(it.back).some(function (h) { return !isSameChatValue_(row[h], it.back[h]); });
  });
  const kept = p.lines.filter(function (l) { return /^不會還原/.test(l); });
  // 版本、中斷、舊紀錄等沒有值可以比較的行，不可以算入「全部相同」
  const blind = p.skippedNos.filter(function (no) { return !p.items.some(function (it) { return it.no === no; }); }).length;
  const lines = ['比較｜和執行之前逐項比較 ' + p.items.length + ' 項：' + (differ.length === 0 ? '全部相同' : differ.length + ' 項不同（第 '
      + differ.map(function (d) { return d.no; }).filter(function (n, i, all) { return all.indexOf(n) === i; }).sort(function (a, b) { return a - b; }).join('、') + ' 行）')
      + (blind ? '；另有 ' + blind + ' 行沒有比較' : '')]
    .concat(p.lines.filter(function (l) { return !failed && /^會還原/.test(l); }).map(function (l) { return l.replace(/^會還原/, '已還原'); }), kept);
  return { ok: !failed, reply: failed ? '還原未能完成：' + failed : '已還原批次 ' + batchId + '：' + p.writes.length + ' 項' + (kept.length ? '；有 ' + kept.length + ' 行沒有還原' : ''),
    lines: lines, before: holder.before || [], added: holder.added || [] };
}

function writeChatRestoreRows_(quarterId, batchId, sheetName, timezone, writes) {
  const opened = openSheetForEdit_(sheetName);
  const rowNo = {};
  snapshotChatSheet_(sheetName, chatSheetKeys_()[sheetName], timezone, rowNo);
  const audits = writes.map(function (w) {
    const values = {};
    Object.keys(w.fields).forEach(function (h) { values[h] = chatValueOfText_(w.fields[h]); });
    writeRowFields_(opened.sheet, opened.headers, rowNo[w.key], values);
    return { action: 'CHAT_RESTORE', targetSheet: sheetName, targetKey: w.key, oldValue: '', newValue: describeFields_(values, Object.keys(values)),
      source: 'runChatRestore_', notes: '還原批次 ' + batchId + '（' + quarterId + '）' };
  });
  writeAuditLogs_(audits);
}

// ─────────────────────────────────────────────────────────────────────
// 畫面〔最近的批次〕▸〔還原〕：和指令同一個流程，確認窗代替確認碼
// ─────────────────────────────────────────────────────────────────────

/** 〔還原〕自動使用的批次編號：B5-還原1、B5-還原2……**純函式。** */
function chatRestoreBatchId_(state, batchId) {
  let n = 1;
  while (state.executed[batchId + '-還原' + n]) n++;
  return batchId + '-還原' + n;
}

/** 〔還原〕等於貼上這一段指令。**純函式。** */
function buildChatRestoreText_(state, batchId) {
  const id = chatRestoreBatchId_(state, batchId);
  return ['#指令｜' + id + '｜' + state.quarterId + '｜操作者=幹事介面〔還原〕', '1｜' + CHAT_ACTION.RESTORE + '｜內容=' + batchId, '#完｜' + id + '｜最後編號 1'].join('\n');
}

/**
 * 最近的批次（最新在前）。**只讀。**
 * @param {string} quarterId 季度 ID
 * @returns {{job: ?Object, batches: {id: string, executedAt: string, summary: string, canRestore: boolean, note: string}[]}}
 */
function apiListChatBatches(quarterId) {
  assertWebAppRequestAllowed_('apiListChatBatches');
  const log = readChatLog_(String(quarterId || '').trim());
  const all = indexChatLogBatches_(log);
  const versionNo = findLatestVersionNo_(String(quarterId || '').trim());
  const known = function (name) { return isChatRestoreSheet_(String(quarterId || '').trim(), versionNo, name); };
  const restored = {};
  log.forEach(function (r) {
    const m = r.status === CHAT_LOG_STATUS.DONE && r.action === CHAT_ACTION.RESTORE ? /^已還原批次 ([^：]+)/.exec(r.reply) : null;
    if (m) restored[m[1]] = r.executedAt;
  });
  return { job: describeChatJob_(String(quarterId || '').trim()), batches: Object.keys(all).slice(-CHAT_STATE_RECENT_BATCHES).reverse().map(function (id) {
    const b = all[id];
    const by = {};
    b.rows.forEach(function (r) { by[r.status] = (by[r.status] || 0) + 1; });
    const can = log.some(function (r) { return r.batch === id && (readChatRestoreRow_(r, known).changed || []).length > 0; });
    return { id: id, executedAt: b.executedAt, summary: Object.keys(by).map(function (s) { return s + ' ' + by[s] + ' 項'; }).join('、'),
      canRestore: can && !restored[id], note: restored[id] ? '已在 ' + restored[id] + ' 還原' : (can ? '' : '沒有可以還原的資料') };
  }) };
}

/** 〔還原〕第一步：會還原甚麼。**只讀。** */
function apiChatRestorePlan(quarterId, batchId) {
  assertWebAppRequestAllowed_('apiChatRestorePlan');
  const q = String(quarterId || '').trim();
  const text = buildChatRestoreText_({ quarterId: q, executed: indexChatLogBatches_(readChatLog_(q)) }, String(batchId || ''));
  return describeChatPlan_(q, buildChatPlan_(q, text).plan);
}

/** 〔還原〕第二步：使用者在確認窗看過影響之後執行。 */
function apiChatRestoreExecute(quarterId, batchId, fingerprint) {
  assertWebAppRequestAllowed_();
  const q = String(quarterId || '').trim();
  return withMutationLock_('還原批次', function () {
    const text = buildChatRestoreText_({ quarterId: q, executed: indexChatLogBatches_(readChatLog_(q)) }, String(batchId || ''));
    return executeChatCommands_(q, text, String(fingerprint || ''), { confirmedOnScreen: true });
  });
}
