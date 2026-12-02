/**
 * Shared Notification Settings UI Component
 * Matches Maut Ka Khel dark editorial design system (Fraunces, Space Grotesk, JetBrains Mono).
 */

import {
  DEFAULT_PREFERENCES,
  SUPPORTED_TIMEZONES,
  getPushEnvironment,
  getAuthSession,
  signInNotificationAccount,
  signUpNotificationAccount,
  signOutNotificationAccount,
  changeNotificationAccountPassword,
  getCurrentBrowserSubscription,
  enablePushForCurrentDevice,
  disablePushForCurrentDevice,
  syncCurrentDeviceSubscription,
  fetchUserDevices,
  removeUserDevice,
  fetchNotificationPreferences,
  saveNotificationPreferences,
  fetchNotificationQueue,
  sendTestNotification
} from './notifications.js';
import { getVapidPublicKey, saveVapidPublicKeyLocal } from './config.js';
import { saveSettings } from './supabase-client.js';

let stylesInjected = false;

function injectStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.id = 'notif-ui-styles';
  style.textContent = `
    .notif-shell {
      display: flex;
      flex-direction: column;
      gap: 1.25rem;
      color: #e8e4d8;
      font-family: 'Space Grotesk', sans-serif;
    }
    .notif-card {
      background: #151d18;
      border: 1px solid rgba(232, 228, 216, 0.12);
      border-radius: 12px;
      padding: 1.35rem 1.4rem;
    }
    .notif-card-title {
      font-family: 'Fraunces', serif;
      font-size: 1.2rem;
      font-weight: 500;
      color: #e8e4d8;
      margin-bottom: 0.3rem;
    }
    .notif-card-sub {
      font-size: 0.84rem;
      color: #9b9788;
      line-height: 1.5;
      margin-bottom: 1rem;
    }
    .notif-status-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 0.85rem;
      margin-bottom: 1rem;
    }
    .notif-status-tile {
      background: #111713;
      border: 1px solid rgba(232, 228, 216, 0.1);
      border-radius: 9px;
      padding: 0.9rem 1rem;
    }
    .notif-tile-label {
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.68rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #9b9788;
      margin-bottom: 0.35rem;
    }
    .notif-tile-val {
      font-size: 0.95rem;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 0.45rem;
    }
    .notif-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
    }
    .notif-dot.ok { background: #6f9e78; box-shadow: 0 0 8px rgba(111,158,120,0.6); }
    .notif-dot.warn { background: #e3a13d; box-shadow: 0 0 8px rgba(227,161,61,0.5); }
    .notif-dot.err { background: #e06c75; }
    .notif-banner {
      padding: 0.8rem 1rem;
      border-radius: 8px;
      font-size: 0.84rem;
      line-height: 1.5;
      display: none;
    }
    .notif-banner.show { display: block; }
    .notif-banner.info {
      background: rgba(227, 161, 61, 0.1);
      border: 1px solid rgba(227, 161, 61, 0.32);
      color: #e8e4d8;
    }
    .notif-banner.success {
      background: rgba(111, 158, 120, 0.12);
      border: 1px solid rgba(111, 158, 120, 0.35);
      color: #b9e2c0;
    }
    .notif-banner.error {
      background: rgba(224, 108, 117, 0.13);
      border: 1px solid rgba(224, 108, 117, 0.35);
      color: #ffb8be;
    }
    .notif-btn-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.65rem;
      align-items: center;
    }
    .notif-btn {
      font-family: 'Space Grotesk', sans-serif;
      font-size: 0.85rem;
      font-weight: 500;
      padding: 0.58rem 1rem;
      border-radius: 7px;
      border: 1px solid rgba(232, 228, 216, 0.16);
      background: transparent;
      color: #e8e4d8;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      transition: all 0.2s ease;
    }
    .notif-btn:hover:not(:disabled) {
      border-color: #e3a13d;
      color: #e3a13d;
    }
    .notif-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .notif-btn-primary {
      background: #e3a13d;
      border-color: #e3a13d;
      color: #121814;
      font-weight: 600;
    }
    .notif-btn-primary:hover:not(:disabled) {
      background: #f3ad43;
      color: #0d120f;
    }
    .notif-btn-danger {
      color: #e06c75;
      border-color: rgba(224, 108, 117, 0.3);
    }
    .notif-btn-danger:hover:not(:disabled) {
      background: rgba(224, 108, 117, 0.15);
      border-color: #e06c75;
    }
    .notif-field {
      margin-bottom: 1rem;
    }
    .notif-field label.notif-lbl {
      display: block;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.72rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #9b9788;
      margin-bottom: 0.4rem;
    }
    .notif-input {
      width: 100%;
      background: #111713;
      border: 1px solid rgba(232, 228, 216, 0.14);
      border-radius: 6px;
      padding: 0.65rem 0.85rem;
      color: #e8e4d8;
      font-family: inherit;
      font-size: 0.9rem;
      outline: none;
    }
    .notif-input:focus { border-color: #e3a13d; }
    .notif-check-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 0.65rem;
      margin-bottom: 1.1rem;
    }
    .notif-toggle-item {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      background: #111713;
      border: 1px solid rgba(232, 228, 216, 0.1);
      border-radius: 8px;
      padding: 0.68rem 0.85rem;
      cursor: pointer;
      font-size: 0.86rem;
      user-select: none;
    }
    .notif-toggle-item input[type="checkbox"] {
      width: 17px;
      height: 17px;
      accent-color: #e3a13d;
      cursor: pointer;
      flex-shrink: 0;
    }
    .notif-row-2 {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 0.9rem;
    }
    .notif-device-list, .notif-queue-list {
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
    }
    .notif-device-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.75rem;
      flex-wrap: wrap;
      background: #111713;
      border: 1px solid rgba(232, 228, 216, 0.1);
      border-radius: 8px;
      padding: 0.75rem 0.95rem;
      font-size: 0.85rem;
    }
    .notif-pill {
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.66rem;
      padding: 0.16rem 0.5rem;
      border-radius: 100px;
      background: rgba(227, 161, 61, 0.14);
      color: #e3a13d;
      border: 1px solid rgba(227, 161, 61, 0.25);
    }
    .notif-pill.done {
      background: rgba(111, 158, 120, 0.15);
      color: #6f9e78;
      border-color: rgba(111, 158, 120, 0.3);
    }
    .notif-pill.err {
      background: rgba(224, 108, 117, 0.15);
      color: #ff9c8f;
      border-color: rgba(224, 108, 117, 0.3);
    }
    .notif-auth-tabs {
      display: inline-flex;
      gap: 0.35rem;
      background: #111713;
      padding: 0.25rem;
      border-radius: 8px;
      border: 1px solid rgba(232, 228, 216, 0.1);
      margin-bottom: 1rem;
    }
    .notif-auth-tab {
      border: none;
      background: transparent;
      color: #9b9788;
      padding: 0.42rem 0.85rem;
      border-radius: 6px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.74rem;
      cursor: pointer;
    }
    .notif-auth-tab.active {
      background: rgba(227, 161, 61, 0.16);
      color: #e3a13d;
    }
    @media (max-width: 600px) {
      .notif-card { padding: 1rem; }
      .notif-input { font-size: 16px; }
    }
  `;
  document.head.appendChild(style);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/[&<>'"]/g, (tag) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag] || tag));
}

