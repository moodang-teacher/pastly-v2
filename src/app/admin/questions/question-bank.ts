import type { Question } from "@/types";

export type ExamMode = "past_exam" | "mock";

export type QuestionSet = {
  id: string;
  qualification: string;
  name: string;
};

export type ExamConfig = {
  exam_type: ExamMode;
  question_set_ids: string[];
  include_legacy: boolean;
};

export const EXAM_LABELS: Record<ExamMode, string> = {
  past_exam: "기출문제",
  mock: "모의고사",
};

export type QuestionFields = Pick<Question,
  "category" | "question_text" | "options" | "answer_index" | "explanation" | "image_url"
> & { is_common: boolean };

export function parseQuestionJson(text: string): QuestionFields[] {
  let payload: unknown;
  try {
    payload = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("JSON 형식을 확인해 주세요.");
  }

  const rows = Array.isArray(payload)
    ? payload
    : (payload as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("문항 배열 또는 questions 배열에 문항을 한 개 이상 넣어 주세요.");
  }

  const errors: string[] = [];
  const questions = rows.flatMap((row: unknown, index): QuestionFields[] => {
    if (!row || typeof row !== "object") {
      errors.push(`${index + 1}번 문항은 객체여야 합니다.`);
      return [];
    }
    const q = row as Record<string, unknown>;
    const text = typeof q.question_text === "string" ? q.question_text.trim() : "";
    const options = q.options;
    const answer = q.answer_index;
    const image = q.image_url || q.image;
    if (!text || !Array.isArray(options) || options.length !== 4 ||
        !options.every((option) => typeof option === "string" && option.trim()) ||
        typeof answer !== "number" || !Number.isInteger(answer) || answer < 0 || answer > 3) {
      errors.push(`${index + 1}번 문항의 문제 내용, 선택지 4개, 정답 번호(0~3)를 확인해 주세요.`);
      return [];
    }
    return [{
      category: typeof q.category === "string" && q.category.trim() ? q.category.trim() : "미분류",
      question_text: text,
      options: options.map((option: string) => option.trim()),
      answer_index: answer,
      explanation: typeof q.explanation === "string" ? q.explanation.trim() || null : null,
      image_url: typeof image === "string" ? image.trim() || null : null,
      is_common: q.is_common === true,
    }];
  });
  if (errors.length) {
    const remaining = errors.length > 5 ? ` 외 ${errors.length - 5}건` : "";
    throw new Error(errors.slice(0, 5).join("\n") + remaining);
  }
  return questions;
}
