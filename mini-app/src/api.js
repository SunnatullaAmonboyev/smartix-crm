const API_BASE = 'https://smartix-crm.onrender.com/api';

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

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && data.code === 'SESSION_EXPIRED') {
      localStorage.removeItem('smartix_session_token');
    }
    throw new Error(data.error || 'Server bilan bog‘lanishda xatolik');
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
  } catch {
    localStorage.removeItem('smartix_session_token');
    return null;
  }
}

export async function logout() {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } catch {}
  localStorage.removeItem('smartix_session_token');
}