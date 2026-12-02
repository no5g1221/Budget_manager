import { UNCATEGORIZED_COLOR, UNCATEGORIZED_LABEL } from "./templates";
import type {
  BudgetRevision,
  BurnUpPoint,
  Category,
  CategorySummary,
  GaugeLevel,
  PaceMetrics,
  Project,
  ProjectSummary,
  Transaction,
} from "./types";

// ===== 日付・フォーマットユーティリティ =====

export function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

export function diffDays(start: Date, end: Date): number {
  const msPerDay = 86_400_000;
  const s = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const e = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.round((e - s) / msPerDay);
}

export function formatYen(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded < 0) {
    return `-¥${Math.abs(rounded).toLocaleString("ja-JP")}`;
  }
  return `¥${rounded.toLocaleString("ja-JP")}`;
}

export function formatShortYen(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";
  if (abs >= 10000) {
    const man = Math.round(abs / 1000) / 10;
    return `${sign}${man}万`;
  }
  return `${sign}${Math.round(abs).toLocaleString("ja-JP")}`;
}

export function formatDateSlash(dateStr: string | null): string {
  if (!dateStr) return "";
  return dateStr.replaceAll("-", "/");
}

export function formatMonthDay(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length < 3) return dateStr;
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

export function formatPeriodLabel(startDate: string | null, endDate: string | null): string {
  if (!startDate && !endDate) return "期間未設定";
  const s = startDate ? formatDateSlash(startDate) : "未設定";
  const e = endDate ? formatDateSlash(endDate) : "未設定";
  return `${s} 〜 ${e}`;
}

// ===== 明細金額・予実差ヘルパー =====

export function getEffectiveAmount(tx: Transaction): number {
  if (tx.status === "settled") {
    return Math.max(0, Number(tx.actualAmount ?? tx.plannedAmount ?? 0));
  }
  return Math.max(0, Number(tx.plannedAmount ?? tx.actualAmount ?? 0));
}

// 支出は正、もどり・援助（refund）は負として純支出寄与額を返す
export function getSignedAmount(tx: Transaction): number {
  const amt = getEffectiveAmount(tx);
  return tx.kind === "refund" ? -amt : amt;
}

// 予定から確定した明細の予実差額（マイナス＝節約・予算に対してプラス効果、プラス＝超過）
export function getTransactionVariance(tx: Transaction): number | null {
  if (tx.status !== "settled") return null;
  if (tx.plannedAmount === null || tx.actualAmount === null) return null;
  const diff = tx.actualAmount - tx.plannedAmount;
  return tx.kind === "refund" ? -diff : diff;
}

export function getGaugeLevel(
  ratePct: number,
  warnThresholdPct: number,
  dangerThresholdPct: number,
): GaugeLevel {
  if (ratePct >= dangerThresholdPct) return "danger";
  if (ratePct >= warnThresholdPct) return "warn";
  return "accent";
}

// ===== 消化ペース＆ハイブリッド着地予測 =====

