/**
 * 第一百二十輪 BC 組：由**本機**的名單檔案抽取真實姓名，供敏感資料掃描核對。
 *
 * 為甚麼要有這個檔案：
 *   第一百一十九輪之後發現有一個真實姓名留在 docs/ 之內。原因是核對用的名單
 *   只來自一份規則參考檔，而那份參考檔沒有這個人；抽取樣式又只認「牧師」一種
 *   稱謂、最多四個字。職事表的試算表檔案其實就有齊全的名單，只是沒有用上。
 *
 * ⚠️ 這個檔案不可以寫任何真實姓名、檔案名稱或教會資料：
 *   名單一律在執行時由 git 以外的本機檔案讀出。換了電腦、找不到檔案，就由
 *   呼叫的一方提示「略過」，不當作失敗。
 *
 * ⚠️ 呼叫的一方不可以把抽到的姓名印出來——只可以報告檔案、行號及數目。
 */

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

/** 姓名後面常見的稱謂（較長的放前面，令比對時先試長的）。 */
const TITLES = ['宣教士', '師母', '牧師', '傳道', '弟兄', '姊妹', '長老', '執事', '博士', '先生', '女士', '小姐', '太太'];
const TITLE_SOURCE = '(?:' + TITLES.join('|') + ')';
const CJK = '\\p{Script=Han}';

/** 去掉尾部的稱謂；沒有稱謂就原樣傳回。 */
function stripTitle(name) {
  return String(name || '').replace(new RegExp(TITLE_SOURCE + '$', 'u'), '');
}

/**
 * 由規則參考檔（Markdown）的結構抽取候選姓名：
 * 緊接百分比數字、頓號列舉、緊接稱謂、異體字對照。
 * @param {string} refText
 * @param {Set<string>} stopwords 崗位名稱等系統詞彙
 * @param {string} [surnames] 有提供時，「牧師」以外的稱謂亦會核對（只取姓氏開頭的，
 *   否則「講員可能……」這類句子會被當成姓名）
 * @returns {string[]}
 */
function extractNamesFromRulesText(refText, stopwords, surnames) {
  const before = '(?<![' + CJK + '])';
  const after = '(?![' + CJK + '])';
  const patterns = [
    before + '(' + CJK + '{2,4})(?=\\s*\\d+[(（])',
    before + '(' + CJK + '{2,4})(?=、)',
    '(?<=、)(' + CJK + '{2,4})' + after,
    before + '(' + CJK + '{2,3})(?=牧師)',
    before + '(' + CJK + '{2,3})(?=\\s*[=≠]\\s*' + CJK + '{2,3}' + after + ')',
    '(?<=[=≠]\\s*)(' + CJK + '{2,3})' + after,
  ];
  if (surnames) patterns.push('([' + surnames + ']' + CJK + '{1,3}?)(?=' + TITLE_SOURCE + ')');
  const out = new Set();
  patterns.forEach(function (p) {
    for (const m of refText.matchAll(new RegExp(p, 'gu'))) out.add(m[1]);
  });
  return Array.from(out).filter(function (n) { return !stopwords || !stopwords.has(n); });
}

/**
 * 由儲存格文字抽取候選姓名：整格（或以標點、空白分隔的一段）只有 2 至 6 個
 * 中文字、以姓氏開頭。帶稱謂的，去掉稱謂的寫法亦一併加入。
 * @param {string[]} cells
 * @param {{surnames: string, isCommonWord?: function(string): boolean}} rules
 * @returns {string[]}
 */
function extractNamesFromCells(cells, rules) {
  const out = new Set();
  const whole = new RegExp('^' + CJK + '{2,6}$', 'u');
  cells.forEach(function (cell) {
    String(cell || '').split(/[、,，;；/／\s（）()]+/).forEach(function (part) {
      if (!whole.test(part) || rules.surnames.indexOf(part.charAt(0)) === -1) return;
      if (rules.isCommonWord && rules.isCommonWord(part)) return;
      const bare = stripTitle(part);
      // 只有姓氏加稱謂（例如「某牧師」）不足以認出是誰，不當作姓名。
      if (bare.length < 2) return;
      out.add(part);
      out.add(bare);
    });
  });
  return Array.from(out);
}

/** 解開 zip 之內符合樣式的檔案（只用 Node 內置功能，不需要安裝套件）。 */
function unzipEntries(buf, wanted) {
  const out = {};
  const end = buf.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end === -1) throw new Error('不是有效的 xlsx 檔案');
  let count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  while (count-- > 0) {
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    if (wanted.test(name)) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      out[name] = (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** 讀出 xlsx 之內全部文字儲存格。 */
function readXlsxTexts(buf) {
  const parts = unzipEntries(buf, /sharedStrings|worksheets\/sheet/);
  const texts = [];
  Object.keys(parts).forEach(function (k) {
    for (const m of parts[k].matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)) {
      texts.push(m[1]
        .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
        .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(Number(d)); }));
    }
  });
  return texts;
}

/**
 * 收集本機名單。來源：專案上一層資料夾及 browser-test/ 的試算表檔案，
 * 以及上一層資料夾的規則參考檔——全部都不在 git 之內。
 * @param {string} repoRoot
 * @param {{surnames: string, isCommonWord?: function, stopwords?: Set, fictional?: Set}} rules
 * @returns {{names: string[], sources: number, problems: number}}
 */
function collectLocalNames(repoRoot, rules) {
  const names = new Set();
  let sources = 0;
  let problems = 0;

  const refPath = path.join(repoRoot, '..', 'roster_patterns_rules.md');
  if (fs.existsSync(refPath)) {
    sources++;
    extractNamesFromRulesText(fs.readFileSync(refPath, 'utf8'), rules.stopwords, rules.surnames)
      .forEach(function (n) { names.add(n); });
  }

  [path.join(repoRoot, '..'), path.join(repoRoot, 'browser-test')].forEach(function (dir) {
    if (!fs.existsSync(dir)) return;
    fs.readdirSync(dir).filter(function (f) { return /\.xlsx$/i.test(f) && !/^~\$/.test(f); })
      .forEach(function (f) {
        try {
          extractNamesFromCells(readXlsxTexts(fs.readFileSync(path.join(dir, f))), rules)
            .forEach(function (n) { names.add(n); });
          sources++;
        } catch (err) { problems++; }
      });
  });

  const list = Array.from(names).filter(function (n) {
    return !(rules.stopwords && rules.stopwords.has(n))
      && !(rules.fictional && (rules.fictional.has(n) || rules.fictional.has(stripTitle(n))));
  });
  return { names: list, sources: sources, problems: problems };
}

module.exports = {
  TITLES, TITLE_SOURCE, stripTitle, extractNamesFromRulesText, extractNamesFromCells,
  unzipEntries, readXlsxTexts, collectLocalNames
};
