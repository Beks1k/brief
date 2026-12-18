import { json, getAuthedProfile, getMaintenance } from './_supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
  try {
    const auth = await getAuthedProfile(req);
    if (auth.error) return json(res, auth.status || 401, { error: auth.error });

    const { admin, user, profile } = auth;
    const maintenance = await getMaintenance(admin);

    if (maintenance.enabled && profile.role !== 'admin') {
      return json(res, 403, { error: 'maintenance', maintenance, user: {
        id: user.id, email: user.email, name: profile.name, class_key: profile.class_key, role: profile.role, status: profile.status
      } });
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
        reason: profile.review_reason || 'Причина не указана. Обратитесь к администратору.'
      });
    }

    return json(res, 200, {
      ok: true,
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
