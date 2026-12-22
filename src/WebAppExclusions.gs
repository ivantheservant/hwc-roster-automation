/**
 * 第二十七輪批次階段 D：區三畫面八——暫時不做某崗位。
 *
 * 對應 `docs/幹事介面規格.md` 第 4.5 節。表：`PersonPostExclusions`。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 同「崗位資格」嘅分別（呢一句要出現喺畫面上）
 * ─────────────────────────────────────────────────────────────────────
 *
 *   崗位資格 ＝ 這個人從來沒做過這個崗位。
 *   暫時不做 ＝ 這個人做得到，但這一段時間不排他。
 *
 * 兩件事一定要分得開。混埋一齊嘅後果：幹事想「呢半年唔好排佢做主席」，
 * 就去取消佢主席嘅資格——而嗰個係「以後永遠唔會排佢」，
 * 而且日後想恢復嗰陣，「佢做過幾多次」呢個歷史已經斷咗。
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️ 解除限制 ＝ 填 `EffectiveTo`
 * ─────────────────────────────────────────────────────────────────────
 *
 * **唔係刪行，亦唔係設 `Active=FALSE`。**
 *
 * 點解唔可以設 `Active=FALSE`：`Active=FALSE` 嘅意思係「呢一行由頭到尾
 * 都唔算數」。噉樣舊季度嘅職事表就會變成「當時本來可以排佢」——
 * 而事實上當時係真係唔應該排佢。填 `EffectiveTo` 先至係
 * 「嗰段時間確實生效過，由今日起唔再生效」。
 *
 * 同 `Roles` 換屆完全一樣嘅道理（見 WebAppRoles.gs 檔頭）。
 */

/**
 * 列出個人崗位排除。生效中同已解除分開兩節。
 * @param {string=} keyword 姓名／編號搜尋
 * @returns {Object}
 */
function apiListExclusions(keyword) {
  assertWebAppRequestAllowed_('apiListExclusions');
  beginSheetReadMemo_();
  try {
    return buildExclusionList_(keyword);
  } finally {
    endSheetReadMemo_();
  }
}

/**
 * 列表的內容（`apiListExclusions()` 及儲存之後的回覆共用）。**只讀；讀表快取由呼叫端開關。**
 * @param {string=} keyword 姓名／編號搜尋
 * @returns {Object}
 */
function buildExclusionList_(keyword) {
  const X = COLUMNS.PERSON_POST_EXCLUSIONS;
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const today = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');

  let raw = [];
  let sheetExists = true;
  try {
    raw = readOptionalSheet_(SHEETS.PERSON_POST_EXCLUSIONS);
  } catch (err) {
    sheetExists = false;
    log_('INFO', 'PersonPostExclusions 工作表未建立：' + err.message);
  }

  const nameIndex = buildPersonNameIndex_();
  const postNames = {};
  const posts = [];
  readPosts_().forEach(function (row) {
    const postId = String(row[COLUMNS.POSTS.POST_ID] || '').trim();
    if (!postId) return;
    const nameTC = String(row[COLUMNS.POSTS.POST_NAME_TC] || '').trim() || postId;
    postNames[postId] = nameTC;
    posts.push({ postId: postId, postNameTC: nameTC });
  });

  const current = [];
  const lifted = [];
  raw.forEach(function (row) {
    const personId = String(row[X.PERSON_ID] || '').trim();
    const postId = String(row[X.POST_ID] || '').trim();
    if (!personId || !postId) return;
    const nameTC = nameIndex[personId] || personId;
    if (!matchesPeopleSearch_(keyword, [nameTC, personId, postNames[postId] || postId])) return;

    const to = toDateString_(row[X.EFFECTIVE_TO], timezone);
    const item = {
      exclusionId: String(row[X.EXCLUSION_ID] || '').trim(),
      personId: personId,
      nameTC: nameTC,
      postId: postId,
      // 崗位表冇呢個 postId ⇒ **標出嚟**，唔可以只顯示個代號當冇事：
      // 打錯 PostID 嘅話，呢條限制根本唔會生效，而畫面睇落完全正常。
      postNameTC: postNames[postId] || postId,
      unknownPost: !postNames[postId],
      reason: String(row[X.REASON] || '').trim(),
      effectiveFrom: toDateString_(row[X.EFFECTIVE_FROM], timezone),
      effectiveTo: to,
      active: isTrueValue_(row[X.ACTIVE]),
      // 原值，用來比較有沒有改過；`notesDisplay` 才是畫面用的（備註和名字一樣就不顯示）
      notes: String(row[X.NOTES] || '').trim(),
      notesDisplay: displayableNote_(row[X.NOTES], nameTC)
    };
    // 已解除 ＝ EffectiveTo 早過今日。**唔係**「Active=FALSE」——
    // 見檔頭：兩者對舊季度嘅意思完全唔同。
    if (to && to < today) lifted.push(item);
    else current.push(item);
  });

  const byName = function (a, b) { return a.nameTC < b.nameTC ? -1 : 1; };
  current.sort(byName);
  lifted.sort(byName);

  return {
    ok: true,
    sheetExists: sheetExists,
    today: today,
    current: current,
    lifted: lifted,
    people: readPeopleForPicker_(),
    posts: posts
  };
}

