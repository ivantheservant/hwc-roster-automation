// 第一百二十五輪批次 GB 組：〔貼上指令〕產生個人 PDF、產生紙本、下載職事表、寄 PDF 給自己
// 執行方式：node tests/round125_gb_paper.test.js
//
//   GB1　核對：寫明用哪一版、哪些人；沒有寫姓名 ⇒ 沒有電郵的人
//   GB2　執行結果和介面按鈕相同；寄 PDF 只寄給執行者自己
//   GB3　分段產生：未完成寫明完成多少，之後繼續；失敗的寫明是誰
//   GB4　和同一批的儲存一起：先儲存，用新的一版；儲存不到就不產生
//   GB5　不在可以修改的名單 ⇒ 不可以寄
//   GB6　畫面：檔案連結可以直接按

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
const scene = () => { const sc = buildChatSendScene(); sc.config('WEBAPP_ALLOWED_EMAILS', SELF); return sc; };
let n = 0;
const plan = (sc, rows) => sc.plan(sc.batch([].concat(rows), 'P' + (++n))).rows;
const go = (sc, rows) => { const r = sc.run(sc.batch([].concat(rows), 'G' + (++n))); return { res: r, steps: r.job ? sc.finishJobs() : [] }; };
const last = (x) => x.steps[x.steps.length - 1];
const mails = (sc) => sc.mails.map((m) => [m.to, m.subject, m.body, m.files]);

console.log('\n=== GB1 核對 ===');
{
  const sc = scene();
  const p = plan(sc, ['產生 個人 PDF', '產生紙本', '下載職事表', '寄 PDF 給自己']);
  same('★★★★★★ 四個動作都可以執行（動作名有沒有空白都認得）', p.map((r) => r.status), ['READY', 'READY', 'READY', 'READY']);
  check('★★★★★ 寫明用哪一版', p.every((r) => /^用第 1 版/.test(r.reason)), p.map((r) => r.reason));
  const need = sc.gas.listPeopleNeedingPaper_(Q, 1).map((x) => x.nameTC);
  same('★★★★★★ 沒有寫姓名 ⇒ 和第 4 步相同的名單', [p[1].lines, p[3].lines, need.length > 0], [[need.length + ' 位｜' + need.join('、')], [need.length + ' 位｜' + need.join('、')], true]);
  const named = plan(sc, '產生紙本｜姓名=假乙、阿甲、假乙')[0];
  same('★★★★★★ 寫了姓名 ⇒ 只做這些人（別名認得，重複只算一次）', [named.status, named.lines, named.jobData.personIds], ['READY', ['2 位｜假乙、假甲'], ['P9702', 'P9701']]);
  const bad = (label, row, re) => { const r = plan(sc, row)[0]; check(label, r.status === 'BAD' && re.test(r.reason), r); };
  bad('★★★★★★ 這一季沒有事奉的人 ⇒ 不合格', '產生紙本｜姓名=假己', /假己這一季沒有事奉/);
  bad('★★★★★ 名單上沒有的人 ⇒ 不合格', '產生紙本｜姓名=假乙、不存在', /不存在/);
  bad('★★★★ 產生個人 PDF 不可以寫姓名，並寫明改用甚麼', '產生個人PDF｜姓名=假乙', /請用「產生紙本｜姓名=假乙」/);
  bad('★★★★ 下載職事表不可以寫姓名', '下載職事表｜姓名=假乙', /不用寫姓名/);
  bad('★★★★ 不可以寫內容', '下載職事表｜內容=全部', /不用寫內容/);
  sc.put(D[0], 'READ#1', '假戊');
  check('★★★★★★ 有未儲存的改動 ⇒ 寫明檔案不包括', /不包括未儲存的改動/.test(plan(sc, '下載職事表')[0].reason));
  const all = scene();
  all.gas.splitAssignedPeopleByEmail_ = () => ({ noEmail: [], tempHelpers: [], withEmail: [{ personId: 'P9702', nameTC: '假乙' }] });
  same('★★★★★ 全部人都有電郵 ⇒ 不用做', plan(all, '產生紙本')[0].status, 'SAME');
}

