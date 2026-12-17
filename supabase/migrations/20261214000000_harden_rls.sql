-- =====================================================================
-- Security hardening: close student write paths that bypass the app.
-- Run in a Supabase branch / staging first, then production.
-- Deploy TOGETHER with the matching app changes (see PR notes):
--   * students no longer read public.options (answer key) directly
--   * students no longer write attempts/answers directly (RPCs instead)
-- Every statement is idempotent; the whole file is one transaction.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1. profiles: stop users editing their own role / ownership / approval
--    (service-role calls and the SQL editor have auth.uid() = null and
--     are intentionally not restricted)
-- ---------------------------------------------------------------------
create or replace function public.profiles_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid  uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then return new; end if;
  v_role := public."current_role"();
  if v_role = 'super_admin' then return new; end if;

  if new.id         is distinct from old.id
  or new.role       is distinct from old.role
  or new.email      is distinct from old.email
  or new.created_by is distinct from old.created_by
  or new.created_at is distinct from old.created_at then
    raise exception 'profiles: protected column' using errcode = '42501';
  end if;

  if v_uid = old.id then
    -- nobody schedules / cancels their own deletion
    if new.deleted_at             is distinct from old.deleted_at
    or new.deletion_scheduled_for is distinct from old.deletion_scheduled_for
    or new.deleted_by             is distinct from old.deleted_by
    or new.deletion_reason        is distinct from old.deletion_reason then
      raise exception 'profiles: protected column' using errcode = '42501';
    end if;

    if v_role = 'student' then
      if new.grade_level is distinct from old.grade_level
      or new.section     is distinct from old.section then
        raise exception 'profiles: protected column' using errcode = '42501';
      end if;
      -- a student may submit a photo for approval but never approve it
      if new.avatar_pending is distinct from old.avatar_pending
         and new.avatar_pending is not true then
        raise exception 'profiles: photo needs approval' using errcode = '42501';
      end if;
      if new.avatar_url is distinct from old.avatar_url
         and new.avatar_url is not null
         and new.avatar_pending is not true then
        raise exception 'profiles: photo needs approval' using errcode = '42501';
      end if;
      if new.avatar_rejected_reason is distinct from old.avatar_rejected_reason
         and new.avatar_rejected_reason is not null then
        raise exception 'profiles: protected column' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_profiles_guard on public.profiles;
create trigger trg_profiles_guard before update on public.profiles
  for each row execute function public.profiles_guard();

-- ---------------------------------------------------------------------
-- 2. room_members: a student may only answer their own invitation
-- ---------------------------------------------------------------------
create or replace function public.room_members_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null
     or public."current_role"() = 'super_admin'
     or public.is_room_teacher(old.room_id) then
    return new;
  end if;

  if new.id         is distinct from old.id
  or new.room_id    is distinct from old.room_id
  or new.student_id is distinct from old.student_id
  or new.invited_at is distinct from old.invited_at then
    raise exception 'room_members: protected column' using errcode = '42501';
  end if;

  if new.status is distinct from old.status
     and not (old.status = 'pending' and new.status in ('accepted','declined')) then
    raise exception 'room_members: invalid status change' using errcode = '42501';
  end if;

  if new.joined_at is distinct from old.joined_at
     and new.joined_at is not null and new.status <> 'accepted' then
    raise exception 'room_members: invalid joined_at' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists trg_room_members_guard on public.room_members;
create trigger trg_room_members_guard before update on public.room_members
  for each row execute function public.room_members_guard();

-- ---------------------------------------------------------------------
-- 3. Answer key: students read options through a view WITHOUT is_correct
-- ---------------------------------------------------------------------
drop policy if exists options_student_read on public.options;

create or replace view public.options_student
with (security_invoker = false) as
select o.id, o.question_id, o.option_text, o.order_index
from public.options o
join public.questions qq on qq.id = o.question_id
join public.quizzes   q  on q.id  = qq.quiz_id
where q.status = 'published' and public.is_room_member(q.room_id);

revoke all on public.options_student from public, anon;
grant select on public.options_student to authenticated;

-- ---------------------------------------------------------------------
-- 4. attempts / answers / integrity_events: no direct student writes
-- ---------------------------------------------------------------------
drop policy if exists attempts_student_insert on public.attempts;
drop policy if exists attempts_student_update on public.attempts;
drop policy if exists answers_student_all     on public.answers;

