/**
 * 第一百二十五輪批次 GA 組：〔貼上指令〕寄出職事表及發佈公開連結。
 *
 * ── 全部呼叫介面現有的流程 ─────────────────────────────────────────
 *   收件人、附件、前置檢查、寄出：和第 3 步各個按鈕同一批函式（`WebAppSendPlan.gs`、`WebAppFlow.gs`）。
 *   這裏只負責把確認窗的內容寫成文字，以及按次序呼叫。`DRY_RUN`、轉寄設定的行為完全不變。
 *
 * ── 一定要兩步 ────────────────────────────────────────────────────
 *   第一次只回覆版本、收件人、寄不到的人、附件、是否測試模式及確認碼；第二次寫確認碼才寄出。
 *   確認碼連同版本、收件人（包括電郵）、附件一起核對，任何一項有改變就失效。
 *
 * ── 分段 ──────────────────────────────────────────────────────────
 *   寄出不在〔執行〕那一次呼叫裏做（單次執行有六分鐘上限），改為登記一項工作，由 `ChatJob.gs` 逐段做。
 */

/** 指令動作 → 第 3 步哪一個按鈕。 */
function chatSendModes_() {
  const A = CHAT_ACTION;
  const out = {};
  out[A.SEND_COMMITTEE] = SEND_MODE.COMMITTEE;
  out[A.SEND_ALL] = SEND_MODE.ALL;
  out[A.SEND_CHANGED] = SEND_MODE.CHANGED;
  out[A.SEND_PICK] = SEND_MODE.PICK;
  return out;
}

const CHAT_SEND_KIND_TEXT = { REVIEW: '審閱本', OFFICIAL: '正式發出', RESEND: '改動後重發' };

/** 「寄給指定的人」寫了哪些姓名；其他寄出動作不可以寫姓名。回傳 {names} 或 {error}。**純函式。** */
function readChatSendNames_(action, text) {
  const names = normalizeIdInput_(text).split(/[、,;；，]/).map(function (x) { return x.trim(); }).filter(Boolean);
  if (action !== CHAT_ACTION.SEND_PICK) {
    return names.length ? { error: '「' + action + '」的收件人由系統計算，不用寫姓名；只寄給某幾個人，請用「' + CHAT_ACTION.SEND_PICK + '｜' + CHAT_FIELDS.NAME + '=' + names.join('、') + '」' } : { names: null };
  }
  if (names.length === 0) return { error: '沒有寫明寄給誰；要寫「姓名=甲、乙」' };
  if (names.some(function (n) { return n.indexOf('@') !== -1; })) return { error: '收件人只可以寫姓名，不可以寫電郵地址' };
  return { names: names };
}

/**
 * 一個寄出動作的影響：版本、收件人、寄不到的人、附件、提示。前置檢查和按鈕相同。**只讀。**
 * @param {Object} state 現有資料
 * @param {string} action 指令動作
 * @param {?string[]} names 「寄給指定的人」的姓名
 * @returns {Object} {bad, lines}／{same, lines}／{what, lines, secret, data}；secret＝只用來計算確認碼的摘要，data＝寄出時要用的選項
 */
