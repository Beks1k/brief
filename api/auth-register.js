import { getSupabaseAdmin, getSupabaseAnon, json, readJson, getAdminEmails } from './_supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  try {
    const body = await readJson(req);
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const classKey = String(body.classKey || '').trim();
    const isTeacher = String(body.accountType || 'student').trim().toLowerCase() === 'teacher';

    if (!name || name.length < 2) return json(res, 400, { error: 'Введите имя (минимум 2 символа).' });
    if (!email || !email.includes('@')) return json(res, 400, { error: 'Введите корректный email.' });
    if (password.length < 6) return json(res, 400, { error: 'Пароль должен быть не короче 6 символов.' });
    if (!isTeacher && !classKey) return json(res, 400, { error: 'Выберите класс.' });

    const admin = getSupabaseAdmin();
    // Teacher accounts are created inactive and must be confirmed by an admin.
    const role = isTeacher ? 'teacher' : (getAdminEmails().includes(email) ? 'admin' : 'user');
    const status = isTeacher ? 'review' : 'active';
    const reviewReason = isTeacher ? 'Ожидает подтверждения администратором' : null;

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
      class_key: classKey || 'teacher',
      role,
      status,
      review_reason: reviewReason
    });

    if (profileError) {
      return json(res, 500, { error: 'Аккаунт создан, но профиль не сохранён: ' + profileError.message });
    }

    // Teachers cannot log in until an admin confirms the account.
    if (isTeacher) {
      return json(res, 200, {
        ok: true,
        token: null,
        user: { id: userId, email, name, class_key: classKey || 'teacher', role, status },
        message: 'Заявка учителя создана. Вход станет доступен после подтверждения администратором.'
      });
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
      refresh_token: sessionData.session.refresh_token || null,
      expires_at: sessionData.session.expires_at || null,
      user: { id: userId, email, name, class_key: classKey, role, status: 'active' }
    });
  } catch (e) {
    return json(res, 500, { error: e.message || 'Server error' });
  }
}
