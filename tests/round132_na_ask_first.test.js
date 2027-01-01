// 第一百三十二輪批次 NA、NB 組：AI 未得到提交人確定，就不可以改動資料
// 執行方式：node tests/round132_na_ask_first.test.js
//
//   NA1　「他的回覆=」的讀取：不影響操作者、批次及摘要；舊寫法照樣讀得到
//   NA2　哪些說話是確定，哪些不是（更正、疑問、否定、另加要求）
//   NA3　自動收件：未確定 ⇒ 整批不執行，寫明原因和下一步；確定之後同樣內容照樣執行
//   NA4　不用先確定的：查詢、確認碼、AI 做的動作；〔貼上指令〕由人看過，不受影響
//   NA5　每一個會改動資料的動作都有分類
//   NB1　「職事表現況」最上面有提醒
//   NC1　仍有未處理的指令而不生成初稿 ⇒ 逐項寫明是哪幾項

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
const ADD = '名單－加入｜姓名=假戊｜崗位=領詩';
const UNAV = '不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部';
const G = open().gas;

console.log('\n=== NA1 讀取 ===');
{
  const one = (head) => { const b = G.extractChatBatches_('#指令｜B1｜2099T1｜' + head + '\n1｜' + ADD + '\n#完｜B1｜最後編號 1')[0]; return [b.operator, b.said, b.error, b.rows.length]; };
  same('★★★★★★ 操作者和回覆分開', one('操作者=假同工｜他的回覆=確定'), ['假同工', '確定', '', 1]);
  same('★★★★★ 次序調轉、有空格、全形等號', one('他的 回覆＝OK，交給系統 ｜操作者=假同工'), ['假同工', 'OK，交給系統', '', 1]);
  same('★★★★★★ 舊寫法（沒有這一項）', one('操作者=假同工'), ['假同工', '', '', 1]);
  same('★★★★★ 只有回覆，沒有操作者', one('他的回覆=確定'), ['', '確定', '', 1]);
  same('★★★★★ 回覆是空白', one('操作者=假同工｜他的回覆='), ['假同工', '', '', 1]);
  const text = (said) => G.extractChatBatches_('#指令｜B1｜2099T1｜操作者=甲' + said + '\n1｜' + ADD + '\n2｜' + UNAV + '\n#完｜B1｜最後編號 2');
  check('★★★★★★ 回覆的字眼不同（同樣是確定）⇒ 仍然認得是同一個檔案', G.chatInboxFileHash_(text('｜他的回覆=確定')) === G.chatInboxFileHash_(text('｜他的回覆=好，照做')));
  check('★★★★★★ 未確定和已確定 ⇒ 不當作同一個檔案', G.chatInboxFileHash_(text('')) !== G.chatInboxFileHash_(text('｜他的回覆=確定')));
  const oneLine = G.extractChatBatches_('#指令｜B1｜2099T1｜操作者=甲｜他的回覆=確定 1｜' + ADD + ' 2｜' + UNAV + ' #完｜B1｜最後編號 2')[0];
  same('★★★★★★ 整份文件擠在一行', [oneLine.operator, oneLine.said, oneLine.rows.length, oneLine.error], ['甲', '確定', 2, '']);
}

