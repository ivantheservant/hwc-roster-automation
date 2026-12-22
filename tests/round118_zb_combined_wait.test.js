// 第一百一十八輪批次 ZB 組：合堂主日（ServiceDates.CombinedKind 有值）的主席、報告不自動排，留待執事會通知。
// 執行方式：node tests/round118_zb_combined_wait.test.js（資料全部虛構）
const { loadGasSource, FILES_FOR_GENERATOR } = require('./helpers/gas_loader');
const { buildRound75Scene } = require('./helpers/round75_harness');
const D = require('./helpers/round118_data');

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '\n      ' + String(detail).slice(0, 900)));
  if (!ok) failed++;
}
const J = JSON.stringify;
const WAIT = '合堂主日，留待執事會通知';
const gas = loadGasSource(FILES_FOR_GENERATOR.concat(['Verify.gs', 'SuggestionSheet.gs', 'RequestsApply.gs', 'RosterWriter.gs', 'RosterOutput.gs']));

console.log('=== Config ===');
check('預設主席、報告；去空白去重；NONE ⇒ 全部照常', J(gas.parseCombinedNoAutoPostIds_('')) === J(['CHAIR', 'ANNOUNCE'])
  && J(gas.parseCombinedNoAutoPostIds_(' CHAIR , DEACON,CHAIR ')) === J(['CHAIR', 'DEACON']) && gas.parseCombinedNoAutoPostIds_('NONE').length === 0);

console.log('=== 生成（多 seed）===');
const withCombined = function (o, ids) {
  const c = D.contextOf(gas, o);
  c.serviceDates[2].combinedKind = 'BAPTISM';
  c.serviceDates[2].noAutoPostIds = ids || ['CHAIR', 'ANNOUNCE'];
  return c;
};
{
  const bad = [];
  [1, 2, 3].forEach(function (seed) {
    const c = withCombined({ randomSeed: seed });
    const r = gas.buildRoster_(c).assignments;
    const day = c.serviceDates[2].serviceDate;
    r.forEach(function (a) {
      const wait = a.serviceDate === day && (a.postId === 'CHAIR' || a.postId === 'ANNOUNCE');
      const flagged = (a.ruleFlags || []).indexOf('COMBINED_NO_AUTO') !== -1;
      if (wait !== flagged || (wait && a.personId)) bad.push(['wait', seed, a.serviceDate, a.postId]);
      if (!wait && (a.postId === 'CHAIR' || a.postId === 'ANNOUNCE') && !a.personId) bad.push(['blank', seed, a.serviceDate, a.postId]);
    });
    if (!r.some(function (a) { return a.serviceDate === day && a.postId === 'DEACON' && a.personId; })) bad.push(['deacon', seed]);
    const b = gas.summariseBlankAssignments_(r);
    if (b.combinedWaitCount !== 2 || b.genuineGapCells.some(function (g) { return g.serviceDate === day && g.postId !== 'DEACON' && (g.postId === 'CHAIR' || g.postId === 'ANNOUNCE'); })) bad.push(['count', seed, b.combinedWaitCount]);
    const hard = gas.findStateViolations_(D.stateOf(r), c).filter(function (v) { return v.severity === 'HARD'; });
    if (hard.length) bad.push(['hard', seed, hard[0].ruleId]);
  });
  check('只有合堂主日的主席、報告留空並寫明原因；其他崗位及其他主日照排；不當空格；0 個必須遵守的違反', bad.length === 0, J(bad.slice(0, 8)));
  const c = withCombined({ randomSeed: 1 }, ['DEACON']);
  const day = c.serviceDates[2].serviceDate;
  const st = D.stateOf(gas.buildRoster_(c).assignments);
  check('崗位由 Config 決定（改為當值 ⇒ 主席照排、當值留空）', !!D.cellOf(st, day, 'CHAIR').personId && !D.cellOf(st, day, 'DEACON').personId);
  const plain = D.contextOf(gas, { randomSeed: 5 });
  const same = D.contextOf(gas, { randomSeed: 5 });
  same.serviceDates.forEach(function (d) { d.combinedKind = ''; d.noAutoPostIds = []; });
  check('沒有合堂主日 ⇒ 結果逐格不變', J(gas.buildRoster_(plain).assignments) === J(gas.buildRoster_(same).assignments));
}

console.log('=== 調整、申報不自動填 ===');
{
  const c = withCombined({ randomSeed: 1 });
  const day = c.serviceDates[2].serviceDate;
  const st = D.stateOf(gas.buildRoster_(c).assignments);
  const chair = D.cellOf(st, day, 'CHAIR');
  const r = gas.findReplacementPerson_({ serviceDate: day, postId: 'CHAIR', slotIndex: 1, personId: '', serviceDateId: chair.serviceDateId }, st, c);
  check('找替補 ⇒ 不提議任何人，寫明原因', !r.personId && r.reason.indexOf(WAIT) === 0, J(r));
  chair.personId = 'P9001'; chair.isManual = true;
  const ann = D.cellOf(st, day, 'ANNOUNCE');
  ann.personId = 'P9002'; ann.isManual = true;
  check('人手填了主席 ⇒ 不會一併更改當日報告', !gas.findReplacementPerson_({ serviceDate: day, postId: 'ANNOUNCE', slotIndex: 1, personId: 'P9002', serviceDateId: ann.serviceDateId }, st, c).personId
    && !gas.swapAnnounceWithChair_(st, { serviceDate: day, postId: 'CHAIR', slotIndex: 1 }, 'P9003', c, { isClean: function () { return true; } })
    && !!gas.swapAnnounceWithChair_(st, { serviceDate: day, postId: 'CHAIR', slotIndex: 1 }, 'P9003', D.contextOf(gas, { randomSeed: 1 }), { isClean: function () { return true; } }));
  chair.personId = '';
  check('仍等候的格只列主席', J(gas.listCombinedWaitingCells_(st, c).map(function (x) { return x.serviceDate + x.postId; })) === J([day + 'CHAIR']));
}

