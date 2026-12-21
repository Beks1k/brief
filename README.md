# Brief (SL165)

Статический фронтенд (HTML/CSS/JS) + Vercel Serverless Functions (`/api`) для авторизации и таблицы лидеров.

## Что есть

- Расписание по параллелям/классам из `assets/schedule7.json` ... `assets/schedule11.json`
- Данные СОР/СОЧ из `assets/sor-soch.json`
- 7 мини-игр: реакция, последовательность, точный выбор, числовая логика, математический спринт, «Собери слово» и «Найди закономерность»
- Вход/регистрация (логин первым экраном), класс фиксируется при регистрации
- Таблица лидеров по каждой игре (Supabase); результаты новых игр: `number_logic`, `math_rush`, `word_scramble`, `pattern_finder`
- Админ-панель: пользователи/результаты, бан/разбан (с причиной), сброс пароля, объявления, режим обслуживания. Причина бана хранится в `profiles.review_reason` и показывается пользователю на экране блокировки вместе с причиной режима обслуживания.
- Анти-чит: подписанные квитанции на результаты + молчаливая блокировка при подмене `value`/`game` или невозможном результате (причина видна администратору)

## Локальный предпросмотр (только фронтенд)

Откройте `index.html` в браузере или запустите простой статический сервер:

```bash
npx serve .
```

Без настроенного Supabase страницы входа/лидеров будут показывать ошибку API — это нормально для локального превью.

## Настройка Vercel + Supabase

### 1) Создайте проект Supabase

В Supabase создайте проект и возьмите значения:

- `SUPABASE_URL` (Project URL)
- `SUPABASE_ANON_KEY` (anon/public key)
- `SUPABASE_SERVICE_ROLE_KEY` (service_role key, **только для сервера/Vercel**, не вставлять в фронтенд)

### 2) Создайте таблицы в Supabase SQL Editor

Выполните SQL:

```sql
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  class_key text not null,
  role text not null default 'user' check (role in ('user','admin','teacher')),
  status text not null default 'active' check (status in ('active','banned','review')),
  review_reason text,
  created_at timestamptz not null default now()
);

create table if not exists public.scores (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  class_key text not null,
  game text not null check (game in ('reaction', 'memory', 'target', 'number_logic', 'math_rush', 'word_scramble', 'pattern_finder')),
  best_value integer not null,
  updated_at timestamptz not null default now(),
  unique (user_id, game)
);

create index if not exists scores_game_value_idx on public.scores (game, best_value);

-- Одноразовые квитанции на результаты. ОБЯЗАТЕЛЬНО для /api/score-token и /api/scores:
create table if not exists public.score_tokens (
  nonce text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  game text not null,
  value integer not null,
  created_at timestamptz not null default now(),
  consumed_at timestamptz
);

create index if not exists score_tokens_user_created_idx on public.score_tokens (user_id, created_at);

-- История всех принятых попыток (включая те, что не улучшили рекорд).
create table if not exists public.game_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  game text not null check (game in ('reaction', 'memory', 'target', 'number_logic', 'math_rush', 'word_scramble', 'pattern_finder')),
  value integer not null,
  played_at timestamptz not null default now()
);

create index if not exists game_history_user_played_idx on public.game_history (user_id, played_at);

-- Приватные заметки учителя. Доступ по user_id проверяется и в API, и в RLS.
create table if not exists public.teacher_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Без названия',
  body text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists teacher_notes_user_updated_idx on public.teacher_notes (user_id, updated_at);

-- Приватные словари и вопросы учителя.
create table if not exists public.teacher_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Без названия',
  description text not null default '',
  kind text not null default 'vocabulary' check (kind in ('vocabulary', 'quiz')),
  items jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists teacher_sets_user_updated_idx on public.teacher_sets (user_id, updated_at);

-- Если таблица profiles уже была создана с ролью user/admin, обновите ограничение:
-- alter table public.profiles drop constraint if exists profiles_role_check;
-- alter table public.profiles add constraint profiles_role_check
--   check (role in ('user', 'admin', 'teacher'));

-- Если таблица scores уже была создана для трёх старых игр, обновите ограничение:
-- alter table public.scores drop constraint if exists scores_game_check;
-- alter table public.scores add constraint scores_game_check
--   check (game in ('reaction', 'memory', 'target', 'number_logic', 'math_rush', 'word_scramble', 'pattern_finder'));

create table if not exists public.announcements (
  id bigint generated always as identity primary key,
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.scores enable row level security;
alter table public.score_tokens enable row level security;
alter table public.game_history enable row level security;
alter table public.teacher_notes enable row level security;
alter table public.teacher_sets enable row level security;
alter table public.announcements enable row level security;
alter table public.app_settings enable row level security;

-- Заметки и наборы доступны только владельцу. API использует service_role и
-- дополнительно фильтрует каждую строку по user_id; политики защищают прямой доступ.
drop policy if exists teacher_notes_owner_select on public.teacher_notes;
create policy teacher_notes_owner_select on public.teacher_notes
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists teacher_notes_owner_insert on public.teacher_notes;
create policy teacher_notes_owner_insert on public.teacher_notes
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists teacher_notes_owner_update on public.teacher_notes;
create policy teacher_notes_owner_update on public.teacher_notes
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists teacher_notes_owner_delete on public.teacher_notes;
create policy teacher_notes_owner_delete on public.teacher_notes
  for delete to authenticated using (auth.uid() = user_id);

drop policy if exists teacher_sets_owner_select on public.teacher_sets;
create policy teacher_sets_owner_select on public.teacher_sets
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists teacher_sets_owner_insert on public.teacher_sets;
create policy teacher_sets_owner_insert on public.teacher_sets
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists teacher_sets_owner_update on public.teacher_sets;
create policy teacher_sets_owner_update on public.teacher_sets
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists teacher_sets_owner_delete on public.teacher_sets;
create policy teacher_sets_owner_delete on public.teacher_sets
  for delete to authenticated using (auth.uid() = user_id);
```

