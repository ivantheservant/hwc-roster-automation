/**
 * 第一百二十四輪批次 FA 組：〔貼上指令〕改職事表——核對及寫入。
 *
 * ── 和人手在試算表改格完全相同 ─────────────────────────────────────
 *   寫入的是最新一版職事表工作表的格，不寫 `RosterAssignments`，所以之後〔檢查我的改動〕〔儲存〕照樣認得出，
 *   和同工自己在試算表輸入名字沒有分別。
 *
 * ── 核對不另寫一套規則 ─────────────────────────────────────────────
 *   把改動套在現時的工作表內容上，交給 `resolveAuthoritativeState_()` 及 `findStateViolations_()`
 *   （〔檢查我的改動〕用的兩支），再和改動之前比較，只列出由這批改動造成的問題。
 *   違反「一定遵守」的行不可以執行；介面的「放行」不可以經指令使用。
 */

/** 「原本」「姓名」寫這些字，代表這一格沒有人（括號、⚠ 及空白不計）。 */
const CHAT_EMPTY_CELL_WORDS = ['未填', '留空', '未能安排', '沒有人', '空白', '空格', '待確認'];

const CHAT_USE_UI_FOR_RULE_TEXT = '如果確實要這樣安排，請在幹事介面處理';
const CHAT_WAS_ONE_TEXT = '「原本」只可以寫一個人；清除其中一位，寫「姓名=（留空）｜原本=被清除的人」；換人，寫「姓名=新的人｜原本=被換走的人」；要改兩位，就分兩行寫';
const CHAT_HARD_RULE_PREFIX_TEXT = '違反「一定遵守」的規則：';
const CHAT_OFFICIAL_SENT_TIP_TEXT = '這一季已正式發出，儲存之後請按第 3 步〔變動的人〕，寄給有變動的人';

/** 比較格內文字用：去掉括號、⚠ 及空白。**純函式。** */
function chatCellKey_(text) { return chatKey_(text).replace(/[()（）\u26a0\ufe0f]/g, ''); }

/**
 * 文字是否代表「這一格沒有人」。**純函式。**
 * @param {string} text 指令寫的文字
 * @param {?Object=} labels 介面的顯示標籤（`readGridCellLabels_()`）
 * @returns {boolean} 空字串＝沒有寫，不算
 */
function isChatEmptyCellText_(text, labels) {
  const key = chatCellKey_(text);
  if (key === '') return false;
  return CHAT_EMPTY_CELL_WORDS.indexOf(key) !== -1
    || Object.keys(labels || {}).some(function (k) { return labels[k] && chatCellKey_(labels[k]) === key; });
}

/**
 * 可以填名單以外的名字的崗位（講員、翻譯、獻花）：不由系統排、亦不是預先安排的崗位。**純函式。**
 * @param {Object} state `readChatState_()` 的結果
 * @param {string} postId 崗位
 * @returns {boolean}
 */
function chatPostTakesAnyName_(state, postId) {
  const post = state.posts.filter(function (p) { return p.postId === postId; })[0];
  return !!post && post.autoGenerate === false && !state.preAssignPosts.some(function (p) { return p.postId === postId; });
}

/**
 * 寫在職事表的名字。工作表只有名字：同名的人一定要寫得出分辨到的名字，否則系統會當成另一個人。
 * @returns {string} 空字串＝分辨不到
 */
function chatCellTextOf_(state, personId) {
  const person = state.people.filter(function (x) { return x.personId === personId; })[0];
  return person ? [person.nameTC].concat(person.aliases).filter(function (t) { return resolvePersonId_(t) === personId; })[0] || '' : '';
}

/**
 * 一行「改職事表」→ 哪一格、改成誰。第幾位要和其他行一起看，由 `judgeChatEdits_()` 決定。
 * @param {Object} state 現有資料
 * @param {Object} out `resolveChatRow_()` 正在填的結果
 * @param {function(string): Object} bad 標記不合格
 * @returns {Object}
 */
