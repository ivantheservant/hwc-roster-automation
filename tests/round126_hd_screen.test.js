// 第一百二十六輪批次 HD 組：〔AI 助手自動收件〕畫面，及第 123 至 125 輪留下的小修正
// 執行方式：node tests/round126_hd_screen.test.js
//
//   HD1　畫面內容；只有可以修改的人見到
//   HD2　開啟之前列出的內容；開啟、關閉、檢查一次
//   HD3　沒有資料夾、讀不到、有問題
//   HD4　小修正

const fs = require('fs');
const path = require('path');
const { buildChatInboxScene, SELF, AMY, BEN, VIEWER, FOLDER } = require('./helpers/chat_inbox_scene.js');
const { makeUi, settle } = require('./helpers/chat_ui.js');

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
const D = ['2099-01-04', '2099-01-11'];
const ADD = '名單－加入｜姓名=假戊｜崗位=領詩';
const every = fs.readdirSync(path.join(__dirname, '..', 'src')).filter((f) => /\.gs$/.test(f));
const scene = (o) => {
  const sc = buildChatInboxScene(Object.assign({ extraFiles: every }, o)); sc.triggers = [];
  Object.assign(sc.gas.ScriptApp, { getProjectTriggers: () => sc.triggers.slice(), deleteTrigger: (t) => { sc.triggers.splice(sc.triggers.indexOf(t), 1); },
    newTrigger: (fn) => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => { sc.triggers.push({ getHandlerFunction: () => fn }); } }) }) }) });
  return sc;
};
const open = async (sc, opts) => { const e = makeUi(sc, opts); e.q('openChatInbox()'); await settle(); return e; };

