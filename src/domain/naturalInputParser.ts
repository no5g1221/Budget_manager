import { addDays, formatMonthDay, toDateStr } from "./budgetCalculator";
import { PAYER_PRESETS } from "./templates";
import type { Category, NaturalParseResult, TransactionKind, TransactionStatus } from "./types";

// ===== 安全な簡易四則演算パーサー（eval不使用） =====

export function normalizeHalfWidth(input: string): string {
  return input
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[＋]/g, "+")
    .replace(/[－−]/g, "-")
    .replace(/[×✕＊]/g, "*")
    .replace(/[÷／]/g, "/")
    .replace(/[，、]/g, ",")
    .replace(/[．]/g, ".")
    .replace(/[￥¥]/g, "¥")
    .replace(/\u3000/g, " ");
}

// +, -, *, / を演算子優先順位付きで安全に評価し、正の整数（丸め後）を返す
export function evaluateSafeExpression(expr: string): number | null {
  const cleaned = normalizeHalfWidth(expr).replace(/[,¥円\s]/g, "");
  if (!cleaned || !/^[0-9.+\-*/]+$/.test(cleaned)) return null;

  // トークン化
  const tokens: (number | string)[] = [];
  let i = 0;
  while (i < cleaned.length) {
    const ch = cleaned[i];
    if ("+-*/".includes(ch)) {
      // 先頭または演算子直後の単項マイナスは不許可にして誤パースを防止
      if (tokens.length === 0 || typeof tokens[tokens.length - 1] === "string") {
        return null;
      }
      tokens.push(ch);
      i++;
    } else {
      let numStr = "";
      let dotCount = 0;
      while (i < cleaned.length && /[0-9.]/.test(cleaned[i])) {
        if (cleaned[i] === ".") dotCount++;
        numStr += cleaned[i];
        i++;
      }
      if (dotCount > 1 || numStr === ".") return null;
      const val = Number(numStr);
      if (!Number.isFinite(val)) return null;
      tokens.push(val);
    }
  }

  if (tokens.length === 0 || typeof tokens[tokens.length - 1] === "string") return null;

  // 乗除を先に計算
  const pass1: (number | string)[] = [tokens[0]];
  for (let idx = 1; idx < tokens.length; idx += 2) {
    const op = tokens[idx] as string;
    const rhs = tokens[idx + 1] as number;
    if (op === "*" || op === "/") {
      const lhs = pass1.pop() as number;
      if (op === "/" && rhs === 0) return null;
      pass1.push(op === "*" ? lhs * rhs : lhs / rhs);
    } else {
      pass1.push(op, rhs);
    }
  }

  // 加減を計算
  let acc = pass1[0] as number;
  for (let idx = 1; idx < pass1.length; idx += 2) {
    const op = pass1[idx] as string;
    const rhs = pass1[idx + 1] as number;
    acc = op === "+" ? acc + rhs : acc - rhs;
  }

  if (!Number.isFinite(acc) || acc <= 0) return null;
  return Math.round(acc);
}

// ===== カテゴリ自動マッチング用の一般同義語辞書 =====

const CATEGORY_HINTS: Record<string, string[]> = {
  交通: ["新幹線", "電車", "バス", "飛行機", "航空", "タクシー", "高速", "ガソリン", "レンタカー", "切符", "suica", "駐車場"],
  宿泊: ["ホテル", "旅館", "宿", "民宿", "エアビー", "チェックイン"],
  食事: ["ランチ", "ディナー", "朝食", "カフェ", "レストラン", "弁当", "飲み物", "お茶", "ケーキ", "外食", "居酒屋", "スーパー"],
  お土産: ["土産", "みやげ", "ギフト", "菓子折"],
  ベビー: ["ベビーカー", "チャイルドシート", "抱っこ紐", "ベビーベッド", "哺乳瓶"],
  日用品: ["おむつ", "オムツ", "おしりふき", "洗剤", "ティッシュ", "消耗品", "ドラッグストア"],
  家具: ["テーブル", "ソファ", "椅子", "チェア", "棚", "収納", "カーテン", "ベッド", "ニトリ", "ikea"],
  家電: ["冷蔵庫", "洗濯機", "電子レンジ", "エアコン", "掃除機", "ドライヤー", "テレビ"],
  資材: ["木材", "合板", "ペンキ", "塗料", "工具", "ホームセンター", "ネジ", "壁紙"],
  プレゼント: ["ギフト", "花束", "おもちゃ", "誕生日", "贈り物"],
};

const WEEKDAY_MAP: Record<string, number> = {
  日: 0,
  月: 1,
  火: 2,
  水: 3,
  木: 4,
  金: 5,
  土: 6,
};

