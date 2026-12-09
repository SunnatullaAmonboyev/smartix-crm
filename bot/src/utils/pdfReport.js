const PDFDocument = require('pdfkit');

function cleanText(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/[\u2018\u2019\u02BB\u02BC`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

function formatTashkentDate(dateInput = new Date()) {
  const d = new Date(dateInput);
  const utc = d.getTime() + d.getTimezoneOffset() * 60000;
  const tashkent = new Date(utc + 5 * 3600000);
  const dd = String(tashkent.getDate()).padStart(2, '0');
  const mm = String(tashkent.getMonth() + 1).padStart(2, '0');
  const yyyy = tashkent.getFullYear();
  const hh = String(tashkent.getHours()).padStart(2, '0');
  const min = String(tashkent.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

function getProgressColor(pct) {
  if (pct >= 81) return '#10b981';
  if (pct >= 61) return '#3b82f6';
  if (pct >= 41) return '#f59e0b';
  return '#ef4444';
}

function truncate(str, maxLen = 28) {
  const s = cleanText(str);
  if (s.length <= maxLen) return s;
  return s.slice(0, maxLen - 2) + '..';
}

function generateTestReportPdf(test, rawSubmissions = []) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 36,
        bufferPages: true,
        info: {
          Title: cleanText(test.title || 'Olimpiada natijalari'),
          Author: 'SMARTIX CENTER',
        },
      });

      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageW = doc.page.width;
      const contentW = pageW - 72;
      const leftX = 36;

      const maxScore = Math.max(1, Number(test.question_count) || 20);
      const testCode = test.test_code || '---';

      const submissions = [...rawSubmissions].sort((a, b) => {
        const diff = (Number(b.correct_count) || 0) - (Number(a.correct_count) || 0);
        if (diff !== 0) return diff;
        const durA = a.duration_seconds ?? 999999;
        const durB = b.duration_seconds ?? 999999;
        if (durA !== durB) return durA - durB;
        return new Date(a.submitted_at || 0) - new Date(b.submitted_at || 0);
      });

      const totalCount = submissions.length;
      const scores = submissions.map((s) => Number(s.correct_count) || 0);
      const sumScores = scores.reduce((acc, v) => acc + v, 0);
      const avgScore = totalCount ? (sumScores / totalCount).toFixed(1) : '0.0';
      const avgPct = totalCount ? Math.round((sumScores / (totalCount * maxScore)) * 100) : 0;

      let medianScore = '0';
      if (totalCount > 0) {
        const sorted = [...scores].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        medianScore =
          sorted.length % 2 !== 0
            ? String(sorted[mid])
            : ((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1);
      }

      const topSub = submissions[0];
      const lowSub = submissions[submissions.length - 1];
      const topScore = topSub ? Number(topSub.correct_count) || 0 : 0;
      const topName = topSub ? truncate(topSub.student_name || "Noma'lum", 18) : '-';
      const lowScore = lowSub ? Number(lowSub.correct_count) || 0 : 0;
      const lowName = lowSub ? truncate(lowSub.student_name || "Noma'lum", 18) : '-';

      const pass60Count = submissions.filter(
        (s) => ((Number(s.correct_count) || 0) / maxScore) * 100 >= 60
      ).length;
      const pass60Pct = totalCount ? Math.round((pass60Count / totalCount) * 100) : 0;

      const perfectCount = submissions.filter(
        (s) => (Number(s.correct_count) || 0) >= maxScore
      ).length;
      const perfectPct = totalCount ? Math.round((perfectCount / totalCount) * 100) : 0;

      // 1. Yuqori banner
      const bannerH = 92;
      const grad = doc.linearGradient(0, 0, pageW, bannerH);
      grad.stop(0, '#1e1b4b').stop(1, '#4338ca');
      doc.rect(0, 0, pageW, bannerH).fill(grad);

      doc
        .fillColor('#c7d2fe')
        .font('Helvetica-Bold')
        .fontSize(9)
        .text('SMARTIX CENTER | RASMIY HISOBOT', leftX, 18, { lineBreak: false });

      doc
        .fillColor('#ffffff')
        .font('Helvetica-Bold')
        .fontSize(19)
        .text(truncate(test.title || 'OLIMPIADA NATIJALARI', 38), leftX, 34, {
          width: 375,
          lineBreak: false,
        });

      const reportDate = formatTashkentDate(new Date());
      doc
        .fillColor('#e0e7ff')
        .font('Helvetica')
        .fontSize(9.5)
        .text(`Hisobot sanasi: ${reportDate} (Toshkent)`, leftX, 62, { lineBreak: false });

      const codeBoxW = 92;
      const codeBoxX = pageW - 36 - codeBoxW;
      doc
        .roundedRect(codeBoxX, 18, codeBoxW, 56, 8)
        .fillColor('#312e81')
        .fill()
        .strokeColor('#818cf8')
        .lineWidth(1)
        .stroke();

      doc
        .fillColor('#c7d2fe')
        .font('Helvetica-Bold')
        .fontSize(8)
        .text('TEST KODI', codeBoxX, 27, { width: codeBoxW, align: 'center', lineBreak: false });

      doc
        .fillColor('#ffffff')
        .font('Helvetica-Bold')
        .fontSize(20)
        .text(`#${testCode}`, codeBoxX, 42, { width: codeBoxW, align: 'center', lineBreak: false });

      // 2. 8 ta KPI karta
      let y = bannerH + 16;
      const kpis = [
        { label: 'QATNASHUVCHILAR', val: `${totalCount} ta`, sub: 'Takrorlarsiz' },
        { label: 'JAMI BALL', val: `${maxScore} ball`, sub: 'Maksimal' },
        { label: "O'RTACHA BALL", val: `${avgScore}`, sub: `${avgPct}% natija` },
        { label: 'MEDIANA', val: `${medianScore}`, sub: 'Markaziy ball' },
        { label: 'ENG YUQORI BALL', val: `${topScore}/${maxScore}`, sub: topName },
        { label: 'ENG PAST BALL', val: `${lowScore}/${maxScore}`, sub: lowName },
        { label: '60% VA YUQORI', val: `${pass60Count} ta`, sub: `${pass60Pct}% qatnashchi` },
        { label: '100% NATIJA', val: `${perfectCount} ta`, sub: `${perfectPct}% qatnashchi` },
      ];

      const cardGap = 8;
      const cardW = (contentW - cardGap * 3) / 4;
      const cardH = 54;

      kpis.forEach((kpi, idx) => {
        const col = idx % 4;
        const row = Math.floor(idx / 4);
        const cx = leftX + col * (cardW + cardGap);
        const cy = y + row * (cardH + 8);

        doc
          .roundedRect(cx, cy, cardW, cardH, 6)
          .fillColor('#f8fafc')
          .fill()
          .strokeColor('#e2e8f0')
          .lineWidth(1)
          .stroke();

        doc
          .fillColor('#64748b')
          .font('Helvetica-Bold')
          .fontSize(7)
          .text(kpi.label, cx + 8, cy + 8, { width: cardW - 16, lineBreak: false });

        doc
          .fillColor('#0f172a')
          .font('Helvetica-Bold')
          .fontSize(14)
          .text(kpi.val, cx + 8, cy + 20, { width: cardW - 16, lineBreak: false });

        doc
          .fillColor('#475569')
          .font('Helvetica')
          .fontSize(7.5)
          .text(kpi.sub, cx + 8, cy + 39, { width: cardW - 16, lineBreak: false });
      });

      y += cardH * 2 + 22;

      // 3. Natijalar taqsimoti va Eng yaxshi uchtalik
      const boxH = 128;
      const leftBoxW = 285;
      const rightBoxW = contentW - leftBoxW - 12;
      const rightBoxX = leftX + leftBoxW + 12;

      doc
        .roundedRect(leftX, y, leftBoxW, boxH, 8)
        .fillColor('#ffffff')
        .fill()
        .strokeColor('#e2e8f0')
        .lineWidth(1)
        .stroke();

      doc
        .fillColor('#1e293b')
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .text('Natijalar taqsimoti', leftX + 12, y + 10, { lineBreak: false });

      const buckets = [
        { label: '81-100%', min: 81, max: 100, color: '#10b981' },
        { label: '61-80%', min: 61, max: 80.99, color: '#3b82f6' },
        { label: '41-60%', min: 41, max: 60.99, color: '#f59e0b' },
        { label: '21-40%', min: 21, max: 40.99, color: '#f97316' },
        { label: '0-20%', min: 0, max: 20.99, color: '#ef4444' },
      ];

      buckets.forEach((b, i) => {
        const count = submissions.filter((s) => {
          const pct = ((Number(s.correct_count) || 0) / maxScore) * 100;
          return pct >= b.min && pct <= b.max;
        }).length;
        const pctShare = totalCount ? Math.round((count / totalCount) * 100) : 0;
        const rowY = y + 32 + i * 18;

        doc
          .fillColor('#334155')
          .font('Helvetica-Bold')
          .fontSize(8)
          .text(b.label, leftX + 12, rowY + 2, { width: 46, lineBreak: false });

        const barX = leftX + 62;
        const barMaxW = 148;
        doc.roundedRect(barX, rowY + 2, barMaxW, 8, 4).fillColor('#f1f5f9').fill();

        const fillW = totalCount ? Math.max(pctShare > 0 ? 4 : 0, (pctShare / 100) * barMaxW) : 0;
        if (fillW > 0) {
          doc.roundedRect(barX, rowY + 2, fillW, 8, 4).fillColor(b.color).fill();
        }

        doc
          .fillColor('#475569')
          .font('Helvetica')
          .fontSize(8)
          .text(`${count} ta (${pctShare}%)`, barX + barMaxW + 8, rowY + 2, {
            width: 60,
            lineBreak: false,
          });
      });

      doc
        .roundedRect(rightBoxX, y, rightBoxW, boxH, 8)
        .fillColor('#ffffff')
        .fill()
        .strokeColor('#e2e8f0')
        .lineWidth(1)
        .stroke();

      doc
        .fillColor('#1e293b')
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .text('Eng yaxshi uchtalik', rightBoxX + 12, y + 10, { lineBreak: false });

      const medalColors = ['#eab308', '#94a3b8', '#d97706'];
      for (let i = 0; i < 3; i++) {
        const sub = submissions[i];
        const rowY = y + 34 + i * 28;
        doc.circle(rightBoxX + 20, rowY + 9, 9).fillColor(medalColors[i]).fill();
        doc
          .fillColor('#ffffff')
          .font('Helvetica-Bold')
          .fontSize(9)
          .text(String(i + 1), rightBoxX + 15, rowY + 5, {
            width: 10,
            align: 'center',
            lineBreak: false,
          });

        if (sub) {
          const sScore = Number(sub.correct_count) || 0;
          const sPct = Math.round((sScore / maxScore) * 100);
          doc
            .fillColor('#0f172a')
            .font('Helvetica-Bold')
            .fontSize(8.5)
            .text(truncate(sub.student_name || "Noma'lum", 22), rightBoxX + 35, rowY + 1, {
              width: rightBoxW - 45,
              lineBreak: false,
            });
          doc
            .fillColor('#4f46e5')
            .font('Helvetica')
            .fontSize(8)
            .text(`${sScore}/${maxScore} ball (${sPct}%)`, rightBoxX + 35, rowY + 12, {
              lineBreak: false,
            });
        } else {
          doc
            .fillColor('#94a3b8')
            .font('Helvetica')
            .fontSize(8.5)
            .text('-', rightBoxX + 35, rowY + 5, { lineBreak: false });
        }
      }

      y += boxH + 16;

      // 4. Barcha natijalar jadvali
      doc
        .fillColor('#1e293b')
        .font('Helvetica-Bold')
        .fontSize(11)
        .text('Barcha natijalar', leftX, y, { lineBreak: false });
      y += 16;

      const colTr = leftX;
      const colName = leftX + 42;
      const colScore = leftX + 305;
      const colPct = leftX + 390;

      function drawTableHeader(atY) {
        doc.roundedRect(leftX, atY, contentW, 22, 4).fillColor('#1e1b4b').fill();
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5);
        doc.text('T/r', colTr + 8, atY + 7, { lineBreak: false });
        doc.text('Ism familyasi', colName, atY + 7, { lineBreak: false });
        doc.text('Natijasi', colScore, atY + 7, { lineBreak: false });
        doc.text('Foizda', colPct, atY + 7, { lineBreak: false });
        return atY + 24;
      }

      y = drawTableHeader(y);

      if (submissions.length === 0) {
        doc
          .fillColor('#64748b')
          .font('Helvetica')
          .fontSize(9.5)
          .text("Hozircha javob yuborgan o'quvchilar yo'q.", leftX + 10, y + 12);
      } else {
        const rowH = 22;
        const maxBottomY = 775;

        submissions.forEach((sub, idx) => {
          if (y + rowH > maxBottomY) {
            doc.addPage();
            y = 36;
            y = drawTableHeader(y);
          }

          if (idx % 2 === 1) {
            doc.rect(leftX, y, contentW, rowH).fillColor('#f8fafc').fill();
          }
          doc
            .moveTo(leftX, y + rowH)
            .lineTo(leftX + contentW, y + rowH)
            .strokeColor('#e2e8f0')
            .lineWidth(0.5)
            .stroke();

          const sScore = Number(sub.correct_count) || 0;
          const sPct = Math.round((sScore / maxScore) * 100);
          const pColor = getProgressColor(sPct);

          doc.fillColor('#334155').font('Helvetica-Bold').fontSize(8.5);
          doc.text(String(idx + 1), colTr + 8, y + 7, { lineBreak: false });

          doc.fillColor('#0f172a').font('Helvetica').fontSize(8.5);
          doc.text(truncate(sub.student_name || "Noma'lum", 38), colName, y + 7, {
            width: 255,
            lineBreak: false,
          });

          doc.fillColor('#1e293b').font('Helvetica-Bold').fontSize(8.5);
          doc.text(`${sScore} / ${maxScore} ball`, colScore, y + 7, { lineBreak: false });

          const barW = 78;
          doc.roundedRect(colPct, y + 7, barW, 7, 3.5).fillColor('#e2e8f0').fill();
          const fillW = Math.max(sPct > 0 ? 4 : 0, (sPct / 100) * barW);
          if (fillW > 0) {
            doc.roundedRect(colPct, y + 7, fillW, 7, 3.5).fillColor(pColor).fill();
          }
          doc
            .fillColor('#334155')
            .font('Helvetica-Bold')
            .fontSize(8)
            .text(`${sPct}%`, colPct + barW + 8, y + 7, { lineBreak: false });

          y += rowH;
        });
      }

      // 5. Har bir sahifa pastki qismi (Footer)
      const range = doc.bufferedPageRange();
      const totalPages = range.count;
      for (let i = 0; i < totalPages; i++) {
        doc.switchToPage(range.start + i);
        doc
          .moveTo(leftX, 795)
          .lineTo(leftX + contentW, 795)
          .strokeColor('#cbd5e1')
          .lineWidth(0.5)
          .stroke();

        doc
          .fillColor('#64748b')
          .font('Helvetica')
          .fontSize(8)
          .text(
            `@SMARTIX_CENTER | Test #${testCode} | Tuzildi: ${reportDate}`,
            leftX,
            803,
            { lineBreak: false }
          );

        doc.text(`Sahifa ${i + 1} / ${totalPages}`, leftX, 803, {
          width: contentW,
          align: 'right',
          lineBreak: false,
        });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { generateTestReportPdf };