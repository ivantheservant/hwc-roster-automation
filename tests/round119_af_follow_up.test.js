// 第一百一十九輪批次 AF 組：排不到人時，幹事只看畫面就知道是哪一格、為甚麼、可以怎樣做。
// 執行方式：node tests/round119_af_follow_up.test.js（資料全部虛構）
//
//   AF1 影音組合找不到共同主日：一句說明＋逐日原因（寫明是哪一位）；崗位有留空才用警告
//   AF2 整個崗位名單同日不能服侍：逐格原因統計；填好之後消失
//   AF3 連續兩週只有一人可以：列入「為免留空而這樣安排」；「盡量」規則只有總數
//   AF4 接線：由工作表按最新一版即時計算；只讀
//   AF5 畫面：完成窗、狀態卡、確認窗
const fs = require('fs');
const path = require('path');
const { loadGasSource, FILES_FOR_GENERATOR } = require('./helpers/gas_loader');
const { loadUiScripts, StubNode } = require('./helpers/ui_loader.js');
const D = require('./helpers/round118_data');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 1200)));
  if (!ok) failed++;
}
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有跑完'); process.exitCode = 1; } });
const J = JSON.stringify;
const gas = loadGasSource(FILES_FOR_GENERATOR.concat(['RosterFollowUp.gs']));
const T = gas.COLUMNS.POST_TEAMS;
const A1 = 'P9001'; const B1 = 'P9009';
const away = (c, ids, from, to) => { c.unavailable = c.unavailable.concat(D.M.buildUnavailable(ids, from, to || from)); };
const human = (d) => Number(d.slice(5, 7)) + ' 月 ' + Number(d.slice(8)) + ' 日';

function ctxOf(change, teams) {
  const c = D.contextOf(gas, { randomSeed: 5, scoreTieEpsilon: 3 });
  c.peopleById[A1].nameTC = '假甲'; c.peopleById[B1].nameTC = '假乙';
  c.choirGroupPostId = 'CHOIR'; c.eligibility.byPost.CHOIR = []; c.choirSundayAllowed = {}; c.backingSingers = []; c.worshipPostId = 'WORSHIP';
  c.sameDayExclusivePostIds = ['WORSHIP'];
  if (teams !== false) {
    c.teams = gas.normalizePostTeams_([
      { [T.TEAM_ID]: 'AV', [T.PERSON_ID]: A1, [T.POST_IDS]: 'AUDIO,VIDEO', [T.PER_MONTH]: 1, [T.OUTSIDE_TEAM_LEVEL]: 'HARD' },
      { [T.TEAM_ID]: 'AV', [T.PERSON_ID]: B1, [T.POST_IDS]: 'PPT', [T.PER_MONTH]: 1, [T.OUTSIDE_TEAM_LEVEL]: 'SOFT' }]);
    [['AUDIO', A1], ['VIDEO', A1], ['PPT', B1]].forEach((x) => { if (c.eligibility.byPost[x[0]].indexOf(x[1]) === -1) c.eligibility.byPost[x[0]].push(x[1]); });
  }
  if (change) change(c);
  c.quotaByPerson = gas.computePersonQuotas_(c.eligibility, c.peopleById, c.serviceDates, c.posts, c.rules, c.maxPerQuarterDefault);
  return c;
}
const nameOfPost = (c, id) => gas.findPost_(c.posts, id).postNameTC;

