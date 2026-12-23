// 第一百二十三輪批次 EC 組：〔貼上指令〕畫面及〔複製現況〕。
// 執行方式：node tests/round123_ec_chat_window.test.js
//
//   EC1 現況資料：七個部分、和介面同一來源、未生成／已生成
//   EC2 ⚠️ 最重要：不可以有電郵、電話、連結、token、試算表編號、人員編號、不能服侍的原因
//   EC3 畫面：入口、核對、總結及次序、改了文字要重新核對、執行、〔複製結果〕、瀏覽器不准複製
//   EC4 「生成初稿」和第 1 步〔生成〕同一組畫面；仍有未處理的指令 ⇒ 先問
// 畫面測試直接接上真的伺服器函式（同一個模擬試算表），不另外寫假回覆。假 ID（P97xx）、假名、假季度。

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { buildChatScene } = require('./helpers/chat_scene.js');
const { loadUiScripts, StubNode } = require('./helpers/ui_loader.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 2500));
}
const same = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want });
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有跑完'); process.exitCode = 1; } });

const ALL_GS = fs.readdirSync(path.join(__dirname, '..', 'src')).filter((f) => /\.gs$/.test(f));
const probe = buildChatScene();
const C = probe.C; const S = probe.S;
const X = C.PERSON_POST_EXCLUSIONS; const R = C.ROLES; const P = C.PRE_ASSIGNMENTS; const W = C.PERSON_POST_WEIGHT; const U = C.UNAVAILABLE;
const SECRET = ['秘密原因甲', '秘密原因乙', '秘密原因丙', '秘密原因丁', '秘密原因戊'];
function scene(config) {
  const sc = buildChatScene({
    extraFiles: ALL_GS,
    config: Object.assign({ SCRIPT_ACCOUNT_EMAIL: ['p9702@example.invalid', 'STR'] }, config || {}),
    roles: [{ [R.ROLE_ASSIGNMENT_ID]: 'R1', [R.PERSON_ID]: 'P9703', [R.ROLE_CODE]: 'COMMITTEE', [R.EFFECTIVE_FROM]: '2098-01-01', [R.ACTIVE]: true, [R.NOTES]: SECRET[0] },
      { [R.ROLE_ASSIGNMENT_ID]: 'R2', [R.PERSON_ID]: 'P9704', [R.ROLE_CODE]: 'COMMITTEE', [R.EFFECTIVE_FROM]: '2097-01-01', [R.EFFECTIVE_TO]: '2097-12-31', [R.ACTIVE]: true }],
    exclusions: [{ [X.EXCLUSION_ID]: 'X1', [X.PERSON_ID]: 'P9704', [X.POST_ID]: 'CHAIR', [X.REASON]: SECRET[1], [X.EFFECTIVE_FROM]: '2098-06-01', [X.ACTIVE]: true, [X.NOTES]: SECRET[2] },
      { [X.EXCLUSION_ID]: 'X2', [X.PERSON_ID]: 'P9705', [X.POST_ID]: 'CHAIR', [X.REASON]: SECRET[1], [X.EFFECTIVE_FROM]: '2099-01-01', [X.ACTIVE]: false }],
    preAssign: [{ [P.QUARTER_ID]: '2099T1', [P.SERVICE_DATE]: '2099-01-04', [P.POST_ID]: 'WORSHIP', [P.SLOT_INDEX]: 1, [P.PERSON_ID]: 'P9701' }],
    weights: [{ [W.WEIGHT_ID]: 'W1', [W.PERSON_ID]: 'P9702', [W.POST_ID]: 'CHAIR', [W.ADJUST]: 1, [W.REASON]: SECRET[3], [W.EFFECTIVE_FROM]: '2099-01-01', [W.EFFECTIVE_TO]: '2099-01-31', [W.ACTIVE]: true, [W.CREATED_AT]: '2098-12-01 09:00:00' }]
  });
  const un = sc.ss.getSheetByName(S.UNAVAILABLE);
  const head = un.getRange(2, 1, 1, un.getLastColumn()).getValues()[0];
  sc.appendRows(sc.ss, S.UNAVAILABLE, head, [
    { [U.UNAVAILABLE_ID]: 'U1', [U.PERSON_ID]: 'P9705', [U.DATE_FROM]: '2099-01-11', [U.DATE_TO]: '2099-01-11', [U.STATUS]: 'ACTIVE', [U.APPLIES_TO]: 'ALL', [U.REASON]: SECRET[4] },
    { [U.UNAVAILABLE_ID]: 'U2', [U.PERSON_ID]: 'P9702', [U.DATE_FROM]: '2099-01-18', [U.DATE_TO]: '2099-01-18', [U.STATUS]: 'ACTIVE', [U.APPLIES_TO]: 'POSTS', [U.POST_IDS]: 'READ', [U.REASON]: SECRET[4] }]);
  return sc;
}
const partOf = (text, title) => { const i = text.indexOf('【' + title + '】'); const j = text.indexOf('\n\n【', i); return i === -1 ? '' : text.slice(i, j === -1 ? undefined : j); };
const generate = (sc) => sc.gas.apiGenerateDraftExecute_locked_('2099T1');

