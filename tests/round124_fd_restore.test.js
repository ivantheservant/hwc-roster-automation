// 第一百二十四輪批次 FD 組：〔貼上指令〕還原批次。
// 執行方式：node tests/round124_fd_restore.test.js
//
//   FD1 ⚠️ 每一類資料：執行 → 還原（兩步）→ 生效的資料和執行之前完全相同；不刪行
//   FD2 ⚠️ 之後已被其他人或其他批次改過 ⇒ 整行不還原，寫明現時的值；其他行照做
//   FD3 倒序；連續兩批由後至前還原；同一批還原兩次；還原「還原」
//   FD4 改職事表：未儲存 ⇒ 還原；已儲存成新一版 ⇒ 不還原；版本、初稿不刪除
//   FD5 找不到批次、第 123 輪的舊紀錄、中斷的紀錄、不寫出原因
//   FD6 畫面：最近的批次、確認窗、執行；要確認才可以寫入
// 假 ID（P97xx）、假名、假季度。

const fs = require('fs');
const path = require('path');
const { buildChatRosterScene, D } = require('./helpers/chat_roster_scene.js');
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
const probe = buildChatRosterScene({ noVersion: true });
const C = probe.C; const S = probe.S; const X = C.PERSON_POST_EXCLUSIONS; const P = C.PRE_ASSIGNMENTS; const W = C.PERSON_POST_WEIGHT;
const ALL_GS = fs.readdirSync(path.join(__dirname, '..', 'src')).filter((f) => /\.gs$/.test(f));
const scene = (more) => buildChatRosterScene(Object.assign({
  exclusions: [{ [X.EXCLUSION_ID]: 'X1', [X.PERSON_ID]: 'P9705', [X.POST_ID]: 'FLOWER', [X.REASON]: '秘密原因甲', [X.EFFECTIVE_FROM]: '2098-06-01', [X.ACTIVE]: true }],
  preAssign: [{ [P.QUARTER_ID]: Q, [P.SERVICE_DATE]: D[0], [P.POST_ID]: 'WORSHIP', [P.SLOT_INDEX]: 1, [P.PERSON_ID]: 'P9701' }],
  weights: [{ [W.WEIGHT_ID]: 'W1', [W.PERSON_ID]: 'P9702', [W.POST_ID]: 'CHAIR', [W.ADJUST]: 1, [W.REASON]: '秘密原因乙', [W.EFFECTIVE_FROM]: '2099-01-01', [W.EFFECTIVE_TO]: '2099-01-31', [W.ACTIVE]: true, [W.CREATED_AT]: '2098-12-01 09:00:00' }]
}, more || {}));
// 生效的資料：〔複製現況〕的【現時資料】（和介面同一來源），另加名單及不能服侍的原始讀數
const live = (sc) => { const st = sc.state(); return sc.gas.listChatDataLines_(st).concat(JSON.stringify(st.unavailable.length), JSON.stringify(st.eligibility.byPost)); };
const rowsIn = (sc, name) => sc.gas.readSheet_(name).length;
const codeOf = (r) => (/確認碼是 (\d{4})/.exec(r.rows[0].reason) || [])[1];
let n = 0;
function restore(sc, id) {
  const first = sc.run(sc.batch(['還原批次｜內容=' + id], 'R' + (++n)));
  const code = codeOf(first);
  return { first: first, res: code ? sc.run(sc.batch(['還原批次｜內容=確認碼 ' + code], 'R' + (++n))) : null };
}
const U = (name, post, date, act) => '不能服侍－' + (act || '加入') + '｜姓名=' + name + '｜崗位=' + post + '｜日期=' + date;
const PRE = (name, date) => '預先安排｜姓名=' + name + '｜崗位=領詩｜日期=' + date;
const E = (name, post, date, was) => '改職事表｜姓名=' + name + '｜崗位=' + post + '｜日期=' + date + (was ? '｜原本=' + was : '');

