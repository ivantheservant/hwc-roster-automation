// 第一百二十一輪批次 CB 組：〔暫時不做某崗位〕多筆輸入、一次儲存。
// 執行方式：node tests/round121_cb_exclusions.test.js
//
//   CB1 伺服器：新增＋修改＋解除一次寫入；一行不合格就全部不寫；同一批次重複；只寫有改變的欄；
//       兩人同時儲存；空白行；AuditLog；讀取失敗；權限；公式開頭的文字
//   CB2 畫面：加一行可以重複按、套用到所有新行、解除限制、改動標示、摘要（由甚麼改為甚麼、重疊提示）、
//       不合格保留輸入、已儲存而讀取失敗、離開提示、搜尋、選人找不到、只可查看
// 假 ID（P97xx）、假名、假季度。

const vm = require('vm');
const { buildUnavailableScene } = require('./helpers/unavailable_scene.js');
const { seedSheet } = require('./helpers/mock_sheets_realistic.js');
const { loadUiScripts, StubNode } = require('./helpers/ui_loader.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200));
}
const same = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want });
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有跑完'); process.exitCode = 1; } });

const sc = buildUnavailableScene({ extraFiles: ['WebAppExclusions.gs'] });
const g = sc.gas;
const X = sc.C.PERSON_POST_EXCLUSIONS;
const A = sc.C.AUDIT_LOG;
seedSheet(sc.ss, sc.S.PERSON_POST_EXCLUSIONS, ['X'], Object.keys(X).map((k) => X[k]), [
  { [X.EXCLUSION_ID]: 'X1', [X.PERSON_ID]: 'P9701', [X.POST_ID]: 'READ', [X.REASON]: '膝傷', [X.EFFECTIVE_FROM]: '2098-06-01', [X.ACTIVE]: true, [X.NOTES]: '甲' },
  { [X.EXCLUSION_ID]: 'GAP' },
  { [X.EXCLUSION_ID]: 'X2', [X.PERSON_ID]: 'P9702', [X.POST_ID]: 'CHAIR', [X.REASON]: '進修', [X.EFFECTIVE_FROM]: '', [X.ACTIVE]: true, [X.NOTES]: '乙' },
  { [X.EXCLUSION_ID]: 'X3', [X.PERSON_ID]: 'P9703', [X.POST_ID]: 'READ', [X.REASON]: '', [X.EFFECTIVE_FROM]: '', [X.ACTIVE]: true, [X.NOTES]: '' },
  { [X.EXCLUSION_ID]: 'X4', [X.PERSON_ID]: 'P9704', [X.POST_ID]: 'READ', [X.REASON]: '舊', [X.EFFECTIVE_FROM]: '2097-01-01', [X.EFFECTIVE_TO]: '2097-06-01', [X.ACTIVE]: true, [X.NOTES]: '' }]);
const sheet = sc.ss.getSheetByName(sc.S.PERSON_POST_EXCLUSIONS);
sheet.getRange(4, 1, 1, sheet.getLastColumn()).setValues([Array(sheet.getLastColumn()).fill('')]);   // 表中間的空白行
const grid = () => sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues();
const snapshot = () => JSON.stringify(grid());
const rec = (id) => g.readSheet_(sc.S.PERSON_POST_EXCLUSIONS).filter((r) => r[X.EXCLUSION_ID] === id)[0];
const day = (v) => g.toDateString_(v, sc.TZ);
const line = (r) => [r[X.PERSON_ID], r[X.POST_ID], r[X.REASON], day(r[X.EFFECTIVE_FROM]), day(r[X.EFFECTIVE_TO]), r[X.ACTIVE]].join('|');
const add = (key, personId, postIds, o) => Object.assign({ key: key, personId: personId, postIds: postIds, reason: '堂委決議', effectiveFrom: '2099-01-01', effectiveTo: '2099-03-31' }, o || {});
const upd = (id, was, now) => ({ key: id, id: id, was: was, now: now });
const save = (adds, updates) => g.apiSaveExclusionsBatch({ quarterId: '2099T1', adds: adds || [], updates: updates || [] });

