/**
 * 第一百一十九輪批次 AC 組：〔不能服侍的日期〕▸〔整表輸入〕的伺服器端。
 *
 * 左欄是名字、上方是這一季的主日，每格勾選；按〔儲存〕一次寫入。
 *
 *   ・每格有三種狀態：沒有、全部崗位、一組指定崗位（第一百二十一輪批次 CA 組）。
 *   ・新增：連續的主日而且崗位相同，才合併成一段（中間隔了一個主日就分開）。
 *   ・取消或更改：不刪行，把涵蓋那一日的紀錄標為 CANCELLED，其餘仍然不能服侍的日子按原本的崗位及原因另寫新行
 *     （包括跨入其他季度的日子，不可以遺失）。取消＝那一日完全沒有不能服侍的紀錄。
 *   ・只寫有改變的部分：伺服器重新讀一次現況，已經是那個狀態的格不寫。
 */

/**
 * 這一季每人每個主日的狀態。**純函式。**
 * @param {string[]} dates 這一季的主日（yyyy-MM-dd，由早到遲）
 * @param {Object[]} records 生效中的紀錄 {personId, dateFrom, dateTo, appliesTo, postIds}
 * @returns {Object.<string, Object.<string, string>>} personId → 日期 → 'ALL'（全部崗位）／'POSTS'（只限指定崗位）
 */
function buildUnavailableGridCells_(dates, records) {
  const cells = {};
  (records || []).forEach(function (r) {
    const all = isUnavailableForAllPosts_(r.appliesTo);
    const from = String(r.dateFrom || '');
    const to = String(r.dateTo || '') || from;
    if (!from) return;
    dates.forEach(function (d) {
      if (d < from || d > to) return;
      const mine = cells[r.personId] || (cells[r.personId] = {});
      if (all) mine[d] = 'ALL';
      else if (mine[d] !== 'ALL') mine[d] = 'POSTS';
    });
  });
  return cells;
}

/**
 * 第一百二十一輪批次 CA 組：每人每個主日，「指定崗位」紀錄涉及哪些崗位（幾筆合起來，不重複）。**純函式。**
 * 同一日另有「全部崗位」紀錄時照樣列出——取消那一格時，兩種紀錄都要取消，摘要也要寫明。
 * @param {string[]} dates 這一季的主日
 * @param {Object[]} records 生效中的紀錄
 * @returns {Object.<string, Object.<string, string[]>>} personId → 日期 → 崗位編號
 */
function buildUnavailableGridPosts_(dates, records) {
  const out = {};
  (records || []).forEach(function (r) {
    if (isUnavailableForAllPosts_(r.appliesTo) || !r.dateFrom) return;
    dates.forEach(function (d) {
      if (d < r.dateFrom || d > (r.dateTo || r.dateFrom)) return;
      const mine = out[r.personId] || (out[r.personId] = {});
      const ids = mine[d] || (mine[d] = []);
      splitList_(r.postIds).forEach(function (id) { if (ids.indexOf(id) === -1) ids.push(id); });
    });
  });
  return out;
}

/**
 * 這一格現在是不是已經是想要的狀態。**純函式。**
 * @param {string=} state 'ALL'／'POSTS'／沒有
 * @param {string[]=} postIds 現時的指定崗位
 * @param {?{all: boolean, postIds: string[]}} target null ＝ 沒有任何紀錄
 * @returns {boolean}
 */
function unavailableCellIs_(state, postIds, target) {
  if (!target) return !state;
  if (target.all) return state === 'ALL';
  return state === 'POSTS' && (postIds || []).slice().sort().join(',') === target.postIds.slice().sort().join(',');
}

/** 適用於全部崗位嗎（空白當作全部，與排表引擎一致）。 */
function isUnavailableForAllPosts_(appliesTo) {
  const v = String(appliesTo || '').trim();
  return v === '' || v === UNAVAILABLE_VALUES.APPLIES_TO_ALL;
}

/**
 * 連續的主日合併成一段。**純函式。**「連續」＝在這一季的主日清單上相鄰。
 * @param {string[]} dates 這一季的主日（由早到遲）
 * @param {string[]} picked 選了的主日
 * @returns {{from: string, to: string}[]}
 */
function mergeConsecutiveServiceDates_(dates, picked) {
  const want = {};
  (picked || []).forEach(function (d) { want[d] = true; });
  const out = [];
  let open = null;
  dates.forEach(function (d) {
    if (!want[d]) { open = null; return; }
    if (open) open.to = d;
    else { open = { from: d, to: d }; out.push(open); }
  });
  return out;
}

