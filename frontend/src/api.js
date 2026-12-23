import axios from 'axios';

// Development: Vite proxies /api to the backend (vite.config.js).
// Production (Vercel): set VITE_API_URL to the backend address ending in /api, then rebuild.
const NOT_CONNECTED = 'Cannot reach the backend. On the frontend host set VITE_API_URL to your backend address ending with /api (example: https://your-backend.onrender.com/api) and redeploy.';
const looksLikeHtml = (d) => typeof d === 'string' && /^\s*(<!doctype html|<html)/i.test(d);
// Accepts https://x.onrender.com, https://x.onrender.com/ or https://x.onrender.com/api - always ends up with /api.
export const normalizeApiUrl = (raw) => {
  const v = String(raw || '').trim().replace(/\/+$/, '');
  if (!v) return '/api';
  return /\/api$/i.test(v) ? v : `${v}/api`;
};
const api = axios.create({ baseURL: normalizeApiUrl(import.meta.env.VITE_API_URL) });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('pf_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => {
    // A static host answering an /api call with its own web page means the backend is not linked.
    if (looksLikeHtml(response.data)) {
      return Promise.reject(Object.assign(new Error('backend not connected'), { config: response.config, response: { status: 404, data: { message: NOT_CONNECTED } } }));
    }
    return response;
  },
  (error) => {
    if (error.response?.status === 404 && (typeof error.response.data !== 'object' || looksLikeHtml(error.response.data))) {
      error.response.data = { message: NOT_CONNECTED };
    }
    const url = error.config?.url || '';
    const expired = error.response?.status === 401 && !url.startsWith('/auth/login') && localStorage.getItem('pf_token');
    if (expired) {
      localStorage.removeItem('pf_token');
      localStorage.removeItem('pf_user');
      window.location.assign('/');
    }
    return Promise.reject(error);
  },
);

/** Best human readable message for a failed request. */
export const errMsg = (error, fallback = 'Something went wrong. Please try again.') =>
  error?.response?.data?.message ||
  (error?.response?.status === 429 ? 'Too many attempts. Please wait a few minutes and try again.' : '') ||
  (error?.response?.status >= 500 ? 'The server is not responding properly. Check that the backend and MongoDB are running (see the black backend window).' : '') || (error?.code === 'ERR_NETWORK' ? 'Cannot reach the server. Wait a minute if it was idle (free hosting wakes up slowly), then try again. If it keeps failing: on Render, CLIENT_URL must be exactly this website address (https, no slash at the end).' : fallback);

/** Downloads a binary response (PDF, Excel, CSV) and parses JSON error bodies. */
export async function fetchBlob(path, params) {
  try {
    const { data } = await api.get(path, { params, responseType: 'blob' });
    return data;
  } catch (error) {
    const body = error.response?.data;
    if (body instanceof Blob && body.type.includes('json')) {
      try {
        error.response.data = JSON.parse(await body.text());
      } catch {
        /* keep original */
      }
    }
    throw error;
  }
}

export default api;
