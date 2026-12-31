// 第一百二十五輪批次 GC 組：〔貼上指令〕結果通知、電郵給我
// 執行方式：node tests/round125_gc_mail.test.js
//
//   GC1　電郵給我：解讀及核對
//   GC2　內容、附件；資料和「列出資料」相同；Excel 只有那一份資料
//   GC3　信內及 Excel 沒有試算表連結、個人連結、電郵、電話
//   GC4　結果通知：標題、總結、次序、確認碼
//   GC5　收件人只可以是提交的人自己；同一批只寄一次；寄不到有紀錄
//   GC6　SendLog 的結果通知不當作寄出過職事表
//   GC7　畫面：勾選框預設勾選；全部做完才寄一次
//   GC8　範本可以由管理員修改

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
const scene = (o) => { const sc = buildChatSendScene(o); sc.config('WEBAPP_ALLOWED_EMAILS', SELF); return sc; };
let n = 0;
const plan = (sc, rows) => sc.plan(sc.batch([].concat(rows), 'P' + (++n))).rows;
const go = (sc, rows, id) => { const r = sc.run(sc.batch([].concat(rows), id || 'G' + (++n))); return { res: r, steps: r.job ? sc.finishJobs() : [] }; };
const last = (x) => x.steps[x.steps.length - 1];
const partOf = (text, title) => (text.split('【' + title + '】\n')[1] || '').split('\n\n')[0];
const xmlOf = (blob) => { const o = {}; blob.data.forEach((p) => { o[p.name] = p.text; }); return o; };
// 由 XML 讀回每一行的文字
const rowsOf = (blob) => (xmlOf(blob)['xl/worksheets/sheet1.xml'].match(/<row [\s\S]*?<\/row>/g) || []).map((r) => (r.match(/<t [^>]*>[\s\S]*?<\/t>/g) || [])
  .map((t) => t.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')));
const list = (sc, what) => plan(sc, '列出資料｜內容=' + what)[0].lines;

console.log('\n=== GC1 解讀 ===');
{
  const sc = scene();
  const items = (row) => { const r = plan(sc, row)[0]; return r.status === 'READY' ? r.jobData.items.map((x) => x.kind + (x.pdf ? '+PDF' : '') + (x.excel ? '+XLSX' : '')).join(' ') : r.status + '：' + r.reason; };
  same('★★★★★★ 內容的各種寫法', ['職事表 PDF', '職事表 Excel', '職事表', '職事表 PDF、Excel', '規則', '不能服侍 Excel', '事奉人員名單、現況'].map((x) => items('電郵給我｜內容=' + x)),
    ['ROSTER+PDF', 'ROSTER+XLSX', 'ROSTER+PDF', 'ROSTER+PDF+XLSX', 'RULES', 'UNAVAILABLE+XLSX', 'PEOPLE SITUATION']);
  same('★★★★★★ 只有原文提到 Excel ⇒ 亦附上', [items('電郵給我｜內容=不能服侍｜原文=寄一份不能服侍的 excel 給我'), items('電郵給我｜內容=職事表｜原文=職事表 Excel')], ['UNAVAILABLE+XLSX', 'ROSTER+XLSX']);
  check('★★★★★ 看不懂 ⇒ 不合格並列出可以寫甚麼', /看不懂「薪酬」；內容可以寫：職事表 PDF、職事表 Excel、規則、不能服侍、事奉人員名單、現況/.test(items('電郵給我｜內容=薪酬')), items('電郵給我｜內容=薪酬'));
  check('★★★★ 沒有寫內容 ⇒ 不合格', /沒有寫要寄甚麼/.test(items('電郵給我')));
  check('★★★★ 其他資料沒有 PDF ⇒ 不合格', /只有職事表可以附 PDF/.test(items('電郵給我｜內容=規則 PDF')));
  check('★★★★★★ 寫了姓名 ⇒ 不合格（只可以寄給自己）', /只可以寄給你自己/.test(items('電郵給我｜姓名=假乙｜內容=規則')));
  check('★★★★★ 核對時寫明寄給自己及附件', /寄到你自己的信箱：職事表（附 Excel）、規則（寫在信內）$/.test(plan(sc, '電郵給我｜內容=職事表 Excel、規則')[0].reason));
  const none = scene({ noVersion: true });
  same('★★★★★ 未有職事表：規則可以寄，職事表不可以', [plan(none, '電郵給我｜內容=規則')[0].status, plan(none, '電郵給我｜內容=職事表')[0].status], ['READY', 'BAD']);
  const mix = plan(sc, ['改職事表｜姓名=不存在｜崗位=讀經｜日期=' + D[0], '儲存', '電郵給我｜內容=職事表 PDF', '電郵給我｜內容=規則']);
  same('★★★★★ 儲存不到 ⇒ 不寄職事表；其他資料照寄', mix.map((r) => r.status), ['BAD', 'BAD', 'BAD', 'READY']);
}

console.log('\n=== GC2 內容及附件 ===');
{
  const sc = scene();
  go(sc, '不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部');
  const x = go(sc, '電郵給我｜內容=職事表 PDF、職事表 Excel、規則、不能服侍 Excel、事奉人員名單、現況');
  const m = sc.mails[0];
  same('★★★★★★ 寄出一封，只寄給自己', [sc.mails.map((y) => y.to), last(x).ok], [[SELF], true]);
  same('★★★★★★ 附件', m.files, [sc.gas.buildAttachmentName_(Q, 1, '完整版'), Q + '_職事表_第1版.xlsx', Q + '_不能服侍.xlsx']);
  const text = m.body;
  same('★★★★★★ 規則、不能服侍、名單和「列出資料」相同', [partOf(text, '規則').split('\n'), partOf(text, '不能服侍').split('\n'), partOf(text, '事奉人員名單').split('\n')],
    [list(sc, '規則'), list(sc, '不能服侍'), list(sc, '事奉人員名單').map((l) => l.replace('名單｜', ''))]);
  check('★★★★★ 現況和〔複製現況〕相同', /【候補】/.test(text) && partOf(text, '每人事奉') === partOf(sc.gas.apiGetChatSituation(Q).text, '每人事奉'));
  const roster = m.options.attachments[1];
  same('★★★★★★ 職事表 Excel：每一格和 PDF 的版面相同', rowsOf(roster), sc.gas.buildRosterOutputForVersion_(Q, 1).sheets[0].values.map((r) => r.map(String)));
  same('★★★★★★ 只有一張工作表，沒有外部連結', [(xmlOf(roster)['xl/workbook.xml'].match(/<sheet /g) || []).length, Object.keys(xmlOf(roster)).filter((k) => /external|hyperlink/i.test(k)).length, /hyperlink|TargetMode/i.test(JSON.stringify(roster.data))], [1, 0, false]);
  same('★★★★★★ 不能服侍 Excel 只有那一份資料', rowsOf(m.options.attachments[2]), [['姓名', '日期及崗位'], ['假戊', D[1] + ' 全部']]);
  same('★★★★ 欄名', [1, 26, 27, 52, 53, 702, 703].map((c) => sc.gas.chatXlsxColumn_(c)), ['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  same('★★★★ 特別符號要轉義，控制字元要去掉', rowsOf({ data: Object.entries(sc.gas.buildChatXlsxParts_({ name: 'x', values: [['a<b>&"c"\u0001']], columnWidths: [100] })).map(([k, v]) => ({ name: k, text: v })) }), [['a<b>&"c"']]);
  check('★★★★★ HTML 逐項一行', /<h3[^>]*>不能服侍<\/h3><div[^>]*>假戊｜/.test(m.options.htmlBody), m.options.htmlBody.slice(0, 500));
}

console.log('\n=== GC3 不可以有的資料 ===');
{
  const sc = scene();
  const g = sc.gas;
  const ID = 'k9'.repeat(16);   // 假編號，長度和真的相近
  const nasty = ['聯絡 a.b@example.invalid', '電話 021 123 4567', 'https://script.google.com/a/macros/x/s/ABC/exec?p=TOKEN&q=1', 'https://docs.google.com/spreadsheets/d/' + ID + '/edit', 'token ' + ID];
  const clean = (t) => !/@example|021 123|script\.google|spreadsheets|k9k9k9/.test(t);
  const body = g.renderChatMailSections_([{ title: '試', lines: nasty }]);
  check('★★★★★★ 信內沒有電郵、電話、個人連結、試算表連結、token', clean(body.plain) && clean(body.html) && /已略去/.test(body.plain), body.plain);
  check('★★★★★★ 總結一句亦要去掉', clean(JSON.stringify(g.chatMailPlaceholders_(Q, { summary: nasty.join(' '), sections: [] }, true))));
  check('★★★★★★ Excel 亦要去掉', clean(JSON.stringify(g.buildChatXlsxParts_({ name: 'x', values: [nasty], columnWidths: [100] }))));
  const link = 'https://drive.google.com/file/d/' + ID + '/view?usp=drivesdk';
  const kept = g.renderChatMailSections_([{ title: '試', lines: ['全表 PDF｜' + link] }]);
  check('★★★★★ PDF 的檔案連結保留，HTML 可以直接按', kept.plain.indexOf(link) !== -1 && kept.html.indexOf('<a href="' + link + '">開啟</a>') !== -1, kept);
  check('★★★★★★ HTML 要轉義', g.renderChatMailSections_([{ title: '<b>', lines: ['<img src=x>'] }]).html.indexOf('<img') === -1);
  // 用真的一批：名單、原文、回覆含有別人的電郵電話
  const x = go(sc, ['名單－加入｜姓名=c.d@example.invalid｜崗位=讀經｜原文=打 021 555 6666 找他', '電郵給我｜內容=現況'], 'B1');
  g.apiChatSendResultMail(Q, 'B1');
  check('★★★★★★ 整個流程寄出的每一封都沒有別人的電郵、電話、網址', x && sc.mails.length === 2 && sc.mails.every((m) => !/@example|021 555|https?:|P97\d\d/.test(m.body + m.options.htmlBody)), sc.mails.map((m) => m.body.match(/.*(@example|021 555|https?:|P97\d\d).*/g)));
}

console.log('\n=== GC4 結果通知的內容 ===');
{
  const sc = scene();
  go(sc, ['不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部', '名單－加入｜姓名=不存在｜崗位=讀經', '列出資料｜內容=不能服侍'], 'B1');
  same('★★★★★★ 寄出', sc.gas.apiChatSendResultMail(Q, 'B1').sent, true);
  const m = sc.mails[0];
  same('★★★★★★ 標題寫明部分完成、季度、批次', m.subject, '職事表：部分完成｜2099T1｜批次 B1');
  check('★★★★★★ 最上面一句總結', /^部分完成：批次 B1 共 3 項指令：完成 2 項，需要處理 1 項/.test(m.body), m.body.slice(0, 200));
  same('★★★★★★ 次序：需要處理 → 已完成 → 進度 → 下一步', m.body.match(/【.+】/g), ['【需要處理的項目】', '【已完成的項目】', '【這一季的進度】', '【下一步可以做甚麼】']);
  check('★★★★★★ 不合格的一項寫明原因', /^第 2 行｜名單－加入｜不存在｜不合格｜.*找不到「不存在」/.test(partOf(m.body, '需要處理的項目')), partOf(m.body, '需要處理的項目'));
  check('★★★★★ 已完成的包括查詢結果及明細', /第 1 行｜不能服侍－加入｜假戊｜已執行/.test(partOf(m.body, '已完成的項目')) && /　・假戊｜/.test(partOf(m.body, '已完成的項目')), partOf(m.body, '已完成的項目'));
  const now = partOf(sc.gas.apiGetChatSituation(Q).text, '現況').split('\n').filter((l) => /^第 \d 步/.test(l));
  same('★★★★★ 進度和〔複製現況〕相同', partOf(m.body, '這一季的進度').split('\n').filter((l) => /^第 \d 步/.test(l)), now);
  check('★★★★ 下一步：請 Gemini 改正', /請它改正，用新的批次編號/.test(partOf(m.body, '下一步可以做甚麼')));

  const w = scene();
  const code = w.codeOf(go(w, '整季重設', 'B2').res);
  w.gas.apiChatSendResultMail(Q, 'B2');
  const need = partOf(w.mails[0].body, '需要處理的項目');
  check('★★★★★★ 等候確認 ⇒ 需要你處理：影響、確認碼、回到 Gemini 說「確認」', w.mails[0].subject === '職事表：需要你處理｜2099T1｜批次 B2'
    && /等候確認｜影響：整季重設：清除這一季全部版本/.test(need) && need.indexOf('回到 Gemini 說「確認」和確認碼 ' + code) !== -1 && /　・會清除｜/.test(need), need);
  // 寄出結果通知會在 SendLog 留下一行；不可以令等候確認的確認碼失效
  [['整季重設'], ['用舊版本作起點｜內容=第 0 版', '用舊版本作起點'], ['寄給堂委執事'], ['給所有人'], ['發佈公開連結'], ['還原批次｜內容=B0', '還原批次']].forEach(([one, two]) => {
    const s = scene();
    if (/還原/.test(one)) go(s, '不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部', 'B0');
    const first = go(s, one, 'B1').res; const c = s.codeOf(first);
    const mail = s.gas.apiChatSendResultMail(Q, 'B1');
    const r = s.plan(s.batch([(two || one) + '｜內容=確認碼 ' + c], 'B2')).rows[0];
    same('★★★★★★ 寄出結果通知之後，確認碼仍然有效：' + (two || one), [!!c, mail.sent, r.status], [true, true, 'READY']);
    if (r.status !== 'READY') console.log('      ' + first.rows[0].reason + ' ／ ' + r.reason);
  });
  {
    const s = scene(); const c = s.codeOf(go(s, '整季重設', 'B1').res);
    s.gas.writeSendLogRows_([{ recipientType: 'LIST', personId: '', email: SELF, displayName: '假甲', hash: '', summary: '', attachmentName: '', status: 'SENT', messageId: '', errorMessage: '' }], { quarterId: Q, versionNo: 1, stage: 'REVIEW' });
    check('★★★★★★ 真的多了寄出職事表的紀錄 ⇒ 確認碼照樣失效', /確認碼已經失效/.test(s.plan(s.batch(['整季重設｜內容=確認碼 ' + c], 'B4')).rows[0].reason));
  }
  const d = scene();
  go(d, '不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部', 'B3'); d.gas.apiChatSendResultMail(Q, 'B3');
  same('★★★★★ 全部完成', d.mails[0].subject, '職事表：已完成｜2099T1｜批次 B3');
  const e = scene({ noVersion: true });
  go(e, ['不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部'], 'B4');
  const owed = e.plan(e.batch(['列出資料｜內容=規則'], 'Z1')).missing;
  e.gas.apiChatSendResultMail(Q, 'B4');
  same('★★★★★★ 仍然欠的資料和核對結果相同', partOf(e.mails[0].body, '需要處理的項目').split('\n'), owed.map((x) => '仍然欠｜' + x));
  check('★★★★ 有東西欠', owed.length > 0 && /仍然欠 \d+ 項資料/.test(e.mails[0].body), owed);
  const u = scene(); u.put(D[0], 'READ#1', '假戊');
  go(u, '檢查我的改動', 'B5'); u.gas.apiChatSendResultMail(Q, 'B5');
  check('★★★★ 剛檢查過、仍有要留意的 ⇒ 下一步是調整或儲存，不再叫人檢查', /想系統填補未有人的格、處理要留意的地方，就寫「請系統幫我調整」；照現時的安排，就寫「儲存」/.test(partOf(u.mails[0].body, '下一步可以做甚麼')), partOf(u.mails[0].body, '下一步可以做甚麼'));
}

console.log('\n=== GC5 收件人、只寄一次 ===');
{
  const sc = scene();
  sc.config('MAIL_REDIRECT_ALL_TO', 'other@example.invalid');
  go(sc, '電郵給我｜內容=規則', 'B1');
  const a = sc.gas.apiChatSendResultMail(Q, 'B1'); const b = sc.gas.apiChatSendResultMail(Q, 'B1');
  same('★★★★★★ 有轉寄設定亦只寄給自己', sc.mails.map((m) => m.to), [SELF, SELF]);
  same('★★★★★★ 同一批只寄一次', [a.sent, b.sent, /已經寄過/.test(b.message), sc.mails.length], [true, false, true, 2]);
  const again = sc.run(sc.batch(['電郵給我｜內容=規則'], 'B1'));
  same('★★★★★★ 重複貼上 ⇒ 不執行、不再寄', [again.executed, sc.gas.apiChatSendResultMail(Q, 'B1').sent, sc.mails.length], [false, false, 2]);
  const A = sc.C.AUDIT_LOG;
  const audits = (s) => s.gas.readSheet_(s.S.AUDIT_LOG).filter((r) => r[A.ACTION] === 'CHAT_RESULT_MAIL_SKIPPED').map((r) => r[A.NOTES]);
  const v = scene();
  go(v, '不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部', 'B1');
  v.config('WEBAPP_ALLOWED_EMAILS', 'other@example.invalid');
  same('★★★★★★ 不在可以修改的名單 ⇒ 不寄，並有紀錄', [v.gas.sendChatResultMail_(Q, 'B1', SELF).sent, v.mails.length, audits(v).length, /不在可以修改的名單/.test(audits(v)[0])], [false, 0, 1, true]);
  v.config('WEBAPP_ALLOWED_EMAILS', SELF + ',other@example.invalid');
  same('★★★★★★ 不是提交的人 ⇒ 不寄', [v.gas.sendChatResultMail_(Q, 'B1', 'other@example.invalid').sent, /不是你提交/.test(audits(v)[1])], [false, true]);
  same('★★★★ 沒有這一批 ⇒ 不寄', v.gas.apiChatSendResultMail(Q, 'B99').sent, false);
  v.gas.MailApp.sendEmail = () => { throw new Error('今日寄信額度已用完'); };
  const f = v.gas.apiChatSendResultMail(Q, 'B1');
  v.gas.MailApp.sendEmail = (to) => v.mails.push({ to: to });
  same('★★★★★ 寄不到 ⇒ 照實寫明；之後可以再寄', [f.sent, /額度已用完/.test(f.message), v.gas.apiChatSendResultMail(Q, 'B1').sent], [false, true, true]);
  const j = scene();
  j.run(j.batch(['電郵給我｜內容=規則'], 'B1'));
  same('★★★★★★ 還有未完成的工作 ⇒ 未寄', [j.gas.apiChatSendResultMail(Q, 'B1').sent, j.mails.length], [false, 0]);
  const lost = scene();
  lost.run(lost.batch(['電郵給我｜內容=規則'], 'B1'));
  lost.config('WEBAPP_ALLOWED_EMAILS', 'other@example.invalid');
  same('★★★★★★ 電郵給我：寄出一刻再核對一次', [lost.finishJobs()[0].ok, lost.mails.length], [false, 0]);
}

console.log('\n=== GC6 SendLog ===');
{
  const sc = scene();
  const g = sc.gas;
  const dash = () => { const p = g.buildDashboardPartA_(Q); return JSON.stringify([p.officialSentOnce, p.lastSentAt, p.buttons]); };
  const before = [dash(), JSON.stringify(g.listSendHistory_(Q)), JSON.stringify(g.findLastSentSnapshot_(Q)), JSON.stringify(g.buildSendHistoryView_(Q))];
  go(sc, '電郵給我｜內容=規則', 'B1'); g.apiChatSendResultMail(Q, 'B1');
  const L = sc.C.SEND_LOG;
  const rows = g.readSheet_(sc.S.SEND_LOG);
  same('★★★★★★ 寫入 SendLog，註明是結果通知', rows.map((r) => [r[L.STAGE], r[L.STATUS], r[L.EMAIL], r[L.PERSON_ID], r[L.ASSIGNMENT_SUMMARY]]),
    [['RESULT', 'SENT', SELF, '', '批次 B1「電郵給我」：規則（寫在信內）'], ['RESULT', 'SENT', SELF, '', '批次 B1 的結果通知：已完成']]);
  same('★★★★★★ 狀態卡、寄出紀錄、上次寄出全部不變', [dash(), JSON.stringify(g.listSendHistory_(Q)), JSON.stringify(g.findLastSentSnapshot_(Q)), JSON.stringify(g.buildSendHistoryView_(Q))], before);
  const real = sc.send('寄給堂委執事');
  g.buildDashboardPartA_(Q);
  const own = sc.sendLog().filter((r) => /\|REVIEW\|/.test(r)).length;
  same('★★★★★ 真正的寄出照樣計算', [real.steps.length > 0, own > 0, g.listSendHistory_(Q).length], [true, true, 1]);
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'Invariants.gs'), 'utf8');
  check('★★★★ 「模擬模式沒有真實寄出」一項不把結果通知當作問題', /=== MAIL_STAGES\.RESULT\) return;/.test(src));
  g.writeSendLogRows_ = () => { throw new Error('試算表暫時沒有回應'); };
  const y = last(go(sc, '電郵給我｜內容=規則'));
  same('★★★★★ 已寄出而寫不到紀錄 ⇒ 不說成失敗，寫明', [y.ok, /寄件紀錄未能寫入/.test(y.message)], [true, true]);
}

async function uiTests() {
  console.log('\n=== GC7 畫面 ===');
  const mailed = (e) => e.calls.filter((c) => c === 'apiChatSendResultMail').length;
  const sc = scene();
  const e = makeUi(sc);
  e.ui.openChatCommand();
  check('★★★★★★ 有「完成後電郵通知我」，預設勾選', e.q('chatNodes_.mailMe.checked') === true && /完成後電郵通知我/.test(e.body()));
  e.paste(sc.batch(['電郵給我｜內容=規則', '產生紙本'], 'U1'));
  await e.press('核對');
  same('★★★★★ 只核對 ⇒ 不寄', mailed(e), 0);
  await e.press(/^執行/);
  const order = e.calls.filter((c) => /JobContinue|ResultMail/.test(c));
  same('★★★★★★ 全部做完才寄一次', [order, sc.mails.filter((m) => /已完成/.test(m.subject)).length], [['apiChatJobContinue', 'apiChatJobContinue', 'apiChatSendResultMail'], 1]);
  check('★★★★★ 完成窗寫明已寄到自己的信箱', /結果已經寄到你自己的信箱/.test(e.body()), e.body());
  e.ui.openChatCommand();
  e.paste(sc.batch(['電郵給我｜內容=規則', '產生紙本'], 'U1'));
  await e.press('核對');
  same('★★★★★★ 重複貼上 ⇒ 不可以執行，不再寄', [e.run().disabled, mailed(e)], [true, 1]);

  const off = makeUi(sc);
  off.ui.openChatCommand();
  off.q('chatNodes_.mailMe.checked = false; chatNodes_.mailMe.fire("change");');
  off.paste(sc.batch(['檢查我的改動'], 'U2'));
  await off.press('核對'); await off.press(/^執行/);
  same('★★★★★★ 取消勾選 ⇒ 不寄', [off.title(), mailed(off)], ['指令已經執行', 0]);
  off.ui.openChatCommand();
  same('★★★★ 同一頁再打開，保留選擇', off.q('chatNodes_.mailMe.checked'), false);

  const cut = scene(); const c = makeUi(cut);
  const real = cut.gas.apiChatJobContinue;
  cut.gas.apiChatJobContinue = () => { throw new Error('網絡中斷'); };
  c.ui.openChatCommand();
  c.paste(cut.batch(['電郵給我｜內容=規則'], 'U3'));
  await c.press('核對'); await c.press(/^執行/);
  same('★★★★★ 中途停止 ⇒ 未寄', mailed(c), 0);
  cut.gas.apiChatJobContinue = real;
  await c.press('繼續未完成的指令');
  same('★★★★★★ 繼續做完之後才寄', [mailed(c), cut.mails.length], [1, 2]);

  const bad = scene(); const b = makeUi(bad);
  bad.gas.apiChatSendResultMail = () => { throw new Error('寄信服務沒有回應'); };
  b.ui.openChatCommand();
  b.paste(bad.batch(['檢查我的改動'], 'U4'));
  await b.press('核對'); await b.press(/^執行/);
  check('★★★★★ 寄不到 ⇒ 指令照樣完成，寫明沒有寄出', b.title() === '指令已經執行' && /結果通知沒有寄出：寄信服務沒有回應/.test(b.body()), b.body());
}

console.log('\n=== GC8 範本 ===');
{
  const sc = scene();
  const T = sc.C.EMAIL_TEMPLATES;
  const head = Object.keys(T).map((k) => T[k]);
  sc.appendRows(sc.ss, sc.S.EMAIL_TEMPLATES, head, [{ [T.TEMPLATE_ID]: 'TPL_CHAT_RESULT_TC', [T.STAGE]: 'CHAT_RESULT', [T.LANG]: 'TC', [T.SUBJECT]: '自訂 {BatchID}', [T.BODY_HTML]: '<p>你好</p>{MailSections}', [T.BODY_PLAIN]: '你好\n{MailSections}', [T.ATTACH_TYPE]: 'NONE', [T.ACTIVE]: true }]);
  go(sc, '檢查我的改動', 'B1'); sc.gas.apiChatSendResultMail(Q, 'B1');
  same('★★★★★★ 用 EmailTemplates 的文字', [sc.mails[0].subject, sc.mails[0].body.split('\n')[0]], ['自訂 B1', '你好']);
  same('★★★★★ 補建種子有兩個範本', sc.gas.EMAIL_TEMPLATE_SEEDS.filter((s) => /^TPL_CHAT_/.test(s.templateId)).map((s) => s.templateId), ['TPL_CHAT_RESULT_TC', 'TPL_CHAT_DATA_TC']);
}

uiTests().then(() => {
  finished = true;
  console.log(fail ? `\n${fail} 項失敗` : '\n全部通過');
  process.exitCode = fail ? 1 : 0;
}).catch((err) => { console.log('FAIL  ' + err.stack); process.exitCode = 1; });
