const API_BASE = (
  import.meta.env.VITE_API_BASE_URL
  || import.meta.env.VITE_API_URL
  || 'https://smartix-crm.onrender.com/api'
).replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function getInitData() {
  return window.Telegram?.WebApp?.initData || '';
}

function getSessionToken() {
  return localStorage.getItem('smartix_session_token') || '';
}

export async function apiRequest(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'x-telegram-init-data': getInitData(),
    'x-session-token': getSessionToken(),
    ...(options.headers || {}),
  };

  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    });
  } catch (error) {
    const reason = error instanceof Error ? ` ${error.message}` : '';
    throw new Error(`Serverga ulanib bo‘lmadi (${API_BASE}). Internet, API manzili va server holatini tekshiring.${reason}`);
  }

  const responseText = await res.text();
  let data = {};
  if (responseText) {
    try {
      const parsed = JSON.parse(responseText);
      data = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      throw new Error('Serverdan JSON bo‘lmagan javob keldi. API server holatini tekshiring.');
    }
  }

  if (!res.ok) {
    if (res.status === 401 && data.code === 'SESSION_EXPIRED') {
      localStorage.removeItem('smartix_session_token');
    }
    throw new ApiError(data.error || 'Server bilan bog‘lanishda xatolik', res.status, data.code);
  }
  return data;
}

export async function loginWithTelegram() {
  const initData = getInitData();
  if (!initData) return null;

  const res = await apiRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ initData }),
  });

  if (res.sessionToken) {
    localStorage.setItem('smartix_session_token', res.sessionToken);
  }
  return res.user;
}

export async function loginWithPassword(password) {
  const res = await apiRequest('/auth/admin-login', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });

  if (res.sessionToken) {
    localStorage.setItem('smartix_session_token', res.sessionToken);
  }
  return res.user;
}

export async function restoreSession() {
  if (!getSessionToken()) return null;
  try {
    const res = await apiRequest('/auth/me');
    return res.user;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      localStorage.removeItem('smartix_session_token');
      return null;
    }
    throw error;
  }
}

export async function logout() {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } catch {}
  localStorage.removeItem('smartix_session_token');
}