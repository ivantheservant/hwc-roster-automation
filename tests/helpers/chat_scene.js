// 第一百二十三輪批次：〔貼上指令〕的測試場景（round123_* 至 round126_* 共用）。
//
// 沿用 unavailable_scene（2099T1 四個主日：1 月 4、11、18、25 日），另加：
//   英文名、別名；一對同名的人（假辛 × 2）；領詩（WORSHIP）及讀經（READ）可以預先安排；詩班組別（CHOIR）；
//   身分、暫時不做、排表偏好、預先安排、合堂、詩班獻詩的工作表。
// 假 ID（P97xx）、假名、假季度。

const { buildUnavailableScene } = require('./unavailable_scene.js');
const { seedSheet } = require('./mock_sheets_realistic.js');

const CHAT_FILES = ['WebAppExclusions.gs', 'WebAppRoles.gs', 'WebAppEligibility.gs', 'EligibilitySheetEditor.gs', 'WebAppWeightEdit.gs',
  'PreAssign.gs', 'StaffingCheck.gs', 'ChoirRule.gs', 'ChatCommandParse.gs', 'ChatCommand.gs', 'ChatCommandRun.gs', 'ChatCommandState.gs', 'ChatRoster.gs', 'ChatFlow.gs', 'ChatQuery.gs', 'ChatRestore.gs', 'ChatSend.gs', 'ChatJob.gs', 'ChatDeliver.gs', 'ChatMail.gs', 'ChatHints.gs',
  'ChatInboxSource.gs', 'ChatStatusDoc.gs'];

