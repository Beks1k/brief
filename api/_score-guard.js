import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Score receipt lifetime. Long enough for a slow client, short enough to stop
// a captured receipt being reused much later.
export const TOKEN_TTL_MS = 5 * 60 * 1000;

export const GAMES = {
  reaction: { better: 'lower', min: 80, max: 5000 },        // ms
  memory: { better: 'higher', min: 1, max: 12 },           // level
  target: { better: 'higher', min: 1, max: 400 },          // score
  number_logic: { better: 'higher', min: 0, max: 150 },    // points, 15 questions
  math_rush: { better: 'higher', min: 0, max: 2000 },      // points, 60 seconds
  word_scramble: { better: 'higher', min: 0, max: 150 },   // points, 10 words
  pattern_finder: { better: 'higher', min: 0, max: 150 },  // points, 15 questions
};

function getSecret() {
  // SCORE_SIGNING_SECRET is optional: deriving from the service key keeps
  // existing deployments working without an extra Vercel environment variable.
  return String(process.env.SCORE_SIGNING_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '');
}

function encode(data) {
  return Buffer.from(data, 'utf8').toString('base64url');
}

function sign(data) {
  return createHmac('sha256', getSecret()).update(data).digest('base64url');
}

/**
 * Server-issued receipt for a score. The receipt — not the raw request field —
 * is the authoritative score when the client submits it back.
 */
export function issueScoreToken(userId, game, value) {
  const payload = {
    sub: String(userId),
    game,
    value,
    exp: Date.now() + TOKEN_TTL_MS,
    nonce: randomBytes(12).toString('hex'),
  };
  const data = encode(JSON.stringify(payload));
  return `${data}.${sign(data)}`;
}

/**
 * Verify a receipt with a constant-time signature comparison.
 * Returns the payload, or null for any invalid/expired/tampered token.
 */
export function readScoreToken(token) {
  if (typeof token !== 'string' || !token || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, signature] = parts;
  if (!data || !signature) return null;

  const expected = createHmac('sha256', getSecret()).update(data).digest();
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
  if (!Number.isFinite(payload.exp) || payload.exp < Date.now()) return null;
  return payload;
}

/**
 * Decide whether a submitted score is trustworthy. Pure so it can be tested
 * without a database; the caller performs the actual silent moderation.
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
  return { ok: true, game: receipt.game, value: receipt.value };
}

export function isValidScore(value, config) {
  return Number.isFinite(value) && value >= config.min && value <= config.max;
}

export function isSuspicious(game, value) {
  if (game === 'reaction') return value < 120; // unrealistically fast
  if (game === 'memory') return value > 10;
  if (game === 'target') return value > 220;
  return false;
}

/**
 * Moderation is intentionally silent: the client always receives a normal
 * success-shaped response, while the account is moved to review/banned.
 */
export async function silentBan(admin, userId, reason) {
  const text = String(reason || 'Подозрительная активность').slice(0, 500);
  try {
    const { error } = await admin.from('profiles').update({
      status: 'banned',
      review_reason: text,
    }).eq('id', userId);
    if (error) console.warn('[silent-ban] could not update profile:', error.message);
  } catch (e) {
    console.warn('[silent-ban] profile update threw:', e && e.message ? e.message : e);
  }
}