function resolveChatEditRow_(state, out, bad) {
  const F = CHAT_FIELDS;
  const f = out.fields;
  if (state.versionNo < 0) return bad('這一季未有職事表，要先生成初稿');
  const name = String(f[F.NAME] || '').trim();
  if (!name) return bad('沒有寫姓名；要清除這一格，就寫「姓名=（留空）」');
  const posts = resolveChatPosts_(state, f[F.POST], state.posts);
  if (posts.error) return bad(posts.error);
  const dates = resolveChatSundays_(state, f[F.DATE]);
  if (dates.error) return bad(dates.error);
  if (posts.all || posts.postIds.length !== 1 || dates.dates.length !== 1) return bad('改職事表要每個主日、每個崗位分開寫一行');
  out.postIds = posts.postIds;
  out.dates = dates.dates;
  out.freeText = '';
  out.clear = isChatEmptyCellText_(name, null);
  if (out.clear) return out;
  const p = resolveChatPerson_(state, name);
  if (!p.error) {
    out.personId = p.personId;
    out.nameTC = p.nameTC;
    out.cellText = chatCellTextOf_(state, p.personId);
    if (!out.cellText) return bad('有多於一位「' + p.nameTC + '」，職事表的名字分辨不到是哪一位；請在幹事介面處理');
    return out;
  }
  if (!p.unknown || !chatPostTakesAnyName_(state, out.postIds[0])) return bad(p.error);
  out.freeText = name;
  out.cellText = name;
  out.nameTC = name;
  out.nameNote = p.error + '；會照這個名字寫上';
  return out;
}

/**
 * 最新一版的 context（和〔檢查我的改動〕同一支），加上同一批其他行會改的資料（名單、身分、不能服侍、合堂……）。
 * @param {Object} state 現有資料
 * @param {Object} payload 這批其他行要寫的內容
 * @param {Object} after 這批其他行執行之後的資料
 * @returns {Object} `buildFineTuneContext_()` 的形狀
 */
function chatRosterContext_(state, payload, after) {
  if (!state.rosterContext) state.rosterContext = buildFineTuneContext_(state.quarterId, state.versionNo);
  const has = function (x) { return !!x && (Array.isArray(x) ? x.length > 0 : x.adds.length + x.updates.length > 0); };
  const out = Object.assign({}, state.rosterContext, { chatBefore: null });   // 資料不同，「改動之前」要重新計算
  if (has(payload.list) || has(payload.roles)) {
    out.eligibility = Object.assign({}, after.eligibility, { byPost: after.eligibleByPost });
    out.roles = after.roles;
  }
  if (has(payload.exclusions)) out.personPostExclusions = after.exclusions;
  if (has(payload.unavailable)) out.unavailable = after.unavailable;
  if (has(payload.choir) || has(payload.combined)) {
    const special = readCombinedSpecialDates_(state.quarterId, state.timezone);
    out.serviceDates = out.serviceDates.map(function (d) {
      const kind = after.combinedByDate[d.serviceDate] || '';
      const choir = after.choir[d.serviceDate];
      return Object.assign({}, d, { choirSinging: choir === undefined ? d.choirSinging : choir, combinedKind: kind,
        noAutoPostIds: kind ? readCombinedNoAutoPostIds_() : [],
        followChairPostIds: isCombinedSunday_(kind, d.serviceDate, special) ? readCombinedFollowChairPostIds_() : [] });
    });
  }
  return out;
}

/** 工作表內容（可以換上幾格）→ 派工狀態及違反。**純計算。** */
function chatRosterStateOf_(context, texts) {
  const c = Object.assign({}, context, { gridValues: Object.assign({}, context.gridValues, texts || {}) });
  const resolved = resolveAuthoritativeState_(c, STATE_SOURCE.GRID_OVERLAY, 'chatRosterStateOf_');
  const flags = {};   // 上一版逐格留空的原因（只作提示，不是用來決定現時是誰）
  c.original.forEach(function (a) { flags[cellKey_(a.serviceDate, a.postId, a.slotIndex)] = a.ruleFlags || []; });
  return { context: c, resolved: resolved, flagsByKey: flags, violations: decorateViolations_(findStateViolations_(resolved.state, c), c) };
}

/** 職事表某一格現時的人。**純函式。** */
function chatCellNow_(state, rosterState, key) {
  const s = rosterState.byKey[key];
  if (s && s.personId) return { personId: s.personId, name: state.nameIndex[s.personId] || s.personId };
  return { personId: '', name: s ? String(s.freeText || '').trim() : '' };
}

