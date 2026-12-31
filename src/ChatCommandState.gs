/**
 * 第一百二十三輪批次 EC 組：〔複製現況〕——給 AI 看的現況資料（純文字）。**只讀。**
 *
 * 每項一行，欄與欄之間用「｜」分隔，各部分標題用【　】。AI 靠它知道現時的名單、日期、職事表，才寫得出正確的指令。
 *
 * ⚠️ 不可以包括：電郵、電話、個人連結、token、試算表或資料夾編號、不能服侍的原因、人員編號。
 *   做法有兩重：各部分只取姓名、崗位、日期；最後再由 `scrubChatText_()` 清走任何漏網的電郵、網址及長編號
 *   （合堂名稱、別人寫的文字可能含有這些東西）。
 *
 * ⚠️ 各項狀態用介面同一個來源計算，不可以另寫一套——否則 AI 看到的和同工看到的會不同。
 */

const CHAT_RULE_LEVEL_TEXT = { HARD: '一定遵守', SEMI_HARD: '除非人手不足，否則遵守', SOFT: '盡量' };

/** 只列最近多少批指令。 */
const CHAT_STATE_RECENT_BATCHES = 5;

/**
 * 〔複製現況〕的文字。**只讀。**
 * @param {string} quarterId 介面現時選擇的季度
 * @returns {{text: string, length: number}}
 */
function apiGetChatSituation(quarterId) {
  assertWebAppRequestAllowed_('apiGetChatSituation');
  beginSheetReadMemo_();
  try {
    const text = buildChatSituation_(String(quarterId || '').trim());
    return { text: text, length: text.length };
  } finally {
    endSheetReadMemo_();
  }
}

/**
 * 全部部分合成一段文字。某一部分讀不到就照實寫明，不可以當作沒有。
 * @param {{withoutRules: boolean}=} options withoutRules＝不包括【規則】（「職事表現況」文件有幾季，規則只寫一次）
 */
function buildChatSituation_(quarterId, options) {
  const state = readChatState_(quarterId);
  const cells = readChatRosterCells_(state);
  const part = function (title, fn) {
    let lines;
    try { lines = fn(); } catch (err) {
      log_('WARN', '〔複製現況〕' + title + '讀不到：' + err.message);
      lines = ['（這一部分暫時讀不到，請在幹事介面查看）'];
    }
    return ['【' + title + '】'].concat(lines.length ? lines : ['（沒有）']).join('\n');
  };
  return scrubChatText_([
    part('現況', function () { return listChatStatusLines_(state, cells); }),
    part('指令', function () { return listChatBatchLines_(state); }),
    part('現時職事表', function () { return listChatRosterLines_(state, cells); }),
    part('每人事奉', function () { return listChatPersonLines_(state, cells); }),
    part('候補', function () { return listChatStandbyLines_(state); }),
    part('參考資料', function () { return listChatReferenceLines_(state); }),
    part('現時資料', function () { return listChatDataLines_(state); })
  ].concat(options && options.withoutRules ? [] : [part('規則', function () { return listChatRuleLines_(state.timezone); })]).join('\n\n'));
}

/** 清走不可以交給 AI 的東西：電郵、網址、長編號（試算表、資料夾、token）、電話。**純函式。** */
function scrubChatText_(text) {
  const hidden = '（已略去）';
  return String(text).replace(/https?:\/\/[^\s｜、）]+/gi, hidden).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, hidden)
    .replace(/[A-Za-z0-9_-]{25,}/g, hidden)
    .replace(/(^|[^A-Za-z0-9-])(\+\d[\d -]{6,}\d|0\d{1,2}[ -]?\d{3}[ -]?\d{3,5})(?![\d-])/g, '$1' + hidden);
}

/**
 * 職事表現時的每一格：最新一版，加上試算表上未儲存的改動（「改職事表」核對「原本」時看的就是這些）。未有版本 ⇒ 空白。**只讀。**
 * @returns {Object[]} unsaved＝和最新一版不同、未儲存
 */
