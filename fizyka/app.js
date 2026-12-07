const lessons = window.physicsLessons;
const storageKey = 'fizyka.tim.v1';
const targetSeconds = 600;
const limitSeconds = 900;
const idleMs = 120000;
const breakMs = 30 * 60 * 1000;
const screen = document.getElementById('screen');
const language = document.getElementById('language');

function esc(value) {
  const map = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
  return String(value).replace(/[&<>"']/g, function (char) { return map[char]; });
}
function t(text) {
  return esc(text[0]) + (text[0] === text[1] ? '' : '<span class="translation" lang="ru">' + esc(text[1]) + '</span>');
}
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit'
});
function dayKey(date) {
  const parts = Object.fromEntries(dayFormatter.formatToParts(date || new Date()).map(function (part) {
    return [part.type, part.value];
  }));
  return parts.year + '-' + parts.month + '-' + parts.day;
}
function initialState() {
  return {version: 1, bilingual: true, days: {}, lessons: {}, session: null, rewardRulesSince: dayKey()};
}
let storageAvailable = true;
function readState() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!saved || saved.version !== 1) return initialState();
    return Object.assign(initialState(), saved);
  } catch (error) {
    return initialState();
  }
}
let state = readState();
function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    storageAvailable = true;
  } catch (error) {
    storageAvailable = false;
  }
  document.querySelectorAll('.storage').forEach(function (node) { node.hidden = storageAvailable; });
}

