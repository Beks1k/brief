// Pure helpers shared by teacher-only endpoints. No database or request access
// lives here so scores, rankings and achievements stay deterministic and easy
// to test independently of Supabase.

export const GAME_META = {
  reaction: { label: 'Реакция', better: 'lower', min: 80, max: 5000, unit: 'мс' },
  memory: { label: 'Память', better: 'higher', min: 1, max: 12, unit: 'уровень' },
  target: { label: 'Цель', better: 'higher', min: 1, max: 400, unit: 'очки' },
  number_logic: { label: 'Числовая логика', better: 'higher', min: 0, max: 150, unit: 'очки' },
  math_rush: { label: 'Математический спринт', better: 'higher', min: 0, max: 2000, unit: 'очки' },
  word_scramble: { label: 'Анаграммы', better: 'higher', min: 0, max: 150, unit: 'очки' },
  pattern_finder: { label: 'Поиск закономерностей', better: 'higher', min: 0, max: 150, unit: 'очки' },
};

// Iteration order for leaderboards and statistics is fixed, never based on
// object insertion order coming from a database response.
export const GAME_KEYS = Object.keys(GAME_META);

// Values beyond these limits are impossible in a real game session. They are
// rejected by the score guard and excluded from teacher analytics.
export const SUSPICIOUS_THRESHOLDS = {
  reaction: { limit: 120, direction: 'below', label: 'быстрее 120 мс' },
  memory: { limit: 10, direction: 'above', label: 'уровень выше 10' },
  target: { limit: 220, direction: 'above', label: 'счёт выше 220' },
};

export function isSuspiciousValue(game, value) {
  const rule = SUSPICIOUS_THRESHOLDS[game];
  if (!rule) return false;
  const number = Number(value);
  if (!Number.isFinite(number)) return false;
  return rule.direction === 'below' ? number < rule.limit : number > rule.limit;
}

/** Return a 0..100 score where a higher number is always better. */
export function normalizeScore(game, value) {
  const meta = GAME_META[game];
  if (!meta) return 0;
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;

  if (meta.better === 'lower') {
    // Reaction: 120 ms is the best plausible result, 5000 ms the worst.
    const clamped = Math.min(Math.max(number, 120), 5000);
    return Math.round(((5000 - clamped) / (5000 - 120)) * 100);
  }
  if (meta.max <= meta.min) return 0;
  const clamped = Math.min(Math.max(number, meta.min), meta.max);
  return Math.round(((clamped - meta.min) / (meta.max - meta.min)) * 100);
}

function rowsFrom(value) {
  if (Array.isArray(value)) return value.filter(row => row && typeof row === 'object');
  if (value && typeof value === 'object') {
    return Object.values(value).filter(row => row && typeof row === 'object');
  }
  return [];
}

function dayOf(value) {
  return String(value || '').slice(0, 10);
}

/** Cyrillic-safe initials: first character of the first two name parts. */
export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map(part => Array.from(part)[0].toUpperCase()).join('');
}

/**
 * Achievement catalogue. `stats` accepts history rows (game, value,
 * played_at) and either an array of score rows or a game -> best_value map.
 * Titles/descriptions are fixed in Russian so clients can display them as-is.
 */
export function achievementDefinitions(stats = {}) {
  const history = rowsFrom(stats.history);
  const scoreRows = rowsFrom(stats.scores);
  const scoreMap = stats.scores && typeof stats.scores === 'object' && !Array.isArray(stats.scores)
    ? stats.scores
    : {};

  const playedGames = new Set();
  for (const row of history) if (row.game) playedGames.add(String(row.game));
  for (const row of scoreRows) if (row.game) playedGames.add(String(row.game));
  for (const game of Object.keys(scoreMap)) if (GAME_META[game]) playedGames.add(game);

  const totalGames = Number.isFinite(Number(stats.totalGames))
    ? Number(stats.totalGames)
    : (history.length || scoreRows.length || Object.keys(scoreMap).length);

  const days = new Set();
  for (const row of history) {
    const day = dayOf(row.played_at || row.updated_at);
    if (day) days.add(day);
  }
  if (!days.size) {
    for (const row of scoreRows) {
      const day = dayOf(row.updated_at);
      if (day) days.add(day);
    }
    for (const row of Object.values(scoreMap)) {
      if (row && typeof row === 'object') {
        const day = dayOf(row.updated_at);
        if (day) days.add(day);
      }
    }
  }

  const candidates = scoreRows.map(row => [row.game, Number(row.best_value ?? row.value)]);
  for (const [game, raw] of Object.entries(scoreMap)) {
    const value = raw && typeof raw === 'object' ? Number(raw.best_value ?? raw.value) : Number(raw);
    candidates.push([game, value]);
  }
  const personalBest = candidates.some(([game, value]) => {
    const meta = GAME_META[game];
    return meta && Number.isFinite(value) && value >= meta.max * 0.9;
  });

  return [
    {
      id: 'first_game',
      title: 'Первая игра',
      description: 'Сыграть хотя бы в одну игру.',
      unlocked: totalGames >= 1,
    },
    {
      id: 'ten_games',
      title: 'Десять игр',
      description: 'Сыграть не менее 10 игр.',
      unlocked: totalGames >= 10,
    },
    {
      id: 'twentyfive_games',
      title: 'Двадцать пять игр',
      description: 'Сыграть не менее 25 игр.',
      unlocked: totalGames >= 25,
    },
    {
      id: 'four_games',
      title: 'Универсал',
      description: 'Попробовать все 7 игр.',
      unlocked: GAME_KEYS.every(game => playedGames.has(game)),
    },
    {
      id: 'personal_best',
      title: 'Личный рекорд',
      description: 'Достичь результата не ниже 90% от максимума в любой игре.',
      unlocked: personalBest,
    },
    {
      id: 'seven_day_streak',
      title: 'Неделя игр',
      description: 'Играть в игры в 7 разные дни.',
      unlocked: days.size >= 7,
    },
  ];
}

