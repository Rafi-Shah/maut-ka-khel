/**
 * Supabase & Web Push Public Configuration
 *
 * Default credentials for multi-device sync (PC, Phone, Vercel).
 * Custom values can also be overridden in the Admin Portal.
 * NEVER store VAPID private keys or Supabase service_role keys here.
 */

export const DEFAULT_SUPABASE_CONFIG = {
  url: "https://ttsfmbshanyieohqwbey.supabase.co",
  anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR0c2ZtYnNoYW55aWVvaHF3YmV5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODcyMDg3NTAsImV4cCI6MjEwMjc4NDc1MH0.PQVE4NSh_W6YQbd7QelebEa0g7QW8_u-InNWM9GVHzU"
};

// Optional public VAPID key default (safe to expose; private key must ONLY live in Supabase Edge Function secrets).
// Can also be set via Admin Portal -> Notifications / settings.vapid_public_key.
export const DEFAULT_VAPID_PUBLIC_KEY = "BAKjlc__NXYwQNdmCt6ueYAKtWa2JVz-viYN1zhqIqWx-c1Hcja0P2aliFpR4yJKKrD_WxAyAHsV4Gy_LfTAag4";

export function getSupabaseConfig() {
  const localUrl = localStorage.getItem('maut_supabase_url');
  const localKey = localStorage.getItem('maut_supabase_key');

  const url = (localUrl && localUrl.trim()) ? localUrl.trim() : DEFAULT_SUPABASE_CONFIG.url.trim();
  const anonKey = (localKey && localKey.trim()) ? localKey.trim() : DEFAULT_SUPABASE_CONFIG.anonKey.trim();

  const isConfigured = Boolean(url && anonKey && url.startsWith('http') && anonKey.length > 20);

  return { url, anonKey, isConfigured };
}

export function saveSupabaseConfig(url, anonKey) {
  localStorage.setItem('maut_supabase_url', url.trim());
  localStorage.setItem('maut_supabase_key', anonKey.trim());
}

export function clearSupabaseConfig() {
  localStorage.removeItem('maut_supabase_url');
  localStorage.removeItem('maut_supabase_key');
}

export function getVapidPublicKey(settingsMap = null) {
  const fromSettings = settingsMap && typeof settingsMap.vapid_public_key === 'string'
    ? settingsMap.vapid_public_key.trim()
    : '';
  if (fromSettings) return fromSettings;

  const fromLocal = localStorage.getItem('maut_vapid_public_key');
  if (fromLocal && fromLocal.trim()) return fromLocal.trim();

  return DEFAULT_VAPID_PUBLIC_KEY.trim();
}

export function saveVapidPublicKeyLocal(publicKey) {
  const val = (publicKey || '').trim();
  if (val) {
    localStorage.setItem('maut_vapid_public_key', val);
  } else {
    localStorage.removeItem('maut_vapid_public_key');
  }
}