console.log('\n=== FD1 每一類資料 ===');
{
  const CASES = [
    ['名單加入', ['名單－加入｜姓名=假戊｜崗位=領詩、詩班'], S.ELIGIBILITY], ['名單移除', ['名單－移除｜姓名=假乙｜崗位=主席'], S.ELIGIBILITY],
    ['身分加入', ['身分－加入｜姓名=假甲｜日期=2099-01-01至2099-12-31｜內容=堂委'], S.ROLES], ['身分解除', ['身分－解除｜姓名=假丙｜日期=2099-01-18｜內容=堂委'], S.ROLES],
    ['暫時不做加入', ['暫時不做－加入｜姓名=假甲｜崗位=讀經｜日期=2099-01-04至2099-01-25｜內容=休息'], S.PERSON_POST_EXCLUSIONS], ['暫時不做解除', ['暫時不做－解除｜姓名=假戊｜崗位=獻花｜日期=2099-01-11'], S.PERSON_POST_EXCLUSIONS],
    ['不能服侍加入', [U('假乙', '全部', D[1] + '至' + D[2]), U('假丙', '讀經', D[3])], S.UNAVAILABLE],
    ['不能服侍取消', [U('假丁', '全部', D[2], '取消')], S.UNAVAILABLE, [U('假丁', '全部', D[1] + '至' + D[2])]],
    ['詩班獻詩', ['詩班獻詩｜日期=' + D[1] + '、' + D[3]], S.SERVICE_DATES], ['合堂主日', ['合堂主日｜日期=' + D[3] + '｜內容=堂慶：四十週年'], S.SERVICE_DATES],
    ['預先安排加入', [PRE('假乙', D[1])], S.PRE_ASSIGNMENTS], ['預先安排改人', [PRE('假乙', D[0])], S.PRE_ASSIGNMENTS],
    ['預先安排清除', ['預先安排｜崗位=領詩｜日期=' + D[0] + '｜內容=清除'], S.PRE_ASSIGNMENTS],
    ['排表偏好加入', ['排表偏好｜姓名=假甲｜崗位=讀經｜內容=固定約 2 次｜原文=自己要求'], S.PERSON_POST_WEIGHT], ['排表偏好更改', ['排表偏好｜姓名=假乙｜崗位=主席｜內容=少一次｜原文=堂委決定'], S.PERSON_POST_WEIGHT]
  ];
  CASES.forEach(([label, rows, sheet, prepare]) => {
    const sc = scene({ noVersion: true });
    if (prepare) sc.run(sc.batch(prepare, 'B0'));
    const before = live(sc);
    const ran = sc.run(sc.batch(rows, 'B1'));
    const mid = live(sc); const count = rowsIn(sc, sheet);
    const r = restore(sc, 'B1');
    same('★★★★★★ ' + label + '：還原之後，生效的資料和執行之前相同', [ran.ok, JSON.stringify(mid) !== JSON.stringify(before), r.res && r.res.ok, live(sc).filter((x, i) => x !== before[i])], [true, true, true, []]);
    check('★★★★★ ' + label + '：比較結果全部相同；沒有刪行', r.res && /^比較｜和執行之前逐項比較 \d+ 項：全部相同$/.test(r.res.rows[0].lines[0]) && rowsIn(sc, sheet) === count, r.res && r.res.rows[0]);
  });
  const sc = scene();
  const first = sc.run(sc.batch([U('假乙', '全部', D[1]), PRE('假乙', D[0])], 'B1')) && sc.run(sc.batch(['還原批次｜內容=B1'], 'R1'));
  same('★★★★★★ 第一步只列出影響，不改動', [first.rows[0].statusText, sc.state().unavailable.length], ['等候確認', 1]);
  same('★★★★★★ 逐項白話列出，由最後一行起', first.rows[0].lines, ['會還原｜第 2 行｜預先安排｜1 月 4 日「領詩」 假乙 → 假甲', '會還原｜第 1 行｜不能服侍－加入｜假乙 1 月 11 日 生效 → 取消這項新增']);
  const status = sc.gas.readSheet_(S.UNAVAILABLE)[0];
  restore(sc, 'B1');
  same('★★★★★★ 不能服侍改為取消', [status[C.UNAVAILABLE.STATUS], sc.gas.readSheet_(S.UNAVAILABLE)[0][C.UNAVAILABLE.STATUS]], ['ACTIVE', 'CANCELLED']);
}

