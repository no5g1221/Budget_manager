import React, { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { X, Download } from "lucide-react";
import { db } from "../data/db";
import { formatBytes } from "../data/imageCompressor";

interface ReceiptViewerModalProps {
  receiptId: string | null;
  title?: string;
  onClose: () => void;
}

// 添付レシート・見積書画像をフルサイズで確認するモーダル
export const ReceiptViewerModal: React.FC<ReceiptViewerModalProps> = ({
  receiptId,
  title,
  onClose,
}) => {
  const receipt = useLiveQuery(
    () => (receiptId ? db.receipts.get(receiptId) : undefined),
    [receiptId],
  );
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!receipt?.fullImage) {
      setUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(receipt.fullImage);
    setUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [receipt]);

  useEffect(() => {
    if (!receiptId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [receiptId, onClose]);

  if (!receiptId) return null;

  return (
    <div
      className="sheet-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="レシート画像プレビュー"
    >
      <div className="sheet-panel" style={{ maxWidth: 620 }}>
        <div className="sheet-handle" />
        <div className="sheet-head">
          <h2>{title ? `添付画像：${title}` : "添付画像"}</h2>
          <div style={{ display: "flex", gap: 6 }}>
            {url && (
              <a
                href={url}
                download={`receipt_${receiptId.slice(0, 8)}.webp`}
                className="icon-btn"
                title="画像を保存"
                aria-label="画像を保存"
              >
                <Download size={17} />
              </a>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="閉じる">
              <X size={18} />
            </button>
          </div>
        </div>

        {url ? (
          <div style={{ textAlign: "center" }}>
            <img
              src={url}
              alt="レシート画像"
              style={{
                maxWidth: "100%",
                maxHeight: "65dvh",
                borderRadius: 12,
                border: "1px solid var(--border)",
                objectFit: "contain",
              }}
            />
            {receipt && (
              <p style={{ fontSize: 11.5, color: "var(--text-sub)", margin: "10px 0 0" }}>
                EXIF除去・圧縮保存済み（{formatBytes(receipt.byteSize)}）
              </p>
            )}
          </div>
        ) : (
          <div className="empty-state">画像を読み込み中...</div>
        )}
      </div>
    </div>
  );
};
