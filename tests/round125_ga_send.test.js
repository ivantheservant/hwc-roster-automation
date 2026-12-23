// 第一百二十五輪批次 GA 組：〔貼上指令〕寄出職事表及發佈公開連結（全部要兩步）
// 執行方式：node tests/round125_ga_send.test.js
//
//   GA1　第一步只回覆，不寄出：版本、收件人、寄不到的人、附件、測試模式、確認碼
//   GA2　用指令寄和用按鈕寄，SendLog 逐行相同（四個按鈕）
//   GA3　確認碼：錯、過期、用過、別的動作、版本或收件人改變 ⇒ 不寄
//   GA4　寄給指定的人：只可以寫名單內的姓名
//   GA5　前置檢查：未儲存、公開連結、欠個人 PDF、已正式發出、上一次未寄完
//   GA6　分段：時間用完就停、繼續、中途中斷不重複寄、過期、改動後重發先產生 PDF
//   GA7　發佈公開連結
//   GA8　畫面：逐段做到完成；中途出錯可以繼續
//   GA9　不寫出電郵、人員編號、連結

const { buildChatSendScene, SELF } = require('./helpers/chat_send_scene.js');
const { D } = require('./helpers/chat_roster_scene.js');
const { makeUi } = require('./helpers/chat_ui.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1800));
}
const same = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want });
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有執行完'); process.exitCode = 1; } });

const Q = '2099T1';
const reasonOf = (r) => r.rows[0].reason;
const status = (r) => r.rows[0].statusText;
const last = (steps) => steps[steps.length - 1];
// 和寄出窗按〔寄出〕時相同的選項（ScriptSendPaper.html）
const uiOptions = (g, mode, kind, keys, extra) => { const d = g.buildSendOptionDefaultsByKind_()[kind]; return { allowUnsaved: false, recipientScope: 'PICK', sendMode: mode,
  attachType: d.attachType || 'NONE', includeIcs: !!d.includeIcs, pickedKeys: keys, extraEmails: extra || [], extraEmailsRaw: '' }; };
const official = (sc) => sc.gas.apiStep4Confirm(Q, uiOptions(sc.gas, 'ALL', 'OFFICIAL', sc.gas.apiGetSendAllRecipients(Q, 'OFFICIAL').pickedKeys));
const change = (sc) => { sc.put(D[0], 'READ#1', '假戊'); const r = sc.gas.apiSaveAndConfirmExecute(Q, { decisions: [], confirmedRequestRows: [] }); if (r.versionNo !== 2) throw new Error('存不到第 2 版'); };

console.log('\n=== GA1 第一步只回覆 ===');
{
  const sc = buildChatSendScene();
  const before = sc.sheetText(sc.S.SEND_LOG);
  const plan = sc.gas.apiChatCommandPlan(Q, sc.batch(['寄給堂委執事'], 'P1'));
  check('★★★★★★ 〔核對〕寫明第一步不會改動任何資料、版本、人數、測試模式', /^第一步，只取得確認碼，不會改動任何資料。影響：寄出第 1 版（審閱本）給 6 位。現時是測試模式：不會真的寄出/.test(plan.rows[0].reason), plan.rows[0].reason);
  const r = sc.say('寄給堂委執事');
  same('★★★★★★ 等候確認，沒有寄出，沒有登記工作', [status(r), sc.sheetText(sc.S.SEND_LOG) === before, r.job, sc.props], ['等候確認', true, null, {}]);
  check('★★★★★★ 有 4 位確認碼、測試模式及下一步寫法', /現時是測試模式：不會真的寄出.*確認碼是 (\d{4})（30 分鐘內有效）.*寄給堂委執事｜內容=確認碼 \1$/.test(reasonOf(r)), reasonOf(r));
  const c = sc.gas.apiGetSendCommitteeRecipients(Q);
  same('★★★★★★ 收件人和按鈕的名單相同（連同自己）', r.rows[0].lines.slice(0, 2), ['版本｜第 1 版', '收件人（6 位）｜' + c.pickedKeys.map((k) => c.items.filter((i) => i.key === k)[0].displayName).join('、') + '、你自己']);
  check('★★★★★ 寫明附件、日曆檔、空格', ['附件｜不附', '日曆檔｜', '提示｜這一版還有 2 格沒有人：1 月 4 日「讀經」'].every((x) => r.rows[0].lines.some((l) => l.indexOf(x) === 0)), r.rows[0].lines);
  const all = sc.say('給所有人');
  check('★★★★★★ 寄不到的人逐個寫出', all.rows[0].lines.indexOf('沒有電郵，寄不到｜假庚（1 位，要印紙本）') !== -1, all.rows[0].lines);
  check('★★★★★ 給所有人：寫明之後就定稿', all.rows[0].lines.some((l) => /寄出之後這一季就定稿/.test(l)));
  sc.config('DRY_RUN', false);
  check('★★★★★★ 不是測試模式 ⇒ 寫明會真的寄出', /現時不是測試模式：會真的寄出電郵，不可以收回/.test(reasonOf(sc.say('寄給堂委執事'))));
  sc.config('DRY_RUN', true);
  sc.config('MAIL_REDIRECT_ALL_TO', 'redirect@example.invalid');
  const red = sc.say('寄給堂委執事');
  check('★★★★★★ 有轉寄設定 ⇒ 寫明收件人本人不會收到，不寫地址', /收件人本人不會收到/.test(reasonOf(red)) && JSON.stringify(red).indexOf('redirect@') === -1, reasonOf(red));
}

