function normalizeAnswerKey(value) {
  const input = String(value || '').trim().toUpperCase();
  if (/^[A-D]+$/.test(input)) return input;

  const matches = [...input.matchAll(/(\d+)([A-D])/g)];
  if (!matches.length || matches.map((match) => match[0]).join('') !== input) return null;
  if (matches.some((match, index) => Number(match[1]) !== index + 1)) return null;
  return matches.map((match) => match[2]).join('');
}

function parseTestDuration(value) {
  const text = String(value || '').trim();
  if (!/^\d+$/.test(text)) return null;
  const minutes = Number(text);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 ? minutes : null;
}

module.exports = { normalizeAnswerKey, parseTestDuration };