/** 某主日某崗位的全部格（次序＝第幾位）。工作表沒有的格不算。**純函式。** */
function chatCellKeysOf_(context, date, postId) {
  return Object.keys(context.gridValues).filter(function (k) { return k.indexOf(date + '|' + postId + '|') === 0; })
    .sort(function (a, b) { return Number(a.split('|')[2]) - Number(b.split('|')[2]); });
}

/** 「2 月 10 日「主席」」。**純函式。** */
function chatCellName_(state, date, postId) { return sameDayHumanDate_(date) + chatPostNames_(state, [postId]); }

/**
 * 「原本」是不是這一格現時的人。英文名、別名、尊稱都認得；同名的人以職事表上的名字為準。**純函式。**
 */
function isChatCellPerson_(state, now, was) {
  if (!now.name) return false;
  if (chatCellKey_(now.name) === chatCellKey_(was)) return true;
  const p = resolveChatPerson_(state, was);
  return !p.error && !!now.personId && p.personId === now.personId;
}

/**
 * 「原本」是不是寫了多於一人。整段文字就是某一格現時的內容（講員、獻花可以寫自由文字）、或者是名單上一個人的名字 ⇒ 不是。
 * 「和」「及」、空格亦可能是名字的一部分，所以每一段都要是認得的人才算。**純函式。**
 * @param {Object} state 現有資料
 * @param {{personId: string, name: string}[]} now 這個崗位現時的每一格
 * @param {string} was 「原本」寫的文字
 * @returns {boolean}
 */
function isChatWasSeveral_(state, now, was) {
  if (!was || now.some(function (x) { return isChatCellPerson_(state, x, was); }) || !resolveChatPerson_(state, was).error) return false;
  const split = function (re) { return was.split(re).map(function (x) { return x.trim(); }).filter(Boolean); };
  if (split(/[、,，;；\/／&＆+＋\n]/).length > 1) return true;
  const known = function (x) { return !resolveChatPerson_(state, x).error || now.some(function (c) { return isChatCellPerson_(state, c, x); }); };
  return [/和|及|與|跟/, /\s+/].some(function (re) { const parts = split(re); return parts.length > 1 && parts.every(known); });
}

/**
 * 改動之後新出現的違反。**純函式。**
 * 次數上限掛在那個人最後一格，換了格就會移位，所以按人比較，而且次數有增加才算。
 * @param {{resolved: Object, violations: Object[]}} before 改動之前
 * @param {{resolved: Object, violations: Object[]}} after 改動之後
 * @returns {Object[]}
 */
function newChatViolations_(before, after) {
  const keyOf = function (v) { return v.ruleId === RULE_IDS.MAX_PER_QUARTER ? v.ruleId + '|' + v.personId : baseViolationKey_(v); };
  const count = function (st, personId) { return st.resolved.state.filter(function (s) { return s.personId === personId; }).length; };
  const had = {};
  before.violations.forEach(function (v) { had[keyOf(v)] = true; });
  return after.violations.filter(function (v) {
    if (v.ruleId === RULE_IDS.MAX_PER_QUARTER && count(after, v.personId) > count(before, v.personId)) return true;
    return !had[keyOf(v)];
  });
}

/** 一項違反寫成一句，連規則的級別。**純函式。** */
function chatViolationText_(state, v, edited) {
  const FOLLOW = [RULE_IDS.ANNOUNCE_SAME_AS_CHAIR, RULE_IDS.ANNOUNCE_CHAIR_OTHER, RULE_IDS.COMBINED_FOLLOW_CHAIR];
  const where = chatCellName_(state, v.serviceDate, v.postId) + v.personName;
  const text = where + '：' + String(v.reason || RULE_REASON_UNKNOWN_TEXT).replace(/。$/, '');
  return text + (FOLLOW.indexOf(v.ruleId) !== -1 && !edited[cellKey_(v.serviceDate, v.postId, v.slotIndex)]
    ? '；改了主席，' + chatPostNames_(state, [v.postId]) + '應一併更改（系統不會自動更改）' : '');
}

