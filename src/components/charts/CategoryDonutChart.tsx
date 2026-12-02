import React from "react";
import { formatShortYen, formatYen } from "../../domain/budgetCalculator";
import type { CategorySummary } from "../../domain/types";

interface CategoryDonutChartProps {
  categories: CategorySummary[];
  onSelectCategory?: (categoryId: string | null) => void;
}

// カテゴリ別内訳ドーナツチャート（凡例タップで明細画面の該当カテゴリへ絞り込み遷移）
export const CategoryDonutChart: React.FC<CategoryDonutChartProps> = ({
  categories,
  onSelectCategory,
}) => {
  const positiveItems = categories
    .filter((c) => c.totalNet > 0)
    .slice()
    .sort((a, b) => b.totalNet - a.totalNet);

  const grandTotal = positiveItems.reduce((sum, c) => sum + c.totalNet, 0);

  if (grandTotal <= 0) {
    return <div className="empty-state">支出データが増えるとカテゴリ別の割合が表示されます。</div>;
  }

  const size = 136;
  const strokeWidth = 24;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  let cumulativeFraction = 0;

  return (
    <div className="donut-layout">
      <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label="カテゴリ別支出円グラフ">
          <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
            {positiveItems.map((item) => {
              const fraction = item.totalNet / grandTotal;
              const dashLength = fraction * circumference;
              const dashOffset = -cumulativeFraction * circumference;
              cumulativeFraction += fraction;
              return (
                <circle
                  key={item.categoryId ?? "__uncategorized__"}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={strokeWidth}
                  strokeDasharray={`${Math.max(0, dashLength - 1)} ${circumference}`}
                  strokeDashoffset={dashOffset}
                />
              );
            })}
          </g>
        </svg>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <span style={{ fontSize: 10, color: "var(--text-sub)" }}>見込み計</span>
          <strong className="num" style={{ fontSize: 13.5 }}>
            {formatShortYen(grandTotal)}
          </strong>
        </div>
      </div>

      <div className="donut-legend">
        {positiveItems.map((item) => {
          const pct = ((item.totalNet / grandTotal) * 100).toFixed(1);
          return (
            <button
              key={item.categoryId ?? "__uncategorized__"}
              type="button"
              className="donut-legend-row"
              onClick={() => onSelectCategory?.(item.categoryId)}
              title={`「${item.name}」の明細を見る`}
            >
              <span className="tx-dot" style={{ background: item.color }} />
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  fontWeight: 600,
                }}
              >
                {item.name}
              </span>
              <span className="num" style={{ fontWeight: 700, flexShrink: 0 }}>
                {formatYen(item.totalNet)}
              </span>
              <span className="num" style={{ color: "var(--text-sub)", width: 40, textAlign: "right", flexShrink: 0 }}>
                {pct}%
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
