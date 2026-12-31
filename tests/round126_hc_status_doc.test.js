// 第一百二十六輪批次 HC 組：「職事表現況」文件
// 執行方式：node tests/round126_hc_status_doc.test.js
//
//   HC1　內容：和〔複製現況〕相同，規則只寫一次；最近結果；季度
//   HC2　不可以包括的資料
//   HC3　只有一份，同一個檔案原地更新
//   HC4　權限
//   HC5　甚麼時候更新；失敗不影響原本的動作
//   HC6　寫入之後核對；不會由文件讀回資料

const fs = require('fs');
const path = require('path');
const { buildChatInboxScene, SELF, AMY, BEN, VIEWER, FOLDER } = require('./helpers/chat_inbox_scene.js');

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
const open = (o) => { const sc = buildChatInboxScene(o); sc.config('CHAT_INBOX_MODE', 'FILES'); sc.user = ''; return sc; };
const docs = (sc) => Object.values(sc.drive.files).filter((f) => f.name.indexOf('職事表現況') === 0);
const doc = (sc) => sc.drive.files[sc.props.CHAT_STATUS_DOC_ID];
const result = (sc) => JSON.parse(sc.props.CHAT_STATUS_RESULT);
const BAD = '名單－加入｜姓名=沒有這個人｜崗位=領詩';
const ADD = '名單－加入｜姓名=假戊｜崗位=領詩';
const part = (text, title) => (text.split('【' + title + '】\n')[1] || '').split('\n\n')[0];
// 令上一次更新看似在一段時間之前
const age = (sc, minutes) => { const r = result(sc); r.at -= minutes * 60000; sc.props.CHAT_STATUS_RESULT = JSON.stringify(r); };

