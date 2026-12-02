import { generateUuid, parseBackupJson } from "../domain/exportImport";
import { CATEGORY_PALETTE, getTemplateByKey, UNCATEGORIZED_LABEL } from "../domain/templates";
import type {
  BackupPayloadV3,
  BudgetRevision,
  Category,
  Project,
  ProjectStatus,
  ReceiptBlob,
  SerializedReceipt,
  TemplateKey,
  ThemeMode,
  Transaction,
  TransactionKind,
  TransactionStatus,
} from "../domain/types";
import { db } from "./db";
import { blobToDataUrl, compressReceiptImage, dataUrlToBlob } from "./imageCompressor";

const META_CURRENT_PROJECT = "currentProjectId";
const META_THEME = "themeMode";
const META_LAST_BACKUP_AT = "lastBackupAt";
const META_LAST_BACKUP_TX_COUNT = "lastBackupTxCount";
const META_MIGRATED_LEGACY_AT = "migratedFromLegacyAt";

const LEGACY_V2_STORAGE_KEY = "budgetApp.store.v2";
const LEGACY_V1_STORAGE_KEY = "budgetApp.project.v1";

const TRASH_RETENTION_DAYS = 30;

// ===== メタ設定 =====

export async function getMetaValue(key: string): Promise<string | null> {
  const row = await db.meta.get(key);
  return row ? row.value : null;
}

export async function setMetaValue(key: string, value: string): Promise<void> {
  await db.meta.put({ key, value });
}

export async function getCurrentProjectId(): Promise<string | null> {
  return getMetaValue(META_CURRENT_PROJECT);
}

export async function setCurrentProjectId(projectId: string | null): Promise<void> {
  if (projectId === null) {
    await db.meta.delete(META_CURRENT_PROJECT);
  } else {
    await setMetaValue(META_CURRENT_PROJECT, projectId);
  }
}

export async function getThemeMode(): Promise<ThemeMode> {
  const val = await getMetaValue(META_THEME);
  if (val === "light" || val === "dark" || val === "system") return val;
  return "system";
}

export async function setThemeMode(mode: ThemeMode): Promise<void> {
  await setMetaValue(META_THEME, mode);
}

// ===== プロジェクト CRUD =====

export interface CreateProjectInput {
  name: string;
  templateKey: TemplateKey;
  startDate: string | null;
  endDate: string | null;
  initialBudget: number;
  status?: ProjectStatus;
  useTemplateCategories?: boolean;
}

export async function createProject(input: CreateProjectInput): Promise<Project> {
  const now = new Date().toISOString();
  const id = generateUuid();
  const today = now.slice(0, 10);

  const inferredStatus: ProjectStatus =
    input.status ??
    (input.startDate && input.startDate > today ? "upcoming" : "active");

  const project: Project = {
    id,
    name: input.name.trim(),
    templateKey: input.templateKey,
    status: inferredStatus,
    startDate: input.startDate || null,
    endDate: input.endDate || null,
    initialBudget: Math.max(0, Math.round(input.initialBudget)),
    warnThresholdPct: 80,
    dangerThresholdPct: 100,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  const template = getTemplateByKey(input.templateKey);
  const categories: Category[] =
    input.useTemplateCategories !== false
      ? template.categories.map((catName, idx) => ({
          id: generateUuid(),
          projectId: id,
          name: catName,
          colorToken: CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length],
          budgetLimit: null,
          sortOrder: idx,
          updatedAt: now,
          deletedAt: null,
        }))
      : [];

  await db.transaction("rw", [db.projects, db.categories, db.meta], async () => {
    await db.projects.add(project);
    if (categories.length > 0) {
      await db.categories.bulkAdd(categories);
    }
    await db.meta.put({ key: META_CURRENT_PROJECT, value: id });
  });

  return project;
}

export async function updateProject(
  projectId: string,
  patch: Partial<
    Pick<
      Project,
      "name" | "status" | "startDate" | "endDate" | "initialBudget" | "warnThresholdPct" | "dangerThresholdPct"
    >
  >,
): Promise<void> {
  await db.projects.update(projectId, {
    ...patch,
    updatedAt: new Date().toISOString(),
  });
}

