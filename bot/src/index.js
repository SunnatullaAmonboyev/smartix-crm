require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Telegraf } = require('telegraf');

const app = express();
app.use(cors());
app.use(express.json());

const botToken = String(process.env.BOT_TOKEN || '').trim();
const supabaseUrl = String(process.env.SUPABASE_URL || '').trim();
const supabaseServiceRoleKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const supabaseConfigured = Boolean(supabaseUrl && supabaseServiceRoleKey);

let bot = null;
let botReady = false;
let isStopping = false;
let scheduledTasks = [];

function safeErrorMessage(error) {
  let message = error?.stack || error?.message || String(error);
  for (const secret of [botToken, supabaseServiceRoleKey]) {
    if (secret) message = message.split(secret).join('[REDACTED]');
  }
  return message;
}

console.log(botToken ? '✅ BOT_TOKEN sozlangan.' : '❌ BOT_TOKEN topilmadi.');
console.log(
  supabaseUrl
    ? '✅ SUPABASE_URL sozlangan.'
    : '❌ SUPABASE_URL topilmadi.'
);
console.log(
  supabaseServiceRoleKey
    ? '✅ SUPABASE_SERVICE_ROLE_KEY sozlangan.'
    : '❌ SUPABASE_SERVICE_ROLE_KEY topilmadi.'
);

app.get('/api/health', (req, res) => {
  res.status(200).json({
    ok: true,
    service: 'SMARTIX TEACHER CRM',
    botReady,
    uptime: process.uptime(),
  });
});

const PORT = process.env.API_PORT || 3000;
const server = app.listen(PORT, () => {
  console.log(`✅ Backend API ${PORT}-portda ishga tushdi`);
});

function mountApiRoutes() {
  const authRoutes = require('./routes/auth');
  const crmRoutes = require('./routes/crm');
  const attendanceRoutes = require('./routes/attendance');
  const financeRoutes = require('./routes/finance');
  const lmsRoutes = require('./routes/lms');
  const testRoutes = require('./routes/tests');

  app.use('/api/auth', authRoutes);
  app.use('/api/crm', crmRoutes);
  app.use('/api/attendance', attendanceRoutes);
  app.use('/api/finance', financeRoutes);
  app.use('/api/lms', lmsRoutes);
  app.use('/api/tests', testRoutes);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTelegramConflict(error) {
  const errorCode = Number(error?.response?.error_code ?? error?.code);
  const description = String(error?.response?.description || error?.description || error?.message || '');
  return errorCode === 409 || /409\s+Conflict|Conflict:.*getUpdates/i.test(description);
}

async function launchBot() {
  let retryDelay = 5000;

  while (!isStopping) {
    try {
      await bot.launch({ dropPendingUpdates: false }, () => {
        botReady = true;
        retryDelay = 5000;
        console.log(`✅ Telegram bot ishga tushdi (@${bot.botInfo.username})`);
      });
      if (isStopping) return;

      botReady = false;
      console.error('Telegram polling kutilmaganda to‘xtadi; qayta ulanadi.');
    } catch (error) {
      botReady = false;
      if (isStopping) return;
      if (isTelegramConflict(error)) {
        console.error('Telegram polling 409 Conflict oldi; qayta uriniladi:', safeErrorMessage(error));
      } else {
        console.error('Telegram polling xatosi; qayta uriniladi:', safeErrorMessage(error));
      }
    }

    if (!isStopping) {
      await wait(retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
    }
  }
}

function stopBot(signal) {
  if (isStopping) return;
  isStopping = true;
  botReady = false;
  console.log(`Telegram bot va backend to‘xtatilmoqda (${signal})...`);

  for (const task of scheduledTasks) {
    try {
      Promise.resolve(task.stop()).catch((error) => {
        console.error('Cron task to‘xtatilmadi:', safeErrorMessage(error));
      });
    } catch (error) {
      console.error('Cron task to‘xtatilmadi:', safeErrorMessage(error));
    }
  }

  if (bot) {
    try {
      bot.stop(signal);
    } catch (error) {
      if (!/Bot is not running/.test(error.message)) {
        console.error(`Telegram bot to‘xtatilmadi (${signal}):`, safeErrorMessage(error));
      }
    }
  }

  server.close((error) => {
    if (error) console.error('HTTP server yopilishida xato:', safeErrorMessage(error));
  });

  const forceExitTimer = setTimeout(() => {
    console.error('Graceful shutdown muddati tugadi; jarayon majburan yopiladi.');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();
}

function initializeServices() {
  if (!supabaseConfigured) {
    console.error('Supabase sozlanmagani sababli API route va bot ishga tushirilmadi.');
    return;
  }

  try {
    mountApiRoutes();
    console.log('✅ Backend API route’lari ishga tushdi.');
  } catch (error) {
    console.error('Backend API route’larini yuklab bo‘lmadi:', safeErrorMessage(error));
  }

  if (!botToken) {
    console.error('BOT_TOKEN yo‘q; Telegram bot ishga tushirilmadi.');
    return;
  }

  try {
    bot = new Telegraf(botToken);
    app.set('bot', bot);

    const { registerBotHandlers } = require('./bot/handlers');
    const { startReminderJob } = require('./jobs/reminders');
    const { startQuizJobs } = require('./jobs/quiz');

    registerBotHandlers(bot);
    scheduledTasks = [...startReminderJob(bot), ...startQuizJobs(bot)];
    void launchBot();
  } catch (error) {
    botReady = false;
    console.error('Telegram bot xizmatlarini tayyorlab bo‘lmadi:', safeErrorMessage(error));
  }
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', safeErrorMessage(reason));
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', safeErrorMessage(error));
});

process.once('SIGINT', () => stopBot('SIGINT'));
process.once('SIGTERM', () => stopBot('SIGTERM'));

initializeServices();
