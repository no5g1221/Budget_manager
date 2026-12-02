import React, { useState } from "react";
import { formatShortYen, formatYen } from "../../domain/budgetCalculator";
import type { BurnUpPoint } from "../../domain/types";

interface BurnUpChartProps {
  points: BurnUpPoint[];
  effectiveBudget: number;
}

// 累計バーンアップチャート（総予算・理想消化ライン・確定累計・予定込累計）
export const BurnUpChart: React.FC<BurnUpChartProps> = ({ points, effectiveBudget }) => {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  if (points.length < 2) {
    return (
      <div className="empty-state">
        開始日と終了日を設定すると、累計バーンアップ推移が表示されます。
      </div>
    );
  }

  const width = 460;
  const height = 210;
  const padL = 44;
  const padR = 14;
  const padT = 18;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const maxDataVal = Math.max(
    effectiveBudget,
    ...points.map((p) => Math.max(p.committedCumulative, p.settledCumulative ?? 0, p.idealCumulative)),
    1,
  );
  const yMax = maxDataVal * 1.12;

  const xAt = (idx: number) =>
    padL + (points.length === 1 ? 0 : (idx / (points.length - 1)) * innerW);
  const yAt = (val: number) => padT + innerH - (val / yMax) * innerH;

  const idealPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(p.idealCumulative).toFixed(1)}`)
    .join(" ");

  const committedPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(p.committedCumulative).toFixed(1)}`)
    .join(" ");

  const settledPoints = points
    .map((p, i) => ({ p, i }))
    .filter((entry) => entry.p.settledCumulative !== null);

  const settledPath = settledPoints
    .map(
      ({ p, i }, idx) =>
        `${idx === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(p.settledCumulative!).toFixed(1)}`,
    )
    .join(" ");

  const settledAreaPath =
    settledPoints.length > 0
      ? `${settledPath} L ${xAt(settledPoints[settledPoints.length - 1].i).toFixed(1)} ${(padT + innerH).toFixed(1)} L ${xAt(settledPoints[0].i).toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
      : "";

  const budgetY = yAt(effectiveBudget);
  const yTicks = [0, yMax * 0.5, effectiveBudget];
  const labelIndices = new Set([0, Math.floor((points.length - 1) / 2), points.length - 1]);

  const selected = activeIdx !== null ? points[activeIdx] : null;

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: "100%", height: "auto", display: "block" }}
        role="img"
        aria-label="累計バーンアップ推移チャート"
      >
        <defs>
          <linearGradient id="settledAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.24" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* 横グリッドとY軸ラベル */}
        {yTicks.map((val, idx) => {
          const y = yAt(val);
          return (
            <g key={idx}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="var(--border)"
                strokeWidth="1"
                strokeDasharray={idx === 2 ? "4 3" : undefined}
              />
              <text
                x={padL - 6}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="var(--text-muted)"
                className="num"
              >
                {formatShortYen(val)}
              </text>
            </g>
          );
        })}

        {/* 総予算上限ライン */}
        <line
          x1={padL}
          y1={budgetY}
          x2={width - padR}
          y2={budgetY}
          stroke="var(--danger)"
          strokeOpacity="0.65"
          strokeWidth="1.5"
          strokeDasharray="5 4"
        />
        <text
          x={width - padR}
          y={Math.max(12, budgetY - 5)}
          textAnchor="end"
          fontSize="10"
          fontWeight="700"
          fill="var(--danger)"
        >
          総予算 {formatShortYen(effectiveBudget)}
        </text>

        {/* 理想消化ライン */}
        <path
          d={idealPath}
          fill="none"
          stroke="var(--text-muted)"
          strokeWidth="1.4"
          strokeDasharray="3 4"
        />

        {/* 予定込み累計ライン */}
        <path
          d={committedPath}
          fill="none"
          stroke="var(--warn)"
          strokeWidth="2"
          strokeDasharray="5 3"
        />

        {/* 確定累計エリア＋実線 */}
        {settledAreaPath && <path d={settledAreaPath} fill="url(#settledAreaGrad)" />}
        {settledPath && (
          <path
            d={settledPath}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* インタラクティブ操作ポイント */}
        {points.map((p, i) => {
          const cx = xAt(i);
          const cy = yAt(p.settledCumulative ?? p.committedCumulative);
          const isSelected = activeIdx === i;
          return (
            <g key={p.date}>
              {isSelected && (
                <line
                  x1={cx}
                  y1={padT}
                  x2={cx}
                  y2={padT + innerH}
                  stroke="var(--accent)"
                  strokeOpacity="0.35"
                  strokeWidth="1.2"
                />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={isSelected ? 5 : 3}
                fill={p.settledCumulative !== null ? "var(--accent)" : "var(--warn)"}
                stroke="var(--surface)"
                strokeWidth="1.5"
              />
              {/* タップ判定を広げる透明ヒットエリア */}
              <rect
                x={cx - Math.max(12, innerW / points.length / 2)}
                y={padT}
                width={Math.max(24, innerW / points.length)}
                height={innerH}
                fill="transparent"
                style={{ cursor: "pointer" }}
                onMouseEnter={() => setActiveIdx(i)}
                onClick={() => setActiveIdx(isSelected ? null : i)}
              />
              {labelIndices.has(i) && (
                <text
                  x={cx}
                  y={height - 8}
                  textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}
                  fontSize="10.5"
                  fill="var(--text-sub)"
                  className="num"
                >
                  {p.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {/* 凡例＆選択日の詳細バー */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "8px 14px",
          fontSize: "11px",
          color: "var(--text-sub)",
          marginTop: "6px",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 12, height: 3, background: "var(--accent)", borderRadius: 2 }} />
          確定累計
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 12, height: 0, borderTop: "2px dashed var(--warn)" }} />
          予定込み見込み
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 12, height: 0, borderTop: "1.5px dashed var(--text-muted)" }} />
          理想ペース
        </span>
      </div>

      {selected && (
        <div
          className="num"
          style={{
            marginTop: 8,
            padding: "8px 10px",
            borderRadius: 10,
            background: "var(--bg)",
            border: "1px solid var(--border)",
            fontSize: 12,
            display: "flex",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <strong>{selected.date.replaceAll("-", "/")} 時点</strong>
          <span>
            確定 {selected.settledCumulative !== null ? formatYen(selected.settledCumulative) : "—"} / 予定込{" "}
            <strong>{formatYen(selected.committedCumulative)}</strong>
          </span>
        </div>
      )}
    </div>
  );
};
