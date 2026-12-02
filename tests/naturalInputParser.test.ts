import { describe, expect, it } from "vitest";
import { evaluateSafeExpression, parseNaturalInput } from "../src/domain/naturalInputParser";
import type { Category } from "../src/domain/types";

const categories: Category[] = [
  { id: "c_mat", projectId: "p1", name: "資材・設備", colorToken: "#2D6A4F", budgetLimit: null, sortOrder: 0, updatedAt: "", deletedAt: null },
  { id: "c_hotel", projectId: "p1", name: "宿泊費", colorToken: "#2563EB", budgetLimit: null, sortOrder: 1, updatedAt: "", deletedAt: null },
  { id: "c_daily", projectId: "p1", name: "日用品・消耗品", colorToken: "#D97706", budgetLimit: null, sortOrder: 2, updatedAt: "", deletedAt: null },
  { id: "c_food", projectId: "p1", name: "食事", colorToken: "#DC2626", budgetLimit: null, sortOrder: 3, updatedAt: "", deletedAt: null },
];

describe("evaluateSafeExpression", () => {
  it("四則演算と全角数字を安全に評価する", () => {
    expect(evaluateSafeExpression("1980×2")).toBe(3960);
    expect(evaluateSafeExpression("1,500 + 800")).toBe(2300);
    expect(evaluateSafeExpression("1000 + 500 * 2")).toBe(2000);
    expect(evaluateSafeExpression("１２０００")).toBe(12000);
  });

  it("ゼロ除算や不正な文字列にはnullを返す", () => {
    expect(evaluateSafeExpression("100/0")).toBeNull();
    expect(evaluateSafeExpression("alert(1)")).toBeNull();
    expect(evaluateSafeExpression("")).toBeNull();
  });
});

describe("parseNaturalInput", () => {
  // 2026-12-02 は水曜日
  const wednesday = new Date("2026-12-02T10:00:00");

  it("昨日・金額・カテゴリ部分一致を正確に抽出する", () => {
    const res = parseNaturalInput("昨日 ホームセンター 木材 3500円 資材", categories, wednesday);
    expect(res.date).toBe("2026-12-01");
    expect(res.amount).toBe(3500);
    expect(res.title).toBe("ホームセンター 木材");
    expect(res.categoryId).toBe("c_mat");
    expect(res.status).toBe("settled");
    expect(res.kind).toBe("expense");
  });

  it("来週金曜・万表記・予定・同義語カテゴリ推定を解析する", () => {
    const res = parseNaturalInput("来週金曜 ホテル代 2.4万 予定", categories, wednesday);
    expect(res.date).toBe("2026-12-11");
    expect(res.amount).toBe(24000);
    expect(res.title).toBe("ホテル代");
    expect(res.categoryId).toBe("c_hotel");
    expect(res.status).toBe("planned");
  });

  it("M/D日付・もどり/援助キーワードを解析する", () => {
    const res = parseNaturalInput("3/15 両親からお祝い 3万円 援助", categories, wednesday);
    expect(res.date).toBe("2026-03-15");
    expect(res.amount).toBe(30000);
    expect(res.kind).toBe("refund");
    expect(res.title).toBe("両親からお祝い");
  });

  it("乗算式・支払者タグ・同義語カテゴリ推定を解析する", () => {
    const res = parseNaturalInput("おむつ 1980×2 パートナー", categories, wednesday);
    expect(res.date).toBe("2026-12-02");
    expect(res.amount).toBe(3960);
    expect(res.categoryId).toBe("c_daily");
    expect(res.payerTag).toBe("パートナー");
  });
});