console.log('\n=== FD2 之後已被改過 ===');
{
  const sc = scene({ noVersion: true });
  sc.run(sc.batch([PRE('假乙', D[0]), PRE('假乙', D[2]), '詩班獻詩｜日期=' + D[1]], 'B1'));
  sc.gas.apiSavePreAssignments(Q, [{ serviceDate: D[0], postId: 'WORSHIP', slotIndex: 1, personId: 'P9703', freeText: '' }]);
  const r = restore(sc, 'B1');
  const now = sc.state().preAssign;
  same('★★★★★★ 改過的一項不還原，其他照做', [r.res.ok, now[D[0] + '|WORSHIP|1'].personId, !!now[D[2] + '|WORSHIP|1'] && !!now[D[2] + '|WORSHIP|1'].personId, sc.state().choir[D[1]]], [true, 'P9703', false, false]);
  check('★★★★★★ 寫明現時的值', r.res.rows[0].lines.indexOf('不會還原｜第 1 行｜預先安排｜假乙｜之後已被改過，現時是：1 月 4 日「領詩」 假丙') !== -1, r.res.rows[0].lines);
  check('★★★★★★ 比較結果寫明哪一行不同', /3 項：1 項不同（第 1 行）/.test(r.res.rows[0].lines[0]) && /有 1 行沒有還原/.test(r.res.rows[0].reason), r.res.rows[0]);

  const two = scene({ noVersion: true });
  two.run(two.batch([U('假乙', '全部', D[1]) , U('假丁', '全部', D[1])], 'B1'));
  two.gas.apiSaveUnavailableGrid({ quarterId: Q, changes: [{ personId: 'P9702', add: [], remove: [D[1]], posts: [] }] });
  const t = restore(two, 'B1');
  same('★★★★★ 新增的已經有人取消 ⇒ 當作已還原，不算不同', [t.res.ok, /全部相同/.test(t.res.rows[0].lines[0])], [true, true]);

  const all = scene({ noVersion: true });
  all.run(all.batch([PRE('假乙', D[0])], 'B1'));
  all.gas.apiSavePreAssignments(Q, [{ serviceDate: D[0], postId: 'WORSHIP', slotIndex: 1, personId: 'P9703', freeText: '' }]);
  const none = all.plan(all.batch(['還原批次｜內容=B1'], 'R9')).rows[0];
  check('★★★★★★ 全部都不可以還原 ⇒ 不合格，列出原因', none.status === 'BAD' && /沒有可以還原的資料/.test(none.reason) && none.lines.length === 1, none);

  const race = scene({ noVersion: true });
  race.run(race.batch([PRE('假乙', D[0])], 'B1'));
  const f1 = race.run(race.batch(['還原批次｜內容=B1'], 'R1'));
  race.gas.apiSavePreAssignments(Q, [{ serviceDate: D[1], postId: 'WORSHIP', slotIndex: 1, personId: 'P9703', freeText: '' }]);
  check('★★★★★★ 取得確認碼之後資料有改變 ⇒ 確認碼失效', /確認碼已經失效/.test(race.plan(race.batch(['還原批次｜內容=確認碼 ' + codeOf(f1)], 'R2')).rows[0].reason));
}

