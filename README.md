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
