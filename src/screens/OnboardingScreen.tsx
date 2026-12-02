import React, { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { createProject, importBackupJsonText } from "../data/repositories";
import { addDays, toDateStr } from "../domain/budgetCalculator";
import { PROJECT_TEMPLATES } from "../domain/templates";
import type { TemplateKey } from "../domain/types";
import { useToast } from "../components/ToastProvider";

interface OnboardingScreenProps {
  onCompleted?: () => void;
}

// 初回起動時のライフイベント選択＆30秒スタートオンボーディング
export const OnboardingScreen: React.FC<OnboardingScreenProps> = ({ onCompleted }) => {
  const { showToast } = useToast();
  const [templateKey, setTemplateKey] = useState<TemplateKey>("travel");
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState(toDateStr(new Date()));
  const [endDate, setEndDate] = useState(toDateStr(addDays(new Date(), 60)));
  const [budgetInput, setBudgetInput] = useState("180000");
  const [creating, setCreating] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const selectedTemplate =
    PROJECT_TEMPLATES.find((t) => t.key === templateKey) ?? PROJECT_TEMPLATES[0];

  const handleSelectTemplate = (key: TemplateKey) => {
    setTemplateKey(key);
    const tpl = PROJECT_TEMPLATES.find((t) => t.key === key);
    if (tpl) {
      setBudgetInput(String(tpl.suggestedBudget));
    }
  };

  const handleCreate = async () => {
    const projectName = name.trim() || selectedTemplate.exampleName;
    const budget = Number(budgetInput);
    if (!Number.isFinite(budget) || budget < 0) {
      showToast("総予算には0以上の数値を入力してください。", { type: "error" });
      return;
    }
    if (startDate && endDate && startDate > endDate) {
      showToast("終了日は開始日以降の日付にしてください。", { type: "error" });
      return;
    }

    setCreating(true);
    try {
      await createProject({
        name: projectName,
        templateKey,
        startDate: startDate || null,
        endDate: endDate || null,
        initialBudget: budget,
        useTemplateCategories: templateKey !== "custom",
      });
      showToast(`「${projectName}」を作成しました！`);
      onCompleted?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "作成に失敗しました。", { type: "error" });
    } finally {
      setCreating(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importBackupJsonText(text, "replace");
      showToast(
        res.sourceVersion === 2
          ? `v2バックアップ（${res.projectCount}件）を自動移行しました！`
          : `バックアップ（${res.projectCount}件）を復元しました！`,
      );
      onCompleted?.();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "バックアップの読み込みに失敗しました。",
        { type: "error" },
      );
    }
  };

  return (
    <div style={{ padding: "28px 18px 40px", maxWidth: 560, margin: "0 auto" }}>
      <div style={{ marginBottom: 20 }}>
        <div
          style={{
            fontSize: 12,
            fontWeight: 800,
            color: "var(--accent)",
            letterSpacing: "0.08em",
            marginBottom: 6,
          }}
        >
          よさんノート v3
        </div>
        <h1 style={{ fontSize: 23, fontWeight: 800, margin: "0 0 8px", lineHeight: 1.35 }}>
          大切なイベントの予算を、
          <br />
          安心して使える形に。
        </h1>
        <p style={{ fontSize: 13, color: "var(--text-sub)", margin: 0 }}>
          予定の見積もりも、お祝い金や割り勘の戻りも、レシートも。ログイン不要でスマホに安全保存します。
        </p>
      </div>

      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 10 }}>
          1. イベントの種類を選ぶ
        </h2>
        <div className="template-grid">
          {PROJECT_TEMPLATES.map((tpl) => (
            <button
              key={tpl.key}
              type="button"
              className={`template-card ${templateKey === tpl.key ? "active" : ""}`}
              onClick={() => handleSelectTemplate(tpl.key)}
            >
              <div className="tpl-emoji">{tpl.emoji}</div>
              <div className="tpl-name">{tpl.label}</div>
              <div className="tpl-desc">{tpl.description}</div>
            </button>
          ))}
        </div>

        <h2 className="card-title" style={{ margin: "18px 0 8px" }}>
          2. 予算と期間を決める
        </h2>

        <div className="field" style={{ marginTop: 0 }}>
          <label htmlFor="onb-name">プロジェクト名</label>
          <input
            id="onb-name"
            className="input"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={`例: ${selectedTemplate.exampleName}`}
          />
        </div>

        <div className="field">
          <label htmlFor="onb-budget">総予算額（円）</label>
          <input
            id="onb-budget"
            className="input num"
            type="number"
            min="0"
            step="1000"
            value={budgetInput}
            onChange={(e) => setBudgetInput(e.target.value)}
          />
        </div>

        <div className="field-row" style={{ marginTop: 12 }}>
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="onb-start">開始日（任意）</label>
            <input
              id="onb-start"
              className="input num"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="onb-end">終了日（任意）</label>
            <input
              id="onb-end"
              className="input num"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-full"
          style={{ marginTop: 18 }}
          disabled={creating}
          onClick={handleCreate}
        >
          {creating ? "作成中..." : "この内容ではじめる"}
        </button>
      </div>

      <div className="card" style={{ marginTop: 12, textAlign: "center" }}>
        <p style={{ fontSize: 12, color: "var(--text-sub)", margin: "0 0 10px" }}>
          以前お使いのバックアップ（v2 / v3 の JSON ファイル）をお持ちですか？
        </p>
        <button
          type="button"
          className="btn btn-secondary btn-full"
          onClick={() => fileRef.current?.click()}
        >
          <Upload size={16} /> バックアップから復元・移行する
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          style={{ display: "none" }}
          onChange={handleImportFile}
        />
      </div>
    </div>
  );
};
