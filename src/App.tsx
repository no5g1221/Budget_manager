import React, { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  BarChart3,
  ChevronRight,
  FolderKanban,
  Home,
  ListChecks,
  Plus,
} from "lucide-react";
import { ConfirmPlannedSheet } from "./components/ConfirmPlannedSheet";
import { QuickEntrySheet } from "./components/QuickEntrySheet";
import { ReceiptViewerModal } from "./components/ReceiptViewerModal";
import { ToastProvider, useToast } from "./components/ToastProvider";
import { db, requestPersistentStorage } from "./data/db";
import {
  evaluateBackupReminder,
  exportBackupPayload,
  getCurrentProjectId,
  getThemeMode,
  migrateLegacyLocalStorageIfNeeded,
  purgeExpiredTrash,
  setCurrentProjectId,
} from "./data/repositories";
import {
  calculateProjectSummary,
  formatPeriodLabel,
  toDateStr,
} from "./domain/budgetCalculator";
import { getTemplateByKey } from "./domain/templates";
import type { ThemeMode, Transaction } from "./domain/types";
import { AnalyticsScreen } from "./screens/AnalyticsScreen";
import { DashboardScreen } from "./screens/DashboardScreen";
import { OnboardingScreen } from "./screens/OnboardingScreen";
import { ProjectsSettingsScreen } from "./screens/ProjectsSettingsScreen";
import { TimelineScreen } from "./screens/TimelineScreen";

type ScreenKey = "dashboard" | "timeline" | "analytics" | "projects";

