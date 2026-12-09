import { accountNames, assemble, categories, dateOf, expectedPay, estimateBalance, kinds, manualMovements, nextDay, normalize, proposeRows, sum, treasurySeries } from './compta-model-bilan.js?v=2';

const $ = selector => document.querySelector(selector);
const currency = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const euros = cents => currency.format(cents / 100);
const dateLabel = day => new Date(day + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const option = (value, label, active) => '<option value="' + escape(value) + '"' + (value === active ? ' selected' : '') + '>' + escape(label) + '</option>';
const localDay = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date());
const preview = new URLSearchParams(location.search).get('preview') === '1';
const today = preview ? '2026-12-04' : localDay();
const github = 'https://api.github.com/repos/nicolasxtbbm-sketch/rivoli-data';
const codec = new TextEncoder();
const privateToken = () => localStorage.getItem('rivoli:github-data-token:v1');
const filters = { view: 'treasury', month: today.slice(0, 7), account: '', query: '', scope: 'total', category: '' };
let bankBaseline;
let feeds = [];
let book = { entries: {}, plans: {} };
let thunes = [];
let rows = [];
let review = [];
let payroll = [];
let manualRows = [];
let suggestions = {};
let codexSuggestions = {};
let syncStatus = '';
const colors = ['#205a47','#a76032','#b39b51','#5c7993','#875a7b','#4a8874','#a94e54','#51665e'];

function renderSituation(data) {
  const onDay = (items, dateField) => (items || []).filter(item => item[dateField] === today);
  const total = onDay(data.routineCompletions,'date').reduce((n,x)=>n+Number(x.points||0),0)
    + onDay(data.tasks,'completedAt').filter(x=>x.status==='done').reduce((n,x)=>n+Number(x.creditedPoints??x.points??0),0)
    + onDay(data.contactInteractions,'date').reduce((n,x)=>n+Number(x.points||0),0)
    + onDay(data.moneyEntries,'date').filter(x=>(x.type||'income')==='income').reduce((n,x)=>n+Number(x.points||0),0);
  let bonus=0;
  const d=new Date(today+'T12:00:00');
  if(d.getDay()===0){const week=new Date(d);week.setDate(week.getDate()-6);const key=[week.getFullYear(),String(week.getMonth()+1).padStart(2,'0'),String(week.getDate()).padStart(2,'0')].join('-');const objectives=(data.tasks||[]).filter(t=>t.objectivePeriods?.some(p=>p.from<=key&&(!p.until||p.until>key))&&(!t.completedAt||t.completedAt>=key));if(objectives.length&&objectives.every(t=>t.completedAt>=key&&t.completedAt<=today))bonus=objectives.reduce((n,t)=>n+Number(t.creditedPoints??t.points??0),0);}
  $('#today-score').textContent=(total+bonus).toLocaleString('fr-FR',{maximumFractionDigits:1});
}
function setStatus(message) {
  $('#status').textContent = message;
}
function api(path, init = {}) {
  const token = privateToken();
  if (preview || !token) throw new Error('Ouvre les réglages GitHub de Rivoli pour connecter cet appareil.');
  return fetch(github + path, { ...init, cache: 'no-store', headers: {
    Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token,
    'X-GitHub-Api-Version': '2022-11-28', ...init.headers,
  } });
}
async function file(name, optional = false) {
  const response = await api('/contents/' + encodeURIComponent(name));
  if (optional && response.status === 404) return null;
  if (!response.ok) throw new Error('GitHub ne peut pas lire ' + name + ' (' + response.status + ').');
  const data = await response.json();
  const bytes = Uint8Array.from(atob(data.content.replace(/\s/g, '')), char => char.charCodeAt(0));
  return { sha: data.sha, value: JSON.parse(new TextDecoder().decode(bytes)) };
}
function asBase64(text) {
  const bytes = codec.encode(text);
  let result = '';
  for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
}
async function saveChange(section, id, update, original) {
  if (preview) {
    book = { ...book, [section]: { ...book[section], [id]: update } };
    return;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const from = await file('compta-edits.json', true);
    const latest = from?.value || { entries: {}, plans: {} };
    if (JSON.stringify(latest[section]?.[id] ?? null) !== JSON.stringify(original ?? null)) {
      throw new Error('Cette ligne a été modifiée sur un autre appareil. Ferme le détail et recharge la page.');
    }
    if (section === 'groups' && update && Object.entries(latest.groups || {}).some(([key, group]) =>
      key !== id && group?.ids.some(member => update.ids.includes(member)))) {
      throw new Error('Un de ces mouvements appartient déjà à un autre groupe. Recharge la page.');
    }
    const next = { ...latest, format: 'rivoli-compta-edits-v1', [section]: { ...latest[section], [id]: update } };
    const response = await api('/contents/compta-edits.json', { method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Enregistrer un changement comptable', content: asBase64(JSON.stringify(next)), ...(from?.sha ? { sha: from.sha } : {}) }),
    });
    if (response.ok) { book = next; return; }
    if (![409, 422].includes(response.status)) throw new Error('Enregistrement GitHub impossible (' + response.status + ').');
  }
  throw new Error('GitHub est occupé. Réessaie cet enregistrement dans un instant.');
}
async function readFeeds() {
  const accounts = [['REV-C', 'revolut-feed.json'], ['LBP', 'lbp-feed.json']];
  const result = await Promise.all(accounts.map(async ([account, path]) => [account, await file(path, true)]));
  return result.map(([account, item]) => [account, item?.value, item?.sha]);
}

function sample() {
  const sampleDaily = Array.from({length: 100}, (_, i) => {
    const lbp = 320000 + Math.round(39000 * Math.cos(i / 11)) - i * 450;
    const rev = 580000 + Math.round(59000 * Math.sin(i / 9)) + Math.floor(i / 30) * 11200;
    return [nextDay(today, i - 100), lbp, rev, lbp + rev];
  });
  const places = ['Café du canal','Marché couvert','Casque audio','Concert du vendredi','Métro','Librairie','Pharmacie','Bricolage'];
  const sampleRows = Array.from({length: 95}, (_, i) => ({
    id: 'demo-' + i, account: i % 2 ? 'REV-C' : 'LBP', date: nextDay(today, -i),
    cents: -(925 + i * 191 % 7400), category: categories[i % categories.length], kind: 'personal', reason: places[i % places.length]
  }));
  for (let month = 0; month < 3; month++) {
    for (const [i, reason, cents, kind] of [[0,'Prêt immobilier',-72000,'fixed'],[1,'Mutuelle',-4200,'fixed'],[2,'Paie Grand Chemin',168000,'income'],[3,'Remboursement association',16000,'third'],[4,'Virement depuis l’épargne',30000,'transfer']]) {
      sampleRows.push({ id: 'demo-extra-' + month + '-' + i, account: 'LBP', date: nextDay(today, -month * 31 - i), reason, cents, kind, category: kind === 'fixed' ? 'Fixe' : '' });
    }
  }
  bankBaseline = { asOf: nextDay(today, -1), daily: sampleDaily, movements: sampleRows, fixed: [{name:'Prêt immobilier', cents:72000},{name:'Mutuelle', cents:4200}] };
  feeds = [['REV-C', { balance:{date:today,cents:60323}, movements:[
    { id:'demo-pending', date:today, cents:-2250, status:'PDNG', reason:'Café près de la gare' },
    { id:'demo-credit', date:today, cents:5200, status:'BOOK', reason:'Remboursement lunettes' }
  ] }], ['LBP', { balance:{date:today,cents:350000}, movements:[] }]];
  thunes = [{ id:'demo-shift', type:'income', reason:'Grand Chemin', amount:125, date:'2026-11-24' }];
  book.plans = { 'demo-plan': { date:nextDay(today, 9), cents:-72000, label:'Prêt immobilier' } };
}

