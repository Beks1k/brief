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

    const GAMES = [
      { key: 'reaction', ascending: true },
      { key: 'memory', ascending: false },
      { key: 'target', ascending: false },
      { key: 'number_logic', ascending: false },
      { key: 'math_rush', ascending: false },
      { key: 'word_scramble', ascending: false },
      { key: 'pattern_finder', ascending: false },
    ];

    const { data: teacherProfiles, error: teacherError } = await admin
      .from('profiles')
      .select('id')
      .eq('role', 'teacher')
      .limit(1000);
    if (teacherError) return json(res, 500, { error: 'Не удалось загрузить профили.' });
    const teacherIds = new Set((teacherProfiles || []).map(profile => String(profile.id)));

    const results = await Promise.all(GAMES.map(config => admin
      .from('scores')
      .select('user_id, name, class_key, best_value, updated_at')
      .eq('game', config.key)
      .order('best_value', { ascending: config.ascending })
      .order('updated_at', { ascending: true })
      .limit(LIMIT)));

    const err = results.find(result => result.error);
    if (err) return json(res, 500, { error: err.error.message });

    const payload = { ok: true };
    results.forEach((result, index) => {
      payload[GAMES[index].key] = (result.data || [])
        .filter(row => !teacherIds.has(String(row.user_id)));
    });
    return json(res, 200, payload);
  } catch (e) {
    return json(res, 500, { error: e.message || 'Server error' });
  }
}
