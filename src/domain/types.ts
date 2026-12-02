// ===== ドメインモデル型定義（ローカルファースト＆将来同期対応） =====

export type ProjectStatus = "active" | "upcoming" | "archived";
export type TransactionKind = "expense" | "refund";
export type TransactionStatus = "planned" | "settled";
export type ThemeMode = "system" | "light" | "dark";

export type TemplateKey =
  | "travel"
  | "baby"
  | "moving"
  | "renovation"
  | "celebration"
  | "custom";

export interface Project {
  id: string;
  name: string;
  templateKey: TemplateKey;
  status: ProjectStatus;
  startDate: string | null; // YYYY-MM-DD
  endDate: string | null;   // YYYY-MM-DD
  initialBudget: number;
  warnThresholdPct: number;
  dangerThresholdPct: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Category {
  id: string;
  projectId: string;
  name: string;
  colorToken: string;
  budgetLimit: number | null;
  sortOrder: number;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Transaction {
  id: string;
  projectId: string;
  categoryId: string | null; // null は「未分類」
  kind: TransactionKind;     // expense: 支出, refund: もどり・援助（お祝い金・割り勘・補助金等）
  status: TransactionStatus; // planned: 予定（見積）, settled: 確定（支払済）
  date: string;              // YYYY-MM-DD
  plannedAmount: number | null; // 予定時の見積額（確定後も保持して予実差を算出）
  actualAmount: number | null;  // 確定時の実支払額（予定中は null）
  title: string;
  memo: string;
  payerTag: string | null;   // 任意：支払者メモ（自分 / パートナー / 共通 等）
  receiptId: string | null;  // 添付レシート画像への参照ID
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface BudgetRevision {
  id: string;
  projectId: string;
  date: string; // YYYY-MM-DD
  deltaAmount: number; // 増額は正、減額は負
  reason: string;
  createdAt: string;
}

export interface ReceiptBlob {
  id: string;
  projectId: string;
  mimeType: string;
  fullImage: Blob;
  thumbnailImage: Blob;
  byteSize: number;
  createdAt: string;
}

export interface AppMeta {
  key: string;
  value: string;
}

// ===== 集計・分析用モデル =====

export type GaugeLevel = "accent" | "warn" | "danger";

export interface CategorySummary {
  categoryId: string | null;
  name: string;
  color: string;
  budgetLimit: number | null;
  settledNet: number;
  plannedNet: number;
  totalNet: number;
  variance: number; // 予実差額（マイナス＝節約、プラス＝超過）
  ratePct: number | null;
  level: GaugeLevel;
  count: number;
}

export interface PaceMetrics {
  visible: boolean;
  elapsedDays: number;
  totalDays: number;
  remainingDays: number;
  elapsedRatePct: number;
  settledRatePct: number;
  committedRatePct: number;
  dailyPace: number; // 1日あたりの確定消費ペース
  safePerRemainingDay: number | null; // 残り1日あたりの安全予算
  hybridForecast: number; // ハイブリッド着地予測（確定 + 予定 + 日常ペース外挿）
  linearForecast: number; // 単純線形着地予測
  isFinished: boolean;
  isBeforeStart: boolean;
  daysToStart: number;
  isEarlyStage: boolean;
  statusLevel: "ok" | "warn" | "danger";
  statusLabel: string;
}

export interface BurnUpPoint {
  date: string; // YYYY-MM-DD
  label: string; // M/D
  idealCumulative: number;
  settledCumulative: number | null; // 未来日は null
  committedCumulative: number; // 確定＋予定の累計
  budgetLine: number;
}

export interface ProjectSummary {
  effectiveBudget: number;
  revisionTotal: number;
  settledExpense: number;
  settledRefund: number;
  settledNet: number;
  plannedExpense: number;
  plannedRefund: number;
  plannedNet: number;
  committedNet: number; // 確定純支出 + 予定純支出
  remainingAfterSettled: number;
  remainingAfterCommitted: number;
  settledRatePct: number;
  committedRatePct: number;
  gaugeLevel: GaugeLevel;
  settledLevel: GaugeLevel;
  varianceTotal: number; // 予定→確定済みの合計予実差額（マイナス＝節約）
  varianceCount: number;
  upcomingPlanned: Transaction[];
  categorySummaries: CategorySummary[];
  pace: PaceMetrics;
  burnUpPoints: BurnUpPoint[];
}

// ===== 自然文クイック入力のパース結果 =====

export interface NaturalParseResult {
  rawText: string;
  date: string;
  dateLabel: string;
  amount: number | null;
  amountExpression: string | null;
  title: string;
  categoryId: string | null;
  categoryName: string | null;
  kind: TransactionKind;
  status: TransactionStatus;
  payerTag: string | null;
  confidence: "high" | "medium" | "low";
}

// ===== バックアップ・移行スキーマ =====

export interface SerializedReceipt {
  id: string;
  projectId: string;
  mimeType: string;
  fullDataUrl: string;
  thumbnailDataUrl: string;
  byteSize: number;
  createdAt: string;
}

export interface BackupPayloadV3 {
  app: "yosanNote";
  version: 3;
  exportedAt: string;
  includesReceipts: boolean;
  currentProjectId: string | null;
  projects: Project[];
  categories: Category[];
  transactions: Transaction[];
  budgetRevisions: BudgetRevision[];
  receipts?: SerializedReceipt[];
}
