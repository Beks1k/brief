import { json, getAuthedProfile, getMaintenance } from './_supabase.js';

const LIMIT = 10;

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });

  try {
    const auth = await getAuthedProfile(req);
    if (auth.error) return json(res, auth.status || 401, { error: auth.error });
    const { admin, profile } = auth;

    const maintenance = await getMaintenance(admin);
    if (maintenance.enabled && profile.role !== 'admin') {
      return json(res, 403, { error: 'maintenance', maintenance });
    }

    const [reaction, memory, target] = await Promise.all([
      admin.from('scores').select('name, class_key, best_value, updated_at').eq('game', 'reaction').order('best_value', { ascending: true }).order('updated_at', { ascending: true }).limit(LIMIT),
      admin.from('scores').select('name, class_key, best_value, updated_at').eq('game', 'memory').order('best_value', { ascending: false }).order('updated_at', { ascending: true }).limit(LIMIT),
      admin.from('scores').select('name, class_key, best_value, updated_at').eq('game', 'target').order('best_value', { ascending: false }).order('updated_at', { ascending: true }).limit(LIMIT),
    ]);

    const err = reaction.error || memory.error || target.error;
    if (err) return json(res, 500, { error: err.message });

    return json(res, 200, {
      ok: true,
      reaction: reaction.data || [],
      memory: memory.data || [],
      target: target.data || [],
    });
  } catch (e) {
    return json(res, 500, { error: e.message || 'Server error' });
  }
}
