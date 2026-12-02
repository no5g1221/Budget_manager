import React, { useEffect, useRef, useState } from "react";
import {
  Archive,
  Copy,
  Download,
  FolderPlus,
  HardDrive,
  Moon,
  Plus,
  RotateCcw,
  Share2,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import { useToast } from "../components/ToastProvider";
import { getStorageUsageSummary, type StorageUsageSummary } from "../data/db";
import { formatBytes } from "../data/imageCompressor";
import {
  addBudgetRevision,
  addCategory,
  createProject,
  deleteBudgetRevision,
  deleteCategory,
  duplicateProject,
  exportBackupPayload,
  importBackupJsonText,
  permanentlyDeleteProject,
  permanentlyDeleteTransaction,
  restoreProject,
  restoreTransaction,
  setThemeMode,
  softDeleteProject,
  updateCategory,
  updateProject,
} from "../data/repositories";
import {
  formatDateSlash,
  formatPeriodLabel,
  formatYen,
  getEffectiveAmount,
  toDateStr,
} from "../domain/budgetCalculator";
import { buildProjectCsv, safeFileName } from "../domain/exportImport";
import { CATEGORY_PALETTE, getTemplateByKey, PROJECT_TEMPLATES } from "../domain/templates";
import type {
  BudgetRevision,
  Category,
  Project,
  ProjectSummary,
  TemplateKey,
  ThemeMode,
  Transaction,
} from "../domain/types";

type SubTab = "projects" | "budget" | "data";

interface ProjectsSettingsScreenProps {
  allProjects: Project[];
  currentProject: Project;
  categories: Category[];
  transactions: Transaction[];
  allTransactions: Transaction[];
  revisions: BudgetRevision[];
  summary: ProjectSummary;
  themeMode: ThemeMode;
  initialSubTab?: SubTab;
  onThemeChange: (mode: ThemeMode) => void;
  onSwitchProject: (projectId: string) => void;
}

function downloadBlobFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// プロジェクト一覧・予算＆カテゴリ設定・データ＆ゴミ箱管理画面
export const ProjectsSettingsScreen: React.FC<ProjectsSettingsScreenProps> = ({
  allProjects,
  currentProject,
  categories,
  transactions,
  allTransactions,
  revisions,
  summary,
  themeMode,
  initialSubTab = "projects",
  onThemeChange,
  onSwitchProject,
}) => {
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab);

  // 新規プロジェクトフォーム
  const [newTpl, setNewTpl] = useState<TemplateKey>("travel");
  const [newName, setNewName] = useState("");
  const [newStart, setNewStart] = useState("");
  const [newEnd, setNewEnd] = useState("");
  const [newBudget, setNewBudget] = useState("150000");

  // 現在プロジェクト編集フォーム
  const [editName, setEditName] = useState(currentProject.name);
  const [editStart, setEditStart] = useState(currentProject.startDate ?? "");
  const [editEnd, setEditEnd] = useState(currentProject.endDate ?? "");
  const [editInitialBudget, setEditInitialBudget] = useState(String(currentProject.initialBudget));
  const [editWarn, setEditWarn] = useState(String(currentProject.warnThresholdPct));
  const [editDanger, setEditDanger] = useState(String(currentProject.dangerThresholdPct));

  // 予算増減履歴追加
  const [revAmount, setRevAmount] = useState("");
  const [revSign, setRevSign] = useState<1 | -1>(1);
  const [revReason, setRevReason] = useState("");

  // カテゴリ追加・上限編集
  const [newCatInput, setNewCatInput] = useState("");
  const [limitDrafts, setLimitDrafts] = useState<Record<string, string>>({});

  // ストレージ使用量
  const [storageUsage, setStorageUsage] = useState<StorageUsageSummary | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setEditName(currentProject.name);
    setEditStart(currentProject.startDate ?? "");
    setEditEnd(currentProject.endDate ?? "");
    setEditInitialBudget(String(currentProject.initialBudget));
    setEditWarn(String(currentProject.warnThresholdPct));
    setEditDanger(String(currentProject.dangerThresholdPct));
  }, [currentProject]);

  const activeCategories = categories
    .filter((c) => c.deletedAt === null)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder);

  useEffect(() => {
    const next: Record<string, string> = {};
    activeCategories.forEach((c) => {
      next[c.id] = c.budgetLimit !== null ? String(c.budgetLimit) : "";
    });
    setLimitDrafts(next);
  }, [currentProject.id, categories.length]);

  useEffect(() => {
    if (subTab === "data") {
      void getStorageUsageSummary().then(setStorageUsage);
    }
  }, [subTab, allTransactions.length]);

  const liveProjects = allProjects.filter((p) => p.deletedAt === null);
  const trashedProjects = allProjects.filter((p) => p.deletedAt !== null);
  const trashedTx = allTransactions.filter((t) => t.deletedAt !== null);

  // カテゴリ配分バランス
  const allocatedSum = activeCategories.reduce((sum, c) => {
    const v = Number(limitDrafts[c.id]);
    return sum + (limitDrafts[c.id] && Number.isFinite(v) && v > 0 ? v : 0);
  }, 0);
  const unallocated = summary.effectiveBudget - allocatedSum;

  const handleCreateProject = async () => {
    const tpl = getTemplateByKey(newTpl);
    const name = newName.trim() || tpl.exampleName;
    const budget = Number(newBudget);
    if (!Number.isFinite(budget) || budget < 0) {
      showToast("総予算には0以上の数値を入力してください。", { type: "error" });
      return;
    }
    if (newStart && newEnd && newStart > newEnd) {
      showToast("終了日は開始日以降にしてください。", { type: "error" });
      return;
    }
    await createProject({
      name,
      templateKey: newTpl,
      startDate: newStart || null,
      endDate: newEnd || null,
      initialBudget: budget,
      useTemplateCategories: newTpl !== "custom",
    });
    setNewName("");
    setNewStart("");
    setNewEnd("");
    showToast(`プロジェクト「${name}」を作成しました。`);
  };

  const handleSaveProjectSettings = async () => {
    const trimmed = editName.trim();
    const budget = Number(editInitialBudget);
    const warn = Number(editWarn);
    const danger = Number(editDanger);

    if (!trimmed) {
      showToast("プロジェクト名を入力してください。", { type: "error" });
      return;
    }
    if (!Number.isFinite(budget) || budget < 0) {
      showToast("初期予算には0以上の数値を入力してください。", { type: "error" });
      return;
    }
    if (editStart && editEnd && editStart > editEnd) {
      showToast("終了日は開始日以降にしてください。", { type: "error" });
      return;
    }
    if (!Number.isFinite(warn) || !Number.isFinite(danger) || warn < 1 || danger <= warn) {
      showToast("閾値は「1以上・注意 < 警告」になるよう設定してください。", { type: "error" });
      return;
    }

    await updateProject(currentProject.id, {
      name: trimmed,
      startDate: editStart || null,
      endDate: editEnd || null,
      initialBudget: Math.round(budget),
      warnThresholdPct: Math.round(warn),
      dangerThresholdPct: Math.round(danger),
    });
    showToast("プロジェクト設定を保存しました。");
  };

  const handleAddRevision = async () => {
    const num = Number(revAmount);
    if (!Number.isFinite(num) || num <= 0) {
      showToast("調整金額には1以上の数値を入力してください。", { type: "error" });
      return;
    }
    await addBudgetRevision(
      currentProject.id,
      toDateStr(new Date()),
      num * revSign,
      revReason,
    );
    setRevAmount("");
    setRevReason("");
    showToast("予算の変更履歴を記録しました。");
  };

  const handleAddCategory = async () => {
    if (!newCatInput.trim()) return;
    try {
      const created = await addCategory(currentProject.id, newCatInput);
      setNewCatInput("");
      setLimitDrafts((prev) => ({ ...prev, [created.id]: "" }));
      showToast(`カテゴリ「${created.name}」を追加しました。`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "追加に失敗しました。", { type: "error" });
    }
  };

  const handleSaveCategoryLimits = async () => {
    for (const cat of activeCategories) {
      const raw = (limitDrafts[cat.id] ?? "").trim();
      const val = raw === "" ? null : Number(raw);
      if (val !== null && (!Number.isFinite(val) || val < 0)) {
        showToast(`「${cat.name}」の上限には0以上の数値を入力してください。`, { type: "error" });
        return;
      }
      await updateCategory(cat.id, { budgetLimit: val !== null ? Math.round(val) : null });
    }
    showToast("カテゴリ別上限を保存しました。");
  };

  const handleExportCsv = () => {
    const activeTx = transactions.filter((t) => t.deletedAt === null);
    if (activeTx.length === 0) {
      showToast("出力する明細がありません。", { type: "error" });
      return;
    }
    const csv = buildProjectCsv(activeCategories, activeTx);
    downloadBlobFile(
      `${safeFileName(currentProject.name)}_明細_${toDateStr(new Date())}.csv`,
      csv,
      "text/csv;charset=utf-8",
    );
    showToast("Excel対応CSVを出力しました。");
  };

  const handleExportBackup = async (includeReceipts: boolean, useShare: boolean) => {
    try {
      const payload = await exportBackupPayload(includeReceipts);
      const json = JSON.stringify(payload, null, 2);
      const suffix = includeReceipts ? "full_with_receipts" : "light";
      const filename = `yosan_note_backup_${suffix}_${toDateStr(new Date())}.json`;

      if (useShare && typeof navigator.share === "function" && typeof File === "function") {
        const file = new File([json], filename, { type: "application/json" });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({
              title: "よさんノート バックアップ",
              text: "予算管理アプリのバックアップファイルです。",
              files: [file],
            });
            showToast("バックアップを共有しました。");
            return;
          } catch (err) {
            if (err instanceof Error && err.name === "AbortError") return;
          }
        }
      }

      downloadBlobFile(filename, json, "application/json");
      showToast(
        includeReceipts
          ? "レシート画像込みバックアップを保存しました。"
          : "軽量バックアップを保存しました。",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "バックアップ出力に失敗しました。", {
        type: "error",
      });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const ok = window.confirm(
        "選択したバックアップから復元します。現在のデータはこのバックアップ内容に置き換わります。よろしいですか？",
      );
      if (!ok) return;
      const res = await importBackupJsonText(text, "replace");
      showToast(
        res.sourceVersion === 2
          ? `既存v2データ（${res.projectCount}プロジェクト・${res.txCount}件）を移行しました！`
          : `復元しました（${res.projectCount}プロジェクト・画像${res.receiptCount}枚）。`,
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "バックアップの読み込みに失敗しました。",
        { type: "error" },
      );
    } finally {
      e.target.value = "";
    }
  };

  const handleChangeTheme = async (mode: ThemeMode) => {
    await setThemeMode(mode);
    onThemeChange(mode);
  };

  return (
    <div>
      {/* サブタブ */}
      <div className="seg" style={{ marginBottom: 12 }}>
        <button
          type="button"
          className={subTab === "projects" ? "active" : ""}
          onClick={() => setSubTab("projects")}
        >
          プロジェクト
        </button>
        <button
          type="button"
          className={subTab === "budget" ? "active" : ""}
          onClick={() => setSubTab("budget")}
        >
          予算・カテゴリ
        </button>
        <button
          type="button"
          className={subTab === "data" ? "active" : ""}
          onClick={() => setSubTab("data")}
        >
          データ・設定
        </button>
      </div>

      {/* ===== サブタブ1: プロジェクトポートフォリオ＆新規作成 ===== */}
      {subTab === "projects" && (
        <>
          <div className="card">
            <div className="card-head">
              <h2 className="card-title">プロジェクト一覧（{liveProjects.length}件）</h2>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              {liveProjects.map((p) => {
                const isCurrent = p.id === currentProject.id;
                const tpl = getTemplateByKey(p.templateKey);
                const pTx = allTransactions.filter((t) => t.projectId === p.id && t.deletedAt === null);
                const spent = pTx.reduce(
                  (s, t) => s + (t.kind === "refund" ? -getEffectiveAmount(t) : getEffectiveAmount(t)),
                  0,
                );
                return (
                  <div
                    key={p.id}
                    onClick={() => onSwitchProject(p.id)}
                    style={{
                      border: `1.5px solid ${isCurrent ? "var(--accent)" : "var(--border)"}`,
                      background: isCurrent ? "var(--accent-soft)" : "var(--bg)",
                      borderRadius: 13,
                      padding: 13,
                      cursor: "pointer",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <div style={{ fontWeight: 800, fontSize: 14.5 }}>
                        {tpl.emoji} {p.name}
                      </div>
                      <div style={{ display: "flex", gap: 5 }}>
                        {isCurrent && <span className="pill accent">選択中</span>}
                        {p.status === "archived" && <span className="pill neutral">完了</span>}
                      </div>
                    </div>
                    <div className="num" style={{ fontSize: 11.5, color: "var(--text-sub)", marginTop: 4 }}>
                      {formatPeriodLabel(p.startDate, p.endDate)} ・ 見込み {formatYen(spent)} / 初期予算{" "}
                      {formatYen(p.initialBudget)}
                    </div>
                    <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const cloned = await duplicateProject(p.id, `${p.name}（コピー）`);
                          showToast(`「${cloned.name}」を複製しました。`);
                        }}
                      >
                        <Copy size={13} /> 複製
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const next = p.status === "archived" ? "active" : "archived";
                          await updateProject(p.id, { status: next });
                          showToast(next === "archived" ? "完了（アーカイブ）にしました。" : "進行中に戻しました。");
                        }}
                      >
                        <Archive size={13} /> {p.status === "archived" ? "再開" : "完了"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-soft btn-sm"
                        style={{ marginLeft: "auto" }}
                        onClick={async (e) => {
                          e.stopPropagation();
                          await softDeleteProject(p.id);
                          showToast(`「${p.name}」をゴミ箱へ移動しました。`, {
                            type: "info",
                            actionLabel: "元に戻す",
                            onAction: async () => {
                              await restoreProject(p.id);
                              showToast("プロジェクトを復元しました。");
                            },
                          });
                        }}
                        aria-label="プロジェクトをゴミ箱へ移動"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2 className="card-title">
                <FolderPlus size={15} /> 新しいプロジェクトを作成
              </h2>
            </div>

            <div className="cat-chip-grid" style={{ marginBottom: 10 }}>
              {PROJECT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.key}
                  type="button"
                  className={`cat-select-chip ${newTpl === tpl.key ? "active" : ""}`}
                  onClick={() => {
                    setNewTpl(tpl.key);
                    setNewBudget(String(tpl.suggestedBudget));
                  }}
                >
                  {tpl.emoji} {tpl.label}
                </button>
              ))}
            </div>

            <div className="field">
              <label htmlFor="np-name">プロジェクト名</label>
              <input
                id="np-name"
                className="input"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={`例: ${getTemplateByKey(newTpl).exampleName}`}
              />
            </div>

            <div className="field">
              <label htmlFor="np-budget">総予算額（円）</label>
              <input
                id="np-budget"
                className="input num"
                type="number"
                min="0"
                step="1000"
                value={newBudget}
                onChange={(e) => setNewBudget(e.target.value)}
              />
            </div>

            <div className="field-row" style={{ marginTop: 12 }}>
              <div className="field" style={{ marginTop: 0 }}>
                <label htmlFor="np-start">開始日（任意）</label>
                <input
                  id="np-start"
                  className="input num"
                  type="date"
                  value={newStart}
                  onChange={(e) => setNewStart(e.target.value)}
                />
              </div>
              <div className="field" style={{ marginTop: 0 }}>
                <label htmlFor="np-end">終了日（任意）</label>
                <input
                  id="np-end"
                  className="input num"
                  type="date"
                  value={newEnd}
                  onChange={(e) => setNewEnd(e.target.value)}
                />
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-full"
              style={{ marginTop: 14 }}
              onClick={handleCreateProject}
            >
              プロジェクトを作成
            </button>
          </div>
        </>
      )}

      {/* ===== サブタブ2: 予算・増減履歴・カテゴリ設定 ===== */}
      {subTab === "budget" && (
        <>
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 10 }}>
              プロジェクト基本設定
            </h2>
            <div className="field" style={{ marginTop: 0 }}>
              <label htmlFor="set-name">プロジェクト名</label>
              <input
                id="set-name"
                className="input"
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
            </div>
            <div className="field-row" style={{ marginTop: 12 }}>
              <div className="field" style={{ marginTop: 0 }}>
                <label htmlFor="set-start">開始日</label>
                <input
                  id="set-start"
                  className="input num"
                  type="date"
                  value={editStart}
                  onChange={(e) => setEditStart(e.target.value)}
                />
              </div>
              <div className="field" style={{ marginTop: 0 }}>
                <label htmlFor="set-end">終了日</label>
                <input
                  id="set-end"
                  className="input num"
                  type="date"
                  value={editEnd}
                  onChange={(e) => setEditEnd(e.target.value)}
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="set-budget">初期予算額（円）</label>
              <input
                id="set-budget"
                className="input num"
                type="number"
                min="0"
                step="1000"
                value={editInitialBudget}
                onChange={(e) => setEditInitialBudget(e.target.value)}
              />
            </div>
            <div className="field-row" style={{ marginTop: 12 }}>
              <div className="field" style={{ marginTop: 0 }}>
                <label htmlFor="set-warn">注意ライン（%）</label>
                <input
                  id="set-warn"
                  className="input num"
                  type="number"
                  min="1"
                  max="200"
                  value={editWarn}
                  onChange={(e) => setEditWarn(e.target.value)}
                />
              </div>
              <div className="field" style={{ marginTop: 0 }}>
                <label htmlFor="set-danger">警告ライン（%）</label>
                <input
                  id="set-danger"
                  className="input num"
                  type="number"
                  min="2"
                  max="300"
                  value={editDanger}
                  onChange={(e) => setEditDanger(e.target.value)}
                />
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-full"
              style={{ marginTop: 14 }}
              onClick={handleSaveProjectSettings}
            >
              基本設定を保存
            </button>
          </div>

          {/* 予算増減履歴 */}
          <div className="card">
            <div className="card-head">
              <h2 className="card-title">予算の増減履歴</h2>
              <span className="pill accent num">実効予算 {formatYen(summary.effectiveBudget)}</span>
            </div>
            <p style={{ fontSize: 12, color: "var(--text-sub)", margin: "0 0 10px" }}>
              「親からの援助で予算を増やした」「節約のため引き締めた」などの履歴を残せます。
            </p>
            <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
              <button
                type="button"
                className={`cat-select-chip ${revSign === 1 ? "active" : ""}`}
                onClick={() => setRevSign(1)}
              >
                ＋ 予算を追加
              </button>
              <button
                type="button"
                className={`cat-select-chip ${revSign === -1 ? "active" : ""}`}
                onClick={() => setRevSign(-1)}
              >
                − 予算を減額
              </button>
            </div>
            <div className="field-row">
              <input
                className="input num"
                type="number"
                min="1"
                placeholder="金額（円）"
                value={revAmount}
                onChange={(e) => setRevAmount(e.target.value)}
              />
              <input
                className="input"
                type="text"
                placeholder="理由（例: 両親から援助）"
                value={revReason}
                onChange={(e) => setRevReason(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-full"
              style={{ marginTop: 10 }}
              onClick={handleAddRevision}
            >
              <Plus size={15} /> 履歴を追加
            </button>

            {revisions.length > 0 && (
              <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6 }}>
                {revisions.map((r) => (
                  <div
                    key={r.id}
                    className="num"
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      fontSize: 12.5,
                      padding: "8px 10px",
                      borderRadius: 10,
                      background: "var(--bg)",
                    }}
                  >
                    <div>
                      <strong>{r.reason}</strong>
                      <div style={{ fontSize: 11, color: "var(--text-sub)" }}>
                        {formatDateSlash(r.date)}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <strong style={{ color: r.deltaAmount >= 0 ? "var(--accent)" : "var(--danger)" }}>
                        {r.deltaAmount >= 0 ? "+" : ""}
                        {formatYen(r.deltaAmount)}
                      </strong>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 28, height: 28 }}
                        onClick={() => deleteBudgetRevision(r.id)}
                        aria-label="履歴を削除"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* カテゴリ管理＆カテゴリ別上限 */}
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 10 }}>
              カテゴリ管理と上限予算（任意）
            </h2>

            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              <input
                className="input"
                type="text"
                value={newCatInput}
                onChange={(e) => setNewCatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleAddCategory();
                }}
                placeholder="新しいカテゴリ名"
              />
              <button type="button" className="btn btn-primary" onClick={handleAddCategory}>
                追加
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {activeCategories.map((cat) => (
                <div
                  key={cat.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 10px",
                    borderRadius: 11,
                    background: "var(--bg)",
                  }}
                >
                  <button
                    type="button"
                    title="タップして色を変更"
                    aria-label={`${cat.name}の色を変更`}
                    onClick={() => {
                      const currIdx = CATEGORY_PALETTE.indexOf(cat.colorToken as (typeof CATEGORY_PALETTE)[number]);
                      const nextColor = CATEGORY_PALETTE[(currIdx + 1) % CATEGORY_PALETTE.length];
                      void updateCategory(cat.id, { colorToken: nextColor });
                    }}
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      border: "2px solid var(--surface)",
                      background: cat.colorToken,
                      cursor: "pointer",
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ flex: 1, fontSize: 13.5, fontWeight: 700, minWidth: 0 }}>
                    {cat.name}
                  </span>
                  <input
                    className="input num"
                    type="number"
                    min="0"
                    step="1000"
                    placeholder="上限なし"
                    style={{ width: 112, padding: "6px 8px", fontSize: 13 }}
                    value={limitDrafts[cat.id] ?? ""}
                    onChange={(e) =>
                      setLimitDrafts((prev) => ({ ...prev, [cat.id]: e.target.value }))
                    }
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 32, height: 32 }}
                    onClick={async () => {
                      const ok = window.confirm(
                        `カテゴリ「${cat.name}」を削除しますか？紐づく明細は「未分類」になります。`,
                      );
                      if (!ok) return;
                      await deleteCategory(cat.id);
                      showToast(`カテゴリ「${cat.name}」を削除しました。`);
                    }}
                    aria-label={`${cat.name}を削除`}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>

            {activeCategories.length > 0 && (
              <>
                <div
                  className="num"
                  style={{
                    marginTop: 10,
                    padding: "9px 11px",
                    borderRadius: 10,
                    fontSize: 12,
                    display: "flex",
                    justifyContent: "space-between",
                    background: unallocated < 0 ? "var(--danger-soft)" : "var(--bg)",
                    color: unallocated < 0 ? "var(--danger-text)" : "var(--text)",
                  }}
                >
                  <span>
                    配分計 <strong>{formatYen(allocatedSum)}</strong> / {formatYen(summary.effectiveBudget)}
                  </span>
                  <strong>
                    {unallocated < 0
                      ? `超過 ${formatYen(Math.abs(unallocated))}`
                      : `未配分 ${formatYen(unallocated)}`}
                  </strong>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-full"
                  style={{ marginTop: 10 }}
                  onClick={handleSaveCategoryLimits}
                >
                  カテゴリ別上限を保存
                </button>
              </>
            )}
          </div>
        </>
      )}

      {/* ===== サブタブ3: データ管理・外観・ゴミ箱 ===== */}
      {subTab === "data" && (
        <>
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 10 }}>
              外観テーマ
            </h2>
            <div className="seg">
              <button
                type="button"
                className={themeMode === "system" ? "active" : ""}
                onClick={() => handleChangeTheme("system")}
              >
                端末に合わせる
              </button>
              <button
                type="button"
                className={themeMode === "light" ? "active" : ""}
                onClick={() => handleChangeTheme("light")}
              >
                <Sun size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                ライト
              </button>
              <button
                type="button"
                className={themeMode === "dark" ? "active" : ""}
                onClick={() => handleChangeTheme("dark")}
              >
                <Moon size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                ダーク
              </button>
            </div>
          </div>

          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 10 }}>
              データ出力・バックアップ・v2からの移行
            </h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-full" onClick={handleExportCsv}>
                <Download size={16} /> 現在のプロジェクトをCSV出力（Excel対応）
              </button>
              <div className="field-row">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handleExportBackup(false, false)}
                >
                  <Download size={15} /> 軽量バックアップ
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handleExportBackup(true, false)}
                >
                  <Download size={15} /> 画像込み完全保存
                </button>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-full"
                onClick={() => handleExportBackup(false, true)}
              >
                <Share2 size={16} /> 他アプリへバックアップ共有（ドライブ / LINE等）
              </button>
              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={() => importFileRef.current?.click()}
              >
                <Upload size={16} /> バックアップから復元（既存v2 JSONも自動移行）
              </button>
              <input
                ref={importFileRef}
                type="file"
                accept="application/json,.json"
                style={{ display: "none" }}
                onChange={handleImportFile}
              />
            </div>

            {storageUsage && (
              <div
                className="num"
                style={{
                  marginTop: 12,
                  padding: "10px 12px",
                  borderRadius: 11,
                  background: "var(--bg)",
                  fontSize: 12,
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  color: "var(--text-sub)",
                }}
              >
                <HardDrive size={16} style={{ flexShrink: 0 }} />
                <div>
                  <div>
                    保存済みレシート画像：<strong>{storageUsage.receiptCount} 枚</strong>（
                    {formatBytes(storageUsage.receiptBytes)}）
                  </div>
                  {storageUsage.estimatedUsageBytes !== null && (
                    <div style={{ fontSize: 11 }}>
                      端末ローカルDB合計：{formatBytes(storageUsage.estimatedUsageBytes)}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ゴミ箱（30日保持） */}
          <div className="card">
            <div className="card-head">
              <h2 className="card-title">
                <Trash2 size={15} /> ゴミ箱（30日間保持）
              </h2>
              <span className="pill neutral num">
                {trashedProjects.length + trashedTx.length} 件
              </span>
            </div>

            {trashedProjects.length === 0 && trashedTx.length === 0 ? (
              <div className="empty-state" style={{ padding: "14px 8px" }}>
                ゴミ箱は空です。
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {trashedProjects.map((p) => (
                  <div
                    key={p.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      padding: "9px 11px",
                      borderRadius: 10,
                      background: "var(--bg)",
                      fontSize: 13,
                    }}
                  >
                    <div>
                      <span className="pill neutral" style={{ marginRight: 6 }}>
                        プロジェクト
                      </span>
                      <strong>{p.name}</strong>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={async () => {
                          await restoreProject(p.id);
                          showToast(`「${p.name}」を復元しました。`);
                        }}
                      >
                        <RotateCcw size={13} /> 復元
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-soft btn-sm"
                        onClick={async () => {
                          if (window.confirm(`「${p.name}」を完全に削除しますか？`)) {
                            await permanentlyDeleteProject(p.id);
                            showToast("完全削除しました。", { type: "info" });
                          }
                        }}
                      >
                        完全削除
                      </button>
                    </div>
                  </div>
                ))}

                {trashedTx.map((t) => (
                  <div
                    key={t.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      padding: "9px 11px",
                      borderRadius: 10,
                      background: "var(--bg)",
                      fontSize: 13,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <strong>{t.title}</strong>
                      <div className="num" style={{ fontSize: 11, color: "var(--text-sub)" }}>
                        {formatDateSlash(t.date)} ・ {formatYen(getEffectiveAmount(t))}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={async () => {
                          await restoreTransaction(t.id);
                          showToast(`「${t.title}」を復元しました。`);
                        }}
                      >
                        <RotateCcw size={13} /> 復元
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-soft btn-sm"
                        onClick={() => permanentlyDeleteTransaction(t.id)}
                      >
                        完全削除
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
