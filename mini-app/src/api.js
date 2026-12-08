export async function logout() {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } catch {}
  localStorage.removeItem('smartix_session_token');
}