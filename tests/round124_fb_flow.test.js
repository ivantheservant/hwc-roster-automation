// 第一百二十四輪批次 FB 組：〔貼上指令〕檢查、調整、接受、放棄、儲存、用舊版本作起點、整季重設。
// 執行方式：node tests/round124_fb_flow.test.js
//
//   FB1 檢查：和〔檢查我的改動〕相同，不改動任何資料
//   FB2 調整、接受（全部／部分）、放棄；⚠️ 和按鈕相同
//   FB3 儲存：⚠️ 和按鈕相同；一定遵守未放行、名字未決定 ⇒ 不儲存；已保留 ⇒ 可以儲存
//   FB4 同一批的次序；前面不合格 ⇒ 不儲存；前面失敗 ⇒ 停止
//   FB5 兩步確認：第一次不改動；確認碼不對、過期、用過、資料有變 ⇒ 不執行
//   FB6 用舊版本作起點、整季重設：⚠️ 和按鈕相同；受保護的季度
//   FB7 畫面、紀錄、現況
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
const E = (name, post, date, was) => '改職事表｜姓名=' + name + '｜崗位=' + post + '｜日期=' + date + (was ? '｜原本=' + was : '');
let batchNo = 0;
const run = (sc, rows, id) => sc.run(sc.batch(rows, id || 'T' + (++batchNo)));
const plan = (sc, rows) => sc.plan(sc.batch(rows, 'P' + (++batchNo)));
const st = (r) => r.rows.map((x) => x.statusText || x.status);
const dump = (sc) => sc.ss.getSheets().map((s) => s.getName()).filter((n) => n !== 'ChatCommandLog').sort().map((n) => [n, sc.sheetText(n)]);
const latest = (sc) => sc.gas.findLatestVersionNo_(Q);
const A = buildChatRosterScene({ noVersion: true }).C.ROSTER_ASSIGNMENTS;
const versionRows = (sc, v) => sc.rows(v).map((r) => [sc.gas.toDateString_(r[A.SERVICE_DATE], sc.TZ), r[A.POST_ID], r[A.SLOT_INDEX], r[A.PERSON_ID], r[A.PERSON_NAME_SNAPSHOT], r[A.ASSIGN_SOURCE], r[A.RULE_FLAGS]]);
const versionMeta = (sc) => sc.gas.listQuarterVersionChoices_(Q, sc.TZ).map((v) => [v.versionNo, v.sourceText]);
// 1 月 11 日主席改為假己（不在名單，一定遵守）；1 月 11 日讀經改為假戊（1 月 18 日亦是假戊，連續兩週）
const dirty = (sc) => { sc.put(D[1], 'CHAIR#1', '假己'); sc.put(D[1], 'READ#1', '假戊'); };

console.log('\n=== FB1 檢查我的改動 ===');
{
  const sc = buildChatRosterScene(); dirty(sc);
  sc.put(D[2], 'ANNOUNCE#1', '陌生人');
  const before = dump(sc);
  const ui = sc.gas.apiCheckMyChanges(Q);
  const r = run(sc, ['檢查我的改動']);
  check('★★★★★★ 已執行，並列出改動', r.ok && r.rows[0].statusText === '已執行' && /^改了 3 格/.test(r.rows[0].reason), r.rows[0]);
  same('★★★★★★ 不改動任何工作表（紀錄除外）', dump(sc).filter((x) => x[0] !== 'AuditLog'), before.filter((x) => x[0] !== 'AuditLog'));
  const L = r.rows[0].lines;
  same('★★★★★★ 改動逐格列出，和〔檢查我的改動〕相同', L.filter((x) => /^改動｜/.test(x)), ui.changes.map((c) => '改動｜' + sc.gas.chatFlowCellName_(c) + '｜' + c.fromName + ' → ' + c.toName));
  check('★★★★★★ 違反規則的格分級別', L.some((x) => /^一定遵守｜1 月 11 日「主席」假己：不在這個崗位的名單上｜未處理/.test(x)) && L.some((x) => /^除非人手不足，否則遵守｜1 月 18 日「讀經」假戊：.*｜未處理/.test(x)), L);
  check('★★★★★ 名單上找不到的名字、未有人的格', L.some((x) => x === '名單上找不到的名字｜1 月 18 日「報告」「陌生人」｜未處理') && L.some((x) => x === '未有人｜1 月 25 日「司事」第 3 位'), L);
  const clean = run(buildChatRosterScene(), ['檢查我的改動']).rows[0];
  check('★★★★ 沒有改過', /^沒有改過任何一格/.test(clean.reason), clean);
}

