import { getSupabaseAnon, getSupabaseAdmin, json, readJson, getAdminEmails, getMaintenance } from './_supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  try {
    const body = await readJson(req);
    const refreshToken = String(body.refresh_token || '').trim();
    if (!refreshToken) return json(res, 400, { error: 'Missing refresh token.' });

    const anon = getSupabaseAnon();
    const { data, error } = await anon.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data?.session || !data?.user) {
      return json(res, 401, { error: 'Сессия истекла. Войдите снова.' });
    }

    const admin = getSupabaseAdmin();
    const user = data.user;
    const isAdmin = getAdminEmails().includes(emailLower(user.email));

    let { data: profile } = await admin
      .from('profiles')
      .select('id, name, class_key, role, status, review_reason')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile) {
      profile = {
        id: user.id,
        name: user.user_metadata?.name || (isAdmin ? 'Admin' : 'User'),
        class_key: user.user_metadata?.class_key || '7a',
        role: isAdmin ? 'admin' : 'user',
        status: 'active',
        review_reason: null
      };
      await admin.from('profiles').upsert(profile);
    } else if (isAdmin && profile.role !== 'admin') {
      await admin.from('profiles').update({ role: 'admin' }).eq('id', user.id);
      profile.role = 'admin';
    }

    const maintenance = await getMaintenance(admin);
    if (maintenance.enabled && profile.role !== 'admin') {
      return json(res, 403, {
        error: 'maintenance',
        message: 'Приложение временно заблокировано администратором.',
        maintenance
      });
    }

    if (profile.status === 'review' && profile.role === 'teacher') {
      return json(res, 403, {
        error: 'pending',
        message: 'Аккаунт учителя ожидает подтверждения администратором.'
      });
    }

    if (profile.status === 'banned') {
      return json(res, 403, {
        error: 'banned',
        message: 'Аккаунт заблокирован.',
        reason: profile.review_reason || 'Причина не указана. Обратитесь к администратору.'
      });
    }

    return json(res, 200, {
      ok: true,
      token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_at: data.session.expires_at || null,
      user: {
        id: user.id,
        email: user.email,
        name: profile.name || '',
        class_key: profile.class_key || '',
        role: profile.role || 'user',
        status: profile.status || 'active'
      },
      maintenance
    });
  } catch (e) {
    return json(res, 500, { error: e.message || 'Server error' });
  }
}

function emailLower(email) {
  return String(email || '').trim().toLowerCase();
}
