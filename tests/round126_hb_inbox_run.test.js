// 第一百二十六輪批次 HB 組：AI 助手自動收件——定時檢查及執行
// 執行方式：node tests/round126_hb_inbox_run.test.js
//
//   HB1　沒有新檔案時不打開主試算表
//   HB2　執行結果和〔貼上指令〕相同；身分、稽核、電郵
//   HB3　不可信、被改過、未寫完、讀不到的檔案
//   HB4　只處理一次；相同的批次編號；相同的檔案
//   HB5　一個檔案多批：前一批有問題
//   HB6　拿不到鎖、時間不夠、分段續做、中途停了
//   HB7　兩步確認
//   HB8　其他 api 不可以繞過權限；提交人身分做完還原
//   HB9　開啟、關閉、名單改動

const { buildChatInboxScene, SELF, AMY, BEN, VIEWER, STRANGER, FOLDER } = require('./helpers/chat_inbox_scene.js');
const { D } = require('./helpers/chat_roster_scene.js');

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
// 觸發器：沒有登入者
const open = (o) => { const sc = buildChatInboxScene(o); sc.config('CHAT_INBOX_MODE', 'FILES'); sc.user = ''; return sc; };
const tick = (sc) => { const r = sc.gas.chatInboxCheck_(); if (!r) { const t = stateOf(sc).lastText; if (!sc.quiet) console.log('      ' + t); return { text: t, handled: -1 }; } return r; };
const stateOf = (sc) => JSON.parse(sc.props.CHAT_INBOX_STATE);
const rows = (sc) => sc.log().map((r) => [r.BatchID, r.LineNo, r.Status, r.ExecutedBy].join('|'));
const mailTo = (sc) => sc.mails.map((m) => m.to);
const ADD = '名單－加入｜姓名=假戊｜崗位=領詩';
const ADD2 = '名單－加入｜姓名=假己｜崗位=領詩';
const BAD = '名單－加入｜姓名=沒有這個人｜崗位=領詩';
const UNAV = '不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部';

console.log('\n=== HB1 沒有新檔案 ===');
{
  const sc = open(); const g = sc.gas;
  tick(sc);   // 第一次：讀設定
  const app = g.SpreadsheetApp; let opened = 0;
  g.SpreadsheetApp = { getActiveSpreadsheet: () => { opened++; return app.getActiveSpreadsheet(); }, flush: () => {} };
  const readCfg = g.getConfig_; let cfgReads = 0; g.getConfig_ = (k, d) => { cfgReads++; return readCfg(k, d); };
  same('★★★★★★ 沒有新檔案 ⇒ 不讀主試算表、不讀設定', [tick(sc).text, opened, cfgReads], ['沒有指令檔案', 0, 0]);
  sc.drop('', { ago: 5 });
  same('★★★★★★ 檔案仍是空白 ⇒ 不讀主試算表，下次再看', [tick(sc).text, opened, cfgReads], ['沒有新的檔案；另有 1 個檔案仍未寫完，下次再看', 0, 0]);
  sc.config('CHAT_INBOX_MODE', 'OFF'); g.resetChatInboxMirror_();
  tick(sc); const lists = sc.drive.count('Files.list'); cfgReads = 0;
  same('★★★★★★ 關閉 ⇒ 連資料夾都不看', [tick(sc).text, sc.drive.count('Files.list') - lists, opened, cfgReads], ['自動收件已關閉', 0, 0, 0]);
  const st = stateOf(sc);
  check('★★★★ 記下最後檢查時間及用了多少秒', st.lastAt > 0 && st.lastSeconds >= 0 && st.lastText === '自動收件已關閉');
  st.cfgAt -= 61 * 60000; sc.props.CHAT_INBOX_STATE = JSON.stringify(st); sc.config('CHAT_INBOX_MODE', 'FILES');
  same('★★★★ 設定的副本過了一小時會重新讀', tick(sc).text !== '自動收件已關閉', true);
}
{
  const sc = open(); tick(sc); sc.config('CHAT_INBOX_MODE', 'OFF');   // 副本仍是 FILES
  sc.drop(sc.batch([ADD]));
  same('★★★★★★ 執行之前再讀一次設定：已經關閉就不執行', [tick(sc).text, sc.log().length], ['自動收件已關閉', 0]);
}

