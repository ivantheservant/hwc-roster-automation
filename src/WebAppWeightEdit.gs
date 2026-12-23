/**
 * 第二十六輪批次階段 C4：區三畫面六——排表偏好。
 *
 * 對應 `docs/幹事介面規格.md` 第 4.6 節。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 呢個畫面同「崗位資格」嘅分別
 * ─────────────────────────────────────────────────────────────────────
 *
 * 「崗位資格」答嘅係「邊個**可以**做」。
 * 呢個畫面答嘅係「邊個**做幾多次**」。
 *
 * 兩件事一定要分開改——混埋一齊嘅話，幹事想「少排佢一次」就會去
 * 取消佢嘅資格，而嗰個等於「以後永遠唔會排佢」，兩件完全唔同嘅事。
 *
 * ⚠️ **解除一筆偏好＝填 `EffectiveTo` 為今日，唔刪行。**
 * 要睇得返「嗰陣時堂委係點決定嘅」。
 */

/** 畫面下拉嘅選項。**唔俾幹事打數字**——打錯一個負號就完全相反。 */
const PERSON_POST_WEIGHT_CHOICES = [
  { adjust: 2, label: '多兩次' },
  { adjust: 1, label: '多一次' },
  { adjust: 0, label: '一般（預設）' },
  { adjust: -1, label: '少一次' },
  { adjust: -2, label: '少兩次' },
  // 第一百一十八輪批次 ZD 組：長期固定次數（寫入 TargetCount，不看上一季）
  { adjust: 0, targetCount: 1, label: '固定約 1 次' },
  { adjust: 0, targetCount: 2, label: '固定約 2 次' },
  { adjust: 0, targetCount: 3, label: '固定約 3 次' }
];

/**
 * 攞排表偏好矩陣。**純讀取。**
 *
 * ⚠️ 只顯示**有排過該崗位或者有該崗位資格**嘅人——
 * 90 × 16 個空下拉對幹事嚟講係一幅噪音，佢會搵唔到想改嗰個人。
 *
 * @param {string=} quarterId 用嚟計「呢一季已經排咗幾多次」。
 *   ⚠️ 冇傳、或者嗰季仲未有版本，`quarterLoad` 會係 `null`
 *   ——即係「查不到」，**唔係「零次」**。前端見到 null 就唔會講
 *   「他還沒有接近上限」，因為根本冇檢查過。
 * @returns {Object} 見規格 4.6
 */