console.log('\n=== AF1 影音組合找不到共同主日 ===');
{
  let days;
  const block = (c) => {
    days = c.serviceDates.filter((d) => d.serviceDate.slice(5, 7) === '02').map((d) => d.serviceDate);
    // 第一個主日：甲已預先安排領詩；第二個：兩位都不能服侍；第三個：甲不能服侍、乙預先安排領詩；最後一個：詩班獻詩（兩位都是詩班）
    c.preAssignments = c.preAssignments || {};
    const pre = (d, p) => { c.preAssignments[gas.cellKey_(d, 'WORSHIP', 1)] = { serviceDate: d, postId: 'WORSHIP', slotIndex: 1, personId: p, freeText: '' }; };
    pre(days[0], A1);
    away(c, [A1, B1], days[1]);
    away(c, [A1], days[2]); pre(days[2], B1);
    c.eligibility.byPost.CHOIR = [A1, B1];
    c.serviceDates.filter((d) => d.serviceDate === days[3])[0].choirSinging = true;
  };
  const c = ctxOf(block);
  const r = gas.buildRoster_(c);
  const f = gas.buildRosterFollowUp_(c, r.assignments);
  const note = f.teamNotes[0] || {};
  const posts = ['AUDIO', 'VIDEO', 'PPT'].map((id) => nameOfPost(c, id)).join('、');
  check('★★★★★★ 崗位全部有人 ⇒ 一句說明，寫名字，不寫組合代號', f.teamNotes.length === 1 && note.warn === false
    && note.text === '假甲、假乙在 2 月沒有兩人都可以的主日，所以這個月沒有安排他們一起事奉。' + posts + '已由其他人擔任，沒有留空。' && !/AV/.test(J(f)), f.teamNotes);
  check('★★★★★★ 逐日原因寫明是哪一位', J(note.days) === J([human(days[0]) + '：假甲' + nameOfPost(c, 'WORSHIP'), human(days[1]) + '：假甲、假乙不能服侍',
    human(days[2]) + '：假甲不能服侍；假乙' + nameOfPost(c, 'WORSHIP'), human(days[3]) + '：詩班獻詩']), note.days);
  check('★★★★★ 沒有排不到人的格', f.gaps.length === 0, f.gaps);

  // FIXTURE-OK: 和 buildRoster_() 找不到人時寫的一樣（SKIPPED＋HARD_ELIGIBILITY）
  const holes = r.assignments.map((a) => (a.serviceDate === days[1] && a.postId === 'AUDIO')
    ? Object.assign({}, a, { personId: '', personName: '', assignSource: 'SKIPPED', ruleFlags: [gas.RULE_IDS.ELIGIBILITY] }) : a);
  const w = gas.buildRosterFollowUp_(c, holes).teamNotes[0];
  check('★★★★★★ 該月有一格留空 ⇒ 改寫哪一格留空，用警告', w.warn === true && /其中 2 月 \d+ 日的/.test(w.text) && w.text.indexOf(human(days[1]) + '的' + nameOfPost(c, 'AUDIO') + '留空。') !== -1
    && w.text.indexOf('沒有留空') === -1, w);

  const two = gas.buildRosterFollowUp_(ctxOf((x) => { block(x); x.serviceDates.filter((d) => d.serviceDate.slice(5, 7) === '03').forEach((d) => away(x, [B1], d.serviceDate)); }), []).teamNotes;
  check('★★★★★ 空表：每個組合仍然只有一句，月份合併', two.length === 1 && /在 1 月、2 月、3 月/.test(two[0].text), two);
  const c2 = ctxOf((x) => { block(x); x.serviceDates.filter((d) => d.serviceDate.slice(5, 7) === '03').forEach((d) => away(x, [B1], d.serviceDate)); });
  const n2 = gas.buildRosterFollowUp_(c2, gas.buildRoster_(c2).assignments).teamNotes[0];
  check('★★★★★★ 兩個月 ⇒「在 2 月、3 月……這兩個月」', n2.text.indexOf('假甲、假乙在 2 月、3 月沒有兩人都可以的主日，所以這兩個月沒有安排他們一起事奉。') === 0, n2.text);
  const c3 = ctxOf(null);
  check('★★★★★ 每月都有一起事奉 ⇒ 沒有提示', gas.buildRosterFollowUp_(c3, gas.buildRoster_(c3).assignments).teamNotes.length === 0);
  const c4 = ctxOf((x) => { x.eligibility.byPost.CHAIR = [B1]; ['CHAIR', 'PPT'].forEach((id) => { gas.findPost_(x.posts, id).mutexGroup = 'TEST'; }); });
  const n4 = gas.buildRosterFollowUp_(c4, gas.buildRoster_(c4).assignments).teamNotes[0];
  check('★★★★★★ 名單上可以而沒有安排到 ⇒ 不可以寫「沒有兩人都可以的主日」', !!n4 && n4.text.indexOf('沒有兩人都可以') === -1 && /沒有安排到一起事奉。/.test(n4.text), n4);
}

