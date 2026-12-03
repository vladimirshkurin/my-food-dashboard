type MealEvent = {
  entry_date: string;
  entry_time: string;
  entry_label: string;
  meal_index: number;
};

const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

function calendar(events: MealEvent[]) {
  const stamp = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//My Health Dashboard//Meal reminders//RU',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Питание',
    'BEGIN:VTIMEZONE',
    'TZID:Europe/Moscow',
    'BEGIN:STANDARD',
    'DTSTART:20141026T020000',
    'TZOFFSETFROM:+0400',
    'TZOFFSETTO:+0300',
    'TZNAME:MSK',
    'END:STANDARD',
    'END:VTIMEZONE',
    ...events.flatMap(event => {
      const date = event.entry_date.replaceAll('-', '');
      const time = event.entry_time.replace(':', '');
      return [
        'BEGIN:VEVENT',
        'UID:' + date + '-' + event.meal_index + '@my-food-dashboard',
        'DTSTAMP:' + stamp,
        'DTSTART;TZID=Europe/Moscow:' + date + 'T' + time + '00',
        'SUMMARY:' + event.entry_label,
        'URL:https://vladimirshkurin.github.io/my-food-dashboard/',
        'TRANSP:TRANSPARENT',
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'TRIGGER:PT0M',
        'DESCRIPTION:' + event.entry_label,
        'END:VALARM',
        'END:VEVENT',
      ];
    }),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

Deno.serve(async request => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, {status:405,headers:{...privateHeaders,Allow:'GET, HEAD'}});
  }
  const token = new URL(request.url).pathname.match(/\/([0-9a-f]{64})\.ics$/)?.[1];
  if (!token) return new Response(null, {status:404,headers:privateHeaders});

  try {
    const key = Deno.env.get('SUPABASE_ANON_KEY');
    if (!key) throw Error();
    const response = await fetch(Deno.env.get('SUPABASE_URL') + '/rest/v1/rpc/food_calendar_events', {
      method:'POST',
      headers:{apikey:key,'Content-Type':'application/json'},
      body:JSON.stringify({p_token:token}),
    });
    if (!response.ok) throw Error();
    const events: MealEvent[] = await response.json();
    if (!events.length) return new Response(null,{status:404,headers:privateHeaders});
    return new Response(request.method==='HEAD'?null:calendar(events), {
      headers:{...privateHeaders,'Content-Type':'text/calendar; charset=utf-8'},
    });
  } catch {
    return new Response(null,{status:503,headers:privateHeaders});
  }
});