console.log('\n=== GA2 和按鈕寄出的結果相同 ===');
{
  const cases = [
    ['寄給堂委執事', null, (g) => { const r = g.apiGetSendCommitteeRecipients(Q); return g.apiStep2Confirm(Q, uiOptions(g, 'COMMITTEE', 'REVIEW', r.pickedKeys, r.extraEmails)); }],
    ['給所有人', null, (g, sc) => official(sc)],
    ['寄給指定的人｜姓名=假乙、假丁', null, (g) => g.apiStep2Confirm(Q, uiOptions(g, 'PICK', 'REVIEW', ['P9702', 'P9704']))],
    ['給變動的人', (sc) => { official(sc); change(sc); }, (g) => g.apiStep5SendConfirm(Q, '', uiOptions(g, 'CHANGED', 'RESEND', g.apiGetSendChangedRecipients(Q).pickedKeys))],
    ['給所有人（正式發出之後）', (sc) => { official(sc); change(sc); }, (g) => g.apiStep5SendConfirm(Q, '', uiOptions(g, 'ALL', 'RESEND', g.apiGetSendAllRecipients(Q, 'RESEND').pickedKeys))],
    ['寄給指定的人（正式發出之後）｜姓名=假乙', (sc) => { official(sc); }, (g) => g.apiStep5SendConfirm(Q, '', uiOptions(g, 'PICK', 'RESEND', ['P9702']))]
  ];
  cases.forEach(([row, prepare, viaUi]) => {
    const text = row.replace('（正式發出之後）', '');
    const a = buildChatSendScene(); const b = buildChatSendScene();
    if (prepare) { prepare(a); prepare(b); }
    const n = a.sendLog().length;
    const sent = a.send(text, text.split('｜')[0]);
    const r = viaUi(b.gas, b);
    same('★★★★★★ ' + row + '：SendLog 逐行相同（' + (b.sendLog().length - n) + ' 行）', a.sendLog(), b.sendLog());
    same('★★★★★★ ' + row + '：進度相同', a.gas.getQuarterStage_(Q), b.gas.getQuarterStage_(Q));
    check('★★★★★★ ' + row + '：回覆寫明模擬、未寄、失敗的人數', last(sent.steps).ok && b.sendLog().length > n
      && last(sent.steps).row.reason.indexOf('測試模式，沒有真的寄出任何電郵：模擬 ' + r.dryRun + ' 位、未寄 0 位、失敗 0 位') === 0, [sent, r]);
  });
  const sc = buildChatSendScene();
  const x = sc.send('寄給堂委執事');
  same('★★★★★★ 寄給哪些人（自己寫「你自己」）', last(x.steps).row.lines, ['模擬（6 位）｜假乙、假丙、假丁、假己、辦公室、你自己']);
  const log = sc.log().filter((r) => r[sc.C.CHAT_COMMAND_LOG.BATCH_ID] === x.second.rows[0].batch)[0];
  same('★★★★★★ 紀錄寫回同一行', [log[sc.C.CHAT_COMMAND_LOG.STATUS], log[sc.C.CHAT_COMMAND_LOG.REPLY]], ['已執行', [last(x.steps).row.reason].concat(last(x.steps).row.lines).join('\n')]);
  same('★★★★★★ 再寄一次：只列出這一次寄給的人', last(sc.send('寄給堂委執事').steps).row.lines, last(x.steps).row.lines);
  same('★★★★★ 做完之後沒有剩下工作', [sc.props.CHAT_JOB_2099T1, sc.gas.describeChatJob_(Q)], [undefined, null]);
  const back = sc.plan(sc.batch(['還原批次｜內容=' + x.second.rows[0].batch], 'Z1')).rows[0];
  check('★★★★★ 還原批次：寫明已經寄出，不可以收回', back.status === 'BAD' && /已經寄出或發佈，不可以收回/.test(back.lines.join()), back);
}

