import { json, readJson, requireAdmin } from './_supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
  try {
    const auth = await requireAdmin(req);
    if (auth.error) return json(res, auth.status || 401, { error: auth.error });
    const { admin } = auth;

    const body = await readJson(req);
    const action = String(body.action || '');

    if (action === 'ban_user' || action === 'unban_user' || action === 'clear_review') {
      const userId = String(body.userId || '');
      if (!userId) return json(res, 400, { error: 'Missing userId' });
      const status = action === 'ban_user' ? 'banned' : 'active';
      const patch = { status };
      if (action === 'ban_user') {
        const reason = String(body.reason || '').trim().slice(0, 500);
        if (!reason) return json(res, 400, { error: 'Укажите причину блокировки.' });
        patch.review_reason = reason;
      } else if (action === 'unban_user' || action === 'clear_review') {
        patch.review_reason = null;
      }
      const { error } = await admin.from('profiles').update(patch).eq('id', userId);
      if (error) return json(res, 500, { error: error.message });
      return json(res, 200, { ok: true });
    }

    if (action === 'approve_teacher') {
      const userId = String(body.userId || '');
      if (!userId) return json(res, 400, { error: 'Missing userId' });
      const { data, error } = await admin
        .from('profiles')
        .update({ status: 'active', review_reason: null })
        .eq('id', userId)
        .eq('role', 'teacher')
        .select('id')
        .maybeSingle();
      if (error) return json(res, 500, { error: error.message });
      if (!data) return json(res, 404, { error: 'Заявка учителя не найдена.' });
      return json(res, 200, { ok: true });
    }

    if (action === 'reset_password') {
      const userId = String(body.userId || '');
      const password = String(body.password || '');
      if (!userId || password.length < 6) return json(res, 400, { error: 'Нужен userId и пароль (мин. 6 символов).' });
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) return json(res, 500, { error: error.message });
      return json(res, 200, { ok: true });
    }

    if (action === 'set_maintenance') {
      const enabled = Boolean(body.enabled);
      const message = String(body.message || '').trim().slice(0, 300);
      const { error } = await admin.from('app_settings').upsert({
        key: 'maintenance',
        value: { enabled, message },
        updated_at: new Date().toISOString()
      });
      if (error) return json(res, 500, { error: error.message });
      return json(res, 200, { ok: true });
    }

    if (action === 'create_announcement') {
      const title = String(body.title || '').trim().slice(0, 120);
      const msg = String(body.body || '').trim().slice(0, 1000);
      if (!title || !msg) return json(res, 400, { error: 'Нужны заголовок и текст объявления.' });
      const { error } = await admin.from('announcements').insert({ title, body: msg });
      if (error) return json(res, 500, { error: error.message });
      return json(res, 200, { ok: true });
    }

    if (action === 'delete_announcement') {
      const id = Number(body.id);
      if (!Number.isFinite(id)) return json(res, 400, { error: 'Invalid id' });
      const { error } = await admin.from('announcements').delete().eq('id', id);
      if (error) return json(res, 500, { error: error.message });
      return json(res, 200, { ok: true });
    }

    return json(res, 400, { error: 'Unknown action' });
  } catch (e) {
    return json(res, 500, { error: e.message || 'Server error' });
  }
}