console.log('\n=== FB2 調整、接受、放棄 ===');
{
  const ui = buildChatRosterScene(); const sc = buildChatRosterScene(); dirty(ui); dirty(sc);
  const uiRes = ui.gas.apiBuildSuggestion(Q, '', []);
  const r = run(sc, ['請系統幫我調整']);
  check('★★★★★★ 已執行', r.ok && r.rows[0].statusText === '已執行', r);
  same('★★★★★★ 建議表和〔請系統幫我調整〕相同', sc.sheetText(uiRes.sheetName), ui.sheetText(uiRes.sheetName));
  check('★★★★★★ 逐格列出原本、現時、系統建議及原因', r.rows[0].lines.some((x) => /^系統建議｜1 月 11 日「主席」｜原本=假甲｜現時=假己｜系統建議=假[甲乙丙丁戊]｜.+/.test(x)), r.rows[0].lines);
  same('★★★★★ 正式職事表沒有改動', [sc.cell(D[1], 'CHAIR#1'), latest(sc)], ['假己', 1]);
  const all = run(sc, ['接受調整｜內容=全部']);
  const uiAcc = ui.gas.apiAcceptSuggestion(Q);
  check('★★★★★★ 接受全部 ⇒ 儲存成新一版', all.ok && /儲存成第 2 版/.test(all.rows[0].reason) && uiAcc.versionNo === 2, all.rows[0]);
  same('★★★★★★ 接受之後的版本和按鈕相同', [versionRows(sc, 2), versionMeta(sc)], [versionRows(ui, 2), versionMeta(ui)]);
  same('★★★★★★ 接受之後的職事表和按鈕相同', sc.sheetText('Roster_2099T1_v2'), ui.sheetText('Roster_2099T1_v2'));
  check('★★★★★ 列出和上一版相比有變動的人', /^和第 1 版相比有變動的人｜.*假甲/.test(all.rows[0].lines[0]) && !/未能安排|未填/.test(all.rows[0].lines[0]), all.rows[0].lines);
  same('★★★★★ 建議表已清除', sc.gas.apiGetSuggestionState(Q).hasSuggestion, false);

  // 部分接受
  const some = buildChatRosterScene(); dirty(some);
  run(some, ['請系統幫我調整']);
  const cells = some.gas.readChatSuggestionCells_(some.gas.buildFineTuneContext_(Q, 1)).filter((c) => c.system);
  check('（準備）系統建議多過一格', cells.length >= 2 && cells.some((c) => c.postId === 'CHAIR'), cells);
  const none = plan(some, ['接受調整｜內容=' + D[2] + ' 領詩']).rows[0];
  check('★★★★★★ 列出的格沒有建議 ⇒ 不合格，寫明哪些有', none.status === 'BAD' && /沒有系統建議的改動；有建議的格：.*「主席」/.test(none.reason), none);
  const hard = plan(some, ['接受調整｜內容=' + cells.filter((c) => c.postId !== 'CHAIR').map((c) => c.serviceDate + ' ' + c.postNameTC + (c.slotIndex > 1 ? ' ' + c.slotIndex : '')).join('、')]).rows[0];
  check('★★★★★★ 不接受的格仍然違反「一定遵守」⇒ 不可以接受', hard.status === 'BAD' && /不可以接受/.test(hard.reason) && hard.lines.some((x) => /主席/.test(x)), hard);
  const part = run(some, ['接受調整｜內容=' + D[1] + ' 主席']);
  const chair = cells.filter((c) => c.postId === 'CHAIR')[0];
  const others = cells.filter((c) => c !== chair);
  check('★★★★★★ 只接受列出的格', part.ok && some.getCell(2, D[1], 'CHAIR#1') === chair.to && others.every((c) => some.getCell(2, c.serviceDate, c.postId + '#' + c.slotIndex) === c.now), [part.rows[0], others]);
  check('★★★★★ 版本來源只算接受了的格', /系統 1/.test(some.gas.readSheet_(some.S.ROSTER_VERSIONS).pop()[some.C.ROSTER_VERSIONS.NOTES]), some.gas.readSheet_(some.S.ROSTER_VERSIONS).pop());
  const bad = (content, re) => { const x = plan(some, ['接受調整' + (content ? '｜內容=' + content : '')]).rows[0]; return x.status === 'BAD' && re.test(x.reason); };
  check('★★★★ 沒有寫、看不懂、沒有建議表', bad('', /沒有寫明接受哪些格/) && bad('主席', /每一格都要寫主日和崗位/) && bad(D[1] + ' 不存在', /沒有「不存在」這個崗位/) && bad('全部', /沒有建議表/));

  // 兩張表都改過 ⇒ 不代為選擇
  const both = buildChatRosterScene(); dirty(both);
  run(both, ['請系統幫我調整']);
  both.put(D[3], 'CHAIR#1', '假丙');
  const sug = both.ss.getSheetByName('Roster_2099T1_v1_建議') || both.ss.getSheetByName(both.gas.buildSuggestionSheetName_(Q, 1));
  const keyRow = both.gas.findGridKeyRowByScan_(sug, sug.getLastRow(), sug.getLastColumn());
  sug.getRange(keyRow + 1, 4).setValue('假乙');
  const choice = run(both, ['請系統幫我調整', '檢查我的改動']);
  same('★★★★★★ 建議表和職事表都改過 ⇒ 失敗，之後的不執行', [choice.ok, st(choice)], [false, ['失敗', '未執行']]);
  check('★★★★★ 寫明要先接受或放棄', /先寫「接受調整｜內容=全部」或「放棄調整」/.test(choice.rows[0].reason), choice.rows[0]);

  const zero = buildChatRosterScene(); zero.put(D[0], 'READ#1', '假丁'); zero.put(D[3], 'USHER#3', '假甲');
  zero.gas.apiSaveAndConfirmExecute(Q, { decisions: [], confirmedRequestRows: [] });
  const nothing = run(zero, ['請系統幫我調整']);
  check('★★★★★ 沒有東西可以調整 ⇒ 照實寫明', nothing.ok && /所以沒有建立建議表/.test(nothing.rows[0].reason), nothing.rows[0]);
}

