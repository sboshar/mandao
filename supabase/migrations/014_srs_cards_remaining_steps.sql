-- ============================================================
-- Migration: srs_cards.remaining_steps
--
-- The scheduler now follows Anki, which tracks how many learning (or
-- relearning) steps a card has left. Without it, Good on the last step
-- can't tell that the card should graduate. Null means "unknown": the
-- client infers it from the gap between last_review and due, which is
-- what it does for cards reviewed before this column existed.
--
-- apply_review_ops (from 002) is recreated to write new_remaining_steps.
-- Ops from clients that don't send it set the column to null, which the
-- client treats as unknown, so old and new clients can sync side by side.
-- pull_changes uses row_to_json, so the column reaches clients unchanged.
-- ============================================================

alter table srs_cards
  add column if not exists remaining_steps int;

create or replace function apply_review_ops(ops jsonb)
returns void
language plpgsql security invoker set search_path = public
as $$
declare
  uid uuid := auth.uid();
  op jsonb;
  v_rating int;
  v_state int;
  v_due bigint;
  v_stability float;
  v_difficulty float;
  v_elapsed_days float;
  v_scheduled_days float;
  v_reviewed_at bigint;
  v_new_due bigint;
  v_new_stability float;
  v_new_difficulty float;
  v_new_elapsed_days float;
  v_new_scheduled_days float;
  v_new_reps int;
  v_new_lapses int;
  v_new_state int;
  v_new_remaining_steps int;
begin
  set local statement_timeout = '10s';

  if uid is null then
    raise exception 'Not authenticated';
  end if;

  for op in select * from jsonb_array_elements(ops)
  loop
    -- Verify the card belongs to this user
    if not exists (select 1 from srs_cards where id = op->>'card_id' and user_id = uid) then
      raise exception 'Unauthorized operation';
    end if;

    -- Validate numeric casts upfront
    begin
      v_rating := (op->>'rating')::int;
      v_state := (op->>'state')::int;
      v_due := (op->>'due')::bigint;
      v_stability := (op->>'stability')::float;
      v_difficulty := (op->>'difficulty')::float;
      v_elapsed_days := (op->>'elapsed_days')::float;
      v_scheduled_days := (op->>'scheduled_days')::float;
      v_reviewed_at := (op->>'reviewed_at')::bigint;
      v_new_due := (op->>'new_due')::bigint;
      v_new_stability := (op->>'new_stability')::float;
      v_new_difficulty := (op->>'new_difficulty')::float;
      v_new_elapsed_days := (op->>'new_elapsed_days')::float;
      v_new_scheduled_days := (op->>'new_scheduled_days')::float;
      v_new_reps := (op->>'new_reps')::int;
      v_new_lapses := (op->>'new_lapses')::int;
      v_new_state := (op->>'new_state')::int;
      v_new_remaining_steps := (op->>'new_remaining_steps')::int;
    exception when others then
      raise exception 'Invalid field value in review op';
    end;

    -- Insert review log (idempotent via id PK)
    insert into review_logs (
      id, user_id, card_id, rating, state, due,
      stability, difficulty, elapsed_days, scheduled_days,
      reviewed_at, op_id, device_id
    ) values (
      op->>'id', uid, op->>'card_id',
      v_rating, v_state, v_due,
      v_stability, v_difficulty,
      v_elapsed_days, v_scheduled_days,
      v_reviewed_at, op->>'op_id', op->>'device_id'
    )
    on conflict (id) do nothing;

    -- Update card state only if this review is more recent
    update srs_cards set
      due = v_new_due,
      stability = v_new_stability,
      difficulty = v_new_difficulty,
      elapsed_days = v_new_elapsed_days,
      scheduled_days = v_new_scheduled_days,
      reps = v_new_reps,
      lapses = v_new_lapses,
      state = v_new_state,
      remaining_steps = v_new_remaining_steps,
      last_review = v_reviewed_at,
      last_answered_at = v_reviewed_at
    where id = op->>'card_id'
      and user_id = uid
      and (last_answered_at is null or last_answered_at < v_reviewed_at);
  end loop;
end;
$$;
