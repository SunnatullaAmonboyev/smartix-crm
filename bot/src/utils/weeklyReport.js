function buildWeeklyReportMessage({ startDate, endDate, students, tests }) {
  const lines = [
    `📊 Haftalik hisobot (${startDate} — ${endDate})`,
    '',
    '📚 Davomat:',
  ];

  if (!students.length) {
    lines.push('Bu haftada faol guruh bo‘yicha davomat ma’lumoti yo‘q.');
  } else {
    for (const student of students) {
      lines.push(
        `• ${student.name} (${student.group}): keldi ${student.attended}, ` +
          `kelmadi ${student.absent}, sababli ${student.excused}`
      );
    }
  }

  lines.push('', '📝 Test natijalari:');
  if (!tests.length) {
    lines.push('Bu hafta topshirilgan test yo‘q.');
  } else {
    for (const result of tests) {
      const studentLabel = result.student ? `${result.student} — ` : '';
      lines.push(`• ${studentLabel}${result.title}: ${result.score}/${result.maxScore}`);
    }
  }

  return lines.join('\n');
}

module.exports = { buildWeeklyReportMessage };