/** Count of unlocked achievements, used by the teacher leaderboard. */
export function achievementsCount(stats = {}) {
  return achievementDefinitions(stats).filter(item => item.unlocked).length;
}

function isBetter(game, candidate, current) {
  const meta = GAME_META[game];
  return meta && meta.better === 'lower' ? candidate < current : candidate > current;
}

/** Last 14 UTC calendar days, oldest first. */
export function buildProgress(history, today = new Date()) {
  const valuesByDay = new Map();
  for (const row of history) {
    const day = dayOf(row.played_at);
    if (!day) continue;
    if (!valuesByDay.has(day)) valuesByDay.set(day, []);
    valuesByDay.get(day).push(Number(row.value));
  }

  const result = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const date = new Date(Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() - offset,
    )).toISOString().slice(0, 10);
    const values = valuesByDay.get(date) || [];
    result.push({
      date,
      games: values.length,
      average: values.length
        ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
        : 0,
    });
  }
  return result;
}

/**
 * Turn raw `scores` and `game_history` rows into everything the personal
 * statistics page and the teacher leaderboard need. Game history is
 * authoritative for "how many games were played"; scores hold the best value.
 */
export function computeUserSummary(scores = [], history = []) {
  // Values beyond the plausible thresholds are never included in analytics,
  // even if an older database row predates the score guard.
  const scoreRows = rowsFrom(scores)
    .filter(row => !isSuspiciousValue(row.game, row.best_value ?? row.value));
  const historyRows = rowsFrom(history)
    .map(row => ({
      game: String(row.game || ''),
      value: Number(row.value),
      played_at: row.played_at || row.updated_at || '',
    }))
    .filter(row => row.game && Number.isFinite(row.value) && !isSuspiciousValue(row.game, row.value))
    .sort((a, b) => String(b.played_at).localeCompare(String(a.played_at)));

  const best = {};
  for (const row of scoreRows) {
    const game = String(row.game || '');
    const value = Number(row.best_value ?? row.value);
    if (!game || !Number.isFinite(value)) continue;
    if (!Number.isFinite(best[game]) || isBetter(game, value, best[game])) best[game] = value;
  }

  const gamesWithValues = new Set([...Object.keys(best), ...historyRows.map(row => row.game)]);
  const average = {};
  for (const game of gamesWithValues) {
    const values = historyRows.filter(row => row.game === game).map(row => row.value);
    average[game] = values.length
      ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
      : Math.round(Number(best[game]) || 0);
  }

  const totalGames = historyRows.length || scoreRows.length;
  const progress = buildProgress(historyRows);
  const stats = { scores: best, history: historyRows, totalGames, progress };
  const achievements = achievementDefinitions(stats);

  const counts = new Map();
  for (const row of historyRows) counts.set(row.game, (counts.get(row.game) || 0) + 1);
  let favoriteGame = null;
  let favoriteCount = 0;
  for (const [game, count] of counts) {
    if (count > favoriteCount ||
      (count === favoriteCount && favoriteCount > 0 && Number(best[game] || 0) > Number(best[favoriteGame] || 0))) {
      favoriteGame = game;
      favoriteCount = count;
    }
  }

  return {
    scores: best,
    history: historyRows,
    totalGames,
    best,
    average,
    progress,
    favoriteGame,
    achievements,
    achievementsCount: achievements.filter(item => item.unlocked).length,
  };
}
