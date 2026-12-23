// 第一百二十二輪批次 DC 組：模擬「改壞了檔案、正在等候測試」時按 Ctrl+C。
// Windows 不能向另一個程式送出真正的 SIGINT，所以在工具內觸發同一個訊號事件；
// 事件由計時器觸發 ⇒ 只有工具在等候測試期間讓得出事件循環，才會收到（同步執行就收不到，測試會變紅）。
const fs = require('fs');
const path = require('path');
const SRC_DIR = path.join(__dirname, '..', '..', 'src') + path.sep;
const real = fs.writeFileSync;
let armed = false;
fs.writeFileSync = function (file, data, options) {
  const out = real.call(fs, file, data, options);
  if (!armed && String(file).indexOf(SRC_DIR) === 0) {
    armed = true;
    setTimeout(function () {
      console.log('（模擬）檔案現時已改壞：' + (fs.readFileSync(file, 'utf8') === data));
      process.emit(process.env.INTERRUPT_SIGNAL || 'SIGINT');
    }, 20);
  }
  return out;
};