/**
 * 共用：驗一行排除嘅輸入。
 * @param {Object} p {personId, postId, reason, effectiveFrom, effectiveTo}
 * @param {string} timezone
 * @returns {{ok: boolean, what: string, message: string, values: Object}}
 */
function validateExclusionInput_(p, timezone) {
  const bad = function (what, actions) {
    return { ok: false, what: what, message: buildThreePartMessage_(what, '甚麼都沒有改動。', actions), values: {} };
  };

  const personId = String(p.personId || '').trim();
  if (!personId) return bad('沒有選人。', ['在上面的下拉選一位']);

  const postId = String(p.postId || '').trim();
  if (!postId) return bad('沒有選崗位。', ['在上面的下拉選一個崗位']);

  // ⚠️ 原因**必填**。三個月之後，一條沒有原因的限制沒有人記得為什麼，
  // 於是沒有人夠膽解除它——那個人就永遠不會再被排到那個崗位。
  const reason = String(p.reason || '').trim();
  if (!reason) {
    return bad('沒有填原因。',
      ['寫一句就夠，例如「膝傷，暫時不能站」或者「本人要求，2026-08 面談」',
        '三個月之後，沒有原因的限制沒有人記得為甚麼，也就沒有人夠膽解除它']);
  }

  let from = '';
  if (String(p.effectiveFrom || '').trim() !== '') {
    const parsed = parseOfficerDateInput_(p.effectiveFrom, timezone);
    if (!parsed.ok) {
      return bad('生效日「' + (parsed.rawText || String(p.effectiveFrom)) + '」看不懂。',
        ['請用 2026-11-08 這種寫法（年-月-日）', '留空代表「即時生效」']);
    }
    from = parsed.dateStr;
  }

  let to = '';
  if (String(p.effectiveTo || '').trim() !== '') {
    const parsed = parseOfficerDateInput_(p.effectiveTo, timezone);
    if (!parsed.ok) {
      return bad('解除日「' + (parsed.rawText || String(p.effectiveTo)) + '」看不懂。',
        ['請用 2026-11-08 這種寫法（年-月-日）', '留空代表「仍然生效」']);
    }
    to = parsed.dateStr;
  }

  if (from && to && from > to) {
    return bad('生效日（' + from + '）比解除日（' + to + '）遲。',
      ['把兩個日期調轉', '如果還沒有解除，把解除日留空']);
  }

  return {
    ok: true,
    message: '',
    values: {
      personId: personId, postId: postId, reason: reason,
      effectiveFrom: from, effectiveTo: to
    }
  };
}

