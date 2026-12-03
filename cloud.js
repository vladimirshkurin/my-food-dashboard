'use strict';

(() => {
  const element = id => document.getElementById(id);
  const login = element('cloud-login');
  const codeForm = element('cloud-code');
  const linkForm = element('cloud-link-form');
  const isStandalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const signout = element('cloud-signout');
  const localImport = element('cloud-import-local');
  const message = text => { element('cloud-state').textContent = text; };
  const importMessage = text => { element('cloud-import-state').textContent = text; };
  const refresh = () => {
    render();
    if (!element('week').hidden) week();
    if (!element('report').hidden) report();
  };
  let client;
  let active;
  let started = false;
  let emailForCode = '';
  let timer;

  function setSession(session) {
    started = true;
    const userId = session?.user?.id;
    login.hidden = !client || !!userId;
    signout.hidden = !userId;
    codeForm.hidden = !!userId || !emailForCode;
    linkForm.hidden = !client || !!userId || !isStandalone;
    if (userId) element('cloud-link').value = '';
    if (active?.id === userId && active) return;
    if (!userId && !active && emailForCode) return;

    active = userId ? {id: userId, running: false, requested: false} : undefined;
    diary.setAccount(userId);
    showDashboardPlan(null);
    mealCalendar.setAccount(client,null);
    localImport.hidden = !userId || !diary.hasLocalEntries();
    refresh();
    message(userId ? 'Подключаю синхронизацию…' :
      client ? 'Войди с одной и той же почтой на обоих устройствах.' :
        'Записи сохраняются в этом браузере.');
    if (active) schedule(0);
  }

  async function fetchDays(account) {
    const days = {};
    let lastDate = '';
    for (;;) {
      let query = client.from('food_diary').select('entry_date,data').eq('user_id', account.id)
        .order('entry_date').limit(200);
      if (lastDate) query = query.gt('entry_date', lastDate);
      const {data, error} = await query;
      if (error) throw error;
      if (account !== active) return;
      if (!data.length) return days;
      for (const row of data) days[row.entry_date] = row.data;
      lastDate = data.at(-1).entry_date;
    }
  }

  function schedule(delay = 450) {
    if (!active) return;
    clearTimeout(timer);
    timer = setTimeout(sync, delay);
  }

  async function sync() {
    const account = active;
    if (!account) return;
    if (account.running) {
      account.requested = true;
      return;
    }
    account.running = true;
    const before = JSON.stringify(diary.day(date));
    const previousDate = date;
    let completed = false;
    try {
      if (!account.planReady) {
        const {data, error} = await client.from('food_dashboard_plan').select('content').maybeSingle();
        if (error) throw error;
        if (account !== active) return;
        account.planReady = true;
        if (!data) {
          message('У этой почты нет доступа к плану питания.');
          return;
        }
        account.authorized = true;
        showDashboardPlan(data.content);
        mealCalendar.setAccount(client,account.id);
      }
      if (!account.authorized) return;
      for (const entryDate of diary.pendingDates()) {
        const pending = diary.pending(entryDate);
        const changes = Object.entries(pending).map(([path, patch]) => ({
          path, value: patch.value, only_if_missing: patch.onlyIfMissing,
        }));
        const {data, error} = await client.rpc('patch_food_diary', {
          p_day: entryDate, p_changes: changes,
        });
        if (error) throw error;
        if (account !== active) return;
        diary.applyRemote(entryDate, data, pending);
      }
      const days = await fetchDays(account);
      if (account !== active) return;
      diary.mergeRemote(days);
      completed = true;
      message(diary.pendingDates().length ? 'Отправляю изменения…' : 'Записи синхронизированы.');
    } catch {
      if (account === active) message(account.planReady ?
        'Синхронизация недоступна. Повторю автоматически.' :
        'План питания недоступен. Повторю автоматически.');
    } finally {
      account.running = false;
      if (account === active) {
        if (previousDate !== date || before !== JSON.stringify(diary.day(date))) render();
        if (!element('week').hidden) week();
        if (!element('report').hidden) report();
        if (account.requested || (completed && diary.pendingDates().length)) schedule();
        account.requested = false;
      }
    }
  }

  login.addEventListener('submit', async event => {
    event.preventDefault();
    const button = element('cloud-connect');
    button.disabled = true;
    try {
      const email = element('cloud-email').value.trim();
      const emailRedirectTo = new URL('./', location.href).href;
      const {error} = await client.auth.signInWithOtp({
        email, options: {emailRedirectTo, shouldCreateUser: false},
      });
      if (error) throw error;
      emailForCode = email;
      codeForm.hidden = false;
      message(isStandalone ? 'Письмо отправлено. Скопируй ссылку из письма или введи код, если он указан.' :
        'Открой ссылку из письма или введи код, если он указан.');
    } catch (error) {
      message(error.status === 429 ? 'Подожди минуту перед повторным запросом.' :
        'Письмо не отправлено. Проверь адрес и наличие доступа к дневнику.');
    } finally {
      button.disabled = false;
    }
  });

  codeForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = codeForm.querySelector('button');
    const input = element('cloud-otp');
    button.disabled = true;
    try {
      const {data, error} = await client.auth.verifyOtp({
        email: emailForCode, token: input.value.trim(), type: 'email',
      });
      if (error) throw error;
      emailForCode = '';
      input.value = '';
      setSession(data.session);
    } catch {
      message('Код не подошёл или истёк. Запроси новое письмо.');
    } finally {
      button.disabled = false;
    }
  });

  linkForm.addEventListener('submit',async event => {
    event.preventDefault();
    const button = linkForm.querySelector('button');
    const input = element('cloud-link');
    let url;
    try {
      url = new URL(input.value.trim());
    } catch { /* Invalid links are handled below. */ }
    input.value = '';
    const type = url?.searchParams.get('type');
    const tokenHash = url?.searchParams.get('token');
    if (!client || url?.origin !== supabaseConfig.url || url?.pathname !== '/auth/v1/verify' ||
        url.username || url.password || !['magiclink','email'].includes(type) ||
        !/^[a-zA-Z0-9_-]{16,256}$/.test(tokenHash)) {
      message('Вставь оригинальную ссылку из свежего письма для входа.');
      return;
    }
    button.disabled = true;
    try {
      const {data,error} = await client.auth.verifyOtp({token_hash:tokenHash,type});
      if (error || !data.session) throw error ?? new Error();
      emailForCode = '';
      setSession(data.session);
    } catch {
      message('Ссылка устарела или уже использована. Запроси новое письмо и скопируй ссылку, не открывая её.');
    } finally {
      button.disabled = false;
    }
  });

  signout.addEventListener('click', async () => {
    signout.disabled = true;
    try {
      const {error} = await client.auth.signOut({scope: 'local'});
      if (error) throw error;
      emailForCode = '';
      element('cloud-email').value = '';
      setSession(null);
    } catch {
      message('Не удалось выйти. Попробуй ещё раз.');
    } finally {
      signout.disabled = false;
    }
  });

  function importRecords(days) {
    const added = diary.importDays(days);
    refresh();
    importMessage(added ? 'Записи добавлены. Заполненные поля сохранены.' :
      'Новых записей для добавления нет.');
  }

  localImport.addEventListener('click', () => importRecords(diary.localDays()));
  element('cloud-import-file').addEventListener('change', async event => {
    const input = event.target;
    if (!input.files.length) return;
    const accountAtStart = active;
    try {
      const file = JSON.parse(await input.files[0].text());
      if (!started || accountAtStart !== active || !file?.days ||
          typeof file.days !== 'object' || Array.isArray(file.days)) throw new Error();
      importRecords(file.days);
    } catch {
      importMessage('Не удалось прочитать резервную копию. Выбери JSON-файл дневника.');
    } finally {
      input.value = '';
    }
  });

  element('cloud-export').addEventListener('click', () => {
    const json = JSON.stringify({days: diary.exportDays()}, null, 2);
    const url = URL.createObjectURL(new Blob([json], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'my-health-diary-' + iso(new Date()) + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  window.addEventListener('diary-change', () => {
    if (active) {
      message('Отправляю изменения…');
      schedule();
    }
  });
  window.addEventListener('diary-storage-error', () => {
    importMessage('Браузер не смог сохранить локальную копию. Скачай резервную копию.');
  });
  window.addEventListener('online', () => schedule(0));
  window.addEventListener('focus', () => schedule(0));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) schedule(0);
  });
  setInterval(() => { if (!document.hidden) schedule(0); }, 20000);

  async function initialise() {
    const {url, publishableKey} = supabaseConfig;
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) ||
        !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(publishableKey) ||
        !window.supabase?.createClient) {
      setSession(null);
      return;
    }

    try {
      const authError = new URLSearchParams(location.hash.slice(1)).has('error') ||
        new URLSearchParams(location.search).has('error');
      client = window.supabase.createClient(url, publishableKey, {
        auth: {
          flowType: 'implicit',
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      });
      client.auth.onAuthStateChange((event, session) => {
        if (event !== 'INITIAL_SESSION') setTimeout(() => setSession(session), 0);
      });
      const {data, error} = await client.auth.getSession();
      if (error) throw error;
      setSession(data.session);
      if (authError) {
        history.replaceState(history.state, '', location.pathname);
        message('Ссылка устарела или уже использована. Запроси новое письмо.');
      }
    } catch {
      setSession(null);
      message('Сеанс не удалось открыть. Попробуй снова войти по почте.');
    }
  }

  initialise();
})();