console.log('\n=== AF2 整個崗位名單同日不能服侍 ===');
{
  let day; let pool;
  const c = ctxOf((x) => {
    day = x.serviceDates[5].serviceDate;
    x.eligibility.byPost.AUDIO = x.eligibility.byPost.AUDIO.filter((id) => id !== A1).slice(0, 3).concat([A1]);
    pool = x.eligibility.byPost.AUDIO;
    away(x, pool.slice(0, 2), day);
    x.preAssignments = { [gas.cellKey_(day, 'WORSHIP', 1)]: { serviceDate: day, postId: 'WORSHIP', slotIndex: 1, personId: pool[2], freeText: '' } };
    away(x, [B1], day);
  });
  const r = gas.buildRoster_(c);
  const f = gas.buildRosterFollowUp_(c, r.assignments);
  const g = f.gaps.filter((x) => x.serviceDate === day && x.postId === 'AUDIO')[0];
  check('★★★★★★ 逐格列出日期、崗位及原因統計', !!g && g.label === human(day) + '　' + nameOfPost(c, 'AUDIO')
    && g.reason === '名單上 4 人：2 人不能服侍、1 人當日已安排' + nameOfPost(c, 'WORSHIP') + '、1 人只在影音組合週事奉。', g);
  check('★★★★★ 逐人情況（展開時看）', !!g && g.people.length === 4 && g.people.indexOf('假甲：只在影音組合週事奉') !== -1, g && g.people);
  check('★★★★★ 和 summariseBlankAssignments_() 的格數一致', f.gaps.length === gas.summariseBlankAssignments_(r.assignments).genuineGapCount);
  // FIXTURE-OK: 幹事在職事表填名單以外的人、儲存之後就是這個樣子（MANUAL、只有名字）
  const filled = r.assignments.map((a) => (a.serviceDate === day && a.postId === 'AUDIO') ? Object.assign({}, a, { personName: '臨時幫手', assignSource: 'MANUAL' }) : a);
  check('★★★★★★ 填了名字（包括名單以外的人）⇒ 那一格不再列出', !gas.buildRosterFollowUp_(c, filled).gaps.some((x) => x.serviceDate === day && x.postId === 'AUDIO'));
  const freed = Object.assign({}, c, { unavailable: c.unavailable.filter((u) => u.personId !== pool[0] || u.dateFrom !== day) });
  const g2 = gas.buildRosterFollowUp_(freed, r.assignments).gaps.filter((x) => x.serviceDate === day && x.postId === 'AUDIO')[0];
  check('★★★★★★ 其中一位取消不能服侍之後 ⇒ 即時寫「1 人當日可以做」', /1 人當日可以做/.test(g2.reason) && /1 人不能服侍/.test(g2.reason), g2.reason);
  const none = Object.assign({}, c, { eligibility: Object.assign({}, c.eligibility, { byPost: Object.assign({}, c.eligibility.byPost, { AUDIO: [] }) }) });
  check('★★★★ 名單上沒有人', gas.buildRosterFollowUp_(none, r.assignments).gaps.filter((x) => x.postId === 'AUDIO' && x.serviceDate === day)[0].reason === '名單上沒有人。');
}