const MainAppShell: React.FC = () => {
  const { showToast } = useToast();
  const [screen, setScreen] = useState<ScreenKey>("dashboard");
  const [themeMode, setThemeModeState] = useState<ThemeMode>("system");
  const [bootReady, setBootReady] = useState(false);

  // シート・モーダル状態
  const [quickEntryOpen, setQuickEntryOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [confirmingTx, setConfirmingTx] = useState<Transaction | null>(null);
  const [viewerReceipt, setViewerReceipt] = useState<{ id: string; title: string } | null>(null);
  const [timelineCategoryFilter, setTimelineCategoryFilter] = useState<string | null | "ALL">("ALL");
  const [backupReminder, setBackupReminder] = useState({ show: false, message: "" });

  // IndexedDB からリアクティブにデータ購読
  const allProjects = useLiveQuery(() => db.projects.toArray(), [], undefined);
  const currentProjectIdMeta = useLiveQuery(() => getCurrentProjectId(), [], undefined);
  const allCategories = useLiveQuery(() => db.categories.toArray(), [], []);
  const allTransactions = useLiveQuery(() => db.transactions.toArray(), [], []);
  const allRevisions = useLiveQuery(() => db.budgetRevisions.toArray(), [], []);

  // 起動時の初期化（永続ストレージ要求・v2自動移行・ゴミ箱期限整理・テーマ復元・PWA更新監視）
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        void requestPersistentStorage();
        const mig = await migrateLegacyLocalStorageIfNeeded();
        if (active && mig.migrated) {
          showToast(
            `以前のv2データ（${mig.projectCount}プロジェクト・${mig.txCount}件）を引き継ぎました！`,
            { type: "success", durationMs: 5000 },
          );
        }
        await purgeExpiredTrash();
        const mode = await getThemeMode();
        if (active) setThemeModeState(mode);
      } finally {
        if (active) setBootReady(true);
      }
    })();

    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      import("virtual:pwa-register")
        .then(({ registerSW }) => {
          const updateSW = registerSW({
            onNeedRefresh() {
              showToast("新しいバージョンが利用可能です", {
                type: "success",
                durationMs: 15000,
                actionLabel: "更新する",
                onAction: () => updateSW(true),
              });
            },
          });
        })
        .catch(() => {
          // 開発・非対応環境では無視
        });
    }
    return () => {
      active = false;
    };
  }, [showToast]);

  // ライト／ダークテーマのDOM適用
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = themeMode === "system" ? (media.matches ? "dark" : "light") : themeMode;
      root.setAttribute("data-theme", resolved);
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [themeMode]);

  // バックアップリマインダー判定
  const activeTotalTxCount = useMemo(
    () => allTransactions.filter((t) => t.deletedAt === null).length,
    [allTransactions],
  );
  useEffect(() => {
    void evaluateBackupReminder(activeTotalTxCount).then(setBackupReminder);
  }, [activeTotalTxCount]);

  // 現在のアクティブプロジェクト決定
  const activeProjects = useMemo(
    () => (allProjects ?? []).filter((p) => p.deletedAt === null),
    [allProjects],
  );

  const currentProject = useMemo(() => {
    if (activeProjects.length === 0) return null;
    return (
      activeProjects.find((p) => p.id === currentProjectIdMeta) ??
      activeProjects.find((p) => p.status !== "archived") ??
      activeProjects[0]
    );
  }, [activeProjects, currentProjectIdMeta]);

  const currentCategories = useMemo(
    () => (currentProject ? allCategories.filter((c) => c.projectId === currentProject.id) : []),
    [allCategories, currentProject],
  );

  const currentTransactions = useMemo(
    () => (currentProject ? allTransactions.filter((t) => t.projectId === currentProject.id) : []),
    [allTransactions, currentProject],
  );

  const currentRevisions = useMemo(
    () =>
      currentProject
        ? allRevisions
            .filter((r) => r.projectId === currentProject.id)
            .sort((a, b) => b.date.localeCompare(a.date))
        : [],
    [allRevisions, currentProject],
  );

  const summary = useMemo(() => {
    if (!currentProject) return null;
    return calculateProjectSummary(
      currentProject,
      currentCategories,
      currentTransactions,
      currentRevisions,
    );
  }, [currentProject, currentCategories, currentTransactions, currentRevisions]);

  const recentTitles = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    currentTransactions
      .filter((t) => t.deletedAt === null)
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date))
      .forEach((t) => {
        if (t.title && !seen.has(t.title)) {
          seen.add(t.title);
          list.push(t.title);
        }
      });
    return list.slice(0, 30);
  }, [currentTransactions]);

  // 初回ロード・自動移行チェック中
  if (!bootReady || allProjects === undefined) {
    return (
      <div className="app-shell">
        <div className="empty-state" style={{ paddingTop: 120 }}>
          データを読み込み中...
        </div>
      </div>
    );
  }

  // プロジェクト未作成時はオンボーディング画面へ
  if (!currentProject || !summary) {
    return (
      <div className="app-shell" style={{ paddingBottom: 24 }}>
        <OnboardingScreen onCompleted={() => setScreen("dashboard")} />
      </div>
    );
  }

  const handleSwitchProject = async (projectId: string) => {
    await setCurrentProjectId(projectId);
  };

  const handleOpenCategoryInTimeline = (categoryId: string | null) => {
    setTimelineCategoryFilter(categoryId);
    setScreen("timeline");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleQuickBackup = async () => {
    const payload = await exportBackupPayload(false);
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `yosan_note_backup_${toDateStr(new Date())}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBackupReminder({ show: false, message: "" });
    showToast("バックアップを保存しました。");
  };

  const currentTpl = getTemplateByKey(currentProject.templateKey);

  return (
    <div className="app-shell">
      {/* トップバー */}
      <header className="topbar">
        <button
          type="button"
          className="topbar-proj-btn"
          onClick={() => setScreen("projects")}
          title="プロジェクト一覧・設定を開く"
        >
          <span>{currentTpl.emoji}</span>
          <h1>{currentProject.name}</h1>
          <ChevronRight size={16} style={{ color: "var(--text-sub)", flexShrink: 0 }} />
        </button>
        <span className="topbar-period num">
          {formatPeriodLabel(currentProject.startDate, currentProject.endDate)}
        </span>
      </header>

      {/* メイン画面 */}
      <main className="main-content">
        {screen === "dashboard" && (
          <DashboardScreen
            projects={allProjects}
            currentProject={currentProject}
            categories={currentCategories}
            transactions={currentTransactions}
            summary={summary}
            backupReminder={backupReminder}
            onSwitchProject={handleSwitchProject}
            onGoNewProject={() => setScreen("projects")}
            onOpenQuickEntry={() => {
              setEditingTx(null);
              setQuickEntryOpen(true);
            }}
            onEditTransaction={(tx) => {
              setEditingTx(tx);
              setQuickEntryOpen(true);
            }}
            onConfirmPlanned={(tx) => setConfirmingTx(tx)}
            onSelectCategoryFilter={handleOpenCategoryInTimeline}
            onOpenReceipt={(id, title) => setViewerReceipt({ id, title })}
            onQuickBackup={handleQuickBackup}
          />
        )}

        {screen === "timeline" && (
          <TimelineScreen
            categories={currentCategories}
            transactions={currentTransactions}
            initialCategoryFilter={timelineCategoryFilter}
            onClearInitialCategory={() => setTimelineCategoryFilter("ALL")}
            onEditTransaction={(tx) => {
              setEditingTx(tx);
              setQuickEntryOpen(true);
            }}
            onConfirmPlanned={(tx) => setConfirmingTx(tx)}
            onOpenReceipt={(id, title) => setViewerReceipt({ id, title })}
          />
        )}

        {screen === "analytics" && (
          <AnalyticsScreen
            summary={summary}
            onSelectCategory={handleOpenCategoryInTimeline}
          />
        )}

        {screen === "projects" && (
          <ProjectsSettingsScreen
            allProjects={allProjects}
            currentProject={currentProject}
            categories={currentCategories}
            transactions={currentTransactions}
            allTransactions={allTransactions}
            revisions={currentRevisions}
            summary={summary}
            themeMode={themeMode}
            onThemeChange={setThemeModeState}
            onSwitchProject={handleSwitchProject}
          />
        )}
      </main>

      {/* 下部ナビゲーション（4タブ + 中央FAB） */}
      <nav className="bottomnav" aria-label="メインナビゲーション">
        <button
          type="button"
          className={`nav-item ${screen === "dashboard" ? "active" : ""}`}
          onClick={() => {
            setScreen("dashboard");
            window.scrollTo(0, 0);
          }}
        >
          <Home size={20} />
          <span>ホーム</span>
        </button>

        <button
          type="button"
          className={`nav-item ${screen === "timeline" ? "active" : ""}`}
          onClick={() => {
            setScreen("timeline");
            window.scrollTo(0, 0);
          }}
        >
          <ListChecks size={20} />
          <span>明細</span>
        </button>

        <div className="fab-slot">
          <button
            type="button"
            className="fab-btn"
            aria-label="クイック記録を開く"
            title="支出・予定・もどりを3秒記録"
            onClick={() => {
              setEditingTx(null);
              setQuickEntryOpen(true);
            }}
          >
            <Plus size={26} strokeWidth={2.6} />
          </button>
        </div>

        <button
          type="button"
          className={`nav-item ${screen === "analytics" ? "active" : ""}`}
          onClick={() => {
            setScreen("analytics");
            window.scrollTo(0, 0);
          }}
        >
          <BarChart3 size={20} />
          <span>分析</span>
        </button>

        <button
          type="button"
          className={`nav-item ${screen === "projects" ? "active" : ""}`}
          onClick={() => {
            setScreen("projects");
            window.scrollTo(0, 0);
          }}
        >
          <FolderKanban size={20} />
          <span>設定</span>
        </button>
      </nav>

      {/* クイック記録＆編集ボトムシート */}
      <QuickEntrySheet
        open={quickEntryOpen}
        projectId={currentProject.id}
        categories={currentCategories}
        summary={summary}
        editingTransaction={editingTx}
        recentTitles={recentTitles}
        onClose={() => {
          setQuickEntryOpen(false);
          setEditingTx(null);
        }}
        onOpenReceipt={(id, title) => setViewerReceipt({ id, title })}
      />

      {/* 予定→確定モーダル（予実差フィードバック付き） */}
      <ConfirmPlannedSheet
        transaction={confirmingTx}
        onClose={() => setConfirmingTx(null)}
      />

      {/* レシート拡大ビューア */}
      <ReceiptViewerModal
        receiptId={viewerReceipt?.id ?? null}
        title={viewerReceipt?.title}
        onClose={() => setViewerReceipt(null)}
      />
    </div>
  );
};

export const App: React.FC = () => (
  <ToastProvider>
    <MainAppShell />
  </ToastProvider>
);

export default App;
