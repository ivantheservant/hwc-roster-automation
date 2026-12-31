/**
 * 第一百二十五輪批次 GC 組：〔貼上指令〕寄給執行者自己的電郵。
 *
 *   結果通知：一批指令全部做完之後寄一次（同一批只寄一次），內容由 `ChatCommandLog` 和現時的資料組成。
 *   電郵給我：把職事表、規則、不能服侍、事奉人員名單或現況寄給自己；職事表附 PDF 或 Excel，其他寫在信內。
 *
 * ⚠️ 收件人只可以是提交的人自己，而且要在可以修改的名單內；所以 `DRY_RUN`＝TRUE 時照樣寄（和〔寄到自己信箱〕相同），
 *   亦不經 `MAIL_REDIRECT_ALL_TO` 轉寄——轉寄了就會變成寄給別人。
 * ⚠️ 信內及 Excel 不可以有試算表連結、個人連結、任何人的電郵或電話：一律經 `scrubChatMailText_()`。
 */

const CHAT_RESULT_TEMPLATE_ID = 'TPL_CHAT_RESULT_TC';
const CHAT_DATA_TEMPLATE_ID = 'TPL_CHAT_DATA_TC';
const CHAT_SELF_MAIL_BYPASS_REASON = '寄給提交指令的人自己，不可以轉寄給其他人';
/** 已寄出結果通知的批次（每季一項）；整季重設之後亦保留，所以不記在 SendLog。 */
const CHAT_RESULT_MAILED_PROP_PREFIX = 'CHAT_RESULT_MAILED_';

/** 「電郵給我」可以寄的資料。columns＝Excel 的標題。 */
const CHAT_MAIL_KINDS = {
  ROSTER: { label: '職事表' }, RULES: { label: '規則', columns: ['程度', '規則', '現時的設定'] },
  UNAVAILABLE: { label: '不能服侍', columns: ['姓名', '日期及崗位'] }, PEOPLE: { label: '事奉人員名單', columns: ['崗位', '名單'] },
  SITUATION: { label: '現況', columns: ['項目', '內容'] }
};

const CHAT_EXCEL_WORDS = /excel|xlsx|試算表/;

// ─────────────────────────────────────────────────────────────────────
// 電郵給我：解讀及核對
// ─────────────────────────────────────────────────────────────────────

/** 內容寫了哪些資料、要哪種附件。原文提到 Excel 亦附上。**純函式。** */
function resolveChatMailMe_(state, out, content, bad) {
  const all = Object.keys(CHAT_MAIL_KINDS);
  const choices = '內容可以寫：職事表 PDF、職事表 Excel、' + all.slice(1).map(function (k) { return CHAT_MAIL_KINDS[k].label; }).join('、');
  if (String(out.fields[CHAT_FIELDS.NAME] || '').trim()) return bad('「' + out.action + '」只可以寄給你自己，不用寫姓名');
  if (!content) return bad('沒有寫要寄甚麼；' + choices);
  const wantsExcel = function (key) { return CHAT_EXCEL_WORDS.test(key); };
  const items = [];
  let error = '';
  normalizeIdInput_(content).split(/[、,;；和及]/).filter(function (x) { return x.trim() !== ''; }).forEach(function (piece) {
    const key = chatKey_(piece);
    const base = key.replace(/excel|\.?xlsx|試算表|pdf|檔案|檔/g, '');
    const kind = all.filter(function (k) { return chatKey_(CHAT_MAIL_KINDS[k].label) === base; })[0];
    // 「職事表 PDF、Excel」：只寫了檔案種類 ⇒ 是前面那一項的
    let item = kind ? items.filter(function (x) { return x.kind === kind; })[0] : (base === '' ? items[items.length - 1] : null);
    if (!kind && !item) { error = error || '看不懂「' + piece.trim() + '」；' + choices; return; }
    if (!item) { item = { kind: kind, pdf: false, excel: false }; items.push(item); }
    if (key.indexOf('pdf') !== -1) {
      if (item.kind !== 'ROSTER') { error = error || '只有職事表可以附 PDF；「' + CHAT_MAIL_KINDS[item.kind].label + '」會寫在信內，亦可以寫「' + CHAT_MAIL_KINDS[item.kind].label + ' Excel」'; return; }
      item.pdf = true;
    }
    if (wantsExcel(key)) item.excel = true;
  });
  if (error) return bad(error);
  if (wantsExcel(chatKey_(out.fields[CHAT_FIELDS.SOURCE_TEXT] || '')) && !items.some(function (x) { return x.excel; })) items.forEach(function (x) { x.excel = true; });
  items.forEach(function (x) { if (x.kind === 'ROSTER' && !x.excel) x.pdf = true; });
  if (state.versionNo < 0 && items.some(function (x) { return x.kind === 'ROSTER'; })) return bad('這一季未有職事表，要先生成初稿');
  out.mailItems = items;
  return out;
}

