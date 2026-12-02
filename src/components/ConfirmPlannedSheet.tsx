import React, { useEffect, useRef, useState } from "react";
import { Camera, Check, Image as ImageIcon, X } from "lucide-react";
import { confirmPlannedTransaction, revertToPlanned } from "../data/repositories";
import { formatYen, getEffectiveAmount, toDateStr } from "../domain/budgetCalculator";
import { evaluateSafeExpression } from "../domain/naturalInputParser";
import type { Transaction } from "../domain/types";
import { useToast } from "./ToastProvider";

interface ConfirmPlannedSheetProps {
  transaction: Transaction | null;
  onClose: () => void;
}

// 予定（見積）を確定へ変換する専用シート（見積額 vs 実支払額の予実差を即時表示）
export const ConfirmPlannedSheet: React.FC<ConfirmPlannedSheetProps> = ({
  transaction,
  onClose,
}) => {
  const { showToast } = useToast();
  const [actualInput, setActualInput] = useState("");
  const [date, setDate] = useState(toDateStr(new Date()));
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!transaction) return;
    setActualInput(String(getEffectiveAmount(transaction)));
    setDate(toDateStr(new Date()));
    setReceiptFile(null);
    setReceiptPreview(null);
  }, [transaction]);

  useEffect(() => {
    if (!receiptFile) {
      setReceiptPreview(null);
      return;
    }
    const url = URL.createObjectURL(receiptFile);
    setReceiptPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [receiptFile]);

  if (!transaction) return null;

  const plannedAmt = getEffectiveAmount(transaction);
  const parsedActual = evaluateSafeExpression(actualInput);
  const rawDiff = parsedActual !== null ? parsedActual - plannedAmt : null;
  const variance =
    rawDiff !== null ? (transaction.kind === "refund" ? -rawDiff : rawDiff) : null;

  const handleConfirm = async () => {
    if (parsedActual === null || parsedActual <= 0) {
      showToast("実支払額には1以上の数値を入力してください。", { type: "error" });
      return;
    }
    setSaving(true);
    try {
      const txId = transaction.id;
      const result = await confirmPlannedTransaction(txId, parsedActual, date, receiptFile);
      onClose();
      if (result) {
        const diffMsg =
          result.variance < 0
            ? `（見積より ${formatYen(Math.abs(result.variance))} お得！）`
            : result.variance > 0
              ? `（見積より +${formatYen(result.variance)}）`
              : "（見積通り）";
        showToast(`「${transaction.title}」を確定しました ${diffMsg}`, {
          type: "success",
          actionLabel: "予定に戻す",
          onAction: async () => {
            await revertToPlanned(txId);
            showToast("予定ステータスに戻しました。", { type: "info" });
          },
        });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "確定処理に失敗しました。", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="sheet-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="予定を確定"
    >
      <div className="sheet-panel">
        <div className="sheet-handle" />
        <div className="sheet-head">
          <h2>予定を確定する</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="閉じる">
            <X size={18} />
          </button>
        </div>

        <div
          style={{
            background: "var(--bg)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            padding: "11px 13px",
            marginBottom: 14,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700 }}>{transaction.title}</div>
            <div style={{ fontSize: 11.5, color: "var(--text-sub)" }}>
              元の見積もり（予定額）
            </div>
          </div>
          <div className="num" style={{ fontSize: 16, fontWeight: 800 }}>
            {formatYen(plannedAmt)}
          </div>
        </div>

        <div className="field-row">
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="confirm-actual">実際の金額（円）</label>
            <input
              id="confirm-actual"
              className="input num"
              type="text"
              inputMode="decimal"
              value={actualInput}
              onChange={(e) => setActualInput(e.target.value)}
              placeholder="例: 32800"
              autoFocus
            />
          </div>
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="confirm-date">支払日</label>
            <input
              id="confirm-date"
              className="input num"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
        </div>

        {variance !== null && (
          <div
            className="num"
            style={{
              marginTop: 10,
              padding: "9px 12px",
              borderRadius: 10,
              fontSize: 12.5,
              fontWeight: 700,
              background:
                variance < 0
                  ? "var(--accent-soft)"
                  : variance > 0
                    ? "var(--danger-soft)"
                    : "var(--bg-subtle)",
              color:
                variance < 0
                  ? "var(--accent)"
                  : variance > 0
                    ? "var(--danger-text)"
                    : "var(--text-sub)",
            }}
          >
            {variance < 0
              ? `見積もりより ${formatYen(Math.abs(variance))} お得になりました！`
              : variance > 0
                ? `見積もりより ${formatYen(variance)} オーバーしています`
                : "見積もりどおりの金額です"}
          </div>
        )}

        <div className="field">
          <label>レシートを一緒に添付（任意）</label>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => cameraRef.current?.click()}
            >
              <Camera size={15} /> 撮影
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => fileRef.current?.click()}
            >
              <ImageIcon size={15} /> 写真を選択
            </button>
            {receiptPreview && (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <img src={receiptPreview} alt="選択済みレシート" className="tx-thumb" />
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 28, height: 28 }}
                  onClick={() => setReceiptFile(null)}
                  aria-label="添付を解除"
                >
                  <X size={14} />
                </button>
              </div>
            )}
          </div>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: "none" }}
            onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
          />
        </div>

        <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
          <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={onClose}>
            キャンセル
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 2 }}
            disabled={saving || parsedActual === null}
            onClick={handleConfirm}
          >
            <Check size={17} /> {saving ? "確定中..." : "この金額で確定"}
          </button>
        </div>
      </div>
    </div>
  );
};
