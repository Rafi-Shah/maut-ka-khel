/**
 * Cross-Platform Web Push, Service Worker, and Notification Preferences Module
 * Supports Android Chrome, iOS 16.4+ Home Screen PWA, and Desktop Browsers.
 */

import { getClient } from './supabase-client.js';
import { getSupabaseConfig, getVapidPublicKey } from './config.js';

export const DEFAULT_PREFERENCES = {
  notifications_enabled: true,
  timezone: 'Asia/Dhaka',
  remind_1d: true,
  remind_1h: true,
  remind_30m: true,
  remind_15m: false,
  custom_reminder_enabled: false,
  custom_reminder_minutes: 120,
  daily_routine_enabled: true,
  daily_routine_time: '08:00:00',
  overdue_enabled: true,
  completion_enabled: true
};

export const SUPPORTED_TIMEZONES = [
  'Asia/Dhaka',
  'UTC',
  'Asia/Kolkata',
  'Asia/Karachi',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney'
];

let swRegistrationPromise = null;

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch((err) => {
        console.warn('Service Worker registration failed:', err);
        swRegistrationPromise = null;
        return null;
      });
  }
  return swRegistrationPromise;
}

export function detectPlatformInfo() {
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  let browser = 'Browser';
  if (/CriOS/i.test(ua)) browser = 'Chrome (iOS)';
  else if (/FxiOS/i.test(ua)) browser = 'Firefox (iOS)';
  else if (/Edg/i.test(ua)) browser = 'Edge';
  else if (/Firefox/i.test(ua)) browser = 'Firefox';
  else if (/Chrome|Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  let os = 'Desktop';
  let device_type = 'desktop';
  if (isIOS) {
    os = 'iOS';
    device_type = 'ios';
  } else if (isAndroid) {
    os = 'Android';
    device_type = 'android';
  } else if (/Windows/i.test(ua)) {
    os = 'Windows';
  } else if (/Mac OS X/i.test(ua)) {
    os = 'macOS';
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  }

  return {
    isIOS,
    isAndroid,
    isStandalone,
    browser,
    os,
    device_type,
    device_name: `${os} · ${browser}${isStandalone ? ' (PWA)' : ''}`,
    user_agent: ua.slice(0, 240)
  };
}

export function getPushEnvironment() {
  const platform = detectPlatformInfo();
  const hasServiceWorker = 'serviceWorker' in navigator;
  const hasPushManager = 'PushManager' in window;
  const hasNotificationAPI = 'Notification' in window;
  const permission = hasNotificationAPI ? Notification.permission : 'unsupported';

  let statusCode = 'ready';
  let statusMessage = 'Browser supports background Web Push.';

  if (!window.isSecureContext) {
    statusCode = 'insecure-context';
    statusMessage = 'Push notifications require HTTPS (or localhost).';
  } else if (platform.isIOS && !platform.isStandalone) {
    statusCode = 'ios-install-required';
    statusMessage =
      'On iPhone/iPad (iOS 16.4+), tap Share → "Add to Home Screen", then open the installed app to enable push notifications.';
  } else if (!hasServiceWorker || !hasPushManager || !hasNotificationAPI) {
    statusCode = 'unsupported';
    statusMessage = 'This browser or OS version does not support Web Push notifications.';
  } else if (permission === 'denied') {
    statusCode = 'denied';
    statusMessage =
      'Notifications are blocked in your browser/site settings. Allow notifications for this site and reload.';
  }

  return {
    ...platform,
    hasServiceWorker,
    hasPushManager,
    hasNotificationAPI,
    permission,
    statusCode,
    statusMessage,
    canSubscribe: statusCode === 'ready'
  };
}

export function urlBase64ToUint8Array(base64String) {
  const cleaned = base64String.trim();
  const padding = '='.repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

// ---------- Supabase Auth for Notification Account ----------

export async function getAuthSession() {
  const client = getClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) return null;
  return data.session || null;
}

export async function signInNotificationAccount(email, password) {
  const client = getClient();
  if (!client) throw new Error('Supabase is not configured.');
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.session;
}

export async function signUpNotificationAccount(email, password) {
  const client = getClient();
  if (!client) throw new Error('Supabase is not configured.');
  const { data, error } = await client.auth.signUp({ email, password });
  if (error) throw error;
  return data;
}

export async function signOutNotificationAccount() {
  const client = getClient();
  if (!client) return;
  await client.auth.signOut();
}

export async function changeNotificationAccountPassword(currentPassword, newPassword) {
  const client = getClient();
  if (!client) throw new Error('Supabase is not configured.');
  const session = await getAuthSession();
  if (!session?.user?.email) {
    throw new Error('Sign in to your account first.');
  }
  if (!newPassword || newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters.');
  }
  // Verify current password before updating
  const { error: verifyErr } = await client.auth.signInWithPassword({
    email: session.user.email,
    password: currentPassword
  });
  if (verifyErr) {
    throw new Error('Current password is incorrect.');
  }
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export function onAuthStateChanged(callback) {
  const client = getClient();
  if (!client) return null;
  const { data } = client.auth.onAuthStateChange((_event, session) => {
    callback(session);
  });
  return data?.subscription || null;
}

// ---------- Push Subscription Management ----------

export async function getCurrentBrowserSubscription() {
  const reg = await registerServiceWorker();
  if (!reg || !reg.pushManager) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function enablePushForCurrentDevice(settingsMap = null) {
  const client = getClient();
  if (!client) throw new Error('Connect Supabase first before enabling push notifications.');

  const session = await getAuthSession();
  if (!session?.user) {
    throw new Error('Sign in to your Notification Account first to link this device.');
  }

  const env = getPushEnvironment();
  if (!env.canSubscribe) {
    throw new Error(env.statusMessage);
  }

  const vapidPublicKey = getVapidPublicKey(settingsMap);
  if (!vapidPublicKey || vapidPublicKey.length < 40) {
    throw new Error(
      'VAPID Public Key is not configured yet. Set it in Notification Settings (or js/config.js) first.'
    );
  }

  if (Notification.permission === 'default') {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      throw new Error(
        perm === 'denied'
          ? 'Notification permission was denied. Enable it in browser site settings to receive reminders.'
          : 'Notification permission was dismissed.'
      );
    }
  } else if (Notification.permission === 'denied') {
    throw new Error(env.statusMessage);
  }

  const reg = await registerServiceWorker();
  if (!reg || !reg.pushManager) {
    throw new Error('Service Worker is not active yet. Please reload the page and try again.');
  }
  await navigator.serviceWorker.ready;

  let subscription = await reg.pushManager.getSubscription();
  if (!subscription) {
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey)
    });
  }

  const subJson = subscription.toJSON ? subscription.toJSON() : null;
  const p256dh =
    (subJson && subJson.keys && subJson.keys.p256dh) ||
    (subscription.getKey ? arrayBufferToBase64Url(subscription.getKey('p256dh')) : '');
  const auth =
    (subJson && subJson.keys && subJson.keys.auth) ||
    (subscription.getKey ? arrayBufferToBase64Url(subscription.getKey('auth')) : '');

  if (!subscription.endpoint || !p256dh || !auth) {
    throw new Error('Browser produced an incomplete push subscription.');
  }

  const deviceInfo = detectPlatformInfo();

  const { data: savedRow, error: upsertErr } = await client
    .from('push_subscriptions')
    .upsert(
      {
        user_id: session.user.id,
        endpoint: subscription.endpoint,
        p256dh,
        auth,
        device_info: {
          device_name: deviceInfo.device_name,
          device_type: deviceInfo.device_type,
          browser: deviceInfo.browser,
          os: deviceInfo.os,
          standalone: deviceInfo.isStandalone,
          user_agent: deviceInfo.user_agent
        },
        is_active: true,
        last_used_at: new Date().toISOString()
      },
      { onConflict: 'user_id,endpoint' }
    )
    .select()
    .single();

  if (upsertErr) throw upsertErr;

  // Ensure user preferences exist
  await ensureDefaultPreferences(session.user.id);

  return { subscription, record: savedRow };
}

