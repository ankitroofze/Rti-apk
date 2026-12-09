// ClientAPI/AuthApi.js
// ─────────────────────────────────────────────────────────
// RTI News — Auth API Client
// Native (iOS/Android): direct hit -> https://189.72.144.238/api/api
// Web: relative path -> /api-proxy (dev-server / production reverse-proxy
//      forwards this to https://189.72.144.238/api/api, avoiding CORS)
// ─────────────────────────────────────────────────────────

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getFrameTemplateName } from '../../constants/frameTemplates';
import { findSongByFile } from '../../constants/musicLibrary';
import { getIdbMediaBlob, isIdbMediaUri } from '../../utils/webMediaStore';
import { getFileSize } from '../../utils/mediaCompressor';
import { setAdsHidden, isAdsHidden, registerAdsRefresher, subscriptionsHideAds } from '../../utils/adsVisibility';

// BASE_URL environment config se aata hai (EXPO_PUBLIC_API_URL). Env set na ho to purana default.
const NATIVE_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://uatapi.bhartiyamahitiadhikar.com/api';
// Web par: production me PHP proxy (/api-proxy), local dev (expo start --web) me Node dev proxy (proxy.js, port 8082).
// Local dev me '/api-proxy' Expo ke 8081 par exist hi nahi karta (index.html lautata hai) — isliye alag URL.
const WEB_DEV_PROXY_URL = (process.env.EXPO_PUBLIC_DEV_PROXY_URL || 'https://uatapi.bhartiyamahitiadhikar.com/api').replace(/\/+$/, '');
const BASE_URL = Platform.OS === 'web'
  ? (__DEV__ ? WEB_DEV_PROXY_URL : '/api-proxy')
  : NATIVE_BASE_URL;

const REQUEST_TIMEOUT_MS = 30000;

const redactHeaders = (headers = {}) => {
  const safe = { ...headers };
  if (safe.Authorization) safe.Authorization = 'Bearer <redacted>';
  return safe;
};

const serializeError = (err) => ({
  name: err?.name,
  message: err?.message,
  stack: err?.stack,
  cause: err?.cause ? String(err.cause) : undefined,
});

const summarizePayload = (payload) => {
  if (!payload) return null;
  if (typeof FormData !== 'undefined' && payload instanceof FormData) {
    return '[FormData payload]';
  }
  if (typeof payload === 'string') return payload;
  try {
    return JSON.stringify(payload);
  } catch {
    return '[Unserializable payload]';
  }
};

const readResponseBody = async (response, context) => {
  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch (err) {
    const rawBody = text.slice(0, 1000);
    const isHtml = text.trim().startsWith('<') || /<!doctype|<html/i.test(rawBody);

    let friendlyMessage;
    if (response.status === 403) {
      friendlyMessage = 'Server access forbidden (403). Please verify your details and try again.';
    } else if (response.status === 401) {
      friendlyMessage = 'Your session has expired. Please sign in again.';
    } else if (response.status === 404) {
      friendlyMessage = 'The requested service could not be found (404).';
    } else if (response.status === 429) {
      friendlyMessage = 'Too many requests. Please wait a moment and try again.';
    } else if (response.status >= 500) {
      friendlyMessage = 'Server is temporarily unavailable. Please try again in a few moments.';
    } else {
      friendlyMessage = isHtml
        ? `Request failed (${response.status}). Please try again.`
        : (rawBody || `Unexpected response (${response.status}).`);
    }

    console.error('[AuthAPI] Response JSON parse failed:', {
      ...context,
      status: response.status,
      contentType: response.headers?.get?.('content-type'),
      rawBody: isHtml ? '[HTML Error Page]' : rawBody,
      error: serializeError(err),
    });
    return {
      message: friendlyMessage,
      rawBody: isHtml ? '[HTML Error Page]' : rawBody,
      parseError: serializeError(err),
    };
  }
};

// ── High-Performance In-Memory Cache for GET Requests ─────────────
const _apiGetCache = new Map();
const _inFlightGets = new Map();
// 🐞 FIX: clearApiGetCache() ke waqt jo GET pehle se in-flight ho, wo baad me purana (stale) response cache me
// wapas likh deta tha (naya product add karne ke baad bhi list purani dikhti thi). Epoch badal jaye to wo response cache nahi hota.
let _apiCacheEpoch = 0;
const API_CACHE_TTL_MS = 20000; // 20s in-memory cache for ultra-fast screen transitions
const NO_CACHE_PATTERNS = ['/verify-otp', '/orders/verify', '/logout'];

const clearApiGetCache = (pattern = null) => {
  _apiCacheEpoch += 1;
  if (!pattern) {
    _apiGetCache.clear();
    _inFlightGets.clear();
    return;
  }
  for (const k of _apiGetCache.keys()) {
    if (k.includes(pattern)) _apiGetCache.delete(k);
  }
  for (const k of _inFlightGets.keys()) {
    if (k.includes(pattern)) _inFlightGets.delete(k);
  }
};

let _cachedAuthToken = null;

const fetchWithDebug = async (endpoint, options = {}, debugBody = null, customTimeoutMs = null) => {
  const method = String(options.method || 'GET').toUpperCase();
  const isGet = method === 'GET';
  const shouldSkipCache = options.skipCache === true || NO_CACHE_PATTERNS.some((p) => endpoint.includes(p));
  const tokenHeader = options.headers?.Authorization || '';
  const cacheKey = `${endpoint}::${tokenHeader}`;

  // ✅ SPEED 1: Return instantly from in-memory cache if available (0ms)
  if (isGet && !shouldSkipCache) {
    const cached = _apiGetCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < (options.cacheTtlMs || API_CACHE_TTL_MS))) {
      return cached.result;
    }
  }

  // ✅ SPEED 2: In-flight deduplication — if exact same GET is already pending, join that promise!
  if (isGet && !shouldSkipCache && _inFlightGets.has(cacheKey)) {
    return _inFlightGets.get(cacheKey);
  }

  const executeRequest = async () => {
    const epochAtStart = _apiCacheEpoch;
    const url = `${BASE_URL}${endpoint}`;
    const startedAt = Date.now();
    const effectiveTimeoutMs = customTimeoutMs || (isGet ? 12000 : REQUEST_TIMEOUT_MS);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), effectiveTimeoutMs)
      : null;
    const context = {
      url,
      method: options.method || 'GET',
      platform: Platform.OS,
      timeoutMs: effectiveTimeoutMs,
    };

    if (__DEV__) console.log('[AuthAPI] Request:', {
      ...context,
      headers: redactHeaders(options.headers),
    });

    try {
      const fetchHeaders = { ...(options.headers || {}) };
      if (shouldSkipCache) {
        fetchHeaders['Cache-Control'] = 'no-cache';
        fetchHeaders['Pragma'] = 'no-cache';
      }
      const fetchOptions = {
        ...options,
        headers: fetchHeaders,
        ...((shouldSkipCache || options.noStore === true) ? { cache: 'no-store' } : {}),
        signal: controller?.signal,
      };
      const response = await fetch(url, fetchOptions);
      const data = await readResponseBody(response, context);
      const result = {
        status: response.status,
        ok: response.ok,
        contentType: response.headers?.get?.('content-type'),
        durationMs: Date.now() - startedAt,
        data,
      };

      if (__DEV__) console.log('[AuthAPI] Response:', {
        ...context,
        status: result.status,
        ok: result.ok,
        contentType: result.contentType,
        durationMs: result.durationMs,
      });

      if (isGet && result.ok && (result.status === 200 || result.status === 201) && !shouldSkipCache) {
        if (epochAtStart === _apiCacheEpoch) {
          _apiGetCache.set(cacheKey, { timestamp: Date.now(), result });
        }
      } else if (!isGet && result.ok) {
        // ✅ Invalidate related cached GET responses on mutation
        if (endpoint.includes('/news') || endpoint.includes('/like') || endpoint.includes('/comment')) {
          clearApiGetCache('/news');
          clearApiGetCache('/my-news');
          clearApiGetCache('/feeds');
          clearApiGetCache('/comments');
        }
        if (endpoint.includes('/follow') || endpoint.includes('/unfollow') || endpoint.includes('/profile') || endpoint.includes('/users')) {
          clearApiGetCache('/profile');
          clearApiGetCache('/users');
          clearApiGetCache('/follow');
        }
        if (endpoint.includes('/wallet') || endpoint.includes('/orders') || endpoint.includes('/withdraw')) {
          clearApiGetCache('/wallet');
          clearApiGetCache('/subscription');
        }
        if (endpoint.includes('/ecom')) {
          clearApiGetCache('/ecom');
        }
        if (endpoint.includes('/ads')) {
          clearApiGetCache('/ads');
        }
        if (endpoint.startsWith('/notifications/')) {
          clearApiGetCache('/notifications');
        }
      }

      return result;
    } catch (err) {
      const isTimeout = err?.name === 'AbortError';
      const logFn = isTimeout ? console.warn : console.error;
      logFn('[AuthAPI] Fetch failed:', {
        ...context,
        durationMs: Date.now() - startedAt,
        isTimeout,
        error: serializeError(err),
      });
      throw err;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (isGet) _inFlightGets.delete(cacheKey);
    }
  };

  if (isGet && !shouldSkipCache) {
    const promise = executeRequest();
    _inFlightGets.set(cacheKey, promise);
    return promise;
  }

  return executeRequest();
};

const getAuthToken = async () => {
  if (_cachedAuthToken) return _cachedAuthToken;

  let token = null;
  try {
    token = await AsyncStorage.getItem('auth_token');
    if (!token) token = await AsyncStorage.getItem('@auth_token');
    if (!token) token = await AsyncStorage.getItem('token');
  } catch { }

  if (!token && typeof localStorage !== 'undefined') {
    try {
      token =
        localStorage.getItem('auth_token') ||
        localStorage.getItem('@auth_token') ||
        localStorage.getItem('token');
    } catch { }
  }

  if (!token && typeof sessionStorage !== 'undefined') {
    try {
      token =
        sessionStorage.getItem('auth_token') ||
        sessionStorage.getItem('@auth_token') ||
        sessionStorage.getItem('token');
    } catch { }
  }

  if (token) {
    _cachedAuthToken = token;
    return token;
  }

  return null;
};

// 🔒 Bearer token jin-jin jagah save hota hai (AsyncStorage + web localStorage/sessionStorage + purane '@' keys)
const AUTH_TOKEN_KEYS = ['auth_token', '@auth_token', 'token'];
const SESSION_EMAIL_KEYS = ['current_user_email', '@current_user_email'];

const removeKeysEverywhere = async (keys) => {
  for (const key of keys) {
    try { await AsyncStorage.removeItem(key); } catch { }
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem(key); } catch { }
    try { if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(key); } catch { }
  }
};

// ✅ expired / purana token hatane ke liye (har storage se)
const clearAuthToken = async () => {
  _cachedAuthToken = null;
  clearApiGetCache();
  await removeKeysEverywhere(AUTH_TOKEN_KEYS);
};

// 🔒 Logout / delete: PEHLE token, phir session email — beech me crash ho to bhi purana token reuse na ho
const clearLocalSession = async () => {
  await clearAuthToken();
  await removeKeysEverywhere(SESSION_EMAIL_KEYS);
};

// ✅ NEW: login/reactivate response se token save karo (dono ka response same hai)
const saveAuthToken = async (token) => {
  await clearAuthToken(); // 🔒 purana token hata do, chahe naya token mile ya na mile
  if (!token) return;
  _cachedAuthToken = token;
  try {
    await AsyncStorage.setItem('auth_token', token);
    await AsyncStorage.setItem('@auth_token', token);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('auth_token', token);
      localStorage.setItem('@auth_token', token);
    }
  } catch (e) {
    console.warn('[AuthAPI] Token save failed:', e);
  }
};

// ✅ NEW: backend error -> user friendly message (401 alag handle hota hai)
const apiErrorMessage = (status, data) => {
  if (status === 422) {
    const errors = data?.errors || {};
    return Object.values(errors).flat()[0] || data?.message || 'Please check the entered details.';
  }
  if (status === 403) return data?.message || 'You do not have permission to do this.';
  if (status === 404) return data?.message || 'This item is no longer available.';
  if (status === 429) return 'Please try again later.';
  return data?.message || `Server error (${status}).`;
};

// ✅ NEW: PUBLIC endpoints ke liye. Token ho to bhejta hai; 401 aaye (expired token)
// to token clear karke SIRF EK BAAR bina token retry karta hai. Loop nahi banega.
const publicRequest = async (endpoint, { method = 'GET', body = null } = {}) => {
  const buildOptions = (token) => {
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    return { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) };
  };
  const token = await getAuthToken();
  let res = await fetchWithDebug(endpoint, buildOptions(token));
  if (res.status === 401 && token) {
    await clearAuthToken();
    res = await fetchWithDebug(endpoint, buildOptions(null));
  }
  return { status: res.status, data: res.data };
};



// OTP se related failure (expired / invalid / not verified) pehchano
// ya message me "otp" word bhejta hai.
const isOtpProblem = (errors = {}, message = '') =>
  Boolean(errors && errors.otp) || /\botp\b/i.test(String(message || ''));

// ─── Helper: FormData request ─────────────────────────────
const postFormData = async (endpoint, fields = {}, token = null) => {
  const formData = new FormData();
  Object.entries(fields).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      formData.append(key, String(value));
    }
  });

  const headers = {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const response = await fetchWithDebug(endpoint, {
    method: 'POST',
    headers,
    body: formData,
  }, formData);

  return { status: response.status, data: response.data };
};

// ─── Helper: uri se file ka asli mime/extension nikalo (hardcoded jpeg/mp4 galat tha) ───
const MIME_BY_EXT = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp', mkv: 'video/x-matroska',
};
const guessFileMeta = (uri = '', kind = 'image', index = 0) => {
  const clean = String(uri || '').split('?')[0].split('#')[0];
  const m = clean.match(/\.([a-z0-9]{2,4})$/i);
  let ext = m ? m[1].toLowerCase() : '';
  if (!MIME_BY_EXT[ext]) ext = kind === 'video' ? 'mp4' : 'jpg'; // content:// jaise uri me ext nahi hoti
  return { type: MIME_BY_EXT[ext], name: `ad-${kind}-${index + 1}.${ext}` };
};

// ─── Helper: JSON request ─────────────────────────────────
const postJSON = async (endpoint, body = {}, token = null) => {
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetchWithDebug(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  }, body);

  return { status: response.status, data: response.data };
};

const putJSON = async (endpoint, body = {}, token = null) => {
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetchWithDebug(endpoint, {
    method: 'PUT',
    headers,
    body: JSON.stringify(body),
  }, body);

  return { status: response.status, data: response.data };
};

// hide_ads check ka chhota cache (har ads load par 2 extra API na lage). Purchase ke baad force:true se skip hota hai.
const HIDE_ADS_CACHE_MS = 60 * 1000;
let _hideAdsCache = { token: null, at: 0, hidden: false };

const getJSON = async (endpoint, token = null, timeoutMs = null, extraOptions = {}) => {
  const headers = {
    Accept: 'application/json',
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetchWithDebug(endpoint, {
    method: 'GET',
    headers,
    ...extraOptions,
  }, null, timeoutMs);

  return { status: response.status, data: response.data };
};

const getFollowList = async (type, userId, { skipCache = false } = {}) => {
  const targetId = String(userId ?? '').trim();
  const hasTarget = Boolean(targetId && targetId !== 'null' && targetId !== 'undefined');
  const signIn = (token) => ({
    ok: false,
    isAuth: true,
    message: token ? `Sign in again to view ${type}.` : `Sign in to view ${type}.`,
  });
  try {
    const token = await getAuthToken().catch(() => null);
    if (!token && !hasTarget) return signIn(token);

    const encodedId = encodeURIComponent(targetId);
    const queryEndpoint = `/users/${type}?user_id=${encodedId}`;
    const endpoints = hasTarget
      ? [queryEndpoint, `/users/${encodedId}/${type}`, `/user/${encodedId}/${type}`]
      : [`/users/${type}`];
    let lastResponse;
    let requiresSignIn = false;

    for (const endpoint of endpoints) {
      lastResponse = await getJSON(endpoint, token, null, { skipCache, noStore: type === 'following' });
      const { status, data } = lastResponse;
      if (status === 401) {
        if (!hasTarget || token) return signIn(token);
        requiresSignIn = true;
      }
      if (status !== 200 && status !== 201) continue;

      const ownerId = data?.user_id ?? data?.data?.user_id;
      if (hasTarget && ownerId != null && String(ownerId).trim() !== targetId) continue;
      // The unscoped endpoint can return the signed-in user's list when it ignores the query.
      if (hasTarget && token && endpoint === queryEndpoint && ownerId == null) continue;

      const containers = [data, data?.[type], data?.data, data?.data?.[type]];
      const list = containers.flatMap((container) => [
        container, container?.[type], container?.[`${type}_users`],
        container?.data, container?.users, container?.items, container?.list,
      ]).find(Array.isArray);
      if (!list) continue;

      const total = containers.flatMap((container) => [
        container?.total, container?.meta?.total, container?.[`${type}_count`], container?.count,
      ]).find((value) => value != null && value !== '' && Number.isFinite(Number(value)));
      const users = list.map((entry) => {
        const relatedUser = type === 'followers' ? entry?.follower : entry?.following_user || entry?.following;
        return [relatedUser, entry?.user].find((user) => user && typeof user === 'object') || entry;
      }).filter((user) => user && typeof user === 'object');
      return { ok: true, list: users, count: total == null ? users.length : Number(total) };
    }

    if (requiresSignIn) return signIn(token);
    return {
      ok: false,
      message: hasTarget ? `This profile’s ${type} list is currently unavailable.`
        : lastResponse?.data?.message || `Server error (${lastResponse?.status}).`,
    };
  } catch (err) {
    console.error('[AuthAPI.getFollowList] Error:', err);
    return { ok: false, isNetwork: true, message: 'Network error.' };
  }
};

// ✅ NEW: token-required JSON call (POST / PUT / DELETE) — Comment Interaction APIs ke liye
const authedJSON = async (method, endpoint, body = null) => {
  const token = await getAuthToken();
  if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetchWithDebug(
    endpoint,
    { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) },
    body
  );
  if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status, data: res.data || {} };
  if (res.status === 401) return { ok: false, status: res.status, isAuth: true, message: 'Session expired.' };
  if (res.status === 404) return { ok: false, status: res.status, notFound: true, message: apiErrorMessage(404, res.data) };
  return { ok: false, status: res.status, contentType: res.contentType, message: apiErrorMessage(res.status, res.data), errors: res.data?.errors };
};

// ─────────────────────────────────────────────────────────
// AUTH API
// ─────────────────────────────────────────────────────────
// ── News upload helpers (video size / timeout) ──────────────────────────
// true / 1 / '1' / 'true' => '1', baaki sab (false, 0, '0', null, undefined) => '0'
// Ads video limit: 10 MB (backend limit) — message sab jagah ek hi
const AD_VIDEO_MAX_BYTES = 10 * 1024 * 1024;
const AD_VIDEO_TOO_LARGE_MSG = 'This video is larger than 10 MB. Please add a video under 10 MB.';
// Server error aaye aur video bhej rahe the: size bada/anjaan ho to saaf English message do (generic "server error" nahi)
const videoUploadFailureMessage = async (video, fallbackMessage) => {
  let bytes = 0;
  try { bytes = Number(await getFileSize(video)) || 0; } catch { bytes = 0; }
  if (bytes > AD_VIDEO_MAX_BYTES) return AD_VIDEO_TOO_LARGE_MSG;
  if (!bytes) return 'The server could not accept this video. It may be larger than 10 MB. Please add a video under 10 MB.';
  // ✅ FIX: 10 MB ke andar hai phir bhi server ne reject kiya (server ki upload limit kam) — "Server error" nahi, size wala reason do
  return `This video (${(bytes / (1024 * 1024)).toFixed(1)} MB) is too large for the server to accept. Please add a smaller video.`;
};
// ✅ FIX: server ka size wala message ("server error", "must not be greater than 10240 kilobytes" etc.)
// toast me nahi dikhana — video/image ka size problem ho to apna saaf English message do.
const AD_IMAGE_TOO_LARGE_MSG = 'This image is too large. Please add an image under 5 MB.';
const adMediaSizeMessage = (status, data, hasVideo) => {
  const errors = data?.errors || {};
  const mediaKeys = Object.keys(errors).filter((k) => /^(video|image|images|media|file)(\.\d+)?$/i.test(k));
  const text = [data?.message, ...Object.values(errors).flat()].filter(Boolean).join(' ');
  const sizeWords = /(size|large|big|greater|exceed|max|kilobyte|megabyte|\bkb\b|\bmb\b|too long|payload|entity)/i.test(text);
  const isSizeProblem = status === 413 || (mediaKeys.length > 0 && sizeWords) || (hasVideo && sizeWords);
  if (!isSizeProblem) return '';
  return hasVideo ? AD_VIDEO_TOO_LARGE_MSG : AD_IMAGE_TOO_LARGE_MSG;
};
const toBinaryFlag = (value) => ([true, 1, '1', 'true'].includes(value) ? '1' : '0');

