import { json, readJson, getAuthedProfile, getSupabaseAdmin, getMaintenance } from './_supabase.js';

// One compact Vercel function for all chat traffic (GET reads + POST writes).
// Browser clients never write to Supabase directly: every message is validated
// and inserted here with the service role, then delivered by Supabase Realtime.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CLASS_RE = /^\d{1,2}[a-zа-я]{1,2}$/i;
const MAX_BODY = 1000;
const RATE_WINDOW_MS = 10_000;
const RATE_MAX = 20;
const rateBuckets = new Map();

function rateLimited(key) {
  const now = Date.now();
  if (rateBuckets.size > 1000) {
    for (const [bucketKey, bucket] of rateBuckets) {
      if (bucket.resetAt <= now) rateBuckets.delete(bucketKey);
    }
  }
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  bucket.count += 1;
  return bucket.count > RATE_MAX;
}

function activeUserError(auth) {
  if (auth.error) return auth;
  const p = auth.profile;
  if (p.status === 'banned') {
    return { error: 'banned', status: 403, reason: p.review_reason || 'Причина не указана.' };
  }
  if (p.role === 'teacher' && p.status === 'review') {
    return { error: 'pending', status: 403, message: 'Аккаунт учителя ожидает подтверждения администратором.' };
  }
  return null;
}

function canReadClass(profile, classKey) {
  return Boolean(classKey && (profile.role === 'teacher' || profile.role === 'admin' || profile.class_key === classKey));
}

function cleanBody(value) {
  const body = String(value || '').replace(/\s+/g, ' ').trim();
  if (!body || body.length > MAX_BODY) return null;
  return body;
}

function validClassKey(classKey) {
  const key = String(classKey || '').trim().toLowerCase();
  if (!CLASS_RE.test(key) || key.length > 4) return null;
  return key;
}

async function validRecipient(admin, currentUserId, recipientId) {
  const id = String(recipientId || '').trim();
  if (!UUID_RE.test(id) || id === currentUserId) return null;
  const { data } = await admin
    .from('profiles')
    .select('id, name, class_key, role, status')
    .eq('id', id)
    .maybeSingle();
  if (!data || data.status !== 'active') return null;
  return data;
}

function messageShape(row) {
  return {
    id: row.id,
    body: row.body,
    created_at: row.created_at,
    sender_id: row.sender_id,
    sender_name: row.sender_name || '',
  };
}

export default async function handler(req, res) {
  try {
    const auth = await getAuthedProfile(req);
    const blocked = activeUserError(auth);
    if (blocked) return json(res, blocked.status || 401, blocked);
    const { admin, user, profile } = auth;

    const maintenance = await getMaintenance(admin);
    if (maintenance.enabled && profile.role !== 'admin') {
      return json(res, 403, { error: 'maintenance', maintenance });
    }

    if (req.method === 'GET') {
      const resource = String(req.query?.resource || 'class');

      if (resource === 'config') {
        const url = process.env.SUPABASE_URL;
        const anonKey = process.env.SUPABASE_ANON_KEY;
        if (!url || !anonKey) return json(res, 500, { error: 'Realtime is not configured' });
        return json(res, 200, { ok: true, url, anonKey });
      }

      if (resource === 'peers') {
        const { data, error } = await admin
          .from('profiles')
          .select('id, name, class_key, role')
          .eq('status', 'active')
          .neq('id', user.id)
          .order('name', { ascending: true })
          .limit(200);
        if (error) return json(res, 500, { error: error.message });
        return json(res, 200, { ok: true, peers: data || [] });
      }

      if (resource === 'class') {
        const classKey = String(req.query?.classKey || '').trim().toLowerCase();
        if (!canReadClass(profile, classKey)) return json(res, 403, { error: 'Forbidden' });
        const before = Number(req.query?.before);
        let query = admin
          .from('class_messages')
          .select('id, body, created_at, sender_id, sender_name')
          .eq('class_key', classKey)
          .order('id', { ascending: false })
          .limit(50);
        if (Number.isFinite(before) && before > 0) query = query.lt('id', before);
        const { data, error } = await query;
        if (error) return json(res, 500, { error: error.message });
        return json(res, 200, { ok: true, messages: (data || []).reverse().map(messageShape) });
      }

      if (resource === 'dm') {
        const peerId = String(req.query?.with || '').trim();
        if (!UUID_RE.test(peerId) || peerId === user.id) return json(res, 400, { error: 'Invalid recipient' });
        const recipient = await validRecipient(admin, user.id, peerId);
        if (!recipient) return json(res, 404, { error: 'Пользователь не найден.' });
        const before = Number(req.query?.before);
        let query = admin
          .from('direct_messages')
          .select('id, body, created_at, sender_id, sender_name, recipient_id')
          .or(`and(sender_id.eq.${user.id},recipient_id.eq.${peerId}),and(sender_id.eq.${peerId},recipient_id.eq.${user.id})`)
          .order('id', { ascending: false })
          .limit(50);
        if (Number.isFinite(before) && before > 0) query = query.lt('id', before);
        const { data, error } = await query;
        if (error) return json(res, 500, { error: error.message });
        return json(res, 200, { ok: true, peer: recipient, messages: (data || []).reverse().map(messageShape) });
      }

      return json(res, 400, { error: 'Unknown resource' });
    }

    if (req.method === 'POST') {
      const body = await readJson(req);
      const action = String(body.action || '');
      const text = cleanBody(body.body);
      if (!text) return json(res, 400, { error: 'Введите сообщение (до 1000 символов).' });
      if (rateLimited(`${user.id}:${action}`)) {
        return json(res, 429, { error: 'Слишком много сообщений. Подождите немного.' });
      }

      let insert;
      if (action === 'class') {
        const classKey = validClassKey(body.classKey);
        if (!classKey || !canReadClass(profile, classKey)) return json(res, 403, { error: 'Forbidden' });
        insert = {
          class_key: classKey,
          sender_id: user.id,
          sender_name: profile.name || 'Ученик',
          body: text,
        };
        const { data, error } = await admin
          .from('class_messages')
          .insert(insert)
          .select('id, body, created_at, sender_id, sender_name')
          .single();
        if (error) return json(res, 500, { error: error.message });
        return json(res, 200, { ok: true, message: messageShape(data) });
      }

      if (action === 'dm') {
        const recipient = await validRecipient(admin, user.id, body.recipientId);
        if (!recipient) return json(res, 404, { error: 'Пользователь не найден.' });
        insert = {
          sender_id: user.id,
          sender_name: profile.name || 'Ученик',
          recipient_id: recipient.id,
          recipient_name: recipient.name || '',
          body: text,
        };
        const { data, error } = await admin
          .from('direct_messages')
          .insert(insert)
          .select('id, body, created_at, sender_id, sender_name, recipient_id')
          .single();
        if (error) return json(res, 500, { error: error.message });
        return json(res, 200, { ok: true, message: messageShape(data) });
      }

      return json(res, 400, { error: 'Unknown action' });
    }

    return json(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    return json(res, 500, { error: e.message || 'Server error' });
  }
}