/**
 * 第一百二十一輪批次 CB 組：多筆輸入的欄位及核對規則（見 `BatchRows.gs`）。
 * @param {string} timezone 時區
 * @returns {Object}
 */
function exclusionBatchSpec_(timezone) {
  const X = COLUMNS.PERSON_POST_EXCLUSIONS;
  const nameIndex = buildPersonNameIndex_();
  const postNames = {};
  readPosts_().forEach(function (row) {
    const id = String(row[COLUMNS.POSTS.POST_ID] || '').trim();
    if (id) postNames[id] = String(row[COLUMNS.POSTS.POST_NAME_TC] || '').trim() || id;
  });
  return {
    sheetName: SHEETS.PERSON_POST_EXCLUSIONS,
    idColumn: X.EXCLUSION_ID,
    idPrefix: 'EXCL',
    personColumn: X.PERSON_ID,
    fields: {
      postId: { column: X.POST_ID, label: '崗位', type: 'text' },
      reason: { column: X.REASON, label: '原因', type: 'text' },
      effectiveFrom: { column: X.EFFECTIVE_FROM, label: '生效日', type: 'date' },
      effectiveTo: { column: X.EFFECTIVE_TO, label: '解除日', type: 'date' },
      active: { column: X.ACTIVE, label: '啟用', type: 'bool' },
      notes: { column: X.NOTES, label: '備註', type: 'text' }
    },
    // 解除 ＝ 只填 EffectiveTo（見檔頭）；只有這一欄由空白改為有值，就在 AuditLog 記為解除
    actions: { add: 'EXCLUSION_ADD', update: 'EXCLUSION_UPDATE', liftKey: 'effectiveTo', lift: 'EXCLUSION_LIFT' },
    emptyExpandText: '沒有選崗位',
    // 一行可以選多個崗位：每個崗位寫一筆
    expand: function (add) {
      return (Array.isArray(add.postIds) ? add.postIds : []).map(function (x) { return String(x || '').trim(); })
        .filter(function (x, i, all) { return x && all.indexOf(x) === i; })
        .map(function (postId) { return Object.assign({}, add, { postId: postId, active: true }); });
    },
    validate: function (values, changed) {
      const touched = function (k) { return !changed || changed.indexOf(k) !== -1; };
      // 舊紀錄本身沒有原因、這次又沒有改原因 ⇒ 不擋（否則連解除也做不到）
      const input = touched('reason') ? values : Object.assign({}, values, { reason: values.reason || '（原本沒有填）' });
      const check = validateExclusionInput_(input, timezone);
      if (!check.ok) return check;
      if (touched('postId') && !postNames[values.postId]) return { ok: false, what: '崗位「' + values.postId + '」不在崗位表內' };
      return check;
    },
    describe: function (values) {
      return (nameIndex[values.personId] || values.personId) + '　' + (postNames[values.postId] || values.postId);
    }
  };
}

/**
 * 〔暫時不做某崗位〕▸〔儲存〕：一次寫入全部新增及修改。**會寫入。**
 *
 * 有任何一行不合格就全部不寫。生效期間重疊只在畫面的摘要提示，不擋。
 * @param {{quarterId: string, adds: Object[], updates: Object[]}} payload 格式見 `planBatchRows_()`
 * @returns {Object} {ok, message, bad, added, updated, unchanged, list, staffingNote, refreshError}
 */
function apiSaveExclusionsBatch(payload) {
  assertWebAppRequestAllowed_();
  const p = payload || {};
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const saved = withMutationLock_('暫時不做某崗位', function () {
    return writeBatchRows_(exclusionBatchSpec_(timezone), p, timezone);
  });
  if (!saved.ok) return saved;
  return Object.assign(saved, readAfterBatchSave_(String(p.quarterId || '').trim(), function () { return buildExclusionList_(''); }));
}
