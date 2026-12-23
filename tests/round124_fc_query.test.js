// 第一百二十四輪批次 FC 組：〔貼上指令〕查詢（只讀）。
// 執行方式：node tests/round124_fc_query.test.js
//
//   FC1 查詢這一格可以由誰做：⚠️ 每個人的答案和「改職事表」的核對相同
//   FC2 查詢這個改動可不可以：⚠️ 和「改職事表」相同，但不寫入
//   FC3 列出資料：六種、收窄、不可以有原因及編號
//   FC4 現況：【候補】、【現時職事表】包括未儲存的改動
//   FC5 同一批另有改動 ⇒ 執行之後再查；只有查詢 ⇒ 沒有東西要執行；畫面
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
const ALL_GS = fs.readdirSync(path.join(__dirname, '..', 'src')).filter((f) => /\.gs$/.test(f));
const E = (name, post, date, was, action) => (action || '改職事表') + '｜姓名=' + name + '｜崗位=' + post + '｜日期=' + date + (was ? '｜原本=' + was : '');
const WHO = (post, date, was) => '查詢這一格可以由誰做｜崗位=' + post + '｜日期=' + date + (was ? '｜原本=' + was : '');
const ASK = (name, post, date, was) => E(name, post, date, was, '查詢這個改動可不可以');
const LIST = (what, more) => '列出資料｜內容=' + what + (more || '');
const plan = (sc, rows) => sc.plan(sc.batch(rows, 'P1'));
const one = (sc, row) => plan(sc, [row]).rows[0];
const dump = (sc) => sc.ss.getSheets().map((s) => [s.getName(), sc.sheetText(s.getName())]);

