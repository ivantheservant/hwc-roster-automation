// 第一百三十一輪批次 MA 組：很慢但仍在執行的一批，不可以被當作「中斷」，亦不可以和另一個動作同時改資料。
// 執行方式：node tests/round131_ma_slow_run.test.js
//
//   第 130 輪重測：一批執行了約 17 分鐘。第 10 分鐘的定時檢查拿到了文件鎖（執行太久，鎖已經失效），
//   見到「執行中」就寄出「中斷」通知；15 分鐘後，提交人又收到「已完成」。
//
//   MA1　慢的一批：沒有「中斷」、只執行一次、只寄一封結果
//   MA2　期間的第二次提交、〔現在檢查一次〕、介面的按鈕、出席系統同步、每日排程
//   MA3　真的停止了：照樣通知，只通知一次；之後恢復正常
//   MA4　等候寄出結果期間，另一次檢查已經補寄 ⇒ 不寄第二次
//   MA5　記號本身：出錯、壞資料、介面的動作、寫不到

const { buildTwoRuns, SELF, AMY } = require('./helpers/two_runs_scene.js');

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
const status = (w) => w.inboxLog().map((x) => x.split('|').slice(2).join('|'));
const done = (w) => w.log().map((r) => r.BatchID + '|' + r.Status);
const subjects = (w) => w.mails.map((m) => m.subject.replace(/^職事表：/, ''));
const text = (fn) => { try { const r = fn(); return (r && (r.message || r.text)) || 'OK'; } catch (e) { return e.message; } };
const run = (w) => w.props.MUTATION_RUN;

console.log('\n=== MA1 慢的一批 ===');
{
  const w = buildTwoRuns(); w.drop(w.batch([ADD])); const said = [];
  // 每 5 分鐘有一次定時檢查，直至第 20 分鐘這一批才完成
  w.during(() => { for (let i = 0; i < 4; i++) { w.pass(5); said.push(w.b.gas.chatInboxCheck_().text); same('★★★★★★ 第 ' + (i + 1) * 5 + ' 分鐘：仍是「執行中」，沒有寄出任何通知', [status(w), w.mails.length], [['B1|B1|執行中'], 0]); } });
  w.a.gas.chatInboxCheck_();
  check('★★★★★★ 期間每次檢查都只是留待下次', said.length === 4 && said.every((t) => /^有另一個動作正在進行，下次再試/.test(t)), said);
  same('★★★★★★ 完成之後：已完成，只執行一次，只有一封結果', [status(w), done(w), subjects(w)], [['B1|B1|已完成'], ['B1|已執行'], ['已完成｜2099T1｜批次 B1']]);
  same('★★★★★ 之後再檢查 ⇒ 不重做、不再寄', [w.b.gas.chatInboxCheck_().handled, w.log().length, w.mails.length], [0, 1, 1]);
  same('★★★★★★ 完成之後沒有留下記號', run(w), undefined);
}
{
  const w = buildTwoRuns(); w.drop(w.batch([ADD]), { ago: 20 });
  w.during(() => { w.pass(16); w.b.gas.chatInboxCheck_(); });
  w.a.gas.chatInboxCheck_();
  same('★★★★★★ 檔案建立超過 30 分鐘而仍在執行 ⇒ 不可以通知「等了超過 30 分鐘仍未執行」', subjects(w), ['已完成｜2099T1｜批次 B1']);
}

