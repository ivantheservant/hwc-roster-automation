// 第一百二十一輪批次 CC 組：〔身分（堂委／執事）〕多筆輸入、一次儲存。
// 執行方式：node tests/round121_cc_roles.test.js
//
//   CC1 伺服器：新增＋修改一次寫入；一行不合格就全部不寫；同一人同一身分重疊要擋；只寫有改變的欄；
//       兩人同時儲存；空白行；AuditLog；讀取失敗；權限；換屆照舊
//   CC2 畫面：加一行、套用到所有新行、警告、重疊、摘要的今日現任名單、不合格保留輸入、已儲存而讀取失敗、
//       備註和名字一樣時不顯示亦不寫入、換屆之前的離開提示、選人找不到、只可查看
// 假 ID（P97xx）、假名、假季度。

const vm = require('vm');
const { buildUnavailableScene } = require('./helpers/unavailable_scene.js');
const { loadUiScripts } = require('./helpers/ui_loader.js');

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

const R0 = require('./helpers/unavailable_scene.js').buildUnavailableScene().C.ROLES;
const role = (id, personId, code, from, to, active, notes) => ({ [R0.ROLE_ASSIGNMENT_ID]: id, [R0.PERSON_ID]: personId, [R0.ROLE_CODE]: code,
  [R0.EFFECTIVE_FROM]: from, [R0.EFFECTIVE_TO]: to, [R0.ACTIVE]: active, [R0.NOTES]: notes || '' });
const sc = buildUnavailableScene({ extraFiles: ['WebAppRoles.gs'], roles: [
  role('R1', 'P9701', 'COMMITTEE', '2098-01-01', '', true, '甲'),
  role('GAP', '', '', '', '', ''),
  role('R2', 'P9702', 'DEACON', '', '', true, '乙'),
  role('R3', 'P9703', 'COMMITTEE', '2097-01-01', '2097-12-31', true, ''),
  // 本來已經重疊的兩行（舊資料）
  role('R4', 'P9704', 'DEACON', '2098-01-01', '', true, ''), role('R5', 'P9704', 'DEACON', '2098-06-01', '', true, '')] });
const g = sc.gas;
const R = sc.C.ROLES;
const A = sc.C.AUDIT_LOG;
const sheet = sc.ss.getSheetByName(sc.S.ROLES);
sheet.getRange(4, 1, 1, sheet.getLastColumn()).setValues([Array(sheet.getLastColumn()).fill('')]);   // 表中間的空白行
const grid = () => sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues();
const snapshot = () => JSON.stringify(grid());
const rec = (id) => g.readSheet_(sc.S.ROLES).filter((r) => r[R.ROLE_ASSIGNMENT_ID] === id)[0];
const day = (v) => g.toDateString_(v, sc.TZ);
const line = (r) => [r[R.PERSON_ID], r[R.ROLE_CODE], day(r[R.EFFECTIVE_FROM]), day(r[R.EFFECTIVE_TO]), r[R.ACTIVE], r[R.NOTES]].join('|');
const add = (key, personId, roleCode, o) => Object.assign({ key: key, personId: personId, roleCode: roleCode, effectiveFrom: '2099-01-01', effectiveTo: '', notes: '' }, o || {});
const upd = (id, was, now) => ({ key: id, id: id, was: was, now: now });
const save = (adds, updates) => g.apiSaveRolesBatch({ quarterId: '2099T1', adds: adds || [], updates: updates || [] });

