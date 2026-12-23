// 第二十七輪批次階段 D：區三畫面八——暫時不做某崗位。
// 執行方式：node tests/person_post_exclusions_ui.test.js
//
// ─────────────────────────────────────────────────────────────────────
// 呢個畫面最重要嘅兩件事
// ─────────────────────────────────────────────────────────────────────
//
// 1. **同「崗位資格」分得開。** 混淆咗嘅後果：幹事想「呢半年唔好排佢做
//    主席」，就去取消佢主席嘅資格——而嗰個係「以後永遠唔會排佢」，
//    而且日後想恢復嗰陣，「佢做過幾多次」呢個歷史已經斷咗。
//
// 2. **解除 ＝ 填 EffectiveTo。** 唔係刪行，亦唔係設 Active=FALSE。
//    `Active=FALSE` 嘅意思係「呢一行由頭到尾都唔算數」——噉樣舊季度嘅
//    職事表就會變成「當時本來可以排佢」，而事實上當時係真係唔應該排佢。

const fs = require('fs');
const path = require('path');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra) console.log('      ' + extra);
}

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const backend = read('src/WebAppExclusions.gs');
const zone3 = read('src/ui/ScriptZone3.html');
const common = read('src/ui/Script.html');
// 第一百二十一輪批次 CB 組：改為多筆輸入，共用部分在 BatchRows.gs／ScriptBatchInput.html（完整的行為測試見 round121_cb_exclusions）
const batch = read('src/BatchRows.gs');
const batchUi = read('src/ui/ScriptBatchInput.html');
const { buildUnavailableScene } = require('./helpers/unavailable_scene.js');
const { seedSheet } = require('./helpers/mock_sheets_realistic.js');

function bodyOf(src, fnName) {
  const start = src.indexOf('function ' + fnName + '(');
  if (start === -1) return '';
  const rest = src.slice(start);
  const end = rest.indexOf('\n}\n');
  return end === -1 ? rest : rest.slice(0, end + 3);
}

console.log('\n=== D【核心】解除 ＝ 填 EffectiveTo，唔係刪行、唔係 Active=FALSE ===');
{
  // 第一百二十一輪批次 CB 組：〔解除限制〕只在該行填上解除日，和其他改動一併儲存。這裏用真資料核對同樣的保證。
  const sc = buildUnavailableScene({ extraFiles: ['WebAppExclusions.gs'] });
  const g = sc.gas;
  const X = sc.C.PERSON_POST_EXCLUSIONS;
  const A = sc.C.AUDIT_LOG;
  seedSheet(sc.ss, sc.S.PERSON_POST_EXCLUSIONS, ['X'], Object.keys(X).map((k) => X[k]), [
    { [X.EXCLUSION_ID]: 'X1', [X.PERSON_ID]: 'P9701', [X.POST_ID]: 'READ', [X.REASON]: '舊原因', [X.EFFECTIVE_FROM]: '2098-06-01', [X.ACTIVE]: true, [X.NOTES]: '備註' }]);
  const row = () => g.readSheet_(sc.S.PERSON_POST_EXCLUSIONS)[0];
  const lift = (date) => g.apiSaveExclusionsBatch({ adds: [], updates: [{ key: 'k', id: 'X1', was: { effectiveTo: '' }, now: { effectiveTo: date } }] });
  const before = Object.assign({}, row());

  check('★★★★★ 全檔冇任何刪行呼叫',
    !/deleteRow|deleteRows|removeRow/.test(backend + batch));
  const early = lift('2098-05-01');
  check('★★★★★ 解除日早過生效日會被擋'
    + '——寫落去就會出現一段負長度嘅生效期，等於嗰條限制從來冇存在過',
    early.ok === false && /解除日/.test(early.message) && !row()[X.EFFECTIVE_TO]);
  const done = lift('2098-12-01');
  const changed = Object.keys(before).filter((k) => String(before[k]) !== String(row()[k]));
  check('★★★★★ 解除**只寫 EffectiveTo 一欄**，唔會掂 Active'
    + '——Active=FALSE 嘅意思係「呢一行由頭到尾都唔算數」，'
    + '噉樣舊季度就會變成「當時本來可以排佢」，而事實上唔係',
    done.ok && changed.join() === X.EFFECTIVE_TO && row()[X.ACTIVE] === true, JSON.stringify(changed));
  const log = sc.audits('EXCLUSION_LIFT');
  check('★★★★★ AuditLog 記成 EXCLUSION_LIFT（日後一句 filter 就查得晒），old 值寫得出本來係空白',
    log.length === 1 && log[0][A.OLD_VALUE] === 'EffectiveTo=（空白）' && log[0][A.NEW_VALUE] === 'EffectiveTo=2098-12-01', JSON.stringify(log));
}

