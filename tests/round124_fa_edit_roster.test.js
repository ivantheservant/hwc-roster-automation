// 第一百二十四輪批次 FA 組：〔貼上指令〕改職事表。
// 執行方式：node tests/round124_fa_edit_roster.test.js
//
//   FA1 「原本」：相同、不同、空格的各種寫法、沒有寫；多個位置的崗位
//   FA2 姓名：清除、名單以外的名字（只限講員、翻譯、獻花）、同名
//   FA3 規則：一定遵守 ⇒ 不執行；除非人手不足／盡量 ⇒ 提示；只列出這批改動造成的問題
//   FA4 主席改了而報告沒有一併改
//   FA5 同一批的矛盾、對調、和名單一起改
//   FA6 ⚠️ 等同：指令寫入和人手在試算表改格，工作表、〔檢查我的改動〕、儲存之後的版本都相同
//   FA7 寫入前核對版本號及格的內容；紀錄；已正式發出
// 假 ID（P97xx）、假名、假季度。

const { buildChatRosterScene, D } = require('./helpers/chat_roster_scene.js');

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

const sc = buildChatRosterScene();
const g = sc.gas; const C = sc.C; const S = sc.S;
const state = sc.state();
const plan = (rows) => g.planChatCommands_(state, sc.batch(rows));
const E = (name, post, date, was, more) => '改職事表｜姓名=' + name + '｜崗位=' + post + '｜日期=' + date + (was === undefined ? '' : '｜原本=' + was) + (more || '');
const one = (...a) => plan([E(...a)]).rows[0];
const st = (r) => r.rows.map((x) => x.status);
const cells = (r) => r.payload.roster.cells.map((c) => [c.key, c.was, c.text]);

console.log('\n=== FA1 原本 ===');
{
  const ok = plan([E('假丙', '主席', D[1], '假甲')]);
  same('★★★★★★ 原本相同 ⇒ 可以執行，寫明由誰改為誰', [ok.rows[0].status, ok.rows[0].reason.split('。')[0]], ['READY', '1 月 11 日「主席」由假甲改為假丙']);
  same('★★★★★★ 要寫入的只有這一格', cells(ok), [[D[1] + '|CHAIR|1', '假甲', '假丙']]);
  const no = one('假丙', '主席', D[1], '假乙');
  check('★★★★★★ 原本不同 ⇒ 不執行，回覆現時是誰', no.status === 'BAD' && /現時是假甲/.test(no.reason), no);
  same('★★★★★ 原本寫英文名、別名都認得', [one('假丙', '主席', D[1], 'gap test').status, one('假丙', '主席', D[1], '阿甲').status], ['READY', 'READY']);
  same('★★★★★★ 空格的各種寫法', ['未填', '（未填）', '留空', '（留空）', '⚠ 未能安排', '⚠未能安排', '(未填)'].map((w) => one('假丁', '讀經', D[0], w).status), Array(7).fill('READY'));
  same('★★★★★ 介面的顯示標籤都當作空格', one('假乙', '獻花', D[2], '（待填）').status, 'READY');
  same('★★★★★★ 原本是空的，可以不寫「原本」', [one('假丁', '讀經', D[0]).status, one('假丁', '讀經', D[0]).reason], ['READY', '1 月 4 日「讀經」填上假丁']);
  const occupied = one('假丙', '主席', D[1], '未填');
  check('★★★★★★ 寫了空格但其實有人 ⇒ 不執行，回覆現時是誰', occupied.status === 'BAD' && /不是空的：1 月 11 日「主席」現時是假甲/.test(occupied.reason), occupied);
  const single = one('假丙', '主席', D[1]);
  check('★★★★★★ 只有一個位置、有人而沒有寫原本 ⇒ 照改，寫明由甲改為乙', single.status === 'READY' && /由假甲改為假丙/.test(single.reason), single);
  const multi = one('假甲', '司事', D[1]);
  check('★★★★★★ 多個位置、有人而沒有寫原本 ⇒ 不執行，列出現時的人', multi.status === 'BAD' && /現時是假戊、假庚、假丁.*請寫明「原本」/.test(multi.reason), multi);
  same('★★★★★★ 多個位置用原本找位置', cells(plan([E('假甲', '司事', D[1], '假庚')])), [[D[1] + '|USHER|2', '假庚', '假甲']]);
  same('★★★★★★ 補空位放在第一個空位', cells(plan([E('假甲', '司事', D[3])])), [[D[3] + '|USHER|3', '⚠ 未能安排', '假甲']]);
  check('★★★★★ 多個位置而找不到原本 ⇒ 不執行', /原本不是假甲：1 月 11 日「司事」現時是假戊、假庚、假丁/.test(one('假乙', '司事', D[1], '假甲').reason), one('假乙', '司事', D[1], '假甲'));
  check('★★★★★ 多個位置沒有空位而寫了空格', one('假甲', '司事', D[1], '未填').status === 'BAD' && /沒有空位/.test(one('假甲', '司事', D[1], '未填').reason));
  same('★★★★★ 已經是這個人 ⇒ 不用改（即使原本寫的是舊人）', [one('假甲', '主席', D[1]).status, one('假甲', '主席', D[1], '假乙').status, one('假庚', '司事', D[1]).status], ['SAME', 'SAME', 'SAME']);
  const bad = (row, re) => { const r = plan([row]).rows[0]; return r.status === 'BAD' && re.test(r.reason); };
  check('★★★★ 每個主日、每個崗位分開寫；要寫崗位、日期、姓名', bad(E('假甲', '主席、讀經', D[1]), /分開寫一行/) && bad(E('假甲', '主席', D[0] + '、' + D[1]), /分開寫一行/)
    && bad(E('假甲', '全部', D[1]), /分開寫一行/) && bad('改職事表｜崗位=主席｜日期=' + D[1], /沒有寫姓名/) && bad(E('假甲', '主席', '2099-01-12'), /不是主日/));
  const none = buildChatRosterScene({ noVersion: true });
  check('★★★★★★ 未有版本 ⇒ 不合格', /未有職事表/.test(none.plan(none.batch([E('假甲', '主席', D[1])])).rows[0].reason));
}

