import { json, readJson, getAuthedProfile, getMaintenance } from './_supabase.js';
import {
  GAMES,
  ensureSigningSecret,
  evaluateReceipt,
  consumeReceipt,
  silentBan,
} from './_score-guard.js';

// History is telemetry for the teacher statistics page: never let a missing
// game_history table turn an otherwise saved score into an error response.
async function recordGameHistory(admin, userId, game, value) {
  try {
    const { error } = await admin.from('game_history').insert({
      user_id: userId,
      game,
      value,
      played_at: new Date().toISOString(),
    });
    if (error) console.warn('[scores] game_history insert failed:', error.message);
  } catch (e) {
    console.warn('[scores] game_history insert failed:', e && e.message ? e.message : e);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  try {
    try {
      ensureSigningSecret();
    } catch (e) {
      console.error('[scores] signing secret unavailable:', e.message);
      return json(res, 500, { error: 'Сервер не настроен для подписи результатов.' });
    }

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

    // Signature, user/game/value binding, range and suspicious-score checks all
    // live in the validation function. On any failure the account is banned
    // silently and the client still sees a normal-looking success response.
    const verdict = evaluateReceipt(body, user.id);
    if (!verdict.ok) {
      await silentBan(admin, user.id, verdict.reason);
      return json(res, 200, { ok: true, updated: false });
    }

    // The nonce is single-use: a replayed receipt is rejected even if its
    // signature is valid and it has not expired yet.
    const consumed = await consumeReceipt(admin, verdict, user.id);
    if (!consumed) {
      await silentBan(admin, user.id, 'Подозрительный результат: повторное использование квитанции');
      return json(res, 200, { ok: true, updated: false });
    }

    const { game, value } = verdict;
    const config = GAMES[game];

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
      // A valid play is still part of the teacher's game history even when it
      // does not beat the stored personal best.
      await recordGameHistory(admin, user.id, game, value);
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

    const { error } = existing
      ? await admin.from('scores').update(payload).eq('id', existing.id)
      : await admin.from('scores').insert(payload);

    if (error) {
      console.error('[scores] database error:', error.message);
      return json(res, 500, { error: 'Не удалось сохранить результат.' });
    }
    await recordGameHistory(admin, user.id, game, value);
    return json(res, 200, { ok: true, updated: true, best_value: value });
  } catch (e) {
    // Always answer with our own JSON shape, never let the runtime emit the
    // generic Vercel 500 envelope.
    console.error('[scores] unexpected error:', e && e.message ? e.message : e);
    return json(res, 500, { error: 'Внутренняя ошибка сервера.' });
  }
}
