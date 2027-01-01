#!/usr/bin/env node
// 第三十八輪批次 C 組：**一條未見過紅燈的防線，唔算防線。**
// 執行方式：
//   node tools/verify-red.js　　　　　　　　　全套（推送閘一律用這個）
//   node tools/verify-red.js <文字> [文字…]　只執行 id 含有該文字的項目（開發時用）
//   node tools/verify-red.js --list [文字…]　 只列出會執行的 id，不執行、不改動任何檔案
//
// 每個測試檔最多執行 10 分鐘（環境變數 VERIFY_RED_TEST_TIMEOUT_MS 可以更改，單位毫秒）；
// 超時當作不通過，還原檔案後繼續下一條。
//
// 第一百二十二輪批次 DC 組：執行期間會暫時改寫 src/，所以開始之前 src/ 一定要沒有未 commit 的改動；
// 中途中斷（包括 Ctrl+C）會先還原檔案才停止。被系統強行結束（例如工作管理員）就來不及還原，
// 下一次開始時會停下來並寫明是哪些檔案。
//
// ═════════════════════════════════════════════════════════════════════
// 點解要有呢個工具
// ═════════════════════════════════════════════════════════════════════
//
// 第三十六、三十七輪連續兩次出現同一個情況：
//   • 寫咗一條新測試去守住一個啱啱修好嘅 bug
//   • 測試綠燈
//   • 現場一撳，同一個 bug 照樣爆
//
// 成因唔係測試寫錯咗斷言，而係**冇人證明過嗰條測試真係捉得到嗰個 bug**。
// 綠燈可以有兩個來源：
//   (甲) 程式真係啱　　　　　　　　← 想要嘅
//   (乙) 測試根本冇碰到嗰段程式　  ← 假綠燈
// 淨係睇綠燈，兩者分唔開。
//
// ─────────────────────────────────────────────────────────────────────
// 做法
// ─────────────────────────────────────────────────────────────────────
//
// 落面每一項都係一個**特登整壞**：把 `src/` 入面嗰個修正還原返做舊行為，
// 然後跑對應嘅測試，**要求佢變紅**。
//   • 變紅 ⇒ 呢條防線真係踩到嗰段程式，綠燈有意義
//   • 仍然綠 ⇒ 呢條防線係假嘅，即刻報失敗
//
// 跑完一定會把檔案還原（`finally`，連拋錯都會還原）。
// 呢個工具**唔會**留低任何改動——結尾會用 `git diff` 自我核對。

const fs = require('fs');
const path = require('path');
const { execFile, execFileSync } = require('child_process');
const { killTree } = require('./process-tree.js');

const ROOT = path.join(__dirname, '..');

// ─────────────────────────────────────────────────────────────────────
// 註冊表：每一項 ＝ 一個修正 ＋ 應該守住佢嘅測試
// ─────────────────────────────────────────────────────────────────────
//
// `find` 一定要係**現行程式碼入面唯一**嘅一段。搵唔到 ⇒ 報失敗
//（唔可以靜靜略過——第三十七輪就係因為 replace 冇 match 到，
//  「還原之後仍然綠」被誤讀成「測試有問題」，浪費咗一整輪）。
const MUTATIONS = [
  {
    id: 'suggest-keyrow-scan',
    why: '把建議表嘅機器鍵行還原成寫死第 2 行'
      + '——建議表頂有一段圖例，寫死就會讀到一片空白，'
      + '而幹事喺建議表上改嘅嘢會靜靜消失',
    file: 'src/SuggestionSheet.gs',
    // 第七十八輪批次 FC 組：掃描抽成 findGridKeyRowByScan_()（建議表「類型」欄都用）
    find: "    if (row.some(function (v) { return String(v || '').indexOf('#') !== -1; })) return r;",
    replace: "    if (row.some(function (v) { return String(v || '').indexOf('#') !== -1; })) return 2;",
    tests: ['tests/suggestion_sheet.test.js']
  },
  {
    id: 'dropdown-auto-on-create',
    why: '把 `createRosterSheet_()` 收尾嗰個自動套用拆走'
      + '——每一張新 grid 都冇咗名單選單，而幹事以為有（介面已經冇咗嗰一步）',
    file: 'src/RosterWriter.gs',
    find: '    dropdownResult = applyGridNameDropdowns_(quarterId, versionNo);',
    replace: '    dropdownResult = null;',
    tests: ['tests/main_flow_ui_shape.test.js']
  },
  {
    id: 'dropdown-set-failed-loud',
    why: '把「設唔到資料驗證」還原成靜靜拋出去'
      + '——第三十九輪點名講過呢個情況從來冇喺現場驗過，'
      + '而靜靜失敗嘅後果係「系統話加咗，開表卻冇」',
    file: 'src/GridNameDropdown.gs',
    find: "          reason: 'SET_FAILED', error: err.message",
    replace: "          reason: 'NOT_AUTO'",
    tests: ['tests/main_flow_ui_shape.test.js']
  },
  {
    id: 'redirect-off-is-noop',
    why: '把「冇設定轉寄地址」還原成照樣改收件人'
      + '——正常運作嗰陣每一封信都會寄錯人',
    file: 'src/MailRedirect.gs',
    find: '  if (!target) {',
    replace: '  if (false) {',
    tests: ['tests/mail_redirect.test.js']
  },
  {
    id: 'redirect-uses-new-to',
    why: '把真正寄出還原成用返 `recipient.email`'
      + '——整個轉寄機制冇生效，而畫面同 SendLog 都會話成功，'
      + '即係 Ivan 以為安全咁測試緊，實際上信真係寄咗俾事奉人員',
    // 第九十三輪批次 TA 組：寄出集中到 MailRedirect.gs 的 sendMailThroughGate_()
    file: 'src/MailRedirect.gs',
    find: '  MailApp.sendEmail(plan.toEmail, plan.subject, plan.bodyPlain, options);',
    replace: "  MailApp.sendEmail(mail.to, plan.subject, plan.bodyPlain, options);",
    tests: ['tests/mail_redirect.test.js']
  },
  {
    id: 'redirect-bad-throws',
    why: '把「轉寄地址填錯」還原成當成冇設定'
      + '——喺應該轉寄嘅時候真係寄咗俾事奉人員',
    file: 'src/MailRedirect.gs',
    // ⚠️ 第四十四輪批次 E 組改寫咗 `readMailRedirectTarget_()`（支援多個地址），
    // 舊嗰行 `if (!isPlausibleEmail_(value))` 唔再存在。呢一條守嘅嘢冇變：
    // 「Config 填咗一個算唔出任何地址嘅值」**唔可以**當成冇設定——
    // 當成冇設定就會喺應該轉寄嘅時候真係寄咗俾事奉人員。
    find: '  if (parsed.targets.length === 0) {',
    replace: '  if (false) {',
    tests: ['tests/mail_redirect.test.js']
  },
  {
    id: 'send-opts-default-same',
    why: '把寄出選項嘅預設收件範圍改成一律 ALL'
      + '——RESEND 本來係「只寄有改動嘅」，改咗之後幹事乜都唔揀撳落去，'
      + '成班冇改動嘅人都會收到一封內容一模一樣嘅信',
    file: 'src/SendOptions.gs',
    find: '  RESEND: SEND_RECIPIENT_SCOPE.CHANGED_ONLY,',
    replace: '  RESEND: SEND_RECIPIENT_SCOPE.ALL,',
    tests: ['tests/send_options.test.js']
  },
  {
    id: 'send-opts-pick-empty',
    why: '把「揀咗自己揀但一個都冇揀」還原成靜靜當成寄全部'
      + '——佢以為淨係寄俾三個人，實際上成班人收到',
    file: 'src/SendOptions.gs',
    find: "  if (scope === SEND_RECIPIENT_SCOPE.PICK && pickedCount === 0 && extraEmails.length === 0) {",
    replace: '  if (false) {',
    tests: ['tests/send_options.test.js']
  },
  {
    id: 'send-opts-ics-bool',
    why: '把 includeIcs 還原成「truthy 就當 true」'
      + '——傳一個字串（例如前端改壞咗）就會靜靜開咗一樣佢冇揀嘅嘢',
    file: 'src/SendOptions.gs',
    find: '  const includeIcs = (o.includeIcs === true || o.includeIcs === false)',
    replace: '  const includeIcs = (o.includeIcs !== undefined)',
    tests: ['tests/send_options.test.js']
  },
  {
    id: 'permalink-footer-empty',
    why: '把信末永久連結還原成「冇連結都照加嗰一段」'
      + '——收信嘅人會見到「固定連結：」後面一片空白，仲差過唔加',
    file: 'src/Mailer.gs',
    find: '  if (!link) return text;',
    replace: '  if (false) return text;',
    tests: ['tests/permanent_link_footer.test.js']
  },
  {
    id: 'permalink-footer-dup',
    why: '把信末永久連結還原成「唔理範本有冇放，一律加」'
      + '——範本自己有放嘅話，同一條連結會喺一封信入面出現兩次',
    file: 'src/Mailer.gs',
    find: "  if (String(templateSource || '').indexOf('{PublicRosterUrl}') !== -1) return text;",
    replace: '  if (false) return text;',
    tests: ['tests/permanent_link_footer.test.js']
  },
  {
    id: 'generator-stats-assigned',
    why: '把生成完成畫面嘅統計還原成「只認 a.personId」'
      + '——一格填好嘅講員（外請講員冇 PersonID）會被算成「未能安排」，'
      + '而 grid 同一格顯示佢個名',
    file: 'src/Generator.gs',
    find: '    if (cellClass === GRID_CELL_CLASS.ASSIGNED) return;',
    replace: '    if (a.personId) return;',
    tests: ['tests/classify_call_sites.test.js']
  },
  {
    id: 'dropdown-allow-invalid',
    why: '把名單下拉選單還原成 `setAllowInvalid(false)`'
      + '——即係「只准揀名單上的」，會把外請講員／新人／借調直接堵死',
    file: 'src/GridNameDropdown.gs',
    find: '.setAllowInvalid(true)',
    replace: '.setAllowInvalid(false)',
    tests: ['tests/main_flow_six_steps.test.js']
  },
  {
    id: 'elig-unresolved-blocks',
    why: '把名單工作表還原成「認不出的名字照樣套用」'
      + '——那個人會被靜靜移出名單，而畫面上什麼都沒有講',
    file: 'src/EligibilitySheetEditor.gs',
    find: '    blocked: unresolved.length > 0,',
    replace: '    blocked: false,',
    tests: ['tests/main_flow_six_steps.test.js']
  },
  {
    id: 'paper-list-keeps-unknown',
    why: '把紙本名單還原成「NameMapping 查不到就略過」'
      + '——幹事會少印一份，而且完全不知道少了誰',
    file: 'src/SheetReader.gs',
    find: "      nameTC: nameById[id] || ('（NameMapping 查不到這個編號：' + id + '）'),",
    replace: '      nameTC: nameById[id],',
    tests: ['tests/main_flow_six_steps.test.js']
  },
  {
    id: 'generate-target-warns',
    why: '把第 1 步還原成「不理那一季是不是已經開始／已經過去」'
      + '——幹事會在完全沒有提示的情況下生成一個他不打算生成的季度',
    file: 'src/WebAppMainFlow.gs',
    find: '  } else if (target.endDate && target.endDate < today) {',
    replace: '  } else if (false) {',
    tests: ['tests/main_flow_six_steps.test.js']
  },
  {
    id: 'classify-free-text',
    why: '把 `classifyGridCell_()` 還原成「淨係睇 personId」——'
      + '即係第三十七輪之前嘅行為：填咗自由文字嘅講員格會跌落「未能安排」',
    file: 'src/Generator.gs',
    find: "if (assignment.personId || freeText) return GRID_CELL_CLASS.ASSIGNED;",
    replace: "if (assignment.personId) return GRID_CELL_CLASS.ASSIGNED;",
    tests: ['tests/version_carry_over_all_paths.test.js']
  },
  {
    id: 'classify-pending-flag',
    why: '把 `classifyGridCell_()` 還原成「要 assignSource = SKIPPED 先算待確認」'
      + '——第三十八輪 E 組查出嘅真 bug：填過講員但個名冇咗嘅格會被講成「未能安排」'
      + '（現場 2027T3 v7 嗰個「37 + 2 = 39」指紋）',
    file: 'src/Generator.gs',
    find: "  if (flags.indexOf(RULE_IDS.NO_AUTO_GENERATE) !== -1 || isCombinedWaitFlags_(flags)) {",
    replace: "  if (assignment.assignSource === ASSIGN_SOURCE.SKIPPED\n    && (flags.indexOf(RULE_IDS.NO_AUTO_GENERATE) !== -1 || isCombinedWaitFlags_(flags))) {",
    tests: ['tests/classify_call_sites.test.js']
  },
  {
    id: 'materialise-keep-name',
    why: '把 `materialiseManualEdits_()` 還原成「唔保留上一版嘅 PersonNameSnapshot」'
      + '——即係第三十六輪之前嘅行為：一儲存新版本，自由文字就冇咗',
    file: 'src/StateSource.gs',
    find: "personName: person ? person.nameTC : (s.isManual ? manualFreeText : (originalRow.personName || '')),",
    replace: "personName: person ? person.nameTC : '',",
    tests: ['tests/version_carry_over_all_paths.test.js']
  },
  {
    id: 'materialise-keep-source',
    why: '把 `materialiseManualEdits_()` 還原成「一律重算 assignSource」'
      + '——即係第三十七輪之前嘅行為：MANUAL 會被壓成 SKIPPED',
    file: 'src/StateSource.gs',
    find: ": (originalRow.assignSource",
    replace: ": (false && originalRow.assignSource",
    tests: ['tests/version_carry_over_all_paths.test.js']
  },
  {
    id: 'grid-wins-every-path',
    why: '把 `applyRequests_()` 還原成「冇傳清單就當冇 overlap」'
      + '——第三十八輪 F 組查出嘅真 bug：步驟 3 同步驟 5 兩條路完全冇行過'
      + '「grid 贏」嗰段，申報會靜靜蓋過幹事親手改嗰格',
    file: 'src/RequestsApply.gs',
    find: "  if (gridOverriddenSheetRows) {",
    replace: "  if (true) {",
    tests: ['tests/grid_wins_all_request_paths.test.js']
  },
  {
    id: 'rollback-keep-name',
    why: '把 `apiRollbackExecute()` 還原成「唔抄返目標版本嘅 PersonNameSnapshot」'
      + '——回退之後自由文字會變空白',
    file: 'src/WebAppRollback.gs',
    find: "personName: a.personName || '',",
    replace: "personName: '',",
    tests: ['tests/version_carry_over_all_paths.test.js']
  },
  {
    id: 'finetune-report-norepl',
    why: '把 `applyDecisions_()` 還原成「找不到替補就靜靜計入 manualKept」'
      + '——幹事只會見到「沿用你的改動 N 項」，以為系統照他意思做了，'
      + '實際上那幾格一格都沒有動過',
    file: 'src/FineTune.gs',
    find: '        noReplacement.push({',
    replace: '        [].push({',
    tests: ['tests/version_carry_over_all_paths.test.js']
  },
  {
    id: 'finetune-keep-source',
    why: '把 `applyDecisions_()` 還原成「冇 PersonID 就一律 SKIPPED」'
      + '——第三十八輪 D 組查出嘅真 bug：撳「套用決定」會把講員格由 MANUAL 壓成 SKIPPED',
    file: 'src/FineTune.gs',
    find: ": (originalRow.assignSource || ASSIGN_SOURCE.SKIPPED)),",
    replace: ": ASSIGN_SOURCE.SKIPPED),",
    tests: ['tests/version_carry_over_all_paths.test.js']
  },
  // ⚠️ 冇註冊 `finetune-clear-touched`（`touchedByDecision` 嗰兩條分支）。
  //
  // 第三十八輪 D 組行完真入口之後查到：呢兩條分支**目前搆唔到**。
  //   • `personName`：要 `touchedByDecision` 為真而 `person` 解析唔到。
  //     但 `ACCEPT_SUGGESTED` 有 `&& entry.suggested` 關卡、`REVERT_ORIGINAL`
  //     有 `revertBlocked` 關卡——兩條路都保證 `personId` 係一個解析得到嘅人。
  //   • `ruleFlags`：要一格「有跳過原因」而同時「被提案改動」。
  //     但提案只落喺違反規則嘅格，而有跳過原因嘅格根本冇人派 ⇒ 唔會違反。
  //
  // 即係話呢兩條分支現時係**防守性寫法**，唔係現行行為。
  // 寫一個搆得到佢哋嘅 fixture ＝ 手砌一個真實碼唔會產生嘅狀態，
  // 正正就係 B 組禁止嘅嘢。所以呢度**唔註冊**，改為喺稽核文件記低。
  {
    id: 'paper-plain-highlight',
    why: '把「不標示名字」嗰一份還原成行個人版嗰條路'
      + '——一份「大家睇嘅表」會標住某一個人嘅名',
    file: 'src/PaperPack.gs',
    find: '  const built = buildFullRosterPdfBlob_(quarterId, versionNo);',
    replace: '  const built = { fileName: \'x.pdf\', blob: null, highlight: 1 };',
    tests: ['tests/paper_print_kinds.test.js']
  },
  {
    id: 'paper-plain-folder',
    why: '把「不標示名字」嗰一份還原成存去總資料夾'
      + '——幹事撳「開啟資料夾」會喺嗰一版嘅子資料夾入面搵唔到自己啱啱做好嗰份',
    file: 'src/PaperPack.gs',
    find: '  const folder = getOrCreateRosterSubfolder_(quarterId, versionNo);\n'
      + '  const file = saveOrOverwriteFile_(folder, built.fileName, built.blob);',
    replace: '  const folder = resolveRosterFolder_();\n'
      + '  const file = saveOrOverwriteFile_(folder, built.fileName, built.blob);',
    tests: ['tests/paper_print_kinds.test.js']
  },
  {
    id: 'paper-kind-sticky',
    why: '拆走「每次開彈窗重設返做預設」'
      + '——幹事上次揀咗「不標示」，下次開會以為自己揀緊預設，然後印出一疊冇名嘅表',
    file: 'src/ui/ScriptSendPaper.html',
    // 第四十三輪批次 F 組喺兩行中間插咗 `paperExtra_` 嘅重設，
    // 所以 `find` 只剩下第一行。
    find: "      paperKind_ = 'PERSONAL';\n",
    replace: '',
    tests: ['tests/paper_print_kinds.test.js']
  },
  {
    id: 'paper-list-one-copy',
    why: '把「不標示」嗰一種嘅份數還原成寫死 1'
      + '——幹事揀咗 12 位，系統照樣叫佢印一張',
    file: 'src/ui/ScriptSendPaper.html',
    find: "        button('產生這一份', () => runPlainPaper(selectedPaperIds().length), ''),",
    replace: "        button('產生這一份', () => runPlainPaper(1), ''),",
    tests: ['tests/paper_print_kinds.test.js']
  },
  {
    id: 'paper-pick-duplicated',
    why: '把紙本嗰個名單還原成自己寫一份（唔用共用元件）'
      + '——兩個名單會慢慢長得唔一樣，而幹事會覺得系統時好時壞',
    file: 'src/ui/ScriptSendPaper.html',
    find: '    pickListNodes({\n      items: items,\n      selected: paperSelection_,',
    replace: '    pickListNodesPaperCopy_({\n      items: items,\n      selected: paperSelection_,',
    tests: ['tests/main_flow_ui_shape.test.js']
  },
  {
    id: 'elig-empty-is-all',
    why: '把「一項都冇勾」還原成當成冇傳（`if (!selectedKeys)`）'
      + '——幹事逐項揀走晒之後撳確定，會全部套用',
    file: 'src/EligibilitySheetEditor.gs',
    find: '  if (selectedKeys === null || selectedKeys === undefined) {',
    replace: '  if (!selectedKeys) {',
    tests: ['tests/eligibility_sheet_item_pick.test.js']
  },
  {
    id: 'elig-write-uses-plan',
    why: '把寫入還原成讀返未篩過嘅 `plan.added`'
      + '——畫面會話「略過咗 2 項」而系統照樣寫入，'
      + '即係呢個專案最常出現嗰類 bug：兩個來源，只更新咗一個',
    file: 'src/EligibilitySheetEditor.gs',
    find: '  pick.added.forEach(function (a) {',
    replace: '  plan.added.forEach(function (a) {',
    tests: ['tests/eligibility_sheet_item_pick.test.js']
  },
  {
    id: 'elig-vanished-silent',
    why: '把「勾咗但重算之後冇咗嘅項」還原成靜靜略過'
      + '——幹事以為嗰幾項套用咗，實際上一格都冇動',
    file: 'src/EligibilitySheetEditor.gs',
    find: "    vanished: Object.keys(want).filter(function (k) { return present[k] !== true; })",
    replace: '    vanished: []',
    tests: ['tests/eligibility_sheet_item_pick.test.js']
  },
  {
    id: 'elig-add-duplicated',
    why: '把第 3 步嗰粒〔這是新人，一併加入〕還原成自己另寫一份'
      + '——兩邊嘅撞名提示同冇電郵提示會慢慢長得唔一樣',
    file: 'src/ui/ScriptMainFlow.html',
    find: '              () => openAddUnresolvedPerson(u, openApplyEligibilitySheet), \'\')',
    replace: '              () => openAddPersonForEligibility_(u), \'\')',
    tests: ['tests/eligibility_sheet_item_pick.test.js']
  },
  {
    id: 'elig-skip-sticky',
    why: '拆走「每次重新讀清走上一次嘅勾選」'
      + '——畫面上個勾係打咗開，而實際仲係略過緊嗰一項',
    file: 'src/ui/ScriptMainFlow.html',
    find: '      eligSkip_ = {};\n      renderEligibilitySheetPlan(plan);',
    replace: '      renderEligibilitySheetPlan(plan);',
    tests: ['tests/eligibility_sheet_item_pick.test.js']
  },
  {
    id: 'elig-dates-hidden',
    why: '把「會移走」還原成淨係講一個數字，唔講邊幾個主日'
      + '——一個幹事核對唔到嘅數字，同冇講差唔多',
    file: 'src/EligibilitySheetEditor.gs',
    find: '      assignedDates[key].push(toDateString_(row[A.SERVICE_DATE], tz));',
    replace: '      assignedDates[key].push(\'\');',
    tests: ['tests/eligibility_sheet_item_pick.test.js']
  },
  {
    id: 'pdf-cut-off-by-one',
    why: '把「印到邊一行為止」還原成截喺標題嗰一行'
      + '——會少印最後一個主日，而 PDF 上完全睇落正常',
    file: 'src/PdfExport.gs',
    find: '      cut = r - 1;',
    replace: '      cut = r - 2;',
    tests: ['tests/pdf_roster_only_and_widths.test.js']
  },
  // ⚠️ 冇註冊「`if (cut <= 0) return 0;` 拆走」——試過，仍然綠燈。
  // 查落去唔係測試假綠：嗰一句係一個提早出口（省返下面條 while），
  // 而真正守住「搵唔到就唔截」嘅係最尾嗰句 `cut >= 3 ? cut : 0`。
  // 兩句都拆先會出事，而咁樣嘅 mutation 唔係「還原成舊行為」。
  // 所以改為註冊真正嗰一句 ↓
  {
    id: 'pdf-cut-floor',
    why: '拆走「截到第 3 行以下就唔截」嗰個下限'
      + '——一張一個主日都冇嘅表（圖例緊接住機器鍵行）會被截到淨返標題，'
      + '出嚟係一份得標題冇內容嘅 PDF，而畫面會話匯出成功',
    file: 'src/PdfExport.gs',
    find: '  return cut >= 3 ? cut : 0;',
    replace: '  return cut;',
    tests: ['tests/pdf_roster_only_and_widths.test.js']
  },
  {
    id: 'pdf-zero-lastrow',
    why: '拆走「lastRow 係 0 就唔截」——會傳 `r2=0` 落匯出網址，'
      + '出嚟係一份完全空白嘅 PDF，而畫面會話匯出成功',
    file: 'src/PdfExport.gs',
    find: '  if (lastRow <= 0) return undefined;',
    replace: '  if (lastRow < 0) return undefined;',
    tests: ['tests/pdf_roster_only_and_widths.test.js']
  },
  {
    id: 'pdf-personal-not-cut',
    why: '個人版 PDF 不經共用版面（和整季版不同）'
      + '——第一百零二輪：舊 find 已過期（不再由 Roster_* 工作表截住匯出），對準新位置，原意「兩條路一致」不變',
    file: 'src/PdfExport.gs',
    find: '  return openRosterOutputPdfContext_(quarterId, versionNo, { wantHighlight: wantHighlight });',
    replace: '  return openRosterOutputPdfContext_(quarterId, versionNo);',
    tests: ['tests/pdf_roster_only_and_widths.test.js']
  },
  {
    id: 'grid-width-week-wide',
    why: '把「週次」欄還原成同人名欄一樣闊'
      + '——`fitw=true` 會按同一個比例縮，結果人名嗰幾欄三個中文字都放唔落，'
      + '而「週次」嗰欄仍然浪費緊位',
    file: 'src/RosterWriter.gs',
    find: 'const GRID_WIDTH_WEEK = 40;',
    replace: 'const GRID_WIDTH_WEEK = 62;',
    tests: ['tests/pdf_roster_only_and_widths.test.js']
  },
  {
    id: 'grid-width-zero-posts',
    why: '拆走「一個崗位都冇就唔設欄寬」'
      + '——`setColumnWidths(4, 0, ...)` 會拋錯，而嗰個會令整個建立版本失敗',
    file: 'src/RosterWriter.gs',
    find: '  const nameColumnCount = layout.keys.length - 3;\n  if (nameColumnCount > 0) {\n    sheet.setColumnWidths(4, nameColumnCount, GRID_WIDTH_NAME);\n  }',
    replace: '  const nameColumnCount = layout.keys.length - 3;\n  sheet.setColumnWidths(4, nameColumnCount, GRID_WIDTH_NAME);',
    tests: ['tests/pdf_roster_only_and_widths.test.js']
  },
  {
    id: 'wording-pick-back',
    why: '把其中一句畫面文字嘅「選擇」改返做「揀」'
      + '——畫面上一半寫「揀」一半寫「選擇」，幹事會以為係兩件唔同嘅事',
    file: 'src/ui/ScriptSendPaper.html',
    // ⚠️ 第四十六輪批次 A 組拆走咗「自己選擇」嗰個收件範圍選項
    //（收件人一律由幹事勾）。呢一條守嘅嘢冇變：畫面唔可以有「揀」。
    find: '按〔選擇收件人〕選好再按一次。',
    replace: '撳〔選擇收件人〕揀好再撳一次。',
    tests: ['tests/operator_wording.test.js']
  },
  {
    id: 'wording-err-label',
    why: '把三段式訊息第一段嘅顯示標籤改返做「發生了什麼」'
      + '——好多時嗰一段講嘅係「呢一季仲未有公開連結」呢種前置條件未夠，'
      + '根本冇嘢發生過，而幹事見到嗰四個字會以為系統壞咗',
    file: 'src/ui/Script.html',
    find: "  const ERR_LABEL_WHAT = '要留意';",
    replace: "  const ERR_LABEL_WHAT = '發生了什麼';",
    tests: ['tests/operator_wording.test.js']
  },
  {
    id: 'wording-err-marker',
    why: '把後端嘅機器標記一齊改埋'
      + '——前端拆唔到三段，會退返去顯示原文，而三段式訊息係整套錯誤處理嘅基礎',
    file: 'src/WebAppGuards.gs',
    find: "  return '發生了甚麼：' + whatHappened + '\\n'",
    replace: "  return '要留意：' + whatHappened + '\\n'",
    tests: ['tests/operator_wording.test.js']
  },
  {
    id: 'wording-colloquial',
    why: '把一句幹事會見到嘅字改返做口語'
      + '——佢係一個唔熟電腦嘅使用者，畫面上一句口語會令佢覺得'
      + '「呢個系統唔係做俾我用嘅」',
    file: 'src/EligibilitySheetEditor.gs',
    find: "    dropdownNote = '名單已經套用好，但職事表上的下拉選單更新不到（'",
    replace: "    dropdownNote = '名單已經套用好，但職事表上嘅下拉選單更新唔到（'",
    tests: ['tests/operator_wording.test.js']
  },
  {
    id: 'grid-width-no-guard',
    why: '拆走欄寬嗰個 try/catch'
      + '——工作表被保護嘅時候，一張已經排好嘅職事表會因為設唔到欄寬而整個失敗',
    file: 'src/RosterWriter.gs',
    find: '  try {\n    applyGridColumnWidthsForA4_(sheet, layout);\n  } catch (err) {',
    replace: '  applyGridColumnWidthsForA4_(sheet, layout);\n  if (false) {\n'
      + "    const err = { message: '' };",
    tests: ['tests/pdf_roster_only_and_widths.test.js']
  },
  {
    id: 'suggest-start-snapshot',
    why: '把〔請系統幫我調整〕嘅起點還原成「建議表存在就一律用佢」'
      + '——即係第四十二輪之前嘅行為：幹事撳完〔稍後再決定〕、'
      + '再喺正式表改兩格，第二次調整會當嗰兩格唔存在。'
      + '而建議表上面自己寫住「系統會用你改完之後那一版做起點」',
    file: 'src/SuggestionSheet.gs',
    // ⚠️ 第四十四輪批次 A 組把呢一句包咗入 suggestionStep_()，
    // 所以 find 由 const start = … 改成入面嗰句 return …。
    find: '    return resolveSuggestionStartPoint_(quarterId, versionNo, startFrom);',
    replace: '    return { versionNo: versionNo, needsChoice: false,\n'
      + '      source: SpreadsheetApp.getActiveSpreadsheet().getSheetByName(\n'
      + '        buildSuggestionSheetName_(quarterId, versionNo))\n'
      + '        ? SUGGESTION_START.SUGGESTION : SUGGESTION_START.GRID,\n'
      + '      gridSheetName: buildRosterSheetName_(quarterId, versionNo),\n'
      + '      suggestionSheetName: buildSuggestionSheetName_(quarterId, versionNo) };',
    tests: ['tests/suggestion_start_point.test.js']
  },
  {
    id: 'suggest-both-silent',
    why: '把「兩張表都改過」還原成靜靜揀一張'
      + '——揀錯嗰張就等於靜靜丟咗幹事一批改動，而佢完全唔會知',
    file: 'src/SuggestionSheet.gs',
    find: '  if (gridChanged && suggestionChanged) {',
    replace: '  if (false) {',
    tests: ['tests/suggestion_start_point.test.js']
  },
  {
    id: 'suggest-no-fp-guess',
    why: '把「讀唔到指紋」還原成猜一張'
      + '——舊嘅建議表（呢一輪之前產生嘅）冇指紋，猜錯就會丟咗佢一批改動',
    file: 'src/SuggestionSheet.gs',
    find: '  if (!stored) {',
    replace: '  if (false) {',
    tests: ['tests/suggestion_start_point.test.js']
  },
  {
    id: 'suggest-loose-date',
    why: '把建議表嘅日期判斷還原成寬鬆（唔係空字串就當日期）'
      + '——圖例同最底嗰行指紋會變成假 key，令兩次指紋永遠對唔上，'
      + '結果每次撳調整都問一條冇意義嘅問題',
    file: 'src/SuggestionSheet.gs',
    find: "    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(dateStr)) return;",
    replace: '    if (!dateStr) return;',
    tests: ['tests/suggestion_start_point.test.js']
  },
  {
    id: 'suggest-fp-unsorted',
    why: '把指紋還原成唔排序'
      + '——`Object.keys()` 嘅次序冇保證，同一份內容可以算出兩個指紋，'
      + '於是幹事一格都冇改，系統都會以為佢改過',
    file: 'src/SuggestionSheet.gs',
    find: '  const keys = Object.keys(map || {}).sort();',
    replace: '  const keys = Object.keys(map || {});',
    tests: ['tests/suggestion_start_point.test.js']
  },
  {
    id: 'step1-skips-upcoming',
    why: '把第 1 步挑季度還原成「開始日期最早而又未生成嗰一季」'
      + '——會指去一個兩年前漏咗嘅季度，而唔係眼前呢一季',
    file: 'src/WebAppMainFlow.gs',
    find: '  } else if (upcoming.length > 0) {\n    target = upcoming[0];',
    replace: '  } else if (ungenerated.length > 0) {\n    target = ungenerated[0];',
    tests: ['tests/main_flow_six_steps.test.js']
  },
  {
    id: 'step1-all-generated-date',
    why: '把「全部季度都生成過」還原成照樣算日期警告'
      + '——粒掣灰晒，而下面同時講「已經生成過了」同「仲有 9 天到生成日期」，'
      + '幹事讀出嚟只會覺得系統壞咗',
    file: 'src/WebAppMainFlow.gs',
    // 第六十三輪批次 M 組喺前面加咗 `selectedGenerated` 分支，所以而家係 `} else if`
    find: '  } else if (allGenerated) {',
    replace: '  } else if (false) {',
    tests: ['tests/main_flow_six_steps.test.js']
  },
  {
    id: 'diff-same-version',
    why: '拆走「同一個版本一定冇分別」嗰個閘'
      + '——整季每一格都會被算成「某某 → （空白）」，'
      + '幹事會見到一份寫住全體都被清空嘅清單，而實際上一格都冇動過',
    file: 'src/RosterWriter.gs',
    find: '  if (Number(fromVersionNo) === Number(toVersionNo)) return [];',
    replace: '  if (false) return [];',
    tests: ['tests/save_feedback_and_step1.test.js']
  },
  {
    id: 'diff-one-side-keys',
    why: '把兩個版本嘅比對還原成只行其中一邊嘅 key'
      + '——一格由「有人」變成「唔存在」會靜靜漏咗',
    file: 'src/RosterWriter.gs',
    find: '  Object.keys(after).forEach(function (k) { keys[k] = true; });',
    replace: '  // (mutated)',
    tests: ['tests/save_feedback_and_step1.test.js']
  },
  {
    id: 'saved-rows-manual-wins',
    why: '把「同一格幹事同申報都有」還原成申報贏'
      + '——第四十輪定咗幹事親手改嗰啲格申報唔套用，'
      + '畫面反過嚟講就等於講一件事而系統做另一件事',
    file: 'src/Utils.gs',
    find: '    if (seen[key]) return;',
    replace: '    if (false) return;',
    tests: ['tests/save_feedback_and_step1.test.js']
  },
  {
    id: 'flow-steps-hardcoded',
    why: '把頁頂嗰個步數還原成寫死'
      + '——第四十一輪由六步減成五步之後，嗰句足足一輪冇人發現',
    file: 'src/ui/ScriptMainFlow.html',
    find: "    if (sub) sub.textContent = '由上而下做，' + cnNumber(steps.length) + '步';",
    replace: "    if (sub) sub.textContent = '由上而下做，六步';",
    tests: ['tests/save_feedback_and_step1.test.js']
  },
  {
    id: 'flow-marker-leaks',
    why: '把步卡嗰一句還原成唔剝走「發生了甚麼：」'
      + '——嗰句講嘅係「呢一季仲未到生成日期」，根本冇嘢發生過，'
      + '而幹事見到嗰五個字會即刻以為系統壞咗',
    file: 'src/ui/ScriptMainFlow.html',
    find: "    return String(text || '').split('\\n')[0].replace(/^發生了甚麼：\\s*/, '');",
    replace: "    return String(text || '').split('\\n')[0];",
    tests: ['tests/save_feedback_and_step1.test.js']
  },
  {
    id: 'suggest-colour-shadow',
    why: '把建議表嘅上色還原成「系統改過嘅蓋過幹事改過嘅」'
      + '——對話框報「黃色 1 格」而張表上一格黃色都冇，'
      + '而幹事第一件事就係去表上搵嗰一格',
    file: 'src/SuggestionSheet.gs',
    // ⚠️ 第四十六輪批次 C4 組喺上面多咗一層 `isBlocked`。
    // 呢一條守嘅仍然係「紫色唔可以被藍色蓋走」。
    find: '      } else if (isManual && isSystem) {\n'
      + '        cell.setBackground(SUGGESTION_COLOR_BOTH);\n'
      + '        colourCounts.both++;\n'
      + '      } else if (isSystem) {',
    replace: '      } else if (false) {\n'
      + '        cell.setBackground(SUGGESTION_COLOR_BOTH);\n'
      + '        colourCounts.both++;\n'
      + '      } else if (isSystem) {',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'suggest-count-from-keys',
    why: '把對話框嗰三個數字還原成由 `manualKeys`／`systemKeys` 各自數'
      + '——同一格兩邊都算一次，於是報出嚟嘅數字同表上實際上咗色嘅格數對唔上',
    file: 'src/SuggestionSheet.gs',
    find: '    colourCounts: written.colourCounts,',
    replace: '    colourCounts: { manual: Object.keys(built.manualKeys).length,\n'
      + '      system: Object.keys(built.systemKeys).length, both: 0 },',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'suggest-empty-sheet',
    why: '把「零改動照樣建議表」還原'
      + '——幹事儲存完即刻撳調整，會收到一張接受唔到嘅表，'
      + '而撳〔接受〕就會撞到一句寫俾開發者睇嘅錯',
    file: 'src/SuggestionSheet.gs',
    find: '  if (manualCount === 0 && systemCount === 0) {',
    replace: '  if (false) {',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'suggest-stale-sheets',
    why: '拆走「建立新版本就清走舊版本嘅建議表」'
      + '——幹事開試算表見到兩張「建議」，分唔清邊張係最新',
    file: 'src/RosterWriter.gs',
    find: '    discardStaleSuggestionSheets_(quarterId, versionNo);',
    replace: '    if (false) discardStaleSuggestionSheets_(quarterId, versionNo);',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'gap-fill-off',
    why: '拆走「⚠ 未能安排嗰啲格都試住填」'
      + '——即係第四十三輪之前嘅行為：一格根本冇人唔算違反，'
      + '所以由頭到尾冇被睇過一眼',
    file: 'src/SuggestionSheet.gs',
    find: "  const gap = proposeGapFills_(context, workingState, { isLocked: isPairLocked });",
    replace: "  const gap = { proposals: [], unfillable: [], capped: false, gapCount: 0 };",
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'gap-fill-preacher',
    why: '把「本來就應該留白」嗰三種還原成照樣派人'
      + '——講員／翻譯／獻花會被自動派人，而嗰個係製造一個錯，唔係修一個錯',
    file: 'src/FineTune.gs',
    find: '  if (f.indexOf(RULE_IDS.NO_AUTO_GENERATE) !== -1) return true;',
    replace: '  if (false) return true;',
    tests: ["tests/round77_eh_round76_gaps.test.js"]
  },
  {
    id: 'mutation-lock-off',
    why: '把互斥鎖還原成「攞唔到都照做」'
      + '——兩個請求同時改同一批資料，會出現兩行同版本號嘅 RosterVersions，'
      + '或者一個寫咗一半嘅孤兒版本',
    file: 'src/MutationLock.gs',
    find: '  if (!got) {',
    replace: '  if (false) {',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'busy-lock-not-css',
    why: '把畫面嘅忙碌鎖還原成「淨係逐粒 button 設 disabled」'
      + '——動作期間重畫一次，新造出嚟嗰批掣就冇人鎖過，'
      + '而嗰個正正就係現場「畫面好似重新整理咗，我可以自由撳」',
    file: 'src/ui/Script.html',
    find: "    document.body.classList.toggle('is-busy', !!busy);",
    replace: '    // (mutated)',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'busy-lock-no-reapply',
    why: '拆走「重畫完重新鎖一次」'
      + '——鍵盤嗰一層（Tab ＋ Enter）喺重畫之後就冇咗',
    file: 'src/ui/Script.html',
    find: '    // 但鍵盤嗰層要補返。\n    reapplyBusyLockIfNeeded_();\n  }',
    replace: '    // 但鍵盤嗰層要補返。\n  }',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'save-blank-fastpath',
    why: '把「仲有格冇人」還原成照樣行快路（唔彈窗）'
      + '——幹事移走幾個名之後直接儲存、跟住寄出，'
      + '收信嗰班人會見到空格，而佢中間一次都冇被提醒過',
    file: 'src/ui/ScriptZone1.html',
    find: '      && (plan.blankCells || []).length === 0;',
    replace: '      && true;',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'extra-email-as-person',
    why: '把幹事自行輸入嘅地址還原成 `PERSON` 收件人'
      + '——下游會去查佢「呢一季有邊幾格」而查唔到，'
      + '然後逐個地方各自處理一次空值',
    file: 'src/SendOptions.gs',
    find: '      type: RECIPIENT_TYPE.LIST,\n      email: email,',
    replace: '      type: RECIPIENT_TYPE.PERSON,\n      email: email,',
    tests: ['tests/round43_field_fixes.test.js']
  },
  // ⚠️ 第四十六輪批次 A 組：`roles-hardcoded` 已經移除。
  // 讀身分嗰段由 `WebAppSendPlan.gs` 搬咗去 `SendRecipients.gs`，
  // 而 `send-roles-ignore-term`（下面）守緊一模一樣嘅嘢，
  // 而且佢嘅測試真係行嗰個函式。留兩條指住同一件事，
  // 只會令下一個人改錯一條，然後以為兩條都仲有效。
  {
    id: 'health-redirect-yellow',
    why: '把全面體檢嗰項轉寄地址還原成黃色（建議處理）'
      + '——留住一個轉寄地址上線，系統會報告「已寄出 51 封」'
      + '而全體事奉人員一封都收唔到',
    file: 'src/FullHealthCheck.gs',
    find: "  'MAIL_REDIRECT_ALL_TO'\n];",
    replace: '];',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'stepbutton-silent-grey',
    why: '拆走「灰掣一定要有解釋」嗰個保底'
      + '——一粒撳唔到而又冇字嘅掣，幹事企喺度唔知係壞咗定係佢做漏咗嘢',
    file: 'src/ui/ScriptMainFlow.html',
    find: '    } else if (opts.disabled) {',
    replace: '    } else if (false) {',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'picklist-disabled',
    why: '令 `pickListNodes()` 唔理 `disabled`'
      + '——後端標咗勾唔到，畫面照樣勾得到，等於後端嗰個標記白做',
    file: 'src/ui/Script.html',
    find: '      if (it.disabled) {',
    replace: '      if (false) {',
    tests: ['tests/send_recipients_pool.test.js']
  },
  {
    id: 'modal-status-blind',
    why: '把「彈窗開住嗰陣講嘅話」還原成只寫畫面最頂嗰條 `#status`'
      + '——嗰條喺 `.modal-backdrop`（fixed／inset 0／z-index 100／半透明黑）'
      + '下面，所以撳〔寄出〕而一位都冇揀，幹事見到嘅係完全冇反應',
    file: 'src/ui/Script.html',
    find: '    if (modalOpen && message) {',
    replace: '    if (false) {',
    tests: ['tests/modal_status_visible.test.js']
  },
  {
    id: 'modal-status-stale',
    why: '拆走「開新彈窗要清走上一個嘅訊息」'
      + '——幹事會喺一個全新彈窗上面見到一句同佢完全無關嘅紅字',
    file: 'src/ui/Script.html',
    find: '    clearModalStatus_();\n    el(\'modalBackdrop\').hidden = false;',
    replace: '    el(\'modalBackdrop\').hidden = false;',
    tests: ['tests/modal_status_visible.test.js']
  },
  {
    id: 'paper-no-autogen',
    why: '拆走「寄之前自己補產生欠嗰幾份」'
      + '——即係回到 Ivan 撞到嗰個死胡同：系統明明知道欠邊幾份、'
      + '明明有工具補得返，卻回一句「一份個人 PDF 都找不到。」',
    file: 'src/PaperPack.gs',
    find: '  if (split.generatable.length > 0) {\n    const needIds',
    replace: '  if (false) {\n    const needIds',
    tests: ['tests/paper_pack_autogen.test.js']
  },
  {
    id: 'paper-partial-send',
    why: '令「補產生未做齊」照樣寄出'
      + '——幹事收到一封夾住三十份嘅信唔會逐份數，佢會印晒派晒，'
      + '然後有幾位企喺度冇紙，而佢由頭到尾唔知少咗邊個',
    file: 'src/PaperPack.gs',
    // ⚠️ 同一輪之內改過：本來嗰行係
    // `if (!autoBatch.done || split.generatable.length > 0)`，
    // 而「做齊咗但仲有幾份唔見」嗰半拆咗出去（見 `paper-endless-pending`）。
    // 呢一條剩返守「一次執行做唔晒」嗰半。
    find: '    if (!autoBatch.done) {',
    replace: '    if (false) {',
    tests: ['tests/paper_pack_autogen.test.js']
  },
  {
    id: 'paper-missing-merged',
    why: '把「`NameMapping` 查唔到」同「未產生過」混返做一種'
      + '——查唔到編號嗰啲補極都補唔到，混埋一齊就會叫幹事'
      + '一次又一次撳同一粒掣',
    file: 'src/PaperPack.gs',
    find: '    if (m && String(m.nameTC || \'\').trim()) generatable.push(m);',
    replace: '    if (m) generatable.push(m);',
    tests: ['tests/paper_pack_autogen.test.js']
  },
  {
    id: 'redirect-single-only',
    why: '把轉寄地址還原成「成串字當一個地址驗」'
      + '——Ivan 填兩個地址用逗號分隔，一撳寄出就收到'
      + '「填了⋯⋯但它看起來不像一個電郵地址」',
    file: 'src/MailRedirect.gs',
    find: '  const pieces = text.split(/[,;、\\s]+/)',
    replace: '  const pieces = [text]',
    tests: ['tests/mail_redirect.test.js']
  },
  {
    id: 'redirect-skip-bad',
    why: '令打錯咗嗰個地址靜靜略過，淨係寄好嗰幾個'
      + '——部分成功喺呢度係最壞嘅結果：幹事見到信到咗就以為設定啱，'
      + '而其實有一個地址由頭到尾收唔到',
    file: 'src/MailRedirect.gs',
    find: '  if (parsed.bad.length > 0) {',
    replace: '  if (false) {',
    tests: ['tests/mail_redirect.test.js']
  },
  {
    id: 'redirect-badge-count',
    why: '把介面標籤還原成只講個數，唔逐個列出'
      + '——呢個標籤唯一嘅用途就係俾幹事一眼認得出「呢個唔係我要嘅設定」，'
      + '淨係講個數，佢要走去 Config 先知係邊幾個',
    file: 'src/MailRedirect.gs',
    find: '  return \'⚠️ 全部信件轉寄至 \' + targets.join(\'、\')',
    replace: '  return \'⚠️ 全部信件轉寄至 \' + (\'\')',
    tests: ['tests/mail_redirect.test.js']
  },
  {
    id: 'generate-skip-ask',
    why: '把「使唔使先改名單」嗰一問由入口搬走'
      + '——即係第四十三輪嘅狀態：三條去生成嘅路只有一條問過，'
      + '而「下一個未生成嘅季度」好多時就係冇問嗰條',
    file: 'src/ui/ScriptZone1.html',
    find: '    askEligibilityFirst(function () { openGenerateDraftAfterAsking_(); });',
    replace: '    openGenerateDraftAfterAsking_();',
    tests: ['tests/generate_asks_eligibility.test.js']
  },
  {
    id: 'generate-ask-noexit',
    why: '把〔先去改名單〕改成淨係關窗，唔帶佢去嗰張表'
      + '——一個叫人「請去某某地方」而唔帶佢去嘅提示，'
      + '對一個唔熟電腦嘅人嚟講等於冇提示',
    file: 'src/ui/ScriptMainFlow.html',
    find: '      onCancel: () => { closeModal(); openEligibilitySheet(); },',
    replace: '      onCancel: () => { closeModal(); },',
    tests: ['tests/generate_asks_eligibility.test.js']
  },
  {
    id: 'annual-dates-blank',
    why: '把年度工具嘅 GenerateOn／OfficialSendOn 還原成一律留空'
      + '——即係 Ivan 撞到嗰個狀態：2028 四季全部冇日期，'
      + '主流程一直顯示「這一季的 Quarters 沒有填生成日期」',
    file: 'src/AnnualQuarters.gs',
    find: '    q[Q.GENERATE_ON] = plan.generateOn || \'\';',
    replace: '    q[Q.GENERATE_ON] = \'\';',
    tests: ['tests/quarter_dates_backfill.test.js']
  },
  {
    id: 'lead-null-as-zero',
    why: '把「前置日數未設定」還原成當成 0'
      + '——`Number(null)` 係 0 唔係 NaN，所以 GenerateOn 會變成開季當日，'
      + '即係「到咗先生成」，而幹事要嘅係提早 35 日',
    file: 'src/QuarterStage.gs',
    find: '  if (leadDays === null || leadDays === undefined || leadDays === \'\') return \'\';',
    replace: '  if (false) return \'\';',
    tests: ['tests/quarter_dates_backfill.test.js']
  },
  {
    id: 'quarter-backfill-all',
    why: '拆走「留空 ＝ 一次過補齊全部欠日期嘅季度」'
      + '——2028 有四季要補，逐季輸入 QuarterID 做四次，'
      + '做少一次就有一季一直顯示「沒有填生成日期」',
    file: 'src/Menu.gs',
    find: '      missing = listQuartersMissingDates_();',
    replace: '      missing = [];',
    tests: ['tests/quarter_dates_backfill.test.js']
  },
  {
    id: 'elig-blank-stops',
    why: '把「空格跳過」改成「撞到空格就當成呢一欄完咗」'
      + '——幹事喺中間留一行空白，下面嗰批人就會被靜靜移走，'
      + '而畫面上完全睇唔出（Ivan 問過兩次嘅正正就係呢件事）',
    file: 'src/EligibilitySheetEditor.gs',
    // 第八十五輪批次 LC 組：中間多了「堂委」「執事」那兩行，find 跟從
    find: '      if (!text) return;\n      // 第八十五輪批次 LC 組：「堂委」「執事」',
    replace: '      if (!text) { wanted[postId]._stop = true; return; }\n'
      + '      if (wanted[postId]._stop) return;\n'
      + '      // 第八十五輪批次 LC 組：「堂委」「執事」',
    tests: ['tests/eligibility_sheet_safety.test.js']
  },
  {
    id: 'elig-unknown-skip',
    why: '把「認唔出嘅名整批擋住」改成靜靜略過'
      + '——幹事打錯一個字，佢以為加咗，而下一次生成先發現嗰個人一格都冇',
    file: 'src/EligibilitySheetEditor.gs',
    find: '    blocked: unresolved.length > 0,',
    replace: '    blocked: false,',
    tests: ['tests/eligibility_sheet_safety.test.js']
  },
  {
    id: 'elig-unknown-post-skip',
    why: '把「崗位代號對唔上」改成當嗰一欄唔存在'
      + '——幹事整欄剪貼錯位，成個崗位嘅名單會被清空，而畫面上睇唔出',
    file: 'src/EligibilitySheetEditor.gs',
    find: '    if (!postNameById[postId]) {',
    replace: '    if (false) {',
    tests: ['tests/eligibility_sheet_safety.test.js']
  },
  {
    id: 'note-reason-tautology',
    why: '把建議格註嘅原因還原成「改成乜」而唔係「點解改」'
      + '——格註會變成「原因：建議改派 試甲」，一句同義反覆；'
      + 'Ivan 明確要求藍色格要講明**為什麼改**',
    file: 'src/SuggestionSheet.gs',
    // 第九十一輪 RB：原因改由 joinReasonParts_() 接駁（去掉結尾標點）
    find: '      reason: joinReasonParts_([violation.reason, replacement.reason]) || violation.ruleId',
    replace: '      reason: replacement.reason || violation.reason || violation.ruleId',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'suggest-no-notes',
    why: '拆走建議表嘅格註'
      + '——幹事見到一格藍色，但唔知系統改咗乜、點解改',
    file: 'src/SuggestionSheet.gs',
    find: '      if (built.notes[cellKey]) cell.setNote(built.notes[cellKey]);',
    replace: '      if (false) cell.setNote(built.notes[cellKey]);',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'paper-endless-pending',
    why: '把「補產生做齊咗但仲有幾份唔見」還原成回 `pending`'
      + '——真正嗰個批次出錯嗰陣會照樣回 `done: true`，'
      + '所以幹事會一直撳「接住做餘下的」而畫面永遠唔會變',
    file: 'src/PaperPack.gs',
    find: '    if (split.generatable.length > 0) {\n      const errorByPerson = {};',
    replace: '    if (false) {\n      const errorByPerson = {};',
    tests: ['tests/paper_pack_autogen.test.js']
  },
  {
    id: 'handler-arg-event',
    why: '把〔請系統幫我調整〕嗰粒掣還原成直接綁 `openBuildSuggestion`'
      + '——佢收到嘅第一個參數會係一個 MouseEvent，跟住原封不動送去'
      + '做第 1 個參數 ⇒ 現場嗰句 `Failed due to illegal value in property: 1`',
    file: 'src/ui/ScriptMainFlow.html',
    find: "stepButton('請系統幫我調整', () => openBuildSuggestion(), {",
    replace: "stepButton('請系統幫我調整', openBuildSuggestion, {",
    tests: ['tests/client_arg_sanitize.test.js']
  },
  {
    id: 'zone1-handler-event',
    why: '把區一四粒大掣還原成直接綁函式名'
      + '——`openReview`／`openOfficial`／`openResend` 三個都收參數，'
      + '所以三粒撳落去送出去嘅第 1 個參數都會係一個 MouseEvent',
    file: 'src/ui/ScriptZone1.html',
    find: '      review: () => openReview(),',
    replace: '      review: openReview,',
    tests: ['tests/client_arg_sanitize.test.js']
  },
  {
    id: 'client-args-unclean',
    why: '把送出嗰行還原成用未清過嗰份參數'
      + '——清完而照樣送舊嗰份，成層防線白做，而且完全睇唔出',
    file: 'src/ui/Script.html',
    find: '        [fnName](...safeArgs);',
    replace: '        [fnName](...args);',
    tests: ['tests/client_arg_sanitize.test.js']
  },
  {
    id: 'client-args-noverify',
    why: '拆走「送出之前逐個參數驗一次」，剩返 `JSON` 一個來回'
      + '——`JSON.stringify()` 會把函式同 `undefined` **靜靜刪走**，'
      + '所以個 bug 會由「拋一句睇唔明嘅英文」變成「靜靜傳咗個 null 上去」',
    file: 'src/ui/Script.html',
    find: "      const hit = findIllegalServerValue_(arg, '參數 ' + i, []);",
    replace: '      const hit = null;',
    tests: ['tests/client_arg_sanitize.test.js']
  },
  {
    id: 'error-title-joined',
    why: '把錯誤視窗嘅標題還原成 `label + \'失敗\'`'
      + '——`label` 係一個「進行中」嘅講法，'
      + '駁埋就會出現現場嗰句「系統調整中，請稍候失敗」',
    file: 'src/ui/Script.html',
    // 第一百一十六輪批次 XA／XB 組：改動之後 find 過期，對準新位置
    find: "actionSaved_ ? SAVED_NOT_REFRESHED_TITLE : actionErrorTitle_(label), err);",
    replace: "label + '失敗', err);",
    tests: ['tests/client_arg_sanitize.test.js']
  },
  {
    id: 'send-pool-stage-bound',
    why: '把收件人池還原成「按階段出名單」'
      + '——即係第四十一同四十三輪做錯咗嘅方向：幹事喺 REVIEW 勾一個事奉人員，'
      + '嗰個事奉人員根本唔喺池入面，勾咗都唔會收到，而畫面會話「已選 12 位」',
    file: 'src/SendRecipients.gs',
    find: '  if (decision && decision.recipientScope === SEND_RECIPIENT_SCOPE.PICK) {',
    replace: '  if (false) {',
    tests: ['tests/send_recipients_pool.test.js']
  },
  {
    id: 'send-pool-no-roleholders',
    why: '把「冇服侍嘅身分持有人」由池入面拆走'
      + '——一個堂委好可能呢一季一格都冇派工，而佢正正就係要收審閱本嗰個；'
      + '幹事喺個名單度搵極都搵唔到佢',
    file: 'src/SendRecipients.gs',
    find: '  Object.keys(rolesByPerson).sort().forEach(function (personId) {',
    replace: '  [].forEach(function (personId) {',
    tests: ['tests/send_recipients_pool.test.js']
  },
  {
    id: 'send-roles-ignore-term',
    why: '把身分判斷還原成唔理生效期'
      + '——一個上一屆嘅堂委會被「堂委」呢一組勾中',
    file: 'src/SendRecipients.gs',
    find: '    if (!isEffectiveOn_(r.effectiveFrom, r.effectiveTo, today)) return;',
    replace: '    if (false) return;',
    tests: ['tests/send_recipients_pool.test.js']
  },
  {
    id: 'send-kind-sentence-back',
    why: '把彈窗頂嗰句「這一次是寄給堂委審閱」擺返出嚟'
      + '——收件人由幹事決定之後，嗰句由階段推斷嘅描述同佢實際做緊嘅事對唔上。'
      + 'Ivan 明確講咗嗰句係錯嘅',
    file: 'src/ui/ScriptSendPaper.html',
    find: "        text: '系統只會寄你已經儲存確認的版本'",
    replace: "        text: s.kindSentence + '系統只會寄你已經儲存確認的版本'",
    tests: ['tests/send_recipients_pool.test.js']
  },
  {
    id: 'send-history-no-warn',
    why: '拆走「現時嗰版未寄過」嗰句提醒'
      + '——幹事最容易犯嘅錯就係「以為寄咗」：改完、儲存咗、去做第二件事，'
      + '而嗰一版由頭到尾冇寄過',
    file: 'src/WebAppSendPlan.gs',
    find: '  } else if (!sentVersions[currentVersionNo]) {',
    replace: '  } else if (false) {',
    tests: ['tests/send_recipients_pool.test.js']
  },
  {
    id: 'changed-no-baseline',
    why: '把「有改動」嘅比較基準由「上一次真正寄出嗰版」改成「上一版」'
      + '——唔講明相對邊一版，幹事根本無從判斷「有 4 位改過」係指乜',
    file: 'src/SendRecipients.gs',
    find: '  const history = listSendHistory_(quarterId).filter(function (b) {',
    replace: '  const history = [].filter(function (b) {',
    tests: ['tests/send_recipients_pool.test.js']
  },
  {
    id: 'diff-no-personid',
    why: '把版本比對嘅 `PersonID` 拆走'
      + '——「只寄給安排有改動嘅人」要嘅係收件人；'
      + '冇 `PersonID` 就要另寫一份「邊幾格改過」，'
      + '而兩份一定會出現「畫面數到 4 位、實際寄 5 封」',
    file: 'src/RosterWriter.gs',
    find: "      fromPersonId: beforeId[key] || '',",
    replace: "      fromPersonId: '',",
    tests: ['tests/send_recipients_pool.test.js']
  },
  {
    id: 'suggest-no-orange',
    why: '拆走第四種顏色（幹事改過、違反規則、系統冇動）'
      + '——用返黃色嘅話，佢喺表上完全分唔出邊幾格有問題，'
      + '而嗰幾格正正就係佢要親自決定嘅',
    file: 'src/SuggestionSheet.gs',
    find: '      if (isBlocked) {',
    replace: '      if (false) {',
    tests: ['tests/round43_field_fixes.test.js']
  },
  {
    id: 'unsaved-dialog-dead',
    why: '把「未儲存」嗰段調返去 `NONE` 後面'
      + '——有未儲存改動嗰陣 `kind` 必定係 `NONE`，而 `NONE` 嗰段自己 return，'
      + '所以第四十輪寫嘅嗰段（連〔先去儲存〕）永遠行唔到。'
      + 'Ivan 現場見到嘅就係一個叫佢撳一粒掣、而窗入面冇嗰粒掣嘅畫面',
    file: 'src/ui/ScriptSendPaper.html',
    find: '    if (s.blockedByUnsavedOnly) {\n      renderUnsavedBlocksSend(s);\n      return;\n    }',
    replace: '    if (false) {\n      renderUnsavedBlocksSend(s);\n      return;\n    }',
    tests: ['tests/send_unsaved_gate.test.js']
  },
  {
    id: 'unsaved-no-recalc',
    why: '把「係咪只有未儲存擋住」由重算改成淨睇 `unsaved.hasAny`'
      + '——未儲存 ＋ Stage 都未到嗰陣，會俾咗一粒'
      + '「立即儲存並繼續」而佢儲存完一樣寄唔到',
    file: 'src/WebAppDashboard.gs',
    find: '  const buttons = computeDashboardButtons_(asIfSaved);\n'
      + '  return [\'review\', \'official\', \'resend\'].some(function (k) {\n'
      + '    return !!(buttons[k] && buttons[k].enabled);\n'
      + '  });',
    replace: '  return true;',
    tests: ['tests/send_unsaved_gate.test.js']
  },
  {
    id: 'none-dialog-no-save',
    why: '拆走 `NONE` 窗嗰粒〔立即儲存〕'
      + '——即係回到現場嗰個狀態：叫佢去撳「儲存並確認」，'
      + '而個窗入面冇嗰粒掣',
    file: 'src/ui/ScriptSendPaper.html',
    find: "        acts.push(button('立即儲存', () => { closeModal(); openSaveAndConfirm(); }, ''));",
    replace: '        acts.push(null);',
    tests: ['tests/send_unsaved_gate.test.js']
  },
  {
    id: 'preview-counts-reviewers',
    why: '把步驟 2 嘅事前收件人數改返做 `countReviewerRecipients_()`'
      + '——即係現場嗰個 bug：確認窗講「會寄給這 3 位」，'
      + '而完成窗講「模擬 9 封」',
    file: 'src/FiveStageCore.gs',
    find: '    recipientCount: recipients.length,\n'
      + '    // 第四十七輪批次 B3 組：**列出名字**，唔淨係一個數字。',
    replace: '    recipientCount: countReviewerRecipients_(),\n'
      + '    // 第四十七輪批次 B3 組：**列出名字**，唔淨係一個數字。',
    // ⚠️ **只列 `preview_matches_send.test.js`。**
    // `e2e_five_stage_flow.test.js` 喺呢幾條突變下面仍然綠——
    // 因為佢**冇傳 `sendOptions`**，而冇傳嘅時候兩個算法
    // 啟啟好都退回 `listRecipients_()`。兩者就係喺 `PICK`
    // 之下先至分家，而 Ivan 現場嗰一次正正就係 `PICK`。
    //
    // 列一條捕唔到嘅測試入去，verify-red 會報 FAIL——
    // 而呢個報告本身就係一個有用嘅發現：
    // 那一份 e2e 看不到這一類問題。
    tests: ['tests/preview_matches_send.test.js']
  },
  {
    id: 'step4-ignores-opts',
    why: '把步驟 4 嘅事前收件人數改返做「唔理 `sendOptions`」'
      + '——幹事喺寄出彈窗勾咗人之後，'
      + '個數字仍然係「全部應收嘅人」，同實際寄出唔同',
    file: 'src/FiveStageCore.gs',
    // 第六十三輪批次 F 組：context 只砌一次，改叫 `resolveActualRecipientsFromContext_()`
    find: '  const recipients = resolveActualRecipientsFromContext_(\n'
      + '    context, MAIL_STAGES.OFFICIAL, sendOptions);',
    replace: '  const recipients = listRecipients_(MAIL_STAGES.OFFICIAL, context);',
    // ⚠️ **只列 `preview_matches_send.test.js`。**
    // `e2e_five_stage_flow.test.js` 喺呢幾條突變下面仍然綠——
    // 因為佢**冇傳 `sendOptions`**，而冇傳嘅時候兩個算法
    // 啟啟好都退回 `listRecipients_()`。兩者就係喺 `PICK`
    // 之下先至分家，而 Ivan 現場嗰一次正正就係 `PICK`。
    //
    // 列一條捕唔到嘅測試入去，verify-red 會報 FAIL——
    // 而呢個報告本身就係一個有用嘅發現：
    // 那一份 e2e 看不到這一類問題。
    tests: ['tests/preview_matches_send.test.js']
  },
  {
    id: 'resend-preview-diverges',
    why: '令步驟 5 嘅事前預覽自己再數一次收件人'
      + '——同真正寄出嗰個算法分家，'
      + '就會出現「事前 3 位、事後 9 封」嗰種對唔上',
    file: 'src/FiveStageCore.gs',
    find: '    recipientCount: recipients.length,\n'
      + '    recipientPreview: summariseRecipientsForPreview_(recipients),\n'
      + '    isDryRun: getConfig_(CONFIG_KEYS.DRY_RUN, true) !== false\n'
      + '  };\n}',
    replace: '    recipientCount: changedList.length,\n'
      + '    recipientPreview: summariseRecipientsForPreview_(recipients),\n'
      + '    isDryRun: getConfig_(CONFIG_KEYS.DRY_RUN, true) !== false\n'
      + '  };\n}',
    // ⚠️ **只列 `preview_matches_send.test.js`。**
    // `e2e_five_stage_flow.test.js` 喺呢幾條突變下面仍然綠——
    // 因為佢**冇傳 `sendOptions`**，而冇傳嘅時候兩個算法
    // 啟啟好都退回 `listRecipients_()`。兩者就係喺 `PICK`
    // 之下先至分家，而 Ivan 現場嗰一次正正就係 `PICK`。
    //
    // 列一條捕唔到嘅測試入去，verify-red 會報 FAIL——
    // 而呢個報告本身就係一個有用嘅發現：
    // 那一份 e2e 看不到這一類問題。
    tests: ['tests/preview_matches_send.test.js']
  },
  {
    id: 'preview-writes-reason',
    why: '令事前預覽都寫 `notifyReasonByPerson`'
      + '——嗰個係寄信嗰段會讀嘅狀態。'
      + '「睇一眼」改變咗「做出嚟」嘅結果，係最難查嗰種錯',
    file: 'src/ResendFlow.gs',
    find: '    if (previewOnly) return;\n',
    replace: '    if (false) return;\n',
    tests: ['tests/send_options.test.js']
  },
  {
    id: 'sp-header-no-conf',
    why: '把 `Confirmed` 由 header 陣列刪返走'
      + '——即係第四十七輪批次之前嘅原狀：'
      + '`COLUMNS` 有、建表路徑冇，讀出嚟永遠 `undefined`，'
      + '而「未確認的特殊主日」永遠係 0',
    file: 'src/SpecialSundaysSeed.gs',
    find: '\n    C.CONFIRMED\n  ];',
    replace: '\n  ];',
    tests: [
      'tests/special_sundays_schema.test.js',
      // ⚠️ 呢一條要一齊紅。
      // 佢本來手砌咗 header，所以嗰個 bug 由頭到尾綠燈；
      // C4 修完之後，佢先至真係踩到建表路徑。
      'tests/unconfirmed_special_reminder.test.js'
    ]
  },
  {
    id: 'sp-header-tc-len',
    why: '中文標題陣列少一項'
      + '——建出嚟第 1 行同第 2 行會整排錯位，而冇任何嘢會出聲',
    file: 'src/SpecialSundaysSeed.gs',
    find: "  '日期是否已確認（留空＝已確認；只有填 FALSE 才算未確認）'\n];",
    replace: '];',
    tests: ['tests/special_sundays_schema.test.js']
  },
  {
    id: 'setcell-silent-skip',
    why: '把 `setCell()` 改返做 `if (col > 0)` 靜靜略過'
      + '——工具會報「已經標咗未確認」，而張表上面係空白。'
      + '報告講一件事、資料係另一件事，係最難查嗰種錯',
    file: 'src/AnnualCombined.gs',
    find: '      if (col <= 0) {\n        throw new Error(buildThreePartMessage_(\n          \'「\' + SHEETS.SPECIAL_SUNDAYS + \'」這一張工作表沒有「\' + key + \'」這一欄，\'\n            + \'所以這一次要寫進去的內容寫不了。\',\n          \'甚麼都沒有寫入——這一次的年度合堂建議整批停下來了。\',\n          [\'請通知管理員處理（補建 SpecialSundays 缺欄）\',\n            \'補完之後再按一次這個工具\',\n            \'⚠️ 那一支工具只會在最後加欄，不會重排、不會改動任何既有資料\']));\n      }\n',
    replace: '      if (col <= 0) return;\n',
    tests: ['tests/special_sundays_schema.test.js']
  },
  {
    id: 'backfill-fills-values',
    why: '令補欄工具順手替既有列填 `FALSE`'
      + '——邊一行嘅日期真係未確認，只有幹事知；'
      + '猜一個值上去會即刻噴一堆假警報。'
      + '系統改壞幹事親手做嘅決定，比排錯更差',
    file: 'src/SpecialSundaysSeed.gs',
    find: '不會替任何一列填值',
    replace: '會替每一列填 FALSE',
    tests: ['tests/special_sundays_schema.test.js']
  },
  {
    id: 'drift-lint-autofix',
    why: '把「只報告，不修改」呢句拆走'
      + '——一支會順手改嘢嘅 lint，就唔再係「畀 Ivan 拍板」，'
      + '而係「幫你決定咗」',
    file: 'tools/lint-schema-drift.js',
    find: '// ⚠️ 只報告，不修改',
    replace: '// ⚠️ 掃描器',
    tests: ['tests/special_sundays_schema.test.js']
  },
  {
    id: 'combined-skip-overwrites',
    why: '令補填工具連已經填咗嘅 `SkipPostIDs` 都覆寫'
      + '——幹事填咗一個值落去就係佢對嗰一日嘅決定。'
      + '系統改壞幹事親手做嘅決定，比排錯更差',
    file: 'src/CombinedSkipBackfill.gs',
    find: "    if (item.oldValue !== '') { out.alreadyFilled.push(item); return; }",
    replace: "    if (false) { out.alreadyFilled.push(item); return; }",
    tests: ['tests/combined_skip_posts.test.js']
  },
  {
    id: 'cb-touch-protected',
    why: '拆走受保護季度嘅擋格'
      + '——2026T4 係正式上線嗰一季，一格都唔准改',
    file: 'src/CombinedSkipBackfill.gs',
    find: '    if (blocked.indexOf(item.quarterId.toUpperCase()) !== -1) {',
    replace: '    if (false) {',
    tests: ['tests/combined_skip_posts.test.js']
  },
  {
    id: 'cb-touch-inactive',
    why: '令補填工具連 `Active=FALSE` 嗰啲行都補'
      + '——嗰啲係範例列同已停用嘅安排，補落去等於整返生佢哋',
    file: 'src/CombinedSkipBackfill.gs',
    find: '    if (!isTrueValue_(row[C.ACTIVE])) { out.inactive.push(item); return; }',
    replace: '    if (false) { out.inactive.push(item); return; }',
    tests: ['tests/combined_skip_posts.test.js']
  },
  {
    id: 'cb-empty-fallback',
    why: '令 Config 揀成空白嗰陣退回內建嗰五個崗位'
      + '——噉就推翻咗幹事特登清空嗰個決定。'
      + '「空白＝冇設定過」同「空白＝我唔要」，系統分唔到就會做錯',
    file: 'src/CombinedSkipBackfill.gs',
    find: "    if (value === '') return;",
    replace: "    if (false) return;",
    tests: ['tests/combined_skip_posts.test.js']
  },
  {
    id: 'cb-detect-narrow',
    why: '只認 `Type`、唔認 `Title`'
      + '——「產生年度合堂建議」寫嘅係 `Type=合堂`，'
      + '而人手加嘅行成日係 `Title=五月合堂`。'
      + '只認一格就會靜靜漏咗一半，而報告會話「冇嘢要補」',
    file: 'src/CombinedSkipBackfill.gs',
    find: "  const text = (String((row && row[C.TYPE]) || '') + ' '"
      + "\n    + String((row && row[C.TITLE]) || '')).trim();",
    replace: "  const text = String((row && row[C.TYPE]) || '').trim();",
    tests: ['tests/combined_skip_posts.test.js']
  },
  {
    id: 'combined-detect-too-wide',
    why: '把判斷放闊到「有 Type 就算合堂」'
      + '——浸禮主日、宣教主日嗰幾日係**要排人**嘅，'
      + '誤判就會喺唔應該跳嘅日子跳咗五個崗位，而表面睇落好正常',
    file: 'src/CombinedSkipBackfill.gs',
    find: "  if (text.indexOf('合堂') !== -1) return true;",
    replace: '  if (text !== BACKTICK) return true;'.replace('BACKTICK', "''"),
    tests: ['tests/combined_skip_posts.test.js']
  },
  {
    id: 'cb-annual-blank',
    why: '把年度合堂工具改返做「跳過崗位一律留空」'
      + '——今日補完，出年產生 2028 年嘅四次合堂又再一次全部留空',
    file: 'src/AnnualCombined.gs',
    find: '    setCell(C.SKIP_POST_IDS, readCombinedDefaultSkipPostIds_());',
    replace: '',
    tests: ['tests/combined_skip_posts.test.js']
  },
  {
    id: 'cb-share-rehearsal',
    why: '把保護季度改成重用 `REHEARSAL_PROTECTED_QUARTERS`'
      + '——兩件唔同嘅事共用一格，日後有人為咗演練而加減一季，'
      + '就會靜靜連補填工具嘅保護範圍都改埋',
    file: 'src/Constants.gs',
    find: "  COMBINED_BACKFILL_BLOCKED_QUARTERS: 'COMBINED_BACKFILL_BLOCKED_QUARTERS',",
    replace: "  COMBINED_BACKFILL_BLOCKED_QUARTERS: 'REHEARSAL_PROTECTED_QUARTERS',",
    tests: ['tests/combined_skip_posts.test.js']
  },
  {
    id: 'reset-batch-single-only',
    why: '把選單入口改返做「一次只食一個 QuarterID」'
      + '——批次嗰幾支純函式全部寫好、全部綠燈，'
      + '而入口行唔到嗰條路。碼寫得啱而行唔到，等於冇寫過',
    file: 'src/Menu.gs',
    find: '  const parsed = parseQuarterResetBatchInput_(response.getResponseText());',
    replace: '  const parsed = { quarterIds: [normalizeIdInput_(response.getResponseText())],'
      + ' duplicates: [] };',
    tests: ['tests/quarter_reset_batch.test.js']
  },
  {
    id: 'reset-batch-no-blocked',
    why: '拆走受保護季度嗰一步'
      + '——2026T4 係正式上線嗰一季，清走咗係真係冇咗',
    file: 'src/Menu.gs',
    find: '  const split = splitQuarterResetTargets_(parsed.quarterIds, blockedQuarters);',
    replace: '  const split = { allowed: parsed.quarterIds, blocked: [] };',
    tests: ['tests/quarter_reset_batch.test.js']
  },
  {
    id: 'rs-blank-no-guard',
    why: '令 Config 填成空白就變成「乜都唔擋」'
      + '——一格打空咗就冧晒保護。'
      + '呢一支係全系統最危險嘅功能之一，冧咗就係真係清走咗',
    file: 'src/QuarterReset.gs',
    find: "  if (raw === '') raw = QUARTER_RESET_BLOCKED_DEFAULT;",
    replace: '',
    tests: ['tests/quarter_reset_batch.test.js']
  },
  {
    id: 'rs-stops-on-error',
    why: '拆走逐季 try/catch，一季爆咗就成批停低'
      + '——前面清咗一半、後面完全冇做，而幹事唔知停咗喺邊',
    file: 'src/QuarterReset.gs',
    find: '      const result = executeQuarterReset_(plan);' + '\n'
      + "      results.push({ quarterId: quarterId, ok: true, result: result, error: '' });",
    replace: '      const result = executeQuarterReset_(plan);',
    tests: ['tests/quarter_reset_batch.test.js']
  },
  {
    id: 'rs-no-after-audit',
    why: '淨係寫 before、唔寫 after'
      + '——「打算清」同「實際清咗」永遠對唔到帳，'
      + '一季中途爆咗，AuditLog 睇落同成功一模一樣',
    file: 'src/QuarterReset.gs',
    find: "          action: 'QUARTER_RESET_BATCH_AFTER',",
    replace: "          action: 'QUARTER_RESET_BATCH_BEFORE',",
    tests: ['tests/quarter_reset_batch.test.js']
  },
  {
    id: 'rs-dedup-silent',
    why: '靜靜去重，唔講返邊一個重複咗'
      + '——幹事以為佢揀咗三季，而畫面顯示兩季，佢會以為系統食咗一季',
    file: 'src/QuarterReset.gs',
    find: '      if (duplicates.indexOf(id) === -1) duplicates.push(id);',
    replace: '      if (false) duplicates.push(id);',
    tests: ['tests/quarter_reset_batch.test.js']
  },
  {
    id: 'reset-batch-totals-only',
    why: '合併確認畫面淨係印總數，唔印逐季細項'
      + '——幹事睇唔出邊一季會清走乜，'
      + '而佢要判斷嘅正正就係「呢一季係咪真係可以清」',
    file: 'src/Menu.gs',
    find: '    describeQuarterResetPlanLines_(entry.quarterId, entry.plan)'
      + '.forEach(function (l) {',
    replace: '    [].forEach(function (l) {',
    tests: ['tests/quarter_reset_batch.test.js']
  },
  {
    id: 'rs-touch-svc-dates',
    why: '令清理連 `ServiceDates` 都掃'
      + '——2027T1 嗰 13 個主日唔係測試痕跡，係嗰一季本身嘅設定。'
      + '清走咗，主流程即刻顯示「這一季的 Quarters 沒有填生成日期」',
    file: 'src/QuarterReset.gs',
    find: "  plan.pdfFiles.forEach(function (f) {\n    try {",
    replace: '  deleteRowsMatching_(SHEETS.SERVICE_DATES, function () { return false; }, errors);' + '\n'
      + '  plan.pdfFiles.forEach(function (f) {\n    try {',
    tests: ['tests/quarter_reset_batch.test.js']
  },
  {
    id: 'unsaved-flag-default-on',
    why: '把 `allowUnsaved` 改成「冇傳就當 true」'
      + '——一個根本冇撳過嗰粒掣嘅寄出會靜靜跳過閘門，'
      + '而嗰個正正就係呢道閘當初要防嗰件事',
    file: 'src/WebAppGuards.gs',
    find: '  return !!sendOptions && sendOptions.allowUnsaved === true;',
    replace: '  return !sendOptions || sendOptions.allowUnsaved !== false;',
    tests: ['tests/send_without_saving.test.js']
  },
  {
    id: 'unsaved-flag-truthy',
    why: '用 `if (flag)` 嗰種 truthy 判斷'
      + '——字串 `\'false\'` 係 truthy，噉樣就會靜靜放行',
    file: 'src/WebAppGuards.gs',
    find: '  return !!sendOptions && sendOptions.allowUnsaved === true;',
    replace: '  return !!(sendOptions && sendOptions.allowUnsaved);',
    tests: ['tests/send_without_saving.test.js']
  },
  {
    id: 'unsaved-allow-unresolved',
    why: '連「有格嘅文字系統認唔出」都放行'
      + '——嗰個唔係「改咗未儲存」，係「表上有系統讀唔明嘅字」。'
      + '寄咗出去之後嗰幾格會變成乜，系統自己都講唔出',
    file: 'src/WebAppGuards.gs',
    find: '  if (s.unresolvedCount > 0) {',
    replace: '  if (false) {',
    tests: ['tests/send_without_saving.test.js']
  },
  {
    id: 'unsaved-allow-pending',
    why: '連「有修改申報未處理」都放行——嗰啲仲未入到表度',
    file: 'src/WebAppGuards.gs',
    find: '  if (s.pendingRequestCount > 0) {',
    replace: '  if (false) {',
    tests: ['tests/send_without_saving.test.js']
  },
  {
    id: 'unsaved-allow-unreadable',
    why: '讀唔到狀態（`-1`）都照放行'
      + '——「查不到」唔等於「冇嘢」。呢個方向估錯咗，'
      + '就係寄一份冇人知內容嘅嘢出去',
    file: 'src/WebAppGuards.gs',
    find: '  if (s.error || s.gridChangeCount < 0 || s.unresolvedCount < 0',
    replace: '  if (false && (s.error || s.gridChangeCount < 0 || s.unresolvedCount < 0',
    tests: ['tests/send_without_saving.test.js']
  },
  {
    id: 'unsaved-no-confirm',
    why: "有未儲存改動撳寄出，唔出「寄出：你有 N 格改動還未儲存」嗰個窗、直接開寄出窗——幹事會以為寄出去嘅係佢啱啱改嗰一版（第七十七輪 EE 組改成兩粒掣嘅窗）",
    file: 'src/ui/ScriptSendPaper.html',
    find: "      renderUnsavedBlocksSend(s);\n      return;",
    replace: "      renderSendMain(s, { allowUnsaved: true });\n      return;",
    tests: ["tests/send_unsaved_gate.test.js", "tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: 'unsaved-no-banner',
    why: '拆走寄完之後主畫面嗰一句'
      + '——佢撳完寄出、閂咗個窗，五分鐘之後就會唔記得自己揀咗乜，'
      + '而嗰陣佢會以為收信嘅人睇到嘅係佢表上而家嗰個內容',
    file: 'src/WebAppDashboard.gs',
    find: "  return '⚠️ 上一次寄出的是第 ' + release.versionNo + ' 版，'",
    replace: "  if (true) return '';" + '\n'
      + "  return '⚠️ 上一次寄出的是第 ' + release.versionNo + ' 版，'",
    tests: ['tests/send_without_saving.test.js']
  },
  {
    id: 'unsaved-banner-sticks',
    why: '儲存咗之後嗰一句照樣顯示'
      + '——一句永遠關唔甩嘅警告，好快就冇人再讀',
    file: 'src/WebAppDashboard.gs',
    find: "  if (!(grid > 0)) return '';",
    replace: '',
    tests: ['tests/send_without_saving.test.js']
  },
  {
    id: 'unsaved-no-sendlog-note',
    why: '唔把放行紀錄寫入 SendLog'
      + '——日後查「佢點解收到舊版」就要去翻 AuditLog 對時間，'
      + '而一次寄咗幾十封嘅時候實際上對唔到',
    file: 'src/SendOptions.gs',
    find: '  if (!rel) return base;',
    replace: '  if (true) return base;',
    tests: ['tests/send_without_saving.test.js']
  },
  {
    id: 'unsaved-mutates-options',
    why: '直接改呼叫方傳嚟嗰個 `sendOptions`'
      + '——同一個物件之後再用嗰陣會帶住一個唔關佢事嘅標記',
    file: 'src/WebAppFlow.gs',
    find: '  return Object.assign({}, sendOptions || {}, {',
    replace: '  return Object.assign(sendOptions || {}, {',
    tests: ['tests/send_without_saving.test.js']
  },
  {
    id: 'unsaved-cells-not-shared',
    why: '確認畫面自己再格式化一次嗰幾格'
      + '——三個地方講同一件事而各自格式化，一定會分岔，'
      + '而分岔咗之後兩個畫面對住同一格會顯示唔同嘅嘢',
    file: 'src/WebAppSendPlan.gs',
    find: "    rows = buildSavedChangeRows_(resolved.changes, postNameById, 'MANUAL');",
    replace: '    rows = resolved.changes.map(function (c) {' + '\n'
      + '      return { serviceDate: c.serviceDate, postId: c.postId,' + '\n'
      + "        postNameTC: c.postId, fromName: '', toName: '' };" + '\n'
      + '    });',
    tests: ['tests/send_without_saving.test.js']
  },
  {
    id: 'cfg-missing-lies',
    why: '把 `MISSING` 講返做「來自 Config」'
      + '——畫面叫幹事去搵一格根本唔存在嘅嘢，'
      + '而佢會以為自己睇漏咗眼',
    file: 'src/Config.gs',
    find: "  // MISSING：⚠️ 這一句就是整組要修的那一句。" + '\n'
      + "  return '程式內建預設值——「' + key + '」這個 Key 還沒有加進 Config 工作表，'",
    replace: "  return '來自 Config「' + key + '」';" + '\n'
      + "  // eslint-disable-next-line no-unreachable" + '\n'
      + "  return '程式內建預設值——「' + key + '」這個 Key 還沒有加進 Config 工作表，'",
    tests: ['tests/config_value_source.test.js']
  },
  {
    id: 'cfg-missing-eq-def',
    why: '把「張表根本冇嗰一行」同「有行但係空白」當成同一件事'
      + '——前者叫佢跑補建，後者叫佢喺嗰一格填。'
      + '講錯咗，佢就會做一件冇用嘅事',
    file: 'src/Config.gs',
    find: '  const present = Object.prototype.hasOwnProperty.call(config, key);',
    replace: '  const present = true;',
    tests: ['tests/config_value_source.test.js']
  },
  {
    id: 'config-error-eq-missing',
    why: '把型別壞格扮成 `MISSING`'
      + '——叫幹事「去跑補建 Config 參數」對住一個型別壞格完全冇用，'
      + '嗰一行本來就喺度，跑幾多次都一樣',
    file: 'src/Config.gs',
    find: '    return { value: fallback, source: CONFIG_VALUE_SOURCES.ERROR };',
    replace: '    return { value: fallback, source: CONFIG_VALUE_SOURCES.MISSING };',
    tests: ['tests/config_value_source.test.js']
  },
  {
    id: 'blocked-not-first',
    why: '把「受保護季度」嗰個判斷排返去最後'
      + '——`SP-2026-02` 會先被「已經填了值」接走，'
      + '而確認畫面就會報「受保護季度（2026T4）：0 行」。'
      + '一道從來冇響過嘅警報，同冇裝過係一樣嘅',
    file: 'src/CombinedSkipBackfill.gs',
    find: '    if (blocked.indexOf(item.quarterId.toUpperCase()) !== -1) {' + '\n'
      + '      out.blocked.push(item);' + '\n'
      + '      return;' + '\n'
      + '    }' + '\n'
      + '    if (!isCombinedSpecialSunday_(row)) { out.notCombined.push(item); return; }' + '\n'
      + '    if (!isTrueValue_(row[C.ACTIVE])) { out.inactive.push(item); return; }' + '\n'
      + "    if (item.oldValue !== '') { out.alreadyFilled.push(item); return; }",
    replace: '    if (!isCombinedSpecialSunday_(row)) { out.notCombined.push(item); return; }' + '\n'
      + '    if (!isTrueValue_(row[C.ACTIVE])) { out.inactive.push(item); return; }' + '\n'
      + "    if (item.oldValue !== '') { out.alreadyFilled.push(item); return; }" + '\n'
      + '    if (blocked.indexOf(item.quarterId.toUpperCase()) !== -1) {' + '\n'
      + '      out.blocked.push(item);' + '\n'
      + '      return;' + '\n'
      + '    }',
    tests: ['tests/combined_skip_posts.test.js']
  },
  {
    id: 'inv-error-is-ok',
    why: '令一條算唔出嘅不變量報成通過'
      + '——「查不到」當成「冇事」，就係呢個專案由第一輪殺到而家嗰種錯。'
      + '一支「拋咗錯就當成通過」嘅檢查，比冇檢查更差',
    file: 'src/Invariants.gs',
    find: '      results.push(invariantResult_(id, label, INVARIANT_STATUS.ERROR,',
    replace: '      results.push(invariantResult_(id, label, INVARIANT_STATUS.OK,',
    tests: ['tests/invariants.test.js']
  },
  {
    id: 'inv-stops-on-first',
    why: '一條爆咗就成批停低'
      + '——一個細問題會掩蓋晒後面全部',
    file: 'src/Invariants.gs',
    find: '    try {' + '\n'
      + '      const out = fn();',
    replace: '    if (true) {' + '\n'
      + '      const out = fn();',
    tests: ['tests/invariants.test.js']
  },
  {
    id: 'inv-error-not-must',
    why: '把「算唔出」由 MUST 降做資訊'
      + '——「我哋唔知對唔對得上」同「對唔上」一樣咁重要',
    file: 'src/Invariants.gs',
    find: '  const broken = report.failedCount + report.errorCount;',
    replace: '  const broken = report.failedCount;',
    tests: ['tests/invariants.test.js']
  },
  {
    id: 'inv-i08-tautology',
    why: '把 I08 嘅 `verify` 改成抄 `produce` 一份'
      + '——自己同自己比，永遠綠。'
      + '而嗰個正正就係第四十六輪「3 位 vs 9 封」冇被捉到嘅原因',
    file: 'src/Invariants.gs',
    find: '      verify: function (quarterId, sendOptions) {' + '\n'
      + '        // 另一條路：直接由收件人解析器數，唔經 `planStep2_()`。' + '\n'
      + '        const versionNo = findLatestVersionNo_(quarterId);' + '\n'
      + '        return resolveActualRecipients_(' + '\n'
      + '          quarterId, versionNo, MAIL_STAGES.REVIEW, sendOptions).length;' + '\n'
      + '      }',
    replace: '      verify: function (quarterId, sendOptions) {' + '\n'
      + '        return planStep2_(quarterId, sendOptions).recipientCount;' + '\n'
      + '      }',
    tests: ['tests/invariants.test.js']
  },
  {
    id: 'inv-i08-no-pick',
    why: '只用「冇揀」嗰一份 `sendOptions` 跑'
      + '——兩個算法喺嗰種情況啱啱好重合，'
      + '而第四十七輪 e2e 就係噉樣由頭綠到尾',
    file: 'src/Invariants.gs',
    find: '      {' + '\n'
      + "        label: '（自己選擇 1 位）'," + '\n'
      + "        options: { recipientScope: SEND_RECIPIENT_SCOPE.PICK, pickedKeys: ['__I08_PROBE__'] }" + '\n'
      + '      }',
    replace: "      { label: '（沒有選項，第二次）', options: null }",
    tests: ['tests/invariants.test.js']
  },
  {
    id: 'inv-writes-back',
    why: '令不變量寫一筆 AuditLog'
      + '——一支唯讀檢查寫嘢落去，就會令佢自己成為佢要驗嗰個狀態嘅一部分',
    file: 'src/Invariants.gs',
    find: 'function runAllInvariants_(quarterId, set) {' + '\n'
      + '  const results = [];',
    replace: 'function runAllInvariants_(quarterId, set) {' + '\n'
      + '  const results = [];' + '\n'
      + "  writeAuditLog_({ action: '跑不變量' });",
    tests: ['tests/invariants.test.js']
  },
  {
    id: 'st-skip-dryrun-gate',
    why: '拆走自測機嘅 `DRY_RUN` 閘'
      + '——自測機會走完整個寄送流程，'
      + 'DRY_RUN=FALSE 嗰陣嗰啲信會真係寄出去畀全體事奉人員',
    file: 'src/SelfTestRunner.gs',
    find: '  if (getConfig_(CONFIG_KEYS.DRY_RUN, true) !== true) {',
    replace: '  if (getConfig_(CONFIG_KEYS.DRY_RUN, true) === false) {',
    tests: ['tests/selftest_runner.test.js']
  },
  {
    id: 'st-skip-protected',
    why: '拆走「沙盒季度唔可以係受保護季度」嗰道閘'
      + '——自測機每次開跑都會把沙盒季度整季清乾淨。'
      + '行錯咗一季就係真係清咗一季真資料',
    file: 'src/SelfTestRunner.gs',
    find: '  if (inList(readQuarterResetBlockedQuarters_())) {',
    replace: '  if (false) {',
    tests: ['tests/selftest_runner.test.js']
  },
  {
    id: 'st-fake-stage',
    why: '直接寫 `Quarters.Stage` 去造狀態，唔行真實入口'
      + '——噉就係「fixture 造到一個真實 code path 造唔出嘅狀態」，'
      + '即係呢一層要擋嗰件事本身',
    file: 'src/SelfTestRunner.gs',
    find: '/** S02：生成初稿。 */',
    replace: '/** S02：生成初稿。 */' + '\n'
      + '// eslint-disable-next-line' + '\n'
      + "function selfTestFakeStage_(q) { setQuarterStage_(q, 'REVIEW_SENT', '假'); }",
    tests: ['tests/selftest_runner.test.js']
  },
  {
    id: 'st-time-silent-stop',
    why: '時間到靜靜停低，唔標成未跑'
      + '——就會變成「跑完了，全綠」嘅假象，而嗰個假象比冇跑過更差',
    file: 'src/SelfTestRunner.gs',
    // ⚠️ `find` 特登只鎖住 `status:` 嗰一行——上一行寫住嘅
    // 物件屬性存取會被 `scan-staged-secrets.js` 當成一個國碼網域。
    find: '        status: SELFTEST_STATUS.NOT_RUN, checks: [], failedChecks: [],',
    replace: '        status: SELFTEST_STATUS.PASSED, checks: [], failedChecks: [],',
    tests: ['tests/selftest_runner.test.js']
  },
  {
    id: 'st-inv-not-fail',
    why: '情境自己全綠而不變量紅咗嗰陣，整體照樣報綠'
      + '——一個「畫面同表對唔上」會被一份綠色報告蓋住',
    file: 'src/SelfTestRunner.gs',
    find: '      if (caused.length > 0 && outcome.status === SELFTEST_STATUS.PASSED) {',
    replace: '      if (false) {',
    tests: ['tests/selftest_runner.test.js',
      'tests/selftest_invariant_attribution.test.js']
  },
  {
    id: 'st-scenario-throws-all',
    why: '一個情境爆咗就成批停低'
      + '——Ivan 要重跑十次先見得晒十個問題',
    file: 'src/SelfTestRunner.gs',
    find: "      log_('ERROR', '自測機 ' + failedScenarioId + ' 拋錯：' + err.message);",
    replace: '      throw err;',
    tests: ['tests/selftest_runner.test.js']
  },
  {
    id: 'st-record-can-fail',
    why: '令錄影失敗會拋錯'
      + '——錄影係順手做嘅嘢，唔應該有權令一個情境變紅',
    file: 'src/SelfTestRunner.gs',
    find: "    log_('WARN', 'selfTestRecordPayload_ 失敗（' + scenarioId + '／' + apiName",
    replace: "    throw err;" + '\n'
      + "    // eslint-disable-next-line no-unreachable" + '\n'
      + "    log_('WARN', 'selfTestRecordPayload_ 失敗（' + scenarioId + '／' + apiName",
    tests: ['tests/selftest_runner.test.js']
  },
  {
    id: 'mk-uses-math-random',
    why: '亂行機改用 `Math.random()`'
      + '——同一個 seed 就唔會再行同一條路，'
      + '而一個紅咗嘅步驟永遠重現唔到',
    file: 'src/MonkeyRun.gs',
    find: '    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;',
    replace: '    return Math.random();',
    tests: ['tests/monkey_run.test.js']
  },
  {
    id: 'mk-resume-restarts',
    why: '續跑唔快轉過上一次抽咗嘅次數'
      + '——「繼續亂行」會由第一抽再嚟一次，即係行返上一次同一條路，'
      + '而報告寫住「繼續」',
    file: 'src/MonkeyRun.gs',
    find: '  for (let i = 0; i < (Number(skip) || 0); i++) next();',
    replace: '',
    tests: ['tests/monkey_run.test.js']
  },
  {
    id: 'mk-no-path-in-report',
    why: '報告唔印「走到這裏的完整步驟」'
      + '——紅咗都重現唔到，而一個重現唔到嘅 bug 報告等於冇',
    file: 'src/MonkeyRun.gs',
    find: "    lines.push('　 走到這裏的完整步驟：' + (f.path.join(' → ') || '（第一步）'));",
    replace: '',
    tests: ['tests/monkey_run.test.js']
  },
  {
    id: 'mk-no-seed-in-report',
    why: '報告唔印 seed——冇 seed 就重現唔到',
    file: 'src/MonkeyRun.gs',
    find: "    '隨機種子：' + report.seed + '（用同一個種子重新執行，會走同一條路）'",
    replace: "    '（隨機）'",
    tests: ['tests/monkey_run.test.js']
  },
  {
    id: 'mk-dryrun-once-only',
    why: '只喺開跑嗰陣驗一次 DRY_RUN，中途唔再驗'
      + '——一次亂行行幾分鐘，中間有人改咗 Config，'
      + '後面嗰幾十步就會真係寄信',
    file: 'src/MonkeyRun.gs',
    find: '      if (getConfig_(CONFIG_KEYS.DRY_RUN, true) !== true) {',
    replace: '      if (false) {',
    tests: ['tests/monkey_run.test.js']
  },
  {
    id: 'mk-swallow-throws',
    why: '把合法動作嘅拋錯吞咗'
      + '——一個 `legal` 講得通而執行起上嚟拋錯嘅動作，'
      + '就係「畫面話得而系統話唔得」，嗰個本身就係一個發現',
    file: 'src/MonkeyRun.gs',
    find: "        step: absStep, kind: '合法動作拋錯',",
    replace: "        step: absStep, kind: '（略過）',",
    tests: ['tests/monkey_run.test.js']
  },
  {
    id: 'mk-skip-preflight',
    why: '拆走開跑之前嗰套閘'
      + '——亂行機比自測機更危險：佢會用一條冇人預先睇過嘅次序去撳嘢',
    file: 'src/MonkeyRun.gs',
    find: '  const gate = checkSelfTestPreconditions_(quarterId);',
    replace: '  const gate = { ok: true, reasons: [] };',
    tests: ['tests/monkey_run.test.js']
  },
  {
    id: 'mk-no-invariants',
    why: '每一步唔跑不變量'
      + '——亂行機自己冇斷言，佢全部靠不變量出力。'
      + '拆走咗就變成「隨機撳嘢，而冇人睇結果」',
    file: 'src/MonkeyRun.gs',
    find: '      const inv = runAllInvariants_(quarterId,\n'
      + '        isFullSweep ? INVARIANT_SET.ALL : INVARIANT_SET.PER_SCENARIO);',
    replace: '      const inv = { results: [] };',
    tests: ['tests/monkey_run.test.js']
  },
  {
    id: 'ui-none-before-unsaved',
    why: '**把第四十七輪嗰個死碼種返落去**：'
      + '把 `kind === NONE` 嗰段排返去「未儲存」嗰段前面。'
      + '⚠️ 呢一條就係第 2 層存在嘅唯一理由——'
      + '前面三層全部捉唔到佢，因為佢係 HTML `<script>` 入面'
      + '一個控制流次序問題，而所有測試都只係喺讀原始碼字串',
    file: 'src/ui/ScriptSendPaper.html',
    find: '    // ── 一、只有未儲存擋住 ⇒ 一個救得返自己嘅窗 ────────────────' + '\n'
      + '    if (s.blockedByUnsavedOnly) {' + '\n'
      + '      renderUnsavedBlocksSend(s);' + '\n'
      + '      return;' + '\n'
      + '    }',
    replace: '    // （突變：呢一段被推到 NONE 之後）',
    // ⚠️ 兩份都要紅。
    // `send_unsaved_gate.test.js` 驗嘅係**原始碼次序**；
    // `ui_replay.test.js` 驗嘅係**真正畫咗乜出嚟**。
    // 兩者係唔同層次嘅證據——前者答「排咗喺邊」，
    // 後者答「行唔行得到」。
    tests: ['tests/ui_replay.test.js', 'tests/send_unsaved_gate.test.js']
  },
  {
    id: 'ui-replay-not-real',
    why: '把重播用嘅 `s` 由「後端算出嚟」改成「我打落去」'
      + '——打落去就係喺假設答案，而假設答案就係'
      + '第四十七輪個 bug 冇被捉到嘅原因',
    file: 'tests/ui_replay.test.js',
    find: '    blockedByUnsavedOnly: gas.computeSendBlockedByUnsavedOnly_(f),',
    replace: '    blockedByUnsavedOnly: true,',
    // ⚠️ 呢一條突變改嘅係測試本身。
    // 佢驗嘅係：一份**唔會反映後端改動**嘅 payload，
    // 會令「冇未儲存改動」嗰一條斷言即刻紅。
    tests: ['tests/ui_replay.test.js']
  },
  {
    id: 'pdf-block-sends-menu',
    why: '把「缺個人 PDF」嗰個窗改返做「去試算表選單自己搞掂」'
      + '——嗰個窗把幹事踢出四步主流程，'
      + '而第四十四輪已經為「寄紙本」修過同一個毛病',
    file: 'src/ui/ScriptZone1.html',
    find: '        openMissingPdfBlock(missing, versionNo, sendOpts);',
    replace: "        openModal('正式發出：已中止', ["
      + "errorPart('要留意', '先去試算表選單「準備工作 ▸ 產生個人 PDF」')"
      + "], [button('知道了', () => closeModal(), '')]);",
    tests: ['tests/missing_pdf_inline.test.js']
  },
  {
    id: 'pdf-half-says-done',
    why: '做唔完都顯示「已經產生好」'
      + '——第四十四輪嗰個「做齊咗但仲有幾份唔見」就係同一種錯',
    file: 'src/ui/ScriptZone1.html',
    // 第六十六輪批次 AC／AD 組：「未做完」分支改按 outcome.kind 判斷，突變跟住搬
    find: "      if (outcome.kind === 'INCOMPLETE') {",
    replace: '      if (false) {',
    tests: ['tests/missing_pdf_inline.test.js']
  },
  {
    id: 'pdf-no-way-back',
    why: '做完之後唔畀路行返轉頭去正式發出'
      + '——佢又要自己搵路返嚟，而嗰個就係本來要修嗰件事',
    file: 'src/ui/ScriptZone1.html',
    // 第六十五輪批次 W 組：迴圈抽成共用嘅 `runPdfBatchToCompletion()`
    find: '      onBack: () => { closeModal(); openOfficial(sendOpts); }',
    replace: '      onBack: () => closeModal()',
    tests: ['tests/missing_pdf_inline.test.js']
  },
  {
    id: 'pdf-block-removed',
    why: '**把個擋拆走**——冇個人 PDF 都照寄。'
      + '收信嘅人會收到一封講住「附件係你嗰一份」而冇附件嘅信',
    file: 'src/ui/ScriptZone1.html',
    find: '      if (missing.blocked) {',
    replace: '      if (false) {',
    tests: ['tests/missing_pdf_inline.test.js']
  },
  {
    id: 'st-s12-really-rolls',
    why: '令 S12 真係執行回退'
      + '——回退會蓋走現況，而後面 S13–S15 全部靠住嗰個現況。'
      + '嗰種假紅最難查：幾個情境驗緊一個佢哋以為冇變過嘅狀態',
    file: 'src/SelfTestRunner.gs',
    find: "  const plan = selfTestCall_('S12', 'apiRollbackPlan',",
    replace: "  apiRollbackExecute(quarterId, target, '');" + '\n'
      + "  const plan = selfTestCall_('S12', 'apiRollbackPlan',",
    tests: ['tests/selftest_runner.test.js']
  },
  {
    id: 'st-s14-fake-special',
    why: '令 S14 唔真嘅寫 `SpecialSundays`'
      + '——喺記憶體造一個 overlay 就係「fixture 造到一個'
      + '真實 code path 造唔出嘅狀態」，即係呢一層要擋嗰件事本身',
    file: 'src/SelfTestRunner.gs',
    find: '  if (foundRow > 0) {\n'
      + '    sheet.getRange(foundRow, 1, 1, headers.length).setValues([row]);\n'
      + '  } else {\n'
      + '    sheet.appendRow(row);\n'
      + '  }',
    replace: '  if (false) { sheet.appendRow(row); }',
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  {
    id: 'st-resume-only-passed',
    why: '**把死鎖種返落去**：續跑只跳過通過咗嘅情境。'
      + '任何一個早期情境紅咗，後面十三個永遠跑唔到——'
      + '而後面嗰十三個先至係呢部機器存在嘅理由。'
      + 'Ivan 現場撳咗三次，三次報告一模一樣',
    file: 'src/SelfTestRunner.gs',
    find: '      || previous.status === SELFTEST_STATUS.FAILED',
    replace: '      || (false && previous.status === SELFTEST_STATUS.FAILED)',
    tests: ['tests/selftest_resume_deadlock.test.js']
  },
  {
    id: 'st-skip-shows-green',
    why: '跳過嗰陣一律顯示成通過'
      + '——一個紅色情境會變成綠，而嗰個係講大話',
    file: 'src/SelfTestRunner.gs',
    find: '        status: previous.status,',
    replace: '        status: SELFTEST_STATUS.PASSED,',
    tests: ['tests/selftest_resume_deadlock.test.js']
  },
  {
    id: 'st-skip-loses-evidence',
    why: '跳過嗰陣唔帶返上一次嘅證據'
      + '——一個冇證據嘅「紅」等於冇報告過',
    file: 'src/SelfTestRunner.gs',
    find: '        failedChecks: previous.failedChecks || [],',
    replace: '        failedChecks: [],',
    tests: ['tests/selftest_resume_deadlock.test.js']
  },
  {
    id: 'st-next-step-wrong',
    why: '三種情況都印同一句「撳繼續跑自測」'
      + '——其中一種撳咗係冇用嘅，而 Ivan 就係照住嗰一句白撳咗三次',
    file: 'src/SelfTestRunner.gs',
    find: "      lines.push('・你沒有改過程式碼，只是修了工作表的資料'",
    replace: "      lines.push('撳「測試工具 ▸ ▶️ 繼續跑自測」——'",
    // ⚠️ `verify-red` 要求**列出嘅每一條**都變紅。
    // `selftest_resume_deadlock` 而家唔再踩呢一行，所以唔可以再列佢。
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  {
    id: 'st-rerun-resets',
    why: '「只重新執行紅色情境」順手重設埋沙盒季度'
      + '——呢個入口嘅意思就係「保留現場，只重跑嗰幾個」',
    file: 'src/SelfTestRunner.gs',
    find: "  selfTestMenuEntry_(true, '▶️ 只重新執行紅色情境', true);",
    replace: "  selfTestMenuEntry_(false, '▶️ 只重新執行紅色情境', true);",
    tests: ['tests/selftest_resume_deadlock.test.js']
  },
  {
    id: 'st-rerun-clears-green',
    why: '「只重跑紅色情境」連通過咗嗰啲都清走'
      + '——噉就同「由頭再跑一次」冇分別，而時間預算又會爆',
    file: 'src/SelfTestRunner.gs',
    // ⚠️ 唔要搵那個多行條件——中間夾住註釋，而只接一半
    // 會留下一個懸空嘅 `|| …`，嗰樣係語法錯而唔係回歸。
    // 搵住「留綠色嗰一句」就精準得多。
    find: '    kept[id] = state[id];',
    replace: '    clearedIds.push(id);',
    tests: ['tests/selftest_resume_deadlock.test.js']
  },
  {
    id: 'st-inv-all-per-scenario',
    why: '每個情境都跑全套不變量'
      + '——I04 掃全表 10,920 行、I08 每條要行一次完整 plan，'
      + '兩個情境就食光時間預算。呢個就係死鎖嘅另一半',
    file: 'src/SelfTestRunner.gs',
    find: '    const inv = runAllInvariants_(quarterId, INVARIANT_SET.PER_SCENARIO);',
    replace: '    const inv = runAllInvariants_(quarterId, INVARIANT_SET.ALL);',
    tests: ['tests/selftest_resume_deadlock.test.js']
  },
  {
    id: 'st-no-timing-line',
    why: '報告唔講時間用喺邊'
      + '——冇呢一行，下次再卡住又要由零查一次',
    file: 'src/SelfTestRunner.gs',
    find: "    lines.push('時間：用了 ' + describeSelfTestDuration_(report.totalMs)",
    replace: "    lines.push('（時間：略）'); if (false) lines.push('時間：用了 '"
      + " + describeSelfTestDuration_(report.totalMs)",
    tests: ['tests/selftest_resume_deadlock.test.js']
  },
  {
    id: 'st-s01-runs-dirty',
    why: '拆走 S01 嘅「只喺全新開跑時有意義」'
      + '——S02 已經生成咗 v0，所以 S01 三條斷言一定紅，'
      + '而嗰三條紅係自測機自己嘅問題，唔係系統嘅問題',
    file: 'src/SelfTestRunner.gs',
    find: '    if (scenario.requiresFreshQuarter) {',
    replace: '    if (false) {',
    tests: ['tests/selftest_resume_deadlock.test.js']
  },
  {
    id: 'st-fresh-by-flag',
    why: '查唔到季度狀態嗰陣當成「全新」'
      + '——噉就會喺一個唔知咩狀態嘅季度上面跑一個假設佢全新嘅情境',
    file: 'src/SelfTestRunner.gs',
    find: "        freshness = { fresh: false, reason: '查不到這一季的狀態：' + err.message };",
    replace: "        freshness = { fresh: true, reason: '' };",
    tests: ['tests/selftest_resume_deadlock.test.js']
  },
  {
    id: 'inv-na-counts-failed',
    why: '把「唔適用」算成失敗'
      + '——Stage 到 REQUESTS_APPLIED 之前每一個情境嘅 I08.step4 都會紅，'
      + '即係 S01 到 S08 全部一定紅，不論系統有冇問題。'
      + '紅色一多就冇人睇，而嗰個就係假警報',
    file: 'src/Invariants.gs',
    find: '        INVARIANT_STATUS.NOT_APPLICABLE, '
      + "'（這個狀態下不適用）', na, na));",
    replace: '        INVARIANT_STATUS.FAILED, '
      + "'（這個狀態下不適用）', na, na));",
    tests: ['tests/sendlog_columns.test.js']
  },
  {
    id: 'inv-na-hides-error',
    why: '把「有版本而其中一條路拋錯」都當成唔適用'
      + '——呢一組就變成「把紅色改成睇唔見」，比修之前更差',
    file: 'src/Invariants.gs',
    find: "          entry.where, INVARIANT_STATUS.ERROR, '兩條路算出同一個數', '算不出來',",
    replace: "          entry.where, INVARIANT_STATUS.NOT_APPLICABLE, "
      + "'兩條路算出同一個數', '算不出來',",
    tests: ['tests/sendlog_columns.test.js']
  },
  {
    id: 'inv-i04-always-full',
    why: '拆走 I04 嘅季度篩選，永遠掃全表'
      + '——自測機每個情境掃 10,920 行，15 個情境就係 16 萬行',
    file: 'src/Invariants.gs',
    find: '    if (only && qid !== only) return;',
    replace: '',
    tests: ['tests/sendlog_columns.test.js']
  },
  {
    id: 'sendlog-no-block',
    why: '轉寄生效而缺 `IntendedEmail` 都照寄'
      + '——SendLog 每一行嘅收件人都會係同一個轉寄地址，'
      + '查唔到邊個收到乜。第四十一輪 H 組要防嘅就係呢件事',
    file: 'src/Mailer.gs',
    find: '  throw new Error(buildThreePartMessage_(' + '\n'
      + "    '轉寄測試地址生效中（' + redirectTargets.join('、') + '），'",
    replace: '  log_(' + "'WARN', " + "'（已略過）'); return;" + '\n'
      + '  // eslint-disable-next-line no-unreachable' + '\n'
      + '  throw new Error(buildThreePartMessage_(' + '\n'
      + "    '轉寄測試地址生效中（' + redirectTargets.join('、') + '），'",
    tests: ['tests/sendlog_columns.test.js']
  },
  {
    id: 'sendlog-block-always',
    why: '轉寄冇生效都照擋'
      + '——把成個寄送流程綁死喺一個歷史遺留問題上。'
      + '轉寄冇生效嗰陣，兩個地址本來就一樣，查得返',
    file: 'src/Mailer.gs',
    find: '  if (redirectTargets.length === 0) {',
    replace: '  if (false) {',
    tests: ['tests/sendlog_columns.test.js']
  },
  {
    id: 'sendlog-unknown-ok',
    why: '讀唔到轉寄設定嗰陣當成「冇生效」'
      + '——「查不到」當成「冇事」，而估錯呢一邊嘅代價'
      + '係一批查唔返嘅寄送紀錄',
    file: 'src/Mailer.gs',
    find: "    redirectTargets = ['（讀不到轉寄設定：' + err.message + '）'];",
    replace: '    redirectTargets = [];',
    tests: ['tests/sendlog_columns.test.js']
  },
  {
    id: 'sendlog-backfill-fills',
    why: '補欄工具順手替既有行填值'
      + '——舊行到底寄咗去邊已經無從得知，猜一個上去就係造假紀錄。'
      + '而一份造假嘅寄送紀錄，比冇紀錄更差：'
      + '冇紀錄你知道自己唔知，假紀錄會令你以為自己知',
    file: 'src/MailRedirect.gs',
    find: '不會替任何一行填值',
    replace: '會替每一行填返個估計值',
    tests: ['tests/sendlog_columns.test.js']
  },
  {
    id: 'lint-quiet-about-gap',
    why: '把 lint 嗰句「掃唔到唔等於冇事」改返做中性免責聲明'
      + '——之前嗰一句讀落似免責聲明，而實際上嗰 19 張入面'
      + '真係有一張缺欄，而且缺咗嗰兩欄係特登為咗一件事而加嘅',
    file: 'tools/lint-schema-drift.js',
    find: "lines.push('⚠️ ⚠️ 上面嗰 ' + uncovered.length + "
      + "' 張，**唔係「查過冇事」，係「查唔到」。**');",
    replace: "lines.push('（以上僅供參考。）');",
    tests: ['tests/sendlog_columns.test.js']
  },
  {
    id: 'st-s03-no-unresolved',
    why: '拆走 S03 嗰條 `unresolvedCount === 0`'
      + '——冇咗佢，一個「最小改動」順手令系統整批擋住，'
      + '而報告上面 S03 仍然係綠。第五十輪就係噉，'
      + '後面七條情境連環倒，主流程一步都冇跑過',
    file: 'src/SelfTestRunner.gs',
    find: "  t.equal('而且 ' + want + ' 格全部認得出（unresolvedCount = 0）'",
    replace: "  if (false) t.equal('而且 ' + want + ' 格全部認得出（unresolvedCount = 0）'",
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-s10-runs-dirty',
    why: '令 S10 喺污染狀態下照樣硬跑'
      + '——第五十輪嗰次 S10 見到 S03 嘅殘留仍然硬跑，'
      + '而佢報嘅嘢同真正嘅問題無關',
    file: 'src/SelfTestRunner.gs',
    find: '  if (beforeUnsaved.unresolvedCount > 0 || beforeUnsaved.gridChangeCount > 0) {',
    replace: '  if (false) {',
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-s16-no-cleanup',
    why: '令 S16 唔收拾'
      + '——下一次「只重跑紅色情境」就會喺一個污染狀態下開始，'
      + '而嗰種紅同系統無關',
    file: 'src/SelfTestRunner.gs',
    find: '  selfTestWriteGridCell_(quarterId, versionNo, cell.serviceDate,' + '\n'
      + '    cell.postId, cell.slotIndex, originalName);',
    replace: '  // （突變：唔收拾）',
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-s04-two-reds',
    why: '拆走 S04 嗰個前置檢查'
      + '——`buildUnsavedSendPreview_()` 喺 `canSendUnsaved=false` 之下'
      + '回空預覽係**啱嘅**，一個根因報成兩條紅會令報告睇落比實際嚴重',
    file: 'src/SelfTestRunner.gs',
    find: '  if (s.canSendUnsaved !== true) {',
    replace: '  if (false) {',
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-s14-wrong-entry',
    why: '令 S14 用返 `apiGenerateDraftExecute()`'
      + '——嗰一支喺一個已經有版本嘅季度上面只會回 `{ok:false}`，'
      + '乜都唔做。而 S14 唔睇回傳值，繼續攞舊版本去驗',
    file: 'src/SelfTestRunner.gs',
    find: "    regenerated = selfTestCall_('S14', 'apiGenerateRoster'," + '\n'
      + '      function () { return apiGenerateRoster(quarterId); });',
    replace: "    regenerated = selfTestCall_('S14', 'apiGenerateDraftExecute'," + '\n'
      + '      function () { return apiGenerateDraftExecute(quarterId); });',
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-s14-no-version-check',
    why: '拆走「重新生成真係產生咗新版本」嗰條斷言'
      + '——一個真實入口靜靜噉冇做嘢，而測試照樣往下走，'
      + '正正就係呢個專案由第一輪殺到而家嗰種病',
    file: 'src/SelfTestRunner.gs',
    find: '  if (versionNo !== versionBefore + 1) {',
    replace: '  if (false) {',
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-s14-runs-late',
    why: '把 S14／S15 排返去最後'
      + '——`apiGenerateRoster()` 要 Stage=DRAFT，'
      + '跑到 S09 之後 Stage 係 OFFICIAL_SENT，嗰陣一定被擋',
    file: 'src/SelfTestRunner.gs',
    find: "    { id: 'S14', title: '特殊主日 SkipPostIDs 生效（要 Stage=DRAFT，所以排在這裏）',",
    replace: "    { id: 'SZZ', title: '（突變：排錯位）',",
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-s15-no-cleanup',
    why: '令 S15 唔收拾 S14 種落嗰一行'
      + '——下一次由頭跑，`SpecialSundays` 會累積一堆自測留低嘅行',
    file: 'src/SelfTestRunner.gs',
    find: "  const cleanup = selfTestDeactivateSpecialSunday_(quarterId + '-SELFTEST');",
    replace: "  const cleanup = { done: true, detail: '（突變：冇收拾）' };",
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-no-blocked',
    why: '拆走 `dependsOn` 嘅擋'
      + '——一個根因報成八條紅，而 Ivan 要逐條睇完先知邊幾條係雜訊',
    file: 'src/SelfTestRunner.gs',
    find: '    if (blockedBy.length > 0) {',
    replace: '    if (false) {',
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-blocked-not-counted',
    why: '報告摘要唔獨立數「被擋住」'
      + '——`BLOCKED` 唔等於通過。只數綠同紅嘅話，'
      + '一份「6 綠 1 紅」嘅報告睇落好似情況唔錯，'
      + '而實際上有幾條根本冇跑過',
    file: 'src/SelfTestRunner.gs',
    find: "    + blockedCount + ' 被擋住　'",
    replace: "    + ''",
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-rerun-skips-blocked',
    why: '「只重跑紅色情境」唔清走 `BLOCKED`'
      + '——修好上游之後，被擋住嗰幾條仍然唔會跑，'
      + '而嗰幾條先係整件事嘅重點',
    file: 'src/SelfTestRunner.gs',
    find: '        || status === SELFTEST_STATUS.BLOCKED',
    replace: '        || (false && status === SELFTEST_STATUS.BLOCKED)',
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-resume-ignores-state',
    why: '續跑嗰陣唔理上一次嘅結論'
      + '——一個「上一次紅、今次跳過」嘅上游就唔會擋到下游，'
      + '於是下游又會喺一個壞狀態下硬跑',
    file: 'src/SelfTestRunner.gs',
    find: '  Object.keys(state).forEach(function (id) { byId[id] = state[id]; });',
    replace: '',
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-duration-carry',
    why: '把秒數進位改返做舊寫法'
      + '——299.6 秒會印成「4 分 60 秒」。上一輪報告嘅原文',
    file: 'src/SelfTestRunner.gs',
    find: '  const totalSeconds = Math.max(0, Math.round((Number(ms) || 0) / 1000));' + '\n'
      + '  const minutes = Math.floor(totalSeconds / 60);' + '\n'
      + '  const seconds = totalSeconds - minutes * 60;',
    replace: '  const total = Math.max(0, Math.round(Number(ms) || 0) / 1000);' + '\n'
      + '  const minutes = Math.floor(total / 60);' + '\n'
      + '  const seconds = Math.round(total - minutes * 60);',
    tests: ['tests/selftest_mainflow.test.js']
  },
  {
    id: 'st-evidence-twice',
    why: '證據欄把「實際」抄多一次'
      + '——上一輪 S11 嘅「實際」同「證據」係同一段長文字，印咗兩次。'
      + '證據欄應該講呢個值由邊度嚟',
    file: 'src/SelfTestRunner.gs',
    find: "      if (c.evidence && c.evidence !== c.actual) lines.push('　　 證據：' + c.evidence);",
    replace: "      if (c.evidence) lines.push('　　 證據：' + c.evidence);",
    tests: ['tests/selftest_mainflow.test.js']
  },
  // ── 第五十二輪批次 A 組：造完版本冇更新公開連結 ──────────────
  {
    id: 'pub-web-skip',
    why: '「進階功能 ▸ 重新生成初稿」造完版本冇更新公開連結'
      + '——公開連結嘅畫面文案自己寫住「永遠指向最新嗰一版」，'
      + '而堂委開連結見到嘅係舊嗰一版，中間冇任何一個畫面提示過',
    file: 'src/WebApp.gs',
    find: '  const publish = tryPublishPublicRoster_(quarterId);',
    replace: '  const publish = { failed: false, message: \'\' };',
    tests: ['tests/generate_publishes_link.test.js']
  },
  {
    id: 'pub-menu-skip',
    why: '試算表選單嗰個入口造完版本冇更新公開連結'
      + '——舊入口仍然撳得到，而佢造出嚟嘅版本同 Web UI 造嘅一模一樣',
    file: 'src/Menu.gs',
    find: '      publish = tryPublishPublicRoster_(quarterId);',
    replace: '      publish = { failed: false, message: \'\' };',
    tests: ['tests/generate_publishes_link.test.js']
  },
  {
    id: 'pub-four-skip',
    why: '四階段流程步驟 1 造完版本冇更新公開連結',
    file: 'src/FourStageFlow.gs',
    find: '      publish = tryPublishPublicRoster_(quarterId);',
    replace: '      publish = { failed: false, message: \'\' };',
    tests: ['tests/generate_publishes_link.test.js']
  },
  {
    id: 'pub-fail-silent',
    why: '發佈失敗只寫 log，唔喺畫面講'
      + '——寫 log 等於冇人知：幹事會照樣同堂委講「連結已經更新」',
    file: 'src/WebAppSaveConfirm.gs',
    find: '  if (!publish || !publish.failed) {',
    replace: '  if (true) {',
    tests: ['tests/generate_publishes_link.test.js']
  },
  {
    id: 'pub-fail-nover',
    why: '發佈失敗淨係講「失敗」，唔講「收到連結嘅人而家見到邊一版」'
      + '——幹事唔知嚴唔嚴重',
    file: 'src/WebAppSaveConfirm.gs',
    find: "    + '　 收到連結的人現在看到的仍然是' + publishedVersion + '。" + String.fromCharCode(92) + "n'",
    replace: "    + ''",
    tests: ['tests/generate_publishes_link.test.js']
  },
  {
    id: 'pub-web-noflag',
    why: 'Web UI 嗰個入口唔把發佈失敗帶落回傳值'
      + '——Web UI 冇 `ui.alert()`，唔帶出去就完全冇人知',
    file: 'src/WebApp.gs',
    find: '    publishFailed: !!publish.failed,',
    replace: '    publishFailed: false,',
    tests: ['tests/generate_publishes_link.test.js']
  },

  // ── 第五十二輪批次 B 組：既有嘅不變量失敗污染下游 ────────────
  {
    id: 'inv-blame-all',
    why: '把「開跑之前就已經紅」嗰幾條都算落情境頭上'
      + '——一條既有嘅失敗令之後每一個情境都紅，'
      + '而每一個紅嘅情境又經 `dependsOn` 把下游標成 BLOCKED：'
      + '一個根因，13 條情境一條都跑唔到',
    file: 'src/SelfTestRunner.gs',
    find: '        if (knownFailing[id]) { carried.push(id); }'
      + ' else { caused.push(after.map[id]); }',
    replace: '        caused.push(after.map[id]);',
    tests: ['tests/selftest_invariant_attribution.test.js']
  },
  {
    id: 'inv-base-empty',
    why: '開跑唔影底相，當成「一條都冇紅」'
      + '——噉樣一條既有嘅失敗會被算落第一個情境頭上',
    file: 'src/SelfTestRunner.gs',
    find: '  const baseline = snapshotFailingInvariants_(quarterId);',
    replace: "  const baseline = { map: {}, error: '' };",
    tests: ['tests/selftest_invariant_attribution.test.js']
  },
  {
    id: 'inv-snap-throw',
    why: '影唔到底相就當成「一條都冇紅」'
      + '——影唔到唔可以當冇事，否則歸咎會靜靜噉錯',
    file: 'src/SelfTestRunner.gs',
    find: '    return { map: {}, error: err.message };',
    replace: "    return { map: {}, error: '' };",
    tests: ['tests/selftest_invariant_attribution.test.js']
  },
  {
    id: 'inv-carry-mute',
    why: '既有嘅失敗完全唔提'
      + '——唔算佢頭上係啱，但完全唔提就會令一條開跑就紅嘅不變量'
      + '靜靜噉喺成份報告度消失',
    file: 'src/SelfTestRunner.gs',
    find: '      if (carried.length > 0) {',
    replace: '      if (false) {',
    tests: ['tests/selftest_invariant_attribution.test.js']
  },
  {
    id: 'inv-top-mute',
    why: '報告開頭唔印「開跑就已經存在嘅不變量失敗」'
      + '——嗰幾條係先決條件，唔印嘅話下面每一條嘅綠同紅都冇得打折扣',
    file: 'src/SelfTestRunner.gs',
    find: "    lines.push('⚠️ 開始執行的時候已經存在的不變量失敗（'",
    replace: "    lines.push('（'",
    tests: ['tests/selftest_invariant_attribution.test.js']
  },
  {
    id: 'inv-snap-twice',
    why: '每個情境額外再影多一次事前相'
      + '——第五十輪批次嗰個時間預算問題會走回頭路：'
      + '不變量跑多一倍，13 條情境又會變成「未跑」',
    file: 'src/SelfTestRunner.gs',
    find: '      knownFailing = after.map;',
    replace: '      knownFailing = snapshotFailingInvariants_(quarterId).map;',
    tests: ['tests/selftest_invariant_attribution.test.js']
  },

  // ── 第五十二輪批次 C 組：亂行機冇睇回傳值 ────────────────────
  {
    id: 'mky-no-check',
    why: '亂行機叫完真實入口冇睇回傳值'
      + '——一個唔拋錯、但係靜靜噉乜都冇做嘅入口，'
      + '會令亂行機一路行到 50 步，然後交一份綠色報告',
    file: 'src/MonkeyRun.gs',
    find: '      monkeyCheckOutcome_(picked, result, facts, after)'
      + '.forEach(function (complaint) {',
    replace: '      [].forEach(function (complaint) {',
    tests: ['tests/monkey_checks_return_value.test.js']
  },
  {
    id: 'mky-ok-false',
    why: '`legal()` 話做得而系統回 `ok: false`，亂行機唔記低'
      + '——`legal()` 已經話咗做得，呢個拒絕同一個合法動作拋錯係同一級',
    file: 'src/MonkeyRun.gs',
    find: '  if (result && result.ok === false) {',
    replace: '  if (false) {',
    tests: ['tests/monkey_checks_return_value.test.js']
  },
  {
    id: 'mky-gen-flag',
    why: '「生成初稿」唔睇 `versionCreated`'
      + '——嗰一支喺已經有版本嗰陣回 `{ok:false, versionCreated:false}` 而唔拋錯',
    file: 'src/MonkeyRun.gs',
    find: '        if (result && result.versionCreated === false) {',
    replace: '        if (false) {',
    tests: ['tests/monkey_checks_return_value.test.js']
  },
  {
    id: 'mky-gen-ver',
    why: '「生成初稿」只信回傳值，唔核對版本號有冇真係加'
      + '——只信回傳值嘅話，一個講咗大話嘅入口永遠捉唔到',
    file: 'src/MonkeyRun.gs',
    find: '        if (!(after.latestVersionNo > before.latestVersionNo)) {',
    replace: '        if (false) {',
    tests: ['tests/monkey_checks_return_value.test.js']
  },
  {
    id: 'mky-pure-move',
    why: '純算／純讀嘅動作改咗嘢都當冇事'
      + '——一個自稱只係計算嘅入口改咗季度狀態，係一個真發現',
    file: 'src/MonkeyRun.gs',
    find: "  return moved.length === 0 ? ''",
    replace: "  return true ? ''",
    tests: ['tests/monkey_checks_return_value.test.js']
  },
  {
    id: 'mky-same-mute',
    why: '「看一次主畫面」算咗 `same` 但冇人睇'
      + '——呢個動作存在嘅唯一理由就係問「連續讀兩次會唔會唔同」，'
      + '而佢問完之後冇睇答案',
    file: 'src/MonkeyRun.gs',
    find: '        if (result && result.same === false) {',
    replace: '        if (false) {',
    tests: ['tests/monkey_checks_return_value.test.js']
  },
  {
    id: 'mky-expect-eat',
    why: '查證本身爆咗就靜靜噉當佢過'
      + '——靜靜噉當佢過就係呢一組要修嗰件事',
    file: 'src/MonkeyRun.gs',
    find: "      complaints.push('查不到這一步做過甚麼：' + err.message);",
    replace: '      complaints.length = complaints.length;',
    tests: ['tests/monkey_checks_return_value.test.js']
  },
  // ── 第五十三輪批次 A 組：S03 揀格嘅次序反咗 ───────────────────
  {
    id: 'pick-key-person',
    why: '違反嘅身分證包埋 `personId`'
      + '——包咗嘅話，一格本來就違反緊嘅嘢換咗個人就會被當成「新違反」，'
      + '於是嗰一格永遠揀唔到',
    file: 'src/SelfTestRunner.gs',
    find: "  return [v.ruleId, v.serviceDate, v.postId, v.slotIndex].join('|');",
    replace: "  return [v.ruleId, v.serviceDate, v.postId, v.slotIndex, v.personId].join('|');",
    tests: ['tests/selftest_violating_pick_key.test.js']
  },

  // ── 第五十三輪批次 C 組：唔好再撳 ─────────────────────────────
  {
    id: 'rep-no-count',
    why: '唔數「呢一條跑過幾次」'
      + '——呢個已經係第四次 Ivan 撳同一粒掣三次以上而報告一字不差，'
      + '而佢十月返嚟嗰陣係一個人，冇人喺旁邊幫佢數',
    file: 'src/SelfTestRunner.gs',
    find: '    const runCount = history.runCount + 1;',
    replace: '    const runCount = 1;',
    tests: ['tests/selftest_stop_pressing.test.js']
  },
  {
    id: 'rep-no-streak',
    why: '唔數「連續幾多次同一個結果」',
    file: 'src/SelfTestRunner.gs',
    find: '    const sameStreak = (history.fingerprint && history.fingerprint === fingerprint)'
      + '\n' + '      ? history.sameStreak + 1 : 1;',
    replace: '    const sameStreak = 1;',
    tests: ['tests/selftest_stop_pressing.test.js']
  },
  {
    id: 'rep-status-only',
    why: '指紋只睇狀態，唔睇證據'
      + '——一條由「A 斷言紅」變成「B 斷言紅」嘅情境係有進展，'
      + '噉樣會被數成「又係同一樣」而叫人停手',
    file: 'src/SelfTestRunner.gs',
    find: "  const parts = [String(outcome.status || '')];",
    replace: "  return String(outcome.status || '');" + '\n'
      + "  // eslint-disable-next-line no-unreachable" + '\n'
      + "  const parts = [String(outcome.status || '')];",
    tests: ['tests/selftest_stop_pressing.test.js']
  },
  {
    id: 'rep-line-mute',
    why: '逐條唔印「已經重跑 N 次」',
    file: 'src/SelfTestRunner.gs',
    find: '  if (!repeat || Number(repeat.sameStreak) < 2) return \'\';',
    replace: '  if (true) return \'\';',
    tests: ['tests/selftest_stop_pressing.test.js']
  },
  {
    id: 'rep-next-step',
    why: '最尾嗰句仍然叫佢撳「只重跑紅色情境」'
      + '——Ivan 就係照住嗰句撳咗三次',
    file: 'src/SelfTestRunner.gs',
    find: '    if (real.length > 0 && stuck.length === real.length) {',
    replace: '    if (false) {',
    tests: ['tests/selftest_stop_pressing.test.js']
  },
  {
    id: 'rep-no-history',
    why: '「只重跑紅色情境」之後唔讀返歷史'
      + '——嗰個入口會把紅嗰幾條由狀態表清走，'
      + '而嗰幾條正正就係要數次數嗰幾條',
    file: 'src/SelfTestRunner.gs',
    find: '    const persisted = readSelfTestState_();',
    replace: '    const persisted = {};',
    tests: ['tests/selftest_stop_pressing.test.js']
  },
  {
    id: 'rep-skip-summary',
    why: '`SKIPPED` 報成「0 條斷言失敗」'
      + '——嗰句睇落似通過，而佢根本冇跑過',
    file: 'src/SelfTestRunner.gs',
    find: '        : (outcome.status === SELFTEST_STATUS.SKIPPED ? \'跳過\'',
    replace: '        : (false ? \'跳過\'',
    tests: ['tests/selftest_stop_pressing.test.js']
  },

  // ── 第五十三輪批次 B 組：打字放行 ─────────────────────────────
  {
    id: 'rel-no-audit',
    why: '打字放行硬規則違反冇留低任何痕跡'
      + '——一個違反咗硬規則、由人手放行嘅版本，'
      + '事後冇任何方法分得出佢同一個乾淨版本嘅分別',
    file: 'src/WebAppSaveConfirm.gs',
    find: "  if (plan.violations.kept.length > 0) {\n    // ⚠️ 第六十七輪批次 AG 組：**機器可讀嘅放行紀錄一定要寫**",
    replace: "  if (false) {\n    // ⚠️ 第六十七輪批次 AG 組：**機器可讀嘅放行紀錄一定要寫**",
    tests: ['tests/selftest_release_scenario.test.js']
  },
  {
    id: 'rel-audit-always',
    why: '每一次儲存都寫一筆「放行」'
      + '——一部乜都記嘅機器同一部乜都唔記嘅機器一樣冇用：'
      + '每一版都有一筆嘅話，「放行」就唔再係一個訊號',
    file: 'src/WebAppSaveConfirm.gs',
    // 第六十七輪批次 AG 組：`if (plan.needsRelease) {` 之後而家先有一段註解＋機器可讀紀錄，
    // 所以錨點改用 `if` 嗰一行本身（檔內只有一處）。
    find: "  if (plan.violations.kept.length > 0) {\n    // ⚠️ 第六十七輪批次 AG 組：**機器可讀嘅放行紀錄一定要寫**",
    replace: "  if (true) {\n    // ⚠️ 第六十七輪批次 AG 組：**機器可讀嘅放行紀錄一定要寫**",
    tests: ['tests/selftest_release_scenario.test.js']
  },
  {
    id: 'rel-pick-any',
    why: '揀一格會多過一條違反嘅'
      + '——S17 就會分唔出係邊條規則攔住佢',
    file: 'src/SelfTestRunner.gs',
    find: '      if (added.length === 1 && added[0].severity === RULE_LEVELS.HARD',
    replace: '      if (added.length >= 1 && added[0].severity === RULE_LEVELS.HARD',
    tests: ['tests/selftest_release_scenario.test.js']
  },
  // ── 第五十四輪批次 A 組：寫三格、問一次、換走犯規嗰幾格 ───────
  {
    id: 'batch-take-any',
    why: '唔理 plan 講乜，一律收貨'
      + '——`needsRelease === false` 而且 `violations.real` 係空陣列'
      + '先係接受條件，而嗰一句就係攔住 S05 嗰道閘自己用嘅判斷',
    file: 'src/SelfTestRunner.gs',
    find: "    if (bad.length === 0 && plan.needsDecision !== true) {",
    replace: '    if (true) {',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-no-swap',
    why: '犯規嗰幾格唔改回原本嘅字'
      + '——留低就等於交一批一定會被攔嘅格畀 S05',
    file: 'src/SelfTestRunner.gs',
    find: '    bad.forEach(function (c) { revert(c, originalByKey); });' + '\n'
      + '    written = good;',
    replace: '    written = good;',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-drop-clean',
    why: '連乾淨嗰幾格都一齊改回'
      + '——噉就等於重頭嚟過，浪費咗嗰一次好貴嘅 plan',
    file: 'src/SelfTestRunner.gs',
    find: '    written = good;',
    replace: '    written.forEach(function (c) { revert(c, originalByKey); });' + '\n'
      + '    written = [];',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-no-cap',
    why: '搵格嗰個迴圈冇上限'
      + '——`apiSaveAndConfirmPlan()` 好貴，冇上限就會食光 4.5 分鐘預算，'
      + '退回「時間到、原地打轉」嗰個老問題',
    file: 'src/SelfTestRunner.gs',
    find: 'const SELFTEST_PLAN_SEARCH_ROUNDS = 4;',
    replace: 'const SELFTEST_PLAN_SEARCH_ROUNDS = 99;',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-same-day',
    why: '幾格落晒喺同一日'
      + '——同一日改幾格會順手撞到同週規則，又係另一種雜訊',
    file: 'src/SelfTestRunner.gs',
    find: '      if (usedDates[c.serviceDate]) continue;',
    replace: '      if (false) continue;',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-plan-eat',
    why: 'plan 拋錯就靜靜當佢揀唔到格'
      + '——靜靜過嘅話，後面每一條都會喺一個唔知咩狀態嘅季度上面跑',
    file: 'src/SelfTestRunner.gs',
    find: "      planError = 'apiSaveAndConfirmPlan() 拋錯：' + err.message;",
    replace: "      planError = '';",
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-blame-self',
    why: '違反明明唔喺我哋寫嗰幾格，都照當成「換格就得」'
      + '——嗰種情況係呢一版本身帶住違反，點換都改變唔到，'
      + '照換就係燒清四次好貴嘅 plan',
    file: 'src/SelfTestRunner.gs',
    find: '    if (foreign.length > 0) {',
    replace: '    if (false) {',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-elig-filter',
    why: '喺揀候選嗰陣就篩走「Eligibility 冇佢」嘅人'
      + '——嗰個就係自己再實作一次接受條件，而三輪紅嘅根源就係噉：'
      + '第五十一輪撞名字、第五十三輪撞 Eligibility、跟住撞 Roles',
    file: 'src/SelfTestRunner.gs',
    find: '    const chosen = eligibleHere.length > 0 ? eligibleHere[0] : fallback[0];',
    replace: '    const chosen = eligibleHere[0];',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-slow-drop',
    why: '把 `ANNOUNCE`／`DUTY_CC` **篩走**（唔係排後）'
      + '——排序係優化，篩走就係規則判斷。'
      + '一個只剩嗰兩個崗位嘅季度會變成一格都揀唔到',
    file: 'src/SelfTestRunner.gs',
    find: '      preferred: eligibleHere.length > 0' + '\n'
      + '        && SELFTEST_SLOW_POSTS.indexOf(postId) === -1',
    replace: '      preferred: eligibleHere.length > 0',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-key-coarse',
    why: '對格嗰個 key 唔夠細（唔分主日）'
      + '——一格犯規就會令**其餘每一格同崗位嘅**都被當成犯規，'
      + '於是乾淨嗰幾格都一齊被改回，白白燒咗一次好貴嘅 plan',
    file: 'src/SelfTestRunner.gs',
    find: "  return String(x.serviceDate) + '|' + String(x.postId) + '|' + String(x.slotIndex);",
    replace: "  return String(x.postId) + '|' + String(x.slotIndex);",
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-fake-confirm',
    why: '收唔到貨都標成 `confirmed`'
      + '——呼叫嗰邊會拎住一份過期嘅 plan 去斷言，'
      + '而嗰份 plan 唔係講緊而家格局',
    file: 'src/SelfTestRunner.gs',
    find: '    plan: lastPlan, planError: planError, preExisting: preExisting,' + '\n'
      + '    confirmed: false };',
    replace: '    plan: lastPlan, planError: planError, preExisting: preExisting,' + '\n'
      + '    confirmed: true };',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-s03-quiet',
    why: 'S03 唔把揀格嘅過程寫入報告'
      + '——一句「找到 2 格」冇人知佢試過乜、換過邊格、撞過邊條規則，'
      + '而嗰啲正正係下一輪要靠嘅資料',
    file: 'src/SelfTestRunner.gs',
    find: "  t.expect('（過程）' + describeAcceptedPickAttempts_(picked),\n    true, '（過程紀錄，不是斷言）',\n    'plan ' + picked.planCalls + ' 次',\n    '接受條件只有一條：needsDecision 不是 true 而且 violations.real 是空的。');\n\n  // ── plan 拋錯／被擋住 ⇒ **拋出去，令它報 ERROR 帶住原文** ────",
    replace: '  // ── plan 拋錯／被擋住 ⇒ **拋出去，令它報 ERROR 帶住原文** ────',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-s03-eat',
    why: 'S03 見到 plan 拋錯都照跑落去'
      + '——一個真實入口靜靜噉冇做事而測試照樣往下走，'
      + '就係呢個專案由第一輪殺到而家嗰種病',
    file: 'src/SelfTestRunner.gs',
    find: "  if (picked.planError) throw new Error('S03 選格時：' + picked.planError);",
    replace: '  if (false) throw new Error(picked.planError);',
    tests: ['tests/selftest_batch_pick.test.js']
  },
  {
    id: 'batch-s03-red',
    why: '湊唔夠格就報紅（唔係跳過）'
      + '——紅會經 `dependsOn` 把 S04–S13 標成 `BLOCKED`，'
      + '而嗰九條先係呢部機器存在嘅理由',
    file: 'src/SelfTestRunner.gs',
    find: "    return t.skip('（跳過）試了 ' + picked.planCalls" + '\n'
      + "      + ' 次都湊不到一格「改了不會被攔」的。'",
    replace: "    return t.result('（不跳過，報紅）') || t.skip('（跳過）試了 '"
      + " + picked.planCalls" + '\n'
      + "      + ' 次都湊不到一格「改了不會被攔」的。'",
    tests: ['tests/selftest_batch_pick.test.js']
  },

  // ── 第五十四輪批次 B 組：被擋住之後次數唔可以歸零 ─────────────
  {
    id: 'rep-blocked-zero',
    why: '被上游擋住之後，重跑次數歸零'
      + '——S05 嘅實況正正就係噉：S03 紅咗、S05 被標 `BLOCKED`，'
      + '於是佢每一次都由零數起，「連續兩次」永遠數唔到，'
      + '而「⛔ 唔好再撳」嗰一句永遠出唔到',
    file: 'src/SelfTestRunner.gs',
    find: '      }, blockedHistory);' + '\n'
      + '      outcome.repeat = {',
    replace: '      });' + '\n'
      + '      outcome.repeat = {',
    tests: ['tests/selftest_stop_pressing.test.js']
  },
  // ── 第五十五輪批次 A 組：造版本嘅路有六條，發佈漏咗兩條 ────────
  {
    id: 'pub-apply-req',
    why: '套用修改申報造完版本冇發佈'
      + '——實測 I09：v3 係步驟 3 造嘅，而 PublicLinks 仍然停喺 v2，'
      + '收到連結嘅人開連結見到嘅係舊版',
    file: 'src/RequestsApply.gs',
    find: '  const publish = tryPublishPublicRoster_(plan.quarterId);',
    replace: '  const publish = { failed: false, message: \'\' };',
    tests: ['tests/every_version_publishes.test.js']
  },
  {
    id: 'pub-apply-dec',
    why: '微調 ▸ 套用決定造完版本冇發佈'
      + '——呢一條由「某支函式嘅 caller」數起嗰陣完全見唔到，'
      + '要由「邊個會喺 RosterVersions 加行」數起先數得到',
    file: 'src/FineTune.gs',
    find: '  const publish = tryPublishPublicRoster_(quarterId);',
    replace: '  const publish = { failed: false, message: \'\' };',
    tests: ['tests/every_version_publishes.test.js']
  },
  {
    id: 'pub-skip-blind',
    why: '查唔到公開連結而家係邊一版就當成「已經發咗」'
      + '——當成已經發咗嘅話，收到連結嘅人會一直見住舊版，'
      + '而冇任何一個畫面提示過。呢個係最差嗰種錯',
    file: 'src/WebAppSaveConfirm.gs',
    find: '  } catch (err) {' + '\n'
      + '    // 查唔到 ⇒ 照發。' + '\n'
      + "    log_('WARN', '查不到公開連結目前是哪一版，照樣發佈一次：' + err.message);"
      + '\n' + '  }',
    replace: '  } catch (err) {' + '\n'
      + "    return { failed: false, message: '', skipped: true };" + '\n'
      + '  }',
    tests: ['tests/every_version_publishes.test.js']
  },
  {
    id: 'pub-skip-always',
    why: '一律當成「已經發咗」，永遠唔發'
      + '——一部乜都唔發嘅機器同冇呢個功能一樣',
    file: 'src/WebAppSaveConfirm.gs',
    // 第六十三輪批次 A 組：「最新」改由 `evaluatePublicLinkFreshness_()` 判斷
    find: '  return f.latestVersionNo >= 0 && f.rowExists && !f.stale;',
    replace: '  return true;',
    tests: ['tests/every_version_publishes.test.js']
  },
  {
    id: 'pub-skip-never',
    why: '拆走「已經係最新就唔使再發」嗰一道'
      + '——最常撳嗰粒掣（儲存並確認，有申報嗰條路）會發佈兩次，'
      + '而發佈要開／寫一個外部試算表，唔係平嘢',
    file: 'src/WebAppSaveConfirm.gs',
    find: '    if (publicLinkAlreadyAtLatest_(quarterId)) {',
    replace: '    if (false) {',
    tests: ['tests/every_version_publishes.test.js']
  },
  {
    id: 'pub-retry-skips',
    why: '幹事撳「重試發佈」嗰粒都經埋「已經係最新就唔使再發」'
      + '——一個「發佈失敗但版本號啱」嘅情況就永遠重試唔到',
    file: 'src/WebAppGuards.gs',
    find: 'return publishPublicRoster_(quarterId); });' + '\n'
      + '    const state = readPublicLinkState_(quarterId);',
    replace: 'return tryPublishPublicRoster_(quarterId); });' + '\n'
      + '    const state = readPublicLinkState_(quarterId);',
    tests: ['tests/every_version_publishes.test.js']
  },

  // ── 第五十五輪批次 B 組：S07 寫申報用咗 PostID ─────────────────
  {
    id: 's07-post-id',
    why: 'S07 寫申報嗰陣崗位欄填 PostID'
      + '——張表收嘅係中文名稱，三筆會全部跌落 needsInput，'
      + '而「套用申報」呢條路一格都冇真正走過（第五十四輪就係噉）',
    file: 'src/SelfTestRunner.gs',
    find: '    put(R.POST_NAME, postNameById[c.postId]);',
    replace: '    put(R.POST_NAME, c.postId);',
    tests: ['tests/selftest_request_rows.test.js']
  },
  {
    id: 's07-no-name-ok',
    why: '揀埋啲喺 Posts 冇中文名嘅崗位'
      + '——嗰啲申報唔到，揀咗就一定跌落 needsInput',
    file: 'src/SelfTestRunner.gs',
    find: '    if (!postNameById[c.postId]) return;',
    replace: '    if (false) return;',
    tests: ['tests/selftest_request_rows.test.js']
  },
  {
    id: 's07-applied-zero',
    why: '拆走 `appliedCount >= 1` 嗰條'
      + '——冇咗佢，一次「三筆全部跌落 needsInput」嘅執行照樣綠，'
      + '而「套用申報」由頭到尾一格都冇走過',
    file: 'src/SelfTestRunner.gs',
    find: "  t.expect('至少有 1 筆真的套用了（appliedCount ≥ 1）'",
    replace: "  if (false) t.expect('至少有 1 筆真的套用了（appliedCount ≥ 1）'",
    tests: ['tests/selftest_request_rows.test.js']
  },
  {
    id: 's07-same-day',
    why: '三筆申報落晒喺同一日'
      + '——同一日抽三個崗位會令替補人選重疊，一次過走三筆嘅成功率低好多',
    file: 'src/SelfTestRunner.gs',
    find: '    if (usedDates[c.serviceDate]) return;' + '\n'
      + '    usedDates[c.serviceDate] = true;',
    replace: '    if (false) return;' + '\n'
      + '    usedDates[c.serviceDate] = true;',
    tests: ['tests/selftest_request_rows.test.js']
  },
  {
    id: 's07-record-red',
    why: '把「Stage advanced／appliedCount」嗰條記錄變成真斷言'
      + '——A3 嗰個決策點未覆之前唔應該判斷佢嘅對錯，'
      + '判斷咗就係代 Ivan 拍板',
    file: 'src/SelfTestRunner.gs',
    find: "  t.expect('（記錄，不是斷言）Stage advanced=' + applied.advanced" + '\n'
      + "    + '，而 appliedCount=' + applied.appliedCount," + '\n'
      + '    true,',
    replace: "  t.expect('（記錄，不是斷言）Stage advanced=' + applied.advanced" + '\n'
      + "    + '，而 appliedCount=' + applied.appliedCount," + '\n'
      + '    Number(applied.appliedCount) > 0,',
    tests: ['tests/selftest_request_rows.test.js']
  },

  // ── 第五十五輪批次 C 組：回退預覽 ─────────────────────────────
  {
    id: 'rb-no-warning',
    why: '`apiRollbackPlan()` 唔再帶嗰段「不要用試算表版本記錄還原」'
      + '——冇警告嘅回退，幹事會當成「睇一睇」噉撳落去',
    file: 'src/WebAppRollback.gs',
    find: '    outdatedPersonCount: outdatedPersonCount,' + '\n'
      + '    sheetsHistoryWarning: ROLLBACK_SHEETS_HISTORY_WARNING',
    replace: '    outdatedPersonCount: outdatedPersonCount,' + '\n'
      + "    sheetsHistoryWarning: ''",
    tests: ['tests/rollback_preview_replay.test.js']
  },
  {
    id: 'rb-ui-drop-warn',
    why: '前端唔再畫嗰段警告'
      + '——API 有嗰個欄位，同幹事真係見到，係兩件事',
    file: 'src/ui/ScriptRollback.html',
    find: '    nodes.push(buildSheetsHistoryWarning(plan.sheetsHistoryWarning));',
    replace: '    // nodes.push(buildSheetsHistoryWarning(plan.sheetsHistoryWarning));',
    tests: ['tests/rollback_preview_replay.test.js']
  },
  {
    id: 'rb-no-typing',
    why: '回退唔使打字確認'
      + '——回退會蓋走現況，撳一下就做嘅話，'
      + '幹事會當成「睇一睇」噉撳落去',
    file: 'src/ui/ScriptRollback.html',
    // 第六十三輪批次 T 組第 3 點喺中間加咗 typingHint（同註解）
    find: '      requireTyping: true,' + '\n'
      + '      // ⚠️ 第六十三輪批次 T 組第 3 點：**回退唔係不可逆。**',
    replace: '      requireTyping: false,' + '\n'
      + '      // ⚠️ 第六十三輪批次 T 組第 3 點：**回退唔係不可逆。**',
    tests: ['tests/rollback_preview_replay.test.js']
  },
  {
    id: 'rb-check-fail-hid',
    why: '規則檢查查唔到嗰陣扮「冇問題」'
      + '——「檢查過，冇問題」同「檢查唔到」係兩件事，'
      + '而後者被顯示成前者係最難察覺嗰種錯',
    file: 'src/ui/ScriptRollback.html',
    find: '      plan.violationCheckFailed' + '\n'
      + '        ? make(',
    replace: '      false' + '\n'
      + '        ? make(',
    tests: ['tests/rollback_preview_replay.test.js']
  },
  // ── 第五十六輪批次 A 組：`appliedCount = 0` 唔造版本 ──────────
  {
    id: 'zero-apply-makes-ver',
    why: '一筆都套用唔到都照造版本'
      + '——造出嚟嗰個同上一版逐格一樣，回退預覽出「0 格改動」，'
      + '版本號白白通脹',
    file: 'src/RequestsApply.gs',
    find: '  if (wroteNothing) {',
    replace: '  if (false) {',
    tests: ['tests/zero_apply_no_version.test.js']
  },
  {
    id: 'zero-apply-only-count',
    why: '「冇任何格被寫」只睇 `appliedCount`'
      + '——幹事喺 grid 親手改過嗰幾格要跟住新版本入 version of record，'
      + '唔造版本嘅話就會蒸發咗',
    file: 'src/RequestsApply.gs',
    find: '  const wroteNothing = appliedCount === 0' + '\n'
      + "    && (plan.manualChanges || []).length === 0",
    replace: '  const wroteNothing = appliedCount === 0' + '\n'
      + '    && true',
    tests: ['tests/zero_apply_no_version.test.js']
  },
  {
    id: 'zero-apply-eat-outcome',
    why: '零套用嗰條路唔寫返 outcomes'
      + '——同一批申報下次會再被當成「未處理」，'
      + '而幹事會見到同一批嘢彈返出嚟',
    file: 'src/RequestsApply.gs',
    find: '  if (wroteNothing) {' + '\n'
      + '    writeRequestOutcomes_(outcomes, plan.quarterId);',
    replace: '  if (wroteNothing) {',
    tests: ['tests/zero_apply_no_version.test.js']
  },
  {
    id: 'zero-apply-fake-ver',
    why: '零套用嗰條路回一個幻想出嚟嘅新版本號'
      + '——呼叫端會攞住佢去讀一張唔存在嘅表',
    file: 'src/RequestsApply.gs',
    find: '      versionNo: plan.baseVersionNo,' + '\n'
      + '      baseVersionNo: plan.baseVersionNo,',
    replace: '      versionNo: newVersionNo,' + '\n'
      + '      baseVersionNo: plan.baseVersionNo,',
    tests: ['tests/zero_apply_no_version.test.js']
  },

  // ── 第五十六輪批次 B1 組：清理唔可以食時間預算 ────────────────
  {
    id: 'clock-before-reset',
    why: '起錶排喺清理之前'
      + '——清 546 行派工要幾分鐘，預算被食光，'
      + '重設完即刻停、17 個情境全部「未跑」，而報告寫「用了 2 秒」。'
      + 'Ivan 見過至少兩次，每次都以為部機器壞咗',
    file: 'src/SelfTestRunner.gs',
    find: '  const resetMs = new Date().getTime() - machineStartedAt;' + '\n'
      + '  selfTestStartedAt_ = new Date().getTime();',
    replace: '  const resetMs = new Date().getTime() - machineStartedAt;',
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  {
    id: 'clock-sum-drift',
    why: '總數另外量一次，唔係由三段砌返出嚟'
      + '——兩個數會唔對，而幹事會問邊個先啱',
    file: 'src/SelfTestRunner.gs',
    find: '  const totalMs = resetMs + scenarioMs + invariantMs;',
    replace: '  const totalMs = loopMs;',
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  {
    id: 'clock-no-reset-seg',
    why: '報告嗰行唔印「清理」嗰一段'
      + '——時間去咗邊完全睇唔到，而清理正正就係食得最多嗰一段',
    file: 'src/SelfTestRunner.gs',
    find: "      + '（清理 ' + describeSelfTestDuration_(report.resetMs || 0)",
    replace: "      + '（",
    tests: ['tests/selftest_reset_and_clock.test.js']
  },

  // ── 第五十六輪批次 B2 組：尾句唔好估 ──────────────────────────
  {
    id: 'nextstep-guess',
    why: '尾句只印「撳只重新執行紅色情境」一句'
      + '——部機器睇唔到使用者有冇 clasp push 過，'
      + '估唔到就唔好扮估到。指示錯咗兩次，Ivan 照住撳，白撳',
    file: 'src/SelfTestRunner.gs',
    find: "      lines.push('・你改過程式碼（有 clasp push 過）'" + '\n'
      + "        + ' ⇒ 按「⚠️ 執行自測」從頭執行');",
    replace: '      // （拆走咗）',
    tests: ['tests/selftest_reset_and_clock.test.js']
  },

  // ── 第五十六輪批次 B3／C 組：自測機自己收身 ──────────────────
  {
    id: 'reset-keeps-junk',
    why: '重設嗰陣唔清走自測機自己種落去嘅殘留'
      + '——每次全新跑 append 多一行 -SELFTEST，'
      + '實測已經積咗 3 行，生成嗰陣出「2／3 個特殊主日未確認」',
    file: 'src/SelfTestRunner.gs',
    find: '      const extra = selfTestResetOwnSheets_(quarterId);',
    replace: '      const extra = { specialSundayRowsDeleted: 0, payloadRowsDeleted: 0 };',
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  {
    id: 'reset-delete-any-quarter',
    why: '刪 SpecialSundays 嗰陣唔對季度'
      + '——一行喺**第二個季度**嘅 -SELFTEST 都會被刪走。'
      + '呢個係刪資料嘅動作，寧可漏刪都唔可以錯刪',
    file: 'src/SelfTestRunner.gs',
    find: '    if (rowQuarter !== quarterId) return;',
    replace: '    if (false) return;',
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  {
    id: 'reset-delete-any-id',
    why: '刪 SpecialSundays 嗰陣唔對 `-SELFTEST`'
      + '——沙盒季度入面**每一行**特殊主日都會被刪走，'
      + '包括幹事自己加落去嘅真資料',
    file: 'src/SelfTestRunner.gs',
    find: "    if (specialId.slice(-9) !== '-SELFTEST') return;",
    replace: '    if (false) return;',
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  {
    id: 'reset-delete-topdown',
    why: '由上而下刪行'
      + '——刪完一行之後下面每一行都會向上移一格，'
      + '而之後嗰幾個行號就全部錯晒：會刪錯行',
    // 第六十五輪批次 AA 組：逐行刪改成共用 deleteSheetRowsInRuns_()（Utils.gs），
    // 「由下而上」嗰個迴圈搬咗去嗰度——突變跟住搬，仍然用自測重設嗰支測試驗
    file: 'src/Utils.gs',
    find: '  for (let i = runs.length - 1; i >= 0; i--) {',
    replace: '  for (let i = 0; i < runs.length; i++) {',
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  {
    id: 'payload-clear-no-trace',
    why: '清 payloads 之前唔留低摘要'
      + '——清咗就冇得追返，而「上一次到底叫過幾多個 API」'
      + '係一條事後會想知嘅資料',
    file: 'src/SelfTestRunner.gs',
    find: '    writeAuditLog_({\n'
      + "      action: '清除上一次自測的回傳值紀錄',",
    replace: '    const unusedSummary = ({\n'
      + "      action: '',",
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  {
    id: 'payload-trim-newest',
    why: '剪 payloads 嗰陣由最新嗰邊剪起'
      + '——剪走嘅正正係今次跑嗰批，而下一輪要靠嗰批原文',
    file: 'src/SelfTestRunner.gs',
    find: '  sheet.deleteRows(2, rowCount - SELFTEST_PAYLOAD_MAX_ROWS);',
    replace: '  sheet.deleteRows(SELFTEST_PAYLOAD_MAX_ROWS + 2,' + '\n'
      + '    rowCount - SELFTEST_PAYLOAD_MAX_ROWS);',
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  {
    id: 'reset-own-throws',
    why: '收身嗰步拋錯就令成次自測跑唔到'
      + '——清理係收身動作，唔應該擋住 17 條情境',
    file: 'src/SelfTestRunner.gs',
    find: "    log_('WARN', '清不走自測用的特殊主日：' + err.message);",
    replace: '    throw err;',
    tests: ['tests/selftest_reset_and_clock.test.js']
  },
  // ── 第五十七輪批次：讀緊一個 API 根本冇嘅欄位 ──────
  {
    id: 's07-plan-results',
    why: 'S07 讀回 `apiStep3Plan().results`'
      + '——嗰支 API 根本冇那個欄位（`results` 係內部嘅，'
      + '`mapPendingPlanForClient_()` 把佢拆成 applyList／confirmList／'
      + 'needsInputList 先至交出嘅）。數永遠係 0，'
      + '而系統其實完全正確',
    file: 'src/SelfTestRunner.gs',
    find: '  const applyList = plan.applyList || [];',
    replace: '  const applyList = plan.results || [];',
    tests: ['tests/selftest_reads_real_api_fields.test.js']
  },
  {
    id: 's07-plan-no-mode',
    why: 'S07 不先驗 `mode === HAS_PENDING`'
      + '——其餘 mode 之下那三個陣列根本唔會出現嗺回傳入面，'
      + '驗幾多都係嗺度數一個 undefined',
    file: 'src/SelfTestRunner.gs',
    find: "  t.equal('步驟 3 看到有待處理的申報（mode = HAS_PENDING）'",
    replace: "  if (false) t.equal('步驟 3 看到有待處理的申報（mode = HAS_PENDING）'",
    tests: ['tests/selftest_reads_real_api_fields.test.js']
  },
  {
    id: 's07-total-not-apply',
    why: 'S07 驗「三個陣列加埋夠數」而唔係驗 `applyList`'
      + '——一筆跌落 needsInput 嘅話總數照樣夠，'
      + '而問題要等到下面 `appliedCount` 先爆，'
      + '嗰陣就分唔出係「寫錯格式」定係「套用邏輯壞咗」',
    file: 'src/SelfTestRunner.gs',
    find: '    applyList.length >= want,',
    replace: '    applyList.length + (plan.confirmList || []).length'
      + ' + needsInputList.length >= want,',
    tests: ['tests/selftest_reads_real_api_fields.test.js']
  },
  {
    id: 's10-changed-list',
    why: 'S10 讀回 `apiStep5Plan().changedList`'
      + '——嗰支 API 回嘅係 `changed`。'
      + '讀錯咗嘅話：「名單裡面沒有我沒有碰過的人」'
      + '嗺空陣列之下**永遠綠**（假綠），'
      + '而「真的有人被算進去」**永遠紅**',
    file: 'src/SelfTestRunner.gs',
    find: '  const changedIds = (plan.changed || []).map(function (c) { return c.personId; });',
    replace: '  const changedIds = (plan.changedList || []).map(function (c) { return c.personId; });',
    tests: ['tests/selftest_reads_real_api_fields.test.js']
  },
  // ── 第五十八輪批次：S08 未做完唔可以報綠 ──────
  {
    id: 'inc-settled',
    why: '把 `INCOMPLETE` 加落 `settled` 清單'
      + '——續跑會永遠跳過 S08，PDF 永遠補唔齊，'
      + 'S09 永遠被擋。即係第五十輪嗰種死鎖翻生',
    file: 'src/SelfTestRunner.gs',
    find: '      || previous.status === SELFTEST_STATUS.SKIPPED);',
    replace: '      || previous.status === SELFTEST_STATUS.SKIPPED\n'
      + '      || previous.status === SELFTEST_STATUS.INCOMPLETE);',
    tests: ['tests/selftest_incomplete_status.test.js']
  },
  {
    id: 'inc-s08-accepts',
    why: 'S08 又接受「未做完」為合格'
      + '——做咗 7 份就報綠收工，而 S09 會 ERROR：'
      + '「缺個人 PDF 的人數是 51 / 58（87.9%）」',
    file: 'src/SelfTestRunner.gs',
    find: "  if (!(done && done.done === true)) {",
    replace: '  if (false) {',
    tests: ['tests/selftest_incomplete_status.test.js']
  },
  {
    id: 'inc-s08-cap',
    why: '把 `rounds` 硬上限加回'
      + '——58 份分批做，20 批唔一定夠',
    file: 'src/SelfTestRunner.gs',
    find: '  while (true) {',
    replace: '  while (rounds < 20) {',
    tests: ['tests/selftest_incomplete_status.test.js']
  },
  {
    id: 'inc-s08-stall',
    why: '拆走「一批都冇前進就停手」道門'
      + '——一個永遠唔 done 又永遠唔前進嘅批次入口'
      + '會食光成個時間預算，然後報 INCOMPLETE，'
      + '而下一次續跑一樣。嗬個係死循環，唔係進度',
    file: 'src/SelfTestRunner.gs',
    find: '    if (nowCount <= lastCount) { stalledAt = nowCount; break; }',
    replace: '    if (false) { stalledAt = nowCount; break; }',
    tests: ['tests/selftest_incomplete_status.test.js']
  },
  {
    id: 'inc-block-skip',
    why: '上游 `INCOMPLETE` 唔擋住下游'
      + '——S09 會嗺一個 PDF 未產齊嘅現場下硬跑，'
      + '然後把一個啱嘅攛截記成佢自己嘅紅',
    file: 'src/SelfTestRunner.gs',
    find: '        || r.status === SELFTEST_STATUS.INCOMPLETE);',
    replace: '        || false);',
    tests: ['tests/selftest_incomplete_status.test.js']
  },
  {
    id: 'inc-block-same-note',
    why: '上游未做完同上游紅咗用同一句註記'
      + '——講成「修好上游」嘅話，Ivan 會去搵一個'
      + '唔存在嘅 bug，而佢真正要做嘅只係再搳一次續跑',
    file: 'src/SelfTestRunner.gs',
    find: '        note: incompleteUp.length > 0',
    replace: '        note: false',
    tests: ['tests/selftest_incomplete_status.test.js']
  },
  {
    id: 'inc-not-cleared',
    why: '「只重跑紅色情境」唔清走 `INCOMPLETE`'
      + '——修完碼之後佢唔會重跑，'
      + '而佢正正就係要接住做嗰條',
    file: 'src/SelfTestRunner.gs',
    find: '        || status === SELFTEST_STATUS.INCOMPLETE) {',
    replace: '        || false) {',
    tests: ['tests/selftest_incomplete_status.test.js']
  },
  {
    id: 'inc-summary-hides',
    why: '摘要行唔數「未完成」'
      + '——一份「2 綠 0 紅」嘅報告睇落情況良好，'
      + '而實際上有一條未做完、一條被佢擋住',
    file: 'src/SelfTestRunner.gs',
    find: "    + incompleteCount + ' 未完成　'",
    replace: "    + ''",
    tests: ['tests/selftest_incomplete_status.test.js']
  },
  {
    id: 'inc-nextstep-gone',
    why: '尾句唔印「還有 N 條未做完」'
      + '——Ivan 會照住後面嘸句搳「只重跑紅色情境」，'
      + '而嗰粒會把 INCOMPLETE 清走再由頭產一次 58 份',
    file: 'src/SelfTestRunner.gs',
    find: '  if (incompleteCount > 0) {',
    replace: '  if (false) {',
    tests: ['tests/selftest_incomplete_status.test.js']
  },
  // ── 第五十九輪批次：自測機把自己鎖死嗺門外 ────
  {
    id: 'gate-locks-self-out',
    why: '沙盒季度到咗 OFFICIAL_SENT 就拒絕跑'
      + '——S09 做嘅事**就係**把季度推到嗰度，'
      + '於是 S11／S12／S13／S16／S17 五條永遠跑唔到',
    file: 'src/SelfTestRunner.gs',
    find: '    if (upper !== sandboxId) {',
    replace: '    if (true) {',
    tests: ['tests/selftest_gate_official_sent.test.js']
  },
  {
    id: 'gate-lets-real-through',
    why: '不再數 SendLog 裏面有冇真信'
      + '——兩個呼叫端都係傳沙盒季度 ID 入嘅，'
      + '所以「係唔係沙盒季度」單獨用嘅話係一句恆真句。'
      + '拆走嗰條，一個 `SELFTEST_QUARTER_ID` 填錯成真季度嘅'
      + '情況就會被放行，而自測機開跑第一件事就係清乾淨',
    file: 'src/SelfTestRunner.gs',
    find: '    } else if (realSends !== 0) {',
    replace: '    } else if (false) {',
    tests: ['tests/selftest_gate_official_sent.test.js']
  },
  {
    id: 'gate-unreadable-ok',
    why: '讀唔到 SendLog 就當成「冇寄過信」'
      + '——「查不到」同「查到係 0」係兩件事，'
      + '而估錯嗰邊嘅代價係一個真季度被清乾淨',
    file: 'src/SelfTestRunner.gs',
    find: "      + ' 有沒有真的寄過信：' + err.message);\n    return -1;",
    replace: "      + ' 有沒有真的寄過信：' + err.message);\n    return 0;",
    tests: ['tests/selftest_gate_official_sent.test.js']
  },
  {
    id: 'gate-counts-dryrun',
    why: '數 SendLog 嗰陣連 `DRY_RUN` 都數入去'
      + '——嗰部機器一定嗺 DRY_RUN 之下跑，'
      + '數埋嘅話沙盒季度永遠被攛住',
    file: 'src/SelfTestRunner.gs',
    find: "        && String(row[C.STATUS] || '').trim().toUpperCase() === MAIL_STATUS.SENT;",
    replace: '        && true;',
    tests: ['tests/selftest_gate_official_sent.test.js']
  },
  {
    id: 'gate-counts-all-quarters',
    why: '數 SendLog 嗰陣唔分季度'
      + '——第二季寄過信就會連沙盒季度一齊攛住',
    file: 'src/SelfTestRunner.gs',
    find: "      return String(row[C.QUARTER_ID] || '').trim().toUpperCase() === upper",
    replace: '      return true',
    tests: ['tests/selftest_gate_official_sent.test.js']
  },
  {
    id: 'gate-a3-line-gone',
    why: '報告開頭唔講「Stage=OFFICIAL_SENT（S09 造成，正常）」'
      + '——下次見到嗰個 Stage 又會以為部機器壞咗',
    file: 'src/SelfTestRunner.gs',
    find: '  if (report.stageAtStart === QUARTER_STAGE.OFFICIAL_SENT) {',
    replace: '  if (false) {',
    tests: ['tests/selftest_gate_official_sent.test.js']
  },
  // ── 第六十輪批次：亂行機喺沙盒度原地打轉 ──────────────────────
  {
    id: 'mky-writes-garbage',
    why: '「改 grid」寫返「亂行N」'
      + '——一個系統認唔出嘅名，寫咗之後儲存整批拒絕、寄出封鎖、'
      + '套用申報行唔到，於是每一步只剩「改 grid」合法，'
      + '亂行機一直寫更多，永遠出唔到個坑'
      + '（第五十四輪 S03 嗰個修正冇套到亂行機）',
    file: 'src/MonkeyRun.gs',
    find: '        const picked = selfTestPickAcceptedCells_(\n'
      + '          quarterId, versionNo, howMany, MONKEY_SCENARIO_ID);',
    replace: '        const picked = { cells: [], planCalls: 0 };\n'
      + '        selfTestPickCells_(quarterId, versionNo, howMany)\n'
      + '          .forEach(function (c, i) {\n'
      + '            selfTestWriteGridCell_(quarterId, versionNo, c.serviceDate,\n'
      + "              c.postId, c.slotIndex, '亂行' + (i + 1));\n"
      + '          });',
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-grid-unresolved-mute',
    why: '寫完之後仲有認唔出嘅名，「改 grid」唔出聲'
      + '——正正就係今輪嗰個坑：報告一句都冇講，'
      + '而部機器已經行緊 50 步無效動作',
    file: 'src/MonkeyRun.gs',
    find: '        if (Number(after.unresolvedCount || 0) > 0) {',
    replace: '        if (false) {',
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-facts-unres-zero',
    why: '`monkeyReadFacts_()` 寫死 `unresolvedCount: 0`'
      + '——上面嗰條斷言就永遠唔會 fire，'
      + '而一條永遠 true 嘅斷言同冇斷言係同一件事',
    file: 'src/MonkeyRun.gs',
    find: '    unresolvedCount: (state.unsaved || {}).unresolvedCount || 0,',
    replace: '    unresolvedCount: 0,',
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-no-spin-guard',
    why: '拆走防打轉閘'
      + '——亂行機嘅本質就係會撞到冇人諗過嘅狀態，'
      + '佢一定要有自己爬得出嚟嘅能力，否則每撞一個新坑都要人手救',
    file: 'src/MonkeyRun.gs',
    find: '    if (sameFingerprintRun >= MONKEY_SPIN_LIMIT) {',
    replace: '    if (false) {',
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-spin-silent',
    why: '偵測到打轉之後靜靜停低，唔記成失敗'
      + '——一份「跑咗 5 步、0 項失敗」嘅報告睇落好似冇事',
    file: 'src/MonkeyRun.gs',
    find: "      failures.push({\n"
      + "        step: absStep, kind: '偵測到原地打轉，已停止',",
    replace: "      [].push({\n"
      + "        step: absStep, kind: '偵測到原地打轉，已停止',",
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-spin-not-printed',
    why: '報告唔印「偵測到原地打轉，已停止」'
      + '——嗰句係「點解跑到一半就停」嘅唯一答案',
    file: 'src/MonkeyRun.gs',
    find: '  if (report.spinning) {',
    replace: '  if (false) {',
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-fingerprint-grid',
    why: '狀態指紋包埋 `gridChangeCount`'
      + '——一部一路寫更多「亂行N」嘅機器每一步個數都加一，'
      + '於是指紋每步都唔同，防打轉閘永遠唔會 fire，'
      + '今輪個 bug 原封不動',
    file: 'src/MonkeyRun.gs',
    find: '  return [facts.stage, facts.latestVersionNo,\n'
      + "    Number(facts.unresolvedCount || 0)].join('|');",
    replace: '  return [facts.stage, facts.latestVersionNo,\n'
      + "    Number(facts.unresolvedCount || 0),\n"
      + "    facts.gridChangeCount].join('|');",
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-spin-limit-one',
    why: '連續 1 步就當打轉'
      + '——一部乜都當打轉嘅機器同一部乜都唔停嘅機器一樣冇用',
    file: 'src/MonkeyRun.gs',
    find: 'const MONKEY_SPIN_LIMIT = 5;',
    replace: 'const MONKEY_SPIN_LIMIT = 1;',
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-rare-no-revert',
    why: '寫完認唔出嘅名之後唔改返原值'
      + '——即係親手種返今輪嗰個坑：下一步開始系統乜都唔准做',
    file: 'src/MonkeyRun.gs',
    find: '        const reverted = selfTestWriteGridCell_(quarterId, versionNo,'
      + ' cell.serviceDate,\n'
      + '          cell.postId, cell.slotIndex, originalName);',
    replace: '        const reverted = true;',
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-rare-block-mute',
    why: '寫咗個認唔出嘅名，儲存冇擋住都唔出聲'
      + '——嗰個係系統最嚴厲嗰一道閘，佢失效嘅話'
      + '一個認唔出嘅名會靜靜噉入咗版本',
    file: 'src/MonkeyRun.gs',
    find: "        if (result.blockReason !== 'NEEDS_NAME_DECISION') {",
    replace: '        if (false) {',
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-rare-weight-normal',
    why: '「寫一格認不出的名字」用返一般權重'
      + '——呢類順手探一探嘅動作經常做會蓋過其餘動作嘅覆蓋率，'
      + '而 S16 已經有一條完整情境專門驗呢件事',
    file: 'src/MonkeyRun.gs',
    find: '      weight: MONKEY_RARE_WEIGHT,',
    replace: '      weight: MONKEY_DEFAULT_WEIGHT,',
    tests: ['tests/monkey_no_spin.test.js']
  },
  {
    id: 'mky-weight-ignored',
    why: '加權揀動作嗰陣唔加權重，每個當一份'
      + '——低權重嗰個會變成永遠揀唔中，'
      + '而「順手探一探」嘅價值就係偶然真係會撞到',
    file: 'src/MonkeyRun.gs',
    find: '    total += Math.max(1, Number(a.weight) || MONKEY_DEFAULT_WEIGHT);',
    replace: '    total += 1;',
    tests: ['tests/monkey_no_spin.test.js']
  },
  // ── 第六十一輪批次：亂行機跑得郁，但太慢 ──────────────────────
  {
    id: 'mky-inv-all-per-step',
    why: '每一步都跑全套不變量'
      + '——入面有 I04（`RosterAssignments` 成萬行）同 I08'
      + '（每條要行一次完整 plan）。一批 4.5 分鐘得 2 步，樽頸就係呢度',
    file: 'src/MonkeyRun.gs',
    find: '        isFullSweep ? INVARIANT_SET.ALL : INVARIANT_SET.PER_SCENARIO);',
    replace: '        INVARIANT_SET.ALL);',
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-inv-never-full',
    why: '慳到唔再跑全套'
      + '——慳時間唔可以變成唔驗。I04／I08 只喺全套嗰批，'
      + '唔跑嘅話「有重複嘅格」呢類問題永遠捉唔到',
    file: 'src/MonkeyRun.gs',
    find: '    const isFullSweep = (i % MONKEY_FULL_INVARIANT_EVERY === 0)'
      + ' || (i === total);',
    replace: '    const isFullSweep = false;',
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-no-tail-sweep',
    why: '收尾唔補跑全套'
      + '——迴圈會因為時間到／原地打轉／冇合法動作而中途 break，'
      + '省咗嘅話最尾嗰段改動一次全套都冇驗過',
    file: 'src/MonkeyRun.gs',
    find: '  if (ranSteps > 0 && lastFullSweepStep !== stepLog[ranSteps - 1].step) {',
    replace: '  if (false) {',
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-sweep-label-gone',
    why: '唔再分「逐步」同「全套」'
      + '——一條只喺全套先驗到嘅不變量紅咗，係喺前面某幾步之內壞嘅，'
      + '唔標明嘅話人會淨係盯住最後嗰一步',
    file: 'src/MonkeyRun.gs',
    find: "          sweep: isFullSweep ? '全套' : '逐步',",
    replace: "          sweep: '逐步',",
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-sweep-not-printed',
    why: '報告唔講「可能是前面幾步之內壞的」'
      + '——揾錯方向嘅代價係由頭再查一次',
    file: 'src/MonkeyRun.gs',
    find: "      + (f.sweep === '全套' ? '（全套那一次驗到；可能是前面幾步之內壞的）'",
    replace: "      + (false ? '（全套那一次驗到；可能是前面幾步之內壞的）'",
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-slow-hardcoded',
    why: '慢動作寫死跳過，唔讀 Config'
      + '——Ivan 明確講過之後要改得返。寫死咗就改唔返',
    file: 'src/MonkeyRun.gs',
    find: '  return getConfig_(CONFIG_KEYS.MONKEY_SKIP_SLOW_ACTIONS, true) === true;',
    replace: '  return true;',
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-slow-marker-gone',
    why: '拆走「正式發出給全體（模擬）」嗰個 `slow` 標記'
      + '——冇標記就冇得跳，開關變成一個乜都唔做嘅開關',
    file: 'src/MonkeyRun.gs',
    find: "      slow: '要逐個收件人（≈58 位）組合電郵和查核個人 PDF；'",
    replace: "      slowDisabled: '要逐個收件人（≈58 位）組合電郵和查核個人 PDF；'",
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-slow-not-printed',
    why: '報告唔印「已跳過的慢動作」'
      + '——一份「跑咗 50 步、零失敗」而冇講跳過乜嘅報告，'
      + '會令人以為嗰條路驗過',
    file: 'src/MonkeyRun.gs',
    find: '  if (report.skipSlow && (report.skippedSlow || []).length > 0) {',
    replace: '  if (false) {',
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-slow-side-mute',
    why: '唔講跳過嘅連帶後果'
      + '——Stage 上唔到「已正式發出」，所以「改動後重發」亦都抽唔到。'
      + '唔講嘅話，下次會以為嗰一步壞咗',
    file: 'src/MonkeyRun.gs',
    find: "    lines.push('　 ⚠️ 連帶：Stage 上不到「已正式發出」，'",
    replace: "    if (false) lines.push('　 ⚠️ 連帶：Stage 上不到「已正式發出」，'",
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-no-legal-silent',
    why: '冇合法動作就靜靜 break，唔記成失敗'
      + '——報告會寫「跑了 1 / 20 步，0 項失敗」，'
      + '而冇人知道點解得 1 步、亦都重現唔到',
    file: 'src/MonkeyRun.gs',
    find: "      failures.push({\n"
      + "        step: absStep, kind: '這個狀態下沒有任何合法動作',",
    replace: "      [].push({\n"
      + "        step: absStep, kind: '這個狀態下沒有任何合法動作',",
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-no-legal-not-printed',
    why: '報告唔印「這個狀態下沒有任何合法動作」'
      + '——嗰句係「點解跑到一半就停」嘅答案',
    file: 'src/MonkeyRun.gs',
    find: '  if (report.noLegalAction) {',
    replace: '  if (false) {',
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-speed-line-gone',
    why: '報告唔印時間分佈'
      + '——落一輪又要重新估樽頸喺邊',
    file: 'src/MonkeyRun.gs',
    find: '  lines.push(monkeyDescribeSpeed_(report));',
    replace: '  lines.push(\'\');',
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-speed-no-split',
    why: '時間只印一個總數，唔分動作／不變量'
      + '——樽頸喺邊就要靠估',
    file: 'src/MonkeyRun.gs',
    find: "    + '（動作 ' + monkeyFormatDuration_(report.actionMs)\n"
      + "    + '／不變量 ' + monkeyFormatDuration_(report.invariantMs) + '）';",
    replace: "    + '';",
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-fast-ids-guessed',
    why: '快嗰批嘅 id 喺亂行機度另寫一份清單'
      + '——`INVARIANT_SET.PER_SCENARIO` 日後加減一條，'
      + '報告就會講一個唔存在嘅事實，而冇人會發現',
    file: 'src/MonkeyRun.gs',
    // ⚠️ `find` 特登唔寫到成句完——寫齊嘅話，句字面量入面會有一串
    // 「物件.屬性」，而嗰個屬性名啱啱好係一個真實 TLD，
    // 於是 `scan-staged-secrets.js` 會當佢係網域擋住 commit。
    find: '        fastInvariantIds = inv.results.map(function (r) {',
    // ⚠️ 保留後半截，句嘢先至仍然係合法 JS：
    //   `['I01', …] || inv.results.map(function (r) { … });`
    // 左邊永遠 truthy，所以真正效果就係「另寫一份清單」。
    replace: "        fastInvariantIds = ['I01', 'I05', 'I09', 'I10']"
      + " || inv.results.map(function (r) {",
    tests: ['tests/monkey_speed.test.js']
  },
  {
    id: 'mky-sweep-count-wrong',
    why: '唔數全套跑咗幾多次'
      + '——報告會講「全套跑了 0 次」，而實際跑過；'
      + '一個講錯咗嘅數字比冇數字更差',
    file: 'src/MonkeyRun.gs',
    find: '        fullSweepCount++;\n        lastFullSweepStep = absStep;',
    replace: '        lastFullSweepStep = absStep;',
    tests: ['tests/monkey_speed.test.js']
  },
  // ── 第六十二輪批次 B 組：步數計錯，永遠撳唔到 50/50 ────────────
  {
    id: 'mky-state-batch-steps',
    why: '`MonkeyState` 寫返當前批次嘅步數（唔係累計）'
      + '——實測 10→32→70 抽數一路加，而步數 2→4→3 跌返落去。'
      + '報告嗰句「跑了 N / 50 步」用嘅就係佢，'
      + '所以撳幾多次分子都喺 2–4 之間浮動，永遠去唔到 50',
    file: 'src/MonkeyRun.gs',
    find: '  sheet.appendRow([report.seed, report.drawnCount, report.totalSteps,',
    replace: '  sheet.appendRow([report.seed, report.drawnCount, report.ranSteps,',
    tests: ['tests/monkey_total_steps.test.js']
  },
  {
    id: 'mky-state-no-total',
    why: '`readMonkeyState_()` 唔讀返累計步數'
      + '——寫落表冇人讀，就等於冇寫。舊寫法就係噉',
    file: 'src/MonkeyRun.gs',
    find: "    totalSteps: pick('累計步數')",
    replace: '    totalSteps: 0',
    tests: ['tests/monkey_total_steps.test.js']
  },
  {
    id: 'mky-state-by-index',
    why: '`MonkeyState` 照位置讀唔照欄名'
      + '——舊表第 3 欄叫「已跑步數」（只計當前批次），'
      + '照位置讀會把一個批次數當成累計。'
      + '一個講錯咗嘅數字比冇數字更差',
    file: 'src/MonkeyRun.gs',
    find: '    const at = headers.indexOf(name);',
    replace: '    const at = MONKEY_STATE_HEADERS.indexOf(name);',
    tests: ['tests/monkey_total_steps.test.js']
  },
  {
    id: 'mky-resume-no-prior',
    why: '續跑唔傳累計步數落 `runMonkey_()`'
      + '——每批嘅步號都由 1 開始，而累計永遠等於當前批次',
    file: 'src/MonkeyRun.gs',
    find: '    report = runMonkey_(steps, state.seed, state.drawnCount, state.totalSteps);',
    replace: '    report = runMonkey_(steps, state.seed, state.drawnCount);',
    // ⚠️ 續跑入口喺一個選單函式入面（要 `SpreadsheetApp.getUi()`），
    // 離線行唔到，所以守佢嗰條斷言喺 monkey_run 嗰邊做原始碼形狀檢查。
    tests: ['tests/monkey_run.test.js']
  },
  {
    id: 'mky-abs-step-is-batch',
    why: '步號用返批次序號，唔加上之前跑過嘅'
      + '——`MonkeyLog` 會出現 1,2,3 之後又 1,2,3，跨批路徑砌唔返',
    file: 'src/MonkeyRun.gs',
    find: '    const absStep = priorStepCount + i;',
    replace: '    const absStep = i;',
    tests: ['tests/monkey_total_steps.test.js']
  },
  {
    id: 'mky-log-clears',
    why: '`MonkeyLog` 每批覆寫'
      + '——實測續跑之後成張 log 只剩 3 行，而之前明明跑過 4 步。'
      + '一份會自己刪走歷史嘅紀錄等於冇紀錄',
    file: 'src/MonkeyRun.gs',
    find: '  const freshRun = Number(report.priorSteps || 0) === 0;',
    replace: '  const freshRun = true;',
    tests: ['tests/monkey_total_steps.test.js']
  },
  {
    id: 'mky-log-no-cap',
    why: '`MonkeyLog` append 而冇上限'
      + '——跑得耐就會撐爆張表',
    file: 'src/MonkeyRun.gs',
    find: '  if (dataRows > MONKEY_LOG_MAX_ROWS) {',
    replace: '  if (false) {',
    tests: ['tests/monkey_total_steps.test.js']
  },
  {
    id: 'mky-log-trims-new',
    why: '剪走嘅係最新嗰幾行，唔係最舊'
      + '——一跑滿上限就再冇最近嘅紀錄，而最近嗰啲先至係查緊嗰批',
    file: 'src/MonkeyRun.gs',
    find: '    sheet.deleteRows(2, dataRows - MONKEY_LOG_MAX_ROWS);',
    replace: '    sheet.deleteRows(MONKEY_LOG_MAX_ROWS + 2,'
      + ' dataRows - MONKEY_LOG_MAX_ROWS);',
    tests: ['tests/monkey_total_steps.test.js']
  },
  {
    id: 'mky-headline-batch',
    why: '報告第一句用返當前批次嘅步數'
      + '——就係呢一句令人以為部機器打緊轉。'
      + '一個會歸零嘅進度計數器比冇計數器更差',
    file: 'src/MonkeyRun.gs',
    find: "    '亂行機：累計 ' + report.totalSteps + ' / ' + report.requestedSteps",
    replace: "    '亂行機：累計 ' + report.ranSteps + ' / ' + report.requestedSteps",
    tests: ['tests/monkey_total_steps.test.js']
  },
  {
    id: 'mky-no-step-range',
    why: '「這一批」唔講步號範圍'
      + '——連續兩批各三步睇落一模一樣，分唔出有冇行前過',
    file: 'src/MonkeyRun.gs',
    find: "    ? '（第 ' + report.firstStepNo + ' – ' + report.lastStepNo + ' 步）'",
    replace: "    ? ''",
    tests: ['tests/monkey_total_steps.test.js']
  },
  {
    id: 'mky-duration-raw-sec',
    why: '時間唔轉「X 分 Y 秒」'
      + '——`252.0 秒` 讀落要自己心算',
    file: 'src/MonkeyRun.gs',
    find: "  return Math.floor(total / 60) + ' 分 ' + (total % 60) + ' 秒';",
    replace: "  return total + ' 秒';",
    tests: ['tests/monkey_total_steps.test.js']
  },
  {
    id: 'mky-fails-unlabelled',
    why: '報告唔講明失敗數只計當前批次'
      + '——一個累計 10 步而今批 0 失敗嘅報告，'
      + '會被當成「10 步都冇失敗過」',
    file: 'src/MonkeyRun.gs',
    find: "      + report.failures.length + ' 項失敗（這一批）',",
    replace: "      + report.failures.length + ' 項失敗',",
    tests: ['tests/monkey_total_steps.test.js']
  },
  // ── 第六十三輪批次 K 組：人手填嘅講員／翻譯／獻花被當成硬規則違反 ──
  {
    id: 'k-helper-ignores-source',
    why: '`isNoAutoGenerateViolation_()` 唔理來源，凡有人就報'
      + '——現場：經「填講員／翻譯／獻花」填咗 3 格獻花，'
      + '「儲存及寄出」話佢違反「要你自己填」，每次儲存都要打字放行',
    file: 'src/Generator.gs',
    find: '  return HUMAN_ASSIGN_SOURCES.indexOf(assignSource) === -1;',
    replace: '  return true;',
    tests: ['tests/manual_fill_not_violation.test.js']
  },
  {
    id: 'k-findstate-own-check',
    why: '`findStateViolations_()` 唔叫共用判斷，自己寫返「冇 AutoGenerate 就報」'
      + '——儲存、套用申報、提案、回退四條路全部打回原形',
    file: 'src/FineTune.gs',
    // 第一百零四輪批次 PB 組：條件多了一行（帶過來的格不報），find 跟着改
    find: '        && isNoAutoGenerateViolation_(post, sourceOf(cell))\n        && !isCarriedOverFromBase_',
    replace: '        && post && !post.autoGenerate\n        && !isCarriedOverFromBase_',
    tests: ['tests/manual_fill_not_violation.test.js']
  },
  {
    id: 'k-verify-own-check',
    why: '「核對職事表」唔叫共用判斷'
      + '——同一格喺儲存確認冇事、喺核對報告就話違反，兩個講法',
    file: 'src/Verify.gs',
    find: '    if (isNoAutoGenerateViolation_(post, a.assignSource || null)) {',
    replace: '    if (post && !post.autoGenerate) {',
    tests: ['tests/manual_fill_not_violation.test.js']
  },
  {
    id: 'k-carry-src-new-person',
    why: '換咗人都照搬上一版嘅來源'
      + '——上一版係人手填嘅講員，系統試放另一個人就會被當成人手，'
      + '於是系統會自己建議一個講員',
    file: 'src/FineTune.gs',
    find: '    if (o && o.personId === cell.personId) return o.assignSource || null;',
    replace: '    if (o) return o.assignSource || null;',
    tests: ['tests/manual_fill_not_violation.test.js']
  },
  {
    id: 'k-substitute-no-source',
    why: '`substituteCell_()` 唔講明係系統揀嘅人'
      + '——搵替補試放嘅格就要靠「換咗人」嗰條後備判斷，一層防線變冇',
    file: 'src/FineTune.gs',
    find: '      assignSource: ASSIGN_SOURCE.FINE_TUNED\n    };',
    replace: '    };',
    tests: ['tests/manual_fill_not_violation.test.js']
  },
  {
    id: 'k-requests-no-source',
    why: '套用申報之後重跑檢查嘅狀態唔帶來源'
      + '——申報指定一位會友做獻花，套用完就話佢違反「要你自己填」',
    file: 'src/RequestsApply.gs',
    find: '      // 第六十三輪批次 K 組：申報指定嘅人係 MANUAL，唔係違反\n'
      + '      assignSource: a.assignSource\n',
    replace: '',
    tests: ['tests/manual_fill_not_violation.test.js']
  },
  {
    id: 'k-record-state-no-source',
    why: '已定案版本嘅狀態唔帶來源'
      + '——寄出、回退預覽要靠上一版估，估錯就會亂報',
    file: 'src/StateSource.gs',
    find: '          // 第六十三輪批次 K 組：`NO_AUTO_GENERATE` 要分系統排定人手放\n'
      + '          assignSource: a.assignSource\n',
    replace: '',
    tests: ['tests/manual_fill_not_violation.test.js']
  },
  // ── 第六十三輪批次 H 組：一條只喺 LF 行尾下會紅嘅測試 ──────────
  {
    id: 'h-pace-uses-pair-count',
    why: '引擎嘅進度控制真係用咗 `adjacentPairCount_()`'
      + '——呢條係「唔准改」嘅嘢；舊測試用跨函式邊界嘅正則，'
      + '結果由行尾決定，同程式啱唔啱無關',
    file: 'src/Generator.gs',
    find: '  return count < target * weeksCounted;',
    replace: '  return count < target * adjacentPairCount_(weeksCounted);',
    tests: ['tests/adjacent_pair_denominator_gap.test.js']
  },
  // ── 第六十三輪批次 P 組：改動後重發漏咗「被整個換走」嘅人 ──────
  {
    id: 'p-pool-skips-dropped',
    why: '收件人池唔加返「呢一版 0 格」而又有改動嘅人'
      + '——現場：「有 3 位的安排改過」但「只寄給安排有改動的人」得 2 位，'
      + '被換走嗰位揀都揀唔到，永遠收唔到「你嗰兩格已經改由別人負責」',
    file: 'src/WebAppSendPlan.gs',
    find: "  addChangedPersonsMissingFromPool_(pool, changedByPerson, context.peopleById);\n",
    replace: '',
    tests: ['tests/resend_dropped_person.test.js']
  },
  {
    id: 'p-zero-list-no-targets',
    why: '完成訊息嘅「已通知」名單唔理有冇真係寄'
      + '——幹事冇揀佢都話「已通知」，即係講大話',
    file: 'src/ResendFlow.gs',
    find: '    return !c.hasAssignments && wanted[c.personId] === true;',
    replace: '    return !c.hasAssignments;',
    tests: ['tests/resend_dropped_person.test.js']
  },
  {
    id: 'p-done-no-zero-list',
    why: '完成訊息唔帶零派工嗰幾位'
      + '——幹事只見到一個總數，睇唔出被換走嘅人有冇收到',
    file: 'src/WebAppFlow.gs',
    // 第六十三輪批次 A 組喺後面加咗 publicLinkRepublished
    find: '    zeroAssignmentPeople: zeroAssignmentPeople,\n'
      + '    publicLinkRepublished: !!sendResult.publicLinkRepublished\n',
    replace: '    publicLinkRepublished: !!sendResult.publicLinkRepublished\n',
    tests: ['tests/resend_dropped_person.test.js']
  },
  {
    id: 'p-ui-no-dropped-note',
    why: '揀人畫面寫返「這一季 0 格」'
      + '——幹事會以為佢本來就冇份，唔知佢係被換走',
    file: 'src/ui/ScriptSendPaper.html',
    find: "        : (c.noAssignmentThisVersion ? '（這一版沒有任何安排）'\n"
      + "          : ('（這一季 ' + c.cellCount + ' 格）')))",
    replace: "        : ('（這一季 ' + c.cellCount + ' 格）'))",
    tests: ['tests/resend_dropped_person.test.js']
  },
  {
    id: 'p-confirm-implicit-none',
    why: '確認框零派工嗰行靠 currentSummary 啱啱係空字串'
      + '——日後摘要格式一改，被換走嘅人就會顯示一句古怪嘢',
    file: 'src/ui/ScriptZone1.html',
    // 第六十五輪批次 Y 組：抽成 resendCurrentText()
    find: "    return '現在：' + (c.hasAssignments === false\n"
      + "      ? '這一季沒有安排' : (c.currentSummary || '（現在的安排沒有記錄）'));",
    replace: "    return '現在：' + (c.currentSummary || '（現在的安排沒有記錄）');",
    tests: ['tests/resend_dropped_person.test.js']
  },
  // ── 第六十三輪批次 Q 組：補寄用最新版本查寄出紀錄 ──────────────
  {
    id: 'q-plan-latest-only',
    why: '補寄預覽返返去只睇最新版本嘅寄出紀錄'
      + '——現場：全體收咗第 2 版、存咗第 3 版，預覽話「這 53 位還沒有收到」，'
      + '連收過嗰位都喺入面；照撳全體會再收一封正式發出',
    file: 'src/MakeupSend.gs',
    // 第六十五輪批次 X 組：改為經 `buildQuarterNoticeReceivedIndex_()`
    find: '  const recordByKey = buildQuarterNoticeReceivedIndex_(quarterId, stage);',
    replace: '  const recordByKey = buildQuarterNoticeReceivedIndex_(quarterId, stage,'
      + ' readSheet_(SHEETS.SEND_LOG).filter(function (r) {'
      + ' return Number(r[COLUMNS.SEND_LOG.VERSION_NO]) === versionNo; }));',
    tests: ['tests/makeup_any_version.test.js']
  },
  {
    id: 'q-exec-latest-only',
    why: '執行補寄嗰陣重新篩返去只睇最新版本'
      + '——預覽啱咗，但撳落去嗰一刻照樣寄畀收過嘅人',
    file: 'src/MakeupSend.gs',
    // 第六十五輪批次 X 組：改為經 `buildQuarterNoticeReceivedIndex_()`
    find: '  const recordByKey = buildQuarterNoticeReceivedIndex_(plan.quarterId, plan.stage);',
    replace: '  const recordByKey = buildQuarterNoticeReceivedIndex_(plan.quarterId, plan.stage,'
      + ' readSheet_(SHEETS.SEND_LOG).filter(function (r) {'
      + ' return Number(r[COLUMNS.SEND_LOG.VERSION_NO]) === plan.versionNo; }));',
    tests: ['tests/makeup_any_version.test.js']
  },
  {
    id: 'q-fail-erases-received',
    why: '收過之後再失敗一次就當返「未收到」'
      + '——一次補寄失敗會令一個早已收過嘅人再收一封',
    file: 'src/MakeupSend.gs',
    find: '    if (prev && MAKEUP_RECEIVED_STATUSES.indexOf(prev.status) !== -1\n'
      + '        && MAKEUP_RECEIVED_STATUSES.indexOf(status) === -1) return;\n',
    replace: '',
    tests: ['tests/makeup_any_version.test.js']
  },
  {
    id: 'q-preview-no-attach',
    why: '補寄預覽唔講附甚麼'
      + '——幹事唔知收件人會收到乜',
    file: 'src/MakeupSend.gs',
    find: '    attachType: attachType,\n',
    replace: "    attachType: '',\n",
    tests: ['tests/makeup_any_version.test.js']
  },
  {
    id: 'q-preview-no-list-label',
    why: '補寄預覽唔標「名單收件人」'
      + '——現場：名單頭兩個係「教會辦公室」「系統管理」，冇說明',
    file: 'src/WebAppZone4.gs',
    find: '          isListRecipient: r.type === RECIPIENT_TYPE.LIST,\n',
    replace: '',
    tests: ['tests/makeup_any_version.test.js']
  },
  {
    id: 'q-preview-no-cannot-send',
    why: '補寄預覽唔列冇電郵嘅人'
      + '——佢哋補寄一樣寄唔到，要另外通知，淨係一個數字幹事唔知係邊個',
    file: 'src/WebAppZone4.gs',
    find: '      cannotSend: plan.cannotSend.map(function (r) {',
    replace: '      cannotSend: [].map(function (r) {',
    tests: ['tests/makeup_any_version.test.js']
  },
  // ── 第六十三輪批次 A 組：填講員之後，公開連結同個人 PDF 都冇跟上 ──
  {
    id: 'a-link-version-only',
    why: '公開連結「過期」只比版本號，唔比改動時間'
      + '——現場：生成 → 填講員 → 一個月後開連結，13 週講員全部「待確認」',
    file: 'src/WebAppSaveConfirm.gs',
    find: '  if (lastEditAt > publishedAt) {',
    replace: '  if (false) {',
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-try-publish-skips',
    why: '`tryPublishPublicRoster_()` 返返去「版本號一樣就當最新」'
      + '——有人叫佢發佈都會略過，即係舊病',
    file: 'src/WebAppSaveConfirm.gs',
    find: '  return f.latestVersionNo >= 0 && f.rowExists && !f.stale;',
    replace: '  return f.latestVersionNo >= 0 && f.rowExists'
      + ' && f.publishedVersionNo === f.latestVersionNo;',
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-step2-no-ensure',
    why: '寄給堂委審閱之前唔確保公開連結係最新'
      + '——審閱信信末嗰條連結開出嚟，講員一欄全部「待確認」',
    file: 'src/FiveStageCore.gs',
    // 第九十一輪 RD：呼叫端確保之後傳 publicLinkEnsured=true，sendStage_() 不重做 ⇒ 這一道仍然是唯一防線
    find: '  const fresh = ensurePublicLinkFreshBeforeSend_(quarterId);\n'
      + '  // 第九十一輪批次 RD 組：上一行已經確保最新 ⇒ 告訴 sendStage_() 不用再做一次\n'
      + '  const result = sendStage_(quarterId, versionNo, MAIL_STAGES.REVIEW, sendOptions, true);',
    replace: '  const fresh = { republished: false };\n'
      + '  // 第九十一輪批次 RD 組：上一行已經確保最新 ⇒ 告訴 sendStage_() 不用再做一次\n'
      + '  const result = sendStage_(quarterId, versionNo, MAIL_STAGES.REVIEW, sendOptions, true);',
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-step4-no-ensure',
    why: '正式發出之前唔確保公開連結係最新',
    file: 'src/FiveStageCore.gs',
    find: '  const fresh = ensurePublicLinkFreshBeforeSend_(quarterId);\n'
      + '  const result = sendStage_(quarterId, versionNo, MAIL_STAGES.OFFICIAL, sendOptions, true);',
    replace: '  const fresh = { republished: false };\n'
      + '  const result = sendStage_(quarterId, versionNo, MAIL_STAGES.OFFICIAL, sendOptions, true);',
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-step5-no-ensure',
    why: '改動後重發之前唔確保公開連結係最新',
    file: 'src/FiveStageCore.gs',
    find: '  const fresh = ensurePublicLinkFreshBeforeSend_(quarterId);\n'
      + '  const result = sendResendStage_(quarterId, versionNo,',
    replace: '  const fresh = { republished: false };\n'
      + '  const result = sendResendStage_(quarterId, versionNo,',
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-ensure-ignores-fail',
    why: '重發佈失敗都照寄'
      + '——收件人開連結見到嘅係舊內容，而畫面冇任何提示',
    file: 'src/WebAppSaveConfirm.gs',
    find: '  const publish = tryPublishPublicRoster_(quarterId);\n  if (publish.failed) {\n'
      + '    throw new Error(buildThreePartMessage_(\n'
      + "      '公開連結未更新到最新內容（'",
    replace: '  const publish = tryPublishPublicRoster_(quarterId);\n  if (false) {\n'
      + '    throw new Error(buildThreePartMessage_(\n'
      + "      '公開連結未更新到最新內容（'",
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-dash-no-stale',
    why: 'Dashboard 唔講公開連結過期'
      + '——幹事可能已經把連結貼咗出去，佢要知',
    file: 'src/WebAppDashboard.gs',
    find: '    publicLink.stale = !!(freshness.hasLink && freshness.stale);',
    replace: '    publicLink.stale = false;',
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-pdf-gen-ignores-stale',
    why: '產生個人 PDF 照樣把過期嘅檔當「已存在」'
      + '——先產 PDF、後填講員 ⇒ 57 份 PDF 永遠印住「待確認」',
    file: 'src/PdfBatch.gs',
    find: '    const alreadyExists = !!existing && existing.sizeBytes >= minBytes && !staleExisting;',
    replace: '    const alreadyExists = !!existing && existing.sizeBytes >= minBytes;',
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-pdf-missing-no-stale',
    why: '寄前缺件檢查唔計過期'
      + '——正式發出會寄一份印住舊內容嘅 PDF，冇任何警告',
    file: 'src/PdfBatch.gs',
    find: '    if (isPersonalPdfStale_(info.lastUpdated, stamp.updatedAt, stamp.timezone)) stale.push(p);',
    replace: '    if (false) stale.push(p);',
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-mail-ignores-stale',
    why: '寄信嗰刻唔理 PDF 過期'
      + '——最後一道防線冇咗',
    file: 'src/Mailer.gs',
    find: '  if (isPersonalPdfStale_(file.getLastUpdated(), stamp.updatedAt, stamp.timezone)) {',
    replace: '  if (false) {',
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-stale-judge-false',
    why: '`isPersonalPdfStale_()` 永遠話唔過期'
      + '——三個入口一齊失效',
    file: 'src/PdfBatch.gs',
    find: '  return fileAt < contentUpdatedAt;',
    replace: '  return false;',
    tests: ['tests/stale_after_fill.test.js']
  },
  {
    id: 'a-normalize-date-raw',
    why: '時間值唔統一，Date 直接轉字串'
      + '——試算表自動把字串認成日期之後，兩邊比較會靜靜錯',
    file: 'src/Utils.gs',
    find: "    return Utilities.formatDate(value, timezone, 'yyyy-MM-dd HH:mm:ss');\n"
      + '  }\n  const text = String(value).trim();\n  if (text === \'\') return null;',
    replace: '    return String(value);\n'
      + '  }\n  const text = String(value).trim();\n  if (text === \'\') return null;',
    tests: ['tests/stale_after_fill.test.js']
  },
  // ── 第六十三輪批次 B 組：特別主日 SkipPostIDs 對講員／翻譯無效 ──────
  {
    id: 'b-skip-after-no-auto',
    why: '`getSkipReason_()` 把 NO_AUTO 排返去特別主日前面'
      + '——現場：合堂嗰週 SkipPostIDs 有 PREACHER，講員照樣「待確認」',
    file: 'src/Generator.gs',
    find: '  if (special.skipPostIds.indexOf(post.postId) !== -1) {\n'
      + '    // 階段 A：獨立的 ruleId（不共用 NO_AUTO_GENERATE），讓顯示層可以把「這個崗位',
    replace: '  if (!post.autoGenerate && isRuleEnabled_(rules, RULE_IDS.NO_AUTO_GENERATE)) {\n'
      + "    return { ruleId: RULE_IDS.NO_AUTO_GENERATE, reason: 'x' };\n  }\n"
      + '  if (special.skipPostIds.indexOf(post.postId) !== -1) {\n'
      + '    // 階段 A：獨立的 ruleId（不共用 NO_AUTO_GENERATE），讓顯示層可以把「這個崗位',
    tests: ['tests/special_skip_preacher.test.js']
  },
  {
    id: 'b-pending-lists-skipped',
    why: '填講員畫面照列特別主日跳過嘅格'
      + '——叫幹事去填一個本來唔設嘅講員',
    file: 'src/PreacherTranslationFill.gs',
    find: '    if (splitList_(row[COLUMNS.ROSTER_ASSIGNMENTS.RULE_FLAGS])\n'
      + '      .indexOf(RULE_IDS.SPECIAL_SUNDAY_SKIP) !== -1) return;\n',
    replace: '',
    tests: ['tests/special_skip_preacher.test.js']
  },
  {
    id: 'b-checklist-counts-skip',
    why: '「講員未填」照計特別主日唔設講員嗰週'
      + '——永遠多數一週，幹事清極都清唔到零',
    file: 'src/WebAppPreQuarter.gs',
    find: '      if (isSkipped(d.serviceDate, postId)) return false;\n',
    replace: '',
    tests: ['tests/special_skip_preacher.test.js']
  },
  {
    id: 'b-special-ignores-active',
    why: '特別主日 Active=FALSE 都當生效'
      + '——幹事已經決定唔用嗰一列，系統照樣跳過崗位',
    file: 'src/SheetReader.gs',
    find: '    .filter(function (row) { return isTrueValue_(row[S.ACTIVE]); })\n'
      + '    .forEach(function (row) {\n'
      + '      const dateStr = toDateString_(row[S.SERVICE_DATE], timezone);\n'
      + '      if (!dateStr) return;',
    replace: '    .forEach(function (row) {\n'
      + '      const dateStr = toDateString_(row[S.SERVICE_DATE], timezone);\n'
      + '      if (!dateStr) return;',
    tests: ['tests/special_skip_preacher.test.js']
  },
  // ── 第六十三輪批次 C／D 組：會改資料嘅入口要攞鎖；側邊欄逐格依次 ──
  {
    id: 'c-step4-no-lock',
    why: '正式發出唔攞鎖——並發兩次 ⇒ 真寄時全體收兩封',
    file: 'src/WebAppFlow.gs',
    find: "  return withMutationLock_('正式發出給全體', function () {\n"
      + '    return apiStep4Confirm_locked_(quarterId, sendOptions);\n  });',
    replace: '  return apiStep4Confirm_locked_(quarterId, sendOptions);',
    tests: ['tests/mutation_lock_coverage.test.js']
  },
  {
    id: 'c-fill-no-lock',
    why: '填講員唔攞鎖——同儲存並確認並發會寫亂長表同 grid',
    file: 'src/PreacherTranslationFill.gs',
    find: "  return withMutationLock_('填講員／翻譯／獻花', function () {\n"
      + '    return apiSavePreacherTranslationEntry_locked_(quarterId, serviceDate, postId, slotIndex, name);\n  });',
    replace: '  return apiSavePreacherTranslationEntry_locked_(quarterId, serviceDate, postId, slotIndex, name);',
    tests: ['tests/mutation_lock_coverage.test.js']
  },
  {
    id: 'd-saveall-parallel',
    why: '側邊欄「一次過儲存全部」返返去一次過發晒——有鎖之後大半格會被擋',
    file: 'src/ui/PreacherFillSidebar.html',
    find: '      return chain.then(function () {',
    replace: '      chain.then(function () {}); return Promise.resolve().then(function () {',
    tests: ['tests/mutation_lock_coverage.test.js']
  },
  // ── 第六十三輪批次 E 組：QuarterID 空白或打錯 ⇒ 申報被靜靜吞掉 ──
  {
    id: 'e-quarter-raw-compare',
    why: 'QuarterID 唔正規化就比'
      + '——小寫、全形、前後有不可見字元嘅申報對唔上',
    file: 'src/RequestsApply.gs',
    find: '    const writtenQuarter = normalizeIdInput_(row[qCol]).toUpperCase();',
    replace: "    const writtenQuarter = String(row[qCol] || '').trim();",
    tests: ['tests/requests_quarter_id.test.js']
  },
  {
    id: 'e-other-q-swallowed',
    why: 'QuarterID 對唔上就靜靜略過（舊寫法）'
      + '——空白嗰筆唔套用、唔計略過數、唔顯示 NEEDS_INPUT',
    file: 'src/RequestsApply.gs',
    find: '      if (!byDate.ok || !quarterDates[byDate.dateStr]) return;',
    replace: '      return;',
    tests: ['tests/requests_quarter_id.test.js']
  },
  {
    id: 'e-mismatch-applied',
    why: 'QuarterID 同日期所屬季度對唔上都照樣套用'
      + '——系統自己估咗邊個寫錯',
    file: 'src/RequestsApply.gs',
    find: '  if (req.quarterMismatch) {\n'
      + "    return { category: 'NEEDS_INPUT', reason: req.quarterMismatch };\n  }\n",
    replace: '',
    tests: ['tests/requests_quarter_id.test.js']
  },
  {
    id: 'e-no-quarter-note',
    why: '按日期判斷季度而處理結果唔講'
      + '——幹事唔知系統幫佢估咗',
    file: 'src/RequestsApply.gs',
    find: "    if (quarterNoteByRow[o.sheetRow]) o.resultNote = quarterNoteByRow[o.sheetRow] + '；' + o.resultNote;\n",
    replace: '',
    tests: ['tests/requests_quarter_id.test.js']
  },
  {
    id: 'e-no-quarter-dropdown',
    why: 'QuarterID 欄冇下拉——打錯字嘅機會冇人擋',
    file: 'src/RequestsSheet.gs',
    find: '  applyWarningListValidation_(sheet, quarterCol, dataRowCount, quarterOptions);\n',
    replace: '',
    tests: ['tests/requests_quarter_id.test.js']
  },
  // ── 第六十三輪批次 F 組（＋ T1）：只揀部分人仍然講「已正式發出給全體」──
  {
    id: 'f-reach-counts-failed',
    why: '「已收」連 FAILED 都計'
      + '——寄失敗嘅人當成收咗，補寄提示就少咗佢',
    // 第六十五輪批次 X 組：「收過」嘅判斷搬咗去共用嘅 `isNoticeReceivedRecord_()`
    file: 'src/MakeupSend.gs',
    find: '  return !!record && MAKEUP_RECEIVED_STATUSES.indexOf(record.status) !== -1;',
    replace: '  return !!record;',
    tests: ['tests/official_partial_send.test.js', 'tests/notice_received_index.test.js']
  },
  {
    id: 'f-no-shortfall-line',
    why: '完成結論唔講「應收 M 位、未寄 K 位」'
      + '——現場：寄咗 2／57 位，結論話「沒有任何一位漏掉」',
    file: 'src/FiveStageCore.gs',
    find: "  if (!reach || !(reach.notReached > 0)) return '';",
    replace: "  return '';",
    tests: ['tests/official_partial_send.test.js']
  },
  {
    id: 'f-status-ignores-reach',
    why: '狀態卡照寫「已正式發出給全體。」'
      + '——其餘 55 位只能靠補寄，但畫面冇提示要去嗰度',
    file: 'src/WebAppDashboard.gs',
    find: '  if (stage === QUARTER_STAGE.OFFICIAL_SENT && extras && extras.officialReach\n'
      + '      && extras.officialReach.expected > 0) {',
    replace: '  if (false) {',
    tests: ['tests/official_partial_send.test.js']
  },
  {
    id: 'f-status-no-unsent',
    why: '狀態卡唔講最新一版未寄過'
      + '——寄出彈窗有講，狀態卡就冇，兩個畫面講兩件事',
    file: 'src/WebAppDashboard.gs',
    find: "  const unsent = extras && extras.unsentWarn ? ' ' + extras.unsentWarn : '';",
    replace: "  const unsent = '';",
    tests: ['tests/official_partial_send.test.js']
  },
  {
    id: 'f-preview-no-partial',
    why: '確認框唔警告「只揀了 2／57 位」'
      + '——寄出後正式發出就鎖住，幹事唔知其餘要用補寄',
    file: 'src/FiveStageCore.gs',
    find: '  const partial = selectedCount < expectedCount;',
    replace: '  const partial = false;',
    tests: ['tests/official_partial_send.test.js']
  },
  {
    id: 't-contents-hardcoded',
    why: '確認框嘅附件寫死個人版 PDF'
      + '——現場：幹事揀咗整季 PDF，確認框照寫「附自己那份 PDF」',
    file: 'src/FiveStageCore.gs',
    find: "    attachLine: '附件：' + (names[decision.attachType] || decision.attachType)",
    replace: "    attachLine: '附件：' + names[ATTACH_TYPE.PERSONAL_PDF]",
    tests: ['tests/official_partial_send.test.js']
  },
  // ── 第六十三輪批次 G 組：改 Config 唔會自動清快取 ────────────────
  {
    id: 'g-onedit-any-sheet',
    why: '`onEdit` 改乜表都清 Config 快取——每改一格都要重讀 Config',
    file: 'src/Config.gs',
    find: '    if (!sheet || sheet.getName() !== SHEETS.CONFIG) return;',
    replace: '    if (!sheet) return;',
    tests: ['tests/config_onedit.test.js']
  },
  {
    id: 'g-onedit-no-reload',
    why: '`onEdit` 唔清快取'
      + '——DRY_RUN 改返 TRUE 之後五分鐘之內寄送路徑仍然讀到 FALSE',
    file: 'src/Config.gs',
    find: "    reloadConfigCache_();\n  } catch (err) {\n    log_('WARN', 'onEdit",
    replace: "  } catch (err) {\n    log_('WARN', 'onEdit",
    tests: ['tests/config_onedit.test.js']
  },
  // ── 第六十三輪批次 I 組：跨季「連續兩週」讀到未登記版本 ──────────
  {
    id: 'i-prior-unregistered',
    why: '`readPriorWeeks_()` 唔核對 `RosterVersions`'
      + '——一個寫咗一半嘅孤兒版本會被當成上一季嘅最終安排',
    file: 'src/Generator.gs',
    find: '    return registered[registeredVersionKey_(\n'
      + '      row[COLUMNS.ROSTER_ASSIGNMENTS.QUARTER_ID], row[COLUMNS.ROSTER_ASSIGNMENTS.VERSION_NO])] === true;',
    replace: '    return true;',
    tests: ['tests/prior_weeks_registered.test.js']
  },
  // ── 第六十三輪批次 J 組：孤兒版本（偵測 ＋ 受保護嘅清理）─────────
  {
    id: 'j-orphan-no-registry',
    why: '偵測唔理 `RosterVersions`，凡有派工紀錄就當孤兒'
      + '——清理工具會連已登記嘅版本一齊刪',
    file: 'src/OrphanVersions.gs',
    find: '    if (registered[registeredVersionKey_(quarterId, versionNo)]) return;\n'
      + '    touch(quarterId, versionNo).assignmentRows++;',
    replace: '    touch(quarterId, versionNo).assignmentRows++;',
    tests: ['tests/orphan_versions.test.js']
  },
  {
    id: 'j-cleanup-no-recheck',
    why: '執行嗰刻唔重新算——預覽之後有人登記咗某一版都照刪',
    file: 'src/OrphanVersions.gs',
    find: '  if (freshKeys !== planKeys) {',
    replace: '  if (false) {',
    tests: ['tests/orphan_versions.test.js']
  },
  {
    id: 'j-grid-only-missed',
    why: '淨係得一張 grid（冇派工紀錄）嘅孤兒搵唔到'
      + '——佢一樣會令下一次造版本撞名',
    file: 'src/OrphanVersions.gs',
    find: '    touch(m[1], m[2]).gridExists = true;',
    replace: '    if (byKey[registeredVersionKey_(m[1], m[2])]) touch(m[1], m[2]).gridExists = true;',
    tests: ['tests/orphan_versions.test.js']
  },
  // ── 第六十三輪批次 L 組：儲存確認畫面嘅違規行顯示英文 PostID ──────
  {
    id: 'l-plan-no-names',
    why: '儲存確認嘅違規唔補中文崗位名同人名'
      + '——現場：「儲存及寄出」確認畫面寫 FLOWER，冇人名',
    file: 'src/WebAppSaveConfirm.gs',
    find: '  const allViolations = decorateViolations_(rawViolations, context);',
    replace: '  const allViolations = rawViolations;',
    tests: ['tests/save_confirm_violation_names.test.js']
  },
  {
    id: 'l-rollback-no-names',
    why: '回退預覽嘅違規唔補中文崗位名——同儲存確認兩個講法',
    file: 'src/WebAppRollback.gs',
    find: '      quarterId, target, decorateViolations_(rawViolations, context));',
    replace: '      quarterId, target, rawViolations);',
    tests: ['tests/save_confirm_violation_names.test.js']
  },
  // ── 第六十三輪批次 M 組：第 1 步嘅掣指向另一季（正式上線季）──────
  {
    id: 'm-selected-redirects',
    why: '揀住嘅季度已生成就自動改指「最早未生成」嗰季'
      + '——現場：選單係 2028年4-6月，掣寫「生成2027年1-3月職事表」（正式上線季）',
    file: 'src/WebAppMainFlow.gs',
    find: '  } else if (selected) {',
    replace: '  } else if (false) {',
    tests: ['tests/main_flow_six_steps.test.js']
  },
  // ── 第六十三輪批次 N 組：錯字名稱提示指向不存在嘅位置 ──────────────
  {
    id: 'n-alias-dev-wording',
    why: '錯字提示寫返「下一輪才搬上來」——開發者用語，而且位置早已搬咗上嚟',
    file: 'src/ui/ScriptZone1.html',
    // 第七十五輪批次 CA 組：提示改為直接指去 NameAlias 工作表（「名單維護」整區拿走）
    find: "在試算表的「NameAlias」工作表加一行（原本的名字＋這個寫法），回來再按一次' }));",
    replace: "去「名單維護 ▸ 人員與電郵 ▸ 別名」加別名（下一輪才搬上來，暫時請用試算表的 NameAlias 工作表）' }));",
    tests: ['tests/ui_no_dev_wording.test.js']
  },
  // ── 第六十三輪批次 O 組：Google 暫時性錯誤 ───────────────────────────
  {
    id: 'o-read-no-retry',
    why: '唯讀呼叫撞到 Google 暫時性錯誤唔重試——幹事見到一句英文，而重試一次就得',
    file: 'src/ui/Script.html',
    // 第一百一十五輪批次 WC 組：外面多了 withLoadTimeout_，find 對準新位置
    find: '    return withLoadTimeout_(withTransientRetry_(() => callServerRaw_(fnName, ...args)), fnName);',
    replace: '    return withLoadTimeout_(callServerRaw_(fnName, ...args), fnName);',
    tests: ['tests/transient_retry.test.js']
  },
  {
    id: 'o-retry-any-error',
    why: '乜錯都重試——一個真錯誤會被做多一次，而且延遲幹事見到原因',
    file: 'src/ui/Script.html',
    find: '      if (!isTransientServerError_(err)) throw err;\n',
    replace: '',
    tests: ['tests/transient_retry.test.js']
  },
  {
    id: 'o-modal-english',
    why: '暫時性錯誤嘅彈窗照顯示英文技術訊息做第一句',
    file: 'src/ui/Script.html',
    // 第一百一十六輪批次 XA／XB 組：改動之後 find 過期，對準新位置
    find: "    } else if (!parsed && isTransientServerError_(err)) {",
    replace: "    } else if (false) {",
    tests: ['tests/transient_retry.test.js']
  },
  // ── 第六十三輪批次 R 組：重發確認框用 hash 基準，上次冇收到嘅人當成「改咗」──
  {
    id: 'r-no-hash-is-changed',
    why: '冇舊 hash 都當「安排改咗」——現場：只寄咗 2 位，確認框寫「這 54 個人的安排改了」',
    file: 'src/ResendFlow.gs',
    find: '  return !!(c && c.oldHash) && c.oldHash !== c.newHash;',
    replace: '  return !!c && c.oldHash !== c.newHash;',
    tests: ['tests/resend_partial_baseline.test.js']
  },
  {
    id: 'r-ui-title-total',
    why: '確認框標題照用總數——上次冇收到嘅人都算入「安排改了」',
    file: 'src/ui/ScriptZone1.html',
    // 第六十六輪批次 AE 組：數字改由 countResendWillSendKinds_(g.willSend) 出，突變跟住搬
    find: "    const kinds = countResendWillSendKinds_(g.willSend);",
    replace: "    const kinds = { changed: plan.changed.length, notReceived: 0 };",
    tests: ['tests/resend_partial_baseline.test.js', 'tests/resend_confirm_kind_tags.test.js']
  },
  {
    id: 'r-ui-no-split',
    why: '確認框唔分兩段——上次冇收到嘅人都放入「真的想改這麼多人」嗰句警告',
    file: 'src/ui/ScriptZone1.html',
    find: '      (c.arrangementChanged === false ? out.notReceived : out.changed).push(c);',
    replace: '      out.changed.push(c);',
    tests: ['tests/resend_partial_baseline.test.js']
  },
  {
    id: 'r-dash-total',
    why: '狀態卡掣 4 文字照用總數——講「有 54 個人的安排改了」',
    file: 'src/WebAppDashboard.gs',
    find: '    ? s.arrangementChangedCount : s.changedPersonCount;',
    replace: '    ? s.changedPersonCount : s.changedPersonCount;',
    tests: ['tests/resend_partial_baseline.test.js']
  },
  // ── 第六十三輪批次 T 組第 2、3 點：畫面文字 ──────────────────────────
  {
    id: 't-busy-fixed-secs',
    why: '等候牌照講「通常要三十幾秒」——儲存實測 70–160 秒、PDF 約 10 分鐘，幹事以為壞咗',
    file: 'src/ui/Script.html',
    find: "  const BUSY_SLOW_HINT_TEXT = '系統仍在處理。有些步驟要等幾分鐘，請不要關掉這一頁。';",
    replace: "  const BUSY_SLOW_HINT_TEXT = '這一步通常要三十幾秒，不要關掉這一頁。';",
    tests: ['tests/ui_wording_t_group.test.js']
  },
  {
    id: 't-rollback-irreversible',
    why: '回退確認框用返預設「這個動作不可逆」——同一個框又話「仍然可以再回去」',
    file: 'src/ui/ScriptRollback.html',
    find: "      typingHint: '確定的話，請在下面輸入「' + CONFIRM_PHRASE + '」兩個字：',\n",
    replace: '',
    tests: ['tests/ui_wording_t_group.test.js']
  },
  // ── 第六十三輪批次 S 組：第 2 步提示同寄出閘讀到唔同嘅未儲存改動（重現測試＋診斷）──
  {
    id: 's-dash-reads-other-ver',
    why: '狀態卡讀咗另一個版本嘅 grid——第 2 步寫「未偵測到」而寄出閘攔到 1 格',
    file: 'src/WebAppDashboard.gs',
    find: '  const unsaved = readDashboardUnsavedState_(quarterId, versionNo);',
    replace: '  const unsaved = readDashboardUnsavedState_(quarterId, Math.max(0, versionNo - 1));',
    tests: ['tests/dashboard_unsaved_consistency.test.js']
  },
  {
    id: 's-diag-not-logged',
    why: '成功讀到都唔寫診斷 log——下次現場再撞到就冇嘢可以對照',
    file: 'src/WebAppDashboard.gs',
    find: '  logDashboardUnsavedDiag_(quarterId, versionNo, state, diagStartedAtMs, skippedIncompleteCount);\n',
    replace: '',
    tests: ['tests/dashboard_unsaved_consistency.test.js']
  },
  // ── 第六十四輪批次 U 組：寄出彈窗收件摘要加起來多過總數 ───────────────
  {
    id: 'u-join-plus',
    why: '收件摘要用「＋」串各組——令人以為係加數（5＋6＋2＝13，總數 6）',
    file: 'src/ui/ScriptSendPaper.html',
    find: "      + (bits.length > 0 ? ('：' + bits.join('、')) : '')",
    replace: "      + (bits.length > 0 ? ('：' + bits.join(' ＋ ')) : '')",
    tests: ['tests/send_selection_sentence.test.js']
  },
  {
    id: 'u-count-twice',
    why: '一個人喺每一組都數一次——各組加埋多過總數',
    file: 'src/ui/ScriptSendPaper.html',
    find: '      const n = keys.filter((k) => !counted[k] && byKey[k]',
    replace: '      const n = keys.filter((k) => byKey[k]',
    tests: ['tests/send_selection_sentence.test.js']
  },
  // ── 第六十四輪批次 V 組：改動後重發為「不會收到信的人」產生個人 PDF ────
  {
    id: 'v-api-all-changed',
    why: '產生 PDF 照用全部 changedList——幹事只揀 3 位卻要等五十多人（約 10 分鐘）',
    file: 'src/WebAppFlow.gs',
    find: '    quarterId, changed.versionNo, changed.changedList, pdfTargets);',
    replace: '    quarterId, changed.versionNo, changed.changedList);',
    tests: ['tests/resend_pdf_targets.test.js']
  },
  {
    id: 'v-no-picked-filter',
    why: '要產 PDF 嘅名單唔跟收件範圍，直接用 changedList',
    file: 'src/ResendFlow.gs',
    find: '  return resolveResendTargetPersonIds_(context, decision, changedPersonIds || [], true)\n',
    replace: '  return (changedPersonIds || []).slice()\n',
    tests: ['tests/resend_pdf_targets.test.js']
  },
  {
    id: 'v-no-assign-intersect',
    why: '拆走「這一版有派工」嘅交集——零派工嘅人亦被叫去產 PDF',
    file: 'src/ResendFlow.gs',
    find: '      return ((context.assignmentsByPerson || {})[id] || []).length > 0;',
    replace: '      return true;',
    tests: ['tests/resend_pdf_targets.test.js']
  },
  {
    id: 'v-ignore-attach-type',
    why: '附件揀咗「不附」仍然產生個人 PDF',
    file: 'src/ResendFlow.gs',
    find: '  if (decision.attachType !== ATTACH_TYPE.PERSONAL_PDF) return [];\n',
    replace: '',
    tests: ['tests/resend_pdf_targets.test.js']
  },
  {
    id: 'v-preview-writes-reason',
    why: '預覽順手寫 notifyReasonByPerson——「看一眼」改變咗「做出來」嘅結果',
    file: 'src/ResendFlow.gs',
    find: '  return resolveResendTargetPersonIds_(context, decision, changedPersonIds || [], true)\n',
    replace: '  return resolveResendTargetPersonIds_(context, decision, changedPersonIds || [], false)\n',
    tests: ['tests/resend_pdf_targets.test.js']
  },
  {
    id: 'v-empty-falls-back',
    why: '指定空名單時退回全部 changedList——「不附」會變成全部重產',
    file: 'src/FiveStageCore.gs',
    find: '  const peopleNeedingPdf = Array.isArray(pdfPersonIds)',
    replace: '  const peopleNeedingPdf = (Array.isArray(pdfPersonIds) && pdfPersonIds.length > 0)',
    tests: ['tests/resend_pdf_targets.test.js']
  },
  {
    id: 'v-ui-no-send-opts',
    why: '前端產生 PDF 嗰個呼叫唔傳 sendOpts——後端睇唔到幹事揀咗邊個',
    file: 'src/ui/ScriptZone1.html',
    find: "callServerMutating('apiStep5GeneratePdfs', currentQuarterId, releaseText, sendOpts);",
    replace: "callServerMutating('apiStep5GeneratePdfs', currentQuarterId, releaseText);",
    tests: ['tests/resend_pdf_targets.test.js']
  },
  // ── 第六十五輪批次 W 組：補寄唔補產生缺嘅個人 PDF，完成窗吞掉缺件 ──
  {
    id: 'w-exec-no-pdf-guard',
    why: '拆走後端「缺個人 PDF 就唔寄」——現場：預覽 53 位，寄出 4 封，'
      + '49 位 ERROR_PDF_MISSING，完成窗淨係出綠色',
    file: 'src/MakeupSend.gs',
    find: '  if (pdfGaps.people.length > 0) {\n    const gapErr',
    replace: '  if (false) {\n    const gapErr',
    tests: ['tests/makeup_pdf_gap.test.js']
  },
  {
    id: 'w-gaps-all-people',
    why: '缺件名單唔限於這一次要寄嘅人——唔關事嘅人都要等佢哋嘅 PDF（V 組原則）',
    file: 'src/MakeupSend.gs',
    find: '  const pick = function (p) { return !!wanted[p.personId]; };',
    replace: '  const pick = function () { return true; };',
    tests: ['tests/makeup_pdf_gap.test.js']
  },
  {
    id: 'w-plan-no-gap-gate',
    why: '預覽有缺件都照畀〔確定補寄〕——撳落去就係現場嗰 49 位收唔到',
    file: 'src/ui/ScriptZone4.html',
    find: '    if (plan.pdfGaps && plan.pdfGaps.count > 0) {',
    replace: '    if (false) {',
    tests: ['tests/makeup_pdf_gap.test.js']
  },
  {
    id: 'w-result-no-missing-cnt',
    why: '完成窗唔顯示「PDF 缺件 N」——現場就係只寫「失敗 0」',
    file: 'src/ui/ScriptZone4.html',
    find: "        text: '失敗 ' + failed + '　PDF 失敗 ' + errorPdf + '　PDF 缺件 ' + missing,",
    replace: "        text: '失敗 ' + failed,",
    tests: ['tests/makeup_pdf_gap.test.js']
  },
  {
    id: 'w-result-no-conclusion',
    why: '有缺件都冇結論句——幹事以為補寄完成，49 位一封都冇收到',
    file: 'src/ui/ScriptZone4.html',
    find: '    if (missing > 0) {',
    replace: '    if (false) {',
    tests: ['tests/makeup_pdf_gap.test.js']
  },
  {
    id: 'w-api-drops-missing',
    why: '網頁執行入口唔回傳 errorPdfMissing——畫面想顯示都冇數',
    file: 'src/WebAppZone4.gs',
    find: '      errorPdfMissing: result.errorPdfMissing,\n',
    replace: '',
    tests: ['tests/makeup_pdf_gap.test.js']
  },
  // ── 第六十五輪批次 X 組：「收過沒有」有兩個定義 ─────────────────────
  {
    id: 'x-index-official-only',
    why: '「收過」返返去只睇 OFFICIAL——現場：改動後重發收過第 3 版嘅兩位，'
      + '補寄預覽照列「還沒有收到」，照撳會收兩次',
    file: 'src/MakeupSend.gs',
    find: '    ? [MAIL_STAGES.OFFICIAL, MAIL_STAGES.RESEND]',
    replace: '    ? [MAIL_STAGES.OFFICIAL]',
    tests: ['tests/notice_received_index.test.js']
  },
  {
    id: 'x-reach-own-official',
    why: '狀態卡自己另外只睇 OFFICIAL——同補寄講兩個唔同嘅「已收」數',
    file: 'src/FiveStageCore.gs',
    find: '  const received = buildQuarterNoticeReceivedIndex_(quarterId, MAIL_STAGES.OFFICIAL);',
    replace: '  const received = buildSendStatusByRecipient_('
      + 'readSheet_(SHEETS.SEND_LOG), quarterId, MAIL_STAGES.OFFICIAL);',
    tests: ['tests/notice_received_index.test.js']
  },
  {
    id: 'x-plan-own-official',
    why: '補寄預覽自己另外只睇 OFFICIAL',
    file: 'src/MakeupSend.gs',
    find: '  const recordByKey = buildQuarterNoticeReceivedIndex_(quarterId, stage);',
    replace: '  const recordByKey = buildSendStatusByRecipient_(readSheet_(SHEETS.SEND_LOG), quarterId, stage);',
    tests: ['tests/notice_received_index.test.js']
  },
  {
    id: 'x-review-counts-resend',
    why: '審閱信嘅補寄連正式／重發都當收過——審閱信係另一封信',
    file: 'src/MakeupSend.gs',
    find: '    : [stage];',
    replace: '    : [stage, MAIL_STAGES.RESEND, MAIL_STAGES.OFFICIAL];',
    tests: ['tests/notice_received_index.test.js']
  },
  // ── 第六十五輪批次 AA 組：逐行刪除，有超時風險 ─────────────────────
  {
    id: 'aa-runs-per-row',
    why: '唔合併連續區段，一行一次 deleteRows——現場：2184 行用咗 30 多分鐘',
    file: 'src/Utils.gs',
    find: '    if (last && r === last.start + last.count) last.count++;',
    replace: '    if (false) last.count++;',
    tests: ['tests/delete_rows_in_runs.test.js']
  },
  {
    id: 'aa-runs-top-down',
    why: '由上而下刪區段——刪咗上面一段，下面嗰幾段嘅行號全部移位，刪錯行',
    file: 'src/Utils.gs',
    find: '  for (let i = runs.length - 1; i >= 0; i--) {',
    replace: '  for (let i = 0; i < runs.length; i++) {',
    tests: ['tests/delete_rows_in_runs.test.js']
  },
  {
    id: 'aa-reset-per-row',
    why: '重設季度返返去逐行 deleteRow——撞 Apps Script 時間上限，停喺半途',
    file: 'src/QuarterReset.gs',
    find: '    return deleteSheetRowsInRuns_(sheet, targetRows);',
    replace: '    targetRows.sort(function (a, b) { return b - a; });\n'
      + '    targetRows.forEach(function (r) { sheet.deleteRow(r); });\n'
      + '    return targetRows.length;',
    tests: ['tests/delete_rows_in_runs.test.js']
  },
  // ── 第六十五輪批次 Y 組：改動後重發確認框逐個列出全部未收人 ───────
  {
    id: 'y-notrecv-listed',
    why: '上次冇收到、這一次都唔寄嘅人逐個列出——現場：54 位逐行，要捲好長先見到輸入格',
    file: 'src/WebAppGuards.gs',
    find: '    if (c.arrangementChanged === false) {\n      notReceivedNotSentNames.push',
    replace: '    if (false) {\n      notReceivedNotSentNames.push',
    tests: ['tests/resend_confirm_groups.test.js']
  },
  {
    id: 'y-willsend-from-changed',
    why: '最上面一段列成個「有改動」名單而唔係這一次會寄嘅人——接手人又會藏喺幾十人入面',
    file: 'src/ui/ScriptZone1.html',
    find: '    g.willSend.forEach((c) => list.appendChild(resendConfirmPersonItem(c, false)));',
    replace: '    (plan.changed || []).forEach((c) => list.appendChild(resendConfirmPersonItem(c, false)));',
    tests: ['tests/resend_confirm_groups.test.js']
  },
  {
    id: 'y-no-change-notes',
    why: '冇舊 hash 嘅人唔帶版本比較——接手人淨係見「現在：…」，睇唔出改咗乜',
    file: 'src/WebAppGuards.gs',
    find: '      changeNotes: (c.personId && notes[c.personId]) ? notes[c.personId].slice() : []',
    replace: '      changeNotes: []',
    tests: ['tests/resend_confirm_groups.test.js']
  },
  {
    id: 'y-names-not-collapsed',
    why: '未收人嘅名單攤開——同一個長名單問題返返嚟',
    file: 'src/ui/ScriptZone1.html',
    find: "      const names = make('details', {}, [make('summary', { text: '顯示名單' })]);",
    replace: "      const names = make('div', {}, [make('div', { text: '顯示名單' })]);",
    tests: ['tests/resend_confirm_groups.test.js']
  },
  // ── 第六十五輪批次 Z 組：替補人選永遠揀 PersonID 最細嗰個 ──────────
  {
    id: 'z-rank-by-id-only',
    why: '替補返返去按 PersonID 揀第一個——現場兩次都揀咗同日做主席嘅人去做司事',
    file: 'src/FineTune.gs',
    find: '  const pool = ranking.order;',
    replace: '  const pool = (context.eligibility.byPost[violation.postId] || []).slice().sort();',
    tests: ['tests/replacement_ranking.test.js']
  },
  {
    id: 'z-ignore-same-day',
    why: '唔理同日有冇其他崗位——一人一日兩個崗位',
    file: 'src/FineTune.gs',
    find: '  const busy = function (id) { return sameDay[id] && sameDay[id].length > 0 ? 1 : 0; };',
    replace: '  const busy = function () { return 0; };',
    tests: ['tests/replacement_ranking.test.js']
  },
  {
    id: 'z-ignore-load',
    why: '唔理這一季格數——替補永遠落喺同一批人身上',
    file: 'src/FineTune.gs',
    find: '    const dq = (quarterCount[a] || 0) - (quarterCount[b] || 0);',
    replace: '    const dq = 0;',
    tests: ['tests/replacement_ranking.test.js']
  },
  {
    id: 'z-partner-is-busy',
    why: '主席兼報告嘅拍檔崗位都當「同日有其他崗位」——規則鼓勵嘅配搭被推到最後',
    file: 'src/FineTune.gs',
    find: '    if (partner && s.postId === partner) return;\n',
    replace: '',
    tests: ['tests/replacement_ranking.test.js']
  },
  {
    id: 'z-no-same-day-note',
    why: '揀咗同日有崗位嘅人都唔講——幹事唔知一人一日做兩樣',
    file: 'src/FineTune.gs',
    find: '    const sameDayNote = describeSameDayDuty_(name, sameDayPostIds, context);',
    replace: "    const sameDayNote = '';",
    tests: ['tests/replacement_ranking.test.js']
  },
  {
    id: 'z-save-no-note-call',
    why: '儲存完成畫面唔標「同日亦擔任」——申報帶嚟嘅雙崗位靜靜過咗',
    file: 'src/WebAppSaveConfirm.gs',
    find: '    noteRequestSameDayDuties_(fromRequests, diffs, quarterId, newVersionNo, postNames);\n',
    replace: '',
    tests: ['tests/replacement_ranking.test.js']
  },
  // ── 第六十五輪批次 AB 組：四個細位 ───────────────────────────────
  {
    id: 'ab-api-no-quarter-note',
    why: '後端唔再把 quarterNote 帶去前端——儲存確認畫面唔知嗰筆係按日期認出季度',
    file: 'src/WebAppFlow.gs',
    find: "    quarterNote: r.quarterNote || ''",
    replace: "    quarterNote: ''",
    tests: ['tests/ab_ui_details.test.js']
  },
  {
    id: 'ab-row-no-quarter-note',
    why: '「會自動套用的修改申報」嗰行唔顯示「（QuarterID 空白，按日期判斷為…）」',
    file: 'src/ui/ScriptZone1.html',
    find: "        + (r.quarterNote ? '（' + r.quarterNote + '）' : ''),",
    replace: "        + '',",
    tests: ['tests/ab_ui_details.test.js']
  },
  {
    id: 'ab-step1-stale-count',
    why: '第 1 步「現時有 N 個版本」用返快取——儲存新版本之後唔更新',
    file: 'src/ui/ScriptMainFlow.html',
    find: '      t.versionCount = Number(d.latestVersion.versionNo) + 1;',
    replace: '      t.versionCount = t.versionCount;',
    tests: ['tests/ab_ui_details.test.js']
  },
  {
    id: 'ab-busy-over-result',
    why: '開咗結果窗都等刷新完先收處理中牌——「寄送中」疊住補寄完成窗成分鐘',
    file: 'src/ui/Script.html',
    find: '      if (resultShown) busyHide();',
    replace: '      if (false) busyHide();',
    tests: ['tests/ab_ui_details.test.js']
  },
  // ── 第六十六輪批次 AC 組：個人 PDF 產生失敗唔可以被吞咗 ──────────
  {
    id: 'ac-failed-counted-ok',
    why: '失敗嗰份照計入 generatedCount——自測 S08 報「59／59」而 Drive 淨係 58 個檔',
    file: 'src/PdfBatch.gs',
    find: '    } else if (!outcome.error) {',
    replace: '    } else {',
    tests: ['tests/pdf_failure_not_swallowed.test.js']
  },
  {
    id: 'ac-no-auto-retry',
    why: '一批做完唔再自動試失敗嗰幾份——暫時性匯出錯誤要幹事自己撳',
    file: 'src/PdfBatch.gs',
    find: '  for (let i = 0; i < failedIds.length; i++) {',
    replace: '  for (let i = 0; i < 0; i++) {',
    tests: ['tests/pdf_failure_not_swallowed.test.js']
  },
  {
    id: 'ac-retry-ignored',
    why: '再試成功都當失敗——errors 唔清走、generatedCount 唔加',
    file: 'src/PdfBatch.gs',
    find: '    if (outcome.error) continue;',
    replace: '    continue;',
    tests: ['tests/pdf_failure_not_swallowed.test.js']
  },
  {
    id: 'ac-api-drops-errors',
    why: '全體版 Web API 回傳冇 failedCount／errors——前端同自測機見唔到失敗',
    file: 'src/WebAppZone4.gs',
    find: '    pdfBatchClientFields_(result));',
    replace: '    {});',
    tests: ['tests/pdf_failure_not_swallowed.test.js']
  },
  {
    id: 'ac-makeup-drops-errors',
    why: '補寄用嘅指定人版 API 回傳冇 failedCount／errors',
    file: 'src/WebAppZone4.gs',
    find: '    }, pdfBatchClientFields_(result));',
    replace: '    }, {});',
    tests: ['tests/pdf_failure_not_swallowed.test.js']
  },
  {
    id: 'ac-resend-drops-errors',
    why: '改動後重發嘅 PDF API 回傳冇 failedCount／errors',
    file: 'src/WebAppFlow.gs',
    find: '  }, pdfBatchClientFields_(pdfResult));',
    replace: '  }, {});',
    tests: ['tests/pdf_failure_not_swallowed.test.js']
  },
  {
    id: 'ac-ui-failed-is-done',
    why: '完成窗有失敗都照出「已完成 N / N」綠色——拆走失敗分支',
    file: 'src/ui/ScriptZone1.html',
    find: '    if (failed.length > 0) {\n      const names',
    replace: '    if (false) {\n      const names',
    tests: ['tests/pdf_batch_tally_ui.test.js']
  },
  {
    id: 'ac-resend-sends-anyway',
    why: '改動後重發：PDF 有失敗都照寄——寄出去嗰幾位 ERROR_PDF_MISSING 而完成窗唔講',
    file: 'src/ui/ScriptZone1.html',
    find: "    if (pdfOutcome.kind === 'FAILED') {",
    replace: '    if (false) {',
    tests: ['tests/pdf_batch_tally_ui.test.js']
  },
  {
    id: 'ac-selftest-green',
    why: '自測 S08 有失敗都報綠——紅燈跑去下游 S09，S10／S11 被擋住',
    file: 'src/SelfTestRunner.gs',
    find: '  if (failedCount > 0) {',
    replace: '  if (false) {',
    tests: ['tests/pdf_failure_not_swallowed.test.js']
  },
  // ── 第六十六輪批次 AD 組：「先產生 PDF」完成窗報整次操作嘅累計 ────
  {
    id: 'ad-total-last-only',
    why: '開頭人數取最後一次回傳——補寄 48 位分三輪，完成窗寫「8 / 8」',
    file: 'src/ui/ScriptZone1.html',
    find: '    if (tally.total === null) tally.total = Number(res.totalPeople) || 0;',
    replace: '    tally.total = Number(res.totalPeople) || 0;',
    tests: ['tests/pdf_batch_tally_ui.test.js']
  },
  {
    id: 'ad-generated-last-only',
    why: '新產生份數唔累加（取最後一次）——完成窗「新產生 8 份」',
    file: 'src/ui/ScriptZone1.html',
    find: '    tally.generated += Number(res.callGeneratedCount !== undefined\n      ? res.callGeneratedCount : res.generatedCount) || 0;',
    replace: '    tally.generated = Number(res.generatedCount) || 0;',
    tests: ['tests/pdf_batch_tally_ui.test.js']
  },
  {
    id: 'ad-call-not-delta',
    why: '後端交出嘅「呢一次增量」其實係累計——前端累加就會多算',
    file: 'src/PdfBatch.gs',
    find: '    callGeneratedCount: (progress.generatedCount || 0) - before.generated,',
    replace: '    callGeneratedCount: progress.generatedCount || 0,',
    tests: ['tests/pdf_failure_not_swallowed.test.js']
  },
  // ── 第六十六輪批次 AE 組：重發確認框兩個數字要一致 ────────────
  {
    id: 'ae-no-kind-tag',
    why: '確認框每人旁邊唔標「安排改了」／「上次沒有收到」',
    file: 'src/ui/ScriptZone1.html',
    find: "    if (kind) head.appendChild(make('span', { text: kind, className: 'tag' }));",
    replace: '    if (false) head.appendChild(null);',
    tests: ['tests/resend_confirm_kind_tags.test.js']
  },
  {
    id: 'ae-kind-not-listed',
    why: '「上次沒有收到」嘅人唔計入段首句（又變返 1 同 2 對唔上）',
    file: 'src/ui/ScriptZone1.html',
    find: "      else if (k === '上次沒有收到') out.notReceived++;",
    replace: '      else if (k === "x") out.notReceived++;',
    tests: ['tests/resend_confirm_kind_tags.test.js']
  },
  // ── 第六十七輪批次 AK 組：未獲授權頁面只講中性句子 ────────────
  {
    id: 'ak-disabled-old-text',
    why: '停用頁又提 Config／WEBAPP_ENABLED——事奉人員見到內部設定名稱',
    file: 'src/WebApp.gs',
    find: '    return renderWebAppDisabledPage_();',
    replace: "    return HtmlService.createHtmlOutput('<p>請在 Config 工作表把 WEBAPP_ENABLED 設為 TRUE</p>').setTitle('x');",
    tests: ['tests/webapp_neutral_pages.test.js']
  },
  {
    id: 'ak-forbidden-old-text',
    why: '無權限頁又叫人「在 Config 工作表加入你的電郵」',
    file: 'src/WebApp.gs',
    find: '    return renderWebAppForbiddenPage_();',
    replace: "    return HtmlService.createHtmlOutput('<p>請聯絡管理員在 Config 工作表加入你的電郵</p>').setTitle('x');",
    tests: ['tests/webapp_neutral_pages.test.js']
  },
  {
    id: 'ak-no-current-email',
    why: '已登入嘅幹事見唔到「（目前登入：…）」——用錯帳戶都唔知',
    file: 'src/WebApp.gs',
    find: "      + (escaped ? '<p>（目前登入：' + escaped + '）</p>' : '')",
    replace: "      + ''",
    tests: ['tests/webapp_neutral_pages.test.js']
  },
  // ── 第六十七輪批次 AG 組：放行整季記住 ──────────────────────────
  {
    id: 'ag-mainflow-no-log',
    why: '主流程放行唔寫機器可讀紀錄（拆走第 1 點）——每次儲存都要重新打字',
    file: 'src/WebAppSaveConfirm.gs',
    find: "      logHardViolationRelease_(quarterId, 'apiSaveAndConfirmExecute（儲存：勾選保留）',\n        plan.violations.kept, created.versionNo);",
    replace: '      void 0;',
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ag-no-version-line',
    why: '放行紀錄唔寫版本——畫面講唔出「第 X 版放行」',
    file: 'src/FourStageFlow.gs',
    find: "        ? '' : '\\n' + HARD_RELEASE_VERSION_PREFIX + Number(versionNo))",
    replace: "        ? '' : '')",
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ag-legacy-ignored',
    why: '唔認主流程舊格式放行紀錄——第五十三至六十六輪放行過嘅全部要重新打字',
    file: 'src/HardViolationClass.gs',
    find: '  const mainFlowLegacy = readMainFlowLegacyReleasedInfo_(auditRows, quarterId);',
    replace: '  const mainFlowLegacy = {};',
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ag-legacy-no-person',
    why: '舊格式紀錄唔用紀錄上嗰一版核對、改用最新版——指向舊版本嗰格另一個人都當已放行',
    file: 'src/HardViolationClass.gs',
    find: "      const personId = personByVersionCell[versionNo + '|' + m[1] + '|' + m[2] + '|' + m[3]];",
    replace: "      const personId = personByVersionCell[findLatestVersionNo_(quarterId) + '|' + m[1] + '|' + m[2] + '|' + m[3]];",
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ag-suggest-releasd-off',
    why: '「請系統幫我調整」唔認已放行——建議改走幹事放行咗嘅格',
    file: 'src/SuggestionSheet.gs',
    find: '    const releasedItem = isReleased(violation);',
    replace: '    const releasedItem = null;',
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ag-api-no-released',
    why: '回前端嗰陣唔帶 released——畫面照畫勾選框',
    file: 'src/SuggestionSheet.gs',
    find: '        released: u.released === true,',
    replace: '        released: false,',
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ag-ui-released-cb',
    why: '結果窗已放行嘅格照畫勾選框、冇「已放行」標籤',
    file: 'src/ui/ScriptSuggestion.html',
    find: "            + (u.released ? ('（已放行'",
    replace: "            + (false ? ('（已放行'",
    tests: ['tests/hard_release_remembered.test.js']
  },
  // ── 第六十七輪批次 AH 組：寄出前講空格 ──────────────────────────
  {
    id: 'ah-blank-not-counted',
    why: '寄出前唔數空格——事奉人員收到有空格嘅表而幹事冇被提醒',
    file: 'src/SendWarnings.gs',
    find: '    const blanks = listGenuineBlankCells_(state, context).map(function (b) {',
    replace: '    const blanks = [].map(function (b) {',
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ah-step2-no-warn',
    why: '寄審閱確認框冇空格／已放行資料',
    file: 'src/FiveStageCore.gs',
    find: "    alreadySentCount: countAlreadySentForStage_(quarterId, versionNo, MAIL_STAGES.REVIEW),\n    // 第六十七輪批次 AG／AH 組：空格同已放行嘅違反（三個寄出確認框同一支）\n    sendWarnings: summariseVersionSendWarnings_(quarterId, versionNo)",
    replace: "    alreadySentCount: countAlreadySentForStage_(quarterId, versionNo, MAIL_STAGES.REVIEW),\n    sendWarnings: { blank: { count: 0, items: [], moreCount: 0 }, released: { count: 0, items: [], moreCount: 0 }, error: '' }",
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ah-step4-no-warn',
    why: '正式發出確認框冇空格／已放行資料',
    file: 'src/FiveStageCore.gs',
    find: "    alreadySentCount: countAlreadySentForStage_(quarterId, versionNo, MAIL_STAGES.OFFICIAL),\n    // 第六十七輪批次 AG／AH 組\n    sendWarnings: summariseVersionSendWarnings_(quarterId, versionNo)",
    replace: "    alreadySentCount: countAlreadySentForStage_(quarterId, versionNo, MAIL_STAGES.OFFICIAL),\n    sendWarnings: { blank: { count: 0, items: [], moreCount: 0 }, released: { count: 0, items: [], moreCount: 0 }, error: '' }",
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ah-step5-no-warn',
    why: '改動後重發確認框冇空格／已放行資料',
    file: 'src/WebAppFlow.gs',
    find: '    sendWarnings: summariseVersionSendWarnings_(quarterId, changedPlan.versionNo)',
    replace: "    sendWarnings: { blank: { count: 0, items: [], moreCount: 0 }, released: { count: 0, items: [], moreCount: 0 }, error: '' }",
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ah-dashboard-no-warn',
    why: '狀態卡冇空格／已放行資料',
    file: 'src/WebAppDashboard.gs',
    // 第九十三輪批次 TF 組：先算好再放進回傳值
    find: '  const sendWarnings = versionExists ? summariseVersionSendWarnings_(quarterId, versionNo)',
    replace: '  const sendWarnings = !versionExists ? summariseVersionSendWarnings_(quarterId, versionNo)',
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ah-ui-no-blank-head',
    why: '畫面唔講「這一版還有 N 格沒有人」',
    file: 'src/ui/Script.html',
    find: "          text: '⚠ 這一版還有 ' + blank.count + ' 格沒有人，收到的人會看到空格。',",
    replace: "          text: '',",
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ah-ui-no-released-head',
    why: '畫面唔講「這一季有 N 格是你放行的違反規則安排」',
    file: 'src/ui/Script.html',
    find: "          text: '這一季有 ' + released.count + ' 格是你放行的違反規則安排。',",
    replace: "          text: '',",
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ah-review-box-no-call',
    why: '寄審閱確認框唔叫共用函式——三個框各自一套',
    file: 'src/ui/ScriptZone1.html',
    // 第九十七輪批次 XC 組：兩行之間多了審閱版日曆檔一句，find 改為對準那一行本身
    find: "      nodes.push(para(REVIEW_NO_ICS_TEXT, 'muted'));\n      // 第六十七輪批次 AG／AH 組：空格同已放行（三個確認框同一支）\n      buildSendWarningNodes(preview.sendWarnings).forEach((n) => nodes.push(n));",
    replace: "      nodes.push(para(REVIEW_NO_ICS_TEXT, 'muted'));",
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ah-resend-box-no-call',
    why: '改動後重發確認框唔叫共用函式',
    file: 'src/ui/ScriptZone1.html',
    find: "    // 第六十七輪批次 AG／AH 組：空格同已放行（三個確認框同一支）\n    buildSendWarningNodes(plan.sendWarnings).forEach((n) => nodes.push(n));\n",
    replace: '',
    tests: ['tests/hard_release_remembered.test.js']
  },
  // ── 第六十七輪批次 AI 組：改完名單要知道哪幾格要重排 ────────────
  {
    id: 'ai-batch-no-impact',
    why: '名單維護儲存完唔算受影響格——幹事唔知要重排',
    file: 'src/WebAppEligibility.gs',
    find: '    eligibilityImpact: q ? summariseEligibilityImpact_(q) : null };\n}',
    replace: '    eligibilityImpact: null };\n}',
    tests: ['tests/eligibility_impact.test.js']
  },
  {
    id: 'ai-wrong-rule',
    why: '只睇錯咗嘅規則——永遠 0 格',
    file: 'src/SendWarnings.gs',
    find: '      return v.ruleId === RULE_IDS.ELIGIBILITY;',
    replace: '      return v.ruleId !== RULE_IDS.ELIGIBILITY;',
    tests: ['tests/eligibility_impact.test.js']
  },
  {
    id: 'ai-apply-no-impact',
    why: '開季前第 0 步套用名單唔帶受影響格',
    file: 'src/EligibilitySheetEditor.gs',
    find: '    eligibilityImpact: summariseEligibilityImpact_(quarterId),',
    replace: "    eligibilityImpact: { versionNo: -1, count: 0, items: [], moreCount: 0, error: '' },",
    tests: ['tests/eligibility_impact.test.js']
  },
  {
    id: 'ai-dashboard-no-impact',
    why: '狀態卡／第 2 步唔帶受影響格——兩個數字對唔上',
    file: 'src/WebAppDashboard.gs',
    // 第九十三輪批次 TF 組：先算好再放進回傳值
    find: '  const eligibilityImpact = versionExists ? summariseEligibilityImpact_(quarterId)',
    replace: '  const eligibilityImpact = !versionExists ? summariseEligibilityImpact_(quarterId)',
    tests: ['tests/eligibility_impact.test.js']
  },
  {
    id: 'ai-ui-no-head',
    why: '畫面唔講「名單改了之後，這一版有 N 格的人已經不在該崗位的名單上」',
    file: 'src/ui/Script.html',
    find: "            ? ('名單改了之後，這一版有 ' + impact.count + ' 格的人已經不在該崗位的名單上。')",
    replace: "            ? ('')",
    tests: ['tests/eligibility_impact.test.js']
  },
  {
    id: 'ai-ui-no-button',
    why: '結果窗冇〔請系統幫我調整〕出口',
    file: 'src/ui/Script.html',
    find: "      if (withButton) {\n        box.appendChild(make('div', { className: 'row' }, [\n          button('請系統幫我調整', () => { closeModal(); openBuildSuggestion(); }, '')\n        ]));\n      }",
    replace: '',
    tests: ['tests/eligibility_impact.test.js']
  },
  {
    id: 'ai-zone3-no-quarter',
    why: '名單維護儲存唔傳季度——後端算唔到、結果窗永遠唔出',
    file: 'src/ui/ScriptZone3.html',
    find: "          const res = await callServerMutating('apiSaveEligibilityBatch', changes, currentQuarterId);",
    replace: "          const res = await callServerMutating('apiSaveEligibilityBatch', changes);",
    tests: ['tests/eligibility_impact.test.js']
  },
  // ── 第六十七輪批次 AJ 組：可編輯副本＋系統出問題時怎樣做 ──────────
  {
    id: 'aj-name-no-version',
    why: '副本檔名漏版本號——幹事分唔出邊一份係邊一版',
    file: 'src/EditableCopy.gs',
    find: "  return String(quarterId).trim() + '_第' + Number(versionNo) + '版_' + EDITABLE_COPY_FILE_LABEL",
    replace: "  return String(quarterId).trim() + '_' + EDITABLE_COPY_FILE_LABEL",
    tests: ['tests/editable_copy.test.js']
  },
  {
    id: 'aj-copy-not-moved',
    why: '副本留喺 My Drive 根，唔搬入 Shared Drive 嘅 <季度>/可編輯副本/',
    file: 'src/EditableCopy.gs',
    find: '  file.moveTo(folder);\n',
    replace: '',
    tests: ['tests/editable_copy.test.js']
  },
  {
    id: 'aj-rename-original',
    why: '改名改咗原表而唔係副本——原表一格都唔准動',
    file: 'src/EditableCopy.gs',
    find: '  copied.setName(sheetName);',
    replace: '  sheet.setName(sheetName + \'_副本\');',
    tests: ['tests/editable_copy.test.js']
  },
  {
    id: 'aj-blank-sheet-kept',
    why: '新檔留住自帶嘅空白第一張——幹事開檔第一眼係空表',
    file: 'src/EditableCopy.gs',
    find: '    if (s.getSheetId() !== copied.getSheetId()) copy.deleteSheet(s);',
    replace: '    if (false) copy.deleteSheet(s);',
    tests: ['tests/editable_copy.test.js']
  },
  {
    id: 'aj-autocopy-rethrows',
    why: '自動副本失敗令整次正式發出拋錯——信已經寄咗出去',
    file: 'src/EditableCopy.gs',
    find: "    log_('WARN', '正式發出之後自動建立可編輯副本失敗（' + quarterId + ' v' + versionNo + '）：' + err.message);",
    replace: '    throw err;',
    tests: ['tests/editable_copy.test.js']
  },
  {
    id: 'aj-no-autocopy',
    why: '正式發出之後唔自動做副本',
    file: 'src/FiveStageCore.gs',
    find: '    result.editableCopy = tryCreateEditableCopyAfterSend_(quarterId, versionNo);\n',
    replace: '',
    tests: ['tests/editable_copy.test.js']
  },
  {
    id: 'aj-api-drops-copy',
    why: '前端收唔到自動副本結果——完成窗一句都冇',
    file: 'src/WebAppFlow.gs',
    find: '    editableCopy: result.editableCopy || null',
    replace: '    editableCopy: null',
    tests: ['tests/editable_copy.test.js']
  },
  {
    id: 'aj-links-create-dir',
    why: '「系統出問題時怎樣做」唔應該建資料夾（唯讀）',
    file: 'src/EditableCopy.gs',
    find: "  const quarterFolders = root.getFoldersByName(q);\n  const quarterFolder = quarterFolders.hasNext() ? quarterFolders.next() : null;",
    replace: '  const quarterFolder = findOrCreateChildFolder_(root, q);',
    tests: ['tests/editable_copy.test.js']
  },
  {
    id: 'aj-links-oldest-copy',
    why: '可編輯副本連結揀咗最舊一份',
    file: 'src/EditableCopy.gs',
    // 第七十輪批次 AW 組：改成按建立時間揀之後，同一建立時間先比版本號——呢度整壞嗰一步
    find: '      if (ev > bv) best = e;',
    replace: '      if (ev < bv) best = e;',
    tests: ['tests/editable_copy.test.js']
  },
  {
    id: 'aj-ui-no-copy-line',
    why: '正式發出完成窗唔講自動副本',
    file: 'src/ui/ScriptZone1.html',
    find: "    if (r.editableCopy && r.editableCopy.ok) {",
    replace: "    if (false) {",
    tests: ['tests/editable_copy.test.js']
  },
  // ── 第六十七輪批次 AF 組：匯入人手編好嘅職事表 ─────────────────
  {
    id: 'af-unresolved-no-block',
    why: '認唔出嘅名字唔擋——嗰格靜靜變成空白',
    file: 'src/RosterImport.gs',
    find: '    blocked: unresolved.length > 0,',
    replace: '    blocked: false,',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'af-basis-not-import',
    why: '匯入嘅版本 Basis 寫錯做 FINE_TUNE——狀態卡講唔出係匯入',
    file: 'src/RosterImport.gs',
    find: '  registerVersion_(q, versionNo, sheetName, VERSION_VALUES.BASIS_IMPORT,',
    replace: '  registerVersion_(q, versionNo, sheetName, VERSION_VALUES.BASIS_FINE_TUNE,',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'af-ext-not-received',
    why: 'EXTERNAL 唔算「收過」——補寄會把全體再寄一次',
    file: 'src/MakeupSend.gs',
    find: "  MAIL_STATUS.SENT, MAIL_STATUS.DRY_RUN, MAIL_STATUS.SKIPPED_UNCHANGED,\n  // 第六十七輪批次 AF 組：匯入時聲明「已在系統外寄給全體」——收過\n  MAIL_STATUS.EXTERNAL\n",
    replace: '  MAIL_STATUS.SENT, MAIL_STATUS.DRY_RUN, MAIL_STATUS.SKIPPED_UNCHANGED\n',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'af-ext-not-baseline',
    why: 'EXTERNAL 唔係步驟 5 嘅比對基準——改 1 格會寄給全體',
    file: 'src/Constants.gs',
    find: '  MAIL_STATUS.SKIPPED_UNCHANGED,\n  MAIL_STATUS.EXTERNAL\n];',
    replace: '  MAIL_STATUS.SKIPPED_UNCHANGED\n];',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'af-no-release-log',
    why: '匯入放行唔寫 AG 組格式紀錄——之後儲存又要打字',
    file: 'src/RosterImport.gs',
    find: "    logHardViolationRelease_(q, 'apiImportRosterExecute（匯入人手編好的職事表）', plan.violations.real, versionNo);",
    replace: '    void 0;',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'af-na-not-grey',
    why: '特別主日跳過嘅格唔標灰「—」——幹事會照填',
    file: 'src/RosterImport.gs',
    find: "        return layout.naByKey[cellKey_(d.serviceDate, r.postId, r.slotIndex)] ? IMPORT_NA_MARK : '';",
    replace: "        return '';",
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'af-slots-ignored',
    why: '範本唔理崗位位置數——司事 2 個位置只得 1 行',
    file: 'src/RosterImport.gs',
    find: '    for (let slot = 1; slot <= (post.slotCount || 1); slot++) {',
    replace: '    for (let slot = 1; slot <= 1; slot++) {',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'af-not-manual',
    why: '匯入嘅格唔標 MANUAL——之後系統調整會當佢哋係自己排嘅而改走',
    file: 'src/RosterImport.gs',
    find: "        assignSource: ASSIGN_SOURCE.MANUAL, ruleFlags: flags\n      }));",
    replace: "        assignSource: ASSIGN_SOURCE.AUTO, ruleFlags: flags\n      }));",
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'af-no-typed-confirm',
    why: '唔使打字就匯入——一撳就多一個版本',
    file: 'src/RosterImport.gs',
    find: '  if (typed !== plan.confirmText) {',
    replace: '  if (false) {',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'af-ext-no-stage',
    why: '聲明已寄出但 Stage 唔推到 OFFICIAL_SENT——步驟 5 用唔到',
    file: 'src/RosterImport.gs',
    find: "    setQuarterStage_(q, QUARTER_STAGE.OFFICIAL_SENT, '匯入人手編好的職事表：幹事聲明已在系統外寄給全體');\n    stage = QUARTER_STAGE.OFFICIAL_SENT;",
    replace: '    stage = QUARTER_STAGE.OFFICIAL_SENT;',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'af-ui-no-entry',
    why: '區四冇「檢查並匯入」入口',
    file: 'src/ui/ScriptZone4.html',
    find: "      zone4Row('檢查並匯入',",
    replace: "      zone4Row('檢查並匯入（停用）',",
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'al-list-no-external',
    why: '匯入選「已在系統外寄出」只記人、唔記名單收件人——補寄預覽照列辦公室等',
    file: 'src/RosterImport.gs',
    find: '    .filter(function (r) { return r.type === RECIPIENT_TYPE.LIST && r.email; })',
    replace: '    .filter(function () { return false; })',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'al-list-wrong-key',
    why: '名單收件人 EXTERNAL 行冇寫 Email 鍵——buildSendStatusByRecipient_ 對唔上',
    file: 'src/RosterImport.gs',
    find: "        personId: '',\n        email: r.email,\n        displayName: r.displayName || r.email,",
    replace: "        personId: '',\n        email: '',\n        displayName: r.displayName || r.email,",
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'am-counts-released',
    why: '已放行嘅格照計入「不在名單上」提示——幹事明知而放行嘅格又被提示一次',
    file: 'src/SendWarnings.gs',
    find: '      if (releasedKeys[key]) return;\n',
    replace: '',
    tests: ['tests/eligibility_impact.test.js']
  },
  {
    id: 'am-ui-assumes-edit',
    why: '狀態卡／第 2 步又假設「名單改了之後」——匯入放行嘅格都被講成名單改動',
    file: 'src/ui/Script.html',
    find: '          text: withButton\n            ? (\'名單改了之後，這一版有 \' + impact.count + \' 格的人已經不在該崗位的名單上。\')\n            : (\'這一版有 \' + impact.count + \' 格的人不在該崗位的名單上（你已放行的不計在內）。\'),',
    replace: '          text: (\'名單改了之後，這一版有 \' + impact.count + \' 格的人已經不在該崗位的名單上。\'),',
    tests: ['tests/eligibility_impact.test.js']
  },
  {
    id: 'am-ui-saved-no-lead',
    why: '剛儲存完名單嘅結果窗唔再講「名單改了之後」',
    file: 'src/ui/Script.html',
    find: '          text: withButton\n            ? (\'名單改了之後，這一版有 \' + impact.count + \' 格的人已經不在該崗位的名單上。\')',
    replace: '          text: withButton\n            ? (\'這一版有 \' + impact.count + \' 格的人已經不在該崗位的名單上。\')',
    tests: ['tests/eligibility_impact.test.js']
  },
  {
    id: 'an-na-keeps-dropdown',
    why: '匯入表灰格仍然套下拉驗證——每格出「不在清單內」紅色小三角',
    file: 'src/RosterImport.gs',
    find: '            sheet.getRange(rowNo, IMPORT_LABEL_COLUMNS + 1 + j).clearDataValidations();',
    replace: '            void 0;',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'an-clears-whole-row',
    why: '清灰格驗證時把整行嘅驗證都清走——普通格冇下拉',
    file: 'src/RosterImport.gs',
    find: '            sheet.getRange(rowNo, IMPORT_LABEL_COLUMNS + 1 + j).clearDataValidations();',
    replace: '            sheet.getRange(rowNo, IMPORT_LABEL_COLUMNS + 1, 1, dateCount).clearDataValidations();',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'ao-legend-auto-text',
    why: '圖例第一行又話「系統自動安排」——匯入（人手編好）嘅版本都被講成系統排嘅',
    file: 'src/RosterWriter.gs',
    find: '    [\'（姓名）\', \'已排定人選\', countText(GRID_CELL_CLASS.ASSIGNED)],',
    replace: '    [\'（姓名）\', \'系統自動安排，已排定人選\', countText(GRID_CELL_CLASS.ASSIGNED)],',
    tests: ['tests/grid_cell_presentation.test.js']
  },
  {
    id: 'ap-ui-old-entry-name',
    why: '「系統出問題」彈窗指引仍叫「匯入人手職事表」——同實際入口名稱對唔上',
    file: 'src/ui/ScriptZone4.html',
    find: '用「進階與診斷 ▸ 匯入人手編好的職事表」把副本讀回系統',
    replace: '用「進階與診斷 ▸ 匯入人手職事表」把副本讀回系統',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'ap-lock-old-name',
    why: '匯入嘅鎖標籤（撞鎖時畫面會顯示）仍叫舊名稱',
    file: 'src/RosterImport.gs',
    find: '  return withMutationLock_(\'匯入人手編好的職事表\', function () {',
    replace: '  return withMutationLock_(\'匯入人手職事表\', function () {',
    tests: ['tests/roster_import.test.js']
  },
  {
    id: 'aq-remain-has-released',
    why: '「系統改完之後仍然違反」又把已放行嘅格計入——同「已放行」段重複列出',
    file: 'src/SuggestionSheet.gs',
    find: "      return !releasedCellKeys[k] && !keptKeys[k];",
    replace: "      return !keptKeys[k];",
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ar-released-no-version',
    why: '儲存確認畫面已放行分組唔寫「（第 N 版放行）」',
    file: 'src/ui/Script.html',
    find: '          ? \'\' : \'（第 \' + x.releasedVersionNo + \' 版放行）\'),',
    replace: '          ? \'\' : \'\'),',
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'ar-legacy-writes-null',
    why: '舊格式紀錄（冇版本號）都寫「第 null 版放行」',
    file: 'src/ui/Script.html',
    find: '        text: describe(x) + ((x.releasedVersionNo === null || x.releasedVersionNo === undefined)\n          ? \'\' :',
    replace: '        text: describe(x) + (false\n          ? \'\' :',
    tests: ['tests/hard_release_remembered.test.js']
  },
  {
    id: 'at-no-fixed-group',
    why: '「選擇收件人」冇「辦公室等固定收件人」呢一組',
    file: 'src/SendRecipients.gs',
    find: '  { key: SEND_SOURCE.FIXED, label: \'辦公室等固定收件人\' },\n',
    replace: '',
    tests: ['tests/send_fixed_recipients.test.js']
  },
  {
    id: 'at-fixed-wrong-stage',
    why: '固定收件人唔跟階段，永遠用正式發出嗰份名單',
    file: 'src/SendRecipients.gs',
    find: '  listRecipients_(stage, context).forEach(function (r) {\n    if (r.type !== RECIPIENT_TYPE.LIST) return;',
    replace: '  listRecipients_(MAIL_STAGES.OFFICIAL, context).forEach(function (r) {\n    if (r.type !== RECIPIENT_TYPE.LIST) return;',
    tests: ['tests/send_fixed_recipients.test.js']
  },
  {
    id: 'at-api-ignores-kind',
    why: '後端唔理前端傳嚟嘅階段',
    file: 'src/WebAppSendPlan.gs',
    find: "  const poolStage = sendKindToStage_(kind) || MAIL_STAGES.OFFICIAL;",
    replace: "  const poolStage = MAIL_STAGES.OFFICIAL;",
    tests: ['tests/send_fixed_recipients.test.js']
  },
  {
    id: 'at-members-unmasked',
    why: '固定收件人嗰組列出完整電郵（冇遮蔽）',
    file: 'src/WebAppSendPlan.gs',
    find: 'emailMasked: maskEmailForPreview_(m.email) };',
    replace: 'emailMasked: m.email };',
    tests: ['tests/send_fixed_recipients.test.js']
  },
  {
    id: 'at-ui-default-dropped',
    why: '前端收到預設勾嘅人但唔加入 pickedKeys',
    file: 'src/ui/ScriptSendPaper.html',
    find: '        (r.defaultPickedKeys || []).forEach((k) => { picked[k] = true; });\n',
    replace: '',
    tests: ['tests/send_fixed_recipients.test.js']
  },
  {
    id: 'at-ui-default-reapply',
    why: '幹事取消咗之後再開窗，預設又被加返',
    file: 'src/ui/ScriptSendPaper.html',
    find: '      if (!sendOptions_.defaultPickedApplied) {',
    replace: '      if (true) {',
    tests: ['tests/send_fixed_recipients.test.js']
  },
  {
    id: 'at-ui-no-kind',
    why: '前端攞池唔傳階段',
    file: 'src/ui/ScriptSendPaper.html',
    find: 'callServer(\'apiGetSendRecipientPool\', currentQuarterId, s.kind);',
    replace: 'callServer(\'apiGetSendRecipientPool\', currentQuarterId);',
    tests: ['tests/send_fixed_recipients.test.js']
  },
  {
    id: 'au-batch-not-latest',
    why: '最近一批揀錯（揀最早一批，唔係最近一次審閱）',
    file: 'src/SendRecipients.gs',
    find: '    if (bestSort === null || b.sortKey >= bestSort) { bestSort = b.sortKey; bestKey = key; }',
    replace: '    if (bestSort === null) { bestSort = b.sortKey; bestKey = key; }',
    tests: ['tests/review_same_batch.test.js']
  },
  {
    id: 'au-batch-all-statuses',
    why: '失敗／略過嘅都當成「收過」',
    file: 'src/SendRecipients.gs',
    find: '    if (status !== MAIL_STATUS.SENT && status !== MAIL_STATUS.DRY_RUN) return;',
    replace: '    if (!status) return;',
    tests: ['tests/review_same_batch.test.js']
  },
  {
    id: 'au-batch-any-stage',
    why: '連正式發出都當成審閱批次',
    file: 'src/SendRecipients.gs',
    find: '    if (String(row[C.STAGE] || \'\').trim() !== MAIL_STAGES.REVIEW) return;',
    replace: '    if (!String(row[C.STAGE] || \'\').trim()) return;',
    tests: ['tests/review_same_batch.test.js']
  },
  {
    id: 'au-api-drop-silent',
    why: '已唔喺池嘅人靜靜略過，唔點數',
    file: 'src/WebAppSendPlan.gs',
    find: '      if (inPool[personId]) pickedKeys.push(personId); else droppedCount++;',
    replace: '      if (inPool[personId]) pickedKeys.push(personId);',
    tests: ['tests/review_same_batch.test.js']
  },
  {
    id: 'au-api-extra-lost',
    why: '上次自己輸入嘅地址丟咗',
    file: 'src/WebAppSendPlan.gs',
    find: '      else extraEmails.push(email);',
    replace: '      else droppedCount += 0;',
    tests: ['tests/review_same_batch.test.js']
  },
  {
    id: 'au-ui-button-default',
    why: '〔改為再寄一次審閱本〕又叫返冇參數嘅 openReview()',
    file: 'src/ui/ScriptSendPaper.html',
    find: 'closeModal(); openReviewSameBatch(); }, \'secondary\'));',
    replace: 'closeModal(); openReview(); }, \'secondary\'));',
    tests: ['tests/review_same_batch.test.js']
  },
  {
    id: 'au-ui-sentence-fixed',
    why: '句子又寫死「同一批人」（讀唔到上一批都照寫）',
    file: 'src/ui/ScriptZone1.html',
    find: '    if (meta && meta.lookupFailed) {\n      return \'查不到上一次的收件人，這一次會寄給預設的審閱名單。\';\n    }',
    replace: '    if (meta && meta.lookupFailed) {\n      return \'上次在 \' + last + \' 寄過，會再寄一次給同一批人。\';\n    }',
    tests: ['tests/review_same_batch.test.js']
  },
  {
    id: 'au-dash-text-fixed',
    why: '儀表板文字又寫死「重新寄給同一批人」',
    file: 'src/WebAppDashboard.gs',
    find: '      ? (\'上次在 \' + last + \' 寄過（\' + batch.count + \' 位）。\' + defaultText)',
    replace: '      ? (\'上次在 \' + last + \' 寄過。再撳一次會重新寄給同一批人。\')',
    tests: ['tests/review_same_batch.test.js', 'tests/webapp_dashboard_state.test.js']
  },
  {
    id: 'av-note-has-code',
    why: '批註又寫返規則代號（會印到事奉人員 PDF 腳註）',
    file: 'src/RosterWriter.gs',
    find: '      notes[r][c] = cellWarnings.map(function (w) {\n        return w.reason;',
    replace: '      notes[r][c] = cellWarnings.map(function (w) {\n        return w.ruleId + \': \' + w.reason;',
    tests: ['tests/no_rule_code_on_screen.test.js']
  },
  {
    id: 'av-pdf-shownotes',
    why: 'PDF 匯出網址冇 shownotes=false',
    file: 'src/PdfExport.gs',
    find: '    \'shownotes=false\',\n',
    replace: '',
    tests: ['tests/no_rule_code_on_screen.test.js']
  },
  {
    id: 'av-pdf-printnotes',
    why: 'PDF 匯出網址冇 printnotes=false',
    file: 'src/PdfExport.gs',
    find: '    \'printnotes=false\',\n',
    replace: '',
    tests: ['tests/no_rule_code_on_screen.test.js']
  },
  {
    id: 'av-ui-unknown-code',
    why: '對唔上嘅規則代號又直接印英文代號',
    file: 'src/ui/Script.html',
    find: '    return RULE_SENTENCE[ruleId] || \'這一格有一條排表規則沒有符合\';',
    replace: '    return RULE_SENTENCE[ruleId] || ruleId;',
    tests: ['tests/no_rule_code_on_screen.test.js']
  },
  {
    id: 'av-zone4-rule-code',
    why: '匯入規則審閱表又印規則代號',
    file: 'src/ui/ScriptZone4.html',
    find: '          text: h.ruleText + \'　堂委：\' + h.decision',
    replace: '          text: h.ruleId + \'　\' + h.ruleText + \'　堂委：\' + h.decision',
    tests: ['tests/no_rule_code_on_screen.test.js']
  },
  {
    id: 'av-menu-report-code',
    why: '選單違反報告又印規則代號',
    file: 'src/FourStageFlow.gs',
    find: '      + \'　\' + v.personName + \'　\' + v.reason;',
    replace: '      + \'　\' + v.personName + \'　\' + v.ruleId + \'：\' + v.reason;',
    tests: ['tests/no_rule_code_on_screen.test.js']
  },
  {
    id: 'av-prelaunch-code',
    why: '開季前檢查清單又印規則代號',
    file: 'src/PreLaunchChecklist.gs',
    find: '        + \' \' + (v.reason || \'\')',
    replace: '        + \' \' + v.ruleId + \'：\' + (v.reason || \'\')',
    tests: ['tests/no_rule_code_on_screen.test.js']
  },
  {
    id: 'aw-pick-by-name',
    why: '最新一份又唔按建立時間揀',
    file: 'src/EditableCopy.gs',
    find: '    if (e.createdMs !== best.createdMs) {',
    replace: '    if (false) {',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-pick-tie-lower',
    why: '同一時間揀版本號較細嗰份',
    file: 'src/EditableCopy.gs',
    find: '      if (ev > bv) best = e;',
    replace: '      if (ev < bv) best = e;',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-copies-not-planned',
    why: '重設季度唔清可編輯副本',
    file: 'src/QuarterReset.gs',
    find: '      if (f.versionNo >= 0 && (versionNosToClear[f.versionNo] ||',
    replace: '      if (false && (versionNosToClear[f.versionNo] ||',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-copies-ignore-prot',
    why: '可編輯副本唔理受保護版本，一律清',
    file: 'src/QuarterReset.gs',
    find: '      if (f.versionNo >= 0 && (versionNosToClear[f.versionNo] ||',
    replace: '      if (true || (versionNosToClear[f.versionNo] ||',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-folders-not-planned',
    why: '清走 PDF 後變空嘅版本資料夾唔列入計畫',
    file: 'src/QuarterReset.gs',
    find: '    plan.pdfFolders = listEmptyVersionFoldersForReset_(quarterId, versionNosToClear, plannedIds, registeredVersionNos);',
    replace: '    plan.pdfFolders = [];',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-folder-nonempty',
    why: '入面有其他檔案嘅資料夾都當成空',
    file: 'src/EditableCopy.gs',
    find: '        if (!plannedFileIds[files.next().getId()]) { willBeEmpty = false; break; }',
    replace: '        if (files.next() && false) { willBeEmpty = false; break; }',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-folder-any-version',
    why: '受保護版本嘅空資料夾都清',
    file: 'src/EditableCopy.gs',
    find: '      if (!versionNosToClear[vNo] && !isOrphan) continue;',
    replace: '',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-exec-no-recheck',
    why: '執行時唔再確認資料夾仲係咪空',
    file: 'src/QuarterReset.gs',
    find: '      if (folder.getFiles().hasNext() || folder.getFolders().hasNext()) {',
    replace: '      if (false) {',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-exec-copies-skipped',
    why: '執行時冇真係移副本去垃圾桶（只計數）',
    file: 'src/QuarterReset.gs',
    find: '.setTrashed(true);\n      result.editableCopiesTrashed++;',
    replace: ';\n      result.editableCopiesTrashed++;',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-guide-docs-again',
    why: '空白時又叫幹事睇 docs/',
    file: 'src/EditableCopy.gs',
    find: '    guideSentence: \'詳細步驟見《職事表系統使用指南》「系統出問題時」一章。\',',
    replace: '    guideSentence: \'詳細步驟在公開文件 docs/系統出問題時手動繼續.md。\',',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-guide-url-ignored',
    why: '有 USER_GUIDE_URL 都唔改句子',
    file: 'src/EditableCopy.gs',
    find: '    if (out.guideUrl) out.guideSentence = \'詳細步驟見使用指南。\';',
    replace: '',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-ui-guide-no-link',
    why: '畫面有 USER_GUIDE_URL 都唔畫連結',
    file: 'src/ui/ScriptZone4.html',
    find: '      if (r.guideUrl) {\n        const g = make(\'a\'',
    replace: '      if (false) {\n        const g = make(\'a\'',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-total-copies-lost',
    why: '批次總數唔計可編輯副本',
    file: 'src/QuarterReset.gs',
    find: '    totals.editableCopies += item.editableCopies;\n',
    replace: '',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-nothing-ignore-copy',
    why: '只有副本要清都當成冇嘢做',
    file: 'src/QuarterReset.gs',
    find: "\n    && totals.editableCopies === 0 && totals.pdfFolders === 0\n    && totals.unavailableInQuarterRows === 0",
    replace: "\n    && totals.unavailableInQuarterRows === 0",
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  // 第八十二輪批次 IG 組（審閱提示、掣 3 舊原因拿走）：ax-hint-all-stages 已退役（目標程式已拿走）
  {
    id: 'ax-hint-not-in-data',
    why: '寄出窗資料冇帶提示',
    file: 'src/WebAppSendPlan.gs',
    find: '      reviewSentHint: buildReviewSentHint_(state.stage),',
    replace: '      reviewSentHint: \'\',',
    tests: ['tests/review_sent_hint.test.js']
  },
  {
    id: 'ax-ui-hint-not-drawn',
    why: '畫面收到提示但唔畫',
    file: 'src/ui/ScriptSendPaper.html',
    find: '    if (s.reviewSentHint) {',
    replace: '    if (false) {',
    tests: ['tests/review_sent_hint.test.js']
  },
  // 第八十二輪批次 IG 組（審閱提示、掣 3 舊原因拿走）：ax-hint-wrong-step 已退役（目標程式已拿走）
  {
    id: 'ay-finetune-old-text',
    why: '微調違反原因又寫返內部表名',
    file: 'src/FineTune.gs',
    find: 'add(cell, RULE_IDS.ELIGIBILITY, \'不在這個崗位的名單上\');',
    replace: 'add(cell, RULE_IDS.ELIGIBILITY, \'不在 Eligibility 名單內\');',
    tests: ['tests/screen_text_wording.test.js']
  },
  {
    id: 'ay-verify-old-text',
    why: '核對報告原因又寫返內部表名',
    file: 'src/Verify.gs',
    find: 'notEligible.push(mk(a, RULE_IDS.ELIGIBILITY, \'不在這個崗位的名單上\'));',
    replace: 'notEligible.push(mk(a, RULE_IDS.ELIGIBILITY, \'不在 Eligibility 名單內\'));',
    tests: ['tests/screen_text_wording.test.js']
  },
  {
    id: 'ay-verify-old-label',
    why: '核對報告分組標題又寫返內部表名',
    file: 'src/Verify.gs',
    find: '{ label: \'不在這個崗位的名單上\', items: notEligible },',
    replace: '{ label: \'不在 Eligibility 名單內\', items: notEligible },',
    tests: ['tests/screen_text_wording.test.js']
  },
  {
    id: 'ay-gen-old-text',
    why: '生成器原因又寫返內部表名',
    file: 'src/Generator.gs',
    find: 'reason: \'此崗位在名單上沒有任何在職的合資格人選\'',
    replace: 'reason: \'此崗位在 Eligibility 中沒有任何在職的合資格人選\'',
    tests: ['tests/screen_text_wording.test.js']
  },
  {
    id: 'ay-title-old-nochange',
    why: '沒有改動窗標題又係「儲存並確認」',
    file: 'src/ui/ScriptZone1.html',
    find: "    openModal('儲存', [\n      para('沒有偵測到任何改動，不需要儲存。'",
    replace: "    openModal('儲存並確認', [\n      para('沒有偵測到任何改動，不需要儲存。'",
    tests: ['tests/screen_text_wording.test.js']
  },
  {
    id: 'ay-title-old-zero-done',
    why: '零改動完成窗標題又係「儲存並確認」',
    file: 'src/ui/ScriptZone1.html',
    find: "      openModal('儲存', [\n        make('div', { text: result.message, className: 'ok-line' })",
    replace: "      openModal('儲存並確認', [\n        make('div', { text: result.message, className: 'ok-line' })",
    tests: ['tests/screen_text_wording.test.js']
  },
  {
    id: 'ay-name-old-sentence',
    why: '認不到名字又用舊句子',
    file: 'src/RequestsApply.gs',
    find: 'reason: \'名單上找不到「\' + req.personNameText + \'」。如果是新人，請先用「新增人員」加入；如果是舊人，請留意同音字或異體字。\' };',
    replace: 'reason: \'「\' + req.personNameText + \'」不在 NameMapping，請先用「新增人員」加入\' };',
    tests: ['tests/screen_text_wording.test.js']
  },
  {
    id: 'ay-name-paths-split',
    why: '「不能服侍」唔經 NameAlias 認名',
    file: 'src/RequestsApply.gs',
    find: '  const personId = resolvePersonId_(req.personNameText);\n  if (!personId) {\n    return { category: \'NEEDS_INPUT\', reason: \'名單上找不到',
    replace: '  const personId = (req.requestType === REQUEST_TYPE.CANNOT_SERVE ? null : resolvePersonId_(req.personNameText));\n  if (!personId) {\n    return { category: \'NEEDS_INPUT\', reason: \'名單上找不到',
    tests: ['tests/screen_text_wording.test.js']
  },
  {
    id: 'aw-orphan-copy-kept',
    why: '版本冇登記嘅孤兒副本（上一次重設前留低嘅）重設時唔清',
    file: 'src/QuarterReset.gs',
    find: '|| registeredVersionNos[f.versionNo] !== true)',
    replace: '|| false)',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-orphan-clears-prot',
    why: '登記咗但受保護／唔清嘅版本副本都當孤兒清走',
    file: 'src/QuarterReset.gs',
    find: '|| registeredVersionNos[f.versionNo] !== true)',
    replace: '|| true)',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-orphan-folder-kept',
    why: '孤兒空資料夾（版本冇登記）唔清',
    file: 'src/EditableCopy.gs',
    find: 'const isOrphan = !!registeredVersionNos && registeredVersionNos[vNo] !== true;',
    replace: 'const isOrphan = false;',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: 'aw-orphan-folder-prot',
    why: '受保護版本嘅空資料夾都當孤兒清',
    file: 'src/EditableCopy.gs',
    find: 'const isOrphan = !!registeredVersionNos && registeredVersionNos[vNo] !== true;',
    replace: 'const isOrphan = true;',
    tests: ['tests/recovery_and_reset_copies.test.js']
  },
  {
    id: "ba-pdf-no-gate",
    why: "產生 PDF 那一步還原成「有硬規則違反就擋」——改動後重發又會因已放行／未放行的格死胡同（第七十一輪 s47b）",
    file: "src/WebAppFlow.gs",
    find: "  // `releaseText` 參數保留（前端仍會傳），但唔再用。\n",
    replace: "  // `releaseText` 參數保留（前端仍會傳），但唔再用。\n  if (!resolveHardViolationRelease_(recomputeLatestVersionViolations_(quarterId, 5), releaseText)) { return { blocked: true }; }\n",
    tests: ["tests/resend_no_hard_gate.test.js"]
  },
  {
    id: "ba-send-no-gate",
    why: "寄送那一步遇到未放行嘅違反就擋——改動後重發不應該比正式發出更嚴",
    file: "src/WebAppFlow.gs",
    find: "    logUnreleasedHardViolationsAtSend_(quarterId, '步驟 5：改動後重發（Web UI，寄送）', changed.versionNo, unreleased);\n",
    replace: "    logUnreleasedHardViolationsAtSend_(quarterId, '步驟 5：改動後重發（Web UI，寄送）', changed.versionNo, unreleased);\n    if (unreleased.length > 0) { return { blocked: true, violations: [] }; }\n",
    tests: ["tests/resend_no_hard_gate.test.js"]
  },
  {
    id: "ba-swallow-off",
    why: "提醒紀錄算唔到就令重發拋錯——提醒不可以變成新阻擋",
    file: "src/WebAppFlow.gs",
    find: "    log_('WARN', '改動後重發：未放行硬規則違反的提醒紀錄算不到，照常寄出：' + err.message);\n",
    replace: "    throw err;\n",
    tests: ["tests/resend_no_hard_gate.test.js"]
  },
  {
    id: "ba-log-as-release",
    why: "提醒紀錄用放行嘅 Action——下次會被當成幹事已放行，整季靜靜記住",
    file: "src/HardViolationClass.gs",
    find: "      action: HARD_UNRELEASED_AT_SEND_ACTION,\n",
    replace: "      action: HARD_RELEASE_ACTION,\n",
    tests: ["tests/resend_no_hard_gate.test.js"]
  },
  {
    id: "ba-unreleased-all",
    why: "「未放行」清單唔剔走已放行嘅格——全部已放行嘅重發都會寫提醒",
    file: "src/HardViolationClass.gs",
    find: "    return classified.real.concat(classified.lateUnavailable);\n  } catch (err) {\n    log_('WARN', 'listUnreleasedHardViolations_",
    replace: "    return judgeable;\n  } catch (err) {\n    log_('WARN', 'listUnreleasedHardViolations_",
    tests: ["tests/resend_no_hard_gate.test.js"]
  },
  {
    id: "ba-warn-no-field",
    why: "確認窗資料唔帶 unreleased——黃框永遠出唔到",
    file: "src/SendWarnings.gs",
    find: "    out.unreleased = limitSendWarningList_(unreleased);\n",
    replace: "    out.unreleased = empty;\n",
    tests: ["tests/resend_no_hard_gate.test.js"]
  },
  {
    id: "ba-box-hidden",
    why: "確認窗唔畫未放行黃框",
    file: "src/ui/Script.html",
    find: "    if (unreleased.count > 0 && !compact) {\n",
    replace: "    if (unreleased.count > 0 && !compact && false) {\n",
    tests: ["tests/resend_no_hard_gate.test.js"]
  },
  {
    id: "ba-box-in-card",
    why: "狀態卡（compact）都畫未放行黃框",
    file: "src/ui/Script.html",
    find: "    if (unreleased.count > 0 && !compact) {\n",
    replace: "    if (unreleased.count > 0) {\n",
    tests: ["tests/resend_no_hard_gate.test.js"]
  },
  {
    id: "ba-menu-gate",
    why: "選單版改動後重發還原成要打字「確認放行」",
    file: "src/FourStageFlow.gs",
    find: "    remindUnreleasedHardViolations_(ui, quarterId, '步驟 5：改動後重發', applyResult.violations);\n",
    replace: "    if (!confirmHardViolationOverride_(ui, quarterId, '步驟 5：改動後重發', applyResult.violations, STEP5_HARD_VIOLATION_CONSEQUENCE)) return;\n",
    tests: ["tests/resend_no_hard_gate.test.js"]
  },
  {
    id: "ba-ui-stale-text",
    why: "前端 blocked 防衛還原成指去「儲存並確認」",
    file: "src/ui/ScriptZone1.html",
    find: "        showErrorModal('改動後重發', new Error('系統沒有執行這一步，尚未寄出任何電郵。請重新整理再試一次。'));\n        return;\n      }\n      if (r.noChanges) {",
    replace: "        showErrorModal('改動後重發', new Error('這一版仍然有違反規則的安排，需要先在「儲存並確認」處理。'));\n        return;\n      }\n      if (r.noChanges) {",
    tests: ["tests/resend_no_hard_gate.test.js", "tests/screen_text_wording.test.js"]
  },
  {
    id: "bb-fine-eligible",
    why: "儲存／檢查我的改動／請系統幫我調整對人手填崗位照查名單",
    file: "src/FineTune.gs",
    find: "isRuleEnabled_(rules, RULE_IDS.ELIGIBILITY) && isEligibilityCheckedPost_(post)",
    replace: "isRuleEnabled_(rules, RULE_IDS.ELIGIBILITY)",
    tests: ["tests/manual_post_no_eligibility.test.js"]
  },
  {
    id: "bb-verify-eligible",
    why: "核對職事表對人手填崗位照查名單",
    file: "src/Verify.gs",
    find: "isEligibilityCheckedPost_(post) && pool.indexOf(a.personId) === -1",
    replace: "pool.indexOf(a.personId) === -1",
    tests: ["tests/manual_post_no_eligibility.test.js"]
  },
  {
    id: "bb-helper-always",
    why: "判斷函式永遠要查名單",
    file: "src/Generator.gs",
    find: "  return !post || !!post.autoGenerate;\n",
    replace: "  return true;\n",
    tests: ["tests/manual_post_no_eligibility.test.js"]
  },
  {
    id: "bb-helper-hardcode",
    why: "判斷函式寫死一個崗位——Posts 改咗就唔跟",
    file: "src/Generator.gs",
    find: "  return !post || !!post.autoGenerate;\n",
    replace: "  return !post || !!post.autoGenerate || post.postId === 'TRANSLATE';\n",
    tests: ["tests/manual_post_no_eligibility.test.js"]
  },
  {
    id: "bb-helper-nopost",
    why: "搵唔到崗位資料時唔查名單（應該保守照查）",
    file: "src/Generator.gs",
    find: "  return !post || !!post.autoGenerate;\n",
    replace: "  return !!post && !!post.autoGenerate;\n",
    tests: ["tests/manual_post_no_eligibility.test.js"]
  },
  {
    id: "txt-guards-oldname",
    why: "擋住寄出嘅訊息還原成舊名「儲存並確認」",
    file: "src/WebAppGuards.gs",
    find: "      ['先按「儲存」，把表上的東西處理好，之後再按「' + actionName + '」',",
    replace: "      ['先撳「儲存並確認」，把表上的東西處理好，之後再撳「' + actionName + '」',",
    tests: ["tests/screen_text_wording.test.js"]
  },
  // 第八十二輪批次 IG 組（審閱提示、掣 3 舊原因拿走）：txt-dash-oldname 已退役（目標程式已拿走）
  {
    id: "bc-save-rewrites",
    why: "已通知過人嘅版本仍然改寫 RosterAssignments",
    file: "src/PreacherTranslationFill.gs",
    find: "  if (!sheetOnly) {\n    const sheet =",
    replace: "  if (true) {\n    const sheet =",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "bc-sent-never",
    why: "永遠當「未通知過人」——填格工具照舊改寫已寄出嘅版本",
    file: "src/PreacherTranslationFill.gs",
    find: "  const sheetOnly = isVersionNoticeSent_(quarterId, versionNo);\n",
    replace: "  const sheetOnly = false;\n",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "bc-no-write-guard",
    why: "工作表寫唔到嗰格仍然當成功",
    file: "src/PreacherTranslationFill.gs",
    find: "  if (sheetOnly && !gridCellWritten) {",
    replace: "  if (false) {",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "bc-failed-counts",
    why: "寄失敗（冇人收到）都當已通知過人",
    file: "src/SheetReader.gs",
    find: "    return isNoticeReceivedRecord_({ status: String(row[C.STATUS] || '').trim() });",
    replace: "    return true;",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "bc-review-counts",
    why: "只寄過審閱本都當已正式發出",
    file: "src/SheetReader.gs",
    find: "    if (stage !== MAIL_STAGES.OFFICIAL && stage !== MAIL_STAGES.RESEND) return false;\n",
    replace: "",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "bc-any-version",
    why: "唔按版本判斷（舊版寄過就當最新版都寄過）",
    file: "src/SheetReader.gs",
    find: "    if (Number(row[C.VERSION_NO]) !== Number(versionNo)) return false;\n",
    replace: "",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "bc-list-no-sheet",
    why: "彈窗讀唔到工作表上嘅值（見到舊值／空格）",
    file: "src/PreacherTranslationFill.gs",
    find: "    ? readGridFilledManualCells_(quarterId, versionNo, targetPostIds, timezone) : {};",
    replace: "    ? {} : {};",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "bc-list-flag-off",
    why: "彈窗資料永遠唔報 writesToSheetOnly",
    file: "src/PreacherTranslationFill.gs",
    find: "    writesToSheetOnly: writesToSheetOnly,",
    replace: "    writesToSheetOnly: false,",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "bc-free-unresolved",
    why: "外請自由文字當「認不出的名」而擋住儲存",
    file: "src/FineTune.gs",
    find: "    if (normalizedGrid !== '' && !resolvedId && !isManualPost) {",
    replace: "    if (normalizedGrid !== '' && !resolvedId) {",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "bc-free-text-lost",
    why: "新一版把自由文字名字蒸發成空字串",
    file: "src/StateSource.gs",
    find: "(s.isManual ? manualFreeText : (originalRow.personName || ''))",
    replace: "(s.isManual ? '' : (originalRow.personName || ''))",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "bc-free-text-source",
    why: "自由文字嗰格新一版來源變 SKIPPED",
    file: "src/StateSource.gs",
    find: "((s.personId || manualFreeText) ? ASSIGN_SOURCE.MANUAL : ASSIGN_SOURCE.SKIPPED)",
    replace: "(s.personId ? ASSIGN_SOURCE.MANUAL : ASSIGN_SOURCE.SKIPPED)",
    tests: ["tests/fill_after_official.test.js"]
  },
  {
    id: "cn-import-back",
    why: "第 1 步還原〔用「匯入」〕掣",
    file: "src/ui/ScriptMainFlow.html",
    find: "    // 匯入功能只留喺「進階與診斷 ▸ 匯入人手編好的職事表」。\n    return card;",
    replace: "    card.querySelector('.step-body').appendChild(make('div', { className: 'row' }, [\n      make('span', { text: '已經用舊方法排好？', className: 'muted' }),\n      button('用「匯入」', () => openImportRoster(), 'secondary')\n    ]));\n    return card;",
    tests: ["tests/round75_cn_no_import_step1.test.js"]
  },
  {
    id: "cn-zone4-import-gone",
    why: "連進階與診斷嘅「檢查並匯入」都拿走（功能唔見咗）",
    file: "src/ui/ScriptZone4.html",
    find: "      zone4Row('檢查並匯入',",
    replace: "      zone4Row('檢查匯入（停用）',",
    tests: ["tests/round75_cn_no_import_step1.test.js"]
  },
  {
    id: "ck-full-one-back",
    why: "下載及匯出還原「一份整季表」選項",
    file: "src/ui/ScriptSendPaper.html",
    find: "      // ⚠️ 第七十五輪批次 CK 組：只剩上面兩種。\n",
    replace: "      ['FULL_ONE', '一份整季表，印一張大家看', '同上面那一種是同一個檔。'],\n",
    tests: ["tests/round75_ck_paper_two_kinds.test.js"]
  },
  {
    id: "ck-copy-btn-gone",
    why: "系統出問題時怎樣做冇〔建立可編輯副本〕",
    file: "src/ui/ScriptZone4.html",
    find: "        button('建立可編輯副本', () => runEditableCopy(), 'secondary'),\n",
    replace: "",
    tests: ["tests/round75_ck_paper_two_kinds.test.js"]
  },
  {
    id: "ca-zone3-old-title",
    why: "區三標題還原成「名單維護」",
    file: "src/ui/Index.html",
    find: "      <span class=\"zone-title\">常用設定</span>",
    replace: "      <span class=\"zone-title\">名單維護</span>",
    tests: ["tests/round75_ca_layout.test.js"]
  },
  {
    id: "ca-settings-same-tab",
    why: "常用設定嘅工作表連結唔喺新分頁開（取代咗幹事介面）",
    file: "src/ui/ScriptZone3.html",
    find: "    const a = make('a', { text: label, className: 'bigLink' });\n    a.href = url;\n    a.target = '_blank';",
    replace: "    const a = make('a', { text: label, className: 'bigLink' });\n    a.href = url;\n    a.target = '_self';",
    tests: ["tests/round75_ca_layout.test.js"]
  },
  {
    id: "ca-unavail-not-zone2",
    why: "開季前準備冇〔不能服侍的日期〕",
    file: "src/ui/ScriptZone2.html",
    find: "      button('不能服侍的日期', () => openUnavailable(), ''),\n",
    replace: "",
    tests: ["tests/round75_ca_layout.test.js"]
  },
  {
    id: "ca-weights-not-step2",
    why: "開季前準備冇〔排表偏好〕（第七十七輪 EA 組由第 2 步搬過嚟）",
    file: "src/ui/ScriptZone2.html",
    find: "      button('排表偏好', () => openWeights(), ''),\n",
    replace: "",
    tests: ["tests/round75_ca_layout.test.js", "tests/round77_ea_weight_scope.test.js"]
  },
  {
    id: "ca-hints-not-zone4",
    why: "進階與診斷冇〔名單檢查〕",
    file: "src/ui/ScriptZone4.html",
    find: "      zone4Row('名單檢查',",
    replace: "      zone4Row('人員提示',",
    tests: ["tests/round75_ca_layout.test.js"]
  },
  {
    id: "ca-links-hardcoded",
    why: "常用設定網址唔再由工作表實時問（gid 錯）",
    file: "src/WebAppDashboard.gs",
    find: "    people: buildGridSheetUrl_(SHEETS.NAME_MAPPING),",
    replace: "    people: buildGridSheetUrl_(SHEETS.ROLES),",
    tests: ["tests/round75_ca_layout.test.js"]
  },
  {
    id: "cm-no-overlap-check",
    why: "後端唔再判斷同季度重疊（全部當本季）",
    file: "src/WebAppUnavailable.gs",
    find: "  return from <= range.end && to >= range.start;",
    replace: "  return true;",
    tests: ["tests/round75_cm_unavailable_quarter.test.js"]
  },
  {
    id: "cm-ui-no-filter",
    why: "前端預設照舊列出全部季度",
    file: "src/ui/ScriptZone3.html",
    find: "    const current = showAll ? unavailableData.current : unavailableData.current.filter(inQ);",
    replace: "    const current = unavailableData.current;",
    tests: ["tests/round75_cm_unavailable_quarter.test.js"]
  },
  {
    id: "cm-default-today",
    why: "新增預設日期唔理季度",
    file: "src/ui/ScriptZone3.html",
    find: "    return (t >= s && t <= e) ? t : s;",
    replace: "    return t;",
    tests: ["tests/round75_cm_unavailable_quarter.test.js"]
  },
  {
    id: "cl-edit-url",
    why: "公開連結還原成 /edit（可以直接改公開版）",
    file: "src/PublicRoster.gs",
    find: "const PUBLIC_LINK_VIEW_SUFFIX = '/preview';",
    replace: "const PUBLIC_LINK_VIEW_SUFFIX = '/edit';",
    tests: ["tests/round75_cl_public_readonly.test.js"]
  },
  {
    id: "cl-old-row-raw",
    why: "舊紀錄嘅 /edit 原樣回傳，唔轉唯讀網址",
    file: "src/PublicRoster.gs",
    find: "        fileUrl: buildPublicViewUrl_(rows[i][C.FILE_ID], rows[i][C.FILE_URL]),",
    replace: "        fileUrl: String(rows[i][C.FILE_URL] || '').trim(),",
    tests: ["tests/round75_cl_public_readonly.test.js"]
  },
  {
    id: "cl-no-enforce",
    why: "發佈時唔再收窄分享、唔加保護",
    file: "src/PublicRoster.gs",
    find: "  enforcePublicRosterReadOnly_(resolved.spreadsheet);\n",
    replace: "",
    tests: ["tests/round75_cl_public_readonly.test.js"]
  },
  {
    id: "cl-keep-editors",
    why: "保護唔移走其他編輯者",
    file: "src/PublicRoster.gs",
    find: "      protection.removeEditors(protection.getEditors());\n      if (scriptAccount) protection.addEditor(scriptAccount);\n      if (protection.canDomainEdit()) protection.setDomainEdit(false);\n      out.protectedSheets++;",
    replace: "      if (scriptAccount) protection.addEditor(scriptAccount);\n      if (protection.canDomainEdit()) protection.setDomainEdit(false);\n      out.protectedSheets++;",
    tests: ["tests/round75_cl_public_readonly.test.js"]
  },
  {
    id: "cb-include-started",
    why: "連已經開始咗嘅季度都建（範圍下限冇咗）",
    file: "src/AnnualQuarters.gs",
    find: "      if (p.startDate > today && p.startDate <= horizon) plans.push(p);",
    replace: "      if (p.startDate <= horizon) plans.push(p);",
    tests: ["tests/round75_cb_quarter_lookahead.test.js"]
  },
  {
    id: "cb-whole-batch",
    why: "一次過寫晒（唔再逐季、唔逐季記 AuditLog）",
    file: "src/AnnualQuarters.gs",
    find: "  picked.plans.forEach(function (plan) {\n    const result = executeAnnualQuarters_([plan]);",
    replace: "  [picked.plans[0]].filter(Boolean).forEach(function (plan) {\n    const result = executeAnnualQuarters_(picked.plans);",
    tests: ["tests/round75_cb_quarter_lookahead.test.js"]
  },
  {
    id: "cb-bad-config-zero",
    why: "Config 唔啱當成 0（靜靜熄咗）",
    file: "src/AnnualQuarters.gs",
    find: "    return DEFAULTS.QUARTER_LOOKAHEAD_MONTHS;\n  }\n  return n;",
    replace: "    return 0;\n  }\n  return n;",
    tests: ["tests/round75_cb_quarter_lookahead.test.js"]
  },
  {
    id: "cb-no-load-ensure",
    why: "載入幹事介面時唔再自動建立",
    file: "src/ui/Script.html",
    find: "    if (!viewOnly_) ensureFutureQuartersInBackground_();\n",
    replace: "",
    tests: ["tests/round75_cb_quarter_lookahead.test.js"]
  },
  {
    id: "cb-no-daily-ensure",
    why: "每日排程唔再自動建立",
    file: "src/Trigger.gs",
    find: "      const ahead = ensureLookaheadQuarters_('dailyAutomationCheck_');",
    replace: "      const ahead = { created: [] };",
    tests: ["tests/round75_cb_quarter_lookahead.test.js"]
  },
  {
    id: "cc-read-special-always",
    why: "特別主日關咗都照讀（生成會跳過崗位）",
    file: "src/SheetReader.gs",
    find: "  if (!isSpecialSundaysEnabled_()) return [];\n  return readSheet_(SHEETS.SPECIAL_SUNDAYS).filter(function (row) {",
    replace: "  return readSheet_(SHEETS.SPECIAL_SUNDAYS).filter(function (row) {",
    tests: ["tests/round75_cc_special_off_week_title.test.js"]
  },
  {
    id: "cc-checklist-special",
    why: "開季前準備清單照列特別主日兩項",
    file: "src/WebAppPreQuarter.gs",
    find: "  const specialItems = input.specialEnabled === false ? [] : [",
    replace: "  const specialItems = false ? [] : [",
    tests: ["tests/round75_cc_special_off_week_title.test.js"]
  },
  {
    id: "cc-legend-special",
    why: "圖例照列「特殊主日」",
    file: "src/RosterWriter.gs",
    find: "  ].filter(function (r) { return showSpecialRow || r[0] !== labels.specialSkip; });",
    replace: "  ];",
    tests: ["tests/round75_cc_special_off_week_title.test.js"]
  },
  {
    id: "cc-title-not-detected",
    why: "「類型」欄改動偵測唔到",
    file: "src/SheetReader.gs",
    find: "    if (now !== want) out.push({ serviceDate: d, fromTitle: want, toTitle: now });",
    replace: "    if (false) out.push({ serviceDate: d, fromTitle: want, toTitle: now });",
    tests: ["tests/round75_cc_special_off_week_title.test.js"]
  },
  {
    id: "cc-title-not-written",
    why: "儲存時唔寫 ServiceDates.Title",
    file: "src/WebAppSaveConfirm.gs",
    find: "      writeWeekTitles_(quarterId, titleChanges, context.timezone, 'apiSaveAndConfirmExecute');",
    replace: "      // 冇寫",
    tests: ["tests/round75_cc_special_off_week_title.test.js"]
  },
  {
    id: "cc-grid-ignores-title",
    why: "新一版「類型」欄唔用每週標題",
    file: "src/RosterWriter.gs",
    find: "      resolveWeekTypeText_(d.serviceType, specialTitleByDate[d.serviceDate], d.weekTitle)];",
    replace: "      resolveWeekTypeText_(d.serviceType, specialTitleByDate[d.serviceDate], '')];",
    tests: ["tests/round75_cc_special_off_week_title.test.js"]
  },
  {
    id: "cc-title-only-no-ver",
    why: "只改標題唔建立新一版",
    file: "src/StateSource.gs",
    // 第八十二輪批次 IF 組：條件多咗「起點」（`&& !hasStartPoint`），突變照舊拿走「只改標題」嗰半
    find: "  if ((!changes || changes.length === 0) && titleChangeCount === 0 && !hasStartPoint) {",
    replace: "  if ((!changes || changes.length === 0) && !hasStartPoint) {",
    tests: ["tests/round75_cc_special_off_week_title.test.js"]
  },
  {
    id: "cc-title-no-clear",
    why: "改返預設唔清空 Title",
    file: "src/SheetReader.gs",
    find: "    const newTitle = (change.toTitle === '' || change.toTitle === defaultText) ? '' : change.toTitle;",
    replace: "    const newTitle = change.toTitle;",
    tests: ["tests/round75_cc_special_off_week_title.test.js"]
  },
  {
    id: "cd-manual-skip-again",
    why: "人手崗位嘅 grid 改動又整格略過（偵測唔到）",
    file: "src/FineTune.gs",
    find: "    const isManualPost = context.gridRender.autoGenerateByPostId[a.postId] === false;\n",
    replace: "    const isManualPost = context.gridRender.autoGenerateByPostId[a.postId] === false;\n    if (isManualPost) return Object.assign({}, base, { personId: a.personId, isManual: false });\n",
    tests: ["tests/round75_cd_manual_posts_in_sheet.test.js"]
  },
  {
    id: "cd-outside-unresolved",
    why: "外請講員當成「認不出」",
    file: "src/FineTune.gs",
    find: "    if (normalizedGrid !== '' && !resolvedId && !isManualPost) {",
    replace: "    if (normalizedGrid !== '' && !resolvedId) {",
    tests: ["tests/round75_cd_manual_posts_in_sheet.test.js"]
  },
  {
    id: "cd-no-manual-dropdown",
    why: "人手崗位冇名單選單",
    file: "src/GridNameDropdown.gs",
    find: "      const isManualPost = post.autoGenerate === false;\n",
    replace: "      const isManualPost = post.autoGenerate === false;\n      if (isManualPost) { skipped.push({ postId: postId, postNameTC: post.postNameTC, reason: 'NOT_AUTO' }); return; }\n",
    tests: ["tests/round75_cd_manual_posts_in_sheet.test.js"]
  },
  {
    id: "cd-checklist-from-ra",
    why: "未填計數唔睇職事表工作表（照舊只睇長表）",
    file: "src/WebAppPreQuarter.gs",
    find: "  if (gridExists) {\n    const onSheet = readGridFilledManualCells_(",
    replace: "  if (false) {\n    const onSheet = readGridFilledManualCells_(",
    tests: ["tests/round75_cd_manual_posts_in_sheet.test.js"]
  },
  {
    id: "cd-fill-btn-back",
    why: "開季前準備還原〔填講員／翻譯／獻花〕",
    file: "src/ui/ScriptZone2.html",
    find: "      button(PREASSIGN_BUTTON_LABEL, () => openPreAssign(), ''),\n      // 第一百一十二輪批次 UD 組：〔影音組合及協唱〕放在〔預先安排領詩、司琴〕旁邊\n      button(RULE_EXTRAS_BUTTON_LABEL, () => openRuleExtras(), '')\n    ]));",
    replace: "      button(PREASSIGN_BUTTON_LABEL, () => openPreAssign(), ''),\n      // 第一百一十二輪批次 UD 組：〔影音組合及協唱〕放在〔預先安排領詩、司琴〕旁邊\n      button(RULE_EXTRAS_BUTTON_LABEL, () => openRuleExtras(), ''),\n      button('填講員／翻譯／獻花', () => {}, '')\n    ]));",
    tests: ["tests/round75_cd_manual_posts_in_sheet.test.js"]
  },
  {
    id: "ce-unresolved-blocks",
    why: "請系統幫我調整又因為未決定嘅名而整個拒絕",
    file: "src/SuggestionSheet.gs",
    find: "  const undecidedNames = decisionItems.names.filter(function (n) { return !n.checked; });\n",
    replace: "  const undecidedNames = decisionItems.names.filter(function (n) { return !n.checked; });\n  if (undecidedNames.length > 0) return { blocked: true, versionNo: versionNo, unresolved: analysis.unresolved, message: 'x' };\n",
    tests: ["tests/round75_cefg_decisions_save.test.js"]
  },
  {
    id: "ce-temp-name-lost",
    why: "建議表上臨時幫手／未決定嘅名蒸發",
    file: "src/SuggestionSheet.gs",
    find: "      personName: person ? person.nameTC : (String(s.freeText || '').trim() || (s.isManual ? '' : (orig.personName || ''))),",
    replace: "      personName: person ? person.nameTC : (s.isManual ? '' : (orig.personName || '')),",
    tests: ["tests/round75_cefg_decisions_save.test.js"]
  },
  {
    id: "ce-free-text-blank",
    why: "有名冇 PersonID 嘅格當成空格",
    file: "src/FineTune.gs",
    find: "    if (isCellFilled_(s.personId, s.freeText)) return false;\n",
    replace: "    if (s.personId) return false;\n",
    tests: ["tests/round75_cefg_decisions_save.test.js"]
  },
  {
    id: "ce-temp-any-text",
    why: "臨時幫手決定換咗名都照算（唔失效）",
    file: "src/SheetReader.gs",
    find: "      && byKind[k] === normalizeDecisionText_(text);",
    replace: "      && true;",
    tests: ["tests/round75_cefg_decisions_save.test.js"]
  },
  {
    id: "cf-kept-ignored",
    why: "勾咗「保留我的安排」嘅格系統照樣調整",
    file: "src/SuggestionSheet.gs",
    find: "  decisionItems.rules.forEach(function (r) { if (r.checked) keptKeys[r.key] = true; });",
    replace: "  decisionItems.rules.forEach(function (r) { if (false) keptKeys[r.key] = true; });",
    tests: ["tests/round75_cefg_decisions_save.test.js"]
  },
  {
    id: "cf-old-manual-rule",
    why: "還原「親手改過一律唔動」（冇勾都唔調整）",
    file: "src/SuggestionSheet.gs",
    find: "    const untouchable = keptKeys ? !!keptKeys[key] : (manual[key] && !allowed[key]);",
    replace: "    const untouchable = !!(keptKeys && keptKeys[key]) || (manual[key] && !allowed[key]);",
    tests: ["tests/round75_cefg_decisions_save.test.js"]
  },
  {
    id: "cf-no-persist",
    why: "勾選唔即時記住（冇叫 apiSetCellDecisions）",
    file: "src/ui/Script.html",
    find: "      await callServerMutating('apiSetCellDecisions', currentQuarterId, payloads);",
    replace: "      await Promise.resolve(payloads);",
    tests: ["tests/round75_cfg_ui.test.js"]
  },
  {
    id: "cf-check-all-no-ask",
    why: "〔全部勾選〕唔先問一句",
    file: "src/ui/Script.html",
    // 第一百零四輪批次 PA 組：〔全部勾選〕改為頂部、底部兩個（buildCheckAll），find 跟着改
    find: "        } else {\n          confirmBox.hidden = false;\n        }",
    replace: "        } else {\n          setMany(boxes.filter((b) => !b.cb.checked), true);\n        }",
    tests: ["tests/round75_cfg_ui.test.js"]
  },
  {
    id: "cf-no-revert-on-fail",
    why: "記唔到都唔還原勾選框",
    file: "src/ui/Script.html",
    // 第八十二輪批次 IA 組：還原嗰句搬入 else 分支（同時寫「這一格未記住」）
    find: "          cb.checked = !want; state[sk(it)] = !want; changed();\n          note.textContent = '　這一格未能記錄，請再勾一次';",
    replace: "          changed();\n          note.textContent = '　這一格未能記錄，請再勾一次';",
    tests: ["tests/round75_cfg_ui.test.js"]
  },
  {
    id: "cg-no-decision-gate",
    why: "未決定都照樣儲存（後端唔驗）",
    file: "src/WebAppSaveConfirm.gs",
    find: "  if (plan.needsDecision) {\n    throw new Error(buildThreePartMessage_(",
    replace: "  if (false) {\n    throw new Error(buildThreePartMessage_(",
    tests: ["tests/round75_cefg_decisions_save.test.js"]
  },
  {
    id: "cg-kept-no-release-log",
    why: "勾咗保留嘅一定要遵守違反唔寫放行紀錄",
    file: "src/WebAppSaveConfirm.gs",
    find: "  if (plan.violations.kept.length > 0) {\n",
    replace: "  if (false) {\n",
    tests: ["tests/round75_cefg_decisions_save.test.js"]
  },
  {
    id: "cg-unresolved-blocks",
    why: "儲存計劃又因認唔出嘅名即時擋",
    file: "src/WebAppSaveConfirm.gs",
    find: "  const undecidedNames = decisionItems.names.filter(function (n) { return !n.checked; });\n",
    replace: "  const undecidedNames = decisionItems.names.filter(function (n) { return !n.checked; });\n  if (undecidedNames.length > 0) return blocked('UNRESOLVED_NAMES', { message: 'x' });\n",
    tests: ["tests/round75_cefg_decisions_save.test.js"]
  },
  {
    id: "cg-save-btn-always-on",
    why: "未決定都畀撳〔儲存〕",
    file: "src/ui/ScriptZone1.html",
    find: "    saveBtn.disabled = !!decisions && !decisions.allDecided();",
    replace: "    saveBtn.disabled = false;",
    tests: ["tests/round75_cfg_ui.test.js"]
  },
  {
    id: "cg-done-no-adjust",
    why: "儲存完成窗冇〔請系統幫我調整〕",
    file: "src/ui/ScriptZone1.html",
    find: "    const doneActs = [button('知道了', () => closeModalAndRefresh(), ''), adjustBtn];",
    replace: "    const doneActs = [button('知道了', () => closeModalAndRefresh(), '')];",
    tests: ["tests/round75_cfg_ui.test.js"]
  },
  {
    id: "cg-name-renamed-back",
    why: "第 2 步掣還原叫「儲存及寄出」",
    file: "src/ui/ScriptMainFlow.html",
    find: "    const saveBtn = stepButton('儲存', () => openSaveAndConfirm(), {",
    replace: "    const saveBtn = stepButton('儲存及寄出', () => openSaveAndConfirm(), {",
    tests: ["tests/send_recipients_pool.test.js"]
  },
  {
    id: "ch-no-picker",
    why: "第 2 步冇版本下拉",
    file: "src/ui/ScriptMainFlow.html",
    find: "    acts.push((d.versionChoices || []).length > 0 ? buildVersionPicker(d.versionChoices, openNode) : openNode);",
    replace: "    acts.push(openNode);",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-old-shows-edit",
    why: "揀舊版本仍然只顯示〔查看／修改職事表〕",
    file: "src/ui/ScriptMainFlow.html",
    find: "      if (!chosen || chosen.isLatest) {\n        pickedVersionNo_ = null;",
    replace: "      if (true) {\n        pickedVersionNo_ = null;",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-start-no-ask",
    why: "〔用這一版作起點〕唔先問就寫入",
    file: "src/ui/ScriptMainFlow.html",
    find: "      slot.appendChild(stepButton('用這一版作起點', () => openUseVersionAsStartPoint(chosen), {",
    replace: "      slot.appendChild(stepButton('用這一版作起點', () => callServerMutating('apiUseVersionAsStartPoint', currentQuarterId, chosen.versionNo), {",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-titles-from-sheet",
    why: "每週標題照抄工作表（其實係下一版嘅字）",
    file: "src/WebAppRollback.gs",
    find: "  const titles = readVersionWeekTitles_(quarterId, sourceVersionNo, renderContext, auditRows);",
    replace: "  const titles = readGridTypeColumn_(sheet.getName(), timezone);",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-title-no-replay",
    why: "唔睇 AuditLog 標題改動，一律用現在嘅標題",
    file: "src/WebAppRollback.gs",
    find: "    if (String(r[C.ACTION] || '') !== 'WEEK_TITLE_CHANGED') continue;",
    replace: "    continue;",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-no-titles",
    why: "作起點唔寫每週標題",
    file: "src/WebAppRollback.gs",
    find: "  if (typeCol !== -1) {\n    Object.keys(titles).forEach(function (d) {",
    replace: "  if (false) {\n    Object.keys(titles).forEach(function (d) {",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-basis-not-marked",
    why: "儲存後來源冇寫「以第 M 版作起點」",
    file: "src/WebAppSaveConfirm.gs",
    find: "        startPointBasis || VERSION_VALUES.BASIS_FINE_TUNE, plan.baseVersionNo,",
    replace: "        VERSION_VALUES.BASIS_FINE_TUNE, plan.baseVersionNo,",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-marker-sticky",
    why: "起點標記之後每次儲存都沿用",
    file: "src/SheetReader.gs",
    find: "    if (Number(r[C.OLD_VALUE]) !== Number(baseVersionNo)) return;\n",
    replace: "",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-view-no-protect",
    why: "〔查看這一版〕唔設唯讀",
    file: "src/WebAppRollback.gs",
    find: "      if (existing.length === 0) {\n        sheet.protect().setDescription('第 ' + target + ' 版（舊版本），只供查看')",
    replace: "      if (false) {\n        sheet.protect().setDescription('第 ' + target + ' 版（舊版本），只供查看')",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-view-no-restore",
    why: "〔查看這一版〕顯示嘅係下一版改過嘅字",
    file: "src/WebAppRollback.gs",
    find: "      const r = writeVersionContentIntoSheet_(quarterId, target, sheet, timezone);\n      restoredCells",
    replace: "      const r = { cellCount: 0, titleCount: 0 };\n      restoredCells",
    // 第七十八輪批次 FB 組：儲存嗰陣已經還原，呢條改由「儲存時還原唔到、查看時再試」守
    tests: ["tests/round78_fb_base_sheet_restore.test.js"]
  },
  {
    id: "ch-view-latest-locked",
    why: "查看最新一版都加保護",
    file: "src/WebAppRollback.gs",
    find: "  if (target !== findLatestVersionNo_(quarterId)) {\n    try {\n      const r = writeVersionContentIntoSheet_",
    replace: "  if (true) {\n    try {\n      const r = writeVersionContentIntoSheet_",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-author-full-email",
    why: "「由誰」顯示成條電郵",
    file: "src/WebAppRollback.gs",
    find: "    return at > 0 ? e.slice(0, at) : e;",
    replace: "    return e;",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-no-regen-label",
    why: "重新生成都寫成「系統生成」",
    file: "src/WebAppDashboard.gs",
    find: "  if (basis === VERSION_VALUES.BASIS_AUTO_GENERATE && parent !== '') return '重新生成';\n",
    replace: "",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-suggest-as-manual",
    why: "接受建議表嘅版本寫成人手調整",
    file: "src/SuggestionSheet.gs",
    find: "    VERSION_VALUES.BASIS_SUGGESTION, parentVersionNo, 0, false,",
    replace: "    VERSION_VALUES.BASIS_FINE_TUNE, parentVersionNo, 0, false,",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  {
    id: "ch-zone4-rollback-back",
    why: "進階與診斷〔回到上一個版本〕還原",
    file: "src/ui/ScriptZone4.html",
    find: "    // 第七十五輪批次 CH 組：〔回到上一個版本〕拿走——第 2 步嘅版本下拉〔用這一版作起點〕取代佢。\n",
    replace: "    body.appendChild(renderRollbackEntry());\n",
    tests: ["tests/round75_ch_version_picker.test.js"]
  },
  // 第八十二輪批次 ID 組：CI 組「儲存偏好之後問要唔要重新生成」整段拿走（Ivan），
  // 原本 4 條突變（ci-no-ask-after-save／ci-regen-no-typing／ci-later-regenerates／ci-ask-without-version）
  // 冇咗目標，由下面 id- 突變取代。
  {
    id: "cj-temp-not-listed",
    why: "臨時幫手冇列入收不到電郵",
    file: "src/WebAppFlow.gs",
    find: "\n      .concat(split.tempHelpers.map(function (t) { return { name: t.nameTC, reason: '臨時幫手' }; }));",
    replace: ";",
    tests: ["tests/round75_cj_unreachable.test.js"]
  },
  {
    id: "cj-noemail-not-listed",
    why: "名單上冇電郵嘅人冇列出",
    file: "src/WebAppFlow.gs",
    find: "    const noEmailPeople = split.noEmail.map(function (p) { return { name: p.nameTC, reason: '沒有電郵', personId: p.personId }; });",
    replace: "    const noEmailPeople = [].map(function (p) { return { name: p.nameTC, reason: '沒有電郵', personId: p.personId }; });",
    tests: ["tests/round75_cj_unreachable.test.js"]
  },
  {
    id: "cj-external-listed",
    why: "外請講員都逐個列名",
    file: "src/SheetReader.gs",
    find: "    if (autoByPost[String(row[A.POST_ID] || '').trim()] === true) tempCount[name] = (tempCount[name] || 0) + 1;",
    replace: "    if (true) tempCount[name] = (tempCount[name] || 0) + 1;",
    tests: ["tests/round75_cj_unreachable.test.js"]
  },
  {
    id: "cj-error-as-clear",
    why: "查唔到當成全部收到",
    file: "src/ui/Script.html",
    find: "    if (u.error) {\n      return [make('div', { text: '查不到哪幾位收不到電郵（'",
    replace: "    if (false) {\n      return [make('div', { text: '查不到哪幾位收不到電郵（'",
    tests: ["tests/round75_cj_unreachable.test.js"]
  },
  {
    id: "cj-no-external-line",
    why: "冇講另有幾個名字不在名單上",
    file: "src/ui/Script.html",
    find: "    if (u.externalNameCount > 0) {\n      nodes.push(make('div', {\n        text: '另有 '",
    replace: "    if (false) {\n      nodes.push(make('div', {\n        text: '另有 '",
    tests: ["tests/round75_cj_unreachable.test.js"]
  },
  {
    id: "cj-review-confirm-off",
    why: "寄給堂委審閱確認窗冇列",
    file: "src/ui/ScriptZone1.html",
    find: "      // 第七十五輪批次 CJ 組\n      buildUnreachableNodes(preview.unreachable).forEach((n) => nodes.push(n));\n      // 第七十七輪批次 EG 組：上次讀唔到出席系統 ⇒ 講一句（電郵係上次嘅）\n      if (preview.hwcasNotice) nodes.push(make('div', { className: 'warnbox' }, [make('div', { text: preview.hwcasNotice, className: 'lines' })]));\n\n      if (preview.alreadySentCount > 0) {\n        nodes.push(make('div', { className: 'warnbox' }, [\n          make('div', {\n            text: '注意：這個版本已經有 ' + preview.alreadySentCount + ' 位收件人收過信，'",
    replace: "      // 第七十五輪批次 CJ 組\n      // 第七十七輪批次 EG 組：上次讀唔到出席系統 ⇒ 講一句（電郵係上次嘅）\n      if (preview.hwcasNotice) nodes.push(make('div', { className: 'warnbox' }, [make('div', { text: preview.hwcasNotice, className: 'lines' })]));\n\n      if (preview.alreadySentCount > 0) {\n        nodes.push(make('div', { className: 'warnbox' }, [\n          make('div', {\n            text: '注意：這個版本已經有 ' + preview.alreadySentCount + ' 位收件人收過信，'",
    tests: ["tests/round75_cj_unreachable.test.js"]
  },
  {
    id: "cj-review-done-off",
    why: "寄給堂委審閱完成窗冇列",
    file: "src/ui/ScriptZone1.html",
    find: "    // 第七十五輪批次 CJ 組：完成窗同樣列出\n    buildUnreachableNodes(r.unreachable).forEach((n) => nodes.push(n));\n\n    // 規格 2.5 最後一段",
    replace: "\n    // 規格 2.5 最後一段",
    tests: ["tests/round75_cj_unreachable.test.js"]
  },
  {
    id: "cj-official-off",
    why: "正式發出確認窗冇列",
    file: "src/ui/ScriptZone1.html",
    find: "      // 第七十五輪批次 CJ 組\n      buildUnreachableNodes(preview.unreachable, { messagePurpose: 'OFFICIAL' }).forEach((n) => nodes.push(n));\n      // 第七十七輪批次 EG 組：上次讀唔到出席系統 ⇒ 講一句（電郵係上次嘅）\n      if (preview.hwcasNotice) nodes.push(make('div', { className: 'warnbox' }, [make('div', { text: preview.hwcasNotice, className: 'lines' })]));\n\n      if (preview.alreadySentCount > 0) {\n        nodes.push(make('div', { className: 'warnbox' }, [\n          make('div', {\n            text: '注意：這個版本已經有 ' + preview.alreadySentCount + ' 個人收過信，'",
    replace: "      // 第七十五輪批次 CJ 組\n      // 第七十七輪批次 EG 組：上次讀唔到出席系統 ⇒ 講一句（電郵係上次嘅）\n      if (preview.hwcasNotice) nodes.push(make('div', { className: 'warnbox' }, [make('div', { text: preview.hwcasNotice, className: 'lines' })]));\n\n      if (preview.alreadySentCount > 0) {\n        nodes.push(make('div', { className: 'warnbox' }, [\n          make('div', {\n            text: '注意：這個版本已經有 ' + preview.alreadySentCount + ' 個人收過信，'",
    tests: ["tests/round75_cj_unreachable.test.js"]
  },
  {
    id: "cj-preview-no-data",
    why: "寄給堂委審閱預覽冇帶收不到電郵資料",
    file: "src/WebAppFlow.gs",
    find: "  plan.unreachable = buildReviewUnreachablePeople_(quarterId);",
    replace: "",
    tests: ["tests/round75_cj_unreachable.test.js"]
  },
  {
    id: "cp-unavail-only-request",
    why: "完全喺季內嘅人手 Unavailable 唔清",
    file: "src/QuarterReset.gs",
    find: "        if (isUnavailableFullyInQuarter_(dateFrom, dateTo, quarterStart, quarterEnd)) return true;\n",
    replace: "",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-unavail-cross-gone",
    why: "跨季嘅人手 Unavailable 都清走",
    file: "src/QuarterReset.gs",
    find: "  return !!dateFrom && dateFrom >= quarterStart && to <= quarterEnd && to >= dateFrom;",
    replace: "  return !!dateFrom && dateFrom >= quarterStart;",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-unavail-not-listed",
    why: "確認清單冇列會清走嘅 Unavailable",
    file: "src/Menu.gs",
    find: "  if ((plan.unavailableInQuarterDetails || []).length > 0) {\n    lines.push('', '會清除的不能服侍日期（完全在這一季之內）：');",
    replace: "  if (false) {\n    lines.push('', '會清除的不能服侍日期（完全在這一季之內）：');",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-decisions-kept",
    why: "重設唔清逐格決定",
    file: "src/QuarterReset.gs",
    find: "  if ((plan.cellDecisionRows || 0) > 0) {\n    result.cellDecisionRowsDeleted",
    replace: "  if (false) {\n    result.cellDecisionRowsDeleted",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-decisions-all-q",
    why: "清決定連其他季度都清",
    file: "src/QuarterReset.gs",
    find: "    result.cellDecisionRowsDeleted = deleteRowsMatching_(SHEETS.CELL_DECISIONS, function (record) {\n      return String(record[COLUMNS.CELL_DECISIONS.QUARTER_ID] || '').trim() === plan.quarterId;",
    replace: "    result.cellDecisionRowsDeleted = deleteRowsMatching_(SHEETS.CELL_DECISIONS, function (record) {\n      return true;",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-release-survives",
    why: "重設之後舊放行仍然生效",
    file: "src/HardViolationClass.gs",
    find: "  (auditRows || []).forEach(function (row, i) {\n    if (i <= after) return;\n    if (String(row[C.ACTION] || '') !== HARD_RELEASE_ACTION) return;\n    if (String(row[C.TARGET_KEY] || '') !== quarterId) return;\n\n    const notes = String(row[C.NOTES] || '');\n    const at = notes.indexOf(HARD_RELEASE_KEY_PREFIX);",
    replace: "  (auditRows || []).forEach(function (row, i) {\n    if (String(row[C.ACTION] || '') !== HARD_RELEASE_ACTION) return;\n    if (String(row[C.TARGET_KEY] || '') !== quarterId) return;\n\n    const notes = String(row[C.NOTES] || '');\n    const at = notes.indexOf(HARD_RELEASE_KEY_PREFIX);",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-reset-any-quarter",
    why: "重設標記唔分季度",
    file: "src/SheetReader.gs",
    find: "    if (String(row[C.ACTION] || '') === QUARTER_RESET_AUDIT_ACTION\n      && String(row[C.TARGET_KEY] || '').trim() === quarterId) at = i;",
    replace: "    if (String(row[C.ACTION] || '') === QUARTER_RESET_AUDIT_ACTION) at = i;",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-extra-sheets-kept",
    why: "匯入／核對／建議表唔刪",
    file: "src/QuarterReset.gs",
    find: "    plan.extraSheetNames = listQuarterResetExtraSheetNames_(quarterId, ss.getSheets());",
    replace: "    plan.extraSheetNames = [];",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-extra-loose-match",
    why: "名字相似嘅建議表都刪",
    file: "src/QuarterReset.gs",
    find: "    if (name.indexOf(rosterPrefix) === 0 && /^\\d+_建議$/.test(name.slice(rosterPrefix.length))) out.push(name);",
    replace: "    if (name.indexOf(rosterPrefix) === 0 && /_建議/.test(name)) out.push(name);",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-titles-kept",
    why: "每週標題唔清",
    file: "src/QuarterReset.gs",
    find: "          sheet.getRange(i + 3, tCol + 1).setValue('');",
    replace: "          void 0;",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-no-person-notes",
    why: "確認清單冇列會影響這一季的人員設定",
    file: "src/QuarterReset.gs",
    find: "        plan.personSettingNotes.push((names[id] || id) + '　暫不擔任 '",
    replace: "        void (names[id] || id) + ('　暫不擔任 '",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "cp-person-notes-expired",
    why: "已過期嘅人員設定都列出",
    file: "src/QuarterReset.gs",
    find: "        if (to && to < quarterStart) return;\n",
    replace: "",
    tests: ["tests/round75_cp_reset_thorough.test.js"]
  },
  {
    id: "da-blank-id-only",
    why: "清空只有名字嘅格當成冇改動（淨睇 PersonID）",
    file: "src/FineTune.gs",
    find: "    if (normalizedGrid === '' && !a.personId && !originalFreeText_(a)) {",
    replace: "    if (normalizedGrid === '' && !a.personId) {",
    tests: ["tests/round76_da_clear_name_cells.test.js"]
  },
  {
    id: "da-label-as-name",
    why: "顯示標籤（待填）被當成人名存入新版本",
    file: "src/FineTune.gs",
    find: "  return [labels.pending, labels.na, labels.specialSkip, labels.gap].indexOf(t) !== -1 ? '' : t;",
    replace: "  return t;",
    tests: ["tests/round76_da_clear_name_cells.test.js"]
  },
  {
    id: "da-clear-shows-gap",
    why: "清空講員格變成「⚠ 未能安排」",
    file: "src/StateSource.gs",
    find: "        ? ((!s.personId && !manualFreeText) ? blankReasonFlagsOf_(context, s.serviceDate, s.postId, state) : [])",
    replace: "        ? []",
    tests: ["tests/round76_da_clear_name_cells.test.js"]
  },
  {
    id: "da-req-clear-gap",
    why: "有申報嗰條儲存路清空講員格冇補原因",
    file: "src/RequestsApply.gs",
    find: "        ? blankReasonFlagsOf_(context, s.serviceDate, s.postId, resolved.state) : (ruleFlagsByKey[key] || [])",
    replace: "        ? (ruleFlagsByKey[key] || []) : (ruleFlagsByKey[key] || [])",
    tests: ["tests/round76_da_clear_name_cells.test.js"]
  },
  {
    id: "db-send-no-name",
    why: "寄出確認窗把有名字嘅格當成沒有人",
    file: "src/SendWarnings.gs",
    find: "      freeText: originalFreeText_(a),\n",
    replace: "",
    tests: ["tests/round76_db_named_cells_not_blank.test.js"]
  },
  {
    id: "db-filled-id-only",
    why: "「有冇人」淨睇 PersonID",
    file: "src/SheetReader.gs",
    find: "  return String(name === null || name === undefined ? '' : name).trim() !== '';",
    replace: "  return false;",
    tests: ["tests/round76_db_named_cells_not_blank.test.js"]
  },
  {
    id: "db-pending-id-only",
    why: "待補格子淨睇 PersonID",
    file: "src/RequestsApply.gs",
    find: "    if (isCellFilled_(row[C.PERSON_ID], row[C.PERSON_NAME_SNAPSHOT]) || row[C.ASSIGN_SOURCE] !== ASSIGN_SOURCE.SKIPPED) return;",
    replace: "    if (row[C.PERSON_ID] || row[C.ASSIGN_SOURCE] !== ASSIGN_SOURCE.SKIPPED) return;",
    tests: ["tests/round76_db_named_cells_not_blank.test.js"]
  },
  {
    id: "db-import-no-name",
    why: "匯入預覽嘅外請講員冇帶名",
    file: "src/RosterImport.gs",
    find: "personId: '', freeText: typed, isManual: true",
    replace: "personId: '', isManual: true",
    tests: ["tests/round76_db_named_cells_not_blank.test.js"]
  },
  {
    id: "dc-temp-not-in-paper",
    why: "第 4 步名單冇臨時幫手",
    file: "src/WebAppMainFlow.gs",
    find: "      tempHelpers: split.tempHelpers,",
    replace: "      tempHelpers: [],",
    tests: ["tests/round76_dc_temp_helper_paper.test.js"]
  },
  {
    id: "dc-temp-not-preselect",
    why: "臨時幫手冇預設勾選",
    file: "src/ui/ScriptSendPaper.html",
    find: "      (s.tempHelpers || []).forEach((p) => { paperSelection_[p.personId] = true; });\n",
    replace: "",
    tests: ["tests/round76_dc_temp_helper_paper.test.js"]
  },
  {
    id: "dc-ui-no-temp-label",
    why: "名單冇標明臨時幫手",
    file: "src/ui/ScriptSendPaper.html",
    find: "      warn: '⚠ 臨時幫手，收不到電郵'",
    replace: "      warn: '⚠ 查不到電郵'",
    tests: ["tests/round76_dc_temp_helper_paper.test.js"]
  },
  {
    id: "dc-locate-by-id-only",
    why: "個人 PDF 搵唔到臨時幫手嗰幾格（淨睇 PersonID）",
    file: "src/PdfExport.gs",
    find: "    if (tempName) return !String(row[C.PERSON_ID] || '').trim() && String(row[C.PERSON_NAME_SNAPSHOT] || '').trim() === tempName;\n",
    replace: "",
    tests: ["tests/round76_dc_temp_helper_paper.test.js"]
  },
  {
    id: "dc-lookup-key-as-name",
    why: "臨時幫手檔名用咗「NAME:」鍵",
    file: "src/PdfExport.gs",
    find: "  if (tempName) return tempName;\n  const people",
    replace: "  const people",
    tests: ["tests/round76_dc_temp_helper_paper.test.js"]
  },
  {
    id: "dc-files-unfixable",
    why: "臨時幫手 PDF 被當成「NameMapping 查不到」",
    file: "src/PaperPack.gs",
    find: "    const nameTC = nameById[id] || tempHelperNameFromPaperKey_(id);",
    replace: "    const nameTC = nameById[id] || '';",
    tests: ["tests/round76_dc_temp_helper_paper.test.js"]
  },
  {
    id: "dc-count-mismatch",
    why: "寄出窗同第 4 步唔係同一份名單（收不到電郵漏咗臨時幫手）",
    file: "src/SheetReader.gs",
    find: "    if (autoByPost[String(row[A.POST_ID] || '').trim()] === true) tempCount[name] = (tempCount[name] || 0) + 1;\n    else external[name] = true;",
    replace: "    if (autoByPost[String(row[A.POST_ID] || '').trim()] === true) return;\n    else external[name] = true;",
    tests: ["tests/round76_dc_temp_helper_paper.test.js"]
  },
  {
    id: "ea-ongoing-beats-qtr",
    why: "長期行蓋過只限某一季嘅行（只限行應該優先）",
    file: "src/PersonPostWeight.gs",
    find: "  if (a.scope !== b.scope) return a.scope === WEIGHT_SCOPE.QUARTER;",
    replace: "  if (a.scope !== b.scope) return a.scope === WEIGHT_SCOPE.ONGOING;",
    tests: ["tests/round77_ea_weight_scope.test.js"]
  },
  {
    id: "ea-zero-row-skipped",
    why: "只限某一季嘅 Adjust=0 行被略過，蓋唔到長期偏好",
    file: "src/PersonPostWeight.gs",
    find: "    const key = personId + '|' + postId;\n    if (!candidates[key] || weightRowOutranks_(candidate, candidates[key])) candidates[key] = candidate;",
    replace: "    const key = personId + '|' + postId;\n    if (adjust === 0) return;\n    if (!candidates[key] || weightRowOutranks_(candidate, candidates[key])) candidates[key] = candidate;",
    tests: ["tests/round77_ea_weight_scope.test.js"]
  },
  {
    id: "ea-qtr-row-no-end",
    why: "只限這一季寫成長期行（冇 EffectiveTo）",
    file: "src/WebAppWeightEdit.gs",
    find: "        effectiveFrom: quarter.startDate, effectiveTo: quarter.endDate,",
    replace: "        effectiveFrom: quarter.startDate, effectiveTo: '',",
    tests: ["tests/round77_ea_weight_scope.test.js"]
  },
  {
    id: "ea-release-on-start",
    why: "之後各季都用：解除舊行填季初（唔係季初前一日），上一季會受影響",
    file: "src/WebAppWeightEdit.gs",
    find: "        wasAdjust: r.adjust, wasTargetCount: hasFixedTarget_(r) ? r.targetCount : null, effectiveTo: dayBefore,",
    replace: "        wasAdjust: r.adjust, wasTargetCount: hasFixedTarget_(r) ? r.targetCount : null, effectiveTo: quarter.startDate,",
    tests: ["tests/round77_ea_weight_scope.test.js"]
  },
  {
    id: "ea-matrix-ref-today",
    why: "偏好畫面用今日做參考日期（應該係所揀季度嘅開始日）",
    file: "src/WebAppWeightEdit.gs",
    find: "    const referenceDate = scope ? scope.startDate : today;",
    replace: "    const referenceDate = today;",
    tests: ["tests/round77_ea_weight_scope.test.js"]
  },
  {
    id: "ea-ui-default-future",
    why: "「也用於之後的季度」預設勾咗（Ivan：預設不勾）",
    file: "src/ui/ScriptZone3.html",
    find: "    futureBox.checked = weightApplyFuture;",
    replace: "    futureBox.checked = true;",
    tests: ["tests/round77_ea_weight_scope.test.js"]
  },
  {
    id: "ea-ui-no-scope-opts",
    why: "儲存時冇傳季度同範圍（後端會當冇季度）",
    file: "src/ui/ScriptZone3.html",
    find: "          const res = await callServerMutating('apiSavePersonPostWeightBatch', changes,\n            { quarterId: currentQuarterId, applyToFuture: weightApplyFuture === true });",
    replace: "          const res = await callServerMutating('apiSavePersonPostWeightBatch', changes);",
    tests: ["tests/round77_ea_weight_scope.test.js"]
  },
  {
    id: "eb-view-url-edit",
    why: "〔查看這一版〕嘅唯讀顯示網址砌成 /edit（擁有人可以改舊版本）",
    file: "src/WebAppDashboard.gs",
    find: "const GRID_SHEET_VIEW_SUFFIX = '/preview';",
    replace: "const GRID_SHEET_VIEW_SUFFIX = '/edit';",
    tests: ["tests/round77_eb_view_version_readonly.test.js"]
  },
  {
    id: "eb-choices-old-edit",
    why: "版本下拉舊版本嘅網址用 /edit",
    file: "src/WebAppRollback.gs",
    find: "        sheetUrl: versionNo === latestVersionNo\n          ? buildGridSheetUrl_(String(row[V.SHEET_NAME] || '').trim())\n          : buildGridSheetViewUrl_(String(row[V.SHEET_NAME] || '').trim()),",
    replace: "        sheetUrl: buildGridSheetUrl_(String(row[V.SHEET_NAME] || '').trim()),",
    tests: ["tests/round77_eb_view_version_readonly.test.js"]
  },
  {
    id: "eb-open-returns-edit",
    why: "apiOpenVersionForViewing 回 /edit 網址",
    file: "src/WebAppRollback.gs",
    find: "    url: target === findLatestVersionNo_(quarterId)\n      ? buildGridSheetUrl_(found.sheetName) : buildGridSheetViewUrl_(found.sheetName),",
    replace: "    url: buildGridSheetUrl_(found.sheetName),",
    tests: ["tests/round77_eb_view_version_readonly.test.js"]
  },
  {
    id: "ec-counts-not-saved",
    why: "registerVersion_ 冇寫 ChangeCounts（版本來源永遠冇格數）",
    file: "src/RosterWriter.gs",
    find: "  record[C.CHANGE_COUNTS] = formatVersionChangeCounts_(changeCounts || null);",
    replace: "  record[C.CHANGE_COUNTS] = '';",
    tests: ["tests/round77_ec_version_source_counts.test.js"]
  },
  {
    id: "ec-no-header-ensure",
    why: "舊試算表冇 ChangeCounts 欄嗰陣唔補欄（數字靜靜被丟）",
    file: "src/RosterWriter.gs",
    find: "  if (headers.indexOf(C.CHANGE_COUNTS) === -1) {",
    replace: "  if (false) {",
    tests: ["tests/round77_ec_version_source_counts.test.js"]
  },
  {
    id: "ec-text-drops-system",
    why: "來源文字漏咗「系統調整 M 格」",
    file: "src/WebAppDashboard.gs",
    find: "  const system = counts.system > 0 ? '系統調整 ' + counts.system + ' 格' : '';",
    replace: "  const system = '';",
    tests: ["tests/round77_ec_version_source_counts.test.js"]
  },
  {
    id: "ec-start-counts-all",
    why: "用舊版本作起點嗰陣，起點寫入嘅格全部當成人手改動",
    file: "src/WebAppSaveConfirm.gs",
    find: "      : countManualChangesBeyondStartPoint_(quarterId, startPointNo, resolved.changes, context),",
    replace: "      : resolved.changes.length,",
    tests: ["tests/round77_ec_version_source_counts.test.js"]
  },
  {
    id: "ec-accept-no-counts",
    why: "接受建議嗰陣冇把人手／系統格數寫入版本",
    file: "src/SuggestionSheet.gs",
    // 第七十八輪批次 FC 組：人手格數加咗類型改動
    find: "  const changeCounts = fp && fp.counts\n    ? { manual: fp.counts.manual + titleChanges.length, system: fp.counts.system, startPoint: null } : null;",
    replace: "  const changeCounts = null;",
    tests: ["tests/round77_ec_version_source_counts.test.js"]
  },
  {
    id: "ec-fp-no-counts",
    why: "建立建議表嗰陣冇記低幹事改咗幾多格",
    file: "src/SuggestionSheet.gs",
    find: "  const manual = counts ? Math.round(Number(counts.manual)) || 0 : '';",
    replace: "  const manual = '';",
    tests: ["tests/round77_ec_version_source_counts.test.js"]
  },
  {
    id: "ec-dash-old-text",
    why: "狀態卡仍然用舊嘅來源文字（同版本下拉唔一致）",
    file: "src/WebAppDashboard.gs",
    find: "      basisText: row ? buildVersionSourceText_(row) : '（沒有說明）',",
    replace: "      basisText: row ? buildVersionBasisText_(row[V.BASIS]) : '（沒有說明）',",
    tests: ["tests/round77_ec_version_source_counts.test.js"]
  },
  {
    id: "ed-save-secondary",
    why: "〔儲存〕又變返灰色次要按鈕（Ivan：要同〔查看／修改職事表〕一樣顯眼）",
    file: "src/ui/ScriptMainFlow.html",
    find: "      className: 'primary-big',\n      title: save.enabled ? '' : (save.disabledReason || '')",
    replace: "      className: 'secondary',\n      title: save.enabled ? '' : (save.disabledReason || '')",
    tests: ["tests/round77_ed_save_button_primary.test.js"]
  },
  {
    id: "ed-save-small",
    why: "〔儲存〕字體內距同〔查看／修改職事表〕唔一樣",
    file: "src/ui/ScriptMainFlow.html",
    find: "    saveBtn.style.fontSize = 'var(--fs-lg)';\n    saveBtn.style.padding = '12px 22px';\n",
    replace: "",
    tests: ["tests/round77_ed_save_button_primary.test.js"]
  },
  {
    id: "ee-pick-empty-extra",
    why: "只填自行輸入電郵、一位都冇勾 ⇒ 又變返「一位都沒有選」寄唔出",
    file: "src/SendOptions.gs",
    find: "  if (scope === SEND_RECIPIENT_SCOPE.PICK && pickedCount === 0 && extraEmails.length === 0) {",
    replace: "  if (scope === SEND_RECIPIENT_SCOPE.PICK && pickedCount === 0) {",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-all-no-reason",
    why: "〔給所有人〕喺正式發出之後冇俾每人一個理由（內容冇變嘅會被 SKIPPED_UNCHANGED 擋走）",
    file: "src/ResendFlow.gs",
    find: "          context.notifyReasonByPerson[key] = decision.sendMode === SEND_MODE.ALL\n            ? '幹事選擇寄給所有人（包括安排沒有改動的人）'\n            : '幹事指定要寄給這一位';",
    replace: "          context.notifyReasonByPerson[key] = '幹事指定要寄給這一位';",
    tests: ["tests/round77_ee_send_buttons.test.js", "tests/send_options.test.js"]
  },
  {
    id: "ee-allkind-none",
    why: "正式發出之後、冇人改過 ⇒〔給所有人〕變成「現在沒有可以寄的東西」",
    file: "src/WebAppSendPlan.gs",
    find: "  if (state && state.stage === QUARTER_STAGE.OFFICIAL_SENT && !unsaved) return SEND_KIND.RESEND;",
    replace: "  if (false) return SEND_KIND.RESEND;",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-all-drops-noemail",
    why: "〔給所有人〕唔講有幾多位冇電郵（第 4 步要印紙本嘅人靜靜消失）",
    file: "src/WebAppSendPlan.gs",
    find: "      noEmailCount: noEmail.length,",
    replace: "      noEmailCount: 0,",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-default-fixed-again",
    why: "〔選擇其他〕又預設勾返固定收件人（唔係有改動嗰組）",
    file: "src/WebAppSendPlan.gs",
    find: "      defaultPickedKeys: defaultPickedKeysForChanged_(snap.pool, snap.lastSent),",
    replace: "      defaultPickedKeys: defaultPickedKeysForStage_(sendKindToStage_(kind) || MAIL_STAGES.OFFICIAL, snap.fixedMembers),",
    tests: ["tests/send_fixed_recipients.test.js"]
  },
  {
    id: "ee-changed-incl-notrecv",
    why: "〔變動的人〕把「上一次沒有收到」嘅人都列入（寄出窗同確認窗人數唔一致）",
    file: "src/WebAppSendPlan.gs",
    find: "    const people = (plan.changed || []).filter(function (c) { return c.arrangementChanged; }).map(function (c) {",
    replace: "    const people = (plan.changed || []).filter(function (c) { return true; }).map(function (c) {",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-official-once-narrow",
    why: "officialSentOnce 只認 OFFICIAL（改動後重發／系統外寄出過都唔算正式發出過）",
    file: "src/WebAppDashboard.gs",
    find: "    if (stage === MAIL_STAGES.OFFICIAL || stage === MAIL_STAGES.RESEND\n        || String(row[C.STATUS] || '').trim().toUpperCase() === MAIL_STATUS.EXTERNAL) {\n      officialSentOnce = true;\n    }",
    replace: "    if (stage === MAIL_STAGES.OFFICIAL) officialSentOnce = true;",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-step5-ignores-all",
    why: "改動後重發嘅計劃入口唔認〔給所有人〕（冇人改過就當 NO_CHANGES）",
    file: "src/WebAppFlow.gs",
    find: "  if (changedPlan.changed.length > 0 || resendHasExplicitRecipients_(sendOptions)) {",
    replace: "  if (changedPlan.changed.length > 0) {",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-config-default-false",
    why: "SEND_ALL_INCLUDES_FIXED 種子預設 FALSE（辦公室收唔到正式發出）",
    file: "src/ConfigSeed.gs",
    find: "      key: CONFIG_KEYS.SEND_ALL_INCLUDES_FIXED, type: CONFIG_TYPES.BOOL, group: 'MAIL',\n      defaultValue: 'TRUE',",
    replace: "      key: CONFIG_KEYS.SEND_ALL_INCLUDES_FIXED, type: CONFIG_TYPES.BOOL, group: 'MAIL',\n      defaultValue: 'FALSE',",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-ui-save-continue",
    why: "未儲存窗又出返〔立即儲存並繼續〕、冇〔寄出上一個版本〕",
    file: "src/ui/ScriptSendPaper.html",
    find: "      acts.push(button('寄出上一個版本（' + versionText + '）', () => {\n        closeModal();\n        // ⚠️ `allowUnsaved: true` —— **布林 `true`，唔係字串**。後端 `resolveAllowUnsavedFlag_()` 只認布林。\n        renderSendMain(s, { allowUnsaved: true });\n      }, 'secondary'));",
    replace: "      acts.push(button('立即儲存並繼續', () => { closeModal(); openSaveAndConfirm(); }, ''));",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-ui-all-has-picker",
    why: "〔給所有人〕主窗仲有〔選擇收件人〕",
    file: "src/ui/ScriptSendPaper.html",
    find: "    if (sendMode_ === 'ALL') {\n      const d = sendModeData_ || {};\n      if (d.noEmailCount > 0) {",
    replace: "    if (sendMode_ === 'ALL' && false) {\n      const d = sendModeData_ || {};\n      if (d.noEmailCount > 0) {",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-ui-no-auto-picker",
    why: "〔選擇其他〕唔會自動打開〔選擇收件人〕",
    file: "src/ui/ScriptSendPaper.html",
    find: "    if (!pickerAutoOpened_) {\n      pickerAutoOpened_ = true;\n      openSendRecipients(s);\n    }\n",
    replace: "",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-ui-old-list-label",
    why: "收件人視窗嗰粒掣仲叫〔用這一份名單〕",
    file: "src/ui/ScriptSendPaper.html",
    find: "        button('確認', () => {\n          sendOptions_.pickedKeys = Object.keys(selected).filter((k) => selected[k] === true);",
    replace: "        button('用這一份名單', () => {\n          sendOptions_.pickedKeys = Object.keys(selected).filter((k) => selected[k] === true);",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-ui-changed-always",
    why: "〔變動的人〕未正式發出都可以撳",
    file: "src/ui/ScriptMainFlow.html",
    find: "          disabled: !has || !officialOnce,",
    replace: "          disabled: !has,",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ee-ui-resend-all-text",
    why: "〔給所有人〕嘅改動後重發確認窗冇寫明「全部 N 位都會收到」",
    file: "src/ui/ScriptZone1.html",
    find: "      if (plan.sendMode === 'ALL') {\n        nodes.unshift(",
    replace: "      if (false) {\n        nodes.unshift(",
    tests: ["tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "ef-zone3-collapsed",
    why: "常用設定一開始又係摺埋（Ivan：預設展開）",
    file: "src/ui/Index.html",
    find: "    <button class=\"zone-head\" id=\"zone3Head\" type=\"button\" aria-expanded=\"true\">",
    replace: "    <button class=\"zone-head\" id=\"zone3Head\" type=\"button\" aria-expanded=\"false\">",
    tests: ["tests/round77_ef_settings_zone.test.js"]
  },
  {
    id: "ef-zone3-not-rerender",
    why: "重新整理／換季度之後常用設定唔會再展開重畫",
    file: "src/ui/Script.html",
    find: "    if (typeof renderZone3Always === 'function') renderZone3Always(dashboardState_);\n",
    replace: "",
    tests: ["tests/round77_ef_settings_zone.test.js"]
  },
  {
    id: "ef-people-link-back",
    why: "〔人員與電郵〕又出返嚟",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/ui/ScriptZone3.html",
    find: "      body.appendChild(row([\n        settingsSheetLink('身分（堂委／執事）', links.roles, 'Roles'),",
    replace: "      body.appendChild(row([\n        settingsSheetLink('人員與電郵', links.people, 'NameMapping'),\n        settingsSheetLink('身分（堂委／執事）', links.roles, 'Roles'),",
    tests: ["tests/round77_ef_settings_zone.test.js"]
  },
  {
    id: "ef-active-sentence",
    why: "「Active 改成 FALSE」嗰句又出返嚟",
    file: "src/ui/ScriptZone3.html",
    find: "      + '身分和固定收件人在試算表那一張工作表改（會在新分頁打開）。'));",
    replace: "      + '身分和固定收件人在試算表那一張工作表改（會在新分頁打開）。不再服侍的人請把「Active」改成 FALSE。'));",
    tests: ["tests/round77_ef_settings_zone.test.js"]
  },
  {
    id: "eg-sync-overwrites-name",
    why: "同步嗰陣連 NameTC 都改成出席系統嘅寫法（Ivan：名字保留職事表寫法）",
    file: "src/HwcasSync.gs",
    find: "    if (Object.keys(updates).length === 0) return;\n    updates[M.SYNCED_AT] = now;",
    replace: "    updates[M.NAME_TC] = h['name'];\n    updates[M.SYNCED_AT] = now;",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-sync-keeps-old-email",
    why: "出席系統空白嗰陣唔清空（電郵應該跟出席系統）",
    file: "src/HwcasSync.gs",
    find: "    const emailChanged = oldEmail !== h.email;",
    replace: "    const emailChanged = oldEmail !== h.email && h.email !== '';",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-dup-no-still-syncs",
    why: "兩行同一個編號都照改（應該列入「重複」、兩位都唔改）",
    file: "src/HwcasSync.gs",
    find: "    if (people.length > 1) {\n      // 兩行用同一個編號 ⇒ 唔知邊一行先係佢，一律唔改，列出嚟\n      duplicates.push({ memberNo: no, people: people.map(function (p) { return { personId: p.personId, nameTC: p.nameTC }; }) });\n      return;\n    }",
    replace: "    if (people.length > 1) {\n      duplicates.push({ memberNo: no, people: people.map(function (p) { return { personId: p.personId, nameTC: p.nameTC }; }) });\n    }",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-no-10min-skip",
    why: "寄出前每次都重讀出席系統（10 分鐘內應該略過）",
    file: "src/SheetReader.gs",
    find: "  if (o.force !== true && status.lastAtMs > 0 && Date.now() - status.lastAtMs < HWCAS_SYNC_MIN_INTERVAL_MS) {",
    replace: "  if (false) {",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-read-fail-throws",
    why: "讀唔到出席系統就拋錯（會令主畫面／寄出失敗）",
    file: "src/SheetReader.gs",
    find: "  } catch (err) {\n    log_('WARN', '出席系統同步失敗（照用上次的電郵）：' + err.message);",
    replace: "  } catch (err) {\n    throw err;",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-link-changes-name",
    why: "〔連結勾了的人〕順手把名字改成出席系統嘅寫法",
    file: "src/WebAppHwcas.gs",
    find: "    updates[M.MEMBER_NO] = memberNo.value;\n    const derived = deriveCongregationAndType_(key, prefixMap);",
    replace: "    updates[M.MEMBER_NO] = memberNo.value;\n    updates[M.NAME_TC] = hwcas.byNo[key].name + '（出席系統）';\n    const derived = deriveCongregationAndType_(key, prefixMap);",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-link-no-sync-after",
    why: "連結完唔即時更新電郵",
    file: "src/WebAppHwcas.gs",
    find: "  const sync = linked.length > 0 ? runHwcasSyncSafely_({ force: true }) : null;",
    replace: "  const sync = null;",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-add-uses-hwcas-name",
    why: "〔加入名單〕新行用出席系統嘅名（應該用職事表寫法）",
    file: "src/WebAppHwcas.gs",
    find: "  record[M.NAME_TC] = nameTC;                    // ⚠️ 職事表上嘅寫法，唔係出席系統嘅",
    replace: "  record[M.NAME_TC] = entry['name'];",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-add-dup-member-no",
    why: "編號已經喺名單上都照新增多一個人",
    file: "src/WebAppHwcas.gs",
    find: "  if (existing) {\n    return {\n      ok: false, existing: existing, canAlias: existing.nameTC !== nameTC,",
    replace: "  if (false) {\n    return {\n      ok: false, existing: existing, canAlias: existing.nameTC !== nameTC,",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-add-not-in-hwcas",
    why: "出席系統搵唔到都照新增（應該唔可以）",
    file: "src/WebAppHwcas.gs",
    find: "  const entry = hwcas.byNo[key];\n  if (!entry) {",
    replace: "  const entry = hwcas.byNo[key] || { name: '', email: '', names: [] };\n  if (false) {",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-dash-no-sync-line",
    why: "主畫面冇「電郵已由出席系統更新（…）」／「讀不到出席系統」嗰句",
    file: "src/WebAppDashboard.gs",
    find: "    hwcasSync: describeHwcasSyncForDashboard_(),",
    replace: "    hwcasSync: { line: '', errorText: '', syncedAtText: '' },",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-send-no-presync",
    why: "寄出路寄信之前唔同步",
    file: "src/WebAppFlow.gs",
    find: "  logSendWithUnsavedRelease_(quarterId, '正式發出給全體', guard);\n  // 第七十七輪批次 EG 組：寄之前由出席系統更新電郵\n  syncPeopleFromHwcasBeforeSend_();",
    replace: "  logSendWithUnsavedRelease_(quarterId, '正式發出給全體', guard);",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-ui-manual-email",
    why: "〔加入名單〕畫面又有人手打電郵嘅格",
    file: "src/ui/ScriptZone1.html",
    find: "      if (!r.ok) {\n        nodes.push(make('div', { className: 'warnbox' }, [make('div', { text: r.message || '讀不到出席系統。', className: 'warn-head' })]));",
    replace: "      const emailInput = document.createElement('input'); emailInput.type = 'text'; emailInput.placeholder = '電郵'; nodes.push(emailInput);\n      if (!r.ok) {\n        nodes.push(make('div', { className: 'warnbox' }, [make('div', { text: r.message || '讀不到出席系統。', className: 'warn-head' })]));",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eg-ui-no-load-sync",
    why: "幹事介面載入時唔叫出席系統同步",
    file: "src/ui/ScriptBoot.html",
    find: "    if (!viewOnly_) syncHwcasOnLoad();\n",
    replace: "",
    tests: ["tests/round77_eg_hwcas_method_a.test.js"]
  },
  {
    id: "eh-f1-no-ts-guard",
    why: "起點標記唔睇時間（重設前留低嘅舊標記又會變成今次嘅起點）",
    file: "src/SheetReader.gs",
    find: "    if (ts) {\n      if (g.versionCreatedAt && ts < g.versionCreatedAt) return;\n      if (g.lastResetAt && ts < g.lastResetAt) return;\n    }\n",
    replace: "",
    tests: ["tests/round77_eh_round76_gaps.test.js"]
  },
  {
    id: "eh-f1-no-reset-guard",
    why: "起點標記唔理該季最後一次重設",
    file: "src/SheetReader.gs",
    find: "      if (g.lastResetAt && ts < g.lastResetAt) return;\n",
    replace: "",
    tests: ["tests/round77_eh_round76_gaps.test.js"]
  },
  {
    id: "eh-f2-flags-only",
    why: "「沒有人」又靠上一版旗標判斷（清空嘅講員／獻花被當成空格）",
    file: "src/FineTune.gs",
    find: "    if (autoByPost && autoByPost[s.postId] === false) return false;\n",
    replace: "",
    tests: ["tests/round77_eh_round76_gaps.test.js"]
  },
  {
    id: "eh-f3-no-temp-helper",
    why: "第 4 步卡片標題又漏計臨時幫手",
    file: "src/WebAppMainFlow.gs",
    find: "  return split.noEmail.concat(split.tempHelpers || []);",
    replace: "  return split.noEmail;",
    tests: ["tests/round77_eh_round76_gaps.test.js"]
  },
  {
    id: "eh-wording-no-ranges",
    why: "版本號唔合併（又係「第 1 及第 2 及第 3…」）",
    file: "src/WebAppSendPlan.gs",
    find: "    const ranges = formatVersionNoRanges_(tail);",
    replace: "    const ranges = tail.map(String);",
    tests: ["tests/round77_eh_round76_gaps.test.js"]
  },
  // ── 第七十八輪批次 FA 組：〔給所有人〕確認窗每一位都有現時安排 ──
  {
    id: "fa-no-current-summary",
    why: "唔喺改動名單入面嘅收件人冇「現在」摘要（又變成「這一季沒有安排」）",
    file: "src/WebAppGuards.gs",
    find: "      currentSummary = now ? now.currentSummary : '';",
    replace: "      currentSummary = '';",
    tests: ["tests/round78_fa_sendall_current.test.js"]
  },
  {
    id: "fa-has-assign-false",
    why: "唔喺改動名單入面嘅收件人一律當冇崗位",
    file: "src/WebAppGuards.gs",
    find: "      hasAssignments = currentByPerson ? !!now : null;",
    replace: "      hasAssignments = false;",
    tests: ["tests/round78_fa_sendall_current.test.js"]
  },
  {
    id: "fa-flow-no-current",
    why: "apiStep5Plan() 冇把每一位嘅現時安排傳入確認窗",
    file: "src/WebAppFlow.gs",
    find: "readResendChangeNotes_(quarterId, changedPlan.versionNo), changedPlan.currentByPerson);",
    replace: "readResendChangeNotes_(quarterId, changedPlan.versionNo));",
    tests: ["tests/round78_fa_sendall_current.test.js"]
  },
  {
    id: "fa-unknown-as-none",
    why: "攞唔到「現在」資料嗰陣扮冇安排",
    file: "src/ui/ScriptZone1.html",
    find: "      ? '這一季沒有安排' : (c.currentSummary || '（現在的安排沒有記錄）'));",
    replace: "      ? '這一季沒有安排' : (c.currentSummary || '（這一季沒有安排）'));",
    tests: ["tests/round78_fa_sendall_current.test.js"]
  },
  {
    id: "fa-ui-no-unchanged",
    why: "冇改動嘅人冇寫「安排沒有改動」",
    file: "src/ui/ScriptZone1.html",
    find: "      item.appendChild(make('div', { text: '安排沒有改動', className: 'vio-row muted' }));\n",
    replace: "",
    tests: ["tests/round78_fa_sendall_current.test.js"]
  },
  // ── 第七十八輪批次 FB 組：儲存新版本時還原舊表；〔查看這一版〕先準備、後開啟 ──
  {
    id: "fb-save-no-restore",
    why: "〔儲存〕之後舊表留住人手改動（查看舊版本見到嘅唔係嗰一版）",
    file: "src/WebAppSaveConfirm.gs",
    find: "    : restoreBaseSheetAfterNewVersion_(quarterId, plan.baseVersionNo, 'apiSaveAndConfirmExecute').failed;",
    replace: "    : '';",
    tests: ["tests/round78_fb_base_sheet_restore.test.js"]
  },
  {
    id: "fb-accept-no-restore",
    why: "接受建議之後舊表留住人手改動",
    file: "src/SuggestionSheet.gs",
    find: "  const baseSheetRestore = restoreBaseSheetAfterNewVersion_(quarterId, versionNo, 'apiAcceptSuggestion');",
    replace: "  const baseSheetRestore = { restoredCells: 0, failed: '' };",
    tests: ["tests/round78_fb_base_sheet_restore.test.js"]
  },
  {
    id: "fb-requests-no-restore",
    why: "套用修改申報（步驟 3、5、〔儲存〕有申報）之後舊表冇還原",
    file: "src/RequestsApply.gs",
    find: "  const baseSheetRestore = restoreBaseSheetAfterNewVersion_(plan.quarterId, plan.baseVersionNo, 'applyRequests_');",
    replace: "  const baseSheetRestore = { restoredCells: 0, failed: '' };",
    tests: ["tests/round78_fb_base_sheet_restore.test.js"]
  },
  {
    id: "fb-restore-fail-throws",
    why: "舊表還原唔到就令成個儲存失敗（新版本其實已經建立咗）",
    file: "src/SheetReader.gs",
    find: "    out.failed = String((err && err.message) || err);\n",
    replace: "    throw err;\n",
    tests: ["tests/round78_fb_base_sheet_restore.test.js"]
  },
  {
    id: "fb-view-fire-forget",
    why: "〔查看這一版〕又變返射後不理（未還原完就開網址）",
    file: "src/ui/ScriptMainFlow.html",
    find: "      const r = await callServerMutating('apiOpenVersionForViewing', currentQuarterId, v.versionNo);",
    replace: "      const r = {}; callServerMutating('apiOpenVersionForViewing', currentQuarterId, v.versionNo);",
    tests: ["tests/round78_fb_base_sheet_restore.test.js"]
  },
  {
    id: "fb-view-no-warnbox",
    why: "〔查看這一版〕還原失敗時沉默（冇黃框）",
    file: "src/ui/ScriptMainFlow.html",
    find: "      if (r && r.restoreFailed) {",
    replace: "      if (false) {",
    tests: ["tests/round78_fb_base_sheet_restore.test.js"]
  },
  {
    id: "fb-done-no-warnbox",
    why: "儲存完成窗唔講舊表還原唔到",
    file: "src/ui/Script.html",
    find: "    if (!result || !result.baseSheetRestoreFailed) return null;",
    replace: "    return null;",
    tests: ["tests/round78_fb_base_sheet_restore.test.js"]
  },
  // ── 第七十八輪批次 FC 組：接受建議時帶入「類型」改動；人手格數包括類型 ──
  {
    id: "fc-accept-drop-title",
    why: "接受建議時類型改動靜靜丟咗（新一版返返原本嘅類型）",
    file: "src/SuggestionSheet.gs",
    find: "  if (titleChanges.length > 0) {\n    writeWeekTitles_(quarterId, titleChanges, timezone, 'apiAcceptSuggestion');\n  }\n",
    replace: "",
    tests: ["tests/round78_fc_title_on_accept.test.js"]
  },
  {
    id: "fc-accept-manual-no-ttl",
    why: "接受建議嘅人手格數唔計類型（同〔檢查我的改動〕對唔上）",
    file: "src/SuggestionSheet.gs",
    find: "    ? { manual: fp.counts.manual + titleChanges.length, system: fp.counts.system, startPoint: null } : null;",
    replace: "    ? { manual: fp.counts.manual, system: fp.counts.system, startPoint: null } : null;",
    tests: ["tests/round78_fc_title_on_accept.test.js"]
  },
  {
    id: "fc-save-manual-no-ttl",
    why: "〔儲存〕嘅人手格數唔計類型",
    file: "src/WebAppSaveConfirm.gs",
    find: "      ? resolved.changes.length + titleChanges.length\n",
    replace: "      ? resolved.changes.length\n",
    tests: ["tests/round78_fc_title_on_accept.test.js"]
  },
  {
    id: "fc-sug-title-ignored",
    why: "建議表上改嘅類型冇帶入（唔係以建議表為準）",
    file: "src/SuggestionSheet.gs",
    find: "  (fromSuggestion || []).forEach(function (c) { byDate[c.serviceDate] = c; });\n",
    replace: "",
    tests: ["tests/round78_fc_title_on_accept.test.js"]
  },
  {
    id: "fc-done-no-title-row",
    why: "接受建議完成窗冇列類型嗰一行",
    file: "src/SuggestionSheet.gs",
    find: "      }), acceptPostNames, 'MANUAL').concat(buildWeekTitleChangeRows_(titleChanges)),",
    replace: "      }), acceptPostNames, 'MANUAL'),",
    tests: ["tests/round78_fc_title_on_accept.test.js"]
  },
  // ── 第七十八輪批次 FD 組：〔儲存〕確認窗嘅字眼 ──
  {
    id: "fd-spec-old-wording",
    why: "介面規格又寫返「儲存前的確認窗」（一切正常其實唔出）",
    file: "docs/幹事介面規格.md",
    find: "  （當時：確認畫面多了一個 ☐ 儲存之後直接去寄出，**預設不勾**；",
    replace: "  儲存前的確認窗多了一個 ☐ 儲存之後直接去寄出，**預設不勾**；",
    tests: ["tests/round78_fd_save_wording.test.js"]
  },
  {
    id: "fd-scan-misses-old",
    why: "靜態檢查捉唔到「儲存前的確認窗」",
    file: "tools/scan-static-risks.js",
    find: "  /儲存前的確認窗/,\n",
    replace: "",
    tests: ["tests/round78_fd_save_wording.test.js"]
  },
  // ── 第七十八輪批次 FE 組：快路只睇今次帶出嘅「盡量避免」──
  {
    id: "fe-ui-all-semi-hard",
    why: "上一版已存嘅「盡量避免」又令每次儲存都彈確認窗",
    file: "src/ui/ScriptZone1.html",
    find: "      && (Array.isArray(v.semiHardNew) ? v.semiHardNew : (v.semiHard || [])).length === 0",
    replace: "      && (v.semiHard || []).length === 0",
    tests: ["tests/round78_fe_semi_hard_new.test.js"]
  },
  {
    id: "fe-new-ignores-base",
    why: "唔同上一版比，全部「盡量避免」都當新",
    file: "src/WebAppSaveConfirm.gs",
    // 第八十一輪批次 HA 組：比較抽咗做 `filterNewSinceBase_()`（保留格共用）
    find: "  return filterNewSinceBase_(list, index);\n}",
    replace: "  return list.slice();\n}",
    tests: ["tests/round78_fe_semi_hard_new.test.js"]
  },
  {
    id: "fe-new-drops-all",
    why: "今次帶出嘅「盡量避免」都當舊（快路靜靜儲存）",
    file: "src/WebAppSaveConfirm.gs",
    find: "  return filterNewSinceBase_(list, index);\n}",
    replace: "  return [];\n}",
    tests: ["tests/round78_fe_semi_hard_new.test.js"]
  },
  {
    id: "fe-fail-not-safe",
    why: "上一版算唔到就當冇新違反",
    file: "src/WebAppSaveConfirm.gs",
    find: "  if (!baseIndex) return l.slice();",
    replace: "  if (!baseIndex) return [];",
    tests: ["tests/round78_fe_semi_hard_new.test.js"]
  },
  // ── 第七十九輪批次 GA 組：個人 PDF 缺件檢查跟這一次揀嘅附件 ──
  {
    id: "ga-ui-no-sendopts",
    why: "前端問缺件檢查冇帶寄出窗揀嘅附件（揀「不附」都要等產生 PDF）",
    file: "src/ui/ScriptZone1.html",
    find: "'apiStep4GetMissingPdfWarnings', currentQuarterId, versionNo, sendOpts);",
    replace: "'apiStep4GetMissingPdfWarnings', currentQuarterId, versionNo);",
    tests: ["tests/round79_ga_pdf_gate_by_attach.test.js"]
  },
  {
    id: "ga-attach-from-template",
    why: "缺件檢查淨係睇範本，唔睇幹事今次揀嘅附件",
    file: "src/PdfBatch.gs",
    find: "  if (sendOptions && typeof sendOptions === 'object') {\n    const decision",
    replace: "  if (false && sendOptions && typeof sendOptions === 'object') {\n    const decision",
    tests: ["tests/round79_ga_pdf_gate_by_attach.test.js"]
  },
  {
    id: "ga-gate-loosened",
    why: "揀咗個人版 PDF 都唔查缺件（放寬）",
    file: "src/PdfBatch.gs",
    find: "    return decision.attachType === ATTACH_TYPE.PERSONAL_PDF;",
    replace: "    return false;",
    tests: ["tests/round79_ga_pdf_gate_by_attach.test.js"]
  },
  {
    id: "ga-send-gate-no-opts",
    why: "後端寄出閘門唔跟幹事揀嘅附件",
    file: "src/FiveStageCore.gs",
    find: "    checkMissingPersonalPdfs_(quarterId, versionNo, MAIL_STAGES.OFFICIAL, sendOptions));",
    replace: "    checkMissingPersonalPdfs_(quarterId, versionNo, MAIL_STAGES.OFFICIAL));",
    tests: ["tests/round79_ga_pdf_gate_by_attach.test.js"]
  },
  {
    id: "ga-plan-no-opts",
    why: "前端問嘅缺件計劃冇傳附件落去檢查",
    file: "src/FiveStageCore.gs",
    find: "  const result = checkMissingPersonalPdfs_(quarterId, versionNo, MAIL_STAGES.OFFICIAL, sendOptions);",
    replace: "  const result = checkMissingPersonalPdfs_(quarterId, versionNo, MAIL_STAGES.OFFICIAL);",
    tests: ["tests/round79_ga_pdf_gate_by_attach.test.js"]
  },
  {
    id: "ga-api-drops-opts",
    why: "網頁入口收咗 sendOptions 但冇交俾缺件計劃",
    file: "src/WebAppFlow.gs",
    find: "  const missingCheck = planStep4MissingPdf_(quarterId, versionNo, sendOptions);",
    replace: "  const missingCheck = planStep4MissingPdf_(quarterId, versionNo);",
    tests: ["tests/round79_ga_pdf_gate_by_attach.test.js"]
  },
  {
    id: "ga-makeup-no-attach",
    why: "補寄缺件檢查唔用這一次實際附件（範本寫另一種就當唔需要）",
    file: "src/MakeupSend.gs",
    find: "  const check = checkMissingPersonalPdfs_(plan.quarterId, plan.versionNo, plan.stage,\n    { attachType: ATTACH_TYPE.PERSONAL_PDF });",
    replace: "  const check = checkMissingPersonalPdfs_(plan.quarterId, plan.versionNo, plan.stage);",
    tests: ["tests/round79_ga_pdf_gate_by_attach.test.js"]
  },
  {
    id: "ga-menu-ignores-template",
    why: "冇傳 sendOptions（選單版）都唔再照範本",
    file: "src/PdfBatch.gs",
    find: "  return !!template && String(template.attachType || '').toUpperCase() === ATTACH_TYPE.PERSONAL_PDF;",
    replace: "  return false;",
    tests: ["tests/round79_ga_pdf_gate_by_attach.test.js"]
  },
  // ── 第八十一輪批次 HA／HB 組 ──
  {
    id: "ha-ui-ignores-reasons",
    why: "前端唔睇後端嘅「為甚麼」，照舊自己判斷（舊放行格又令每次儲存彈窗）",
    file: "src/ui/ScriptZone1.html",
    find: "    if (Array.isArray(plan.confirmReasons)) return plan.confirmReasons.length === 0;\n",
    replace: "",
    tests: ["tests/round81_ha_kept_new.test.js"]
  },
  {
    id: "ha-released-all-new",
    why: "上一版已放行嘅格都當新",
    file: "src/WebAppSaveConfirm.gs",
    find: "  violations.releasedNew = filterNewSinceBase_(violations.released, baseIndex);",
    replace: "  violations.releasedNew = violations.released.slice();",
    tests: ["tests/round81_ha_kept_new.test.js"]
  },
  {
    id: "ha-kept-never-new",
    why: "今次新保留嘅格都當舊（靜靜直接儲存）",
    file: "src/WebAppSaveConfirm.gs",
    find: "  violations.keptNew = filterNewSinceBase_(violations.kept, baseIndex);",
    replace: "  violations.keptNew = [];",
    tests: ["tests/round81_ha_kept_new.test.js"]
  },
  {
    id: "ha-temp-never-new",
    why: "今次新標記嘅臨時幫手都當舊",
    file: "src/WebAppSaveConfirm.gs",
    find: "  return list.filter(function (t) { return oldNameByKey[t.key] !== t.text; });",
    replace: "  return [];",
    tests: ["tests/round81_ha_kept_new.test.js"]
  },
  {
    id: "ha-base-fail-empty",
    why: "上一版算唔到就當冇違反（全部當舊）",
    file: "src/WebAppSaveConfirm.gs",
    find: "    log_('WARN', (who || 'buildBaseViolationIndex_') + ' 算不到上一版的違反，全部當新：' + err.message);\n    return null;",
    replace: "    log_('WARN', (who || 'buildBaseViolationIndex_') + ' 算不到上一版的違反，全部當新：' + err.message);\n    return {};",
    tests: ["tests/round81_ha_kept_new.test.js"]
  },
  {
    id: "ha-key-no-person",
    why: "保留格換咗另一個人都當舊",
    file: "src/WebAppSaveConfirm.gs",
    find: "  return violationKey_(v) + '|' + (v.personId || '');",
    replace: "  return violationKey_(v);",
    tests: ["tests/round81_ha_kept_new.test.js"]
  },
  {
    id: "ha-reason-no-semi",
    why: "「為甚麼」漏咗今次帶來嘅盡量避免",
    file: "src/WebAppSaveConfirm.gs",
    find: "  add('SEMI_HARD_NEW', n.semiHardNewCount || 0,",
    replace: "  add('SEMI_HARD_NEW', 0,",
    tests: ["tests/round81_ha_kept_new.test.js"]
  },
  {
    id: "ha-reason-no-kept",
    why: "「為甚麼」漏咗新保留嘅格",
    file: "src/WebAppSaveConfirm.gs",
    find: "  add('KEPT_NEW', n.keptNewCount || 0,",
    replace: "  add('KEPT_NEW', 0,",
    tests: ["tests/round81_ha_kept_new.test.js"]
  },
  {
    id: "ha-why-not-shown",
    why: "確認窗冇顯示「為甚麼要你看一看」",
    file: "src/ui/ScriptZone1.html",
    find: "    const why = buildSaveWhySection(plan.confirmReasons);",
    replace: "    const why = null;",
    tests: ["tests/round81_ha_kept_new.test.js"]
  },
  {
    id: "ha-reasons-not-in-plan",
    why: "儲存計劃冇帶「為甚麼」出去",
    file: "src/WebAppSaveConfirm.gs",
    find: "    confirmReasons: confirmReasons,\n    requests: requests,",
    replace: "    requests: requests,",
    tests: ["tests/round81_ha_kept_new.test.js"]
  },
  {
    id: "hb-no-new-joiner",
    why: "冇舊 hash 嘅人一律當漏收（新加入嘅人收唔到通知）",
    file: "src/ResendFlow.gs",
    find: "      && !baseline.assignedById[personId] && !baseline.everSentById[personId];",
    replace: "      && false;",
    tests: ["tests/round81_hb_new_joiner_resend.test.js"]
  },
  {
    id: "hb-classify-ignores",
    why: "新加入唔算「安排有改動」",
    file: "src/ResendFlow.gs",
    find: "  if (c && c.newJoiner === true) return true;\n",
    replace: "",
    tests: ["tests/round81_hb_new_joiner_resend.test.js"]
  },
  {
    id: "hb-pdf-drop-new",
    why: "改動後重發唔為新加入嘅人產生 PDF",
    file: "src/ResendFlow.gs",
    find: "      return ((context.assignmentsByPerson || {})[id] || []).length > 0;",
    replace: "      return ((context.assignmentsByPerson || {})[id] || []).length > 0 && !!(context.lastHashByPerson || {})[id];",
    tests: ["tests/round81_hb_new_joiner_resend.test.js"]
  },
  {
    id: "hb-baseline-any-stage",
    why: "基準版本連審閱本都計",
    file: "src/Mailer.gs",
    find: "    if (stage !== MAIL_STAGES.OFFICIAL && stage !== MAIL_STAGES.RESEND && status !== MAIL_STATUS.EXTERNAL) return;",
    replace: "    if (false) return;",
    tests: ["tests/round81_hb_new_joiner_resend.test.js"]
  },
  {
    id: "hb-prev-summary-blank",
    why: "新加入嘅人「原本」寫成「沒有記錄」",
    file: "src/WebAppGuards.gs",
    find: "    if (c.newJoiner) c.previousSummary = RESEND_NEW_JOINER_PREVIOUS_TEXT;",
    replace: "    if (c.newJoiner) c.previousSummary = '';",
    tests: ["tests/round81_hb_new_joiner_resend.test.js"]
  },
  {
    id: "hb-context-no-baseline",
    why: "改動後重發嘅 context 冇讀基準版本",
    file: "src/Mailer.gs",
    find: "    resendBaseline: stage === MAIL_STAGES.RESEND ? readResendBaselineSafe_(quarterId) : null,",
    replace: "    resendBaseline: null,",
    tests: ["tests/round81_hb_new_joiner_resend.test.js"]
  },
  {
    id: "hb-reason-not-new",
    why: "新加入嘅人冇自己嘅上游理由",
    file: "src/ResendFlow.gs",
    find: "      notifyReason: newJoiner\n        ? RESEND_NOTIFY_REASON.NEW_ASSIGNMENT",
    replace: "      notifyReason: false\n        ? RESEND_NOTIFY_REASON.NEW_ASSIGNMENT",
    tests: ["tests/round81_hb_new_joiner_resend.test.js"]
  },
  // ── 第八十二輪批次 IF 組：用舊版本作起點再儲存一定建立新一版 ──
  {
    id: "if-start-zero-change",
    why: "起點唔計改動 ⇒ grid 冇差異就行零改動路",
    file: "src/WebAppSaveConfirm.gs",
    find: "    && titleChanges.length === 0 && !startPoint;",
    replace: "    && titleChanges.length === 0;",
    tests: ["tests/round82_if_start_point_save.test.js"]
  },
  {
    id: "if-materialise-guard",
    why: "起點冇偵測到差異 ⇒ 建立版本拋錯",
    file: "src/StateSource.gs",
    find: "titleChangeCount === 0 && !hasStartPoint) {",
    replace: "titleChangeCount === 0) {",
    tests: ["tests/round82_if_start_point_save.test.js"]
  },
  {
    id: "if-no-start-reason",
    why: "儲存窗唔講起點",
    file: "src/WebAppSaveConfirm.gs",
    find: "  if (n.startPointVersionNo !== null && n.startPointVersionNo !== undefined) {",
    replace: "  if (false) {",
    tests: ["tests/round82_if_start_point_save.test.js"]
  },
  {
    id: "if-cells-empty",
    why: "起點嗰幾格冇列出",
    file: "src/WebAppSaveConfirm.gs",
    find: "    cells = listStartPointCellDiffs_(quarterId, no, baseVersionNo, context, postNameById);",
    replace: "    cells = [];",
    tests: ["tests/round82_if_start_point_save.test.js"]
  },
  {
    id: "if-result-no-start",
    why: "完成窗唔講起點",
    file: "src/WebAppSaveConfirm.gs",
    find: "    startPointVersionNo: startPointNo,\n    startPointCells:",
    replace: "    startPointVersionNo: null,\n    startPointCells:",
    tests: ["tests/round82_if_start_point_save.test.js"]
  },
  // ── 第八十二輪批次 IA 組：勾選撞鎖自動再試、排隊、寫唔到就還原 ──
  {
    id: "ia-no-retry",
    why: "撞鎖唔再試",
    file: "src/ui/Script.html",
    find: "        if (!isMutationLockBusyError(err) || attempt >= DECISION_RETRY_MAX_ATTEMPTS) return { ok: false, err: err };",
    replace: "        return { ok: false, err: err };",
    tests: ["tests/round82_ia_decision_retry.test.js"]
  },
  {
    id: "ia-retry-forever",
    why: "冇上限，一直等",
    file: "src/ui/Script.html",
    find: "  const DECISION_RETRY_MAX_ATTEMPTS = 11;",
    replace: "  const DECISION_RETRY_MAX_ATTEMPTS = 40;",
    tests: ["tests/round82_ia_decision_retry.test.js"]
  },
  {
    id: "ia-no-queue",
    why: "唔排隊，連續勾會互相撞",
    file: "src/ui/Script.html",
    // 第一百零四輪批次 PA 組：正在排隊的合併成一批（decisionPending_），排隊本身仍然靠 decisionQueue_
    find: "    decisionQueue_ = decisionQueue_.then(async () => {",
    replace: "    decisionQueue_ = Promise.resolve().then(async () => {",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "ia-no-revert",
    why: "寫唔到都保持已勾",
    file: "src/ui/Script.html",
    find: "          cb.checked = !want; state[sk(it)] = !want; changed();\n          note.textContent = '　這一格未能記錄，請再勾一次';",
    replace: "          note.textContent = '　這一格未能記錄，請再勾一次';",
    tests: ["tests/round82_ia_decision_retry.test.js"]
  },
  {
    id: "ia-no-note",
    why: "嗰一行唔講未記住",
    file: "src/ui/Script.html",
    find: "          note.textContent = '　這一格未能記錄，請再勾一次';\n          note.className",
    replace: "          note.textContent = '';\n          note.className",
    tests: ["tests/round82_ia_decision_retry.test.js"]
  },
  // ── 第八十二輪批次 IH 組：冇改動〔儲存〕變灰；切返嚟自動檢查 ──
  {
    id: "ih-save-always-on",
    why: "冇改動都亮",
    file: "src/WebAppDashboard.gs",
    find: "  const enabled = !!s.versionExists && hasWork;",
    replace: "  const enabled = !!s.versionExists;",
    tests: ["tests/round82_ih_save_grey_recheck.test.js"]
  },
  {
    id: "ih-no-start-point",
    why: "起點未儲存唔算有嘢要存",
    file: "src/WebAppDashboard.gs",
    find: "  const hasWork = !!u.hasAny || Number(u.unresolvedCount) > 0 || !!s.startPointPending;",
    replace: "  const hasWork = !!u.hasAny || Number(u.unresolvedCount) > 0;",
    tests: ["tests/round82_ih_save_grey_recheck.test.js"]
  },
  {
    id: "ih-no-throttle",
    why: "10 秒內重覆檢查",
    file: "src/ui/ScriptMainFlow.html",
    find: "    if (now - saveRecheckAt_ < SAVE_RECHECK_MIN_MS) return false;",
    replace: "",
    tests: ["tests/round82_ih_save_grey_recheck.test.js"]
  },
  {
    id: "ih-no-apply",
    why: "檢查完唔更新畫面",
    file: "src/ui/ScriptMainFlow.html",
    find: "      applySaveButtonState(step2SaveRefs_, r && r.save);",
    replace: "",
    tests: ["tests/round82_ih_save_grey_recheck.test.js"]
  },
  {
    id: "ih-modal-recheck",
    why: "彈窗開住都郁畫面",
    file: "src/ui/ScriptMainFlow.html",
    find: "    if (!step2SaveRefs_ || !currentQuarterId || modalOpen) return false;",
    replace: "    if (!step2SaveRefs_ || !currentQuarterId) return false;",
    tests: ["tests/round82_ih_save_grey_recheck.test.js"]
  },
  // ── 第八十二輪批次 ID 組：儲存排表偏好之後唔再問要唔要重新生成 ──
  {
    id: "id-ask-regenerate",
    why: "儲存偏好之後又問重新生成",
    file: "src/ui/ScriptZone3.html",
    find: "    ], [button('知道了', () => closeModalAndRefresh(), '')]);\n  }",
    replace: "    ], [button('重新生成', () => { closeModal(); openRegenerate(); }, ''),\n      button('之後再說', () => closeModalAndRefresh(), 'secondary')]);\n  }",
    tests: ["tests/round82_id_weights_saved_notice.test.js"]
  },
  {
    id: "id-no-notice",
    why: "儲存偏好之後冇完成訊息",
    file: "src/ui/ScriptZone3.html",
    find: "          showWeightsSavedNotice(res);",
    replace: "          closeModal();",
    tests: ["tests/round82_id_weights_saved_notice.test.js"]
  },
  {
    id: "id-no-adjust-hint",
    why: "完成訊息冇指去請系統幫我調整",
    file: "src/ui/ScriptZone3.html",
    find: "          + '要用新偏好調整現有的職事表，按第 2 步〔請系統幫我調整〕；還未生成的話，生成時會自動用。',",
    replace: "          + '',",
    tests: ["tests/round82_id_weights_saved_notice.test.js"]
  },
  // ── 第八十二輪批次 II 組：幹事介面拿走〔重新生成初稿（覆蓋式）〕──
  {
    id: "ii-regen-row-back",
    why: "常用設定又有重新生成初稿",
    file: "src/ui/ScriptZone3.html",
    find: "        () => openRuleExport(), false),\n      resetRow\n    ]));",
    replace: "        () => openRuleExport(), false),\n      resetRow,\n      zone4Row('重新生成初稿（覆蓋式）', '重新排一次。', () => {}, true)\n    ]));",
    tests: ["tests/round82_ii_no_regenerate_entry.test.js"]
  },
  {
    id: "ii-step1-says-regen",
    why: "第 1 步仍叫人重新生成",
    file: "src/ui/ScriptMainFlow.html",
    find: "          : '這一季已經生成過了。' + REDO_QUARTER_HINT",
    replace: "          : '這一季已經生成過了。要重新生成這一季請去「常用設定 ▸ 重新生成初稿（覆蓋式）」。'",
    tests: ["tests/round82_ii_no_regenerate_entry.test.js"]
  },
  {
    id: "ii-hint-no-reset",
    why: "提示冇指去整季重設",
    file: "src/Constants.gs",
    find: "const REDO_QUARTER_HINT_TEXT = '要整季重來，用「常用設定 ▸ 整季重設」之後再生成；'",
    replace: "const REDO_QUARTER_HINT_TEXT = '要重來請聯絡管理員；'",
    tests: ["tests/round82_ii_no_regenerate_entry.test.js", "tests/main_flow_six_steps.test.js"]
  },
  {
    id: "ii-server-says-regen",
    why: "後端訊息仍叫人重新生成初稿",
    file: "src/WebAppGenerate.gs",
    find: "          // 第八十二輪批次 II 組：幹事介面冇「重新生成初稿」\n          REDO_QUARTER_HINT_TEXT",
    replace: "          '如果想重新生成，請去「進階功能」'",
    tests: ["tests/round82_ii_no_regenerate_entry.test.js"]
  },
  // ── 第八十二輪批次 IJ 組：幹事介面〔整季清走重來〕──
  {
    id: "ij-no-typing-check",
    why: "打錯字都照清",
    file: "src/WebAppQuarterReset.gs",
    find: "  if (String(typed || '').trim() !== QUARTER_RESET_CONFIRM_TEXT) {",
    replace: "  if (false) {",
    tests: ["tests/round82_ij_dashboard_quarter_reset.test.js"]
  },
  {
    id: "ij-no-block-recheck",
    why: "後端唔再驗封鎖季度",
    file: "src/WebAppQuarterReset.gs",
    find: "  if (avail.blocked) {\n    throw new Error(",
    replace: "  if (false) {\n    throw new Error(",
    tests: ["tests/round82_ij_dashboard_quarter_reset.test.js"]
  },
  {
    id: "ij-ignore-blocked-list",
    why: "封鎖清單唔生效",
    file: "src/WebAppQuarterReset.gs",
    find: "  const split = splitQuarterResetTargets_([id], blockedList);",
    replace: "  const split = splitQuarterResetTargets_([id], []);",
    tests: ["tests/round82_ij_dashboard_quarter_reset.test.js"]
  },
  {
    id: "ij-keep-v0",
    why: "唔連第 0 版一齊清",
    file: "src/WebAppQuarterReset.gs",
    find: "  const plan = planQuarterReset_(id, true, QUARTER_RESET_DASHBOARD_OPTIONS);\n  const batch",
    replace: "  const plan = planQuarterReset_(id, false, QUARTER_RESET_DASHBOARD_OPTIONS);\n  const batch",
    tests: ["tests/round82_ij_dashboard_quarter_reset.test.js"]
  },
  {
    id: "ij-no-official-warn",
    why: "已正式發出冇紅框",
    file: "src/WebAppQuarterReset.gs",
    find: "  if (plan && plan.quarterStage === QUARTER_STAGE.OFFICIAL_SENT) return true;",
    replace: "  if (false) return true;",
    tests: ["tests/round82_ij_dashboard_quarter_reset.test.js"]
  },
  {
    id: "ij-front-not-grey",
    why: "封鎖季度掣照亮",
    file: "src/ui/ScriptZone3.html",
    find: "      if (b) { b.disabled = true; b.title = reset.reason || ''; }",
    replace: "      if (b) { b.title = reset.reason || ''; }",
    tests: ["tests/round82_ij_dashboard_quarter_reset.test.js"]
  },
  // ── 第八十二輪批次 IG 組：〔寄給堂委／執事〕；〔給所有人〕一律係正式發出 ──
  {
    id: "ig-all-is-review",
    why: "初稿階段給所有人變返審閱本",
    file: "src/WebAppDashboard.gs",
    find: "  const officialStageOk = s.versionExists && s.stage !== QUARTER_STAGE.OFFICIAL_SENT;",
    replace: "  const officialStageOk = s.stage === QUARTER_STAGE.REQUESTS_APPLIED;",
    tests: ["tests/round82_ig_send_buttons.test.js"]
  },
  {
    id: "ig-step4-old-stages",
    why: "正式發出仍要意見已收齊",
    file: "src/FiveStageCore.gs",
    find: "const STEP4_ALLOWED_STAGES_ = [QUARTER_STAGE.DRAFT, QUARTER_STAGE.REVIEW_SENT, QUARTER_STAGE.REQUESTS_APPLIED];",
    replace: "const STEP4_ALLOWED_STAGES_ = [QUARTER_STAGE.REQUESTS_APPLIED];",
    tests: ["tests/round82_ig_send_buttons.test.js"]
  },
  {
    id: "ig-review-reverts",
    why: "正式發出後寄審閱本令進度退回",
    file: "src/FiveStageCore.gs",
    find: "  if (getQuarterStage_(quarterId) !== QUARTER_STAGE.OFFICIAL_SENT) {\n    setQuarterStage_(quarterId, QUARTER_STAGE.REVIEW_SENT,",
    replace: "  if (true) {\n    setQuarterStage_(quarterId, QUARTER_STAGE.REVIEW_SENT,",
    tests: ["tests/round82_ig_send_buttons.test.js"]
  },
  {
    id: "ig-review-hides-chg",
    why: "正式發出後嘅審閱本蓋過舊安排",
    file: "src/Mailer.gs",
    find: "    if (stage === MAIL_STAGES.REVIEW && officialSeen[personId]) return;",
    replace: "",
    tests: ["tests/round82_ig_send_buttons.test.js"]
  },
  {
    id: "ig-no-self",
    why: "寄給堂委／執事漏咗登入者本人",
    file: "src/WebAppSendPlan.gs",
    find: "    } else if (lower) {\n      extraEmails.push(selfEmail);\n    }",
    replace: "    }",
    tests: ["tests/round82_ig_send_buttons.test.js"]
  },
  {
    id: "ig-self-dup",
    why: "登入者本人喺名單都再加一次",
    file: "src/WebAppSendPlan.gs",
    find: "    if (selfItem) {\n      if (pickedKeys.indexOf(selfItem.key) === -1) pickedKeys.push(selfItem.key);\n    } else if (lower) {",
    replace: "    if (false) {\n    } else if (lower) {",
    tests: ["tests/round82_ig_send_buttons.test.js"]
  },
  {
    id: "ig-no-deacon",
    why: "寄給堂委／執事漏咗執事",
    file: "src/WebAppSendPlan.gs",
    find: "const REVIEW_SCOPE_SOURCES_ = [SEND_SOURCE.COMMITTEE, SEND_SOURCE.DEACON, SEND_SOURCE.IT, SEND_SOURCE.CLERK, SEND_SOURCE.FIXED];",
    replace: "const REVIEW_SCOPE_SOURCES_ = [SEND_SOURCE.COMMITTEE, SEND_SOURCE.IT, SEND_SOURCE.CLERK, SEND_SOURCE.FIXED];",
    tests: ["tests/round82_ig_send_buttons.test.js"]
  },
  {
    id: "ig-zero-advances",
    why: "零改動儲存又推進度",
    file: "src/WebAppSaveConfirm.gs",
    find: "  return 'NOTHING';\n}",
    replace: "  return stage === QUARTER_STAGE.REVIEW_SENT ? 'ADVANCE_STAGE_ONLY' : 'NOTHING';\n}",
    tests: ["tests/round82_ig_send_buttons.test.js"]
  },
  {
    id: "ig-button-order",
    why: "第 3 步冇寄給堂委執事掣",
    file: "src/ui/ScriptMainFlow.html",
    find: "        stepButton('寄給堂委／執事', () => openSendDialog('COMMITTEE'), {",
    replace: "        stepButton('寄給堂委審閱', () => openSendDialog('COMMITTEE'), {",
    tests: ["tests/round82_ig_send_buttons.test.js"]
  },
  {
    id: "ig-pick-official",
    why: "選擇其他喺初稿變正式發出",
    file: "src/WebAppSendPlan.gs",
    find: "    PICK: official ? (unsaved ? SEND_KIND.NONE : SEND_KIND.RESEND) : review",
    replace: "    PICK: official ? (unsaved ? SEND_KIND.NONE : SEND_KIND.RESEND) : resolveSendKindForAll_(buttons, state)",
    tests: ["tests/round82_ig_send_buttons.test.js"]
  },
  // ── 第八十二輪批次 IB 組：〔請系統幫我調整〕一個掣處理全部 ──
  {
    id: "ib-no-before-window",
    why: "有未決定都唔出調整之前",
    file: "src/ui/ScriptSuggestion.html",
    find: "      if (pre && pre.ok && Number(pre.undecidedCount) > 0) { renderBeforeAdjust(pre); return; }",
    replace: "",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ib-undecided-zero",
    why: "未決定項目數永遠係 0",
    file: "src/SuggestionSheet.gs",
    find: "    const undecidedCount = unresolved.filter(function (u) { return !u.checked; }).length\n      + violations.filter(function (v) { return !v.checked && !v.released; }).length;",
    replace: "    const undecidedCount = 0;",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ib-outcome-only-viol",
    why: "結果窗漏咗冇違規嘅人手格",
    file: "src/SuggestionSheet.gs",
    find: "      outcome = 'NO_VIOLATION'; text = '系統沒有動（沒有違反規則）';\n    }\n    return Object.assign(base, { outcome: outcome, text: text });\n  });",
    replace: "      outcome = 'NO_VIOLATION'; text = '系統沒有動（沒有違反規則）';\n    }\n    return Object.assign(base, { outcome: outcome, text: text });\n  }).filter(function (o) { return o.outcome !== 'NO_VIOLATION'; });",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ib-temp-as-noviol",
    why: "臨時幫手寫成冇違規",
    file: "src/SuggestionSheet.gs",
    find: "    } else if (tempHelperKeys[key]) {\n      outcome = 'TEMP_HELPER';",
    replace: "    } else if (false) {\n      outcome = 'TEMP_HELPER';",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ib-no-unavailable",
    why: "這一次會處理漏咗不能服侍",
    file: "src/SuggestionSheet.gs",
    find: "    return v.ruleId === RULE_IDS.UNAVAILABLE;\n  }).map(function (v) {",
    replace: "    return false;\n  }).map(function (v) {",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  // ── 第八十二輪批次 IC 組：按排表偏好微調 ──
  {
    id: "ic-no-tune",
    why: "冇按偏好微調",
    file: "src/SuggestionSheet.gs",
    find: "    weightTune = { moves: tuned.moves, unmet: tuned.unmet, outcomes: tuned.outcomes || [], error: '' };",
    replace: "    weightTune = { moves: [], unmet: [], outcomes: [], error: '' }; tuned.moves = [];",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ic-touch-manual",
    why: "偏好微調郁埋人手改過嘅格",
    file: "src/SuggestionSheet.gs",
    find: "    if (protectedKeys[k] || movedKeys[k] || s.isManual) return false;",
    replace: "    if (movedKeys[k]) return false;",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ic-allow-new-viol",
    why: "偏好微調唔理新違規",
    file: "src/SuggestionSheet.gs",
    find: "    if (isCleanTrial(trial)) return { state: trial, pairs: [] };",
    replace: "    return { state: trial, pairs: [] };",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ic-no-down",
    why: "偏好 −1 冇少一格",
    file: "src/SuggestionSheet.gs",
    find: "    while (count > target && moves.length < WEIGHT_TUNE_MAX_MOVES) {",
    replace: "    while (false) {",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ic-ineligible-ok",
    why: "唔喺名單嘅人都排",
    file: "src/SuggestionSheet.gs",
    find: "      if (!eligible || !context.peopleById[w.personId]) {",
    replace: "      if (!context.peopleById[w.personId]) {",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ic-no-green",
    why: "偏好微調嘅格冇綠色",
    file: "src/SuggestionSheet.gs",
    find: "      } else if (isWeight) {\n        cell.setBackground(SUGGESTION_COLOR_WEIGHT);\n        colourCounts.weight++;",
    replace: "      } else if (false) {\n        cell.setBackground(SUGGESTION_COLOR_WEIGHT);\n        colourCounts.weight++;",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ic-no-result-section",
    why: "結果窗冇按偏好微調一段",
    file: "src/ui/ScriptSuggestion.html",
    find: "    if (weightItems.length > 0 || wt.error) {",
    replace: "    if (false) {",
    tests: ["tests/round82_ib_ic_adjust_all.test.js"]
  },
  {
    id: "ie-hardcode-muted",
    why: "提示字寫死 13px",
    file: "src/ui/Style.html",
    find: ".muted { font-size: var(--fs-hint);",
    replace: ".muted { font-size: 13px;",
    tests: ["tests/round82_ie_font_size.test.js"]
  },
  {
    id: "ie-large-hint-small",
    why: "大級提示細過內文",
    file: "src/ui/Style.html",
    find: "    --fs-hint: 18px;",
    replace: "    --fs-hint: 13px;",
    tests: ["tests/round82_ie_font_size.test.js"]
  },
  {
    id: "ie-default-standard",
    why: "預設變返標準",
    file: "src/ui/Script.html",
    find: "  const FONT_SIZE_DEFAULT = 'large';",
    replace: "  const FONT_SIZE_DEFAULT = 'standard';",
    tests: ["tests/round82_ie_font_size.test.js"]
  },
  {
    id: "ie-no-try-read",
    why: "讀 localStorage 冇包 try",
    file: "src/ui/Script.html",
    find: "    try { return normaliseFontSizeLevel(window.localStorage.getItem(FONT_SIZE_STORAGE_KEY)); }\n    catch (e) { return FONT_SIZE_DEFAULT; }",
    replace: "    return normaliseFontSizeLevel(window.localStorage.getItem(FONT_SIZE_STORAGE_KEY));",
    tests: ["tests/round82_ie_font_size.test.js"]
  },
  {
    id: "ie-no-save",
    why: "轉級冇記住",
    file: "src/ui/Script.html",
    find: "      try { window.localStorage.setItem(FONT_SIZE_STORAGE_KEY, lv); } catch (e) { /* 記不住：只限這一次打開 */ }",
    replace: "",
    tests: ["tests/round82_ie_font_size.test.js"]
  },
  {
    id: "ie-btn-nowrap",
    why: "按鈕唔換行",
    file: "src/ui/Style.html",
    find: "  button { white-space: normal; overflow-wrap: anywhere; max-width: 100%; }",
    replace: "  button { white-space: nowrap; max-width: 100%; }",
    tests: ["tests/round82_ie_font_size.test.js"]
  },
  {
    id: "ie-act-nowrap",
    why: "按鈕卡唔換行",
    file: "src/ui/Style.html",
    find: "    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px;",
    replace: "    display: flex; align-items: center; justify-content: space-between; gap: 14px;",
    tests: ["tests/round82_ie_font_size.test.js"]
  },
  {
    id: "ie-no-boot",
    why: "開介面冇套用字體",
    file: "src/ui/ScriptBoot.html",
    find: "  initFontSizePicker();\n",
    replace: "",
    tests: ["tests/round82_ie_font_size.test.js"]
  },
  {
    id: "ja-save-merge-released",
    why: "之後才申報併入已放行",
    file: "src/WebAppSaveConfirm.gs",
    find: "    released = classified.released;\n  } catch (err) {",
    replace: "    released = classified.released.concat(lateUnavailable);\n  } catch (err) {",
    tests: ["tests/round83_ja_late_unavailable.test.js"]
  },
  {
    id: "ja-save-real-no-late",
    why: "之後才申報唔算未放行",
    file: "src/WebAppSaveConfirm.gs",
    find: "    real = classified.real.concat(lateUnavailable);",
    replace: "    real = classified.real;",
    tests: ["tests/round83_ja_late_unavailable.test.js"]
  },
  {
    id: "ja-decision-released",
    why: "決定項目當已放行",
    file: "src/SheetReader.gs",
    find: "        released = c.released.length > 0 ? c.released[0] : null;",
    replace: "        released = c.released.length > 0 ? c.released[0] : (c.lateUnavailable[0] || null);",
    tests: ["tests/round83_ja_late_unavailable.test.js"]
  },
  {
    id: "ja-list-unrel-no-late",
    why: "寄出紀錄漏之後才申報",
    file: "src/HardViolationClass.gs",
    find: "    return classified.real.concat(classified.lateUnavailable);",
    replace: "    return classified.real;",
    tests: ["tests/round83_ja_late_unavailable.test.js"]
  },
  {
    id: "ja-label-old",
    why: "字眼變返舊",
    file: "src/HardViolationClass.gs",
    find: "  LATE_UNAVAILABLE: '之後才申報不能服侍'",
    replace: "  LATE_UNAVAILABLE: '版本生成後才新增的申報'",
    tests: ["tests/round83_ja_late_unavailable.test.js","tests/hard_violation_class.test.js"]
  },
  {
    id: "ja-reason-missing",
    why: "確認窗冇之後才申報理由",
    file: "src/WebAppSaveConfirm.gs",
    find: "  add('LATE_UNAVAILABLE_UNDECIDED', n.lateUndecidedCount || 0,",
    replace: "  add('LATE_UNAVAILABLE_UNDECIDED', 0,",
    tests: ["tests/round83_ja_late_unavailable.test.js"]
  },
  {
    id: "ja-note-missing",
    why: "決定項目冇說明句",
    file: "src/SheetReader.gs",
    find: "      lateNote: late ? lateUnavailableNote_(v.serviceDate) : '',",
    replace: "      lateNote: '',",
    tests: ["tests/round83_ja_late_unavailable.test.js"]
  },
  {
    id: "ja-card-hidden",
    why: "狀態卡冇之後才申報",
    file: "src/ui/Script.html",
    find: "    if (late.count > 0 && compact) {",
    replace: "    if (false) {",
    tests: ["tests/round83_ja_late_unavailable.test.js"]
  },
  {
    id: "ja-ui-no-checkbox",
    why: "之後才申報冇勾選框",
    file: "src/ui/Script.html",
    find: "        if (v.released) {\n          item.appendChild(make('div', {\n            text: '已放行'",
    replace: "        if (v.released || v.lateUnavailable) {\n          item.appendChild(make('div', {\n            text: '已放行'",
    tests: ["tests/round83_ja_late_unavailable.test.js"]
  },
  {
    id: "ja-send-reason",
    why: "寄出警告理由唔講",
    file: "src/SendWarnings.gs",
    find: "        reason: late ? HARD_VIOLATION_CLASS_LABEL.LATE_UNAVAILABLE : (v.reason || v.ruleId),",
    replace: "        reason: v.reason || v.ruleId,",
    tests: ["tests/round83_ja_late_unavailable.test.js"]
  },
  {
    id: "jg-depth-ignored",
    why: "巢狀動作提早收牌解鎖",
    file: "src/ui/Script.html",
    find: "      if (runActionDepth_ > 0) return;",
    replace: "      if (false) return;",
    tests: ["tests/round83_jg_save_feedback.test.js"]
  },
  {
    id: "jg-clean-no-return",
    why: "快路儲存冇 return",
    file: "src/ui/ScriptZone1.html",
    find: "  function executeCleanSave(plan) {\n    return runAction(",
    replace: "  function executeCleanSave(plan) {\n    runAction(",
    tests: ["tests/round83_jg_save_feedback.test.js"]
  },
  {
    id: "jg-suggest-no-return",
    why: "調整冇 return",
    file: "src/ui/ScriptSuggestion.html",
    find: "      return runBuildSuggestion('', true);",
    replace: "      runBuildSuggestion('', true);",
    tests: ["tests/round83_jg_save_feedback.test.js"]
  },
  {
    id: "jg-btn-not-grey",
    why: "儲存掣唔即時變灰",
    file: "src/ui/ScriptMainFlow.html",
    find: "      refs.wasDisabled = !!refs.btn.disabled;\n      refs.btn.disabled = true;",
    replace: "      refs.wasDisabled = !!refs.btn.disabled;",
    tests: ["tests/round83_jg_save_feedback.test.js"]
  },
  {
    id: "jg-no-running-text",
    why: "冇儲存中字句",
    file: "src/ui/ScriptMainFlow.html",
    find: "      if (refs.running) { refs.running.textContent = SAVE_RUNNING_TEXT; refs.running.hidden = false; }",
    replace: "",
    tests: ["tests/round83_jg_save_feedback.test.js"]
  },
  {
    id: "jg-recheck-saving",
    why: "儲存緊著返掣",
    file: "src/ui/ScriptMainFlow.html",
    find: "    if (saveRunning_) return false;",
    replace: "",
    tests: ["tests/round83_jg_save_feedback.test.js"]
  },
  {
    id: "jg-no-timings",
    why: "冇分段時間",
    file: "src/WebAppSaveConfirm.gs",
    find: "    timings: timer.list(),",
    replace: "    timings: [],",
    tests: ["tests/round83_jg_save_feedback.test.js"]
  },
  {
    id: "jg-no-save-start",
    why: "撳儲存冇即時反應",
    file: "src/ui/ScriptZone1.html",
    find: "    if (typeof setSaveButtonRunning === 'function') setSaveButtonRunning(true);",
    replace: "",
    tests: ["tests/round83_jg_save_feedback.test.js"]
  },
  {
    id: "jd-preview-roster",
    why: "審閱預覽用職事表名單",
    file: "src/WebAppFlow.gs",
    find: "  plan.unreachable = buildReviewUnreachablePeople_(quarterId);",
    replace: "  plan.unreachable = buildUnreachablePeople_(quarterId, plan.versionNo);",
    tests: ["tests/round83_jd_review_dialog.test.js"]
  },
  {
    id: "jd-done-roster",
    why: "審閱完成窗用職事表名單",
    file: "src/WebAppFlow.gs",
    find: "    unreachable: buildReviewUnreachablePeople_(quarterId)\n",
    replace: "    unreachable: buildUnreachablePeople_(quarterId, null)\n",
    tests: ["tests/round83_jd_review_dialog.test.js"]
  },
  {
    id: "jd-scope-no-filter",
    why: "審閱收不到電郵唔篩範圍",
    file: "src/WebAppFlow.gs",
    find: "    out.people = filterReviewScope_(snap.pool).filter(function (item) {",
    replace: "    out.people = snap.pool.filter(function (item) {",
    tests: ["tests/round83_jd_review_dialog.test.js"]
  },
  {
    id: "jd-also-review-any",
    why: "未寄過都出再寄審閱本",
    file: "src/WebAppSendPlan.gs",
    find: "      && !!(buttons.review && buttons.review.enabled) && reviewSentBefore;",
    replace: "      && !!(buttons.review && buttons.review.enabled);",
    tests: ["tests/round83_jd_review_dialog.test.js"]
  },
  {
    id: "jd-btn-any-mode",
    why: "堂委窗都出再寄審閱本",
    file: "src/ui/ScriptSendPaper.html",
    find: "    if (s.alsoReview && sendMode_ === 'PICK') {",
    replace: "    if (s.alsoReview && sendMode_ !== 'ALL') {",
    tests: ["tests/round83_jd_review_dialog.test.js"]
  },
  {
    id: "jd-sentence-generic",
    why: "堂委窗用通用摘要句",
    file: "src/ui/ScriptSendPaper.html",
    find: "      text: sendMode_ === 'COMMITTEE'\n        ? committeeSummarySentence(",
    replace: "      text: false\n        ? committeeSummarySentence(",
    tests: ["tests/round83_jd_review_dialog.test.js"]
  },
  {
    id: "jd-sentence-roster",
    why: "摘要句寫職事表上全部人",
    file: "src/ui/ScriptSendPaper.html",
    find: "    return '這一次會寄給 ' + total + ' 位：堂委 '",
    replace: "    return '這一次會寄給 ' + total + ' 位：職事表上全部人 0 位、堂委 '",
    tests: ["tests/round83_jd_review_dialog.test.js"]
  },
  {
    id: "jb-include-manual",
    why: "人手改過的格重覆列入",
    file: "src/SuggestionSheet.gs",
    find: "    if (!manualKeys[key]) {\n      const fromName = before ? nameOfPersonId_(context, before) : '';",
    replace: "    if (true) {\n      const fromName = before ? nameOfPersonId_(context, before) : '';",
    tests: ["tests/round83_jb_system_fixes.test.js"]
  },
  {
    id: "jb-no-fixes-returned",
    why: "結果冇系統修好的格",
    file: "src/SuggestionSheet.gs",
    find: "    systemFixes: built.systemFixes || [],",
    replace: "    systemFixes: [],",
    tests: ["tests/round83_jb_system_fixes.test.js"]
  },
  {
    id: "jb-reason-raw",
    why: "原因用機器句",
    file: "src/SuggestionSheet.gs",
    find: "  if (ruleId === RULE_IDS.UNAVAILABLE) return (personName ? personName + ' ' : '') + '該日不能服侍';",
    replace: "",
    tests: ["tests/round83_jb_system_fixes.test.js"]
  },
  {
    id: "jb-willhandle-reason",
    why: "調整之前冇同一句原因",
    file: "src/SuggestionSheet.gs",
    find: "      reason: systemFixReasonText_(v.ruleId, '', personName, v.reason) };",
    replace: "      reason: v.reason || '' };",
    tests: ["tests/round83_jb_system_fixes.test.js"]
  },
  {
    id: "jb-ui-no-section",
    why: "結果窗冇系統修好的格",
    file: "src/ui/ScriptSuggestion.html",
    find: "    if (fixes.length > 0) {\n      const box = make('div', { className: 'sec' }, [sectionTitle('系統修好的格（'",
    replace: "    if (false) {\n      const box = make('div', { className: 'sec' }, [sectionTitle('系統修好的格（'",
    tests: ["tests/round83_jb_system_fixes.test.js"]
  },
  {
    id: "jb-manual-reason-raw",
    why: "人手再改原因字眼唔同",
    file: "src/SuggestionSheet.gs",
    find: "      systemFixReasonText_(p.brokenRuleId, p.kind, p.manualName || '', p.reason || p.brokenRuleId || '');",
    replace: "      p.reason || p.brokenRuleId || '';",
    tests: ["tests/round83_jb_system_fixes.test.js"]
  },
  {
    id: "jc-gap-no-target",
    why: "警告句用另一個目標",
    file: "src/WebAppWeightEdit.gs",
    find: "      assignments, withTarget, peopleById, postNames,",
    replace: "      assignments, active, peopleById, postNames,",
    tests: ["tests/round83_jc_weight_gap_names.test.js"]
  },
  {
    id: "jc-no-baseline-pass",
    why: "偏好窗冇傳基準",
    file: "src/WebAppWeightEdit.gs",
    find: "    const gapByKey = readWeightGapTextByKey_(quarterId, active, nameById, posts, baselineData);",
    replace: "    const gapByKey = readWeightGapTextByKey_(quarterId, active, nameById, posts);",
    tests: ["tests/round83_jc_weight_gap_names.test.js"]
  },
  {
    id: "jc-confirm-ids",
    why: "確認窗印代號",
    file: "src/ui/ScriptZone3.html",
    find: "        text: weightPersonPostLabel(parts[0], parts[1]) + '　→ ' + weightChoiceLabel(c)",
    replace: "        text: parts[0] + '　' + parts[1] + '　→ ' + weightChoiceLabel(c)",
    tests: ["tests/round83_jc_weight_gap_names.test.js"]
  },
  {
    id: "jc-invalid-ids",
    why: "無效行印代號",
    file: "src/ui/ScriptZone3.html",
    find: "        text: weightPersonPostLabel(b.personId, b.postId) + '　' + b.reason, className: 'vio-row'",
    replace: "        text: b.personId + '　' + b.postId + '　' + b.reason, className: 'vio-row'",
    tests: ["tests/round83_jc_weight_gap_names.test.js"]
  },
  {
    id: "je-reset-old-refresh",
    why: "清走後冇整頁重畫",
    file: "src/ui/ScriptZone3.html",
    find: "          ], [button('完成', () => refreshLikeButton(), '')]);",
    replace: "          ], [button('完成', () => closeModalAndRefresh(), '')]);",
    tests: ["tests/round83_je_jf_reset_refresh_inputs.test.js"]
  },
  {
    id: "je-no-reset-state",
    why: "重新整理唔清主流程快取",
    file: "src/ui/Script.html",
    find: "    if (typeof resetMainFlowState === 'function') resetMainFlowState();\n    return runAction('重新整理', loadDashboard);",
    replace: "    return runAction('重新整理', loadDashboard);",
    tests: ["tests/round83_je_jf_reset_refresh_inputs.test.js"]
  },
  {
    id: "jf-1em",
    why: "勾選框用1em唔放大",
    file: "src/ui/Style.html",
    find: "    width: calc(var(--fs-body) * 1.1); height: calc(var(--fs-body) * 1.1);",
    replace: "    width: 1em; height: 1em;",
    tests: ["tests/round83_je_jf_reset_refresh_inputs.test.js"]
  },
  {
    id: "jf-scoped",
    why: "部分選項唔放大",
    file: "src/ui/Style.html",
    find: "  input[type=\"checkbox\"], input[type=\"radio\"] {\n    width: calc(",
    replace: "  .check-row input[type=\"checkbox\"], .radio-row input[type=\"radio\"] {\n    width: calc(",
    tests: ["tests/round83_je_jf_reset_refresh_inputs.test.js"]
  },
  {
    id: "jf-hard-px",
    why: "勾選框寫死px",
    file: "src/ui/Style.html",
    find: "（第八十三輪批次 JF 組起由上面全域規則負責）。 */",
    replace: "（第八十三輪批次 JF 組起由上面全域規則負責）。 */\n  .dlg-lg .check-row input[type=\"checkbox\"] { width: 17px; height: 17px; }",
    tests: ["tests/round83_je_jf_reset_refresh_inputs.test.js"]
  },
  {
    id: "ka-later-close-only",
    why: "稍後再決定只關窗唔重畫",
    file: "src/ui/ScriptSuggestion.html",
    find: "      button('稍後再決定', () => refreshLikeButton(), 'secondary')",
    replace: "      button('稍後再決定', () => closeModal(), 'secondary')",
    tests: ["tests/round84_ka_later_refresh.test.js"]
  },
  {
    id: "ka-later-no-reset",
    why: "稍後再決定唔清主流程快取",
    file: "src/ui/ScriptSuggestion.html",
    find: "      button('稍後再決定', () => refreshLikeButton(), 'secondary')",
    replace: "      button('稍後再決定', () => closeModalAndRefresh(), 'secondary')",
    tests: ["tests/round84_ka_later_refresh.test.js"]
  },
  {
    id: "kb-check-no-titles",
    why: "這一次會處理冇每週標題",
    file: "src/SuggestionSheet.gs",
    find: "      changes: resolved.changes,\n      titleChanges: resolved.titleChanges,\n",
    replace: "      changes: resolved.changes,\n",
    tests: ["tests/round84_kb_will_handle_titles.test.js"]
  },
  {
    id: "kb-suggest-no-titles",
    why: "結果窗冇每週標題",
    file: "src/SuggestionSheet.gs",
    find: "\n  const analysis = {\n    changes: resolved.changes,\n    titleChanges: resolved.titleChanges,\n",
    replace: "\n  const analysis = {\n    changes: resolved.changes,\n",
    tests: ["tests/round84_kb_will_handle_titles.test.js"]
  },
  {
    id: "kb-grid-mixes-titles",
    why: "格數混埋每週標題",
    file: "src/SuggestionSheet.gs",
    find: "  const gridChanges = myRows.cells;",
    replace: "  const gridChanges = myRows.cells.concat(myRows.titles);",
    tests: ["tests/round84_kb_will_handle_titles.test.js"]
  },
  {
    id: "kb-ui-no-title-line",
    why: "前端冇每週標題一行",
    file: "src/ui/ScriptSuggestion.html",
    find: "    if (titles.length > 0) {\n      box.appendChild(make('div', { text: '・每週標題改了 '",
    replace: "    if (false) {\n      box.appendChild(make('div', { text: '・每週標題改了 '",
    tests: ["tests/round84_kb_will_handle_titles.test.js"]
  },
  {
    id: "kc-no-met-line",
    why: "已達目標冇一句",
    file: "src/SuggestionSheet.gs",
    find: "    } else {\n      outcomes.push({ personId: w.personId, postId: w.postId, kind: 'MET', moveCount: 0,",
    replace: "    } else if (false) {\n      outcomes.push({ personId: w.personId, postId: w.postId, kind: 'MET', moveCount: 0,",
    tests: ["tests/round84_kc_weight_outcome_each.test.js"]
  },
  {
    id: "kc-outcomes-dropped",
    why: "結果冇逐項偏好",
    file: "src/SuggestionSheet.gs",
    find: "      outcomes: ((built.weightTune || {}).outcomes || []).map(",
    replace: "      outcomes: ([]).map(",
    tests: ["tests/round84_kc_weight_outcome_each.test.js"]
  },
  {
    id: "kc-no-target-silent",
    why: "算唔到目標靜靜冇句",
    file: "src/SuggestionSheet.gs",
    find: "  allRows.filter(function (w) { return !hasTarget(w); }).forEach(",
    replace: "  [].forEach(",
    tests: ["tests/round84_kc_weight_outcome_each.test.js"]
  },
  {
    id: "kc-ui-old-gate",
    why: "冇微調就冇偏好一段",
    file: "src/ui/ScriptSuggestion.html",
    find: "    if (weightItems.length > 0 || wt.error) {",
    replace: "    if ((wt.moves || []).length > 0 || (wt.unmet || []).length > 0 || wt.error) {",
    tests: ["tests/round84_kc_weight_outcome_each.test.js"]
  },
  {
    id: "kc-ui-no-moves",
    why: "微調冇逐格列出",
    file: "src/ui/ScriptSuggestion.html",
    find: "        (wt.moves || []).filter((m) => m.weightKey === oc.weightKey).forEach((m) => box.appendChild(moveLine(m)));\n",
    replace: "",
    tests: ["tests/round84_kc_weight_outcome_each.test.js"]
  },
  {
    id: "kd-title-generic",
    why: "選擇其他標題照舊寫審閱",
    file: "src/ui/ScriptSendPaper.html",
    find: "      title: sendMode_ === 'PICK' ? pickOtherSendTitle(s.kind)",
    replace: "      title: false ? pickOtherSendTitle(s.kind)",
    tests: ["tests/round84_kd_pick_other_wording.test.js"]
  },
  {
    id: "kd-title-no-resend",
    why: "正式發出後仍寫審閱本",
    file: "src/ui/ScriptSendPaper.html",
    find: "=== 'RESEND' ? '改動通知' : '審閱本'",
    replace: "=== 'NEVER' ? '改動通知' : '審閱本'",
    tests: ["tests/round84_kd_pick_other_wording.test.js"]
  },
  {
    id: "kd-any-member-group",
    why: "未勾嘅組都寫入摘要",
    file: "src/ui/ScriptSendPaper.html",
    find: "      if (!sendSourceAllPicked(g.key, pickedMap)) return;\n",
    replace: "",
    tests: ["tests/round84_kd_pick_other_wording.test.js"]
  },
  {
    id: "kd-ungrouped-other",
    why: "逐個勾唔寫自選",
    file: "src/ui/ScriptSendPaper.html",
    find: "+ '自選 ' + ungrouped + ' 位');",
    replace: "+ '其他 ' + ungrouped + ' 位');",
    tests: ["tests/round84_kd_pick_other_wording.test.js"]
  },
  {
    id: "kd-extra-old-word",
    why: "自行輸入唔寫電郵地址",
    file: "src/ui/ScriptSendPaper.html",
    find: "    if (extra > 0) bits.push((bits.length > 0 ? '另外 ' : '') + extra + ' 個電郵地址');",
    replace: "    if (extra > 0) bits.push((bits.length > 0 ? '另外' : '') + '自訂 ' + extra + ' 個地址');",
    tests: ["tests/round84_kd_pick_other_wording.test.js"]
  },
  {
    id: "ke-api-no-list",
    why: "冇電郵嘅改動冇回傳",
    file: "src/WebAppSendPlan.gs",
    find: "      noEmailChanged: noEmailChanged,",
    replace: "      noEmailChanged: [],",
    tests: ["tests/round84_ke_changed_no_email.test.js"]
  },
  {
    id: "ke-skip-baseline",
    why: "唔同基準版本比較",
    file: "src/WebAppSendPlan.gs",
    find: "  const baseline = context.resendBaseline || null;\n  if (baseline) {\n    const A = COLUMNS.ROSTER_ASSIGNMENTS;",
    replace: "  const baseline = context.resendBaseline || null;\n  if (false) {\n    const A = COLUMNS.ROSTER_ASSIGNMENTS;",
    tests: ["tests/round84_ke_changed_no_email.test.js"]
  },
  {
    id: "ke-includes-email",
    why: "有電郵嘅人都列入",
    file: "src/WebAppSendPlan.gs",
    find: "      if (hasEmail(id)) return;\n      const prev = before[id] || [];",
    replace: "      const prev = before[id] || [];",
    tests: ["tests/round84_ke_changed_no_email.test.js"]
  },
  {
    id: "ke-ui-send-none",
    why: "寄出窗冇請另外通知",
    file: "src/ui/ScriptSendPaper.html",
    find: "      if ((d.noEmailChanged || []).length > 0) whoBox.appendChild(noEmailChangedSection(d.noEmailChanged));\n",
    replace: "",
    tests: ["tests/round84_ke_changed_no_email.test.js"]
  },
  {
    id: "ke-ui-done-none",
    why: "完成窗冇請另外通知",
    file: "src/ui/ScriptZone1.html",
    find: "    if (typeof sendMode_ !== 'undefined' && sendMode_ === 'CHANGED' && sendModeData_",
    replace: "    if (typeof sendMode_ !== 'undefined' && sendMode_ === 'NEVER' && sendModeData_",
    tests: ["tests/round84_ke_changed_no_email.test.js"]
  },
  {
    id: "kf-no-append",
    why: "預設開啟嘅硬規則冇列",
    file: "src/RuleReview.gs",
    find: "    }).concat(appendedRows.filter(function (r) { return r[R.LEVEL] === group.level; }));",
    replace: "    }).concat([]);",
    tests: ["tests/round84_kf_rule_review_default_hard.test.js"]
  },
  {
    id: "kf-no-dedupe",
    why: "有行嘅時候列兩次",
    file: "src/RuleReview.gs",
    find: "      return level === group.level && !isAppended(r);",
    replace: "      return level === group.level;",
    tests: ["tests/round84_kf_rule_review_default_hard.test.js"]
  },
  {
    id: "kf-default-off",
    why: "冇行就當關掉",
    file: "src/RuleReview.gs",
    find: "    synthetic[R.ENABLED] = existing ? existing[R.ENABLED] : (RULE_DEFAULT_ENABLED[id] === true);",
    replace: "    synthetic[R.ENABLED] = existing ? existing[R.ENABLED] : false;",
    tests: ["tests/round84_kf_rule_review_default_hard.test.js"]
  },
  {
    id: "kf-keep-level",
    why: "Level寫錯唔當硬規則",
    file: "src/RuleReview.gs",
    find: "    synthetic[R.LEVEL] = RULE_DEFAULT_LEVELS[id] || RULE_LEVELS.HARD;",
    replace: "    synthetic[R.LEVEL] = existing ? existing[R.LEVEL] : (RULE_DEFAULT_LEVELS[id] || RULE_LEVELS.HARD);",
    tests: ["tests/round84_kf_rule_review_default_hard.test.js"]
  },
  {
    id: "kf-role-no-posts",
    why: "身分要求冇逐個崗位寫",
    file: "src/RuleReview.gs",
    find: "      return gated.map(function (p) { return p.postNameTC + '：只限' + p.requiredText; }).join('／');",
    replace: "      return '有生效';",
    tests: ["tests/round84_kf_rule_review_default_hard.test.js"]
  },
  {
    id: "kf-excl-no-count",
    why: "排除冇寫項數",
    file: "src/RuleReview.gs",
    find: "      return '有生效' + (n === null || n === undefined ? '' : '（現時 ' + n + ' 項）');",
    replace: "      return '有生效';",
    tests: ["tests/round84_kf_rule_review_default_hard.test.js"]
  },
  {
    id: "kf-doc-old-col",
    why: "週報說明欄名錯",
    file: "docs/週報系統讀取職事表資料說明.md",
    find: "中文名 `Posts.PostName_TC`）",
    replace: "中文名 `Posts.PostNameTC`）",
    tests: ["tests/round84_kf_rule_review_default_hard.test.js"]
  },
  {
    id: "la-reset-old-name",
    why: "整季重設改回舊名",
    file: "src/ui/ScriptZone3.html",
    find: "    const resetRow = zone4Row('整季重設',",
    replace: "    const resetRow = zone4Row('整季清走重來',",
    tests: ["tests/round85_la_hk_wording.test.js"]
  },
  {
    id: "la-send-all-primary",
    why: "給所有人仍是藍色主按鈕",
    file: "src/ui/ScriptMainFlow.html",
    find: "        stepButton('給所有人', () => openSendDialog('ALL'), {\n          disabled: !has,\n          className: 'secondary',\n",
    replace: "        stepButton('給所有人', () => openSendDialog('ALL'), {\n          disabled: !has,\n",
    tests: ["tests/round85_la_hk_wording.test.js", "tests/round77_ee_send_buttons.test.js"]
  },
  {
    id: "la-text-no-equal",
    why: "內容不同也照改",
    file: "src/SheetTextUpdate.gs",
    find: "    if (current === item.old) status = SHEET_TEXT_STATUS.WILL_UPDATE;",
    replace: "    if (current !== item.new) status = SHEET_TEXT_STATUS.WILL_UPDATE;",
    tests: ["tests/round85_la_hk_wording.test.js"]
  },
  {
    id: "la-text-no-audit",
    why: "更新說明文字冇寫稽核",
    file: "src/SheetTextUpdate.gs",
    find: "      writeAuditLog_({\n        action: 'SHEET_TEXT_UPDATED',",
    replace: "      ({\n        action: 'SHEET_TEXT_UPDATED',",
    tests: ["tests/round85_la_hk_wording.test.js"]
  },
  {
    id: "la-text-no-already",
    why: "第二次不認得已是新內容",
    file: "src/SheetTextUpdate.gs",
    find: "    else if (current === item.new) status = SHEET_TEXT_STATUS.ALREADY_NEW;\n",
    replace: "",
    tests: ["tests/round85_la_hk_wording.test.js"]
  },
  {
    id: "la-busy-old-text",
    why: "前端用舊字認忙碌",
    file: "src/ui/Script.html",
    find: "    return /另一個動作仍在進行|拿不到「同一時間只做一件事」那一把鎖/.test(msg);",
    replace: "    return /另一個動作還在做緊|拿不到「同一時間只做一件事」那一把鎖/.test(msg);",
    tests: ["tests/round82_ia_decision_retry.test.js"]
  },
  {
    id: "la-notes-old-word",
    why: "版本備註仍寫掣 1",
    file: "src/WebAppSaveConfirm.gs",
    find: "    + '儲存並確認：人手改動 ' + resolved.changes.length + ' 格'",
    replace: "    + '掣 1 儲存並確認：人手改動 ' + resolved.changes.length + ' 格'",
    tests: ["tests/round85_la_hk_wording.test.js"]
  },
  {
    id: "la-dev-tool-word",
    why: "開發者工具字串回退",
    file: "src/SelfTestRunner.gs",
    find: "按「▶️ 繼續執行自測」繼續（不是「只重新執行紅色情境」）",
    replace: "撳「▶️ 繼續執行自測」繼續（不是「只重新執行紅色情境」）",
    tests: ["tests/round85_la_hk_wording.test.js"]
  },
  {
    id: "lb-dash-no-keep",
    why: "幹事介面重設冇保留人手資料",
    file: "src/WebAppQuarterReset.gs",
    find: "const QUARTER_RESET_DASHBOARD_OPTIONS = { keepManual: true };",
    replace: "const QUARTER_RESET_DASHBOARD_OPTIONS = { keepManual: false };",
    tests: ["tests/round85_lb_reset_keep_manual.test.js"]
  },
  {
    id: "lb-unavail-cleared",
    why: "保留模式仍清人手不能服侍",
    file: "src/QuarterReset.gs",
    find: "        if (plan.keepManual) return isRequest;\n",
    replace: "",
    tests: ["tests/round85_lb_reset_keep_manual.test.js"]
  },
  {
    id: "lb-title-cleared",
    why: "保留模式仍清每週標題",
    file: "src/QuarterReset.gs",
    find: "      (plan.keepManual ? plan.keptWeekTitleDates : plan.weekTitleDates).push(",
    replace: "      (false ? plan.keptWeekTitleDates : plan.weekTitleDates).push(",
    tests: ["tests/round85_lb_reset_keep_manual.test.js"]
  },
  {
    id: "lb-req-deleted",
    why: "保留模式仍刪修改申報",
    file: "src/QuarterReset.gs",
    find: "  if (plan.keepManual) {\n    result.requestRowsReset = resetQuarterRequestsToPending_(plan.quarterId, result.errors);\n  } else {",
    replace: "  if (false) {\n    result.requestRowsReset = resetQuarterRequestsToPending_(plan.quarterId, result.errors);\n  } else {",
    tests: ["tests/round85_lb_reset_keep_manual.test.js"]
  },
  {
    id: "lb-req-keep-id",
    why: "申報保留 RequestID 唔會再處理",
    file: "src/QuarterReset.gs",
    find: "    const cols = [R.REQUEST_ID, R.STATUS, R.RESULT_NOTE, R.PROCESSED_AT]",
    replace: "    const cols = [R.STATUS, R.RESULT_NOTE, R.PROCESSED_AT]",
    tests: ["tests/round85_lb_reset_keep_manual.test.js"]
  },
  {
    id: "lb-kept-no-count",
    why: "保留段冇寫不能服侍數目",
    file: "src/QuarterReset.gs",
    find: "  const lines = ['不能服侍的日期 ' + kept.length + ' 項'];",
    replace: "  const lines = ['不能服侍的日期'];",
    tests: ["tests/round85_lb_reset_keep_manual.test.js"]
  },
  {
    id: "lb-menu-no-diff",
    why: "選單版冇講兩者分別",
    file: "src/Menu.gs",
    find: "      + QUARTER_RESET_MENU_DIFFERENCE_TEXT + '\\n\\n'\n",
    replace: "",
    tests: ["tests/round85_lb_reset_keep_manual.test.js"]
  },
  {
    id: "lb-ui-no-kept",
    why: "確認窗冇會保留一段",
    file: "src/ui/ScriptZone3.html",
    find: "      nodes.push(sectionTitle('會保留（人手加入）'));\n",
    replace: "",
    tests: ["tests/round85_lb_reset_keep_manual.test.js"]
  },
  {
    id: "lc-token-as-person",
    why: "身分代號當成真人",
    file: "src/SheetReader.gs",
    find: "    if (roleCode) {\n      if (!isTrueValue_(row[COLUMNS.ELIGIBILITY.ELIGIBLE])) continue;",
    replace: "    if (false) {\n      if (!isTrueValue_(row[COLUMNS.ELIGIBILITY.ELIGIBLE])) continue;",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "lc-no-expand",
    why: "堂委冇展開成現任",
    file: "src/Roles.gs",
    find: "  Object.keys(expansion.addByPost).forEach(function (postId) {",
    replace: "  Object.keys({}).forEach(function (postId) {",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "lc-no-date-check",
    why: "卸任堂委照排",
    file: "src/EligibilityRoles.gs",
    find: "  if (personHasAnyRoleOn_((context && context.roles) || [], personId, only, dateStr)) return '';",
    replace: "  if (true) return '';",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "lc-gen-no-check",
    why: "生成冇逐日查身分",
    file: "src/Generator.gs",
    find: "    if (roleFailure) violations.push(makeViolation_(rules, RULE_IDS.ELIGIBILITY, roleFailure));",
    replace: "    void roleFailure;",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "lc-verify-no-check",
    why: "核對冇認已不是堂委",
    file: "src/Verify.gs",
    find: "      if (roleFailure) notEligible.push(mk(a, RULE_IDS.ELIGIBILITY, roleFailure));",
    replace: "      void roleFailure;",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "lc-explicit-dup",
    why: "名字同身分重複計",
    file: "src/EligibilityRoles.gs",
    find: "        if (explicit[personId] || postExcluded[personId]) return;",
    replace: "        if (postExcluded[personId]) return;",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "lc-history-zero",
    why: "名字換成堂委後歷史變零",
    file: "src/Roles.gs",
    find: "  carryHistoricalCountForRoleExpansion_(eligibility, expansion.roleOnlyByPost);\n",
    replace: "",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "lc-sheet-unresolved",
    why: "名單打堂委當認唔出",
    file: "src/EligibilitySheetEditor.gs",
    find: "      if (roleCode) { wanted[postId][eligibilityRoleTokenOf_(roleCode)] = true; return; }",
    replace: "      void roleCode;",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "lc-weight-no-holders",
    why: "偏好畫面冇列現任堂委",
    file: "src/WebAppWeightEdit.gs",
    find: "    if (Object.keys(roleTokensByPost).length > 0) {\n      const roles = readRolesSafe_(timezone);",
    replace: "    if (false) {\n      const roles = readRolesSafe_(timezone);",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "lc-matrix-no-role",
    why: "資格畫面冇身分行",
    file: "src/WebAppEligibility.gs",
    find: "      people: rolePeople.concat(people).map(function (person) {",
    replace: "      people: people.map(function (person) {",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "lc-validate-orphan",
    why: "驗證當身分代號孤兒",
    file: "src/Validate.gs",
    find: "    if (roleCode) {\n      if (!ROLE_LABELS_TC[roleCode]) {",
    replace: "    if (false) {\n      if (!ROLE_LABELS_TC[roleCode]) {",
    tests: ["tests/round85_lc_role_eligibility.test.js"]
  },
  {
    id: "ld-gen-no-postmax",
    why: "生成超過崗位上限",
    file: "src/Generator.gs",
    find: "    if (usedOnPost >= postLimit) {",
    replace: "    if (usedOnPost >= postLimit + 99) {",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-ft-no-postmax",
    why: "檢查改動唔認崗位上限",
    file: "src/FineTune.gs",
    find: "      if (limit === null || cells.length <= limit) return;",
    replace: "      if (true) return;",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-verify-no-postmax",
    why: "核對唔認崗位上限",
    file: "src/Verify.gs",
    find: "          postMaxHits.push(mk(a, RULE_IDS.POST_MAX_PER_PERSON, buildPostMaxPerPersonReason_(post, list.length, limit)));",
    replace: "          void a;",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-flow-no-postmax",
    why: "人手檢查唔計崗位上限",
    file: "src/StaffingCheck.gs",
    find: "        let from = limit !== null ? getPP(id, post, limit) : getPerson(id);",
    replace: "        let from = getPerson(id);",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-flow-no-mutex",
    why: "人手檢查唔計兼任",
    file: "src/StaffingCheck.gs",
    find: "      const useMutex = mutexOn && post.mutexGroup && !groupHasPostMax[post.mutexGroup];",
    replace: "      const useMutex = false;",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-flow-no-qmax",
    why: "改成HARD嘅每季上限唔計",
    file: "src/StaffingCheck.gs",
    find: "    if (quarterMaxHard) cap = Math.max(0, resolveAssignmentLimit_(id, ctx) - (fixedUse.person[id] || 0));",
    replace: "    void quarterMaxHard;",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-flow-no-role-date",
    why: "人手檢查唔按日期查身分",
    file: "src/StaffingCheck.gs",
    find: "    if (required.length > 0 && isRuleEnabledAllowingDefault_(rules, RULE_IDS.ROLE_REQUIRED)",
    replace: "    if (false && isRuleEnabledAllowingDefault_(rules, RULE_IDS.ROLE_REQUIRED)",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-no-repair",
    why: "生成冇補空格",
    file: "src/Generator.gs",
    find: "  result.blankRepair = repairRosterBlanksWithStaffingFlow_(context, result);",
    replace: "  result.blankRepair = { before: 0, after: 0, changed: 0 };",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-tune-moves-manual",
    why: "調整調開人手改嘅格",
    file: "src/StaffingCheck.gs",
    find: "      fixed: !!(s.freeText || (s.isManual && s.personId) || s.kept) };",
    replace: "      fixed: !!s.kept };",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "la-unavail-old-cover",
    why: "確認窗仍寫蓋住本季",
    file: "src/ui/ScriptZone3.html",
    find: "          text: '涵蓋本季 ' + preview.coveredDates.length + ' 個主日'",
    replace: "          text: '蓋住本季 ' + preview.coveredDates.length + ' 個主日'",
    tests: ["tests/round85_la_hk_wording.test.js"]
  },
  {
    id: "ld-flow-freetext-blank",
    why: "臨時幫手格當成空格補人",
    file: "src/StaffingCheck.gs",
    find: "  const isFixedCell = function (c) { return !!c.fixed; };",
    replace: "  const isFixedCell = function (c) { return !!(c.fixed && c.personId); };",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-ft-temp-not-fixed",
    why: "調整時臨時幫手格可以改",
    file: "src/StaffingCheck.gs",
    find: "      fixed: !!(s.freeText || (s.isManual && s.personId) || s.kept) };",
    replace: "      fixed: !!((s.isManual && s.personId) || s.kept) };",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-ft-cleared-fixed",
    why: "人手清空嘅格唔再填",
    file: "src/StaffingCheck.gs",
    find: "      fixed: !!(s.freeText || (s.isManual && s.personId) || s.kept) };",
    replace: "      fixed: !!(s.freeText || s.isManual || s.kept) };",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-cache-no-sig",
    why: "快取唔睇簽名",
    file: "src/StaffingCheck.gs",
    find: "        if (parsed.signature === sig) {",
    replace: "        if (true) {",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-reason-unavail",
    why: "全部不能服侍冇分類",
    file: "src/StaffingCheck.gs",
    find: "    if (r.UNAVAILABLE > 0 && r.ROLE === 0 && r.EXCLUDED === 0) return STAFFING_REASON.ALL_UNAVAILABLE;\n",
    replace: "",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-text-no-advice",
    why: "人手不足冇講點做",
    file: "src/StaffingCheck.gs",
    find: "      + tail + '可以：在' + n + '名單加人，或者把' + n + '的上限改高。';",
    replace: "      + tail;",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-ui-no-short",
    why: "開季前準備冇人手不足",
    file: "src/ui/ScriptZone2.html",
    find: "    if (st && !st.error && st.totalBlanks > 0) {",
    replace: "    if (false) {",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-review-no-current",
    why: "審閱表冇列崗位上限",
    file: "src/RuleReview.gs",
    find: "      return list.map(function (p) { return p.postNameTC + '：每人每季最多 ' + p.limit + ' 次'; }).join('／');",
    replace: "      return '有生效';",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "ld-plan-no-staffing",
    why: "生成確認窗冇人手檢查",
    file: "src/WebAppGenerate.gs",
    find: "    staffing = computeStaffingCheck_(context);",
    replace: "    staffing = { totalBlanks: 0, posts: [], notes: [] };",
    tests: ["tests/round85_ld_staffing.test.js"]
  },
  {
    id: "le-kinds-hardcoded",
    why: "合堂種類唔讀 Config",
    file: "src/WebAppCombined.gs",
    find: "  return parseCombinedServiceKinds_(getConfig_(CONFIG_KEYS.COMBINED_SERVICE_KINDS, COMBINED_SERVICE_KINDS_DEFAULT));",
    replace: "  return parseCombinedServiceKinds_('COMBINED=合堂');",
    tests: ["tests/round85_le_combined.test.js"]
  },
  {
    id: "le-no-audit",
    why: "合堂冇寫稽核",
    file: "src/WebAppCombined.gs",
    find: "    writeAuditLog_({\n      action: 'COMBINED_SERVICE_CHANGED',",
    replace: "    ({\n      action: 'COMBINED_SERVICE_CHANGED',",
    tests: ["tests/round85_le_combined.test.js"]
  },
  {
    id: "le-name-without-kind",
    why: "冇種類都寫名稱",
    file: "src/WebAppCombined.gs",
    find: "    wanted[String(it.serviceDate || '').trim()] = { kind: kind, name: kind ? String(it['name'] || '').trim() : '' };",
    replace: "    wanted[String(it.serviceDate || '').trim()] = { kind: kind, name: String(it['name'] || '').trim() };",
    tests: ["tests/round85_le_combined.test.js"]
  },
  {
    id: "le-bad-kind-ok",
    why: "亂填種類照收",
    file: "src/WebAppCombined.gs",
    find: "    if (kind && !valid[kind]) {",
    replace: "    if (false) {",
    tests: ["tests/round85_le_combined.test.js"]
  },
  {
    id: "le-reset-clears",
    why: "幹事介面重設清走合堂",
    file: "src/QuarterReset.gs",
    find: "      (plan.keepManual ? plan.keptCombinedDates : plan.combinedDates).push(",
    replace: "      (false ? plan.keptCombinedDates : plan.combinedDates).push(",
    tests: ["tests/round85_le_combined.test.js"]
  },
  {
    id: "le-menu-keeps",
    why: "選單重設冇清合堂",
    file: "src/QuarterReset.gs",
    find: "  if ((plan.combinedDates || []).length > 0) {\n    try {",
    replace: "  if (false) {\n    try {",
    tests: ["tests/round85_le_combined.test.js"]
  },
  {
    id: "le-ui-no-button",
    why: "開季前準備冇合堂主日掣",
    file: "src/ui/ScriptZone2.html",
    find: "      button('合堂主日', () => openCombinedServices(), ''),\n",
    replace: "",
    tests: ["tests/round85_le_combined.test.js"]
  },
  {
    id: "le-ui-name-always",
    why: "名稱冇揀種類都填得",
    file: "src/ui/ScriptZone2.html",
    find: "        name.disabled = !sel.value;\n",
    replace: "",
    tests: ["tests/round85_le_combined.test.js"]
  },
  {
    id: "lf-window-early",
    why: "季前資料提早寄",
    file: "src/PreseasonPack.gs",
    find: "  if (f.today < from) return { send: false, reason: 'TOO_EARLY' };",
    replace: "",
    tests: ["tests/round85_lf_preseason.test.js"]
  },
  {
    id: "lf-twice",
    why: "季前資料寄兩次",
    file: "src/PreseasonPack.gs",
    find: "  if (counted) return { send: false, reason: 'ALREADY_SENT' };",
    replace: "",
    tests: ["tests/round85_lf_preseason.test.js"]
  },
  {
    id: "lf-has-version",
    why: "生成咗都寄季前資料",
    file: "src/PreseasonPack.gs",
    find: "  if (f.versionNo >= 0) return { send: false, reason: 'HAS_VERSION' };",
    replace: "",
    tests: ["tests/round85_lf_preseason.test.js"]
  },
  {
    id: "lf-no-dedupe",
    why: "同一地址收兩封",
    file: "src/PreseasonPack.gs",
    find: "    if (seen[k]) { seen[k].why += '、' + why; return; }",
    replace: "",
    tests: ["tests/round85_lf_preseason.test.js"]
  },
  {
    id: "lf-no-noemail",
    why: "冇電郵嘅人冇列出",
    file: "src/PreseasonPack.gs",
    find: "      if (!p.email) { if (noEmail.indexOf(p.label) === -1) noEmail.push(p.label); return; }",
    replace: "      if (!p.email) return;",
    tests: ["tests/round85_lf_preseason.test.js"]
  },
  {
    id: "lf-ignore-dryrun",
    why: "測試模式照寄",
    file: "src/PreseasonPack.gs",
    find: "    if (dryRun) { simulated++; return; }",
    replace: "",
    tests: ["tests/round85_lf_preseason.test.js"]
  },
  {
    id: "lf-no-audit",
    why: "季前資料冇記錄",
    file: "src/PreseasonPack.gs",
    find: "  writeAuditLog_({\n    action: PRESEASON_AUDIT_ACTION,",
    replace: "  ({\n    action: PRESEASON_AUDIT_ACTION,",
    tests: ["tests/round85_lf_preseason.test.js"]
  },
  {
    id: "lf-role-not-expanded",
    why: "事奉人員表冇寫現任堂委",
    file: "src/PreseasonPack.gs",
    find: "    const roleTexts = ((eligibility.rolesByPost || {})[p.postId] || []).map(function (code) {",
    replace: "    const roleTexts = ([]).map(function (code) {",
    tests: ["tests/round85_lf_preseason.test.js"]
  },
  {
    id: "lf-unavail-any-q",
    why: "列出其他季度嘅不能服侍",
    file: "src/PreseasonPack.gs",
    find: "  }).filter(function (u) { return u.from && overlaps(u.from, u.to); })",
    replace: "  }).filter(function (u) { return !!u.from; })",
    tests: ["tests/round85_lf_preseason.test.js"]
  },
  {
    id: "lf-ui-no-button",
    why: "冇寄出季前資料掣",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/ui/ScriptZone2.html",
    find: "button('寄出季前資料', () => openPreseasonSend(), 'secondary'),\n      button(UNAVAILABLE_LINK_BUTTON_LABEL",
    replace: "button(UNAVAILABLE_LINK_BUTTON_LABEL",
    tests: ["tests/round85_lf_preseason.test.js"]
  },
  {
    id: "lb-row-old-text",
    why: "整季重設說明仍寫清除不能服侍",
    file: "src/ui/ScriptZone3.html",
    // 第九十一輪 RB：說明多了「詩班獻詩」
    find: "        + '之後可以重新生成。人手加入的不能服侍日期、每週標題、合堂主日、詩班獻詩會保留，修改申報變回未處理；'\n",
    replace: "        + '之後可以重新生成（這一季的不能服侍日期等一併清除）；'\n",
    tests: ["tests/round85_lb_reset_keep_manual.test.js"]
  },
  {
    id: "ma-judge-any-record",
    why: "真正寄出模式下模擬紀錄也算已寄",
    file: "src/PreseasonPack.gs",
    find: "  const counted = f.dryRun === false ? (f.sent && f.sent.real) : f.sent;",
    replace: "  const counted = f.sent;",
    tests: ["tests/round86_ma_preseason_sim.test.js"]
  },
  {
    id: "ma-judge-test-real-only",
    why: "測試模式只認真正紀錄（每日重複模擬）",
    file: "src/PreseasonPack.gs",
    find: "  const counted = f.dryRun === false ? (f.sent && f.sent.real) : f.sent;",
    replace: "  const counted = f.sent && f.sent.real;",
    tests: ["tests/round86_ma_preseason_sim.test.js"]
  },
  {
    id: "ma-auto-no-dryrun",
    why: "自動寄出不傳 dryRun 給判斷",
    file: "src/PreseasonPack.gs",
    find: "    dryRun: getConfig_(CONFIG_KEYS.DRY_RUN, true) !== false,\n    stage:",
    replace: "    stage:",
    tests: ["tests/round86_ma_preseason_sim.test.js"]
  },
  {
    id: "ma-flag-dryrun-real",
    why: "DRY_RUN 紀錄當成真正寄出",
    file: "src/PreseasonPack.gs",
    find: "  if (f === 'DRY_RUN') return true;",
    replace: "  if (f === 'DRY_RUN') return false;",
    tests: ["tests/round86_ma_preseason_sim.test.js"]
  },
  {
    id: "ma-status-sim-as-sent",
    why: "模擬紀錄在狀態句寫成已寄出",
    file: "src/PreseasonPack.gs",
    find: "  if (sent && sent.real) return '季前資料：已寄出（' + sent.real.date + '，' + modeText(sent.real.mode) + '）';",
    replace: "  if (sent) return '季前資料：已寄出（' + sent.date + '，' + modeText(sent.mode) + '）';",
    tests: ["tests/round86_ma_preseason_sim.test.js", "tests/round85_lf_preseason.test.js"]
  },
  {
    id: "ma-preview-old-text",
    why: "預覽窗不講明是模擬",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/ui/ScriptZone5.html",
    find: "只有模擬寄出（",
    replace: "寄過一次（",
    tests: ["tests/round86_ma_preseason_sim.test.js"]
  },
  {
    id: "mb-wait-always-pdf",
    why: "揀不附仍寫產生 PDF",
    file: "src/ui/ScriptZone1.html",
    find: "    return contents && contents.attachType === 'NONE' ? '寄送中，請稍候' : '產生 PDF 並寄送，請稍候';",
    replace: "    return '產生 PDF 並寄送，請稍候';",
    tests: ["tests/round86_mb_wait_label.test.js"]
  },
  {
    id: "mb-wait-hardcoded",
    why: "重發確認後等候牌寫死",
    file: "src/ui/ScriptZone1.html",
    find: "        onConfirm: () => runAction(resendWaitLabel_(plan.contents), async () => {",
    replace: "        onConfirm: () => runAction('產生 PDF 並寄送，請稍候', async () => {",
    tests: ["tests/round86_mb_wait_label.test.js"]
  },
  {
    id: "mb-wait-never-pdf",
    why: "有附 PDF 時也不寫產生 PDF",
    file: "src/ui/ScriptZone1.html",
    find: "    return contents && contents.attachType === 'NONE' ? '寄送中，請稍候' : '產生 PDF 並寄送，請稍候';",
    replace: "    return '寄送中，請稍候';",
    tests: ["tests/round86_mb_wait_label.test.js"]
  },
  {
    id: "mc-post-no-quote",
    why: "一段話的崗位名稱沒有引號",
    file: "src/StaffingCheck.gs",
    find: "  const n = '「' + b.postNameTC + '」';",
    replace: "  const n = b.postNameTC;",
    tests: ["tests/round86_mc_quote_post.test.js", "tests/round85_ld_staffing.test.js"]
  },
  {
    id: "mc-change-no-quote",
    why: "改動後提示的崗位名稱沒有引號",
    file: "src/StaffingCheck.gs",
    find: "  const names = after.posts.map(function (p) { return '「' + p.postNameTC + '」'; }).join('、');",
    replace: "  const names = after.posts.map(function (p) { return p.postNameTC; }).join('、');",
    tests: ["tests/round86_mc_quote_post.test.js", "tests/round85_ld_staffing.test.js"]
  },
  {
    id: "mc-change-space",
    why: "改動後提示的引號後多一個空格",
    file: "src/StaffingCheck.gs",
    find: "  return '⚠ 人手檢查：' + names + '人手不足，最少會有 '",
    replace: "  return '⚠ 人手檢查：' + names + ' 人手不足，最少會有 '",
    tests: ["tests/round86_mc_quote_post.test.js"]
  },
  {
    id: "mc-short-no-quote",
    why: "開季前準備那一行的崗位名稱沒有引號",
    file: "src/ui/ScriptZone2.html",
    find: "st.posts.map((p) => '「' + p.postNameTC + '」').join('、')",
    replace: "st.posts.map((p) => p.postNameTC).join('、')",
    tests: ["tests/round86_mc_quote_post.test.js", "tests/round85_ld_staffing.test.js"]
  },
  {
    id: "na-parse-uses-p",
    why: "深連結把個人連結的 p 當成 view",
    file: "src/ui/Script.html",
    find: "    const view = str(p[DEEP_LINK_PARAMS.VIEW]).toLowerCase();",
    replace: "    const view = str(p.p || p[DEEP_LINK_PARAMS.VIEW]).toLowerCase();",
    tests: ["tests/round87_na_deep_link.test.js"]
  },
  {
    id: "na-no-quarter-notice",
    why: "季度找不到也不提示",
    file: "src/ui/Script.html",
    // 第一百一十六輪批次 XA／XB 組：改動之後 find 過期，對準新位置
    find: "    if (link.quarter && currentQuarterId && currentQuarterId !== link.quarter) {",
    replace: "    if (false) {",
    tests: ["tests/round87_na_deep_link.test.js"]
  },
  {
    id: "na-no-view-notice",
    why: "畫面不認得也不提示",
    file: "src/ui/Script.html",
    find: "    if (link.view && !link.viewKnown) {",
    replace: "    if (false) {",
    tests: ["tests/round87_na_deep_link.test.js"]
  },
  {
    id: "na-view-not-opened",
    why: "深連結不打開畫面",
    file: "src/ui/Script.html",
    // 第一百一十六輪批次 XA／XB 組：改動之後 find 過期，對準新位置
    find: "    if (link.view && link.viewKnown && !loadFailed) DEEP_LINK_VIEWS[link.view]();",
    replace: "",
    tests: ["tests/round87_na_deep_link.test.js"]
  },
  {
    id: "na-quarter-not-kept",
    why: "深連結的季度沒有選定",
    file: "src/ui/Script.html",
    find: "    await fillQuarterSelect_(keepQuarterId || null);",
    replace: "    await fillQuarterSelect_(null);",
    tests: ["tests/round87_na_deep_link.test.js"]
  },
  {
    id: "na-boot-no-quarter",
    why: "開機沒有把季度傳給 loadQuarters",
    file: "src/ui/ScriptBoot.html",
    find: "    await loadQuarters(deepLink_.quarter);",
    replace: "    await loadQuarters();",
    tests: ["tests/round87_na_deep_link.test.js"]
  },
  {
    id: "na-wrong-view-fn",
    why: "合堂主日深連結開錯畫面",
    file: "src/ui/Script.html",
    find: "    combined: () => openCombinedServices(),",
    replace: "    combined: () => openUnavailable(),",
    tests: ["tests/round87_na_deep_link.test.js"]
  },
  {
    id: "nb-viewer-can-modify",
    why: "只可查看的人可以改動",
    file: "src/WebApp.gs",
    find: "  denyViewOnlyCaller_(readOnlyApiName);\n  return role;",
    replace: "  return role;",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-ro-list-ignored",
    why: "名字不在唯讀清單也放行",
    file: "src/WebApp.gs",
    find: "  if (readOnlyApiName && WEBAPP_READ_ONLY_APIS.indexOf(readOnlyApiName) !== -1) return role;",
    replace: "  if (readOnlyApiName) return role;",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-viewer-wins",
    why: "兩個名單都有當作只可查看",
    file: "src/WebApp.gs",
    find: "  if (email && editors.indexOf(email) !== -1) role = WEBAPP_ROLE.EDITOR;\n  else if (email && viewers.indexOf(email) !== -1) role = WEBAPP_ROLE.VIEWER;",
    replace: "  if (email && viewers.indexOf(email) !== -1) role = WEBAPP_ROLE.VIEWER;\n  else if (email && editors.indexOf(email) !== -1) role = WEBAPP_ROLE.EDITOR;",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-viewer-list-unread",
    why: "沒有讀查看名單",
    file: "src/WebApp.gs",
    find: "  const viewers = readWebAppEmailList_(CONFIG_KEYS.WEBAPP_VIEWER_EMAILS);",
    replace: "  const viewers = [];",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-no-audit",
    why: "拒絕時沒有寫 AuditLog",
    file: "src/WebApp.gs",
    find: "      action: 'WEBAPP_VIEW_ONLY_DENIED',",
    replace: "      action: '',",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-api-no-guard",
    why: "一個 api 沒有權限檢查",
    file: "src/WebAppCombined.gs",
    find: "  assertWebAppRequestAllowed_('apiGetCombinedServices');",
    replace: "",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-ro-wrong-name",
    why: "唯讀 api 傳了別人的名字",
    file: "src/WebAppUnavailable.gs",
    find: "  assertWebAppRequestAllowed_('apiListUnavailable');",
    replace: "  assertWebAppRequestAllowed_('apiListPeople');",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-save-as-read",
    why: "改動的 api 當成唯讀",
    file: "src/WebAppCombined.gs",
    find: "function apiSaveCombinedServices(quarterId, items) {\n  assertWebAppRequestAllowed_();",
    replace: "function apiSaveCombinedServices(quarterId, items) {\n  assertWebAppRequestAllowed_('apiSaveCombinedServices');",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-sheet-tool-open",
    why: "試算表工具 api 沒有檢查",
    file: "src/SheetTextUpdate.gs",
    find: "  assertSpreadsheetEditorCaller_();\n",
    replace: "",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-sheet-editor-any",
    why: "非試算表編輯者也放行",
    file: "src/WebApp.gs",
    find: "  if (editors.indexOf(email) === -1) throw new Error('（' + email + '）不是這份試算表的編輯者，拒絕執行。');",
    replace: "",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-perm-api-role",
    why: "權限 api 一律回可以修改",
    file: "src/WebApp.gs",
    // 第一百一十五輪批次 WB-1：回覆先放入 out（順帶季度清單），find 對準新位置
    find: "  const out = { role: role, canModify: role === WEBAPP_ROLE.EDITOR, canConfirm:",
    replace: "  const out = { role: role, canModify: true, canConfirm:",
    tests: ["tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "nb-front-mut-sends",
    why: "只可查看仍然送出改動",
    file: "src/ui/Script.html",
    find: "      throw new Error(VIEW_ONLY_TEXT + '，不可以改動。');\n",
    replace: "",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-btn-not-grey",
    why: "會改動的按鈕沒有變灰",
    file: "src/ui/Script.html",
    find: "    if (viewOnly_ && isViewOnlyBlockedLabel_(label)) markViewOnlyBlocked_(b);",
    replace: "",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-btn-click-runs",
    why: "灰色按鈕設回可按就照樣做",
    file: "src/ui/Script.html",
    find: "      if (b.viewOnlyBlocked_) { setStatus(VIEW_ONLY_TEXT + '，不可以改動。', true); return; }\n",
    replace: "",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-allowed-blocked",
    why: "寄出季前資料預覽也變灰",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/ui/Script.html",
    // 第一百一十五輪批次 WC 組：名單多了〔再試一次〕
    find: "  const VIEW_ONLY_ALLOWED_LABELS = ['寄出季前資料', '寄出／匯出申報不能服侍日子連結', '再試一次'];",
    replace: "  const VIEW_ONLY_ALLOWED_LABELS = ['寄出／匯出申報不能服侍日子連結', '再試一次'];",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-banner-missing",
    why: "頁頂沒有寫只有查看權限",
    file: "src/ui/Script.html",
    find: "      banner.hidden = !viewOnly_;",
    replace: "      banner.hidden = true;",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-step-title-back",
    why: "stepButton 把原因改回原本",
    file: "src/ui/ScriptMainFlow.html",
    find: "    if (b.viewOnlyBlocked_) markViewOnlyBlocked_(b);\n",
    replace: "",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-zone4-all-open",
    why: "開始按鈕全部可以按",
    file: "src/ui/ScriptZone4.html",
    find: "    if (viewOnly_ && VIEW_ONLY_READ_TOOLS.indexOf(name) === -1) markViewOnlyBlocked_(b);",
    replace: "",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-settings-sheet-link",
    why: "只可查看仍畫試算表連結",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/ui/ScriptZone3.html",
    find: "    if (viewOnly_) return null;\n",
    replace: "",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-elig-opens-sheet",
    why: "只可查看仍開名單工作表",
    file: "src/ui/ScriptMainFlow.html",
    find: "    if (viewOnly_) { openEligibilityViewOnly(); return; }",
    replace: "",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-step2-main-sheet",
    why: "只可查看仍開主試算表",
    file: "src/ui/ScriptMainFlow.html",
    find: "    if (viewOnly_ && publicLink.hasLink && publicLink.url) {",
    replace: "    if (false) {",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-boot-ensure-q",
    why: "只可查看開機仍建立季度",
    file: "src/ui/Script.html",
    find: "    if (!viewOnly_) ensureFutureQuartersInBackground_();\n",
    replace: "    ensureFutureQuartersInBackground_();\n",
    tests: ["tests/round75_cb_quarter_lookahead.test.js"]
  },
  {
    id: "nb-boot-hwcas-sync",
    why: "只可查看開機仍更新電郵",
    file: "src/ui/ScriptBoot.html",
    find: "    if (!viewOnly_) syncHwcasOnLoad();",
    replace: "    syncHwcasOnLoad();",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-status-sheet-link",
    why: "只可查看狀態卡仍畫試算表連結",
    file: "src/ui/Script.html",
    find: "    if (v && v.sheetUrl && !viewOnly_) {",
    replace: "    if (v && v.sheetUrl) {",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-elig-no-role",
    why: "唯讀名單沒有寫現任堂委",
    file: "src/WebAppEligibility.gs",
    find: "      return describeEligibilityRoleToken_(code, roles, nameById, todayStr);",
    replace: "      return code;",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nb-elig-no-excl",
    why: "唯讀名單沒有註明暫時不做",
    file: "src/WebAppEligibility.gs",
    find: "'（暫時不做這個崗位）' : '');",
    replace: "'' : '');",
    tests: ["tests/round87_nb_view_only_ui.test.js"]
  },
  {
    id: "nc-access-myself",
    why: "幹事介面仍是只有我",
    file: "src/appsscript.json",
    find: "\"access\": \"DOMAIN\"",
    replace: "\"access\": \"MYSELF\"",
    tests: ["tests/round87_nc_domain_access.test.js"]
  },
  {
    id: "nc-precheck-old",
    why: "上線檢查仍寫 MYSELF",
    file: "src/PreLaunchChecklist.gs",
    find: "webapp.access=DOMAIN（",
    replace: "webapp.access=MYSELF（",
    tests: ["tests/round87_nc_domain_access.test.js"]
  },
  {
    id: "na-hwcas-closes-modal",
    why: "出席系統更新後關掉深連結視窗",
    file: "src/ui/ScriptZone3.html",
    // 第一百一十九輪批次 AE 組：改為在背景更新
    find: "      refreshDashboardInBackground_('出席系統的資料已更新，只是狀態卡未能更新；關閉這個視窗後按頁頂的「重新整理」。').then(",
    replace: "      loadDashboard().then(",
    tests: ["tests/round87_na_deep_link.test.js"]
  },
  {
    id: "pd-readsheet-public",
    why: "readSheet 改回公開名稱",
    file: "src/SheetReader.gs",
    find: "function readSheet_(sheetName) {",
    replace: "function readSheet(sheetName) {",
    tests: ["tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "pd-new-public-fn",
    why: "新加一個公開函式沒有歸類",
    file: "src/Utils.gs",
    find: "function toDateString_(value, timezone) {",
    replace: "function toDateStringPublic(value, timezone) { return toDateString_(value, timezone); }\nfunction toDateString_(value, timezone) {",
    tests: ["tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "pd-allowlist-grow",
    why: "白名單靜靜加名",
    file: "tests/round88_pd_public_globals.test.js",
    find: "  includeHtml: 'ui/Index.html 模板用（只准讀 ui/ 的檔，見 PC1）'\n};",
    replace: "  includeHtml: 'ui/Index.html 模板用（只准讀 ui/ 的檔，見 PC1）',\n  readSheet: '方便測試直接呼叫讀工作表'\n};",
    tests: ["tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "pd-menu-target-gone",
    why: "選單指向不存在的函式",
    file: "src/Menu.gs",
    find: "'runFourStageStep1_')",
    replace: "'runFourStageStepOne_')",
    tests: ["tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "pd-trigger-target-gone",
    why: "每日觸發器指向不存在的函式",
    file: "src/Trigger.gs",
    find: "const AUTOMATION_TRIGGER_FUNCTION = 'dailyAutomationCheck_';",
    replace: "const AUTOMATION_TRIGGER_FUNCTION = 'dailyAutomationCheck';",
    tests: ["tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "pc-include-any-file",
    why: "includeHtml 不檢查 ui/",
    file: "src/WebApp.gs",
    find: "  if (!INCLUDE_HTML_NAME_PATTERN.test(name) || name.indexOf('..') !== -1) {",
    replace: "  if (false) {",
    tests: ["tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "pc-include-loose-re",
    why: "includeHtml 名稱規則放寬",
    file: "src/WebApp.gs",
    find: "const INCLUDE_HTML_NAME_PATTERN = /^ui\\/[A-Za-z0-9_\\-\\/]+$/;",
    replace: "const INCLUDE_HTML_NAME_PATTERN = /ui/;",
    tests: ["tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "pc-onedit-plain-obj",
    why: "onEdit 普通物件也清快取",
    file: "src/Config.gs",
    find: "    const sheet = range && typeof range.getSheet === 'function' ? range.getSheet() : null;",
    replace: "    const sheet = range ? { getName: function () { return SHEETS.CONFIG; } } : null;",
    tests: ["tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "qa-anchor-not-other",
    why: "同日兼任違反掛回錨那一格（領詩），〔請系統幫我調整〕會改走人手填的領詩",
    file: "src/SameDayExclusive.gs",
    find: "      if (c.postId === anchor.postId) return;\n      out.push({ cell: c, anchor: anchor });",
    replace: "      if (c.postId === anchor.postId) return;\n      out.push({ cell: anchor, anchor: c });",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-fsv-missing",
    why: "findStateViolations_ 拿走同日不兼任——檢查我的改動、儲存、寄出全部看不到",
    file: "src/FineTune.gs",
    find: "  if (isSameDayExclusiveActive_(rules, context.sameDayExclusivePostIds)) {\n    findSameDayExclusiveConflicts_(state,",
    replace: "  if (false && isSameDayExclusiveActive_(rules, context.sameDayExclusivePostIds)) {\n    findSameDayExclusiveConflicts_(state,",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-default-off",
    why: "同日不兼任預設變成關掉（RuleSettings 沒有行就不生效）",
    file: "src/Constants.gs",
    find: "  [RULE_IDS.SAME_DAY_EXCLUSIVE]: true,",
    replace: "  [RULE_IDS.SAME_DAY_EXCLUSIVE]: false,",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-default-soft",
    why: "同日不兼任跌做 SOFT——生成照樣排、不擋儲存",
    file: "src/Constants.gs",
    find: "  [RULE_IDS.SAME_DAY_EXCLUSIVE]: RULE_LEVELS.HARD,",
    replace: "  [RULE_IDS.SAME_DAY_EXCLUSIVE]: RULE_LEVELS.SOFT,",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-ignore-rule-off",
    why: "RuleSettings 關掉都照查（規則不可關）",
    file: "src/SameDayExclusive.gs",
    find: "    && isRuleEnabledAllowingDefault_(rules || {}, RULE_IDS.SAME_DAY_EXCLUSIVE);",
    replace: "    && true;",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-manual-only-gone",
    why: "兩格都是人手填的崗位，系統照樣換人",
    file: "src/SameDayExclusive.gs",
    find: "  return !!post && !post.autoGenerate;",
    replace: "  return false;",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-gen-no-check",
    why: "生成不查同日不兼任——當日領詩的人照樣排司事",
    file: "src/Generator.gs",
    find: "  if (isSameDayExclusiveActive_(rules, sameDayIds)) {\n    const anchorPostId",
    replace: "  if (false) {\n    const anchorPostId",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-gen-no-reserve",
    why: "鎖定格的領詩不預留——排在它前面的崗位會排到同一人",
    file: "src/Generator.gs",
    find: "      if (locked && locked.personId && !out[locked.personId]) out[locked.personId] = postId;",
    replace: "      if (false && locked && locked.personId && !out[locked.personId]) out[locked.personId] = postId;",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-staff-no-busy",
    why: "人手檢查不理已填的領詩——那個人照樣計入其他崗位人手",
    file: "src/StaffingCheck.gs",
    find: "  (fixed || []).concat(ctx.sameDayFixed || []).forEach(function (f) {",
    replace: "  [].forEach(function (f) {",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-flow-moves-kept",
    why: "補空格網絡把保留了的格調走",
    file: "src/StaffingCheck.gs",
    find: "      fixed: !!(s.freeText || (s.isManual && s.personId) || s.kept) };",
    replace: "      fixed: !!(s.freeText || (s.isManual && s.personId)) };",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-kept-counted",
    why: "狀態卡把勾了「保留我的安排」的格照計",
    file: "src/SameDayExclusive.gs",
    find: "    if (isKeptKey && isKeptKey(key)) return;",
    replace: "    if (false) return;",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-verify-missing",
    why: "核對職事表沒有同日兼任一組",
    file: "src/Verify.gs",
    find: "  if (isSameDayExclusiveActive_(context.rules || {}, context.sameDayExclusivePostIds)) {",
    replace: "  if (false) {",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-review-missing",
    why: "規則審閱表沒有同日不兼任",
    file: "src/RuleReview.gs",
    find: "  table[RULE_IDS.SAME_DAY_EXCLUSIVE] = {",
    replace: "  table['X_SAME_DAY'] = {",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qa-card-missing",
    why: "狀態卡沒有接上同日兼任",
    file: "src/ui/Script.html",
    find: "      .concat(buildSameDayNodes(d.unsaved && d.unsaved.sameDay))\n",
    replace: "",
    tests: ["tests/round90_qa_same_day.test.js"]
  },
  {
    id: "qb-show-ignored",
    why: "readPosts_ 不理 ShowInRoster——詩班變成職事表崗位（多一欄、生成、人手檢查都見到）",
    file: "src/SheetReader.gs",
    find: "    return isTrueValue_(row[COLUMNS.POSTS.ACTIVE]) && (includeGroups || isPostShownInRoster_(row));",
    replace: "    return isTrueValue_(row[COLUMNS.POSTS.ACTIVE]);",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-show-text-false",
    why: "文字 FALSE 當顯示",
    file: "src/SheetReader.gs",
    find: "  return String(v).trim().toUpperCase() !== 'FALSE';",
    replace: "  return true;",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-elig-no-groups",
    why: "崗位名單工作表不展開名單組別——詩班名單無處可填",
    file: "src/EligibilitySheetEditor.gs",
    find: "  const posts = readPostsNormalized_({ includeGroups: true }).filter(function (p) { return p.active !== false; });",
    replace: "  const posts = readPostsNormalized_().filter(function (p) { return p.active !== false; });",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-row-dup",
    why: "建立詩班名單不查已有——按兩次加兩行",
    file: "src/PostSeedChoir.gs",
    find: "  if (exists) return null;\n  let maxOrder = 0;",
    replace: "  let maxOrder = 0;",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-row-shown",
    why: "建立的詩班行 ShowInRoster 留空——詩班出現在職事表",
    file: "src/PostSeedChoir.gs",
    find: "  values[P.SHOW_IN_ROSTER] = false;",
    replace: "  values[P.SHOW_IN_ROSTER] = '';",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-default-off",
    why: "SEMI_CHOIR_SUNDAY 預設關掉",
    file: "src/Constants.gs",
    find: "  [RULE_IDS.CHOIR_SUNDAY]: true",
    replace: "  [RULE_IDS.CHOIR_SUNDAY]: false",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-default-hard",
    why: "SEMI_CHOIR_SUNDAY 變 HARD——詩班員全部被擋，找不到人就留空",
    file: "src/Constants.gs",
    find: "  [RULE_IDS.CHOIR_SUNDAY]: RULE_LEVELS.SEMI_HARD",
    replace: "  [RULE_IDS.CHOIR_SUNDAY]: RULE_LEVELS.HARD",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-role-ignored",
    why: "詩班名單的「執事」不按當日身分——卸任的人照樣當詩班員",
    file: "src/ChoirRule.gs",
    find: "  return !eligibilityRoleTokenFailure_(ctx, choirId, personId, dateStr);",
    replace: "  return true;",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-any-sunday",
    why: "每個主日都當詩班獻詩",
    file: "src/ChoirRule.gs",
    find: "  if (!choirSinging || !personId || !ctx) return false;",
    replace: "  if (!personId || !ctx) return false;",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-fsv-missing",
    why: "findStateViolations_ 不查詩班——檢查我的改動、人手填的格都不提醒",
    file: "src/FineTune.gs",
    find: "    if (isChoirSundayConflict_(context, cell.personId, !!(dateInfo[cell.serviceDate] || {}).choirSinging, cell.serviceDate,\n      choirCheckPostId_(followOf(cell), cell.personId, cell.postId))) {",
    replace: "    if (false) {",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-gen-missing",
    why: "生成不避開詩班員",
    file: "src/Generator.gs",
    find: "  if (isChoirSundayConflict_(state.context, personId, !!state.serviceDate.choirSinging, state.serviceDate.serviceDate,\n    choirCheckPostId_(follow, personId, post.postId))) {",
    replace: "  if (false) {",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-manual-fixable",
    why: "人手填的格的詩班提醒當成系統可以改",
    file: "src/SameDayExclusive.gs",
    find: "  if (!violation || (violation.ruleId !== RULE_IDS.SAME_DAY_EXCLUSIVE && violation.ruleId !== RULE_IDS.CHOIR_SUNDAY)) return false;",
    replace: "  if (!violation || violation.ruleId !== RULE_IDS.SAME_DAY_EXCLUSIVE) return false;",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-save-no-audit",
    why: "儲存詩班獻詩不寫 AuditLog",
    file: "src/WebAppChoir.gs",
    find: "    changed++;\n    writeAuditLog_({",
    replace: "    changed++;\n    if (false) writeAuditLog_({",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-save-no-column",
    why: "舊試算表沒有 ChoirSinging 欄就寫不進去",
    file: "src/WebAppChoir.gs",
    find: "  if (keys.indexOf(D.CHOIR_SINGING) === -1) {\n    const col",
    replace: "  if (false) {\n    const col",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-reset-clears",
    why: "整季重設（幹事介面）連詩班獻詩都清",
    file: "src/QuarterReset.gs",
    find: "      (plan.keepManual ? plan.keptChoirDates : plan.choirDates).push(",
    replace: "      plan.choirDates.push(",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-pack-no-list",
    why: "季前資料沒有詩班名單一行",
    file: "src/PreseasonPack.gs",
    find: "(s5.length ? s5 : ['沒有']).concat([choirLine])",
    replace: "(s5.length ? s5 : ['沒有'])",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-pack-no-sort",
    why: "季前資料合堂和詩班獻詩不按日期",
    file: "src/PreseasonPack.gs",
    find: "  s5.sort();",
    replace: "",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-ui-no-button",
    why: "開季前準備沒有〔詩班獻詩日期〕",
    file: "src/ui/ScriptZone2.html",
    find: "      button('詩班獻詩日期', () => openChoirSinging(), '')",
    replace: "      null",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-no-deeplink",
    why: "view=choir 不認得",
    file: "src/ui/Script.html",
    find: "    choir: () => openChoirSinging(),",
    replace: "",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qb-selftest-count",
    why: "自我檢查把名單組別當漏讀",
    file: "src/SelfTest.gs",
    find: "    return isTrueValue_(row[COLUMNS.POSTS.ACTIVE]) && isPostShownInRoster_(row);",
    replace: "    return isTrueValue_(row[COLUMNS.POSTS.ACTIVE]);",
    tests: ["tests/round90_qb_choir.test.js"]
  },
  {
    id: "qc-token-any",
    why: "個人連結公開函式不認 token——任何人都可以替任何人申報",
    file: "src/PersonalUnavailable.gs",
    find: "  const person = findPersonByToken_(t);\n  if (!person) throw new Error(PERSONAL_LINK_INVALID_MESSAGE);",
    replace: "  const person = findPersonByToken_(t) || { personId: 'P9701', nameTC: '' };",
    tests: ["tests/round90_qc_personal_unavailable.test.js", "tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "qc-token-disabled",
    why: "Web UI 停用時個人連結照樣可以寫",
    file: "src/PersonalUnavailable.gs",
    find: "  try {\n    assertWebAppEnabled_();\n  } catch (err) {\n    throw new Error(PERSONAL_LINK_INVALID_MESSAGE);\n  }",
    replace: "",
    tests: ["tests/round90_qc_personal_unavailable.test.js", "tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "qc-token-format",
    why: "不是字串的 token（物件）照樣拿去讀表",
    file: "src/PersonalUnavailable.gs",
    find: "  const t = typeof token === 'string' ? token.trim() : '';",
    replace: "  const t = String(token || '').trim();",
    tests: ["tests/round88_pd_public_globals.test.js"]
  },
  {
    id: "qc-no-html-strip",
    why: "原因不去掉 HTML",
    file: "src/PersonalUnavailable.gs",
    find: "    .replace(/<[^>]*>/g, '')\n    .replace(/[<>]/g, '')",
    replace: "",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-reason-no-limit",
    why: "原因沒有字數上限",
    file: "src/PersonalUnavailable.gs",
    find: "    .trim()\n    .slice(0, PERSONAL_UNAVAILABLE_REASON_MAX);",
    replace: "    .trim();",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-ahead-all",
    why: "可以申報所有未完結的季度（不限最近 N 季）",
    file: "src/PersonalUnavailable.gs",
    find: "    .slice(0, ahead)",
    replace: "",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-past-dates",
    why: "過去的日子都可以申報",
    file: "src/PersonalUnavailable.gs",
    find: "    const dates = allDates\n      .filter(function (d) { return d >= todayStr; })",
    replace: "    const dates = allDates\n      .filter(function (d) { return !!d; })",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-max-dates",
    why: "每次不限 20 個日子",
    file: "src/PersonalUnavailable.gs",
    find: "  if (wanted.length > PERSONAL_UNAVAILABLE_MAX_DATES) {",
    replace: "  if (false) {",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-rate-limit",
    why: "每人每日提交次數沒有上限",
    file: "src/PersonalUnavailable.gs",
    find: "  if (Object.keys(batchesToday).length >= PERSONAL_UNAVAILABLE_MAX_PER_DAY) {",
    replace: "  if (false) {",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-range-check",
    why: "不在允許範圍的日子都寫入",
    file: "src/PersonalUnavailable.gs",
    find: "  if (bad.length > 0) return fail(",
    replace: "  if (false) return fail(",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-dup-dates",
    why: "已申報的日子重複寫入",
    file: "src/PersonalUnavailable.gs",
    find: "  const fresh = wanted.filter(function (d) { return !allowed[d]; });",
    replace: "  const fresh = wanted.filter(function (d) { return !!d; });",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-late-flag",
    why: "截止日之後不標",
    file: "src/PersonalUnavailable.gs",
    find: "    const late = !!(q && q.deadline && now.today > q.deadline);",
    replace: "    const late = false;",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-audit-token",
    why: "AuditLog 寫了 token",
    file: "src/PersonalUnavailable.gs",
    find: "    source: 'personalSubmitUnavailable',\n    notes: '個人專屬連結申報 '",
    replace: "    source: 'personalSubmitUnavailable',\n    notes: readPeople_().map(function (r) { return r[COLUMNS.NAME_MAPPING.PERSONAL_LINK_TOKEN]; }).join() + '個人專屬連結申報 '",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-withdraw-others",
    why: "可以撤回別人的申報",
    file: "src/PersonalUnavailable.gs",
    find: "    return s.submissionId === id && s.personId === person.personId;",
    replace: "    return s.submissionId === id;",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-withdraw-accepted",
    why: "已確認的可以自己撤回",
    file: "src/PersonalUnavailable.gs",
    find: "  if (target.status === UNAVAILABLE_SUBMISSION_STATUS.ACCEPTED) {",
    replace: "  if (false) {",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-view-others",
    why: "個人頁列出別人的申報",
    file: "src/PersonalUnavailable.gs",
    find: "  const mine = readUnavailableSubmissions_(timezone).filter(function (s) { return s.personId === personId; });",
    replace: "  const mine = readUnavailableSubmissions_(timezone);",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-json-unescaped",
    why: "頁面嵌入的 JSON 不轉義 <（事奉人員的原因可以跳出 script）",
    file: "src/PersonalUnavailable.gs",
    find: "  return JSON.stringify(obj === undefined ? null : obj)\n    .replace(/</g, '\\\\u003c')",
    replace: "  return JSON.stringify(obj === undefined ? null : obj)",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-accept-source",
    why: "接受的 Unavailable 沒有標 PERSONAL_LINK",
    file: "src/PersonalUnavailable.gs",
    find: "      rec[U.SOURCE] = UNAVAILABLE_SOURCE_PERSONAL_LINK;",
    replace: "      rec[U.SOURCE] = WEBUI_AUDIT_SOURCE;",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-accept-twice",
    why: "已處理的申報再接受一次（重複建立 Unavailable）",
    file: "src/PersonalUnavailable.gs",
    find: "    if (!s || !subRows[id] || s.status !== UNAVAILABLE_SUBMISSION_STATUS.PENDING) { skipped++; return; }",
    replace: "    if (!s || !subRows[id]) { skipped++; return; }",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-reject-creates",
    why: "不接受都建立 Unavailable",
    file: "src/PersonalUnavailable.gs",
    find: "  const accept = decision === 'ACCEPT';",
    replace: "  const accept = decision === 'ACCEPT' || decision === 'REJECT';",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-notify-daily",
    why: "同一日通知幹事多過一封",
    file: "src/PersonalUnavailable.gs",
    find: "  if (lastAt && lastAt.slice(0, 10) === today) return row('SKIP', 'ALREADY_TODAY');",
    replace: "",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-notify-flag",
    why: "Config 關掉照樣通知",
    file: "src/PersonalUnavailable.gs",
    find: "  if (getConfig_(CONFIG_KEYS.PERSONAL_UNAVAILABLE_NOTIFY, true) === false) return row('SKIP', 'DISABLED');",
    replace: "",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-invite-dryrun",
    why: "DRY_RUN 照樣寄申報邀請",
    file: "src/UnavailableInvite.gs",
    find: "    if (dryRun) { simulated++; logOne(r.personId, 'DRY_RUN'); return; }",
    replace: "    if (dryRun) { simulated++; logOne(r.personId, 'DRY_RUN'); }",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-invite-everyone",
    why: "申報邀請寄給名冊上所有人（不限事奉人員表）",
    file: "src/UnavailableInvite.gs",
    find: "    if (!id || !wanted[id]) return;",
    replace: "    if (!id) return;",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-invite-no-choir",
    why: "申報邀請漏了詩班名單",
    file: "src/UnavailableInvite.gs",
    find: "    if (p.postId === choirId) return true;",
    replace: "",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-invite-no-roles",
    why: "申報邀請不展開「堂委」「執事」",
    file: "src/UnavailableInvite.gs",
    find: "    (roleContext.eligibleByPost[postId] || []).forEach(function (id) {",
    replace: "    (eligibility.byPost[postId] || []).forEach(function (id) {",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-page-no-pending",
    why: "這一季還沒有職事表 ⇒ 個人頁變中性錯誤頁（不能申報）",
    file: "src/WebAppPersonalLink.gs",
    find: "    if (!isKnownQuarterSafe_(quarterId)) return renderPersonalRosterError_();\n    data = buildPersonalRosterPendingData_(quarterId, person.nameTC);",
    replace: "    return renderPersonalRosterError_();",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-page-any-quarter",
    why: "季度不存在都打開個人頁",
    file: "src/WebAppPersonalLink.gs",
    find: "    if (!isKnownQuarterSafe_(quarterId)) return renderPersonalRosterError_();\n",
    replace: "",
    tests: ["tests/round90_qc_personal_unavailable.test.js", "tests/personal_link.test.js"]
  },
  {
    id: "qc-ui-no-subs",
    why: "〔不能服侍的日期〕沒有事奉人員申報一段",
    file: "src/ui/ScriptZone3.html",
    find: "    unavailableConfirmInlineNodes_(keyword).reverse().forEach((n) => nodes.splice(0, 0, n));",
    replace: "",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-ui-viewonly",
    why: "只可查看的使用者可以按〔不確認〕〔全部確認〕",
    file: "src/ui/ScriptZone3.html",
    find: "    const gate = (b) => (canDecide ? b : markViewOnlyBlocked_(b));",
    replace: "    const gate = (b) => b;",
    tests: ["tests/round94_ub_confirmer.test.js"]
  },
  {
    id: "qc-pack-no-line",
    why: "季前資料沒有「另有 N 項事奉人員申報待確認」",
    file: "src/PreseasonPack.gs",
    find: "    .concat(pendingInQuarter > 0 ? ['另有 ' + pendingInQuarter + ' 項事奉人員申報待確認'] : []) });",
    replace: " });",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-zone2-no-line",
    why: "「這一季還要做的」沒有事奉人員申報待確認",
    file: "src/ui/ScriptZone2.html",
    find: "    if (d && typeof d.pendingSubmissions === 'number') {",
    replace: "    if (false) {",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-anchor-ignored",
    why: "不理連結的季度，只列今日最近的兩季（邀請較後的季度時事奉人員找不到那一季）",
    file: "src/PersonalUnavailable.gs",
    find: "  const from = Math.max(0, open.map(function (q) { return q.quarterId; }).indexOf(anchor));",
    replace: "  const from = 0;",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-anchor-not-passed",
    why: "提交時不用連結的季度核對日子",
    file: "src/PersonalUnavailable.gs",
    find: "    return submitPersonalUnavailable_(person, dates, reason, typeof quarterId === 'string' ? quarterId : '', postIds);",
    replace: "    return submitPersonalUnavailable_(person, dates, reason, '', postIds);",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-page-no-quarter",
    why: "個人頁提交時沒有帶連結的季度",
    file: "src/ui/PersonalRoster.html",
    find: "        if (fnName === 'submit') runner.personalSubmitUnavailable(token, quarterId, args[0], args[1], args[2]);",
    replace: "        if (fnName === 'submit') runner.personalSubmitUnavailable(token, '', args[0], args[1], args[2]);",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "qc-ui-no-source",
    why: "生效清單沒有講明是事奉人員在個人連結申報的",
    file: "src/ui/ScriptZone3.html",
    find: "        + (r.source === 'PERSONAL_LINK' ? '　（來源：個人連結）' : ''),",
    replace: "        + '',",
    tests: ["tests/round90_qc_personal_unavailable.test.js"]
  },
  {
    id: "ra-autogen-ignored",
    why: "AutoGenerate=FALSE 的崗位不算人手填",
    file: "src/ManualPosts.gs",
    find: "  return autoGenerate === false || frequency === POST_FREQUENCY.AS_NEEDED;",
    replace: "  return frequency === POST_FREQUENCY.AS_NEEDED;",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "ra-asneeded-ignored",
    why: "AS_NEEDED（翻譯）不算人手填",
    file: "src/ManualPosts.gs",
    find: "  return autoGenerate === false || frequency === POST_FREQUENCY.AS_NEEDED;",
    replace: "  return autoGenerate === false;",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "ra-raw-row-ignored",
    why: "原始行的 AutoGenerate 讀不到（readPosts_ 的呼叫端全部變成沒有人手崗位）",
    file: "src/ManualPosts.gs",
    find: "  const autoGenerate = normalized ? post.autoGenerate : isTrueValue_(post[COLUMNS.POSTS.AUTO_GENERATE]);",
    replace: "  const autoGenerate = normalized ? post.autoGenerate : true;",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "ra-legend-no-names",
    why: "圖例「待填」那一行沒有崗位名稱",
    file: "src/RosterWriter.gs",
    find: "    manualPostNames: describeManualFillPostNames_(posts)",
    replace: "    manualPostNames: ''",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "ra-done-count-list",
    why: "完成窗格數仍然只用清單（講員／翻譯／獻花），和圖例不一致",
    file: "src/WebAppGenerate.gs",
    find: "    manualPendingCount: result.blankBreakdown ? result.blankBreakdown.manualPendingCount : sumManualFillItems_(preQuarter),",
    replace: "    manualPendingCount: sumManualFillItems_(preQuarter),",
    tests: ["tests/round91_ra_manual_posts.test.js", "tests/manual_pending_count.test.js"]
  },
  {
    id: "ra-plan-no-names",
    why: "生成確認窗沒有崗位名稱",
    file: "src/WebAppGenerate.gs",
    find: "    manualPostNames: describeManualFillPostNames_(context.posts),",
    replace: "",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "ra-done-no-names",
    why: "完成窗沒有崗位名稱",
    file: "src/WebAppGenerate.gs",
    find: "    manualPostNames: result.manualPostNames || '',",
    replace: "",
    tests: ["tests/round91_ra_manual_posts.test.js", "tests/manual_pending_count.test.js"]
  },
  {
    id: "ra-list-no-other",
    why: "「這一季還要做的」沒有領詩等其他人手崗位",
    file: "src/WebAppPreQuarter.gs",
    find: "  ]).concat((input.otherManualPosts || []).map(function (p) {",
    replace: "  ]).concat(([]).map(function (p) {",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "ra-sum-no-prefix",
    why: "退回清單加總時不計其他人手崗位",
    file: "src/WebAppGenerate.gs",
    find: ".indexOf(MANUAL_EMPTY_ITEM_PREFIX) === 0;",
    replace: ".indexOf(MANUAL_EMPTY_ITEM_PREFIX) === 99;",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "ra-rule-text-old",
    why: "規則審閱表仍寫講員、翻譯、獻花",
    file: "src/RuleReview.gs",
    find: "    text: '人手填寫的崗位不自動排',",
    replace: "    text: '講員、翻譯、獻花不由系統安排',",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "ra-rule-current-none",
    why: "規則審閱表現時設定沒有列崗位",
    file: "src/RuleReview.gs",
    find: "      return names ? ('有生效：' + names) : '有生效，但現時沒有人手填寫的崗位';",
    replace: "      return '有生效';",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "ra-ui-confirm-old",
    why: "生成確認窗寫死講員、翻譯、獻花",
    file: "src/ui/ScriptZone1.html",
    find: "        text: '・' + manualPostsPhrase(plan.manualPostNames) + '不會自動排，要你之後人手填',",
    replace: "        text: '・講員、翻譯、獻花不會自動排，要你之後人手填',",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "ra-phrase-no-names",
    why: "畫面句子不用伺服器給的名稱",
    file: "src/ui/Script.html",
    find: "    const n = String(names || (dashboardState_ && dashboardState_.manualPostNames) || '').trim();",
    replace: "    const n = '';",
    tests: ["tests/round91_ra_manual_posts.test.js"]
  },
  {
    id: "rb-staffing-no-sameday",
    why: "人手檢查說明句沒有同日不兼任",
    file: "src/ui/ScriptZone2.html",
    find: "同週不可兼任、同日不兼任、每人每季上限",
    replace: "同週不可兼任、每人每季上限",
    tests: ["tests/round91_rb_wording.test.js"]
  },
  {
    id: "rb-reset-no-choir",
    why: "整季重設說明沒有詩班獻詩",
    file: "src/ui/ScriptZone3.html",
    find: "每週標題、合堂主日、詩班獻詩會保留",
    replace: "每週標題、合堂主日會保留",
    tests: ["tests/round91_rb_wording.test.js", "tests/round85_lb_reset_keep_manual.test.js"]
  },
  {
    id: "rb-trim-noop",
    why: "不去掉結尾標點（又出現「。；」）",
    file: "src/Utils.gs",
    find: "  return String(text === null || text === undefined ? '' : text).trim().replace(/[。；，、]+$/, '');",
    replace: "  return String(text === null || text === undefined ? '' : text).trim();",
    tests: ["tests/round91_rb_wording.test.js"]
  },
  {
    id: "rb-finetune-old-join",
    why: "〔請系統幫我調整〕原因直接接「；」",
    file: "src/FineTune.gs",
    find: "      reason: joinReasonParts_([violation.reason, replacement.reason])",
    replace: "      reason: violation.reason + '；' + replacement.reason",
    tests: ["tests/round91_rb_wording.test.js"]
  },
  {
    id: "rb-note-no-trim",
    why: "建議表格註原因後再加「。」",
    file: "src/SuggestionSheet.gs",
    find: "'系統改了這一格。原因：' + trimSentenceEnd_(p.reason || RULE_REASON_UNKNOWN_TEXT)",
    replace: "'系統改了這一格。原因：' + (p.reason || RULE_REASON_UNKNOWN_TEXT)",
    tests: ["tests/round91_rb_wording.test.js"]
  },
  {
    id: "rc-always-rebuild",
    why: "儲存時照舊重建 context（多 4 秒）",
    file: "src/WebAppSaveConfirm.gs",
    find: "  if (planContext && planContext.quarterId === quarterId && Number(planContext.versionNo) === Number(baseVersionNo)) {\n    return planContext;\n  }",
    replace: "",
    tests: ["tests/round91_rc_re_save.test.js"]
  },
  {
    id: "rc-version-ignored",
    why: "版本號不同都沿用舊 context",
    file: "src/WebAppSaveConfirm.gs",
    find: "  if (planContext && planContext.quarterId === quarterId && Number(planContext.versionNo) === Number(baseVersionNo)) {",
    replace: "  if (planContext) {",
    tests: ["tests/round91_rc_re_save.test.js"]
  },
  {
    id: "rc-out-missing",
    why: "plan 沒有交出 context（儲存時重建）",
    file: "src/WebAppSaveConfirm.gs",
    find: "  if (out) out.context = context;",
    replace: "",
    tests: ["tests/round91_rc_re_save.test.js"]
  },
  {
    id: "re-mark-missing",
    why: "沒有「申報」分段",
    file: "src/WebAppSaveConfirm.gs",
    find: "  mark('檢查：申報');",
    replace: "",
    tests: ["tests/round91_rc_re_save.test.js"]
  },
  {
    id: "re-prefix-broken",
    why: "儲存那一次的分段沒有「重新」前綴（和確認前分不開）",
    file: "src/Utils.gs",
    find: "  return { mark: function (label) { if (timer) timer.mark(prefix + label); } };",
    replace: "  return { mark: function (label) { if (timer) timer.mark(label); } };",
    tests: ["tests/round91_rc_re_save.test.js"]
  },
  {
    id: "re-plan-no-timings",
    why: "確認前的檢查沒有回傳分段時間",
    file: "src/WebAppSaveConfirm.gs",
    find: "  plan.timings = timer.list();",
    replace: "",
    tests: ["tests/round91_rc_re_save.test.js"]
  },
  {
    id: "rd-save-publishes",
    why: "儲存那一步照舊即時發佈（完成窗要等十秒）",
    file: "src/WebAppSaveConfirm.gs",
    find: "  //     只改〔儲存〕這一條路；生成、接受建議、用舊版本作起點、匯入照舊即時發佈（交接列出秒數）。\n",
    replace: "  //     只改〔儲存〕這一條路；生成、接受建議、用舊版本作起點、匯入照舊即時發佈（交接列出秒數）。\n  tryPublishPublicRoster_(quarterId);\n",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-pending-false",
    why: "儲存沒有回傳 publishPending（前端不會在背景更新）",
    file: "src/WebAppSaveConfirm.gs",
    find: "    publishPending: true,",
    replace: "    publishPending: false,",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-api-no-perm",
    why: "新 api 沒有權限檢查（只可查看的人都可以發佈）",
    file: "src/WebAppSaveConfirm.gs",
    find: "  assertWebAppRequestAllowed_();\n  return withMutationLock_('更新公開連結'",
    replace: "  return withMutationLock_('更新公開連結'",
    tests: ["tests/round91_rd_publish_after_save.test.js", "tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "rd-api-no-lock",
    why: "新 api 沒有經互斥鎖",
    file: "src/WebAppSaveConfirm.gs",
    find: "  return withMutationLock_('更新公開連結', function () {",
    replace: "  return (function (n, f) { return f(); })('更新公開連結', function () {",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-api-fail-ok",
    why: "發佈失敗都回 ok:true（前端寫已經更新）",
    file: "src/WebAppSaveConfirm.gs",
    find: "  return { ok: !publish.failed, skipped",
    replace: "  return { ok: true, skipped",
    tests: ["tests/round91_rd_publish_after_save.test.js", "tests/save_and_confirm_execute.test.js"]
  },
  {
    id: "rd-ui-no-pending-line",
    why: "完成窗沒有「公開連結更新中……」",
    file: "src/ui/ScriptZone1.html",
    find: "      text: result.publishPending ? '公開連結更新中……' :",
    replace: "      text: result.publishPending ? '' :",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-ui-no-background",
    why: "完成窗出現之後沒有在背景更新",
    file: "src/ui/ScriptZone1.html",
    find: "    if (result.publishPending) startPublishAfterSave(currentQuarterId, publishLine);",
    replace: "",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-ui-success-text",
    why: "成功沒有寫第 N 版",
    file: "src/ui/ScriptZone1.html",
    find: "'公開連結已經更新（第 ' + res.versionNo + ' 版）。'",
    replace: "'公開連結已經更新。'",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-ui-fail-no-button",
    why: "失敗沒有〔立即重新發佈〕",
    file: "src/ui/ScriptZone1.html",
    find: "      line.appendChild(button('立即重新發佈', () => republishPublicLinkNow(), 'secondary'));",
    replace: "",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-ui-close-modal",
    why: "更新完成時把完成窗關掉",
    file: "src/ui/ScriptZone1.html",
    find: "    try { await loadDashboard({ keepModal: true }); } catch (err) {",
    replace: "    try { await loadDashboard(); } catch (err) {",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-ui-inflight-stays",
    why: "更新完成後狀態卡一直寫「更新中」",
    file: "src/ui/ScriptZone1.html",
    find: "    publishInFlight_ = false;\n    if (!failure) {",
    replace: "    if (!failure) {",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-card-stale-warn",
    why: "更新中狀態卡照舊寫「公開連結未更新」",
    file: "src/ui/Script.html",
    find: "    if (pl.stale && publishInFlight_) {",
    replace: "    if (pl.stale && false) {",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-guard-sendstage",
    why: "選單直接叫 sendStage_ 可以寄出過期連結",
    file: "src/Mailer.gs",
    find: "  if (publicLinkEnsured !== true) ensurePublicLinkFreshBeforeSend_(quarterId);\n",
    replace: "",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-guard-resend",
    why: "重寄可以寄出過期連結",
    file: "src/ResendFlow.gs",
    find: "  if (publicLinkEnsured !== true) ensurePublicLinkFreshBeforeSend_(quarterId);",
    replace: "",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "rd-guard-makeup",
    why: "補寄可以寄出過期連結",
    file: "src/MakeupSend.gs",
    find: "  ensurePublicLinkFreshBeforeSend_(plan.quarterId);\n",
    replace: "",
    tests: ["tests/round91_rd_publish_after_save.test.js", "tests/makeup_pdf_gap.test.js"]
  },
  {
    id: "rd-step2-trust",
    why: "步驟 2 傳 publicLinkEnsured=true 但自己沒有確保",
    file: "src/FiveStageCore.gs",
    find: "  const fresh = ensurePublicLinkFreshBeforeSend_(quarterId);\n  // 第九十一輪批次 RD 組：上一行已經確保最新",
    replace: "  const fresh = { republished: false, freshness: {} };\n  // 第九十一輪批次 RD 組：上一行已經確保最新",
    tests: ["tests/round91_rd_publish_after_save.test.js"]
  },
  {
    id: "sa-confirm-old-text",
    why: "儲存確認窗又寫「重新發佈公開連結」是儲存時做的事",
    file: "src/ui/ScriptZone1.html",
    find: "    willDo.push('儲存完成後，公開連結會在背景自動更新（連結地址不變）');",
    replace: "    willDo.push('重新發佈公開連結（連結地址不變）');",
    tests: ["tests/round92_sa_save_wording.test.js"]
  },
  {
    id: "sa-busy-step-back",
    why: "儲存等候牌又有「重新發佈公開連結」",
    file: "src/ui/ScriptZone1.html",
    find: "    '建立新一版並寫入紀錄'\n  ];",
    replace: "    '建立新一版並寫入紀錄',\n    '重新發佈公開連結'\n  ];",
    tests: ["tests/round92_sa_save_wording.test.js"]
  },
  {
    id: "sb-old-message",
    why: "詩班獻詩儲存訊息變回「已儲存 N 週的詩班獻詩設定」",
    file: "src/WebAppChoir.gs",
    find: "    message: '已更新 ' + changed + ' 週的設定。'",
    replace: "    message: '已儲存 ' + changed + ' 週的詩班獻詩設定。'",
    tests: ["tests/round92_sb_choir_message.test.js"]
  },
  {
    id: "sb-total-from-changed",
    why: "「共有 M 週」用這次改動的週數，不讀工作表",
    file: "src/WebAppChoir.gs",
    find: "    if (String(row[qCol] || '').trim() === quarterId && isTrueValue_(row[col - 1])) total++;",
    replace: "    total = changed;",
    tests: ["tests/round92_sb_choir_message.test.js"]
  },
  {
    id: "sb-zero-text",
    why: "全部取消仍然寫「共有 0 週」",
    file: "src/WebAppChoir.gs",
    find: "'現時這一季沒有詩班獻詩的主日。'",
    replace: "'現時這一季共有 ' + total + ' 週詩班獻詩。'",
    tests: ["tests/round92_sb_choir_message.test.js"]
  },
  {
    id: "sc-old-zone-name",
    why: "錯誤訊息又叫人去「進階功能」",
    file: "src/Mailer.gs",
    find: "去「進階與診斷 ▸ 重新發佈公開連結」發佈一次",
    replace: "去「進階功能 ▸ 重新發佈公開連結」發佈一次",
    tests: ["tests/round92_sc_guidance_targets.test.js"]
  },
  {
    id: "sc-wrong-row-name",
    why: "指引的行名寫錯（畫面沒有這一行）",
    file: "src/WebAppSaveConfirm.gs",
    find: "進階與診斷 ▸ 系統出問題時怎樣做」找到最新版，核對第 ' + targetVersionNo",
    replace: "進階與診斷 ▸ 系統出問題時怎樣辦」找到最新版，核對第 ' + targetVersionNo",
    tests: ["tests/round92_sc_guidance_targets.test.js", "tests/save_confirm_requests_applied.test.js"]
  },
  {
    id: "sc-ghost-row",
    why: "指引又叫人去畫面上沒有的「檢查各版本派工紀錄」",
    file: "src/WebAppRollback.gs",
    find: "去「進階與診斷 ▸ 系統出問題時怎樣做」，看公開連結",
    replace: "去「進階與診斷 ▸ 檢查各版本派工紀錄」，看公開連結",
    tests: ["tests/round92_sc_guidance_targets.test.js"]
  },
  {
    id: "sc-manual-generate",
    why: "指引又叫人去「進階功能 ▸ 手動生成初稿」",
    file: "src/WebAppSaveConfirm.gs",
    find: "'或者在主畫面「第 1 步：生成下一季職事表」自己生成一次'",
    replace: "'或者去「進階與診斷 ▸ 手動生成初稿」自己生成一次'",
    tests: ["tests/round92_sc_guidance_targets.test.js"]
  },
  {
    id: "sc-generate-old-hint",
    why: "已有版本的生成提示又寫「請去進階功能」",
    file: "src/WebAppGenerate.gs",
    find: "'如果你真的想整份重新排過：' + REDO_QUARTER_HINT_TEXT",
    replace: "'如果你真的想整份重新排過，請去「進階功能」'",
    tests: ["tests/round92_sc_guidance_targets.test.js"]
  },
  // ── 第九十三輪批次 ────────────────────────────────────────────
  {
    id: "ta-gate-no-redirect",
    why: "閘門不套用轉寄（所有信都寄給本人）",
    file: "src/MailRedirect.gs",
    find: "  const target = bypass ? '' : readMailRedirectTarget_();",
    replace: "  const target = '';",
    tests: ["tests/round93_ta_mail_gate.test.js"]
  },
  {
    id: "ta-bypass-blank",
    why: "理由只是空白也可以繞過轉寄",
    file: "src/MailRedirect.gs",
    find: "  const bypass = String(mail.bypassRedirectReason || '').trim();",
    replace: "  const bypass = mail.bypassRedirectReason ? 'x' : '';",
    tests: ["tests/round93_ta_mail_gate.test.js"]
  },
  {
    id: "ta-paper-bypass",
    why: "紙本包繞過轉寄",
    file: "src/PaperPack.gs",
    find: "      displayName: '操作者自己（紙本包）',",
    replace: "      displayName: '操作者自己（紙本包）', bypassRedirectReason: '偷懶',",
    tests: ["tests/round93_ta_mail_gate.test.js"]
  },
  {
    id: "ta-stray-mailapp",
    why: "新的寄信入口不經閘門",
    file: "src/Utils.gs",
    find: "function log_(level, message) {",
    replace: "function log_(level, message) {\n  if (message === '__x') MailApp.sendEmail('a@example.invalid', 'x', 'y');",
    tests: ["tests/round93_ta_mail_gate.test.js", "tests/mail_redirect.test.js"]
  },
  {
    id: "tb-no-recipient-check",
    why: "範本樣本不驗收件人",
    file: "src/TemplateSamples.gs",
    find: "  const to = assertTemplateSampleRecipientAllowed_(toEmail);",
    replace: "  const to = String(toEmail || '').trim();",
    tests: ["tests/round93_tb_template_samples.test.js"]
  },
  {
    id: "tb-redirect-applies",
    why: "範本樣本被轉寄（收件人變成轉寄名單）",
    file: "src/TemplateSamples.gs",
    find: "      bypassRedirectReason: TEMPLATE_SAMPLE_BYPASS_REASON",
    replace: "      bypassRedirectReason: ''",
    tests: ["tests/round93_tb_template_samples.test.js"]
  },
  {
    id: "tb-dryrun-blocks",
    why: "DRY_RUN 為 TRUE 時不寄樣本",
    file: "src/TemplateSamples.gs",
    find: "  assertNotPreviewMode_('sendTemplateSamples_');",
    replace: "  assertNotPreviewMode_('sendTemplateSamples_');\n  if (getConfig_(CONFIG_KEYS.DRY_RUN, true) !== false) throw new Error('DRY_RUN');",
    tests: ["tests/round93_tb_template_samples.test.js"]
  },
  {
    id: "tb-no-box",
    why: "灰框沒有「這是範本樣本，不是正式通知」",
    file: "src/TemplateSamples.gs",
    find: "  const text = '這是範本樣本，不是正式通知。範本：'",
    replace: "  const text = '範本：'",
    tests: ["tests/round93_tb_template_samples.test.js"]
  },
  {
    id: "tb-missing-kind",
    why: "少了一種幹事通知（生成完成）",
    file: "src/TemplateSamples.gs",
    find: "{ name: '幹事通知：生成完成',",
    replace: "{ name: '幹事通知：完成',",
    tests: ["tests/round93_tb_template_samples.test.js"]
  },
  {
    id: "tb-no-audit",
    why: "沒有 AuditLog 紀錄",
    file: "src/TemplateSamples.gs",
    find: "const TEMPLATE_SAMPLES_AUDIT_ACTION = 'TEMPLATE_SAMPLES_SENT';",
    replace: "const TEMPLATE_SAMPLES_AUDIT_ACTION = 'SOMETHING_ELSE';",
    tests: ["tests/round93_tb_template_samples.test.js"]
  },
  {
    id: "tb-no-menu",
    why: "試算表選單沒有範本樣本",
    file: "src/Menu.gs",
    find: "        .addItem('寄出電郵範本樣本', 'runSendTemplateSamples_')",
    replace: "",
    tests: ["tests/round93_tb_template_samples.test.js"]
  },
  {
    id: "tc-len-check",
    why: "3 個字的名也做「去掉第一個字」",
    file: "src/HwcasSync.gs",
    find: "  if (/^[一-鿿]{4}$/.test(name)) {",
    replace: "  if (/^[一-鿿]{3,4}$/.test(name)) {",
    tests: ["tests/round93_tc_surname_dropped.test.js"]
  },
  {
    id: "tc-multi-ok",
    why: "去掉第一個字配到兩個人也算",
    file: "src/HwcasSync.gs",
    find: "    if (found.length === 1) {",
    replace: "    if (found.length >= 1) {",
    tests: ["tests/round93_tc_surname_dropped.test.js"]
  },
  {
    id: "tc-can-apply",
    why: "候選可以直接套用",
    file: "src/WebAppHwcas.gs",
    find: "  const matchedOk = d.matchType === HWCAS_MATCH.EXACT || d.matchType === HWCAS_MATCH.ALIAS;",
    replace: "  const matchedOk = d.matchType === HWCAS_MATCH.EXACT || d.matchType === HWCAS_MATCH.ALIAS || d.matchType === HWCAS_MATCH.SURNAME_DROPPED;",
    tests: ["tests/round93_tc_surname_dropped.test.js"]
  },
  {
    id: "tc-exact-loses",
    why: "別的欄完全相同也被候選類干擾",
    file: "src/HwcasSync.gs",
    find: "  if (hits.some(function (h) { return h.matchType !== HWCAS_MATCH.SURNAME_DROPPED; })) {",
    replace: "  if (false) {",
    tests: ["tests/round93_tc_surname_dropped.test.js"]
  },
  {
    id: "tc-ui-note",
    why: "候選行沒有說明句",
    file: "src/ui/ScriptZone3.html",
    find: "      + (c.matchType === 'SURNAME_DROPPED' ? '　⚠ 候選：出席系統的名字去掉第一個字後相同（例如夫姓），請確認是同一位' : '')",
    replace: "",
    tests: ["tests/round93_tc_surname_dropped.test.js"]
  },
  {
    id: "td-old-button",
    why: "按鈕名稱變回〔寄出申報邀請〕",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/ui/ScriptZone2.html",
    find: "  const UNAVAILABLE_LINK_BUTTON_LABEL = '寄出／匯出申報不能服侍日子連結';",
    replace: "  const UNAVAILABLE_LINK_BUTTON_LABEL = '寄出申報邀請';",
    tests: ["tests/round93_td_invite_rename.test.js"]
  },
  {
    id: "td-no-hint",
    why: "預覽窗沒有指去範本樣本",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/ui/ScriptZone5.html",
    find: "        para('想先看看事奉人員會見到甚麼，可以用「進階與診斷 ▸ 預覽電郵範本」。', 'muted'),",
    replace: "        para('', 'muted'),",
    tests: ["tests/round93_td_invite_rename.test.js"]
  },
  {
    id: "te-uid-differs",
    why: "取消事件 UID 和原事件不同",
    file: "src/IcsExport.gs",
    find: "    lines.push('UID:' + buildIcsUid_(opts.quarterId, opts.personId, c.serviceDate, c.postId, c.slotIndex));",
    replace: "    lines.push('UID:' + buildIcsUid_(opts.quarterId, opts.personId, c.serviceDate, c.postId, c.slotIndex) + '-c');",
    tests: ["tests/round93_te_ics_cancel.test.js"]
  },
  {
    id: "te-no-cancel-status",
    why: "取消事件沒有 STATUS:CANCELLED",
    file: "src/IcsExport.gs",
    find: "    lines.push('STATUS:CANCELLED');",
    replace: "",
    tests: ["tests/round93_te_ics_cancel.test.js"]
  },
  {
    id: "te-method-request",
    why: "日曆改成 METHOD:REQUEST",
    file: "src/IcsExport.gs",
    find: "  lines.push('METHOD:PUBLISH');",
    replace: "  lines.push('METHOD:REQUEST');",
    tests: ["tests/round93_te_ics_cancel.test.js", "tests/ics_calendar.test.js"]
  },
  {
    id: "te-no-attach-cancel",
    why: "沒有崗位但有取消事件的人不附日曆檔",
    file: "src/IcsExport.gs",
    find: "personAssignments.length === 0) && cancelled.length === 0) return null;",
    replace: "personAssignments.length === 0)) return null;",
    tests: ["tests/round93_te_ics_cancel.test.js", "tests/ics_calendar.test.js"]
  },
  {
    id: "te-first-send-cancel",
    why: "第一次寄（OFFICIAL）也加取消事件",
    file: "src/IcsExport.gs",
    find: "  if (context.stage !== MAIL_STAGES.RESEND || !personId) return [];",
    replace: "  if (!personId) return [];",
    tests: ["tests/round93_te_ics_cancel.test.js"]
  },
  {
    id: "te-dryrun-counts",
    why: "DRY_RUN 也算「收到」",
    file: "src/IcsExport.gs",
    find: "    if (String(row[C.STATUS] || '').trim().toUpperCase() !== MAIL_STATUS.SENT) return;",
    replace: "",
    tests: ["tests/round93_te_ics_cancel.test.js"]
  },
  {
    id: "te-notice2-always",
    why: "沒有取消事件也寫「已取消」那一句",
    file: "src/Mailer.gs",
    find: "  const hasCancelled = !!(icsAttachment && icsAttachment.cancelledCount > 0);",
    replace: "  const hasCancelled = !!icsAttachment;",
    tests: ["tests/round93_te_ics_cancel.test.js"]
  },
  {
    id: "te-no-version-line",
    why: "VEVENT DESCRIPTION 沒有「第 N 版，以最新一封信為準」",
    file: "src/IcsExport.gs",
    find: "  if (versionNo !== undefined && versionNo !== null) lines.push('（第 ' + versionNo + ' 版，以最新一封信為準）');",
    replace: "",
    tests: ["tests/round93_te_ics_cancel.test.js"]
  },
  {
    id: "te-seq-zero",
    why: "取消事件 SEQUENCE 不比原事件大",
    file: "src/IcsExport.gs",
    find: "    lines.push('SEQUENCE:' + Math.max(0, Number(opts.versionNo) || 0));\n    lines.push('DTSTAMP:' + opts.dtstampUtc);\n    lines.push('DTSTART;TZID=Pacific/Auckland:' + cStart);",
    replace: "    lines.push('SEQUENCE:0');\n    lines.push('DTSTAMP:' + opts.dtstampUtc);\n    lines.push('DTSTART;TZID=Pacific/Auckland:' + cStart);",
    tests: ["tests/round93_te_ics_cancel.test.js"]
  },
  {
    id: "tf-no-phases",
    why: "伺服器沒有分段時間",
    file: "src/WebAppDashboard.gs",
    // 第一百一十七輪批次 YB 組：狀態卡分兩部分之後 find 過期，對準新位置
    find: "    timings: Object.assign({\n      phases: timer.list()\n    }, fineTuneStatsSince_(ft0), {",
    replace: "    timings: Object.assign({\n      phases: []\n    }, fineTuneStatsSince_(ft0), {",
    tests: ["tests/round93_tf_load_timings.test.js"]
  },
  {
    id: "tf-always-show",
    why: "Config 關掉也顯示載入時間",
    file: "src/WebAppDashboard.gs",
    find: "    showLoadTimings: getConfig_(CONFIG_KEYS.WEBAPP_SHOW_LOAD_TIMINGS, true) !== false,",
    replace: "    showLoadTimings: true,",
    tests: ["tests/round93_tf_load_timings.test.js"]
  },
  {
    id: "tf-ui-ignores-off",
    why: "前端不理 showLoadTimings=false",
    file: "src/ui/Script.html",
    find: "      const show = !(dashboardState_ && dashboardState_.showLoadTimings === false);",
    replace: "      const show = true;",
    tests: ["tests/round93_tf_load_timings.test.js"]
  },
  {
    id: "tf-ctx-no-count",
    why: "fine-tune context 次數不計",
    file: "src/FineTune.gs",
    find: "    FINE_TUNE_CONTEXT_STATS_.count++;",
    replace: "",
    tests: ["tests/round93_tf_load_timings.test.js"]
  },
  // ── 第九十四輪批次 UA–UD ──
  {
    id: "ua-posts-list-manual",
    why: "崗位清單包括人手填的崗位",
    file: "src/PersonalUnavailable.gs",
    find: "    return p.autoGenerate === true || sameDay.indexOf(p.postId) !== -1;",
    replace: "    return true;",
    tests: ["tests/round94_ua_personal_posts.test.js"]
  },
  {
    id: "ua-posts-no-role-check",
    why: "不按第一個主日的身分展開",
    file: "src/PersonalUnavailable.gs",
    find: "    return !eligibilityRoleTokenFailure_(ctx.ruleCtx, p.postId, personId, firstSunday);",
    replace: "    return true;",
    tests: ["tests/round94_ua_personal_posts.test.js"]
  },
  {
    id: "ua-no-subset-check",
    why: "崗位不是這個人這一季的也收",
    file: "src/PersonalUnavailable.gs",
    find: "    if (wantedPosts.some(function (id) { return okPosts.indexOf(id) === -1; })) {",
    replace: "    if (false) {",
    tests: ["tests/round94_ua_personal_posts.test.js"]
  },
  {
    id: "ua-cross-quarter",
    why: "只限崗位而日子跨兩季照收",
    file: "src/PersonalUnavailable.gs",
    find: "    if (Object.keys(qIds).length !== 1) return fail(",
    replace: "    if (false) return fail(",
    tests: ["tests/round94_ua_personal_posts.test.js"]
  },
  {
    id: "ua-postids-not-written",
    why: "提交不寫 PostIDs",
    file: "src/PersonalUnavailable.gs",
    find: "    rec[S.POST_IDS] = wantedPosts.join(',');",
    replace: "    rec[S.POST_IDS] = '';",
    tests: ["tests/round94_ua_personal_posts.test.js"]
  },
  {
    id: "ua-accept-all-posts",
    why: "確認後 Unavailable 一律全部崗位",
    file: "src/PersonalUnavailable.gs",
    find: "      rec[U.APPLIES_TO] = s.postIds.length > 0 ? 'POSTS' : UNAVAILABLE_VALUES.APPLIES_TO_ALL;",
    replace: "      rec[U.APPLIES_TO] = UNAVAILABLE_VALUES.APPLIES_TO_ALL;",
    tests: ["tests/round94_ua_personal_posts.test.js"]
  },
  {
    id: "ua-ui-submit-no-post",
    why: "沒有選崗位也可以按〔提交〕",
    file: "src/ui/PersonalRoster.html",
    find: "          if (onlyPosts() && selectedPosts().length === 0) {",
    replace: "          if (false) {",
    tests: ["tests/round94_ua_personal_posts.test.js"]
  },
  {
    id: "ub-confirmer-role",
    why: "確認者名單不給角色",
    file: "src/WebApp.gs",
    find: "  else if (email && confirmers.indexOf(email) !== -1) role = WEBAPP_ROLE.CONFIRMER;",
    replace: "",
    tests: ["tests/round94_ub_confirmer.test.js"]
  },
  {
    id: "ub-confirmer-all-apis",
    why: "確認者可以呼叫任何 api",
    file: "src/WebApp.gs",
    find: "  if (role === WEBAPP_ROLE.CONFIRMER) {",
    replace: "  if (role === WEBAPP_ROLE.CONFIRMER) { return role;",
    tests: ["tests/round94_ub_confirmer.test.js"]
  },
  {
    id: "ub-viewer-decide",
    why: "只可查看但不是確認者也可以決定",
    file: "src/WebApp.gs",
    find: "UNAVAILABLE_CONFIRMER_APIS.indexOf(readOnlyApiName) !== -1 && isUnavailableConfirmerCaller_()) return role;",
    replace: "UNAVAILABLE_CONFIRMER_APIS.indexOf(readOnlyApiName) !== -1) return role;",
    tests: ["tests/round94_ub_confirmer.test.js"]
  },
  {
    id: "ub-no-can-confirm",
    why: "apiGetMyPermission 不回 canConfirm",
    file: "src/WebApp.gs",
    find: "canConfirm: isUnavailableConfirmerCaller_() };",
    replace: "canConfirm: false };",
    tests: ["tests/round94_ub_confirmer.test.js"]
  },
  {
    id: "ub-history-no-cap",
    why: "已處理不限 50 項",
    file: "src/PersonalUnavailable.gs",
    find: "    .slice(0, 50)\n",
    replace: "\n",
    tests: ["tests/round94_ub_confirmer.test.js"]
  },
  {
    id: "ub-boot-full-ui",
    why: "只是確認者照樣載入整個介面",
    file: "src/ui/ScriptBoot.html",
    find: "    if (myRole_ === 'CONFIRMER') { await renderConfirmerOnly_(); return; }",
    replace: "",
    tests: ["tests/round94_ub_confirmer.test.js"]
  },
  {
    id: "ub-ui-viewer-blocked",
    why: "只可查看＋確認者送不到決定",
    file: "src/ui/Script.html",
    find: "    if (viewOnly_ && !(myCanConfirm_ && UNAVAILABLE_CONFIRMER_CALLS.indexOf(fnName) !== -1)) {",
    replace: "    if (viewOnly_) {",
    tests: ["tests/round94_ub_confirmer.test.js"]
  },
  {
    id: "uc-no-confirmers",
    why: "新申報通知不寄確認者",
    file: "src/PersonalUnavailable.gs",
    find: "  add(getConfig_(CONFIG_KEYS.UNAVAILABLE_CONFIRMER_EMAILS, []));",
    replace: "",
    tests: ["tests/round94_uc_ud_notify_autoconfirm.test.js"]
  },
  {
    id: "uc-no-dedupe",
    why: "收件人不去重",
    file: "src/PersonalUnavailable.gs",
    find: "      if (v && !seen[v.toLowerCase()]) { seen[v.toLowerCase()] = true; out.push(v); }",
    replace: "      if (v) { out.push(v); }",
    tests: ["tests/round94_uc_ud_notify_autoconfirm.test.js"]
  },
  {
    id: "uc-no-deep-link",
    why: "通知沒有確認畫面的深連結",
    file: "src/PersonalUnavailable.gs",
    find: "  return base + (base.indexOf('?') === -1 ? '?' : '&') + 'view=unavailable-confirm'",
    replace: "  return base + (base.indexOf('?') === -1 ? '?' : '&') + 'view='",
    tests: ["tests/round94_uc_ud_notify_autoconfirm.test.js"]
  },
  {
    id: "uc-no-email-silent",
    why: "沒有電郵不記 AuditLog",
    file: "src/PersonalUnavailable.gs",
    find: "    if (!email) { out.noEmail++; audit('NO_EMAIL', '沒有電郵，沒有通知：' + summary); return; }",
    replace: "    if (!email) { out.noEmail++; return; }",
    tests: ["tests/round94_uc_ud_notify_autoconfirm.test.js"]
  },
  {
    id: "ud-gen-no-autoconfirm",
    why: "生成前沒有自動確認",
    file: "src/WebAppGenerate.gs",
    find: "    autoConfirm = autoConfirmPendingSubmissionsForQuarter_(quarterId, UNAVAILABLE_AUTO_CONFIRM_BY.GENERATE);",
    replace: "    autoConfirm = { confirmed: 0, message: '' };",
    tests: ["tests/round94_uc_ud_notify_autoconfirm.test.js"]
  },
  {
    id: "ud-gen-swallow-error",
    why: "自動確認失敗照樣生成",
    file: "src/WebAppGenerate.gs",
    find: "  } catch (err) {\n    return { ok: false, versionCreated: false, message: err.message };\n  }\n\n  let result;",
    replace: "  } catch (err) {\n    autoConfirm = { confirmed: 0, message: '' };\n  }\n\n  let result;",
    tests: ["tests/round94_uc_ud_notify_autoconfirm.test.js"]
  },
  {
    id: "ud-sug-no-autoconfirm",
    why: "調整前沒有自動確認",
    file: "src/SuggestionSheet.gs",
    find: "  autoConfirmPendingSubmissionsForQuarter_(quarterId, UNAVAILABLE_AUTO_CONFIRM_BY.SUGGEST);",
    replace: "",
    tests: ["tests/round94_uc_ud_notify_autoconfirm.test.js"]
  },
  {
    id: "ud-trigger-no-confirm",
    why: "每日自動生成沒有先確認",
    file: "src/Trigger.gs",
    find: "          autoConfirmPendingSubmissionsForQuarter_(quarterId, UNAVAILABLE_AUTO_CONFIRM_BY.GENERATE);",
    replace: "",
    tests: ["tests/round94_uc_ud_notify_autoconfirm.test.js"]
  },
  {
    id: "ud-range-whole-sheet",
    why: "自動確認連下一季也確認",
    file: "src/PersonalUnavailable.gs",
    find: "      return s.status === UNAVAILABLE_SUBMISSION_STATUS.PENDING && s.serviceDate >= range.start && s.serviceDate <= range.end;",
    replace: "      return s.status === UNAVAILABLE_SUBMISSION_STATUS.PENDING;",
    tests: ["tests/round94_uc_ud_notify_autoconfirm.test.js"]
  },
  {
    id: "ud-gen-window-no-line",
    why: "生成確認窗沒有待確認那一句",
    file: "src/ui/ScriptZone1.html",
    find: "      facts.appendChild(make('div', { text: plan.pendingAutoConfirmText, className: 'warn-head' }));",
    replace: "",
    tests: ["tests/round94_uc_ud_notify_autoconfirm.test.js"]
  },
  {
    id: "va-no-memo-begin",
    why: "狀態卡載入沒有開 context 記憶（建 4 次）",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/WebAppDashboard.gs",
    find: "  beginRequestContextMemo_();\n  try {\n    // 第一百零一輪批次 ZD-4：只可查看的人 ⇒ 不送任何主試算表網址\n    return viewerSafeState_(role, buildDashboardState_(quarterId));",
    replace: "  try {\n    // 第一百零一輪批次 ZD-4：只可查看的人 ⇒ 不送任何主試算表網址\n    return viewerSafeState_(role, buildDashboardState_(quarterId));",
    tests: ["tests/round95_va_context_memo.test.js"]
  },
  {
    id: "va-memo-not-closed",
    why: "狀態卡載入完不關 context 記憶（跨請求）",
    file: "src/WebAppDashboard.gs",
    // 第一百一十七輪批次 YB 組：狀態卡分兩部分之後 find 過期，對準新位置
    find: "    return viewerSafeState_(role, buildDashboardState_(quarterId));\n  } finally {\n    endRequestContextMemo_();\n    endSheetReadMemo_();",
    replace: "    return viewerSafeState_(role, buildDashboardState_(quarterId));\n  } finally {\n    endSheetReadMemo_();",
    tests: ["tests/round95_va_context_memo.test.js"]
  },
  {
    id: "va-memo-no-clone",
    why: "記憶的 context 直接交出（呼叫者改動會影響下一個）",
    file: "src/FineTune.gs",
    find: "    const copy = deepCloneMemoValue_(hit.context);",
    replace: "    const copy = hit.context;",
    tests: ["tests/round95_va_context_memo.test.js"]
  },
  {
    id: "va-skipgrid-keeps-grid",
    why: "skipGrid 的呼叫者拿到有 grid 的 context",
    file: "src/FineTune.gs",
    find: "      copy.gridValues = {};\n      copy.gridTypeValues = {};\n",
    replace: "",
    tests: ["tests/round95_va_context_memo.test.js"]
  },
  {
    id: "va-full-from-skipgrid",
    why: "先建 skipGrid、再要整份時交出沒有 grid 的",
    file: "src/FineTune.gs",
    find: "  if (hit && (skipGrid || !hit.skipGrid)) {",
    replace: "  if (hit) {",
    tests: ["tests/round95_va_context_memo.test.js"]
  },
  {
    id: "va-grid-range-no-memo",
    why: "職事表工作表範圍每次都重讀",
    file: "src/SheetReader.gs",
    find: "  if (!memo) return info.sheet.getRange(row, col, numRows, numCols).getValues();",
    replace: "  if (true) return info.sheet.getRange(row, col, numRows, numCols).getValues();",
    tests: ["tests/round95_va_context_memo.test.js"]
  },
  {
    id: "va-grid-range-no-copy",
    why: "記憶的範圍值直接交出（不是新陣列）",
    file: "src/SheetReader.gs",
    find: "  return values.map(function (r) { return r.slice(); });\n}",
    replace: "  return values;\n}",
    tests: ["tests/round95_va_context_memo.test.js"]
  },
  {
    id: "va-staffing-no-memo",
    why: "人手檢查不用已讀到的資料（再建一次）",
    file: "src/StaffingCheck.gs",
    find: "const shared = readMemoQuarterContextParts_(quarterId, timezone) || readStaffingSharedParts_(quarterId, timezone);",
    replace: "const shared = readStaffingSharedParts_(quarterId, timezone);",
    tests: ["tests/round95_va_context_memo.test.js"]
  },
  {
    id: "va-parts-wrong-tz",
    why: "時區不同也用記憶的部分",
    file: "src/SheetReader.gs",
    find: "  if (ctx.timezone !== timezone) return null;\n",
    replace: "",
    tests: ["tests/round95_va_context_memo.test.js"]
  },
  {
    id: "vb-load-force",
    why: "打開時同步仍然 force",
    file: "src/ui/ScriptZone3.html",
    // 第一百一十五輪批次 WC 組：外面多了 withLoadTimeout_
    find: "withLoadTimeout_(callServerMutating('apiSyncPeopleFromHwcas', {}), 'apiSyncPeopleFromHwcas').then((r) => {",
    replace: "withLoadTimeout_(callServerMutating('apiSyncPeopleFromHwcas', { force: true }), 'apiSyncPeopleFromHwcas').then((r) => {",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vb-reload-always",
    why: "同步沒有更新任何人也重新載入",
    file: "src/ui/ScriptZone3.html",
    find: "      if (!(r.updated > 0)) {\n        patchHwcasSyncLine_(r.dashboardSync);\n        return;\n      }\n",
    replace: "",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vb-mainflow-not-reset",
    why: "電郵有改也不重讀主流程資料",
    file: "src/ui/ScriptZone3.html",
    find: "      if (r.emailChanged > 0) resetMainFlowState();\n",
    replace: "",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vb-no-syncing-text",
    why: "同步中頁頂沒有「正在同步出席系統」",
    file: "src/ui/ScriptZone3.html",
    find: "    showHwcasSyncing_(true);\n",
    replace: "",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vb-busy-text-generic",
    why: "同步中被鎖拒絕仍然寫「另一個動作仍在進行」",
    file: "src/MutationLock.gs",
    find: "    if (typeof isHwcasSyncRunning_ === 'function' && isHwcasSyncRunning_()) {",
    replace: "    if (false) {",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vb-marker-not-cleared",
    why: "同步完成後不清記號",
    file: "src/WebAppHwcas.gs",
    find: "    markHwcasSyncRunning_(false);\n",
    replace: "",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vb-no-dashboard-sync",
    why: "同步不回傳狀態卡那一行",
    file: "src/WebAppHwcas.gs",
    find: "    r.dashboardSync = describeHwcasSyncForDashboard_();\n",
    replace: "",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vb-preseason-no-sync",
    why: "寄出季前資料之前不同步",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/PreseasonPack.gs",
    find: "    syncPeopleFromHwcasBeforeSend_();\n    // 第一百零一輪批次 ZE-1：勾選由 sendPreseasonPack_() 解析",
    replace: "    // 第一百零一輪批次 ZE-1：勾選由 sendPreseasonPack_() 解析",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vb-invite-no-sync",
    why: "邀請事奉人員申報之前不同步",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/UnavailableInvite.gs",
    find: "    syncPeopleFromHwcasBeforeSend_();\n    // 第一百零一輪批次 ZE-2：舊入口不傳收件人",
    replace: "    // 第一百零一輪批次 ZE-2：舊入口不傳收件人",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vb-hints-no-sync",
    why: "名單檢查開始時不同步",
    file: "src/ui/ScriptZone2.html",
    find: "        try { await callServerMutating('apiSyncPeopleFromHwcas', {}); } catch (err) { /* 見上 */ }\n",
    replace: "",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vb-stale-always",
    why: "背景同步沒有更新也標記狀態過期",
    file: "src/ui/Script.html",
    find: "    if (!changed || changed(result)) { dashboardStale_ = true; staleSeq_++; }",
    replace: "    dashboardStale_ = true; staleSeq_++;",
    tests: ["tests/round95_vb_hwcas_sync.test.js"]
  },
  {
    id: "vc-list-no-memo",
    why: "季度清單每季重讀 RosterVersions",
    file: "src/WebApp.gs",
    find: "  beginSheetReadMemo_();\n  try {\n    return listQuartersForSelect_();",
    replace: "  try {\n    return listQuartersForSelect_();",
    tests: ["tests/round95_vc_vd_quarters_load.test.js"]
  },
  {
    id: "vc-ensure-always-lock",
    why: "不欠缺季度也取鎖",
    file: "src/AnnualQuarters.gs",
    find: "  if (lookahead.picked.plans.length === 0) {",
    replace: "  if (false) {",
    tests: ["tests/round95_vc_vd_quarters_load.test.js"]
  },
  {
    id: "vc-ensure-skip-missing",
    why: "欠缺季度也不建立",
    file: "src/AnnualQuarters.gs",
    find: "  if (lookahead.picked.plans.length === 0) {",
    replace: "  if (true) {",
    tests: ["tests/round95_vc_vd_quarters_load.test.js"]
  },
  {
    id: "vd-no-prefetch",
    why: "主流程資料等狀態卡回來才請求",
    file: "src/ui/Script.html",
    find: "    if (typeof prefetchMainFlowState_ === 'function') prefetchMainFlowState_();\n",
    replace: "",
    tests: ["tests/round95_vc_vd_quarters_load.test.js"]
  },
  {
    id: "vd-pending-ignored",
    why: "主流程資料請求兩次（不等同時請求的那一個）",
    file: "src/ui/ScriptMainFlow.html",
    // 第一百一十六輪批次 XA／XB 組：改動之後 find 過期，對準新位置
    find: "      const result = await (pending || callServer('apiGetMainFlowState', quarterId));",
    replace: "      const result = await callServer('apiGetMainFlowState', quarterId);",
    tests: ["tests/round95_vc_vd_quarters_load.test.js"]
  },
  {
    id: "vd-pending-wrong-q",
    why: "換了季度仍然用舊季度的請求",
    file: "src/ui/ScriptMainFlow.html",
    // 第一百一十六輪批次 XA／XB 組：改動之後 find 過期，對準新位置
    find: "      const pending = mainFlowPending_ && mainFlowPending_.quarterId === quarterId ? mainFlowPending_.promise : null;",
    replace: "      const pending = mainFlowPending_ ? mainFlowPending_.promise : null;",
    tests: ["tests/round95_vc_vd_quarters_load.test.js"]
  },
  {
    id: "vd-refill-reloads",
    why: "背景建立季度之後重新載入狀態卡",
    file: "src/ui/Script.html",
    find: "      if (r && r.created && r.created.length > 0) return refillQuarterOptions_();",
    replace: "      if (r && r.created && r.created.length > 0) return fillQuarterSelect_(currentQuarterId);",
    tests: ["tests/round95_vc_vd_quarters_load.test.js"]
  },
  {
    id: "vd-server-line-missing",
    why: "頁底沒有伺服器分段",
    file: "src/ui/Script.html",
    // 第一百一十七輪批次 YB 組：狀態卡分兩部分之後 find 過期，對準新位置
    find: "      const serverLine = loadServerTimings_ ? buildServerTimingsLine_(loadServerTimings_, twoParts ? '伺服器第一部分' : '伺服器') : '';",
    replace: "      const serverLine = '';",
    tests: ["tests/round95_vc_vd_quarters_load.test.js"]
  },
  {
    id: "vd-server-line-overwrite",
    why: "伺服器分段每次載入都覆蓋",
    file: "src/ui/Script.html",
    find: "    if (loadServerTimings_) return; // 只記第一次載入\n",
    replace: "",
    tests: ["tests/round95_vc_vd_quarters_load.test.js"]
  },
  {
    id: "ve-cancelled-still-ok",
    why: "幹事取消之後個人頁仍然寫已確認",
    file: "src/PersonalUnavailable.gs",
    find: "    if (s.status === UNAVAILABLE_SUBMISSION_STATUS.ACCEPTED && s.unavailableId && !activeUnavailableIds[s.unavailableId]) {",
    replace: "    if (false) {",
    tests: ["tests/round95_ve_unavailable_observations.test.js"]
  },
  {
    id: "ve-cancel-blocks-date",
    why: "幹事取消之後那一日不可以再申報",
    file: "src/PersonalUnavailable.gs",
    find: "    const st = viewStatusOf(s);\n    if (st === UNAVAILABLE_SUBMISSION_STATUS.PENDING",
    replace: "    const st = s.status;\n    if (st === UNAVAILABLE_SUBMISSION_STATUS.PENDING",
    tests: ["tests/round95_ve_unavailable_observations.test.js"]
  },
  {
    id: "ve-list-post-ids",
    why: "不能服侍清單寫崗位編號",
    file: "src/WebAppUnavailable.gs",
    find: "      postsText: describePostNamesById_(splitList_(row[U.POST_IDS]), postNameById),",
    replace: "      postsText: splitList_(row[U.POST_IDS]).join('、'),",
    tests: ["tests/round95_ve_unavailable_observations.test.js"]
  },
  {
    id: "ve-row-ids",
    why: "不能服侍清單那一行用編號",
    file: "src/ui/ScriptZone3.html",
    find: "'指定崗位：' + (r.postsText || r.postIds.join('、')))",
    replace: "'指定崗位：' + r.postIds.join('、'))",
    tests: ["tests/round95_ve_unavailable_observations.test.js"]
  },
  {
    id: "ve-confirm-ids",
    why: "新增／修改確認畫面寫崗位編號",
    file: "src/ui/ScriptZone3.html",
    find: "    return (postIds || []).map((id) => names[id] || id).join('、');",
    replace: "    return (postIds || []).join('、');",
    tests: ["tests/round95_ve_unavailable_observations.test.js"]
  },
  {
    id: "ve-preseason-no-posts",
    why: "季前資料第四段沒有寫指定崗位",
    file: "src/PreseasonPack.gs",
    find: "        + (u.postIds.length > 0 ? '　指定崗位：' + describePostNamesById_(u.postIds, postNameById) : '')\n",
    replace: "",
    tests: ["tests/round95_ve_unavailable_observations.test.js"]
  },
  {
    id: "ve-yellow-old-text",
    why: "黃框仍然寫「整日不能服侍」舊字眼",
    file: "src/ui/ScriptZone3.html",
    find: "填了就代表那一日（或所選的崗位）整日不能服侍。',",
    replace: "填了就代表整日不能服侍。',",
    tests: ["tests/round95_ve_unavailable_observations.test.js"]
  },
  {
    id: "wa-no-cache-use",
    why: "快取永遠不用（每次重算）",
    file: "src/WebAppDashboard.gs",
    find: "        if (parsed && parsed.signature === signature && parsed.official && parsed.resend) {",
    replace: "        if (false) {",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-ignore-signature",
    why: "簽名不同也用舊快取",
    file: "src/WebAppDashboard.gs",
    find: "        if (parsed && parsed.signature === signature && parsed.official && parsed.resend) {",
    replace: "        if (parsed && parsed.official && parsed.resend) {",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-cache-failed-result",
    why: "算不到（回 0）也寫入快取",
    file: "src/WebAppDashboard.gs",
    find: "  if (cache && computedOk) {",
    replace: "  if (cache) {",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-ttl-wrong",
    why: "快取有效期不是 6 小時",
    file: "src/SheetReader.gs",
    find: "const DASHBOARD_COUNTS_CACHE_SECONDS = 21600;",
    replace: "const DASHBOARD_COUNTS_CACHE_SECONDS = 60;",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-sig-no-version",
    why: "簽名不包括版本號及建立時間",
    file: "src/WebAppDashboard.gs",
    find: "      'v' + versionNo, versionRow ? String(versionRow[V.CREATED_AT]) : '', stage,",
    replace: "      '', '', stage,",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-sig-no-stage",
    why: "簽名不包括季度階段",
    file: "src/WebAppDashboard.gs",
    find: "      'v' + versionNo, versionRow ? String(versionRow[V.CREATED_AT]) : '', stage,",
    replace: "      'v' + versionNo, versionRow ? String(versionRow[V.CREATED_AT]) : '', '',",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-sig-no-sendlog",
    why: "簽名不包括 SendLog",
    file: "src/WebAppDashboard.gs",
    find: "      'send' + sendRows.length, last ? String(last[0]) + '@' + String(last[7]) : '', hashDashboardSignatureText_(JSON.stringify(sendRows)),",
    replace: "      '', '', '',",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-sig-no-assign",
    why: "簽名不包括派工",
    file: "src/WebAppDashboard.gs",
    find: "      'ra' + assignmentRows.length, hashDashboardSignatureText_(JSON.stringify(assignmentRows)),",
    replace: "      '', '',",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-sig-no-email",
    why: "簽名不包括電郵",
    file: "src/WebAppDashboard.gs",
    find: "      'nm' + emailFlags.length, hashDashboardSignatureText_(emailFlags.join(',')),",
    replace: "      '', '',",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-sig-no-decisions",
    why: "簽名不包括 CellDecisions",
    file: "src/WebAppDashboard.gs",
    find: "      'cd' + decisions.length, hashDashboardSignatureText_(JSON.stringify(decisions))",
    replace: "      '', ''",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-sig-outside-memo",
    why: "讀表記憶範圍外也用快取",
    file: "src/WebAppDashboard.gs",
    find: "  if (!SHEET_READ_MEMO_ || !Array.isArray(sendRows)) return '';",
    replace: "  if (!Array.isArray(sendRows)) return '';",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-clear-noop",
    why: "清除快取甚麼都不做",
    file: "src/SheetReader.gs",
    find: "  const id = String(quarterId || '').trim();\n  if (!id) return;\n  try {\n    CacheService.getScriptCache().remove(DASHBOARD_COUNTS_CACHE_PREFIX + id);",
    replace: "  return;\n  try {\n    CacheService.getScriptCache().remove(DASHBOARD_COUNTS_CACHE_PREFIX + quarterId);",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-send-no-clear",
    why: "寄出（sendStage_）不清快取",
    file: "src/Mailer.gs",
    find: "  clearDashboardCountsCache_(quarterId);   // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取（寫 SendLog 時再清一次）\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-sendlog-no-clear",
    why: "寫 SendLog 不清快取",
    file: "src/Mailer.gs",
    find: "  // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取：SendLog 每一次寫入（寄出、補寄、重發、匯入時的外部寄出基準）之後都清除該季快取\n  clearDashboardCountsCache_(context && context.quarterId);\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-resend-no-clear",
    why: "改動後重發不清快取",
    file: "src/ResendFlow.gs",
    find: "  clearDashboardCountsCache_(quarterId);   // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取（寫 SendLog 時再清一次）\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-makeup-no-clear",
    why: "補寄不清快取",
    file: "src/MakeupSend.gs",
    find: "  clearDashboardCountsCache_(plan && plan.quarterId);   // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取（寫 SendLog 時再清一次）\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-ext-no-clear",
    why: "標記外部寄出不清快取",
    file: "src/RosterImport.gs",
    find: "  clearDashboardCountsCache_(quarterId);   // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取：標記外部寄出（寫 SendLog 時再清一次）\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-import-no-clear",
    why: "匯入不清快取",
    file: "src/RosterImport.gs",
    find: "  clearDashboardCountsCache_(quarterId);   // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取（寫入時再清一次）\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-save-no-clear",
    why: "儲存不清快取",
    file: "src/WebAppSaveConfirm.gs",
    find: "  clearDashboardCountsCache_(quarterId);   // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取（寫入派工時再清一次）\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-gen-no-clear",
    why: "生成不清快取",
    file: "src/MultiRun.gs",
    find: "  clearDashboardCountsCache_(quarterId);   // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取（寫入派工時再清一次）\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-assign-no-clear",
    why: "寫派工不清快取",
    file: "src/RosterWriter.gs",
    find: "  // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取：派工每一次寫入（生成、儲存、調整、匯入、重發前套用申報）都清除該季快取\n  clearDashboardCountsCache_(quarterId);\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-reset-no-clear",
    why: "整季重設不清快取",
    file: "src/QuarterReset.gs",
    find: "  clearDashboardCountsCache_(plan && plan.quarterId);   // 第九十六輪批次 WA 組：狀態卡「第 3、4 步人數」快取：刪完之後清除\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-preacher-no-clear",
    why: "填講員翻譯不清快取",
    file: "src/PreacherTranslationFill.gs",
    find: "  clearDashboardCountsCache_(quarterId);   // 第九十六輪批次 WA 組：可能改派工（狀態卡「第 3、4 步人數」快取）\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-orphan-no-clear",
    why: "清孤兒版本不清快取",
    file: "src/OrphanVersions.gs",
    find: "  fresh.forEach(function (o) { clearDashboardCountsCache_(o.quarterId); });\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wa-sendlogdel-no-clear",
    why: "刪寄出紀錄不清快取",
    file: "src/SendLogMaintenance.gs",
    find: "    if (extractSendLogBatchPrefix_(r[C.SEND_ID]) === prefix) clearDashboardCountsCache_(r[C.QUARTER_ID]);\n",
    replace: "",
    tests: ["tests/round96_wa_counts_cache.test.js"]
  },
  {
    id: "wb-stage-direct-read",
    why: "狀態卡載入時階段仍然直接讀 Quarters",
    file: "src/QuarterStage.gs",
    find: "  if (typeof SHEET_READ_MEMO_ !== 'undefined' && SHEET_READ_MEMO_) {\n    const row = readSheet_(SHEETS.QUARTERS)",
    replace: "  if (false) {\n    const row = readSheet_(SHEETS.QUARTERS)",
    tests: ["tests/round96_wb_wc_reads_default_quarter.test.js"]
  },
  {
    id: "wb-stage-no-fallback",
    why: "記憶內找不到季度不拋錯",
    file: "src/QuarterStage.gs",
    find: "    if (row) return row;\n",
    replace: "    return row || {};\n",
    tests: ["tests/round96_wb_wc_reads_default_quarter.test.js"]
  },
  {
    id: "wc-ignore-config",
    why: "不理 Config WEBAPP_DEFAULT_QUARTER",
    file: "src/WebApp.gs",
    find: "  if (configured && list.some(function (q) { return q.quarterId === configured; })) return configured;\n",
    replace: "",
    tests: ["tests/round96_wb_wc_reads_default_quarter.test.js"]
  },
  {
    id: "wc-config-not-checked",
    why: "Config 的季度不存在也照用",
    file: "src/WebApp.gs",
    find: "  if (configured && list.some(function (q) { return q.quarterId === configured; })) return configured;",
    replace: "  if (configured) return configured;",
    tests: ["tests/round96_wb_wc_reads_default_quarter.test.js"]
  },
  {
    id: "wc-next-includes-today",
    why: "開始日＝今日也當下一季",
    file: "src/WebApp.gs",
    find: "  const next = list.filter(function (q) { return q.startDate && q.startDate > todayStr; })",
    replace: "  const next = list.filter(function (q) { return q.startDate && q.startDate >= todayStr; })",
    tests: ["tests/round96_wb_wc_reads_default_quarter.test.js"]
  },
  {
    id: "wc-no-current-fallback",
    why: "沒有下一季時不選包含今日的一季",
    file: "src/WebApp.gs",
    find: "  if (current) return current.quarterId;\n",
    replace: "",
    tests: ["tests/round96_wb_wc_reads_default_quarter.test.js"]
  },
  {
    id: "wc-not-flagged",
    why: "季度清單沒有標預設",
    file: "src/WebApp.gs",
    find: "  quarters.forEach(function (q) { if (q.quarterId === defaultId) q.isDefault = true; });\n",
    replace: "",
    tests: ["tests/round96_wb_wc_reads_default_quarter.test.js"]
  },
  {
    id: "wc-front-first",
    why: "前端仍然選第一個",
    file: "src/ui/Script.html",
    find: "    const fallback = (quarters.filter((q) => q.isDefault)[0] || {}).quarterId || null;",
    replace: "    const fallback = null;",
    tests: ["tests/round96_wb_wc_reads_default_quarter.test.js"]
  },
  {
    id: "wc-deeplink-ignored",
    why: "深連結季度不優先",
    file: "src/ui/Script.html",
    find: "    renderQuarterOptions_(quarters, keepQuarterId && quarters.some((q) => q.quarterId === keepQuarterId) ? keepQuarterId : fallback);",
    replace: "    renderQuarterOptions_(quarters, fallback);",
    tests: ["tests/round96_wb_wc_reads_default_quarter.test.js"]
  },
  {
    id: "xa-manual-over-hwcas",
    why: "補填的電郵蓋過出席系統的",
    file: "src/SheetReader.gs",
    find: "  if (hwcas) return hwcas;\n",
    replace: "",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-ignore-manual",
    why: "實際電郵不看補填的",
    file: "src/SheetReader.gs",
    // 第一百零五輪批次 RA 組：effectivePersonEmail_() 後面多了 PreferredEmail 的說明，find 跟着改
    find: "  return String(row[M.MANUAL_EMAIL] === null || row[M.MANUAL_EMAIL] === undefined ? '' : row[M.MANUAL_EMAIL]).trim();\n}\n\n/** 第一百零五輪批次 RA 組：收件人名字後面的標記",
    replace: "  return '';\n}\n\n/** 第一百零五輪批次 RA 組：收件人名字後面的標記",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-mailer-raw-email",
    why: "寄信 context 只讀出席系統的 Email",
    file: "src/Mailer.gs",
    find: "      email: effectivePersonEmail_(row),   // 第九十七輪批次 XA 組：實際電郵（出席系統的 Email，沒有才用幹事補填的 ManualEmail）",
    replace: "      email: String(row[COLUMNS.NAME_MAPPING.EMAIL] || '').trim(),",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-invite-raw-email",
    why: "申報邀請只讀出席系統的 Email",
    file: "src/UnavailableInvite.gs",
    find: "    const email = effectivePersonEmail_(row);   // 第九十七輪批次 XA 組：實際電郵（出席系統的 Email，沒有才用幹事補填的 ManualEmail）",
    replace: "    const email = String(row[M.EMAIL] || '').trim();",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-notice-raw-email",
    why: "沒有電郵名單只讀出席系統的 Email",
    file: "src/SheetReader.gs",
    find: "    emailById[id] = effectivePersonEmail_(row);   // 第九十七輪批次 XA 組：實際電郵（出席系統的 Email，沒有才用幹事補填的 ManualEmail）",
    replace: "    emailById[id] = String(row[N.EMAIL] || '').trim();",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-gaps-raw-email",
    why: "狀態卡收不到電郵人數只讀出席系統的",
    file: "src/SheetReader.gs",
    find: "      if (!effectivePersonEmail_(row)) noEmail++;   // 第九十七輪批次 XA 組：實際電郵（出席系統的 Email，沒有才用幹事補填的 ManualEmail）",
    replace: "      if (!String(row[M.EMAIL] || '').trim()) noEmail++;",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-view-lists-all",
    why: "補填電郵列出已有電郵的人",
    file: "src/ManualEmail.gs",
    find: "      if (!candidates[personId] || effectivePersonEmail_(row)) return;",
    replace: "      if (!candidates[personId]) return;",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-view-no-superseded",
    why: "出席系統已有電郵也不寫明",
    file: "src/ManualEmail.gs",
    find: "        const superseded = effectivePersonEmail_(row) !== manual;",
    replace: "        const superseded = false;",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-save-no-format",
    why: "補填電郵不檢查格式",
    file: "src/ManualEmail.gs",
    find: "    else if (e.email && !isPlausibleEmail_(e.email)) refuse(",
    replace: "    else if (false) refuse(",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-save-writes-email",
    why: "補填電郵寫入 Email 欄",
    file: "src/ManualEmail.gs",
    // 第一百零五輪批次 RA 組：寫入的欄改為按 kind 選（column），find 跟着改
    find: "    const column = e.preferred ? M.PREFERRED_EMAIL : M.MANUAL_EMAIL;",
    replace: "    const column = e.preferred ? M.PREFERRED_EMAIL : M.EMAIL;",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-audit-unmasked",
    why: "AuditLog 寫完整電郵",
    file: "src/ManualEmail.gs",
    find: "      newValue: column + '=' + (maskEmailForPreview_(e.email) || '（空白）'),",
    replace: "      newValue: column + '=' + (e.email || '（空白）'),",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-save-readonly",
    why: "只可查看的人可以儲存補填電郵",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/WebApp.gs",
    find: "  'apiGetPreAssignView',\n  // 第一百零一輪批次 ZB 組",
    replace: "  'apiGetPreAssignView', 'apiSaveManualEmails',\n  // 第一百零一輪批次 ZB 組",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xa-hwcas-writes-manual",
    why: "出席系統同步清走補填電郵",
    file: "src/HwcasSync.gs",
    find: "      updates[M.EMAIL] = h.email;\n",
    replace: "      updates[M.EMAIL] = h.email;\n      updates[M.MANUAL_EMAIL] = '';\n",
    tests: ["tests/round97_xa_manual_email.test.js"]
  },
  {
    id: "xb-lists-with-email",
    why: "匯出邀請列出有電郵的人",
    file: "src/InvitePaper.gs",
    find: "  return buildUnavailableInviteRecipients_(today).noEmailPeople || [];",
    replace: "  const w = buildUnavailableInviteRecipients_(today);\n  return (w.noEmailPeople || []).concat(w.recipients);",
    tests: ["tests/round97_xb_invite_paper.test.js"]
  },
  {
    id: "xb-view-leaks-token",
    why: "匯出邀請畫面回傳 token",
    file: "src/InvitePaper.gs",
    find: "        return { personId: p.personId, displayName: p.displayName, hasLink: !!p.token };",
    replace: "        return { personId: p.personId, displayName: p.displayName, hasLink: !!p.token, token: p.token };",
    tests: ["tests/round97_xb_invite_paper.test.js"]
  },
  {
    id: "xb-no-link-in-doc",
    why: "Word 檔沒有可以按的個人連結",
    file: "src/InvitePaper.gs",
    find: "    body.push(linkPara('個人專屬連結：', p.link));\n",
    replace: "",
    tests: ["tests/round97_xb_invite_paper.test.js"]
  },
  {
    id: "xb-no-page-break",
    why: "Word 檔不分頁",
    file: "src/InvitePaper.gs",
    find: "    if (i > 0) body.push(para('<w:r><w:br w:type=\"page\"/></w:r>'));\n",
    replace: "",
    tests: ["tests/round97_xb_invite_paper.test.js"]
  },
  {
    id: "xb-self-not-only",
    why: "寄給自己也寄給別人",
    file: "src/InvitePaper.gs",
    find: "      to: self,\n      displayName: '操作者自己（申報邀請）',",
    replace: "      to: [self, 'other@example.invalid'].join(','),\n      displayName: '操作者自己（申報邀請）',",
    tests: ["tests/round97_xb_invite_paper.test.js"]
  },
  {
    id: "xb-audit-token",
    why: "AuditLog 寫入連結及 token",
    file: "src/InvitePaper.gs",
    find: "    writeInvitePaperAudit_(id, 'DOCX', people.length);",
    replace: "    writeInvitePaperAudit_(id, 'DOCX|' + people.map(function (p) { return p.token; }).join(','), people.length);",
    tests: ["tests/round97_xb_invite_paper.test.js"]
  },
  {
    id: "xb-pick-any",
    why: "匯出邀請可以選名單以外的人",
    file: "src/InvitePaper.gs",
    find: "  const bad = wanted.filter(function (id) { return !byId[id] || !byId[id].token; });",
    replace: "  const bad = [];",
    tests: ["tests/round97_xb_invite_paper.test.js"]
  },
  {
    id: "xb-not-quarter-folder",
    why: "Word 檔不存入該季資料夾",
    file: "src/InvitePaper.gs",
    find: "  const folder = getOrCreateQuarterPdfFolder_(quarterId);",
    replace: "  const folder = resolveMailAttachmentFolder_();",
    tests: ["tests/round97_xb_invite_paper.test.js"]
  },
  {
    id: "xb-front-unchecked",
    why: "舊入口〔沒有電郵的人：匯出邀請〕不再轉到合併後的窗",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/ui/ScriptZone5.html",
    find: "  function openInvitePaper() { openUnavailableInvite(); }",
    replace: "  function openInvitePaper() { }",
    tests: ["tests/round97_xb_invite_paper.test.js"]
  },
  {
    id: "xc-review-no-line",
    why: "審閱確認窗沒有日曆檔一句",
    file: "src/ui/ScriptZone1.html",
    find: "      nodes.push(para(REVIEW_NO_ICS_TEXT, 'muted'));\n",
    replace: "",
    tests: ["tests/round97_xc_xd_hints.test.js"]
  },
  {
    id: "xc-ics-all-modes",
    why: "日曆檔定稿提示在所有模式都出現",
    file: "src/ui/ScriptSendPaper.html",
    find: "    if (sendMode_ === 'ALL' || sendMode_ === 'CHANGED') {\n      icsBox.appendChild(make('div', { text: ICS_FINAL_ONLY_TEXT",
    replace: "    if (true) {\n      icsBox.appendChild(make('div', { text: ICS_FINAL_ONLY_TEXT",
    tests: ["tests/round97_xc_xd_hints.test.js"]
  },
  {
    id: "xd-suggest-back",
    why: "模擬寄出仍然寫正式使用時建議",
    file: "src/PreseasonPack.gs",
    find: "      + (suggest ? '' : '；這一季沒有生成日期，不會自動寄出');",
    replace: "      + (suggest ? '；正式使用時建議 ' + suggest + ' 寄出' : '；這一季沒有生成日期，不會自動寄出');",
    tests: ["tests/round97_xc_xd_hints.test.js"]
  },
  {
    id: "ya-gen-no-place",
    why: "預先安排的格沒有放入",
    file: "src/Generator.gs",
    find: "function findPreAssignedCell_(context, baseRow, skipReason) {\n",
    replace: "function findPreAssignedCell_(context, baseRow, skipReason) {\n  return null;\n",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-gen-source-auto",
    why: "預先安排的格當作系統排",
    file: "src/Generator.gs",
    find: "makeAssignment_(baseRow, preAssigned.personId, preName, ASSIGN_SOURCE.PREASSIGNED, [])",
    replace: "makeAssignment_(baseRow, preAssigned.personId, preName, ASSIGN_SOURCE.AUTO, [])",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-gen-skip-special",
    why: "特別主日不設的格照樣放入",
    file: "src/Generator.gs",
    find: "  if (skipReason && skipReason.ruleId !== RULE_IDS.NO_AUTO_GENERATE\n      && skipReason.ruleId !== COMBINED_NO_AUTO_FLAG) return null;\n",
    replace: "",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-gen-ctx-empty",
    why: "生成沒有讀預先安排",
    file: "src/Generator.gs",
    find: "    preAssignments: readPreAssignments_(quarterId, timezone),",
    replace: "    preAssignments: {},",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-reserve-none",
    why: "同日不兼任沒有保留預先安排的人",
    file: "src/Generator.gs",
    find: "    if (!out[c.personId]) out[c.personId] = c.postId;\n  });\n  return out;",
    replace: "  });\n  return out;",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-reserve-skip",
    why: "不設的崗位照樣保留",
    file: "src/Generator.gs",
    find: "    if ((special.skipPostIds || []).indexOf(c.postId) !== -1) return;\n    if (!out[c.personId])",
    replace: "    if (!out[c.personId])",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-fixed-no-pre",
    why: "未有版本時人手檢查不讀預先安排",
    file: "src/StaffingCheck.gs",
    find: "    if (!(versionNo >= 0)) {\n      return preCells.map(",
    replace: "    if (!(versionNo >= 0)) {\n      return [].map(",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-fixed-version-only",
    why: "有版本時不加版本上沒有的預先安排",
    file: "src/StaffingCheck.gs",
    find: "    preCells.forEach(function (c) {\n      if (!have[",
    replace: "    [].forEach(function (c) {\n      if (!have[",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-blocked-combined",
    why: "合堂主日可以填",
    file: "src/PreAssign.gs",
    find: "    if (combinedByDate[serviceDate]) return '合堂';\n",
    replace: "",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-read-blocked",
    why: "不設的格仍然算預先安排",
    file: "src/PreAssign.gs",
    find: "    if (!serviceDate || blockedOf(serviceDate, postId)) return;",
    replace: "    if (!serviceDate) return;",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-read-blank",
    why: "空白的預先安排都算",
    file: "src/PreAssign.gs",
    find: "    if (!personId && !freeText) return;\n    const serviceDate",
    replace: "    const serviceDate",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-save-no-person-chk",
    why: "名單上沒有的人照樣儲存",
    file: "src/PreAssign.gs",
    find: "    if (c.personId && !people[c.personId]) {",
    replace: "    if (false) {",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-save-blocked-ok",
    why: "合堂主日照樣儲存",
    file: "src/PreAssign.gs",
    find: "    if ((c.personId || c.freeText) && blocked) {",
    replace: "    if (false && blocked) {",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-mismatch-freetext",
    why: "其他名字不同不算不同",
    file: "src/PreAssign.gs",
    find: "      : (!cur.personId && String(cur.freeText || '').trim() === want.freeText);",
    replace: "      : true;",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-explain-text",
    why: "說明句改了",
    file: "src/PreAssign.gs",
    find: "const PREASSIGN_EXPLANATION = '這裏填的人會直接放入職事表，",
    replace: "const PREASSIGN_EXPLANATION = '這裏填的人會放入職事表，",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-dash-text",
    why: "黃框句改了",
    file: "src/PreAssign.gs",
    find: "格和職事表不同，按〔請系統幫我調整〕更新。' };",
    replace: "格和職事表不同。' };",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-suggest-no-apply",
    why: "調整不理預先安排",
    file: "src/SuggestionSheet.gs",
    find: "  const preAssignApplied = applyPreAssignmentsToState_(quarterId, context, analysis.manualState, timezone);",
    replace: "  const preAssignApplied = { keys: {}, changed: [] };",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-suggest-reason",
    why: "建議原因不是依開季前預先安排",
    file: "src/SuggestionSheet.gs",
    find: "      fromName: c.fromName, toName: c.toName, reason: PREASSIGN_SUGGEST_REASON });",
    replace: "      fromName: c.fromName, toName: c.toName, reason: '' });",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-confirm-note",
    why: "確認畫面沒有預先安排提示",
    file: "src/PersonalUnavailable.gs",
    find: "    return posts ? '這一日已預先安排他做' + posts : '';",
    replace: "    return '';",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-pack-section",
    why: "季前資料沒有預先安排一段",
    file: "src/PreseasonPack.gs",
    find: "  sections.push({ title: '六、預先安排的領詩、司琴', lines: buildPreseasonPreAssignLines_(quarterId, timezone, nameById) });\n",
    replace: "",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-staffing-call",
    why: "儲存預先安排不更新人手檢查",
    file: "src/ui/Script.html",
    find: "    'apiSavePreAssignments'];",
    replace: "    'apiSavePreAssignmentsX'];",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-ro-list",
    why: "讀取畫面不在伺服器唯讀清單",
    // 第一百零一輪：本輪改動令舊 find 過期，對準新位置
    file: "src/WebApp.gs",
    find: "  'apiGetManualEmailView', 'apiGetInvitePaperView',\n  // 第九十八輪批次 YA 組：〔預先安排領詩、司琴〕畫面（只讀）\n  'apiGetPreAssignView',\n",
    replace: "  'apiGetManualEmailView', 'apiGetInvitePaperView',\n",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-deep-link",
    why: "沒有 view=preassign",
    file: "src/ui/Script.html",
    find: "    preassign: () => openPreAssign(),\n",
    replace: "",
    tests: ["tests/round98_ya_preassign.test.js","tests/round87_na_deep_link.test.js"]
  },
  {
    id: "ya-dash-ui",
    why: "狀態卡沒有預先安排黃框",
    file: "src/ui/Script.html",
    find: "      .concat(buildPlainWarnNodes(d.preAssignMismatch))\n",
    replace: "",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-ui-other",
    why: "其他名字沒有送出",
    file: "src/ui/ScriptZone2.html",
    find: "        freeText: select.value === PREASSIGN_OTHER_VALUE ? String(input.value || '').trim() : ''",
    replace: "        freeText: ''",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-ui-blocked-select",
    why: "合堂格照樣有下拉",
    file: "src/ui/ScriptZone2.html",
    find: "        if (c.blocked) {\n          line.appendChild(make('span', { text: c.blocked, className: 'muted preassign-blocked' }));\n          return;\n        }\n",
    replace: "",
    tests: ["tests/round98_ya_preassign.test.js"]
  },
  {
    id: "ya-ui-button",
    why: "開季前準備沒有按鈕",
    file: "src/ui/ScriptZone2.html",
    find: "      button('詩班獻詩日期', () => openChoirSinging(), ''),\n",
    replace: "      button('詩班獻詩日期', () => openChoirSinging(), '')\n    ]));\n    body.appendChild(row([\n",
    tests: ["tests/round98_ya_preassign.test.js","tests/round85_le_combined.test.js"]
  },
  {
    id: "yb-hook",
    why: "建立版本時沒有記基準",
    file: "src/RosterWriter.gs",
    find: "  capturePreseasonBaselineSafe_(quarterId, versionNo);\n}",
    replace: "}",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-capture-throws",
    why: "記基準失敗會令建立版本失敗",
    file: "src/PreseasonChange.gs",
    find: "function capturePreseasonBaselineSafe_(quarterId, versionNo) {\n  try {",
    replace: "function capturePreseasonBaselineSafe_(quarterId, versionNo) {\n  readPreseasonSnapshot_(quarterId, 'x');\n  try {",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-diff-changed",
    why: "內容不同不算改動",
    file: "src/PreseasonChange.gs",
    find: "    Object.keys(a).forEach(function (k) { if (b[k] !== a[k] && ignored[k] !== a[k]) n++; });",
    replace: "    Object.keys(a).forEach(function (k) { if (!(k in b)) n++; });",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-diff-added",
    why: "多了的行不算改動",
    file: "src/PreseasonChange.gs",
    find: "    Object.keys(b).forEach(function (k) { if (!(k in a)) n++; });\n",
    replace: "",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-sig-once",
    why: "同一批改動重複通知",
    file: "src/PreseasonChange.gs",
    find: "  if (sig === base.notifiedSig) return row('SKIP', 'ALREADY_NOTIFIED', items);\n",
    replace: "",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-sig-not-saved",
    why: "通知之後沒有記簽名",
    file: "src/PreseasonChange.gs",
    find: "  writePreseasonNotifiedSig_(quarterId, sig);\n  const dry",
    replace: "  const dry",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-started",
    why: "季度開始之後仍然檢查",
    file: "src/PreseasonChange.gs",
    find: "  if (start && today >= start) return",
    replace: "  if (false) return",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-disabled",
    why: "Config 關了仍然檢查",
    file: "src/PreseasonChange.gs",
    find: "  if (getConfig_(CONFIG_KEYS.PRESEASON_CHANGE_NOTIFY, true) === false) return",
    replace: "  if (false) return",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-unavail-quarter",
    why: "不能服侍不分季度",
    file: "src/PreseasonChange.gs",
    find: "    return !(to && to < first) && !(from && from > last);",
    replace: "    return true;",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-elig-cat",
    why: "名單改動偵測不到",
    file: "src/PreseasonChange.gs",
    find: "out.ELIG = build('ELIG', readSheet_(SHEETS.ELIGIBILITY).map(",
    replace: "out.ELIG = build('ELIG', [].map(",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-pre-cat",
    why: "預先安排改動偵測不到",
    file: "src/PreseasonChange.gs",
    find: "out.PRE = buildPreseasonCategoryMap_(readOptionalSheetRows_(SHEETS.PRE_ASSIGNMENTS).filter(",
    replace: "out.PRE = buildPreseasonCategoryMap_([].filter(",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-roles-cat",
    why: "身分改動偵測不到",
    file: "src/PreseasonChange.gs",
    find: "out.ROLES = build('ROLES', readOptionalSheetRows_(SHEETS.ROLES).map(",
    replace: "out.ROLES = build('ROLES', [].map(",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-rules-cat",
    why: "規則改動偵測不到",
    file: "src/PreseasonChange.gs",
    find: "out.RULES = buildPreseasonCategoryMap_(readSheet_(SHEETS.RULE_SETTINGS).map(",
    replace: "out.RULES = buildPreseasonCategoryMap_([].map(",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-weight-cat",
    why: "排表偏好改動偵測不到",
    file: "src/PreseasonChange.gs",
    find: "out.WEIGHT = build('WEIGHT', readOptionalSheetRows_(SHEETS.PERSON_POST_WEIGHT).map(",
    replace: "out.WEIGHT = build('WEIGHT', [].map(",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-subject",
    why: "電郵標題改了",
    file: "src/PreseasonChange.gs",
    find: "' 職事表：開季前資料在第 ' + versionNo + ' 版之後有改動';",
    replace: "' 職事表：開季前資料有改動';",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-body-line",
    why: "每類一行的寫法改了",
    file: "src/PreseasonChange.gs",
    find: "map(function (it) { return it.label + '：' + it.count + ' 項'; }).join('\\n')",
    replace: "map(function (it) { return it.label + ' ' + it.count; }).join('\\n')",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-body-action",
    why: "內文沒有行動句",
    file: "src/PreseasonChange.gs",
    find: "    + '\\n\\n' + PRESEASON_CHANGE_ACTION_TEXT\n",
    replace: "\n",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-daily",
    why: "每日檢查沒有這一步",
    file: "src/Trigger.gs",
    find: "          const changed = runPreseasonChangeNotify_(quarterId, today, config, isDryRun, 'dailyAutomationCheck_');",
    replace: "          const changed = { items: [] };",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-dash-started",
    why: "季度開始之後狀態卡仍然顯示",
    file: "src/PreseasonChange.gs",
    find: "    if (!judged.check) return none;\n",
    replace: "",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-dash-ui",
    why: "狀態卡沒有改動一句",
    file: "src/ui/Script.html",
    find: "      .concat(buildPlainWarnNodes(d.preseasonChange));",
    replace: "      ;",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-api-lock",
    why: "立即檢查變成唯讀類",
    file: "src/PreseasonChange.gs",
    find: "  assertWebAppRequestAllowed_();\n  return withMutationLock_('檢查開季前資料改動'",
    replace: "  assertWebAppRequestAllowed_('apiRunPreseasonChangeCheck');\n  return withMutationLock_('檢查開季前資料改動'",
    tests: ["tests/round98_yb_preseason_change.test.js"]
  },
  {
    id: "yb-template",
    why: "範本樣本沒有這一封",
    file: "src/TemplateSamples.gs",
    find: "    { name: '幹事通知：開季前資料有改動', where:",
    replace: "    { name: '幹事通知：沒有電郵名單', where:",
    tests: ["tests/round93_tb_template_samples.test.js"]
  },
  {
    id: "za-yigong-ui",
    why: "介面仍然寫「義工」",
    file: "src/ui/ScriptZone3.html",
    find: "沒有等候確認的事奉人員申報。",
    replace: "沒有等候確認的義工申報。",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "za-yigong-seed",
    why: "電郵範本仍然寫「義工」",
    file: "src/EmailTemplateSeed.gs",
    find: "現階段各位事奉人員尚未收到任何通知，本次只在堂委及幹事之間傳閱。</p>",
    replace: "現階段各位義工尚未收到任何通知，本次只在堂委及幹事之間傳閱。</p>",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "za-concept-back",
    why: "「系統沒有…概念」一句放回黃框",
    file: "src/ui/ScriptZone3.html",
    find: "text: '填了就代表那一日（或所選的崗位）整日不能服侍。'",
    replace: "text: '系統沒有「上半場不在」這種概念。填了就代表那一日（或所選的崗位）整日不能服侍。'",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "za-concept-rr",
    why: "規則審閱「系統沒有…概念」一句放回",
    file: "src/RuleReview.gs",
    find: "那幾日就完全不會排他。'",
    replace: "那幾日就完全不會排他。系統沒有「上半場不在」這種概念，填了就是整日。'",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "za-honor-none",
    why: "找不到時沒有去尊稱再找",
    file: "src/Utils.gs",
    find: "  const stripped = stripNameHonorific_(text, readNameHonorificSuffixes_());\n  if (!stripped) return null;",
    replace: "  const stripped = null;\n  if (!stripped) return null;",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "za-honor-first",
    why: "去尊稱比完全相同優先",
    file: "src/Utils.gs",
    find: "  const exact = resolvePersonId_(text);\n  if (exact) return { personId: exact, base: '', suffix: '' };\n  const stripped = stripNameHonorific_(text, readNameHonorificSuffixes_());\n  if (!stripped) return null;",
    replace: "  const stripped = stripNameHonorific_(text, readNameHonorificSuffixes_());\n  if (!stripped) { const exact = resolvePersonId_(text); return exact ? { personId: exact, base: '', suffix: '' } : null; }",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "za-honor-config",
    why: "尊稱不讀 Config",
    file: "src/Utils.gs",
    find: "  const raw = getConfig_(CONFIG_KEYS.NAME_HONORIFIC_SUFFIXES, DEFAULT_NAME_HONORIFIC_SUFFIXES);",
    replace: "  const raw = DEFAULT_NAME_HONORIFIC_SUFFIXES;",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "za-honor-elig",
    why: "儲存並套用名單不用去尊稱配對",
    file: "src/EligibilitySheetEditor.gs",
    find: "      const lenient = resolvePersonIdLenient_(text);",
    replace: "      const lenient = resolvePersonId_(text) ? { personId: resolvePersonId_(text), suffix: '' } : null;",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "za-honor-note",
    why: "預覽沒有列出去尊稱配對的名字",
    file: "src/EligibilitySheetEditor.gs",
    find: "    honorificMatches: honorificMatches,\n    // 有認不出",
    replace: "    honorificMatches: [],\n    // 有認不出",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "za-honor-ui",
    why: "確認窗沒有顯示去尊稱的名字",
    file: "src/ui/ScriptMainFlow.html",
    find: "    const honorBox = honorificMatchBox(plan.honorificMatches);",
    replace: "    const honorBox = null;",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "za-honor-import",
    why: "匯入不用去尊稱配對",
    file: "src/RosterImport.gs",
    find: "      const lenient = resolvePersonIdLenient_(typed);",
    replace: "      const lenient = resolvePersonId_(typed) ? { personId: resolvePersonId_(typed), suffix: '' } : null;",
    tests: ["tests/round101_za_wording.test.js"]
  },
  {
    id: "zb-gate-off",
    why: "寄信閘門沒有檢查主試算表 ID",
    file: "src/MailRedirect.gs",
    find: "function sendMailThroughGate_(mail) {\n  assertNoSpreadsheetIdInMail_(mail);",
    replace: "function sendMailThroughGate_(mail) {",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-gate-attach",
    why: "附件名稱不檢查",
    file: "src/MailRedirect.gs",
    find: "    .concat((parts.attachmentNames || []).map(function (n) { return ['附件名稱', n]; }));",
    replace: "    .concat([]);",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-gate-html",
    why: "HTML 內文不檢查",
    file: "src/MailRedirect.gs",
    find: "['純文字內文', parts.bodyPlain], ['HTML 內文', parts.bodyHtml]]",
    replace: "['純文字內文', parts.bodyPlain]]",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-gate-audit-id",
    why: "AuditLog 寫了 ID 本身",
    file: "src/MailRedirect.gs",
    find: "  ids.forEach(function (id) { subject = subject.split(id).join('（已隱去）'); });",
    replace: "",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-sheet-url-back",
    why: "寄信 context 又放主試算表網址",
    file: "src/Mailer.gs",
    find: "      VersionLabel: quarterId + 'v' + versionNo,",
    replace: "      SpreadsheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl(),\n      VersionLabel: quarterId + 'v' + versionNo,",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-remind-sheet-url",
    why: "提醒信尾又附主試算表網址",
    file: "src/Mailer.gs",
    find: "  // 第一百零一輪批次 ZB 組：主試算表的網址在任何情況下都不可以寄出（包括幹事通知）⇒ 不再附「職事表試算表：」一行。\n  return lines.join('\\n');",
    replace: "  lines.push('職事表試算表：' + SpreadsheetApp.getActiveSpreadsheet().getUrl());\n  return lines.join('\\n');",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-seed-sheet-url",
    why: "審閱範本又有試算表連結",
    file: "src/EmailTemplateSeed.gs",
    find: "      + '<p>完整版職事表已附於本郵件，方便離線查看。</p>'",
    replace: "      + '<p>試算表連結：{SpreadsheetUrl}</p><p>完整版職事表已附於本郵件，方便離線查看。</p>'",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-contact-cfg",
    why: "{ContactName} 不讀 Config",
    file: "src/RolloutAudience.gs",
    find: "  const v = String(getConfig_(CONFIG_KEYS.ROSTER_CONTACT_TC, '幹事') || '').trim();",
    replace: "  const v = '幹事';",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-preview-label",
    why: "公開連結那一行仍是「固定連結」",
    file: "src/Mailer.gs",
    find: "  return (q ? q + ' ' : '') + '職事表預覽';",
    replace: "  return '這一季職事表的固定連結';",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-preview-twice",
    why: "範本有公開連結也再加一次",
    file: "src/Mailer.gs",
    find: "  if (String(templateSource || '').indexOf('{PublicRosterUrl}') !== -1) return text;\n  return String(text || '')\n    + (isHtml ? buildPermanentLinkFooterHtml_(link, quarterId)",
    replace: "  return String(text || '')\n    + (isHtml ? buildPermanentLinkFooterHtml_(link, quarterId)",
    tests: ["tests/round101_zb_email_templates.test.js","tests/permanent_link_footer.test.js"]
  },
  {
    id: "zb-personal-viewonly",
    why: "第一階段非領袖仍寫可以申報",
    file: "src/PersonalLinkInMail.gs",
    find: "  return '\\n\\n' + (canDeclare === false ? PERSONAL_LINK_LINE_VIEW_ONLY : PERSONAL_LINK_LINE_DECLARE)",
    replace: "  return '\\n\\n' + (PERSONAL_LINK_LINE_DECLARE)",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-leader-all",
    why: "LEADERS 時人人都當作可以申報",
    file: "src/RolloutAudience.gs",
    find: "    return context._rolloutLookup.isLeader(personId);",
    replace: "    return true;",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-deliver-candeclare",
    why: "正式寄信沒有傳 canDeclare",
    file: "src/Mailer.gs",
    find: "      personalUrl, false, canDeclare),\n    template.bodyPlain, permanentLink, false, context.quarterId);",
    replace: "      personalUrl, false),\n    template.bodyPlain, permanentLink, false, context.quarterId);",
    tests: ["tests/round101_zb_email_templates.test.js","tests/personal_link_in_mail.test.js"]
  },
  {
    id: "zb-gen-login",
    why: "GENERATE 範本仍叫人登入試算表",
    file: "src/EmailTemplateSeed.gs",
    find: "      + '<p>{QuarterID}（{StartDate} 至 {EndDate}）的職事表初稿已生成，請按以下連結預覽。</p>'",
    replace: "      + '<p>{QuarterID}（{StartDate} 至 {EndDate}）的職事表初稿已生成，請登入試算表覆核。</p>'",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-official-subject",
    why: "OFFICIAL 主旨沒有「定稿」",
    file: "src/EmailTemplateSeed.gs",
    find: "    subject: '{QuarterID} 粵語堂主日職事表（定稿）',",
    replace: "    subject: '{QuarterID} 粵語堂主日職事表',",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-resend-version",
    why: "改動重發主旨沒有版本",
    file: "src/EmailTemplateSeed.gs",
    find: "    subject: '{QuarterID} 粵語堂職事表已改動重發（{VersionLabel}）——本輪異動摘要',",
    replace: "    subject: '{QuarterID} 粵語堂職事表已改動重發——本輪異動摘要',",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-invite-howto",
    why: "邀請「怎樣申報」和頁面不一致",
    file: "src/EmailTemplateSeed.gs",
    find: "  + '選擇「全部崗位」或「只限以下崗位」，可以填原因，然後按〔提交〕。'",
    replace: "  + '選擇「全部崗位」或「只限某些崗位」，可以填原因，然後按〔送出〕。'",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-gen-done-menu",
    why: "生成完成通知仍是試算表選單做法",
    file: "src/Mailer.gs",
    find: "    + GENERATE_DONE_STEPS_TEXT + '\\n\\n'",
    replace: "    + '請登入試算表覆核內容，確認沒問題後執行「職事表系統 → 四階段流程 → 步驟 2：寄給堂委審閱」。\\n\\n'",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-noemail-default",
    why: "沒有電郵名單通知預設寄出",
    file: "src/Mailer.gs",
    find: "  if (getConfig_(CONFIG_KEYS.ADMIN_NOTIFY_NO_EMAIL, false) === true) {",
    replace: "  if (getConfig_(CONFIG_KEYS.ADMIN_NOTIFY_NO_EMAIL, true) !== false) {",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-stage-default",
    why: "階段提醒預設寄出",
    file: "src/Mailer.gs",
    find: "  if (getConfig_(CONFIG_KEYS.ADMIN_NOTIFY_STAGE_REMINDERS, false) === true) {",
    replace: "  if (true) {",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-trigger-ungated",
    why: "每日檢查直接寄階段提醒",
    file: "src/Trigger.gs",
    find: "          const sent = notifyAdminStageReminderIfEnabled_(quarterId, remindJudgment, config, isDryRun);",
    replace: "          notifyAdminStageReminder_(quarterId, remindJudgment, config, isDryRun); const sent = true;",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-upd-no-backup",
    why: "更新範本之前沒有備份",
    file: "src/EmailTemplateUpdate.gs",
    find: "    backup.getRange(backup.getLastRow() + 1, 1, bRows.length, bKeys.length).setValues(bRows);",
    replace: "",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-upd-ignore-pick",
    why: "沒有勾的範本也更新",
    file: "src/EmailTemplateUpdate.gs",
    find: "  const pick = plan.items.filter(function (x) { return wanted[x.templateId] && x.status !== 'SAME'; });",
    replace: "  const pick = plan.items.filter(function (x) { return x.status !== 'SAME'; });",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-upd-rowno",
    why: "用 readSheet_ 行號（空白行之後寫錯行）",
    file: "src/EmailTemplateUpdate.gs",
    find: "      if (id && !byId[id]) byId[id] = { row: row, rowNo: i + 3 };",
    replace: "      if (id && !byId[id]) byId[id] = { row: row, rowNo: Object.keys(byId).length + 3 };",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zb-preview-sends",
    why: "預覽範本會寄信",
    file: "src/TemplateSamples.gs",
    find: "  const built = buildTemplateSamples_(q, 'preview@example.invalid');",
    replace: "  sendTemplateSamples_(q, 'admin@example.invalid');\n  const built = buildTemplateSamples_(q, 'preview@example.invalid');",
    tests: ["tests/round101_zb_email_templates.test.js"]
  },
  {
    id: "zc-elig-old-name",
    why: "按鈕仍是〔開啟名單工作表〕",
    file: "src/ui/ScriptMainFlow.html",
    find: "stepButton('開啟事奉人員名單', openEligibilitySheet)",
    replace: "stepButton('開啟名單工作表', openEligibilitySheet)",
    tests: ["tests/round101_zc_buttons.test.js"]
  },
  {
    id: "zc-elig-err-old",
    why: "錯誤指引仍是舊名",
    file: "src/EligibilitySheetEditor.gs",
    find: "      ['先按「開啟事奉人員名單」，改完再回來按這個按鈕']));",
    replace: "      ['先按「開啟名單工作表」，改完再回來按這個按鈕']));",
    tests: ["tests/round101_zc_buttons.test.js"]
  },
  {
    id: "zc-choir-old-name",
    why: "按鈕仍是〔詩班獻詩〕",
    file: "src/ui/ScriptZone2.html",
    find: "      button('詩班獻詩日期', () => openChoirSinging(), ''),",
    replace: "      button('詩班獻詩', () => openChoirSinging(), ''),",
    tests: ["tests/round101_zc_buttons.test.js"]
  },
  {
    id: "zc-old-invite-btn",
    why: "舊〔邀請…〕按鈕仍在",
    file: "src/ui/ScriptZone2.html",
    find: "      button(UNAVAILABLE_LINK_BUTTON_LABEL, () => openUnavailableInvite(), 'secondary')]));",
    replace: "      button('邀請事奉人員申報不能服侍的日子', () => openUnavailableInvite(), 'secondary')]));",
    tests: ["tests/round101_zc_buttons.test.js","tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-all-allowed",
    why: "第一階段「全部事奉人員」仍可選",
    file: "src/SendAudience.gs",
    find: "    { id: AUDIENCE_GROUP.ALL, label: '全部事奉人員（' + g.all.length + ' 位）', allowed: !leadersOnly,",
    replace: "    { id: AUDIENCE_GROUP.ALL, label: '全部事奉人員（' + g.all.length + ' 位）', allowed: true,",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-server-all",
    why: "伺服器端不擋「全部事奉人員」",
    file: "src/SendAudience.gs",
    find: "  if (leadersOnly && groups.indexOf(AUDIENCE_GROUP.ALL) !== -1) {",
    replace: "  if (false) {",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-server-pick",
    why: "伺服器端不擋非領袖的指定的人",
    file: "src/SendAudience.gs",
    find: "  const notLeader = pickIds.filter(function (id) { return leadersOnly && !g.lookup.isLeader(id); });",
    replace: "  const notLeader = [];",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-pick-allowed",
    why: "指定的人非領袖仍可選",
    file: "src/SendAudience.gs",
    find: "    const allowed = !leadersOnly || g.lookup.isLeader(id);",
    replace: "    const allowed = true;",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-dedupe-email",
    why: "季前資料同一地址收兩封",
    file: "src/SendAudience.gs",
    find: "    if (seenEmail[k]) { if (seenEmail[k].why.indexOf(why) === -1) seenEmail[k].why += '、' + why; return; }",
    replace: "    if (false) { return; }",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-default-invite",
    why: "申報連結預設不按開放範圍",
    file: "src/SendAudience.gs",
    find: "  if (purpose === AUDIENCE_PURPOSE.INVITE && rollout === ROLLOUT_AUDIENCE.ALL) return [AUDIENCE_GROUP.ALL];",
    replace: "  if (purpose === AUDIENCE_PURPOSE.INVITE) return [AUDIENCE_GROUP.ALL];",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-rollout-default",
    why: "開放範圍預設 ALL",
    file: "src/RolloutAudience.gs",
    find: "  return v === ROLLOUT_AUDIENCE.ALL ? ROLLOUT_AUDIENCE.ALL : ROLLOUT_AUDIENCE.LEADERS;",
    replace: "  return v === ROLLOUT_AUDIENCE.LEADERS ? ROLLOUT_AUDIENCE.LEADERS : ROLLOUT_AUDIENCE.ALL;",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-admin-email",
    why: "幹事（MAIL_ADMIN_NOTIFY）不算領袖",
    file: "src/RolloutAudience.gs",
    find: "      if (email && adminEmails.indexOf(email) !== -1) push(admin, String(row[COLUMNS.NAME_MAPPING.PERSON_ID] || '').trim());",
    replace: "",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-page-open",
    why: "個人連結頁非領袖仍可申報",
    file: "src/WebAppPersonalLink.gs",
    find: "    if (!isPersonalDeclareAllowed_(personId, now.timezone, now.today)) {",
    replace: "    if (false) {",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-submit-open",
    why: "提交申報伺服器端沒有把關",
    file: "src/PersonalUnavailable.gs",
    find: "  if (!isPersonalDeclareAllowed_(person.personId, now.timezone, now.today)) {\n    return { ok: false, message: fillContactName_(ROLLOUT_DECLARE_CLOSED_TEXT), added: 0, view: null, closed: true };",
    replace: "  if (false) {\n    return { ok: false, message: fillContactName_(ROLLOUT_DECLARE_CLOSED_TEXT), added: 0, view: null, closed: true };",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-page-closed-ui",
    why: "頁面沒有顯示「暫時未開放」",
    file: "src/ui/PersonalRoster.html",
    find: "      if (boot.closed) renderClosed(boot.closedText);\n      else render(boot.view, '', false);",
    replace: "      render(boot.view, '', false);",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-old-invite-all",
    why: "舊邀請入口不按開放範圍",
    file: "src/UnavailableInvite.gs",
    find: "  const who = resolvedWho || resolveInviteAudience_(null, today);",
    replace: "  const who = resolvedWho || buildUnavailableInviteRecipients_(today);",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-no-paper",
    why: "合併窗沒有同時產生 Word 檔",
    file: "src/UnavailableInvite.gs",
    find: "    if (who.noEmailPeople.length > 0) {\n      const made = createInvitePaperDocx_(id, who.noEmailPeople);",
    replace: "    if (false) {\n      const made = createInvitePaperDocx_(id, who.noEmailPeople);",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-preseason-sel",
    why: "季前資料人手寄出不理勾選",
    file: "src/PreseasonPack.gs",
    find: "  const who = (mode === PRESEASON_SEND_MODE.MANUAL && selection) ? preseasonRecipientsFromSelection_(selection, today) : buildPreseasonRecipients_(today);",
    replace: "  const who = buildPreseasonRecipients_(today);",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-contents-line",
    why: "季前資料窗頂內容寫死（多寫）",
    file: "src/PreseasonPack.gs",
    find: "  return '這封信會寄出：' + items.join(' ');",
    replace: "  return '這封信會寄出：' + items.join(' ') + ' ⑧申報連結';",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "ze-not-included",
    why: "沒有寫「不包括申報連結」",
    file: "src/PreseasonPack.gs",
    find: "const PRESEASON_NOT_INCLUDED_TEXT = '不包括申報不能服侍日子的連結（那是〔寄出／匯出申報不能服侍日子連結〕）。';",
    replace: "const PRESEASON_NOT_INCLUDED_TEXT = '';",
    tests: ["tests/round101_ze_audience.test.js"]
  },
  {
    id: "zd-tt-one-quarter",
    why: "時間表只列一季",
    file: "src/AdminTools.gs",
    find: "  }).slice(0, 2);",
    replace: "  }).slice(0, 1);",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-tt-preseason-on",
    why: "季前資料開關寫死「開」",
    file: "src/AdminTools.gs",
    find: "          who: '現任堂委、執事、幹事（MAIL_ADMIN_NOTIFY）及額外收件人（主旨：請確認事奉人員表）', onOff: onOff(preseasonOn) },",
    replace: "          who: '現任堂委、執事、幹事（MAIL_ADMIN_NOTIFY）及額外收件人（主旨：請確認事奉人員表）', onOff: onOff(true) },",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-last-run-none",
    why: "每日檢查沒有記下執行時間",
    file: "src/Trigger.gs",
    find: "    recordAutomationLastRun_(report.every(function (r) { return !/ERROR/.test(String((r && r.outcome) || '')); }), summariseAutomationReport_(report));\n",
    replace: "",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-install-noop",
    why: "〔安裝自動排程〕沒有建觸發器",
    file: "src/AdminTools.gs",
    find: "    const r = installAutomationTrigger_();",
    replace: "    const r = { hour: 9 };",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-reviewed-none",
    why: "〔我已核對時間表〕沒有記錄",
    file: "src/AdminTools.gs",
    find: "  writeAuditLog_({ action: AUTOMATION_SCHEDULE_REVIEWED_ACTION,",
    replace: "  writeAuditLog_({ action: 'X_' + AUTOMATION_SCHEDULE_REVIEWED_ACTION,",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-menu-path-back",
    why: "介面又指去試算表選單",
    file: "src/ui/ScriptRollback.html",
    find: "請在「進階與診斷」按〔重新發佈公開連結〕再試一次。",
    replace: "請用試算表選單「準備工作 ▸ 發佈公開職事表」再試一次。",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-next-action-menu",
    why: "{NextAction} 又寫選單路徑",
    file: "src/Constants.gs",
    find: "STAGE_NEXT_ACTION[QUARTER_STAGE.DRAFT] = '在幹事介面第 3 步按〔寄給堂委／執事〕';",
    replace: "STAGE_NEXT_ACTION[QUARTER_STAGE.DRAFT] = '四階段流程 ▸ 步驟 2：寄給堂委審閱';",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-viewer-strip-off",
    why: "只可查看的人仍然收到主試算表網址",
    file: "src/AdminTools.gs",
    find: "  return role === 'VIEWER' ? stripMainSpreadsheetUrlsForViewer_(state) : state;",
    replace: "  return state;",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-strip-nested",
    why: "巢狀的主試算表網址沒有清走",
    file: "src/AdminTools.gs",
    find: "    if (Array.isArray(v)) return v.map(walk);",
    replace: "    if (Array.isArray(v)) return v;",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-viewer-elig-btn",
    why: "只可查看的人仍見〔開啟事奉人員名單〕",
    file: "src/ui/ScriptMainFlow.html",
    find: "        acts: [stepButton('查看事奉人員名單', () => openEligibilityViewOnly())]",
    replace: "        acts: [stepButton('開啟事奉人員名單', openEligibilitySheet)]",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-viewer-sheet-links",
    why: "只可查看的人仍見試算表連結",
    file: "src/ui/ScriptZone3.html",
    find: "    if (!viewOnly_) {\n      body.appendChild(row([\n        settingsSheetLink('身分（堂委／執事）'",
    replace: "    if (true) {\n      body.appendChild(row([\n        settingsSheetLink('身分（堂委／執事）'",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-reissue-noconfirm",
    why: "重新產生個人連結不用強確認",
    file: "src/AdminTools.gs",
    find: "  if (String(typed || '').trim() !== REISSUE_LINK_CONFIRM_TEXT) {",
    replace: "  if (false) {",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-golive-no-check",
    why: "上線不做全面體檢",
    file: "src/AdminTools.gs",
    find: "    if (!readiness.ok) {\n      throw new Error(buildThreePartMessage_('全面體檢找到 '",
    replace: "    if (false) {\n      throw new Error(buildThreePartMessage_('全面體檢找到 '",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-golive-order",
    why: "上線先改 DRY_RUN 再清前綴",
    file: "src/AdminTools.gs",
    find: "    const done = [];\n    const before = assessGoLiveState_();",
    replace: "    const done = [];\n    setConfigValue_(CONFIG_KEYS.DRY_RUN, 'FALSE', 'apiGoLiveExecute');\n    const before = assessGoLiveState_();",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-rollback-order",
    why: "回退先改前綴",
    file: "src/AdminTools.gs",
    find: "    const r1 = setConfigValue_(CONFIG_KEYS.DRY_RUN, 'TRUE', 'apiGoLiveRollback');",
    replace: "    setConfigValue_(CONFIG_KEYS.MAIL_SUBJECT_PREFIX, GO_LIVE_TEST_SUBJECT_PREFIX, 'apiGoLiveRollback');\n    const r1 = setConfigValue_(CONFIG_KEYS.DRY_RUN, 'TRUE', 'apiGoLiveRollback');",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-perm-self-remove",
    why: "可以把自己從可以修改移走",
    file: "src/AdminTools.gs",
    find: "  if (!me || next.editors.indexOf(me) === -1) {",
    replace: "  if (false) {",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-perm-email-check",
    why: "使用權限不驗證電郵",
    file: "src/AdminTools.gs",
    find: "  if (bad.length > 0) throw new Error('這幾個電郵格式不對：' + bad.join('、') + '。沒有改動任何東西。');",
    replace: "",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-perm-viewer-read",
    why: "只可查看的人看到使用權限",
    file: "src/AdminTools.gs",
    find: "  if (role !== 'EDITOR') throw new Error",
    replace: "  if (false) throw new Error",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-perm-write-all",
    why: "沒有改的也寫",
    file: "src/AdminTools.gs",
    find: "      if (a === b) return;",
    replace: "",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zd-excl-partial",
    why: "選了多個崗位只寫第一個",
    file: "src/WebAppExclusions.gs",
    find: ".filter(function (x, i, all) { return x && all.indexOf(x) === i; })",
    replace: ".filter(function (x, i, all) { return x && all.indexOf(x) === i; }).slice(0, 1)",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zg-trigger-always-ok",
    why: "上線前檢查「自動排程已安裝」永遠 ✔",
    file: "src/PreLaunchWeb.gs",
    find: "  add('自動排程已安裝', triggers.length > 0,",
    replace: "  add('自動排程已安裝', true,",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zg-reviewed-missing",
    why: "上線前檢查少了「時間表已看過」",
    file: "src/PreLaunchWeb.gs",
    find: "  add('自動寄信時間表已看過', !!reviewed,",
    replace: "  if (false) add('自動寄信時間表已看過', !!reviewed,",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "zf-base-small",
    why: "個人連結頁正文仍是小字",
    file: "src/ui/PersonalRoster.html",
    find: "  :root { --fs: 20px; }",
    replace: "  :root { --fs: 13px; }",
    tests: ["tests/round101_zf_fonts.test.js"]
  },
  {
    id: "zf-title-small",
    why: "標題人名沒有放大",
    file: "src/ui/PersonalRoster.html",
    find: "  h1.person-title { font-size: 1.6em;",
    replace: "  h1.person-title { font-size: 0.9em;",
    tests: ["tests/round101_zf_fonts.test.js"]
  },
  {
    id: "zf-title-inline",
    why: "人名和說明擠在同一行",
    file: "src/ui/PersonalRoster.html",
    find: "      <h1 class=\"person-title\"><strong><?= data.personName ?></strong> 專屬連結</h1>",
    replace: "      <h1 class=\"person-title\"><?= data.personName ?> 專屬連結</h1>",
    tests: ["tests/round101_zf_fonts.test.js"]
  },
  {
    id: "zf-table-small",
    why: "職事表表格太小",
    file: "src/ui/PersonalRoster.html",
    find: "  table { border-collapse: collapse; font-size: 0.8em; }",
    replace: "  table { border-collapse: collapse; font-size: 0.6em; }",
    tests: ["tests/round101_zf_fonts.test.js"]
  },
  {
    id: "zf-button-short",
    why: "〔提交〕按鈕太矮",
    file: "src/ui/PersonalRoster.html",
    find: "  .unav button { font: inherit; min-height: 48px;",
    replace: "  .unav button { font: inherit; min-height: 30px;",
    tests: ["tests/round101_zf_fonts.test.js"]
  },
  {
    id: "zf-scroll-page",
    why: "表格不在自己的框內捲動",
    file: "src/ui/PersonalRoster.html",
    find: "  .scroll { overflow-x: auto; max-width: 100%;",
    replace: "  .scroll { overflow-x: visible; max-width: none;",
    tests: ["tests/round101_zf_fonts.test.js"]
  },
  {
    id: "zf-toggle-default",
    why: "讀不到記錄時不是「大」",
    file: "src/ui/PersonalRoster.html",
    find: "      applyFont(stored === 'xl' ? 'xl' : 'large');",
    replace: "      applyFont(stored === 'large' ? 'large' : 'xl');",
    tests: ["tests/round101_zf_fonts.test.js"]
  },
  {
    id: "zf-toggle-notry",
    why: "讀 localStorage 沒有 try/catch",
    file: "src/ui/PersonalRoster.html",
    find: "      try { stored = window.localStorage.getItem(FONT_KEY); } catch (err) { stored = null; }",
    replace: "      stored = window.localStorage.getItem(FONT_KEY);",
    tests: ["tests/round101_zf_fonts.test.js"]
  },
  {
    id: "zf-admin-key",
    why: "幹事介面仍讀舊的「標準」記錄",
    file: "src/ui/Script.html",
    find: "  const FONT_SIZE_STORAGE_KEY = 'hwcRosterFontSize101';",
    replace: "  const FONT_SIZE_STORAGE_KEY = 'hwcRosterFontSize';",
    tests: ["tests/round101_zf_fonts.test.js"]
  },
  {
    id: "zf-sidebar-small",
    why: "試算表側欄仍有 11px 字",
    file: "src/ui/PreacherFillSidebar.html",
    find: "  .cell .status { font-size: 15px; margin-left: 6px; }",
    replace: "  .cell .status { font-size: 11px; margin-left: 6px; }",
    tests: ["tests/round101_zf_fonts.test.js"]
  },
  // 第一百零二輪批次 OA／OB／OC 組：寄出／公開職事表共用版面
  {
    id: "oa-missing-not-yellow",
    why: "未有人的格不是黃色",
    file: "src/RosterOutput.gs",
    find: "        bgs[ri][ci] = cell.kind === ROSTER_OUTPUT_CELL_KIND.MISSING\n          ? ROSTER_OUTPUT_MISSING_FILL : ROSTER_OUTPUT_MONTH_PALETTE[dc.paletteIndex].cell;",
    replace: "        bgs[ri][ci] = ROSTER_OUTPUT_MONTH_PALETTE[dc.paletteIndex].cell;",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-pending-blank",
    why: "講員未填（待確認）變成空白而不是黃色",
    file: "src/RosterOutput.gs",
    find: "    if (v === POST_EMPTY_DISPLAY.BLANK || v === POST_EMPTY_DISPLAY.NA) return { kind: ROSTER_OUTPUT_CELL_KIND.BLANK, text: '' };\n    return { kind: ROSTER_OUTPUT_CELL_KIND.MISSING, text: '' };",
    replace: "    return { kind: ROSTER_OUTPUT_CELL_KIND.BLANK, text: '' };",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-blank-yellow",
    why: "獻花／翻譯（BLANK）空白格變成黃色",
    file: "src/RosterOutput.gs",
    find: "    if (v === POST_EMPTY_DISPLAY.BLANK || v === POST_EMPTY_DISPLAY.NA) return { kind: ROSTER_OUTPUT_CELL_KIND.BLANK, text: '' };\n",
    replace: "",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-na-dash",
    why: "聖餐襄禮非首主日又寫「—」",
    file: "src/RosterOutput.gs",
    find: "  if (cls === GRID_CELL_CLASS.STRUCTURAL_NA) return { kind: ROSTER_OUTPUT_CELL_KIND.BLANK, text: '' };",
    replace: "  if (cls === GRID_CELL_CLASS.STRUCTURAL_NA) return { kind: ROSTER_OUTPUT_CELL_KIND.BLANK, text: '—' };",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-owner-dropped",
    why: "合堂由英語堂負責的格變成空白",
    file: "src/RosterOutput.gs",
    find: "    return owner ? { kind: ROSTER_OUTPUT_CELL_KIND.OWNER, text: owner } : { kind: ROSTER_OUTPUT_CELL_KIND.BLANK, text: '' };",
    replace: "    return { kind: ROSTER_OUTPUT_CELL_KIND.BLANK, text: '' };",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-palette-by-month",
    why: "顏色按月份而不是按季內第幾個月",
    file: "src/RosterOutput.gs",
    find: "paletteIndex: monthGroups.length % ROSTER_OUTPUT_MONTH_PALETTE.length };",
    replace: "paletteIndex: (month - 1) % ROSTER_OUTPUT_MONTH_PALETTE.length };",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-order-ignored",
    why: "不理 OutputOrder，用 DisplayOrder",
    file: "src/RosterOutput.gs",
    find: "    if (raw !== '' && raw !== null && raw !== undefined && !isNaN(Number(raw))) return Number(raw);",
    replace: "",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-blank-order-zero",
    why: "OutputOrder 留空當 0（排第一）而不是用 DisplayOrder",
    file: "src/RosterOutput.gs",
    find: "    return Number(post.displayOrder) || 0;\n  }\n  const idx",
    replace: "    return 0;\n  }\n  const idx",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-seed-order-swap",
    why: "種子次序錯（講員、翻譯對調）",
    file: "src/RosterOutput.gs",
    find: "  '主席', '報告', '講員', '翻譯', '讀經',",
    replace: "  '主席', '報告', '翻譯', '講員', '讀經',",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-special-no-label",
    why: "特別主日沒有括號標題",
    file: "src/RosterOutput.gs",
    find: "      label: String(Number(String(d).split('-')[2])) + (special ? '\\n(' + special + ')' : ''),",
    replace: "      label: String(Number(String(d).split('-')[2])),",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-no-month-merge",
    why: "月份沒有合併",
    file: "src/RosterOutput.gs",
    find: "    if (g.span > 1) merges.push({ row: 2, col: col, numRows: 1, numCols: g.span });\n",
    replace: "",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-no-slot-merge",
    why: "多人崗位名稱沒有合併",
    file: "src/RosterOutput.gs",
    find: "    if (slotCount > 1) merges.push({ row: r - slotCount, col: 1, numRows: slotCount, numCols: 1 });\n",
    replace: "",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-no-footer",
    why: "沒有頁腳",
    file: "src/RosterOutput.gs",
    find: "  values[footerRow - 1][0] = String(input.footerText || '');\n",
    replace: "",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-counts-tc-first",
    why: "服侍次數先列中文名",
    file: "src/RosterOutput.gs",
    find: "  return withEn.concat(tcOnly);",
    replace: "  return tcOnly.concat(withEn);",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-counts-row-major",
    why: "服侍次數橫排而不是直排",
    file: "src/RosterOutput.gs",
    find: "    values[i % perCol][Math.floor(i / perCol)] = formatServiceCountLine_(e);",
    replace: "    values[Math.floor(i / 3)][i % 3] = formatServiceCountLine_(e);",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-counts-case",
    why: "英文名排序分大小寫",
    file: "src/RosterOutput.gs",
    find: "    return cmp(String(a.nameEN).trim().toLowerCase(), String(b.nameEN).trim().toLowerCase()) || cmp(a.nameTC, b.nameTC);",
    replace: "    return cmp(String(a.nameEN).trim(), String(b.nameEN).trim()) || cmp(a.nameTC, b.nameTC);",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-counts-temp",
    why: "臨時幫手（沒有 PersonID）都計次數",
    file: "src/RosterOutput.gs",
    find: "    const id = String(a.personId || '').trim();\n    if (!id) return;\n",
    replace: "    const id = String(a.personId || '').trim() || String(a.personName || '');\n    if (!id) return;\n",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-counts-ignored",
    why: "ROSTER_OUTPUT_SHOW_COUNTS 關掉仍然有次數頁",
    file: "src/RosterOutput.gs",
    find: "  if (input.showCounts !== false) {",
    replace: "  if (true) {",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-hl-no-reset",
    why: "個人 highlight 上一個人的格不還原",
    file: "src/RosterOutput.gs",
    find: "    prev.setFontWeight('normal').setFontColor('#000000');\n",
    replace: "",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-hl-default-yellow",
    why: "個人 highlight 預設用黃色底",
    file: "src/Constants.gs",
    find: "  ROSTER_OUTPUT_HIGHLIGHT_STYLE: 'BOLD,#C00000,BORDER',\n",
    replace: "  ROSTER_OUTPUT_HIGHLIGHT_STYLE: 'BOLD,BG:#FFFF00',\n",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-freeze-col",
    why: "凍結崗位欄（標題被截斷）",
    file: "src/RosterOutput.gs",
    find: "    frozenRows: 3, frozenColumns: 0,",
    replace: "    frozenRows: 3, frozenColumns: 1,",
    tests: ["tests/round102_oa_roster_output.test.js","tests/public_roster_write.test.js"]
  },
  {
    id: "oa-pdf-gid",
    why: "PDF 只匯出第一張（沒有服侍次數頁）",
    file: "src/RosterOutput.gs",
    find: "    'format=pdf', 'size=A4', 'portrait=false', 'fitw=true',",
    replace: "    'format=pdf', 'gid=0', 'size=A4', 'portrait=false', 'fitw=true',",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-seed-overwrite",
    why: "補建 OutputOrder 覆寫幹事改過的次序",
    file: "src/RosterOutput.gs",
    find: "  if (anyFilled) return { needed: false, columnExists: true, fills: [] };\n",
    replace: "",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "ob-full-old-grid",
    why: "整季 PDF 仍然由 Roster_* 工作表匯出",
    file: "src/PdfExport.gs",
    find: "    const exported = exportRosterOutputPdfBlob_(ctx, fileName);\n    return { blob: exported.blob, fileName: fileName, retries: exported.retries };",
    replace: "    const exported = exportSheetAsPdfBlob_(SpreadsheetApp.getActiveSpreadsheet().getSheetByName(buildRosterSheetName_(quarterId, versionNo)), fileName);\n    return { blob: exported.blob, fileName: fileName, retries: exported.retries };",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "ob-public-old",
    why: "公開檔不經共用版面寫入",
    file: "src/PublicRoster.gs",
    find: "  writeRosterOutputToSpreadsheet_(spreadsheet, content);\n}",
    replace: "  spreadsheet.getSheets()[0].getRange(1, 1).setValue(content.title);\n}",
    tests: ["tests/public_roster_write.test.js","tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "ob-seed-not-called",
    why: "〔補建設定及範本〕沒有補 OutputOrder",
    file: "src/AdminTools.gs",
    find: "    const no = o.needed ? seedPostOutputOrder_(o) : 0;",
    replace: "    const no = 0;",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oc-no-status-check",
    why: "自我檢查不查狀態字",
    file: "src/PdfContentSelfCheck.gs",
    find: "      if (words.some(function (w) { return v.indexOf(w) !== -1; }) || ids.indexOf(v.trim()) !== -1) badText.push(",
    replace: "      if (false) badText.push(",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oc-no-yellow-check",
    why: "自我檢查不查黃色",
    file: "src/PdfContentSelfCheck.gs",
    find: "      if (isMissing !== isYellow || (isMissing && String(sm.values[r - 1][c - 1] || '') !== '')) yellow.push(",
    replace: "      if (false) yellow.push(",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oc-no-order-check",
    why: "自我檢查不查崗位次序",
    file: "src/PdfContentSelfCheck.gs",
    find: "  add('崗位次序跟 OutputOrder', model.postOrder.join(',') === order,",
    replace: "  add('崗位次序跟 OutputOrder', true,",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oc-no-hl-check",
    why: "自我檢查不查 highlight 格數",
    file: "src/PdfContentSelfCheck.gs",
    find: "      cells.length === expect.samplePersonCellCount && wrong.length === 0,",
    replace: "      wrong.length === 0,",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oc-sample-writes-sheet",
    why: "〔核對寄出版面〕寫 AuditLog（真實季度只准讀，不可以寫任何工作表）",
    file: "src/PdfContentSelfCheck.gs",
    find: "    // ⚠️ 刻意不寫 AuditLog：這個工具用於真實季度（例如 2026T3 只准讀）時，不可以寫入任何工作表。\n",
    replace: "    writeAuditLog_({ action: 'ROSTER_OUTPUT_SAMPLE', targetKey: q });\n",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-sheet-identity",
    why: "用 !== 比較 GAS 工作表（每次都是新物件）⇒ 公開檔全部工作表被刪、發佈失敗（第一百零二輪部署實測）",
    file: "src/RosterOutput.gs",
    find: "    if (keepIds.indexOf(s.getSheetId()) === -1) spreadsheet.deleteSheet(s);",
    replace: "    if (s !== rosterSheet && s !== countsSheet) spreadsheet.deleteSheet(s);",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-title-no-merge",
    why: "標題不合併 ⇒ 公開連結 /preview 截斷標題（第一百零二輪部署實測）",
    file: "src/RosterOutput.gs",
    find: "  if (titleSpan > 1) merges.push({ row: 1, col: 1, numRows: 1, numCols: titleSpan });\n",
    replace: "",
    tests: ["tests/round102_oa_roster_output.test.js", "tests/public_roster_write.test.js"]
  },
  {
    id: "oa-footer-no-merge",
    why: "頁腳不合併 ⇒ 公開連結 /preview 截斷頁腳（第一百零二輪部署實測）",
    file: "src/RosterOutput.gs",
    find: "  if (numCols > 1) merges.push({ row: footerRow, col: 1, numRows: 1, numCols: numCols });\n",
    replace: "",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-short-rows",
    why: "內容列太矮（24px）⇒ 表只佔半頁（第一百零二輪部署實測）",
    file: "src/RosterOutput.gs",
    find: "      rowHeights[r] = multiLine ? 46 : 32;",
    replace: "      rowHeights[r] = multiLine ? 38 : 24;",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-no-combined-label",
    why: "合堂主日沒有「(宣教月合堂)」標籤（第一百零二輪和樣本對照實測）",
    file: "src/RosterOutput.gs",
    find: "    specialTitleByDate: buildOutputDateTitleIndex_(quarterId, timezone),",
    replace: "    specialTitleByDate: buildDisplayTitleIndex_(quarterId, timezone),",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-combined-suffix",
    why: "合堂標籤沒有加「合堂」（浸禮 ⇒ 應該是「浸禮合堂」）",
    file: "src/RosterOutput.gs",
    find: "  return base.slice(-suffix.length) === suffix ? base : base + suffix;",
    replace: "  return base;",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "oa-counts-small-font",
    why: "服侍次數頁字太細（和樣本第 2 頁對照實測）",
    file: "src/RosterOutput.gs",
    find: "const ROSTER_OUTPUT_COUNTS_FONT_SIZE = 14;",
    replace: "const ROSTER_OUTPUT_COUNTS_FONT_SIZE = 11;",
    tests: ["tests/round102_oa_roster_output.test.js"]
  },
  {
    id: "pa-no-send-decisions",
    why: "〔儲存〕沒有連同確認窗的決定一次過送",
    file: "src/ui/ScriptZone1.html",
    find: "        cellDecisions: cellDecisions || []",
    replace: "        cellDecisions: []",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-not-deferred",
    why: "確認窗照舊每勾一格即時寫（會排長隊、撞鎖）",
    file: "src/ui/ScriptZone1.html",
    find: "        deferred: true,\n",
    replace: "        deferred: false,\n",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-backend-no-record",
    why: "後端沒有在同一個鎖之內先記錄決定",
    file: "src/WebAppSaveConfirm.gs",
    find: "    recordCellDecisions_(quarterId, input.cellDecisions, 'apiSaveAndConfirmExecute');",
    replace: "    void input.cellDecisions;",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-deferred-sends",
    why: "deferred 都照樣即時呼叫伺服器",
    file: "src/ui/Script.html",
    find: "        if (deferred) { note.textContent = ''; return; }",
    replace: "        if (false) { note.textContent = ''; return; }",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-no-coalesce",
    why: "正在排隊的決定沒有合併，連續勾 40 格叫 40 次",
    file: "src/ui/Script.html",
    find: "      const batch = decisionPending_;\n      decisionPending_ = [];",
    replace: "      const batch = decisionPending_.splice(0, 1);",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-no-top-check-all",
    why: "〔全部勾選〕只在清單最底",
    file: "src/ui/Script.html",
    find: "      buildCheckAll().reverse().forEach((n) => nodes.unshift(n));\n",
    replace: "",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-no-uncheck-all",
    why: "全部已勾都不可以〔全部取消〕",
    file: "src/ui/Script.html",
    find: "        if (boxes.every((b) => b.cb.checked)) {\n          confirmBox.hidden = true;",
    replace: "        if (false) {\n          confirmBox.hidden = true;",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-no-saved-note",
    why: "記住之後沒有說「已記錄」",
    file: "src/ui/Script.html",
    find: "          note.textContent = '　已記錄';",
    replace: "          note.textContent = '';",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-esc-closes-select",
    why: "下拉選單按 Esc 連整個窗一起關",
    file: "src/ui/Script.html",
    find: "    if (tag === 'SELECT' || tag === 'TEXTAREA') return false;",
    replace: "    if (tag === 'TEXTAREA') return false;",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-boot-esc-raw",
    why: "Esc 處理沒有經 escClosesModal()",
    file: "src/ui/ScriptBoot.html",
    find: "if (e.key === 'Escape' && modalOpen && escClosesModal(e)) requestCloseModal();",
    replace: "if (e.key === 'Escape' && modalOpen) requestCloseModal();",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pb-carried-reported",
    why: "上一版帶過來的系統格照樣報「不由系統排」",
    file: "src/FineTune.gs",
    find: "        && isNoAutoGenerateViolation_(post, sourceOf(cell))\n        && !isCarriedOverFromBase_(cell, originalOf(cell))) {",
    replace: "        && isNoAutoGenerateViolation_(post, sourceOf(cell))) {",
    tests: ["tests/round104_pb_carried_no_auto.test.js"]
  },
  {
    id: "pb-fine-tuned-carried",
    why: "系統今次試放的格當成帶過來",
    file: "src/FineTune.gs",
    find: "  if (cell.assignSource === ASSIGN_SOURCE.FINE_TUNED) return false;\n",
    replace: "",
    tests: ["tests/round104_pb_carried_no_auto.test.js"]
  },
  {
    id: "pb-any-person-carried",
    why: "換了人都當成帶過來",
    file: "src/FineTune.gs",
    find: "  return String(original.personId || '') === String(cell.personId);",
    replace: "  return true;",
    tests: ["tests/round104_pb_carried_no_auto.test.js"]
  },
  {
    id: "pc-reset-note-narrow",
    why: "重設之後第一欄仍然是崗位欄的闊度，/preview 截斷句子",
    file: "src/PublicRoster.gs",
    find: "  sheet.setColumnWidth(1, PUBLIC_ROSTER_RESET_NOTE_WIDTH_PX);\n",
    replace: "",
    tests: ["tests/round104_pc_reset_note.test.js"]
  },
  {
    id: "pc-reset-note-no-wrap",
    why: "「已重設」那一格不換行",
    file: "src/PublicRoster.gs",
    find: "  ).setFontWeight('bold').setWrap(true);",
    replace: "  ).setFontWeight('bold');",
    tests: ["tests/round104_pc_reset_note.test.js"]
  },
  {
    id: "pc-reset-note-too-small",
    why: "加闊得不夠，整句放不下",
    file: "src/PublicRoster.gs",
    find: "const PUBLIC_ROSTER_RESET_NOTE_WIDTH_PX = 900;",
    replace: "const PUBLIC_ROSTER_RESET_NOTE_WIDTH_PX = 200;",
    tests: ["tests/round104_pc_reset_note.test.js"]
  },
  {
    id: "pd-suggest-old-name",
    why: "系統調整提示仍然叫人按「儲存我的修改」",
    file: "src/SuggestionSheet.gs",
    find: "'或者按第 2 步的〔儲存〕，確認窗內有〔立即加入這個人〕'",
    replace: "'或者按「儲存我的修改」，那裏有〔立即加入這個人〕'",
    tests: ["tests/round104_pd_button_names.test.js"]
  },
  {
    id: "pd-rollback-old-name",
    why: "回到上一個版本仍然叫人按「儲存我的修改」",
    file: "src/ui/ScriptRollback.html",
    find: "先按第 2 步的〔儲存〕，再回來按這個按鈕。",
    replace: "先按「儲存我的修改」，再回來按這個按鈕。",
    tests: ["tests/round104_pd_button_names.test.js"]
  },
  {
    id: "pd-resend-old-name",
    why: "回退之後仍然叫人按「改動後重發」",
    file: "src/ui/ScriptRollback.html",
    find: "'記得在第 3 步按〔變動的人〕通知他們。'",
    replace: "'記得按「改動後重發」通知他們。'",
    tests: ["tests/round104_pd_button_names.test.js"]
  },
  {
    id: "pd-dash-old-name",
    why: "狀態卡仍然叫人按「生成初稿」",
    file: "src/WebAppDashboard.gs",
    find: "'還未生成初稿。按下面第 1 步的生成按鈕。'",
    replace: "'還未生成初稿。按下面的「生成初稿」。'",
    tests: ["tests/round104_pd_button_names.test.js"]
  },
  {
    id: "pd-lock-old-name",
    why: "〔儲存〕的鎖名稱仍然是「儲存我的修改」",
    file: "src/WebAppSaveConfirm.gs",
    find: "  return withMutationLock_('儲存', function () {\n    return apiSaveAndConfirmExecute_locked_",
    replace: "  return withMutationLock_('儲存我的修改', function () {\n    return apiSaveAndConfirmExecute_locked_",
    tests: ["tests/round104_pd_button_names.test.js"]
  },
  {
    id: "pa-close-no-flush",
    why: "不儲存就關確認窗，勾了的格靜靜不見",
    file: "src/ui/Script.html",
    find: "    if (typeof flushDeferredDecisions_ === 'function') flushDeferredDecisions_();   // 測試只載入部分函式時沒有這一支\n    el('modalBackdrop').hidden = true;",
    replace: "    el('modalBackdrop').hidden = true;",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-no-deferred-source",
    why: "確認窗沒有登記未送出的決定",
    file: "src/ui/ScriptZone1.html",
    find: "    if (decisions) deferredDecisionSource_ = () => decisions.pendingPayloads();\n",
    replace: "",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-fixit-no-await",
    why: "〔請系統幫我調整〕不等勾選寫入就開調整",
    file: "src/ui/ScriptZone1.html",
    find: "      await flushDeferredDecisions_();\n      closeModal();\n      openBuildSuggestion();",
    replace: "      closeModal();\n      openBuildSuggestion();",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pa-save-double-send",
    why: "〔儲存〕之後關窗又再寫一次決定",
    file: "src/ui/ScriptZone1.html",
    find: "    const saveBtn = button('儲存', () => executeSaveAndConfirm(takeDeferredDecisions_()), '');",
    replace: "    const saveBtn = button('儲存', () => executeSaveAndConfirm(decisions ? decisions.pendingPayloads() : []), '');",
    tests: ["tests/round104_pa_decisions_save.test.js"]
  },
  {
    id: "pd-permalink-old-name",
    why: "永久連結說明仍然寫「儲存我的修改」",
    file: "src/WebAppMainFlow.gs",
    find: "它永遠指向你最近一次按〔儲存〕的版本。'",
    replace: "它永遠指向你最近一次「儲存我的修改」的版本。'",
    tests: ["tests/round104_pd_button_names.test.js"]
  },
  {
    id: "ra-preferred-not-first",
    why: "指定寄信電郵沒有優先",
    file: "src/SheetReader.gs",
    find: "  const preferred = preferredPersonEmail_(row);\n  if (preferred) return preferred;\n",
    replace: "",
    tests: ["tests/round105_ra_preferred_email.test.js"]
  },
  {
    id: "ra-save-wrong-column",
    why: "指定寄信電郵寫錯欄（寫到補填）",
    file: "src/ManualEmail.gs",
    find: "    const column = e.preferred ? M.PREFERRED_EMAIL : M.MANUAL_EMAIL;",
    replace: "    const column = M.MANUAL_EMAIL;",
    tests: ["tests/round105_ra_preferred_email.test.js"]
  },
  {
    id: "ra-audit-wrong-action",
    why: "指定寄信電郵的 AuditLog 動作不對",
    file: "src/ManualEmail.gs",
    find: "      action: e.preferred ? PREFERRED_EMAIL_AUDIT_ACTION : MANUAL_EMAIL_AUDIT_ACTION,",
    replace: "      action: MANUAL_EMAIL_AUDIT_ACTION,",
    tests: ["tests/round105_ra_preferred_email.test.js"]
  },
  {
    id: "ra-view-no-preferred",
    why: "畫面沒有列出已設定的指定寄信電郵",
    file: "src/ManualEmail.gs",
    find: "        preferredList.push({ personId: personId, nameTC: nameTC, preferredEmail: preferred, posts: posts[personId] || '' });",
    replace: "        void preferred;",
    tests: ["tests/round105_ra_preferred_email.test.js"]
  },
  {
    id: "ra-ui-no-add-row",
    why: "「加一位」沒有送出",
    file: "src/ui/ScriptZone2.html",
    find: "    return manualEmailInputs_.filter(manualEmailChanged_).concat(preferredEmailAdds_.filter(preferredAddDirty_))\n      .map(",
    replace: "    return manualEmailInputs_.filter(manualEmailChanged_)\n      .map(",
    tests: ["tests/round105_ra_preferred_email.test.js"]
  },
  {
    id: "ra-audience-no-flag",
    why: "季前資料／申報連結收件人沒有指定電郵標記",
    file: "src/SendAudience.gs",
    find: "      preferred: usesPreferredEmail_(row) };",
    replace: "      preferred: false };",
    tests: ["tests/round105_ra_preferred_email.test.js"]
  },
  {
    id: "rc-viewer-can-decide",
    why: "只可查看的人的確認按鈕不是灰色",
    file: "src/ui/ScriptZone3.html",
    find: "    const canDecide = !!d.canDecide;",
    replace: "    const canDecide = true;",
    tests: ["tests/round105_rc_viewer_confirm.test.js"]
  },
  {
    id: "rc-editor-not-confirmer",
    why: "可以修改的人（辦公室帳戶）不算確認者",
    file: "src/WebApp.gs",
    find: "    isConfirmer: !!email && (role === WEBAPP_ROLE.EDITOR || confirmers.indexOf(email) !== -1) };",
    replace: "    isConfirmer: !!email && confirmers.indexOf(email) !== -1 };",
    tests: ["tests/round105_rc_viewer_confirm.test.js"]
  },
  {
    id: "rc-viewer-text-old",
    why: "〔使用權限〕說明句沒有寫只可查看的人看得到申報",
    file: "src/AdminTools.gs",
    find: "  viewers: '只可查看：打開幹事介面看狀態、職事表預覽及事奉人員申報（〔不能服侍的日期〕最上面的確認畫面），所有會改動的按鈕（包括〔確認申請〕〔不確認〕）都是灰色，看不到任何打開主試算表的按鈕或連結。',",
    replace: "  viewers: '只可查看：打開幹事介面看狀態及職事表預覽，所有會改動的按鈕都是灰色，看不到任何打開主試算表的按鈕或連結。',",
    tests: ["tests/round105_rc_viewer_confirm.test.js"]
  },
  {
    id: "re-grid-only-ignored",
    why: "舊版本新的一格填了名字被靜靜忽略",
    file: "src/FineTune.gs",
    find: "  const manualState = context.original.concat(extraCells).map(function (a) {",
    replace: "  const manualState = context.original.map(function (a) {",
    tests: ["tests/round105_re_slot_count.test.js"]
  },
  {
    id: "re-extra-blank-added",
    why: "新的一格空白都加入（多出空格）",
    file: "src/FineTune.gs",
    find: "    if (normalizeOverlayCellText_(context.gridValues[key], context.gridRender.labels) === '') return;\n",
    replace: "",
    tests: ["tests/round105_re_slot_count.test.js"]
  },
  {
    id: "re-extra-beyond-slot",
    why: "序號超過 SlotCount 的格都加入",
    file: "src/FineTune.gs",
    find: "      || !slotCountByPostId[parts[1]] || !(slotIndex >= 1 && slotIndex <= slotCountByPostId[parts[1]])) return;",
    replace: "      || !slotCountByPostId[parts[1]]) return;",
    tests: ["tests/round105_re_slot_count.test.js"]
  },
  {
    id: "rh-alloc-no-pad",
    why: "新 PersonID 沒有補零（P90）",
    file: "src/WebAppPeople.gs",
    find: "  return formatPersonIdNumber_(candidate);\n}",
    replace: "  return 'P' + candidate;\n}",
    tests: ["tests/round105_rh_person_id.test.js"]
  },
  {
    id: "rh-history-changed",
    why: "歷史紀錄用過的 PersonID 照樣改",
    file: "src/PersonIdFormat.gs",
    find: "          (isHistory ? byFrom[s.fromId].history : byFrom[s.fromId].cells).push(cell);",
    replace: "          byFrom[s.fromId].cells.push(cell);",
    tests: ["tests/round105_rh_person_id.test.js"]
  },
  {
    id: "rh-seed-no-apply",
    why: "〔補建設定及範本〕沒有執行 PersonID 修正",
    file: "src/AdminTools.gs",
    find: "    const npid = pid.renames.length ? applyPersonIdNormalize_(pid) : 0;",
    replace: "    const npid = 0;",
    tests: ["tests/round105_rh_person_id.test.js"]
  },
  {
    id: "rh-list-not-split",
    why: "逗號清單內的 PersonID 沒有換",
    file: "src/PersonIdFormat.gs",
    find: "  if (s.indexOf(',') === -1 && s.indexOf('，') === -1) return value;",
    replace: "  return value;",
    tests: ["tests/round105_rh_person_id.test.js"]
  },
  {
    id: "rb-auto-default-on",
    why: "Config 未有 UNAVAILABLE_INVITE_AUTO 時當作開：上線前就會自動寄申報信",
    file: "src/UnavailableSchedule.gs",
    find: "return getConfig_(CONFIG_KEYS.UNAVAILABLE_INVITE_AUTO, false) === true;",
    replace: "return getConfig_(CONFIG_KEYS.UNAVAILABLE_INVITE_AUTO, true) !== false;",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-from-quarter-ignored",
    why: "不理會開始季度：2027T1 也會自動寄",
    file: "src/UnavailableSchedule.gs",
    find: "  return !from || id >= from;",
    replace: "  return true;",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-invite-days-off",
    why: "申報連結的日子算錯（生成日前 7 日）",
    file: "src/UnavailableSchedule.gs",
    find: "    inviteDate: g ? shiftDateString_(g, -inviteDays) : '',",
    replace: "    inviteDate: g ? shiftDateString_(g, -listConfirmDays) : '',",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-deadline-old",
    why: "時間表季度的截止日仍然用生成日前 7 日",
    file: "src/UnavailableSchedule.gs",
    find: "  if (isUnavailableScheduleActive_(quarterId)) return generateDate;",
    replace: "  if (false) return generateDate;",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-invite-repeats",
    why: "申報連結每日重複寄",
    file: "src/UnavailableSchedule.gs",
    find: "audience.recipients.filter(function (r) { return !inv.received[r.personId]; })",
    replace: "audience.recipients.slice()",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-remind-all",
    why: "提醒寄給所有人（包括已申報、已按「沒有」的人）",
    file: "src/UnavailableSchedule.gs",
    find: "  return (recipients || []).filter(function (r) { return !replied[r.personId]; });",
    replace: "  return (recipients || []).slice();",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-none-ignored",
    why: "按了「沒有」的人仍然收到提醒",
    file: "src/UnavailableSchedule.gs",
    find: "  Object.keys(noneReplies || {}).forEach(function (id) { replied[id] = true; });",
    replace: "",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-closed-repeats",
    why: "申報期已完結通知每日重複寄",
    file: "src/UnavailableSchedule.gs",
    find: "  if (invitedNow && today >= s.deadline && !hasUnavailableScheduleRecord_(UNAVAILABLE_WINDOW_CLOSED_AUDIT_ACTION, quarterId)) {",
    replace: "  if (invitedNow && today >= s.deadline) {",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-dry-run-counts-live",
    why: "模擬過（DRY_RUN）的步驟上線之後當作已寄，永遠不會真正寄出",
    file: "src/UnavailableSchedule.gs",
    find: "    return dryNow && parts[0] === 'AUTO' && outcome === 'DRY_RUN';",
    replace: "    return parts[0] === 'AUTO' && outcome === 'DRY_RUN';",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-has-version-ignored",
    why: "已有版本仍然寄申報信",
    file: "src/UnavailableSchedule.gs",
    find: "  if (findLatestVersionNo_(quarterId) >= 0) return [row('UNAVAILABLE_SCHEDULE', 'SKIP', 'HAS_VERSION')];",
    replace: "",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-quiet-after-deadline",
    why: "截止日之後的申報也不逐次通知",
    file: "src/UnavailableSchedule.gs",
    find: "  return String(submittedDay || '') < generateDate;",
    replace: "  return String(submittedDay || '') <= '9999';",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-none-other-quarter",
    why: "可以回覆頁面上沒有的季度",
    file: "src/UnavailableSchedule.gs",
    find: "  if (!q || open.indexOf(q) === -1) return { ok: false, message: '這一季已經不可以回覆。', view: view() };",
    replace: "",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-none-cannot-undo",
    why: "〔取消〕沒有作用",
    file: "src/ui/PersonalRoster.html",
    find: "undo.addEventListener('click', function () { call('none', [q.quarterId, false], view); });",
    replace: "undo.addEventListener('click', function () { call('none', [q.quarterId, true], view); });",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-trigger-not-called",
    why: "每日檢查沒有呼叫申報時間表",
    file: "src/Trigger.gs",
    find: "          runUnavailableScheduleSteps_(row, today, config, isDryRun).forEach(function (r) { report.push(r); });",
    replace: "          [].forEach(function (r) { report.push(r); });",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-prelaunch-missing",
    why: "上線前檢查沒有 UNAVAILABLE_INVITE_AUTO 一項",
    file: "src/PreLaunchWeb.gs",
    find: "  add('申報時間表自動化（UNAVAILABLE_INVITE_AUTO）已開', autoInvite,",
    replace: "  add('（略）', autoInvite,",
    tests: ["tests/round105_rb_unavailable_schedule.test.js","tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "rb-timetable-no-remind",
    why: "時間表沒有截止日前提醒的日子",
    file: "src/AdminTools.gs",
    find: "        { label: '截止日前提醒', date: orTbd(s.remindDate),",
    replace: "        { label: '截止日前提醒', date: orTbd(''),",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-confirm-none-hidden",
    why: "確認畫面沒有列出回覆「沒有」的人",
    file: "src/PersonalUnavailable.gs",
    find: "    view.noneReplies = listUnavailableNoneReplyGroups_(readUnavailableNoneReplies_(), names);",
    replace: "    view.noneReplies = [];",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rb-preseason-days-old",
    why: "時間表開着時季前資料仍然在生成日前 14 日寄",
    file: "src/PreseasonPack.gs",
    find: "    daysBefore: preseasonDaysBeforeFor_(quarterId),",
    replace: "    daysBefore: Number(getConfig_(CONFIG_KEYS.PRESEASON_DAYS_BEFORE, 14)),",
    tests: ["tests/round105_rb_unavailable_schedule.test.js"]
  },
  {
    id: "rd-outside-ignored",
    why: "組合週以外成員照樣做組合崗位",
    file: "src/PostTeams.gs",
    find: "        if (!onTeamDate) {\n          const id = member.level",
    replace: "        if (false) {\n          const id = member.level",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-outside-level-soft",
    why: "HARD 成員當成 SOFT：組合週以外仍然會被排",
    file: "src/PostTeams.gs",
    find: "          const id = member.level === POST_TEAM_LEVELS.HARD ? RULE_IDS.TEAM_OUTSIDE_HARD : RULE_IDS.TEAM_OUTSIDE_SOFT;",
    replace: "          const id = RULE_IDS.TEAM_OUTSIDE_SOFT;",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-handoff-none",
    why: "組合週人手足夠時音響也不交給另一位",
    file: "src/PostTeams.gs",
    find: "        } else if (post.postId === plan.handoff[team.teamId] && isRuleEnabledAllowingDefault_(rules, RULE_IDS.TEAM_HANDOFF)) {",
    replace: "        } else if (false) {",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-team-week-none",
    why: "組合週其他人可以隨便做組合崗位",
    file: "src/PostTeams.gs",
    find: "        if (holder && (state.weekByPost[post.postId] || []).indexOf(holder.personId) === -1) {",
    replace: "        if (false) {",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-plan-unavail",
    why: "組合週選了成員申報不能服侍的日子",
    file: "src/PostTeams.gs",
    find: "      if (isPersonUnavailable_(m.personId, d, postId, context.unavailable || [])) { add('UNAVAILABLE'); return false; }\n",
    replace: "",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-plan-per-month",
    why: "每月組合週多過 PerMonth",
    file: "src/PostTeams.gs",
    find: "      for (let n = 0; n < team.perMonth; n++) {",
    replace: "      for (let n = 0; n < team.perMonth + 1; n++) {",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-plan-reserved",
    why: "組合週選了成員預先安排了領詩的日子",
    file: "src/PostTeams.gs",
    find: "    if (reserved) { add('PREASSIGNED', pre[reserved].postId); return; }\n",
    replace: "",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-singer-ignored",
    why: "協唱在領詩的日子照樣被排",
    file: "src/PostTeams.gs",
    find: "      const entry = backingSingerEntryFor_(ctx, personId, leaders);",
    replace: "      const entry = null;",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-singer-reverse",
    why: "先排了協唱再排領詩不算違反",
    file: "src/PostTeams.gs",
    find: "        if ((state.weekByPerson[e.singerId] || []).length === 0) return;",
    replace: "        return;",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-singer-level-soft",
    why: "HARD 協唱當成 SOFT：沒有人時仍然排他",
    file: "src/PostTeams.gs",
    find: "        const id = entry.level === POST_TEAM_LEVELS.HARD ? RULE_IDS.BACKING_SINGER_HARD : RULE_IDS.BACKING_SINGER_SOFT;",
    replace: "        const id = RULE_IDS.BACKING_SINGER_SOFT;",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-choir-allowed-off",
    why: "詩班獻詩日的例外沒有作用",
    file: "src/ChoirRule.gs",
    find: "  if (postId && ctx.choirSundayAllowed && ctx.choirSundayAllowed[personId + ':' + postId]) return false;",
    replace: "",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-choir-allowed-any",
    why: "例外變成所有崗位都不受限制",
    file: "src/ChoirRule.gs",
    find: "  if (postId && ctx.choirSundayAllowed && ctx.choirSundayAllowed[personId + ':' + postId]) return false;",
    replace: "  if (postId && ctx.choirSundayAllowed && Object.keys(ctx.choirSundayAllowed).some(function (k) { return k.indexOf(personId + ':') === 0; })) return false;",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-check-together-some",
    why: "只要一位成員在就當組合週",
    file: "src/PostTeams.gs",
    find: "      if (isFullTeamServing_(team, postsOf)) return;   // 組合週",
    replace: "      if (team.members.some(function (m) { return isFullTeamServing_({ members: [m] }, postsOf); })) return;   // 組合週",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-check-singer-off",
    why: "儲存檢查不查協唱",
    file: "src/PostTeams.gs",
    find: "        (byDatePerson[d + '|' + e.singerId] || []).forEach(function (c) {",
    replace: "        [].forEach(function (c) {",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-finetune-missing",
    why: "儲存、調整不檢查組合／協唱",
    file: "src/FineTune.gs",
    find: "  findTeamAndSingerConflicts_(state, context).forEach(function (x) { add(x.cell, x.ruleId, x.reason); });",
    replace: "",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-verify-soft-in",
    why: "核對職事表把「盡量」的也當成一定要遵守",
    file: "src/Verify.gs",
    find: "    if (RULE_DEFAULT_LEVELS[x.ruleId] !== RULE_LEVELS.HARD) return;",
    replace: "",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-repair-guard-off",
    why: "補空格可以令組合／協唱違規變多",
    file: "src/StaffingCheck.gs",
    find: "  if (!teamAndSingerNotWorse_(context, cells, next)) {",
    replace: "  if (false) {",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-gen-not-called",
    why: "生成器不檢查組合／協唱",
    file: "src/Generator.gs",
    find: "  evaluateTeamAndSingerViolations_(personId, state).forEach(function (v) { violations.push(v); });",
    replace: "",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-gen-no-plan",
    why: "生成器沒有組合週計劃",
    file: "src/Generator.gs",
    find: "          assignments: assignments,\n          teamPlan: teamPlan\n",
    replace: "          assignments: assignments,\n          teamPlan: null\n",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-normalize-all-hard",
    why: "OutsideTeamLevel=SOFT 讀成 HARD",
    file: "src/PostTeams.gs",
    find: "    const level = String(r[T.OUTSIDE_TEAM_LEVEL] || '').trim().toUpperCase() === POST_TEAM_LEVELS.SOFT ? POST_TEAM_LEVELS.SOFT : POST_TEAM_LEVELS.HARD;",
    replace: "    const level = POST_TEAM_LEVELS.HARD;",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-active-blank-off",
    why: "Active 空白當成停用",
    file: "src/PostTeams.gs",
    find: "  if (value === '' || value === null || value === undefined) return true;",
    replace: "  if (value === '' || value === null || value === undefined) return false;",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-seed-no-sheets",
    why: "〔補建設定及範本〕沒有建立 PostTeams／WorshipBackingSingers",
    file: "src/AdminTools.gs",
    find: "    const sheetsCreated = ensureRuleDataSheets_();",
    replace: "    const sheetsCreated = [];",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-review-max-hard",
    why: "規則審閱表把每季上限寫成一定要遵守",
    file: "src/RuleReview.gs",
    find: "        : '到了這個數目之後，系統盡量不再排他；人手不足、有需要時可以超過（不是一定要遵守的規則）。')",
    replace: "        : '超過這個數目之後，系統就不會再排他。')",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rd-handoff-needs-three",
    why: "兼兩個崗位的成員沒有可以交出去的崗位",
    file: "src/PostTeams.gs",
    find: "    if (own.length >= 2) {",
    replace: "    if (own.length >= 3) {",
    tests: ["tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rg-teams-always-ok",
    why: "上線前檢查：組合未填也當已填",
    file: "src/PreLaunchWeb.gs",
    find: "  add('影音組合（PostTeams）已填而且沒有問題', nTeams > 0 && !!check && teamIssues === 0,",
    replace: "  add('影音組合（PostTeams）已填而且沒有問題', true,",
    tests: ["tests/round105_rg_prelaunch.test.js"]
  },
  {
    id: "rg-singers-missing",
    why: "上線前檢查沒有協唱一項",
    file: "src/PreLaunchWeb.gs",
    find: "  add('協唱（WorshipBackingSingers）已填而且沒有問題', nSingers > 0 && !!check && singerIssues === 0,",
    replace: "  add('（略）', nSingers > 0 && !!check && singerIssues === 0,",
    tests: ["tests/round105_rg_prelaunch.test.js"]
  },
  {
    id: "rg-preferred-zero",
    why: "指定寄信電郵人數永遠寫 0",
    file: "src/PreLaunchWeb.gs",
    find: "  try { nPreferred = Object.keys(readPreferredEmailPersonIds_()).length; } catch (err) { nPreferred = -1; }",
    replace: "  nPreferred = 0;",
    tests: ["tests/round105_rg_prelaunch.test.js"]
  },
  {
    id: "rg-plan-no-sheets",
    why: "〔補建設定及範本〕比對沒有列出未建立的工作表",
    file: "src/AdminTools.gs",
    find: "    sheetsMissing: sheetsMissing,",
    replace: "    sheetsMissing: [],",
    tests: ["tests/round105_rg_prelaunch.test.js","tests/round105_rd_team_rules.test.js"]
  },
  {
    id: "rg-ensure-overwrites",
    why: "再補建一次會清掉已填的內容",
    file: "src/PostTeams.gs",
    find: "  if (!sheet) { sheet = ss.insertSheet(name); created = true; }",
    replace: "  if (sheet) { ss.deleteSheet(sheet); sheet = null; }\n  if (!sheet) { sheet = ss.insertSheet(name); created = true; }",
    tests: ["tests/round105_rg_prelaunch.test.js"]
  },
  {
    id: "qb-fresh-hardcoded",
    why: "說明又寫死「報告限堂委、當值堂委限堂委或執事」",
    file: "src/FreshEnvironmentCheck.gs",
    find: "教會規則 1／2（崗位的身分要求，例如報告、當值堂委）不會生效",
    replace: "教會規則 1／2（報告限堂委、當值堂委限堂委或執事）不會生效",
    tests: ["tests/round108_qb_role_wording.test.js"]
  },
  {
    id: "qb-verify-hardcoded",
    why: "核對報告組名又寫死舊身分組合",
    file: "src/Verify.gs",
    find: "違反身分限制（崗位的身分要求 RequiredRoles）",
    replace: "違反身分限制（規則 1／2：報告限堂委、當值堂委限堂委或執事）",
    tests: ["tests/round108_qb_role_wording.test.js"]
  },
  {
    id: "qb-zone3-hardcoded",
    why: "沒有身分名單的提示又寫死舊規則",
    file: "src/ui/ScriptZone3.html",
    find: "各崗位的身分要求（Posts 工作表的 RequiredRoles，例如報告、當值堂委）不會生效。",
    replace: "「報告限堂委」「當值堂委限堂委或執事」這兩條規則不會生效。",
    tests: ["tests/round108_qb_role_wording.test.js"]
  },
  {
    id: "qb-postseed-hardcoded",
    why: "補建 Posts 欄位說明又寫死哪個崗位填甚麼",
    file: "src/PostSeed.gs",
    find: "        + '　有身分要求的崗位（例如報告、當值堂委）→ 按教會現時的規定填所需身分代號（'",
    replace: "        + '　當值堂委 → COMMITTEE,DEACON（堂委或執事）\n'\n        + '　報告 → 按教會現時的規定填所需身分代號（'",
    tests: ["tests/round108_qb_role_wording.test.js"]
  },
  {
    id: "qb-roles-seed-hardcoded",
    why: "補建身分名單說明又寫死哪個崗位填甚麼",
    file: "src/Roles.gs",
    find: "為有身分要求的崗位（例如報告、當值堂委）填所需身分代號，",
    replace: "為「報告」填 COMMITTEE、當值堂委 → COMMITTEE,DEACON（堂委或執事），",
    tests: ["tests/round108_qb_role_wording.test.js"]
  },
  {
    id: "qb-rulereview-hardcoded",
    why: "規則審閱表又寫死「報告由堂委或執事擔任」",
    file: "src/RuleReview.gs",
    find: "報告由符合崗位身分要求的人擔任，",
    replace: "報告由堂委或執事擔任，",
    tests: ["tests/round108_qb_role_wording.test.js"]
  },
  {
    id: "sa-no-budget-stop",
    why: "寄出沒有時間預算（一直寄到超時）",
    file: "src/SendBatch.gs",
    find: "  return elapsed + avg > budgetMs;",
    replace: "  return false;",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-resume-resends-all",
    why: "續寄重新寄給這一批已寄的人",
    file: "src/Mailer.gs",
    find: "  const todo = allRecipients.filter(function (r) { return !batch.processed[sendRecipientKey_(r)]; });",
    replace: "  const todo = allRecipients.slice();",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-stage-adv-early",
    why: "正式發出未寄完就推進 Stage",
    file: "src/FiveStageCore.gs",
    find: "  // 第一百零九輪批次 SA 組：未寄完 ⇒ 不推進 Stage、不做副本；全部寄完那一段才做\n  if (result.incomplete) return result;\n",
    replace: "",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-no-version-check",
    why: "續寄時版本變了照寄",
    file: "src/SendBatch.gs",
    find: "    if (Number(p.versionNo) !== Number(versionNo)) {",
    replace: "    if (false) {",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-no-list-check",
    why: "續寄時名單變了照寄",
    file: "src/SendBatch.gs",
    find: "    if (!cmp.same) {",
    replace: "    if (false) {",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-no-pending-block",
    why: "未寄完期間可以另開一批（重複寄）",
    file: "src/SendBatch.gs",
    find: "  if (existing) {",
    replace: "  if (false) {",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-never-incomplete",
    why: "到了預算停下來卻當作寄完（寫 AuditLog、推進 Stage）",
    file: "src/Mailer.gs",
    find: "  if (remaining > 0) return buildIncompleteSendResult_(batch, outcomes.length, remaining, isDryRun, startedAt);",
    replace: "",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-makeup-not-seen",
    why: "中途補寄過的人，續寄時再寄一次",
    file: "src/SendBatch.gs",
    find: "    if (!isNaN(at) && at >= Number(record.startedAtMs || 0) - 60000) out[key] = true;",
    replace: "",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-trigger-resume",
    why: "續寄可以由自動排程觸發",
    file: "src/SendBatch.gs",
    find: "    if (typeof AUTOMATION_TRIGGER_CONTEXT_ACTIVE !== 'undefined' && AUTOMATION_TRIGGER_CONTEXT_ACTIVE) {",
    replace: "    if (false) {",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-ui-no-continue",
    why: "介面收到未寄完不接着寄",
    file: "src/ui/Script.html",
    find: "    while (r && r.incomplete && r.batchId) {",
    replace: "    while (false) {",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-resend-no-budget",
    why: "變動的人沒有時間預算",
    file: "src/ResendFlow.gs",
    find: "    if (shouldStopForSendBudget_(startedAt, loopStartedAt, outcomes.length, Date.now(), budgetMs)) break;",
    replace: "",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sb-no-gap-filter",
    why: "不核對是否緊接這一季（隔季的主日當上一週）",
    file: "src/Generator.gs",
    find: "    return gap > 0 && gap <= maxGap;",
    replace: "    return gap > 0;",
    tests: ["tests/round109_sb_prior_weeks.test.js"]
  },
  {
    id: "sb-no-note",
    why: "資料不足時沒有提示",
    file: "src/Generator.gs",
    find: "  if (!info || !(info.carryOverWeeks > 0) || !info.short) return '';",
    replace: "  return '';",
    tests: ["tests/round109_sb_prior_weeks.test.js"]
  },
  {
    id: "sb-ctx-old-func",
    why: "生成 context 不用新的基準函式",
    file: "src/Generator.gs",
    find: "    priorWeeks: priorInfo.weeks,\n",
    replace: "    priorWeeks: readPriorWeeks_(quarterStart, carryOverWeeks, timezone),\n",
    tests: ["tests/round109_sb_prior_weeks.test.js"]
  },
  {
    id: "sb-no-dash-note",
    why: "「這一季還要做的」沒有提示",
    file: "src/ui/ScriptZone2.html",
    find: "    if (d && d.priorWeeksNote) beforeRows.push(",
    replace: "    if (false) beforeRows.push(",
    tests: ["tests/round109_sb_prior_weeks.test.js"]
  },
  {
    id: "sd-no-subtract",
    why: "G−14 自動邀請不減去已經收過的人",
    file: "src/UnavailableSchedule.gs",
    find: "audience.recipients.filter(function (r) { return !inv.received[r.personId]; })",
    replace: "audience.recipients.slice()",
    tests: ["tests/round109_sd_invite_log.test.js"]
  },
  {
    id: "sd-fail-as-sent",
    why: "全部寄不出仍然寫 SENT（當作做過）",
    file: "src/UnavailableInvite.gs",
    find: "(dryRun ? 'DRY_RUN' : (sent > 0 ? 'SENT' : 'FAILED'))",
    replace: "(dryRun ? 'DRY_RUN' : 'SENT')",
    tests: ["tests/round109_sd_invite_log.test.js"]
  },
  {
    id: "sd-no-retry-limit",
    why: "寄不出時無限次重試",
    file: "src/UnavailableSchedule.gs",
    find: "  const retryLimit = inv.autoFailDays.length >= UNAVAILABLE_INVITE_RETRY_DAYS;",
    replace: "  const retryLimit = false;",
    tests: ["tests/round109_sd_invite_log.test.js"]
  },
  {
    id: "sd-retry-same-day",
    why: "同一日重複再試",
    file: "src/UnavailableSchedule.gs",
    find: " && !retryLimit && !inv.triedAutoToday) {",
    replace: " && !retryLimit) {",
    tests: ["tests/round109_sd_invite_log.test.js"]
  },
  {
    id: "sd-no-fail-notify",
    why: "寄不出時沒有通知幹事",
    file: "src/UnavailableSchedule.gs",
    find: "    if (!r.dryRun && r.failed.length > 0) notifyUnavailableInviteFailureOnce_(",
    replace: "    if (false) notifyUnavailableInviteFailureOnce_(",
    tests: ["tests/round109_sd_invite_log.test.js"]
  },
  {
    id: "sd-remind-all",
    why: "G−3 提醒寄給沒有收過邀請的人",
    file: "src/UnavailableSchedule.gs",
    find: "  if (receivedById) who.recipients = who.recipients.filter(",
    replace: "  if (false) who.recipients = who.recipients.filter(",
    tests: ["tests/round109_sd_invite_log.test.js"]
  },
  {
    id: "sd-dry-counts-live",
    why: "上線後仍把 DRY_RUN 模擬當作收過",
    file: "src/UnavailableInvite.gs",
    find: "    if (r.result === 'SENT' || (dryNow && r.result === 'DRY_RUN')) received[r.personId] = true;",
    replace: "    if (r.result === 'SENT' || r.result === 'DRY_RUN') received[r.personId] = true;",
    tests: ["tests/round109_sd_invite_log.test.js"]
  },
  {
    id: "sd-no-legacy",
    why: "舊紀錄（只有 AuditLog）被當作未寄，重寄",
    file: "src/UnavailableSchedule.gs",
    find: "  const legacyDone = !inv.hasRows && hasUnavailableScheduleRecord_(",
    replace: "  const legacyDone = false && hasUnavailableScheduleRecord_(",
    tests: ["tests/round109_sd_invite_log.test.js"]
  },
  {
    id: "sd-no-log-write",
    why: "沒有寫逐人紀錄",
    file: "src/UnavailableInvite.gs",
    find: "  appendUnavailableInviteLog_(logRows);\n",
    replace: "",
    tests: ["tests/round109_sd_invite_log.test.js"]
  },
  {
    id: "sc-no-prefix",
    why: "以 = 開頭的文字照原樣寫入（變成公式）",
    file: "src/Utils.gs",
    find: "  return first !== '' && '=+-@'.indexOf(first) !== -1 ? \"'\" + value : value;",
    replace: "  return value;",
    tests: ["tests/round109_sc_formula_text.test.js"]
  },
  {
    id: "sc-no-leading-space",
    why: "前面有空白或換行就不處理",
    file: "src/Utils.gs",
    find: "  const first = value.trimStart().charAt(0);",
    replace: "  const first = value.charAt(0);",
    tests: ["tests/round109_sc_formula_text.test.js"]
  },
  {
    id: "sc-submit-raw",
    why: "個人連結提交的原因沒有經過共用函式",
    file: "src/PersonalUnavailable.gs",
    find: "    rec[S.REASON] = sheetSafeText_(cleanReason);",
    replace: "    rec[S.REASON] = cleanReason;",
    tests: ["tests/round109_sc_formula_text.test.js"]
  },
  {
    id: "sc-copy-raw",
    why: "抄到 Unavailable 的原因沒有經過共用函式",
    file: "src/PersonalUnavailable.gs",
    find: "      rec[U.REASON] = sheetSafeText_(s.reason);",
    replace: "      rec[U.REASON] = s.reason;",
    tests: ["tests/round109_sc_formula_text.test.js"]
  },
  {
    id: "sc-audit-raw",
    why: "AuditLog 備註沒有經過共用函式",
    file: "src/Utils.gs",
    find: "  record[C.NOTES] = sheetSafeText_(entry.notes || '');",
    replace: "  record[C.NOTES] = entry.notes || '';",
    tests: ["tests/round109_sc_formula_text.test.js"]
  },
  {
    id: "sc-preassign-raw",
    why: "「其他（自己輸入）」名字沒有經過共用函式",
    file: "src/PreAssign.gs",
    find: "    record[P.FREE_TEXT] = sheetSafeText_(freeText);",
    replace: "    record[P.FREE_TEXT] = freeText;",
    tests: ["tests/round109_sc_formula_text.test.js"]
  },
  {
    id: "sa-resume-still-blocked",
    why: "續寄正式發出仍然被「已經正式發出過」擋住",
    file: "src/WebAppFlow.gs",
    find: "  if (!isResumingSendBatch_(quarterId, MAIL_STAGES.OFFICIAL, sendOptions)) assertNeverOfficiallySent_(quarterId);",
    replace: "  assertNeverOfficiallySent_(quarterId);",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "sa-resume-any-id",
    why: "任何批次鍵都當作續寄（可以略過防重複發出）",
    file: "src/SendBatch.gs",
    find: "  return !!(p && p.id === resumeId && p.quarterId === quarterId && p.stage === stage);",
    replace: "  return !!resumeId;",
    tests: ["tests/round109_sa_send_budget.test.js"]
  },
  {
    id: "tb1-mark-any-override",
    why: "只要明確傳入就寫「幹事改過」（值等於預設也寫）",
    file: "src/SendOptions.gs",
    find: "    attachType: !!ov.attachType && decision.attachType !== def.attachType,",
    replace: "    attachType: !!ov.attachType,",
    tests: ["tests/round110_tb_resume_abandon.test.js"]
  },
  {
    id: "tb1-ics-any-override",
    why: "日曆檔只要明確傳入就寫「幹事改過」",
    file: "src/SendOptions.gs",
    find: "    includeIcs: !!ov.includeIcs && decision.includeIcs !== def.includeIcs",
    replace: "    includeIcs: !!ov.includeIcs",
    tests: ["tests/round110_tb_resume_abandon.test.js"]
  },
  {
    id: "tb1-no-button-scope",
    why: "〔給所有人〕等按鈕的收件範圍不寫按鈕名稱",
    file: "src/SendOptions.gs",
    find: "  }[decision.sendMode || ''];",
    replace: "  }['none'];",
    tests: ["tests/round110_tb_resume_abandon.test.js"]
  },
  {
    id: "tb2-no-advance",
    why: "部分寄出後放棄仍然不推進 Stage",
    file: "src/SendBatch.gs",
    find: "    if (plan.newStage === QUARTER_STAGE.OFFICIAL_SENT) advanceQuarterStage_(p.quarterId, plan.newStage);",
    replace: "    if (false) advanceQuarterStage_(p.quarterId, plan.newStage);",
    tests: ["tests/round110_tb_resume_abandon.test.js"]
  },
  {
    id: "tb2-advance-on-zero",
    why: "一位都未寄出就放棄也推進 Stage（之後〔給所有人〕不能再按，卻沒有人收到）",
    file: "src/SendBatch.gs",
    find: "    if (!(officialRows > 0)) {",
    replace: "    if (false) {",
    tests: ["tests/round110_tb_resume_abandon.test.js"]
  },
  {
    id: "tb2-review-no-stage",
    why: "審閱本部分寄出後放棄不設 REVIEW_SENT",
    file: "src/SendBatch.gs",
    find: "  if (record.stage === MAIL_STAGES.REVIEW && processedCount > 0 && currentStage !== QUARTER_STAGE.OFFICIAL_SENT",
    replace: "  if (false && record.stage === MAIL_STAGES.REVIEW && processedCount > 0 && currentStage !== QUARTER_STAGE.OFFICIAL_SENT",
    tests: ["tests/round110_tb_resume_abandon.test.js"]
  },
  {
    id: "tb2-audit-old-text",
    why: "AuditLog 照舊只寫「放棄餘下 N 位」，不講部分寄出",
    file: "src/SendBatch.gs",
    find: "    out.auditText = '部分寄出後放棄，餘下 {N} 位請用〔補寄未收到的人〕';\n    out.message",
    replace: "    out.message",
    tests: ["tests/round110_tb_resume_abandon.test.js"]
  },
  {
    id: "tb2-guard-count-off",
    why: "把關數錯（只數 SENT），和放棄時的判斷不一致",
    file: "src/WebAppGuards.gs",
    find: "    if (String(row[C.STAGE] || '').trim() !== MAIL_STAGES.OFFICIAL) return;\n    count++;",
    replace: "    if (String(row[C.STAGE] || '').trim() !== MAIL_STAGES.OFFICIAL) return;\n    if (String(row[C.STATUS] || '') !== 'SENT') return;\n    count++;",
    tests: ["tests/round110_tb_resume_abandon.test.js"]
  },
  {
    id: "tb3-official-no-redir",
    why: "正式發出確認窗沒有轉寄說明",
    file: "src/ui/ScriptZone1.html",
    find: "      pushMailRedirectConfirmNode_(nodes, d);\n\n      openConfirm({\n        title: '正式發出給全體（不可逆）',",
    replace: "\n      openConfirm({\n        title: '正式發出給全體（不可逆）',",
    tests: ["tests/round110_tb_resume_abandon.test.js"]
  },
  {
    id: "tb3-redir-no-warn",
    why: "轉寄說明沒有講收件人本人不會收到",
    file: "src/ui/ScriptZone1.html",
    find: "      text: text + '。收件人本人不會收到；每封信的主旨開頭會寫明原收件人。',",
    replace: "      text: text,",
    tests: ["tests/round110_tb_resume_abandon.test.js"]
  },
  {
    id: "se-skip-inactive-person",
    why: "名單上已停用的人當作沒有問題",
    file: "src/RuleExtrasCheck.gs",
    find: "    if (!people[id].active) { add(",
    replace: "    if (false) { add(",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-no-elig-check",
    why: "不核對成員是否在該崗位的事奉人員名單",
    file: "src/RuleExtrasCheck.gs",
    find: "    if (eligible[personId + ':' + postId]) return true;",
    replace: "    return true;",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-no-post-check",
    why: "崗位不存在也當作沒有問題",
    file: "src/RuleExtrasCheck.gs",
    find: "    if (!posts[id]) { add(source, row, field, RULE_EXTRAS_ISSUE.POST_MISSING",
    replace: "    if (false) { add(source, row, field, RULE_EXTRAS_ISSUE.POST_MISSING",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-permonth-any",
    why: "每月幾次任何值都接受",
    file: "src/RuleExtrasCheck.gs",
    find: "      if (!(Math.floor(n) === n && n >= 1)) add(",
    replace: "      if (false) add(",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-choir-no-format",
    why: "詩班獻詩日例外格式錯也不報",
    file: "src/RuleExtrasCheck.gs",
    find: "    if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {",
    replace: "    if (false) {",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-line-uses-id",
    why: "畫面寫 PersonID 而不是名字",
    file: "src/RuleExtrasCheck.gs",
    find: "  const nameOf = function (id) { return (people[id] && people[id].name) || id; };",
    replace: "  const nameOf = function (id) { return id; };",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-no-missing-detail",
    why: "找不到組合週的月份沒有記下",
    file: "src/PostTeams.gs",
    find: "          plan.missing[team.teamId].push(m);\n",
    replace: "",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-reason-unav-as-other",
    why: "不能服侍歸錯類",
    file: "src/PostTeams.gs",
    find: "{ add('UNAVAILABLE'); return false; }",
    replace: "{ add('OTHER', postId); return false; }",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-no-gap-in-result",
    why: "完成窗沒有跟進事項",
    file: "src/WebAppGenerate.gs",
    find: "followUp: typeof readRosterFollowUpSafe_ === 'function' ? readRosterFollowUpSafe_(quarterId, result.versionNo) : null",
    replace: "followUp: null",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-prelaunch-old-label",
    why: "上線前檢查只看已填，不看有沒有問題",
    file: "src/PreLaunchWeb.gs",
    find: "  add('影音組合（PostTeams）已填而且沒有問題', nTeams > 0 && !!check && teamIssues === 0,",
    replace: "  add('影音組合（PostTeams）已填', nTeams > 0,",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-preseason-no-teams",
    why: "開季前改動偵測沒有影音組合",
    file: "src/PreseasonChange.gs",
    find: "  { id: 'TEAMS', label: '影音組合' },\n",
    replace: "",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "se-preseason-old-base",
    why: "舊基準沒有新類別也當作全部改動（部署後誤報）",
    file: "src/PreseasonChange.gs",
    find: "    if (PRESEASON_LATER_CATEGORY_IDS.indexOf(c.id) !== -1 && base && !(c.id in base)) return;",
    replace: "",
    tests: ["tests/round111_se_rule_extras_check.test.js"]
  },
  {
    id: "sf-audit-ids",
    why: "AuditLog 寫出 PersonID",
    file: "src/WebAppPersonalLink.gs",
    find: "newValue: '自動補發 ' + n + ' 位', source:",
    replace: "newValue: '自動補發 ' + missing.map(function (m) { return m.personId; }).join(','), source:",
    tests: ["tests/round111_sf_personal_link_auto.test.js"]
  },
  {
    id: "sf-auto-throws",
    why: "自動補發出錯會令寄出失敗",
    file: "src/WebAppPersonalLink.gs",
    find: "    log_('WARN', '自動補發個人連結失敗（其餘照做）：' + err.message);\n    return 0;",
    replace: "    throw err;",
    tests: ["tests/round111_sf_personal_link_auto.test.js"]
  },
  {
    id: "sf-no-add-person",
    why: "〔加入名單〕之後不即時補",
    file: "src/WebAppPeople.gs",
    find: "  if (typeof seedPersonalLinkTokenForNewPerson_ === 'function') seedPersonalLinkTokenForNewPerson_(personId);",
    replace: "",
    tests: ["tests/round111_sf_personal_link_auto.test.js"]
  },
  {
    id: "sf-no-hwcas-add",
    why: "由出席系統加入之後不即時補",
    file: "src/WebAppHwcas.gs",
    find: "  if (typeof seedPersonalLinkTokenForNewPerson_ === 'function') seedPersonalLinkTokenForNewPerson_(personId);",
    replace: "",
    tests: ["tests/round111_sf_personal_link_auto.test.js"]
  },
  {
    id: "sf-no-before-send",
    why: "寄出之前不補",
    file: "src/SheetReader.gs",
    find: "  if (typeof autoSeedPersonalLinkTokens_ === 'function') autoSeedPersonalLinkTokens_('寄出前');",
    replace: "",
    tests: ["tests/round111_sf_personal_link_auto.test.js"]
  },
  {
    id: "sf-no-daily",
    why: "每日自動排程不補",
    file: "src/Trigger.gs",
    find: "      const seeded = autoSeedPersonalLinkTokens_('dailyAutomationCheck_');",
    replace: "      const seeded = 0;",
    tests: ["tests/round111_sf_personal_link_auto.test.js"]
  },
  {
    id: "sg-golive-started-ok",
    why: "上線季度已開始仍然當作通過",
    file: "src/PreLaunchGoLive.gs",
    find: "  add('上線季度（GO_LIVE_QUARTER_ID）還未開始而且還未有版本', !started && nGoLive === 0,",
    replace: "  add('上線季度（GO_LIVE_QUARTER_ID）還未開始而且還未有版本', nGoLive === 0,",
    tests: ["tests/round111_sg_prelaunch_golive.test.js"]
  },
  {
    id: "sg-no-backfill-list",
    why: "只核對整季重設清單，不核對補填合堂清單",
    file: "src/PreLaunchGoLive.gs",
    find: "  const missBackfill = before.filter(function (q) { return backfill.indexOf(q.id) === -1; }).map(function (q) { return q.id; });",
    replace: "  const missBackfill = [];",
    tests: ["tests/round111_sg_prelaunch_golive.test.js"]
  },
  {
    id: "sg-test-q-ignored",
    why: "上線之後的測試季度不列出",
    file: "src/PreLaunchGoLive.gs",
    find: "  const testQuarters = quarters.filter(function (q) { return q.start && q.start > goLive.start && Number(versions[q.id] || 0) > 0; })",
    replace: "  const testQuarters = quarters.filter(function (q) { return false; })",
    tests: ["tests/round111_sg_prelaunch_golive.test.js"]
  },
  {
    id: "sg-redirect-any-one",
    why: "轉寄一個地址就當作開發帳戶（不比較）",
    file: "src/PreLaunchGoLive.gs",
    find: "  const ok = r.length === 0 || (r.length === 1 && !!dev && r[0] === dev);",
    replace: "  const ok = r.length <= 1;",
    tests: ["tests/round111_sg_prelaunch_golive.test.js"]
  },
  {
    id: "sg-stale-72h",
    why: "超過 36 小時仍然不提示",
    file: "src/PreLaunchGoLive.gs",
    find: "  if (!(hours <= AUTOMATION_STALE_HOURS)) {",
    replace: "  if (!(hours <= AUTOMATION_STALE_HOURS * 2)) {",
    tests: ["tests/round111_sg_prelaunch_golive.test.js"]
  },
  {
    id: "sg-error-ignored",
    why: "最近一次有錯誤也不提示",
    file: "src/PreLaunchGoLive.gs",
    find: "  if (lastRun.ok === false) return",
    replace: "  if (false) return",
    tests: ["tests/round111_sg_prelaunch_golive.test.js"]
  },
  {
    id: "sg-no-dashboard-alert",
    why: "狀態卡沒有自動排程紅字",
    file: "src/WebAppDashboard.gs",
    find: "    automationAlert: typeof readAutomationStaleAlert_ === 'function' ? readAutomationStaleAlert_() : '',",
    replace: "    automationAlert: '',",
    tests: ["tests/round111_sg_prelaunch_golive.test.js"]
  },
  {
    id: "sh-no-end-stop",
    why: "季度結束後仍然提醒",
    file: "src/Trigger.gs",
    find: "  if (quarterEnd && today > quarterEnd) {",
    replace: "  if (false) {",
    tests: ["tests/round111_sh_not_generated_stop.test.js"]
  },
  {
    id: "sh-started-daily",
    why: "季度已開始仍然每日提醒",
    file: "src/Trigger.gs",
    find: "    if (quarterStarted && lastReminded && daysBetween_(lastReminded, today) < REMIND_STARTED_INTERVAL_DAYS) {",
    replace: "    if (false) {",
    tests: ["tests/round111_sh_not_generated_stop.test.js"]
  },
  {
    id: "sh-started-from-start",
    why: "以季度開始日（不是第一個主日）判斷已開始",
    file: "src/Trigger.gs",
    find: "    if (dates.length > 0) return dates[0].serviceDate;",
    replace: "    if (false) return dates[0].serviceDate;",
    tests: ["tests/round111_sh_not_generated_stop.test.js"]
  },
  {
    id: "sh-silent-any-reason",
    why: "不論原因，記錄過一次就不再記錄",
    file: "src/Trigger.gs",
    find: "    return notes.indexOf('Config 關掉，沒有寄出') !== -1 && notes.slice(-tail.length) === tail;",
    replace: "    return notes.indexOf('Config 關掉，沒有寄出') !== -1;",
    tests: ["tests/round111_sh_not_generated_stop.test.js"]
  },
  {
    id: "sh-skipaudit-ignored",
    why: "workFn 說不用寫仍然寫 AuditLog（每日一行）",
    file: "src/Trigger.gs",
    find: "    if (result && typeof result === 'object' && result.skipAudit) {",
    replace: "    if (false) {",
    tests: ["tests/round111_sh_not_generated_stop.test.js"]
  },
  {
    id: "sh-mail-old-text",
    why: "已開始仍然寫「原定生成」舊內容",
    file: "src/Mailer.gs",
    find: "  if (judgment.reasons.indexOf('NOT_GENERATED') !== -1 && judgment.quarterStarted) {",
    replace: "  if (false) {",
    tests: ["tests/round111_sh_not_generated_stop.test.js"]
  },
  {
    id: "si-due-weekday-only",
    why: "備份日沒有執行就不補做（只在那一日）",
    file: "src/SpreadsheetBackup.gs",
    find: "  return { due: !lastOkDate || lastOkDate < weekStart, weekStart: weekStart };",
    replace: "  return { due: (!lastOkDate || lastOkDate < weekStart) && back === 0, weekStart: weekStart };",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "si-prune-any-file",
    why: "清理資料夾內所有檔案（不只本程式的備份）",
    file: "src/SpreadsheetBackup.gs",
    find: "  const ours = (files || []).filter(function (f) { return re.test(String(f.name || '')); })",
    replace: "  const ours = (files || []).filter(function (f) { return true; })",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "si-prune-keep-oldest",
    why: "保留最舊的、刪除最新的",
    file: "src/SpreadsheetBackup.gs",
    find: "    .sort(function (a, b) { return a.name < b.name ? 1 : (a.name > b.name ? -1 : 0); });",
    replace: "    .sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0); });",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "si-mydrive-ok",
    why: "備份資料夾在 My Drive 也照寫",
    file: "src/SpreadsheetBackup.gs",
    find: "  if (isPersonalMyDriveFolder_(folder)) {\n    throw new Error('備份資料夾不在 Shared Drive",
    replace: "  if (false) {\n    throw new Error('備份資料夾不在 Shared Drive",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "si-fail-throws",
    why: "每日排程備份失敗會拋錯（影響其他步驟）",
    file: "src/SpreadsheetBackup.gs",
    find: "    return Object.assign(row, { outcome: 'ERROR', detail: '備份失敗：' + err.message });",
    replace: "    throw err;",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "si-notify-every-fail",
    why: "同一週每次失敗都通知",
    file: "src/SpreadsheetBackup.gs",
    find: "    const notifyThisWeek = last.failNotifiedWeek !== due.weekStart;",
    replace: "    const notifyThisWeek = true;",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "si-reset-no-backup",
    why: "整季重設之前不備份",
    file: "src/QuarterReset.gs",
    find: "  if ((entries || []).length > 0 && typeof backupBeforeQuarterReset_ === 'function') backupBeforeQuarterReset_();",
    replace: "",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "si-reset-swallow",
    why: "重設前備份失敗被吞掉，照樣重設",
    file: "src/SpreadsheetBackup.gs",
    find: "    throw new Error(buildThreePartMessage_(\n      '整季重設之前要先備份主試算表，但備份失敗：' + err.message,",
    replace: "    return null; (buildThreePartMessage_(\n      '整季重設之前要先備份主試算表，但備份失敗：' + err.message,",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "si-no-daily-step",
    why: "每日自動排程沒有備份一步",
    file: "src/Trigger.gs",
    find: "        report.push(dailyBackupStep_(today, isDryRun));",
    replace: "",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "sj-selftest-sandbox",
    why: "〔自我測試〕改讀自測機的沙盒季度鍵（兩個鍵混用）",
    file: "src/SelfTest.gs",
    find: "  const configured = String(getConfig_(CONFIG_KEYS.SELF_TEST_QUARTER_ID, '') || '').trim();",
    replace: "  const configured = String(getConfig_(CONFIG_KEYS.SELFTEST_QUARTER_ID, '') || '').trim();",
    tests: ["tests/round111_sj_small_items.test.js"]
  },
  {
    id: "sj-remaining-released",
    why: "「仍然違反」把已放行的格也列出",
    file: "src/SuggestionSheet.gs",
    find: "      return !releasedCellKeys[k] && !keptKeys[k];",
    replace: "      return !keptKeys[k];",
    tests: ["tests/round111_sj_small_items.test.js"]
  },
  {
    id: "si-now-throws",
    why: "〔立即備份一次〕失敗時拋錯（沒有記下失敗）",
    file: "src/SpreadsheetBackup.gs",
    find: "      return { ok: false, message: '備份失敗：' + err.message };",
    replace: "      throw err;",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "si-no-now-button",
    why: "〔自動排程狀態〕沒有〔立即備份一次〕",
    file: "src/ui/ScriptZone5.html",
    find: "        button('立即備份一次', () => runAction('備份主試算表', async () => {",
    replace: "        button('（略）', () => runAction('備份主試算表', async () => {",
    tests: ["tests/round111_si_weekly_backup.test.js"]
  },
  {
    id: "ua-always-can",
    why: "頁頂按鈕不看伺服器判斷（一律可申報）",
    file: "src/WebAppPersonalLink.gs",
    find: "  return !!(view && view.quarters && view.quarters.length > 0);",
    replace: "  return true;",
    tests: ["tests/round112_ua_personal_declare_jump.test.js"]
  },
  {
    id: "ua-btn-always-show",
    why: "頁面不看 boot.canDeclare 一律顯示按鈕",
    file: "src/ui/PersonalRoster.html",
    find: "if (goBtn && boot.canDeclare) {",
    replace: "if (goBtn) {",
    tests: ["tests/round112_ua_personal_declare_jump.test.js"]
  },
  {
    id: "ua-no-roster-order",
    why: "未有版本時申報區沒有排到最上面",
    file: "src/ui/PersonalRoster.html",
    find: ".main-col.no-roster #unavSection { order: -1; }",
    replace: ".main-col.no-roster #unavSection { order: 0; }",
    tests: ["tests/round112_ua_personal_declare_jump.test.js"]
  },
  {
    id: "ua-no-msg-scroll",
    why: "結果訊息不捲到看得到",
    file: "src/ui/PersonalRoster.html",
    find: "          scrollToNode(msgEl);\n",
    replace: "",
    tests: ["tests/round112_ua_personal_declare_jump.test.js"]
  },
  {
    id: "ua-hash-jump",
    why: "按鈕改用網址 hash 跳轉（會令 iframe 重新載入）",
    file: "src/ui/PersonalRoster.html",
    find: "try { sec.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (err) { sec.scrollIntoView(); }",
    replace: "window.location.hash = 'unavSection';",
    tests: ["tests/round112_ua_personal_declare_jump.test.js"]
  },
  {
    id: "ub-count-all",
    why: "生成之前也把「生成之後才做」的項目計入標題",
    file: "src/WebAppPreQuarter.gs",
    find: "  const generated = input.generated !== false;",
    replace: "  const generated = true;",
    tests: ["tests/round112_ub_prequarter_phases.test.js"]
  },
  {
    id: "ub-after-not-counted",
    why: "生成之後（已有版本）仍然不計「生成之後才做」的項目",
    file: "src/WebAppPreQuarter.gs",
    find: "  const generated = input.generated !== false;",
    replace: "  const generated = false;",
    tests: ["tests/round112_ub_prequarter_phases.test.js"]
  },
  {
    id: "ub-no-after-count",
    why: "沒有另外數「生成之後還有 N 項」",
    file: "src/WebAppPreQuarter.gs",
    find: "    afterGenerationCount: generated ? 0 : undone.length - counted.length,",
    replace: "    afterGenerationCount: 0,",
    tests: ["tests/round112_ub_prequarter_phases.test.js"]
  },
  {
    id: "ub-generated-flag",
    why: "輸入的 generated 旗標不看有沒有版本",
    file: "src/WebAppPreQuarter.gs",
    find: "    generated: versionNo >= 0,",
    replace: "    generated: true,",
    tests: ["tests/round112_ub_prequarter_phases.test.js"]
  },
  {
    id: "ub-unknown-as-done",
    why: "查不到（-1）被當成做好了",
    file: "src/ui/Script.html",
    find: "if (typeof n !== 'number' || n < 0) return { state: 'unknown'",
    replace: "if (typeof n !== 'number') return { state: 'unknown'",
    tests: ["tests/round112_ub_prequarter_phases.test.js"]
  },
  {
    id: "ub-done-wording",
    why: "現階段全部做好時沒有寫「開季前準備已完成」",
    file: "src/ui/Script.html",
    find: "headline: '開季前準備已完成'",
    replace: "headline: '全部做好了'",
    tests: ["tests/round112_ub_prequarter_phases.test.js"]
  },
  {
    id: "ub-confirm-own-text",
    why: "寄出確認窗自己組「還有 N 項未做」，不用共用函式",
    file: "src/ui/ScriptZone1.html",
    find: "    const undoneDesc = describePreQuarterUndone(d.preQuarter);",
    replace: "    const undoneDesc = { n: d.preQuarter && d.preQuarter.undoneItemCount, headline: '還有 ' + (d.preQuarter && d.preQuarter.undoneItemCount) + ' 項未做', detail: '' };",
    tests: ["tests/round112_ub_prequarter_phases.test.js"]
  },
  {
    id: "uc-no-edit-guard",
    why: "取得訊息不要求可以修改的權限",
    file: "src/PersonalLinkMessage.gs",
    find: "function apiGetPersonalLinkMessage(quarterId, personId, purpose) {\n  assertWebAppRequestAllowed_();\n",
    replace: "function apiGetPersonalLinkMessage(quarterId, personId, purpose) {\n",
    tests: ["tests/round112_uc_copy_message.test.js"]
  },
  {
    id: "uc-ignore-rollout",
    why: "第一階段不是堂委／執事／幹事也給訊息",
    file: "src/PersonalLinkMessage.gs",
    find: "  if (!isPersonalDeclareAllowed_(pid, timezone, today)) {",
    replace: "  if (false) {",
    tests: ["tests/round112_uc_copy_message.test.js"]
  },
  {
    id: "uc-no-token-ok",
    why: "沒有個人連結也當作可以複製",
    file: "src/PersonalLinkMessage.gs",
    find: "    if (!tokenById[id]) { out[id] = PERSONAL_LINK_MESSAGE_STATE.NO_LINK; return; }",
    replace: "    if (!tokenById[id]) { out[id] = PERSONAL_LINK_MESSAGE_STATE.OK; return; }",
    tests: ["tests/round112_uc_copy_message.test.js"]
  },
  {
    id: "uc-audit-link",
    why: "AuditLog 記下連結",
    file: "src/PersonalLinkMessage.gs",
    find: "    newValue: kind,\n    source: 'apiGetPersonalLinkMessage',",
    replace: "    newValue: link,\n    source: 'apiGetPersonalLinkMessage',",
    tests: ["tests/round112_uc_copy_message.test.js"]
  },
  {
    id: "uc-no-audit",
    why: "沒有寫 AuditLog",
    file: "src/PersonalLinkMessage.gs",
    find: "  writeAuditLog_({\n    action: PERSONAL_LINK_MESSAGE_AUDIT_ACTION,",
    replace: "  if (false) writeAuditLog_({\n    action: PERSONAL_LINK_MESSAGE_AUDIT_ACTION,",
    tests: ["tests/round112_uc_copy_message.test.js"]
  },
  {
    id: "uc-token-to-ui",
    why: "清單把 token 一併傳給前端",
    file: "src/UnavailableInvite.gs",
    find: "  const list = (noEmailPeople || []).map(function (p) { return { personId: p.personId, name: p.displayName }; });",
    replace: "  const list = (noEmailPeople || []).map(function (p) { return { personId: p.personId, name: p.displayName, token: p.token }; });",
    tests: ["tests/round112_uc_copy_message.test.js"]
  },
  {
    id: "uc-no-fallback-box",
    why: "剪貼簿失敗時沒有可全選的文字框",
    file: "src/ui/Script.html",
    find: "        ta.readOnly = true;\n",
    replace: "",
    tests: ["tests/round112_uc_copy_message.test.js"]
  },
  {
    id: "uc-viewonly-open",
    why: "只可查看的人〔複製訊息〕沒有變灰",
    file: "src/ui/Script.html",
    find: "    /^複製訊息$/,\n",
    replace: "    /^（略）$/,\n",
    tests: ["tests/round112_uc_copy_message.test.js"]
  },
  {
    id: "uc-review-button",
    why: "審閱窗也出現〔複製訊息〕（審閱名單不是事奉人員）",
    file: "src/ui/ScriptZone1.html",
    find: "      buildUnreachableNodes(preview.unreachable, { messagePurpose: 'OFFICIAL' }).forEach",
    replace: "      buildUnreachableNodes(preview.unreachable).forEach",
    tests: ["tests/round112_uc_copy_message.test.js"]
  },
  {
    id: "uc-sample-own-text",
    why: "範本樣本不用正式砌文字函式",
    file: "src/TemplateSamples.gs",
    find: "      msgPlain = renderPersonalLinkMessageText_(t.template, {",
    replace: "      msgPlain = String(t.template.bodyPlain) + String({",
    tests: ["tests/round112_uc_copy_message.test.js"]
  },
  {
    id: "ud-no-edit-guard",
    why: "儲存不要求可以修改的權限（只可查看的人也寫得入）",
    file: "src/RuleExtrasEditor.gs",
    find: "function apiSaveRuleExtras(quarterId, payload) {\n  assertWebAppRequestAllowed_();\n",
    replace: "function apiSaveRuleExtras(quarterId, payload) {\n",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-no-lock",
    why: "儲存不經 withMutationLock_",
    file: "src/RuleExtrasEditor.gs",
    find: "  return withMutationLock_('儲存影音組合及協唱', function () {",
    replace: "  return (function (label, fn) { return fn(); })('儲存影音組合及協唱', function () {",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-skip-check",
    why: "核對不通過照樣儲存",
    file: "src/RuleExtrasEditor.gs",
    find: "    if (!check.ok) {",
    replace: "    if (false) {",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-remove-keeps-active",
    why: "移除時 Active 沒有設為 FALSE",
    file: "src/RuleExtrasEditor.gs",
    find: "plan.deactivate.forEach(function (row) { sheet.getRange(row, colOf(activeKey)).setValue(false); });",
    replace: "plan.deactivate.forEach(function (row) { sheet.getRange(row, colOf(activeKey)).setValue(true); });",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-team-no-safe",
    why: "組合名稱不經 sheetSafeText_",
    file: "src/RuleExtrasEditor.gs",
    find: "f[T.TEAM_ID] = sheetSafeText_(t.teamId);",
    replace: "f[T.TEAM_ID] = t.teamId;",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-singer-no-safe",
    why: "協唱名字不經 sheetSafeText_",
    file: "src/RuleExtrasEditor.gs",
    find: "f[W.SINGER_NAME] = sheetSafeText_(s.singerName);",
    replace: "f[W.SINGER_NAME] = s.singerName;",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-quote-diff",
    why: "單引號令同一份內容每次儲存都當作有改動",
    file: "src/RuleExtrasEditor.gs",
    find: " && !(want.charAt(0) === \"'\" && cur === want.slice(1))",
    replace: "",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-no-version-note",
    why: "已有版本也不提示",
    file: "src/RuleExtrasEditor.gs",
    find: "const versionNote = any && hasVersion ?",
    replace: "const versionNote = false ?",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-audit-no-before",
    why: "AuditLog 不記改前",
    file: "src/RuleExtrasEditor.gs",
    find: "oldValue: beforeText.teams,",
    replace: "oldValue: '',",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-choir-no-write",
    why: "詩班例外不寫回 Config",
    file: "src/RuleExtrasEditor.gs",
    find: "if (oldChoir !== newChoir || before.choirInvalid.length > 0) {",
    replace: "if (false) {",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-view-api-closed",
    why: "只可查看的人打不開畫面（不在只讀名單）",
    file: "src/WebApp.gs",
    find: "  'apiGetPreLaunchCheck',\n  // 第一百一十二輪批次 UD 組：〔影音組合及協唱〕畫面（只可查看的人可以打開，全部唯讀；儲存要可以修改）\n  'apiGetRuleExtrasEditor',\n",
    replace: "  'apiGetPreLaunchCheck',\n",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-raw-words",
    why: "畫面問題句出現 PersonID 等程式用字",
    file: "src/RuleExtrasEditor.gs",
    find: "if (issue.code === RULE_EXTRAS_ISSUE.PERSON_MISSING) {\n    msg =",
    replace: "if (false) {\n    msg =",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-max-per-month",
    why: "每月次數不限上限",
    file: "src/RuleExtrasEditor.gs",
    find: "perMonth >= 1 && perMonth <= RULE_EXTRAS_MAX_PER_MONTH",
    replace: "perMonth >= 1 && perMonth <= 99",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-ui-not-readonly",
    why: "只可查看的人畫面仍可以改",
    file: "src/ui/ScriptZone2.html",
    find: "    const ro = !!viewOnly_;\n    const opt = data.options || {};",
    replace: "    const ro = false;\n    const opt = data.options || {};",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-ui-names-union",
    why: "成員名字下拉改回聯集（和核對不一致）",
    file: "src/ui/ScriptZone2.html",
    find: "return allIds.filter((id) => postIds.every(",
    replace: "return allIds.filter((id) => postIds.some(",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-ui-no-save-choir",
    why: "〔儲存〕沒有送出詩班例外",
    file: "src/ui/ScriptZone2.html",
    find: "teams: state.teams, singers: state.singers, choir: state.choir });",
    replace: "teams: state.teams, singers: state.singers, choir: [] });",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-dup-team-allowed",
    why: "組合名稱重複也接受",
    file: "src/RuleExtrasEditor.gs",
    find: "if (seenTeam[teamId]) fail(",
    replace: "if (false) fail(",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-ui-no-wrap",
    why: "〔影音組合及協唱〕每一行不換行（窄視窗標籤逐字直排）",
    file: "src/ui/Style.html",
    find: ".rx-row { flex-wrap: wrap; row-gap: 6px; cursor: default; }",
    replace: ".rx-row { row-gap: 6px; cursor: default; }",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-ui-label-shrink",
    why: "控件可以縮小（標籤逐字直排）",
    file: "src/ui/Style.html",
    find: ".rx-row > * { flex: 0 0 auto; }",
    replace: ".rx-row > * { flex: 0 1 auto; }",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ud-ui-member-row-old",
    why: "成員列改回不換行的舊樣式",
    file: "src/ui/ScriptZone2.html",
    find: "        const line = make('div', { className: 'check-row rx-row' });\n        line.appendChild(ruleExtrasSelect_(personOptions(idsForPosts(m.postIds)",
    replace: "        const line = make('div', { className: 'check-row' });\n        line.appendChild(ruleExtrasSelect_(personOptions(idsForPosts(m.postIds)",
    tests: ["tests/round112_ud_rule_extras_editor.test.js"]
  },
  {
    id: "ue-no-official-check",
    why: "未正式發出也寄提醒",
    file: "src/WeeklyReminder.gs",
    find: "if (getQuarterStage_(t.quarterId) !== QUARTER_STAGE.OFFICIAL_SENT) return row(",
    replace: "if (false) return row(",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-sunday-included",
    why: "主日當日仍然寄（應該只寄到主日前一日）",
    file: "src/WeeklyReminder.gs",
    find: "!(s.serviceDate > today && s.serviceDate <= last)",
    replace: "!(s.serviceDate >= today && s.serviceDate <= last)",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-no-makeup",
    why: "錯過提醒日不補寄",
    file: "src/WeeklyReminder.gs",
    find: "  const last = shiftDateString_(today, weeklyReminderDaysBefore_(weekday));",
    replace: "  const last = weekdayOfDateString_(today) === weekday ? shiftDateString_(today, weeklyReminderDaysBefore_(weekday)) : today;",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-resend-received",
    why: "已收到的人再寄一次",
    file: "src/WeeklyReminder.gs",
    find: "return !done.received[e.personId] && !done.failedToday[e.personId];",
    replace: "return !done.failedToday[e.personId];",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-dry-counts-live",
    why: "上線之後仍把模擬紀錄當作收到",
    file: "src/WeeklyReminder.gs",
    find: "if (res === 'SENT' || (dryNow && res === 'DRY_RUN')) received[r.personId] = true;",
    replace: "if (res === 'SENT' || res === 'DRY_RUN') received[r.personId] = true;",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-retry-same-day",
    why: "同一日重試失敗的人",
    file: "src/WeeklyReminder.gs",
    find: "return !done.received[e.personId] && !done.failedToday[e.personId];",
    replace: "return !done.received[e.personId];",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-no-rollout",
    why: "第一階段也寄給所有人",
    file: "src/WeeklyReminder.gs",
    find: "  if (readRolloutAudience_() !== ROLLOUT_AUDIENCE.ALL) {\n    const lookup = buildRolloutLeaderLookup_(timezone, today);",
    replace: "  if (false) {\n    const lookup = buildRolloutLeaderLookup_(timezone, today);",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-free-text-sent",
    why: "名單以外的名字也當作收件人",
    file: "src/WeeklyReminder.gs",
    find: "    const person = peopleById[pid];\n",
    replace: "    const person = peopleById[pid] || { name: pid, active: true };\n",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-no-email-repeat",
    why: "沒有電郵摘要每日都寄",
    file: "src/WeeklyReminder.gs",
    find: "if (noEmail.length > 0 && !hasWeeklyReminderNotice_(WEEKLY_REMINDER_NO_EMAIL_ACTION, key)) {",
    replace: "if (noEmail.length > 0) {",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-fail-notify-partial",
    why: "部分失敗也通知幹事",
    file: "src/WeeklyReminder.gs",
    find: "if (!dryNow && failed > 0 && sent === 0 && !hasWeeklyReminderNotice_(",
    replace: "if (!dryNow && failed > 0 && !hasWeeklyReminderNotice_(",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-fail-notify-repeat",
    why: "全部寄不出每日都通知",
    file: "src/WeeklyReminder.gs",
    find: "&& sent === 0 && !hasWeeklyReminderNotice_(WEEKLY_REMINDER_FAIL_NOTIFY_ACTION, key)) {",
    replace: "&& sent === 0) {",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-no-budget",
    why: "沒有時間預算",
    file: "src/WeeklyReminder.gs",
    find: "if (shouldStopForSendBudget_(startedAt, loopStartedAt, processed, Date.now(), budget))",
    replace: "if (false)",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-arrival-no-subtract",
    why: "到場時間沒有減提早分鐘",
    file: "src/WeeklyReminder.gs",
    find: "Number(m[1]) * 60 + Number(m[2]) - early;",
    replace: "Number(m[1]) * 60 + Number(m[2]);",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-disabled-ignored",
    why: "Config 關掉照樣寄",
    file: "src/WeeklyReminder.gs",
    find: "  if (!isWeeklyReminderEnabled_()) return [row('', 'SKIP', 'DISABLED')];\n",
    replace: "",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-trigger-unwired",
    why: "每日自動排程沒有呼叫這一步",
    file: "src/Trigger.gs",
    find: "        runWeeklyReminderStep_(today, config, isDryRun).forEach",
    replace: "        [].forEach",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-weekday-7",
    why: "7 不當作星期日",
    file: "src/WeeklyReminder.gs",
    find: "  return n === 7 ? 0 : n;",
    replace: "  return n === 7 ? 7 : n;",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-status-onoff",
    why: "自動排程狀態一律寫開",
    file: "src/WeeklyReminder.gs",
    find: "    onOff: on ? '開' : '關'",
    replace: "    onOff: '開'",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-merge-posts",
    why: "同一人幾個崗位分開幾項（幾封信）",
    file: "src/WeeklyReminder.gs",
    find: "    if (!byPerson[pid]) { byPerson[pid] =",
    replace: "    if (true) { byPerson[pid] =",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-prelaunch-missing",
    why: "上線前檢查沒有每週事奉提醒一項",
    file: "src/PreLaunchWeb.gs",
    find: "if (typeof isWeeklyReminderEnabled_ === 'function') add(",
    replace: "if (false) add(",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "ue-log-sheet-unseeded",
    why: "補建設定及範本不建立 WeeklyReminderLog",
    file: "src/AdminTools.gs",
    find: "SHEETS.UNAVAILABLE_INVITE_LOG, SHEETS.WEEKLY_REMINDER_LOG].filter",
    replace: "SHEETS.UNAVAILABLE_INVITE_LOG].filter",
    tests: ["tests/round114_ue_weekly_reminder.test.js"]
  },
  {
    id: "uf-backup-own-text",
    why: "備份失敗樣本另寫一份文字",
    file: "src/TemplateSamples.gs",
    find: "        const text = buildBackupFailureNotifyText_(prefix, Utilities",
    replace: "        const text = { subject: prefix + '備份失敗（樣本）', body: '樣本' } || buildBackupFailureNotifyText_(prefix, Utilities",
    tests: ["tests/round114_uf_template_samples.test.js"]
  },
  {
    id: "uf-invite-own-text",
    why: "申報連結寄不出樣本另寫一份文字",
    file: "src/TemplateSamples.gs",
    find: "        const text = buildUnavailableInviteFailureText_(prefix, quarterId, 2, 10);",
    replace: "        const text = { subject: prefix + '寄不出（樣本）', body: '樣本' };",
    tests: ["tests/round114_uf_template_samples.test.js"]
  },
  {
    id: "uf-noemail-own-text",
    why: "沒有電郵摘要樣本另寫一份文字",
    file: "src/TemplateSamples.gs",
    find: "        const text = buildWeeklyReminderNoEmailText_(prefix, quarterId, weeklySampleDate_(quarterId),",
    replace: "        const text = { subject: prefix + '沒有電郵（樣本）', body: '樣本' } || buildWeeklyReminderNoEmailText_(prefix, quarterId, weeklySampleDate_(quarterId),",
    tests: ["tests/round114_uf_template_samples.test.js"]
  },
  {
    id: "uf-wfail-own-text",
    why: "每週提醒寄不出樣本另寫一份文字",
    file: "src/TemplateSamples.gs",
    find: "        const text = buildWeeklyReminderFailureText_(prefix, quarterId, weeklySampleDate_(quarterId), 5);",
    replace: "        const text = { subject: prefix + '寄不出（樣本）', body: '樣本' };",
    tests: ["tests/round114_uf_template_samples.test.js"]
  },
  {
    id: "uf-sh-not-started",
    why: "這一季已經開始的樣本變成一般的還沒有生成",
    file: "src/TemplateSamples.gs",
    find: "withReasons(['NOT_GENERATED'], { quarterStarted: true,",
    replace: "withReasons(['NOT_GENERATED'], { quarterStarted: false,",
    tests: ["tests/round114_uf_template_samples.test.js"]
  },
  {
    id: "uf-sh-missing",
    why: "沒有這一季已經開始的樣本",
    file: "src/TemplateSamples.gs",
    find: "    { name: '幹事通知：階段提醒（這一季已經開始，系統內沒有職事表）', where:",
    replace: "    { name: '幹事通知：階段提醒（還沒有生成初稿·重複）', where:",
    tests: ["tests/round114_uf_template_samples.test.js"]
  },
  {
    id: "uf-weekly-tpl-raw",
    why: "每週提醒樣本沒有用正式佔位符",
    file: "src/TemplateSamples.gs",
    find: "      placeholders = buildWeeklyReminderPlaceholders_(entry, quarterId, sampleDate, url, false);",
    replace: "      placeholders = {};",
    tests: ["tests/round114_uf_template_samples.test.js"]
  },
  {
    id: "uf-html-placeholders",
    why: "HTML 版用了純文字的佔位符",
    file: "src/TemplateSamples.gs",
    find: "applyPlaceholders_(t.template.bodyHtml, placeholdersHtml || placeholders, recipient, sampleSummary)",
    replace: "applyPlaceholders_(t.template.bodyHtml, placeholders, recipient, sampleSummary)",
    tests: ["tests/round114_uf_template_samples.test.js"]
  },
  {
    id: "uf-official-backup",
    why: "正式備份失敗通知另寫文字",
    file: "src/SpreadsheetBackup.gs",
    find: "        const text = buildBackupFailureNotifyText_(String(",
    replace: "        const text = { subject: '備份失敗', body: '' } || buildBackupFailureNotifyText_(String(",
    tests: ["tests/round114_uf_template_samples.test.js"]
  },
  {
    id: "uf-official-invite",
    why: "正式申報連結寄不出通知另寫文字",
    file: "src/UnavailableSchedule.gs",
    find: "  const text = buildUnavailableInviteFailureText_(String(",
    replace: "  const text = { subject: '寄不出', body: '' } || buildUnavailableInviteFailureText_(String(",
    tests: ["tests/round114_uf_template_samples.test.js"]
  },
  {
    id: "vb1-title-always",
    why: "沒有生成之前的項目也顯示空標題",
    file: "src/ui/ScriptZone2.html",
    find: "if (afterItems.length > 0 && beforeRows.length > 0) summary.appendChild(sectionTitle('生成之前要做：'));",
    replace: "if (afterItems.length > 0) summary.appendChild(sectionTitle('生成之前要做：'));",
    tests: ["tests/round114_vb_small_fixes.test.js"]
  },
  {
    id: "vb1-title-below-rows",
    why: "標題排回三行之下（標題下面是空的）",
    file: "src/ui/ScriptZone2.html",
    find: "    if (afterItems.length > 0 && beforeRows.length > 0) summary.appendChild(sectionTitle('生成之前要做：'));\n    beforeRows.forEach((n) => summary.appendChild(n));",
    replace: "    beforeRows.forEach((n) => summary.appendChild(n));\n    if (afterItems.length > 0 && beforeRows.length > 0) summary.appendChild(sectionTitle('生成之前要做：'));",
    tests: ["tests/round114_vb_small_fixes.test.js"]
  },
  {
    id: "vb1-split-no-after",
    why: "沒有生成之後的項目也分段",
    file: "src/ui/ScriptZone2.html",
    find: "if (afterItems.length > 0 && beforeRows.length > 0) summary.appendChild(",
    replace: "if (beforeRows.length > 0) summary.appendChild(",
    tests: ["tests/round114_vb_small_fixes.test.js"]
  },
  {
    id: "vb2-scroll-reset",
    why: "重畫之後捲動位置跳回最上面",
    file: "src/ui/ScriptZone2.html",
    find: "      if (after) after.scrollTop = top;",
    replace: "      if (after) after.scrollTop = 0;",
    tests: ["tests/round114_vb_small_fixes.test.js"]
  },
  {
    id: "vb2-scroll-not-read",
    why: "重畫之前沒有記下捲動位置",
    file: "src/ui/ScriptZone2.html",
    find: "      const top = before ? before.scrollTop : 0;",
    replace: "      const top = 0;",
    tests: ["tests/round114_vb_small_fixes.test.js"]
  },
  {
    id: "w115_memo_ms",
    why: "第一百一十五輪 WB-0：讀表不記時間",
    file: "src/SheetReader.gs",
    find: "  if (SHEET_READ_MEMO_) SHEET_READ_MEMO_[sheetName] = result;\n  if (SHEET_READ_MS_)",
    replace: "  if (SHEET_READ_MEMO_) SHEET_READ_MEMO_[sheetName] = result;\n  if (false)",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_empty_memo",
    why: "第一百一十五輪 WB-0：空表不記住（每次重讀）",
    file: "src/SheetReader.gs",
    find: "    if (SHEET_READ_MEMO_) SHEET_READ_MEMO_[sheetName] = [];\n",
    replace: "",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_slow_sort",
    why: "第一百一十五輪 WB-0：最慢的表排次倒轉",
    file: "src/SheetReader.gs",
    find: "sort(function (a, b) { return b.ms - a.ms; })",
    replace: "sort(function (a, b) { return a.ms - b.ms; })",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_end_clear",
    why: "第一百一十五輪 WB-0：關快取不清量度",
    file: "src/SheetReader.gs",
    find: "  SHEET_READ_MEMO_ = null;\n  SHEET_READ_MS_ = null;",
    replace: "  SHEET_READ_MEMO_ = null;",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_detail_rest",
    why: "第一百一十五輪 WB-0：其餘＝合計（不減各段）",
    file: "src/ui/Script.html",
    find: "Math.max(0, Number(total.ms) - sum)",
    replace: "Number(total.ms)",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_dash_slow",
    why: "第一百一十五輪 WB-0：狀態卡只帶 3 張最慢的表",
    file: "src/WebAppDashboard.gs",
    // 第一百一十七輪批次 YB 組：狀態卡分兩部分之後 find 過期，對準新位置
    find: "      slowestSheets: typeof listSlowestSheetReads_ === 'function' ? listSlowestSheetReads_(6) : []\n    })\n  };",
    replace: "      slowestSheets: typeof listSlowestSheetReads_ === 'function' ? listSlowestSheetReads_(3) : []\n    })\n  };",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_perm_confirm",
    why: "第一百一十五輪 WB-1：確認者也讀季度清單",
    file: "src/WebApp.gs",
    find: "if (role === WEBAPP_ROLE.EDITOR || role === WEBAPP_ROLE.VIEWER) {",
    replace: "if (true) {",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_perm_viewer",
    why: "第一百一十五輪 WB-1：只可查看的人沒有季度清單",
    file: "src/WebApp.gs",
    find: "if (role === WEBAPP_ROLE.EDITOR || role === WEBAPP_ROLE.VIEWER) {",
    replace: "if (role === WEBAPP_ROLE.EDITOR) {",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_perm_memo",
    why: "第一百一十五輪 WB-1：權限讀季度清單不開快取",
    file: "src/WebApp.gs",
    find: "    beginSheetReadMemo_();\n    try { out.quarters",
    replace: "    try { out.quarters",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_perm_catch",
    why: "第一百一十五輪 WB-1：季度清單讀不到令權限失敗",
    file: "src/WebApp.gs",
    find: "catch (err) { log_('WARN', 'apiGetMyPermission：季度清單讀不到：' + err.message); }",
    replace: "catch (err) { throw err; }",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_prefetch_once",
    why: "第一百一十五輪 WB-1：預先讀的季度清單用完不清",
    file: "src/ui/Script.html",
    find: "    prefetchedQuarters_ = null;\n    if (!quarters)",
    replace: "    if (!quarters)",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_prefetch_use",
    why: "第一百一十五輪 WB-1：不用預先讀的季度清單",
    file: "src/ui/Script.html",
    find: "let quarters = prefetchedQuarters_;",
    replace: "let quarters = null;",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_timeout_wrap",
    why: "第一百一十五輪 WC：唯讀呼叫沒有時限",
    file: "src/ui/Script.html",
    find: "return withLoadTimeout_(withTransientRetry_(() => callServerRaw_(fnName, ...args)), fnName);",
    replace: "return withTransientRetry_(() => callServerRaw_(fnName, ...args));",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_timeout_flag",
    why: "第一百一十五輪 WC：逾時錯誤沒有標記",
    file: "src/ui/Script.html",
    find: "        err.loadTimeout = true;\n",
    replace: "",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_timeout_clear",
    why: "第一百一十五輪 WC：準時回覆不清計時器",
    file: "src/ui/Script.html",
    find: ".finally(() => { if (typeof clearTimeout === 'function') clearTimeout(timer); })",
    replace: "",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_retry_reshow",
    why: "第一百一十五輪 WC：再試失敗不重新顯示通知",
    file: "src/ui/Script.html",
    // 第一百一十六輪批次 XA／XB 組：改動之後 find 過期，對準新位置
    find: "          if (box.hidden) showLoadFailureNotice_(part, e, retry, consequence);\n",
    replace: "",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_notice_hide",
    why: "第一百一十五輪 WC：再試成功通知不收起",
    file: "src/ui/Script.html",
    find: "      box.hidden = true;\n      runAction('再試一次'",
    replace: "      runAction('再試一次'",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_boot_retry",
    why: "第一百一十五輪 WC：啟動重試經 loadQuarters（會寫入）",
    file: "src/ui/ScriptBoot.html",
    // 第一百一十六輪批次 XA／XB 組：改動之後 find 過期，對準新位置
    find: "showLoadFailureNotice_('季度清單', err, () => fillQuarterSelect_(deepLink_.quarter || null));",
    replace: "showLoadFailureNotice_('季度清單', err, () => loadQuarters(deepLink_.quarter));",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_mf_retry_reset",
    why: "第一百一十五輪 WC：主流程再試不清舊資料",
    file: "src/ui/Script.html",
    find: "        resetMainFlowState();\n        try { await renderMainFlow",
    replace: "        try { await renderMainFlow",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_mf_failure",
    why: "第一百一十五輪 WC：主流程失敗沒有再試按鈕",
    file: "src/ui/Script.html",
    find: "      row([button('再試一次', () => runAction('再試一次', async () => {",
    replace: "      row([button('重新整理', () => runAction('再試一次', async () => {",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_hwcas_timeout",
    why: "第一百一十五輪 WC：同步出席系統沒有時限",
    file: "src/ui/ScriptZone3.html",
    find: "withLoadTimeout_(callServerMutating('apiSyncPeopleFromHwcas', {}), 'apiSyncPeopleFromHwcas')",
    replace: "callServerMutating('apiSyncPeopleFromHwcas', {})",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_hwcas_text",
    why: "第一百一十五輪 WC：同步太久不寫明",
    file: "src/ui/ScriptZone3.html",
    find: "if (err && err.loadTimeout) setStatus(HWCAS_SYNC_TIMEOUT_TEXT, true);",
    replace: "",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_ensure_timeout",
    why: "第一百一十五輪 WC：建立未來季度沒有時限",
    file: "src/ui/Script.html",
    find: "withLoadTimeout_(callServerMutating('apiEnsureFutureQuarters'), 'apiEnsureFutureQuarters')",
    replace: "callServerMutating('apiEnsureFutureQuarters')",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_cfg_clamp",
    why: "第一百一十五輪 WC：時限不限範圍",
    file: "src/WebAppDashboard.gs",
    find: "return n >= 20 && n <= 600 ? n : DEFAULTS",
    replace: "return n > 0 ? n : DEFAULTS",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_cfg_default",
    why: "第一百一十五輪 WC：預設時限改了",
    file: "src/Constants.gs",
    find: "  WEBAPP_LOAD_TIMEOUT_SECONDS: 150,",
    replace: "  WEBAPP_LOAD_TIMEOUT_SECONDS: 60,",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_dash_timeoutset",
    why: "第一百一十五輪 WC：狀態卡回覆後不換時限",
    file: "src/ui/Script.html",
    find: "loadTimeoutMs_ = Number(dashboardState_.loadTimeoutSeconds) * 1000;",
    replace: "loadTimeoutMs_ = loadTimeoutMs_;",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_failhandler",
    why: "第一百一十五輪 WC：callServerRaw_ 沒有 withFailureHandler",
    file: "src/ui/Script.html",
    find: "        .withFailureHandler((err) => reject(new Error(err && err.message ? err.message : String(err))))\n",
    replace: "",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_viewonly_retry",
    why: "第一百一十五輪 WC：只可查看的人不可以按再試一次",
    file: "src/ui/Script.html",
    find: "'寄出／匯出申報不能服侍日子連結', '再試一次'];",
    replace: "'寄出／匯出申報不能服侍日子連結'];",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_failbox_hide",
    why: "第一百一十五輪 WC：狀態卡載入成功不收起失敗通知",
    file: "src/ui/Script.html",
    find: "    if (failBox) failBox.hidden = true;",
    replace: "    if (failBox) failBox.hidden = false;",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_date_memo",
    why: "第一百一十五輪 WB-2：日期沒有記住（每行再格式化）",
    file: "src/Generator.gs",
    find: "    if (!Object.prototype.hasOwnProperty.call(dateTextMemo, key)) dateTextMemo[key] = toDateString_(value, timezone);\n    return dateTextMemo[key];",
    replace: "    return toDateString_(value, timezone);",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "w115_date_key",
    why: "第一百一十五輪 WB-2：記住的鍵不分日期（全部當成同一日）",
    file: "src/Generator.gs",
    find: "'d' + value.getTime() : 's' + String(value);",
    replace: "'d' : 's' + String(value);",
    tests: ["tests/round115_wb_wc_load.test.js"]
  },
  {
    id: "x116_clear_state",
    why: "第一百一十六輪 XA：換季度失敗不清狀態快取",
    file: "src/ui/Script.html",
    find: "          dashboardState_ = null;\n",
    replace: "",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_clear_screen",
    why: "第一百一十六輪 XA：換季度失敗不收起畫面",
    file: "src/ui/Script.html",
    find: "          clearQuarterScreen_();\n",
    replace: "",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_other_q",
    why: "第一百一十六輪 XA：不分辨另一季的狀態",
    file: "src/ui/Script.html",
    find: "const otherQuarter = !dashboardState_ || dashboardState_.quarterId !== quarterId;",
    replace: "const otherQuarter = !dashboardState_;",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_failed_flag",
    why: "第一百一十六輪 XA：載入失敗不標記過時",
    file: "src/ui/Script.html",
    find: "        dashboardLoadFailed_ = true;\n",
    replace: "",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_getdash_failed",
    why: "第一百一十六輪 XA：getDashboard 不理會載入失敗",
    file: "src/ui/Script.html",
    find: "if (dashboardStale_ || dashboardLoadFailed_ || !dashboardState_)",
    replace: "if (dashboardStale_ || !dashboardState_)",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_seq_guard",
    why: "第一百一十六輪 XA：遲來的回覆蓋過較新的狀態",
    file: "src/ui/Script.html",
    find: "    if (seq !== dashboardLoadSeq_ || quarterId !== currentQuarterId) return;\n",
    replace: "",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_catch_seq",
    why: "第一百一十六輪 XA：較舊的失敗也清畫面寫通知",
    file: "src/ui/Script.html",
    find: "      if (seq === dashboardLoadSeq_) {",
    replace: "      if (true) {",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_reset_mainflow",
    why: "第一百一十六輪 XA：失敗後留下主流程預讀",
    file: "src/ui/Script.html",
    find: "        if (typeof resetMainFlowState === 'function') resetMainFlowState();\n        const otherQuarter",
    replace: "        const otherQuarter",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_zone_reset",
    why: "第一百一十六輪 XA：失敗後摺疊區不重新讀",
    file: "src/ui/Script.html",
    find: "    // 之後展開的摺疊區一定要重新讀狀態（不可以用另一季的狀態畫）\n    resetAllZoneLoadState();",
    replace: "    // 之後展開的摺疊區一定要重新讀狀態（不可以用另一季的狀態畫）",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_card_hide",
    why: "第一百一十六輪 XA：失敗後狀態卡不收起",
    file: "src/ui/Script.html",
    find: "    if (card) card.hidden = true;",
    replace: "    if (card) card.hidden = false;",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_shown_flag",
    why: "第一百一十六輪 XB：通知已寫明但不標記",
    file: "src/ui/Script.html",
    find: "        if (err && typeof err === 'object') err.shownInNotice = true;\n      }\n      throw err;",
    replace: "      }\n      throw err;",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_runaction_skip",
    why: "第一百一十六輪 XB：頁頂已寫明仍開錯誤視窗",
    file: "src/ui/Script.html",
    find: "if (!(err && err.shownInNotice)) showErrorModal(actionSaved_ ?",
    replace: "showErrorModal(actionSaved_ ?",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_mf_quarter",
    why: "第一百一十六輪 XA：主流程換季度後放入快取",
    file: "src/ui/ScriptMainFlow.html",
    find: "      if (quarterId !== currentQuarterId) return result;\n",
    replace: "",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_deeplink",
    why: "第一百一十六輪 XA：載入失敗仍打開深連結畫面",
    file: "src/ui/Script.html",
    find: "    if (link.view && link.viewKnown && !loadFailed) DEEP_LINK_VIEWS",
    replace: "    if (link.view && link.viewKnown) DEEP_LINK_VIEWS",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "x116_same_q_text",
    why: "第一百一十六輪 XA：同一季失敗不講數字可能過時",
    file: "src/ui/Script.html",
    find: "            '畫面上的數字可能不是最新的。');",
    replace: "            '依賴這一部分的按鈕暫時不可以用。');",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "xb116_timeout_branch",
    why: "第一百一十六輪 XB：超時沒有專屬三段",
    file: "src/ui/Script.html",
    find: "    } else if (err && err.loadTimeout) {\n      // 第一百一十六輪批次 XB 組：讀取超時專屬的三段",
    replace: "    } else if (false) {\n      // 第一百一十六輪批次 XB 組：讀取超時專屬的三段",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "xb116_after_write",
    why: "第一百一十六輪 XB：寫入後超時仍講沒有改動",
    file: "src/ui/Script.html",
    find: "actionSentWrite_ ? TIMEOUT_TEXT_STATE_AFTER_WRITE : TIMEOUT_TEXT_STATE_READ_ONLY",
    replace: "TIMEOUT_TEXT_STATE_READ_ONLY",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "xb116_sent_flag",
    why: "第一百一十六輪 XB：不記錄送出過改動",
    file: "src/ui/Script.html",
    find: "{ actionSentWrite_ = true; actionSaved_ = false; }",
    replace: "{ actionSaved_ = false; }",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "xb116_flag_reset",
    why: "第一百一十六輪 XB：動作完結不重設",
    file: "src/ui/Script.html",
    find: "      actionSentWrite_ = false;\n      actionSaved_ = false;",
    replace: "      actionSaved_ = false;",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "xb116_msg_button",
    why: "第一百一十六輪 XB：超時訊息寫按鈕名稱",
    file: "src/ui/Script.html",
    find: "' 秒還沒有回覆）。');",
    replace: "' 秒還沒有回覆）。請按〔再試一次〕。');",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "xb116_notice_btn",
    why: "第一百一十六輪 XB：通知不畫再試一次按鈕",
    file: "src/ui/Script.html",
    find: "    box.appendChild(row([button('再試一次', () => {\n      box.hidden = true;",
    replace: "    box.appendChild(row([button('重試', () => {\n      box.hidden = true;",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "xb116_tech",
    why: "第一百一十六輪 XB：通知沒有技術詳情",
    file: "src/ui/Script.html",
    find: "    if (typeof buildTechDetails === 'function') box.appendChild(buildTechDetails(raw));",
    replace: "",
    tests: ["tests/round116_xa_xb_load_failure.test.js"]
  },
  {
    id: "y117_sig_version",
    why: "第一百一十七輪 YB：簽名不比較版本號",
    file: "src/ui/Script.html",
    find: "      && sa.versionNo === sb.versionNo && sa.stage === sb.stage",
    replace: "      && sa.stage === sb.stage",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_sig_stage",
    why: "第一百一十七輪 YB：簽名不比較階段",
    file: "src/ui/Script.html",
    find: " && sa.stage === sb.stage && sa.sendLogRows",
    replace: " && sa.sendLogRows",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_sig_quarter",
    why: "第一百一十七輪 YB：簽名不核對請求的季度",
    file: "src/ui/Script.html",
    find: "return !!(sa && sb && sa.quarterId === quarterId && sb.quarterId === quarterId",
    replace: "return !!(sa && sb",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_no_retry",
    why: "第一百一十七輪 YB：不一致不重讀",
    file: "src/ui/Script.html",
    find: "for (let attempt = 1; attempt <= 2; attempt++) {",
    replace: "for (let attempt = 1; attempt <= 1; attempt++) {",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_accept_mismatch",
    why: "第一百一十七輪 YB：不一致仍然合併",
    file: "src/ui/Script.html",
    find: "    throw new Error('狀態卡兩部分的資料不一致（讀取期間剛好有人改動了資料）。');",
    replace: "    return {};",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_one_part",
    why: "第一百一十七輪 YB：只等第一部分",
    file: "src/ui/Script.html",
    find: "      if (dashboardPartsAgree_(parts[0], parts[1], quarterId)) return mergeDashboardStateParts_(parts[0], parts[1]);",
    replace: "      if (dashboardPartsAgree_(parts[0], parts[1], quarterId)) return parts[0];",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_parallel_off",
    why: "第一百一十七輪 YB：不理會 Config 一律並行",
    file: "src/ui/Script.html",
    find: "    if (!dashboardParallel_) return callServer('apiGetDashboardState', quarterId);",
    replace: "    if (false) return callServer('apiGetDashboardState', quarterId);",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_follow_flag",
    why: "第一百一十七輪 YB：不跟狀態卡帶回的 Config",
    file: "src/ui/Script.html",
    find: "if (dashboardState_ && typeof dashboardState_.dashboardParallel === 'boolean') dashboardParallel_ = dashboardState_.dashboardParallel;",
    replace: "",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_perm_flag",
    why: "第一百一十七輪 YB：不跟權限回覆的 Config",
    file: "src/ui/Script.html",
    find: "      if (r && typeof r.dashboardParallel === 'boolean') dashboardParallel_ = r.dashboardParallel;",
    replace: "",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_merge_timing",
    why: "第一百一十七輪 YB：第二部分計時蓋過第一部分",
    file: "src/ui/Script.html",
    find: "    out.timings = Object.assign({}, (a && a.timings) || {}, { partB: (b && b.timings) || {} });",
    replace: "    out.timings = (b && b.timings) || {};",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_footer_b",
    why: "第一百一十七輪 YB：頁底沒有第二部分",
    file: "src/ui/Script.html",
    find: "        markServerLoadTimings_(st, st.partB || null);",
    replace: "        markServerLoadTimings_(st, null);",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_viewer_safe",
    why: "第一百一十七輪 YB：兩部分不經 viewerSafeState_",
    file: "src/WebAppDashboard.gs",
    find: "    return viewerSafeState_(role, part === 'A' ? buildDashboardPartA_(quarterId) : buildDashboardPartB_(quarterId));",
    replace: "    return part === 'A' ? buildDashboardPartA_(quarterId) : buildDashboardPartB_(quarterId);",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_part_check",
    why: "第一百一十七輪 YB：part 不核對",
    file: "src/WebAppDashboard.gs",
    find: "  if (part !== 'A' && part !== 'B') throw new Error('apiGetDashboardStatePart：part 只可以是 A 或 B。');",
    replace: "",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_server_sig",
    why: "第一百一十七輪 YB：伺服器簽名少了版本號",
    file: "src/WebAppDashboard.gs",
    find: "  return { quarterId: quarterId, versionNo: p.versionNo, stage: p.stage,",
    replace: "  return { quarterId: quarterId, versionNo: 0, stage: p.stage,",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_cfg_default",
    why: "第一百一十七輪 YB：Config 預設 FALSE",
    file: "src/Constants.gs",
    find: "  WEBAPP_DASHBOARD_PARALLEL: true,",
    replace: "  WEBAPP_DASHBOARD_PARALLEL: false,",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_perm_server",
    why: "第一百一十七輪 YB：權限回覆沒有 dashboardParallel",
    file: "src/WebApp.gs",
    find: "    try { out.dashboardParallel = readDashboardParallel_(); } catch (err) { /* 讀不到 ⇒ 前端照舊單一呼叫 */ }",
    replace: "",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_ro_list",
    why: "第一百一十七輪 YB：伺服器唯讀名單沒有新 api",
    file: "src/WebApp.gs",
    find: "'apiGetDashboardState', 'apiGetDashboardStatePart',",
    replace: "'apiGetDashboardState',",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "y117_warn_in_a",
    why: "第一百一十七輪 YB-2：寄出警告不在第一部分",
    file: "src/WebAppDashboard.gs",
    find: "    preAssignMismatch: preAssignMismatch,\n    // 第六十七輪批次 AG／AH 組：狀態卡常駐——空格同已放行嘅違反\n    sendWarnings: sendWarnings,\n",
    replace: "    preAssignMismatch: preAssignMismatch,\n",
    tests: ["tests/round117_yb_dashboard_parallel.test.js"]
  },
  {
    id: "z118_zf_median0",
    why: "第一百一十八輪 ZF：沒有記錄的人當作 0 次計分",
    file: "src/Generator.gs",
    find: "  const median = medianOf_(personIds\n",
    replace: "  const median = 0 * medianOf_(personIds\n",
    tests: ["tests/round118_zf_no_history.test.js"]
  },
  {
    id: "z118_zf_zero_rec",
    why: "第一百一十八輪 ZF：把 0 當作有記錄",
    file: "src/Generator.gs",
    find: "  return Number(count) > 0;\n",
    replace: "  return count !== undefined && Number(count) >= 0;\n",
    tests: ["tests/round118_zf_no_history.test.js"]
  },
  {
    id: "z118_zf_quota",
    why: "第一百一十八輪 ZF：新人的配額只有 1 次",
    file: "src/Generator.gs",
    find: "    quotas[personId] = Math.max(1, Math.min(personMaxOf(personId), Math.round(filled[personId])));",
    replace: "    quotas[personId] = 1;",
    tests: ["tests/round118_zf_no_history.test.js"]
  },
  {
    id: "z118_zf_score",
    why: "第一百一十八輪 ZF：選人計分沒有用中位數",
    file: "src/Generator.gs",
    find: "      historicalForScore: historicalForScore[personId],\n      tieBreak",
    replace: "      tieBreak",
    tests: ["tests/round118_zf_no_history.test.js"]
  },
  {
    id: "z118_za_eval",
    why: "生成時沒有接上報告跟主席 ⇒ 第 0 版會有違反",
    file: "src/Generator.gs",
    find: "  evaluateAnnounceChairRules_(personId, state).forEach(function (v) { violations.push(v); });",
    replace: "",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_state",
    why: "檢查及調整沒有接上 ⇒ 人手改錯報告不會提醒",
    file: "src/FineTune.gs",
    find: "  findAnnounceChairConflicts_(state, context).forEach(function (x) { add(x.cell, x.ruleId, x.reason); });",
    replace: "",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_verify",
    why: "核對職事表漏了這條硬規則",
    file: "src/Verify.gs",
    find: "    announceChairHits.push(mk(x.cell, x.ruleId, x.reason));",
    replace: "",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_effective",
    why: "生效日期無效 ⇒ 舊季度突然多出違反",
    file: "src/AnnounceChair.gs",
    find: "  return String(dateStr || '') >= ruleEffectiveFrom_(rules, ruleId);",
    replace: "  return true;",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_day_role",
    why: "身分不看主日當日 ⇒ 換屆前後判斷錯",
    file: "src/AnnounceChair.gs",
    find: "c.personId && personHasAnyRoleOn_(roles, c.personId, pair.roles, dateStr); });",
    replace: "c.personId && personHasAnyRoleOn_(roles, c.personId, pair.roles, '2099-01-04'); });",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_freetext",
    why: "外請主席當作沒有主席 ⇒ 報告不用由堂委負責",
    file: "src/AnnounceChair.gs",
    find: "      if (c.personId || text) {",
    replace: "      if (c.personId) {",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_gap",
    why: "選主席時不理會報告有沒有人做",
    file: "src/AnnounceChair.gs",
    find: "    return canTakeAnnounceOn_(state, personId, announcePost) ? 0 : -CHAIR_ANNOUNCE_GAP_PENALTY;",
    replace: "    return 0;",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_old_ratio",
    why: "舊比例規則仍然加減分 ⇒ 超過 63% 反過來扣分",
    file: "src/Generator.gs",
    find: "  if (announceChairPairOn_(state.context, state.serviceDate.serviceDate)) return null;\n\n  const rule = rules[RULE_IDS.CHAIR_EQ_ANNOUNCE];",
    replace: "  const rule = rules[RULE_IDS.CHAIR_EQ_ANNOUNCE];",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_pair_swap",
    why: "換主席時不一併換報告",
    file: "src/FineTune.gs",
    find: "      pairs = swapped.pairs;",
    replace: "      pairs = [];",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_pair_list",
    why: "報告一併換了但沒有列出來",
    file: "src/SuggestionSheet.gs",
    find: "    (replacement.pairs || []).forEach(function (pr) { proposals.push(applyPairedAnnounce_(pr, workingState, context)); });",
    replace: "",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_pair_lock",
    why: "勾了保留的報告都會被一併換走",
    file: "src/AnnounceChair.gs",
    find: "if (!target || target.kept || (opts.isLocked && opts.isLocked(target))) return null;",
    replace: "if (!target) return null;",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_fill_guard",
    why: "補空格可以令報告跟主席的違反變多",
    file: "src/StaffingCheck.gs",
    find: "  if (announceChairNotWorse_(ctx, cells, after)) return first;",
    replace: "  return first;",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_za_metrics",
    why: "量度頁仍然同歷史基準比較",
    file: "src/SoftRuleMetrics.gs",
    find: "    followChair: announceFollowChairStats_(context),",
    replace: "    followChair: null,",
    tests: ["tests/round118_za_announce_chair.test.js"]
  },
  {
    id: "z118_zb_skip",
    why: "生成時不理會合堂主日 ⇒ 主席、報告照排",
    file: "src/Generator.gs",
    find: "  if (isCombinedNoAutoPost_(post, serviceDate)) {\n    return { ruleId",
    replace: "  if (false) {\n    return { ruleId",
    tests: ["tests/round118_zb_combined_wait.test.js"]
  },
  {
    id: "z118_zb_config",
    why: "崗位寫死，不看 Config",
    file: "src/CombinedNoAuto.gs",
    find: "  return (serviceDate.noAutoPostIds || []).indexOf(post.postId) !== -1;",
    replace: "  return (serviceDate.noAutoPostIds || []).length > 0 && ['CHAIR', 'ANNOUNCE'].indexOf(post.postId) !== -1;",
    tests: ["tests/round118_zb_combined_wait.test.js"]
  },
  {
    id: "z118_zb_class",
    why: "合堂留空的格當成「未能安排」",
    file: "src/Generator.gs",
    find: "!== -1 || isCombinedWaitFlags_(flags)) {",
    replace: "!== -1) {",
    tests: ["tests/round118_zb_combined_wait.test.js"]
  },
  {
    id: "z118_zb_blank",
    why: "檢查時把合堂留空的格當空格",
    file: "src/FineTune.gs",
    find: "    if (isCombinedNoAutoCell_(context, s.serviceDate, s.postId)) return false;\n    // 第一百二十二輪批次 DA 組：讀經跟主席",
    replace: "    // 第一百二十二輪批次 DA 組：讀經跟主席",
    tests: ["tests/round118_zb_combined_wait.test.js"]
  },
  {
    id: "z118_zb_replace",
    why: "調整時自動填合堂主日的主席",
    file: "src/FineTune.gs",
    find: "  if (isCombinedNoAutoCell_(context, violation.serviceDate, violation.postId)) {",
    replace: "  if (false) {",
    tests: ["tests/round118_zb_combined_wait.test.js"]
  },
  {
    id: "z118_zb_pair",
    why: "換主席時一併更改合堂主日的報告",
    file: "src/AnnounceChair.gs",
    find: "  if (isCombinedNoAutoCell_(context, target.serviceDate, target.postId)) return null;",
    replace: "",
    tests: ["tests/round118_zb_combined_wait.test.js"]
  },
  {
    id: "z118_zb_display",
    why: "空格設定是「—」的崗位看不出要等通知",
    file: "src/CombinedNoAuto.gs",
    find: "isCombinedWaitFlags_(assignment.ruleFlags) ? POST_EMPTY_DISPLAY.PENDING : emptyDisplay;",
    replace: "isCombinedWaitFlags_(assignment.ruleFlags) ? emptyDisplay : emptyDisplay;",
    tests: ["tests/round118_zb_combined_wait.test.js"]
  },
  {
    id: "z118_zb_todo",
    why: "「這一季還要做的」沒有列出等候的格",
    file: "src/WebAppPreQuarter.gs",
    find: "    combinedPosts: combinedPosts,\n",
    replace: "    combinedPosts: [],\n",
    tests: ["tests/round118_zb_combined_wait.test.js"]
  },
  {
    id: "z118_ze_choir",
    why: "當月只剩獻詩日時仍然選做組合週",
    file: "src/PostTeams.gs",
    find: "{ add('CHOIR'); return false; }",
    replace: "{ return true; }",
    tests: ["tests/round118_ze_team_choir.test.js"]
  },
  {
    id: "z118_ze_cancel",
    why: "做不到全組服侍仍當組合週 ⇒ 第 0 版有必須遵守的違反",
    file: "src/Generator.gs",
    find: "    if (undo && cancelIncompleteTeamWeeks_(teamPlan, context, serviceDate.serviceDate, weekByPerson).length > 0) {",
    replace: "    if (false) {",
    tests: ["tests/round118_ze_team_choir.test.js"]
  },
  {
    id: "z118_ze_undo",
    why: "重排之前沒有拿走上一次的格 ⇒ 重複派工",
    file: "src/Generator.gs",
    find: "      assignments.length = undo.assignments;",
    replace: "",
    tests: ["tests/round118_ze_team_choir.test.js"]
  },
  {
    id: "z118_ze_reserve",
    why: "組合週當日派成員做主席 ⇒ 組合週白白取消",
    file: "src/Generator.gs",
    find: "    + computeTeamWeekReserveBonus_(personId, state)",
    replace: "",
    tests: ["tests/round118_ze_team_choir.test.js"]
  },
  {
    id: "z118_ze_hint",
    why: "取消了的組合週沒有記入找不到組合週的月份",
    file: "src/PostTeams.gs",
    find: "    if (plan.missing[team.teamId].indexOf(month) === -1) plan.missing[team.teamId].push(month);\n",
    replace: "",
    tests: ["tests/round118_ze_team_choir.test.js"]
  },
  {
    id: "z118_ze_notworse",
    why: "補空格可以換來一定要遵守的違反",
    file: "src/PostTeams.gs",
    find: "  return a.length <= b.length && hardCount(a) <= hardCount(b);",
    replace: "  return a.length <= b.length;",
    tests: ["tests/round118_ze_team_choir.test.js"]
  },
  {
    id: "z118_zc_score",
    why: "平均分配沒有計入選人分數",
    file: "src/Generator.gs",
    find: "    c.score = c.penalty + c.spread - c.bonus -",
    replace: "    c.score = c.penalty - c.bonus -",
    tests: ["tests/round118_zc_post_spread.test.js"]
  },
  {
    id: "z118_zc_effective",
    why: "舊季度都用新規則 ⇒ 重新生成會不同",
    file: "src/PostSpread.gs",
    find: "|| !isRuleActiveOn_(rules, RULE_IDS.POST_SPREAD, dateStr)) return false;",
    replace: "|| !isRuleEnabledAllowingDefault_(rules, RULE_IDS.POST_SPREAD)) return false;",
    tests: ["tests/round118_zc_post_spread.test.js"]
  },
  {
    id: "z118_zc_follow",
    why: "報告跟主席的日子都計次數",
    file: "src/PostSpread.gs",
    find: "if (!isPostSpreadCompared_(ctx, c.serviceDate, postId, [c.personId])) followed[c.serviceDate] = true;",
    replace: "",
    tests: ["tests/round118_zc_post_spread.test.js"]
  },
  {
    id: "z118_zc_chair_role",
    why: "主席有報告身分的日子都比較報告次數",
    file: "src/PostSpread.gs",
    find: "  return !chairPersonIds.some(function (id) { return personHasAnyRoleOn_(roles, id, pair.roles, dateStr); });",
    replace: "  return true;",
    tests: ["tests/round118_zc_post_spread.test.js"]
  },
  {
    id: "z118_zc_cap",
    why: "扣分沒有上限 ⇒ 可以勝過準硬規則",
    file: "src/PostSpread.gs",
    find: "    c.spread += Math.min(POST_SPREAD_PENALTY_CAP, ((counts[c.personId] || 0) - least) * strength);",
    replace: "    c.spread += ((counts[c.personId] || 0) - least) * strength;",
    tests: ["tests/round118_zc_post_spread.test.js"]
  },
  {
    id: "z118_zc_pref",
    why: "排表偏好被平均分配蓋過",
    file: "src/PostSpread.gs",
    find: "    return !c.hasHard && !(entry && readPersonPostCount_(state, c.personId, postId) < entry.target);",
    replace: "    return !c.hasHard;",
    tests: ["tests/round118_zc_post_spread.test.js"]
  },
  {
    id: "z118_zc_replace",
    why: "調整時不理會崗位次數",
    file: "src/FineTune.gs",
    find: "    if (ds !== 0) return ds;",
    replace: "",
    tests: ["tests/round118_zc_post_spread.test.js"]
  },
  {
    id: "z118_zc_best",
    why: "多次生成選優不理會平均分配",
    file: "src/MultiRun.gs",
    find: "  if (spreadGap !== 0) return spreadGap < 0;",
    replace: "",
    tests: ["tests/round118_zc_post_spread.test.js"]
  },
  {
    id: "z118_zd_target",
    why: "固定次數被上一季次數蓋過 ⇒ 逐季漂移",
    file: "src/PersonPostWeight.gs",
    find: "  return hasFixedTarget_(w) ? Number(w.targetCount) : computeWeightTarget_(baseline, w ? w.adjust : 0);",
    replace: "  return computeWeightTarget_(baseline, w ? w.adjust : 0);",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_penalty",
    why: "達標之後不扣分 ⇒ 少一次、固定次數不可靠",
    file: "src/PersonPostWeight.gs",
    find: "  if (already >= entry.target && (hasFixedTarget_(entry) || entry.adjust < 0)) {",
    replace: "  if (false) {",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_plus",
    why: "「多做」都用達標扣分",
    file: "src/PersonPostWeight.gs",
    find: "  if (already >= entry.target && (hasFixedTarget_(entry) || entry.adjust < 0)) {",
    replace: "  if (already >= entry.target) {",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_zero",
    why: "固定 0 次當作沒有偏好",
    file: "src/PersonPostWeight.gs",
    find: "  return !!w && w.targetCount !== null && w.targetCount !== undefined;",
    replace: "  return !!w && !!w.targetCount;",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_range",
    why: "超出範圍的固定次數靜靜生效",
    file: "src/PersonPostWeight.gs",
    find: "  const ok = Math.floor(n) === n && n >= PERSON_POST_TARGET_MIN && n <= PERSON_POST_TARGET_MAX;",
    replace: "  const ok = !isNaN(n);",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_semi",
    why: "扣分勝過準硬規則 ⇒ 改選有違反的人",
    file: "src/PersonPostWeight.gs",
    find: "    c.score = ceiling - 1 / (1 + c.score - ceiling);",
    replace: "",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_column",
    why: "補欄蓋過最後一欄的資料",
    file: "src/PersonPostWeight.gs",
    find: "  const col = sheet.getLastColumn() + 1;\n  sheet.getRange(1, col).setValue(PERSON_POST_WEIGHT_HEADERS_TC",
    replace: "  const col = sheet.getLastColumn();\n  sheet.getRange(1, col).setValue(PERSON_POST_WEIGHT_HEADERS_TC",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_same",
    why: "改了固定次數卻當作沒有改動",
    file: "src/PersonPostWeight.gs",
    find: "  if (fa !== null || fb !== null) return fa === fb;",
    replace: "",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_over",
    why: "固定 3 次的人被當作不平均",
    file: "src/PostSpread.gs",
    find: "Math.max(2, (wanted && wanted.target) || 0)",
    replace: "2",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_ui",
    why: "畫面沒有把固定次數傳去儲存",
    file: "src/ui/ScriptZone3.html",
    find: "              targetCount: weightHasTarget(weightChanges[k]) ? weightChanges[k].targetCount : '',\n",
    replace: "",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_save",
    why: "固定次數沒有寫入工作表",
    file: "src/WebAppWeightEdit.gs",
    find: "    record[W.TARGET_COUNT] = hasFixedTarget_(a) ? a.targetCount : '';",
    replace: "",
    tests: ["tests/round118_zd_target_count.test.js"]
  },
  {
    id: "z118_zd_seed",
    why: "補建設定及範本沒有補上這一欄",
    file: "src/AdminTools.gs",
    find: "    const weightColumnAdded = ensureWeightTargetColumn_();",
    replace: "    const weightColumnAdded = false;",
    tests: ["tests/round101_zd_admin_tools.test.js"]
  },
  {
    id: "z119_ab_apply",
    why: "稀缺加分沒有計入 ⇒ 有人整季 0 次而有人 2 次",
    file: "src/PostSpread.gs",
    find: "  applyPostScarcity_(scored, state, counts);\n",
    replace: "",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_done",
    why: "做過的人都有稀缺加分",
    file: "src/PostSpread.gs",
    find: "    if (entry || counts[id]) return;",
    replace: "    if (entry) return;",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_pref_reached",
    why: "偏好已達目標的人都有加分",
    file: "src/PostSpread.gs",
    find: "    if (entry || counts[id]) return;",
    replace: "    if (counts[id]) return;",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_pref_wait",
    why: "偏好未達目標的人被機會少的人壓後",
    file: "src/PostSpread.gs",
    find: "  if (most > 0) waiting.forEach(function (id) { out[id] = most; });",
    replace: "",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_later",
    why: "由季初計起，不是只計之後的主日",
    file: "src/PostSpread.gs",
    find: "return sd.serviceDate > dateStr; });",
    replace: "return !!sd.serviceDate; });",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_unavail",
    why: "不能服侍的主日都當作有機會",
    file: "src/PostSpread.gs",
    find: "  if (isRuleEnabled_(rules, RULE_IDS.UNAVAILABLE) && isPersonUnavailable_(personId, d, post.postId, ctx.unavailable || [])) return false;\n",
    replace: "",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_combined",
    why: "合堂、特別主日都當作有機會",
    file: "src/PostSpread.gs",
    find: "  if (getSkipReason_(post, sd, { skipPostIds: special.skipPostIds || [] }, rules)) return false;\n",
    replace: "",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_exclusive",
    why: "已預先安排領詩、司琴的主日都當作有機會",
    file: "src/PostSpread.gs",
    find: "  if ((fixed[d + '|' + personId] || []).some(function (id) { return id !== post.postId; })) return false;\n",
    replace: "",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_choir",
    why: "詩班獻詩日都當作有機會",
    file: "src/PostSpread.gs",
    find: "  if (isChoirSundayConflict_(ctx, personId, !!sd.choirSinging, d, post.postId)) return false;\n",
    replace: "",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_excluded",
    why: "暫時不做的主日都當作有機會",
    file: "src/PostSpread.gs",
    find: "personId, post.postId, d)) return false;\n  const singer",
    replace: "personId, post.postId, '1900-01-01')) return false;\n  const singer",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_announce",
    why: "報告都用稀缺加分",
    file: "src/PostSpread.gs",
    find: "|| !post || postId === postSpreadAnnouncePostId_(ctx.rules)) return out;",
    replace: "|| !post) return out;",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_spread0",
    why: "平均分配關了仍然加分",
    file: "src/PostSpread.gs",
    find: "  if (postSpreadStrength_(ctx) === 0) return 0;\n",
    replace: "",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_cap",
    why: "稀缺加分沒有上限",
    file: "src/PostSpread.gs",
    find: "  return Math.min(POST_SCARCITY_CAP, typeof v",
    replace: "  return Math.min(1e9, typeof v",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_semi",
    why: "違反準硬規則的人都有加分",
    file: "src/PostSpread.gs",
    find: "  const group = clean.length > 0 ? clean : usable;",
    replace: "  const group = usable;",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_config",
    why: "Config 沒有作用",
    file: "src/Generator.gs",
    find: "CONFIG_KEYS.SCORE_POST_SCARCITY, SCORE_DEFAULTS.POST_SCARCITY)",
    replace: "CONFIG_KEYS.SCORE_POST_SPREAD, SCORE_DEFAULTS.POST_SCARCITY)",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_best",
    why: "選優不理會有人 0 次而有人 2 次",
    file: "src/MultiRun.gs",
    find: "  if (unevenGap !== 0) return unevenGap < 0;\n",
    replace: "",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_uneven",
    why: "量度沒有交出不平均的人數",
    file: "src/MultiRun.gs",
    find: "return sum + s.uneven; }, 0)",
    replace: "return sum; }, 0)",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_nochance",
    why: "整季不能服侍的人都算 0 次",
    file: "src/PostSpread.gs",
    find: "      (could ? unused : noChance).push(id);",
    replace: "      unused.push(id);",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_repeat_pref",
    why: "偏好做 2 次的人令版本被當作不平均",
    file: "src/PostSpread.gs",
    find: "      if (counts[id] > Math.max(1, (wanted && wanted.target) || 0)) repeated = true;",
    replace: "      if (counts[id] > 1) repeated = true;",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ab_replace",
    why: "調整時不理會之後的機會",
    file: "src/FineTune.gs",
    find: "    if (dr !== 0) return dr;\n",
    replace: "",
    tests: ["tests/round119_ab_scarcity.test.js"]
  },
  {
    id: "z119_ac_merge",
    why: "隔了一個主日也合併成一段（多了不能服侍的日子）",
    file: "src/UnavailableGrid.gs",
    find: "    if (!want[d]) { open = null; return; }",
    replace: "    if (!want[d]) { return; }",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_cut_edge",
    why: "取消一日之後，切口沒有收到最近的主日",
    file: "src/UnavailableGrid.gs",
    find: "to: cutB ? inside[inside.length - 1] : b });",
    replace: "to: b });",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_cross",
    why: "跨入上一季的日子在取消一日之後遺失",
    file: "src/UnavailableGrid.gs",
    find: "    } else if (dateRangeHasSunday_(a, b)) {",
    replace: "    } else if (false) {",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_diff_add",
    why: "已經是不能服侍的格重複寫入",
    file: "src/UnavailableGrid.gs",
    find: "  if (target.all) return state === 'ALL';",
    replace: "  if (target.all) return false;",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_diff_del",
    why: "本來可以服侍的格都當作取消",
    file: "src/UnavailableGrid.gs",
    find: "  if (!target) return !state;",
    replace: "  if (!target) return false;",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_blocked",
    why: "指定崗位的格改為全部崗位時，原本的紀錄沒有取消",
    file: "src/UnavailableGrid.gs",
    find: "addRows: addRows, cancel: hits",
    replace: "addRows: addRows, cancel: hits.filter(function (r) { return isUnavailableForAllPosts_(r.appliesTo); })",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_unknown",
    why: "名單以外的人都寫入",
    file: "src/UnavailableGrid.gs",
    find: "    if (!nameIndex[id]) { bad.push({ personId: id, date: '', what: '不在人員名單內' }); return; }",
    replace: "    if (!nameIndex[id]) return;",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_row",
    why: "表中間有空白行 ⇒ 取消了別人的紀錄",
    file: "src/UnavailableGrid.gs",
    find: "{ row: i + 3 }",
    replace: "{ row: i + 2 }",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_cancel",
    why: "取消了的格沒有寫入 CANCELLED",
    file: "src/UnavailableGrid.gs",
    find: "setValue(UNAVAILABLE_VALUES.STATUS_CANCELLED);",
    replace: "getValue();",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_reason",
    why: "取消其中一日之後，餘下日子的原因遺失",
    file: "src/UnavailableGrid.gs",
    find: "reason: r.reason || '' });",
    replace: "reason: '' });",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_audit",
    why: "AuditLog 沒有逐人一行",
    file: "src/UnavailableGrid.gs",
    find: "  writeAuditLogs_(audits);",
    replace: "  writeAuditLogs_(audits.slice(0, 1));",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_perm",
    why: "只可查看的人可以整表儲存",
    file: "src/UnavailableGrid.gs",
    find: "function apiSaveUnavailableGrid(payload) {\n  assertWebAppRequestAllowed_();",
    replace: "function apiSaveUnavailableGrid(payload) {\n  assertWebAppRequestAllowed_('apiListUnavailable');",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_after",
    why: "寫好之後讀不到列表就變成儲存失敗",
    file: "src/BatchRows.gs",
    find: "    if (!out.list) out.refreshError = err.message;",
    replace: "    throw err;",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_partial_all",
    why: "部分崗位蓋過全部崗位",
    file: "src/UnavailableGrid.gs",
    find: "      else if (mine[d] !== 'ALL') mine[d] = 'POSTS';",
    replace: "      else mine[d] = 'POSTS';",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_single_list",
    why: "逐筆儲存的回覆沒有帶回列表",
    file: "src/WebAppUnavailable.gs",
    find: "return saved.ok ? Object.assign(saved, readUnavailableAfterSave_((payload || {}).quarterId)) : saved;",
    replace: "return saved;",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_notfound",
    why: "找不到名字時靜靜略過",
    file: "src/ui/ScriptBatchInput.html",
    find: "        suggest.appendChild(make('div', { text: (opts.notFoundText || personNotFoundText_)(keyword), className: 'ug-notfound' }));\n",
    replace: "",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_enter_first",
    why: "加了人之後焦點沒有跳到第一個主日",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "    ugRenderTable_();\n    ugFocus_(pid, first);",
    replace: "    ugRenderTable_();",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_drag_skip",
    why: "拖得快時中間的格沒有勾選",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "j <= Math.max(g.c, c); j++) touched",
    replace: "j <= Math.max(g.c, c); j += 3) touched",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_drag_back",
    why: "拖回頭時離開範圍的格沒有還原",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "      if (touched[k]) return;\n",
    replace: "      if (k) return;\n",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_locked",
    why: "指定崗位的格按一下就清除，沒有改為全部崗位",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "(ugOn_(pid, d) === value ? false : value)",
    replace: "(ugOn_(pid, d) ? false : value)",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_space",
    why: "空白鍵沒有作用",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "    if (key === ' ' || key === 'Spacebar') {",
    replace: "    if (key === 'Spacebar') {",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_dirty",
    why: "未儲存的格沒有標示",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "(dirty ? ' ug-dirty' : '')",
    replace: "''",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_guard",
    why: "有未儲存的改動仍然直接離開",
    file: "src/ui/Script.html",
    find: "    if (!hasUnsavedInput_()) { go(); return; }",
    replace: "    if (true) { go(); return; }",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_summary",
    why: "未看摘要就直接寫入",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "    openConfirm({\n      title: '確定要儲存嗎'",
    replace: "    ugSave_(changes);\n    openConfirm({\n      title: '確定要儲存嗎'",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_version",
    why: "已有版本時沒有提示要按〔請系統幫我調整〕",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "    if (ug_.versionNo >= 0) {",
    replace: "    if (false) {",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_note_twice",
    why: "儲存之後仍然另外呼叫人手檢查",
    file: "src/ui/Script.html",
    find: "    if (result && typeof result.staffingNote === 'string') {",
    replace: "    if (false) {",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_bg",
    why: "儲存之後畫面鎖住，等狀態卡讀完",
    file: "src/ui/ScriptZone3.html",
    find: "  function afterUnavailableSaved_(res, doneText) {\n    refreshInBackgroundAfterAction();\n",
    replace: "  function afterUnavailableSaved_(res, doneText) {\n",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_saved",
    why: "已經儲存而讀取超時仍寫「做不到」",
    file: "src/ui/Script.html",
    find: "actionSaved_ ? SAVED_NOT_REFRESHED_TITLE : actionErrorTitle_(label), err)",
    replace: "actionErrorTitle_(label), err)",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_saved_false",
    why: "伺服器說沒有儲存，仍寫「已經儲存」",
    file: "src/ui/Script.html",
    find: "/^apiSave/.test(fnName) && !(result && result.ok === false)",
    replace: "/^apiSave/.test(fnName)",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_bg_text",
    why: "背景更新失敗時視窗內沒有寫已經儲存",
    file: "src/ui/Script.html",
    find: "      if (modalOpen) setStatus(failText ||",
    replace: "      if (false) setStatus(failText ||",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ac_bg_again",
    why: "背景更新期間再儲存，之後沒有補讀",
    file: "src/ui/Script.html",
    find: "while (dashboardStale_ && seen !== staleSeq_ && runActionDepth_ === 0);",
    replace: "while (false);",
    tests: ["tests/round119_ac_grid.test.js"]
  },
  {
    id: "z119_ad_unav",
    why: "逐筆儲存不能服侍的日期沒有加鎖",
    file: "src/WebAppUnavailable.gs",
    find: "withMutationLock_('儲存不能服侍的日期', function () { return saveUnavailableLocked_(payload); });",
    replace: "saveUnavailableLocked_(payload);",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_role",
    why: "加入身分沒有加鎖",
    file: "src/WebAppRoles.gs",
    find: "  const saved = withMutationLock_('儲存身分', function () {\n    return writeBatchRows_(roleBatchSpec_(timezone), p, timezone);\n  });",
    replace: "  const saved = writeBatchRows_(roleBatchSpec_(timezone), p, timezone);",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_elig",
    why: "儲存崗位資格沒有加鎖",
    file: "src/WebAppEligibility.gs",
    find: "  return withMutationLock_('儲存崗位資格', function () { return saveEligibilityBatchLocked_(changes, quarterId); });",
    replace: "  return saveEligibilityBatchLocked_(changes, quarterId);",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_weight",
    why: "儲存排表偏好沒有加鎖",
    file: "src/WebAppWeightEdit.gs",
    find: "  return withMutationLock_('儲存排表偏好', function () { return savePersonPostWeightBatchLocked_(changes, options); });",
    replace: "  return savePersonPostWeightBatchLocked_(changes, options);",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_generate",
    why: "重新生成職事表沒有加鎖",
    file: "src/WebApp.gs",
    find: "  return withMutationLock_('重新生成職事表', function () { return generateRosterLocked_(quarterId); });",
    replace: "  return generateRosterLocked_(quarterId);",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_menu",
    why: "選單的寄送沒有加鎖",
    file: "src/Menu.gs",
    find: "withMutationLock_('寄送（測試模式）', function () { return sendStage_(target.quarterId, target.versionNo, stage); });",
    replace: "sendStage_(target.quarterId, target.versionNo, stage);",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_quarter",
    why: "建立新季度沒有加鎖",
    file: "src/NewQuarterWizard.gs",
    find: "withMutationLock_('建立新季度', function () { return executeNewQuarterWizard_(plan); });",
    replace: "executeNewQuarterWizard_(plan);",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_publish",
    why: "重試發佈公開連結沒有加鎖",
    file: "src/WebAppGuards.gs",
    find: "withMutationLock_('更新公開連結', function () { return publishPublicRoster_(quarterId); });",
    replace: "publishPublicRoster_(quarterId);",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_daily",
    why: "每日自動排程沒有加鎖",
    file: "src/Trigger.gs",
    find: "withMutationLockOrContinue_('每日自動排程檢查', AUTOMATION_LOCK_WAIT_MS, runDailyAutomationSteps_)",
    replace: "runDailyAutomationSteps_()",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_daily_skip",
    why: "排程等不到鎖就當日全部不做",
    file: "src/MutationLock.gs",
    find: "秒仍有另一個動作在進行，照樣執行');\n  return fn();",
    replace: "秒仍有另一個動作在進行，照樣執行');\n  return null;",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_flush",
    why: "放鎖之前沒有寫出緩衝",
    file: "src/MutationLock.gs",
    find: "    try { SpreadsheetApp.flush(); }",
    replace: "    try { }",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_suffix",
    why: "編號沒有隨機尾碼 ⇒ 同一秒撞號",
    file: "src/WebAppUnavailable.gs",
    find: "'UNAV-' + compactTimestamp_() + '-' + randomIdSuffix_();",
    replace: "'UNAV-' + compactTimestamp_();",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_ad_read_in",
    why: "讀更新後的列表時仍鎖住，下一筆要等",
    file: "src/WebAppUnavailable.gs",
    find: "function () { return saveUnavailableLocked_(payload); });",
    replace: "function () { const r = saveUnavailableLocked_(payload); return r.ok ? Object.assign(r, readUnavailableAfterSave_(payload.quarterId)) : r; });",
    tests: ["tests/round119_ad_locks.test.js"]
  },
  {
    id: "z119_af_first_only",
    why: "遇到第一位成員就停，寫不出另一位",
    file: "src/PostTeams.gs",
    find: "if (isPersonUnavailable_(m.personId, d, postId, context.unavailable || [])) { add('UNAVAILABLE')",
    replace: "if (out.length === 0 && isPersonUnavailable_(m.personId, d, postId, context.unavailable || [])) { add('UNAVAILABLE')",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_blank_claim",
    why: "有留空仍寫「沒有留空」",
    file: "src/RosterFollowUp.gs",
    find: "        + (blank.length === 0\n",
    replace: "        + (true\n",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_warn_style",
    why: "有留空不用警告樣式",
    file: "src/RosterFollowUp.gs",
    find: "      warn: blank.length > 0,",
    replace: "      warn: false,",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_false_reason",
    why: "名單上可以而沒有安排到，仍寫「沒有兩人都可以的主日」",
    file: "src/RosterFollowUp.gs",
    find: "        if (blocks.length === 0) allBlocked = false;\n",
    replace: "",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_choir_names",
    why: "全組詩班獻詩仍逐個寫名",
    file: "src/RosterFollowUp.gs",
    find: "    if (g.kind === 'CHOIR' && g.names.length === memberCount) return '詩班獻詩';\n",
    replace: "",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_soft_as_block",
    why: "「盡量」規則當作不能擔任",
    file: "src/RosterFollowUp.gs",
    find: "filter(function (v) { return v.level === RULE_LEVELS.HARD; })[0];\n    const label",
    replace: "filter(function (v) { return true; })[0];\n    const label",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_team_plan",
    why: "不計組合週，漏了「只在影音組合週事奉」",
    file: "src/RosterFollowUp.gs",
    find: "      teamPlan: teamPlan\n",
    replace: "      teamPlan: null\n",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_self_count",
    why: "計算時把那一格自己也計入",
    file: "src/RosterFollowUp.gs",
    find: "    const today = (byDate[cell.serviceDate] || []).filter(function (a) { return a !== cell; });",
    replace: "    const today = (byDate[cell.serviceDate] || []).slice();",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_prev_week",
    why: "上一個主日沒有計入 ⇒ 連續兩週看不到",
    file: "src/RosterFollowUp.gs",
    find: "i > 0 ? withoutFollowChairs_(context, context.serviceDates[i - 1], postsOf(byDate[dates[i - 1]] || []))",
    replace: "i > 0 ? {}",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_manual_listed",
    why: "人手填的格當作系統的安排",
    file: "src/RosterFollowUp.gs",
    find: "if (!a.personId || (a.assignSource !== ASSIGN_SOURCE.AUTO && a.assignSource !== ASSIGN_SOURCE.FORCED)) return;",
    replace: "if (!a.personId) return;",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_soft_listed",
    why: "「盡量」規則逐格列出",
    file: "src/RosterFollowUp.gs",
    find: "      if (v.level === RULE_LEVELS.SEMI_HARD && semi",
    replace: "      if (semi",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_stale_version",
    why: "狀態卡不看最新一版",
    file: "src/RosterFollowUp.gs",
    find: "Number(r[C.VERSION_NO]) === Number(versionNo);",
    replace: "Number(r[C.VERSION_NO]) === 0;",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_fail_breaks",
    why: "計算失敗令生成變成失敗",
    file: "src/RosterFollowUp.gs",
    find: "    log_('WARN', '計算排不到人的格失敗：' + err.message);\n    return { error: err.message };",
    replace: "    throw err;",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_ui_ok_always",
    why: "算不到時寫「全部排好」",
    file: "src/ui/ScriptRosterFollowUp.html",
    find: "    if (!f || f.error) {",
    replace: "    if (!f || f.error) { return [make('div', { text: '全部排好。' })];",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_ui_note_warn",
    why: "組合說明用警告樣式",
    file: "src/ui/ScriptRosterFollowUp.html",
    find: "className: n.warn ? 'warn-head' : 'lines' }),",
    replace: "className: 'warn-head' }),",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_ui_no_ways",
    why: "沒有列出做法",
    file: "src/ui/ScriptRosterFollowUp.html",
    find: "    way(3, FOLLOW_UP_WAYS.FILL_IN, []);\n",
    replace: "",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_ui_late",
    why: "遲來的回覆蓋過新季度",
    file: "src/ui/ScriptRosterFollowUp.html",
    find: "    if (seq !== followUpSeq_) return;\n    clear(box);\n    followUpShownFor_",
    replace: "    clear(box);\n    followUpShownFor_",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_ui_silent_fail",
    why: "讀不到時當作沒有問題",
    file: "src/ui/ScriptRosterFollowUp.html",
    find: "      box.hidden = false;\n      return;",
    replace: "      box.hidden = true;\n      return;",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_ui_not_loaded",
    why: "狀態卡沒有讀跟進事項",
    file: "src/ui/Script.html",
    find: "    if (typeof loadRosterFollowUp_ === 'function') loadRosterFollowUp_(dashboardState_);\n",
    replace: "",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_af_confirm_no_date",
    why: "確認窗沒有列出是哪個主日",
    file: "src/StaffingCheck.gs",
    find: "dateSpecific: STAFFING_DATE_REASONS.indexOf(reason) !== -1",
    replace: "dateSpecific: false",
    tests: ["tests/round119_af_follow_up.test.js"]
  },
  {
    id: "z119_ae_pre_ignored",
    why: "未填數目沒有扣除已預先安排的主日",
    file: "src/WebAppPreQuarter.gs",
    find: "    const pre = readPreAssignmentsSafe_(quarterId, timezone);",
    replace: "    const pre = {};",
    tests: ["tests/round119_ae_small_fixes.test.js"]
  },
  {
    id: "z119_ae_pre_always",
    why: "生成之後仍把預先安排當作已填",
    file: "src/WebAppPreQuarter.gs",
    find: "  } else {\n    // 第一百一十九輪批次 AE 組：還未生成",
    replace: "  }\n  {\n    // 第一百一十九輪批次 AE 組：還未生成",
    tests: ["tests/round119_ae_small_fixes.test.js"]
  },
  {
    id: "z119_ae_combined_count",
    why: "合堂主日仍計入未填",
    file: "src/WebAppPreQuarter.gs",
    find: "function (d) { return combined.indexOf(d.serviceDate) === -1; }",
    replace: "function (d) { return true; }",
    tests: ["tests/round119_ae_small_fixes.test.js"]
  },
  {
    id: "z119_ae_combined_text",
    why: "沒有寫明由合堂安排",
    file: "src/WebAppPreQuarter.gs",
    find: "(combined.length === 0 ? '' :",
    replace: "(true ? '' :",
    tests: ["tests/round119_ae_small_fixes.test.js"]
  },
  {
    id: "z119_ae_sync_locks",
    why: "背景同步之後鎖住畫面",
    file: "src/ui/ScriptZone3.html",
    find: "      refreshDashboardInBackground_('出席系統的資料已更新，只是狀態卡未能更新；關閉這個視窗後按頁頂的「重新整理」。').then(",
    replace: "      runAction('重新整理', () => loadDashboard({ keepModal: true })).then(",
    tests: ["tests/round119_ae_small_fixes.test.js"]
  },
  {
    id: "z119_ae_sync_text",
    why: "更新失敗時寫錯是儲存",
    file: "src/ui/ScriptZone3.html",
    find: "refreshDashboardInBackground_('出席系統的資料已更新，只是狀態卡未能更新；關閉這個視窗後按頁頂的「重新整理」。')",
    replace: "refreshDashboardInBackground_()",
    tests: ["tests/round119_ae_small_fixes.test.js"]
  },
  {
    id: "z119_ae_review_text",
    why: "規則審閱表沒有顧及之後機會的說明",
    file: "src/RuleReview.gs",
    find: "系統會趁他可以的時候先排他，",
    replace: "",
    tests: ["tests/round119_ae_small_fixes.test.js"]
  },
  {
    id: "z120_ba_order",
    why: "列號由第幾筆推算 ⇒ 中間有空白行就寫到上一行",
    file: "src/SheetReader.gs",
    find: "    if (!isEmpty) out.push({ sheetRow: i + 3, record: record });",
    replace: "    if (!isEmpty) out.push({ sheetRow: out.length + 3, record: record });",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_find",
    why: "findRowById_ 還原為用 readSheet_ 的次序推算",
    file: "src/WebAppRoster3Common.gs",
    find: "readSheetWithRowNumbers_(sheetName).filter(function (item) {",
    replace: "readSheet_(sheetName).map(function (r, i) { return { sheetRow: i + 3, record: r }; }).filter(function (item) {",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_blank_id",
    why: "編號空白時配對到沒有編號的一行",
    file: "src/WebAppRoster3Common.gs",
    find: "  const hits = target === '' ? [] : readSheet",
    replace: "  const hits = readSheet",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_dup_warn",
    why: "編號重複時沒有留下 WARN",
    file: "src/WebAppRoster3Common.gs",
    find: "  if (hits.length > 1) {",
    replace: "  if (false) {",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_dup_first",
    why: "編號重複時用了最後一筆",
    file: "src/WebAppRoster3Common.gs",
    find: "  return { sheetRow: hits[0].sheetRow, record: hits[0].record };",
    replace: "  return { sheetRow: hits[hits.length - 1].sheetRow, record: hits[hits.length - 1].record };",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_index_first",
    why: "一次過對照表在編號重複時用了最後一筆",
    file: "src/SheetReader.gs",
    find: "{ duplicated[id] = true; return; }",
    replace: "{ duplicated[id] = true; }",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_elig",
    why: "事奉人員名單取消勾選寫到另一行",
    file: "src/WebAppEligibility.gs",
    find: "{ record: row, sheetRow: item.sheetRow };",
    replace: "{ record: row, sheetRow: Object.keys(existing).length + 3 };",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_weight",
    why: "排表偏好解除寫到另一行",
    file: "src/WebAppWeightEdit.gs",
    find: "      sheetRow: item.sheetRow,",
    replace: "      sheetRow: i + 3,",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_hwcas",
    why: "出席系統同步把電郵寫到另一個人",
    file: "src/HwcasSync.gs",
    find: "      sheetRow: item.sheetRow,",
    replace: "      sheetRow: item.sheetRow - 1,",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_combined",
    why: "合堂跳過崗位補填寫到另一個主日",
    file: "src/CombinedSkipBackfill.gs",
    find: "    items.map(function (x) { return x.sheetRow; }));",
    replace: "    items.map(function (x, i) { return i + 3; }));",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_special",
    why: "特別主日列表交給畫面的列號少一",
    file: "src/WebAppPreQuarterEdit.gs",
    find: "        sheetRow: item.sheetRow,",
    replace: "        sheetRow: item.sheetRow - 1,",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_decide",
    why: "確認申報寫到另一個人的申報",
    file: "src/PersonalUnavailable.gs",
    find: "subRows[id].sheetRow, updates);",
    replace: "subs.indexOf(s) + 3, updates);",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_ba_withdraw",
    why: "撤回申報寫到另一個人的申報",
    file: "src/PersonalUnavailable.gs",
    find: "  writeRowFields_(sheet, headers, found.sheetRow, (function () {",
    replace: "  writeRowFields_(sheet, headers, found.sheetRow - 1, (function () {",
    tests: ["tests/round120_ba_row_numbers.test.js"]
  },
  {
    id: "z120_bb_dup",
    why: "同名的全域函式再次出現",
    file: "src/UnavailableGrid.gs",
    find: "/** 這段日期之內有沒有星期日。**純函式。** */",
    replace: "function shiftDateString_(d, n) { return d; }\n/** 這段日期之內有沒有星期日。**純函式。** */",
    tests: ["tests/round120_bb_duplicates.test.js"]
  },
  {
    id: "z120_bb_list",
    why: "讀不到季度日期 ⇒ 〔不能服侍的日期〕整個打不開",
    file: "src/WebAppUnavailable.gs",
    find: "    log_('WARN', 'buildUnavailableList_ 讀不到季度日期：' + err.message);",
    replace: "    throw err;",
    tests: ["tests/round120_bb_duplicates.test.js"]
  },
  {
    id: "z120_bb_swallow",
    why: "讀不到季度時靜靜當作沒有這一季 ⇒ 自動確認略過、等候確認的數目變成 0",
    file: "src/PersonalUnavailable.gs",
    find: "  const q = findQuarter_(String(quarterId || '').trim());\n  if (!q) return null;\n  const start = toDateString_(q[COLUMNS.QUARTERS.START_DATE], timezone);",
    replace: "  let q = null; try { q = findQuarter_(String(quarterId || '').trim()); } catch (e) { return null; }\n  if (!q) return null;\n  const start = toDateString_(q[COLUMNS.QUARTERS.START_DATE], timezone);",
    tests: ["tests/round120_bb_duplicates.test.js"]
  },
  {
    id: "z120_bb_key",
    why: "名單收件人的鍵沒有 LIST: ⇒ 〔選擇收件人〕選不到審閱名單",
    file: "src/SendBatch.gs",
    find: "  return 'LIST:' + String(r.email || '').trim().toLowerCase();",
    replace: "  return String(r.email || '').trim().toLowerCase();",
    tests: ["tests/round120_bb_duplicates.test.js", "tests/send_options.test.js"]
  },
  {
    id: "z120_bb_resume",
    why: "續寄時認不出名單收件人已經寄過，多寄一封",
    file: "src/SendBatch.gs",
    find: "    const key = sendRecipientKey_({ personId: row[C.PERSON_ID], email: row[C.EMAIL] });",
    replace: "    const key = String(row[C.PERSON_ID] || String(row[C.EMAIL] || '').trim().toLowerCase());",
    tests: ["tests/round120_bb_duplicates.test.js"]
  },
  {
    id: "z120_bc_len",
    why: "姓名只認三個字，六字姓名（連稱謂）又會漏網",
    file: "tools/scan-staged-secrets.js",
    find: "[\\\\p{Script=Han}]{1,3}?)'",
    replace: "[\\\\p{Script=Han}]{1,2}?)'",
    tests: ["tests/round120_bc_name_scan.test.js"]
  },
  {
    id: "z120_bc_level",
    why: "姓名連稱謂降為提示，不再擋 commit",
    file: "tools/scan-staged-secrets.js",
    find: "severity: 'HIGH', kind: '姓名連稱謂'",
    replace: "severity: 'MEDIUM', kind: '姓名連稱謂'",
    tests: ["tests/round120_bc_name_scan.test.js"]
  },
  {
    id: "z120_bc_wired",
    why: "commit 前的關卡沒有執行姓名連稱謂檢查",
    file: "tools/scan-staged-secrets.js",
    find: "    .concat(scanTitledNames(lines))\n",
    replace: "",
    tests: ["tests/round120_bc_name_scan.test.js"]
  },
  {
    id: "z120_bc_listed",
    why: "commit 前的關卡沒有核對本機名單",
    file: "tools/scan-staged-secrets.js",
    find: "    .concat(scanListedNames(lines, names))\n",
    replace: "",
    tests: ["tests/round120_bc_name_scan.test.js"]
  },
  {
    id: "z120_bc_fiction",
    why: "虛構姓名都擋，文件和測試無法示範",
    file: "tools/scan-staged-secrets.js",
    find: "      if (isFictionalName(name)) continue;\n",
    replace: "",
    tests: ["tests/round120_bc_name_scan.test.js"]
  },
  {
    id: "z120_bc_titles",
    why: "只認牧師一種稱謂",
    file: "tools/known-names.js",
    find: "const TITLE_SOURCE = '(?:' + TITLES.join('|') + ')';",
    replace: "const TITLE_SOURCE = '(?:牧師)';",
    tests: ["tests/round120_bc_name_scan.test.js"]
  },
  {
    id: "z120_bc_cells",
    why: "由試算表抽取時最多四個字，較長的姓名抽不到",
    file: "tools/known-names.js",
    find: "CJK + '{2,6}$'",
    replace: "CJK + '{2,4}$'",
    tests: ["tests/round120_bc_name_scan.test.js"]
  },
  {
    id: "z120_bc_dir",
    why: "browser-test 之內的試算表沒有讀",
    file: "tools/known-names.js",
    find: "[path.join(repoRoot, '..'), path.join(repoRoot, 'browser-test')]",
    replace: "[path.join(repoRoot, '..')]",
    tests: ["tests/round120_bc_name_scan.test.js"]
  },
  {
    id: "z120_bc_grep",
    why: "認不出 git grep 輸出時當作沒有問題",
    file: "tools/scan-staged-secrets.js",
    find: "    if (!m) throw new Error('認不出 git grep 的輸出格式，不可以當作沒有問題繼續');",
    replace: "    if (!m) return;",
    tests: ["tests/round120_bc_name_scan.test.js"]
  },
  {
    id: "z120_bd_note",
    why: "生成後備註不再用狀態卡的原因",
    file: "src/Generator.gs",
    find: "  result.warnings = explainGapWarnings_(context, result);\n",
    replace: "",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_apply",
    why: "套用申報後待補格的備註沒有名單上各人的情況",
    file: "src/RequestsApply.gs",
    find: "  addGapReasons_(plan.context, assignments, pendingBackfillCells);\n",
    replace: "",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_locked",
    why: "鎖定而沒有人的格不用狀態卡同一句",
    file: "src/RosterFollowUp.gs",
    find: "  return cell.assignSource === ASSIGN_SOURCE.LOCKED\n",
    replace: "  return false\n",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_fallback",
    why: "計算不到原因時拋錯，令生成或套用失敗",
    file: "src/RosterFollowUp.gs",
    find: "      return GAP_REASON_FALLBACK_TEXT;\n",
    replace: "      throw err;\n",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_keep",
    why: "有人的格的規則提示都被改掉",
    file: "src/RosterFollowUp.gs",
    find: "    if (!gaps[key]) return null;\n",
    replace: "",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_mutex",
    why: "同日互斥的原因又寫崗位代號",
    file: "src/Generator.gs",
    find: "clash.map(function (id) { return findPost_(state.context.posts, id).postNameTC; }).join('、')",
    replace: "clash.join('、')",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_consec",
    why: "連續兩週的原因又寫設定欄名稱",
    file: "src/Generator.gs",
    find: "        '上一週同崗位已是此人'));",
    replace: "        '上一週同崗位已是此人（Posts.AllowConsecutive=' + post.allowConsecutive + '）'));",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_unknown",
    why: "建議表備註沒有原因時退回規則代號",
    file: "src/SuggestionSheet.gs",
    find: "'這一格違反了規則（' + (p.reason || RULE_REASON_UNKNOWN_TEXT)",
    replace: "'這一格違反了規則（' + (p.reason || p.brokenRuleId)",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_fill",
    why: "做法沒有寫明要勾「保留我的安排」",
    file: "src/ui/ScriptRosterFollowUp.html",
    find: "不在這個崗位名單的人，要勾「保留我的安排」；",
    replace: "",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_cancel",
    why: "只有取消時又叫人避開日期",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "(changes.some((c) => c.add.length + c.posts.length > 0)",
    replace: "(true",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_mixed",
    why: "有新增時沒有寫要避開日期",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "(changes.some((c) => c.add.length + c.posts.length > 0)",
    replace: "(false",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_closegrid",
    why: "整表輸入關閉後，過時的狀態卡沒有更新",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "requestCloseModal(closeModalKeepScreen_)",
    replace: "requestCloseModal()",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_closelist",
    why: "列表關閉時又鎖住整個畫面",
    file: "src/ui/ScriptZone3.html",
    find: "      openModal('不能服侍的日期', nodes, [button('關閉', () => closeModalKeepScreen_(), '')]);\n      return;",
    replace: "      openModal('不能服侍的日期', nodes, [button('關閉', () => closeModalAndRefresh(), '')]);\n      return;",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_closeall",
    why: "全部季度的列表關閉時又鎖住整個畫面",
    file: "src/ui/ScriptZone3.html",
    find: "      nodes.push(box);\n    }\n\n    openModal('不能服侍的日期', nodes, [button('關閉', () => closeModalKeepScreen_(), '')]);",
    replace: "      nodes.push(box);\n    }\n\n    openModal('不能服侍的日期', nodes, [button('關閉', () => closeModalAndRefresh(), '')]);",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_always",
    why: "已經是最新仍然再載入一次",
    file: "src/ui/Script.html",
    find: "    if (dashboardStale_ || dashboardLoadFailed_) refreshDashboardInBackground_();",
    replace: "    refreshDashboardInBackground_();",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_retry",
    why: "上一次更新失敗，關閉時不再試",
    file: "src/ui/Script.html",
    find: "    if (dashboardStale_ || dashboardLoadFailed_) refreshDashboardInBackground_();",
    replace: "    if (dashboardStale_) refreshDashboardInBackground_();",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_mark",
    why: "背景更新期間沒有寫明是舊資料",
    file: "src/ui/Script.html",
    find: "    showDashboardUpdating_(true);\n",
    replace: "",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_unmark",
    why: "更新完成後標示不消失",
    file: "src/ui/Script.html",
    find: "      showDashboardUpdating_(false);\n",
    replace: "",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z120_bd_gap",
    why: "兩個按鈕之間又沒有間距",
    file: "src/ui/ScriptZone3.html",
    find: "    ], 'row row-right'));   // 第一百二十輪",
    replace: "    ], 'row-right'));   // 第一百二十輪",
    tests: ["tests/round120_bd_small_fixes.test.js"]
  },
  {
    id: "z121_ca_merge_posts",
    why: "崗位不同的連續主日合併成一行",
    file: "src/UnavailableGrid.gs",
    find: "x.all === target[d].all && x.postIds === postIds && x.reason === reason",
    replace: "x.all === target[d].all",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_rest_posts",
    why: "拆開時其餘日子的崗位遺失",
    file: "src/UnavailableGrid.gs",
    find: "          postIds: all ? '' : String(r.postIds || ''), reason",
    replace: "          postIds: '', reason",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_rest_scope",
    why: "拆開時其餘日子變成全部崗位",
    file: "src/UnavailableGrid.gs",
    find: "appliesTo: all ? UNAVAILABLE_VALUES.APPLIES_TO_ALL : r.appliesTo,",
    replace: "appliesTo: UNAVAILABLE_VALUES.APPLIES_TO_ALL,",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_same_order",
    why: "崗位次序不同就當作有改動",
    file: "src/UnavailableGrid.gs",
    find: "(postIds || []).slice().sort().join(',')",
    replace: "(postIds || []).join(',')",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_old_reason",
    why: "更改崗位時原本的原因遺失",
    file: "src/UnavailableGrid.gs",
    find: "filter(function (t, i, all) { return t && all.indexOf(t) === i; }).join('；')",
    replace: "filter(function () { return false; }).join('；')",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_allornone",
    why: "有不合格的格仍然寫入其餘的格",
    file: "src/UnavailableGrid.gs",
    find: "  if (bad.length > 0) {\n    return Object.assign",
    replace: "  if (false) {\n    return Object.assign",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_emptyposts",
    why: "指定崗位而沒有崗位也接受",
    file: "src/UnavailableGrid.gs",
    find: "      if (ids.length === 0) refuse('選了「指定崗位」，但沒有勾選崗位');\n      else if",
    replace: "      if",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_unkpost",
    why: "崗位表沒有的崗位也接受",
    file: "src/UnavailableGrid.gs",
    find: "      else if (ids.some(function (x) { return postIds.indexOf(x) === -1; })) refuse('有崗位不在崗位表內');\n",
    replace: "",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_badday",
    why: "不是這一季的主日靜靜略過",
    file: "src/UnavailableGrid.gs",
    find: "      if (dates.indexOf(d) === -1) { refuse('不是這一季的主日'); return; }\n",
    replace: "      if (dates.indexOf(d) === -1) return;\n",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_dupday",
    why: "同一批次內同一日重複也接受",
    file: "src/UnavailableGrid.gs",
    find: "      if (seen[d]) { refuse('同一日出現多過一次'); return; }\n",
    replace: "",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_dupperson",
    why: "同一個人出現兩次也接受",
    file: "src/UnavailableGrid.gs",
    find: "    if (people[id]) { bad.push({ personId: id, date: '', what: '在這一次改動之中出現多過一次' }); return; }\n",
    replace: "",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_write_posts",
    why: "寫入時沒有寫崗位",
    file: "src/UnavailableGrid.gs",
    find: "      record[U.POST_IDS] = s.postIds;",
    replace: "      record[U.POST_IDS] = '';",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_audit_posts",
    why: "AuditLog 沒有寫明只限哪些崗位",
    file: "src/UnavailableGrid.gs",
    find: "s.from + ' 至 ' + s.to + scope(s);",
    replace: "s.from + ' 至 ' + s.to;",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_noscope",
    why: "未勾任何崗位也可以勾格",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "    if (ids.length === 0) {\n      setStatus('適用崗位",
    replace: "    if (false) {\n      setStatus('適用崗位",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_scope_all",
    why: "選了指定崗位仍然勾成全部崗位",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "    if (ug_.scope.mode === 'ALL') return true;",
    replace: "    if (true) return true;",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_canon",
    why: "畫面上崗位次序不同就當作不同",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "    return '#' + ids.slice().sort((a, b) => (order.indexOf(a) - order.indexOf(b)) || (a < b ? -1 : 1)).join(',');",
    replace: "    return '#' + ids.join(',');",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_celltext",
    why: "格內崗位太長時沒有縮短",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "names.length === 1 || all.length <= UG_MAX_CELL_TEXT ? all",
    replace: "true ? all",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_was",
    why: "摘要沒有寫明原本是哪些崗位",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "'（原本：' + ugWasText_(c.personId, d) + '）'",
    replace: "''",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_was_both",
    why: "同一日有兩種紀錄時摘要只寫一種",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "(extra ? '，另有只限' + ugPostNames_(extra).join('、') + '的紀錄' : '')",
    replace: "''",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_send",
    why: "指定崗位的改動沒有送出",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "c.posts.length ? { posts: c.posts } : {}",
    replace: "{}",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_refused",
    why: "伺服器拒絕之後不合格的格沒有標示",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "      (res.bad || []).forEach((b) => { ug_.bad[b.personId + '|' + b.date] = b.what; });\n",
    replace: "",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_viewonly",
    why: "只可查看的人可以在畫面上改格",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "    if (viewOnly_) return;\n    const mine",
    replace: "    const mine",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_errbox",
    why: "伺服器拒絕的原因沒有寫在畫面上",
    file: "src/ui/ScriptUnavailableGrid.html",
    find: "openModal('不能服侍的日期：整表輸入', [batchErrorBox_(ug_.error), notice]",
    replace: "openModal('不能服侍的日期：整表輸入', [notice]",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_savedtext",
    why: "已儲存而讀取失敗時沒有寫明",
    file: "src/ui/ScriptBatchInput.html",
    find: "(res.refreshError ? SAVED_NOT_REFRESHED_TITLE",
    replace: "(false ? SAVED_NOT_REFRESHED_TITLE",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_postsrow",
    why: "崗位勾選直排，把整張表推到視窗以外",
    file: "src/ui/Style.html",
    find: ".prop-opts.ug-scope-posts { flex-direction: row;",
    replace: ".prop-opts.ug-scope-posts { flex-direction: column;",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_ca_keepall",
    why: "整表輸入每行的按鈕逐字換行",
    file: "src/ui/Style.html",
    find: "min-height: 0; word-break: keep-all; flex: 0 0 auto; }",
    replace: "min-height: 0; }",
    tests: ["tests/round121_ca_grid_posts.test.js"]
  },
  {
    id: "z121_cb_allornone",
    why: "有不合格的一行仍然寫入其餘的行",
    file: "src/BatchRows.gs",
    find: "  if (plan.bad.length > 0) {",
    replace: "  if (false) {",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_stale",
    why: "打開畫面之後有人改過同一格，直接蓋過",
    file: "src/BatchRows.gs",
    find: "      if (inputBatchValue_(field, (u.was || {})[k]) !== current[id][k]) {",
    replace: "      if (false) {",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_duprow",
    why: "同一行在同一次改動出現兩次沒有擋住",
    file: "src/BatchRows.gs",
    find: "    if (seen[id]) {",
    replace: "    if (false) {",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_repeat",
    why: "重複送出時多寫一行",
    file: "src/BatchRows.gs",
    find: "      if (existing[signature(values)]) { unchanged++; return; }\n",
    replace: "",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_onlychanged",
    why: "沒有改變的格也寫入",
    file: "src/BatchRows.gs",
    find: "      if (value === current[id][k]) return;\n",
    replace: "",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_unknownperson",
    why: "名單以外的人沒有擋住",
    file: "src/BatchRows.gs",
    find: "    if (personId && !nameIndex[personId]) {",
    replace: "    if (false) {",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_field",
    why: "可以修改不應該修改的欄位",
    file: "src/BatchRows.gs",
    find: "      if (!field) { stale = '有不可以修改的欄位'; return; }",
    replace: "      if (!field) return;",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_formula",
    why: "新行的文字沒有防止變成公式",
    file: "src/BatchRows.gs",
    find: "spec.fields[k].type === 'text' ? sheetSafeText_(value) : value",
    replace: "value",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_lift_action",
    why: "解除沒有記為 EXCLUSION_LIFT",
    file: "src/BatchRows.gs",
    find: "audit(lifted ? spec.actions.lift : spec.actions.update",
    replace: "audit(spec.actions.update",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_lock",
    why: "儲存沒有拿鎖",
    file: "src/WebAppExclusions.gs",
    find: "  const saved = withMutationLock_('暫時不做某崗位', function () {\n    return writeBatchRows_(exclusionBatchSpec_(timezone), p, timezone);\n  });",
    replace: "  const saved = writeBatchRows_(exclusionBatchSpec_(timezone), p, timezone);",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_oldreason",
    why: "原本沒有原因的舊行不可以解除",
    file: "src/WebAppExclusions.gs",
    find: "touched('reason') ? values :",
    replace: "true ? values :",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_post",
    why: "崗位不在崗位表仍然寫入",
    file: "src/WebAppExclusions.gs",
    find: "touched('postId') && !postNames[values.postId]",
    replace: "false",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_guard",
    why: "只可查看的人可以儲存",
    file: "src/WebAppExclusions.gs",
    find: "function apiSaveExclusionsBatch(payload) {\n  assertWebAppRequestAllowed_();",
    replace: "function apiSaveExclusionsBatch(payload) {",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_fill",
    why: "套用到所有新行把空白的也套用",
    file: "src/ui/ScriptBatchInput.html",
    find: "    const keys = br_.spec.fillKeys.filter((k) => br_.fill[k]);",
    replace: "    const keys = br_.spec.fillKeys.slice();",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_fillold",
    why: "套用到所有新行連現有的行也改了",
    file: "src/ui/ScriptBatchInput.html",
    find: "    br_.rows.filter((r) => r.isNew).forEach((r) => { keys",
    replace: "    br_.rows.forEach((r) => { keys",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_filter",
    why: "搜尋時未儲存的行看不到",
    file: "src/ui/ScriptBatchInput.html",
    find: "(!k || brDirty_(r)\n",
    replace: "(!k\n",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_baddate",
    why: "不存在的日期沒有擋住",
    file: "src/ui/ScriptBatchInput.html",
    find: "    return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);",
    replace: "    return true;",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_guardui",
    why: "有未儲存的改動，關閉之前沒有提示",
    file: "src/ui/ScriptBatchInput.html",
    find: "    setModalGuard_({ count: () => brDirtyRows_().length, back: brShow_ });\n",
    replace: "    setModalGuard_(null);\n",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_badmark",
    why: "伺服器拒絕之後不合格的一行沒有標示",
    file: "src/ui/ScriptBatchInput.html",
    find: "r.what = r.what ? r.what + '；' + b.what : b.what;",
    replace: "r.what = '';",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_sendall",
    why: "修改時把沒有改變的欄也送出",
    file: "src/ui/ScriptBatchInput.html",
    find: "    const pick = (r, from) => brChanged_(r)",
    replace: "    const pick = (r, from) => brFieldsOf_(r)",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_resend",
    why: "已儲存而讀取失敗時，新行仍然當作未儲存",
    file: "src/ui/ScriptBatchInput.html",
    find: "      br_.rows = br_.rows.filter((r) => !r.isNew);\n",
    replace: "",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_rebase",
    why: "已儲存而讀取失敗時，修改仍然當作未儲存",
    file: "src/ui/ScriptBatchInput.html",
    find: "      br_.rows.forEach((r) => { r.base = Object.assign({}, r.now); });\n",
    replace: "",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_picked",
    why: "取消勾選崗位沒有作用",
    file: "src/ui/ScriptBatchInput.html",
    find: "          if (!cb.checked && i !== -1) picked.splice(i, 1);\n",
    replace: "",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_viewonly",
    why: "只可查看的人可以在畫面上輸入",
    file: "src/ui/ScriptBatchInput.html",
    find: "    node.disabled = viewOnly_;\n",
    replace: "",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_overlap",
    why: "摘要沒有提示重疊",
    file: "src/ui/ScriptZone3.html",
    find: "    if (texts.length === 0) return [];",
    replace: "    return [];",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_overlapoff",
    why: "停用的行也當作重疊",
    file: "src/ui/ScriptZone3.html",
    find: "      if (r.isNew ? !r.personId : !r.now.active) return;\n",
    replace: "",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_liftwrite",
    why: "解除限制填的不是今日",
    file: "src/ui/ScriptZone3.html",
    find: "brFill_(r, 'effectiveTo', exclusionData.today)",
    replace: "brFill_(r, 'effectiveTo', '')",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_liftedbtn",
    why: "已解除的行仍然有解除限制",
    file: "src/ui/ScriptZone3.html",
    find: "rowButtons: (r) => (r.meta.lifted ? []",
    replace: "rowButtons: (r) => (false ? []",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cb_blockadd",
    why: "只可查看的人可以按加一行",
    file: "src/ui/Script.html",
    find: "    /^加一行$/, /^加一位$/\n",
    replace: "    /^加一位$/\n",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z121_cc_conflict",
    why: "同一人同一身分重疊沒有擋住",
    file: "src/BatchRows.gs",
    find: "  if (bad.length === 0 && spec.conflicts) {",
    replace: "  if (false) {",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_range",
    why: "相接而不重疊的期間當作重疊",
    file: "src/BatchRows.gs",
    find: "&& (b.effectiveFrom || '') <= (a.effectiveTo || '9999-12-31');",
    replace: ";",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_notesonly",
    why: "舊資料本來已經重疊，只改備註也被擋住",
    file: "src/WebAppRoles.gs",
    find: "r.changed.some(function (k) { return k !== 'notes'; })",
    replace: "r.changed.length > 0",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_untouched",
    why: "舊資料重疊阻礙其他改動",
    file: "src/WebAppRoles.gs",
    find: "    if (!touched) return;\n",
    replace: "",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_inactive",
    why: "停用的行也當作重疊",
    file: "src/WebAppRoles.gs",
    find: "rows.filter(function (r) { return r.values.active; })",
    replace: "rows.slice()",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_samerole",
    why: "不同身分也當作重疊",
    file: "src/WebAppRoles.gs",
    find: "x.values.personId === r.values.personId && x.values.roleCode === r.values.roleCode",
    replace: "x.values.personId === r.values.personId",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_upper",
    why: "身分代號沒有轉為大寫",
    file: "src/BatchRows.gs",
    find: "  return field.type === 'code' ? text.toUpperCase() : text;",
    replace: "  return text;",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_lock",
    why: "儲存身分沒有拿鎖",
    file: "src/WebAppRoles.gs",
    find: "  const saved = withMutationLock_('儲存身分', function () {\n    return writeBatchRows_(roleBatchSpec_(timezone), p, timezone);\n  });",
    replace: "  const saved = writeBatchRows_(roleBatchSpec_(timezone), p, timezone);",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_guard",
    why: "只可查看的人可以儲存身分",
    file: "src/WebAppRoles.gs",
    find: "function apiSaveRolesBatch(payload) {\n  assertWebAppRequestAllowed_();",
    replace: "function apiSaveRolesBatch(payload) {",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_shown",
    why: "備註和名字一樣仍然顯示",
    file: "src/ui/ScriptZone3.html",
    find: "shown: (r) => (r.isNew ? '' : r.meta.notesDisplay) }",
    replace: "shown: (r) => (r.isNew ? '' : r.base.notes) }",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_notesraw",
    why: "沒有改過的備註被當作改動或抹去",
    file: "src/ui/ScriptZone3.html",
    find: "effectiveTo: r.effectiveTo, notes: r.notes, active: r.active }\n      }))), []),",
    replace: "effectiveTo: r.effectiveTo, notes: r.notesDisplay, active: r.active }\n      }))), []),",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_uioverlap",
    why: "畫面沒有先核對重疊",
    file: "src/ui/ScriptZone3.html",
    find: "        const other = live(r) && !onlyNotes &&",
    replace: "        const other = false && !onlyNotes &&",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_holders",
    why: "摘要的現任名單計入已停用的人",
    file: "src/ui/ScriptZone3.html",
    find: "rows.filter((r) => (r.isNew ? r.personId : r.now.active) && r.now.roleCode",
    replace: "rows.filter((r) => r.now.roleCode",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_holdersto",
    why: "摘要的現任名單計入已卸任的人",
    file: "src/ui/ScriptZone3.html",
    find: "(r.now.effectiveFrom || '') <= today && (r.now.effectiveTo || '9999-12-31') >= today)",
    replace: "(r.now.effectiveFrom || '') <= today)",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_holdersnone",
    why: "摘要沒有寫今日現任名單",
    file: "src/ui/ScriptZone3.html",
    find: "      summary: (dirty, rows) => [rolesAfterSaveNode_(rows)]",
    replace: "      summary: () => []",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_term",
    why: "按換屆之前沒有提示未儲存",
    file: "src/ui/ScriptZone3.html",
    find: "button('換屆', () => requestCloseModal(() => openTermChange()), 'danger')",
    replace: "button('換屆', () => openTermChange(), 'danger')",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_warn_active",
    why: "取消啟用沒有警告",
    file: "src/ui/ScriptZone3.html",
    find: "        !r.isNew && r.base.active && !r.now.active\n          ? '取消「啟用」＝這一行完全不算數",
    replace: "        false\n          ? '取消「啟用」＝這一行完全不算數",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cc_warn_end",
    why: "填生效至沒有警告",
    file: "src/ui/ScriptZone3.html",
    find: "        ended(r) ? '填了「生效至」",
    replace: "        false ? '填了「生效至」",
    tests: ["tests/round121_cc_roles.test.js"]
  },
  {
    id: "z121_cd_allornone",
    why: "有不合格的電郵仍然寫入其餘的",
    file: "src/ManualEmail.gs",
    find: "  if (bad.length > 0) {\n    return { ok: false, saved: 0, cleared: 0, bad: bad,",
    replace: "  if (false) {\n    return { ok: false, saved: 0, cleared: 0, bad: bad,",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_dup",
    why: "同一人在同一批次出現兩次沒有擋住",
    file: "src/ManualEmail.gs",
    find: "    else if (seen[key]) refuse(e, '同一個人出現多過一次');\n",
    replace: "",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_dupkind",
    why: "同一人的補填和指定當作重複",
    file: "src/ManualEmail.gs",
    find: "    const key = e.personId + '|' + e.preferred;",
    replace: "    const key = e.personId;",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_stale",
    why: "打開畫面之後有人改過，直接蓋過",
    file: "src/ManualEmail.gs",
    find: "    else if (e.was !== null && current(e) !== e.was && current(e) !== e.email) refuse(",
    replace: "    else if (false) refuse(",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_after",
    why: "已經寫好而讀不到畫面就變成儲存失敗",
    file: "src/ManualEmail.gs",
    find: "    return Object.assign(saved, { view: null, refreshError: err.message });",
    replace: "    throw err;",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_guard",
    why: "只可查看的人可以儲存電郵",
    file: "src/ManualEmail.gs",
    find: "function apiSaveManualEmails(quarterId, entries) {\n  assertWebAppRequestAllowed_();",
    replace: "function apiSaveManualEmails(quarterId, entries) {",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_people",
    why: "可以選的人沒有英文名及別名",
    file: "src/ManualEmail.gs",
    find: "people.push(pickable[personId] || {",
    replace: "people.push({",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_used",
    why: "同一人可以加兩次",
    file: "src/ui/ScriptZone2.html",
    find: "((manualEmailData_ || {}).preferred || []).concat(preferredEmailAdds_).forEach(",
    replace: "((manualEmailData_ || {}).preferred || []).forEach(",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_known",
    why: "已經設定的人可以再加",
    file: "src/ui/ScriptZone2.html",
    find: "((manualEmailData_ || {}).preferred || []).concat(preferredEmailAdds_).forEach(",
    replace: "preferredEmailAdds_.forEach(",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_uiformat",
    why: "畫面沒有核對電郵格式",
    file: "src/ui/ScriptZone2.html",
    find: "      else if (email && !looksLikeEmail(email)) manualEmailBad_",
    replace: "      else if (false) manualEmailBad_",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_noperson",
    why: "沒有選人的行沒有擋住",
    file: "src/ui/ScriptZone2.html",
    find: "      if (!x.personId) manualEmailBad_[x.key] = '沒有選人';\n      else if (!email",
    replace: "      if (!email",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_typed",
    why: "重畫之後未儲存的輸入消失",
    file: "src/ui/ScriptZone2.html",
    find: "    manualEmailInputs_.forEach((x) => { typed[x.key] = x.input.value; });\n",
    replace: "",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_typedadd",
    why: "重畫之後新行已輸入的電郵消失",
    file: "src/ui/ScriptZone2.html",
    find: "() => { x.email = x.input.value; delete",
    replace: "() => { delete",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_modalguard",
    why: "有未儲存的電郵，關閉之前沒有提示",
    file: "src/ui/ScriptZone2.html",
    find: "    setModalGuard_({ count: countManualEmailEdits_, back: () => renderManualEmails_() });\n",
    replace: "",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_badmark",
    why: "伺服器拒絕之後沒有標示不合格的一行",
    file: "src/ui/ScriptZone2.html",
    find: "manualEmailBad_[x.key] = b.what; })",
    replace: "void b; })",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_resend",
    why: "已儲存而讀取失敗時仍然當作未儲存",
    file: "src/ui/ScriptZone2.html",
    find: "r.view || manualEmailDataAfterSave_(manualEmailData_, changed.map((x, i) => Object.assign({ nameTC: x.name }, entries[i])))",
    replace: "r.view || manualEmailData_",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cd_viewonly",
    why: "只可查看的人可以改電郵",
    file: "src/ui/ScriptZone2.html",
    find: "    input.disabled = viewOnly_;\n    input.addEventListener('input', onInput);",
    replace: "    input.addEventListener('input', onInput);",
    tests: ["tests/round121_cd_emails.test.js"]
  },
  {
    id: "z121_cb_shown",
    why: "備註和名字一樣仍然顯示",
    file: "src/ui/ScriptZone3.html",
    find: "shown: (r) => r.meta.notesDisplay }",
    replace: "shown: (r) => r.base.notes }",
    tests: ["tests/round121_cb_exclusions.test.js"]
  },
  {
    id: "z122_da_spec_source",
    why: "合堂特別主日不當合堂",
    file: "src/CombinedFollowChair.gs",
    find: "  return !!combinedKind || !!(specialDates || {})[dateStr];",
    replace: "  return !!combinedKind;",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_spec_inactive",
    why: "已停用的合堂特別主日仍然當合堂",
    file: "src/CombinedFollowChair.gs",
    find: "if (!isTrueValue_(row[COLUMNS.SPECIAL_SUNDAYS.ACTIVE]) || !isCombinedSpecialSunday_(row)) return;",
    replace: "if (!isCombinedSpecialSunday_(row)) return;",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_none",
    why: "Config 填 NONE 沒有關閉",
    file: "src/CombinedFollowChair.gs",
    find: "String(raw).trim() === ''\n    ?",
    replace: "!isTrueValue_('x')\n    ?",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_effective",
    why: "生效日期之前的主日多出違反",
    file: "src/CombinedFollowChair.gs",
    find: "  if (!isRuleActiveOn_((ctx && ctx.rules) || {}, RULE_IDS.COMBINED_FOLLOW_CHAIR, serviceDate.serviceDate)) return null;\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_exempt_wide",
    why: "名單例外擴大到不是主席的人",
    file: "src/CombinedFollowChair.gs",
    find: "  return !!follow && !!personId && follow.chairs.some(function (c) { return c.personId === personId; });",
    replace: "  return !!follow && !!personId;",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_sheet_flag",
    why: "讀主日時沒有帶上要跟主席的崗位",
    file: "src/SheetReader.gs",
    find: "followChairPostIds: combined ? follow.slice() : []",
    replace: "followChairPostIds: []",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_order",
    why: "沒有先排主席才排讀經（報告在前時會跟錯）",
    file: "src/CombinedFollowChair.gs",
    find: "  if (followers.length === 0) return context.posts;",
    replace: "  return context.posts;",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_restore",
    why: "合堂主日的派工次序和其他主日不同",
    file: "src/Generator.gs",
    find: "    if (weekPosts !== context.posts) restorePostOrder_(context, assignments, weekStart);\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_pick",
    why: "生成時讀經仍然在名單上選人",
    file: "src/Generator.gs",
    find: "  if (follow) return pickFollowChairPerson_(state, follow);\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_wait",
    why: "主席未定的讀經當作排不到",
    file: "src/Generator.gs",
    find: "        if (outcome.waitFlag) {",
    replace: "        if (false) {",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_gen_elig",
    why: "生成時主席要在讀經名單上",
    file: "src/Generator.gs",
    find: "  if (!byChair && isRuleEnabled_(rules, RULE_IDS.ELIGIBILITY)",
    replace: "  if (isRuleEnabled_(rules, RULE_IDS.ELIGIBILITY)",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_reserve",
    why: "每季上限沒有替之後的合堂主日留起次數",
    file: "src/CombinedFollowChair.gs",
    find: "    if (sd.serviceDate <= state.serviceDate.serviceDate) return false;",
    replace: "    return false;",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_gap_bonus",
    why: "系統選了當日不能讀經的主席",
    file: "src/CombinedFollowChair.gs",
    find: "  return blocked ? -CHAIR_FOLLOW_GAP_PENALTY : 0;",
    replace: "  return 0;",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_prev",
    why: "生成時看上一週仍然計主席兼任的讀經",
    file: "src/CombinedFollowChair.gs",
    find: "filter(function (id) { return chairs.indexOf(id) === -1; });",
    replace: "slice();",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_chk_elig",
    why: "檢查時說主席不在讀經名單",
    file: "src/FineTune.gs",
    find: "isEligibilityCheckedPost_(post) && !isByChair(cell)) {",
    replace: "isEligibilityCheckedPost_(post)) {",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_chk_rule",
    why: "檢查不會列出讀經沒有跟主席",
    file: "src/FineTune.gs",
    find: "  findCombinedFollowChairConflicts_(state, context).forEach(function (x) { add(x.cell, x.ruleId, x.reason); });\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_chk_consec",
    why: "主席兼任的讀經報連續兩週",
    file: "src/FineTune.gs",
    find: "if (prevPeople.indexOf(cell.personId) !== -1 && !isByChair(cell)\n              && !isByChair({ serviceDate: prevDate, postId: postId, personId: cell.personId })) {",
    replace: "if (prevPeople.indexOf(cell.personId) !== -1) {",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_chk_choir",
    why: "詩班獻詩日讀經沒有用主席的例外",
    file: "src/CombinedFollowChair.gs",
    find: "  return isFollowChairPerson_(follow, personId) ? follow.pair.chairPostId : postId;",
    replace: "  return postId;",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_verify_elig",
    why: "核對報告說主席不在讀經名單",
    file: "src/Verify.gs",
    find: "    if (!byChair && isEligibilityCheckedPost_(post) && pool",
    replace: "    if (isEligibilityCheckedPost_(post) && pool",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_repl",
    why: "調整時讀經在名單上找其他人",
    file: "src/FineTune.gs",
    find: "  if (follow) return findFollowChairReplacement_(violation, state, context, follow);\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_repl_hard",
    why: "主席當日不能讀經仍然建議他",
    file: "src/CombinedFollowChair.gs",
    find: "    if (hard.length > 0) {\n      blocked.push(",
    replace: "    if (false) {\n      blocked.push(",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_swap",
    why: "換主席時讀經沒有一併更換",
    file: "src/CombinedFollowChair.gs",
    find: "    next = substituteCell_(next, key, chairPersonId);\n    pairs.push({",
    replace: "    continue_: void 0;\n    [].push({",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_swap_kept",
    why: "幹事選擇保留的讀經都會更改",
    file: "src/CombinedFollowChair.gs",
    find: "    if (!target || target.kept || (opts && opts.isLocked && opts.isLocked(target))) return;",
    replace: "    if (!target) return;",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_gap_wait",
    why: "主席未填的讀經當作空格",
    file: "src/FineTune.gs",
    find: "    if (follow && followBlankFlagOf_(follow)) return false;\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_gap_flag",
    why: "名單外的主席當作主席未定",
    file: "src/CombinedFollowChair.gs",
    find: "return c.personId; }) ? '' : COMBINED_FOLLOW_OUTSIDE_FLAG;",
    replace: "return c.personId; }) ? '' : COMBINED_FOLLOW_CHAIR_FLAG;",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_refresh",
    why: "新版本沿用舊的留空原因",
    file: "src/CombinedFollowChair.gs",
    find: "    a.ruleFlags = [flag || RULE_IDS.ELIGIBILITY];\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_spread",
    why: "跟主席的一格參與平均分配",
    file: "src/PostSpread.gs",
    find: "  if (combinedFollowPairOn_(ctx, dateStr, postId)) return false;\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_staffing",
    why: "人手檢查把合堂主日的讀經計入人手需要",
    file: "src/StaffingCheck.gs",
    find: "      if (combinedFollowPairFor_(ctx, sd, post.postId)) { followNames[post.postNameTC || post.postId] = true; return; }\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_explain",
    why: "排不到的原因列出名單上其他人",
    file: "src/RosterFollowUp.gs",
    find: "  if (follow && follow.chairs.some(function (c) { return c.personId; })) return explainFollowGap_(state, follow);\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_count",
    why: "完成窗沒有分開計讀經",
    file: "src/Generator.gs",
    find: "      if (isCombinedFollowFlags_(a.ruleFlags)) combinedFollowCount++;\n",
    replace: "",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_da_done_text",
    why: "完成窗沒有寫明讀經留空的原因",
    file: "src/MultiRun.gs",
    find: "    combinedFollowText: combinedFollowText,",
    replace: "    combinedFollowText: 'x',",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_note",
    why: "職事表備註沒有寫明由主席讀經",
    file: "src/RosterWriter.gs",
    find: "      notes[r][c] = combinedWaitTextOf_(assignment.ruleFlags, waitPost);",
    replace: "      notes[r][c] = COMBINED_WAIT_TEXT_TC;",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_grid_title",
    why: "公開檢視的提示沒有寫明由主席讀經",
    file: "src/WebApp.gs",
    find: "combinedWaitTextOf_(cell.ruleFlags, postNameById[parts[0]])",
    replace: "COMBINED_WAIT_TEXT_TC",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_window",
    why: "〔合堂主日〕視窗沒有寫明讀經由主席擔任",
    file: "src/WebAppCombined.gs",
    find: " + readCombinedFollowNoteSafe_()",
    replace: "",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_card",
    why: "狀態卡沒有列出合堂主日的讀經",
    file: "src/WebAppPreQuarter.gs",
    find: "    combinedFollowPosts: combinedFollowPosts,\n",
    replace: "",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_dropdown",
    why: "讀經選單沒有主席名單上的人",
    file: "src/GridNameDropdown.gs",
    find: "return rowOfDate[dateStr] ? sheet.getRange(rowOfDate[dateStr], i + 1) : null;",
    replace: "return null;",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_chk_note",
    why: "檢查結果沒有寫明由主席讀經",
    file: "src/SuggestionSheet.gs",
    find: "note: combinedFollowPairOn_(context, b.serviceDate, b.postId) ? combinedFollowPhrase_(postNames[b.postId]) : ''",
    replace: "note: ''",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_req_order",
    why: "申報主席不能服侍時，讀經仍然留着舊主席或找其他人",
    file: "src/RequestsApply.gs",
    find: "    } else if (isCombinedWaitFlags_(blankReasonFlagsOf_(context, cell.serviceDate, cell.postId, stateArray))) {",
    replace: "    } else if (isCombinedNoAutoCell_(context, cell.serviceDate, cell.postId)) {",
    tests: ["tests/round122_da_entries.test.js"]
  },
  {
    id: "z122_da_wait_list",
    why: "等候清單沒有列出讀經",
    file: "src/CombinedNoAuto.gs",
    find: "  return flag ? [flag] : [];",
    replace: "  return [];",
    tests: ["tests/round122_da_follow_chair.test.js"]
  },
  {
    id: "z122_db_off",
    why: "已停用的行計入生效中",
    file: "src/ui/ScriptZone3.html",
    find: "    if (!saved.active) return 'OFF';\n",
    replace: "",
    tests: ["tests/round122_db_exclusion_counts.test.js"]
  },
  {
    id: "z122_db_future",
    why: "未到生效日的行計入生效中",
    file: "src/ui/ScriptZone3.html",
    find: "saved.effectiveFrom && saved.effectiveFrom > today ? 'FUTURE' : 'LIVE'",
    replace: "'LIVE'",
    tests: ["tests/round122_db_exclusion_counts.test.js"]
  },
  {
    id: "z122_db_lifted_day",
    why: "解除日當日已當作解除",
    file: "src/ui/ScriptZone3.html",
    find: "saved.effectiveTo && saved.effectiveTo < today",
    replace: "saved.effectiveTo && saved.effectiveTo <= today",
    tests: ["tests/round122_db_exclusion_counts.test.js"]
  },
  {
    id: "z122_db_vanish",
    why: "已停用的行在畫面消失",
    file: "src/ui/ScriptZone3.html",
    find: "        add(of('OFF'), (n) => '已停用（' + n + ' 條）', true);\n",
    replace: "",
    tests: ["tests/round122_db_exclusion_counts.test.js"]
  },
  {
    id: "z122_db_move",
    why: "改完未儲存的行走到另一節",
    file: "src/ui/ScriptZone3.html",
    find: "exclusionStateOf_(r.base, exclusionData.today) === state",
    replace: "exclusionStateOf_(r.now, exclusionData.today) === state",
    tests: ["tests/round122_db_exclusion_counts.test.js"]
  },
  {
    id: "z122_dc_contains",
    why: "參數沒有篩選項目",
    file: "tools/verify-red.js",
    find: "words.some(function (w) { ret" + "urn m.id.indexOf(w) !== -1; })",
    replace: "words.some(function (w) { return !!w; })",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_none",
    why: "找不到項目仍然當作通過",
    file: "tools/verify-red.js",
    find: "if (SELECTED.length ==" + "= 0) {\n  refuseToStart_",
    replace: "if (false) {\n  refuseToStart_",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_dirty",
    why: "src/ 有未 commit 的改動仍然開始",
    file: "tools/verify-red.js",
    find: "if (dirtySrc.length >" + " 0) {\n  refuseToStart_",
    replace: "if (false) {\n  refuseToStart_",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_untracked",
    why: "沒有核對未加入 git 的新檔案",
    file: "tools/verify-red.js",
    find: "'--untracke" + "d-files=all'",
    replace: "'--untracked-files=no'",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_restore",
    why: "中途中斷沒有還原檔案",
    file: "tools/verify-red.js",
    find: "      fs.writeFileSync(cu" + "rrent.abs, current.raw);\n",
    replace: "",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_signal",
    why: "中途中斷收不到訊號",
    file: "tools/verify-red.js",
    find: "  process.on(signal, function " + "() { onInterrupt_(signal); });\n",
    replace: "  process.on(signal, function () {});\n",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_partial",
    why: "只執行一部分卻寫全部通過",
    file: "tools/verify-red.js",
    find: "const PARTIAL = SELECTED.l" + "ength !== MUTATIONS.length;",
    replace: "const PARTIAL = false;",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_list",
    why: "--list 沒有停止，照樣執行",
    file: "tools/verify-red.js",
    find: "if (LIST" + "_ONLY) {\n",
    replace: "if (false) {\n",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_option",
    why: "不認得的選項仍然開始",
    file: "tools/verify-red.js",
    find: "if (OPTIONS.some(function (s) " + "{ return s !== '--list'; })) {",
    replace: "if (false) {",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_timeout_red",
    why: "測試超時當作變紅",
    file: "tools/verify-red.js",
    find: "report(stillGreen.length ===" + " 0 && timedOut.length === 0,",
    replace: "report(stillGreen.length === 0,",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_timeout_none",
    why: "測試檔沒有時限",
    file: "tools/verify-red.js",
    find: "    }, TEST_" + "TIMEOUT_MS);",
    replace: "    }, 2147483647);",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_timeout_kill",
    why: "超時沒有停止測試",
    file: "tools/verify-red.js",
    find: "      killTre" + "e(child.pid);\n",
    replace: "      done(new Error('timeout'), '', '');\n",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_tree",
    why: "只停止直接的程式，子程式繼續執行",
    file: "tools/process-tree.js",
    find: "    if (process.platform === 'win32') {\n",
    replace: "    if (true) { process.kill(pid, 'SIGKILL'); return; }\n    if (process.platform === 'win32') {\n",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z122_dc_limit",
    why: "複本的執行沒有時限",
    file: "tests/helpers/run_with_limit.js",
    find: "}, limitMs);",
    replace: "}, 2147483647);",
    tests: ["tests/round122_dc_verify_red_args.test.js"]
  },
  {
    id: "z123_ea_missing",
    why: "欠一行仍然當作完整",
    file: "src/ChatCommandParse.gs",
    find: "if (missing.length > 0) return '欠第 '",
    replace: "if (false) return '欠第 '",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_noend",
    why: "欠「#完」仍然當作完整",
    file: "src/ChatCommandParse.gs",
    find: "  close('欠「#完」這一行，可能未複製完整');\n\n",
    replace: "  close('');\n\n",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_nostart",
    why: "欠「#指令」不理會",
    file: "src/ChatCommandParse.gs",
    find: "if (!open) { start(id).error",
    replace: "if (!open) { return; start(id).error",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_count",
    why: "最後編號和行數不同仍然接受",
    file: "src/ChatCommandParse.gs",
    find: "if (last !== batch.rows.length)",
    replace: "if (false)",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_endid",
    why: "批次編號前後不同仍然接受",
    file: "src/ChatCommandParse.gs",
    find: "if (endId !== batch.id)",
    replace: "if (false)",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_dupno",
    why: "編號重複仍然接受",
    file: "src/ChatCommandParse.gs",
    find: "if (twice.length > 0)",
    replace: "if (false)",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_garbage",
    why: "中間看不懂的一行靜靜略過",
    file: "src/ChatCommandParse.gs",
    find: "if (!open.error) open.error = '中間有一行看不懂",
    replace: "if (false) open.error = '中間有一行看不懂",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_dupbatch",
    why: "同一批次編號出現兩次，兩次都執行",
    file: "src/ChatCommandParse.gs",
    find: "if (seen[b.id]) b.error",
    replace: "if (false) b.error",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_half",
    why: "不認得半形分隔符號",
    file: "src/ChatCommandParse.gs",
    find: "line.split(/[｜|]/)",
    replace: "line.split(/[｜]/)",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_realdate",
    why: "不存在的日期（2 月 30 日）照樣接受",
    file: "src/ChatCommandParse.gs",
    find: "|| real.toISOString().slice(0, 10) !== p.dateStr",
    replace: "",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_twicefield",
    why: "同一項目寫兩次，用最後一個",
    file: "src/ChatCommandParse.gs",
    find: "out.error = out.error || '「' + name",
    replace: "out.error = '' && '「' + name",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_quarter",
    why: "季度不同仍然處理",
    file: "src/ChatCommand.gs",
    find: "if (!b.error && b.quarterId !== String(state.quarterId).toUpperCase())",
    replace: "if (false)",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_dupname",
    why: "同名就選第一個",
    file: "src/ChatCommand.gs",
    find: "if (hits.length === 1) return { personId",
    replace: "if (hits.length >= 1) return { personId",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_aliaspair",
    why: "兩個人同一別名，只看到後一個",
    file: "src/ChatCommand.gs",
    find: "aliases.filter(function (a) { return a.personId === id; })",
    replace: "aliases.filter(function (a, i, all) { return a.personId === id && all.map(function (x) { return x.alias; }).lastIndexOf(a.alias) === i; })",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_forbid",
    why: "改規則當作一般未支援",
    file: "src/ChatCommand.gs",
    find: "return bad(CHAT_FORBIDDEN_ACTION_TEXT)",
    replace: "return bad(CHAT_UNSUPPORTED_ACTION_TEXT)",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_unsupported",
    why: "未支援的動作沒有擋",
    file: "src/ChatCommand.gs",
    find: "    return bad(CHAT_UNSUPPORTED_ACTION_TEXT);\n",
    replace: "    out.action = CHAT_ACTION.CHOIR;\n",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_sunday",
    why: "非主日當作沒有問題",
    file: "src/ChatCommand.gs",
    find: "out.error = chatNotSundayText_(state, s.from);",
    replace: "out.dates.push(state.dates[0]);",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_nospan",
    why: "段落內沒有主日仍然接受",
    file: "src/ChatCommand.gs",
    find: "if (inside.length === 0) {",
    replace: "if (false) {",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_cross",
    why: "段落包括其他季度的主日，靜靜略過",
    file: "src/ChatCommand.gs",
    find: "(s.to > state.end && dateRangeHasSunday_(shiftDateString_(state.end, 1), s.to))",
    replace: "false",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_clashboth",
    why: "同批「不能服侍」和「預先安排」沒有當作矛盾",
    file: "src/ChatCommand.gs",
    find: "if (assignRows.length > 0 && offRows.length > 0) {",
    replace: "if (assignRows.length > 0 && offRows.length > 0) { return;",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_clashold1",
    why: "現有的不能服侍沒有擋住新的預先安排",
    file: "src/ChatCommand.gs",
    find: "    assignRows.forEach(function (r) {\n",
    replace: "    [].forEach(function (r) {\n",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_clashold2",
    why: "現有的預先安排沒有擋住新的不能服侍",
    file: "src/ChatCommand.gs",
    find: "    offRows.forEach(function (r) {\n",
    replace: "    [].forEach(function (r) {\n",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_twopeople",
    why: "同一格兩個人沒有當作矛盾",
    file: "src/ChatCommand.gs",
    find: "if (people.length > slots) {",
    replace: "if (false) {",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_replaceText",
    why: "改由另一人時沒有寫明原本是誰",
    file: "src/ChatCommand.gs",
    find: "current[slot] ? cellName + '會由'",
    replace: "false ? cellName + '會由'",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_combinedAfter",
    why: "合堂只看現有設定，不看這一批",
    file: "src/ChatCommand.gs",
    find: "kinds[d] = combined[d] ? combined[d].kind :",
    replace: "kinds[d] = false ? '' :",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_roster",
    why: "不在名單上亦可以預先安排",
    file: "src/ChatCommand.gs",
    find: "if ((sim.after.eligibleByPost[postId] || []).indexOf(r.personId) === -1 || !active[r.personId]) {",
    replace: "if (!active[r.personId]) {",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_addremove",
    why: "同一人又加又減沒有當作矛盾",
    file: "src/ChatCommand.gs",
    find: "if (adds.length > 0 && adds.length < by[k].length) {",
    replace: "if (false) {",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_unavboth",
    why: "同一日又加又取消沒有當作矛盾",
    file: "src/ChatCommand.gs",
    find: "if (against.length > 0) refuseChatTogether_",
    replace: "if (false) refuseChatTogether_",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_weightdiff",
    why: "偏好不同沒有當作矛盾",
    file: "src/ChatCommand.gs",
    find: "if (by[k].some(function (r) { return r.content.label !== by[k][0].content.label; }))",
    replace: "if (false)",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_datediff",
    why: "合堂設定不同沒有當作矛盾",
    file: "src/ChatCommand.gs",
    find: "if (by[d].some(function (r) { return sameOf(r) !== sameOf(by[d][0]); }))",
    replace: "if (false)",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_settle",
    why: "剔除不合格的行之後沒有再核對一次",
    file: "src/ChatCommand.gs",
    find: "    const refused = Object.keys(sim.refused);\n",
    replace: "    const refused = rows.some(function (r) { return r.looped; }) ? [] : Object.keys(sim.refused);\n    rows.forEach(function (r) { r.looped = true; });\n",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_samelist",
    why: "已在名單上仍然再寫一次",
    file: "src/ChatCommand.gs",
    find: "if (isOn(r.personId, postId) === want || done[k]) return false;",
    replace: "if (done[k]) return false;",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_period",
    why: "已有身分仍然再加一行",
    file: "src/ChatCommand.gs",
    find: "    if (have || taken[k])",
    replace: "    if (taken[k])",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_notyet",
    why: "限制未開始就說成已經解除",
    file: "src/ChatCommand.gs",
    find: "notYet: todo.length === 0 && open.length > 0 ?",
    replace: "notYet: false ?",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_genmix",
    why: "生成初稿可以和其他行同一批",
    file: "src/ChatCommand.gs",
    find: "if (others > 1) { r.status",
    replace: "if (false) { r.status",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_genver",
    why: "已有版本仍然可以生成",
    file: "src/ChatCommand.gs",
    find: "if (state.versionNo >= 0) { r.status",
    replace: "if (false) { r.status",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_missingpre",
    why: "仍然欠甚麼沒有計算執行之後的預先安排",
    file: "src/ChatCommand.gs",
    find: "return after.preAssign[k].serviceDate === d && after.preAssign[k].postId === p.postId;",
    replace: "return !!state.preAssign[k] && after.preAssign[k].serviceDate === d && after.preAssign[k].postId === p.postId;",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_missingstaff",
    why: "仍然欠甚麼沒有用執行之後的名單",
    file: "src/ChatCommand.gs",
    find: "{ byPost: after.eligibleByPost }",
    replace: "{ byPost: state.staffing.eligibility.byPost }",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_missingunav",
    why: "仍然欠甚麼沒有用執行之後的不能服侍",
    file: "src/ChatCommand.gs",
    find: "    unavailable: after.unavailable,\n",
    replace: "",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_allchoir",
    why: "「全部崗位」包括詩班",
    file: "src/ChatCommand.gs",
    find: "state.posts.forEach(function (p) { if (out.postIds.indexOf(p.postId) === -1)",
    replace: "state.listPosts.forEach(function (p) { if (out.postIds.indexOf(p.postId) === -1)",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_ea_mergeposts",
    why: "加一個崗位時蓋過原有的崗位",
    file: "src/ChatCommand.gs",
    find: "else if (!now.all) r.postIds.forEach(",
    replace: "else if (!now.all) now.postIds = [], r.postIds.forEach(",
    tests: ["tests/round123_ea_chat_command.test.js"]
  },
  {
    id: "z123_eb_fp",
    why: "指紋不同仍然執行",
    file: "src/ChatCommandRun.gs",
    find: "if (!fingerprint || plan.fingerprint !== fingerprint)",
    replace: "if (!fingerprint)",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_fprows",
    why: "指紋不包括核對結果，資料改了也看不出",
    file: "src/ChatCommandRun.gs",
    find: "      plan.rows.map(function (r) { return [r.key, r.status, r.status === CHAT_STATUS.ANSWER ? '' : r.reason]; }), plan.payload, plan.unresolved.length]));",
    replace: "      plan.unresolved.length]));",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_repeat",
    why: "同一批再貼，再執行一次",
    file: "src/ChatCommand.gs",
    find: "if (done) { b.repeated = done; return; }",
    replace: "if (done) { b.repeated = done; }",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_reuse",
    why: "編號相同內容不同仍然執行",
    file: "src/ChatCommand.gs",
    find: "if (done && done.hash !== b.hash) {",
    replace: "if (false) {",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_stop",
    why: "某一類失敗之後仍然繼續",
    file: "src/ChatCommandRun.gs",
    find: "    if (failed) {\n",
    replace: "    if (false) {\n",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_honest",
    why: "有一類失敗仍然說成功",
    file: "src/ChatCommandRun.gs",
    find: "    if (!failed) return answer(true, true,",
    replace: "    if (true) return answer(true, true,",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_falseok",
    why: "儲存函式回覆失敗當作成功",
    file: "src/ChatCommandRun.gs",
    find: "if (!res || res.ok === false) {",
    replace: "if (!res) {",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_order",
    why: "執行次序：預先安排先於名單",
    file: "src/ChatCommandRun.gs",
    find: "  chatExecuteSteps_(state, plan.payload).forEach(",
    replace: "  chatExecuteSteps_(state, plan.payload).reverse().forEach(",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_logfirst",
    why: "寫紀錄之前已經開始執行",
    file: "src/ChatCommandRun.gs",
    find: "  log.save();   // 寫不到",
    replace: "  // 寫不到",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_before",
    why: "沒有記錄改動之前的值",
    file: "src/ChatCommandRun.gs",
    find: "before[h] = was[key][h] || '';",
    replace: "before[h] = '';",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_added",
    why: "沒有記錄新增的編號",
    file: "src/ChatCommandRun.gs",
    find: "if (!was[key]) { out.push(",
    replace: "if (!was[key]) { [].push(",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_owner",
    why: "改動一律記在第一行",
    file: "src/ChatCommandRun.gs",
    find: "    })[0] || rows[0];",
    replace: "    })[99] || rows[0];",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_prefix",
    why: "稽核來源沒有註明由指令執行",
    file: "src/Utils.gs",
    find: "record[C.SOURCE] = auditSourcePrefix_ + (entry.source || '');",
    replace: "record[C.SOURCE] = entry.source || '';",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_prefixback",
    why: "執行之後稽核來源沒有還原",
    file: "src/Utils.gs",
    find: "finally { auditSourcePrefix_ = was; }",
    replace: "finally { auditSourcePrefix_ = auditSourcePrefix_ || was; }",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_safe",
    why: "使用者文字寫入紀錄沒有防公式",
    file: "src/ChatCommandRun.gs",
    find: "'' : sheetSafeText_(v[k]); });",
    replace: "'' : v[k]; });",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_unresolved",
    why: "仍有未處理的指令，不問就生成",
    file: "src/ChatCommandRun.gs",
    find: "plan.unresolved.length > 0 && options.generateAnyway !== true",
    replace: "false",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_unresolvedclear",
    why: "之後已經處理的行仍然當作未處理",
    file: "src/ChatCommandRun.gs",
    find: "return (r.sourceText && chatKey_(x.sourceText) === chatKey_(r.sourceText)) || target(x) === target(r);",
    replace: "return false;",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_genfail",
    why: "生成失敗仍然記為已執行",
    file: "src/ChatCommandRun.gs",
    find: "row.done = res.ok ? CHAT_LOG_STATUS.DONE : CHAT_LOG_STATUS.FAILED;",
    replace: "row.done = CHAT_LOG_STATUS.DONE;",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_listorder",
    why: "名單改動的次序和介面不同",
    file: "src/ChatCommand.gs",
    find: "return orderOf(a) < orderOf(b) ? -1 : (orderOf(a) > orderOf(b) ? 1 : 0);",
    replace: "return orderOf(a) < orderOf(b) ? 1 : -1;",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_eligactive",
    why: "移除名單沒有停用那一行",
    file: "src/EligibilitySheetEditor.gs",
    find: "sheet.getRange(row.sheetRow, col(E.ACTIVE)).setValue(false);",
    replace: "sheet.getRange(row.sheetRow, col(E.ACTIVE)).setValue(true);",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_eligrevive",
    why: "停用了的一行沒有重新啟用，多加一行",
    file: "src/EligibilitySheetEditor.gs",
    find: "    if (hit) {\n",
    replace: "    if (false) {\n",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_eb_perm",
    why: "只可查看的人可以執行",
    file: "src/ChatCommandRun.gs",
    find: "function apiChatCommandExecute(quarterId, text, fingerprint, options) {\n  assertWebAppRequestAllowed_();",
    replace: "function apiChatCommandExecute(quarterId, text, fingerprint, options) {\n  assertWebAppRequestAllowed_('apiChatCommandPlan');",
    tests: ["tests/round123_eb_chat_execute.test.js","tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "z123_eb_nothing",
    why: "沒有可以執行的行仍然建立紀錄",
    file: "src/ChatCommandRun.gs",
    find: "if (ready.length === 0) return refuse(",
    replace: "if (false) return refuse(",
    tests: ["tests/round123_eb_chat_execute.test.js"]
  },
  {
    id: "z123_ec_mail",
    why: "現況資料沒有清走電郵",
    file: "src/ChatCommandState.gs",
    find: ".replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, hidden)",
    replace: "",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_url",
    why: "現況資料沒有清走網址",
    file: "src/ChatCommandState.gs",
    find: "String(text).replace(/https?:\\/\\/[^\\s｜、）]+/gi, hidden)",
    replace: "String(text)",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_phone",
    why: "現況資料沒有清走電話",
    file: "src/ChatCommandState.gs",
    find: "'$1' + hidden);",
    replace: "'$1$2');",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_phonedate",
    why: "略去電話時連日期編號也略去",
    file: "src/ChatCommandState.gs",
    find: "0\\d{1,2}[ -]?\\d{3}[ -]?\\d{3,5})(?![\\d-])",
    replace: "\\d[\\d -]{6,}\\d)(?![\\d-])",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_token",
    why: "現況資料沒有清走長編號",
    file: "src/ChatCommandState.gs",
    find: ".replace(/[A-Za-z0-9_-]{25,}/g, hidden)",
    replace: "",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_term",
    why: "卸任的堂委仍然列出",
    file: "src/ChatCommandState.gs",
    find: "return (!v.effectiveFrom || v.effectiveFrom <= state.end) && (!v.effectiveTo || v.effectiveTo >= state.start);",
    replace: "return true;",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_save",
    why: "有未儲存的改動仍然寫已完成",
    file: "src/ChatCommandState.gs",
    find: "const save = (dash.buttons || {}).save || {};",
    replace: "const save = { hasWork: true };",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_pre",
    why: "第 0 步不跟介面的數字",
    file: "src/ChatCommandState.gs",
    find: "mark(pre.undoneItemCount === 0)",
    replace: "mark(true)",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_cell",
    why: "職事表的空格沒有標明",
    file: "src/ChatCommandState.gs",
    find: "'（留空）' : '（未填）');",
    replace: "'（留空）' : '');",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_partial",
    why: "部分崗位不能服侍寫成全部",
    file: "src/ChatCommandState.gs",
    find: "      return d + (some ? ' ' +",
    replace: "      return d + (false ? ' ' +",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_weight",
    why: "排表偏好寫成內部格式",
    file: "src/ChatCommandState.gs",
    find: "return hit ? hit.label : describeWeightPreference_(w);",
    replace: "return weightSettingText_(w);",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_quiet",
    why: "已執行的行也詳細列出",
    file: "src/ChatCommandState.gs",
    find: "return quiet.indexOf(r.status) === -1; }",
    replace: "return true; }",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_recent",
    why: "沒有限制只列最近的批次",
    file: "src/ChatCommandState.gs",
    find: "all.slice(-CHAT_STATE_RECENT_BATCHES)",
    replace: "all.slice()",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_admin",
    why: "系統管理員寫成其他人",
    file: "src/ChatCommandState.gs",
    find: "return admin && effectivePersonEmail_(row).toLowerCase() === admin;",
    replace: "return !!admin;",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_entry",
    why: "只可查看的人也見到入口",
    file: "src/ui/ScriptChatCommand.html",
    find: "    if (!viewOnly_) box.appendChild(button('貼上指令（AI 助手）'",
    replace: "    if (true) box.appendChild(button('貼上指令（AI 助手）'",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_recheck",
    why: "改了文字不用重新核對",
    file: "src/ui/ScriptChatCommand.html",
    find: "    chat_.text = chatNodes_.input.value;\n    chat_.plan = null;\n    renderChatPlan_(had",
    replace: "    chat_.text = chatNodes_.input.value;\n    renderChatPlan_(had",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_disabled",
    why: "沒有可執行的行，按鈕仍然可以按",
    file: "src/ui/ScriptChatCommand.html",
    find: "n.run.disabled = ready === 0 || unchecked;",
    replace: "n.run.disabled = unchecked;",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_groups",
    why: "不合格排在最後",
    file: "src/ui/ScriptChatCommand.html",
    find: "    { status: 'BAD', title: '不合格' }, { status: 'CONFLICT', title: '有矛盾' }, { status: 'ANSWER', title: '查詢結果' },\n    { status: 'READY', title: '可以執行' }, { status: 'SAME', title: '不用改' }];",
    replace: "    { status: 'READY', title: '可以執行' }, { status: 'SAME', title: '不用改' },\n    { status: 'CONFLICT', title: '有矛盾' }, { status: 'BAD', title: '不合格' }];",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_copyfail",
    why: "瀏覽器不准複製仍然說已複製",
    file: "src/ui/ScriptChatCommand.html",
    find: "if (await copyTextToClipboardAsync_(text)) {",
    replace: "if ((await copyTextToClipboardAsync_(text)) || true) {",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_situation",
    why: "〔複製結果〕沒有最新現況",
    file: "src/ui/ScriptChatCommand.html",
    find: "+ (res.situation ? '\\n\\n' + res.situation : '')",
    replace: "",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_title",
    why: "中途失敗仍然寫指令已經執行",
    file: "src/ui/ScriptChatCommand.html",
    find: "res.ok ? '指令已經執行' :",
    replace: "res.executed ? '指令已經執行' :",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_ask",
    why: "仍有未處理的指令，不問就生成",
    file: "src/ui/ScriptChatCommand.html",
    find: "if (plan.unresolved.length === 0) { startChatGenerate_(plan, false); return; }",
    replace: "{ startChatGenerate_(plan, true); return; }",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_keep",
    why: "沒有執行也清走文字",
    file: "src/ui/ScriptChatCommand.html",
    find: "if (res.executed) chat_.text = '';",
    replace: "chat_.text = '';",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_quarter",
    why: "換了季度仍然帶上一季的文字",
    file: "src/ui/ScriptChatCommand.html",
    find: "text: chat_.quarterId === currentQuarterId ? chat_.text : ''",
    replace: "text: chat_.text",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_stale",
    why: "第 1 步的生成沿用上一次指令的執行函式",
    file: "src/ui/ScriptMainFlow.html",
    find: "generateRunner_ = t.runner || null;",
    replace: "generateRunner_ = t.runner || generateRunner_;",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_runner",
    why: "由指令生成時沒有經指令函式，沒有紀錄",
    file: "src/ui/ScriptZone1.html",
    find: "runner ? await runner.run() :",
    replace: "false ? await runner.run() :",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z123_ec_perm",
    why: "〔複製現況〕不在唯讀清單",
    file: "src/WebApp.gs",
    find: "  'apiGetChatSituation',\n",
    replace: "",
    tests: ["tests/round123_ec_chat_window.test.js","tests/round87_nb_api_permission.test.js"]
  },
  {
    id: "z123_ed_text",
    why: "解除日的說明和排表不一致",
    file: "src/ui/ScriptZone3.html",
    find: "這一日仍然不排，翌日起可以再排他做這個崗位",
    replace: "由這一日起，可以再排他做這個崗位",
    tests: ["tests/round123_ed_small_fixes.test.js"]
  },
  {
    id: "z123_ed_split",
    why: "不影響這一季的行照樣計",
    file: "src/PreseasonChange.gs",
    find: "(p[2] && ignored ? ignored : out)",
    replace: "(out)",
    tests: ["tests/round123_ed_small_fixes.test.js"]
  },
  {
    id: "z123_ed_old",
    why: "舊格式的基準突然顯示有改動",
    file: "src/PreseasonChange.gs",
    find: "if (b[k] !== a[k] && ignored[k] !== a[k]) n++;",
    replace: "if (b[k] !== a[k]) n++;",
    tests: ["tests/round123_ed_small_fixes.test.js"]
  },
  {
    id: "z123_ed_stopped",
    why: "原本有效、之後停用也不計",
    file: "src/PreseasonChange.gs",
    find: "if (b[k] !== a[k] && ignored[k] !== a[k]) n++;",
    replace: "if (b[k] !== a[k] && !(k in ignored)) n++;",
    tests: ["tests/round123_ed_small_fixes.test.js"]
  },
  {
    id: "z123_ed_edgefirst",
    why: "第一個主日當日解除的行不計",
    file: "src/PreseasonChange.gs",
    find: "(!!to && to < first)",
    replace: "(!!to && to <= first)",
    tests: ["tests/round123_ed_small_fixes.test.js"]
  },
  {
    id: "z123_ed_edgelast",
    why: "最後一個主日才生效的行不計",
    file: "src/PreseasonChange.gs",
    find: "(!!from && from > last)); };",
    replace: "(!!from && from >= last)); };",
    tests: ["tests/round123_ed_small_fixes.test.js"]
  },
  {
    id: "z123_ed_elig",
    why: "已停用的名單行照樣計",
    file: "src/PreseasonChange.gs",
    find: "!isTrueValue_(r[E.ELIGIBLE]) || !isTrueValue_(r[E.ACTIVE])];",
    replace: "false];",
    tests: ["tests/round123_ed_small_fixes.test.js"]
  },
  {
    id: "z123_ed_unav",
    why: "已取消的不能服侍照樣計",
    file: "src/PreseasonChange.gs",
    find: ", !isUnavailableRowActive_(r)];",
    replace: ", false];",
    tests: ["tests/round123_ed_small_fixes.test.js"]
  },
  {
    id: "z123_ed_weight",
    why: "另一季的排表偏好照樣計",
    file: "src/PreseasonChange.gs",
    find: "!isTrueValue_(r[W.ACTIVE]) || outside(t(r[W.EFFECTIVE_FROM]), t(r[W.EFFECTIVE_TO]))];",
    replace: "!isTrueValue_(r[W.ACTIVE])];",
    tests: ["tests/round123_ed_small_fixes.test.js"]
  },
  {
    id: "z124_fa_was",
    why: "原本不同仍然改",
    file: "src/ChatRoster.gs",
    find: "at = now.map(function (x, i) { return !taken[keys[i]] && isChatCellPerson_(state, x, was); }).indexOf(true);",
    replace: "at = 0;",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_empty",
    why: "「未能安排」等寫法不當作空格",
    file: "src/ChatRoster.gs",
    find: "  return CHAT_EMPTY_CELL_WORDS.indexOf(key) !== -1\n",
    replace: "  return key === '留空'\n",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_emptyoccupied",
    why: "寫了空格而有人仍然改",
    file: "src/ChatRoster.gs",
    find: "at = wasEmpty && now[0].name ? -1 : 0;",
    replace: "at = 0;",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_multi",
    why: "多個位置沒有寫原本就改第一位",
    file: "src/ChatRoster.gs",
    find: "      at = firstFree();",
    replace: "      at = Math.max(0, firstFree());",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_noversion",
    why: "未有版本仍然核對",
    file: "src/ChatRoster.gs",
    find: "if (state.versionNo < 0) return bad('這一季未有職事表，要先生成初稿');",
    replace: "",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_anyname",
    why: "任何崗位都可以填名單以外的名字",
    file: "src/ChatRoster.gs",
    find: "if (!p.unknown || !chatPostTakesAnyName_(state, out.postIds[0])) return bad(p.error);",
    replace: "if (!p.unknown) return bad(p.error);",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_dupfree",
    why: "同名的人當作名單以外的名字寫入",
    file: "src/ChatRoster.gs",
    find: "if (!p.unknown || !chatPostTakesAnyName_",
    replace: "if (!chatPostTakesAnyName_",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_dupname",
    why: "同名分辨不到仍然寫入",
    file: "src/ChatRoster.gs",
    find: "filter(function (t) { return resolvePersonId_(t) === personId; })[0] || '' : '';",
    replace: "[0];",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_hard",
    why: "違反一定遵守仍然執行",
    file: "src/ChatRoster.gs",
    find: "    const hard = v.severity === RULE_LEVELS.HARD;",
    replace: "    const hard = false;",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_onlynew",
    why: "本來已有的問題都算在這批",
    file: "src/ChatRoster.gs",
    find: "    return !had[keyOf(v)];",
    replace: "    return true;",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_maxkey",
    why: "次數上限移了位當作新的問題",
    file: "src/ChatRoster.gs",
    find: "return v.ruleId === RULE_IDS.MAX_PER_QUARTER ? v.ruleId + '|' + v.personId : baseViolationKey_(v); };",
    replace: "return baseViolationKey_(v); };",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_maxmore",
    why: "次數再增加沒有提示",
    file: "src/ChatRoster.gs",
    find: "    if (v.ruleId === RULE_IDS.MAX_PER_QUARTER && count(after, v.personId) > count(before, v.personId)) return true;\n",
    replace: "",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_owner",
    why: "問題算在全部行",
    file: "src/ChatRoster.gs",
    find: "  return alone.length > 0 ? alone : edits;",
    replace: "  return [];",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_chair",
    why: "改主席沒有提示報告一併更改",
    file: "src/ChatRoster.gs",
    find: "'；改了主席，' + chatPostNames_(state, [v.postId]) + '應一併更改（系統不會自動更改）' : '');",
    replace: "'' : '');",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_together",
    why: "兩行改同一格，第二行照改",
    file: "src/ChatRoster.gs",
    find: "      refuseChatTogether_(sim, [r, taken[key]], '改同一格（' + cellName + '）');\n      return;",
    replace: "      return;",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_together2",
    why: "多個位置兩行寫同一位原本，前一行照改",
    file: "src/ChatRoster.gs",
    find: "if (same.length > 0) { refuseChatTogether_",
    replace: "if (false) { refuseChatTogether_",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_ctxlist",
    why: "同一批加入的名單沒有計算",
    file: "src/ChatRoster.gs",
    find: "  if (has(payload.list) || has(payload.roles)) {",
    replace: "  if (false) {",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_ctxunav",
    why: "同一批登記的不能服侍沒有計算",
    file: "src/ChatRoster.gs",
    find: "  if (has(payload.unavailable)) out.unavailable = after.unavailable;\n",
    replace: "",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_version",
    why: "寫入前沒有核對版本號",
    file: "src/ChatRoster.gs",
    find: "  if (latest !== payload.versionNo) return",
    replace: "  if (false) return",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_moved",
    why: "寫入前沒有核對格的內容",
    file: "src/ChatRoster.gs",
    find: "|| String(t.range.getValue() || '').trim() !== t.cell.was; });",
    replace: "; });",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_logkey",
    why: "兩格同崗位的紀錄對調",
    file: "src/ChatCommandRun.gs",
    find: " && (!r.cellKey || r.cellKey === c.key);",
    replace: ";",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_snapshot",
    why: "沒有記錄原來的內容",
    file: "src/ChatRoster.gs",
    find: "Text: texts[key] };",
    replace: "};",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_official",
    why: "已正式發出沒有提示",
    file: "src/ChatRoster.gs",
    find: "if (getQuarterStage_(state.quarterId) === QUARTER_STAGE.OFFICIAL_SENT) {",
    replace: "if (false) {",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_missing",
    why: "剛填上的格仍然說未有",
    file: "src/ChatCommand.gs",
    find: "if (after.filled[d + '|' + p.postId]) return false;",
    replace: "if (state.filled[d + '|' + p.postId]) return false;",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_same",
    why: "已經是這個人仍然寫入",
    file: "src/ChatRoster.gs",
    find: "if (!r.clear && already !== -1 && (at === -1 || !was || at === already)) {",
    replace: "if (false) {",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fa_twin",
    why: "相同的兩行當作矛盾",
    file: "src/ChatRoster.gs",
    find: "    if (twin) {",
    replace: "    if (false) {",
    tests: ["tests/round124_fa_edit_roster.test.js"]
  },
  {
    id: "z124_fb_release",
    why: "儲存寫了內容仍然執行",
    file: "src/ChatFlow.gs",
    find: "  if (content) return bad(chatNoContentText_(out.action));",
    replace: "  if (false) return bad(chatNoContentText_(out.action));",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_noversion",
    why: "未有版本仍然核對",
    file: "src/ChatFlow.gs",
    find: "if (state.versionNo < 0 && [A.RESET, A.RESTORE, A.MAIL_ME].indexOf(out.action) === -1) return bad(",
    replace: "if (false) return bad(",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_alone",
    why: "兩步動作可以和其他指令一起執行",
    file: "src/ChatFlow.gs",
    find: "if (total > 1) {",
    replace: "if (false) {",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_late",
    why: "改職事表寫在儲存之後仍然儲存",
    file: "src/ChatFlow.gs",
    find: "if (late.length > 0) {",
    replace: "if (false) {",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_broken",
    why: "前面不合格仍然儲存",
    file: "src/ChatFlow.gs",
    find: "if (broken.length > 0 || batches.some(",
    replace: "if (batches.some(",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_brokenbatch",
    why: "另一批讀不完整仍然儲存",
    file: "src/ChatFlow.gs",
    find: "if (broken.length > 0 || batches.some(function (b) { return b.error; })) {",
    replace: "if (broken.length > 0) {",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_adjustsave",
    why: "調整之後直接儲存",
    file: "src/ChatFlow.gs",
    find: "    if (ready(A.ADJUST)) { bad('同一批有「' + A.ADJUST + '」；要先看過建議，再寫",
    replace: "    if (false) { bad('同一批有「' + A.ADJUST + '」；要先看過建議，再寫",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_adjustaccept",
    why: "未看過建議就接受",
    file: "src/ChatFlow.gs",
    find: "  if (ready(A.ADJUST)) { bad('同一批有「' + A.ADJUST + '」；要先看過建議，再分開",
    replace: "  if (false) { bad('同一批有「' + A.ADJUST + '」；要先看過建議，再分開",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_editaccept",
    why: "改了職事表仍然接受舊的建議",
    file: "src/ChatFlow.gs",
    find: "if (done.payload.roster.cells.length > 0) {",
    replace: "if (false) {",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_hard",
    why: "違反一定遵守仍然儲存",
    file: "src/ChatFlow.gs",
    find: "return v.mustFollow && !v.checked && !v.released; });",
    replace: "return false; });",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_kept",
    why: "同工選擇了保留仍然不可以儲存",
    file: "src/ChatFlow.gs",
    find: "return v.mustFollow && !v.checked && !v.released; });",
    replace: "return v.mustFollow; });",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_names",
    why: "未決定的名字仍然儲存",
    file: "src/ChatFlow.gs",
    find: "const names = items.names.filter(function (n) { return !n.checked; });",
    replace: "const names = [];",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_after",
    why: "儲存核對沒有計算同一批登記的不能服侍",
    file: "src/ChatFlow.gs",
    find: "chatRosterStateOf_(chatRosterContext_(state, done.payload, done.after), texts);",
    replace: "chatRosterStateOf_(chatPlainContext_(state), texts);",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_acceptwrong",
    why: "接受沒有建議的格",
    file: "src/ChatFlow.gs",
    find: "  if (wrong.length > 0) {",
    replace: "  if (false) {",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_accepthard",
    why: "接受之後違反一定遵守仍然執行",
    file: "src/ChatFlow.gs",
    find: "  if (check.problems.length > 0) { bad('不可以接受",
    replace: "  if (false) { bad('不可以接受",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_revert",
    why: "不接受的格仍然寫入",
    file: "src/ChatFlow.gs",
    find: "if (cells.left.length > 0) revertChat",
    replace: "if (false) revertChat",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_acceptcount",
    why: "版本來源包括不接受的格",
    file: "src/ChatFlow.gs",
    find: "system: cells.taken });",
    replace: "system: fp.counts.system });",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_codewrong",
    why: "確認碼不對仍然執行",
    file: "src/ChatFlow.gs",
    find: "if (pending.code !== r.confirmCode) {",
    replace: "if (false) {",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_codeexpire",
    why: "確認碼過期仍然執行",
    file: "src/ChatFlow.gs",
    find: "saved && saved.expiresAt > new Date().getTime() ? saved : null;",
    replace: "saved;",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_codetime",
    why: "確認碼有效期不是 30 分鐘",
    file: "src/ChatFlow.gs",
    find: "const CHAT_CONFIRM_SECONDS = 30 * 60;",
    replace: "const CHAT_CONFIRM_SECONDS = 60 * 60;",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_codestale",
    why: "資料有改變，確認碼仍然有效",
    file: "src/ChatFlow.gs",
    find: "if (pending && pending.dataHash !== r.dataHash) {",
    replace: "if (false) {",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_codegrid",
    why: "職事表改了，確認碼仍然有效",
    file: "src/ChatFlow.gs",
    find: "has ? [context.gridValues, context.gridTypeValues] : '',",
    replace: "'',",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_codedata",
    why: "不能服侍改了，確認碼仍然有效",
    file: "src/ChatFlow.gs",
    find: "state.exclusionRows, state.unavailable, state.combined,",
    replace: "state.exclusionRows, state.combined,",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_codeonce",
    why: "確認碼可以重複使用",
    file: "src/ChatFlow.gs",
    find: "    CacheService.getScriptCache().remove(chatConfirmCacheKey_(quarterId, r.action));",
    replace: "    ",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_codeaction",
    why: "確認碼可以用於另一個動作",
    file: "src/ChatFlow.gs",
    find: "chatHash_(quarterId + '|' + action); }",
    replace: "chatHash_(quarterId); }",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_firststep",
    why: "第一次就執行",
    file: "src/ChatFlow.gs",
    find: "    if (!r.confirmed) {\n",
    replace: "    if (false) {\n",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_waiting",
    why: "第一次當作已執行",
    file: "src/ChatFlow.gs",
    find: "(res.waiting ? CHAT_LOG_STATUS.WAITING : (res.running ? CHAT_LOG_STATUS.PARTIAL : CHAT_LOG_STATUS.DONE))",
    replace: "CHAT_LOG_STATUS.DONE",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_param",
    why: "第二次沒有用第一次指定的版本",
    file: "src/ChatFlow.gs",
    find: "    r.param = pending.param;",
    replace: "    r.param = 0;",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_blocked",
    why: "受保護的季度可以重設",
    file: "src/ChatFlow.gs",
    find: "  if (p.blocked) return { bad: p.blockedReason };\n",
    replace: "",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_reason",
    why: "重設清單有不能服侍的原因",
    file: "src/ChatFlow.gs",
    find: "p.keptLines.filter(function (l) { return !/^[\\s　]/.test(l); })",
    replace: "p.keptLines",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_stop",
    why: "改職事表失敗仍然儲存",
    file: "src/ChatFlow.gs",
    find: "  let stop = failed;",
    replace: "  let stop = null;",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_stopflow",
    why: "前一個動作失敗仍然繼續",
    file: "src/ChatFlow.gs",
    find: "    if (!res.ok) stop = {",
    replace: "    if (false) stop = {",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_choice",
    why: "兩張表都改過，照樣調整",
    file: "src/ChatFlow.gs",
    find: "apiBuildSuggestion_locked_(quarterId, '', []);",
    replace: "apiBuildSuggestion_locked_(quarterId, 'GRID', []);",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_publish",
    why: "儲存之後沒有更新公開連結",
    file: "src/ChatFlow.gs",
    find: "const publish = publishPublicRosterAfterSave_(quarterId);",
    replace: "const publish = { ok: true };",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_people",
    why: "沒有列出有變動的人",
    file: "src/ChatFlow.gs",
    find: "people.indexOf(n) === -1) people.push(n);",
    replace: "false) people.push(n);",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_added",
    why: "沒有記錄新一版",
    file: "src/ChatFlow.gs",
    find: "if (res.versionNo !== undefined) r.added",
    replace: "if (false) r.added",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_loglines",
    why: "紀錄沒有明細",
    file: "src/ChatCommandRun.gs",
    find: "[r.reply || r.reason].concat(r.lines || [])",
    replace: "[r.reply || r.reason]",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_uilines",
    why: "畫面沒有列出逐項明細",
    file: "src/ui/ScriptChatCommand.html",
    find: "].concat(all.slice(1).map((x) => {",
    replace: "].concat([].map((x) => {",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_copylines",
    why: "複製給 AI 的文字沒有逐項明細",
    file: "src/ui/ScriptChatCommand.html",
    find: "      (r.lines || []).forEach((x) => lines.push('　' + x));\n",
    replace: "",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_refresh",
    why: "關閉之後第 1 至 4 步仍顯示舊資料",
    file: "src/ui/ScriptChatCommand.html",
    find: "    resetMainFlowState();\n    refreshIn",
    replace: "    refreshIn",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fb_order",
    why: "第 2 步的動作當作資料核對",
    file: "src/ChatCommand.gs",
    find: "    if (r.status || !isChatDataRow_(r)) return;",
    replace: "    if (r.status) return;",
    tests: ["tests/round124_fb_flow.test.js"]
  },
  {
    id: "z124_fc_hard",
    why: "違反規則的人當作可以",
    file: "src/ChatQuery.gs",
    find: "    if (sim.refused[id]) {",
    replace: "    if (false) {",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_tips",
    why: "有提示的人當作可以",
    file: "src/ChatQuery.gs",
    find: "    if (tips.length > 0) out.tips.push(",
    replace: "    if (false) out.tips.push(",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_already",
    why: "現時的人當作可以",
    file: "src/ChatQuery.gs",
    find: "    if (sim.verdict[id].same) { out.already.push(name); return; }\n",
    replace: "",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_was",
    why: "沒有理會換走哪一位",
    file: "src/ChatQuery.gs",
    find: "  fields[CHAT_FIELDS.WAS] = was || '';",
    replace: "  fields[CHAT_FIELDS.WAS] = '';",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_noslot",
    why: "沒有空位而沒有說明",
    file: "src/ChatQuery.gs",
    find: "if (!row.cellKey) { out.error = out.error || sim.refused[id]; return; }",
    replace: "",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_senttip",
    why: "已正式發出令每個人都有提示",
    file: "src/ChatQuery.gs",
    find: "return t !== CHAT_OFFICIAL_SENT_TIP_TEXT && all.indexOf(t) === i;",
    replace: "return all.indexOf(t) === i;",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_nobody",
    why: "名單上沒有人而沒有寫",
    file: "src/ChatQuery.gs",
    find: "(w.total === 0 ? '名單上沒有人'",
    replace: "(false ? '名單上沒有人'",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_none",
    why: "沒有人可以做而沒有寫",
    file: "src/ChatQuery.gs",
    find: "(w.yes.length + w.tips.length === 0 ? '沒有人可以做' : '可以的有",
    replace: "(false ? '沒有人可以做' : '可以的有",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_asktogether",
    why: "同一批幾行分開計算",
    file: "src/ChatQuery.gs",
    find: "  evaluateChatRows_(state, trial).rows.forEach(function (t) {",
    replace: "  trial.map(function (t) { evaluateChatRows_(state, [t]); return t; }).forEach(function (t) {",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_askhead",
    why: "不可以的改動寫成可以",
    file: "src/ChatQuery.gs",
    find: "(t.status === S.SAME ? '' : '不可以：')",
    replace: "(t.status === S.SAME ? '' : '可以：')",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_listname",
    why: "姓名沒有收窄不能服侍",
    file: "src/ChatQuery.gs",
    find: "(!r.personId || personId === r.personId) && hasDate(date)",
    replace: "hasDate(date)",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_listdate",
    why: "日期沒有收窄",
    file: "src/ChatQuery.gs",
    find: "return r.dates.length === 0 || r.dates.indexOf(d) !== -1; };",
    replace: "return true; };",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_listpost",
    why: "崗位沒有收窄",
    file: "src/ChatQuery.gs",
    find: "return r.postIds.length === 0 || r.postIds.indexOf(id) !== -1; };",
    replace: "return true; };",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_listextra",
    why: "不可以收窄的項目靜靜略過",
    file: "src/ChatQuery.gs",
    find: "  if (extra.length > 0) return bad(",
    replace: "  if (false) return bad(",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_rolelist",
    why: "一個人的名單沒有計算身分",
    file: "src/ChatQuery.gs",
    find: "const by = simulateChatRows_(state, []).after.eligibleByPost;",
    replace: "const by = {};",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_standbytips",
    why: "候補沒有寫提示",
    file: "src/ChatQuery.gs",
    find: "+ (w.tips.length ? '｜可以，但有提示：'",
    replace: "+ (false ? '｜可以，但有提示：'",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_standbycount",
    why: "同一崗位欠幾位沒有寫",
    file: "src/ChatQuery.gs",
    find: "(count[key] > 1 ? ",
    replace: "(false ? ",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_again",
    why: "執行之後沒有再查",
    file: "src/ChatCommandRun.gs",
    find: "    answerChatQueriesAgain_(quarterId, plan);\n",
    replace: "",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_note",
    why: "沒有註明以現時的資料計算",
    file: "src/ChatCommand.gs",
    find: "r.reason += '（以現時的資料計算；執行其他指令之後會再查一次）'; ",
    replace: "",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_unresolved",
    why: "不合格的查詢當作未處理的指令",
    file: "src/ChatCommandRun.gs",
    find: " || isChatQueryRow_(r)) return false;",
    replace: ") return false;",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_quiet",
    why: "現況把查詢當作未處理",
    file: "src/ChatCommandState.gs",
    find: "CHAT_STATUS_TEXT.SAME, CHAT_STATUS_TEXT.ANSWER];",
    replace: "CHAT_STATUS_TEXT.SAME];",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_unsaved",
    why: "現時職事表不包括未儲存的改動",
    file: "src/ChatCommandState.gs",
    find: "    c.unsaved = true;\n",
    replace: "    return;\n",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_unsavednote",
    why: "沒有註明有未儲存的改動",
    file: "src/ChatCommandState.gs",
    find: "(unsaved ? ['註｜有 '",
    replace: "(false ? ['註｜有 '",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_uigroup",
    why: "畫面沒有查詢結果",
    file: "src/ui/ScriptChatCommand.html",
    find: " { status: 'ANSWER', title: '查詢結果' },",
    replace: "",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fc_uiwhy",
    why: "只有查詢時寫成沒有可以執行的指令",
    file: "src/ui/ScriptChatCommand.html",
    find: "plan.count.ANSWER > 0 ? ",
    replace: "false ? ",
    tests: ["tests/round124_fc_query.test.js"]
  },
  {
    id: "z124_fd_moved",
    why: "之後被改過仍然還原",
    file: "src/ChatRestore.gs",
    find: "    if (moved.length > 0) {",
    replace: "    if (false) {",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_unav",
    why: "不能服侍沒有改為取消",
    file: "src/ChatRestore.gs",
    find: "if (sheetName === SHEETS.UNAVAILABLE) out[D.UNAVAILABLE.STATUS] = UNAVAILABLE_VALUES.STATUS_CANCELLED;",
    replace: "if (sheetName === SHEETS.UNAVAILABLE) out[D.UNAVAILABLE.STATUS] = UNAVAILABLE_VALUES.STATUS_ACTIVE;",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_pre",
    why: "新增的預先安排沒有清空",
    file: "src/ChatRestore.gs",
    find: "{ out[D.PRE_ASSIGNMENTS.PERSON_ID] = ''; out[D.PRE_ASSIGNMENTS.FREE_TEXT] = ''; }",
    replace: "{ out[D.PRE_ASSIGNMENTS.FREE_TEXT] = ''; }",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_active",
    why: "新增的紀錄沒有停用",
    file: "src/ChatRestore.gs",
    find: "else out.Active = 'false';",
    replace: "else out.Active = 'true';",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_reverse",
    why: "沒有由最後一行起倒序還原",
    file: "src/ChatRestore.gs",
    find: "  log.slice().reverse().forEach(function (r) {",
    replace: "  log.slice().forEach(function (r) {",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_chain",
    why: "較早的一行沒有和還原到這一步之後的值比較",
    file: "src/ChatRestore.gs",
    find: "      Object.assign(t.now, t.back);",
    replace: "      ",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_version",
    why: "已儲存的版本沒有寫明不會刪除",
    file: "src/ChatRestore.gs",
    find: "  if (saved) {\n",
    replace: "  if (saved) { return { skip: '', changed: null };\n",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_oldlog",
    why: "沒有改動之後的值仍然還原",
    file: "src/ChatRestore.gs",
    find: "return !(c.isNew ? c.row : c.after); })) return no(",
    replace: "return false; })) return no(",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_running",
    why: "中斷的紀錄沒有寫明",
    file: "src/ChatRestore.gs",
    find: "  if (r.status === CHAT_LOG_STATUS.RUNNING) return no(",
    replace: "  if (false) return no(",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_toolong",
    why: "太長沒有記錄而沒有寫明",
    file: "src/ChatRestore.gs",
    find: "catch (err) { return no('改動的內容太多，沒有記錄；請在幹事介面處理'); }",
    replace: "catch (err) { return { skip: '', changed: null }; }",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_same",
    why: "已還原的再還原",
    file: "src/ChatRestore.gs",
    find: "    if (todo.every(function (t) { return t.done; })) { out.same++; return; }\n",
    replace: "",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_compare",
    why: "沒有和執行之前比較",
    file: "src/ChatRestore.gs",
    find: "return !row || Object.keys(it.back).some(function (h) { return !isSameChatValue_(row[h], it.back[h]); });",
    replace: "return false;",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_after",
    why: "紀錄沒有改動之後的值",
    file: "src/ChatCommandRun.gs",
    find: "before: c.before, after: after });",
    replace: "before: c.before });",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_row",
    why: "紀錄沒有新增的內容",
    file: "src/ChatCommandRun.gs",
    find: "key: c.key, row: row });",
    replace: "key: c.key });",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_lines",
    why: "不可以還原而沒有列出原因",
    file: "src/ChatFlow.gs",
    find: "bad(impact.bad, impact.lines); return; }",
    replace: "bad(impact.bad); return; }",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_unknown",
    why: "沒有這一批仍然繼續",
    file: "src/ChatFlow.gs",
    find: "    if (!state.executed[out.param]) return bad(",
    replace: "    if (false) return bad(",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_sneak",
    why: "貼上指令可以略過確認碼",
    file: "src/ChatCommandRun.gs",
    find: "{ generateAnyway: !!options && options.generateAnyway === true });",
    replace: "options || {});",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_undolog",
    why: "還原之後沒有記錄改動了甚麼",
    file: "src/ChatFlow.gs",
    find: "if (res.before) { r.before = res.before; r.added = res.added; }",
    replace: "",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_listnote",
    why: "已還原的批次仍然有〔還原〕",
    file: "src/ChatRestore.gs",
    find: "canRestore: can && !restored[id],",
    replace: "canRestore: can,",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_listcan",
    why: "沒有改動資料的批次有〔還原〕",
    file: "src/ChatRestore.gs",
    find: "canRestore: can && !restored[id],",
    replace: "canRestore: !restored[id],",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_reason",
    why: "寫出人員編號",
    file: "src/ChatRestore.gs",
    find: "return v ? state.nameIndex[v] || '（找不到這個人）' : '';",
    replace: "return v;",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z124_fd_uiconfirm",
    why: "按〔還原〕沒有列出影響",
    file: "src/ui/ScriptChatCommand.html",
    find: "const nodes = [para(text)].concat(((row && row.lines) || [])",
    replace: "const nodes = [para(text)].concat(([])",
    tests: ["tests/round124_fd_restore.test.js"]
  },
  {
    id: "z125_ga_twostep",
    why: "寄出不用確認碼",
    file: "src/ChatFlow.gs",
    find: "A.PUBLISH].concat(Object.keys(chatSendModes_()));",
    replace: "A.PUBLISH];",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_publishstep",
    why: "發佈公開連結不用確認碼",
    file: "src/ChatFlow.gs",
    find: "A.RESTORE, A.PUBLISH]",
    replace: "A.RESTORE]",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_recipienthash",
    why: "收件人改變而確認碼仍然有效",
    file: "src/ChatSend.gs",
    find: "dry, redirect, to.emails],",
    replace: "dry, redirect],",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_secrethash",
    why: "確認碼沒有連同收件人核對",
    file: "src/ChatFlow.gs",
    find: "impact.lines, impact.secret || '',",
    replace: "impact.lines, '',",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_dryhash",
    why: "沒有寫明是否測試模式",
    file: "src/ChatSend.gs",
    find: "(dry ? '現時是測試模式：",
    replace: "(true ? '現時是測試模式：",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_redirect",
    why: "有轉寄而沒有寫明",
    file: "src/ChatSend.gs",
    find: "(redirect ? '。全部信件",
    replace: "(false ? '。全部信件",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_pending",
    why: "上一次未寄完仍然另開一批",
    file: "src/ChatSend.gs",
    find: "  if (pending) return { bad: '上一次寄出還未完成",
    replace: "  if (false) return { bad: '上一次寄出還未完成",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_email",
    why: "可以寫電郵地址",
    file: "src/ChatSend.gs",
    find: "  if (names.some(function (n) { return n.indexOf('@') !== -1; }))",
    replace: "  if (false)",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_names",
    why: "其他寄出動作寫了姓名而沒有提示",
    file: "src/ChatSend.gs",
    find: "    return names.length ? { error:",
    replace: "    return false ? { error:",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_dup",
    why: "同名的收件人任選一個",
    file: "src/ChatSend.gs",
    find: "    if (hits.length > 1) {",
    replace: "    if (false) {",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_notpool",
    why: "找不到的人被略過而照樣寄",
    file: "src/ChatSend.gs",
    find: "  if (errors.length > 0) return { bad:",
    replace: "  if (false) return { bad:",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_noemail",
    why: "沒有寫明寄不到的人",
    file: "src/ChatSend.gs",
    find: "  const missingLine = to.noEmailNames.length ?",
    replace: "  const missingLine = false ?",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_nobody",
    why: "一位也寄不到仍然繼續",
    file: "src/ChatSend.gs",
    find: "  if (to.pickedKeys.length + to.extraEmails.length === 0)",
    replace: "  if (false)",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_link",
    why: "沒有公開連結仍然可以寄",
    file: "src/ChatSend.gs",
    find: "    try { assertPublicLinkReady_(quarterId); } catch",
    replace: "    try { } catch",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_missingpdf",
    why: "欠個人 PDF 仍然可以寄",
    file: "src/ChatSend.gs",
    find: "    if (missing.blocked) return",
    replace: "    if (false) return",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_self",
    why: "名單沒有包括自己",
    file: "src/ChatSend.gs",
    find: "extraEmails.map(function () { return '你自己'; })",
    replace: "[]",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_selfmail",
    why: "自己沒有收到",
    file: "src/ChatSend.gs",
    find: "pickedKeys: to.pickedKeys, extraEmails: to.extraEmails };",
    replace: "pickedKeys: to.pickedKeys, extraEmails: [] };",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_mode",
    why: "寄送方式和按鈕不同",
    file: "src/ChatSend.gs",
    find: "sendMode: mode, attachType:",
    replace: "sendMode: SEND_MODE.PICK, attachType:",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_ics",
    why: "日曆檔和按鈕不同",
    file: "src/ChatSend.gs",
    find: "includeIcs: !!defaults.includeIcs,",
    replace: "includeIcs: false,",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_expire",
    why: "確認之後太久仍然寄出",
    file: "src/ChatSend.gs",
    find: "    if (new Date().getTime() > job.expiresAt) return",
    replace: "    if (false) return",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_version",
    why: "確認之後改了版本仍然寄出",
    file: "src/ChatSend.gs",
    find: "    if (findLatestVersionNo_(quarterId) !== job.versionNo) return",
    replace: "    if (false) return",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_pdffirst",
    why: "重發之前沒有產生 PDF",
    file: "src/ChatSend.gs",
    find: "  if (job.kind === SEND_KIND.RESEND && !job.pdfDone) {",
    replace: "  if (false) {",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_pdffail",
    why: "有 PDF 失敗仍然寄出",
    file: "src/ChatSend.gs",
    find: "    if (made.failedCount > 0) {",
    replace: "    if (false) {",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_resend",
    why: "中斷之後由頭再寄",
    file: "src/ChatSend.gs",
    find: "    if (!left || left.quarterId !== quarterId) return",
    replace: "    if (false) return",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_failed",
    why: "有人失敗而說成完成",
    file: "src/ChatSend.gs",
    find: "  return { done: true, ok: failed === 0,",
    replace: "  return { done: true, ok: true,",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_logfrom",
    why: "結果列出了以前寄過的人",
    file: "src/ChatSend.gs",
    find: ".slice(job.logFrom).filter(",
    replace: ".filter(",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_mailleak",
    why: "結果寫出電郵",
    file: "src/ChatSend.gs",
    find: "(name && name.indexOf('@') === -1 ? name\n",
    replace: "(name ? name\n",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_publishfail",
    why: "發佈失敗而說成完成",
    file: "src/ChatSend.gs",
    find: "    return { ok: false, reply: '發佈公開連結失敗：",
    replace: "    return { ok: true, reply: '發佈公開連結失敗：",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_busy",
    why: "有未完成的工作仍然另開",
    file: "src/ChatJob.gs",
    find: "  if (old) return { ok: false,",
    replace: "  if (false) return { ok: false,",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_joblog",
    why: "結果沒有寫回紀錄",
    file: "src/ChatJob.gs",
    find: "    writeChatLogResult_(quarterId, row);\n",
    replace: "",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_jobclear",
    why: "做完的工作沒有除去",
    file: "src/ChatJob.gs",
    find: "    if (step.done) writeChatJobs_(quarterId, readChatJobs_(quarterId).slice(1));",
    replace: "    if (step.done) { }",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_partial",
    why: "還未寄完就寫已執行",
    file: "src/ChatFlow.gs",
    find: "(res.running ? CHAT_LOG_STATUS.PARTIAL : CHAT_LOG_STATUS.DONE)",
    replace: "CHAT_LOG_STATUS.DONE",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_restore",
    why: "還原批次沒有寫明不可以收回",
    file: "src/ChatRestore.gs",
    find: "return no('已經寄出或發佈，不可以收回');",
    replace: "return { skip: '', changed: null };",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_planjob",
    why: "核對之後沒有未完成的提示",
    file: "src/ChatCommandRun.gs",
    find: "{ job: describeChatJob_(q) }",
    replace: "{ job: null }",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_recentjob",
    why: "重新打開之後不可以繼續",
    file: "src/ChatRestore.gs",
    find: "{ job: describeChatJob_(String(quarterId || '').trim()), batches:",
    replace: "{ job: null, batches:",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_uiloop",
    why: "畫面沒有逐段做完",
    file: "src/ui/ScriptChatCommand.html",
    find: "      await runChatJobs_(res);\n      await finishChatExecute_(res);\n      renderChatExecuted_(res);\n    });\n  }\n\n  /** 執行之後",
    replace: "      await finishChatExecute_(res);\n      renderChatExecuted_(res);\n    });\n  }\n\n  /** 執行之後",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_ga_uierr",
    why: "中途出錯沒有〔繼續〕",
    file: "src/ui/ScriptChatCommand.html",
    find: ".concat(chatJobNodes_(res.job), chatResultNodes_(res))",
    replace: ".concat(chatResultNodes_(res))",
    tests: ["tests/round125_ga_send.test.js"]
  },
  {
    id: "z125_gb_role",
    why: "不在可以修改的名單仍然可以寄",
    file: "src/ChatDeliver.gs",
    find: "  return { email: error ? '' : email, error: error };",
    replace: "  return { email: email, error: '' };",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_rolelate",
    why: "寄出一刻沒有再核對",
    file: "src/ChatDeliver.gs",
    find: "  if (self.error) return { done: true, ok: false, reply: self.error };\n  const r = apiEmail",
    replace: "  const r = apiEmail",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_default",
    why: "沒有寫姓名時不是沒有電郵的人",
    file: "src/ChatDeliver.gs",
    find: "job.personIds = people.noEmail.concat(people.tempHelpers)",
    replace: "job.personIds = people.withEmail",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_names",
    why: "寫了姓名仍然做全部",
    file: "src/ChatDeliver.gs",
    find: "personIds: r.paperNames.length ? people.map(",
    replace: "personIds: false ? people.map(",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_wrong",
    why: "找不到的人被略過",
    file: "src/ChatDeliver.gs",
    find: "    if (wrong.length > 0) { bad(wrong.join('；')); return; }\n",
    replace: "",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_unsaved",
    why: "沒有寫明不包括未儲存的改動",
    file: "src/ChatDeliver.gs",
    find: "(edits ? '（已儲存",
    replace: "(false ? '（已儲存",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_saved",
    why: "儲存不會執行仍然下載",
    file: "src/ChatDeliver.gs",
    find: "  if (needsRoster && broken.length > 0) {",
    replace: "  if (false) {",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_version",
    why: "中途改了版本仍然繼續",
    file: "src/ChatDeliver.gs",
    find: "  if (job.versionNo !== versionNo) return",
    replace: "  if (false) return",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_pdffail",
    why: "個人 PDF 有失敗而說成完成",
    file: "src/ChatDeliver.gs",
    find: "ok: r.failedCount === 0, reply:",
    replace: "ok: true, reply:",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_paperfail",
    why: "紙本有失敗而說成完成",
    file: "src/ChatDeliver.gs",
    find: "ok: r.missing.length === 0, reply: '第 '",
    replace: "ok: true, reply: '第 '",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_mailfail",
    why: "附件不齊而說成完成",
    file: "src/ChatDeliver.gs",
    find: "ok: r.missing.length === 0, reply: '已寄出 '",
    replace: "ok: true, reply: '已寄出 '",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_more",
    why: "未做完而說成完成",
    file: "src/ChatDeliver.gs",
    find: "  if (!r.done) return { done: false, reply: '已完成 ' + r.doneCount + '／' + r.totalPeople",
    replace: "  if (false) return { done: false, reply: '已完成 ' + r.doneCount + '／' + r.totalPeople",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_order",
    why: "下載在儲存之前執行",
    file: "src/ChatFlow.gs",
    find: "todo.filter(function (r) { return !isDelivery(r); }).concat(todo.filter(isDelivery)).forEach(",
    replace: "todo.forEach(",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_second",
    why: "下載在儲存之前核對",
    file: "src/ChatFlow.gs",
    find: "  [false, true].forEach(function (delivery) {",
    replace: "  [true, false].forEach(function (delivery) {",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_nobody",
    why: "沒有人要紙本仍然登記",
    file: "src/ChatDeliver.gs",
    find: "people.length === 0 && !willSave)",
    replace: "false)",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_link",
    why: "回覆沒有連結",
    file: "src/ChatDeliver.gs",
    find: "lines: r.fileUrl ? ['全表 PDF｜' + r.fileUrl] : [] };",
    replace: "lines: [] };",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gb_uilink",
    why: "畫面上的連結不可以按",
    file: "src/ui/ScriptChatCommand.html",
    find: "      if (!m) return make('div', { text: '・' + x, className: 'muted' });",
    replace: "      if (m || !m) return make('div', { text: '・' + x, className: 'muted' });",
    tests: ["tests/round125_gb_paper.test.js"]
  },
  {
    id: "z125_gc_role",
    why: "不在可以修改的名單仍然寄",
    file: "src/ChatMail.gs",
    find: "=== WEBAPP_ROLE.EDITOR ? ''",
    replace: "!== 'x' ? ''",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_submitter",
    why: "寄給不是提交的人",
    file: "src/ChatMail.gs",
    find: "  if (log[0].executedBy.toLowerCase() !== email.toLowerCase())",
    replace: "  if (false)",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_roleresult",
    why: "結果通知沒有核對名單",
    file: "src/ChatMail.gs",
    find: "  if (error) return no(error);",
    replace: "  if (false) return no(error);",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_redirect",
    why: "會轉寄給別人",
    file: "src/ChatMail.gs",
    find: ", bypassRedirectReason: CHAT_SELF_MAIL_BYPASS_REASON });",
    replace: " });",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_once",
    why: "同一批寄兩次",
    file: "src/ChatMail.gs",
    find: "  if (mailed.indexOf(batchId) !== -1)",
    replace: "  if (false)",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_early",
    why: "未做完就寄",
    file: "src/ChatMail.gs",
    find: "  if (readChatJobs_(quarterId).some(",
    replace: "  if ([].some(",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_retry",
    why: "寄不到之後不可以再寄",
    file: "src/ChatMail.gs",
    find: "    store.setProperty(CHAT_RESULT_MAILED_PROP_PREFIX + quarterId, JSON.stringify(mailed));\n",
    replace: "",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_audit",
    why: "沒有寄出而沒有紀錄",
    file: "src/ChatMail.gs",
    find: "    writeAuditLog_({ action: 'CHAT_RESULT_MAIL_SKIPPED'",
    replace: "    if (false) writeAuditLog_({ action: 'CHAT_RESULT_MAIL_SKIPPED'",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_scrub",
    why: "信內有別人的電郵電話",
    file: "src/ChatMail.gs",
    find: "return i % 2 ? part : scrubChatText_(part);",
    replace: "return part;",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_scrubsum",
    why: "總結沒有去掉連結",
    file: "src/ChatMail.gs",
    find: "  const summary = scrubChatMailText_(mail.summary);",
    replace: "  const summary = mail.summary;",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_scrubxlsx",
    why: "Excel 有別人的電郵電話",
    file: "src/ChatMail.gs",
    find: "escapeDocxText_(scrubChatText_(v).replace(",
    replace: "escapeDocxText_(String(v).replace(",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_link",
    why: "PDF 連結被去掉",
    file: "src/ChatMail.gs",
    find: "return i % 2 ? part : scrubChatText_(part);",
    replace: "return scrubChatText_(part);",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_escape",
    why: "HTML 沒有轉義",
    file: "src/ChatMail.gs",
    find: "    return escapePreseasonHtml_(line).replace(",
    replace: "    return line.replace(",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_source",
    why: "原文提到 Excel 沒有附上",
    file: "src/ChatMail.gs",
    find: "  if (wantsExcel(chatKey_(out.fields[CHAT_FIELDS.SOURCE_TEXT] || ''))",
    replace: "  if (false",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_name",
    why: "可以寫姓名",
    file: "src/ChatMail.gs",
    find: "  if (String(out.fields[CHAT_FIELDS.NAME] || '').trim()) return bad('「'",
    replace: "  if (false) return bad('「'",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_noversion",
    why: "未有職事表仍然可以寄",
    file: "src/ChatMail.gs",
    find: "  if (state.versionNo < 0 && items.some(",
    replace: "  if (false && items.some(",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_sheet",
    why: "Excel 不是職事表那一頁",
    file: "src/ChatMail.gs",
    find: "buildRosterOutputForVersion_(quarterId, versionNo).sheets[0] });",
    replace: "buildRosterOutputForVersion_(quarterId, versionNo).sheets[1] });",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_noxlsx",
    why: "沒有附上資料的 Excel",
    file: "src/ChatMail.gs",
    find: "      if (item.excel) sheets.push({ label: label, model:",
    replace: "      if (false) sheets.push({ label: label, model:",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_col",
    why: "第 27 欄起欄名錯",
    file: "src/ChatMail.gs",
    find: "Math.floor((x - 1) / 26)",
    replace: "Math.floor(x / 26)",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_status",
    why: "有未完成仍然寫已完成",
    file: "src/ChatMail.gs",
    find: "  const status = open.length === 0 ?",
    replace: "  const status = open.length >= 0 ?",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_waiting",
    why: "等候確認寫成部分完成",
    file: "src/ChatMail.gs",
    find: "(waiting.length === 0 && finished.length > 0 ? '部分完成' : '需要你處理')",
    replace: "'部分完成'",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_code",
    why: "沒有寫確認碼",
    file: "src/ChatMail.gs",
    find: "和確認碼 ' + code + '（執行",
    replace: "和確認碼（執行",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_missing",
    why: "沒有寫仍然欠",
    file: "src/ChatMail.gs",
    find: "lines: orMoved(problems, open).concat(missing.map(function (m) { return '仍然欠｜' + m; })) }",
    replace: "lines: orMoved(problems, open) }",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_unsaved",
    why: "下一步沒有提到未儲存",
    file: "src/ChatMail.gs",
    find: "  } else if (step(2).indexOf('有未儲存的改動') > 0 && step(2).indexOf('沒有未儲存') === -1) {",
    replace: "  } else if (false) {",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_logfail",
    why: "寫不到紀錄就說成寄不到",
    file: "src/ChatMail.gs",
    find: "    log_('WARN', '寄給自己的電郵已經寄出，但寫不到 SendLog：' + err.message);\n",
    replace: "    throw err;\n",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_dash",
    why: "狀態卡把結果通知當作寄出過",
    file: "src/SendRecipients.gs",
    find: "    if (stage === MAIL_STAGES.RESULT) return;   // 結果通知",
    replace: "    if (false) return;   // 結果通知",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_tpl",
    why: "不用 EmailTemplates 的文字",
    file: "src/ChatMail.gs",
    find: "  const tpl = findEmailTemplateById_(mail.templateId)\n    || normalize",
    replace: "  const tpl = normalize",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_needs",
    why: "規則亦被儲存失敗擋住",
    file: "src/ChatDeliver.gs",
    find: "  if (needsRoster && broken.length > 0) {",
    replace: "  if (broken.length > 0) {",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_late",
    why: "電郵給我寄出一刻沒有核對",
    file: "src/ChatMail.gs",
    find: "  if (self.error) return { done: true, ok: false, reply: self.error };\n  const sections",
    replace: "  const sections",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_uidefault",
    why: "預設沒有勾選",
    file: "src/ui/ScriptChatCommand.html",
    find: "plan: null, mailMe: true };",
    replace: "plan: null, mailMe: false };",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_uioff",
    why: "取消勾選仍然寄",
    file: "src/ui/ScriptChatCommand.html",
    find: "    if (!chat_.mailMe || !res.executed || res.job) return;",
    replace: "    if (!res.executed || res.job) return;",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_uijob",
    why: "中途停止亦寄",
    file: "src/ui/ScriptChatCommand.html",
    find: "    if (!chat_.mailMe || !res.executed || res.job) return;",
    replace: "    if (!chat_.mailMe || !res.executed) return;",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_uiresume",
    why: "繼續做完之後沒有寄",
    file: "src/ui/ScriptChatCommand.html",
    find: "if (res.batches.length === 0 && ids",
    replace: "if (false && ids",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z125_gc_uifail",
    why: "寄不到而沒有寫明",
    file: "src/ui/ScriptChatCommand.html",
    find: "        res.mailNote = '結果通知沒有寄出：'",
    replace: "        res.x = '結果通知沒有寄出：'",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z126_ha_row",
    why: "合併成一段時只靠換行",
    file: "src/ChatCommandParse.gs",
    find: ".replace(row, '\\n$2')",
    replace: "",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_head",
    why: "合併成一段時找不到「#指令」「#完」",
    file: "src/ChatCommandParse.gs",
    find: ".replace(/\\s(?=\\\\*[#＃]\\s*(?:指令|完)\\s*[｜|]\\s*[A-Za-z0-9])/g, '\\n')",
    replace: "",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_known",
    why: "原文內「數字｜」當作新一行",
    file: "src/ChatCommandParse.gs",
    find: "(?:' + names + ')\\\\s*(?=[｜|]|\\\\s|$))'",
    replace: "[^｜|]*)'",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_whole",
    why: "動作名稱不完整亦當作新一行",
    file: "src/ChatCommandParse.gs",
    find: "\\\\s*(?=[｜|]|\\\\s|$))', 'g')",
    replace: ")', 'g')",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_dash",
    why: "只認得一種橫線",
    file: "src/ChatCommandParse.gs",
    find: ".split('－').join('\\\\s*[-－—–−‐‑﹣]\\\\s*')",
    replace: "",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_slash",
    why: "「\\#」看不懂",
    file: "src/ChatCommandParse.gs",
    find: ".replace(/^\\\\+(?=[#＃])/, '')",
    replace: "",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_samefield",
    why: "相同內容寫兩次當作不合格",
    file: "src/ChatCommandParse.gs",
    find: " && chatKey_(out.fields[name]) !== chatKey_(m[2])) out.error",
    replace: ") out.error",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_unfinished",
    why: "欠「#完」當作寫完",
    file: "src/ChatCommandParse.gs",
    find: "    if (open && error) open.unfinished = true;\n",
    replace: "",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_empty",
    why: "空白檔案當作寫完",
    file: "src/ChatInboxSource.gs",
    find: "  return batches.length === 0 || batches.some(",
    replace: "  return batches.some(",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_notify",
    why: "共用時寄出通知",
    file: "src/ChatInboxSource.gs",
    find: "{ sendNotificationEmail: false }",
    replace: "{}",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_viewer",
    why: "只可查看的人亦可以提交",
    file: "src/ChatInboxSource.gs",
    find: "  if (resolveWebAppRole_(file.owner).role !== WEBAPP_ROLE.EDITOR)",
    replace: "  if (!resolveWebAppRole_(file.owner).role)",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_owner",
    why: "讀不到擁有人仍然相信",
    file: "src/ChatInboxSource.gs",
    find: "    owner: owners.length === 1 ? String(owners[0].emailAddress || '').trim().toLowerCase() : '',",
    replace: "    owner: owners.length === 1 ? String(owners[0].emailAddress || '').trim().toLowerCase() : 'k@example.invalid',",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_editor",
    why: "被其他人改過仍然相信",
    file: "src/ChatInboxSource.gs",
    find: "  if (file.editor !== file.owner)",
    replace: "  if (false)",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_noeditor",
    why: "讀不到最後修改的人仍然相信",
    file: "src/ChatInboxSource.gs",
    find: "  if (!file.editor) return",
    replace: "  if (false) return",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_race",
    why: "讀的期間被改動仍然使用",
    file: "src/ChatInboxSource.gs",
    find: "  return now.modifiedTime === file.modifiedTime && now.editor === file.editor && now.owner === file.owner ? text : null;",
    replace: "  return text;",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_remove",
    why: "不在名單的人仍然看得到",
    file: "src/ChatInboxSource.gs",
    find: "    Drive.Permissions.remove(",
    replace: "    String(",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_anyone",
    why: "開放連結的資料夾仍然使用",
    file: "src/ChatInboxSource.gs",
    find: "  if (open.length > 0) return",
    replace: "  if (false) return",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_shared",
    why: "共用雲端硬碟內的資料夾仍然使用",
    file: "src/ChatInboxSource.gs",
    find: "  if (folder.driveId) return",
    replace: "  if (false) return",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_mine",
    why: "別人的資料夾仍然使用",
    file: "src/ChatInboxSource.gs",
    find: "  if (!folder.ownedByMe) return",
    replace: "  if (false) return",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_beside",
    why: "主試算表所在的資料夾仍然使用",
    file: "src/ChatInboxSource.gs",
    find: "  if (parents.indexOf(",
    replace: "  if ([].indexOf(",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_beside2",
    why: "和主試算表同一個資料夾仍然使用",
    file: "src/ChatInboxSource.gs",
    find: "return id !== root && parents.indexOf(id) !== -1;",
    replace: "return false;",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_reshare",
    why: "編輯者可以再共用",
    file: "src/ChatInboxSource.gs",
    find: ", writersCanShare: false }",
    replace: " }",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_failshare",
    why: "一位共用不到就全部停止",
    file: "src/ChatInboxSource.gs",
    find: "      log_('WARN', '交收資料夾共用不到給一位可以修改的人：' + err.message);\n",
    replace: "      throw err;\n",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_auth",
    why: "沒有核對權限就建立資料夾",
    file: "src/ChatInboxSource.gs",
    find: "function apiCreateChatInboxFolder() {\n  assertWebAppRequestAllowed_();",
    replace: "function apiCreateChatInboxFolder() {",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_query",
    why: "搜尋整個雲端硬碟",
    file: "src/ChatInboxSource.gs",
    find: "\"' in parents\", \"'root'",
    replace: "\"' in parentz\", \"'root'",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_prefix",
    why: "不核對檔名",
    file: "src/ChatInboxSource.gs",
    find: "name.indexOf(cfg.prefix) === 0 && ",
    replace: "",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_statusdoc",
    why: "現況文件當作指令",
    file: "src/ChatInboxSource.gs",
    find: "name.indexOf(CHAT_STATUS_DOC_NAME) !== 0 && ",
    replace: "",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_page",
    why: "只讀第一頁",
    file: "src/ChatInboxSource.gs",
    find: "    token = page.nextPageToken || null;",
    replace: "    token = null;",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_hours",
    why: "不核對建立時間",
    file: "src/ChatInboxSource.gs",
    find: " && f.createdTime > since;",
    replace: ";",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_kind",
    why: "不核對檔案種類",
    file: "src/ChatInboxSource.gs",
    find: " && kinds.indexOf(f.mimeType) !== -1",
    replace: "",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_mode",
    why: "不是 FILES 亦當作開啟",
    file: "src/ChatInboxSource.gs",
    find: ".toUpperCase() === CHAT_INBOX_MODE.FILES ?",
    replace: ".toUpperCase() !== CHAT_INBOX_MODE.OFF ?",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_minutes",
    why: "用了觸發器不接受的分鐘數",
    file: "src/ChatInboxSource.gs",
    find: "    minutes: CHAT_INBOX_MINUTES.filter(function (m) { return m >= wanted; })[0] || 15",
    replace: "    minutes: wanted",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_ha_hash",
    why: "批次編號不同當作相同檔案",
    file: "src/ChatInboxSource.gs",
    find: "return [b.id, b.quarterId, b.error, chatBatchHash_(b)].concat(",
    replace: "return [b.quarterId, b.error, chatBatchHash_(b)].concat(",
    tests: ["tests/round126_ha_inbox_source.test.js"]
  },
  {
    id: "z126_hb_mirror",
    why: "每次都重新讀設定",
    file: "src/ChatInbox.gs",
    find: "  if (manual || !state.cfg || started - state.cfgAt > CHAT_INBOX_MIRROR_MS) {",
    replace: "  if (true) {",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_mirrorold",
    why: "設定的副本永遠不更新",
    file: "src/ChatInbox.gs",
    find: " || started - state.cfgAt > CHAT_INBOX_MIRROR_MS) {",
    replace: ") {",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_off",
    why: "關閉之後仍然看資料夾",
    file: "src/ChatInbox.gs",
    find: "  if (state.cfg.mode === CHAT_INBOX_MODE.OFF && !manual) return finish(",
    replace: "  if (false) return finish(",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_offagain",
    why: "執行之前沒有再核對是否關閉",
    file: "src/ChatInbox.gs",
    find: "  if (cfg.mode === CHAT_INBOX_MODE.OFF && !manual) return '自動收件已關閉';\n",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_blank",
    why: "仍在寫入就打開主試算表",
    file: "src/ChatInbox.gs",
    find: "    if (f.unfinished && !old && !(f.broken && age > CHAT_INBOX_BROKEN_MS)) { waiting.push(f); return false; }",
    replace: "    if (false) { waiting.push(f); return false; }",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_early",
    why: "沒有等 30 分鐘就通知",
    file: "src/ChatInbox.gs",
    find: "    const old = age > CHAT_INBOX_WAIT_MS;",
    replace: "    const old = true;",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_seen",
    why: "處理完沒有記下",
    file: "src/ChatInbox.gs",
    find: "if (processChatInboxFile_(f, work)) work.seen",
    replace: "if (processChatInboxFile_(f, work)) ({})",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_trust",
    why: "不核對擁有人就執行",
    file: "src/ChatInbox.gs",
    find: "  if (trust.error) {\n",
    replace: "  if (false) {\n",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_tell",
    why: "不在名單的人亦會收到通知",
    file: "src/ChatInbox.gs",
    find: "  if (!tell) return;\n",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_role",
    why: "身分沒有再核對",
    file: "src/ChatInbox.gs",
    find: "  if (!email || resolveWebAppRole_(email).role !== WEBAPP_ROLE.EDITOR) throw",
    replace: "  if (false) throw",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_restore",
    why: "做完沒有還原身分",
    file: "src/ChatInbox.gs",
    find: "finally { chatInboxActorEmail_ = was; }",
    replace: "finally { }",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_actor",
    why: "紀錄寫登入者而不是提交人",
    file: "src/Utils.gs",
    find: "  return chatInboxActorEmail_ || Session.getActiveUser().getEmail();",
    replace: "  return Session.getActiveUser().getEmail() || chatInboxActorEmail_;",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_prefix",
    why: "稽核來源沒有「自動收件」",
    file: "src/Utils.gs",
    find: "  auditSourcePrefix_ = was + prefix;",
    replace: "  auditSourcePrefix_ = prefix;",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_folder",
    why: "資料夾開放了仍然執行",
    file: "src/ChatInbox.gs",
    find: "  if (problem) return '沒有收件：' + problem;\n",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_unique",
    why: "相同編號當作重複",
    file: "src/ChatInbox.gs",
    find: "  if (used.indexOf(id) === -1) return id;",
    replace: "  return id;",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_twin",
    why: "內容相同的檔案再做一次",
    file: "src/ChatInbox.gs",
    find: "  if (twin) return stop(",
    replace: "  if (false) return stop(",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_again",
    why: "同一檔案的同一批再做一次",
    file: "src/ChatInbox.gs",
    find: "    if (old) { prev = old; continue; }",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_source",
    why: "電郵沒有寫檔案名稱",
    file: "src/ChatMail.gs",
    find: "  if (source) mail.summary += source + '。';\n",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_noticeonce",
    why: "同一原因重複通知",
    file: "src/ChatInbox.gs",
    find: " && r.seq === 0 && r.hash === hash; })) return;",
    replace: " && false; })) return;",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_blocked",
    why: "前一批有問題，後一批仍然執行",
    file: "src/ChatInbox.gs",
    find: "        const why = chatInboxBlockedBy_(prev, batch);",
    replace: "        const why = '';",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_blockwait",
    why: "前一批等候確認，後一批仍然執行",
    file: "src/ChatInbox.gs",
    find: "  if (prev.status === CHAT_INBOX_STATUS.WAITING) return",
    replace: "  if (prev.status === CHAT_INBOX_STATUS.WAITING) return '' &&",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_blockfail",
    why: "前一批沒有完成，寫明仍然生成就執行",
    file: "src/ChatInbox.gs",
    find: "  if (prev.status !== CHAT_INBOX_STATUS.OPEN) return",
    replace: "  if (false) return",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_anyway",
    why: "寫明仍然生成亦不生成",
    file: "src/ChatInbox.gs",
    find: "  if (isChatGenerateAnyway_(batch)) return '';\n",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_anywaytext",
    why: "寫甚麼都當作仍然生成",
    file: "src/ChatInbox.gs",
    find: " && chatKey_(r.fields[CHAT_FIELDS.CONTENT] || '') === chatKey_(CHAT_GENERATE_ANYWAY_TEXT); });",
    replace: "; });",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_record",
    why: "沒有執行就沒有紀錄",
    file: "src/ChatInbox.gs",
    find: "        openChatLog_(built.state, built.plan).save();\n",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_batcherr",
    why: "欠一行的批次沒有擋住",
    file: "src/ChatInbox.gs",
    find: "  const bad = batch.error || (",
    replace: "  const bad = (",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_quarter",
    why: "沒有這一季仍然執行",
    file: "src/ChatInbox.gs",
    find: "(findQuarter_(q) ? '' : '系統沒有「' + q + '」這一季')",
    replace: "''",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_lock",
    why: "拿不到鎖仍然執行",
    file: "src/MutationLock.gs",
    find: "    if (l.tryLock(MUTATION_LOCK_WAIT_MS)) lock = l;",
    replace: "    l.tryLock(MUTATION_LOCK_WAIT_MS); lock = l;",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_told",
    why: "等候太久重複通知",
    file: "src/ChatInbox.gs",
    find: "    late.forEach(function (h) {\n      told[",
    replace: "    late.forEach(function (h) {\n      ({})[",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_broken",
    why: "中途停了就重做",
    file: "src/ChatInbox.gs",
    find: "    if (row.status === CHAT_INBOX_STATUS.RUNNING) { closeBrokenChatInbox_(row); work.handled++; }\n",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_activeflag",
    why: "中途停了，下次不知道要處理",
    file: "src/ChatInbox.gs",
    find: "  writeChatInboxState_(Object.assign(work.state, { active: true }));",
    replace: "  writeChatInboxState_(Object.assign(work.state, { active: false }));",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_time",
    why: "時間不夠仍然開始下一批",
    file: "src/ChatInbox.gs",
    find: "    if (late()) { work.held.push({ file: f, why: '前面的檔案需要較長時間' }); return; }\n",
    replace: "    work.late = function () { return false; };\n",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_segment",
    why: "分段的工作沒有繼續",
    file: "src/ChatInbox.gs",
    find: "    if (row.status === CHAT_INBOX_STATUS.PARTIAL && !late()) {",
    replace: "    if (false) {",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_busyjob",
    why: "介面有未做完的指令仍然執行",
    file: "src/ChatInbox.gs",
    find: "  if (other) {\n",
    replace: "  if (false) {\n",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_waiting",
    why: "等候確認當作完成",
    file: "src/ChatInbox.gs",
    find: "  else if (has([L.WAITING])) rec.status = S.WAITING;\n",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_openauth",
    why: "任何人都可以開啟",
    file: "src/ChatInbox.gs",
    find: "function apiOpenChatInbox() {\n  assertWebAppRequestAllowed_();",
    replace: "function apiOpenChatInbox() {",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_closeauth",
    why: "任何人都可以關閉",
    file: "src/ChatInbox.gs",
    find: "function apiCloseChatInbox() {\n  assertWebAppRequestAllowed_();",
    replace: "function apiCloseChatInbox() {",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_nowauth",
    why: "任何人都可以叫系統檢查",
    file: "src/ChatInbox.gs",
    find: "function apiCheckChatInboxNow() {\n  assertWebAppRequestAllowed_();",
    replace: "function apiCheckChatInboxNow() {",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_trigger2",
    why: "開啟兩次就有兩個觸發器",
    file: "src/ChatInbox.gs",
    find: "    removeChatInboxTriggers_();\n    setChatInboxMode_(CHAT_INBOX_MODE.FILES",
    replace: "    setChatInboxMode_(CHAT_INBOX_MODE.FILES",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_others",
    why: "關閉時移除了其他觸發器",
    file: "src/ChatInbox.gs",
    find: "return t.getHandlerFunction() === CHAT_INBOX_TRIGGER_FUNCTION; });",
    replace: "return true; });",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_openfail",
    why: "安裝不到觸發器，設定仍然是開啟",
    file: "src/ChatInbox.gs",
    find: "      setChatInboxMode_(CHAT_INBOX_MODE.OFF, 'apiOpenChatInbox');\n",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_openbad",
    why: "資料夾不可以用仍然開啟",
    file: "src/ChatInbox.gs",
    find: "    if (problem) throw chatInboxError_(problem + '，所以未開啟。'",
    replace: "    if (false) throw chatInboxError_(problem + '，所以未開啟。'",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_logkey",
    why: "同一批寫成兩行",
    file: "src/ChatInboxSource.gs",
    find: "return r.fileId === rec.fileId && r.batch === rec.batch && r.hash === rec.hash; })[0];",
    replace: "return false; })[0];",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_sharefail",
    why: "更新共用失敗令儲存名單失敗",
    file: "src/ChatInboxSource.gs",
    find: "    log_('WARN', '更新不到交收資料夾的共用名單：' + err.message);\n",
    replace: "    throw err;\n",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hb_daily",
    why: "每日沒有更新共用名單",
    file: "src/Trigger.gs",
    find: "      const shareNote = refreshChatInboxShare_();\n",
    replace: "      const shareNote = '';\n",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z126_hc_rules",
    why: "每季都寫一次規則",
    file: "src/ChatStatusDoc.gs",
    find: "{ withoutRules: true }",
    replace: "{}",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_scrub",
    why: "整份沒有清走電郵、長編號",
    file: "src/ChatStatusDoc.gs",
    find: "text: scrubChatText_([\n",
    replace: "text: String([\n",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_warn",
    why: "沒有寫「不要修改」",
    file: "src/ChatStatusDoc.gs",
    find: "'yyyy-MM-dd HH:mm:ss'), CHAT_STATUS_WARNING_TEXT,",
    replace: "'yyyy-MM-dd HH:mm:ss'),",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_recent",
    why: "沒有最近的處理結果",
    file: "src/ChatStatusDoc.gs",
    find: "listChatInboxRecent_(log, CHAT_STATUS_RECENT).map(function (r) { return [",
    replace: "[].map(function (r) { return [",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_order",
    why: "最近的結果由舊至新",
    file: "src/ChatStatusDoc.gs",
    find: "return a.updatedAt < b.updatedAt ? 1 :",
    replace: "return a.updatedAt > b.updatedAt ? 1 :",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_near",
    why: "沒有現時的季度",
    file: "src/ChatStatusDoc.gs",
    find: "  const picked = unique(near.concat(asked))",
    replace: "  const picked = unique(asked.concat(near))",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_newdoc",
    why: "每次都建立新文件",
    file: "src/ChatStatusDoc.gs",
    find: "  const known = store.getProperty(CHAT_STATUS_DOC_PROP);",
    replace: "  const known = '';\n  listChatStatusDocs_ = function () { return []; };",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_adopt",
    why: "失去記錄就多建立一份",
    file: "src/ChatStatusDoc.gs",
    find: "return f.ownedByMe && f.mimeType === CHAT_INBOX_MIME.DOC; })[0];",
    replace: "return false; })[0];",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_lock",
    why: "拿不到鎖仍然建立",
    file: "src/ChatStatusDoc.gs",
    find: "    if (!got.locked) return '';\n",
    replace: "    if (!got.locked) { got.value = Drive.Files.create({ name: CHAT_STATUS_DOC_NAME, parents: [folderId] }, null, {}).id; }\n",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_rename",
    why: "改了名沒有改回",
    file: "src/ChatStatusDoc.gs",
    find: "Drive.Files.update({ name: CHAT_STATUS_DOC_NAME }, docId,",
    replace: "Drive.Files.update({}, docId,",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_trash",
    why: "在垃圾桶沒有還原",
    file: "src/ChatStatusDoc.gs",
    find: "  if (file.trashed) Drive",
    replace: "  if (false) Drive",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_move",
    why: "搬走了沒有搬回",
    file: "src/ChatStatusDoc.gs",
    find: "  if (parents.indexOf(folderId) === -1) Drive",
    replace: "  if (false) Drive",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_link",
    why: "開放了連結沒有移除",
    file: "src/ChatStatusDoc.gs",
    find: "(p.type !== 'user' || allowed",
    replace: "(p.type === 'none' || p.type === 'user' && allowed",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_person",
    why: "名單以外的人沒有移除",
    file: "src/ChatStatusDoc.gs",
    find: " || allowed.indexOf(String(p.emailAddress || '').toLowerCase()) === -1);",
    replace: ");",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_folder",
    why: "資料夾開放了仍然寫入",
    file: "src/ChatStatusDoc.gs",
    find: "    if (problem) throw new Error(problem);\n",
    replace: "",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_copies",
    why: "有另一份沒有提示",
    file: "src/ChatStatusDoc.gs",
    find: "    if (extra > 0) out.error",
    replace: "    if (false) out.error",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_verify",
    why: "寫入之後沒有核對",
    file: "src/ChatStatusDoc.gs",
    find: "    if (chatPlainText_(exportChatDocText_(docId)) !== chatPlainText_(text)) throw",
    replace: "    if (exportChatDocText_(docId) === null) throw",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_gap",
    why: "有改動就即刻更新",
    file: "src/ChatStatusDoc.gs",
    find: " || (dirty !== CHAT_STATUS_URGENT && last && time - last.at < CHAT_STATUS_GAP_MS)",
    replace: "",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_idle",
    why: "沒有改動亦更新",
    file: "src/ChatStatusDoc.gs",
    find: "(!dirty || ",
    replace: "(",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_late",
    why: "時間不夠仍然更新",
    file: "src/ChatStatusDoc.gs",
    find: "  if (time - started > CHAT_STATUS_LIMIT_MS) {",
    replace: "  if (false) {",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_limit",
    why: "時間不夠仍然加入下一季",
    file: "src/ChatStatusDoc.gs",
    find: "if (parts.length > 0 &&",
    replace: "if (false && ",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_clear",
    why: "更新完才清除，期間的改動會漏掉",
    file: "src/ChatStatusDoc.gs",
    find: "    if (extra > 0) out.error",
    replace: "    store.deleteProperty(CHAT_STATUS_DIRTY_PROP);\n    if (extra > 0) out.error",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_throw",
    why: "更新失敗令檢查失敗",
    file: "src/ChatStatusDoc.gs",
    find: "    out.error = chatOneLine_(err.message);\n",
    replace: "    throw err;\n",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_oneq",
    why: "一季讀不到就整份失敗",
    file: "src/ChatStatusDoc.gs",
    find: "        text = '（這一季暫時讀不到，請在幹事介面查看）';\n",
    replace: "        throw err;\n",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_mark",
    why: "介面的改動沒有記下",
    file: "src/MutationLock.gs",
    find: "if (typeof markChatStatusDirty_ === 'function') markChatStatusDirty_(); }",
    replace: "}",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_markfail",
    why: "記不到就令動作失敗",
    file: "src/MutationLock.gs",
    find: "catch (err) { log_('WARN', '記不到要更新現況文件：' + err.message); }",
    replace: "catch (err) { throw err; }",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_daily",
    why: "每日沒有更新",
    file: "src/Trigger.gs",
    find: "refreshChatStatusDocDaily_(started);",
    replace: "",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_open",
    why: "關閉之後仍然更新",
    file: "src/ChatInbox.gs",
    find: "finishChatInboxCheck_(started, mails, !!r && r.open, ",
    replace: "finishChatInboxCheck_(started, mails, true, ",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_handled",
    why: "處理完指令沒有即時更新",
    file: "src/ChatInbox.gs",
    find: "!!r && r.open, !!r && r.handled > 0);",
    replace: "!!r && r.open, false);",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hc_restrict",
    why: "編輯者可以再共用現況文件",
    file: "src/ChatStatusDoc.gs",
    find: ", parents: [folderId], writersCanShare: false }",
    replace: ", parents: [folderId] }",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_hd_viewer",
    why: "只可以查看的人讀得到提交人的電郵",
    file: "src/ChatInbox.gs",
    find: "  assertEditorOnlyRead_(role, 'AI 助手自動收件');",
    replace: "  if (!role) return null;",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_row",
    why: "只可以查看的人見到這一行",
    file: "src/ui/ScriptZone4.html",
    find: "      viewOnly_ ? null : zone4Row('AI 助手自動收件',",
    replace: "      zone4Row('AI 助手自動收件',",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_broken",
    why: "沒有定時檢查仍寫開啟",
    file: "src/ui/ScriptZone5.html",
    find: "const broken = on && v.installed === false;",
    replace: "const broken = false;",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_nofolder",
    why: "未有資料夾仍可以檢查",
    file: "src/ui/ScriptZone5.html",
    find: "      check.disabled = true;\n",
    replace: "",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_nofolder2",
    why: "未有資料夾仍可以開啟",
    file: "src/ui/ScriptZone5.html",
    find: "      if (!on) toggle.disabled = true;\n",
    replace: "",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_ask",
    why: "沒有列出就開啟",
    file: "src/ui/ScriptZone5.html",
    find: "button('開啟自動收件', () => askChatInboxOpen_(v), '')",
    replace: "button('開啟自動收件', () => chatInboxDo_('開啟自動收件', 'apiOpenChatInbox'), '')",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_who",
    why: "開啟之前沒有列出誰可以提交",
    file: "src/ui/ScriptZone5.html",
    find: "part('誰可以提交（檔案擁有人要是以下的人）', v.submitters)",
    replace: "part('誰可以提交（檔案擁有人要是以下的人）', [])",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_share",
    why: "未有權限的人沒有列出",
    file: "src/ChatInbox.gs",
    find: "return p.role === 'owner' || p.role === 'writer'; }).map(",
    replace: "return !!p.role; }).map(",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_unread",
    why: "讀不到資料夾就打不開畫面",
    file: "src/ChatInbox.gs",
    find: "catch (err) { out.folderProblem = '讀不到交收資料夾：' + chatOneLine_(err.message); }",
    replace: "catch (err) { throw err; }",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_again",
    why: "做完沒有顯示新狀態",
    file: "src/ui/ScriptZone5.html",
    find: "      renderChatInbox_(await callServer('apiGetChatInboxView'), r.message);\n",
    replace: "      setStatus(r.message);\n",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_copy",
    why: "不能自動複製時沒有按鈕",
    file: "src/ui/ScriptChatCommand.html",
    find: "    note.appendChild(button('複製', () => copyChatText_(text, note), ''));\n",
    replace: "",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_group",
    why: "規則寫出組別編號",
    file: "src/WebAppRuleReview.gs",
    find: "postNameById[postId] || groupNames[postId] || postId",
    replace: "postNameById[postId] || postId",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_slot",
    why: "寫了第幾位沒有提示",
    file: "src/ChatCommand.gs",
    find: "    if (plain.length === 1) {\n",
    replace: "    if (false) {\n",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_kept",
    why: "會保留的寫成會清除",
    file: "src/ChatFlow.gs",
    find: "/：(保留|不刪除)/.test(text) || ",
    replace: "",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_zero",
    why: "數目是 0 的亦列出",
    file: "src/ChatFlow.gs",
    find: " || /：(0 |無$)/.test(text)",
    replace: "",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_names",
    why: "影響清單寫英文工作表名",
    file: "src/ChatFlow.gs",
    find: "text = n[1] + text.slice(n[0].length); });",
    replace: "text = text + ''; });",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_expired",
    why: "失效的確認碼仍然列出",
    file: "src/ChatCommandState.gs",
    find: "  if (!pending || pending.code !== m[1]) return",
    replace: "  if (false) return",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_replaced",
    why: "被取代的確認碼當作有效",
    file: "src/ChatCommandState.gs",
    find: "!pending || pending.code !== m[1]",
    replace: "!pending",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_until",
    why: "沒有寫有效至幾時",
    file: "src/ChatCommandState.gs",
    find: "內，有效至 ' + Utilities.formatDate(",
    replace: "內，有效 ' + Utilities.formatDate(",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_restore",
    why: "還原不到的批次仍有〔還原〕",
    file: "src/ChatRestore.gs",
    find: "(readChatRestoreRow_(r, known).changed || []).length > 0; });",
    replace: "!!(r.before || r.added); });",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_norefresh",
    why: "結果窗要等畫面更新完才可以按",
    file: "src/ui/ScriptChatCommand.html",
    find: "    refreshInBackgroundAfterAction();\n",
    replace: "",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_close",
    why: "更新失敗後關閉不再載入",
    file: "src/ui/ScriptChatCommand.html",
    find: "if (dashboardStale_ && !backgroundRefreshing_) refreshLikeButton(); else closeModal();",
    replace: "closeModal();",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_gen",
    why: "生成後第 1、4 步仍是舊資料",
    file: "src/ui/ScriptZone1.html",
    find: "openModal('生成完成', nodes, [button('知道了', () => refreshLikeButton(), '')]);",
    replace: "openModal('生成完成', nodes, [button('知道了', () => closeModalAndRefresh(), '')]);",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hd_mailnote",
    why: "生成完成窗沒有寫結果通知",
    file: "src/ui/ScriptChatCommand.html",
    find: "          if (res.mailNote) el('modalBody')",
    replace: "          if (false) el('modalBody')",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z126_he_dirty",
    why: "欠了的季度下次沒有補上",
    file: "src/ChatStatusDoc.gs",
    find: "    if (built.skipped.length) store.setProperty(CHAT_STATUS_DIRTY_PROP, runStarted && started - runStarted > CHAT_STATUS_LATE_MS ? CHAT_STATUS_URGENT : '1');\n",
    replace: "",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_he_until",
    why: "時間上限沒有由整次執行開始計",
    file: "src/ChatStatusDoc.gs",
    find: "(runStarted || started) + CHAT_STATUS_FILL_MS",
    replace: "started + CHAT_STATUS_FILL_MS",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_he_time",
    why: "文件寫完成時間，令人以為之前的改動都包括在內",
    file: "src/ChatStatusDoc.gs",
    find: "Utilities.formatDate(new Date(started), timezone, 'yyyy-MM-dd HH:mm:ss')",
    replace: "nowTimestamp_()",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z126_he_bad",
    why: "結果沒有寫有多少項不合格",
    file: "src/ChatInbox.gs",
    find: "  if (bad && rec.note.indexOf(bad) === -1) rec.note",
    replace: "  if (false) rec.note",
    tests: ["tests/round126_hd_screen.test.js"]
  },
  {
    id: "z126_hf_hash",
    why: "一寄結果通知，整季重設的確認碼就失效",
    file: "src/ChatFlow.gs",
    find: "impact.hashLines || impact.lines, impact.secret",
    replace: "impact.lines, impact.secret",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z126_hf_result",
    why: "結果通知也計入寄出紀錄，確認碼失效",
    file: "src/ChatFlow.gs",
    find: " && String(r[C.STAGE] || '').trim() !== MAIL_STAGES.RESULT;\n  }).length;",
    replace: ";\n  }).length;",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z126_hf_sent",
    why: "真的寄出了職事表，確認碼仍然有效",
    file: "src/ChatFlow.gs",
    find: "concat(p.keptLines, ['寄出紀錄：' + sent])",
    replace: "concat(p.keptLines)",
    tests: ["tests/round125_gc_mail.test.js"]
  },
  {
    id: "z126_hf_note",
    why: "說明把整段三段式訊息都列出",
    file: "src/ChatInbox.gs",
    find: ".split('\\n現在的情況：')[0]",
    replace: "",
    tests: ["tests/round126_hb_inbox_run.test.js"]
  },
  {
    id: "z127_root",
    why: "不讀系統帳戶最外層的檔案",
    file: "src/ChatInboxSource.gs",
    find: ", \"'root' in parents and 'me' in owners\"]",
    replace: "]",
    tests: ["tests/round127_owner_root.test.js"]
  },
  {
    id: "z127_owner",
    why: "別人放在最外層的檔案亦會讀",
    file: "src/ChatInboxSource.gs",
    find: " and 'me' in owners\"",
    replace: "\"",
    tests: ["tests/round127_owner_root.test.js"]
  },
  {
    id: "z127_sort",
    why: "兩個位置的檔案沒有按時間排好",
    file: "src/ChatInboxSource.gs",
    find: "  files.sort(function (a, b) { return a.createdTime < b.createdTime ? -1 : a.createdTime > b.createdTime ? 1 : 0; });\n",
    replace: "",
    tests: ["tests/round127_owner_root.test.js"]
  },
  {
    id: "z127_page",
    why: "第二個位置只讀第一頁",
    file: "src/ChatInboxSource.gs",
    find: "      token = page.nextPageToken || null;\n",
    replace: "      token = place.indexOf(\"'root'\") === 0 ? null : page.nextPageToken || null;\n",
    tests: ["tests/round127_owner_root.test.js"]
  },
  {
    id: "z127_docnote",
    why: "現況文件未更新而沒有提示",
    file: "src/ChatInbox.gs",
    find: "hasFolder ? '這次用時較長",
    replace: "false ? '這次用時較長",
    tests: ["tests/round127_owner_root.test.js"]
  },
  {
    id: "z127_code",
    why: "現況列出確認碼，AI 可以自己填上",
    file: "src/ChatCommandState.gs",
    find: "  return first.slice(0, m.index) + '。確認碼在結果電郵",
    replace: "  return first + '。確認碼在結果電郵",
    tests: ["tests/round126_hd_screen.test.js", "tests/round127_owner_root.test.js"]
  },
  {
    id: "z128_source",
    why: "畫面沒有原文",
    file: "src/ui/ScriptChatCommand.html",
    find: "const parts = [chatRowText_(r), { source: r.sourceText }];",
    replace: "const parts = [chatRowText_(r)];",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_clip",
    why: "原文太長沒有截短",
    file: "src/ui/ScriptChatCommand.html",
    find: "(s.length > 120 ? s.slice(0, 120) + '……' : s)",
    replace: "s",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_hint",
    why: "原文寫另一個人亦沒有提示",
    file: "src/ChatHints.gs",
    find: "if (others.length > 0) return",
    replace: "if (false) return",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z129_near",
    why: "原文和名單只差一個字亦沒有提示",
    file: "src/ChatHints.gs",
    find: "return near ? '請核對：",
    replace: "return false ? '請核對：",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z129_nearone",
    why: "差兩個字亦當作差一個字",
    file: "src/ChatHints.gs",
    find: "!== name.charAt(k); }).length === 1) return part;",
    replace: "!== name.charAt(k); }).length >= 1) return part;",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z129_shared",
    why: "各季相同的資料沒有抽出來",
    file: "src/ChatStatusDoc.gs",
    find: "if (readable.length < 2) return",
    replace: "if (readable.length < 99) return",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z129_every",
    why: "只有一季有的行亦抽走",
    file: "src/ChatStatusDoc.gs",
    find: "&& all.every(function (s) { return s.lines.indexOf(line) !== -1; });",
    replace: ";",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z129_quarter",
    why: "各季自己的資料被抽走",
    file: "src/ChatStatusDoc.gs",
    find: "CHAT_STATUS_QUARTER_LABELS.indexOf(line.slice(0, cut)) === -1 && ",
    replace: "",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z129_lost",
    why: "抽走之後最上面沒有列出",
    file: "src/ChatStatusDoc.gs",
    find: "    ].concat(shared.lines.length ? [",
    replace: "    ].concat(false ? [",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z129_bad",
    why: "讀不到的季度令其他季不能合併",
    file: "src/ChatStatusDoc.gs",
    find: "ok = false;",
    replace: "ok = true;",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z129_group",
    why: "同一人的日期沒有合併",
    file: "src/ChatCommandState.gs",
    find: "      if (!by[what]) { by[what] = []; order.push(what); }\n",
    replace: "      if (true) { by[what] = []; order.push(what); }\n",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z129_year",
    why: "跨年的日期沒有寫年份",
    file: "src/ChatCommandState.gs",
    find: "d.length === 10 && d.slice(0, 5) === by[what][i - 1].slice(0, 5) ?",
    replace: "d.length === 10 ?",
    tests: ["tests/round126_hc_status_doc.test.js"]
  },
  {
    id: "z129_blank",
    why: "全部留空的崗位逐格重複",
    file: "src/ChatCommandState.gs",
    find: "const blank = here.length > 1 &&",
    replace: "const blank = false &&",
    tests: ["tests/round123_ec_chat_window.test.js"]
  },
  {
    id: "z128_own",
    why: "原文有這一行的人仍然提示",
    file: "src/ChatHints.gs",
    find: "return own.indexOf(p) !== -1; }); })) return '';",
    replace: "return false; }); })) return '';",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_partial",
    why: "只寫部分姓名仍然提示",
    file: "src/ChatHints.gs",
    find: "if (partial) return '';",
    replace: "if (false) return '';",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_samename",
    why: "同名分不清仍然提示",
    file: "src/ChatHints.gs",
    find: "if (f.people.length !== 1) return;",
    replace: "if (f.people.length === 0) return;",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_word",
    why: "英文名不用完整的字",
    file: "src/ChatHints.gs",
    find: "(?![a-z0-9])' : '()('",
    replace: "' : '()('",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_was",
    why: "「原本」的人亦當作另一個人",
    file: "src/ChatHints.gs",
    find: "return chatKey_(n) === wasKey; })) return;",
    replace: "return false; })) return;",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_gate",
    why: "未勾選亦可以執行",
    file: "src/ui/ScriptChatCommand.html",
    find: "n.run.disabled = ready === 0 || unchecked;",
    replace: "n.run.disabled = ready === 0;",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_top",
    why: "提示的行沒有排在最上",
    file: "src/ui/ScriptChatCommand.html",
    find: "list('請核對姓名', hinted.map((r) => chatRowParts_(r, plan.executed)), 'warnbox');",
    replace: "list('請核對姓名', [], 'warnbox');",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_two",
    why: "兩個字的名字錯一字沒有建議",
    file: "src/ChatCommand.gs",
    find: "if (key.length !== 2 || k.length !== 2 || same !== 1) return 0;",
    replace: "return 0;",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_given",
    why: "名相同的沒有排前",
    file: "src/ChatCommand.gs",
    find: "key[1] === k[1] ? 1.5 :",
    replace: "key[1] === k[1] ? 1 :",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_english",
    why: "英文名拼錯沒有建議",
    file: "src/ChatCommand.gs",
    find: "if (whole <= limit) return 9 - whole;",
    replace: "if (whole <= 0) return 9 - whole;",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_five",
    why: "建議多過五個",
    file: "src/ChatCommand.gs",
    find: ".slice(0, 5).map(function (x) { return x.p; });",
    replace: ".map(function (x) { return x.p; });",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_unique",
    why: "改用的名字會配到幾個人",
    file: "src/ChatHints.gs",
    find: "return resolveChatPerson_(state, n).personId === person.personId;",
    replace: "return true;",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_replace_batch",
    why: "改了另一批的行",
    file: "src/ui/ScriptChatCommand.html",
    find: "const at = heads.findIndex((h) => half(h[1]) === half(batchId));",
    replace: "const at = heads.length ? 0 : -1;",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_replace_row",
    why: "改了另一行",
    file: "src/ui/ScriptChatCommand.html",
    find: "const i = rows.findIndex((m) => Number(half(m[2])) === no);",
    replace: "const i = rows.length ? 0 : -1;",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_fixbtn",
    why: "沒有問題亦出現按鈕",
    file: "src/ui/ScriptChatCommand.html",
    find: "return plan.commandText && chatNeedsFix_(plan) ?",
    replace: "return plan.commandText ?",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_title",
    why: "執行後仍寫未執行",
    file: "src/ui/ScriptChatCommand.html",
    find: "plan.executed ? '【執行結果】' : '【核對結果】一項都未執行'",
    replace: "'【核對結果】一項都未執行'",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_command",
    why: "複製沒有原指令",
    file: "src/ui/ScriptChatCommand.html",
    find: "plan.commandText || '', '', plan.executed",
    replace: "'', '', plan.executed",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_broken",
    why: "欠頭尾沒有附全部原文",
    file: "src/ChatHints.gs",
    find: "return broken || open || keep.length === 0 ?",
    replace: "return keep.length === 0 ?",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_rowsource",
    why: "有問題的行沒有附原文",
    file: "src/ChatHints.gs",
    find: "if (problem && r.sourceText) out.push(",
    replace: "if (false) out.push(",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_code",
    why: "複製內容有確認碼",
    file: "src/ChatHints.gs",
    find: "replace(/(確認碼?(?:是)?)[^\\d\\n｜]{0,4}\\d{4}(?![-\\d])/g, '$1（已略去）')",
    replace: "replace(/XXXX/g, '')",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_batchfix",
    why: "整批不執行沒有寫明",
    file: "src/ChatCommandRun.gs",
    find: "fixLine: fix ? scrubChatFixText_(",
    replace: "fixLine: false ? scrubChatFixText_(",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_mailfirst",
    why: "電郵沒有先列提示",
    file: "src/ChatMail.gs",
    find: "(check.length ? [{ title: '請先核對姓名', lines: check }] : [])",
    replace: "[]",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_mailmoved",
    why: "已完成的行移到上面之後寫成（沒有）",
    file: "src/ChatMail.gs",
    find: "lines: orMoved(flat(notHinted(finished)), finished) }",
    replace: "lines: flat(notHinted(finished)) }",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_mailraw",
    why: "電郵問題行沒有原指令",
    file: "src/ChatMail.gs",
    find: "['　原指令：' + scrubChatFixText_(rawRows[r.no] || chatLogCommandLine_(r))]",
    replace: "[]",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_mailsource",
    why: "電郵沒有原文",
    file: "src/ChatMail.gs",
    find: "const source = r.sourceText ? ['　' + chatSourceLine_(r.sourceText)] : [];",
    replace: "const source = [];",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_mailstopped",
    why: "整批停止沒有寫明",
    file: "src/ChatMail.gs",
    find: "problems.unshift('整批沒有執行。');",
    replace: "problems.length;",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z128_notice",
    why: "整批不執行的通知沒有原指令",
    file: "src/ChatInbox.gs",
    find: "CHAT_INBOX_AGAIN_TEXT, chatRawLines_(batch));",
    replace: "CHAT_INBOX_AGAIN_TEXT);",
    tests: ["tests/round128_tolerance.test.js"]
  },
  {
    id: "z130_la_several",
    why: "原本寫兩個人仍然說不用改",
    file: "src/ChatRoster.gs",
    find: "isChatWasSeveral_(state, now, was)) {",
    replace: "false) {",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_several_word",
    why: "「甲和乙」不當作兩個人",
    file: "src/ChatRoster.gs",
    find: "return parts.length > 1 && parts.every(known);",
    replace: "return false;",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_cell_text",
    why: "一格的文字本身有頓號，被當作幾個人",
    file: "src/ChatRoster.gs",
    find: "now.some(function (x) { return isChatCellPerson_(state, x, was); }) || !resolve",
    replace: "!resolve",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_clear_named",
    why: "清除時原本寫未填而有人，說本來沒有人",
    file: "src/ChatRoster.gs",
    find: "if (r.clear && filled.length === 0) {",
    replace: "if (r.clear && (wasEmpty || filled.length === 0)) {",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_taken",
    why: "一行說已經是他，另一行把他換走，兩行都照做",
    file: "src/ChatRoster.gs",
    find: "if (r.alreadyKey && taken[r.alreadyKey])",
    replace: "if (false)",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_lift_group",
    why: "同一身分解除日期不同，第二行說不用改",
    file: "src/ChatCommand.gs",
    find: "if (first && first.from !== r.from)",
    replace: "if (false)",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_lift_pause",
    why: "同一限制解除日期不同，第二行說不用改",
    file: "src/ChatCommand.gs",
    find: "    if (other) { refuseChatTogether_",
    replace: "    if (false) { refuseChatTogether_",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_same_stop",
    why: "相同的一行失敗，這一行仍然說不用改",
    file: "src/ChatCommandRun.gs",
    find: "    stopChatSameRows_(plan);\n",
    replace: "",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_same_text",
    why: "畫面不寫另有幾項不用改",
    file: "src/ChatCommandRun.gs",
    find: "(same > 0 ? '另有 '",
    replace: "(false ? '另有 '",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_mail_same",
    why: "不用改的行混在已完成",
    file: "src/ChatMail.gs",
    find: "const good = [S.DONE, CHAT_STATUS_TEXT.ANSWER];",
    replace: "const good = [S.DONE, CHAT_STATUS_TEXT.SAME, CHAT_STATUS_TEXT.ANSWER];",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_mail_none",
    why: "全部不用改仍然寫已完成",
    file: "src/ChatMail.gs",
    find: "(finished.length > 0 ? '已完成' : '沒有改動')",
    replace: "'已完成'",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_la_mail_empty",
    why: "全部完成時執行結果寫（沒有）",
    file: "src/ChatMail.gs",
    find: "  if (open.length === 0 && missing.length === 0) problems = ['沒有需要處理的項目。'];\n  else if (open.length === 0 && rawRows) ",
    replace: "  if (false) ",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_lb_accept",
    why: "教人只寫接受調整",
    file: "src/ChatFlow.gs",
    find: "const CHAT_ACCEPT_ALL_TEXT = '「接受調整｜內容=全部」';",
    replace: "const CHAT_ACCEPT_ALL_TEXT = '「接受調整」';",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_lb_taught",
    why: "教人寫的指令沒有欄位",
    file: "src/ChatCommandParse.gs",
    find: "return String(fields[k] || '').trim(); })",
    replace: "return false; })",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_lc_ignored",
    why: "略去了內容沒有註明",
    file: "src/ChatFlow.gs",
    find: "if (r.ignored) res.reply +=",
    replace: "if (false) res.reply +=",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_lc_limit",
    why: "限制範圍的內容靜靜略去",
    file: "src/ChatFlow.gs",
    find: "if (CHAT_ADJUST_LIMIT_RE.test(plain) || ",
    replace: "if (",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_lc_fields",
    why: "指定日期、崗位靜靜略去",
    file: "src/ChatFlow.gs",
    find: "return written(k) && !whole(written(k));",
    replace: "return false;",
    tests: ["tests/round130_la_silent_skip.test.js"]
  },
  {
    id: "z130_ld_order",
    why: "先寄結果才更新現況",
    file: "src/ChatInbox.gs",
    find: "    if (open) doc = refreshChatStatusDocIfDue_(started, now);\n",
    replace: "    sendChatInboxResults_(mails.splice(0), function () { return ''; });\n    if (open) doc = refreshChatStatusDocIfDue_(started, now);\n",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z130_ld_quiet",
    why: "寄出結果令現況又要再更新",
    file: "src/ChatStatusDoc.gs",
    find: "  if (chatStatusQuiet_) return;\n",
    replace: "",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z130_ld_note_quarter",
    why: "文件不包括這一季，電郵沒有註明",
    file: "src/ChatStatusDoc.gs",
    find: "doc.updated && doc.quarters.indexOf(quarterId) !== -1",
    replace: "doc.updated",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z130_ld_note_ui",
    why: "介面執行的一批沒有註明",
    file: "src/ChatMail.gs",
    find: "const late = source ? statusNote : chatStatusUiNote_();",
    replace: "const late = statusNote;",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z130_ld_urgent",
    why: "因時間不夠未更新，仍要等十分鐘",
    file: "src/ChatStatusDoc.gs",
    find: "store.setProperty(CHAT_STATUS_DIRTY_PROP, CHAT_STATUS_URGENT); return null; }",
    replace: "store.setProperty(CHAT_STATUS_DIRTY_PROP, '1'); return null; }",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z130_ld_limit",
    why: "用時限額改回 150 秒",
    file: "src/ChatStatusDoc.gs",
    find: "const CHAT_STATUS_LIMIT_MS = 200 * 1000;",
    replace: "const CHAT_STATUS_LIMIT_MS = 150 * 1000;",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z130_ld_left",
    why: "中途停止的結果沒有補寄",
    file: "src/ChatInbox.gs",
    find: "  try { sendChatInboxLeftoversNow_(started); }",
    replace: "  try { }",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z130_ld_left_early",
    why: "仍在執行就代寄",
    file: "src/ChatInbox.gs",
    find: "x.at && started - x.at > CHAT_INBOX_UNSENT_MS",
    replace: "x.at",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z130_ld_skipped",
    why: "沒有列出的季度沒有標題",
    file: "src/ChatStatusDoc.gs",
    find: "skipped.map(function (q) {\n      return '",
    replace: "[].map(function (q) {\n      return '",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z130_ld_cut",
    why: "超過四季的靜靜漏去",
    file: "src/ChatStatusDoc.gs",
    find: "chosen.cut.length ? [",
    replace: "false ? [",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z130_ld_long_error",
    why: "錯誤訊息很長，記不下而沒有寄出",
    file: "src/ChatInbox.gs",
    find: "error: String(error || '').slice(0, 1000) }",
    replace: "error: String(error || '') }",
    tests: ["tests/round130_ld_status_before_mail.test.js"]
  },
  {
    id: "z131_ma_inbox",
    why: "鎖失效之後，自動收件和仍在執行的一批同時處理",
    file: "src/MutationLock.gs",
    find: "if (lock && otherMutationRun_()) {",
    replace: "if (false) {",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_ui",
    why: "自動收件仍在執行，介面的按鈕照樣可以改資料",
    file: "src/MutationLock.gs",
    find: "  if (other && other.auto) {\n    lock.releaseLock();\n    throw",
    replace: "  if (false) {\n    lock.releaseLock();\n    throw",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_ui_all",
    why: "一個人的動作被終止之後，其他人要等記號過期",
    file: "src/MutationLock.gs",
    find: "  if (other && other.auto) {\n    lock.releaseLock();\n    throw",
    replace: "  if (other) {\n    lock.releaseLock();\n    throw",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_max_short",
    why: "記號只有效 10 分鐘：慢的一批又被當作中斷",
    file: "src/MutationLock.gs",
    find: "const MUTATION_RUN_MAX_MS = 35 * 60 * 1000;",
    replace: "const MUTATION_RUN_MAX_MS = 10 * 60 * 1000;",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_max_long",
    why: "記號有效太久：真的停止了亦不通知",
    file: "src/MutationLock.gs",
    find: "const MUTATION_RUN_MAX_MS = 35 * 60 * 1000;",
    replace: "const MUTATION_RUN_MAX_MS = 350 * 60 * 1000;",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_clear",
    why: "做完沒有清除記號",
    file: "src/MutationLock.gs",
    find: "    clearMutationRun_();\n",
    replace: "",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_keep",
    why: "等不到而照做的動作蓋過另一次執行的記號",
    file: "src/MutationLock.gs",
    find: "  if (!other) writeMutationRun_(actionName, auto);",
    replace: "  writeMutationRun_(actionName, auto);",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_wait",
    why: "每日排程不等候仍在執行的動作",
    file: "src/MutationLock.gs",
    find: "      while (other && new Date().getTime() < until) { ",
    replace: "      while (false) { ",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_future",
    why: "時間不對的記號令系統一直不能用",
    file: "src/MutationLock.gs",
    find: "Math.abs(new Date().getTime() - Number(run.at)) < MUTATION_RUN_MAX_MS",
    replace: "new Date().getTime() - Number(run.at) < MUTATION_RUN_MAX_MS",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_broken",
    why: "看不懂的記號令動作出錯",
    file: "src/MutationLock.gs",
    find: "  try { run = JSON.parse(text); } catch (err) { log_('WARN', '看不懂正在執行的記號，當作沒有：' + err.message); }",
    replace: "  run = JSON.parse(text);",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_read_fail",
    why: "讀不到記號，自動收件照樣處理",
    file: "src/MutationLock.gs",
    find: "    if (lock) lock.releaseLock();\n    lock = null;\n",
    replace: "",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_hwcas",
    why: "自動收件仍在執行，出席系統同步照樣寫入",
    file: "src/WebAppHwcas.gs",
    find: "if (other && other.auto) { lock.releaseLock(); return",
    replace: "if (false) { lock.releaseLock(); return",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_held",
    why: "正在執行的檔案被通知「等了超過 30 分鐘仍未執行」",
    file: "src/ChatInbox.gs",
    find: "const running = readChatInboxLog_().filter(isChatInboxRowOpen_).map(function (r) { return r.fileId; });",
    replace: "const running = [];",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_active",
    why: "兩次檢查交錯，抹去「有一批未完成」",
    file: "src/ChatInbox.gs",
    find: "    if (!processed) state.active = readChatInboxState_().active;\n",
    replace: "",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_ma_claim",
    why: "補寄過的結果再寄一次",
    file: "src/ChatInbox.gs",
    find: "if (store.getProperty(key) === null) {",
    replace: "if (false) {",
    tests: ["tests/round131_ma_slow_run.test.js"]
  },
  {
    id: "z131_mb_save",
    why: "儲存而沒有改動，算作已執行",
    file: "src/ChatFlow.gs",
    find: "  if (!r.versionCreated) return { ok: true, same: true,",
    replace: "  if (!r.versionCreated) return { ok: true,",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mb_accept",
    why: "接受調整而沒有不同，算作已執行",
    file: "src/ChatFlow.gs",
    find: "  if (r.nothingToDo) return { ok: true, same: true,",
    replace: "  if (r.nothingToDo) return { ok: true,",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mb_failed",
    why: "儲存失敗寫成不用改",
    file: "src/ChatFlow.gs",
    find: "r.done = !res.ok ? CHAT_LOG_STATUS.FAILED : (res.same",
    replace: "r.done = res.same === undefined && !res.ok ? CHAT_STATUS_TEXT.SAME : (res.same",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mb_count",
    why: "訊息沒有算執行時才知道的「不用改」",
    file: "src/ChatCommandRun.gs",
    find: "return r.done === CHAT_STATUS_TEXT.SAME || (r.status",
    replace: "return (r.status",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mb_zero",
    why: "一項都沒有執行，仍寫「已執行 0 項」",
    file: "src/ChatCommandRun.gs",
    find: "    if (!failed && done === 0 && partial === 0 && same > 0) return",
    replace: "    if (false) return",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mb_follow",
    why: "前一行不用改，後一行變成未執行",
    file: "src/ChatCommandRun.gs",
    find: "x.done === CHAT_LOG_STATUS.DONE || x.done === CHAT_STATUS_TEXT.SAME) return;",
    replace: "x.done === CHAT_LOG_STATUS.DONE) return;",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mb_color",
    why: "「不用改」用警告的顏色",
    file: "src/ui/ScriptChatCommand.html",
    find: "t === '已執行' || t === '不用改' ? '' : 'warnbox'",
    replace: "t === '已執行' ? '' : 'warnbox'",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mc_version",
    why: "排不到人的格沒有寫明是哪一版",
    file: "src/ChatCommandState.gs",
    find: "(save.hasWork ? '（已儲存的第 ' + state.versionNo + ' 版）' : '')",
    replace: "''",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mc_blank",
    why: "沒有列出未儲存的改動之中未有人的格",
    file: "src/ChatCommandState.gs",
    find: "    if (save.hasWork) out.push.apply(out, listChatUnsavedBlankLines_(state));\n",
    replace: "",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mc_blank_none",
    why: "沒有空格時不寫",
    file: "src/ChatCommandState.gs",
    find: "    return blanks.length === 0 ? [title + '沒有']",
    replace: "    return blanks.length === 0 ? []",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mc_blank_error",
    why: "查不到時當作沒有",
    file: "src/ChatCommandState.gs",
    find: "    return [title + '暫時查不到'];",
    replace: "    return [title + '沒有'];",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mc_next_check",
    why: "剛檢查過，下一步仍叫人檢查",
    file: "src/ChatMail.gs",
    find: "  if (!last) return '職事表有未儲存的改動",
    replace: "  if (true) return '職事表有未儲存的改動",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mc_next_adjust",
    why: "剛調整過，下一步沒有教接受或放棄",
    file: "src/ChatMail.gs",
    find: "  } else if (chatAdjustedNextStep_(finished)) {",
    replace: "  } else if (false) {",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mc_next_clear",
    why: "檢查沒有問題，下一步仍叫人調整",
    file: "src/ChatMail.gs",
    find: "  if (last.action === A.ADJUST || last.reply.indexOf(CHAT_CHECK_CLEAR_TEXT) !== -1)",
    replace: "  if (false)",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mc_next_save",
    why: "儲存不合格，下一步直接叫人儲存",
    file: "src/ChatMail.gs",
    find: "  if (open.some(function (r) { return r.action === A.SAVE; }))",
    replace: "  if (false)",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mc_ui_none",
    why: "介面執行的一批寫「（沒有）」",
    file: "src/ChatMail.gs",
    find: "  if (open.length === 0 && missing.length === 0) problems",
    replace: "  if (rawRows && open.length === 0 && missing.length === 0) problems",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z131_mc_missing",
    why: "仍然欠資料，卻寫沒有需要處理的項目",
    file: "src/ChatMail.gs",
    find: "  else if (open.length === 0 && rawRows) problems = ['這一批指令沒有需要處理的項目，但這一季仍然欠以下資料：'];",
    replace: "  else if (open.length === 0 && rawRows) problems = ['沒有需要處理的項目。'];",
    tests: ["tests/round131_mb_mail_wording.test.js"]
  },
  {
    id: "z132_na_gate",
    why: "未確定的改動照樣執行",
    file: "src/ChatInbox.gs",
    find: "  if (unasked) {\n",
    replace: "  if (false) {\n",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_na_said_kept",
    why: "他的回覆混在操作者之內",
    file: "src/ChatCommandParse.gs",
    find: "    said = m[2].trim();\n    return false;",
    replace: "    said = m[2].trim();\n    return true;",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_na_correction",
    why: "更正當作確定",
    file: "src/ChatCommandParse.gs",
    find: "  return left.replace(CHAT_AGREE_FILLER_RE, '') === '';",
    replace: "  return true;",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_na_question",
    why: "疑問當作確定",
    file: "src/ChatCommandParse.gs",
    find: ".replace(/[?？]/g, '嗎')",
    replace: "",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_na_any_reply",
    why: "有寫回覆就當作確定",
    file: "src/ChatCommandParse.gs",
    find: "n === 0 || isChatAgreement_(batch.said)",
    replace: "n === 0 || batch.said",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_na_query",
    why: "只有查詢亦要先確定",
    file: "src/ChatCommandParse.gs",
    find: "  if (n === 0 || isChat",
    replace: "  if (isChat",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_na_list",
    why: "漏了改職事表",
    file: "src/ChatCommandParse.gs",
    find: "'PREASSIGN', 'CHOIR', 'COMBINED', 'WEIGHT', 'EDIT']",
    replace: "'PREASSIGN', 'CHOIR', 'COMBINED', 'WEIGHT']",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_na_twin",
    why: "確定之後再交，當作重複檔案",
    file: "src/ChatInboxSource.gs",
    find: ".concat(chatAskFirstProblem_(b) ? ['未確定'] : [])",
    replace: "",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_na_twin_words",
    why: "換了說法再交，會做第二次",
    file: "src/ChatInboxSource.gs",
    find: "chatAskFirstProblem_(b) ? ['未確定'] : []",
    replace: "[b.said]",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_na_cancel",
    why: "單單取消當作確定",
    file: "src/ChatCommandParse.gs",
    find: "if (/確定|確認/.test(t)) left",
    replace: "if (true) left",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_nb_howto",
    why: "現況文件沒有提醒",
    file: "src/ChatStatusDoc.gs",
    find: "      '【' + CHAT_STATUS_HOWTO_TITLE + '】\\n' + CHAT_STATUS_HOWTO_LINES.join('\\n'),\n",
    replace: "",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_nc_which",
    why: "只寫有幾項未處理，不寫是哪幾項",
    file: "src/ChatCommandRun.gs",
    find: "未處理：' + describeChatUnresolved_(plan.unresolved) + '。'",
    replace: "未處理。'",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z132_nc_more",
    why: "多過十項時不寫另有幾項",
    file: "src/ChatCommandRun.gs",
    find: "(rows.length > listed.length ? '；另有 '",
    replace: "(false ? '；另有 '",
    tests: ["tests/round132_na_ask_first.test.js"]
  },
  {
    id: "z133_oa_open",
    why: "失去「#」的開始一行讀不到",
    file: "src/ChatCommandParse.gs",
    find: "parts[2]))) return 'open';",
    replace: "parts[2]))) return '';",
    tests: ["tests/round133_oa_loose_file.test.js"]
  },
  {
    id: "z133_oa_end",
    why: "失去「#」的結尾一行讀不到",
    file: "src/ChatCommandParse.gs",
    find: "test(head) ? 'end' : '';",
    replace: "test(head) ? '' : '';",
    tests: ["tests/round133_oa_loose_file.test.js"]
  },
  {
    id: "z133_oa_quarter",
    why: "沒有季度亦當作一批",
    file: "src/ChatCommandParse.gs",
    find: " && CHAT_LOOSE_QUARTER_RE.test(normalizeIdInput_(parts[2]))",
    replace: "",
    tests: ["tests/round133_oa_loose_file.test.js"]
  },
  {
    id: "z133_oa_batch",
    why: "沒有批次編號亦當作一批",
    file: "src/ChatCommandParse.gs",
    find: "  if (!CHAT_LOOSE_BATCH_RE.test(normalizeIdInput_(parts[1]))) return '';\n",
    replace: "",
    tests: ["tests/round133_oa_loose_file.test.js"]
  },
  {
    id: "z133_oa_one_line",
    why: "擠在一行就讀不到",
    file: "src/ChatCommandParse.gs",
    find: ".replace(CHAT_LOOSE_MARK_SPLIT_RE, '\\n')",
    replace: "",
    tests: ["tests/round133_oa_loose_file.test.js"]
  },
  {
    id: "z133_ob_early",
    why: "寫法不對亦要等 30 分鐘",
    file: "src/ChatInbox.gs",
    find: " && !(f.broken && age > CHAT_INBOX_BROKEN_MS)",
    replace: "",
    tests: ["tests/round133_oa_loose_file.test.js"]
  },
  {
    id: "z133_ob_writing",
    why: "仍在寫入就當作寫法不對",
    file: "src/ChatInbox.gs",
    find: "!(f.broken && age > CHAT_INBOX_BROKEN_MS)",
    replace: "!f.broken",
    tests: ["tests/round133_oa_loose_file.test.js"]
  },
  {
    id: "z133_ob_text",
    why: "通知不寫檔案內容",
    file: "src/ChatInbox.gs",
    find: "file.broken ? ['檔案的內容：' + file.broken.slice(0, 200)] : ",
    replace: "",
    tests: ["tests/round133_oa_loose_file.test.js"]
  },
  {
    id: "z133_oc_said",
    why: "現況文件的寫法漏了用戶的回覆",
    file: "src/ChatStatusDoc.gs",
    find: "操作者=同工｜' + CHAT_REPLY_KEY + '=」",
    replace: "操作者=同工」",
    tests: ["tests/round133_oa_loose_file.test.js"]
  }
];

/**
 * 第六十二輪批次 A2 組：**比對之前先把 CRLF 正規化成 LF。**
 *
 * ⚠️ 呢個 repo 係 `core.autocrlf=true` 而且（第六十二輪之前）冇
 * `.gitattributes`，所以任何一次 `git checkout` 都會令工作區嘅檔案
 * 變成 CRLF。而突變表入面有一批**跨行**嘅 `find`，佢哋寫嘅係 `\n`。
 *
 * 實測（第六十一輪）：`git checkout -- src/Mailer.gs` 之後，
 * `sendlog-no-block` 報「喺 src/Mailer.gs 搵到 0 次 find（要求剛好 1 次）」
 * ——程式一個字都冇改過，而推送閘紅咗。
 *
 * ⚠️ **只喺比對同突變嗰陣正規化，還原一律寫返原文。**
 * 正規化寫入檔案就變成「一個檢查工具順手改咗你成個 repo 嘅行尾」。
 *
 * @param {string} text 原文
 * @returns {string} LF 版本
 */
function normalizeEol_(text) {
  return String(text).replace(/\r\n/g, '\n');
}

/* ───────── 第一百二十二輪批次 DC 組：選擇要執行的項目、開始之前的核對 ───────── */

/**
 * 按命令列參數選擇要執行的項目：id 含有任何一個參數的文字。沒有參數 ⇒ 全部。
 * 環境變數 VERIFY_RED_ONLY（逗號分隔的 id 前綴）照舊可用。
 * @param {Object[]} all 註冊表
 * @param {string[]} args 命令列參數
 * @param {string} envOnly 環境變數
 * @returns {Object[]}
 */
function selectMutations_(all, args, envOnly) {
  const words = args.map(function (s) { return s.trim(); }).filter(Boolean);
  const prefixes = String(envOnly || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  return all.filter(function (m) {
    return (words.length === 0 || words.some(function (w) { return m.id.indexOf(w) !== -1; }))
      && (prefixes.length === 0 || prefixes.some(function (p) { return m.id.indexOf(p) === 0; }));
  });
}

/** src/ 未 commit 的改動（包括新檔案），每項一行。查不到 ⇒ 拋錯。 */
function listDirtySrc_() {
  return execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '--untracked-files=all', '--', 'src'],
    { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\n').filter(Boolean);
}

/** 未開始就停止：寫明原因，不改動任何檔案。 */
function refuseToStart_(lines) {
  console.log('⛔ 沒有開始，任何檔案都沒有改動。\n' + lines.join('\n'));
  process.exit(2);
}

const OPTIONS = process.argv.slice(2).filter(function (s) { return s.indexOf('--') === 0; });
const ARGS = process.argv.slice(2).filter(function (s) { return s.indexOf('--') !== 0; });
const LIST_ONLY = OPTIONS.indexOf('--list') !== -1;
const TEST_TIMEOUT_MS = Number(process.env.VERIFY_RED_TEST_TIMEOUT_MS) > 0 ? Number(process.env.VERIFY_RED_TEST_TIMEOUT_MS) : 10 * 60 * 1000;
if (OPTIONS.some(function (s) { return s !== '--list'; })) {
  refuseToStart_(['不認得選項「' + OPTIONS.join('」「') + '」，只有 --list。']);
}
const SELECTED = selectMutations_(MUTATIONS, ARGS, process.env.VERIFY_RED_ONLY);
const PARTIAL = SELECTED.length !== MUTATIONS.length;
if (SELECTED.length === 0) {
  refuseToStart_(['找不到 id 含有「' + (ARGS.join('」「') || process.env.VERIFY_RED_ONLY) + '」的項目。',
    '請核對 tools/verify-red.js 註冊表的 id；不加參數就會執行全套（' + MUTATIONS.length + ' 條）。']);
}
if (LIST_ONLY) {
  console.log(SELECTED.map(function (m) { return m.id; }).join('\n'));
  process.exit(0);
}
let dirtySrc = [];
try {
  dirtySrc = listDirtySrc_();
} catch (err) {
  refuseToStart_(['未能用 git 核對 src/ 有沒有未 commit 的改動：' + String(err.message).split('\n')[0]]);
}
if (dirtySrc.length > 0) {
  refuseToStart_(['src/ 有未 commit 的改動。這個工具會暫時改寫 src/，請先 commit（或者還原）再執行：']
    .concat(dirtySrc.map(function (l) { return '  ' + l; }))
    .concat(['如果上一次執行時被強行結束，這些改動可能是工具留下的，請先用 git diff 核對。']));
}

// 開跑之前先記低每個會被改嘅檔案——收工用嚟核對有冇還原乾淨。
//
// ⚠️ 記嘅係**原文**（連原本嘅行尾），因為還原要一個字都唔差。
const ORIGINALS = {};
SELECTED.forEach(function (m) {
  if (!ORIGINALS[m.file]) ORIGINALS[m.file] = fs.readFileSync(path.join(ROOT, m.file), 'utf8');
});

let fail = 0;

/**
 * 第六十二輪批次 A1 組：還原失敗嘅現場。
 *
 * `null` ＝ 未出過事。
 */
let restoreFailure = null;

/* ═════════════════════════════════════════════════════════════════════
 * ⚠️⚠️ 第六十二輪批次 A1 組：**收尾檢查要無論點死都跑到。**
 * ═════════════════════════════════════════════════════════════════════
 *
 * 現場（第六十一輪實測，兩次）：
 *
 *   node:fs:2430
 *   Error: UNKNOWN: unknown error, open
 *     'C:\HWC\SynologyDrive\Roster\claudecode\src\Mailer.gs'
 *       at Object.writeFileSync (node:fs:2430:20)
 *       at C:\...\tools\verify-red.js:3638:8
 *
 * 嗰一下係**還原**嗰個寫入拋錯（Synology 同步鎖住咗個檔）。
 * 程式就噉死咗，`src/Mailer.gs` 留住突變版本——
 * 而下面嗰道「src/ 冇殘留」自我檢查**排喺最尾，根本跑唔到**。
 *
 * ⚠️ 即係「最需要佢嗰陣佢唔喺度」。
 *
 * 所以改成掛喺 `process.on('exit')`：正常收工、拋錯死、
 * `process.exit()` 都一樣會行一次。實測過喺 `exit` 事件入面
 * 設 `process.exitCode` 係生效嘅。
 */
let finalCheckDone = false;

function finalResidueCheck_() {
  if (finalCheckDone) return;
  finalCheckDone = true;

  console.log('\n=== C 組：工具本身唔可以留低任何改動 ===');

  let dirty = [];
  try {
    dirty = Object.keys(ORIGINALS).filter(function (rel) {
      return fs.readFileSync(path.join(ROOT, rel), 'utf8') !== ORIGINALS[rel];
    });
  } catch (err) {
    dirty = Object.keys(ORIGINALS);
    console.log('（連核對都讀唔到檔案：' + err.message + '——當成全部有嫌疑）');
  }

  if (!restoreFailure && dirty.length === 0) {
    console.log('RED OK  src/ 冇殘留任何 verify-red 改動');
    return;
  }

  // ⚠️ 呢一段要**極顯眼**。一個被改壞嘅 src/ commit 咗上去，
  // 係呢個工具可以造成嘅最大傷害。
  process.exitCode = 1;
  const bar = '━'.repeat(66);
  console.log('\n' + bar);
  console.log('⛔⛔ 停手：src/ 可能仲留住 verify-red 改壞咗嘅內容');
  console.log(bar);
  if (restoreFailure) {
    console.log('還原失敗嘅檔案：' + restoreFailure.file);
    console.log('原本嘅錯誤：' + restoreFailure.message);
    console.log('（出事嗰條突變：' + restoreFailure.mutationId + '）');
  }
  if (dirty.length > 0) {
    console.log('同開跑之前唔一樣嘅檔案：');
    dirty.forEach(function (rel) { console.log('  ・' + rel); });
  }
  console.log('');
  console.log('點樣救——逐個檔案跑：');
  (dirty.length > 0 ? dirty
    : [restoreFailure ? restoreFailure.file : '<檔案>']).forEach(function (rel) {
    console.log('  git checkout -- ' + rel);
  });
  console.log('');
  console.log('⚠️ 救返之後先再 commit。呢一刻嘅 src/ **唔可以** commit。');
  console.log(bar);
}

// ⚠️ 一定要喺呢度掛，唔可以等到最尾——中間拋錯就登記唔到。
process.on('exit', finalResidueCheck_);
function report(ok, label, extra) {
  if (!ok) fail++;
  console.log(`${ok ? 'RED OK' : 'FAIL  '}  ${label}`);
  if (!ok && extra) console.log('          ' + String(extra).split('\n').slice(0, 6).join('\n          '));
}

/**
 * 執行一個測試檔。第一百二十二輪批次 DC 組：改為非同步——等候測試期間才收得到 Ctrl+C。
 * 到時限就連子程式一併停止，並標明 timedOut（不可以當作變紅）。
 * @param {string} rel 測試檔
 * @returns {Promise<{passed: boolean, timedOut: boolean, output: string}>}
 */
function runTest(rel) {
  return new Promise(function (resolve) {
    let timer = null;
    let timedOut = false;
    const done = function (err, stdout, stderr) {
      clearTimeout(timer);
      current.child = null;
      resolve({ passed: !err, timedOut: timedOut, output: err ? String(stdout || '') + String(stderr || '') : '' });
    };
    const child = execFile(process.execPath, [rel], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 }, done);
    current.child = child;
    timer = setTimeout(function () {
      timedOut = true;
      killTree(child.pid);
      // 停止不到的話，輸出可能一直不關閉；最多再等 10 秒，不可以永遠等候
      timer = setTimeout(function () { done(new Error('timeout'), '', ''); }, 10000);
    }, TEST_TIMEOUT_MS);
  });
}

/** 現時改壞了、未還原的檔案（abs、raw），以及正在執行的測試。 */
const current = { abs: '', raw: '', child: null };

/**
 * 第一百二十二輪批次 DC 組：中途中斷 ⇒ 先還原檔案，再停止。收尾核對由 exit 鈎執行。
 * @param {string} signal 收到的訊號
 * @returns {void}
 */
function onInterrupt_(signal) {
  if (current.abs) {
    try {
      fs.writeFileSync(current.abs, current.raw);
      current.abs = '';
    } catch (err) {
      restoreFailure = { file: path.relative(ROOT, current.abs).split(path.sep).join('/'), mutationId: '（中斷時）', message: err.message };
    }
  }
  if (current.child) killTree(current.child.pid);
  console.log('\n⛔ 中途中斷（' + signal + '），已停止。' + (restoreFailure ? '' : '檔案已經還原。') + '這一次的結果不可以當作通過。');
  process.exit(130);
}
['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'].forEach(function (signal) {
  process.on(signal, function () { onInterrupt_(signal); });
});

console.log('=== C 組：逐條防線特登整壞，要求佢變紅 ===\n');

// ⚠️ 用 `for` 唔用 `forEach`——還原失敗嗰陣要**即刻停低成支工具**，
// 而 `forEach` 停唔到。繼續跑落去嘅話，下一條突變會喺一個
// 已經改壞咗嘅檔案上面再改一次，越搞越亂。
async function runAll_() {
for (let mi = 0; mi < SELECTED.length; mi++) {
  if (restoreFailure) break;
  const m = SELECTED[mi];
  const abs = path.join(ROOT, m.file);

  // ⚠️ `raw` 係還原用（一個字都唔差）；`before` 係比對同突變用
  //（CRLF 正規化過）。兩者唔可以掉亂：
  //   ・用 `before` 還原　⇒ 一個檢查工具順手改咗你成個 repo 嘅行尾
  //   ・用 `raw` 比對　　⇒ 跨行嘅 `find` 喺 CRLF 檔案上面永遠搵唔到
  const raw = fs.readFileSync(abs, 'utf8');
  const before = normalizeEol_(raw);

  // ⚠️ 先落一個本地變數再用。直接喺樣板字串入面寫「物件點 id」
  //  會被敏感資料掃描當成一個網域而擋住 commit（id 係真嘅頂層網域）。
  const mutationId = m.id;
  const hits = before.split(m.find).length - 1;
  if (hits !== 1) {
    report(false, `[${mutationId}] ${m.why}`,
      `喺 ${m.file} 搵到 ${hits} 次 \`find\`（要求剛好 1 次）。\n`
      + '程式碼改過就要同步更新 tools/verify-red.js 嘅註冊表——'
      + '唔可以由得佢靜靜略過。');
    continue;
  }

  let mutated = false;
  try {
    current.raw = raw;
    current.abs = abs;
    fs.writeFileSync(abs, before.split(m.find).join(m.replace));
    mutated = true;
    const results = [];
    for (let ti = 0; ti < m.tests.length; ti++) results.push({ t: m.tests[ti], r: await runTest(m.tests[ti]) });
    const stillGreen = results.filter(function (x) { return x.r.passed; });
    const timedOut = results.filter(function (x) { return x.r.timedOut; });
    report(stillGreen.length === 0 && timedOut.length === 0, `[${mutationId}] ${m.why}`,
      timedOut.length > 0
        ? '超時：以下測試超過 ' + (TEST_TIMEOUT_MS / 1000) + ' 秒仍未完成，已停止。超時不當作變紅，要查明原因：\n  '
          + timedOut.map(function (x) { return x.t; }).join('\n  ')
        : stillGreen.length > 0
        ? '整壞咗之後呢啲測試**仍然綠燈**：\n  '
          + stillGreen.map(function (x) { return x.t; }).join('\n  ')
          + '\n⇒ 呢條防線根本冇踩到嗰段程式，佢嘅綠燈冇意義。'
        : '');
  } finally {
    // ⚠️⚠️ 第六十二輪批次 A1 組：**還原嗰個寫入會失敗。**
    //
    // 實測撞過兩次：`UNKNOWN: unknown error, open …src\Mailer.gs`
    //（Synology 同步鎖住個檔）。舊寫法冇包 try／catch，所以拋錯
    // 直接殺死成支工具，而個檔案就噉留住突變版本。
    if (mutated) {
      try {
        fs.writeFileSync(abs, raw);
        current.abs = '';
      } catch (err) {
        restoreFailure = {
          file: m.file, mutationId: mutationId, message: err.message
        };
        fail++;
        console.log('FAIL    [' + mutationId + '] 還原唔到 ' + m.file
          + '：' + err.message);
      }
    }
  }
}

// ── 結論同退出碼 ────────────────────────────────────────────────
//
// ⚠️ 第四十四輪批次發現：呢個工具本來**冇呢一段**——即係唔論幾多條防線
// 塌咗、幾多條註冊過期，佢都係 exit 0。而佢係推送閘嘅一部分，所以
//「跑咗 verify-red」一直只等於「有人肉眼睇過個輸出」。
//
// 呢個正正就係呢個專案由第一輪殺到而家嗰種錯：**靜靜失敗**。
// 一個永遠回 0 嘅檢查工具，比冇呢個工具更差——因為佢令人以為檢查過。
// ⚠️ 用 `process.exitCode` 唔用 `process.exit()`——
// `process.exit()` 會即刻走，而我哋要畀上面嗰個 `exit` 鈎
// 行完最後嗰道「src/ 有冇殘留」檢查先。
if (restoreFailure) {
  console.log('\n⛔ 因為還原失敗，已經停低，冇跑晒 ' + MUTATIONS.length + ' 條突變。');
} else {
  console.log('\n' + (fail === 0
    ? (PARTIAL
      ? ('指定的 ' + SELECTED.length + ' 條 RED OK（全套共 ' + MUTATIONS.length + ' 條；推送之前仍然要執行全套）')
      : ('ALL RED OK（' + MUTATIONS.length + ' 條突變）'))
    : (fail + ' 條唔合格——唔可以 commit')));
}
process.exitCode = fail === 0 ? 0 : 1;
}

if (PARTIAL) console.log('只執行 ' + SELECTED.length + ' 條（全套共 ' + MUTATIONS.length + ' 條）\n');
runAll_();


