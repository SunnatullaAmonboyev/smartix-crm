const express = require('express');
const crypto = require('crypto');
const supabase = require('../config/supabase');
const {
  verifyTelegramInitData,
  authMiddleware,
} = require('../middleware/auth');
const { logAudit } = require('../utils/audit');

const router = express.Router();

const loginAttempts = new Map();
const MAX_ATTEMPTS = 5;
const BLOCK_MS = 15 * 60 * 1000;

function isTelegramAdmin(tgUser) {
  const adminIds = String(process.env.ADMIN_TELEGRAM_ID || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  const adminUsernames = String(process.env.ADMIN_USERNAMES || '')
    .split(',')
    .map((value) => value.trim().replace(/^@/, '').toLowerCase())
    .filter(Boolean);

  const telegramId = String(tgUser.id);
  const username = String(tgUser.username || '').toLowerCase();

  return (
    adminIds.includes(telegramId) ||
    (username && adminUsernames.includes(username))
  );
}

router.post('/admin-login', async (req, res) => {
  try {
    const forwardedFor = req.headers['x-forwarded-for'];
    const clientIp = String(
      Array.isArray(forwardedFor)
        ? forwardedFor[0]
        : forwardedFor?.split(',')[0] || req.ip || 'unknown'
    ).trim();

    const record = loginAttempts.get(clientIp);

    if (record?.blockedUntil && Date.now() < record.blockedUntil) {
      const minutesLeft = Math.ceil(
        (record.blockedUntil - Date.now()) / 60000
      );

      return res.status(429).json({
        error: `Juda ko‘p noto‘g‘ri urinish. ${minutesLeft} daqiqadan keyin urinib ko‘ring.`,
      });
    }

    if (record?.blockedUntil && Date.now() >= record.blockedUntil) {
      loginAttempts.delete(clientIp);
    }

    const provided = String(req.body?.password || '');
    const expected = String(process.env.ADMIN_PASSWORD || '').trim();

    if (!expected) {
      return res.status(500).json({
        error: 'Serverda ADMIN_PASSWORD sozlanmagan',
      });
    }

    const providedBuffer = Buffer.from(provided);
    const expectedBuffer = Buffer.from(expected);

    const isMatch =
      providedBuffer.length === expectedBuffer.length &&
      crypto.timingSafeEqual(providedBuffer, expectedBuffer);

    if (!isMatch) {
      const currentRecord = loginAttempts.get(clientIp);
      const nextCount = (currentRecord?.count || 0) + 1;
      const blockedUntil =
        nextCount >= MAX_ATTEMPTS ? Date.now() + BLOCK_MS : null;

      loginAttempts.set(clientIp, {
        count: nextCount,
        blockedUntil,
      });

      await logAudit({
        action: 'ADMIN_LOGIN_FAILED',
        entity: 'users',
        details: {
          ip: clientIp,
          attempt: nextCount,
        },
      });

      if (blockedUntil) {
        return res.status(429).json({
          error: 'Juda ko‘p noto‘g‘ri urinish. 15 daqiqadan keyin urinib ko‘ring.',
        });
      }

      return res.status(401).json({
        error: 'Parol noto‘g‘ri',
      });
    }

    loginAttempts.delete(clientIp);

    const primaryAdminId = Number(
      String(process.env.ADMIN_TELEGRAM_ID || '7977128797')
        .split(',')[0]
        .trim()
    );

    if (!Number.isSafeInteger(primaryAdminId)) {
      return res.status(500).json({
        error: 'ADMIN_TELEGRAM_ID noto‘g‘ri sozlangan',
      });
    }

    const sessionToken = crypto.randomUUID();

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
      .select(
        'id, telegram_id, full_name, phone, role, last_login_at'
      )
      .single();

    if (error) throw error;

    await logAudit({
      userId: user.id,
      action: 'ADMIN_WEB_LOGIN',
      entity: 'users',
      entityId: user.id,
    });

    res.json({ user, sessionToken });
  } catch (err) {
    console.error('Admin login xatosi:', err.message);
    res.status(500).json({
      error: 'Kirishda xatolik yuz berdi',
    });
  }
});

router.post('/login', async (req, res) => {
  try {
    const initData =
      req.headers['x-telegram-init-data'] ||
      req.body?.initData;

    const tgUser = verifyTelegramInitData(
      initData,
      process.env.BOT_TOKEN
    );

    if (!tgUser) {
      return res.status(401).json({
        error: 'Telegram ma’lumotlari tasdiqlanmadi',
      });
    }

    const sessionToken = crypto.randomUUID();
    const fullName =
      [tgUser.first_name, tgUser.last_name]
        .filter(Boolean)
        .join(' ') || 'Foydalanuvchi';

    const isAdmin = isTelegramAdmin(tgUser);

    const { data: existingUser, error: existingUserError } = await supabase
      .from('users')
      .select('*')
      .eq('telegram_id', tgUser.id)
      .maybeSingle();
    if (existingUserError) throw existingUserError;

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
        .select(
          'id, telegram_id, full_name, phone, role, last_login_at'
        )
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
        .select(
          'id, telegram_id, full_name, phone, role, last_login_at'
        )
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

    res.json({ user, sessionToken });
  } catch (err) {
    console.error('Login xatosi:', err.message);
    res.status(500).json({
      error: 'Kirishda xatolik yuz berdi',
    });
  }
});

router.post('/logout', authMiddleware, async (req, res) => {
  try {
    const { error: logoutError } = await supabase
      .from('users')
      .update({ active_session_token: null })
      .eq('id', req.user.id);
    if (logoutError) throw logoutError;

    await logAudit({
      userId: req.user.id,
      action: 'USER_LOGOUT',
      entity: 'users',
      entityId: req.user.id,
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error: 'Sessiyani bekor qilib bo‘lmadi',
    });
  }
});

router.get('/me', authMiddleware, (req, res) => {
  const {
    id,
    telegram_id,
    full_name,
    phone,
    role,
    last_login_at,
  } = req.user;

  res.json({
    user: {
      id,
      telegram_id,
      full_name,
      phone,
      role,
      last_login_at,
    },
  });
});

module.exports = router;