console.log('\n=== EC1 現況資料 ===');
const sc1 = scene();
const before = sc1.gas.apiGetChatSituation('2099T1');
{
  const t = before.text;
  same('★★★★★★ 七個部分齊全，次序固定', (t.match(/^【.+】$/gm) || []), ['【現況】', '【指令】', '【現時職事表】', '【每人事奉】', '【參考資料】', '【現時資料】', '【規則】']);
  check('★★★★ 沒有任何一部分讀不到', t.indexOf('暫時讀不到') === -1 && before.length === t.length, t);
  const now = partOf(t, '現況');
  check('★★★★★★ 測試模式、所選季度、下一季、更新時間', /模式｜測試模式/.test(now) && /季度｜2099T1（[^）]+）｜[^\n]*未生成｜介面現時選擇/.test(now) && /季度｜2099T2/.test(now) && /更新時間｜2098-12-10/.test(now), now);
  check('★★★★★ 未生成 ⇒ 第 1 至 3 步都未完成，職事表寫「未生成」', /第 1 步 生成職事表｜⬜/.test(now) && /第 2 步 [^\n]*⬜/.test(now) && /第 3 步 [^\n]*⬜/.test(now)
    && partOf(t, '現時職事表') === '【現時職事表】\n未生成' && partOf(t, '每人事奉') === '【每人事奉】\n未生成', now);
  check('★★★★★★ 堂委只列這一季在任的人；系統管理員寫姓名', /^堂委｜假丙$/m.test(now) && /^執事｜（沒有）$/m.test(now) && /^系統管理員｜假乙$/m.test(now), now);
  const ref = partOf(t, '參考資料');
  check('★★★★★ 人員中英文名、崗位、主日、聖餐、動作', /假甲 Gap Test/.test(ref) && ref.indexOf('假停用') === -1 && /崗位｜主席、讀經、領詩/.test(ref) && /2099-01-04（聖餐）、2099-01-11、/.test(ref) && /名單－加入、/.test(ref) && /生成初稿/.test(ref), ref);
  const data = partOf(t, '現時資料');
  check('★★★★★★ 名單、身分、暫時不做（已停用的不列）', /名單｜領詩｜假甲、假乙、假丙/.test(data) && /身分｜假丙｜堂委｜2098-01-01至沒有結束日/.test(data)
    && /暫時不做｜假丁｜主席｜2098-06-01至沒有結束日/.test(data) && (data.match(/暫時不做｜/g) || []).length === 1 && (data.match(/身分｜/g) || []).length === 1, data);
  check('★★★★★★ 不能服侍分開寫全部崗位及部分崗位', /不能服侍｜假戊｜2099-01-11 全部/.test(data) && /不能服侍｜假乙｜2099-01-18 讀經/.test(data), data);
  check('★★★★★ 預先安排、排表偏好', /預先安排｜2099-01-04｜領詩｜假甲/.test(data) && /排表偏好｜假乙｜主席｜多一次/.test(data), data);
  const rules = partOf(t, '規則').split('\n').slice(1);
  check('★★★★★ 規則由審閱表資料產生，每行都有註明', rules.length > 5 && rules.every((r) => /^(一定遵守|除非人手不足，否則遵守|盡量)｜/.test(r)), rules);
  const built = sc1.gas.buildRuleReviewSheetRows_(sc1.gas.readSheet_(S.RULE_SETTINGS), null, sc1.gas.buildRuleReviewContext_());
  same('★★★★★ 規則數目和規則審閱表相同', rules.length, built.meta.filter(Boolean).length);
}
generate(sc1);
{
  const g = sc1.gas;
  const t = g.apiGetChatSituation('2099T1').text;
  const now = partOf(t, '現況');
  const dash = g.apiGetDashboardState('2099T1');
  check('★★★★★★ 已生成 ⇒ 第 1 步完成；第 2 步和〔儲存〕按鈕同一來源', /第 1 步 生成職事表｜✅/.test(now) && dash.buttons.save.hasWork === false && /第 2 步 [^\n]*✅/.test(now) && /最新是第 0 版/.test(now), now);
  check('★★★★★★ 第 0 步和介面同一個數字', dash.preQuarter.undoneItemCount > 0 && /第 0 步 開季前準備｜⬜/.test(now)
    && dash.preQuarter.items.filter((i) => i.count > 0).every((i) => now.indexOf(i.label + ' ' + i.count) !== -1), now);
  const A = C.ROSTER_ASSIGNMENTS;
  const rows = g.readSheet_(S.ROSTER_ASSIGNMENTS);
  const roster = partOf(t, '現時職事表').split('\n').slice(1);
  check('★★★★★★ 職事表每主日一行，和 RosterAssignments 逐格相同', roster.length === 4 && rows.length > 0 && rows.every((r) => {
    const line = roster.filter((x) => x.indexOf(g.toDateString_(r[A.SERVICE_DATE], sc1.TZ)) === 0)[0] || '';
    const post = g.readPostsNormalized_().filter((p) => p.postId === r[A.POST_ID])[0].postNameTC;
    return line.indexOf('｜' + post + '=' + (r[A.PERSON_NAME_SNAPSHOT] || '（未填）')) !== -1;
  }), roster);
  const people = partOf(t, '每人事奉');
  const mine = rows.filter((r) => r[A.PERSON_NAME_SNAPSHOT] === '假甲').length;
  check('★★★★★ 每人事奉：日期及崗位，數目和職事表相同', mine > 0 && ((people.match(/^假甲｜(.+)$/m) || ['', ''])[1].split('、').length === mine) && /01-04 領詩/.test(people), people);
  check('★★★★★ 排不到人的格有原因', (() => {
    const f = g.readRosterFollowUpSafe_('2099T1', 0);
    return f.gaps.length === 0 ? /排不到人的格｜沒有/.test(now) : f.gaps.every((x) => now.indexOf(x.reason) !== -1);
  })(), now);
}

