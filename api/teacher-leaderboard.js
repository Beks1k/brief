import { json, requireTeacher } from './_supabase.js';
import {
  GAME_META,
  GAME_KEYS,
  achievementDefinitions,
  computeUserSummary,
  initials,
  isSuspiciousValue,
  normalizeScore,
} from './_teacher-data.js';

const TOP = 10;

function pointsFor(summary) {
  if (!summary) return 0;
  const scorePoints = GAME_KEYS.reduce((sum, game) => {
    const value = summary.best[game];
    return Number.isFinite(value) ? sum + normalizeScore(game, value) : sum;
  }, 0);
  return Math.round(scorePoints + summary.achievementsCount * 5);
}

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

    // Building every ranking from this explicit teacher id set is what keeps
    // student accounts out of the teacher leaderboard.
    const { data: profiles, error: profileError } = await admin
      .from('profiles')
      .select('id,name,class_key,role')
      .eq('role', 'teacher')
      .eq('status', 'active')
      .limit(500);
    if (profileError) return json(res, 500, { error: 'Не удалось загрузить учителей.' });

    const teacherProfiles = profiles || [];
    const teacherIds = teacherProfiles.map(profile => String(profile.id));
    const idSet = new Set(teacherIds);
    const profileById = new Map(teacherProfiles.map(profile => [String(profile.id), profile]));

    const perGame = {};
    for (const game of GAME_KEYS) perGame[game] = [];

    if (!teacherIds.length) {
      const perGameRank = Object.fromEntries(GAME_KEYS.map(game => [game, null]));
      return json(res, 200, {
        ok: true,
        games: perGame,
        overall: [],
        personal: {
          user_id: String(user.id),
          per_game_rank: perGameRank,
          overall_rank: null,
          points: 0,
          achievements: 0,
        },
        achievements: achievementDefinitions(),
      });
    }

    const { data: scoreRows, error: scoresError } = await admin
      .from('scores')
      .select('user_id,game,best_value,updated_at')
      .in('user_id', teacherIds)
      .limit(5000);
    if (scoresError) return json(res, 500, { error: 'Не удалось загрузить результаты.' });

    let historyRows = [];
    try {
      const result = await admin
        .from('game_history')
        .select('user_id,game,value,played_at')
        .in('user_id', teacherIds)
        .order('played_at', { ascending: false })
        .limit(20000);
      if (!result.error) historyRows = result.data || [];
      else console.warn('[teacher-leaderboard] game_history unavailable:', result.error.message);
    } catch (e) {
      console.warn('[teacher-leaderboard] game_history unavailable:', e && e.message ? e.message : e);
    }

    const cleanScores = (scoreRows || []).filter(row => !isSuspiciousValue(row.game, row.best_value));
    const scoresByUser = new Map(teacherIds.map(id => [id, []]));
    const historyByUser = new Map(teacherIds.map(id => [id, []]));
    for (const row of cleanScores) {
      const id = String(row.user_id);
      if (idSet.has(id)) scoresByUser.get(id).push(row);
    }
    for (const row of historyRows) {
      const id = String(row.user_id);
      if (idSet.has(id)) historyByUser.get(id).push(row);
    }

    const summaries = new Map(teacherIds.map(id => [
      id,
      computeUserSummary(scoresByUser.get(id), historyByUser.get(id)),
    ]));

    for (const game of GAME_KEYS) {
      // One row per teacher even if the scores table ever contains duplicates.
      const bestByUser = new Map();
      for (const row of cleanScores) {
        const id = String(row.user_id);
        if (row.game !== game || !idSet.has(id)) continue;
        const current = bestByUser.get(id);
        const value = Number(row.best_value);
        if (!current || (GAME_META[game].better === 'lower' ? value < Number(current.best_value) : value > Number(current.best_value))) {
          bestByUser.set(id, row);
        }
      }
      const ranked = Array.from(bestByUser.values()).sort((a, b) => {
        const difference = GAME_META[game].better === 'lower'
          ? Number(a.best_value) - Number(b.best_value)
          : Number(b.best_value) - Number(a.best_value);
        if (difference !== 0) return difference;
        return String(a.updated_at || '').localeCompare(String(b.updated_at || ''));
      });
      perGame[game] = ranked.slice(0, TOP).map(row => {
        const id = String(row.user_id);
        const profile = profileById.get(id);
        return {
          user_id: id,
          name: profile.name || '',
          initials: initials(profile.name),
          class_key: profile.class_key || '',
          best_value: row.best_value,
          achievements: summaries.get(id).achievementsCount,
        };
      });
    }

    const overall = teacherProfiles.map(profile => {
      const id = String(profile.id);
      const summary = summaries.get(id);
      return {
        user_id: id,
        name: profile.name || '',
        initials: initials(profile.name),
        achievements: summary.achievementsCount,
        points: pointsFor(summary),
        games_played: summary.totalGames,
      };
    }).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'ru')).slice(0, TOP);

    const selfId = String(user.id);
    const selfSummary = summaries.get(selfId);
    const perGameRank = Object.fromEntries(GAME_KEYS.map(game => {
      const index = perGame[game].findIndex(row => row.user_id === selfId);
      return [game, index >= 0 ? index + 1 : null];
    }));
    const overallIndex = overall.findIndex(row => row.user_id === selfId);
    const personal = {
      user_id: selfId,
      per_game_rank: perGameRank,
      overall_rank: overallIndex >= 0 ? overallIndex + 1 : null,
      points: pointsFor(selfSummary),
      achievements: selfSummary ? selfSummary.achievementsCount : 0,
    };
    const selfStats = selfSummary
      ? { scores: selfSummary.best, history: selfSummary.history, totalGames: selfSummary.totalGames }
      : {};

    return json(res, 200, {
      ok: true,
      games: perGame,
      overall,
      personal,
      achievements: achievementDefinitions(selfStats),
    });
  } catch (e) {
    return json(res, 500, { error: 'Внутренняя ошибка сервера.' });
  }
}