console.log('\n=== FB3 儲存 ===');
{
  const ui = buildChatRosterScene(); const sc = buildChatRosterScene();
  ui.put(D[1], 'CHAIR#1', '假丙'); ui.put(D[1], 'ANNOUNCE#1', '假丙'); sc.put(D[1], 'CHAIR#1', '假丙'); sc.put(D[1], 'ANNOUNCE#1', '假丙');
  ui.gas.apiSaveAndConfirmExecute(Q, { decisions: [], cellDecisions: [], confirmedRequestRows: [] });
  let published = 0; sc.gas.tryPublishPublicRoster_ = () => { published++; return { failed: false, message: '' }; };
  const r = run(sc, ['儲存']);
  check('★★★★★★ 儲存成新一版', r.ok && /^已儲存成第 2 版（改動 2 格）$/.test(r.rows[0].reason), r.rows[0]);
  same('★★★★★★ 新一版和按鈕相同', [versionRows(sc, 2), versionMeta(sc), sc.sheetText('Roster_2099T1_v2'), sc.sheetText('Roster_2099T1_v1')], [versionRows(ui, 2), versionMeta(ui), ui.sheetText('Roster_2099T1_v2'), ui.sheetText('Roster_2099T1_v1')]);
  same('★★★★★★ 有變動的人、逐格改動', r.rows[0].lines, ['和第 1 版相比有變動的人｜假丁、假丙、假甲', '改動｜1 月 11 日「主席」｜假甲 → 假丙', '改動｜1 月 11 日「報告」｜假丁 → 假丙']);
  same('★★★★★ 公開連結一併更新', published, 1);
  const L = sc.C.CHAT_COMMAND_LOG;
  same('★★★★★ 紀錄新一版的編號', JSON.parse(sc.log()[0][L.ADDED]), [{ sheet: sc.S.ROSTER_VERSIONS, key: Q + '|2' }]);
  const again = run(sc, ['儲存']);
  check('★★★★★ 沒有改動 ⇒ 不建立新一版', again.ok && again.rows[0].statusText === '不用改' && /沒有改動需要儲存，沒有建立新版本/.test(again.rows[0].reason) && latest(sc) === 2, again.rows[0]);

  const hard = buildChatRosterScene(); dirty(hard);
  const p = plan(hard, ['儲存']).rows[0];
  check('★★★★★★ 有違反「一定遵守」而未放行 ⇒ 不儲存，列出原因', p.status === 'BAD' && /有 1 格違反「一定遵守」的規則/.test(p.reason) && p.lines.length === 1 && /1 月 11 日「主席」假己：不在這個崗位的名單上/.test(p.lines[0]), p);
  hard.gas.apiSetCellDecisions(Q, [{ serviceDate: D[1], postId: 'CHAIR', slotIndex: 1, kind: 'KEEP', cellText: '假己', ruleId: 'HARD_ELIGIBILITY', checked: true }]);
  const kept = run(hard, ['儲存']);
  check('★★★★★★ 同工在介面選擇了保留 ⇒ 可以儲存（沿用介面的決定）', kept.ok && latest(hard) === 2, kept);
  const who = buildChatRosterScene(); who.put(D[1], 'CHAIR#1', '陌生人');
  const name = plan(who, ['儲存']).rows[0];
  check('★★★★★★ 名單上找不到而未決定 ⇒ 不儲存', name.status === 'BAD' && /有 1 個名字在名單上找不到/.test(name.reason), name);
  check('★★★★★★ 不可以經指令放行', /不可以經指令放行/.test(plan(hard, ['儲存｜內容=照樣儲存']).rows[0].reason));
  const late = plan(buildChatRosterScene(), ['不能服侍－加入｜姓名=假甲｜崗位=全部｜日期=' + D[1], '儲存']);
  same('★★★★★★ 同一批登記了不能服侍，令現時的安排違反規則 ⇒ 不儲存', st(late), ['READY', 'BAD']);
  const none = buildChatRosterScene({ noVersion: true });
  check('★★★★ 未有版本 ⇒ 不合格', ['檢查我的改動', '請系統幫我調整', '接受調整｜內容=全部', '儲存', '放棄調整', '用舊版本作起點｜內容=第 0 版'].every((x) => /未有職事表/.test(plan(none, [x]).rows[0].reason)));
}

