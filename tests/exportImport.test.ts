import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "../src/data/db";
import {
  confirmPlannedTransaction,
  createProject,
  createTransaction,
  importBackupJsonText,
  migrateLegacyLocalStorageIfNeeded,
  restoreTransaction,
  softDeleteTransaction,
} from "../src/data/repositories";
import { buildProjectCsv, csvCell, parseBackupJson } from "../src/domain/exportImport";

describe("exportImport（CSV & v2自動移行）", () => {
  it("CSVの数式インジェクション対策とBOM付きUTF-8出力が機能する", () => {
    expect(csvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(csvCell("+100")).toBe("'+100");
    expect(csvCell(1200)).toBe("1200");

    const csv = buildProjectCsv(
      [{ id: "c1", projectId: "p1", name: "食費", colorToken: "#2D6A4F", budgetLimit: null, sortOrder: 0, updatedAt: "", deletedAt: null }],
      [
        {
          id: "t1",
          projectId: "p1",
          categoryId: "c1",
          kind: "expense",
          status: "settled",
          date: "2026-12-01",
          plannedAmount: 5000,
          actualAmount: 4200,
          title: "=危険メモ",
          memo: "A,B",
          payerTag: "自分",
          receiptId: null,
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
          deletedAt: null,
        },
      ],
    );
    expect(csv.startsWith("\uFEFF日付,種別,ステータス,金額,予定額,実支払額,予実差額,用途,カテゴリ,支払者,メモ\r\n")).toBe(true);
    expect(csv).toContain("4200,5000,4200,-800,'=危険メモ,食費,自分,\"A,B\"");
  });

  it("既存v2バックアップJSONを無欠損でv3正規化データへ移行する", () => {
    const v2Json = JSON.stringify({
      app: "budgetApp",
      version: 2,
      exportedAt: "2026-11-30T00:00:00Z",
      store: {
        currentProjectId: "legacy_p1",
        projects: [
          {
            id: "legacy_p1",
            name: "ベビー用品準備",
            startDate: "2026-11-15",
            endDate: "2027-03-31",
            totalBudget: 100000,
            categories: ["チャイルドシート", "日用品"],
            categoryBudgets: { チャイルドシート: 40000 },
            thresholds: { warning: 75, danger: 95 },
            expenses: [
              { id: "e1", date: "2026-11-20", amount: 35000, purpose: "シート予約", category: "チャイルドシート", status: "planned", memo: "店舗A" },
              { id: "e2", date: "2026-11-21", amount: 1500, purpose: "ガーゼ", category: "未分類" },
            ],
          },
        ],
      },
    });

    const parsed = parseBackupJson(v2Json);
    expect(parsed.sourceVersion).toBe(2);
    expect(parsed.projects).toHaveLength(1);
    expect(parsed.projects[0].name).toBe("ベビー用品準備");
    expect(parsed.projects[0].warnThresholdPct).toBe(75);
    expect(parsed.categories).toHaveLength(2);
    expect(parsed.categories[0].budgetLimit).toBe(40000);
    expect(parsed.transactions).toHaveLength(2);

    const plannedTx = parsed.transactions.find((t) => t.title === "シート予約")!;
    expect(plannedTx.status).toBe("planned");
    expect(plannedTx.plannedAmount).toBe(35000);
    expect(plannedTx.actualAmount).toBeNull();
    expect(plannedTx.categoryId).toBe(parsed.categories[0].id);

    const uncatTx = parsed.transactions.find((t) => t.title === "ガーゼ")!;
    expect(uncatTx.status).toBe("settled");
    expect(uncatTx.actualAmount).toBe(1500);
    expect(uncatTx.categoryId).toBeNull();
  });
});

describe("IndexedDB リポジトリ統合テスト", () => {
  beforeEach(async () => {
    await Promise.all([
      db.projects.clear(),
      db.categories.clear(),
      db.transactions.clear(),
      db.budgetRevisions.clear(),
      db.receipts.clear(),
      db.meta.clear(),
    ]);
  });

  it("プロジェクト作成→予定登録→予実差付き確定→ゴミ箱削除＆復元が正しく動作する", async () => {
    const project = await createProject({
      name: "沖縄旅行",
      templateKey: "travel",
      startDate: "2026-12-01",
      endDate: "2026-12-10",
      initialBudget: 180000,
    });

    const cats = await db.categories.where("projectId").equals(project.id).toArray();
    expect(cats.length).toBeGreaterThan(0);

    const planned = await createTransaction({
      projectId: project.id,
      categoryId: cats[0].id,
      kind: "expense",
      status: "planned",
      date: "2026-12-05",
      amount: 45000,
      title: "航空券",
    });

    const confirmed = await confirmPlannedTransaction(planned.id, 41200, "2026-12-04");
    expect(confirmed?.variance).toBe(-3800);

    const saved = await db.transactions.get(planned.id);
    expect(saved?.status).toBe("settled");
    expect(saved?.plannedAmount).toBe(45000);
    expect(saved?.actualAmount).toBe(41200);

    await softDeleteTransaction(planned.id);
    expect((await db.transactions.get(planned.id))?.deletedAt).not.toBeNull();

    await restoreTransaction(planned.id);
    expect((await db.transactions.get(planned.id))?.deletedAt).toBeNull();
  });

  it("v2バックアップ文字列をそのままIndexedDBへ復元できる", async () => {
    const v2Json = JSON.stringify({
      projects: [
        {
          id: "p_old",
          name: "引っ越し",
          totalBudget: 300000,
          categories: ["家具"],
          expenses: [{ date: "2026-12-01", amount: 50000, purpose: "ソファ", category: "家具" }],
        },
      ],
    });
    const res = await importBackupJsonText(v2Json, "replace");
    expect(res.sourceVersion).toBe(2);
    expect(res.projectCount).toBe(1);
    expect(await db.projects.count()).toBe(1);
    expect(await db.transactions.count()).toBe(1);
  });

  it("既存v2のlocalStorageデータを初回起動時に自動でIndexedDBへ移行し、2回目は重複しない", async () => {
    const store = new Map<string, string>();
    const prevDescriptor = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, String(v)); },
        removeItem: (k: string) => { store.delete(k); },
        clear: () => { store.clear(); },
      },
    });

    try {
      window.localStorage.setItem(
        "budgetApp.store.v2",
        JSON.stringify({
          currentProjectId: "p_v2",
          projects: [
            {
              id: "p_v2",
              name: "家族旅行v2",
              startDate: "2026-12-01",
              endDate: "2026-12-10",
              totalBudget: 120000,
              categories: ["交通費", "宿泊費"],
              categoryBudgets: { 宿泊費: 60000 },
              thresholds: { warning: 80, danger: 100 },
              expenses: [
                { id: "e1", date: "2026-12-02", amount: 32000, purpose: "ホテル予約", category: "宿泊費", status: "planned" },
                { id: "e2", date: "2026-12-01", amount: 15000, purpose: "新幹線", category: "交通費", status: "paid" },
              ],
            },
          ],
        }),
      );

      const first = await migrateLegacyLocalStorageIfNeeded();
      expect(first.migrated).toBe(true);
      expect(first.projectCount).toBe(1);
      expect(first.txCount).toBe(2);
      expect(await db.projects.count()).toBe(1);
      expect(await db.transactions.count()).toBe(2);
      // 安全のため元のlocalStorageデータは保持されていること
      expect(window.localStorage.getItem("budgetApp.store.v2")).not.toBeNull();

      // 2回目は二重移行されないこと
      const second = await migrateLegacyLocalStorageIfNeeded();
      expect(second.migrated).toBe(false);
      expect(await db.projects.count()).toBe(1);
    } finally {
      window.localStorage.clear();
      if (prevDescriptor) {
        Object.defineProperty(window, "localStorage", prevDescriptor);
      }
    }
  });
});