/** 一項資料會怎樣寄。**純函式。** */
function chatMailItemText_(item) {
  const files = (item.pdf ? ['PDF'] : []).concat(item.excel ? ['Excel'] : []).join('、');
  return CHAT_MAIL_KINDS[item.kind].label + (item.kind === 'ROSTER' ? '（附 ' + files + '）' : '（寫在信內' + (files ? '，另附 ' + files : '') + '）');
}

/** 這個電郵可不可以收指令的結果。 */
function chatMailToError_(email) {
  if (!email) return '查不到你自己的電郵地址，所以不可以寄給你';
  return resolveWebAppRole_(email.toLowerCase()).role === WEBAPP_ROLE.EDITOR ? '' : '你的電郵不在可以修改的名單內，所以不可以寄給你';
}

// ─────────────────────────────────────────────────────────────────────
// 信件內容
// ─────────────────────────────────────────────────────────────────────

/** 去掉電郵、電話、網址及長編號；只保留雲端硬碟 PDF 的檔案及資料夾連結（權限照舊）。**純函式。** */
function scrubChatMailText_(text) {
  return String(text).split(/(https:\/\/drive\.google\.com\/(?:file\/d|drive\/(?:u\/\d+\/)?folders)\/[A-Za-z0-9_-]+)/)
    .map(function (part, i) { return i % 2 ? part : scrubChatText_(part); }).join('');
}

/** 逐段內容 → 純文字及 HTML（一行一項，手機不用左右移動）。sections＝[{title, lines}]。**純函式。** */
function renderChatMailSections_(sections) {
  const clean = sections.map(function (s) {
    return { title: s.title, lines: (s.lines.length ? s.lines : ['（沒有）']).map(function (l) { return scrubChatMailText_(l); }) };
  });
  const html = function (line) {
    return escapePreseasonHtml_(line).replace(/https:\/\/drive\.google\.com\/[^\s｜<]+/g, function (u) { return '<a href="' + u + '">開啟</a>'; });
  };
  return {
    plain: clean.map(function (s) { return '【' + s.title + '】\n' + s.lines.join('\n'); }).join('\n\n'),
    html: clean.map(function (s) {
      return '<h3 style="margin:20px 0 6px;font-size:17px;">' + escapePreseasonHtml_(s.title) + '</h3>' + s.lines.map(function (l) {
        return '<div style="margin:0 0 6px;font-size:15px;line-height:1.5;' + (l.charAt(0) === '　' ? 'padding-left:14px;color:#555555;' : '') + '">' + html(l.trim()) + '</div>';
      }).join('');
    }).join('')
  };
}

/** 兩個範本的佔位符（正式及範本樣本共用）。 */
function chatMailPlaceholders_(quarterId, mail, html) {
  const summary = scrubChatMailText_(mail.summary);
  const quarter = quarterId || '未能辨認季度';   // 自動收件讀不到內容的檔案
  return { QuarterID: quarter, QuarterLabel: buildQuarterLabel_(quarter), ResultStatus: mail.status || '', BatchID: mail.batchId || '',
    MailSummary: html ? escapePreseasonHtml_(summary) : summary, MailSections: renderChatMailSections_(mail.sections)[html ? 'html' : 'plain'] };
}