console.log('\n=== AF3 為免留空而違反「除非人手不足」的規則 ===');
{
  let d1; let d2; let only;
  const c = ctxOf((x) => {
    d1 = x.serviceDates[6].serviceDate; d2 = x.serviceDates[7].serviceDate;
    gas.findPost_(x.posts, 'AUDIO').allowConsecutive = 'AVOID';
    only = x.eligibility.byPost.AUDIO[0];
    away(x, x.eligibility.byPost.AUDIO.slice(1), d1, d2);
    away(x, [only], x.serviceDates[5].serviceDate);
  }, false);
  const r = gas.buildRoster_(c);
  const at = (d) => r.assignments.filter((a) => a.serviceDate === d && a.postId === 'AUDIO')[0].personId;
  const f = gas.buildRosterFollowUp_(c, r.assignments);
  check('（前提）兩週都是同一人', at(d1) === only && at(d2) === only);
  const line = human(d2) + '　' + nameOfPost(c, 'AUDIO') + '：' + c.peopleById[only].nameTC + '（連續兩個主日做同一個崗位）';
  check('★★★★★★ 逐格列出日期、崗位、姓名、規則', f.accepted.indexOf(line) !== -1, f.accepted);
  check('★★★★★ 只有第二週違反', !f.accepted.some((x) => x.indexOf(human(d1) + '　' + nameOfPost(c, 'AUDIO')) === 0), f.accepted);
  // FIXTURE-OK: 只改來源，用來分辨系統排的和人手填的
  const manual = r.assignments.map((a) => (a.serviceDate === d2 && a.postId === 'AUDIO') ? Object.assign({}, a, { assignSource: 'MANUAL' }) : a);
  check('★★★★★ 人手填的格不列（不是系統的安排）', gas.buildRosterFollowUp_(c, manual).accepted.indexOf(line) === -1);
  const cell = r.assignments.filter((a) => a.serviceDate === d2 && a.postId === 'AUDIO')[0];
  const st = gas.followUpStateBuilder_(c, r.assignments)(cell);
  check('★★★★★ 重建的狀態不計那一格自己（當日崗位、當季次數）', (st.weekByPerson[only] || []).indexOf('AUDIO') === -1
    && (st.quarterCount[only] || 0) === r.assignments.filter((a) => a.personId === only).length - 1, st.weekByPerson[only]);
  const softIds = Object.keys(c.rules).filter((id) => gas.ruleLevelOf_(c.rules, id) === 'SOFT' && String(c.rules[id].OnViolation).toUpperCase() !== 'IGNORE');
  const want = r.assignments.filter((a) => a.personId && a.ruleFlags.some((id) => softIds.indexOf(id) !== -1)).length;
  check('★★★★★ 「盡量」規則只有總數', f.softCount === want && !JSON.stringify(f.accepted).match(/SOFT_/), [f.softCount, want]);
}

console.log('\n=== AF4 接線 ===');
{
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  const g2 = loadGasSource(FILES_FOR_GENERATOR.concat(['RosterFollowUp.gs']));
  const c = ctxOf(null); const r = gas.buildRoster_(c);
  const C = g2.COLUMNS.ROSTER_ASSIGNMENTS;
  const rows = [];
  const put = (v, list) => list.forEach((a) => rows.push({ // FIXTURE-OK: 由 buildRoster_() 的真結果逐欄轉成 RosterAssignments 的行
    [C.QUARTER_ID]: 'Q', [C.VERSION_NO]: v, [C.SERVICE_DATE]: a.serviceDate, [C.POST_ID]: a.postId, [C.SLOT_INDEX]: a.slotIndex,
    // FIXTURE-OK: 由 buildRoster_() 的真結果逐欄轉成 RosterAssignments 的行
    [C.PERSON_ID]: a.personId, [C.PERSON_NAME_SNAPSHOT]: a.personName, [C.ASSIGN_SOURCE]: a.assignSource, [C.RULE_FLAGS]: a.ruleFlags.join(',') }));
  // FIXTURE-OK: 和 buildRoster_() 找不到人時寫的一樣
  const hole = r.assignments.map((a, i) => (a.postId === 'AUDIO' && a.serviceDate === c.serviceDates[2].serviceDate) ? Object.assign({}, a, { personId: '', personName: '', ruleFlags: ['HARD_ELIGIBILITY'] }) : a);
  put(0, hole); put(1, r.assignments);
  let latest = 0; const allowed = [];
  g2.buildGeneratorContext_ = () => c; g2.readSheet_ = () => rows; g2.getConfig_ = (k, d) => d; g2.toDateString_ = (x) => x;
  g2.findLatestVersionNo_ = () => latest; g2.beginSheetReadMemo_ = () => {}; g2.endSheetReadMemo_ = () => {};
  g2.assertWebAppRequestAllowed_ = (n) => allowed.push(n);
  check('★★★★★★ 第 0 版有一格留空 ⇒ 列出', g2.apiGetRosterFollowUp('Q').gaps.length === 1 && g2.apiGetRosterFollowUp('Q').versionNo === 0);
  latest = 1;
  check('★★★★★★ 儲存之後最新是第 1 版（已填）⇒ 消失', g2.apiGetRosterFollowUp('Q').gaps.length === 0);
  latest = -1;
  check('★★★★ 未有版本 ⇒ null；只可查看的人也可以看', g2.apiGetRosterFollowUp('Q') === null && allowed[0] === 'apiGetRosterFollowUp' && /'apiGetRosterFollowUp'/.test(src('WebApp.gs')));
  g2.buildGeneratorContext_ = () => { throw new Error('讀不到'); };
  check('★★★★★★ 計算失敗不影響已經成功的生成', g2.readRosterFollowUpSafe_('Q', 0).error === '讀不到');
}