function apiGetPersonPostWeightMatrix(quarterId) {
  assertWebAppRequestAllowed_('apiGetPersonPostWeightMatrix');

  beginSheetReadMemo_();
  try {
    const E = COLUMNS.ELIGIBILITY;
    const M = COLUMNS.NAME_MAPPING;
    const W = COLUMNS.PERSON_POST_WEIGHT;
    const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
    const today = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');

    const posts = readPosts_()
      .filter(function (row) {
        // 唔自動排嘅崗位（講員／翻譯／獻花）冇「排幾多次」呢個概念。
        return isTrueValue_(row[COLUMNS.POSTS.AUTO_GENERATE]);
      })
      .map(function (row) {
        return {
          postId: String(row[COLUMNS.POSTS.POST_ID] || '').trim(),
          postNameTC: String(row[COLUMNS.POSTS.POST_NAME_TC] || '').trim()
        };
      })
      .filter(function (p) { return p.postId !== ''; });

    const nameById = {};
    readSheet_(SHEETS.NAME_MAPPING).forEach(function (row) {
      const id = String(row[M.PERSON_ID] || '').trim();
      if (id) nameById[id] = String(row[M.NAME_TC] || '').trim() || id;
    });

    // 「有資格」＝ Eligibility 有一行而且 Eligible／Active 都 TRUE。
    const eligibleByPost = {};
    // 第八十五輪批次 LC 組：名單上的「堂委」「執事」（PersonID＝`ROLE:…`）按參考日期展開成現任的人
    const roleTokensByPost = {};
    readSheet_(SHEETS.ELIGIBILITY).forEach(function (row) {
      const personId = String(row[E.PERSON_ID] || '').trim();
      const postId = String(row[E.POST_ID] || '').trim();
      if (!personId || !postId) return;
      if (!isTrueValue_(row[E.ELIGIBLE]) || !isTrueValue_(row[E.ACTIVE])) return;
      const roleCode = parseEligibilityRoleToken_(personId);
      if (roleCode) {
        if (!roleTokensByPost[postId]) roleTokensByPost[postId] = [];
        roleTokensByPost[postId].push(roleCode);
        return;
      }
      if (!eligibleByPost[postId]) eligibleByPost[postId] = [];
      eligibleByPost[postId].push(personId);
    });

    // 第七十七輪批次 EA 組：一律按**所揀季度**睇（參考日期＝季度開始日，同生成一樣）。
    // 冇季度資料先退回今日。
    const scope = resolveWeightQuarterScope_(quarterId, timezone);
    const referenceDate = scope ? scope.startDate : today;
    if (Object.keys(roleTokensByPost).length > 0) {
      const roles = readRolesSafe_(timezone);
      Object.keys(roleTokensByPost).forEach(function (postId) {
        const have = {};
        (eligibleByPost[postId] || []).forEach(function (id) { have[id] = true; });
        roleTokensByPost[postId].forEach(function (code) {
          roleHoldersOn_(roles, code, referenceDate).forEach(function (id) {
            if (have[id]) return;
            have[id] = true;
            if (!eligibleByPost[postId]) eligibleByPost[postId] = [];
            eligibleByPost[postId].push(id);
          });
        });
      });
    }
    const active = readActivePersonPostWeights_(referenceDate, timezone);

    // 全部偏好行（含已解除嘅），供畫面顯示「以前改過乜」
    let allRows = [];
    try {
      allRows = readOptionalSheet_(SHEETS.PERSON_POST_WEIGHT).map(function (row) {
        return {
          weightId: String(row[W.WEIGHT_ID] || '').trim(),
          personId: String(row[W.PERSON_ID] || '').trim(),
          postId: String(row[W.POST_ID] || '').trim(),
          adjust: Number(row[W.ADJUST]) || 0,
          targetCount: readWeightTargetCount_(row[W.TARGET_COUNT]).value,
          reason: String(row[W.REASON] || '').trim(),
          effectiveFrom: toDateString_(row[W.EFFECTIVE_FROM], timezone),
          effectiveTo: toDateString_(row[W.EFFECTIVE_TO], timezone),
          active: isTrueValue_(row[W.ACTIVE])
        };
      });
    } catch (err) {
      log_('INFO', 'PersonPostWeight 工作表未建立：' + err.message);
    }

    // 第二十七輪批次階段 B2：呢一季每個人已經排咗幾多次、上限係幾多。
    const load = readQuarterLoadForWeights_(quarterId);

    // ⚠️ 第二十八輪批次階段 A3：**每一行都要顯示基準同目標**，
    // 唔理有冇偏好。Ivan 實測撞到嘅根本問題係：
    // 佢揀咗「多一次」，但畫面上冇任何數字話俾佢知「多一次」係由幾多變到幾多，
    // 所以生成完之後亦冇辦法知道有冇生效。
    const baselineData = buildWeightBaselineDataSafely_(quarterId);
    // 本季已經排咗幾多次（逐個崗位）——同「上一季幾多次」擺埋一齊睇先有意思。
    const thisQuarterByKey = readThisQuarterPostCounts_(quarterId);
    // 第二十九輪批次階段 C：實際次數同目標對唔上嗰陣，喺呢一頁講返點解。
    // 第八十三輪批次 JC 組：帶埋基準落去——警告句同畫面同一行嘅「今季目標」要係同一個數
    const gapByKey = readWeightGapTextByKey_(quarterId, active, nameById, posts, baselineData);

    const byPost = posts.map(function (p) {
      const ids = (eligibleByPost[p.postId] || []).slice().sort(function (a, b) {
        return (nameById[a] || a) < (nameById[b] || b) ? -1 : 1;
      });
      return {
        postId: p.postId,
        postNameTC: p.postNameTC,
        people: ids.map(function (id) {
          const hit = active.byKey[id + '|' + p.postId];
          const adjust = hit ? hit.adjust : 0;
          const base = resolveWeightBaseline_(id, p.postId, baselineData);
          const target = resolveWeightTarget_(hit, base.baseline);
          return {
            personId: id,
            nameTC: nameById[id] || id,
            adjust: adjust,
            // 第一百一十八輪批次 ZD 組：固定次數（null＝沒有）
            targetCount: hasFixedTarget_(hit) ? hit.targetCount : null,
            hasPreference: hasWeightPreference_(hit),
            reason: hit ? hit.reason : '',
            weightId: hit ? hit.weightId : '',
            // 第七十七輪批次 EA 組：呢一項係「只限這一季」定「之後各季都用」
            scope: hit ? hit.scope : '',
            scopeText: hit ? describeWeightScope_(hit.scope) : '',
            baseline: base.baseline,
            baselineSource: base.source,
            target: target,
            // 一句人話，前端直接印——**唔可以前端自己再砌一次**，
            // 兩邊各砌一次就會有一日兩個畫面講唔同嘅嘢。
            baselineText: describeWeightBaseline_(base, p.postNameTC, target, hasFixedTarget_(hit)),
            // null ＝ 查不到（呢一季未有版本）。**唔係 0 次。**
            thisQuarterCount: thisQuarterByKey
              ? (thisQuarterByKey[id + '|' + p.postId] || 0) : null,
            // 第二十九輪批次階段 C：實際 ≠ 目標嗰陣嘅一句原因。
            // ⚠️ 由 `buildPersonPostWeightReport_()` 算，**唔喺前端另寫一套判斷**。
            // 空字串 ＝ 冇嘢要講（啱啱好、或者根本冇設偏好）。
            gapText: gapByKey ? (gapByKey[id + '|' + p.postId] || '') : '',
            // null ＝ 連「有冇差距」都查不到（未有版本／讀取失敗）。
            // **唔可以同「查到，而且啱啱好」混做一樣**——前者係冇資料，
            // 後者係一個結論。
            gapAvailable: gapByKey !== null,
            // null ＝ 查不到（冇季度、冇版本、或者讀取失敗）
            quarterLoad: load.available ? (load.byPerson[id] || null) : null
          };
        })
      };
    });

    return {
      choices: PERSON_POST_WEIGHT_CHOICES,
      posts: byPost,
      activeCount: active.rows.length,
      invalid: active.invalid,
      // 第七十七輪批次 EA 組：畫面標題寫明季度；儲存嗰陣要傳返 quarterId
      quarterId: scope ? scope.quarterId : String(quarterId || '').trim(),
      quarterLabel: scope ? scope.label : '',
      referenceDate: referenceDate,
      // 前端要靠呢兩個字段分辨「查不到」同「查到但冇人接近上限」。
      // 兩者睇落一樣（都係冇黃字），但意思完全相反。
      loadAvailable: load.available,
      loadUnavailableReason: load.reason,
      history: allRows.filter(function (r) { return r.effectiveTo !== '' && r.effectiveTo < referenceDate; })
    };
  } finally {
    endSheetReadMemo_();
  }
}

