/**
 * 第一百二十一輪批次 CB／CC 組：「每條一行，改多少行都好，最後一次儲存」的伺服器端共用部分。
 *
 * 用的畫面：〔暫時不做某崗位〕（WebAppExclusions.gs）、〔身分（堂委／執事）〕（WebAppRoles.gs）。
 *
 *   ・先核對每一行，有任何一行不合格就全部不寫，並逐行寫明是哪一位、甚麼問題。
 *   ・寫入前重讀現況：已經是那個狀態的不寫；打開畫面之後有人改過同一格 ⇒ 不蓋過，當作不合格。
 *   ・只寫有改變的欄；新行一次寫入；`AuditLog` 逐筆一行；不刪行。
 *   ・整個過程由呼叫端放在同一把鎖之內。
 */

/** 選人用的人員清單（在職的人）：中文名、英文名、別名。畫面打一兩個字就在這裏篩選。 */
function readPeopleForPicker_() {
  const M = COLUMNS.NAME_MAPPING;
  const aliases = {};
  const byAlias = readNameAlias_();
  Object.keys(byAlias).forEach(function (a) {
    const id = String(byAlias[a] || '').trim();
    (aliases[id] = aliases[id] || []).push(String(a));
  });
  return readSheet_(SHEETS.NAME_MAPPING).filter(function (row) {
    return String(row[M.PERSON_ID] || '').trim() && isTrueValue_(row[M.ACTIVE]);
  }).map(function (row) {
    const id = String(row[M.PERSON_ID]).trim();
    return { personId: id, nameTC: String(row[M.NAME_TC] || '').trim() || id, nameEN: String(row[M.NAME_EN] || '').trim(), aliases: aliases[id] || [] };
  }).sort(function (a, b) { return a.nameTC < b.nameTC ? -1 : 1; });
}

/** 兩段生效期間有沒有重疊（空白開始＝一直以來，空白結束＝仍然生效）。**純函式。** */
function effectiveRangesOverlap_(a, b) {
  return (a.effectiveFrom || '') <= (b.effectiveTo || '9999-12-31') && (b.effectiveFrom || '') <= (a.effectiveTo || '9999-12-31');
}

/** 工作表的一格 → 用來比較的值。**純函式。** */
function readBatchValue_(field, value, timezone) {
  if (field.type === 'bool') return isTrueValue_(value);
  if (field.type === 'date') return toDateString_(value, timezone);
  return inputBatchValue_(field, value);
}

/** 畫面送來的一格 → 用來比較的值。日期照原文（格式由 validate 核對，不可以猜）。**純函式。** */
function inputBatchValue_(field, value) {
  if (field.type === 'bool') return value === true;
  const text = String(value === null || value === undefined ? '' : value).trim();
  return field.type === 'code' ? text.toUpperCase() : text;
}

/**
 * 核對一批新增及修改，計算要寫甚麼。**只計算，不寫。**
 *
 * @param {Object} spec
 *   idColumn、personColumn；fields：{鍵: {column, label, type: 'text'|'code'|'date'|'bool'}}；
 *   expand(add) 一行新增拆成幾筆（例如多個崗位）；
 *   validate(values, changedKeys) ⇒ {ok, what, values}（changedKeys 為 null ＝ 新增）；
 *   describe(values) ⇒ 這一行的人話名稱；conflicts(rows) ⇒ [{key, what}]（可以沒有）
 * @param {{adds: Object[], updates: Object[]}} payload
 *   adds：{key, personId, …欄位}；updates：{key, id, was: {鍵: 打開畫面時的值}, now: {鍵: 新值}}
 * @param {Object.<string, {sheetRow: number, record: Object}>} byId 伺服器剛讀到的現況
 * @param {Object.<string, string>} nameIndex 人員編號 → 名字
 * @param {string} timezone 時區
 * @returns {{bad: Object[], adds: Object[], updates: Object[], unchanged: number}} bad：{key, name, what}
 */
