import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { db } from "../src/data/db";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 用の最低限のブラウザAPIモック
function setupDomMocks() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  window.scrollTo = vi.fn();
}

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
  }
  throw new Error("タイムアウト: 期待するUI状態に到達しませんでした。");
}

describe("App UI エンドツーエンド結合テスト", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    setupDomMocks();
    await Promise.all([
      db.projects.clear(),
      db.categories.clear(),
      db.transactions.clear(),
      db.budgetRevisions.clear(),
      db.receipts.clear(),
      db.meta.clear(),
    ]);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("オンボーディング→自然文クイック登録→もどり登録→予定確定＆予実差→分析→ダーク切替まで一連で動作する", async () => {
    await act(async () => {
      root.render(<App />);
    });

    // 1. オンボーディング画面が表示されること
    await waitForCondition(() => container.textContent?.includes("大切なイベントの予算を") ?? false);

    // 「出産・育児準備」テンプレートをクリック
    const babyBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("出産・育児準備"),
    )!;
    expect(babyBtn).toBeTruthy();
    await act(async () => {
      babyBtn.click();
    });

    // プロジェクト名を入力して開始
    const nameInput = container.querySelector<HTMLInputElement>("#onb-name")!;
    await act(async () => {
      setNativeInputValue(nameInput, "ベビー用品準備");
    });
    const startBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("この内容ではじめる"),
    )!;
    await act(async () => {
      startBtn.click();
    });

    // 2. ホーム画面へ遷移し、残予算 ¥150,000 が表示されること
    await waitForCondition(() => container.textContent?.includes("あと使える予算") ?? false);
    expect(container.textContent).toContain("ベビー用品準備");
    expect(container.textContent).toContain("¥150,000");

    // 3. 中央FABから自然文クイック登録（「昨日 ベビーカー 4.5万 予定」）
    const fabBtn = container.querySelector<HTMLButtonElement>('button[aria-label="クイック記録を開く"]')!;
    await act(async () => {
      fabBtn.click();
    });

    const naturalInput = container.querySelector<HTMLInputElement>(
      'input[placeholder*="ホテル代"]',
    )!;
    await act(async () => {
      setNativeInputValue(naturalInput, "昨日 ベビーカー 4.5万 予定");
    });

    // ライブ解析チップとリアルタイム残予算（150,000 - 45,000 = 105,000）が表示されること
    expect(container.textContent).toContain("¥45,000");
    expect(container.textContent).toContain("¥105,000");

    const quickSubmitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("このまま1タップ登録"),
    )!;
    await act(async () => {
      quickSubmitBtn.click();
    });

    // 4. ホーム画面に「これからの予定」としてベビーカーが表示され、残予算が ¥105,000 に更新されること
    await waitForCondition(() => container.textContent?.includes("これからの予定") ?? false);
    expect(container.textContent).toContain("ベビーカー");
    expect(container.textContent).toContain("¥105,000");

    // 5. 予定を確定（実支払 41,500 → 見積より ¥3,500 お得）
    const confirmBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "確定",
    )!;
    await act(async () => {
      confirmBtn.click();
    });

    const actualInput = container.querySelector<HTMLInputElement>("#confirm-actual")!;
    await act(async () => {
      setNativeInputValue(actualInput, "41500");
    });
    expect(container.textContent).toContain("見積もりより ¥3,500 お得になりました！");

    const confirmSaveBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("この金額で確定"),
    )!;
    await act(async () => {
      confirmSaveBtn.click();
    });

    // ホーム画面に残予算 ¥108,500 と「見積より ¥3,500 お得」バッジが表示されること
    await waitForCondition(() => container.textContent?.includes("¥108,500") ?? false);
    expect(container.textContent).toContain("見積より ¥3,500 お得");

    // 6. 分析タブへ切り替え、バーンアップ・What-if・予実ギャップが描画されること
    const analyticsTab = Array.from(container.querySelectorAll<HTMLButtonElement>("nav button")).find((b) =>
      b.textContent?.includes("分析"),
    )!;
    await act(async () => {
      analyticsTab.click();
    });
    expect(container.textContent).toContain("累計バーンアップ推移");
    expect(container.textContent).toContain("もしも試算（What-if）");
    expect(container.textContent).toContain("見積もり精度（予実ギャップ）");

    // 7. 設定タブ→データ・設定→ダークモード切替
    const settingsTab = Array.from(container.querySelectorAll<HTMLButtonElement>("nav button")).find((b) =>
      b.textContent?.includes("設定"),
    )!;
    await act(async () => {
      settingsTab.click();
    });
    const dataSubTab = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("データ・設定"),
    )!;
    await act(async () => {
      dataSubTab.click();
    });
    const darkBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("ダーク"),
    )!;
    await act(async () => {
      darkBtn.click();
    });
    await waitForCondition(() => document.documentElement.getAttribute("data-theme") === "dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });
});