console.log('\n=== FB4 同一批的次序 ===');
{
  const sc = buildChatRosterScene();
  const r = run(sc, [E('假丙', '主席', D[1], '假甲'), E('假丙', '報告', D[1], '假丁'), '檢查我的改動', '儲存']);
  same('★★★★★★ 改職事表 → 檢查 → 儲存，依次執行', [r.ok, st(r), latest(sc), sc.getCell(2, D[1], 'CHAIR#1')], [true, Array(4).fill('已執行'), 2, '假丙']);
  check('★★★★★★ 檢查看得到同一批的改動', /^改了 2 格/.test(r.rows[2].reason), r.rows[2]);
  const bad = plan(buildChatRosterScene(), [E('假丙', '主席', D[1], '假甲'), E('假己', '主席', D[2], '假丙'), '檢查我的改動', '儲存']);
  same('★★★★★★ 前面有一行不合格 ⇒ 不儲存，其他照做', st(bad), ['READY', 'BAD', 'READY', 'BAD']);
  check('★★★★★★ 寫明是哪一行', /前面有指令不合格或有矛盾（第 2 行），所以不會儲存/.test(bad.rows[3].reason), bad.rows[3]);
  const conflict = plan(buildChatRosterScene(), [E('假丙', '主席', D[1]), E('假乙', '主席', D[1]), '儲存']);
  same('★★★★★★ 前面有矛盾 ⇒ 不儲存', st(conflict), ['CONFLICT', 'CONFLICT', 'BAD']);
  const x = buildChatRosterScene();
  const broken = x.plan(x.batch(['儲存'], 'B8') + '\n#指令｜B9｜2099T1\n1｜檢查我的改動');
  check('★★★★★ 另一批讀不完整 ⇒ 不儲存', broken.rows[0].status === 'BAD' && /前面有指令不合格/.test(broken.rows[0].reason), broken.rows);
  const order = plan(x, ['儲存', E('假丙', '主席', D[1], '假甲')]);
  check('★★★★★★ 改職事表寫在儲存之後 ⇒ 不儲存（不可以儲存了才改）', order.rows[0].status === 'BAD' && /要寫在「儲存」之前（第 2 行寫在後面）/.test(order.rows[0].reason), order.rows);
  same('★★★★★ 調整之後要先看過建議', st(plan(x, ['請系統幫我調整', '接受調整｜內容=全部'])), ['READY', 'BAD']);
  same('★★★★★ 調整之後不可以直接儲存', st(plan(x, ['請系統幫我調整', '儲存'])), ['READY', 'BAD']);
  dirty(x); run(x, ['請系統幫我調整']);
  same('★★★★★ 同一批改了職事表 ⇒ 不可以接受舊的建議', st(plan(x, [E('假丁', '讀經', D[0]), '接受調整｜內容=全部'])), ['READY', 'BAD']);
  same('★★★★★★ 已有舊的建議表，同一批再調整 ⇒ 不可以立即接受新的建議', st(plan(x, ['請系統幫我調整', '接受調整｜內容=全部'])), ['READY', 'BAD']);
  same('★★★★ 接受之後不用再儲存', st(plan(x, ['接受調整｜內容=全部', '儲存'])), ['READY', 'SAME']);

  const boom = buildChatRosterScene();
  boom.gas.writeChatRosterCells_ = () => ({ ok: false, message: '假錯誤' });
  const stopped = run(boom, [E('假丙', '主席', D[1], '假甲'), '儲存']);
  same('★★★★★★ 改職事表失敗 ⇒ 不儲存', [stopped.ok, st(stopped), latest(boom)], [false, ['失敗', '未執行'], 1]);
}

