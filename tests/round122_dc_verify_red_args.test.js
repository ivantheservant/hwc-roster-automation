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
try {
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
} finally {
  box.dispose();
}

console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
process.exit(failed === 0 ? 0 : 1);
