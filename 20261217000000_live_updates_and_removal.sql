-- =====================================================================
-- 1) Live updates: let the app subscribe to room_members changes
--    (invitation accepted / declined / student removed) without refresh.
--    Realtime delivers a change only to users whose RLS lets them read the
--    row (teacher: their rooms; student: their own rows). Deletes carry
--    only the primary key. Without this, the app falls back to polling.
-- 2) A student removed from a room can no longer keep answering that
--    room's quiz. Their saves are refused ('not_member'); the app then
--    submits what they had answered so far (submit_attempt is unchanged).
-- Idempotent. Run after 20261214000000_harden_rls.sql.
-- =====================================================================
begin;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'room_members'
     ) then
    alter publication supabase_realtime add table public.room_members;
  end if;
end $$;

create or replace function public._attempt_writable(p_attempt_id uuid, out v_quiz_id uuid, out v_err text)
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.attempts%rowtype; q public.quizzes%rowtype;
begin
  if auth.uid() is null or public."current_role"() is distinct from 'student' then
    v_err := 'forbidden'; return;
  end if;
  select * into a from public.attempts where id = p_attempt_id and student_id = auth.uid();
  if not found then v_err := 'not_found'; return; end if;
  if a.status <> 'in_progress' then v_err := 'inactive'; return; end if;
  -- removed from the room (or declined/never accepted) -> no more answers
  if not public.is_quiz_room_member(a.quiz_id) then v_err := 'not_member'; return; end if;
  select * into q from public.quizzes where id = a.quiz_id;
  if q.status <> 'published' then v_err := 'closed'; return; end if;
  if q.time_limit_minutes is not null
     and now() > a.started_at + make_interval(mins => q.time_limit_minutes) + interval '30 seconds' then
    v_err := 'time_up'; return;
  end if;
  v_quiz_id := a.quiz_id;
end $$;

revoke all on function public._attempt_writable(uuid) from public, anon;

commit;