/** 範本樣本用的示範內容。**純函式。** */
function chatMailSample_(templateId) {
  if (templateId === CHAT_DATA_TEMPLATE_ID) {
    return { summary: '你要的資料：不能服侍（寫在信內）', batchId: 'B1', sections: [{ title: '不能服侍', lines: ['示範甲｜2099-01-04 全部'] }] };
  }
  return { status: '部分完成', summary: '批次 B1 共 2 項指令：完成 1 項，需要處理 1 項。', batchId: 'B1', sections: [
    { title: '需要處理的項目', lines: ['第 2 行｜名單－加入｜示範乙｜不合格｜名單上找不到「示範乙」'] },
    { title: '已完成的項目', lines: ['第 1 行｜名單－加入｜示範甲｜已執行｜讀經'] },
    { title: '這一季的進度', lines: ['第 1 步 生成職事表｜✅'] },
    { title: '下一步可以做甚麼', lines: ['把「需要處理的項目」一段複製給 Gemini，請它改正，用新的批次編號再寫一次。'] }] };
}

/**
 * 用範本寄一封信給自己，並寫入 SendLog。**會寄信。**
 * @param {string} quarterId 季度 ID
 * @param {string} email 已核對的收件人
 * @param {{templateId: string, summary: string, status: string, batchId: string, sections: Object[], attachments: Blob[], note: string}} mail
 * @returns {string} 寄出之後的提示；沒有就是空字串
 */
function sendChatSelfMail_(quarterId, email, mail) {
  const tpl = findEmailTemplateById_(mail.templateId)
    || normalizeEmailTemplateRow_(seedToTemplateRow_(EMAIL_TEMPLATE_SEEDS.filter(function (s) { return s.templateId === mail.templateId; })[0]));
  const values = function (html) { return chatMailPlaceholders_(quarterId, mail, html); };
  const who = { displayName: '' };
  const names = (mail.attachments || []).map(function (b) { return b.getName(); }).join('、');
  sendMailThroughGate_({ to: email, displayName: '', subject: applyPlaceholders_(tpl.subject, values(false), who, ''),
    bodyHtml: applyPlaceholders_(tpl.bodyHtml, values(true), who, ''), bodyPlain: applyPlaceholders_(tpl.bodyPlain, values(false), who, ''),
    options: mail.attachments && mail.attachments.length ? { attachments: mail.attachments } : {}, bypassRedirectReason: CHAT_SELF_MAIL_BYPASS_REASON });
  try {
    const versionNo = findLatestVersionNo_(quarterId);
    writeSendLogRows_([{ recipientType: RECIPIENT_TYPE.LIST, personId: '', email: email, displayName: '提交指令的人自己', hash: '', summary: mail.note, attachmentName: names,
      status: MAIL_STATUS.SENT, messageId: '', errorMessage: '' }], { quarterId: quarterId, versionNo: versionNo < 0 ? '' : versionNo, stage: MAIL_STAGES.RESULT });
    return '';
  } catch (err) {
    log_('WARN', '寄給自己的電郵已經寄出，但寫不到 SendLog：' + err.message);
    return '（寄件紀錄未能寫入）';
  }
}

// ─────────────────────────────────────────────────────────────────────
// 電郵給我：執行
// ─────────────────────────────────────────────────────────────────────

