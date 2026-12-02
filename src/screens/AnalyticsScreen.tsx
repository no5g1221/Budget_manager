import React, { useMemo, useState } from "react";
import { Activity, PieChart, Sliders, TrendingUp } from "lucide-react";
import { BurnUpChart } from "../components/charts/BurnUpChart";
import { CategoryDonutChart } from "../components/charts/CategoryDonutChart";
import { formatYen, simulateWhatIf } from "../domain/budgetCalculator";
import type { ProjectSummary } from "../domain/types";

interface AnalyticsScreenProps {
  summary: ProjectSummary;
  onSelectCategory: (categoryId: string | null) => void;
}

// 分析＆シミュレーション画面（バーンアップ・ハイブリッド予測・予実差・What-if試算・円グラフ）
export const AnalyticsScreen: React.FC<AnalyticsScreenProps> = ({
  summary,
  onSelectCategory,
}) => {
  const [extraSpend, setExtraSpend] = useState(0);
  const [extraDays, setExtraDays] = useState(0);

  const whatIf = useMemo(
    () => simulateWhatIf(summary, extraSpend, extraDays),
    [summary, extraSpend, extraDays],
  );

  const varianceCategories = useMemo(
    () =>
      summary.categorySummaries
        .filter((c) => c.variance !== 0)
        .slice()
        .sort((a, b) => a.variance - b.variance),
    [summary.categorySummaries],
  );

  const maxExtraSpend = Math.max(50000, Math.round(summary.effectiveBudget * 0.5 / 1000) * 1000);

  return (
    <div>
      {/* 1. 累計バーンアップ推移チャート */}
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">
            <TrendingUp size={15} /> 累計バーンアップ推移
          </h2>
          <span style={{ fontSize: 11, color: "var(--text-sub)" }}>
            ポイントをタップで詳細
          </span>
        </div>
        <BurnUpChart points={summary.burnUpPoints} effectiveBudget={summary.effectiveBudget} />
      </div>

      {/* 2. 消化ペース＆ハイブリッド着地予測 */}
      {summary.pace.visible && (
        <div className="card">
          <div className="card-head">
            <h2 className="card-title">
              <Activity size={15} /> 消化ペースと着地予測
            </h2>
            <span className={`pill ${summary.pace.statusLevel}`}>{summary.pace.statusLabel}</span>
          </div>

          <div
            className="num"
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 10,
              marginBottom: 12,
              textAlign: "center",
            }}
          >
            <div style={{ background: "var(--bg)", borderRadius: 12, padding: "10px 8px" }}>
              <div style={{ fontSize: 11, color: "var(--text-sub)" }}>期間経過率</div>
              <div style={{ fontSize: 20, fontWeight: 800 }}>
                {summary.pace.elapsedRatePct.toFixed(1)}%
              </div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                {summary.pace.elapsedDays}日 / {summary.pace.totalDays}日
              </div>
            </div>
            <div style={{ background: "var(--bg)", borderRadius: 12, padding: "10px 8px" }}>
              <div style={{ fontSize: 11, color: "var(--text-sub)" }}>予定込み消化率</div>
              <div
                style={{
                  fontSize: 20,
                  fontWeight: 800,
                  color:
                    summary.committedRatePct > 100
                      ? "var(--danger)"
                      : summary.committedRatePct > summary.pace.elapsedRatePct + 12
                        ? "var(--warn)"
                        : "var(--accent)",
                }}
              >
                {summary.committedRatePct.toFixed(1)}%
              </div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                確定のみ {summary.settledRatePct.toFixed(1)}%
              </div>
            </div>
          </div>

          <div className="num" style={{ fontSize: 12.5 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                padding: "8px 0",
                borderTop: "1px solid var(--border)",
              }}
            >
              <span style={{ color: "var(--text-sub)" }}>ハイブリッド着地予測（予定考慮）</span>
              <strong
                style={{
                  color:
                    summary.pace.hybridForecast > summary.effectiveBudget
                      ? "var(--danger)"
                      : "var(--text)",
                }}
              >
                {formatYen(summary.pace.hybridForecast)}
              </strong>
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                padding: "8px 0",
                borderTop: "1px solid var(--border)",
              }}
            >
              <span style={{ color: "var(--text-sub)" }}>単純日割りペース着地</span>
              <strong>
                {summary.pace.isEarlyStage
                  ? "計測中（初期段階）"
                  : formatYen(summary.pace.linearForecast)}
              </strong>
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                padding: "8px 0",
                borderTop: "1px solid var(--border)",
              }}
            >
              <span style={{ color: "var(--text-sub)" }}>残り日数の安全予算</span>
              <strong
                style={{
                  color: summary.remainingAfterCommitted < 0 ? "var(--danger)" : "var(--accent)",
                }}
              >
                {summary.pace.safePerRemainingDay !== null
                  ? `残り${summary.pace.remainingDays}日 / ${formatYen(summary.pace.safePerRemainingDay)} /日`
                  : `期間終了（残 ${formatYen(summary.remainingAfterCommitted)}）`}
              </strong>
            </div>
          </div>
        </div>
      )}

      {/* 3. What-if シミュレーター */}
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">
            <Sliders size={15} /> もしも試算（What-if）
          </h2>
          {(extraSpend !== 0 || extraDays !== 0) && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ minHeight: 26, padding: "2px 8px" }}
              onClick={() => {
                setExtraSpend(0);
                setExtraDays(0);
              }}
            >
              リセット
            </button>
          )}
        </div>

        <div style={{ fontSize: 12.5, marginBottom: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
            <span style={{ color: "var(--text-sub)" }}>もし追加の買い物・予定が増えたら</span>
            <strong className="num" style={{ color: "var(--accent)" }}>
              +{formatYen(extraSpend)}
            </strong>
          </div>
          <input
            type="range"
            min={0}
            max={maxExtraSpend}
            step={1000}
            value={extraSpend}
            onChange={(e) => setExtraSpend(Number(e.target.value))}
            style={{ width: "100%", accentColor: "var(--accent)" }}
            aria-label="追加予定支出の試算スライダー"
          />
        </div>

        {summary.pace.visible && (
          <div style={{ fontSize: 12.5, marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
              <span style={{ color: "var(--text-sub)" }}>もし期間を変更したら</span>
              <strong className="num">
                {extraDays > 0 ? `+${extraDays}日延長` : extraDays < 0 ? `${extraDays}日短縮` : "変更なし"}
              </strong>
            </div>
            <input
              type="range"
              min={-14}
              max={30}
              step={1}
              value={extraDays}
              onChange={(e) => setExtraDays(Number(e.target.value))}
              style={{ width: "100%", accentColor: "var(--accent)" }}
              aria-label="期間変更の試算スライダー"
            />
          </div>
        )}

        <div
          className="num"
          style={{
            background: whatIf.projectedRemaining < 0 ? "var(--danger-soft)" : "var(--bg)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            padding: "10px 12px",
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 10,
            fontSize: 12.5,
          }}
        >
          <div>
            <div style={{ fontSize: 11, color: "var(--text-sub)" }}>試算後の残予算</div>
            <strong
              style={{
                fontSize: 16,
                color: whatIf.projectedRemaining < 0 ? "var(--danger)" : "var(--accent)",
              }}
            >
              {formatYen(whatIf.projectedRemaining)}
            </strong>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              消化率 {whatIf.projectedRatePct.toFixed(1)}%
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: "var(--text-sub)" }}>試算後の1日あたり余力</div>
            <strong style={{ fontSize: 16 }}>
              {whatIf.projectedSafePerDay !== null ? `${formatYen(whatIf.projectedSafePerDay)} /日` : "—"}
            </strong>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              {summary.pace.visible ? `残り ${whatIf.remainingDays}日` : "期間未設定"}
            </div>
          </div>
        </div>
      </div>

      {/* 4. カテゴリ別支出内訳（ドーナツ） */}
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">
            <PieChart size={15} /> カテゴリ別内訳
          </h2>
          <span style={{ fontSize: 11, color: "var(--text-sub)" }}>タップで絞り込み</span>
        </div>
        <CategoryDonutChart
          categories={summary.categorySummaries}
          onSelectCategory={onSelectCategory}
        />
      </div>

      {/* 5. 見積もり vs 実支払（予実ギャップ分析） */}
      {summary.varianceCount > 0 && (
        <div className="card">
          <div className="card-head">
            <h2 className="card-title">見積もり精度（予実ギャップ）</h2>
            <span
              className={`pill num ${
                summary.varianceTotal < 0
                  ? "accent"
                  : summary.varianceTotal > 0
                    ? "danger"
                    : "neutral"
              }`}
            >
              {summary.varianceTotal < 0
                ? `合計 ${formatYen(Math.abs(summary.varianceTotal))} 節約`
                : summary.varianceTotal > 0
                  ? `合計 +${formatYen(summary.varianceTotal)} 超過`
                  : "見積どおり"}
            </span>
          </div>
          <p style={{ fontSize: 12, color: "var(--text-sub)", margin: "0 0 10px" }}>
            予定から確定した {summary.varianceCount} 件の見積額と実支払額の差です。
          </p>
          {varianceCategories.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {varianceCategories.map((c) => (
                <div
                  key={c.categoryId ?? "__uncat__"}
                  className="num"
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 12.5,
                    padding: "6px 0",
                    borderTop: "1px solid var(--border)",
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span className="tx-dot" style={{ width: 8, height: 8, background: c.color }} />
                    {c.name}
                  </span>
                  <strong style={{ color: c.variance < 0 ? "var(--accent)" : "var(--danger)" }}>
                    {c.variance < 0
                      ? `-${formatYen(Math.abs(c.variance))}（お得）`
                      : `+${formatYen(c.variance)}（超過）`}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