export async function disablePushForCurrentDevice() {
  const client = getClient();
  const session = await getAuthSession();
  const sub = await getCurrentBrowserSubscription();

  if (client && session?.user && sub?.endpoint) {
    const { error } = await client
      .from('push_subscriptions')
      .delete()
      .eq('user_id', session.user.id)
      .eq('endpoint', sub.endpoint);
    if (error) throw error;
  }

  if (sub) {
    await sub.unsubscribe().catch(() => {});
  }
}

export async function syncCurrentDeviceSubscription() {
  const client = getClient();
  if (!client) return null;
  const session = await getAuthSession();
  if (!session?.user) return null;
  if (!('Notification' in window) || Notification.permission !== 'granted') return null;

  const sub = await getCurrentBrowserSubscription();
  if (!sub) return null;

  const subJson = sub.toJSON ? sub.toJSON() : null;
  const p256dh = subJson?.keys?.p256dh || '';
  const auth = subJson?.keys?.auth || '';
  if (!p256dh || !auth) return null;

  const deviceInfo = detectPlatformInfo();
  const { data, error } = await client
    .from('push_subscriptions')
    .upsert(
      {
        user_id: session.user.id,
        endpoint: sub.endpoint,
        p256dh,
        auth,
        device_info: {
          device_name: deviceInfo.device_name,
          device_type: deviceInfo.device_type,
          browser: deviceInfo.browser,
          os: deviceInfo.os,
          standalone: deviceInfo.isStandalone,
          user_agent: deviceInfo.user_agent
        },
        is_active: true
      },
      { onConflict: 'user_id,endpoint' }
    )
    .select()
    .maybeSingle();

  if (error) {
    console.warn('Subscription sync skipped:', error.message);
    return null;
  }
  return data;
}