/**
 * 第二十八輪批次階段 A3：安全咁攞基準資料。
 *
 * 基準資料要讀四張表。任何一張出問題都唔應該令整個編輯畫面開唔到
 * ——冇基準只係少咗一行提示，而開唔到係幹事完全用唔到。
 * 攞唔到就回 `null`，而 `resolveWeightBaseline_()` 收到 null 會標示
 * 「還沒有算基準」，**唔會扮成 0 次**。
 * @param {string} quarterId
 * @returns {?Object}
 */
function buildWeightBaselineDataSafely_(quarterId) {
  const id = String(quarterId || '').trim();
  if (!id) return null;
  try {
    return buildWeightBaselineData_(
      id, getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE));
  } catch (err) {
    log_('WARN', '排表偏好畫面讀不到基準資料：' + err.message);
    return null;
  }
}

/**
 * 本季最新版本、逐個 (人, 崗位) 已經排咗幾多次。
 *
 * ⚠️ 回 `null` ＝ **查不到**（未有版本／讀取失敗），唔係「全部 0 次」。
 * 前端見到 null 就唔會顯示「今季已排 N 次」——顯示 0 等於話
 * 「已經排過，而且排咗 0 次」，同「仲未生成」係兩件事。
 * @param {string} quarterId
 * @returns {?Object.<string, number>}
 */
/**
 * 第二十九輪批次階段 C：逐個 (人, 崗位) 嘅「點解同目標對唔上」。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 點解要有呢個
 * ─────────────────────────────────────────────────────────────────────
 *
 * 「排表偏好」畫面已經顯示 `上一季 N 次　→　今季目標 M 次　今季已排 K 次`。
 * 但 `K ≠ M` 嗰陣完全冇講點解。原因本來收咗喺選單「軟規則實測量度」，
 * 而幹事根本唔會去嗰度——佢只會喺呢一頁得出一個結論：「呢個功能壞咗」。
 *
 * ⚠️ **唔可以喺呢度另寫一套判斷。** 一律行 `buildPersonPostWeightReport_()`，
 * 同 `Diagnostics` 嗰一節、同選單版嗰個工具用嘅係同一份計算。
 * 另寫一次就係「同一件事兩個真相來源」——本專案撞過最多次嗰類問題。
 *
 * @param {string} quarterId
 * @param {Object} active `readActivePersonPostWeights_()` 嘅結果
 * @param {Object.<string, string>} nameById PersonID → 中文名
 * @param {Array<{postId: string, postNameTC: string}>} posts
 * @returns {?Object.<string, string>} null ＝ **查不到**（未有版本／讀取失敗），
 *   唔係「查到而且個個都啱啱好」
 */