/**
 * 由一段日期拿走幾個主日，餘下哪幾段。**純函式。**
 *
 * 切口收到最近一個仍然不能服侍的主日；沒有任何主日的零碎平日不保留。
 * 段落的原本頭尾不變——跨入上一季或下一季的部分照樣保留。
 * @param {string} from yyyy-MM-dd
 * @param {string} to yyyy-MM-dd
 * @param {string[]} removed 要拿走的主日
 * @param {string[]} dates 這一季的主日
 * @returns {{from: string, to: string}[]}
 */
function subtractServiceDates_(from, to, removed, dates) {
  const cuts = (removed || []).filter(function (d) { return d >= from && d <= to; }).sort();
  if (cuts.length === 0) return [{ from: from, to: to }];
  const out = [];
  let start = from;
  let startIsCut = false;
  const push = function (a, b, cutA, cutB) {
    if (a > b) return;
    const inside = dates.filter(function (d) { return d >= a && d <= b; });
    if (inside.length > 0) {
      out.push({ from: cutA ? inside[0] : a, to: cutB ? inside[inside.length - 1] : b });
    } else if (dateRangeHasSunday_(a, b)) {
      out.push({ from: a, to: b });
    }
  };
  cuts.forEach(function (d) {
    push(start, shiftDateString_(d, -1), startIsCut, true);
    start = shiftDateString_(d, 1);
    startIsCut = true;
  });
  push(start, to, startIsCut, false);
  return out;
}

/** 這段日期之內有沒有星期日。**純函式。** */
function dateRangeHasSunday_(from, to) {
  const p = String(from).split('-').map(Number);
  const weekday = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
  return shiftDateString_(from, (7 - weekday) % 7) <= to;
}

/**
 * 整表輸入要做的寫入。**純函式，只計算不寫。**
 *
 * 用伺服器剛讀到的現況計算，不信畫面傳來的舊狀態：已經是那個狀態的格不會寫。
 * @param {string[]} dates 這一季的主日
 * @param {Object[]} records 生效中的紀錄 {row, unavailableId, personId, dateFrom, dateTo, appliesTo, postIds, reason}
 * @param {Object[]} changes 畫面上改了的格 {personId, add（改為全部崗位的主日）, remove（改為沒有）,
 *   posts（改為指定崗位）: {date, postIds}[]}
 * @returns {{people: Object[]}} 每人 {personId, added, changed, removed（主日）,
 *   addRows（要新增的段 {from, to, appliesTo, postIds, reason}）, cancel（要取消的紀錄）}
 */
function planUnavailableGridWrites_(dates, records, changes) {
  const cells = buildUnavailableGridCells_(dates, records);
  const posts = buildUnavailableGridPosts_(dates, records);
  const people = [];
  (changes || []).forEach(function (c) {
    const mine = cells[c.personId] || {};
    const myPosts = posts[c.personId] || {};
    const target = {};
    (c.add || []).forEach(function (d) { target[d] = { all: true, postIds: [] }; });
    (c.remove || []).forEach(function (d) { target[d] = null; });
    (c.posts || []).forEach(function (x) { target[x.date] = { all: false, postIds: x.postIds }; });
    const touched = dates.filter(function (d) { return target[d] !== undefined && !unavailableCellIs_(mine[d], myPosts[d], target[d]); });
    if (touched.length === 0) return;
    const hits = (records || []).filter(function (r) {
      return r.personId === c.personId
        && touched.some(function (d) { return d >= r.dateFrom && d <= (r.dateTo || r.dateFrom); });
    });

    // 新的段落：崗位（及原有的原因）相同的主日才可以合併
    const groups = [];
    touched.filter(function (d) { return target[d]; }).forEach(function (d) {
      const reason = hits.filter(function (r) { return d >= r.dateFrom && d <= (r.dateTo || r.dateFrom); })
        .map(function (r) { return r.reason || ''; })
        .filter(function (t, i, all) { return t && all.indexOf(t) === i; }).join('；');
      const postIds = target[d].postIds.join(',');
      const same = groups.filter(function (x) { return x.all === target[d].all && x.postIds === postIds && x.reason === reason; })[0];
      if (same) same.dates.push(d);
      else groups.push({ all: target[d].all, postIds: postIds, reason: reason, dates: [d] });
    });
    const addRows = [];
    groups.forEach(function (x) {
      mergeConsecutiveServiceDates_(dates, x.dates).forEach(function (s) {
        addRows.push({ from: s.from, to: s.to, appliesTo: x.all ? UNAVAILABLE_VALUES.APPLIES_TO_ALL : 'POSTS', postIds: x.postIds, reason: x.reason });
      });
    });
    // 涉及的紀錄全部取消（同一日可以有「全部崗位」及「指定崗位」兩筆），其餘日子按原本的崗位及原因另寫
    hits.forEach(function (r) {
      const all = isUnavailableForAllPosts_(r.appliesTo);
      subtractServiceDates_(r.dateFrom, r.dateTo || r.dateFrom, touched, dates).forEach(function (s) {
        addRows.push({ from: s.from, to: s.to, appliesTo: all ? UNAVAILABLE_VALUES.APPLIES_TO_ALL : r.appliesTo,
          postIds: all ? '' : String(r.postIds || ''), reason: r.reason || '' });
      });
    });
    people.push({
      personId: c.personId,
      added: touched.filter(function (d) { return target[d] && !mine[d]; }),
      changed: touched.filter(function (d) { return target[d] && mine[d]; }),
      removed: touched.filter(function (d) { return !target[d]; }),
      addRows: addRows, cancel: hits
    });
  });
  return { people: people };
}