console.log('\n=== GA3 確認碼 ===');
{
  const sc = buildChatSendScene();
  const code = sc.codeOf(sc.say('寄給堂委執事'));
  const wrong = String(1000 + (Number(code) - 1000 + 1) % 9000);
  const none = (label, r, re) => same(label, [r.executed, re.test(reasonOf(r)), sc.sendLog().length, sc.props], [false, true, 0, {}]);
  none('★★★★★★ 確認碼不對 ⇒ 不寄', sc.say('寄給堂委執事｜內容=確認碼 ' + wrong), /確認碼不對/);
  none('★★★★★★ 用在另一個寄出動作 ⇒ 不寄', sc.say('給所有人｜內容=確認碼 ' + code), /沒有等候確認的「給所有人」/);
  const mixed = sc.run(sc.batch(['寄給堂委執事｜內容=確認碼 ' + code, '檢查我的改動'], 'M1'));
  same('★★★★★★ 同一批有其他指令 ⇒ 不寄', [status(mixed), /要自己一批/.test(reasonOf(mixed)), mixed.job, sc.sendLog().length], ['不合格', true, null, 0]);
  const key = Object.keys(sc.cache).filter((k) => /^chat_confirm_/.test(k))[0];
  const saved = JSON.parse(sc.cache[key]);
  sc.cache[key] = JSON.stringify(Object.assign({}, saved, { expiresAt: Date.now() - 1 }));
  none('★★★★★★ 過了 30 分鐘 ⇒ 不寄', sc.say('寄給堂委執事｜內容=確認碼 ' + code), /已經過了 30 分鐘/);
  sc.cache[key] = JSON.stringify(saved);
  const ok = sc.say('寄給堂委執事｜內容=確認碼 ' + code);
  sc.finishJobs();
  const n = sc.sendLog().length;
  const again = sc.say('寄給堂委執事｜內容=確認碼 ' + code);
  same('★★★★★★ 用過一次就失效', [status(ok), again.executed, /沒有等候確認/.test(reasonOf(again)), sc.sendLog().length], ['未完成', false, true, n]);

  const CHANGES = [
    ['職事表儲存成新一版', (s) => change(s)],
    ['收件人的電郵改了', (s) => { const N = s.C.NAME_MAPPING; const sh = s.ss.getSheetByName(s.S.NAME_MAPPING); const h = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
      for (let r = 3; r <= sh.getLastRow(); r++) if (sh.getRange(r, 1).getValue() === 'P9702') sh.getRange(r, h.indexOf(N.EMAIL) + 1).setValue('new@example.invalid'); }],
    ['由測試模式改為真正寄出', (s) => s.config('DRY_RUN', false)],
    ['加了轉寄設定', (s) => s.config('MAIL_REDIRECT_ALL_TO', 'redirect@example.invalid')]
  ];
  CHANGES.forEach(([label, act]) => {
    const s = buildChatSendScene();
    const c = s.codeOf(s.say('寄給堂委執事'));
    act(s);
    const r = s.say('寄給堂委執事｜內容=確認碼 ' + c);
    same('★★★★★★ 取得確認碼之後' + label + ' ⇒ 失效，不寄', [r.executed, /確認碼已經失效/.test(reasonOf(r)), s.sendLog().length], [false, true, 0]);
  });
}

