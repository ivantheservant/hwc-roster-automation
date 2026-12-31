// 第一百三十一輪批次 MA 組：同一份試算表、同一個專案，同時有兩次執行（round131_* 用）。
//
// Apps Script 每一次執行各自有一套全域變數，所以載入兩份程式；試算表、Script Properties、快取、雲端硬碟、寄信、時鐘共用。
//   ・時鐘：w.pass(分鐘)＝時間過了這麼久。
//   ・文件鎖：拿著超過 w.lockMinutes 就失效，另一次執行拿得到——第 130 輪重測時，一次執行了 17 分鐘的收件就是這樣。

const { buildChatInboxScene, SELF, AMY, BEN, FOLDER } = require('./chat_inbox_scene.js');

function buildTwoRuns(opts) {
  const w = { now: Date.now(), lockMinutes: 6, held: null, a: buildChatInboxScene(opts), b: buildChatInboxScene(opts) };
  class FakeDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(w.now); }
    static now() { return w.now; }
  }
  const ga = w.a.gas;
  [w.a, w.b].forEach((sc, i) => {
    const g = sc.gas;
    g.Date = FakeDate;
    ['SpreadsheetApp', 'PropertiesService', 'CacheService', 'Drive', 'DriveApp', 'UrlFetchApp', 'MailApp', 'nowTimestamp_', 'compactTimestamp_'].forEach((k) => { g[k] = ga[k]; });
    g.Utilities.getUuid = ga.Utilities.getUuid;
    g.Utilities.sleep = (ms) => { w.slept = (w.slept || 0) + ms; w.now += ms; if (w.onSleep) w.onSleep(); };
    g.LockService = Object.assign({}, g.LockService, { getDocumentLock: () => ({
      tryLock: () => {
        if (w.held && w.held.by !== i && w.now - w.held.at < w.lockMinutes * 60000) return false;
        w.held = { by: i, at: w.now };
        return true;
      },
      releaseLock: () => { if (w.held && w.held.by === i) w.held = null; }
    }) });
    sc.config('CHAT_INBOX_MODE', 'FILES');
    sc.user = '';
  });
  w.props = w.a.props; w.drive = w.a.drive; w.mails = w.a.mails;
  w.pass = (minutes) => { w.now += minutes * 60000; };
  w.batch = w.a.batch; w.log = w.a.log; w.inboxLog = w.a.inboxLog;
  w.drop = (text, o) => w.a.drop(text, o);
  /** 甲的一批指令開始執行之後（已寫入，未完成），做 fn。 */
  w.during = (fn) => {
    const run = ga.executeChatCommands_; let done = false;
    ga.executeChatCommands_ = function () {
      const r = run.apply(null, arguments);
      if (!done) { done = true; fn(); }
      return r;
    };
  };
  return w;
}

module.exports = { buildTwoRuns, SELF, AMY, BEN, FOLDER };
