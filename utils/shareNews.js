// utils/shareNews.js
// News sharing embeds the post's branding and configured audio into the video attachment.
import { Platform, Share } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { brandedFrameFromStory, composeFramedImageAsVideoWeb, exportOptsFromStory, frameOptsFromStory, getVideoWithMusic, needsVideoMerge, shareWatermarkFromStory, toCorsSafeMediaUrl } from './videoWithMusic';
import { createStillVideoNative } from './videoOverlayNative';
import * as Sharing from 'expo-sharing';
import { getReferralInfo } from './Referralservice';
import { composeFramedImageWeb } from './composeFramedImage';
import { resolveMediaUrl } from './storyHelpers';
import { AuthAPI } from '../auth/ClientAPI/AuthApi';
import { DEFAULT_FRAME_ID, normalizeFrameTemplateId } from '../constants/frameTemplates';

const APP_NAME = 'RTI Voice';
// Play Store / app download link — apna final link yahan daalo.
const SITE_URL = (process.env.EXPO_PUBLIC_SITE_URL || 'https://uat.bhartiyamahitiadhikar.com').replace(/\/+$/, '');
export const APP_DOWNLOAD_LINK = `${SITE_URL}/app`;

// ── Referral ───────────────────────────────────────────────────────────────────
// Logged-in user ka referral code backend (/referral) se aata hai.
export async function getMyReferralCode() {
  try {
    const info = await getReferralInfo();
    return info?.ok ? String(info.code || '') : '';
  } catch {
    return '';
  }
}

