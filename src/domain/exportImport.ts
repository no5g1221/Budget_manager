import { getEffectiveAmount, getTransactionVariance } from "./budgetCalculator";
import { CATEGORY_PALETTE, UNCATEGORIZED_LABEL } from "./templates";
import type {
  BackupPayloadV3,
  BudgetRevision,
  Category,
  Project,
  SerializedReceipt,
  Transaction,
} from "./types";

// ===== ファイル名・CSVエスケープ（既存v2のセキュリティ仕様を継承） =====

export function safeFileName(name: string): string {
  return String(name).replace(/[\\/:*?"<>|]/g, "_");
}

// Excel等でのCSV数式インジェクションを防ぎつつRFC4180準拠でエスケープ
export function csvCell(value: unknown): string {
  let s = String(value ?? "");
  if (typeof value !== "number" && /^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function buildProjectCsv(
  categories: Category[],
  transactions: Transaction[],
): string {
  const catMap = new Map<string, string>();
  categories.forEach((c) => catMap.set(c.id, c.name));

  const rows: (string | number)[][] = [
    ["日付", "種別", "ステータス", "金額", "予定額", "実支払額", "予実差額", "用途", "カテゴリ", "支払者", "メモ"],
  ];

  transactions
    .filter((t) => t.deletedAt === null)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
    .forEach((tx) => {
      const catName = (tx.categoryId && catMap.get(tx.categoryId)) || UNCATEGORIZED_LABEL;
      const variance = getTransactionVariance(tx);
      rows.push([
        tx.date,
        tx.kind === "refund" ? "もどり・援助" : "支出",
        tx.status === "planned" ? "予定" : "確定",
        getEffectiveAmount(tx),
        tx.plannedAmount ?? "",
        tx.actualAmount ?? "",
        variance ?? "",
        tx.title,
        catName,
        tx.payerTag ?? "",
        tx.memo || "",
      ]);
    });

  // Excelで文字化けしないようBOM付きUTF-8で出力
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

// ===== UUID生成ヘルパー =====

export function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "id_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
}

// ===== バックアップ読み込み＆既存v2データ自動移行 =====

interface LegacyV2Expense {
  id?: unknown;
  date?: unknown;
  amount?: unknown;
  purpose?: unknown;
  category?: unknown;
  memo?: unknown;
  status?: unknown;
}

interface LegacyV2Project {
  id?: unknown;
  name?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  totalBudget?: unknown;
  categories?: unknown;
  categoryBudgets?: unknown;
  thresholds?: { warning?: unknown; danger?: unknown };
  expenses?: unknown;
}

export interface ParsedBackupResult {
  sourceVersion: 2 | 3;
  currentProjectId: string | null;
  projects: Project[];
  categories: Category[];
  transactions: Transaction[];
  budgetRevisions: BudgetRevision[];
  receipts: SerializedReceipt[];
}

function normalizeThreshold(rawWarn: unknown, rawDanger: unknown): { warn: number; danger: number } {
  const w = Number(rawWarn);
  const d = Number(rawDanger);
  if (Number.isFinite(w) && Number.isFinite(d) && w >= 1 && d > w) {
    return { warn: Math.round(w), danger: Math.round(d) };
  }
  return { warn: 80, danger: 100 };
}

// 既存v2バックアップ（budgetApp v2）をv3正規化スキーマへ無欠損変換
export function migrateV2Backup(rawData: unknown): ParsedBackupResult {
  const obj = rawData as Record<string, unknown>;
  const rawStore = (obj && typeof obj === "object" && obj.store ? obj.store : obj) as Record<string, unknown>;
  if (!rawStore || !Array.isArray(rawStore.projects)) {
    throw new Error("v2バックアップ形式が不正です。");
  }

  const nowIso = new Date().toISOString();
  const projects: Project[] = [];
  const categories: Category[] = [];
  const transactions: Transaction[] = [];
  const oldToNewProjectId = new Map<string, string>();

  for (const rawProj of rawStore.projects as LegacyV2Project[]) {
    if (!rawProj || typeof rawProj !== "object" || typeof rawProj.name !== "string" || !rawProj.name.trim()) {
      continue;
    }

    const oldProjId = typeof rawProj.id === "string" && rawProj.id ? rawProj.id : generateUuid();
    const newProjId = generateUuid();
    oldToNewProjectId.set(oldProjId, newProjId);

    const rawBudget = Number(rawProj.totalBudget);
    const initialBudget = Number.isFinite(rawBudget) && rawBudget >= 0 ? Math.round(rawBudget) : 0;
    const { warn, danger } = normalizeThreshold(rawProj.thresholds?.warning, rawProj.thresholds?.danger);

    const project: Project = {
      id: newProjId,
      name: rawProj.name.trim(),
      templateKey: "custom",
      status: "active",
      startDate: typeof rawProj.startDate === "string" && rawProj.startDate ? rawProj.startDate : null,
      endDate: typeof rawProj.endDate === "string" && rawProj.endDate ? rawProj.endDate : null,
      initialBudget,
      warnThresholdPct: warn,
      dangerThresholdPct: danger,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    projects.push(project);

    // カテゴリ名 → UUID マップを構築
    const catNameToId = new Map<string, string>();
    const rawCatBudgets =
      rawProj.categoryBudgets && typeof rawProj.categoryBudgets === "object" && !Array.isArray(rawProj.categoryBudgets)
        ? (rawProj.categoryBudgets as Record<string, unknown>)
        : {};

    const rawCats = Array.isArray(rawProj.categories)
      ? rawProj.categories.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
      : [];

    rawCats.forEach((catName, idx) => {
      const trimmed = catName.trim();
      if (trimmed === UNCATEGORIZED_LABEL || catNameToId.has(trimmed)) return;
      const catId = generateUuid();
      catNameToId.set(trimmed, catId);
      const rawLimit = rawCatBudgets[trimmed];
      const numLimit = rawLimit !== undefined && rawLimit !== null && rawLimit !== "" ? Number(rawLimit) : NaN;
      categories.push({
        id: catId,
        projectId: newProjId,
        name: trimmed,
        colorToken: CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length],
        budgetLimit: Number.isFinite(numLimit) && numLimit >= 0 ? Math.round(numLimit) : null,
        sortOrder: idx,
        updatedAt: nowIso,
        deletedAt: null,
      });
    });

    // 支出データ変換
    const rawExpenses = Array.isArray(rawProj.expenses) ? (rawProj.expenses as LegacyV2Expense[]) : [];
    for (const rawExp of rawExpenses) {
      if (!rawExp || typeof rawExp !== "object" || typeof rawExp.date !== "string") continue;
      const numAmt = Number(rawExp.amount);
      if (!Number.isFinite(numAmt) || numAmt <= 0) continue;

      const isPlanned = rawExp.status === "planned";
      const catName = typeof rawExp.category === "string" ? rawExp.category.trim() : "";
      const categoryId = catName && catNameToId.has(catName) ? catNameToId.get(catName)! : null;
      const rounded = Math.round(numAmt);

      transactions.push({
        id: generateUuid(),
        projectId: newProjId,
        categoryId,
        kind: "expense",
        status: isPlanned ? "planned" : "settled",
        date: rawExp.date,
        plannedAmount: isPlanned ? rounded : null,
        actualAmount: isPlanned ? null : rounded,
        title: String(rawExp.purpose || "支出").trim() || "支出",
        memo: String(rawExp.memo || "").trim(),
        payerTag: null,
        receiptId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      });
    }
  }

  if (projects.length === 0) {
    throw new Error("移行可能なプロジェクトが見つかりませんでした。");
  }

  const rawCurrent = typeof rawStore.currentProjectId === "string" ? rawStore.currentProjectId : null;
  const mappedCurrent = (rawCurrent && oldToNewProjectId.get(rawCurrent)) || projects[0].id;

  return {
    sourceVersion: 2,
    currentProjectId: mappedCurrent,
    projects,
    categories,
    transactions,
    budgetRevisions: [],
    receipts: [],
  };
}

// v3 / v2 バックアップJSONを自動判別して安全に検証・パース
export function parseBackupJson(jsonText: string): ParsedBackupResult {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("バックアップファイルの形式が不正です。");
  }

  // v3形式判定
  if (parsed.app === "yosanNote" && parsed.version === 3 && Array.isArray(parsed.projects)) {
    const v3 = parsed as unknown as BackupPayloadV3;
    const nowIso = new Date().toISOString();

    const projects: Project[] = v3.projects
      .filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && p.name.trim())
      .map((p) => {
        const { warn, danger } = normalizeThreshold(p.warnThresholdPct, p.dangerThresholdPct);
        return {
          id: p.id,
          name: p.name.trim(),
          templateKey: p.templateKey || "custom",
          status: p.status === "upcoming" || p.status === "archived" ? p.status : "active",
          startDate: typeof p.startDate === "string" && p.startDate ? p.startDate : null,
          endDate: typeof p.endDate === "string" && p.endDate ? p.endDate : null,
          initialBudget: Number.isFinite(Number(p.initialBudget)) && Number(p.initialBudget) >= 0 ? Math.round(Number(p.initialBudget)) : 0,
          warnThresholdPct: warn,
          dangerThresholdPct: danger,
          createdAt: p.createdAt || nowIso,
          updatedAt: p.updatedAt || nowIso,
          deletedAt: p.deletedAt || null,
        };
      });

    if (projects.length === 0) {
      throw new Error("有効なプロジェクトが含まれていません。");
    }

    const projectIds = new Set(projects.map((p) => p.id));

    const categories: Category[] = Array.isArray(v3.categories)
      ? v3.categories
          .filter((c) => c && typeof c.id === "string" && projectIds.has(c.projectId) && typeof c.name === "string")
          .map((c, idx) => ({
            id: c.id,
            projectId: c.projectId,
            name: c.name.trim(),
            colorToken: typeof c.colorToken === "string" ? c.colorToken : CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length],
            budgetLimit: c.budgetLimit !== null && Number.isFinite(Number(c.budgetLimit)) && Number(c.budgetLimit) >= 0
              ? Math.round(Number(c.budgetLimit))
              : null,
            sortOrder: Number.isFinite(Number(c.sortOrder)) ? Number(c.sortOrder) : idx,
            updatedAt: c.updatedAt || nowIso,
            deletedAt: c.deletedAt || null,
          }))
      : [];

    const transactions: Transaction[] = Array.isArray(v3.transactions)
      ? v3.transactions
          .filter((t) => t && typeof t.id === "string" && projectIds.has(t.projectId) && typeof t.date === "string")
          .map((t) => ({
            id: t.id,
            projectId: t.projectId,
            categoryId: typeof t.categoryId === "string" ? t.categoryId : null,
            kind: t.kind === "refund" ? "refund" : "expense",
            status: t.status === "planned" ? "planned" : "settled",
            date: t.date,
            plannedAmount: t.plannedAmount !== null && Number.isFinite(Number(t.plannedAmount)) ? Math.round(Number(t.plannedAmount)) : null,
            actualAmount: t.actualAmount !== null && Number.isFinite(Number(t.actualAmount)) ? Math.round(Number(t.actualAmount)) : null,
            title: String(t.title || "").trim() || "明細",
            memo: String(t.memo || "").trim(),
            payerTag: typeof t.payerTag === "string" && t.payerTag.trim() ? t.payerTag.trim() : null,
            receiptId: typeof t.receiptId === "string" ? t.receiptId : null,
            createdAt: t.createdAt || nowIso,
            updatedAt: t.updatedAt || nowIso,
            deletedAt: t.deletedAt || null,
          }))
      : [];

    const budgetRevisions: BudgetRevision[] = Array.isArray(v3.budgetRevisions)
      ? v3.budgetRevisions
          .filter((r) => r && typeof r.id === "string" && projectIds.has(r.projectId) && Number.isFinite(Number(r.deltaAmount)))
          .map((r) => ({
            id: r.id,
            projectId: r.projectId,
            date: typeof r.date === "string" ? r.date : nowIso.slice(0, 10),
            deltaAmount: Math.round(Number(r.deltaAmount)),
            reason: String(r.reason || "").trim(),
            createdAt: r.createdAt || nowIso,
          }))
      : [];

    const receipts: SerializedReceipt[] = Array.isArray(v3.receipts)
      ? v3.receipts.filter(
          (rec) =>
            rec &&
            typeof rec.id === "string" &&
            projectIds.has(rec.projectId) &&
            typeof rec.fullDataUrl === "string" &&
            rec.fullDataUrl.startsWith("data:image/"),
        )
      : [];

    const validCurrent =
      typeof v3.currentProjectId === "string" && projectIds.has(v3.currentProjectId)
        ? v3.currentProjectId
        : projects.find((p) => p.deletedAt === null)?.id ?? projects[0].id;

    return {
      sourceVersion: 3,
      currentProjectId: validCurrent,
      projects,
      categories,
      transactions,
      budgetRevisions,
      receipts,
    };
  }

  // それ以外はv2形式として移行を試行
  return migrateV2Backup(parsed);
}