console.log('\n=== FA2 姓名 ===');
{
  const clear = plan([E('（留空）', '主席', D[1], '假甲')]);
  same('★★★★★★ 姓名=（留空） ⇒ 清除', [clear.rows[0].status, cells(clear)], ['READY', [[D[1] + '|CHAIR|1', '假甲', '']]]);
  same('★★★★ 本來沒有人 ⇒ 不用改', one('（留空）', '讀經', D[0]).status, 'SAME');
  same('★★★★★ 清除多個位置的一位要寫原本', [one('留空', '司事', D[1]).status, cells(plan([E('留空', '司事', D[1], '假丁')]))], ['BAD', [[D[1] + '|USHER|3', '假丁', '']]]);
  const guest = plan([E('客席乙', '講員', D[1])]);
  check('★★★★★★ 講員可以填名單以外的名字，並寫明', guest.rows[0].status === 'READY' && /人員名單上找不到「客席乙」；會照這個名字寫上/.test(guest.rows[0].reason), guest.rows[0]);
  same('★★★★★ 照文字寫入', cells(guest)[0][2], '客席乙');
  same('★★★★★ 獻花亦可以', one('某家庭', '獻花', D[2]).status, 'READY');
  check('★★★★★★ 其他崗位一定要在人員名單內', ['主席', '領詩', '司事'].every((p) => { const r = one('客席乙', p, D[3], p === '司事' ? '未填' : undefined); return r.status === 'BAD' && /人員名單上找不到「客席乙」/.test(r.reason); }));
  same('★★★★★ 原本是名單以外的人都對得上', one('假甲', '講員', D[0], '客席甲').status, 'READY');
  check('★★★★★★ 同名的人不可以當作名單以外的名字', one('假辛', '講員', D[1]).status === 'BAD' && /有 2 個人/.test(one('假辛', '講員', D[1]).reason));
  check('★★★★★★ 同名的人用英文名：職事表只寫中文名，分辨不到 ⇒ 不執行', one('Sun Two', '講員', D[1]).status === 'BAD' && /分辨不到是哪一位/.test(one('Sun Two', '講員', D[1]).reason), one('Sun Two', '講員', D[1]));
  check('★★★★ 身分不是一個人', /是身分，不是一個人/.test(one('堂委', '講員', D[1]).reason));
}

