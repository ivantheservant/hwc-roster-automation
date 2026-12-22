// 第一百二十一輪批次 CD 組：〔補填電郵〕▸〔指定寄信電郵（優先）〕可以一次加多位。
// 執行方式：node tests/round121_cd_emails.test.js
//
//   CD1 伺服器：多位一次寫入；一項不合格就全部不寫；同一人重複；兩人同時儲存；空白行；AuditLog；讀取失敗；權限
//   CD2 畫面：〔加一位〕可以重複按、同一人不可以加兩次、找不到、格式不對標示、摘要、離開提示、
//       不合格保留輸入、已儲存而讀取失敗、只可查看
// 假 ID（P97xx）、假名、example.invalid。

const vm = require('vm');
const { buildUnavailableScene } = require('./helpers/unavailable_scene.js');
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

console.log('\n=== CD1 伺服器 ===');
let threePart;
{
  const sc = buildUnavailableScene({ extraFiles: ['ManualEmail.gs'] });
  const g = sc.gas;
  threePart = g.buildThreePartMessage_;
  g.readNameAlias_ = () => ({ 小甲: 'P9701' });
  const M = sc.C.NAME_MAPPING;
  const A = sc.C.AUDIT_LOG;
  const sheet = sc.ss.getSheetByName(sc.S.NAME_MAPPING);
  const grid = () => sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues();
  // 表中間加一行空白（之後的人向下移一行）
  const rows = grid(); const at = 4;
  sheet.getRange(at + 2, 1, rows.length - at - 1, rows[0].length).setValues(rows.slice(at + 1));
  sheet.getRange(at + 1, 1, 2, rows[0].length).setValues([Array(rows[0].length).fill(''), rows[at]]);
  sheet.getRange(at + 3, 1, rows.length - at - 1, rows[0].length).setValues(rows.slice(at + 1));
  const val = (id, key) => { const all = grid(); const c = all[1].indexOf(key); return c === -1 ? undefined : String((all.filter((r) => r[0] === id)[0] || [])[c] || ''); };
  const pref = (id) => val(id, M.PREFERRED_EMAIL);
  const p = (id, email, was) => Object.assign({ personId: id, email: email, kind: 'PREFERRED' }, was === undefined ? {} : { was: was });
  const save = (list) => g.apiSaveManualEmails('2099T1', list);

  const n0 = JSON.stringify(grid());
  const early = save([p('P9701', 'a1@example.invalid', ''), p('P9702', 'not an email', '')]);
  check('★★★★★★ 其中一個電郵不合格 ⇒ 全部不寫（連新欄都不加），寫明是哪一位', early.ok === false && JSON.stringify(grid()) === n0 && /假乙（電郵「not an email」看起來不正確）/.test(early.message)
    && /甚麼都沒有寫入/.test(early.message) && early.bad.length === 1 && early.bad[0].personId === 'P9702' && early.bad[0].kind === 'PREFERRED', early);

  const r = save([p('P9701', 'a1@example.invalid', ''), p('P9706', 'a6@example.invalid', ''), { personId: 'P9705', email: 'm5@example.invalid', kind: '', was: '' }]);
  check('★★★★★★ 多位一次寫入，空白行之後仍然寫在正確的人', r.ok && r.saved === 3 && pref('P9701') === 'a1@example.invalid' && pref('P9706') === 'a6@example.invalid'
    && val('P9705', M.MANUAL_EMAIL) === 'm5@example.invalid' && !pref('P9705') && grid().slice(2).filter((x) => x[0]).every((x) => ['P9701', 'P9705', 'P9706'].indexOf(x[0]) !== -1 || !pref(x[0])), r);
  check('★★★★★★ 回覆直接帶回更新後的資料，可以選的人帶英文名及別名', r.view && r.view.preferred.length === 2 && r.refreshError === '' && r.view.people.every((x) => Array.isArray(x.aliases) && x.nameEN !== undefined)
    && r.view.people.some((x) => x.personId === 'P9701' && x.aliases.join() === '小甲'), r.view);
  same('★★★★★★ AuditLog 逐筆一行', [sc.audits('PREFERRED_EMAIL_SET').map((x) => x[A.TARGET_KEY]).sort(), sc.audits('MANUAL_EMAIL_SET').length], [['P9701', 'P9706'], 1]);
  check('★★★★★★ AuditLog 不出現完整電郵', JSON.stringify(sc.audits()).indexOf('a1@example.invalid') === -1);

  const n = JSON.stringify(grid());
  const audits = sc.audits().length;
  const refuse = (label, list, re, id) => {
    const x = save(list);
    check(label, x.ok === false && re.test(x.message) && x.bad.some((b) => b.personId === id) && JSON.stringify(grid()) === n && sc.audits().length === audits, x);
  };
  refuse('★★★★★★ 同一人在同一批次出現兩次 ⇒ 全部不寫', [p('P9703', 'c1@example.invalid'), p('P9702', 'b1@example.invalid'), p('P9702', 'b2@example.invalid')], /出現多過一次/, 'P9702');
  refuse('★★★★★★ 名單以外的人 ⇒ 全部不寫（以前會寫了其餘的）', [p('P9703', 'c1@example.invalid'), p('P9799', 'x@example.invalid')], /P9799（不在人員名單內）/, 'P9799');
  refuse('★★★★★★ 打開畫面之後有人改過 ⇒ 不蓋過', [p('P9703', 'c1@example.invalid', ''), p('P9701', 'z@example.invalid', '')], /有人改過/, 'P9701');
  const both = save([p('P9701', 'a1@example.invalid', ''), { personId: 'P9701', email: 'm1@example.invalid', kind: '', was: '' }]);
  check('★★★★★★ 已經是那個電郵 ⇒ 不寫；同一人的補填和指定是兩樣東西', both.ok && both.saved === 1 && sc.audits('PREFERRED_EMAIL_SET').length === 2, both);

  // 兩人同時儲存
  const orig = g.LockService.getDocumentLock;
  g.LockService.getDocumentLock = () => ({ tryLock: () => { g.LockService.getDocumentLock = orig; save([p('P9702', 'first@example.invalid', '')]); return true; }, releaseLock: () => {} });
  const late = save([p('P9702', 'second@example.invalid', ''), p('P9703', 'c1@example.invalid', '')]);
  check('★★★★★★ 兩人同時加同一位 ⇒ 後到的不會蓋過，亦不會只寫一半', late.ok === false && pref('P9702') === 'first@example.invalid' && !pref('P9703'), late);

  const view = g.apiGetManualEmailView;
  g.apiGetManualEmailView = () => { throw new Error('讀不到'); };
  const r2 = save([p('P9702', '', 'first@example.invalid'), p('P9701', '', 'a1@example.invalid')]);
  g.apiGetManualEmailView = view;
  check('★★★★★★ 一次清除多位；已經寫好而讀不到畫面 ⇒ 仍然是成功', r2.ok && r2.cleared === 2 && r2.view === null && r2.refreshError === '讀不到' && !pref('P9701') && !pref('P9702'), r2);

  const allow = g.assertWebAppRequestAllowed_;
  g.assertWebAppRequestAllowed_ = (name) => { if (name === undefined) throw new Error('你只有查看權限'); };
  let err = null;
  try { save([p('P9703', 'c1@example.invalid')]); } catch (e) { err = e; }
  g.assertWebAppRequestAllowed_ = allow;
  check('★★★★★★ 只可查看的人 ⇒ 伺服器端拒絕', err && /查看權限/.test(err.message) && !pref('P9703'));
}