console.log('\n=== FC1 可以由誰做 ===');
{
  const sc = buildChatRosterScene();
  const before = dump(sc);
  const cases = [['主席', D[1], ''], ['讀經', D[0], ''], ['司事', D[3], ''], ['司事', D[1], '假庚'], ['報告', D[1], '']];
  cases.forEach(([post, date, was]) => {
    const r = one(sc, WHO(post, date, was));
    const postId = r.postIds[0];
    const people = sc.gas.chatPlainContext_(sc.state()).eligibility.byPost[postId].map((id) => sc.state().nameIndex[id]);
    const kindOf = (name) => {
      const hit = r.lines.filter((l) => l.split('｜').slice(1)[0].split('、').indexOf(name) !== -1).map((l) => l.split('｜')[0]);
      return hit.length === 1 ? hit[0] : hit;
    };
    const wantOf = (name) => {
      const x = one(sc, E(name, post, date, was));
      return x.status === 'SAME' ? '現時已經在這個崗位' : (x.status === 'BAD' ? '不可以' : (/。提示：/.test(x.reason) ? '可以，但有提示' : '可以'));
    };
    same('★★★★★★ ' + post + ' ' + date + (was ? '（換走' + was + '）' : '') + '：每個人都有而且只有一個答案，和逐個「改職事表」核對相同',
      [r.status, people.map(kindOf)], ['ANSWER', people.map(wantOf)]);
  });
  const chair = one(sc, WHO('主席', D[1]));
  check('★★★★★ 總數及現時的人', /^1 月 11 日「主席」：可以的有 \d+ 人，可以但有提示的有 \d+ 人（名單上共 \d+ 人）$/.test(chair.reason) && chair.lines.indexOf('現時已經在這個崗位｜假甲') !== -1, chair);
  sc.gas.apiSaveUnavailableGrid({ quarterId: Q, changes: [{ personId: 'P9702', add: [D[1]], remove: [], posts: [] }] });
  const no = one(sc, WHO('主席', D[1])).lines.filter((l) => /^不可以｜假乙/.test(l))[0] || '';
  check('★★★★★★ 不可以的寫明原因，沒有「請在幹事介面處理」', no.length > 8 && !/幹事介面|違反「/.test(no), no);
  const full = one(sc, WHO('司事', D[1]));
  check('★★★★★★ 幾個位置都有人而沒有寫換走誰 ⇒ 請寫明', full.status === 'BAD' && /沒有空位；請寫明「原本」是哪一位/.test(full.reason), full);
  const E1 = sc.C.ELIGIBILITY;
  const x = buildChatRosterScene(); const sh = x.ss.getSheetByName(x.S.ELIGIBILITY);
  const head = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
  for (let r = 3; r <= sh.getLastRow(); r++) if (sh.getRange(r, head.indexOf(E1.POST_ID) + 1).getValue() === 'READ') sh.getRange(r, head.indexOf(E1.ACTIVE) + 1).setValue(false);
  check('★★★★★★ 名單上沒有人 ⇒ 直接寫沒有', /名單上沒有人/.test(one(x, WHO('讀經', D[0])).reason), one(x, WHO('讀經', D[0])));
  const days = buildChatRosterScene();
  days.gas.apiSaveUnavailableGrid({ quarterId: Q, changes: ['P9701', 'P9702', 'P9703', 'P9704', 'P9705', 'P9707'].map((id) => ({ personId: id, add: [D[0]], remove: [], posts: [] })) });
  const zero = one(days, WHO('讀經', D[0]));
  check('★★★★★★ 全部人都不可以 ⇒ 沒有人可以做，不提議其他排法', /沒有人可以做/.test(zero.reason) && zero.lines[0] === '可以｜（沒有）' && zero.lines.slice(1).every((l) => /^不可以｜/.test(l)), zero);
  const bad = (row, re) => { const r = one(sc, row); return r.status === 'BAD' && re.test(r.reason); };
  check('★★★★ 寫錯：寫了姓名、多過一日、多過一個崗位、不是主日', bad(WHO('主席', D[1]) + '｜姓名=假甲', /不用寫姓名/) && bad(WHO('主席', D[0] + '、' + D[1]), /分開寫一行/)
    && bad(WHO('主席、讀經', D[1]), /分開寫一行/) && bad(WHO('主席', '2099-01-12'), /不是主日/) && /未有職事表/.test(one(buildChatRosterScene({ noVersion: true }), WHO('主席', D[1])).reason));
  sc.gas.getQuarterStage_ = () => sc.gas.QUARTER_STAGE.OFFICIAL_SENT;
  const sent = one(sc, WHO('主席', D[1]));
  check('★★★★★ 已正式發出的提示不可以令每個人都變成「有提示」', !/已正式發出/.test(JSON.stringify(sent.lines)) && sent.lines[0] !== '可以｜（沒有）', sent.lines);
  const now = buildChatRosterScene();
  const names = (l) => l.map((y) => y[0]);
  same('★★★★★★ 只讀：查詢不改動任何工作表', [names(dump(sc)).length, (() => { const b = dump(now); one(now, WHO('主席', D[1])); return JSON.stringify(b) === JSON.stringify(dump(now)); })()], [before.length, true]);
}

console.log('\n=== FC2 這個改動可不可以 ===');
{
  const sc = buildChatRosterScene();
  const before = JSON.stringify(dump(sc));
  const cases = [['假丙', '主席', D[1], '假甲'], ['假己', '主席', D[1], ''], ['假戊', '讀經', D[1], '假乙'], ['假甲', '主席', D[1], ''], ['假丙', '主席', D[1], '假乙'], ['（留空）', '讀經', D[1], '']];
  const got = cases.map((c) => one(sc, ASK(...c)));
  const want = cases.map((c) => one(sc, E(...c)));
  same('★★★★★★ 理由和「改職事表」的核對逐字相同', got.map((r) => r.reason.replace(/^(可以，但有提示：|可以：|不可以：)/, '')), want.map((r) => r.reason));
  same('★★★★★★ 開頭寫明可不可以', got.map((r) => (/^(可以，但有提示|可以|不可以|已經是這樣)/.exec(r.reason) || [])[1]), ['可以，但有提示', '不可以', '可以，但有提示', '已經是這樣', '不可以', '可以']);
  same('★★★★★★ 不會寫入', [plan(sc, [ASK('假丙', '主席', D[1])]).payload.roster.cells.length, JSON.stringify(dump(sc)) === before], [0, true]);
  const swap = plan(sc, [ASK('假戊', '讀經', D[1], '假乙'), ASK('假乙', '讀經', D[2], '假戊')]).rows;
  check('★★★★★★ 同一批幾行一起計算（對調）', !/上一週同崗位已是此人/.test(swap[0].reason) && /上一週同崗位已是此人/.test(got[2].reason), swap);
  const two = plan(sc, [ASK('假丙', '主席', D[1]), ASK('假乙', '主席', D[1])]).rows;
  check('★★★★ 兩行問同一格 ⇒ 請改用「可以由誰做」', two.every((r) => /^不可以：和第 \d 行矛盾/.test(r.reason) && /查詢這一格可以由誰做/.test(r.reason)), two);
  const mix = plan(sc, [E('假丙', '主席', D[1], '假甲'), ASK('假丁', '讀經', D[0])]);
  same('★★★★★ 查詢不會變成要寫入的格', mix.payload.roster.cells.map((c) => c.key), [D[1] + '|CHAIR|1']);
  same('★★★★★ 看不懂 ⇒ 不合格', one(sc, ASK('陌生人', '主席', D[1])).status, 'BAD');
}

