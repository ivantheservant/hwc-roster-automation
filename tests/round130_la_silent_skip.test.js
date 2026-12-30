// 第一百三十輪批次 LA、LB、LC 組：沒有執行卻寫「已完成」；教人寫的指令要可以直接使用；請系統幫我調整多寫了內容。
// 執行方式：node tests/round130_la_silent_skip.test.js
//
//   LA1　「原本」寫多於一人 ⇒ 不合格，並寫明正確寫法；照寫就做到
//   LA2　「不用改」不可以掩蓋沒有執行的指令
//   LA3　結果電郵：「已執行」和「不用改，沒有改動」分開；「執行結果」不會寫「（沒有）」
//   LB 　系統教人寫的每一句指令，照寫都可以通過解析
//   LC 　請系統幫我調整：無關的內容略去並註明；看來是限制範圍就不合格

const { buildChatRosterScene, D } = require('./helpers/chat_roster_scene.js');
const { buildChatInboxScene, AMY } = require('./helpers/chat_inbox_scene.js');
const { buildChatSendScene, SELF } = require('./helpers/chat_send_scene.js');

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
const plan = (sc, rows) => sc.plan(sc.batch([].concat(rows), 'P' + (++n)));
const run = (sc, rows) => sc.run(sc.batch([].concat(rows), 'R' + (++n)));
const st = (p) => p.rows.map((r) => r.status);
const E = (name, post, date, was) => '改職事表｜姓名=' + name + '｜崗位=' + post + '｜日期=' + date + (was === undefined ? '' : '｜原本=' + was);
const part = (text, title) => (text.split('【' + title + '】\n')[1] || '').split('\n\n')[0];
const CLEAR = '（留空）';
// 一段文字裏面，用「」括住而看似指令的句子
const quoted = (text) => (String(text).match(/「[^「」]+」/g) || []).map((x) => x.slice(1, -1));

console.log('\n=== LA1 「原本」寫多於一人 ===');
{
  const sc = buildChatRosterScene();
  // 1 月 4 日司事：假丁、假戊、假庚。AI 想清除假丁，寫成「姓名=假戊、原本=假丁、假戊」
  const r = plan(sc, E('假戊', '司事', D[0], '假丁、假戊')).rows[0];
  same('★★★★★★ 姓名是其中一位、原本寫兩個人 ⇒ 不合格，不可以說「不用改」', r.status, 'BAD');
  check('★★★★★★ 寫明只可以寫一個人，及正確寫法', /「原本」只可以寫一個人/.test(r.reason) && r.reason.indexOf('姓名=（留空）｜原本=被清除的人') !== -1, r.reason);
  same('★★★★★★ 各種分隔寫法都認得', ['假丁,假戊', '假丁，假戊', '假丁；假戊', '假丁/假戊', '假丁／假戊', '假丁和假戊', '假丁 假戊', '假丁及假戊', '假丁＋假戊', '假丁、未填', '假丁、不存在的人'].map((w) => plan(sc, E('假戊', '司事', D[0], w)).rows[0].status),
    Array(11).fill('BAD'));
  same('★★★★★ 清除、換人、同時清除兩人，都是同一個原因', [E(CLEAR, '司事', D[0], '假丁、假戊'), E('假甲', '司事', D[0], '假丁、假戊')].map((x) => /「原本」只可以寫一個人/.test(plan(sc, x).rows[0].reason)), [true, true]);
  same('★★★★★ 單一位置的崗位亦一樣', plan(sc, E('假甲', '主席', D[1], '假甲、假乙')).rows[0].status, 'BAD');
  check('★★★★★ 「查詢這個改動可不可以」亦說不可以', /^不可以：.*「原本」只可以寫一個人/.test(plan(sc, E('假戊', '司事', D[0], '假丁、假戊').replace('改職事表', '查詢這個改動可不可以')).rows[0].reason));
  const done = run(sc, [E(CLEAR, '司事', D[0], '假丁')]);
  same('★★★★★★ 照正確寫法 ⇒ 只清除一人，另外兩人不變', [done.rows[0].statusText, ['USHER#1', 'USHER#2', 'USHER#3'].map((k) => sc.cell(D[0], k))], ['已執行', ['', '假戊', '假庚']]);
  const two = run(sc, [E(CLEAR, '司事', D[1], '假戊'), E(CLEAR, '司事', D[1], '假庚')]);
  same('★★★★★ 清除兩人 ⇒ 分兩行寫，兩行都執行', [two.rows.map((x) => x.statusText), ['USHER#1', 'USHER#2', 'USHER#3'].map((k) => sc.cell(D[1], k))], [['已執行', '已執行'], ['', '', '假丁']]);
}
{
  // 講員、獻花可以寫自由文字：一格之內本來就可以有「、」
  const sc = buildChatRosterScene();
  sc.put(D[0], 'PREACH#1', '客席甲、客席乙');
  same('★★★★★★ 一格的文字本身有「、」⇒ 照原文寫仍然認得', plan(sc, E('客席丙', '講員', D[0], '客席甲、客席乙')).rows[0].status, 'READY');
  check('★★★★ 一個英文名有空格 ⇒ 不當作幾個人', !/「原本」只可以寫一個人/.test(plan(sc, E('假丙', '主席', D[1], 'No Such Name')).rows[0].reason));
}