console.log('\n=== HC1 內容 ===');
{
  const sc = open(); const g = sc.gas;
  sc.drop(sc.batch([ADD, BAD]), { name: '職事表指令 甲' }); g.chatInboxCheck_();
  const text = doc(sc).text; const lines = text.split('\n');
  same('★★★★★★ 最上面寫更新時間及「由系統產生，不要修改」', [lines[0], /^最後更新時間｜\d{4}-\d\d-\d\d /.test(lines[1]), /由系統產生，不要修改/.test(lines[2])], ['職事表現況', true, true]);
  const own = g.buildChatSituation_(Q).replace(/更新時間｜.*/, '');
  const [body, rules] = own.split('\n\n【規則】\n');
  const noTime = (x) => x.replace(/更新時間｜[^\n]*/g, '');
  // 第一百二十九輪：各季相同的行抽到最上面。合起來要和〔複製現況〕逐行相同，不可以少了一行
  const quarterText = (q) => noTime(text).split('════════ ' + q + ' ════════\n\n')[1].split('\n\n════════ ')[0].trim();
  const NOTE = '（其餘見最上面的【各季相同的資料】）';
  const shared = part(text, '各季相同的資料').split('\n');
  const linesOf = (x) => x.trim().split('\n').filter((l) => l !== '' && l !== NOTE).sort();
  check('★★★★★★ 每季內容加上「各季相同的資料」，和〔複製現況〕逐行相同（不包括規則）', body.length > 500 && ['2099T1', '2099T2', '2099T3'].every((q) => JSON.stringify(linesOf(quarterText(q)).concat(shared).sort()) === JSON.stringify(linesOf(noTime(g.buildChatSituation_(q, { withoutRules: true }))))), quarterText(Q));
  same('★★★★★★ 名單、人員、動作只寫一次；抽走了的季度寫明在哪裏看', [text.split('\n名單｜領詩｜').length - 1, text.split('\n人員（').length - 1, text.split('\n可用的動作｜').length - 1, text.split(NOTE).length - 1], [1, 1, 1, 6]);
  check('★★★★★★ 主日、不能服侍等各季自己的資料，就算剛好相同亦留在該季', !shared.some((l) => /^(主日|不能服侍|預先安排|詩班獻詩|合堂主日|排表偏好)｜/.test(l)) && ['2099T1', '2099T2', '2099T3'].every((q) => ['主日', '不能服侍', '預先安排', '詩班獻詩', '合堂主日', '排表偏好'].every((k) => quarterText(q).indexOf('\n' + k + '｜') !== -1)), shared);
  // 第一百三十二輪：最上面固定的提醒不是季度資料，不計
  check('★★★★★★ 比每季照寫短', text.length - (g.CHAT_STATUS_HOWTO_TITLE + g.CHAT_STATUS_HOWTO_LINES.join('\n')).length - 5 < ['2099T1', '2099T2', '2099T3'].reduce((n, q) => n + g.buildChatSituation_(q, { withoutRules: true }).length, 0), text.length);
  const S = g.splitChatSharedLines_; const one = (a, b) => ({ ok: true, text: '【參考資料】\n' + a + '\n\n【現時資料】\n' + b });
  same('★★★★★★ 有一季不同 ⇒ 留在各季；有一季讀不到 ⇒ 該季照原文，不影響其他季', [S([one('人員｜甲', '名單｜甲'), one('人員｜甲', '名單｜乙')]), S([one('人員｜甲', '名單｜甲'), { ok: false, text: '讀不到' }, one('人員｜甲', '名單｜甲')])],
    [{ lines: ['人員｜甲'], texts: ['【參考資料】\n' + NOTE + '\n\n【現時資料】\n名單｜甲', '【參考資料】\n' + NOTE + '\n\n【現時資料】\n名單｜乙'] },
      { lines: ['人員｜甲', '名單｜甲'], texts: ['【參考資料】\n' + NOTE + '\n\n【現時資料】\n' + NOTE, '讀不到', '【參考資料】\n' + NOTE + '\n\n【現時資料】\n' + NOTE] }]);
  same('★★★★★ 只有一季 ⇒ 照原文', S([one('人員｜甲', '名單｜甲')]), { lines: [], texts: ['【參考資料】\n人員｜甲\n\n【現時資料】\n名單｜甲'] });
  same('★★★★★★ 同一人的日期合併：內容相同的寫在一起，年份只寫一次，跨年再寫', g.groupChatDayLines_(['假甲｜2099-01-04 全部、2099-01-11 讀經、2099-01-18 全部', '假乙｜2098-12-28 全部、2099-01-04 全部、2099-01-11 全部', '假丙｜01-04 主席、01-11 主席', '（沒有）'], 1),
    ['假甲｜2099-01-04、01-18 全部；2099-01-11 讀經', '假乙｜2098-12-28、2099-01-04、01-11 全部', '假丙｜01-04、01-11 主席', '（沒有）']);
  same('★★★★★★ 規則和〔複製現況〕相同，只寫一次', [part(text, '規則'), text.split('【規則】').length - 1], [rules, 1]);
  same('★★★★★★ 分季度；每一季都有現況及候補', [(text.match(/════════ \S+ ════════/g) || []).map((x) => x.split(' ')[1]), text.split('【候補】').length - 1, text.split('【現況】').length - 1], [['2099T1', '2099T2', '2099T3'], 3, 3]);
  check('★★★★★★ 最近的處理結果', /職事表指令 甲｜批次 B1｜2099T1｜需要處理｜已執行 1 項；不合格 1 項\n?$/.test(part(text, '最近處理結果')), part(text, '最近處理結果'));
  same('★★★★★ 名稱固定，記下字數及秒數', [doc(sc).name, result(sc).length, result(sc).error], ['職事表現況', text.length, '']);
  const row = (n, q) => ({ sheetRow: n, updatedAt: '2099-01-01 00:00:' + String(n).padStart(2, '0'), fileName: 'f' + n, batch: 'B' + n, logBatch: '', quarterId: q || '', status: '已完成', note: '' });
  same('★★★★★ 只列最近 10 項，由新至舊', g.listChatInboxRecent_(Array.from({ length: 14 }, (x, i) => row(i)), 10).map((r) => r.file).join(), 'f13,f12,f11,f10,f9,f8,f7,f6,f5,f4');
  g.listQuarterRowsForSelect_ = () => ['2097T1', '2097T2', '2097T3', '2097T4', '2098T1', '2098T2', '2098T3', '2098T4', '2099T1', '2099T2'].map((q) => ({ quarterId: q, startDate: q.slice(0, 4) + '-' + String(q.slice(5) * 3 - 2).padStart(2, '0') + '-01' }));
  same('★★★★★★ 季度：現時及之後兩季，加最近提到的，最多四季', [g.listChatStatusQuarters_([], sc.TZ).list, g.listChatStatusQuarters_([row(1, '2097T1'), row(2, '2099T1'), row(3, '2097T2'), row(4, '不明')], sc.TZ).list],
    [['2098T4', '2099T1', '2099T2'], ['2097T2', '2099T1', '2098T4', '2099T2']]);
}