// News link ke saath ?ref=CODE attach. Pehle se ref ho to replace.
export function attachReferral(link, code) {
  const base = String(link || '').trim();
  const c = String(code || '').trim();
  if (!base || !c) return base;
  const noRef = base.replace(/([?&])ref=[^&#]*(&)?/i, (m, p1, p2) => (p2 ? p1 : '')).replace(/[?&]$/, '');
  const hashIdx = noRef.indexOf('#');
  const main = hashIdx >= 0 ? noRef.slice(0, hashIdx) : noRef;
  const hash = hashIdx >= 0 ? noRef.slice(hashIdx) : '';
  return `${main}${main.includes('?') ? '&' : '?'}ref=${encodeURIComponent(c)}${hash}`;
}

const mediaValue = (value) => {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') return String(value.uri || value.url || value.src || value.path || value.file || '').trim();
  return '';
};

// Resolve the API media URL for local playback/download operations only.
export function getBackendShareUrl(story) {
  const s = story || {};
  const video = Number(s.media_type ?? s.mediaType) === 2 || /video/i.test(String(s.mediaType || s.media_type || ''))
    || Boolean(s.video_url || s.videoUrl || s.video || s.branded_video || s.brandedVideo);
  const candidates = video
    ? [s.media_url, s.media, s.video_url, s.videoUrl, s.video, s.branded_video, s.brandedVideo]
    : [s.media_url, s.media, s.image_url, s.imageUrl, s.image, ...(Array.isArray(s.images) ? s.images : []), s.thumbnail_url];
  for (const candidate of candidates) {
    const value = mediaValue(candidate).replace(/\\\//g, '/');
    if (value) return resolveMediaUrl(value);
  }
  // Older normalized feed objects may carry the chosen media under these fields.
  for (const candidate of [s.video_url, s.video, s.image_url, s.image, s.media_url, s.media]) {
    const value = mediaValue(candidate).replace(/\\\//g, '/');
    if (value) return resolveMediaUrl(value);
  }
  return '';
}

export function getPublicNewsUrl(story) {
  const id = story?.id ?? story?._id ?? story?.news_id ?? story?.newsId;
  return id === undefined || id === null || String(id).trim() === ''
    ? ''
    : `${SITE_URL}/news/${encodeURIComponent(String(id).trim())}`;
}

const flagValue = (value, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback;
  return [1, '1', true, 'true', 'yes'].includes(typeof value === 'string' ? value.toLowerCase() : value);
};

async function fetchShareStory(story) {
  const id = story?.id ?? story?._id ?? story?.news_id ?? story?.newsId;
  if (id === undefined || id === null || id === '') return story || {};
  try {
    const response = await AuthAPI.getNewsById(id);
    const raw = response?.ok ? (response.news?.news || response.news?.data || response.news) : null;
    if (!raw || typeof raw !== 'object') return story || {};
    const rawVideo = mediaValue(raw.video_url || raw.videoUrl || raw.video || raw.media_url || raw.media);
    const videoUrl = rawVideo ? resolveMediaUrl(rawVideo) : '';
    const hasFrameSetting = raw.use_frame !== undefined || raw.useFrame !== undefined;
    const rawTemplate = raw.frame_template ?? raw.frameTemplate ?? raw.template_id ?? raw.templateId ?? raw.frame_id ?? raw.frameId;
    const hasTemplateSetting = rawTemplate !== undefined;
    const hasMuteSetting = raw.mute_original !== undefined || raw.muteOriginal !== undefined;
    const volume = raw.music_volume ?? raw.musicVolume;
    return {
      ...(story || {}),
      ...raw,
      id,
      title: raw.tittle || raw.title || story?.title || '',
      description: raw.description || raw.sub_tittle || raw.subtitle || story?.description || '',
      media_type: raw.media_type ?? raw.mediaType ?? story?.media_type,
      video: videoUrl || story?.video || story?.media,
      media: videoUrl || story?.media,
      useFrame: hasFrameSetting
        ? flagValue(raw.use_frame ?? raw.useFrame)
        : (Boolean(String(rawTemplate || '').trim()) || flagValue(story?.useFrame ?? story?.use_frame)),
      frameTemplate: hasTemplateSetting
        ? normalizeFrameTemplateId(rawTemplate)
        : normalizeFrameTemplateId(story?.frameTemplate ?? story?.frame_template ?? story?.frameId ?? story?.frame_id),
      musicUrl: String(raw.music_url ?? raw.musicUrl ?? story?.musicUrl ?? story?.music_url ?? '').trim(),
      musicVolume: Number.isFinite(Number(volume ?? story?.musicVolume ?? story?.music_volume))
        ? Number(volume ?? story?.musicVolume ?? story?.music_volume) : 0.6,
      muteOriginal: hasMuteSetting
        ? flagValue(raw.mute_original ?? raw.muteOriginal)
        : flagValue(story?.muteOriginal ?? story?.mute_original),
      voiceUri: raw.voice_url || raw.voice || story?.voiceUri || story?.voice_url || null,
    };
  } catch (error) {
    console.warn('[shareNews] News details fetch failed; using feed response:', error?.message || error);
    return story || {};
  }
}

// ── Message pattern (reference screenshot jaisa) ───────────────────────────────
//   *Title*
//
//   तुमच्या परिसरातील सर्व बातम्या पाहण्यासाठी आणि
//   *बातम्या शेअर करून कमाई करण्यासाठी RTI Voice ॲप डाउनलोड करा* 👇
//
//   <link?ref=CODE>
export function buildShareText({ title, link, language = 'mr' }) {
  const t = String(title || '').trim();
  const lines = {
    mr: `तुमच्या परिसरातील सर्व बातम्या पाहण्यासाठी आणि\n*बातम्या शेअर करून कमाई करण्यासाठी ${APP_NAME} ॲप डाउनलोड करा* 👇`,
    hi: `अपने क्षेत्र की सभी खबरें देखने और\n*खबरें शेयर करके कमाई करने के लिए ${APP_NAME} ऐप डाउनलोड करें* 👇`,
    en: `To see all news from your area and\n*earn by sharing news, download the ${APP_NAME} app* 👇`,
  };
  const promo = lines[language] || lines.mr;
  return `${t ? `*${t}*\n\n` : ''}${promo}\n\n${link}`;
}

function buildMediaShareText(story, link) {
  const title = String(story?.title || story?.tittle || '').trim();
  const description = String(story?.description || story?.sub_title || story?.sub_tittle || story?.subtitle || '').trim();
  return [title, description, link].filter(Boolean).join('\n\n');
}

export async function shareNewsLink({ story, postLink, language }) {
  const canonical = getPublicNewsUrl(story);
  const link = canonical || (/^https:\/\/rtinews\.in\/news\/[\w-]+$/i.test(String(postLink || '').trim()) ? String(postLink).trim() : '');
  if (!link) return { result: null, link, code: '' };
  const message = buildShareText({ title: story?.title, link, language });
  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: String(story?.title || ''), text: message });
        return { result: { action: Share.sharedAction }, link, code: '' };
      } catch (error) {
        if (error?.name === 'AbortError') return { result: { action: Share.dismissedAction }, link, code: '' };
      }
    }
    const needsPaste = await copyToClipboard(link);
    return { result: { action: Share.dismissedAction }, link, code: '', needsPaste };
  }
  const result = await Share.share(
    Platform.OS === 'ios' ? { message, url: link } : { message },
    { dialogTitle: 'Share' }
  );
  return { result, link, code: '' };
}

