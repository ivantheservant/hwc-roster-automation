// 第一百二十一輪批次 CA 組：〔整表輸入〕可以指定崗位。
// 執行方式：node tests/round121_ca_grid_posts.test.js
//
//   CA1 純函式：崗位相同才合併、拆開時保留崗位及原因、跨季日子不遺失、同日兩種紀錄、已經是那個狀態不寫
//   CA2 儲存：多人混合一次寫入；一格不合格就全部不寫；同一批次重複；兩人同時儲存；空白行；AuditLog；讀取失敗；權限
//   CA3 畫面：適用崗位、未勾崗位不可以勾格、格內文字、整季、摘要、送出、不合格標示、只可查看、共用選人
// 假 ID（P97xx）、假名、假季度。

const vm = require('vm');
const { buildUnavailableScene, T1 } = require('./helpers/unavailable_scene.js');
const { loadUiScripts, StubNode } = require('./helpers/ui_loader.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 900));
}
const same = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want });
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有跑完'); process.exitCode = 1; } });
const [A, B, C, D] = T1;
const Q1 = '2099T1';

const sc = buildUnavailableScene();
const g = sc.gas;
const U = sc.C.UNAVAILABLE;

console.log('\n=== CA1 純函式 ===');
{
  const rows = (plan) => plan.people[0].addRows.map((r) => [r.from, r.to, r.appliesTo, r.postIds, r.reason].join('|'));
  const rec = (id, from, to, posts, reason) => ({ unavailableId: id, personId: 'P1', dateFrom: from, dateTo: to, appliesTo: posts ? 'POSTS' : 'ALL', postIds: posts || '', reason: reason || '' });
  const plan = (records, change) => g.planUnavailableGridWrites_(T1, records, [Object.assign({ personId: 'P1', add: [], remove: [] }, change)]);

  same('★★★★★★ 連續主日而崗位不同 ⇒ 分開兩行；崗位相同才合併',
    rows(plan([], { posts: [{ date: A, postIds: ['CHAIR'] }, { date: B, postIds: ['CHAIR'] }, { date: C, postIds: ['CHAIR', 'READ'] }], add: [D] })).sort(),
    [A + '|' + B + '|POSTS|CHAIR|', C + '|' + C + '|POSTS|CHAIR,READ|', D + '|' + D + '|ALL||'].sort());
  const cut = plan([rec('X', A, D, 'CHAIR,READ', '外遊')], { remove: [B] });
  same('★★★★★★ 只改其中一日 ⇒ 其餘日子保留原本的崗位及原因', rows(cut), [A + '|' + A + '|POSTS|CHAIR,READ|外遊', C + '|' + D + '|POSTS|CHAIR,READ|外遊']);
  same('★★★★★ 原本那一筆標為取消', cut.people[0].cancel.map((r) => r.unavailableId), ['X']);
  same('★★★★★★ 跨入上一季及下一季的日子不遺失', rows(plan([rec('X', '2098-12-07', '2099-02-15', 'READ', '進修')], { add: [A] })),
    [A + '|' + A + '|ALL||進修', '2098-12-07|2099-01-03|POSTS|READ|進修', B + '|2099-02-15|POSTS|READ|進修']);
  const both = [rec('ALL1', A, B, '', '甲'), rec('POST1', B, C, 'READ', '乙')];
  const clear = plan(both, { remove: [B] });
  same('★★★★★★ 同一日有兩種紀錄，清除 ⇒ 兩筆都取消，各自餘下的日子保留', [clear.people[0].cancel.map((r) => r.unavailableId), rows(clear)],
    [['ALL1', 'POST1'], [A + '|' + A + '|ALL||甲', C + '|' + C + '|POSTS|READ|乙']]);
  same('★★★★★★ 同一日有兩種紀錄，改為指定崗位 ⇒ 兩筆都取消，另寫一行（原因合併）', rows(plan(both, { posts: [{ date: B, postIds: ['CHAIR'] }] })),
    [B + '|' + B + '|POSTS|CHAIR|甲；乙', A + '|' + A + '|ALL||甲', C + '|' + C + '|POSTS|READ|乙']);
  same('★★★★★ 同一日有兩種紀錄，要的是全部崗位 ⇒ 已經是，不寫', plan(both, { add: [B] }).people, []);
  same('★★★★★★ 已經是同一組崗位（次序不同、分開兩筆）⇒ 不寫',
    plan([rec('X', A, A, 'READ'), rec('Y', A, A, 'CHAIR')], { posts: [{ date: A, postIds: ['CHAIR', 'READ'] }] }).people, []);
  const mixed = plan([rec('X', A, A, 'READ')], { posts: [{ date: A, postIds: ['CHAIR'] }, { date: B, postIds: ['CHAIR'] }] }).people[0];
  same('★★★★★ 新增、更改分開計算', [mixed.added, mixed.changed, mixed.removed], [[B], [A], []]);
}

