// utils/videoOverlayNative.js
// NATIVE (Android / iOS): video par RTI logo (top-left) + frame banner ko FFmpeg se burn karta hai,
// taaki share / download ke baad WhatsApp group me bhi logo + frame video ke saath dikhe.
//
// Flow: video local karo -> ffprobe (width/height) -> overlay PNG (VideoOverlayHost, view-shot) -> ffmpeg overlay -> mp4
// Zaroori: `ffmpeg-kit-react-native` ke video package ko native build me include karo. Failure par
// null deta hai; branded share original video ko chupchaap fallback ke roop me nahi bhejta.
import { Platform } from 'react-native';
import { Asset } from 'expo-asset';
import { requestVideoOverlayPng } from '../components/VideoOverlayHost';
import { getFrameTemplate } from '../constants/frameTemplates';

const BRAND_FONT_MODULE = require('@expo-google-fonts/roboto/700Bold/Roboto_700Bold.ttf');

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

// Remove audio without re-encoding video when the hardware video encoder fails.
export async function createMutedVideoCopy(videoUri) {
  if (!FFmpegKit || !FileSystem?.cacheDirectory || !videoUri) return null;
  let local;
  let succeeded = false;
  const output = `${FileSystem.cacheDirectory}muted_${rand()}.mp4`;
  try {
    local = await toLocalPath(videoUri, 'mp4');
    if (!local.path) return null;
    const session = await FFmpegKit.executeWithArguments([
      '-y', '-i', local.path, '-map', '0:v:0', '-c:v', 'copy', '-an', '-movflags', '+faststart', stripFileScheme(output),
    ]);
    if (!ReturnCode?.isSuccess?.(await session.getReturnCode())) return null;
    const info = await FileSystem.getInfoAsync(output);
    succeeded = Boolean(info.exists && info.size > 0);
    return succeeded ? output : null;
  } finally {
    if (local?.temp) await safeDelete(local.path);
    // Retain only a valid output for the caller to share and clean up.
    if (!succeeded) await safeDelete(output);
  }
}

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