console.log('\n=== GB2 和介面按鈕相同 ===');
{
  const a = scene(); const b = scene();
  const x = go(a, '產生個人PDF'); b.gas.apiGeneratePersonalPdfBatch(Q, 1);
  same('★★★★★★ 產生個人 PDF：檔案相同', [Object.keys(a.files), last(x).ok, Object.keys(a.files).length > 3], [Object.keys(b.files), true, true]);
  const c = scene(); const d = scene();
  const y = go(c, '產生紙本');
  const ids = d.gas.listPeopleNeedingPaper_(Q, 1).map((p) => p.personId);
  const viaUi = d.gas.apiGeneratePaperPack(Q, ids);
  same('★★★★★★ 產生紙本：檔案相同，回覆有資料夾連結及姓名', [Object.keys(c.files), last(y).row.lines],
    [Object.keys(d.files), ['存放的資料夾｜' + viaUi.folderUrl, '已產生｜' + viaUi.files.map((f) => f.nameTC).join('、')]]);
  const e = scene(); const f = scene();
  const z = go(e, '寄PDF給自己｜姓名=假乙、假庚');
  f.gas.apiEmailPaperPackToSelf(Q, ['P9702', 'P9707'], []);
  same('★★★★★★ 寄 PDF 給自己：電郵內容及附件相同', [mails(e), last(z).ok], [mails(f), true]);
  same('★★★★★★ 只寄給執行者自己', e.mails.map((m) => m.to), [SELF]);
  same('★★★★★★ 沒有寫入寄給事奉人員的紀錄', e.sendLog().length, 0);
  const h = scene();
  const w = go(h, '下載職事表');
  same('★★★★★★ 下載職事表：回覆全表 PDF 連結', last(w).row.lines, ['全表 PDF｜' + h.gas.apiExportRosterPdf(Q, 1).fileUrl]);
  const L = h.C.CHAT_COMMAND_LOG;
  check('★★★★★ 連結寫在紀錄', /https:\/\/drive/.test(h.log()[0][L.REPLY]) && h.log()[0][L.STATUS] === '已執行', h.log()[0]);
  check('★★★★★★ 〔複製現況〕沒有連結', !/https?:/.test(h.gas.apiGetChatSituation(Q).text));
  h.gas.exportRosterPdf_ = () => { throw new Error('雲端硬碟沒有回應'); };
  const bad = last(go(h, '下載職事表'));
  same('★★★★★ 失敗 ⇒ 照實寫明', [bad.ok, bad.row.statusText, /沒有回應/.test(bad.message)], [false, '失敗', true]);
}

console.log('\n=== GB3 分段 ===');
{
  const sc = scene(); sc.perRun = 2;
  const x = go(sc, '產生個人PDF');
  const total = sc.gas.generatePersonalPdfBatch_(Q, 1).totalPeople;
  check('★★★★★★ 每段寫明完成多少，最後全部齊全', x.steps.length > 2 && x.steps[0].row.reason === '已完成 2／' + total + ' 份，之後會繼續' && x.steps[0].row.statusText === '未完成' && last(x).ok, x.steps.map((s) => s.message));
  const m = scene(); m.perRun = 1;
  const y = go(m, '寄PDF給自己｜姓名=假乙、假丙、假丁');
  same('★★★★★★ 未齊全之前一封都不寄，齊全之後只寄一次', [y.steps.length, y.steps[0].row.reason, m.mails.length, m.mails[0].files.length], [3, '寄出之前先產生個人 PDF：還差 2 份，之後會繼續', 1, 3]);
  const p = scene(); p.perRun = 1;
  same('★★★★★ 紙本分段', go(p, '產生紙本｜姓名=假乙、假丙').steps.map((s) => s.row.reason), ['已完成 1／2 份，之後會繼續', '第 1 版的紙本：已產生 2 份，可以列印']);
  const f = scene(); f.failIds = ['P9702'];
  const a = last(go(f, '產生個人PDF')); const b = last(go(f, '產生紙本｜姓名=假乙、假丙')); const c = last(go(f, '寄PDF給自己｜姓名=假乙、假丙'));
  same('★★★★★★ 有人產生失敗 ⇒ 不說成完成，寫明是誰', [a.ok, a.row.lines, b.ok, b.row.lines[2], c.ok, c.row.lines], [false, ['產生失敗｜假乙｜範本讀不到'], false, '產生不到｜假乙｜範本讀不到', false, ['產生不到｜假乙']]);
  const v = scene(); v.perRun = 1;
  v.run(v.batch(['產生個人PDF'], 'V1'));
  v.gas.apiChatJobContinue(Q);
  v.put(D[0], 'READ#1', '假戊'); v.gas.apiSaveAndConfirmExecute(Q, { decisions: [], confirmedRequestRows: [] });
  const s = v.gas.apiChatJobContinue(Q);
  same('★★★★★★ 中途儲存了新一版 ⇒ 停止，不可以混合兩版', [s.done, s.ok, /版本已經改變/.test(s.message)], [true, false, true]);
}

