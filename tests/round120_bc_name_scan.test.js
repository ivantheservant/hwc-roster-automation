// 第一百二十輪 BC 組：敏感資料掃描要認得出「姓名連稱謂」及本機名單之內的姓名。
// 執行方式：node tests/round120_bc_name_scan.test.js
//
// ⚠️ 全部姓名都是虛構的，而且要在執行時才拼接——這個檔案自己也會被掃描，
// 寫成完整字串就會被自己的關卡擋住。

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const scanner = require('../tools/scan-staged-secrets.js');
const known = require('../tools/known-names.js');

let fail = 0;
function check(label, ok, extra) {
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra) console.log('      ' + extra);
}
const L = (text, line) => ({ file: 'docs/甲.md', line: line || 1, text: text });
const titled = (text) => scanner.scanTitledNames([L(text)]);

// 虛構姓名：故意不在 KNOWN_FICTIONAL_NAMES 之內
const NAME3 = '周' + '某某';
const NAME4 = '周' + '黃' + '某某';
const NAME2 = '周' + '某';

console.log('\n=== 姓名連稱謂：一律擋 ===');
{
  known.TITLES.forEach(function (t) {
    check('「姓名＋' + t + '」會擋', titled('由' + NAME3 + t + '負責').length === 1);
  });
  check('兩個字的姓名加稱謂會擋', titled(NAME2 + '牧師').length === 1);
  check('四個字的姓名加稱謂（六字）會擋——就是漏網的那一種',
    titled('姓名最長 6 字（例如「' + NAME4 + '師母」）').length === 1);
  check('四個字的姓名，第二個字不是姓氏亦會擋', titled(NAME3 + '某' + '師母').length === 1);
  const f = titled(NAME4 + '師母')[0];
  check('級別是 HIGH（擋 commit），不是提示', f.severity === 'HIGH');
  check('報告不寫出姓名', JSON.stringify(f).indexOf(NAME4) === -1 && f.match === scanner.HIDDEN_NAME);
  check('報告寫出檔案及行號', f.file === 'docs/甲.md' && f.line === 1);
  check('同一行兩個姓名都報告', titled(NAME3 + '牧師、' + NAME4 + '師母').length === 2);
}

console.log('\n=== 不可以誤報 ===');
{
  ['李小明牧師', '由陳大文弟兄負責', '王美美姊妹'].forEach(function (t) {
    check('虛構姓名可以用：' + t, titled(t).length === 0);
  });
  ['任何一位牧師都可以', '沒有稱謂，例如牧師、師母', '連同牧師一起', '姓名包括稱謂（師母／牧師）',
    '張牧師', '程式先生成名單'].forEach(function (t) {
    check('不是姓名：' + t, titled(t).length === 0, JSON.stringify(titled(t)));
  });
}

console.log('\n=== 本機名單核對 ===');
{
  const names = [NAME3, NAME4];
  const hit = scanner.scanListedNames([L('甲乙丙'), L('負責人是' + NAME3 + '。', 7)], names);
  check('沒有稱謂亦會擋，並指出正確的行', hit.length === 1 && hit[0].line === 7 && hit[0].severity === 'HIGH');
  check('報告不寫出姓名', JSON.stringify(hit).indexOf(NAME3) === -1);
  check('沒有名單時不報告任何一行', scanner.scanListedNames([L('任何內容')], []).length === 0);
  const all = scanner.scanAll([L(NAME4 + '師母')], '', [NAME4]).map(function (f) { return f.kind; });
  check('commit 前的關卡兩項檢查都有執行',
    all.indexOf('姓名連稱謂') !== -1 && all.indexOf('本機名單之內的姓名') !== -1, all.join('、'));
}

/** 砌一個最簡單的 zip（不壓縮），只供讀取測試。 */
function makeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  Object.keys(entries).forEach(function (n) {
    const name = Buffer.from(n), data = Buffer.from(entries[n]);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, data); centrals.push(ch, name);
    offset += 30 + name.length + data.length;
  });
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat(locals.concat([cd, end]));
}

