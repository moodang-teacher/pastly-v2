"use client";

import { useState, type FormEvent } from "react";
import type { Question } from "@/types";
import { createClient } from "@/lib/supabase/client";
import type { QuestionFields, QuestionSet } from "./question-bank";

interface Props {
  question?: Question;
  teacherId: string;
  sets: QuestionSet[];
  initialSetId: string;
  canUseCommon: boolean;
  onCancel: () => void;
  onSave: (id: string, fields: QuestionFields, setId: string) => Promise<void>;
}

async function uploadImage(file: File, teacherId: string, questionId: string) {
  const source = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1200 / Math.max(source.width, source.height));
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("이미지를 처리할 수 없습니다.");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("이미지를 변환할 수 없습니다.")), "image/jpeg", 0.85);
    });
    const storage = createClient().storage.from("question-images");
    const path = `${teacherId}/${questionId}/${crypto.randomUUID()}.jpg`;
    const { error } = await storage.upload(path, jpeg, { contentType: "image/jpeg" });
    if (error) throw new Error(`이미지 업로드 실패 (${error.message})`);
    return storage.getPublicUrl(path).data.publicUrl;
  } finally {
    source.close();
  }
}

export default function QuestionEditor({ question, teacherId, sets, initialSetId, canUseCommon, onCancel, onSave }: Props) {
  const [id] = useState(() => question?.id ?? crypto.randomUUID());
  const [setId, setSetId] = useState(question ? question.question_set_id ?? "" : initialSetId);
  const [category, setCategory] = useState(question?.category ?? "");
  const [text, setText] = useState(question?.question_text ?? "");
  const [options, setOptions] = useState(Array.from({ length: 4 }, (_, index) => question?.options?.[index] ?? ""));
  const [answer, setAnswer] = useState(question?.answer_index ?? -1);
  const [explanation, setExplanation] = useState(question?.explanation ?? "");
  const [imageUrl, setImageUrl] = useState(question?.image_url ?? "");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [isCommon, setIsCommon] = useState(question?.is_common ?? false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (!text.trim() || options.some((option) => !option.trim()) || answer < 0 || answer > 3) {
      setError("문제 내용, 선택지 4개, 정답을 모두 입력해 주세요.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      let savedImage = imageUrl.trim();
      if (imageFile) {
        savedImage = await uploadImage(imageFile, teacherId, id);
        setImageUrl(savedImage);
        setImageFile(null);
      }
      await onSave(id, {
        category: category.trim() || "미분류",
        question_text: text.trim(),
        options: options.map((option) => option.trim()),
        answer_index: answer,
        explanation: explanation.trim() || null,
        image_url: savedImage || null,
        is_common: isCommon,
      }, setId);
    } catch (error) {
      setError(error instanceof Error ? error.message : "문항을 저장할 수 없습니다.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card p-5">
      <fieldset disabled={saving} className="space-y-4 disabled:opacity-60">
        <legend className="mb-4 font-black text-slate-900 dark:text-white">{question ? "문항 수정" : "한 문항 추가"}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-semibold">
            문제 묶음
            <select className="input-field mt-1" value={setId} onChange={(event) => setSetId(event.target.value)}>
              <option value="">미분류</option>
              {sets.map((set) => <option key={set.id} value={set.id}>{set.qualification} · {set.name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold">
            과목
            <input className="input-field mt-1" value={category} onChange={(event) => setCategory(event.target.value)} placeholder="예: 공중위생관리학" />
          </label>
        </div>
        <label className="block text-sm font-semibold">
          문제 내용
          <textarea className="input-field mt-1" rows={3} required value={text} onChange={(event) => setText(event.target.value)} />
        </label>
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">선택지와 정답</legend>
          {options.map((option, index) => (
            <div key={index} className="flex items-center gap-3">
              <label className="flex shrink-0 items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
                <input type="radio" name="answer" className="accent-brand-600" checked={answer === index} onChange={() => setAnswer(index)} required aria-label={`${index + 1}번을 정답으로 선택`} />
                {index + 1}번
              </label>
              <input className="input-field min-w-0" aria-label={`${index + 1}번 선택지`} required value={option} onChange={(event) => setOptions(options.map((value, i) => i === index ? event.target.value : value))} />
            </div>
          ))}
        </fieldset>
        <label className="block text-sm font-semibold">
          해설
          <textarea className="input-field mt-1" rows={2} value={explanation} onChange={(event) => setExplanation(event.target.value)} />
        </label>
        <div className="space-y-2">
          <label className="block text-sm font-semibold">
            이미지 주소
            <input className="input-field mt-1" value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} placeholder="https://… 또는 /images/…" />
          </label>
          <label className="block text-sm font-semibold">
            이미지 파일 {imageFile && `(${imageFile.name})`}
            <input className="mt-1 block w-full text-sm" type="file" accept="image/*" onChange={(event) => setImageFile(event.target.files?.[0] ?? null)} />
          </label>
        </div>
        {canUseCommon && (
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="accent-brand-600" checked={isCommon} onChange={(event) => setIsCommon(event.target.checked)} />
            미용 공통 문항
          </label>
        )}
        {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn-primary flex-1 py-3">{saving ? "저장 중…" : question ? "수정 저장" : "문항 추가"}</button>
          <button type="button" onClick={onCancel} className="rounded-xl px-4 py-3 text-sm font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">취소</button>
        </div>
      </fieldset>
    </form>
  );
}
