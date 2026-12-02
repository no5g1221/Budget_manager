import React from "react";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  ChevronRight,
  Download,
  Plus,
  Sparkles,
  TrendingDown,
} from "lucide-react";
import { ReceiptThumbnail } from "../components/ReceiptThumbnail";
import {
  formatDateSlash,
  formatYen,
  getEffectiveAmount,
  getTransactionVariance,
} from "../domain/budgetCalculator";
import { getTemplateByKey, UNCATEGORIZED_COLOR, UNCATEGORIZED_LABEL } from "../domain/templates";
import type { Category, Project, ProjectSummary, Transaction } from "../domain/types";

interface DashboardScreenProps {
  projects: Project[];
  currentProject: Project;
  categories: Category[];
  transactions: Transaction[];
  summary: ProjectSummary;
  backupReminder: { show: boolean; message: string };
  onSwitchProject: (projectId: string) => void;
  onGoNewProject: () => void;
  onOpenQuickEntry: () => void;
  onEditTransaction: (tx: Transaction) => void;
  onConfirmPlanned: (tx: Transaction) => void;
  onSelectCategoryFilter: (categoryId: string | null) => void;
  onOpenReceipt: (receiptId: string, title: string) => void;
  onQuickBackup: () => void;
}

// ホーム画面（残高ファースト・今週の予定・カテゴリ予実・直近の明細）
export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  projects,
  currentProject,
  categories,
  transactions,
  summary,
  backupReminder,
  onSwitchProject,
  onGoNewProject,
  onOpenQuickEntry,
  onEditTransaction,
  onConfirmPlanned,
  onSelectCategoryFilter,
  onOpenReceipt,
  onQuickBackup,
}) => {
  const activeProjects = projects.filter((p) => p.deletedAt === null && p.status !== "archived");
  const catMap = new Map<string, Category>();
  categories.forEach((c) => {
    if (c.deletedAt === null) catMap.set(c.id, c);
  });

  const clampedSettled = Math.min(Math.max(0, summary.settledRatePct), 100);
  const clampedCommitted = Math.min(Math.max(0, summary.committedRatePct), 100);
  const plannedWidth = Math.max(0, clampedCommitted - clampedSettled);

  const budgetedCategories = summary.categorySummaries
    .filter((c) => c.budgetLimit !== null)
    .slice()
    .sort((a, b) => (b.ratePct ?? 0) - (a.ratePct ?? 0));

  const recentTx = transactions
    .filter((t) => t.deletedAt === null)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5);

  const heroClass =
    summary.remainingAfterCommitted < 0
      ? "danger"
      : summary.gaugeLevel === "warn"
        ? "warn"
        : "accent";

  return (
    <div>
      {/* プロジェクト切替ピル（2件以上あるとき表示） */}
      {activeProjects.length > 1 && (
        <div className="proj-tabs" role="tablist" aria-label="プロジェクト切替">
          {activeProjects.map((p) => {
            const tpl = getTemplateByKey(p.templateKey);
            return (
              <button
                key={p.id}
                type="button"
                className={`proj-tab ${p.id === currentProject.id ? "active" : ""}`}
                onClick={() => onSwitchProject(p.id)}
              >
                <span>{tpl.emoji}</span>
                <span>{p.name}</span>
              </button>
            );
          })}
          <button
            type="button"
            className="proj-tab"
            onClick={onGoNewProject}
            aria-label="新しいプロジェクトを追加"
          >
            <Plus size={14} /> 新規
          </button>
        </div>
      )}

      {/* 1. 残高ファースト・ヒーローカード */}
      <div className="card hero-card">
        <div className="hero-eyebrow">
          <span>あと使える予算（予定差引後）</span>
          {summary.pace.visible && (
            <span className={`pill ${summary.pace.statusLevel}`}>
              {summary.pace.statusLabel}
            </span>
          )}
        </div>

        <div className={`hero-main-amount num ${heroClass}`}>
          {formatYen(summary.remainingAfterCommitted)}
        </div>

        <div className="hero-sub-line num">
          {summary.pace.visible && summary.pace.safePerRemainingDay !== null && (
            <span>
              残り{summary.pace.remainingDays}日 ・ 1日あたり{" "}
              <strong>{formatYen(summary.pace.safePerRemainingDay)}</strong>
            </span>
          )}
          {summary.varianceCount > 0 && summary.varianceTotal !== 0 && (
            <span
              className={`pill ${summary.varianceTotal < 0 ? "accent" : "danger"}`}
              style={{ padding: "2px 8px" }}
            >
              <TrendingDown size={12} />
              {summary.varianceTotal < 0
                ? `見積より ${formatYen(Math.abs(summary.varianceTotal))} お得`
                : `見積より +${formatYen(summary.varianceTotal)}`}
            </span>
          )}
        </div>

        {/* 2段階ゲージ（確定＋予定ストライプ） */}
        <div className="gauge-track" aria-label="予算消化ゲージ">
          <div
            className={`gauge-fill ${summary.settledLevel === "warn" ? "warn" : summary.settledLevel === "danger" ? "danger" : ""}`}
            style={{ width: `${clampedSettled}%` }}
          />
          {plannedWidth > 0 && (
            <div
              className={`gauge-planned ${summary.gaugeLevel === "warn" ? "warn" : summary.gaugeLevel === "danger" ? "danger" : ""}`}
              style={{ width: `${plannedWidth}%` }}
            />
          )}
        </div>

        <div className="gauge-footer num">
          <span>
            確定 {summary.settledRatePct.toFixed(1)}%
            {summary.plannedNet !== 0 && ` / 予定込 ${summary.committedRatePct.toFixed(1)}%`}
          </span>
          <span>総予算 {formatYen(summary.effectiveBudget)}</span>
        </div>

        {/* 3カラム詳細サマリー */}
        <div className="summary-grid-3 num">
          <div className="stat-cell">
            <div className="stat-label">確定（実質）</div>
            <div className="stat-val">{formatYen(summary.settledNet)}</div>
            {summary.settledRefund > 0 && (
              <div className="stat-sub">もどり -{formatYen(summary.settledRefund)}</div>
            )}
          </div>
          <div className="stat-cell">
            <div className="stat-label">予定（見積）</div>
            <div className="stat-val">{formatYen(summary.plannedNet)}</div>
            <div className="stat-sub">{summary.upcomingPlanned.length}件</div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">実効総予算</div>
            <div className="stat-val">{formatYen(summary.effectiveBudget)}</div>
            {summary.revisionTotal !== 0 && (
              <div className="stat-sub">
                調整 {summary.revisionTotal > 0 ? "+" : ""}
                {formatYen(summary.revisionTotal)}
              </div>
            )}
          </div>
        </div>

        {/* 閾値アラート */}
        {(summary.gaugeLevel === "warn" || summary.gaugeLevel === "danger") && (
          <div className={`alert-banner ${summary.gaugeLevel}`}>
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              {summary.gaugeLevel === "danger"
                ? `予算消化率（予定込み）が警告ライン（${currentProject.dangerThresholdPct}%）に達しています。予定や配分を見直しましょう。`
                : `予算消化率（予定込み）が注意ライン（${currentProject.warnThresholdPct}%）を超えました。今後の支出ペースを意識すると安心です。`}
            </span>
          </div>
        )}
      </div>

      {/* 2. 直近の予定（ワンタップ確定アクションカード） */}
      {summary.upcomingPlanned.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2 className="card-title">
              <CalendarClock size={15} /> これからの予定（{summary.upcomingPlanned.length}件）
            </h2>
            <span style={{ fontSize: 11, color: "var(--text-sub)" }}>
              支払い後に1タップで確定
            </span>
          </div>
          <div className="tx-list">
            {summary.upcomingPlanned.slice(0, 3).map((tx) => {
              const cat = tx.categoryId ? catMap.get(tx.categoryId) : null;
              return (
                <div
                  key={tx.id}
                  className="tx-item is-planned"
                  onClick={() => onEditTransaction(tx)}
                >
                  <span
                    className="tx-dot"
                    style={{ background: cat?.colorToken ?? UNCATEGORIZED_COLOR }}
                  />
                  <div className="tx-info">
                    <div className="tx-title-row">
                      <span className="tx-title">{tx.title}</span>
                      {tx.kind === "refund" && <span className="pill refund">もどり</span>}
                    </div>
                    <div className="tx-meta num">
                      <span>{formatDateSlash(tx.date)}</span>
                      <span>・</span>
                      <span>{cat?.name ?? UNCATEGORIZED_LABEL}</span>
                    </div>
                  </div>
                  <div className="tx-right">
                    <div className={`tx-amount num ${tx.kind === "refund" ? "refund" : ""}`}>
                      {tx.kind === "refund" ? "+" : ""}
                      {formatYen(getEffectiveAmount(tx))}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      onConfirmPlanned(tx);
                    }}
                  >
                    <Check size={14} /> 確定
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. カテゴリ別予算ゲージ */}
      {budgetedCategories.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2 className="card-title">カテゴリ別の上限チェック</h2>
            <span style={{ fontSize: 11, color: "var(--text-sub)" }}>タップで明細へ</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {budgetedCategories.map((c) => {
              const pct = Math.min(Math.max(0, c.ratePct ?? 0), 100);
              return (
                <button
                  key={c.categoryId ?? "__uncat__"}
                  type="button"
                  onClick={() => onSelectCategoryFilter(c.categoryId)}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    textAlign: "left",
                    cursor: "pointer",
                    width: "100%",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      fontSize: 12.5,
                      marginBottom: 5,
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 700 }}>
                      <span className="tx-dot" style={{ width: 8, height: 8, background: c.color }} />
                      {c.name}
                    </span>
                    <span className="num" style={{ color: "var(--text-sub)", fontWeight: 600 }}>
                      <strong style={{ color: c.level === "danger" ? "var(--danger)" : "var(--text)" }}>
                        {formatYen(c.totalNet)}
                      </strong>{" "}
                      / {formatYen(c.budgetLimit ?? 0)}
                    </span>
                  </div>
                  <div className="gauge-track thin">
                    <div
                      className={`gauge-fill ${c.level === "warn" ? "warn" : c.level === "danger" ? "danger" : ""}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. 直近の明細 */}
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">直近の記録</h2>
          {recentTx.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ minHeight: 28, padding: "2px 9px" }}
              onClick={() => onSelectCategoryFilter(null)}
            >
              すべて見る <ChevronRight size={14} />
            </button>
          )}
        </div>

        {recentTx.length === 0 ? (
          <div className="empty-state">
            <p style={{ margin: "0 0 12px" }}>
              まだ記録がありません。下の「＋」ボタンから、自然文や電卓で3秒記録できます。
            </p>
            <button type="button" className="btn btn-primary btn-sm" onClick={onOpenQuickEntry}>
              <Sparkles size={15} /> 最初の支出・予定を記録する
            </button>
          </div>
        ) : (
          <div className="tx-list">
            {recentTx.map((tx) => {
              const cat = tx.categoryId ? catMap.get(tx.categoryId) : null;
              const variance = getTransactionVariance(tx);
              const isPlanned = tx.status === "planned";
              return (
                <div
                  key={tx.id}
                  className={`tx-item ${isPlanned ? "is-planned" : ""} ${tx.kind === "refund" ? "is-refund" : ""}`}
                  onClick={() => onEditTransaction(tx)}
                >
                  <span
                    className="tx-dot"
                    style={{ background: cat?.colorToken ?? UNCATEGORIZED_COLOR }}
                  />
                  <div className="tx-info">
                    <div className="tx-title-row">
                      <span className="tx-title">{tx.title}</span>
                      {isPlanned && <span className="pill warn">予定</span>}
                      {tx.kind === "refund" && <span className="pill refund">もどり</span>}
                    </div>
                    <div className="tx-meta num">
                      <span>{formatDateSlash(tx.date)}</span>
                      <span>・</span>
                      <span>{cat?.name ?? UNCATEGORIZED_LABEL}</span>
                      {tx.payerTag && (
                        <>
                          <span>・</span>
                          <span>{tx.payerTag}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {tx.receiptId && (
                    <ReceiptThumbnail
                      receiptId={tx.receiptId}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenReceipt(tx.receiptId!, tx.title);
                      }}
                    />
                  )}
                  <div className="tx-right num">
                    <div className={`tx-amount ${tx.kind === "refund" ? "refund" : ""}`}>
                      {tx.kind === "refund" ? "+" : ""}
                      {formatYen(getEffectiveAmount(tx))}
                    </div>
                    {variance !== null && variance !== 0 && (
                      <div className={`tx-variance ${variance < 0 ? "saved" : "over"}`}>
                        {variance < 0
                          ? `-${formatYen(Math.abs(variance))} 得`
                          : `+${formatYen(variance)}`}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 5. バックアップリマインダー */}
      {backupReminder.show && (
        <div
          className="card"
          style={{
            background: "var(--accent-soft)",
            borderColor: "color-mix(in srgb, var(--accent) 30%, transparent)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div style={{ fontSize: 12.5 }}>
            <div style={{ fontWeight: 800, color: "var(--accent)", marginBottom: 2 }}>
              データのバックアップをおすすめします
            </div>
            <div style={{ color: "var(--text)" }}>{backupReminder.message}</div>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ flexShrink: 0 }}
            onClick={onQuickBackup}
          >
            <Download size={14} /> 保存
          </button>
        </div>
      )}
    </div>
  );
};