function readWeightGapTextByKey_(quarterId, active, nameById, posts, baselineData) {
  const id = String(quarterId || '').trim();
  if (!id) return null;
  if (!active || !active.rows || active.rows.length === 0) {
    // 一條偏好都冇 ⇒ 冇嘢要解釋，但**係查得到嘅**（回空 map，唔係 null）。
    return {};
  }
  try {
    // ⚠️ 第八十三輪批次 JC 組（第八十二輪 Q2 收尾「目標 6、已排 6，卻寫比目標多 5 次」）：
    // `active.rows` 冇 `baseline`／`target` ⇒ 報告用 `computeWeightTarget_(0, adjust)`＝1 做目標，
    // 而畫面同一行嘅「今季目標」係 `基準 5 ＋ 1＝6`。兩個數唔同。而家用**同一份**基準砌目標。
    const withTarget = Object.assign({}, active, {
      rows: active.rows.map(function (w) {
        if (w.target !== null && w.target !== undefined) return w;
        const base = resolveWeightBaseline_(w.personId, w.postId, baselineData || null);
        return Object.assign({}, w, { baseline: base.baseline, target: resolveWeightTarget_(w, base.baseline) });
      })
    });
    const versionNo = findLatestVersionNo_(id);
    if (versionNo < 0) return null;

    const A = COLUMNS.ROSTER_ASSIGNMENTS;
    const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
    const assignments = readVersionAssignmentsRaw_(id, versionNo).map(function (row) {
      return {
        personId: String(row[A.PERSON_ID] || '').trim(),
        postId: String(row[A.POST_ID] || '').trim(),
        // ⚠️ 由工作表讀出嚟嘅日期可能係 Date 物件，唔可以直接當字串用
        //（`explainWeightShortfall_()` 會拎佢嚟做前後一週嘅比較）。
        serviceDate: toDateString_(row[A.SERVICE_DATE], timezone)
      };
    });

    const postNames = {};
    (posts || []).forEach(function (p) { postNames[p.postId] = p.postNameTC; });
    const peopleById = {};
    Object.keys(nameById || {}).forEach(function (pid) {
      peopleById[pid] = { personId: pid, nameTC: nameById[pid] };
    });

    const report = buildPersonPostWeightReport_(
      assignments, withTarget, peopleById, postNames,
      // 每季上限：傳 null ＝ 查不到，報告會照樣講明「上限查不到」，
      // 唔會扮到已經檢查過。呢一頁本來就冇讀 RuleSettings。
      buildWeightLimitContextSafely_());

    const byKey = {};
    report.rows.forEach(function (r) {
      if (r.gapText) byKey[r.personId + '|' + r.postId] = r.gapText;
    });
    return byKey;
  } catch (err) {
    log_('WARN', '排表偏好畫面算不出「與目標的差距」：' + err.message);
    return null;
  }
}

/**
 * 每季上限嘅來源。讀唔到就回 `null`——**唔係當「冇上限」**。
 * 「查不到上限」同「上限查到而且佢未到」係兩件完全唔同嘅事，
 * 而「撞到上限」正正就係偏好未達標最常見嘅原因。
 * @returns {?{rules: Object, defaultLimit: number}}
 */
function buildWeightLimitContextSafely_() {
  try {
    const rules = readRules_();
    const config = readConfig_();
    const fallback = Number(config[CONFIG_KEYS.DEFAULT_MAX_PER_QUARTER]);
    return {
      rules: rules,
      defaultLimit: isNaN(fallback) ? DEFAULTS.MAX_PER_QUARTER : fallback
    };
  } catch (err) {
    log_('WARN', '排表偏好畫面讀不到每季上限設定：' + err.message);
    return null;
  }
}

function readThisQuarterPostCounts_(quarterId) {
  const id = String(quarterId || '').trim();
  if (!id) return null;
  try {
    const versionNo = findLatestVersionNo_(id);
    if (versionNo < 0) return null;
    const A = COLUMNS.ROSTER_ASSIGNMENTS;
    const byKey = {};
    readVersionAssignmentsRaw_(id, versionNo).forEach(function (row) {
      const personId = String(row[A.PERSON_ID] || '').trim();
      const postId = String(row[A.POST_ID] || '').trim();
      if (!personId || !postId) return;
      const key = personId + '|' + postId;
      byKey[key] = (byKey[key] || 0) + 1;
    });
    return byKey;
  } catch (err) {
    log_('WARN', '排表偏好畫面讀不到本季派工：' + err.message);
    return null;
  }
}

/**
 * 第二十七輪批次階段 B2：讀「呢一季每個人已經排咗幾多次、上限係幾多」。
 *
 * ─────────────────────────────────────────────────────────────────────
 * 點解要有呢個
 * ─────────────────────────────────────────────────────────────────────
 *
 * 離線驗收顯示：四行偏好之中兩行「冇變」，原因係嗰兩位已經撞到
 * `MaxPerQuarter` 上限，而偏好係軟嘅，唔會突破上限。機制係啱嘅，
 * 但**幹事揀咗「多一次」而乜都冇發生，畫面唔會解釋點解**。
 * 佢只會得出一個結論：「呢個功能壞咗」。
 *
 * ⚠️ 回傳一定要分得出「查不到」同「查到，冇人接近上限」。
 * 兩者喺畫面上睇落一樣（都係冇黃字），但意思完全相反——
 * 呢個就係本專案撞過好多次嗰個 bug class。
 *
 * @param {string=} quarterId
 * @returns {{available: boolean, reason: string, byPerson: Object}}
 */
