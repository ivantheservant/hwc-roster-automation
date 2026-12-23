// 第一百二十三輪批次 EA 組：〔貼上指令〕——抽取、完整性、逐行核對、矛盾、仍然欠甚麼。
// 執行方式：node tests/round123_ea_chat_command.test.js
//
//   EA1 抽取：長文字、多批、半形符號、程式碼區塊、全形數字、原文內有「｜」
//   EA2 完整性：欠一行、欠「#完」、欠「#指令」、行數不同、批次編號前後不同、重複編號、看不懂的行、季度不同
//   EA3 逐行：姓名（同名、英文名、別名、尊稱、找不到、身分）、崗位、日期、未支援動作、企圖改規則
//   EA4 矛盾：同一批內、和現有資料
//   EA5 已經是這樣
//   EA6 每一類動作的內容
//   EA7 仍然欠甚麼
//   EA8 只讀；回覆不可以有人員編號
// 假 ID（P97xx）、假名、假季度。

const { buildChatScene } = require('./helpers/chat_scene.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500));
}
const same = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want });
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有跑完'); process.exitCode = 1; } });

const probe = buildChatScene();
const C = probe.C;
const X = C.PERSON_POST_EXCLUSIONS; const R = C.ROLES; const P = C.PRE_ASSIGNMENTS; const W = C.PERSON_POST_WEIGHT; const U = C.UNAVAILABLE;
const sc = buildChatScene({
  roles: [
    { [R.ROLE_ASSIGNMENT_ID]: 'R1', [R.PERSON_ID]: 'P9703', [R.ROLE_CODE]: 'COMMITTEE', [R.EFFECTIVE_FROM]: '2098-01-01', [R.ACTIVE]: true },
    { [R.ROLE_ASSIGNMENT_ID]: 'R2', [R.PERSON_ID]: 'P9705', [R.ROLE_CODE]: 'DEACON', [R.EFFECTIVE_FROM]: '2099-01-11', [R.EFFECTIVE_TO]: '2099-01-18', [R.ACTIVE]: true }],
  exclusions: [
    { [X.EXCLUSION_ID]: 'X1', [X.PERSON_ID]: 'P9704', [X.POST_ID]: 'CHAIR', [X.REASON]: '假原因', [X.EFFECTIVE_FROM]: '2098-06-01', [X.ACTIVE]: true },
    { [X.EXCLUSION_ID]: 'X2', [X.PERSON_ID]: 'P9707', [X.POST_ID]: 'READ', [X.REASON]: '假原因', [X.EFFECTIVE_FROM]: '2099-06-01', [X.ACTIVE]: true }],
  preAssign: [
    { [P.QUARTER_ID]: '2099T1', [P.SERVICE_DATE]: '2099-01-04', [P.POST_ID]: 'WORSHIP', [P.SLOT_INDEX]: 1, [P.PERSON_ID]: 'P9701' }],
  weights: [
    { [W.WEIGHT_ID]: 'W1', [W.PERSON_ID]: 'P9702', [W.POST_ID]: 'CHAIR', [W.ADJUST]: 1, [W.REASON]: '假原因', [W.EFFECTIVE_FROM]: '2099-01-01', [W.EFFECTIVE_TO]: '2099-01-31', [W.ACTIVE]: true, [W.CREATED_AT]: '2098-12-01 09:00:00' }]
});
const g = sc.gas;
const state = sc.state();
const plan = (rows, id, q) => g.planChatCommands_(state, sc.batch(rows, id, q));
const one = (row) => { const r = plan([row]); return r.rows[0]; };
const brief = (r) => r.rows.map((x) => x.status);

