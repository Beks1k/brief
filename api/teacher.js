import { json, readJson, requireTeacher } from './_supabase.js';
import { isSuspicious as isSuspiciousValue, SUSPICIOUS_THRESHOLDS } from './_score-guard.js';

// This is the only teacher endpoint. `?resource=` (or body.resource) selects
// the operation; requireTeacher() authorizes every branch by the authenticated
// user id before any data is read or written.
export { isSuspiciousValue, SUSPICIOUS_THRESHOLDS };

export const GAME_META = {
  reaction: { label: 'Реакция', better: 'lower', min: 80, max: 5000, unit: 'мс' },
  memory: { label: 'Память', better: 'higher', min: 1, max: 12, unit: 'уровень' },
  target: { label: 'Цель', better: 'higher', min: 1, max: 400, unit: 'очки' },
  number_logic: { label: 'Числовая логика', better: 'higher', min: 0, max: 150, unit: 'очки' },
  math_rush: { label: 'Математический спринт', better: 'higher', min: 0, max: 2000, unit: 'очки' },
  word_scramble: { label: 'Анаграммы', better: 'higher', min: 0, max: 150, unit: 'очки' },
  pattern_finder: { label: 'Поиск закономерностей', better: 'higher', min: 0, max: 150, unit: 'очки' },
};

export const GAME_KEYS = Object.keys(GAME_META);

/** Return a 0..100 score where a higher number is always better. */
export function normalizeScore(game, value) {
  const meta = GAME_META[game];
  if (!meta) return 0;
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;

  if (meta.better === 'lower') {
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

export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map(part => Array.from(part)[0].toUpperCase()).join('');
}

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
    { id: 'first_game', title: 'Первая игра', description: 'Сыграть хотя бы в одну игру.', unlocked: totalGames >= 1 },
    { id: 'ten_games', title: 'Десять игр', description: 'Сыграть не менее 10 игр.', unlocked: totalGames >= 10 },
    { id: 'twentyfive_games', title: 'Двадцать пять игр', description: 'Сыграть не менее 25 игр.', unlocked: totalGames >= 25 },
    { id: 'four_games', title: 'Универсал', description: 'Попробовать все 7 игр.', unlocked: GAME_KEYS.every(game => playedGames.has(game)) },
    { id: 'personal_best', title: 'Личный рекорд', description: 'Достичь результата не ниже 90% от максимума в любой игре.', unlocked: personalBest },
    { id: 'seven_day_streak', title: 'Неделя игр', description: 'Играть в игры в 7 разные дни.', unlocked: days.size >= 7 },
  ];
}

export function achievementsCount(stats = {}) {
  return achievementDefinitions(stats).filter(item => item.unlocked).length;
}

function isBetter(game, candidate, current) {
  const meta = GAME_META[game];
  return meta && meta.better === 'lower' ? candidate < current : candidate > current;
}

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

export function computeUserSummary(scores = [], history = []) {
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

const NOTE_COLUMNS = 'id,title,body,created_at,updated_at';
const SET_COLUMNS = 'id,title,description,kind,items,created_at,updated_at';
const NOTES_LIMIT = 200;
const SETS_LIMIT = 200;
const LEADERBOARD_TOP = 10;

function sendAuthError(res, auth) {
  return json(res, auth.status || 403, {
    error: auth.error,
    ...(auth.reason ? { reason: auth.reason } : {}),
    ...(auth.message ? { message: auth.message } : {}),
    ...(auth.maintenance ? { maintenance: auth.maintenance } : {}),
  });
}

function resourceOf(req, body) {
  try {
    const fromQuery = new URL(String(req.url || ''), 'http://localhost').searchParams.get('resource');
    const raw = fromQuery || body.resource || '';
    return String(raw).trim().toLowerCase();
  } catch (e) {
    return String(body.resource || '').trim().toLowerCase();
  }
}

function effectiveMethod(req, body) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method !== 'POST') return method;
  const override = String(body.action || body.method || '').trim().toLowerCase();
  const aliases = {
    get: 'GET', list: 'GET', read: 'GET',
    create: 'POST', post: 'POST',
    update: 'PATCH', patch: 'PATCH', put: 'PATCH',
    delete: 'DELETE', remove: 'DELETE',
  };
  return aliases[override] || 'POST';
}