function describeChatSend_(state, action, names) {
  const q = state.quarterId;
  const mode = chatSendModes_()[action];
  const dash = buildDashboardState_(q);
  const kind = resolveSendKindByMode_(dash.buttons, dash)[mode];
  if (kind === SEND_KIND.NONE) return { bad: '現在不可以寄出：' + chatSendBlockedReason_(mode, dash) };
  const pending = describePendingSendBatch_(q);
  if (pending) return { bad: '上一次寄出還未完成（' + pending.quarterId + ' 第 ' + pending.versionNo + ' 版，還有 ' + pending.remaining + ' 位未寄）；請先在幹事介面按狀態卡的〔繼續寄出〕或〔不再繼續這一批〕' };

  const to = readChatRecipients_(state, mode, kind, names);
  if (to.bad) return to;
  const noEmailChanged = (to.noEmailChanged || []).map(function (p) {
    return '安排有改動但沒有電郵，請另外通知｜' + p.nameTC + '｜原本：' + (p.previousSummary || '（沒有記錄）') + '／現在：' + (p.currentSummary || '這一季沒有安排');
  });
  if (to.noChanges) return { same: '和上一次寄出的版本比較，' + (noEmailChanged.length ? '有電郵的人的安排都沒有改過' : '沒有人的安排改過') + '，不用寄', lines: noEmailChanged };
  const missingLine = to.noEmailNames.length ? ['沒有電郵，寄不到｜' + to.noEmailNames.join('、') + '（' + to.noEmailNames.length + ' 位，要印紙本）'] : [];
  if (to.pickedKeys.length + to.extraEmails.length === 0) return { bad: '名單上沒有一位有電郵，寄不出', lines: missingLine };

  const defaults = buildSendOptionDefaultsByKind_()[kind] || {};
  // 和寄出窗按〔寄出〕時傳入的選項相同（附件、日曆檔用這一種寄出的預設值）
  const options = { allowUnsaved: false, recipientScope: SEND_RECIPIENT_SCOPE.PICK, sendMode: mode, attachType: defaults.attachType || ATTACH_TYPE.NONE,
    includeIcs: !!defaults.includeIcs, pickedKeys: to.pickedKeys, extraEmails: to.extraEmails };
  const seen = previewChatSend_(q, state.versionNo, kind, options);
  if (seen.bad || seen.same) return Object.assign({ lines: missingLine }, seen);

  const p = seen.preview;
  const dry = getConfig_(CONFIG_KEYS.DRY_RUN, true) !== false;
  const redirect = String(dash.mailRedirectBadge || '');
  return {
    what: '寄出第 ' + p.versionNo + ' 版（' + CHAT_SEND_KIND_TEXT[kind] + '）給 ' + p.recipientCount + ' 位。'
      + (dry ? '現時是測試模式：不會真的寄出，只會記錄一次' : '現時不是測試模式：會真的寄出電郵，不可以收回')
      + (redirect ? '。全部信件會轉寄到設定的另一個信箱，收件人本人不會收到' : ''),
    lines: ['版本｜第 ' + p.versionNo + ' 版', '收件人（' + p.recipientCount + ' 位）｜' + to.names.join('、')].concat(missingLine, noEmailChanged,
      [p.contents.attachLine.replace('：', '｜'), p.contents.icsLine.replace('：', '｜')], describeChatSendNotes_(state, kind, p, to)),
    secret: [p.versionNo, kind, options, dry, redirect, to.emails],
    data: { type: CHAT_JOB_TYPE.SEND, kind: kind, versionNo: p.versionNo, options: options }
  };
}

/** 按鈕不可以按的原因（和按鈕旁邊的說明同一個來源）。**純函式。** */
function chatSendBlockedReason_(mode, dash) {
  const b = dash.buttons || {};
  if (dash.unsaved && dash.unsaved.hasAny) return buildUnsavedBlockHint_(dash.unsaved);
  const key = { COMMITTEE: 'review', ALL: 'official', CHANGED: 'resend', PICK: 'review' }[mode];
  return (b[key] && b[key].disabledReason) || '請按〔重新整理〕看最新狀態';
}

/** 收件人：交給按鈕用的同一支函式計算。回傳 {pickedKeys, extraEmails, names, emails, noEmailNames…} 或 {bad}。**只讀。** */
function readChatRecipients_(state, mode, kind, names) {
  const q = state.quarterId;
  if (mode === SEND_MODE.PICK) return readChatPickedRecipients_(state, kind, names);
  const r = mode === SEND_MODE.COMMITTEE ? apiGetSendCommitteeRecipients(q)
    : (mode === SEND_MODE.ALL ? apiGetSendAllRecipients(q, kind) : apiGetSendChangedRecipients(q));
  if (!r.ok) return { bad: chatOneLine_(r.message) };
  const pool = r.items || buildSendPoolSnapshot_(q, kind).pool;
  return chatRecipientsOf_(pool, r.pickedKeys, r.extraEmails || [], { noEmailNames: r.noEmailNames || [], noChanges: r.noChanges === true,
    noEmailChanged: r.noEmailChanged || [], notReceivedCount: r.notReceivedCount || 0 });
}

