// 第一百二十二輪接續：執行一個 Node 程式，到時限就連子程式一併停止，退出碼 124。
// 用法：node tests/helpers/run_with_limit.js <毫秒> <Node 參數…>
const { spawn } = require('child_process');
const { killTree } = require('../../tools/process-tree.js');

const limitMs = Number(process.argv[2]);
const child = spawn(process.execPath, process.argv.slice(3), { stdio: ['ignore', 'inherit', 'inherit'] });
const timer = setTimeout(function () {
  console.log('\n（測試時限）超過 ' + limitMs + ' 毫秒，連子程式一併停止。');
  killTree(child.pid);
  process.exit(124);
}, limitMs);
child.on('close', function (code) {
  clearTimeout(timer);
  process.exit(code === null ? 1 : code);
});