console.log('\n=== FD3 次序 ===');
{
  const sc = scene({ noVersion: true });
  const v0 = live(sc);
  sc.run(sc.batch([PRE('假乙', D[0]), '名單－移除｜姓名=假乙｜崗位=主席'], 'B1'));
  const v1 = live(sc);
  sc.run(sc.batch([PRE('假丙', D[0])], 'B2'));
  const blocked = restore(sc, 'B1');
  same('★★★★★★ 先還原較早的一批：被後一批改過的不還原', [blocked.res.ok, sc.state().preAssign[D[0] + '|WORSHIP|1'].personId], [true, 'P9703']);
  const s2 = scene({ noVersion: true });
  s2.run(s2.batch([PRE('假乙', D[0]), '名單－移除｜姓名=假乙｜崗位=主席'], 'B1'));
  s2.run(s2.batch([PRE('假丙', D[0])], 'B2'));
  restore(s2, 'B2');
  same('★★★★★★ 由後至前還原：第一批之後的樣子', live(s2), v1);
  restore(s2, 'B1');
  same('★★★★★★ 再還原第一批：全部相同', live(s2), v0);
  const again = s2.plan(s2.batch(['還原批次｜內容=B1'], 'Z1')).rows[0];
  same('★★★★★ 已還原的再還原 ⇒ 不用改', [again.status, /已經是執行之前的樣子/.test(again.reason)], ['SAME', true]);
  const undo = restore(s2, 'R' + n);
  same('★★★★ 還原「還原」：回到第一批執行之後', [undo.res && undo.res.ok, live(s2)], [true, v1]);
  // 同一批內兩行改同一份紀錄：倒序才會回到最初
  const L = C.CHAT_COMMAND_LOG;
  const s3 = scene({ noVersion: true });
  s3.run(s3.batch([PRE('假乙', D[0])], 'B1')); s3.run(s3.batch([PRE('假丙', D[0])], 'B2'));
  const sh = s3.ss.getSheetByName(S.CHAT_COMMAND_LOG); const head = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
  sh.getRange(4, head.indexOf(L.BATCH_ID) + 1).setValue('B1'); sh.getRange(4, head.indexOf(L.LINE_NO) + 1).setValue(2);
  const chain = restore(s3, 'B1');
  same('★★★★★★ 由最後一行起倒序還原', [chain.res.ok, s3.state().preAssign[D[0] + '|WORSHIP|1'].personId], [true, 'P9701']);
}

console.log('\n=== FD4 職事表 ===');
{
  const sc = scene();
  const grid = sc.sheetText('Roster_2099T1_v1');
  sc.run(sc.batch([E('假丙', '主席', D[1], '假甲'), E('假丙', '報告', D[1], '假丁'), E('假甲', '司事', D[3])], 'B1'));
  const changed = sc.sheetText('Roster_2099T1_v1') !== grid;
  const r = restore(sc, 'B1');
  same('★★★★★★ 未儲存：格的內容完全回復（包括「未能安排」）', [changed, r.res.ok, sc.sheetText('Roster_2099T1_v1') === grid], [true, true, true]);
  check('★★★★★ 逐格寫明', r.first.rows[0].lines.indexOf('會還原｜第 1 行｜改職事表｜1 月 11 日「主席」 假丙 → 假甲') !== -1, r.first.rows[0].lines);

  const s2 = scene();
  s2.run(s2.batch([E('假丙', '主席', D[1], '假甲'), E('假丙', '報告', D[1], '假丁')], 'B1'));
  s2.put(D[1], 'CHAIR#1', '假乙');
  const p2 = restore(s2, 'B1');
  same('★★★★★★ 之後有人在試算表改過 ⇒ 那一格不還原', [s2.cell(D[1], 'CHAIR#1'), s2.cell(D[1], 'ANNOUNCE#1')], ['假乙', '假丁']);
  check('★★★★★ 寫明現時是誰', p2.res.rows[0].lines.some((l) => /不會還原｜第 1 行.*現時是：1 月 11 日「主席」 假乙/.test(l)), p2.res.rows[0].lines);

  const s3 = scene();
  s3.run(s3.batch([E('假丙', '主席', D[1], '假甲'), E('假丙', '報告', D[1], '假丁'), '儲存', ], 'B1'));
  const p3 = s3.plan(s3.batch(['還原批次｜內容=B1'], 'R1')).rows[0];
  check('★★★★★★ 已儲存成新一版 ⇒ 不還原、不刪版本，寫明用舊版本或整季重設', p3.status === 'BAD' && s3.gas.findLatestVersionNo_(Q) === 2
    && p3.lines.some((l) => /第 3 行｜儲存｜已生成或已儲存的版本不會刪除；請用「用舊版本作起點｜內容=第 1 版」或「整季重設」/.test(l)) && p3.lines.some((l) => /第 1 行.*已儲存成新一版/.test(l)), p3);
  const s4 = scene();
  s4.run(s4.batch([U('假庚', '全部', D[1]), E('假甲', '讀經', D[0]), '檢查我的改動'], 'B1'));
  s4.run(s4.batch(['檢查我的改動'], 'B2'));
  same('★★★★ 沒有改動過資料的批次 ⇒ 不合格', [s4.plan(s4.batch(['還原批次｜內容=B2'], 'R1')).rows[0].reason], ['批次 B2 沒有改動過任何資料']);
}