function normalizeTitle(value) {
  return String(value ?? '').trim().slice(0, 200) || 'Без названия';
}

function normalizeBody(value) {
  return String(value ?? '').trim().slice(0, 20000);
}

function normalizeDescription(value) {
  return String(value ?? '').trim().slice(0, 500);
}

function normalizeKind(value, fallback = 'vocabulary') {
  const kind = String(value ?? fallback).trim().toLowerCase() || fallback;
  return kind === 'vocabulary' || kind === 'quiz' ? kind : null;
}

function normalizeSetItems(raw, kind) {
  if (!Array.isArray(raw)) return { error: 'Элементы набора должны быть массивом.' };
  if (raw.length > 100) return { error: 'В наборе не более 100 элементов.' };

  const items = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: 'Некорректный элемент набора.' };
    }
    if (kind === 'vocabulary') {
      const term = String(item.term ?? '').trim().slice(0, 200);
      const definition = String(item.definition ?? '').trim().slice(0, 1000);
      if (!term || !definition) return { error: 'Для слова нужны термин и определение.' };
      items.push({ term, definition });
      continue;
    }

    const question = String(item.question ?? '').trim().slice(0, 500);
    const options = Array.isArray(item.options)
      ? item.options.map(option => String(option ?? '').trim().slice(0, 200))
      : [];
    if (!question || options.length < 2 || options.length > 8 || options.some(option => !option)) {
      return { error: 'Для теста нужны вопрос и от 2 до 8 вариантов ответа.' };
    }

    // Support multiple correct answers (answers: number[]) while staying
    // backward-compatible with legacy single-answer items (answer: number|string).
    let answers = [];
    if (Array.isArray(item.answers)) {
      answers = item.answers
        .map(v => Number(v))
        .filter(v => Number.isInteger(v) && v >= 0 && v < options.length);
      answers = Array.from(new Set(answers));
    } else if (Number.isInteger(item.answer)) {
      if (item.answer < 0 || item.answer >= options.length) {
        return { error: 'Неверный номер правильного ответа.' };
      }
      answers = [item.answer];
    } else if (typeof item.answer === 'string') {
      const answer = item.answer.trim().slice(0, 200);
      const index = options.indexOf(answer);
      if (index < 0) return { error: 'Правильный ответ должен совпадать с вариантом.' };
      answers = [index];
    }

    if (!answers.length) return { error: 'Укажите правильный ответ.' };
    const normalized = { question, options, answer: answers[0] };
    if (answers.length > 1 || Array.isArray(item.answers)) normalized.answers = answers;
    items.push(normalized);
  }
  return { items };
}

async function handleNotes(res, admin, user, method, body) {
  if (method === 'GET') {
    const { data, error } = await admin
      .from('teacher_notes')
      .select(NOTE_COLUMNS)
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false })
      .limit(NOTES_LIMIT);
    if (error) return json(res, 500, { error: 'Не удалось загрузить заметки.' });
    return json(res, 200, { ok: true, notes: data || [] });
  }

  if (method === 'POST') {
    const now = new Date().toISOString();
    const { data, error } = await admin
      .from('teacher_notes')
      .insert({
        user_id: user.id,
        title: normalizeTitle(body.title),
        body: normalizeBody(body.body),
        created_at: now,
        updated_at: now,
      })
      .select(NOTE_COLUMNS)
      .maybeSingle();
    if (error || !data) return json(res, 500, { error: 'Не удалось сохранить заметку.' });
    return json(res, 200, { ok: true, note: data });
  }

  const id = String(body.id || '').trim();
  if (!id) return json(res, 400, { error: 'Не указана заметка.' });

  if (method === 'PATCH') {
    const { data: existing, error: readError } = await admin
      .from('teacher_notes')
      .select(NOTE_COLUMNS)
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (readError) return json(res, 500, { error: 'Не удалось загрузить заметку.' });
    if (!existing) return json(res, 404, { error: 'Заметка не найдена.' });

    const patch = { updated_at: new Date().toISOString() };
    if (Object.prototype.hasOwnProperty.call(body, 'title')) patch.title = normalizeTitle(body.title);
    if (Object.prototype.hasOwnProperty.call(body, 'body')) patch.body = normalizeBody(body.body);
    const { data, error } = await admin
      .from('teacher_notes')
      .update(patch)
      .eq('id', id)
      .eq('user_id', user.id)
      .select(NOTE_COLUMNS)
      .maybeSingle();
    if (error) return json(res, 500, { error: 'Не удалось обновить заметку.' });
    if (!data) return json(res, 404, { error: 'Заметка не найдена.' });
    return json(res, 200, { ok: true, note: data });
  }

  if (method === 'DELETE') {
    const { data, error } = await admin
      .from('teacher_notes')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();
    if (error) return json(res, 500, { error: 'Не удалось удалить заметку.' });
    if (!data) return json(res, 404, { error: 'Заметка не найдена.' });
    return json(res, 200, { ok: true });
  }

  return json(res, 405, { error: 'Method not allowed' });
}