console.log('\n=== FC3 列出資料 ===');
{
  const sc = buildChatRosterScene({ extraFiles: ALL_GS });
  const g = sc.gas;
  const U1 = (name, post, date) => '不能服侍－加入｜姓名=' + name + '｜崗位=' + post + '｜日期=' + date;
  sc.run(sc.batch([U1('假乙', '全部', D[2]), U1('假戊', '讀經', D[1]), U1('假戊', '全部', D[2])], 'U1'));
  const U = sc.C.UNAVAILABLE; const sh = sc.ss.getSheetByName(sc.S.UNAVAILABLE);
  sh.getRange(sh.getLastRow(), sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0].indexOf(U.REASON) + 1).setValue('假私人原因');
  const text = g.apiGetChatSituation(Q).text;
  const part = (t) => { const i = text.indexOf('【' + t + '】'); const j = text.indexOf('\n\n【', i); return text.slice(i, j === -1 ? undefined : j).split('\n').slice(1); };
  const L = (what, more) => one(sc, LIST(what, more));
  same('★★★★★★ 規則、名單、每人事奉、現時職事表和〔複製現況〕相同', [L('規則').lines, L('事奉人員名單').lines, L('每人事奉').lines, L('現時職事表').lines],
    [part('規則'), part('現時資料').filter((l) => /^名單｜/.test(l)), part('每人事奉'), part('現時職事表')]);
  same('★★★★★★ 不能服侍和〔複製現況〕相同', L('不能服侍').lines, part('現時資料').filter((l) => /^不能服侍｜/.test(l)).map((l) => l.replace('不能服侍｜', '')));
  check('★★★★★★ 規則分三個級別', L('規則').lines.length > 5 && L('規則').lines.every((l) => /^(一定遵守|除非人手不足，否則遵守|盡量)｜/.test(l)));
  check('★★★★★ 進度：第 0 至 4 步', ['第 0 步', '第 1 步', '第 2 步', '第 3 步', '第 4 步'].every((x) => L('進度').lines.some((l) => l.indexOf(x) === 0)), L('進度'));
  same('★★★★★★ 不能服侍：用姓名、日期、崗位收窄', [L('不能服侍', '｜姓名=假乙').lines, L('不能服侍', '｜日期=' + D[1]).lines, L('不能服侍', '｜崗位=主席').lines],
    [['假乙｜' + D[2] + ' 全部'], ['假戊｜' + D[1] + ' 讀經'], ['假乙｜' + D[2] + ' 全部', '假戊｜' + D[2] + ' 全部']]);
  same('★★★★★★ 現時職事表：收窄', [L('現時職事表', '｜日期=' + D[1] + '｜崗位=主席、司事').lines, L('現時職事表', '｜姓名=假庚').lines],
    [[D[1] + '｜主席=假甲｜司事=假戊／假庚／假丁'], [D[0] + '｜司事=假庚', D[1] + '｜司事=假庚', D[2] + '｜司事=假庚']]);
  same('★★★★★ 每人事奉：收窄', [L('每人事奉', '｜姓名=阿甲').lines, L('每人事奉', '｜崗位=主席').lines], [['假甲｜01-04 領詩、01-11 主席、01-25 主席'], ['假丙｜01-04 主席、01-18 主席', '假甲｜01-11 主席、01-25 主席']]);
  same('★★★★★★ 事奉人員名單：一個人的崗位', L('事奉人員名單', '｜姓名=假丁').lines.map((l) => l.split('｜')[1]).sort(), ['主席', '司事', '報告', '獻花', '讀經'].sort());
  {
    const x = buildChatRosterScene(); const EL = x.C.ELIGIBILITY; const s2 = x.ss.getSheetByName(x.S.ELIGIBILITY);
    x.appendRows(x.ss, x.S.ELIGIBILITY, s2.getRange(2, 1, 1, s2.getLastColumn()).getValues()[0], [{ [EL.ELIGIBILITY_ID]: 'ER1', [EL.PERSON_ID]: 'ROLE:COMMITTEE', [EL.POST_ID]: 'PREACH', [EL.ELIGIBLE]: true, [EL.ACTIVE]: true }]);
    check('★★★★★★ 因為堂委身分而有資格的崗位亦要列出', one(x, LIST('事奉人員名單', '｜姓名=假丁')).lines.indexOf('名單｜講員｜假丁') !== -1 && one(x, LIST('事奉人員名單', '｜崗位=講員')).lines[0] === '名單｜講員｜堂委', one(x, LIST('事奉人員名單', '｜姓名=假丁')).lines);
  }
  same('★★★★★ 事奉人員名單：一個崗位', L('事奉人員名單', '｜崗位=報告').lines, ['名單｜報告｜假丙、假丁']);
  check('★★★★ 規則：只列寫明這個崗位的，並註明其他照樣適用', L('規則', '｜崗位=報告').lines.length < L('規則').lines.length && L('規則', '｜崗位=報告').lines.every((l) => /報告/.test(l)) && /其他規則照樣適用/.test(L('規則', '｜崗位=報告').reason), L('規則', '｜崗位=報告'));
  const bad = (r, re) => r.status === 'BAD' && re.test(r.reason);
  check('★★★★★ 沒有寫、看不懂、不可以收窄、找不到人', bad(L(''), /沒有寫要列出甚麼；內容可以寫：規則、事奉人員名單/) && bad(L('電郵'), /看不懂「電郵」/) && bad(L('規則', '｜姓名=假甲'), /不可以用姓名收窄/)
    && bad(L('進度', '｜日期=' + D[1]), /不可以用日期收窄/) && bad(L('不能服侍', '｜姓名=陌生人'), /找不到/));
  const all = JSON.stringify(['規則', '事奉人員名單', '不能服侍', '現時職事表', '每人事奉', '進度'].map((k) => g.apiChatCommandPlan(Q, sc.batch([LIST(k)]))));
  check('★★★★★★ 沒有原因、電郵、網址、人員編號', !/假私人原因|P97\d\d|@|https?:/.test(all), (all.match(/.{30}(假私人原因|P97\d\d|@|https?:).{20}/) || [''])[0]);
  const none = buildChatRosterScene({ noVersion: true });
  same('★★★★ 未有版本', [one(none, LIST('現時職事表')).lines, one(none, LIST('每人事奉')).lines], [['未生成'], ['未生成']]);
}

