/**
 * 第四十三輪批次 A 組：**同一時間只可以有一個會改動資料的動作在跑。**
 *
 * ═════════════════════════════════════════════════════════════════════
 * 現場（Ivan 原話）
 * ═════════════════════════════════════════════════════════════════════
 *
 * > 我改了幾樣東西……然後撳「儲存我的修改」。等了一陣，畫面**好像重新
 * > 整理了**，我可以自由撳任何一粒掣。但再等三十幾秒，它**突然彈出**
 * > 「已儲存什麼」通知我儲存好了。這個等待空隙很容易令我誤撳其他掣，
 * > 或者再撳一次儲存。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 為什麼畫面鎖住還不夠
 * ─────────────────────────────────────────────────────────────────────
 *
 * 畫面那一層（`setBusy()` ＋ `is-busy`）是第一道防線，但它**只是一道
 * 方便的閘**：重新整理一次瀏覽器、開多一個分頁、或者網絡慢到他以為
 * 撳不到而狂撳，都可以繞過去。
 *
 * 而繞過去的後果不是「多做一次」——是**兩個請求同時在改同一批資料**：
 *
 *   ・兩邊各自 `findLatestVersionNo_()` 讀到同一個 v，
 *     然後各自建立 `Roster_..._v(N+1)` ⇒ 第二個 `insertSheet()` 撞名失敗，
 *     而第一個已經寫了一半 `RosterAssignments`
 *   ・或者兩個版本都建立成功，而 `RosterVersions` 有兩行 v(N+1)
 *
 * 兩種都要人手善後，而幹事完全不知道發生過什麼事。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 做法：文件層的鎖，**拿不到就立刻拒絕**
 * ─────────────────────────────────────────────────────────────────────
 *
 * ⚠️ `tryLock(0)`——**不等**。
 *
 * 等（例如 `waitLock(30000)`）看起來比較「友善」，但實際後果更差：
 * 第二個請求會排隊排三十秒，然後在第一個做完之後**照樣執行一次**
 * ——即是他撳兩次就真的做兩次。而他撳第二次的原因，正正是他以為
 * 第一次沒有反應。
 *
 * 立刻拒絕 ＋ 一句講得明白的訊息，才是他真正需要的東西。
 *
 * ⚠️ 用 `getDocumentLock()` 而不是 `getScriptLock()`：這個系統一份試算表
 * 就是一套資料，鎖的範圍應該是那一份文件。`PdfFolders.gs` 那一個用
 * `getScriptLock()` 是另一件事（它保護的是「建資料夾」這個全域動作）。
 */

/** 拿不到鎖的時候等多久（毫秒）。**0 ＝ 不等**，理由見檔頭。 */
const MUTATION_LOCK_WAIT_MS = 0;

/**
 * 現在正在跑的那個動作叫什麼名（同一次執行之內有效）。
 *
 * ⚠️ 這個**不是**跨請求的狀態——Apps Script 每個請求各自一個
 * JavaScript 環境，所以它只用來擋「同一次執行入面互相叫」那種情況
 *（例如 `apiSaveAndConfirmExecute()` 入面又叫 `applyRequests_()`，
 * 而後者將來如果也包了鎖，就會自己鎖死自己）。
 */
let mutationLockDepth_ = 0;

/**
 * 包住一個會改動資料的動作。**拿不到鎖就拋一個三段式訊息。**
 *
 * @param {string} actionName 動作的人話名稱（會出現在訊息裡面）
 * @param {Function} fn 要跑的東西
 * @returns {*} `fn()` 的回傳值
 */
