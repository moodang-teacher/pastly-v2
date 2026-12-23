"use client";

import { useState } from "react";
import { EXAM_LABELS, type ExamConfig, type ExamMode, type QuestionSet } from "./question-bank";

interface Props {
  mode: ExamMode;
  sets: QuestionSet[];
  savedConfig?: ExamConfig;
  onSave: (config: ExamConfig) => Promise<void>;
}

export default function ExamComposer({ mode, sets, savedConfig, onSave }: Props) {
  const [selected, setSelected] = useState(savedConfig?.question_set_ids ?? []);
  const [includeLegacy, setIncludeLegacy] = useState(savedConfig?.include_legacy ?? true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();

  async function save() {
    if (saving || (!includeLegacy && selected.length === 0)) return;
    setSaving(true);
    setMessage(undefined);
    try {
      await onSave({ exam_type: mode, question_set_ids: selected, include_legacy: includeLegacy });
      setMessage({ text: `${EXAM_LABELS[mode]} 출제 구성을 저장했습니다.` });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "출제 구성을 저장할 수 없습니다.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card p-5">
      <fieldset disabled={saving} className="space-y-4 disabled:opacity-60">
        <legend className="mb-3 font-black text-slate-900 dark:text-white">{EXAM_LABELS[mode]}에 사용할 문제</legend>
        {mode === "past_exam" && <p className="text-sm text-slate-500 dark:text-slate-400">Crash Test도 이 구성을 사용합니다.</p>}
        <label className="flex items-start gap-3 rounded-xl bg-slate-50 p-3 text-sm font-semibold dark:bg-slate-800">
          <input type="checkbox" className="mt-0.5 accent-brand-600" checked={includeLegacy} onChange={(event) => setIncludeLegacy(event.target.checked)} />
          기존 전공 출제 문제 포함
        </label>
        {sets.length === 0 ? <p className="text-sm text-slate-500 dark:text-slate-400">문제은행에서 묶음을 만들면 여기에 표시됩니다.</p> : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {sets.map((set) => (
              <label key={set.id} className="flex items-start gap-3 py-3 text-sm">
                <input type="checkbox" className="mt-0.5 accent-brand-600" checked={selected.includes(set.id)} onChange={(event) => {
                  const checked = event.target.checked;
                  setSelected((current) => checked ? [...current, set.id] : current.filter((id) => id !== set.id));
                }} />
                <span className="min-w-0 break-words font-semibold">{set.name}<span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">{set.qualification}</span></span>
              </label>
            ))}
          </div>
        )}
        {!includeLegacy && selected.length === 0 && <p className="text-sm text-rose-600 dark:text-rose-400">문제 묶음을 하나 이상 선택해 주세요.</p>}
        {message && <p role={message.error ? "alert" : "status"} className={`text-sm ${message.error ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`}>{message.text}</p>}
        <button type="button" className="btn-primary py-3 disabled:opacity-40" disabled={!includeLegacy && selected.length === 0} onClick={save}>{saving ? "저장 중…" : "출제 구성 저장"}</button>
      </fieldset>
    </section>
  );
}