// 既存プロジェクトの構成（カテゴリ・上限予算）をテンプレートとして複製
export async function duplicateProject(sourceProjectId: string, newName: string): Promise<Project> {
  const source = await db.projects.get(sourceProjectId);
  if (!source) throw new Error("複製元のプロジェクトが見つかりません。");

  const sourceCats = (await db.categories.where("projectId").equals(sourceProjectId).toArray())
    .filter((c) => c.deletedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const now = new Date().toISOString();
  const newId = generateUuid();

  const cloned: Project = {
    ...source,
    id: newId,
    name: newName.trim() || `${source.name}（コピー）`,
    status: "active",
    startDate: null,
    endDate: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  const clonedCats: Category[] = sourceCats.map((c, idx) => ({
    ...c,
    id: generateUuid(),
    projectId: newId,
    sortOrder: idx,
    updatedAt: now,
    deletedAt: null,
  }));

  await db.transaction("rw", [db.projects, db.categories, db.meta], async () => {
    await db.projects.add(cloned);
    if (clonedCats.length > 0) await db.categories.bulkAdd(clonedCats);
    await db.meta.put({ key: META_CURRENT_PROJECT, value: newId });
  });

  return cloned;
}

// プロジェクトをゴミ箱へ移動（論理削除）
export async function softDeleteProject(projectId: string): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction("rw", [db.projects, db.meta], async () => {
    await db.projects.update(projectId, { deletedAt: now, updatedAt: now });
    const current = await db.meta.get(META_CURRENT_PROJECT);
    if (current?.value === projectId) {
      const remaining = (await db.projects.toArray()).filter(
        (p) => p.deletedAt === null && p.id !== projectId,
      );
      if (remaining.length > 0) {
        await db.meta.put({ key: META_CURRENT_PROJECT, value: remaining[0].id });
      } else {
        await db.meta.delete(META_CURRENT_PROJECT);
      }
    }
  });
}

export async function restoreProject(projectId: string): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction("rw", [db.projects, db.meta], async () => {
    await db.projects.update(projectId, { deletedAt: null, updatedAt: now });
    await db.meta.put({ key: META_CURRENT_PROJECT, value: projectId });
  });
}

export async function permanentlyDeleteProject(projectId: string): Promise<void> {
  await db.transaction(
    "rw",
    [db.projects, db.categories, db.transactions, db.budgetRevisions, db.receipts],
    async () => {
      await db.receipts.where("projectId").equals(projectId).delete();
      await db.budgetRevisions.where("projectId").equals(projectId).delete();
      await db.transactions.where("projectId").equals(projectId).delete();
      await db.categories.where("projectId").equals(projectId).delete();
      await db.projects.delete(projectId);
    },
  );
}

// ===== カテゴリ CRUD =====

export async function addCategory(projectId: string, name: string, colorToken?: string): Promise<Category> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("カテゴリ名を入力してください。");
  if (trimmed === UNCATEGORIZED_LABEL) {
    throw new Error(`「${UNCATEGORIZED_LABEL}」はシステム予約名のため使用できません。`);
  }

  const existing = (await db.categories.where("projectId").equals(projectId).toArray()).filter(
    (c) => c.deletedAt === null,
  );
  if (existing.some((c) => c.name === trimmed)) {
    throw new Error("同じ名前のカテゴリが既に存在します。");
  }

  const now = new Date().toISOString();
  const cat: Category = {
    id: generateUuid(),
    projectId,
    name: trimmed,
    colorToken: colorToken || CATEGORY_PALETTE[existing.length % CATEGORY_PALETTE.length],
    budgetLimit: null,
    sortOrder: existing.length,
    updatedAt: now,
    deletedAt: null,
  };

  await db.categories.add(cat);
  return cat;
}