function refresh() {
  ({ rows, review } = assemble(bankBaseline, feeds.map(([account, feed]) => [account, feed]), book.entries || {}));
  const groups = new Map(Object.entries(book.groups || {}).flatMap(([id,group]) =>
    group ? group.ids.map(member => [member,{...group,id}]) : []));
  for (const row of rows) {
    const group = groups.get(row.id);
    if (!group || row.status === 'PDNG') continue;
    row.groupId = group.id;
    row.kind = group.kind;
    row.provisional = false;
  }
  review = review.filter(row => !row.groupId);
  payroll = expectedPay(thunes, rows, today);
  manualRows = manualMovements(thunes, rows, book.settings?.cashManualIds || []);
  suggestions = proposeRows(review, rows, manualRows, payroll, categories);
  $('#review-count').textContent = review.length ? '(' + review.length + ')' : '';
  render();
}
function head(title, action = '') {
  return '<header class="view-head"><h2>' + title + '</h2>' + action + '</header>';
}
function amount(cents) {
  return '<strong class="amount ' + (cents >= 0 ? 'credit' : 'debit') + '">' + escape(euros(cents)) + '</strong>';
}
function bankRow(row) {
  const state = row.status === 'PDNG' ? 'En attente bancaire' : row.provisional ? 'À rapprocher' : (kinds[row.kind] || 'À classer');
  return '<li><button class="transaction" type="button" data-row="' + escape(row.id) + '"><strong>' + escape(row.label) +
    '</strong>' + amount(row.cents) + '<small>' + escape(accountNames[row.account] || row.account) + ' · ' + escape(state) +
    (row.category && row.category !== kinds[row.kind] ? ' · ' + escape(row.category) : '') + '</small></button></li>';
}
function list(lines, empty = 'Aucune opération sur cette période.') {
  if (!lines.length) return '<p class="muted">' + empty + '</p>';
  let result = '';
  let date;
  for (const row of lines) {
    if (date !== row.date) {
      if (date) result += '</ul>';
      date = row.date;
      result += '<h3 class="date-group">' + escape(dateLabel(date)) + '</h3><ul class="list">';
    }
    result += bankRow(row);
  }
  return result + '</ul>';
}
function listFilters(includeCategory = false) {
  return '<div class="filters"><label>Mois<input type="month" data-filter="month" value="' + filters.month +
    '"></label><label>Compte<select data-filter="account">' + option('', 'Tous les comptes', filters.account) +
    Object.entries(accountNames).map(([id, name]) => option(id, name, filters.account)).join('') +
    '</select></label><label>Rechercher<input type="search" data-filter="query" value="' + escape(filters.query) + '"></label>' +
    (includeCategory ? '<label>Catégorie<select data-filter="category">' + option('', 'Toutes', filters.category) +
      categories.map(key => option(key, key, filters.category)).join('') + '</select></label>' : '') + '</div>';
}
function filtered(lines) {
  const search = filters.query.trim().toLocaleLowerCase('fr-FR');
  return lines.filter(row => (!filters.month || row.date.startsWith(filters.month)) &&
    (!filters.account || row.account === filters.account) &&
    (!filters.category || filters.view !== 'personal' || (row.category || 'Autres') === filters.category) &&
    (!search || [row.label, row.reason, row.comment].join(' ').toLocaleLowerCase('fr-FR').includes(search)));
}