console.log('\n=== FA3 規則 ===');
{
  const hard = one('假己', '主席', D[1], '假甲');
  check('★★★★★★ 違反「一定遵守」⇒ 不執行，寫明規則，指向幹事介面', hard.status === 'BAD' && /違反「一定遵守」的規則：1 月 11 日「主席」假己：不在這個崗位的名單上。如果確實要這樣安排，請在幹事介面處理/.test(hard.reason), hard);
  same('★★★★★★ 不執行的行沒有要寫入的格', cells(plan([E('假己', '主席', D[1], '假甲')])), []);
  const semi = one('假戊', '讀經', D[1], '假乙');
  check('★★★★★★ 違反「除非人手不足」⇒ 可以執行，列為提示', semi.status === 'READY' && /提示：1 月 18 日「讀經」假戊：上一週同崗位已是此人（規則：除非人手不足，否則遵守）/.test(semi.reason), semi);
  check('★★★★★★ 同一日重複做司事', /重複派了同一人/.test(one('假庚', '司事', D[2], '假丁').reason) && one('假庚', '司事', D[2], '假丁').status === 'BAD');
  const two = plan([E('假丁', '讀經', D[0]), E('假戊', '讀經', D[1], '假乙')]);
  same('★★★★★★ 問題掛在另一格 ⇒ 只算在造成問題的那一行', two.rows.map((r) => /提示/.test(r.reason)), [false, true]);
  sc.put(D[2], 'CHAIR#1', '假己');   // 同工自己改的一格，本來已經違反規則
  const other = sc.plan(sc.batch([E('假丁', '讀經', D[0])]));
  same('★★★★★★ 只列出這批改動造成的問題，本來已有的不算', [other.rows[0].status, other.rows[0].reason], ['READY', '1 月 4 日「讀經」填上假丁']);
  sc.put(D[2], 'CHAIR#1', '假丙');

  const away = buildChatRosterScene();
  away.gas.apiSaveUnavailableGrid({ quarterId: '2099T1', changes: [{ personId: 'P9702', add: [D[1]], remove: [], posts: [] }] });
  check('★★★★★★ 當日不能服侍 ⇒ 不執行', /已表明不能服侍/.test(away.plan(away.batch([E('假乙', '主席', D[1], '假甲')])).rows[0].reason));
  const Q = C.RULE_SETTINGS;
  const max = buildChatRosterScene();
  max.appendRows(max.ss, S.RULE_SETTINGS, [Q.RULE_ID, Q.LEVEL, Q.ENABLED], [{ [Q.RULE_ID]: 'SOFT_MAX_PER_QUARTER', [Q.LEVEL]: 'SOFT', [Q.ENABLED]: true }]);
  const sh = max.ss.getSheetByName(S.RULE_SETTINGS); const col = sh.getLastColumn() + 1;
  sh.getRange(1, col, 2, 1).setValues([[Q.TARGET_VALUE], [Q.TARGET_VALUE]]); sh.getRange(sh.getLastRow(), col).setValue(4);
  const over = max.plan(max.batch([E('假丁', '讀經', D[0])])).rows[0];
  check('★★★★★★ 次數本來已超過上限，再加一次 ⇒ 「盡量」的提示', over.status === 'READY' && /超過上限 4（規則：盡量）/.test(over.reason), over);
  const less = max.plan(max.batch([E('留空', '司事', D[3], '假丁')])).rows[0];
  same('★★★★★ 減少次數 ⇒ 不當作新的問題', less.reason, '1 月 25 日「司事」清除假丁');
}

console.log('\n=== FA4 主席和報告 ===');
{
  const chair = one('假丁', '主席', D[0], '假丙');
  check('★★★★★★ 只改主席 ⇒ 提示報告應一併更改，不自動改', chair.status === 'READY' && /「報告」假丙：.*改了主席，「報告」應一併更改（系統不會自動更改）/.test(chair.reason), chair);
  same('★★★★★★ 只寫入主席一格', cells(plan([E('假丁', '主席', D[0], '假丙')])).length, 1);
  const both = plan([E('假丁', '主席', D[0], '假丙'), E('假丁', '報告', D[0], '假丙')]);
  check('★★★★★★ 兩格一併更改 ⇒ 沒有提示', both.rows.every((r) => r.status === 'READY' && !/提示/.test(r.reason)), both.rows);
  const role = one('假乙', '報告', D[1], '假丁');
  check('★★★★★ 報告要有身分 ⇒ 不執行', role.status === 'BAD' && /一定遵守/.test(role.reason), role);
}