{
  // 第 130 輪重測的真實經過：改了職事表 → 「檢查＋儲存」由準備到儲存用了 17 分鐘 → 第 13 分鐘再提交一次「儲存」
  const w = buildTwoRuns(); const Q = '2099T1'; const g = w.a.gas; const v0 = g.findLatestVersionNo_(Q);
  w.drop(w.batch(['改職事表｜姓名=假丙｜崗位=主席｜日期=2099-01-11｜原本=假甲'])); g.chatInboxCheck_(); w.pass(5);
  w.drop(w.batch(['檢查我的改動', '儲存'], 'B2')); const save = g.apiSaveAndConfirmExecute_locked_; let mid = null;
  g.apiSaveAndConfirmExecute_locked_ = function () {
    for (let i = 0; i < 17; i++) { w.pass(1); if (i === 12) w.drop(w.batch(['儲存'], 'B3')); if (i % 5 === 4) w.b.gas.chatInboxCheck_(); }
    mid = [w.mails.length, g.findLatestVersionNo_(Q), status(w)];
    return save.apply(null, arguments);
  };
  g.chatInboxCheck_();
  same('★★★★★★ 儲存期間：沒有通知、沒有新版本、第二次提交未開始', mid, [1, v0, ['B1|B1|已完成', 'B2|B2|執行中']]);
  w.pass(3); w.b.gas.chatInboxCheck_();
  same('★★★★★★ 只多了一版；第二次的「儲存」寫沒有改動', [w.b.gas.findLatestVersionNo_(Q), done(w), subjects(w)],
    [v0 + 1, ['B1|已執行', 'B2|已執行', 'B2|已執行', 'B3|不用改'], ['已完成｜2099T1｜批次 B1', '已完成｜2099T1｜批次 B2', '沒有改動｜2099T1｜批次 B3']]);
}

console.log('\n=== MA2 期間的其他動作 ===');
{
  const w = buildTwoRuns(); w.drop(w.batch([ADD])); let inside = null;
  w.during(() => { w.pass(12); w.drop(w.batch([ADD2], 'B2')); w.b.gas.chatInboxCheck_(); inside = [done(w), status(w), w.mails.length]; });
  w.a.gas.chatInboxCheck_();
  same('★★★★★★ 期間第二次提交 ⇒ 未開始，沒有任何通知', inside, [['B1|已執行'], ['B1|B1|執行中'], 0]);
  w.pass(5); w.b.gas.chatInboxCheck_();
  same('★★★★★★ 前一批完成之後才執行第二批，各執行一次、各寄一封', [done(w), status(w), subjects(w)],
    [['B1|已執行', 'B2|已執行'], ['B1|B1|已完成', 'B2|B2|已完成'], ['已完成｜2099T1｜批次 B1', '已完成｜2099T1｜批次 B2']]);
}
{
  const w = buildTwoRuns({ extraFiles: ['WebAppHwcas.gs'] }); w.drop(w.batch([ADD])); const said = {}; let ran = 0; const g = w.b.gas;
  g.markHwcasSyncRunning_ = () => {}; g.describeHwcasSyncForDashboard_ = () => ({});
  w.during(() => {
    w.pass(12); w.b.user = SELF;
    said.now = text(() => g.apiCheckChatInboxNow());
    said.button = text(() => g.withMutationLock_('儲存', () => { ran++; }));
    said.paste = text(() => w.b.run(w.batch([ADD2], 'U1')));
    said.twice = text(() => g.withMutationLock_('儲存', () => { ran++; }));
    g.runHwcasSyncSafely_ = () => { ran++; return {}; };
    said.sync = g.apiSyncPeopleFromHwcas().skipped;
    w.b.user = '';
  });
  w.a.gas.chatInboxCheck_();
  check('★★★★★★〔現在檢查一次〕⇒ 不執行', /有另一個動作正在進行/.test(said.now), said.now);
  check('★★★★★★ 介面的按鈕 ⇒ 沒有開始，講明是自動收件、開始了多久、最遲何時可以再按', /另一個動作仍在進行（自動收件，約 12 分鐘前開始），所以「儲存」沒有開始/.test(said.button) && /甚麼都沒有改動/.test(said.button) && /23 分鐘/.test(said.button), said.button);
  check('★★★★★★ 連按幾次、〔貼上指令〕亦一樣', /所以「儲存」沒有開始/.test(said.twice) && /所以「執行指令」沒有開始/.test(said.paste), said);
  same('★★★★★★ 出席系統同步 ⇒ 略過這一次', said.sync, 'locked');
  same('★★★★★★ 期間完全沒有執行其他改動', [ran, done(w)], [0, ['B1|已執行']]);
  w.b.user = SELF;
  same('★★★★★★ 完成之後立即可以再按', text(() => g.withMutationLock_('儲存', () => ({ message: '做了' }))), '做了');
  same('★★★★★ 出席系統亦照常同步', [g.apiSyncPeopleFromHwcas().skipped, ran], [undefined, 1]);
}
{
  // 每日自動排程沒有人會再按：等一段時間，等不到照做；期間完成就立即開始
  const w = buildTwoRuns(); w.drop(w.batch([ADD])); let ran = 0; let waited = 0; const kept = [];
  w.during(() => { w.pass(12); const at = w.now; w.b.gas.withMutationLockOrContinue_('每日自動排程檢查', 60000, () => { ran++; kept.push(!!run(w)); }); waited = w.now - at; w.pass(1); kept.push(!!run(w)); });
  w.a.gas.chatInboxCheck_();
  check('★★★★★ 每日排程：先等候，過了時限照做一次', ran === 1 && waited >= 60000 && waited < 90000, [ran, waited]);
  same('★★★★★★ 不會清除或蓋過自動收件的記號', kept, [true, true]);
  const x = buildTwoRuns(); x.b.gas.withMutationLockIfFree_('自動收件', () => {}); let n = 0;
  x.props.MUTATION_RUN = JSON.stringify({ id: 'x', action: '自動收件', at: x.now - 12 * 60000, auto: true }); x.onSleep = () => { if (++n === 2) delete x.props.MUTATION_RUN; };
  const at = x.now; x.b.gas.withMutationLockOrContinue_('每日自動排程檢查', 60000, () => {});
  check('★★★★ 期間完成 ⇒ 不用等足時限', x.now - at < 20000, x.now - at);
}