console.log('\n=== CC1 伺服器 ===');
{
  const before = grid();
  const r = save([add('n1', 'P9705', 'COMMITTEE'), add('n2', 'P9705', 'deacon', { notes: '兼任' })],
    [upd('R2', { effectiveTo: '' }, { effectiveTo: '2099-06-30' }), upd('R1', { notes: '甲', active: true }, { notes: '甲二', active: true })]);
  check('★★★★★★ 新增、修改一次寫入', r.ok && r.added === 2 && r.updated === 2, r);
  const after = grid();
  const cells = [];
  before.forEach((row, i) => row.forEach((v, j) => { if (String(v) !== String(after[i][j])) cells.push(row[0] + '.' + after[1][j]); }));
  same('★★★★★★ 現有的行只改了兩格，空白行之後仍然寫在正確的一行', cells.sort(), ['R1.' + R.NOTES, 'R2.' + R.EFFECTIVE_TO].sort());
  const fresh = g.readSheet_(sc.S.ROLES).slice(-2);
  same('★★★★★★ 新行的內容（身分代號一律大寫）', fresh.map(line), ['P9705|COMMITTEE|2099-01-01||true|', 'P9705|DEACON|2099-01-01||true|兼任']);
  check('★★★★★ 新編號', new Set(fresh.map((x) => x[R.ROLE_ASSIGNMENT_ID])).size === 2 && fresh.every((x) => /^ROLE-/.test(x[R.ROLE_ASSIGNMENT_ID])), fresh);
  same('★★★★★★ AuditLog 逐筆一行', [sc.audits('ROLE_ADD').length, sc.audits('ROLE_UPDATE').map((x) => x[A.TARGET_KEY] + ' ' + x[A.OLD_VALUE] + ' → ' + x[A.NEW_VALUE]).sort()],
    [2, ['R1 Notes=甲 → Notes=甲二', 'R2 EffectiveTo=（空白） → EffectiveTo=2099-06-30']]);
  check('★★★★★★ 回覆直接帶回更新後的資料', r.list && r.list.ok && r.list.people.some((p) => p.personId === 'P9705' && p.rows.length === 2) && r.list.allPeople.length > 0, r.list);
  const again = save([add('n1', 'P9705', 'COMMITTEE')], []);
  check('★★★★★★ 重複送出 ⇒ 不會多一行', again.ok && again.added === 0 && again.unchanged === 1, again);
}
{
  const n = snapshot();
  const audits = sc.audits().length;
  const refuse = (label, adds, updates, re, keys) => {
    const x = save(adds, updates);
    check(label, x.ok === false && re.test(x.message) && /甚麼都沒有改動/.test(x.message) && snapshot() === n && sc.audits().length === audits
      && keys.every((k) => x.bad.some((b) => b.key === k)), x);
  };
  const good = add('ok', 'P9706', 'DEACON');
  refuse('★★★★★★ 沒有選身分 ⇒ 全部不寫，寫明是哪一位', [good, add('n2', 'P9707', '')], [], /假庚（/, ['n2']);
  refuse('★★★★★★ 認不出的身分 ⇒ 全部不寫', [good, add('n2', 'P9707', 'ELDER')], [], /假庚（/, ['n2']);
  refuse('★★★★★★ 生效日比生效至遲 ⇒ 全部不寫', [good, add('n2', 'P9707', 'DEACON', { effectiveTo: '2098-01-01' })], [], /遲/, ['n2']);
  refuse('★★★★★ 名單以外的人 ⇒ 全部不寫', [good, add('n2', 'P9799', 'DEACON')], [], /不在人員名單內/, ['n2']);
  refuse('★★★★★★ 和現有的行重疊（同一人同一身分）⇒ 擋住並寫明', [good, add('n2', 'P9701', 'COMMITTEE')], [], /假甲　堂委（和這個人另一行相同身分的生效期間重疊：2098-01-01 至 現在）/, ['n2']);
  refuse('★★★★★★ 同一批次之內重疊 ⇒ 兩行都標示', [good, add('a', 'P9707', 'DEACON', { effectiveTo: '2099-03-01' }), add('b', 'P9707', 'DEACON', { effectiveFrom: '2099-03-01' })], [], /重疊/, ['a', 'b']);
  refuse('★★★★★★ 修改日期之後變成重疊 ⇒ 擋住', [good, add('n2', 'P9703', 'COMMITTEE')], [upd('R3', { effectiveTo: '2097-12-31' }, { effectiveTo: '' })], /重疊/, ['R3']);
  refuse('★★★★★★ 打開畫面之後有人改過同一格 ⇒ 不蓋過', [good], [upd('R1', { notes: '甲' }, { notes: '丙' })], /有人改過「備註」/, ['R1']);
}
{
  const ok = save([add('n1', 'P9703', 'COMMITTEE', { effectiveFrom: '2098-01-01' }), add('n2', 'P9701', 'DEACON')], [upd('R4', { notes: '' }, { notes: '只改備註' })]);
  check('★★★★★★ 期間相接而不重疊、身分不同 ⇒ 可以；本來已經重疊的行只改備註 ⇒ 不阻礙', ok.ok && ok.added === 2 && ok.updated === 1, ok);
  const off = save([], [upd('R5', { active: true }, { active: false })]);
  check('★★★★★★ 停用其中一行可以解決重疊', off.ok && rec('R5')[R.ACTIVE] === false, off);

  const orig = g.LockService.getDocumentLock;
  g.LockService.getDocumentLock = () => ({ tryLock: () => { g.LockService.getDocumentLock = orig; save([add('x', 'P9706', 'COMMITTEE')], []); return true; }, releaseLock: () => {} });
  const late = save([add('n1', 'P9706', 'COMMITTEE', { effectiveFrom: '2099-02-01' })], []);
  check('★★★★★★ 兩人同時加同一個人的同一身分 ⇒ 後到的用現況核對，擋住', late.ok === false && /重疊/.test(late.message)
    && g.readSheet_(sc.S.ROLES).filter((r) => r[R.PERSON_ID] === 'P9706').length === 1, late);

  const list = g.buildRoleList_;
  g.buildRoleList_ = () => { throw new Error('讀不到'); };
  const r = save([], [upd('R4', { notes: '只改備註' }, { notes: '丁' })]);
  g.buildRoleList_ = list;
  check('★★★★★★ 已經寫好而讀不到名單 ⇒ 仍然是成功', r.ok && r.list === null && r.refreshError === '讀不到' && rec('R4')[R.NOTES] === '丁', r);

  const allow = g.assertWebAppRequestAllowed_;
  g.assertWebAppRequestAllowed_ = (name) => { if (name === undefined) throw new Error('你只有查看權限'); };
  const n = snapshot();
  let err = null;
  try { save([add('n1', 'P9707', 'DEACON')], []); } catch (e) { err = e; }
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
  const item = (id, code, o) => Object.assign({ roleAssignmentId: id, roleCode: code, roleLabel: code, unknownRoleCode: false, effectiveFrom: '2098-01-01', effectiveTo: '',
    active: true, notes: '', notesDisplay: '', current: true }, o || {});
  env.list = {
    ok: true, sheetExists: true, today: '2099-01-02', currentCount: 3,
    roleChoices: [{ roleCode: 'COMMITTEE', label: '堂委' }, { roleCode: 'DEACON', label: '執事' }],
    allPeople: [{ personId: 'P9701', nameTC: '假甲', nameEN: 'Alpha', aliases: [] }, { personId: 'P9702', nameTC: '假乙', nameEN: 'Beta', aliases: [] }, { personId: 'P9703', nameTC: '假丙', nameEN: '', aliases: [] }],
    people: [{ personId: 'P9701', nameTC: '假甲', rows: [item('R1', 'COMMITTEE', { notes: '假甲' }), item('R2', 'DEACON')] },
      { personId: 'P9702', nameTC: '假乙', rows: [item('R3', 'COMMITTEE', { effectiveTo: '2098-12-31', current: false }), item('R4', 'ELDER', { unknownRoleCode: true })] }]
  };
  env.reply = { ok: true };
  ui.callServerRaw_ = (fn, ...args) => { env.calls.push([fn].concat(args)); return Promise.resolve(JSON.parse(JSON.stringify(fn === 'apiListRoles' ? env.list : env.reply))); };
  ui.loadDashboard = () => { env.q('dashboardStale_ = false'); return Promise.resolve(); };
  env.q("currentQuarterId = '2099T1'");
  const doc = ui.document;
  env.body = () => doc.getElementById('modalBody').textContent;
  env.title = () => doc.getElementById('modalTitle').textContent;
  env.nodes = () => doc.getElementById('modalActions').flatten().concat(doc.getElementById('modalBody').flatten());
  env.press = (label, i) => env.nodes().filter((n) => n.tagName === 'BUTTON' && n.textContent === label)[i || 0].fire('click');
  env.count = () => env.q('br_.nodes.count').textContent;
  env.row = (key) => env.q('br_.rows').filter((r) => r.key === key)[0];
  env.type = (key, field, value) => { const c = env.row(key).inputs[field]; c.value = value; c.fire(c.tagName === 'SELECT' ? 'change' : 'input'); };
  env.tick = (key, on) => { const c = env.row(key).inputs.active; c.checked = on; c.fire('change'); };
  env.pick = (key, text) => { const i = env.row(key).inputs.person; i.value = text; i.fire('keydown', { key: 'Enter' }); };
  return env;
}