function buildChatScene(opts) {
  opts = opts || {};
  const sc = buildUnavailableScene({
    extraFiles: CHAT_FILES.concat(opts.extraFiles || []),
    config: Object.assign({ PREASSIGN_POST_IDS: ['WORSHIP,READ', 'STR'] }, opts.config || {}),
    roles: opts.roles, today: opts.today
  });
  const g = sc.gas; const C = sc.C; const S = sc.S;
  g.Utilities.DigestAlgorithm = { SHA_256: 'SHA_256' };
  g.Utilities.Charset = { UTF_8: 'UTF_8' };
  g.Utilities.computeDigest = (algo, input) => Array.from(require('crypto').createHash('sha256').update(Buffer.from(String(input), 'utf8')).digest());
  // 未完成的工作記在 Script Properties：真的存取
  sc.props = {};
  g.PropertiesService = { getScriptProperties: () => ({
    getProperty: (k) => (sc.props[k] === undefined ? null : sc.props[k]), setProperty: (k, v) => { if (Buffer.byteLength(String(v)) > 9 * 1024) throw new Error('Argument too large: value'); sc.props[k] = String(v); }, deleteProperty: (k) => { delete sc.props[k]; }, getKeys: () => Object.keys(sc.props) }) };
  const headerOf = (name) => { const sh = sc.ss.getSheetByName(name); return sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0]; };
  const append = (name, rows) => sc.appendRows(sc.ss, name, headerOf(name), rows);
  const N = C.NAME_MAPPING;
  const nm = sc.ss.getSheetByName(S.NAME_MAPPING);
  const enCol = nm.getLastColumn() + 1;
  nm.getRange(1, enCol, 2, 1).setValues([['英文名'], [N.NAME_EN]]);
  const EN = { P9701: 'Gap Test', P9702: 'Yuet Test', P9703: 'Bing Test' };
  for (let r = 3; r <= nm.getLastRow(); r++) nm.getRange(r, enCol).setValue(EN[String(nm.getRange(r, 1).getValue())] || '');
  append(S.NAME_MAPPING, [
    { [N.PERSON_ID]: 'P9708', [N.NAME_TC]: '假辛', [N.NAME_EN]: 'Sun One', [N.ACTIVE]: true },
    { [N.PERSON_ID]: 'P9709', [N.NAME_TC]: '假辛', [N.NAME_EN]: 'Sun Two', [N.ACTIVE]: true },
    { [N.PERSON_ID]: 'P9710', [N.NAME_TC]: '假停用', [N.NAME_EN]: '', [N.ACTIVE]: false }]);
  // 不能服侍要是有效的規則，人手檢查才會計算
  const Q = C.RULE_SETTINGS;
  const ruleSheet = sc.ss.getSheetByName(S.RULE_SETTINGS);
  const unavRule = { [Q.RULE_ID]: g.RULE_IDS ? g.RULE_IDS.UNAVAILABLE : 'HARD_UNAVAILABLE', [Q.LEVEL]: 'HARD', [Q.ENABLED]: true, [Q.PRIORITY]: 1 };
  if (ruleSheet) append(S.RULE_SETTINGS, [unavRule]); else seedSheet(sc.ss, S.RULE_SETTINGS, ['T'], Object.keys(Q).map((k) => Q[k]), [unavRule]);
  const seed = (name, cols, rows) => seedSheet(sc.ss, name, ['T'], Object.keys(cols).map((k) => cols[k]), rows || []);
  const L = C.NAME_ALIAS;
  seed(S.NAME_ALIAS, L, [
    { [L.ALIAS]: '阿甲', [L.PERSON_ID]: 'P9701', [L.ACTIVE]: true },
    { [L.ALIAS]: '小丙', [L.PERSON_ID]: 'P9703', [L.ACTIVE]: true },
    { [L.ALIAS]: '小丙', [L.PERSON_ID]: 'P9704', [L.ACTIVE]: true }]);
  const P = C.POSTS;
  append(S.POSTS, [{ [P.POST_ID]: 'CHOIR', [P.POST_NAME_TC]: '詩班', [P.SLOT_COUNT]: 1, [P.AUTO_GENERATE]: false,
    [P.DISPLAY_ORDER]: 90, [P.ACTIVE]: true, [P.SHOW_IN_ROSTER]: false }]);
  const posts = sc.ss.getSheetByName(S.POSTS);
  if (posts.getRange(2, 1, 1, posts.getLastColumn()).getValues()[0].indexOf(P.SHOW_IN_ROSTER) === -1) {
    const col = posts.getLastColumn() + 1;
    posts.getRange(1, col, 2, 1).setValues([['在職事表顯示'], [P.SHOW_IN_ROSTER]]);
    posts.getRange(posts.getLastRow(), col).setValue(false);
  }
  const E = C.ELIGIBILITY;
  const el = sc.ss.getSheetByName(S.ELIGIBILITY);
  const have = el.getRange(2, 1, 1, el.getLastColumn()).getValues()[0];
  [E.HISTORICAL_COUNT, E.SOURCE, E.ADDED_BY, E.ADDED_AT].filter((k) => have.indexOf(k) === -1).forEach((k) => {
    el.getRange(1, el.getLastColumn() + 1, 2, 1).setValues([[k], [k]]);
  });
  const U = C.UNAVAILABLE;
  if (!sc.ss.getSheetByName(S.UNAVAILABLE)) seed(S.UNAVAILABLE, U, []);
  seed(S.PERSON_POST_EXCLUSIONS, C.PERSON_POST_EXCLUSIONS, opts.exclusions);
  seed(S.PERSON_POST_WEIGHT, C.PERSON_POST_WEIGHT, opts.weights);
  seed(S.PRE_ASSIGNMENTS, C.PRE_ASSIGNMENTS, opts.preAssign);
  sc.state = (q) => { g.beginSheetReadMemo_(); try { return g.readChatState_(q || '2099T1'); } finally { g.endSheetReadMemo_(); } };
  sc.plan = (text, q) => g.planChatCommands_(sc.state(q), text);
  // 一批指令的文字；行尾的編號自動計算
  sc.batch = (rows, id, q) => ['#指令｜' + (id || 'B1') + '｜' + (q || '2099T1') + '｜操作者=假同工']
    .concat(rows.map((r, i) => (i + 1) + '｜' + r)).concat(['#完｜' + (id || 'B1') + '｜最後編號 ' + rows.length]).join('\n');
  // 畫面的做法：先核對，再用核對得到的指紋執行
  sc.run = (text, q, options) => g.apiChatCommandExecute(q || '2099T1', text, g.apiChatCommandPlan(q || '2099T1', text).fingerprint, options);
  sc.log = () => (sc.ss.getSheetByName(S.CHAT_COMMAND_LOG) ? g.readSheet_(S.CHAT_COMMAND_LOG) : []);
  sc.sheetText = (name) => {
    const sh = sc.ss.getSheetByName(name);
    return sh ? JSON.stringify(sh.getRange(1, 1, Math.max(1, sh.getLastRow()), Math.max(1, sh.getLastColumn())).getValues()) : '';
  };
  return sc;
}

module.exports = { buildChatScene, CHAT_FILES };