function readQuarterLoadForWeights_(quarterId) {
  const none = function (reason) {
    return { available: false, reason: reason, byPerson: {} };
  };
  const id = String(quarterId || '').trim();
  if (!id) return none('還沒有選季度，所以看不到誰接近每季上限。');

  try {
    const versionNo = findLatestVersionNo_(id);
    if (versionNo < 0) {
      return none('這一季還沒有生成過任何版本，所以看不到誰接近每季上限。');
    }

    const peopleById = indexPeopleById_();
    // ⚠️ 上限有三層（個人值 ▸ RuleSettings TargetValue ▸ Config 預設）。
    // 呢度用返同排表一樣嗰個 resolve 函式，唔可以自己再寫一次
    // ——寫兩次就一定會有一日分岔，而畫面同排表講唔同嘅嘢係最難查嘅一種。
    const limitContext = {
      rules: readRules_(),
      defaultLimit:
        Number(getConfig_(CONFIG_KEYS.DEFAULT_MAX_PER_QUARTER, DEFAULTS.MAX_PER_QUARTER))
        || DEFAULTS.MAX_PER_QUARTER
    };

    const counts = {};
    readVersionAssignmentsRaw_(id, versionNo).forEach(function (a) {
      if (!a.personId) return;
      counts[a.personId] = (counts[a.personId] || 0) + 1;
    });

    const byPerson = {};
    Object.keys(counts).forEach(function (personId) {
      const limit = resolveWeightQuarterLimit_(peopleById[personId], limitContext);
      if (limit === null) return;   // 上限查不到 ⇒ 唔擺呢個人，唔擺一個估出嚟嘅值
      byPerson[personId] = {
        count: counts[personId],
        limit: limit,
        // 「接近」＝ 差一次或以下。差兩次仲有空間，講出嚟只會變成噪音。
        near: counts[personId] >= limit - 1,
        atLimit: counts[personId] >= limit
      };
    });

    return { available: true, reason: '', byPerson: byPerson };
  } catch (err) {
    log_('WARN', '讀不到季度用人量（排表偏好畫面）：' + err.message);
    return none('讀不到這一季的派工紀錄（' + err.message + '），'
      + '所以看不到誰接近每季上限。');
  }
}

/**
 * 第七十七輪批次 EA 組：排表偏好一律按季度睇。
 * @param {string} quarterId 季度 ID
 * @param {string} timezone 時區
 * @returns {?{quarterId: string, label: string, startDate: string, endDate: string}} 冇呢一季（或者冇日期）就 null
 */
function resolveWeightQuarterScope_(quarterId, timezone) {
  const id = String(quarterId || '').trim();
  if (!id) return null;
  const info = findQuarterRowInfo_(id);
  if (!info) return null;
  const Q = COLUMNS.QUARTERS;
  const startDate = toDateString_(info.values[Q.START_DATE], timezone);
  const endDate = toDateString_(info.values[Q.END_DATE], timezone);
  if (!startDate || !endDate) return null;
  return { quarterId: id, label: buildQuarterLabel_(id), startDate: startDate, endDate: endDate };
}

/** 第七十七輪批次 EA 組：範圍嘅人話（畫面每一項旁邊、AuditLog 都用呢一句）。 */
function describeWeightScope_(scope) {
  return scope === WEIGHT_SCOPE.QUARTER ? '只限這一季' : '之後各季都用';
}

/**
 * 第七十七輪批次 EA 組：由改動清單算出要寫邊幾行。**純函式**（唔讀表、唔寫表、唔睇今日）。
 *
 * 只限這一季（`applyToFuture=false`）：
 *   加一行 `EffectiveFrom=季初、EffectiveTo=季尾、Adjust=新值`。**`Adjust=0` 都要寫一行**——
 *   意思係「這一季照一般排」，用嚟蓋過長期偏好。唔解除任何行（讀取規則：只限行優先於長期行；
 *   同一季多行 ⇒ `CreatedAt` 最新嗰行，見 `weightRowOutranks_()`）。
 * 之後各季都用（`applyToFuture=true`）：
 *   該 (人, 崗位) 所有「季初當日或之後仲生效」嘅行——長期行、呢一季或之後嘅只限行——
 *   填 `EffectiveTo=季初前一日`（過去季度嘅紀錄一行都唔郁，之前嗰季照樣讀到舊值）；
 *   `Adjust≠0` 先加一行長期行（`EffectiveFrom=季初、EffectiveTo` 空白）。
 * 照舊**唔刪行**。
 *
 * @param {Object[]} changes 每項 {personId, postId, adjust, reason}
 * @param {Object[]} existingRows 每項 {sheetRow, weightId, personId, postId, adjust, effectiveFrom, effectiveTo, active, createdAt, index}
 * @param {{startDate: string, endDate: string}} quarter 季度範圍
 * @param {boolean} applyToFuture TRUE＝之後各季都用
 * @returns {{releases: Object[], adds: Object[], skipped: number}}
 */
