import Dexie, { type Table } from "dexie";
import type {
  AppMeta,
  BudgetRevision,
  Category,
  Project,
  ReceiptBlob,
  Transaction,
} from "../domain/types";

// IndexedDB スキーマ（ローカルファースト・将来同期拡張対応）
export class YosanNoteDB extends Dexie {
  projects!: Table<Project, string>;
  categories!: Table<Category, string>;
  transactions!: Table<Transaction, string>;
  budgetRevisions!: Table<BudgetRevision, string>;
  receipts!: Table<ReceiptBlob, string>;
  meta!: Table<AppMeta, string>;

  constructor(name = "YosanNoteV3DB") {
    super(name);
    this.version(1).stores({
      projects: "id, status, deletedAt, updatedAt",
      categories: "id, projectId, sortOrder, deletedAt",
      transactions: "id, projectId, categoryId, status, kind, date, deletedAt, updatedAt",
      budgetRevisions: "id, projectId, date",
      receipts: "id, projectId, createdAt",
      meta: "key",
    });
  }
}

export const db = new YosanNoteDB();

// ブラウザによる自動ストレージ削除を防ぐため永続化をリクエスト
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.persist === "function") {
      return await navigator.storage.persist();
    }
  } catch {
    // 非対応環境は無視
  }
  return false;
}

export interface StorageUsageSummary {
  receiptCount: number;
  receiptBytes: number;
  estimatedQuotaBytes: number | null;
  estimatedUsageBytes: number | null;
}

export async function getStorageUsageSummary(): Promise<StorageUsageSummary> {
  const allReceipts = await db.receipts.toArray();
  const receiptBytes = allReceipts.reduce((sum, r) => sum + (r.byteSize || 0), 0);

  let estimatedQuotaBytes: number | null = null;
  let estimatedUsageBytes: number | null = null;
  try {
    if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.estimate === "function") {
      const est = await navigator.storage.estimate();
      estimatedQuotaBytes = est.quota ?? null;
      estimatedUsageBytes = est.usage ?? null;
    }
  } catch {
    // 非対応環境は無視
  }

  return {
    receiptCount: allReceipts.length,
    receiptBytes,
    estimatedQuotaBytes,
    estimatedUsageBytes,
  };
}