// ── 介面 ──────────────────────────────────────────────────────────
const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }

function makeUi() {
  const ui = loadUiScripts(['Script.html', 'ScriptZone1.html', 'ScriptZone2.html', 'ScriptZone3.html', 'ScriptBatchInput.html']);
  const env = { ui: ui, calls: [], q: (expr) => vm.runInContext(expr, ui) };
  ui.setTimeout = () => 0; ui.setInterval = () => 0; ui.clearInterval = () => {};
  const person = (id, nameTC, nameEN) => ({ personId: id, nameTC: nameTC, nameEN: nameEN || '', aliases: [] });
  env.view = { quarterId: '2099T1', quarterLabel: 'Q', explanation: '說明', preferredExplanation: '指定寄信電郵（優先）', filled: [],
    missing: [{ personId: 'P9704', nameTC: '假丁', posts: '', why: '職事表' }],
    preferred: [{ personId: 'P9701', nameTC: '假甲', preferredEmail: 'a@example.invalid', posts: '' }],
    people: [person('P9701', '假甲', 'Alpha'), person('P9702', '假乙', 'Beta'), person('P9703', '假丙'), person('P9704', '假丁')] };
  env.reply = { ok: true };
  ui.callServerRaw_ = (fn, ...args) => { env.calls.push([fn].concat(args)); return Promise.resolve(JSON.parse(JSON.stringify(fn === 'apiGetManualEmailView' ? env.view : env.reply))); };
  ui.loadDashboard = () => { env.q('dashboardStale_ = false'); return Promise.resolve(); };
  env.q("currentQuarterId = '2099T1'");
  const doc = ui.document;
  env.body = () => doc.getElementById('modalBody').textContent;
  env.title = () => doc.getElementById('modalTitle').textContent;
  env.nodes = () => doc.getElementById('modalActions').flatten().concat(doc.getElementById('modalBody').flatten());
  env.press = (label, i) => env.nodes().filter((n) => n.tagName === 'BUTTON' && n.textContent === label)[i || 0].fire('click');
  env.count = () => env.q('manualEmailCount_').textContent;
  env.adds = () => env.q('preferredEmailAdds_');
  env.pick = (i, text) => { const n = env.adds()[i].picker; n.value = text; n.fire('keydown', { key: 'Enter' }); };
  env.mail = (x, text) => { x.input.value = text; x.input.fire('input'); };
  env.old = (key) => env.q('manualEmailInputs_').filter((x) => x.key === key)[0];
  return env;
}