console.log('\n=== FB5 兩步確認 ===');
const codeOf = (r) => (/確認碼是 (\d{4})/.exec(r.rows[0].reason) || [])[1];
{
  const sc = buildChatRosterScene(); dirty(sc); run(sc, ['請系統幫我調整']);
  const before = dump(sc);
  const first = run(sc, ['放棄調整']);
  const code = codeOf(first);
  same('★★★★★★ 第一次：等候確認，有 4 位確認碼', [first.ok, st(first), /^\d{4}$/.test(code)], [true, ['等候確認'], true]);
  same('★★★★★★ 第一次不改動任何資料', dump(sc).filter((x) => x[0] !== 'AuditLog'), before.filter((x) => x[0] !== 'AuditLog'));
  check('★★★★★ 列出影響', first.rows[0].lines.some((x) => /會放棄$/.test(x)) && /甚麼都沒有改動/.test(first.message), first);
  const second = (c) => plan(sc, ['放棄調整｜內容=確認碼 ' + c]).rows[0];
  const wrong = String((Number(code) - 1000 + 1) % 9000 + 1000);
  check('★★★★★★ 確認碼不對 ⇒ 不執行', second(wrong).status === 'BAD' && /確認碼不對/.test(second(wrong).reason));
  check('★★★★★ 全形數字、沒有空格都認得', second('１２３４').status === 'BAD' && plan(sc, ['放棄調整｜內容=確認碼' + code]).rows[0].status === 'READY');
  check('★★★★★★ 確認碼只限同一個動作', /沒有等候確認/.test(plan(sc, ['整季重設｜內容=確認碼 ' + code]).rows[0].reason));
  const key = Object.keys(sc.cache).filter((k) => /^chat_confirm_/.test(k))[0]; const saved = sc.cache[key];
  sc.cache[key] = JSON.stringify(Object.assign(JSON.parse(saved), { expiresAt: Date.now() - 1 }));
  check('★★★★★★ 過了 30 分鐘 ⇒ 不執行', second(code).status === 'BAD' && /30 分鐘/.test(second(code).reason));
  const left = JSON.parse(saved).expiresAt - Date.now();
  check('★★★★★ 有效期是 30 分鐘', left > 29 * 60000 && left <= 30 * 60000, left);
  sc.cache[key] = saved;
  sc.put(D[3], 'CHAIR#1', '假丙');
  check('★★★★★★ 資料有改變 ⇒ 確認碼失效', second(code).status === 'BAD' && /資料有改變，確認碼已經失效/.test(second(code).reason), second(code));
  sc.put(D[3], 'CHAIR#1', '假甲');
  same('（回復之後照樣有效）', second(code).status, 'READY');
  sc.gas.apiSaveUnavailableGrid({ quarterId: Q, changes: [{ personId: 'P9702', add: [D[2]], remove: [], posts: [] }] });
  check('★★★★★★ 其他資料（不能服侍）改變亦失效', /確認碼已經失效/.test(second(code).reason), second(code));
  const code2 = codeOf(run(sc, ['放棄調整']));
  const done = run(sc, ['放棄調整｜內容=確認碼 ' + code2]);
  same('★★★★★★ 第二次：執行', [done.ok, st(done), sc.gas.apiGetSuggestionState(Q).hasSuggestion, sc.cell(D[1], 'CHAIR#1')], [true, ['已執行'], false, '假己']);
  run(sc, ['請系統幫我調整']);
  check('★★★★★★ 用過的確認碼不可以再用', /沒有等候確認/.test(second(code2).reason), second(code2));
  check('★★★★★★ 要自己一批', plan(sc, ['檢查我的改動', '放棄調整']).rows[1].status === 'BAD' && /自己一批/.test(plan(sc, ['檢查我的改動', '放棄調整']).rows[1].reason));
  same('★★★★ 沒有建議表 ⇒ 不用改', plan(buildChatRosterScene(), ['放棄調整']).rows[0].status, 'SAME');
  check('★★★★ 看不懂的內容', /第一次不用寫內容/.test(plan(sc, ['放棄調整｜內容=是']).rows[0].reason) && /要寫成「內容=確認碼 1234」/.test(plan(sc, ['放棄調整｜內容=確認碼 12']).rows[0].reason));
}

