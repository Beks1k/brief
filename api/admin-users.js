import { json, requireAdmin } from './_supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
  try {
    const auth = await requireAdmin(req);
    if (auth.error) return json(res, auth.status || 401, { error: auth.error });
    const { admin } = auth;

    const { data: profiles, error } = await admin
      .from('profiles')
      .select('id, name, class_key, role, status, review_reason, created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) return json(res, 500, { error: error.message });

    const { data: scores } = await admin
      .from('scores')
      .select('user_id, game, best_value, updated_at');

    const byUser = new Map();
    (scores || []).forEach(s => {
      if (!byUser.has(s.user_id)) byUser.set(s.user_id, {});
      byUser.get(s.user_id)[s.game] = s.best_value;
    });

    // Get emails (best-effort)
    const { data: usersData } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
    const emailById = new Map();
    (usersData?.users || []).forEach(u => emailById.set(u.id, u.email));

    const users = (profiles || []).map(p => ({
      ...p,
      email: emailById.get(p.id) || '',
      scores: byUser.get(p.id) || {}
    }));

    return json(res, 200, { ok: true, users });
  } catch (e) {
    return json(res, 500, { error: e.message || 'Server error' });
  }
}