/** 選中的收件人 → 姓名及電郵（電郵只用來計算摘要，不可以寫出）。**純函式。** */
function chatRecipientsOf_(pool, keys, extraEmails, more) {
  const by = {};
  pool.forEach(function (item) { by[item.key] = item; });
  const shown = function (item) { return String((item && item.displayName) || '').indexOf('@') === -1 && item && item.displayName ? item.displayName : '名單上的一個地址'; };
  return Object.assign({ pickedKeys: keys, extraEmails: extraEmails, names: keys.map(function (k) { return shown(by[k]); }).concat(extraEmails.map(function () { return '你自己'; })),
    emails: keys.map(function (k) { return (by[k] || {}).email || ''; }) }, more);
}

/** 「寄給指定的人」：只可以選〔選擇收件人〕名單內的人。 */
function readChatPickedRecipients_(state, kind, names) {
  const snap = buildSendPoolSnapshot_(state.quarterId, kind);
  if (!snap.ok) return { bad: chatOneLine_(snap.message) };
  const picked = [];
  const errors = [];
  names.forEach(function (name) {
    let hits = snap.pool.filter(function (item) { return chatKey_(item.displayName) === chatKey_(name); });
    if (hits.length === 0) {
      const p = resolveChatPerson_(state, name);
      hits = p.error ? [] : snap.pool.filter(function (item) { return item.personId === p.personId; });
      if (hits.length === 0) { errors.push(p.error || p.nameTC + '不在這一季的收件人名單'); return; }
    }
    if (hits.length > 1) { errors.push('有 ' + hits.length + ' 個收件人都叫「' + name + '」，請在幹事介面選擇'); return; }
    if (picked.indexOf(hits[0]) === -1) picked.push(hits[0]);
  });
  if (errors.length > 0) return { bad: errors.join('；') };
  return chatRecipientsOf_(snap.pool, picked.filter(function (i) { return i.selectable !== false; }).map(function (i) { return i.key; }), [],
    { noEmailNames: picked.filter(function (i) { return i.selectable === false; }).map(function (i) { return i.displayName; }) });
}

/** 確認窗的資料；窗內有任何阻擋 ⇒ {bad}。次序和按鈕相同。**只讀。** */
function previewChatSend_(quarterId, versionNo, kind, options) {
  if (kind === SEND_KIND.REVIEW) {
    try { assertPublicLinkReady_(quarterId); } catch (err) { return { bad: chatOneLine_(err.message) + '。可以先寫「' + CHAT_ACTION.PUBLISH + '」' }; }
    const r = apiStep2Preview(quarterId, options);
    return r.recipientCount === 0 ? { bad: '沒有收件人' } : { preview: r };
  }
  if (kind === SEND_KIND.OFFICIAL) {
    const missing = apiStep4GetMissingPdfWarnings(quarterId, versionNo, options);
    if (missing.blocked) return { bad: '還欠 ' + missing.missingTotal + ' 份個人 PDF，不可以寄出；請先寫「' + CHAT_ACTION.MAKE_PDF + '」' };
    const waiting = apiStep4GetPendingWarnings(quarterId).pendingRequests.length;
    return { preview: Object.assign(apiStep4GetSendPreview(quarterId, versionNo, options), { versionNo: versionNo, missingPdf: missing.missingTotal, waiting: waiting }) };
  }
  const plan = apiStep5Plan(quarterId, options);
  return plan.mode === 'NO_CHANGES' ? { same: '自上次發出之後沒有人的安排改過，不用重發' } : { preview: plan };
}