/** 一段做完：組成內容、附件，寄給執行者自己。 */
function runChatMailMe_(quarterId, versionNo, job) {
  const self = readChatSelfEmail_();
  if (self.error) return { done: true, ok: false, reply: self.error };
  const sections = [];
  const sheets = [];
  beginSheetReadMemo_();
  try {
    const state = readChatState_(quarterId);
    job.items.forEach(function (item) {
      const label = CHAT_MAIL_KINDS[item.kind].label;
      if (item.kind === 'ROSTER') {
        sections.push({ title: label, lines: ['第 ' + versionNo + ' 版，見附件（' + chatMailItemText_(item).replace(/^.*（附 |）$/g, '') + '）'] });
        if (item.excel) sheets.push({ label: label + '_第' + versionNo + '版', model: buildRosterOutputForVersion_(quarterId, versionNo).sheets[0] });
        return;
      }
      const lines = readChatMailLines_(state, item.kind);
      sections.push({ title: label, lines: lines });
      if (item.excel) sheets.push({ label: label, model: buildChatListSheetModel_(item.kind, lines) });
    });
  } finally {
    endSheetReadMemo_();
  }
  const files = [];
  if (job.items.some(function (x) { return x.pdf; })) files.push(buildFullRosterPdfBlob_(quarterId, versionNo).blob);
  sheets.forEach(function (s) { files.push(buildChatXlsxBlob_(quarterId + '_' + s.label + '.xlsx', s.model)); });
  const what = job.items.map(chatMailItemText_).join('、');
  const note = sendChatSelfMail_(quarterId, self.email, { templateId: CHAT_DATA_TEMPLATE_ID, summary: '你要的資料：' + what, batchId: job.batch, sections: sections,
    attachments: files, note: '批次 ' + job.batch + '「' + job.action + '」：' + what });
  return { done: true, ok: true, reply: '已寄到你自己的信箱：' + what + note };
}

/** 一種資料的全部行，來源和〔複製現況〕、「列出資料」相同。**只讀。** */
function readChatMailLines_(state, kind) {
  if (kind === 'RULES') return listChatRuleLines_(state.timezone);
  if (kind === 'UNAVAILABLE') return listChatUnavailableLines_(state, function () { return true; });
  if (kind === 'PEOPLE') return listChatListLines_(state, function () { return true; }).map(function (l) { return l.replace(/^名單｜/, ''); });
  return buildChatSituation_(state.quarterId).split('\n');
}

// ─────────────────────────────────────────────────────────────────────
// Excel：直接組成 .xlsx（一個 zip），不建立試算表，所以不會帶有其他工作表或連結
// ─────────────────────────────────────────────────────────────────────

/** 一行一項的資料 → 表格；「｜」分欄，多出的併入最後一欄。**純函式。** */
function buildChatListSheetModel_(kind, lines) {
  const heads = CHAT_MAIL_KINDS[kind].columns;
  const values = [heads].concat(lines.filter(function (l) { return l !== ''; }).map(function (l) {
    const p = l.split('｜');
    return heads.map(function (h, i) { return i === heads.length - 1 ? p.slice(i).join('｜') : (p[i] || ''); });
  }));
  return { name: CHAT_MAIL_KINDS[kind].label, values: values, merges: [], columnWidths: heads.map(function (h, i) { return i === heads.length - 1 ? 560 : 160; }), headRows: 1 };
}

/** 第幾欄 → 欄名（1 ⇒ A）。**純函式。** */
function chatXlsxColumn_(n) {
  let out = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) out = String.fromCharCode(65 + (x - 1) % 26) + out;
  return out;
}

