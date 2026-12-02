import React, { useMemo, useState } from "react";
import { Check, CheckCheck, Search, X } from "lucide-react";
import { ReceiptThumbnail } from "../components/ReceiptThumbnail";
import { useToast } from "../components/ToastProvider";
import { bulkConfirmPlanned } from "../data/repositories";
import {
  formatDateSlash,
  formatYen,
  getEffectiveAmount,
  getSignedAmount,
  getTransactionVariance,
} from "../domain/budgetCalculator";
import { PAYER_PRESETS, UNCATEGORIZED_COLOR, UNCATEGORIZED_LABEL } from "../domain/templates";
import type { Category, Transaction } from "../domain/types";

type StatusFilter = "all" | "planned" | "settled" | "refund";
type SortMode = "date-desc" | "date-asc" | "amount-desc" | "amount-asc";

interface TimelineScreenProps {
  categories: Category[];
  transactions: Transaction[];
  initialCategoryFilter: string | null | "ALL";
  onClearInitialCategory: () => void;
  onEditTransaction: (tx: Transaction) => void;
  onConfirmPlanned: (tx: Transaction) => void;
  onOpenReceipt: (receiptId: string, title: string) => void;
}

// 明細タイムライン画面（確定／予定／もどり・援助の検索・絞り込み・一括確定）
export const TimelineScreen: React.FC<TimelineScreenProps> = ({
  categories,
  transactions,
  initialCategoryFilter,
  onClearInitialCategory,
  onEditTransaction,
  onConfirmPlanned,
  onOpenReceipt,
}) => {
  const { showToast } = useToast();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>(
    initialCategoryFilter === "ALL"
      ? ""
      : initialCategoryFilter === null
        ? "__uncategorized__"
        : initialCategoryFilter,
  );
  const [payerFilter, setPayerFilter] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("date-desc");

  // 外部（ホームや円グラフ）からのカテゴリ遷移指定を反映
  React.useEffect(() => {
    if (initialCategoryFilter === "ALL") return;
    setCategoryFilter(initialCategoryFilter === null ? "__uncategorized__" : initialCategoryFilter);
    onClearInitialCategory();
  }, [initialCategoryFilter, onClearInitialCategory]);

  const activeCategories = useMemo(
    () =>
      categories
        .filter((c) => c.deletedAt === null)
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [categories],
  );

  const catMap = useMemo(() => {
    const m = new Map<string, Category>();
    activeCategories.forEach((c) => m.set(c.id, c));
    return m;
  }, [activeCategories]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions
      .filter((tx) => tx.deletedAt === null)
      .filter((tx) => {
        if (statusFilter === "planned") return tx.status === "planned";
        if (statusFilter === "settled") return tx.status === "settled" && tx.kind === "expense";
        if (statusFilter === "refund") return tx.kind === "refund";
        return true;
      })
      .filter((tx) => {
        if (!categoryFilter) return true;
        if (categoryFilter === "__uncategorized__") {
          return tx.categoryId === null || !catMap.has(tx.categoryId);
        }
        return tx.categoryId === categoryFilter;
      })
      .filter((tx) => (!payerFilter ? true : tx.payerTag === payerFilter))
      .filter((tx) => {
        if (!q) return true;
        const catName = (tx.categoryId && catMap.get(tx.categoryId)?.name) || UNCATEGORIZED_LABEL;
        return (
          tx.title.toLowerCase().includes(q) ||
          tx.memo.toLowerCase().includes(q) ||
          catName.toLowerCase().includes(q) ||
          (tx.payerTag || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortMode === "date-asc") return a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt);
        if (sortMode === "amount-desc") return getEffectiveAmount(b) - getEffectiveAmount(a);
        if (sortMode === "amount-asc") return getEffectiveAmount(a) - getEffectiveAmount(b);
        return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
      });
  }, [transactions, statusFilter, categoryFilter, payerFilter, search, sortMode, catMap]);

  const filteredNetTotal = useMemo(
    () => filtered.reduce((sum, tx) => sum + getSignedAmount(tx), 0),
    [filtered],
  );

  const plannedInFiltered = useMemo(
    () => filtered.filter((tx) => tx.status === "planned"),
    [filtered],
  );

  // 日付順ソート時は日付見出しでグルーピング
  const groupedByDate = useMemo(() => {
    if (sortMode !== "date-desc" && sortMode !== "date-asc") return null;
    const map = new Map<string, Transaction[]>();
    for (const tx of filtered) {
      const list = map.get(tx.date) ?? [];
      list.push(tx);
      map.set(tx.date, list);
    }
    return Array.from(map.entries());
  }, [filtered, sortMode]);

  const handleBulkConfirm = async () => {
    if (plannedInFiltered.length === 0) return;
    const ok = window.confirm(
      `表示中の予定 ${plannedInFiltered.length} 件を、すべて予定額どおりに確定しますか？`,
    );
    if (!ok) return;
    const count = await bulkConfirmPlanned(plannedInFiltered.map((t) => t.id));
    showToast(`${count} 件の予定を一括確定しました。`);
  };

  const renderTxRow = (tx: Transaction) => {
    const cat = tx.categoryId ? catMap.get(tx.categoryId) : null;
    const isPlanned = tx.status === "planned";
    const variance = getTransactionVariance(tx);

    return (
      <div
        key={tx.id}
        className={`tx-item ${isPlanned ? "is-planned" : ""} ${tx.kind === "refund" ? "is-refund" : ""}`}
        onClick={() => onEditTransaction(tx)}
      >
        <span className="tx-dot" style={{ background: cat?.colorToken ?? UNCATEGORIZED_COLOR }} />
        <div className="tx-info">
          <div className="tx-title-row">
            <span className="tx-title">{tx.title}</span>
            {isPlanned && <span className="pill warn">予定</span>}
            {tx.kind === "refund" && <span className="pill refund">もどり</span>}
          </div>
          <div className="tx-meta num">
            {groupedByDate === null && (
              <>
                <span>{formatDateSlash(tx.date)}</span>
                <span>・</span>
              </>
            )}
            <span>{cat?.name ?? UNCATEGORIZED_LABEL}</span>
            {tx.payerTag && (
              <>
                <span>・</span>
                <span>{tx.payerTag}</span>
              </>
            )}
            {tx.memo && (
              <>
                <span>・</span>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {tx.memo}
                </span>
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
                ? `見積より -${formatYen(Math.abs(variance))}`
                : `見積より +${formatYen(variance)}`}
            </div>
          )}
        </div>

        {isPlanned && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ padding: "5px 9px" }}
            onClick={(e) => {
              e.stopPropagation();
              onConfirmPlanned(tx);
            }}
            aria-label="この予定を確定"
          >
            <Check size={14} />
          </button>
        )}
      </div>
    );
  };

  return (
    <div>
      {/* フィルタ＆検索カード */}
      <div className="card">
        <div className="seg" role="tablist" aria-label="明細種別フィルタ">
          {(
            [
              ["all", "すべて"],
              ["planned", "予定"],
              ["settled", "確定"],
              ["refund", "もどり"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={statusFilter === key ? "active" : ""}
              onClick={() => setStatusFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ position: "relative", marginTop: 10 }}>
          <Search
            size={16}
            style={{
              position: "absolute",
              left: 11,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--text-muted)",
            }}
          />
          <input
            type="text"
            className="input"
            style={{ paddingLeft: 34, paddingRight: search ? 34 : 12, fontSize: 14 }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="用途・メモ・カテゴリ・支払者で検索"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="検索をクリア"
              style={{
                position: "absolute",
                right: 8,
                top: "50%",
                transform: "translateY(-50%)",
                background: "none",
                border: "none",
                color: "var(--text-sub)",
                cursor: "pointer",
              }}
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="field-row" style={{ marginTop: 10 }}>
          <select
            className="select"
            style={{ fontSize: 13.5, padding: "8px 10px" }}
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="カテゴリで絞り込み"
          >
            <option value="">すべてのカテゴリ</option>
            {activeCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value="__uncategorized__">{UNCATEGORIZED_LABEL}</option>
          </select>

          <select
            className="select"
            style={{ fontSize: 13.5, padding: "8px 10px" }}
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            aria-label="並び替え"
          >
            <option value="date-desc">日付が新しい順</option>
            <option value="date-asc">日付が古い順</option>
            <option value="amount-desc">金額が高い順</option>
            <option value="amount-asc">金額が低い順</option>
          </select>
        </div>

        {/* 支払者クイックフィルタ */}
        <div className="cat-chip-grid" style={{ marginTop: 10 }}>
          <button
            type="button"
            className={`cat-select-chip ${payerFilter === "" ? "active" : ""}`}
            style={{ padding: "4px 10px", fontSize: 11.5 }}
            onClick={() => setPayerFilter("")}
          >
            全員
          </button>
          {PAYER_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              className={`cat-select-chip ${payerFilter === p ? "active" : ""}`}
              style={{ padding: "4px 10px", fontSize: 11.5 }}
              onClick={() => setPayerFilter(payerFilter === p ? "" : p)}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* 件数・合計・一括確定バー */}
      <div
        className="num"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "12px 4px 6px",
          fontSize: 12.5,
          color: "var(--text-sub)",
          gap: 8,
        }}
      >
        <span>
          {filtered.length} 件 ・ 純計 <strong style={{ color: "var(--text)" }}>{formatYen(filteredNetTotal)}</strong>
        </span>
        {plannedInFiltered.length >= 2 && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleBulkConfirm}>
            <CheckCheck size={14} /> 予定{plannedInFiltered.length}件を一括確定
          </button>
        )}
      </div>

      {/* 明細一覧 */}
      {filtered.length === 0 ? (
        <div className="card">
          <div className="empty-state">条件に一致する明細がありません。</div>
        </div>
      ) : groupedByDate ? (
        <div>
          {groupedByDate.map(([dateKey, items]) => {
            const dayNet = items.reduce((s, t) => s + getSignedAmount(t), 0);
            return (
              <div key={dateKey} style={{ marginBottom: 6 }}>
                <div className="tx-date-header num">
                  <span>{formatDateSlash(dateKey)}</span>
                  <span>{formatYen(dayNet)}</span>
                </div>
                <div className="tx-list">{items.map(renderTxRow)}</div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="tx-list">{filtered.map(renderTxRow)}</div>
      )}
    </div>
  );
};
