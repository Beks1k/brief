import { createClient } from '@supabase/supabase-js';

export function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
}

export function getSupabaseAnon() {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_ANON_KEY');
  }
  return createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
}

export function json(res, status, payload) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

export function getBearerToken(req) {
  const header = req.headers.authorization || '';
  const m = header.match(/^Bearer\s+(.+)$/i);
  return m ? m[1] : null;
}

export function getAdminEmails() {
  return String(process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdminEmail(email) {
  if (!email) return false;
  const admins = getAdminEmails();
  return admins.includes(String(email).trim().toLowerCase());
}

export async function getAuthedProfile(req) {
  const token = getBearerToken(req);
  if (!token) return { error: 'Not authenticated', status: 401 };

  const admin = getSupabaseAdmin();
  const { data: userData, error } = await admin.auth.getUser(token);
  if (error || !userData?.user) return { error: 'Invalid session', status: 401 };

  const user = userData.user;
  const { data: profile } = await admin
    .from('profiles')
    .select('id, name, class_key, role, status, review_reason')
    .eq('id', user.id)
    .maybeSingle();

  const resolvedRole = profile?.role || (isAdminEmail(user.email) ? 'admin' : 'user');
  const resolvedStatus = profile?.status || 'active';

  // Self-heal admin role/profile for configured admin email.
  if (!profile) {
    const fallback = {
      id: user.id,
      name: user.user_metadata?.name || (isAdminEmail(user.email) ? 'Admin' : 'User'),
      class_key: user.user_metadata?.class_key || '7a',
      role: resolvedRole,
      status: 'active'
    };
    await admin.from('profiles').upsert(fallback);
    return { admin, user, profile: fallback, token };
  }

  if (isAdminEmail(user.email) && profile.role !== 'admin') {
    await admin.from('profiles').update({ role: 'admin' }).eq('id', user.id);
    profile.role = 'admin';
  }

  return { admin, user, profile: { ...profile, role: resolvedRole, status: resolvedStatus }, token };
}

export async function requireAdmin(req) {
  const auth = await getAuthedProfile(req);
  if (auth.error) return auth;
  if (auth.profile.role !== 'admin') {
    return { error: 'Forbidden', status: 403 };
  }
  return auth;
}

export async function requireTeacher(req) {
  const auth = await getAuthedProfile(req);
  if (auth.error) return auth;
  const profile = auth.profile;
  if (profile.role !== 'teacher' && profile.role !== 'admin') {
    return { error: 'Forbidden', status: 403 };
  }
  if (profile.status === 'banned') {
    return {
      error: 'banned',
      status: 403,
      reason: profile.review_reason || 'Причина не указана. Обратитесь к администратору.'
    };
  }
  if (profile.role === 'teacher' && profile.status === 'review') {
    return {
      error: 'pending',
      status: 403,
      message: 'Аккаунт учителя ожидает подтверждения администратором.'
    };
  }
  const maintenance = await getMaintenance(auth.admin);
  if (maintenance.enabled && profile.role !== 'admin') {
    return { error: 'maintenance', status: 403, maintenance };
  }
  return { ...auth, maintenance };
}

export async function getMaintenance(admin) {
  const { data } = await admin
    .from('app_settings')
    .select('value')
    .eq('key', 'maintenance')
    .maybeSingle();
  const value = data?.value || {};
  return {
    enabled: Boolean(value.enabled),
    message: typeof value.message === 'string' ? value.message : ''
  };
}