function fixedView() {
  const fixed = rows.filter(row => row.kind === 'fixed' && !row.provisional && row.cents < 0);
  const items = bankBaseline.fixed.map(item => ({...item,cents:book.budgets?.[item.name]?.cents ?? item.cents}));
  const monthly = sum(items);
  const months = [...new Set([...(bankBaseline.daily || []).map(row => row[0].slice(0, 7)), ...fixed.map(row => row.date.slice(0, 7))])]
    .filter(month => month >= (bankBaseline.firstFullMonth || '2026-06')).reverse();
  const last = bankBaseline.asOf.slice(0, 7);
  const table = months.map(month => {
    const real = -sum(fixed.filter(row => row.date.startsWith(month)));
    const full = month < last;
    return '<tr><td>' + month + (full ? '' : ' <small>partiel</small>') + '</td><td>' + euros(monthly) + '</td><td>' +
      euros(real) + '</td><td>' + (full ? amount(real - monthly) : '—') + '</td></tr>';
  }).join('');
  const cumulative = -sum(fixed.filter(row => months.includes(row.date.slice(0, 7)) && row.date.slice(0, 7) < last)) -
    monthly * months.filter(month => month < last).length;
  return '<section class="panel">' + head('Dépenses fixes') + '<p>Budget lissé actuel <strong>' + euros(monthly) +
    '</strong> par mois · Écart sur les mois clos <strong>' + euros(cumulative) +
    '</strong></p><table class="table"><thead><tr><th>Mois</th><th>Lissé</th><th>Débité</th><th>Écart</th></tr></thead><tbody>' +
    table + '</tbody></table><details><summary>Détail du budget</summary><ul>' + items.map(item =>
      '<li><button type="button" class="link-button" data-budget="' + escape(item.name) + '">' + escape(item.name) + ' · ' + euros(item.cents) + '/mois</button></li>').join('') +
    '</ul></details><details><summary>Débits fixes du mois sélectionné</summary>' +
    listFilters() + '<div data-results>' + list(filtered(fixed)) + '</div></details></section>';
}
function personalView() {
  const personal = rows.filter(row => row.kind === 'personal' && !row.provisional && row.cents < 0);
  const monthRows = personal.filter(row => row.date.startsWith(filters.month));
  const breakdown = new Map();
  for (const row of monthRows) {
    const cat = categories.includes(row.category) ? row.category : 'Autres';
    breakdown.set(cat, (breakdown.get(cat) || 0) - row.cents);
  }
  const total = -sum(monthRows);
  let start = 0;
  const segments = [];
  const legend = [...breakdown.entries()].sort((a, b) => b[1] - a[1]).map(([category, cents], i) => {
    const percent = cents * 100 / total;
    const color = colors[i % colors.length];
    segments.push(color + ' ' + start + '% ' + (start + percent) + '%');
    start += percent;
    return '<button type="button" data-category="' + escape(category) + '"><span><i style="background:' + color + '"></i>' + escape(category) +
      '</span><strong>' + euros(cents) + ' · ' + Math.round(percent) + '%</strong></button>';
  }).join('');
  const trends = new Map();
  for (const row of personal) trends.set(row.date.slice(0, 7), (trends.get(row.date.slice(0, 7)) || 0) - row.cents);
  const months = [...trends.entries()].sort(([a],[b]) => b.localeCompare(a)).slice(0, 12);
  return '<section class="panel">' + head('Dépenses discrétionnaires') + listFilters(true) + '<p>Total de ' +
    escape(filters.month) + ' <strong>' + euros(total) + '</strong></p>' +
    (total ? '<div class="breakdown"><div class="pie" aria-hidden="true" style="background:conic-gradient(' +
      segments.join(',') + ')"></div><div class="legend">' + legend + '</div></div>' : '<p class="muted">Aucune dépense personnelle classée ce mois-ci.</p>') +
    '<details><summary>Tendance mensuelle</summary><table class="table"><thead><tr><th>Mois</th><th>Dépenses</th><th>Variation</th></tr></thead><tbody>' +
    months.map(([month, value], i) => '<tr><td>' + month + '</td><td>' + euros(value) + '</td><td>' +
      (months[i + 1] ? ((value / months[i + 1][1] - 1) * 100).toLocaleString('fr-FR', {maximumFractionDigits: 1, signDisplay:'always'}) + ' %' : '—') + '</td></tr>').join('') +
    '</tbody></table></details><div data-results>' + list(filtered(personal)) + '</div></section>';
}
function observation(account, feed) {
  const balance = feed?.balance;
  if (!balance || !Number.isSafeInteger(balance.cents) || !/^\d{4}-\d{2}-\d{2}$/.test(balance.date)) return null;
  return { ...balance, scope: account === 'REV-C' ? 'REV' : account, account, available: true, estimated: balance.type === 'XPCD' };
}
function treasuryView() {
  const base = bankBaseline.daily.at(-1);
  const plans = Object.entries(book.plans || {}).filter(([, plan]) => plan && plan.date > today)
    .map(([id, plan]) => ({...plan, id}));
  const scheduled = payroll.filter(group => !group.overdue).map(group => ({...group, label: group.employer}));
  const projectedFixed = [];
  for (const item of bankBaseline.fixed) {
    const rule = book.budgets?.[item.name];
    if (!rule?.day || !rule.debit) continue;
    for (let month = 0; month < 3; month++) {
      const date = new Date(today.slice(0,7) + '-01T12:00:00Z');
      date.setUTCMonth(date.getUTCMonth() + month);
      const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      date.setUTCDate(Math.min(last, rule.day));
      const day = date.toISOString().slice(0,10);
      const booked = rows.some(row => row.fixed === item.name && !row.provisional &&
        row.cents < 0 && row.date.startsWith(day.slice(0,7)));
      if (day > today && !booked) projectedFixed.push({date:day, cents:-rule.debit, label:item.name});
    }
  }
  const actual = feeds.map(([account, feed]) => observation(account, feed)).filter(Boolean);
  const cash = estimateBalance('CASH', today, book.observations, cashMovements());
  const savings = estimateBalance('REV-E', today, savingsObservations(base), rows);
  const liveRevolut = actual.find(row => row.account === 'REV-C');
  const comparable = actual.filter(row => row.account === 'LBP');
  const savingsAtBank = liveRevolut && estimateBalance('REV-E', liveRevolut.date, savingsObservations(base), rows);
  if (savingsAtBank) comparable.push({...liveRevolut, cents: liveRevolut.cents + savingsAtBank.cents, estimated: true});
  const points = treasurySeries(bankBaseline.daily, comparable, [...plans, ...scheduled, ...projectedFixed], today, filters.scope);
  const projected = points.filter(point => point.forecast);
  const low = projected.reduce((best, point) => !best || point.cents < best.cents ? point : best, null);
  const options = [['total','Total bancaire'],['LBP','La Banque Postale'],['REV','Revolut consolidé']]
    .map(([key, name]) => option(key, name, filters.scope)).join('');
  const recent = comparable.length === 2 && comparable[0].date === comparable[1].date && comparable[0].date >= base[0]
    ? {label:'Total consolidé estimé', cents:sum(comparable), date:comparable[0].date} : null;
  const cards = [
    recent, { label:'Total consolidé contrôlé', date:base[0], cents:base[3] },
    { label:'La Banque Postale', ...(actual.find(row => row.account === 'LBP') || {date:base[0],cents:base[1]}) },
    { label:'Revolut courant', ...(liveRevolut || {date:base[0],cents:bankBaseline.balances?.revolutCurrent}) },

  ].filter(card => Number.isSafeInteger(card?.cents)).map(card =>
    '<article><small>' + escape(card.label) + '</small><strong>' + euros(card.cents) + '</strong><small>' +
    escape(dateLabel(card.date)) + (card.estimated ? ' · estimé par la banque' : card.available ? ' · disponible' : '') + '</small></article>').join('');
  const expected = payroll.map(group => ({date:group.date, html:'<tr><td>' + escape(group.employer) + ' · ' + escape(group.month) +
    '</td><td>' + escape(dateLabel(group.date)) + '</td><td>' + euros(group.cents) +
    (group.overdue ? ' <small>à vérifier</small>' : '') + '</td></tr>'}));
  const fixedDates = projectedFixed.map(plan => ({date:plan.date, html:'<tr><td>' + escape(plan.label) + ' <small>fixe</small></td><td>' +
    escape(dateLabel(plan.date)) + '</td><td>' + euros(plan.cents) + '</td></tr>'}));
  const manual = plans.map(plan => ({date:plan.date, html:'<tr><td><button type="button" class="link-button" data-plan="' +
    escape(plan.id) + '">' + escape(plan.label) + '</button></td><td>' + escape(dateLabel(plan.date)) + '</td><td>' +
    euros(plan.cents) + '</td></tr>'}));
  const mixed = comparable.some(row => row.estimated);
  const stale = projected.length && base[0] < today && !mixed;
  $('#content').innerHTML = '<section class="panel">' + head('Soldes') + '<div class="cards">' + cards +
    balanceCard('Revolut épargne',savings,'REV-E') + balanceCard('Cash',cash,'CASH') + '</div></section>' + claimView() +
    '<section class="panel">' + head('Tréso au fil du temps', '<label>Compte<select data-filter="scope">' + options +
    '</select></label>') + '<div class="chart-key"><span>Historique</span><span class="forecast">Prévision</span></div>' +
    '<div class="chart-scroll" tabindex="0" aria-label="Courbe de trésorerie défilante"><canvas id="treasury-chart" role="img" aria-label="Soldes quotidiens et prévision"></canvas></div>' +
    '<label>Date sur la courbe<input id="chart-cursor" type="range" min="0" max="' + Math.max(0,points.length - 1) +
    '" value="' + Math.max(0,points.findLastIndex(point => !point.forecast)) + '"></label><p id="chart-readout" class="muted"></p>' +
    (low ? '<p>Point bas prévu <strong>' + euros(low.cents) + '</strong> le ' + escape(dateLabel(low.date)) + '</p>' : '') +
    (mixed ? '<p class="muted">Le solde d’épargne Revolut date du ' + escape(dateLabel(base[0])) + '. Le total actualisé qui l’utilise est estimé.</p>' : '') +
    (stale ? '<p class="muted">Projection à partir du total consolidé contrôlé le ' + escape(dateLabel(base[0])) +
      '. Elle couvre les échéances affichées ci-dessous.</p>' : '') + '</section>' +
    '<section class="panel">' + head('Échéances', '<button type="button" data-plan="">Ajouter une échéance</button>') +
    (expected.length || manual.length || fixedDates.length ? '<div class="deadlines-scroll"><table class="table"><thead><tr><th>Origine</th><th>Date</th><th>Montant</th></tr></thead><tbody>' +
      [...expected, ...manual, ...fixedDates].sort((a,b)=>a.date.localeCompare(b.date)).map(item=>item.html).join('') + '</tbody></table></div>' : '<p class="muted">Aucune échéance renseignée.</p>') + '</section>';
  drawChart(points);
}
function drawChart(points) {
  if (!points.length) return;
  const canvas = $('#treasury-chart');
  const wrapper = canvas.parentElement;
  const width = Math.max(wrapper.clientWidth, 126 + points.length * 6);
  const height = 245;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.style.width = width + 'px';
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext('2d');
  if (!context) return;
  const minimum = Math.min(...points.map(point => point.cents));
  const maximum = Math.max(...points.map(point => point.cents));
  const span = Math.max(100, maximum - minimum);
  const left = 70;
  const top = 18;
  const bottom = height - 33;
  const x = index => left + index / Math.max(1, points.length - 1) * (width - left - 44);
  const y = cents => bottom - (cents - minimum) / span * (bottom - top);
  const slider = $('#chart-cursor');
  const paint = () => {
    context.setTransform(ratio,0,0,ratio,0,0);
    context.clearRect(0,0,width,height);
    context.font = '12px system-ui';
    for (let i = 0; i <= 4; i++) {
      const value = minimum + span / 4 * i;
      const py = y(value);
      context.strokeStyle = '#dce1d7';
      context.beginPath(); context.moveTo(left,py); context.lineTo(width - 20,py); context.stroke();
      context.fillStyle = '#52635b';
      context.fillText(Math.round(value / 100).toLocaleString('fr-FR') + ' €', 4, py + 4);
    }
    for (const forecast of [false,true]) {
      context.strokeStyle = forecast ? '#a45b25' : '#205a47';
      context.lineWidth = 2.5;
      context.setLineDash(forecast ? [5,4] : []);
      context.beginPath();
      let started = false;
      points.forEach((point,index) => {
        if (point.forecast !== forecast) return;
        if (started) context.lineTo(x(index),y(point.cents));
        else { context.moveTo(x(index),y(point.cents)); started = true; }
      });
      context.stroke();
    }
    context.setLineDash([]);
    context.fillStyle = '#52635b';
    points.forEach((point, index) => {
      if (index && index % 20) return;
      context.fillText(point.date.slice(8) + '/' + point.date.slice(5,7), x(index) - 12, height - 8);
    });
    const index = Number(slider.value);
    const point = points[index];
    context.fillStyle = point.forecast ? '#a45b25' : '#205a47';
    context.beginPath(); context.arc(x(index),y(point.cents),5,0,Math.PI*2); context.fill();
    $('#chart-readout').textContent = dateLabel(point.date) + ' · ' + euros(point.cents) +
      (point.forecast ? ' · prévu' : point.estimated ? ' · estimé' : point.available ? ' · disponible' : ' · clôture');
  };
  const reveal = () => { wrapper.scrollLeft = Math.max(0, x(Number(slider.value)) - wrapper.clientWidth * .72); };
  slider.addEventListener('input', () => { paint(); reveal(); });
  canvas.addEventListener('click', event => {
    const offset = event.clientX - canvas.getBoundingClientRect().left;
    slider.value = Math.max(0, Math.min(points.length - 1, Math.round((offset - left) / (width - left - 44) * (points.length - 1))));
    paint();
  });
  paint();
  reveal();
}

