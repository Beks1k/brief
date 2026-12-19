import { json, requireTeacher } from './_supabase.js';
import { GAME_META, computeUserSummary } from './_teacher-data.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });

  try {
    const auth = await requireTeacher(req);
    if (auth.error) return json(res, auth.status || 403, {
      error: auth.error,
      ...(auth.reason ? { reason: auth.reason } : {}),
      ...(auth.message ? { message: auth.message } : {}),
      ...(auth.maintenance ? { maintenance: auth.maintenance } : {}),
    });
    const { admin, user } = auth;

    const { data: scores, error: scoresError } = await admin
      .from('scores')
      .select('game,best_value,updated_at')
      .eq('user_id', user.id)
      .limit(500);
    if (scoresError) return json(res, 500, { error: 'Не удалось загрузить результаты.' });

    // game_history is optional: the app must keep working if the table was not
    // deployed yet. Scores remain authoritative for personal bests.
    let history = [];
    try {
      const result = await admin
        .from('game_history')
        .select('game,value,played_at')
        .eq('user_id', user.id)
        .order('played_at', { ascending: false })
        .limit(1000);
      if (!result.error) history = result.data || [];
      else console.warn('[teacher-stats] game_history unavailable:', result.error.message);
    } catch (e) {
      console.warn('[teacher-stats] game_history unavailable:', e && e.message ? e.message : e);
    }

    const summary = computeUserSummary(scores || [], history);
    const labelledHistory = summary.history.slice(0, 50).map(row => ({
      game: row.game,
      value: row.value,
      played_at: row.played_at,
      label: GAME_META[row.game]?.label || row.game,
    }));

    return json(res, 200, {
      ok: true,
      totalGames: summary.totalGames,
      best: summary.best,
      average: summary.average,
      history: labelledHistory,
      achievements: summary.achievements,
      progress: summary.progress,
      favoriteGame: summary.favoriteGame,
    });
  } catch (e) {
    return json(res, 500, { error: 'Внутренняя ошибка сервера.' });
  }
}
