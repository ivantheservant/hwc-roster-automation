// 第一百二十三輪批次 ED 組：兩項小修正。
// 執行方式：node tests/round123_ed_small_fixes.test.js
//
//   ED1 〔解除限制〕的說明和排表一致：解除日當日仍然不排，翌日起可以再排（引擎不改）
//   ED2 狀態卡「第 N 版之後，開季前資料有改動」只計會影響這一季的行；舊格式的基準不會因此突然顯示有改動
// 假 ID（P97xx）、假名、假季度。

const fs = require('fs');
const path = require('path');
const { buildChatScene } = require('./helpers/chat_scene.js');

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

console.log('\n=== ED1 解除日的說明 ===');
{
  const zone3 = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'ScriptZone3.html'), 'utf8');
  check('★★★★★★ 說明寫「這一日仍然不排，翌日起可以再排」，舊的說法已經沒有', zone3.indexOf('解除的意思是「這一日仍然不排，翌日起可以再排他做這個崗位」。') !== -1 && zone3.indexOf('由這一日起，可以再排') === -1);
  const g = buildChatScene().gas;
  same('★★★★★★ 排表的判斷和說明一致：解除日當日仍然生效，翌日不生效', ['2099-01-11', '2099-01-12'].map((d) => g.isEffectiveOn_('2099-01-01', '2099-01-11', d)), [true, false]);
}

