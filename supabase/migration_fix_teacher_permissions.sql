-- ============================================
-- 선생님 권한 관련 RLS 누락 수정 마이그레이션
-- Supabase 대시보드 > SQL Editor 에서 실행
-- (재실행해도 안전하도록 각 정책 생성 전 DROP IF EXISTS 포함)
--
-- 수정하는 문제 3가지:
-- 1) 초기화(reset) 시 선생님이 학생의 attempts/wrong_answers를
--    지우려 해도 RLS 정책이 없어 조용히 실패하던 문제
-- 2) questions 테이블에 DELETE 정책이 없어 문제 삭제가
--    조용히 실패하던 문제
-- 3) 학생 전공변경(changeDept) 시 UPDATE 정책의 USING이
--    WITH CHECK로도 적용되어, 변경 후 department_id가
--    자기 전공과 달라지면 항상 거부되던 문제
-- ============================================

-- ── 1. attempts: 선생님이 자기 전공 학생의 기록을 삭제할 수 있도록 ──
DROP POLICY IF EXISTS "attempts_teacher_delete" ON attempts;
CREATE POLICY "attempts_teacher_delete" ON attempts FOR DELETE
  USING (
    department_id IN (
      SELECT department_id FROM teachers WHERE user_id = auth.uid()
    )
  );

-- ── 1. wrong_answers: 선생님이 자기 전공 학생의 오답 기록을 삭제할 수 있도록 ──
DROP POLICY IF EXISTS "wrong_answers_teacher_delete" ON wrong_answers;
CREATE POLICY "wrong_answers_teacher_delete" ON wrong_answers FOR DELETE
  USING (
    student_id IN (
      SELECT id FROM students WHERE department_id IN (
        SELECT department_id FROM teachers WHERE user_id = auth.uid()
      )
    )
  );

-- ── 2. questions: 선생님이 자기가 올린 문제를 삭제할 수 있도록 ──
DROP POLICY IF EXISTS "questions_teacher_delete" ON questions;
CREATE POLICY "questions_teacher_delete" ON questions FOR DELETE
  USING (uploaded_by IN (SELECT id FROM teachers WHERE user_id = auth.uid()));

-- ── 3. students: 전공변경 시 대상 department_id 제약을 없애기 위해
--    기존 FOR ALL 정책을 명령어별 정책으로 분리 ──
DROP POLICY IF EXISTS "students_teacher_manage" ON students;
DROP POLICY IF EXISTS "students_teacher_select" ON students;
DROP POLICY IF EXISTS "students_teacher_insert" ON students;
DROP POLICY IF EXISTS "students_teacher_update" ON students;
DROP POLICY IF EXISTS "students_teacher_delete" ON students;

CREATE POLICY "students_teacher_select" ON students FOR SELECT
  USING (
    department_id IN (
      SELECT department_id FROM teachers WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "students_teacher_insert" ON students FOR INSERT
  WITH CHECK (
    department_id IN (
      SELECT department_id FROM teachers WHERE user_id = auth.uid()
    )
  );

-- USING: 지금 내 전공 학생만 수정 대상으로 삼을 수 있음 (기존과 동일)
-- WITH CHECK: true → 수정 결과로 department_id가 바뀌어도(전공변경) 허용
CREATE POLICY "students_teacher_update" ON students FOR UPDATE
  USING (
    department_id IN (
      SELECT department_id FROM teachers WHERE user_id = auth.uid()
    )
  )
  WITH CHECK (true);

CREATE POLICY "students_teacher_delete" ON students FOR DELETE
  USING (
    department_id IN (
      SELECT department_id FROM teachers WHERE user_id = auth.uid()
    )
  );