console.log('\n=== HB2 執行 ===');
{
  const lines = [ADD, UNAV, '不能服侍－加入｜姓名=假己｜日期=' + D[2] + '｜崗位=全部', '列出資料｜內容=規則'];
  const ui = open(); ui.user = AMY; ui.run(ui.batch(lines));
  const sc = open(); sc.drop('\ufeff' + sc.batch(lines).split('\n').join(' '), { name: '職事表指令 甲' });
  const r = tick(sc);
  same('★★★★★★ 執行一批', [r.handled, sc.inboxLog(), rows(sc)], [1, ['職事表指令 甲|1|B1|B1|已完成'], ['B1|1|已執行|' + AMY, 'B1|2|已執行|' + AMY, 'B1|3|已執行|' + AMY, 'B1|4|查詢結果|' + AMY]]);
  ['ELIGIBILITY', 'UNAVAILABLE', 'CHAT_COMMAND_LOG'].forEach((t) => {
    const plain = (x) => x.sheetText(x.S[t]).replace(/\d\d:\d\d:\d\d|\d{14}/g, '').replace(/UNAV--[0-9a-f]{6}/g, 'UNAV');   // 時間及隨機編號不比較
    same('★★★★★★ 和〔貼上指令〕的結果相同：' + t, plain(sc), plain(ui));
  });
  const A = sc.C.AUDIT_LOG;
  const audit = sc.audits('CHAT_COMMAND_EXECUTED')[0];
  same('★★★★★★ 稽核紀錄寫提交人及「自動收件」', [audit[A.ACTOR], audit[A.SOURCE]], [AMY, '自動收件：指令 B1：apiChatCommandExecute']);
  check('★★★★★★ 結果只寄給提交人，寫明檔案名稱', sc.mails.length === 1 && sc.mails[0].to === AMY && /指令來自檔案「職事表指令 甲」。/.test(sc.mails[0].body), sc.mails);
  const calls = sc.drive.count('export');
  same('★★★★★★ 再檢查一次 ⇒ 不重複，亦不再讀內容', [tick(sc).handled, sc.log().length, sc.mails.length, sc.drive.count('export') - calls], [0, 4, 1, 0]);
  delete sc.props.CHAT_INBOX_SEEN;
  same('★★★★★★ 就算失去「已處理」的記錄，亦不會重做', [tick(sc).handled, sc.log().length, sc.mails.length], [0, 4, 1]);
  check('★★★★★ 檔案不刪除、不改名、不搬移', sc.drive.calls.filter((c) => c.name === 'Files.update').every((c) => c.args[0].name === '職事表現況') && Object.values(sc.drive.files).some((f) => f.name === '職事表指令 甲' && !f.trashed && f.parents[0] === FOLDER));
}