export function calculatePaceMetrics(
  project: Project,
  effectiveBudget: number,
  activeTx: Transaction[],
  settledNet: number,
  committedNet: number,
  todayDate?: Date,
): PaceMetrics {
  const empty: PaceMetrics = {
    visible: false,
    elapsedDays: 0,
    totalDays: 0,
    remainingDays: 0,
    elapsedRatePct: 0,
    settledRatePct: 0,
    committedRatePct: 0,
    dailyPace: 0,
    safePerRemainingDay: null,
    hybridForecast: committedNet,
    linearForecast: settledNet,
    isFinished: false,
    isBeforeStart: false,
    daysToStart: 0,
    isEarlyStage: false,
    statusLevel: "ok",
    statusLabel: "期間未設定",
  };

  if (!project.startDate || !project.endDate) return empty;

  const start = parseLocalDate(project.startDate);
  const end = parseLocalDate(project.endDate);
  const totalDays = diffDays(start, end) + 1;
  if (!Number.isFinite(totalDays) || totalDays <= 0) return empty;

  const today = todayDate ? new Date(todayDate.getTime()) : new Date();
  today.setHours(0, 0, 0, 0);

  const rawElapsed = diffDays(start, today) + 1;
  const elapsedDays = Math.max(0, Math.min(rawElapsed, totalDays));
  const remainingDays = Math.max(0, totalDays - elapsedDays);
  const elapsedRatePct = (elapsedDays / totalDays) * 100;
  const settledRatePct = effectiveBudget > 0 ? (settledNet / effectiveBudget) * 100 : 0;
  const committedRatePct = effectiveBudget > 0 ? (committedNet / effectiveBudget) * 100 : 0;

  const remainingAfterCommitted = effectiveBudget - committedNet;
  const safePerRemainingDay =
    remainingDays > 0
      ? remainingAfterCommitted <= 0
        ? 0
        : Math.floor(remainingAfterCommitted / remainingDays)
      : null;

  const isBeforeStart = elapsedDays === 0;
  const daysToStart = isBeforeStart ? Math.max(0, diffDays(today, start)) : 0;
  const isFinished = elapsedDays >= totalDays;

  if (isBeforeStart) {
    const over = committedNet > effectiveBudget;
    return {
      visible: true,
      elapsedDays,
      totalDays,
      remainingDays,
      elapsedRatePct,
      settledRatePct,
      committedRatePct,
      dailyPace: 0,
      safePerRemainingDay,
      hybridForecast: committedNet,
      linearForecast: committedNet,
      isFinished: false,
      isBeforeStart: true,
      daysToStart,
      isEarlyStage: false,
      statusLevel: over ? "danger" : "ok",
      statusLabel: over ? "開始前・予定が予算超過" : `開始まであと${daysToStart}日`,
    };
  }

  const dailyPace = settledNet / elapsedDays;
  const linearForecast = isFinished ? settledNet : Math.max(0, dailyPace * totalDays);

  // ハイブリッド予測：事前見積なしの「突発・日次確定支出」のみを日割り外挿し、予定込み合計へ加算
  const unplannedSettledNet = activeTx
    .filter((tx) => tx.status === "settled" && tx.plannedAmount === null)
    .reduce((sum, tx) => sum + getSignedAmount(tx), 0);

  const unplannedDailyPace = unplannedSettledNet > 0 ? unplannedSettledNet / elapsedDays : 0;
  const isEarlyStage = !isFinished && elapsedDays < 3 && elapsedRatePct < 20;

  const hybridForecast = isFinished
    ? settledNet
    : isEarlyStage
      ? committedNet
      : Math.round(committedNet + unplannedDailyPace * remainingDays);

  let statusLevel: "ok" | "warn" | "danger" = "ok";
  let statusLabel = "順調なペース";

  if (isFinished) {
    if (settledNet > effectiveBudget) {
      statusLevel = "danger";
      statusLabel = "期間終了・予算超過";
    } else {
      statusLevel = "ok";
      statusLabel = "期間終了・予算内";
    }
  } else if (committedNet > effectiveBudget) {
    statusLevel = "danger";
    statusLabel = "予定込みで予算超過";
  } else if (isEarlyStage) {
    statusLevel = "ok";
    statusLabel = "計測中（初期段階）";
  } else if (hybridForecast > effectiveBudget) {
    statusLevel = "danger";
    statusLabel = "超過見込みペース";
  } else if (
    committedRatePct >= project.warnThresholdPct ||
    settledRatePct > elapsedRatePct + 12
  ) {
    statusLevel = "warn";
    statusLabel = "ややハイペース";
  }

  return {
    visible: true,
    elapsedDays,
    totalDays,
    remainingDays,
    elapsedRatePct,
    settledRatePct,
    committedRatePct,
    dailyPace,
    safePerRemainingDay,
    hybridForecast,
    linearForecast: Math.round(linearForecast),
    isFinished,
    isBeforeStart: false,
    daysToStart: 0,
    isEarlyStage,
    statusLevel,
    statusLabel,
  };
}

// ===== 累計バーンアップ時系列データ生成 =====