function render() {
  for (const tab of document.querySelectorAll('[data-view]')) {
    tab.setAttribute('aria-pressed', String(tab.dataset.view === filters.view));
  }
  if (filters.view === 'treasury') return treasuryView();
  if (filters.view === 'fixed') { $('#content').innerHTML = fixedView(); return; }
  if (filters.view === 'personal') { $('#content').innerHTML = personalView(); return; }
  if (filters.view === 'history') { $('#content').innerHTML = historicalView(); return; }
  if (filters.view === 'monthly') { $('#content').innerHTML = monthlyView(); return; }
  $('#content').innerHTML = reviewView();
}

function cashMovements() {
  const historical = rows.filter(row => row.account === 'CASH');
  return [...historical, ...manualRows.filter(entry => entry.cash && !entry.linked.length &&
    !historical.some(row => row.id === 'cash-' + entry.id)).map(entry => ({
      ...entry, account:'CASH', kind:entry.cents >= 0 ? 'income' : 'personal'
    }))];
}
function balanceAt(account, day) {
  const base = bankBaseline.daily.at(-1);
  const observed = {...book.observations};
  if (account === 'CASH') return estimateBalance(account, day, observed, cashMovements());
  const index = {LBP:1, REV:2}[account];
  const historic = bankBaseline.daily.find(row => row[0] === day);
  if (historic) return {cents:historic[index], estimated:true};
  if (!base || day < base[0]) return null;
  const savings = estimateBalance('REV-E', day, savingsObservations(base), rows);
  const id = account === 'REV' ? 'REV-C' : account;
  const feed = feeds.find(([name]) => name === id)?.[1]?.balance;
  const regular = {account:id, date:base[0], cents:account === 'REV' ? bankBaseline.balances?.revolutCurrent : base[index]};
  if (Number.isSafeInteger(feed?.cents)) observed.live = {...feed, account:id, estimated:feed.type === 'XPCD'};
  if (Number.isSafeInteger(regular.cents)) observed.anchor = regular;
  const point = estimateBalance(id, day, observed, rows);
  if (!point || (account === 'REV' && !savings)) return null;
  return {cents:point.cents + (account === 'REV' ? savings.cents : 0), estimated:point.estimated || !!savings?.estimated};
}
function savingsObservations(base) {
  const cents = bankBaseline.balances?.revolutSavings;
  return {...(Number.isSafeInteger(cents) ? {baseline:{account:'REV-E', date:base[0], cents, estimated:true}} : {}),
    ...book.observations};
}
function balanceCard(title, point, account) {
  return '<article><small>' + title + '</small><strong>' + (point ? euros(point.cents) : '—') + '</strong><small>' +
    (point ? (point.estimated ? 'Estimé · base du ' : 'Relevé le ') + dateLabel(point.anchor) : 'Solde de départ à renseigner') +
    '</small><button type="button" data-observe="' + account + '">Relever le solde</button></article>';
}
function claimView() {
  const claim = book.assets?.corentin;
  if (!claim) return '';
  const current = Math.round(claim.remainingUsd / claim.rate * 100);
  const original = Math.round(claim.originalUsd / claim.rate * 100);
  const bridge = current - original + sum(claim.payments);
  let balance = original;
  const line = (label, movement, value) => '<tr><td>' + escape(label) + '</td><td>' +
    (movement == null ? '—' : euros(movement)) + '</td><td>' + euros(value) + '</td></tr>';
  const entries = claim.payments.map(row => {
    balance -= row.cents;
    return line(dateLabel(row.date), -row.cents, balance);
  }).join('');
  return '<section class="panel">' + head('Créance Corentin') + '<p><strong>' + euros(current) +
    '</strong> · solde déclaré de ' + escape(claim.remainingUsd.toLocaleString('fr-FR')) +
    ' USD · hors trésorerie</p><p class="muted">Taux BCE du ' + dateLabel(claim.rateDate) +
    ' · 1 € = ' + claim.rate.toLocaleString('fr-FR') + ' USD</p><table class="table"><thead><tr><th>Étape</th><th>Mouvement</th><th>Créance</th></tr></thead><tbody>' +
    line('Solde initial valorisé', null, original) + entries +
    line('Ajustement au solde USD déclaré', bridge, current) + '</tbody></table></section>';
}
function historicalView() {
  const items = filtered(rows).filter(row => row.account !== 'CASH').map(row => {
    const linked = manualRows.filter(entry => entry.linked.includes(row) ||
      payrollMatch(row, entry));
    return { date:row.date, row, linked };
  });
  const manualOnly = manualRows.filter(entry => !entry.linked.some(row => row.account !== 'CASH') &&
    !rows.some(row => payrollMatch(row, entry)) &&
    entry.date.startsWith(filters.month) && (!filters.account || (entry.cash ? 'CASH' : entry.account) === filters.account) &&
    (!filters.query || normalize(entry.reason).includes(normalize(filters.query))));
  items.push(...manualOnly.map(entry => ({date:entry.date, linked:[entry], cash:entry.cash})));
  for (const row of filtered(rows).filter(row => row.account === 'CASH' && !manualRows.some(entry =>
    entry.linked.includes(row) || row.id === 'cash-' + entry.id))) items.push({date:row.date, linked:[row], cash:true});
  items.sort((a,b) => b.date.localeCompare(a.date));
  return '<section class="panel">' + head('Historique') + listFilters() +
    '<table class="ledger"><thead><tr><th>Date</th><th>Banque</th><th>Manuelle</th></tr></thead><tbody>' +
    items.map(({date,row,linked,cash}) => {
      const status = row ? (linked.length ? (row.annotation.allocation && row.annotation.allocation < Math.abs(row.cents) ? 'Rapprochée en partie' : 'Rapprochée') : row.provisional ? 'À rapprocher' : 'Banque seule') : cash ? 'Espèces' : 'Manuelle seule';
      return '<tr><td>' + escape(dateLabel(date)) + '<small>' + status + '</small></td><td>' +
        (row ? '<button data-row="' + escape(row.id) + '">' + escape(row.label) + '</button><small>' +
          escape(accountNames[row.account] || row.account) + ' · ' + euros(row.cents) + '</small>' : '—') + '</td><td>' +
        (linked.map(entry => '<div>' + escape(entry.reason) + '<small>' + euros(entry.cents) +
          (entry.date !== date ? ' · ' + dateLabel(entry.date) : '') + '</small></div>').join('') || '—') + '</td></tr>';
    }).join('') + '</tbody></table>' + (!items.length ? '<p>Aucune opération sur cette période.</p>' : '') + '</section>';
}
function payrollMatch(row, entry) {
  const employer = normalize(entry.employer || entry.reason);
  return !!row.annotation.payroll && entry.type === 'income' &&
    row.annotation.payroll === employer + ':' + entry.date.slice(0,7);
}
function adjacentMonth(month, offset) {
  const date = new Date(month + '-01T12:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0,7);
}
function monthlyView() {
  const month = filters.month;
  const openingDay = nextDay(month + '-01', -1);
  const monthEnd = nextDay(adjacentMonth(month, 1) + '-01', -1);
  const closingDay = monthEnd < today ? monthEnd : today;
  const accounts = ['LBP','REV','CASH'];
  const start = accounts.map(account => balanceAt(account, openingDay));
  const end = accounts.map(account => balanceAt(account, closingDay));
  const total = points => points.every(Boolean) ? sum(points) : null;
  const opening = total(start);
  const closing = total(end);
  const monthRows = [...rows.filter(row => row.account !== 'CASH'), ...cashMovements()]
    .filter(row => row.date.startsWith(month) && row.date <= closingDay && !row.provisional);
  const parts = ['income','personal','fixed','exception','transfer','third','review'];
  const net = tag => sum(monthRows.filter(row => (kinds[row.kind] ? row.kind : 'review') === tag));
  const expected = opening == null ? null : opening + sum(parts, net);
  const money = cents => cents == null ? '—' : euros(cents);
  const line = (name, cents, strong = false) => '<tr><td>' + name + '</td><td>' +
    (strong ? '<strong>' : '') + money(cents) + (strong ? '</strong>' : '') + '</td></tr>';
  const labels = {...kinds, income:'Revenus encaissés', personal:'Dépenses discrétionnaires', fixed:'Dépenses fixes',
    exception:'Exceptionnels nets', transfer:'Δ Transferts', third:'Δ Pour compte de tiers', review:'Écritures à classer'};
  return '<section class="panel">' + head('Bilan mensuel') + '<div class="month-nav"><button data-month-step="-1" aria-label="Mois précédent">←</button><strong>' +
    new Date(month + '-01T12:00:00').toLocaleDateString('fr-FR',{month:'long',year:'numeric'}) +
    '</strong><button data-month-step="1" aria-label="Mois suivant"' + (month >= today.slice(0,7) ? ' disabled' : '') + '>→</button></div>' +
    '<p class="muted">LBP, Revolut courant et épargne, espèces · ' +
    (closingDay < monthEnd ? 'mois en cours · ' : '') +
    (start.some(p => !p || p.estimated) || end.some(p => !p || p.estimated) ? 'contrôle provisoire' : 'soldes relevés') +
    '</p><table class="table"><tbody>' + line('Trésorerie d’ouverture',opening,true) +
    parts.map(tag => line(labels[tag], net(tag), ['transfer','third','review'].includes(tag) && net(tag) !== 0)).join('') +
    line('Clôture expliquée',expected,true) + line('Clôture d’après les soldes',closing,true) +
    line('Écart inexpliqué',closing == null || expected == null ? null : closing - expected,true) + '</tbody></table>' +
    (!start.every(Boolean) || !end.every(Boolean) ? '<p class="muted">Solde manquant à l’ouverture ou à la clôture pour ' +
      accounts.filter((_,i) => !start[i] || !end[i]).map(id => escape(id === 'REV' ? 'Revolut' : accountNames[id])).join(', ') + '.</p>' : '') +
    '</section>';
}
function openObservation(account) {
  const dialog = $('#detail');
  $('#detail-content').innerHTML = detailHeader(accountNames[account]) +
    '<form class="edit"><label>Date du solde<input type="date" name="date" max="' + today + '" value="' + today +
    '" required></label><label>Solde de fin de journée (€)<input name="amount" inputmode="decimal" required></label><output role="status"></output><button type="submit" class="primary">Enregistrer le relevé</button></form>';
  const form = dialog.querySelector('.edit');
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const date = form.elements.date.value;
    const cents = asMoney(form.elements.amount.value);
    const id = account + ':' + date;
    if (!Number.isSafeInteger(cents)) { form.querySelector('output').textContent = 'Saisis un montant en euros.'; return; }
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      await saveChange('observations',id,{account,date,cents},book.observations?.[id]);
      dialog.close(); refresh();
    } catch (error) { form.querySelector('output').textContent = error.message; }
    finally { button.disabled = false; }
  });
  dialog.showModal();
}