console.log('\n=== AF5 畫面 ===');
(async () => {
  const FILES = ['Script.html', 'ScriptZone1.html', 'ScriptZone2.html', 'ScriptZone3.html', 'ScriptRosterFollowUp.html'];
  const ui = loadUiScripts(FILES);
  const textOf = (n) => (n.childNodes || n.children || []).reduce((t, x) => t + textOf(x), '') || String(n.textContent || '');
  const all = (n, out) => { out = out || []; out.push(n); (n.childNodes || n.children || []).forEach((x) => all(x, out)); return out; };
  const shown = (nodes) => nodes.filter(Boolean).map(textOf).join('\n');
  const classes = (nodes) => nodes.filter(Boolean).reduce((o, n) => o.concat(all(n).map((x) => x.className || '')), []).join(' ');
  const clean = { gaps: [], accepted: [], softCount: 0, teamNotes: [] };
  const ok = ui.generateFollowUpNodes_(clean, 0, '');
  check('★★★★★★ 全部正常 ⇒ 只有「全部排好。」', ok.length === 1 && shown(ok) === '全部排好。', shown(ok));
  const note = { text: '甲、乙在 2 月沒有兩人都可以的主日。', warn: false, days: ['2 月 7 日：甲領詩'] };
  const t = ui.generateFollowUpNodes_(Object.assign({}, clean, { teamNotes: [note] }), 0, '');
  check('★★★★★★ 組合說明用普通字，不用警告樣式；原因可以展開', /全部排好/.test(shown(t)) && /看原因/.test(shown(t)) && /2 月 7 日：甲領詩/.test(shown(t)) && !/warn/.test(classes(t)), classes(t));
  check('★★★★★ 有留空 ⇒ 警告樣式', /warn-head/.test(classes(ui.teamNoteNodes_([Object.assign({}, note, { warn: true })]))));
  const gap = { serviceDate: '2099-02-08', postId: 'AUDIO', slotIndex: 1, label: '2 月 8 日　音響', reason: '名單上 7 人：7 人不能服侍。', people: ['甲：不能服侍'] };
  const bad = Object.assign({}, clean, { gaps: [gap], accepted: ['2 月 15 日　錄影：乙（連續兩個主日做同一個崗位）'], softCount: 9 });
  const b = ui.generateFollowUpNodes_(bad, 1, 'https://example.test/sheet');
  const bt = shown(b);
  check('★★★★★★ 完成窗：該格、原因、三個做法、位置', /有 1 格排不到人/.test(bt) && /2 月 8 日　音響：名單上 7 人：7 人不能服侍。/.test(bt) && !/全部排好/.test(bt)
    && /1\. 請名單上其中一位改期：在〔不能服侍的日期〕取消那一日，然後按〔請系統幫我調整〕。/.test(bt) && /2\. 在名單加人：按〔開啟事奉人員名單〕/.test(bt)
    && /3\. 直接在職事表那一格填名字，按〔檢查我的改動〕，再按〔儲存〕。不在這個崗位名單的人，要勾「保留我的安排」；人員名單完全沒有的人，可以選「這一季臨時幫手」。/.test(bt), bt);
  const labels = b.reduce((o, n) => o.concat(all(n)), []).filter((n) => /^(button|a)$/i.test(n.tagName || '')).map(textOf);
  check('★★★★★ 完成窗有按鈕', J(labels) === J(['不能服侍的日期', '開啟事奉人員名單', '開啟職事表填名字']), labels);
  check('★★★★★ 為免留空的安排逐格列出，寫明可以接受就不用處理；盡量規則只有總數', /系統為免留空而這樣安排，可以接受就不用處理/.test(bt) && /錄影：乙（連續/.test(bt) && /另有 9 格未能完全做到「盡量」的規則，不用處理。/.test(bt), bt);
  check('★★★★★ 計算失敗 ⇒ 仍然寫明有幾多格，不會寫「全部排好」', /有 2 格排不到人/.test(shown(ui.generateFollowUpNodes_({ error: 'x' }, 2, ''))) && !/全部排好/.test(shown(ui.generateFollowUpNodes_(null, 0, ''))));

  const status = ui.document.getElementById('statusText') || new StubNode('div');
  let box = null;
  ui.followUpBox_ = () => { if (!box) box = ui.make('div', {}); return box; };
  let answer = { gaps: [gap], accepted: [], softCount: 3, teamNotes: [] }; const calls = [];
  ui.callServer = async (api, q) => { calls.push([api, q]); if (answer instanceof Error) throw answer; return answer; };
  const dash = (v) => ({ quarterId: '2099T1', latestVersion: v === null ? null : { versionNo: v } });
  await ui.loadRosterFollowUp_(dash(0));
  check('★★★★★★ 狀態卡列出該格、原因及做法；不列「為免留空」及總數；不重複主畫面的按鈕', box.hidden === false && /2 月 8 日　音響/.test(textOf(box)) && /可以選其中一個做法/.test(textOf(box))
    && !/盡量/.test(textOf(box)) && all(box).filter((n) => /^button$/i.test(n.tagName || '')).length === 0, textOf(box));
  answer = clean;
  await ui.loadRosterFollowUp_(dash(1));
  check('★★★★★★ 填好並儲存（新一版）⇒ 消失', box.hidden === true && textOf(box) === '', textOf(box));
  const n = calls.length;
  await ui.loadRosterFollowUp_(dash(null));
  check('★★★★ 未有版本 ⇒ 不讀、不顯示', calls.length === n && box.hidden === true);
  answer = new Error('超時');
  await ui.loadRosterFollowUp_(dash(1));
  check('★★★★★ 讀不到 ⇒ 寫明查不到，不當作沒有問題', box.hidden === false && /暫時查不到有沒有排不到人的格/.test(textOf(box)), textOf(box));
  // 遲來的回覆不可以蓋過新季度
  let release; ui.callServer = () => new Promise((res) => { release = () => res({ gaps: [gap], accepted: [], softCount: 0, teamNotes: [] }); });
  const late = ui.loadRosterFollowUp_(dash(2));
  ui.callServer = async () => clean;
  await ui.loadRosterFollowUp_({ quarterId: '2099T2', latestVersion: { versionNo: 0 } });
  release(); await late;
  check('★★★★★ 換了季度之後，遲來的回覆不理會', !/音響/.test(textOf(box)), textOf(box));

  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', f), 'utf8');
  check('★★★★★ 載入狀態卡之後才讀；畫面已載入這個檔', /renderTop\(dashboardState_\);\n[^\n]*\n    if \(typeof loadRosterFollowUp_ === 'function'\) loadRosterFollowUp_\(dashboardState_\);/.test(read('Script.html')) && /includeHtml\('ui\/ScriptRosterFollowUp'\)/.test(read('Index.html')));

  // 確認窗：可以指明主日的逐個列出
  const c = ctxOf((x) => away(x, x.eligibility.byPost.AUDIO, x.serviceDates[4].serviceDate), false);
  const st = gas.computeStaffingCheck_(c);
  const wk = (st.posts.filter((p) => p.postId === 'AUDIO')[0] || { blankWeeks: [] }).blankWeeks;
  check('★★★★★ 人手檢查：全部不能服侍的主日可以指明日期；上限引致的不可以', wk.length === 1 && wk[0].serviceDate === c.serviceDates[4].serviceDate && wk[0].dateSpecific === true
    && gas.STAFFING_DATE_REASONS.indexOf('POST_MAX') === -1, st.posts);
  const z1 = read('ScriptZone1.html');
  check('★★★★★ 生成確認窗列出那個主日及做法', /filter\(\(w\) => w\.dateSpecific\)/.test(z1) && /也可以先生成，之後直接在職事表那一格填名字。/.test(z1));

  finished = true;
  console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
  process.exitCode = failed === 0 ? 0 : 1;
})();
