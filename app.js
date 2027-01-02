'use strict';
// 데이터(일정·예약)는 코드에 없음. 사용자가 폰에서 trip-data.json을 불러오면 이 폰에만 저장됨.
const LS_DATA = 'trip.data', LS_ST = 'trip.state';
const TZ = { ET: { off: -5, iana: 'America/New_York' }, PT: { off: -8, iana: 'America/Los_Angeles' }, KST: { off: 9, iana: 'Asia/Seoul' } };
const APP_VER = 'v28';
const CATS = ['식비', '쇼핑', '교통', '입장·기타'];
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = n => '₩' + Math.round(n).toLocaleString('ko-KR');
const usd = n => '$' + (Math.round(n * 100) / 100).toFixed(2);

let data = load(LS_DATA, null);
let st = Object.assign({ mark: {}, memo: {}, photos: {}, chk: {}, plan: {}, exp: [], method: '카드', rate: null, rateMode: 'auto', rateAt: null, wx: {}, lastBackup: null }, load(LS_ST, {}));
let tab = 'today', open = null;

function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
function save() { localStorage.setItem(LS_ST, JSON.stringify(st)); }
function rate() { return st.rate || data?.rate || 1450; }
const key = (d, it) => `${d.date}|${it.t}|${it.title}`;

// 시간: 일정에 적힌 현지 시각 + 도시 시간대(1월은 서머타임 없음)
// 시각이 없는 일정("오전", "⭐" 등)은 null → 다음 일정 계산에서 빠짐. 항목별 시간대(it.tz)가 있으면 그걸 씀
function abs(d, it) {
  const tm = /^(\d{1,2}):(\d{2})/.exec(it.t || '');
  if (!tm) return null;
  const [y, m, dd] = d.date.split('-').map(Number);
  return Date.UTC(y, m - 1, dd, +tm[1], +tm[2]) - TZ[it.tz || d.tz].off * 3600e3;
}
function localDate(tz, now = new Date()) { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ[tz].iana }).format(now); }
function localTime(tz, now = new Date()) { return new Intl.DateTimeFormat('ko-KR', { timeZone: TZ[tz].iana, hour: '2-digit', minute: '2-digit', hour12: false }).format(now); }
function visible(d) { const p = st.plan[d.date] || (d.plans && d.plans[0]); return d.items.filter(it => !it.plan || it.plan === p); }
function todayDay() {
  if (!data) return null;
  const now = new Date();
  return data.days.find(d => localDate(d.tz, now) === d.date) || null;
}
function nextItem() {
  const now = Date.now();
  for (const d of data.days) for (const it of visible(d)) {
    if (st.mark[key(d, it)]) continue;
    const a = abs(d, it);
    if (a !== null && a >= now - 10 * 60e3) return { d, it };
  }
  return null;
}
function until(ms, d) {
  const m = Math.round(ms / 60e3);
  if (d) { const diff = Math.round((Date.parse(d.date) - Date.parse(localDate(d.tz))) / 864e5); if (diff >= 2) return `${diff}일 뒤`; }
  if (m <= 0) return '지금';
  if (m < 60) return `${m}분 뒤`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}시간 ${m % 60}분 뒤`;
  return `${Math.floor(h / 24)}일 뒤`;
}
const placeUrl = a => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(a);
const mapUrl = a => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(a);
// 아이폰에서는 구글맵 앱을 바로 염(오프라인 지도 사용 가능). 앱이 안 열리면 1.5초 뒤 웹 주소로.
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
// 인터넷 있으면 이름으로 검색. 없으면(비행기 모드) 이름 검색이 안 되니 좌표로 지도만 그 자리로 옮김.
function gmApp(kind, a, ll, off) {
  if (off && ll) return kind === 'dir' ? `comgooglemaps://?daddr=${ll}&directionsmode=driving` : `comgooglemaps://?center=${ll}&zoom=17`;
  return kind === 'dir' ? 'comgooglemaps://?daddr=' + encodeURIComponent(a) : 'comgooglemaps://?q=' + encodeURIComponent(a);
}
function openMap(kind, a, web, ll) {
  const off = navigator.onLine === false;
  if (!IOS) { window.open(off && ll ? 'https://www.google.com/maps/@' + ll + ',17z' : web, '_blank', 'noopener'); return; }
  let left = false;
  const onHide = () => { if (document.visibilityState === 'hidden') left = true; };
  document.addEventListener('visibilitychange', onHide);
  location.href = gmApp(kind, a, ll, off);
  setTimeout(() => { document.removeEventListener('visibilitychange', onHide);
    if (left || document.visibilityState !== 'visible') return;
    if (off) toast('구글맵 앱이 안 열렸어. 구글맵 앱이 깔려 있는지 봐줘');
    else window.open(web, '_blank', 'noopener'); }, 1500);
}

// 상세 계획(마크다운 일부만): 제목, 표, 글머리, 굵게, 링크
function inline(t) {
  return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}
