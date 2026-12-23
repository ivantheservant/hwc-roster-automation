// 第一百二十四輪批次：已經有一版職事表的〔貼上指令〕場景（round124_* 起共用）。
//
// 在 chat_scene 之上加兩個崗位：報告（要堂委或執事，跟主席）、司事（三個位置，同一日不可以重複）；
// 再用真的〔生成〕及〔儲存〕做出第 1 版，內容固定（ROSTER），每個測試由同一起點開始。
// 1 月 4 日讀經留空（系統應該安排而未安排的格）；1 月 25 日司事第 3 位留空；講員 1 月 4 日是名單以外的人。
// 假 ID（P97xx）、假名、假季度。

const { buildChatScene } = require('./chat_scene.js');

const D = ['2099-01-04', '2099-01-11', '2099-01-18', '2099-01-25'];
/** 崗位#位置 → 四個主日的人 */
const ROSTER = {
  'CHAIR#1': ['假丙', '假甲', '假丙', '假甲'], 'ANNOUNCE#1': ['假丙', '假丁', '假丙', '假丁'], 'READ#1': ['', '假乙', '假戊', '假乙'],
  'WORSHIP#1': ['假甲', '假丙', '假乙', '假丙'],
  'USHER#1': ['假丁', '假戊', '假丁', '假戊'], 'USHER#2': ['假戊', '假庚', '假庚', '假丁'], 'USHER#3': ['假庚', '假丁', '假戊', ''],
  'FLOWER#1': ['', '假乙', '', ''], 'PREACH#1': ['客席甲', '', '', '']
};

function addColumn(sh, key) {
  const col = sh.getLastColumn() + 1;
  sh.getRange(1, col, 2, 1).setValues([[key], [key]]);
  return col;
}

function buildChatRosterScene(opts) {
  opts = opts || {};
  const sc = buildChatScene(Object.assign({}, opts, {
    config: Object.assign({ PREASSIGN_POST_IDS: ['WORSHIP', 'STR'] }, opts.config || {}),
    extraFiles: ['StateSource.gs', 'QuarterReset.gs', 'Menu.gs', 'WebAppQuarterReset.gs'].concat(opts.extraFiles || [])
  }));
  const C = sc.C; const S = sc.S; const P = C.POSTS; const Q = C.RULE_SETTINGS; const O = C.ROLES; const E = C.ELIGIBILITY;
  const headerOf = (name) => { const sh = sc.ss.getSheetByName(name); return sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0]; };
  const append = (name, rows) => sc.appendRows(sc.ss, name, headerOf(name), rows);
  addColumn(sc.ss.getSheetByName(S.POSTS), P.REQUIRED_ROLES);
  append(S.POSTS, [
    { [P.POST_ID]: 'ANNOUNCE', [P.POST_NAME_TC]: '報告', [P.SLOT_COUNT]: 1, [P.FREQUENCY]: 'WEEKLY', [P.AUTO_GENERATE]: true, [P.ALLOW_CONSECUTIVE]: 'ALLOW',
      [P.DISPLAY_ORDER]: 6, [P.ACTIVE]: true, [P.EMPTY_DISPLAY]: 'PENDING', [P.REQUIRED_ROLES]: 'COMMITTEE,DEACON', [P.SHOW_IN_ROSTER]: '' },
    { [P.POST_ID]: 'USHER', [P.POST_NAME_TC]: '司事', [P.SLOT_COUNT]: 3, [P.DISTINCT_WITHIN_POST]: true, [P.FREQUENCY]: 'WEEKLY', [P.AUTO_GENERATE]: true,
      [P.ALLOW_CONSECUTIVE]: 'ALLOW', [P.DISPLAY_ORDER]: 7, [P.ACTIVE]: true, [P.EMPTY_DISPLAY]: 'PENDING', [P.SHOW_IN_ROSTER]: '' }]);
  // 領詩和現場一樣不由系統排（預先安排的崗位）
  const ps = sc.ss.getSheetByName(S.POSTS);
  for (let r = 3; r <= ps.getLastRow(); r++) {
    if (ps.getRange(r, 1).getValue() === 'WORSHIP') ps.getRange(r, headerOf(S.POSTS).indexOf(P.AUTO_GENERATE) + 1).setValue(false);
  }
  const who = ['P9701', 'P9702', 'P9703', 'P9704', 'P9705', 'P9707'];
  append(S.ELIGIBILITY, who.map((id) => ({ [E.ELIGIBILITY_ID]: 'EU' + id, [E.PERSON_ID]: id, [E.POST_ID]: 'USHER', [E.ELIGIBLE]: true, [E.ACTIVE]: true }))
    .concat(['P9703', 'P9704'].map((id) => ({ [E.ELIGIBILITY_ID]: 'EA' + id, [E.PERSON_ID]: id, [E.POST_ID]: 'ANNOUNCE', [E.ELIGIBLE]: true, [E.ACTIVE]: true }))));
  append(S.ROLES, [['P9703', 'COMMITTEE'], ['P9704', 'COMMITTEE']].map((x, i) => ({ [O.ROLE_ASSIGNMENT_ID]: 'RX' + i, [O.PERSON_ID]: x[0],
    [O.ROLE_CODE]: x[1], [O.EFFECTIVE_FROM]: '2098-01-01', [O.ACTIVE]: true })));
  append(S.RULE_SETTINGS, [
    { [Q.RULE_ID]: 'HARD_DISTINCT_SLOT', [Q.LEVEL]: 'HARD', [Q.ENABLED]: true, [Q.PRIORITY]: 1 },
    { [Q.RULE_ID]: 'SOFT_CHAIR_EQ_ANNOUNCE', [Q.LEVEL]: 'SOFT', [Q.ENABLED]: true, [Q.SCOPE_POST_IDS]: 'CHAIR,ANNOUNCE', [Q.PRIORITY]: 3 }]);

  // 確認碼：真的存取，時鐘由測試控制
  sc.cache = {};
  sc.gas.CacheService = { getScriptCache: () => ({ get: (k) => (sc.cache[k] === undefined ? null : sc.cache[k]), put: (k, v) => { sc.cache[k] = v; }, remove: (k) => { delete sc.cache[k]; } }) };
  // 整季重設：雲端硬碟的檔案用空清單
  ['listRosterPdfFilesForQuarter_', 'listEditableCopyFilesForQuarter_', 'listEmptyVersionFoldersForReset_'].forEach((f) => { sc.gas[f] = () => []; });
  if (opts.noVersion) return sc;
  const gen = sc.gas.apiGenerateDraftExecute(sc.Q);
  if (gen.ok === false) throw new Error('場景生成不到初稿：' + gen.message);
  Object.keys(ROSTER).forEach((key) => D.forEach((d, i) => sc.setCell(0, d, key, ROSTER[key][i])));
  const saved = sc.gas.apiSaveAndConfirmExecute(sc.Q, { decisions: [], confirmedRequestRows: [] });
  if (saved.versionNo !== 1) throw new Error('場景儲存不到第 1 版：' + JSON.stringify(saved).slice(0, 500));
  sc.cell = (d, key) => sc.getCell(sc.gas.findLatestVersionNo_(sc.Q), d, key);
  sc.put = (d, key, v) => sc.setCell(sc.gas.findLatestVersionNo_(sc.Q), d, key, v);
  sc.grid = (v) => { const n = v === undefined ? sc.gas.findLatestVersionNo_(sc.Q) : v; return Object.keys(ROSTER).map((k) => k + ' ' + D.map((d) => sc.getCell(n, d, k)).join(',')); };
  return sc;
}

module.exports = { buildChatRosterScene, ROSTER, D };