async function handleSets(res, admin, user, method, body) {
  if (method === 'GET') {
    const { data, error } = await admin
      .from('teacher_sets')
      .select(SET_COLUMNS)
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false })
      .limit(SETS_LIMIT);
    if (error) return json(res, 500, { error: 'Не удалось загрузить наборы.' });
    return json(res, 200, { ok: true, sets: data || [] });
  }

  if (method === 'POST') {
    const kind = normalizeKind(body.kind);
    if (!kind) return json(res, 400, { error: 'Неизвестный тип набора.' });
    const { items, error: itemsError } = normalizeSetItems(body.items, kind);
    if (itemsError) return json(res, 400, { error: itemsError });
    const now = new Date().toISOString();
    const { data, error } = await admin
      .from('teacher_sets')
      .insert({
        user_id: user.id,
        title: normalizeTitle(body.title),
        description: normalizeDescription(body.description),
        kind,
        items,
        created_at: now,
        updated_at: now,
      })
      .select(SET_COLUMNS)
      .maybeSingle();
    if (error || !data) return json(res, 500, { error: 'Не удалось сохранить набор.' });
    return json(res, 200, { ok: true, set: data });
  }

  const id = String(body.id || '').trim();
  if (!id) return json(res, 400, { error: 'Не указан набор.' });

  if (method === 'PATCH') {
    const { data: existing, error: readError } = await admin
      .from('teacher_sets')
      .select(SET_COLUMNS)
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (readError) return json(res, 500, { error: 'Не удалось загрузить набор.' });
    if (!existing) return json(res, 404, { error: 'Набор не найден.' });

    const patch = { updated_at: new Date().toISOString() };
    if (Object.prototype.hasOwnProperty.call(body, 'title')) patch.title = normalizeTitle(body.title);
    if (Object.prototype.hasOwnProperty.call(body, 'description')) {
      patch.description = normalizeDescription(body.description);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'kind')) {
      const kind = normalizeKind(body.kind);
      if (!kind) return json(res, 400, { error: 'Неизвестный тип набора.' });
      patch.kind = kind;
    }
    const kind = patch.kind || normalizeKind(existing.kind);
    if (!kind) return json(res, 400, { error: 'Неизвестный тип набора.' });
    if (Object.prototype.hasOwnProperty.call(body, 'items')) {
      const { items, error: itemsError } = normalizeSetItems(body.items, kind);
      if (itemsError) return json(res, 400, { error: itemsError });
      patch.items = items;
    }

    const { data, error } = await admin
      .from('teacher_sets')
      .update(patch)
      .eq('id', id)
      .eq('user_id', user.id)
      .select(SET_COLUMNS)
      .maybeSingle();
    if (error) return json(res, 500, { error: 'Не удалось обновить набор.' });
    if (!data) return json(res, 404, { error: 'Набор не найден.' });
    return json(res, 200, { ok: true, set: data });
  }

  if (method === 'DELETE') {
    const { data, error } = await admin
      .from('teacher_sets')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();
    if (error) return json(res, 500, { error: 'Не удалось удалить набор.' });
    if (!data) return json(res, 404, { error: 'Набор не найден.' });
    return json(res, 200, { ok: true });
  }

  return json(res, 405, { error: 'Method not allowed' });
}

