import { describe, expect, it } from "vitest";
import {
  calculateProjectSummary,
  getTransactionVariance,
  simulateWhatIf,
} from "../src/domain/budgetCalculator";
import type { BudgetRevision, Category, Project, Transaction } from "../src/domain/types";

const baseProject: Project = {
  id: "p1",
  name: "出産・ベビー用品準備",
  templateKey: "baby",
  status: "active",
  startDate: "2026-11-01",
  endDate: "2026-11-30",
  initialBudget: 100000,
  warnThresholdPct: 80,
  dangerThresholdPct: 100,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
  deletedAt: null,
};

const baseCategories: Category[] = [
  {
    id: "c1",
    projectId: "p1",
    name: "大型ベビー用品",
    colorToken: "#2D6A4F",
    budgetLimit: 50000,
    sortOrder: 0,
    updatedAt: "2026-11-01T00:00:00Z",
    deletedAt: null,
  },
  {
    id: "c2",
    projectId: "p1",
    name: "日用品・消耗品",
    colorToken: "#D97706",
    budgetLimit: 20000,
    sortOrder: 1,
    updatedAt: "2026-11-01T00:00:00Z",
    deletedAt: null,
  },
];

describe("calculateProjectSummary", () => {
  it("予算増減履歴・もどり（援助）・予実差額を正確に集計する", () => {
    const revisions: BudgetRevision[] = [
      { id: "r1", projectId: "p1", date: "2026-11-05", deltaAmount: 20000, reason: "追加", createdAt: "2026-11-05T00:00:00Z" },
    ];
    const txs: Transaction[] = [
      // 予定 40,000 -> 実支払 36,000（4,000節約）
      {
        id: "t1",
        projectId: "p1",
        categoryId: "c1",
        kind: "expense",
        status: "settled",
        date: "2026-11-03",
        plannedAmount: 40000,
        actualAmount: 36000,
        title: "ベビーカー",
        memo: "",
        payerTag: "自分",
        receiptId: null,
        createdAt: "2026-11-03T00:00:00Z",
        updatedAt: "2026-11-03T00:00:00Z",
        deletedAt: null,
      },
      // 確定もどり・援助 10,000
      {
        id: "t2",
        projectId: "p1",
        categoryId: null,
        kind: "refund",
        status: "settled",
        date: "2026-11-06",
        plannedAmount: null,
        actualAmount: 10000,
        title: "両親からのお祝い",
        memo: "",
        payerTag: null,
        receiptId: null,
        createdAt: "2026-11-06T00:00:00Z",
        updatedAt: "2026-11-06T00:00:00Z",
        deletedAt: null,
      },
      // 未確定の予定 30,000
      {
        id: "t3",
        projectId: "p1",
        categoryId: "c2",
        kind: "expense",
        status: "planned",
        date: "2026-11-20",
        plannedAmount: 30000,
        actualAmount: null,
        title: "おむつまとめ買い",
        memo: "",
        payerTag: null,
        receiptId: null,
        createdAt: "2026-11-07T00:00:00Z",
        updatedAt: "2026-11-07T00:00:00Z",
        deletedAt: null,
      },
      // 予定外の日常確定支出 5,000
      {
        id: "t4",
        projectId: "p1",
        categoryId: "c2",
        kind: "expense",
        status: "settled",
        date: "2026-11-10",
        plannedAmount: null,
        actualAmount: 5000,
        title: "ガーゼ・小物",
        memo: "",
        payerTag: null,
        receiptId: null,
        createdAt: "2026-11-10T00:00:00Z",
        updatedAt: "2026-11-10T00:00:00Z",
        deletedAt: null,
      },
    ];

    const today = new Date("2026-11-10T12:00:00");
    const summary = calculateProjectSummary(baseProject, baseCategories, txs, revisions, today);

    // 実効総予算 = 100,000 + 20,000 = 120,000
    expect(summary.effectiveBudget).toBe(120000);
    // 確定純支出 = (36,000 + 5,000) - 10,000 = 31,000
    expect(summary.settledNet).toBe(31000);
    // 予定純支出 = 30,000
    expect(summary.plannedNet).toBe(30000);
    // 見込み合計 = 61,000、残予算 = 59,000
    expect(summary.committedNet).toBe(61000);
    expect(summary.remainingAfterCommitted).toBe(59000);
    // 予実差額 = -4,000（節約）
    expect(summary.varianceTotal).toBe(-4000);
    expect(summary.varianceCount).toBe(1);
    // 経過10日 / 全30日 / 残20日 -> 安全予算 = floor(59000 / 20) = 2950
    expect(summary.pace.elapsedDays).toBe(10);
    expect(summary.pace.remainingDays).toBe(20);
    expect(summary.pace.safePerRemainingDay).toBe(2950);
    // バーンアップ系列が生成されていること
    expect(summary.burnUpPoints.length).toBeGreaterThanOrEqual(4);
    expect(summary.burnUpPoints[summary.burnUpPoints.length - 1].committedCumulative).toBe(61000);
  });

  it("What-if試算スライダーが追加支出と期間延長を正しく反映する", () => {
    const today = new Date("2026-11-10T12:00:00");
    const summary = calculateProjectSummary(baseProject, baseCategories, [], [], today);
    // 残り20日、総予算100,000
    const res = simulateWhatIf(summary, 20000, 10);
    expect(res.projectedRemaining).toBe(80000);
    expect(res.remainingDays).toBe(30);
    expect(res.projectedSafePerDay).toBe(Math.floor(80000 / 30));
  });

  it("もどり・援助の予実差は予定より多くもらえた場合にマイナス（プラス効果）になる", () => {
    const tx: Transaction = {
      id: "r",
      projectId: "p1",
      categoryId: null,
      kind: "refund",
      status: "settled",
      date: "2026-11-10",
      plannedAmount: 10000,
      actualAmount: 15000,
      title: "お祝い金",
      memo: "",
      payerTag: null,
      receiptId: null,
      createdAt: "2026-11-10T00:00:00Z",
      updatedAt: "2026-11-10T00:00:00Z",
      deletedAt: null,
    };
    expect(getTransactionVariance(tx)).toBe(-5000);
  });
});
