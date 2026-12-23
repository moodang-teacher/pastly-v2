"use client";

import { useState } from "react";
import { Upload } from "lucide-react";
import { parseQuestionJson, type QuestionFields, type QuestionSet } from "./question-bank";

type ImportedQuestion = QuestionFields & { id: string };

interface Props {
  sets: QuestionSet[];
  initialSetId: string;
  canUseCommon: boolean;
  onImport: (questions: ImportedQuestion[], setId: string) => Promise<void>;
}

export default function QuestionImporter({ sets, initialSetId, canUseCommon, onImport }: Props) {
  const [setId, setSetId] = useState(initialSetId);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [common, setCommon] = useState(false);
  const [preview, setPreview] = useState<ImportedQuestion[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function inspect(value: string) {
    setPreview([]);
    setError("");
    try {
      setPreview(parseQuestionJson(value).map((question) => ({ ...question, id: crypto.randomUUID() })));
    } catch (error) {
      setError(error instanceof Error ? error.message : "JSON을 확인할 수 없습니다.");
    }
  }

  async function readFile(file: File) {
    setBusy(true);
    setFileName(file.name);
    try {
      const contents = await file.text();
      setText(contents);
      inspect(contents);
    } catch {
      setText("");
      setPreview([]);
      setError("파일을 읽을 수 없습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (busy || !preview.length) return;
    setBusy(true);
    setError("");
    try {
      const questions = preview.map((q) => ({ ...q, is_common: canUseCommon && (common || q.is_common) }));
      await onImport(questions, setId);
    } catch (error) {
      setError(error instanceof Error ? error.message : "문항을 가져올 수 없습니다.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-5">
      <fieldset disabled={busy} className="space-y-4 disabled:opacity-60">
        <legend className="mb-4 font-black text-slate-900 dark:text-white">JSON 일괄 추가</legend>
        <label className="block text-sm font-semibold">
          저장할 문제 묶음
          <select className="input-field mt-1" value={setId} onChange={(event) => setSetId(event.target.value)}>
            <option value="">미분류</option>
            {sets.map((set) => <option key={set.id} value={set.id}>{set.qualification} · {set.name}</option>)}
          </select>
        </label>
        <label className="flex cursor-pointer flex-wrap items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm font-semibold dark:border-slate-700">
          <Upload size={16} aria-hidden="true" /> JSON 파일 선택
          <input className="w-full text-sm font-normal" type="file" accept=".json,application/json" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void readFile(file);
          }} />
          {fileName && <span className="break-all text-xs font-normal text-slate-500 dark:text-slate-400">{fileName}</span>}
        </label>
        <label className="block text-sm font-semibold">
          JSON 붙여넣기
          <textarea className="input-field mt-1 font-mono text-sm" rows={6} spellCheck={false} value={text} onChange={(event) => {
            setText(event.target.value);
            setPreview([]);
            setFileName("");
            setError("");
          }} />
        </label>
        <details className="text-sm text-slate-600 dark:text-slate-300">
          <summary className="cursor-pointer font-semibold">JSON 형식 보기</summary>
          <pre className="mt-2 overflow-x-auto rounded-xl bg-slate-100 p-3 text-xs dark:bg-slate-800">{`{
  "questions": [{
    "category": "공중위생관리학",
    "question_text": "문제 내용",
    "options": ["선택지 1", "선택지 2", "선택지 3", "선택지 4"],
    "answer_index": 0,
    "explanation": "선택 입력",
    "image_url": "/images/question/example.png"
  }]
}`}</pre>
        </details>
        {canUseCommon && (
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="accent-brand-600" checked={common} onChange={(event) => setCommon(event.target.checked)} />
            모든 문항을 미용 공통으로 지정
          </label>
        )}
        {error && <p role="alert" className="whitespace-pre-line text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        {preview.length > 0 && <p role="status" className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">{preview.length.toLocaleString()}개 문항이 확인되었습니다.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary flex-1 py-3 disabled:opacity-40" disabled={!text.trim()} onClick={() => inspect(text)}>JSON 확인</button>
          <button type="button" className="btn-primary flex-1 py-3 disabled:opacity-40" disabled={!preview.length} onClick={save}>{busy ? "처리 중…" : "문항 가져오기"}</button>
        </div>
      </fieldset>
    </div>
  );
}