export function buildBurnUpPoints(
  project: Project,
  effectiveBudget: number,
  activeTx: Transaction[],
  todayDate?: Date,
): BurnUpPoint[] {
  if (!project.startDate || !project.endDate) return [];

  const start = parseLocalDate(project.startDate);
  const end = parseLocalDate(project.endDate);
  const totalDays = diffDays(start, end);
  if (!Number.isFinite(totalDays) || totalDays < 0) return [];

  const today = todayDate ? new Date(todayDate.getTime()) : new Date();
  today.setHours(0, 0, 0, 0);
  const todayStr = toDateStr(today);

  // 最大16ポイントに均等サンプリング（開始日・今日・終了日を必ず含む）
  const maxIntervals = 14;
  const step = Math.max(1, Math.ceil(totalDays / maxIntervals));
  const dateSet = new Set<string>();
  dateSet.add(project.startDate);
  for (let offset = step; offset < totalDays; offset += step) {
    dateSet.add(toDateStr(addDays(start, offset)));
  }
  dateSet.add(project.endDate);
  if (todayStr >= project.startDate && todayStr <= project.endDate) {
    dateSet.add(todayStr);
  }

  const dates = Array.from(dateSet).sort();

  return dates.map((d) => {
    const dt = parseLocalDate(d);
    const ratio = totalDays === 0 ? 1 : Math.min(1, Math.max(0, diffDays(start, dt) / totalDays));
    const idealCumulative = Math.round(effectiveBudget * ratio);

    let settledSum = 0;
    let committedSum = 0;
    for (const tx of activeTx) {
      if (tx.date <= d) {
        const signed = getSignedAmount(tx);
        committedSum += signed;
        if (tx.status === "settled") {
          settledSum += signed;
        }
      }
    }

    return {
      date: d,
      label: formatMonthDay(d),
      idealCumulative,
      settledCumulative: d <= todayStr ? Math.max(0, settledSum) : null,
      committedCumulative: Math.max(0, committedSum),
      budgetLine: effectiveBudget,
    };
  });
}

// ===== プロジェクト統合サマリー算出 =====