console.log('\n=== GA4 寄給指定的人 ===');
{
  const sc = buildChatSendScene();
  const plan = (row) => sc.plan(sc.batch([row], 'P1')).rows[0];
  const bad = (label, row, re) => { const r = plan(row); check(label, r.status === 'BAD' && re.test(r.reason), r); };
  bad('★★★★★★ 寫電郵地址 ⇒ 不接受', '寄給指定的人｜姓名=p9702@example.invalid', /只可以寫姓名，不可以寫電郵地址/);
  bad('★★★★★★ 全形的 ＠ 亦不接受', '寄給指定的人｜姓名=p9702＠example.invalid', /不可以寫電郵地址/);
  bad('★★★★★ 沒有寫姓名', '寄給指定的人', /沒有寫明寄給誰/);
  bad('★★★★★★ 名單上沒有這個人', '寄給指定的人｜姓名=假乙、不存在', /不存在/);
  bad('★★★★★ 同名的人不可以代為選擇', '寄給指定的人｜姓名=假辛', /假辛/);
  bad('★★★★★★ 只寫了沒有電郵的人', '寄給指定的人｜姓名=假庚', /沒有一位有電郵/);
  bad('★★★★★ 其他寄出動作不可以寫姓名', '給所有人｜姓名=假乙', /不用寫姓名/);
  bad('★★★★★ 第二次再寫姓名 ⇒ 不接受', '寄給指定的人｜姓名=假乙｜內容=確認碼 1234', /不用再寫姓名/);
  const r = plan('寄給指定的人｜姓名=阿甲, 假乙；假庚');
  same('★★★★★★ 別名認得；沒有電郵的寫明寄不到', [r.status, r.lines.slice(1, 3)], ['READY', ['收件人（2 位）｜假甲、假乙', '沒有電郵，寄不到｜假庚（1 位，要印紙本）']]);
  same('★★★★ 固定收件人可以寫名稱；重複的只算一次', plan('寄給指定的人｜姓名=辦公室、辦公室').lines[1], '收件人（1 位）｜辦公室');
  const twin = buildChatSendScene();
  const er = twin.ss.getSheetByName(twin.S.EMAIL_RECIPIENTS);
  er.getRange(3, er.getRange(2, 1, 1, er.getLastColumn()).getValues()[0].indexOf(twin.C.EMAIL_RECIPIENTS.DISPLAY_NAME) + 1).setValue('假乙');
  const t = twin.plan(twin.batch(['寄給指定的人｜姓名=假乙'], 'P1')).rows[0];
  check('★★★★★★ 收件人名單有兩個同名的 ⇒ 不代為選擇', t.status === 'BAD' && /有 2 個收件人都叫「假乙」/.test(t.reason), t);
}

console.log('\n=== GA5 前置檢查 ===');
{
  const row = (sc, text) => sc.plan(sc.batch([text], 'P1')).rows[0];
  const un = buildChatSendScene();
  un.put(D[0], 'READ#1', '假戊');
  ['寄給堂委執事', '給所有人', '寄給指定的人｜姓名=假乙'].forEach((t) => { const r = row(un, t); check('★★★★★★ 有未儲存的改動 ⇒ ' + t.split('｜')[0] + '不可以寄', r.status === 'BAD' && /你在表上改了 1 格。先按「儲存」/.test(r.reason), r); });
  const sc = buildChatSendScene();
  const c = row(sc, '給變動的人');
  check('★★★★★★ 未正式發出 ⇒ 給變動的人不可以用，原因和按鈕相同', c.status === 'BAD' && c.reason.indexOf(sc.gas.RESEND_NEEDS_OFFICIAL_TEXT || '〔給所有人〕') !== -1, c);
  const has = sc.gas.findPublicLinkRow_;
  sc.gas.findPublicLinkRow_ = () => ({ fileUrl: '' });
  const link = row(sc, '寄給堂委執事');
  check('★★★★★★ 沒有公開連結 ⇒ 審閱本不可以寄，寫明用甚麼指令', link.status === 'BAD' && /「發佈公開連結」/.test(link.reason), link);
  sc.gas.findPublicLinkRow_ = has;
  const plan4 = sc.gas.planStep4MissingPdf_;
  sc.gas.planStep4MissingPdf_ = () => ({ applicable: true, total: 5, missing: [{ nameTC: '假甲' }, { nameTC: '假乙' }, { nameTC: '假丙' }], gate: { blocked: true, message: '', maxRatio: 0.1 } });
  const pdf = row(sc, '給所有人');
  check('★★★★★★ 欠太多個人 PDF ⇒ 不可以寄', pdf.status === 'BAD' && /還欠 3 份個人 PDF/.test(pdf.reason), pdf);
  sc.gas.planStep4MissingPdf_ = plan4;
  official(sc);
  const still = row(sc, '給變動的人');
  check('★★★★★★ 正式發出之後沒有人改過 ⇒ 給變動的人不用寄，沒有確認碼', still.status === 'SAME' && /沒有人的安排改過，不用寄/.test(still.reason), still);
  sc.props.PENDING_SEND_BATCH = JSON.stringify({ id: 'SB-X', quarterId: '2098T3', versionNo: 3, stage: 'REVIEW', kind: 'STAGE', total: 9, recipientKeys: [] });
  const p = row(sc, '寄給堂委執事');
  check('★★★★★★ 上一次寄出未完成 ⇒ 不可以另開一批', p.status === 'BAD' && /2098T3 第 3 版，還有 9 位未寄/.test(p.reason), p);
  const none = buildChatSendScene({ noVersion: true });
  check('★★★★★ 未有職事表 ⇒ 不可以寄', /未有職事表/.test(row(none, '給所有人').reason));
}

