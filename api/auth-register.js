import { getSupabaseAdmin, getSupabaseAnon, json, readJson, getAdminEmails } from './_supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  try {
    const body = await readJson(req);
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const classKey = String(body.classKey || '').trim();

    if (!name || name.length < 2) return json(res, 400, { error: 'Введите имя (минимум 2 символа).' });
    if (!email || !email.includes('@')) return json(res, 400, { error: 'Введите корректный email.' });
    if (password.length < 6) return json(res, 400, { error: 'Пароль должен быть не короче 6 символов.' });
    if (!classKey) return json(res, 400, { error: 'Выберите класс.' });

    const admin = getSupabaseAdmin();
    const role = getAdminEmails().includes(email) ? 'admin' : 'user';

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name, class_key: classKey }
    });

    if (createError) {
      const msg = createError.message || 'Не удалось создать аккаунт.';
      if (msg.toLowerCase().includes('already') || msg.toLowerCase().includes('registered')) {
        return json(res, 400, { error: 'Этот email уже зарегистрирован. Войдите.' });
      }
      return json(res, 400, { error: msg });
    }

    const userId = created.user?.id;
    if (!userId) return json(res, 500, { error: 'Не удалось создать пользователя.' });

    const { error: profileError } = await admin.from('profiles').upsert({
      id: userId,
      name,
      class_key: classKey,
      role,
      status: 'active',
      review_reason: null
    });

    if (profileError) {
      return json(res, 500, { error: 'Аккаунт создан, но профиль не сохранён: ' + profileError.message });
    }

    // Sign in to return an access token
    const anon = getSupabaseAnon();
    const { data: sessionData, error: signInError } = await anon.auth.signInWithPassword({ email, password });
    if (signInError || !sessionData?.session) {
      return json(res, 200, { ok: true, user: { id: userId, email, name, class_key: classKey, role, status: 'active' }, token: null, message: 'Аккаунт создан. Войдите.' });
    }

    return json(res, 200, {
      ok: true,
      token: sessionData.session.access_token,
      user: { id: userId, email, name, class_key: classKey, role, status: 'active' }
    });
  } catch (e) {
    return json(res, 500, { error: e.message || 'Server error' });
  }
}
