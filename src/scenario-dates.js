const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });

export function scenarioDates(now = new Date()) {
  const today = calendar.format(now);
  const previous = new Date(today + 'T00:00:00Z');
  previous.setUTCDate(previous.getUTCDate() - 1);
  return {
    clock: today + 'T12:00:00Z',
    cut: today + 'T14:00:00Z',
    massage: today + 'T13:30:00Z',
    past: previous.toISOString().slice(0, 10) + 'T14:00:00Z'
  };
}
