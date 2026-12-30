// 第一百三十輪批次 LD 組：寄出結果電郵之前先更新「職事表現況」；沒有列出的季度要寫明。
// 執行方式：node tests/round130_ld_status_before_mail.test.js
//
//   LD1　次序：執行 → 更新現況 → 寄出結果
//   LD2　更新不到、時間不夠 ⇒ 動作照樣完成、電郵照寄，並註明現況未更新；下一次檢查立即補上
//   LD3　更新途中整次執行被終止 ⇒ 之後仍然會寄出結果，只寄一次
//   LD4　沒有列出的季度一定寫明

const { buildChatInboxScene, SELF, AMY } = require('./helpers/chat_inbox_scene.js');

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

const ADD = '名單－加入｜姓名=假戊｜崗位=領詩';
const ADD2 = '名單－加入｜姓名=假己｜崗位=領詩';
const NOTE = /【職事表現況】\n「職事表現況」仍未更新/;
const doc = (sc) => sc.drive.files[sc.props.CHAT_STATUS_DOC_ID];
const result = (sc) => JSON.parse(sc.props.CHAT_STATUS_RESULT);
const has = (sc, name) => new RegExp('名單｜領詩｜[^\\n]*' + name).test(doc(sc) ? doc(sc).text : '');
const unsent = (sc) => Object.keys(sc.props).filter((k) => /^CHAT_INBOX_UNSENT_/.test(k));
// 記下每封信寄出的一刻，現況文件是不是已經有這次的改動
const open = () => {
  const sc = buildChatInboxScene(); const g = sc.gas; sc.config('CHAT_INBOX_MODE', 'FILES'); sc.user = '';
  g.chatInboxCheck_();   // 先有一份現況文件
  sc.seen = []; const send = g.sendChatSelfMail_;
  g.sendChatSelfMail_ = function () { sc.seen.push(has(sc, '假戊')); return send.apply(null, arguments); };
  // 更新開始時，這次執行已經用了多少秒
  const due = g.refreshChatStatusDocIfDue_; sc.used = 0;
  g.refreshChatStatusDocIfDue_ = (started, now) => due(started - sc.used * 1000, now);
  return sc;
};

console.log('\n=== LD1 次序 ===');
{
  const sc = open(); sc.drop(sc.batch([ADD])); const r = sc.gas.chatInboxCheck_();
  same('★★★★★★ 寄出結果的一刻，現況已經有這次的改動', [r.handled, sc.seen, sc.mails.length], [1, [true], 1]);
  check('★★★★★★ 已更新 ⇒ 電郵沒有「未更新」', !/未更新/.test(sc.mails[0].body), sc.mails[0].body.slice(-400));
  same('★★★★★★ 寄信本身不會令現況又要再更新', [sc.props.CHAT_STATUS_DIRTY, unsent(sc)], [undefined, []]);
  same('★★★★★ 之後沒有工作 ⇒ 不再寄', [sc.gas.chatInboxCheck_().handled, sc.mails.length], [0, 1]);
  const two = open(); two.drop(two.batch([ADD]) + '\n' + two.batch([ADD2], 'B2')); let n = 0;
  const real = two.gas.refreshChatStatusDoc_; two.gas.refreshChatStatusDoc_ = (s) => { n++; return real(s); };
  two.gas.chatInboxCheck_();
  same('★★★★★★ 幾批一起做 ⇒ 只更新一次，每批各寄一封', [n, two.mails.map((m) => m.subject.split('｜').pop()), two.seen], [1, ['批次 B1', '批次 B2'], [true, true]]);
  const now = open(); now.config('CHAT_INBOX_MODE', 'OFF'); now.gas.resetChatInboxMirror_(); now.drop(now.batch([ADD])); now.user = SELF;
  const m = now.gas.apiCheckChatInboxNow();
  same('★★★★★★〔現在檢查一次〕亦是先更新才寄', [now.seen, /「職事表現況」已更新/.test(m.message)], [[true], true]);
  const err = open(); err.gas.executeChatCommands_ = () => { throw new Error('假的錯誤'); }; err.drop(err.batch([ADD])); err.gas.chatInboxCheck_();
  same('★★★★★★ 執行時出錯的一批，亦照樣寄出通知一次', [err.mails.length, err.mails[0].to, /執行時出錯：假的錯誤/.test(err.mails[0].body), unsent(err)], [1, AMY, true, []]);
}