console.log('\n=== EC2 不可以包括的內容 ===');
{
  const g = sc1.gas;
  // 合堂名稱及指令回覆是人寫的文字，故意放入電郵、連結、電話、長編號
  sc1.run(sc1.batch(['合堂主日｜日期=2099-01-25｜內容=合堂：問 someone@example.invalid 或 https://example.invalid/x?t=1 電話 021 555 0123｜原文=a',
    '名單－加入｜姓名=陌生人｜崗位=領詩｜原文=加陌生人', '不能服侍－加入｜姓名=假己｜日期=2099-01-18｜崗位=全部｜原文=' + SECRET[4]], 'B7'));
  const t = g.apiGetChatSituation('2099T1').text;
  const nm = g.readSheet_(S.NAME_MAPPING);
  const N = C.NAME_MAPPING;
  check('★★★★★★ 沒有電郵', !/@/.test(t) && nm.every((r) => !r[N.EMAIL] || t.indexOf(r[N.EMAIL]) === -1), t);
  check('★★★★★★ 沒有網址、個人連結、token', !/https?:/i.test(t) && nm.every((r) => !r[N.PERSONAL_LINK_TOKEN] || t.indexOf(r[N.PERSONAL_LINK_TOKEN]) === -1) && nm.some((r) => r[N.PERSONAL_LINK_TOKEN]));
  check('★★★★★★ 沒有電話、試算表或資料夾編號', t.indexOf('555 0123') === -1 && t.indexOf(g.SpreadsheetApp.getActiveSpreadsheet().getId()) === -1 && !/[A-Za-z0-9_-]{25,}/.test(t));
  check('★★★★★★ 沒有人員編號、工作表編號', !/P97\d\d/.test(t) && !/\b(EXCL|UNAV|ROLE)-/.test(t), (t.match(/.*P97\d\d.*/) || [''])[0]);
  check('★★★★★★ 沒有不能服侍、暫時不做、身分、偏好的原因或備註', SECRET.every((x) => t.indexOf(x) === -1), SECRET.filter((x) => t.indexOf(x) !== -1));
  const cmd = partOf(t, '指令');
  check('★★★★★★ 指令：每批一行狀態，只詳細列不合格的行', /^B7｜.*已執行：第 1、3 行；不合格：第 2 行$/m.test(cmd) && /^B7 第 2 行｜不合格｜名單－加入｜陌生人｜/m.test(cmd) && !/B7 第 1 行/.test(cmd), cmd);
  same('★★★★★ 略去電話時不會略去日期、時間、批次編號', g.scrubChatText_('2099-01-04 09:00:01｜B20990104｜20990104｜第 12345 行｜+64 21 555 0123'), '2099-01-04 09:00:01｜B20990104｜20990104｜第 12345 行｜（已略去）');
  same('★★★★★★ 長編號（試算表、資料夾、token）一定略去', g.scrubChatText_('檔案 ' + 'a1B2'.repeat(8) + ' 完'), '檔案 （已略去） 完');
  ['假甲', '假乙', '假丙', '假丁', '假戊', '假己'].forEach((n, i) => sc1.run(sc1.batch(['名單－加入｜姓名=' + n + '｜崗位=詩班｜原文=a'], 'C' + (i + 1))));
  const many = partOf(g.apiGetChatSituation('2099T1').text, '指令');
  check('★★★★ 只列最近 5 批，最新在前；全部用過的編號仍然列出', /^【指令】\nC6｜/.test(many) && !/^C1｜/m.test(many) && /已用過的批次編號｜B7、C1、C2/.test(many), many);
  check('★★★★★ 唯讀清單兩邊都有', g.WEBAPP_READ_ONLY_APIS.indexOf('apiGetChatSituation') !== -1);
}