function readChatRosterCells_(state) {
  const cells = readChatSavedCells_(state);
  if (cells.length === 0) return cells;
  const context = chatPlainContext_(state);
  const saved = {};
  readVersionAssignmentsForGrid_(state.quarterId, state.versionNo).forEach(function (a) {
    saved[cellKey_(a.serviceDate, a.postId, a.slotIndex)] = String(renderExpectedGridText_(a, a.postId, a.serviceDate, context.gridRender) || '').trim();
  });
  const now = {};
  chatRosterStateOf_(context, {}).resolved.state.forEach(function (s) { now[cellKey_(s.serviceDate, s.postId, s.slotIndex)] = s; });
  cells.forEach(function (c) {
    const key = cellKey_(c.serviceDate, c.postId, c.slotIndex);
    if (context.gridValues[key] === undefined || context.gridValues[key] === saved[key] || !now[key]) return;
    c.unsaved = true;
    c.personId = now[key].personId || '';
    c.text = c.personId ? (state.nameIndex[c.personId] || c.personId) : (String(now[key].freeText || '').trim() || '（未填）');
  });
  return cells;
}

/** 最新一版（已儲存）每一格。**只讀。** */
function readChatSavedCells_(state) {
  if (state.versionNo < 0) return [];
  const C = COLUMNS.ROSTER_ASSIGNMENTS;
  return readSheet_(SHEETS.ROSTER_ASSIGNMENTS).filter(function (row) {
    return row[C.QUARTER_ID] === state.quarterId && Number(row[C.VERSION_NO]) === state.versionNo;
  }).map(function (row) {
    const cell = { serviceDate: toDateString_(row[C.SERVICE_DATE], state.timezone), postId: String(row[C.POST_ID] || '').trim(), slotIndex: Number(row[C.SLOT_INDEX]) || 1,
      personId: String(row[C.PERSON_ID] || '').trim(), personName: row[C.PERSON_NAME_SNAPSHOT] || '',
      assignSource: row[C.ASSIGN_SOURCE], ruleFlags: splitList_(row[C.RULE_FLAGS]) };
    const kind = classifyGridCell_(cell);
    cell.text = kind === GRID_CELL_CLASS.ASSIGNED ? (state.nameIndex[cell.personId] || String(cell.personName).trim())
      : (kind === GRID_CELL_CLASS.STRUCTURAL_NA || kind === GRID_CELL_CLASS.SPECIAL_SKIP ? '（留空）' : '（未填）');
    return cell;
  }).sort(function (a, b) { return a.slotIndex - b.slotIndex; });
}