function planPersonPostWeightWrites_(changes, existingRows, quarter, applyToFuture) {
  const dayBefore = shiftDateString_(quarter.startDate, -1);
  const releases = [];
  const adds = [];
  let skipped = 0;

  const rowsByKey = {};
  (existingRows || []).forEach(function (r) {
    if (!r.personId || !r.postId || r.active === false) return;
    const key = r.personId + '|' + r.postId;
    if (!rowsByKey[key]) rowsByKey[key] = [];
    rowsByKey[key].push(r);
  });

  (changes || []).forEach(function (change) {
    const personId = String(change.personId || '').trim();
    const postId = String(change.postId || '').trim();
    if (!personId || !postId) { skipped++; return; }
    const adjust = Math.round(Number(change.adjust));
    const fixed = readWeightTargetCount_(change.targetCount).value;
    const wanted = { adjust: fixed === null ? adjust : 0, targetCount: fixed };
    const reason = String(change.reason || '').trim();
    const rows = rowsByKey[personId + '|' + postId] || [];

    if (!applyToFuture) {
      // 季初嗰日生效嘅係邊一行——同 `readActivePersonPostWeights_()` 同一個揀法
      const effectiveNow = pickEffectiveWeightRow_(rows, quarter.startDate);
      const wasAdjust = effectiveNow ? effectiveNow.adjust : 0;
      if (isSameWeightSetting_(effectiveNow, wanted)) { skipped++; return; }
      adds.push({
        personId: personId, postId: postId, adjust: wanted.adjust, targetCount: fixed, reason: reason,
        wasTargetCount: hasFixedTarget_(effectiveNow) ? effectiveNow.targetCount : null,
        effectiveFrom: quarter.startDate, effectiveTo: quarter.endDate,
        scope: WEIGHT_SCOPE.QUARTER, wasAdjust: wasAdjust
      });
      return;
    }

    const stillRelevant = rows.filter(function (r) {
      return r.effectiveTo === '' || r.effectiveTo >= quarter.startDate;
    });
    const ongoingNow = pickLatestWeightRow_(stillRelevant.filter(function (r) {
      return r.effectiveTo === '' && (!r.effectiveFrom || r.effectiveFrom <= quarter.startDate);
    }));
    const wasAdjust = ongoingNow ? ongoingNow.adjust : 0;
    const hasQuarterOverride = stillRelevant.some(function (r) { return r.effectiveTo !== ''; });
    if (isSameWeightSetting_(ongoingNow, wanted) && !hasQuarterOverride) { skipped++; return; }
    stillRelevant.forEach(function (r) {
      releases.push({
        sheetRow: r.sheetRow, weightId: r.weightId, personId: personId, postId: postId,
        wasAdjust: r.adjust, wasTargetCount: hasFixedTarget_(r) ? r.targetCount : null, effectiveTo: dayBefore,
        scope: r.effectiveTo === '' ? WEIGHT_SCOPE.ONGOING : WEIGHT_SCOPE.QUARTER
      });
    });
    if (hasWeightPreference_(wanted)) {
      adds.push({
        personId: personId, postId: postId, adjust: wanted.adjust, targetCount: fixed, reason: reason,
        wasTargetCount: hasFixedTarget_(ongoingNow) ? ongoingNow.targetCount : null,
        effectiveFrom: quarter.startDate, effectiveTo: '',
        scope: WEIGHT_SCOPE.ONGOING, wasAdjust: wasAdjust
      });
    }
  });

  return { releases: releases, adds: adds, skipped: skipped };
}

/** 參考日期嗰日生效嘅行（只限行 > 長期行 > CreatedAt）。冇就 null。 */
function pickEffectiveWeightRow_(rows, referenceDate) {
  return pickLatestWeightRow_((rows || []).filter(function (r) {
    if (r.effectiveFrom && r.effectiveFrom > referenceDate) return false;
    if (r.effectiveTo && r.effectiveTo < referenceDate) return false;
    return true;
  }));
}

/** 用 `weightRowOutranks_()` 揀出最高優先嗰行。冇就 null。 */
function pickLatestWeightRow_(rows) {
  let best = null;
  (rows || []).forEach(function (r) {
    const shaped = {
      scope: r.effectiveTo ? WEIGHT_SCOPE.QUARTER : WEIGHT_SCOPE.ONGOING,
      createdAt: r.createdAt || '', index: r.index || 0
    };
    if (!best || weightRowOutranks_(shaped, best.shaped)) best = { row: r, shaped: shaped };
  });
  return best ? best.row : null;
}