/**
 * 決定每一行改哪一格，並核對改動之後的整張表。**只讀。**
 * @param {Object} state 現有資料
 * @param {Object[]} rows `resolveChatEditRow_()` 認得的行
 * @param {Object} context `chatRosterContext_()` 的結果
 * @param {Object} sim `simulateChatRows_()` 的 refuse、say
 * @returns {Object[]} 要寫入的格 {key, serviceDate, postId, slotIndex, was, text}
 */
function judgeChatEdits_(state, rows, context, sim) {
  // 逐個人試放時，「改動之前」只需要計算一次
  const before = context.chatBefore || (context.chatBefore = chatRosterStateOf_(context, {}));
  before.byKey = {};
  before.resolved.state.forEach(function (s) { before.byKey[cellKey_(s.serviceDate, s.postId, s.slotIndex)] = s; });
  const labels = context.gridRender.labels;
  const taken = {};
  const edits = [];

  rows.forEach(function (r) {
    r.cellKey = '';
    r.alreadyKey = '';
    r.sameAs = '';
    r.tips = [];
    const date = r.dates[0];
    const postId = r.postIds[0];
    const cellName = chatCellName_(state, date, postId);
    const keys = chatCellKeysOf_(context, date, postId);
    const now = keys.map(function (k) { return chatCellNow_(state, before, k); });
    const refuse = function (reason) { sim.refuse(r, CHAT_STATUS.BAD, reason); };
    if (keys.length === 0) { refuse('第 ' + state.versionNo + ' 版的職事表沒有 ' + cellName + ' 這一格'); return; }
    const filled = now.filter(function (x) { return x.name; }).map(function (x) { return x.name; });
    const nowText = cellName + '現時' + (filled.length ? '是' + filled.join('、') : '沒有人');
    const isTarget = function (x) {
      return r.clear ? !x.name : (r.personId ? x.personId === r.personId : !x.personId && chatCellKey_(x.name) === chatCellKey_(r.freeText));
    };
    const was = String(r.fields[CHAT_FIELDS.WAS] || '').trim();
    // 第一百三十輪批次 LA 組：寫「姓名=留下的人、原本=兩個人」，以前判為「已經是這樣，不用改」，要清除的人其實沒有清除
    if (!isChatEmptyCellText_(was, labels) && isChatWasSeveral_(state, now, was)) { refuse(CHAT_WAS_ONE_TEXT + '。' + nowText); return; }
    const twin = edits.filter(function (e) {
      return e.serviceDate === date && e.postId === postId && e.row.clear === r.clear && e.row.personId === r.personId && e.row.freeText === r.freeText
        && chatCellKey_(e.row.fields[CHAT_FIELDS.WAS] || '') === chatCellKey_(was);
    })[0];
    if (twin) { r.sameAs = twin.row.key; sim.say(r, true, '和' + chatRowRef_(r, twin.row) + '相同'); return; }
    const wasEmpty = isChatEmptyCellText_(was, labels);
    const firstFree = function () {
      return now.map(function (x, i) { return !x.name && !taken[keys[i]]; }).indexOf(true);
    };
    let at = -1;
    if (was && !wasEmpty) {
      at = now.map(function (x, i) { return !taken[keys[i]] && isChatCellPerson_(state, x, was); }).indexOf(true);
    } else if (keys.length === 1) {
      at = wasEmpty && now[0].name ? -1 : 0;
    } else if (!r.clear) {
      at = firstFree();
    }
    if (at === -1 && was && !wasEmpty) {
      const same = rows.filter(function (x) { return x !== r && x.cellKey && x.dates[0] === date && x.postIds[0] === postId; })
        .filter(function (x) { return isChatCellPerson_(state, now[keys.indexOf(x.cellKey)], was); });
      if (same.length > 0) { refuseChatTogether_(sim, [r].concat(same), '改同一格（' + cellName + '）'); return; }
    }
    // 已經是這樣（例如同工已經在試算表改了）⇒ 不用改，不當作「原本」寫錯
    const already = now.map(isTarget).indexOf(true);
    if (!r.clear && already !== -1 && (at === -1 || !was || at === already)) {
      r.alreadyKey = keys[already];
      sim.say(r, true, cellName + '已經是' + now[already].name);
      return;
    }
    if (r.clear && filled.length === 0) { sim.say(r, true, cellName + '本來沒有人'); return; }
    if (at === -1) {
      if (r.clear && wasEmpty) {
        refuse(nowText + '；要清除，就在「原本」寫明被清除的人');
      } else if (was && !wasEmpty) {
        refuse('原本不是' + was + '：' + nowText);
      } else if (keys.length > 1) {
        refuse(nowText + (filled.length === keys.length ? '，沒有空位' : '') + '；請寫明「原本」是哪一位');
      } else {
        refuse('這一格不是空的：' + nowText);
      }
      return;
    }
    const key = keys[at];
    if (taken[key]) {
      refuseChatTogether_(sim, [r, taken[key]], '改同一格（' + cellName + '）');
      return;
    }
    taken[key] = r;
    r.cellKey = key;
    edits.push({ row: r, key: key, serviceDate: date, postId: postId, slotIndex: Number(key.split('|')[2]),
      was: String(context.gridValues[key] || ''), text: r.clear ? '' : r.cellText });
    sim.say(r, false, r.clear ? cellName + '清除' + now[at].name
      : (now[at].name ? cellName + '由' + now[at].name + '改為' + r.nameTC : cellName + '填上' + r.nameTC));
    if (r.nameNote) r.tips.push(r.nameNote);
    const flags = before.flagsByKey[key] || [];
    if (!r.clear && flags.some(function (id) { return STRUCTURAL_NA_RULE_IDS.concat(SPECIAL_SKIP_RULE_IDS).indexOf(id) !== -1; })) {
      r.tips.push('這一週本來不設這個崗位');
    }
  });

  // 一行說「已經是這個人」，另一行同時把這個人換走 ⇒ 執行之後他就不在，不可以說不用改
  rows.forEach(function (r) {
    if (r.alreadyKey && taken[r.alreadyKey]) refuseChatTogether_(sim, [r, taken[r.alreadyKey]], '一行寫' + r.nameTC + '，一行把' + r.nameTC + '換走');
  });

  const live = edits.filter(function (e) { return !sim.refused[e.row.key]; });
  if (live.length === 0) return [];
  const trial = function (list) {
    const texts = {};
    list.forEach(function (e) { texts[e.key] = e.text; });
    return chatRosterStateOf_(context, texts);
  };
  const edited = {};
  live.forEach(function (e) { edited[e.key] = e; });
  newChatViolations_(before, trial(live)).forEach(function (v) {
    const hard = v.severity === RULE_LEVELS.HARD;
    const text = chatViolationText_(state, v, edited);
    ownersOfChatViolation_(v, live, edited, before, trial).forEach(function (e) {
      if (hard) sim.refuse(e.row, CHAT_STATUS.BAD, CHAT_HARD_RULE_PREFIX_TEXT + text + '。' + CHAT_USE_UI_FOR_RULE_TEXT);
      else e.row.tips.push(text + '（規則：' + (CHAT_RULE_LEVEL_TEXT[v.severity] || CHAT_RULE_LEVEL_TEXT.SOFT) + '）');
    });
  });
  if (getQuarterStage_(state.quarterId) === QUARTER_STAGE.OFFICIAL_SENT) {
    live.filter(function (e) { return !sim.refused[e.row.key]; }).slice(0, 1).forEach(function (e) {
      e.row.tips.push(CHAT_OFFICIAL_SENT_TIP_TEXT);
    });
  }
  live.forEach(function (e) {
    const tips = e.row.tips.filter(function (t, i, all) { return all.indexOf(t) === i; });
    if (tips.length > 0 && sim.verdict[e.row.key]) sim.verdict[e.row.key].reason += '。提示：' + tips.join('；');
  });
  return live.map(function (e) {
    return { key: e.key, serviceDate: e.serviceDate, postId: e.postId, slotIndex: e.slotIndex, was: e.was, text: e.text };
  });
}

