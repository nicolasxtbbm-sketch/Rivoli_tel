export const dayInMs = 86400000;
export const dateOf = timestamp => new Date(timestamp).toISOString().slice(0, 10);
export const nextDay = (day, offset) => dateOf(Date.parse(day) + offset * dayInMs);
export const sum = (rows, get = row => row.cents) => rows.reduce((total, row) => total + get(row), 0);
export const accountNames = { LBP: 'La Banque Postale', 'REV-C': 'Revolut courant', 'REV-E': 'Revolut épargne', CASH: 'Espèces' };
export const kinds = { personal: 'Discrétionnaire', fixed: 'Fixe', income: 'Revenu', transfer: 'Virement interne', third: 'Pour compte de tiers', exception: 'Exceptionnel', review: 'À classer' };
export const categories = ['Restaurants', 'Courses', 'Équipement', 'Loisirs', 'Transports', 'Cadeaux', 'Santé', 'Autres'];
export const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const normalizedLabels = row => [normalize(row.reason), normalize(row.note)].filter(label => label.length >= 5);
const close = (left, right) => Math.abs(Date.parse(left) - Date.parse(right)) <= 3 * dayInMs;

function sameLabel(left, right) {
  return normalizedLabels(left).some(a => normalizedLabels(right).some(b => a === b || a.includes(b) || b.includes(a)));
}

export function assemble(baseline, feeds, annotations) {
  const historical = baseline.movements.map(row => ({ ...row, source: 'Historique' }));
  const bank = new Map();
  for (const [account, feed] of feeds) {
    for (const row of feed?.movements || []) {
      const current = bank.get(row.id);
      if (current?.status === 'BOOK' && row.status !== 'BOOK') continue;
      bank.set(row.id, { ...row, account, source: 'Synchro bancaire', kind: 'review' });
    }
  }
  const bankRows = [...bank.values()];
  const matching = new Map();
  const claims = new Map();
  for (const row of bankRows) {
    if (row.status !== 'BOOK') continue;
    const matches = historical.filter(old => old.account === row.account && old.cents === row.cents && close(old.date, row.date));
    const choice = matches.filter(old => sameLabel(old, row));
    const accepted = choice.length === 1 ? choice[0] : null;
    if (accepted) claims.set(accepted.id, (claims.get(accepted.id) || 0) + 1);
    matching.set(row.id, { matches, accepted });
  }
  const carried = new Map();
  for (const [manualId, relation] of Object.entries(baseline.confirmed || {})) {
    for (const id of relation.ids) carried.set(id, { manualId, note: relation.note, complete: relation.complete });
  }
  const apply = row => {
    const annotation = annotations[row.id] || {};
    const label = annotation.label || row.note || row.reason || 'Opération bancaire';
    return { ...row, annotation, confirmed: carried.get(row.id), label: label.length > 30 ? label.slice(0, 29).trimEnd() + '…' : label,
      kind: annotation.kind || row.kind, category: annotation.category || row.category || '',
      comment: annotation.comment || row.note || '' };
  };
  const rows = historical.map(apply);
  const review = [];
  for (const bankRow of bankRows) {
    const row = apply(bankRow);
    const { matches = [], accepted = null } = matching.get(row.id) || {};
    if ((row.annotation.historyId && matches.some(match => match.id === row.annotation.historyId)) || (accepted && claims.get(accepted.id) === 1 && !row.annotation.keep)) continue;
    row.candidates = matches;
    row.overlap = row.date <= baseline.asOf || matches.length > 0;
    row.provisional = (row.status !== 'BOOK' || (row.overlap && !row.annotation.keep));
    rows.push(row);
    if (row.provisional || row.kind === 'review') review.push(row);
  }
  return { rows: rows.sort((a, b) => b.date.localeCompare(a.date)), review };
}

const day10 = date => {
  const next = new Date(Date.parse(date.slice(0, 7) + '-01'));
  next.setUTCMonth(next.getUTCMonth() + 1);
  next.setUTCDate(10);
  return dateOf(next);
};

export function expectedPay(entries, rows, after) {
  const alreadyLinked = new Set(rows.filter(row => row.annotation.manualId && !row.provisional)
    .map(row => row.annotation.manualId));
  for (const row of rows) if (row.confirmed?.complete) alreadyLinked.add(row.confirmed.manualId);
  const settled = new Set(rows.filter(row => row.annotation.payroll && !row.provisional)
    .map(row => row.annotation.payroll));
  const groups = new Map();
  for (const entry of entries) {
    if (entry.type !== 'income' || alreadyLinked.has(entry.id)) continue;
    const employer = entry.employer || entry.reason;
    const names = ['grand chemin', 'lenotre', 'fuga', 'ple'];
    if (!names.includes(normalize(employer))) continue;
    const month = entry.date.slice(0, 7);
    const id = normalize(employer) + ':' + month;
    if (settled.has(id)) continue;
    const date = entry.settlementDate || day10(entry.date);
    const cents = Math.round(Number(entry.amount) * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) continue;
    const group = groups.get(id) || { id, employer, date, month, cents: 0, entries: [] };
    group.date = group.date < date ? date : group.date;
    group.cents += cents;
    group.entries.push(entry.id);
    groups.set(id, group);
  }
  return [...groups.values()].map(group => ({...group, overdue: group.date <= after}));
}

export function treasurySeries(daily, observations, planned, after, scope) {
  const index = { total: 3, LBP: 1, REV: 2 }[scope];
  const points = daily.map(row => ({ date: row[0], cents: row[index], forecast: false }))
    .filter(row => Number.isSafeInteger(row.cents));
  const last = points.at(-1);
  if (!last) return [];
  const observed = observations.filter(row => row.cents != null);
  const current = scope === 'total' && observed.length === 2 &&
      observed.every(row => row.date >= last.date) && observed[0].date === observed[1].date
    ? { date: observed[0].date, cents: sum(observed), available: true, estimated: observed.some(row => row.estimated) }
    : (scope !== 'total' ? observed.find(row => row.scope === scope && row.date >= last.date) : null);
  if (current) points.push({ ...current, forecast: false });
  if (scope !== 'total' || !planned.length) return points;
  let running = points.at(-1).cents;
  const start = after > points.at(-1).date ? after : points.at(-1).date;
  const eligible = planned.filter(row => row.date > start);
  if (!eligible.length) return points;
  points.push({ date: start, cents: running, forecast: true });
  const grouped = new Map();
  for (const row of eligible) grouped.set(row.date, (grouped.get(row.date) || 0) + row.cents);
  const end = [...grouped.keys()].sort().at(-1);
  const horizon = Math.min(366, Math.round((Date.parse(end) - Date.parse(start)) / dayInMs));
  for (let offset = 1; offset <= horizon; offset++) {
    const date = nextDay(start, offset);
    running += grouped.get(date) || 0;
    points.push({ date, cents: running, forecast: true });
  }
  return points;
}
