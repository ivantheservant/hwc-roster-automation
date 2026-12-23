// 第一百二十二輪批次 DB 組：〔暫時不做某崗位〕的「生效中（N 條）」只計已啟用而且今日在生效期內的行。
// 執行方式：node tests/round122_db_exclusion_counts.test.js（資料全部虛構）
const vm = require('vm');
const { loadUiScripts } = require('./helpers/ui_loader.js');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + JSON.stringify(detail).slice(0, 900)));
  if (!ok) failed++;
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const item = (id, o) => Object.assign({ exclusionId: id, personId: 'P9701', nameTC: '假甲', postId: 'READ', postNameTC: '讀經', unknownPost: false,
  reason: '膝傷', effectiveFrom: '', effectiveTo: '', active: true, notes: '', notesDisplay: '' }, o || {});
const listOf = (current, lifted) => ({ ok: true, sheetExists: true, today: '2099-01-10', posts: [{ postId: 'READ', postNameTC: '讀經' }],
  people: [{ personId: 'P9701', nameTC: '假甲', nameEN: 'Alpha', aliases: [] }], current: current, lifted: lifted || [] });

async function open(list) {
  const ui = loadUiScripts(['Script.html', 'ScriptZone1.html', 'ScriptZone2.html', 'ScriptZone3.html', 'ScriptBatchInput.html']);
  const env = { ui: ui, list: list, q: (expr) => vm.runInContext(expr, ui) };
  ui.setTimeout = () => 0; ui.setInterval = () => 0; ui.clearInterval = () => {};
  ui.callServerRaw_ = (fn) => Promise.resolve(JSON.parse(JSON.stringify(fn === 'apiListExclusions' ? env.list : env.reply)));
  ui.loadDashboard = () => { env.q('dashboardStale_ = false'); return Promise.resolve(); };
  env.q("currentQuarterId = '2099T1'");
  ui.openExclusions('');
  await settle();
  // 每一節：標題 ⇒ 那一節的行（按畫面次序）
  env.sections = () => {
    const out = {};
    env.q('br_.nodes.list').flatten().filter((n) => n.className === 'sec').forEach((sec) => {
      const inside = sec.flatten();
      const title = inside.filter((n) => n !== sec && /（\d+ 條|沒有生效中/.test(n.textContent) && (n.children || []).length === 0)[0].textContent;
      out[title] = env.q('br_.rows').filter((r) => inside.indexOf(r.box) !== -1).map((r) => r.key).join();
    });
    return out;
  };
  env.row = (key) => env.q('br_.rows').filter((r) => r.key === key)[0];
  env.press = (label) => ui.document.getElementById('modalActions').flatten().concat(ui.document.getElementById('modalBody').flatten())
    .filter((n) => n.tagName === 'BUTTON' && n.textContent === label)[0].fire('click');
  return env;
}

(async function () {
  const e = await open(listOf([
    item('A1'), item('A2', { effectiveFrom: '2099-01-10' }), item('A3', { effectiveFrom: '2099-01-01', effectiveTo: '2099-01-10' }),
    item('F1', { effectiveFrom: '2099-01-11' }), item('O1', { active: false }), item('O2', { active: false, effectiveFrom: '2099-06-01' })
  ], [item('L1', { effectiveTo: '2099-01-09' }), item('L2', { effectiveTo: '2099-01-09', active: false })]));
  const want = { '生效中（3 條）': 'A1,A2,A3', '未生效（1 條）': 'F1', '已停用（2 條）': 'O1,O2', '已解除（2 條，保留紀錄，不會刪除）': 'L1,L2' };
  check('四類分開列出；生效日、解除日當日都算生效中；次序是生效中、未生效、已停用、已解除', JSON.stringify(e.sections()) === JSON.stringify(want), e.sections());
  check('沒有任何一行消失，每一行仍然可以修改', e.q('br_.rows.length') === 8 && e.q('br_.rows').every((r) => r.inputs.reason && !r.inputs.reason.disabled));
  check('未生效的行不當作停用（不會變淡），已停用、已解除的會', !/is-off/.test(e.row('F1').box.className) && /is-off/.test(e.row('O1').box.className) && /is-off/.test(e.row('L1').box.className)
    && !/is-off/.test(e.row('A1').box.className));

  // 改完未儲存 ⇒ 留在原處
  const active = e.row('A1').inputs.active; active.checked = false; active.fire('change');
  const from = e.row('F1').inputs.effectiveFrom; from.value = '2099-01-01'; from.fire('input');
  e.q('brShow_()');
  check('改完未儲存的行留在原處', JSON.stringify(e.sections()) === JSON.stringify(want), e.sections());
  e.reply = { ok: true, added: 0, updated: 2, unchanged: 0, bad: [], staffingNote: '', refreshError: '',
    list: listOf([item('A1', { active: false }), item('F1', { effectiveFrom: '2099-01-01' })]) };
  e.press('儲存'); e.press('確定儲存');
  await settle();
  check('儲存之後才重新分類', JSON.stringify(e.sections()) === JSON.stringify({ '生效中（1 條）': 'F1', '已停用（1 條）': 'A1' }), e.sections());

  const n = await open(listOf([item('O1', { active: false })]));
  check('沒有生效中的行 ⇒ 寫明沒有；沒有行的類別不顯示', JSON.stringify(n.sections()) === JSON.stringify({ '目前沒有生效中的限制。': '', '已停用（1 條）': 'O1' }), n.sections());

  console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
  process.exit(failed === 0 ? 0 : 1);
})().catch((err) => { console.log('FAIL  ' + err.stack); process.exit(1); });
