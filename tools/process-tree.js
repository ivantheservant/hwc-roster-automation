// 第一百二十二輪接續：停止一個程式及它開出的所有子程式。
//
// Node 的 child.kill() 只停止直接的那一個。在 Windows，一般的子程式會跟着結束，但以 detached 開出的不會；
// 其他系統則兩種都不會。所以要按父子關係逐個停止。只傳入自己開的程式的 pid。
const { execFileSync } = require('child_process');

/**
 * @param {number} pid 自己開的程式
 * @returns {void}
 */
function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 30000, windowsHide: true });
      return;
    }
    const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', timeout: 30000 }).split('\n')
      .map(function (l) { return l.trim().split(/\s+/).map(Number); });
    const all = [pid];
    for (let i = 0; i < all.length; i++) rows.forEach(function (r) { if (r[1] === all[i] && all.indexOf(r[0]) === -1) all.push(r[0]); });
    all.forEach(function (p) { try { process.kill(p, 'SIGKILL'); } catch (err) { /* 已經結束 */ } });
  } catch (err) {
    // 程式剛好已經結束，taskkill 會回報找不到；盡力再停止直接的那一個
    try { process.kill(pid, 'SIGKILL'); } catch (e) { /* 已經結束 */ }
  }
}

module.exports = { killTree: killTree };