async function handleStats(req, res, admin, user) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });

  const { data: scores, error: scoresError } = await admin
    .from('scores')
    .select('game,best_value,updated_at')
    .eq('user_id', user.id)
    .limit(500);
  if (scoresError) return json(res, 500, { error: 'Не удалось загрузить результаты.' });

  let history = [];
  try {
    const result = await admin
      .from('game_history')
      .select('game,value,played_at')
      .eq('user_id', user.id)
      .order('played_at', { ascending: false })
      .limit(1000);
    if (!result.error) history = result.data || [];
    else console.warn('[teacher] game_history unavailable:', result.error.message);
  } catch (e) {
    console.warn('[teacher] game_history unavailable:', e && e.message ? e.message : e);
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
}

function pointsFor(summary) {
  if (!summary) return 0;
  const scorePoints = GAME_KEYS.reduce((sum, game) => {
    const value = summary.best[game];
    return Number.isFinite(value) ? sum + normalizeScore(game, value) : sum;
  }, 0);
  return Math.round(scorePoints + summary.achievementsCount * 5);
}

async function handleLeaderboard(req, res, admin, user) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });

  // Explicit active-teacher id set keeps student accounts out of this board.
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
  const emptyResult = () => ({
    ok: true,
    games: Object.fromEntries(GAME_KEYS.map(game => [game, []])),
    overall: [],
    personal: {
      user_id: String(user.id),
      per_game_rank: Object.fromEntries(GAME_KEYS.map(game => [game, null])),
      overall_rank: null,
      points: 0,
      achievements: 0,
    },
    achievements: achievementDefinitions(),
  });
  if (!teacherIds.length) return json(res, 200, emptyResult());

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
    else console.warn('[teacher] game_history unavailable:', result.error.message);
  } catch (e) {
    console.warn('[teacher] game_history unavailable:', e && e.message ? e.message : e);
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

  const games = {};
  for (const game of GAME_KEYS) {
    const bestByUser = new Map();
    for (const row of cleanScores) {
      const id = String(row.user_id);
      if (row.game !== game || !idSet.has(id)) continue;
      const current = bestByUser.get(id);
      const value = Number(row.best_value);
      if (!current || (GAME_META[game].better === 'lower'
        ? value < Number(current.best_value)
        : value > Number(current.best_value))) {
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
    games[game] = ranked.slice(0, LEADERBOARD_TOP).map(row => {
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
  }).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'ru')).slice(0, LEADERBOARD_TOP);

  const selfId = String(user.id);
  const selfSummary = summaries.get(selfId);
  const perGameRank = Object.fromEntries(GAME_KEYS.map(game => {
    const index = games[game].findIndex(row => row.user_id === selfId);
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
    games,
    overall,
    personal,
    achievements: achievementDefinitions(selfStats),
  });
}

export default async function handler(req, res) {
  try {
    const auth = await requireTeacher(req);
    if (auth.error) return sendAuthError(res, auth);
    const { admin, user } = auth;
    const method = String(req.method || 'GET').toUpperCase();
    const body = method === 'GET' || method === 'HEAD' ? {} : await readJson(req);
    const resource = resourceOf(req, body);

    if (resource === 'notes') return handleNotes(res, admin, user, effectiveMethod(req, body), body);
    if (resource === 'sets') return handleSets(res, admin, user, effectiveMethod(req, body), body);
    if (resource === 'stats') return handleStats(req, res, admin, user);
    if (resource === 'leaderboard') return handleLeaderboard(req, res, admin, user);
    return json(res, 400, { error: 'Неизвестный ресурс учителя.' });
  } catch (e) {
    return json(res, 500, { error: 'Внутренняя ошибка сервера.' });
  }
}