console.log('\n=== LA2 「不用改」不可以掩蓋沒有執行的指令 ===');
{
  const sc = buildChatRosterScene();
  const a = plan(sc, E(CLEAR, '司事', D[0], '未填')).rows[0];
  check('★★★★★★ 清除、原本寫未填，而現時有人 ⇒ 不合格，不可以說「本來沒有人」', a.status === 'BAD' && /現時是假丁、假戊、假庚/.test(a.reason), a);
  const b = plan(sc, E(CLEAR, '主席', D[1], '未填')).rows[0];
  check('★★★★★★ 單一位置亦一樣', b.status === 'BAD' && /現時是假甲/.test(b.reason), b);
  same('★★★★ 真的沒有人 ⇒ 仍然是不用改', [plan(sc, E(CLEAR, '讀經', D[0], '未填')).rows[0].status, plan(sc, E(CLEAR, '讀經', D[0])).rows[0].status], ['SAME', 'SAME']);
  same('★★★★★ 已經是這個人（原本寫舊人）⇒ 照舊不用改', plan(sc, E('假甲', '主席', D[1], '假乙')).rows[0].status, 'SAME');
  // 一行說「已經有假丁，不用改」，另一行同時把假丁換走 ⇒ 執行之後假丁不在，不可以說不用改
  [[E('假丁', '司事', D[0]), E('假甲', '司事', D[0], '假丁')], [E('假甲', '司事', D[0], '假丁'), E('假丁', '司事', D[0], '假乙')], [E(CLEAR, '司事', D[0], '假丁'), E('假丁', '司事', D[0])]].forEach((rows, i) => {
    same('★★★★★★ 同一批另一行改走那個人 ⇒ 兩行都是有矛盾（' + (i + 1) + '）', st(plan(sc, rows)), ['CONFLICT', 'CONFLICT']);
  });
  same('★★★★★★ 兩行改同一位，其中一行寫的人已在格內 ⇒ 有矛盾', st(plan(sc, [E(CLEAR, '司事', D[0], '假戊'), E('假丁', '司事', D[0], '假戊')])), ['CONFLICT', 'CONFLICT']);
  // 同一項解除寫了兩個不同日期
  same('★★★★★★ 同一個身分解除兩次、日期不同 ⇒ 有矛盾', st(plan(sc, ['身分－解除｜姓名=假丙｜內容=堂委｜日期=2099-01-25', '身分－解除｜姓名=假丙｜內容=堂委｜日期=2099-01-11'])), ['CONFLICT', 'CONFLICT']);
  same('★★★★ 日期相同 ⇒ 第二行不用改', st(plan(sc, ['身分－解除｜姓名=假丙｜內容=堂委｜日期=2099-01-25', '身分－解除｜姓名=假丙｜內容=堂委｜日期=2099-01-25'])), ['READY', 'SAME']);
  run(sc, ['暫時不做－加入｜姓名=假丁｜崗位=主席｜日期=2099-01-04｜內容=休息']);
  same('★★★★★★ 同一項限制解除兩次、日期不同 ⇒ 有矛盾', st(plan(sc, ['暫時不做－解除｜姓名=假丁｜崗位=主席｜日期=2099-01-25', '暫時不做－解除｜姓名=假丁｜崗位=主席｜日期=2099-01-11'])), ['CONFLICT', 'CONFLICT']);
  run(sc, ['不能服侍－加入｜姓名=假戊｜日期=' + D[2] + '｜崗位=讀經']);
  const u = plan(sc, '不能服侍－取消｜姓名=假戊｜日期=' + D[2] + '｜崗位=領詩').rows[0];
  check('★★★★★ 取消另一個崗位的不能服侍 ⇒ 寫明是哪一個崗位本來沒有登記', u.status === 'SAME' && /沒有登記不能服侍（「?領詩」?）/.test(u.reason), u);
}
{
  // 「和第 1 行相同」「接受調整已經會儲存」：那一行執行失敗，就不可以仍然寫「不用改」
  const sc = buildChatRosterScene(); const g = sc.gas;
  g.writeChatRosterCells_ = () => ({ ok: false, message: '假的失敗' });
  const x = run(sc, [E('假丙', '主席', D[1], '假甲'), E('假丙', '主席', D[1], '假甲')]);
  same('★★★★★★ 相同的一行失敗 ⇒ 這一行是未執行', x.rows.map((r) => r.statusText), ['失敗', '未執行']);
  same('★★★★★★ 紀錄亦一樣', sc.log().map((r) => r.Status), ['失敗', '未執行']);
  const s2 = buildChatRosterScene(); s2.put(D[1], 'CHAIR#1', '假丙'); run(s2, ['請系統幫我調整']);
  s2.gas.apiAcceptSuggestion_locked_ = () => ({ ok: false, message: '假的失敗' });
  same('★★★★★★ 接受調整失敗 ⇒ 儲存亦是未執行', run(s2, ['接受調整｜內容=全部', '儲存']).rows.map((r) => r.statusText), ['失敗', '未執行']);
}

