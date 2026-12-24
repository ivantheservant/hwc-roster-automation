// 第一百二十八輪：AI 指令的容錯
// 執行方式：node tests/round128_tolerance.test.js
//
//   KA　核對結果、執行結果、結果電郵每一行都附原文
//   KB　原文寫的是另一個人 ⇒ 提示；畫面要勾選；自動收件照樣執行，電郵排最前
//   KC　錯別字：三字名、兩字名、英文名、簡體字、同名 ⇒ 只建議，不代換
//   KD　〔改用「某某」〕只改那一行的姓名，之後要重新核對
//   KE　〔複製給 AI 改正〕及自動收件電郵附原指令
// 假 ID（P97xx）、假名、假季度。

const fs = require('fs');
const path = require('path');
const { buildChatScene } = require('./helpers/chat_scene.js');
const { buildChatInboxScene, AMY } = require('./helpers/chat_inbox_scene.js');
const { makeUi, settle } = require('./helpers/chat_ui.js');

let fail = 0;
function check(label, condition, extra) {
  const ok = !!condition;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok && extra !== undefined) console.log('      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 2500));
}
const same = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want });
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAIL  測試沒有執行完'); process.exitCode = 1; } });

const ALL_GS = fs.readdirSync(path.join(__dirname, '..', 'src')).filter((f) => /\.gs$/.test(f));
// 加三位：三字名及不同的英文名
const addPeople = (sc) => {
  const N = sc.C.NAME_MAPPING;
  const sh = sc.ss.getSheetByName(sc.S.NAME_MAPPING);
  sc.appendRows(sc.ss, sc.S.NAME_MAPPING, sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0], [
    { [N.PERSON_ID]: 'P9720', [N.NAME_TC]: '假大文', [N.NAME_EN]: 'Peter Chan', [N.ACTIVE]: true },
    { [N.PERSON_ID]: 'P9721', [N.NAME_TC]: '假小明', [N.NAME_EN]: 'Mary Wong', [N.ACTIVE]: true },
    { [N.PERSON_ID]: 'P9722', [N.NAME_TC]: '測國華', [N.NAME_EN]: '', [N.ACTIVE]: true },
    { [N.PERSON_ID]: 'P9723', [N.NAME_TC]: '偽樂', [N.NAME_EN]: '', [N.ACTIVE]: true }]);
  return sc;
};
const sc = addPeople(buildChatScene({ extraFiles: ALL_GS }));
const g = sc.gas;
const state = sc.state();
const one = (row) => g.describeChatPlan_('2099T1', g.planChatCommands_(state, sc.batch([row]))).rows[0];
const ADD = (name, source) => '名單－加入｜姓名=' + name + '｜崗位=領詩' + (source ? '｜原文=' + source : '');
const hintOf = (name, source) => one(ADD(name, source)).hint;

console.log('\n=== KB 提示 ===');
{
  same('★★★★★★ 原文寫的是另一個人 ⇒ 提示', hintOf('假乙', '假甲 11/1 不在'), '請核對：姓名是假乙，但原文寫的是假甲');
  check('★★★★★★ 提示的行仍然可以執行', one(ADD('假戊', '假甲 11/1 不在')).status === 'READY' && !!one(ADD('假戊', '假甲 11/1 不在')).hint);
  same('★★★★★ 原文用英文全名', hintOf('假乙', 'peter  chan 不可以'), '請核對：姓名是假乙，但原文寫的是假大文');
  same('★★★★★ 原文用別名', hintOf('假乙', '阿甲可以'), '請核對：姓名是假乙，但原文寫的是假甲');
  same('★★★★★★ 原文有這一行的人 ⇒ 不提示', hintOf('假乙', '假甲和假乙都可以'), '');
  same('★★★★★ 原文用這一行的人的別名／英文名 ⇒ 不提示', [hintOf('假甲', '阿甲代假乙'), hintOf('假大文', 'Peter Chan 代假乙')], ['', '']);
  same('★★★★★★ 部分姓名（名字、英文名其中一個字） ⇒ 不提示', [hintOf('假大文', '大文代假甲'), hintOf('假大文', 'Peter 代假甲')], ['', '']);
  same('★★★★★★ 同名的人（假辛 × 2） ⇒ 分不清，不提示', hintOf('假乙', '假辛 11/1 不在'), '');
  same('★★★★★★ 兩個人共用的別名 ⇒ 不提示', hintOf('假乙', '小丙不在'), '');
  same('★★★★★ 英文名要是完整的字', hintOf('假乙', 'Peter Chang 不在'), '');
  same('★★★★★ 原文沒有任何名字', hintOf('假乙', '下星期不在'), '');
  same('★★★★★ 沒有原文', hintOf('假乙', ''), '');
  // 第一百二十九輪：Gemini 實測會把名單上沒有的「某某」自行改成差一個字的人，而不問使用者；原文照抄，系統核對得到
  same('★★★★★★ 原文和名單上的人只差一個字 ⇒ 提示', [hintOf('假大文', '假大女 7月23日不可以'), hintOf('假大文', '1）假 太文 唔得')], ['請核對：原文寫「假大女」，和名單上的假大文差一個字', '請核對：原文寫「假太文」，和名單上的假大文差一個字']);
  check('★★★★★★ 只是提示，照樣可以執行', one(ADD('假大文', '假大女不可以')).status === 'READY');
  same('★★★★★★ 差兩個字、姓不同、兩個字的名字、原文寫對了 ⇒ 不提示', [hintOf('假大文', '假小女不可以'), hintOf('假大文', '測大文不可以'), hintOf('假乙', '假己不可以'), hintOf('假大文', '假大文代假大女')], ['', '', '請核對：姓名是假乙，但原文寫的是假己', '']);
  same('★★★★★ 改職事表的「原本」不算另一個人', g.chatSourceHint_(state.people, '假乙', '假甲', '假甲那天不行'), '');
}

