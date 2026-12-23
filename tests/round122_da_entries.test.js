// 第一百二十二輪批次 DA 組：合堂主日讀經跟主席——幹事實際用的入口（生成、檢查、調整、接受、儲存、匯出文字、下拉選單）。
// 執行方式：node tests/round122_da_entries.test.js（資料全部虛構）
const { buildRound75Scene } = require('./helpers/round75_harness');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(detail).slice(0, 1200)));
  if (!ok) failed++;
}
const J = JSON.stringify;
const TEXT = '合堂主日由主席讀經，留待執事會通知';

/** 場景：主席名單多一位不在讀經名單上的人（P9706 假己）。 */
const sceneOf = function (o) {
  const opt = o || {};
  const sc = buildRound75Scene({ extraFiles: ['WebAppCombined.gs', 'CellDecisions.gs', 'WebApp.gs'].concat(opt.extraFiles || []),
    config: Object.assign({ COMBINED_FOLLOW_CHAIR_POST_IDS: ['READ', 'STR'] }, opt.config || {}), specialRows: opt.specialRows });
  const g = sc.gas; const C = sc.C;
  g.readWeightsForQuarterTune_ = function () { return { rows: [] }; };
  const R = C.RULE_SETTINGS; const E = C.ELIGIBILITY;
  sc.appendRows(sc.ss, sc.S.RULE_SETTINGS, [R.RULE_ID, R.LEVEL, R.ENABLED, R.SCOPE_POST_IDS, R.ON_VIOLATION, R.PRIORITY],
    [{ [R.RULE_ID]: 'SOFT_CHAIR_EQ_ANNOUNCE', [R.LEVEL]: 'SOFT', [R.ENABLED]: true, [R.SCOPE_POST_IDS]: 'CHAIR,ANNOUNCE', [R.ON_VIOLATION]: 'WARN', [R.PRIORITY]: 3 }]);
  sc.appendRows(sc.ss, sc.S.ELIGIBILITY, [E.ELIGIBILITY_ID, E.PERSON_ID, E.POST_ID, E.ELIGIBLE, E.ACTIVE],
    [{ [E.ELIGIBILITY_ID]: 'E99', [E.PERSON_ID]: 'P9706', [E.POST_ID]: 'CHAIR', [E.ELIGIBLE]: true, [E.ACTIVE]: true }]);
  sc.pos = function (sh, headerRow, day, key) {
    const keys = sh.getRange(headerRow, 1, 1, sh.getLastColumn()).getValues()[0];
    for (let r = headerRow + 1; r <= sh.getLastRow(); r++) {
      if (g.toDateString_(sh.getRange(r, 1).getValue(), sc.TZ) === day) return sh.getRange(r, keys.indexOf(key) + 1);
    }
    return null;
  };
  return sc;
};
const suggestionOf = function (sc) { return sc.gas.readGridTextFromSheet_(sc.gas.buildSuggestionSheetName_(sc.Q, 0), sc.TZ); };