/**
 * 一項新的違反由哪幾行造成：就在那一格 ⇒ 那一行；否則逐行撤回，撤回之後違反消失的就是；
 * 仍然分不出（幾行一起才造成）⇒ 全部行都算，不可以當作沒有人造成。
 */
function ownersOfChatViolation_(v, edits, edited, before, trial) {
  const here = edited[cellKey_(v.serviceDate, v.postId, v.slotIndex)];
  if (here) return [here];
  if (edits.length === 1) return edits;
  const key = baseViolationKey_(v);
  const alone = edits.filter(function (e) {
    return !newChatViolations_(before, trial(edits.filter(function (x) { return x !== e; }))).some(function (x) { return baseViolationKey_(x) === key; });
  });
  return alone.length > 0 ? alone : edits;
}

/** 「改職事表」的核對（`simulateChatRows_()` 的最後一步，所以看得到同一批名單、不能服侍的改動）。 */
function simulateChatRoster_(sim, rows) {
  const state = sim.state;
  sim.payload.roster = { versionNo: state.versionNo, cells: [] };
  sim.after.filled = Object.assign({}, state.filled);
  if (rows.length === 0) return;
  sim.payload.roster.cells = judgeChatEdits_(state, rows, chatRosterContext_(state, sim.payload, sim.after), sim);
  sim.payload.roster.cells.forEach(function (c) {
    const post = state.posts.filter(function (p) { return p.postId === c.postId; })[0];
    if (c.text || post.slotCount === 1) sim.after.filled[c.serviceDate + '|' + c.postId] = c.text !== '';
  });
}

