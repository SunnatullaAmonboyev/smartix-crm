require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Telegraf } = require('telegraf');

const authRoutes = require('./routes/auth');
const crmRoutes = require('./routes/crm');
const attendanceRoutes = require('./routes/attendance');
const financeRoutes = require('./routes/finance');
const lmsRoutes = require('./routes/lms');
const testRoutes = require('./routes/tests');

const { registerBotHandlers } = require('./bot/handlers');
const { startReminderJob } = require('./jobs/reminders');
const { startQuizJobs } = require('./jobs/quiz');

const app = express();
app.use(cors());
app.use(express.json());

const bot = new Telegraf(process.env.BOT_TOKEN);
app.set('bot', bot);

// Sog'liqni tekshirish (Health check)
app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'SMARTIX TEACHER CRM' });
});

// API yo'nalishlari
app.use('/api/auth', authRoutes);
app.use('/api/crm', crmRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/lms', lmsRoutes);
app.use('/api/tests', testRoutes);

// Bot va eslatma taymerini ulash
registerBotHandlers(bot);
startReminderJob(bot);
startQuizJobs(bot);

const PORT = process.env.API_PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Backend API ${PORT}-portda ishga tushdi`);
});

function isTelegramConflict(error) {
  const errorCode = Number(error?.response?.error_code ?? error?.code);
  const description = String(error?.response?.description || error?.description || error?.message || '');
  return errorCode === 409 || /409\s+Conflict|Conflict:.*getUpdates/i.test(description);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let isStopping = false;

function stopBot(signal) {
  isStopping = true;
  try {
    bot.stop(signal);
  } catch (error) {
    if (!/Bot is not running/.test(error.message)) {
      console.error(`Telegram Bot to‘xtatilmadi (${signal}):`, error.message);
    }
  }
}

async function launchBot() {
  while (!isStopping) {
    try {
      await bot.launch({ dropPendingUpdates: false });
      if (isStopping) return;
      console.error('Telegram polling kutilmaganda to‘xtadi; 5 soniyadan keyin qayta ulanadi.');
    } catch (error) {
      if (isStopping) return;
      if (isTelegramConflict(error)) {
        console.error('Telegram polling 409 Conflict oldi; 5 soniyadan keyin qayta ulanadi.');
      } else {
        console.error('Telegram polling ishga tushmadi; 5 soniyadan keyin qayta uriniladi:', error.message);
      }
    }
    if (!isStopping) await wait(5000);
  }
}

void launchBot();

process.once('SIGINT', () => stopBot('SIGINT'));
process.once('SIGTERM', () => stopBot('SIGTERM'));