console.log('\n=== LA3 結果電郵 ===');
const ADD = '名單－加入｜姓名=假戊｜崗位=領詩';
const BAD = '名單－加入｜姓名=沒有這個人｜崗位=領詩';
const HAVE = '改職事表｜姓名=假甲｜崗位=主席｜日期=' + D[1];
const inbox = () => { const sc = buildChatInboxScene(); sc.config('CHAT_INBOX_MODE', 'FILES'); sc.user = ''; return sc; };
const mailOf = (rows) => { const sc = inbox(); sc.drop(sc.batch(rows)); sc.gas.chatInboxCheck_(); return sc.mails[sc.mails.length - 1]; };
{
  const m = mailOf([ADD, HAVE]);
  check('★★★★★★ 總結分開寫完成和不用改', /批次 B1 共 2 項指令：完成 1 項，不用改 1 項（沒有改動）/.test(m.body), m.body.slice(0, 300));
  check('★★★★★★ 「已完成的項目」只有真的執行了的', /第 1 行｜/.test(part(m.body, '已完成的項目')) && !/第 2 行｜/.test(part(m.body, '已完成的項目')), m.body);
  check('★★★★★★ 「不用改，沒有改動的項目」另成一段', /第 2 行｜改職事表｜假甲｜不用改｜/.test(part(m.body, '不用改，沒有改動的項目')), m.body);
  check('★★★★★★ 全部完成 ⇒ 「執行結果」寫明，不會是「（沒有）」', /沒有需要處理的項目/.test(part(m.body, '執行結果')) && !/（沒有）/.test(part(m.body, '執行結果')), part(m.body, '執行結果'));
  const only = mailOf([HAVE]);
  check('★★★★★★ 全部不用改 ⇒ 標題不可以寫已完成', only.subject === '職事表：沒有改動｜2099T1｜批次 B1', only.subject);
  check('★★★★★ 沒有執行任何一項 ⇒ 「已完成的項目」寫沒有', part(only.body, '已完成的項目') === '（沒有）', only.body);
  const mix = mailOf([ADD, BAD]);
  check('★★★★ 沒有「不用改」的一批 ⇒ 不出現那一段', mix.body.indexOf('不用改，沒有改動') === -1 && /完成 1 項，需要處理 1 項/.test(mix.body), mix.body.slice(0, 300));
  check('★★★★★ 有問題的一批 ⇒ 「執行結果」照舊列出問題行', /第 2 行｜[^\n]*不合格/.test(part(mix.body, '執行結果')) && !/沒有需要處理的項目/.test(mix.body), part(mix.body, '執行結果'));
  same('★★★★ 只寄給提交人', m.to, AMY);
  const s = inbox(); s.drop(s.batch([HAVE])); s.gas.chatInboxCheck_();
  same('★★★★★ 收件紀錄寫明沒有改動', s.gas.readSheet_(s.S.CHAT_INBOX_LOG).map((r) => r[s.C.CHAT_INBOX_LOG.NOTE]), ['全部不用改，沒有改動任何資料。']);
}
{
  const sc = buildChatRosterScene();
  same('★★★★★ 畫面的一句亦分開寫', run(sc, [ADD, HAVE]).message, '已執行 1 項。另有 1 項不用改，沒有改動。');
}