/** 【現況】 */
function listChatStatusLines_(state, cells) {
  const q = state.quarterId;
  const tz = state.timezone;
  const dash = buildDashboardPartA_(q);
  const mark = function (ok) { return ok ? '✅' : '⬜'; };
  const out = ['更新時間｜' + nowTimestamp_(),
    '模式｜' + (getConfig_(CONFIG_KEYS.DRY_RUN, true) !== false ? '測試模式（不會真正寄出電郵）' : '正式模式')];

  const quarters = listQuarterRowsForSelect_(tz).filter(function (x) { return x.quarterId; })
    .sort(function (a, b) { return a.startDate < b.startDate ? -1 : 1; });
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const at = quarters.map(function (x) { return x.quarterId; }).indexOf(q);
  // 最近一季＝已經開始的季度之中最後一季
  const recent = quarters.filter(function (x) { return x.startDate && x.startDate <= today; }).pop();
  const wanted = [recent, quarters[at], quarters[at + 1]].filter(Boolean);
  wanted.filter(function (x, i) { return wanted.indexOf(x) === i; }).forEach(function (x) {
    const has = x.latestVersionNo >= 0;
    const p = readDashboardPrelude_(x.quarterId);
    out.push('季度｜' + x.quarterId + '（' + x.label + '）｜' + buildDashboardStatusText_(p.stage, has, p.generateOnText,
      readDashboardStatusExtras_(x.quarterId, x.latestVersionNo, p.stage, has)).replace(/\s*\n\s*/g, '；')
      + (has ? '｜最新是第 ' + x.latestVersionNo + ' 版' : '｜未生成') + (x.quarterId === q ? '｜介面現時選擇' : ''));
  });

  const pre = dash.preQuarter || {};
  const undone = (pre.items || []).filter(function (i) { return i.count > 0; }).map(function (i) {
    return i.label + ' ' + i.count + (!pre.generated && i.phase === PRE_QUARTER_PHASE.AFTER ? '（生成之後才填）' : '');
  });
  out.push('第 0 步 開季前準備｜' + (pre.undoneItemCount === -1 ? '暫時查不到' : mark(pre.undoneItemCount === 0)
    + (undone.length ? '｜' + undone.join('、') : '')));
  const hasVersion = state.versionNo >= 0;
  const save = (dash.buttons || {}).save || {};
  const noEmail = hasVersion ? listPeopleNeedingPaper_(q, state.versionNo).map(function (p) { return p.nameTC; })
    : readPeople_().filter(function (row) { return !effectivePersonEmail_(row); }).map(function (row) { return String(row[COLUMNS.NAME_MAPPING.NAME_TC] || '').trim(); });
  out.push('第 1 步 生成職事表｜' + mark(hasVersion));
  out.push('第 2 步 檢查、調整、儲存｜' + mark(hasVersion && !save.hasWork) + (hasVersion ? '｜' + (save.hasWork ? '職事表有未儲存的改動' : '沒有未儲存的改動') : ''));
  out.push('第 3 步 寄出職事表｜' + mark(dash.officialSentOnce) + '｜' + (dash.officialSentOnce ? '已正式發出' : '未正式發出'));
  out.push('第 4 步 紙本｜' + (hasVersion ? mark(noEmail.length === 0) + '｜' + noEmail.length + ' 位要紙本' : '⬜'));

  if (hasVersion) {
    // 第一百三十一輪批次 MC 組：排不到人的格由已儲存的一版計算。有未儲存的改動，就寫明是哪一版，並另外列出連改動計算未有人的格（和「檢查我的改動」同一支函式）
    const title = '排不到人的格' + (save.hasWork ? '（已儲存的第 ' + state.versionNo + ' 版）' : '');
    const follow = readRosterFollowUpSafe_(q, state.versionNo);
    if (follow.error) out.push(title + '｜暫時查不到');
    else if ((follow.gaps || []).length === 0) out.push(title + '｜沒有');
    else follow.gaps.forEach(function (g) { out.push(title + '｜' + g.label.replace('　', ' ') + '｜' + g.reason); });
    if (save.hasWork) out.push.apply(out, listChatUnsavedBlankLines_(state));
  }
  const roles = chatLiveBatchRows_(state, state.roleSpec, state.roleRows).filter(function (v) { return chatOverlapsQuarter_(state, v); });
  Object.keys(ROLE_LABELS_TC).forEach(function (code) {
    const names = roles.filter(function (v) { return v.roleCode === code; }).map(function (v) { return state.nameIndex[v.personId]; }).filter(Boolean);
    out.push(ROLE_LABELS_TC[code] + '｜' + (names.filter(function (n, i) { return names.indexOf(n) === i; }).join('、') || '（沒有）'));
  });
  out.push('沒有電郵的人' + (hasVersion ? '（這一季有事奉的）' : '') + '｜' + (noEmail.join('、') || '（沒有）'));
  const admin = String(getConfig_(CONFIG_KEYS.SCRIPT_ACCOUNT_EMAIL, '') || '').trim().toLowerCase();
  const admins = readPeople_().filter(function (row) { return admin && effectivePersonEmail_(row).toLowerCase() === admin; })
    .map(function (row) { return String(row[COLUMNS.NAME_MAPPING.NAME_TC] || '').trim(); });
  out.push('系統管理員｜' + (admins.join('、') || '（系統帳戶不屬於人員名單上任何一位；需要找系統管理員時，請問負責職事表的同工）'));
  return out;
}

/** 連未儲存的改動計算，仍未有人的格，每格一行。**只讀。** */
function listChatUnsavedBlankLines_(state) {
  const title = '未有人的格（連未儲存的改動）｜';
  try {
    const st = chatRosterStateOf_(chatPlainContext_(state), {});
    const names = {};
    st.context.posts.forEach(function (p) { names[p.postId] = p.postNameTC; });
    const blanks = listGenuineBlankCells_(st.resolved.state, st.context);
    return blanks.length === 0 ? [title + '沒有']
      : blanks.map(function (b) { return title + chatFlowCellName_({ serviceDate: b.serviceDate, postNameTC: names[b.postId] || b.postId, slotIndex: b.slotIndex }); });
  } catch (err) {
    log_('WARN', '現況：查不到未儲存的改動之中未有人的格：' + err.message);
    return [title + '暫時查不到'];
  }
}

/** 身分、暫時不做的一行是否和這一季有重疊。**純函式。** */
function chatOverlapsQuarter_(state, v) {
  return (!v.effectiveFrom || v.effectiveFrom <= state.end) && (!v.effectiveTo || v.effectiveTo >= state.start);
}