console.log('\n=== LD2 更新不到 ===');
{
  const sc = open(); sc.drive.fail['Files.update'] = '雲端硬碟暫時不能用'; sc.drop(sc.batch([ADD])); sc.gas.chatInboxCheck_();
  same('★★★★★★ 更新失敗 ⇒ 動作照樣完成，電郵照寄', [sc.log()[0].Status, sc.inboxLog()[0].split('|')[4], sc.mails.length], ['已執行', '已完成', 1]);
  check('★★★★★★ 電郵註明現況未更新及原因', NOTE.test(sc.mails[0].body) && /雲端硬碟暫時不能用/.test(sc.mails[0].body), sc.mails[0].body.slice(-500));
  const boom = open(); boom.gas.refreshChatStatusDocIfDue_ = () => { throw new Error('壞了'); }; boom.drop(boom.batch([ADD])); boom.gas.chatInboxCheck_();
  same('★★★★★★ 更新時拋錯 ⇒ 亦一樣', [boom.log()[0].Status, boom.mails.length, NOTE.test(boom.mails[0].body)], ['已執行', 1, true]);

  const late = open(); late.used = 210; late.drop(late.batch([ADD])); late.gas.chatInboxCheck_();
  same('★★★★★★ 時間不夠 ⇒ 不更新（不可以超過執行時限），電郵照寄並註明', [late.seen, NOTE.test(late.mails[0].body), /用時較長/.test(late.mails[0].body)], [[false], true, true]);
  late.used = 0; late.gas.chatInboxCheck_();
  same('★★★★★★ 下一次檢查立即補上，不用等 10 分鐘', [has(late, '假戊'), late.props.CHAT_STATUS_DIRTY, late.mails.length], [true, undefined, 1]);
  const mid = open(); mid.used = 180; mid.drop(mid.batch([ADD])); mid.gas.chatInboxCheck_();
  same('★★★★★★ 仍有時間更新一季 ⇒ 先更新剛處理的一季', mid.seen, [true]);

  // 這一季讀不到 ⇒ 文件更新了，但不包括這一批
  const part = open(); const build = part.gas.buildChatSituation_; part.gas.buildChatSituation_ = (q, o) => { if (q === '2099T1') throw new Error('壞'); return build(q, o); };
  part.drop(part.batch([ADD])); part.gas.chatInboxCheck_();
  check('★★★★★★ 文件更新了，但這一季讀不到 ⇒ 照樣註明', NOTE.test(part.mails[0].body) && /這一季/.test(part.mails[0].body.split('【職事表現況】')[1]), part.mails[0].body.slice(-400));
  // 在介面〔貼上指令〕：不會令畫面等候，只註明
  const ui = open(); ui.user = SELF; ui.run(ui.batch([ADD], 'U1')); ui.gas.apiChatSendResultMail('2099T1', 'U1');
  check('★★★★★ 介面執行的一批 ⇒ 電郵註明現況仍未更新', NOTE.test(ui.mails[0].body), ui.mails[0].body.slice(-400));
}