console.log('\n=== CB1 伺服器 ===');
{
  const before = grid();
  const r = save([add('n1', 'P9705', ['CHAIR', 'READ', 'CHAIR']), add('n2', 'P9706', ['READ'], { reason: '=1+1', effectiveTo: '' })],
    [upd('X2', { reason: '進修', notes: '乙' }, { reason: '進修（延長）', notes: '乙' }), upd('X1', { effectiveTo: '' }, { effectiveTo: '2099-01-10' })]);
  check('★★★★★★ 新增、修改、解除一次寫入（重複的崗位只算一次）', r.ok && r.added === 3 && r.updated === 2 && r.bad.length === 0, r);
  const after = grid();
  const head = after[1];
  const cells = [];
  before.forEach((row, i) => row.forEach((v, j) => { if (String(v) !== String(after[i][j])) cells.push(row[0] + '.' + head[j]); }));
  same('★★★★★★ 現有的行只改了兩格，空白行之後仍然寫在正確的一行', cells.sort(), ['X1.' + X.EFFECTIVE_TO, 'X2.' + X.REASON].sort());
  const fresh = g.readSheet_(sc.S.PERSON_POST_EXCLUSIONS).slice(-3);
  same('★★★★★★ 新行的內容', fresh.map(line), ['P9705|CHAIR|堂委決議|2099-01-01|2099-03-31|true', 'P9705|READ|堂委決議|2099-01-01|2099-03-31|true', "P9706|READ|=1+1|2099-01-01||true"]);
  check('★★★★★★ 以等號開頭的原因寫入前加上單引號，不會變成公式', sc.audits('EXCLUSION_ADD').some((x) => x[A.NEW_VALUE].indexOf("Reason='=1+1") !== -1), sc.audits('EXCLUSION_ADD'));
  check('★★★★★ 新編號不重複', new Set(fresh.map((x) => x[X.EXCLUSION_ID])).size === 3 && fresh.every((x) => /^EXCL-/.test(x[X.EXCLUSION_ID])), fresh);
  same('★★★★★★ AuditLog 逐筆一行', ['EXCLUSION_ADD', 'EXCLUSION_UPDATE', 'EXCLUSION_LIFT'].map((a) => sc.audits(a).length), [3, 1, 1]);
  const log = sc.audits('EXCLUSION_UPDATE')[0];
  check('★★★★★ AuditLog 只記有改變的欄，新舊兩邊都有', log[A.TARGET_KEY] === 'X2' && log[A.OLD_VALUE] === 'Reason=進修' && log[A.NEW_VALUE] === 'Reason=進修（延長）', log);
  check('★★★★★★ 回覆直接帶回更新後的資料', r.list && r.list.ok && r.list.current.concat(r.list.lifted).length === 7 && r.refreshError === ''
    && r.list.people.some((p) => p.personId === 'P9701' && Array.isArray(p.aliases)), r.list);

  const same2 = save([add('n1', 'P9705', ['CHAIR'])], [upd('X2', { reason: '進修' }, { reason: '進修（延長）' })]);
  check('★★★★★★ 已經是那個狀態 ⇒ 不寫（重複送出不會多一行）', same2.ok && same2.added === 0 && same2.updated === 0 && same2.unchanged === 2, same2);

  const old = save([], [upd('X3', { effectiveTo: '' }, { effectiveTo: '2099-02-01' })]);
  check('★★★★★ 原本沒有原因的舊行仍然可以解除', old.ok && day(rec('X3')[X.EFFECTIVE_TO]) === '2099-02-01', old);
}
{
  const n = snapshot();
  const audits = sc.audits().length;
  const refuse = (label, adds, updates, re, key) => {
    const x = save(adds, updates);
    check(label, x.ok === false && re.test(x.message) && /甚麼都沒有改動/.test(x.message) && snapshot() === n && sc.audits().length === audits
      && x.bad.some((b) => b.key === key), x);
  };
  const good = add('ok', 'P9707', ['READ']);
  refuse('★★★★★★ 其中一行沒有原因 ⇒ 全部不寫，寫明是哪一位', [good, add('n2', 'P9706', ['CHAIR'], { reason: ' ' })], [], /假己（沒有填原因）/, 'n2');
  refuse('★★★★★★ 沒有選崗位 ⇒ 全部不寫', [good, add('n2', 'P9706', [])], [], /沒有選崗位/, 'n2');
  refuse('★★★★★★ 崗位不在崗位表 ⇒ 全部不寫', [good, add('n2', 'P9706', ['NOPE'])], [], /不在崗位表內/, 'n2');
  refuse('★★★★★ 名單以外的人 ⇒ 全部不寫', [good, add('n2', 'P9799', ['READ'])], [], /不在人員名單內/, 'n2');
  refuse('★★★★★★ 日期次序不對 ⇒ 全部不寫', [good, add('n2', 'P9706', ['CHAIR'], { effectiveFrom: '2099-05-01' })], [], /生效日（2099-05-01）比解除日（2099-03-31）遲/, 'n2');
  refuse('★★★★★★ 日期看不懂 ⇒ 全部不寫，不會自己猜', [good, add('n2', 'P9706', ['CHAIR'], { effectiveFrom: '1/2/2099' })], [], /生效日「1\/2\/2099」看不懂/, 'n2');
  refuse('★★★★★★ 修改的一行清空了原因 ⇒ 全部不寫', [good], [upd('X2', { reason: '進修（延長）' }, { reason: '' })], /沒有填原因/, 'X2');
  refuse('★★★★★★ 打開畫面之後有人改過同一格 ⇒ 不蓋過', [good], [upd('X2', { reason: '進修' }, { reason: '另一個' })], /有人改過「原因」（現在是「進修（延長）」）/, 'X2');
  refuse('★★★★★ 找不到的一行 ⇒ 全部不寫', [good], [upd('X9', { reason: '' }, { reason: '乙' })], /找不到這一行/, 'X9');
  refuse('★★★★★ 同一行出現兩次 ⇒ 全部不寫', [], [upd('X2', { notes: '乙' }, { notes: '丙' }), upd('X2', { notes: '乙' }, { notes: '丁' })], /多過一次/, 'X2');
  refuse('★★★★★ 不可以改人', [good], [upd('X2', { personId: 'P9702' }, { personId: 'P9703' })], /不可以修改/, 'X2');
  const none = save([], []);
  check('★★★★ 沒有改動 ⇒ 拒絕', none.ok === false && /沒有任何改動/.test(none.message));
}
{
  const both = save([add('n1', 'P9707', ['CHAIR'], { reason: 'test A' }), add('n2', 'P9707', ['CHAIR'], { reason: 'test B' })], []);
  check('★★★★★ 同一人同一崗位的期間重疊 ⇒ 不擋（只在畫面提示）', both.ok && both.added === 2, both);
  const twice = save([add('n1', 'P9707', ['READ'], { reason: 'test C' }), add('n2', 'P9707', ['READ'], { reason: 'test C' })], []);
  check('★★★★★ 同一批次內完全相同的兩行 ⇒ 只寫一行', twice.ok && twice.added === 1 && twice.unchanged === 1, twice);

  // 兩人同時儲存：等鎖的時候，另一人先改了同一行的另一格
  const orig = g.LockService.getDocumentLock;
  g.LockService.getDocumentLock = () => ({ tryLock: () => { g.LockService.getDocumentLock = orig; save([], [upd('X2', { notes: '乙' }, { notes: '另一人' })]); return true; }, releaseLock: () => {} });
  const late = save([], [upd('X2', { reason: '進修（延長）' }, { reason: '進修（再延長）' })]);
  check('★★★★★★ 兩人同時改同一行的不同格 ⇒ 兩個改動都保留', late.ok && rec('X2')[X.NOTES] === '另一人' && rec('X2')[X.REASON] === '進修（再延長）', rec('X2'));
  g.LockService.getDocumentLock = () => ({ tryLock: () => { g.LockService.getDocumentLock = orig; save([], [upd('X2', { notes: '另一人' }, { notes: '先到' })]); return true; }, releaseLock: () => {} });
  const clash = save([], [upd('X2', { notes: '另一人' }, { notes: '後到' })]);
  check('★★★★★★ 兩人同時改同一格 ⇒ 後到的不會蓋過', clash.ok === false && rec('X2')[X.NOTES] === '先到', clash);

  const list = g.buildExclusionList_;
  g.buildExclusionList_ = () => { throw new Error('讀不到'); };
  const r = save([], [upd('X2', { notes: '先到' }, { notes: '丙' })]);
  g.buildExclusionList_ = list;
  check('★★★★★★ 已經寫好而讀不到列表 ⇒ 仍然是成功', r.ok && r.list === null && r.refreshError === '讀不到' && rec('X2')[X.NOTES] === '丙', r);

  const allow = g.assertWebAppRequestAllowed_;
  g.assertWebAppRequestAllowed_ = (name) => { if (name === undefined) throw new Error('你只有查看權限'); };
  const n = snapshot();
  let err = null;
  try { save([add('n1', 'P9706', ['WORSHIP'])], []); } catch (e) { err = e; }
  g.assertWebAppRequestAllowed_ = allow;
  check('★★★★★★ 只可查看的人 ⇒ 伺服器端拒絕', err && /查看權限/.test(err.message) && snapshot() === n);
}

