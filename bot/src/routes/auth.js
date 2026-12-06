const express = require('express');
const crypto = require('crypto');
const supabase = require('../config/supabase');
const { verifyTelegramInitData, authMiddleware } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');

const router = express.Router();

function isTelegramAdmin(tgUser) {
  const adminIds = String(process.env.ADMIN_TELEGRAM_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const adminUsernames = String(process.env.ADMIN_USERNAMES || '')
    .split(',')
    .map((s) => s.trim().replace(/^@/, '').toLowerCase())
    .filter(Boolean);

  const uid = String(tgUser.id);
  const uname = String(tgUser.username || '').toLowerCase();
  return adminIds.includes(uid) || (uname && adminUsernames.includes(uname));
}

// 1. Web Admin Panel uchun parol orqali kirish (1 login — 1 qurilma)
router.post('/admin-login', async (req, res) => {
  try {
    const provided = String(req.body?.password || '');
    const expected = String(process.env.ADMIN_PASSWORD || '').trim();

    if (!expected) {
      return res.status(500).json({ error: 'Serverda ADMIN_PASSWORD sozlanmagan' });
    }

    const pBuf = Buffer.from(provided);
    const eBuf = Buffer.from(expected);
    const isMatch = pBuf.length === eBuf.length && crypto.timingSafeEqual(pBuf, eBuf);

    if (!isMatch) {
      await logAudit({
        action: 'ADMIN_LOGIN_FAILED',
        entity: 'users',
        details: { reason: 'Noto‘g‘ri parol' },
      });
      return res.status(401).json({ error: 'Parol noto‘g‘ri' });
    }

    const sessionToken = crypto.randomUUID();
    const primaryAdminId = Number(
      String(process.env.ADMIN_TELEGRAM_ID || '7977128797').split(',')[0].trim()
    );

    const { data: user, error } = await supabase
      .from('users')
      .upsert(
        [
          {
            telegram_id: primaryAdminId,
            full_name: 'SMARTIX Admin',
            role: 'admin',
            active_session_token: sessionToken,
            last_login_at: new Date().toISOString(),
          },
        ],
        { onConflict: 'telegram_id' }
      )
      .select('id, telegram_id, full_name, phone, role, last_login_at')
      .single();

    if (error) throw error;

    await logAudit({
      userId: user.id,
      action: 'ADMIN_WEB_LOGIN',
      entity: 'users',
      entityId: user.id,
    });

    return res.json({ user, sessionToken });
  } catch (err) {
    console.error('Admin login xatosi:', err.message);
    return res.status(500).json({ error: 'Kirishda xatolik yuz berdi' });
  }
});

// 2. Telegram Mini App orqali kirish
router.post('/login', async (req, res) => {
  try {
    const initData = req.headers['x-telegram-init-data'] || req.body?.initData;
    const tgUser = verifyTelegramInitData(initData, process.env.BOT_TOKEN);

    if (!tgUser) {
      return res.status(401).json({ error: 'Telegram ma’lumotlari tasdiqlanmadi' });
    }

    const sessionToken = crypto.randomUUID();
    const fullName =
      [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ') || 'Foydalanuvchi';
    const isAdmin = isTelegramAdmin(tgUser);

    const { data: existingUser } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', tgUser.id)
      .maybeSingle();

    let user;
    if (existingUser) {
      const { data: updated, error } = await supabase
        .from('users')
        .update({
          full_name: fullName,
          role: isAdmin ? 'admin' : existingUser.role,
          active_session_token: sessionToken,
          last_login_at: new Date().toISOString(),
        })
        .eq('id', existingUser.id)
        .select('id, telegram_id, full_name, phone, role, last_login_at')
        .single();

      if (error) throw error;
      user = updated;
    } else {
      const { data: created, error } = await supabase
        .from('users')
        .insert([
          {
            telegram_id: tgUser.id,
            full_name: fullName,
            role: isAdmin ? 'admin' : 'parent',
            active_session_token: sessionToken,
            last_login_at: new Date().toISOString(),
          },
        ])
        .select('id, telegram_id, full_name, phone, role, last_login_at')
        .single();

      if (error) throw error;
      user = created;
    }

    await logAudit({
      userId: user.id,
      action: 'USER_LOGIN',
      entity: 'users',
      entityId: user.id,
      details: { role: user.role },
    });

    return res.json({ user, sessionToken });
  } catch (err) {
    console.error('Login xatosi:', err.message);
    return res.status(500).json({ error: 'Kirishda xatolik yuz berdi' });
  }
});

// 3. Joriy foydalanuvchi ma'lumotini olish
router.get('/me', authMiddleware, (req, res) => {
  const { id, telegram_id, full_name, phone, role, last_login_at } = req.user;
  res.json({ user: { id, telegram_id, full_name, phone, role, last_login_at } });
});

module.exports = router;