/** 【指令】最近幾批：每行狀態；只詳細列出不合格、有矛盾及未完成的行。 */
function listChatBatchLines_(state) {
  const all = Object.keys(state.executed).map(function (id) { return state.executed[id]; });
  const quiet = [CHAT_LOG_STATUS.DONE, CHAT_STATUS_TEXT.SAME, CHAT_STATUS_TEXT.ANSWER];
  const out = [];
  all.slice(-CHAT_STATE_RECENT_BATCHES).reverse().forEach(function (b) {
    const by = {};
    b.rows.forEach(function (r) { (by[r.status] = by[r.status] || []).push(r.no); });
    out.push(b.id + '｜' + b.executedAt + '｜' + Object.keys(by).map(function (s) { return s + '：第 ' + by[s].join('、') + ' 行'; }).join('；'));
    b.rows.filter(function (r) { return quiet.indexOf(r.status) === -1; }).forEach(function (r) {
      out.push(b.id + ' 第 ' + r.no + ' 行｜' + r.status + '｜' + r.action + (r.nameTC ? '｜' + r.nameTC : '') + '｜' + describeChatConfirmReply_(state.quarterId, r, state.timezone));
    });
  });
  if (all.length > 0) out.push('這一季已用過的批次編號｜' + all.map(function (b) { return b.id; }).join('、') + '（新的一批要用另一個編號）');
  return out;
}

/**
 * 等候確認的一行，寫入「現況」的說明。**只讀。**
 * 現況是給 AI 讀的，所以**永遠不可以列出確認碼**：實測 AI 會自己讀出來填上，確認就沒有意義。確認碼只在執行結果畫面和結果電郵出現。
 * 仍然有效 ⇒ 寫明到幾時；已用過、過期或被新的取代 ⇒ 寫明已失效。其他回覆照原文第一行。
 */
function describeChatConfirmReply_(quarterId, r, timezone) {
  const first = String(r.reply).split('\n')[0];
  const m = /。確認碼是 (\d{4})（30 分鐘內有效）/.exec(first);
  if (!m) return first;
  const pending = readChatConfirm_(quarterId, r.action);
  if (!pending || pending.code !== m[1]) return first.slice(0, m.index) + '。（這個確認碼已經失效；仍然要做，就由第一步再做一次）';
  return first.slice(0, m.index) + '。確認碼在結果電郵（或執行結果畫面）內，有效至 ' + Utilities.formatDate(new Date(pending.expiresAt), timezone, 'yyyy-MM-dd HH:mm')
    + '；要由使用者看過影響之後親自說出，AI 不可以猜，亦不可以代填';
}

/** 【現時職事表】每個主日一行。onlyFilled＝只寫 cells 有的崗位。 */
function listChatRosterLines_(state, cells, onlyFilled) {
  if (state.versionNo < 0) return ['未生成'];
  const unsaved = cells.filter(function (c) { return c.unsaved; }).length;
  return (unsaved ? ['註｜有 ' + unsaved + ' 格改動未儲存，下面已經包括'] : []).concat(state.dates.map(function (d) {
    return d + '｜' + state.posts.map(function (p) {
      const here = cells.filter(function (c) { return c.serviceDate === d && c.postId === p.postId; }).map(function (c) { return c.text; });
      const blank = here.length > 1 && here.every(function (t) { return t === '（留空）'; });   // 例如不是聖餐主日的聖餐襄禮：只寫一次
      return here.length || !onlyFilled ? p.postNameTC + '=' + (blank ? here[0] : (here.length ? here.join('／') : '（未填）')) : '';
    }).filter(Boolean).join('｜');
  }));
}

/** 【每人事奉】一人一行：月-日及崗位。 */
function listChatPersonLines_(state, cells) {
  if (state.versionNo < 0) return ['未生成'];
  const by = {};
  cells.slice().sort(function (a, b) { return a.serviceDate < b.serviceDate ? -1 : (a.serviceDate > b.serviceDate ? 1 : 0); }).forEach(function (c) {
    if (c.text.charAt(0) === '（') return;
    (by[c.text] = by[c.text] || []).push(c.serviceDate.slice(5) + ' ' + chatPostNames_(state, [c.postId]).slice(1, -1));
  });
  return groupChatDayLines_(Object.keys(by).sort().map(function (name) { return name + '｜' + by[name].join('、'); }), 1);
}