console.log('\n=== FC4 現況 ===');
{
  const sc = buildChatRosterScene({ extraFiles: ALL_GS });
  const part = (t) => { const text = sc.gas.apiGetChatSituation(Q).text; const i = text.indexOf('【' + t + '】'); const j = text.indexOf('\n\n【', i); return text.slice(i, j === -1 ? undefined : j).split('\n').slice(1); };
  const standby = part('候補');
  same('★★★★★★ 只列系統應該安排而留空的格（不包括講員、獻花、領詩）', standby.map((l) => l.split('｜').slice(0, 2).join(' ')), [D[0] + ' 讀經', D[3] + ' 司事']);
  const who = one(sc, WHO('讀經', D[0]));
  const yes = who.lines[0].split('｜')[1];
  check('★★★★★★ 可以由誰做和查詢相同', yes !== '（沒有）' && standby[0].indexOf('｜可以：' + yes) !== -1 && who.lines.filter((l) => /^可以，但有提示｜/.test(l)).every((l) => standby[0].indexOf(l.split('｜')[1]) !== -1), [standby, who.lines]);
  check('★★★★★ 不可以的人不列出', who.lines.filter((l) => /^不可以｜/.test(l)).every((l) => standby[0].indexOf(l.split('｜')[1]) === -1));
  sc.put(D[3], 'USHER#2', ''); sc.put(D[0], 'READ#1', '假丁');
  check('★★★★★ 已填的不再列出；同一崗位欠幾位寫明', JSON.stringify(part('候補').map((l) => l.split('｜').slice(0, 2).join(' '))) === JSON.stringify([D[3] + ' 司事（欠 2 位）']), part('候補'));
  const r = part('現時職事表');
  check('★★★★★★ 現時職事表包括未儲存的改動，並寫明', r[0] === '註｜有 2 格改動未儲存，下面已經包括' && /｜讀經=假丁/.test(r[1]) && /｜司事=假戊／（未填）／（未填）/.test(r[4]), r);
  check('★★★★★ 每人事奉亦包括', part('每人事奉').some((l) => /^假丁｜.*01-04 讀經/.test(l)), part('每人事奉'));
  same('★★★★ 未生成', (() => { const n = buildChatRosterScene({ noVersion: true, extraFiles: ALL_GS }); const t = n.gas.apiGetChatSituation(Q).text; return /【候補】\n未生成/.test(t); })(), true);
}