/**
 * 第一百二十一輪批次 CA 組：逐格核對，任何一格不合格就整次不寫。**純函式。**
 * @param {string[]} dates 這一季的主日
 * @param {Object[]} changes 畫面上改了的格
 * @param {Object.<string, string>} nameIndex 人員編號 → 名字
 * @param {string[]} postIds 可以選的崗位編號
 * @returns {{personId: string, date: string, what: string}[]} 不合格的格（date 空白＝整行）
 */
function checkUnavailableGridChanges_(dates, changes, nameIndex, postIds) {
  const bad = [];
  const people = {};
  changes.forEach(function (c) {
    const id = String((c && c.personId) || '').trim();
    if (!nameIndex[id]) { bad.push({ personId: id, date: '', what: '不在人員名單內' }); return; }
    if (people[id]) { bad.push({ personId: id, date: '', what: '在這一次改動之中出現多過一次' }); return; }
    people[id] = true;
    const seen = {};
    const cell = function (d, ids) {
      const refuse = function (what) { bad.push({ personId: id, date: d, what: what }); };
      if (dates.indexOf(d) === -1) { refuse('不是這一季的主日'); return; }
      if (seen[d]) { refuse('同一日出現多過一次'); return; }
      seen[d] = true;
      if (!ids) return;
      if (ids.length === 0) refuse('選了「指定崗位」，但沒有勾選崗位');
      else if (ids.some(function (x) { return postIds.indexOf(x) === -1; })) refuse('有崗位不在崗位表內');
    };
    (c.add || []).forEach(function (d) { cell(d, null); });
    (c.remove || []).forEach(function (d) { cell(d, null); });
    (c.posts || []).forEach(function (x) { cell(String((x && x.date) || ''), (x && x.postIds) || []); });
  });
  return bad;
}

/**
 * 整表輸入的畫面資料（放在 `apiListUnavailable()` 的回覆裏，不另外呼叫）。**只讀。**
 * 任何一部分讀不到 ⇒ `error` 有字，畫面照實講，不當成「沒有主日」。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {{dates: string[], cells: Object, posts: Object, postNames: Object, aliases: Object, versionNo: number, error: string}}
 *   posts：personId → 日期 → 指定崗位的編號；postNames：崗位編號 → 名稱
 */
function buildUnavailableGrid_(quarterId, timezone) {
  const out = { dates: [], cells: {}, posts: {}, postNames: {}, aliases: {}, versionNo: -1, error: '' };
  try {
    out.dates = readServiceDatesNormalized_(quarterId, timezone).map(function (d) { return d.serviceDate; }).sort();
    const active = readSheet_(SHEETS.UNAVAILABLE).map(function (row) { return unavailableRecordForGrid_(row, timezone); })
      .filter(function (rec) { return rec; });
    out.cells = buildUnavailableGridCells_(out.dates, active);
    out.posts = buildUnavailableGridPosts_(out.dates, active);
    out.postNames = readPostNameIndexAll_();
    const alias = readNameAlias_();
    Object.keys(alias).forEach(function (a) {
      const id = String(alias[a] || '').trim();
      (out.aliases[id] = out.aliases[id] || []).push(String(a));
    });
    out.versionNo = findLatestVersionNo_(quarterId);
  } catch (err) {
    log_('WARN', 'buildUnavailableGrid_ 讀不到整表資料：' + err.message);
    out.error = err.message;
  }
  return out;
}