// ── 介面 ──────────────────────────────────────────────────────────
const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }

function makeUi() {
  const ui = loadUiScripts(['Script.html', 'ScriptZone1.html', 'ScriptZone2.html', 'ScriptZone3.html', 'ScriptBatchInput.html']);
  const env = { ui: ui, calls: [], q: (expr) => vm.runInContext(expr, ui) };
  ui.setTimeout = () => 0; ui.setInterval = () => 0; ui.clearInterval = () => {};
  const item = (id, personId, nameTC, postId, o) => Object.assign({ exclusionId: id, personId: personId, nameTC: nameTC, postId: postId, postNameTC: postId, unknownPost: false,
    reason: '膝傷', effectiveFrom: '2099-01-01', effectiveTo: '', active: true, notes: '', notesDisplay: '' }, o || {});
  env.list = {
    ok: true, sheetExists: true, today: '2099-01-02',
    posts: [{ postId: 'CHAIR', postNameTC: '主席' }, { postId: 'READ', postNameTC: '讀經' }],
    people: [{ personId: 'P9701', nameTC: '假甲', nameEN: 'Alpha', aliases: [] }, { personId: 'P9702', nameTC: '假乙', nameEN: 'Beta', aliases: ['小乙'] }],
    current: [item('X1', 'P9701', '假甲', 'READ', { notes: '假甲' }), item('X2', 'P9702', '假乙', 'GONE', { unknownPost: true }), item('X5', 'P9702', '假乙', 'CHAIR', { active: false })],
    lifted: [item('X3', 'P9702', '假乙', 'READ', { effectiveTo: '2098-12-01' })]
  };
  env.reply = { ok: true };
  ui.callServerRaw_ = (fn, ...args) => { env.calls.push([fn].concat(args)); return Promise.resolve(JSON.parse(JSON.stringify(fn === 'apiListExclusions' ? env.list : env.reply))); };
  ui.loadDashboard = () => { env.q('dashboardStale_ = false'); return Promise.resolve(); };
  env.q("currentQuarterId = '2099T1'");
  const doc = ui.document;
  env.body = () => doc.getElementById('modalBody').textContent;
  env.title = () => doc.getElementById('modalTitle').textContent;
  env.status = () => doc.getElementById('modalStatus').textContent;
  env.nodes = () => doc.getElementById('modalActions').flatten().concat(doc.getElementById('modalBody').flatten());
  env.buttons = (label) => env.nodes().filter((n) => n.tagName === 'BUTTON' && n.textContent === label);
  env.press = (label, i) => env.buttons(label)[i || 0].fire('click');
  env.count = () => env.q('br_.nodes.count').textContent;
  env.row = (key) => env.q('br_.rows').filter((r) => r.key === key)[0];
  env.type = (key, field, value) => { const c = env.row(key).inputs[field]; c.value = value; c.fire('input'); };
  env.pick = (key, text) => { const i = env.row(key).inputs.person; i.value = text; i.fire('keydown', { key: 'Enter' }); };
  env.tickPost = (key, postId, on) => { const cb = env.row(key).inputs.postIds.flatten().filter((n) => n.type === 'checkbox' && n.value === postId)[0]; cb.checked = on !== false; cb.fire('change'); };
  return env;
}