function planBatchRows_(spec, payload, byId, nameIndex, timezone) {
  const bad = [];
  const rows = [];      // 儲存之後的全部行：{key, values, changed（null＝新增、[]＝沒有改）}
  const keys = Object.keys(spec.fields);
  const refuse = function (key, name, what) { bad.push({ key: key, name: name, what: what }); };
  const current = {};
  Object.keys(byId).forEach(function (id) {
    const v = { personId: String(byId[id].record[spec.personColumn] || '').trim() };
    keys.forEach(function (k) { v[k] = readBatchValue_(spec.fields[k], byId[id].record[spec.fields[k].column], timezone); });
    current[id] = v;
  });

  let unchanged = 0;
  const updates = [];
  const seen = {};
  (payload.updates || []).forEach(function (u) {
    const id = String((u && u.id) || '').trim();
    if (!current[id]) { refuse(u && u.key, id || '（沒有編號）', '找不到這一行，可能有人剛剛在試算表改動過'); return; }
    const name = spec.describe(current[id]);
    if (seen[id]) { refuse(u.key, name, '同一行在這一次改動之中出現多過一次'); return; }
    seen[id] = true;
    const changed = [];
    const merged = Object.assign({}, current[id]);
    let stale = '';
    Object.keys(u.now || {}).forEach(function (k) {
      const field = spec.fields[k];
      if (!field) { stale = '有不可以修改的欄位'; return; }
      const value = inputBatchValue_(field, u.now[k]);
      if (value === current[id][k]) return;
      if (inputBatchValue_(field, (u.was || {})[k]) !== current[id][k]) {
        stale = '打開畫面之後有人改過「' + field.label + '」（現在是「' + displayCellValue_(current[id][k], '空白') + '」），請重新打開再改';
      }
      merged[k] = value;
      changed.push(k);
    });
    if (stale) { refuse(u.key, name, stale); return; }
    if (changed.length === 0) { unchanged++; return; }
    const check = spec.validate(merged, changed);
    if (!check.ok) { refuse(u.key, name, check.what); return; }
    updates.push({ key: u.key, id: id, sheetRow: byId[id].sheetRow, before: current[id], values: merged, changed: changed });
  });
  const touched = {};
  updates.forEach(function (u) { touched[u.id] = u; });
  Object.keys(current).forEach(function (id) {
    rows.push(touched[id] ? { key: touched[id].key, values: touched[id].values, changed: touched[id].changed } : { key: '', values: current[id], changed: [] });
  });

  const signature = function (v) { return JSON.stringify([v.personId].concat(keys.map(function (k) { return v[k]; }))); };
  const existing = {};
  rows.forEach(function (r) { existing[signature(r.values)] = true; });
  const adds = [];
  (payload.adds || []).forEach(function (a) {
    const personId = String((a && a.personId) || '').trim();
    const name = nameIndex[personId] || personId || '（沒有選人）';
    if (personId && !nameIndex[personId]) { refuse(a.key, name, '不在人員名單內'); return; }
    const parts = spec.expand(a);
    if (parts.length === 0) { refuse(a.key, name, spec.emptyExpandText); return; }
    const failed = {};
    parts.forEach(function (part) {
      const values = { personId: personId };
      keys.forEach(function (k) { values[k] = inputBatchValue_(spec.fields[k], part[k]); });
      const check = spec.validate(values, null);
      if (!check.ok) {
        if (!failed[check.what]) refuse(a.key, name, check.what);
        failed[check.what] = true;
        return;
      }
      // 完全相同的一行已經存在（例如同一次儲存送出了兩次）⇒ 不重複寫
      if (existing[signature(values)]) { unchanged++; return; }
      existing[signature(values)] = true;
      adds.push({ key: a.key, values: values });
      rows.push({ key: a.key, values: values, changed: null });
    });
  });
  if (bad.length === 0 && spec.conflicts) {
    spec.conflicts(rows).forEach(function (c) { refuse(c.key, spec.describe(c.values), c.what); });
  }
  return { bad: bad, adds: adds, updates: updates, unchanged: unchanged };
}

/**
 * 核對並寫入一批新增及修改。**會寫入。** 呼叫端要先拿鎖。
 * @param {Object} spec 見 `planBatchRows_()`；另加 sheetName、idPrefix、newRecord（新行固定要寫的欄）、
 *   actions {add, update, liftKey, lift}（只有 liftKey 一欄由空白改為有值 ⇒ 用 lift 記錄）
 * @param {Object} payload 見 `planBatchRows_()`
 * @param {string} timezone 時區
 * @returns {{ok: boolean, message: string, bad: Object[], added: number, updated: number, unchanged: number}}
 */