console.log('\n=== FB6 用舊版本作起點、整季重設 ===');
{
  const make = () => { const s = buildChatRosterScene(); s.put(D[1], 'CHAIR#1', '假丙'); s.put(D[1], 'ANNOUNCE#1', '假丙');
    s.gas.apiSaveAndConfirmExecute(Q, { decisions: [], confirmedRequestRows: [] }); s.put(D[2], 'READ#1', '假丁'); return s; };
  const ui = make(); const sc = make();
  const bad = (content, re) => { const x = plan(sc, ['用舊版本作起點' + (content ? '｜內容=' + content : '')]).rows[0]; return x.status === 'BAD' && re.test(x.reason); };
  check('★★★★★ 沒有寫、最新一版、沒有這一版', bad('', /沒有寫明用哪一版/) && bad('第 2 版', /就是最新一版/) && bad('第 9 版', /沒有第 9 版/));
  const first = run(sc, ['用舊版本作起點｜內容=第 1 版']);
  check('★★★★★★ 列出會蓋過的未儲存改動，及會改動的格', first.rows[0].lines.indexOf('未儲存的改動，會被蓋過｜1 月 18 日「讀經」｜假戊 → 假丁') !== -1
    && first.rows[0].lines.indexOf('會改動｜1 月 11 日「主席」｜假丙 → 假甲') !== -1, first.rows[0]);
  same('★★★★★★ 第一次不改動', sc.cell(D[1], 'CHAIR#1'), '假丙');
  const done = run(sc, ['用舊版本作起點｜內容=確認碼 ' + codeOf(first)]);
  ui.gas.apiUseVersionAsStartPoint(Q, 1);
  same('★★★★★★ 第二次用第一次指定的版本；職事表和按鈕相同', [done.ok, sc.sheetText('Roster_2099T1_v2')], [true, ui.sheetText('Roster_2099T1_v2')]);
  run(sc, ['儲存']); ui.gas.apiSaveAndConfirmExecute(Q, { decisions: [], confirmedRequestRows: [] });
  same('★★★★★★ 之後儲存，來源和按鈕相同', [versionMeta(sc), versionRows(sc, 3)], [versionMeta(ui), versionRows(ui, 3)]);

  const add = (s) => s.gas.apiSaveUnavailableGrid({ quarterId: Q, changes: [{ personId: 'P9702', add: [D[2]], remove: [], posts: [] }] });
  add(sc); add(ui);
  const U = sc.C.UNAVAILABLE; const sh = sc.ss.getSheetByName(sc.S.UNAVAILABLE);
  const col = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0].indexOf(U.REASON) + 1;
  if (col > 0) sh.getRange(sh.getLastRow(), col).setValue('假私人原因');
  const r1 = run(sc, ['整季重設']);
  check('★★★★★★ 影響清單：版本數目、會保留的資料', st(r1)[0] === '等候確認' && r1.rows[0].lines.some((x) => /^會清除｜版本：4 個版本（第 0 版、第 1 版、第 2 版、第 3 版）$/.test(x)) && r1.rows[0].lines.some((x) => /^會保留｜不能服侍的日期 1 項/.test(x)), r1.rows[0]);
  check('★★★★★★ 清單沒有不能服侍的原因、沒有網址', !/假私人原因|https?:/.test(JSON.stringify(r1)), r1.rows[0].lines);
  same('★★★★★★ 第一次不改動', latest(sc), 3);
  sc.put(D[2], 'READ#1', '假庚');
  check('★★★★★★ 影響清單沒有不同，但職事表改了 ⇒ 確認碼失效', /確認碼已經失效/.test(plan(sc, ['整季重設｜內容=確認碼 ' + codeOf(r1)]).rows[0].reason));
  sc.put(D[2], 'READ#1', '假戊');
  const r2 = run(sc, ['整季重設｜內容=確認碼 ' + codeOf(r1)]);
  ui.gas.apiQuarterResetExecute(Q, '確認重設');
  same('★★★★★★ 第二次：已重設', [r2.ok, latest(sc), latest(ui)], [true, -1, -1]);
  // 時間不計（兩邊先後執行，秒數會不同）
  const names = (s) => dump(s).filter((x) => ['AuditLog', 'Unavailable'].indexOf(x[0]) === -1).map((x) => [x[0], x[1].replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, '')]);
  same('★★★★★★ 重設之後全部工作表和按鈕相同', names(sc).filter((x, i) => JSON.stringify(x) !== JSON.stringify(names(ui)[i])), []);
  same('★★★★★ 指令紀錄保留', sc.log().length > 0, true);
  same('★★★★★ 已經沒有東西要重設 ⇒ 不用改', plan(sc, ['整季重設']).rows[0].status, 'SAME');

  const locked = buildChatRosterScene({ config: { QUARTER_RESET_BLOCKED_QUARTERS: [Q, 'STR'] } });
  const l = plan(locked, ['整季重設']).rows[0];
  check('★★★★★★ 受保護的季度不可以重設', l.status === 'BAD' && /受保護/.test(l.reason), l);
}

