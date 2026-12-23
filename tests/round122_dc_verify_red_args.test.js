// 第一百二十二輪批次 DC 組：tools/verify-red.js 認得參數；src/ 有未 commit 的改動就不開始；中途中斷會還原檔案。
// 執行方式：node tests/round122_dc_verify_red_args.test.js（只在暫存資料夾的複本執行，不會改動真正的 src/）
const fs = require('fs');
const path = require('path');
const { createVerifyRedSandbox } = require('./helpers/verify_red_sandbox.js');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(detail).slice(0, 1200)));
  if (!ok) failed++;
}
const idsOf = function (out) { return (out.match(/^(?:RED OK|FAIL  )  \[[^\]]+\]/gm) || []).map(function (l) { return l.replace(/^.*\[|\]$/g, ''); }); };
const box = createVerifyRedSandbox();
// 先用 --list 核對選擇是否正確。不正確就立即結束，不可以繼續在複本執行：
// 選擇失效 ⇒ 會執行全套，而全套又包括這個測試，永遠不會完結（2026-12-23 實際發生過）。
[[['db_lifted_day'], 'z122_db_lifted_day'], [['z122_db_future', 'z122_db_vanish'], 'z122_db_future,z122_db_vanish'], [['z122_db_future'], 'z122_db_future'],
  [['z122_db_'], 'z122_db_off,z122_db_future,z122_db_lifted_day,z122_db_vanish,z122_db_move'], [['沒有這一項'], null]].forEach(function (c) {
  const got = box.run(['--list'].concat(c[0]), { limitMs: 30000 });
  const ok = c[1] === null ? !/^z122_/m.test(got.out) : got.status === 0 && got.out.trim().split(/\r?\n/).join() === c[1];
  check('--list ' + c[0].join(' ') + ' ⇒ 只列出應該執行的項目', ok, got.status + '\n' + got.out.slice(0, 300));
});
if (failed > 0) {
  box.dispose();
  console.log('\n' + failed + ' FAILURE(S)（選擇不正確，沒有繼續執行複本）');
  process.exit(1);
}
try {
  console.log('=== --list ===');
  const full = box.run(['--list'], { limitMs: 30000 });
  check('--list 沒有其他參數 ⇒ 列出全套的 id，不執行', full.status === 0 && full.out.trim().split(/\r?\n/).length > 2000 && !/RED OK|===/.test(full.out) && box.status() === '', full.out.slice(0, 300));
  check('不認得的選項 ⇒ 不開始', box.run(['--lst', 'z122_db_future'], { limitMs: 30000 }).status === 2);
  console.log('=== 參數 ===');
  const one = box.run(['db_lifted_day']);
  check('參數是 id 的一部分 ⇒ 只執行含有該文字的項目', one.status === 0 && idsOf(one.out).join() === 'z122_db_lifted_day', one.status + '\n' + one.out.slice(-900));
  check('寫明只執行了一部分，不會寫「ALL RED OK」', /指定的 1 條 RED OK/.test(one.out) && !/ALL RED OK/.test(one.out) && /推送之前仍然要執行全套/.test(one.out), one.out.slice(-600));
  check('執行完畢，檔案全部還原', box.status() === '', box.status());
  const two = box.run(['z122_db_future', 'z122_db_vanish']);
  check('可以給多於一個參數', idsOf(two.out).join() === 'z122_db_future,z122_db_vanish', idsOf(two.out).join());
  const none = box.run(['沒有這一項']);
  check('一個都找不到 ⇒ 立即停止並寫明，不執行任何項目', none.status === 2 && /找不到 id 含有「沒有這一項」的項目/.test(none.out) && idsOf(none.out).length === 0
    && box.status() === '', none.status + '\n' + none.out.slice(0, 600));

  console.log('=== 開始之前核對 src/ ===');
  const file = path.join(box.dir, 'src', 'Utils.gs');
  const raw = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, raw + '\n// 未 commit\n');
  const dirty = box.run(['z122_db_future']);
  check('src/ 有未 commit 的改動 ⇒ 不開始，寫明檔案，改動原封不動', dirty.status === 2 && /src\/ 有未 commit 的改動/.test(dirty.out) && /src\/Utils\.gs/.test(dirty.out)
    && idsOf(dirty.out).length === 0 && fs.readFileSync(file, 'utf8') === raw + '\n// 未 commit\n', dirty.status + '\n' + dirty.out.slice(0, 600));
  box.git(['add', '-A']);
  check('已加入暫存區而未 commit ⇒ 一樣不開始', box.run(['z122_db_future']).status === 2);
  fs.writeFileSync(file, raw);
  box.git(['add', '-A']);
  const extra = path.join(box.dir, 'src', 'NewFile.gs');
  fs.writeFileSync(extra, '// 新檔案\n');
  const untracked = box.run(['z122_db_future']);
  check('src/ 有未加入 git 的新檔案 ⇒ 一樣不開始', untracked.status === 2 && /NewFile\.gs/.test(untracked.out), untracked.out.slice(0, 400));
  fs.unlinkSync(extra);
  fs.writeFileSync(path.join(box.dir, 'tests', 'other.txt'), 'x');
  check('src/ 以外的改動不影響', box.run(['z122_db_future']).status === 0);
  fs.unlinkSync(path.join(box.dir, 'tests', 'other.txt'));

  console.log('=== 中途中斷 ===');
  ['SIGINT', 'SIGTERM'].forEach(function (signal) {
    const cut = box.run(['z122_db_'], { preload: 'interrupt_mid_test.js', env: { INTERRUPT_SIGNAL: signal } });
    check(signal + ' ⇒ 停止、檔案已還原、退出碼不是 0、不會寫通過', /檔案現時已改壞：true/.test(cut.out) && cut.status === 130 && box.status() === ''
      && /中途中斷（/.test(cut.out) && /檔案已經還原/.test(cut.out) && /src\/ 冇殘留/.test(cut.out) && !/條 RED OK（/.test(cut.out) && idsOf(cut.out).length === 0,
    cut.status + '\n' + box.status() + cut.out.slice(-900));
  });

  console.log('=== 時限 ===');
  // 把複本內的測試檔換成「一直不完結，而且開了獨立的子程式」；子程式每 100 毫秒寫一次檔，30 秒後自行結束
  const beat = path.join(box.dir, 'beat.txt');
  const pulse = 'const fs=require("fs");setInterval(()=>{if(fs.existsSync(' + JSON.stringify(beat + '.stop') + '))process.exit();fs.appendFileSync(' + JSON.stringify(beat) + ',".")},100);setTimeout(()=>process.exit(),30000);';
  fs.writeFileSync(path.join(box.dir, 'tests', 'round122_db_exclusion_counts.test.js'),
    'require("child_process").spawn(process.execPath,["-e",' + JSON.stringify(pulse) + '],{stdio:"ignore",detached:true,cwd:require("os").tmpdir()});setTimeout(()=>process.exit(),30000);\n');
  box.git(['add', '-A']);
  box.git(['commit', '-q', '-m', 'hang']);
  const sleep = function (ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
  const stopped = function () {
    const size = function () { return fs.existsSync(beat) ? fs.statSync(beat).size : 0; };
    sleep(500);
    const a = size();
    sleep(1000);
    return a > 0 && size() === a;
  };
  const slow = box.run(['z122_db_future', 'z122_db_vanish'], { limitMs: 20000, env: { VERIFY_RED_TEST_TIMEOUT_MS: '1500' } });
  check('測試檔超時 ⇒ 當作不通過，寫明是哪一條，繼續下一條，檔案已還原', slow.status === 1 && idsOf(slow.out).join() === 'z122_db_future,z122_db_vanish'
    && !/^RED OK {2}\[/m.test(slow.out) && (slow.out.match(/超時：以下測試超過 1\.5 秒/g) || []).length === 2 && !/M src/.test(box.status()), slow.status + '\n' + slow.out.slice(-900));
  check('超時之後，測試開出的子程式亦已停止', stopped());
  fs.rmSync(beat, { force: true });
  const limit = box.run(['z122_db_future'], { limitMs: 4000 });
  check('複本的執行到時限 ⇒ 退出碼 124，子程式一併停止', limit.status === 124 && /測試時限/.test(limit.out) && stopped(), limit.status + '\n' + limit.out.slice(-400));
  // 停止不到的子程式（上面會寫 FAIL）見到這個檔案就自行結束，複本才刪得乾淨
  fs.writeFileSync(beat + '.stop', '');
  sleep(500);
} finally {
  box.dispose();
}

console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
process.exit(failed === 0 ? 0 : 1);
