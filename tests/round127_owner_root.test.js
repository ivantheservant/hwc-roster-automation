// 第一百二十七輪：系統帳戶用 Gemini 提交的檔案放在自己雲端硬碟最外層，自動收件亦要讀到
// 執行方式：node tests/round127_owner_root.test.js
//
//   原因：系統帳戶是共用資料夾的擁有人，Gemini 把檔案放進去會停在確認（畫面不顯示），所以改放最外層。

const { buildChatInboxScene, SELF, AMY, STRANGER } = require('./helpers/chat_inbox_scene.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1800));
}
const same = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want });

console.log('\n=== 讀兩個位置 ===');
{
  const sc = buildChatInboxScene(); const d = sc.drive;
  const put = (name, o) => sc.drop('x', Object.assign({ name: name }, o || {}));
  const names = () => sc.gas.listChatInboxFiles_(sc.gas.readChatInboxConfig_()).map((f) => f.name);
  put('職事表指令 資料夾早', { ago: 50, owner: AMY }); put('職事表指令 最外層', { ago: 40, parent: 'root-id', owner: SELF }); put('職事表指令 資料夾遲', { ago: 30, owner: AMY });
  put('私人文件', { parent: 'root-id', owner: SELF }); put('職事表指令 太舊', { parent: 'root-id', owner: SELF, ago: 49 * 60 }); put('職事表指令 刪', { parent: 'root-id', owner: SELF, set: { trashed: true } });
  put('職事表指令 子資料夾', { parent: 'main-folder' }); put('職事表指令 別人放的', { parent: 'root-id', owner: STRANGER });
  same('★★★★★★ 交收資料夾及自己最外層的檔案都讀到，兩個位置合起來由舊至新；其他一律不讀', names(), ['職事表指令 資料夾早', '職事表指令 最外層', '職事表指令 資料夾遲']);
  put('職事表指令 最外層二', { ago: 20, parent: 'root-id', owner: SELF });
  d.page = 1; same('★★★★★ 兩個位置都逐頁讀完', names(), ['職事表指令 資料夾早', '職事表指令 最外層', '職事表指令 資料夾遲', '職事表指令 最外層二']); d.page = 0;
  check('★★★★★★ 不搬移、不改名、不刪除、不共用', ['Files.update', 'Files.create', 'Permissions.create', 'Permissions.remove'].every((n) => d.count(n) === 0));
}

console.log('\n=== 可信來源照舊 ===');
{
  const sc = buildChatInboxScene(); const G = sc.gas;
  const one = (o) => { const f = sc.drop('x', Object.assign({ parent: 'root-id', owner: SELF }, o)); return G.checkChatInboxFile_(G.listChatInboxFiles_(G.readChatInboxConfig_()).filter((x) => x.id === f.id)[0]).error; };
  same('★★★★★★ 系統帳戶自己的檔案 ⇒ 可以；被別人改過 ⇒ 不可以', [one({}), one({ editor: AMY })], ['', '檔案建立之後，被另一個人修改過']);
  sc.config('WEBAPP_ALLOWED_EMAILS', [AMY]);
  same('★★★★★★ 照名單核對系統帳戶，和其他人一樣', one({}) === '', G.resolveWebAppRole_(SELF).role === 'EDITOR');
}

console.log('\n=== 現況文件未更新時的提示 ===');
{
  const sc = buildChatInboxScene(); const G = sc.gas;
  const was = G.refreshChatStatusDocIfDue_;
  G.refreshChatStatusDocIfDue_ = () => null;   // 處理指令用了太多時間 ⇒ 這次不更新
  check('★★★★★ 寫明仍未更新，請再按一次', /「職事表現況」仍未更新；請再按一次/.test(G.apiCheckChatInboxNow().message));
  G.refreshChatStatusDocIfDue_ = () => ({ error: '' });
  check('★★★★★ 已更新就照舊', /「職事表現況」已更新。$/.test(G.apiCheckChatInboxNow().message));
  G.refreshChatStatusDocIfDue_ = was;
}

console.log('\n=== 現況不可以列出確認碼 ===');
{
  const fs = require('fs'); const path = require('path');
  const { buildChatRosterScene } = require('./helpers/chat_roster_scene.js');
  const sc = buildChatRosterScene({ extraFiles: fs.readdirSync(path.join(__dirname, '..', 'src')).filter((f) => /^Chat.*\.gs$/.test(f)) }); const g = sc.gas;
  const cache = {}; g.CacheService = { getScriptCache: () => ({ get: (k) => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) };
  const code = (/確認碼是 (\d{4})/.exec(sc.run(sc.batch(['整季重設'], 'R1')).rows[0].reason) || [])[1];
  const text = g.buildChatSituation_('2099T1').split('【指令】\n')[1].split('\n\n')[0];
  check('★★★★★★ 執行結果有確認碼，現況沒有，並寫明要由使用者說出', /^\d{4}$/.test(code) && !/確認碼(是)? ?\d{4}/.test(text) && text.indexOf(code) === -1 && /AI 不可以猜，亦不可以代填/.test(text), text);
}

console.log(fail === 0 ? '\n全部通過' : '\n失敗 ' + fail + ' 項');
if (fail > 0) process.exitCode = 1;
