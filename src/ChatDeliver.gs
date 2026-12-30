/**
 * 第一百二十五輪批次 GB 組：〔貼上指令〕紙本及下載。
 *
 *   產生個人 PDF、產生紙本、下載職事表、寄 PDF 給自己：全部呼叫幹事介面現有的函式，內容是最新一版（已儲存）。
 *   檔案存在原有的雲端硬碟資料夾，權限照舊，不會為了方便而分享給其他人。
 *   一律登記成工作，由 `ChatJob.gs` 逐段做；同一批的儲存、調整先做，這些最後才做。
 */

/** 紙本、下載及寄給自己的動作。 */
function chatDeliveryActions_() { return [CHAT_ACTION.MAKE_PDF, CHAT_ACTION.MAKE_PAPER, CHAT_ACTION.DOWNLOAD, CHAT_ACTION.MAIL_PDF, CHAT_ACTION.MAIL_ME]; }

/**
 * 執行者自己的電郵：一定要在可以修改的名單內，否則不可以寄。**只讀。**
 * @returns {{email: string, error: string}}
 */
function readChatSelfEmail_() {
  const email = String(currentActorEmail_() || '').trim();
  const error = chatMailToError_(email);
  return { email: error ? '' : email, error: error };
}

/** 一行紙本或下載的動作 → 寫了哪些人、甚麼內容。**純函式。** */
function resolveChatDelivery_(state, out, content, bad) {
  const A = CHAT_ACTION;
  if (out.action === A.MAIL_ME) return resolveChatMailMe_(state, out, content, bad);
  const names = normalizeIdInput_(out.fields[CHAT_FIELDS.NAME] || '').split(/[、,;]/).map(function (x) { return x.trim(); }).filter(Boolean);
  if (content) return bad('「' + out.action + '」不用寫內容');
  if (names.length > 0 && out.action === A.MAKE_PDF) return bad('「' + out.action + '」是全部人一起產生，不用寫姓名；只要某幾個人的，請用' + chatTaughtLine_(A.MAKE_PAPER, chatPickFields_(out.fields, [CHAT_FIELDS.NAME])));
  if (names.length > 0 && out.action === A.DOWNLOAD) return bad('「' + out.action + '」是全表，不用寫姓名');
  out.paperNames = names;
  return out;
}

/** 核對紙本及下載的動作（其他動作已經核對完）。會就地寫入 status、reason、lines。**只讀。** */
function planChatDelivery_(state, r, rows, say, bad) {
  const A = CHAT_ACTION;
  const saves = rows.filter(function (x) { return x.action === A.SAVE || x.action === A.ACCEPT; });
  const broken = saves.filter(function (x) { return x.status === CHAT_STATUS.BAD; });
  const needsRoster = !r.mailItems || r.mailItems.some(function (x) { return x.kind === 'ROSTER'; });
  if (needsRoster && broken.length > 0) { bad(broken.map(function (x) { return chatRowRef_(r, x) + '「' + x.action + '」'; }).join('、') + '不會執行，所以這一行亦不會執行；請先改正'); return; }
  const willSave = saves.some(function (x) { return x.status === CHAT_STATUS.READY; });
  const edits = readChatRosterCells_(state).some(function (c) { return c.unsaved; }) || rows.some(function (x) { return x.action === A.EDIT && x.status === CHAT_STATUS.READY; });
  const which = willSave ? '用儲存之後的一版' : '用第 ' + state.versionNo + ' 版' + (edits ? '（已儲存的內容，不包括未儲存的改動）' : '');
  if (r.action === A.MAKE_PDF) { r.jobData = { type: CHAT_JOB_TYPE.PDF }; say(CHAT_STATUS.READY, which + '產生全部人的個人 PDF；已經有而沒有改變的不會重做'); return; }
  if (r.action === A.DOWNLOAD) { r.jobData = { type: CHAT_JOB_TYPE.DOWNLOAD }; say(CHAT_STATUS.READY, which + '產生全表 PDF，回覆檔案連結'); return; }

  if (r.action === A.MAIL_PDF || r.action === A.MAIL_ME) {
    const self = readChatSelfEmail_();
    if (self.error) { bad(self.error); return; }
  }
  if (r.action === A.MAIL_ME) {
    r.jobData = { type: CHAT_JOB_TYPE.MAIL_ME, items: r.mailItems };
    say(CHAT_STATUS.READY, (needsRoster ? which + '，' : '') + '寄到你自己的信箱：' + r.mailItems.map(chatMailItemText_).join('、'));
    return;
  }
  const split = splitAssignedPeopleByEmail_(state.quarterId, state.versionNo);
  const paper = split.noEmail.concat(split.tempHelpers);
  let people = paper;
  if (r.paperNames.length > 0) {
    const all = paper.concat(split.withEmail);
    const wrong = [];
    people = [];
    r.paperNames.forEach(function (name) {
      let hits = all.filter(function (p) { return chatKey_(p.nameTC) === chatKey_(name); });
      if (hits.length === 0) {
        const who = resolveChatPerson_(state, name);
        if (who.error) { wrong.push(who.error); return; }
        hits = all.filter(function (p) { return p.personId === who.personId; });
        if (hits.length === 0) { wrong.push(who.nameTC + '這一季沒有事奉'); return; }
      }
      if (hits.length > 1) { wrong.push('有 ' + hits.length + ' 個人都叫「' + name + '」，請在幹事介面選擇'); return; }
      if (people.indexOf(hits[0]) === -1) people.push(hits[0]);
    });
    if (wrong.length > 0) { bad(wrong.join('；')); return; }
  } else if (people.length === 0 && !willSave) { say(CHAT_STATUS.SAME, '這一季沒有人要印紙本（全部人都有電郵）'); return; }
  r.jobData = { type: r.action === A.MAIL_PDF ? CHAT_JOB_TYPE.MAIL_PDF : CHAT_JOB_TYPE.PAPER, personIds: r.paperNames.length ? people.map(function (p) { return p.personId; }) : null };
  say(CHAT_STATUS.READY, which + (r.action === A.MAIL_PDF ? '把個人 PDF 寄到你自己的信箱' : '產生個人 PDF 紙本') + (r.paperNames.length ? '' : '（沒有寫姓名，所以是沒有電郵的人）'),
    [people.length + ' 位｜' + people.map(function (p) { return p.nameTC; }).join('、')]);
}