console.log('\n=== LB 教人寫的指令 ===');
{
  const sc = buildChatRosterScene();
  sc.put(D[1], 'CHAIR#1', '假丙');
  const p = plan(sc, '請系統幫我調整').rows[0];
  check('★★★★★★ 核對時教的是完整寫法', quoted(p.reason).indexOf('接受調整｜內容=全部') !== -1 && quoted(p.reason).indexOf('接受調整') === -1, p.reason);
  const r = run(sc, ['請系統幫我調整']).rows[0];
  check('★★★★★★ 完成之後教的是完整寫法', quoted(r.reason).indexOf('接受調整｜內容=全部') !== -1 && quoted(r.reason).indexOf('接受調整') === -1, r.reason);
  quoted(r.reason).forEach((cmd) => same('★★★★★★ 照寫「' + cmd + '」⇒ 可以執行', plan(sc, cmd).rows[0].status, 'READY'));
  const both = plan(sc, ['請系統幫我調整', '儲存']).rows[1];
  check('★★★★★ 同一批調整又儲存 ⇒ 教的亦是完整寫法', quoted(both.reason).indexOf('接受調整｜內容=全部') !== -1, both.reason);
  same('★★★★★★ 照寫「接受調整｜內容=全部」⇒ 執行', run(sc, ['接受調整｜內容=全部']).rows[0].statusText, '已執行');
  const old = buildChatRosterScene(); old.put(D[1], 'CHAIR#1', '假丙'); run(old, ['請系統幫我調整']);
  old.gas.apiBuildSuggestion_locked_ = () => ({ needsChoice: true });
  check('★★★★★ 兩張表都改過 ⇒ 教的亦是完整寫法', quoted(run(old, ['請系統幫我調整']).rows[0].reason).indexOf('接受調整｜內容=全部') !== -1);
}
{
  // 已儲存的批次不可以還原：教人改用「用舊版本作起點」，照寫要通過
  const sc = buildChatRosterScene();
  sc.run(sc.batch([E('假丙', '主席', D[1], '假甲'), '儲存'], 'B7'));
  const p = plan(sc, '還原批次｜內容=B7').rows[0];
  const text = [p.reason].concat(p.lines || []).join('\n');
  const cmds = quoted(text).filter((x) => /^(用舊版本作起點|整季重設)/.test(x));
  check('★★★★★★ 還原不到 ⇒ 有教人寫指令', cmds.length >= 2, text);
  cmds.forEach((cmd) => same('★★★★★★ 照寫「' + cmd + '」⇒ 通過解析', plan(sc, cmd).rows[0].status, 'READY'));
}
{
  // 其餘每一句教人改用另一個動作的字句：照寫（換上真的姓名）不可以因為寫法而不合格
  const sc = buildChatSendScene(); sc.config('WEBAPP_ALLOWED_EMAILS', SELF);
  const taught = (row) => quoted(plan(sc, row).rows[0].reason);
  const ask = taught('查詢這一格可以由誰做｜姓名=假甲｜崗位=主席｜日期=' + D[1]).filter((x) => /^查詢這個改動可不可以/.test(x))[0] || '';
  same('★★★★★★ 查詢可以由誰做，但寫了姓名 ⇒ 教的一句可以直接使用', [ask, ask && plan(sc, ask).rows[0].status], ['查詢這個改動可不可以｜姓名=假甲｜崗位=主席｜日期=' + D[1], 'ANSWER']);
  const who = quoted(plan(sc, [E('假甲', '主席', D[2]), E('假乙', '主席', D[2])].map((x) => x.replace('改職事表', '查詢這個改動可不可以'))).rows[0].reason).filter((x) => /^查詢這一格可以由誰做/.test(x))[0] || '';
  same('★★★★★★ 比較幾個人選 ⇒ 教的一句可以直接使用', [who, who && plan(sc, who).rows[0].status], ['查詢這一格可以由誰做｜崗位=主席｜日期=' + D[2], 'ANSWER']);
  const pick = taught('給所有人｜姓名=假甲').filter((x) => /^寄給指定的人/.test(x))[0] || '';
  check('★★★★★★ 只寄給某幾個人 ⇒ 教的一句連姓名', pick === '寄給指定的人｜姓名=假甲' && !/沒有寫明寄給誰|看不懂/.test(plan(sc, pick).rows[0].reason), pick);
  const paper = taught('產生個人PDF｜姓名=假甲').filter((x) => /^產生紙本/.test(x))[0] || '';
  same('★★★★★★ 只要某幾個人的 PDF ⇒ 教的一句連姓名', [paper, paper && plan(sc, paper).rows[0].status], ['產生紙本｜姓名=假甲', 'READY']);
}
{
  // 結果電郵「下一步」教的每一句
  const texts = [];
  const steps = (o, prep) => { const sc = buildChatSendScene(o); sc.config('WEBAPP_ALLOWED_EMAILS', SELF); if (prep) prep(sc); sc.run(sc.batch([ADD], 'B1')); sc.gas.apiChatSendResultMail(Q, 'B1'); return { sc: sc, text: part(sc.mails[0].body, '下一步可以做甚麼') }; };
  [steps({}), steps({}, (sc) => sc.put(D[1], 'CHAIR#1', '假丙')), steps({ noVersion: true })].forEach((x) => {
    quoted(x.text).filter((c) => Object.values(x.sc.gas.CHAT_ACTION || {}).concat(['生成初稿', '檢查我的改動', '儲存', '寄給堂委執事', '給所有人', '給變動的人', '產生紙本']).indexOf(c) !== -1).forEach((c) => {
      texts.push(c);
      const row = plan(x.sc, c).rows[0];
      check('★★★★★ 電郵「下一步」教的「' + c + '」⇒ 不會因為寫法而不合格', !/沒有寫|沒有這個動作|看不懂|要寫成|未支援/.test(row.reason), row.reason);
    });
  });
  check('★★★★ 真的有檢查到', texts.length >= 3, texts);
}