// ── Media share ────────────────────────────────────────────────────────────────
const extFromUrl = (u, fallback) => {
  const m = String(u || '').split('?')[0].match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1].toLowerCase() : fallback;
};

async function downloadToCache(url, fallbackExt) {
  const dest = `${FileSystem.cacheDirectory}share-${Date.now()}.${extFromUrl(url, fallbackExt)}`;
  const res = await FileSystem.downloadAsync(url, dest);
  if (res.status && res.status >= 400) {
    await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
    throw new Error(`download failed (${res.status})`);
  }
  return res.uri;
}

// Compatibility helper: preserve the source video unless frame/audio processing is configured.
export async function shareVideoFile(videoUrl, opts = {}) {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing not available');
  const m = await getVideoWithMusic(videoUrl, opts);
  if (!m.uri || m.error) throw new Error(m.error || 'Could not prepare the video for sharing.');
  const local = /^https?:/i.test(m.uri) ? await downloadToCache(m.uri, 'mp4') : m.uri;
  try {
  await Sharing.shareAsync(local, { mimeType: 'video/mp4', dialogTitle: 'Share video', UTI: 'public.mpeg-4' });
  } finally {
    if (m.owned || local !== m.uri) await FileSystem.deleteAsync(local, { idempotent: true }).catch(() => {});
  }
}

// Branded image (ViewShot se bani file) share.
export async function shareImageFile(localUri) {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing not available');
  await Sharing.shareAsync(localUri, { mimeType: 'image/jpeg', dialogTitle: 'Share image', UTI: 'public.jpeg' });
}