console.log('=== 設了合堂種類：主席、讀經一起留空 ===');
{
  const sc = sceneOf(); const g = sc.gas; const day = sc.DATES[1];
  g.apiSaveCombinedServices(sc.Q, [{ serviceDate: day, kind: 'BAPTISM', name: '' }]);
  const note = g.apiGetCombinedServices(sc.Q).note;
  check('〔合堂主日〕視窗寫明讀經由當日主席擔任', note.indexOf('讀經由當日主席擔任（不需要在讀經名單上）；主席未定，讀經亦會留空。') !== -1, note);
  const res = g.apiGenerateDraftExecute(sc.Q);
  check('完成窗：讀經另寫一句；不計入未能安排', res.combinedWaitCount === 2 && res.combinedFollowCount === 1 && res.combinedFollowText === TEXT && res.genuineGapCount === 0,
    J([res.combinedWaitCount, res.combinedFollowCount, res.combinedFollowText, res.genuineGapCount]));
  const cell = sc.pos(sc.gridSheet(0), 2, day, 'READ#1');
  check('職事表：和人手填的格一樣寫法，備註寫明原因', cell.getValue() === sc.getCell(0, day, 'FLOWER#1') && cell.getNote() === TEXT, J([cell.getValue(), cell.getNote()]));
  check('主席那一格的備註照舊', sc.pos(sc.gridSheet(0), 2, day, 'CHAIR#1').getNote() === '合堂主日，留待執事會通知');
  const grid = g.apiGetRosterGrid(sc.Q, 0);
  check('公開檢視的提示寫明原因', J(grid.rows).indexOf(TEXT) !== -1, J(grid.rows[1]).slice(0, 600));
  const item = function () { return g.apiGetPreQuarterChecklist(sc.Q).items.filter(function (i) { return i.id === 'combinedFollow_READ'; })[0]; };
  check('「這一季還要做的」列出讀經 1 格', item() && item().count === 1 && item().label === '合堂主日的讀經（由主席擔任）', J(item()));

  const dv = cell.getDataValidation();
  const dvOther = sc.pos(sc.gridSheet(0), 2, sc.DATES[2], 'READ#1').getDataValidation();
  check('讀經的選單：合堂那一格包括主席名單上的人，其他主日不變', dv.list.indexOf('假己') !== -1 && dvOther.list.indexOf('假己') === -1
    && dv.allowInvalid === true && /合堂主日由主席讀經/.test(dv.helpText), J([dv.list, dvOther.list]));

  const c0 = g.apiCheckMyChanges(sc.Q, 0);
  check('〔檢查我的改動〕：等候的兩格各有原因', c0.blanks.length === 0 && c0.combinedWaiting.length === 2
    && c0.combinedWaiting.filter(function (w) { return w.waitText === TEXT; }).length === 1, J([c0.blanks, c0.combinedWaiting]));

  // ② 收到通知，填一位不在讀經名單的主席
  sc.setCell(0, day, 'CHAIR#1', '假己');
  const c1 = g.apiCheckMyChanges(sc.Q, 0);
  check('填了主席、讀經空白 ⇒ 列出這一格並寫明規則；不再等候', c1.blanks.length === 1 && c1.blanks[0].note === '合堂主日由主席讀經'
    && c1.combinedWaiting.length === 0 && c1.violations.length === 0, J([c1.blanks, c1.combinedWaiting, c1.violations]));
  const adj = g.apiBuildSuggestion(sc.Q, '', []);
  check('〔請系統幫我調整〕：讀經填同一人', suggestionOf(sc)[day + '|READ|1'] === '假己' && suggestionOf(sc)[day + '|CHAIR|1'] === '假己', J([adj.ok, suggestionOf(sc)[day + '|READ|1']]));
  g.apiAcceptSuggestion(sc.Q);
  const c2 = g.apiCheckMyChanges(sc.Q, 1);
  check('接受後：讀經是主席，沒有違反、沒有空格', sc.cellRow(1, day, 'READ')[sc.A.PERSON_ID] === 'P9706' && c2.violations.length === 0 && c2.blanks.length === 0,
    J([sc.cellRow(1, day, 'READ')[sc.A.PERSON_ID], c2.violations, c2.blanks]));

  // ③ 換另一位主席，讀經仍是舊主席
  sc.setCell(1, day, 'CHAIR#1', '假丁');
  const c3 = g.apiCheckMyChanges(sc.Q, 1);
  const hit = c3.violations.filter(function (v) { return J(v).indexOf('合堂主日由主席讀經') !== -1; });
  check('換了主席 ⇒ 檢查寫明讀經應由新主席擔任', hit.length === 1, J(c3.violations));
  g.apiBuildSuggestion(sc.Q, '', []);
  const sug2 = g.readGridTextFromSheet_(g.buildSuggestionSheetName_(sc.Q, 1), sc.TZ);
  check('〔請系統幫我調整〕：讀經建議一併更換', sug2[day + '|READ|1'] === '假丁', J(sug2[day + '|READ|1']));
}

console.log('=== 直接儲存 ===');
{
  const sc = sceneOf(); const g = sc.gas; const day = sc.DATES[1];
  g.apiSaveCombinedServices(sc.Q, [{ serviceDate: day, kind: 'BAPTISM', name: '' }]);
  g.apiGenerateDraftExecute(sc.Q);
  sc.setCell(0, day, 'CHAIR#1', '假己');
  sc.setCell(0, day, 'READ#1', '假己');
  const plan = g.apiSaveAndConfirmPlan(sc.Q);
  check('主席、讀經同填一位不在讀經名單的人 ⇒ 儲存前檢查沒有必須處理的違反', J(plan).indexOf('不在合資格名單') === -1 && !(plan.realViolations || []).length, J(plan).slice(0, 700));
  const saved = g.apiSaveAndConfirmExecute(sc.Q, { decisions: [], confirmedRequestRows: [] });
  check('可以直接儲存', sc.cellRow(saved.versionNo, day, 'READ')[sc.A.PERSON_ID] === 'P9706', J(saved).slice(0, 500));
}
{
  const sc = sceneOf(); const g = sc.gas; const day = sc.DATES[1];
  g.apiSaveCombinedServices(sc.Q, [{ serviceDate: day, kind: 'BAPTISM', name: '' }]);
  g.apiGenerateDraftExecute(sc.Q);
  sc.setCell(0, day, 'CHAIR#1', '名單外講員');
  sc.setCell(0, sc.DATES[0], 'FLOWER#1', '假甲');
  const c = g.apiCheckMyChanges(sc.Q, 0);
  check('主席是名單外的文字 ⇒ 讀經不算空格，寫明請自行填寫', c.blanks.length === 0 && c.combinedWaiting.length === 1 && /自行填寫讀經/.test(c.combinedWaiting[0].waitText), J([c.blanks, c.combinedWaiting]));
  g.apiBuildSuggestion(sc.Q, '', []);
  check('〔請系統幫我調整〕不會自動填', !/^假/.test(suggestionOf(sc)[day + '|READ|1'] || ''), J(suggestionOf(sc)[day + '|READ|1']));
}

