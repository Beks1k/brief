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
  role text not null default 'user' check (role in ('user','admin')),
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
alter table public.announcements enable row level security;
alter table public.app_settings enable row level security;
```

> Политики RLS для публичного доступа не нужны, потому что чтение/запись идут через серверные функции `/api/*` с `SUPABASE_SERVICE_ROLE_KEY`.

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
- API будет доступно по `/api/auth-register`, `/api/auth-login`, `/api/me`, `/api/announcements`, `/api/admin-users`, `/api/admin-action`, `/api/leaderboard`, `/api/score-token`, `/api/scores`.

### 6) Защита результатов

Клиент сначала вызывает `POST /api/score-token` с `{ game, value }` и получает короткоживущую (5 минут) подписанную квитанцию. Затем `POST /api/scores` отправляет `{ game, value, token }`. Сервер проверяет подпись и **использует значение из квитанции**, а не сырое поле запроса. Если подпись недействительна, истекла или `value`/`game` не совпадают с квитанцией, аккаунт молча переводится в статус `banned` с причиной в `review_reason`, а клиенту возвращается обычный ответ `{"ok":true}` — без какого-либо сигнала об ошибке. Дополнительно молча блокируются явно невозможные результаты (например, `reaction < 120`, `target > 220`).

Ограничение: подпись защищает финальный запрос `/api/scores`. Если подменить значение уже в запросе `/api/score-token`, сервер выдаст квитанцию для подменённого значения — такую подмену встроенная проверка не различает.

## Важно

- Не кладите `SUPABASE_SERVICE_ROLE_KEY` в фронтенд/публичные файлы.
- `.env` уже в `.gitignore`; не коммитьте секреты.
- Таблица лидеров показывает лучший результат пользователя по каждой игре:
  - Реакция: меньше мс = лучше
  - Последовательность: выше уровень = лучше
  - Точный выбор: больше очков = лучше
