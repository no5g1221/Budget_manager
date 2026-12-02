import React, { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../data/db";

interface ReceiptThumbnailProps {
  receiptId: string;
  onClick?: (e: React.MouseEvent) => void;
  size?: number;
}

// IndexedDB のサムネイル Blob をメモリリークなく安全に表示するコンポーネント
export const ReceiptThumbnail: React.FC<ReceiptThumbnailProps> = ({
  receiptId,
  onClick,
  size = 34,
}) => {
  const receipt = useLiveQuery(() => db.receipts.get(receiptId), [receiptId]);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!receipt?.thumbnailImage) {
      setUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(receipt.thumbnailImage);
    setUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [receipt]);

  if (!url) return null;

  return (
    <img
      src={url}
      alt="レシート画像"
      className="tx-thumb"
      style={{ width: size, height: size }}
      onClick={onClick}
    />
  );
};
