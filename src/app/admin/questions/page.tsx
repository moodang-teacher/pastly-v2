"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Download, Pencil, Plus, Search } from "lucide-react";
import LoadingScreen from "@/components/LoadingScreen";
import { createClient } from "@/lib/supabase/client";
import type { Question, Teacher } from "@/types";
import ExamComposer from "./ExamComposer";
import QuestionEditor from "./QuestionEditor";
import QuestionImporter from "./QuestionImporter";
import { EXAM_LABELS, type ExamConfig, type ExamMode, type QuestionFields, type QuestionSet } from "./question-bank";

const PAGE_SIZE = 25;
const TABS = { bank: "문제은행", add: "문제 추가", exam: "출제 구성" } as const;
type Tab = keyof typeof TABS;
type Notice = { text: string; error?: boolean };

function errorMessage(error: unknown, fallback: string) {
  return error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message : fallback;
}

export default function QuestionsPage() {
  const supabase = createClient();
  const [teacher, setTeacher] = useState<Teacher | null>(null);
  const [sets, setSets] = useState<QuestionSet[]>([]);
  const [configs, setConfigs] = useState<ExamConfig[]>([]);
  const [initError, setInitError] = useState("");
  const [tab, setTab] = useState<Tab>("bank");
  const [mode, setMode] = useState<ExamMode>("past_exam");
  const [addMethod, setAddMethod] = useState<"json" | "single">("json");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState<{ questions: Question[]; total: number; error?: string } | null>(null);
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<Question>();
  const [selected, setSelected] = useState<string[]>([]);
  const [moveTarget, setMoveTarget] = useState("");
  const [setDraft, setSetDraft] = useState<{ id?: string; qualification: string; name: string }>();

  const activeSet = sets.find((set) => set.id === filter);
  const teacherId = teacher?.id;
  const parentDepartment = teacher?.department?.parent_id;
  const sortedSets = [...sets].sort((a, b) => a.qualification.localeCompare(b.qualification, "ko") || a.name.localeCompare(b.name, "ko"));

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError || !user) throw authError || new Error("로그인 정보가 없습니다.");
        const { data: profile, error: profileError } = await supabase
          .from("teachers").select("*, department:departments(*)").eq("user_id", user.id).single();
        if (profileError) throw profileError;
        const [setResult, configResult] = await Promise.all([
          supabase.from("question_sets").select("id, qualification, name").eq("teacher_id", profile.id),
          supabase.from("teacher_exam_configs").select("exam_type, question_set_ids, include_legacy").eq("teacher_id", profile.id),
        ]);
        if (setResult.error || configResult.error) throw setResult.error || configResult.error;
        if (!active) return;
        setSets(setResult.data ?? []);
        setConfigs((configResult.data ?? []) as ExamConfig[]);
        setTeacher(profile);
      } catch (error) {
        if (active) setInitError(errorMessage(error, "문제은행을 열 수 없습니다."));
      }
    }
    void load();
    return () => { active = false; };
  }, [supabase]);

  useEffect(() => {
    if (!teacherId || tab !== "bank") return;
    let active = true;
    setList(null);
    async function load() {
      let query = supabase.from("questions").select("*", { count: "exact" }).eq("uploaded_by", teacherId!);
      if (filter === "unassigned") query = query.is("question_set_id", null);
      else if (filter !== "all") query = query.eq("question_set_id", filter);
      if (search) query = query.ilike("question_text", `%${search.replace(/[\\%_*]/g, "\\$&")}%`);
      const { data, count, error } = await query.order("created_at", { ascending: false })
        .order("id", { ascending: false }).range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
      if (!active) return;
      if (error) setList({ questions: [], total: 0, error: error.message });
      else if (!data.length && page > 0) setPage(Math.max(0, Math.ceil((count ?? 0) / PAGE_SIZE) - 1));
      else setList({ questions: data, total: count ?? 0 });
    }
    void load();
    return () => { active = false; };
  }, [supabase, teacherId, tab, filter, search, page, revision]);

  function refreshList() {
    setSelected([]);
    setMoveTarget("");
    setRevision((value) => value + 1);
  }

  function changeFilter(value: string) {
    setFilter(value);
    setPage(0);
    setSelected([]);
    setMoveTarget("");
  }

  function showBank(setId: string) {
    setEditor(undefined);
    setSearch("");
    setSearchInput("");
    changeFilter(setId || "unassigned");
    setTab("bank");
    refreshList();
  }

  async function saveSet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!teacher || !setDraft || busy) return;
    const values = { qualification: setDraft.qualification.trim(), name: setDraft.name.trim() };
    if (!values.name || !values.qualification) {
      setNotice({ text: "자격증 이름과 묶음 이름을 입력해 주세요.", error: true });
      return;
    }
    setBusy(true);
    const query = setDraft.id
      ? supabase.from("question_sets").update(values).eq("id", setDraft.id).eq("teacher_id", teacher.id)
      : supabase.from("question_sets").insert({ ...values, teacher_id: teacher.id });
    const { data, error } = await query.select("id, qualification, name").single();
    setBusy(false);
    if (error) {
      setNotice({ text: error.code === "23505" ? "같은 자격증에 이미 이 이름의 묶음이 있습니다." : error.message, error: true });
      return;
    }
    setSets((current) => [...current.filter((set) => set.id !== data.id), data]);
    setSetDraft(undefined);
    changeFilter(data.id);
    setNotice({ text: "문제 묶음을 저장했습니다." });
  }

  async function importQuestions(questions: (QuestionFields & { id: string })[], setId: string) {
    if (!teacher) return;
    const rows = questions.map((question) => ({
      ...question,
      exam_type: null,
      question_set_id: setId || null,
      department_id: question.is_common ? parentDepartment ?? teacher.department_id : teacher.department_id,
      uploaded_by: teacher.id,
    }));
    const { error } = await supabase.from("questions").upsert(rows, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    showBank(setId);
    setNotice({ text: `${rows.length.toLocaleString()}개 문항을 가져왔습니다.` });
  }

  async function saveQuestion(id: string, fields: QuestionFields, setId: string) {
    if (!teacher) return;
    const values = {
      ...fields,
      question_set_id: setId || null,
      department_id: editor && Boolean(editor.is_common) === fields.is_common
        ? editor.department_id
        : fields.is_common ? parentDepartment ?? teacher.department_id : teacher.department_id,
    };
    if (editor) {
      const { error } = await supabase.from("questions").update(values).eq("id", id)
        .eq("uploaded_by", teacher.id).select("id").single();
      if (error) throw new Error(error.message);
      setEditor(undefined);
      if (setId !== (editor.question_set_id ?? "") && filter !== "all") changeFilter(setId || "unassigned");
      refreshList();
    } else {
      const { error } = await supabase.from("questions").upsert({ ...values, id, exam_type: null, uploaded_by: teacher.id }, { onConflict: "id", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
      showBank(setId);
    }
    setNotice({ text: editor ? "문항을 수정했습니다." : "문항을 추가했습니다." });
  }

  async function saveConfig(config: ExamConfig) {
    if (!teacher) return;
    const { error } = await supabase.from("teacher_exam_configs").upsert({ ...config, teacher_id: teacher.id });
    if (error) throw new Error(error.message);
    setConfigs((current) => [...current.filter((entry) => entry.exam_type !== config.exam_type), config]);
  }

  async function moveQuestions() {
    if (!teacher || !moveTarget || !selected.length || busy) return;
    setBusy(true);
    const { data, error } = await supabase.from("questions")
      .update({ question_set_id: moveTarget === "unassigned" ? null : moveTarget })
      .eq("uploaded_by", teacher.id).in("id", selected).select("id");
    setBusy(false);
    setNotice(error ? { text: error.message, error: true } : { text: `${data.length}개 문항의 묶음을 변경했습니다.` });
    if (!error) refreshList();
  }

  async function changeQuestionStatus(question: Question, remove = false) {
    if (!teacher || busy) return;
    if (remove && !confirm("문항을 삭제하면 이 문항의 오답 기록도 삭제됩니다. 삭제하시겠습니까?")) return;
    setBusy(true);
    const query = remove ? supabase.from("questions").delete()
      : supabase.from("questions").update({ is_active: !question.is_active });
    const { error } = await query.eq("id", question.id).eq("uploaded_by", teacher.id).select("id").single();
    setBusy(false);
    setNotice(error ? { text: error.message, error: true }
      : { text: remove ? "문항을 삭제했습니다." : question.is_active ? "문항을 비활성화했습니다." : "문항을 활성화했습니다." });
    if (!error) refreshList();
  }

  async function exportQuestions(legacy = false) {
    if (!teacher || busy) return;
    setBusy(true);
    try {
      const questions: Question[] = [];
      const batchSize = 250;
      for (let offset = 0; ; offset += batchSize) {
        let query = supabase.from("questions").select("*");
        if (legacy) query = query.eq("department_id", teacher.department_id).eq("is_active", true).not("exam_type", "is", null);
        else {
          query = query.eq("uploaded_by", teacher.id);
          if (filter === "unassigned") query = query.is("question_set_id", null);
          else if (filter !== "all") query = query.eq("question_set_id", filter);
        }
        const { data, error } = await query.order("category").order("id").range(offset, offset + batchSize - 1);
        if (error) throw new Error(error.message);
        questions.push(...data);
        if (data.length < batchSize) break;
      }
      const payload = { questions: questions.map((question) => ({
        category: question.category,
        question_text: question.question_text,
        options: question.options,
        answer_index: question.answer_index,
        ...(question.exam_type ? { exam_type: question.exam_type } : {}),
        ...(question.explanation ? { explanation: question.explanation } : {}),
        ...(question.image_url ? { image_url: question.image_url } : {}),
        ...(question.is_common ? { is_common: true } : {}),
      })) };
      const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${(legacy ? teacher.department?.name : activeSet?.name) || "문제은행"}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      setNotice({ text: errorMessage(error, "JSON을 내보낼 수 없습니다."), error: true });
    } finally {
      setBusy(false);
    }
  }

  if (initError) return <div className="card p-5"><p role="alert" className="text-sm text-rose-600 dark:text-rose-400">문제은행을 불러오지 못했습니다. {initError}</p></div>;
  if (!teacher) return <LoadingScreen />;

  const tabClass = (active: boolean) => `rounded-xl px-3 py-2.5 text-sm font-bold ${active
    ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`;

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-black text-slate-900 dark:text-white">문제 관리</h1>
      </header>
      <nav aria-label="문제 관리 메뉴" className="grid grid-cols-3 gap-1 rounded-2xl border border-slate-200 p-1 dark:border-slate-800">
        {(Object.keys(TABS) as Tab[]).map((item) => (
          <button key={item} type="button" className={tabClass(tab === item)} aria-current={tab === item ? "page" : undefined} onClick={() => {
            if (item === tab) return;
            setTab(item);
            setNotice(undefined);
            setEditor(undefined);
            setSetDraft(undefined);
            setSelected([]);
            setMoveTarget("");
          }}>{TABS[item]}</button>
        ))}
      </nav>

      {notice && <p role={notice.error ? "alert" : "status"} className={`rounded-xl px-3 py-2 text-sm ${notice.error ? "bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300" : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"}`}>{notice.text}</p>}

      {tab !== "exam" && !editor && (
        <div className="flex flex-wrap justify-end gap-2">
          {tab === "bank" && activeSet && <button type="button" className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800" onClick={() => setSetDraft(activeSet)}><Pencil size={15} /> 묶음 이름 수정</button>}
          <button type="button" className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-slate-800" onClick={() => setSetDraft({ qualification: activeSet?.qualification ?? "", name: "" })}><Plus size={16} /> 새 문제 묶음</button>
        </div>
      )}

      {setDraft && (
        <form onSubmit={saveSet} className="card p-5">
          <fieldset disabled={busy} className="space-y-4 disabled:opacity-60">
            <legend className="mb-4 font-black">{setDraft.id ? "문제 묶음 수정" : "새 문제 묶음"}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-semibold">자격증 이름<input className="input-field mt-1" value={setDraft.qualification} required onChange={(event) => setSetDraft({ ...setDraft, qualification: event.target.value })} /></label>
              <label className="text-sm font-semibold">묶음 이름<input className="input-field mt-1" value={setDraft.name} required onChange={(event) => setSetDraft({ ...setDraft, name: event.target.value })} /></label>
            </div>
            <div className="flex gap-2">
              <button className="btn-primary flex-1 py-3">묶음 저장</button>
              <button type="button" className={tabClass(false)} onClick={() => setSetDraft(undefined)}>취소</button>
            </div>
          </fieldset>
        </form>
      )}

      {tab === "bank" && editor && (
        <QuestionEditor key={editor.id} question={editor} teacherId={teacher.id} sets={sortedSets} initialSetId="" canUseCommon={Boolean(parentDepartment)} onCancel={() => setEditor(undefined)} onSave={saveQuestion} />
      )}

      {tab === "bank" && !editor && (
        <section className="card space-y-4 p-5" aria-label="문항 목록">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-black">문항 {list && !list.error ? `${list.total.toLocaleString()}개` : "목록"}</h2>
            <button type="button" className="flex items-center gap-1.5 text-sm font-bold text-brand-700 disabled:opacity-40 dark:text-brand-300" disabled={busy} onClick={() => void exportQuestions()}><Download size={15} /> JSON 내보내기</button>
          </div>
          <select aria-label="문제 묶음으로 분류" className="input-field" value={filter} onChange={(event) => changeFilter(event.target.value)}>
            <option value="all">전체 묶음</option>
            <option value="unassigned">미분류</option>
            {sortedSets.map((set) => <option key={set.id} value={set.id}>{set.qualification} · {set.name}</option>)}
          </select>
          <form className="flex gap-2" onSubmit={(event) => {
            event.preventDefault();
            setSearch(searchInput.trim());
            setPage(0);
            setSelected([]);
          }}>
            <input type="search" aria-label="문제 내용 검색" className="input-field min-w-0" placeholder="문제 내용 검색" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} />
            <button className="flex shrink-0 items-center gap-1 rounded-xl px-2 text-sm font-bold text-slate-600 dark:text-slate-300"><Search size={16} /> 검색</button>
          </form>
          {selected.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-2 dark:bg-slate-800">
              <span className="px-1 text-sm font-semibold">{selected.length}개 선택</span>
              <select aria-label="이동할 묶음" className="min-w-0 flex-1 rounded-lg bg-white p-2 text-sm dark:bg-slate-900" value={moveTarget} onChange={(event) => setMoveTarget(event.target.value)}>
                <option value="">이동할 묶음 선택</option>
                <option value="unassigned">미분류</option>
                {sortedSets.map((set) => <option key={set.id} value={set.id}>{set.qualification} · {set.name}</option>)}
              </select>
              <button type="button" className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-40" disabled={busy || !moveTarget} onClick={moveQuestions}>이동</button>
            </div>
          )}
          {!list && <p role="status" className="py-5 text-center text-sm text-slate-500">문항을 불러오는 중…</p>}
          {list?.error && <p role="alert" className="py-3 text-sm text-rose-600 dark:text-rose-400">{list.error} <button type="button" className="underline" onClick={refreshList}>다시 시도</button></p>}
          {list && !list.error && list.questions.length === 0 && <p className="py-5 text-center text-sm text-slate-500 dark:text-slate-400">{search ? "검색 결과가 없습니다." : "이 목록에 문항이 없습니다."}</p>}
          {list && list.questions.length > 0 && (
            <>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <input type="checkbox" className="accent-brand-600" checked={selected.length === list.questions.length} onChange={(event) => setSelected(event.target.checked ? list.questions.map((question) => question.id) : [])} />
                현재 페이지 전체 선택
              </label>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {list.questions.map((question) => {
                  const set = sets.find((candidate) => candidate.id === question.question_set_id);
                  return (
                    <li key={question.id} className="flex items-start gap-3 py-3">
                      <input type="checkbox" aria-label={`${question.question_text} 선택`} className="mt-1 accent-brand-600" checked={selected.includes(question.id)} onChange={(event) => {
                        const checked = event.target.checked;
                        setSelected((current) => checked ? [...current, question.id] : current.filter((id) => id !== question.id));
                      }} />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 break-words text-sm font-semibold">{question.question_text}</p>
                        <p className="mt-1 break-words text-xs text-slate-500 dark:text-slate-400">{[set?.name ?? "미분류", question.category, question.is_common && "미용 공통", !question.is_active && "비활성"].filter(Boolean).join(" · ")}</p>
                        <div className="mt-1 flex flex-wrap gap-3 text-xs font-semibold">
                          <button type="button" className="text-brand-700 dark:text-brand-300" disabled={busy} onClick={() => { setSetDraft(undefined); setEditor(question); setNotice(undefined); }}>수정</button>
                          <button type="button" className="text-slate-500 dark:text-slate-400" disabled={busy} onClick={() => void changeQuestionStatus(question)}>{question.is_active ? "비활성화" : "활성화"}</button>
                          <button type="button" className="text-rose-600 dark:text-rose-400" disabled={busy} onClick={() => void changeQuestionStatus(question, true)}>삭제</button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {list.total > PAGE_SIZE && <div className="flex items-center justify-between text-sm">
                <button type="button" className="p-2 font-semibold disabled:opacity-40" disabled={page === 0} onClick={() => { setPage(page - 1); setSelected([]); }}>이전</button>
                <span className="text-slate-500 dark:text-slate-400">{page + 1} / {Math.ceil(list.total / PAGE_SIZE)}</span>
                <button type="button" className="p-2 font-semibold disabled:opacity-40" disabled={(page + 1) * PAGE_SIZE >= list.total} onClick={() => { setPage(page + 1); setSelected([]); }}>다음</button>
              </div>}
            </>
          )}
          <button type="button" className="text-xs font-semibold text-slate-500 hover:underline disabled:opacity-40 dark:text-slate-400" disabled={busy} onClick={() => void exportQuestions(true)}>기존 전공 문제 내보내기</button>
        </section>
      )}

      {tab === "add" && (
        <>
          <div className="flex gap-2" aria-label="문항 추가 방식">
            <button type="button" className={tabClass(addMethod === "json")} aria-pressed={addMethod === "json"} onClick={() => setAddMethod("json")}>JSON 일괄 추가</button>
            <button type="button" className={tabClass(addMethod === "single")} aria-pressed={addMethod === "single"} onClick={() => setAddMethod("single")}>직접 입력</button>
          </div>
          {addMethod === "json"
            ? <QuestionImporter sets={sortedSets} initialSetId={activeSet?.id ?? ""} canUseCommon={Boolean(parentDepartment)} onImport={importQuestions} />
            : <QuestionEditor teacherId={teacher.id} sets={sortedSets} initialSetId={activeSet?.id ?? ""} canUseCommon={Boolean(parentDepartment)} onCancel={() => setTab("bank")} onSave={saveQuestion} />}
        </>
      )}

      {tab === "exam" && (
        <>
          <div className="flex gap-2" aria-label="시험 유형">
            {(Object.keys(EXAM_LABELS) as ExamMode[]).map((exam) => <button key={exam} type="button" className={tabClass(mode === exam)} aria-pressed={mode === exam} onClick={() => setMode(exam)}>{EXAM_LABELS[exam]}</button>)}
          </div>
          <ExamComposer key={mode} mode={mode} sets={sortedSets} savedConfig={configs.find((config) => config.exam_type === mode)} onSave={saveConfig} />
        </>
      )}
    </div>
  );
}