console.log('\n=== MA3 真的停止了 ===');
const killed = (w) => {   // 整次執行被 Google 終止：finally 亦不會執行，只有文件鎖自動放開
  const g = w.a.gas; const run0 = g.executeChatCommands_; const fin = g.finishChatInboxBatch_; const clear = g.clearMutationRun_; const last = g.finishChatInboxCheck_;
  g.executeChatCommands_ = () => { throw new Error('終止'); }; g.finishChatInboxBatch_ = () => { throw new Error('終止'); }; g.clearMutationRun_ = () => {}; g.finishChatInboxCheck_ = () => null;
  g.chatInboxCheck_(); w.held = null;
  g.executeChatCommands_ = run0; g.finishChatInboxBatch_ = fin; g.clearMutationRun_ = clear; g.finishChatInboxCheck_ = last;
};
{
  const w = buildTwoRuns(); const f = w.drop(w.batch([ADD])); killed(w);
  const at = []; for (let m = 5; m <= 45; m += 5) { w.pass(5); w.b.gas.chatInboxCheck_(); at.push(status(w)[0].split('|')[2]); }
  same('★★★★★★ 35 分鐘之內不下結論，之後的第一次檢查寫「中斷」', at, ['執行中', '執行中', '執行中', '執行中', '執行中', '執行中', '中斷', '中斷', '中斷']);
  check('★★★★★★ 通知提交人一次，沒有重做', w.mails.length === 1 && w.mails[0].to === AMY && /執行到一半停止了/.test(w.mails[0].body) && w.log().length === 0, [subjects(w), done(w)]);
  same('★★★★★ 記號已經清除，新的一批照常執行', [run(w), (w.drop(w.batch([ADD2], 'B2')), w.b.gas.chatInboxCheck_().handled), status(w)], [undefined, 1, ['B1|B1|中斷', 'B2|B2|已完成']]);
}
{
  const w = buildTwoRuns(); const f = w.drop(w.batch([ADD])); killed(w); f.trashed = true;
  for (let i = 0; i < 8; i++) { w.pass(5); w.b.gas.chatInboxCheck_(); }
  same('★★★★★★ 停止之後檔案被刪除 ⇒ 仍然會通知', [status(w), w.mails.length], [['B1|B1|中斷'], 1]);
}
{
  // 檢查比較早開始、讀了舊狀態，但在慢的一批開始之後才寫回狀態 ⇒ 不可以抹去「有一批未完成」
  const w = buildTwoRuns(); const f = w.drop(w.batch([ADD])); const g = w.b.gas; const list = g.listChatInboxFiles_;
  g.listChatInboxFiles_ = (c) => { const out = list(c); g.listChatInboxFiles_ = list; killed(w); f.trashed = true; return []; };
  g.chatInboxCheck_();
  for (let i = 0; i < 8; i++) { w.pass(5); g.chatInboxCheck_(); }
  same('★★★★★★ 兩次檢查交錯 ⇒ 停止了的一批仍然會通知', [status(w), w.mails.length], [['B1|B1|中斷'], 1]);
}

