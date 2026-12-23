BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS teacher_id UUID REFERENCES public.teachers(id);

-- On fresh schemas the original multi-row seed could not see the beauty
-- parent row from inside the same INSERT statement.
UPDATE public.departments child SET parent_id = parent.id
FROM public.departments parent
WHERE child.parent_id IS NULL AND parent.slug = 'beauty'
  AND child.slug IN ('beauty-hair', 'beauty-nail', 'beauty-skin', 'beauty-makeup');

-- Move legacy common questions into the shared pool while keeping question IDs.
UPDATE public.questions q SET department_id = parent.id
FROM public.departments child
JOIN public.departments parent ON parent.id = child.parent_id AND parent.slug = 'beauty'
WHERE q.department_id = child.id AND q.is_common = true;

CREATE TABLE public.question_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  qualification TEXT NOT NULL CHECK (btrim(qualification) <> ''),
  name TEXT NOT NULL CHECK (btrim(name) <> ''),
  UNIQUE (id, teacher_id)
);

CREATE UNIQUE INDEX question_sets_teacher_name_idx
  ON public.question_sets (teacher_id, lower(qualification), lower(name));

ALTER TABLE public.questions
  ALTER COLUMN exam_type DROP NOT NULL,
  ADD COLUMN question_set_id UUID,
  ADD CONSTRAINT questions_set_owner_required
    CHECK (question_set_id IS NULL OR uploaded_by IS NOT NULL),
  ADD CONSTRAINT questions_set_owner_fk FOREIGN KEY (question_set_id, uploaded_by)
    REFERENCES public.question_sets(id, teacher_id);

CREATE INDEX questions_set_idx ON public.questions (question_set_id, uploaded_by)
  WHERE question_set_id IS NOT NULL;
CREATE INDEX questions_legacy_pool_idx ON public.questions (department_id, exam_type)
  WHERE is_active AND exam_type IS NOT NULL;
CREATE INDEX questions_teacher_list_idx ON public.questions (uploaded_by, created_at DESC, id DESC);

-- Each row is the entire configuration for one teacher and one exam type.
CREATE TABLE public.teacher_exam_configs (
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  exam_type TEXT NOT NULL CHECK (exam_type IN ('past_exam', 'mock')),
  question_set_ids UUID[] NOT NULL DEFAULT '{}',
  include_legacy BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (teacher_id, exam_type),
  CHECK (include_legacy OR cardinality(question_set_ids) > 0),
  CHECK (array_position(question_set_ids, NULL) IS NULL)
);

ALTER TABLE public.question_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_exam_configs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.question_sets, public.teacher_exam_configs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.question_sets, public.teacher_exam_configs TO authenticated;

CREATE POLICY question_sets_teacher_manage ON public.question_sets FOR ALL TO authenticated
  USING (teacher_id IN (SELECT id FROM public.teachers WHERE user_id = auth.uid()))
  WITH CHECK (teacher_id IN (SELECT id FROM public.teachers WHERE user_id = auth.uid()));

CREATE POLICY teacher_exam_configs_teacher_manage ON public.teacher_exam_configs FOR ALL TO authenticated
  USING (teacher_id IN (SELECT id FROM public.teachers WHERE user_id = auth.uid()))
  WITH CHECK (
    teacher_id IN (SELECT id FROM public.teachers WHERE user_id = auth.uid())
    AND NOT EXISTS (
      SELECT 1 FROM unnest(question_set_ids) AS selected(set_id)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.question_sets qs
        WHERE qs.id = selected.set_id AND qs.teacher_id = teacher_exam_configs.teacher_id
      )
    )
  );

DROP POLICY IF EXISTS questions_public_read ON public.questions;
CREATE POLICY questions_public_read ON public.questions FOR SELECT
  USING (is_active = true AND exam_type IS NOT NULL);

DROP POLICY IF EXISTS questions_teacher_read ON public.questions;
CREATE POLICY questions_teacher_read ON public.questions FOR SELECT TO authenticated
  USING (uploaded_by IN (SELECT id FROM public.teachers WHERE user_id = auth.uid()));

CREATE POLICY questions_wrong_answer_read ON public.questions FOR SELECT TO authenticated
  USING (is_active = true AND EXISTS (
    SELECT 1 FROM public.wrong_answers wa
    JOIN public.students s ON s.id = wa.student_id
    WHERE wa.question_id = questions.id AND s.user_id = auth.uid()
  ));