console.log('\n=== FD5 其他 ===');
{
  const sc = scene({ noVersion: true }); const L = C.CHAT_COMMAND_LOG;
  sc.run(sc.batch([PRE('假乙', D[0]), '暫時不做－加入｜姓名=假甲｜崗位=讀經｜日期=' + D[0] + '至' + D[3] + '｜內容=秘密原因丙'], 'B1'));
  const bad = (row, re) => { const x = sc.plan(sc.batch([row], 'Z1')).rows[0]; return x.status === 'BAD' && re.test(x.reason); };
  check('★★★★★ 沒有寫、沒有這一批、要自己一批', bad('還原批次', /沒有寫明還原哪一批/) && bad('還原批次｜內容=B77', /沒有執行過批次 B77；用過的批次編號：B1/)
    && /自己一批/.test(sc.plan(sc.batch(['還原批次｜內容=B1', '詩班獻詩｜日期=' + D[0]], 'Z1')).rows[0].reason));
  const first = sc.run(sc.batch(['還原批次｜內容=b1'], 'R1'));
  check('★★★★★★ 小寫都認得；不寫出原因、人員編號、紀錄編號', first.rows[0].statusText === '等候確認' && !/秘密原因|P97\d\d|EXCL-/.test(JSON.stringify(first)), first.rows[0]);
  const sh = sc.ss.getSheetByName(S.CHAT_COMMAND_LOG); const head = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
  const at = (k) => head.indexOf(k) + 1;
  const was = sh.getRange(3, at(L.BEFORE)).getValue();
  sh.getRange(3, at(L.BEFORE)).setValue(JSON.stringify(JSON.parse(was).map((x) => ({ sheet: x.sheet, key: x.key, before: x.before }))));
  const old = sc.plan(sc.batch(['還原批次｜內容=B1'], 'Z1')).rows[0];
  check('★★★★★★ 第 123 輪的紀錄（沒有改動之後的值）⇒ 那一行不還原', old.lines.some((l) => /第 1 行.*沒有記錄改動之後的值，不可以自動還原/.test(l)) && old.status === 'READY', old);
  const part = restore(sc, 'B1').res.rows[0];
  check('★★★★★★ 沒有紀錄可以比較的行要另外寫明，不可以只寫全部相同', /全部相同；另有 1 行沒有比較$/.test(part.lines[0]), part);
  sh.getRange(3, at(L.BEFORE)).setValue('（太長，沒有記錄，不可以自動還原）');
  check('★★★★★ 太長沒有記錄', sc.plan(sc.batch(['還原批次｜內容=B1'], 'Z1')).rows[0].lines.some((l) => /第 1 行.*太多，沒有記錄/.test(l)));
  sh.getRange(3, at(L.BEFORE)).setValue(''); sh.getRange(3, at(L.STATUS)).setValue('執行中');
  check('★★★★★ 執行時中斷', sc.plan(sc.batch(['還原批次｜內容=B1'], 'Z1')).rows[0].lines.some((l) => /第 1 行.*執行時中斷，沒有紀錄/.test(l)));
}