console.log('\n=== NA2 是不是確定 ===');
{
  ['確定', '確定。', '「確定」', '係', '係，冇問題', 'OK', 'ok', 'Yes', 'ＯＫ', '全部正確', '5 項全部正確', '以上5項全部正確，交給系統', '確定，麻煩晒', '確定，唔該', '好', '好的', '可以', '正確', '沒問題',
    '沒有錯，確定', 'OK 照 B12 做', '先加入清楚的 5 項', '先加入清楚嗰5項吧', 'Yes please', 'ok go ahead', 'yes, correct', '👍', '確定取消', 'Confirmed', '啱晒', '冇錯，加入', '好，照做', '對，全部都對', '確定了，謝謝你', '係呀', '無問題', '確定，之後幫我檢查同調整埋', '確定，然後儲存', '是，加入他', '係，兩個都要', 'OK，請系統檢查和調整']
    .forEach((t) => check('★★★★★ 是確定：' + t, G.isChatAgreement_(t)));
  ['', '？', '8月27日錄影改為假乙', '司琴係假丙', '確定，另外8月6日改為假乙', '不對', '唔係', '不正確', '取消', '唔好加', '確定嗎？', 'OK？', '好，取消', '全部正確，但司琴改假丙', '再加假丁 13/8', 'no', 'not ok', "don't", '好，還有假甲都唔得', '做好了嗎',
    '假甲', '是否正確', '未確定', '確定唔要第3項', '加埋佢', '除咗第2項都啱', '改為假乙', '可以改為假乙嗎', '幫我改司琴', '是的，不過第2項不用', '刪除第3項', '確定，之後司琴改假甲', '確定，同埋假丁', '檢查同調整', '唔要佢', '第1項啱，第2項唔啱', '再確認一次', '請你再確認', '得唔得', '係咪', '（用戶未回覆）', '確定' + '，好'.repeat(40)]
    .forEach((t) => check('★★★★★★ 不是確定：' + (t.slice(0, 20) || '（空白）'), !G.isChatAgreement_(t)));
}

console.log('\n=== NA3 自動收件 ===');
{
  const sc = open(); const text = sc.batch([ADD, UNAV]);
  sc.dropAs(text, { name: '職事表指令 未問' }); tick(sc);
  same('★★★★★★ 沒有寫回覆 ⇒ 整批不執行，資料不變', [rows(sc), sc.inboxLog()], [[], ['職事表指令 未問|1|B1||未執行']]);
  const m = sc.mails[0] || { body: '' };
  check('★★★★★★ 電郵寫明原因、下一步和原指令，只寄給提交人', sc.mails.length === 1 && m.to === AMY && /系統看不到你確定過這 2 項改動，所以沒有執行/.test(m.body) && /回到 Gemini/.test(m.body) && m.body.indexOf('假戊') !== -1, sc.mails);
  tick(sc); same('★★★★ 不重複通知', sc.mails.length, 1);
  sc.drop(text, { name: '職事表指令 已確定' }); tick(sc);
  same('★★★★★★ 確定之後，同樣的內容照樣執行', [rows(sc), sc.inboxLog()[1]], [['B1|1|已執行', 'B1|2|已執行'], '職事表指令 已確定|1|B1|B1|已完成']);
  sc.dropAs(sc.said(text, '好，照做'), { name: '職事表指令 再交' }); tick(sc);
  same('★★★★★★ 已經做過的內容換了說法再交 ⇒ 不會做第二次', [rows(sc).length, sc.inboxLog()[2]], [2, '職事表指令 再交|0|||未執行']);
}
{
  const sc = open();
  sc.dropAs(sc.said(sc.batch([ADD]), '領詩改為假己'), { name: '職事表指令 更正' }); tick(sc);
  check('★★★★★★ AI 把更正當作確定 ⇒ 不執行，電郵引述他的回覆', sc.log().length === 0 && /你的回覆「領詩改為假己」不是表示確定，所以這 1 項改動沒有執行/.test(sc.mails[0].body), sc.mails);
}
{
  const sc = open();
  sc.dropAs(sc.batch([ADD]) + '\n' + sc.said(sc.batch([UNAV], 'B2'), '確定')); tick(sc);
  same('★★★★★ 同一檔案兩批，前一批未確定 ⇒ 後一批亦不做（和前一批有問題時一樣）', [rows(sc), sc.audits('CHAT_COMMAND_EXECUTED').length], [['B2|1|未執行'], 0]);
}

console.log('\n=== NA4 不用先確定的 ===');
{
  const sc = open();
  sc.dropAs(sc.batch(['列出資料｜內容=規則'])); tick(sc);
  same('★★★★★★ 只有查詢 ⇒ 照樣執行', [sc.log().length, sc.inboxLog()[0].split('|')[4]], [1, '已完成']);
  const ui = open(); ui.user = AMY; ui.run(ui.batch([ADD]));
  same('★★★★★★ 〔貼上指令〕：人已經在畫面看過 ⇒ 不用寫回覆', rows(ui), ['B1|1|已執行']);
}