// Create a short still-image video; the existing video branding pipeline then
// adds the same animated ticker used for shared news videos.
export async function createStillVideoNative(imageUri) {
  if (!FFmpegKit || !FileSystem?.cacheDirectory || !imageUri) throw new Error('Animated image sharing is unavailable on this device.');
  let local;
  let success = false;
  const output = `${FileSystem.cacheDirectory}still_${rand()}.mp4`;
  try {
    local = await toLocalPath(imageUri, 'jpg');
    if (!local.path) throw new Error('Could not load the image.');
    const common = ['-y', '-loop', '1', '-framerate', '30', '-i', local.path, '-t', '8', '-vf', 'scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2:black,format=yuv420p'];
    let session = await FFmpegKit.executeWithArguments([...common, '-c:v', 'h264_mediacodec', '-b:v', '1800k', '-movflags', '+faststart', stripFileScheme(output)]);
    if (!ReturnCode?.isSuccess?.(await session.getReturnCode()) && Platform.OS === 'android') {
      await safeDelete(output);
      session = await FFmpegKit.executeWithArguments([...common, '-c:v', 'mpeg4', '-q:v', '4', '-movflags', '+faststart', stripFileScheme(output)]);
    }
    const info = await FileSystem.getInfoAsync(output);
    success = Boolean(ReturnCode?.isSuccess?.(await session.getReturnCode()) && info.exists && info.size > 0);
    if (!success) throw new Error('Could not create animated image video.');
    return output;
  } finally {
    if (local?.temp) await safeDelete(local.path);
    if (!success) await safeDelete(output);
  }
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

const filterQuote = (value) => String(value || '').replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");

async function getBrandFontPath() {
  const font = Asset.fromModule(BRAND_FONT_MODULE);
  try { await font.downloadAsync(); } catch (_) { /* local bundle URI is usually already present */ }
  return stripFileScheme(font.localUri || font.uri);
}

function tickerCopy(frame, band) {
  const title = String(frame?.title || '').replace(/\s+/g, ' ').trim();
  const description = String(frame?.description || '').replace(/\s+/g, ' ').trim();
  let copy = band.source === 'title' ? title : band.source === 'description'
    ? (description || band.fallback || '')
    : [title, description].filter(Boolean).join('   |   ');
  copy = copy.trim();
  return copy ? `${copy}   ◆   ${copy}   ◆   ${copy}` : '';
}

/**
 * @param {string} videoUri  https / file:// / content:// video
 * @param {object|null} frame  frameOptsFromStory(story) — null ho to sirf logo lagega
 * @returns {Promise<{uri:string}|null>}  branded mp4 (file://) ya null
 */
export async function burnBrandOnVideoNative(videoUri, frame = null, { muteOriginal = false } = {}) {
  lastError = null;
  if (Platform.OS === 'web') return null;
  if (!FFmpegKit || !FFprobeKit) return fail('ffmpeg-kit-react-native installed nahi hai — video par logo/frame burn nahi ho sakta');
  if (!FileSystem?.cacheDirectory) return fail('expo-file-system cacheDirectory nahi mili');
  if (!videoUri) return fail('video missing');

  let inPath = null;
  let inTemp = false;
  let overlayPath = null;
  let outPath = null;
  const tickerPaths = [];
  try {
    const local = await toLocalPath(videoUri, 'mp4');
    inPath = local.path;
    inTemp = local.temp;
    if (!inPath) return fail('video download / read nahi ho paaya');

    const sourceSize = await probeSize(inPath);
    if (!sourceSize) return fail('video ka size ffprobe se nahi mila');
    // Render the logo at HD output resolution, even for a low-resolution
    // source. Upscaling cannot restore the source video, but the logo itself
    // is drawn afterwards from the original asset at this higher resolution.
    const scale = 1280 / Math.max(sourceSize.w, sourceSize.h);
    const w = Math.max(2, Math.floor((sourceSize.w * scale) / 2) * 2);
    const h = Math.max(2, Math.floor((sourceSize.h * scale) / 2) * 2);

    // Render the overlay at output size to avoid extra scaling work.
    const overlayUri = await requestVideoOverlayPng({ frame, width: w, height: h });
    if (!overlayUri) return fail('overlay (logo/frame) image nahi ban paayi');
    overlayPath = stripFileScheme(overlayUri);

    outPath = stripFileScheme(`${FileSystem.cacheDirectory}branded_${rand()}.mp4`);
    let graph = `[0:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black[base];[1:v]scale=${w}:${h}[ov];[base][ov]overlay=0:0:format=auto[brand0]`;
    let videoLabel = 'brand0';
    if (frame) {
      const tpl = getFrameTemplate(frame.templateId);
      const fontPath = await getBrandFontPath();
      for (const [index, band] of (tpl?.bands || []).entries()) {
        const text = tickerCopy(frame, band);
        if (!text) continue;
        const bw = Math.max(2, Math.floor(w * (band.right - band.left)));
        const bh = Math.max(2, Math.floor((w / tpl.aspect) * band.height));
        const x = Math.max(0, Math.floor(w * band.left));
        const y = Math.max(0, h - Math.round(w / tpl.aspect) + Math.floor((w / tpl.aspect) * band.top));
        const fontSize = Math.max(10, Math.round(bh * 0.62));
        const tickerPath = stripFileScheme(`${FileSystem.cacheDirectory}ticker_${rand()}_${index}.txt`);
        await FileSystem.writeAsStringAsync(withFileScheme(tickerPath), text, { encoding: FileSystem.EncodingType.UTF8 });
        tickerPaths.push(tickerPath);
        const nextLabel = `brand${index + 1}`;
        const tickerLabel = `ticker${index}`;
        const fontColor = String(band.color || '#FFFFFF').replace('#', '0x');
        const speed = Math.max(16, (Number(band.speed) || 40) * (w / 640));
        // The probe duration can be missing or stale (sometimes only reports ~1s).
        // Keep ticker input alive so `shortest=1` is governed by the real video stream.
        graph += `;color=c=black@0.0:s=${bw}x${bh}:r=30:d=36000,format=rgba[${tickerLabel}src]`;
        graph += `;[${tickerLabel}src]drawtext=fontfile='${filterQuote(fontPath)}':textfile='${filterQuote(tickerPath)}':expansion=none:fontcolor=${fontColor}:fontsize=${fontSize}:x=w-mod(t*${speed}\\,tw/3):y=(h-th)/2:shadowcolor=black@0.7:shadowx=1:shadowy=1[${tickerLabel}]`;
        graph += `;[${videoLabel}][${tickerLabel}]overlay=${x}:${y}:shortest=1:format=auto[${nextLabel}]`;
        videoLabel = nextLabel;
      }
    }
    graph += `;[${videoLabel}]scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[v]`;
    // Use the platform hardware H.264 encoder. The LGPL `video` FFmpegKit package
    // supplies drawtext/FreeType while MediaCodec and VideoToolbox encode MP4 on-device.
    const encoder = Platform.OS === 'android' ? 'h264_mediacodec' : 'h264_videotoolbox';
    const args = [
      '-y', '-i', inPath, '-i', overlayPath,
      '-filter_complex', graph,
      '-map', '[v]', ...(muteOriginal ? ['-an'] : ['-map', '0:a?']),
      // The overlay is added after resizing the source. Give the final encode
      // more detail so the small logo and ticker remain legible after sharing.
      '-c:v', encoder, '-b:v', '5000k', '-maxrate', '6500k', '-bufsize', '10000k', '-pix_fmt', 'yuv420p',
      // Branding only changes the video stream. Copy the original audio stream to
      // avoid a second encode pass; configured music/voice is mixed afterward.
      ...(muteOriginal ? [] : ['-c:a', 'copy']), '-movflags', '+faststart',
      outPath,
    ];
    let session = await FFmpegKit.executeWithArguments(args);
    let rc = await session.getReturnCode();
    if (!ReturnCode?.isSuccess?.(rc) && Platform.OS === 'android') {
      // Some devices reject MediaCodec's H.264 encoder configuration. Retry
      // the same branded filter graph with FFmpeg's software MPEG-4 encoder.
      await safeDelete(outPath);
      session = await FFmpegKit.executeWithArguments([
        '-y', '-i', inPath, '-i', overlayPath,
        '-filter_complex', graph,
        '-map', '[v]', ...(muteOriginal ? ['-an'] : ['-map', '0:a?']),
        '-c:v', 'mpeg4', '-q:v', '3', '-pix_fmt', 'yuv420p',
        ...(muteOriginal ? [] : ['-c:a', 'copy']), '-movflags', '+faststart',
        outPath,
      ]);
      rc = await session.getReturnCode();
    }
    if (!ReturnCode?.isSuccess?.(rc)) {
      let logs = '';
      try { logs = String((await session.getAllLogsAsString?.()) || '').slice(-400); } catch (_) { /* ignore */ }
      await safeDelete(outPath);
      return fail(`ffmpeg overlay fail (code ${rc?.getValue?.()}): ${logs}`);
    }
    const info = await FileSystem.getInfoAsync(withFileScheme(outPath));
    if (!info?.exists || !(info.size > 0)) {
      await safeDelete(outPath);
      return fail('branded video file khaali/missing');
    }
    return { uri: withFileScheme(outPath) };
  } catch (e) {
    if (outPath) await safeDelete(outPath);
    return fail(`error: ${e?.message || e}`);
  } finally {
    await safeDelete(overlayPath);
    for (const path of tickerPaths) await safeDelete(path);
    if (inTemp) await safeDelete(inPath);
  }
}