console.log('\n=== GB4 和儲存同一批 ===');
{
  const edit = '改職事表｜姓名=假戊｜崗位=讀經｜日期=' + D[0];
  const sc = scene();
  const p = plan(sc, ['下載職事表', edit, '儲存', '產生紙本']);
  same('★★★★★ 次序不限；寫明用儲存之後的一版', [p.map((r) => r.status), /^用儲存之後的一版/.test(p[0].reason)], [['READY', 'READY', 'READY', 'READY'], true]);
  const x = go(sc, ['下載職事表', edit, '儲存', '產生紙本']);
  same('★★★★★★ 先儲存，之後用第 2 版', [sc.gas.findLatestVersionNo_(Q), x.steps.map((s) => /第 2 版/.test(s.message))], [2, [true, true]]);
  const bad = scene();
  const r = plan(bad, ['改職事表｜姓名=不存在｜崗位=讀經｜日期=' + D[0], '儲存', '下載職事表']);
  check('★★★★★★ 儲存不會執行 ⇒ 下載亦不會執行，寫明是哪一行', r[2].status === 'BAD' && /第 2 行「儲存」不會執行/.test(r[2].reason), r[2]);
  const f = scene();
  f.gas.apiSaveAndConfirmExecute_locked_ = () => ({ ok: false, message: '儲存失敗' });
  const y = go(f, ['下載職事表', edit, '儲存']);
  same('★★★★★★ 執行時儲存失敗 ⇒ 下載寫「未執行」', [y.res.rows[0].statusText, y.res.job, Object.keys(f.files).length], ['未執行', null, 0]);
}

console.log('\n=== GB5 只可以寄給自己 ===');
{
  const sc = buildChatSendScene();
  sc.config('WEBAPP_ALLOWED_EMAILS', 'other@example.invalid');
  const p = plan(sc, '寄PDF給自己')[0];
  check('★★★★★★ 不在可以修改的名單 ⇒ 不可以寄', p.status === 'BAD' && /不在可以修改的名單/.test(p.reason), p);
  const late = scene();
  late.run(late.batch(['寄PDF給自己'], 'L1'));
  late.config('WEBAPP_ALLOWED_EMAILS', 'other@example.invalid');
  const s = late.gas.apiChatJobContinue(Q);
  same('★★★★★★ 寄出一刻再核對一次', [s.ok, late.mails.length], [false, 0]);
  const caps = scene();
  caps.gas.Session = { getActiveUser: () => ({ getEmail: () => 'K@Example.invalid' }) };
  same('★★★★ 電郵大小寫不同仍然認得', plan(caps, '寄PDF給自己')[0].status, 'READY');
}

async function uiTests() {
  console.log('\n=== GB6 畫面 ===');
  const sc = scene();
  const e = makeUi(sc);
  e.ui.openChatCommand();
  e.paste(sc.batch(['下載職事表', '產生紙本'], 'U1'));
  await e.press('核對');
  await e.press(/^執行/);
  const links = e.node('modalBody').flatten().filter((x) => x.tagName === 'A');
  same('★★★★★★ 完成之後，檔案連結可以直接按', [e.title(), links.map((a) => [a.textContent, a.href, a.target])],
    ['指令已經執行', [['開啟', 'https://drive.example.invalid/d/E585A8E8A1A8v1.pdf', '_blank'], ['開啟', 'https://drive.example.invalid/folder', '_blank']]]);
  await e.press('複製結果');
  check('★★★★★ 〔複製結果〕有連結', /全表 PDF｜https:/.test(e.copied[0]));
}

uiTests().then(() => {
  finished = true;
  console.log(fail ? `\n${fail} 項失敗` : '\n全部通過');
  process.exitCode = fail ? 1 : 0;
}).catch((err) => { console.log('FAIL  ' + err.stack); process.exitCode = 1; });
