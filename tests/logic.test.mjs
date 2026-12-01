import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Logic = require("../logic.js");
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("normalizeProject", () => {
  it("正常なプロジェクトと旧データ（status欠損）を正しく正規化する", () => {
    const normalized = Logic.normalizeProject({
      id: "p1",
      name: "ベビー用品",
      startDate: "2026-11-15",
      endDate: "2027-03-31",
      totalBudget: 100000,
      categories: ["チャイルドシート", 123, "日用品"],
      categoryBudgets: { "チャイルドシート": "40000", "不正": -100, "文字": "abc" },
      thresholds: { warning: 75, danger: 95 },
      expenses: [
        { id: "e1", date: "2026-11-20", amount: 35000, purpose: "シート", category: "チャイルドシート", status: "planned" },
        { id: "e2", date: "2026-11-21", amount: "1200", purpose: "おむつ" },
        { id: "bad", date: 123, amount: 500 }
      ]
    });

    assert.equal(normalized.id, "p1");
    assert.equal(normalized.totalBudget, 100000);
    assert.deepEqual(normalized.categories, ["チャイルドシート", "日用品"]);
    assert.deepEqual(normalized.categoryBudgets, { "チャイルドシート": 40000 });
    assert.deepEqual(normalized.thresholds, { warning: 75, danger: 95 });
    assert.equal(normalized.expenses.length, 2);
    assert.equal(normalized.expenses[0].status, "planned");
    assert.equal(normalized.expenses[1].status, "paid");
    assert.equal(normalized.expenses[1].category, Logic.UNCATEGORIZED);
    assert.equal(normalized.expenses[1].amount, 1200);
  });

  it("改ざんされた閾値文字列や負の総予算を安全なデフォルトへフォールバックする", () => {
    const normalized = Logic.normalizeProject({
      name: "テスト",
      totalBudget: -500,
      thresholds: { warning: "<img src=x onerror=alert(1)>", danger: "100" }
    });
    assert.equal(normalized.totalBudget, 0);
    assert.deepEqual(normalized.thresholds, { warning: 80, danger: 100 });
  });

  it("nameが無い不正オブジェクトはnullを返す", () => {
    assert.equal(Logic.normalizeProject(null), null);
    assert.equal(Logic.normalizeProject({ totalBudget: 1000 }), null);
  });
});

describe("csvCell / buildExpensesCsv", () => {
  it("数式インジェクション先頭文字を無害化し、数値はそのまま出力する", () => {
    assert.equal(Logic.csvCell("=1+1"), "'=1+1");
    assert.equal(Logic.csvCell("+SUM(A1:A2)"), "'+SUM(A1:A2)");
    assert.equal(Logic.csvCell("-100"), "'-100");
    assert.equal(Logic.csvCell("@cmd"), "'@cmd");
    assert.equal(Logic.csvCell(35000), "35000");
    assert.equal(Logic.csvCell('メモ,"引用"'), '"メモ,""引用"""');
  });

  it("BOM付きUTF-8で日付昇順のCSVを生成する", () => {
    const csv = Logic.buildExpensesCsv({
      name: "テスト",
      expenses: [
        { id: "2", date: "2026-11-20", amount: 35000, purpose: "=危険", category: "育児", status: "planned", memo: "" },
        { id: "1", date: "2026-11-15", amount: 1500, purpose: "哺乳瓶", category: "育児", status: "paid", memo: "A,B" }
      ]
    });
    assert.ok(csv.startsWith("\uFEFF日付,金額,用途,カテゴリ,ステータス,メモ\r\n"));
    const lines = csv.slice(1).split("\r\n");
    assert.equal(lines.length, 3);
    assert.equal(lines[1], '2026-11-15,1500,哺乳瓶,育児,確定,"A,B"');
    assert.equal(lines[2], "2026-11-20,35000,'=危険,育児,予定,");
  });
});

describe("calculatePaceMetrics", () => {
  const baseProject = {
    startDate: "2026-11-15",
    endDate: "2027-03-31",
    totalBudget: 100000
  };

  it("開始1日目に予定支出のみある場合、消化ペースが暴騰せず確定支出なしと表示する", () => {
    const today = new Date("2026-11-15T12:00:00");
    const m = Logic.calculatePaceMetrics(baseProject, 0, 35000, 0, 35, today);
    assert.equal(m.visible, true);
    assert.equal(m.elapsedDays, 1);
    assert.equal(m.totalDays, 137);
    assert.equal(m.perDayText, "¥0 /日");
    assert.equal(m.forecastText, "確定支出なし（予定あり）");
    assert.equal(m.statusClass, "ok");
    assert.equal(m.hasPlanned, true);
    assert.equal(m.allowanceText, "残り136日 / ¥477 /日");
  });

  it("初期段階（経過2日目）の確定支出ではデータ蓄積中（計測中）を返す", () => {
    const today = new Date("2026-11-16T12:00:00");
    const m = Logic.calculatePaceMetrics(baseProject, 20000, 0, 20, 20, today);
    assert.equal(m.forecastText, "データ蓄積中（計測中）");
    assert.equal(m.statusText, "データ蓄積中（初期段階）");
    assert.equal(m.statusClass, "ok");
  });

  it("通常進行中に予算超過ペースを検知する", () => {
    const shortProj = { startDate: "2026-11-01", endDate: "2026-11-10", totalBudget: 10000 };
    const today = new Date("2026-11-05T00:00:00"); // 5日目 / 10日 (50%)
    const m = Logic.calculatePaceMetrics(shortProj, 7000, 0, 70, 70, today);
    assert.equal(m.perDayText, "¥1,400 /日");
    assert.equal(m.forecastText, "¥14,000");
    assert.equal(m.forecastDanger, true);
    assert.equal(m.statusClass, "danger");
    assert.equal(m.statusText, "予算超過ペース");
  });

  it("開始日前は事前支出モードになる", () => {
    const today = new Date("2026-11-10T00:00:00");
    const m = Logic.calculatePaceMetrics(baseProject, 0, 35000, 0, 35, today);
    assert.equal(m.elapsedDays, 0);
    assert.equal(m.perDayText, "—（開始まであと5日）");
    assert.equal(m.forecastText, "予定のみ ¥35,000");
    assert.equal(m.statusText, "プロジェクト開始前");
  });

  it("期間終了後は確定実績を着地額として表示する", () => {
    const shortProj = { startDate: "2026-11-01", endDate: "2026-11-10", totalBudget: 10000 };
    const today = new Date("2026-11-15T00:00:00");
    const m = Logic.calculatePaceMetrics(shortProj, 8500, 0, 85, 85, today);
    assert.equal(m.forecastText, "¥8,500（確定）");
    assert.equal(m.statusText, "期間終了・予算内");
    assert.equal(m.allowanceText, "残り0日（残予算 ¥1,500）");
  });
});

