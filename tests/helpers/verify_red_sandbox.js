// 第一百二十二輪批次 DC 組：在系統暫存資料夾開一個有 git 的複本，供測試執行 tools/verify-red.js。
// 這個工具會暫時改寫 src/，亦要求 src/ 沒有未 commit 的改動，所以測試不可以在真正的資料夾執行它。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

// 每次在複本執行的時限：到時限就連子程式一併停止，退出碼 124（tests/helpers/run_with_limit.js）
const RUN_LIMIT_MS = 3 * 60 * 1000;

const ROOT = path.join(__dirname, '..', '..');

/** @returns {{dir: string, run: function(string[], Object=): {status: number, out: string}, status: function(): string, dispose: function(): void}} */
function createVerifyRedSandbox() {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'verify-red-'));
  // docs 亦要：註冊表有幾條是改文件的
  ['src', 'tests', 'tools', 'docs'].forEach(function (d) { fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true }); });
  const dispose = function () { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); };
  const git = function (args) {
    return execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.quotepath=false',
      '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath='].concat(args), { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: Object.assign({}, process.env, { GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' }) });
  };
  git(['init', '-q']);
  // 防毒軟件間中會鎖住剛寫入的檔案（Permission denied），稍等再試
  const retry = function (args) {
    for (let i = 0; ; i++) {
      try { return git(args); } catch (err) {
        if (i >= 5) { dispose(); throw err; }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
      }
    }
  };
  retry(['add', '-A']);
  retry(['commit', '-q', '-m', 'sandbox']);
  return {
    dir: dir,
    // preload：在工具之前載入的輔助檔（tests/helpers 內的檔名）；limitMs：時限
    run: function (args, o) {
      const opt = o || {};
      const env = Object.assign({}, process.env, { VERIFY_RED_ONLY: '' }, opt.env || {});
      const pre = opt.preload ? ['--require', path.join(dir, 'tests', 'helpers', opt.preload)] : [];
      const limited = [path.join(__dirname, 'run_with_limit.js'), String(opt.limitMs || RUN_LIMIT_MS)];
      try {
        return { status: 0, out: execFileSync(process.execPath, limited.concat(pre, [path.join('tools', 'verify-red.js')], args),
          { cwd: dir, encoding: 'utf8', stdio: 'pipe', env: env, maxBuffer: 256 * 1024 * 1024 }) };
      } catch (e) {
        return { status: e.status === undefined || e.status === null ? -1 : e.status, out: String(e.stdout || '') + String(e.stderr || '') };
      }
    },
    status: function () { return git(['status', '--porcelain']); },
    git: git,
    dispose: dispose
  };
}

module.exports = { createVerifyRedSandbox: createVerifyRedSandbox };