export async function fetchUserDevices() {
  const client = getClient();
  const session = await getAuthSession();
  if (!client || !session?.user) return [];

  const currentSub = await getCurrentBrowserSubscription();
  const currentEndpoint = currentSub?.endpoint || null;

  const { data, error } = await client
    .from('push_subscriptions')
    .select('*')
    .eq('user_id', session.user.id)
    .order('created_at', { ascending: false });

  if (error) throw error;

  return (data || []).map((row) => ({
    ...row,
    isCurrentDevice: Boolean(currentEndpoint && row.endpoint === currentEndpoint)
  }));
}

export async function removeUserDevice(subscriptionId) {
  const client = getClient();
  const session = await getAuthSession();
  if (!client || !session?.user) throw new Error('Not signed in');

  const currentSub = await getCurrentBrowserSubscription();
  const { data: targetRow } = await client
    .from('push_subscriptions')
    .select('endpoint')
    .eq('id', subscriptionId)
    .eq('user_id', session.user.id)
    .maybeSingle();

  const { error } = await client
    .from('push_subscriptions')
    .delete()
    .eq('id', subscriptionId)
    .eq('user_id', session.user.id);

  if (error) throw error;

  if (currentSub && targetRow && targetRow.endpoint === currentSub.endpoint) {
    await currentSub.unsubscribe().catch(() => {});
  }
}

// ---------- Notification Preferences & Queue ----------