function formatInTimezone(isoString, tz) {
  if (!isoString) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: tz || 'Asia/Dhaka',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(new Date(isoString));
  } catch {
    return new Date(isoString).toLocaleString();
  }
}

export function createNotificationSettingsController({
  container,
  getSettingsMap = () => ({}),
  isAdmin = false,
  onStatusChange = () => {},
  onToast = null
}) {
  injectStyles();

  let state = {
    session: null,
    env: getPushEnvironment(),
    browserSub: null,
    devices: [],
    prefs: { ...DEFAULT_PREFERENCES },
    queue: [],
    authMode: 'signin',
    busy: false,
    feedback: null // { type: 'success'|'error'|'info', text: string }
  };

  function notifyFeedback(type, text) {
    state.feedback = { type, text };
    renderFeedback();
    if (onToast && (type === 'success' || type === 'error')) {
      onToast(text, type === 'error');
    }
  }

  function renderFeedback() {
    const el = container.querySelector('[data-role="notif-feedback"]');
    if (!el) return;
    if (!state.feedback) {
      el.className = 'notif-banner';
      el.textContent = '';
      return;
    }
    el.className = `notif-banner show ${state.feedback.type}`;
    el.textContent = state.feedback.text;
  }

  async function refresh() {
    state.env = getPushEnvironment();
    state.session = await getAuthSession();
    state.browserSub = await getCurrentBrowserSubscription();

    if (state.session?.user) {
      try {
        await syncCurrentDeviceSubscription();
        const [devices, prefs, queue] = await Promise.all([
          fetchUserDevices(),
          fetchNotificationPreferences(),
          fetchNotificationQueue(25)
        ]);
        state.devices = devices;
        state.prefs = prefs;
        state.queue = queue;
      } catch (err) {
        state.feedback = {
          type: 'error',
          text: `Database check failed: ${err.message}. Make sure the Supabase push migration SQL has been run.`
        };
      }
    } else {
      state.devices = [];
      state.prefs = { ...DEFAULT_PREFERENCES };
      state.queue = [];
    }

    render();
    onStatusChange({
      signedIn: Boolean(state.session?.user),
      subscribed: Boolean(state.browserSub && state.devices.some((d) => d.isCurrentDevice && d.is_active)),
      permission: state.env.permission
    });
  }

  function customMinutesToParts(mins) {
    const m = Number(mins) || 120;
    if (m % 1440 === 0) return { value: m / 1440, unit: 'days' };
    if (m % 60 === 0) return { value: m / 60, unit: 'hours' };
    return { value: m, unit: 'minutes' };
  }

  function render() {
    const settingsMap = getSettingsMap() || {};
    const vapidKey = getVapidPublicKey(settingsMap);
    const { env, session, browserSub, devices, prefs, queue } = state;

    const currentDeviceActive = Boolean(
      browserSub && devices.some((d) => d.isCurrentDevice && d.is_active)
    );

    let permBadge = { dot: 'warn', label: 'Permission Not Requested' };
    if (env.statusCode === 'ios-install-required') {
      permBadge = { dot: 'warn', label: 'Install to Home Screen Required (iOS)' };
    } else if (env.statusCode === 'unsupported' || env.statusCode === 'insecure-context') {
      permBadge = { dot: 'err', label: 'Push Unsupported Here' };
    } else if (env.permission === 'granted') {
      permBadge = { dot: 'ok', label: 'Permission Granted' };
    } else if (env.permission === 'denied') {
      permBadge = { dot: 'err', label: 'Permission Blocked' };
    }

    const subBadge = currentDeviceActive
      ? { dot: 'ok', label: `Active (${env.device_name})` }
      : { dot: 'warn', label: `Not Subscribed (${env.device_name})` };

    const customParts = customMinutesToParts(prefs.custom_reminder_minutes);
    const tzOptions = SUPPORTED_TIMEZONES.includes(prefs.timezone)
      ? SUPPORTED_TIMEZONES
      : [prefs.timezone, ...SUPPORTED_TIMEZONES];

    container.innerHTML = `
      <div class="notif-shell">
        <div data-role="notif-feedback" class="notif-banner ${state.feedback ? 'show ' + state.feedback.type : ''}">
          ${state.feedback ? escapeHtml(state.feedback.text) : ''}
        </div>

        <!-- Status Overview -->
        <div class="notif-card">
          <div class="notif-card-title">Push Notification Status</div>
          <div class="notif-card-sub">
            Receive deadline reminders and daily routine alerts directly on your Android phone, iPhone (iOS 16.4+ PWA), or desktop — even when the website is closed.
          </div>

          <div class="notif-status-grid">
            <div class="notif-status-tile">
              <div class="notif-tile-label">Permission Status</div>
              <div class="notif-tile-val">
                <span class="notif-dot ${permBadge.dot}"></span>
                <span>${escapeHtml(permBadge.label)}</span>
              </div>
            </div>
            <div class="notif-status-tile">
              <div class="notif-tile-label">This Device Subscription</div>
              <div class="notif-tile-val">
                <span class="notif-dot ${subBadge.dot}"></span>
                <span>${escapeHtml(subBadge.label)}</span>
              </div>
            </div>
          </div>

          ${!env.canSubscribe ? `
            <div class="notif-banner show info" style="margin-bottom:0.9rem;">
              ${escapeHtml(env.statusMessage)}
            </div>
          ` : ''}

          ${session?.user ? `
            <div class="notif-btn-row" style="justify-content:space-between; border-top:1px solid rgba(232,228,216,0.08); padding-top:0.9rem;">
              <div style="font-size:0.83rem; color:#9b9788;">
                Signed in as <strong style="color:#e8e4d8;">${escapeHtml(session.user.email || session.user.id)}</strong>
              </div>
              <button type="button" class="notif-btn" data-action="signout">Sign Out</button>
            </div>
          ` : ''}
        </div>

        ${!session?.user ? `
          <!-- Auth Card -->
          <div class="notif-card">
            <div class="notif-card-title">Notification Account</div>
            <div class="notif-card-sub">
              Sign in with the same email and password on your PC, Android, and iPhone to link all your devices to one secure reminder account.
            </div>
            <div class="notif-auth-tabs">
              <button type="button" class="notif-auth-tab ${state.authMode === 'signin' ? 'active' : ''}" data-action="auth-mode" data-mode="signin">Sign In</button>
              <button type="button" class="notif-auth-tab ${state.authMode === 'signup' ? 'active' : ''}" data-action="auth-mode" data-mode="signup">Create Account</button>
            </div>
            <form data-form="auth">
              <div class="notif-row-2">
                <div class="notif-field">
                  <label class="notif-lbl">Email</label>
                  <input type="email" class="notif-input" name="email" required placeholder="you@example.com" autocomplete="email">
                </div>
                <div class="notif-field">
                  <label class="notif-lbl">Password</label>
                  <input type="password" class="notif-input" name="password" required minlength="6" placeholder="Minimum 6 characters" autocomplete="${state.authMode === 'signup' ? 'new-password' : 'current-password'}">
                </div>
              </div>
              <button type="submit" class="notif-btn notif-btn-primary" ${state.busy ? 'disabled' : ''}>
                ${state.authMode === 'signup' ? 'Create Notification Account' : 'Sign In & Manage Reminders'}
              </button>
            </form>
          </div>
        ` : `
          <!-- Device Controls + VAPID Setup -->
          <div class="notif-card">
            <div class="notif-card-title">This Device</div>
            <div class="notif-card-sub">
              Enable background push alerts on this browser/PWA or send a real test push to verify delivery.
            </div>

            ${(!vapidKey || isAdmin) ? `
              <form data-form="vapid" class="notif-field" style="background:#111713; padding:0.9rem; border-radius:8px; border:1px solid rgba(232,228,216,0.1);">
                <label class="notif-lbl">VAPID Public Key ${vapidKey ? '(Configured)' : '(Required for Web Push)'}</label>
                <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                  <input type="text" class="notif-input" name="vapid_public_key" value="${escapeHtml(vapidKey)}" placeholder="Paste Base64URL VAPID Public Key (never paste the private key)" style="flex:1; min-width:220px; font-family:'JetBrains Mono',monospace; font-size:0.78rem;">
                  <button type="submit" class="notif-btn">Save Public Key</button>
                </div>
              </form>
            ` : ''}

            <div class="notif-btn-row">
              ${currentDeviceActive ? `
                <button type="button" class="notif-btn notif-btn-danger" data-action="disable-push" ${state.busy ? 'disabled' : ''}>
                  Disable Push on This Device
                </button>
              ` : `
                <button type="button" class="notif-btn notif-btn-primary" data-action="enable-push" ${state.busy || !env.canSubscribe ? 'disabled' : ''}>
                  Enable Push Notifications
                </button>
              `}
              <button type="button" class="notif-btn" data-action="test-push" ${state.busy || devices.length === 0 ? 'disabled' : ''}>
                Send Test Notification
              </button>
            </div>
          </div>

          <!-- Reminder Preferences -->
          <div class="notif-card">
            <div class="notif-card-title">Deadline & Routine Reminder Preferences</div>
            <div class="notif-card-sub">
              Choose when you want reminders before deadlines. Completed tasks automatically cancel pending alerts.
            </div>

            <form data-form="preferences">
              <div class="notif-field">
                <label class="notif-toggle-item" style="border-color:rgba(227,161,61,0.3);">
                  <input type="checkbox" name="notifications_enabled" ${prefs.notifications_enabled ? 'checked' : ''}>
                  <span><strong>Master Switch:</strong> Enable scheduled reminders for my account</span>
                </label>
              </div>

              <div class="notif-check-grid">
                <label class="notif-toggle-item">
                  <input type="checkbox" name="remind_1d" ${prefs.remind_1d ? 'checked' : ''}>
                  <span>1 day before deadline</span>
                </label>
                <label class="notif-toggle-item">
                  <input type="checkbox" name="remind_1h" ${prefs.remind_1h ? 'checked' : ''}>
                  <span>1 hour before deadline</span>
                </label>
                <label class="notif-toggle-item">
                  <input type="checkbox" name="remind_30m" ${prefs.remind_30m ? 'checked' : ''}>
                  <span>30 minutes before deadline</span>
                </label>
                <label class="notif-toggle-item">
                  <input type="checkbox" name="remind_15m" ${prefs.remind_15m ? 'checked' : ''}>
                  <span>15 minutes before deadline</span>
                </label>
              </div>

              <div class="notif-row-2" style="margin-bottom:1rem;">
                <div style="background:#111713; border:1px solid rgba(232,228,216,0.1); border-radius:8px; padding:0.85rem;">
                  <label style="display:flex; align-items:center; gap:0.55rem; cursor:pointer; font-size:0.86rem; margin-bottom:0.65rem;">
                    <input type="checkbox" name="custom_reminder_enabled" ${prefs.custom_reminder_enabled ? 'checked' : ''} style="width:17px;height:17px;accent-color:#e3a13d;">
                    <span>Custom reminder before deadline</span>
                  </label>
                  <div style="display:flex; gap:0.5rem;">
                    <input type="number" class="notif-input" name="custom_value" min="1" max="43200" value="${customParts.value}" style="width:95px;">
                    <select class="notif-input" name="custom_unit">
                      <option value="minutes" ${customParts.unit === 'minutes' ? 'selected' : ''}>Minutes before</option>
                      <option value="hours" ${customParts.unit === 'hours' ? 'selected' : ''}>Hours before</option>
                      <option value="days" ${customParts.unit === 'days' ? 'selected' : ''}>Days before</option>
                    </select>
                  </div>
                </div>

                <div style="background:#111713; border:1px solid rgba(232,228,216,0.1); border-radius:8px; padding:0.85rem;">
                  <label style="display:flex; align-items:center; gap:0.55rem; cursor:pointer; font-size:0.86rem; margin-bottom:0.65rem;">
                    <input type="checkbox" name="daily_routine_enabled" ${prefs.daily_routine_enabled ? 'checked' : ''} style="width:17px;height:17px;accent-color:#e3a13d;">
                    <span>Daily routine summary reminder</span>
                  </label>
                  <input type="time" class="notif-input" name="daily_routine_time" value="${escapeHtml((prefs.daily_routine_time || '08:00:00').slice(0, 5))}">
                </div>
              </div>

              <div class="notif-check-grid">
                <label class="notif-toggle-item">
                  <input type="checkbox" name="overdue_enabled" ${prefs.overdue_enabled ? 'checked' : ''}>
                  <span>Overdue task alerts</span>
                </label>
                <label class="notif-toggle-item">
                  <input type="checkbox" name="completion_enabled" ${prefs.completion_enabled ? 'checked' : ''}>
                  <span>Task completion confirmations</span>
                </label>
              </div>

              <div class="notif-field">
                <label class="notif-lbl">Timezone</label>
                <select class="notif-input" name="timezone">
                  ${tzOptions.map((tz) => `<option value="${escapeHtml(tz)}" ${tz === prefs.timezone ? 'selected' : ''}>${escapeHtml(tz)}</option>`).join('')}
                </select>
              </div>

              <button type="submit" class="notif-btn notif-btn-primary" ${state.busy ? 'disabled' : ''}>
                Save Notification Preferences
              </button>
            </form>
          </div>

          <!-- Connected Devices -->
          <div class="notif-card">
            <div class="notif-card-title">Connected Devices (${devices.length})</div>
            <div class="notif-card-sub">All active browsers and installed PWAs linked to your account receive reminders simultaneously.</div>
            ${devices.length === 0 ? `
              <div style="font-size:0.84rem; color:#9b9788;">No devices subscribed yet. Click "Enable Push Notifications" above on any device.</div>
            ` : `
              <div class="notif-device-list">
                ${devices.map((d) => `
                  <div class="notif-device-row">
                    <div>
                      <div style="font-weight:600; display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap;">
                        <span>${escapeHtml(d.device_info?.device_name || d.device_info?.browser || 'Registered Device')}</span>
                        ${d.isCurrentDevice ? '<span class="notif-pill done">This Device</span>' : ''}
                      </div>
                      <div style="font-family:'JetBrains Mono',monospace; font-size:0.72rem; color:#9b9788; margin-top:0.2rem;">
                        Added ${escapeHtml(formatInTimezone(d.created_at, prefs.timezone))}
                        ${d.last_used_at ? ` · Last push ${escapeHtml(formatInTimezone(d.last_used_at, prefs.timezone))}` : ''}
                      </div>
                    </div>
                    <button type="button" class="notif-btn notif-btn-danger" style="padding:0.35rem 0.7rem; font-size:0.76rem;" data-action="remove-device" data-id="${escapeHtml(d.id)}">
                      Remove
                    </button>
                  </div>
                `).join('')}
              </div>
            `}
          </div>

          <!-- Queue Preview -->
          <div class="notif-card">
            <div class="notif-card-title">Scheduled & Recent Reminders</div>
            <div class="notif-card-sub">Live view of your notification queue (times shown in ${escapeHtml(prefs.timezone)}).</div>
            ${queue.length === 0 ? `
              <div style="font-size:0.84rem; color:#9b9788;">No queued or recent notifications yet.</div>
            ` : `
              <div class="notif-queue-list">
                ${queue.map((q) => {
                  const pillCls = q.status === 'sent' ? 'done' : (q.status === 'failed' ? 'err' : '');
                  return `
                    <div class="notif-device-row">
                      <div style="min-width:0; flex:1;">
                        <div style="font-weight:500;">${escapeHtml(q.body)}</div>
                        <div style="font-family:'JetBrains Mono',monospace; font-size:0.72rem; color:#9b9788; margin-top:0.2rem;">
                          ${escapeHtml(formatInTimezone(q.scheduled_for, prefs.timezone))} · ${escapeHtml(q.notification_type)}
                          ${q.last_error ? ` · ${escapeHtml(q.last_error)}` : ''}
                        </div>
                      </div>
                      <span class="notif-pill ${pillCls}">${escapeHtml(q.status)}</span>
                    </div>
                  `;
                }).join('')}
              </div>
            `}
          </div>

          <!-- Change Account Password -->
          <div class="notif-card">
            <div class="notif-card-title">Change Account Password</div>
            <div class="notif-card-sub">
              Update the password for <strong style="color:#e8e4d8;">${escapeHtml(session.user.email || '')}</strong>. This updates your password for both Reminders and Control Portal (if authorized).
            </div>
            <form data-form="change-password">
              <div class="notif-row-2">
                <div class="notif-field">
                  <label class="notif-lbl">Current Password</label>
                  <input type="password" class="notif-input" name="current_password" required autocomplete="current-password" placeholder="Current password">
                </div>
                <div class="notif-field">
                  <label class="notif-lbl">New Password</label>
                  <input type="password" class="notif-input" name="new_password" required minlength="6" autocomplete="new-password" placeholder="Minimum 6 characters">
                </div>
                <div class="notif-field">
                  <label class="notif-lbl">Confirm New Password</label>
                  <input type="password" class="notif-input" name="confirm_password" required minlength="6" autocomplete="new-password" placeholder="Re-enter new password">
                </div>
              </div>
              <button type="submit" class="notif-btn" ${state.busy ? 'disabled' : ''}>
                Update Account Password
              </button>
            </form>
          </div>
        `}
      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    container.querySelectorAll('[data-action="auth-mode"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.authMode = btn.getAttribute('data-mode');
        state.feedback = null;
        render();
      });
    });

    const authForm = container.querySelector('[data-form="auth"]');
    if (authForm) {
      authForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(authForm);
        const email = String(fd.get('email') || '').trim();
        const password = String(fd.get('password') || '');
        state.busy = true;
        render();
        try {
          if (state.authMode === 'signup') {
            const res = await signUpNotificationAccount(email, password);
            if (res.session) {
              notifyFeedback('success', 'Account created and signed in!');
            } else {
              notifyFeedback('info', 'Account created! Check your email to confirm, then sign in.');
              state.authMode = 'signin';
            }
          } else {
            await signInNotificationAccount(email, password);
            notifyFeedback('success', 'Signed in to your Notification Account.');
          }
          await refresh();
        } catch (err) {
          state.busy = false;
          notifyFeedback('error', err.message || 'Authentication failed.');
          render();
        } finally {
          state.busy = false;
        }
      });
    }

    const signoutBtn = container.querySelector('[data-action="signout"]');
    if (signoutBtn) {
      signoutBtn.addEventListener('click', async () => {
        await signOutNotificationAccount();
        state.feedback = { type: 'info', text: 'Signed out of Notification Account.' };
        await refresh();
      });
    }

    const changePassForm = container.querySelector('[data-form="change-password"]');
    if (changePassForm) {
      changePassForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(changePassForm);
        const currentPass = String(fd.get('current_password') || '');
        const newPass = String(fd.get('new_password') || '');
        const confirmPass = String(fd.get('confirm_password') || '');

        if (newPass !== confirmPass) {
          notifyFeedback('error', 'New passwords do not match.');
          return;
        }
        if (newPass.length < 6) {
          notifyFeedback('error', 'New password must be at least 6 characters.');
          return;
        }

        state.busy = true;
        render();
        try {
          await changeNotificationAccountPassword(currentPass, newPass);
          notifyFeedback('success', 'Account password updated! Use your new password for Reminders and Control Portal.');
        } catch (err) {
          notifyFeedback('error', err.message || 'Could not update password.');
        } finally {
          state.busy = false;
          render();
        }
      });
    }

    const vapidForm = container.querySelector('[data-form="vapid"]');
    if (vapidForm) {
      vapidForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const key = String(new FormData(vapidForm).get('vapid_public_key') || '').trim();
        saveVapidPublicKeyLocal(key);
        if (isAdmin) {
          try {
            await saveSettings({ vapid_public_key: key });
            notifyFeedback('success', 'VAPID public key saved to cloud settings.');
          } catch (err) {
            notifyFeedback('error', 'Saved locally, but cloud settings update failed: ' + err.message);
          }
        } else {
          notifyFeedback('success', 'VAPID public key saved on this device.');
        }
        render();
      });
    }

    const enableBtn = container.querySelector('[data-action="enable-push"]');
    if (enableBtn) {
      enableBtn.addEventListener('click', async () => {
        state.busy = true;
        render();
        try {
          await enablePushForCurrentDevice(getSettingsMap());
          notifyFeedback('success', 'Push notifications enabled on this device!');
          await refresh();
        } catch (err) {
          notifyFeedback('error', err.message || 'Could not enable push notifications.');
        } finally {
          state.busy = false;
          render();
        }
      });
    }

    const disableBtn = container.querySelector('[data-action="disable-push"]');
    if (disableBtn) {
      disableBtn.addEventListener('click', async () => {
        state.busy = true;
        render();
        try {
          await disablePushForCurrentDevice();
          notifyFeedback('info', 'Push notifications disabled for this device.');
          await refresh();
        } catch (err) {
          notifyFeedback('error', err.message || 'Could not disable push notifications.');
        } finally {
          state.busy = false;
          render();
        }
      });
    }

    const testBtn = container.querySelector('[data-action="test-push"]');
    if (testBtn) {
      testBtn.addEventListener('click', async () => {
        state.busy = true;
        render();
        try {
          const res = await sendTestNotification();
          notifyFeedback(
            'success',
            `Test push sent to ${res.sent} device(s)!${res.removedSubscriptions ? ` (${res.removedSubscriptions} expired device removed)` : ''}`
          );
          await refresh();
        } catch (err) {
          notifyFeedback('error', 'Test notification failed: ' + (err.message || err));
        } finally {
          state.busy = false;
          render();
        }
      });
    }

    const prefForm = container.querySelector('[data-form="preferences"]');
    if (prefForm) {
      prefForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(prefForm);
        const val = Math.max(1, Number(fd.get('custom_value')) || 120);
        const unit = String(fd.get('custom_unit') || 'minutes');
        const mult = unit === 'days' ? 1440 : unit === 'hours' ? 60 : 1;

        const payload = {
          notifications_enabled: prefForm.querySelector('[name="notifications_enabled"]').checked,
          remind_1d: prefForm.querySelector('[name="remind_1d"]').checked,
          remind_1h: prefForm.querySelector('[name="remind_1h"]').checked,
          remind_30m: prefForm.querySelector('[name="remind_30m"]').checked,
          remind_15m: prefForm.querySelector('[name="remind_15m"]').checked,
          custom_reminder_enabled: prefForm.querySelector('[name="custom_reminder_enabled"]').checked,
          custom_reminder_minutes: Math.min(43200, val * mult),
          daily_routine_enabled: prefForm.querySelector('[name="daily_routine_enabled"]').checked,
          daily_routine_time: String(fd.get('daily_routine_time') || '08:00'),
          overdue_enabled: prefForm.querySelector('[name="overdue_enabled"]').checked,
          completion_enabled: prefForm.querySelector('[name="completion_enabled"]').checked,
          timezone: String(fd.get('timezone') || 'Asia/Dhaka')
        };

        state.busy = true;
        render();
        try {
          await saveNotificationPreferences(payload);
          notifyFeedback('success', 'Reminder preferences saved & schedule updated!');
          await refresh();
        } catch (err) {
          notifyFeedback('error', 'Failed to save preferences: ' + (err.message || err));
        } finally {
          state.busy = false;
          render();
        }
      });
    }

    container.querySelectorAll('[data-action="remove-device"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!id) return;
        state.busy = true;
        render();
        try {
          await removeUserDevice(id);
          notifyFeedback('info', 'Device removed from your account.');
          await refresh();
        } catch (err) {
          notifyFeedback('error', 'Could not remove device: ' + err.message);
        } finally {
          state.busy = false;
          render();
        }
      });
    });
  }

  return {
    refresh,
    render
  };
}