> Публичных политик для оценок, квитанций, истории, объявлений и настроек нет: чтение/запись идут через серверные функции `/api/*` с `SUPABASE_SERVICE_ROLE_KEY`. Для заметок и наборов политики владельца добавлены дополнительно; сервер всё равно фильтрует каждый запрос по `user_id`. Ниже добавлены только **read-only** политики, необходимые Realtime.

#### Realtime: чат класса, личные сообщения и живые события

Все записи остаются серверными: браузер отправляет `POST /api/chat`, сервер проверяет роль/статус/принадлежность и пишет через `service_role`. Supabase Realtime (WebSocket) только **доставляет уже записанные строки**. Браузер получает `SUPABASE_URL` и публичный `anon key` через `GET /api/chat?resource=config` и подключается с тем же access token, что и `/api/*`, поэтому RLS применяется к каждому событию. `service_role` в браузер не попадает.

Выполните дополнительный SQL:

```sql
-- Таблицы сообщений. Запись только через /api/chat (service_role).
create table if not exists public.class_messages (
  id bigint generated always as identity primary key,
  class_key text not null,
  sender_id uuid not null references auth.users(id) on delete cascade,
  sender_name text not null default '',
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists class_messages_class_id_idx on public.class_messages (class_key, id desc);

create table if not exists public.direct_messages (
  id bigint generated always as identity primary key,
  sender_id uuid not null references auth.users(id) on delete cascade,
  sender_name text not null default '',
  recipient_id uuid not null references auth.users(id) on delete cascade,
  recipient_name text not null default '',
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists direct_messages_pair_idx on public.direct_messages (sender_id, recipient_id, id desc);
create index if not exists direct_messages_reverse_pair_idx on public.direct_messages (recipient_id, sender_id, id desc);

alter table public.class_messages enable row level security;
alter table public.direct_messages enable row level security;

-- SECURITY DEFINER нужен, чтобы политики не зацикливались на RLS profiles.
create or replace function public.brief_is_admin()
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
revoke all on function public.brief_is_admin() from public;
grant execute on function public.brief_is_admin() to authenticated;

create or replace function public.brief_can_read_class(p_class_key text)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.status = 'active'
      and (p.role in ('teacher', 'admin') or p.class_key = p_class_key)
  );
$$;
revoke all on function public.brief_can_read_class(text) from public;
grant execute on function public.brief_can_read_class(text) to authenticated;

-- Своя строка профиля видна всегда (это и доставляет бан/разбан без перезагрузки).
drop policy if exists profiles_self_select on public.profiles;
create policy profiles_self_select on public.profiles
  for select to authenticated using (auth.uid() = id);
drop policy if exists profiles_admin_select on public.profiles;
create policy profiles_admin_select on public.profiles
  for select to authenticated using (public.brief_is_admin());

drop policy if exists announcements_authenticated_select on public.announcements;
create policy announcements_authenticated_select on public.announcements
  for select to authenticated using (true);
drop policy if exists app_settings_maintenance_select on public.app_settings;
create policy app_settings_maintenance_select on public.app_settings
  for select to authenticated using (key = 'maintenance');

drop policy if exists class_messages_select on public.class_messages;
create policy class_messages_select on public.class_messages
  for select to authenticated using (public.brief_can_read_class(class_key));
drop policy if exists direct_messages_select on public.direct_messages;
create policy direct_messages_select on public.direct_messages
  for select to authenticated using (auth.uid() = sender_id or auth.uid() = recipient_id);

grant select on public.profiles, public.announcements, public.app_settings,
  public.class_messages, public.direct_messages to authenticated;

-- Realtime доставляет только таблицы, добавленные в публикацию.
-- Блоки AND делают повторное выполнение SQL безопасным.
do $$
declare t text;
begin
  foreach t in array array['profiles','announcements','app_settings','class_messages','direct_messages'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
```

