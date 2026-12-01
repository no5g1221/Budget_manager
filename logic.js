/* ===== 予算管理アプリ 共通純粋ロジック（ブラウザ / Node.js テスト共用） ===== */
(function(root, factory){
  const api = factory();
  if(typeof module === "object" && module.exports){
    module.exports = api;
  }
  if(root){
    root.BudgetLogic = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function(){
  "use strict";

  const UNCATEGORIZED = "未分類";

  function isPlannedExpense(exp){
    return Boolean(exp && exp.status === "planned");
  }

  function getTotalExpenseCount(store){
    if(!store || !Array.isArray(store.projects)) return 0;
    return store.projects.reduce(function(sum, p){
      return sum + (Array.isArray(p.expenses) ? p.expenses.length : 0);
    }, 0);
  }

  function formatYen(n){
    return "¥" + Number(n).toLocaleString("ja-JP");
  }

  function safeFileName(s){
    return String(s).replace(/[\\/:*?"<>|]/g, "_");
  }

  // Excel等でのCSVインジェクション（数式実行）を防ぎつつRFC4180準拠でエスケープ
  function csvCell(v){
    let s = String(v == null ? "" : v);
    if(typeof v !== "number" && /^[=+\-@\t\r]/.test(s)){
      s = "'" + s;
    }
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function buildExpensesCsv(project){
    const rows = [["日付", "金額", "用途", "カテゴリ", "ステータス", "メモ"]];
    const expenses = Array.isArray(project && project.expenses) ? project.expenses : [];
    expenses.slice()
      .sort(function(a, b){
        return String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id));
      })
      .forEach(function(e){
        rows.push([
          e.date,
          e.amount,
          e.purpose,
          e.category,
          isPlannedExpense(e) ? "予定" : "確定",
          e.memo || ""
        ]);
      });
    // Excelで文字化けしないようBOM付きUTF-8で出力
    return "\uFEFF" + rows.map(function(r){ return r.map(csvCell).join(","); }).join("\r\n");
  }

  // 読み込んだプロジェクトの欠損項目を補完し、不正なデータを弾く
  function normalizeProject(p, generators){
    if(!p || typeof p !== "object" || typeof p.name !== "string") return null;

    const genProjId = (generators && typeof generators.genProjectId === "function")
      ? generators.genProjectId
      : function(){ return "proj_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8); };
    const genExpId = (generators && typeof generators.genExpenseId === "function")
      ? generators.genExpenseId
      : function(){ return "exp_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8); };

    const rawBudget = Number(p.totalBudget);
    const totalBudget = Number.isFinite(rawBudget) && rawBudget >= 0 ? rawBudget : 0;

    // カテゴリ別予算は文字列キー・0以上の有限数値のみを許可
    const categoryBudgets = {};
    if(p.categoryBudgets && typeof p.categoryBudgets === "object" && !Array.isArray(p.categoryBudgets)){
      Object.keys(p.categoryBudgets).forEach(function(k){
        const val = Number(p.categoryBudgets[k]);
        if(Number.isFinite(val) && val >= 0){
          categoryBudgets[k] = val;
        }
      });
    }

    // 閾値は1以上の有限数値かつ warning < danger に正規化
    const rawWarn = p.thresholds ? Number(p.thresholds.warning) : NaN;
    const rawDanger = p.thresholds ? Number(p.thresholds.danger) : NaN;
    const thresholds = (Number.isFinite(rawWarn) && Number.isFinite(rawDanger) && rawWarn >= 1 && rawDanger > rawWarn)
      ? { warning: rawWarn, danger: rawDanger }
      : { warning: 80, danger: 100 };

    return {
      id: typeof p.id === "string" ? p.id : genProjId(),
      name: p.name,
      startDate: typeof p.startDate === "string" && p.startDate ? p.startDate : null,
      endDate: typeof p.endDate === "string" && p.endDate ? p.endDate : null,
      totalBudget: totalBudget,
      categories: Array.isArray(p.categories) ? p.categories.filter(function(c){ return typeof c === "string"; }) : [],
      categoryBudgets: categoryBudgets,
      thresholds: thresholds,
      expenses: Array.isArray(p.expenses) ? p.expenses.filter(function(e){
        return e && typeof e.date === "string" && Number.isFinite(Number(e.amount));
      }).map(function(e){
        return {
          id: typeof e.id === "string" ? e.id : genExpId(),
          date: e.date,
          amount: Number(e.amount),
          purpose: String(e.purpose || ""),
          category: String(e.category || UNCATEGORIZED),
          memo: String(e.memo || ""),
          status: e.status === "planned" ? "planned" : "paid"
        };
      }) : []
    };
  }

  // 月曜始まりのISO週キー(YYYY-Www)を算出
  function getISOWeekKey(date){
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = (d.getUTCDay() + 6) % 7; // 月曜=0
    d.setUTCDate(d.getUTCDate() - dayNum + 3);
    const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    const weekNum = 1 + Math.round(((d - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
    return d.getUTCFullYear() + "-W" + String(weekNum).padStart(2, "0");
  }

  // 週単位表示用：対象日が属する週の月曜日の日付ラベル(M/D)
  function getWeekRangeLabel(dateStr){
    const date = new Date(dateStr + "T00:00:00");
    const dayNum = (date.getDay() + 6) % 7;
    const monday = new Date(date);
    monday.setDate(date.getDate() - dayNum);
    return (monday.getMonth() + 1) + "/" + monday.getDate();
  }

  // 棒グラフ用の期間別集計（週単位で既存キーのlabelを上書きしない）
  function aggregateBarChartBuckets(expenses, period, maxBuckets){
    const limit = typeof maxBuckets === "number" && maxBuckets > 0 ? maxBuckets : 8;
    const buckets = {};
    (expenses || []).forEach(function(e){
      let key;
      if(period === "week"){
        key = getISOWeekKey(new Date(e.date + "T00:00:00"));
      } else {
        key = String(e.date).slice(0, 7); // YYYY-MM
      }
      if(!buckets[key]){
        const label = period === "week"
          ? getWeekRangeLabel(e.date) + "〜"
          : Number(key.slice(5, 7)) + "月";
        buckets[key] = { key: key, label: label, total: 0 };
      }
      buckets[key].total += Number(e.amount) || 0;
    });

    const keys = Object.keys(buckets).sort();
    const shownKeys = keys.slice(-limit);
    return shownKeys.map(function(k){ return buckets[k]; });
  }

  // 消化ペース指標を確定支出ベース＋予定込み見込みで算出
  function calculatePaceMetrics(project, paidUsed, plannedUsed, paidRate, totalRate, todayDate){
    if(!project || !project.startDate || !project.endDate){
      return { visible: false };
    }

    const start = new Date(project.startDate + "T00:00:00");
    const end = new Date(project.endDate + "T00:00:00");
    const today = todayDate ? new Date(todayDate.getTime()) : new Date();
    today.setHours(0, 0, 0, 0);

    const totalDays = Math.round((end - start) / 86400000) + 1;
    if(!Number.isFinite(totalDays) || totalDays <= 0){
      return { visible: false };
    }

    let elapsedDays = Math.round((today - start) / 86400000) + 1;
    elapsedDays = Math.max(0, Math.min(elapsedDays, totalDays));
    const remainingDays = Math.max(0, totalDays - elapsedDays);
    const totalUsed = paidUsed + plannedUsed;
    const hasPlanned = plannedUsed > 0;
    const remainingBudget = project.totalBudget - totalUsed;
    const elapsedRate = (elapsedDays / totalDays) * 100;

    let allowanceText;
    let allowanceDanger = false;
    if(remainingBudget < 0){
      allowanceText = "残り" + remainingDays + "日 / ¥0 /日（予算超過）";
      allowanceDanger = true;
    } else if(remainingDays > 0){
      const perRemainingDay = Math.floor(remainingBudget / remainingDays);
      allowanceText = "残り" + remainingDays + "日 / " + formatYen(perRemainingDay) + " /日";
    } else {
      allowanceText = "残り0日（残予算 " + formatYen(remainingBudget) + "）";
    }

    const base = {
      visible: true,
      elapsedDays: elapsedDays,
      totalDays: totalDays,
      remainingDays: remainingDays,
      elapsedRate: elapsedRate,
      paidRate: paidRate,
      hasPlanned: hasPlanned,
      plannedSummaryText: hasPlanned ? (totalRate.toFixed(1) + "%（予定 " + formatYen(plannedUsed) + "）") : "",
      plannedDanger: totalUsed > project.totalBudget,
      allowanceText: allowanceText,
      allowanceDanger: allowanceDanger
    };

    // 開始日前
    if(elapsedDays === 0){
      const daysToStart = Math.round((start - today) / 86400000);
      return Object.assign(base, {
        perDayText: "—（開始まであと" + daysToStart + "日）",
        forecastText: paidUsed > 0 ? "事前確定 " + formatYen(paidUsed) : (hasPlanned ? "予定のみ " + formatYen(plannedUsed) : "—"),
        forecastDanger: totalUsed > project.totalBudget,
        statusClass: totalUsed > project.totalBudget ? "danger" : "ok",
        statusText: "プロジェクト開始前"
      });
    }

    // 確定支出ベースで1日あたりのペースを算出
    const perDay = paidUsed / elapsedDays;
    const perDayText = formatYen(Math.round(perDay)) + " /日";
    const isFinished = elapsedDays >= totalDays;

    if(paidUsed === 0 && !isFinished){
      return Object.assign(base, {
        perDayText: perDayText,
        forecastText: hasPlanned ? "確定支出なし（予定あり）" : "¥0",
        forecastDanger: totalUsed > project.totalBudget,
        statusClass: totalUsed > project.totalBudget ? "danger" : "ok",
        statusText: hasPlanned ? "確定支出はまだありません" : "順調なペース"
      });
    }

    const forecast = isFinished ? paidUsed : perDay * totalDays;
    const isEarlyStage = !isFinished && elapsedDays < 3 && elapsedRate < 20;
    if(isEarlyStage && paidUsed > 0 && paidUsed <= project.totalBudget){
      return Object.assign(base, {
        perDayText: perDayText,
        forecastText: "データ蓄積中（計測中）",
        forecastDanger: false,
        statusClass: "ok",
        statusText: "データ蓄積中（初期段階）"
      });
    }

    const isOverPace = isFinished ? paidUsed > project.totalBudget : paidRate > elapsedRate;
    return Object.assign(base, {
      perDayText: perDayText,
      forecastText: formatYen(Math.round(forecast)) + (isFinished ? "（確定）" : ""),
      forecastDanger: forecast > project.totalBudget,
      statusClass: isOverPace ? "danger" : "ok",
      statusText: isOverPace
        ? (isFinished ? "期間終了・予算超過" : "予算超過ペース")
        : (isFinished ? "期間終了・予算内" : "順調なペース")
    });
  }

  // バックアップリマインドの表示判定
  function evaluateBackupReminder(store, nowMs){
    if(!store) return { show: false, message: "" };
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const totalCount = getTotalExpenseCount(store);
    const lastBackupAt = store.lastBackupAt ? new Date(store.lastBackupAt).getTime() : 0;
    const lastBackupCount = Number(store.lastBackupExpenseCount) || 0;
    const daysSinceBackup = lastBackupAt > 0 ? (now - lastBackupAt) / 86400000 : Infinity;

    const neverBackedUpOver10 = !store.lastBackupAt && totalCount >= 10;
    const staleBackupWithNewExpenses = Boolean(store.lastBackupAt) && daysSinceBackup >= 14 && totalCount > lastBackupCount;

    if(neverBackedUpOver10){
      return {
        show: true,
        reason: "initial_threshold",
        message: "記録された支出が " + totalCount + " 件になりました。万が一に備えてバックアップの保存をおすすめします。"
      };
    }
    if(staleBackupWithNewExpenses){
      return {
        show: true,
        reason: "stale",
        message: "前回のバックアップから " + Math.floor(daysSinceBackup) + " 日が経過しています。最新のデータを保存しておくと安心です。"
      };
    }
    return { show: false, message: "" };
  }

  return {
    UNCATEGORIZED: UNCATEGORIZED,
    isPlannedExpense: isPlannedExpense,
    getTotalExpenseCount: getTotalExpenseCount,
    formatYen: formatYen,
    safeFileName: safeFileName,
    csvCell: csvCell,
    buildExpensesCsv: buildExpensesCsv,
    normalizeProject: normalizeProject,
    getISOWeekKey: getISOWeekKey,
    getWeekRangeLabel: getWeekRangeLabel,
    aggregateBarChartBuckets: aggregateBarChartBuckets,
    calculatePaceMetrics: calculatePaceMetrics,
    evaluateBackupReminder: evaluateBackupReminder
  };
});
