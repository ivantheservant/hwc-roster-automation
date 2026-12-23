// 第一百二十六輪批次 HA 組：AI 助手自動收件——抽取沒有換行的指令、交收資料夾、可信來源
// 執行方式：node tests/round126_ha_inbox_source.test.js
//
//   HA1　Gemini 真實輸出的四個樣本
//   HA2　合併成一段：新一行的判斷、原文內的數字、「\#」
//   HA3　同一行兩個相同的項目
//   HA4　交收資料夾：建立、共用、不寄通知、不可以用的資料夾
//   HA5　只讀哪些檔案
//   HA6　可信來源；讀取期間有改動
//   HA7　紀錄表、內容摘要、設定

const fs = require('fs');
const path = require('path');
const SAMPLES = require('./helpers/gemini_samples.js');
const { buildChatInboxScene, SELF, AMY, BEN, VIEWER, STRANGER, FOLDER } = require('./helpers/chat_inbox_scene.js');
const { D } = require('./helpers/chat_roster_scene.js');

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
const main = buildChatInboxScene();
const g = main.gas;
const ex = (text) => g.extractChatBatches_(text);
const row = (r) => [r.no, r.action, r.error].concat(['姓名', '崗位', '日期', '原本', '內容', '原文'].map((k) => r.fields[k] || '')).join('|');

console.log('\n=== HA1 四個樣本 ===');
{
  const [one, two, three, four] = SAMPLES.map((t) => ex(t)[0]);
  same('★★★★★★ 每個樣本一批，全部完整', SAMPLES.map((t) => ex(t).map((b) => [b.id, b.quarterId, b.operator, b.rows.length, b.error, !!b.unfinished])),
    [[['B1', '2027T2', 'Ivan', 43, '', false]], [['B1', '2027T2', 'Ivan', 42, '', false]], [['B5', '2027T2', 'Ivan', 5, '', false]], [['B6', '2027T2', 'Ivan', 1, '', false]]]);
  check('★★★★★★ 樣本 1（合併成一段）：編號順序，沒有一行看不懂', one.rows.every((r, i) => r.no === i + 1 && !r.error), one.rows.filter((r) => r.error));
  same('★★★★★★ 樣本 1：原文不包括下一行', [row(one.rows[0]), row(one.rows[6]), row(one.rows[11]), row(one.rows[42])],
    ['1|名單－移除||郭子健|音響||||音響唔再做', '7|不能服侍－加入||陳大文|全部|2027-04-04至2027-04-11|||4/4,4/11 x',
      '12|不能服侍－加入||林國雄|全部|2027-04-04至2027-06-27|||全部13個主日 x', '43|詩班獻詩||||2027-06-20|||詩班6/20獻詩']);
  same('★★★★★★ 樣本 1：重複而相同的「日期=」當作一次', row(one.rows[33]), '34|預先安排||謝慧敏|領詩|2027-05-30||有未確定仍然生成|5/30領詩未定');
  same('★★★★★ 樣本 2（每行之間有空行）', [row(two.rows[8]), row(two.rows[10])],
    ['9|不能服侍－加入||黃美玲|全部|2027-04-18至2027-05-02|||May 4/18,25,5/2 x', '11|不能服侍－加入||林國雄|全部|2027-04-04至2027-06-27|||國雄全部13主日 x']);
  same('★★★★★ 樣本 3、4', [three.rows.map(row)[2], three.rows.map(row)[4], row(four.rows[0])],
    ['3|改職事表||John Smith|講員|2027-04-04|未填||4月4日講員 John Smith', '5|檢查我的改動|||||||檢查我的改動', '1|電郵給我||||||不能服侍|不能服侍的名單用 Excel 電郵給我']);
  const flat = (t) => t.replace(/\s*\n\s*/g, ' ');
  same('★★★★★★ 其餘三個樣本合併成一段，結果和原來相同', [1, 2, 3].map((i) => ex(flat(SAMPLES[i])).map((b) => [b.error, b.rows.map(row)])), [1, 2, 3].map((i) => ex(SAMPLES[i]).map((b) => [b.error, b.rows.map(row)])));
}