console.log('=== 合堂特別主日（沒有設種類）===');
{
  const S = buildRound75Scene().C.SPECIAL_SUNDAYS;
  const row = function (o) {
    return Object.assign({ [S.SPECIAL_ID]: 'SP1', [S.QUARTER_ID]: '2099T1', [S.SERVICE_DATE]: '2099-01-18', [S.TYPE]: 'COMBINED', [S.TITLE]: '堂慶合堂',
      [S.SKIP_POST_IDS]: '', [S.LOCK_POST_IDS]: '', [S.ACTIVE]: true }, o || {});
  };
  const run = function (o, cfg) {
    const sc = sceneOf({ specialRows: [row(o)], config: Object.assign({ SPECIAL_SUNDAYS_ENABLED: ['TRUE', 'BOOL'] }, cfg || {}) });
    const res = sc.gas.apiGenerateDraftExecute(sc.Q);
    const id = function (p) { return String(sc.cellRow(0, '2099-01-18', p)[sc.A.PERSON_ID] || ''); };
    return { sc: sc, res: res, chair: id('CHAIR'), read: id('READ'), flags: String(sc.cellRow(0, '2099-01-18', 'READ')[sc.A.RULE_FLAGS] || '') };
  };
  const a = run();
  check('主席照常自動排 ⇒ 讀經同一人', a.chair && a.chair === a.read, J([a.chair, a.read]));
  const b = run({ [S.SKIP_POST_IDS]: 'CHAIR' });
  check('主席當日不設 ⇒ 讀經留空等候', !b.chair && !b.read && b.flags === 'COMBINED_FOLLOW_CHAIR' && b.res.genuineGapCount === 0, J([b.chair, b.read, b.flags, b.res.genuineGapCount]));
  const c = run({ [S.SKIP_POST_IDS]: 'CHAIR,READ' });
  check('讀經當日亦不設 ⇒ 照特別主日的安排', !c.read && c.flags === 'HARD_SPECIAL_SUNDAY_SKIP', c.flags);
  const d = run({ [S.ACTIVE]: false, [S.SKIP_POST_IDS]: 'CHAIR' });
  const followed = function (x) {
    return x.sc.gas.readServiceDatesNormalized_(x.sc.Q, x.sc.TZ).filter(function (s) { return s.followChairPostIds.length > 0; }).map(function (s) { return s.serviceDate; });
  };
  check('特別主日已停用 ⇒ 不當合堂', !!d.chair && d.flags.indexOf('COMBINED') === -1 && followed(d).length === 0
    && J(followed(a)) === J(['2099-01-18']), J([d.chair, d.read, d.flags, followed(d), followed(a)]));
  const e = run({ [S.SKIP_POST_IDS]: 'CHAIR' }, { COMBINED_FOLLOW_CHAIR_POST_IDS: ['NONE', 'STR'] });
  check('Config 填 NONE ⇒ 讀經照名單排', !e.chair && !!e.read, J([e.chair, e.read]));
}

console.log('=== 申報：主席不能服侍 ===');
{
  const sc = sceneOf(); const g = sc.gas; const day = sc.DATES[1];
  g.apiSaveCombinedServices(sc.Q, [{ serviceDate: day, kind: 'BAPTISM', name: '' }]);
  g.apiGenerateDraftExecute(sc.Q);
  sc.setCell(0, day, 'CHAIR#1', '假己');
  sc.setCell(0, day, 'READ#1', '假己');
  const v = g.apiSaveAndConfirmExecute(sc.Q, { decisions: [], confirmedRequestRows: [] }).versionNo;
  const Q = sc.C.REQUESTS;
  sc.appendRows(sc.ss, sc.S.REQUESTS, [Q.REQUEST_ID, Q.QUARTER_ID, Q.SERVICE_DATE, Q.POST_NAME, Q.PERSON_NAME, Q.REQUEST_TYPE, Q.STATUS], [
    { [Q.QUARTER_ID]: sc.Q, [Q.SERVICE_DATE]: day, [Q.POST_NAME]: '主席', [Q.PERSON_NAME]: '假己', [Q.REQUEST_TYPE]: g.REQUEST_TYPE.CANNOT_SERVE, [Q.STATUS]: '' }]);
  const res = g.applyRequests_(g.planApplyRequests_(sc.Q), []);
  const read = sc.cellRow(res.versionNo, day, 'READ');
  check('主席申報不能服侍 ⇒ 主席、讀經一起留空等候，不找名單上其他人', res.versionNo === v + 1 && !read[sc.A.PERSON_ID]
    && read[sc.A.RULE_FLAGS] === 'COMBINED_FOLLOW_CHAIR' && res.pendingBackfillCount === 0
    && sc.pos(sc.gridSheet(res.versionNo), 2, day, 'READ#1').getNote() === TEXT, J([read, res]));
}

console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
process.exit(failed === 0 ? 0 : 1);