console.log('\n=== EA1 抽取 ===');
{
  const text = '好的，以下是指令：\n\n```text\n' + sc.batch(['名單－加入｜姓名=假戊｜崗位=領詩｜原文=戊可以領詩']) + '\n```\n請核對。\n1. 這一句不是指令\n'
    + sc.batch(['詩班獻詩｜日期=2099-01-11'], 'B2') + '\n完成之後告訴我。';
  const r = g.planChatCommands_(state, text);
  same('★★★★★★ 由長文字抽出兩批，其他文字不理會', r.batches.map((b) => [b.id, b.rows.length, b.error, b.operator]), [['B1', 1, '', '假同工'], ['B2', 1, '', '假同工']]);
  same('★★★★★ 兩批的行都核對', r.rows.map((x) => [x.batch, x.no, x.status]), [['B1', 1, 'READY'], ['B2', 1, 'READY']]);
  same('★★★★★ 沒有指令 ⇒ 沒有批次', g.planChatCommands_(state, '你好，今日天氣很好').batches, []);

  const half = '  #指令|b1|2099t1|操作者=假同工  \n１|名單-加入|姓名＝假戊|崗位=領詩|原文=甲｜乙\n２ | 不能服侍 — 加入 | 日期=２０９９-０１-１１ | 姓名=假乙 | 崗位=全部\n  #完|B1|最後編號２  ';
  const h = g.planChatCommands_(state, half);
  same('★★★★★★ 半形符號、全形數字、行首行尾空白、項目次序不同', [h.batches[0].error, brief(h)], ['', ['READY', 'READY']]);
  same('★★★★★ 原文內有「｜」仍然屬於原文', h.rows[0].fields['原文'], '甲｜乙');
  same('★★★★ 粗體及引用記號', g.planChatCommands_(state, '> **#指令｜B1｜2099T1｜操作者=甲**\n> **1｜詩班獻詩｜日期=2099-01-11**\n> **#完｜B1｜最後編號 1**').batches[0].error, '');
  same('★★★★ Windows 換行', g.planChatCommands_(state, sc.batch(['詩班獻詩｜日期=2099-01-11']).replace(/\n/g, '\r\n')).batches[0].error, '');
}