CREATE OR REPLACE FUNCTION public.get_quiz_questions(p_department_id UUID, p_exam_type TEXT)
RETURNS TABLE (question JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_dept public.departments%ROWTYPE;
  v_teacher_id UUID;
  v_exam_type TEXT;
  v_set_ids UUID[] := '{}';
  v_include_legacy BOOLEAN := true;
  v_specialty_limit INTEGER;
  v_common_limit INTEGER;
  v_total_limit INTEGER;
BEGIN
  IF v_user_id IS NULL OR p_exam_type IS NULL OR p_exam_type NOT IN ('past_exam', 'mock', 'crash') THEN
    RETURN;
  END IF;

  SELECT * INTO v_dept FROM public.departments WHERE id = p_department_id;
  IF NOT FOUND THEN RETURN; END IF;

  -- Teacher preview uses their own configuration. Students follow their cohort
  -- first, then the teacher they selected at signup, within their own department.
  SELECT id INTO v_teacher_id FROM public.teachers
  WHERE user_id = v_user_id AND department_id = p_department_id;
  IF NOT FOUND THEN
    SELECT COALESCE(cohort_teacher.id, assigned_teacher.id) INTO v_teacher_id
    FROM public.students s
    LEFT JOIN public.cohorts c ON c.id = s.cohort_id AND c.department_id = s.department_id
    LEFT JOIN public.teachers cohort_teacher
      ON cohort_teacher.id = c.teacher_id AND cohort_teacher.department_id = s.department_id
    LEFT JOIN public.teachers assigned_teacher
      ON assigned_teacher.id = s.teacher_id AND assigned_teacher.department_id = s.department_id
    WHERE s.user_id = v_user_id AND s.department_id = p_department_id;
    IF NOT FOUND THEN RETURN; END IF;
  END IF;

  v_exam_type := CASE WHEN p_exam_type = 'crash' THEN 'past_exam' ELSE p_exam_type END;
  SELECT config.question_set_ids, config.include_legacy
    INTO v_set_ids, v_include_legacy
  FROM public.teacher_exam_configs config
  WHERE config.teacher_id = v_teacher_id AND config.exam_type = v_exam_type;
  IF NOT FOUND THEN
    v_set_ids := '{}';
    v_include_legacy := true;
  END IF;

  v_specialty_limit := v_dept.specialty_count;
  v_common_limit := CASE WHEN v_dept.parent_id IS NULL THEN 0 ELSE v_dept.common_count END;
  v_total_limit := v_specialty_limit + v_common_limit;
  IF p_exam_type = 'crash' THEN
    v_specialty_limit := CASE WHEN v_common_limit > 0
      THEN round(20.0 * v_specialty_limit / v_total_limit)::INTEGER ELSE 20 END;
    v_common_limit := 20 - v_specialty_limit;
    v_total_limit := 20;
  END IF;

  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT q.*, v_common_limit > 0 AND q.is_common IS TRUE AS pool_common
    FROM public.questions q
    WHERE q.is_active = true AND (
      (q.uploaded_by = v_teacher_id AND q.question_set_id = ANY(v_set_ids))
      OR (v_include_legacy AND q.exam_type = v_exam_type AND (
        (q.department_id = p_department_id AND (v_common_limit = 0 OR q.is_common = false))
        OR (v_common_limit > 0 AND q.department_id = v_dept.parent_id AND q.is_common = true)
      ))
    )
  ), specialty AS (
    SELECT * FROM (
      SELECT DISTINCT ON (q.question_text) q.* FROM candidates q
      WHERE NOT q.pool_common ORDER BY q.question_text, random()
    ) unique_specialty ORDER BY random() LIMIT v_specialty_limit
  ), common AS (
    SELECT * FROM (
      SELECT DISTINCT ON (q.question_text) q.* FROM candidates q
      WHERE q.pool_common AND NOT EXISTS (
        SELECT 1 FROM specialty s WHERE s.question_text = q.question_text
      ) ORDER BY q.question_text, random()
    ) unique_common ORDER BY random() LIMIT v_common_limit
  ), picked AS (
    SELECT * FROM specialty UNION ALL SELECT * FROM common
  ), extra AS (
    -- Custom configurations can use another qualification with a different split.
    SELECT * FROM (
      SELECT DISTINCT ON (q.question_text) q.* FROM candidates q
      WHERE cardinality(v_set_ids) > 0 AND NOT EXISTS (
        SELECT 1 FROM picked p WHERE p.question_text = q.question_text
      ) ORDER BY q.question_text, random()
    ) unique_extra ORDER BY random() LIMIT (v_total_limit - (SELECT count(*) FROM picked))
  )
  SELECT to_jsonb(q) - 'pool_common'
  FROM (SELECT * FROM picked UNION ALL SELECT * FROM extra) q
  ORDER BY random();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_quiz_questions(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_quiz_questions(UUID, TEXT) TO authenticated;

COMMIT;