drop policy if exists answers_student_select on public.answers;
create policy answers_student_select on public.answers
  for select to authenticated using (public.is_attempt_owner(attempt_id));

drop policy if exists integrity_student_insert on public.integrity_events;
create policy integrity_student_insert on public.integrity_events
  for insert to authenticated
  with check (
    public.is_attempt_owner(attempt_id)
    and exists (select 1 from public.attempts a
                where a.id = attempt_id and a.status = 'in_progress')
  );

-- ---------------------------------------------------------------------
-- 5. RPCs: the only way a student can create / change an attempt
--    Each returns jsonb: {ok:true,...} or {error:'code'}
-- ---------------------------------------------------------------------
create or replace function public.start_attempt(p_quiz_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_quiz public.quizzes%rowtype;
  v_att  public.attempts%rowtype;
  v_total numeric; v_cnt int;
  v_qorder jsonb; v_oorder jsonb;
  v_id uuid; v_started timestamptz;
begin
  if v_uid is null or public."current_role"() is distinct from 'student' then
    return jsonb_build_object('error','forbidden');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || p_quiz_id::text, 0));

  select * into v_quiz from public.quizzes where id = p_quiz_id;
  if not found or not public.is_quiz_room_member(p_quiz_id) then
    return jsonb_build_object('error','not_found');
  end if;
  if v_quiz.status <> 'published' then
    return jsonb_build_object('error','not_available');
  end if;

  select * into v_att from public.attempts
   where quiz_id = p_quiz_id and student_id = v_uid order by started_at limit 1;
  if found then
    if v_att.status = 'in_progress' then
      return jsonb_build_object('ok',true,'attemptId',v_att.id,'resumed',true,'startedAt',v_att.started_at);
    end if;
    return jsonb_build_object('error','already_done');
  end if;

  select coalesce(sum(points),0), count(*) into v_total, v_cnt
    from public.questions where quiz_id = p_quiz_id;
  if v_cnt = 0 then return jsonb_build_object('error','no_questions'); end if;

  if v_quiz.shuffle_questions then
    select to_jsonb(array_agg(id order by random())) into v_qorder
      from public.questions where quiz_id = p_quiz_id;
  end if;
  if v_quiz.shuffle_options then
    select coalesce(jsonb_object_agg(question_id, ids), '{}'::jsonb) into v_oorder
    from (select o.question_id, to_jsonb(array_agg(o.id order by random())) as ids
            from public.options o join public.questions qq on qq.id = o.question_id
           where qq.quiz_id = p_quiz_id group by o.question_id) s;
  end if;

  insert into public.attempts(quiz_id, student_id, status, total_points, question_order, option_order, started_at)
  values (p_quiz_id, v_uid, 'in_progress', v_total, v_qorder, v_oorder, now())
  returning id, started_at into v_id, v_started;

  return jsonb_build_object('ok',true,'attemptId',v_id,'resumed',false,
                            'questionOrder',v_qorder,'optionOrder',v_oorder,'startedAt',v_started);
end $$;

-- shared guard: returns the attempt if it is the caller's, in progress,
-- on a published quiz and inside its time limit (+30s grace)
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
  select * into q from public.quizzes where id = a.quiz_id;
  if q.status <> 'published' then v_err := 'closed'; return; end if;
  if q.time_limit_minutes is not null
     and now() > a.started_at + make_interval(mins => q.time_limit_minutes) + interval '30 seconds' then
    v_err := 'time_up'; return;
  end if;
  v_quiz_id := a.quiz_id;
end $$;

