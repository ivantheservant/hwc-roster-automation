// 第一百二十三輪批次 EC 組：〔貼上指令〕的畫面測試工具（round123_ec 至 round126_* 共用）。
// 載入真的前端程式，google.script.run 直接接上同一個模擬試算表的伺服器函式，不另外寫假回覆。

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadUiScripts } = require('./ui_loader.js');

const UI_FILES = (fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'ui', 'Index.html'), 'utf8').match(/includeHtml\('ui\/(Script\w*)'\)/g) || [])
  .map((x) => x.replace(/^.*ui\//, '').replace(/'\)$/, '') + '.html').filter((f) => f !== 'ScriptBoot.html');
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
function makeUi(sc, opts) {
  const ui = loadUiScripts(UI_FILES);
  ui.setTimeout = () => 0; ui.setInterval = () => 0; ui.clearInterval = () => {};
  const e = { ui: ui, sc: sc, calls: [], copied: [], canCopy: true, q: (expr) => vm.runInContext(expr, ui) };
  ui.navigator = { clipboard: { writeText: (t) => { if (!e.canCopy) return Promise.reject(new Error('不准')); e.copied.push(t); return Promise.resolve(); } } };
  ui.document.execCommand = () => false;
  const run = (ok, bad) => new Proxy({}, { get: (_t, name) => {
    if (name === 'withSuccessHandler') return (fn) => run(fn, bad);
    if (name === 'withFailureHandler') return (fn) => run(ok, fn);
    return (...args) => {
      e.calls.push(name);
      let res; let err = null;
      try { res = JSON.parse(JSON.stringify(sc.gas[name](...JSON.parse(JSON.stringify(args))) || null)); } catch (x) { err = x; }
      setImmediate(() => { if (err) bad(err); else ok(res); });
    };
  } });
  ui.google.script.run = run();
  e.q("currentQuarterId = '2099T1'; loadDashboard = async () => { dashboardStale_ = false; };" + (opts && opts.viewer ? 'setViewOnly_(true);' : ''));
  const node = (id) => ui.document.getElementById(id);
  e.title = () => node('modalTitle').textContent;
  e.body = () => node('modalBody').flatten().map((n) => n._text).join('\n');
  e.buttons = () => node('modalBody').flatten().concat(node('modalActions').flatten()).filter((n) => n.tagName === 'BUTTON');
  e.button = (label) => e.buttons().filter((b) => (label instanceof RegExp ? label.test(b.textContent) : b.textContent === label))[0];
  e.press = async (label) => { const b = e.button(label); if (!b) throw new Error('沒有按鈕：' + label + '；現有：' + e.buttons().map((x) => x.textContent).join('、')); if (!b.disabled) b.fire('click'); await settle(); };
  e.paste = (text) => { const t = e.q('chatNodes_.input'); t.value = text; t.fire('input'); };
  e.run = () => e.q('chatNodes_.run');
  e.node = node;
  return e;
}

module.exports = { makeUi, settle, UI_FILES };