export function calculateProjectSummary(
  project: Project,
  categories: Category[],
  transactions: Transaction[],
  revisions: BudgetRevision[],
  todayDate?: Date,
): ProjectSummary {
  const activeCategories = categories
    .filter((c) => c.deletedAt === null)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ja"));

  const activeTx = transactions.filter((t) => t.deletedAt === null);

  const revisionTotal = revisions.reduce((sum, r) => sum + (Number(r.deltaAmount) || 0), 0);
  const effectiveBudget = Math.max(0, project.initialBudget + revisionTotal);

  let settledExpense = 0;
  let settledRefund = 0;
  let plannedExpense = 0;
  let plannedRefund = 0;
  let varianceTotal = 0;
  let varianceCount = 0;

  for (const tx of activeTx) {
    const amt = getEffectiveAmount(tx);
    if (tx.status === "settled") {
      if (tx.kind === "refund") settledRefund += amt;
      else settledExpense += amt;

      const v = getTransactionVariance(tx);
      if (v !== null) {
        varianceTotal += v;
        varianceCount += 1;
      }
    } else {
      if (tx.kind === "refund") plannedRefund += amt;
      else plannedExpense += amt;
    }
  }

  const settledNet = settledExpense - settledRefund;
  const plannedNet = plannedExpense - plannedRefund;
  const committedNet = settledNet + plannedNet;

  const remainingAfterSettled = effectiveBudget - settledNet;
  const remainingAfterCommitted = effectiveBudget - committedNet;

  const settledRatePct = effectiveBudget > 0 ? (settledNet / effectiveBudget) * 100 : 0;
  const committedRatePct = effectiveBudget > 0 ? (committedNet / effectiveBudget) * 100 : 0;

  const gaugeLevel = getGaugeLevel(
    committedRatePct,
    project.warnThresholdPct,
    project.dangerThresholdPct,
  );
  const settledLevel = getGaugeLevel(
    settledRatePct,
    project.warnThresholdPct,
    project.dangerThresholdPct,
  );

  // カテゴリ別集計
  const catMap = new Map<string, Category>();
  activeCategories.forEach((c) => catMap.set(c.id, c));

  const bucketMap = new Map<string, CategorySummary>();
  activeCategories.forEach((c) => {
    bucketMap.set(c.id, {
      categoryId: c.id,
      name: c.name,
      color: c.colorToken,
      budgetLimit: c.budgetLimit,
      settledNet: 0,
      plannedNet: 0,
      totalNet: 0,
      variance: 0,
      ratePct: c.budgetLimit !== null ? 0 : null,
      level: "accent",
      count: 0,
    });
  });

  const ensureUncategorized = (): CategorySummary => {
    const key = "__uncategorized__";
    let entry = bucketMap.get(key);
    if (!entry) {
      entry = {
        categoryId: null,
        name: UNCATEGORIZED_LABEL,
        color: UNCATEGORIZED_COLOR,
        budgetLimit: null,
        settledNet: 0,
        plannedNet: 0,
        totalNet: 0,
        variance: 0,
        ratePct: null,
        level: "accent",
        count: 0,
      };
      bucketMap.set(key, entry);
    }
    return entry;
  };

  for (const tx of activeTx) {
    const key = tx.categoryId && catMap.has(tx.categoryId) ? tx.categoryId : null;
    const target = key ? bucketMap.get(key)! : ensureUncategorized();
    const signed = getSignedAmount(tx);
    if (tx.status === "settled") {
      target.settledNet += signed;
    } else {
      target.plannedNet += signed;
    }
    target.totalNet += signed;
    target.count += 1;

    const v = getTransactionVariance(tx);
    if (v !== null) target.variance += v;
  }

  const categorySummaries = Array.from(bucketMap.values()).map((c) => {
    const ratePct =
      c.budgetLimit !== null
        ? c.budgetLimit > 0
          ? (c.totalNet / c.budgetLimit) * 100
          : c.totalNet > 0
            ? 100
            : 0
        : null;
    const level =
      ratePct !== null
        ? getGaugeLevel(ratePct, project.warnThresholdPct, project.dangerThresholdPct)
        : "accent";
    return { ...c, ratePct, level };
  });

  // 直近の予定支出（日付昇順）
  const upcomingPlanned = activeTx
    .filter((tx) => tx.status === "planned")
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));

  const pace = calculatePaceMetrics(
    project,
    effectiveBudget,
    activeTx,
    settledNet,
    committedNet,
    todayDate,
  );

  const burnUpPoints = buildBurnUpPoints(project, effectiveBudget, activeTx, todayDate);

  return {
    effectiveBudget,
    revisionTotal,
    settledExpense,
    settledRefund,
    settledNet,
    plannedExpense,
    plannedRefund,
    plannedNet,
    committedNet,
    remainingAfterSettled,
    remainingAfterCommitted,
    settledRatePct,
    committedRatePct,
    gaugeLevel,
    settledLevel,
    varianceTotal,
    varianceCount,
    upcomingPlanned,
    categorySummaries,
    pace,
    burnUpPoints,
  };
}

// ===== What-if シミュレーター用純粋関数 =====

export interface WhatIfResult {
  projectedCommitted: number;
  projectedRemaining: number;
  projectedRatePct: number;
  projectedSafePerDay: number | null;
  remainingDays: number;
}

export function simulateWhatIf(
  summary: ProjectSummary,
  extraSpend: number,
  extraDays: number,
): WhatIfResult {
  const projectedCommitted = summary.committedNet + extraSpend;
  const projectedRemaining = summary.effectiveBudget - projectedCommitted;
  const projectedRatePct =
    summary.effectiveBudget > 0 ? (projectedCommitted / summary.effectiveBudget) * 100 : 0;
  const remainingDays = Math.max(0, summary.pace.remainingDays + extraDays);
  const projectedSafePerDay =
    summary.pace.visible && remainingDays > 0
      ? projectedRemaining <= 0
        ? 0
        : Math.floor(projectedRemaining / remainingDays)
      : null;

  return {
    projectedCommitted,
    projectedRemaining,
    projectedRatePct,
    projectedSafePerDay,
    remainingDays,
  };
}