console.log('\n=== FA5 同一批 ===');
{
  const clash = plan([E('假丙', '主席', D[1], '假甲'), E('假乙', '主席', D[1], '假甲'), E('假丁', '讀經', D[0])]);
  same('★★★★★★ 兩行改同一格 ⇒ 兩行都不執行，其他照做', st(clash), ['CONFLICT', 'CONFLICT', 'READY']);
  same('★★★★★★ 兩行都沒有寫原本，改同一格', st(plan([E('假丙', '主席', D[1]), E('假乙', '主席', D[1])])), ['CONFLICT', 'CONFLICT']);
  same('★★★★★ 多個位置：兩行都寫同一位原本', st(plan([E('假甲', '司事', D[1], '假戊'), E('假乙', '司事', D[1], '假戊')])), ['CONFLICT', 'CONFLICT']);
  same('★★★★★ 完全相同的兩行 ⇒ 第二行不用改', st(plan([E('假丙', '主席', D[1], '假甲'), E('假丙', '主席', D[1], '假甲')])), ['READY', 'SAME']);
  const swap = plan([E('假丙', '主席', D[1], '假甲'), E('假甲', '主席', D[2], '假丙')]);
  same('★★★★★★ 對調：「原本」都以改動之前為準', [st(swap), cells(swap).map((c) => c[2])], [['READY', 'READY'], ['假丙', '假甲']]);
  const list = plan(['名單－加入｜姓名=假己｜崗位=主席｜原文=x', E('假己', '主席', D[1], '假甲')]);
  same('★★★★★★ 同一批先加入名單 ⇒ 可以安排', st(list), ['READY', 'READY']);
  const off = plan(['不能服侍－加入｜姓名=假乙｜崗位=全部｜日期=' + D[0], E('假乙', '讀經', D[0])]);
  check('★★★★★★ 同一批登記了不能服侍 ⇒ 不可以安排', off.rows[0].status === 'READY' && off.rows[1].status === 'BAD' && /已表明不能服侍/.test(off.rows[1].reason), off.rows);
  const chain = plan(['名單－加入｜姓名=假己｜崗位=不存在', E('假己', '主席', D[1], '假甲')]);
  same('★★★★★★ 加入名單不合格 ⇒ 靠它的改動亦不執行', st(chain), ['BAD', 'BAD']);
  const kind = plan(['合堂主日｜日期=' + D[1] + '｜內容=堂慶', E('假丙', '主席', D[1], '假甲')]);
  same('★★★★ 同一批改了合堂設定都核對得到', st(kind), ['READY', 'READY']);
  const miss = (s, rows) => s.plan(s.batch(rows)).missing.filter((m) => /^仍未有/.test(m));
  same('★★★★★ 仍然欠甚麼：清除了的格列出', miss(sc, [E('留空', '領詩', D[1], '假丙')]), ['仍未有領詩：1 月 11 日']);
  sc.put(D[1], 'WORSHIP#1', '');
  same('★★★★★ 仍然欠甚麼：剛填上的格不再列出', [miss(sc, ['詩班獻詩｜日期=' + D[1]]), miss(sc, [E('假丙', '領詩', D[1])])], [['仍未有領詩：1 月 11 日'], []]);
  sc.put(D[1], 'WORSHIP#1', '假丙');
}

console.log('\n=== FA6 等同測試 ===');
{
  const CASES = [
    ['換人', [E('假丙', '主席', D[1], '假甲'), E('假丙', '報告', D[1], '假丁')], (s) => { s.put(D[1], 'CHAIR#1', '假丙'); s.put(D[1], 'ANNOUNCE#1', '假丙'); }],
    ['填空格', [E('假丁', '讀經', D[0])], (s) => s.put(D[0], 'READ#1', '假丁')],
    ['清除', [E('留空', '司事', D[1], '假庚')], (s) => s.put(D[1], 'USHER#2', '')],
    ['名單以外的講員', [E('客席乙', '講員', D[1])], (s) => s.put(D[1], 'PREACH#1', '客席乙')],
    ['清除名單以外的講員', [E('留空', '講員', D[0], '客席甲')], (s) => s.put(D[0], 'PREACH#1', '')]
  ];
  const A = C.ROSTER_ASSIGNMENTS;
  const versionRows = (s) => s.rows(2).map((r) => [s.gas.toDateString_(r[A.SERVICE_DATE], s.TZ), r[A.POST_ID], r[A.SLOT_INDEX], r[A.PERSON_ID], r[A.PERSON_NAME_SNAPSHOT], r[A.ASSIGN_SOURCE], r[A.RULE_FLAGS]]);
  CASES.forEach(([label, rows, byHand]) => {
    const hand = buildChatRosterScene(); const chat = buildChatRosterScene();
    byHand(hand);
    const res = chat.run(chat.batch(rows));
    check('★★★★★★ ' + label + '：全部已執行', res.ok === true && res.rows.every((r) => r.statusText === '已執行'), res);
    same('★★★★★★ ' + label + '：職事表工作表和人手修改相同', chat.sheetText('Roster_2099T1_v1'), hand.sheetText('Roster_2099T1_v1'));
    same('★★★★★★ ' + label + '：〔檢查我的改動〕的結果相同', chat.gas.apiCheckMyChanges('2099T1'), hand.gas.apiCheckMyChanges('2099T1'));
    check('★★★★★★ ' + label + '：〔檢查我的改動〕認得出改動', chat.gas.apiCheckMyChanges('2099T1').changes.length === rows.length);
    const save = (s) => s.gas.apiSaveAndConfirmExecute('2099T1', { decisions: [], confirmedRequestRows: [] });
    save(hand); save(chat);
    check('★★★★★★ ' + label + '：儲存之後的版本相同', versionRows(chat).length > 0 && JSON.stringify(versionRows(chat)) === JSON.stringify(versionRows(hand)));
  });
}

