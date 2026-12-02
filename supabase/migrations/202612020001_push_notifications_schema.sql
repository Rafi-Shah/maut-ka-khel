-- ============================================================================
-- Migration: Cross-Platform Push Notification & Deadline Reminder System
-- Preserves all existing tasks, courses, and settings data.
-- All timestamps are stored in UTC (TIMESTAMPTZ); user timezone defaults to
-- 'Asia/Dhaka' and is evaluated safely with AT TIME ZONE.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Extend existing tasks table without modifying or deleting existing rows
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS deadline_time TIME NOT NULL DEFAULT '23:59:00';

CREATE INDEX IF NOT EXISTS idx_tasks_deadline_date_done
  ON public.tasks (deadline_date, is_done);

-- 2. Push Subscriptions Table (multi-device per user)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device_info JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_push_subscriptions_user_endpoint UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_active
  ON public.push_subscriptions (user_id, is_active);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_endpoint
  ON public.push_subscriptions (endpoint);

-- 3. User Notification Preferences Table
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
  remind_1d BOOLEAN NOT NULL DEFAULT TRUE,
  remind_1h BOOLEAN NOT NULL DEFAULT TRUE,
  remind_30m BOOLEAN NOT NULL DEFAULT TRUE,
  remind_15m BOOLEAN NOT NULL DEFAULT FALSE,
  custom_reminder_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  custom_reminder_minutes INTEGER NOT NULL DEFAULT 120
    CHECK (custom_reminder_minutes >= 1 AND custom_reminder_minutes <= 43200),
  daily_routine_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  daily_routine_time TIME NOT NULL DEFAULT '08:00:00',
  overdue_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  completion_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Notification Queue Table
