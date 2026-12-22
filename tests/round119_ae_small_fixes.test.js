// 第一百一十九輪批次 AE 組：小問題及文件。
// 執行方式：node tests/round119_ae_small_fixes.test.js（資料全部虛構）
//
//   AE1 生成之前，「領詩未填 N 項」要扣除已在〔預先安排領詩、司琴〕填好的主日；合堂主日寫明「由合堂安排」
//   AE2 背景的出席系統同步完成後，不可以關掉、鎖住或蓋住已打開的畫面
//   AE3 docs/排表規則.md 和現時設定一致
//   AE4 規則審閱表寫明「顧及之後的機會」
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { buildUnavailableScene, T1 } = require('./helpers/unavailable_scene.js');
const { loadUiScripts } = require('./helpers/ui_loader.js');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 900)));
  if (!ok) failed++;
}
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有跑完'); process.exitCode = 1; } });
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function setField(sc, sheetName, keyField, keyValue, field, value) {
  const sh = sc.ss.getSheetByName(sheetName);
  const keys = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
  for (let r = 3; r <= sh.getLastRow(); r++) {
    const v = sh.getRange(r, keys.indexOf(keyField) + 1).getValue();
    const text = Object.prototype.toString.call(v) === '[object Date]' ? sc.gas.toDateString_(v, sc.TZ) : String(v);
    if (text === keyValue) { sh.getRange(r, keys.indexOf(field) + 1).setValue(value); return; }
  }
  throw new Error('找不到 ' + keyValue);
}

console.log('\n=== AE1 未填數目 ===');
{
  const sc = buildUnavailableScene();
  const g = sc.gas;
  g.readWeightsForQuarterTune_ = () => ({ rows: [] });
  setField(sc, sc.S.POSTS, sc.C.POSTS.POST_ID, 'WORSHIP', sc.C.POSTS.AUTO_GENERATE, false);
  const latest = g.findLatestVersionNo_;
  const item = () => g.planPreQuarterChecklist_(g.buildPreQuarterChecklistInputs_(sc.Q)).items.filter((i) => i.id === 'manualEmpty_WORSHIP')[0];
  g.findLatestVersionNo_ = () => -1;
  check('（前提）未生成、未預先安排 ⇒ 每個主日都未填', item().count === T1.length && item().hint === g.MANUAL_FILL_HINT_TC, item());
  const W = (date, personId, freeText) => ({ serviceDate: date, postId: 'WORSHIP', slotIndex: 1, personId: personId, freeText: freeText || '' });
  const saved = g.apiSavePreAssignments(sc.Q, [W(T1[0], 'P9701'), W(T1[1], '', '假外請')]);
  check('（前提）預先安排儲存成功', saved && saved.ok !== false, saved);
  check('★★★★★★ 已預先安排兩個主日（包括名單以外的名字）⇒ 只計未填的', item().count === T1.length - 2, item());

  const sh = sc.ss.getSheetByName(sc.S.SERVICE_DATES);
  g.ensureServiceDatesCombinedColumns_(sh);
  setField(sc, sc.S.SERVICE_DATES, sc.C.SERVICE_DATES.SERVICE_DATE, T1[3], sc.C.SERVICE_DATES.COMBINED_KIND, 'COMBINED');
  const d = Number(T1[3].slice(5, 7)) + ' 月 ' + Number(T1[3].slice(8)) + ' 日';
  check('★★★★★★ 合堂主日不算未填，寫明由合堂安排', item().count === T1.length - 3 && item().hint === g.MANUAL_FILL_HINT_TC + '；' + d + '是合堂主日，由合堂安排', item());
  const preacher = g.planPreQuarterChecklist_(g.buildPreQuarterChecklistInputs_(sc.Q)).items.filter((i) => i.id === 'preacherEmpty')[0];
  check('★★★★ 其他人手崗位（講員）照舊計', !/由合堂安排/.test(preacher.hint), preacher);

  g.findLatestVersionNo_ = latest;
  g.apiGenerateDraftExecute(sc.Q);
  sc.setCell(latest(sc.Q), T1[0], 'WORSHIP#1', '');   // 幹事在職事表清空了這一格
  const inputs = g.buildPreQuarterChecklistInputs_(sc.Q);
  check('★★★★★★ 生成之後照職事表計（預先安排不可以令職事表上的空格當作已填）', inputs.filledByDatePost[T1[0] + '|WORSHIP'] !== true && latest(sc.Q) >= 0, inputs.filledByDatePost);
}

