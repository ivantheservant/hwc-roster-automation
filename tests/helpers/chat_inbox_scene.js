// 第一百二十六輪批次 HA 組：AI 助手自動收件的測試場景（round126_* 共用）。
//
// 在 chat_send_scene（已有第 1 版，2099T1）之上加模擬雲端硬碟及交收資料夾。
// 可以修改的人：部署帳戶 SELF、同工 AMY、BEN。只可查看：VIEWER。其他人：STRANGER。假電郵一律 example.invalid。

const { buildChatSendScene, SELF } = require('./chat_send_scene.js');
const { makeDrive } = require('./drive_mock.js');

const AMY = 'amy@example.invalid';
const BEN = 'ben@example.invalid';
const VIEWER = 'viewer@example.invalid';
const STRANGER = 'stranger@example.invalid';
const FOLDER = 'inbox-folder';

function buildChatInboxScene(opts) {
  opts = opts || {};
  const sc = buildChatSendScene(Object.assign({}, opts, { extraFiles: ['ChatInboxSource.gs', 'ChatInbox.gs', 'ChatStatusDoc.gs', 'MutationLock.gs'].filter((f) => require('fs').existsSync(require('path').join(__dirname, '..', '..', 'src', f))).concat(opts.extraFiles || []) }));
  const g = sc.gas;
  sc.config('WEBAPP_ALLOWED_EMAILS', [SELF, AMY, BEN]);
  sc.config('WEBAPP_VIEWER_EMAILS', [VIEWER]);
  sc.drive = makeDrive(g, SELF);
  sc.ss.getId = () => 'main-sheet';
  g.SpreadsheetApp.flush = () => {};
  g.ScriptApp = Object.assign({}, { getOAuthToken: () => 'x' });
  g.ensureConfigKeyRow_ = () => {};
  sc.configWrites = [];
  g.setConfigValue_ = (key, value) => { sc.configWrites.push([key, value]); sc.config(key, value); return { key: key, oldValue: '', newValue: value }; };
  // 登入者：預設部署帳戶；觸發器執行時設為空字串
  sc.user = SELF;
  g.Session = { getActiveUser: () => ({ getEmail: () => sc.user }), getEffectiveUser: () => ({ getEmail: () => SELF }) };
  // round75_harness 把權限檢查換成空函式；自動收件要測「誰可以做」，所以用回真的那一支
  if (typeof g.realAssertWebAppRequestAllowed_ !== 'function') throw new Error('場景沒有載入 WebApp.gs');
  g.assertWebAppRequestAllowed_ = g.realAssertWebAppRequestAllowed_;
  sc.config('WEBAPP_ENABLED', true);
  if (!opts.noFolder) {
    sc.drive.add({ id: FOLDER, name: '職事表交收', set: { mimeType: 'application/vnd.google-apps.folder' } });
    sc.config('CHAT_INBOX_FOLDER_ID', FOLDER);
  }
  // 放一個指令檔；text 可以是指令的一行或多行（陣列 ⇒ 自動加批次）
  // 第一百三十二輪批次 NA 組：AI 交來的改動要有提交人的回覆。預設已經確定；測試「未確定」就用 sc.dropAs。
  sc.said = (text, reply) => text.replace(/(#指令｜[^\n]*?操作者=[^\s｜#]+)/g, (m, head) => head + '｜他的回覆=' + reply);
  sc.dropAs = (text, o) => sc.drive.add(Object.assign({ name: '職事表指令 ' + (sc.drive.n + 1), parent: FOLDER, owner: AMY, text: text }, o || {}));
  sc.drop = (text, o) => sc.dropAs(sc.said(text, '確定'), o);
  sc.inboxLog = () => g.readChatInboxLog_().map((r) => [r.fileName, r.seq, r.batch, r.logBatch, r.status].join('|'));
  return sc;
}

module.exports = { buildChatInboxScene, SELF, AMY, BEN, VIEWER, STRANGER, FOLDER };