console.log('\n=== KC 錯別字 ===');
{
  const who = (name) => one(ADD(name, 'x'));
  check('★★★★★★ 三字名錯一字', who('假大民').status === 'BAD' && who('假大民').suggest[0] === '假大文', who('假大民'));
  const two = who('測華');
  check('★★★★★ 兩字寫法包含在三字名之內', two.status === 'BAD' && two.suggest.indexOf('測國華') !== -1, two);
  const short = who('假甴');
  check('★★★★★★ 兩字名錯一字 ⇒ 列出同樣兩字、有一字相同的人，最多五個', short.status === 'BAD' && short.suggest.length === 5 && short.suggest.every((n) => n.length === 2 || n.indexOf(' ') !== -1), short.suggest);
  same('★★★★★★ 兩字名：名相同的排在姓相同之前', who('假樂').suggest[0], '偽樂');
  same('★★★★★★ 英文名相差一兩個字母', [who('Peter Chen').suggest[0], who('Petr Chan').suggest[0], who('Mray Wong').suggest[0]], ['假大文', '假大文', '假小明']);
  check('★★★★★ 相差太多 ⇒ 不列', !who('John Smith').suggest.length, who('John Smith'));
  same('★★★★★★ 簡體字（三字名其中一字） ⇒ 建議繁體的人', who('測国華').suggest, ['測國華']);
  check('★★★★★★ 只建議，不代換', who('假大民').status === 'BAD' && who('假大民').nameTC === '假大民', who('假大民'));
  const dup = who('假辛');
  check('★★★★★ 同名 ⇒ 不出〔改用〕', dup.status === 'BAD' && dup.suggest.length === 0, dup);
  check('★★★★★ 同名的人作為建議時，用分得出的英文名', g.chatSuggestName_(state, state.people.filter((p) => p.nameEN === 'Sun Two')[0]) === 'Sun Two');
}

console.log('\n=== KD 改用姓名（文字處理） ===');
{
  const ui = makeUi(addPeople(buildChatScene({ extraFiles: ALL_GS })));
  const fix = (text, batch, no, from, to) => ui.ui.replaceChatName_(text, batch, no, from, to);
  const text = sc.batch([ADD('甲甲', '甲甲可以'), ADD('甲甲', 'x')]);
  same('★★★★★★ 只改第 2 行的姓名，原文不改', fix(text, 'B1', 2, '甲甲', '乙乙'), text.replace('2｜名單－加入｜姓名=甲甲', '2｜名單－加入｜姓名=乙乙'));
  same('★★★★★★ 全部合成一段亦可以', fix(text.split('\n').join(' '), 'B1', 1, '甲甲', '乙乙'), text.split('\n').join(' ').replace('姓名=甲甲', '姓名=乙乙'));
  const two = sc.batch([ADD('甲甲')]) + '\n' + sc.batch([ADD('甲甲')], 'B2');
  same('★★★★★★ 只改指定批次', fix(two, 'B2', 1, '甲甲', '乙乙'), sc.batch([ADD('甲甲')]) + '\n' + sc.batch([ADD('乙乙')], 'B2'));
  same('★★★★★ 找不到 ⇒ null', [fix(text, 'B9', 1, '甲甲', '乙'), fix(text, 'B1', 7, '甲甲', '乙'), fix(text, 'B1', 1, '丙丙', '乙')], [null, null, null]);
}