function withMutationLock_(actionName, fn) {
  // 已經喺鎖入面（同一次執行）⇒ 直接行，唔好自己鎖死自己。
  if (mutationLockDepth_ > 0) {
    mutationLockDepth_++;
    try {
      return fn();
    } finally {
      mutationLockDepth_--;
    }
  }

  const lock = LockService.getDocumentLock();
  let got = false;
  try {
    got = lock.tryLock(MUTATION_LOCK_WAIT_MS);
  } catch (err) {
    // ⚠️ 拿鎖本身出錯**不可以當成拿到了**。
    // 當成拿到就等於整個機制沒有生效，而畫面會一切正常。
    throw new Error(buildThreePartMessage_(
      '系統拿不到「同一時間只做一件事」那一把鎖（' + err.message + '）。',
      '「' + actionName + '」沒有開始，甚麼都沒有改動。',
      ['等十秒再按一次', '一直不行的話，把這一段訊息複製給開發者']));
  }

  if (!got) {
    // 第九十五輪批次 VB 組：拿着鎖的是打開幹事介面時的出席系統同步 ⇒ 只改這一種情況的字眼
    if (typeof isHwcasSyncRunning_ === 'function' && isHwcasSyncRunning_()) {
      throw new Error(HWCAS_SYNC_BUSY_TEXT);
    }
    throw new Error(buildThreePartMessage_(
      '另一個動作仍在進行，所以「' + actionName + '」沒有開始。',
      '甚麼都沒有改動。上一個動作仍在進行，它會自行完成。',
      ['等上一個動作完成（畫面中央的提示牌消失）再按',
        '如果你剛才按過兩次，那是正常的——系統只會做一次',
        '等超過兩分鐘都沒有反應，按「重新整理」看看那一個動作有沒有做完']));
  }

  return runInsideMutationLock_(lock, actionName, fn);
}

/** 已經拿到鎖：執行，寫好之後放鎖。 */
function runInsideMutationLock_(lock, actionName, fn) {
  mutationLockDepth_++;
  try {
    return fn();
  } finally {
    mutationLockDepth_--;
    // 第一百二十六輪批次 HC 組：「職事表現況」文件要更新（由下一次定時檢查去做）
    try { if (typeof markChatStatusDirty_ === 'function') markChatStatusDirty_(); } catch (err) { log_('WARN', '記不到要更新現況文件：' + err.message); }
    // 第一百一十九輪批次 AD 組：放鎖之前一定要寫到試算表。Apps Script 的寫入會先留在緩衝，
    // 放了鎖才寫出的話，下一個動作讀到的最後一行仍是舊的，鎖就沒有作用。
    try { SpreadsheetApp.flush(); } catch (err) { log_('WARN', 'withMutationLock_ 寫出緩衝失敗（' + actionName + '）：' + err.message); }
    try {
      lock.releaseLock();
    } catch (err) {
      // 放鎖失敗唔可以蓋過原本嘅結果（或者原本嗰個錯）。
      // Apps Script 執行完會自動放，所以呢度只寫 log。
      log_('WARN', 'withMutationLock_ 放鎖失敗（' + actionName + '）：' + err.message);
    }
  }
}

/**
 * 第一百二十六輪批次 HB 組：自動收件用——拿不到鎖就不做，由下一次檢查再試（不拋錯）。
 * @param {string} actionName 動作名稱
 * @param {Function} fn
 * @returns {{locked: boolean, value: *}} locked＝false ⇒ 甚麼都沒有做
 */
function withMutationLockIfFree_(actionName, fn) {
  let lock = null;
  try {
    const l = LockService.getDocumentLock();
    if (l.tryLock(MUTATION_LOCK_WAIT_MS)) lock = l;
  } catch (err) {
    log_('WARN', actionName + '：拿不到鎖（' + err.message + '）');
  }
  return lock ? { locked: true, value: runInsideMutationLock_(lock, actionName, fn) } : { locked: false, value: null };
}

/** 每日自動排程檢查最多等多久（毫秒）。 */
const AUTOMATION_LOCK_WAIT_MS = 60000;

/**
 * 第一百一十九輪批次 AD 組：沒有人在畫面前的動作（每日自動排程）用——等一段時間拿鎖，等不到就照做並記錄。
 *
 * 不可以像 `withMutationLock_()` 那樣拒絕：沒有人會再按一次，拒絕就等於那一日的生成、提醒全部沒有做。
 * 等不到的機會很低（有人同時在做一個超過一分鐘的動作），那時的情況和加鎖之前一樣。
 * @param {string} actionName 動作名稱
 * @param {number} waitMs 最多等多久
 * @param {Function} fn
 * @returns {*}
 */
function withMutationLockOrContinue_(actionName, waitMs, fn) {
  if (mutationLockDepth_ > 0) return withMutationLock_(actionName, fn);
  let lock = null;
  try {
    const l = LockService.getDocumentLock();
    if (l.tryLock(waitMs)) lock = l;
  } catch (err) {
    log_('WARN', actionName + '：拿不到鎖（' + err.message + '）');
  }
  if (lock) return runInsideMutationLock_(lock, actionName, fn);
  log_('WARN', actionName + '：等了 ' + Math.round(waitMs / 1000) + ' 秒仍有另一個動作在進行，照樣執行');
  return fn();
}