console.log('\n=== FC5 和改動一起、畫面 ===');
(async () => {
  const sc = buildChatRosterScene({ extraFiles: ALL_GS });
  const text = sc.batch([WHO('主席', D[1]), E('假丙', '主席', D[1], '假甲'), LIST('現時職事表', '｜日期=' + D[1] + '｜崗位=主席')], 'B1');
  const p = sc.plan(text);
  same('★★★★★★ 核對時以現時的資料回答，並註明', [p.rows[2].lines, /執行其他指令之後會再查一次/.test(p.rows[2].reason)], [[D[1] + '｜主席=假甲'], true]);
  const r = sc.run(text);
  same('★★★★★★ 執行之後再查一次', [r.ok, r.rows[1].statusText, r.rows[2].statusText, r.rows[2].lines, /^執行之後｜/.test(r.rows[2].reason)], [true, '已執行', '查詢結果', ['註｜有 1 格改動未儲存，下面已經包括', D[1] + '｜主席=假丙'], true]);
  check('★★★★★★ 執行之後，可以由誰做亦是新的', r.rows[0].lines.indexOf('現時已經在這個崗位｜假丙') !== -1, r.rows[0].lines);
  same('★★★★★ 紀錄寫「查詢結果」', sc.log().map((x) => x[sc.C.CHAT_COMMAND_LOG.STATUS]), ['查詢結果', '已執行', '查詢結果']);
  const cmd = sc.gas.apiGetChatSituation(Q).text;
  check('★★★★ 現況不當作未處理', !/B1 第 1 行｜查詢結果/.test(cmd));
  same('★★★★★ 不合格的查詢不當作「未處理的指令」', sc.gas.listChatUnresolved_([{ status: '不合格', action: '列出資料', nameTC: '' }, { status: '不合格', action: '名單－加入', nameTC: '甲' }]).length, 1);

  const v = buildChatRosterScene({ extraFiles: ALL_GS });
  const before = JSON.stringify(dump(v));
  const e = makeUi(v);
  e.q('openChatCommand()');
  e.paste(v.batch([WHO('主席', D[1]), LIST('規則')], 'B1'));
  await e.press('核對');
  check('★★★★★★ 畫面：核對之後已經有答案，沒有東西要執行', /查詢結果（2 項）/.test(e.body()) && /・現時已經在這個崗位｜假甲/.test(e.body()) && e.run().disabled && e.q('chatNodes_.why').textContent === '沒有要執行的指令，查詢結果在下面' && /；查詢 2 項/.test(e.body()), e.body().slice(0, 1500));
  await e.press('複製核對結果');
  check('★★★★★ 可以複製給 AI', /B1 第 1 行｜查詢結果｜查詢這一格可以由誰做｜/.test(e.copied[0]) && /\n　一定遵守｜/.test(e.copied[0]), e.copied[0]);
  same('★★★★★★ 只有查詢 ⇒ 不寫紀錄，不改動任何資料', JSON.stringify(dump(v)) === before, true);

  finished = true;
  console.log(fail === 0 ? '\n全部通過' : `\n${fail} 項失敗`);
  process.exitCode = fail === 0 ? 0 : 1;
})();