/**
 * 「姓名｜日期 內容、日期 內容……」改寫成「姓名｜日期、日期 內容；日期 內容」：內容相同的日期寫在一起，同一年的只在第一個日期寫年份。**純函式。**
 * 現況要短：教會帳戶的 AI 每個對話只記得約 32,000 token，現況太長，就會忘記使用者說過的話，甚至不回答。
 * @param {number} column 日期在第幾欄（由 0 開始）；沒有這一欄的行照原文
 */
function groupChatDayLines_(lines, column) {
  return lines.map(function (line) {
    const cols = line.split('｜');
    if (cols[column] === undefined) return line;
    const order = [];
    const by = {};
    cols[column].split('、').forEach(function (item) {
      const at = item.indexOf(' ');
      const what = at === -1 ? '' : item.slice(at + 1);
      if (!by[what]) { by[what] = []; order.push(what); }
      by[what].push(at === -1 ? item : item.slice(0, at));
    });
    cols[column] = order.map(function (what) {
      const days = by[what].map(function (d, i) { return i > 0 && d.length === 10 && d.slice(0, 5) === by[what][i - 1].slice(0, 5) ? d.slice(5) : d; });
      return days.join('、') + (what ? ' ' + what : '');
    }).join('；');
    return cols.join('｜');
  });
}

/** 【參考資料】寫指令時要用的正確寫法。 */
function listChatReferenceLines_(state) {
  const first = {};
  state.dates.forEach(function (d) { first[d.slice(0, 7)] = first[d.slice(0, 7)] || d; });
  const A = CHAT_ACTION;
  return ['人員（中文名 英文名）｜' + state.people.map(function (p) { return p.nameTC + (p.nameEN ? ' ' + p.nameEN : ''); }).join('、'),
    '崗位｜' + state.posts.map(function (p) { return p.postNameTC; }).join('、'),
    '只在名單使用的組別｜' + (state.listPosts.filter(function (p) { return !state.posts.some(function (x) { return x.postId === p.postId; }); })
      .map(function (p) { return p.postNameTC; }).join('、') || '（沒有）'),
    '可以預先安排的崗位｜' + (state.preAssignPosts.map(function (p) { return p.postNameTC; }).join('、') || '（沒有）'),
    '合堂的種類｜' + state.combinedKinds.map(function (k) { return k.label; }).join('、'),
    '排表偏好的內容｜' + PERSON_POST_WEIGHT_CHOICES.map(function (c) { return c.label; }).join('、'),
    '主日｜' + state.dates.map(function (d) {
      const kind = state.combined[d] && state.combined[d].kind;
      return d + (readChatCommunion_(state, d) ? '（聖餐）' : '') + (kind ? '（' + describeCombinedService_(state.combined[d]) + '）' : '');
    }).join('、'),
    '可用的動作｜' + Object.keys(A).map(function (k) { return A[k]; }).join('、')];
}

/** 這一日是不是聖餐主日（每月第一個主日，和生成時同一欄）。 */
function readChatCommunion_(state, date) {
  if (!state.communion) {
    state.communion = {};
    readServiceDatesNormalized_(state.quarterId, state.timezone).forEach(function (d) { state.communion[d.serviceDate] = !!d.isFirstSundayOfMonth; });
  }
  return state.communion[date];
}

/** 每個崗位的名單；堂委、執事整個身分都可以做的，寫身分。 */
function listChatListLines_(state, wantPost) {
  const rolesByPost = state.eligibility.rolesByPost || {};
  return state.listPosts.filter(function (p) { return wantPost(p.postId); }).map(function (p) {
    const names = (rolesByPost[p.postId] || []).map(function (c) { return ROLE_LABELS_TC[c] || c; })
      .concat((state.eligibility.byPost[p.postId] || []).map(function (id) { return state.nameIndex[id] || ''; }).filter(Boolean));
    return '名單｜' + p.postNameTC + '｜' + (names.join('、') || '（沒有）');
  });
}

/**
 * 不能服侍：一人一行，不寫原因。
 * @param {function(string, string, ?string[]): boolean} want (人員, 主日, 崗位；null＝全部崗位)
 */
