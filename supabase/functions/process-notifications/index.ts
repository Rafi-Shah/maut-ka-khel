import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { sendWebPush, type PushPayload, type VapidConfig } from "../_shared/webpush.ts";

interface ClaimedNotification {
  id: string;
  user_id: string;
  task_id: number | null;
  notification_type: string;
  title: string;
  body: string;
  target_url: string;
  scheduled_for: string;
  attempts: number;
  max_attempts: number;
}

interface PushSubRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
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
  const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
  const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
  const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
  const vapidSubject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@routine.local";

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: "Missing Supabase service configuration" }, 500);
  }

  if (!vapidPublicKey || !vapidPrivateKey) {
    return jsonResponse({ error: "Missing VAPID secrets in Edge Function environment" }, 500);
  }

  // Authorize caller: requires CRON_SECRET (x-cron-secret or Bearer) or SERVICE_ROLE_KEY
  const incomingSecret = req.headers.get("x-cron-secret") ?? "";
  const authHeader = req.headers.get("authorization") ?? "";
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";

  const authorizedByCronSecret =
    Boolean(cronSecret) &&
    (timingSafeEqual(incomingSecret, cronSecret) || timingSafeEqual(bearerToken, cronSecret));
  const authorizedByServiceRole = timingSafeEqual(bearerToken, serviceRoleKey);

  if (!authorizedByCronSecret && !authorizedByServiceRole) {
    return jsonResponse({ error: "Unauthorized scheduler request" }, 401);
  }

  const vapid: VapidConfig = {
    subject: vapidSubject,
    publicKey: vapidPublicKey,
    privateKey: vapidPrivateKey
  };

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // 1. Enqueue daily routine notifications for active users in their timezone
  const { data: dailyAdded, error: dailyErr } = await supabaseAdmin.rpc(
    "enqueue_daily_routine_notifications"
  );
  if (dailyErr) {
    console.error("enqueue_daily_routine_notifications error:", dailyErr.message);
  }

  // 2. Atomically claim due pending notifications (FOR UPDATE SKIP LOCKED)
  const { data: claimed, error: claimErr } = await supabaseAdmin.rpc(
    "claim_due_notifications",
    { p_limit: 50 }
  );

  if (claimErr) {
    return jsonResponse({ error: "Failed to claim notifications: " + claimErr.message }, 500);
  }

  const dueRows = (claimed ?? []) as ClaimedNotification[];
  if (dueRows.length === 0) {
    return jsonResponse({
      ok: true,
      dailyEnqueued: dailyAdded ?? 0,
      processed: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      removedSubscriptions: 0
    });
  }

  // Group subscriptions by user_id to minimize DB queries
  const uniqueUserIds = [...new Set(dueRows.map((r) => r.user_id))];
  const { data: subsData, error: subsErr } = await supabaseAdmin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .in("user_id", uniqueUserIds)
    .eq("is_active", true);

  if (subsErr) {
    console.error("Error loading push_subscriptions:", subsErr.message);
  }

  const subsByUser = new Map<string, PushSubRow[]>();
  for (const sub of (subsData ?? []) as PushSubRow[]) {
    const list = subsByUser.get(sub.user_id) ?? [];
    list.push(sub);
    subsByUser.set(sub.user_id, list);
  }

  let sentCount = 0;
  let retriedCount = 0;
  let failedCount = 0;
  const expiredSubscriptionIds = new Set<string>();
  const usedSubscriptionIds = new Set<string>();

  for (const item of dueRows) {
    // Safety belt: verify task isn't completed if linked to a task
    if (item.task_id !== null) {
      const { data: taskRow } = await supabaseAdmin
        .from("tasks")
        .select("is_done")
        .eq("id", item.task_id)
        .maybeSingle();

      if (!taskRow || taskRow.is_done) {
        await supabaseAdmin
          .from("notification_queue")
          .update({ status: "cancelled", locked_at: null, last_error: "Task completed or removed" })
          .eq("id", item.id);
        continue;
      }
    }

    const userSubs = (subsByUser.get(item.user_id) ?? []).filter(
      (s) => !expiredSubscriptionIds.has(s.id)
    );

    if (userSubs.length === 0) {
      await supabaseAdmin
        .from("notification_queue")
        .update({
          status: "cancelled",
          locked_at: null,
          last_error: "No active push subscriptions for user"
        })
        .eq("id", item.id);
      continue;
    }

    const payload: PushPayload = {
      title: item.title || "Daily Routine Reminder",
      body: item.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: `${item.notification_type}-${item.task_id ?? "daily"}`,
      requireInteraction: item.notification_type === "overdue" || item.notification_type === "remind_15m",
      timestamp: Date.now(),
      data: {
        url: item.target_url || "/",
        taskId: item.task_id,
        notificationId: item.id,
        type: item.notification_type
      }
    };

    const results = await Promise.all(
      userSubs.map(async (sub) => {
        const res = await sendWebPush(sub, payload, vapid);
        return { sub, res };
      })
    );

    let deliveredToAnyDevice = false;
    let hasRetryableError = false;
    const errors: string[] = [];

    for (const { sub, res } of results) {
      if (res.ok) {
        deliveredToAnyDevice = true;
        usedSubscriptionIds.add(sub.id);
      } else {
        if (res.shouldRemoveSubscription) {
          expiredSubscriptionIds.add(sub.id);
        }
        if (res.retryable) {
          hasRetryableError = true;
        }
        if (res.error) {
          errors.push(res.error);
        }
      }
    }

    if (deliveredToAnyDevice) {
      sentCount++;
      await supabaseAdmin
        .from("notification_queue")
        .update({
          status: "sent",
          sent_at: new Date().toISOString(),
          locked_at: null,
          last_error: errors.length > 0 ? errors.join(" | ").slice(0, 500) : null
        })
        .eq("id", item.id);
    } else if (hasRetryableError && item.attempts < item.max_attempts) {
      retriedCount++;
      const backoffMs = item.attempts * 2 * 60 * 1000;
      await supabaseAdmin
        .from("notification_queue")
        .update({
          status: "pending",
          locked_at: null,
          scheduled_for: new Date(Date.now() + backoffMs).toISOString(),
          last_error: errors.join(" | ").slice(0, 500)
        })
        .eq("id", item.id);
    } else {
      failedCount++;
      await supabaseAdmin
        .from("notification_queue")
        .update({
          status: "failed",
          locked_at: null,
          last_error: errors.join(" | ").slice(0, 500) || "Delivery failed"
        })
        .eq("id", item.id);
    }
  }

  // Clean up expired/invalid subscriptions (404/410)
  if (expiredSubscriptionIds.size > 0) {
    await supabaseAdmin
      .from("push_subscriptions")
      .delete()
      .in("id", [...expiredSubscriptionIds]);
  }

  // Update last_used_at for active subscriptions that succeeded
  if (usedSubscriptionIds.size > 0) {
    await supabaseAdmin
      .from("push_subscriptions")
      .update({ last_used_at: new Date().toISOString() })
      .in("id", [...usedSubscriptionIds]);
  }

  return jsonResponse({
    ok: true,
    dailyEnqueued: dailyAdded ?? 0,
    processed: dueRows.length,
    sent: sentCount,
    retried: retriedCount,
    failed: failedCount,
    removedSubscriptions: expiredSubscriptionIds.size
  });
});