function nextDay(iso) {
  return new Date(Date.parse(iso + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
}
function previousDay(iso) {
  return new Date(Date.parse(iso + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
}
function clockText(seconds) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
function trained(iso) {
  return (state.days[iso] && state.days[iso].seconds || 0) >= targetSeconds;
}
function todaySessions(iso) {
  const day = state.days[iso];
  return day ? (day.sessions || 0) : 0;
}
function approachStars(number) {
  return [2, 5, 7][number - 1] || 8;
}
function savedLesson(lesson) {
  return state.lessons[lesson.id] || {answers: {}, draft: '', spoken: false, revealed: false, collected: false};
}
function changeLesson(lesson) {
  if (!state.lessons[lesson.id]) state.lessons[lesson.id] = savedLesson(lesson);
  return state.lessons[lesson.id];
}
function answeredCount(lesson) {
  const record = savedLesson(lesson);
  return lesson.questions.filter(function (_, index) {
    return record.answers[index] && Number.isInteger(record.answers[index].chosen);
  }).length;
}
function correctCount(lesson) {
  const record = savedLesson(lesson);
  return lesson.questions.filter(function (question, index) {
    return record.answers[index] && record.answers[index].chosen === question.correct;
  }).length;
}
function collected(lesson) {
  return savedLesson(lesson).collected === true;
}
function rewardLedger(today) {
  const start = state.rewardRulesSince || today;
  let bonusBalance = 0;
  let timed = 0;
  let streakStars = 0;
  let bestStreak = 0;
  let streak = 0;
  let deductions = 0;
  let monitoring = null;
  const history = [];
  for (let date = start; date <= today; date = nextDay(date)) {
    const day = state.days[date];
    const qualified = trained(date);
    if (qualified && !monitoring) monitoring = date;
    const timeStars = (day && day.sessionStars) || 0;
    const seriesAward = qualified && streak > 0 ? 2 : 0;
    timed += timeStars;
    streakStars += seriesAward;
    bonusBalance += timeStars + seriesAward;
    const missed = !qualified && date < today && monitoring && date >= monitoring;
    const loss = missed ? Math.min(10, bonusBalance) : 0;
    if (missed) {
      bonusBalance -= loss;
      deductions += loss;
    }
    if (qualified) {
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
    } else if (date < today) {
      streak = 0;
    }
    if (missed || (day && day.seconds) || date === today) {
      history.push({date: date, missed: Boolean(missed), loss: loss, timeStars: timeStars, seriesAward: seriesAward, qualified: qualified});
    }
  }
  return {bonusBalance: bonusBalance, timed: timed, streakStars: streakStars, bestStreak: bestStreak,
    streak: streak, deductions: deductions, monitoring: monitoring, history: history};
}
function score() {
  const today = dayKey();
  const ledger = rewardLedger(today);
  const lessonBadges = lessons.filter(collected).length;
  const quizStars = lessons.reduce(function (sum, lesson) { return sum + correctCount(lesson); }, 0);
  return Object.assign({}, ledger, {
    lessonBadges: lessonBadges,
    quizStars: quizStars,
    todaySeconds: state.days[today] ? state.days[today].seconds || 0 : 0,
    todayBonuses: todaySessions(today),
    stars: ledger.bonusBalance + 2 * lessonBadges + quizStars
  });
}
function currentSession() {
  return state.session && state.session.day === dayKey() ? state.session : null;
}

const clock = {running: false, lastActivity: 0, remainder: 0, reason: 'ready', manualHold: false, windowFocused: true};
const timerMessages = {
  ready: P('Licznik uruchamia się automatycznie po otwarciu nauki.', 'Таймер запускается автоматически при входе в раздел.'),
  working: P('Czas zapisuje się po kliknięciu, przewinięciu lub wpisaniu odpowiedzi.', 'Время подтверждается нажатием, прокруткой или вводом ответа.'),
  idle: P('Pauza po 2 minutach bez działania. Czas od ostatniego działania nie został doliczony.', 'Пауза после 2 минут бездействия. Время с последнего действия не засчитано.'),
  hidden: P('Pauza po opuszczeniu strony. Licznik ruszy po powrocie do nauki.', 'Пауза после ухода со страницы. Таймер продолжится при возвращении к занятиям.'),
  manual: P('Ręczna pauza. Kliknij „Wznów”, kiedy wrócisz do nauki.', 'Ручная пауза. Нажми «Продолжить», когда вернёшься к занятиям.'),
  finished: P('Sesja zakończona. Odpocznij przed kolejną.', 'Подход завершён. Отдохни перед следующим.'),
  limit: P('Zaliczono 15 minut. Czas na przerwę.', 'Засчитано 15 минут. Время сделать перерыв.')
};
function studyVisible() {
  return location.hash !== '#nagrody' && !document.hidden && clock.windowFocused;
}
function cooldown(today, now) {
  const previous = state.days[previousDay(today)];
  const current = state.days[today];
  const until = Math.max(current && current.nextAt || 0, previous && previous.nextAt || 0);
  return Math.max(0, Math.ceil((until - (now || Date.now())) / 1000));
}
function closeSession(session, now) {
  session.closed = true;
  if (session.rewarded && state.days[session.day]) state.days[session.day].nextAt = (now || Date.now()) + breakMs;
}
function awardSession(session, day) {
  if (session.seconds < targetSeconds || session.rewarded) return;
  session.rewarded = true;
  const ordinal = todaySessions(session.day) + 1;
  day.sessions = (day.sessions || 0) + 1;
  day.sessionStars = (day.sessionStars || 0) + approachStars(ordinal);
}
function refreshTimer(now) {
  const toggle = document.getElementById('toggle-timer');
  if (!toggle) return;
  const current = currentSession();
  const confirmed = current ? current.seconds || 0 : 0;
  const provisional = clock.running ? Math.floor((Math.max(0, (now || Date.now()) - clock.lastActivity) + clock.remainder) / 1000) : 0;
  const shown = Math.min(limitSeconds, confirmed + provisional);
  const wait = !current || current.closed ? cooldown(dayKey(), now || Date.now()) : 0;
  toggle.disabled = wait > 0;
  const label = clock.running ? P('Wstrzymaj', 'Пауза') : current && current.closed ? P('Nowa sesja', 'Новый подход') : current ? P('Wznów', 'Продолжить') : P('Zacznij', 'Начать');
  toggle.innerHTML = t(label);
  document.getElementById('end-timer').disabled = !current || current.closed;
  document.getElementById('timer-clock').textContent = clockText(shown);
  document.getElementById('time-bar').value = confirmed;
  document.getElementById('timer-confirmed').textContent = clockText(confirmed);
  const reason = clock.running ? 'working' : current && current.closed && confirmed >= limitSeconds ? 'limit' : clock.reason;
  const status = document.getElementById('timer-status');
  if (status.dataset.reason !== reason) {
    status.dataset.reason = reason;
    status.innerHTML = t(timerMessages[reason] || timerMessages.ready);
  }
  const today = dayKey();
  const dailySeconds = state.days[today] ? state.days[today].seconds || 0 : 0;
  const sessions = todaySessions(today);
  const nextAward = approachStars(sessions + 1);
  const waitText = wait ? '<br>' + t(P('Następne podejście za ' + clockText(wait) + '.', 'Следующий подход через ' + clockText(wait) + '.')) : '';
  const sessionText = current && current.rewarded && !current.closed
    ? t(P('Bonus za to podejście jest już przyznany.', 'Бонус за этот подход уже начислен.'))
    : t(P('Za pełne 10 minut: +' + nextAward + ' ★.', 'За полные 10 минут: +' + nextAward + ' ★.'));
  document.getElementById('timer-today').innerHTML =
    t(P('Dzisiaj ' + clockText(dailySeconds) + ' · zaliczone podejścia: ' + sessions,
      'Сегодня ' + clockText(dailySeconds) + ' · засчитано подходов: ' + sessions)) + '<br>' + sessionText + waitText;
}
function stopTimer(reason) {
  clock.running = false;
  clock.reason = reason;
  clock.remainder = 0;
  refreshTimer();
}
function startTimer(now) {
  now = now || Date.now();
  if (!studyVisible() || clock.running || clock.manualHold) return;
  let session = currentSession();
  if (!session || session.closed) {
    if (cooldown(dayKey(), now) > 0) return;
    session = {day: dayKey(), seconds: 0, rewarded: false, closed: false};
    state.session = session;
    save();
  }
  clock.running = true;
  clock.reason = 'working';
  clock.lastActivity = now;
  clock.remainder = 0;
  refreshTimer(now);
}
function confirmStudyInterval(now) {
  now = now || Date.now();
  if (!clock.running) return;
  const session = currentSession();
  if (!studyVisible() || !session || session.closed) {
    stopTimer('hidden');
    return;
  }
  if (now < clock.lastActivity || now - clock.lastActivity >= idleMs) {
    stopTimer('idle');
    return;
  }
  const elapsed = now - clock.lastActivity + clock.remainder;
  const counted = Math.min(Math.floor(elapsed / 1000), limitSeconds - session.seconds);
  clock.lastActivity = now;
  clock.remainder = elapsed % 1000;
  if (!counted) return;
  const day = state.days[session.day] || (state.days[session.day] = {seconds: 0, sessions: 0, sessionStars: 0});
  session.seconds += counted;
  day.seconds += counted;
  awardSession(session, day);
  if (session.seconds >= limitSeconds) {
    closeSession(session, now);
    clock.manualHold = true;
    stopTimer('limit');
  }
  save();
  refreshTimer(now);
  refreshScore();
}
function registerStudyActivity(event) {
  if (!event.isTrusted || event.repeat || !studyVisible()) return;
  if (event.target instanceof Element && event.target.closest('#toggle-timer, #end-timer')) return;
  if (clock.manualHold) return;
  if (!clock.running) {
    startTimer(Date.now());
    return;
  }
  confirmStudyInterval(Date.now());
}
function toggleTimer() {
  if (clock.running) {
    confirmStudyInterval();
    clock.manualHold = true;
    if (clock.running) stopTimer('manual');
    return;
  }
  clock.manualHold = false;
  startTimer();
}
function endTimer() {
  confirmStudyInterval();
  const session = currentSession();
  if (!session || session.closed) return;
  closeSession(session);
  clock.manualHold = true;
  stopTimer('finished');
  save();
}
function sessionCard() {
  return '<section class="card study-dashboard" aria-labelledby="session-title">' +
    '<div class="study-clock-block"><div class="study-heading"><h2 id="session-title">' + t(P('Krótki trening', 'Короткий подход')) + '</h2>' +
    '<div class="clock"><strong id="timer-clock">0:00</strong><span> / 15:00</span></div></div>' +
    '<progress class="bar" id="time-bar" max="900" value="0" aria-label="Czas sesji"></progress>' +
    '<div class="study-meta"><span class="confirmed-label">' + t(P('W tym podejściu:', 'В этом подходе:')) + ' <strong id="timer-confirmed">0:00</strong></span>' +
    '<p class="session-status" id="timer-status" role="status"></p></div>' +
    '<p id="timer-today" class="small timed-note"></p></div>' +
    '<div class="actions study-controls"><button class="btn primary" id="toggle-timer" type="button"></button>' +
    '<button class="btn" id="end-timer" type="button">' + t(P('Zakończ', 'Завершить')) + '</button></div>' +
    '<div class="study-statistics">' + metrics() + '<p class="penalty-notice warn small" hidden></p></div>' +
    '<p class="warn storage small study-storage" hidden>' + t(P('Ta przeglądarka może nie zapisywać postępu po zamknięciu.', 'Этот браузер может не сохранить прогресс после закрытия.')) + '</p>' +
    '</section>';
}
function metrics() {
  return '<div class="metrics">' +
    '<div><strong class="value" data-score="stars">0</strong><span class="label">' + t(P('Gwiazdki', 'Звёзды')) + '</span></div>' +
    '<div><strong class="value" data-score="streak">0</strong><span class="label">' + t(P('Dni z rzędu', 'Дней подряд')) + '</span></div>' +
    '<div><strong class="value" data-score="badges">0</strong><span class="label">' + t(P('Odznaki', 'Значки')) + '</span></div>' +
    '</div>';
}
function refreshScore() {
  const current = score();
  document.querySelectorAll('[data-score]').forEach(function (node) {
    const key = node.dataset.score;
    const values = {stars: String(current.stars), streak: String(current.streak), badges: current.lessonBadges + '/' + lessons.length};
    if (node.textContent !== values[key]) node.textContent = values[key];
  });
  document.querySelectorAll('.penalty-notice').forEach(function (node) {
    const penalty = current.history.slice().reverse().find(function (entry) { return entry.missed; });
    if (!penalty) {
      node.hidden = true;
      return;
    }
    node.innerHTML = t(P('Opuszczony dzień ' + penalty.date + ': −' + penalty.loss + ' ★ z puli bonusów (kara do −10 ★). Seria została przerwana.',
      'Пропущенный день ' + penalty.date + ': −' + penalty.loss + ' ★ из бонусов (штраф до −10 ★). Серия прервалась.'));
    node.hidden = false;
  });
  document.querySelectorAll('.outline .index').forEach(function (node, index) {
    if (collected(lessons[index])) {
      node.classList.add('done');
      node.textContent = '✓';
    }
  });
}
const storageNote = '<p class="warn storage small" hidden>' +
  t(P('Ta przeglądarka może nie zapisywać postępu po zamknięciu.', 'Этот браузер может не сохранить прогресс после закрытия.')) + '</p>';
function rulesCard() {
  const rules = [
    P('Ucz się w krótkich podejściach po 10–15 minut. Timer startuje po wejściu na stronę.', 'Занимайся короткими подходами по 10–15 минут. Таймер запускается при входе на страницу.'),
    P('Po 2 minutach bez kliknięcia, przewinięcia lub wpisania odpowiedzi timer się zatrzymuje. Czas od ostatniego działania nie jest liczony.', 'Если 2 минуты не нажимать, не прокручивать и не вводить ответы, таймер остановится. Время после последнего действия не засчитывается.'),
    P('Za poprawnie rozwiązane zadanie +1 ★, za odznakę lekcji +2 ★.', 'За правильно решённую задачу +1 ★, за значок урока +2 ★.'),
    P('Podejście po 10 minutach daje bonus: +2 ★, drugie +5, trzecie +7, kolejne +8. Po nim zrób co najmniej 30 minut przerwy.', 'Подход от 10 минут даёт бонус: +2 ★, второй +5, третий +7, каждый следующий +8. После него сделай перерыв не менее 30 минут.'),
    P('10 aktywnych minut dziennie podtrzymuje serię; każdy kolejny dzień z rzędu dodaje +2 ★.', '10 активных минут в день поддерживают серию; каждый следующий день подряд добавляет +2 ★.'),
    P('Po rozpoczęciu serii pełny opuszczony dzień przerywa ją i odejmuje do 10 ★ z puli bonusów. Gwiazdki za lekcje i zadania pozostają.', 'После начала серии целый пропущенный день прерывает её и отнимает до 10 ★ из бонусов. Звёзды за уроки и задания сохраняются.')
  ];
  return '<section class="card guide"><h2>' + t(P('Zasady zdobywania nagród', 'Как начисляются награды')) + '</h2><ul>' +
    rules.map(function (rule) { return '<li>' + t(rule) + '</li>'; }).join('') + '</ul></section>';
}
function outline() {
  return '<ol class="outline">' + lessons.map(function (lesson, index) {
    const done = collected(lesson);
    const answered = answeredCount(lesson);
    const total = lesson.questions.length;
    const status = done ? P('Ukończona', 'Пройден') : answered ? P(answered + '/' + total + ' zadań', answered + '/' + total + ' заданий') : P('10–15 min', '10–15 мин');
    return '<li><a href="#' + esc(lesson.id) + '"><span class="index ' + (done ? 'done' : '') + '">' + (done ? '✓' : String(index + 1).padStart(2, '0')) +
      '</span><span class="name">' + t(lesson.title) + '<span class="small">' + t(status) + '</span></span><span class="trail" aria-hidden="true">→</span></a></li>';
  }).join('') + '</ol>';
}
function renderHome() {
  const resume = lessons.find(function (lesson) { return lesson.id === state.lastLesson && !collected(lesson); }) ||
    lessons.find(function (lesson) { return !collected(lesson); }) || lessons[lessons.length - 1];
  const button = state.lastLesson && !collected(resume) ? P('Wróć do lekcji', 'Вернуться к уроку') :
    collected(resume) ? P('Powtórz', 'Повторить') : P('Otwórz lekcję', 'Открыть урок');
  screen.innerHTML = sessionCard() +
    '<section class="hero"><div>' +
    '<h1 id="home-title" tabindex="-1">' + t(P('Fizyka w krótkich sesjach', 'Физика короткими подходами')) + '</h1>' +
    '<p>' + t(P('Elektryczność i magnetyzm bez nauki na pamięć: krótkie wyjaśnienia, przykłady, symulacje i pytania po polsku.', 'Электричество и магнетизм без зубрёжки: простые объяснения, примеры, симуляции и вопросы по-польски.')) + '</p>' +
    '<div class="actions"><a class="btn gold" href="#' + esc(resume.id) + '">' + t(button) + '</a><a class="btn" href="#silnik">' + t(P('Od prądu do silnika', 'От тока к двигателю')) + '</a></div>' +
    '</div></section>' +
    '<section class="section-head"><h2 id="outline-title">' + t(P('Spis treści', 'Оглавление')) + '</h2>' +
    '<p>' + t(P('Tematy 11–17 z działu „Elektryczność i magnetyzm” oraz powtórzenie. Każda odpowiedź ma podpowiedź i wyjaśnienie.', 'Темы 11–17 из раздела «Электричество и магнетизм» и повторение. В каждом задании есть подсказка и объяснение.')) + '</p></section>' +
    '<section class="card course-outline">' + outline() + '</section>' +
    '<details class="card rules-details"><summary>' + t(P('Jak zdobywać nagrody?', 'Как получать награды?')) + '</summary>' + rulesCard() + '</details>';
}
const teachingAids = {
  'opor': {
    idea: P('Wyobraź sobie wąskie przejście na stadion: naraz przejdzie przez nie mniej osób. Opór podobnie utrudnia przepływ ładunków. Przy tym samym napięciu większy opór oznacza mniejszy prąd.', 'Представь узкий проход на стадионе: за раз через него пройдёт меньше людей. Сопротивление так же мешает движению зарядов. При одинаковом напряжении большее сопротивление означает меньший ток.'),
    caption: P('Szeroki przepływ i zwężenie: większy opór ogranicza prąd.', 'Широкий поток и сужение: большее сопротивление ограничивает ток.'),
    svg: `<svg viewBox="0 0 640 170" role="img" aria-label="Dwa kanały o różnej szerokości">
      <rect x="18" y="12" width="604" height="146" rx="18" fill="#f1f7fa"/>
      <path d="M70 82H270" stroke="#83c2d8" stroke-width="54" stroke-linecap="round"/>
      <path d="M370 82H570" stroke="#83c2d8" stroke-width="22" stroke-linecap="round"/>
      <path d="M95 82h68m-17-13 17 13-17 13M190 82h52m-17-13 17 13-17 13" fill="none" stroke="#145b7a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M408 82h58m-17-13 17 13-17 13" fill="none" stroke="#145b7a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="318" cy="82" r="28" fill="#f4ca70"/><text x="318" y="90" text-anchor="middle" font-size="24" font-weight="800" fill="#123954">R</text>
      <text x="170" y="35" text-anchor="middle" font-size="18" font-weight="700" fill="#123954">mały opór / малое R</text>
      <text x="470" y="35" text-anchor="middle" font-size="18" font-weight="700" fill="#123954">większy opór / большее R</text>
    </svg>`
  },
  'pomiar-oporu': {
    idea: P('Opór wyznaczamy z pomiaru: R = U / I. Amperomierz włączamy w szereg, a woltomierz — równolegle do badanego elementu.', 'Сопротивление находим по измерениям: R = U / I. Амперметр включаем последовательно, а вольтметр — параллельно исследуемому элементу.'),
    caption: P('A mierzy prąd w obwodzie, V mierzy napięcie na oporniku.', 'A измеряет ток в цепи, V — напряжение на резисторе.'),
    svg: `<svg viewBox="0 0 640 190" role="img" aria-label="Obwód z amperomierzem i woltomierzem">
      <rect x="18" y="12" width="604" height="166" rx="18" fill="#f1f7fa"/>
      <path d="M100 135V48H170M214 48H280M380 48H520V135H100" fill="none" stroke="#356d83" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="192" cy="48" r="22" fill="#fff" stroke="#356d83" stroke-width="5"/><text x="192" y="56" text-anchor="middle" font-size="22" font-weight="800" fill="#123954">A</text>
      <rect x="280" y="30" width="100" height="36" rx="5" fill="#f4ca70" stroke="#a6771d" stroke-width="4"/><text x="330" y="55" text-anchor="middle" font-size="22" font-weight="800" fill="#123954">R</text>
      <path d="M280 48V115H380V48" fill="none" stroke="#8aa7b4" stroke-width="4"/>
      <circle cx="330" cy="115" r="20" fill="#fff" stroke="#356d83" stroke-width="5"/><text x="330" y="122" text-anchor="middle" font-size="21" font-weight="800" fill="#123954">V</text>
      <path d="M82 75v36m12-36v36" stroke="#bc4e4b" stroke-width="5"/><text x="62" y="101" font-size="19" font-weight="800" fill="#123954">+</text>
      <text x="460" y="105" font-size="19" font-weight="700" fill="#145b7a">I →</text>
    </svg>`
  },
  'sieć-domowa': {
    idea: P('Bateria przesuwa ładunki w jedną stronę. W gniazdku kierunek prądu szybko się zmienia — to prąd przemienny. W Polsce napięcie skuteczne sieci wynosi 230 V.', 'Батарейка направляет заряды в одну сторону. В розетке направление тока быстро меняется — это переменный ток. В Польше действующее напряжение сети — 230 В.'),
    caption: P('Prąd stały płynie w jedną stronę; napięcie przemienne zmienia kierunek.', 'Постоянный ток течёт в одну сторону; переменное напряжение меняет направление.'),
    svg: `<svg viewBox="0 0 640 180" role="img" aria-label="Porównanie prądu stałego i przemiennego">
      <rect x="18" y="12" width="604" height="156" rx="18" fill="#f1f7fa"/>
      <text x="90" y="48" font-size="20" font-weight="800" fill="#123954">— →</text>
      <path d="M85 92H550" stroke="#356d83" stroke-width="4"/><path d="M190 92v-30m14 30V62" stroke="#bc4e4b" stroke-width="5"/>
      <text x="130" y="145" font-size="19" font-weight="700" fill="#123954">bateria / батарейка</text>
      <path d="M85 92 C125 22 165 22 205 92 S285 162 325 92 S405 22 445 92 S525 162 565 92" fill="none" stroke="#d07b24" stroke-width="6" stroke-linecap="round"/>
      <text x="430" y="46" font-size="20" font-weight="800" fill="#123954">~ 230 V</text>
      <text x="445" y="145" font-size="19" font-weight="700" fill="#123954">gniazdko / розетка</text>
    </svg>`
  },
  'ochrona': {
    idea: P('Trzy różne zadania: bezpiecznik odłącza zbyt duży prąd, УЗО reaguje na jego upływ, a UPS daje urządzeniom krótki zapas energii.', 'У этих устройств разные задачи: предохранитель отключает слишком большой ток, УЗО реагирует на утечку, а ИБП ненадолго питает приборы от аккумулятора.'),
    caption: P('Bezpiecznik chroni instalację, УЗО — przy wykryciu upływu, UPS podtrzymuje zasilanie.', 'Предохранитель защищает проводку, УЗО реагирует на утечку, ИБП поддерживает питание.'),
    svg: `<svg viewBox="0 0 640 170" role="img" aria-label="Trzy symbole zabezpieczeń elektrycznych">
      <rect x="18" y="12" width="604" height="146" rx="18" fill="#f1f7fa"/>
      <rect x="65" y="48" width="120" height="72" rx="14" fill="#fff" stroke="#9bb6c1" stroke-width="3"/><path d="M95 84h22l14-18 17 36 14-18h12" fill="none" stroke="#bc4e4b" stroke-width="5" stroke-linejoin="round"/><text x="125" y="145" text-anchor="middle" font-size="17" font-weight="700" fill="#123954">I za duży / ток велик</text>
      <rect x="260" y="48" width="120" height="72" rx="14" fill="#fff" stroke="#9bb6c1" stroke-width="3"/><text x="320" y="90" text-anchor="middle" font-size="23" font-weight="800" fill="#123954">I₁ ≠ I₂</text><text x="320" y="145" text-anchor="middle" font-size="17" font-weight="700" fill="#123954">УЗО / RCD</text>
      <rect x="455" y="48" width="120" height="72" rx="14" fill="#fff" stroke="#9bb6c1" stroke-width="3"/><rect x="492" y="67" width="46" height="34" rx="5" fill="#f4ca70" stroke="#a6771d" stroke-width="3"/><path d="M515 67v-10m-9 10V57" stroke="#123954" stroke-width="3"/><text x="515" y="145" text-anchor="middle" font-size="17" font-weight="700" fill="#123954">UPS / ИБП</text>
    </svg>`
  },
  'magnesy': {
    idea: P('Ten sam biegun odpycha, różne bieguny przyciągają. Igła kompasu to mały magnes, który ustawia się w polu magnetycznym Ziemi.', 'Одинаковые полюса отталкиваются, разные притягиваются. Стрелка компаса — маленький магнит, который ориентируется в магнитном поле Земли.'),
    caption: P('Dwa bieguny N skierowane ku sobie odpychają się.', 'Два обращённых друг к другу полюса N отталкиваются.'),
    svg: `<svg viewBox="0 0 640 170" role="img" aria-label="Oddziaływanie jednakowych biegunów magnesów">
      <rect x="18" y="12" width="604" height="146" rx="18" fill="#f1f7fa"/>
      <rect x="90" y="58" width="180" height="56" rx="9" fill="#bc4e4b"/><rect x="180" y="58" width="90" height="56" rx="0" fill="#347ca0"/>
      <rect x="370" y="58" width="90" height="56" fill="#347ca0"/><rect x="460" y="58" width="90" height="56" rx="9" fill="#bc4e4b"/>
      <text x="135" y="94" text-anchor="middle" font-size="25" font-weight="800" fill="#fff">S</text><text x="225" y="94" text-anchor="middle" font-size="25" font-weight="800" fill="#fff">N</text>
      <text x="415" y="94" text-anchor="middle" font-size="25" font-weight="800" fill="#fff">N</text><text x="505" y="94" text-anchor="middle" font-size="25" font-weight="800" fill="#fff">S</text>
      <path d="M300 86h-32m20-14-20 14 20 14M340 86h32m-20-14 20 14-20 14" fill="none" stroke="#145b7a" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`
  },
  'prad-magnetyzm': {
    idea: P('Przez przewód płynie prąd — wokół niego powstaje pole magnetyczne. Jeśli nawiniemy przewód na żelazny rdzeń, otrzymamy mocniejszy elektromagnes.', 'Когда по проводу идёт ток, вокруг него появляется магнитное поле. Если намотать провод на железный сердечник, получится более сильный электромагнит.'),
    caption: P('Cewka z prądem i żelaznym rdzeniem działa jak elektromagnes.', 'Катушка с током и железным сердечником работает как электромагнит.'),
    svg: `<svg viewBox="0 0 640 170" role="img" aria-label="Cewka z rdzeniem tworzy elektromagnes">
      <rect x="18" y="12" width="604" height="146" rx="18" fill="#f1f7fa"/>
      <rect x="190" y="71" width="260" height="28" rx="14" fill="#8f9da3"/><path d="M205 50c0 65 24 65 24 0s24-65 24 0 24 65 24 0 24-65 24 0 24 65 24 0 24-65 24 0 24 65 24 0 24-65 24 0" fill="none" stroke="#bc4e4b" stroke-width="7"/>
      <text x="180" y="91" text-anchor="end" font-size="23" font-weight="800" fill="#347ca0">N</text><text x="460" y="91" font-size="23" font-weight="800" fill="#bc4e4b">S</text>
      <path d="M105 85h60m-18-14 18 14-18 14M535 85h-60m18-14-18 14 18 14" fill="none" stroke="#145b7a" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`
  },
  'silnik': {
    idea: P('Magnes działa siłą na przewód z prądem. W silniku ta siła obraca ramkę — energia elektryczna zamienia się w ruch.', 'Магнит действует силой на провод с током. В электродвигателе эта сила вращает рамку — электрическая энергия превращается в движение.'),
    caption: P('Prąd w ramce i pole magnesu wprawiają ramkę w obrót.', 'Ток в рамке и магнитное поле заставляют рамку вращаться.'),
    svg: `<svg viewBox="0 0 640 180" role="img" aria-label="Ramka z prądem obraca się między biegunami magnesu">
      <rect x="18" y="12" width="604" height="156" rx="18" fill="#f1f7fa"/>
      <path d="M100 45v90h80V45" fill="none" stroke="#347ca0" stroke-width="24" stroke-linecap="round"/><text x="140" y="98" text-anchor="middle" font-size="23" font-weight="800" fill="#fff">N</text>
      <path d="M460 45v90h80V45" fill="none" stroke="#bc4e4b" stroke-width="24" stroke-linecap="round"/><text x="500" y="98" text-anchor="middle" font-size="23" font-weight="800" fill="#fff">S</text>
      <path d="M250 45h140v90H250z" fill="none" stroke="#d07b24" stroke-width="8" stroke-linejoin="round"/><path d="M250 84h40m-12-13 12 13-12 13M390 101h-40m12-13-12 13 12 13" fill="none" stroke="#145b7a" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M282 37a82 55 0 0 1 125 35" fill="none" stroke="#3b8c63" stroke-width="5" stroke-linecap="round"/><path d="m402 59 7 15-16-3" fill="none" stroke="#3b8c63" stroke-width="5" stroke-linejoin="round"/>
    </svg>`
  },
  'powtorzenie': {
    idea: P('Połącz rozdziały w jedną historię: napięcie i opór pomagają obliczyć prąd; prąd może wytworzyć pole magnetyczne; pole wprawia silnik w ruch.', 'Собери темы в одну цепочку: по напряжению и сопротивлению находят ток; ток создаёт магнитное поле; поле приводит двигатель в движение.'),
    caption: P('Od napięcia i oporu — przez prąd i pole magnetyczne — do ruchu.', 'От напряжения и сопротивления — через ток и магнитное поле — к движению.'),
    svg: `<svg viewBox="0 0 640 160" role="img" aria-label="Łańcuch pojęć od napięcia do ruchu">
      <rect x="18" y="12" width="604" height="136" rx="18" fill="#f1f7fa"/>
      <rect x="42" y="50" width="112" height="58" rx="14" fill="#fff" stroke="#9bb6c1" stroke-width="3"/><text x="98" y="86" text-anchor="middle" font-size="21" font-weight="800" fill="#123954">U / R</text>
      <path d="M164 79h42m-14-13 14 13-14 13" fill="none" stroke="#145b7a" stroke-width="5"/>
      <rect x="214" y="50" width="100" height="58" rx="14" fill="#fff" stroke="#9bb6c1" stroke-width="3"/><text x="264" y="86" text-anchor="middle" font-size="21" font-weight="800" fill="#123954">I</text>
      <path d="M324 79h42m-14-13 14 13-14 13" fill="none" stroke="#145b7a" stroke-width="5"/>
      <rect x="374" y="50" width="100" height="58" rx="14" fill="#fff" stroke="#9bb6c1" stroke-width="3"/><text x="424" y="86" text-anchor="middle" font-size="21" font-weight="800" fill="#123954">B</text>
      <path d="M484 79h42m-14-13 14 13-14 13" fill="none" stroke="#145b7a" stroke-width="5"/>
      <rect x="534" y="50" width="72" height="58" rx="14" fill="#f4ca70" stroke="#d5aa4a" stroke-width="3"/><text x="570" y="88" text-anchor="middle" font-size="28" font-weight="800" fill="#123954">↻</text>
    </svg>`
  }
};
function lessonVisual(lesson) {
  const aid = teachingAids[lesson.id] || teachingAids['powtorzenie'];
  return '<figure class="lesson-visual">' + aid.svg + '<figcaption>' + t(aid.caption) + '</figcaption></figure>';
}
function explanation(lesson) {
  const aid = teachingAids[lesson.id] || teachingAids['powtorzenie'];
  return '<section class="card lesson-explainer"><h2>' + t(P('Najpierw prosto', 'Сначала просто')) + '</h2>' +
    '<p class="simple-explanation">' + t(aid.idea) + '</p>' + lessonVisual(lesson) +
    '<details class="more-explanation"><summary>' + t(P('Chcesz poznać szczegóły? Otwórz wyjaśnienie krok po kroku.', 'Хочешь разобраться подробнее? Открой объяснение шаг за шагом.')) + '</summary>' +
    '<div class="more-explanation-body"><p class="goal">' + t(lesson.goal) + '</p>' +
    lesson.sections.map(function (section) {
      return '<section class="explain"><h3>' + t(section.title) + '</h3><p>' + t(section.text) + '</p></section>';
    }).join('') + '</div></details>' +
    '<div class="example"><strong>' + t(P('Przykład', 'Пример')) + '</strong><p>' + t(lesson.example) + '</p></div></section>';
}
function ohmDemo() {
  return '<section class="demo" aria-label="Symulacja prawa Ohma"><h3>' + t(P('Symulacja prawa Ohma', 'Симуляция закона Ома')) + '</h3>' +
    '<p class="small">' + t(P('Zmieniaj napięcie i opór. Zobacz, jak zmienia się prąd.', 'Меняй напряжение и сопротивление. Смотри, как меняется ток.')) + '</p>' +
    '<div class="demo-controls">' +
    '<label><span>' + t(P('Napięcie U', 'Напряжение U')) + '</span><input id="ohm-u" type="range" min="1" max="12" step="0.5" value="6"><strong><output id="ohm-u-out">6</output> V</strong></label>' +
    '<label><span>' + t(P('Opór R', 'Сопротивление R')) + '</span><input id="ohm-r" type="range" min="1" max="30" step="1" value="12"><strong><output id="ohm-r-out">12</output> Ω</strong></label></div>' +
    '<div class="demo-output"><span>' + t(P('Natężenie prądu I = U / R', 'Сила тока I = U / R')) + '</span><strong id="ohm-i">0,5 A</strong></div>' +
    '<div class="demo-result" id="ohm-note" role="status"></div></section>';
}
function circuitDemo() {
  return '<section class="demo"><h3>' + t(P('Mini-ćwiczenie: dobierz miernik', 'Мини-упражнение: выбери прибор')) + '</h3>' +
    '<p class="small">' + t(P('Wybierz przyrząd, a potem zobacz, jak go podłączyć.', 'Выбери прибор и посмотри, как его подключать.')) + '</p>' +
    '<div class="demo-buttons"><button class="btn" type="button" data-circuit="ammeter">' + t(P('Amperomierz', 'Амперметр')) + '</button>' +
    '<button class="btn" type="button" data-circuit="voltmeter">' + t(P('Woltomierz', 'Вольтметр')) + '</button>' +
    '<button class="btn" type="button" data-circuit="ohmmeter">' + t(P('Omomierz', 'Омметр')) + '</button></div>' +
    '<div class="demo-result" id="circuit-result" role="status">' + t(P('Wybierz przyrząd.', 'Выбери прибор.')) + '</div></section>';
}
function powerDemo() {
  return '<section class="demo"><h3>' + t(P('Symulacja: moc urządzeń', 'Симуляция: мощность приборов')) + '</h3>' +
    '<p class="small">' + t(P('To przykład rachunkowy dla napięcia 230 V, nie instrukcja do sprawdzania domowej instalacji.', 'Это учебный расчёт при напряжении 230 В, а не инструкция по проверке домашней проводки.')) + '</p>' +
    '<div class="demo-controls"><label><span>' + t(P('Moc P', 'Мощность P')) + '</span><input id="power-p" type="range" min="100" max="4000" step="100" value="1000"><strong><output id="power-p-out">1000</output> W</strong></label></div>' +
    '<div class="demo-output"><span>' + t(P('Prąd I = P / 230 V', 'Ток I = P / 230 В')) + '</span><strong id="power-i">4,35 A</strong></div>' +
    '<div class="demo-result" id="power-note" role="status"></div></section>';
}
function loadDemo() {
  const appliances = [
    P('Czajnik · 1500 W', 'Чайник · 1500 Вт'),
    P('Suszarka · 1800 W', 'Фен · 1800 Вт'),
    P('Pralka · 2300 W', 'Стиральная машина · 2300 Вт'),
    P('Telewizor · 300 W', 'Телевизор · 300 Вт'),
    P('Żarówka · 60 W', 'Лампочка · 60 Вт')
  ];
  return '<section class="demo"><h3>' + t(P('Symulacja: obciążenie obwodu', 'Симуляция: нагрузка на цепь')) + '</h3>' +
    '<p class="small">' + t(P('Zaznacz urządzenia. Obliczymy łączną moc i prąd dla 230 V. To model z zadania — nie sprawdzaj obwodu w domu.', 'Отметь приборы. Мы вычислим суммарную мощность и ток при 230 В. Это учебная модель — не проверяй цепь дома.')) + '</p>' +
    '<div class="demo-controls">' + appliances.map(function (label, index) {
      const watts = [1500, 1800, 2300, 300, 60][index];
      return '<label class="small"><input type="checkbox" data-appliance data-watts="' + watts + '"> ' + t(label) + '</label>';
    }).join('') +
    '<label><span>' + t(P('Próg bezpiecznika w przykładzie', 'Порог предохранителя в примере')) + '</span><select id="load-limit"><option value="10">10 A</option><option value="16" selected>16 A</option></select></label></div>' +
    '<div class="demo-output"><span>' + t(P('Łączna moc', 'Суммарная мощность')) + '</span><strong><output id="load-power">0</output> W</strong></div>' +
    '<div class="demo-output"><span>' + t(P('Prąd I = P / 230 V', 'Ток I = P / 230 В')) + '</span><strong id="load-current">0 A</strong></div>' +
    '<div class="demo-result" id="load-note" role="status"></div></section>';
}
function magnetDemo() {
  return '<section class="demo"><h3>' + t(P('Symulacja: bieguny magnesów', 'Симуляция: полюса магнитов')) + '</h3>' +
    '<p class="small">' + t(P('Wybierz bieguny skierowane do siebie.', 'Выбери полюса, обращённые друг к другу.')) + '</p>' +
    '<div class="demo-controls">' +
    '<label><span>' + t(P('Biegun pierwszego magnesu', 'Полюс первого магнита')) + '</span><select id="pole-left"><option value="N">N</option><option value="S">S</option></select><strong></strong></label>' +
    '<label><span>' + t(P('Biegun drugiego magnesu', 'Полюс второго магнита')) + '</span><select id="pole-right"><option value="S">S</option><option value="N">N</option></select><strong></strong></label></div>' +
    '<div class="sim-track"><span class="pole" id="pole-left-view">N</span><span class="wire"></span><span id="pole-arrow" class="arrow">← →</span><span class="wire"></span><span class="pole south" id="pole-right-view">S</span></div>' +
    '<div class="demo-result" id="magnet-result" role="status"></div></section>';
}
function coilDemo() {
  return '<section class="demo"><h3>' + t(P('Symulacja: elektromagnes', 'Симуляция: электромагнит')) + '</h3>' +
    '<p class="small">' + t(P('Zmień liczbę zwojów i sprawdź, co wzmacnia pole.', 'Измени число витков и проверь, что усиливает поле.')) + '</p>' +
    '<div class="demo-controls"><label><span>' + t(P('Liczba zwojów', 'Число витков')) + '</span><input id="coil-turns" type="range" min="5" max="40" step="5" value="20"><strong><output id="coil-turns-out">20</output></strong></label></div>' +
    '<label class="small"><input id="iron-core" type="checkbox" checked> ' + t(P('Włóż żelazny rdzeń', 'Добавить железный сердечник')) + '</label>' +
    '<div class="demo-result" id="coil-result" role="status"></div></section>';
}
function motorDemo() {
  return '<section class="demo"><h3>' + t(P('Symulacja: kierunek obrotu', 'Симуляция: направление вращения')) + '</h3>' +
    '<p class="small">' + t(P('Odwróć kierunek prądu i obserwuj, co dzieje się z ramką.', 'Измени направление тока и посмотри, что происходит с рамкой.')) + '</p>' +
    '<div class="sim-track"><span class="pole">N</span><span class="wire"></span><strong id="motor-arrow" class="arrow">↻</strong><span class="wire"></span><span class="pole south">S</span></div>' +
    '<div class="demo-buttons"><button class="btn" type="button" id="motor-reverse" aria-pressed="false">' + t(P('Odwróć prąd', 'Изменить направление тока')) + '</button></div>' +
    '<div class="demo-result" id="motor-result" role="status"></div></section>';
}
function demoMarkup(type) {
  if (type === 'ohm') return ohmDemo();
  if (type === 'circuit') return circuitDemo();
  if (type === 'power') return powerDemo();
  if (type === 'load') return loadDemo();
  if (type === 'magnets') return magnetDemo();
  if (type === 'coil') return coilDemo();
  if (type === 'motor') return motorDemo();
  return '';
}
function bindDemo(type) {
  if (type === 'ohm') {
    const voltage = document.getElementById('ohm-u');
    const resistance = document.getElementById('ohm-r');
    function update() {
      const u = Number(voltage.value);
      const r = Number(resistance.value);
      const current = u / r;
      document.getElementById('ohm-u-out').textContent = String(u).replace('.', ',');
      document.getElementById('ohm-r-out').textContent = String(r);
      document.getElementById('ohm-i').textContent = current.toLocaleString('pl-PL', {maximumFractionDigits: 2}) + ' A';
      document.getElementById('ohm-note').innerHTML = t(P('Większe U zwiększa prąd, a większy R go zmniejsza.', 'Большее U увеличивает ток, а большее R его уменьшает.'));
    }
    voltage.addEventListener('input', update);
    resistance.addEventListener('input', update);
    update();
  }
  if (type === 'circuit') {
    const messages = {
      ammeter: P('Amperomierz łączymy szeregowo — prąd badanego elementu ma przez niego przepływać.', 'Амперметр подключают последовательно: ток исследуемого элемента должен проходить через него.'),
      voltmeter: P('Woltomierz łączymy równolegle — mierzy różnicę napięcia między końcami elementu.', 'Вольтметр подключают параллельно: он измеряет напряжение между концами элемента.'),
      ohmmeter: P('Omomierz podłączamy tylko do elementu odłączonego od zasilania.', 'Омметр подключают только к элементу, отключённому от источника питания.')
    };
    document.querySelectorAll('[data-circuit]').forEach(function (button) {
      button.addEventListener('click', function () {
        document.getElementById('circuit-result').innerHTML = t(messages[button.dataset.circuit]);
      });
    });
  }
  if (type === 'power') {
    const input = document.getElementById('power-p');
    function update() {
      const power = Number(input.value);
      const current = power / 230;
      document.getElementById('power-p-out').textContent = String(power);
      document.getElementById('power-i').textContent = current.toLocaleString('pl-PL', {maximumFractionDigits: 2}) + ' A';
      document.getElementById('power-note').innerHTML = current > 16
        ? t(P('W ćwiczeniu wynik przekracza 16 A — nie testuj tego na domowej instalacji.', 'В учебном примере результат больше 16 А — не проверяй это на домашней проводке.'))
        : t(P('To tylko obliczenie: I = P / U. Nie wykonuj pomiarów w gniazdku.', 'Это только расчёт: I = P / U. Не измеряй ток в розетке.'));
    }
    input.addEventListener('input', update);
    update();
  }
  if (type === 'load') {
    const checks = Array.from(document.querySelectorAll('[data-appliance]'));
    const limit = document.getElementById('load-limit');
    function update() {
      const power = checks.reduce(function (total, input) {
        return total + (input.checked ? Number(input.dataset.watts) : 0);
      }, 0);
      const current = power / 230;
      const threshold = Number(limit.value);
      document.getElementById('load-power').textContent = String(power);
      document.getElementById('load-current').textContent = current.toLocaleString('pl-PL', {maximumFractionDigits: 2}) + ' A';
      document.getElementById('load-note').innerHTML = current > threshold
        ? t(P('W tym uproszczonym przykładzie prąd przekracza ' + threshold + ' A — zabezpieczenie powinno przerwać obwód. Nie testuj tego w domu.', 'В этой упрощённой задаче ток превышает ' + threshold + ' А — защита должна разомкнуть цепь. Не проверяй это дома.'))
        : t(P('W przykładzie prąd nie przekracza wybranego progu. Prawdziwą instalację ocenia elektryk.', 'В примере ток не превышает выбранный порог. Реальную проводку проверяет электрик.'));
    }
    checks.forEach(function (input) { input.addEventListener('change', update); });
    limit.addEventListener('change', update);
    update();
  }
  if (type === 'magnets') {
    const left = document.getElementById('pole-left');
    const right = document.getElementById('pole-right');
    function update() {
      const same = left.value === right.value;
      document.getElementById('pole-left-view').textContent = left.value;
      document.getElementById('pole-left-view').className = 'pole' + (left.value === 'S' ? ' south' : '');
      document.getElementById('pole-right-view').textContent = right.value;
      document.getElementById('pole-right-view').className = 'pole' + (right.value === 'S' ? ' south' : '');
      document.getElementById('pole-arrow').textContent = same ? '←   →' : '→   ←';
      document.getElementById('magnet-result').innerHTML = t(same
        ? P('Bieguny jednoimienne odpychają się.', 'Одноимённые полюса отталкиваются.')
        : P('Bieguny różnoimienne przyciągają się.', 'Разноимённые полюса притягиваются.'));
    }
    left.addEventListener('change', update);
    right.addEventListener('change', update);
    update();
  }
  if (type === 'coil') {
    const turns = document.getElementById('coil-turns');
    const core = document.getElementById('iron-core');
    function update() {
      document.getElementById('coil-turns-out').textContent = turns.value;
      document.getElementById('coil-result').innerHTML = core.checked
        ? t(P('Więcej zwojów i żelazny rdzeń wzmacniają elektromagnes.', 'Большее число витков и железный сердечник усиливают электромагнит.'))
        : t(P('Więcej zwojów wzmacnia cewkę; żelazny rdzeń dodatkowo wzmacnia pole.', 'Большее число витков усиливает катушку; железный сердечник дополнительно усиливает поле.'));
    }
    turns.addEventListener('input', update);
    core.addEventListener('change', update);
    update();
  }
  if (type === 'motor') {
    const button = document.getElementById('motor-reverse');
    button.addEventListener('click', function () {
      const reversed = button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', String(reversed));
      document.getElementById('motor-arrow').textContent = reversed ? '↺' : '↻';
      document.getElementById('motor-result').innerHTML = t(reversed
        ? P('Po odwróceniu kierunku prądu kierunek obrotu ramki także się zmienia.', 'После изменения направления тока направление вращения рамки тоже меняется.')
        : P('Przywrócono początkowy kierunek prądu i obrotu.', 'Восстановлены исходное направление тока и вращения.'));
    });
    document.getElementById('motor-result').innerHTML = t(P('W polu magnesu siła działa na przewodnik z prądem.', 'В магнитном поле сила действует на проводник с током.'));
  }
}
function quizMarkup(lesson) {
  return '<section class="card quiz"><h2>' + t(P('Sprawdź, co rozumiesz', 'Проверь, что понял')) + '</h2>' +
    '<p class="quiz-intro small">' + t(P('Za poprawną odpowiedź dostajesz +1 ★. Możesz wybrać „Nie wiem” i przeczytać wyjaśnienie — bez kary.', 'За правильный ответ начисляется +1 ★. Можно выбрать «Не знаю» и прочитать объяснение — без штрафа.')) + '</p>' +
    lesson.questions.map(function (question, index) {
      return '<article class="quiz-item" id="question-' + index + '"><h3 id="prompt-' + index + '">' + (index + 1) + '. ' + t(question.prompt) + '</h3>' +
        '<div class="options" role="group" aria-labelledby="prompt-' + index + '"></div>' +
        '<div class="quiz-actions"><button type="button" class="btn" data-unknown="' + index + '">' + t(P('Nie wiem', 'Не знаю')) + '</button></div>' +
        '<p class="feedback" role="status"></p></article>';
    }).join('') + '</section>';
}
function paintQuestion(lesson, index) {
  const question = lesson.questions[index];
  const item = document.getElementById('question-' + index);
  if (!item) return;
  const options = item.querySelector('.options');
  const feedback = item.querySelector('.feedback');
  const record = savedLesson(lesson);
  const answer = record.answers[index];
  const solved = Boolean(answer && answer.chosen === question.correct);
  options.innerHTML = question.choices.map(function (choice, choiceIndex) {
    const selected = answer && answer.chosen === choiceIndex;
    let css = selected ? (solved ? 'correct' : 'wrong') : '';
    return '<button type="button" data-answer="' + choiceIndex + '" class="' + css + '"' + (solved ? ' disabled' : '') + '>' + t(choice) + '</button>';
  }).join('');
  const unknown = item.querySelector('[data-unknown]');
  unknown.disabled = solved;
  if (!answer) {
    feedback.innerHTML = '';
    feedback.classList.remove('retry');
  } else if (solved) {
    feedback.innerHTML = '<strong>' + t(P('✓ Poprawnie · +1 ★', '✓ Верно · +1 ★')) + '</strong><br>' + t(question.why);
    feedback.classList.remove('retry');
  } else if (answer.chosen === -1) {
    feedback.innerHTML = '<strong>' + t(P('Podpowiedź', 'Подсказка')) + '</strong> ' + t(question.hint) +
      '<p><strong>' + t(P('Wyjaśnienie', 'Объяснение')) + '</strong> ' + t(question.why) + '</p>';
    feedback.classList.add('retry');
  } else {
    feedback.innerHTML = '<strong>' + t(P('Spróbuj jeszcze raz', 'Попробуй ещё раз')) + '</strong><br>' + t(question.hint);
    feedback.classList.add('retry');
  }
  options.querySelectorAll('[data-answer]').forEach(function (button) {
    button.addEventListener('click', function () {
      const current = changeLesson(lesson);
      const old = current.answers[index];
      const chosen = Number(button.dataset.answer);
      current.answers[index] = {chosen: chosen, first: old && Number.isInteger(old.first) ? old.first : chosen,
        tries: (old && old.tries || 0) + 1};
      save();
      paintQuestion(lesson, index);
      refreshScore();
      refreshClaim(lesson);
    });
  });
  unknown.addEventListener('click', function () {
    const current = changeLesson(lesson);
    const old = current.answers[index];
    current.answers[index] = {chosen: -1, first: old && Number.isInteger(old.first) ? old.first : -1,
      tries: (old && old.tries || 0) + 1};
    save();
    paintQuestion(lesson, index);
    refreshScore();
    refreshClaim(lesson);
  });
}
function speakingCard(lesson) {
  return '<section class="card recall"><h2>' + t(P('Odpowiedz po polsku', 'Ответь по-польски')) + '</h2>' +
    '<p>' + t(lesson.recall) + '</p>' +
    '<label class="small" for="recall-draft">' + t(P('Napisz krótką odpowiedź albo powiedz ją na głos.', 'Напиши короткий ответ или произнеси его вслух.')) + '</label>' +
    '<textarea id="recall-draft" rows="3" maxlength="1300" lang="pl"></textarea>' +
    '<label class="small"><input type="checkbox" id="spoken"> ' + t(P('Powiedziałem odpowiedź na głos', 'Я произнёс ответ вслух')) + '</label>' +
    '<div class="actions"><button class="btn" type="button" id="reveal">' + t(P('Porównaj z przykładem', 'Сравнить с примером')) + '</button></div>' +
    '<div class="model" id="example-answer" hidden><strong>' + t(P('Przykładowa odpowiedź', 'Пример ответа')) + '</strong><p>' + t(lesson.model) + '</p></div></section>';
}
function bindSpeaking(lesson) {
  const draft = document.getElementById('recall-draft');
  const spoken = document.getElementById('spoken');
  const reveal = document.getElementById('reveal');
  const example = document.getElementById('example-answer');
  const saved = savedLesson(lesson);
  draft.value = saved.draft || '';
  spoken.checked = saved.spoken === true;
  function sync() {
    const current = savedLesson(lesson);
    example.hidden = current.revealed !== true;
    reveal.disabled = current.revealed || (!draft.value.trim() && !spoken.checked);
  }
  draft.addEventListener('input', function () {
    changeLesson(lesson).draft = draft.value.slice(0, 1300);
    save();
    sync();
  });
  spoken.addEventListener('change', function () {
    changeLesson(lesson).spoken = spoken.checked;
    save();
    sync();
  });
  reveal.addEventListener('click', function () {
    changeLesson(lesson).revealed = true;
    save();
    sync();
    refreshClaim(lesson);
    example.focus({preventScroll: true});
  });
  sync();
}
function refreshClaim(lesson) {
  const button = document.getElementById('claim-badge');
  const status = document.getElementById('claim-status');
  if (!button || !status) return;
  const done = collected(lesson);
  const record = savedLesson(lesson);
  const allAnswered = answeredCount(lesson) === lesson.questions.length;
  const possible = allAnswered && record.revealed;
  button.disabled = done || !possible;
  button.innerHTML = done ? t(P('Odebrana', 'Получен')) : t(P('Odbierz odznakę', 'Забрать значок'));
  status.innerHTML = done ? t(P('+2 ★. Odznaka jest w kolekcji.', '+2 ★. Значок добавлен в коллекцию.')) :
    possible ? t(P('Porównano odpowiedź. Możesz odebrać odznakę.', 'Ответ сравнен с примером. Можно забрать значок.')) :
      t(P('Odpowiedz na zadania i porównaj swoją odpowiedź z przykładem.', 'Ответь на задания и сравни свой ответ с примером.'));
}
function lessonNav(lesson) {
  const index = lessons.indexOf(lesson);
  const previous = lessons[index - 1];
  const next = lessons[index + 1];
  return '<nav class="lesson-nav" aria-label="Sąsiednie lekcje">' +
    '<a class="btn" href="#' + (previous ? previous.id : 'spis') + '">' + t(previous ? P('← Poprzednia lekcja', '← Предыдущий урок') : P('← Spis treści', '← Оглавление')) + '</a>' +
    '<a class="btn" href="#' + (next ? next.id : 'nagrody') + '">' + t(next ? P('Następna lekcja →', 'Следующий урок →') : P('Zobacz nagrody →', 'Посмотреть награды →')) + '</a></nav>';
}
function renderLesson(lesson) {
  const index = lessons.indexOf(lesson);
  state.lastLesson = lesson.id;
  screen.innerHTML = '<div class="breadcrumb"><a href="#spis">' + t(P('Spis treści', 'Оглавление')) + '</a><span aria-hidden="true">›</span>' +
    '<span>' + t(P('Temat ' + (index + 1) + ' z ' + lessons.length, 'Тема ' + (index + 1) + ' из ' + lessons.length)) + '</span></div>' +
    sessionCard() +
    '<header class="lesson-header"><span class="lesson-mark" aria-hidden="true">' + esc(lesson.mark) + '</span><h1 id="lesson-title" tabindex="-1">' + t(lesson.title) + '</h1>' +
    '<p>' + t(lesson.intro) + '</p><p class="small">' + t(P('Podręcznik · s. ' + lesson.pages, 'Учебник · стр. ' + lesson.pages)) + '</p></header>' +
    '<article class="lesson-copy">' + explanation(lesson) +
    (lesson.demo ? '<section class="card"><h2>' + t(P('Sprawdź na symulacji', 'Проверь на симуляции')) + '</h2>' + demoMarkup(lesson.demo) + '</section>' : '') +
    quizMarkup(lesson) + speakingCard(lesson) +
    '<section class="claim card"><div><h3>' + t(lesson.badge) + '</h3><p class="small" id="claim-status" role="status"></p></div><button id="claim-badge" class="btn gold" type="button"></button></section>' +
    lessonNav(lesson) + '</article>';
  if (lesson.demo) bindDemo(lesson.demo);
  lesson.questions.forEach(function (_, questionIndex) { paintQuestion(lesson, questionIndex); });
  bindSpeaking(lesson);
  document.getElementById('claim-badge').addEventListener('click', function () {
    const record = changeLesson(lesson);
    if (record.collected || answeredCount(lesson) !== lesson.questions.length || !record.revealed) return;
    record.collected = true;
    save();
    refreshClaim(lesson);
    refreshScore();
  });
  refreshClaim(lesson);
}
function rewardHistory(ledger) {
  return '<section class="card reward-log"><h2>' + t(P('Dziennik bonusów', 'Журнал бонусов')) + '</h2><ul>' +
    ledger.history.slice(-14).reverse().map(function (day) {
      const label = day.missed ? P('Opuszczony dzień', 'Пропуск') : day.qualified ? P('Cel dzienny osiągnięty', 'Дневная цель достигнута') : P('Poniżej 10 minut', 'Меньше 10 минут');
      const amount = day.missed ? '−' + day.loss : '+' + (day.timeStars + day.seriesAward);
      return '<li><time datetime="' + day.date + '">' + day.date + '</time><span>' + t(label) + '</span><strong class="' + (day.missed ? 'lost' : '') + '">' + amount + ' ★</strong></li>';
    }).join('') + '</ul></section>';
}
function reportText() {
  const current = score();
  const lines = [
    'ФИЗИКА / FIZYKA — отчёт об учебных занятиях',
    'Значки: ' + current.lessonBadges + '/' + lessons.length + '; звёзды: ' + current.stars +
      '; текущая серия: ' + current.streak + ' дн.; лучшая: ' + current.bestStreak + ' дн.',
    'Бонусы: ' + current.bonusBalance + '; списано за пропуски: ' + current.deductions + '.',
    ''
  ];
  lessons.forEach(function (lesson) {
    const record = savedLesson(lesson);
    const first = lesson.questions.filter(function (question, index) {
      return record.answers[index] && record.answers[index].first === question.correct;
    }).length;
    lines.push(lesson.title[1] + ' | ' + lesson.title[0] + ': правильно ' + correctCount(lesson) + '/' + lesson.questions.length +
      ', с первой попытки ' + first + '; значок ' + (record.collected ? 'получен' : 'ещё не получен') + '.');
    lesson.questions.forEach(function (question, index) {
      const answer = record.answers[index];
      if (!answer || answer.first === question.correct) return;
      const firstAnswer = answer.first === -1 ? 'Не знаю / Nie wiem' : question.choices[answer.first] ? question.choices[answer.first][1] : '—';
      lines.push('  ' + (index + 1) + '. ' + question.prompt[1] + ' Первый ответ: ' + firstAnswer + '.');
    });
    if (record.draft && record.draft.trim()) lines.push('  Ответ своими словами: ' + record.draft.trim().replace(/\s*\n\s*/g, ' '));
    else if (record.spoken) lines.push('  Ответ вслух отмечен.');
  });
  return lines.join('\n');
}
function renderBadges() {
  const current = score();
  const cards = lessons.map(function (lesson) {
    const earned = collected(lesson);
    return '<div class="badge-card ' + (earned ? 'is-earned' : '') + '"><span class="badge-icon">' + esc(lesson.mark) +
      '</span><strong>' + t(lesson.badge) + '</strong><span class="small">' + (earned ? t(P('Zdobyta', 'Получен')) : t(P('Do zdobycia', 'Можно получить'))) + '</span></div>';
  });
  cards.push('<div class="badge-card ' + (current.bestStreak >= 3 ? 'is-earned' : '') + '"><span class="badge-icon">3×</span><strong>' +
    t(P('3 dni z rzędu', '3 дня подряд')) + '</strong><span class="small">' + (current.bestStreak >= 3 ? t(P('Zdobyta', 'Получен')) : t(P('Do zdobycia', 'Можно получить'))) + '</span></div>');
  cards.push('<div class="badge-card ' + (current.bestStreak >= 7 ? 'is-earned' : '') + '"><span class="badge-icon">7×</span><strong>' +
    t(P('7 dni z rzędu', '7 дней подряд')) + '</strong><span class="small">' + (current.bestStreak >= 7 ? t(P('Zdobyta', 'Получен')) : t(P('Do zdobycia', 'Можно получить'))) + '</span></div>');
  const today = dayKey();
  const report = reportText();
  screen.innerHTML = '<section class="card"><h1 id="prize-title" tabindex="-1">' + t(P('Gwiazdki i odznaki', 'Звёзды и значки')) + '</h1>' +
    metrics() + '<p class="penalty-notice warn small" hidden></p>' +
    '<p class="small date-note">' + t(P('Dzisiaj ' + clockText(current.todaySeconds) + ' · cel 10:00 · najlepsza seria: ' + current.bestStreak + ' dni.',
      'Сегодня ' + clockText(current.todaySeconds) + ' · цель 10:00 · лучшая серия: ' + current.bestStreak + ' дн.')) + '</p>' +
    '<p class="small date-note">' + t(P('Stałe gwiazdki: ' + current.quizStars + ' za zadania i ' + current.lessonBadges * 2 +
      ' za odznaki. Pula bonusów: ' + current.bonusBalance + ' ★ (+ ' + current.timed + ' za sesje, + ' + current.streakStars + ' za serię, − ' + current.deductions + ' za opuszczone dni).',
      'Постоянные звёзды: ' + current.quizStars + ' за задания и ' + current.lessonBadges * 2 +
      ' за значки. Бонусы: ' + current.bonusBalance + ' ★ (+ ' + current.timed + ' за подходы, + ' + current.streakStars + ' за серию, − ' + current.deductions + ' за пропуски).')) + '</p>' +
    storageNote + '</section><div class="section-head"><h2>' + t(P('Kolekcja', 'Коллекция')) + '</h2></div><section class="badges">' + cards.join('') + '</section>' +
    rewardHistory(current) + rulesCard() +
    '<section class="card report"><h2>' + t(P('Raport z nauki', 'Отчёт о занятиях')) + '</h2>' +
    '<p class="small">' + t(P('Postęp jest zapisany w tej przeglądarce. Możesz pobrać raport i przesłać go rodzicowi lub nauczycielowi.', 'Прогресс хранится в этом браузере. Можно скачать отчёт и отправить родителю или учителю.')) + '</p>' +
    '<div class="actions"><button class="btn" type="button" id="copy-report">' + t(P('Kopiuj raport', 'Скопировать отчёт')) + '</button>' +
    '<button class="btn" type="button" id="download-report">' + t(P('Pobierz TXT', 'Скачать TXT')) + '</button></div>' +
    '<p id="report-status" class="small" role="status"></p><details class="details-box"><summary>' + t(P('Pokaż tekst raportu', 'Показать текст отчёта')) + '</summary>' +
    '<textarea id="report-text" readonly></textarea></details></section>';
  document.getElementById('report-text').value = report;
  document.getElementById('copy-report').addEventListener('click', async function () {
    const status = document.getElementById('report-status');
    try {
      await navigator.clipboard.writeText(report);
      status.innerHTML = t(P('Raport skopiowany.', 'Отчёт скопирован.'));
    } catch (error) {
      const field = document.getElementById('report-text');
      field.focus();
      field.select();
      field.setSelectionRange(0, report.length);
      status.innerHTML = t(P('Tekst jest zaznaczony. Skopiuj go lub pobierz TXT.', 'Текст выделен. Скопируй его или скачай TXT.'));
    }
  });
  document.getElementById('download-report').addEventListener('click', function () {
    const url = URL.createObjectURL(new Blob([report], {type: 'text/plain;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Fizyka_Postep.txt';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
  });
}
function refreshLanguage() {
  document.body.classList.toggle('pl-only', !state.bilingual);
  language.setAttribute('aria-pressed', String(state.bilingual));
  language.textContent = state.bilingual ? 'PL + RU' : 'PL';
}
function renderRoute(moveFocus) {
  const route = location.hash.slice(1);
  const lesson = lessons.find(function (item) { return item.id === route; });
  const navContents = document.getElementById('nav-contents');
  const navPrizes = document.getElementById('nav-prizes');
  navContents.removeAttribute('aria-current');
  navPrizes.removeAttribute('aria-current');
  if (lesson) renderLesson(lesson);
  else if (route === 'nagrody') {
    if (clock.running) stopTimer('hidden');
    navPrizes.setAttribute('aria-current', 'page');
    renderBadges();
  } else {
    navContents.setAttribute('aria-current', 'page');
    renderHome();
  }
  refreshLanguage();
  refreshScore();
  if (route !== 'nagrody' && clock.reason !== 'idle') startTimer();
  document.getElementById('toggle-timer')?.addEventListener('click', toggleTimer);
  document.getElementById('end-timer')?.addEventListener('click', endTimer);
  refreshTimer();
  save();
  if (moveFocus) {
    screen.querySelector('h1')?.focus({preventScroll: true});
    window.scrollTo(0, 0);
  }
}
for (const eventName of ['pointerdown', 'touchmove', 'wheel', 'keydown', 'click', 'input']) {
  window.addEventListener(eventName, registerStudyActivity, {capture: true, passive: true});
}
function resumeTimer() {
  if (clock.reason !== 'idle') startTimer();
  refreshTimer();
}
document.addEventListener('visibilitychange', function () {
  if (document.hidden && clock.running) {
    confirmStudyInterval();
    if (clock.running) stopTimer('hidden');
  } else if (!document.hidden) resumeTimer();
});
window.addEventListener('blur', function () {
  clock.windowFocused = false;
  if (clock.running) {
    confirmStudyInterval();
    if (clock.running) stopTimer('hidden');
  }
});
window.addEventListener('focus', function () {
  clock.windowFocused = true;
  resumeTimer();
});
window.addEventListener('pagehide', function () {
  if (clock.running) {
    confirmStudyInterval();
    if (clock.running) stopTimer('hidden');
  }
});
window.addEventListener('pageshow', function (event) { if (event.persisted) resumeTimer(); });
window.addEventListener('hashchange', function () { renderRoute(true); });
language.addEventListener('click', function () {
  state.bilingual = !state.bilingual;
  refreshLanguage();
  save();
});
window.setInterval(function () {
  if (clock.running && Date.now() - clock.lastActivity >= idleMs) stopTimer('idle');
  else refreshTimer();
}, 1000);
state.rewardRulesSince = state.rewardRulesSince || dayKey();
renderRoute(false);