function reviewView() {
  const available = {...codexSuggestions,...suggestions};
  return '<section class="panel">' + head('À vérifier') + '<div class="review-actions"><button type="button" data-codex>' +
    'Proposer avec Codex</button></div><p class="muted">Les règles proposent en premier. Tu valides chaque ligne.</p>' +
    '<table class="ledger"><thead><tr><th>Date</th><th>Opération</th><th>Proposition</th></tr></thead><tbody>' +
    review.map(row => {
      const pick = available[row.id];
      return '<tr><td>' + escape(dateLabel(row.date)) + '</td><td><button data-row="' + escape(row.id) + '">' +
        escape(row.label) + '</button><small>' + euros(row.cents) + '</small></td><td>' +
        (pick ? escape(kinds[pick.kind] + (pick.category ? ' · ' + pick.category : '')) + '<small>' +
          escape(pick.label + ' · ' + pick.basis) + '</small><button type="button" data-validate="' +
          escape(row.id) + '">Valider</button>' : (row.status === 'BOOK' ? 'À examiner' : 'En attente de la banque')) + '</td></tr>';
    }).join('') + '</tbody></table>' + (!review.length ? '<p>Tout est à jour.</p>' : '') + '</section>';
}
async function validateSuggestion(button) {
  const id = button.dataset.validate;
  const pick = suggestions[id] || codexSuggestions[id];
  const row = review.find(item => item.id === id);
  if (!pick || !row || row.status !== 'BOOK') return;
  const {basis, ...decision} = pick;
  if (decision.manualId && manualRows.some(entry => entry.id === decision.manualId && entry.linked.length)) {
    setStatus('Cette saisie Thunes a déjà été rapprochée. Ouvre la ligne pour la modifier.');
    return;
  }
  const original = book.entries?.[id];
  button.disabled = true;
  try {
    await saveChange('entries',id,{...original,...decision},original);
    delete codexSuggestions[id];
    refresh();
  } catch (error) { setStatus(error.message); }
  finally { button.disabled = false; }
}
async function askCodex(button) {
  const candidates = review.filter(row => row.status === 'BOOK' && !row.overlap && !suggestions[row.id]);
  if (!candidates.length) { setStatus('Les autres lignes ont déjà une proposition ou demandent une vérification bancaire.'); return; }
  if (preview) { setStatus('L’appel à Codex est disponible avec le dépôt privé connecté.'); return; }
  button.disabled = true;
  const id = crypto.randomUUID();
  const manualCandidates = candidates.map(row => manualRows.filter(entry => !entry.cash && !entry.linked.length &&
    entry.cents === row.cents && (!entry.account || entry.account === row.account) &&
    Math.abs(Date.parse(entry.date) - Date.parse(row.date)) <= 7 * 86400000).slice(0,8));
  const redact = text => String(text || '').replace(/[A-Z]{2}\d{2}[A-Z0-9 ]{12,30}/gi,'')
    .replace(/\d{6,}/g,'').slice(0,100);
  const payload = candidates.map((row,index) => ({ index, date:row.date, cents:row.cents, label:redact(row.label),
    raw:redact(row.reason), manual:manualCandidates[index].map((entry,match) =>
      ({match,date:entry.date,label:redact(entry.reason)})) }));
  setStatus('Codex prépare les propositions…');
  try {
    const response = await api('/actions/workflows/compta-codex.yml/dispatches',{
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({ref:'main',inputs:{id,items:JSON.stringify(payload)}})
    });
    if (!response.ok) throw new Error('Impossible de lancer Codex dans GitHub Actions (' + response.status + ').');
    const run = await response.json().catch(() => null);
    for (let attempt = 0; attempt < 60; attempt++) {
      await new Promise(resolve => setTimeout(resolve,3000));
      const result = await file('compta-codex-' + id + '.json',true);
      if (result) {
        const picks = {};
        for (const proposal of result.value.proposals || []) {
          const row = candidates[proposal.index];
          if (!row || !['personal','fixed','income','exception'].includes(proposal.kind) ||
            typeof proposal.label !== 'string' || typeof proposal.basis !== 'string' ||
            (proposal.category && !categories.includes(proposal.category))) continue;
          const manual = manualCandidates[proposal.index]?.[proposal.manual];
          picks[row.id] = { ...(manual ? {manualId:manual.id, allocation:Math.abs(row.cents)} : {}), kind:proposal.kind,category:proposal.category || '',label:proposal.label.slice(0,30),
            basis:'Codex · ' + proposal.basis.slice(0,160)};
        }
        const conflicts = new Map();
        for (const pick of Object.values(picks)) if (pick.manualId) conflicts.set(pick.manualId,(conflicts.get(pick.manualId) || 0) + 1);
        for (const pick of Object.values(picks)) if (conflicts.get(pick.manualId) > 1) {
          delete pick.manualId;
          delete pick.allocation;
        }
        codexSuggestions = {...codexSuggestions,...picks};
        setStatus(Object.keys(picks).length + ' proposition(s) à valider.');
        render();
        return;
      }
      if (run?.workflow_run_id && attempt % 4 === 0) {
        const request = await api('/actions/runs/' + run.workflow_run_id);
        if (request.ok) {
          const state = await request.json();
          if (state.status === 'completed' && state.conclusion !== 'success') {
            throw new Error('La revue Codex a échoué. Vérifie le secret OPENAI_API_KEY et le détail du lancement dans GitHub Actions.');
          }
        }
      }
    }
    setStatus('La revue Codex est encore en cours. Consulte son exécution dans GitHub Actions.');
  } catch (error) { setStatus(error.message); }
  finally { button.disabled = false; }
}