console.log('\n=== HC2 不可以包括的資料 ===');
{
  const sc = open(); const g = sc.gas; const U = sc.C.UNAVAILABLE;
  sc.user = SELF; sc.run(sc.batch(['不能服侍－加入｜姓名=假戊｜日期=2099-01-11｜崗位=全部'], 'U1')); sc.user = '';
  const sh = sc.ss.getSheetByName(sc.S.UNAVAILABLE); const col = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0].indexOf(U.REASON) + 1;
  sh.getRange(sh.getLastRow(), col).setValue('入院做手術');
  const secret = 'k9'.repeat(16);
  sc.drop(sc.batch([ADD]), { name: '職事表指令 someone@example.invalid 021 555 1234 https://x.example.invalid/' + secret + ' ' + secret });
  g.chatInboxCheck_();
  const text = doc(sc).text;
  check('★★★★★★ 沒有電郵、網址、電話、長編號（檔名內的亦清走）', !/@|https?:|021 555/.test(text) && text.indexOf(secret) === -1 && /職事表指令 （已略去）/.test(text), part(text, '最近處理結果'));
  check('★★★★★★ 沒有人員編號、資料夾及檔案 ID、不能服侍的原因', !/P97\d\d/.test(text) && text.indexOf(FOLDER) === -1 && text.indexOf('main-sheet') === -1 && text.indexOf('入院') === -1 && /假戊｜2099-01-11 全部/.test(text));
  const nm = sc.ss.getSheetByName(sc.S.NAME_MAPPING); const tokens = [];
  for (let r = 3; r <= nm.getLastRow(); r++) nm.getRange(r, 1, 1, nm.getLastColumn()).getValues()[0].forEach((v) => { if (/^[0-9a-f]{32}$/.test(String(v))) tokens.push(String(v)); });
  check('★★★★★★ 沒有任何人的個人連結', tokens.length > 0 && tokens.every((t) => text.indexOf(t) === -1));
}

console.log('\n=== HC3 只有一份 ===');
{
  const sc = open(); const g = sc.gas; g.chatInboxCheck_();
  const id = sc.props.CHAT_STATUS_DOC_ID;
  g.refreshChatStatusDoc_(); g.refreshChatStatusDoc_();
  same('★★★★★★ 之後原地更新：同一個檔案，只建立一次', [sc.drive.count('Files.create'), docs(sc).length, sc.props.CHAT_STATUS_DOC_ID === id, docs(sc)[0].parents], [1, 1, true, [FOLDER]]);
  Object.assign(doc(sc), { name: '改了名', trashed: true, parents: ['root-id'] }); g.refreshChatStatusDoc_();
  same('★★★★★★ 被改名、刪除、搬走 ⇒ 改回，不另外建立', [doc(sc).name, doc(sc).trashed, doc(sc).parents, sc.drive.count('Files.create')], ['職事表現況', false, [FOLDER], 1]);
  delete sc.props.CHAT_STATUS_DOC_ID; g.refreshChatStatusDoc_();
  same('★★★★★★ 失去記錄 ⇒ 沿用資料夾內原有的一份', [sc.props.CHAT_STATUS_DOC_ID, sc.drive.count('Files.create')], [id, 1]);
  delete sc.drive.files[id]; g.refreshChatStatusDoc_();
  same('★★★★★ 永久刪除了 ⇒ 才重新建立', [sc.drive.count('Files.create'), docs(sc).length, result(sc).error], [2, 1, '']);
  sc.drive.add({ name: '職事表現況 的副本', parent: FOLDER, owner: AMY }); g.refreshChatStatusDoc_();
  check('★★★★★★ 有人複製了一份 ⇒ 提示，不刪除別人的檔案', /另有 1 個以「職事表現況」開頭的檔案/.test(result(sc).error) && docs(sc).length === 2, result(sc));
  const s2 = open(); s2.gas.LockService = { getDocumentLock: () => ({ tryLock: () => false, releaseLock: () => {} }) }; const r = s2.gas.refreshChatStatusDoc_();
  same('★★★★★★ 建立時拿不到鎖 ⇒ 不建立，以免有兩份', [docs(s2).length, /下次再更新/.test(r.error)], [0, true]);
}