(async function () {
  console.log('\n=== CB2 畫面 ===');
  const e = makeUi();
  e.ui.openExclusions('');
  await settle();
  check('★★★★★★ 現有的每條一行直接修改；已解除的另放一節', e.q('br_.rows.length') === 4 && e.row('X1').inputs.reason.value === '膝傷'
    // 第一百二十二輪批次 DB 組（刻意改動）：已停用的一行另放一節，不再計入「生效中」
    && /生效中（2 條）[\s\S]*已停用（1 條）[\s\S]*已解除（1 條/.test(e.body()), e.body());
  check('★★★★★ 崗位表沒有的代號有標示，下拉保留原值', /崗位表沒有這個代號，這一條不會生效/.test(e.body()) && e.row('X2').inputs.postId.value === 'GONE');
  check('★★★★★★ 備註和名字一樣 ⇒ 不顯示，亦不算改動', e.row('X1').inputs.notes.value === '' && e.row('X1').now.notes === '假甲' && e.count() === '沒有未儲存的改動');
  check('★★★★★ 原有提示仍在', /崗位資格 = 這個人從來沒做過這個崗位。/.test(e.body()) && /暫時不做 = 這個人做得到，但這一段時間不排他。/.test(e.body()) && /原因一定要填/.test(e.body()));
  check('★★★★★ 〔解除限制〕只在未解除的行', e.buttons('解除限制').length === 3);
  e.press('儲存');
  check('★★★★ 沒有改動 ⇒ 不用儲存', /沒有改動/.test(e.status()) && e.title() === '暫時不做某崗位');

  e.press('解除限制');
  check('★★★★★★ 〔解除限制〕只填上今日，未寫入，可以再改', e.row('X1').inputs.effectiveTo.value === '2099-01-02' && e.calls.length === 1 && e.count() === '有 1 項未儲存'
    && /br-dirty/.test(e.row('X1').box.className) && /不會刪除這一行，也不會把它設成停用/.test(e.body()));
  e.type('X1', 'effectiveTo', '2099-02-02');

  e.press('加一行'); e.press('加一行'); e.press('加一行'); e.press('加一行');
  check('★★★★★★ 〔加一行〕可以重複按，焦點在選人', e.q('br_.rows.length') === 8 && StubNode.focused === e.row('new4').inputs.person && e.count() === '有 1 項未儲存');
  e.pick('new1', '沒有這個人');
  check('★★★★★★ 選人找不到 ⇒ 即時寫明', /人員名單內找不到「沒有這個人」/.test(e.body()) && e.row('new1').personId === '');
  e.pick('new1', 'alph'); e.pick('new2', '小乙'); e.pick('new3', '假乙');
  check('★★★★★ 英文名、別名、中文名都找得到', [1, 2, 3].map((i) => e.row('new' + i).name).join() === '假甲,假乙,假乙' && e.count() === '有 4 項未儲存', e.count());
  const fill = e.nodes().filter((n) => n.className === 'br-fill')[0].flatten().filter((n) => n.tagName === 'INPUT');
  check('★★★★ 「套用到所有新行」只有原因、生效日、解除日', fill.length === 3);
  e.press('套用到所有新行');
  check('★★★★ 未填就按 ⇒ 提示', /請先填/.test(e.status()));
  fill[0].value = '堂委決議'; fill[0].fire('input'); fill[1].value = '2099-01-01'; fill[1].fire('input');
  e.press('套用到所有新行');
  check('★★★★★★ 原因、生效日填到所有新行，現有的行不受影響', [1, 2, 3, 4].every((i) => e.row('new' + i).now.reason === '堂委決議' && e.row('new' + i).inputs.effectiveFrom.value === '2099-01-01'
    && e.row('new' + i).now.effectiveTo === '') && e.row('X1').now.reason === '膝傷');
  e.press('儲存');
  check('★★★★★★ 未填好 ⇒ 不進入摘要，逐行寫明並標示', e.title() === '暫時不做某崗位' && /新的一行（沒有選人）/.test(e.body()) && /假甲（沒有選崗位）/.test(e.body())
    && /br-bad/.test(e.row('new4').box.className) && !/br-bad/.test(e.row('X1').box.className) && e.calls.length === 1, e.body());
  e.press('移除', 3);
  e.tickPost('new1', 'READ'); e.tickPost('new1', 'CHAIR'); e.tickPost('new2', 'READ'); e.tickPost('new3', 'CHAIR'); e.tickPost('new3', 'READ'); e.tickPost('new3', 'READ', false);
  e.type('new2', 'effectiveFrom', '2099-02-30');
  e.press('儲存');
  check('★★★★★★ 不存在的日期 ⇒ 擋住', /生效日「2099-02-30」看不懂/.test(e.body()) && e.title() === '暫時不做某崗位');
  e.type('new2', 'effectiveFrom', '2099-06-01'); e.type('new2', 'effectiveTo', '2099-05-01');
  e.press('儲存');
  check('★★★★★ 日期次序不對 ⇒ 擋住', /生效日比解除日遲/.test(e.body()));
  e.type('new2', 'effectiveTo', '');

  const active = e.row('X1').inputs.active; active.checked = false; active.fire('change');
  check('★★★★★★ 取消啟用的警告', /從頭到尾都不算數/.test(e.row('X1').box.textContent));
  active.checked = true; active.fire('change');
  e.type('X2', 'reason', '   ');
  e.press('儲存');
  check('★★★★★ 現有的行清空原因 ⇒ 擋住', /假乙（沒有填原因）/.test(e.body()));
  e.type('X2', 'reason', '膝傷');

  // 搜尋：不重讀，未儲存的行照樣顯示
  e.q("br_.filter = '假乙'; brShow_()");
  check('★★★★★★ 搜尋只在畫面篩選，未儲存的行一定顯示，輸入不會消失', e.calls.length === 1 && e.body().indexOf('假甲　讀經') !== -1 && e.count() === '有 4 項未儲存');
  e.q("br_.filter = ''; brShow_()");

  // 離開之前提示
  e.press('關閉');
  check('★★★★★★ 有未儲存的改動 ⇒ 關閉之前提示', /未儲存/.test(e.title() + e.body()) && e.title() !== '暫時不做某崗位', e.title());
  e.q('brShow_()');

  e.press('儲存');
  const text = e.body();
  check('★★★★★★ 摘要逐項寫明人名、崗位、日期、由甚麼改為甚麼', e.title() === '確定要儲存嗎' && /共 4 行改動/.test(text)
    && text.indexOf('假甲　讀經：解除日由「（空白）」改為「2099-02-02」') !== -1
    && text.indexOf('新增：假甲　崗位「主席、讀經」、原因「堂委決議」、生效日「2099-01-01」、解除日「留空＝暫時無限期」') !== -1, text);
  check('★★★★★★ 摘要提示重疊（包括本批次之內及已有的行），已停用的不算', /生效期間重疊（仍然可以儲存）/.test(text) && text.indexOf('假甲　讀經：2099-01-01 至 2099-02-02，和 2099-01-01 至 仍然生效') !== -1
    && text.indexOf('假乙　主席：') === -1, text);
  check('★★★★★ 摘要寫明已生成的職事表不會自己改', text.indexOf('已經生成的職事表不會自己改。要按「儲存」系統才會重新檢查。') !== -1);
  check('★★★★★★ 只看摘要不會寫入', e.calls.length === 1);

  e.reply = { ok: false, message: g.buildThreePartMessage_('有 1 項不合格：假乙（不在崗位表內）。', '甚麼都沒有改動。', ['改正']), bad: [{ key: 'new2', name: '假乙', what: '不在崗位表內' }] };
  e.press('確定儲存');
  await settle();
  check('★★★★★★ 伺服器拒絕 ⇒ 留在畫面，輸入全部保留，不合格的一行有顏色', e.title() === '暫時不做某崗位' && e.count() === '有 4 項未儲存'
    && /br-bad/.test(e.row('new2').box.className) && !/br-bad/.test(e.row('new1').box.className) && /甚麼都沒有改動/.test(e.body()), e.body());
  same('★★★★★★ 送出的格式：只送有改變的欄', e.calls[1], ['apiSaveExclusionsBatch', { quarterId: '2099T1', adds: [
    { key: 'new1', personId: 'P9701', postIds: ['CHAIR', 'READ'], reason: '堂委決議', effectiveFrom: '2099-01-01', effectiveTo: '' },
    { key: 'new2', personId: 'P9702', postIds: ['READ'], reason: '堂委決議', effectiveFrom: '2099-06-01', effectiveTo: '' },
    { key: 'new3', personId: 'P9702', postIds: ['CHAIR'], reason: '堂委決議', effectiveFrom: '2099-01-01', effectiveTo: '' }],
  updates: [{ key: 'X1', id: 'X1', was: { effectiveTo: '' }, now: { effectiveTo: '2099-02-02' } }] }]);

  e.reply = { ok: true, added: 4, updated: 1, unchanged: 0, bad: [], list: null, staffingNote: '', refreshError: '讀不到' };
  e.press('儲存'); e.press('確定儲存');
  await settle();
  check('★★★★★★ 已儲存而讀取失敗 ⇒ 寫明已經儲存，沒有未儲存的項目，不會再送一次', /已經儲存：新增 4 行，修改 1 行。/.test(e.body())
    && /已經儲存，只是未能更新畫面/.test(e.body()) && e.count() === '沒有未儲存的改動' && e.q('br_.rows.length') === 4 && e.row('X1').base.effectiveTo === '2099-02-02', e.body());

  e.press('加一行'); e.pick('new5', '假甲'); e.tickPost('new5', 'CHAIR'); e.type('new5', 'reason', '甲');
  const list = JSON.parse(JSON.stringify(e.list)); list.current.push(Object.assign({}, list.current[0], { exclusionId: 'X9', postId: 'CHAIR' }));
  e.reply = { ok: true, added: 1, updated: 0, unchanged: 0, bad: [], list: list, staffingNote: '', refreshError: '' };
  e.press('儲存'); e.press('確定儲存');
  await settle();
  check('★★★★★★ 儲存之後用回覆帶回的資料，不用另外讀取，可以立即繼續輸入', e.q('br_.rows.length') === 5 && !!e.row('X9') && e.count() === '沒有未儲存的改動'
    && e.calls.filter((c) => c[0] === 'apiListExclusions').length === 1 && !e.buttons('加一行')[0].disabled);

  const v = makeUi();
  v.q('setViewOnly_(true)');
  v.ui.openExclusions('');
  await settle();
  check('★★★★★★ 只可查看：看得到，全部輸入停用，按鈕名稱在停用名單內', v.row('X1').inputs.reason.disabled && v.row('X1').inputs.active.disabled && v.row('X1').inputs.postId.disabled
    && ['加一行', '儲存', '解除限制', '套用到所有新行'].every((t) => v.q('VIEW_ONLY_BLOCKED_LABELS').some((re) => re.test(t))));

  finished = true;
  console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILURE(S)'}`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => { console.log('FAIL  ' + err.stack); process.exit(1); });