describe("aggregateBarChartBuckets", () => {
  it("週単位で同一週の複数支出を合算し、月曜日ラベルを維持する", () => {
    const expenses = [
      { date: "2026-11-18", amount: 1000 }, // 水曜（月曜は11/16）
      { date: "2026-11-20", amount: 2500 }, // 金曜（同一週）
      { date: "2026-11-23", amount: 4000 }  // 翌週月曜
    ];
    const buckets = Logic.aggregateBarChartBuckets(expenses, "week", 8);
    assert.equal(buckets.length, 2);
    assert.equal(buckets[0].label, "11/16〜");
    assert.equal(buckets[0].total, 3500);
    assert.equal(buckets[1].label, "11/23〜");
    assert.equal(buckets[1].total, 4000);
  });

  it("直近指定件数（8区間）にトリミングする", () => {
    const expenses = Array.from({ length: 10 }, (_, i) => ({
      date: `2026-${String(i + 1).padStart(2, "0")}-10`,
      amount: (i + 1) * 100
    }));
    const buckets = Logic.aggregateBarChartBuckets(expenses, "month", 8);
    assert.equal(buckets.length, 8);
    assert.equal(buckets[0].label, "3月");
    assert.equal(buckets[7].label, "10月");
  });
});

describe("evaluateBackupReminder", () => {
  it("未バックアップで10件以上になったらリマインド表示する", () => {
    const makeStore = (n) => ({
      projects: [{ expenses: Array.from({ length: n }, () => ({ amount: 100 })) }]
    });
    assert.equal(Logic.evaluateBackupReminder(makeStore(9)).show, false);
    const res = Logic.evaluateBackupReminder(makeStore(10));
    assert.equal(res.show, true);
    assert.equal(res.reason, "initial_threshold");
  });

  it("前回バックアップから14日以上経過かつ新規支出があるときのみ表示する", () => {
    const now = new Date("2026-12-01T00:00:00Z").getTime();
    const oldBackup = new Date("2026-11-15T00:00:00Z").toISOString(); // 16日前

    // 新規支出なし -> 非表示
    assert.equal(Logic.evaluateBackupReminder({
      lastBackupAt: oldBackup,
      lastBackupExpenseCount: 10,
      projects: [{ expenses: Array.from({ length: 10 }, () => ({})) }]
    }, now).show, false);

    // 新規支出あり -> 表示
    const res = Logic.evaluateBackupReminder({
      lastBackupAt: oldBackup,
      lastBackupExpenseCount: 10,
      projects: [{ expenses: Array.from({ length: 12 }, () => ({})) }]
    }, now);
    assert.equal(res.show, true);
    assert.equal(res.reason, "stale");
  });
});

describe("静的ファイル構文・DOM ID整合性チェック", () => {
  it("index.html / logic.js / sw.js / vercel.json / manifest.json の構文が正常である", () => {
    const html = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");
    const m = html.match(/<script>\s*([\s\S]*?)<\/script>/);
    assert.ok(m, "インライン<script>が見つかりません");
    assert.doesNotThrow(() => new Function(m[1]));
    assert.doesNotThrow(() => new Function(fs.readFileSync(path.join(rootDir, "logic.js"), "utf8")));
    assert.doesNotThrow(() => new Function(fs.readFileSync(path.join(rootDir, "sw.js"), "utf8")));
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(rootDir, "vercel.json"), "utf8")));
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8")));
  });

  it("index.html 内の getElementById 参照がすべて HTML に定義されている", () => {
    const html = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");
    const scriptStart = html.indexOf("<script");
    const htmlPart = html.slice(0, scriptStart);
    const m = html.match(/<script>\s*([\s\S]*?)<\/script>/);
    const definedIds = new Set([...htmlPart.matchAll(/\bid="([^"]+)"/g)].map((x) => x[1]));
    const usedIds = [...new Set([...m[1].matchAll(/getElementById\("([^"]+)"\)/g)].map((x) => x[1]))];
    const missing = usedIds.filter((id) => !definedIds.has(id));
    assert.deepEqual(missing, [], `未定義のDOM ID参照があります: ${missing.join(", ")}`);
    assert.ok(usedIds.length > 30, "チェック対象のDOM ID数が想定より少なすぎます");
  });
});