/**
 * 批次儲存偏好改動。**會寫入。**
 *
 * 第七十七輪批次 EA 組：兩種範圍（Ivan 決定）——
 *   只限這一季（預設）：加一行只限呢一季嘅行（`Adjust=0` 都寫，意思係「這一季照一般排」）
 *   之後各季都用：解除由季初起仍然生效嘅行（填 `EffectiveTo=季初前一日`），`Adjust≠0` 再加長期行
 * 寫邊幾行由 `planPersonPostWeightWrites_()`（純函式）決定；呢度只係照寫同寫 AuditLog。
 *
 * ⚠️ 照舊**唔刪行**：要睇得返「嗰陣時堂委係點決定嘅」。
 *
 * @param {Object[]} changes 每項 {personId, postId, adjust, reason}
 * @param {{quarterId: string, applyToFuture: boolean}=} options 季度同範圍
 * @returns {Object} {ok, added, released, skipped, scopeText}
 */
function apiSavePersonPostWeightBatch(changes, options) {
  assertWebAppRequestAllowed_();
  // 第一百一十九輪批次 AD 組：兩個動作同時加行會寫在同一行，後一個蓋過前一個 ⇒ 加鎖
  return withMutationLock_('儲存排表偏好', function () { return savePersonPostWeightBatchLocked_(changes, options); });
}

/**
 * 核對要儲存的偏好（原因、數值範圍）。**純函式。**〔排表偏好〕的儲存及〔貼上指令〕共用（第一百二十三輪批次 EA 組抽出）。
 * @param {Object[]} list 每項 {personId, postId, adjust, targetCount, reason}
 * @returns {?{what: string, actions: string[]}} null＝合格
 */
function checkPersonPostWeightChanges_(list) {
  // 每一筆改動都要有原因——冇原因嘅偏好，三個月後冇人記得點解。
  const missingReason = list.filter(function (c) {
    return String(c.reason || '').trim() === '';
  });
  if (missingReason.length > 0) {
    return { what: '有 ' + missingReason.length + ' 項改動沒有填原因。',
      actions: ['每一項偏好都要填原因（例如「堂委 2026-08 決議」）', '三個月之後，沒有原因的偏好沒有人記得為甚麼要這樣改'] };
  }

  const outOfRange = list.filter(function (c) {
    const fixed = readWeightTargetCount_(c.targetCount);
    if (fixed.given) return fixed.value === null;
    const a = Math.round(Number(c.adjust));
    return isNaN(a) || a < PERSON_POST_WEIGHT_MIN || a > PERSON_POST_WEIGHT_MAX;
  });
  if (outOfRange.length > 0) {
    return { what: '有 ' + outOfRange.length + ' 項的數值超出範圍。',
      actions: ['偏好只可以是「多兩次」到「少兩次」之間，或者「固定約 N 次」（N 是 ' + PERSON_POST_TARGET_MIN + ' 到 ' + PERSON_POST_TARGET_MAX + '）'] };
  }
  return null;
}

/**
 * 現有的偏好行，連同真正的列號。**只讀。**
 * @param {string} timezone 時區
 * @returns {Object[]} 格式見 `planPersonPostWeightWrites_()`
 */
function readPersonPostWeightRows_(timezone) {
  const W = COLUMNS.PERSON_POST_WEIGHT;
  // 第一百二十輪批次 BA 組：列號用來寫回，所以直接由工作表讀
  return readSheetWithRowNumbers_(SHEETS.PERSON_POST_WEIGHT).map(function (item, i) {
    const row = item.record;
    return {
      sheetRow: item.sheetRow,
      index: i,
      weightId: String(row[W.WEIGHT_ID] || '').trim(),
      personId: String(row[W.PERSON_ID] || '').trim(),
      postId: String(row[W.POST_ID] || '').trim(),
      adjust: Math.round(Number(row[W.ADJUST])) || 0,
      targetCount: readWeightTargetCount_(row[W.TARGET_COUNT]).value,
      effectiveFrom: toDateString_(row[W.EFFECTIVE_FROM], timezone),
      effectiveTo: toDateString_(row[W.EFFECTIVE_TO], timezone),
      active: isTrueValue_(row[W.ACTIVE]),
      createdAt: normalizeSheetTimestamp_(row[W.CREATED_AT], timezone) || ''
    };
  });
}

