import { json, readJson, requireTeacher } from './_supabase.js';

const COLUMNS = 'id,title,description,kind,items,created_at,updated_at';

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

function normalizeKind(value, fallback = 'vocabulary') {
  const kind = String(value ?? fallback).trim().toLowerCase() || fallback;
  return kind === 'vocabulary' || kind === 'quiz' ? kind : null;
}

function normalizeItems(raw, kind) {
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
    if (!question || options.length < 2 || options.length > 6 || options.some(option => !option)) {
      return { error: 'Для теста нужны вопрос и от 2 до 6 вариантов ответа.' };
    }
    if (Number.isInteger(item.answer)) {
      if (item.answer < 0 || item.answer >= options.length) {
        return { error: 'Неверный номер правильного ответа.' };
      }
      items.push({ question, options, answer: item.answer });
      continue;
    }
    if (typeof item.answer === 'string') {
      const answer = item.answer.trim().slice(0, 200);
      const index = options.indexOf(answer);
      if (index < 0) return { error: 'Правильный ответ должен совпадать с вариантом.' };
      items.push({ question, options, answer: options[index] });
      continue;
    }
    return { error: 'Укажите правильный ответ.' };
  }
  return { items };
}

function normalizeTitle(value) {
  const title = String(value ?? '').trim().slice(0, 200);
  return title || 'Без названия';
}

function normalizeDescription(value) {
  return String(value ?? '').trim().slice(0, 500);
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
        .from('teacher_sets')
        .select(COLUMNS)
        .eq('user_id', user.id)
        .order('updated_at', { ascending: false })
        .limit(200);
      if (error) return json(res, 500, { error: 'Не удалось загрузить наборы.' });
      return json(res, 200, { ok: true, sets: data || [] });
    }

    if (method === 'POST') {
      const kind = normalizeKind(body.kind);
      if (!kind) return json(res, 400, { error: 'Неизвестный тип набора.' });
      const { items, error: itemsError } = normalizeItems(body.items, kind);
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
        .select(COLUMNS)
        .maybeSingle();
      if (error || !data) return json(res, 500, { error: 'Не удалось сохранить набор.' });
      return json(res, 200, { ok: true, set: data });
    }

    if (method === 'PATCH') {
      const id = String(body.id || '').trim();
      if (!id) return json(res, 400, { error: 'Не указан набор.' });

      const { data: existing, error: readError } = await admin
        .from('teacher_sets')
        .select(COLUMNS)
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
        const { items, error: itemsError } = normalizeItems(body.items, kind);
        if (itemsError) return json(res, 400, { error: itemsError });
        patch.items = items;
      }

      const { data, error } = await admin
        .from('teacher_sets')
        .update(patch)
        .eq('id', id)
        .eq('user_id', user.id)
        .select(COLUMNS)
        .maybeSingle();
      if (error) return json(res, 500, { error: 'Не удалось обновить набор.' });
      if (!data) return json(res, 404, { error: 'Набор не найден.' });
      return json(res, 200, { ok: true, set: data });
    }

    if (method === 'DELETE') {
      const id = String(body.id || '').trim();
      if (!id) return json(res, 400, { error: 'Не указан набор.' });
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
  } catch (e) {
    return json(res, 500, { error: 'Внутренняя ошибка сервера.' });
  }
}
