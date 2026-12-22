// 第一百一十九輪批次 AB 組：「1 月可以做、之後多數不能服侍」的假資料（全部虛構），測試及量度共用。
const D = require('./round118_data');

/**
 * 13 個主日，最後一個是合堂（主席、報告不自動排）⇒ 主席 12 個主日。
 *   P9010 只有首 5 個主日可以、P9012 只有首 3 個、P9003 首 6 個、P9007 首 4 個；P9001 首 4 個主日不能服侍。
 * @param {Object} gas 沙箱
 * @param {number} seed RANDOM_SEED
 * @param {Object=} options 同 round118_data 的 contextOf()
 */
function lateContextOf(gas, seed, options) {
  const c = D.contextOf(gas, Object.assign({ randomSeed: seed, scoreTieEpsilon: 3, janAway: false }, options || {}));
  const dates = c.serviceDates.map(function (x) { return x.serviceDate; });
  const last = dates.length - 1;
  const away = function (id, from, to) { c.unavailable = c.unavailable.concat(D.M.buildUnavailable([id], dates[from], dates[to])); };
  away('P9010', 5, last);
  away('P9012', 3, last);
  away('P9003', 6, last);
  away('P9007', 4, last);
  away('P9001', 0, 3);
  c.serviceDates[last].noAutoPostIds = ['CHAIR', 'ANNOUNCE'];
  return c;
}

/** 派工的簡短指紋（逐格比對用）。 */
function fingerprint(rows) {
  let h = 5381;
  rows.map(function (a) { return a.personId || '-'; }).join('|').split('').forEach(function (ch) { h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0; });
  return h;
}

module.exports = { lateContextOf: lateContextOf, fingerprint: fingerprint };