(async () => {
  console.log('\n=== HD1 畫面 ===');
  {
    const sc = scene(); const e = await open(sc);
    check('★★★★★★ 預設是關閉，寫明未檢查過', e.title() === 'AI 助手自動收件' && /狀態：關閉，系統不會自動讀取交收資料夾/.test(e.body()) && /最後檢查時間：未檢查過/.test(e.body()) && /現況文件：\n未建立/.test(e.body()), e.body());
    sc.drop(sc.batch([ADD, '名單－加入｜姓名=沒有這個人｜崗位=領詩']), { name: '職事表指令 甲' });
    await e.press('現在檢查一次');
    check('★★★★★★〔現在檢查一次〕：同一個視窗顯示結果，關閉時亦可以用', /處理了 1 項。「職事表現況」已更新。/.test(e.body()) && /狀態：關閉/.test(e.body()) && /｜批次 B1｜2099T1｜需要處理\n檔案：職事表指令 甲。已執行 1 項；不合格 1 項/.test(e.body()), e.body());
    const links = e.node('modalBody').flatten().filter((n) => n.tagName === 'A').map((a) => a.textContent + '|' + a.href);
    same('★★★★★★ 交收資料夾及現況文件的連結', [links.length, links[1]], [2, '開啟「職事表現況」|https://docs.google.com/document/d/' + sc.props.CHAT_STATUS_DOC_ID + '/edit']);
    check('★★★★★ 最後檢查時間及所用秒數', /最後檢查時間：\d{4}-\d\d-\d\d \d\d:\d\d:\d\d（用了 [\d.]+ 秒）　處理了 1 項/.test(e.body()), e.body());
    await e.press('現在檢查一次');
    same('★★★★★★ 再按一次 ⇒ 不重複執行', [sc.log().length, /沒有新的檔案/.test(e.body())], [2, true]);
    e.q('window.__made = zone4Row;');
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'ScriptZone4.html'), 'utf8');
    check('★★★★★★「進階與診斷」：只可以查看的人見不到這一行', /viewOnly_ \? null : zone4Row\('AI 助手自動收件'/.test(src));
    sc.user = VIEWER; let err = ''; try { sc.gas.apiGetChatInboxView(); } catch (x) { err = x.message; }
    check('★★★★★★ 只可以查看的人直接呼叫 ⇒ 拒絕（內容有電郵）', /只限可以修改的人/.test(err), err);
    ['apiOpenChatInbox', 'apiCloseChatInbox', 'apiCheckChatInboxNow', 'apiCreateChatInboxFolder'].forEach((f) => { let x = ''; try { sc.gas[f](); } catch (z) { x = z.message; } check('★★★★★★ 只可以查看的人不可以呼叫 ' + f, !!x); });
    sc.user = SELF; const cells = JSON.stringify(sc.inboxLog()); const calls = sc.drive.calls.length; const view = sc.gas.apiGetChatInboxView();
    check('★★★★★ 讀取畫面不改動任何東西', JSON.stringify(sc.inboxLog()) === cells && sc.drive.calls.slice(calls).every((c) => c.name === 'Files.get'), sc.drive.calls.slice(calls).map((c) => c.name));
    check('★★★★★ 最近的結果沒有提交人的電郵', JSON.stringify(view.recent).indexOf('@') === -1 && view.recent.length === 1);
  }

  console.log('\n=== HD2 開啟、關閉 ===');
  {
    const sc = scene(); const e = await open(sc);
    await e.press('開啟自動收件');
    const text = e.body();
    check('★★★★★★ 開啟之前列出：讀哪些檔案、誰可以提交、多久一次、寄給誰', e.title() === '開啟自動收件' && /「職事表交收」資料夾內的檔案/.test(text) && /系統帳戶自己的雲端硬碟最外層/.test(text) && /不會搜尋其他位置/.test(text) && /檔名以「職事表指令」開頭/.test(text) && /最近 48 小時/.test(text)
      && [SELF, AMY, BEN].every((x) => text.indexOf('・' + x) !== -1) && text.indexOf(VIEWER) === -1 && /每 5 分鐘一次/.test(text) && /只寄給提交這個檔案的人/.test(text) && /要先取得確認碼/.test(text), text);
    same('★★★★★★ 確認之前甚麼都沒有開啟', [sc.triggers.length, sc.gas.readChatInboxConfig_().mode], [0, 'OFF']);
    await e.press('返回'); check('★★★★★〔返回〕⇒ 回到狀態', e.title() === 'AI 助手自動收件');
    await e.press('開啟自動收件'); await e.press('確定開啟');
    check('★★★★★★ 確定之後才開啟，並顯示新狀態', sc.triggers.length === 1 && /已開啟，每 5 分鐘檢查一次/.test(e.body()) && /狀態：開啟，每 5 分鐘檢查一次/.test(e.body()) && !e.button('開啟自動收件'), e.body());
    sc.triggers.length = 0; e.q('openChatInbox()'); await settle();
    check('★★★★★★ 設定是開啟但沒有定時檢查 ⇒ 照實寫明，可以再開啟', /設定是開啟，但沒有定時檢查/.test(e.body()) && !!e.button('開啟自動收件'), e.body());
    await e.press('開啟自動收件'); await e.press('確定開啟'); await e.press('關閉自動收件');
    same('★★★★★★ 關閉 ⇒ 移除定時檢查', [sc.triggers.length, sc.gas.readChatInboxConfig_().mode, /狀態：關閉/.test(e.body())], [0, 'OFF', true]);
  }

  console.log('\n=== HD3 資料夾 ===');
  {
    const sc = scene({ noFolder: true }); const e = await open(sc);
    check('★★★★★★ 未有資料夾 ⇒ 不可以開啟或檢查，並寫明原因', e.button('開啟自動收件').disabled && e.button('現在檢查一次').disabled && /要先建立交收資料夾/.test(e.body()), e.body());
    await e.press('建立交收資料夾');
    check('★★★★★★ 建立之前列出會共用給誰，寫明不寄通知', /不會寄出通知電郵/.test(e.body()) && e.body().indexOf('・' + BEN) !== -1 && sc.drive.count('Files.create') === 0, e.body());
    await e.press('建立');
    check('★★★★★★ 建立之後可以開啟', /已建立「職事表交收」資料夾/.test(e.body()) && !e.button('開啟自動收件').disabled && !!e.button('更新共用名單'), e.body());
    const s2 = scene(); s2.gas.apiCreateChatInboxFolder(); s2.drive.files[FOLDER].permissions.filter((p) => p.emailAddress === BEN).forEach((p) => { p.role = 'reader'; });
    let u = await open(s2);
    check('★★★★★★ 有人未有權限 ⇒ 列出，請人手共用', new RegExp('未有交收資料夾的權限[^\\n]*：' + BEN.replace(/\./g, '\\.')).test(u.body()), u.body());
    s2.drive.files[FOLDER].permissions.push({ id: 'z', type: 'anyone', role: 'reader' }); u = await open(s2);
    check('★★★★★★ 資料夾開放了連結 ⇒ 寫明', /交收資料夾開放給有連結的人/.test(u.body()), u.body());
    delete s2.drive.files[FOLDER]; u = await open(s2);
    check('★★★★★ 讀不到資料夾 ⇒ 照樣打開畫面，寫明原因', /讀不到交收資料夾：/.test(u.body()) && u.title() === 'AI 助手自動收件', u.body());
  }

  console.log('\n=== HD4 小修正 ===');
  {
    const sc = scene(); const g = sc.gas; const e = makeUi(sc); e.canCopy = false;
    e.q('openChatCommand()'); await e.press('複製現況');
    const before = e.copied.length; e.canCopy = true; await e.press('複製');
    same('★★★★★★ (1) 不能自動複製 ⇒ 按〔複製〕就複製全文', [before, e.copied.length, /^【現況】/.test(e.copied[0]), /已複製，請貼到 Gemini/.test(e.body())], [0, 1, true, true]);
    g.readEligibility_ = () => ({ rolesByPost: { DEACON: ['DEACON'] }, byPost: {} });
    const posts = g.readPostsNormalized_; g.readPostsNormalized_ = (o) => posts(o).concat(o && o.includeGroups ? [{ postId: 'DEACON', postNameTC: '假執事組' }] : []);
    const shown = g.buildRuleReviewContext_().eligibilityRolePosts.map((p) => p.postNameTC);
    same('★★★★★★ (2) 只在名單使用的組別寫中文名，不寫編號', shown, ['假執事組']);
  }
  {
    const sc = scene(); const g = sc.gas;
    const bad = sc.plan(sc.batch(['名單－加入｜姓名=假戊｜崗位=領詩2'], 'P1')).rows[0];
    check('★★★★★★ (5) 崗位寫了第幾位 ⇒ 提示正確寫法', bad.status === 'BAD' && /「領詩2」請改寫為「領詩」，不用寫第幾位/.test(bad.reason), bad);
    const none = sc.plan(sc.batch(['名單－加入｜姓名=假戊｜崗位=沒有2'], 'P2')).rows[0];
    check('★★★★★ (5) 真的沒有這個崗位 ⇒ 照舊列出可以用的', /沒有「沒有2」這個崗位/.test(none.reason) && /可以用的崗位：/.test(none.reason), none);
  }
  {
    const L = (x) => scene().gas.describeChatResetLine_(x);
    same('★★★★★★ (8) 影響清單用中文；保留的、數目是 0 的不寫「會清除」', ['　RosterVersions 登記列：2 個版本（v0、v1）', '　對應的 grid 工作表：2 張', '　SendLog：3 行', '　Requests：不刪除（1 項變回未處理，見「會保留」）', '　每週標題：保留，不清除',
      '　RosterPDF：0 個檔案（移到垃圾桶，30 日內可復原）', '　RosterPDF：10 個檔案（移到垃圾桶，30 日內可復原）', '　Quarters.Stage：重設為 DRAFT', '　其他工作表：無', '　Unavailable（只限 Source=REQUEST）：2 行'].map(L),
      ['版本：2 個版本（第 0 版、第 1 版）', '職事表工作表：2 張', '寄出紀錄：3 行', '', '', '', '職事表 PDF：10 個檔案（移到垃圾桶，30 日內可復原）', '', '', '由修改申報加入的不能服侍日期：2 行']);
    const sc = scene(); const g = sc.gas; const lines = g.describeQuarterResetPlanLines_.toString();
    const names = g.CHAT_RESET_NAMES || null;
    check('★★★★★ (8) 對照的每一個名稱都在整季重設的清單內', fs.readFileSync(path.join(__dirname, '..', 'src', 'ChatFlow.gs'), 'utf8').match(/const CHAT_RESET_NAMES = ([\s\S]*?\]\]);/)[1].match(/\['[^']+(?=', ')/g).every((x) => lines.indexOf('　' + x.slice(2)) !== -1), names);
  }
  {
    const { buildChatRosterScene } = require('./helpers/chat_roster_scene.js');
    const sc = buildChatRosterScene({ extraFiles: every }); const g = sc.gas;
    const cache = {}; g.CacheService = { getScriptCache: () => ({ get: (k) => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) };
    const r = sc.run(sc.batch(['整季重設'], 'R1')); const code = (/確認碼是 (\d{4})/.exec(r.rows[0].reason) || [])[1];
    const part = () => (g.buildChatSituation_(Q).split('【指令】\n')[1] || '').split('\n\n')[0];
    check('★★★★★★ (11) 確認碼仍有效 ⇒ 寫明有效至幾時', /確認碼在結果電郵（或執行結果畫面）內，有效至 \d{4}-\d\d-\d\d \d\d:\d\d；/.test(part()) && part().indexOf(code) === -1 && !/30 分鐘內有效/.test(part()), part());
    const r2 = sc.run(sc.batch(['整季重設'], 'R2')); const code2 = (/確認碼是 (\d{4})/.exec(r2.rows[0].reason) || [])[1];
    const shown = part().split('\n');
    check('★★★★★★ (11) 被新的取代 ⇒ 不再列出舊的確認碼', code === code2 || (shown.some((x) => /^R1 第 1 行/.test(x) && x.indexOf(code) === -1 && /確認碼已經失效/.test(x)) && shown.some((x) => /^R2 第 1 行/.test(x) && /有效至/.test(x) && x.indexOf(code2) === -1)), shown);
    Object.keys(cache).forEach((k) => delete cache[k]);
    check('★★★★★★ (11) 過期 ⇒ 寫明已失效', !/確認碼是/.test(part()) && /確認碼已經失效/.test(part()), part());
    const list = (id) => g.apiListChatBatches(Q).batches.filter((b) => b.id === id)[0];
    same('★★★★★★ (6) 只取確認碼的批次 ⇒ 沒有〔還原〕', [list('R1').canRestore, list('R1').note], [false, '沒有可以還原的資料']);
    sc.run(sc.batch([ADD], 'R3')); same('★★★★★★ (6) 改動過資料的批次 ⇒ 有〔還原〕', list('R3').canRestore, true);
    const log = g.readChatLog_; g.readChatLog_ = (q) => log(q).map((x) => x.batch === 'R3' ? Object.assign({}, x, { added: x.added && JSON.stringify(JSON.parse(x.added).map((a) => ({ sheet: a.sheet, key: a.key }))), before: x.before && JSON.stringify(JSON.parse(x.before).map((a) => ({ sheet: a.sheet, key: a.key, before: a.before }))) }) : x);
    same('★★★★★★ (6) 舊紀錄沒有記下改動之後的值 ⇒ 還原不到，所以沒有〔還原〕', list('R3').canRestore, false);
  }
  {
    const sc = scene(); const e = makeUi(sc);
    e.q("window.__log = []; loadDashboard = async () => { window.__log.push(document.body.classList.contains('is-busy') ? '鎖住' : '可以按'); dashboardStale_ = false; };");
    e.q('openChatCommand()'); e.paste(sc.batch([ADD], 'U1')); await e.press('核對'); await e.press('執行 1 項');
    same('★★★★★★ (7) 結果窗先可以按，狀態卡才在背景更新', [e.title(), e.q('window.__log')], ['指令已經執行', ['可以按']]);
    e.q("dashboardStale_ = true; window.__log = [];"); await e.press('知道了');
    same('★★★★★★ (7) 背景更新失敗 ⇒ 關閉時再載入', e.q('window.__log').length, 1);
    const z1 = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'ScriptZone1.html'), 'utf8');
    check('★★★★★★ (4) 生成完成窗〔知道了〕⇒ 第 1 至 4 步一併重新讀取', /openModal\('生成完成', nodes, \[button\('知道了', \(\) => refreshLikeButton\(\)/.test(z1));
  }

  finished = true;
  console.log(fail === 0 ? '\n全部通過' : '\n失敗 ' + fail + ' 項');
  if (fail > 0) process.exitCode = 1;
})();