console.log('\n=== NA5 分類 ===');
{
  // 新加的動作要在這裡分類，才不會漏了要先問的
  const FREE = ['生成初稿', '檢查我的改動', '請系統幫我調整', '接受調整', '放棄調整', '儲存', '用舊版本作起點', '整季重設', '還原批次', '寄給堂委執事', '給所有人', '給變動的人', '寄給指定的人',
    '發佈公開連結', '產生個人PDF', '產生紙本', '下載職事表', '寄PDF給自己', '電郵給我', '查詢這一格可以由誰做', '查詢這個改動可不可以', '列出資料'];
  const all = Object.values(G.CHAT_ACTION); const asks = Array.from(G.CHAT_ASK_FIRST_ACTIONS);
  check('★★★★★★ 要先問的 13 個都是真的動作', asks.length === 13 && asks.every((a) => all.indexOf(a) !== -1), asks);
  same('★★★★★★ 其餘的動作都已經看過，不用先問', all.filter((a) => asks.indexOf(a) === -1), FREE);
}

console.log('\n=== NB1 現況文件 ===');
{
  const lines = G.CHAT_STATUS_HOWTO_LINES.join('\n');
  check('★★★★★★ 寫明先列出、等回覆、照抄回覆', /先用普通說話列出全部改動/.test(lines) && /停下來等用戶回覆/.test(lines) && lines.indexOf('「' + G.CHAT_REPLY_KEY + '=」') !== -1 && /不可以自己代用戶寫/.test(lines));
  const sc = open(); sc.user = AMY;
  const built = sc.gas.buildChatStatusText_(Date.now(), Date.now() + 300000).text;
  const at = built.indexOf('【' + G.CHAT_STATUS_HOWTO_TITLE + '】');
  check('★★★★★★ 真的寫在文件最上面，排在最近處理結果和規則之前', at > 0 && at < built.indexOf('【最近處理結果】') && at < built.indexOf('【規則】') && built.indexOf(G.CHAT_STATUS_HOWTO_LINES[1]) !== -1, built.slice(0, 600));
  // 第一百三十三輪批次 OC 組改成寫出完整寫法；真正要守住的是：整份文件貼回系統，亦不會當作一批指令
  same('★★★★★★ 整份文件貼回系統 ⇒ 沒有一行會當作指令', G.extractChatBatches_(built).length, 0);
}

console.log('\n=== NC1 是哪幾項未處理 ===');
{
  const f = G.describeChatUnresolved_;
  const row = (o) => Object.assign({ batch: 'B5', no: 1, action: '不能服侍－加入', nameTC: '假戊', post: '全部', date: '2099-01-04', sourceText: '' }, o);
  same('★★★★★★ 有原文就寫原文，沒有就寫動作、姓名、崗位、日期', f([row({ sourceText: '戊 4/1\n不在' }), row({ batch: 'B6' })]), '（1）戊 4/1 不在（B5）；（2）不能服侍－加入 假戊 全部 2099-01-04（B6）');
  check('★★★★★ 最多列 10 項，其餘只寫數目', /（10）[^；]*；另有 2 項$/.test(f(Array.from({ length: 12 }, () => row({})))) && f(Array.from({ length: 10 }, () => row({}))).indexOf('另有') === -1);
  const sc = open({ noVersion: true });
  sc.drop(sc.batch(['名單－加入｜姓名=沒有這個人｜崗位=領詩｜原文=某人想領詩']), { ago: 2 }); tick(sc);
  sc.drop(sc.batch(['生成初稿'], 'B2'), { ago: 1 }); tick(sc);
  const mail = sc.mails[sc.mails.length - 1];
  check('★★★★★★ 電郵和現況文件都寫明是哪一項', /仍有 1 項不合格或有矛盾的指令未處理：（1）某人想領詩（B1）/.test(mail.body.replace(/\n/g, '')) && /（1）某人想領詩/.test(sc.gas.listChatInboxRecent_(sc.gas.readChatInboxLog_(), 5).map((r) => r.note).join('\n')), mail);
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : '\n有 ' + fail + ' 項不通過');
process.exitCode = fail === 0 ? 0 : 1;