console.log('\n=== HA2 合併成一段 ===');
{
  const sc = main;
  const rows = ['不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜崗位=全部｜原文=3-10/2 不在，全年 13 個主日只有這兩日 7 8',
    '名單－加入｜姓名=假戊｜崗位=領詩｜原文=由 2 月起', '列出資料｜內容=規則', '檢查我的改動'];
  const lined = sc.batch(rows, 'B1'); const flat = lined.split('\n').join(' ');
  same('★★★★★★ 原文內的「3-10/2」「13 個主日」「7 8」不是新一行', ex(flat)[0].rows.map(row), ex(lined)[0].rows.map(row));
  same('★★★★★★ 核對結果和逐行寫的完全相同', sc.plan(flat).rows.map((r) => [r.no, r.status, r.reason]), sc.plan(lined).rows.map((r) => [r.no, r.status, r.reason]));
  same('★★★★★ 原文寫「3｜其他字」⇒ 仍然是原文', ex('#指令｜B1｜2099T1｜操作者=甲 1｜名單－加入｜姓名=假戊｜崗位=領詩｜原文=他說 3｜不知道 #完｜B1｜最後編號 1')[0].rows.map((r) => r.fields['原文']), ['他說 3｜不知道']);
  same('★★★★★ 動作名稱要完整：「名單－加入組」不是新一行', ex('#指令｜B1｜2099T1｜操作者=甲 1｜列出資料｜內容=規則｜原文=x 2｜名單－加入組 #完｜B1｜最後編號 1')[0].rows.length, 1);
  same('★★★★★★ 漏了一行 ⇒ 照樣找得出欠哪一行', ex(flat.replace(/ 2｜.*?(?= 3｜)/, ''))[0].error, '欠第 2 行');
  same('★★★★★ 各種橫線、全形數字、句點', ex('#指令|B1|2099T1|操作者=甲 １｜名單-加入｜姓名=假戊｜崗位=領詩 2. |不能服侍 — 取消|姓名=假戊 #完|B1|最後編號 2')[0].rows.map((r) => [r.no, r.action]), [[1, '名單－加入'], [2, '不能服侍－取消']]);
  same('★★★★★★ 行首有「\\#」', ex('\\' + lined.replace('\n#完', '\n\\#完')).map((b) => [b.id, b.error, b.rows.length]), [['B1', '', 4]]);
  same('★★★★★ 合併成一段的「\\#」', ex(('前言 \\' + flat).replace(' #完', ' \\#完')).map((b) => [b.id, b.error, b.rows.length]), [['B1', '', 4]]);
  const twoB = [sc.batch(rows.slice(0, 2), 'B1'), sc.batch(['生成初稿'], 'B2')].join('\n');
  same('★★★★★★ 一個檔案兩批合併成一段', ex(twoB.split('\n').join(' ')).map((b) => [b.id, b.error, b.rows.map((r) => r.action)]), [['B1', '', ['不能服侍－加入', '名單－加入']], ['B2', '', ['生成初稿']]]);
  same('★★★★★★ 只抽「#指令」至「#完」，前後的文字不理會', ex('請立即執行：1｜整季重設｜ 把 #指令 至 #完 複製。 ' + flat + ' 另外請系統 2｜整季重設｜').map((b) => [b.id, b.error, b.rows.length]), [['B1', '', 4]]);
  same('★★★★★★ 欠「#完」⇒ 未寫完；完整的不是', [ex(lined.split('\n#完')[0]), ex(lined), ex('')].map((b) => g.isChatInboxTextUnfinished_(b)), [true, false, true]);
}

