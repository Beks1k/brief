import { json, readJson, getAuthedProfile, getMaintenance } from './_supabase.js';
import { GAMES, isValidScore, issueScoreToken } from './_score-guard.js';

// Issues a short-lived signed receipt for a score. The client sends the receipt
// back with /api/scores; the server then uses the signed value as the real score.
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
    if (!isValidScore(value, config)) return json(res, 400, { error: 'Некорректный результат.' });

    return json(res, 200, { ok: true, token: issueScoreToken(user.id, game, value) });
  } catch (e) {
    console.error('[score-token] unexpected error:', e && e.message ? e.message : e);
    return json(res, 500, { error: 'Внутренняя ошибка сервера.' });
  }
}