console.log('\n=== ED2 開季前資料改動只計這一季 ===');
const probe = buildChatScene();
const C = probe.C; const S = probe.S;
const X = C.PERSON_POST_EXCLUSIONS; const R = C.ROLES; const W = C.PERSON_POST_WEIGHT; const E = C.ELIGIBILITY; const U = C.UNAVAILABLE;
const excl = (id, person, from, to, active) => ({ [X.EXCLUSION_ID]: id, [X.PERSON_ID]: person, [X.POST_ID]: 'CHAIR', [X.REASON]: '假原因', [X.EFFECTIVE_FROM]: from, [X.EFFECTIVE_TO]: to, [X.ACTIVE]: active });
const role = (id, person, from, to, active) => ({ [R.ROLE_ASSIGNMENT_ID]: id, [R.PERSON_ID]: person, [R.ROLE_CODE]: 'COMMITTEE', [R.EFFECTIVE_FROM]: from, [R.EFFECTIVE_TO]: to, [R.ACTIVE]: active });
const weight = (id, person, from, to, active) => ({ [W.WEIGHT_ID]: id, [W.PERSON_ID]: person, [W.POST_ID]: 'READ', [W.ADJUST]: 1, [W.EFFECTIVE_FROM]: from, [W.EFFECTIVE_TO]: to, [W.ACTIVE]: active });
function scene() {
  const sc = buildChatScene({
    exclusions: [excl('X1', 'P9701', '2098-01-01', '', true), excl('X2', 'P9702', '2097-01-01', '2097-12-31', true), excl('X3', 'P9703', '2099-01-01', '', false)],
    roles: [role('R1', 'P9703', '2098-01-01', '', true), role('R2', 'P9704', '2099-04-01', '', true)],
    weights: [weight('W1', 'P9702', '2099-01-01', '2099-03-31', true), weight('W2', 'P9703', '2099-04-01', '2099-06-30', true)]
  });
  const g = sc.gas;
  sc.header = (name) => { const sh = sc.ss.getSheetByName(name); return sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0]; };
  sc.add = (name, rows) => sc.appendRows(sc.ss, name, sc.header(name), rows);
  sc.set = (name, idKey, id, key, value) => { const h = sc.header(name); const item = g.readSheetWithRowNumbers_(name).filter((i) => i.record[idKey] === id)[0]; sc.ss.getSheetByName(name).getRange(item.sheetRow, h.indexOf(key) + 1).setValue(value); };
  // 走真的寫入及讀回，不直接比較記憶體內的物件
  sc.capture = () => g.capturePreseasonBaselineSafe_('2099T1', 0);
  sc.captureOld = () => {
    // 這一輪之前的基準：每一行都記下，不分是否影響這一季
    const snap = g.readPreseasonSnapshot_('2099T1', sc.TZ);
    const old = {};
    Object.keys(snap).filter((k) => k !== 'IGNORED').forEach((k) => { old[k] = Object.assign({}, snap[k], snap.IGNORED[k] || {}); });
    g.writePreseasonBaseline_('2099T1', 0, old, '');
  };
  sc.diff = () => g.joinPreseasonChangeItems_(g.diffPreseasonSnapshots_(g.readPreseasonBaseline_('2099T1').snapshot, g.readPreseasonSnapshot_('2099T1', sc.TZ)));
  return sc;
}
['capture', 'captureOld'].forEach((how) => {
  const name = how === 'capture' ? '新基準' : '舊格式的基準';
  const fresh = () => { const sc = scene(); sc[how](); return sc; };
  same('★★★★★★ ' + name + '：沒有任何改動 ⇒ 不顯示', fresh().diff(), '');
  {
    const sc = fresh();
    sc.add(S.PERSON_POST_EXCLUSIONS, [excl('X8', 'P9705', '2099-04-01', '2099-06-30', true), excl('X9', 'P9705', '2099-01-01', '', false)]);
    sc.add(S.ROLES, [role('R9', 'P9705', '2099-04-01', '', false), role('R8', 'P9705', '2098-01-01', '2098-12-31', true)]);
    sc.add(S.PERSON_POST_WEIGHT, [weight('W9', 'P9705', '2099-04-01', '2099-06-30', true), weight('W8', 'P9705', '2099-01-01', '', false)]);
    sc.add(S.ELIGIBILITY, [{ [E.ELIGIBILITY_ID]: 'E99', [E.PERSON_ID]: 'P9706', [E.POST_ID]: 'WORSHIP', [E.ELIGIBLE]: true, [E.ACTIVE]: false }]);
    sc.add(S.UNAVAILABLE, [{ [U.UNAVAILABLE_ID]: 'U9', [U.PERSON_ID]: 'P9705', [U.DATE_FROM]: '2099-01-11', [U.DATE_TO]: '2099-01-11', [U.APPLIES_TO]: 'ALL', [U.STATUS]: 'CANCELLED' }]);
    same('★★★★★★ ' + name + '：加入另一季的行、已停用、已解除、已取消的行 ⇒ 不計', sc.diff(), '');
  }
  {
    const sc = fresh();
    sc.add(S.PERSON_POST_EXCLUSIONS, [excl('X7', 'P9705', '2098-06-01', '2099-01-04', true)]);
    sc.add(S.ROLES, [role('R7', 'P9705', '2099-01-25', '', true)]);
    sc.add(S.PERSON_POST_WEIGHT, [weight('W7', 'P9705', '2099-01-01', '2099-03-31', true)]);
    same('★★★★★★ ' + name + '：只在第一個或最後一個主日有效的行仍然計', sc.diff(), '暫時不做 1 項、排表偏好 1 項、身分（堂委／執事） 1 項');
  }
  {
    const sc = fresh();
    sc.set(S.PERSON_POST_EXCLUSIONS, X.EXCLUSION_ID, 'X1', X.ACTIVE, false);
    sc.set(S.ROLES, R.ROLE_ASSIGNMENT_ID, 'R1', R.EFFECTIVE_TO, '2098-12-31');
    sc.set(S.PERSON_POST_WEIGHT, W.WEIGHT_ID, 'W1', W.ACTIVE, false);
    same('★★★★★★ ' + name + '：原本影響這一季、之後停用或解除 ⇒ 仍然計', sc.diff(), '暫時不做 1 項、排表偏好 1 項、身分（堂委／執事） 1 項');
    sc.set(S.PERSON_POST_EXCLUSIONS, X.EXCLUSION_ID, 'X3', X.ACTIVE, true);
    same('★★★★★★ ' + name + '：由停用變為啟用 ⇒ 計', sc.diff(), '暫時不做 2 項、排表偏好 1 項、身分（堂委／執事） 1 項');
  }
});
{
  const sc = scene();
  sc.capture();
  sc.set(S.PERSON_POST_EXCLUSIONS, X.EXCLUSION_ID, 'X2', X.REASON, '改了原因');
  sc.set(S.PERSON_POST_EXCLUSIONS, X.EXCLUSION_ID, 'X2', X.EFFECTIVE_TO, '2097-10-31');
  same('★★★★★ 新基準：不影響這一季的行再修改（仍然不影響）⇒ 不計', sc.diff(), '');
  const B = C.PRESEASON_BASELINES;
  check('★★★★ 基準工作表沒有多出 IGNORED 一類', sc.gas.readSheet_(S.PRESEASON_BASELINES).every((r) => r[B.CATEGORY] !== 'IGNORED'));
}

finished = true;
console.log('\n' + (fail === 0 ? 'ALL TESTS PASS' : fail + ' FAIL'));
process.exitCode = fail === 0 ? 0 : 1;
