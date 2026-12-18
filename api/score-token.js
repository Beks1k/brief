import { json, readJson, getAuthedProfile, getMaintenance } from './_supabase.js';
import {
  GAMES,
  isValidScore,
  issueScoreToken,
  readScoreToken,
  ensureSigningSecret,
  MAX_TOKENS_PER_MINUTE,
} from './_score-guard.js';

// Issues a short-lived signed receipt for a score and records its nonce
// server-side. The client sends the receipt back with /api/scores, where it is
// consumed exactly once and its signed value becomes the saved score.
export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  try {
    try {
      ensureSigningSecret();
    } catch (e) {
      console.error('[score-token] signing secret unavailable:', e.message);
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
    const game = String(body.game || '').trim();
    const value = Number(body.value);
    const config = GAMES[game];
    if (!config) return json(res, 400, { error: 'Неизвестная игра.' });
    if (!isValidScore(value, config)) return json(res, 400, { error: 'Некорректный результат.' });

    // HMAC proves the receipt came from the server, not that the score was
    // earned. Rate-limiting issuance limits how many values a client can try.
    const since = new Date(Date.now() - 60_000).toISOString();
    const { count, error: countError } = await admin
      .from('score_tokens')
      .select('nonce', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .gte('created_at', since);
    if (countError) throw new Error(`Не удалось проверить лимит квитанций: ${countError.message}`);
    if (count >= MAX_TOKENS_PER_MINUTE) {
      return json(res, 429, { error: 'Слишком много попыток. Попробуйте позже.' });
    }

    const token = issueScoreToken(user.id, game, value);
    const receipt = readScoreToken(token);
    const { error: insertError } = await admin.from('score_tokens').insert({
      nonce: receipt.nonce,
      user_id: user.id,
      game,
      value,
      created_at: new Date(receipt.iat).toISOString(),
    });
    if (insertError) throw new Error(`Не удалось зарегистрировать квитанцию: ${insertError.message}`);

    return json(res, 200, { ok: true, token });
  } catch (e) {
    console.error('[score-token] unexpected error:', e && e.message ? e.message : e);
    return json(res, 500, { error: 'Внутренняя ошибка сервера.' });
  }
}
