// 第一百三十三輪批次 OA 至 OC 組：Gemini 交來的檔案寫法不對
// 執行方式：node tests/round133_oa_loose_file.test.js
//
//   OA1　標記變成標題而失去「#」，或者寫成「職事表指令」⇒ 意思不會弄錯的照樣讀得到
//   OA2　意思不明確的 ⇒ 整批不執行；要先問用戶的規定完全不變
//   OB1　找不到一批指令 ⇒ 過了五分鐘就通知，寫明原因、下一步和檔案內容
//   OC1　「職事表現況」寫出完整寫法；照著寫，系統就讀得到

const { buildChatInboxScene, AMY } = require('./helpers/chat_inbox_scene.js');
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

const open = (o) => { const sc = buildChatInboxScene(o); sc.config('CHAT_INBOX_MODE', 'FILES'); sc.user = ''; return sc; };
const tick = (sc) => sc.gas.chatInboxCheck_();
const rows = (sc) => sc.log().map((r) => [r.BatchID, r.LineNo, r.Status].join('|'));
const G = open().gas;
const ADD = '名單－加入｜姓名=假戊｜崗位=領詩';
const UNAV = '不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部';
const brief = (text) => G.extractChatBatches_(text).map((b) => [b.id, b.quarterId, b.said, b.rows.length, b.error]);

// 2027-01-01 在教會 Gemini 帳戶真正交來的兩個檔案（姓名、日期已改）
const REAL_HEADING = '\ufeff職事表指令｜B167｜2099T1\r\n1｜名單－加入｜姓名=假戊｜崗位=領詩｜原文=領詩加假戊\r\n\r\n\r\n#完｜B167｜最後編號 1';
const REAL_INVENTED = '\ufeff他的回覆=啱 #指令 季度=2099T1 批次=B168 改職事表｜' + D[1] + '｜領詩｜假戊';

console.log('\n=== OA1 讀得到 ===');
{
  const want = [['B1', '2099T1', '確定', 2, '']];
  const text = (head, end) => head + '｜B1｜2099T1｜操作者=甲｜他的回覆=確定\n1｜' + ADD + '\n2｜' + UNAV + '\n' + end + '｜B1｜最後編號 2';
  [['指令', '#完'], ['職事表指令', '#完'], ['# 職事表指令', '#完'], ['##指令', '##完'], ['指令', '完'], ['＃職事表指令', '＃完'], ['#指令', '完']].forEach(([head, end]) => {
    same('★★★★★★ 開始寫「' + head + '」、結尾寫「' + end + '」', brief(text(head, end)), want);
    same('★★★★★ 同上，擠在一行', brief('\ufeff' + text(head, end).replace(/\n/g, ' ')), want);
  });
  same('★★★★★★ 真實檔案一：標題失去「#」', brief(REAL_HEADING), [['B167', '2099T1', '', 1, '']]);
  same('★★★★★ 一個檔案兩批', brief(text('指令', '完') + '\n' + text('職事表指令', '#完').replace(/B1/g, 'B2')).map((b) => b[0] + b[4]), ['B1', 'B2']);
  same('★★★★★★ 擠在一行的兩批，正確寫法照舊', brief(text('# 指令', '# 完').replace(/\n/g, ' ') + ' ' + text('#指令', '#完').replace(/B1/g, 'B2').replace(/\n/g, ' ')).map((b) => b[0] + b[4]), ['B1', 'B2']);
}

