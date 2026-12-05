'use strict';

(() => {
  const element = id => document.getElementById(id);
  const login = element('cloud-login');
  const passwordOptions = element('cloud-password-options');
  const passkeySignIn = element('cloud-passkey-sign-in');
  const passkeySetup = element('cloud-passkey-setup');
  const passkeyRegister = element('cloud-passkey-register');
  const passkeyPhone = element('cloud-passkey-phone');
  const passkeyState = element('cloud-passkey-state');
  const codeForm = element('cloud-code');
  const codeOptions = element('cloud-code-options');
  const linkForm = element('cloud-link-form');
  const retrySession = element('cloud-retry-session');
  const isStandalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const isIPhone = /iPhone/i.test(navigator.userAgent);
  const signout = element('cloud-signout');
  const localImport = element('cloud-import-local');
  const message = text => { element('cloud-state').textContent = text; };
  const passkeyMessage = text => {
    passkeyState.textContent = text;
    passkeyState.hidden = !text;
  };
  const importMessage = text => { element('cloud-import-state').textContent = text; };
  const refresh = () => {
    render();
    if (!element('week').hidden) week();
    if (!element('report').hidden) report();
  };
  let client;
  let active;
  let started = false;
  const emailRequestKey = 'my-food-dashboard:email-request';
  let emailForCode = readEmailRequest();
  let timer;

  if (isIPhone) {
    passkeySignIn.textContent = 'Войти через Face ID';
    passkeyRegister.textContent = 'Настроить Face ID на этом iPhone';
  }

  function readEmailRequest() {
    try {
      const request = JSON.parse(localStorage.getItem(emailRequestKey));
      if (typeof request?.email === 'string' && request.expiresAt > Date.now()) return request.email;
      localStorage.removeItem(emailRequestKey);
    } catch { /* Link sign-in still works if browser storage is unavailable. */ }
    return '';
  }

  function rememberEmailRequest(email) {
    emailForCode = email;
    try {
      if (email) localStorage.setItem(emailRequestKey, JSON.stringify({email, expiresAt: Date.now() + 3600000}));
      else localStorage.removeItem(emailRequestKey);
    } catch { /* An active form can keep using the email in memory. */ }
  }

  function setSession(session) {
    started = true;
    const userId = session?.user?.id;
    retrySession.hidden = true;
    login.hidden = !client || !!userId;
    passwordOptions.hidden = !client || !!userId;
    const supportsPasskeys = !!window.PublicKeyCredential && typeof client?.auth.signInWithPasskey === 'function';
    passkeySignIn.hidden = !supportsPasskeys || !!userId;
    passkeySetup.hidden = !supportsPasskeys || !userId;
    passkeyPhone.hidden = isIPhone ||
      typeof window.PublicKeyCredential?.parseCreationOptionsFromJSON !== 'function' ||
      typeof window.PublicKeyCredential?.prototype.toJSON !== 'function';
    if (active?.id !== userId) passkeyMessage('');
    signout.hidden = !userId;
    codeOptions.hidden = !!userId || !emailForCode;
    linkForm.hidden = !client || !!userId || !isStandalone;
    if (userId) {
      element('cloud-link').value = '';
      element('cloud-password').value = '';
      passwordOptions.open = false;
      codeOptions.open = false;
      if (emailForCode) rememberEmailRequest('');
    }
    if (active?.id === userId && active) return;

    active = userId ? {id: userId, running: false, requested: false} : undefined;
    diary.setAccount(userId);
    showDashboardPlan(null);
    mealCalendar.setAccount(client,null);
    localImport.hidden = !userId || !diary.hasLocalEntries();
    refresh();
    message(userId ? 'Подключаю синхронизацию…' :
      client ? (isStandalone ? 'Войди один раз прямо в приложении «Питание».' : 'Войди с одной и той же почтой на обоих устройствах.') :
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
    if (button.disabled) return;
    button.disabled = true;
    let sent = false;
    try {
      const email = element('cloud-email').value.trim();
      const emailRedirectTo = new URL('./', location.href).href;
      const {error} = await client.auth.signInWithOtp({
        email, options: {emailRedirectTo, shouldCreateUser: false},
      });
      if (error) throw error;
      sent = true;
      rememberEmailRequest(email);
      codeOptions.hidden = false;
      message(isStandalone ? 'Письмо отправлено. Скопируй ссылку и вставь её в поле выше.' :
        'Письмо отправлено. Открой ссылку из письма.');
    } catch (error) {
      if (error.code === 'over_email_send_rate_limit') {
        message('Служба почты достигла лимита. Попробуй последнюю неиспользованную ссылку, если она ещё действует, или запроси новую позже.');
      } else if (error.status === 429) {
        message('Слишком много запросов подряд. Подожди минуту перед повторным запросом.');
      } else {
        message('Письмо не отправлено. Проверь адрес и наличие доступа к дневнику.');
      }
    } finally {
      if (sent) setTimeout(() => { button.disabled = false; }, 60000);
      else button.disabled = false;
    }
  });

  passkeySignIn.addEventListener('click', async () => {
    passkeySignIn.disabled = true;
    passkeyMessage('Выберите ключ доступа в окне устройства…');
    try {
      const {data, error} = await client.auth.signInWithPasskey();
      if (error || !data.session) throw error ?? new Error();
      setSession(data.session);
    } catch (error) {
      passkeyMessage(passkeyError(error, isIPhone
        ? 'Не удалось войти. Если ключа нет в приложении «Пароли» на iPhone, в открытом дневнике на ПК нажмите «Подключить iPhone по QR-коду».'
        : 'Не удалось войти с ключом доступа. Попробуйте ещё раз или войдите по почте.'));
    } finally {
      passkeySignIn.disabled = false;
    }
  });

  passkeyRegister.addEventListener('click', async () => {
    passkeyRegister.disabled = true;
    passkeyPhone.disabled = true;
    passkeyMessage('Выберите, где сохранить ключ доступа…');
    try {
      const {data, error} = await client.auth.registerPasskey();
      if (error || !data?.id) throw error ?? new Error();
      passkeyMessage('Ключ сохранён. Теперь можно войти с ним в дневник.');
    } catch (error) {
      passkeyMessage(passkeyError(error, 'Не удалось создать ключ. Проверьте, что устройство поддерживает ключи доступа, и попробуйте снова.'));
    } finally {
      passkeyRegister.disabled = false;
      passkeyPhone.disabled = false;
    }
  });

  passkeyPhone.addEventListener('click', async () => {
    passkeyPhone.disabled = true;
    passkeyRegister.disabled = true;
    passkeyMessage('Откройте камеру iPhone и отсканируйте QR-код в окне браузера.');
    try {
      const {data: registration, error: startError} = await client.auth.passkey.startRegistration();
      if (startError || !registration) throw startError ?? new Error();
      const publicKey = window.PublicKeyCredential.parseCreationOptionsFromJSON(registration.options);
      publicKey.authenticatorSelection = {...publicKey.authenticatorSelection, authenticatorAttachment: 'cross-platform'};
      publicKey.hints = ['hybrid'];
      const credential = await navigator.credentials.create({publicKey});
      if (!credential) throw new Error();
      const {data, error} = await client.auth.passkey.verifyRegistration({
        challengeId: registration.challenge_id,
        credential: credential.toJSON(),
      });
      if (error || !data?.id) throw error ?? new Error();
      passkeyMessage('Ключ зарегистрирован. Откройте дневник на iPhone и нажмите «Войти через Face ID».');
    } catch (error) {
      passkeyMessage(passkeyError(error, 'Ключ не зарегистрирован. Если окно не показало QR-код, выберите «Телефон или планшет» в параметрах окна.'));
    } finally {
      passkeyPhone.disabled = false;
      passkeyRegister.disabled = false;
    }
  });

  function passkeyError(error, fallback) {
    if (!navigator.onLine || error.name === 'AuthRetryableFetchError') return 'Не удалось подключиться. Проверьте интернет и повторите попытку.';
    if (error.status === 429) return 'Слишком много попыток. Попробуйте позже.';
    return fallback;
  }

  element('cloud-password-form').addEventListener('submit', async event => {
    event.preventDefault();
    const button = element('cloud-password-submit');
    const input = element('cloud-password');
    if (!client || active || button.disabled) return;
    button.disabled = true;
    try {
      const {data, error} = await client.auth.signInWithPassword({
        email: element('cloud-password-email').value.trim(),
        password: input.value,
      });
      if (error || !data.session) throw error ?? new Error();
      setSession(data.session);
    } catch (error) {
      if (error.status === 429) message('Слишком много попыток входа. Попробуй позже.');
      else if (!navigator.onLine || error.name === 'AuthRetryableFetchError') message('Нет связи со службой входа. Проверь интернет.');
      else message('Вход не удался. Проверь почту и пароль.');
    } finally {
      input.value = '';
      button.disabled = false;
    }
  });

  const pasteLink = element('cloud-paste-link');
  pasteLink.hidden = !navigator.clipboard?.readText;
  pasteLink.addEventListener('click', async () => {
    const input = element('cloud-link');
    try {
      input.value = (await navigator.clipboard.readText()).trim();
      if (input.value) {
        message('Ссылка вставлена. Нажми «Войти по ссылке».');
        return;
      }
    } catch { /* iOS may require using the input's native Paste action. */ }
    input.focus();
    message('Удержи поле «Ссылка для входа из письма» и выбери «Вставить».');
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
      rememberEmailRequest('');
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
    const button = linkForm.querySelector('button[type="submit"]');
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
      rememberEmailRequest('');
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

  async function restoreSession(authError = false) {
    retrySession.disabled = true;
    try {
      const {data, error} = await client.auth.getSession();
      if (error) throw error;
      setSession(data.session);
      if (authError) {
        history.replaceState(history.state, '', location.pathname);
        if (!data.session) message('Ссылка устарела или уже использована. Запроси новое письмо.');
      }
    } catch (error) {
      if (!navigator.onLine || error?.name === 'AuthRetryableFetchError') {
        retrySession.hidden = false;
        message('Не удалось подключиться. Когда интернет появится, приложение попробует восстановить вход.');
      } else {
        setSession(null);
        message('Сеанс не удалось открыть. Попробуй снова войти по почте.');
      }
    } finally {
      retrySession.disabled = false;
    }
  }

  retrySession.addEventListener('click', () => restoreSession());
  window.addEventListener('online', () => {
    if (!retrySession.hidden && !retrySession.disabled) restoreSession();
  });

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
          experimental: {passkey: true},
        },
      });
      client.auth.onAuthStateChange((event, session) => {
        if (event !== 'INITIAL_SESSION') setTimeout(() => setSession(session), 0);
      });
      await restoreSession(authError);
    } catch {
      setSession(null);
      message('Сеанс не удалось открыть. Попробуй снова войти по почте.');
    }
  }

  initialise();
})();
