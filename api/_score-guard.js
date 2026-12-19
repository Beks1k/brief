import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Single source of truth for impossible values; also exposed for tests.
export const SUSPICIOUS_THRESHOLDS = {
  reaction: { limit: 120, direction: 'below', label: 'быстрее 120 мс' },
  memory: { limit: 10, direction: 'above', label: 'уровень выше 10' },
  target: { limit: 220, direction: 'above', label: 'счёт выше 220' },
};

// Score receipt lifetime. Long enough for a slow client, short enough to stop
// a captured receipt being reused much later.
export const TOKEN_TTL_MS = 5 * 60 * 1000;

// Maximum receipts one user may request in a rolling minute. Stops a client
// from brute-forcing a lucky score by requesting receipts in a tight loop.
export const MAX_TOKENS_PER_MINUTE = 30;

export const GAMES = {
  reaction: { better: 'lower', min: 80, max: 5000 },        // ms
  memory: { better: 'higher', min: 1, max: 12 },           // level
  target: { better: 'higher', min: 1, max: 400 },          // score
  number_logic: { better: 'higher', min: 0, max: 150 },    // points, 15 questions
  math_rush: { better: 'higher', min: 0, max: 2000 },      // points, 60 seconds
  word_scramble: { better: 'higher', min: 0, max: 150 },   // points, 10 words
  pattern_finder: { better: 'higher', min: 0, max: 150 },  // points, 15 questions
};

/**
 * A receipt must never be signed with an empty/weak key. SCORE_SIGNING_SECRET
 * is preferred; the service-role key remains a compatible fallback because it
 * is already a high-entropy server-only secret.
 */
export function ensureSigningSecret() {
  const secret = String(process.env.SCORE_SIGNING_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (secret.length < 16) {
    throw new Error('SCORE_SIGNING_SECRET is missing or too short (minimum 16 characters)');
  }
  return secret;
}

function encode(data) {
  return Buffer.from(data, 'utf8').toString('base64url');
}

function sign(data) {
  return createHmac('sha256', ensureSigningSecret()).update(data).digest('base64url');
}

/**
 * Server-issued receipt for a score. The receipt — not the raw request field —
 * is the authoritative score when the client submits it back. The nonce is
 * also recorded server-side so the receipt can only be used once.
 */
export function issueScoreToken(userId, game, value) {
  const payload = {
    sub: String(userId),
    game,
    value,
    iat: Date.now(),
    exp: Date.now() + TOKEN_TTL_MS,
    nonce: randomBytes(24).toString('hex'),
  };
  const data = encode(JSON.stringify(payload));
  return `${data}.${sign(data)}`;
}

/**
 * Verify a receipt with a constant-time signature comparison.
 * Returns the payload, or null for any invalid/expired/malformed token.
 * Throws only when the server is misconfigured (no signing secret).
 */
export function readScoreToken(token) {
  if (typeof token !== 'string' || !token || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, signature] = parts;
  if (!data || !signature) return null;

  const expected = createHmac('sha256', ensureSigningSecret()).update(data).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch (e) {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch (e) {
    return null;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (typeof payload.sub !== 'string' || !payload.sub) return null;
  if (!GAMES[payload.game] || !Number.isFinite(payload.value)) return null;
  if (typeof payload.nonce !== 'string' || !/^[a-f0-9]{48}$/.test(payload.nonce)) return null;
  if (!Number.isFinite(payload.iat) || payload.iat > Date.now() + 5000) return null;
  if (!Number.isFinite(payload.exp) || payload.exp < Date.now()) return null;
  if (payload.exp - payload.iat !== TOKEN_TTL_MS) return null;
  return payload;
}

/**
 * Decide whether a submitted score is trustworthy. Pure so it can be tested
 * without a database; the caller performs the actual silent moderation.
 * Suspicious-score detection is part of this validation, not an afterthought.
 */
export function evaluateReceipt(body, userId) {
  const claimedGame = String(body && body.game || '').trim();
  const claimedValue = Number(body && body.value);
  const receipt = readScoreToken(body && body.token);

  if (
    !receipt ||
    receipt.sub !== String(userId) ||
    receipt.game !== claimedGame ||
    receipt.value !== claimedValue
  ) {
    return {
      ok: false,
      reason: `Подозрительный результат: несовпадение подписи (${claimedGame} = ${claimedValue})`,
    };
  }

  const config = GAMES[receipt.game];
  if (!config || !isValidScore(receipt.value, config)) {
    return {
      ok: false,
      reason: `Подозрительный результат: некорректное значение (${receipt.game} = ${receipt.value})`,
    };
  }

  if (isSuspicious(receipt.game, receipt.value)) {
    return {
      ok: false,
      reason: `Подозрительный результат: ${receipt.game} = ${receipt.value}`,
    };
  }

  return { ok: true, game: receipt.game, value: receipt.value, nonce: receipt.nonce };
}

export function isValidScore(value, config) {
  return Number.isFinite(value) && value >= config.min && value <= config.max;
}

export function isSuspicious(game, value) {
  const rule = SUSPICIOUS_THRESHOLDS[game];
  if (!rule) return false;
  const number = Number(value);
  if (!Number.isFinite(number)) return false;
  return rule.direction === 'below' ? number < rule.limit : number > rule.limit;
}

/**
 * Atomically mark a receipt as used. The UPDATE only matches an unconsumed row
 * belonging to the same user/game/value, so a replayed nonce matches no row.
 * Returns false on replay; throws on a database/configuration error.
 */
export async function consumeReceipt(admin, receipt, userId) {
  const now = new Date().toISOString();
  const { data, error } = await admin
    .from('score_tokens')
    .update({ consumed_at: now })
    .eq('nonce', receipt.nonce)
    .eq('user_id', String(userId))
    .eq('game', receipt.game)
    .eq('value', receipt.value)
    .is('consumed_at', null)
    .select('nonce')
    .maybeSingle();

  if (error) throw new Error(`Не удалось отметить квитанцию как использованную: ${error.message}`);
  return Boolean(data && data.nonce === receipt.nonce);
}

/**
 * Moderation is intentionally silent: the client always receives a normal
 * success-shaped response while the account is banned. The update is verified
 * by reading the persisted row back; a failed update throws instead of
 * pretending the ban succeeded.
 */
export async function silentBan(admin, userId, reason) {
  const text = String(reason || 'Подозрительная активность').slice(0, 500);
  const { data, error } = await admin
    .from('profiles')
    .update({ status: 'banned', review_reason: text })
    .eq('id', String(userId))
    .select('id, status, review_reason')
    .maybeSingle();

  if (error) throw new Error(`Не удалось заблокировать профиль: ${error.message}`);
  if (!data) throw new Error('Не удалось заблокировать профиль: строка не найдена');
  if (data.status !== 'banned' || data.review_reason !== text) {
    throw new Error('Не удалось заблокировать профиль: изменения не сохранены');
  }
  console.warn('[silent-ban] profile banned:', userId);
  return true;
}