/** 確認窗上的提示，逐項寫成一行。 */
function describeChatSendNotes_(state, kind, p, to) {
  const out = [];
  const note = function (text) { if (text) out.push('提示｜' + chatOneLine_(text)); };
  const w = p.sendWarnings || {};
  const cells = function (x) { return x.items.map(function (c) { return chatFlowCellName_(c) + (c.personName || ''); }).join('、') + (x.moreCount ? '，另有 ' + x.moreCount + ' 格' : ''); };
  if (w.error) note('暫時查不到這一版有沒有空格或違反規則的格');
  if (w.blank && w.blank.count) note('這一版還有 ' + w.blank.count + ' 格沒有人：' + cells(w.blank));
  if (w.unreleased && w.unreleased.count) note('這一版有 ' + w.unreleased.count + ' 格違反規則而未放行：' + cells(w.unreleased));
  if (w.released && w.released.count) note('這一版有 ' + w.released.count + ' 格已放行：' + cells(w.released));
  if (p.waiting) note('仍然有 ' + p.waiting + ' 筆修改申報未處理');
  if (p.missingPdf) note('還欠 ' + p.missingPdf + ' 份個人 PDF，欠的人會寄不到');
  note(p.partialWarning);
  if (p.alreadySentCount) note('這個版本已經有 ' + p.alreadySentCount + ' 位收過；只想補寄未收到的人，請在幹事介面用〔補寄未收到的人〕');
  if (to.notReceivedCount) note('另外 ' + to.notReceivedCount + ' 位上一次沒有收到，這一次不會寄給他們');
  note(p.hwcasNotice);
  if (kind === SEND_KIND.OFFICIAL) note('寄出之後這一季就定稿；之後有改動要用「' + CHAT_ACTION.SEND_CHANGED + '」');
  return out;
}

/** 發佈公開連結的影響。**只讀。** */
function describeChatPublish_(state) {
  const link = readPublicLinkState_(state.quarterId);
  if (link.checkFailed) return { bad: '暫時查不到公開連結的狀態，請稍後再試' };
  const row = findPublicLinkRow_(state.quarterId);
  const last = row && row.lastPublishedVersion !== '' && row.lastPublishedVersion !== undefined && row.lastPublishedVersion !== null ? '第 ' + row.lastPublishedVersion + ' 版' : '（未發佈過）';
  return { what: '把公開連結更新到第 ' + state.versionNo + ' 版（已儲存的內容）；有連結的人都會看到，連結本身不變',
    lines: ['公開連結現時的內容｜' + (link.hasLink ? last : '（未有公開連結，會建立一條）')], secret: [link.fileUrl], data: {} };
}

function runChatPublish_(quarterId) {
  try {
    const r = publishPublicRoster_(quarterId);
    return { ok: true, reply: '已把公開連結更新到第 ' + r.versionNo + ' 版' + (r.recreated ? '。原來的檔案不存在，所以建立了新的檔案，連結已經改變' : '') };
  } catch (err) {
    return { ok: false, reply: '發佈公開連結失敗：' + err.message + '。職事表本身沒有受影響' };
  }
}

// ─────────────────────────────────────────────────────────────────────
// 寄出（由 `ChatJob.gs` 逐段呼叫，在鎖之內）
// ─────────────────────────────────────────────────────────────────────

/**
 * 做一段。改動後重發要先逐段產生個人 PDF，之後才寄（和按鈕相同）。
 * @param {string} quarterId 季度 ID
 * @param {Object} job `describeChatSend_()` 的 data，加上進度
 * @returns {{done: boolean, ok: boolean, reply: string, lines: string[]}}
 */
