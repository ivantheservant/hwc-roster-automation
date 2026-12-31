// 第一百三十一輪批次 MB、MC 組：沒有東西要做的不可以算作「已執行」；結果電郵前後要一致。
// 執行方式：node tests/round131_mb_mail_wording.test.js
//
//   MB　儲存而沒有改動 ⇒「不用改」：畫面（真的前端程式）、紀錄、收件紀錄、電郵；空白、連按兩次
//   MC1　排不到人的格：由已儲存的一版計算；有未儲存的改動，要寫明版本，並列出連改動計算未有人的格
//   MC2　下一步：這一批剛檢查過或調整過，不可以再叫人做同一件事；教的每一句都可以直接使用
//   MC3　在介面執行的一批，「需要處理的項目」不寫「（沒有）」

const { buildChatRosterScene, D } = require('./helpers/chat_roster_scene.js');
const { buildChatInboxScene, AMY } = require('./helpers/chat_inbox_scene.js');
const { buildChatSendScene, SELF } = require('./helpers/chat_send_scene.js');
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
let n = 0;
const run = (sc, rows) => sc.run(sc.batch([].concat(rows), 'R' + (++n)));
const E = (name, post, date, was) => '改職事表｜姓名=' + name + '｜崗位=' + post + '｜日期=' + date + '｜原本=' + was;
const part = (text, title) => (text.split('【' + title + '】\n')[1] || '').split('\n\n')[0];
const quoted = (text) => (String(text).match(/「[^「」]+」/g) || []).map((x) => x.slice(1, -1));
const inbox = () => { const sc = buildChatInboxScene(); sc.config('CHAT_INBOX_MODE', 'FILES'); sc.user = ''; return sc; };
const submit = (sc, rows, id) => { sc.drop(sc.batch([].concat(rows), id || 'B1')); sc.gas.chatInboxCheck_(); return sc.mails[sc.mails.length - 1]; };
const notes = (sc) => sc.gas.readSheet_(sc.S.CHAT_INBOX_LOG).map((r) => r[sc.C.CHAT_INBOX_LOG.NOTE]);
const CLEAR = '（留空）';

