// utils/videoOverlayNative.js
// NATIVE (Android / iOS): video par RTI logo (top-left) + frame banner ko FFmpeg se burn karta hai,
// taaki share / download ke baad WhatsApp group me bhi logo + frame video ke saath dikhe.
//
// Flow: video local karo -> ffprobe (width/height) -> overlay PNG (VideoOverlayHost, view-shot) -> ffmpeg overlay -> mp4
// Zaroori: `ffmpeg-kit-react-native` (ya uska maintained fork) app me installed ho. Na ho / fail ho to
// null jaata hai aur caller original video hi use karta hai (share kabhi rukta nahi). Wajah: getLastBurnError().
import { Platform } from 'react-native';
import { requestVideoOverlayPng } from '../components/VideoOverlayHost';

let FFmpegKit = null;
let FFprobeKit = null;
let ReturnCode = null;
try {
  // eslint-disable-next-line global-require
  const mod = require('ffmpeg-kit-react-native');
  FFmpegKit = mod.FFmpegKit;
  FFprobeKit = mod.FFprobeKit;
  ReturnCode = mod.ReturnCode;
} catch (_) {
  FFmpegKit = null;
}

let FileSystem = null;
try {
  // eslint-disable-next-line global-require
  FileSystem = require('expo-file-system/legacy');
} catch (_) {
  try {
    // eslint-disable-next-line global-require
    FileSystem = require('expo-file-system');
  } catch (__) {
    FileSystem = null;
  }
}

let lastError = null;
const fail = (reason) => {
  lastError = reason;
  console.warn('[videoOverlayNative]', reason);
  return null;
};
export const getLastBurnError = () => lastError;
export const isNativeBurnAvailable = () => Platform.OS !== 'web' && Boolean(FFmpegKit && FFprobeKit);

const stripFileScheme = (uri) => String(uri || '').replace(/^file:\/\//i, '');
const withFileScheme = (p) => (String(p).startsWith('file://') ? String(p) : `file://${p}`);
const isRemote = (u) => /^https?:/i.test(String(u || ''));
const needsCopy = (u) => /^(content|ph|assets-library):\/\//i.test(String(u || ''));
const rand = () => `${Date.now()}_${Math.floor(Math.random() * 1e5)}`;
const safeDelete = async (p) => {
  try { if (p && FileSystem?.deleteAsync) await FileSystem.deleteAsync(withFileScheme(p), { idempotent: true }); } catch (_) { /* ignore */ }
};

async function toLocalPath(uri, ext) {
  if (isRemote(uri)) {
    const dest = `${FileSystem.cacheDirectory}brand_in_${rand()}.${ext}`;
    const res = await FileSystem.downloadAsync(uri, dest);
    if (!res || (res.status && res.status >= 400)) return { path: null, temp: false };
    return { path: stripFileScheme(res.uri || dest), temp: true };
  }
  if (needsCopy(uri)) {
    const dest = `${FileSystem.cacheDirectory}brand_in_${rand()}.${ext}`;
    await FileSystem.copyAsync({ from: uri, to: dest });
    return { path: stripFileScheme(dest), temp: true };
  }
  return { path: stripFileScheme(uri), temp: false };
}

// Video ka (autorotate ke baad) displayed width / height
async function probeSize(path) {
  const session = await FFprobeKit.getMediaInformation(path);
  const info = session.getMediaInformation();
  const vs = (info?.getStreams?.() || []).find((s) => s.getType?.() === 'video');
  if (!vs) return null;
  let w = Number(vs.getWidth?.()) || 0;
  let h = Number(vs.getHeight?.()) || 0;
  if (!w || !h) return null;
  try {
    const props = vs.getAllProperties?.() || {};
    const sd = Array.isArray(props.side_data_list) ? props.side_data_list.find((d) => d && d.rotation != null) : null;
    const rot = Math.abs(Number(props?.tags?.rotate ?? sd?.rotation ?? 0)) % 180;
    if (rot === 90) { const t = w; w = h; h = t; }   // ffmpeg autorotate: portrait video ka output size ulta
  } catch (_) { /* ignore */ }
  return { w: Math.floor(w / 2) * 2, h: Math.floor(h / 2) * 2 };
}

/**
 * @param {string} videoUri  https / file:// / content:// video
 * @param {object|null} frame  frameOptsFromStory(story) — null ho to sirf logo lagega
 * @returns {Promise<{uri:string}|null>}  branded mp4 (file://) ya null
 */
export async function burnBrandOnVideoNative(videoUri, frame = null) {
  lastError = null;
  if (Platform.OS === 'web') return null;
  if (!FFmpegKit || !FFprobeKit) return fail('ffmpeg-kit-react-native installed nahi hai — video par logo/frame burn nahi ho sakta');
  if (!FileSystem?.cacheDirectory) return fail('expo-file-system cacheDirectory nahi mili');
  if (!videoUri) return fail('video missing');

  let inPath = null;
  let inTemp = false;
  let overlayPath = null;
  let outPath = null;
  try {
    const local = await toLocalPath(videoUri, 'mp4');
    inPath = local.path;
    inTemp = local.temp;
    if (!inPath) return fail('video download / read nahi ho paaya');

    const size = await probeSize(inPath);
    if (!size) return fail('video ka size ffprobe se nahi mila');
    const { w, h } = size;

    // Overlay PNG: bade video par bhi memory bachane ke liye max 1280px long side; ffmpeg ise video size par scale karega
    const k = Math.min(1, 1280 / Math.max(w, h));
    const overlayUri = await requestVideoOverlayPng({ frame, width: Math.max(2, Math.round(w * k)), height: Math.max(2, Math.round(h * k)) });
    if (!overlayUri) return fail('overlay (logo/frame) image nahi ban paayi');
    overlayPath = stripFileScheme(overlayUri);

    outPath = stripFileScheme(`${FileSystem.cacheDirectory}branded_${rand()}.mp4`);
    const args = [
      '-y', '-i', inPath, '-i', overlayPath,
      '-filter_complex', `[1:v]scale=${w}:${h}[ov];[0:v][ov]overlay=0:0:format=auto,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[v]`,
      '-map', '[v]', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
      outPath,
    ];
    const session = await FFmpegKit.executeWithArguments(args);
    const rc = await session.getReturnCode();
    if (!ReturnCode?.isSuccess?.(rc)) {
      let logs = '';
      try { logs = String((await session.getAllLogsAsString?.()) || '').slice(-400); } catch (_) { /* ignore */ }
      await safeDelete(outPath);
      return fail(`ffmpeg overlay fail (code ${rc?.getValue?.()}): ${logs}`);
    }
    const info = await FileSystem.getInfoAsync(withFileScheme(outPath));
    if (!info?.exists || !(info.size > 0)) return fail('branded video file khaali/missing');
    return { uri: withFileScheme(outPath) };
  } catch (e) {
    if (outPath) await safeDelete(outPath);
    return fail(`error: ${e?.message || e}`);
  } finally {
    await safeDelete(overlayPath);
    if (inTemp) await safeDelete(inPath);
  }
}