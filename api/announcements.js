import { json, getAuthedProfile, getSupabaseAdmin } from './_supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
  try {
    const auth = await getAuthedProfile(req);
    if (auth.error) return json(res, auth.status || 401, { error: auth.error });

    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from('announcements')
      .select('id, title, body, created_at')
      .order('created_at', { ascending: false })
      .limit(20);

    if (error) return json(res, 500, { error: error.message });
    return json(res, 200, { ok: true, announcements: data || [] });
  } catch (e) {
    return json(res, 500, { error: e.message || 'Server error' });
  }
}
