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
  const AUTH_USER_KEY = 'brief_sl165_user';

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
  function getEffectiveClass() {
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
    const classLabelText = classLabel(classKey);
    const dayKey = state.scheduleDay;
    const todayKey = getTodayKey();
    const view = state.scheduleView;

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

    const headerMeta = `
      <p class="meta-date">${escapeHtml(classLabelText)}</p>
      <p class="meta-weekday">школа SL165</p>
    `;

    return `
      <div class="page page-schedule">
        ${renderPageHeader(
          'Расписание',
          'Уроки на неделю',
          `Класс ${escapeHtml(classLabelText)}. Выберите день или посмотрите всю неделю сразу.`,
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
        <div style="margin-bottom: 20px;">
          <a class="btn btn-secondary btn-sm" href="#/leaderboard">Таблица лидеров</a>
        </div>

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
              <p class="game-panel-desc">Нажмите на область, когда она станет зелёной. Слишком раннее нажатие не засчитывается.</p>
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
  // Routing & rendering
  // --------------------------------------------------
  function parseRoute() {
    const hash = window.location.hash || '#/';
    const path = hash.replace(/^#\/?/, '').replace(/\/$/, '');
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
    if (path === 'auth') return 'auth';
    if (path === 'admin') return 'admin';
    if (path === 'profile') return 'profile';
    return 'dashboard';
  }

  function stopAllGameTimers() {
    clearTimeout(state.reaction.timeoutId);
    state.reaction.timeoutId = null;

    clearMemoryTimers();

    clearTargetTimers();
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
    const title = isBan ? 'Аккаунт заблокирован' : 'Приложение заблокировано';
    const lead = isBan
      ? 'Ваш аккаунт заблокирован администратором.'
      : 'Приложение временно заблокировано администратором.';
    const reason = blocked.reason || (isBan
      ? 'Причина не указана. Обратитесь к администратору.'
      : 'Включён режим обслуживания. Попробуйте позже.');
    const note = isBan
      ? 'Если вы считаете блокировку ошибочной, обратитесь к администратору.'
      : 'Если вы администратор, войдите под админ-аккаунтом, чтобы отключить режим обслуживания.';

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
            <p class="blocked-label">Причина блокировки</p>
            <p class="blocked-reason">${escapeHtml(reason)}</p>
            <p class="field-hint">${note}</p>
            <div class="form-actions" style="margin-top: 18px;">
              <button type="button" class="btn btn-secondary btn-sm" id="blockedDismissBtn">Попробовать другой аккаунт</button>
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

    // Route guard: login first
    const publicRoute = state.route === 'auth';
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
    if (state.user && state.route === 'auth' && authState.mode !== 'register' && authState.mode !== 'login') {
      // noop
    }
    if (state.maintenance.enabled && state.user && state.user.role !== 'admin' && state.route !== 'auth' && state.route !== 'profile') {
      root.innerHTML = renderBlockedPage({ kind: 'maintenance', reason: state.maintenance.message || '' });
      return;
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
      case 'auth': html = renderAuthPage(); break;
      case 'admin': html = renderAdminPage(); break;
      case 'profile': html = renderProfilePage(); break;
      default: html = renderDashboard(); break;
    }
    // announcements banner on main app pages (own slot for targeted updates)
    if (state.user && !['auth','admin'].includes(state.route)) {
      html = `<div id="announcements-slot">${renderAnnouncementsBanner()}</div>` + html;
    }
    root.innerHTML = html;

    // Highlight nav
    const accountLink = document.getElementById('sidebarAccountLink');
    if (accountLink) {
      accountLink.href = state.user ? '#/profile' : '#/auth';
      const accountLabel = document.getElementById('sidebarAccountLabel');
      if (accountLabel) accountLabel.textContent = state.user ? 'Аккаунт' : 'Войти';
    }
    const navRoute = state.route.startsWith('game-') ? 'games' : (state.route === 'leaderboard' ? 'games' : state.route);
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
      state.route = newRoute;
      if (newRoute === 'schedule') {
        const today = getTodayKey();
        if (today) state.scheduleDay = today;
      }
      render({ scroll: true });
      if (newRoute === 'leaderboard') loadLeaderboard();
      if (newRoute === 'admin' && state.user && state.user.role === 'admin') loadAdminUsers();
      if (state.user && newRoute !== 'auth') loadAnnouncements();
    }
  }

  // --------------------------------------------------
  // Auth / API helpers
  // --------------------------------------------------
  function loadAuth() {
    try {
      const token = localStorage.getItem(AUTH_TOKEN_KEY);
      const userRaw = localStorage.getItem(AUTH_USER_KEY);
      return { token: token || null, user: userRaw ? JSON.parse(userRaw) : null };
    } catch (e) { return { token: null, user: null }; }
  }
  function saveAuth(token, user) {
    try {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
    } catch (e) { /* ignore */ }
  }
  function clearAuth() {
    try { localStorage.removeItem(AUTH_TOKEN_KEY); localStorage.removeItem(AUTH_USER_KEY); } catch(e) {}
  }
  // Full client-side logout: token AND in-memory user must be cleared together,
  // otherwise the UI still behaves as logged-in until a page reload.
  function logout() {
    clearAuth();
    state.user = null;
    state.authChecked = true;
    state.announcements = [];
    state.maintenance = { enabled: false, message: '' };
    state.blocked = null;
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
    const auth = getAuth();
    opts.headers = Object.assign({}, opts.headers);
    if (auth.token) opts.headers['Authorization'] = 'Bearer ' + auth.token;
    if (opts.body && !opts.headers['Content-Type']) opts.headers['Content-Type'] = 'application/json';
    const res = await fetch(path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error((data && data.error) || 'Ошибка запроса');
      err.status = res.status;
      err.data = data;
      // If session became invalid/banned or maintenance is on, force local logout and show the reason.
      const isBlockedError = res.status === 403 && data && (
        data.error === 'banned' || data.error === 'maintenance' || data.error === 'Аккаунт заблокирован.'
      );
      if (res.status === 401 || isBlockedError) {
        clearAuth();
        state.user = null;
        state.authChecked = true;
        if (data && data.error === 'banned') {
          state.blocked = { kind: 'ban', reason: data.reason || 'Причина не указана. Обратитесь к администратору.' };
        } else if (data && data.error === 'maintenance') {
          state.maintenance = data.maintenance || state.maintenance;
          state.blocked = { kind: 'maintenance', reason: (data.maintenance && data.maintenance.message) || '' };
        }
        updateAuthFooter();
        if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();
        if (state.route !== 'auth') window.location.hash = '#/auth';
      }
      throw err;
    }
    return data;
  }

  async function syncSession() {
    const auth = getAuth();
    if (!auth.token) {
      state.user = null;
      state.authChecked = true;
      return null;
    }
    try {
      const data = await apiFetch('/api/me', { method: 'GET' });
      state.user = data.user;
      state.blocked = null;
      state.maintenance = data.maintenance || { enabled: false, message: '' };
      if (state.user && state.user.class_key) {
        state.selectedClass = state.user.class_key;
        saveClass(state.user.class_key);
      }
      saveAuth(auth.token, data.user);
      state.authChecked = true;
      return data.user;
    } catch (e) {
      if (e && e.status === 403 && e.data && e.data.maintenance) {
        state.maintenance = e.data.maintenance;
        state.blocked = { kind: 'maintenance', reason: e.data.maintenance.message || '' };
      } else if (e && e.status === 403 && e.data && e.data.error === 'banned') {
        state.blocked = { kind: 'ban', reason: e.data.reason || 'Причина не указана. Обратитесь к администратору.' };
      }
      // apiFetch already clears invalid/banned sessions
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
              <p class="panel-subtitle">${u.role === 'admin' ? 'Администратор' : 'Ученик'}</p>
            </div>
          </div>
          <div class="panel-body">
            <div class="form-stack">
              <p style="font-size:15px; color:var(--ink);"><strong>Имя:</strong> ${escapeHtml(u.name || '—')}</p>
              <p style="font-size:15px; color:var(--ink);"><strong>Email:</strong> ${escapeHtml(u.email || '—')}</p>
              <p style="font-size:15px; color:var(--ink);"><strong>Класс:</strong> ${escapeHtml(classLabel(u.class_key || ''))}</p>
              <p style="font-size:14px; color:var(--ink-muted);">Расписание и игры настроены под ваш класс. Для смены класса обратитесь к администратору.</p>
              ${u.role === 'admin' ? `<p><a class="btn btn-secondary btn-sm" href="#/admin">Открыть админ-панель</a></p>` : ''}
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
                    </td>
                    <td>
                      <div class="admin-actions">
                        ${u.role !== 'admin' ? `
                          ${u.status !== 'banned' ? `<button type="button" class="btn btn-ghost btn-sm" data-admin-action="ban" data-user-id="${escapeHtml(u.id)}">Бан</button>` : `<button type="button" class="btn btn-ghost btn-sm" data-admin-action="unban" data-user-id="${escapeHtml(u.id)}">Разбан</button>`}
                          ${u.status === 'review' ? `<button type="button" class="btn btn-ghost btn-sm" data-admin-action="clear_review" data-user-id="${escapeHtml(u.id)}">Снять метку</button>` : ''}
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
    if (!el) return;
    el.outerHTML = renderAdminUsersSection();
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
        ${renderPageHeader('Админ', 'Панель управления', 'Пользователи, результаты, модерация, объявления и режим обслуживания.', renderMetaDate())}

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
    if (!auth.token || !state.user) return { skipped: true, reason: 'not-auth' };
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
      window.location.hash = '#/profile';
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
    return `
      <div class="page page-auth">
        ${renderPageHeader('Аккаунт', isLogin ? 'Вход' : 'Регистрация', 'Войдите, чтобы сохранять результаты в рейтинге. Для предпросмотра можно играть и без аккаунта.', renderMetaDate())}
        <div class="panel auth-panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">${isLogin ? 'Вход в аккаунт' : 'Создать аккаунт'}</h2>
              <p class="panel-subtitle">Email и пароль</p>
            </div>
          </div>
          <div class="panel-body">
            <form class="form-stack" id="authForm" novalidate>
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
              ${!isLogin ? `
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
        state.blocked = null;
        window.location.hash = '#/auth';
        state.route = 'auth';
        updateAuthFooter();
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
          if (authState.mode === 'register') {
            const name = String(formData.get('name') || '').trim();
            const classKey = String(formData.get('classKey') || state.selectedClass).trim();
            const data = await apiFetch('/api/auth-register', { method: 'POST', body: JSON.stringify({ name, email, password, classKey }) });
            if (data.token && data.user) {
              saveAuth(data.token, data.user);
              state.user = data.user;
              state.blocked = null;
              if (state.user.class_key) { state.selectedClass = state.user.class_key; saveClass(state.user.class_key); }
              authState.loading = false;
              updateAuthFooter();
              if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();
              await loadAnnouncements();
              window.location.hash = '#/';
              state.route = 'dashboard';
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
            saveAuth(data.token, data.user);
            state.user = data.user;
            state.blocked = null;
            state.maintenance = data.maintenance || { enabled: false, message: '' };
            if (state.user.class_key) { state.selectedClass = state.user.class_key; saveClass(state.user.class_key); }
            authState.loading = false;
            updateAuthFooter();
            if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();
            await loadAnnouncements();
            window.location.hash = '#/';
            state.route = 'dashboard';
            render({ scroll: true });
            return;
          }
        } catch (e) {
          authState.loading = false;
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
  }

  // --------------------------------------------------
  // Init
  // --------------------------------------------------
  let initialized = false;
  async function init() {
    if (initialized) return;
    initialized = true;
    const initialRoute = parseRoute();
    state.route = initialRoute === 'auth' ? 'auth' : 'auth'; // login first
    const today = getTodayKey();
    if (today) state.scheduleDay = today;
    bindEvents();
    initClassSelectors();
    render();

    await syncSession();
    updateAuthFooter();
    if (window.__briefRefreshClassSelectors) window.__briefRefreshClassSelectors();

    if (state.user) {
      await loadAnnouncements();
      // If logged in and on auth route, go to dashboard; otherwise respect hash (admin/profile/etc.)
      const target = (initialRoute === 'auth' || initialRoute === 'dashboard') ? 'dashboard' : initialRoute;
      state.route = target;
      if (state.route === 'admin' && state.user.role !== 'admin') state.route = 'dashboard';
      if (state.route === 'leaderboard') loadLeaderboard();
      if (state.route === 'admin' && state.user.role === 'admin') loadAdminUsers();
    } else {
      state.route = 'auth';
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