function detailHeader(title) {
  return '<header class="dialog-head"><h2>' + escape(title) +
    '</h2><form method="dialog"><button aria-label="Fermer">Fermer</button></form></header>';
}
const asMoney = value => {
  const cleaned = value.trim().replace(',', '.');
  return /^-?\d+(?:\.\d{1,2})?$/.test(cleaned) ? Math.round(Number(cleaned) * 100) : NaN;
};
function openBudget(name) {
  const item = bankBaseline.fixed.find(row => row.name === name);
  if (!item) return;
  const previous = book.budgets?.[name];
  const dialog = $('#detail');
  $('#detail-content').innerHTML = detailHeader(name) + '<form class="edit"><label>Budget mensuel en euros' +
    '<input name="amount" required inputmode="decimal" value="' + ((previous?.cents ?? item.cents) / 100) +
    '"></label><label>Jour du débit mensuel, si régulier<input name="day" type="number" min="1" max="31" value="' +
    (previous?.day || '') + '"></label><label>Montant réel de l’échéance en euros<input name="debit" inputmode="decimal" value="' +
    ((previous?.debit ?? item.debit ?? previous?.cents ?? item.cents) / 100) +
    '"></label><output role="status"></output><button type="submit" class="primary">Enregistrer</button></form>';
  const form = dialog.querySelector('.edit');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const values = new FormData(form);
    const cents = asMoney(values.get('amount'));
    const day = Number(values.get('day')) || null;
    const debit = asMoney(values.get('debit'));
    if (day && (!Number.isSafeInteger(day) || day < 1 || day > 31 || !Number.isSafeInteger(debit) || debit <= 0)) {
      form.querySelector('output').textContent = 'Renseigne un jour de 1 à 31 et un débit positif.';
      return;
    }
    if (!Number.isSafeInteger(cents) || cents < 0) {
      form.querySelector('output').textContent = 'Saisis un montant positif ou nul.';
      return;
    }
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      await saveChange('budgets', name, {cents, day, debit: Number.isSafeInteger(debit) ? debit : null}, previous);
      dialog.close(); refresh();
    } catch (error) {
      form.querySelector('output').textContent = error.message;
      button.disabled = false;
    }
  });
  dialog.showModal();
}
function openPlan(id) {
  const original = book.plans?.[id];
  const formId = id || crypto.randomUUID();
  const dialog = $('#detail');
  $('#detail-content').innerHTML = detailHeader(original ? 'Modifier l’échéance' : 'Nouvelle échéance') +
    '<form class="edit"><label>Libellé<input name="label" required maxlength="80" value="' + escape(original?.label) +
    '"></label><label>Date<input name="date" type="date" required min="' + nextDay(today,1) + '" value="' + escape(original?.date) +
    '"></label><label>Montant signé en euros<input name="amount" required inputmode="decimal" value="' + (original ? original.cents / 100 : '') +
    '"></label><output role="status"></output><button class="primary" type="submit">Enregistrer</button>' +
    (original ? '<button type="button" data-remove-plan>Supprimer l’échéance</button>' : '') + '</form>';
  const form = dialog.querySelector('.edit');
  const save = async update => {
    for (const button of form.querySelectorAll('button')) button.disabled = true;
    try {
      await saveChange('plans', formId, update, original);
      dialog.close(); refresh();
    } catch (error) {
      form.querySelector('output').textContent = error.message;
      for (const button of form.querySelectorAll('button')) button.disabled = false;
    }
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    const values = new FormData(form);
    const cents = asMoney(values.get('amount'));
    if (!Number.isSafeInteger(cents) || !cents) {
      form.querySelector('output').textContent = 'Saisis un montant non nul avec au maximum deux décimales.';
      return;
    }
    save({label:values.get('label').trim(),date:values.get('date'),cents});
  });
  form.querySelector('[data-remove-plan]')?.addEventListener('click', () => save(null));
  dialog.showModal();
}
function openGroup(row) {
  const prior = row.groupId ? book.groups[row.groupId] : undefined;
  const id = row.groupId || row.id;
  const selected = new Set(prior?.ids || [row.id]);
  const candidates = rows.filter(item => item.id !== row.id && (!item.groupId || item.groupId === id) &&
    item.status !== 'PDNG');
  const dialog = $('#detail');
  $('#detail-content').innerHTML = detailHeader('Lier des mouvements') +
    '<form class="edit"><label>Nature<select name="kind">' +
    option('transfer','Transfert',prior?.kind) + option('third','Pour compte de tiers',prior?.kind) +
    '</select></label><label>Libellé du groupe<input name="label" maxlength="30" value="' + escape(prior?.label || '') +
    '"></label><label>Chercher dans l’historique<input type="search" name="query"></label>' +
    '<div data-group-lines></div><output role="status"></output><button type="submit" class="primary">Enregistrer le groupe</button>' +
    (prior ? '<button type="button" data-ungroup>Délier les mouvements</button>' : '') + '</form>';
  const form = dialog.querySelector('.edit');
  const output = form.querySelector('output');
  const list = form.querySelector('[data-group-lines]');
  const draw = () => {
    const query = normalize(form.elements.query.value);
    const matches = candidates.filter(item => !selected.has(item.id) && normalize(
      [item.date,item.label,item.reason,accountNames[item.account],euros(item.cents)].join(' ')).includes(query)).slice(0,30);
    list.innerHTML = [...candidates.filter(item => selected.has(item.id)), ...matches].map(item =>
      '<label><span><input type="checkbox" value="' + escape(item.id) + '"' +
      (selected.has(item.id) ? ' checked' : '') + '> ' + escape(dateLabel(item.date) + ' · ' + item.label +
      ' · ' + (accountNames[item.account] || item.account) + ' · ' + euros(item.cents)) + '</span></label>').join('');
    output.textContent = 'Reliquat du groupe ' + euros(sum(rows.filter(item => selected.has(item.id))));
  };
  form.elements.query.addEventListener('input',draw);
  list.addEventListener('change',event => {
    if (event.target.checked) selected.add(event.target.value);
    else selected.delete(event.target.value);
    draw();
  });
  const save = async value => {
    const buttons = [...form.querySelectorAll('button')];
    buttons.forEach(button => { button.disabled = true; });
    try { await saveChange('groups',id,value,prior); dialog.close(); refresh(); }
    catch (error) { output.textContent = error.message; }
    finally { buttons.forEach(button => { button.disabled = false; }); }
  };
  form.addEventListener('submit',event => {
    event.preventDefault();
    if (selected.size < 2) { output.textContent = 'Sélectionne au moins un mouvement à lier.'; return; }
    save({kind:form.elements.kind.value,label:form.elements.label.value.trim(),ids:[...selected]});
  });
  form.querySelector('[data-ungroup]')?.addEventListener('click',() => save(null));
  draw();
  if (!dialog.open) dialog.showModal();
}