console.log('\n=== HC4 權限 ===');
{
  const sc = open(); const g = sc.gas; g.chatInboxCheck_();
  const made = sc.drive.calls.filter((c) => c.name === 'Files.create')[0].args[0];
  same('★★★★★★ 建立時不另外共用，亦不准再共用', [made.writersCanShare, doc(sc).permissions.map((p) => p.emailAddress)], [false, [SELF]]);
  doc(sc).permissions.push({ id: 'a', type: 'anyone', role: 'reader' }, { id: 'b', type: 'domain', role: 'reader' }, { id: 'c', type: 'user', role: 'reader', emailAddress: VIEWER }, { id: 'd', type: 'user', role: 'writer', emailAddress: BEN });
  g.refreshChatStatusDoc_();
  same('★★★★★★ 有人開放了連結、共用給名單以外的人 ⇒ 移除；名單上的人保留', doc(sc).permissions.map((p) => p.emailAddress), [SELF, BEN]);
  sc.config('WEBAPP_ALLOWED_EMAILS', [SELF]); g.refreshChatStatusDoc_();
  same('★★★★★★ 由名單移除 ⇒ 同時移除權限', doc(sc).permissions.map((p) => p.emailAddress), [SELF]);
  const at = doc(sc).text; sc.drive.files[FOLDER].permissions.push({ id: 'z', type: 'anyone', role: 'reader' }); g.refreshChatStatusDoc_();
  check('★★★★★★ 資料夾開放了連結 ⇒ 不寫入', doc(sc).text === at && /開放給有連結的人/.test(result(sc).error), result(sc));
}

console.log('\n=== HC5 甚麼時候更新 ===');
{
  const sc = open(); const g = sc.gas; let n = 0; const real = g.refreshChatStatusDoc_; g.refreshChatStatusDoc_ = () => { n++; return real(); };
  const tick = () => { const was = n; g.chatInboxCheck_(); return n - was; };
  const seq = [tick(), tick()];
  sc.drop(sc.batch([ADD])); seq.push(tick(), tick());
  same('★★★★★★ 第一次、處理完指令 ⇒ 更新；沒有改動 ⇒ 不更新', seq, [1, 0, 1, 0]);
  sc.user = SELF; sc.run(sc.batch(['名單－加入｜姓名=假己｜崗位=領詩'], 'U1')); sc.user = '';
  const now = tick(); age(sc, 11); const later = tick();
  same('★★★★★★ 介面有改動 ⇒ 相隔 10 分鐘之後更新一次', [now, later, tick(), /名單｜領詩｜[^\n]*假己/.test(doc(sc).text)], [0, 1, 0, true]);
  age(sc, 60); same('★★★★★★ 過了很久而沒有改動 ⇒ 不更新', tick(), 0);
  g.withMutationLock_('x', () => 1); age(sc, 11);
  const build = g.buildChatSituation_; g.buildChatSituation_ = (q, o) => { g.withMutationLock_('y', () => 1); return build(q, o); };
  tick(); g.buildChatSituation_ = build; age(sc, 11);
  same('★★★★★ 更新期間又有改動 ⇒ 下次再更新', tick(), 1);
  g.withMutationLock_('x', () => 1); age(sc, 11);
  same('★★★★★★ 這一次已經用了很多時間 ⇒ 留待下次', [g.refreshChatStatusDocIfDue_(Date.now() - 210000, true), tick()], [null, 1]);
  sc.config('CHAT_INBOX_MODE', 'OFF'); g.resetChatInboxMirror_(); g.withMutationLock_('x', () => 1); age(sc, 11);
  same('★★★★★ 關閉 ⇒ 定時檢查不更新', tick(), 0);
  sc.user = SELF; const r = g.apiCheckChatInboxNow();
  check('★★★★★★〔現在檢查一次〕⇒ 更新', n > 5 && /「職事表現況」已更新/.test(r.message), r);
  const before = n; g.refreshChatStatusDocDaily_(Date.now()); same('★★★★★★ 每日更新一次', n - before, 1);
  const none = open({ noFolder: true }); none.gas.refreshChatStatusDocDaily_(Date.now()); none.gas.withMutationLock_('x', () => 1);
  same('★★★★★ 未有交收資料夾 ⇒ 甚麼都不做、不記下', [none.drive.count('Files.create'), none.props.CHAT_STATUS_DIRTY], [0, undefined]);
  check('★★★★★★ 每日自動排程放鎖之後才更新', /withMutationLockOrContinue_\('每日自動排程檢查'[\s\S]{0,300}refreshChatStatusDocDaily_\(started\);\s*return report;/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'Trigger.gs'), 'utf8')));
}
{
  const sc = open(); const g = sc.gas; g.chatInboxCheck_(); sc.drive.fail['Files.update'] = '雲端硬碟暫時不能用';
  sc.drop(sc.batch([ADD])); const r = g.chatInboxCheck_();
  same('★★★★★★ 更新失敗 ⇒ 指令照樣完成，結果電郵照寄，只記錄原因', [r.handled, sc.inboxLog()[0].split('|')[4], sc.mails.length, result(sc).error, sc.props.CHAT_STATUS_DIRTY], [1, '已完成', 1, '雲端硬碟暫時不能用', '1']);
  const mark = g.markChatStatusDirty_; g.markChatStatusDirty_ = () => { throw new Error('壞'); };
  same('★★★★★★ 記不到要更新 ⇒ 不影響介面的動作', g.withMutationLock_('x', () => 7), 7); g.markChatStatusDirty_ = mark;
  const s3 = open(); const build3 = s3.gas.buildChatSituation_; s3.gas.buildChatSituation_ = (q, o) => { if (q === '2099T2') throw new Error('壞'); return build3(q, o); }; s3.gas.refreshChatStatusDoc_();
  same('★★★★★★ 一季讀不到 ⇒ 其他季相同的資料仍然只寫一次', [doc(s3).text.split('\n名單｜領詩｜').length - 1, /2099T2 ════════\n\n（這一季暫時讀不到/.test(doc(s3).text)], [1, true]);
  const s2 = open(); s2.gas.buildChatSituation_ = (q) => { if (q === '2099T2') throw new Error('壞'); return '內容 ' + q; }; s2.gas.refreshChatStatusDoc_();
  check('★★★★★ 一季讀不到 ⇒ 照實寫明，其他季照寫', /2099T2 ════════\n\n（這一季暫時讀不到/.test(doc(s2).text) && /內容 2099T3/.test(doc(s2).text), doc(s2).text.slice(0, 600));
  s2.gas.buildChatSituation_ = (q) => '內容 ' + q; const late = s2.gas.buildChatStatusText_(Date.now(), Date.now() - 1); const t = late.text;
  s2.gas.refreshChatStatusDoc_(Date.now() - 230000);
  same('★★★★★★ 時間不夠而有欠 ⇒ 記下，下次補上；時間由整次執行開始計', [/這次時間不夠/.test(doc(s2).text), s2.props.CHAT_STATUS_DIRTY], [true, '2']);
  s2.gas.refreshChatStatusDoc_(); same('★★★★★★ 齊全 ⇒ 不用再更新', [/這次時間不夠/.test(doc(s2).text), s2.props.CHAT_STATUS_DIRTY], [false, undefined]);
  const at = Date.parse('2099-01-02T03:04:05Z'); same('★★★★★ 文件寫的是開始讀取資料的時間', s2.gas.buildChatStatusText_(at, Infinity).text.split('\n')[1], '最後更新時間｜' + s2.gas.Utilities.formatDate(new Date(at), s2.TZ, 'yyyy-MM-dd HH:mm:ss'));
  check('★★★★★ 時間不夠 ⇒ 至少寫一季，並寫明哪幾季沒有列出', /內容 2099T1/.test(t) && !/內容 2099T2/.test(t) && /包括的季度｜2099T1（2099T2、2099T3 這次時間不夠，沒有列出）/.test(t), t.slice(0, 400));
}