console.log('\n=== CA2 儲存 ===');
const sheet = sc.ss.getSheetByName(sc.S.UNAVAILABLE);
const heads = () => sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0];
const put = (o) => g.appendRowFields_(sheet, heads(), o);
const live = (pid) => sc.unav().filter((r) => r[U.STATUS] === 'ACTIVE' && r[U.PERSON_ID] === pid)
  .map((r) => [g.toDateString_(r[U.DATE_FROM], sc.TZ), g.toDateString_(r[U.DATE_TO], sc.TZ), r[U.APPLIES_TO], r[U.POST_IDS], r[U.REASON]].join('|'));
const snapshot = () => JSON.stringify(sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues());
const save = (changes) => g.apiSaveUnavailableGrid({ quarterId: Q1, changes: changes });
{
  const r = save([
    { personId: 'P9701', add: [A, C], remove: [] },
    { personId: 'P9702', add: [], remove: [], posts: [{ date: A, postIds: ['CHAIR', 'READ'] }, { date: B, postIds: ['CHAIR', 'READ'] }] },
    { personId: 'P9703', add: [D], remove: [], posts: [{ date: B, postIds: ['WORSHIP'] }] }]);
  check('★★★★★★ 三人混合一次寫入', r.ok && r.people === 3 && r.addedDates === 6 && r.addedRows === 5, r);
  same('★★★★★★ 寫入的崗位欄', [live('P9701'), live('P9702'), live('P9703').sort()], [
    [A + '|' + A + '|ALL||', C + '|' + C + '|ALL||'], [A + '|' + B + '|POSTS|CHAIR,READ|'],
    [B + '|' + B + '|POSTS|WORSHIP|', D + '|' + D + '|ALL||'].sort()]);
  check('★★★★★★ 回覆帶回更新後的崗位', r.list.grid.posts.P9702[A].join() === 'CHAIR,READ' && r.list.grid.cells.P9702[A] === 'POSTS', r.list && r.list.grid);
  const audit = sc.audits('UNAVAILABLE_GRID').filter((x) => x[sc.C.AUDIT_LOG.TARGET_KEY] === 'P9702')[0];
  check('★★★★★ AuditLog 寫明崗位名稱', /只限主席、讀經/.test(audit[sc.C.AUDIT_LOG.NEW_VALUE]), audit);

  // 空白行之後的紀錄：列號仍然正確
  put({ [U.UNAVAILABLE_ID]: 'GAP', [U.PERSON_ID]: 'P9704' });
  const gap = sheet.getLastRow();
  put({ [U.UNAVAILABLE_ID]: 'AFTER', [U.PERSON_ID]: 'P9705', [U.DATE_FROM]: A, [U.DATE_TO]: D, [U.APPLIES_TO]: 'POSTS', [U.POST_IDS]: 'READ', [U.REASON]: '進修', [U.STATUS]: 'ACTIVE' });
  sheet.getRange(gap, 1, 1, sheet.getLastColumn()).setValues([heads().map(() => '')]);
  const r2 = save([{ personId: 'P9705', add: [B], remove: [C] }]);
  check('★★★★★★ 表中間有空白行：取消寫在正確的一行', r2.ok && r2.changedDates === 1 && r2.removedDates === 1
    && sc.unav().filter((x) => x[U.UNAVAILABLE_ID] === 'AFTER')[0][U.STATUS] === 'CANCELLED', r2);
  same('★★★★★★ 其餘日子保留崗位及原因', live('P9705').sort(), [B + '|' + B + '|ALL||進修', A + '|' + A + '|POSTS|READ|進修', D + '|' + D + '|POSTS|READ|進修'].sort());

  const before = snapshot();
  const audits = sc.audits('UNAVAILABLE_GRID').length;
  const refuse = (label, changes, re, key) => {
    const x = save(changes);
    check(label, x.ok === false && re.test(x.message) && /甚麼都沒有改動/.test(x.message) && snapshot() === before && sc.audits('UNAVAILABLE_GRID').length === audits
      && x.bad.some((b) => b.personId + '|' + b.date === key), x);
  };
  const good = { personId: 'P9706', add: [A], remove: [] };
  refuse('★★★★★★ 其中一格的崗位不在崗位表 ⇒ 全部不寫，寫明是誰、哪一日', [good, { personId: 'P9707', add: [], remove: [], posts: [{ date: B, postIds: ['NOPE'] }] }], /假庚 2099-01-11（有崗位不在崗位表內）/, 'P9707|' + B);
  refuse('★★★★★★ 指定崗位而沒有崗位 ⇒ 全部不寫', [good, { personId: 'P9707', add: [], remove: [], posts: [{ date: B, postIds: [] }] }], /沒有勾選崗位/, 'P9707|' + B);
  refuse('★★★★★★ 不是這一季的主日 ⇒ 全部不寫', [good, { personId: 'P9707', add: ['2099-04-05'], remove: [] }], /不是這一季的主日/, 'P9707|2099-04-05');
  refuse('★★★★★★ 同一批次內同一日重複 ⇒ 全部不寫', [good, { personId: 'P9707', add: [B], remove: [], posts: [{ date: B, postIds: ['READ'] }] }], /出現多過一次/, 'P9707|' + B);
  refuse('★★★★★ 同一個人出現兩次 ⇒ 全部不寫', [good, good], /出現多過一次/, 'P9706|');
  refuse('★★★★★ 名單以外的人 ⇒ 全部不寫', [good, { personId: 'P9799', add: [B], remove: [] }], /P9799（不在人員名單內）/, 'P9799|');

  // 兩人同時儲存：甲打開畫面之後，乙先儲存了同一格；甲再送出同一狀態 ⇒ 不重複寫；另一格照樣寫
  const target = { personId: 'P9706', add: [], remove: [], posts: [{ date: C, postIds: ['READ'] }] };
  const orig = g.LockService.getDocumentLock;
  g.LockService.getDocumentLock = () => ({ tryLock: () => { g.LockService.getDocumentLock = orig; save([target]); return true; }, releaseLock: () => {} });
  const late = save([Object.assign({}, target, { add: [A] })]);
  check('★★★★★★ 另一人剛剛儲存了同一格 ⇒ 用伺服器的現況計算，只寫餘下的', late.ok && late.addedDates === 1 && live('P9706').length === 2, late);

  const list = g.buildUnavailableList_;
  g.buildUnavailableList_ = () => { throw new Error('讀不到'); };
  const r3 = save([{ personId: 'P9707', add: [], remove: [], posts: [{ date: A, postIds: ['READ'] }] }]);
  g.buildUnavailableList_ = list;
  check('★★★★★★ 已經寫好而讀不到列表 ⇒ 仍然是成功', r3.ok && r3.refreshError === '讀不到' && live('P9707').length === 1, r3);

  const allow = g.assertWebAppRequestAllowed_;
  g.assertWebAppRequestAllowed_ = (name) => { if (name === undefined) throw new Error('你只有查看權限'); };
  const n = snapshot();
  let err = null;
  try { save([{ personId: 'P9707', add: [], remove: [], posts: [{ date: B, postIds: ['READ'] }] }]); } catch (e) { err = e; }
  g.assertWebAppRequestAllowed_ = allow;
  check('★★★★★★ 只可查看的人 ⇒ 伺服器端拒絕', err && /查看權限/.test(err.message) && snapshot() === n);
}