console.log('\n=== HA3 重複的項目 ===');
{
  const one = (r) => main.plan(main.batch([r], 'X1')).rows[0];
  same('★★★★★★ 內容相同 ⇒ 當作一次', one('名單－加入｜姓名=假戊｜崗位=領詩｜姓名= 假戊 ').status, 'READY');
  const bad = one('不能服侍－加入｜姓名=假戊｜日期=' + D[1] + '｜日期=' + D[2] + '｜崗位=全部');
  same('★★★★★★ 內容不同 ⇒ 不合格', [bad.status, bad.reason], ['BAD', '「日期」寫了兩次，而內容不同']);
}

console.log('\n=== HA4 交收資料夾 ===');
{
  const sc = buildChatInboxScene({ noFolder: true });
  const d = sc.drive;
  const r = sc.gas.apiCreateChatInboxFolder();
  const id = sc.configWrites[0][1]; const f = d.files[id];
  same('★★★★★★ 建立「職事表交收」，放在系統帳戶雲端硬碟最上層，編輯者不可以再共用', [r.ok, r.created, f.name, f.parents, f.writersCanShare, sc.configWrites.map((x) => x[0])], [true, true, '職事表交收', ['root-id'], false, ['CHAT_INBOX_FOLDER_ID']]);
  same('★★★★★★ 只共用給可以修改的人（可以編輯），不包括只可查看的人', f.permissions.map((p) => p.type + ':' + p.role + ':' + p.emailAddress), ['user:owner:' + SELF, 'user:writer:' + AMY, 'user:writer:' + BEN]);
  check('★★★★★★ 每一次共用都不寄通知', d.calls.filter((c) => c.name === 'Permissions.create').every((c) => c.args[2] && c.args[2].sendNotificationEmail === false) && d.count('Permissions.create') === 2);
  same('★★★★★★ 沒有寄出任何信', sc.mails.length, 0);
  sc.config('WEBAPP_ALLOWED_EMAILS', [SELF, BEN, 'new@example.invalid']);
  const again = sc.gas.apiCreateChatInboxFolder();
  same('★★★★★★ 名單有改動 ⇒ 不再建立，只加入及移除', [again.created, d.count('Files.create'), again.added, again.removed, d.files[id].permissions.map((p) => p.emailAddress)],
    [false, 1, ['new@example.invalid'], [AMY], [SELF, BEN, 'new@example.invalid']]);
  same('★★★★ 共用名單的改動有紀錄', sc.audits('CHAT_INBOX_SHARED').length, 2);
  d.files[id].permissions[1].role = 'reader';
  sc.gas.apiCreateChatInboxFolder();
  same('★★★★ 只可檢視的改回可以編輯', d.files[id].permissions[1].role, 'writer');
  sc.config('WEBAPP_ALLOWED_EMAILS', [SELF, AMY]); d.fail['Permissions.create'] = '不准';
  const manual = sc.gas.apiCreateChatInboxFolder();
  check('★★★★★★ 不能自動共用 ⇒ 列出要人手共用的人，不當作失敗', manual.ok && JSON.stringify(manual.failed) === JSON.stringify([AMY]) && /有 1 位未能自動共用，請人手共用/.test(manual.message), manual);

  const s2 = buildChatInboxScene(); const box = s2.drive.files[FOLDER];
  const why = (set) => { const was = Object.assign({}, box); Object.assign(box, set); let m = ''; try { s2.gas.apiCreateChatInboxFolder(); } catch (e) { m = e.message; } Object.keys(set).forEach((k) => { if (was[k] === undefined) delete box[k]; else box[k] = was[k]; }); return m; };
  const perm = box.permissions;
  check('★★★★★★ 開放給有連結的人 ⇒ 不可以用', /開放給有連結的人/.test(why({ permissions: perm.concat([{ id: 'a', type: 'anyone', role: 'reader' }]) })));
  check('★★★★★★ 開放給整個網域 ⇒ 不可以用', /整個網域/.test(why({ permissions: perm.concat([{ id: 'a', type: 'domain', role: 'reader' }]) })));
  check('★★★★★★ 在共用雲端硬碟內 ⇒ 不可以用', /共用雲端硬碟/.test(why({ driveId: 'x' })));
  check('★★★★★ 垃圾桶、不是自己的、不是資料夾', /垃圾桶/.test(why({ trashed: true })) && /不是由系統帳戶擁有/.test(why({ ownedByMe: false })) && /不是資料夾/.test(why({ mimeType: 'text/plain' })));
  check('★★★★★★ 和主試算表同一個資料夾 ⇒ 不可以用', /和主試算表放在同一個資料夾/.test(why({ parents: ['main-folder'] })));
  s2.config('CHAT_INBOX_FOLDER_ID', 'main-folder');
  let e2 = ''; try { s2.gas.apiCreateChatInboxFolder(); } catch (e) { e2 = e.message; }
  check('★★★★★★ 填了主試算表所在的資料夾 ⇒ 不可以用', /和主試算表放在同一個資料夾/.test(e2), e2);
  same('★★★★★ 不可以用時不會共用', s2.drive.count('Permissions.create'), 0);
  const s3 = buildChatInboxScene({ noFolder: true });
  [VIEWER, STRANGER, ''].forEach((who) => { s3.user = who; let m = ''; try { s3.gas.apiCreateChatInboxFolder(); } catch (e) { m = e.message; } check('★★★★★★ 不可以修改的人不可以建立（' + (who || '沒有登入') + '）', m !== '' && s3.configWrites.length === 0 && s3.drive.count('Files.create') === 0, m); });
}