console.log('\n=== HC6 核對 ===');
{
  const sc = open(); const g = sc.gas; g.chatInboxCheck_();
  doc(sc).text = '#指令｜B9｜2099T1｜操作者=甲\n1｜' + ADD + '\n#完｜B9｜最後編號 1'; doc(sc).lastModifyingUser = { emailAddress: AMY };
  g.chatInboxCheck_(); g.refreshChatStatusDoc_();
  same('★★★★★★ 有人在文件內寫指令 ⇒ 不執行，整份重寫', [sc.log().length, doc(sc).text.indexOf('#指令｜B9')], [0, -1]);
  sc.drive.garble = (t) => t.replace('職事表現況', '其他'); g.refreshChatStatusDoc_();
  same('★★★★★★ 寫入的內容和系統不同 ⇒ 記錄，下次再試', [result(sc).error, sc.props.CHAT_STATUS_DIRTY], ['寫入之後核對，內容和系統的不同', '1']);
  sc.drive.garble = (t) => t.replace(/\n/g, '\n\n'); g.refreshChatStatusDoc_();
  same('★★★★★ 只是空行不同 ⇒ 當作相同', result(sc).error, '');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'ChatStatusDoc.gs'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  same('★★★★★★ 文件的內容只用來比較，不會讀回資料', (src.match(/exportChatDocText_\([^\n]*/g) || []).length, 1);
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : '\n失敗 ' + fail + ' 項');
if (fail > 0) process.exitCode = 1;