console.log('\n=== MB 儲存，但沒有改動 ===');
{
  const sc = buildChatRosterScene(); const before = sc.gas.findLatestVersionNo_(Q);
  const r = run(sc, '儲存');
  same('★★★★★★ 寫「不用改」，沒有建立新版本', [r.ok, r.rows[0].statusText, sc.gas.findLatestVersionNo_(Q)], [true, '不用改', before]);
  same('★★★★★★ 訊息不可以說已執行', r.message, '1 項不用改，沒有改動任何資料。');
  check('★★★★★★ 原因寫明沒有建立新版本、最新是哪一版', r.rows[0].reason === '沒有改動需要儲存，沒有建立新版本；最新仍然是第 ' + before + ' 版', r.rows[0].reason);
  same('★★★★★ 指令紀錄亦是「不用改」，沒有可以還原的東西', sc.log().map((x) => [x.Status, x.AddedRows || '', x.BeforeValues || ''].join('|')), ['不用改||']);
  const two = run(sc, ['檢查我的改動', '儲存']);
  same('★★★★★★ 檢查＋儲存而沒有改動 ⇒ 檢查已執行，儲存不用改', [two.rows.map((x) => x.statusText), two.message], [['已執行', '不用改'], '已執行 1 項。另有 1 項不用改，沒有改動。']);
  const real = run(sc, [E('假丙', '主席', D[1], '假甲'), '儲存']);
  same('★★★★★★ 真的有改動 ⇒ 照舊儲存成新一版', [real.rows.map((x) => x.statusText), sc.gas.findLatestVersionNo_(Q), real.message], [['已執行', '已執行'], before + 1, '已執行 2 項。']);
  same('★★★★★ 再按一次儲存 ⇒ 不用改，不會多一版', [run(sc, '儲存').rows[0].statusText, sc.gas.findLatestVersionNo_(Q)], ['不用改', before + 1]);
  const bad = buildChatRosterScene(); bad.gas.apiSaveAndConfirmExecute_locked_ = () => ({ ok: false, message: '假的失敗' });
  same('★★★★★★ 儲存失敗 ⇒ 仍然是失敗，不可以變成不用改', run(bad, '儲存').rows[0].statusText, '失敗');
}
{
  const sc = inbox(); const m = submit(sc, '儲存');
  same('★★★★★★ 電郵標題是沒有改動', m.subject, '職事表：沒有改動｜2099T1｜批次 B1');
  check('★★★★★★ 總結不可以說完成 1 項', /共 1 項指令：不用改 1 項（沒有改動）/.test(m.body) && part(m.body, '已完成的項目') === '（沒有）', m.body.slice(0, 400));
  check('★★★★★★ 另一段寫明原因', /第 1 行｜儲存｜不用改｜沒有改動需要儲存/.test(part(m.body, '不用改，沒有改動的項目')), m.body);
  same('★★★★★ 收件紀錄亦寫明', [sc.inboxLog()[0].split('|')[4], notes(sc)], ['已完成', ['1 項不用改，沒有改動任何資料。']]);
}
{
  // 「接受調整」執行時才知道和現時一模一樣：同一類情況；後面的「儲存」不可以因此變成未執行
  const sc = buildChatRosterScene(); sc.put(D[1], 'CHAIR#1', '假丙'); run(sc, '請系統幫我調整');
  sc.gas.apiAcceptSuggestion_locked_ = () => ({ ok: false, nothingToDo: true, message: '沒有東西可以儲存' });
  same('★★★★★ 接受調整而沒有不同 ⇒ 兩行都是不用改', run(sc, ['接受調整｜內容=全部', '儲存']).rows.map((r) => r.statusText), ['不用改', '不用改']);
}

console.log('\n=== MC1 排不到人的格 ===');
const lines = (sc, re) => { const st = sc.state(); return sc.gas.listChatStatusLines_(st, []).filter((l) => re.test(l)); };
{
  // 第 1 版：1 月 4 日讀經、1 月 25 日司事第 3 位留空。填好儲存成第 2 版，再清空 1 月 18 日司事第 1 位（未儲存）
  const sc = inbox();
  submit(sc, [E('假戊', '讀經', D[0], '未填'), E('假庚', '司事', D[3], '未填'), '儲存'], 'B1');
  same('★★★★ 起點：第 2 版已儲存', sc.gas.findLatestVersionNo_(Q), 2);
  same('★★★★★ 沒有未儲存的改動 ⇒ 照舊一句', lines(sc, /^(排不到人|未有人)/).filter((l) => /^未有人/.test(l) || /已儲存的第/.test(l)), []);
  submit(sc, E(CLEAR, '司事', D[2], '假丁'), 'B2');
  const m = submit(sc, '檢查我的改動', 'B3'); const p = part(m.body, '這一季的進度');
  check('★★★★ 檢查結果列出未有人的格', /未有人｜1 月 18 日「司事」/.test(part(m.body, '已完成的項目')), part(m.body, '已完成的項目'));
  check('★★★★★★ 同一封信的進度亦列出同一格', /未有人的格（連未儲存的改動）｜1 月 18 日「司事」/.test(p), p);
  check('★★★★★★ 排不到人的格寫明是哪一版', /排不到人的格（已儲存的第 2 版）｜/.test(p) && !/排不到人的格｜/.test(p), p);
  // 改動把空格填好 ⇒ 寫明沒有
  submit(sc, E('假丁', '司事', D[2], '未填'), 'B4'); submit(sc, E('假丙', '主席', D[1], '假甲'), 'B5');
  const ok = part(submit(sc, '列出資料｜內容=規則', 'B6').body, '這一季的進度');
  check('★★★★★ 有未儲存的改動但沒有空格 ⇒ 寫沒有', /未有人的格（連未儲存的改動）｜沒有/.test(ok), ok);
  sc.gas.listGenuineBlankCells_ = () => { throw new Error('壞了'); };
  same('★★★★★ 計算出錯 ⇒ 寫明查不到，其他部分照舊', [lines(sc, /^未有人/), lines(sc, /^第 1 步/).length], [['未有人的格（連未儲存的改動）｜暫時查不到'], 1]);
}