console.log('\n=== LC 請系統幫我調整 ===');
{
  const sc = buildChatRosterScene(); sc.put(D[1], 'CHAIR#1', '假丙');
  const ok = ['請系統調整並產生建議版本', '調整全季', '整季', '全部主日', '所有崗位', '2099T1', '調整 2099 年第 1 季', '第一季', '按規則調整', '謝謝'];
  same('★★★★★★ 無關重要的內容 ⇒ 照樣可以執行', ok.map((x) => plan(sc, '請系統幫我調整｜內容=' + x).rows[0].status), ok.map(() => 'READY'));
  check('★★★★★★ 核對時註明略去了甚麼', /內容「調整全季」沒有使用/.test(plan(sc, '請系統幫我調整｜內容=調整全季').rows[0].reason), plan(sc, '請系統幫我調整｜內容=調整全季').rows[0].reason);
  check('★★★★ 略去的內容很長 ⇒ 只顯示開頭', plan(sc, '請系統幫我調整｜內容=' + '好'.repeat(3000)).rows[0].reason.length < 400);
  check('★★★★ 沒有寫內容 ⇒ 沒有這一句', !/沒有使用/.test(plan(sc, '請系統幫我調整').rows[0].reason));
  same('★★★★★ 日期、崗位、姓名寫「全部」⇒ 照樣可以執行', ['日期=全季', '日期=全部', '崗位=全部', '崗位=全部崗位', '姓名=全部'].map((x) => plan(sc, '請系統幫我調整｜' + x).rows[0].status), Array(5).fill('READY'));
  const no = ['只調整 1 月 11 日', '一月十一日', D[1], '第二週', '主席', '只改讀經', '假甲', '不要改動假甲', '除了司事', '保留我的改動', '上半季', '第 3 個主日', '下星期日', '2099T2', '第二季'];
  same('★★★★★★ 看來是限制範圍 ⇒ 不合格', no.map((x) => plan(sc, '請系統幫我調整｜內容=' + x).rows[0].status), no.map(() => 'BAD'));
  const why = plan(sc, '請系統幫我調整｜內容=只調整 1 月 11 日').rows[0].reason;
  check('★★★★★★ 說明不支援，並教正確寫法', /不支援/.test(why) && why.indexOf('只調整 1 月 11 日') !== -1 && quoted(why).indexOf('請系統幫我調整') !== -1, why);
  same('★★★★★★ 日期、崗位、姓名寫了指定的 ⇒ 不合格（以前靜靜略去）', ['日期=' + D[1], '崗位=主席', '姓名=假甲', '原本=假甲'].map((x) => { const r = plan(sc, '請系統幫我調整｜' + x).rows[0]; return r.status + /不支援/.test(r.reason); }), Array(4).fill('BADtrue'));
  check('★★★★★ 要求放行規則 ⇒ 照舊說明不可以經指令放行', /不可以經指令放行/.test(plan(sc, '請系統幫我調整｜內容=放行所有違反').rows[0].reason));
  const r = run(sc, ['請系統幫我調整｜內容=調整全季']);
  check('★★★★★★ 執行之後，結果亦註明', r.rows[0].statusText === '已執行' && /內容「調整全季」沒有使用/.test(r.rows[0].reason), r.rows[0]);
  same('★★★★ 檢查、儲存多寫了內容 ⇒ 照舊不合格', ['檢查我的改動｜內容=全部', '儲存｜內容=全部'].map((x) => plan(sc, x).rows[0].status), ['BAD', 'BAD']);
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : '\n失敗 ' + fail + ' 項');
if (fail > 0) process.exitCode = 1;