// ── 介面 ──────────────────────────────────────────────────────────
const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }

function makeUi() {
  const ui = loadUiScripts(['Script.html', 'ScriptZone1.html', 'ScriptZone2.html', 'ScriptZone3.html', 'ScriptBatchInput.html', 'ScriptUnavailableGrid.html']);
  const env = { ui: ui, calls: [], q: (expr) => vm.runInContext(expr, ui) };
  ui.setTimeout = () => 0; ui.setInterval = () => 0; ui.clearInterval = () => {};
  env.list = {
    today: '2099-01-02', past: [], cancelled: [], current: [], submissions: { items: [], error: '' },
    posts: [{ postId: 'CHAIR', postNameTC: '主席' }, { postId: 'READ', postNameTC: '讀經' }, { postId: 'WORSHIP', postNameTC: '崇拜領詩' }],
    people: [{ personId: 'P9701', nameTC: '假甲', nameEN: 'Alpha' }, { personId: 'P9702', nameTC: '假乙', nameEN: 'Beta' }, { personId: 'P9703', nameTC: '假丙', nameEN: '' }],
    grid: { dates: T1.slice(), cells: { P9702: { [A]: 'ALL', [B]: 'POSTS', [C]: 'ALL' } }, posts: { P9702: { [B]: ['READ', 'CHAIR'], [C]: ['READ'] } },
      postNames: { CHAIR: '主席', READ: '讀經', WORSHIP: '崇拜領詩' }, aliases: {}, versionNo: 2, error: '' }
  };
  env.reply = { ok: true };
  ui.callServerRaw_ = (fn, ...args) => { env.calls.push([fn].concat(args)); return Promise.resolve(fn === 'apiListUnavailable' ? JSON.parse(JSON.stringify(env.list)) : env.reply); };
  ui.loadDashboard = () => { env.q('dashboardStale_ = false'); return Promise.resolve(); };
  env.q("currentQuarterId = '2099T1'");
  const doc = ui.document;
  env.body = () => doc.getElementById('modalBody').textContent;
  env.title = () => doc.getElementById('modalTitle').textContent;
  env.nodes = () => doc.getElementById('modalActions').flatten().concat(doc.getElementById('modalBody').flatten());
  env.press = (label, i) => env.nodes().filter((n) => n.tagName === 'BUTTON' && n.textContent === label)[i || 0].fire('click');
  env.cell = (pid, d) => env.q('ugNodes_.cells')[pid][d];
  env.count = () => env.q('ugNodes_.count').textContent;
  env.scope = (mode, ids) => {
    const sel = env.nodes().filter((n) => n.className === 'ug-scope')[0];
    sel.value = mode; sel.fire('change');
    env.nodes().filter((n) => n.tagName === 'INPUT' && n.type === 'checkbox').forEach((cb) => { cb.checked = (ids || []).indexOf(cb.value) !== -1; cb.fire('change'); });
  };
  env.click = (pid, d) => { env.cell(pid, d).fire('mousedown', { button: 0 }); env.q('ugDragEnd_()'); };
  return env;
}