const PLANNED_KEYWORDS = ["予定", "見積", "見積もり", "見積り", "見込み", "予約済", "予約"];
const REFUND_KEYWORDS = ["援助", "お祝い", "お祝い金", "祝儀", "返金", "割り勘", "割勘", "戻入", "もどり", "補助金", "助成金", "回収", "キャッシュバック"];

// ===== 日本語自然文クイック入力パーサー（完全オフライン） =====

export function parseNaturalInput(
  rawText: string,
  categories: Category[],
  todayDate?: Date,
): NaturalParseResult {
  const today = todayDate ? new Date(todayDate.getTime()) : new Date();
  today.setHours(0, 0, 0, 0);

  let working = normalizeHalfWidth(rawText).trim();
  let resolvedDate = toDateStr(today);
  let dateLabel = "今日";

  // 1. 日付抽出（絶対日付 → 相対日付）
  const fullDateMatch = working.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (fullDateMatch) {
    const y = Number(fullDateMatch[1]);
    const m = Number(fullDateMatch[2]);
    const d = Number(fullDateMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      resolvedDate = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      dateLabel = formatMonthDay(resolvedDate);
      working = working.replace(fullDateMatch[0], " ");
    }
  } else {
    const mdSlashMatch = working.match(/(?:^|\s)(\d{1,2})\/(\d{1,2})(?=\s|$)/);
    const mdKanjiMatch = working.match(/(\d{1,2})月(\d{1,2})日/);
    if (mdSlashMatch || mdKanjiMatch) {
      const m = Number((mdSlashMatch || mdKanjiMatch)![1]);
      const d = Number((mdSlashMatch || mdKanjiMatch)![2]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        resolvedDate = `${today.getFullYear()}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        dateLabel = formatMonthDay(resolvedDate);
        working = working.replace((mdSlashMatch || mdKanjiMatch)![0], " ");
      }
    } else if (/一昨日|おととい/.test(working)) {
      resolvedDate = toDateStr(addDays(today, -2));
      dateLabel = "一昨日";
      working = working.replace(/一昨日|おととい/, " ");
    } else if (/昨日|きのう/.test(working)) {
      resolvedDate = toDateStr(addDays(today, -1));
      dateLabel = "昨日";
      working = working.replace(/昨日|きのう/, " ");
    } else if (/明後日|あさって/.test(working)) {
      resolvedDate = toDateStr(addDays(today, 2));
      dateLabel = "明後日";
      working = working.replace(/明後日|あさって/, " ");
    } else if (/明日|あした/.test(working)) {
      resolvedDate = toDateStr(addDays(today, 1));
      dateLabel = "明日";
      working = working.replace(/明日|あした/, " ");
    } else if (/今日|きょう/.test(working)) {
      resolvedDate = toDateStr(today);
      dateLabel = "今日";
      working = working.replace(/今日|きょう/, " ");
    } else {
      const nextWeekDay = working.match(/来週([日月火水木金土])(?:曜(?:日)?)?/);
      if (nextWeekDay) {
        const targetDow = WEEKDAY_MAP[nextWeekDay[1]];
        const currentDow = today.getDay();
        // 来週の該当曜日（最低4〜13日先、月曜始まり基準）
        const daysToNextMonday = ((8 - currentDow) % 7) || 7;
        const offsetFromMonday = (targetDow + 6) % 7;
        const targetDate = addDays(today, daysToNextMonday + offsetFromMonday);
        resolvedDate = toDateStr(targetDate);
        dateLabel = `来週${nextWeekDay[1]} (${formatMonthDay(resolvedDate)})`;
        working = working.replace(nextWeekDay[0], " ");
      }
    }
  }

  // 2. ステータス（予定 / 確定）・種別（支出 / もどり・援助）の抽出
  let status: TransactionStatus = "settled";
  for (const kw of PLANNED_KEYWORDS) {
    if (working.includes(kw)) {
      status = "planned";
      working = working.replace(kw, " ");
      break;
    }
  }

  let kind: TransactionKind = "expense";
  for (const kw of REFUND_KEYWORDS) {
    if (working.includes(kw)) {
      kind = "refund";
      // 「両親からお祝い」などの文脈を壊さないよう、単独トークンのときのみ削除
      working = working.replace(new RegExp(`(^|\\s)${kw}(?=\\s|$)`), " ");
      break;
    }
  }

  // 3. 支払者タグの抽出（単独トークン一致）
  let payerTag: string | null = null;
  for (const payer of PAYER_PRESETS) {
    const re = new RegExp(`(^|\\s)${payer}(?=\\s|$)`);
    if (re.test(working)) {
      payerTag = payer;
      working = working.replace(re, " ");
      break;
    }
  }

  // 4. 金額・簡易数式の抽出（優先順: 「万」表記 → 数式 → 円/¥付き → 単独数値）
  let amount: number | null = null;
  let amountExpression: string | null = null;

  const manMatch = working.match(/(?:¥)?(\d+(?:\.\d+)?)万(?:円)?/);
  if (manMatch) {
    const val = Math.round(Number(manMatch[1]) * 10000);
    if (Number.isFinite(val) && val > 0) {
      amount = val;
      amountExpression = manMatch[0];
      working = working.replace(manMatch[0], " ");
    }
  }

  if (amount === null) {
    // 四則演算（例: 1980*2, 1500+800）
    const exprMatch = working.match(/(?:¥)?(\d[\d,]*(?:\.\d+)?(?:\s*[+\-*/]\s*\d[\d,]*(?:\.\d+)?)+)(?:円)?/);
    if (exprMatch) {
      const evaluated = evaluateSafeExpression(exprMatch[1]);
      if (evaluated !== null) {
        amount = evaluated;
        amountExpression = exprMatch[1].replace(/\s+/g, "");
        working = working.replace(exprMatch[0], " ");
      }
    }
  }

  if (amount === null) {
    // 税込キーワード＋金額（例: 税込1000円 -> そのまま1000円、税抜1000円 -> 1100円）
    const taxExcludedMatch = working.match(/税抜\s*(?:¥)?(\d[\d,]*)(?:円)?/);
    if (taxExcludedMatch) {
      const base = Number(taxExcludedMatch[1].replace(/,/g, ""));
      if (Number.isFinite(base) && base > 0) {
        amount = Math.round(base * 1.1);
        amountExpression = `${base}×1.1`;
        working = working.replace(taxExcludedMatch[0], " ");
      }
    }
  }

  if (amount === null) {
    // 円・¥付き数値
    const yenMatch = working.match(/(?:¥(\d[\d,]*)|(\d[\d,]*)円)/);
    if (yenMatch) {
      const numStr = (yenMatch[1] || yenMatch[2]).replace(/,/g, "");
      const val = Number(numStr);
      if (Number.isFinite(val) && val > 0) {
        amount = Math.round(val);
        amountExpression = yenMatch[0];
        working = working.replace(yenMatch[0], " ");
      }
    }
  }

  if (amount === null) {
    // 単独の数値（カンマあり/なし、2桁以上または先頭+付き）
    const bareMatch = working.match(/(?:^|\s)\+?(\d[\d,]*)(?=\s|$)/);
    if (bareMatch) {
      const val = Number(bareMatch[1].replace(/,/g, ""));
      if (Number.isFinite(val) && val > 0) {
        amount = Math.round(val);
        amountExpression = bareMatch[1];
        working = working.replace(bareMatch[0], " ");
      }
    }
  }

  // 5. カテゴリ自動マッチング
  const activeCategories = categories.filter((c) => c.deletedAt === null);
  let matchedCategory: Category | null = null;

  // (a) トークン単位での直接一致・部分一致（長い名前優先）
  const sortedCats = activeCategories.slice().sort((a, b) => b.name.length - a.name.length);
  const tokens = working.split(/\s+/).filter(Boolean);

  for (const cat of sortedCats) {
    const exactIdx = tokens.findIndex(
      (t) => t === cat.name || (t.length >= 2 && cat.name.includes(t)),
    );
    if (exactIdx !== -1) {
      matchedCategory = cat;
      // 完全にカテゴリ名そのものか末尾トークンの場合のみタイトルから除外
      if (tokens[exactIdx] === cat.name || (exactIdx === tokens.length - 1 && tokens.length > 1)) {
        tokens.splice(exactIdx, 1);
      }
      break;
    }
  }

  // (b) 見つからなければ同義語ヒントから推定（用途文字列は消さない）
  const remainingText = tokens.join(" ").toLowerCase();
  if (!matchedCategory && remainingText) {
    for (const [hintGroup, keywords] of Object.entries(CATEGORY_HINTS)) {
      if (keywords.some((kw) => remainingText.includes(kw.toLowerCase()))) {
        const candidate = activeCategories.find((c) => c.name.includes(hintGroup));
        if (candidate) {
          matchedCategory = candidate;
          break;
        }
      }
    }
  }

  // 6. 用途文字列のクリーンアップ
  const title = tokens
    .join(" ")
    .replace(/^税込\s*/, "")
    .replace(/\s+/g, " ")
    .trim();

  const confidence: NaturalParseResult["confidence"] =
    amount !== null && title.length > 0
      ? "high"
      : amount !== null || title.length > 0
        ? "medium"
        : "low";

  return {
    rawText,
    date: resolvedDate,
    dateLabel,
    amount,
    amountExpression,
    title,
    categoryId: matchedCategory ? matchedCategory.id : null,
    categoryName: matchedCategory ? matchedCategory.name : null,
    kind,
    status,
    payerTag,
    confidence,
  };
}