Поведение без перезагрузки:

- `/api/admin-action` остаётся единственным источником бана/разбана, режима обслуживания и объявлений. Realtime доставляет изменение таблицы, и клиент сразу показывает экран блокировки, обновляет баннер объявлений или снимает блокировку.
- `/api/chat` — единственная точка записи сообщений. Клиент добавляет сообщение в UI только после ответа сервера; Realtime-событие с тем же `id` дедуплицируется.
- Ограничения Supabase Free: 200 одновременных WebSocket-соединений, 100 сообщений/с, 100 channel joins/с, 256 КБ на payload, 100 каналов на соединение, 2 млн сообщений/мес. При превышении клиент отключается и переподключается; приложение продолжает работать через POST/GET.
- Браузер загружает Supabase JS с CDN (`esm.sh`). Если CDN недоступен, чат работает через POST + ручное обновление, живые события отключаются.
- In-memory rate limit в `/api/chat` работает в рамках одного инстанса Vercel; для жёсткого лимита между инстансами нужен общий store (например, таблица Supabase).

### 3) Настройки Auth в Supabase

- Включите Email provider (Authentication → Providers → Email).
- Для простого превью можно отключить подтверждение email (Confirm email = off).

### 4) Деплой на Vercel

1. Загрузите проект в GitHub (вы планируете закоммитить сами).
2. В Vercel: **Add New Project** → импортируйте репозиторий.
3. Framework Preset: **Other** (или оставьте автоопределение).
4. Build Command: **оставьте пустым** (сборки нет).
5. Output Directory: **оставьте пустым / корень проекта**.
6. В **Project Settings → Environment Variables** добавьте:

   - `SUPABASE_URL` = ваш Project URL
   - `SUPABASE_ANON_KEY` = ваш anon key
   - `SUPABASE_SERVICE_ROLE_KEY` = ваш service_role key
   - `ADMIN_EMAILS` = email(ы) админа через запятую (например `admin@school.kz`)
   - `SCORE_SIGNING_SECRET` = **необязательно**, длинная случайная строка для подписи результатов. Если не задана, используется `SUPABASE_SERVICE_ROLE_KEY`. При смене секрета все ещё неотправленные подписанные результаты станут недействительными.

7. Нажмите Deploy.

### 5) Как сделать админ-аккаунт

- Добавьте свой email в `ADMIN_EMAILS` в Vercel.
- Зарегистрируйтесь в приложении с этим же email.
- После входа откроется доступ к `#/admin` (ссылка появится в футере).

После деплоя:
- фронтенд будет доступен по URL проекта;
- API будет доступно по `/api/auth-register`, `/api/auth-login`, `/api/auth-refresh`, `/api/me`, `/api/announcements`, `/api/admin-users`, `/api/admin-action`, `/api/leaderboard`, `/api/score-token`, `/api/scores`, `/api/teacher`, `/api/chat`. Все учительские операции идут через `/api/teacher` с параметром `?resource=stats|leaderboard|notes|sets`; весь чат и все личные сообщения — через `/api/chat` с `?resource=config|peers|class|dm` и `POST { action: 'class'|'dm', ... }`. Роль и статус проверяются сервером по авторизованному `user_id`. Это укладывается в лимит Hobby (12 функций вместо 14).

### Долгоживущие сессии

- Вход и регистрация возвращают `access_token`, `refresh_token` и `expires_at`; клиент хранит их в `localStorage`.
- Перед запросом, когда access-токен истекает или почти истёк (меньше 2 минут), клиент вызывает `POST /api/auth-refresh` и повторяет запрос с новым токеном. Поэтому активная сессия не обрывается через час, а работает дольше 12 часов, пока refresh-токен валиден в Supabase.
- `POST /api/auth-refresh` принимает `{ refresh_token }`, заново проверяет профиль, бан, статус учителя и режим обслуживания, затем возвращает новую пару токенов. При блокировке аккаунта или включённом режиме обслуживания обновление запрещено.
- Если вкладка долго была в фоне, сессия обновляется при возврате (`visibilitychange`) и Realtime переподписывается с новым токеном.

### 6) Портал учителя