function runChatSendSegment_(quarterId, job) {
  const nothing = '沒有寄出任何電郵';
  if (!job.sending) {
    if (new Date().getTime() > job.expiresAt) return { done: true, ok: false, reply: '確認之後已經過了 30 分鐘，' + nothing + '；請由第一步再做一次' };
    if (findLatestVersionNo_(quarterId) !== job.versionNo) return { done: true, ok: false, reply: '確認之後職事表的版本已經改變，' + nothing + '；請由第一步再做一次' };
  }
  if (job.kind === SEND_KIND.RESEND && !job.pdfDone) {
    const made = apiStep5GeneratePdfs_locked_(quarterId, '', job.options);
    if (made.noChanges) return { done: true, ok: true, reply: '沒有改動需要重發，' + nothing };
    if (!made.done) return { done: false, reply: '寄出之前先產生個人 PDF：' + made.doneCount + '／' + made.totalPeople + ' 份' };
    if (made.failedCount > 0) {
      return { done: true, ok: false, reply: '有 ' + made.failedCount + ' 份個人 PDF 產生失敗，' + nothing,
        lines: made.errors.map(function (e) { return '產生失敗｜' + e.nameTC + '｜' + chatOneLine_(e.message); }) };
    }
    job.pdfDone = true;
    if (made.totalPeople > 0) return { done: false, reply: '個人 PDF 已經齊全，開始寄出' };
  }
  let options = job.options;
  if (!job.sending) job.logFrom = readSheet_(SHEETS.SEND_LOG).length;   // 這次的紀錄由這一行之後開始
  else {
    const left = readPendingSendBatch_();
    if (!left || left.quarterId !== quarterId) return { done: true, ok: false, reply: '找不到未寄完的一批（可能已經在狀態卡按〔繼續寄出〕寄完，或者上一段中途中斷）。系統不會自動再寄，以免重複；請在幹事介面第 3 步看寄出紀錄' };
    options = Object.assign({}, left.sendOptions || {}, { resumeBatchId: left.id });
  }
  job.sending = true;
  updateChatJob_(quarterId, job);   // 寄出之前先記下「已開始」：中途中斷時，不會由頭再寄一次
  const res = job.kind === SEND_KIND.REVIEW ? apiStep2Confirm_locked_(quarterId, options)
    : (job.kind === SEND_KIND.OFFICIAL ? apiStep4Confirm_locked_(quarterId, options) : apiStep5SendConfirm_locked_(quarterId, '', options));
  if (res.incomplete) return { done: false, reply: '已處理 ' + res.processedTotal + '／' + res.total + ' 位，還有 ' + res.remaining + ' 位未寄' };
  if (res.noChanges) return { done: true, ok: true, reply: '沒有改動需要重發，' + nothing };
  return describeChatSendResult_(quarterId, job, res);
}

/** 寄出的結果：已寄、未寄、失敗各多少，及是哪些人（由 SendLog 讀回）。 */
function describeChatSendResult_(quarterId, job, res) {
  const C = COLUMNS.SEND_LOG;
  const self = String(currentActorEmail_() || '').trim().toLowerCase();
  const by = {};
  readSheet_(SHEETS.SEND_LOG).slice(job.logFrom).filter(function (r) { return String(r[C.QUARTER_ID]) === quarterId; }).forEach(function (r) {
    const name = String(r[C.DISPLAY_NAME] || '');
    (by[r[C.STATUS]] = by[r[C.STATUS]] || []).push(name && name.indexOf('@') === -1 ? name
      : (self && String(r[C.EMAIL] || '').trim().toLowerCase() === self ? '你自己' : '名單上的一個地址'));
  });
  const failed = Number(res.failed || 0) + Number(res.errorPdf || 0) + Number(res.errorPdfMissing || 0);
  const unsent = Number(res.skipped || 0) + Number(res.unchanged || 0);
  const line = function (label, statuses) {
    const names = statuses.reduce(function (all, s) { return all.concat(by[s] || []); }, []);
    return names.length ? [label + '（' + names.length + ' 位）｜' + names.join('、')] : [];
  };
  const S = MAIL_STATUS;
  return { done: true, ok: failed === 0,
    reply: (res.isDryRun ? '測試模式，沒有真的寄出任何電郵：模擬 ' + Number(res.dryRun || 0) + ' 位' : '第 ' + job.versionNo + ' 版已寄出 ' + Number(res.sent || 0) + ' 位')
      + '、未寄 ' + unsent + ' 位、失敗 ' + failed + ' 位' + (failed ? '；失敗的人請在幹事介面用〔補寄未收到的人〕' : ''),
    lines: line(res.isDryRun ? '模擬' : '已寄', [S.SENT, S.DRY_RUN]).concat(line('沒有電郵，未寄', [S.SKIPPED_NO_EMAIL]), line('內容沒有改變，未寄', [S.SKIPPED_UNCHANGED]),
      line('失敗', [S.FAILED, S.ERROR_PDF, S.ERROR_PDF_MISSING]), res.outcomeSentence ? ['結果｜' + chatOneLine_(res.outcomeSentence)] : []) };
}
