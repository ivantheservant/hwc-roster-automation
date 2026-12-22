// 第一百二十輪批次 BB 組：src/ 內不可以有兩個同名的全域函式（Apps Script 只會用其中一份，另一份靜靜失效）。
// 執行方式：node tests/round120_bb_duplicates.test.js
//
//   BB1 靜態：沒有同名的全域函式或常數
//   BB2 readQuarterDateRangeForUnavailable_()：讀不到季度時，三個呼叫端各自正確處理
//   BB3 sendRecipientKey_()：勾選收件人、分批寄出、續寄用同一個鍵；續寄時名單收件人不會多收一封
// 假 ID（P97xx）、example.invalid。

const fs = require('fs');
const path = require('path');
const { buildUnavailableScene, T1 } = require('./helpers/unavailable_scene.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1000));
}
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有跑完'); process.exitCode = 1; } });

console.log('\n=== BB1 沒有同名的全域 ===');
/** @returns {string[]} 每項「名稱：檔案:行號、檔案:行號」 */
function duplicatedGlobals(sources) {
  const at = {};
  Object.keys(sources).forEach((file) => sources[file].split(/\r?\n/).forEach((line, i) => {
    const m = /^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(line) || /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (m) (at['$' + m[1]] = at['$' + m[1]] || []).push(file + ':' + (i + 1));
  }));
  return Object.keys(at).filter((n) => at[n].length > 1).map((n) => n.slice(1) + '：' + at[n].join('、'));
}
{
  const SRC = path.join(__dirname, '..', 'src');
  const sources = {};
  fs.readdirSync(SRC).filter((f) => /\.gs$/.test(f)).forEach((f) => { sources[f] = fs.readFileSync(path.join(SRC, f), 'utf8'); });
  const dup = duplicatedGlobals(sources);
  check('★★★★★★ src/ 內沒有兩個同名的全域函式或常數', dup.length === 0, dup.join('\n      '));
  check('★★★★★ 掃描真的捉得到：不同檔案、同一檔案都算', duplicatedGlobals({ 'a.gs': 'function x_() {}\nconst Y = 1;', 'b.gs': 'function x_(a) {}\nfunction z_() {}\nfunction z_() {}\n  function Y() {}' })
    .join('|') === 'x_：a.gs:1、b.gs:1|z_：b.gs:2、b.gs:3');
}

console.log('\n=== BB2 讀不到季度 ===');
{
  const sc = buildUnavailableScene(); const g = sc.gas; const U = sc.C.UNAVAILABLE;
  const logs = [];
  g.log_ = (level, msg) => logs.push(level + ' ' + msg);
  g.apiSaveUnavailable({ quarterId: '2099T1', personId: 'P9701', dateFrom: T1[1], dateTo: T1[1], appliesTo: 'ALL', reason: '' });
  check('★★★★★ 正常時：讀到季度的日子範圍；沒有這一季 ⇒ null', JSON.stringify(g.readQuarterDateRangeForUnavailable_('2099T1', sc.TZ)) === '{"start":"2099-01-01","end":"2099-01-31"}'
    && g.readQuarterDateRangeForUnavailable_('2097T1', sc.TZ) === null);
  check('★★★★★ 正常時：等候確認 0 項', g.countPendingSubmissionsForQuarterSafe_('2099T1') === 0);
  logs.length = 0;
  g.findQuarter_ = () => { throw new Error('讀不到 Quarters'); };
  let list = null; let err = '';
  try { list = g.buildUnavailableList_('2099T1', ''); } catch (e) { err = e.message; }
  check('★★★★★★ 列表照樣打開，不過濾，記 WARN', list && list.current.length === sc.unav().length && logs.some((l) => /^WARN .*讀不到季度日期/.test(l)), { err: err, logs: logs });
  let stopped = '';
  try { g.autoConfirmPendingSubmissionsForQuarter_('2099T1', g.UNAVAILABLE_AUTO_CONFIRM_BY.GENERATE); } catch (e) { stopped = e.message; }
  check('★★★★★★ 自動確認停下來並寫明原因，不會靜靜略過', /未能自動確認/.test(stopped) && /甚麼都沒有改動/.test(stopped), stopped);
  check('★★★★★★ 等候確認的數目是 -1（讀不到），不會變成 0', g.countPendingSubmissionsForQuarterSafe_('2099T1') === -1);
}

console.log('\n=== BB3 收件人的識別鍵 ===');
{
  const sc = buildUnavailableScene({ extraFiles: ['SendOptions.gs', 'SendBatch.gs'] }); const g = sc.gas; const L = sc.C.SEND_LOG;
  check('★★★★★★ 事奉人員用 PersonID；名單收件人用 LIST: 加電郵小寫', g.sendRecipientKey_({ personId: 'P9701', email: 'a@example.invalid' }) === 'P9701'
    && g.sendRecipientKey_({ personId: '', email: ' Office@Example.invalid ' }) === 'LIST:office@example.invalid');
  const row = (o) => { const r = {}; r[L.PERSON_ID] = o.p || ''; r[L.EMAIL] = o.e || ''; r[L.SEND_BATCH_ID] = 'SB-1'; return r; };
  const done = g.readSendBatchProcessedKeys_({ id: 'SB-1', quarterId: '2099T1', versionNo: 1, stage: 'OFFICIAL', startedAtMs: 0 },
    [row({ p: 'P9701', e: 'a@example.invalid' }), row({ e: 'Office@example.invalid' }), row({})]);
  const recipients = [{ personId: 'P9701', email: 'a@example.invalid' }, { personId: 'P9702', email: 'b@example.invalid' }, { personId: '', email: 'office@example.invalid' }];
  const todo = recipients.filter((r) => !done[g.sendRecipientKey_(r)]);
  check('★★★★★★ 續寄時，已經寄過的名單收件人不會再收一封', todo.length === 1 && todo[0].personId === 'P9702', { done: done, todo: todo });
  check('★★★★★ 沒有 PersonID 又沒有電郵的行不計', Object.keys(done).length === 2, done);
}

finished = true;
console.log('\n' + (fail === 0 ? 'ALL PASS' : fail + ' FAILED'));
process.exitCode = fail === 0 ? 0 : 1;