console.log('\n=== GA6 分段 ===');
{
  const slow = (sc, ms) => { const f = sc.gas.deliverOne_; sc.gas.deliverOne_ = function () { const t = Date.now(); while (Date.now() - t < ms) { /* 模擬每封的時間 */ } return f.apply(null, arguments); }; };
  const sc = buildChatSendScene(); const ui = buildChatSendScene();
  sc.config('SEND_TIME_BUDGET_MS', 120); slow(sc, 50);
  const r = sc.send('給所有人');
  official(ui);
  check('★★★★★★ 時間用完就停，逐段繼續；每段寫明已處理及未寄', r.steps.length > 1 && r.steps.slice(0, -1).every((s) => !s.done && s.row.statusText === '未完成' && /已處理 \d+／7 位，還有 \d+ 位未寄/.test(s.row.reason)), r.steps.map((s) => s.message));
  const names = (x) => x.sendLog().map((l) => l.split('|').slice(0, 7).join('|'));
  same('★★★★★★ 分段寄出和一次寄完，收件人相同，沒有重複', names(sc), names(ui));
  check('★★★★★★ 完成時寫全部人數', /模擬 7 位、未寄 0 位、失敗 0 位/.test(last(r.steps).message) && /^模擬（7 位）｜/.test(last(r.steps).row.lines[0]), last(r.steps));

  const cut = buildChatSendScene();
  const first = cut.say('寄給堂委執事');
  cut.say('寄給堂委執事｜內容=確認碼 ' + cut.codeOf(first));
  const job = JSON.parse(cut.props.CHAT_JOB_2099T1); job[0].sending = true; cut.props.CHAT_JOB_2099T1 = JSON.stringify(job);
  const s = cut.gas.apiChatJobContinue(Q);
  same('★★★★★★ 上一段中途中斷、沒有批次紀錄 ⇒ 不由頭再寄', [s.done, s.ok, /以免重複/.test(s.message), cut.sendLog().length], [true, false, true, 0]);

  const late = (label, act, re) => {
    const x = buildChatSendScene();
    x.say('寄給堂委執事｜內容=確認碼 ' + x.codeOf(x.say('寄給堂委執事')));
    act(x);
    const y = x.gas.apiChatJobContinue(Q);
    same('★★★★★★ ' + label, [y.done, y.ok, re.test(y.message), x.sendLog().length], [true, false, true, 0]);
  };
  late('確認之後儲存了新一版才繼續 ⇒ 不寄', (x) => change(x), /版本已經改變，沒有寄出任何電郵/);
  late('確認之後過了 30 分鐘才繼續 ⇒ 不寄', (x) => { const j = JSON.parse(x.props.CHAT_JOB_2099T1); j[0].expiresAt = Date.now() - 1; x.props.CHAT_JOB_2099T1 = JSON.stringify(j); }, /已經過了 30 分鐘，沒有寄出任何電郵/);
  late('寄出一刻的前置檢查不通過（有未儲存的改動）⇒ 不寄，寫明原因', (x) => x.put(D[0], 'READ#1', '假戊'), /儲存/);

  const busy = buildChatSendScene();
  const c1 = busy.codeOf(busy.say('寄給堂委執事'));
  const c2 = busy.codeOf(busy.say('給所有人'));
  busy.say('寄給堂委執事｜內容=確認碼 ' + c1);
  const blocked = busy.say('給所有人｜內容=確認碼 ' + c2);
  check('★★★★★★ 有未完成的工作 ⇒ 不可以另開一批', status(blocked) === '失敗' && /「寄給堂委執事」還未完成/.test(reasonOf(blocked)), blocked.rows);
  same('★★★★★ 之後仍然可以繼續原來的一批', [last(busy.finishJobs()).ok, busy.sendLog().every((l) => /\|REVIEW\|/.test(l))], [true, true]);
  let err = '';
  try { busy.gas.apiChatJobContinue(Q); } catch (e) { err = e.message; }
  check('★★★★ 沒有未完成的工作 ⇒ 寫明', /沒有未完成的指令/.test(err), err);

  const pdf = buildChatSendScene();
  official(pdf); change(pdf);
  const n = pdf.sendLog().length;
  const calls = [];
  pdf.gas.apiStep5GeneratePdfs_locked_ = (q, t, o) => { calls.push(o.sendMode); return { done: calls.length >= 3, doneCount: calls.length, totalPeople: 3, failedCount: 0, errors: [] }; };
  const p = pdf.send('給變動的人');
  same('★★★★★★ 改動後重發：先逐段產生 PDF，齊全之後才寄', [p.steps.slice(0, 3).map((x) => x.row.reason), calls.length, last(p.steps).ok, pdf.sendLog().length > n],
    [['寄出之前先產生個人 PDF：1／3 份', '寄出之前先產生個人 PDF：2／3 份', '個人 PDF 已經齊全，開始寄出'], 3, true, true]);
  const broke = buildChatSendScene();
  official(broke); change(broke);
  const m = broke.sendLog().length;
  broke.gas.apiStep5GeneratePdfs_locked_ = () => ({ done: true, doneCount: 2, totalPeople: 3, failedCount: 1, errors: [{ personId: 'P9702', nameTC: '假乙', message: '範本讀不到' }] });
  const b = last(broke.send('給變動的人').steps);
  same('★★★★★★ 有 PDF 產生失敗 ⇒ 不寄，寫明是誰', [b.ok, /1 份個人 PDF 產生失敗，沒有寄出任何電郵/.test(b.message), b.row.lines, broke.sendLog().length], [false, true, ['產生失敗｜假乙｜範本讀不到'], m]);

  const miss = buildChatSendScene();
  const d = miss.gas.deliverOne_;
  miss.gas.deliverOne_ = function (r) { const o = d.apply(null, arguments); if (r.personId === 'P9702') { o.status = 'FAILED'; o.errorMessage = '寄不到'; } return o; };
  const f = last(miss.send('寄給堂委執事').steps);
  check('★★★★★★ 有人寄失敗 ⇒ 寫明是誰，不說成完成', f.ok === false && f.row.statusText === '失敗' && f.row.lines.some((l) => /^失敗（1 位）｜假乙$/.test(l)), f);
}