export async function ensureDefaultPreferences(userId) {
  const client = getClient();
  if (!client || !userId) return null;

  const { data: existing } = await client
    .from('notification_preferences')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (existing) return existing;

  const { data, error } = await client
    .from('notification_preferences')
    .insert({ user_id: userId, ...DEFAULT_PREFERENCES })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function fetchNotificationPreferences() {
  const client = getClient();
  const session = await getAuthSession();
  if (!client || !session?.user) return { ...DEFAULT_PREFERENCES };

  const { data, error } = await client
    .from('notification_preferences')
    .select('*')
    .eq('user_id', session.user.id)
    .maybeSingle();

  if (error) throw error;
  return data ? { ...DEFAULT_PREFERENCES, ...data } : { ...DEFAULT_PREFERENCES };
}

export async function saveNotificationPreferences(prefs) {
  const client = getClient();
  const session = await getAuthSession();
  if (!client || !session?.user) {
    throw new Error('Sign in to your Notification Account before saving preferences.');
  }

  const dailyTime = (prefs.daily_routine_time || '08:00').slice(0, 5) + ':00';
  const customMins = Math.max(1, Math.min(43200, Number(prefs.custom_reminder_minutes) || 120));

  const payload = {
    user_id: session.user.id,
    notifications_enabled: Boolean(prefs.notifications_enabled),
    timezone: prefs.timezone || 'Asia/Dhaka',
    remind_1d: Boolean(prefs.remind_1d),
    remind_1h: Boolean(prefs.remind_1h),
    remind_30m: Boolean(prefs.remind_30m),
    remind_15m: Boolean(prefs.remind_15m),
    custom_reminder_enabled: Boolean(prefs.custom_reminder_enabled),
    custom_reminder_minutes: customMins,
    daily_routine_enabled: Boolean(prefs.daily_routine_enabled),
    daily_routine_time: dailyTime,
    overdue_enabled: Boolean(prefs.overdue_enabled),
    completion_enabled: Boolean(prefs.completion_enabled)
  };

  const { data, error } = await client
    .from('notification_preferences')
    .upsert(payload, { onConflict: 'user_id' })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function fetchNotificationQueue(limit = 20) {
  const client = getClient();
  const session = await getAuthSession();
  if (!client || !session?.user) return [];

  const [pendingRes, recentRes] = await Promise.all([
    client
      .from('notification_queue')
      .select('id, task_id, notification_type, title, body, scheduled_for, status, sent_at, last_error')
      .eq('user_id', session.user.id)
      .eq('status', 'pending')
      .order('scheduled_for', { ascending: true })
      .limit(limit),
    client
      .from('notification_queue')
      .select('id, task_id, notification_type, title, body, scheduled_for, status, sent_at, last_error')
      .eq('user_id', session.user.id)
      .in('status', ['sent', 'failed'])
      .order('scheduled_for', { ascending: false })
      .limit(6)
  ]);

  if (pendingRes.error) throw pendingRes.error;
  if (recentRes.error) throw recentRes.error;

  return [...(pendingRes.data || []), ...(recentRes.data || [])];
}

// ---------- Edge Function Calls ----------

async function callSendPushEdgeFunction(payload) {
  const session = await getAuthSession();
  if (!session?.access_token) {
    throw new Error('Sign in to your Notification Account first.');
  }
  const { url, anonKey, isConfigured } = getSupabaseConfig();
  if (!isConfigured) throw new Error('Supabase is not configured.');

  const res = await fetch(`${url.replace(/\/$/, '')}/functions/v1/send-push`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': anonKey,
      'Authorization': `Bearer ${session.access_token}`
    },
    body: JSON.stringify(payload)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Edge Function error (${res.status})`);
  }
  return data;
}

export async function sendTestNotification(subscriptionId = null) {
  return callSendPushEdgeFunction({ action: 'test', subscriptionId });
}

export async function syncUserRemindersNow() {
  return callSendPushEdgeFunction({ action: 'sync' });
}

export async function notifyTaskCompletedIfEnabled(taskId) {
  try {
    const session = await getAuthSession();
    if (!session?.access_token) return null;
    return await callSendPushEdgeFunction({ action: 'completion', taskId: Number(taskId) });
  } catch (err) {
    // Non-fatal: DB trigger already cancels pending reminders regardless
    console.debug('Completion push skipped:', err.message);
    return null;
  }
}
