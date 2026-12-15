const crypto = require('crypto');
const supabase = require('../config/supabase');
const { logAudit } = require('../utils/audit');

function verifyTelegramInitData(initData, botToken) {
  if (!initData || !botToken) return null;

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!/^[\da-f]{64}$/i.test(hash || '')) return null;

  params.delete('hash');
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, val]) => `${key}=${val}`)
    .join('\n');

  const secretKey = crypto
    .createHmac('sha256', 'WebAppData')
    .update(botToken)
    .digest();

  const calculatedHash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  const hashBuf = Buffer.from(hash, 'hex');
  const calcBuf = Buffer.from(calculatedHash, 'hex');
  if (hashBuf.length !== calcBuf.length || !crypto.timingSafeEqual(hashBuf, calcBuf)) {
    return null;
  }

  const authDate = Number(params.get('auth_date') || 0);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(authDate) || authDate <= 0 || nowSeconds - authDate > 86400 || authDate - nowSeconds > 60) {
    return null;
  }

  const userRaw = params.get('user');
  if (!userRaw) return null;
  try {
    const user = JSON.parse(userRaw);
    return user && Number.isSafeInteger(user.id) && user.id > 0 ? user : null;
  } catch {
    return null;
  }
}

async function authMiddleware(req, res, next) {
  try {
    const initData = req.headers['x-telegram-init-data'];
    const sessionToken = req.headers['x-session-token'];

    // 1-usul: Telegram Mini App orqali
    if (initData) {
      const tgUser = verifyTelegramInitData(initData, process.env.BOT_TOKEN);
      if (!tgUser) {
        return res.status(401).json({ error: 'Telegram autentifikatsiyasi xato yoki eskirgan' });
      }

      const { data: user, error } = await supabase
        .from('users')
        .select('*')
        .eq('telegram_id', tgUser.id)
        .single();

      if (error || !user) {
        return res.status(403).json({ error: 'Foydalanuvchi tizimda topilmadi' });
      }

      if (!sessionToken || user.active_session_token !== sessionToken) {
        await logAudit({
          userId: user.id,
          action: 'SESSION_REJECTED',
          entity: 'users',
          entityId: user.id,
          details: { reason: 'Boshqa qurilmadan kirilgan' },
        });
        return res.status(401).json({
          error: 'Siz boshqa qurilmadan kirdingiz. Qayta kiring.',
          code: 'SESSION_EXPIRED',
        });
      }

      req.user = user;
      return next();
    }

    // 2-usul: Web Admin Panel (Parol orqali olingan sessiya)
    if (!sessionToken || sessionToken.length < 20) {
      return res.status(401).json({ error: 'Tizimga kirish talab qilinadi' });
    }

    const { data: webUser, error: webErr } = await supabase
      .from('users')
      .select('*')
      .eq('active_session_token', sessionToken)
      .maybeSingle();

    if (webErr || !webUser) {
      return res.status(401).json({
        error: 'Sessiya eskirgan yoki boshqa qurilmadan kirilgan. Qayta kiring.',
        code: 'SESSION_EXPIRED',
      });
    }

    req.user = webUser;
    next();
  } catch (err) {
    console.error('Auth middleware xatosi:', err.message);
    return res.status(500).json({ error: 'Ichki xavfsizlik xatosi' });
  }
}

function requireRole(...allowedRoles) {
  const roles = allowedRoles.flat();
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Bu amal uchun sizda ruxsat yo‘q' });
    }
    next();
  };
}

module.exports = {
  verifyTelegramInitData,
  authMiddleware,
  requireRole,
};