const NEWS_VIDEO_MAX_MB = 10;
const NEWS_VIDEO_MISSING_MSG = 'Video upload failed. Please select the video and try again.';
const NEWS_UPLOAD_TIMEOUT_MS = 120000; // 2 min
const NEWS_VIDEO_TOO_LARGE_MSG = `Video size is too large. Please post a video of ${NEWS_VIDEO_MAX_MB}MB or less.`;

const fetchWithTimeout = async (url, options = {}, timeoutMs = NEWS_UPLOAD_TIMEOUT_MS) => {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, controller ? { ...options, signal: controller.signal } : options);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const newsUploadErrorResult = (err, mediaType) => {
  const isVideo = Number(mediaType) === 2;
  const timedOut = err?.name === 'AbortError';
  if (isVideo) {
    return {
      ok: false,
      isNetwork: true,
      message: timedOut
        ? `Upload timed out. Your video may be too large. Please post a video of ${NEWS_VIDEO_MAX_MB}MB or less.`
        : `Video upload failed. Your video may be too large or your internet is slow. Please post a video of ${NEWS_VIDEO_MAX_MB}MB or less.`,
    };
  }
  return {
    ok: false,
    isNetwork: true,
    message: timedOut ? 'Upload timed out. Please check your internet and try again.' : 'Network error. Please check your internet connection.',
  };
};

// Video ke saath music / voice-over ke fields (backend final video process karta hai).
//   music_id / music_url : selected music     music_volume : 0..2
//   voice                : recorded audio     mute_original: 0 = original audio on, 1 = mute
const clampMusicVolume = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0.6;
  return Math.min(2, Math.max(0, n));
};

const appendAudioMix = async (formData, audioMix) => {
  if (!audioMix) return;
  const song = audioMix.music || findSongByFile(audioMix.musicId || audioMix.musicUrl || audioMix.musicTitle);
  // Bundled (local) songs ka id server ko nahi pata — unke liye sirf music_url bhejte hain.
  const isLocalSong = !audioMix.musicId || String(audioMix.musicId).startsWith('local-');
  if (audioMix.musicId && !isLocalSong) formData.append('music_id', String(audioMix.musicId));
  const remoteMusicUrl = song?.remoteUrl
    || (/^https?:/i.test(String(audioMix.musicUrl || '')) ? audioMix.musicUrl : null);
  // https link ho to wahi; bundled song ho to assets/music folder wala exact file name (e.g. 'nastelbom-breaking-news-513433.mp3')
  const musicUrlToSend = remoteMusicUrl || song?.file || (typeof audioMix.musicUrl === 'string' && !audioMix.musicUrl.startsWith('file:') && !audioMix.musicUrl.startsWith('blob:') ? audioMix.musicUrl : null);
  if (musicUrlToSend) formData.append('music_url', String(musicUrlToSend));
  if (audioMix.musicId || audioMix.musicUrl || musicUrlToSend) {
    formData.append('music_volume', String(clampMusicVolume(audioMix.musicVolume)));
  }
  // User ne original awaaz band ki ho (ya voice-over lagaya ho) tabhi 1; warna 0
  formData.append('mute_original', audioMix.muteOriginal ? '1' : '0');
  if (audioMix.voiceUri) {
    if (Platform.OS === 'web') {
      const blob = await fetch(audioMix.voiceUri).then((r) => r.blob());
      // Browser recordings are usually audio/webm (Chrome/Firefox) or audio/mp4 (Safari) — use the right extension
      const vType = String(blob.type || audioMix.voiceMime || '').toLowerCase();
      const vExt = vType.includes('webm') ? 'webm' : vType.includes('ogg') ? 'ogg' : vType.includes('wav') ? 'wav' : 'm4a';
      formData.append('voice', blob, `voice.${vExt}`);
    } else {
      formData.append('voice', { uri: audioMix.voiceUri, type: 'audio/mp4', name: 'voice.m4a' });
    }
  }
};

