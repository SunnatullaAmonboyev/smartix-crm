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

const app = express();
app.set('trust proxy', 1);

const allowedOrigins = [
  'https://smartix-crm.vercel.app',
  'http://localhost:5173',
  process.env.MINI_APP_URL,
].filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('CORS ruxsat etilmagan'));
    },
  })
);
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

const PORT = process.env.API_PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Backend API ${PORT}-portda ishga tushdi`);
});

bot.launch().then(() => {
  console.log('✅ Telegram Bot ishga tushdi!');
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));