console.log('\n=== AE2 背景同步 ===');
(async () => {
  const ui = loadUiScripts(['Script.html', 'ScriptZone1.html', 'ScriptZone2.html', 'ScriptZone3.html']);
  vm.runInContext('__ld = []; __busy = []; __status = [];'
    + ' loadDashboard = async function (o) { __ld.push(o || null); if (globalThis.__boom) throw new Error("超時"); };'
    + ' resetMainFlowState = function () {}; setBusy = function (b) { __busy.push(b); }; busyShow = function (l) { __busy.push(l); };'
    + ' setStatus = function (t) { __status.push(t); };', ui);
  ui.callServerMutating = async () => ({ ok: true, skipped: '', updated: 2, emailChanged: 0 });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
  ui.openModal('正在輸入', [], []);
  vm.runInContext('hwcasSyncedOnLoad_ = false;', ui);
  ui.syncHwcasOnLoad();
  await settle();
  const get = (x) => JSON.parse(vm.runInContext('JSON.stringify(' + x + ')', ui));
  check('★★★★★★ 有更新 ⇒ 在背景重新載入一次，已打開的畫面不關', get('__ld').length === 1 && get('__ld')[0].keepModal === true && get('modalOpen') === true, get('__ld'));
  check('★★★★★★ 不鎖畫面、不出等候牌（輸入中的畫面不會被蓋住）', get('__busy').length === 0, get('__busy'));
  vm.runInContext('hwcasSyncedOnLoad_ = false; __boom = true; __status = [];', ui);
  ui.syncHwcasOnLoad();
  await settle();
  check('★★★★★ 更新失敗 ⇒ 說明是狀態卡未能更新，不會叫人再儲存', get('__status').some((t) => /出席系統的資料已更新，只是狀態卡未能更新/.test(t)) && !get('__status').some((t) => /不用再儲存/.test(t)), get('__status'));

  console.log('\n=== AE3、AE4 文件 ===');
  const doc = read('docs/排表規則.md');
  check('★★★★★ 報告的身分要求寫堂委及執事', /\| `ANNOUNCE` \| `COMMITTEE,DEACON` \|/.test(doc) && /報告（家事報告）只可以由現任堂委或現任執事擔任/.test(doc) && !/`ANNOUNCE` \| `COMMITTEE` \|/.test(doc) && !/\| 報告 \| `COMMITTEE` \|/.test(doc));
  check('★★★★★ 兩條主席限制寫明已經結束', /現時沒有生效的限制/.test(doc) && !/目前有 2 條/.test(doc) && !/目前已知需要的兩條/.test(doc));
  const { loadGasSource, FILES_FOR_GENERATOR } = require('./helpers/gas_loader');
  const gas = loadGasSource(FILES_FOR_GENERATOR.concat(['RuleReview.gs']).filter((f, i, a) => a.indexOf(f) === i));
  const what = gas.ruleReviewPlainEntry_(gas.RULE_IDS.POST_SPREAD).what;
  check('★★★★★★ 規則審閱表寫明顧及之後的機會，用幹事明白的字眼', /有人只有季初可以做，之後多數不能服侍，系統會趁他可以的時候先排他/.test(what) && !/SCORE_|seed|Config/.test(what), what);

  finished = true;
  console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
  process.exitCode = failed === 0 ? 0 : 1;
})();