function md(src) {
  const out = []; let tbl = null;
  const flush = () => { if (tbl) { out.push('<div class="tw"><table>' + tbl.map((r, i) => '<tr>' + r.map(c => i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`).join('') + '</tr>').join('') + '</table></div>'); tbl = null; } };
  for (const raw of src.split('\n')) {
    const line = raw.trimEnd();
    if (/^\s*\|/.test(line)) {
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      if (cells.every(c => /^:?-+:?$/.test(c))) continue;
      (tbl = tbl || []).push(cells); continue;
    }
    flush();
    if (!line.trim()) continue;
    let m;
    if ((m = line.match(/^#{1,6}\s+(.*)/))) out.push(`<h3>${inline(m[1])}</h3>`);
    else if ((m = line.match(/^(\s*)[-*]\s+(.*)/))) out.push(`<div class="li" style="margin-left:${Math.min(m[1].length, 6) * 6}px">• ${inline(m[2])}</div>`);
    else if (line.trim() === '---') out.push('<hr>');
    else out.push(`<p>${inline(line)}</p>`);
  }
  flush();
  return `<div class="md">${out.join('')}</div>`;
}
let moreOpen = {};
let openDays = null; // 일정 탭에서 펼친 날짜 (다시 그려도 유지)

// ---------- 인터넷 될 때 자동 갱신 (환율·날씨) ----------
// 밖으로 보내는 건 도시 좌표뿐. 일정·개인정보는 안 보냄.
const fmtAt = t => { if (!t) return ''; const x = new Date(t); return `${x.getMonth() + 1}/${x.getDate()} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
const WX = { 0: '맑음', 1: '대체로 맑음', 2: '구름 조금', 3: '흐림', 45: '안개', 48: '안개', 51: '이슬비', 53: '이슬비', 55: '이슬비', 61: '비', 63: '비', 65: '강한 비', 66: '얼음비', 67: '얼음비', 71: '눈', 73: '눈', 75: '많은 눈', 77: '싸락눈', 80: '소나기', 81: '소나기', 82: '강한 소나기', 85: '눈 소나기', 86: '눈 소나기', 95: '뇌우', 96: '뇌우', 99: '뇌우' };
let syncing = false;
async function autoSync(force) {
  if (syncing || !navigator.onLine) return; syncing = true;
  try {
    const fresh = t => t && Date.now() - t < 30 * 60e3;
    if (st.rateMode !== 'manual' && (force || !fresh(st.rateAt))) {
      try { const j = await (await fetch('https://open.er-api.com/v6/latest/USD')).json(); const r = j?.rates?.KRW; if (r) { st.rate = Math.round(r); st.rateAt = Date.now(); save(); } } catch {}
    }
    const d = data && (todayDay() || nextItem()?.d);
    if (d?.weather) {
      const k = `${d.weather.lat},${d.weather.lon}`;
      if (force || !fresh(st.wx[k]?.at)) {
        try {
          const u = `https://api.open-meteo.com/v1/forecast?latitude=${d.weather.lat}&longitude=${d.weather.lon}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max&timezone=auto&forecast_days=16`;
          const j = await (await fetch(u)).json();
          if (j?.daily) { st.wx[k] = { at: Date.now(), cur: j.current, daily: j.daily }; save(); }
        } catch {}
      }
    }
  } finally { syncing = false; }
  if (!document.activeElement?.matches('input')) render();
}
function weatherCard(d) {
  if (!d.weather) return '';
  const w = st.wx[`${d.weather.lat},${d.weather.lon}`];
  const link = `<a class="pill" target="_blank" rel="noopener" href="https://forecast.weather.gov/MapClick.php?lat=${d.weather.lat}&lon=${d.weather.lon}">자세히</a>`;
  if (!w) return `<div class="card"><div class="mut">🌤 ${esc(d.city)} 날씨: 인터넷 연결되면 자동으로 받아와</div></div>`;
  const i = w.daily.time.indexOf(d.date);
  const isToday = localDate(d.tz) === d.date;
  let line = '';
  if (isToday && w.cur) line += `<span class="big" style="font-size:30px">${Math.round(w.cur.temperature_2m)}°</span> ${WX[w.cur.weather_code] || ''} · `;
  if (i >= 0) line += `최고 ${Math.round(w.daily.temperature_2m_max[i])}° 최저 ${Math.round(w.daily.temperature_2m_min[i])}° · ${WX[w.daily.weather_code[i]] || ''} · 비 ${w.daily.precipitation_probability_max[i] ?? '-'}%`;
  else line += '<span class="mut">이 날짜 예보는 아직 없어 (16일 전부터 나와)</span>';
  return `<div class="card"><div class="mut">🌤 ${esc(d.city)} ${d.date.slice(5).replace('-', '/')} 날씨 · ${fmtAt(w.at)} 받음${navigator.onLine ? '' : ' (오프라인)'}</div><div>${line}</div><div class="btns">${link}</div></div>`;
}

// 그 자리에서 쓸 영어 표현 [영어, 뜻]
const phrases = (en, open) => en?.length ? `<details class="en" ${open ? 'open' : ''}><summary>💬 영어 표현 ${en.length}</summary>${en.map(([e, k]) => `<div class="enl"><b>${esc(e)}</b><span class="mut">${esc(k || '')}</span></div>`).join('')}</details>` : '';

// ---------- 화면 ----------
function render() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  if (data?.claudeUrl) $('#claudeBtn').href = data.claudeUrl;
  tick();
  const v = $('#view');
  if (!data && tab !== 'book' && tab !== 'read') { v.innerHTML = emptyView(); return; }
  const y = scrollY;
  v.innerHTML = { today: todayView, plan: planView, book: bookView, money: moneyView, read: readView }[tab]();
  scrollTo(0, y); // 버튼 눌러도 보던 위치 그대로
  if (tab === 'book') loadVoucherList();
  if (document.querySelector('.plist')) loadPhotos().catch(() => {});
  if (tab === 'money') calc();
}
function tick() {
  const n = data && nextItem(), tz = n ? (n.it.tz || n.d.tz) : (todayDay() || data?.days?.[0])?.tz;
  $('#clock').textContent = tz ? `${{ KST: '한국', ET: '뉴욕', PT: 'LA' }[tz]} ${localTime(tz)}` : '여행';
}
function emptyView() {
  return `<div class="empty"><h1>일정 파일을 불러와줘</h1>
  <p class="mut">trip-data.json 파일을 아이폰 '파일' 앱에 저장한 뒤 아래 버튼을 눌러.</p>
  <button class="btn pri" data-act="loadfile">파일 불러오기</button></div>`;
}
function itemHtml(d, it, showDate) {
  const k = key(d, it), m = st.mark[k], isOpen = open === k;
  return `<div class="item ${m || ''}" data-k="${esc(k)}">
   <div class="row" data-act="toggle">${it.addr ? `<a class="t tlink gm" data-kind="q" data-a="${esc(it.addr)}" data-ll="${esc(it.ll || '')}" href="${placeUrl(it.addr)}" target="_blank" rel="noopener">${esc(it.t)}</a>` : `<span class="t">${esc(it.t)}</span>`}<span>${esc(it.title)}${it.plan ? ` <span class="mut">${esc(it.plan)}안</span>` : ''}${it.est ? ' <span class="mut">(시각 추정)</span>' : ''}${it.tz && it.tz !== d.tz ? ` <span class="mut">(${it.tz === 'KST' ? '한국' : it.tz === 'ET' ? '뉴욕' : 'LA'} 시간)</span>` : ''}</span></div>
   ${isOpen ? `<div class="detail">
     ${showDate ? `<div class="mut">${esc(d.date)} · ${esc(d.city)}</div>` : ''}
     ${it.note ? `<div>${esc(it.note)}</div>` : ''}
     ${phrases(it.en, true)}
     ${it.addr ? `<div class="mut">${esc(it.addr)}</div>` : ''}
     <div class="btns">
       ${it.addr ? `<a class="pill gm" data-kind="dir" data-a="${esc(it.addr)}" data-ll="${esc(it.ll || '')}" href="${mapUrl(it.addr)}" target="_blank" rel="noopener">길찾기</a>` : ''}
       <button data-act="mark" data-v="done">${m === 'done' ? '완료 취소' : '완료'}</button>
       <button data-act="mark" data-v="skip">${m === 'skip' ? '건너뛰기 취소' : '건너뛰기'}</button>
     </div>
     <input type="text" placeholder="메모" value="${esc(st.memo[k] || '')}" data-act="memo" style="margin-top:8px;font-size:17px">
     <div class="btns"><button data-act="addphoto">📷 사진 넣기</button></div>
     <div class="plist" data-k="${esc(k)}"></div>
   </div>` : (st.memo[k] || st.photos[k]?.length ? `<div class="detail mut">${st.memo[k] ? '📝 ' + esc(st.memo[k]) : ''}${st.photos[k]?.length ? ` 📷 ${st.photos[k].length}장` : ''}</div>` : '')}
  </div>`;
}
function dayExtras(d) {
  const p = st.plan[d.date] || (d.plans && d.plans[0]);
  return `${d.plans ? `<div class="seg" data-date="${d.date}">${d.plans.map(x => `<button data-act="plan" data-v="${x}" class="${x === p ? 'on' : ''}">${x}안</button>`).join('')}</div>` : ''}
   <div class="mut">☀️ ${esc(d.sun || '')}</div>
   ${d.more ? `<div class="btns"><button data-act="more" data-v="${d.date}">${moreOpen[d.date] ? '상세 계획 접기' : '더보기 (상세 계획)'}</button></div>${moreOpen[d.date] ? md(d.more) : ''}` : ''}
   ${(d.checklist || []).length ? `<h2>챙길 것</h2>${d.checklist.map((c, i) => {
     const ck = `${d.date}|${c}`;
     return `<label class="chk"><input type="checkbox" data-act="chk" data-k="${esc(ck)}" ${st.chk[ck] ? 'checked' : ''}>${esc(c)}</label>`;
   }).join('')}` : ''}`;
}
function todayView() {
  const n = nextItem(), td = todayDay();
  let h = '';
  if (n) {
    h += `<div class="card next"><div class="mut">다음 일정 · ${esc(n.d.date.slice(5).replace('-', '/'))} ${esc(n.d.city)}</div>
      <div class="big">${esc(n.it.t)}</div>${n.it.est ? '<div class="mut">시각은 추정</div>' : ''}${n.it.tz && n.it.tz !== n.d.tz ? `<div class="mut">${n.it.tz === 'KST' ? '한국' : n.it.tz === 'ET' ? '뉴욕' : 'LA'} 시간</div>` : ''}<div class="title">${esc(n.it.title)}</div>
      <div class="ok">${until(abs(n.d, n.it) - Date.now(), n.d)}</div>
      ${n.it.note ? `<div>${esc(n.it.note)}</div>` : ''}
      ${phrases(n.it.en)}
      <div class="btns">${n.it.addr ? `<a class="pill gm" data-kind="dir" data-a="${esc(n.it.addr)}" data-ll="${esc(n.it.ll || '')}" href="${mapUrl(n.it.addr)}" target="_blank" rel="noopener">길찾기</a>` : ''}
      ${n.it.bk && data.bookings.some(b => b.id === n.it.bk) ? `<button class="btn pri" data-act="gobk" data-v="${esc(n.it.bk)}">🎫 표·예약번호</button>` : ''}
      <button data-act="marknext" data-k="${esc(key(n.d, n.it))}" data-v="done">완료</button>
      <button data-act="marknext" data-k="${esc(key(n.d, n.it))}" data-v="skip">건너뛰기</button></div></div>`;
  } else h += `<div class="card"><b>남은 일정이 없어.</b></div>`;
  const base = td || n?.d;
  if (!base) return h + backupNag();
  const days = data.days, bi = days.indexOf(base);
  let vi = viewDate ? days.findIndex(x => x.date === viewDate) : bi;
  if (vi < 0) { viewDate = null; vi = bi; }
  const d = days[vi], away = vi !== bi;
  const wd = new Date(d.date + 'T12:00:00').toLocaleDateString('ko-KR', { weekday: 'short' });
  const lab = d === td ? '오늘' : away ? (vi > bi ? `${vi - bi}일 뒤` : `${bi - vi}일 전`) : '다음 일정 날';
  h += `<div class="daynav"><button data-act="day" data-v="-1" ${vi ? '' : 'disabled'}>◀ 이전 날</button>
    <div class="dn"><div class="dd">${esc(d.date.slice(5).replace('-', '/'))} (${wd})</div><div class="${away ? 'warn' : 'ok'}">${lab}</div></div>
    <button data-act="day" data-v="1" ${vi < days.length - 1 ? '' : 'disabled'}>다음 날 ▶</button></div>`;
  if (away) h += `<div class="btns" style="justify-content:center"><button class="btn pri" data-act="day" data-v="0">오늘로 돌아가기</button></div>`;
  else h += weatherCard(d);
  h += `<h1>${esc(d.city)} · ${esc(d.title)}</h1>${dayExtras(d)}<h2>${d === td ? '오늘' : '그날'} 일정</h2>`;
  h += visible(d).map(it => itemHtml(d, it)).join('');
  return h + backupNag();
}
function backupNag() {
  const days = st.lastBackup ? (Date.now() - st.lastBackup) / 864e5 : null;
  if (!st.exp.length && !Object.keys(st.mark).length) return '';
  if (days !== null && days < 3) return '';
  return `<div class="card"><b>백업한 지 ${days === null ? '오래됐어' : Math.floor(days) + '일 지났어'}.</b>
   <div class="btns"><button class="btn pri" data-act="backup">지금 백업</button></div></div>`;
}
function planView() {
  const td = todayDay();
  if (!openDays) openDays = new Set(td ? [td.date] : []);
  return data.days.map(d => `<details data-date="${d.date}" ${openDays.has(d.date) ? 'open' : ''}>
    <summary>${esc(d.date.slice(5).replace('-', '/'))} ${esc(d.city)} · ${esc(d.title)}</summary>
    ${dayExtras(d)}${visible(d).map(it => itemHtml(d, it)).join('')}</details>`).join('') + diaryView();
}
// 앱·웹으로 여는 버튼 (b.apps 여러 개, 옛 b.app 하나도 됨)
function appBtns(b) {
  const list = b.apps || (b.app ? [b.app] : []);
  return list.length ? `<div class="btns">${list.map(a => `<a class="pill" href="${esc(a.url)}"${/^https?:/.test(a.url) ? ' target="_blank" rel="noopener"' : ''}>${esc(a.label)}</a>`).join('')}</div>` : '';
}
// eSIM 안내: 일정 파일의 data.esim, 없으면 그 글이 들어 있는 날의 더보기에서 꺼냄
function esimMd() {
  if (data?.esim) return data.esim;
  const m = data?.days?.find(d => (d.more || '').includes('eSIM 설치'))?.more || '';
  const a = m.search(/\S*\s?eSIM 설치/), b = m.indexOf('\n일정', a);
  if (a >= 0 && b > a) return m.slice(a, b).replace(/^\S*\s?eSIM 설치 \(([^)]*)\)/, '**$1**').replace(/^eSIM 유의사항$/m, '**유의사항**');
  return '';
}
// 예약을 날짜·시간 순으로. 정렬 기준은 b.sortAt("M/D HH:MM")이 있으면 그것, 없으면 b.date.
// 시간 없으면 라운지 07:00 · 숙소 15:00 · 그 외 12:00. eSIM 안내는 그 글이 있는 날의 첫 숙소 바로 앞.
function sortedBookings() {
  const wd = ['일', '월', '화', '수', '목', '금', '토'];
  const iso = (mo, dd) => { const md = `-${String(mo).padStart(2, '0')}-${String(dd).padStart(2, '0')}`; return data.days.find(d => d.date.endsWith(md))?.date || '9999' + md; };
  const list = data.bookings.map((b0, i) => {
    const b = b0.dateLabel ? { ...b0, date: b0.dateLabel } : b0;
    const sd = String(b0.sortAt || b0.date || ''), m = sd.match(/(\d{1,2})\/(\d{1,2})/), tm = sd.match(/(\d{1,2}):(\d{2})/);
    if (!m) return { ...b, _d: '9999', _lab: '날짜 없음', _k: '9999' + i };
    const ds = iso(+m[1], +m[2]);
    const t = tm ? tm[1].padStart(2, '0') + tm[2] : /라운지/.test(b.title) ? '0700' : /호텔|Hotel|Inn|Motel/i.test(b.title) ? '1500' : '1200';
    return { ...b, _d: ds, _lab: `${+m[1]}/${+m[2]} (${wd[new Date(ds + 'T12:00:00').getDay()]})`, _k: ds + t + String(i).padStart(3, '0') };
  }).sort((a, b) => a._k < b._k ? -1 : 1);
  const ed = data.days.find(d => (d.more || '').includes('eSIM 설치') || d.esim)?.date;
  if (esimMd()) {
    let at = list.findIndex(b => b._d === ed && /호텔|Hotel|Inn|Motel/i.test(b.title));
    if (at < 0) at = list.findIndex(b => b._d > (ed || ''));
    const ref = list[at] || list[list.length - 1];
    list.splice(at < 0 ? list.length : at, 0, { id: '_esim', _d: ref?._d, _lab: ref?._lab });
  }
  return list;
}
// 읽을거리 (reading.js, 앱에 같이 저장돼서 오프라인으로 열림)
function readView() {
  const list = typeof READING !== 'undefined' ? READING : [];
  return `<div class="read"><h1>읽을거리</h1><p class="mut">비행기나 줄 설 때 읽기. 하나에 1~2분. (추정)은 확인 못 한 거야.</p>` +
    list.map(r => `<details data-rid="${esc(r.id)}" ${moreOpen['r' + r.id] ? 'open' : ''}><summary>${esc(r.title)}</summary>${md(r.md)}</details>`).join('') + '</div>';
}
function bookView() {
  let h = `<h1>예약·표</h1><p class="mut">번호를 누르면 복사돼. 표 사진·PDF는 이 폰에만 저장돼서 신호 없어도 열려. 표 그림을 누르면 화면 가득 커져 (폰 가로로 돌리면 더 큼).</p>`;
  if (data) {
    let lastD = '';
    h += sortedBookings().map(b => { const hd = b._d !== lastD ? `<h2 class="bdate" data-d="${esc(b._d)}">${esc(b._lab)}</h2>` : ''; lastD = b._d;
     if (b.id === '_esim') return hd + `<div class="card"><b>📶 eSIM 설치·유의사항</b><div class="vlist" data-for="_esim"></div>${md(esimMd())}</div>`;
     return hd + `<div class="card" data-id="${esc(b.id)}">
     <div class="mut">${esc(b.date || '')}</div><b>${esc(b.title)}</b>
     ${b.code ? `<div class="code" data-act="copy" data-v="${esc(b.code)}">${esc(b.code)}</div>` : ''}
     ${b.note ? `<div class="mut">${esc(b.note)}</div>` : ''}
     ${appBtns(b)}
     <div class="vlist" data-for="${esc(b.id)}"></div></div>`; }).join('');
    h += `<h2>새 표 넣기</h2><div class="card"><div class="mut">여행 중에 새로 받은 확인서·표 캡처를 넣을 때만 써. 넣은 표는 고른 예약 아래에 붙어.</div>
     <div class="btns"><select id="vFor">${data.bookings.map(b => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join('')}<option value="extra">기타 (예약 없음)</option></select>
     <button data-act="addv">표 고르기</button></div><div class="vlist" data-for="extra"></div></div>`;
    h += `<h2>긴급 연락처</h2>` + (data.contacts || []).map(c => `<div class="item"><div class="row"><span>${esc(c.name)}</span></div>
      <div class="detail" style="margin-left:0">${c.tel ? `<a class="pill" href="tel:${esc(c.tel.replace(/[^+\d]/g, ''))}">${esc(c.tel)} 전화</a>` : `<span class="mut">${esc(c.note || '')}</span>`}</div></div>`).join('');
  }
  if (data?.notes?.length) h += `<h2>여행 메모</h2>` + data.notes.map((n, i) => `<div class="card"><button class="btn" data-act="note" data-v="${i}">${moreOpen['n' + i] ? '접기' : '보기'}</button> <b>${esc(n.title)}</b>${moreOpen['n' + i] ? md(n.md) : ''}</div>`).join('');
  h += `<h2>설정·백업</h2><div class="card">
   <div class="mut">일정 파일: ${esc(data?.version || '없음')} · 앱 ${APP_VER}</div>
   <div class="btns"><button data-act="loadfile">일정 파일 / 백업 불러오기</button>
   <button class="btn pri" data-act="backup">백업 내보내기</button></div>
   <div class="mut" style="margin-top:8px">백업에는 일정 상태·메모·가계부가 들어가. 표 파일은 안 들어가.${st.lastBackup ? ` 마지막 백업 ${new Date(st.lastBackup).toLocaleString('ko-KR')}` : ''}</div>
   <div class="mut" id="persist"></div></div>`;
  return h;
}
function moneyView() {
  const r = rate(), mon = {}, cat = {}, day = {};
  const today = new Date().toLocaleDateString('en-CA');
  let tUsd = 0, tKrw = 0;
  for (const e of st.exp) {
    tUsd += e.usd; tKrw += e.krw;
    const m = e.date.slice(0, 7); mon[m] = mon[m] || { 카드: 0, 월렛: 0 }; mon[m][e.method] += e.krw;
    cat[e.cat] = (cat[e.cat] || 0) + e.usd;
    day[e.date] = day[e.date] || { usd: 0, krw: 0 }; day[e.date].usd += e.usd; day[e.date].krw += e.krw;
  }
  const td = day[today] || { usd: 0, krw: 0 };
  const thisM = new Date().toLocaleDateString('en-CA').slice(0, 7);
  const card = mon[thisM]?.카드 || 0, lim = data.cardWarnKRW || 1800000;
  return `<h1>돈</h1>
  <div class="card"><div class="mut">지출 넣기 (달러)</div>
   <input type="number" inputmode="decimal" id="amt" placeholder="$ 금액">
   <div class="seg">${['카드', '월렛'].map(x => `<button data-act="method" data-v="${x}" class="${st.method === x ? 'on' : ''}">${x === '카드' ? '현대카드' : '트래블월렛'}</button>`).join('')}</div>
   <div class="grid cat">${CATS.map(c => `<button class="btn" data-act="add" data-v="${c}">${c}</button>`).join('')}</div>
   <div class="mut" style="margin-top:6px">분류를 누르면 바로 저장돼. 환율 $1 = ${won(r)}</div>
   <details style="margin-top:10px"${moreOpen.paste ? ' open' : ''} data-paste="1"><summary class="mut">📋 Claude가 준 지출 붙여넣기</summary>
    <textarea id="pasteIn" rows="5" placeholder="Claude가 준 글을 통째로 붙여넣어" style="width:100%;margin-top:8px;font-size:16px;padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--fg)"></textarea>
    <div class="btns"><button class="btn pri" data-act="paste">넣기</button></div>
    <div class="mut">같은 글을 두 번 넣어도 한 번만 들어가.</div></details></div>
  ${card >= lim ? `<div class="card warn">이번 달 현대카드 ${won(card)}. 3배 적립 한도(200만원)에 가까워. 트래블월렛으로 바꿀 때야.</div>` : ''}
  <div class="card"><div class="mut">오늘 (${today.slice(5).replace('-', '/')})</div><div class="big">${usd(td.usd)}</div><div class="mut">${won(td.krw)}</div></div>
  <div class="card"><div class="mut">여행 전체</div><div class="big">${won(tKrw)}</div><div class="mut">${usd(tUsd)}</div>
   <table><tr><th>월</th><th class="r">현대카드</th><th class="r">트래블월렛</th></tr>
   ${Object.keys(mon).sort().map(m => `<tr><td>${m.slice(5)}월</td><td class="r ${m === thisM && mon[m].카드 >= lim ? 'warn' : ''}">${won(mon[m].카드)}</td><td class="r">${won(mon[m].월렛)}</td></tr>`).join('') || '<tr><td colspan=3 class="mut">아직 없음</td></tr>'}</table>
   <div class="mut" style="margin-top:6px">${CATS.filter(c => cat[c]).map(c => `${c} ${usd(cat[c])}`).join(' · ')}</div>
   <div class="mut">앱 환율 기준이라 실제 카드 청구액(수수료 포함)과 달라.</div></div>
  ${Object.keys(day).length ? `<h2>날짜별</h2><div class="card"><table><tr><th>날짜</th><th class="r">달러</th><th class="r">원화</th></tr>${Object.keys(day).sort().reverse().map(k => `<tr class="${k === today ? 'ok' : ''}"><td>${k.slice(5).replace('-', '/')}</td><td class="r">${usd(day[k].usd)}</td><td class="r">${won(day[k].krw)}</td></tr>`).join('')}</table></div>` : ''}
  <h2>팁·세금 계산</h2><div class="card">
   <input type="number" inputmode="decimal" id="cPrice" placeholder="메뉴 가격 $ (세전)">
   <select id="cTax" style="margin-top:8px">${(() => { const d = todayDay() || nextItem()?.d, want = d?.tax || d?.city || ''; const ps = data.taxPresets || []; const pick = ps.find(t => t.name === want) || ps.find(t => want.includes(t.name)); return ps.map(t => `<option value="${t.rate}"${t === pick ? ' selected' : ''}>${esc(t.name)} ${t.rate}%</option>`).join(''); })()}<option value="0">세금 없음</option></select>
   <div class="seg" id="cTip">${[0, 15, 18, 20].map(p => `<button data-act="tip" data-v="${p}" class="${(st.tip ?? 20) === p ? 'on' : ''}">${p ? p + '%' : '팁 없음'}</button>`).join('')}</div>
   <div id="cOut" class="mut"></div></div>
  <h2>환율</h2><div class="card"><div class="mut">${st.rateMode === 'manual' ? '직접 넣은 환율 사용 중 (자동으로 안 바뀜)' : `자동 · ${st.rateAt ? fmtAt(st.rateAt) + ' 받음' : '아직 못 받음 (파일 값 사용)'}${navigator.onLine ? '' : ' · 오프라인'}`}</div>
   <input type="number" inputmode="decimal" id="rateIn" value="${r}">
   <div class="btns"><button data-act="rate">이 값으로 고정</button>${st.rateMode === 'manual' ? '<button data-act="rateAuto">자동으로 돌리기</button>' : '<button data-act="rateNet">지금 새로 받기</button>'}</div>
   <div class="mut">이미 적은 기록은 적을 때 환율 그대로야.</div></div>
  <h2>기록</h2>${st.exp.slice().reverse().map(e => `<div class="item"><div class="row"><span class="t">${e.date.slice(5)}</span>
   <span style="flex:1">${esc(e.cat)} · ${e.method === '카드' ? '현대카드' : '월렛'}${e.note ? `<div class="mut">${esc(e.note)}</div>` : ''}${e.items ? `<details class="mut"><summary>🧾 자세히</summary>${esc(e.items).replace(/ · /g, '<br>')}</details>` : ''}</span><span>${usd(e.usd)}</span>
   <button class="pill" data-act="del" data-v="${e.id}">${delArm === e.id ? '정말 삭제' : '삭제'}</button></div></div>`).join('') || '<p class="mut">아직 기록 없음</p>'}`;
}
let delArm = null;
// 붙여넣기 한 줄: 지출|날짜(YYYY-MM-DD)|분류|달러|카드 또는 월렛|메모|원화(선택). 같은 줄은 같은 id라 두 번 안 들어감.
function pasteExp(text) {
  let add = 0, dup = 0, bad = 0, fix = 0;
  for (const line of text.split('\n')) {
    const f = line.split('|').map(x => x.trim());
    if (f[0] !== '지출') continue;
    const [, date, cat, u, m, note = '', w = '', items = ''] = f, usdv = parseFloat(u), krwv = parseFloat(w.replace(/[^\d.]/g, ''));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !CATS.includes(cat) || !(usdv > 0) || !['카드', '월렛'].includes(m)) { bad++; continue; }
    let h = 0; for (const c of [date, cat, usdv.toFixed(2), m, note].join('|')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const id = 'p' + h.toString(36);
    const old = st.exp.find(e => e.id === id);
    if (old) { let ch = false; if (krwv > 0 && Math.round(old.krw) !== Math.round(krwv)) { old.krw = krwv; ch = true; } if (items && old.items !== items) { old.items = items; ch = true; } ch ? fix++ : dup++; continue; }
    st.exp.push({ id, date, usd: usdv, krw: krwv > 0 ? krwv : usdv * rate(), cat, method: m, note, ...(items ? { items } : {}) }); add++;
  }
  st.exp.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  save(); return { add, dup, bad, fix };
}
function calc() {
  const p = parseFloat($('#cPrice')?.value) || 0, tx = parseFloat($('#cTax')?.value) || 0, tip = st.tip ?? 20;
  if (!$('#cOut')) return;
  const tax = p * tx / 100, tp = p * tip / 100, tot = p + tax + tp;
  $('#cOut').innerHTML = p ? `세금 ${usd(tax)} + 팁 ${usd(tp)} (세전 기준)<div class="big" style="color:var(--fg)">${usd(tot)}</div>${won(tot * rate())}` : '팁은 세전 금액 기준으로 계산해.';
}


// ---------- 메모·사진 모아보기 (여행 일기) ----------
function diaryView() {
  const on = moreOpen.diary;
  let h = `<div class="card" style="margin-top:16px"><button class="btn" data-act="more" data-v="diary">${on ? '접기' : '보기'}</button> <b>📔 메모·사진 모아보기</b>`;
  if (on) {
    let any = false;
    for (const d of data.days) {
      const rows = d.items.filter(it => { const k = key(d, it); return st.memo[k] || st.photos[k]?.length; });
      if (!rows.length) continue; any = true;
      h += `<h2 class="bdate">${esc(d.date.slice(5).replace('-', '/'))} ${esc(d.city)}</h2>` + rows.map(it => { const k = key(d, it);
        return `<div style="margin:6px 0"><b>${esc(it.t)} ${esc(it.title)}</b>${st.memo[k] ? `<div>📝 ${esc(st.memo[k])}</div>` : ''}<div class="plist" data-k="${esc(k)}" data-ro="1"></div></div>`; }).join('');
    }
    h += any ? `<div class="btns"><button data-act="sharephotos">사진 전부 사진 앱에 저장하기</button></div><div class="mut">사진은 이 폰의 앱 안에만 있고 백업 파일엔 안 들어가. 가끔 위 버튼으로 사진 앱에 저장해둬.</div>`
      : `<div class="mut" style="margin-top:8px">아직 없어. 일정을 눌러서 메모를 쓰거나 📷 사진 넣기를 눌러봐.</div>`;
  }
  return h + '</div>';
}
function pdb() {
  return new Promise((res, rej) => { const r = indexedDB.open('trip-photos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('p', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function pTx(mode, fn) { const db = await pdb(); return new Promise((res, rej) => { const t = db.transaction('p', mode); const out = fn(t.objectStore('p')); t.oncomplete = () => res(out?.result); t.onerror = () => rej(t.error); }); }
const purl = {};
async function loadPhotos() {
  for (const el of document.querySelectorAll('.plist')) {
    const k = el.dataset.k, ids = st.photos[k] || [];
    let h = '';
    for (const id of ids) {
      if (!purl[id]) { const r = await pTx('readonly', s => s.get(id)); if (!r) continue; purl[id] = URL.createObjectURL(r.blob); }
      h += `<div class="ph"><img class="v" src="${purl[id]}">${el.dataset.ro ? '' : `<button data-act="delphoto" data-v="${id}">${delArm === id ? '정말 삭제' : '삭제'}</button>`}</div>`;
    }
    el.innerHTML = h;
  }
}
// 사진을 긴 변 1600px JPEG로 줄여서 저장 (한 장 약 0.2~0.4MB)
async function shrink(f) {
  const u = URL.createObjectURL(f), img = new Image(); img.src = u; await img.decode();
  const sc = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * sc); c.height = Math.round(img.naturalHeight * sc);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.8));
}
let photoFor = null;

// ---------- 표 보관함 (IndexedDB, 이 폰에만) ----------
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('trip-vouchers', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('v', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function vTx(mode, fn) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('v', mode); const s = t.objectStore('v'); const out = fn(s); t.oncomplete = () => res(out.result ?? out); t.onerror = () => rej(t.error); }); }
let viewDate = null, focusBk = null, scrollTarget = null; let addFor = null, shown = { '_esim-pkg0': true };
async function loadVoucherList() {
  const all = await vTx('readonly', s => s.getAll());
  document.querySelectorAll('.vlist').forEach(el => {
    const mine = all.filter(v => v.bid === el.dataset.for);
    el.innerHTML = mine.map(v => {
      const on = shown[v.id] ?? (v.bid === focusBk);
      let body = '';
      if (on) { const u = URL.createObjectURL(v.blob); body = v.type.startsWith('image/') ? `<img class="v" src="${u}">` : `<iframe class="v" src="${u}"></iframe><a class="pill" href="${u}" target="_blank">크게 열기</a>`; }
      return `<div class="btns"><button data-act="showv" data-v="${v.id}">${on ? '닫기' : '📄 ' + esc(v.name)}</button>${on ? `<button data-act="delv" data-v="${v.id}">${delArm === v.id ? '정말 삭제' : '삭제'}</button>` : ''}</div>${body}`;
    }).join('');
  });
  if (scrollTarget) { const t = document.querySelector(scrollTarget); scrollTarget = null; if (t) t.scrollIntoView({ block: 'start' }); }
  if (navigator.storage?.persisted) navigator.storage.persisted().then(p => { const e = $('#persist'); if (e) e.textContent = p ? '이 폰 저장공간 보호: 켜짐' : '저장공간 보호: 아이폰이 허락 안 함 (백업 꼭 하기)'; });
}

// 일정 파일 속 표 이미지 → 이 폰 보관함으로. 같은 표는 덮어써서 중복 안 생김. 기존 기록(메모·가계부·직접 넣은 표)은 그대로.
async function importTickets(j) {
  let n = 0;
  for (const b of j.bookings || []) {
    for (const [i, t] of (b.tickets || []).entries()) {
      const bin = Uint8Array.from(atob(t.data), c => c.charCodeAt(0));
      await vTx('readwrite', s => s.put({ id: `${b.id}-pkg${i}`, bid: b.id, name: t.name, type: t.type, blob: new Blob([bin], { type: t.type }) }));
      n++;
    }
    delete b.tickets; // 큰 이미지는 일정 저장소에 안 넣음
  }
  for (const [i, t] of (j.esimTickets || []).entries()) {
    const bin = Uint8Array.from(atob(t.data), c => c.charCodeAt(0));
    await vTx('readwrite', s => s.put({ id: `_esim-pkg${i}`, bid: '_esim', name: t.name, type: t.type, blob: new Blob([bin], { type: t.type }) }));
    n++;
  }
  delete j.esimTickets;
  return n;
}

// ---------- 백업 ----------
async function backup() {
  const blob = new Blob([JSON.stringify({ kind: 'trip-backup', at: new Date().toISOString(), st, data }, null, 1)], { type: 'application/json' });
  const name = `trip-backup-${new Date().toLocaleDateString('en-CA')}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); }
    st.lastBackup = Date.now(); save(); render();
  } catch (e) { if (e.name !== 'AbortError') toast('백업 실패: ' + e.message); }
}
function toast(msg) { const t = document.createElement('div'); t.className = 'card'; t.style.cssText = 'position:fixed;left:16px;right:16px;bottom:90px;z-index:9;border:1px solid var(--line)'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), 2200); }

// ---------- 이벤트 ----------
document.addEventListener('click', async e => {
  const gm = e.target.closest('a.gm');
  if (gm) { e.preventDefault(); openMap(gm.dataset.kind, gm.dataset.a, gm.href, gm.dataset.ll); return; } // 지도만 열고 펼치지 않음
  if (e.target.matches('img.v')) { const o = document.createElement('div'); o.id = 'zoom'; o.innerHTML = `<img src="${e.target.src}">`; if (e.target.naturalHeight > e.target.naturalWidth * 1.6) o.className = 'tall'; o.onclick = () => o.remove(); document.body.append(o); return; }
  const tb = e.target.closest('#tabs button'); if (tb) { tab = tb.dataset.tab; open = null; viewDate = null; delArm = null; focusBk = null;
    if (tab === 'book' && data) { const td = (todayDay() || nextItem()?.d)?.date; const h = td && [...data.days].map(d => d.date).filter(x => x >= td); scrollTarget = h ? h.map(x => `h2.bdate[data-d="${x}"]`).join(',') : null; }
    render(); scrollTo(0, 0); return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act, v = el.dataset.v, k = el.closest('[data-k]')?.dataset.k;
  if (act === 'toggle') { open = open === k ? null : k; render(); }
  else if (act === 'mark' || act === 'marknext') { const kk = act === 'marknext' ? el.dataset.k : k; st.mark[kk] === v ? delete st.mark[kk] : st.mark[kk] = v; save(); render(); }
  else if (act === 'addphoto') { photoFor = k; $('#photoIn').click(); }
  else if (act === 'delphoto') { if (delArm !== v) { delArm = v; loadPhotos(); return; } await pTx('readwrite', s => s.delete(v));
    for (const kk in st.photos) { st.photos[kk] = st.photos[kk].filter(x => x !== v); if (!st.photos[kk].length) delete st.photos[kk]; }
    delArm = null; save(); render(); }
  else if (act === 'sharephotos') {
    const ids = Object.values(st.photos).flat(), files = [];
    for (const id of ids) { const r = await pTx('readonly', s => s.get(id)); if (r) files.push(new File([r.blob], `trip-${id}.jpg`, { type: 'image/jpeg' })); }
    if (!files.length) return;
    try { if (navigator.canShare?.({ files })) await navigator.share({ files }); else toast('이 브라우저는 한 번에 저장이 안 돼'); } catch (e) { if (e.name !== 'AbortError') toast('저장 실패: ' + e.message); }
  }
  else if (act === 'paste') { const r = pasteExp($('#pasteIn').value); moreOpen.paste = false; render(); toast(`${r.add}건 넣었어` + (r.fix ? ` · ${r.fix}건 고침` : '') + (r.dup ? ` · ${r.dup}건은 이미 있어서 뺐어` : '') + (r.bad ? ` · ${r.bad}줄은 못 읽었어` : '')); }
  else if (act === 'gobk') { tab = 'book'; focusBk = v; open = null; scrollTarget = `.card[data-id="${v}"]`; render(); }
  else if (act === 'day') {
    const days = data.days, base = todayDay() || nextItem()?.d, bi = days.indexOf(base);
    const cur = viewDate ? days.findIndex(x => x.date === viewDate) : bi;
    const ni = +v === 0 ? bi : Math.max(0, Math.min(days.length - 1, cur + +v));
    viewDate = ni === bi ? null : days[ni].date; open = null; render(); scrollTo(0, 0);
  }
  else if (act === 'more') { moreOpen[v] = !moreOpen[v]; render(); }
  else if (act === 'note') { moreOpen['n' + v] = !moreOpen['n' + v]; render(); }
  else if (act === 'plan') { st.plan[el.closest('.seg').dataset.date] = v; save(); render(); }
  else if (act === 'copy') { try { await navigator.clipboard.writeText(v); toast('복사했어: ' + v); } catch { toast(v); } }
  else if (act === 'loadfile') $('#fileIn').click();
  else if (act === 'backup') backup();
  else if (act === 'method') { st.method = v; save(); render(); }
  else if (act === 'add') {
    const a = parseFloat($('#amt').value); if (!(a > 0)) { toast('금액부터 넣어줘'); return; }
    st.exp.push({ id: Date.now().toString(36), date: new Date().toLocaleDateString('en-CA'), usd: a, krw: a * rate(), cat: v, method: st.method }); save(); render(); toast(`${v} ${usd(a)} 저장`);
  }
  else if (act === 'del') { if (delArm !== v) { delArm = v; render(); return; } st.exp = st.exp.filter(x => x.id !== v); delArm = null; save(); render(); }
  else if (act === 'tip') { st.tip = +v; save(); document.querySelectorAll('#cTip button').forEach(b => b.classList.toggle('on', b === el)); calc(); }
  else if (act === 'rate') { const r = parseFloat($('#rateIn').value); if (r > 0) { st.rate = r; st.rateMode = 'manual'; save(); render(); toast('이 환율로 고정했어'); } }
  else if (act === 'rateAuto') { st.rateMode = 'auto'; st.rateAt = null; save(); if (!navigator.onLine) toast('인터넷 연결되면 자동으로 받아와'); autoSync(true); }
  else if (act === 'rateNet') { if (!navigator.onLine) { toast('인터넷 연결이 없어'); return; } await autoSync(true); toast(`$1 = ${won(rate())}`); }
  else if (act === 'addv') { addFor = $('#vFor')?.value || null; $('#voucherIn').click(); }
  else if (act === 'showv') { shown[v] = !shown[v]; delArm = null; loadVoucherList(); }
  else if (act === 'delv') { if (delArm !== v) { delArm = v; loadVoucherList(); return; } await vTx('readwrite', s => s.delete(v)); delArm = null; loadVoucherList(); }
});
document.addEventListener('toggle', e => {
  if (e.target.dataset?.paste) { moreOpen.paste = e.target.open; return; }
  const rid = e.target.dataset?.rid; if (rid) { moreOpen['r' + rid] = e.target.open; return; }
  const dd = e.target.dataset?.date; if (!dd || !openDays) return;
  e.target.open ? openDays.add(dd) : openDays.delete(dd);
}, true);
document.addEventListener('change', e => {
  if (e.target.dataset.act === 'chk') { const k = e.target.dataset.k; e.target.checked ? st.chk[k] = true : delete st.chk[k]; save(); }
  if (e.target.dataset.act === 'memo') { const k = e.target.closest('[data-k]').dataset.k; const t = e.target.value.trim(); t ? st.memo[k] = t : delete st.memo[k]; save(); }
  if (e.target.id === 'cTax') calc();
});
document.addEventListener('input', e => { if (e.target.id === 'cPrice') calc(); });
$('#fileIn').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (j.kind === 'trip-backup') { st = Object.assign(st, j.st); if (j.data) data = j.data; toast('백업 복원 완료'); }
    else if (Array.isArray(j.days)) { const n = await importTickets(j); data = j; toast('일정 파일 불러옴' + (n ? ` · 표 ${n}장` : '')); }
    else throw new Error('모르는 파일');
    localStorage.setItem(LS_DATA, JSON.stringify(data)); save(); tab = 'today'; render();
  } catch (err) { toast('불러오기 실패: ' + err.message); }
});
$('#photoIn').addEventListener('change', async e => {
  const fs = [...e.target.files]; e.target.value = ''; if (!fs.length || !photoFor) return;
  let n = 0;
  for (const f of fs) {
    try {
      const blob = await shrink(f), id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      await pTx('readwrite', s => s.put({ id, k: photoFor, blob, at: Date.now() }));
      (st.photos[photoFor] = st.photos[photoFor] || []).push(id); n++;
    } catch (err) { toast('사진 저장 실패: ' + err.message); }
  }
  save(); if (n) toast(`사진 ${n}장 저장`); render();
});
$('#voucherIn').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f || !addFor) return;
  await vTx('readwrite', s => s.put({ id: Date.now().toString(36), bid: addFor, name: f.name, type: f.type || 'application/pdf', blob: f }));
  toast('표 저장했어'); loadVoucherList();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  // 새 버전이 설치되면 한 번 자동으로 새로고침
  let reloaded = false; const hadCtrl = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtrl && !reloaded) { reloaded = true; location.reload(); } });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { navigator.serviceWorker?.getRegistration().then(r => r?.update()); autoSync(); } });
addEventListener('online', () => autoSync());
navigator.storage?.persist?.();
setInterval(() => { tick(); if (tab === 'today' && data && !document.activeElement?.matches('input')) render(); }, 60e3);
render();
autoSync();