export const AuthAPI = {

  /**
   * Register a new user
   * POST /register
   * Body: firstname, middlename, lastname, phone, email, password, confirmed, referral_code
   */
  register: async (params = {}) => {
    try {
      const firstName = params.firstName || params.firstname || params.first_name || '';
      const middleName = params.middleName || params.middlename || params.middle_name || '';
      const lastName = params.lastName || params.lastname || params.last_name || '';
      const mobile = params.mobile || params.phone || '';
      const email = params.email || '';
      const password = params.password || '';
      const referralCode = params.referralCode || params.referral_code || '';
      const profileImage = params.profileImage || params.profile_image || '';
      const bio = params.bio || '';
      const otp = params.otp || '';

      // ✅ Location: district, state, taluka, village hamesha payload me jayenge
      const state = String(params.state || '').trim();
      const district = String(params.district || params.district_name || params.selectedDistrict || '').trim();
      const taluka = String(params.taluka || params.taluka_name || params.tehsil || '').trim();
      const village = String(params.village || params.village_name || '').trim();

      const stateId = params.stateId ?? params.state_id;
      const districtId = params.districtId ?? params.district_id;
      const talukaId = params.talukaId ?? params.taluka_id;
      const villageId = params.villageId ?? params.village_id;

      const payload = {
        firstname: String(firstName).trim(),
        middlename: String(middleName).trim(),
        lastname: String(lastName).trim(),
        phone: String(mobile).trim(),
        email: String(email).trim().toLowerCase(),
        password: password,
        confirmed: password,
        referral_code: String(referralCode).trim() || '',
        profile_image: profileImage || '',
        bio: String(bio).trim(),
        otp: String(otp || '').trim(),
        state: state,
        district: district,
        taluka: taluka,
        village: village,
      };

      if (stateId !== undefined && stateId !== null && stateId !== '') payload.state_id = String(stateId);
      if (districtId !== undefined && districtId !== null && districtId !== '') payload.district_id = String(districtId);
      if (talukaId !== undefined && talukaId !== null && talukaId !== '') payload.taluka_id = String(talukaId);
      if (villageId !== undefined && villageId !== null && villageId !== '') payload.village_id = String(villageId);

      const { status, data } = await postJSON('/register', payload);
      if (status === 200 || status === 201) {
        // Token save karo future requests ke liye
        const token =
          data?.token ||
          data?.access_token ||
          data?.authorization?.token ||
          data?.authorisation?.token ||
          data?.data?.token ||
          data?.data?.access_token ||
          data?.data?.authorization?.token ||
          data?.data?.authorisation?.token ||
          data?.bearer_token ||
          data?.data?.bearer_token ||
          null;
        await saveAuthToken(token);
        return {
          ok: true,
          data,
          token: token,
          user: data?.user || data?.data?.user || data?.data || null,
          message: data?.message || 'Registration successful!',
        };
      }

      if (status === 422) {
        const errors = data?.errors || {};
        const firstError =
          (errors.referral_code && errors.referral_code[0]) ||
          Object.values(errors).flat()[0] ||
          data?.message ||
          'Validation failed. Please check your details.';
        return { ok: false, status, message: firstError, errors, otpError: isOtpProblem(errors, firstError) };
      }

      return {
        ok: false,
        status,
        message: data?.message || `Server error (${status}). Please try again.`,
        errors: data?.errors || {},
        otpError: isOtpProblem(data?.errors, data?.message),
      };

    } catch (err) {
      console.error('[AuthAPI.register] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Login user
   * POST /login
   * Body: email, password
   */
  login: async ({ email, password }) => {
    try {
      const { status, data } = await postJSON('/login', {
        email: email.trim().toLowerCase(),
        password: password,
      });

      if (status === 200 || status === 201) {
        const token =
          data?.token ||
          data?.access_token ||
          data?.authorization?.token ||
          data?.authorisation?.token ||
          data?.data?.token ||
          data?.data?.access_token ||
          data?.data?.authorization?.token ||
          data?.data?.authorisation?.token ||
          data?.bearer_token ||
          data?.data?.bearer_token ||
          null;
        await saveAuthToken(token);
        return {
          ok: true,
          token: token,
          user: data?.user || data?.data?.user || data?.data || null,
          message: data?.message || 'Login successful!',
        };
      }

      // ✅ NEW: deleted account -> 422 + code 'account_deleted'
      if (data?.code === 'account_deleted') {
        return {
          ok: false,
          status,
          code: 'account_deleted',
          accountDeleted: true,
          message: data?.message || 'Your account is deleted. Reactivate it to continue.',
        };
      }

      return {
        ok: false,
        status,
        code: data?.code || null,
        message: data?.message || 'Invalid credentials.',
      };
    } catch (err) {
      console.error('[AuthAPI.login] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * ✅ Account Delete (login zaroori)
   * POST /account   Body: { password }
   * (DELETE method shared hosting/WAF par 403 deta tha, isliye backend ne POST diya hai.)
   * Success par local token + user data clear hota hai. Logout API call NAHI karni (server token band kar deta hai).
   * Return: { ok } | { ok:false, isAuth } | { ok:false, forbidden } | { ok:false, errors, passwordError } | { ok:false, isNetwork }
   */
  deleteAccount: async ({ password }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await fetchWithDebug('/account', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ password }),
      });

      if (status === 200 || status === 204) {
        await clearLocalSession();
        return {
          ok: true,
          message: data?.message || 'Your account has been deleted. You can reactivate it anytime by logging in again.',
        };
      }
      if (status === 401) {
        await clearLocalSession();
        return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      }
      if (status === 403) {
        return { ok: false, forbidden: true, message: data?.message || 'This account cannot be deleted.' };
      }
      if (status === 422) {
        const errors = data?.errors || {};
        const passwordError = Array.isArray(errors.password) ? errors.password[0] : (errors.password || '');
        const firstError = passwordError || Object.values(errors).flat()[0] || data?.message || 'Please check the entered details.';
        return { ok: false, status, errors, passwordError: passwordError || '', message: firstError };
      }
      if (status === 429) {
        return { ok: false, status, message: 'Too many attempts. Please try again in a minute.' };
      }
      return { ok: false, status, message: data?.message || `Server error (${status}). Please try again.` };
    } catch (err) {
      console.error('[AuthAPI.deleteAccount] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * ✅ NEW: Account Reactivate (PUBLIC — Authorization header MAT bhejo)
   * POST /account/reactivate   Body: { email, password }
   * 200 -> login jaisa response { message, user, profile, authorization: { token } } — token save hota hai.
   */
  reactivateAccount: async ({ email, password }) => {
    try {
      // Direct fetch: publicRequest/postJSON token attach kar sakte hain, yahan nahi chahiye
      const { status, data } = await fetchWithDebug('/account/reactivate', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: String(email || '').trim().toLowerCase(),
          password,
        }),
      });

      if (status === 200 || status === 201) {
        const token =
          data?.token ||
          data?.access_token ||
          data?.authorization?.token ||
          data?.authorisation?.token ||
          data?.data?.token ||
          data?.data?.access_token ||
          data?.data?.authorization?.token ||
          data?.data?.authorisation?.token ||
          data?.bearer_token ||
          data?.data?.bearer_token ||
          null;
        await saveAuthToken(token);
        return {
          ok: true,
          token,
          user: data?.user || null,
          profile: data?.profile || null,
          message: data?.message || 'Your account has been reactivated.',
        };
      }
      if (status === 422) {
        const errors = data?.errors || {};
        const emailError = Array.isArray(errors.email) ? errors.email[0] : (errors.email || '');
        const firstError = emailError || Object.values(errors).flat()[0] || data?.message || 'Unable to reactivate account.';
        return { ok: false, status, errors, message: firstError };
      }
      if (status === 429) {
        return { ok: false, status, rateLimited: true, message: 'Too many attempts. Please try again after 1 minute.' };
      }
      return { ok: false, status, message: data?.message || `Server error (${status}). Please try again.` };
    } catch (err) {
      console.error('[AuthAPI.reactivateAccount] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Forgot Password — Step 1: Request OTP
   * POST /forgot-password/request-otp
   * Body: email
   */
  requestForgotOTP: async ({ email }) => {
    try {
      const { status, data } = await postFormData('/forgot-password/request-otp', {
        email: email.trim().toLowerCase(),
      });

      if (status === 200 || status === 201) {
        return { ok: true, message: data?.message || 'OTP sent successfully!', data };
      }

      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Invalid email address.';
        return { ok: false, message: firstError, errors };
      }

      return { ok: false, message: data?.message || `Server error (${status}). Please try again.` };
    } catch (err) {
      console.error('[AuthAPI.requestForgotOTP] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Forgot Password — Step 2: Verify OTP
   * POST /forgot-password/verify-otp
   * Body: email, otp
   */
  verifyForgotOTP: async ({ email, otp }) => {
    try {
      const { status, data } = await postFormData('/forgot-password/verify-otp', {
        email: email.trim().toLowerCase(),
        otp: String(otp).trim(),
      });

      if (status === 200 || status === 201) {
        return {
          ok: true,
          message: data?.message || 'OTP verified successfully!',
          resetToken: data?.reset_token || data?.token || null,
          data,
        };
      }

      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Invalid or expired OTP.';
        return { ok: false, message: firstError, errors };
      }

      return { ok: false, message: data?.message || 'Invalid or expired OTP. Please try again.' };
    } catch (err) {
      console.error('[AuthAPI.verifyForgotOTP] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Registration — Step 1: email par OTP bhejo
   * POST /register/request-otp
   * Body: email
   */
  requestRegisterOTP: async ({ email }) => {
    try {
      const { status, data } = await postJSON('/register/request-otp', {
        email: String(email || '').trim().toLowerCase(),
      });

      if (status === 200 || status === 201) {
        return { ok: true, message: data?.message || 'OTP sent to your email.', data };
      }

      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Invalid email address.';
        return { ok: false, status, message: firstError, errors };
      }

      if (status === 429) {
        return { ok: false, status, message: data?.message || 'Too many attempts. Please wait a moment and try again.' };
      }

      return { ok: false, status, message: data?.message || `Server error (${status}). Please try again.` };
    } catch (err) {
      console.error('[AuthAPI.requestRegisterOTP] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Registration — Step 2: OTP verify karo
   * POST /register/verify-otp
   * Body: email, otp   (verified OTP hi baad me /register me bhejna hai)
   */
  verifyRegisterOTP: async ({ email, otp }) => {
    try {
      const { status, data } = await postJSON('/register/verify-otp', {
        email: String(email || '').trim().toLowerCase(),
        otp: String(otp || '').trim(),
      });

      if (status === 200 || status === 201) {
        return { ok: true, message: data?.message || 'Email verified successfully!', data };
      }

      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Invalid or expired OTP.';
        return { ok: false, status, message: firstError, errors };
      }

      if (status === 429) {
        return { ok: false, status, message: data?.message || 'Too many attempts. Please wait a moment and try again.' };
      }

      return { ok: false, status, message: data?.message || 'Invalid or expired OTP. Please try again.' };
    } catch (err) {
      console.error('[AuthAPI.verifyRegisterOTP] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Forgot Password — Step 3: Reset Password
   * POST /forgot-password/reset-password
   * Body: email, otp, password
   */
  resetPassword: async ({ email, otp, password }) => {
    try {
      const { status, data } = await postFormData('/forgot-password/reset-password', {
        email: email.trim().toLowerCase(),
        otp: String(otp).trim(),
        password: password,
      });

      if (status === 200 || status === 201) {
        return { ok: true, message: data?.message || 'Password reset successfully!', data };
      }

      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Reset failed. Please try again.';
        return { ok: false, message: firstError, errors };
      }

      return { ok: false, message: data?.message || `Server error (${status}). Please try again.` };
    } catch (err) {
      console.error('[AuthAPI.resetPassword] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Update State / District / Taluka / Village
   * POST /state
   * Headers: Authorization: Bearer {token}
   * Body: state, district, taluka, village, state_id, district_id, taluka_id, village_id
   */
  updateState: async (params = {}, tokenOverride = null) => {
    try {
      const token = tokenOverride || params?.token || await getAuthToken();
      if (!token) {
        return { ok: false, isAuth: true, message: 'Not logged in.' };
      }

      const state = String(params?.state || '').trim();
      const district = String(params?.district || '').trim();
      const taluka = String(params?.taluka || '').trim();
      const village = String(params?.village || '').trim();

      const fields = {
        state,
        district,
        taluka,
        village,
      };

      const stateId = params?.state_id || params?.stateId;
      const districtId = params?.district_id || params?.districtId;
      const talukaId = params?.taluka_id || params?.talukaId;
      const villageId = params?.village_id || params?.villageId;
      if (stateId) fields.state_id = stateId;
      if (districtId) fields.district_id = districtId;
      if (talukaId) fields.taluka_id = talukaId;
      if (villageId) fields.village_id = villageId;

      let { status, data } = await postFormData('/state', fields, token);

      // Fallback: agar backend content-type application/json prefer karta ho
      if (status === 422 || status === 400 || status === 415) {
        const jsonRetry = await postJSON('/state', fields, token);
        if (jsonRetry.status === 200 || jsonRetry.status === 201) {
          status = jsonRetry.status;
          data = jsonRetry.data;
        }
      }

      if (status === 200 || status === 201) {
        return { ok: true, message: data?.message || 'Location updated successfully!', data };
      }

      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }

      if (status === 401) {
        return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      }

      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.updateState] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Get User State / District / Taluka / Village
   * GET /state
   * Headers: Authorization: Bearer {token}
   */
  getState: async (tokenOverride = null) => {
    try {
      const token = tokenOverride || await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await getJSON('/state', token);
      if (status === 200 || status === 201) {
        return { ok: true, data: data?.data || data?.state || data };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getState] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ── PROFILE API ────────────────────────────────────────

  /**
   * Get current user profile
   * GET /profile
   */
  getProfile: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await getJSON('/profile', token);

      if (status === 200 || status === 201) {
        return { ok: true, user: data?.user || data?.data || data };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || 'Unable to fetch profile.' };
    } catch (_err) {
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getPublicProfileById: async (id) => {
    try {
      const token = await getAuthToken().catch(() => null);
      const { status, data } = await getJSON(`/profile/${id}`, token);
      if (status === 200) {
        const prof = data?.profile || data?.user || data?.data || data;
        return { ok: true, profile: prof };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getPublicProfileById] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Upload profile image (first time)
   * POST /profile  (form-data: profile_image)
   */
  uploadProfileImage: async (imageUri) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const formData = new FormData();

      if (Platform.OS === 'web') {
        // Web: base64 uri ko Blob mein convert karo
        const response = await fetch(imageUri);
        const blob = await response.blob();
        formData.append('profile_image', blob, 'profile.jpg');
      } else {
        // Native: file uri directly
        formData.append('profile_image', {
          uri: imageUri,
          type: 'image/jpeg',
          name: 'profile.jpg',
        });
      }

      const res = await fetch(`${BASE_URL}/profile`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          // Content-Type: multipart/form-data - intentionally omit, browser sets boundary
        },
        body: formData,
      });

      const json = await res.json();
      if (res.status === 200 || res.status === 201) {
        return { ok: true, data: json, imageUrl: json?.profile_image || json?.data?.profile_image || '' };
      }
      if (res.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: json?.message || 'Upload failed.' };
    } catch (_err) {
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Update profile image
   * POST /profile/image  (form-data: profile_image)
   */
  updateProfileImage: async (imageUri) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const formData = new FormData();

      if (Platform.OS === 'web') {
        const response = await fetch(imageUri);
        const blob = await response.blob();
        formData.append('profile_image', blob, 'profile.jpg');
      } else {
        formData.append('profile_image', {
          uri: imageUri,
          type: 'image/jpeg',
          name: 'profile.jpg',
        });
      }

      const res = await fetch(`${BASE_URL}/profile/image`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      const json = await res.json().catch(() => null);
      if (res.status === 200 || res.status === 201) {
        const profile = json?.user?.profile || json?.profile || json?.data?.profile || json?.data || json;
        const pendingImageUrl = profile?.pending_profile_image_url || '';
        const requiresApproval = json?.requires_approval ?? Boolean(pendingImageUrl || profile?.pending_profile_image);
        clearApiGetCache('/profile');
        return {
          ok: true,
          data: json,
          pendingImageUrl,
          pendingImagePath: profile?.pending_profile_image ?? null,
          requiresApproval,
          imageUrl: profile?.profile_image_url || profile?.profile_image || '',
          profileUpdateStatus: profile?.profile_update_status ?? null,
          message: json?.message || (requiresApproval ? 'Your profile photo is pending admin approval.' : 'Profile photo updated.'),
          // Har successful upload par backend profile_image_change_count badhata hai
          imageChangeCount: (profile?.profile_image_change_count ?? json?.profile_image_change_count ?? null),
        };
      }
      if (res.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      // ✅ Free photo change use ho chuka ho to backend 402/403/limit code bhejta hai
      const rawErrMsg = String(json?.errors?.profile_image?.[0] || json?.message || json?.error || '').trim();
      const isLimitErr = res.status === 402
        || json?.code === 'photo_change_limit'
        || (res.status === 403 && /limit|photo|image|subscription|already|once|purchase/i.test(rawErrMsg))
        || /photo_change_limit|subscription.*required|free photo.*used|only once|already.*(changed|updated)/i.test(rawErrMsg);
      if (isLimitErr) {
        return {
          ok: false,
          needsSubscription: true,
          code: json?.code || 'photo_change_limit',
          message: rawErrMsg || 'Free photo change already used. Take a Role or Membership subscription to change your profile photo again.',
        };
      }
      return { ok: false, status: res.status, message: json?.errors?.profile_image?.[0] || json?.message || `Update failed (${res.status}).` };
    } catch (_err) {
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Update profile text fields
  /**
   * Update profile text fields — backend ye pending-approval flow khud handle karta hai:
   * phone/bio turant overwrite nahi hote, pending_phone/pending_bio me chale jaate hain
   * jab tak admin approve na kare.
   * POST /profile  (form-data: phone, bio)
   */
  updateProfile: async ({ name, email, phone, bio }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const formData = new FormData();
      if (name !== undefined) formData.append('name', name || '');
      if (email !== undefined) formData.append('email', email || '');
      if (phone !== undefined) formData.append('phone', phone || '');
      if (bio !== undefined) formData.append('bio', bio || '');

      const res = await fetch(`${BASE_URL}/profile`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      const json = await res.json();
      if (res.status === 200 || res.status === 201) {
        const profile = json?.user?.profile || json?.profile || json?.data?.profile || json?.data || json;
        return { ok: true, profile };
      }
      if (res.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (res.status === 422) {
        const errors = json?.errors || {};
        const firstError = Object.values(errors).flat()[0] || json?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: json?.message || 'Update failed.' };
    } catch (_err) {
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ── REFERRAL API ────────────────────────────────────────

  /**
   * Get referral summary for current user
   * GET /referrals (no params needed — backend reads current user from token)
   * Headers: Authorization: Bearer {token}
   */
  getReferrals: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await getJSON('/referral', token);

      if (status === 200 || status === 201) {
        return { ok: true, data };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getReferrals] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ── NEWS API ────────────────────────────────────────────

  /**
   * Create News
   * POST /news
   * Body (form-data): tittle, sub_tittle, description, report_type, media_type, media (file)
   * Headers: Authorization: Bearer {token}
   * media_type: 0 = None, 1 = Image, 2 = Video, 3 = File  (confirm with backend if unsure)
   */



  // ─────────────────────────────────────────────────────────
  // ROLE SUBSCRIPTION API
  // ─────────────────────────────────────────────────────────

  /**
   * Create Razorpay order for Role Subscription
   * POST /role-subscriptions/purchase
   * Body: { plan_id }
   */
  purchaseRoleSubscription: async ({ planId, isPremium = false, state = '', district = '', taluka = '', village = '' }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      // ✅ NEW: backend ab sirf seat ka display-naam nahi, balki designation_id
      // (STATE_SEAT_ROLES ka id / role_id) aur poori applicable location
      // (state/district/taluka/village) bhi paayega — isi se woh seat ko
      // uski exact location par lock/unlock kar sakega.
      // ✅ Seat Lock: Premium plan par seat lock nahi hota — sirf plan_id bhejo.
      // Role plan par state (required) + district/taluka/village (optional, beech me gap nahi).
      // Purana `state_seat` param hata diya — naya code sirf `state` use karta hai.
      const body = { plan_id: planId };
      if (!isPremium) {
        body.state = state;
        if (district) body.district = district;
        if (taluka && district) body.taluka = taluka;
        if (village && taluka && district) body.village = village;
      }
      const { status, data } = await postJSON('/role-subscriptions/purchase', body, token);

      if (status === 200 || status === 201) {
        // seat.reserved_until se 15-min countdown dikha sakte ho (Premium par seat = null)
        return { ok: true, razorpay: data?.razorpay, seat: data?.seat || null, message: data?.message };
      }
      // ✅ 409 seat_unavailable — seat kisi aur ke paas hai. Razorpay MAT kholo.
      if (status === 409) {
        return {
          ok: false,
          seatUnavailable: true,
          code: data?.code || 'seat_unavailable',
          message: data?.message || 'This seat is already taken. Please choose another location.',
        };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.purchaseRoleSubscription] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Verify Role Subscription Payment
   * POST /role-subscriptions/payment/verify
   */
  verifyRoleSubscriptionPayment: async ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await postJSON('/role-subscriptions/payment/verify', {
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature,
      }, token);

      if (status === 200 || status === 201) {
        return { ok: true, data };
      }
      // ✅ 409 seat_unavailable — payment ho gaya par 15 min ke baad seat kisi aur ko mil chuki.
      // Backend refund try karta hai. "Subscription active" MAT dikhao.
      if (status === 409) {
        return {
          ok: false,
          seatUnavailable: true,
          code: data?.code || 'seat_unavailable',
          message: data?.message || 'This seat was taken by someone else before your payment completed. A refund will be initiated.',
        };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, status, message: data?.message || `Payment verification failed (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.verifyRoleSubscriptionPayment] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error during verification.' };
    }
  },

  /**
   * ✅ NEW: Role Subscription payment fail / cancel
   * POST /role-subscriptions/payment/failed
   * Isse reserved seat turant release hoti hai (warna 15 min hold rehti hai).
   */
  markRoleSubscriptionPaymentFailed: async ({ razorpay_order_id, error_code, error_description }) => {
    try {
      const token = await getAuthToken();
      const { status, data } = await postJSON('/role-subscriptions/payment/failed', {
        razorpay_order_id,
        error_code,
        error_description,
      }, token);
      return { ok: status === 200 || status === 201, data, message: data?.message };
    } catch (err) {
      console.error('[AuthAPI.markRoleSubscriptionPaymentFailed] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },
  /**
    * Get all available Role Subscription Plans
    * GET /role-subscription-plans
    * Headers: Authorization: Bearer {token}
    */
  getRoleSubscriptionPlans: async (userId, loc = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const numericUserId = Number(userId);
      const qs = [];
      if (Number.isFinite(numericUserId) && numericUserId > 0) qs.push(`user_id=${numericUserId}`);
      // ✅ chuni hui location -> backend is_sold isi location ke hisaab se dega
      if (loc.state) {
        qs.push(`state=${encodeURIComponent(loc.state)}`);
        if (loc.district) qs.push(`district=${encodeURIComponent(loc.district)}`);
        if (loc.district && loc.taluka) qs.push(`taluka=${encodeURIComponent(loc.taluka)}`);
        if (loc.district && loc.taluka && loc.village) qs.push(`village=${encodeURIComponent(loc.village)}`);
      }
      const endpoint = qs.length
        ? `/role-subscription-plans?${qs.join('&')}`
        : '/role-subscription-plans';

      let { status, data } = await getJSON(endpoint, token);

      const pickList = (d) => (Array.isArray(d)
        ? d
        : (d?.role_subscription_plans || d?.data || d?.plans || d?.subscription_plans || []));

      if (status === 200 || status === 201) {
        let rawList = pickList(data);

        // ✅ FIX: agar user_id ke saath list khaali aayi, to bina user_id dobara try karo
        if ((!rawList || rawList.length === 0) && endpoint.includes('user_id=')) {
          const retry = await getJSON('/role-subscription-plans', token);
          if (retry.status === 200 || retry.status === 201) {
            rawList = pickList(retry.data);
          }
        }

        return { ok: true, plans: rawList || [] };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getRoleSubscriptionPlans] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },
  /**
     * Get Ad Subscription Plans (public route)
     * GET /subscription-plans
     * ⚠️ ASSUMPTION: exact wrapper key backend se confirm nahi hai abhi —
     * isliye common patterns (data / subscription_plans / plans) try kiye hain.
     * Console log check karke agar mismatch ho to yahan key fix karenge.
     */
  getAdSubscriptionPlans: async () => {
    try {
      const { status, data } = await getJSON('/subscription-plans');
      if (status === 200 || status === 201) {
        const rawList = Array.isArray(data)
          ? data
          : (data?.subscription_plans || data?.data || data?.plans || []);
        return { ok: true, plans: rawList };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getAdSubscriptionPlans] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Get current user's Role Subscription (Backend Sync)
   * GET /my-role-subscriptions
   * Headers: Authorization: Bearer {token}
   */

  getMyRoleSubscriptions: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await getJSON('/my-role-subscriptions', token);

      if (status === 200 || status === 201) {
        return { ok: true, subscriptions: data?.data || data?.subscriptions || data };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getMyRoleSubscriptions] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Get current user's ALL subscriptions (combined — role/quiz/ecom/ads)
   * GET /my-subscriptions
   * Headers: Authorization: Bearer {token}
   */
  getMySubscriptions: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await getJSON('/my-subscriptions', token);

      if (status === 200 || status === 201) {
        const raw = data?.data || data?.subscriptions || data;
        return { ok: true, subscriptions: Array.isArray(raw) ? raw : (raw ? [raw] : []) };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getMySubscriptions] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },


  // ─────────────────────────────────────────────────────────
  // ID CARD — verification_url + qr_payload (backend se)
  // ─────────────────────────────────────────────────────────

  /**
   * GET /id-cards   (Authorization: Bearer <login-token>)
   * Response: { id_cards: [{ id, id_number, verification_url, qr_payload }] }
   */
  getIdCards: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await getJSON('/id-cards', token);
      if (status === 200) {
        const raw = data?.id_cards || data?.data || data?.id_card || [];
        return { ok: true, idCards: Array.isArray(raw) ? raw : (raw ? [raw] : []) };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getIdCards] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * POST /id-cards   Body: { subscription_id }
   * Card na ho tabhi call hota hai. Response me bhi verification_url + qr_payload aate hain.
   */
  createIdCard: async ({ subscriptionId }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await postJSON('/id-cards', { subscription_id: subscriptionId }, token);
      if (status === 200 || status === 201) {
        const card = data?.id_card || data?.data || data;
        return { ok: true, idCard: card };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.createIdCard] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * PUBLIC verify — verification_url ko seedha hit karo.
   * ⚠️ Yahan Authorization header JAAN-BUJHKE nahi bheja jaata (login JWT kabhi nahi).
   * Valid: { verified: true, status: 'active' } | Invalid: { verified: false }
   */
  verifyIdCard: async (verificationUrl) => {
    try {
      const res = await fetch(String(verificationUrl), { method: 'GET', headers: { Accept: 'application/json' } });
      const data = await res.json().catch(() => ({}));
      return { ok: true, verified: data?.verified === true, status: data?.status || null, data };
    } catch (err) {
      console.error('[AuthAPI.verifyIdCard] Error:', err);
      return { ok: false, isNetwork: true, verified: false };
    }
  },

  // ─────────────────────────────────────────────────────────
  // ADS SUBSCRIPTION — ORDER CREATE + VERIFY
  // ─────────────────────────────────────────────────────────
  createAdSubscriptionOrder: async ({ planId }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await postJSON('/subscription-plans/purchase', {
        plan_id: planId,
      }, token);

      if (status === 200 || status === 201) {
        return { ok: true, razorpay: data?.razorpay, message: data?.message };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.createAdSubscriptionOrder] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ─────────────────────────────────────────────────────────
  // ECOM SUBSCRIPTION — ORDER CREATE
  // POST /ecom-subscriptions/purchase (route khud type='ecom' set karta hai,
  // body mein sirf plan_id chahiye — type bhejne ki zaroorat nahi)
  // ─────────────────────────────────────────────────────────
  createEcomSubscriptionOrder: async ({ planId }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await postJSON('/ecom-subscriptions/purchase', {
        plan_id: Number(planId),
      }, token);
      if (status === 200 || status === 201) {
        return { ok: true, razorpay: data?.razorpay, message: data?.message };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.createEcomSubscriptionOrder] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ─────────────────────────────────────────────────────────
  // ADS / ECOM — SHARED VERIFY
  // POST /subscriptions/payment/verify
  // ─────────────────────────────────────────────────────────
  verifySubscriptionPayment: async ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await postJSON('/subscriptions/payment/verify', {
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature,
      }, token);

      if (status === 200 || status === 201) {
        return { ok: true, data };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Payment verification failed (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.verifySubscriptionPayment] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error during verification.' };
    }
  },

  // ─────────────────────────────────────────────────────────
  // COMMON — PAYMENT FAILED (sab plan types ke liye)
  // POST /subscriptions/payment/failed
  // ─────────────────────────────────────────────────────────
  markSubscriptionPaymentFailed: async ({ razorpay_order_id, error_code, error_description }) => {
    try {
      const token = await getAuthToken();
      const { status, data } = await postJSON('/subscriptions/payment/failed', {
        razorpay_order_id,
        error_code,
        error_description,
      }, token);

      return { ok: status === 200 || status === 201, data, message: data?.message };
    } catch (err) {
      console.error('[AuthAPI.markSubscriptionPaymentFailed] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ─────────────────────────────────────────────────────────
  // NEWS API
  // ─────────────────────────────────────────────────────────
  // Public quiz-type lists used by the certification screen.
  getQuizType: async (type, subject, difficulty) => {
    try {
      const allowedTypes = ['practice', 'training', 'exam'];
      if (!allowedTypes.includes(type)) return { ok: false, message: 'Invalid quiz type.' };
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Please login to view quizzes.' };
      const qs = new URLSearchParams();
      if (subject) qs.append('subject', subject);
      if (difficulty && type === 'practice') qs.append('difficulty', difficulty);
      const query = qs.toString() ? `?${qs.toString()}` : '';
      const { status, data } = await getJSON(`/quiz-types/${type}${query}`, token);
      if (status === 200 || status === 201) {
        const raw = data?.quiz_type || data?.data || data?.quizzes || data?.quiz_types || data;
        const allQuizzes = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : []);
        // ✅ FIX: backend se "test_type" number aata hai: 1 = practice, 2 = training, 3 = exam.
        // Backend kabhi kabhi teeno type ek hi list me bhej deta hai, isliye yahan
        // sirf wahi quizzes rakho jinka test_type selected type se match karta hai.
        // Agar item me test_type hai hi nahi to usko filter nahi karte (purana behaviour).
        const TEST_TYPE_ID = { practice: 1, training: 2, exam: 3 };
        const TEST_TYPE_NAME = { practice: 1, training: 2, exam: 3 };
        const wanted = TEST_TYPE_ID[type];
        const quizzes = allQuizzes.filter((q) => {
          const rawType = q?.test_type ?? q?.testType;
          if (rawType === undefined || rawType === null || rawType === '') return true;
          const asNumber = Number(rawType);
          if (Number.isFinite(asNumber)) return asNumber === wanted;
          const asName = String(rawType).trim().toLowerCase();
          return TEST_TYPE_NAME[asName] === wanted;
        });
        return { ok: true, quizzes };
      }
      if (status === 401) return { ok: false, isAuth: true, message: data?.message || 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getQuizType] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getPracticeQuizzes: async (subject, difficulty) => AuthAPI.getQuizType('practice', subject, difficulty),
  getTrainingQuizzes: async (subject) => AuthAPI.getQuizType('training', subject),
  getExamQuizzes: async (subject) => AuthAPI.getQuizType('exam', subject),

  // Full quiz attempt history for the logged-in user — used by the "My Attempts" screen.
  // GET /quiz/history?user_id=<id>
  getQuizHistory: async (userId) => {
    try {
      const numericUserId = Number(userId);
      if (!Number.isFinite(numericUserId) || numericUserId <= 0) {
        return { ok: false, message: 'Unable to identify your account. Please re-login.' };
      }
      const token = await getAuthToken();
      // ✅ quiz_type=exam bhejna hai (My Attempts/Certificate flow sirf Exam type
      // attempts ke liye history maangta hai).
      const { status, data } = await getJSON(`/quiz/history?user_id=${numericUserId}&quiz_type=exam`, token);
      if (status === 200 || status === 201) {
        const raw = data?.data || data?.history || data?.quizzes || data;
        const history = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : []);
        return { ok: true, history };
      }
      if (status === 401) return { ok: false, isAuth: true, message: data?.message || 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getQuizHistory] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },
  // Quiz attempt endpoints. These accept the same optional bearer token used by
  // the rest of the app, while still working with the backend's user_id payload.


  startQuiz: async ({ userId, quizTypeId, subject, difficulty }) => {
    try {
      const numericUserId = Number(userId);
      const numericQuizTypeId = Number(quizTypeId);

      if (!Number.isFinite(numericUserId) || numericUserId <= 0) {
        return { ok: false, message: 'Unable to identify your account. Please re-login.' };
      }
      if (!Number.isFinite(numericQuizTypeId) || numericQuizTypeId <= 0) {
        return { ok: false, message: 'Invalid quiz. Please go back and select a quiz again.' };
      }
      const token = await getAuthToken();
      const payload = {
        user_id: numericUserId,
        quiz_type_id: numericQuizTypeId,
      };
      if (subject) payload.subject = subject;
      if (difficulty) payload.difficulty = difficulty;

      const { status, data } = await postJSON('/quiz/start', payload, token);
      console.log('[startQuiz RAW]', JSON.stringify(data));
      if (status === 200 || status === 201) {
        const payload = data?.data || data;
        return { ok: true, attempt: payload, attemptId: payload?.attempt_id || payload?.id };
      }
      if (status === 401) return { ok: false, isAuth: true, message: data?.message || 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.startQuiz] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },
  submitQuiz: async ({ attemptId, answers }) => {
    try {
      const numericAttemptId = Number(attemptId);
      if (!Number.isFinite(numericAttemptId) || numericAttemptId <= 0) {
        return { ok: false, message: 'Invalid quiz attempt. Please restart the quiz.' };
      }
      if (!Array.isArray(answers) || answers.length === 0) {
        return { ok: false, message: 'No answers to submit.' };
      }

      const token = await getAuthToken();
      const { status, data } = await postJSON('/quiz/submit', {
        attempt_id: numericAttemptId,
        answers,
      }, token);
      if (status === 200 || status === 201) return { ok: true, result: data?.data || data };
      if (status === 401) return { ok: false, isAuth: true, message: data?.message || 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.submitQuiz] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },
  getQuizResult: async (attemptId) => {
    try {
      const token = await getAuthToken();
      const { status, data } = await getJSON(`/quiz/result/${attemptId}`, token);
      if (status === 200 || status === 201) return { ok: true, result: data?.data || data };
      if (status === 401) return { ok: false, isAuth: true, message: data?.message || 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getQuizResult] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },


  // ─────────────────────────────────────────────────────────
  // QUIZ SUBSCRIPTION API
  // ─────────────────────────────────────────────────────────

  /**
   * Get all active Quiz Subscription Plans (public route)
   * GET /quiz-subscription-plans
   */
  getQuizSubscriptionPlans: async () => {
    try {
      const { status, data } = await getJSON('/quiz-subscription-plans');
      if (status === 200 || status === 201) {
        const rawList = Array.isArray(data)
          ? data
          : (data?.quiz_subscription_plans || data?.data || data?.plans || []);
        return { ok: true, plans: rawList };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getQuizSubscriptionPlans] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Create Razorpay order for Quiz Subscription
   * POST /quiz-subscriptions/purchase
   * Body: { plan_id }
   */
  purchaseQuizSubscription: async ({ planId }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await postJSON('/quiz-subscriptions/purchase', {
        plan_id: planId,
      }, token);

      if (status === 200 || status === 201) {
        return { ok: true, razorpay: data?.razorpay, message: data?.message };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.purchaseQuizSubscription] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Verify Quiz Subscription Payment
   * POST /quiz-subscriptions/payment/verify
   */
  verifyQuizSubscriptionPayment: async ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await postJSON('/quiz-subscriptions/payment/verify', {
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature,
      }, token);

      if (status === 200 || status === 201) return { ok: true, data };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Payment verification failed (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.verifyQuizSubscriptionPayment] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error during verification.' };
    }
  },

  /**
   * Get current user's Quiz Subscriptions
   * GET /my-quiz-subscriptions
   */
  getMyQuizSubscriptions: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await getJSON('/my-quiz-subscriptions', token);
      if (status === 200 || status === 201) {
        return { ok: true, subscriptions: data?.data || data?.subscriptions || data };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getMyQuizSubscriptions] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },
  /**
   * Quiz payment fail / cancel
   * POST /quiz-subscriptions/payment/failed
   * Body: { razorpay_order_id, error_code, error_description }
   */
  markQuizSubscriptionPaymentFailed: async ({ razorpay_order_id, error_code, error_description }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await postJSON('/quiz-subscriptions/payment/failed', {
        razorpay_order_id,
        error_code,
        error_description,
      }, token);
      return { ok: status === 200 || status === 201, data, message: data?.message };
    } catch (err) {
      console.error('[AuthAPI.markQuizSubscriptionPaymentFailed] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * User ki apni Payment History (Role / Ads / Ecom / Quiz — ek hi API)
   * GET /payment-history
   * Query (sab optional): module (role|ads|ecom|quiz), status (all|created|paid|failed),
   *                       from, to (YYYY-MM-DD), page, per_page (default 20, max 100)
   * user_id yahan kabhi nahi bhejte — backend token se user pehchanta hai.
   */
  getPaymentHistory: async (params = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const qs = new URLSearchParams();
      const allowed = ['module', 'status', 'from', 'to', 'page', 'per_page'];
      allowed.forEach((key) => {
        const v = params?.[key];
        if (v === undefined || v === null || v === '') return;
        if (v === 'all' && (key === 'module' || key === 'status')) return; // 'all' = default, bhejna zaroori nahi
        qs.append(key, String(v));
      });
      const query = qs.toString();
      const { status, data } = await getJSON(query ? `/payment-history?${query}` : '/payment-history', token);

      if (status === 200 || status === 201) {
        return {
          ok: true,
          items: Array.isArray(data?.data) ? data.data : [],
          meta: data?.meta || null,
          summary: data?.summary || null,
        };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getPaymentHistory] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  /**
   * Send invoice copy to user's email
   * POST /payment/send-invoice
   */
  sendInvoiceEmail: async ({ paymentId }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await postJSON('/payment/send-invoice', {
        payment_id: String(paymentId),
      }, token);
      if (status >= 200 && status < 300) {
        return { ok: true, message: data?.message || 'Invoice sent to your email successfully.' };
      }
      if (status === 404 && data?.code !== 'payment_not_found') {
        return { ok: false, status, message: 'Invoice email is unavailable. You can still download the PDF.' };
      }
      return { ok: false, status, message: data?.message || 'Could not send invoice email.' };
    } catch (err) {
      return { ok: false, message: err?.message || 'Network error.' };
    }
  },

  // getQuizHistory: async (userId) => {
  //   try {
  //     const token = await getAuthToken();
  //     // ✅ quiz_type=exam bhejna hai.
  //     const { status, data } = await getJSON(`/quiz/history?user_id=${encodeURIComponent(String(userId))}&quiz_type=exam`, token);
  //     if (status === 200 || status === 201) return { ok: true, history: data?.data || data?.history || data };
  //     if (status === 401) return { ok: false, isAuth: true, message: data?.message || 'Session expired. Please login again.' };
  //     return { ok: false, message: data?.message || `Server error (${status}).` };
  //   } catch (err) {
  //     console.error('[AuthAPI.getQuizHistory] Error:', err);
  //     return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
  //   }
  // },

  createNews: async ({
    type = 1, // 1 = News, 2 = Feed (Reel)
    title,
    subTitle = '',
    description,
    reportType,
    mediaType = 0,
    mediaUri = null,
    mediaName = 'media',
    mediaMime = '',
    extraImages = [],
    audioMix = null,
    useFrame = false,
    frameTemplate = '',
    frameMerged, // 1/0 (ya true/false) — na do to useFrame jaisa hi jaayega
    status = '',  // 'approved' bhejo to post bina admin approval ke seedha live hogi (Feed ke liye)
  }) => {
    try {
      console.log("Received mediaUri:", mediaUri);
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const isVideo = Number(mediaType) === 2;
      if (isVideo && !mediaUri) return { ok: false, message: NEWS_VIDEO_MISSING_MSG };

      const formData = new FormData();
      formData.append('type', String(Number(type) === 2 ? 2 : 1));
      // Feed post: admin approval nahi — seedha approved/publish
      if (status) {
        formData.append('status', String(status));
        formData.append('is_approved', '1');
      }
      formData.append('tittle', title || '');
      formData.append('title', title || '');
      formData.append('sub_tittle', subTitle || '');
      formData.append('sub_title', subTitle || '');
      formData.append('subtitle', subTitle || '');
      formData.append('description', description || '');
      formData.append('report_type', reportType || '');
      formData.append('media_type', String(mediaType));
      formData.append('use_frame', useFrame ? '1' : '0');
      // assets/frames wala exact file name (e.g. 'frame-glossy2.png') save hoga, id ('glossy2') ya label nahi
      formData.append('frame_template', useFrame ? getFrameTemplateName(frameTemplate || 'glossy2') : '');
      // ✅ frame_merged: 1 = frame pehle se video me burned hai, 0 = raw video (client overlay karega)
      formData.append('frame_merged', toBinaryFlag(frameMerged === undefined ? false : frameMerged));

      if (Platform.OS === 'web') {
        const parallelWebTasks = [];
        if (isVideo) {
          const blob = await (isIdbMediaUri(mediaUri)
            ? getIdbMediaBlob(mediaUri)
            : fetch(mediaUri).then((response) => response.ok ? response.blob() : null)
          ).catch(() => null);
          if (!blob?.size) return { ok: false, message: NEWS_VIDEO_MISSING_MSG };
          formData.append('media', blob, mediaName);
        } else if (mediaUri) {
          parallelWebTasks.push(
            fetch(mediaUri)
              .then((r) => r.blob())
              .then((blob) => {
                formData.append(Number(mediaType) === 1 ? 'images[]' : 'media', blob, mediaName);
              })
              .catch((err) => console.warn('[AuthApi.createNews] media blob fetch failed:', err))
          );
        }
        for (let i = 0; i < (extraImages || []).length; i += 1) {
          const uri = extraImages[i];
          if (!uri) continue;
          parallelWebTasks.push(
            fetch(uri)
              .then((r) => r.blob())
              .then((blob) => {
                formData.append('images[]', blob, `image_${i + 1}.jpg`);
              })
              .catch((err) => console.warn('[AuthApi.createNews] extra image blob fetch failed:', err))
          );
        }
        if (parallelWebTasks.length > 0) await Promise.all(parallelWebTasks);
      } else {
        if (mediaUri) {
          formData.append(Number(mediaType) === 1 ? 'images[]' : 'media', {
            uri: mediaUri,
            type: mediaMime || 'application/octet-stream',
            name: mediaName,
          });
        }
        for (let i = 0; i < (extraImages || []).length; i += 1) {
          const uri = extraImages[i];
          if (!uri) continue;
          formData.append('images[]', { uri, type: 'image/jpeg', name: `image_${i + 1}.jpg` });
        }
      }

      // music / voice / mute_original sirf video (media_type = 2) ke saath bhejte hain
      if (Number(mediaType) === 2) await appendAudioMix(formData, audioMix);

      // 🔎 DEBUG (sirf dev): FormData me kaun-kaun si file jaa rahi hai — 'media' dikhna chahiye (video ke liye)
      if (__DEV__) {
        try {
          const parts = [];
          if (typeof formData.getParts === 'function') {
            formData.getParts().forEach((pt) => parts.push(`${pt.fieldName}${pt.uri ? ' [file]' : pt.string !== undefined ? '' : ' [blob]'}`));
          } else if (typeof formData.entries === 'function') {
            for (const [k, v] of formData.entries()) {
              parts.push(typeof v === 'string' ? k : `${k} [file ${v?.name || ''} ${v?.size ?? '?'} bytes]`);
            }
          }
          console.log('[AuthAPI.createNews] FormData parts =>', parts.join(', '));
        } catch (e) { /* ignore */ }
      }

      const res = await fetchWithTimeout(`${BASE_URL}/news`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          // Content-Type intentionally omit — browser/RN sets multipart boundary
        },
        body: formData,
      });

      const json = await res.json().catch(() => null);

      if (res.status === 200 || res.status === 201) {
        clearApiGetCache('/news');
        clearApiGetCache('/my-news');
        clearApiGetCache('/feeds');
        // ✅ FIX: subscription list ka 20s GET cache bhi saaf karo — warna purana (bina minus wala) credit
        // wapas aa kar local value overwrite kar deta tha.
        clearApiGetCache('/my-role-subscriptions');
        clearApiGetCache('/my-subscriptions');
        // ✅ Null-safe: free user => free_posts_remaining number, remaining_credits null.
        // Subscriber => remaining_credits number, free_posts_remaining null.
        // Number(null) === 0 hota hai, isliye pehle explicit null check.
        const toNumOrNull = (v) => {
          if (v === null || v === undefined || v === '') return null;
          const n = Number(v);
          return Number.isFinite(n) ? n : null;
        };
        // ✅ FIX: backend `remaining_credits` top-level ke alawa nested (data / subscription / news) ya
        // alag naam (credits_remaining / credits_left) me bhi bhej sakta hai — sab jagah dekho.
        const pickCredits = (...vals) => {
          for (const v of vals) { const n = toNumOrNull(v); if (n !== null) return n; }
          return null;
        };
        const roots = [json, json?.data, json?.subscription, json?.role_subscription, json?.data?.subscription, json?.news, json?.data?.news];
        const remainingCredits = pickCredits(...roots.flatMap((r) => [r?.remaining_credits, r?.credits_remaining, r?.credits_left]));
        console.log('[AuthAPI.createNews] credit info =>', JSON.stringify({
          remaining_credits: json?.remaining_credits,
          free_posts_remaining: json?.free_posts_remaining,
          pickedRemainingCredits: remainingCredits,
          topLevelKeys: json && typeof json === 'object' ? Object.keys(json) : null,
        }));
        // ⚠️ video bheji gayi thi par server ke response me media nahi => file server tak pahunchi hi nahi
        // (aksar server/proxy ki upload limit — upload_max_filesize / post_max_size).
        const createdNews = json?.news || json?.data?.news || json?.data || json;
        if (isVideo && createdNews && typeof createdNews === 'object' && !createdNews.media && !createdNews.video) {
          console.warn('[AuthAPI.createNews] Video bheji thi lekin server ne media NULL banaya — proxy/server upload limit check karo.');
        }
        return {
          ok: true,
          data: json,
          news: json?.news || json?.data || json,
          freePostsRemaining: toNumOrNull(json?.free_posts_remaining),
          remainingCredits,
        };
      }
      if (res.status === 413) return { ok: false, message: json?.message || (Number(mediaType) === 2 ? NEWS_VIDEO_TOO_LARGE_MSG : 'File size is too large. Please upload a smaller file.') };
      if (res.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      // ✅ Free limit khatam — generic error nahi, screen popup dikhayegi.
      // 403 ke baaki cases (alag code) neeche generic handling se hi jaayenge.
      if (res.status === 403 && json?.code === 'NEWS_LIMIT_REACHED') {
        return {
          ok: false,
          limitReached: true,
          code: 'NEWS_LIMIT_REACHED',
          message: json?.message || '2 free news used. Purchase a role subscription.',
        };
      }
      if (res.status === 422) {
        const errors = json?.errors || {};
        const firstError = Object.values(errors).flat()[0] || json?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: json?.message || `Server error (${res.status}).` };
    } catch (err) {
      console.error('[AuthAPI.createNews] Error:', err);
      return newsUploadErrorResult(err, mediaType);
    }
  },


  // ─────────────────────────────────────────────────────────
  // PUSH NOTIFICATIONS (Laravel) — device token + notification inbox
  // ─────────────────────────────────────────────────────────

  /** POST /device-tokens  { token, platform: android|ios|web, device_name? } — har login/app start par safe */
  registerDeviceToken: async ({ token, platform, deviceName = '' }) => {
    try {
      if (!token) return { ok: false, message: 'No device token.' };
      return await authedJSON('POST', '/device-tokens', {
        token,
        platform,
        ...(deviceName ? { device_name: String(deviceName).slice(0, 100) } : {}),
      });
    } catch (err) {
      console.error('[AuthAPI.registerDeviceToken] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /** 🔒 Local session saaf: auth_token + current_user_email (AsyncStorage, localStorage, sessionStorage). Logout cleanup yahin use karta hai. */
  clearSession: async () => { await clearLocalSession(); },

  /** 🔒 Sirf bearer token hatao (har storage se) */
  clearAuthToken: async () => { await clearAuthToken(); },

  /** DELETE /device-tokens  { token } — logout se PEHLE call karo */
  unregisterDeviceToken: async (token) => {
    try {
      if (!token) return { ok: false, message: 'No device token.' };
      return await authedJSON('DELETE', '/device-tokens', { token });
    } catch (err) {
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /** GET /notifications?per_page=&cursor=&unread=1 */
  getNotifications: async ({ perPage = 20, cursor = null, unread = false } = {}) => {
    try {
      const q = [`per_page=${perPage}`];
      if (cursor) q.push(`cursor=${encodeURIComponent(cursor)}`);
      if (unread) q.push('unread=1');
      const r = await authedJSON('GET', `/notifications?${q.join('&')}`);
      if (!r.ok) return r;
      const d = r.data || {};
      return {
        ok: true,
        notifications: Array.isArray(d.notifications) ? d.notifications : [],
        unreadCount: Number(d.unread_count || 0),
        hasMore: Boolean(d.has_more),
        nextCursor: d.next_cursor || null,
      };
    } catch (err) {
      console.error('[AuthAPI.getNotifications] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /** GET /notifications/unread-count (bell badge) */
  getUnreadNotificationCount: async () => {
    try {
      const r = await authedJSON('GET', '/notifications/unread-count');
      if (!r.ok) return r;
      const d = r.data || {};
      return { ok: true, count: Number(d.unread_count ?? d.count ?? d.unread ?? 0) || 0 };
    } catch {
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /** POST /notifications/{id}/read */
  markNotificationRead: async (id) => {
    try { return await authedJSON('POST', `/notifications/${encodeURIComponent(id)}/read`); }
    catch { return { ok: false, isNetwork: true, message: 'Network error.' }; }
  },

  /** POST /notifications/read-all */
  markAllNotificationsRead: async () => {
    try { return await authedJSON('POST', '/notifications/read-all'); }
    catch { return { ok: false, isNetwork: true, message: 'Network error.' }; }
  },

  /** DELETE /notifications/{id} */
  deleteNotification: async (id) => {
    try { return await authedJSON('DELETE', `/notifications/${encodeURIComponent(id)}`); }
    catch { return { ok: false, isNetwork: true, message: 'Network error.' }; }
  },

  /**
   * Like a news item (toggle-style backend — POST /likes creates a like)
   * POST /likes
   * Body (form-data): user_id, news_id
   * Headers: Authorization: Bearer {token}
   * Response: { message, like: { like: 1|0, is_deleted: 0|1, ... } }
   */
  likeNews: async ({ userId = null, newsId, adsId = null }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const numericId = Number(adsId || newsId);
      if (!Number.isFinite(numericId) || numericId <= 0) {
        return { ok: false, message: 'This post is not synced with the server yet.' };
      }

      let status; let data;
      if (adsId) {
        // Ads ka backend contract doc mein nahi hai — purana behaviour as-is
        const numericUserId = Number(userId);
        if (!Number.isFinite(numericUserId) || numericUserId <= 0) {
          return { ok: false, message: 'Unable to identify your account. Please re-login.' };
        }
        ({ status, data } = await postFormData('/likes', { user_id: numericUserId, ads_id: numericId }, token));
      } else {
        // ✅ News: sirf news_id. user_id NAHI — backend token se user pehchanta hai
        ({ status, data } = await postJSON('/likes', { news_id: numericId }, token));
      }

      if (status === 200 || status === 201) {
        const liked = data?.liked !== undefined ? Boolean(data.liked) : Number(data?.like?.like) === 1;
        const likesCount = data?.likes_count != null ? Number(data.likes_count) : null;
        return { ok: true, liked, likesCount, data };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: apiErrorMessage(status, data) };
    } catch (err) {
      console.error('[AuthAPI.likeNews] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Unlike a news item — explicit DELETE route
   * DELETE /likes/{newsId}
   * Headers: Authorization: Bearer {token}
   * ⚠️ ASSUMPTION: newsId jaata hai URL mein, koi body nahi. Agar 422/404 aaye to yahan fix karenge.
   */
  unlikeNews: async (newsId) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      let response = await fetch(`${BASE_URL}/likes/${newsId}`, {
        method: 'DELETE',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      let json = await response.json().catch(() => null);

      // ✅ FIX: hosting firewall (ModSecurity) DELETE ko 403/405 se block karta hai (response HTML hota
      // hai, Laravel ka JSON nahi). /likes/{id} par POST + method-override bhi block hota hai, isliye
      // wo raasta chhod diya. Ab jo endpoint chal raha hai (POST /likes, toggle) use try karte hain:
      //   - server `liked: false` bataye  => unlike ho gaya (success)
      //   - server `liked: true` bataye   => backend toggle nahi karta, unlike nahi hua (honest fail)
      const blockedByHost = response.status === 405 || (response.status === 403 && json === null);
      if (blockedByHost) {
        const tr = await fetch(`${BASE_URL}/likes`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ news_id: Number(newsId) }),
        });
        const tj = await tr.json().catch(() => null);
        if (tr.status === 200 || tr.status === 201) {
          const nowLiked = tj?.liked !== undefined ? Boolean(tj.liked) : Number(tj?.like?.like) === 1;
          if (!nowLiked) {
            return { ok: true, liked: false, likesCount: tj?.likes_count != null ? Number(tj.likes_count) : null, message: tj?.message || 'Unliked.', data: tj };
          }
          return { ok: false, message: 'Unlike blocked by server firewall (ModSecurity). Please contact hosting/admin.' };
        }
        if (tr.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
        return { ok: false, message: 'Unlike blocked by server firewall (ModSecurity). Please contact hosting/admin.' };
      }

      if (response.status === 200 || response.status === 201 || response.status === 204) {
        return { ok: true, liked: false, likesCount: json?.likes_count != null ? Number(json.likes_count) : null, message: json?.message || 'Unliked.', data: json };
      }
      if (response.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      // ✅ FIX: 404 ka matlab hai already unliked hai (idempotent) — isse
      // error na maano, warna app "unlike fail hua" dikhake wapis liked
      // state pe revert kar deta tha jabki backend pe already unliked tha.
      if (response.status === 404) return { ok: true, liked: false, message: 'Already not liked.', data: json };
      return { ok: false, message: json?.message || `Server error (${response.status}).` };
    } catch (err) {
      console.error('[AuthAPI.unlikeNews] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**

   * Get comments for a news item
   * GET /comments/{newsId}
   * Headers: Authorization: Bearer {token}
   * ⚠️ ASSUMPTION: response array ka exact shape/wrapper pata nahi — sab common patterns try karta hai
   */
  getComments: async (newsId, { perPage = 20, cursor = null } = {}) => {
    try {
      const params = { per_page: Math.min(Number(perPage) || 20, 50) };
      if (cursor) params.cursor = cursor;
      // ✅ PUBLIC endpoint — guest bhi dekh sakta hai, expired token par ek baar retry
      const { status, data } = await publicRequest(`/comments/${newsId}?${new URLSearchParams(params).toString()}`);

      if (status === 200 || status === 201) {
        const list = Array.isArray(data?.comments) ? data.comments
          : (Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : []));
        const nextCursor = data?.next_cursor || data?.pagination?.next_cursor || null;
        const hasMore = Boolean((data?.has_more ?? data?.pagination?.has_more) && nextCursor);
        return { ok: true, comments: list, hasMore, nextCursor };
      }
      if (status === 404) return { ok: false, notFound: true, message: apiErrorMessage(status, data) };
      return { ok: false, message: apiErrorMessage(status, data) };
    } catch (err) {
      console.error('[AuthAPI.getComments] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },


  postComment: async ({ newsId, adsId = null, text, parentId = null, parentReplyId = null }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const numericNewsId = Number(adsId || newsId);
      if (!Number.isFinite(numericNewsId) || numericNewsId <= 0) {
        return { ok: false, message: 'This post is not synced with the server yet.' };
      }

      // ✅ FIX: backend "comment" field chahta hai top-level ke liye,
      // aur reply ke liye "sub_comment" + parent_id (saath me comment, text, reply bhi bhejte hain taaki koi validation fail na ho)
      const contentIdField = adsId ? { ads_id: numericNewsId } : { news_id: numericNewsId };
      const fields = parentId
        ? {
            ...contentIdField,
            sub_comment: text || '',
            comment: text || '',
            reply: text || '',
            text: text || '',
            parent_id: String(parentId),
            ...(parentReplyId ? { parent_reply_id: String(parentReplyId) } : {}),
          }
        : { ...contentIdField, comment: text || '', text: text || '' };

      const { status, data } = await postFormData('/comments', fields, token);
      if (status === 403 || status === 429) return { ok: false, message: apiErrorMessage(status, data) };

      if (status === 200 || status === 201) {
        clearApiGetCache('/comments');
        clearApiGetCache('/news');
        clearApiGetCache('/my-news');
        clearApiGetCache('/feeds');
        const detailObj = (data?.comment_detail && typeof data.comment_detail === 'object')
          ? data.comment_detail
          : ((data?.data && typeof data.data === 'object')
            ? data.data
            : ((data?.comment && typeof data.comment === 'object') ? data.comment : data));
        return {
          ok: true,
          comment: detailObj,
          commentsCount: data?.comments_count != null ? Number(data.comments_count) : null,
        };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.postComment] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },


  /**
   * Delete a comment
   * API_ENDPOINTS.md (Section 2.3 line 151): POST (Delete) /comments/:commentId
   * Headers: Authorization: Bearer {token}
   */
  deleteComment: async (commentId, { newsId = null, isAd = false, adsId = null } = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const resolvedNewsId = newsId ? Number(newsId) : null;
      const resolvedAdsId = adsId ? Number(adsId) : null;

      const baseBody = {
        _method: 'DELETE',
        action: 'delete',
      };
      if (resolvedAdsId) {
        baseBody.ads_id = resolvedAdsId;
      } else if (resolvedNewsId) {
        baseBody.news_id = resolvedNewsId;
      }

      // Step 1: POST to /comments/{commentId} with JSON (_method: 'DELETE', action: 'delete')
      let response = await fetch(`${BASE_URL}/comments/${commentId}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-HTTP-Method-Override': 'DELETE',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(baseBody),
      });

      // Step 2: Agar backend validation error (422) de ("comment field is required"),
      // to server ke buggy CommentRequest ko satisfy karne ke liye comment + news_id ke saath bhejte hain
      if (response.status === 422) {
        const checkJson = await response.clone().json().catch(() => null);
        const errStr = JSON.stringify(checkJson || '');
        if (errStr.includes('comment') || errStr.includes('sub_comment')) {
          response = await fetch(`${BASE_URL}/comments/${commentId}`, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'X-HTTP-Method-Override': 'DELETE',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              ...baseBody,
              comment: 'delete',
              ...(resolvedNewsId ? { news_id: resolvedNewsId } : {}),
              ...(resolvedAdsId ? { ads_id: resolvedAdsId } : {}),
            }),
          });
        }
      }

      // Step 3: Agar 405 Method Not Allowed ya 404 aaye to direct DELETE try karo
      if (response.status === 405 || response.status === 404) {
        const delRes = await fetch(`${BASE_URL}/comments/${commentId}`, {
          method: 'DELETE',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
          },
        }).catch(() => null);
        if (delRes && (delRes.status === 200 || delRes.status === 201 || delRes.status === 204)) {
          response = delRes;
        }
      }

      // Step 4: Agar abhi bhi fail ho raha hai to /comments/{commentId}/delete try karo
      if (response.status === 405 || response.status === 404) {
        const altRes = await fetch(`${BASE_URL}/comments/${commentId}/delete`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(baseBody),
        }).catch(() => null);
        if (altRes && altRes.status < 400) {
          response = altRes;
        }
      }

      const json = await response.json().catch(() => null);

      if (response.status === 200 || response.status === 201 || response.status === 204) {
        clearApiGetCache('/comments');
        clearApiGetCache('/news');
        clearApiGetCache('/my-news');
        return { ok: true, message: json?.message || 'Comment deleted.', commentsCount: json?.comments_count != null ? Number(json.comments_count) : null, data: json };
      }
      if (response.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      // 404 idempotent: already deleted
      if (response.status === 404) {
        clearApiGetCache('/comments');
        clearApiGetCache('/news');
        clearApiGetCache('/my-news');
        return { ok: true, notFound: true, message: 'Comment already deleted.', commentsCount: json?.comments_count != null ? Number(json.comments_count) : null };
      }
      if (response.status === 403) return { ok: false, message: json?.message || 'You cannot delete this comment.' };
      if (response.status === 422) {
        const errors = json?.errors || {};
        const firstError = Object.values(errors).flat()[0] || json?.message || 'Validation failed.';
        return { ok: false, message: firstError };
      }
      if (response.status === 429) return { ok: false, message: 'Please try again later.' };
      return { ok: false, message: json?.message || `Server error (${response.status}).` };
    } catch (err) {
      console.error('[AuthAPI.deleteComment] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },



  // ═══════════════════════════════════════════════════════════
  // ✅ COMMENT INTERACTION API (like / edit / replies)
  // ═══════════════════════════════════════════════════════════

  /** GET /comments/{newsId}/detailed — likes_count, liked_by_me, replies_count, is_mine ke saath */
  getCommentsDetailed: async (newsId, { perPage = 20, cursor = null } = {}) => {
    try {
      const params = { per_page: Math.min(Number(perPage) || 20, 50) };
      if (cursor) params.cursor = cursor;
      const { status, data } = await publicRequest(`/comments/${newsId}/detailed?${new URLSearchParams(params).toString()}`);
      if (status === 200 || status === 201) {
        const list = Array.isArray(data?.comments)
          ? data.comments
          : (Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : []));
        if (list.length > 0) {
          const nextCursor = data?.next_cursor || null;
          return { ok: true, comments: list, hasMore: Boolean(data?.has_more && nextCursor), nextCursor };
        }
      }
      // Server par /detailed endpoint na ho ya 404 de to standard /comments/{newsId} endpoint se try karo
      const fallback = await AuthAPI.getComments(newsId, { perPage, cursor });
      if (fallback?.ok) return fallback;
      return { ok: false, notFound: status === 404, message: apiErrorMessage(status, data) };
    } catch (err) {
      console.error('[AuthAPI.getCommentsDetailed] Error, trying standard getComments fallback:', err);
      return await AuthAPI.getComments(newsId, { perPage, cursor });
    }
  },

  /** POST /comments/{commentId} — edit (POST WAF-safe, with PUT/_method fallbacks) */
  editComment: async (commentId, text, { newsId = null, adsId = null } = {}) => {
    try {
      const numericNewsId = newsId != null && Number.isFinite(Number(newsId)) && Number(newsId) > 0 ? Number(newsId) : null;
      const numericAdsId = adsId != null && Number.isFinite(Number(adsId)) && Number(adsId) > 0 ? Number(adsId) : null;
      const payload = {
        text,
        comment: text,
        body: text,
        content: text,
        sub_comment: text,
        ...(numericAdsId ? { ads_id: numericAdsId } : (numericNewsId ? { news_id: numericNewsId } : {})),
      };
      const isAccidentalDelete = (res) =>
        res?.ok && /deleted/i.test(String(res?.data?.message || '')) && !res?.data?.comment_detail && !res?.data?.comment;

      // 1. Try clean POST /comments/{id} (API_ENDPOINTS.md: POST /comments/:commentId)
      let r = await authedJSON('POST', `/comments/${commentId}`, payload);
      // 2. If 405 (Method Not Allowed) or 404, fallback to PUT or method override
      if (!r.ok && (r?.status === 405 || r?.status === 404)) {
        const putR = await authedJSON('PUT', `/comments/${commentId}`, payload);
        if (putR.ok && !isAccidentalDelete(putR)) {
          r = putR;
        } else {
          const overrideR = await authedJSON('POST', `/comments/${commentId}`, { ...payload, _method: 'PUT', action: 'edit' });
          if (overrideR.ok && !isAccidentalDelete(overrideR)) {
            r = overrideR;
          } else {
            const altR = await authedJSON('POST', `/comments/${commentId}/edit`, payload);
            if (altR.ok) r = altR;
          }
        }
      }
      if (r.ok) {
        clearApiGetCache('/comments');
        clearApiGetCache('/news');
        clearApiGetCache('/my-news');
        clearApiGetCache('/feeds');
      }
      const detailObj = (r.data?.comment_detail && typeof r.data.comment_detail === 'object')
        ? r.data.comment_detail
        : ((r.data?.comment && typeof r.data.comment === 'object')
          ? r.data.comment
          : ((r.data?.data && typeof r.data.data === 'object') ? r.data.data : (r.data || null)));
      return r.ok ? { ok: true, comment: detailObj } : r;
    } catch (err) { return { ok: false, isNetwork: true, message: 'Network error.' }; }
  },

  /** POST /comments/{commentId}/like — toggle */
  likeComment: async (commentId) => {
    try {
      const r = await authedJSON('POST', `/comments/${commentId}/like`);
      if (r.ok) {
        clearApiGetCache('/comments');
      }
      return r.ok ? { ok: true, liked: Boolean(r.data.liked), likesCount: Number(r.data.likes_count ?? 0) } : r;
    } catch (err) { return { ok: false, isNetwork: true, message: 'Network error.' }; }
  },

  /** GET /comments/{commentId}/replies */
  getReplies: async (commentId, { perPage = 20, cursor = null } = {}) => {
    try {
      const params = { per_page: Math.min(Number(perPage) || 20, 50) };
      if (cursor) params.cursor = cursor;
      const { status, data } = await publicRequest(`/comments/${commentId}/replies?${new URLSearchParams(params).toString()}`);
      if (status === 200 || status === 201) {
        const list = Array.isArray(data?.replies) ? data.replies : (Array.isArray(data?.data) ? data.data : []);
        const nextCursor = data?.next_cursor || null;
        return { ok: true, replies: list, hasMore: Boolean(data?.has_more && nextCursor), nextCursor };
      }
      return { ok: false, notFound: status === 404, message: apiErrorMessage(status, data) };
    } catch (err) {
      console.error('[AuthAPI.getReplies] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /** POST /comments/{commentId}/replies (or /comment-replies/{parentReplyId}/replies for nested reply) */
  addReply: async (commentId, text, { parentReplyId = null, newsId = null } = {}) => {
    try {
      const numericNewsId = newsId != null && Number.isFinite(Number(newsId)) && Number(newsId) > 0 ? Number(newsId) : null;
      const numericParentReplyId = parentReplyId != null && Number.isFinite(Number(parentReplyId)) && Number(parentReplyId) > 0 ? Number(parentReplyId) : null;
      const payload = {
        text,
        reply: text,
        comment: text,
        sub_comment: text,
        ...(numericParentReplyId ? { parent_reply_id: numericParentReplyId, parent_id: numericParentReplyId } : {}),
        ...(numericNewsId ? { news_id: numericNewsId } : {}),
      };

      let r = null;
      if (numericParentReplyId) {
        r = await authedJSON('POST', `/comment-replies/${numericParentReplyId}/replies`, payload);
      }
      if (!r || (!r.ok && !r.isAuth && r.status !== 403 && r.status !== 429)) {
        if (commentId != null && Number.isFinite(Number(commentId)) && Number(commentId) > 0) {
          r = await authedJSON('POST', `/comments/${commentId}/replies`, payload);
        }
      }
      if (!r) return { ok: false, message: 'Invalid comment id.' };
      if (r.ok) {
        clearApiGetCache('/comments');
      }
      return r.ok
        ? {
            ok: true,
            reply: r.data?.reply || r.data?.comment || r.data?.sub_comment || r.data?.comment_detail || r.data?.data || null,
            repliesCount: r.data?.replies_count != null ? Number(r.data.replies_count) : null,
          }
        : r;
    } catch (err) { return { ok: false, isNetwork: true, message: 'Network error.' }; }
  },

  /** POST /comment-replies/{replyId} — edit */
  editReply: async (replyId, text, { newsId = null, commentId = null } = {}) => {
    try {
      const numericNewsId = newsId != null && Number.isFinite(Number(newsId)) && Number(newsId) > 0 ? Number(newsId) : null;
      const numericCommentId = commentId != null && Number.isFinite(Number(commentId)) && Number(commentId) > 0 ? Number(commentId) : null;
      const payload = {
        text,
        reply: text,
        comment: text,
        sub_comment: text,
        ...(numericNewsId ? { news_id: numericNewsId } : {}),
        ...(numericCommentId ? { comment_id: numericCommentId } : {}),
      };
      let r = await authedJSON('POST', `/comment-replies/${replyId}`, payload);
      if (!r.ok && (r?.status === 405 || r?.status === 404)) {
        const putR = await authedJSON('PUT', `/comment-replies/${replyId}`, payload);
        if (putR.ok) r = putR;
        else {
          const overrideR = await authedJSON('POST', `/comment-replies/${replyId}`, { ...payload, _method: 'PUT', action: 'edit' });
          if (overrideR.ok) r = overrideR;
          else {
            const altR = await authedJSON('POST', `/comment-replies/${replyId}/edit`, payload);
            if (altR.ok) r = altR;
          }
        }
      }
      if (!r.ok && !r.isAuth && r.status !== 403) {
        const fallbackR = await authedJSON('POST', `/comments/${replyId}`, payload);
        if (fallbackR.ok) r = fallbackR;
      }
      if (r.ok) {
        clearApiGetCache('/comments');
        clearApiGetCache('/news');
        clearApiGetCache('/my-news');
        clearApiGetCache('/feeds');
      }
      return r.ok ? { ok: true, reply: r.data?.reply || r.data?.data || null } : r;
    } catch (err) { return { ok: false, isNetwork: true, message: 'Network error.' }; }
  },

  /** DELETE /comment-replies/{replyId} */
  deleteReply: async (replyId) => {
    try {
      const endpoint = `/comment-replies/${replyId}`;
      let r = await authedJSON('DELETE', endpoint);
      const htmlForbidden = r.status === 403 && /^text\/html\b/i.test(r.contentType || '');
      if (htmlForbidden) {
        r = await authedJSON('POST', `${endpoint}/delete`);
      } else if (r.status === 405 || r.status === 404) {
        const override = await authedJSON('POST', endpoint, { _method: 'DELETE', action: 'delete' });
        if (override.ok) {
          r = override;
        } else {
          const fallback = await authedJSON('POST', `${endpoint}/delete`);
          if (fallback.ok) r = fallback;
        }
      }
      if (r.ok) {
        clearApiGetCache('/comments');
        clearApiGetCache('/news');
        clearApiGetCache('/my-news');
        clearApiGetCache('/feeds');
      }
      return r.ok ? { ok: true, repliesCount: r.data?.replies_count != null ? Number(r.data.replies_count) : null } : r;
    } catch (err) { return { ok: false, isNetwork: true, message: 'Network error.' }; }
  },

  /** POST /comment-replies/{replyId}/like — toggle */
  likeReply: async (replyId) => {
    try {
      const r = await authedJSON('POST', `/comment-replies/${replyId}/like`);
      if (r.ok) {
        clearApiGetCache('/comments');
      }
      return r.ok ? { ok: true, liked: Boolean(r.data.liked), likesCount: Number(r.data.likes_count ?? 0) } : r;
    } catch (err) { return { ok: false, isNetwork: true, message: 'Network error.' }; }
  },

  /**
   * Get News List (Index)
   * GET /news
   * Headers: Authorization: Bearer {token}
   */
  getNewsList: async (params = {}) => {
    try {
      const query = {};
      if (params.per_page) query.per_page = Math.min(Number(params.per_page) || 10, 30);
      if (params.cursor) query.cursor = params.cursor;   // pehli request mein cursor NAHI jaata
      if (params.type === 1 || params.type === 2) query.type = params.type; // 1 = news, 2 = feeds/reels
      const qs = new URLSearchParams(query).toString();
      const { status, data } = await publicRequest(qs ? `/news?${qs}` : '/news');

      if (status === 200 || status === 201) {
        const list = Array.isArray(data?.news) ? data.news
          : Array.isArray(data?.data) ? data.data
            : Array.isArray(data?.data?.data) ? data.data.data
              : (Array.isArray(data) ? data : []);
        const pg = data?.pagination || {};
        const nextCursor = pg.next_cursor || data?.next_cursor || null;
        const hasMore = Boolean((pg.has_more ?? data?.has_more) && nextCursor);
        return {
          ok: true,
          news: list,
          pagination: {
            per_page: pg.per_page || Number(query.per_page) || 10,
            has_more: hasMore,
            next_cursor: nextCursor,
            next_page_url: pg.next_page_url || data?.next_page_url || null,
          },
        };
      }
      // Public API hai — 401 yahan tak aaye to bhi guest ko Login pe NAHI bhejna
      return { ok: false, message: apiErrorMessage(status, data) };
    } catch (err) {
      console.error('[AuthAPI.getNewsList] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Feeds / Reels List
   * GET /feeds   (base URL me already /api hai => /api/feeds)
   * Response: { news: [ { id, type: 2, media_type, media, images, tittle, description, ... } ] }
   * Sirf feed/reel posts aati hain (type hamesha 2). Response ka key `news` hai, `feeds` nahi.
   */
  getFeeds: async (params = {}) => {
    try {
      const query = {};
      if (params.per_page) query.per_page = Math.max(1, Math.min(Number(params.per_page) || 10, 30));
      if (params.cursor) query.cursor = params.cursor;
      // Reel feed mein comment previews ki zarurat nahi hoti; detail kholte waqt
      // comments alag endpoint se load hote hain.
      if (params.comments === 0) query.comments = 0;
      const qs = new URLSearchParams(query).toString();
      const { status, data } = await publicRequest(qs ? `/feeds?${qs}` : '/feeds');

      if (status === 200 || status === 201) {
        const list = Array.isArray(data?.news) ? data.news
          : Array.isArray(data?.news?.data) ? data.news.data
            : Array.isArray(data?.data) ? data.data
              : [];
        const pg = data?.pagination || {};
        const nextCursor = pg.next_cursor || data?.next_cursor || null;
        return {
          ok: true,
          news: list,
          pagination: {
            per_page: pg.per_page || Number(query.per_page) || 10,
            has_more: Boolean((pg.has_more ?? data?.has_more) && nextCursor),
            next_cursor: nextCursor,
            next_page_url: pg.next_page_url || data?.next_page_url || null,
          },
        };
      }
      return { ok: false, message: apiErrorMessage(status, data) };
    } catch (err) {
      console.error('[AuthAPI.getFeeds] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * ✅ NEW: Share count — POST /news/{id}/share (public, no body)
   * Sirf native share SUCCESS hone ke baad call karna.
   */
  shareNews: async (newsId) => {
    try {
      const { status, data } = await publicRequest(`/news/${newsId}/share`, { method: 'POST' });
      if (status === 200 || status === 201) {
        const raw = data?.share_count ?? data?.shares_count ?? data?.shares;
        return { ok: true, shareCount: raw != null ? Number(raw) : null, data };
      }
      if (status === 429) return { ok: false, rateLimited: true, message: 'Please try again later.' };
      return { ok: false, message: apiErrorMessage(status, data) };
    } catch (err) {
      console.error('[AuthAPI.shareNews] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Get single News by ID (Show)
   * GET /news/{id}
   * Headers: Authorization: Bearer {token}
   */
  getNewsById: async (newsId) => {
    try {
      const { status, data } = await publicRequest(`/news/${newsId}`);

      if (status === 200 || status === 201) {
        return { ok: true, news: data?.data || data?.news || data };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (status === 404) return { ok: false, message: 'News not found.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getNewsById] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Update News
   * POST /news/{id}  (Laravel mein _method: PUT bhejna form-data ke saath)
   * Body (form-data): tittle, sub_tittle, description, report_type, media_type, media (file, optional)
   * Headers: Authorization: Bearer {token}
   */
  updateNews: async (newsId, {
    type, // optional: 1 = News, 2 = Feed (Reel). Na bhejo to purana rahega
    title,
    subTitle = '',
    description,
    reportType,
    mediaType = 0,
    mediaUri = null,
    mediaName = 'media',
    mediaMime = '',
    extraImages = [],
    audioMix = null,
    useFrame = false,
    frameTemplate = '',
    frameMerged, // 1/0 (ya true/false) — na do to useFrame jaisa hi jaayega
  }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const formData = new FormData();
      formData.append('_method', 'PUT'); // Laravel form-data + PUT trick
      if (type === 1 || type === 2 || type === '1' || type === '2') formData.append('type', String(type));
      formData.append('tittle', title || '');
      formData.append('title', title || '');
      formData.append('sub_tittle', subTitle || '');
      formData.append('sub_title', subTitle || '');
      formData.append('subtitle', subTitle || '');
      formData.append('description', description || '');
      formData.append('report_type', reportType || '');
      formData.append('media_type', String(mediaType));
      // Purani (already processed) video par nayi file nahi => frame fields mat bhejo,
      // warna backend merged video par frame dobara chadha sakta hai.
      const keepsExistingVideo = Number(mediaType) === 2 && !mediaUri;
      if (!keepsExistingVideo) {
        formData.append('use_frame', useFrame ? '1' : '0');
        formData.append('frame_template', useFrame ? getFrameTemplateName(frameTemplate || 'glossy2') : '');
        // ✅ frame_merged: 1 = frame pehle se video me burned hai, 0 = raw video (client overlay karega)
        formData.append('frame_merged', toBinaryFlag(frameMerged === undefined ? false : frameMerged));
      }

      if (Platform.OS === 'web') {
        const parallelWebTasks = [];
        if (mediaUri) {
          parallelWebTasks.push(
            fetch(mediaUri)
              .then((r) => r.blob())
              .then((blob) => {
                formData.append('media', blob, mediaName);
              })
              .catch((err) => console.warn('[AuthApi.updateNews] media blob fetch failed:', err))
          );
        }
        for (let i = 0; i < (extraImages || []).length; i += 1) {
          const uri = extraImages[i];
          if (!uri) continue;
          parallelWebTasks.push(
            fetch(uri)
              .then((response) => response.blob())
              .then((blob) => {
                formData.append('images[]', blob, `image_${i + 1}.jpg`);
              })
              .catch((err) => console.warn('[AuthApi.updateNews] extra image blob fetch failed:', err))
          );
        }
        if (parallelWebTasks.length > 0) await Promise.all(parallelWebTasks);
      } else {
        if (mediaUri) {
          formData.append('media', {
            uri: mediaUri,
            type: mediaMime || 'application/octet-stream',
            name: mediaName,
          });
        }
        for (let i = 0; i < (extraImages || []).length; i += 1) {
          const uri = extraImages[i];
          if (!uri) continue;
          formData.append('images[]', { uri, type: 'image/jpeg', name: `image_${i + 1}.jpg` });
        }
      }

      // music / voice / mute_original sirf nayi video (media_type = 2 + naya media file) ke saath
      if (Number(mediaType) === 2 && mediaUri) await appendAudioMix(formData, audioMix);

      const res = await fetchWithTimeout(`${BASE_URL}/news/${newsId}`, {
        method: 'POST', // _method override PUT ke liye
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      const json = await res.json().catch(() => null);

      if (res.status === 200 || res.status === 201) {
        clearApiGetCache('/news');
        clearApiGetCache('/my-news');
        clearApiGetCache('/feeds');
        // ✅ FIX: edit par bhi credit minus hota hai — subscription list ka purana (30 wala) cache saaf karo
        clearApiGetCache('/my-role-subscriptions');
        clearApiGetCache('/my-subscriptions');
        const _toNum = (v) => {
          if (v === null || v === undefined || v === '') return null;
          const n = Number(v);
          return Number.isFinite(n) ? n : null;
        };
        const _roots = [json, json?.data, json?.subscription, json?.role_subscription, json?.data?.subscription, json?.news, json?.data?.news];
        let remainingCredits = null;
        for (const r of _roots) {
          for (const v of [r?.remaining_credits, r?.credits_remaining, r?.credits_left]) {
            const n = _toNum(v);
            if (n !== null) { remainingCredits = n; break; }
          }
          if (remainingCredits !== null) break;
        }
        return {
          ok: true,
          data: json,
          news: json?.news || json?.data || json,
          freePostsRemaining: _toNum(json?.free_posts_remaining),
          remainingCredits,
        };
      }
      if (res.status === 413) return { ok: false, message: Number(mediaType) === 2 ? NEWS_VIDEO_TOO_LARGE_MSG : 'File size is too large. Please upload a smaller file.' };
      if (res.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (res.status === 404) return { ok: false, message: 'News not found.' };
      if (res.status === 422) {
        const errors = json?.errors || {};
        const firstError = Object.values(errors).flat()[0] || json?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: json?.message || `Server error (${res.status}).` };
    } catch (err) {
      console.error('[AuthAPI.updateNews] Error:', err);
      return newsUploadErrorResult(err, mediaType);
    }
  },

  /**
   * Update News Status
   * POST /news/{id}/status  (ya PUT, backend route confirm kar lena)
   * Body (form-data): status
   * Headers: Authorization: Bearer {token}
   */
  updateNewsStatus: async (newsId, status) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status: resStatus, data } = await postFormData(`/news/${newsId}/status`, {
        status: status,
      }, token);

      if (resStatus === 200 || resStatus === 201) {
        clearApiGetCache('/news');
        clearApiGetCache('/my-news');
        clearApiGetCache('/feeds');
        return { ok: true, message: data?.message || 'Status updated successfully!', data };
      }
      if (resStatus === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (resStatus === 404) return { ok: false, message: 'News not found.' };
      if (resStatus === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: data?.message || `Server error (${resStatus}).` };
    } catch (err) {
      console.error('[AuthAPI.updateNewsStatus] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  /**
   * Delete News (Destroy)
   * Backend route supports GET, HEAD, POST, PUT.
   * User explicitly requested: Send POST in payload (_method: 'POST', action: 'delete')
   * Headers: Authorization: Bearer {token}
   */
  deleteNews: async (newsId) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      // Backend route /news/{id} supports GET, HEAD, POST, PUT.
      // Payload me _method: 'POST' aur action: 'delete' bhej rahe hain (no DELETE override header)
      let response = await fetch(`${BASE_URL}/news/${newsId}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ _method: 'POST', action: 'delete' }),
      });

      // Fallback 1: Agar 405 Method Not Allowed aaye to /news/{id}/delete try karo
      if (response.status === 405 || response.status === 404) {
        const altResponse = await fetch(`${BASE_URL}/news/${newsId}/delete`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ _method: 'POST', action: 'delete' }),
        }).catch(() => null);
        if (altResponse && altResponse.status < 400) {
          response = altResponse;
        }
      }

      // Fallback 2: Agar abhi bhi 405 hai to DELETE method direct try karo
      if (response.status === 405) {
        const delResponse = await fetch(`${BASE_URL}/news/${newsId}`, {
          method: 'DELETE',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
          },
        }).catch(() => null);
        if (delResponse) response = delResponse;
      }

      let json = {};
      try { json = await response.json(); } catch { json = {}; }

      if (response.status === 200 || response.status === 201 || response.status === 204) {
        clearApiGetCache('/news');
        clearApiGetCache('/my-news');
        clearApiGetCache('/feeds');
        clearApiGetCache('/comments');
        return { ok: true, message: json?.message || 'News deleted successfully!', data: json };
      }
      if (response.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (response.status === 404) return { ok: false, notFound: true, message: 'News not found.' };
      if (response.status === 422) {
        const errors = json?.errors || {};
        const firstError = Object.values(errors).flat()[0] || json?.message || 'Validation failed.';
        return { ok: false, message: firstError };
      }
      return { ok: false, message: json?.message || `Server error (${response.status}).` };
    } catch (err) {
      console.error('[AuthAPI.deleteNews] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getAdsDetails: async ({ force = false } = {}) => {
    try {
      // ✅ SPEED: Check subscriptions in the background for popup ad visibility.
      // We do NOT block ads delivery waiting for subscriptions network calls.
      (async () => {
        try {
          const token = await getAuthToken();
          if (!token) {
            setAdsHidden(false);
            return;
          }
          const now = Date.now();
          if (!force && _hideAdsCache.token === token && now - _hideAdsCache.at < HIDE_ADS_CACHE_MS) {
            setAdsHidden(_hideAdsCache.hidden);
            return;
          }
          const [allRes, roleRes] = await Promise.all([
            AuthAPI.getMySubscriptions().catch(() => ({ ok: false })),
            AuthAPI.getMyRoleSubscriptions().catch(() => ({ ok: false })),
          ]);
          if (!allRes?.ok && !roleRes?.ok) return;
          const hidden = subscriptionsHideAds(allRes?.ok ? allRes.subscriptions : null)
            || subscriptionsHideAds(roleRes?.ok ? roleRes.subscriptions : null);
          _hideAdsCache = { token, at: now, hidden };
          setAdsHidden(hidden);
        } catch (_) {}
      })();

      // ✅ SPEED: GET /ads-details is a public API (no login required).
      // Calling without token guarantees:
      // 1. Backend never hides ads from subscribed users (avoiding empty [] and a second guest retry).
      // 2. Exactly 1 fast network request (< 300ms) with a 8s timeout (instead of 45s).
      const { status, data } = await getJSON('/ads-details', null, 8000, {
        cacheTtlMs: 180000, // 3 minutes in-memory cache
        ...(force ? { skipCache: true } : {}),
      });

      if (status === 200 || status === 201) {
        const pickAds = (d) => {
          const found = d?.ads_details
            || d?.data?.ads_details
            || d?.data?.ads
            || d?.data
            || d?.ads
            || d;
          return Array.isArray(found) ? found : [];
        };
        const adsList = pickAds(data);
        return { ok: true, adsHidden: isAdsHidden(), ads: adsList };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getAdsDetails] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ── NEWSPAPERS (User side) ───────────────────────────────────
  // GET /newspapers            -> list (backend khud last 1 month + active + published hi deta hai)
  // GET /newspapers?date=YYYY-MM-DD -> date-wise
  // ⚠️ Frontend par koi extra filtering (30 days / status / active) NAHI lagani.
  getNewspapers: async ({ date = null } = {}) => {
    try {
      const token = await getAuthToken();
      const qs = date ? `?date=${encodeURIComponent(date)}` : '';
      const { status, data } = await getJSON(`/newspapers${qs}`, token);
      if (status === 200 || status === 201) {
        const list = data?.newspapers || data?.data?.newspapers || data?.data || data;
        return { ok: true, newspapers: Array.isArray(list) ? list : (Array.isArray(list?.data) ? list.data : []) };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getNewspapers] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getNewspaperById: async (id) => {
    try {
      const token = await getAuthToken();
      const { status, data } = await getJSON(`/newspapers/${id}`, token);
      if (status === 200 || status === 201) {
        return { ok: true, newspaper: data?.newspaper || data?.data?.newspaper || data?.data || data };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (status === 404) return { ok: false, message: data?.message || 'Newspaper not found.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getNewspaperById] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getAdsDetailsById: async (id) => {
    try {
      const { status, data } = await getJSON(`/ads-details/${id}`);
      if (status === 200 || status === 201) return { ok: true, ad: data?.ads_details || data?.data || data?.ad || data };
      if (status === 404) return { ok: false, message: 'Ad not found.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getAdsDetailsById] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },


  createAdsDetails: async ({
    title, description, image, url, adsSubId = 1, redirection = '',
    redirectionUrl = '', startDate = '', endDate = '', status = 1, images = [], video = '',
  }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const redirectionIds = {
        profile: 1,
        'my rti profile': 1,
        website: 2,
        'my website': 2,
        shop: 3,
        'my shop': 3,
        lead_form: 4,      // ✅ FIX: app screens/AdvertiseScreen.js hamesha 'lead_form' (underscore)
        'lead form': 4,    //    bhejta hai — pehle sirf space-wale keys the isliye ye kabhi match
        'lead forms': 4,   //    nahi hota tha aur redirectionId hamesha default 1 (profile) ban jaata tha
        whatsapp: 5,
        'my whatsapp number': 5,
      };
      // ✅ FIX: 'lead_form' jaisa underscore-wala id normalize karke bhi match karo,
      // taaki key naming kahin bhi thodi alag ho to bhi sahi id mile
      const normalizedRedirection = String(redirection).trim().toLowerCase().replace(/_/g, ' ');
      const redirectionId = Number(redirection)
        || redirectionIds[String(redirection).trim().toLowerCase()]
        || redirectionIds[normalizedRedirection]
        || 1;

      // ✅ FIX: image ab generic postFormData() se plain STRING ki tarah nahi bheji jaati
      // (jo blob:/file: URI ko sirf text bana deta tha — isliye backend pe image kabhi
      // khulti hi nahi thi, chahe preview me dikh bhi rahi ho). Ab yaha khud FormData
      // banake asli image Blob/file bheja ja raha hai — bilkul wahi pattern jo
      // uploadProfileImage() aur ecom images upload me already sahi se use ho raha hai.
      const formData = new FormData();
      formData.append('title', title || '');
      formData.append('description', description || '');
      formData.append('url', url || '');
      formData.append('ads_sub_id', String(Number(adsSubId) || 1));
      formData.append('redirection', String(redirectionId));
      formData.append('redirection_url', redirectionUrl || url || 'rti-news://advertisement');
      formData.append('start_date', startDate || new Date().toISOString().slice(0, 10));
      formData.append('end_date', endDate || new Date(Date.now() + (30 * 24 * 60 * 60 * 1000)).toISOString().slice(0, 10));
      formData.append('status', String(status));

      // ✅ Backend ab media_type maangta hai: 1 = image ad, 2 = video ad.
      // Video ad me sirf `video` file jaati hai (image nahi) — ek ad ya image ya video.
      const hasVideo = Boolean(video);
      formData.append('media_type', hasVideo ? '2' : '1');

      if (image && !hasVideo) {
        if (Platform.OS === 'web') {
          let imageBlob = image instanceof Blob ? image : null;
          // blob: URL kabhi-kabhi revoke ho jaata hai — IndexedDB me store kiya
          // hua media hoga to wahan se uthao, warna seedha fetch() se blob banao
          if (!imageBlob && isIdbMediaUri(image)) imageBlob = await getIdbMediaBlob(image);
          if (!imageBlob) {
            try { imageBlob = await fetch(image).then((response) => response.blob()); } catch { /* niche validation handle karega */ }
          }
          if (imageBlob) formData.append('image', imageBlob, 'ad-image.jpg');
        } else {
          // Native (Android/iOS): local file uri seedha bhej do
          const meta = guessFileMeta(image, 'image', 0);
          formData.append('image', { uri: image, type: meta.type, name: meta.name });
        }
      }
      for (let i = 0; !hasVideo && i < (images || []).length; i += 1) {
        const uri = images[i];
        if (!uri || uri === image) continue;
        if (Platform.OS === 'web') {
          let blob = null;
          try { blob = await fetch(uri).then((r) => r.blob()); } catch (e) { }
          if (blob) formData.append('images[]', blob, `ad-image-${i + 1}.jpg`);
        } else {
          const meta = guessFileMeta(uri, 'image', i + 1);
          formData.append('images[]', { uri, type: meta.type, name: meta.name });
        }
      }

      if (video) {
        if (Platform.OS === 'web') {
          let videoBlob = video instanceof Blob ? video : null;
          if (!videoBlob && isIdbMediaUri(video)) videoBlob = await getIdbMediaBlob(video);
          if (!videoBlob) {
            try { videoBlob = await fetch(video).then((r) => r.blob()); } catch (e) { }
          }
          // ✅ FIX: pehle video read fail hone par chupchap drop ho jaata tha — ab saaf error milega
          if (!videoBlob) return { ok: false, message: 'Could not read the video. Please select the video again.' };
          if (videoBlob.size > AD_VIDEO_MAX_BYTES) return { ok: false, message: AD_VIDEO_TOO_LARGE_MSG };
          const vExt = (videoBlob.type.split('/')[1] || 'mp4').replace('quicktime', 'mov').split(';')[0];
          formData.append('video', videoBlob, `ad-video.${vExt}`);
        } else {
          // 🐞 FIX: native par size check hi nahi tha — bada video server tak jaata aur "server error" aata tha
          const nativeVideoSize = await getFileSize(video);
          if (nativeVideoSize > AD_VIDEO_MAX_BYTES) return { ok: false, message: AD_VIDEO_TOO_LARGE_MSG };
          const meta = guessFileMeta(video, 'video', 0);
          formData.append('video', { uri: video, type: meta.type, name: meta.name });
        }
      }
      // ✅ FIX: images/video upload me 30s default timeout kam padta tha (Android pe
      // "Network error" yahi se aata tha). Ab upload ke liye lamba timeout.
      const uploadTimeoutMs = video ? 300000 : 120000;
      const { status: resStatus, data } = await fetchWithDebug('/ads-details', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          // Content-Type jaan-bujhke set nahi kiya — browser/RN khud multipart boundary set karega
        },
        body: formData,
      }, formData, uploadTimeoutMs);
      if (resStatus === 200 || resStatus === 201) {
        clearApiGetCache('/ads');
        return { ok: true, ad: data?.ads_details || data?.data || data?.ad || data };
      }
      console.warn('[AuthAPI.createAdsDetails] server said:', resStatus, JSON.stringify(data)?.slice(0, 500));
      if (resStatus === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (resStatus === 413) return { ok: false, message: video ? AD_VIDEO_TOO_LARGE_MSG : 'File is too large (413). Please choose a smaller photo.' };
      if (resStatus === 422 || resStatus === 400) {
        const sizeMsg = adMediaSizeMessage(resStatus, data, hasVideo);
        if (sizeMsg) return { ok: false, message: sizeMsg };
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      if (video && (resStatus >= 500 || resStatus === 0 || data?.parseError)) {
        return { ok: false, message: await videoUploadFailureMessage(video, data?.message || `Server error (${resStatus}).`) };
      }
      return { ok: false, message: data?.message || `Server error (${resStatus}).` };
    } catch (err) {
      console.error('[AuthAPI.createAdsDetails] Error:', err);
      // ✅ FIX: server bada file milte hi connection tod deta hai (browser me red ✕, response nahi) —
      // video ke saath ye "Network error" nahi, size wala message hai
      if (video && err?.name !== 'AbortError') {
        return { ok: false, message: await videoUploadFailureMessage(video, '') };
      }
      const why = err?.name === 'AbortError' ? 'Upload timed out.' : (err?.message || 'unknown');
      return { ok: false, isNetwork: true, message: `Network error. (${why})` };
    }
  },

  updateAdsDetails: async (id, fields = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      // ✅ FIX: agar image update ho rahi hai aur wo ek naya local uri hai (blob:/file:),
      // to usko bhi createAdsDetails ki tarah asli Blob/file banake bhejo — text string
      // ki tarah nahi, warna edit karne pe bhi image backend pe kabhi save/khulti nahi thi.
      const { image, video, ...restFields } = fields;
      const isLocalUri = (v) => typeof v === 'string' && /^(blob:|file:|content:|idb-media:|data:)/i.test(v);
      const isLocalImageUri = isLocalUri(image) || image instanceof Blob;
      const isLocalVideoUri = isLocalUri(video) || video instanceof Blob;

      let status, data;
      if (isLocalImageUri || isLocalVideoUri) {
        const formData = new FormData();
        Object.entries({ ...restFields, _method: 'PUT' }).forEach(([key, value]) => {
          if (value !== undefined && value !== null) formData.append(key, String(value));
        });
        const toWebBlob = async (src) => {
          let blob = src instanceof Blob ? src : null;
          if (!blob && isIdbMediaUri(src)) blob = await getIdbMediaBlob(src);
          if (!blob) { try { blob = await fetch(src).then((r) => r.blob()); } catch { /* niche handle */ } }
          return blob;
        };
        if (isLocalVideoUri) {
          // Video ad: media_type 2 + sirf video file
          formData.append('media_type', '2');
          if (Platform.OS === 'web') {
            const vBlob = await toWebBlob(video);
            if (!vBlob) return { ok: false, message: 'Could not read the video. Please select the video again.' };
            if (vBlob.size > AD_VIDEO_MAX_BYTES) return { ok: false, message: AD_VIDEO_TOO_LARGE_MSG };
            const vExt = (vBlob.type.split('/')[1] || 'mp4').replace('quicktime', 'mov').split(';')[0];
            formData.append('video', vBlob, `ad-video.${vExt}`);
          } else {
            const nativeVideoSize = await getFileSize(video);
            if (nativeVideoSize > AD_VIDEO_MAX_BYTES) return { ok: false, message: AD_VIDEO_TOO_LARGE_MSG };
            const meta = guessFileMeta(video, 'video', 0);
            formData.append('video', { uri: video, type: meta.type, name: meta.name });
          }
        } else {
          // Image ad: media_type 1 + image file
          formData.append('media_type', '1');
          if (Platform.OS === 'web') {
            const imageBlob = await toWebBlob(image);
            if (!imageBlob) return { ok: false, message: 'Could not read the image. Please select it again.' };
            formData.append('image', imageBlob, 'ad-image.jpg');
          } else {
            formData.append('image', { uri: image, type: 'image/jpeg', name: 'ad-image.jpg' });
          }
        }
        const res = await fetchWithDebug(`/ads-details/${id}`, {
          method: 'POST',
          headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
          body: formData,
        }, formData, isLocalVideoUri ? 300000 : undefined);
        status = res.status; data = res.data;
      } else {
        // Media change nahi hua (ya already hosted URL hai) — sirf text fields bhejo
        const { image: _i, video: _v, ...textFields } = fields;
        const res = await postFormData(`/ads-details/${id}`, { ...textFields, _method: 'PUT' }, token);
        status = res.status; data = res.data;
      }
      if (status === 200 || status === 201) {
        const updatedAd = data?.ads_details || data?.data || data?.ad || data;
        if (updatedAd?.id != null && String(updatedAd.id) !== String(id)) {
          return { ok: false, message: 'The server returned a different advertisement ID.' };
        }
        clearApiGetCache('/ads');
        return { ok: true, ad: updatedAd };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (status === 404) return { ok: false, message: 'Ad not found.' };
      if (status === 413 || status === 422 || status === 400) {
        const sizeMsg = adMediaSizeMessage(status, data, isLocalVideoUri);
        if (sizeMsg) return { ok: false, message: sizeMsg };
      }
      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.updateAdsDetails] Error:', err);
      if (fields?.video && err?.name !== 'AbortError') {
        return { ok: false, message: await videoUploadFailureMessage(fields.video, '') };
      }
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  deleteAdsDetails: async (id) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      // 🐞 FIX: delete me payload khali jaata tha. Ab payload me 0/1 data jaata hai: status = 0 (inactive), is_deleted = 1 (deleted).
      // Multipart body DELETE verb par PHP/Laravel parse nahi karta, isliye POST + _method=DELETE (method spoofing); query me bhi wahi data.
      const deleteQuery = 'status=0&is_deleted=1';
      const deleteBody = new FormData();
      deleteBody.append('_method', 'DELETE');
      deleteBody.append('status', '0');
      deleteBody.append('is_deleted', '1');
      let response = await fetch(`${BASE_URL}/ads-details/${id}?${deleteQuery}`, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        body: deleteBody,
      });
      if (response.status === 405) {
        // Route spoofing allow na ho to seedha DELETE (data query string me)
        response = await fetch(`${BASE_URL}/ads-details/${id}?${deleteQuery}`, {
          method: 'DELETE',
          headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        });
      }
      const json = await response.json().catch(() => null);
      if (response.status === 200 || response.status === 201 || response.status === 204) {
        clearApiGetCache('/ads');
        return { ok: true, message: json?.message || 'Ad deleted.' };
      }
      if (response.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (response.status === 404) return { ok: false, message: 'Ad not found.' };
      return { ok: false, message: json?.message || `Server error (${response.status}).` };
    } catch (err) {
      console.error('[AuthAPI.deleteAdsDetails] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ── ADS VIEWS API ───────────────────────────────────────────
  recordAdView: async (adsId) => {
    try {
      const token = await getAuthToken(); // optional — agar route auth nahi maangta to bhi chalega
      const { status, data } = await postFormData('/ads-views', { ads_id: String(adsId) }, token);
      if (status === 200 || status === 201) return { ok: true, data };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.recordAdView] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ── NEWS VIEWS API ──────────────────────────────────────────
  // POST /news-views  (form-data: news_id) — ads wale /ads-views jaisa
  recordNewsView: async (newsId) => {
    try {
      const token = await getAuthToken();
      // Backend abhi login token maangta hai — guest ke liye call skip (error mat do)
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const id = Number(newsId);
      const { status, data } = await postJSON('/counts', { news_id: Number.isFinite(id) ? id : newsId }, token);
      if (status === 200 || status === 201) {
        return { ok: true, data, counts: data?.counts || data?.data || data };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.recordNewsView] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getAdViews: async (adsId) => {
    try {
      const { status, data } = await getJSON(`/ads-views/${adsId}`);
      if (status === 200 || status === 201) return { ok: true, views: data?.data || data?.views || data };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getAdViews] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ✅ NEW: /ads-views index route (image me diya hua GET /ads-views, public)
  getAdViewsList: async () => {
    try {
      // This request belongs to My Ads. Include a token when available so an
      // auth-protected backend does not return 401; public ad rendering never
      // needs to call this endpoint.
      const token = await getAuthToken();
      const { status, data } = await getJSON('/ads-views', token);
      if (status === 200 || status === 201) {
        const rawList = Array.isArray(data) ? data : (data?.data || data?.ads_views || data?.views || []);
        return { ok: true, views: rawList };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getAdViewsList] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ── ECOM ENQUIRIES API ──────────────────────────────────────
  getEcomEnquiries: async ({ type = null } = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await getJSON(`/ecom-enquiries${type ? `?type=${encodeURIComponent(type)}` : ''}`, token);
      if (status === 200 || status === 201) return { ok: true, enquiries: data?.ecom_enquiries || data?.data || data?.enquiries || [] };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getEcomEnquiries] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getReceivedEcomEnquiries: async ({ cursor = null, ecomId = null, status = null, perPage = 20, type = null } = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const q = [`per_page=${perPage}`];
      if (cursor) q.push(`cursor=${encodeURIComponent(cursor)}`);
      if (ecomId) q.push(`ecom_id=${encodeURIComponent(ecomId)}`);
      if (type) q.push(`type=${encodeURIComponent(type)}`); // 'ecom' | 'ads' (backend filter)
      if (status) q.push(`status=${encodeURIComponent(status)}`);
      const { status: code, data } = await getJSON(`/ecom-enquiries/received?${q.join('&')}`, token);
      if (code === 200 || code === 201) {
        const rawList = Array.isArray(data?.ecom_enquiries)
          ? data.ecom_enquiries
          : (Array.isArray(data?.data)
              ? data.data
              : (Array.isArray(data?.enquiries)
                  ? data.enquiries
                  : (Array.isArray(data) ? data : [])));
        return {
          ok: true,
          enquiries: rawList,
          hasMore: Boolean(data?.has_more),
          nextCursor: data?.next_cursor || null,
        };
      }
      if (code === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${code}).` };
    } catch (err) {
      console.error('[AuthAPI.getReceivedEcomEnquiries] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getEcomEnquiryById: async (id) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await getJSON(`/ecom-enquiries/${id}`, token);
      if (status === 200 || status === 201) return { ok: true, enquiry: data?.data || data?.enquiry || data };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (status === 404) return { ok: false, message: 'Enquiry not found.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getEcomEnquiryById] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  createEcomEnquiry: async (fields = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const normalizedFields = { ...fields };
      const rawQty = fields.quantity ?? fields.qty ?? fields.product_qty ?? fields.order_qty ?? '';
      if (rawQty !== undefined && rawQty !== null && String(rawQty).trim() !== '') {
        const cleanQty = String(rawQty).trim();
        normalizedFields.quantity = cleanQty;
        normalizedFields.qty = cleanQty;
        normalizedFields.order_qty = cleanQty;
      }
      const { status, data } = await postFormData('/ecom-enquiries', normalizedFields, token);
      if (status === 200 || status === 201) {
        const raw = data?.data || data?.enquiry || data || {};
        const q = normalizedFields.quantity || raw.quantity || raw.qty || '';
        const enquiry = {
          ...raw,
          qty: raw.qty ?? raw.quantity ?? q,
          quantity: raw.quantity ?? raw.qty ?? q,
          order_qty: raw.order_qty ?? q,
        };
        return { ok: true, enquiry, data: enquiry, qty: q, quantity: q, message: data?.message || 'Enquiry submitted.' };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.createEcomEnquiry] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  updateEcomEnquiry: async (id, fields = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await postFormData(`/ecom-enquiries/${id}`, { ...fields, _method: 'PUT' }, token);
      if (status === 200 || status === 201) return { ok: true, enquiry: data?.data || data?.enquiry || data };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (status === 404) return { ok: false, message: 'Enquiry not found.' };
      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.updateEcomEnquiry] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },


  // ── ADMIN: Ads + Ecom enquiries ek hi list me (type = ads / ecom) ──────────────
  // GET /admin-rti/ecom-enquiries            (optional ?enq_status=1|2|3)
  getAdminEcomEnquiries: async ({ enqStatus = null } = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const q = enqStatus ? `?enq_status=${encodeURIComponent(enqStatus)}` : '';
      const { status, data } = await getJSON(`/admin-rti/ecom-enquiries${q}`, token);
      if (status === 200 || status === 201) {
        return { ok: true, enquiries: data?.ecom_enquiries || data?.data || data?.enquiries || [] };
      }
      if (status === 401) return { ok: false, isAuth: true, message: data?.message || 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getAdminEcomEnquiries] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // PATCH /admin-rti/ecom-enquiries/{id}/status   { enq_status: 1 | 2 | 3 }
  updateAdminEcomEnquiryStatus: async (id, enqStatus) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const res = await fetch(`${BASE_URL}/admin-rti/ecom-enquiries/${id}/status`, {
        method: 'PATCH',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ enq_status: Number(enqStatus) }),
      });
      let json = await res.json().catch(() => null);
      let code = res.status;
      // PATCH block ho (403/405) to POST + `_method=PATCH` se retry
      if (code === 403 || code === 405) {
        const retry = await postFormData(`/admin-rti/ecom-enquiries/${id}/status`, { enq_status: Number(enqStatus), _method: 'PATCH' }, token);
        code = retry.status;
        json = retry.data;
      }
      if (code === 200 || code === 201) {
        return { ok: true, enquiry: json?.ecom_enquiry || json?.data?.ecom_enquiry || json?.data || null, message: json?.message || '' };
      }
      if (code === 401) return { ok: false, isAuth: true, message: json?.message || 'Session expired.' };
      if (code === 422) {
        const errors = json?.errors || {};
        const firstError = Object.values(errors).flat()[0] || json?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: json?.message || `Server error (${code}).` };
    } catch (err) {
      console.error('[AuthAPI.updateAdminEcomEnquiryStatus] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // PUT /ecom-enquiries/{id}  (JSON)  payload: { enq_status: 1 | 2 | 3 }   1 = New, 2 = Review, 3 = Closed
  // Success par backend `ecom_enquiry` (aur `enq_status_label`) return karta hai.
  updateEcomEnquiryStatus: async (id, enqStatus) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      let { status, data } = await putJSON(`/ecom-enquiries/${id}`, { enq_status: Number(enqStatus) }, token);
      // ✅ Server (ModSecurity) kabhi PUT ko 403/405 de deta hai — tab POST + `_method=PUT` se dobara try
      if (status === 403 || status === 405) {
        const retry = await postFormData(`/ecom-enquiries/${id}`, { enq_status: Number(enqStatus), _method: 'PUT' }, token);
        status = retry.status;
        data = retry.data;
      }
      if (status === 200 || status === 201) {
        return {
          ok: true,
          enquiry: data?.ecom_enquiry || data?.data?.ecom_enquiry || data?.data || null,
          message: data?.message || '',
        };
      }
      if (status === 401) return { ok: false, isAuth: true, message: data?.message || 'Session expired.' };
      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      // ✅ backend ka actual error message hi dikhana hai
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.updateEcomEnquiryStatus] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  deleteEcomEnquiry: async (id) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const response = await fetch(`${BASE_URL}/ecom-enquiries/${id}`, {
        method: 'DELETE',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      });
      const json = await response.json().catch(() => null);
      if (response.status === 200 || response.status === 201 || response.status === 204) {
        return { ok: true, message: json?.message || 'Enquiry deleted.' };
      }
      if (response.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (response.status === 404) return { ok: false, message: 'Enquiry not found.' };
      return { ok: false, message: json?.message || `Server error (${response.status}).` };
    } catch (err) {
      console.error('[AuthAPI.deleteEcomEnquiry] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ─────────────────────────────────────────────────────────
  // ECOM SUBSCRIPTIONS API (Sell screen ke monthly plans)
  // GET /ecom-subscriptions
  // Headers: Authorization: Bearer {token}
  // ─────────────────────────────────────────────────────────
  getEcomSubscriptions: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const { status, data } = await getJSON('/ecom-subscriptions', token);

      if (status === 200 || status === 201) {
        // ⚠️ ASSUMPTION: exact wrapper key backend se confirm nahi hai —
        // common patterns (ecom_subscriptions / data / plans) try kiye hain.
        console.log('[AuthAPI.getEcomSubscriptions] raw ->', status, JSON.stringify(data)?.slice(0, 600));
        const rawList = Array.isArray(data)
          ? data
          : (data?.ecom_subscriptions || data?.ecom_subscription_plans || data?.subscriptions || data?.data || data?.plans || []);
        return { ok: true, plans: rawList };
      }

      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getEcomSubscriptions] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please check your internet connection.' };
    }
  },

  // ─────────────────────────────────────────────────────────
  // ECOM DETAILS API (product add/update/delete/view/status)
  // GET /ecom-details is PUBLIC, baaki sab auth token se
  // ─────────────────────────────────────────────────────────
  clearEcomCache: () => {
    clearApiGetCache('/ecom');
  },

  getEcomDetails: async (opts = {}) => {
    try {
      if (opts?.skipCache) {
        clearApiGetCache('/ecom');
      }
      // Optional token: logged-in user ke liye backend mutual-block filter lagata hai, guest ke liye public rehta hai
      const token = await getAuthToken();
      let useToken = token;

      // Response kisi bhi shape me ho sakta hai: [..] / {data:[..]} / {data:{data:[..]}} / {ecom_details:[..]} / paginated
      const extractList = (d) => {
        if (Array.isArray(d)) return d;
        const candidates = [
          d?.data, d?.ecom_details, d?.ecom_detail, d?.details, d?.ecom, d?.items, d?.products,
          d?.data?.data, d?.data?.ecom_details, d?.ecom_details?.data, d?.details?.data,
        ];
        for (const c of candidates) if (Array.isArray(c)) return c;
        return [];
      };
      const fetchPage = async (qs) => {
        const sep = qs ? (qs.startsWith('?') ? '' : '?') : '';
        const url = qs ? `/ecom-details${sep}${qs}` : '/ecom-details';
        // 🐞 FIX: list GET ka default timeout 12s tha — product list bada ho ya proxy slow ho to request abort ho jaati thi
        // aur Buy page par list khali dikhti thi (error bhi nahi dikhta tha). Ab 30s + browser HTTP cache bypass (noStore).
        const getOpts = { noStore: true };
        let res = await getJSON(url, useToken, 30000, getOpts);
        if (res.status === 401 && useToken) {
          // Token format mismatch / session issue par guest request fallback karo taaki marketplace blank na ho
          useToken = null;
          res = await getJSON(url, null, 30000, getOpts);
        }
        return res;
      };

      // 1. Pehle standard /ecom-details fetch karo (bina kisi unsupported per_page query ke)
      let first = await fetchPage('');
      if (!(first.status === 200 || first.status === 201) && useToken) {
        useToken = null;
        first = await fetchPage('');
      }

      if (!(first.status === 200 || first.status === 201)) {
        console.warn('[AuthAPI.getEcomDetails] GET /ecom-details FAIL ->', first.status, first.data?.message || '');
        return { ok: false, status: first.status, message: first.data?.message || `Server error (${first.status}).` };
      }

      const all = [];
      const seen = new Set();
      const pushList = (list) => (Array.isArray(list) ? list : []).forEach((it) => {
        const key = it?.id != null ? String(it.id) : null;
        if (key && seen.has(key)) return;
        if (key) seen.add(key);
        all.push(it);
      });

      pushList(extractList(first.data));

      // 2. Agar response paginated hai to agle pages fetch karke jod lo
      // 🐞 FIX: pagination info kabhi top-level pe, kabhi meta / pagination / data / ecom_details ke andar aati hai.
      // Pehle sirf kuch shapes check hote the, isliye backend 10-10 product ke page deta to sirf pehla page aata tha
      // aur naya product (agle page par) Buy list me kabhi nahi aata tha.
      const findPageMeta = (body) => {
        const pools = [
          body, body?.meta, body?.pagination, body?.data, body?.data?.meta,
          body?.ecom_details, body?.ecom_detail, body?.details, body?.products, body?.items,
        ];
        for (const pool of pools) {
          if (pool && typeof pool === 'object' && !Array.isArray(pool)
            && (pool.last_page != null || pool.next_cursor != null || pool.next_page_url != null || pool.has_more != null)) {
            return pool;
          }
        }
        return {};
      };

      const meta = findPageMeta(first.data);
      const nextCursor = meta?.next_cursor || null;

      if (nextCursor && meta?.has_more !== false) {
        let cur = first;
        for (let i = 0; i < 20; i += 1) {
          const c = findPageMeta(cur.data)?.next_cursor;
          if (!c) break;
          const nxt = await fetchPage(`cursor=${encodeURIComponent(c)}`);
          if (!(nxt.status === 200 || nxt.status === 201)) break;
          const before = all.length;
          pushList(extractList(nxt.data));
          if (all.length === before) break; // koi naya product nahi mila — loop band
          cur = nxt;
        }
      } else {
        const curPage = Number(meta?.current_page || 1);
        const lastPage = Number(meta?.last_page || 0);
        const hasNextUrl = Boolean(meta?.next_page_url);
        if (lastPage > curPage || (!lastPage && hasNextUrl)) {
          const cap = lastPage ? Math.min(lastPage, curPage + 30) : curPage + 30;
          for (let p = curPage + 1; p <= cap; p += 1) {
            const nxt = await fetchPage(`page=${p}`);
            if (!(nxt.status === 200 || nxt.status === 201)) break;
            const list = extractList(nxt.data);
            if (!list.length) break;
            const before = all.length;
            pushList(list);
            if (all.length === before) break; // wahi purana page dobara aaya — loop band
            if (!lastPage && !findPageMeta(nxt.data)?.next_page_url) break;
          }
        }
      }

      if (__DEV__) {
        console.log('[AuthAPI.getEcomDetails] products fetched:', all.length);
        if (!all.length) console.warn('[AuthAPI.getEcomDetails] 200 aaya par list khali — response keys:', first.data && typeof first.data === 'object' ? Object.keys(first.data) : typeof first.data);
      }
      return { ok: true, details: all };
    } catch (err) {
      console.error('[AuthAPI.getEcomDetails] Error:', err);
      const timedOut = err?.name === 'AbortError';
      return { ok: false, isNetwork: true, message: timedOut ? 'Server ne list dene me bahut der lagayi (timeout).' : 'Network error — server tak request nahi pahunchi.' };
    }
  },

  getEcomDetailsById: async (id, { skipCache = false } = {}) => {
    try {
      const token = await getAuthToken();
      const endpoint = `/ecom-details/${encodeURIComponent(String(id))}`;
      let { status, data } = await getJSON(endpoint, token, null, { skipCache });
      if (status === 401 && token) {
        const retry = await getJSON(endpoint, null, null, { skipCache });
        status = retry.status;
        data = retry.data;
      }
      if (status === 200 || status === 201) return { ok: true, detail: data?.data || data?.ecom_detail || data?.ecom_details || data?.detail || data };
      if (status === 404) return { ok: false, status, message: 'Product not found.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getEcomDetailsById] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  createEcomDetails: async ({
    ecomSubId, category, productName, inStock = true, price, description, city, contact,
    startDate = '', endDate = '', images = [],
  }) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      const formData = new FormData();
      formData.append('ecom_sub_id', String(ecomSubId ?? ''));
      formData.append('category', category || '');
      formData.append('product_name', productName || '');
      // ✅ quantity field hata diya — ab sirf stock status (1 = In Stock, 0 = Out of Stock)
      formData.append('in_stock', [false, 0, '0', 'false'].includes(inStock) ? '0' : '1');
      formData.append('price', String(price ?? ''));
      formData.append('description', description || '');
      formData.append('city', city || '');
      // ⚠️ backend field name "conatct" (typo) hai, curl example ke hisaab se waisa hi bhejna hai; dono bhejte hain
      formData.append('conatct', contact || '');
      formData.append('contact', contact || '');
      // Product add hote hi live (admin approval ke bina) — status 1 = active/visible
      formData.append('status', '1');
      formData.append('is_approved', '1');
      if (startDate) formData.append('start_date', startDate);
      if (endDate) formData.append('end_date', endDate);

      for (let idx = 0; idx < (images || []).length; idx += 1) {
        const img = images[idx];
        if (!img) continue;
        if (Platform.OS === 'web') {
          let imageBlob = img instanceof Blob ? img : null;
          const imageUri = typeof img === 'string' ? img : (img.previewUri || img.uri || '');
          if (!imageBlob && isIdbMediaUri(imageUri)) imageBlob = await getIdbMediaBlob(imageUri);
          if (!imageBlob && imageUri) {
            try { imageBlob = await fetch(imageUri).then((response) => response.blob()); } catch { /* validation below handles it */ }
          }
          if (imageBlob) formData.append('images[]', imageBlob, img.name || `image_${idx}.jpg`);
        } else {
          formData.append('images[]', {
            uri: img.uri || img,
            type: img.type || 'image/jpeg',
            name: img.name || `image_${idx}.jpg`,
          });
        }
      }

      const res = await fetch(`${BASE_URL}/ecom-details`, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        body: formData,
      });

      const json = await res.json().catch(() => null);
      if (res.status === 200 || res.status === 201) {
        clearApiGetCache('/ecom'); // raw fetch hai — GET cache khud saaf karo, warna naya product list me nahi aata
        return { ok: true, detail: json?.data || json?.ecom_detail || json?.ecom_details || json?.detail || json };
      }
      // ✅ FIX: backend "Token has expired." bhi 401 ke sath dega, isko clearly session-expired maano
      if (res.status === 401) return { ok: false, isAuth: true, message: json?.message || 'Session expired. Please login again.' };
      if (res.status === 422) {
        const errors = json?.errors || {};
        const firstError = Object.values(errors).flat()[0] || json?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: json?.message || `Server error (${res.status}).` };
    } catch (err) {
      console.error('[AuthAPI.createEcomDetails] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  updateEcomDetails: async (id, fields = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };

      // 🐞 FIX: images ab update me bhi jaati hain (pehle sirf text fields jaate the, isliye image change kabhi save nahi hota tha)
      const { images = [], ...plainFields } = fields || {};
      const formData = new FormData();
      Object.entries(plainFields).forEach(([key, value]) => {
        if (key === '_method') return;
        if (value !== undefined && value !== null) formData.append(key, String(value));
      });

      for (let idx = 0; idx < (images || []).length; idx += 1) {
        const img = images[idx];
        if (!img) continue;
        if (Platform.OS === 'web') {
          let imageBlob = img instanceof Blob ? img : null;
          const imageUri = typeof img === 'string' ? img : (img.previewUri || img.uri || '');
          if (!imageBlob && isIdbMediaUri(imageUri)) imageBlob = await getIdbMediaBlob(imageUri);
          if (!imageBlob && imageUri) {
            try { imageBlob = await fetch(imageUri).then((response) => response.blob()); } catch { /* skip */ }
          }
          if (imageBlob) formData.append('images[]', imageBlob, img.name || `image_${idx}.jpg`);
        } else {
          formData.append('images[]', {
            uri: img.uri || img,
            type: img.type || 'image/jpeg',
            name: img.name || `image_${idx}.jpg`,
          });
        }
      }

      const res = await fetch(`${BASE_URL}/ecom-details/${id}`, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        body: formData,
      });
      const json = await res.json().catch(() => null);
      console.log('[AuthAPI.updateEcomDetails] status:', res.status, 'id:', id, 'resp keys:', json && typeof json === 'object' ? Object.keys(json) : typeof json);
      if (res.status === 200 || res.status === 201) {
        clearApiGetCache('/ecom'); // raw fetch hai — GET cache saaf karo taaki update turant dikhe
        return { ok: true, detail: json?.data || json?.ecom_detail || json?.ecom_details || json?.detail || json };
      }
      if (res.status === 401) return { ok: false, isAuth: true, message: json?.message || 'Session expired. Please login again.' };
      if (res.status === 404) return { ok: false, message: 'Product not found.' };
      if (res.status === 422) {
        const errors = json?.errors || {};
        const firstError = Object.values(errors).flat()[0] || json?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: json?.message || `Server error (${res.status}).` };
    } catch (err) {
      console.error('[AuthAPI.updateEcomDetails] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  updateEcomDetailsStatus: async (id, statusValue) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const formData = new FormData();
      formData.append('status', String(statusValue));
      const res = await fetch(`${BASE_URL}/ecom-details/${id}`, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        body: formData,
      });
      const json = await res.json().catch(() => null);
      if (res.status === 200 || res.status === 201) {
        clearApiGetCache('/ecom');
        return { ok: true, detail: json?.ecom_detail || json?.data || json?.detail || json };
      }
      if (res.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (res.status === 404) return { ok: false, message: 'Product not found.' };
      return { ok: false, message: json?.message || `Server error (${res.status}).` };
    } catch (err) {
      console.error('[AuthAPI.updateEcomDetailsStatus] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ✅ Seller ka In Stock / Out of Stock toggle  →  POST /ecom-details/{id}
  updateEcomDetailsStock: async (id, inStock) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const formData = new FormData();
      formData.append('in_stock', toBinaryFlag(inStock));
      const res = await fetch(`${BASE_URL}/ecom-details/${id}`, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        body: formData,
      });
      const json = await res.json().catch(() => null);
      if (res.status === 200 || res.status === 201) {
        clearApiGetCache('/ecom');
        return { ok: true, detail: json?.data || json?.detail || json };
      }
      if (res.status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (res.status === 403) return { ok: false, message: 'You can update only your own product.' };
      if (res.status === 404) return { ok: false, message: 'Product not found.' };
      return { ok: false, message: json?.message || `Server error (${res.status}).` };
    } catch (err) {
      console.error('[AuthAPI.updateEcomDetailsStock] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  deleteEcomDetails: async (id) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await fetchWithDebug(`/ecom-details/${encodeURIComponent(String(id))}`, {
        method: 'DELETE',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      });
      if ((status === 200 || status === 204) && data?.success !== false && data?.ok !== false) {
        return { ok: true, message: data?.message || 'Product deleted.' };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (status === 403) return { ok: false, message: 'You can delete only your own product.' };
      if (status === 404) return { ok: false, message: 'Product not found.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.deleteEcomDetails] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getMyNews: async ({ type } = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const typeQs = type === 1 || type === 2 ? `?type=${type}` : '';
      const { status, data } = await getJSON(`/my-news${typeQs}`, token);
      if (status === 200 || status === 201) return { ok: true, news: data?.data || data?.news || data };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch {
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getMyNewsById: async (id) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await getJSON(`/my-news/${id}`, token);
      if (status === 200 || status === 201) return { ok: true, news: data?.data || data?.news || data };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      if (status === 404) return { ok: false, message: 'News not found.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getMyNewsById] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }

  },
  // ── YOUTUBE LIVE STREAMING API ──────────────────────────────
  getYoutubeAuthUrl: async () => {
    const token = await getAuthToken();
    if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
    try {
      const { status, data } = await getJSON('/youtube/auth', token);
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      const authUrl = data?.authorization_url || data?.data?.authorization_url || data?.url;
      if ((status === 200 || status === 201) && authUrl) {
        return { ok: true, url: authUrl };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getYoutubeAuthUrl] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getYoutubeConnectionStatus: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false };
      const { status, data } = await getJSON('/youtube/connection-status', token);
      return { ok: status === 200, connected: data?.connected === true };
    } catch {
      return { ok: false };
    }
  },
  getYoutubeLiveList: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await getJSON('/youtube/live/list', token);
      if (status === 200 || status === 201) {
        const liveData = data?.data;
        // Backend may return a plain array, a single object, or an object wrapping the list
        // ({ items|broadcasts|streams: [...], counts|summary|stats: { live, upcoming, ended } }).
        const listFromObj = liveData && !Array.isArray(liveData)
          ? (liveData.items || liveData.broadcasts || liveData.streams || liveData.list)
          : null;
        const items = Array.isArray(liveData)
          ? liveData
          : Array.isArray(listFromObj)
            ? listFromObj
            : (liveData?.watch_url ? [liveData] : []);
        const rawCounts = data?.counts || data?.summary || data?.stats
          || liveData?.counts || liveData?.summary || liveData?.stats || null;
        return { ok: true, items, counts: rawCounts };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getYoutubeLiveList] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },
  createYoutubeLive: async (streamTitle, privacyStatus = 'unlisted', scheduledStartTime) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await postJSON('/youtube/live/create', {
        title: streamTitle,                 // 'stream_title' nahi, backend 'title' maangta hai
        privacyStatus,
        scheduledStartTime,                 // ISO string
        // The backend must pass this to YouTube's liveBroadcast.contentDetails
        // so the returned watch URL can play inside the app's WebView.
        enableEmbed: true,
      }, token);
      if (status === 200 || status === 201) return { ok: true, data: data?.data || data };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.createYoutubeLive] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  startYoutubeBroadcast: async (broadcastId) => {
    try {
      const token = await getAuthToken();
      if (!token) {
        return { ok: false, isAuth: true, message: "Not logged in." };
      }

      const { status, data } = await postJSON(
        "/youtube/live/start",
        { broadcast_id: broadcastId },
        token
      );

      if (status === 200 || status === 201) {
        return { ok: true, data };
      }

      return {
        ok: false,
        status,
        message: data?.message || data?.error?.message || `Server error (${status}).`,
      };
    } catch (err) {
      console.error(err);

      return {
        ok: false,
        isNetwork: true,
        message: "Network error.",
      };
    }
  },

  endYoutubeBroadcast: async (broadcastId) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await postJSON('/youtube/live/end', { broadcast_id: broadcastId }, token);
      if (status === 200 || status === 201) return { ok: true, data };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.endYoutubeBroadcast] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ── FOLLOW / BLOCK API ──────────────────────────────────────
  followUserApi: async (userId, targetEmail = '') => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const cleanUid = (userId != null && String(userId) !== '' && String(userId) !== 'null' && String(userId) !== 'undefined') ? String(userId).trim() : null;
      if (!cleanUid) {
        return { ok: false, message: 'The user id field is required.' };
      }
      const payload = {
        user_id: cleanUid,
        target_id: cleanUid,
        target_user_id: cleanUid,
        id: cleanUid,
        ...(targetEmail ? { email: targetEmail, target_email: targetEmail } : {}),
      };
      const { status, data } = await postJSON('/users/follow', payload, token);
      if (status === 200 || status === 201) return { ok: true, data };
      const msg = String(data?.message || '').toLowerCase();
      if (msg.includes('already follow') || msg.includes('already following')) {
        return { ok: true, data, already: true };
      }
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.followUserApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  unfollowUserApi: async (userId, targetEmail = '') => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const cleanUid = (userId != null && String(userId) !== '' && String(userId) !== 'null' && String(userId) !== 'undefined') ? String(userId).trim() : null;
      if (!cleanUid) {
        return { ok: false, message: 'The user id field is required.' };
      }
      const payload = {
        user_id: cleanUid,
        target_id: cleanUid,
        target_user_id: cleanUid,
        id: cleanUid,
        ...(targetEmail ? { email: targetEmail, target_email: targetEmail } : {}),
      };
      const { status, data } = await postJSON('/users/unfollow', payload, token);
      if (status === 200 || status === 201) return { ok: true, data };
      const msg = String(data?.message || '').toLowerCase();
      if (msg.includes('not follow') || msg.includes('already unfollow')) {
        return { ok: true, data, already: true };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.unfollowUserApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getFollowersApi: (userId, options) => getFollowList('followers', userId, options),

  getFollowingApi: (userId, options) => getFollowList('following', userId, options),

  blockUserApi: async (userId) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const cleanUid = (userId != null && String(userId) !== '' && String(userId) !== 'null' && String(userId) !== 'undefined') ? String(userId).trim() : null;
      if (!cleanUid) return { ok: false, message: 'The user id field is required.' };
      const { status, data } = await postJSON('/users/block', { user_id: cleanUid }, token);
      if (status === 200 || status === 201) return { ok: true, data };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.blockUserApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  unblockUserApi: async (userId) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const cleanUid = (userId != null && String(userId) !== '' && String(userId) !== 'null' && String(userId) !== 'undefined') ? String(userId).trim() : null;
      if (!cleanUid) return { ok: false, message: 'The user id field is required.' };
      const { status, data } = await postJSON('/users/unblock', { user_id: cleanUid }, token);
      if (status === 200 || status === 201) return { ok: true, data };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.unblockUserApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },
  // ─────────────────────────────────────────────────────────
  // REPORT API  (POST /news/{id}/report , POST /users/{id}/report)
  // body: { reason (required), details (optional) }
  // 200/201 -> { message, report_id } | 401 login nahi | 404 post/user nahi | 422 validation
  // ─────────────────────────────────────────────────────────
  reportNewsApi: async (newsId, { reason, details } = {}) => {
    return AuthAPI._submitReport(`/news/${encodeURIComponent(String(newsId ?? '').trim())}/report`, newsId, { reason, details }, 'post');
  },

  reportUserApi: async (userId, { reason, details } = {}) => {
    return AuthAPI._submitReport(`/users/${encodeURIComponent(String(userId ?? '').trim())}/report`, userId, { reason, details }, 'account');
  },

  _submitReport: async (endpoint, targetId, { reason, details } = {}, kind = 'post') => {
    try {
      const cleanReason = String(reason || '').trim();
      if (!String(targetId ?? '').trim()) return { ok: false, status: 404, message: kind === 'account' ? 'Unable to identify this account.' : 'Unable to identify this post.' };
      if (!cleanReason) return { ok: false, status: 422, message: 'Please select a reason.' };
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, status: 401, message: 'Please login to submit a report.' };
      const body = { reason: cleanReason };
      const cleanDetails = String(details || '').trim();
      if (cleanDetails) body.details = cleanDetails;
      const { status, data } = await postJSON(endpoint, body, token);
      if (status === 200 || status === 201) {
        return { ok: true, status, reportId: data?.report_id ?? null, message: data?.message || 'Report submitted successfully.' };
      }
      if (status === 401) return { ok: false, isAuth: true, status, message: 'Please login to submit a report.' };
      if (status === 404) return { ok: false, status, message: kind === 'account' ? 'This account does not exist anymore.' : 'This post does not exist anymore.' };
      if (status === 422) {
        // Laravel validation: { message, errors: { reason: ['...'] } }
        const firstError = data?.errors && typeof data.errors === 'object'
          ? Object.values(data.errors).flat().find(Boolean)
          : '';
        return {
          ok: false,
          status,
          message: data?.message || firstError || (kind === 'account' ? "You can't report your own account." : "You can't report your own post."),
        };
      }
      return { ok: false, status, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI._submitReport] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error. Please try again.' };
    }
  },

  getBlockedUsersApi: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await getJSON('/users/blocked', token);
      if (status === 200 || status === 201) return { ok: true, list: data?.blocked_users || data?.data || data || [] };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getBlockedUsersApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  // ─────────────────────────────────────────────────────────
  // WALLET API
  // ─────────────────────────────────────────────────────────
  getWalletApi: async () => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await getJSON('/wallet', token);
      if (status === 200) return { ok: true, wallet: data?.wallet || null };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getWalletApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getWalletCommissionsApi: async ({ status: statusFilter, level, page = 1, perPage = 20 } = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const params = new URLSearchParams();
      (Array.isArray(statusFilter) ? statusFilter : statusFilter ? [statusFilter] : []).forEach((s) => params.append('status[]', s));
      if (level) params.append('level', level);
      params.append('page', page);
      params.append('per_page', perPage);
      const { status, data } = await getJSON(`/wallet/commissions?${params.toString()}`, token);
      if (status === 200) return { ok: true, commissions: data?.data || data?.commissions || [], meta: data?.meta || null };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getWalletCommissionsApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getWalletTransactionsApi: async ({ type, page = 1, perPage = 20 } = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const params = new URLSearchParams();
      (Array.isArray(type) ? type : type ? [type] : []).forEach((t) => params.append('type[]', t));
      params.append('page', page);
      params.append('per_page', perPage);
      const { status, data } = await getJSON(`/wallet/transactions?${params.toString()}`, token);
      if (status === 200) return { ok: true, transactions: data?.data || data?.transactions || [], meta: data?.meta || null };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getWalletTransactionsApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  getWalletWithdrawalsApi: async ({ page = 1, perPage = 20 } = {}) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await getJSON(`/wallet/withdrawals?page=${page}&per_page=${perPage}`, token);
      if (status === 200) return { ok: true, requests: data?.data || data?.withdrawals || [], meta: data?.meta || null };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.getWalletWithdrawalsApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  createWithdrawalApi: async (payload) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const { status, data } = await postJSON('/wallet/withdrawals', payload, token);
      if (status === 201 || status === 200) return { ok: true, withdrawal: data?.withdrawal || null, wallet: data?.wallet || null };
      if (status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      if (status === 422) {
        const errors = data?.errors || {};
        const firstError = Object.values(errors).flat()[0] || data?.message || 'Validation failed.';
        return { ok: false, message: firstError, errors };
      }
      return { ok: false, message: data?.message || `Server error (${status}).` };
    } catch (err) {
      console.error('[AuthAPI.createWithdrawalApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  cancelWithdrawalApi: async (id) => {
    try {
      const token = await getAuthToken();
      if (!token) return { ok: false, isAuth: true, message: 'Not logged in.' };
      const res = await fetch(`${BASE_URL}/wallet/withdrawals/${id}/cancel`, {
        method: 'PATCH',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => null);
      if (res.status === 200 || res.status === 201) return { ok: true, wallet: json?.wallet || null };
      if (res.status === 401) return { ok: false, isAuth: true, message: 'Session expired. Please login again.' };
      return { ok: false, message: json?.message || `Server error (${res.status}).` };
    } catch (err) {
      console.error('[AuthAPI.cancelWithdrawalApi] Error:', err);
      return { ok: false, isNetwork: true, message: 'Network error.' };
    }
  },

  clearApiGetCache: (pattern = null) => {
    clearApiGetCache(pattern);
  },
};

// hide_ads refresh (subscription purchase / plan expire / login) isi se chalta hai — hamesha fresh check (cache skip)
registerAdsRefresher(() => AuthAPI.getAdsDetails({ force: true }));

export { postFormData, postJSON, putJSON, getJSON, clearApiGetCache };