/** .xlsx 內各個 XML 檔。model＝{name, values, merges, columnWidths, headRows}。**純函式。** */
function buildChatXlsxParts_(model) {
  const esc = function (v) { return escapeDocxText_(scrubChatText_(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')); };
  const heads = model.headRows || 3;   // 職事表：標題、月份、日子
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006/';
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const rows = model.values.map(function (row, r) {
    return '<row r="' + (r + 1) + '">' + row.map(function (v, c) {
      return '<c r="' + chatXlsxColumn_(c + 1) + (r + 1) + '" s="' + (r < heads ? 2 : 1) + '" t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
    }).join('') + '</row>';
  }).join('');
  const merges = (model.merges || []).map(function (m) {
    return '<mergeCell ref="' + chatXlsxColumn_(m.col) + m.row + ':' + chatXlsxColumn_(m.col + m.numCols - 1) + (m.row + m.numRows - 1) + '"/>';
  });
  return {
    '[Content_Types].xml': head + '<Types xmlns="' + pkg + 'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' + type + 'sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + type + 'worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="' + type + 'styles+xml"/></Types>',
    '_rels/.rels': head + '<Relationships xmlns="' + pkg + 'relationships"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': head + '<workbook xmlns="' + main + '" xmlns:r="' + rel + '"><sheets><sheet name="' + esc(model.name) + '" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': head + '<Relationships xmlns="' + pkg + 'relationships"><Relationship Id="rId1" Type="' + rel + '/worksheet" Target="worksheets/sheet1.xml"/>'
      + '<Relationship Id="rId2" Type="' + rel + '/styles" Target="styles.xml"/></Relationships>',
    'xl/styles.xml': head + '<styleSheet xmlns="' + main + '"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts>'
      + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders>'
      + '<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
      + '<xf fontId="1" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': head + '<worksheet xmlns="' + main + '"><cols>' + model.columnWidths.map(function (w, i) {
      return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + Math.round(w / 7) + '" customWidth="1"/>';
    }).join('') + '</cols><sheetData>' + rows + '</sheetData>' + (merges.length ? '<mergeCells count="' + merges.length + '">' + merges.join('') + '</mergeCells>' : '') + '</worksheet>'
  };
}

function buildChatXlsxBlob_(fileName, model) {
  const parts = buildChatXlsxParts_(model);
  const zipped = Utilities.zip(Object.keys(parts).map(function (name) { return Utilities.newBlob(parts[name], 'application/xml', name); }), fileName);
  return Utilities.newBlob(zipped.getBytes(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName);
}

// ─────────────────────────────────────────────────────────────────────
// 結果通知
// ─────────────────────────────────────────────────────────────────────

/**
 * 供前端呼叫：把一批指令的結果電郵給自己。同一批只寄一次。**會寄信。**
 * @param {string} quarterId 季度 ID
 * @param {string} batchId 批次編號
 * @returns {{sent: boolean, message: string}}
 */
function apiChatSendResultMail(quarterId, batchId) {
  assertWebAppRequestAllowed_();
  const q = String(quarterId || '').trim();
  return withMutationLock_('寄出結果通知', function () {
    return sendChatResultMail_(q, String(batchId || '').trim(), String(currentActorEmail_() || '').trim());
  });
}

/** `apiChatSendResultMail()` 的內容（在鎖之內執行）。email＝提交這一批的人；source＝自動收件時寫明來自哪個檔案；statusNote＝現況未更新的說明（只限自動收件，介面執行的由這裏判斷）。 */
function sendChatResultMail_(quarterId, batchId, email, source, rawRows, statusNote) {
  const log = readChatLog_(quarterId).filter(function (r) { return r.batch === batchId; });
  const no = function (why) {
    writeAuditLog_({ action: 'CHAT_RESULT_MAIL_SKIPPED', targetSheet: SHEETS.CHAT_COMMAND_LOG, targetKey: quarterId + '|' + batchId, oldValue: '', newValue: '沒有寄出結果通知',
      source: 'apiChatSendResultMail', notes: why });
    return { sent: false, message: '結果通知沒有寄出：' + why };
  };
  if (log.length === 0) return no('這一季沒有批次 ' + batchId + ' 的紀錄');
  if (log[0].executedBy.toLowerCase() !== email.toLowerCase()) return no('這一批不是你提交的');
  const error = chatMailToError_(email);
  if (error) return no(error);
  if (readChatJobs_(quarterId).some(function (j) { return j.batch === batchId; })) return no('這一批還未完成');
  const store = PropertiesService.getScriptProperties();
  const mailed = JSON.parse(store.getProperty(CHAT_RESULT_MAILED_PROP_PREFIX + quarterId) || '[]');
  if (mailed.indexOf(batchId) !== -1) return { sent: false, message: '這一批的結果通知已經寄過，不會再寄' };
  const mail = buildChatResultMail_(quarterId, batchId, log, source ? (rawRows || {}) : null);
  if (source) mail.summary += source + '。';
  const late = source ? statusNote : chatStatusUiNote_();
  if (late) mail.sections.push({ title: CHAT_STATUS_DOC_NAME, lines: [late] });
  // 先記下才寄：寄出之後才出錯，亦不會寄第二次
  store.setProperty(CHAT_RESULT_MAILED_PROP_PREFIX + quarterId, JSON.stringify(mailed.concat([batchId]).slice(-500)));
  let note = '';
  try { note = sendChatSelfMail_(quarterId, email, mail); } catch (err) {
    store.setProperty(CHAT_RESULT_MAILED_PROP_PREFIX + quarterId, JSON.stringify(mailed));
    return no(chatOneLine_(err.message));
  }
  return { sent: true, message: '結果已經寄到你自己的信箱。' + note };
}

/** 一批的紀錄＋現時的資料 → 結果通知的內容。**只讀。** */
function buildChatResultMail_(quarterId, batchId, log, rawRows) {
  const S = CHAT_LOG_STATUS;
  // 第一百三十輪批次 LA 組：「不用改」即是沒有執行過，不可以和已執行的混在一起說「完成」
  const good = [S.DONE, CHAT_STATUS_TEXT.ANSWER];
  const finished = log.filter(function (r) { return good.indexOf(r.status) !== -1; });
  const same = log.filter(function (r) { return r.status === CHAT_STATUS_TEXT.SAME; });
  const open = log.filter(function (r) { return good.indexOf(r.status) === -1 && same.indexOf(r) === -1; });
  const waiting = open.filter(function (r) { return r.status === S.WAITING; });
  let missing = [];
  let progress = [];
  let state = null;
  beginSheetReadMemo_();
  try {
    state = readChatState_(quarterId);
    missing = listChatMissing_(state, simulateChatRows_(state, []).after);
    progress = listChatStatusLines_(state, []);
  } catch (err) {
    log_('WARN', '結果通知：讀不到這一季的進度：' + err.message);
    progress = ['暫時讀不到，請在幹事介面查看'];
  } finally {
    endSheetReadMemo_();
  }
  const status = open.length === 0 ? (finished.length > 0 ? '已完成' : '沒有改動') : (waiting.length === 0 && finished.length > 0 ? '部分完成' : '需要你處理');
  // 第一百二十八輪：姓名和原文不符的行排在最前面
  const hints = {};
  if (state) {
    log.forEach(function (r) {
      if (r.status === CHAT_STATUS_TEXT.BAD || r.status === CHAT_STATUS_TEXT.CONFLICT) return;
      const hint = chatSourceHint_(state.people, r.nameTC, r.was, r.sourceText);
      if (hint) hints[r.no] = hint;
    });
  }
  const rowLines = function (r) {
    const reply = r.reply.split('\n');
    const head = '第 ' + r.no + ' 行｜' + [r.action, r.nameTC].filter(Boolean).join('｜') + '｜' + r.status + '｜';
    const source = r.sourceText ? ['　' + chatSourceLine_(r.sourceText)] : [];
    if (r.status !== S.WAITING) return [head + reply[0]].concat(source, reply.slice(1).map(function (l) { return '　・' + l; }));
    const code = (/確認碼是 (\d{4})/.exec(reply[0]) || [])[1] || '';
    return [head + (/影響：[\s\S]*?(?=。確認碼是)/.exec(reply[0]) || [reply[0]])[0]].concat(source, reply.slice(1).map(function (l) { return '　・' + l; }),
      ['　要執行，請回到 Gemini 說「確認」和確認碼 ' + code + '（執行指令之後 30 分鐘內有效）。不說，就不會執行。']);
  };
  const flat = function (rows) { return rows.reduce(function (all, r) { return all.concat(rowLines(r)); }, []); };
  const parts = (finished.length ? ['完成 ' + finished.length + ' 項'] : []).concat(same.length ? ['不用改 ' + same.length + ' 項（沒有改動）'] : [], open.length ? ['需要處理 ' + open.length + ' 項'] : [], missing.length ? ['這一季仍然欠 ' + missing.length + ' 項資料'] : []);
  const hinted = log.filter(function (r) { return hints[r.no]; });
  const check = hinted.reduce(function (all, r) {
    return all.concat(rowLines(r), ['　' + hints[r.no], r.status === S.DONE
      ? '　如果姓名錯了：在幹事介面〔貼上指令〕按〔最近的批次〕，按批次 ' + batchId + ' 的〔還原〕，再請 AI 用新的批次編號寫正確的姓名。'
      : '　這一行沒有改動資料。如果姓名錯了，請 AI 用新的批次編號寫正確的姓名。']);
  }, []);
  const notHinted = function (rows) { return rows.filter(function (r) { return !hints[r.no]; }); };
  // 自動收件（rawRows 有值）：問題行下面附原指令，整段可以複製給 AI
  let problems = flat(notHinted(open));
  if (rawRows) {
    problems = notHinted(open).reduce(function (all, r) {
      return all.concat(rowLines(r), ['　原指令：' + scrubChatFixText_(rawRows[r.no] || chatLogCommandLine_(r))]);
    }, []);
    if (open.length > 0 && open.length === log.length && open.every(function (r) { return r.status === S.STOPPED; })) problems.unshift('整批沒有執行。');
  }
  // 第一百三十一輪批次 MC 組：在介面執行的一批，亦不可以寫「（沒有）」。下面接着列出仍然欠的資料，就不可以說甚麼都不用處理
  if (open.length === 0 && missing.length === 0) problems = ['沒有需要處理的項目。'];
  else if (open.length === 0 && rawRows) problems = ['這一批指令沒有需要處理的項目，但這一季仍然欠以下資料：'];
  const openTitle = rawRows ? '執行結果' : '需要處理的項目';
  // 整段的行都移到「請先核對姓名」⇒ 指明在上面，不可以寫成「（沒有）」
  const orMoved = function (lines, rows) { return lines.length === 0 && rows.some(function (r) { return hints[r.no]; }) ? ['見上面「請先核對姓名」。'] : lines; };
  return {
    templateId: CHAT_RESULT_TEMPLATE_ID, status: status, batchId: batchId,
    summary: '批次 ' + batchId + ' 共 ' + log.length + ' 項指令：' + parts.join('，') + '。',
    sections: (check.length ? [{ title: '請先核對姓名', lines: check }] : []).concat([
      { title: openTitle, lines: orMoved(problems, open).concat(missing.map(function (m) { return '仍然欠｜' + m; })) },
      { title: '已完成的項目', lines: orMoved(flat(notHinted(finished)), finished) }
    ], same.length ? [{ title: '不用改，沒有改動的項目', lines: orMoved(flat(notHinted(same)), same) }] : [], [
      { title: '這一季的進度', lines: progress },
      { title: '下一步可以做甚麼', lines: listChatNextSteps_(state, open, missing, progress, finished).map(function (l) { return rawRows ? l.replace('「需要處理的項目」', '「執行結果」') : l; }) }]),
    note: '批次 ' + batchId + ' 的結果通知：' + status
  };
}

/** 由紀錄重組一行指令（沒有原來那一行文字時用）。**純函式。** */
function chatLogCommandLine_(r) {
  const F = CHAT_FIELDS;
  return [r.no, r.action].concat([[F.NAME, r.nameTC], [F.POST, r.post], [F.DATE, r.date], [F.WAS, r.was], [F.CONTENT, r.content], [F.SOURCE_TEXT, r.sourceText]]
    .filter(function (x) { return x[1]; }).map(function (x) { return x[0] + '=' + x[1]; })).join('｜');
}

/** 這一批最後一次檢查或調整；沒有 ⇒ undefined。**純函式。** */
function lastChatReview_(finished) {
  return finished.filter(function (r) { return r.action === CHAT_ACTION.CHECK || r.action === CHAT_ACTION.ADJUST; }).pop();
}

/** 這一批剛做好建議版本：下一步是接受或放棄，不論職事表有沒有未儲存的改動。其他情況 ⇒ 空字串。**純函式。** */
function chatAdjustedNextStep_(finished) {
  const last = lastChatReview_(finished);
  return last && last.action === CHAT_ACTION.ADJUST && last.reply.indexOf(CHAT_ACCEPT_ALL_TEXT) !== -1
    ? '看過「已完成的項目」內系統的建議：全部採用就寫' + CHAT_ACCEPT_ALL_TEXT + '，不採用就寫「' + CHAT_ACTION.DISCARD + '」。' : '';
}

/**
 * 有未儲存的改動時的下一步。這一批剛檢查過，就不可以再叫人檢查。**純函式。**
 * @param {Object[]} finished 這一批已完成的行
 * @param {Object[]} open 這一批未完成的行
 */
function chatUnsavedNextStep_(finished, open) {
  const A = CHAT_ACTION;
  const last = lastChatReview_(finished);
  if (!last) return '職事表有未儲存的改動，可以寫「' + A.CHECK + '」，沒有問題就寫「' + A.SAVE + '」。';
  if (open.some(function (r) { return r.action === A.SAVE; })) return '改正以上的問題之後，再寫「' + A.SAVE + '」。';
  if (last.action === A.ADJUST || last.reply.indexOf(CHAT_CHECK_CLEAR_TEXT) !== -1) return '改動已經檢查過，沒有問題，可以寫「' + A.SAVE + '」。';
  return '改動已經檢查過，結果在「已完成的項目」。想系統填補未有人的格、處理要留意的地方，就寫「' + A.ADJUST + '」；照現時的安排，就寫「' + A.SAVE + '」。';
}

/** 下一步的建議。progress＝`listChatStatusLines_()`，和介面同一個來源；finished＝這一批已完成的行。**純函式。** */
function listChatNextSteps_(state, open, missing, progress, finished) {
  const S = CHAT_LOG_STATUS;
  const A = CHAT_ACTION;
  const out = [];
  const waiting = open.filter(function (r) { return r.status === S.WAITING; }).length;
  const step = function (n) { return progress.filter(function (l) { return l.indexOf('第 ' + n + ' 步 ') === 0; })[0] || ''; };
  if (waiting > 0) out.push('看清楚影響；確定要做，就回到 Gemini 說「確認」和確認碼。');
  if (open.length > waiting) out.push('把「需要處理的項目」一段複製給 Gemini，請它改正，用新的批次編號再寫一次。');
  if (!state) return out;
  if (state.versionNo < 0) {
    out.push(missing.length > 0 ? '補齊仍然欠的資料，之後請 Gemini 寫「' + A.GENERATE + '」。' : '資料齊全，可以請 Gemini 寫「' + A.GENERATE + '」。');
  } else if (chatAdjustedNextStep_(finished)) {
    out.push(chatAdjustedNextStep_(finished));
  } else if (step(2).indexOf('有未儲存的改動') > 0 && step(2).indexOf('沒有未儲存') === -1) {
    out.push(chatUnsavedNextStep_(finished, open));
  } else if (step(3).indexOf('⬜') !== -1) {
    out.push('職事表已經儲存；可以寫「' + A.SEND_COMMITTEE + '」請堂委審閱，或者寫「' + A.SEND_ALL + '」正式發出。');
  } else {
    out.push('職事表已經正式發出；之後有改動，儲存之後可以寫「' + A.SEND_CHANGED + '」。沒有電郵的人，可以寫「' + A.MAKE_PAPER + '」。');
  }
  return out;
}