(async function () {
  console.log('\n=== CC2 畫面 ===');
  const e = makeUi();
  e.ui.openRoles('');
  await settle();
  check('★★★★★★ 每個身分一行直接修改；畫面顯示中文身分', e.q('br_.rows.length') === 4 && e.body().indexOf('假甲　堂委') !== -1 && e.body().indexOf('COMMITTEE') === -1, e.body());
  check('★★★★★ 認不出的身分有標示，下拉保留原值', /這個身分代號系統不認得，等於沒有身分/.test(e.body()) && e.row('R4').inputs.roleCode.value === 'ELDER');
  check('★★★★★★ 備註和名字一樣 ⇒ 不顯示，亦不算改動', e.row('R1').inputs.notes.value === '' && e.row('R1').now.notes === '假甲' && e.count() === '沒有未儲存的改動');

  e.press('加一行'); e.press('加一行');
  e.pick('new1', '沒有這個人');
  check('★★★★★★ 選人找不到 ⇒ 即時寫明', /人員名單內找不到「沒有這個人」/.test(e.body()));
  e.pick('new1', '假丙'); e.pick('new2', 'alpha');
  const fill = e.nodes().filter((n) => n.className === 'br-fill')[0].flatten().filter((n) => n.tagName === 'INPUT' || n.tagName === 'SELECT');
  check('★★★★★ 「套用到所有新行」只有身分、生效日、生效至', fill.length === 3 && fill[0].tagName === 'SELECT');
  fill[0].value = 'COMMITTEE'; fill[0].fire('change'); fill[1].value = '2099-01-01'; fill[1].fire('input');
  e.press('套用到所有新行');
  check('★★★★★★ 套用到所有新行', ['new1', 'new2'].every((k) => e.row(k).now.roleCode === 'COMMITTEE' && e.row(k).inputs.roleCode.value === 'COMMITTEE' && e.row(k).inputs.effectiveFrom.value === '2099-01-01'));
  e.press('儲存');
  check('★★★★★★ 同一人同一身分重疊 ⇒ 不進入摘要，寫明並標示', e.title() === '身分（堂委／執事）' && /假甲（和這個人另一行相同身分的生效期間重疊：2098-01-01 至 現在）/.test(e.body())
    && /br-bad/.test(e.row('new2').box.className) && !/br-bad/.test(e.row('new1').box.className) && e.calls.length === 1, e.body());
  e.type('R1', 'effectiveTo', '2098-12-31');
  check('★★★★★★ 填生效至的警告', /代表他在那一日之後不再是堂委。那一日之前的職事表不受影響。/.test(e.row('R1').box.textContent), e.row('R1').box.textContent);
  e.tick('R2', false);
  check('★★★★★★ 取消啟用的警告', /這一行完全不算數（連過去也不算）/.test(e.row('R2').box.textContent));

  e.press('換屆');
  check('★★★★★★ 有未儲存的改動 ⇒ 按〔換屆〕之前提示', /未儲存/.test(e.title() + e.body()), e.title());
  e.q('brShow_()');

  e.press('儲存');
  const text = e.body();
  check('★★★★★★ 摘要逐項寫明', e.title() === '確定要儲存嗎' && text.indexOf('假甲　堂委：生效至由「（空白）」改為「2098-12-31」') !== -1
    && text.indexOf('假甲　執事：啟用由「啟用」改為「停用」') !== -1 && text.indexOf('新增：假丙　身分「堂委」、生效日「2099-01-01」、生效至「留空＝仍然在任」') !== -1, text);
  check('★★★★★★ 摘要寫明儲存之後今日的現任名單（卸任、停用、認不出的都不計）', text.indexOf('儲存之後，今日現任堂委 2 位、執事 0 位') !== -1
    && /堂委：假[甲丙]、假[甲丙]/.test(text) && text.indexOf('執事：（沒有）') !== -1 && text.indexOf('報告、當值會按這份名單排人。') !== -1, text);
  check('★★★★★ 只看摘要不會寫入', e.calls.length === 1);

  e.reply = { ok: false, message: g.buildThreePartMessage_('有 1 項不合格：假丙（重疊）。', '甚麼都沒有改動。', ['改正']), bad: [{ key: 'new1', name: '假丙', what: '重疊' }] };
  e.press('確定儲存');
  await settle();
  check('★★★★★★ 伺服器拒絕 ⇒ 輸入全部保留，標示不合格的一行', e.count() === '有 4 項未儲存' && /br-bad/.test(e.row('new1').box.className) && /甚麼都沒有改動/.test(e.body()));
  same('★★★★★★ 送出的格式：沒有改過的備註不送', e.calls[1], ['apiSaveRolesBatch', { quarterId: '2099T1', adds: [
    { key: 'new1', personId: 'P9703', roleCode: 'COMMITTEE', effectiveFrom: '2099-01-01', effectiveTo: '', notes: '' },
    { key: 'new2', personId: 'P9701', roleCode: 'COMMITTEE', effectiveFrom: '2099-01-01', effectiveTo: '', notes: '' }],
  updates: [{ key: 'R1', id: 'R1', was: { effectiveTo: '' }, now: { effectiveTo: '2098-12-31' } }, { key: 'R2', id: 'R2', was: { active: true }, now: { active: false } }] }]);

  e.reply = { ok: true, added: 2, updated: 2, unchanged: 0, bad: [], list: null, staffingNote: '', refreshError: '讀不到' };
  e.press('儲存'); e.press('確定儲存');
  await settle();
  check('★★★★★★ 已儲存而讀取失敗 ⇒ 寫明已經儲存', /已經儲存：新增 2 行，修改 2 行。/.test(e.body()) && /已經儲存，只是未能更新畫面/.test(e.body()) && e.count() === '沒有未儲存的改動', e.body());
  e.type('R3', 'notes', '乙');
  const list = JSON.parse(JSON.stringify(e.list)); list.currentCount = 9;
  e.reply = { ok: true, added: 0, updated: 1, unchanged: 0, bad: [], list: list, staffingNote: '', refreshError: '' };
  e.press('儲存'); e.press('確定儲存');
  await settle();
  check('★★★★★★ 儲存之後用回覆帶回的資料，不用另外讀取', /目前在任共 9 項身分/.test(e.body()) && e.calls.filter((c) => c[0] === 'apiListRoles').length === 1);

  const v = makeUi();
  v.q('setViewOnly_(true)');
  v.ui.openRoles('');
  await settle();
  check('★★★★★★ 只可查看：看得到，全部輸入停用', ['roleCode', 'effectiveFrom', 'effectiveTo', 'notes', 'active'].every((k) => v.row('R1').inputs[k].disabled));

  finished = true;
  console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILURE(S)'}`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => { console.log('FAIL  ' + err.stack); process.exit(1); });