console.log('\n=== 由試算表檔案抽取名單 ===');
{
  const rules = {
    surnames: scanner.SURNAMES, stopwords: scanner.STRUCTURAL_STOPWORDS,
    fictional: scanner.KNOWN_FICTIONAL_NAMES,
    isCommonWord: function (n) { return scanner.WORD_HEADS.some(function (w) { return n.indexOf(w) === 0; }); }
  };
  const got = known.extractNamesFromCells(
    [NAME4 + '師母', NAME3 + '、' + NAME2, '周牧師', '程式碼', '主席', '這是一段很長的說明文字'], rules);
  check('六字姓名（連稱謂）抽得到，去掉稱謂的寫法亦抽得到',
    got.indexOf(NAME4 + '師母') !== -1 && got.indexOf(NAME4) !== -1);
  check('一格寫兩個姓名，兩個都抽得到', got.indexOf(NAME3) !== -1 && got.indexOf(NAME2) !== -1);
  check('只有姓氏加稱謂、常用詞、崗位名稱都不當作姓名', got.length === 4, got.length + ' 個');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r120bc-'));
  try {
    const repo = path.join(root, 'repo');
    fs.mkdirSync(path.join(repo, 'browser-test'), { recursive: true });
    check('沒有本機檔案時傳回 0 個來源，不拋錯',
      JSON.stringify(known.collectLocalNames(repo, rules)) === '{"names":[],"sources":0,"problems":0}');
    fs.writeFileSync(path.join(root, '甲.xlsx'), makeZip({
      'xl/sharedStrings.xml': '<sst><si><t>' + NAME4 + '師母</t></si><si><t xml:space="preserve">陳大文</t></si></sst>'
    }));
    fs.writeFileSync(path.join(repo, 'browser-test', '乙.xlsx'), makeZip({
      'xl/worksheets/sheet1.xml': '<c><is><t>' + NAME3.split('').map(function (c) {
        return '&#x' + c.codePointAt(0).toString(16) + ';';
      }).join('') + '</t></is></c>'
    }));
    fs.writeFileSync(path.join(root, '壞.xlsx'), '不是 zip');
    fs.writeFileSync(path.join(root, 'roster_patterns_rules.md'),
      '講員：' + NAME2 + '某傳道\n講員可能宣教士\n');
    const r = known.collectLocalNames(repo, rules);
    check('上一層資料夾及 browser-test 的試算表都有讀', r.names.indexOf(NAME4) !== -1 && r.names.indexOf(NAME3) !== -1);
    check('規則參考檔之內，「牧師」以外的稱謂亦認得', r.names.indexOf(NAME2 + '某') !== -1);
    check('規則參考檔之內，不是姓氏開頭的句子不當作姓名', r.names.every(function (n) { return n.charAt(0) === '周'; }),
      r.names.length + ' 個');
    check('虛構姓名不放入名單', r.names.indexOf('陳大文') === -1);
    check('讀不到的檔案記數，不影響其他檔案', r.sources === 3 && r.problems === 1, JSON.stringify([r.sources, r.problems]));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

console.log('\n=== 掃描整個 HEAD ===');
{
  const lines = scanner.parseGrepLines('HEAD:docs/甲.md\x0012\x00第一行\nHEAD:src/乙.gs\x003\x00\n');
  check('檔案、行號、內容都解析正確', JSON.stringify(lines) === JSON.stringify([
    { file: 'docs/甲.md', line: 12, text: '第一行' }, { file: 'src/乙.gs', line: 3, text: '' }]));
  let threw = false;
  try { scanner.parseGrepLines('認不出的格式'); } catch (e) { threw = true; }
  check('認不出格式就拋錯，不當作沒有問題', threw);
  const sum = scanner.summarizeByFile(scanner.scanTitledNames([L(NAME3 + '牧師', 4), L(NAME4 + '師母', 9)]));
  check('按檔案報告數目及行號', sum.length === 1 && sum[0].count === 2 && sum[0].lines.join() === '4,9');
  check('摘要不寫出姓名', JSON.stringify(sum).indexOf(NAME3) === -1);

  let out = '';
  try {
    out = execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'scan-staged-secrets.js'), '--head', '--json'],
      { encoding: 'utf8', cwd: path.join(__dirname, '..'), maxBuffer: 64 * 1024 * 1024 });
  } catch (e) { out = e.stdout || ''; }
  let parsed = null;
  try { parsed = JSON.parse(out); } catch (e) { /* 下面會報 */ }
  check('--head 真的讀到整個 HEAD（包括 docs/、src/、tests/）', parsed && parsed.files > 300, out.slice(0, 200));
  check('--head 的輸出只有類別、檔案、數目、行號',
    parsed && parsed.high.every(function (h) { return Object.keys(h).join() === 'kind,file,count,lines'; }));
}

console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' FAILURE(S)'}`);
process.exit(fail === 0 ? 0 : 1);