// ── WEB: video (frame + music) + news link ek saath ─────────────────────────────
// Browser share ke liye taaza click maangta hai, aur video banne me time lagta hai — isliye file taiyaar hone ke baad
// `confirm()` (existing popup me "Share" button) se user ka naya tap lete hain.
// Return: { handled: true }  => share ho gaya / user ne cancel kiya.
//         { handled: false } => browser file-share support nahi karta / video nahi bani — caller link share kare.
export async function shareVideoWithLinkWeb({ story, postLink, language, videoUrl, opts, confirm }) {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return { handled: false };
  let blob;
  let ext = 'mp4';
  let cleanup = () => {};
  if (needsVideoMerge(opts)) {
    const m = await getVideoWithMusic(videoUrl, opts);
    if (!m.merged || !m.blob) return { handled: false };
    blob = m.blob;
    ext = m.ext || ext;
    cleanup = () => { try { if (m.owned) URL.revokeObjectURL(m.uri); } catch (_) {} };
  } else {
    const response = await fetch(toCorsSafeMediaUrl(videoUrl), { mode: 'cors', cache: 'no-store' });
    if (!response.ok) return { handled: false };
    blob = await response.blob();
    ext = extFromUrl(videoUrl, ext);
  }
  try {
    const file = new File([blob], `rti-news-video-${Date.now()}.${ext}`, { type: blob.type || 'video/mp4' });
    if (!navigator.canShare({ files: [file] })) return { handled: false };
    const code = await getMyReferralCode();
    const link = attachReferral(postLink, code);
    const message = buildShareText({ title: story?.title, link, language });
    const ok = confirm ? await confirm() : true;
    if (!ok) return { handled: true, shared: false };
    await navigator.share({ files: [file], title: String(story?.title || ''), text: message });
    return { handled: true, shared: true, link, code };
  } catch (e) {
    if (e && e.name === 'AbortError') return { handled: true, shared: false };   // user ne share sheet band ki
    return { handled: false };
  } finally {
    cleanup();
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// ONE-TAP SHARE: media (video / image, frame + music ke saath) + news link ek saath
// ═════════════════════════════════════════════════════════════════════════════
// Shared link opens the public frontend news page, while the attached video keeps its full source duration.
//
//  WEB    : navigator.share({ files, text }) => file + title + link ek hi share me. Support na ho to link-only share.
//  ANDROID: react-native-share (installed ho to) => file + message (caption me link). Na ho to file share + link clipboard me copy.
//  iOS    : WhatsApp file ke saath text ignore karta hai, isliye link clipboard me bhi copy hota hai ("paste in caption").

// Metro dynamic require(name) allow nahi karta — har optional package ka static require try/catch me
function loadClipboardModule() {
  try {
    // eslint-disable-next-line global-require
    return require('expo-clipboard');
  } catch (_) {
    return null;
  }
}

function loadRNShareModule() {
  try {
    // eslint-disable-next-line global-require
    return require('react-native-share');
  } catch (_) {
    return null;
  }
}

async function copyToClipboard(text) {
  try {
    const EC = loadClipboardModule();
    if (EC?.setStringAsync) { await EC.setStringAsync(String(text)); return true; }
  } catch (_) { /* ignore */ }
  try {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(String(text));
      return true;
    }
    // eslint-disable-next-line global-require
    const { Clipboard } = require('react-native');
    if (Clipboard?.setString) { Clipboard.setString(String(text)); return true; }
  } catch (_) { /* ignore */ }
  return false;
}

const mimeForKind = (kind, uri) => {
  const e = extFromUrl(uri, kind === 'video' ? 'mp4' : 'jpg');
  if (kind === 'video') return e === 'webm' ? 'video/webm' : e === 'mov' ? 'video/quicktime' : 'video/mp4';
  return e === 'png' ? 'image/png' : e === 'webp' ? 'image/webp' : 'image/jpeg';
};

// ── WEB: file + link ──────────────────────────────────────────────────────────
async function prepareWebFile({ kind, mediaUrl, opts, frame, animatedImage }) {
  const safeMediaUrl = toCorsSafeMediaUrl(mediaUrl);
  if (kind === 'image' && animatedImage) {
    const result = await composeFramedImageAsVideoWeb(safeMediaUrl, { ...opts, frame, duration: 8 });
    return { blob: result.blob, ext: result.ext, cleanup: () => URL.revokeObjectURL(result.uri) };
  }
  if (kind === 'video') {
    const fetchOriginal = async () => {
      const response = await fetch(safeMediaUrl, { mode: 'cors', cache: 'no-store' });
      if (!response.ok) throw new Error('Video could not be downloaded for sharing.');
      const blob = await response.blob();
      const contentType = String(blob.type || '').toLowerCase();
      if (!blob.size || contentType.includes('text/') || contentType.includes('html') || contentType.includes('json')) {
        throw new Error('The video file is unavailable for sharing.');
      }
      return { blob, ext: extFromUrl(safeMediaUrl, 'mp4'), cleanup: () => {} };
    };
    if (!needsVideoMerge(opts)) {
      return fetchOriginal();
    }
    const m = await getVideoWithMusic(safeMediaUrl, opts);
    if (!m.merged || !m.blob) {
      throw new Error(m.error || 'Could not prepare the video with its news frame.');
    }
    return { blob: m.blob, ext: m.ext || 'mp4', cleanup: () => { try { if (m.owned) URL.revokeObjectURL(m.uri); } catch (_) { /* ignore */ } } };
  }
  const c = await composeFramedImageWeb(safeMediaUrl, frame);
  return { blob: c.blob, ext: c.ext, cleanup: () => { try { URL.revokeObjectURL(c.uri); } catch (_) { /* ignore */ } } };
}

async function shareWebPackage({ story, kind, mediaUrl, opts, frame, message, link, confirm, animatedImage }) {
  let prepared = null;
  try {
    prepared = await prepareWebFile({ kind, mediaUrl, opts, frame, animatedImage });
    const type = prepared.blob.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg');
    const fileName = `rti-news-${animatedImage ? 'video' : kind}-${Date.now()}.${prepared.ext || (kind === 'video' ? 'mp4' : 'jpg')}`;
    const file = typeof File === 'function' ? new File([prepared.blob], fileName, { type }) : null;
    const canAttemptFileShare = Boolean(file && typeof navigator !== 'undefined'
      && typeof navigator.share === 'function');
    // browser ko "taaza click" chahiye — file banne ke baad popup se naya tap lete hain
    const ok = confirm ? await confirm() : true;
    if (!ok) return { handled: true, shared: false };
    if (canAttemptFileShare) {
      try {
        await navigator.share({ files: [file], title: String(story?.title || ''), text: message });
        return { handled: true, shared: true, mode: 'media+link', originalFallback: Boolean(prepared.originalFallback) };
      } catch (e) {
        if (e && e.name === 'AbortError') return { handled: true, shared: false, mode: 'cancelled' };
        throw new Error('This browser could not share the media with the news text. Please try a browser that supports file sharing.');
      }
    }
    throw new Error('This browser does not support sharing media files.');
  } catch (e) {
    if (e && e.name === 'AbortError') return { handled: true, shared: false };
    throw e;
  } finally {
    try { prepared?.cleanup?.(); } catch (_) { /* ignore */ }
  }
}

// ── NATIVE: file + link ───────────────────────────────────────────────────────
async function prepareNativeFile({ kind, mediaUrl, opts, getNativeImageFile, captureImage, animatedImage }) {
  if (kind === 'image' && animatedImage) {
    const still = await createStillVideoNative(mediaUrl);
    try {
      const video = await getVideoWithMusic(still, opts);
      if (!video.merged || !video.uri || video.error) throw new Error(video.error || 'Could not prepare the animated frame.');
      return { uri: video.uri, owned: true };
    } finally {
      await FileSystem.deleteAsync(still, { idempotent: true }).catch(() => {});
    }
  }
  if (kind === 'video') {
    const m = await getVideoWithMusic(mediaUrl, opts);
    if (!m.uri || m.error) throw new Error(m.error || 'Could not prepare the video with its news frame.');
    const local = /^https?:/i.test(m.uri) ? await downloadToCache(m.uri, extFromUrl(m.uri, 'mp4')) : m.uri;
    return { uri: local, owned: Boolean(m.owned) || local !== m.uri };
  }
  if (captureImage) {
    const out = await captureImage(mediaUrl, opts.frame);
    if (out) return { uri: out, owned: true };
  }
  if (getNativeImageFile) {
    const out = await getNativeImageFile();               // framed / branded image (view-shot) ka local uri
    if (out) return { uri: out, owned: false };
  }
  throw new Error('Could not add the RTI logo and frame to this image. Please try sharing again.');
}

async function shareNativePackage({ kind, mediaUrl, opts, getNativeImageFile, captureImage, message, link, target = '', animatedImage }) {
  const prepared = await prepareNativeFile({ kind, mediaUrl, opts, getNativeImageFile, captureImage, animatedImage });
  const local = prepared.uri;
  const type = mimeForKind(animatedImage ? 'video' : kind, local);
  const fileUrl = /^file:\/\//i.test(local) ? local : `file://${local}`;
  try {
    const RNS = loadRNShareModule();
    const RNShare = RNS?.default || RNS;
    if (RNShare?.open) {
      try {
      // WhatsApp's dedicated API keeps the text as the media caption. The
      // generic chooser can split its text and file into separate messages.
      const useWhatsApp = target === 'whatsapp' && RNShare?.shareSingle && RNShare?.Social?.WHATSAPP;
      const res = useWhatsApp
        ? await RNShare.shareSingle({ social: RNShare.Social.WHATSAPP, url: fileUrl, type, message, failOnCancel: false })
        : await RNShare.open({ url: fileUrl, type, message, title: 'Share', failOnCancel: false });
      if (res && res.success === false) return { shared: false, mode: 'cancelled' };   // user ne share sheet band ki
      // iOS WhatsApp message ko ignore karta hai — link clipboard me bhi rakh do
      const needsPaste = Platform.OS === 'ios' ? await copyToClipboard(message) : false;
      return { shared: true, mode: 'media+link', needsPaste, originalFallback: prepared.originalFallback };
      } catch (e) {
        if (String(e?.message || e).toLowerCase().includes('cancel')) return { shared: false, mode: 'cancelled' };
        /* use Expo's file share fallback */
      }
    }
    if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing not available');
    const copied = await copyToClipboard(message);
    await Sharing.shareAsync(local, { mimeType: type, dialogTitle: kind === 'video' || animatedImage ? 'Share video' : 'Share image', UTI: kind === 'video' || animatedImage ? 'public.mpeg-4' : 'public.jpeg' });
    return { shared: true, mode: copied ? 'media+copied' : 'media', needsPaste: copied, originalFallback: prepared.originalFallback };
  } finally {
    if (prepared.owned) {
      const cleanup = async () => {
        try {
          const FS = require('expo-file-system/legacy');
          await FS.deleteAsync(local, { idempotent: true });
        } catch (_) { /* temporary share file cleanup is best-effort */ }
      };
      // Android targets may open the chooser before the receiving app reads the
      // content URI. Keep the backing file alive while that app imports it.
      if (Platform.OS === 'android') setTimeout(cleanup, 10 * 60 * 1000);
      else await cleanup();
    }
  }
}

/**
 * Ek hi call: media (frame + music ke saath) + title + news link.
 * @param {{
 *   story: object, postLink: string, language?: string,
 *   kind: 'video'|'image'|'none', mediaUrl?: string,
 *   opts?: object,              // optional explicit video processing (music + frame)
 *   frame?: object|null,        // frameOptsFromStory(story)   (image: frame)
 *   getNativeImageFile?: () => Promise<string|null>,   // native image: view-shot se bani local file
 *   confirm?: () => Promise<boolean>,                  // web: "Share" tap popup
 *   target?: 'whatsapp',                                // native: retain media caption in WhatsApp
 * }} p
 * @returns {Promise<{shared:boolean, mode:string, link:string, code:string, needsPaste?:boolean}>}
 *   mode: 'media+link' | 'media+copied' | 'media' | 'link' | 'cancelled'
 */
export async function shareNewsPackage({ story, postLink, language, kind = 'none', mediaUrl = '', opts = {}, frame = null, getNativeImageFile, captureImage, confirm, target = '' }) {
  const storyVideo = mediaValue(story?.video_url || story?.videoUrl || story?.video || story?.media_url || story?.media);
  const hasUsableLink = Boolean(getPublicNewsUrl(story) || String(postLink || '').trim());
  const shareStory = !hasUsableLink || (kind === 'video' && !mediaUrl && !storyVideo)
    ? await fetchShareStory(story)
    : (story || {});
  const link = getPublicNewsUrl(shareStory) || String(postLink || '').trim();
  if (!link) throw new Error('News link could not be created because the news ID is missing.');
  const code = '';
  // Add the saved frame, logo, author watermark, and audio mix to the shared file.
  // This render is required for the shared attachment to carry the same branding as the post.
  const sourceAlreadyBranded = flagValue(shareStory?.frame_merged ?? shareStory?.frameMerged ?? shareStory?.is_frame_merged);
  const storyFrame = frame || brandedFrameFromStory(shareStory);
  const animatedImage = kind === 'image' && Boolean(frame || frameOptsFromStory(shareStory)) && !sourceAlreadyBranded;
  const watermark = shareWatermarkFromStory(shareStory);
  const selectedFrame = {
    ...storyFrame,
    templateId: storyFrame.templateId || DEFAULT_FRAME_ID,
    title: storyFrame.title || String(shareStory?.title || shareStory?.tittle || 'RTI NEWS'),
    description: storyFrame.description || String(shareStory?.description || shareStory?.sub_tittle || shareStory?.subtitle || ''),
    username: watermark.username || storyFrame.username || 'RTI Voice',
    location: watermark.location || storyFrame.location || 'RTI INDIA NEWS',
  };
  const exportOpts = {
    ...exportOptsFromStory(shareStory),
    ...(opts || {}),
    frame: kind === 'video' && sourceAlreadyBranded ? null : selectedFrame,
    forceBrand: kind === 'video' && !sourceAlreadyBranded,
  };
  const freshVideo = mediaValue(shareStory.video_url || shareStory.videoUrl || shareStory.video || shareStory.media_url || shareStory.media);
  const shareMediaUrl = kind === 'video' ? resolveMediaUrl(mediaUrl || freshVideo) : mediaUrl;
  // Include the story context in the attachment caption so it travels with the video/image.
  const message = buildMediaShareText(shareStory, link);

  if (kind !== 'none' && shareMediaUrl) {
    try {
      if (Platform.OS === 'web') {
        const r = await shareWebPackage({ story: shareStory, kind, mediaUrl: shareMediaUrl, opts: exportOpts, frame: selectedFrame, message, link, confirm, animatedImage });
        if (r.handled) return { ...r, link, code, mode: r.mode || (r.shared ? 'media+link' : 'cancelled') };
      } else {
        const r = await shareNativePackage({ kind, mediaUrl: shareMediaUrl, opts: exportOpts, getNativeImageFile, captureImage, message, link, target, animatedImage });
        return { ...r, link, code };
      }
    } catch (error) {
      if (kind === 'video' || animatedImage) throw error;
      // Image-share failure can still fall back to sharing its public news link.
    }
  }
  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ text: message });
        return { shared: true, mode: 'link', link, code };
      } catch (error) {
        if (error?.name === 'AbortError') return { shared: false, mode: 'cancelled', link, code };
      }
    }
    return { shared: false, mode: 'link-copied', link, code, needsPaste: await copyToClipboard(link) };
  }
  const result = await Share.share(Platform.OS === 'ios' ? { message, url: link } : { message }, { dialogTitle: 'Share' });
  const shared = Platform.OS === 'web' || result?.action === Share.sharedAction;
  return { shared, mode: shared ? 'link' : 'cancelled', link, code };
}