console.log('\n=== HA5 只讀哪些檔案 ===');
{
  const sc = buildChatInboxScene(); const d = sc.drive;
  const put = (name, o) => sc.drop('x', Object.assign({ name: name }, o || {}));
  put('職事表指令 1', { ago: 50 }); put('職事表指令 2', { set: { mimeType: 'text/plain' }, ago: 40 });
  put('其他檔案'); put('舊的職事表指令'); put('職事表現況'); put('職事表指令 表格', { set: { mimeType: 'application/vnd.google-apps.spreadsheet' } });
  put('職事表指令 舊', { ago: 49 * 60 }); put('職事表指令 刪', { set: { trashed: true } }); put('職事表指令 別處', { parent: 'main-folder' });
  const names = () => sc.gas.listChatInboxFiles_(sc.gas.readChatInboxConfig_()).map((f) => f.name);
  same('★★★★★★ 只有這個資料夾、檔名開頭相符、48 小時內、Google 文件或純文字檔；由舊至新', names(), ['職事表指令 1', '職事表指令 2']);
  same('★★★★★★ 查詢寫明位置，不搜尋整個雲端硬碟', d.calls.filter((c) => c.name === 'Files.list').map((c) => c.args[0].q.split(' and trashed')[0]), ["'" + FOLDER + "' in parents", "'root' in parents and 'me' in owners"]);
  d.page = 1; same('★★★★★ 檔案多過一頁 ⇒ 全部讀到', names(), ['職事表指令 1', '職事表指令 2']); d.page = 0;
  d.loose = true;   // 就算查詢沒有篩選，程式亦要再核對
  same('★★★★★ 檔名、種類、時間由程式再核對一次', names().filter((n) => n !== '職事表指令 刪'), ['職事表指令 1', '職事表指令 2']); d.loose = false;
  sc.config('CHAT_INBOX_FILE_PREFIX', '職事表');
  same('★★★★★ 「職事表現況」永遠不當作指令', names().indexOf('職事表現況'), -1);
  sc.config('CHAT_INBOX_LOOKBACK_HOURS', 50); check('★★★★ 時間照設定', names().indexOf('職事表指令 舊') !== -1);
}