function listChatUnavailableLines_(state, want) {
  const cells = buildUnavailableGridCells_(state.dates, state.unavailable);
  const posts = buildUnavailableGridPosts_(state.dates, state.unavailable);
  return groupChatDayLines_(Object.keys(cells).filter(function (id) { return state.nameIndex[id]; }).map(function (id) {
    const days = Object.keys(cells[id]).sort().map(function (d) {
      const some = cells[id][d] === 'ALL' ? null : (posts[id] || {})[d] || null;
      if (!want(id, d, some)) return '';
      return d + (some ? ' ' + some.map(function (p) { return chatPostNames_(state, [p]).slice(1, -1); }).join('／') : ' 全部');
    }).filter(Boolean);
    return days.length ? state.nameIndex[id] + '｜' + days.join('、') : '';
  }).filter(Boolean), 1);
}

/** 【現時資料】指令可以改動的全部資料。不能服侍、暫時不做、偏好都不寫原因。 */
function listChatDataLines_(state) {
  const nameOf = function (id) { return state.nameIndex[id] || ''; };
  const none = function (list) { return list.length ? list.join('、') : '（沒有）'; };
  const out = listChatListLines_(state, function () { return true; });
  const when = function (v) { return (v.effectiveFrom || '一直以來') + '至' + (v.effectiveTo || '沒有結束日'); };
  const rows = function (label, list, textOf) {
    if (list.length === 0) { out.push(label + '｜（沒有）'); return; }
    list.forEach(function (x) { out.push(label + '｜' + textOf(x)); });
  };
  rows('身分', chatLiveBatchRows_(state, state.roleSpec, state.roleRows).filter(function (v) { return nameOf(v.personId) && chatOverlapsQuarter_(state, v); }), function (v) {
    return nameOf(v.personId) + '｜' + (ROLE_LABELS_TC[v.roleCode] || v.roleCode) + '｜' + when(v);
  });
  rows('不能服侍', listChatUnavailableLines_(state, function () { return true; }), function (line) { return line; });
  rows('暫時不做', chatLiveBatchRows_(state, state.exclusionSpec, state.exclusionRows).filter(function (v) { return nameOf(v.personId) && chatOverlapsQuarter_(state, v); }), function (v) {
    return nameOf(v.personId) + '｜' + chatPostNames_(state, [v.postId]).slice(1, -1) + '｜' + when(v);
  });
  rows('預先安排', Object.keys(state.preAssign).sort().map(function (k) { return state.preAssign[k]; }), function (c) {
    return c.serviceDate + '｜' + chatPostNames_(state, [c.postId]).slice(1, -1) + '｜' + (nameOf(c.personId) || c.freeText);
  });
  out.push('詩班獻詩｜' + none(state.dates.filter(function (d) { return state.choir[d]; })));
  out.push('合堂主日｜' + none(state.dates.filter(function (d) { return state.combined[d] && state.combined[d].kind; }).map(function (d) {
    return d + ' ' + describeCombinedService_(state.combined[d]);
  })));
  const byPair = {};
  state.weightRows.filter(function (r) { return r.active && nameOf(r.personId); }).forEach(function (r) {
    (byPair[r.personId + '|' + r.postId] = byPair[r.personId + '|' + r.postId] || []).push(r);
  });
  rows('排表偏好', Object.keys(byPair).map(function (k) { return pickEffectiveWeightRow_(byPair[k], state.start); })
    .filter(function (r) { return r && hasWeightPreference_(r); }), function (r) {
    return nameOf(r.personId) + '｜' + chatPostNames_(state, [r.postId]).slice(1, -1) + '｜' + chatWeightText_(r);
  });
  return out;
}

/** 排表偏好寫成指令「內容」用的選項；畫面沒有的舊數值照實寫次數。**純函式。** */
function chatWeightText_(w) {
  const hit = PERSON_POST_WEIGHT_CHOICES.filter(function (c) { return isSameWeightSetting_(c, w); })[0];
  return hit ? hit.label : describeWeightPreference_(w);
}

/** 【規則】由規則審閱表的資料產生，不另外人手維護。 */
function listChatRuleLines_(timezone) {
  const weeks = resolveRuleReviewWeeks_(timezone);
  const built = buildRuleReviewSheetRows_(readSheet_(SHEETS.RULE_SETTINGS), weeks ? weeks.weeks : null, buildRuleReviewContext_());
  return built.meta.filter(Boolean).map(function (m) {
    return CHAT_RULE_LEVEL_TEXT[m.level] + '｜' + String(m.ruleText).replace(/\s*\n\s*/g, ' ') + '｜' + String(m.currentText || '').replace(/\s*\n\s*/g, '；');
  });
}