console.log('\n=== OA2 不可以猜 ===');
{
  const body = '\n1｜' + ADD + '\n#完｜B1｜最後編號 1';
  ['指令｜B1', '指令｜B1｜下一季', '指令｜第一批｜2099T1', '指令的寫法｜B1｜2099T1', '指令｜操作者=甲｜他的回覆=確定'].forEach((head) => {
    const b = G.extractChatBatches_(head + body);
    check('★★★★★★ 開始寫「' + head + '」⇒ 不執行', b.length === 1 && /欠「#指令」這一行/.test(b[0].error), b);
  });
  const end = (line) => G.extractChatBatches_('指令｜B1｜2099T1｜他的回覆=確定\n1｜' + ADD + '\n' + line)[0].error;
  check('★★★★★★ 結尾欠最後編號、批次編號不同、或者沒有結尾 ⇒ 不執行', [end('完｜B1'), end('完｜B2｜最後編號 1'), end('完成'), end('')].every((e) => e !== ''), [end('完｜B1'), end('完｜B2｜最後編號 1'), end('完成'), end('')]);
  check('★★★★★★ 最後編號和行數不同 ⇒ 不執行', end('完｜B1｜最後編號 3') !== '');
  same('★★★★★★ 真實檔案二：自己想出來的寫法 ⇒ 不當作一批指令', brief(REAL_INVENTED), []);
  same('★★★★★ 原文提及「指令」「完」不是新一行', G.extractChatBatches_('#指令｜B1｜2099T1｜他的回覆=確定 1｜' + ADD + '｜原文=他說 指令 已做 完 #完｜B1｜最後編號 1').map((b) => [b.error, b.rows[0].fields['原文']]), [['', '他說 指令 已做 完']]);

  const sc = open(); sc.dropAs(REAL_HEADING); tick(sc);
  check('★★★★★★ 真實檔案一沒有用戶的確定 ⇒ 仍然不執行，寫明原因', sc.log().length === 0 && sc.mails.length === 1 && /系統看不到你確定過這 1 項改動/.test(sc.mails[0].body), sc.mails);
  const ok = open(); ok.dropAs(REAL_HEADING.replace('2099T1', '2099T1｜操作者=同工｜他的回覆=啱')); tick(ok);
  same('★★★★★★ 有用戶的確定 ⇒ 執行', rows(ok), ['B167|1|已執行']);
  const bad = open(); bad.dropAs(REAL_HEADING.replace('2099T1', '2099T1｜操作者=同工｜他的回覆=唔係')); tick(bad);
  same('★★★★★★ 回覆不是確定 ⇒ 不執行', rows(bad), []);
}

console.log('\n=== OB1 早些通知 ===');
{
  const sc = open(); const f = sc.dropAs(REAL_INVENTED, { ago: 4, name: '職事表指令 自創' });
  same('★★★★★★ 未夠五分鐘 ⇒ 可能仍在寫入，不通知', [tick(sc).handled, sc.mails.length], [0, 0]);
  sc.drive.edit(f.id, REAL_INVENTED, AMY, 6); tick(sc);
  const m = sc.mails[0] || { body: '' };
  check('★★★★★★ 過了五分鐘 ⇒ 不執行；電郵寫明原因、下一步和檔案內容，只寄給提交人', sc.log().length === 0 && sc.mails.length === 1 && m.to === AMY && /檔案的寫法不對，沒有「#指令」這一行/.test(m.body)
    && /你要求的改動沒有做/.test(m.body) && /New chat/.test(m.body) && /檔案的內容：他的回覆=啱 #指令/.test(m.body.replace(/\n/g, '')), sc.mails);
  check('★★★★★★ 「職事表現況」亦寫明，問「做好了嗎」才答得到', sc.gas.listChatInboxRecent_(sc.gas.readChatInboxLog_(), 5).some((r) => /寫法不對/.test(r.note)), sc.inboxLog());
  tick(sc); same('★★★★★ 不重複通知', sc.mails.length, 1);
  sc.drive.edit(f.id, sc.said(sc.batch([ADD]), '確定'), AMY); tick(sc);
  same('★★★★★★ 之後改好內容 ⇒ 照樣執行', rows(sc), ['B1|1|已執行']);
}
{
  const sc = open(); const text = sc.batch([ADD]);
  sc.drop(text.replace(/\n#完.*/, ''), { ago: 20 }); sc.dropAs('', { ago: 20 });
  same('★★★★★★ 有「#指令」而未有「#完」、或者仍是空白 ⇒ 照舊等 30 分鐘', [tick(sc).handled, sc.mails.length], [0, 0]);
}

console.log('\n=== OC1 現況文件寫出完整寫法 ===');
{
  const sc = open(); sc.user = AMY;
  const built = sc.gas.buildChatStatusText_(Date.now(), Date.now() + 300000).text;
  const lines = G.CHAT_STATUS_HOWTO_LINES;
  check('★★★★★★ 提醒的每一行都原文寫入文件，沒有被清走', lines.every((l) => built.indexOf(l) !== -1), lines.filter((l) => built.indexOf(l) === -1));
  const quoted = lines.join('\n').match(/「(?:#指令|1｜|#完)[^」]*」/g).map((x) => x.slice(1, -1));
  same('★★★★★★ 三部分都有寫', quoted.length, 3);
  const filled = [quoted[0].replace('批次編號', 'B1').replace('季度', '2099T1') + '好，照做', quoted[1], quoted[2].replace('批次編號', 'B1').replace('3', '1')].join('\n');
  const b = G.extractChatBatches_(filled)[0];
  same('★★★★★★ 照著寫 ⇒ 系統完整讀得到', [b.error, b.operator, b.said, b.rows.length, b.rows[0].error, G.chatAskFirstProblem_(b)], ['', '同工', '好，照做', 1, '', '']);
  check('★★★★★ 例子的動作和項目都是真的', Object.values(G.CHAT_ACTION).indexOf(b.rows[0].action) !== -1 && ['姓名', '崗位', '日期', '原本', '原文'].every((k) => b.rows[0].fields[k]), b.rows[0]);
  check('★★★★★★ 提到的兩個地方，文件內真的有', built.indexOf('可用的動作｜') !== -1 && built.indexOf('這一季已用過的批次編號') !== -1);
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : '\n有 ' + fail + ' 項不通過');
process.exitCode = fail === 0 ? 0 : 1;
