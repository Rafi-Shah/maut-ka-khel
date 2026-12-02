import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { sendWebPush, type PushPayload, type VapidConfig } from "../_shared/webpush.ts";

interface PushSubRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
  const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
  const vapidSubject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@routine.local";

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: "Missing Supabase service configuration" }, 500);
  }
  if (!vapidPublicKey || !vapidPrivateKey) {
    return jsonResponse({ error: "VAPID keys are not configured on Supabase Edge Functions" }, 500);
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!token) {
    return jsonResponse({ error: "Missing Authorization bearer token" }, 401);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // Verify user JWT strictly server-side
  const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
  if (userErr || !userData?.user) {
    return jsonResponse({ error: "Invalid or expired user session" }, 401);
  }
  const user = userData.user;

  let body: { action?: string; subscriptionId?: string; taskId?: number } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const action = body.action ?? "test";

  // Action: rebuild queued notifications for the authenticated user
  if (action === "sync") {
    const { error: syncErr } = await supabaseAdmin.rpc("rebuild_user_task_notifications", {
      p_user_id: user.id
    });
    if (syncErr) {
      return jsonResponse({ error: syncErr.message }, 500);
    }
    return jsonResponse({ ok: true, action: "sync" });
  }

  // Load user's active push subscriptions (enforcing ownership by user.id)
  let subQuery = supabaseAdmin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .eq("user_id", user.id)
    .eq("is_active", true);

  if (body.subscriptionId) {
    subQuery = subQuery.eq("id", body.subscriptionId);
  }

  const { data: subs, error: subsErr } = await subQuery;
  if (subsErr) {
    return jsonResponse({ error: subsErr.message }, 500);
  }

  const activeSubs = (subs ?? []) as PushSubRow[];
  if (activeSubs.length === 0) {
    return jsonResponse(
      { error: "No active push subscriptions found for your account on this device." },
      400
    );
  }

  const vapid: VapidConfig = {
    subject: vapidSubject,
    publicKey: vapidPublicKey,
    privateKey: vapidPrivateKey
  };

  let payload: PushPayload;
  let notificationType: "test" | "completion" = "test";
  let taskIdForLog: number | null = null;

  if (action === "completion") {
    if (!body.taskId) {
      return jsonResponse({ error: "taskId is required for completion action" }, 400);
    }

    // Check user preference
    const { data: pref } = await supabaseAdmin
      .from("notification_preferences")
      .select("notifications_enabled, completion_enabled")
      .eq("user_id", user.id)
      .maybeSingle();

    if (!pref || !pref.notifications_enabled || !pref.completion_enabled) {
      return jsonResponse({ ok: true, skipped: true, reason: "Completion notifications disabled" });
    }

    const { data: task } = await supabaseAdmin
      .from("tasks")
      .select("id, title, course_code, is_done")
      .eq("id", body.taskId)
      .maybeSingle();

    if (!task || !task.is_done) {
      return jsonResponse({ ok: true, skipped: true, reason: "Task is not marked completed" });
    }

    notificationType = "completion";
    taskIdForLog = task.id;
    payload = {
      title: "Daily Routine Reminder",
      body: `Task completed: "${task.title}". Pending reminders have been cancelled.`,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: `completion-${task.id}`,
      timestamp: Date.now(),
      data: {
        url: `/?task=${task.id}`,
        taskId: task.id,
        type: "completion"
      }
    };
  } else {
    payload = {
      title: "Daily Routine Reminder",
      body: "Push notifications are active! You will receive task deadline reminders here even when the app is closed.",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: `test-${Date.now()}`,
      timestamp: Date.now(),
      data: {
        url: "/",
        type: "test"
      }
    };
  }

  const results = await Promise.all(
    activeSubs.map(async (sub) => ({
      sub,
      res: await sendWebPush(sub, payload, vapid)
    }))
  );

  let sent = 0;
  let failed = 0;
  const expiredIds: string[] = [];
  const usedIds: string[] = [];
  const errors: string[] = [];

  for (const { sub, res } of results) {
    if (res.ok) {
      sent++;
      usedIds.push(sub.id);
    } else {
      failed++;
      if (res.shouldRemoveSubscription) expiredIds.push(sub.id);
      if (res.error) errors.push(res.error);
    }
  }

  if (expiredIds.length > 0) {
    await supabaseAdmin.from("push_subscriptions").delete().in("id", expiredIds);
  }
  if (usedIds.length > 0) {
    await supabaseAdmin
      .from("push_subscriptions")
      .update({ last_used_at: new Date().toISOString() })
      .in("id", usedIds);
  }

  // Record audit entry in notification_queue
  await supabaseAdmin.from("notification_queue").insert({
    user_id: user.id,
    task_id: taskIdForLog,
    notification_type: notificationType,
    dedupe_key: `${notificationType}:${user.id}:${taskIdForLog ?? "none"}:${Date.now()}`,
    title: payload.title,
    body: payload.body,
    target_url: payload.data?.url ?? "/",
    scheduled_for: new Date().toISOString(),
    status: sent > 0 ? "sent" : "failed",
    attempts: 1,
    sent_at: sent > 0 ? new Date().toISOString() : null,
    last_error: errors.length > 0 ? errors.join(" | ").slice(0, 500) : null
  });

  if (sent === 0) {
    return jsonResponse(
      {
        ok: false,
        sent,
        failed,
        removedSubscriptions: expiredIds.length,
        error: errors[0] || "Push delivery failed for all active devices"
      },
      502
    );
  }

  return jsonResponse({
    ok: true,
    sent,
    failed,
    removedSubscriptions: expiredIds.length
  });
});