console.log('\n=== D【核心】畫面要講清楚同「崗位資格」嘅分別 ===');
{
  // 規格 4.5 指定要逐字照抄嘅兩句。
  check('★★★★★ 有「崗位資格 = 這個人從來沒做過這個崗位。」',
    zone3.indexOf('崗位資格 = 這個人從來沒做過這個崗位。') !== -1);
  check('★★★★★ 有「暫時不做 = 這個人做得到，但這一段時間不排他。」',
    zone3.indexOf('暫時不做 = 這個人做得到，但這一段時間不排他。') !== -1);
  // 第一百二十一輪批次 CB 組：新增和列表已經是同一個畫面，這兩句一直在最上面，不用再寫第二次
  check('★★★★★ 「解除」畫面講明點解係填日期而唔係刪行'
    + '——唔講嘅話，下一個人會覺得「刪咗佢乾淨啲」',
    zone3.indexOf('系統只會填上「解除日」，不會刪除這一行，也不會把它設成停用。') !== -1);
}

console.log('\n=== D 過期嘅摺入「已解除」一節，唔刪 ===');
{
  const list = bodyOf(backend, 'buildExclusionList_');
  check('★★★★★ 已解除 ＝ EffectiveTo 早過今日（**唔係** Active=FALSE）',
    /if \(to && to < today\) lifted\.push\(item\);/.test(list));
  check('★★★★ 前端有「已解除」一節，而且寫明保留紀錄',
    // 第一百二十二輪批次 DB 組（刻意改動）：四類分節列出，標題改為由筆數組成
    zone3.indexOf("'已解除（' + n + '") !== -1
    && zone3.indexOf('保留紀錄，不會刪除') !== -1);
  check('★★★★★ 已解除嗰啲唔會再有「解除限制」掣'
    + '——撳落去只會令人以為要再解除一次',
    /rowButtons: \(r\) => \(r\.meta\.lifted \? \[\] : \[button\('解除限制'/.test(zone3));
}

console.log('\n=== D 原因必填 ===');
{
  const v = bodyOf(backend, 'validateExclusionInput_');
  check('★★★★★ 後端擋住空白原因（唔靠前端做關卡）',
    /if \(!reason\) \{/.test(v));
  check('★★★★★ 而且講得出點解要填'
    + '——三個月之後，冇原因嘅限制冇人記得點解，於是冇人夠膽解除佢，'
    + '嗰個人就永遠唔會再被排到嗰個崗位',
    v.indexOf('也就沒有人夠膽解除它') !== -1);
  check('★★★★ 前端亦有講（同一句意思）',
    zone3.indexOf('也就沒有人夠膽解除它。') !== -1);
}

console.log('\n=== D 打錯 PostID 要標出嚟 ===');
{
  const list = bodyOf(backend, 'buildExclusionList_');
  check('★★★★★ 崗位表冇呢個代號 ⇒ unknownPost'
    + '——打錯 PostID 嘅話，呢條限制根本唔會生效，而畫面睇落完全正常',
    /unknownPost: !postNames\[postId\]/.test(list));
  check('★★★★★ 前端會顯示出嚟',
    zone3.indexOf('崗位表沒有這個代號，這一條不會生效') !== -1);
  check('★★★★ 而且新增／修改嘅崗位下拉只列真實存在嘅崗位（打唔到錯）',
    /const posts = exclusionData\.posts\.map\(/.test(zone3) && /key: 'postId', label: '崗位', type: 'select', options: posts/.test(zone3));
}

console.log('\n=== D 四條區三規矩 ===');
{
  const save = bodyOf(batch, 'writeBatchRows_');
  check('★★★★★ 只改該行該欄（writeRowFields_）',
    /writeRowFields_\(opened\.sheet, opened\.headers, u\.sheetRow, after\)/.test(save));
  check('★★★★★ 用 ID 重新搵列號，唔信前端傳嚟嗰個',
    /indexSheetRowsById_\(spec\.sheetName, spec\.idColumn\)/.test(save) && /idColumn: X\.EXCLUSION_ID/.test(backend));
  check('★★★★★ AuditLog old／new 兩邊都有',
    /describeFields_\(before, Object\.keys\(before\)\), describeFields_\(after, Object\.keys\(after\)\)/.test(save));
  check('★★★★ 新增亦寫 AuditLog', /add: 'EXCLUSION_ADD'/.test(backend) && /audit\(spec\.actions\.add/.test(save));
  check('★★★★★ 前端寫入前面有確認畫面（全部改動經同一個入口）',
    (batchUi.match(/callServerMutating\(/g) || []).length === 1 && (batchUi.match(/brSave_\(dirty\)/g) || []).length === 2
    && /openConfirm\(\{[\s\S]{0,600}?onConfirm: \(\) => runAction\('儲存中', \(\) => brSave_\(dirty\)\)/.test(batchUi));
}

console.log('\n=== D 「取消啟用」同「解除」要講到分別 ===');
{
  check('★★★★★ 修改畫面嘅「啟用」勾選框寫明佢唔等於解除',
    zone3.indexOf('只是解除的話請用「解除限制」') !== -1);
  check('★★★★★ 而且真係取消啟用嗰陣會再警告一次'
    + '——連過去嘅季度都會變成「當時本來可以排他」',
    zone3.indexOf('連過去的季度也會變成') !== -1);
}

console.log('\n=== D 呼叫層：讀寫分流 ===');
{
  const listMatch = common.match(/const READ_ONLY_APIS = \[([\s\S]*?)\];/);
  const readOnly = (listMatch[1].match(/'([A-Za-z0-9_]+)'/g) || []).map((s) => s.replace(/'/g, ''));
  check('★★★★ apiListExclusions 喺唯讀白名單',
    readOnly.indexOf('apiListExclusions') !== -1);
  check('★★★★★ apiSaveExclusionsBatch 唔喺白名單，而且用 callServerMutating()',
    readOnly.indexOf('apiSaveExclusionsBatch') === -1 && /saveApi: 'apiSaveExclusionsBatch'/.test(zone3)
    && batchUi.indexOf('callServerMutating(br_.spec.saveApi') !== -1);
}

console.log('\n=== D 區三頁尾嗰句「下一輪會搬上來」要拆走 ===');
{
  // ⚠️ 第七十五輪批次 CA 組（Ivan 決定）：〔暫時不做某崗位〕入口拿走；
  // `PersonPostExclusions` 資料照留、排表照守，畫面本身（openExclusions）冇刪。
  // 第一百零一輪批次 ZD 組（刻意改動）：Ivan 要求〔暫時不做某崗位〕重新加入介面（常用設定）
  check('★★★★ 常用設定有〔暫時不做某崗位〕（第一百零一輪 ZD 組重新加入）',
    /button\('暫時不做某崗位', \(\) => openExclusions\(''\)/.test(zone3) && /function openExclusions\(/.test(zone3));
  check('★★★★★ 而且冇咗「下一輪／下一個階段會搬上來」嗰句'
    + '——兩個畫面都做完咗，留住嗰句會令幹事去選單搵一個已經喺呢度嘅功能',
    !/下一輪會搬上來/.test(zone3) && !/下一個階段會搬上來/.test(zone3));
}

console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILURE(S)'}`);
process.exit(fail === 0 ? 0 : 1);