create or replace function public.save_answer(p_attempt_id uuid, p_question_id uuid, p_option_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare w record;
begin
  select * into w from public._attempt_writable(p_attempt_id);
  if w.v_err is not null then return jsonb_build_object('error', w.v_err); end if;

  if not exists (
    select 1 from public.options o join public.questions qq on qq.id = o.question_id
     where o.id = p_option_id and o.question_id = p_question_id
       and qq.quiz_id = w.v_quiz_id and qq.question_type = 'multiple_choice'
  ) then
    return jsonb_build_object('error','invalid_answer');
  end if;

  insert into public.answers(attempt_id, question_id, selected_option_id, answered_at)
  values (p_attempt_id, p_question_id, p_option_id, now())
  on conflict (attempt_id, question_id)
  do update set selected_option_id = excluded.selected_option_id, answered_at = excluded.answered_at;
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.save_essay_answer(p_attempt_id uuid, p_question_id uuid, p_text text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare w record;
begin
  select * into w from public._attempt_writable(p_attempt_id);
  if w.v_err is not null then return jsonb_build_object('error', w.v_err); end if;
  if char_length(coalesce(p_text,'')) > 20000 then return jsonb_build_object('error','too_long'); end if;

  if not exists (select 1 from public.questions qq
                  where qq.id = p_question_id and qq.quiz_id = w.v_quiz_id and qq.question_type = 'essay') then
    return jsonb_build_object('error','invalid_answer');
  end if;

  insert into public.answers(attempt_id, question_id, answer_text, answered_at)
  values (p_attempt_id, p_question_id, coalesce(p_text,''), now())
  on conflict (attempt_id, question_id)
  do update set answer_text = excluded.answer_text, answered_at = excluded.answered_at;
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.submit_attempt(p_attempt_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare a public.attempts%rowtype; v_score numeric; v_essay boolean; v_status text;
begin
  if auth.uid() is null or public."current_role"() is distinct from 'student' then
    return jsonb_build_object('error','forbidden');
  end if;
  select * into a from public.attempts where id = p_attempt_id and student_id = auth.uid() for update;
  if not found then return jsonb_build_object('error','not_found'); end if;
  if a.status <> 'in_progress' then return jsonb_build_object('ok',true,'alreadyDone',true); end if;

  update public.answers x
     set is_correct = case when qq.question_type = 'essay' then null
           else coalesce((select o.is_correct from public.options o
                           where o.id = x.selected_option_id and o.question_id = x.question_id), false) end
    from public.questions qq
   where x.attempt_id = p_attempt_id and qq.id = x.question_id;

  select coalesce(sum(qq.points),0) into v_score
    from public.answers x join public.questions qq on qq.id = x.question_id
   where x.attempt_id = p_attempt_id and x.is_correct is true;
  select exists (select 1 from public.answers x join public.questions qq on qq.id = x.question_id
                  where x.attempt_id = p_attempt_id and qq.question_type = 'essay') into v_essay;
  v_status := case when v_essay then 'pending' else 'auto' end;

  update public.attempts
     set status = 'submitted', score = v_score, submitted_at = now(), grading_status = v_status
   where id = p_attempt_id;
  return jsonb_build_object('ok',true,'score',v_score,'total',a.total_points,'gradingStatus',v_status);
end $$;

create or replace function public.terminate_attempt(p_attempt_id uuid, p_reason text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare a public.attempts%rowtype;
begin
  if auth.uid() is null or public."current_role"() is distinct from 'student' then
    return jsonb_build_object('error','forbidden');
  end if;
  select * into a from public.attempts where id = p_attempt_id and student_id = auth.uid() for update;
  if not found then return jsonb_build_object('error','not_found'); end if;
  if a.status <> 'in_progress' then return jsonb_build_object('ok',true,'alreadyDone',true); end if;
  update public.attempts
     set status = 'terminated', score = 0, submitted_at = now(),
         termination_reason = left(coalesce(p_reason,'unknown'), 200)
   where id = p_attempt_id;
  return jsonb_build_object('ok',true,'terminated',true);
end $$;

revoke all on function public.start_attempt(uuid), public.save_answer(uuid,uuid,uuid),
  public.save_essay_answer(uuid,uuid,text), public.submit_attempt(uuid),
  public.terminate_attempt(uuid,text), public._attempt_writable(uuid) from public, anon;
grant execute on function public.start_attempt(uuid), public.save_answer(uuid,uuid,uuid),
  public.save_essay_answer(uuid,uuid,text), public.submit_attempt(uuid),
  public.terminate_attempt(uuid,text) to authenticated;
-- _attempt_writable is internal: not granted to any API role

commit;

-- ROLLBACK (emergency only; re-opens the holes):
--   drop trigger trg_profiles_guard on public.profiles;
--   drop trigger trg_room_members_guard on public.room_members;
--   then re-create the original policies from your pg_policies export.