(async () => {
  console.log('\n=== KA、KB、KD、KE 畫面 ===');
  {
    const s = addPeople(buildChatScene({ extraFiles: ALL_GS }));
    const ui = makeUi(s);
    ui.ui.openChatCommand();
    const long = '長'.repeat(200);
    ui.paste(s.batch([ADD('假戊', '假甲 11/1 不在'), ADD('假大民', '大民可以'), ADD('假己', long)]));
    await ui.press('核對');
    const body = ui.body();
    check('★★★★★★ 每一行都有原文', body.indexOf('原文：假甲 11/1 不在') !== -1 && body.indexOf('原文：大民可以') !== -1, body);
    check('★★★★★ 太長的原文截短', body.indexOf('原文：' + '長'.repeat(120) + '……') !== -1 && body.indexOf('長'.repeat(121)) === -1, body);
    check('★★★★★★ 提示排在最上面', body.indexOf('請核對姓名（1 項）') !== -1 && body.indexOf('請核對姓名（1 項）') < body.indexOf('不合格（1 項）'), body);
    check('★★★★★★ 未勾選 ⇒ 不可以執行', ui.run().disabled && /我已核對以上 1 項/.test(ui.run().title), ui.run().title);
    await ui.press('複製給 AI 改正');
    const copy = ui.copied[ui.copied.length - 1];
    check('★★★★★★ 核對後的複製：要求、原指令、「一項都未執行」', copy.indexOf('請照職事表助手的做法，改正以下指令。') === 0 && copy.indexOf('#指令｜B1｜2099T1') !== -1
      && copy.indexOf('#完｜B1｜最後編號 3') !== -1 && copy.indexOf('【核對結果】一項都未執行') !== -1, copy);
    check('★★★★★★ 不合格及有提示的行附原文', /B1 第 2 行｜不合格[^\n]*\n　原文：大民可以/.test(copy) && /　原文：假甲 11\/1 不在\n　請核對：姓名是假戊/.test(copy), copy);
    const box = ui.node('modalBody').flatten().filter((n) => n.tagName === 'INPUT' && n.type === 'checkbox').slice(-1)[0];
    box.checked = true; box.fire('change'); await settle();
    check('★★★★★★ 勾選之後可以執行', !ui.run().disabled, ui.run().title);
    await ui.press('改用「假大文」');
    const text = ui.q('chatNodes_.input').value;
    check('★★★★★★ 〔改用〕只改那一行的姓名', text.indexOf('姓名=假大文｜崗位=領詩｜原文=大民可以') !== -1 && text.indexOf('姓名=假戊') !== -1, text);
    check('★★★★★★ 改完要重新核對', ui.run().disabled && ui.body().indexOf('文字已經改動，請重新按〔核對〕') !== -1, ui.body());
    await ui.press('核對');
    check('★★★★★ 重新核對後勾選清除', ui.run().disabled);
    check('★★★★★★ 執行之前不寫入', s.log().length === 0);
    const box2 = ui.node('modalBody').flatten().filter((n) => n.tagName === 'INPUT' && n.type === 'checkbox').slice(-1)[0];
    box2.checked = true; box2.fire('change'); await settle();
    await ui.press(/^執行 /);
    const after = ui.body();
    check('★★★★★★ 執行結果：原文及提示', after.indexOf('原文：假甲 11/1 不在') !== -1 && after.indexOf('請核對：姓名是假戊') !== -1 && !ui.button(/^改用/), after);
    await ui.press('複製給 AI 改正');
    const done = ui.copied[ui.copied.length - 1];
    check('★★★★★★ 執行後的複製用【執行結果】', done.indexOf('【執行結果】') !== -1 && done.indexOf('一項都未執行') === -1 && done.indexOf('#指令｜B1') !== -1, done);
  }
  {
    const s = buildChatScene({ extraFiles: ALL_GS });
    const ui = makeUi(s);
    ui.ui.openChatCommand();
    ui.paste(s.batch([ADD('假戊', '假戊可以')]));
    await ui.press('核對');
    check('★★★★★ 全部沒有問題 ⇒ 沒有〔複製給 AI 改正〕', !ui.button('複製給 AI 改正'));
  }
  {
    const s = buildChatScene({ extraFiles: ALL_GS });
    const ui = makeUi(s);
    ui.ui.openChatCommand();
    const whole = s.batch([ADD('假戊', 'x'), ADD('假己', 'y')]);
    const lines = whole.split('\n');
    for (const [label, text] of [['欠一行', lines.filter((l, i) => i !== 1).join('\n')], ['欠「#完」', lines.slice(0, 3).join('\n')]]) {
      ui.paste('以下是指令：\n' + text);
      await ui.press('核對');
      await ui.press('複製給 AI 改正');
      const copy = ui.copied[ui.copied.length - 1];
      check('★★★★★★ ' + label + ' ⇒ 整批沒有執行及原指令', copy.indexOf('批次 B1｜整批沒有執行') !== -1 && copy.indexOf('#指令｜B1') !== -1, copy);
      if (label === '欠「#完」') check('★★★★★★ 欠頭或尾 ⇒ 附全部原文', copy.indexOf('以下是指令：') !== -1, copy);
    }
    const code = g.scrubChatFixText_('1｜整季重設｜內容=確認碼 4821\n確認碼是 4821（30 分鐘內有效）\n2｜x｜內容=5566\n日期 2099-01-04 a@example.invalid');
    check('★★★★★★ 複製內容沒有確認碼、電郵；日期保留', !/4821|5566|a@example/.test(code) && code.indexOf('2099-01-04') !== -1, code);
    ui.paste(s.batch(['整季重設｜內容=確認碼 4821', ADD('沒有這個人', 'x')]));
    await ui.press('核對');
    await ui.press('複製給 AI 改正');
    check('★★★★★★ 有確認碼的指令：複製內容略去', ui.copied[ui.copied.length - 1].indexOf('4821') === -1, ui.copied[ui.copied.length - 1]);
  }

  console.log('\n=== 自動收件 ===');
  const open = () => { const s = addPeople(buildChatInboxScene({})); s.config('CHAT_INBOX_MODE', 'FILES'); s.user = ''; return s; };
  {
    const s = open();
    s.drop(s.batch([ADD('假戊', '假甲可以'), ADD('沒有這個人', '那位可以'), ADD('假己', '假己可以')]));
    s.gas.chatInboxCheck_();
    same('★★★★★★ 有提示照樣執行', s.log().map((r) => r.Status), ['已執行', '不合格', '已執行']);
    const body = s.mails[s.mails.length - 1].body;
    check('★★★★★★ 提示排在最前，寫明怎樣還原', body.indexOf('【請先核對姓名】') !== -1 && body.indexOf('【請先核對姓名】') < body.indexOf('【執行結果】')
      && /【請先核對姓名】\n第 1 行[^\n]*\n　原文：假甲可以/.test(body) && body.indexOf('請核對：姓名是假戊，但原文寫的是假甲') !== -1 && body.indexOf('〔還原〕') !== -1, body);
    check('★★★★★★ 問題行下面附原指令', /第 2 行[^\n]*不合格[^\n]*\n　原文：那位可以\n(　[^\n]*\n)*?　原指令：2｜名單－加入｜姓名=沒有這個人｜崗位=領詩｜原文=那位可以/.test(body), body);
    check('★★★★★ 已完成的行亦有原文', /【已完成的項目】\n第 3 行[^\n]*\n　原文：假己可以/.test(body), body);
    same('★★★★★★ 只寄給提交人', s.mails.map((m) => m.to), [AMY]);
  }
  {
    const s = open();
    s.drop(['#指令｜B1｜2099T1｜操作者=假同工', '2｜' + ADD('假戊'), '#完｜B1｜最後編號 2'].join('\n'));
    s.gas.chatInboxCheck_();
    const body = s.mails.length ? s.mails[s.mails.length - 1].body : '';
    check('★★★★★★ 整批不執行 ⇒ 寫明「整批沒有執行」及原指令', body.indexOf('整批沒有執行') !== -1 && body.indexOf('原指令：2｜名單－加入｜姓名=假戊') !== -1 && s.log().length === 0, body);
  }
  {
    const s = open();
    s.drop(s.batch([ADD('沒有這個人')]) + '\n' + s.batch([ADD('假己')], 'B2'));
    s.gas.chatInboxCheck_();
    const body = s.mails[s.mails.length - 1].body;
    check('★★★★★★ 前一批有問題 ⇒ 後一批「整批沒有執行」及原指令', body.indexOf('整批沒有執行。') !== -1 && body.indexOf('原指令：1｜名單－加入｜姓名=假己') !== -1, body);
  }

  {
    const s = open();
    s.drop(s.batch([ADD('假戊', '假甲可以'), ADD('沒有這個人', '那位可以')]));
    s.gas.chatInboxCheck_();
    const body = s.mails[s.mails.length - 1].body;
    check('★★★★★★ 已完成的行全部移到上面 ⇒ 指明在上面，不寫「（沒有）」', body.indexOf('【已完成的項目】\n見上面「請先核對姓名」。') !== -1, body);
  }

  finished = true;
  console.log(fail ? `\n${fail} 項失敗` : '\n全部通過');
  process.exitCode = fail ? 1 : 0;
})();