console.log('\n=== FA7 寫入 ===');
{
  const s = buildChatRosterScene(); const gg = s.gas;
  const before = s.sheetText(S.ROSTER_ASSIGNMENTS);
  const text = s.batch([E('假丙', '主席', D[1], '假甲'), E('假甲', '司事', D[3])]);
  const p = gg.apiChatCommandPlan('2099T1', text);
  s.put(D[1], 'CHAIR#1', '假乙');
  const stale = gg.apiChatCommandExecute('2099T1', text, p.fingerprint);
  check('★★★★★★ 核對之後同工改了那一格 ⇒ 不執行', stale.ok === false && stale.executed === false && s.cell(D[1], 'CHAIR#1') === '假乙' && s.cell(D[3], 'USHER#3') === '⚠ 未能安排', stale.message);
  s.put(D[1], 'CHAIR#1', '假甲');
  const payload = s.plan(text).payload.roster;
  const moved = gg.writeChatRosterCells_('2099T1', Object.assign({}, payload, { versionNo: 0 }));
  check('★★★★★★ 寫入前版本已變 ⇒ 一格都不寫', moved.ok === false && /已經有第 1 版/.test(moved.message) && s.cell(D[1], 'CHAIR#1') === '假甲', moved);
  s.put(D[3], 'USHER#3', '假乙');
  const changed = gg.writeChatRosterCells_('2099T1', payload);
  check('★★★★★★ 寫入前格的內容已變 ⇒ 一格都不寫', changed.ok === false && s.cell(D[1], 'CHAIR#1') === '假甲', changed);
  s.put(D[3], 'USHER#3', '⚠ 未能安排');
  const done = s.run(text);
  const L = C.CHAT_COMMAND_LOG;
  check('★★★★★★ 執行成功', done.ok === true && s.cell(D[1], 'CHAIR#1') === '假丙' && s.cell(D[3], 'USHER#3') === '假甲', done);
  same('★★★★★★ 只改工作表，不改 RosterAssignments', s.sheetText(S.ROSTER_ASSIGNMENTS), before);
  same('★★★★★★ 紀錄每一格原來的內容', s.log().map((r) => JSON.parse(r[L.BEFORE])), [
    [{ sheet: 'Roster_2099T1_v1', key: D[1] + '|CHAIR|1', before: { Text: '假甲' }, after: { Text: '假丙' } }], [{ sheet: 'Roster_2099T1_v1', key: D[3] + '|USHER|3', before: { Text: '⚠ 未能安排' }, after: { Text: '假甲' } }]]);
  s.run(s.batch([E('假甲', '司事', D[1], '假丁'), E('假乙', '司事', D[1], '假戊')], 'B8'));
  same('★★★★★★ 同一日同一崗位的兩格，各自記在自己的一行', s.log().slice(2).map((r) => JSON.parse(r[L.BEFORE])[0].before.Text), ['假丁', '假戊']);
  check('★★★★ 稽核紀錄註明由指令執行', s.audits('CHAT_EDIT_ROSTER_CELL').length === 4 && s.audits('CHAT_EDIT_ROSTER_CELL').every((r) => /^指令 B[18]：/.test(r[C.AUDIT_LOG.SOURCE])), s.audits('CHAT_EDIT_ROSTER_CELL'));
  check('★★★★★ 回覆沒有人員編號或工作表名稱', !/P97\d\d|Roster_/.test(JSON.stringify(done)), done);

  gg.setQuarterStage_('2099T1', 'OFFICIAL_SENT', '測試');
  const sent = s.plan(s.batch([E('假丁', '讀經', D[0])], 'B2')).rows[0];
  check('★★★★★★ 已正式發出 ⇒ 可以改，提示儲存之後要寄給有變動的人', sent.status === 'READY' && /已正式發出.*〔變動的人〕/.test(sent.reason), sent);
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : `\n${fail} 項失敗`);
process.exitCode = fail === 0 ? 0 : 1;
