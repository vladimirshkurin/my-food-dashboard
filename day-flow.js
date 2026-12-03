'use strict';

const dayFlow = (() => {
  const localClock = new Intl.DateTimeFormat('en-CA', {
    timeZone:'Europe/Moscow', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23',
  });
  const statusLabels = {ate:'Поел', skip:'Пропустил'};
  const drinkLabels = {water:'вода',tea:'чай',coffee:'кофе',cocoa:'какао',kombucha:'комбуча'};
  const mealSlots = ['main','main2','main3','salad','protein','soup','dessert','drink','snackProtein',
    'breakfastBase','breakfastSpread','morningStarter','mealStarter','mealStarterBase','extraStarter'];

  function clock(now = new Date()) {
    const parts = Object.fromEntries(localClock.formatToParts(now).map(({type,value}) => [type,value]));
    return {date:parts.year+'-'+parts.month+'-'+parts.day, time:parts.hour+':'+parts.minute};
  }

  function progress(meals, statuses = {}) {
    const values = meals.map((_, index) => statuses[index]);
    const eaten = values.filter(value => value === 'ate').length;
    const skipped = values.filter(value => value === 'skip').length;
    return {eaten, skipped, pending:meals.length-eaten-skipped};
  }

  function focus(meals, statuses = {}, selectedDate, now = clock()) {
    const pending = meals.map(([time,label],index) => ({time,label,index}))
      .filter(meal => !statusLabels[statuses[meal.index]]);
    if (!pending.length || selectedDate < now.date) return null;
    if (selectedDate > now.date) return {...pending[0],phase:'planned'};
    let current;
    meals.forEach(([time],index) => {if(time <= now.time) current = index});
    const due = pending.find(meal => meal.index === current);
    if (due) return {...due,phase:'due'};
    const upcoming = pending.find(meal => meal.time > now.time);
    return upcoming ? {...upcoming,phase:'next'} : null;
  }

  function badge(status, time, selectedDate, now = clock()) {
    if (statusLabels[status]) return statusLabels[status];
    return selectedDate < now.date || (selectedDate === now.date && time < now.time)
      ? 'Без отметки' : 'По плану';
  }

  function datesInWeek(date) {
    const start = new Date(date+'T12:00:00Z');
    start.setUTCDate(start.getUTCDate()-((start.getUTCDay()+6)%7));
    return Array.from({length:7},(_,index) => {
      const current = new Date(start);
      current.setUTCDate(start.getUTCDate()+index);
      return current.toISOString().slice(0,10);
    });
  }

  function shortDate(date) {
    return date.slice(8,10)+'.'+date.slice(5,7);
  }

  function notesForDay(raw, mode, meals, key) {
    const lines = [shortDate(key)+' — '+mode];
    if (raw.water !== undefined) lines.push('Вода утром: '+(raw.water?'да':'не отмечена'));
    if (raw.weight !== undefined && raw.weight !== '') lines.push('Вес: '+raw.weight+' кг');
    if (raw.hunger !== undefined) lines.push('Голод вечером: '+raw.hunger+'/10');

    meals.forEach(([time,label],index) => {
      const status = statusLabels[raw.status?.[index]];
      const entries = mealSlots.map(slot => {
        const selected = raw.chosen?.[index+':'+slot];
        return selected && (selected+(raw.checks?.[index+':'+slot]?' [съедено]':''));
      }).filter(Boolean);
      const drinks = Object.entries(raw.drinks?.[index]??{})
        .filter(([drink,value])=>value&&drinkLabels[drink]).map(([drink])=>drinkLabels[drink]);
      if (!status&&!entries.length&&!drinks.length) return;
      lines.push(time+' '+label+' — '+(status??'без отметки')+
        (entries.length?' · '+entries.join(', '):'')+(drinks.length?' · напитки: '+drinks.join(', '):''));
    });
    if (raw.note?.trim()) lines.push('Заметка: '+raw.note.trim());
    return lines;
  }

  function composeReport({selectedDate,period,plans,read,now = clock()}) {
    const dates = period==='day' ? [selectedDate] : datesInWeek(selectedDate);
    const header = period==='day'
      ? 'Отчёт по питанию за '+shortDate(selectedDate)
      : 'Отчёт по питанию · '+shortDate(dates[0])+'–'+shortDate(dates.at(-1));
    const elapsed = dates.filter(key => key <= now.date);
    const counters = {eaten:0,skipped:0,pending:0};
    const detail = [];
    const weights = [];

    for (const date of elapsed) {
      const raw = read(date)??{};
      const type = Object.hasOwn(plans,raw.type)?raw.type:'Обычный';
      const meals = plans[type]??[];
      const totals = progress(meals,raw.status);
      const due = meals.filter(([time],index)=>!statusLabels[raw.status?.[index]]&&
        (date<now.date||time<=now.time)).length;
      counters.eaten += totals.eaten;
      counters.skipped += totals.skipped;
      counters.pending += due;
      const lines = notesForDay(raw,type,meals,date);
      if (lines.length > 1) detail.push(lines.join('\n'));
      const weight = Number(raw.weight);
      if (Number.isFinite(weight)&&weight>0) weights.push({date,weight});
    }

    const summary = ['Поел: '+counters.eaten,'Пропустил: '+counters.skipped,
      'Без отметки: '+counters.pending];
    if (weights.length === 1) {
      summary.push('Вес: '+weights[0].weight+' кг ('+shortDate(weights[0].date)+')');
    } else if (weights.length > 1) {
      const first=weights[0].weight, last=weights.at(-1).weight;
      const delta=Math.round((last-first)*10)/10;
      summary.push('Вес: '+first+' → '+last+' кг ('+(delta>0?'+':'')+delta+' кг)');
    }
    const empty = elapsed.length ? 'Записей за этот период пока нет.' : 'Этот период ещё не начался.';
    const body=detail.length?detail.join('\n\n'):empty;
    return {header,summary,body,text:[header,summary.join(' · '),'',body].join('\n')};
  }

  return {clock,progress,focus,badge,datesInWeek,shortDate,composeReport};
})();