console.log('\n=== MC2 下一步 ===');
const steps = (m) => part(m.body, '下一步可以做甚麼');
{
  const sc = inbox();
  submit(sc, E(CLEAR, '司事', D[0], '假丁'), 'B1');
  check('★★★★★ 只改了職事表 ⇒ 照舊先叫人檢查', /可以寫「檢查我的改動」，沒有問題就寫「儲存」/.test(steps(sc.mails[0])), steps(sc.mails[0]));
  const c = submit(sc, '檢查我的改動', 'B2');
  check('★★★★★★ 剛檢查過，仍有要留意的 ⇒ 不再叫人檢查，寫明兩個選擇', !/「檢查我的改動」/.test(steps(c)) && quoted(steps(c)).indexOf('請系統幫我調整') !== -1 && quoted(steps(c)).indexOf('儲存') !== -1, steps(c));
  const a = submit(sc, '請系統幫我調整', 'B3');
  check('★★★★★★ 剛調整過 ⇒ 接受或放棄，不是檢查', !/「檢查我的改動」/.test(steps(a)) && quoted(steps(a)).indexOf('接受調整｜內容=全部') !== -1 && quoted(steps(a)).indexOf('放棄調整') !== -1, steps(a));
  // 沒有未儲存的改動亦可以請系統調整（例如補空格）：下一步不可以跳到寄出
  const p = inbox(); const pa = submit(p, '請系統幫我調整', 'B1');
  check('★★★★★★ 沒有未儲存的改動而做好建議 ⇒ 下一步亦是接受或放棄，不是寄出', /建議版本已經做好/.test(part(pa.body, '已完成的項目')) && quoted(steps(pa)).indexOf('接受調整｜內容=全部') !== -1 && !/寄給堂委執事|給所有人/.test(steps(pa)), [part(pa.body, '已完成的項目').slice(0, 200), steps(pa)]);
  [c, a].forEach((m) => quoted(steps(m)).filter((x) => /^(接受|放棄|儲存|請系統)/.test(x)).forEach((cmd) => same('★★★★★★ 照寫「' + cmd + '」⇒ 可以執行', sc.plan(sc.batch([cmd], 'Z' + (++n))).rows[0].status, 'READY')));
}
{
  // 第 1 版本身有兩格留空，填好之後檢查 ⇒ 全部沒有問題
  const sc = inbox(); submit(sc, [E('假戊', '讀經', D[0], '未填'), E('假庚', '司事', D[3], '未填')], 'B1');
  const m = submit(sc, '檢查我的改動', 'B2'); const clear = /全部沒有問題，可以儲存/.test(part(m.body, '已完成的項目'));
  check('★★★★★★ 檢查全部沒有問題 ⇒ 只叫人儲存', clear && /改動已經檢查過，沒有問題，可以寫「儲存」/.test(steps(m)) && !/請系統幫我調整/.test(steps(m)), [part(m.body, '已完成的項目'), steps(m)]);
}
{
  // 檢查之後儲存被拒：先改正，不是再檢查
  const sc = inbox(); submit(sc, E(CLEAR, '司事', D[0], '假丁'), 'B1'); const chk = sc.gas.checkChatBeforeSave_;
  sc.gas.checkChatBeforeSave_ = () => ({ problems: ['假的問題'], text: '有 1 格違反規則', blanks: 0 });
  const m = submit(sc, ['檢查我的改動', '儲存'], 'B2'); sc.gas.checkChatBeforeSave_ = chk;
  check('★★★★★ 檢查＋儲存，儲存不合格 ⇒ 改正之後再儲存', /改正以上的問題之後，再寫「儲存」/.test(steps(m)) && !/「檢查我的改動」/.test(steps(m)), steps(m));
}