export async function updateCategory(
  categoryId: string,
  patch: Partial<Pick<Category, "name" | "colorToken" | "budgetLimit" | "sortOrder">>,
): Promise<void> {
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim();
    if (!trimmed) throw new Error("カテゴリ名を入力してください。");
    if (trimmed === UNCATEGORIZED_LABEL) {
      throw new Error(`「${UNCATEGORIZED_LABEL}」は使用できません。`);
    }
    const target = await db.categories.get(categoryId);
    if (target) {
      const siblings = (await db.categories.where("projectId").equals(target.projectId).toArray()).filter(
        (c) => c.deletedAt === null && c.id !== categoryId,
      );
      if (siblings.some((c) => c.name === trimmed)) {
        throw new Error("同じ名前のカテゴリが既に存在します。");
      }
    }
    patch.name = trimmed;
  }

  await db.categories.update(categoryId, {
    ...patch,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteCategory(categoryId: string): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction("rw", [db.categories, db.transactions], async () => {
    await db.categories.update(categoryId, { deletedAt: now, updatedAt: now });
    // 参照していた明細は未分類（null）へ安全に付け替え
    const linked = await db.transactions.where("categoryId").equals(categoryId).toArray();
    for (const tx of linked) {
      await db.transactions.update(tx.id, { categoryId: null, updatedAt: now });
    }
  });
}

// ===== 予算増減履歴 CRUD =====

export async function addBudgetRevision(
  projectId: string,
  date: string,
  deltaAmount: number,
  reason: string,
): Promise<BudgetRevision> {
  const rev: BudgetRevision = {
    id: generateUuid(),
    projectId,
    date,
    deltaAmount: Math.round(deltaAmount),
    reason: reason.trim() || (deltaAmount >= 0 ? "予算追加" : "予算見直し"),
    createdAt: new Date().toISOString(),
  };
  await db.budgetRevisions.add(rev);
  return rev;
}

export async function deleteBudgetRevision(revisionId: string): Promise<void> {
  await db.budgetRevisions.delete(revisionId);
}

// ===== 明細（Transaction）＆レシート CRUD =====

export interface CreateTransactionInput {
  projectId: string;
  categoryId: string | null;
  kind: TransactionKind;
  status: TransactionStatus;
  date: string;
  amount: number;
  title: string;
  memo?: string;
  payerTag?: string | null;
  receiptFile?: File | Blob | null;
}

export async function createTransaction(input: CreateTransactionInput): Promise<Transaction> {
  const now = new Date().toISOString();
  const rounded = Math.max(1, Math.round(input.amount));
  let receiptRecord: ReceiptBlob | null = null;

  if (input.receiptFile) {
    const compressed = await compressReceiptImage(input.receiptFile);
    receiptRecord = {
      id: generateUuid(),
      projectId: input.projectId,
      mimeType: compressed.mimeType,
      fullImage: compressed.fullImage,
      thumbnailImage: compressed.thumbnailImage,
      byteSize: compressed.byteSize,
      createdAt: now,
    };
  }

  const tx: Transaction = {
    id: generateUuid(),
    projectId: input.projectId,
    categoryId: input.categoryId,
    kind: input.kind,
    status: input.status,
    date: input.date,
    plannedAmount: input.status === "planned" ? rounded : null,
    actualAmount: input.status === "settled" ? rounded : null,
    title: input.title.trim() || "明細",
    memo: (input.memo || "").trim(),
    payerTag: input.payerTag ? input.payerTag.trim() : null,
    receiptId: receiptRecord ? receiptRecord.id : null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  await db.transaction("rw", [db.transactions, db.receipts], async () => {
    if (receiptRecord) await db.receipts.add(receiptRecord);
    await db.transactions.add(tx);
  });

  return tx;
}

export interface UpdateTransactionInput {
  categoryId?: string | null;
  kind?: TransactionKind;
  status?: TransactionStatus;
  date?: string;
  plannedAmount?: number | null;
  actualAmount?: number | null;
  title?: string;
  memo?: string;
  payerTag?: string | null;
  newReceiptFile?: File | Blob | null;
  removeReceipt?: boolean;
}

export async function updateTransaction(
  txId: string,
  input: UpdateTransactionInput,
): Promise<void> {
  const existing = await db.transactions.get(txId);
  if (!existing) return;

  const now = new Date().toISOString();
  let nextReceiptId = existing.receiptId;
  let newReceiptRecord: ReceiptBlob | null = null;
  let receiptToDelete: string | null = null;

  if (input.removeReceipt && existing.receiptId) {
    receiptToDelete = existing.receiptId;
    nextReceiptId = null;
  }

  if (input.newReceiptFile) {
    const compressed = await compressReceiptImage(input.newReceiptFile);
    if (existing.receiptId) receiptToDelete = existing.receiptId;
    newReceiptRecord = {
      id: generateUuid(),
      projectId: existing.projectId,
      mimeType: compressed.mimeType,
      fullImage: compressed.fullImage,
      thumbnailImage: compressed.thumbnailImage,
      byteSize: compressed.byteSize,
      createdAt: now,
    };
    nextReceiptId = newReceiptRecord.id;
  }

  await db.transaction("rw", [db.transactions, db.receipts], async () => {
    if (receiptToDelete) await db.receipts.delete(receiptToDelete);
    if (newReceiptRecord) await db.receipts.add(newReceiptRecord);
    await db.transactions.update(txId, {
      categoryId: input.categoryId !== undefined ? input.categoryId : existing.categoryId,
      kind: input.kind ?? existing.kind,
      status: input.status ?? existing.status,
      date: input.date ?? existing.date,
      plannedAmount: input.plannedAmount !== undefined ? input.plannedAmount : existing.plannedAmount,
      actualAmount: input.actualAmount !== undefined ? input.actualAmount : existing.actualAmount,
      title: input.title !== undefined ? input.title.trim() || existing.title : existing.title,
      memo: input.memo !== undefined ? input.memo.trim() : existing.memo,
      payerTag: input.payerTag !== undefined ? input.payerTag : existing.payerTag,
      receiptId: nextReceiptId,
      updatedAt: now,
    });
  });
}

// 予定（planned）を確定（settled）へ変換（元の予定額 plannedAmount を残したまま actualAmount を記録）
export async function confirmPlannedTransaction(
  txId: string,
  actualAmount: number,
  date?: string,
  receiptFile?: File | Blob | null,
): Promise<{ plannedAmount: number; actualAmount: number; variance: number } | null> {
  const existing = await db.transactions.get(txId);
  if (!existing || existing.status !== "planned") return null;

  const basePlanned = existing.plannedAmount ?? existing.actualAmount ?? 0;
  const roundedActual = Math.max(1, Math.round(actualAmount));

  await updateTransaction(txId, {
    status: "settled",
    plannedAmount: basePlanned,
    actualAmount: roundedActual,
    date: date || existing.date,
    newReceiptFile: receiptFile ?? null,
  });

  const rawDiff = roundedActual - basePlanned;
  const variance = existing.kind === "refund" ? -rawDiff : rawDiff;
  return { plannedAmount: basePlanned, actualAmount: roundedActual, variance };
}

// 確定から予定へ戻す（Undo用）
export async function revertToPlanned(txId: string): Promise<void> {
  const existing = await db.transactions.get(txId);
  if (!existing) return;
  const fallbackPlanned = existing.plannedAmount ?? existing.actualAmount ?? 0;
  await db.transactions.update(txId, {
    status: "planned",
    plannedAmount: fallbackPlanned,
    actualAmount: null,
    updatedAt: new Date().toISOString(),
  });
}

// 予定明細を一括確定（予定額＝実支払額として確定）
export async function bulkConfirmPlanned(txIds: string[]): Promise<number> {
  const now = new Date().toISOString();
  let count = 0;
  await db.transaction("rw", [db.transactions], async () => {
    for (const id of txIds) {
      const tx = await db.transactions.get(id);
      if (tx && tx.status === "planned" && tx.deletedAt === null) {
        const amt = tx.plannedAmount ?? tx.actualAmount ?? 0;
        await db.transactions.update(id, {
          status: "settled",
          plannedAmount: amt,
          actualAmount: amt,
          updatedAt: now,
        });
        count++;
      }
    }
  });
  return count;
}

export async function softDeleteTransaction(txId: string): Promise<void> {
  const now = new Date().toISOString();
  await db.transactions.update(txId, { deletedAt: now, updatedAt: now });
}

export async function restoreTransaction(txId: string): Promise<void> {
  await db.transactions.update(txId, {
    deletedAt: null,
    updatedAt: new Date().toISOString(),
  });
}

export async function permanentlyDeleteTransaction(txId: string): Promise<void> {
  const tx = await db.transactions.get(txId);
  await db.transaction("rw", [db.transactions, db.receipts], async () => {
    if (tx?.receiptId) await db.receipts.delete(tx.receiptId);
    await db.transactions.delete(txId);
  });
}

// 30日経過したゴミ箱アイテムを自動整理
export async function purgeExpiredTrash(): Promise<void> {
  const cutoff = Date.now() - TRASH_RETENTION_DAYS * 86_400_000;
  const deletedProjects = (await db.projects.toArray()).filter(
    (p) => p.deletedAt !== null && new Date(p.deletedAt).getTime() < cutoff,
  );
  for (const p of deletedProjects) {
    await permanentlyDeleteProject(p.id);
  }

  const deletedTx = (await db.transactions.toArray()).filter(
    (t) => t.deletedAt !== null && new Date(t.deletedAt).getTime() < cutoff,
  );
  for (const t of deletedTx) {
    await permanentlyDeleteTransaction(t.id);
  }
}

// ===== バックアップ出力・復元（軽量 / 画像込み / v2自動移行） =====

export async function exportBackupPayload(includeReceipts: boolean): Promise<BackupPayloadV3> {
  const nowIso = new Date().toISOString();
  const [projects, categories, transactions, budgetRevisions, currentProjectId] = await Promise.all([
    db.projects.toArray(),
    db.categories.toArray(),
    db.transactions.toArray(),
    db.budgetRevisions.toArray(),
    getCurrentProjectId(),
  ]);

  let receipts: SerializedReceipt[] | undefined;
  if (includeReceipts) {
    const rawReceipts = await db.receipts.toArray();
    receipts = await Promise.all(
      rawReceipts.map(async (r) => ({
        id: r.id,
        projectId: r.projectId,
        mimeType: r.mimeType,
        fullDataUrl: await blobToDataUrl(r.fullImage),
        thumbnailDataUrl: await blobToDataUrl(r.thumbnailImage),
        byteSize: r.byteSize,
        createdAt: r.createdAt,
      })),
    );
  }

  const activeTxCount = transactions.filter((t) => t.deletedAt === null).length;
  await setMetaValue(META_LAST_BACKUP_AT, nowIso);
  await setMetaValue(META_LAST_BACKUP_TX_COUNT, String(activeTxCount));

  return {
    app: "yosanNote",
    version: 3,
    exportedAt: nowIso,
    includesReceipts: includeReceipts,
    currentProjectId,
    projects,
    categories,
    transactions,
    budgetRevisions,
    receipts,
  };
}

export async function importBackupJsonText(
  jsonText: string,
  mode: "replace" | "merge" = "replace",
): Promise<{ sourceVersion: 2 | 3; projectCount: number; txCount: number; receiptCount: number }> {
  const parsed = parseBackupJson(jsonText);
  const receiptRecords: ReceiptBlob[] = parsed.receipts.map((r) => {
    const fullBlob = dataUrlToBlob(r.fullDataUrl);
    const thumbBlob = r.thumbnailDataUrl ? dataUrlToBlob(r.thumbnailDataUrl) : fullBlob;
    return {
      id: r.id,
      projectId: r.projectId,
      mimeType: r.mimeType || fullBlob.type,
      fullImage: fullBlob,
      thumbnailImage: thumbBlob,
      byteSize: fullBlob.size + thumbBlob.size,
      createdAt: r.createdAt || new Date().toISOString(),
    };
  });

  const nowIso = new Date().toISOString();

  await db.transaction(
    "rw",
    [db.projects, db.categories, db.transactions, db.budgetRevisions, db.receipts, db.meta],
    async () => {
      if (mode === "replace") {
        await Promise.all([
          db.projects.clear(),
          db.categories.clear(),
          db.transactions.clear(),
          db.budgetRevisions.clear(),
          db.receipts.clear(),
        ]);
      }

      if (parsed.projects.length > 0) await db.projects.bulkPut(parsed.projects);
      if (parsed.categories.length > 0) await db.categories.bulkPut(parsed.categories);
      if (parsed.transactions.length > 0) await db.transactions.bulkPut(parsed.transactions);
      if (parsed.budgetRevisions.length > 0) await db.budgetRevisions.bulkPut(parsed.budgetRevisions);
      if (receiptRecords.length > 0) await db.receipts.bulkPut(receiptRecords);

      if (parsed.currentProjectId) {
        await db.meta.put({ key: META_CURRENT_PROJECT, value: parsed.currentProjectId });
      }
      await db.meta.put({ key: META_LAST_BACKUP_AT, value: nowIso });
      await db.meta.put({
        key: META_LAST_BACKUP_TX_COUNT,
        value: String(parsed.transactions.filter((t) => t.deletedAt === null).length),
      });
    },
  );

  return {
    sourceVersion: parsed.sourceVersion,
    projectCount: parsed.projects.length,
    txCount: parsed.transactions.length,
    receiptCount: receiptRecords.length,
  };
}

// バックアップリマインダー判定
export async function evaluateBackupReminder(
  totalActiveTxCount: number,
  nowMs = Date.now(),
): Promise<{ show: boolean; message: string }> {
  const lastBackupAt = await getMetaValue(META_LAST_BACKUP_AT);
  const lastCountRaw = await getMetaValue(META_LAST_BACKUP_TX_COUNT);
  const lastCount = Number(lastCountRaw) || 0;

  if (!lastBackupAt && totalActiveTxCount >= 10) {
    return {
      show: true,
      message: `明細が ${totalActiveTxCount} 件になりました。万が一に備えてバックアップ保存をおすすめします。`,
    };
  }
  if (lastBackupAt) {
    const days = (nowMs - new Date(lastBackupAt).getTime()) / 86_400_000;
    if (days >= 14 && totalActiveTxCount > lastCount) {
      return {
        show: true,
        message: `前回のバックアップから ${Math.floor(days)} 日経っています。最新データを保存しておくと安心です。`,
      };
    }
  }
  return { show: false, message: "" };
}

// ===== 既存v2/v1 localStorage からの起動時シームレス自動移行 =====
// IndexedDB が空のときだけ実行し、元の localStorage データは安全のため削除せず保持する
export async function migrateLegacyLocalStorageIfNeeded(): Promise<{
  migrated: boolean;
  projectCount: number;
  txCount: number;
}> {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
    return { migrated: false, projectCount: 0, txCount: 0 };
  }

  const alreadyMigrated = await getMetaValue(META_MIGRATED_LEGACY_AT);
  if (alreadyMigrated) {
    return { migrated: false, projectCount: 0, txCount: 0 };
  }

  const existingProjectCount = await db.projects.count();
  if (existingProjectCount > 0) {
    return { migrated: false, projectCount: 0, txCount: 0 };
  }

  try {
    let rawJsonToImport: string | null = null;

    const v2Raw = window.localStorage.getItem(LEGACY_V2_STORAGE_KEY);
    if (v2Raw) {
      rawJsonToImport = v2Raw;
    } else {
      const v1Raw = window.localStorage.getItem(LEGACY_V1_STORAGE_KEY);
      if (v1Raw) {
        const legacyProject = JSON.parse(v1Raw) as Record<string, unknown>;
        if (legacyProject && typeof legacyProject === "object") {
          rawJsonToImport = JSON.stringify({
            projects: [legacyProject],
            currentProjectId: typeof legacyProject.id === "string" ? legacyProject.id : null,
          });
        }
      }
    }

    if (!rawJsonToImport) {
      return { migrated: false, projectCount: 0, txCount: 0 };
    }

    const res = await importBackupJsonText(rawJsonToImport, "replace");
    await setMetaValue(META_MIGRATED_LEGACY_AT, new Date().toISOString());
    return {
      migrated: true,
      projectCount: res.projectCount,
      txCount: res.txCount,
    };
  } catch (err) {
    console.warn("既存localStorageデータの自動移行をスキップしました:", err);
    return { migrated: false, projectCount: 0, txCount: 0 };
  }
}