const UI_FILES = (fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'Index.html'), 'utf8').match(/includeHtml\('ui\/(Script\w*)'\)/g) || [])
  .map((x) => x.replace(/^.*ui\//, '').replace(/'\)$/, '') + '.html').filter((f) => f !== 'ScriptBoot.html');
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
function makeUi(sc, opts) {
  const ui = loadUiScripts(UI_FILES);
  ui.setTimeout = () => 0; ui.setInterval = () => 0; ui.clearInterval = () => {};
  const e = { ui: ui, sc: sc, calls: [], copied: [], canCopy: true, q: (expr) => vm.runInContext(expr, ui) };
  ui.navigator = { clipboard: { writeText: (t) => { if (!e.canCopy) return Promise.reject(new Error('不准')); e.copied.push(t); return Promise.resolve(); } } };
  ui.document.execCommand = () => false;
  const run = (ok, bad) => new Proxy({}, { get: (_t, name) => {
    if (name === 'withSuccessHandler') return (fn) => run(fn, bad);
    if (name === 'withFailureHandler') return (fn) => run(ok, fn);
    return (...args) => {
      e.calls.push(name);
      let res; let err = null;
      try { res = JSON.parse(JSON.stringify(sc.gas[name](...JSON.parse(JSON.stringify(args))) || null)); } catch (x) { err = x; }
      setImmediate(() => { if (err) bad(err); else ok(res); });
    };
  } });
  ui.google.script.run = run();
  e.q("currentQuarterId = '2099T1'; loadDashboard = async () => { dashboardStale_ = false; };" + (opts && opts.viewer ? 'setViewOnly_(true);' : ''));
  const node = (id) => ui.document.getElementById(id);
  e.title = () => node('modalTitle').textContent;
  e.body = () => node('modalBody').flatten().map((n) => n._text).join('\n');
  e.buttons = () => node('modalBody').flatten().concat(node('modalActions').flatten()).filter((n) => n.tagName === 'BUTTON');
  e.button = (label) => e.buttons().filter((b) => (label instanceof RegExp ? label.test(b.textContent) : b.textContent === label))[0];
  e.press = async (label) => { const b = e.button(label); if (!b) throw new Error('沒有按鈕：' + label + '；現有：' + e.buttons().map((x) => x.textContent).join('、')); if (!b.disabled) b.fire('click'); await settle(); };
  e.paste = (text) => { const t = e.q('chatNodes_.input'); t.value = text; t.fire('input'); };
  e.run = () => e.q('chatNodes_.run');
  e.node = node;
  return e;
}

(async () => {
  console.log('\n=== EC3 畫面 ===');
  {
    const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'Index.html'), 'utf8');
    const at = index.indexOf('id="chatEntry"');
    check('★★★★★ 入口在狀態卡之後、「開季前準備」之前；載入時畫出', at > index.indexOf('id="statusCard"') && at < index.indexOf('id="zone2"')
      && /renderChatEntry_\(\);/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'ScriptBoot.html'), 'utf8')));
    const v = makeUi(scene(), { viewer: true });
    v.q('renderChatEntry_()');
    check('★★★★★★ 只可以查看的人不顯示入口', v.node('chatEntry').hidden === true && v.node('chatEntry').children.length === 0);
  }
  const sc = scene();
  const e = makeUi(sc);
  e.q('renderChatEntry_()');
  const entry = e.node('chatEntry').children[0];
  check('★★★★★ 入口按鈕文字', e.node('chatEntry').hidden === false && entry.textContent === '貼上指令（AI 助手）');
  entry.fire('click');
  check('★★★★★ 說明句；未核對不可以執行，並寫明原因', /在 Gemini 和 AI 助手對話，把它寫好的指令貼到這裏。系統核對之後才會執行。/.test(e.body()) && e.run().disabled && e.q('chatNodes_.why').textContent === '要先核對，才可以執行');

  await e.press('複製現況');
  check('★★★★★★ 〔複製現況〕複製伺服器的文字，並有提示', e.copied.length === 1 && /^【現況】/.test(e.copied[0]) && /已複製，請貼到 Gemini/.test(e.body()), e.body());
  e.canCopy = false;
  await e.press('複製現況');
  const box = e.node('modalBody').flatten().filter((n) => n.tagName === 'TEXTAREA' && n.readOnly)[0];
  check('★★★★★★ 瀏覽器不准複製 ⇒ 顯示文字框並請按 Ctrl+C，不可以說已複製', box && /^【現況】/.test(box.value) && StubNode.focused === box && /請按 Ctrl\+C/.test(e.body()) && !/已複製，/.test(e.body()), e.body());
  e.canCopy = true;

  const text = sc.batch(['名單－加入｜姓名=假戊｜崗位=領詩｜原文=a', '名單－加入｜姓名=假甲｜崗位=領詩｜原文=b', '名單－加入｜姓名=陌生人｜崗位=領詩｜原文=c',
    '詩班獻詩｜日期=2099-01-12｜原文=d', '不能服侍－加入｜姓名=假己｜日期=2099-01-18｜崗位=全部｜原文=e', '不能服侍－取消｜姓名=假己｜日期=2099-01-18｜崗位=全部｜原文=f']);
  e.paste(text);
  await e.press('核對');
  const b1 = e.body();
  check('★★★★★★ 總結先行，五個數目', /可以執行 1 項、不用改 1 項、不合格 2 項、有矛盾 2 項、仍然欠 \d+ 項/.test(b1), b1);
  const order = ['不合格（2 項）', '有矛盾（2 項）', '可以執行（1 項）', '不用改（1 項）', '仍然欠（'].map((t) => b1.indexOf(t));
  check('★★★★★★ 次序：不合格、有矛盾在最上', order.every((x) => x !== -1) && order.slice().sort((a, b) => a - b).join() === order.join() && b1.indexOf('可以執行 1 項') < order[0], order);
  check('★★★★★ 執行按鈕寫項數', e.run().textContent === '執行 1 項' && !e.run().disabled);
  await e.press('複製核對結果');
  check('★★★★★ 〔複製核對結果〕每行一項，有狀態及原因', /^【核對結果】\n/.test(e.copied[1]) && /B1 第 3 行｜不合格｜名單－加入｜陌生人｜/.test(e.copied[1]), e.copied[1]);

  e.paste(text + '\n');
  check('★★★★★★ 改了文字 ⇒ 要重新核對', e.run().disabled && /文字已經改動，請重新按〔核對〕/.test(e.body()) && !/不合格（/.test(e.body()));
  const n0 = e.calls.length;
  e.q('executeChat_()'); await settle();
  same('★★★★★ 未核對時就算直接呼叫也不執行', e.calls.length, n0);
  await e.press('核對');
  await e.press('執行 1 項');
  const names = sc.gas.readChatState_('2099T1').eligibility.byPost.WORSHIP;
  check('★★★★★★ 只執行正確的行', names.indexOf('P9705') !== -1 && e.title() === '指令已經執行' && /已執行 1 項。/.test(e.body()), [e.title(), e.body()]);
  await e.press('複製結果');
  const out = e.copied[2];
  check('★★★★★★ 〔複製結果〕一次過有執行結果及執行之後的現況', /^【執行結果】\n/.test(out) && /B1 第 1 行｜已執行｜名單－加入｜假戊/.test(out) && /【現況】/.test(out) && /名單｜領詩｜假甲、假乙、假丙、假戊/.test(out), out);
  await e.press('知道了');

  e.node('chatEntry').children[0].fire('click');
  check('★★★★ 執行之後再打開，文字框是空的', e.q('chatNodes_.input').value === '');
  e.paste(text);
  await e.press('核對');
  check('★★★★★★ 再貼同一批 ⇒ 顯示上次結果，不可以執行', /批次 B1 已經在 .+ 執行過，這次不會重複執行。/.test(e.body()) && /B1 第 1 行｜已執行/.test(e.body()) && e.run().disabled && /沒有可以執行的指令/.test(e.q('chatNodes_.why').textContent), e.body());
  e.paste('你好');
  await e.press('核對');
  check('★★★★ 不是指令 ⇒ 寫明要貼上甚麼', /由「#指令」至「#完」/.test(e.body()) && e.run().disabled, e.body());

  // 核對之後資料有改動 ⇒ 伺服器拒絕，文字保留
  const t2 = sc.batch(['名單－加入｜姓名=假己｜崗位=領詩｜原文=a'], 'B2');
  e.paste(t2);
  await e.press('核對');
  sc.run(sc.batch(['名單－加入｜姓名=假庚｜崗位=領詩｜原文=a', '名單－加入｜姓名=假己｜崗位=領詩｜原文=a'], 'B3'));
  await e.press('執行 1 項');
  check('★★★★★★ 核對之後資料有改動 ⇒ 不執行，照實寫明', e.title() === '沒有執行' && /請重新按〔核對〕/.test(e.body()) && !sc.log().some((r) => r[C.CHAT_COMMAND_LOG.BATCH_ID] === 'B2'), [e.title(), e.body()]);
  await e.press('知道了');
  e.q('openChatCommand()');
  same('★★★★★ 沒有執行 ⇒ 再打開時文字仍在，要重新核對', [e.q('chatNodes_.input').value, e.run().disabled], [t2, true]);
  e.q("currentQuarterId = '2099T2'; openChatCommand()");
  same('★★★★★ 換了季度 ⇒ 不帶上一季的文字', e.q('chatNodes_.input').value, '');

  // 執行到一半失敗 ⇒ 未完成的在最上
  const sf = scene(); const f = makeUi(sf);
  const step = sf.gas.chatExecuteSteps_;
  sf.gas.chatExecuteSteps_ = (st, pl) => step(st, pl).map((x, i) => (i === 1 ? Object.assign({}, x, { run: () => { throw new Error('假故障'); } }) : x));
  f.q('openChatCommand()');
  f.paste(sf.batch(['名單－加入｜姓名=假戊｜崗位=領詩｜原文=a', '身分－加入｜姓名=假戊｜內容=執事｜日期=2099-01-04｜原文=b', '詩班獻詩｜日期=2099-01-11｜原文=c']));
  await f.press('核對');
  await f.press('執行 3 項');
  const fb = f.body();
  check('★★★★★★ 中途失敗 ⇒ 標題不寫成功，失敗及未執行排在已執行之前', f.title() === '有指令未能完成' && /假故障/.test(fb) && fb.indexOf('失敗（1 項）') !== -1
    && fb.indexOf('失敗（1 項）') < fb.indexOf('已執行（1 項）') && fb.indexOf('未執行（1 項）') < fb.indexOf('已執行（1 項）') && fb.indexOf('未執行（1 項）') !== -1, [f.title(), fb]);

  console.log('\n=== EC4 生成初稿 ===');
  const walk = async (u, start) => {
    const seen = [];
    await start();
    seen.push([u.title(), u.body()]);
    await u.press('直接生成');
    seen.push([u.title(), u.body()]);
    await u.press('開始生成');
    seen.push([u.title(), u.body()]);
    return seen;
  };
  const a = makeUi(scene());
  const byButton = await walk(a, async () => { a.q("openGenerateForTarget({ quarterId: '2099T1', label: '2099T1' })"); await settle(); });
  const sb = scene(); const b = makeUi(sb);
  const byChat = await walk(b, async () => { b.q('openChatCommand()'); b.paste(sb.batch(['生成初稿'])); await b.press('核對'); await b.press('執行 1 項'); });
  const plain = (x) => JSON.stringify(x.map((y) => y.map((z) => z.trim())))   // 〔複製結果〕的提示位置是空的一行
    .replace(/gid=\d+/g, 'gid').replace(/\d+(\.\d+)? 秒/g, 'N 秒');
  check('★★★★★★ 確認、進度、結果三個畫面和第 1 步〔生成〕逐字相同', plain(byButton) === plain(byChat) && byButton[2][0] === '生成完成', { a: byButton, b: byChat });
  check('★★★★★★ 經指令函式生成（有紀錄），不是直接呼叫生成', b.calls.indexOf('apiChatCommandExecute') !== -1 && b.calls.indexOf('apiGenerateDraftExecute') === -1 && a.calls.indexOf('apiGenerateDraftExecute') !== -1 && sb.log().length === 1, b.calls);
  await b.press('複製結果');
  check('★★★★★★ 生成之後可以複製結果及最新現況', /B1 第 1 行｜已執行｜生成初稿/.test(b.copied[0]) && /第 1 步 生成職事表｜✅/.test(b.copied[0]) && /2099-01-04｜主席=/.test(b.copied[0]), b.copied[0]);
  check('★★★★★ 第 1 步〔生成〕沒有多出〔複製結果〕', !a.button('複製結果'));

  const sd = scene(); const d = makeUi(sd);
  sd.run(sd.batch(['詩班獻詩｜日期=2099-01-11｜原文=a', '名單－加入｜姓名=陌生人｜崗位=領詩｜原文=新人領詩']));
  d.q('openChatCommand()');
  d.paste(sd.batch(['生成初稿'], 'B2'));
  await d.press('核對');
  await d.press('執行 1 項');
  check('★★★★★★ 仍有不合格的指令 ⇒ 先列出並詢問', d.title() === '仍有未處理的指令' && /B1 第 2 行｜不合格｜名單－加入｜陌生人/.test(d.body()) && d.calls.indexOf('apiChatCommandExecute') === -1, d.body());
  await d.press('返回');
  check('★★★★★ 〔返回〕保留文字', d.title() === '貼上指令（AI 助手）' && /生成初稿/.test(d.q('chatNodes_.input').value));
  await d.press('核對'); await d.press('執行 1 項'); await d.press('照樣生成');
  // 中途取消，再按第 1 步的按鈕 ⇒ 不可以沿用指令那一次
  await d.press('直接生成');
  await d.press('取消');
  d.q("openGenerateForTarget({ quarterId: '2099T1', label: '2099T1' })"); await settle();
  await d.press('直接生成'); await d.press('開始生成');
  check('★★★★★★ 取消指令生成之後按第 1 步 ⇒ 用第 1 步自己的函式', d.calls.indexOf('apiGenerateDraftExecute') !== -1 && d.calls.indexOf('apiChatCommandExecute') === -1 && d.title() === '生成完成', d.calls);
  const sg = scene(); const h = makeUi(sg);
  sg.run(sg.batch(['詩班獻詩｜日期=2099-01-11｜原文=a', '名單－加入｜姓名=陌生人｜崗位=領詩｜原文=新人領詩']));
  h.q('openChatCommand()'); h.paste(sg.batch(['生成初稿'], 'B2'));
  await h.press('核對'); await h.press('執行 1 項'); await h.press('照樣生成'); await h.press('直接生成'); await h.press('開始生成');
  check('★★★★★★ 〔照樣生成〕⇒ 真的生成', h.title() === '生成完成' && sg.gas.findLatestVersionNo_('2099T1') === 0, [h.title(), h.body()]);

  finished = true;
  console.log('\n' + (fail === 0 ? 'ALL TESTS PASS' : fail + ' FAIL'));
  process.exitCode = fail === 0 ? 0 : 1;
})().catch((err) => { console.log('FAIL  ' + err.stack); process.exitCode = 1; });