console.log('\n=== MC3 在介面執行的一批 ===');
{
  const sc = buildChatSendScene(); sc.config('WEBAPP_ALLOWED_EMAILS', SELF);
  sc.run(sc.batch(['名單－加入｜姓名=假戊｜崗位=領詩'], 'B1')); sc.gas.apiChatSendResultMail(Q, 'B1');
  same('★★★★★★ 全部完成 ⇒ 和自動收件同一句', part(sc.mails[0].body, '需要處理的項目'), '沒有需要處理的項目。');
  sc.run(sc.batch(['名單－加入｜姓名=沒有這個人｜崗位=領詩', '名單－加入｜姓名=假己｜崗位=領詩'], 'B2')); sc.gas.apiChatSendResultMail(Q, 'B2');
  check('★★★★★ 有問題 ⇒ 照舊列出', /第 1 行｜[^\n]*不合格/.test(part(sc.mails[1].body, '需要處理的項目')) && !/沒有需要處理/.test(sc.mails[1].body), part(sc.mails[1].body, '需要處理的項目'));
  const none = buildChatInboxScene({ noVersion: true }); none.config('CHAT_INBOX_MODE', 'FILES'); none.user = '';
  const m = submit(none, '不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部');
  check('★★★★★ 指令全部完成，但仍然欠資料 ⇒ 不可以說沒有需要處理就算', /^這一批指令沒有需要處理的項目，但這一季仍然欠以下資料：\n仍然欠｜/.test(part(m.body, '執行結果')), part(m.body, '執行結果'));
  same('★★★★ 只寄給提交人', m.to, AMY);
}

(async () => {
  console.log('\n=== MB 畫面 ===');
  const sc = buildChatSendScene(); sc.config('WEBAPP_ALLOWED_EMAILS', SELF); const e = makeUi(sc);
  e.q('openChatCommand()'); e.paste(''); await e.press('核對');
  check('★★★★★ 空白 ⇒ 不執行', sc.log().length === 0 && (!e.button(/^執行/) || e.button(/^執行/).disabled), e.body());
  e.paste(sc.batch(['儲存'], 'U1')); await e.press('核對');
  await e.press('執行 1 項');
  check('★★★★★★ 儲存而沒有改動：畫面寫「不用改」，不寫「已執行」', /不用改（1 項）/.test(e.body()) && !/已執行（/.test(e.body()) && /沒有建立新版本/.test(e.body()), e.body());
  check('★★★★ 「不用改」不用警告的顏色', !e.node('modalBody').flatten().some((x) => /warnbox/.test(x.className || '') && x.flatten && x.flatten().some((y) => /不用改（1 項）/.test(y._text || ''))));
  check('★★★★★ 沒有出現〔複製給 AI 改正〕：沒有東西要改正', !e.button('複製給 AI 改正'), e.buttons().map((b) => b.textContent));
  // 連按兩次（真的畫面在執行期間會鎖住按鈕；這裡直接送出兩次，看伺服器）
  e.q('openChatCommand()'); e.paste(sc.batch(['儲存'], 'U2')); await e.press('核對');
  const go = e.button('執行 1 項'); go.fire('click'); go.fire('click');
  for (let i = 0; i < 300; i++) await new Promise((r) => setImmediate(r));
  same('★★★★★★ 連按兩次 ⇒ 只執行一次，沒有新版本', [sc.log().map((x) => x.BatchID), sc.gas.findLatestVersionNo_(Q)], [['U1', 'U2'], 1]);

  finished = true;
  console.log(fail === 0 ? '\n全部通過' : '\n失敗 ' + fail + ' 項');
  if (fail > 0) process.exitCode = 1;
})();