console.log('\n=== EA2 完整性 ===');
{
  const lines = sc.batch(['詩班獻詩｜日期=2099-01-04', '詩班獻詩｜日期=2099-01-11', '詩班獻詩｜日期=2099-01-18']).split('\n');
  const err = (label, text, re) => {
    const r = g.planChatCommands_(state, text);
    const b = r.batches[0] || {};
    check(label, re.test(b.error || '') && r.rows.length === 0, b);
  };
  err('★★★★★★ 欠中間一行 ⇒ 寫明欠哪一行，整批不執行', lines.filter((l, i) => i !== 2).join('\n'), /^欠第 2 行。請回到 AI 的回覆/);
  err('★★★★★★ 欠最後一行', lines.filter((l, i) => i !== 3).join('\n'), /^欠第 3 行/);
  err('★★★★★★ 欠「#完」', lines.slice(0, 4).join('\n'), /欠「#完」/);
  err('★★★★★ 欠「#指令」', lines.slice(1).join('\n'), /欠「#指令」/);
  err('★★★★★★ 最後編號比行數少', lines.slice(0, 4).concat('#完｜B1｜最後編號 2').join('\n'), /最後編號寫 2，但實際有 3 行/);
  err('★★★★★ 批次編號前後不同', lines.slice(0, 4).concat('#完｜B9｜最後編號 3').join('\n'), /批次編號前後不同/);
  err('★★★★★ 編號重複', lines.slice(0, 3).concat(lines[2], lines[3], lines[4]).join('\n'), /編號 2 重複/);
  err('★★★★★ 中間有看不懂的一行', lines.slice(0, 2).concat('這一句是甚麼', lines.slice(2)).flat().join('\n'), /看不懂：「這一句是甚麼」/);
  err('★★★★ 沒有寫最後編號', lines.slice(0, 4).concat('#完｜B1').join('\n'), /沒有寫最後編號/);
  err('★★★★ 沒有季度', '#指令｜B1\n1｜詩班獻詩｜日期=2099-01-04\n#完｜B1｜最後編號 1', /沒有季度/);
  err('★★★★ 沒有任何行', '#指令｜B1｜2099T1\n#完｜B1｜最後編號 0', /沒有任何指令/);
  err('★★★★★★ 季度不同 ⇒ 寫明兩個季度', sc.batch(['詩班獻詩｜日期=2099-01-04'], 'B1', '2099T2'), /指令寫的是 2099T2，介面現時選擇的是 2099T1/);
  const twice = g.planChatCommands_(state, sc.batch(['詩班獻詩｜日期=2099-01-04']) + '\n' + sc.batch(['詩班獻詩｜日期=2099-01-11']));
  check('★★★★★ 同一個批次編號出現兩次 ⇒ 只處理第一次', !twice.batches[0].error && /出現多過一次/.test(twice.batches[1].error) && twice.rows.length === 1, twice.batches);
  const open = g.planChatCommands_(state, lines.slice(0, 3).join('\n') + '\n' + sc.batch(['詩班獻詩｜日期=2099-01-25'], 'B2'));
  same('★★★★★ 前一批欠「#完」不影響之後完整的一批', open.batches.map((b) => !!b.error), [true, false]);
}

console.log('\n=== EA3 姓名、崗位、日期、動作 ===');
{
  const who = (name) => one('名單－加入｜姓名=' + name + '｜崗位=詩班｜原文=x');
  same('★★★★★★ 英文名（大小寫、空格不同）', [who('gap  TEST').status, who('gap  TEST').nameTC], ['READY', '假甲']);
  same('★★★★★ 別名', who('阿甲').nameTC, '假甲');
  same('★★★★ 尊稱照現有設定略去', who('假甲弟兄').nameTC, '假甲');
  const none = who('假甲乙');
  check('★★★★★★ 找不到 ⇒ 不合格，並列出可能的人', none.status === 'BAD' && /找不到「假甲乙」；是不是：假甲（Gap Test）/.test(none.reason), none);
  check('★★★★★ 完全不相似 ⇒ 不列出不相干的人', who('陌生人').status === 'BAD' && !/是不是/.test(who('陌生人').reason), who('陌生人'));
  const dup = who('假辛');
  check('★★★★★★ 同名 ⇒ 不合格，用英文名分開列出，不代為選擇', dup.status === 'BAD' && /有 2 個人：假辛（Sun One）、假辛（Sun Two）/.test(dup.reason), dup);
  same('★★★★★ 同名的人用英文名就分得出', who('Sun Two').personId, 'P9709');
  check('★★★★★★ 兩個人有相同別名 ⇒ 不合格', who('小丙').status === 'BAD' && /有 2 個人/.test(who('小丙').reason), who('小丙'));
  check('★★★★★ 已停用的人 ⇒ 找不到', who('假停用').status === 'BAD', who('假停用'));
  check('★★★★ 「堂委」不是一個人', /是身分，不是一個人/.test(who('堂委').reason), who('堂委'));
  check('★★★★ 沒有寫姓名', /沒有寫姓名/.test(one('名單－加入｜崗位=領詩').reason));

  const post = one('名單－加入｜姓名=假戊｜崗位=不存在｜原文=x');
  check('★★★★★★ 沒有這個崗位 ⇒ 不合格並列出可以用的', post.status === 'BAD' && /沒有「不存在」這個崗位.*主席、讀經、領詩/.test(post.reason), post);
  check('★★★★★ 沒有寫崗位', /沒有寫崗位/.test(one('不能服侍－加入｜姓名=假甲｜日期=2099-01-11').reason));
  same('★★★★★ 「全部」＝全部職事表崗位，不包括詩班', one('名單－移除｜姓名=假甲｜崗位=全部').postIds, ['CHAIR', 'READ', 'WORSHIP', 'FLOWER', 'PREACH']);
  same('★★★★ 幾個崗位用「、」分開', one('暫時不做－加入｜姓名=假甲｜崗位=主席、讀經｜日期=2099-01-01至2099-01-31｜內容=休息').postIds, ['CHAIR', 'READ']);

  const day = (d, action) => one((action || '不能服侍－加入') + '｜姓名=假乙｜崗位=讀經｜日期=' + d);
  const mon = day('2099-01-12');
  check('★★★★★★ 非主日 ⇒ 不合格，亦不建議最接近的主日', mon.status === 'BAD' && mon.reason === '2099-01-12 不是主日', mon);
  check('★★★★★★ 其他季度的主日 ⇒ 不合格', /2099-04-05 不在這一季之內/.test(day('2099-04-05').reason), day('2099-04-05'));
  same('★★★★★★ 一段日子 ⇒ 只取段落內的主日', day('2099-01-05至2099-01-20').dates, ['2099-01-11', '2099-01-18']);
  check('★★★★★★ 段落內沒有主日 ⇒ 不合格', /之內沒有這一季的主日/.test(day('2099-01-12至2099-01-17').reason), day('2099-01-12至2099-01-17'));
  check('★★★★★ 段落包括其他季度的主日 ⇒ 不合格，不可以靜靜略過', /包括其他季度的主日/.test(day('2099-01-18至2099-02-08').reason), day('2099-01-18至2099-02-08'));
  check('★★★★★ 日期寫法不對', ['2099/01/11', '11/1', '2099-1-11', '2099-02-30', '1 月 11 日'].every((d) => /看不懂/.test(day(d).reason)), day('2099-02-30'));
  check('★★★★ 開始比結束遲', /開始比結束遲/.test(day('2099-01-18至2099-01-04').reason));
  check('★★★★ 沒有寫日期', /沒有寫日期/.test(one('不能服侍－加入｜姓名=假乙｜崗位=讀經').reason));

  check('★★★★★★ 未支援的動作', ['合併職事表', '寄出', '名單加入'].every((a) => { const r = one(a + '｜姓名=假甲'); return r.status === 'BAD' && r.reason === '這個動作仍未支援，請在幹事介面做'; }));
  check('★★★★★★ 企圖改規則或設定 ⇒ 請聯絡系統管理員', ['規則－修改', '改設定', '修改Config', '權限－加入', '測試模式'].every((a) => {
    const r = one(a + '｜內容=關掉'); return r.status === 'BAD' && /請聯絡系統管理員/.test(r.reason); }));
  check('★★★★★ 不認識的項目、寫了兩次的項目', /看不懂「備註=x」/.test(one('名單－加入｜姓名=假戊｜崗位=領詩｜備註=x').reason)
    && /「姓名」寫了兩次/.test(one('名單－加入｜姓名=假戊｜姓名=假甲｜崗位=領詩').reason));
}

console.log('\n=== EA4 矛盾 ===');
{
  const clash = plan(['不能服侍－加入｜姓名=假乙｜崗位=全部｜日期=2099-01-11至2099-01-18', '預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-18', '名單－加入｜姓名=假戊｜崗位=領詩']);
  same('★★★★★★ 同一批：不能服侍又預先安排 ⇒ 兩行都不執行，其他行照做', brief(clash), ['CONFLICT', 'CONFLICT', 'READY']);
  check('★★★★★★ 原因寫明和哪一行矛盾', /和第 2 行矛盾：假乙 1 月 18 日不能服侍，又預先安排了「領詩」/.test(clash.rows[0].reason) && /和第 1 行/.test(clash.rows[1].reason), clash.rows.map((r) => r.reason));
  same('★★★★★★ 有矛盾的行不會寫入', [clash.payload.unavailable, clash.payload.preAssign], [[], []]);
  same('★★★★★ 只是另一個崗位不能服侍 ⇒ 沒有矛盾', brief(plan(['不能服侍－加入｜姓名=假乙｜崗位=主席｜日期=2099-01-18', '預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-18'])), ['READY', 'READY']);

  const old = one('不能服侍－加入｜姓名=假甲｜崗位=全部｜日期=2099-01-04');
  check('★★★★★★ 現有的預先安排 ⇒ 不執行新的一行，寫明現有的是甚麼', old.status === 'CONFLICT' && /現有資料：假甲 1 月 4 日已經預先安排了「領詩」/.test(old.reason), old);
  same('★★★★★★ 同一批把預先安排改給另一人 ⇒ 不再矛盾', brief(plan(['不能服侍－加入｜姓名=假甲｜崗位=全部｜日期=2099-01-04', '預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-04'])), ['READY', 'READY']);

  const two = plan(['預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-25', '預先安排｜姓名=假丙｜崗位=領詩｜日期=2099-01-25']);
  check('★★★★★★ 同一主日同一崗位兩個人 ⇒ 兩行都不執行', brief(two).join() === 'CONFLICT,CONFLICT' && /安排了不同的人/.test(two.rows[0].reason), two.rows);
  const change = one('預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-04');
  check('★★★★★★ 該格現有另一個人 ⇒ 可以執行，寫明由甲改為乙', change.status === 'READY' && /1 月 4 日「領詩」會由假甲改為假乙/.test(change.reason), change);

  const comb = plan(['合堂主日｜日期=2099-01-25｜內容=浸禮', '預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-25']);
  check('★★★★★★ 合堂主日不可以預先安排（以執行之後的合堂設定為準）', brief(comb).join() === 'READY,BAD' && /合堂主日，由合堂安排/.test(comb.rows[1].reason), comb.rows);
  const addDel = plan(['名單－加入｜姓名=假戊｜崗位=領詩', '名單－移除｜姓名=假戊｜崗位=領詩']);
  same('★★★★★ 同一人同一崗位又加又減', brief(addDel), ['CONFLICT', 'CONFLICT']);
  same('★★★★★ 同一日又不能服侍又取消', brief(plan(['不能服侍－加入｜姓名=假乙｜崗位=全部｜日期=2099-01-11', '不能服侍－取消｜姓名=假乙｜崗位=全部｜日期=2099-01-11'])), ['CONFLICT', 'CONFLICT']);
  same('★★★★ 詩班獻詩、合堂設定不同', [brief(plan(['詩班獻詩｜日期=2099-01-11', '詩班獻詩｜日期=2099-01-11｜內容=取消'])), brief(plan(['合堂主日｜日期=2099-01-11｜內容=浸禮', '合堂主日｜日期=2099-01-11｜內容=堂慶']))],
    [['CONFLICT', 'CONFLICT'], ['CONFLICT', 'CONFLICT']]);
  same('★★★★ 偏好不同', brief(plan(['排表偏好｜姓名=假甲｜崗位=主席｜內容=多一次｜原文=x', '排表偏好｜姓名=假甲｜崗位=主席｜內容=少一次｜原文=y'])), ['CONFLICT', 'CONFLICT']);
  same('★★★★ 身分、暫時不做又加又解除', [brief(plan(['身分－加入｜姓名=假丙｜日期=2099-01-04｜內容=堂委', '身分－解除｜姓名=假丙｜日期=2099-01-18｜內容=堂委'])),
    brief(plan(['暫時不做－加入｜姓名=假丁｜崗位=主席｜日期=2099-01-04｜內容=休息', '暫時不做－解除｜姓名=假丁｜崗位=主席｜日期=2099-01-18']))], [['CONFLICT', 'CONFLICT'], ['CONFLICT', 'CONFLICT']]);

  const chain = plan(['名單－加入｜姓名=假戊｜崗位=領詩', '名單－移除｜姓名=假戊｜崗位=領詩', '預先安排｜姓名=假戊｜崗位=領詩｜日期=2099-01-25']);
  same('★★★★★★ 靠另一行才成立的行，那一行不執行時一併不執行', brief(chain), ['CONFLICT', 'CONFLICT', 'BAD']);
  const cross = g.planChatCommands_(state, sc.batch(['不能服侍－加入｜姓名=假乙｜崗位=全部｜日期=2099-01-18']) + '\n' + sc.batch(['預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-18'], 'B2'));
  check('★★★★★ 兩批之間也核對，並寫明批次編號', brief(cross).join() === 'CONFLICT,CONFLICT' && /和B2 第 1 行矛盾/.test(cross.rows[0].reason), cross.rows.map((r) => r.reason));

  const s2 = buildChatScene();
  s2.gas.apiSaveUnavailableGrid({ quarterId: '2099T1', changes: [{ personId: 'P9702', posts: [{ date: '2099-01-11', postIds: ['WORSHIP'] }] }] });
  const r2 = s2.plan(s2.batch(['預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-11', '預先安排｜姓名=假乙｜崗位=讀經｜日期=2099-01-11']));
  check('★★★★★★ 現有的不能服侍 ⇒ 不執行預先安排；只涉及該崗位', brief(r2).join() === 'CONFLICT,READY' && /現有資料：假乙 1 月 11 日已經登記了不能服侍/.test(r2.rows[0].reason), r2.rows);
}

console.log('\n=== EA5 已經是這樣 ===');
{
  const rows = ['名單－加入｜姓名=假甲｜崗位=領詩', '名單－移除｜姓名=假戊｜崗位=領詩', '預先安排｜姓名=假甲｜崗位=領詩｜日期=2099-01-04',
    '身分－加入｜姓名=假丙｜日期=2099-01-01至2099-01-31｜內容=堂委', '身分－解除｜姓名=假戊｜日期=2099-01-25｜內容=執事',
    '暫時不做－加入｜姓名=假丁｜崗位=主席｜日期=2099-01-01至2099-01-31｜內容=休息', '不能服侍－取消｜姓名=假甲｜崗位=全部｜日期=2099-01-11',
    '詩班獻詩｜日期=2099-01-11｜內容=取消', '合堂主日｜日期=2099-01-11｜內容=取消', '排表偏好｜姓名=假乙｜崗位=主席｜內容=多一次｜原文=x',
    '預先安排｜崗位=領詩｜日期=2099-01-11｜內容=清除'];
  const r = plan(rows);
  same('★★★★★★ 每一類「已經是這樣」都不用改', brief(r), rows.map(() => 'SAME'));
  check('★★★★★ 原因寫明「已經是這樣，不用改」', r.rows.every((x) => /^已經是這樣，不用改：/.test(x.reason)), r.rows.map((x) => x.reason));
  const p = r.payload;
  same('★★★★★★ 沒有任何東西要寫', [p.list, p.roles.adds, p.roles.updates, p.exclusions.adds, p.exclusions.updates, p.unavailable, p.choir, p.combined, p.preAssign, p.weights].map((x) => x.length), Array(10).fill(0));
  const dup = plan(['名單－加入｜姓名=假戊｜崗位=領詩', '名單－加入｜姓名=假戊｜崗位=領詩｜原文=再寫一次']);
  same('★★★★★ 同一件事寫了兩次 ⇒ 只寫一次', [brief(dup), dup.payload.list.length], [['READY', 'SAME'], 1]);
}

console.log('\n=== EA6 每一類動作 ===');
{
  const pay = (row) => { const r = plan([row]); return r.rows[0].status === 'READY' ? r.payload : r.rows[0]; };
  same('★★★★★★ 名單', pay('名單－加入｜姓名=假戊｜崗位=領詩、詩班').list, [{ personId: 'P9705', postId: 'CHOIR', eligible: true }, { personId: 'P9705', postId: 'WORSHIP', eligible: true }]);
  same('★★★★★ 名單移除「全部」⇒ 只移除本來在名單上的', pay('名單－移除｜姓名=假戊｜崗位=全部').list.map((x) => x.postId), ['CHAIR', 'FLOWER', 'READ']);
  const role = pay('身分－加入｜姓名=假甲｜日期=2099-01-01至2099-12-31｜內容=堂委').roles.adds[0];
  same('★★★★★★ 身分加入', [role.personId, role.roleCode, role.effectiveFrom, role.effectiveTo], ['P9701', 'COMMITTEE', '2099-01-01', '2099-12-31']);
  same('★★★★★ 身分解除＝只填生效至', pay('身分－解除｜姓名=假丙｜日期=2099-01-18｜內容=堂委').roles.updates.map((u) => [u.id, u.was, u.now]), [['R1', { effectiveTo: '' }, { effectiveTo: '2099-01-18' }]]);
  check('★★★★★ 沒有這個身分 ⇒ 不合格；沒有寫明身分 ⇒ 不合格', /現時沒有堂委身分/.test(one('身分－解除｜姓名=假甲｜日期=2099-01-18｜內容=堂委').reason)
    && /要寫「堂委」或「執事」/.test(one('身分－加入｜姓名=假甲｜日期=2099-01-18｜內容=長老').reason));
  check('★★★★★ 生效期部分重疊 ⇒ 不合格（介面的規則）', /生效期間重疊/.test(one('身分－加入｜姓名=假戊｜日期=2099-01-18至2099-02-28｜內容=執事').reason), one('身分－加入｜姓名=假戊｜日期=2099-01-18至2099-02-28｜內容=執事'));
  const ex = pay('暫時不做－加入｜姓名=假甲｜崗位=主席｜日期=2099-01-04起｜原文=膝傷').exclusions.adds[0];
  same('★★★★★★ 暫時不做加入（原因取自內容，沒有就用原文）', [ex.postIds, ex.reason, ex.effectiveFrom, ex.effectiveTo], [['CHAIR'], '膝傷', '2099-01-04', '']);
  check('★★★★★ 沒有原因 ⇒ 不合格', /沒有填原因/.test(one('暫時不做－加入｜姓名=假甲｜崗位=主席｜日期=2099-01-04').reason), one('暫時不做－加入｜姓名=假甲｜崗位=主席｜日期=2099-01-04'));
  same('★★★★★★ 暫時不做解除＝只填解除日', pay('暫時不做－解除｜姓名=假丁｜崗位=主席｜日期=2099-01-11').exclusions.updates.map((u) => [u.id, u.now]), [['X1', { effectiveTo: '2099-01-11' }]]);
  check('★★★★★ 解除日的說明和排表一致（當日仍然不排）', /當日仍然不排，翌日起可以再排/.test(one('暫時不做－解除｜姓名=假丁｜崗位=主席｜日期=2099-01-11').reason));
  check('★★★★★ 限制還未開始 ⇒ 不合格，不說成已經解除', /由 2099-06-01 才開始/.test(one('暫時不做－解除｜姓名=假庚｜崗位=讀經｜日期=2099-01-11').reason), one('暫時不做－解除｜姓名=假庚｜崗位=讀經｜日期=2099-01-11'));
  check('★★★★ 開始日不在這一季 ⇒ 不合格', /不在這一季之內/.test(one('暫時不做－加入｜姓名=假甲｜崗位=主席｜日期=2099-06-01起｜原文=x').reason));
  same('★★★★★★ 不能服侍（指定崗位）', pay('不能服侍－加入｜姓名=假乙｜崗位=讀經｜日期=2099-01-11').unavailable, [{ personId: 'P9702', add: [], remove: [], posts: [{ date: '2099-01-11', postIds: ['READ'] }] }]);
  const merged = plan(['不能服侍－加入｜姓名=假乙｜崗位=讀經｜日期=2099-01-11', '不能服侍－加入｜姓名=假乙｜崗位=主席｜日期=2099-01-11', '不能服侍－加入｜姓名=假乙｜崗位=全部｜日期=2099-01-25']);
  same('★★★★★★ 同一人幾行合成一次改動', merged.payload.unavailable, [{ personId: 'P9702', add: ['2099-01-25'], remove: [], posts: [{ date: '2099-01-11', postIds: ['READ', 'CHAIR'] }] }]);
  same('★★★★★ 詩班獻詩', pay('詩班獻詩｜日期=2099-01-11、2099-01-25').choir, [{ serviceDate: '2099-01-11', singing: true }, { serviceDate: '2099-01-25', singing: true }]);
  same('★★★★★ 合堂主日（種類及名稱）', pay('合堂主日｜日期=2099-01-11｜內容=合堂：宣教月').combined, [{ serviceDate: '2099-01-11', kind: 'COMBINED', name: '宣教月' }]);
  check('★★★★★ 沒有這個合堂種類 ⇒ 不合格並列出', /合堂、浸禮、堂慶/.test(one('合堂主日｜日期=2099-01-11｜內容=聯合崇拜').reason), one('合堂主日｜日期=2099-01-11｜內容=聯合崇拜'));
  check('★★★★ 設合堂時當日已有預先安排 ⇒ 寫明', /當日已有預先安排/.test(one('合堂主日｜日期=2099-01-04｜內容=合堂').reason), one('合堂主日｜日期=2099-01-04｜內容=合堂'));
  same('★★★★★★ 預先安排', pay('預先安排｜姓名=假丙｜崗位=領詩｜日期=2099-01-25').preAssign, [{ serviceDate: '2099-01-25', postId: 'WORSHIP', slotIndex: 1, personId: 'P9703', freeText: '' }]);
  check('★★★★★★ 不在名單上 ⇒ 不可以預先安排；同一批先加入名單就可以', /不在「領詩」的名單上/.test(one('預先安排｜姓名=假戊｜崗位=領詩｜日期=2099-01-25').reason)
    && brief(plan(['預先安排｜姓名=假戊｜崗位=領詩｜日期=2099-01-25', '名單－加入｜姓名=假戊｜崗位=領詩'])).join() === 'READY,READY');
  check('★★★★ 預先安排只限領詩、司琴等崗位；一行只可以一個主日', one('預先安排｜姓名=假甲｜崗位=主席｜日期=2099-01-25').status === 'BAD' && /分開寫一行/.test(one('預先安排｜姓名=假甲｜崗位=領詩｜日期=2099-01-11、2099-01-25').reason));
  const wt = (t) => (pay('排表偏好｜姓名=假甲｜崗位=主席｜內容=' + t + '｜原文=堂委決定').weights || [])[0];
  same('★★★★★★ 排表偏好的寫法', [wt('多一次'), wt('多1次'), wt('少兩次'), wt('固定約 2 次'), wt('固定兩次')].map((w) => w && [w.adjust, w.targetCount || 0]), [[1, 0], [1, 0], [-2, 0], [0, 2], [0, 2]]);
  check('★★★★★ 看不懂的偏好、沒有原文 ⇒ 不合格', /看不懂「多五次」/.test(one('排表偏好｜姓名=假甲｜崗位=主席｜內容=多五次｜原文=x').reason) && /一定要有原因/.test(one('排表偏好｜姓名=假甲｜崗位=主席｜內容=多一次').reason));

  const gen = plan(['生成初稿']);
  same('★★★★★★ 生成初稿自己一批 ⇒ 可以執行', [brief(gen), !!gen.generate], [['READY'], true]);
  const mix = plan(['生成初稿', '詩班獻詩｜日期=2099-01-11']);
  check('★★★★★★ 生成初稿和其他行同一批 ⇒ 不生成，寫明要分開', brief(mix).join() === 'BAD,READY' && /要自己一批/.test(mix.rows[0].reason) && mix.generate === null, mix.rows);
  const has = Object.assign({}, state, { versionNo: 0 });
  check('★★★★★ 已有版本 ⇒ 不可以再生成', /已經有第 0 版/.test(g.planChatCommands_(has, sc.batch(['生成初稿'])).rows[0].reason));
}

console.log('\n=== EA7 仍然欠甚麼 ===');
{
  const m = plan(['預先安排｜姓名=假乙｜崗位=領詩｜日期=2099-01-11', '合堂主日｜日期=2099-01-25']).missing;
  check('★★★★★★ 列出仍未有領詩的非合堂主日（計算執行之後）', m.indexOf('仍未有領詩：1 月 18 日') !== -1, m);
  check('★★★★★ 另一個可以預先安排的崗位亦列出', m.some((x) => x === '仍未有讀經：1 月 4 日、1 月 11 日、1 月 18 日'), m);
  const cut = plan(['假甲', '假乙', '假丙', '假丁', '假戊', '假庚'].map((n) => '名單－移除｜姓名=' + n + '｜崗位=主席')).missing;
  check('★★★★★★ 名單移除之後人手不足 ⇒ 列出（沿用現有人手檢查）', cut.some((x) => /^人手不足：「主席」.*名單上沒有人/.test(x)), cut);
  check('★★★★★ 沒有移除就沒有這一項', !plan(['詩班獻詩｜日期=2099-01-11']).missing.some((x) => /「主席」/.test(x)));
  const off = plan(['假甲', '假乙', '假丙', '假丁', '假戊', '假庚'].map((n) => '不能服侍－加入｜姓名=' + n + '｜崗位=主席｜日期=2099-01-18')).missing;
  check('★★★★★ 執行之後全部人不能服侍 ⇒ 列出', off.some((x) => /^人手不足：「主席」/.test(x)), off);
}

console.log('\n=== EA8 只讀；不顯示人員編號 ===');
{
  const names = [sc.S.ELIGIBILITY, sc.S.ROLES, sc.S.PERSON_POST_EXCLUSIONS, sc.S.UNAVAILABLE, sc.S.SERVICE_DATES, sc.S.PRE_ASSIGNMENTS, sc.S.PERSON_POST_WEIGHT, sc.S.AUDIT_LOG];
  const before = names.map(sc.sheetText);
  const all = sc.plan(sc.batch(['名單－加入｜姓名=假戊｜崗位=領詩', '身分－加入｜姓名=假甲｜日期=2099-01-01至2099-12-31｜內容=堂委', '不能服侍－加入｜姓名=假乙｜崗位=讀經｜日期=2099-01-11',
    '預先安排｜姓名=假丙｜崗位=領詩｜日期=2099-01-25', '名單－加入｜姓名=假辛｜崗位=領詩', '預先安排｜姓名=假戊｜崗位=讀經｜日期=2099-01-12', '名單－加入｜姓名=P9701｜崗位=詩班']));
  same('★★★★★★ 核對時一格都沒有寫', names.map(sc.sheetText), before);
  check('★★★★★★ 原因全部寫中文姓名和崗位，沒有人員編號或崗位代號', all.rows.slice(0, 6).every((r) => !/P97\d\d|WORSHIP|READ|CHAIR/.test(r.reason)), all.rows.map((r) => r.reason));
  same('★★★★ 用人員編號當姓名 ⇒ 不接受', all.rows[6].status, 'BAD');
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : '\n有 ' + fail + ' 項失敗');
process.exitCode = fail === 0 ? 0 : 1;