console.log('\n=== MA4 等候寄出結果 ===');
{
  // 甲做完、已放鎖，更新現況用了 11 分鐘；期間乙補寄了
  const w = buildTwoRuns(); w.drop(w.batch([ADD])); const g = w.a.gas; const due = g.refreshChatStatusDocIfDue_; let mid = -1;
  g.refreshChatStatusDocIfDue_ = function () { w.pass(11); w.b.gas.chatInboxCheck_(); mid = w.mails.length; return due.apply(null, arguments); };
  g.chatInboxCheck_();
  same('★★★★★★ 期間補寄一次，甲之後不再寄', [mid, w.mails.length], [1, 1]);
  // 執行出錯的一批用另一種通知，沒有「同一批只寄一次」的紀錄，更加要靠這個核對
  const e = buildTwoRuns(); e.drop(e.batch([ADD])); const h = e.a.gas; const due2 = h.refreshChatStatusDocIfDue_; h.executeChatCommands_ = () => { throw new Error('假的錯誤'); };
  h.refreshChatStatusDocIfDue_ = function () { e.pass(11); e.b.gas.chatInboxCheck_(); return due2.apply(null, arguments); };
  h.chatInboxCheck_();
  same('★★★★★★ 出錯的一批亦只寄一次', [e.mails.length, status(e)], [1, ['B1|B1|失敗']]);
}

console.log('\n=== MA5 記號 ===');
{
  const w = buildTwoRuns(); const g = w.a.gas; const h = w.b.gas;
  same('★★★★★★ 動作出錯 ⇒ 記號一樣會清除', [text(() => g.withMutationLockIfFree_('自動收件', () => { throw new Error('壞'); })), run(w)], ['壞', undefined]);
  same('★★★★ 動作之內再呼叫另一個動作 ⇒ 照舊直接做', text(() => g.withMutationLock_('甲', () => g.withMutationLock_('乙', () => ({ message: '做了' })))), '做了');
  ['壞資料', '{}', 'null', JSON.stringify({ id: 'x', action: '甲', at: w.now + 9e9, auto: true }), JSON.stringify({ id: 'x', action: '甲', at: w.now - 36 * 60000, auto: true })].forEach((bad) => {
    w.props.MUTATION_RUN = bad; const auto = h.withMutationLockIfFree_('自動收件', () => 1).locked;
    w.props.MUTATION_RUN = bad;
    same('★★★★★ 壞的或過期的記號不可以令系統一直不能用：' + bad.slice(0, 40), [auto, text(() => h.withMutationLock_('儲存', () => ({ message: '做了' })))], [true, '做了']);
  });
  delete w.props.MUTATION_RUN;
  // 介面的動作亦可能很慢：自動收件要等它；但另一個人在介面按按鈕，照舊只看文件鎖
  let inbox = null; let ui = '';
  w.drop(w.batch([ADD]));
  g.withMutationLock_('生成職事表初稿', () => { w.pass(8); inbox = h.chatInboxCheck_().text; ui = text(() => h.withMutationLock_('儲存', () => ({ message: '做了' }))); });
  check('★★★★★★ 介面的動作執行了 8 分鐘 ⇒ 自動收件不可以插入', /有另一個動作正在進行/.test(inbox) && w.log().length === 0, inbox);
  same('★★★★ 介面對介面：照舊', ui, '做了');
  same('★★★★★ 之後照常收件', [h.chatInboxCheck_().handled, run(w)], [1, undefined]);
  const p = g.PropertiesService; const calls = [];
  g.PropertiesService = { getScriptProperties: () => ({ getProperty: () => { throw new Error('服務錯誤'); }, setProperty: () => { throw new Error('服務錯誤'); }, deleteProperty: () => { throw new Error('服務錯誤'); }, getKeys: () => [] }) };
  same('★★★★★ 讀寫不到記號 ⇒ 介面照舊可以用；自動收件留待下次', [text(() => g.withMutationLock_('儲存', () => { calls.push(1); return { message: '做了' }; })), g.withMutationLockIfFree_('自動收件', () => { calls.push(2); }).locked, calls], ['做了', false, [1]]);
  g.PropertiesService = p;
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : '\n失敗 ' + fail + ' 項');
if (fail > 0) process.exitCode = 1;