console.log('\n=== FD6 畫面 ===');
(async () => {
  const sc = scene({ extraFiles: ALL_GS });
  const before = live(sc);
  sc.run(sc.batch([PRE('假乙', D[0])], 'B1'));
  sc.run(sc.batch(['檢查我的改動'], 'B2'));
  const e = makeUi(sc);
  e.q('openChatCommand()');
  await e.press('最近的批次');
  check('★★★★★★ 列出最近的批次，最新在前；沒有改動資料的沒有〔還原〕', e.body().indexOf('B2｜') !== -1 && e.body().indexOf('B2｜') < e.body().indexOf('B1｜') && /B2｜[^\n]*沒有可以還原的資料/.test(e.body()) && e.buttons().filter((b) => b.textContent === '還原').length === 1, e.body());
  await e.press('還原');
  check('★★★★★★ 確認窗列出影響，未有寫入', /還原批次 B1：1 項資料回復執行之前的值/.test(e.body()) && !/確認碼/.test(e.body()) && /1 月 4 日「領詩」 假乙 → 假甲/.test(e.body()) && sc.state().preAssign[D[0] + '|WORSHIP|1'].personId === 'P9702', e.body());
  await e.press('還原');
  same('★★★★★★ 確認之後還原；資料和執行之前相同', [e.title(), live(sc)], ['指令已經執行', before]);
  check('★★★★★ 結果寫明全部相同', /・比較｜和執行之前逐項比較 1 項：全部相同/.test(e.body()), e.body());
  const L = C.CHAT_COMMAND_LOG; const last = sc.log().pop();
  same('★★★★★ 紀錄有一行，用自動編號', [last[L.BATCH_ID], last[L.ACTION], last[L.STATUS]], ['B1-還原1', '還原批次', '已執行']);
  const list = sc.gas.apiListChatBatches(Q).batches.filter((b) => b.id === 'B1')[0];
  check('★★★★★ 已還原的寫明，沒有〔還原〕', list.canRestore === false && /還原$/.test(list.note), list);
  const g = sc.gas;
  sc.run(sc.batch([PRE('假乙', D[1])], 'B3'));
  const text = sc.batch(['還原批次｜內容=B3'], 'Z1');
  const sneaky = g.apiChatCommandExecute(Q, text, g.apiChatCommandPlan(Q, text).fingerprint, { confirmedOnScreen: true });
  same('★★★★★★ 貼上指令不可以自己略過確認碼', sneaky.rows[0].statusText, '等候確認');
  const p = g.apiChatRestorePlan(Q, 'B3');
  g.apiSavePreAssignments(Q, [{ serviceDate: D[1], postId: 'WORSHIP', slotIndex: 1, personId: 'P9703', freeText: '' }]);
  same('★★★★★★ 看過影響之後資料有改變 ⇒ 不執行', g.apiChatRestoreExecute(Q, 'B3', p.fingerprint).executed, false);
  const bad = g.apiChatRestorePlan(Q, 'B3');
  check('★★★★ 不可以還原時寫明', bad.rows[0].status === 'BAD' && /之後已被改過/.test(bad.rows[0].lines[0]), bad.rows[0]);

  finished = true;
  console.log(fail === 0 ? '\n全部通過' : `\n${fail} 項失敗`);
  process.exitCode = fail === 0 ? 0 : 1;
})();
