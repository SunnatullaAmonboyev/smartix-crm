function parseTashkentDateTime(value) {
  const raw = String(value || '').trim();
  const localMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(raw);

  if (localMatch) {
    const [, yearText, monthText, dayText, hourText, minuteText] = localMatch;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const hour = Number(hourText);
    const minute = Number(minuteText);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();

    if (
      year < 1000 || month < 1 || month > 12 || day < 1 || day > lastDay
      || hour > 23 || minute > 59
    ) {
      return null;
    }

    return new Date(Date.UTC(year, month - 1, day, hour - 5, minute)).toISOString();
  }

  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isTestAvailable(test, now = Date.now()) {
  const startsAt = new Date(test?.starts_at).getTime();
  const endsAt = new Date(test?.ends_at).getTime();
  return test?.status === 'active'
    && test.results_published !== true
    && Number.isFinite(startsAt)
    && Number.isFinite(endsAt)
    && startsAt <= now
    && now < endsAt;
}

module.exports = { parseTashkentDateTime, isTestAvailable };