function openRow(row) {
  const original = book.entries?.[row.id];
  const annotation = original || {};
  const historyOptions = (row.candidates || []).map(candidate =>
    option(candidate.id, dateLabel(candidate.date) + ' · ' + (candidate.note || candidate.reason), annotation.historyId)).join('');
  const affordable = thunes.filter(entry => typeof entry.id === 'string').sort((a,b) => b.date.localeCompare(a.date));
  const confirmedManually = row.confirmed?.manualId ? thunes.find(entry => entry.id === row.confirmed.manualId) : null;
  const priorMatch = row.confirmed ? '<p><strong>Rapprochement confirmé</strong><br>' +
    (confirmedManually ? escape(confirmedManually.reason) + ' · ' + euros(Math.round(confirmedManually.amount * 100)) + ' déclaré<br>' : '') +
    escape(row.confirmed.note) + '</p>' : '';
  const manualOptions = affordable.map(entry =>
    option(entry.id, dateLabel(entry.date) + ' · ' + entry.reason + ' · ' + euros(Math.round(entry.amount * 100)), annotation.manualId)).join('');
  const payOptions = row.cents > 0 ? payroll.map(group =>
    option(group.id, group.employer + ' · ' + group.month + ' · ' + euros(group.cents) + ' prévus', annotation.payroll)).join('') : '';
  const dialog = $('#detail');
  $('#detail-content').innerHTML = detailHeader(row.label) + '<p>' + amount(row.cents) + ' · ' + escape(dateLabel(row.date)) +
    ' · ' + escape(accountNames[row.account] || row.account) + '</p>' +
    (row.status !== 'PDNG' ? '<button type="button" data-open-group>' + (row.groupId ? 'Voir le groupe' : 'Lier à un mouvement') +
      '</button>' : '') + priorMatch + '<details class="raw-label"><summary>Libellé bancaire</summary><p>' + escape(row.reason) + '</p></details>' +
    '<form class="edit"><label>Libellé court<input name="label" maxlength="30" value="' + escape(annotation.label || row.label) +
    '"></label><label>Nature<select name="kind">' + Object.entries(kinds).map(([key,name]) => option(key,name,row.kind)).join('') +
    '</select></label><label>Catégorie<select name="category">' + option('', 'Sans catégorie', row.category) +
    [...new Set([...categories, row.category].filter(Boolean))].map(category => option(category,category,row.category)).join('') +
    '</select></label><label>Commentaire<textarea name="comment" maxlength="250">' + escape(row.comment) + '</textarea></label>' +
    (historyOptions && row.status === 'BOOK' ? '<label>Écriture historique<select name="historyId">' +
      option('', 'Choisir une écriture', annotation.historyId) + historyOptions + '</select></label>' : '') +
    (row.overlap && row.status === 'BOOK' ? '<label><span><input type="checkbox" name="keep"' +
      (annotation.keep ? ' checked' : '') + '> Garder comme opération distincte</span></label>' : '') +
    (manualOptions && row.status !== 'PDNG' ? '<label>Lier à une saisie Thunes<select name="manualId">' +
      option('', 'Aucune', annotation.manualId) + manualOptions +
      '</select></label><label>Montant affecté, si partiel<input name="allocation" inputmode="decimal" value="' +
      (annotation.allocation ? annotation.allocation / 100 : '') + '"></label>' : '') +
    (payOptions && row.status !== 'PDNG' ? '<label>Solder une paie prévue<select name="payroll">' +
      option('', 'Aucune', annotation.payroll) + payOptions + '</select></label>' : '') +
    '<output role="status"></output><button type="submit" class="primary">Enregistrer</button></form>';
  dialog.querySelector('[data-open-group]')?.addEventListener('click',() => openGroup(row));
  const form = dialog.querySelector('.edit');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const values = new FormData(form);
    const next = { ...annotation };
    for (const [name,value] of values) next[name] = typeof value === 'string' ? value.trim() : value;
    if (values.has('allocation')) {
      const allocation = values.get('allocation').trim();
      const allocated = allocation ? asMoney(allocation) : Math.abs(row.cents);
      if (next.manualId && (!Number.isSafeInteger(allocated) || allocated <= 0 || allocated > Math.abs(row.cents))) {
        form.querySelector('output').textContent = 'Le montant affecté doit être compris dans le débit ou le crédit de cette ligne.';
        return;
      }
      next.allocation = next.manualId ? allocated : null;
    }
    if (form.elements.keep) next.keep = values.has('keep') && !next.historyId;
    if (next.manualId && next.payroll) {
      form.querySelector('output').textContent = 'Choisis une saisie Thunes ou une paie complète.';
      return;
    }
    const save = form.querySelector('button[type=submit]');
    save.disabled = true;
    try {
      await saveChange('entries', row.id, next, original);
      dialog.close(); refresh();
    } catch (error) {
      form.querySelector('output').textContent = error.message;
      save.disabled = false;
    }
  });
  dialog.showModal();
}
async function synchronize() {
  const button = $('#sync');
  button.disabled = true;
  setStatus('Synchronisation bancaire en cours…');
  syncStatus = '';
  try {
    const before = new Map(feeds.map(([account,,sha]) => [account,sha]));
    const begin = await api('/actions/workflows/revolut.yml/dispatches', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main' })
    });
    if ([401,403,404].includes(begin.status)) throw new Error('Le jeton GitHub doit avoir Actions en écriture sur rivoli-data.');
    if (!begin.ok) throw new Error('GitHub a refusé la synchronisation (' + begin.status + ').');
    const run = begin.status === 200 ? await begin.json().catch(() => null) : null;
    const runId = run?.workflow_run_id || run?.id;
    for (let attempt = 0; attempt < 30; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 3000));
      const latest = await readFeeds();
      const names = latest.filter(([account,,sha]) => sha && before.get(account) !== sha)
        .map(([account]) => accountNames[account]);
      if (names.length === latest.length || (attempt === 29 && names.length)) {
        const skipped = latest.map(([account]) => accountNames[account]).filter(name => !names.includes(name));
        feeds = latest;
        refresh();
        syncStatus = 'Actualisé · ' + names.join(', ') +
          (skipped.length ? '. Aucune nouvelle lecture pour ' + skipped.join(', ') + '.' : '.');
        setStatus(syncStatus);
        return;
      }
      if (runId) {
        const response = await api('/actions/runs/' + runId);
        if (response.ok) {
          const status = await response.json();
          if (status.status === 'completed' && status.conclusion !== 'success') throw new Error('La lecture a échoué dans GitHub Actions.');
        }
      }
    }
    setStatus('La synchronisation est toujours en attente. Recharge la page dans un instant.');
  } catch (error) {
    setStatus(error.message);
  } finally { button.disabled = false; }
}
$('.tabs').addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (!button) return;
  filters.view = button.dataset.view;
  filters.query = '';
  filters.account = '';
  filters.category = '';
  render();
});
$('#content').addEventListener('change', event => {
  if (!event.target.dataset.filter) return;
  const previous = event.target.dataset.filter;
  const keepOpen = event.target.closest('details')?.open;
  filters[previous] = event.target.value || (previous === 'month' ? today.slice(0,7) : '');
  render();
  const next = $('#content').querySelector('[data-filter="' + previous + '"]');
  if (keepOpen && next?.closest('details')) next.closest('details').open = true;
  next?.focus({ preventScroll: true });
});
$('#content').addEventListener('keydown', event => {
  if (event.key === 'Enter' && event.target.dataset.filter === 'query') {
    event.preventDefault();
    event.target.dispatchEvent(new Event('change', {bubbles:true}));
  }
});
$('#content').addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target) return;
  if (Object.hasOwn(target.dataset, 'category')) {
    filters.category = filters.category === target.dataset.category ? '' : target.dataset.category;
    render();
    $('#content').querySelector('[data-results]')?.scrollIntoView({block:'start'});
  }
  if (target.dataset.monthStep) {
    filters.month = adjacentMonth(filters.month, Number(target.dataset.monthStep));
    render();
  }
  if (target.dataset.observe) openObservation(target.dataset.observe);
  if (target.dataset.validate) validateSuggestion(target);
  if (target.hasAttribute('data-codex')) askCodex(target);
  if (target.dataset.budget) openBudget(target.dataset.budget);
  if (Object.hasOwn(target.dataset, 'plan')) openPlan(target.dataset.plan);
  if (target.dataset.row) {
    const row = rows.find(item => item.id === target.dataset.row);
    if (row) openRow(row);
  }
});
$('#sync').addEventListener('click', synchronize);
async function start() {
  try {
    if (preview) {
      sample();
      $('#context').hidden = false;
      $('#context').textContent = 'Aperçu v1 · données fictives';
      $('#sync').hidden = true;
    } else {
      if (!privateToken()) {
        $('#connect').hidden = false;
        setStatus('Connecte cet appareil à ton dépôt privé pour afficher la comptabilité.');
        return;
      }
      setStatus('Chargement du compte et des opérations…');
      const [base, edits, data, bankFeeds] = await Promise.all([
        file('compta-baseline.json'), file('compta-edits.json', true), file('data.json'), readFeeds()
      ]);
      if (base.value.format !== 'rivoli-compta-baseline-v1') throw new Error('L’historique bancaire est illisible.');
      bankBaseline = base.value;
      book = edits?.value || book;
      thunes = data.value.moneyEntries || [];
      renderSituation(data.value);
      feeds = bankFeeds;
      $('#sync').disabled = false;
    }
    $('#workspace').hidden = false;
    setStatus('');
    refresh();
  } catch (error) {
    $('#connect').hidden = false;
    setStatus(error.message);
  }
}
start();