/**
 * 直接由工作表讀生效中的紀錄，連同**真正的列號**。
 * 不用 `readSheet_()` 推算列號——它會略過空白行，表中間有空白行時推算的列號就會錯。
 * @param {string} timezone 時區
 * @returns {{sheet: Object, headers: string[], records: Object[]}}
 */
function readUnavailableRowsForGrid_(timezone) {
  const opened = openSheetForEdit_(SHEETS.UNAVAILABLE);
  const lastRow = opened.sheet.getLastRow();
  const values = lastRow < 3 ? []
    : opened.sheet.getRange(3, 1, lastRow - 2, opened.headers.length).getValues();
  const records = [];
  values.forEach(function (v, i) {
    const row = {};
    opened.headers.forEach(function (h, c) { if (h) row[h] = v[c]; });
    const rec = unavailableRecordForGrid_(row, timezone);
    if (rec) records.push(Object.assign(rec, { row: i + 3 }));
  });
  return { sheet: opened.sheet, headers: opened.headers, records: records };
}

/**
 * Unavailable 的一行 → 整表用的紀錄。**純函式。** 沒有人員編號或已取消 ⇒ null。
 * @param {Object} row 以欄名為鍵的一行
 * @param {string} timezone 時區
 * @returns {?Object} {unavailableId, personId, dateFrom, dateTo, appliesTo, postIds, reason}
 */
function unavailableRecordForGrid_(row, timezone) {
  const U = COLUMNS.UNAVAILABLE;
  const personId = String(row[U.PERSON_ID] || '').trim();
  if (!personId || !isUnavailableRowActive_(row)) return null;
  const from = toDateString_(row[U.DATE_FROM], timezone);
  return {
    unavailableId: String(row[U.UNAVAILABLE_ID] || '').trim(),
    personId: personId,
    dateFrom: from,
    dateTo: toDateString_(row[U.DATE_TO], timezone) || from,
    appliesTo: String(row[U.APPLIES_TO] || '').trim(),
    postIds: row[U.POST_IDS],
    reason: String(row[U.REASON] || '').trim()
  };
}

/**
 * 〔整表輸入〕▸〔儲存〕：一次寫入。**會寫入。**
 * @param {{quarterId: string, changes: Object[]}} payload changes 的格式見 `planUnavailableGridWrites_()`
 * @returns {Object} {ok, message, bad, people, addedDates, changedDates, removedDates, addedRows, cancelledRows, list, staffingNote, refreshError}
 *   bad：不合格的格 {personId, date, what}；有任何一格不合格就全部不寫
 */
function apiSaveUnavailableGrid(payload) {
  assertWebAppRequestAllowed_();
  const p = payload || {};
  const quarterId = String(p.quarterId || '').trim();
  const saved = withMutationLock_('儲存不能服侍的日期', function () {
    return writeUnavailableGrid_(quarterId, p.changes || []);
  });
  if (!saved.ok || saved.people === 0) return saved;
  return Object.assign(saved, readUnavailableAfterSave_(quarterId));
}

/**
 * 整表輸入的寫入部分（在鎖之內執行）。
 * @param {string} quarterId 季度 ID
 * @param {Object[]} changes 畫面上改了的格
 * @returns {Object}
 */
