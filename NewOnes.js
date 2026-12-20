function parseRoute() {
    const hash = window.location.hash || '#/';
    const path = hash.replace(/^#\/?/, '').replace(/\/$/, '');
    state.presentation = false;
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