/** 做一段。回傳 {done, ok, reply, lines}。 */
function runChatDeliverySegment_(quarterId, job) {
  const versionNo = findLatestVersionNo_(quarterId);
  if (job.versionNo === undefined) job.versionNo = versionNo;
  if (job.versionNo !== versionNo) return { done: true, ok: false, reply: '中途職事表的版本已經改變，所以停止；請再做一次' };
  if (job.type === CHAT_JOB_TYPE.PDF) return runChatMakePdf_(quarterId, versionNo);
  if (job.type === CHAT_JOB_TYPE.DOWNLOAD) return runChatDownload_(quarterId, versionNo);
  if (job.type === CHAT_JOB_TYPE.MAIL_ME) return runChatMailMe_(quarterId, versionNo, job);
  const people = splitAssignedPeopleByEmail_(quarterId, versionNo);
  const names = {};
  people.noEmail.concat(people.tempHelpers, people.withEmail).forEach(function (p) { names[p.personId] = p.nameTC; });
  if (!job.personIds) job.personIds = people.noEmail.concat(people.tempHelpers).map(function (p) { return p.personId; });
  if (job.personIds.length === 0) return { done: true, ok: true, reply: '這一季沒有人要印紙本（全部人都有電郵）' };
  return job.type === CHAT_JOB_TYPE.MAIL_PDF ? runChatMailPdf_(quarterId, job, names) : runChatPaper_(quarterId, versionNo, job, names);
}

function runChatMakePdf_(quarterId, versionNo) {
  const r = apiGeneratePersonalPdfBatch_locked_(quarterId, versionNo);
  if (!r.ok) return { done: true, ok: false, reply: r.message };
  if (!r.done) return { done: false, reply: '已完成 ' + r.doneCount + '／' + r.totalPeople + ' 份，之後會繼續' };
  return { done: true, ok: r.failedCount === 0, reply: '第 ' + versionNo + ' 版的個人 PDF：共 ' + r.totalPeople + ' 份，' + (r.failedCount ? '其中 ' + r.failedCount + ' 份產生失敗' : '全部齊全'),
    lines: r.errors.map(function (e) { return '產生失敗｜' + e.nameTC + '｜' + chatOneLine_(e.message); }) };
}

function runChatDownload_(quarterId, versionNo) {
  const r = apiExportRosterPdf(quarterId, versionNo);
  if (!r.ok) return { done: true, ok: false, reply: r.message };
  return { done: true, ok: true, reply: '已產生第 ' + versionNo + ' 版的全表 PDF（' + r.fileName + '，' + r.fileSize + '）', lines: r.fileUrl ? ['全表 PDF｜' + r.fileUrl] : [] };
}

function runChatPaper_(quarterId, versionNo, job, names) {
  const r = apiGeneratePaperPack_locked_(quarterId, job.personIds);
  if (!r.done) return { done: false, reply: '已完成 ' + r.doneCount + '／' + r.requested + ' 份，之後會繼續' };
  const why = {};
  r.errors.forEach(function (e) { why[e.personId] = e.message; });
  return { done: true, ok: r.missing.length === 0, reply: '第 ' + versionNo + ' 版的紙本：已產生 ' + r.files.length + ' 份' + (r.missing.length ? '，' + r.missing.length + ' 份產生不到' : '，可以列印'),
    lines: ['存放的資料夾｜' + r.folderUrl].concat(r.files.length ? ['已產生｜' + r.files.map(function (f) { return f.nameTC; }).join('、')] : [],
      r.missing.map(function (m) { return '產生不到｜' + (m.nameTC || names[m.personId] || '（名單上找不到這個人）') + '｜' + chatOneLine_(why[m.personId] || '找不到檔案'); })) };
}

function runChatMailPdf_(quarterId, job, names) {
  const self = readChatSelfEmail_();
  if (self.error) return { done: true, ok: false, reply: self.error };
  const r = apiEmailPaperPackToSelf_locked_(quarterId, job.personIds, []);
  if (r.pending) return { done: false, reply: '寄出之前先產生個人 PDF：還差 ' + r.stillGeneratingCount + ' 份，之後會繼續' };
  return { done: true, ok: r.missing.length === 0, reply: '已寄出 ' + r.sentCount + ' 封到你自己的信箱，共 ' + r.fileCount + ' 份個人 PDF' + (r.missing.length ? '；另有 ' + r.missing.length + ' 份產生不到，沒有附上' : ''),
    lines: r.missing.map(function (m) { return '產生不到｜' + (m.nameTC || names[m.personId] || '（名單上找不到這個人）'); }) };
}