console.log('\n=== LD3 更新途中被終止 ===');
{
  const sc = open(); const g = sc.gas; const f = g.finishChatInboxCheck_;
  g.finishChatInboxCheck_ = () => null;   // 整次執行超過時限，更新和寄信都沒有做
  sc.drop(sc.batch([ADD])); g.chatInboxCheck_(); g.finishChatInboxCheck_ = f;
  same('★★★★ 停下時：已執行，未寄信，有記下', [sc.log()[0].Status, sc.mails.length, unsent(sc).length], ['已執行', 0, 1]);
  g.chatInboxCheck_();
  same('★★★★★★ 可能仍在執行 ⇒ 未夠時間，不代寄', sc.mails.length, 0);
  const key = unsent(sc)[0]; const rec = JSON.parse(sc.props[key]); rec.at -= 11 * 60000; sc.props[key] = JSON.stringify(rec);
  const order = []; const send = g.sendChatSelfMail_; g.sendChatSelfMail_ = function () { order.push('寄'); return send.apply(null, arguments); };
  const due = g.refreshChatStatusDocIfDue_; g.refreshChatStatusDocIfDue_ = (a, b) => { order.push('更新'); return due(a, b); };
  g.chatInboxCheck_(); g.chatInboxCheck_();
  same('★★★★★★ 之後補寄，只寄一次，而且先寄（不會再卡在更新）', [sc.mails.length, order[0], unsent(sc), sc.mails[0].to], [1, '寄', [], AMY]);
  check('★★★★★ 內容不可以有提交人的電郵以外的收件人；記下的資料沒有電郵', !/@/.test(JSON.stringify(rec)), rec);
}

{
  // 真正的 Script Properties 一格最多 9 KB：錯誤訊息很長，亦要寄得出
  const sc = open(); sc.gas.executeChatCommands_ = () => { throw new Error('長'.repeat(20000)); }; sc.drop(sc.batch([ADD])); sc.gas.chatInboxCheck_();
  same('★★★★★★ 錯誤訊息很長 ⇒ 照樣寄出通知，紀錄是失敗', [sc.mails.length, sc.inboxLog()[0].split('|')[4]], [1, '失敗']);
}

console.log('\n=== LD4 沒有列出的季度 ===');
{
  const sc = open(); const g = sc.gas; g.buildChatSituation_ = (q) => '內容 ' + q;
  g.refreshChatStatusDoc_(Date.now() - 230000); const text = doc(sc).text;
  same('★★★★★★ 時間不夠 ⇒ 每一季沒有列出的都有標題及說明', ['2099T2', '2099T3'].map((q) => new RegExp('════════ ' + q + ' ════════\\n\\n（這次時間不夠，沒有列出這一季').test(text)), [true, true]);
  same('★★★★★★ 結果亦記下包括哪幾季', [result(sc).quarters, result(sc).skipped], [['2099T1'], ['2099T2', '2099T3']]);
  g.chatInboxCheck_();
  same('★★★★★★ 是因為前面的工作用了時間 ⇒ 下一次檢查立即補上', [/內容 2099T3/.test(doc(sc).text), /沒有列出/.test(doc(sc).text), sc.props.CHAT_STATUS_DIRTY], [true, false, undefined]);
  g.listQuarterRowsForSelect_ = () => ['2097T1', '2097T2', '2097T3', '2098T4', '2099T1', '2099T2'].map((q) => ({ quarterId: q, startDate: q.slice(0, 4) + '-' + String(q.slice(5) * 3 - 2).padStart(2, '0') + '-01' }));
  const row = (n, q) => ({ sheetRow: n, updatedAt: '2099-01-01 00:00:0' + n, fileName: 'f' + n, batch: 'B' + n, logBatch: '', quarterId: q, status: '已完成', note: '' });
  g.readChatInboxLog_ = () => [row(1, '2097T1'), row(2, '2097T3'), row(3, '2097T2')];
  g.refreshChatStatusDoc_();
  check('★★★★★★ 最多四季：多出來的季度寫明沒有列出，不可以靜靜漏去', /沒有列出的季度｜2097T3、2097T1（文件最多列出 4 季/.test(doc(sc).text), doc(sc).text.slice(0, 500));
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : '\n失敗 ' + fail + ' 項');
if (fail > 0) process.exitCode = 1;