function writeUnavailableGrid_(quarterId, changes) {
  const U = COLUMNS.UNAVAILABLE;
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const refuse = function (what, actions) {
    return { ok: false, people: 0, message: buildThreePartMessage_(what, '甚麼都沒有改動。', actions) };
  };
  const dates = readServiceDatesNormalized_(quarterId, timezone).map(function (d) { return d.serviceDate; }).sort();
  if (dates.length === 0) return refuse('這一季（' + quarterId + '）沒有主日日期。', ['先核對頁頂選的季度']);

  const nameIndex = buildPersonNameIndex_();
  const postNames = readPostNameIndexAll_();
  const bad = checkUnavailableGridChanges_(dates, changes, nameIndex, readPosts_().map(function (row) {
    return String(row[COLUMNS.POSTS.POST_ID] || '').trim();
  }));
  if (bad.length > 0) {
    return Object.assign(refuse('有 ' + bad.length + ' 項不合格：' + bad.map(function (b) {
      return (nameIndex[b.personId] || b.personId || '（沒有人員編號）') + (b.date ? ' ' + b.date : '') + '（' + b.what + '）';
    }).join('、') + '。', ['改正有顏色標示的格，再按〔儲存〕', '仍然這樣，就關閉整表輸入，重新打開再試一次']), { bad: bad });
  }
  const current = readUnavailableRowsForGrid_(timezone);
  const plan = planUnavailableGridWrites_(dates, current.records, changes);
  const out = { ok: true, message: '', people: plan.people.length, addedDates: 0, changedDates: 0, removedDates: 0, addedRows: 0, cancelledRows: 0 };
  if (plan.people.length === 0) return out;

  const stamp = compactTimestamp_();
  const suffix = randomIdSuffix_();
  const createdAt = nowTimestamp_();
  const actor = Session.getActiveUser().getEmail();
  const newRows = [];
  const audits = [];
  plan.people.forEach(function (one) {
    one.addRows.forEach(function (s) {
      const record = {};
      record[U.UNAVAILABLE_ID] = 'UNAV-' + stamp + '-' + suffix + '-' + (newRows.length + 1);
      record[U.PERSON_ID] = one.personId;
      record[U.DATE_FROM] = s.from;
      record[U.DATE_TO] = s.to;
      record[U.APPLIES_TO] = s.appliesTo;
      record[U.POST_IDS] = s.postIds;
      record[U.REASON] = sheetSafeText_(s.reason);
      record[U.STATUS] = UNAVAILABLE_VALUES.STATUS_ACTIVE;
      record[U.SOURCE] = WEBUI_AUDIT_SOURCE;
      record[U.CREATED_AT] = createdAt;
      record[U.CREATED_BY] = actor;
      newRows.push(current.headers.map(function (h) { return record[h] === undefined ? '' : record[h]; }));
    });
    out.addedDates += one.added.length;
    out.changedDates += one.changed.length;
    out.removedDates += one.removed.length;
    out.cancelledRows += one.cancel.length;
    const scope = function (r) {
      return isUnavailableForAllPosts_(r.appliesTo) ? '' : '（只限' + describePostNamesById_(splitList_(r.postIds), postNames) + '）';
    };
    audits.push({
      action: 'UNAVAILABLE_GRID',
      targetSheet: SHEETS.UNAVAILABLE,
      targetKey: one.personId,
      oldValue: one.cancel.length === 0 ? '（沒有取消紀錄）'
        : '取消紀錄：' + one.cancel.map(function (r) { return r.unavailableId + ' ' + r.dateFrom + ' 至 ' + r.dateTo + scope(r); }).join('；'),
      newValue: one.addRows.length === 0 ? '（沒有新增紀錄）'
        : '新增紀錄：' + one.addRows.map(function (s) { return s.from + ' 至 ' + s.to + scope(s); }).join('；'),
      source: WEBUI_AUDIT_SOURCE,
      notes: '整表輸入：' + nameIndex[one.personId]
        + (one.added.length ? '　新增 ' + one.added.join('、') : '')
        + (one.changed.length ? '　更改 ' + one.changed.join('、') : '')
        + (one.removed.length ? '　取消 ' + one.removed.join('、') : '')
    });
  });
  // 先寫新行，後標示取消：中途失敗時寧可多一筆不能服侍，也不可以少一筆（少了就會排到不能來的人）
  if (newRows.length > 0) {
    const firstRow = current.sheet.getLastRow() + 1;
    ensureSheetDimensions_(current.sheet, firstRow + newRows.length - 1, current.headers.length);
    current.sheet.getRange(firstRow, 1, newRows.length, current.headers.length).setValues(newRows);
  }
  const statusCol = current.headers.indexOf(U.STATUS) + 1;
  plan.people.forEach(function (one) {
    one.cancel.forEach(function (r) {
      current.sheet.getRange(r.row, statusCol).setValue(UNAVAILABLE_VALUES.STATUS_CANCELLED);
    });
  });
  out.addedRows = newRows.length;
  writeAuditLogs_(audits);
  return out;
}

/**
 * 儲存之後一併帶回更新後的列表及人手檢查結果（畫面不用再另外呼叫）。**只讀。**
 *
 * ⚠️ 這裏任何失敗都不可以令儲存看似失敗——資料已經寫好，只是未能更新畫面。
 * @param {string} quarterId 季度 ID
 * @returns {{list: ?Object, staffingNote: string, refreshError: string}}
 */
function readUnavailableAfterSave_(quarterId) {
  const out = { list: null, staffingNote: '', refreshError: '' };
  beginSheetReadMemo_();
  try {
    out.list = buildUnavailableList_(quarterId, '');
    out.staffingNote = readStaffingChangeNote_(quarterId);
  } catch (err) {
    log_('WARN', '已經儲存，但讀不到更新後的列表：' + err.message);
    if (!out.list) out.refreshError = err.message;
  } finally {
    endSheetReadMemo_();
  }
  return out;
}
