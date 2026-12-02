import type { TemplateKey } from "./types";

// 個人・家族イベント向けカラーパレット（温かみがあり視認性の高い10色）
export const CATEGORY_PALETTE = [
  "#2D6A4F", // ディープグリーン
  "#D97706", // アンバー
  "#2563EB", // ブルー
  "#9333EA", // パープル
  "#DC2626", // レッド
  "#0D9488", // ティール
  "#CA8A04", // オーカー
  "#DB2777", // ローズ
  "#4F46E5", // インディゴ
  "#65A30D", // オリーブ
] as const;

export const UNCATEGORIZED_COLOR = "#9CA3AF";
export const UNCATEGORIZED_LABEL = "未分類";

export const PAYER_PRESETS = ["自分", "パートナー", "共通口座"] as const;

export interface ProjectTemplate {
  key: TemplateKey;
  emoji: string;
  label: string;
  description: string;
  exampleName: string;
  suggestedBudget: number;
  categories: string[];
}

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    key: "travel",
    emoji: "✈️",
    label: "旅行・帰省",
    description: "家族旅行、帰省、レジャーの移動・宿泊・食事をまとめて管理",
    exampleName: "夏の沖縄家族旅行",
    suggestedBudget: 180000,
    categories: ["交通費", "宿泊費", "食事", "観光・体験", "お土産", "その他"],
  },
  {
    key: "baby",
    emoji: "👶",
    label: "出産・育児準備",
    description: "ベビー用品や内祝い、お祝い金（援助）も含めて把握",
    exampleName: "出産・ベビー用品準備",
    suggestedBudget: 150000,
    categories: ["大型ベビー用品", "衣類・寝具", "日用品・消耗品", "医療・手続き", "記念・内祝い", "その他"],
  },
  {
    key: "moving",
    emoji: "📦",
    label: "引っ越し・新生活",
    description: "引っ越し業者、初期費用、家具家電のまとめ買いに対応",
    exampleName: "新居への引っ越し準備",
    suggestedBudget: 500000,
    categories: ["引っ越し費用", "初期費用・契約", "家具", "家電", "日用品", "手続き・その他"],
  },
  {
    key: "renovation",
    emoji: "🏠",
    label: "リフォーム・模様替え",
    description: "DIY資材、収納家具、照明や工事費をスッキリ管理",
    exampleName: "リビング模様替え計画",
    suggestedBudget: 200000,
    categories: ["資材・設備", "家具・収納", "工事・配送", "照明・雑貨", "その他"],
  },
  {
    key: "celebration",
    emoji: "🎉",
    label: "お祝い・イベント",
    description: "誕生日、七五三、記念日、ホームパーティーの予算管理に",
    exampleName: "七五三のお祝い準備",
    suggestedBudget: 80000,
    categories: ["会場・装飾", "食事・ケーキ", "プレゼント", "衣装・写真", "その他"],
  },
  {
    key: "custom",
    emoji: "✨",
    label: "自由にカスタマイズ",
    description: "カテゴリを自分で決めたいプロジェクト向け",
    exampleName: "新しい予算プロジェクト",
    suggestedBudget: 100000,
    categories: [],
  },
];

export function getTemplateByKey(key: TemplateKey): ProjectTemplate {
  return PROJECT_TEMPLATES.find((t) => t.key === key) ?? PROJECT_TEMPLATES[PROJECT_TEMPLATES.length - 1];
}