console.log('\n=== GA7 發佈公開連結 ===');
{
  const sc = buildChatSendScene();
  const n = sc.published;
  const first = sc.say('發佈公開連結');
  same('★★★★★★ 第一步不發佈', [status(first), sc.published], ['等候確認', n]);
  const r = sc.say('發佈公開連結｜內容=確認碼 ' + sc.codeOf(first));
  same('★★★★★★ 確認之後和按鈕用同一支函式發佈最新一版', [r.ok, status(r), reasonOf(r), sc.published], [true, '已執行', '已把公開連結更新到第 1 版', n + 1]);
  check('★★★★★★ 回覆不寫連結', JSON.stringify([first, r]).indexOf('https') === -1);
  sc.gas.publishPublicRoster_ = () => { throw new Error('雲端硬碟暫時沒有回應'); };
  const f = sc.say('發佈公開連結｜內容=確認碼 ' + sc.codeOf(sc.say('發佈公開連結')));
  same('★★★★★ 失敗 ⇒ 照實寫明', [f.ok, status(f), /暫時沒有回應/.test(reasonOf(f))], [false, '失敗', true]);
}

async function uiTests() {
  console.log('\n=== GA8 畫面 ===');
  const sc = buildChatSendScene();
  const e = makeUi(sc);
  const go = async (row, id) => { e.ui.openChatCommand(); e.paste(sc.batch([row], id)); await e.press('核對'); await e.press(/^執行/); };
  await go('寄給堂委執事', 'U1');
  const code = /確認碼是 (\d{4})/.exec(e.body())[1];
  check('★★★★★★ 第一步：畫面有確認碼及收件人，沒有寄出', /收件人（6 位）/.test(e.body()) && sc.sendLog().length === 0, e.body());
  sc.config('SEND_TIME_BUDGET_MS', 120);
  const f = sc.gas.deliverOne_;
  sc.gas.deliverOne_ = function () { const t = Date.now(); while (Date.now() - t < 50) { /* 模擬每封的時間 */ } return f.apply(null, arguments); };
  await go('寄給堂委執事｜內容=確認碼 ' + code, 'U2');
  check('★★★★★★ 第二步：自動逐段做到完成', e.calls.filter((x) => x === 'apiChatJobContinue').length > 1 && sc.sendLog().length === 6 && e.title() === '指令已經執行'
    && /已執行 1 項。/.test(e.body()) && /模擬 6 位、未寄 0 位、失敗 0 位/.test(e.body()) && !/未完成/.test(e.body()), [e.title(), e.body()]);
  await e.press('複製結果');
  check('★★★★★ 〔複製結果〕是最後的結果', /U2 第 1 行｜已執行｜寄給堂委執事｜測試模式/.test(e.copied[e.copied.length - 1]), e.copied[e.copied.length - 1].slice(0, 300));

  await go('給所有人', 'U3');
  const c2 = /確認碼是 (\d{4})/.exec(e.body())[1];
  const real = sc.gas.apiChatJobContinue;
  let k = 0;
  sc.gas.apiChatJobContinue = (q) => { if (++k === 2) throw new Error('連線中斷'); return real(q); };
  await go('給所有人｜內容=確認碼 ' + c2, 'U4');
  check('★★★★★★ 中途出錯 ⇒ 寫明，並有〔繼續未完成的指令〕', /中途停止：[\s\S]*連線中斷/.test(e.body()) && !!e.button('繼續未完成的指令'), e.body());
  e.ui.openChatCommand();
  await e.press('最近的批次');
  check('★★★★★★ 重新打開之後，〔最近的批次〕仍然可以繼續', /批次 U4 的「給所有人」還未完成/.test(e.body()) && !!e.button('繼續未完成的指令'), e.body());
  e.paste(sc.batch(['檢查我的改動'], 'U5'));
  await e.press('核對');
  check('★★★★★ 〔核對〕之後亦有提示', e.q('chat_.plan').job.batch === 'U4' && e.buttons().filter((b) => b.textContent === '繼續未完成的指令').length > 0 && /還未完成/.test(e.body()));
  await e.press('繼續未完成的指令');
  const got = sc.sendLog().filter((l) => /\|OFFICIAL\|/.test(l));
  same('★★★★★★ 繼續之後全部寄完，沒有重複', [e.title(), got.length, new Set(got).size, sc.gas.describeChatJob_(Q)], ['指令已經執行', 7, 7, null]);
}

function privacyTests() {
  console.log('\n=== GA9 私隱 ===');
  const sc = buildChatSendScene();
  const out = [];
  ['寄給堂委執事', '給所有人', '寄給指定的人｜姓名=假乙'].forEach((t) => { const s = buildChatSendScene(); out.push(s.send(t), s.log().map((r) => { const c = Object.assign({}, r); delete c[s.C.CHAT_COMMAND_LOG.EXECUTED_BY]; return c; }), s.gas.apiGetChatSituation(Q).text); });
  const text = JSON.stringify(out);
  check('★★★★★★ 回覆、紀錄、現況都沒有電郵、人員編號、連結', !/@example|P97\d\d|https?:/.test(text), (/.{60}(@example|P97\d\d|https?:).{40}/.exec(text) || [])[0]);
  check('★★★★ （對照）自己的電郵在 SendLog', sc.send('寄給堂委執事') && sc.sendLog().some((l) => l.indexOf(SELF) !== -1));
}

uiTests().then(() => {
  privacyTests();
  finished = true;
  console.log(fail ? `\n${fail} 項失敗` : '\n全部通過');
  process.exitCode = fail ? 1 : 0;
}).catch((err) => { console.log('FAIL  ' + err.stack); process.exitCode = 1; });