console.log('=== 顯示 ===');
{
  // FIXTURE-OK: 只測純函式怎樣顯示這個旗標；真入口寫入的旗標由下面「幹事介面」一段驗證
  const a = { personId: '', personName: '', assignSource: 'SKIPPED', ruleFlags: ['COMBINED_NO_AUTO'] };
  const labels = { pending: '待確認', na: '—', gap: '⚠ 未能安排', special: '特殊主日' };
  check('職事表一律寫「待確認」，即使該崗位的空格設定是「—」',
    gas.resolveGridCellText_(a, gas.classifyGridCell_(a), 'BLANK', labels, '') === '待確認', gas.resolveGridCellText_(a, gas.classifyGridCell_(a), 'BLANK', labels, ''));
}

{
  // FIXTURE-OK: 只測純函式怎樣顯示這個旗標；真入口寫入的旗標由下面「幹事介面」一段驗證
  const a = { personId: '', personName: '', assignSource: 'SKIPPED', ruleFlags: ['COMBINED_NO_AUTO'] };
  check('公開及寄出版面：照「待確認」的格標示', gas.classifyRosterOutputCell_(a, 'BLANK', '').kind === gas.ROSTER_OUTPUT_CELL_KIND.MISSING);
}

console.log('=== 幹事介面（真入口）===');
{
  const sc = buildRound75Scene({ extraFiles: ['WebAppCombined.gs', 'CellDecisions.gs'] });
  const g = sc.gas; const day = sc.DATES[1];
  g.readWeightsForQuarterTune_ = function () { return { rows: [] }; };
  g.apiSaveCombinedServices(sc.Q, [{ serviceDate: day, kind: 'BAPTISM', name: '' }]);
  const note = g.apiGetCombinedServices(sc.Q).note;
  check('〔合堂主日〕說明列出崗位名稱', note.indexOf('主席不會自動排') !== -1, note);
  const res = g.apiGenerateDraftExecute(sc.Q);
  check('生成完成窗分開寫合堂的格', res.combinedWaitCount === 1 && res.combinedWaitText === WAIT && res.genuineGapCount === 0, J([res.combinedWaitCount, res.genuineGapCount]));
  const PENDING = sc.getCell(0, day, 'FLOWER#1');
  const noteOf = function (d) {
    const sh = sc.gridSheet(0);
    for (let r = 3; r <= sh.getLastRow(); r++) {
      if (g.toDateString_(sh.getRange(r, 1).getValue(), sc.TZ) === d) {
        return sh.getRange(r, sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0].indexOf('CHAIR#1') + 1).getNote();
      }
    }
    return null;
  };
  check('職事表那一格的寫法和其他人手填的格一樣，批註寫原因', sc.getCell(0, day, 'CHAIR#1') === PENDING && !!PENDING
    && noteOf(day) === WAIT && noteOf(sc.DATES[0]) !== WAIT, J([sc.getCell(0, day, 'CHAIR#1'), PENDING, noteOf(day)]));
  const item = function () { return g.apiGetPreQuarterChecklist(sc.Q).items.filter(function (i) { return i.id === 'combinedWait'; })[0]; };
  check('「這一季還要做的」列出仍有 1 格', item() && item().count === 1 && /執事會通知/.test(item().label), J(item()));
  const c1 = g.apiCheckMyChanges(sc.Q, 0);
  check('〔檢查我的改動〕：沒有改動、不算空格、列出等候的格', c1.changes.length === 0 && c1.blanks.length === 0 && c1.combinedWaiting.length === 1
    && c1.combinedWaiting[0].serviceDate === day, J([c1.changes, c1.blanks, c1.combinedWaiting]));
  sc.setCell(0, sc.DATES[3], 'CHAIR#1', '');
  const adj = g.apiBuildSuggestion(sc.Q, '', []);
  const sug = g.readGridTextFromSheet_(g.buildSuggestionSheetName_(sc.Q, 0), sc.TZ);
  const cellIn = function (d) { return sug[d + '|CHAIR|1'] || ''; };
  check('〔請系統幫我調整〕：其他空格照補，合堂那一格不填', !/^假/.test(cellIn(day)) && /^假/.test(cellIn(sc.DATES[3])), J([adj.ok, cellIn(day), cellIn(sc.DATES[3])]));
  sc.setCell(0, sc.DATES[3], 'CHAIR#1', cellIn(sc.DATES[3]));
  sc.setCell(0, day, 'CHAIR#1', '假甲');
  const c2 = g.apiCheckMyChanges(sc.Q, 0);
  check('人手填了 ⇒ 當人手改動，不再等候；清單 0 格', c2.changes.some(function (x) { return x.serviceDate === day; }) && c2.combinedWaiting.length === 0 && item().count === 0, J([c2.changes, item()]));
  g.apiSaveCombinedServices(sc.Q, [{ serviceDate: day, kind: '', name: '' }]);
  sc.setCell(0, day, 'CHAIR#1', '');
  const c3 = g.apiCheckMyChanges(sc.Q, 0);
  check('取消合堂 ⇒ 那一格變回真空格，清單不再有這一項', c3.blanks.length === 1 && c3.combinedWaiting.length === 0 && !item(), J([c3.blanks, item()]));
}

console.log(failed === 0 ? '\nALL PASS' : '\n' + failed + ' FAILURE(S)');
process.exit(failed === 0 ? 0 : 1);