/** `apiSavePersonPostWeightBatch()` 的內容（在鎖之內執行）。 */
function savePersonPostWeightBatchLocked_(changes, options) {
  const list = changes || [];
  const opts = options || {};
  if (list.length === 0) {
    return { ok: true, added: 0, released: 0, skipped: 0, notes: '沒有任何改動。' };
  }

  const W = COLUMNS.PERSON_POST_WEIGHT;
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const scope = resolveWeightQuarterScope_(opts.quarterId, timezone);
  if (!scope) {
    return {
      ok: false,
      message: buildThreePartMessage_(
        '找不到季度「' + String(opts.quarterId || '') + '」的開始和結束日期。',
        '甚麼都沒有儲存。',
        ['先在頁頂選一個季度', 'Quarters 工作表那一季要有 StartDate 和 EndDate'])
    };
  }
  const applyToFuture = opts.applyToFuture === true;
  const scopeText = applyToFuture
    ? '由 ' + scope.label + ' 開始，之後各季都用'
    : '只限 ' + scope.label;

  const refused = checkPersonPostWeightChanges_(list);
  if (refused) return { ok: false, message: buildThreePartMessage_(refused.what, '甚麼都沒有儲存。', refused.actions) };

  // 第一百一十八輪批次 ZD 組：要寫固定次數而工作表未有這一欄 ⇒ 先補上，不可以靜靜寫不到
  if (list.some(function (c) { return readWeightTargetCount_(c.targetCount).given; })) ensureWeightTargetColumn_();
  const opened = openSheetForEdit_(SHEETS.PERSON_POST_WEIGHT);
  const nameIndex = buildPersonNameIndex_();
  const postNames = {};
  readPosts_().forEach(function (row) {
    postNames[String(row[COLUMNS.POSTS.POST_ID] || '').trim()] =
      String(row[COLUMNS.POSTS.POST_NAME_TC] || '').trim();
  });

  const existingRows = readPersonPostWeightRows_(timezone);
  const plan = planPersonPostWeightWrites_(list, existingRows, scope, applyToFuture);

  const actor = Session.getActiveUser().getEmail();
  const labelOf = function (personId, postId) {
    return (nameIndex[personId] || personId) + '　' + (postNames[postId] || postId);
  };

  // 解除（**填 EffectiveTo，唔刪行**）
  plan.releases.forEach(function (r) {
    const releaseUpdates = {};
    releaseUpdates[W.EFFECTIVE_TO] = r.effectiveTo;
    writeRowFields_(opened.sheet, opened.headers, r.sheetRow, releaseUpdates);
    writeZone3Audit_({
      action: 'WEIGHT_RELEASE',
      targetSheet: SHEETS.PERSON_POST_WEIGHT,
      targetKey: r.weightId || (r.personId + '|' + r.postId),
      oldValue: weightSettingText_({ adjust: r.wasAdjust, targetCount: r.wasTargetCount }) + '（' + describeWeightScope_(r.scope) + '）',
      newValue: 'EffectiveTo=' + r.effectiveTo + '（解除，沒有刪行）',
      notes: labelOf(r.personId, r.postId) + '　範圍：' + scopeText
    });
  });

  plan.adds.forEach(function (a, i) {
    const record = {};
    record[W.WEIGHT_ID] = 'WGT-' + compactTimestamp_() + '-' + randomIdSuffix_() + '-' + (i + 1);
    record[W.PERSON_ID] = a.personId;
    record[W.POST_ID] = a.postId;
    record[W.ADJUST] = a.adjust;
    record[W.TARGET_COUNT] = hasFixedTarget_(a) ? a.targetCount : '';
    record[W.REASON] = sheetSafeText_(a.reason);   // 第一百零九輪批次 SC 組：不可以變成公式
    record[W.EFFECTIVE_FROM] = a.effectiveFrom;
    record[W.EFFECTIVE_TO] = a.effectiveTo;
    record[W.ACTIVE] = BOOLEAN_TEXT.TRUE;
    // ⚠️ CreatedAt 一定要**格式化**先寫入（第二十二輪喺 QuarterReset.gs
    // 撞過同一件事：未格式化嘅 Date 顯示出嚟係一串 GMT 文字）。
    record[W.CREATED_AT] = nowTimestamp_();
    record[W.CREATED_BY] = actor;
    appendRowFields_(opened.sheet, opened.headers, record);
    writeZone3Audit_({
      action: 'WEIGHT_ADD',
      targetSheet: SHEETS.PERSON_POST_WEIGHT,
      targetKey: record[W.WEIGHT_ID],
      oldValue: hasWeightPreference_({ adjust: a.wasAdjust, targetCount: a.wasTargetCount })
        ? weightSettingText_({ adjust: a.wasAdjust, targetCount: a.wasTargetCount }) : '（沒有偏好）',
      newValue: weightSettingText_(a) + (!hasWeightPreference_(a) ? '（這一季照一般排）' : '')
        + '（' + describeWeightScope_(a.scope) + '）',
      notes: labelOf(a.personId, a.postId) + '　原因：' + a.reason + '　範圍：' + scopeText
    });
  });

  return {
    ok: true,
    added: plan.adds.length,
    released: plan.releases.length,
    skipped: plan.skipped,
    scopeText: scopeText,
    applyToFuture: applyToFuture
  };
}
