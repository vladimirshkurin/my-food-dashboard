'use strict';

const mealCalendar = (() => {
  const panel = document.getElementById('meal-calendar');
  const activate = document.getElementById('calendar-activate');
  const revoke = document.getElementById('calendar-revoke');
  const subscribe = document.getElementById('calendar-subscribe');
  const copy = document.getElementById('calendar-copy');
  const status = document.getElementById('calendar-status');
  const validToken = /^[0-9a-f]{64}$/;
  let account = null;

  function hex(bytes) {
    return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2,'0')).join('');
  }

  async function digest(token) {
    return hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)));
  }

  function feedUrl(token) {
    return supabaseConfig.url+'/functions/v1/food-calendar/'+token+'.ics';
  }

  function show(ready, message = '') {
    activate.hidden = ready;
    revoke.hidden = copy.hidden = subscribe.hidden = !ready;
    status.textContent = message;
    if (ready) subscribe.href = feedUrl(account.token).replace(/^https:/,'webcal:');
    else subscribe.removeAttribute('href');
  }

  async function check(current) {
    if (!current.token) return;
    try {
      const hash = await digest(current.token);
      const {data,error} = await current.client.from('food_calendar_subscriptions')
        .select('active').eq('token_hash',hash).maybeSingle();
      if (error) throw error;
      if (current === account) show(data?.active === true);
    } catch {
      if (current === account) show(false,'Не удалось проверить ссылку. Попробуй снова.');
    }
  }

  function setAccount(client, id) {
    if (account?.id === id && id) return;
    panel.hidden = !id;
    account = id ? {id,client,storageKey:'food-calendar-v1:'+id,token:''} : null;
    show(false);
    if (!account) return;
    try {
      const saved = localStorage.getItem(account.storageKey);
      if (validToken.test(saved)) account.token = saved;
    } catch { /* The calendar can still be connected for this browser session. */ }
    if (account.token) check(account);
  }

  activate.addEventListener('click',async () => {
    const current = account;
    if (!current) return;
    activate.disabled = true;
    try {
      current.token ||= hex(crypto.getRandomValues(new Uint8Array(32)));
      try { localStorage.setItem(current.storageKey,current.token); } catch { /* session only */ }
      const hash = await digest(current.token);
      const {data,error:lookupError} = await current.client.from('food_calendar_subscriptions')
        .select('active').eq('token_hash',hash).maybeSingle();
      if (lookupError) throw lookupError;
      if (data?.active === false) {
        current.token = '';
        if (account===current) show(false,'Эта ссылка отключена. Нажми ещё раз, чтобы создать новую.');
        return;
      }
      if (!data) {
        const {error} = await current.client.from('food_calendar_subscriptions')
          .insert({token_hash:hash});
        if (error && error.code !== '23505') throw error;
      }
      if (account === current) show(true,'Ссылка готова. Подтверди подписку в календаре.');
    } catch {
      if (account === current) show(false,'Ссылку создать не удалось. Попробуй снова.');
    } finally {
      activate.disabled = false;
    }
  });

  copy.addEventListener('click',async () => {
    if (!account?.token) return;
    try {
      await navigator.clipboard.writeText(feedUrl(account.token));
      status.textContent='Ссылка скопирована.';
    } catch {
      status.textContent='Открой ссылку кнопкой «Подписаться в календаре».';
    }
  });

  revoke.addEventListener('click',async () => {
    const current = account;
    if (!current?.token||!confirm('Отключить эту ссылку? Календарь перестанет получать обновления по ней.')) return;
    revoke.disabled = true;
    try {
      const hash = await digest(current.token);
      const {data,error}=await current.client.from('food_calendar_subscriptions')
        .update({active:false}).eq('token_hash',hash).select('active').single();
      if (error||data.active!==false) throw error??Error();
      current.token = '';
      try { localStorage.removeItem(current.storageKey); } catch { /* session only */ }
      if (account === current) show(false,'Ссылка отключена.');
    } catch {
      if (account === current) status.textContent='Не удалось отключить ссылку. Попробуй снова.';
    } finally {
      revoke.disabled = false;
    }
  });

  return {setAccount};
})();