(async function () {
  console.log('\n=== CA3 畫面 ===');
  const e = makeUi();
  e.ui.openUnavailableGrid();
  await settle();
  check('★★★★★★ 預設〔全部崗位〕，崗位清單收起；格內寫崗位名稱', e.q('ug_.scope.mode') === 'ALL' && e.nodes().filter((n) => /ug-scope-posts/.test(n.className))[0].hidden
    && e.cell('P9702', B).textContent === '主席、讀經' && e.cell('P9702', A).textContent === '✓' && e.count() === '沒有未儲存的改動', e.body());

  e.scope('POSTS', []);
  check('★★★★ 選〔指定崗位〕⇒ 列出崗位', e.nodes().filter((n) => /ug-scope-posts/.test(n.className))[0].hidden === false && e.body().indexOf('崇拜領詩') !== -1);
  e.click('P9702', D);
  check('★★★★★★ 未勾任何崗位 ⇒ 不可以勾格，並提示', e.cell('P9702', D).textContent === '' && /未勾選任何崗位/.test(e.ui.document.getElementById('modalStatus').textContent));
  e.press('整季');
  check('★★★★★ 未勾任何崗位 ⇒〔整季〕一樣不可以', e.count() === '沒有未儲存的改動');

  e.scope('POSTS', ['READ', 'CHAIR', 'WORSHIP']);
  e.click('P9702', D);
  check('★★★★★★ 多個崗位太長 ⇒ 第一個加「等 N 個」，全部名稱在提示文字', e.cell('P9702', D).textContent === '主席 等 3 個' && /只限主席、讀經、崇拜領詩/.test(e.cell('P9702', D).title), e.cell('P9702', D).textContent);
  e.click('P9702', D);
  check('★★★★★★ 再按同一狀態 ⇒ 清除', e.cell('P9702', D).textContent === '' && e.count() === '沒有未儲存的改動');
  e.scope('POSTS', ['CHAIR', 'READ']);
  e.click('P9702', B);
  check('★★★★★★ 原本的指定崗位格，按同一組崗位 ⇒ 清除（崗位次序不影響）', e.cell('P9702', B).textContent === '－' && e.count() === '有 1 項未儲存');
  e.scope('ALL');
  e.click('P9702', B);
  check('★★★★★★ 改為全部崗位', e.cell('P9702', B).textContent === '✓' && /原本：只限主席、讀經/.test(e.cell('P9702', B).title), e.cell('P9702', B).title);
  e.scope('POSTS', ['READ']);
  e.click('P9702', A);
  e.press('清除');
  check('★★★★★ 〔清除〕不論哪些崗位', T1.every((d) => !e.q("ugOn_('P9702', '" + d + "')")));
  e.q("ugSet_('P9702', '" + A + "', '#READ'); ugSet_('P9702', '" + B + "', true)");

  // 共用選人：找不到、加入
  const input = e.q('ugNodes_.input');
  input.value = '沒有這個人'; input.fire('keydown', { key: 'Enter' });
  check('★★★★★★ 選人找不到 ⇒ 即時寫明', e.body().indexOf('人員名單內找不到「沒有這個人」') !== -1 && e.q('ug_.order.length') === 1);
  input.value = 'alph'; input.fire('keydown', { key: 'Enter' });
  check('★★★★★ 英文名加入，焦點在第一個主日', e.q('ug_.order[0]') === 'P9701' && StubNode.focused === e.cell('P9701', A));
  e.cell('P9701', A).fire('mousedown', { button: 0 });
  e.cell('P9701', B).fire('mouseover', { buttons: 1 });
  e.q('ugDragEnd_()');
  check('★★★★★★ 拖選用現時選定的崗位', e.cell('P9701', A).textContent === '讀經' && e.cell('P9701', B).textContent === '讀經');
  e.scope('ALL');
  e.click('P9701', D);

  e.press('儲存');
  const text = e.body();
  check('★★★★★★ 摘要寫明崗位及由甚麼改為甚麼', text.indexOf('假甲：新增 1 月 25 日；新增（只限讀經）1 月 4 日、1 月 11 日') !== -1
    && text.indexOf('1 月 4 日 由「全部崗位」改為「只限讀經」') !== -1 && text.indexOf('1 月 11 日 由「只限主席、讀經」改為「全部崗位」') !== -1
    && text.indexOf('取消 1 月 18 日（原本：全部崗位，另有只限讀經的紀錄）') !== -1, text);
  check('★★★★★★ 只看摘要不會寫入', e.calls.length === 1);

  // 伺服器拒絕 ⇒ 保留輸入，標示不合格的格
  e.reply = { ok: false, people: 0, message: g.buildThreePartMessage_('有 1 項不合格：假甲 ' + B + '（有崗位不在崗位表內）。', '甚麼都沒有改動。', ['改正']), bad: [{ personId: 'P9701', date: B, what: '有崗位不在崗位表內' }] };
  e.press('確定儲存');
  await settle();
  check('★★★★★★ 不合格 ⇒ 留在整表，輸入全部保留，寫明問題，不合格的格有顏色', e.title() === '不能服侍的日期：整表輸入' && e.count() === '有 6 項未儲存'
    && e.body().indexOf('有崗位不在崗位表內') !== -1 && /ug-bad/.test(e.cell('P9701', B).className) && !/ug-bad/.test(e.cell('P9701', A).className), e.count() + e.body());
  same('★★★★★★ 送出的格式：指定崗位另外一欄', e.calls[1][1].changes, [
    { personId: 'P9701', add: [D], remove: [], posts: [{ date: A, postIds: ['READ'] }, { date: B, postIds: ['READ'] }] },
    { personId: 'P9702', add: [B], remove: [C], posts: [{ date: A, postIds: ['READ'] }] }]);

  // 已經儲存而讀不到列表
  e.reply = { ok: true, people: 2, addedDates: 3, changedDates: 2, removedDates: 1, list: null, staffingNote: '', refreshError: '讀不到' };
  e.press('儲存'); e.press('確定儲存');
  await settle();
  check('★★★★★★ 已儲存而讀取失敗 ⇒ 寫明已經儲存，沒有未儲存的項目', /已經儲存：2 人，新增 3 日，更改 2 日，取消 1 日。/.test(e.body())
    && e.body().indexOf('已經儲存，只是未能更新畫面') !== -1 && e.count() === '沒有未儲存的改動' && !/ug-bad/.test(e.cell('P9701', B).className), e.body());

  // 只可查看
  const v = makeUi();
  v.q('setViewOnly_(true)');
  v.ui.openUnavailableGrid();
  await settle();
  v.click('P9702', D); v.press('整季'); v.press('清除');
  check('★★★★★★ 只可查看：看得到，不可以改、不可以加人', v.cell('P9702', B).textContent === '主席、讀經' && v.count() === '沒有未儲存的改動' && v.q('ugNodes_.input').disabled === true);

  // 版面：崗位勾選要橫排換行，直排會把整張表推到視窗以外；〔整季〕〔清除〕不可以逐字換行
  const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'ui', 'Style.html'), 'utf8');
  const rule = (sel) => { const at = css.indexOf(sel + ' {'); return at === -1 ? '' : css.slice(at, css.indexOf('}', at)); };
  check('★★★★ 崗位勾選橫排換行', /flex-direction: row/.test(rule('.prop-opts.ug-scope-posts')) && /flex-wrap: wrap/.test(rule('.prop-opts.ug-scope-posts')));
  check('★★★★ 每行的〔整季〕〔清除〕不逐字換行', /word-break: keep-all; flex: 0 0 auto/.test(rule('.ug-rowbtns button')));

  finished = true;
  console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILURE(S)'}`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => { console.log('FAIL  ' + err.stack); process.exit(1); });