function writeBatchRows_(spec, payload, timezone) {
  const p = payload || {};
  const refuse = function (what, actions, bad) {
    return { ok: false, added: 0, updated: 0, unchanged: 0, bad: bad || [], message: buildThreePartMessage_(what, '甚麼都沒有改動。', actions) };
  };
  if ((p.adds || []).length + (p.updates || []).length === 0) return refuse('沒有任何改動。', ['改了之後再按〔儲存〕']);
  const opened = openSheetForEdit_(spec.sheetName);
  const byId = indexSheetRowsById_(spec.sheetName, spec.idColumn);
  const nameIndex = buildPersonNameIndex_();
  const plan = planBatchRows_(spec, p, byId, nameIndex, timezone);
  if (plan.bad.length > 0) {
    return refuse('有 ' + plan.bad.length + ' 項不合格：' + plan.bad.map(function (b) { return b.name + '（' + b.what.replace(/。$/, '') + '）'; }).join('、') + '。',
      ['改正有顏色標示的一行，再按〔儲存〕'], plan.bad);
  }

  const keys = Object.keys(spec.fields);
  const columns = keys.map(function (k) { return spec.fields[k].column; });
  const toCell = function (k, value) { return spec.fields[k].type === 'text' ? sheetSafeText_(value) : value; };
  const audits = [];
  const audit = function (action, id, oldValue, newValue, values) {
    audits.push({ action: action, targetSheet: spec.sheetName, targetKey: id, oldValue: oldValue, newValue: newValue,
      source: WEBUI_AUDIT_SOURCE, notes: '多筆輸入：' + spec.describe(values) });
  };
  if (plan.adds.length > 0) {
    const base = spec.idPrefix + '-' + compactTimestamp_();
    let n = 0;
    const newRows = plan.adds.map(function (a) {
      do { n++; } while (byId[base + '-' + n]);
      const record = {};
      record[spec.idColumn] = base + '-' + n;
      record[spec.personColumn] = a.values.personId;
      keys.forEach(function (k) { record[spec.fields[k].column] = toCell(k, a.values[k]); });
      audit(spec.actions.add, record[spec.idColumn], '（新增）', describeFields_(record, [spec.personColumn].concat(columns)), a.values);
      return opened.headers.map(function (h) { return record[h] === undefined ? '' : record[h]; });
    });
    const firstRow = opened.sheet.getLastRow() + 1;
    ensureSheetDimensions_(opened.sheet, firstRow + newRows.length - 1, opened.headers.length);
    opened.sheet.getRange(firstRow, 1, newRows.length, opened.headers.length).setValues(newRows);
  }
  plan.updates.forEach(function (u) {
    const before = {};
    const after = {};
    u.changed.forEach(function (k) {
      before[spec.fields[k].column] = u.before[k];
      after[spec.fields[k].column] = toCell(k, u.values[k]);
    });
    writeRowFields_(opened.sheet, opened.headers, u.sheetRow, after);
    const lifted = spec.actions.lift && u.changed.length === 1 && u.changed[0] === spec.actions.liftKey && !u.before[spec.actions.liftKey];
    audit(lifted ? spec.actions.lift : spec.actions.update, u.id,
      describeFields_(before, Object.keys(before)), describeFields_(after, Object.keys(after)), u.values);
  });
  writeAuditLogs_(audits);
  return { ok: true, message: '', bad: [], added: plan.adds.length, updated: plan.updates.length, unchanged: plan.unchanged };
}

/**
 * 儲存之後一併帶回更新後的資料及人手檢查結果（畫面不用再另外呼叫）。**只讀；在放鎖之後才呼叫。**
 *
 * ⚠️ 這裏任何失敗都不可以令儲存看似失敗——資料已經寫好，只是未能更新畫面。
 * @param {string} quarterId 季度 ID（空白 ⇒ 不做人手檢查）
 * @param {function(): Object} readList 讀取更新後的資料
 * @returns {{list: ?Object, staffingNote: string, refreshError: string}}
 */
function readAfterBatchSave_(quarterId, readList) {
  const out = { list: null, staffingNote: '', refreshError: '' };
  beginSheetReadMemo_();
  try {
    out.list = readList();
    if (quarterId) out.staffingNote = readStaffingChangeNote_(quarterId);
  } catch (err) {
    log_('WARN', '已經儲存，但讀不到更新後的列表：' + err.message);
    if (!out.list) out.refreshError = err.message;
  } finally {
    endSheetReadMemo_();
  }
  return out;
}
