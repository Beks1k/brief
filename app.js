/**
 * Brief — SL165
 * School schedule + cognitive mini-games.
 * Data sources (embedded in data.js): assets/schedule7-11.json and assets/sor-soch.json.
 */
(() => {
  'use strict';

  // --------------------------------------------------
  // Constants
  // --------------------------------------------------
  const DAYS = [
    { key: 'mon', label: 'Понедельник', short: 'Пн' },
    { key: 'tue', label: 'Вторник', short: 'Вт' },
    { key: 'wed', label: 'Среда', short: 'Ср' },
    { key: 'thu', label: 'Четверг', short: 'Чт' },
    { key: 'fri', label: 'Пятница', short: 'Пт' },
  ];
  const DAY_INDEX = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4 };

  const STORAGE_KEY = 'brief_sl165_class_v2';
  const SCHEDULE_VIEW_KEY = 'brief_sl165_schedule_view';
  const AUTH_TOKEN_KEY = 'brief_sl165_token';
  const AUTH_REFRESH_KEY = 'brief_sl165_refresh';
  const AUTH_EXPIRES_KEY = 'brief_sl165_expires_at';
  const AUTH_USER_KEY = 'brief_sl165_user';

  // Server-enforced score limits. Values outside min/max are rejected; values
  // beyond a plausible threshold are treated as suspicious and silently
  // moderated. Keep in sync with api/_score-guard.js and api/_teacher-data.js.
  const GAME_THRESHOLDS = {
    reaction:       { min: 80,  max: 5000, better: 'lower',  suspiciousBelow: 120, note: 'быстрее 120 мс' },
    memory:         { min: 1,   max: 12,   better: 'higher', suspiciousAbove: 10,  note: 'уровень выше 10' },
    target:         { min: 1,   max: 400,  better: 'higher', suspiciousAbove: 220, note: 'счёт выше 220' },
    number_logic:   { min: 0,   max: 150,  better: 'higher', note: 'максимум 150 очков' },
    math_rush:      { min: 0,   max: 2000, better: 'higher', note: 'максимум 2000 очков' },
    word_scramble:  { min: 0,   max: 150,  better: 'higher', note: 'максимум 150 очков' },
    pattern_finder: { min: 0,   max: 150,  better: 'higher', note: 'максимум 150 очков' },
  };
  const GAME_LABELS = {
    reaction: 'Скорость реакции', memory: 'Последовательность', target: 'Точный выбор',
    number_logic: 'Числовая логика', math_rush: 'Математический спринт',
    word_scramble: 'Собери слово', pattern_finder: 'Найди закономерность',
  };
  const PRESENTATION_GAMES = {
    reaction: 'game-reaction', memory: 'game-memory', target: 'game-target',
    'number-logic': 'game-number-logic', 'math-rush': 'game-math-rush',
    'word-scramble': 'game-word-scramble', 'pattern-finder': 'game-pattern-finder',
  };

  function presentationGameLabel(gameKey) {
    const route = PRESENTATION_GAMES[gameKey] || '';
    const labelKey = route.replace(/^game-/, '').replace(/-/g, '_');
    return GAME_LABELS[labelKey] || gameKey;
  }
  function currentPresentationGame() {
    return Object.keys(PRESENTATION_GAMES).find(key => PRESENTATION_GAMES[key] === state.route) || 'reaction';
  }

  function getSchedules() {
    return window.BRIEF_SCHEDULES || {};
  }
  function getAvailableGrades() {
    return Object.keys(getSchedules()).sort((a,b) => Number(a) - Number(b));
  }
  function getClassesForGrade(grade) {
    const sched = getSchedules()[grade] || {};
    return Object.keys(sched).filter(k => k !== 'times').sort();
  }
  function classLabel(classKey) {
    // '7a' -> '7 «А»'
    const m = String(classKey).match(/^(\d+)([a-zа-я]+)$/i);
    if (!m) return classKey;
    const grade = m[1];
    const letter = m[2].toLowerCase();
    const map = { a:'А', b:'Б', v:'В', g:'Г', d:'Д' };
    return `${grade} «${map[letter] || letter.toUpperCase()}»`;
  }
  function getGradeFromClass(classKey) {
    const m = String(classKey).match(/^(\d+)/);
    return m ? m[1] : '7';
  }
  function getDefaultClass() {
    const grades = getAvailableGrades();
    const g = grades.includes('7') ? '7' : (grades[0] || '7');
    const classes = getClassesForGrade(g);
    return classes.includes('7a') ? '7a' : (classes[0] || '7a');
  }

  // JS getDay(): 0=Sun,1=Mon,...,6=Sat -> our keys
  const JS_DAY_TO_KEY = { 1: 'mon', 2: 'tue', 3: 'wed', 4: 'thu', 5: 'fri' };

  // --------------------------------------------------
  // State
  // --------------------------------------------------
  const state = {
    route: 'auth',
    authChecked: false,
    user: null, // {id,email,name,class_key,role,status}
    maintenance: { enabled: false, message: '' },
    blocked: null, // { kind: 'maintenance' | 'ban', reason: string }
    announcements: [],
    adminUsers: [],
    adminLoading: false,
    adminError: null,
    selectedClass: loadClass(),
    scheduleDay: getTodayKey() || 'mon',
    scheduleView: loadScheduleView(), // 'day' | 'week'
    scheduleClass: null, // teachers can browse any class schedule
    // Reaction game
    reaction: {
      phase: 'idle', // idle | waiting | ready | too-early | result
      timeoutId: null,
      startedAt: 0,
      last: null,
      attempts: [],
      best: null,
    },
    // Memory game
    memory: {
      phase: 'idle', // idle | showing | input | success | fail
      sequence: [],
      inputIndex: 0,
      level: 0,
      best: 0,
      timers: [],
      activeTile: null,
    },
    // Target game
    target: {
      phase: 'idle', // idle | playing | result
      score: 0,
      hits: 0,
      misses: 0,
      wrong: 0,
      timeLeft: 30,
      duration: 30,
      timerId: null,
      spawnId: null,
      targets: [], // {id, good, x, y}
      nextId: 1,
      bestScore: null,
    },
    // Number Logic
    numberLogic: {
      phase: 'idle', questions: [], index: 0, correct: 0, score: 0,
      selected: null, answered: false, best: null,
    },
    // Pattern Finder
    patternFinder: {
      phase: 'idle', questions: [], index: 0, correct: 0, score: 0,
      selected: null, answered: false, best: null,
    },
    // Math Rush
    mathRush: {
      phase: 'idle', timeLeft: 60, question: null, correct: 0, wrong: 0,
      skipped: 0, score: 0, streak: 0, feedback: '', timerId: null, best: null,
    },
    // Word Scramble
    wordScramble: {
      phase: 'idle', timeLeft: 90, words: [], index: 0, correct: 0,
      score: 0, hintUsed: false, scrambled: [], feedback: '', timerId: null, best: null,
    },
    // Teacher area
    presentation: false,
    presentParticipant: 1,
    teacher: {
      stats: null,
      statsLoading: false,
      statsError: null,
      board: null,
      boardLoading: false,
      boardError: null,
      notes: [],
      notesLoading: false,
      notesError: null,
      activeNoteId: null,
      noteStatus: '',
      noteSaveTimer: null,
      sets: [],
      setsLoading: false,
      setsError: null,
      editingSetId: null,
      practice: null,
      draftKind: 'vocabulary',
      draftVocab: [{ term: '', definition: '' }],
      draftQuiz: [{ question: '', options: [{ text: '', correct: false }, { text: '', correct: false }] }],
      draftReady: false,
      tools: {
        min: '1', max: '100', lastNumber: null,
        names: 'Алия\nБек\nДана', pickedName: null,
        countdownSeconds: '300', countdownLeft: 300, countdownRunning: false, countdownId: null,
        stopwatchMs: 0, stopwatchRunning: false, stopwatchId: null, stopwatchStartedAt: 0,
        choices: 'Да,Нет,Может быть', pickedChoice: null,
        wheelNames: 'Алия,Бек,Дана,Ерлан', wheelRotation: 0, wheelResult: null,
      },
    },
    // Class chat and direct messages. Writes always go through POST /api/chat;
    // Supabase Realtime only appends already-committed rows to these lists.
    chat: {
      classKey: null,
      classMessages: [],
      loading: false,
      error: null,
      live: 'off', // off | on
      dm: { peers: [], peerId: null, messages: [], loading: false, error: null },
    },
  };

  function loadClass() {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      if (v) {
        const grade = getGradeFromClass(v);
        const classes = getClassesForGrade(grade);
        if (classes.includes(v)) return v;
      }
    } catch (e) { /* ignore */ }
    return getDefaultClass();
  }
  function saveClass(v) {
    try { localStorage.setItem(STORAGE_KEY, v); } catch (e) { /* ignore */ }
  }
  function isValidScheduleClass(classKey) {
    const key = String(classKey || '');
    const grade = getGradeFromClass(key);
    const sched = getSchedules()[grade] || {};
    return Boolean(key && Object.prototype.hasOwnProperty.call(sched, key));
  }
  function getEffectiveClass() {
    if (state.user && isTeacherRole(state.user)) {
      const pick = state.scheduleClass || state.selectedClass || loadClass() || getDefaultClass();
      return isValidScheduleClass(pick) ? pick : getDefaultClass();
    }
    if (state.user && state.user.class_key) return state.user.class_key;
    return state.selectedClass;
  }
  function loadScheduleView() {
    try {
      const v = localStorage.getItem(SCHEDULE_VIEW_KEY);
      if (v === 'week' || v === 'day') return v;
    } catch (e) { /* ignore */ }
    return 'day';
  }
  function saveScheduleView(v) {
    try { localStorage.setItem(SCHEDULE_VIEW_KEY, v); } catch (e) { /* ignore */ }
  }

  // --------------------------------------------------
  // Data access
  // --------------------------------------------------
  function getScheduleForClass(classKey) {
    const grade = getGradeFromClass(classKey);
    return getSchedules()[grade] || { times: {} };
  }
  function getSorSoch() {
    return window.BRIEF_SORSOCH || {};
  }
  function getTimes(classKey) {
    return getScheduleForClass(classKey).times || {};
  }
  function getClassSchedule(classKey) {
    const sched = getScheduleForClass(classKey);
    return sched[classKey] || null;
  }
  function getDayLessons(classKey, dayKey) {
    const cls = getClassSchedule(classKey);
    if (!cls) return [];
    const list = cls[dayKey];
    return Array.isArray(list) ? list : [];
  }
  function getTimeRange(lessonNumber, classKey) {
    const times = getTimes(classKey || state.selectedClass);
    const raw = times[String(lessonNumber)];
    if (!raw || typeof raw !== 'string') return null;
    const parts = raw.split('-');
    if (parts.length !== 2) return { start: raw, end: '', raw };
    return { start: parts[0].trim(), end: parts[1].trim(), raw };
  }

  // --------------------------------------------------
  // Time helpers
  // --------------------------------------------------
  function getTodayKey() {
    const d = new Date().getDay();
    return JS_DAY_TO_KEY[d] || null; // null on Sat/Sun
  }

  function getNowMinutes() {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  }

  function parseTimeToMinutes(str) {
    if (!str || typeof str !== 'string') return null;
    const m = str.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (Number.isNaN(h) || Number.isNaN(min)) return null;
    return h * 60 + min;
  }

  function formatDateLong(date) {
    const months = [
      'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
      'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
    ];
    return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`;
  }

  function getWeekdayLabel(date) {
    const days = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
    return days[date.getDay()];
  }

  function isWeekend(date) {
    const d = date.getDay();
    return d === 0 || d === 6;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isTeacherRole(user) {
    return Boolean(user && (user.role === 'teacher' || user.role === 'admin'));
  }

  function scoreIsAccepted(game, value) {
    const cfg = GAME_THRESHOLDS[game];
    const n = Number(value);
    if (!cfg || !Number.isFinite(n)) return false;
    if (n < cfg.min || n > cfg.max) return false;
    if (cfg.suspiciousBelow !== undefined && n < cfg.suspiciousBelow) return false;
    if (cfg.suspiciousAbove !== undefined && n > cfg.suspiciousAbove) return false;
    return true;
  }

  function renderThresholdNote() {
    return `
      <div class="threshold-note" role="note">
        <strong>Пороги результатов.</strong>
        Реакция засчитывается от 120 мс; последовательность — до 10 уровня; точный выбор — до 220 очков.
        Значения вне порога не сохраняются в рейтинге.
      </div>
    `;
  }

  function initials(name) {
    const parts = String(name || 'Учитель').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'У';
    return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
  }

  function renderAvatar(name, extraClass) {
    return `<span class="teacher-avatar ${extraClass || ''}" aria-hidden="true">${escapeHtml(initials(name))}</span>`;
  }

  // In-app dialogs instead of native confirm()/prompt()/alert().
  // mode: 'confirm' | 'prompt' | 'alert'. Resolves with true/false, string/null, or true.
  function showDialog(options) {
    const o = Object.assign({
      title: '', message: '', mode: 'confirm', value: '',
      placeholder: '', confirmText: 'OK', cancelText: 'Отмена',
      danger: false, minLength: 0, inputType: 'password'
    }, options || {});

    return new Promise((resolve) => {
      let root = document.getElementById('modal-root');
      if (!root) {
        root = document.createElement('div');
        root.id = 'modal-root';
        document.body.appendChild(root);
      }
      const inputType = o.inputType === 'text' ? 'text' : 'password';
      const inputHtml = o.mode === 'prompt' ? `
        <input class="field-input" id="dialogInput" type="${inputType}" value="${escapeHtml(o.value)}" placeholder="${escapeHtml(o.placeholder)}" autocomplete="off">
      ` : '';
      root.innerHTML = `
        <div class="dialog-backdrop" id="dialogBackdrop">
          <div class="dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(o.title)}">
            <h3 class="dialog-title">${escapeHtml(o.title)}</h3>
            <p class="dialog-message">${escapeHtml(o.message)}</p>
            ${inputHtml}
            <p class="dialog-error" id="dialogError" hidden></p>
            <div class="dialog-actions">
              ${o.mode !== 'alert' ? `<button type="button" class="btn btn-secondary" id="dialogCancel">${escapeHtml(o.cancelText)}</button>` : ''}
              <button type="button" class="btn ${o.danger ? 'btn-danger' : 'btn-primary'}" id="dialogConfirm">${escapeHtml(o.confirmText)}</button>
            </div>
          </div>
        </div>
      `;

      function cleanup(result) {
        document.removeEventListener('keydown', onKey);
        root.innerHTML = '';
        resolve(result);
      }
      function accept() {
        if (o.mode === 'prompt') {
          const input = root.querySelector('#dialogInput');
          const value = input ? input.value.trim() : '';
          if (o.minLength && value.length < o.minLength) {
            const err = root.querySelector('#dialogError');
            if (err) { err.textContent = `Минимум ${o.minLength} символов.`; err.hidden = false; }
            if (input) input.focus();
            return;
          }
          cleanup(value);
          return;
        }
        cleanup(true);
      }
      function onKey(e) {
        if (e.key === 'Escape') cleanup(o.mode === 'prompt' ? null : false);
        if (e.key === 'Enter' && o.mode !== 'alert') { e.preventDefault(); accept(); }
      }
      const confirmBtn = root.querySelector('#dialogConfirm');
      const cancelBtn = root.querySelector('#dialogCancel');
      confirmBtn.addEventListener('click', accept);
      if (cancelBtn) cancelBtn.addEventListener('click', () => cleanup(o.mode === 'prompt' ? null : false));
      root.querySelector('#dialogBackdrop').addEventListener('click', (e) => {
        if (e.target.id === 'dialogBackdrop' && o.mode !== 'alert') cleanup(o.mode === 'prompt' ? null : false);
      });
      document.addEventListener('keydown', onKey);
      const input = root.querySelector('#dialogInput');
      if (input) input.focus(); else confirmBtn.focus();
    });
  }

  function getLessonState(lesson, dayKey, nowMinutes) {
    const todayKey = getTodayKey();
    if (todayKey !== dayKey) return 'upcoming'; // neutral for other days / weekends handled separately
    const range = getTimeRange(lesson.n);
    if (!range) return 'upcoming';
    const start = parseTimeToMinutes(range.start);
    const end = parseTimeToMinutes(range.end);
    if (start === null || end === null) return 'upcoming';
    if (nowMinutes > end) return 'done';
    if (nowMinutes >= start && nowMinutes <= end) return 'current';
    return 'upcoming';
  }

  function getDayStatus(classKey, dayKey) {
    const lessons = getDayLessons(classKey, dayKey);
    const todayKey = getTodayKey();
    const now = getNowMinutes();
    const result = {
      lessons,
      current: null,
      next: null,
      doneCount: 0,
      isToday: todayKey === dayKey,
    };
    if (!lessons.length) return result;

    for (let i = 0; i < lessons.length; i++) {
      const l = lessons[i];
      const st = getLessonState(l, dayKey, now);
      if (st === 'done') result.doneCount++;
      if (st === 'current') result.current = l;
      if (st === 'upcoming' && !result.next) result.next = l;
    }

    // If viewing today but between lessons (no current), next is already set.
    // If today and all done, current/next remain null.
    // If not today, mark next as first lesson for convenience in some contexts.
    if (!result.isToday && lessons.length > 0) {
      result.next = lessons[0];
      result.current = null;
      result.doneCount = 0;
    }
    return result;
  }

  function getNextSchoolDayKey() {
    const todayKey = getTodayKey();
    if (todayKey) {
      // If today is a school day but lessons are over, show next school day
      return todayKey;
    }
    // Weekend: show Monday
    return 'mon';
  }

  function countLessons(lessons) {
    const n = lessons.length;
    if (n === 1) return '1 урок';
    if (n >= 2 && n <= 4) return `${n} урока`;
    return `${n} уроков`;
  }

  function formatMinutes(ms) {
    return Math.round(ms);
  }
  // --------------------------------------------------
  // Rendering: shared pieces
  // --------------------------------------------------
  function renderPageHeader(kicker, title, subtitle, metaRightHtml) {
    return `
      <header class="page-header">
        <div class="greeting-block">
          <p class="page-kicker">${escapeHtml(kicker)}</p>
          <h1 class="page-title">${escapeHtml(title)}</h1>
          ${subtitle ? `<p class="page-subtitle">${subtitle}</p>` : ''}
        </div>
        ${metaRightHtml ? `<div class="header-meta">${metaRightHtml}</div>` : ''}
      </header>
    `;
  }

  function renderMetaDate() {
    const now = new Date();
    const weekday = getWeekdayLabel(now);
    return `
      <p class="meta-date">${escapeHtml(formatDateLong(now))}</p>
      <p class="meta-weekday">${escapeHtml(weekday)}</p>
    `;
  }

  function getStatusLine(classKey) {
    const todayKey = getTodayKey();
    const classLabelText = classLabel(classKey);
    if (!todayKey) {
      return {
        dot: '',
        html: `Сегодня выходной. Показываем расписание на понедельник для ${escapeHtml(classLabelText)}.`
      };
    }
    const status = getDayStatus(classKey, todayKey);
    if (!status.lessons.length) {
      return {
        dot: '',
        html: `На сегодня уроков для ${escapeHtml(classLabelText)} нет.`
      };
    }
    if (status.current) {
      const range = getTimeRange(status.current.n);
      const time = range ? `${range.start}–${range.end}` : '';
      return {
        dot: 'is-live',
        html: `Сейчас идёт: <strong>${escapeHtml(status.current.s)}</strong>${time ? ` · ${escapeHtml(time)}` : ''} · каб. ${escapeHtml(status.current.r)}`
      };
    }
    if (status.next) {
      const range = getTimeRange(status.next.n);
      const time = range ? `${range.start}` : '';
      // If all done
      if (status.doneCount === status.lessons.length) {
        return {
          dot: '',
          html: `Уроки на сегодня закончились. Всего: ${status.lessons.length}.`
        };
      }
      return {
        dot: 'is-soon',
        html: `Следующий урок: <strong>${escapeHtml(status.next.s)}</strong>${time ? ` · начало в ${escapeHtml(time)}` : ''} · каб. ${escapeHtml(status.next.r)}`
      };
    }
    return {
      dot: '',
      html: `Уроки на сегодня закончились. Всего: ${status.lessons.length}.`
    };
  }

  function renderLessonList(classKey, dayKey, options) {
    const opts = Object.assign({ showBadge: true, compact: false, limit: null }, options);
    const lessons = getDayLessons(classKey, dayKey);
    if (!lessons.length) {
      return `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="17" rx="2" stroke="currentColor" stroke-width="1.5"/><path d="M8 2V6M16 2V6M3 9H21" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M9 14L11 16L15 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </div>
          <p class="empty-title">В этот день уроков нет</p>
          <p class="empty-text">Можно отдохнуть или заглянуть в расписание на другой день.</p>
        </div>
      `;
    }

    const now = getNowMinutes();
    const todayKey = getTodayKey();
    const isToday = todayKey === dayKey;
    const items = (opts.limit ? lessons.slice(0, opts.limit) : lessons);

    // Determine next lesson index for today (first upcoming when no current)
    let nextIndex = -1;
    if (isToday) {
      let hasCurrent = false;
      for (let i = 0; i < lessons.length; i++) {
        const st = getLessonState(lessons[i], dayKey, now);
        if (st === 'current') { hasCurrent = true; break; }
      }
      if (!hasCurrent) {
        for (let i = 0; i < lessons.length; i++) {
          const st = getLessonState(lessons[i], dayKey, now);
          if (st === 'upcoming') { nextIndex = i; break; }
        }
      }
    }

    return `
      <ul class="lesson-list">
        ${items.map((lesson, idx) => {
          const range = getTimeRange(lesson.n);
          const start = range ? range.start : '—';
          const end = range ? range.end : '';
          const stateClass = isToday ? getLessonState(lesson, dayKey, now) : 'upcoming-neutral';
          const isCurrent = stateClass === 'current';
          const isDone = stateClass === 'done';
          const isNext = isToday && idx === nextIndex;
          const classes = ['lesson-item'];
          if (isDone) classes.push('is-done');
          if (isCurrent) classes.push('is-current');
          if (isNext) classes.push('is-next');

          const badge = (opts.showBadge && isCurrent)
            ? '<span class="lesson-badge"><span class="lesson-badge-dot" aria-hidden="true"></span>Сейчас</span>'
            : (opts.showBadge && isNext ? '<span class="lesson-badge" style="color:#5C7A72;"><span class="lesson-badge-dot" style="background:#8AA7A0;" aria-hidden="true"></span>Далее</span>' : '');

          return `
            <li class="${classes.join(' ')}">
              <div class="lesson-time">
                <span class="lesson-num" aria-label="Урок ${lesson.n}">${lesson.n}</span>
                <span class="lesson-time-main">${escapeHtml(start)}</span>
                ${end ? `<span class="lesson-time-end">${escapeHtml(end)}</span>` : ''}
              </div>
              <div class="lesson-body">
                ${badge}
                <p class="lesson-name">${escapeHtml(lesson.s)}</p>
                <p class="lesson-meta">
                  <span>Кабинет ${escapeHtml(lesson.r)}</span>
                </p>
              </div>
              <div class="lesson-room">
                <span class="lesson-room-label">каб.</span>
                ${escapeHtml(lesson.r)}
              </div>
            </li>
          `;
        }).join('')}
      </ul>
    `;
  }
  // --------------------------------------------------
  // Dashboard page
  // --------------------------------------------------
  // Dashboard pieces are rendered separately so the 60-second status refresh
  // never rebuilds the whole page (which looked like a panel reload).
  function dashboardDayInfo() {
    const classKey = getEffectiveClass();
    const todayKey = getTodayKey();
    const displayDayKey = todayKey || 'mon';
    return {
      classKey,
      todayKey,
      displayDayKey,
      displayDayLabel: DAYS.find(d => d.key === displayDayKey)?.label || 'Понедельник',
      lessons: getDayLessons(classKey, displayDayKey),
      isWeekend: !todayKey,
    };
  }

  function renderDashboardStatus(classKey) {
    const status = getStatusLine(classKey);
    return `
      <div class="status-line" id="dashStatusLine" role="status" aria-live="polite">
        <span class="status-dot ${status.dot}" aria-hidden="true"></span>
        <span>${status.html}</span>
      </div>
    `;
  }

  function renderDashboardSummary(classKey) {
    const info = dashboardDayInfo();
    const nextInfo = getNextLessonSummary(classKey);
    return `
      <div class="summary-strip" id="dashSummaryStrip" aria-label="Краткая сводка">
        <div class="summary-item">
          <span class="summary-label">Класс</span>
          <p class="summary-value">${escapeHtml(classLabel(classKey))}</p>
          <p class="summary-detail">${(state.user && state.user.role !== 'admin') ? 'закреплён за аккаунтом' : 'школа SL165'}</p>
        </div>
        <div class="summary-item">
          <span class="summary-label">${info.isWeekend ? 'Понедельник' : 'Сегодня уроков'}</span>
          <p class="summary-value">${info.lessons.length ? countLessons(info.lessons) : 'Нет'}</p>
          <p class="summary-detail">${info.isWeekend ? 'показано расписание на понедельник' : (info.lessons.length ? `с ${escapeHtml(getTimeRange(info.lessons[0].n)?.start || '')} до ${escapeHtml(getTimeRange(info.lessons[info.lessons.length-1].n)?.end || '')}` : 'свободный день')}</p>
        </div>
        <div class="summary-item">
          <span class="summary-label">${nextInfo.label}</span>
          <p class="summary-value ${nextInfo.muted ? 'muted' : ''}">${nextInfo.value}</p>
          <p class="summary-detail">${nextInfo.detail}</p>
        </div>
      </div>
    `;
  }

  function renderDashboardSchedulePanel(classKey) {
    const info = dashboardDayInfo();
    return `
      <section class="panel" id="dashSchedulePanel" aria-labelledby="dash-schedule-title">
        <div class="panel-header">
          <div>
            <h2 class="panel-title" id="dash-schedule-title">${info.isWeekend ? 'Расписание на понедельник' : 'Расписание на сегодня'}</h2>
            <p class="panel-subtitle">${escapeHtml(info.displayDayLabel)} · ${escapeHtml(classLabel(classKey))}</p>
          </div>
          <a class="section-link" href="#/schedule" data-route-link="schedule">
            Всё расписание
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12H19M13 6L19 12L13 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
          </a>
        </div>
        ${renderLessonList(classKey, info.displayDayKey, { showBadge: !info.isWeekend, limit: null })}
      </section>
    `;
  }

  function updateDashboardLive() {
    if (state.route !== 'dashboard') return;
    const classKey = getEffectiveClass();
    const status = document.getElementById('dashStatusLine');
    if (status) status.outerHTML = renderDashboardStatus(classKey);
    const summary = document.getElementById('dashSummaryStrip');
    if (summary) summary.outerHTML = renderDashboardSummary(classKey);
    const panel = document.getElementById('dashSchedulePanel');
    if (panel) panel.outerHTML = renderDashboardSchedulePanel(classKey);
  }

  function renderDashboard() {
    const classKey = getEffectiveClass();
    const classLabelText = classLabel(classKey);

    return `
      <div class="page page-dashboard">
        ${renderPageHeader(
          'Главная',
          'Добрый день',
          `Расписание и короткие игры для класса ${escapeHtml(classLabelText)}. Всё важное — на одном экране.`,
          renderMetaDate()
        )}

        ${renderDashboardStatus(classKey)}
        ${renderDashboardSummary(classKey)}

        <div class="dash-grid">
          ${renderDashboardSchedulePanel(classKey)}

          <section class="panel" aria-labelledby="dash-quick-title">
            <div class="panel-header">
              <div>
                <h2 class="panel-title" id="dash-quick-title">Быстрый переход</h2>
                <p class="panel-subtitle">Разделы приложения</p>
              </div>
            </div>
            <div class="quick-list">
              <a class="quick-link" href="#/schedule" data-route-link="schedule">
                <div class="quick-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="17" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M8 2V6M16 2V6M3 9H21" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
                </div>
                <div class="quick-body">
                  <span class="quick-title">Расписание на неделю</span>
                  <span class="quick-desc">Все уроки по дням, время и кабинеты для вашего класса.</span>
                </div>
                <svg class="quick-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6L15 12L9 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
              </a>
              <a class="quick-link" href="#/games" data-route-link="games">
                <div class="quick-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><circle cx="9" cy="9" r="5.5" stroke="currentColor" stroke-width="1.6"/><path d="M13.5 13.5L20 20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M9 7V11M7 9H11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
                </div>
                <div class="quick-body">
                  <span class="quick-title">Тренировка внимания</span>
                  <span class="quick-desc">Игры на реакцию, память, логику и математику.</span>
                </div>
                <svg class="quick-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6L15 12L9 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
              </a>
              <a class="quick-link" href="#/games/reaction" data-route-link="game-reaction">
                <div class="quick-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M13 3L4 14H12L11 21L20 10H12L13 3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
                </div>
                <div class="quick-body">
                  <span class="quick-title">Проверить реакцию</span>
                  <span class="quick-desc">Быстрый тест на скорость ответа в миллисекундах.</span>
                </div>
                <svg class="quick-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6L15 12L9 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
              </a>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  function getNextLessonSummary(classKey) {
    const todayKey = getTodayKey();
    if (!todayKey) {
      const monLessons = getDayLessons(classKey, 'mon');
      if (monLessons.length) {
        const r = getTimeRange(monLessons[0].n);
        return {
          label: 'Первый урок (пн)',
          value: escapeHtml(monLessons[0].s),
          detail: `${escapeHtml(r ? r.start : '')} · каб. ${escapeHtml(monLessons[0].r)}`,
          muted: false,
        };
      }
      return { label: 'Первый урок (пн)', value: 'Нет данных', detail: '', muted: true };
    }
    const status = getDayStatus(classKey, todayKey);
    if (status.current) {
      const r = getTimeRange(status.current.n);
      return {
        label: 'Сейчас',
        value: escapeHtml(status.current.s),
        detail: `до ${escapeHtml(r ? r.end : '')} · каб. ${escapeHtml(status.current.r)}`,
        muted: false,
      };
    }
    if (status.next) {
      const r = getTimeRange(status.next.n);
      return {
        label: 'Следующий урок',
        value: escapeHtml(status.next.s),
        detail: `${escapeHtml(r ? r.start : '')} · каб. ${escapeHtml(status.next.r)}`,
        muted: false,
      };
    }
    if (status.lessons.length && status.doneCount === status.lessons.length) {
      return { label: 'Следующий урок', value: 'Уроки закончились', detail: 'на сегодня всё', muted: true };
    }
    return { label: 'Следующий урок', value: 'Нет уроков', detail: 'на сегодня', muted: true };
  }
  // --------------------------------------------------
  // Schedule page
  // --------------------------------------------------
  function renderScheduleContent() {
    const classKey = getEffectiveClass();
    const dayKey = state.scheduleDay;
    const dayLabel = DAYS.find(d => d.key === dayKey)?.label || '';
    const lessons = getDayLessons(classKey, dayKey);
    const todayKey = getTodayKey();
    const isToday = todayKey === dayKey;

    const dayMeta = lessons.length
      ? `${countLessons(lessons)} · ${escapeHtml(getTimeRange(lessons[0].n)?.start || '')}–${escapeHtml(getTimeRange(lessons[lessons.length - 1].n)?.end || '')}`
      : 'Нет уроков';

    const dayBadge = isToday
      ? `<span class="schedule-day-badge is-today">Сегодня</span>`
      : `<span class="schedule-day-badge">${countLessons(lessons)}</span>`;

    const sorsochHtml = renderSorSochPanel(classKey);

    const dayView = `
      <div class="schedule-layout">
        <section class="panel" aria-labelledby="schedule-day-title">
          <div class="schedule-day-header">
            <div>
              <h2 class="schedule-day-name" id="schedule-day-title">${escapeHtml(dayLabel)}</h2>
              <p class="schedule-day-meta">${dayMeta}</p>
            </div>
            ${dayBadge}
          </div>
          ${renderLessonList(classKey, dayKey, { showBadge: isToday })}
        </section>
        ${sorsochHtml}
      </div>
    `;

    const weekView = `
      <div class="week-grid" aria-label="Расписание на неделю">
        ${DAYS.map(d => renderWeekDayCard(classKey, d.key, todayKey)).join('')}
      </div>
      <div style="margin-top: 24px;">
        ${sorsochHtml}
      </div>
    `;

    return state.scheduleView === 'week' ? weekView : dayView;
  }

  // Targeted schedule updates: no full-page rebuild when switching day,
  // switching view, or refreshing the current/next lesson markers.
  function updateScheduleContent() {
    if (state.route !== 'schedule') return;
    const host = document.getElementById('scheduleContent');
    if (!host) { render(); return; }
    host.innerHTML = renderScheduleContent();
    document.querySelectorAll('.day-tab').forEach(btn => {
      const active = btn.getAttribute('data-day') === state.scheduleDay;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('.view-toggle-btn').forEach(btn => {
      const active = btn.getAttribute('data-schedule-view') === state.scheduleView;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function renderSchedule() {
    const classKey = getEffectiveClass();
    if (isTeacherRole(state.user) && state.scheduleClass !== classKey) {
      state.scheduleClass = classKey;
      state.selectedClass = classKey;
    }
    const classLabelText = classLabel(classKey);
    const dayKey = state.scheduleDay;
    const todayKey = getTodayKey();
    const view = state.scheduleView;
    const teacherView = isTeacherRole(state.user);

    const dayTabs = DAYS.map(d => {
      const active = d.key === dayKey ? 'is-active' : '';
      const todayMark = d.key === todayKey ? ' (сегодня)' : '';
      return `
        <button type="button" class="day-tab ${active}" data-day="${d.key}" aria-pressed="${d.key === dayKey}" aria-label="${d.label}${todayMark}">
          <span class="day-tab-full">${d.label}</span>
          <span class="day-tab-short">${d.short}</span>
        </button>
      `;
    }).join('');

    const classOptions = teacherView
      ? getAvailableGrades().flatMap(g => getClassesForGrade(g).map(c =>
          `<option value="${c}" ${c === classKey ? 'selected' : ''}>${escapeHtml(classLabel(c))}</option>`
        )).join('')
      : '';

    const headerMeta = teacherView ? `
      <label class="teacher-class-picker">
        <span class="teacher-class-picker-label">Класс</span>
        <div class="select-wrap">
          <select class="class-select" id="teacherScheduleClass">
            ${classOptions}
          </select>
          <svg class="select-caret" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 9L12 15L18 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
        </div>
      </label>
    ` : `
      <p class="meta-date">${escapeHtml(classLabelText)}</p>
      <p class="meta-weekday">школа SL165</p>
    `;

    return `
      <div class="page page-schedule">
        ${renderPageHeader(
          'Расписание',
          teacherView ? 'Расписание всех классов' : 'Уроки на неделю',
          teacherView
            ? `Вы смотрите расписание ${escapeHtml(classLabelText)}. Можно выбрать любой класс.`
            : `Класс ${escapeHtml(classLabelText)}. Выберите день или посмотрите всю неделю сразу.`,
          headerMeta
        )}

        <div class="schedule-controls">
          <div class="day-tabs" role="group" aria-label="День недели">
            ${dayTabs}
          </div>
          <div class="view-toggle" role="group" aria-label="Режим отображения">
            <button type="button" class="view-toggle-btn ${view === 'day' ? 'is-active' : ''}" data-schedule-view="day" aria-pressed="${view === 'day'}">День</button>
            <button type="button" class="view-toggle-btn ${view === 'week' ? 'is-active' : ''}" data-schedule-view="week" aria-pressed="${view === 'week'}">Неделя</button>
          </div>
        </div>

        <div id="scheduleContent">${renderScheduleContent()}</div>
      </div>
    `;
  }

  function renderWeekDayCard(classKey, dayKey, todayKey) {
    const day = DAYS.find(d => d.key === dayKey);
    const lessons = getDayLessons(classKey, dayKey);
    const isToday = todayKey === dayKey;
    const now = getNowMinutes();

    return `
      <section class="week-day ${isToday ? 'is-today' : ''}" aria-labelledby="week-${dayKey}-title">
        <div class="week-day-header">
          <span class="week-day-name" id="week-${dayKey}-title">${escapeHtml(day.label)}</span>
          <span class="week-day-count">${lessons.length ? countLessons(lessons) : 'Нет уроков'}${isToday ? ' · сегодня' : ''}</span>
        </div>
        ${lessons.length ? `
          <ul class="week-lessons">
            ${lessons.map(l => {
              const range = getTimeRange(l.n);
              const st = isToday ? getLessonState(l, dayKey, now) : '';
              const cls = st === 'current' ? 'is-current' : (st === 'done' ? 'is-done' : '');
              return `
                <li class="week-lesson ${cls}">
                  <span class="week-lesson-time">${escapeHtml(range ? range.start : '')}</span>
                  <div>
                    <span class="week-lesson-name">${escapeHtml(l.s)}</span>
                    <span class="week-lesson-room">каб. ${escapeHtml(l.r)}</span>
                  </div>
                </li>
              `;
            }).join('')}
          </ul>
        ` : `<p class="week-empty">Нет уроков</p>`}
      </section>
    `;
  }

  function renderSorSochPanel(classKey) {
    const data = getSorSoch();
    const classData = data[classKey];
    if (!classData || typeof classData !== 'object') {
      return `
        <section class="panel" aria-labelledby="sorsoch-title">
          <div class="panel-header">
            <div>
              <h2 class="panel-title" id="sorsoch-title">СОР и СОЧ</h2>
              <p class="panel-subtitle">Даты работ</p>
            </div>
          </div>
          <p class="info-empty">Данные о СОР и СОЧ пока не добавлены.</p>
        </section>
      `;
    }

    // Collect upcoming/relevant items (show all, sorted by date where possible)
    const items = [];
    Object.keys(classData).forEach(subject => {
      const entry = classData[subject];
      if (!entry) return;
      if (Array.isArray(entry.sor)) {
        entry.sor.forEach(date => {
          items.push({ subject, kind: 'СОР', date: date, sort: parseShortDate(date) });
        });
      }
      if (entry.soch) {
        items.push({ subject, kind: 'СОЧ', date: entry.soch, sort: parseShortDate(entry.soch) });
      }
    });

    items.sort((a, b) => {
      if (a.sort === null && b.sort === null) return 0;
      if (a.sort === null) return 1;
      if (b.sort === null) return -1;
      return a.sort - b.sort;
    });

    if (!items.length) {
      return `
        <section class="panel" aria-labelledby="sorsoch-title">
          <div class="panel-header">
            <div>
              <h2 class="panel-title" id="sorsoch-title">СОР и СОЧ</h2>
              <p class="panel-subtitle">Даты работ</p>
            </div>
          </div>
          <p class="info-empty">Для этого класса пока нет дат СОР/СОЧ.</p>
        </section>
      `;
    }

    return `
      <section class="panel" aria-labelledby="sorsoch-title">
        <div class="panel-header">
          <div>
            <h2 class="panel-title" id="sorsoch-title">СОР и СОЧ</h2>
            <p class="panel-subtitle">Ближайшие работы · ${escapeHtml(classLabel(classKey))}</p>
          </div>
        </div>
        <ul class="info-list">
          ${items.map(item => `
            <li class="info-item">
              <div>
                <p class="info-subject">
                  <span class="info-tag ${item.kind === 'СОР' ? 'sor' : 'soch'}">${item.kind}</span>
                  ${escapeHtml(item.subject)}
                </p>
              </div>
              <span class="info-date">${escapeHtml(formatSorDate(item.date))}</span>
            </li>
          `).join('')}
        </ul>
      </section>
    `;
  }

  function parseShortDate(str) {
    // Supports "DD.MM" or "DD.MM.YYYY"
    if (!str || typeof str !== 'string') return null;
    const m = str.trim().match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/);
    if (!m) return null;
    const day = Number(m[1]);
    const month = Number(m[2]) - 1;
    const year = m[3] ? Number(m[3]) : 2026; // data context
    const d = new Date(year, month, day);
    if (Number.isNaN(d.getTime())) return null;
    return d.getTime();
  }

  function formatSorDate(str) {
    if (!str) return '—';
    const m = str.trim().match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/);
    if (!m) return str;
    const day = Number(m[1]);
    const month = Number(m[2]);
    const months = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
    const mon = months[month - 1] || '';
    return `${day} ${mon}`;
  }
  // --------------------------------------------------
  // Games hub
  // --------------------------------------------------
  function renderGamesHub() {
    return `
      <div class="page page-games">
        ${renderPageHeader(
          'Игры',
          'Тренировка внимания',
          'Короткие упражнения на реакцию, память и точность. Чтобы сохранить результат в рейтинге, войдите в аккаунт.',
          renderMetaDate()
        )}
        <div style="margin-bottom: 20px; display:flex; gap:12px; flex-wrap:wrap;">
          <a class="btn btn-secondary btn-sm" href="#/leaderboard">Таблица лидеров</a>
          ${isTeacherRole(state.user) ? `<a class="btn btn-secondary btn-sm" href="#/teacher-leaderboard">Рейтинг учителей</a>` : ''}
        </div>
        ${renderThresholdNote()}

        <div class="games-grid">
          <article class="game-card">
            <div class="game-card-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M13 3L4 14H12L11 21L20 10H12L13 3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
            </div>
            <h2 class="game-card-title">Скорость реакции</h2>
            <p class="game-card-desc">Нажмите, как только экран станет зелёным. Игра измерит время ответа в миллисекундах.</p>
            <div class="game-card-meta">
              <span>1–2 минуты</span>
              <span>Лучший и средний результат</span>
            </div>
            <button type="button" class="btn btn-primary" data-open-game="reaction">Открыть</button>
          </article>

          <article class="game-card">
            <div class="game-card-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="7" height="7" rx="1.5" stroke="currentColor" stroke-width="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.5" stroke="currentColor" stroke-width="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.5" stroke="currentColor" stroke-width="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.5" stroke="currentColor" stroke-width="1.6"/></svg>
            </div>
            <h2 class="game-card-title">Последовательность</h2>
            <p class="game-card-desc">Запоминайте порядок, в котором загораются плитки, и повторяйте его. С каждым раундом последовательность длиннее.</p>
            <div class="game-card-meta">
              <span>На память</span>
              <span>Уровни сложности</span>
            </div>
            <button type="button" class="btn btn-primary" data-open-game="memory">Открыть</button>
          </article>

          <article class="game-card">
            <div class="game-card-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 2V5M12 19V22M2 12H5M19 12H22" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
            </div>
            <h2 class="game-card-title">Точный выбор</h2>
            <p class="game-card-desc">За 30 секунд нажимайте на правильные цели и избегайте лишних. Считаются очки, точность и промахи.</p>
            <div class="game-card-meta">
              <span>30 секунд</span>
              <span>Счёт и точность</span>
            </div>
            <button type="button" class="btn btn-primary" data-open-game="target">Открыть</button>
          </article>

          <article class="game-card">
            <div class="game-card-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 18L9 6L14 18M6 14H12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M17 6V18M17 18H21" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
            </div>
            <h2 class="game-card-title">Числовая логика</h2>
            <p class="game-card-desc">Найдите пропущенное число в последовательности. 15 заданий с объяснением каждого ответа.</p>
            <div class="game-card-meta">
              <span>15 заданий</span>
              <span>Объяснения</span>
            </div>
            <button type="button" class="btn btn-primary" data-open-game="number-logic">Открыть</button>
          </article>

          <article class="game-card">
            <div class="game-card-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M5 7H19M12 4V10M7 13H17M7 17H13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M15 17L18 20L21 15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </div>
            <h2 class="game-card-title">Математический спринт</h2>
            <p class="game-card-desc">Решайте примеры за 60 секунд: сложение, вычитание, умножение и деление. Сложность растёт.</p>
            <div class="game-card-meta">
              <span>60 секунд</span>
              <span>Счёт и серия</span>
            </div>
            <button type="button" class="btn btn-primary" data-open-game="math-rush">Открыть</button>
          </article>

          <article class="game-card">
            <div class="game-card-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 6H20M4 12H14M4 18H17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M17 15L22 20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
            </div>
            <h2 class="game-card-title">Собери слово</h2>
            <p class="game-card-desc">Восстановите слова из перемешанных букв за 90 секунд. Подсказка доступна за 3 очка.</p>
            <div class="game-card-meta">
              <span>90 секунд</span>
              <span>3 уровня сложности</span>
            </div>
            <button type="button" class="btn btn-primary" data-open-game="word-scramble">Открыть</button>
          </article>

          <article class="game-card">
            <div class="game-card-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="7" height="7" rx="1" stroke="currentColor" stroke-width="1.6"/><rect x="14" y="3" width="7" height="7" rx="1" stroke="currentColor" stroke-width="1.6"/><rect x="3" y="14" width="7" height="7" rx="1" stroke="currentColor" stroke-width="1.6"/><path d="M17.5 14L21 17.5L17.5 21L14 17.5L17.5 14Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
            </div>
            <h2 class="game-card-title">Найди закономерность</h2>
            <p class="game-card-desc">Выберите отсутствующую фигуру в сетке. 15 заданий на форму, цвет, количество и поворот.</p>
            <div class="game-card-meta">
              <span>15 заданий</span>
              <span>4 варианта</span>
            </div>
            <button type="button" class="btn btn-primary" data-open-game="pattern-finder">Открыть</button>
          </article>
        </div>
      </div>
    `;
  }
  // --------------------------------------------------
  // Reaction Time game
  // --------------------------------------------------
  function resetReaction(keepStats) {
    clearTimeout(state.reaction.timeoutId);
    state.reaction.timeoutId = null;
    state.reaction.phase = 'idle';
    state.reaction.startedAt = 0;
    if (!keepStats) {
      state.reaction.last = null;
      state.reaction.attempts = [];
      state.reaction.best = null;
    }
  }

  function renderReactionGame() {
    const r = state.reaction;
    const avg = r.attempts.length
      ? Math.round(r.attempts.reduce((a, b) => a + b, 0) / r.attempts.length)
      : null;

    let areaClass = 'state-idle';
    let areaContent = '';
    let actions = '';

    if (r.phase === 'idle') {
      areaClass = 'state-idle';
      areaContent = `
        <p class="reaction-label">Проверка реакции</p>
        <p class="reaction-main">Нажмите, чтобы начать</p>
        <p class="reaction-sub">После старта подождите зелёный сигнал и кликните как можно быстрее.</p>
      `;
      actions = `<button type="button" class="btn btn-primary" id="reactionStartBtn">Начать</button>`;
    } else if (r.phase === 'waiting') {
      areaClass = 'state-waiting';
      areaContent = `
        <p class="reaction-label">Подождите…</p>
        <p class="reaction-main">Ждите зелёный сигнал</p>
        <p class="reaction-sub">Не нажимайте раньше времени.</p>
      `;
    } else if (r.phase === 'ready') {
      areaClass = 'state-ready';
      areaContent = `
        <p class="reaction-label">Сейчас!</p>
        <p class="reaction-main">Нажимайте!</p>
        <p class="reaction-sub">Кликните или нажмите пробел.</p>
      `;
    } else if (r.phase === 'too-early') {
      areaClass = 'state-too-early';
      areaContent = `
        <p class="reaction-label">Слишком рано</p>
        <p class="reaction-main">Вы нажали до сигнала</p>
        <p class="reaction-sub">Нажмите «Попробовать снова», чтобы начать заново.</p>
      `;
      actions = `
        <button type="button" class="btn btn-primary" id="reactionStartBtn">Попробовать снова</button>
        <button type="button" class="btn btn-secondary" id="reactionResetBtn">Сбросить статистику</button>
      `;
    } else if (r.phase === 'result') {
      areaClass = 'state-result';
      areaContent = `
        <p class="reaction-label">Ваш результат</p>
        <p class="reaction-time">${formatMinutes(r.last)}<span class="reaction-time-unit">мс</span></p>
        <p class="reaction-sub">${escapeHtml(reactionComment(r.last))}</p>
      `;
      actions = `
        <button type="button" class="btn btn-primary" id="reactionStartBtn">Ещё раз</button>
        <button type="button" class="btn btn-secondary" id="reactionResetBtn">Сбросить статистику</button>
      `;
    }

    const statsHtml = `
      <div class="reaction-stats" aria-label="Статистика сессии">
        <div class="reaction-stat">
          <span class="reaction-stat-label">Последний</span>
          <span class="reaction-stat-value">${r.last !== null ? formatMinutes(r.last) + ' мс' : '—'}</span>
        </div>
        <div class="reaction-stat">
          <span class="reaction-stat-label">Лучший</span>
          <span class="reaction-stat-value">${r.best !== null ? formatMinutes(r.best) + ' мс' : '—'}</span>
        </div>
        <div class="reaction-stat">
          <span class="reaction-stat-label">Средний</span>
          <span class="reaction-stat-value">${avg !== null ? avg + ' мс' : '—'}</span>
        </div>
        <div class="reaction-stat">
          <span class="reaction-stat-label">Попыток</span>
          <span class="reaction-stat-value">${r.attempts.length}</span>
        </div>
      </div>
    `;

    return `
      <div class="page page-game">
        <div class="game-shell">
          <button type="button" class="game-back" data-go="games">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 12H5M11 6L5 12L11 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            Ко всем играм
          </button>

          <div class="game-panel">
            <div class="game-panel-header">
              <h1 class="game-panel-title">Скорость реакции</h1>
              <p class="game-panel-desc">Нажмите на область, когда она станет зелёной. Слишком раннее нажатие не засчитывается. Результаты быстрее 120 мс не сохраняются.</p>
            </div>
            <div class="game-stage">
              <div class="reaction-area ${areaClass}" id="reactionArea" role="button" tabindex="0" aria-label="Область теста реакции">
                ${areaContent}
              </div>
              ${statsHtml}
              <div class="game-actions">
                ${actions}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function reactionComment(ms) {
    if (ms < 120) return 'Слишком быстро для человеческой реакции (порог 120 мс). Попробуйте ещё раз.';
    if (ms < 200) return 'Очень быстрый ответ.';
    if (ms < 260) return 'Отличный результат.';
    if (ms < 340) return 'Хорошая реакция.';
    if (ms < 450) return 'Неплохо. Можно попробовать ещё раз.';
    return 'Есть куда ускориться. Попробуйте ещё попытку.';
  }

  function startReactionTest() {
    clearTimeout(state.reaction.timeoutId);
    state.reaction.phase = 'waiting';
    state.reaction.startedAt = 0;
    render();

    const delay = 1200 + Math.random() * 2800; // 1.2s - 4.0s
    state.reaction.timeoutId = setTimeout(() => {
      state.reaction.phase = 'ready';
      state.reaction.startedAt = performance.now();
      render();
    }, delay);
  }

  function handleReactionAreaClick() {
    const r = state.reaction;
    if (r.phase === 'idle') {
      startReactionTest();
      return;
    }
    if (r.phase === 'waiting') {
      // Too early
      clearTimeout(r.timeoutId);
      r.timeoutId = null;
      r.phase = 'too-early';
      r.startedAt = 0;
      render();
      return;
    }
    if (r.phase === 'ready') {
      const elapsed = performance.now() - r.startedAt;
      r.last = Math.round(elapsed);
      r.attempts.push(r.last);
      if (r.best === null || r.last < r.best) r.best = r.last;
      r.phase = 'result';
      r.startedAt = 0;
      render();
      submitScore('reaction', r.best).catch(() => {});
      return;
    }
    if (r.phase === 'too-early' || r.phase === 'result') {
      startReactionTest();
      return;
    }
  }
  // --------------------------------------------------
  // Memory Sequence game
  // --------------------------------------------------
  const MEMORY_TILES = [
    { id: 0, name: 'Зелёный', className: 'tile-green' },
    { id: 1, name: 'Синий', className: 'tile-blue' },
    { id: 2, name: 'Жёлтый', className: 'tile-amber' },
    { id: 3, name: 'Красный', className: 'tile-red' },
  ];
  const MEMORY_MAX_LEVEL = 12;

  function clearMemoryTimers() {
    state.memory.timers.forEach(t => clearTimeout(t));
    state.memory.timers = [];
  }

  function resetMemory(keepBest) {
    clearMemoryTimers();
    const best = keepBest ? state.memory.best : 0;
    state.memory.phase = 'idle';
    state.memory.sequence = [];
    state.memory.inputIndex = 0;
    state.memory.level = 0;
    state.memory.best = best;
    state.memory.activeTile = null;
  }

  function renderMemoryGame() {
    const m = state.memory;
    let status = 'Нажмите «Начать», чтобы увидеть первую последовательность.';
    let substatus = 'Повторяйте порядок, в котором загораются плитки.';
    let actions = '';

    if (m.phase === 'idle') {
      status = 'Готовы проверить память?';
      substatus = 'Смотрите на последовательность и повторите её в том же порядке.';
      actions = `<button type="button" class="btn btn-primary" id="memoryStartBtn">Начать</button>`;
    } else if (m.phase === 'showing') {
      status = `Уровень ${m.level}: смотрите внимательно`;
      substatus = 'Запомните порядок подсветки плиток.';
    } else if (m.phase === 'input') {
      status = `Уровень ${m.level}: ваш ход`;
      substatus = `Повторите последовательность (${m.inputIndex} из ${m.sequence.length}).`;
      actions = `<button type="button" class="btn btn-secondary" id="memoryRestartBtn">Начать заново</button>`;
    } else if (m.phase === 'success') {
      status = `Уровень ${m.level} пройден`;
      substatus = m.level >= MEMORY_MAX_LEVEL
        ? 'Отлично! Вы дошли до максимального уровня.'
        : 'Отлично. Сейчас будет следующая последовательность.';
      if (m.level >= MEMORY_MAX_LEVEL) {
        actions = `
          <button type="button" class="btn btn-primary" id="memoryStartBtn">Сыграть ещё раз</button>
          <button type="button" class="btn btn-secondary" id="memoryResetBtn">Сбросить лучший результат</button>
        `;
      }
    } else if (m.phase === 'fail') {
      const reached = Math.max(0, m.level - 1);
      status = 'Ошибка в последовательности';
      substatus = reached > 0
        ? `Вы дошли до уровня ${reached}. Можно попробовать ещё раз.`
        : 'Попробуйте ещё раз — в следующий раз получится лучше.';
      actions = `
        <button type="button" class="btn btn-primary" id="memoryStartBtn">Попробовать снова</button>
        <button type="button" class="btn btn-secondary" id="memoryResetBtn">Сбросить лучший результат</button>
      `;
    }

    const dots = [];
    if (m.sequence.length > 0) {
      for (let i = 0; i < m.sequence.length; i++) {
        let cls = 'memory-dot';
        if (m.phase === 'input') {
          if (i < m.inputIndex) cls += ' is-done';
          else if (i === m.inputIndex) cls += ' is-current';
        } else if (m.phase === 'showing') {
          // no progress dots during showing
        } else if (m.phase === 'success') {
          cls += ' is-done';
        }
        dots.push(`<span class="${cls}" aria-hidden="true"></span>`);
      }
    }

    const boardDisabled = m.phase !== 'input';
    const tilesHtml = MEMORY_TILES.map(tile => {
      const lit = m.activeTile === tile.id ? 'is-lit' : '';
      const dim = (m.phase === 'showing' && m.activeTile !== null && m.activeTile !== tile.id) ? 'is-dim' : '';
      return `
        <button type="button"
          class="memory-tile ${tile.className} ${lit} ${dim}"
          data-memory-tile="${tile.id}"
          aria-label="${tile.name} плитка"
          ${boardDisabled ? 'disabled' : ''}>
          <span>${tile.name}</span>
        </button>
      `;
    }).join('');

    return `
      <div class="page page-game">
        <div class="game-shell">
          <button type="button" class="game-back" data-go="games">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 12H5M11 6L5 12L11 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            Ко всем играм
          </button>

          <div class="game-panel">
            <div class="game-panel-header">
              <h1 class="game-panel-title">Последовательность</h1>
              <p class="game-panel-desc">Запоминайте порядок подсветки плиток и повторяйте его. Ошибка завершает раунд.</p>
            </div>
            <div class="game-stage">
              <p class="memory-status" aria-live="polite">${escapeHtml(status)}</p>
              <p class="memory-substatus">${escapeHtml(substatus)}</p>
              <div class="memory-board" aria-label="Игровое поле">
                ${tilesHtml}
              </div>
              <div class="memory-progress" aria-label="Прогресс раунда">
                ${dots.join('')}
              </div>
              <div class="reaction-stats memory-stats" style="margin-top: 24px;">
                <div class="reaction-stat">
                  <span class="reaction-stat-label">Текущий уровень</span>
                  <span class="reaction-stat-value">${m.level}</span>
                </div>
                <div class="reaction-stat">
                  <span class="reaction-stat-label">Лучший уровень</span>
                  <span class="reaction-stat-value">${m.best}</span>
                </div>
              </div>
              <div class="game-actions memory-actions">
                ${actions}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderMemoryOnly() {
    if (state.route !== 'game-memory') return;
    const root = document.getElementById('page-root');
    if (!root || !root.querySelector('.memory-board')) {
      render();
      return;
    }
    const m = state.memory;
    let status = 'Нажмите «Начать», чтобы увидеть первую последовательность.';
    let substatus = 'Повторяйте порядок, в котором загораются плитки.';
    let actions = '';

    if (m.phase === 'idle') {
      status = 'Готовы проверить память?';
      substatus = 'Смотрите на последовательность и повторите её в том же порядке.';
      actions = `<button type="button" class="btn btn-primary" id="memoryStartBtn">Начать</button>`;
    } else if (m.phase === 'showing') {
      status = `Уровень ${m.level}: смотрите внимательно`;
      substatus = 'Запомните порядок подсветки плиток.';
    } else if (m.phase === 'input') {
      status = `Уровень ${m.level}: ваш ход`;
      substatus = `Повторите последовательность (${m.inputIndex} из ${m.sequence.length}).`;
      actions = `<button type="button" class="btn btn-secondary" id="memoryRestartBtn">Начать заново</button>`;
    } else if (m.phase === 'success') {
      status = `Уровень ${m.level} пройден`;
      substatus = m.level >= MEMORY_MAX_LEVEL
        ? 'Отлично! Вы дошли до максимального уровня.'
        : 'Отлично. Сейчас будет следующая последовательность.';
      if (m.level >= MEMORY_MAX_LEVEL) {
        actions = `
          <button type="button" class="btn btn-primary" id="memoryStartBtn">Сыграть ещё раз</button>
          <button type="button" class="btn btn-secondary" id="memoryResetBtn">Сбросить лучший результат</button>
        `;
      }
    } else if (m.phase === 'fail') {
      const reached = Math.max(0, m.level - 1);
      status = 'Ошибка в последовательности';
      substatus = reached > 0
        ? `Вы дошли до уровня ${reached}. Можно попробовать ещё раз.`
        : 'Попробуйте ещё раз — в следующий раз получится лучше.';
      actions = `
        <button type="button" class="btn btn-primary" id="memoryStartBtn">Попробовать снова</button>
        <button type="button" class="btn btn-secondary" id="memoryResetBtn">Сбросить лучший результат</button>
      `;
    }

    const statusEl = root.querySelector('.memory-status');
    const substatusEl = root.querySelector('.memory-substatus');
    if (statusEl) statusEl.textContent = status;
    if (substatusEl) substatusEl.textContent = substatus;

    const boardDisabled = m.phase !== 'input';
    root.querySelectorAll('[data-memory-tile]').forEach(btn => {
      const id = Number(btn.getAttribute('data-memory-tile'));
      btn.disabled = boardDisabled;
      btn.classList.toggle('is-lit', m.activeTile === id);
      const dim = (m.phase === 'showing' && m.activeTile !== null && m.activeTile !== id);
      btn.classList.toggle('is-dim', dim);
    });

    const progress = root.querySelector('.memory-progress');
    if (progress) {
      const dots = [];
      if (m.sequence.length > 0) {
        for (let i = 0; i < m.sequence.length; i++) {
          let cls = 'memory-dot';
          if (m.phase === 'input') {
            if (i < m.inputIndex) cls += ' is-done';
            else if (i === m.inputIndex) cls += ' is-current';
          } else if (m.phase === 'showing') {
            // neutral
          } else if (m.phase === 'success') {
            cls += ' is-done';
          }
          dots.push(`<span class="${cls}" aria-hidden="true"></span>`);
        }
      }
      progress.innerHTML = dots.join('');
    }

    const stats = root.querySelectorAll('.reaction-stat-value');
    // memory stats are the last two reaction-stat-value elements in memory view; safer to target by container
    const statValues = root.querySelectorAll('.memory-stats .reaction-stat-value');
    if (statValues.length >= 2) {
      statValues[0].textContent = String(m.level);
      statValues[1].textContent = String(m.best);
    }

    const actionsWrap = root.querySelector('.memory-actions');
    if (actionsWrap) actionsWrap.innerHTML = actions;
  }

  function memoryPickRandomTile() {
    return Math.floor(Math.random() * MEMORY_TILES.length);
  }

  function startMemoryGame() {
    resetMemory(true);
    state.memory.level = 0;
    state.memory.sequence = [];
    nextMemoryRound();
  }

  function nextMemoryRound() {
    const m = state.memory;
    if (m.level >= MEMORY_MAX_LEVEL) {
      m.phase = 'success';
      render();
      return;
    }
    m.level += 1;
    m.sequence.push(memoryPickRandomTile());
    m.inputIndex = 0;
    showMemorySequence();
  }

  function showMemorySequence() {
    const m = state.memory;
    m.phase = 'showing';
    m.activeTile = null;
    renderMemoryOnly();

    const stepMs = 700;
    const gapMs = 280;
    let offset = 350;

    m.sequence.forEach((tileId, index) => {
      const onTimer = setTimeout(() => {
        m.activeTile = tileId;
        renderMemoryOnly();
      }, offset);
      m.timers.push(onTimer);

      const offTimer = setTimeout(() => {
        m.activeTile = null;
        renderMemoryOnly();
        // After last tile, switch to input
        if (index === m.sequence.length - 1) {
          const toInput = setTimeout(() => {
            m.phase = 'input';
            m.activeTile = null;
            renderMemoryOnly();
          }, 220);
          m.timers.push(toInput);
        }
      }, offset + stepMs);
      m.timers.push(offTimer);

      offset += stepMs + gapMs;
    });
  }

  function handleMemoryTileClick(tileId) {
    const m = state.memory;
    if (m.phase !== 'input') return;
    const expected = m.sequence[m.inputIndex];

    // brief flash
    m.activeTile = tileId;
    renderMemoryOnly();
    const flashOff = setTimeout(() => {
      // only clear if still same phase/tile
      if (state.memory.activeTile === tileId) {
        state.memory.activeTile = null;
      }
    }, 160);
    m.timers.push(flashOff);

    if (tileId === expected) {
      m.inputIndex += 1;
      if (m.inputIndex >= m.sequence.length) {
        // round complete
        if (m.level > m.best) m.best = m.level;
        m.phase = 'success';
        m.activeTile = null;
        renderMemoryOnly();
        // Submit completed level as score
        submitScore('memory', m.level).catch(() => {});
        if (m.level < MEMORY_MAX_LEVEL) {
          const t = setTimeout(() => {
            // Only continue if still on success phase and on memory route
            if (state.memory.phase === 'success' && state.route === 'game-memory') {
              nextMemoryRound();
            }
          }, 900);
          m.timers.push(t);
        }
      } else {
        // wait a tiny bit so flash is visible then re-render for progress
        const t = setTimeout(() => {
          if (state.memory.phase === 'input' && state.route === 'game-memory') {
            state.memory.activeTile = null;
            renderMemoryOnly();
          }
        }, 160);
        m.timers.push(t);
      }
    } else {
      // fail
      const completed = Math.max(0, m.level - 1);
      if (completed > m.best) m.best = completed;
      m.phase = 'fail';
      renderMemoryOnly();
      if (completed > 0) submitScore('memory', completed).catch(() => {});
      const t = setTimeout(() => {
        if (state.memory.phase === 'fail') {
          state.memory.activeTile = null;
          renderMemoryOnly();
        }
      }, 260);
      m.timers.push(t);
    }
  }
  // --------------------------------------------------
  // Target Focus game
  // --------------------------------------------------
  const TARGET_ROUND_SECONDS = 30;
  const TARGET_LIFETIME_MS = 1100;
  const TARGET_SPAWN_INTERVAL_MS = 1250;

  function clearTargetTimers() {
    if (state.target.timerId !== null) {
      clearInterval(state.target.timerId);
      state.target.timerId = null;
    }
    if (state.target.spawnId !== null) {
      clearInterval(state.target.spawnId);
      state.target.spawnId = null;
    }
    state.target.targets.forEach(t => {
      if (t.expireTimer) clearTimeout(t.expireTimer);
    });
  }

  function resetTarget() {
    clearTargetTimers();
    const best = state.target.bestScore;
    state.target.phase = 'idle';
    state.target.score = 0;
    state.target.hits = 0;
    state.target.misses = 0;
    state.target.wrong = 0;
    state.target.timeLeft = TARGET_ROUND_SECONDS;
    state.target.duration = TARGET_ROUND_SECONDS;
    state.target.targets = [];
    state.target.nextId = 1;
    state.target.bestScore = best;
  }

  function renderTargetGame() {
    const t = state.target;
    let arenaContent = '';
    let actions = '';
    let hud = '';

    if (t.phase === 'idle') {
      arenaContent = `
        <div class="arena-message">
          <p class="arena-message-title">Нажмите «Начать раунд»</p>
          <p class="arena-message-text">Зелёные круги — правильные цели. Красные квадраты — ловушки. У вас 30 секунд.</p>
        </div>
      `;
      actions = `<button type="button" class="btn btn-primary" id="targetStartBtn">Начать раунд</button>`;
    } else if (t.phase === 'playing') {
      hud = `
        <div class="target-hud">
          <div class="target-stats">
            <span class="target-stat">Очки <strong>${t.score}</strong></span>
            <span class="target-stat">Попадания <strong>${t.hits}</strong></span>
            <span class="target-stat">Ошибки <strong>${t.wrong}</strong></span>
            <span class="target-stat">Пропущено <strong>${t.misses}</strong></span>
          </div>
          <div class="target-timer ${t.timeLeft <= 5 ? 'is-low' : ''}" aria-live="off">${t.timeLeft} с</div>
        </div>
      `;
      arenaContent = `
        ${t.targets.map(target => `
          <button type="button"
            class="target ${target.good ? 'is-good' : 'is-bad'}"
            data-target-id="${target.id}"
            style="left: ${target.x}px; top: ${target.y}px;"
            aria-label="${target.good ? 'Правильная цель' : 'Ловушка'}">
            <span class="target-inner" aria-hidden="true"></span>
          </button>
        `).join('')}
      `;
    } else if (t.phase === 'result') {
      const total = t.hits + t.wrong;
      const accuracy = total > 0 ? Math.round((t.hits / total) * 100) : 0;
      arenaContent = `
        <div class="result-block">
          <p class="result-label">Раунд завершён</p>
          <p class="result-main">${t.score}<span class="unit">очков</span></p>
          <p class="result-note">${escapeHtml(targetComment(accuracy, t.hits, t.wrong))}</p>
          <div class="result-stats">
            <div class="result-stat">
              <span class="result-stat-value">${t.hits}</span>
              <span class="result-stat-label">Попадания</span>
            </div>
            <div class="result-stat">
              <span class="result-stat-value">${t.wrong}</span>
              <span class="result-stat-label">Ошибки</span>
            </div>
            <div class="result-stat">
              <span class="result-stat-value">${t.misses}</span>
              <span class="result-stat-label">Пропущено</span>
            </div>
            <div class="result-stat">
              <span class="result-stat-value">${accuracy}%</span>
              <span class="result-stat-label">Точность</span>
            </div>
            <div class="result-stat">
              <span class="result-stat-value">${t.bestScore ?? '—'}</span>
              <span class="result-stat-label">Лучший счёт</span>
            </div>
          </div>
        </div>
      `;
      actions = `
        <button type="button" class="btn btn-primary" id="targetStartBtn">Ещё раз</button>
        <button type="button" class="btn btn-secondary" id="targetResetBtn">Сбросить лучший счёт</button>
      `;
    }

    return `
      <div class="page page-game">
        <div class="game-shell">
          <button type="button" class="game-back" data-go="games">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 12H5M11 6L5 12L11 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            Ко всем играм
          </button>

          <div class="game-panel">
            <div class="game-panel-header">
              <h1 class="game-panel-title">Точный выбор</h1>
              <p class="game-panel-desc">Нажимайте на зелёные круги и не трогайте красные квадраты. Счёт зависит от попаданий и точности.</p>
            </div>
            <div class="game-stage">
              <div style="width:100%;">
                ${hud}
                <div class="target-arena ${t.phase === 'playing' ? '' : 'is-idle'}" id="targetArena" aria-label="Игровое поле">
                  ${arenaContent}
                </div>
                <div class="game-actions">
                  ${actions}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function targetComment(accuracy, hits, wrong) {
    if (accuracy >= 90 && hits >= 8) return 'Отличная точность и скорость.';
    if (accuracy >= 75) return 'Хороший результат. Почти не было ошибок.';
    if (wrong > hits) return 'Слишком много нажатий на ловушки. Будьте внимательнее.';
    return 'Неплохо. Попробуйте набрать больше очков.';
  }

  function spawnTarget() {
    const t = state.target;
    if (t.phase !== 'playing') return;
    const arena = document.getElementById('targetArena');
    if (!arena) return;

    const rect = arena.getBoundingClientRect();
    const size = 56;
    const pad = 8;
    const maxX = Math.max(pad, rect.width - size - pad);
    const maxY = Math.max(pad, rect.height - size - pad);
    const x = pad + Math.random() * (maxX - pad);
    const y = pad + Math.random() * (maxY - pad);
    const good = Math.random() < 0.72; // more good targets than traps

    const target = {
      id: t.nextId++,
      good,
      x,
      y,
      expireTimer: null,
    };
    t.targets.push(target);
    renderTargetArenaOnly();

    target.expireTimer = setTimeout(() => {
      const idx = t.targets.findIndex(x => x.id === target.id);
      if (idx !== -1) {
        t.targets.splice(idx, 1);
        if (good) t.misses += 1;
        if (state.route === 'game-target' && t.phase === 'playing') {
          renderTargetArenaOnly();
          updateTargetHud();
        }
      }
    }, TARGET_LIFETIME_MS);
  }

  function hitTarget(id) {
    const t = state.target;
    if (t.phase !== 'playing') return;
    const idx = t.targets.findIndex(x => x.id === id);
    if (idx === -1) return;
    const target = t.targets[idx];
    t.targets.splice(idx, 1);
    if (target.expireTimer) clearTimeout(target.expireTimer);

    if (target.good) {
      t.hits += 1;
      t.score += 10;
    } else {
      t.wrong += 1;
      t.score = Math.max(0, t.score - 5);
    }
    renderTargetArenaOnly();
    updateTargetHud();
  }

  function startTargetRound() {
    clearTargetTimers();
    state.target.phase = 'playing';
    state.target.score = 0;
    state.target.hits = 0;
    state.target.wrong = 0;
    state.target.misses = 0;
    state.target.timeLeft = TARGET_ROUND_SECONDS;
    state.target.targets = [];
    state.target.nextId = 1;
    render();

    spawnTarget();

    state.target.spawnId = setInterval(() => {
      spawnTarget();
    }, TARGET_SPAWN_INTERVAL_MS);

    state.target.timerId = setInterval(() => {
      state.target.timeLeft -= 1;
      if (state.target.timeLeft <= 0) {
        endTargetRound();
      } else {
        updateTargetHud();
      }
    }, 1000);
  }

  function endTargetRound() {
    clearTargetTimers();
    state.target.phase = 'result';
    state.target.timeLeft = 0;
    if (state.target.bestScore === null || state.target.score > state.target.bestScore) {
      state.target.bestScore = state.target.score;
    }
    render();
    submitScore('target', state.target.score).catch(() => {});
  }

  function renderTargetArenaOnly() {
    const arena = document.getElementById('targetArena');
    if (!arena || state.route !== 'game-target') return;
    const t = state.target;
    arena.innerHTML = t.targets.map(target => `
      <button type="button"
        class="target ${target.good ? 'is-good' : 'is-bad'}"
        data-target-id="${target.id}"
        style="left: ${target.x}px; top: ${target.y}px;"
        aria-label="${target.good ? 'Правильная цель' : 'Ловушка'}">
        <span class="target-inner" aria-hidden="true"></span>
      </button>
    `).join('');
  }

  function updateTargetHud() {
    const t = state.target;
    if (state.route !== 'game-target' || t.phase !== 'playing') return;
    const hud = document.querySelector('.target-hud');
    if (!hud) return;
    hud.innerHTML = `
      <div class="target-stats">
        <span class="target-stat">Очки <strong>${t.score}</strong></span>
        <span class="target-stat">Попадания <strong>${t.hits}</strong></span>
        <span class="target-stat">Ошибки <strong>${t.wrong}</strong></span>
        <span class="target-stat">Пропущено <strong>${t.misses}</strong></span>
      </div>
      <div class="target-timer ${t.timeLeft <= 5 ? 'is-low' : ''}" aria-live="off">${t.timeLeft} с</div>
    `;
  }
  // --------------------------------------------------
  // New games — generators and shared helpers
  // --------------------------------------------------
  const QUIZ_SIZE = 15;
  const QUIZ_POINTS = 10;
  const PF_SHAPES = ['circle', 'square', 'triangle', 'diamond'];
  const PF_COLORS = ['red', 'blue', 'green', 'yellow'];

  const QUIZ_CONFIG = {
    number: {
      route: 'game-number-logic',
      gameKey: 'number_logic',
      title: 'Числовая логика',
      desc: 'Найдите пропущенное число в последовательности. 15 заданий, четыре варианта ответа и объяснение после каждого выбора.',
    },
    pattern: {
      route: 'game-pattern-finder',
      gameKey: 'pattern_finder',
      title: 'Найди закономерность',
      desc: 'Найдите пропущенную клетку в сетке фигур. 15 заданий, четыре варианта ответа, закономерности по форме, цвету, количеству и повороту.',
    },
  };

  const WORDS_BY_LENGTH = {
    short: ['школа', 'урок', 'друг', 'книга', 'город', 'утро', 'вечер', 'ранец', 'двор', 'стол', 'окно', 'мечта', 'светло'],
    medium: ['учитель', 'ученик', 'кабинет', 'домашка', 'решение', 'история', 'пятница', 'суббота', 'зарядка', 'гарант'],
    long: ['расписание', 'математика', 'литература', 'тренировка', 'результат', 'внимание', 'перемена', 'портфель', 'прогулка'],
  };

  function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function shuffle(array) {
    const result = array.slice();
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = result[i];
      result[i] = result[j];
      result[j] = tmp;
    }
    return result;
  }

  function sample(array, count) {
    return shuffle(array).slice(0, Math.min(count, array.length));
  }

  function pick(array) {
    return array[Math.floor(Math.random() * array.length)];
  }

  function numericOptions(answer, spread) {
    const options = [answer];
    const step = Math.max(1, Math.abs(spread) || 1);
    const deltas = shuffle([step, -step, step + 1, -(step + 1), 1, -1, 2, -2]);
    deltas.forEach(delta => {
      const value = answer + delta;
      if (options.length < 4 && Number.isInteger(value) && value >= -20 && !options.includes(value)) {
        options.push(value);
      }
    });
    let guard = 0;
    while (options.length < 4 && guard < 100) {
      const value = answer + randInt(1, 20);
      if (!options.includes(value)) options.push(value);
      guard += 1;
    }
    const shuffled = shuffle(options);
    return { options: shuffled, answerIndex: shuffled.indexOf(answer) };
  }

  function makeNumberQuestion(index) {
    const tier = index < 5 ? 1 : (index < 10 ? 2 : 3);
    let terms;
    let explanation;

    if (tier === 1) {
      const start = randInt(1, 15);
      const step = randInt(2, 9);
      terms = Array.from({ length: 5 }, (_, i) => start + i * step);
      explanation = `Это арифметическая прогрессия: каждое следующее число больше предыдущего на ${step}.`;
    } else if (tier === 2 && Math.random() < 0.5) {
      const base = randInt(2, 7);
      terms = Array.from({ length: 5 }, (_, i) => (base + i) * (base + i));
      explanation = `Здесь записаны квадраты чисел от ${base} до ${base + 4}.`;
    } else if (tier === 2) {
      const start = randInt(1, 6);
      terms = Array.from({ length: 5 }, (_, i) => start * (2 ** i));
      explanation = 'Каждое следующее число в два раза больше предыдущего.';
    } else if (Math.random() < 0.5) {
      const a = randInt(1, 5);
      const b = randInt(2, 8);
      terms = [a, b];
      for (let i = 2; i < 5; i += 1) terms.push(terms[i - 1] + terms[i - 2]);
      explanation = 'Каждое число равно сумме двух предыдущих.';
    } else {
      const start = randInt(1, 12);
      const a = randInt(2, 6);
      const b = randInt(3, 9);
      terms = [start, start + a, start + a + b, start + 2 * a + b, start + 2 * a + 2 * b];
      explanation = `Прибавление чередуется: +${a}, +${b}, +${a}, +${b}.`;
    }

    const hidden = randInt(1, 3);
    const answer = terms[hidden];
    const visible = terms.slice();
    visible[hidden] = null;
    const spread = Math.max(1, Math.abs(terms[1] - terms[0]));
    const variants = numericOptions(answer, spread);
    return {
      terms: visible,
      hidden,
      answer,
      options: variants.options,
      answerIndex: variants.answerIndex,
      explanation,
    };
  }

  function cellKey(cell) {
    return `${cell.shape}|${cell.color}|${cell.count}|${cell.rotation}`;
  }

  function makePatternQuestion(index) {
    const tier = index < 5 ? 1 : (index < 10 ? 2 : 3);
    const shapeOffset = randInt(0, 3);
    const colorOffset = randInt(0, 3);
    const cells = [];

    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        let shape;
        let color;
        let count = 1;
        let rotation = 0;
        if (tier === 1) {
          shape = PF_SHAPES[(shapeOffset + col) % 4];
          color = PF_COLORS[(colorOffset + row) % 4];
        } else if (tier === 2) {
          shape = PF_SHAPES[(shapeOffset + row) % 4];
          color = PF_COLORS[(colorOffset + col) % 4];
        } else {
          shape = PF_SHAPES[(shapeOffset + row + col) % 4];
          color = PF_COLORS[(colorOffset + 2 * col + row) % 4];
          count = ((row + col) % 3) + 1;
          rotation = (col * 90) % 360;
        }
        cells.push({ shape, color, count, rotation });
      }
    }

    const missing = randInt(0, 8);
    const answer = cells[missing];
    cells[missing] = null;

    const variants = [
      { ...answer, shape: PF_SHAPES[(PF_SHAPES.indexOf(answer.shape) + 1) % 4] },
      { ...answer, color: PF_COLORS[(PF_COLORS.indexOf(answer.color) + 1) % 4] },
      { ...answer, count: (answer.count % 3) + 1 },
      { ...answer, rotation: (answer.rotation + 90) % 360 },
    ];
    const options = [answer];
    shuffle(variants).forEach(variant => {
      if (options.length < 4 && !options.some(o => cellKey(o) === cellKey(variant))) options.push(variant);
    });
    let guard = 0;
    while (options.length < 4 && guard < 20) {
      const variant = { ...answer, shape: pick(PF_SHAPES), color: pick(PF_COLORS) };
      if (!options.some(o => cellKey(o) === cellKey(variant))) options.push(variant);
      guard += 1;
    }
    const shuffled = shuffle(options);

    const explanation = tier === 1
      ? 'Форма меняется по столбцам, цвет — по строкам.'
      : (tier === 2
        ? 'Форма меняется по строкам, цвет — по столбцам.'
        : 'Форма, цвет, число точек и поворот меняются по строкам и столбцам.');

    return {
      cells,
      missing,
      answer,
      options: shuffled,
      answerIndex: shuffled.findIndex(o => cellKey(o) === cellKey(answer)),
      explanation,
    };
  }

  function makeMathQuestion(index) {
    const tier = index < 5 ? 1 : (index < 10 ? 2 : 3);
    let a;
    let b;
    let op;
    let answer;

    if (tier === 1) {
      op = Math.random() < 0.5 ? '+' : '−';
      a = randInt(2, 20);
      b = randInt(1, 20);
      if (op === '−' && b > a) { const tmp = a; a = b; b = tmp; }
      answer = op === '+' ? a + b : a - b;
    } else if (tier === 2) {
      op = '×';
      a = randInt(2, 9);
      b = randInt(2, 9);
      answer = a * b;
    } else if (Math.random() < 0.6) {
      op = '÷';
      b = randInt(2, 9);
      answer = randInt(2, 12);
      a = b * answer;
    } else {
      op = Math.random() < 0.5 ? '+' : '×';
      a = randInt(10, 30);
      b = randInt(3, 12);
      answer = op === '+' ? a + b : a * b;
    }
    return { text: `${a} ${op} ${b} = ?`, answer };
  }

  function scrambleWord(word) {
    let letters = shuffle(word.split(''));
    let guard = 0;
    while (letters.join('') === word && word.length > 1 && guard < 20) {
      letters = shuffle(word.split(''));
      guard += 1;
    }
    return letters;
  }

  function makeWordList() {
    const shortWords = WORDS_BY_LENGTH.short.filter(w => w.length >= 4 && w.length <= 5 && /^[а-яё]+$/i.test(w));
    const mediumWords = WORDS_BY_LENGTH.medium.filter(w => w.length >= 6 && w.length <= 7 && /^[а-яё]+$/i.test(w));
    const longWords = WORDS_BY_LENGTH.long.filter(w => w.length >= 8 && w.length <= 10 && /^[а-яё]+$/i.test(w));
    return [
      ...sample(shortWords, 4),
      ...sample(mediumWords, 3),
      ...sample(longWords, 3),
    ];
  }

  function resetQuizState(quiz) {
    quiz.phase = 'idle';
    quiz.questions = [];
    quiz.index = 0;
    quiz.correct = 0;
    quiz.score = 0;
    quiz.selected = null;
    quiz.answered = false;
  }

  function gamePageHtml(title, description, stageHtml) {
    return `
      <div class="page page-game">
        <div class="game-shell">
          <button type="button" class="game-back" data-go="games">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 12H5M11 6L5 12L11 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            Ко всем играм
          </button>

          <div class="game-panel">
            <div class="game-panel-header">
              <h1 class="game-panel-title">${escapeHtml(title)}</h1>
              <p class="game-panel-desc">${escapeHtml(description)}</p>
            </div>
            <div class="game-stage">
              <div style="width:100%;">
                ${stageHtml}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderPatternCell(cell, extraClass) {
    if (!cell) return `<div class="pf-cell is-missing ${extraClass || ''}">?</div>`;
    const dots = Array.from({ length: cell.count }, () => '<i aria-hidden="true"></i>').join('');
    return `
      <div class="pf-cell ${extraClass || ''}">
        <span class="pf-figure ${cell.shape} ${cell.color}" style="transform: rotate(${cell.rotation}deg)">${dots}</span>
      </div>
    `;
  }

  function quizStageHtml(kind) {
    const config = QUIZ_CONFIG[kind];
    const quiz = kind === 'number' ? state.numberLogic : state.patternFinder;

    if (quiz.phase === 'idle') {
      return `
        <div class="arena-message">
          <p class="arena-message-title">15 заданий подряд</p>
          <p class="arena-message-text">${escapeHtml(config.desc)} Завершить сессию можно в любой момент, перейдя к другим играм.</p>
        </div>
        <div class="game-actions">
          <button type="button" class="btn btn-primary" data-quiz-start="${kind}">Начать</button>
        </div>
      `;
    }

    if (quiz.phase === 'result') {
      return `
        <div class="result-block">
          <p class="result-label">Сессия завершена</p>
          <p class="result-main">${quiz.score}<span class="unit">очков</span></p>
          <p class="result-note">Правильных ответов: ${quiz.correct} из ${QUIZ_SIZE}.</p>
          <div class="result-stats">
            <div class="result-stat">
              <span class="result-stat-value">${quiz.correct}</span>
              <span class="result-stat-label">Верно</span>
            </div>
            <div class="result-stat">
              <span class="result-stat-value">${quiz.best ?? '—'}</span>
              <span class="result-stat-label">Лучший счёт</span>
            </div>
          </div>
        </div>
        <div class="game-actions">
          <button type="button" class="btn btn-primary" data-quiz-start="${kind}">Ещё раз</button>
        </div>
      `;
    }

    const question = quiz.questions[quiz.index];
    let questionHtml;
    if (kind === 'number') {
      questionHtml = `
        <p class="quiz-question-text">Какое число пропущено?</p>
        <div class="number-terms">
          ${question.terms.map(term => `<span class="number-term ${term === null ? 'is-hidden' : ''}">${term === null ? '?' : escapeHtml(String(term))}</span>`).join('')}
        </div>
      `;
    } else {
      questionHtml = `
        <p class="quiz-question-text">Какая фигура должна стоять на месте «?»?</p>
        <div class="pattern-grid">
          ${question.cells.map(cell => renderPatternCell(cell)).join('')}
        </div>
      `;
    }

    const optionsHtml = question.options.map((option, index) => {
      let classes = 'quiz-option';
      if (quiz.answered) {
        if (index === question.answerIndex) classes += ' is-correct';
        else if (index === quiz.selected) classes += ' is-wrong';
      }
      const content = kind === 'number'
        ? escapeHtml(String(option))
        : renderPatternCell(option);
      return `<button type="button" class="${classes}" data-quiz-option="${index}" ${quiz.answered ? 'disabled' : ''}>${content}</button>`;
    }).join('');

    return `
      <div class="quiz-progress">Вопрос ${quiz.index + 1} из ${QUIZ_SIZE} · Очков ${quiz.score}</div>
      ${questionHtml}
      <div class="quiz-options">${optionsHtml}</div>
      ${quiz.answered ? `
        <div class="quiz-explanation">
          <p><strong>${quiz.selected === question.answerIndex ? 'Верно.' : 'Неверно.'}</strong> ${escapeHtml(question.explanation)}</p>
          <button type="button" class="btn btn-primary btn-sm" data-quiz-next="${kind}">Дальше</button>
        </div>
      ` : ''}
    `;
  }

  function renderQuizGame(kind) {
    const config = QUIZ_CONFIG[kind];
    return gamePageHtml(config.title, config.desc, `<div id="quizStage">${quizStageHtml(kind)}</div>`);
  }

  function updateQuizStage(kind) {
    const route = QUIZ_CONFIG[kind].route;
    if (state.route !== route) return;
    const stage = document.getElementById('quizStage');
    if (!stage) { render(); return; }
    stage.innerHTML = quizStageHtml(kind);
  }

  function startQuiz(kind) {
    const quiz = kind === 'number' ? state.numberLogic : state.patternFinder;
    resetQuizState(quiz);
    quiz.phase = 'playing';
    quiz.questions = Array.from({ length: QUIZ_SIZE }, (_, index) => (
      kind === 'number' ? makeNumberQuestion(index) : makePatternQuestion(index)
    ));
    updateQuizStage(kind);
  }

  function answerQuiz(kind, optionIndex) {
    const quiz = kind === 'number' ? state.numberLogic : state.patternFinder;
    if (quiz.phase !== 'playing' || quiz.answered) return;
    const question = quiz.questions[quiz.index];
    if (!question || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= question.options.length) return;
    quiz.selected = optionIndex;
    quiz.answered = true;
    if (optionIndex === question.answerIndex) {
      quiz.correct += 1;
      quiz.score += QUIZ_POINTS;
    }
    updateQuizStage(kind);
  }

  function advanceQuiz(kind) {
    const quiz = kind === 'number' ? state.numberLogic : state.patternFinder;
    if (quiz.phase !== 'playing' || !quiz.answered) return;
    quiz.index += 1;
    quiz.selected = null;
    quiz.answered = false;
    if (quiz.index >= QUIZ_SIZE) {
      quiz.phase = 'result';
      if (quiz.best === null || quiz.score > quiz.best) quiz.best = quiz.score;
      updateQuizStage(kind);
      submitScore(QUIZ_CONFIG[kind].gameKey, quiz.score).catch(() => {});
      return;
    }
    updateQuizStage(kind);
  }

  function mathHudHtml() {
    const m = state.mathRush;
    return `
      <div class="target-stats">
        <span class="target-stat">Очки <strong>${m.score}</strong></span>
        <span class="target-stat">Верно <strong>${m.correct}</strong></span>
        <span class="target-stat">Ошибки <strong>${m.wrong}</strong></span>
        <span class="target-stat">Пропущено <strong>${m.skipped}</strong></span>
      </div>
      <div class="target-timer ${m.timeLeft <= 10 ? 'is-low' : ''}" id="mathTimer" aria-live="off">${m.timeLeft} с</div>
    `;
  }

  function mathStageHtml() {
    const m = state.mathRush;
    if (m.phase === 'idle') {
      return `
        <div class="arena-message">
          <p class="arena-message-title">60 секунд на счёт</p>
          <p class="arena-message-text">Решайте примеры на сложение, вычитание, умножение и деление. За верный ответ — 10 очков и бонус за серию. Пропуск не даёт очков.</p>
        </div>
        <div class="game-actions">
          <button type="button" class="btn btn-primary" data-math-start>Начать</button>
        </div>
      `;
    }
    if (m.phase === 'result') {
      const total = m.correct + m.wrong + m.skipped;
      return `
        <div class="result-block">
          <p class="result-label">Время вышло</p>
          <p class="result-main">${m.score}<span class="unit">очков</span></p>
          <p class="result-note">Решено верно ${m.correct} из ${total} примеров.</p>
          <div class="result-stats">
            <div class="result-stat"><span class="result-stat-value">${m.correct}</span><span class="result-stat-label">Верно</span></div>
            <div class="result-stat"><span class="result-stat-value">${m.wrong}</span><span class="result-stat-label">Ошибки</span></div>
            <div class="result-stat"><span class="result-stat-value">${m.skipped}</span><span class="result-stat-label">Пропуски</span></div>
            <div class="result-stat"><span class="result-stat-value">${m.best ?? '—'}</span><span class="result-stat-label">Лучший счёт</span></div>
          </div>
        </div>
        <div class="game-actions">
          <button type="button" class="btn btn-primary" data-math-start>Ещё раз</button>
        </div>
      `;
    }
    return `
      <div class="target-hud" id="mathHud">${mathHudHtml()}</div>
      <p class="math-question" id="mathQuestion">${escapeHtml(m.question ? m.question.text : '')}</p>
      <p class="math-feedback" id="mathFeedback">${escapeHtml(m.feedback)}</p>
      <input class="math-input" id="mathAnswerInput" type="number" inputmode="numeric" placeholder="Ваш ответ" autocomplete="off" aria-label="Ответ на пример">
      <div class="game-actions">
        <button type="button" class="btn btn-primary" data-math-check>Проверить</button>
        <button type="button" class="btn btn-secondary" data-math-skip>Пропустить</button>
      </div>
    `;
  }

  function renderMathRushGame() {
    return gamePageHtml('Математический спринт', 'Решайте как можно больше примеров за 60 секунд. Сложность растёт: от сложения и вычитания к умножению и делению.', `<div id="mathStage">${mathStageHtml()}</div>`);
  }

  function updateMathStage() {
    if (state.route !== 'game-math-rush') return;
    const stage = document.getElementById('mathStage');
    if (!stage) { render(); return; }
    stage.innerHTML = mathStageHtml();
    const input = document.getElementById('mathAnswerInput');
    if (input) input.focus();
  }

  function updateMathHud() {
    if (state.route !== 'game-math-rush') return;
    const hud = document.getElementById('mathHud');
    if (hud) hud.innerHTML = mathHudHtml();
  }

  function clearMathTimer() {
    clearInterval(state.mathRush.timerId);
    state.mathRush.timerId = null;
  }

  function startMathRush() {
    const m = state.mathRush;
    clearMathTimer();
    m.phase = 'playing';
    m.timeLeft = 60;
    m.correct = 0;
    m.wrong = 0;
    m.skipped = 0;
    m.score = 0;
    m.streak = 0;
    m.feedback = '';
    m.question = makeMathQuestion(0);
    updateMathStage();
    m.timerId = setInterval(() => {
      m.timeLeft -= 1;
      if (m.timeLeft <= 0) finishMathRush();
      else updateMathHud();
    }, 1000);
  }

  function nextMathQuestion() {
    const m = state.mathRush;
    const index = m.correct + m.wrong + m.skipped;
    m.question = makeMathQuestion(index);
    const questionEl = document.getElementById('mathQuestion');
    if (questionEl) questionEl.textContent = m.question.text;
    updateMathHud();
  }

  function checkMathAnswer() {
    const m = state.mathRush;
    if (m.phase !== 'playing') return;
    const input = document.getElementById('mathAnswerInput');
    const raw = input ? input.value.trim() : '';
    if (raw === '' || !Number.isFinite(Number(raw))) return;
    if (Number(raw) === m.question.answer) {
      m.streak += 1;
      m.correct += 1;
      m.score += QUIZ_POINTS + Math.min(m.streak - 1, 5) * 2;
      m.feedback = 'Верно!';
    } else {
      m.streak = 0;
      m.wrong += 1;
      m.score = Math.max(0, m.score - 3);
      m.feedback = `Неверно. Правильный ответ: ${m.question.answer}.`;
    }
    const feedbackEl = document.getElementById('mathFeedback');
    if (feedbackEl) feedbackEl.textContent = m.feedback;
    if (input) input.value = '';
    nextMathQuestion();
    const nextInput = document.getElementById('mathAnswerInput');
    if (nextInput) nextInput.focus();
  }

  function skipMathQuestion() {
    const m = state.mathRush;
    if (m.phase !== 'playing') return;
    m.streak = 0;
    m.skipped += 1;
    m.feedback = 'Пропущено. Следующий пример.';
    nextMathQuestion();
    const feedbackEl = document.getElementById('mathFeedback');
    if (feedbackEl) feedbackEl.textContent = m.feedback;
  }

  function finishMathRush() {
    const m = state.mathRush;
    clearMathTimer();
    if (m.phase !== 'playing') return;
    m.phase = 'result';
    m.timeLeft = 0;
    if (m.best === null || m.score > m.best) m.best = m.score;
    updateMathStage();
    submitScore('math_rush', m.score).catch(() => {});
  }

  function wordStageHtml() {
    const w = state.wordScramble;
    if (w.phase === 'idle') {
      return `
        <div class="arena-message">
          <p class="arena-message-title">90 секунд на слова</p>
          <p class="arena-message-text">Из перемешанных букв соберите слово. Длина слов растёт: от коротких к длинным. Подсказка стоит 3 очка.</p>
        </div>
        <div class="game-actions">
          <button type="button" class="btn btn-primary" data-word-start>Начать</button>
        </div>
      `;
    }
    if (w.phase === 'result') {
      return `
        <div class="result-block">
          <p class="result-label">Сессия завершена</p>
          <p class="result-main">${w.score}<span class="unit">очков</span></p>
          <p class="result-note">Собрано слов: ${w.correct} из ${w.words.length}.</p>
          <div class="result-stats">
            <div class="result-stat"><span class="result-stat-value">${w.correct}</span><span class="result-stat-label">Слов</span></div>
            <div class="result-stat"><span class="result-stat-value">${w.best ?? '—'}</span><span class="result-stat-label">Лучший счёт</span></div>
          </div>
        </div>
        <div class="game-actions">
          <button type="button" class="btn btn-primary" data-word-start>Ещё раз</button>
        </div>
      `;
    }
    return `
      <div class="word-hud">
        <span>Слово ${w.index + 1} из ${w.words.length}</span>
        <span class="word-hud-score">Очки ${w.score}</span>
        <span class="target-timer ${w.timeLeft <= 10 ? 'is-low' : ''}" id="wordTimer">${w.timeLeft} с</span>
      </div>
      <p class="quiz-question-text">Соберите слово из букв:</p>
      <div class="word-letters">
        ${w.scrambled.map(letter => `<span class="word-letter">${escapeHtml(letter)}</span>`).join('')}
      </div>
      <p class="word-feedback" id="wordFeedback">${escapeHtml(w.feedback)}</p>
      <input class="word-input" id="wordInput" type="text" placeholder="Ваше слово" autocomplete="off" aria-label="Собранное слово">
      <div class="game-actions">
        <button type="button" class="btn btn-primary" data-word-check>Проверить</button>
        <button type="button" class="btn btn-secondary" data-word-hint ${w.hintUsed ? 'disabled' : ''}>Подсказка (−3)</button>
      </div>
    `;
  }

  function renderWordScrambleGame() {
    return gamePageHtml('Собери слово', 'За 90 секунд восстановите слова из перемешанных букв. Сложность растёт по длине слова, подсказка уменьшает счёт.', `<div id="wordStage">${wordStageHtml()}</div>`);
  }

  function updateWordStage() {
    if (state.route !== 'game-word-scramble') return;
    const stage = document.getElementById('wordStage');
    if (!stage) { render(); return; }
    stage.innerHTML = wordStageHtml();
    const input = document.getElementById('wordInput');
    if (input) input.focus();
  }

  function clearWordTimer() {
    clearInterval(state.wordScramble.timerId);
    state.wordScramble.timerId = null;
  }

  function startWordScramble() {
    const w = state.wordScramble;
    clearWordTimer();
    w.phase = 'playing';
    w.timeLeft = 90;
    w.words = makeWordList();
    w.index = 0;
    w.correct = 0;
    w.score = 0;
    w.hintUsed = false;
    w.feedback = '';
    w.scrambled = scrambleWord(w.words[0] || '');
    updateWordStage();
    w.timerId = setInterval(() => {
      w.timeLeft -= 1;
      if (w.timeLeft <= 0) finishWordScramble();
      else {
        const timer = document.getElementById('wordTimer');
        if (timer) {
          timer.textContent = `${w.timeLeft} с`;
          timer.classList.toggle('is-low', w.timeLeft <= 10);
        }
      }
    }, 1000);
  }

  function checkWordAnswer() {
    const w = state.wordScramble;
    if (w.phase !== 'playing') return;
    const input = document.getElementById('wordInput');
    const guess = input ? input.value.trim().toLowerCase() : '';
    if (!guess) return;
    const word = w.words[w.index] || '';
    if (guess === word.toLowerCase()) {
      w.correct += 1;
      w.score += w.hintUsed ? QUIZ_POINTS - 3 : QUIZ_POINTS;
      w.index += 1;
      w.hintUsed = false;
      if (w.index >= w.words.length) {
        finishWordScramble();
        return;
      }
      w.scrambled = scrambleWord(w.words[w.index] || '');
      w.feedback = 'Верно. Следующее слово:';
      updateWordStage();
      return;
    }
    w.feedback = 'Не подходит. Попробуйте ещё раз.';
    const feedback = document.getElementById('wordFeedback');
    if (feedback) feedback.textContent = w.feedback;
    if (input) { input.value = ''; input.focus(); }
  }

  function useWordHint() {
    const w = state.wordScramble;
    if (w.phase !== 'playing' || w.hintUsed) return;
    w.hintUsed = true;
    w.score = Math.max(0, w.score - 3);
    const word = w.words[w.index] || '';
    w.feedback = `Подсказка: первая буква «${word.charAt(0)}», всего ${word.length} букв.`;
    updateWordStage();
  }

  function finishWordScramble() {
    const w = state.wordScramble;
    clearWordTimer();
    if (w.phase !== 'playing') return;
    w.phase = 'result';
    w.timeLeft = 0;
    if (w.best === null || w.score > w.best) w.best = w.score;
    updateWordStage();
    submitScore('word_scramble', w.score).catch(() => {});
  }

  // --------------------------------------------------
  // Teacher area
  // --------------------------------------------------
  function teacherAccessDenied() {
    return `
      <div class="page">
        <div class="panel"><div class="panel-body">
          <p class="empty-text" style="max-width:none;">Доступ только для учителей. Войдите через портал учителя.</p>
          <p><a class="btn btn-secondary btn-sm" href="#/teacher-auth">Портал учителя</a></p>
        </div></div>
      </div>
    `;
  }

  function formatGameValue(game, value) {
    if (value === null || value === undefined || value === '') return '—';
    if (game === 'reaction') return `${value} мс`;
    if (game === 'memory') return `ур. ${value}`;
    return `${value} очков`;
  }

  function renderTeacherHub() {
    if (!isTeacherRole(state.user)) return teacherAccessDenied();
    const cards = [
      { route: 'teacher-stats', icon: '📊', title: 'Личная статистика', desc: 'Игры, рекорды, средние баллы, история и достижения.' },
      { route: 'teacher-leaderboard', icon: '🏆', title: 'Рейтинг учителей', desc: 'Отдельная таблица только для учителей. Ученики в ней не участвуют.' },
      { route: 'teacher-training', icon: '📚', title: 'Личные тренировки', desc: 'Словари и вопросы с ответами. Приватные наборы для практики.' },
      { route: 'teacher-notes', icon: '📝', title: 'Заметки', desc: 'Планы уроков и идеи с автоматическим сохранением.' },
      { route: 'teacher-tools', icon: '🧰', title: 'Инструменты', desc: 'Генератор чисел, выбор имени, таймер, секундомер, колесо.' },
      { route: 'present', icon: '▶️', title: 'Режим показа', desc: 'Выберите игру, откройте её на весь экран и переключайтесь между участниками.' },
    ];
    return `
      <div class="page page-teacher">
        ${renderPageHeader(
          'Учитель',
          'Личный кабинет',
          'Игры, тренировки и инструменты для вас — без классов, домашних заданий и приглашений.',
          renderMetaDate()
        )}
        <div class="teacher-grid">
          ${cards.map(c => `
            <a class="teacher-card" href="#/${c.route}" data-route-link="${c.route}">
              <span class="teacher-card-icon" aria-hidden="true">${c.icon}</span>
              <h2 class="teacher-card-title">${escapeHtml(c.title)}</h2>
              <p class="teacher-card-desc">${escapeHtml(c.desc)}</p>
              <span class="teacher-card-arrow" aria-hidden="true">→</span>
            </a>
          `).join('')}
        </div>
        ${renderThresholdNote()}
      </div>
    `;
  }

  function loadTeacherStats() {
    if (!state.user) return;
    state.teacher.statsLoading = true;
    state.teacher.statsError = null;
    if (state.route === 'teacher-stats') render();
    apiFetch('/api/teacher?resource=stats', { method: 'GET' }).then(data => {
      state.teacher.stats = data;
      state.teacher.statsLoading = false;
      if (state.route === 'teacher-stats') render();
    }).catch(e => {
      state.teacher.statsLoading = false;
      state.teacher.statsError = e.message || 'Не удалось загрузить статистику.';
      if (state.route === 'teacher-stats') render();
    });
  }

  function renderTeacherStatsPage() {
    if (!isTeacherRole(state.user)) return teacherAccessDenied();
    const t = state.teacher;
    const s = t.stats || {};
    const best = Object.entries(s.best || {});
    const average = s.average || {};
    const achievements = s.achievements || [];
    const progress = s.progress || [];
    const history = s.history || [];
    const unlocked = achievements.filter(a => a.unlocked).length;

    return `
      <div class="page page-teacher">
        ${renderPageHeader(
          'Учитель',
          'Личная статистика',
          'Только ваши игры и результаты — без данных классов и домашних заданий.',
          renderMetaDate()
        )}
        <div style="margin-bottom:20px;display:flex;gap:12px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="btn btn-ghost btn-sm" id="refreshTeacherStatsBtn">Обновить</button>
          <a class="btn btn-secondary btn-sm" href="#/teacher">Кабинет учителя</a>
        </div>
        ${t.statsLoading ? `<div class="panel"><p class="info-empty">Загружаем статистику…</p></div>` : ''}
        ${t.statsError ? `<div class="form-message error">${escapeHtml(t.statsError)}</div>` : ''}
        <div class="teacher-summary">
          <div><span>Всего игр</span><strong>${Number(s.totalGames) || 0}</strong></div>
          <div><span>Рекордов</span><strong>${best.length}</strong></div>
          <div><span>Достижений</span><strong>${unlocked}/${achievements.length}</strong></div>
          <div><span>Любимая игра</span><strong>${escapeHtml(GAME_LABELS[s.favoriteGame] || '—')}</strong></div>
        </div>
        <section class="panel" style="margin-top:20px;">
          <div class="panel-header"><div><h2 class="panel-title">Лучшие и средние результаты</h2><p class="panel-subtitle">По каждой игре отдельно</p></div></div>
          <div class="panel-body">
            ${best.length ? `<div class="teacher-score-grid">${best.map(([game, value]) => `
              <div class="teacher-score-item">
                <span>${escapeHtml(GAME_LABELS[game] || game)}</span>
                <strong>${escapeHtml(formatGameValue(game, value))}</strong>
                <small>среднее: ${escapeHtml(formatGameValue(game, average[game]))}</small>
              </div>
            `).join('')}</div>` : `<p class="info-empty">Сыграйте в игру, чтобы появилась статистика.</p>`}
          </div>
        </section>
        <section class="panel" style="margin-top:20px;">
          <div class="panel-header"><div><h2 class="panel-title">Достижения</h2><p class="panel-subtitle">Открываются за личные результаты</p></div></div>
          <div class="panel-body">
            <div class="achievement-grid">
              ${achievements.length ? achievements.map(a => `
                <div class="achievement ${a.unlocked ? 'is-unlocked' : ''}">
                  <span class="achievement-badge">${a.unlocked ? '★' : '○'}</span>
                  <div><strong>${escapeHtml(a.title)}</strong><p>${escapeHtml(a.description)}</p></div>
                </div>
              `).join('') : `<p class="info-empty">Список достижений появится после загрузки.</p>`}
            </div>
          </div>
        </section>
        <section class="panel" style="margin-top:20px;">
          <div class="panel-header"><div><h2 class="panel-title">Прогресс за 14 дней</h2><p class="panel-subtitle">Количество игр по дням</p></div></div>
          <div class="panel-body">
            <div class="teacher-progress-chart">
              ${progress.length ? progress.map(p => {
                const count = Math.max(0, Math.min(20, Number(p.games) || 0));
                return `<div class="teacher-progress-day" title="${escapeHtml(p.date)}: ${count} игр"><span style="height:${Math.max(4, count * 12)}%"></span><small>${escapeHtml(String(p.date).slice(5))}</small></div>`;
              }).join('') : `<p class="info-empty">Нет данных за последние 14 дней.</p>`}
            </div>
          </div>
        </section>
        <section class="panel" style="margin-top:20px;">
          <div class="panel-header"><div><h2 class="panel-title">История игр</h2><p class="panel-subtitle">Последние 50 попыток</p></div></div>
          <div class="panel-body">
            ${history.length ? `
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th>Игра</th><th>Результат</th><th>Дата</th></tr></thead>
                <tbody>${history.map(h => `
                  <tr><td>${escapeHtml(GAME_LABELS[h.game] || h.label || h.game)}</td><td>${escapeHtml(formatGameValue(h.game, h.value))}</td><td>${escapeHtml(h.played_at ? new Date(h.played_at).toLocaleString('ru-RU') : '—')}</td></tr>
                `).join('')}</tbody>
              </table></div>
            ` : `<p class="info-empty">История пока пуста.</p>`}
          </div>
        </section>
      </div>
    `;
  }

  function loadTeacherBoard() {
    if (!state.user) return;
    state.teacher.boardLoading = true;
    state.teacher.boardError = null;
    if (state.route === 'teacher-leaderboard') render();
    apiFetch('/api/teacher?resource=leaderboard', { method: 'GET' }).then(data => {
      state.teacher.board = data;
      state.teacher.boardLoading = false;
      if (state.route === 'teacher-leaderboard') render();
    }).catch(e => {
      state.teacher.boardLoading = false;
      state.teacher.boardError = e.message || 'Не удалось загрузить рейтинг учителей.';
      if (state.route === 'teacher-leaderboard') render();
    });
  }

  function renderTeacherBoardCard(title, meta, rows, formatScore) {
    return `
      <section class="leaderboard-card">
        <div class="leaderboard-card-header">
          <h2 class="leaderboard-card-title">${escapeHtml(title)}</h2>
          <p class="leaderboard-card-meta">${escapeHtml(meta)}</p>
        </div>
        ${(!rows || !rows.length) ? `<p class="leaderboard-empty">Пока нет результатов учителей.</p>` : `
          <ol class="leaderboard-list">
            ${rows.map((r, i) => `
              <li class="leaderboard-row">
                <span class="leaderboard-rank">${r.rank || i + 1}</span>
                ${renderAvatar(r.name, 'is-small')}
                <div>
                  <p class="leaderboard-name">${escapeHtml(r.name || 'Учитель')}</p>
                  <p class="leaderboard-class">${Number(r.achievements) ? `${r.achievements} достижений` : 'Учитель'}</p>
                </div>
                <span class="leaderboard-score">${escapeHtml(formatScore(r))}</span>
              </li>
            `).join('')}
          </ol>
        `}
      </section>
    `;
  }

  function renderTeacherLeaderboardPage() {
    if (!isTeacherRole(state.user)) return teacherAccessDenied();
    const t = state.teacher;
    const b = t.board || {};
    const games = b.games || {};
    const personal = b.personal || {};
    const overallPoints = (p) => `${Math.round(Number(p.points) || 0)} б.`;
    const personalText = personal.overall_rank
      ? `Вы №${personal.overall_rank} в общем рейтинге · ${overallPoints(personal)}`
      : 'Ваш результат пока не попал в рейтинг.';

    return `
      <div class="page page-leaderboard">
        ${renderPageHeader(
          'Учитель',
          'Рейтинг учителей',
          'Отдельная таблица только для аккаунтов учителей. Результаты учеников здесь не показываются.',
          renderMetaDate()
        )}
        <div style="margin-bottom:20px;display:flex;gap:12px;flex-wrap:wrap;align-items:center;">
          <div class="user-pill"><span class="user-pill-dot" aria-hidden="true"></span><span>${escapeHtml(personalText)}</span></div>
          <button type="button" class="btn btn-ghost btn-sm" id="refreshTeacherBoardBtn">Обновить</button>
        </div>
        ${t.boardLoading ? `<div class="panel"><p class="info-empty">Загружаем рейтинг…</p></div>` : ''}
        ${t.boardError ? `<div class="form-message error">${escapeHtml(t.boardError)}</div>` : ''}
        ${renderTeacherBoardCard('Общий рейтинг', 'Нормализованные очки + достижения', b.overall || [], overallPoints)}
        <div class="leaderboard-grid">
          ${renderTeacherBoardCard('Скорость реакции', 'Меньше мс — лучше', games.reaction || [], r => `${r.best_value} мс`)}
          ${renderTeacherBoardCard('Последовательность', 'Больше уровень — лучше', games.memory || [], r => `ур. ${r.best_value}`)}
          ${renderTeacherBoardCard('Точный выбор', 'Больше очков — лучше', games.target || [], r => `${r.best_value} очков`)}
          ${renderTeacherBoardCard('Числовая логика', 'Больше очков — лучше', games.number_logic || [], r => `${r.best_value} очков`)}
          ${renderTeacherBoardCard('Математический спринт', 'Больше очков — лучше', games.math_rush || [], r => `${r.best_value} очков`)}
          ${renderTeacherBoardCard('Собери слово', 'Больше очков — лучше', games.word_scramble || [], r => `${r.best_value} очков`)}
          ${renderTeacherBoardCard('Найди закономерность', 'Больше очков — лучше', games.pattern_finder || [], r => `${r.best_value} очков`)}
        </div>
      </div>
    `;
  }

  function loadTeacherNotes() {
    if (!state.user) return;
    state.teacher.notesLoading = true;
    state.teacher.notesError = null;
    if (state.route === 'teacher-notes') render();
    apiFetch('/api/teacher?resource=notes', { method: 'GET' }).then(data => {
      state.teacher.notes = data.notes || [];
      if (!state.teacher.notes.some(n => n.id === state.teacher.activeNoteId)) {
        state.teacher.activeNoteId = state.teacher.notes[0]?.id || null;
      }
      state.teacher.notesLoading = false;
      if (state.route === 'teacher-notes') render();
    }).catch(e => {
      state.teacher.notesLoading = false;
      state.teacher.notesError = e.message || 'Не удалось загрузить заметки.';
      if (state.route === 'teacher-notes') render();
    });
  }

  function renderTeacherNotesPage() {
    if (!isTeacherRole(state.user)) return teacherAccessDenied();
    const t = state.teacher;
    const notes = t.notes || [];
    const active = notes.find(n => n.id === t.activeNoteId) || notes[0] || null;
    return `
      <div class="page page-teacher">
        ${renderPageHeader('Учитель', 'Личные заметки', 'Планы уроков и идеи. Заметки видны только вам и сохраняются автоматически.', renderMetaDate())}
        <div class="notes-layout">
          <aside class="notes-list panel">
            <div class="panel-header"><div><h2 class="panel-title">Заметки</h2><p class="panel-subtitle">${notes.length} шт.</p></div></div>
            <div class="panel-body">
              <button type="button" class="btn btn-primary btn-sm" id="teacherNoteNew">Новая заметка</button>
              ${t.notesLoading ? `<p class="info-empty">Загрузка…</p>` : ''}
              ${t.notesError ? `<p class="form-message error">${escapeHtml(t.notesError)}</p>` : ''}
              <div class="teacher-note-items">
                ${notes.map(n => `
                  <button type="button" class="teacher-note-item ${active && n.id === active.id ? 'is-active' : ''}" data-teacher-note-id="${escapeHtml(n.id)}">
                    <strong>${escapeHtml(n.title || 'Без названия')}</strong>
                    <small>${n.updated_at ? new Date(n.updated_at).toLocaleDateString('ru-RU') : ''}</small>
                  </button>
                `).join('')}
              </div>
            </div>
          </aside>
          <section class="panel notes-editor">
            ${active ? `
              <div class="panel-header"><div><h2 class="panel-title">Редактор</h2><p class="panel-subtitle" id="noteSaveStatus">${escapeHtml(t.noteStatus || 'Изменения сохраняются автоматически')}</p></div></div>
              <div class="panel-body form-stack">
                <div><label class="field-label" for="noteTitle">Заголовок</label><input class="field-input" id="noteTitle" type="text" maxlength="200" value="${escapeHtml(active.title || '')}"></div>
                <div><label class="field-label" for="noteBody">Текст</label><textarea class="field-input field-textarea" id="noteBody" rows="16" maxlength="20000">${escapeHtml(active.body || '')}</textarea></div>
                <div class="form-actions">
                  <button type="button" class="btn btn-danger btn-sm" id="teacherNoteDelete">Удалить</button>
                  <a class="btn btn-secondary btn-sm" href="#/teacher">К кабинету</a>
                </div>
              </div>
            ` : `
              <div class="panel-body"><p class="info-empty">Заметок пока нет. Нажмите «Новая заметка».</p></div>
            `}
          </section>
        </div>
      </div>
    `;
  }

  function normalizeTeacherQuizAnswers(item) {
    const options = Array.isArray(item && item.options) ? item.options : [];
    const raw = item && Object.prototype.hasOwnProperty.call(item, 'answers') ? item.answers : item ? item.answer : null;
    let indices = [];
    if (Array.isArray(raw)) {
      indices = raw.map(v => Number(v)).filter(v => Number.isInteger(v) && v >= 0 && v < options.length);
    } else if (Number.isInteger(raw)) {
      if (raw >= 0 && raw < options.length) indices = [raw];
    } else if (typeof raw === 'string') {
      const idx = options.indexOf(raw);
      if (idx >= 0) indices = [idx];
    }
    return Array.from(new Set(indices));
  }

  function syncTeacherSetDraft(force) {
    const t = state.teacher;
    const editing = (t.sets || []).find(s => s.id === t.editingSetId) || null;
    const key = (editing ? editing.id : 'new') + ':' + (editing ? editing.updated_at || '' : '');
    if (!force && t.draftReady && t.draftKey === key) return;
    t.draftKey = key;
    t.draftReady = true;
    t.draftKind = editing ? (editing.kind || 'vocabulary') : (t.draftKind || 'vocabulary');
    if (editing && editing.kind === 'quiz') {
      const items = Array.isArray(editing.items) && editing.items.length ? editing.items : [];
      t.draftQuiz = items.map(item => {
        const options = Array.isArray(item.options) && item.options.length ? item.options : ['', ''];
        const answers = normalizeTeacherQuizAnswers(item);
        return {
          question: String(item.question || ''),
          options: options.map((opt, idx) => ({ text: String(opt || ''), correct: answers.includes(idx) }))
        };
      });
      if (!t.draftQuiz.length) t.draftQuiz = [{ question: '', options: [{ text: '', correct: false }, { text: '', correct: false }] }];
    } else if (editing && editing.kind === 'vocabulary') {
      const items = Array.isArray(editing.items) && editing.items.length ? editing.items : [];
      t.draftVocab = items.map(item => ({ term: String(item.term || ''), definition: String(item.definition || '') }));
      if (!t.draftVocab.length) t.draftVocab = [{ term: '', definition: '' }];
    } else {
      if (!Array.isArray(t.draftVocab) || !t.draftVocab.length) t.draftVocab = [{ term: '', definition: '' }];
      if (!Array.isArray(t.draftQuiz) || !t.draftQuiz.length) t.draftQuiz = [{ question: '', options: [{ text: '', correct: false }, { text: '', correct: false }] }];
    }
  }

  function collectTeacherSetItems(kind) {
    if (kind === 'vocabulary') {
      const rows = Array.from(document.querySelectorAll('[data-vocab-row]'));
      const items = rows.map(row => {
        const term = String(row.querySelector('[data-vocab-term]')?.value || '').trim().slice(0, 200);
        const definition = String(row.querySelector('[data-vocab-def]')?.value || '').trim().slice(0, 1000);
        return { term, definition };
      }).filter(item => item.term || item.definition);
      if (!items.length) throw new Error('Добавьте хотя бы одно слово.');
      if (items.length > 100) throw new Error('Максимум 100 элементов в наборе.');
      items.forEach((item, idx) => {
        if (!item.term || !item.definition) throw new Error(`Заполните слово и перевод в строке ${idx + 1}.`);
      });
      return items;
    }

    const cards = Array.from(document.querySelectorAll('[data-quiz-question]'));
    const items = cards.map((card) => {
      const question = String(card.querySelector('[data-quiz-question-text]')?.value || '').trim().slice(0, 500);
      const optionRows = Array.from(card.querySelectorAll('[data-quiz-option]'));
      const options = [];
      const answers = [];
      optionRows.forEach((row) => {
        const text = String(row.querySelector('[data-quiz-option-text]')?.value || '').trim().slice(0, 300);
        const correct = Boolean(row.querySelector('[data-quiz-option-correct]')?.checked);
        if (!text && !correct) return;
        const idx = options.length;
        options.push(text);
        if (correct) answers.push(idx);
      });
      return { question, options, answers };
    }).filter(item => item.question || item.options.length || item.answers.length);

    if (!items.length) throw new Error('Добавьте хотя бы один вопрос.');
    if (items.length > 100) throw new Error('Максимум 100 элементов в наборе.');
    items.forEach((item, idx) => {
      if (!item.question) throw new Error(`Введите текст вопроса №${idx + 1}.`);
      if (item.options.length < 2) throw new Error(`В вопросе №${idx + 1} нужно минимум 2 варианта ответа.`);
      if (item.options.some(opt => !opt)) throw new Error(`Заполните все варианты ответа в вопросе №${idx + 1} или удалите пустые.`);
      if (item.options.length > 8) throw new Error(`В вопросе №${idx + 1} не более 8 вариантов.`);
      if (!item.answers.length) throw new Error(`Отметьте правильный ответ в вопросе №${idx + 1}.`);
    });
    // Store as answer:number for single-answer compatibility, answers:number[] when multiple.
    return items.map(item => ({
      question: item.question,
      options: item.options,
      answer: item.answers[0],
      answers: item.answers
    }));
  }

  function readTeacherDraftFromDom() {
    const t = state.teacher;
    const kindSel = document.getElementById('teacherSetKind');
    const kind = String((kindSel && kindSel.value) || t.draftKind || 'vocabulary');
    t.draftKind = kind;
    const vocabRows = Array.from(document.querySelectorAll('[data-vocab-row]'));
    if (vocabRows.length) {
      t.draftVocab = vocabRows.map(row => ({
        term: String(row.querySelector('[data-vocab-term]')?.value || ''),
        definition: String(row.querySelector('[data-vocab-def]')?.value || '')
      }));
    }
    const quizCards = Array.from(document.querySelectorAll('[data-quiz-question]'));
    if (quizCards.length) {
      t.draftQuiz = quizCards.map(card => ({
        question: String(card.querySelector('[data-quiz-question-text]')?.value || ''),
        options: Array.from(card.querySelectorAll('[data-quiz-option]')).map(row => ({
          text: String(row.querySelector('[data-quiz-option-text]')?.value || ''),
          correct: Boolean(row.querySelector('[data-quiz-option-correct]')?.checked)
        }))
      }));
    }
  }

  function renderTeacherVocabBuilder() {
    const rows = state.teacher.draftVocab || [];
    return `
      <div class="builder-block">
        <div class="builder-head"><span class="field-label">Слова</span><span class="builder-head-note">слово и перевод</span></div>
        <div class="builder-list" id="vocabBuilder">
          ${rows.map((row, idx) => `
            <div class="builder-row vocab-row" data-vocab-row="${idx}">
              <span class="builder-index">${idx + 1}</span>
              <input class="field-input" data-vocab-term type="text" maxlength="200" placeholder="Слово / термин" value="${escapeHtml(row.term || '')}">
              <input class="field-input" data-vocab-def type="text" maxlength="1000" placeholder="Перевод / определение" value="${escapeHtml(row.definition || '')}">
              <button type="button" class="btn btn-ghost btn-sm builder-remove" data-vocab-remove="${idx}" aria-label="Удалить слово" title="Удалить" ${rows.length === 1 ? 'disabled' : ''}>✕</button>
            </div>
          `).join('')}
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="addVocabRow">+ Добавить слово</button>
      </div>
    `;
  }

  function renderTeacherQuizBuilder() {
    const questions = state.teacher.draftQuiz || [];
    return `
      <div class="builder-block">
        <div class="builder-head"><span class="field-label">Вопросы</span><span class="builder-head-note">отметьте один или несколько правильных ответов</span></div>
        <div class="builder-list" id="quizBuilder">
          ${questions.map((q, qIdx) => `
            <div class="builder-question" data-quiz-question="${qIdx}">
              <div class="builder-question-head">
                <label class="field-label" for="quizQ${qIdx}">Вопрос ${qIdx + 1}</label>
                <button type="button" class="btn btn-ghost btn-sm builder-remove" data-quiz-remove="${qIdx}" aria-label="Удалить вопрос" title="Удалить вопрос" ${questions.length === 1 ? 'disabled' : ''}>Удалить</button>
              </div>
              <input class="field-input" id="quizQ${qIdx}" data-quiz-question-text type="text" maxlength="500" placeholder="Введите вопрос" value="${escapeHtml(q.question || '')}">
              <div class="builder-options">
                ${(q.options || []).map((opt, oIdx) => `
                  <div class="builder-option" data-quiz-option="${oIdx}">
                    <label class="builder-check" title="Правильный ответ">
                      <input type="checkbox" data-quiz-option-correct ${opt.correct ? 'checked' : ''}>
                      <span class="builder-check-ui" aria-hidden="true"></span>
                    </label>
                    <input class="field-input" data-quiz-option-text type="text" maxlength="200" placeholder="Вариант ${oIdx + 1}" value="${escapeHtml(opt.text || '')}">
                    <button type="button" class="btn btn-ghost btn-sm builder-remove" data-quiz-option-remove="${qIdx}:${oIdx}" aria-label="Удалить вариант" title="Удалить вариант" ${(q.options || []).length <= 2 ? 'disabled' : ''}>✕</button>
                  </div>
                `).join('')}
              </div>
              <button type="button" class="btn btn-ghost btn-sm" data-quiz-add-option="${qIdx}">+ Добавить вариант</button>
            </div>
          `).join('')}
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="addQuizQuestion">+ Добавить вопрос</button>
      </div>
    `;
  }

  function renderTeacherTrainingPage() {
    if (!isTeacherRole(state.user)) return teacherAccessDenied();
    const t = state.teacher;
    const sets = t.sets || [];
    const editing = sets.find(s => s.id === t.editingSetId) || null;
    syncTeacherSetDraft(false);
    const kind = editing ? editing.kind : (t.draftKind || 'vocabulary');
    const practice = t.practice;
    const item = practice ? practice.items[practice.index] : null;

    return `
      <div class="page page-teacher">
        ${renderPageHeader('Учитель', 'Личные тренировки', 'Создавайте словари и вопросы с ответами, тренируйтесь по сохранённым материалам. Всё приватно.', renderMetaDate())}
        <div class="teacher-training-layout">
          <section class="panel">
            <div class="panel-header"><div><h2 class="panel-title">${editing ? 'Изменить набор' : 'Новый набор'}</h2><p class="panel-subtitle">${editing ? escapeHtml(editing.title) : 'Словарь или вопросы'}</p></div></div>
            <div class="panel-body">
              <form class="form-stack" id="teacherSetForm">
                <div><label class="field-label" for="teacherSetTitle">Название</label><input class="field-input" id="teacherSetTitle" type="text" maxlength="200" required value="${escapeHtml(editing ? editing.title : '')}"></div>
                <div><label class="field-label" for="teacherSetDescription">Описание</label><input class="field-input" id="teacherSetDescription" type="text" maxlength="500" value="${escapeHtml(editing ? editing.description || '' : '')}"></div>
                <div><label class="field-label" for="teacherSetKind">Тип</label>
                  <select class="class-select" id="teacherSetKind" ${editing ? 'disabled' : ''}>
                    <option value="vocabulary" ${kind === 'vocabulary' ? 'selected' : ''}>Словарь</option>
                    <option value="quiz" ${kind === 'quiz' ? 'selected' : ''}>Вопросы и ответы</option>
                  </select>
                  ${editing ? '<p class="field-hint">Тип существующего набора менять нельзя.</p>' : ''}
                </div>
                ${kind === 'quiz' ? renderTeacherQuizBuilder() : renderTeacherVocabBuilder()}
                <div class="form-actions">
                  <button type="submit" class="btn btn-primary btn-sm">${editing ? 'Сохранить' : 'Создать'}</button>
                  ${editing ? `<button type="button" class="btn btn-secondary btn-sm" id="teacherSetCancel">Отмена</button>` : ''}
                </div>
              </form>
            </div>
          </section>

          <section class="panel">
            <div class="panel-header"><div><h2 class="panel-title">Мои наборы</h2><p class="panel-subtitle">${sets.length} шт.</p></div></div>
            <div class="panel-body">
              ${t.setsLoading ? `<p class="info-empty">Загрузка…</p>` : ''}
              ${t.setsError ? `<p class="form-message error">${escapeHtml(t.setsError)}</p>` : ''}
              ${sets.length ? `<div class="teacher-set-list">${sets.map(s => `
                <div class="teacher-set-item">
                  <div><strong>${escapeHtml(s.title)}</strong><small>${s.kind === 'quiz' ? 'Вопросы' : 'Словарь'} · ${(s.items || []).length} элементов</small>${s.description ? `<p>${escapeHtml(s.description)}</p>` : ''}</div>
                  <div class="teacher-set-actions">
                    <button type="button" class="btn btn-ghost btn-sm" data-teacher-practice-start="${escapeHtml(s.id)}">Тренироваться</button>
                    <button type="button" class="btn btn-ghost btn-sm" data-teacher-set-edit="${escapeHtml(s.id)}">Изменить</button>
                    <button type="button" class="btn btn-ghost btn-sm" data-teacher-set-delete="${escapeHtml(s.id)}">Удалить</button>
                  </div>
                </div>
              `).join('')}</div>` : `<p class="info-empty">Наборов пока нет.</p>`}
            </div>
          </section>
        </div>

        <section class="panel" style="margin-top:20px;">
          <div class="panel-header"><div><h2 class="panel-title">Практика</h2><p class="panel-subtitle">${practice ? escapeHtml(GAME_LABELS[practice.title] || practice.title || 'Набор') : 'Выберите набор выше'}</p></div></div>
          <div class="panel-body">
            ${practice && item ? `
              <div class="teacher-practice">
                <p class="practice-counter">${practice.index + 1} / ${practice.items.length} · верно: ${practice.correct}</p>
                ${practice.kind === 'vocabulary' ? `
                  <p class="practice-question">${escapeHtml(item.term)}</p>
                  ${practice.revealed ? `<p class="practice-answer">${escapeHtml(item.definition)}</p>` : `<button type="button" class="btn btn-secondary" data-teacher-practice-reveal>Показать перевод</button>`}
                ` : `
                  <p class="practice-question">${escapeHtml(item.question)}</p>
                  <div class="practice-options practice-options-multi">
                    ${item.options.map((opt, idx) => {
                      const correctSet = (practice.correctSet || []);
                      const picked = (practice.picked || []).includes(idx);
                      const isCorrect = correctSet.includes(idx);
                      let cls = 'btn btn-secondary practice-option-btn';
                      if (practice.revealed) {
                        if (isCorrect) cls += ' is-correct';
                        else if (picked) cls += ' is-wrong';
                      } else if (picked) {
                        cls += ' is-selected';
                      }
                      return `
                        <button type="button" class="${cls}" data-teacher-practice-option="${idx}">
                          <span class="practice-option-mark" aria-hidden="true">${practice.revealed ? (isCorrect ? '✓' : (picked ? '•' : '')) : (picked ? '✓' : '')}</span>
                          <span class="practice-option-text">${escapeHtml(opt)}</span>
                        </button>
                      `;
                    }).join('')}
                  </div>
                  ${!practice.revealed ? `<div class="form-actions"><button type="button" class="btn btn-primary btn-sm" data-teacher-practice-check>Проверить</button></div>` : `<p class="practice-answer">${(practice.correctSet || []).length > 1 ? 'Правильные ответы: ' : 'Правильный ответ: '}${escapeHtml((practice.correctSet || []).map(i => item.options[i]).join(', '))}</p>`}
                `}
                <div class="form-actions">
                  ${practice.revealed ? `<button type="button" class="btn btn-primary" data-teacher-practice-next>${practice.index + 1 >= practice.items.length ? 'Завершить' : 'Дальше'}</button>` : ''}
                  <button type="button" class="btn btn-ghost btn-sm" data-teacher-practice-stop>Выйти</button>
                </div>
              </div>
            ` : `<p class="info-empty">Нажмите «Тренироваться» у любого набора.</p>`}
          </div>
        </section>
      </div>
    `;
  }

  function loadTeacherSets() {
    if (!state.user) return;
    state.teacher.setsLoading = true;
    state.teacher.setsError = null;
    if (state.route === 'teacher-training') render();
    apiFetch('/api/teacher?resource=sets', { method: 'GET' }).then(data => {
      state.teacher.sets = data.sets || [];
      state.teacher.setsLoading = false;
      if (state.route === 'teacher-training') render();
    }).catch(e => {
      state.teacher.setsLoading = false;
      state.teacher.setsError = e.message || 'Не удалось загрузить наборы.';
      if (state.route === 'teacher-training') render();
    });
  }

  function splitToolNames(raw, fallback) {
    const list = String(raw || '').split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
    return list.length ? list.slice(0, 100) : (fallback || ['Участник']);
  }

  function teacherWheelGradient(names) {
    const colors = ['#1F6A5A', '#B4544A', '#A06A2C', '#5C676C', '#2E7D5B', '#7A8488'];
    const list = splitToolNames(names, ['Участник']);
    const step = 360 / list.length;
    return `conic-gradient(${list.map((_, i) => `${colors[i % colors.length]} ${(i * step).toFixed(2)}deg ${((i + 1) * step).toFixed(2)}deg`).join(',')})`;
  }

  function formatStopwatch(ms) {
    const total = Math.max(0, Math.floor(ms / 10));
    const minutes = String(Math.floor(total / 6000)).padStart(2, '0');
    const seconds = String(Math.floor(total / 100) % 60).padStart(2, '0');
    const hundredths = String(total % 100).padStart(2, '0');
    return `${minutes}:${seconds}.${hundredths}`;
  }

  function renderTeacherToolsPage() {
    if (!isTeacherRole(state.user)) return teacherAccessDenied();
    const t = state.teacher.tools;
    const wheelNames = splitToolNames(t.wheelNames, ['Участник']);
    return `
      <div class="page page-teacher">
        ${renderPageHeader('Учитель', 'Инструменты', 'Шесть простых инструментов для урока. Класс и аккаунты учеников не нужны.', renderMetaDate())}
        <div class="teacher-tools-grid">
          <section class="panel tool-card">
            <div class="panel-header"><div><h2 class="panel-title">Случайное число</h2><p class="panel-subtitle">Диапазон по вашим настройкам</p></div></div>
            <div class="panel-body form-stack">
              <div class="tool-inline"><label class="field-label" for="toolNumberMin">От</label><input class="field-input" id="toolNumberMin" type="number" value="${escapeHtml(t.min)}"></div>
              <div class="tool-inline"><label class="field-label" for="toolNumberMax">До</label><input class="field-input" id="toolNumberMax" type="number" value="${escapeHtml(t.max)}"></div>
              <button type="button" class="btn btn-primary" data-tool-action="number">Сгенерировать</button>
              <p class="tool-result" id="toolNumberResult">${t.lastNumber === null ? '—' : escapeHtml(String(t.lastNumber))}</p>
            </div>
          </section>

          <section class="panel tool-card">
            <div class="panel-header"><div><h2 class="panel-title">Выбор ученика</h2><p class="panel-subtitle">Список имён, по одному на строку</p></div></div>
            <div class="panel-body form-stack">
              <textarea class="field-input field-textarea" id="toolNames" rows="5">${escapeHtml(t.names)}</textarea>
              <button type="button" class="btn btn-primary" data-tool-action="name">Выбрать</button>
              <p class="tool-result" id="toolNameResult">${t.pickedName ? escapeHtml(t.pickedName) : '—'}</p>
            </div>
          </section>

          <section class="panel tool-card">
            <div class="panel-header"><div><h2 class="panel-title">Таймер</h2><p class="panel-subtitle">Обратный отсчёт</p></div></div>
            <div class="panel-body form-stack">
              <div class="tool-inline"><label class="field-label" for="toolCountdownSeconds">Секунд</label><input class="field-input" id="toolCountdownSeconds" type="number" min="1" max="86400" value="${escapeHtml(t.countdownSeconds)}"></div>
              <p class="tool-result" id="toolCountdownDisplay">${formatStopwatch(t.countdownLeft * 1000)}</p>
              <div class="form-actions">
                <button type="button" class="btn btn-primary btn-sm" data-tool-action="countdown-start">${t.countdownRunning ? 'Пауза' : 'Старт'}</button>
                <button type="button" class="btn btn-secondary btn-sm" data-tool-action="countdown-reset">Сброс</button>
              </div>
            </div>
          </section>

          <section class="panel tool-card">
            <div class="panel-header"><div><h2 class="panel-title">Секундомер</h2><p class="panel-subtitle">Точность до 0,01 с</p></div></div>
            <div class="panel-body form-stack">
              <p class="tool-result" id="toolStopwatchDisplay">${formatStopwatch(t.stopwatchMs)}</p>
              <div class="form-actions">
                <button type="button" class="btn btn-primary btn-sm" data-tool-action="stopwatch-start">${t.stopwatchRunning ? 'Пауза' : 'Старт'}</button>
                <button type="button" class="btn btn-secondary btn-sm" data-tool-action="stopwatch-reset">Сброс</button>
              </div>
            </div>
          </section>

          <section class="panel tool-card">
            <div class="panel-header"><div><h2 class="panel-title">Случайный выбор</h2><p class="panel-subtitle">Один вариант из списка</p></div></div>
            <div class="panel-body form-stack">
              <input class="field-input" id="toolChoices" type="text" value="${escapeHtml(t.choices)}" placeholder="Вариант1,Вариант2">
              <button type="button" class="btn btn-primary" data-tool-action="choice">Выбрать</button>
              <p class="tool-result" id="toolChoiceResult">${t.pickedChoice ? escapeHtml(t.pickedChoice) : '—'}</p>
            </div>
          </section>

          <section class="panel tool-card">
            <div class="panel-header"><div><h2 class="panel-title">Колесо выбора</h2><p class="panel-subtitle">${wheelNames.length} секторов</p></div></div>
            <div class="panel-body form-stack">
              <input class="field-input" id="toolWheelNames" type="text" value="${escapeHtml(t.wheelNames)}" placeholder="Имя1,Имя2,Имя3">
              <button type="button" class="btn btn-primary" data-tool-action="wheel">Крутить</button>
              <div class="teacher-wheel"><div class="teacher-wheel-disc" id="wheelDisc" style="background:${teacherWheelGradient(t.wheelNames)};transform:rotate(${t.wheelRotation}deg);"><span class="teacher-wheel-pointer" aria-hidden="true"></span></div></div>
              <p class="tool-result" id="toolWheelResult">${t.wheelResult ? escapeHtml(t.wheelResult) : '—'}</p>
            </div>
          </section>
        </div>
        <p><a class="btn btn-secondary btn-sm" href="#/teacher">К кабинету учителя</a></p>
      </div>
    `;
  }

  function renderPresentationChooser() {
    if (!isTeacherRole(state.user)) return teacherAccessDenied();
    const cards = Object.keys(PRESENTATION_GAMES).map(gameKey => `
      <a class="teacher-card" href="#/present/${gameKey}">
        <span class="teacher-card-icon" aria-hidden="true">▶️</span>
        <h2 class="teacher-card-title">${escapeHtml(presentationGameLabel(gameKey))}</h2>
        <p class="teacher-card-desc">Открыть игру в режиме показа: крупные элементы и несколько участников на одном устройстве.</p>
        <span class="teacher-card-arrow" aria-hidden="true">→</span>
      </a>
    `).join('');
    return `
      <div class="page page-teacher">
        ${renderPageHeader(
          'Режим показа',
          'Выбор игры',
          'Выберите игру для показа на экране. Во время игры можно переключиться на другую игру без выхода.',
          renderMetaDate()
        )}
        <div class="teacher-grid">${cards}</div>
        <p><a class="btn btn-secondary btn-sm" href="#/teacher">К кабинету учителя</a></p>
      </div>
    `;
  }

  function renderPresentationControls() {
    const currentGame = currentPresentationGame();
    const gameOptions = Object.keys(PRESENTATION_GAMES).map(gameKey => `
      <option value="${gameKey}" ${gameKey === currentGame ? 'selected' : ''}>${escapeHtml(presentationGameLabel(gameKey))}</option>
    `).join('');
    return `
      <div class="presentation-controls" aria-label="Управление режимом показа">
        <label class="presentation-game-picker">
          <span>Игра</span>
          <select class="class-select" data-present-game aria-label="Игра в режиме показа">
            ${gameOptions}
          </select>
        </label>
        <span class="presentation-participant">Участник <strong>${state.presentParticipant}</strong></span>
        <button type="button" class="btn btn-sm" data-present-action="fullscreen">Полный экран</button>
        <button type="button" class="btn btn-sm" data-present-action="next">Следующий участник</button>
        <button type="button" class="btn btn-sm" data-present-action="restart">Заново</button>
        <button type="button" class="btn btn-sm" data-present-action="exit">Выйти</button>
      </div>
    `;
  }

  function stopCountdownTimer() {
    if (state.teacher.tools.countdownId) clearInterval(state.teacher.tools.countdownId);
    state.teacher.tools.countdownId = null;
    state.teacher.tools.countdownRunning = false;
  }

  function updateCountdownDisplay() {
    const el = document.getElementById('toolCountdownDisplay');
    if (el) el.textContent = formatStopwatch(state.teacher.tools.countdownLeft * 1000);
    const btn = document.querySelector('[data-tool-action="countdown-start"]');
    if (btn) btn.textContent = state.teacher.tools.countdownRunning ? 'Пауза' : 'Старт';
  }

  function startCountdownTimer() {
    const t = state.teacher.tools;
    if (t.countdownRunning) { stopCountdownTimer(); updateCountdownDisplay(); return; }
    if (t.countdownLeft <= 0) {
      const secs = Number(document.getElementById('toolCountdownSeconds')?.value || t.countdownSeconds);
      t.countdownLeft = Math.min(86400, Math.max(1, Number.isFinite(secs) ? Math.round(secs) : 300));
    }
    t.countdownRunning = true;
    t.countdownId = setInterval(() => {
      t.countdownLeft = Math.max(0, t.countdownLeft - 1);
      updateCountdownDisplay();
      if (t.countdownLeft === 0) stopCountdownTimer();
    }, 1000);
    updateCountdownDisplay();
  }

  function stopStopwatchTimer() {
    const t = state.teacher.tools;
    if (t.stopwatchId) clearInterval(t.stopwatchId);
    t.stopwatchId = null;
    t.stopwatchRunning = false;
  }

  function updateStopwatchDisplay() {
    const el = document.getElementById('toolStopwatchDisplay');
    if (el) el.textContent = formatStopwatch(state.teacher.tools.stopwatchMs);
    const btn = document.querySelector('[data-tool-action="stopwatch-start"]');
    if (btn) btn.textContent = state.teacher.tools.stopwatchRunning ? 'Пауза' : 'Старт';
  }

  function startStopwatchTimer() {
    const t = state.teacher.tools;
    if (t.stopwatchRunning) {
      t.stopwatchMs += Date.now() - t.stopwatchStartedAt;
      stopStopwatchTimer();
      updateStopwatchDisplay();
      return;
    }
    t.stopwatchRunning = true;
    t.stopwatchStartedAt = Date.now();
    t.stopwatchId = setInterval(() => {
      t.stopwatchMs += Date.now() - t.stopwatchStartedAt;
      t.stopwatchStartedAt = Date.now();
      updateStopwatchDisplay();
    }, 50);
    updateStopwatchDisplay();
  }

  async function saveActiveNote() {
    const t = state.teacher;
    const titleEl = document.getElementById('noteTitle');
    const bodyEl = document.getElementById('noteBody');
    if (!titleEl || !bodyEl || !t.activeNoteId) return;
    const noteId = t.activeNoteId;
    const title = titleEl.value.slice(0, 200) || 'Без названия';
    const body = bodyEl.value.slice(0, 20000);
    const status = document.getElementById('noteSaveStatus');
    if (status) status.textContent = 'Сохранение…';
    try {
      const data = await apiFetch('/api/teacher?resource=notes', {
        method: 'PATCH',
        body: JSON.stringify({ id: noteId, title, body })
      });
      const idx = t.notes.findIndex(n => n.id === noteId);
      if (idx >= 0) t.notes[idx] = { ...t.notes[idx], ...(data.note || {}), title, body };
      if (t.activeNoteId === noteId && status) status.textContent = 'Сохранено';
    } catch (e) {
      if (t.activeNoteId === noteId && status) status.textContent = e.message || 'Ошибка сохранения';
    }
  }

  function flushNoteSave() {
    const t = state.teacher;
    if (t.noteSaveTimer) {
      clearTimeout(t.noteSaveTimer);
      t.noteSaveTimer = null;
      saveActiveNote();
    }
  }

  function resetPresentationSession() {
    stopAllGameTimers();
    state.reaction.phase = 'idle';
    state.reaction.last = null;
    state.reaction.attempts = [];
    state.reaction.best = null;
    resetMemory(false);
    resetTarget();
    state.numberLogic = { phase: 'idle', questions: [], index: 0, correct: 0, score: 0, selected: null, answered: false, best: null };
    state.patternFinder = { phase: 'idle', questions: [], index: 0, correct: 0, score: 0, selected: null, answered: false, best: null };
    state.mathRush = { phase: 'idle', timeLeft: 60, question: null, correct: 0, wrong: 0, skipped: 0, score: 0, streak: 0, feedback: '', timerId: null, best: null };
    state.wordScramble = { phase: 'idle', timeLeft: 90, words: [], index: 0, correct: 0, score: 0, hintUsed: false, scrambled: [], feedback: '', timerId: null, best: null };
  }

  function cleanupTeacherOnLeave(prevRoute) {
    if (prevRoute === 'teacher-tools') {
      stopCountdownTimer();
      stopStopwatchTimer();
    }
    if (prevRoute === 'teacher-notes') flushNoteSave();
  }

  function handleToolAction(action) {
    const t = state.teacher.tools;
    if (action === 'number') {
      const min = Number(document.getElementById('toolNumberMin')?.value ?? t.min);
      const max = Number(document.getElementById('toolNumberMax')?.value ?? t.max);
      if (!Number.isFinite(min) || !Number.isFinite(max)) return;
      const low = Math.min(min, max);
      const high = Math.max(min, max);
      t.min = String(low);
      t.max = String(high);
      t.lastNumber = Math.floor(Math.random() * (high - low + 1)) + low;
      const el = document.getElementById('toolNumberResult');
      if (el) el.textContent = String(t.lastNumber);
      return;
    }
    if (action === 'name') {
      const names = splitToolNames(document.getElementById('toolNames')?.value ?? t.names);
      t.names = document.getElementById('toolNames')?.value ?? t.names;
      t.pickedName = names[Math.floor(Math.random() * names.length)];
      const el = document.getElementById('toolNameResult');
      if (el) el.textContent = t.pickedName;
      return;
    }
    if (action === 'countdown-start') { startCountdownTimer(); return; }
    if (action === 'countdown-reset') {
      stopCountdownTimer();
      const secs = Number(document.getElementById('toolCountdownSeconds')?.value || t.countdownSeconds);
      t.countdownSeconds = String(secs);
      t.countdownLeft = Math.min(86400, Math.max(1, Number.isFinite(secs) ? Math.round(secs) : 300));
      updateCountdownDisplay();
      return;
    }
    if (action === 'stopwatch-start') { startStopwatchTimer(); return; }
    if (action === 'stopwatch-reset') {
      stopStopwatchTimer();
      t.stopwatchMs = 0;
      updateStopwatchDisplay();
      return;
    }
    if (action === 'choice') {
      const input = document.getElementById('toolChoices')?.value ?? t.choices;
      t.choices = input;
      const choices = String(input).split(',').map(s => s.trim()).filter(Boolean);
      if (!choices.length) return;
      t.pickedChoice = choices[Math.floor(Math.random() * choices.length)];
      const el = document.getElementById('toolChoiceResult');
      if (el) el.textContent = t.pickedChoice;
      return;
    }
    if (action === 'wheel') {
      const input = document.getElementById('toolWheelNames')?.value ?? t.wheelNames;
      t.wheelNames = input;
      const names = splitToolNames(input, ['Участник']);
      const idx = Math.floor(Math.random() * names.length);
      t.wheelResult = names[idx];
      t.wheelRotation += 360 * 5 + Math.floor(Math.random() * 360);
      const disc = document.getElementById('wheelDisc');
      if (disc) {
        disc.style.transition = 'transform 2.4s cubic-bezier(.22,.7,.2,1)';
        disc.style.background = teacherWheelGradient(input);
        disc.style.transform = `rotate(${t.wheelRotation}deg)`;
      }
      const el = document.getElementById('toolWheelResult');
      if (el) el.textContent = t.wheelResult;
    }
  }

  function handlePresentationAction(action) {
    if (action === 'fullscreen') {
      const el = document.documentElement;
      if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
      return;
    }
    if (action === 'next') {
      state.presentParticipant += 1;
      resetPresentationSession();
      render();
      return;
    }
    if (action === 'restart') {
      resetPresentationSession();
      render();
      return;
    }
    if (action === 'exit') {
      state.presentation = false;
      window.location.hash = '#/teacher';
      state.route = 'teacher';
      render({ scroll: true });
    }
  }

  // --------------------------------------------------
  // Routing & rendering
  // --------------------------------------------------
  function parseRoute() {
    const hash = window.location.hash || '#/';
    const path = hash.replace(/^#\/?/, '').replace(/\/$/, '');
    state.presentation = false;
    if (path === 'present') return 'teacher-present';
    if (path.startsWith('present/')) {
      const game = path.slice('present/'.length);
      if (PRESENTATION_GAMES[game]) {
        state.presentation = true;
        return PRESENTATION_GAMES[game];
      }
    }
    if (path === 'schedule') return 'schedule';
    if (path === 'games') return 'games';
    if (path === 'games/reaction') return 'game-reaction';
    if (path === 'games/memory') return 'game-memory';
    if (path === 'games/target') return 'game-target';
    if (path === 'games/number-logic') return 'game-number-logic';
    if (path === 'games/math-rush') return 'game-math-rush';
    if (path === 'games/word-scramble') return 'game-word-scramble';
    if (path === 'games/pattern-finder') return 'game-pattern-finder';
    if (path === 'leaderboard') return 'leaderboard';
    if (path === 'chat') return 'chat';
    if (path === 'messages') return 'messages';
    if (path === 'auth') return 'auth';
    if (path === 'teacher-auth') return 'teacher-auth';
    if (path === 'teacher') return 'teacher';
    if (path === 'teacher/stats') return 'teacher-stats';
    if (path === 'teacher/leaderboard') return 'teacher-leaderboard';
    if (path === 'teacher/training') return 'teacher-training';
    if (path === 'teacher/notes') return 'teacher-notes';
    if (path === 'teacher/tools') return 'teacher-tools';
    if (path === 'teacher') return 'teacher';
    if (path === 'teacher/stats' || path === 'teacher-stats')
        return 'teacher-stats';
    if (path === 'teacher/leaderboard' || path === 'teacher-leaderboard')
        return 'teacher-leaderboard';
    if (path === 'teacher/training' || path === 'teacher-training')
        return 'teacher-training';
    if (path === 'teacher/notes' || path === 'teacher-notes')
        return 'teacher-notes';
    if (path === 'teacher/tools' || path === 'teacher-tools')
        return 'teacher-tools';
    if (path === 'admin') return 'admin';
    if (path === 'profile') return 'profile';
    return 'dashboard';
  }

  function stopAllGameTimers() {
    clearTimeout(state.reaction.timeoutId);
    state.reaction.timeoutId = null;

    clearMemoryTimers();
    clearTargetTimers();
    clearMathTimer();
    clearWordTimer();
  }

  function cleanupGameOnLeave(prevRoute) {
    if (!prevRoute || !prevRoute.startsWith('game-')) return;
    if (prevRoute === 'game-reaction') {
      clearTimeout(state.reaction.timeoutId);
      state.reaction.timeoutId = null;
      if (state.reaction.phase === 'waiting' || state.reaction.phase === 'ready') {
        state.reaction.phase = 'idle';
        state.reaction.startedAt = 0;
      }
    }
    if (prevRoute === 'game-memory') {
      clearMemoryTimers();
      if (state.memory.phase === 'showing' || state.memory.phase === 'input') {
        state.memory.phase = 'idle';
        state.memory.activeTile = null;
      }
    }
    if (prevRoute === 'game-target') {
      clearTargetTimers();
      if (state.target.phase === 'playing') {
        state.target.phase = 'idle';
        state.target.targets = [];
      }
    }
    if (prevRoute === 'game-math-rush') {
      clearMathTimer();
      if (state.mathRush.phase === 'playing') state.mathRush.phase = 'idle';
    }
    if (prevRoute === 'game-word-scramble') {
      clearWordTimer();
      if (state.wordScramble.phase === 'playing') state.wordScramble.phase = 'idle';
    }
    if (prevRoute === 'game-number-logic' || prevRoute === 'game-pattern-finder') {
      const quiz = prevRoute === 'game-number-logic' ? state.numberLogic : state.patternFinder;
      if (quiz.phase === 'playing') { quiz.phase = 'idle'; quiz.answered = false; }
    }
  }

  function renderAnnouncementsBanner() {
    if (!state.announcements || state.announcements.length === 0) return '';
    const items = state.announcements.slice(0, 3);
    return `
      <div class="announcements" aria-label="Объявления">
        ${items.map(a => `
          <div class="announcement">
            <p class="announcement-title">${escapeHtml(a.title || 'Объявление')}</p>
            <p class="announcement-body">${escapeHtml(a.body || '')}</p>
          </div>
        `).join('')}
      </div>
    `;
  }

  // Update only the announcement banner node so fetching announcements never
  // rebuilds the whole page (which looked like an unexpected reload).
  function updateAnnouncementsInPlace() {
    if (!state.user || state.route === 'auth' || state.route === 'admin') return;
    const slot = document.getElementById('announcements-slot');
    if (!slot) return;
    slot.innerHTML = renderAnnouncementsBanner();
  }

  function renderBlockedPage(info) {
    const blocked = info || { kind: 'maintenance', reason: '' };
    const isBan = blocked.kind === 'ban';
    const isPending = blocked.kind === 'pending';
    const title = isBan ? 'Аккаунт заблокирован' : (isPending ? 'Заявка учителя на проверке' : 'Приложение заблокировано');
    const lead = isBan
      ? 'Ваш аккаунт заблокирован администратором.'
      : (isPending
        ? 'Аккаунт учителя создан, но вход откроется только после подтверждения администратором.'
        : 'Приложение временно заблокировано администратором.');
    const reason = blocked.reason || (isBan
      ? 'Причина не указана. Обратитесь к администратору.'
      : (isPending
        ? 'После подтверждения войдите снова через портал учителя.'
        : 'Включён режим обслуживания. Попробуйте позже.'));
    const note = isBan
      ? 'Если вы считаете блокировку ошибочной, обратитесь к администратору.'
      : (isPending
        ? 'Это обычная проверка заявки. Ученические аккаунты не затрагиваются.'
        : 'Если вы администратор, войдите под админ-аккаунтом, чтобы отключить режим обслуживания.');
    const actionLabel = isPending ? 'К порталу учителя' : 'Попробовать другой аккаунт';

    return `
      <div class="page page-maintenance">
        ${renderPageHeader('Доступ закрыт', title, lead, renderMetaDate())}
        <div class="panel blocked-panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">${title}</h2>
              <p class="panel-subtitle">${lead}</p>
            </div>
          </div>
          <div class="panel-body">
            <p class="blocked-label">${isPending ? 'Статус заявки' : 'Причина блокировки'}</p>
            <p class="blocked-reason">${escapeHtml(reason)}</p>
            <p class="field-hint">${note}</p>
            <div class="form-actions" style="margin-top: 18px;">
              <button type="button" class="btn btn-secondary btn-sm" id="blockedDismissBtn" data-blocked-kind="${escapeHtml(blocked.kind || '')}">${actionLabel}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function render(options) {
    const opts = Object.assign({ scroll: false }, options);
    const root = document.getElementById('page-root');
    if (!root) return;

    const authed = Boolean(state.user);
    // Hide app chrome unless authenticated
    const sidebar = document.querySelector('.sidebar');
    const mobileHeader = document.querySelector('.mobile-header');
    const mobileNav = document.querySelector('.mobile-nav');
    if (sidebar) sidebar.style.display = authed ? '' : 'none';
    if (mobileHeader) mobileHeader.style.display = authed ? '' : 'none';
    if (mobileNav) mobileNav.style.display = authed ? '' : 'none';
    document.body.classList.toggle('is-auth', !authed);
    document.body.classList.toggle('is-teacher', authed && isTeacherRole(state.user));
    document.body.classList.toggle('is-presentation', Boolean(authed && state.presentation));

    // Route guard: login first. The teacher portal is also a public auth page.
    const publicRoute = state.route === 'auth' || state.route === 'teacher-auth';
    if (!state.authChecked) {
      root.innerHTML = `<div class="page"><div class="panel"><div class="panel-body"><p class="empty-text" style="max-width:none;">Загрузка…</p></div></div></div>`;
      return;
    }
    if (state.blocked) {
      root.innerHTML = renderBlockedPage(state.blocked);
      return;
    }
    if (!state.user && !publicRoute) {
      window.location.hash = '#/auth';
      return;
    }
    // Logged-in students who opened the teacher portal get a clear explanation instead of a redirect loop.
    // (renderAuthPage() handles that case.)

    if (state.maintenance.enabled && state.user && state.user.role !== 'admin' && !publicRoute && state.route !== 'profile') {
      root.innerHTML = renderBlockedPage({ kind: 'maintenance', reason: state.maintenance.message || '' });
      return;
    }
    const isTeacherRoute = state.route === 'teacher' || state.route.startsWith('teacher-');
    if ((isTeacherRoute || state.presentation) && !isTeacherRole(state.user)) {
      // Don't leave a misleading teacher URL showing the main screen.
      if (window.location.hash !== '#/teacher-auth') window.location.hash = '#/teacher-auth';
      state.route = 'teacher-auth';
    }

    let html = '';
    switch (state.route) {
      case 'schedule': html = renderSchedule(); break;
      case 'games': html = renderGamesHub(); break;
      case 'game-reaction': html = renderReactionGame(); break;
      case 'game-memory': html = renderMemoryGame(); break;
      case 'game-target': html = renderTargetGame(); break;
      case 'game-number-logic': html = renderQuizGame('number'); break;
      case 'game-math-rush': html = renderMathRushGame(); break;
      case 'game-word-scramble': html = renderWordScrambleGame(); break;
      case 'game-pattern-finder': html = renderQuizGame('pattern'); break;
      case 'leaderboard': html = renderLeaderboardPage(); break;
      case 'chat': html = renderChatPage(); break;
      case 'messages': html = renderDmPage(); break;
      case 'auth':
      case 'teacher-auth': html = renderAuthPage(); break;
      case 'teacher': html = renderTeacherHub(); break;
      case 'teacher-present': html = renderPresentationChooser(); break;
      case 'teacher-stats': html = renderTeacherStatsPage(); break;
      case 'teacher-leaderboard': html = renderTeacherLeaderboardPage(); break;
      case 'teacher-training': html = renderTeacherTrainingPage(); break;
      case 'teacher-notes': html = renderTeacherNotesPage(); break;
      case 'teacher-tools': html = renderTeacherToolsPage(); break;
      case 'admin': html = renderAdminPage(); break;
      case 'profile': html = renderProfilePage(); break;
      default: html = renderDashboard(); break;
    }
    // announcements banner on main app pages (own slot for targeted updates)
    if (state.user && !state.presentation && !['auth', 'teacher-auth', 'admin'].includes(state.route)) {
      html = `<div id="announcements-slot">${renderAnnouncementsBanner()}</div>` + html;
    }
    if (state.presentation) html = renderPresentationControls() + html;
    root.innerHTML = html;

    // Highlight nav
    const accountLink = document.getElementById('sidebarAccountLink');
    if (accountLink) {
      accountLink.href = state.user ? '#/profile' : '#/auth';
      const accountLabel = document.getElementById('sidebarAccountLabel');
      if (accountLabel) accountLabel.textContent = state.user ? 'Аккаунт' : 'Войти';
    }
    const navRoute = state.route.startsWith('game-') || state.route === 'leaderboard'
      ? 'games'
      : (state.route === 'teacher' || state.route.startsWith('teacher-') ? 'teacher' : state.route);
    document.querySelectorAll('[data-route]').forEach(link => {
      link.classList.toggle('is-active', link.getAttribute('data-route') === navRoute);
      const isActive = link.getAttribute('data-route') === navRoute;
      if (isActive) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    updateAuthFooter();
    if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();

    if (opts.scroll) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  function handleRouteChange() {
    const newRoute = parseRoute();
    if (newRoute !== state.route) {
      cleanupGameOnLeave(state.route);
      cleanupTeacherOnLeave(state.route);
      state.route = newRoute;
      if (newRoute === 'schedule') {
        const today = getTodayKey();
        if (today) state.scheduleDay = today;
      }
      render({ scroll: true });
      if (newRoute === 'leaderboard') loadLeaderboard();
      if (newRoute === 'chat') loadClassChat();
      if (newRoute === 'messages') loadDmPeers();
      if (newRoute === 'teacher-stats') loadTeacherStats();
      if (newRoute === 'teacher-leaderboard') loadTeacherBoard();
      if (newRoute === 'teacher-notes') loadTeacherNotes();
      if (newRoute === 'teacher-training') loadTeacherSets();
      if (newRoute === 'admin' && state.user && state.user.role === 'admin') loadAdminUsers();
      if (state.user && newRoute !== 'auth' && newRoute !== 'teacher-auth' && !state.presentation) loadAnnouncements();
    }
  }

  // --------------------------------------------------
  // Auth / API helpers
  // --------------------------------------------------
  function loadAuth() {
    try {
      const token = localStorage.getItem(AUTH_TOKEN_KEY);
      const refreshToken = localStorage.getItem(AUTH_REFRESH_KEY);
      const expiresAtRaw = localStorage.getItem(AUTH_EXPIRES_KEY);
      const userRaw = localStorage.getItem(AUTH_USER_KEY);
      return {
        token: token || null,
        refreshToken: refreshToken || null,
        expiresAt: expiresAtRaw ? Number(expiresAtRaw) : null,
        user: userRaw ? JSON.parse(userRaw) : null
      };
    } catch (e) { return { token: null, refreshToken: null, expiresAt: null, user: null }; }
  }
  function saveAuth(session, user) {
    try {
      const token = session && typeof session === 'object' ? session.token : session;
      const refreshToken = session && typeof session === 'object' ? session.refresh_token : null;
      const expiresAt = session && typeof session === 'object' ? session.expires_at : null;
      localStorage.setItem(AUTH_TOKEN_KEY, token || '');
      if (refreshToken) localStorage.setItem(AUTH_REFRESH_KEY, refreshToken);
      else localStorage.removeItem(AUTH_REFRESH_KEY);
      if (expiresAt) localStorage.setItem(AUTH_EXPIRES_KEY, String(expiresAt));
      else localStorage.removeItem(AUTH_EXPIRES_KEY);
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
    } catch (e) { /* ignore */ }
  }
  function clearAuth() {
    try {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(AUTH_REFRESH_KEY);
      localStorage.removeItem(AUTH_EXPIRES_KEY);
      localStorage.removeItem(AUTH_USER_KEY);
    } catch(e) {}
  }
  function authExpiresSoon(auth) {
    if (!auth || !auth.expiresAt) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    return auth.expiresAt - nowSec < 120;
  }
  let refreshSessionPromise = null;
  async function refreshSession() {
    if (refreshSessionPromise) return refreshSessionPromise;
    refreshSessionPromise = (async () => {
      const auth = loadAuth();
      if (!auth.refreshToken) return null;
      try {
        const res = await fetch('/api/auth-refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: auth.refreshToken })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data || !data.token || !data.user) {
          const err = new Error((data && data.error) || 'refresh failed');
          err.status = res.status;
          err.data = data;
          throw err;
        }
        saveAuth({
          token: data.token,
          refresh_token: data.refresh_token || auth.refreshToken,
          expires_at: data.expires_at || null
        }, data.user);
        state.user = data.user;
        state.blocked = null;
        state.maintenance = data.maintenance || { enabled: false, message: '' };
        // Realtime access is bound to the access token; update the client too.
        if (state.user && !state.blocked) ensureRealtime();
        return loadAuth();
      } catch (e) {
        // If refresh was explicitly rejected because account is blocked/maintenance/pending,
        // surface that state so the UI shows the real reason instead of a silent logout loop.
        const data = e && e.data;
        const isBlocked = e && e.status === 403 && data && (data.error === 'banned' || data.error === 'maintenance' || data.error === 'pending');
        if (isBlocked) {
          clearAuth();
          teardownRealtime();
          state.user = null;
          state.authChecked = true;
          if (data.error === 'banned') {
            state.blocked = { kind: 'ban', reason: data.reason || 'Причина не указана. Обратитесь к администратору.' };
          } else if (data.error === 'maintenance') {
            state.maintenance = data.maintenance || state.maintenance;
            state.blocked = { kind: 'maintenance', reason: (data.maintenance && data.maintenance.message) || '' };
          } else if (data.error === 'pending') {
            state.blocked = { kind: 'pending', reason: data.message || 'Аккаунт учителя ожидает подтверждения администратором.' };
          }
          updateAuthFooter();
          if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();
          if (state.route !== 'auth' && state.route !== 'teacher-auth') window.location.hash = '#/auth';
        }
        return null;
      } finally {
        refreshSessionPromise = null;
      }
    })();
    return refreshSessionPromise;
  }
  // Full client-side logout: token AND in-memory user must be cleared together,
  // otherwise the UI still behaves as logged-in until a page reload.
  function logout() {
    cleanupTeacherOnLeave(state.route);
    stopCountdownTimer();
    stopStopwatchTimer();
    state.presentation = false;
    clearAuth();
    state.user = null;
    state.authChecked = true;
    state.announcements = [];
    state.maintenance = { enabled: false, message: '' };
    state.blocked = null;
    teardownRealtime();
    state.chat.classKey = null;
    state.chat.classMessages = [];
    state.chat.error = null;
    state.chat.dm = { peers: [], peerId: null, messages: [], loading: false, error: null };
    authState.mode = 'login';
    authState.loading = false;
    authState.error = null;
    authState.success = null;
    window.location.hash = '#/auth';
    state.route = 'auth';
    updateAuthFooter();
    if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();
    render({ scroll: true });
  }
  function getAuth() { return loadAuth(); }

  async function apiFetch(path, options) {
    const opts = Object.assign({ headers: {} }, options);
    let auth = getAuth();
    // Proactively refresh near-expiry access tokens so long-lived sessions
    // (including 12h+ idle periods) keep working without forcing logout.
    if (auth.token && auth.refreshToken && authExpiresSoon(auth) && path !== '/api/auth-refresh') {
      const refreshed = await refreshSession();
      if (refreshed && refreshed.token) auth = refreshed;
    }
    opts.headers = Object.assign({}, opts.headers);
    if (auth.token) opts.headers['Authorization'] = 'Bearer ' + auth.token;
    if (opts.body && !opts.headers['Content-Type']) opts.headers['Content-Type'] = 'application/json';
    let res = await fetch(path, opts);
    let data = await res.json().catch(() => ({}));

    // If the access token expired, try one silent refresh+retry before giving up.
    if (res.status === 401 && auth.refreshToken && path !== '/api/auth-refresh' && path !== '/api/auth-login' && path !== '/api/auth-register') {
      const refreshed = await refreshSession();
      if (refreshed && refreshed.token) {
        const retryOpts = Object.assign({ headers: {} }, options);
        retryOpts.headers = Object.assign({}, retryOpts.headers);
        retryOpts.headers['Authorization'] = 'Bearer ' + refreshed.token;
        if (retryOpts.body && !retryOpts.headers['Content-Type']) retryOpts.headers['Content-Type'] = 'application/json';
        res = await fetch(path, retryOpts);
        data = await res.json().catch(() => ({}));
      }
    }

    if (!res.ok) {
      const err = new Error((data && data.error) || 'Ошибка запроса');
      err.status = res.status;
      err.data = data;
      // If session became invalid/banned/pending or maintenance is on, force local logout and show the reason.
      const isBlockedError = res.status === 403 && data && (
        data.error === 'banned' || data.error === 'maintenance' || data.error === 'pending' || data.error === 'Аккаунт заблокирован.'
      );
      if (res.status === 401 || isBlockedError) {
        clearAuth();
        teardownRealtime();
        state.user = null;
        state.authChecked = true;
        if (data && data.error === 'banned') {
          state.blocked = { kind: 'ban', reason: data.reason || 'Причина не указана. Обратитесь к администратору.' };
        } else if (data && data.error === 'maintenance') {
          state.maintenance = data.maintenance || state.maintenance;
          state.blocked = { kind: 'maintenance', reason: (data.maintenance && data.maintenance.message) || '' };
        } else if (data && data.error === 'pending') {
          state.blocked = { kind: 'pending', reason: data.message || 'Аккаунт учителя ожидает подтверждения администратором.' };
        }
        updateAuthFooter();
        if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();
        if (state.route !== 'auth' && state.route !== 'teacher-auth') window.location.hash = '#/auth';
      }
      throw err;
    }
    return data;
  }

  // --------------------------------------------------
  // Realtime transport (Supabase WebSocket)
  // HTTP POST remains the only way to write. Realtime only delivers rows that
  // the server already committed, and RLS filters those rows per user.
  // --------------------------------------------------
  const REALTIME_CDN = 'https://esm.sh/@supabase/supabase-js@2.49.1';
  let realtimeClientPromise = null;
  let realtimeModulePromise = null;
  let realtimeChannels = {};
  let realtimeToken = null;
  let realtimeClassKey = null;
  let realtimeDmKey = null;
  let realtimeAppSubscribed = false;
  let realtimeAdminSubscribed = false;
  let announcementReloadTimer = null;
  let adminReloadTimer = null;

  function setRealtimeStatus(status) {
    state.chat.live = status;
    const el = document.getElementById('chatLiveStatus');
    if (el) el.textContent = status === 'on' ? '● живой режим' : '○ обновление вручную';
  }

  function loadRealtimeModule() {
    if (!realtimeModulePromise) {
      realtimeModulePromise = import(REALTIME_CDN).catch((e) => {
        realtimeModulePromise = null;
        throw e;
      });
    }
    return realtimeModulePromise;
  }

  function scheduleAnnouncementReload() {
    if (announcementReloadTimer) clearTimeout(announcementReloadTimer);
    announcementReloadTimer = setTimeout(() => {
      announcementReloadTimer = null;
      loadAnnouncements();
    }, 300);
  }

  function scheduleAdminReload() {
    if (adminReloadTimer) clearTimeout(adminReloadTimer);
    adminReloadTimer = setTimeout(() => {
      adminReloadTimer = null;
      if (state.route === 'admin' && state.user && state.user.role === 'admin') loadAdminUsers();
    }, 400);
  }

  function applyLiveBlock(kind, reason) {
    if (!state.user || state.user.role === 'admin') return;
    state.blocked = { kind, reason: reason || '' };
    if (kind === 'ban') {
      // A banned session must not keep its realtime connection or token.
      clearAuth();
      state.user = null;
      teardownRealtime();
    }
    updateAuthFooter();
    if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();
    render({ scroll: true });
  }

  function clearLiveBlock(kind) {
    if (!state.blocked || state.blocked.kind !== kind) return;
    state.blocked = null;
    render({ scroll: true });
  }

  async function syncRealtimeToken(token) {
    if (!realtimeClientPromise || token === realtimeToken) return;
    const client = await realtimeClientPromise;
    if (client && client.realtime && typeof client.realtime.setAuth === 'function') {
      client.realtime.setAuth(token);
      realtimeToken = token;
    }
  }

  function subscribeAppEvents(client) {
    if (realtimeAppSubscribed || !state.user) return;
    realtimeAppSubscribed = true;
    const myId = state.user.id;
    const channel = client.channel('brief-app-events');

    channel.on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${myId}`
    }, (payload) => {
      const next = payload.new || {};
      if (!state.user || next.id !== state.user.id) return;
      state.user.status = next.status || state.user.status;
      if (next.status === 'banned') {
        applyLiveBlock('ban', next.review_reason || 'Причина не указана. Обратитесь к администратору.');
      } else if (next.status === 'active') {
        clearLiveBlock('ban');
      }
    });

    channel.on('postgres_changes', {
      event: '*', schema: 'public', table: 'app_settings', filter: 'key=eq.maintenance'
    }, (payload) => {
      const value = (payload.new && payload.new.value) || {};
      const enabled = Boolean(value.enabled);
      const message = typeof value.message === 'string' ? value.message : '';
      state.maintenance = { enabled, message };
      if (!state.user || state.user.role === 'admin') {
        const checkbox = document.getElementById('maintenanceEnabled');
        if (checkbox) checkbox.checked = enabled;
        const input = document.getElementById('maintenanceMessage');
        if (input) input.value = message;
        return;
      }
      if (enabled) applyLiveBlock('maintenance', message);
      else clearLiveBlock('maintenance');
    });

    channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'announcements' }, scheduleAnnouncementReload);
    channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'announcements' }, scheduleAnnouncementReload);
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') setRealtimeStatus('on');
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setRealtimeStatus('off');
    });

    if (state.user.role === 'admin' && !realtimeAdminSubscribed) {
      realtimeAdminSubscribed = true;
      client.channel('brief-admin-users')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, scheduleAdminReload)
        .subscribe();
    }
  }

  function appendLiveMessage(kind, row) {
    if (!row || !row.id) return;
    const list = kind === 'class' ? state.chat.classMessages : state.chat.dm.messages;
    if (list.some(m => String(m.id) === String(row.id))) return;
    list.push({
      id: row.id,
      body: row.body || '',
      created_at: row.created_at || '',
      sender_id: row.sender_id || '',
      sender_name: row.sender_name || '',
    });
    if (list.length > 60) list.shift();
    updateChatMessagesInPlace();
  }

  async function syncRealtimeChannels(client) {
    if (!client || !state.user) return;
    const classKey = state.chat.classKey || getEffectiveClass();
    if (classKey && classKey !== realtimeClassKey) {
      if (realtimeChannels.class && client.removeChannel) client.removeChannel(realtimeChannels.class);
      realtimeClassKey = classKey;
      realtimeChannels.class = client.channel(`brief-class-${classKey}`)
        .on('postgres_changes', {
          event: 'INSERT', schema: 'public', table: 'class_messages', filter: `class_key=eq.${classKey}`
        }, (payload) => appendLiveMessage('class', payload.new))
        .subscribe();
    }

    const peerId = state.chat.dm.peerId;
    const dmKey = peerId || 'none';
    if (dmKey !== realtimeDmKey) {
      if (realtimeChannels.dm && client.removeChannel) client.removeChannel(realtimeChannels.dm);
      realtimeDmKey = dmKey;
      if (peerId) {
        const pair = [state.user.id, peerId].sort().join('-');
        realtimeChannels.dm = client.channel(`brief-dm-${pair}`)
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'direct_messages' }, (payload) => {
            const row = payload.new || {};
            const me = state.user && state.user.id;
            if (!me) return;
            const mine = (row.sender_id === me && row.recipient_id === peerId) ||
              (row.sender_id === peerId && row.recipient_id === me);
            if (mine) appendLiveMessage('dm', row);
          })
          .subscribe();
      }
    }
  }

  async function ensureRealtime() {
    const auth = getAuth();
    if (!auth.token || !state.user || state.blocked) return null;
    if (realtimeClientPromise) {
      await syncRealtimeToken(auth.token);
      await syncRealtimeChannels(await realtimeClientPromise);
      return realtimeClientPromise;
    }
    realtimeClientPromise = (async () => {
      try {
        const config = await apiFetch('/api/chat?resource=config', { method: 'GET' });
        const mod = await loadRealtimeModule();
        const client = mod.createClient(config.url, config.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
          realtime: { params: { eventsPerSecond: 8 } },
        });
        client.realtime.setAuth(auth.token);
        realtimeToken = auth.token;
        subscribeAppEvents(client);
        await syncRealtimeChannels(client);
        return client;
      } catch (e) {
        realtimeClientPromise = null;
        realtimeToken = null;
        setRealtimeStatus('off');
        return null;
      }
    })();
    return realtimeClientPromise;
  }

  function teardownRealtime() {
    const clientPromise = realtimeClientPromise;
    realtimeClientPromise = null;
    realtimeToken = null;
    realtimeClassKey = null;
    realtimeDmKey = null;
    realtimeAppSubscribed = false;
    realtimeAdminSubscribed = false;
    realtimeChannels = {};
    if (clientPromise) {
      clientPromise.then(client => {
        if (!client) return;
        Object.values(client.getChannels ? client.getChannels() : []).forEach(ch => client.removeChannel(ch));
      }).catch(() => {});
    }
    if (announcementReloadTimer) { clearTimeout(announcementReloadTimer); announcementReloadTimer = null; }
    if (adminReloadTimer) { clearTimeout(adminReloadTimer); adminReloadTimer = null; }
    setRealtimeStatus('off');
  }

  async function syncSession() {
    let auth = getAuth();
    if (!auth.token) {
      state.user = null;
      state.authChecked = true;
      return null;
    }
    // Refresh expired/near-expiry sessions before the first authenticated call.
    if (auth.refreshToken && (!auth.expiresAt || authExpiresSoon(auth) || !state.user)) {
      const refreshed = await refreshSession();
      if (refreshed && refreshed.token) auth = refreshed;
    }
    try {
      const data = await apiFetch('/api/me', { method: 'GET' });
      state.user = data.user;
      state.blocked = null;
      state.maintenance = data.maintenance || { enabled: false, message: '' };
      if (state.user && state.user.class_key && !isTeacherRole(state.user)) {
        state.selectedClass = state.user.class_key;
        saveClass(state.user.class_key);
      } else if (state.user && isTeacherRole(state.user)) {
        // Teachers can browse any class schedule; keep their last selected class.
        const saved = loadClass();
        state.scheduleClass = (saved && getSchedules()[getGradeFromClass(saved)] && getSchedules()[getGradeFromClass(saved)][saved]) ? saved : getDefaultClass();
        state.selectedClass = state.scheduleClass;
      }
      const latestAuth = getAuth();
      saveAuth({ token: latestAuth.token, refresh_token: latestAuth.refreshToken, expires_at: latestAuth.expiresAt }, data.user);
      state.authChecked = true;
      ensureRealtime();
      return data.user;
    } catch (e) {
      if (e && e.status === 403 && e.data && e.data.maintenance) {
        state.maintenance = e.data.maintenance;
        state.blocked = { kind: 'maintenance', reason: e.data.maintenance.message || '' };
      } else if (e && e.status === 403 && e.data && e.data.error === 'banned') {
        state.blocked = { kind: 'ban', reason: e.data.reason || 'Причина не указана. Обратитесь к администратору.' };
      } else if (e && e.status === 403 && e.data && e.data.error === 'pending') {
        state.blocked = { kind: 'pending', reason: e.data.message || 'Аккаунт учителя ожидает подтверждения администратором.' };
      }
      // apiFetch already clears invalid/banned/pending sessions
      state.authChecked = true;
      return null;
    }
  }

  async function loadAnnouncements() {
    if (!state.user) return;
    try {
      const data = await apiFetch('/api/announcements', { method: 'GET' });
      state.announcements = data.announcements || [];
      updateAnnouncementsInPlace();
    } catch (e) {
      // ignore; announcements are non-critical
    }
  }

  // --------------------------------------------------
  // Class chat and direct messages
  // --------------------------------------------------
  function formatChatTime(iso) {
    try {
      return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  function renderChatMessages(list, myId) {
    if (!list || list.length === 0) return `<p class="chat-empty">Сообщений пока нет. Начните разговор.</p>`;
    return list.map(m => `
      <article class="chat-message ${m.sender_id === myId ? 'is-mine' : ''}">
        <div class="chat-message-meta">
          <strong>${escapeHtml(m.sender_name || 'Участник')}</strong>
          <time>${escapeHtml(formatChatTime(m.created_at))}</time>
        </div>
        <p class="chat-message-body">${escapeHtml(m.body)}</p>
      </article>
    `).join('');
  }

  function updateChatMessagesInPlace() {
    const isDm = state.route === 'messages';
    const node = document.getElementById(isDm ? 'dmMessages' : 'chatMessages');
    if (!node) return;
    const list = isDm ? state.chat.dm.messages : state.chat.classMessages;
    const loading = isDm ? state.chat.dm.loading : state.chat.loading;
    node.innerHTML = (!list.length && loading)
      ? `<p class="chat-empty">Загружаем сообщения…</p>`
      : renderChatMessages(list, state.user && state.user.id);
    node.scrollTop = node.scrollHeight;
    const errorNode = document.getElementById(isDm ? 'dmError' : 'chatError');
    if (errorNode) errorNode.textContent = (isDm ? state.chat.dm.error : state.chat.error) || '';
  }

  function renderChatPage() {
    if (!state.user) return '';
    const c = state.chat;
    const classKey = c.classKey || getEffectiveClass();
    const canPickClass = isTeacherRole(state.user);
    const options = getAvailableGrades().map(grade => getClassesForGrade(grade).map(key => `
      <option value="${escapeHtml(key)}" ${key === classKey ? 'selected' : ''}>${escapeHtml(classLabel(key))}</option>
    `).join('')).join('');
    return `
      <div class="page page-chat">
        ${renderPageHeader(
          'Общение',
          'Чат класса',
          'Сообщения видны участникам вашего класса. Отправка идёт через сервер, новые сообщения приходят без обновления страницы.',
          renderMetaDate()
        )}
        <div class="chat-layout">
          <section class="panel chat-panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">${escapeHtml(classLabel(classKey))}</h2>
                <p class="panel-subtitle"><span id="chatLiveStatus">${c.live === 'on' ? '● живой режим' : '○ обновление вручную'}</span></p>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="btn btn-ghost btn-sm" id="refreshChatBtn">Обновить</button>
                <a class="btn btn-secondary btn-sm" href="#/messages">Личные сообщения</a>
              </div>
            </div>
            <div class="panel-body">
              ${canPickClass ? `
                <label class="field-label" for="chatClass">Класс</label>
                <select class="class-select" id="chatClass" aria-label="Класс для чата">${options}</select>
              ` : `<p class="field-hint">Ваш класс закреплён в аккаунте.</p>`}
              <div class="chat-message-list" id="chatMessages">${renderChatMessages(c.classMessages, state.user.id)}</div>
              <p class="field-hint chat-error" id="chatError">${escapeHtml(c.error || '')}</p>
              <form class="chat-form" id="chatForm">
                <input class="field-input" id="chatInput" name="body" maxlength="1000" autocomplete="off" placeholder="Написать в чат класса…" required>
                <button class="btn btn-primary btn-sm" type="submit">Отправить</button>
              </form>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  function renderDmPeerOptions() {
    const d = state.chat.dm;
    return `<option value="">Выберите собеседника</option>` + d.peers.map(p => `
      <option value="${escapeHtml(p.id)}" ${p.id === d.peerId ? 'selected' : ''}>
        ${escapeHtml(p.name || 'Участник')}${p.class_key ? ' · ' + escapeHtml(classLabel(p.class_key)) : ''}
      </option>
    `).join('');
  }

  function renderDmPage() {
    if (!state.user) return '';
    const d = state.chat.dm;
    const peer = d.peers.find(p => p.id === d.peerId);
    return `
      <div class="page page-chat">
        ${renderPageHeader(
          'Общение',
          'Личные сообщения',
          'Переписка доступна только вам и собеседнику. Сообщения отправляются через сервер и приходят без обновления страницы.',
          renderMetaDate()
        )}
        <div class="chat-layout">
          <section class="panel chat-panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">${peer ? escapeHtml(peer.name || 'Собеседник') : 'Выберите собеседника'}</h2>
                <p class="panel-subtitle"><span id="chatLiveStatus">${state.chat.live === 'on' ? '● живой режим' : '○ обновление вручную'}</span></p>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="btn btn-ghost btn-sm" id="refreshDmBtn">Обновить</button>
                <a class="btn btn-secondary btn-sm" href="#/chat">Чат класса</a>
              </div>
            </div>
            <div class="panel-body">
              <label class="field-label" for="dmPeer">Собеседник</label>
              <select class="class-select" id="dmPeer" aria-label="Собеседник">${renderDmPeerOptions()}</select>
              <div class="chat-message-list" id="dmMessages">${renderChatMessages(d.messages, state.user.id)}</div>
              <p class="field-hint chat-error" id="dmError">${escapeHtml(d.error || '')}</p>
              <form class="chat-form" id="dmForm">
                <input class="field-input" id="dmInput" name="body" maxlength="1000" autocomplete="off" placeholder="Написать сообщение…" required>
                <button class="btn btn-primary btn-sm" type="submit" ${d.peerId ? '' : 'disabled'}>Отправить</button>
              </form>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  function updateDmPeersInPlace() {
    const select = document.getElementById('dmPeer');
    if (select) {
      select.innerHTML = renderDmPeerOptions();
      const submit = document.querySelector('#dmForm button[type="submit"]');
      if (submit) submit.disabled = !state.chat.dm.peerId;
    }
    updateChatMessagesInPlace();
  }

  async function loadClassChat() {
    if (!state.user) return;
    const c = state.chat;
    const classKey = c.classKey || getEffectiveClass();
    c.classKey = classKey;
    c.loading = true;
    c.error = null;
    updateChatMessagesInPlace();
    try {
      const data = await apiFetch(`/api/chat?resource=class&classKey=${encodeURIComponent(classKey)}`, { method: 'GET' });
      c.classMessages = data.messages || [];
      await ensureRealtime();
    } catch (e) {
      c.error = e.message || 'Не удалось загрузить сообщения.';
    }
    c.loading = false;
    updateChatMessagesInPlace();
  }

  async function loadDmPeers() {
    if (!state.user) return;
    const d = state.chat.dm;
    d.error = null;
    try {
      const data = await apiFetch('/api/chat?resource=peers', { method: 'GET' });
      d.peers = data.peers || [];
      await ensureRealtime();
    } catch (e) {
      d.error = e.message || 'Не удалось загрузить список пользователей.';
    }
    updateDmPeersInPlace();
  }

  async function loadDmMessages(peerId) {
    if (!state.user || !peerId) return;
    const d = state.chat.dm;
    d.peerId = peerId;
    d.loading = true;
    d.error = null;
    updateChatMessagesInPlace();
    try {
      const data = await apiFetch(`/api/chat?resource=dm&with=${encodeURIComponent(peerId)}`, { method: 'GET' });
      d.messages = data.messages || [];
      await ensureRealtime();
    } catch (e) {
      d.error = e.message || 'Не удалось загрузить переписку.';
    }
    d.loading = false;
    updateChatMessagesInPlace();
  }

  function renderProfilePage() {
    const u = state.user;
    if (!u) {
      window.location.hash = '#/auth';
      return '';
    }
    return `
      <div class="page page-profile">
        ${renderPageHeader('Профиль', escapeHtml(u.name || 'Аккаунт'), 'Ваш аккаунт и класс. Класс после регистрации менять нельзя.', renderMetaDate())}
        <div class="panel auth-panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Данные аккаунта</h2>
              <p class="panel-subtitle">${u.role === 'admin' ? 'Администратор' : (u.role === 'teacher' ? 'Учитель' : 'Ученик')}</p>
            </div>
          </div>
          <div class="panel-body">
            <div class="form-stack">
              <p style="font-size:15px; color:var(--ink);"><strong>Имя:</strong> ${escapeHtml(u.name || '—')}</p>
              <p style="font-size:15px; color:var(--ink);"><strong>Email:</strong> ${escapeHtml(u.email || '—')}</p>
              <p style="font-size:15px; color:var(--ink);"><strong>Класс:</strong> ${escapeHtml(classLabel(u.class_key || ''))}</p>
              <p style="font-size:14px; color:var(--ink-muted);">Расписание и игры настроены под ваш класс. Для смены класса обратитесь к администратору.</p>
              ${u.role === 'admin' ? `<p><a class="btn btn-secondary btn-sm" href="#/admin">Открыть админ-панель</a></p>` : ''}
              ${isTeacherRole(u) ? `<p><a class="btn btn-secondary btn-sm" href="#/teacher">Кабинет учителя</a></p>` : ''}
              <div class="form-actions">
                <a class="btn btn-primary" href="#/">На главную</a>
                <button type="button" class="btn btn-secondary" id="logoutBtn">Выйти</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderAdminTeacherRequestsSection() {
    const rows = (state.adminUsers || []).filter(u => u.role === 'teacher' && u.status === 'review');
    return `
      <section class="panel admin-requests-panel" id="adminTeacherRequestsSection">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Заявки учителей</h2>
            <p class="panel-subtitle">Подтвердите аккаунт, чтобы учитель смог войти в кабинет</p>
          </div>
          <span class="admin-pill">${rows.length} ${rows.length === 1 ? 'заявка' : (rows.length > 1 && rows.length < 5 ? 'заявки' : 'заявок')}</span>
        </div>
        ${state.adminLoading ? `<p class="info-empty">Загрузка...</p>` : ''}
        ${!state.adminLoading && !rows.length ? `<p class="info-empty">Новых заявок на регистрацию учителя нет.</p>` : ''}
        ${rows.length ? `
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead><tr><th>Имя / Email</th><th>Дата заявки</th><th>Статус</th><th>Действие</th></tr></thead>
              <tbody>
                ${rows.map(u => `
                  <tr>
                    <td>
                      <div class="admin-user-name">${escapeHtml(u.name || '—')}</div>
                      <div class="admin-user-email">${escapeHtml(u.email || '')}</div>
                    </td>
                    <td>${escapeHtml(u.created_at ? new Date(u.created_at).toLocaleString('ru-RU') : '—')}</td>
                    <td><span class="status-pill is-review">Ожидает подтверждения</span></td>
                    <td>
                      <div class="admin-actions">
                        <button type="button" class="btn btn-primary btn-sm" data-admin-action="approve_teacher" data-user-id="${escapeHtml(u.id)}">Подтвердить</button>
                        <button type="button" class="btn btn-ghost btn-sm" data-admin-action="ban" data-user-id="${escapeHtml(u.id)}">Отклонить</button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : ''}
      </section>
    `;
  }

  function renderAdminUsersSection() {
    const rows = state.adminUsers || [];
    return `
        <section class="panel" id="adminUsersSection" style="margin-top:24px;">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Пользователи</h2>
              <p class="panel-subtitle">Счёт, статус, бан/разбан, сброс пароля</p>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="refreshAdminUsersBtn">Обновить</button>
          </div>
          ${state.adminLoading ? `<p class="info-empty">Загрузка...</p>` : ''}
          ${state.adminError ? `<div class="form-message error" style="margin:16px 20px;">${escapeHtml(state.adminError)}</div>` : ''}
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Имя / Email</th>
                  <th>Класс</th>
                  <th>Реакция</th>
                  <th>Память</th>
                  <th>Точность</th>
                  <th>Новые игры</th>
                  <th>Статус</th>
                  <th>Действия</th>
                </tr>
              </thead>
              <tbody>
                ${rows.length ? rows.map(u => `
                  <tr>
                    <td>
                      <div class="admin-user-name">${escapeHtml(u.name || '—')}</div>
                      <div class="admin-user-email">${escapeHtml(u.email || '')}</div>
                      ${u.review_reason ? `<div class="admin-review-reason">${escapeHtml(u.review_reason)}</div>` : ''}
                    </td>
                    <td>${escapeHtml(classLabel(u.class_key || ''))}</td>
                    <td>${u.scores?.reaction ? `${u.scores.reaction} мс` : '—'}</td>
                    <td>${u.scores?.memory ? `ур. ${u.scores.memory}` : '—'}</td>
                    <td>${u.scores?.target ? `${u.scores.target}` : '—'}</td>
                    <td>${(() => {
                      const labels = {
                        number_logic: 'Логика', math_rush: 'Спринт',
                        word_scramble: 'Слова', pattern_finder: 'Фигуры',
                      };
                      const items = Object.keys(labels)
                        .filter(key => u.scores && u.scores[key] !== undefined)
                        .map(key => `${labels[key]} ${u.scores[key]}`);
                      return items.length ? escapeHtml(items.join(', ')) : '—';
                    })()}</td>
                    <td>
                      <span class="status-pill ${u.status === 'banned' ? 'is-banned' : (u.status === 'review' ? 'is-review' : 'is-active')}">
                        ${u.status === 'banned' ? 'Забанен' : (u.status === 'review' ? 'На проверке' : 'Активен')}
                      </span>
                      ${u.role === 'admin' ? '<span class="status-pill is-admin">admin</span>' : ''}
                      ${u.role === 'teacher' ? '<span class="status-pill is-teacher">учитель</span>' : ''}
                    </td>
                    <td>
                      <div class="admin-actions">
                        ${u.role !== 'admin' ? `
                          ${u.status !== 'banned' ? `<button type="button" class="btn btn-ghost btn-sm" data-admin-action="ban" data-user-id="${escapeHtml(u.id)}">Бан</button>` : `<button type="button" class="btn btn-ghost btn-sm" data-admin-action="unban" data-user-id="${escapeHtml(u.id)}">Разбан</button>`}
                          ${u.status === 'review' && u.role === 'teacher' ? `<button type="button" class="btn btn-ghost btn-sm" data-admin-action="approve_teacher" data-user-id="${escapeHtml(u.id)}">Подтвердить учителя</button>` : ''}
                          ${u.status === 'review' && u.role !== 'teacher' ? `<button type="button" class="btn btn-ghost btn-sm" data-admin-action="clear_review" data-user-id="${escapeHtml(u.id)}">Снять метку</button>` : ''}
                          <button type="button" class="btn btn-ghost btn-sm" data-admin-action="reset_password" data-user-id="${escapeHtml(u.id)}" data-user-name="${escapeHtml(u.name || u.email || '')}">Сброс пароля</button>
                        ` : '<span class="field-hint">—</span>'}
                      </div>
                    </td>
                  </tr>
                `).join('') : `<tr><td colspan="8" class="admin-empty">Пользователей пока нет.</td></tr>`}
              </tbody>
            </table>
          </div>
        </section>
    `;
  }

  // Only the users section is swapped, so loading users never rebuilds the
  // whole admin page (and never wipes form drafts / scroll position).
  function updateAdminUsersSection() {
    if (state.route !== 'admin') return;
    const el = document.getElementById('adminUsersSection');
    if (el) el.outerHTML = renderAdminUsersSection();
    const req = document.getElementById('adminTeacherRequestsSection');
    if (req) req.outerHTML = renderAdminTeacherRequestsSection();
  }

  async function loadAdminUsers() {
    state.adminLoading = true;
    state.adminError = null;
    updateAdminUsersSection();
    try {
      const data = await apiFetch('/api/admin-users', { method: 'GET' });
      state.adminUsers = data.users || [];
      state.adminLoading = false;
      updateAdminUsersSection();
    } catch (e) {
      state.adminLoading = false;
      state.adminError = e.message || 'Не удалось загрузить пользователей.';
      updateAdminUsersSection();
    }
  }

  function renderAdminPage() {
    if (!state.user || state.user.role !== 'admin') {
      return `<div class="page"><div class="panel"><div class="panel-body"><p class="empty-text" style="max-width:none;">Доступ только для администратора.</p></div></div></div>`;
    }
    const maint = state.maintenance || { enabled: false, message: '' };
    return `
      <div class="page page-admin">
        ${renderPageHeader('Админ', 'Панель управления', 'Заявки учителей, пользователи, модерация, объявления и режим обслуживания.', renderMetaDate())}

        ${renderAdminTeacherRequestsSection()}

        <div class="admin-grid">
          <section class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Режим обслуживания</h2>
                <p class="panel-subtitle">Закрывает приложение для обычных пользователей</p>
              </div>
            </div>
            <div class="panel-body">
              <form class="form-stack" id="maintenanceForm">
                <label class="check-row"><input type="checkbox" id="maintenanceEnabled" ${maint.enabled ? 'checked' : ''}> <span>Включить режим обслуживания</span></label>
                <div>
                  <label class="field-label" for="maintenanceMessage">Сообщение</label>
                  <input class="field-input" id="maintenanceMessage" type="text" maxlength="300" value="${escapeHtml(maint.message || '')}" placeholder="Например: обновляем расписание">
                </div>
                <div class="form-actions">
                  <button type="submit" class="btn btn-primary btn-sm">Сохранить</button>
                  <span id="maintenanceStatus" class="field-hint"></span>
                </div>
              </form>
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Объявление</h2>
                <p class="panel-subtitle">Показывается всем вошедшим пользователям</p>
              </div>
            </div>
            <div class="panel-body">
              <form class="form-stack" id="announcementForm">
                <div>
                  <label class="field-label" for="announcementTitle">Заголовок</label>
                  <input class="field-input" id="announcementTitle" type="text" maxlength="120" required>
                </div>
                <div>
                  <label class="field-label" for="announcementBody">Текст</label>
                  <textarea class="field-input field-textarea" id="announcementBody" rows="3" maxlength="1000" required></textarea>
                </div>
                <div class="form-actions">
                  <button type="submit" class="btn btn-primary btn-sm">Опубликовать</button>
                  <span id="announcementStatus" class="field-hint"></span>
                </div>
              </form>
            </div>
          </section>
        </div>

        ${renderAdminUsersSection()}

      </div>
    `;
  }

  async function submitScore(game, value) {
    const auth = getAuth();
    if (state.presentation) return { skipped: true, reason: 'presentation' };
    if (!auth.token || !state.user) return { skipped: true, reason: 'not-auth' };
    // Client-side threshold check mirrors server moderation: implausible values
    // are never sent to the signed-receipt endpoints.
    if (!scoreIsAccepted(game, value)) return { ok: false, reason: 'threshold' };
    try {
      // The server signs a short-lived receipt for the earned score. The receipt
      // is authoritative: changing `value` in the final request is detected and
      // silently moderated instead of being saved.
      const signed = await apiFetch('/api/score-token', {
        method: 'POST',
        body: JSON.stringify({ game, value })
      });
      await apiFetch('/api/scores', {
        method: 'POST',
        body: JSON.stringify({ game, value, token: signed.token, classKey: getEffectiveClass() })
      });
      return { ok: true };
    } catch (e) {
      // Silent on client for suspicious/moderation flows; server decides.
      return { ok: false, error: e.message };
    }
  }

  // --------------------------------------------------
  // Leaderboard
  // --------------------------------------------------
  const leaderboardState = { loading: false, data: null, error: null };

  async function loadLeaderboard() {
    leaderboardState.loading = true;
    leaderboardState.error = null;
    render();
    try {
      const data = await apiFetch('/api/leaderboard', { method: 'GET' });
      leaderboardState.data = data;
      leaderboardState.loading = false;
      render();
    } catch (e) {
      leaderboardState.loading = false;
      leaderboardState.error = e.message || 'Не удалось загрузить лидеров.';
      leaderboardState.data = null;
      render();
    }
  }

  function renderLeaderboardCard(title, meta, rows, formatScore) {
    return `
      <section class="leaderboard-card">
        <div class="leaderboard-card-header">
          <h2 class="leaderboard-card-title">${escapeHtml(title)}</h2>
          <p class="leaderboard-card-meta">${escapeHtml(meta)}</p>
        </div>
        ${(!rows || rows.length === 0) ? `<p class="leaderboard-empty">Пока нет результатов. Войдите и сыграйте, чтобы попасть в список.</p>` : `
          <ol class="leaderboard-list">
            ${rows.map((r, i) => `
              <li class="leaderboard-row">
                <span class="leaderboard-rank">${i + 1}</span>
                <div>
                  <p class="leaderboard-name">${escapeHtml(r.name || 'Ученик')}</p>
                  <p class="leaderboard-class">${escapeHtml((r.class_key || r.classKey) ? classLabel(r.class_key || r.classKey) : 'Класс не указан')}</p>
                </div>
                <span class="leaderboard-score">${escapeHtml(formatScore(r))}</span>
              </li>
            `).join('')}
          </ol>
        `}
      </section>
    `;
  }

  function renderLeaderboardPage() {
    const auth = getAuth();
    const d = leaderboardState.data || {};
    const reaction = d.reaction || [];
    const memory = d.memory || [];
    const target = d.target || [];

    const authNote = auth.user
      ? `<div class="user-pill"><span class="user-pill-dot" aria-hidden="true"></span><span>${escapeHtml(auth.user.name || auth.user.email || 'Вы вошли')}</span></div>`
      : `<a class="btn btn-secondary btn-sm" href="#/auth">Войти, чтобы сохранять результат</a>`;

    return `
      <div class="page page-leaderboard">
        ${renderPageHeader('Игры', 'Лидеры', 'Лучшие результаты по каждой игре. Чтобы сохранить свой результат, войдите в аккаунт.', renderMetaDate())}
        <div style="margin-bottom: 20px; display:flex; gap:12px; align-items:center; flex-wrap:wrap;">
          ${authNote}
          <button type="button" class="btn btn-ghost btn-sm" id="refreshLeaderboardBtn">Обновить</button>
        </div>
        ${leaderboardState.loading ? `<div class="panel"><p class="info-empty">Загружаем результаты…</p></div>` : ''}
        ${leaderboardState.error ? `<div class="form-message error" style="margin-bottom:16px;">${escapeHtml(leaderboardState.error)}<br><span style="font-weight:400;">Для работы лидеров нужно настроить Supabase (см. README).</span></div>` : ''}
        <div class="leaderboard-grid">
          ${renderLeaderboardCard('Скорость реакции', 'Лучшее время (меньше — лучше)', reaction, (r) => `${r.best_value} мс`)}
          ${renderLeaderboardCard('Последовательность', 'Лучший уровень', memory, (r) => `ур. ${r.best_value}`)}
          ${renderLeaderboardCard('Точный выбор', 'Лучший счёт', target, (r) => `${r.best_value} очков`)}
          ${renderLeaderboardCard('Числовая логика', 'Лучший счёт (больше — лучше)', d.number_logic || [], (r) => `${r.best_value} очков`)}
          ${renderLeaderboardCard('Математический спринт', 'Лучший счёт (больше — лучше)', d.math_rush || [], (r) => `${r.best_value} очков`)}
          ${renderLeaderboardCard('Собери слово', 'Лучший счёт (больше — лучше)', d.word_scramble || [], (r) => `${r.best_value} очков`)}
          ${renderLeaderboardCard('Найди закономерность', 'Лучший счёт (больше — лучше)', d.pattern_finder || [], (r) => `${r.best_value} очков`)}
        </div>
      </div>
    `;
  }

  // --------------------------------------------------
  // Auth page
  // --------------------------------------------------
  const authState = { mode: 'login', loading: false, error: null, success: null };

  function renderAuthPage() {
    if (state.user) {
      const teacherPortal = state.route === 'teacher-auth';
      if (teacherPortal && !isTeacherRole(state.user)) {
        return `
          <div class="page page-auth">
            ${renderPageHeader('Портал учителя', 'Нужен аккаунт учителя', 'Вы вошли как ученик. Чтобы работать в кабинете учителя, выйдите и войдите через учительский аккаунт.', renderMetaDate())}
            <div class="panel auth-panel">
              <div class="panel-header">
                <div>
                  <h2 class="panel-title">Доступ только для учителей</h2>
                  <p class="panel-subtitle">Текущий аккаунт: ${escapeHtml(state.user.name || state.user.email || 'пользователь')}</p>
                </div>
              </div>
              <div class="panel-body">
                <div class="form-stack">
                  <p class="field-hint">Учительский кабинет, заметки, тренировки и режим показа доступны только аккаунтам с ролью учителя после подтверждения администратором.</p>
                  <div class="form-actions">
                    <button type="button" class="btn btn-primary" id="logoutToTeacherAuthBtn">Выйти и войти как учитель</button>
                    <a class="btn btn-secondary" href="#/">На главную</a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        `;
      }
      window.location.hash = isTeacherRole(state.user) ? '#/teacher' : '#/profile';
      return '';
    }
    const auth = getAuth();
    if (auth.user) {
      return `
        <div class="page page-auth">
          ${renderPageHeader('Аккаунт', 'Вы вошли', 'Аккаунт нужен, чтобы сохранять результаты игр в общем рейтинге.', renderMetaDate())}
          <div class="panel auth-panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Профиль</h2>
                <p class="panel-subtitle">Локальная сессия на этом устройстве</p>
              </div>
            </div>
            <div class="panel-body">
              <div class="form-stack">
                <p style="font-size:15px; color:var(--ink);"><strong>Имя:</strong> ${escapeHtml(auth.user.name || '—')}</p>
                <p style="font-size:15px; color:var(--ink);"><strong>Email:</strong> ${escapeHtml(auth.user.email || '—')}</p>
                <p style="font-size:15px; color:var(--ink);"><strong>Класс:</strong> ${escapeHtml(classLabel(auth.user.class_key || state.selectedClass))}</p>
                <div class="form-actions">
                  <a class="btn btn-primary" href="#/games">К играм</a>
                  <button type="button" class="btn btn-secondary" id="logoutBtn">Выйти</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    const isLogin = authState.mode === 'login';
    const isTeacherPortal = state.route === 'teacher-auth';
    const portalHint = isTeacherPortal
      ? 'Портал учителя: заявка на регистрацию создаётся сразу, но вход откроется после подтверждения администратором.'
      : 'Войдите, чтобы сохранять результаты в рейтинге. Для предпросмотра можно играть и без аккаунта.';
    return `
      <div class="page page-auth">
        ${renderPageHeader(isTeacherPortal ? 'Учитель' : 'Аккаунт', isTeacherPortal ? (isLogin ? 'Вход учителя' : 'Регистрация учителя') : (isLogin ? 'Вход' : 'Регистрация'), portalHint, renderMetaDate())}
        <div class="panel auth-panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">${isTeacherPortal ? 'Портал учителя' : (isLogin ? 'Вход в аккаунт' : 'Создать аккаунт')}</h2>
              <p class="panel-subtitle">${isTeacherPortal ? 'Личный кабинет, инструменты и отдельный рейтинг' : 'Email и пароль'}</p>
            </div>
          </div>
          <div class="panel-body">
            <form class="form-stack" id="authForm" novalidate>
              ${isTeacherPortal && !isLogin ? `<input type="hidden" name="accountType" value="teacher">` : ''}
              ${isTeacherPortal && !isLogin ? `<p class="field-hint">Класс выбирать не нужно. После регистрации администратор подтвердит аккаунт.</p>` : ''}
              ${!isLogin ? `
                <div>
                  <label class="field-label" for="authName">Имя</label>
                  <input class="field-input" id="authName" name="name" type="text" autocomplete="name" placeholder="Например, Алия" required>
                </div>
              ` : ''}
              <div>
                <label class="field-label" for="authEmail">Email</label>
                <input class="field-input" id="authEmail" name="email" type="email" autocomplete="email" placeholder="name@example.com" required>
              </div>
              <div>
                <label class="field-label" for="authPassword">Пароль</label>
                <div class="password-field">
                  <input class="field-input" id="authPassword" name="password" type="password" autocomplete="${isLogin ? 'current-password' : 'new-password'}" placeholder="Минимум 6 символов" required>
                  <button type="button" class="password-toggle" id="passwordToggle" aria-label="Показать пароль" title="Показать пароль">
                    <svg class="icon-eye" width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12" r="2.8" stroke="currentColor" stroke-width="1.5"/></svg>
                    <svg class="icon-eye-off" width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 3L21 21" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M10.6 6.1A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3 3.6M6.3 7.7A15.8 15.8 0 0 0 2.5 12S6 18.5 12 18.5c1.2 0 2.3-.2 3.3-.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M9.9 9.9a2.8 2.8 0 0 0 4.2 4.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                  </button>
                </div>
                <p class="field-hint">Пароль хранится в Supabase Auth. Мы не храним его в коде приложения.</p>
              </div>
              ${!isLogin && !isTeacherPortal ? `
                <div>
                  <label class="field-label" for="authClass">Класс</label>
                  <div class="select-wrap">
                    <select class="class-select" id="authClass" name="classKey">
                      ${getAvailableGrades().flatMap(g => getClassesForGrade(g).map(c => `<option value="${c}" ${c === state.selectedClass ? 'selected' : ''}>${escapeHtml(classLabel(c))}</option>`)).join('')}
                    </select>
                    <svg class="select-caret" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 9L12 15L18 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
                  </div>
                </div>
              ` : ''}
              ${authState.error ? `<div class="form-message error">${escapeHtml(authState.error)}</div>` : ''}
              ${authState.success ? `<div class="form-message success">${escapeHtml(authState.success)}</div>` : ''}
              <div class="form-actions">
                <button type="submit" class="btn btn-primary" ${authState.loading ? 'disabled' : ''}>${authState.loading ? 'Подождите…' : (isLogin ? 'Войти' : 'Создать аккаунт')}</button>
              </div>
              <p class="auth-switch">
                ${isLogin ? `Нет аккаунта? <button type="button" id="switchAuthMode" data-auth-mode="register">Зарегистрироваться</button>` : `Уже есть аккаунт? <button type="button" id="switchAuthMode" data-auth-mode="login">Войти</button>`}
                <span aria-hidden="true"> · </span>
                ${isTeacherPortal
                  ? `<button type="button" id="switchAuthPortal" data-auth-portal="student">Портал ученика</button>`
                  : `<button type="button" id="switchAuthPortal" data-auth-portal="teacher">Войти как учитель</button>`}
              </p>
            </form>
          </div>
        </div>
      </div>
    `;
  }

  // --------------------------------------------------
  // Event handling
  // --------------------------------------------------
  function bindEvents() {
    window.addEventListener('hashchange', handleRouteChange);

    document.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      if (target.closest('#blockedDismissBtn')) {
        const kind = target.closest('#blockedDismissBtn').getAttribute('data-blocked-kind') || (state.blocked && state.blocked.kind) || '';
        state.blocked = null;
        const next = kind === 'pending' ? '#/teacher-auth' : '#/auth';
        window.location.hash = next;
        state.route = next === '#/teacher-auth' ? 'teacher-auth' : 'auth';
        updateAuthFooter();
        render({ scroll: true });
        return;
      }

      if (target.closest('#logoutToTeacherAuthBtn')) {
        logout();
        window.location.hash = '#/teacher-auth';
        state.route = 'teacher-auth';
        render({ scroll: true });
        return;
      }

      // In-page route links (data-route-link)
      const routeLink = target.closest('[data-route-link]');
      if (routeLink) {
        // hash navigation handles rendering
        return;
      }

      const goBtn = target.closest('[data-go]');
      if (goBtn) {
        const go = goBtn.getAttribute('data-go');
        if (go === 'games') window.location.hash = '#/games';
        return;
      }

      // Games hub open buttons
      const openGame = target.closest('[data-open-game]');
      if (openGame) {
        const game = openGame.getAttribute('data-open-game');
        if (game === 'reaction') window.location.hash = '#/games/reaction';
        if (game === 'memory') window.location.hash = '#/games/memory';
        if (game === 'target') window.location.hash = '#/games/target';
        if (game === 'number-logic') window.location.hash = '#/games/number-logic';
        if (game === 'math-rush') window.location.hash = '#/games/math-rush';
        if (game === 'word-scramble') window.location.hash = '#/games/word-scramble';
        if (game === 'pattern-finder') window.location.hash = '#/games/pattern-finder';
        return;
      }

      const quizStart = target.closest('[data-quiz-start]');
      if (quizStart) {
        startQuiz(quizStart.getAttribute('data-quiz-start'));
        return;
      }
      const quizOption = target.closest('[data-quiz-option]');
      if (quizOption) {
        const route = state.route;
        const kind = route === 'game-number-logic' ? 'number' : (route === 'game-pattern-finder' ? 'pattern' : null);
        if (kind) answerQuiz(kind, Number(quizOption.getAttribute('data-quiz-option')));
        return;
      }
      const quizNext = target.closest('[data-quiz-next]');
      if (quizNext) {
        advanceQuiz(quizNext.getAttribute('data-quiz-next'));
        return;
      }

      if (target.closest('[data-math-start]')) { startMathRush(); return; }
      if (target.closest('[data-math-check]')) { checkMathAnswer(); return; }
      if (target.closest('[data-math-skip]')) { skipMathQuestion(); return; }

      if (target.closest('[data-word-start]')) { startWordScramble(); return; }
      if (target.closest('[data-word-check]')) { checkWordAnswer(); return; }
      if (target.closest('[data-word-hint]')) { useWordHint(); return; }

      const passwordToggle = target.closest('#passwordToggle');
      if (passwordToggle) {
        const input = document.getElementById('authPassword');
        if (input) {
          const show = input.type === 'password';
          input.type = show ? 'text' : 'password';
          passwordToggle.classList.toggle('is-visible', show);
          const label = show ? 'Скрыть пароль' : 'Показать пароль';
          passwordToggle.setAttribute('aria-label', label);
          passwordToggle.setAttribute('title', label);
        }
        return;
      }

      const switchAuth = target.closest('#switchAuthMode');
      if (switchAuth) {
        authState.mode = switchAuth.getAttribute('data-auth-mode') === 'register' ? 'register' : 'login';
        authState.error = null;
        authState.success = null;
        render();
        return;
      }

      if (target.closest('#logoutBtn')) {
        logout();
        return;
      }

      if (target.closest('#refreshLeaderboardBtn')) {
        loadLeaderboard();
        return;
      }

      if (target.closest('#refreshChatBtn')) {
        loadClassChat();
        return;
      }

      if (target.closest('#refreshDmBtn')) {
        if (state.chat.dm.peerId) loadDmMessages(state.chat.dm.peerId);
        else loadDmPeers();
        return;
      }

      const adminActionBtn = target.closest('[data-admin-action]');
      if (adminActionBtn) {
        const action = adminActionBtn.getAttribute('data-admin-action');
        const userId = adminActionBtn.getAttribute('data-user-id');
        const userName = adminActionBtn.getAttribute('data-user-name') || '';
        (async () => {
          try {
            if (action === 'ban') {
              const reason = await showDialog({
                title: 'Блокировка пользователя',
                message: `Укажите причину блокировки пользователя ${userName || ''}. Пользователь увидит её при входе.`,
                mode: 'prompt',
                inputType: 'text',
                placeholder: 'Например: нарушение правил',
                confirmText: 'Забанить',
                danger: true,
                minLength: 3
              });
              if (!reason) return;
              await apiFetch('/api/admin-action', { method:'POST', body: JSON.stringify({ action:'ban_user', userId, reason }) });
            } else if (action === 'unban') {
              await apiFetch('/api/admin-action', { method:'POST', body: JSON.stringify({ action:'unban_user', userId }) });
            } else if (action === 'clear_review') {
              await apiFetch('/api/admin-action', { method:'POST', body: JSON.stringify({ action:'clear_review', userId }) });
            } else if (action === 'approve_teacher') {
              await apiFetch('/api/admin-action', { method:'POST', body: JSON.stringify({ action:'approve_teacher', userId }) });
              await showDialog({ title: 'Готово', message: 'Аккаунт учителя подтверждён.', mode: 'alert', confirmText: 'OK' });
            } else if (action === 'reset_password') {
              const newPass = await showDialog({
                title: 'Сброс пароля',
                message: `Новый пароль для ${userName || 'пользователя'}:`,
                mode: 'prompt',
                placeholder: 'Минимум 6 символов',
                confirmText: 'Сохранить',
                minLength: 6
              });
              if (!newPass) return;
              await apiFetch('/api/admin-action', { method:'POST', body: JSON.stringify({ action:'reset_password', userId, password: newPass }) });
              await showDialog({ title: 'Готово', message: 'Пароль обновлён.', mode: 'alert', confirmText: 'OK' });
            }
            await loadAdminUsers();
          } catch (e) {
            await showDialog({ title: 'Ошибка', message: e.message || 'Ошибка', mode: 'alert', confirmText: 'OK', danger: true });
          }
        })();
        return;
      }

      if (target.closest('#refreshAdminUsersBtn')) {
        loadAdminUsers();
        return;
      }

      // Teacher portal switch
      const portalSwitch = target.closest('#switchAuthPortal');
      if (portalSwitch) {
        const portal = portalSwitch.getAttribute('data-auth-portal') === 'teacher' ? 'teacher-auth' : 'auth';
        authState.error = null;
        authState.success = null;
        window.location.hash = `#/${portal}`;
        if (state.route === portal) render();
        return;
      }
      if (target.closest('#refreshTeacherStatsBtn')) { loadTeacherStats(); return; }
      if (target.closest('#refreshTeacherBoardBtn')) { loadTeacherBoard(); return; }

      // Personal notes
      if (target.closest('#teacherNoteNew')) {
        (async () => {
          try {
            flushNoteSave();
            const data = await apiFetch('/api/teacher?resource=notes', {
              method: 'POST', body: JSON.stringify({ title: 'Новая заметка', body: '' })
            });
            if (data.note) {
              state.teacher.notes.unshift(data.note);
              state.teacher.activeNoteId = data.note.id;
            }
            state.teacher.noteStatus = 'Сохранено';
            render();
          } catch (e) {
            state.teacher.notesError = e.message || 'Не удалось создать заметку.';
            render();
          }
        })();
        return;
      }
      const noteItem = target.closest('[data-teacher-note-id]');
      if (noteItem) {
        if (noteItem.getAttribute('data-teacher-note-id') !== state.teacher.activeNoteId) {
          flushNoteSave();
          state.teacher.activeNoteId = noteItem.getAttribute('data-teacher-note-id');
          state.teacher.noteStatus = '';
          render();
        }
        return;
      }
      if (target.closest('#teacherNoteDelete')) {
        (async () => {
          const ok = await showDialog({
            title: 'Удалить заметку', message: 'Заметка будет удалена без возможности восстановления.',
            mode: 'confirm', confirmText: 'Удалить', danger: true
          });
          if (!ok || !state.teacher.activeNoteId) return;
          const id = state.teacher.activeNoteId;
          try {
            clearTimeout(state.teacher.noteSaveTimer);
            state.teacher.noteSaveTimer = null;
            await apiFetch('/api/teacher?resource=notes', { method: 'DELETE', body: JSON.stringify({ id }) });
            state.teacher.notes = state.teacher.notes.filter(n => n.id !== id);
            state.teacher.activeNoteId = state.teacher.notes[0]?.id || null;
            render();
          } catch (e) {
            state.teacher.notesError = e.message || 'Не удалось удалить заметку.';
            render();
          }
        })();
        return;
      }

      // Personal training sets
      const setEdit = target.closest('[data-teacher-set-edit]');
      if (setEdit) {
        state.teacher.editingSetId = setEdit.getAttribute('data-teacher-set-edit');
        state.teacher.draftReady = false;
        state.teacher.setsError = null;
        render();
        return;
      }
      if (target.closest('#teacherSetCancel')) {
        state.teacher.editingSetId = null;
        state.teacher.draftReady = false;
        state.teacher.setsError = null;
        render();
        return;
      }
      const setDelete = target.closest('[data-teacher-set-delete]');
      if (setDelete) {
        (async () => {
          const ok = await showDialog({
            title: 'Удалить набор', message: 'Набор и все его элементы будут удалены.',
            mode: 'confirm', confirmText: 'Удалить', danger: true
          });
          if (!ok) return;
          const id = setDelete.getAttribute('data-teacher-set-delete');
          try {
            await apiFetch('/api/teacher?resource=sets', { method: 'DELETE', body: JSON.stringify({ id }) });
            state.teacher.sets = state.teacher.sets.filter(s => s.id !== id);
            if (state.teacher.editingSetId === id) state.teacher.editingSetId = null;
            if (state.teacher.practice && state.teacher.practice.setId === id) state.teacher.practice = null;
            render();
          } catch (e) {
            state.teacher.setsError = e.message || 'Не удалось удалить набор.';
            render();
          }
        })();
        return;
      }
      const practiceStart = target.closest('[data-teacher-practice-start]');
      if (practiceStart) {
        const id = practiceStart.getAttribute('data-teacher-practice-start');
        const set = state.teacher.sets.find(s => s.id === id);
        if (set && set.items && set.items.length) {
          const items = set.items.slice().sort(() => Math.random() - 0.5).map(item => {
            if (set.kind !== 'quiz') return item;
            const answers = normalizeTeacherQuizAnswers(item);
            return { ...item, answers };
          });
          state.teacher.practice = {
            setId: id, title: set.title, kind: set.kind,
            items,
            index: 0, revealed: false, correct: 0, picked: [], correctSet: [],
          };
        }
        render();
        return;
      }
      if (target.closest('[data-teacher-practice-reveal]')) {
        if (state.teacher.practice) { state.teacher.practice.revealed = true; render(); }
        return;
      }
      const practiceOption = target.closest('[data-teacher-practice-option]');
      if (practiceOption) {
        const p = state.teacher.practice;
        if (p && !p.revealed && p.kind === 'quiz') {
          const chosen = Number(practiceOption.getAttribute('data-teacher-practice-option'));
          if (!Number.isInteger(chosen)) return;
          const picked = new Set(Array.isArray(p.picked) ? p.picked : []);
          if (picked.has(chosen)) picked.delete(chosen); else picked.add(chosen);
          p.picked = Array.from(picked).sort((a,b) => a-b);
          render();
        }
        return;
      }
      if (target.closest('[data-teacher-practice-check]')) {
        const p = state.teacher.practice;
        if (p && !p.revealed && p.kind === 'quiz') {
          const item = p.items[p.index];
          const correctSet = Array.isArray(item.answers) && item.answers.length ? item.answers : normalizeTeacherQuizAnswers(item);
          const picked = Array.isArray(p.picked) ? p.picked.slice().sort((a,b)=>a-b) : [];
          p.correctSet = correctSet.slice().sort((a,b)=>a-b);
          p.revealed = true;
          const same = picked.length === p.correctSet.length && picked.every((v, i) => v === p.correctSet[i]);
          if (same) p.correct += 1;
          render();
        }
        return;
      }
      if (target.closest('[data-teacher-practice-next]')) {
        const p = state.teacher.practice;
        if (p) {
          if (p.index + 1 >= p.items.length) p.items = [];
          else { p.index += 1; p.revealed = false; p.picked = []; p.correctSet = []; }
          if (!p.items.length) state.teacher.practice = null;
          render();
        }
        return;
      }
      if (target.closest('[data-teacher-practice-stop]')) {
        state.teacher.practice = null;
        render();
        return;
      }

      // Teacher training builder (interactive quiz/vocab editor)
      if (target.id === 'addVocabRow') {
        readTeacherDraftFromDom();
        state.teacher.draftVocab = (state.teacher.draftVocab || []).concat([{ term: '', definition: '' }]);
        render();
        return;
      }
      const vocabRemove = target.closest('[data-vocab-remove]');
      if (vocabRemove) {
        readTeacherDraftFromDom();
        const idx = Number(vocabRemove.getAttribute('data-vocab-remove'));
        const rows = (state.teacher.draftVocab || []).slice();
        if (rows.length > 1 && Number.isInteger(idx)) { rows.splice(idx, 1); state.teacher.draftVocab = rows; render(); }
        return;
      }
      if (target.id === 'addQuizQuestion') {
        readTeacherDraftFromDom();
        state.teacher.draftQuiz = (state.teacher.draftQuiz || []).concat([{ question: '', options: [{ text: '', correct: false }, { text: '', correct: false }] }]);
        render();
        return;
      }
      const quizRemove = target.closest('[data-quiz-remove]');
      if (quizRemove) {
        readTeacherDraftFromDom();
        const idx = Number(quizRemove.getAttribute('data-quiz-remove'));
        const qs = (state.teacher.draftQuiz || []).slice();
        if (qs.length > 1 && Number.isInteger(idx)) { qs.splice(idx, 1); state.teacher.draftQuiz = qs; render(); }
        return;
      }
      const addOpt = target.closest('[data-quiz-add-option]');
      if (addOpt) {
        readTeacherDraftFromDom();
        const qIdx = Number(addOpt.getAttribute('data-quiz-add-option'));
        const qs = (state.teacher.draftQuiz || []).slice();
        if (qs[qIdx]) {
          const opts = (qs[qIdx].options || []).slice();
          if (opts.length < 8) { opts.push({ text: '', correct: false }); qs[qIdx] = { ...qs[qIdx], options: opts }; state.teacher.draftQuiz = qs; render(); }
        }
        return;
      }
      const optRemove = target.closest('[data-quiz-option-remove]');
      if (optRemove) {
        readTeacherDraftFromDom();
        const parts = String(optRemove.getAttribute('data-quiz-option-remove') || '').split(':');
        const qIdx = Number(parts[0]);
        const oIdx = Number(parts[1]);
        const qs = (state.teacher.draftQuiz || []).slice();
        if (qs[qIdx] && Number.isInteger(oIdx)) {
          const opts = (qs[qIdx].options || []).slice();
          if (opts.length > 2) { opts.splice(oIdx, 1); qs[qIdx] = { ...qs[qIdx], options: opts }; state.teacher.draftQuiz = qs; render(); }
        }
        return;
      }

      // Teacher tools and presentation mode
      const toolBtn = target.closest('[data-tool-action]');
      if (toolBtn) { handleToolAction(toolBtn.getAttribute('data-tool-action')); return; }
      const presentBtn = target.closest('[data-present-action]');
      if (presentBtn) { handlePresentationAction(presentBtn.getAttribute('data-present-action')); return; }

      // Schedule day tabs
      const dayTab = target.closest('[data-day]');
      if (dayTab) {
        state.scheduleDay = dayTab.getAttribute('data-day');
        updateScheduleContent();
        return;
      }

      // Schedule view toggle
      const viewBtn = target.closest('[data-schedule-view]');
      if (viewBtn) {
        const v = viewBtn.getAttribute('data-schedule-view');
        if (v === 'day' || v === 'week') {
          state.scheduleView = v;
          saveScheduleView(v);
          updateScheduleContent();
        }
        return;
      }

      // Reaction game
      if (target.closest('#reactionStartBtn')) {
        startReactionTest();
        return;
      }
      if (target.closest('#reactionResetBtn')) {
        resetReaction(false);
        render();
        return;
      }
      if (target.closest('#reactionArea')) {
        handleReactionAreaClick();
        return;
      }

      // Memory game
      if (target.closest('#memoryStartBtn')) {
        startMemoryGame();
        return;
      }
      if (target.closest('#memoryRestartBtn')) {
        startMemoryGame();
        return;
      }
      if (target.closest('#memoryResetBtn')) {
        resetMemory(false);
        render();
        return;
      }
      const memoryTile = target.closest('[data-memory-tile]');
      if (memoryTile) {
        handleMemoryTileClick(Number(memoryTile.getAttribute('data-memory-tile')));
        return;
      }

      // Target game
      if (target.closest('#targetStartBtn')) {
        startTargetRound();
        return;
      }
      if (target.closest('#targetResetBtn')) {
        state.target.bestScore = null;
        resetTarget();
        render();
        return;
      }
      const targetEl = target.closest('[data-target-id]');
      if (targetEl) {
        hitTarget(Number(targetEl.getAttribute('data-target-id')));
        return;
      }
    });


    // Forms
    document.addEventListener('submit', async (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;

      if (form.id === 'authForm') {
        event.preventDefault();
        authState.loading = true;
        authState.error = null;
        authState.success = null;
        render();
        try {
          const formData = new FormData(form);
          const email = String(formData.get('email') || '').trim();
          const password = String(formData.get('password') || '');
          const teacherPortal = state.route === 'teacher-auth';
          if (authState.mode === 'register') {
            const name = String(formData.get('name') || '').trim();
            const classKey = String(formData.get('classKey') || '').trim();
            const accountType = String(formData.get('accountType') || (teacherPortal ? 'teacher' : 'student'));
            const data = await apiFetch('/api/auth-register', { method: 'POST', body: JSON.stringify({ name, email, password, classKey, accountType }) });
            if (data.token && data.user) {
              saveAuth({ token: data.token, refresh_token: data.refresh_token, expires_at: data.expires_at }, data.user);
              state.user = data.user;
              state.blocked = null;
              if (state.user.class_key && state.user.role !== 'teacher') { state.selectedClass = state.user.class_key; saveClass(state.user.class_key); }
              authState.loading = false;
              updateAuthFooter();
              if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();
              await loadAnnouncements();
              ensureRealtime();
              const target = teacherPortal && isTeacherRole(state.user) ? '#/teacher' : '#/';
              window.location.hash = target;
              state.route = target === '#/teacher' ? 'teacher' : 'dashboard';
              render({ scroll: true });
              return;
            }
            authState.loading = false;
            authState.success = data.message || 'Аккаунт создан. Теперь войдите.';
            authState.mode = 'login';
            render();
            return;
          } else {
            const data = await apiFetch('/api/auth-login', { method: 'POST', body: JSON.stringify({ email, password }) });
            saveAuth({ token: data.token, refresh_token: data.refresh_token, expires_at: data.expires_at }, data.user);
            state.user = data.user;
            state.blocked = null;
            state.maintenance = data.maintenance || { enabled: false, message: '' };
            if (state.user.class_key && state.user.role !== 'teacher') { state.selectedClass = state.user.class_key; saveClass(state.user.class_key); }
            if (isTeacherRole(state.user)) {
              const saved = state.scheduleClass || loadClass();
              state.scheduleClass = (saved && getSchedules()[getGradeFromClass(saved)] && getSchedules()[getGradeFromClass(saved)][saved]) ? saved : getDefaultClass();
              state.selectedClass = state.scheduleClass;
            }
            authState.loading = false;
            updateAuthFooter();
            if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();
            await loadAnnouncements();
            ensureRealtime();
            const target = teacherPortal && isTeacherRole(state.user) ? '#/teacher' : '#/';
            window.location.hash = target;
            state.route = target === '#/teacher' ? 'teacher' : 'dashboard';
            render({ scroll: true });
            return;
          }
        } catch (e) {
          authState.loading = false;
          if (e && e.data && e.data.error === 'pending') {
            authState.error = e.data.message || 'Аккаунт учителя ожидает подтверждения администратором.';
            authState.mode = 'login';
            render();
            return;
          }
          if (e && e.status === 403 && e.data && (e.data.error === 'maintenance' || e.data.error === 'banned')) {
            state.maintenance = e.data.maintenance || state.maintenance;
            state.blocked = {
              kind: e.data.error === 'banned' ? 'ban' : 'maintenance',
              reason: e.data.error === 'banned'
                ? (e.data.reason || 'Причина не указана. Обратитесь к администратору.')
                : ((e.data.maintenance && e.data.maintenance.message) || 'Включён режим обслуживания. Попробуйте позже.')
            };
            render({ scroll: true });
            return;
          }
          authState.error = e.message || 'Не удалось выполнить запрос.';
          render();
        }
        return;
      }

      if (form.id === 'chatForm' || form.id === 'dmForm') {
        event.preventDefault();
        const isDm = form.id === 'dmForm';
        const input = document.getElementById(isDm ? 'dmInput' : 'chatInput');
        const body = String((input && input.value) || '').trim();
        if (!body || (isDm && !state.chat.dm.peerId)) return;
        try {
          const payload = isDm
            ? { action: 'dm', recipientId: state.chat.dm.peerId, body }
            : { action: 'class', classKey: state.chat.classKey || getEffectiveClass(), body };
          const data = await apiFetch('/api/chat', { method: 'POST', body: JSON.stringify(payload) });
          if (input) input.value = '';
          appendLiveMessage(isDm ? 'dm' : 'class', data.message);
        } catch (e) {
          const errorNode = document.getElementById(isDm ? 'dmError' : 'chatError');
          if (errorNode) errorNode.textContent = e.message || 'Не удалось отправить сообщение.';
        }
        return;
      }

      if (form.id === 'teacherSetForm') {
        event.preventDefault();
        const t = state.teacher;
        const title = String(document.getElementById('teacherSetTitle')?.value || '').trim();
        const description = String(document.getElementById('teacherSetDescription')?.value || '').trim();
        const kindSel = document.getElementById('teacherSetKind');
        const kind = String((kindSel && kindSel.value) || t.draftKind || 'vocabulary');
        if (!title) { t.setsError = 'Введите название набора.'; render(); return; }
        readTeacherDraftFromDom();
        let items;
        try {
          items = collectTeacherSetItems(kind);
        } catch (e) {
          t.setsError = e.message;
          render();
          return;
        }
        try {
          const editingId = t.editingSetId;
          const data = await apiFetch('/api/teacher?resource=sets', {
            method: editingId ? 'PATCH' : 'POST',
            body: JSON.stringify(editingId ? { id: editingId, title, description, kind, items } : { title, description, kind, items })
          });
          if (data.set) {
            const idx = t.sets.findIndex(s => s.id === data.set.id);
            if (idx >= 0) t.sets[idx] = data.set;
            else t.sets.unshift(data.set);
          }
          t.editingSetId = null;
          t.setsError = null;
          t.draftReady = false;
          t.draftKind = 'vocabulary';
          t.draftVocab = [{ term: '', definition: '' }];
          t.draftQuiz = [{ question: '', options: [{ text: '', correct: false }, { text: '', correct: false }] }];
          render();
        } catch (e) {
          t.setsError = e.message || 'Не удалось сохранить набор.';
          render();
        }
        return;
      }

      if (form.id === 'maintenanceForm') {
        event.preventDefault();
        try {
          const enabled = document.getElementById('maintenanceEnabled').checked;
          const message = document.getElementById('maintenanceMessage').value;
          await apiFetch('/api/admin-action', { method:'POST', body: JSON.stringify({ action:'set_maintenance', enabled, message }) });
          state.maintenance = { enabled, message };
          const el = document.getElementById('maintenanceStatus'); if (el) el.textContent = 'Сохранено.';
        } catch (e) {
          const el = document.getElementById('maintenanceStatus'); if (el) el.textContent = e.message || 'Ошибка';
        }
        return;
      }

      if (form.id === 'announcementForm') {
        event.preventDefault();
        try {
          const title = document.getElementById('announcementTitle').value;
          const body = document.getElementById('announcementBody').value;
          await apiFetch('/api/admin-action', { method:'POST', body: JSON.stringify({ action:'create_announcement', title, body }) });
          document.getElementById('announcementTitle').value = '';
          document.getElementById('announcementBody').value = '';
          const el = document.getElementById('announcementStatus'); if (el) el.textContent = 'Опубликовано.';
          await loadAnnouncements();
        } catch (e) {
          const el = document.getElementById('announcementStatus'); if (el) el.textContent = e.message || 'Ошибка';
        }
        return;
      }
    });

    // Autosave notes and remember tool settings without rebuilding the page.
    document.addEventListener('input', (event) => {
      const el = event.target;
      if (!(el instanceof HTMLElement)) return;
      if (state.route === 'teacher-notes' && (el.id === 'noteTitle' || el.id === 'noteBody')) {
        const status = document.getElementById('noteSaveStatus');
        if (status) status.textContent = 'Изменения сохраняются…';
        if (state.teacher.noteSaveTimer) clearTimeout(state.teacher.noteSaveTimer);
        state.teacher.noteSaveTimer = setTimeout(saveActiveNote, 700);
        return;
      }
      if (state.route === 'teacher-tools') {
        if (el.id === 'toolNumberMin') state.teacher.tools.min = el.value;
        if (el.id === 'toolNumberMax') state.teacher.tools.max = el.value;
        if (el.id === 'toolNames') state.teacher.tools.names = el.value;
        if (el.id === 'toolChoices') state.teacher.tools.choices = el.value;
        if (el.id === 'toolWheelNames') state.teacher.tools.wheelNames = el.value;
      }
    });

    document.addEventListener('change', (event) => {
      const el = event.target;
      if (!(el instanceof HTMLElement)) return;
      if (el.id === 'chatClass') {
        const next = String(el.value || getEffectiveClass());
        if (!isValidScheduleClass(next)) return;
        state.chat.classKey = next;
        state.scheduleClass = next;
        state.selectedClass = next;
        saveClass(next);
        loadClassChat();
        return;
      }
      if (el.id === 'dmPeer') {
        const peerId = String(el.value || '');
        state.chat.dm.peerId = peerId || null;
        state.chat.dm.messages = [];
        state.chat.dm.loading = false;
        state.chat.dm.error = null;
        updateDmPeersInPlace();
        if (peerId) loadDmMessages(peerId);
        return;
      }
      if (el.matches('[data-present-game]')) {
        const gameKey = String(el.value || 'reaction');
        if (!PRESENTATION_GAMES[gameKey]) return;
        resetPresentationSession();
        window.location.hash = `#/present/${gameKey}`;
        return;
      }
      if (el.id === 'teacherScheduleClass') {
        const next = String(el.value || getDefaultClass());
        state.scheduleClass = isValidScheduleClass(next) ? next : getDefaultClass();
        state.selectedClass = state.scheduleClass;
        saveClass(state.scheduleClass);
        render();
        return;
      }
      if (el.id === 'teacherSetKind') {
        if (state.teacher.editingSetId) return;
        readTeacherDraftFromDom();
        state.teacher.draftKind = String(el.value || 'vocabulary');
        render();
        return;
      }
    });

    // Keep auth alive after long background periods and resubscribe realtime.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !state.user || state.blocked) return;
      syncSession().finally(() => {
        if (state.user && !state.blocked) ensureRealtime();
      });
    });

    // Keyboard support for reaction area
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        const active = document.activeElement;
        if (active && active.id === 'mathAnswerInput' && state.route === 'game-math-rush') {
          event.preventDefault();
          checkMathAnswer();
          return;
        }
        if (active && active.id === 'wordInput' && state.route === 'game-word-scramble') {
          event.preventDefault();
          checkWordAnswer();
          return;
        }
      }
      if (state.route !== 'game-reaction') return;
      const area = document.getElementById('reactionArea');
      if (!area) return;
      if (event.key === ' ' || event.key === 'Enter') {
        // Ignore if focus is on a button
        if (document.activeElement && document.activeElement.tagName === 'BUTTON') return;
        event.preventDefault();
        handleReactionAreaClick();
      }
    });
  }

  function initClassSelectors() {
    function refreshSelectors() {
      const note = document.getElementById('classLockNote');
      const mobileBadge = document.getElementById('mobileClassBadge');
      const effective = getEffectiveClass();
      const label = classLabel(effective);
      if (note) note.textContent = state.user ? `Класс: ${label}` : 'SL165';
      if (mobileBadge) mobileBadge.textContent = state.user ? label : '';
    }
    refreshSelectors();
    window.__briefRefreshClassSelectors = refreshSelectors;
  }

  function updateAuthFooter() {
    const link = document.getElementById('footerAuthLink');
    const adminLink = document.getElementById('footerAdminLink');
    if (link) {
      link.textContent = state.user ? 'Профиль' : 'Войти';
      link.href = state.user ? '#/profile' : '#/auth';
    }
    if (adminLink) {
      adminLink.style.display = (state.user && state.user.role === 'admin') ? '' : 'none';
    }
    const teacherAuthLink = document.getElementById('footerTeacherAuthLink');
    if (teacherAuthLink) {
      teacherAuthLink.style.display = isTeacherRole(state.user) ? 'none' : '';
    }
    const teacherHubLink = document.getElementById('footerTeacherHubLink');
    if (teacherHubLink) {
      teacherHubLink.style.display = isTeacherRole(state.user) ? '' : 'none';
    }
  }

  // --------------------------------------------------
  // Init
  // --------------------------------------------------
  let initialized = false;
  async function init() {
    if (initialized) return;
    initialized = true;
    const initialRoute = parseRoute();
    // Login first: both public auth portals are allowed, nothing else is.
    state.route = initialRoute === 'teacher-auth' ? 'teacher-auth' : 'auth';
    const today = getTodayKey();
    if (today) state.scheduleDay = today;
    bindEvents();
    initClassSelectors();
    render();

    await syncSession();
    updateAuthFooter();
    if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();

    if (state.user) {
      if (!state.presentation) await loadAnnouncements();
      // If logged in and on an auth route, open the right home page.
      let target = initialRoute;
      if (initialRoute === 'auth' || initialRoute === 'dashboard' || initialRoute === 'teacher-auth') {
        if (isTeacherRole(state.user)) target = 'teacher';
        else if (initialRoute === 'teacher-auth') target = 'teacher-auth'; // show "log in as teacher" explanation
        else target = 'dashboard';
      }
      state.route = target;
      if (state.route === 'admin' && state.user.role !== 'admin') state.route = 'dashboard';
      // Keep URL in sync with resolved route (avoids teacher hub showing under #/teacher-auth).
      const routeToHash = {
        dashboard: '#/', schedule: '#/schedule', games: '#/games', leaderboard: '#/leaderboard',
        chat: '#/chat', messages: '#/messages',
        auth: '#/auth', 'teacher-auth': '#/teacher-auth', teacher: '#/teacher', 'teacher-present': '#/present', 'teacher-stats': '#/teacher/stats',
        'teacher-leaderboard': '#/teacher/leaderboard', 'teacher-training': '#/teacher/training',
        'teacher-notes': '#/teacher/notes', 'teacher-tools': '#/teacher/tools', admin: '#/admin', profile: '#/profile'
      };
      const wantHash = routeToHash[state.route];
      if (wantHash && window.location.hash !== wantHash) window.location.hash = wantHash;
      // Keep teacher deep links; render() shows an explicit access message for non-teachers.
      if (state.route === 'leaderboard') loadLeaderboard();
      if (state.route === 'chat') loadClassChat();
      if (state.route === 'messages') loadDmPeers();
      if (state.route === 'teacher-stats' && isTeacherRole(state.user)) loadTeacherStats();
      if (state.route === 'teacher-leaderboard' && isTeacherRole(state.user)) loadTeacherBoard();
      if (state.route === 'teacher-notes' && isTeacherRole(state.user)) loadTeacherNotes();
      if (state.route === 'teacher-training' && isTeacherRole(state.user)) loadTeacherSets();
      if (state.route === 'admin' && state.user.role === 'admin') loadAdminUsers();
    } else {
      state.route = initialRoute === 'teacher-auth' ? 'teacher-auth' : 'auth';
    }

    render();
    if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();

    // Keep "current / next lesson" indicators fresh without heavy polling.
    setInterval(() => {
      if (state.route === 'schedule') updateScheduleContent();
      else if (state.route === 'dashboard') updateDashboardLive();
    }, 60000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