console.log('\n=== FB7 紀錄、現況 ===');
{
  const sc = buildChatRosterScene(); dirty(sc);
  const text = sc.batch(['檢查我的改動'], 'B1');
  sc.run(text);
  const again = sc.gas.apiChatCommandPlan(Q, text);
  check('★★★★★ 重複貼上 ⇒ 看得到上次的明細', /\n一定遵守｜/.test(again.batches[0].repeated.rows[0].reply), again.batches[0].repeated);
  const lines = sc.gas.listChatBatchLines_(Object.assign({}, sc.state(), { executed: { B2: { id: 'B2', executedAt: 'x', rows: [{ no: 1, status: '等候確認', action: '放棄調整', reply: '第一行\n第二行' }] } } }));
  check('★★★★ 現況只寫回覆的第一行', lines[1] === 'B2 第 1 行｜等候確認｜放棄調整｜第一行', lines);
  check('★★★★ 回覆沒有人員編號', !/P97\d\d/.test(JSON.stringify(sc.gas.apiChatCommandPlan(Q, text))));
}

(async () => {
  const sc = buildChatRosterScene({ extraFiles: fs.readdirSync(path.join(__dirname, '..', 'src')).filter((f) => /\.gs$/.test(f)) }); dirty(sc);
  const e = makeUi(sc);
  e.q('openChatCommand()');
  e.paste(sc.batch([E('假丁', '讀經', D[0]), '檢查我的改動', '儲存'], 'U1'));
  await e.press('核對');
  check('★★★★★★ 畫面：不可以儲存的原因逐項列出', /不可以儲存：有 1 格違反/.test(e.body()) && /・一定遵守｜1 月 11 日「主席」假己/.test(e.body()), e.body());
  e.q("window.__reset = 0; resetMainFlowState = () => { window.__reset++; }; window.__load = 0; loadDashboard = async () => { window.__load++; dashboardStale_ = false; };");
  await e.press('執行 2 項');
  check('★★★★★★ 畫面：檢查結果逐項列出', e.title() === '指令已經執行' && /改了 3 格/.test(e.body()) && /・改動｜1 月 4 日「讀經」/.test(e.body()), e.body());
  await e.press('複製結果');
  check('★★★★★★ 複製給 AI 的文字亦有逐項明細', /U1 第 2 行｜已執行｜檢查我的改動｜改了 3 格/.test(e.copied[0]) && /\n　改動｜1 月 4 日「讀經」/.test(e.copied[0]), e.copied[0]);
  same('★★★★★★ 結果窗打開時，第 1 至 4 步已經在背景重新讀取', [e.q('window.__reset'), e.q('window.__load')], [1, 1]);
  await e.press('知道了');
  same('★★★★★ 已經更新 ⇒ 關閉時不再載入一次', [e.q('modalOpen'), e.q('window.__load')], [false, 1]);

  e.q('openChatCommand()');
  e.paste(sc.batch(['整季重設'], 'U2'));
  await e.press('核對');
  check('★★★★★★ 畫面：第一步在核對時已列出影響', /第一步，只取得確認碼，不會改動任何資料/.test(e.body()) && /・會清除｜/.test(e.body()), e.body());
  await e.press('執行 1 項');
  check('★★★★★★ 畫面：等候確認，寫明仍未執行', /仍未執行，甚麼都沒有改動/.test(e.body()) && /等候確認（1 項）/.test(e.body()) && /確認碼是 \d{4}/.test(e.body()), e.body());

  finished = true;
  console.log(fail === 0 ? '\n全部通過' : `\n${fail} 項失敗`);
  process.exitCode = fail === 0 ? 0 : 1;
})();
