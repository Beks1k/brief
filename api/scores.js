import { json, readJson, getAuthedProfile, getMaintenance } from './_supabase.js';

const GAMES = {
  reaction: { better: 'lower', min: 80, max: 5000 }, // ms
  memory: { better: 'higher', min: 1, max: 12 },      // level
  target: { better: 'higher', min: 1, max: 400 },     // score
  number_logic: { better: 'higher', min: 0, max: 150 },   // points, 15 questions
  math_rush: { better: 'higher', min: 0, max: 2000 },    // points, 60 seconds
  word_scramble: { better: 'higher', min: 0, max: 150 },  // points, 10 words
  pattern_finder: { better: 'higher', min: 0, max: 150 }, // points, 15 questions
};

function isSuspicious(game, value) {
  if (game === 'reaction') return value < 120; // unrealistically fast
  if (game === 'memory') return value > 10;
  if (game === 'target') return value > 220;
  return false;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  try {
    const auth = await getAuthedProfile(req);
    if (auth.error) return json(res, auth.status || 401, { error: 'Нужно войти в аккаунт.' });
    const { admin, user, profile } = auth;

    const maintenance = await getMaintenance(admin);
    if (maintenance.enabled && profile.role !== 'admin') {
      return json(res, 403, { error: 'maintenance', maintenance });
    }
    if (profile.status === 'banned') {
      return json(res, 403, {
        error: 'banned',
        reason: profile.review_reason || 'Причина не указана. Обратитесь к администратору.'
      });
    }

    const body = await readJson(req);
    const game = String(body.game || '').trim();
    const value = Number(body.value);
    const config = GAMES[game];
    if (!config) return json(res, 400, { error: 'Неизвестная игра.' });
    if (!Number.isFinite(value) || value < config.min || value > config.max) {
      return json(res, 400, { error: 'Некорректный результат.' });
    }

    const suspicious = isSuspicious(game, value);
    if (suspicious) {
      // Silent moderation: ban and send to review queue for admin (no client signal).
      await admin.from('profiles').update({
        status: 'banned',
        review_reason: `Подозрительный результат: ${game} = ${value}`
      }).eq('id', user.id);

      // Return generic success-shaped response so the client does not reveal moderation.
      return json(res, 200, { ok: true, updated: false });
    }

    const { data: existing } = await admin
      .from('scores')
      .select('id, best_value')
      .eq('user_id', user.id)
      .eq('game', game)
      .maybeSingle();

    let shouldUpdate = false;
    if (!existing) {
      shouldUpdate = true;
    } else if (config.better === 'lower') {
      shouldUpdate = value < Number(existing.best_value);
    } else {
      shouldUpdate = value > Number(existing.best_value);
    }

    if (!shouldUpdate) {
      return json(res, 200, { ok: true, updated: false, best_value: existing.best_value });
    }

    const payload = {
      user_id: user.id,
      name: profile.name || user.user_metadata?.name || 'Ученик',
      class_key: profile.class_key || user.user_metadata?.class_key || '',
      game,
      best_value: value,
      updated_at: new Date().toISOString(),
    };

    let error;
    if (existing) {
      ({ error } = await admin.from('scores').update(payload).eq('id', existing.id));
    } else {
      ({ error } = await admin.from('scores').insert(payload));
    }

    if (error) return json(res, 500, { error: error.message });
    return json(res, 200, { ok: true, updated: true, best_value: value });
  } catch (e) {
    return json(res, 500, { error: e.message || 'Server error' });
  }
}