- Отдельный вход/регистрация: `#/teacher-auth`. Обычная регистрация остаётся на `#/auth`.
- Регистрация учителя создаёт профиль с `role='teacher'` и `status='review'`; вход закрыт до подтверждения.
- Администратор открывает `#/admin` и нажимает «Подтвердить учителя» у соответствующей заявки. После этого `status` становится `active`.
- Кабинет учителя: `#/teacher`. Доступны личная статистика, отдельный рейтинг, приватные тренировки, заметки, шесть инструментов и режим показа.
- Все данные учителя обслуживает одна функция `/api/teacher`: `?resource=stats`, `?resource=leaderboard`, `?resource=notes`, `?resource=sets`. Для заметок и наборов используются обычные `GET/POST/PATCH/DELETE` (либо `POST` с `action=get|update|delete` для старых клиентов). Каждый запрос проходит `requireTeacher()` — проверка `role` и `status` по профилю из авторизованного `user_id`.
- В «Личных тренировках» наборы создаются в интерактивном редакторе: строки слов или карточки вопросов, кнопки «Добавить вопрос» и «Добавить вариант» добавляют по одному элементу, чекбокс рядом с каждым вариантом отмечает правильный ответ. Можно отметить несколько правильных ответов; в тренировке они проверяются как набор. Старые наборы с форматом `вопрос | А,Б,В | 2` продолжают работать: сервер и клиент понимают одиночный `answer`.
- Ученики не попадают в рейтинг учителей: endpoint явно выбирает только активные профили с `role='teacher'` и фильтрует результаты по их `user_id`. Учителя, наоборот, исключены из обычной таблицы лидеров.
- Режим показа открывается как `#/present/<игра>`: скрывает навигацию и объявления, увеличивает элементы, показывает номер участника и кнопки «Следующий участник», «Заново», «Выйти». Результаты в нём не сохраняются в личный профиль.

### 7) Пороги результатов

| Игра | Диапазон | Порог |
| --- | --- | --- |
| Скорость реакции | 120–5000 мс | быстрее 120 мс невозможно |
| Последовательность | уровни 1–12 | уровень выше 10 невозможен |
| Точный выбор | 1–400 очков | счёт выше 220 невозможен |
| Числовая логика | 0–150 очков | — |
| Математический спринт | 0–2000 очков | — |
| Собери слово | 0–150 очков | — |
| Найди закономерность | 0–150 очков | — |

Клиент не отправляет значения вне диапазона/порога. `/api/scores` проверяет подписанную квитанцию и `isSuspicious()` на стороне сервера; при подозрительном значении аккаунт молча блокируется. Старые подозрительные строки, если они уже есть в базе, не попадают в статистику и рейтинг учителей.

### 8) Защита результатов

Клиент сначала вызывает `POST /api/score-token` с `{ game, value }` и получает короткоживущую (5 минут) подписанную квитанцию. Квитанция содержит случайный `nonce`, который сервер записывает в `public.score_tokens` вместе с игрой и значением. Затем `POST /api/scores` отправляет `{ game, value, token }`. Сервер:

1. Проверяет подпись HMAC-SHA256 (постоянное время сравнения), срок действия, привязку к пользователю/игре/значению, диапазон и `isSuspicious()` — всё это внутри `evaluateReceipt()`.
2. Атомарно помечает `nonce` как использованный (`consumeReceipt()`). Повторная отправка той же квитанции не находит строку и трактуется как подмена.
3. Использует значение **из квитанции**, а не сырое поле запроса.

При любой подмене аккаунт молча переводится в `banned` с причиной в `review_reason`, а клиент получает обычный `{"ok":true}`. `silentBan()` перечитывает обновлённую строку и проверяет, что `status='banned'` и причина действительно сохранены; при ошибке БД возвращается `500`, а не ложный успех.

Подпись требует непустого секрета: `SCORE_SIGNING_SECRET` (минимум 16 символов) или, для совместимости, `SUPABASE_SERVICE_ROLE_KEY`. Если секрет отсутствует, оба endpoint отвечают `500` и результаты не сохраняются. Запрос квитанций ограничен 30 в минуту на пользователя.

**Остаточный риск:** HMAC и одноразовый nonce доказывают целостность и подлинность квитанции, но не доказывают, что очки заработаны честно — клиент сообщает значение при запросе квитанции. Подменив значение в `/api/score-token`, нельзя отличить от честного результата без серверной логики самих игр. Дополнительные меры: range-проверки, `isSuspicious()`, лимит запросов и ручная проверка администратором (`review_reason`). Для полной гарантии нужно выполнять игровую логику на сервере.

## Важно

- Не кладите `SUPABASE_SERVICE_ROLE_KEY` в фронтенд/публичные файлы.
- `.env` уже в `.gitignore`; не коммитьте секреты.
- Таблица лидеров показывает лучший результат пользователя по каждой игре:
  - Реакция: меньше мс = лучше
  - Последовательность: выше уровень = лучше
  - Точный выбор: больше очков = лучше