(async function () {
  console.log('\n=== CD2 畫面 ===');
  const e = makeUi();
  e.ui.openManualEmails();
  await settle();
  check('★★★★ 打開時沒有未儲存的改動', e.count() === '沒有未儲存的改動' && /指定寄信電郵（優先）：1 位/.test(e.body()));
  e.press('加一位');
  check('★★★★★ 焦點在選人', StubNode.focused === e.adds()[0].picker);
  e.press('加一位'); e.press('加一位');
  check('★★★★★★ 〔加一位〕可以重複按；未填的行不算改動', e.adds().length === 3 && e.count() === '沒有未儲存的改動');
  e.pick(0, '沒有這個人');
  check('★★★★★★ 選人找不到 ⇒ 即時寫明', /找不到「沒有這個人」，沒有加入/.test(e.body()));
  e.pick(0, 'alpha');
  check('★★★★★★ 已經設定的人 ⇒ 不可以再加，寫明在哪裏改', /假甲 已經在「指定寄信電郵」的名單上/.test(e.body()) && e.adds()[0].personId === '');
  e.pick(0, 'beta');
  check('★★★★★ 選了人 ⇒ 焦點在電郵', e.adds()[0].name === '假乙' && StubNode.focused === e.adds()[0].input);
  e.pick(1, '假乙');
  check('★★★★★★ 同一人不可以加兩次', e.adds()[1].personId === '' && /假乙 已經在/.test(e.body()));
  e.mail(e.adds()[0], 'b@example.invalid');
  e.pick(1, '假丙');
  check('★★★★★★ 加另一位時，已輸入的電郵不會消失', e.adds()[0].input.value === 'b@example.invalid');
  e.mail(e.adds()[1], 'c@example');
  e.mail(e.old('|P9704'), 'd@example.invalid');
  check('★★★★★ 「有 N 項未儲存」及顏色', e.count() === '有 3 項未儲存' && /br-dirty/.test(e.adds()[0].box.className) && !/br-dirty/.test(e.adds()[2].box.className));
  e.press('儲存');
  check('★★★★★★ 電郵格式不對 ⇒ 不進入摘要，該行標示，其餘輸入保留', e.title() === '補填電郵：Q' && /假丙（電郵「c@example」看起來不正確）/.test(e.body()) && /br-bad/.test(e.adds()[1].box.className)
    && !/br-bad/.test(e.adds()[0].box.className) && e.old('|P9704').input.value === 'd@example.invalid' && e.calls.length === 1, e.body());
  e.mail(e.adds()[1], '');
  e.press('儲存');
  check('★★★★★ 選了人而沒有填電郵 ⇒ 擋住', /假丙（沒有填電郵）/.test(e.body()));
  e.mail(e.adds()[1], 'c@example.invalid');
  check('★★★★ 改正之後標示消失', !/br-bad/.test(e.adds()[1].box.className));
  e.mail(e.adds()[2], 'x@example.invalid');
  e.press('儲存');
  check('★★★★★ 填了電郵而沒有選人 ⇒ 擋住', /新的一行（沒有選人）/.test(e.body()));
  e.press('移除', 2);
  e.mail(e.old('PREFERRED|P9701'), '');

  e.press('關閉');
  check('★★★★★★ 有未儲存的改動 ⇒ 關閉之前提示', e.title() === '還有未儲存的改動');
  e.press('返回繼續輸入');
  check('★★★★★★ 返回之後輸入仍在', e.count() === '有 4 項未儲存' && e.old('PREFERRED|P9701').input.value === '' && e.adds()[1].input.value === 'c@example.invalid', e.count());

  e.press('儲存');
  const text = e.body();
  check('★★★★★★ 摘要逐項寫明，未寫入', e.title() === '確定要儲存嗎' && /共 4 項改動/.test(text) && text.indexOf('假乙　指定寄信電郵：由「（空白）」改為「b@example.invalid」') !== -1
    && text.indexOf('假甲　指定寄信電郵：由「a@example.invalid」改為「（空白，即清除）」') !== -1 && text.indexOf('假丁　補填電郵：由「（空白）」改為「d@example.invalid」') !== -1 && e.calls.length === 1, text);
  e.reply = { ok: false, bad: [{ personId: 'P9703', kind: 'PREFERRED', what: '打開畫面之後有人改過這個電郵' }], message: threePart('有 1 項不合格：假丙（有人改過）。', '甚麼都沒有寫入。', ['改正']) };
  e.press('確定儲存');
  await settle();
  check('★★★★★★ 伺服器拒絕 ⇒ 輸入全部保留，標示不合格的一行', e.count() === '有 4 項未儲存' && /br-bad/.test(e.adds()[1].box.className) && !/br-bad/.test(e.adds()[0].box.className) && /甚麼都沒有寫入/.test(e.body()), e.body());
  same('★★★★★★ 一次呼叫送出全部', e.calls[1], ['apiSaveManualEmails', '2099T1', [
    { personId: 'P9704', email: 'd@example.invalid', kind: '', was: '' }, { personId: 'P9701', email: '', kind: 'PREFERRED', was: 'a@example.invalid' },
    { personId: 'P9702', email: 'b@example.invalid', kind: 'PREFERRED', was: '' }, { personId: 'P9703', email: 'c@example.invalid', kind: 'PREFERRED', was: '' }]]);

  e.reply = { ok: true, saved: 3, cleared: 1, bad: [], message: '儲存了 3 位，清除了 1 位。', view: null, refreshError: '讀不到' };
  e.press('儲存'); e.press('確定儲存');
  await settle();
  check('★★★★★★ 已儲存而讀取失敗 ⇒ 寫明已經儲存，畫面套用剛剛的內容，不會再送一次', /已經儲存：儲存了 3 位，清除了 1 位。已經儲存，只是未能更新畫面/.test(e.body()) && e.count() === '沒有未儲存的改動'
    && /指定寄信電郵（優先）：2 位/.test(e.body()) && /沒有電郵：0 位/.test(e.body()) && /已補填：1 位/.test(e.body()) && e.old('PREFERRED|P9702').original === 'b@example.invalid' && !e.old('PREFERRED|P9701'), e.body());

  e.mail(e.old('PREFERRED|P9702'), 'b2@example.invalid');
  e.reply = { ok: true, saved: 1, cleared: 0, bad: [], message: '儲存了 1 位。', view: e.view, refreshError: '' };
  e.press('儲存'); e.press('確定儲存');
  await settle();
  check('★★★★★★ 用回覆帶回的資料，不用另外讀取，可以立即繼續輸入', /指定寄信電郵（優先）：1 位/.test(e.body()) && e.calls.filter((c) => c[0] === 'apiGetManualEmailView').length === 1 && e.count() === '沒有未儲存的改動');

  const v = makeUi();
  v.q('setViewOnly_(true)');
  v.ui.openManualEmails();
  await settle();
  check('★★★★★★ 只可查看：看得到，不可以改', v.old('PREFERRED|P9701').input.disabled && v.old('PREFERRED|P9701').input.value === 'a@example.invalid'
    && ['加一位', '儲存'].every((t) => v.q('VIEW_ONLY_BLOCKED_LABELS').some((re) => re.test(t))));

  finished = true;
  console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILURE(S)'}`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => { console.log('FAIL  ' + err.stack); process.exit(1); });
