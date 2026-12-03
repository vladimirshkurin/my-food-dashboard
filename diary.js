'use strict';

const diary = (() => {
  const guestKey = 'food-v2';
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const slots = '(main|main2|main3|salad|protein|soup|dessert|drink|snackProtein|breakfastBase|breakfastSpread|morningStarter|mealStarter|mealStarterBase|extraStarter)';
  const choicePath = new RegExp('^(checks|chosen)\\.[0-5]:' + slots + '$');
  const servingPath = new RegExp('^servings\\.[0-5]:' + slots + '$');
  const drinkPath = /^drinks\.[0-5]\.(water|tea|coffee|cocoa|kombucha)$/;
  const statusPath = /^status\.[0-5]$/;
  let key = guestKey;
  let state = read(key);

  function read(storageKey) {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey) || 'null');
      return {days: value?.days ?? {}, pending: value?.pending ?? {}};
    } catch {
      return {days: {}, pending: {}};
    }
  }

  function store() {
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch {
      window.dispatchEvent(new Event('diary-storage-error'));
    }
  }

  function isValid(path, value) {
    if (path === 'type') return value === 'Обычный' || value === 'Бокс';
    if (path === 'note') return typeof value === 'string';
    if (path === 'weight') return value === '' ||
      ((typeof value === 'string' || typeof value === 'number') && Number.isFinite(Number(value)));
    if (path === 'hunger') return /^(\d|10)$/.test(value);
    if (path === 'water' || path.startsWith('checks.') || drinkPath.test(path)) {
      return (path === 'water' || choicePath.test(path) || drinkPath.test(path)) && typeof value === 'boolean';
    }
    if (choicePath.test(path)) return typeof value === 'string';
    if (servingPath.test(path)) return value === null ||
      (!!value && typeof value.name === 'string' && value.name.length > 0 && value.name.length <= 500 &&
        ['г', 'мл'].includes(value.unit) && Number.isFinite(value.amount) && value.amount >= 0.01 && value.amount <= 10000);
    if (statusPath.test(path)) return ['', 'ate', 'skip'].includes(value);
    return false;
  }

  function valueAt(day, path) {
    return path.split('.').reduce((value, part) => value?.[part], day);
  }

  function update(day, path, value) {
    const [first, second, third] = path.split('.');
    if (third) return {
      ...day, [first]: {...day[first], [second]: {...day[first]?.[second], [third]: value}},
    };
    if (second) return {...day, [first]: {...day[first], [second]: value}};
    return {...day, [first]: value};
  }

  function day(date) {
    let result = state.days[date] ?? {};
    for (const [path, patch] of Object.entries(state.pending[date] ?? {})) {
      if (!patch.onlyIfMissing || valueAt(result, path) === undefined) {
        result = update(result, path, patch.value);
      }
    }
    return result;
  }

  function setAccount(id) {
    const nextKey = id ? 'food-v3:' + id : guestKey;
    if (nextKey === key) return;
    key = nextKey;
    state = read(key);
  }

  function change(date, path, value) {
    if (!datePattern.test(date) || !isValid(path, value)) return;
    if (key === guestKey) {
      state.days[date] = update(state.days[date] ?? {}, path, value);
    } else {
      (state.pending[date] ??= {})[path] = {value, onlyIfMissing: false};
    }
    store();
    window.dispatchEvent(new Event('diary-change'));
  }

  function applyRemote(date, data, acknowledged) {
    state.days[date] = data ?? {};
    const pending = state.pending[date];
    if (pending && acknowledged) {
      for (const [path, sent] of Object.entries(acknowledged)) {
        if (pending[path] === sent) delete pending[path];
      }
      if (!Object.keys(pending).length) delete state.pending[date];
    }
    store();
  }

  function mergeRemote(days) {
    state.days = days;
    store();
  }

  function exportDays(source = state) {
    const dates = new Set([...Object.keys(source.days), ...Object.keys(source.pending)]);
    return Object.fromEntries([...dates].map(date =>
      [date, source === state ? day(date) : source.days[date]]));
  }

  function flatten(day, prefix = '', depth = 1) {
    if (!day || typeof day !== 'object' || Array.isArray(day)) return [];
    return Object.entries(day).flatMap(([name, value]) => {
      const path = prefix + name;
      return isValid(path, value) ? [[path, value]] :
        depth < 3 ? flatten(value, path + '.', depth + 1) : [];
    });
  }

  function entries(days) {
    return Object.entries(days).filter(([date]) =>
      datePattern.test(date) && Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date
    ).map(([date, data]) => [date, flatten(data)]).filter(([, patches]) =>
      patches.some(([path, value]) => value !== '' && value !== false && value !== null &&
        !(path === 'type' && value === 'Обычный') && !(path === 'hunger' && String(value) === '0'))
    );
  }

  function importDays(days) {
    let added = 0;
    for (const [date, patches] of entries(days)) {
      const current = day(date);
      for (const [path, value] of patches) {
        if (valueAt(current, path) !== undefined) continue;
        if (key === guestKey) {
          state.days[date] = update(state.days[date] ?? {}, path, value);
        } else {
          (state.pending[date] ??= {})[path] = {value, onlyIfMissing: true};
        }
        added++;
      }
    }
    if (added) {
      store();
      window.dispatchEvent(new Event('diary-change'));
    }
    return added;
  }

  return {
    day, change, setAccount, applyRemote, mergeRemote, exportDays, importDays,
    localDays: () => read(guestKey).days,
    hasLocalEntries: () => entries(read(guestKey).days).length > 0,
    pendingDates: () => Object.keys(state.pending),
    pending: date => ({...state.pending[date]}),
  };
})();