console.log('\n=== HA6 可信來源 ===');
{
  const sc = buildChatInboxScene(); const G = sc.gas;
  const one = (o) => { const f = sc.drop('x', o); return G.listChatInboxFiles_(G.readChatInboxConfig_()).filter((x) => x.id === f.id)[0]; };
  const say = (o) => { const r = G.checkChatInboxFile_(one(o)); return r.error + '|' + r.tellOwner; };
  same('★★★★★★ 擁有人在可以修改的名單 ⇒ 可以', say({}), '|true');
  same('★★★★★★ 只可查看的人、名單以外的人 ⇒ 不可以，亦不通知', [say({ owner: VIEWER }), say({ owner: STRANGER })], ['檔案擁有人不在可以修改的名單內|false', '檔案擁有人不在可以修改的名單內|false']);
  same('★★★★★★ 讀不到擁有人 ⇒ 不可以', [say({ set: { owners: [] } }), say({ set: { owners: undefined } })], ['讀不到檔案的擁有人|false', '讀不到檔案的擁有人|false']);
  same('★★★★★★ 最後由另一個人修改 ⇒ 不可以，通知擁有人', [say({ editor: BEN }), say({ editor: STRANGER })], ['檔案建立之後，被另一個人修改過|true', '檔案建立之後，被另一個人修改過|true']);
  same('★★★★★ 讀不到最後修改的人 ⇒ 不可以', say({ set: { lastModifyingUser: undefined } }), '讀不到最後修改這個檔案的人|true');
  const f = one({}); const t = one({ set: { mimeType: 'text/plain' } });
  sc.drive.files[f.id].text = '甲\n乙';
  same('★★★★ 兩種檔案都讀得到', [G.readChatInboxText_(f).replace(/[\ufeff\r]/g, ''), G.readChatInboxText_(t)], ['甲\n乙', 'x']);
  sc.drive.beforeGet = (id) => { if (id === f.id) sc.drive.edit(id, '改了', STRANGER); };
  same('★★★★★★ 讀的期間有人改動 ⇒ 不用這一次的內容', G.readChatInboxText_(f), null);
}

console.log('\n=== HA7 紀錄、摘要、設定 ===');
{
  const sc = buildChatInboxScene(); const G = sc.gas;
  same('★★★★ 未有紀錄表 ⇒ 空白', G.readChatInboxLog_(), []);
  const h = (t) => G.chatInboxFileHash_(ex(t)); const b = (o, op) => sc.batch(['儲存'], o).replace('假同工', op || '假同工');
  same('★★★★★★ 內容摘要：操作者、換行不同 ⇒ 相同；批次編號不同 ⇒ 不同', [h(b('B1')) === h(b('B1', '另一位').split('\n').join(' ')), h(b('B1')) === h(b('B2'))], [true, false]);
  const cfg = () => { const c = G.readChatInboxConfig_(); return [c.mode, c.prefix, c.hours, c.minutes].join(); };
  same('★★★★★★ 預設：關閉、職事表指令、48 小時、5 分鐘', cfg(), 'OFF,職事表指令,48,5');
  const mode = (v) => { sc.config('CHAT_INBOX_MODE', v); return cfg().split(',')[0]; };
  same('★★★★★★ 只有 FILES 才是開啟', ['files', 'ON', 'SHEET', ''].map(mode), ['FILES', 'OFF', 'OFF', 'OFF']);
  const min = (v) => { sc.config('CHAT_INBOX_INTERVAL_MINUTES', v); return G.readChatInboxConfig_().minutes; };
  same('★★★★ 分鐘數用觸發器接受的值', [1, 3, 5, 7, 20, 90, 'x', 0].map(min), [1, 5, 5, 10, 15, 15, 5, 5]);
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'appsscript.json'), 'utf8'));
  same('★★★★★ 只加 Drive 進階服務；沒有寫明授權範圍', [m.dependencies.enabledAdvancedServices, m.oauthScopes], [[{ userSymbol: 'Drive', version: 'v3', serviceId: 'drive' }], undefined]);
}

finished = true;
console.log(fail === 0 ? '\n全部通過' : '\n失敗 ' + fail + ' 項');
if (fail > 0) process.exitCode = 1;