/**
 * 寫入最新一版職事表工作表。寫入前再核對版本號及每一格現時的內容，有任何一格不同就一格都不寫。
 * @param {string} quarterId 季度 ID
 * @param {{versionNo: number, cells: Object[]}} payload `simulateChatRoster_()` 的 payload.roster
 * @returns {{ok: boolean, message: (string|undefined)}}
 */
function writeChatRosterCells_(quarterId, payload) {
  const latest = findLatestVersionNo_(quarterId);
  if (latest !== payload.versionNo) return { ok: false, message: '職事表已經有第 ' + latest + ' 版，核對時是第 ' + payload.versionNo + ' 版；請重新核對' };
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const sheetName = buildRosterSheetName_(quarterId, latest);
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return { ok: false, message: '找不到工作表「' + sheetName + '」' };
  const keys = sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const rowOfDate = {};
  sheet.getRange(3, 1, Math.max(1, sheet.getLastRow() - 2), 1).getValues().forEach(function (r, i) { rowOfDate[toDateString_(r[0], timezone)] = 3 + i; });
  const targets = payload.cells.map(function (c) {
    const col = keys.indexOf(c.postId + '#' + c.slotIndex);
    return { cell: c, range: col === -1 || !rowOfDate[c.serviceDate] ? null : sheet.getRange(rowOfDate[c.serviceDate], col + 1) };
  });
  const moved = targets.filter(function (t) { return !t.range || String(t.range.getValue() || '').trim() !== t.cell.was; });
  if (moved.length > 0) {
    return { ok: false, message: '核對之後，職事表有 ' + moved.length + ' 格被改過（'
      + moved.map(function (t) { return sameDayHumanDate_(t.cell.serviceDate); }).filter(function (d, i, all) { return all.indexOf(d) === i; }).join('、') + '），一格都沒有寫入；請重新核對' };
  }
  writeToPossiblyProtectedGridSheet_(sheet, function () {
    targets.forEach(function (t) { t.range.setValue(sheetSafeText_(t.cell.text)); });
  });
  payload.cells.forEach(function (c) {
    writeAuditLog_({ action: 'CHAT_EDIT_ROSTER_CELL', targetSheet: sheetName, targetKey: quarterId + '|v' + latest + '|' + c.key,
      oldValue: c.was, newValue: c.text, source: 'writeChatRosterCells_', notes: '只寫入職事表工作表，和人手在試算表修改相同；按〔儲存〕才成為新一版' });
  });
  return { ok: true };
}

/** 職事表工作表的每一格（執行前後比較用；形狀同 `snapshotChatSheet_()`）。**只讀。** */
function snapshotChatRoster_(quarterId, versionNo, timezone) {
  const out = {};
  const texts = readGridTextFromSheet_(buildRosterSheetName_(quarterId, versionNo), timezone);
  Object.keys(texts).forEach(function (key) {
    const p = key.split('|');
    out[key] = { ServiceDate: p[0], PostID: p[1], SlotIndex: p[2], Text: texts[key] };
  });
  return out;
}
