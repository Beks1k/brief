import { json, readJson, requireTeacher } from './_supabase.js';

const COLUMNS = 'id,title,body,created_at,updated_at';

// Browsers running older frontends may only be able to send POST. Accept an
// explicit action override there without weakening the ownership checks.
function effectiveMethod(req, body) {
  if (req.method !== 'POST') return req.method;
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
  const title = String(value ?? '').trim().slice(0, 200);
  return title || 'Без названия';
}

function normalizeBody(value) {
  return String(value ?? '').trim().slice(0, 20000);
}

export default async function handler(req, res) {
  try {
    const auth = await requireTeacher(req);
    if (auth.error) return json(res, auth.status || 403, {
      error: auth.error,
      ...(auth.reason ? { reason: auth.reason } : {}),
      ...(auth.message ? { message: auth.message } : {}),
      ...(auth.maintenance ? { maintenance: auth.maintenance } : {}),
    });
    const { admin, user } = auth;
    const body = req.method === 'GET' ? {} : await readJson(req);
    const method = effectiveMethod(req, body);

    if (method === 'GET') {
      const { data, error } = await admin
        .from('teacher_notes')
        .select(COLUMNS)
        .eq('user_id', user.id)
        .order('updated_at', { ascending: false })
        .limit(200);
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
        .select(COLUMNS)
        .maybeSingle();
      if (error || !data) return json(res, 500, { error: 'Не удалось сохранить заметку.' });
      return json(res, 200, { ok: true, note: data });
    }

    if (method === 'PATCH') {
      const id = String(body.id || '').trim();
      if (!id) return json(res, 400, { error: 'Не указана заметка.' });

      const { data: existing, error: readError } = await admin
        .from('teacher_notes')
        .select(COLUMNS)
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
        .select(COLUMNS)
        .maybeSingle();
      if (error) return json(res, 500, { error: 'Не удалось обновить заметку.' });
      if (!data) return json(res, 404, { error: 'Заметка не найдена.' });
      return json(res, 200, { ok: true, note: data });
    }

    if (method === 'DELETE') {
      const id = String(body.id || '').trim();
      if (!id) return json(res, 400, { error: 'Не указана заметка.' });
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
  } catch (e) {
    return json(res, 500, { error: 'Внутренняя ошибка сервера.' });
  }
}
