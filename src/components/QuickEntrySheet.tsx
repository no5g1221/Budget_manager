import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Image as ImageIcon,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  addCategory,
  createTransaction,
  restoreTransaction,
  softDeleteTransaction,
  updateTransaction,
} from "../data/repositories";
import {
  formatYen,
  getEffectiveAmount,
  getSignedAmount,
  toDateStr,
} from "../domain/budgetCalculator";
import { evaluateSafeExpression, parseNaturalInput } from "../domain/naturalInputParser";
import { PAYER_PRESETS } from "../domain/templates";
import type {
  Category,
  ProjectSummary,
  Transaction,
  TransactionKind,
  TransactionStatus,
} from "../domain/types";
import { ReceiptThumbnail } from "./ReceiptThumbnail";
import { useToast } from "./ToastProvider";

interface QuickEntrySheetProps {
  open: boolean;
  projectId: string;
  categories: Category[];
  summary: ProjectSummary;
  editingTransaction: Transaction | null;
  recentTitles: string[];
  onClose: () => void;
  onOpenReceipt?: (receiptId: string, title: string) => void;
}

// 中央FABから開く「3秒クイック記録」＆編集ボトムシート
// 自然文1行入力・簡易電卓・リアルタイム残予算プレビュー・レシート添付を統合
export const QuickEntrySheet: React.FC<QuickEntrySheetProps> = ({
  open,
  projectId,
  categories,
  summary,
  editingTransaction,
  recentTitles,
  onClose,
  onOpenReceipt,
}) => {
  const { showToast } = useToast();
  const isEditing = editingTransaction !== null;

  const [naturalText, setNaturalText] = useState("");
  const [kind, setKind] = useState<TransactionKind>("expense");
  const [status, setStatus] = useState<TransactionStatus>("settled");
  const [amountInput, setAmountInput] = useState("");
  const [plannedKeepInput, setPlannedKeepInput] = useState("");
  const [date, setDate] = useState(toDateStr(new Date()));
  const [title, setTitle] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [payerTag, setPayerTag] = useState<string>("");
  const [memo, setMemo] = useState("");

  // カテゴリその場追加
  const [addingCat, setAddingCat] = useState(false);
  const [newCatName, setNewCatName] = useState("");

  // レシート画像
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [removeExistingReceipt, setRemoveExistingReceipt] = useState(false);
  const [saving, setSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const activeCategories = useMemo(
    () =>
      categories
        .filter((c) => c.deletedAt === null)
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [categories],
  );

  // シート開閉時の初期化
  useEffect(() => {
    if (!open) return;
    setNaturalText("");
    setAddingCat(false);
    setNewCatName("");
    setReceiptFile(null);
    setReceiptPreview(null);
    setRemoveExistingReceipt(false);

    if (editingTransaction) {
      setKind(editingTransaction.kind);
      setStatus(editingTransaction.status);
      setAmountInput(String(getEffectiveAmount(editingTransaction)));
      setPlannedKeepInput(
        editingTransaction.plannedAmount !== null ? String(editingTransaction.plannedAmount) : "",
      );
      setDate(editingTransaction.date);
      setTitle(editingTransaction.title);
      setCategoryId(editingTransaction.categoryId);
      setPayerTag(editingTransaction.payerTag ?? "");
      setMemo(editingTransaction.memo);
    } else {
      setKind("expense");
      setStatus("settled");
      setAmountInput("");
      setPlannedKeepInput("");
      setDate(toDateStr(new Date()));
      setTitle("");
      setCategoryId(activeCategories[0]?.id ?? null);
      setPayerTag("");
      setMemo("");
    }
  }, [open, editingTransaction, activeCategories]);

  useEffect(() => {
    if (!receiptFile) {
      setReceiptPreview(null);
      return;
    }
    const url = URL.createObjectURL(receiptFile);
    setReceiptPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [receiptFile]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // 自然文のライブ解析
  const naturalParsed = useMemo(() => {
    if (!naturalText.trim()) return null;
    return parseNaturalInput(naturalText, activeCategories);
  }, [naturalText, activeCategories]);

  const evaluatedAmount = useMemo(() => evaluateSafeExpression(amountInput), [amountInput]);

  // 入力中金額でのリアルタイム残予算シミュレーション
  const liveImpact = useMemo(() => {
    const candidateAmt =
      evaluatedAmount ?? (naturalParsed?.amount ?? 0);
    const candidateKind = evaluatedAmount !== null ? kind : (naturalParsed?.kind ?? kind);
    const deltaSigned = candidateKind === "refund" ? -candidateAmt : candidateAmt;
    const prevSigned = editingTransaction ? getSignedAmount(editingTransaction) : 0;
    const netDiff = deltaSigned - prevSigned;

    const nextRemaining = summary.remainingAfterCommitted - netDiff;
    const nextPerDay =
      summary.pace.visible && summary.pace.remainingDays > 0
        ? nextRemaining <= 0
          ? 0
          : Math.floor(nextRemaining / summary.pace.remainingDays)
        : null;

    return {
      hasInput: candidateAmt > 0,
      nextRemaining,
      nextPerDay,
      isOver: nextRemaining < 0,
    };
  }, [evaluatedAmount, naturalParsed, kind, editingTransaction, summary]);

  if (!open) return null;

  const applyNaturalToForm = () => {
    if (!naturalParsed) return;
    setDate(naturalParsed.date);
    if (naturalParsed.amount !== null) setAmountInput(String(naturalParsed.amount));
    if (naturalParsed.title) setTitle(naturalParsed.title);
    if (naturalParsed.categoryId) setCategoryId(naturalParsed.categoryId);
    setKind(naturalParsed.kind);
    setStatus(naturalParsed.status);
    if (naturalParsed.payerTag) setPayerTag(naturalParsed.payerTag);
    setNaturalText("");
    showToast("解析結果をフォームへ反映しました。", { type: "info" });
  };

  const submitNaturalDirectly = async () => {
    if (!naturalParsed || naturalParsed.amount === null) {
      showToast("金額を含めて入力してください（例: 昨日 木材 3500円）", { type: "error" });
      return;
    }
    setSaving(true);
    try {
      await createTransaction({
        projectId,
        categoryId: naturalParsed.categoryId ?? activeCategories[0]?.id ?? null,
        kind: naturalParsed.kind,
        status: naturalParsed.status,
        date: naturalParsed.date,
        amount: naturalParsed.amount,
        title: naturalParsed.title || "明細",
        payerTag: naturalParsed.payerTag,
        receiptFile,
      });
      onClose();
      showToast(
        `「${naturalParsed.title || "明細"}」（${formatYen(naturalParsed.amount)}）をクイック登録しました。`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "登録に失敗しました。", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const applyCalcOp = (action: "add1k" | "add5k" | "add10k" | "tax10" | "tax8" | "eval" | "clear") => {
    if (action === "clear") {
      setAmountInput("");
      return;
    }
    const base = evaluateSafeExpression(amountInput) ?? 0;
    if (action === "add1k") setAmountInput(String(base + 1000));
    if (action === "add5k") setAmountInput(String(base + 5000));
    if (action === "add10k") setAmountInput(String(base + 10000));
    if (action === "tax10" && base > 0) setAmountInput(String(Math.round(base * 1.1)));
    if (action === "tax8" && base > 0) setAmountInput(String(Math.round(base * 1.08)));
    if (action === "eval" && base > 0) setAmountInput(String(base));
  };

  const handleInlineAddCategory = async () => {
    if (!newCatName.trim()) return;
    try {
      const created = await addCategory(projectId, newCatName);
      setCategoryId(created.id);
      setNewCatName("");
      setAddingCat(false);
      showToast(`カテゴリ「${created.name}」を追加しました。`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "追加に失敗しました。", { type: "error" });
    }
  };

  const handleSave = async () => {
    if (evaluatedAmount === null || evaluatedAmount <= 0) {
      showToast("金額には1以上の数値（または計算式）を入力してください。", { type: "error" });
      return;
    }
    if (!title.trim()) {
      showToast("用途・項目名を入力してください。", { type: "error" });
      return;
    }
    if (!date) {
      showToast("日付を入力してください。", { type: "error" });
      return;
    }

    setSaving(true);
    try {
      if (editingTransaction) {
        const parsedPlanned =
          status === "planned"
            ? evaluatedAmount
            : plannedKeepInput.trim() !== ""
              ? evaluateSafeExpression(plannedKeepInput)
              : null;
        await updateTransaction(editingTransaction.id, {
          categoryId,
          kind,
          status,
          date,
          plannedAmount: parsedPlanned,
          actualAmount: status === "settled" ? evaluatedAmount : null,
          title,
          memo,
          payerTag: payerTag.trim() || null,
          newReceiptFile: receiptFile,
          removeReceipt: removeExistingReceipt,
        });
        onClose();
        showToast("明細を更新しました。");
      } else {
        await createTransaction({
          projectId,
          categoryId,
          kind,
          status,
          date,
          amount: evaluatedAmount,
          title,
          memo,
          payerTag: payerTag.trim() || null,
          receiptFile,
        });
        onClose();
        const labelSuffix =
          kind === "refund"
            ? "・もどり/援助"
            : status === "planned"
              ? "・予定"
              : "";
        showToast(`「${title.trim()}」（${formatYen(evaluatedAmount)}${labelSuffix}）を登録しました。`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存に失敗しました。", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingTransaction) return;
    const txId = editingTransaction.id;
    const txTitle = editingTransaction.title;
    await softDeleteTransaction(txId);
    onClose();
    showToast(`「${txTitle}」をゴミ箱へ移動しました`, {
      type: "info",
      actionLabel: "元に戻す",
      onAction: async () => {
        await restoreTransaction(txId);
        showToast("明細を元に戻しました。");
      },
    });
  };

  // 種別×ステータスを分かりやすい3択タブで操作
  const activeMode = kind === "refund" ? "refund" : status === "planned" ? "planned" : "settled";

  return (
    <div
      className="sheet-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? "明細を編集" : "クイック記録"}
    >
      <div className="sheet-panel">
        <div className="sheet-handle" />
        <div className="sheet-head">
          <h2>{isEditing ? "明細を編集" : "クイック記録"}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="閉じる">
            <X size={18} />
          </button>
        </div>

        {/* リアルタイム残予算プレビューバー */}
        <div className={`live-preview-bar num ${liveImpact.isOver ? "danger" : ""}`}>
          <div>
            <div style={{ fontSize: 11, opacity: 0.85 }}>
              {liveImpact.hasInput ? "これを登録した後の残予算（予定差引後）" : "現在の残予算（予定差引後）"}
            </div>
            <strong style={{ fontSize: 15 }}>
              {formatYen(liveImpact.nextRemaining)}
            </strong>
          </div>
          {liveImpact.nextPerDay !== null && (
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 10.5, opacity: 0.8 }}>1日あたり余力</div>
              <strong>{formatYen(liveImpact.nextPerDay)} /日</strong>
            </div>
          )}
        </div>

        {/* 自然文1行クイック入力（新規登録時） */}
        {!isEditing && (
          <div className="natural-box">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                fontSize: 11.5,
                fontWeight: 700,
                color: "var(--accent)",
                marginBottom: 6,
              }}
            >
              <Sparkles size={14} /> ひとこと自然文入力（オフライン即解析）
            </div>
            <div className="natural-input-row">
              <input
                type="text"
                className="input"
                style={{ fontSize: 14, padding: "9px 11px", background: "var(--surface)" }}
                value={naturalText}
                onChange={(e) => setNaturalText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && naturalParsed?.amount) {
                    e.preventDefault();
                    void submitNaturalDirectly();
                  }
                }}
                placeholder="例: 昨日 ホテル代 2.4万 予定 / おむつ 1980×2"
              />
            </div>

            {naturalParsed && (
              <>
                <div className="natural-chips">
                  <span className="pill neutral num">📅 {naturalParsed.dateLabel}</span>
                  <span className={`pill num ${naturalParsed.amount ? "accent" : "warn"}`}>
                    💰 {naturalParsed.amount ? formatYen(naturalParsed.amount) : "金額未入力"}
                  </span>
                  {naturalParsed.title && <span className="pill neutral">📝 {naturalParsed.title}</span>}
                  {naturalParsed.categoryName && (
                    <span className="pill accent">🏷 {naturalParsed.categoryName}</span>
                  )}
                  <span
                    className={`pill ${
                      naturalParsed.kind === "refund"
                        ? "refund"
                        : naturalParsed.status === "planned"
                          ? "warn"
                          : "ok"
                    }`}
                  >
                    {naturalParsed.kind === "refund"
                      ? "もどり・援助"
                      : naturalParsed.status === "planned"
                        ? "予定"
                        : "確定"}
                  </span>
                  {naturalParsed.payerTag && (
                    <span className="pill neutral">👤 {naturalParsed.payerTag}</span>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 9 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ flex: 1 }}
                    disabled={saving || naturalParsed.amount === null}
                    onClick={submitNaturalDirectly}
                  >
                    このまま1タップ登録
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={applyNaturalToForm}
                  >
                    下の欄へ反映
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* 種別・ステータス3択 */}
        <div className="seg" role="tablist" aria-label="記録の種類">
          <button
            type="button"
            className={activeMode === "settled" ? "active" : ""}
            onClick={() => {
              setKind("expense");
              setStatus("settled");
            }}
          >
            支出（確定）
          </button>
          <button
            type="button"
            className={activeMode === "planned" ? "active" : ""}
            onClick={() => {
              setKind("expense");
              setStatus("planned");
            }}
          >
            予定（見積）
          </button>
          <button
            type="button"
            className={activeMode === "refund" ? "active" : ""}
            onClick={() => {
              setKind("refund");
              setStatus("settled");
            }}
          >
            もどり・援助
          </button>
        </div>

        {/* もどり・援助の場合の確定/予定トグル */}
        {kind === "refund" && (
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button
              type="button"
              className={`cat-select-chip ${status === "settled" ? "active" : ""}`}
              onClick={() => setStatus("settled")}
            >
              受取済み（確定）
            </button>
            <button
              type="button"
              className={`cat-select-chip ${status === "planned" ? "active" : ""}`}
              onClick={() => setStatus("planned")}
            >
              受取予定（見込み）
            </button>
          </div>
        )}

        {/* 金額＋日付 */}
        <div className="field-row" style={{ marginTop: 12 }}>
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="qe-amount">
              金額（円・計算式OK）
              {evaluatedAmount !== null && amountInput.trim() !== String(evaluatedAmount) && (
                <span className="num" style={{ color: "var(--accent)", marginLeft: 6 }}>
                  = {formatYen(evaluatedAmount)}
                </span>
              )}
            </label>
            <input
              id="qe-amount"
              className="input num"
              type="text"
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="例: 12000 や 1980*2"
            />
          </div>
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="qe-date">日付</label>
            <input
              id="qe-date"
              className="input num"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
        </div>

        {/* 簡易電卓＆クイック加算バー */}
        <div className="calc-strip">
          <button type="button" className="calc-chip num" onClick={() => applyCalcOp("add1k")}>
            +1,000
          </button>
          <button type="button" className="calc-chip num" onClick={() => applyCalcOp("add5k")}>
            +5,000
          </button>
          <button type="button" className="calc-chip num" onClick={() => applyCalcOp("add10k")}>
            +10,000
          </button>
          <button type="button" className="calc-chip" onClick={() => applyCalcOp("tax10")}>
            税込10%
          </button>
          <button type="button" className="calc-chip" onClick={() => applyCalcOp("tax8")}>
            8%
          </button>
          {amountInput && (
            <button
              type="button"
              className="calc-chip"
              style={{ color: "var(--text-sub)" }}
              onClick={() => applyCalcOp("clear")}
            >
              クリア
            </button>
          )}
        </div>

        {/* 用途 */}
        <div className="field">
          <label htmlFor="qe-title">用途・項目名</label>
          <input
            id="qe-title"
            className="input"
            type="text"
            list="qe-title-history"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              kind === "refund"
                ? "例: 両親からのお祝い金、割り勘回収"
                : "例: チャイルドシート、ホテル宿泊費"
            }
          />
          <datalist id="qe-title-history">
            {recentTitles.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>

        {/* カテゴリ1タップチップ */}
        <div className="field">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <label style={{ margin: 0 }}>カテゴリ</label>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ minHeight: 28, padding: "2px 9px" }}
              onClick={() => setAddingCat((v) => !v)}
            >
              <Plus size={13} /> カテゴリ追加
            </button>
          </div>
          <div className="cat-chip-grid">
            {activeCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`cat-select-chip ${categoryId === cat.id ? "active" : ""}`}
                onClick={() => setCategoryId(cat.id)}
              >
                <span className="tx-dot" style={{ width: 8, height: 8, background: cat.colorToken }} />
                {cat.name}
              </button>
            ))}
            <button
              type="button"
              className={`cat-select-chip ${categoryId === null ? "active" : ""}`}
              onClick={() => setCategoryId(null)}
            >
              未分類
            </button>
          </div>
          {addingCat && (
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <input
                type="text"
                className="input"
                style={{ fontSize: 14, padding: "8px 10px" }}
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleInlineAddCategory();
                  }
                }}
                placeholder="新しいカテゴリ名"
                autoFocus
              />
              <button type="button" className="btn btn-primary btn-sm" onClick={handleInlineAddCategory}>
                追加
              </button>
            </div>
          )}
        </div>

        {/* 支払者タグ（任意） */}
        <div className="field">
          <label>支払者メモ（任意・家族精算用）</label>
          <div className="cat-chip-grid">
            {PAYER_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                className={`cat-select-chip ${payerTag === p ? "active" : ""}`}
                onClick={() => setPayerTag(payerTag === p ? "" : p)}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        {/* レシート画像添付 */}
        <div className="field">
          <label>レシート・見積書画像（ローカル圧縮保存・EXIF自動除去）</label>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => cameraInputRef.current?.click()}
            >
              <Camera size={15} /> カメラ
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImageIcon size={15} /> 写真を選ぶ
            </button>

            {receiptPreview ? (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <img src={receiptPreview} alt="添付予定" className="tx-thumb" />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setReceiptFile(null)}
                >
                  解除
                </button>
              </div>
            ) : editingTransaction?.receiptId && !removeExistingReceipt ? (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <ReceiptThumbnail
                  receiptId={editingTransaction.receiptId}
                  onClick={() =>
                    onOpenReceipt?.(editingTransaction.receiptId!, editingTransaction.title)
                  }
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setRemoveExistingReceipt(true)}
                >
                  画像を削除
                </button>
              </div>
            ) : null}
          </div>
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              if (f) {
                setReceiptFile(f);
                setRemoveExistingReceipt(false);
              }
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              if (f) {
                setReceiptFile(f);
                setRemoveExistingReceipt(false);
              }
            }}
          />
        </div>

        {/* 編集時のみ：元の予定額の保持編集（確定済み明細） */}
        {isEditing && status === "settled" && (
          <div className="field">
            <label htmlFor="qe-planned-keep">元の見積額（任意・予実差の計算に使用）</label>
            <input
              id="qe-planned-keep"
              className="input num"
              type="text"
              inputMode="decimal"
              value={plannedKeepInput}
              onChange={(e) => setPlannedKeepInput(e.target.value)}
              placeholder="見積もりからの確定でない場合は空欄"
            />
          </div>
        )}

        {/* メモ */}
        <div className="field">
          <label htmlFor="qe-memo">メモ（任意）</label>
          <textarea
            id="qe-memo"
            className="textarea"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="お店の名前や補足メモ"
          />
        </div>

        {/* アクションボタン */}
        <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
          {isEditing && (
            <button
              type="button"
              className="btn btn-danger-soft"
              onClick={handleDelete}
              aria-label="ゴミ箱へ移動"
            >
              <Trash2 size={17} />
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1 }}
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? "保存中..." : isEditing ? "変更を保存" : "記録を保存"}
          </button>
        </div>
      </div>
    </div>
  );
};
