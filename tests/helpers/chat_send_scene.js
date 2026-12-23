// 第一百二十五輪批次：〔貼上指令〕寄出、紙本、結果電郵的測試場景（round125_* 起共用）。
//
// 在 chat_roster_scene（已有第 1 版）之上加寄出用的資料，做法和 send_scene 相同：
//   身分：假丙、假丁堂委，假乙執事，假己 IT；固定收件人：審閱一個、只收正式發出一個；三個階段的範本（附件「不附」）。
// 假庚沒有電郵。Script Properties 是真的存取。假 ID（P97xx）、假名、example.invalid。

const { buildChatRosterScene } = require('./chat_roster_scene.js');
const { seedSheet } = require('./mock_sheets_realistic.js');

const SELF = 'k@example.invalid';

function buildChatSendScene(opts) {
  opts = opts || {};
  const sc = buildChatRosterScene(Object.assign({}, opts, {
    extraFiles: ['SendOptions.gs', 'WebAppSendPlan.gs', 'WebAppPeople.gs', 'PersonalLinkInMail.gs', 'SendBatch.gs', 'SendWarnings.gs', 'PdfBatch.gs', 'PdfExport.gs', 'PaperPack.gs', 'WebAppZone4.gs', 'WebAppMainFlow.gs', 'WebApp.gs', 'RosterOutput.gs', 'EmailTemplateSeed.gs', 'TemplateSamples.gs', 'PreseasonPack.gs', 'InvitePaper.gs', 'RuleReview.gs', 'WebAppRuleReview.gs'].concat(opts.extraFiles || [])
  }));
  const g = sc.gas; const C = sc.C; const S = sc.S;
  g.resolveMailAttachmentFolder_ = () => null;
  g.checkMissingPersonalPdfs_ = () => ({ applicable: false, missing: [], total: 0 });
  g.Utilities.parseDate = (str) => new Date(String(str).slice(0, 10) + 'T12:00:00Z');
  let stamp = 0;
  g.compactTimestamp_ = () => '20990101' + String(++stamp).padStart(6, '0');   // 批次鍵由時間產生，每次都要不同
  sc.published = 0;
  g.publishPublicRoster_ = (q) => { sc.published++; return { quarterId: q, versionNo: g.findLatestVersionNo_(q), created: false, recreated: false }; };

  const reseed = (name, cols, rows) => {
    if (sc.ss.getSheetByName(name)) sc.ss.deleteSheet(sc.ss.getSheetByName(name));
    seedSheet(sc.ss, name, Object.keys(cols).map(() => ''), Object.keys(cols).map((k) => cols[k]), rows);
  };
  const R = C.ROLES;
  reseed(S.ROLES, R, [['P9703', 'COMMITTEE'], ['P9704', 'COMMITTEE'], ['P9702', 'DEACON'], ['P9706', 'IT']].map((x, i) => ({ [R.ROLE_ASSIGNMENT_ID]: 'R' + i,
    [R.PERSON_ID]: x[0], [R.ROLE_CODE]: x[1], [R.EFFECTIVE_FROM]: '2000-01-01', [R.EFFECTIVE_TO]: '', [R.ACTIVE]: true })));
  const E = C.EMAIL_RECIPIENTS;
  reseed(S.EMAIL_RECIPIENTS, E, [['E1', 'office@example.invalid', '辦公室', 'REVIEWER'], ['E2', 'only-official@example.invalid', '只收正式', '']].map((x) => ({
    [E.RECIPIENT_ID]: x[0], [E.EMAIL]: x[1], [E.DISPLAY_NAME]: x[2], [E.STAGE]: 'OFFICIAL', [E.SEND_AS]: 'TO', [E.ACTIVE]: true, [E.ROLE]: x[3] })));
  const T = C.EMAIL_TEMPLATES;
  reseed(S.EMAIL_TEMPLATES, T, [['T_REVIEW', 'REVIEW'], ['T_OFFICIAL', 'OFFICIAL'], ['TPL_RESEND_TC', 'RESEND'], ['TPL_RESEND_LIST_TC', 'RESEND']].map(([id, st]) => ({ [T.TEMPLATE_ID]: id, [T.STAGE]: st, [T.LANG]: 'zh', [T.SUBJECT]: '職事表 ' + st,
    [T.BODY_HTML]: '<p>{{name}}</p>', [T.BODY_PLAIN]: '{{name}}', [T.ATTACH_TYPE]: 'NONE', [T.ACTIVE]: true })));

  const conf = {};
  const readConfig = g.getConfig_;
  g.getConfig_ = (k, d) => (Object.prototype.hasOwnProperty.call(conf, k) ? conf[k] : readConfig(k, d));
  sc.config = (k, v) => { conf[k] = v; };

  // 雲端硬碟及寄信：記在記憶體。sc.perRun＝一段可以產生多少份；sc.failIds＝產生失敗的人
  sc.files = {}; sc.mails = []; sc.failIds = []; sc.perRun = 99;
  const fileOf = (name) => ({ getName: () => name, getUrl: () => 'https://drive.example.invalid/d/' + encodeURIComponent(name).replace(/%/g, ''), getSize: () => 1000, getBlob: () => ({ name: name }) });
  g.getOrCreateRosterSubfolder_ = () => ({ getUrl: () => 'https://drive.example.invalid/folder', getFilesByName: (name) => ({ hasNext: () => !!sc.files[name], next: () => fileOf(name) }) });
  const nameOf = (id) => sc.PEOPLE[id] || g.tempHelperNameFromPaperKey_(id);
  const make = (v, ids) => {
    const need = ids.filter((id) => !sc.files[g.buildAttachmentName_(sc.Q, v, nameOf(id))] && sc.failIds.indexOf(id) === -1);
    need.slice(0, sc.perRun).forEach((id) => { sc.files[g.buildAttachmentName_(sc.Q, v, nameOf(id))] = true; });
    const left = Math.max(0, need.length - sc.perRun);
    return { done: left === 0, doneCount: ids.length - left, totalPeople: ids.length, generatedCount: Math.min(need.length, sc.perRun), skippedExistingCount: 0,
      errors: ids.filter((id) => sc.failIds.indexOf(id) !== -1).map((id) => ({ personId: id, nameTC: nameOf(id), message: '範本讀不到' })) };
  };
  g.generatePersonalPdfBatchForPeople_ = (q, v, ids) => make(v, ids);
  g.generatePersonalPdfBatch_ = (q, v) => { const p = g.splitVersionPeopleForNotice_(q, v); return make(v, p.noEmail.concat(p.withEmail).map((x) => x.personId)); };
  g.exportRosterPdf_ = (q, v) => { const f = '全表v' + v + '.pdf'; sc.files[f] = true; return { fileId: f, fileName: f, folderName: 'v' + v }; };
  g.DriveApp = { getFileById: (id) => fileOf(id) };
  g.MailApp = { sendEmail: (to, subject, body, options) => sc.mails.push({ to: to, subject: subject, body: body, files: ((options || {}).attachments || []).map((b) => b.name), options: options }) };

  // 檔案內容：zip 只記下各部分，測試可以逐個 XML 看
  g.Utilities.newBlob = (data, type, name) => ({ data: data, type: type, name: name, getName: () => name, getBytes: () => data });
  g.Utilities.zip = (blobs) => ({ getBytes: () => blobs.map((b) => ({ name: b.name, text: b.data })) });
  g.buildFullRosterPdfBlob_ = (q, v) => ({ blob: g.Utilities.newBlob('PDF', 'application/pdf', g.buildAttachmentName_(q, v, '完整版')) });

  let n = 0;
  sc.say = (row) => sc.run(sc.batch([row], 'S' + (++n)));
  sc.codeOf = (r) => (/確認碼是 (\d{4})/.exec(r.rows[0].reason) || [])[1];
  // 逐段做到完成，回傳每一段的回覆
  sc.finishJobs = () => { const out = []; for (let i = 0; i < 40; i++) { const s = g.apiChatJobContinue(sc.Q); out.push(s); if (s.done) return out; } throw new Error('做不完'); };
  // 兩步：取確認碼 → 確認 → 逐段做完
  sc.send = (row, action) => {
    const first = sc.say(row);
    const code = sc.codeOf(first);
    if (!code) return { first: first };
    const second = sc.say((action || row.split('｜')[0]) + '｜內容=確認碼 ' + code);
    return { first: first, code: code, second: second, steps: second.job ? sc.finishJobs() : [] };
  };
  // SendLog 的內容（不要編號、時間、批次鍵）
  sc.sendLog = () => {
    const L = C.SEND_LOG;
    return g.readSheet_(S.SEND_LOG).map((r) => [L.VERSION_NO, L.STAGE, L.RECIPIENT_TYPE, L.PERSON_ID, L.EMAIL, L.DISPLAY_NAME, L.STATUS, L.ATTACHMENT_NAME, L.SEND_OPTIONS]
      .map((k) => String(r[k] === undefined ? '' : r[k])).join('|'));
  };
  return sc;
}

module.exports = { buildChatSendScene, SELF };