CREATE TABLE IF NOT EXISTS public.notification_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id BIGINT REFERENCES public.tasks(id) ON DELETE CASCADE,
  notification_type TEXT NOT NULL CHECK (
    notification_type IN (
      'remind_1d',
      'remind_1h',
      'remind_30m',
      'remind_15m',
      'remind_custom',
      'overdue',
      'daily_routine',
      'completion',
      'test'
    )
  ),
  dedupe_key TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target_url TEXT NOT NULL DEFAULT '/',
  scheduled_for TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'processing', 'sent', 'failed', 'cancelled')
  ),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  locked_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_notification_queue_user_dedupe UNIQUE (user_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_notification_queue_due
  ON public.notification_queue (status, scheduled_for)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_notification_queue_processing
  ON public.notification_queue (status, locked_at)
  WHERE status = 'processing';

CREATE INDEX IF NOT EXISTS idx_notification_queue_task_status
  ON public.notification_queue (task_id, status);

CREATE INDEX IF NOT EXISTS idx_notification_queue_user_sched
  ON public.notification_queue (user_id, scheduled_for DESC);

-- 5. Row Level Security (Strict User Ownership)
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_queue ENABLE ROW LEVEL SECURITY;

-- push_subscriptions policies
DROP POLICY IF EXISTS "Users select own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users select own push subscriptions"
  ON public.push_subscriptions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users insert own push subscriptions"
  ON public.push_subscriptions FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users update own push subscriptions"
  ON public.push_subscriptions FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users delete own push subscriptions"
  ON public.push_subscriptions FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- notification_preferences policies
DROP POLICY IF EXISTS "Users select own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users select own notification preferences"
  ON public.notification_preferences FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users insert own notification preferences"
  ON public.notification_preferences FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users update own notification preferences"
  ON public.notification_preferences FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users delete own notification preferences"
  ON public.notification_preferences FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- notification_queue policies (users can view their own history; writes go through triggers/Edge Functions)
DROP POLICY IF EXISTS "Users select own notification queue" ON public.notification_queue;
CREATE POLICY "Users select own notification queue"
  ON public.notification_queue FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- 6. Updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_row_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_push_subscriptions_updated_at ON public.push_subscriptions;
CREATE TRIGGER trg_push_subscriptions_updated_at
  BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_row_updated_at();

DROP TRIGGER IF EXISTS trg_notification_preferences_updated_at ON public.notification_preferences;
CREATE TRIGGER trg_notification_preferences_updated_at
  BEFORE UPDATE ON public.notification_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_row_updated_at();

DROP TRIGGER IF EXISTS trg_notification_queue_updated_at ON public.notification_queue;
CREATE TRIGGER trg_notification_queue_updated_at
  BEFORE UPDATE ON public.notification_queue
  FOR EACH ROW EXECUTE FUNCTION public.set_row_updated_at();

-- 7. Safe timezone resolver (defaults to 'Asia/Dhaka')
CREATE OR REPLACE FUNCTION public.safe_timezone(p_tz TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_tz TEXT := COALESCE(NULLIF(TRIM(p_tz), ''), 'Asia/Dhaka');
BEGIN
  IF EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = v_tz) THEN
    RETURN v_tz;
  END IF;
  RETURN 'Asia/Dhaka';
END;
$$;

-- 8. Queue helper: upsert one scheduled reminder cleanly without duplicates
CREATE OR REPLACE FUNCTION public.upsert_queued_notification(
  p_user_id UUID,
  p_task_id BIGINT,
  p_type TEXT,
  p_dedupe_key TEXT,
  p_title TEXT,
  p_body TEXT,
  p_target_url TEXT,
  p_scheduled_for TIMESTAMPTZ
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.notification_queue (
    user_id,
    task_id,
    notification_type,
    dedupe_key,
    title,
    body,
    target_url,
    scheduled_for,
    status
  )
  VALUES (
    p_user_id,
    p_task_id,
    p_type,
    p_dedupe_key,
    p_title,
    p_body,
    p_target_url,
    p_scheduled_for,
    'pending'
  )
  ON CONFLICT (user_id, dedupe_key) DO UPDATE
    SET scheduled_for = EXCLUDED.scheduled_for,
        title = EXCLUDED.title,
        body = EXCLUDED.body,
        target_url = EXCLUDED.target_url,
        status = 'pending',
        attempts = 0,
        last_error = NULL,
        locked_at = NULL,
        updated_at = NOW()
  WHERE public.notification_queue.status = 'cancelled';
END;
$$;

-- 9. Schedule all enabled deadline reminders for a single (user_id, task) pair
CREATE OR REPLACE FUNCTION public.schedule_task_reminders_for_user(
  p_task_id BIGINT,
  p_user_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task RECORD;
  v_pref RECORD;
  v_tz TEXT;
  v_deadline_utc TIMESTAMPTZ;
  v_sched TIMESTAMPTZ;
  v_custom_label TEXT;
  v_target TEXT;
  v_epoch BIGINT;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  SELECT t.id, t.title, t.course_code, t.deadline_date,
         COALESCE(t.deadline_time, '23:59:00'::time) AS deadline_time,
         t.is_done,
         COALESCE(c.name, UPPER(t.course_code)) AS course_name
    INTO v_task
    FROM public.tasks t
    LEFT JOIN public.courses c ON c.code = t.course_code
   WHERE t.id = p_task_id;

  IF NOT FOUND OR v_task.is_done THEN
    RETURN;
  END IF;

  SELECT * INTO v_pref
    FROM public.notification_preferences
   WHERE user_id = p_user_id;

  IF NOT FOUND OR NOT v_pref.notifications_enabled THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.push_subscriptions ps
     WHERE ps.user_id = p_user_id AND ps.is_active = TRUE
  ) THEN
    RETURN;
  END IF;

  v_tz := public.safe_timezone(v_pref.timezone);
  v_deadline_utc := ((v_task.deadline_date + v_task.deadline_time) AT TIME ZONE v_tz);
  v_target := '/?task=' || v_task.id;

  -- 1 day before
  IF v_pref.remind_1d THEN
    v_sched := v_deadline_utc - INTERVAL '1 day';
    IF v_sched > v_now - INTERVAL '5 minutes' THEN
      v_epoch := FLOOR(EXTRACT(EPOCH FROM v_sched))::BIGINT;
      PERFORM public.upsert_queued_notification(
        p_user_id, v_task.id, 'remind_1d',
        'task:' || v_task.id || ':remind_1d:' || v_epoch,
        'Daily Routine Reminder',
        'Upcoming deadline tomorrow: "' || v_task.title || '" (' || v_task.course_name || ').',
        v_target, v_sched
      );
    END IF;
  END IF;

  -- 1 hour before
  IF v_pref.remind_1h THEN
    v_sched := v_deadline_utc - INTERVAL '1 hour';
    IF v_sched > v_now - INTERVAL '5 minutes' THEN
      v_epoch := FLOOR(EXTRACT(EPOCH FROM v_sched))::BIGINT;
      PERFORM public.upsert_queued_notification(
        p_user_id, v_task.id, 'remind_1h',
        'task:' || v_task.id || ':remind_1h:' || v_epoch,
        'Daily Routine Reminder',
        'Your "' || v_task.title || '" (' || v_task.course_name || ') deadline is in 1 hour!',
        v_target, v_sched
      );
    END IF;
  END IF;

  -- 30 minutes before
  IF v_pref.remind_30m THEN
    v_sched := v_deadline_utc - INTERVAL '30 minutes';
    IF v_sched > v_now - INTERVAL '5 minutes' THEN
      v_epoch := FLOOR(EXTRACT(EPOCH FROM v_sched))::BIGINT;
      PERFORM public.upsert_queued_notification(
        p_user_id, v_task.id, 'remind_30m',
        'task:' || v_task.id || ':remind_30m:' || v_epoch,
        'Daily Routine Reminder',
        'Your "' || v_task.title || '" (' || v_task.course_name || ') deadline is in 30 minutes!',
        v_target, v_sched
      );
    END IF;
  END IF;

  -- 15 minutes before
  IF v_pref.remind_15m THEN
    v_sched := v_deadline_utc - INTERVAL '15 minutes';
    IF v_sched > v_now - INTERVAL '5 minutes' THEN
      v_epoch := FLOOR(EXTRACT(EPOCH FROM v_sched))::BIGINT;
      PERFORM public.upsert_queued_notification(
        p_user_id, v_task.id, 'remind_15m',
        'task:' || v_task.id || ':remind_15m:' || v_epoch,
        'Daily Routine Reminder',
        'Your "' || v_task.title || '" (' || v_task.course_name || ') deadline is in 15 minutes!',
        v_target, v_sched
      );
    END IF;
  END IF;

  -- Custom reminder time
  IF v_pref.custom_reminder_enabled AND v_pref.custom_reminder_minutes >= 1 THEN
    v_sched := v_deadline_utc - make_interval(mins => v_pref.custom_reminder_minutes);
    IF v_sched > v_now - INTERVAL '5 minutes' THEN
      IF v_pref.custom_reminder_minutes % 1440 = 0 THEN
        v_custom_label := (v_pref.custom_reminder_minutes / 1440) || ' day(s)';
      ELSIF v_pref.custom_reminder_minutes % 60 = 0 THEN
        v_custom_label := (v_pref.custom_reminder_minutes / 60) || ' hour(s)';
      ELSE
        v_custom_label := v_pref.custom_reminder_minutes || ' minute(s)';
      END IF;
      v_epoch := FLOOR(EXTRACT(EPOCH FROM v_sched))::BIGINT;
      PERFORM public.upsert_queued_notification(
        p_user_id, v_task.id, 'remind_custom',
        'task:' || v_task.id || ':remind_custom:' || v_epoch,
        'Daily Routine Reminder',
        'Your "' || v_task.title || '" (' || v_task.course_name || ') deadline is approaching (' || v_custom_label || ' left).',
        v_target, v_sched
      );
    END IF;
  END IF;

  -- Overdue notification (fires shortly after deadline passes if task is still incomplete)
  IF v_pref.overdue_enabled THEN
    v_sched := v_deadline_utc + INTERVAL '5 minutes';
    IF v_sched > v_now - INTERVAL '24 hours' THEN
      v_epoch := FLOOR(EXTRACT(EPOCH FROM v_sched))::BIGINT;
      PERFORM public.upsert_queued_notification(
        p_user_id, v_task.id, 'overdue',
        'task:' || v_task.id || ':overdue:' || v_epoch,
        'Daily Routine Reminder',
        'You have an overdue task: "' || v_task.title || '" (' || v_task.course_name || '). Please check your routine.',
        v_target, v_sched
      );
    END IF;
  END IF;
END;
$$;

-- 10. Rebuild reminders for a task across all subscribed users
CREATE OR REPLACE FUNCTION public.rebuild_task_notifications_for_task(p_task_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user RECORD;
  v_done BOOLEAN;
BEGIN
  -- Cancel all pending reminders for this task first
  UPDATE public.notification_queue
     SET status = 'cancelled',
         updated_at = NOW()
   WHERE task_id = p_task_id
     AND status = 'pending';

  SELECT is_done INTO v_done FROM public.tasks WHERE id = p_task_id;
  IF NOT FOUND OR v_done THEN
    RETURN;
  END IF;

  FOR v_user IN
    SELECT np.user_id
      FROM public.notification_preferences np
     WHERE np.notifications_enabled = TRUE
       AND EXISTS (
         SELECT 1 FROM public.push_subscriptions ps
          WHERE ps.user_id = np.user_id AND ps.is_active = TRUE
       )
  LOOP
    PERFORM public.schedule_task_reminders_for_user(p_task_id, v_user.user_id);
  END LOOP;
END;
$$;

-- 11. Rebuild all pending task & daily routine reminders for one user
CREATE OR REPLACE FUNCTION public.rebuild_user_task_notifications(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task RECORD;
  v_pref RECORD;
  v_tz TEXT;
  v_local_now TIMESTAMP;
  v_local_date DATE;
  v_sched TIMESTAMPTZ;
  v_pending_count INT;
  v_next_title TEXT;
  v_body TEXT;
BEGIN
  -- Cancel all pending reminders for this user (tasks + daily routine)
  UPDATE public.notification_queue
     SET status = 'cancelled',
         updated_at = NOW()
   WHERE user_id = p_user_id
     AND status = 'pending'
     AND notification_type IN (
       'remind_1d', 'remind_1h', 'remind_30m', 'remind_15m', 'remind_custom', 'overdue', 'daily_routine'
     );

  SELECT * INTO v_pref
    FROM public.notification_preferences
   WHERE user_id = p_user_id;

  IF NOT FOUND OR NOT v_pref.notifications_enabled THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.push_subscriptions ps
     WHERE ps.user_id = p_user_id AND ps.is_active = TRUE
  ) THEN
    RETURN;
  END IF;

  FOR v_task IN
    SELECT id FROM public.tasks WHERE is_done = FALSE
  LOOP
    PERFORM public.schedule_task_reminders_for_user(v_task.id, p_user_id);
  END LOOP;

  -- Schedule next daily routine notification if enabled
  IF v_pref.daily_routine_enabled THEN
    v_tz := public.safe_timezone(v_pref.timezone);
    v_local_now := NOW() AT TIME ZONE v_tz;
    v_local_date := v_local_now::date;
    IF v_local_now::time > v_pref.daily_routine_time THEN
      v_local_date := v_local_date + 1;
    END IF;
    v_sched := ((v_local_date + v_pref.daily_routine_time) AT TIME ZONE v_tz);

    SELECT COUNT(*), MIN(title)
      INTO v_pending_count, v_next_title
      FROM public.tasks
     WHERE is_done = FALSE
       AND deadline_date >= v_local_date;

    IF v_pending_count > 0 THEN
      v_body := 'It''s time to start your scheduled activity. You have ' || v_pending_count || ' upcoming deadline(s).';
    ELSE
      v_body := 'It''s time to start your scheduled activity. Check your daily routine!';
    END IF;

    PERFORM public.upsert_queued_notification(
      p_user_id,
      NULL,
      'daily_routine',
      'daily:' || p_user_id || ':' || to_char(v_local_date, 'YYYY-MM-DD'),
      'Daily Routine Reminder',
      v_body,
      '/',
      v_sched
    );
  END IF;
END;
$$;

-- 12. Trigger on public.tasks for automatic schedule/reschedule/cancel
CREATE OR REPLACE FUNCTION public.handle_tasks_notification_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT NEW.is_done THEN
      PERFORM public.rebuild_task_notifications_for_task(NEW.id);
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.is_done = TRUE AND OLD.is_done = FALSE THEN
      UPDATE public.notification_queue
         SET status = 'cancelled',
             updated_at = NOW()
       WHERE task_id = NEW.id
         AND status = 'pending';
    ELSIF NEW.is_done IS DISTINCT FROM OLD.is_done
       OR NEW.deadline_date IS DISTINCT FROM OLD.deadline_date
       OR NEW.deadline_time IS DISTINCT FROM OLD.deadline_time
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.course_code IS DISTINCT FROM OLD.course_code THEN
      PERFORM public.rebuild_task_notifications_for_task(NEW.id);
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.notification_queue
       SET status = 'cancelled',
           updated_at = NOW()
     WHERE task_id = OLD.id
       AND status = 'pending';
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_tasks_notifications ON public.tasks;
CREATE TRIGGER trg_tasks_notifications
  AFTER INSERT OR UPDATE OR DELETE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.handle_tasks_notification_trigger();

-- 13. Trigger on public.notification_preferences
CREATE OR REPLACE FUNCTION public.handle_preferences_notification_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.rebuild_user_task_notifications(NEW.user_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notification_preferences_rebuild ON public.notification_preferences;
CREATE TRIGGER trg_notification_preferences_rebuild
  AFTER INSERT OR UPDATE ON public.notification_preferences
  FOR EACH ROW EXECUTE FUNCTION public.handle_preferences_notification_trigger();

-- 14. Trigger on public.push_subscriptions: ensure default prefs & schedule tasks on first active device
CREATE OR REPLACE FUNCTION public.handle_subscription_change_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.is_active IS DISTINCT FROM OLD.is_active) THEN
    IF NEW.is_active = TRUE THEN
      INSERT INTO public.notification_preferences (user_id)
      VALUES (NEW.user_id)
      ON CONFLICT (user_id) DO NOTHING;

      PERFORM public.rebuild_user_task_notifications(NEW.user_id);
    ELSE
      IF NOT EXISTS (
        SELECT 1 FROM public.push_subscriptions
         WHERE user_id = NEW.user_id AND is_active = TRUE AND id <> NEW.id
      ) THEN
        UPDATE public.notification_queue
           SET status = 'cancelled',
               updated_at = NOW()
         WHERE user_id = NEW.user_id
           AND status = 'pending';
      END IF;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.push_subscriptions
       WHERE user_id = OLD.user_id AND is_active = TRUE
    ) THEN
      UPDATE public.notification_queue
         SET status = 'cancelled',
             updated_at = NOW()
       WHERE user_id = OLD.user_id
         AND status = 'pending';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_push_subscriptions_sync ON public.push_subscriptions;
CREATE TRIGGER trg_push_subscriptions_sync
  AFTER INSERT OR UPDATE OR DELETE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.handle_subscription_change_trigger();

-- 15. Enqueue daily routine reminders for all active users (invoked by scheduler)
CREATE OR REPLACE FUNCTION public.enqueue_daily_routine_notifications()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pref RECORD;
  v_tz TEXT;
  v_local_now TIMESTAMP;
  v_local_date DATE;
  v_sched TIMESTAMPTZ;
  v_pending_count INT;
  v_due_today INT;
  v_body TEXT;
  v_added INT := 0;
BEGIN
  FOR v_pref IN
    SELECT np.*
      FROM public.notification_preferences np
     WHERE np.notifications_enabled = TRUE
       AND np.daily_routine_enabled = TRUE
       AND EXISTS (
         SELECT 1 FROM public.push_subscriptions ps
          WHERE ps.user_id = np.user_id AND ps.is_active = TRUE
       )
  LOOP
    v_tz := public.safe_timezone(v_pref.timezone);
    v_local_now := NOW() AT TIME ZONE v_tz;
    v_local_date := v_local_now::date;
    v_sched := ((v_local_date + v_pref.daily_routine_time) AT TIME ZONE v_tz);

    -- If today's window has passed more than 10 minutes ago, queue tomorrow's instead
    IF v_sched < NOW() - INTERVAL '10 minutes' THEN
      v_local_date := v_local_date + 1;
      v_sched := ((v_local_date + v_pref.daily_routine_time) AT TIME ZONE v_tz);
    END IF;

    SELECT COUNT(*) FILTER (WHERE deadline_date >= v_local_date),
           COUNT(*) FILTER (WHERE deadline_date = v_local_date)
      INTO v_pending_count, v_due_today
      FROM public.tasks
     WHERE is_done = FALSE;

    IF v_due_today > 0 THEN
      v_body := 'It''s time to start your scheduled activity. ' || v_due_today || ' task(s) due today!';
    ELSIF v_pending_count > 0 THEN
      v_body := 'It''s time to start your scheduled activity. ' || v_pending_count || ' upcoming deadline(s) in your routine.';
    ELSE
      v_body := 'It''s time to start your scheduled activity. All deadlines are currently clear!';
    END IF;

    INSERT INTO public.notification_queue (
      user_id, task_id, notification_type, dedupe_key, title, body, target_url, scheduled_for, status
    )
    VALUES (
      v_pref.user_id,
      NULL,
      'daily_routine',
      'daily:' || v_pref.user_id || ':' || to_char(v_local_date, 'YYYY-MM-DD'),
      'Daily Routine Reminder',
      v_body,
      '/',
      v_sched,
      'pending'
    )
    ON CONFLICT (user_id, dedupe_key) DO NOTHING;

    IF FOUND THEN
      v_added := v_added + 1;
    END IF;
  END LOOP;

  RETURN v_added;
END;
$$;

-- 16. Atomic claiming function using FOR UPDATE SKIP LOCKED (prevents duplicate delivery)
CREATE OR REPLACE FUNCTION public.claim_due_notifications(p_limit INTEGER DEFAULT 50)
RETURNS TABLE (
  id UUID,
  user_id UUID,
  task_id BIGINT,
  notification_type TEXT,
  title TEXT,
  body TEXT,
  target_url TEXT,
  scheduled_for TIMESTAMPTZ,
  attempts INTEGER,
  max_attempts INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Recover stale locks older than 5 minutes if a worker crashed
  UPDATE public.notification_queue
     SET status = CASE WHEN notification_queue.attempts >= notification_queue.max_attempts THEN 'failed' ELSE 'pending' END,
         locked_at = NULL,
         last_error = COALESCE(notification_queue.last_error, 'Worker lock expired'),
         updated_at = NOW()
   WHERE notification_queue.status = 'processing'
     AND notification_queue.locked_at < NOW() - INTERVAL '5 minutes';

  -- Cancel any due reminders whose linked task has since been completed
  UPDATE public.notification_queue nq
     SET status = 'cancelled',
         updated_at = NOW()
    FROM public.tasks t
   WHERE nq.task_id = t.id
     AND nq.status = 'pending'
     AND t.is_done = TRUE;

  -- Atomically claim due pending notifications
  RETURN QUERY
  WITH due AS (
    SELECT nq.id
      FROM public.notification_queue nq
     WHERE nq.status = 'pending'
       AND nq.scheduled_for <= NOW()
       AND nq.attempts < nq.max_attempts
     ORDER BY nq.scheduled_for ASC
     LIMIT GREATEST(1, LEAST(p_limit, 200))
     FOR UPDATE SKIP LOCKED
  ),
  claimed AS (
    UPDATE public.notification_queue nq
       SET status = 'processing',
           locked_at = NOW(),
           attempts = nq.attempts + 1,
           updated_at = NOW()
      FROM due
     WHERE nq.id = due.id
    RETURNING
      nq.id,
      nq.user_id,
      nq.task_id,
      nq.notification_type,
      nq.title,
      nq.body,
      nq.target_url,
      nq.scheduled_for,
      nq.attempts,
      nq.max_attempts
  )
  SELECT * FROM claimed;
END;
$$;

-- Restrict privileged RPC execution to service_role only
REVOKE ALL ON FUNCTION public.claim_due_notifications(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications(INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.enqueue_daily_routine_notifications() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_daily_routine_notifications() TO service_role;

REVOKE ALL ON FUNCTION public.rebuild_task_notifications_for_task(BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rebuild_task_notifications_for_task(BIGINT) TO service_role;

REVOKE ALL ON FUNCTION public.rebuild_user_task_notifications(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rebuild_user_task_notifications(UUID) TO service_role;

REVOKE ALL ON FUNCTION public.schedule_task_reminders_for_user(BIGINT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_task_reminders_for_user(BIGINT, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.upsert_queued_notification(UUID, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_queued_notification(UUID, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) TO service_role;