{
  // 每類動作：同一批指令，人手貼上和自動收件之後，全部工作表都相同（來源前綴、收件紀錄、寄件紀錄除外）
  const SKIP = ['ChatInboxLog', 'SendLog'];
  const all = (sc) => { const o = {}; const A = sc.C.AUDIT_LOG; const S0 = sc.ss.getSheets().map((s) => s.getName()).filter((n) => SKIP.indexOf(n) === -1).sort(); S0.forEach((n) => { o[n] = sc.sheetText(n).replace(/自動收件：/g, '').replace(/\d\d:\d\d:\d\d|\d{14}/g, '').replace(/([A-Z]+-)-?[0-9a-f]{6}(?=-|")/g, '$1'); });
    o.AuditLog = JSON.stringify(sc.audits().filter((r) => /指令 B1：/.test(r[A.SOURCE])).map((r) => [A.ACTOR, A.ACTION, A.TARGET_SHEET, A.OLD_VALUE, A.NEW_VALUE, A.SOURCE, A.NOTES].map((k) => String(r[k]).replace('自動收件：', '')))); return o; };
  const compare = (label, lines, o) => {
    const ui = open(o); ui.user = AMY; const r = ui.run(ui.batch(lines)); if (r.job) ui.finishJobs();
    const sc = open(o); sc.drop(sc.batch(lines)); tick(sc);
    const a = all(ui); const b = all(sc);
    const diff = Object.keys(a).filter((n) => a[n] !== b[n]).concat(Object.keys(b).filter((n) => !(n in a)));
    const did = ui.log().filter((x) => x.Status === '已執行').length;
    check('★★★★★★ 結果相同：' + label, diff.length === 0 && did === lines.length, { diff: diff, did: did, ui: String(a[diff[0]]).slice(-500), inbox: String(b[diff[0]]).slice(-500), log: ui.log().map((x) => x.Status + x.Reply), said: r.message, rows: r.rows.map((x) => x.reason) });
  };
  compare('名單', ['名單－移除｜姓名=假乙｜崗位=主席', ADD]);
  compare('身分、暫時不做', ['身分－加入｜姓名=假甲｜日期=' + Q.slice(0, 4) + '-01-01至' + Q.slice(0, 4) + '-12-31｜內容=堂委', '暫時不做－加入｜姓名=假甲｜崗位=讀經｜日期=' + D[0] + '至' + D[3] + '｜內容=休息']);
  compare('不能服侍', [UNAV]);
  compare('詩班獻詩、合堂', ['詩班獻詩｜日期=' + D[1], '合堂主日｜日期=' + D[3] + '｜內容=堂慶']);
  compare('預先安排、排表偏好', ['預先安排｜姓名=假丙｜崗位=領詩｜日期=' + D[1], '排表偏好｜姓名=假甲｜崗位=讀經｜內容=固定約 2 次｜原文=自己要求'], { noVersion: true });
  compare('改職事表並儲存', ['改職事表｜姓名=假丙｜崗位=讀經｜日期=' + D[0], '儲存']);
  compare('分段的工作', ['產生個人PDF', '電郵給我｜內容=不能服侍']);
}

console.log('\n=== HB3 不可以執行的檔案 ===');
{
  const sc = open(); const good = sc.batch([ADD]);
  sc.drop(good, { owner: STRANGER, name: '職事表指令 外人' }); sc.drop(good, { owner: VIEWER, name: '職事表指令 只看' }); sc.drop(good, { set: { owners: [] }, name: '職事表指令 不明' });
  tick(sc);
  same('★★★★★★ 不在名單、只可查看、讀不到擁有人 ⇒ 不執行、不寄信，只記錄', [sc.log().length, sc.mails.length, sc.inboxLog()],
    [0, 0, ['職事表指令 外人|0|||未執行', '職事表指令 只看|0|||未執行', '職事表指令 不明|0|||未執行']]);
  const guard = sc.gas.chatMailToError_; sc.gas.chatMailToError_ = () => '';   // 就算寄信前的核對失效，亦不會寄給名單以外的人
  sc.drop(sc.batch([ADD2]), { owner: STRANGER, name: '職事表指令 外人二' }); tick(sc); sc.gas.chatMailToError_ = guard;
  same('★★★★★★ 名單以外的人：不會嘗試寄信', sc.mails.length, 0);
  sc.drop(good, { editor: BEN, name: '職事表指令 改過' });
  tick(sc);
  check('★★★★★★ 被另一個人改過 ⇒ 不執行，只通知擁有人', sc.log().length === 0 && JSON.stringify(mailTo(sc)) === JSON.stringify([AMY]) && /被另一個人修改過/.test(sc.mails[0].body) && /職事表指令 改過/.test(sc.mails[0].body), sc.mails);
  delete sc.props.CHAT_INBOX_SEEN; tick(sc);
  same('★★★★★ 同一原因只通知一次', sc.mails.length, 1);
}
{
  const sc = open(); const text = sc.batch([ADD]);
  const f = sc.drop(text.replace(/\n#完.*/, ''), { ago: 29 });
  same('★★★★★★ 欠「#完」未夠 30 分鐘 ⇒ 不執行、不通知', [tick(sc).handled, sc.log().length, sc.mails.length], [0, 0, 0]);
  sc.drive.edit(f.id, text.replace(/\n#完.*/, ''), AMY, 31); tick(sc);
  check('★★★★★★ 超過 30 分鐘 ⇒ 通知提交人一次，不執行', sc.log().length === 0 && sc.mails.length === 1 && /欠最後一行「#完」/.test(sc.mails[0].body), sc.mails);
  tick(sc); same('★★★★ 不重複通知', sc.mails.length, 1);
  sc.drive.edit(f.id, sc.said(text, '確定'), AMY); tick(sc);
  same('★★★★★★ 之後寫完 ⇒ 照樣執行', [rows(sc), sc.mails.length], [['B1|1|已執行|' + AMY], 2]);
  sc.drop('請幫我改職事表', { ago: 40, owner: BEN }); tick(sc);
  check('★★★★★ 沒有「#指令」⇒ 通知一次', sc.mails.length === 3 && sc.mails[2].to === BEN && /沒有「#指令」/.test(sc.mails[2].body));
}
{
  const sc = open(); sc.drop(sc.batch([ADD, ADD2]).replace(/\n1｜[^\n]*/, ''), { name: '職事表指令 漏' }); tick(sc);
  check('★★★★★★ 漏了一行 ⇒ 整批不執行，電郵寫明欠哪一行', sc.log().length === 0 && /整批沒有執行：欠第 1 行/.test(sc.mails[0].body) && sc.inboxLog()[0] === '職事表指令 漏|1|B1||未執行', [sc.mails, sc.inboxLog()]);
  sc.drop(sc.batch([ADD], 'B7', '2088T1')); tick(sc);
  check('★★★★★ 沒有這一季 ⇒ 不執行並通知', sc.log().length === 0 && /系統沒有「2088T1」這一季/.test(sc.mails[1].body), sc.mails[1]);
  const pub = open(); pub.drop(pub.batch([ADD])); pub.drive.files[FOLDER].permissions.push({ id: 'z', type: 'anyone', role: 'reader' });
  const t = tick(pub);
  check('★★★★★★ 資料夾開放了連結 ⇒ 全部不執行', /沒有收件：交收資料夾開放給有連結的人/.test(t.text) && pub.log().length === 0, t);
  pub.drive.files[FOLDER].permissions.pop(); tick(pub);
  same('★★★★★ 修正之後照樣執行', pub.log().length, 1);
}

console.log('\n=== HB4 只處理一次 ===');
{
  const sc = open();
  sc.drop(sc.batch([ADD]), { name: '職事表指令 一', ago: 3 }); sc.drop(sc.batch([ADD2]), { name: '職事表指令 二', ago: 2 });
  sc.drop(sc.batch([ADD]).replace('假同工', '別人').split('\n').join('\n\n'), { name: '職事表指令 三', ago: 1, owner: BEN });
  tick(sc);
  same('★★★★★★ 不同檔案、相同編號 ⇒ 照樣執行，紀錄用另一個編號；內容相同的檔案不執行', [rows(sc), sc.inboxLog()],
    [['B1|1|已執行|' + AMY, 'B1-2|1|已執行|' + AMY], ['職事表指令 一|1|B1|B1|已完成', '職事表指令 二|1|B1|B1-2|已完成', '職事表指令 三|0|||未執行']]);
  // 第一百三十輪：結果在全部做完、更新現況之後才寄，所以不執行的通知排在前面
  const mail = (re) => sc.mails.filter((m) => re.test(m.subject))[0] || { body: '' };
  check('★★★★★★ 電郵寫明檔案名稱及原來的編號', /檔案「職事表指令 二」；檔案內的批次編號是 B1，這一季已經用過，所以紀錄寫作 B1-2。/.test(mail(/B1-2$/).body), sc.mails);
  check('★★★★★★ 電郵寫明和哪一個檔案相同，寄給那個檔案的擁有人', mail(/未執行/).to === BEN && /內容和檔案「職事表指令 一」完全相同/.test(mail(/未執行/).body), sc.mails);
  const one = Object.values(sc.drive.files).filter((f) => f.name === '職事表指令 一')[0];
  sc.drive.edit(one.id, one.text + '\n謝謝', AMY); tick(sc);
  same('★★★★★★ 同一檔案改了其他文字 ⇒ 指令不再做', sc.log().length, 2);
  sc.drive.edit(one.id, one.text + '\n' + sc.said(sc.batch([UNAV], 'B2'), '確定'), AMY); tick(sc);
  same('★★★★★ 同一檔案多了一批 ⇒ 只做新的一批', rows(sc).slice(2), ['B2|1|已執行|' + AMY]);
}

console.log('\n=== HB5 一個檔案多批 ===');
{
  const two = (a, b, o) => { const sc = open(o); sc.drop(sc.batch(a, 'B1') + '\n' + sc.batch(b, 'B2')); tick(sc); return sc; };
  const st = (sc) => sc.inboxLog().map((x) => x.split('|').slice(2).join('|'));
  same('★★★★★★ 依次執行', st(two([ADD], [UNAV])), ['B1|B1|已完成', 'B2|B2|已完成']);
  const bad = two([ADD, BAD], [UNAV]);
  same('★★★★★★ 前一批有不合格 ⇒ 前一批合格的照做，後一批不執行', [st(bad), rows(bad)], [['B1|B1|需要處理', 'B2|B2|未執行'], ['B1|1|已執行|' + AMY, 'B1|2|不合格|' + AMY, 'B2|1|未執行|' + AMY]]);
  check('★★★★★★ 電郵寫明原因及怎樣繼續', /前一批（B1）有不合格或有矛盾的指令，所以這一批沒有執行。先改正那些指令/.test(bad.mails[1].body) && /內容=有未確定仍然生成/.test(bad.mails[1].body), bad.mails[1].body);
  const gen = { noVersion: true };
  same('★★★★★★ 生成初稿：前一批有不合格 ⇒ 不生成', st(two([BAD], ['生成初稿'], gen)), ['B1|B1|需要處理', 'B2|B2|未執行']);
  const calls = [];
  const go = (content, first) => {
    const sc = open(gen); sc.gas.apiGenerateDraftExecute_locked_ = (q) => { calls.push(q); return { ok: true, versionNo: 1, genuineGapCount: 0 }; };
    sc.drop(sc.batch([first || BAD], 'B1') + '\n' + sc.batch(['生成初稿' + content], 'B2')); tick(sc); return st(sc);
  };
  same('★★★★★★ 寫明「有未確定仍然生成」⇒ 生成', [go('｜內容=有未確定仍然生成'), calls.length], [['B1|B1|需要處理', 'B2|B2|已完成'], 1]);
  same('★★★★★ 寫了其他內容 ⇒ 不生成', [go('｜內容=照做'), calls.length], [['B1|B1|需要處理', 'B2|B2|未執行'], 1]);
  same('★★★★★★ 前一批全部合格 ⇒ 不用寫明都會生成', [go('', ADD), calls.length], [['B1|B1|已完成', 'B2|B2|已完成'], 2]);
  const old = open(gen); old.gas.apiGenerateDraftExecute_locked_ = () => { calls.push('x'); return { ok: true, versionNo: 1, genuineGapCount: 0 }; };
  old.drop(old.batch([BAD], 'B1'), { ago: 2 }); old.drop(old.batch(['生成初稿'], 'B2'), { ago: 1 }); tick(old);
  check('★★★★★★ 分開兩個檔案：仍有未處理的不合格 ⇒ 不生成，並有紀錄及電郵', calls.length === 2 && st(old)[1] === 'B2|B2|未執行' && /仍有 1 項不合格或有矛盾的指令未處理/.test(old.mails[1].body), [st(old), old.mails[1]]);
  const lost = open(gen); lost.drop(lost.batch([ADD, ADD2], 'B1').replace(/\n2｜[^\n]*/, '') + '\n' + lost.batch(['生成初稿｜內容=有未確定仍然生成'], 'B2')); tick(lost);
  same('★★★★★★ 前一批整批讀不到 ⇒ 就算寫明亦不執行', st(lost), ['B1||未執行', 'B2|B2|未執行']);
  check('★★★★★ 電郵寫明前一批沒有完成', /前一批（B1）沒有完成，所以這一批沒有執行/.test(lost.mails[1].body), lost.mails[1].body);
}

console.log('\n=== HB6 鎖、時間、分段、中途停了 ===');
{
  const sc = open(); const g = sc.gas; const f = sc.drop(sc.batch([ADD]), { ago: 5 });
  const free = g.LockService; g.LockService = { getDocumentLock: () => ({ tryLock: () => false, releaseLock: () => {} }) };
  same('★★★★★★ 拿不到鎖 ⇒ 不執行、不通知', [tick(sc).text, sc.log().length, sc.mails.length], ['有另一個動作正在進行，下次再試', 0, 0]);
  sc.drive.edit(f.id, f.text, AMY, 31); tick(sc); tick(sc);
  check('★★★★★★ 等了超過 30 分鐘 ⇒ 只通知一次', sc.mails.length === 1 && sc.mails[0].to === AMY && /等了超過 30 分鐘仍未執行：一直有另一個動作在進行/.test(sc.mails[0].body), sc.mails);
  g.LockService = free; tick(sc);
  same('★★★★★★ 之後拿到鎖 ⇒ 照樣執行', [rows(sc), sc.mails.length], [['B1|1|已執行|' + AMY], 2]);
}
{
  const sc = open(); const g = sc.gas; sc.perRun = 1;
  sc.drop(sc.batch(['產生個人PDF', '電郵給我｜內容=規則']));
  // 每次只夠時間做一段
  const states = [];
  const late = g.continueChatInbox_;
  g.continueChatInbox_ = (rec, work) => { let n = 0; const w = Object.assign({}, work, { late: () => n++ >= 1 }); return late(rec, w); };
  for (let i = 0; i < 40; i++) { tick(sc); states.push(sc.inboxLog()[0].split('|')[4]); if (states[i] !== '未完成') break; }
  check('★★★★★★ 一次做不完 ⇒ 下一次繼續，直至完成', states.length > 2 && states[0] === '未完成' && states[states.length - 1] === '已完成', states);
  same('★★★★★★ 只登記一次，做完才寄結果', [sc.log().length, sc.mails.filter((m) => /批次 B1 共 2 項指令：完成 2 項/.test(m.body)).length, JSON.parse(sc.props.CHAT_INBOX_STATE).active], [2, 1, false]);
  same('★★★★★★ 資料只寄給提交人', Array.from(new Set(mailTo(sc))), [AMY]);
}
{
  const sc = open(); const g = sc.gas;
  sc.user = SELF; sc.run(sc.batch(['電郵給我｜內容=規則'], 'U1')); sc.user = '';
  sc.drop(sc.batch([ADD])); tick(sc);
  same('★★★★★ 這一季有介面未做完的指令 ⇒ 等候', [sc.log().length, sc.inboxLog().length], [1, 0]);
  sc.user = SELF; sc.finishJobs(); sc.user = ''; tick(sc);
  same('★★★★★ 介面做完之後 ⇒ 執行', sc.inboxLog(), ['職事表指令 3|1|B1|B1|已完成'].map((x) => x.replace('職事表指令 3', sc.inboxLog()[0].split('|')[0])));
}
{
  const sc = open(); const g = sc.gas; sc.drop(sc.batch([ADD]) + '\n' + sc.batch([ADD2], 'B2'));
  const run = g.executeChatCommands_; g.executeChatCommands_ = () => { throw { killed: true }; };
  // 超過時間上限時程式會直接停止，連錯誤處理都不會執行
  const fin = g.finishChatInboxBatch_; g.finishChatInboxBatch_ = () => { throw new Error('程式停止'); };
  tick(sc); g.executeChatCommands_ = run; g.finishChatInboxBatch_ = fin;
  same('★★★★ 停下時紀錄是「執行中」', sc.inboxLog().map((x) => x.split('|')[4]), ['執行中']);
  tick(sc);
  same('★★★★★★ 中途停了 ⇒ 不重做；後一批亦不執行', [sc.inboxLog().map((x) => x.split('|').slice(2).join('|')), sc.log().filter((r) => r.Status === '已執行').length], [['B1|B1|中斷', 'B2|B2|未執行'], 0]);
  check('★★★★★★ 通知提交人核對', sc.mails[0].to === AMY && /執行到一半停止了/.test(sc.mails[0].body) && /最近的批次/.test(sc.mails[0].body), sc.mails[0]);
}
{
  const sc = open(); const g = sc.gas; const f = sc.drop(sc.batch([ADD]));
  const run = g.executeChatCommands_; const fin = g.finishChatInboxBatch_;
  g.executeChatCommands_ = () => { throw new Error('x'); }; g.finishChatInboxBatch_ = () => { throw new Error('程式停止'); };
  tick(sc); g.executeChatCommands_ = run; g.finishChatInboxBatch_ = fin; f.trashed = true;
  tick(sc);
  same('★★★★★★ 中途停了，之後檔案被刪除 ⇒ 仍然通知', [sc.inboxLog()[0].split('|')[4], sc.mails.length], ['中斷', 1]);
}
{
  const sc = open(); const g = sc.gas; sc.drop(sc.batch([ADD]), { ago: 2 }); sc.drop(sc.batch([ADD2], 'B2'), { ago: 1 });
  const run = g.runChatInboxBatch_; g.runChatInboxBatch_ = (a, b, c, d, work) => { const r = run(a, b, c, d, work); work.started -= 91000; return r; };
  tick(sc); same('★★★★★★ 時間不夠 ⇒ 不開始下一批，留待下次', rows(sc).length, 1);
  g.runChatInboxBatch_ = run; tick(sc); same('★★★★★★ 下次做餘下的', rows(sc).length, 2);
}

{
  const sc = open(); sc.drop(sc.batch([BAD])); tick(sc);
  same('★★★★ 全部不合格 ⇒ 說明簡短', sc.gas.readSheet_(sc.S.CHAT_INBOX_LOG).map((r) => r[sc.C.CHAT_INBOX_LOG.NOTE]), ['沒有可以執行的指令；不合格 1 項']);
}

console.log('\n=== HB7 兩步確認 ===');
{
  const sc = open(); const before = sc.sheetText(sc.S.ROSTER_VERSIONS);
  sc.drop(sc.batch(['整季重設'])); tick(sc);
  same('★★★★★★ 第一步只列出影響，不執行', [sc.inboxLog()[0].split('|')[4], sc.sheetText(sc.S.ROSTER_VERSIONS) === before], ['等候確認', true]);
  const code = (/確認碼 (\d{4})/.exec(sc.mails[0].body) || [])[1];
  check('★★★★★★ 電郵有確認碼及影響', !!code, sc.mails[0].body);
  sc.drop(sc.batch(['整季重設｜內容=確認碼 ' + (code === '1234' ? '4321' : '1234')], 'B2')); tick(sc);
  same('★★★★★★ 確認碼不對 ⇒ 不執行', sc.sheetText(sc.S.ROSTER_VERSIONS) === before, true);
  const two = open(); two.drop(two.batch(['整季重設'])); tick(two);
  same('★★★★★★ 第一步之後已寄出結果通知，SendLog 多了一行', two.sheetText(two.S.SEND_LOG) !== '' && two.mails.length, 1);
  two.drop(two.batch(['整季重設｜內容=確認碼 ' + /確認碼 (\d{4})/.exec(two.mails[0].body)[1]], 'B2')); tick(two);
  same('★★★★★★ 用電郵的確認碼做第二步 ⇒ 執行，不會因為結果通知而失效', [two.inboxLog()[1].split('|')[4], two.gas.findLatestVersionNo_(Q)], ['已完成', -1]);
  const three = open(); three.drop(three.batch(['整季重設'], 'B1') + '\n' + three.batch([ADD], 'B2')); tick(three);
  same('★★★★★★ 等候確認 ⇒ 後一批不執行', three.inboxLog().map((x) => x.split('|')[4]), ['等候確認', '未執行']);
}

console.log('\n=== HB8 權限 ===');
{
  const sc = open(); const g = sc.gas; const t = (fn) => { try { fn(); return 'OK'; } catch (e) { return e.message; } };
  const api = () => t(() => g.apiChatCommandPlan(Q, sc.batch([ADD])));
  check('★★★★★★ 沒有登入者 ⇒ api 不可以用', /讀不到電郵/.test(api()));
  let inside = ''; g.withChatInboxActor_(AMY, () => { inside = api(); });
  same('★★★★★★ 執行期間是提交人；之後立即還原', [inside, /讀不到電郵/.test(api())], ['OK', true]);
  check('★★★★★★ 中途出錯亦還原', t(() => g.withChatInboxActor_(AMY, () => { throw new Error('x'); })) === 'x' && /讀不到電郵/.test(api()));
  [VIEWER, STRANGER, ''].forEach((who) => { let ran = false; const e = t(() => g.withChatInboxActor_(who, () => { ran = true; })); check('★★★★★★ 不可以用沒有權限的人的身分（' + (who || '空白') + '）', !ran && /不在可以修改的名單內/.test(e), e); });
  sc.drop(sc.batch([ADD])); tick(sc);
  check('★★★★★★ 自動收件做完之後，api 一樣不可以用', sc.log().length === 1 && /讀不到電郵/.test(api()));
  sc.user = STRANGER;
  ['apiCheckChatInboxNow', 'apiOpenChatInbox', 'apiCloseChatInbox'].forEach((f) => check('★★★★★★ 名單以外的人不可以用 ' + f, /不在 Web UI 允許名單內/.test(t(() => g[f]()))));
  sc.user = VIEWER;
  ['apiCheckChatInboxNow', 'apiOpenChatInbox', 'apiCloseChatInbox'].forEach((f) => check('★★★★★★ 只可查看的人不可以用 ' + f, t(() => g[f]()) !== 'OK'));
  const fs = require('fs'); const path = require('path'); const SRC = path.join(__dirname, '..', 'src');
  const users = fs.readdirSync(SRC).filter((f) => /\.gs$/.test(f)).filter((f) => /withChatInboxActor_\(|chatInboxActorEmail_ *= *[^=]/.test(fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')));
  same('★★★★★★ 只有自動收件可以設定提交人身分', users, ['ChatInbox.gs', 'Utils.gs']);
  const two = open(); two.drop(two.batch([ADD]), { ago: 2 }); two.drop(two.batch([ADD2], 'B2'), { ago: 1, owner: BEN }); two.user = SELF;
  const r = two.gas.apiCheckChatInboxNow();
  same('★★★★★★〔現在檢查一次〕：仍然以各自的提交人記錄，不是按按鈕的人', [r.ok, r.handled, rows(two), mailTo(two)], [true, 2, ['B1|1|已執行|' + AMY, 'B2|1|已執行|' + BEN], [AMY, BEN]]);
}

console.log('\n=== HB9 開啟、關閉、名單 ===');
{
  const sc = buildChatInboxScene(); const g = sc.gas; let list = []; const made = [];
  const other = { getHandlerFunction: () => 'dailyAutomationCheck_' }; list.push(other);
  g.ScriptApp.getProjectTriggers = () => list.slice();
  g.ScriptApp.deleteTrigger = (t) => { list = list.filter((x) => x !== t); };
  g.ScriptApp.newTrigger = (fn) => ({ timeBased: () => ({ everyMinutes: (m) => ({ create: () => { if (sc.noTrigger) throw new Error('太多觸發器'); made.push(m); list.push({ getHandlerFunction: () => fn }); } }) }) });
  sc.drop(sc.batch([ADD]));
  same('★★★★★★ 關閉時按〔現在檢查一次〕亦會執行，但不會開啟', [g.apiCheckChatInboxNow().handled, list.length, sc.configWrites], [1, 1, []]);
  const r = g.apiOpenChatInbox(); g.apiOpenChatInbox();
  same('★★★★★★ 開啟：設定改為 FILES、只有一個觸發器、每 5 分鐘', [r.minutes, made, list.map((t) => t.getHandlerFunction()), g.readChatInboxConfig_().mode], [5, [5, 5], ['dailyAutomationCheck_', 'chatInboxCheck_'], 'FILES']);
  check('★★★★★ 觸發器呼叫的函式存在', typeof g[list[1].getHandlerFunction()] === 'function');
  g.apiCloseChatInbox();
  same('★★★★★★ 關閉：設定改為 OFF，只移除自己的觸發器', [list, g.readChatInboxConfig_().mode, tick(sc).text], [[other], 'OFF', '自動收件已關閉']);
  sc.noTrigger = true; let e = ''; try { g.apiOpenChatInbox(); } catch (x) { e = x.message; }
  same('★★★★★★ 安裝不到觸發器 ⇒ 設定改回 OFF', [/安裝不到定時檢查：太多觸發器/.test(e), g.readChatInboxConfig_().mode], [true, 'OFF']);
  sc.noTrigger = false; sc.drive.files[FOLDER].permissions.push({ id: 'z', type: 'anyone', role: 'reader' }); e = '';
  try { g.apiOpenChatInbox(); } catch (x) { e = x.message; }
  same('★★★★★★ 資料夾不可以用 ⇒ 不開啟', [/所以未開啟/.test(e), list.length, g.readChatInboxConfig_().mode], [true, 1, 'OFF']);
  sc.drive.files[FOLDER].permissions.pop(); sc.config('CHAT_INBOX_FOLDER_ID', ''); e = ''; try { g.apiOpenChatInbox(); } catch (x) { e = x.message; }
  check('★★★★★ 未有交收資料夾 ⇒ 不開啟', /先按〔建立交收資料夾〕/.test(e) && list.length === 1, e);
  same('★★★★ 沒有交收資料夾 ⇒ 更新共用名單時不做任何事', g.refreshChatInboxShare_(), '');
  sc.config('CHAT_INBOX_FOLDER_ID', FOLDER); sc.config('WEBAPP_ALLOWED_EMAILS', [SELF, BEN]);
  same('★★★★★★ 名單改動 ⇒ 更新共用', [g.refreshChatInboxShare_(), sc.drive.files[FOLDER].permissions.map((p) => p.emailAddress)], ['', [SELF, BEN]]);
  sc.drive.fail['Permissions.remove'] = '壞'; sc.config('WEBAPP_ALLOWED_EMAILS', [SELF]);
  check('★★★★★ 更新不到 ⇒ 提示，不令儲存失敗', /未能更新，請在雲端硬碟核對/.test(g.refreshChatInboxShare_()));
  const src = (f) => require('fs').readFileSync(require('path').join(__dirname, '..', 'src', f), 'utf8');
  check('★★★★★★ 儲存使用權限及每日自動排程都會更新共用名單', /refreshChatInboxShare_\(\)/.test(src('AdminTools.gs')) && /refreshChatInboxShare_\(\)/.test(src('Trigger.gs')));
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : '\n失敗 ' + fail + ' 項');
if (fail > 0) process.exitCode = 1;
