// utils/mediaCompressor.js
// ─────────────────────────────────────────────────────────
// Universal Media & File Compressor for RTI News
// Supports: Images, Videos, and Document/Files
// Works seamlessly on both React Native (Android / iOS) and Web
// ─────────────────────────────────────────────────────────

import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';

let VideoTrim = null;
try {
  // Native encoder included in the app's development/release build.
  // It is intentionally loaded lazily so Expo web never tries to load it.
  // eslint-disable-next-line global-require
  VideoTrim = require('react-native-video-trim');
} catch (_) {
  VideoTrim = null;
}

let FFmpegKit = null;
let ReturnCode = null;
try {
  // A reliable native fallback when VideoTrim cannot open a camera/gallery URI.
  // This module is included in the Android production build by app.json.
  // eslint-disable-next-line global-require
  const ffmpeg = require('ffmpeg-kit-react-native');
  FFmpegKit = ffmpeg.FFmpegKit;
  ReturnCode = ffmpeg.ReturnCode;
} catch (_) {
  FFmpegKit = null;
  ReturnCode = null;
}

// Maximum size limits (matching backend RTI News server limits)
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;    // 5MB
export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 * 1024;   // 10MB (NEWS_VIDEO_MAX_MB)
export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;    // 15MB for documents

// ─── 1. Cross-Platform File Size Helper ──────────────────
export const getFileSize = async (uri) => {
  if (!uri) return 0;
  try {
    if (Platform.OS === 'web') {
      if (typeof uri === 'object' && uri.size) {
        return Number(uri.size) || 0;
      }
      if (typeof uri === 'string' && (uri.startsWith('blob:') || uri.startsWith('data:') || uri.startsWith('http'))) {
        const res = await fetch(uri);
        const blob = await res.blob();
        return blob.size || 0;
      }
    } else {
      // Native (file:// / content:// / ph:// ...) — pehle sirf file:// naapta tha, isliye content:// video ka size 0 aata tha aur 10 MB check skip ho jaata tha
      const cleanUri = String(uri).trim();
      if (!/^https?:/i.test(cleanUri)) {
        const info = await FileSystem.getInfoAsync(cleanUri);
        return info?.size || 0;
      }
    }
  } catch (err) {
    console.warn('[mediaCompressor.getFileSize] Error:', err);
  }
  return 0;
};

// ─── 2. Image Compression (Native + Web) ─────────────────
/**
 * Compress and downscale an image to optimize upload speed and server storage.
 * @param {string} uri - Image URI, local file path, or data URI
 * @param {object} options - Compression options
 * @param {number} [options.maxWidth=1280] - Maximum width
 * @param {number} [options.maxHeight=1280] - Maximum height
 * @param {number} [options.quality=0.7] - Compression quality (0.0 to 1.0)
 * @param {boolean} [options.base64=false] - Whether to include base64 string
 * @param {string} [options.format='jpeg'] - Output format ('jpeg' | 'png')
 * @returns {Promise<{ uri: string, width?: number, height?: number, base64?: string, sizeBytes?: number }>}
 */
export const compressImage = async (uri, options = {}) => {
  const {
    maxWidth = 1280,
    maxHeight = 1280,
    quality = 0.7,
    base64 = false,
    format = 'jpeg',
  } = options;

  if (!uri) return { uri: '', sizeBytes: 0 };

  // WEB Implementation via HTML5 Canvas
  if (Platform.OS === 'web') {
    return new Promise((resolve) => {
      try {
        const img = new window.Image();
        img.crossOrigin = 'anonymous';

        img.onload = () => {
          let { width, height } = img;

          // Proportional scaling
          if (width > maxWidth || height > maxHeight) {
            const ratio = Math.min(maxWidth / width, maxHeight / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;

          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, width, height);

          const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';
          const dataUrl = canvas.toDataURL(mimeType, quality);

          resolve({
            uri: dataUrl,
            width,
            height,
            base64: base64 ? dataUrl.split(',')[1] : undefined,
            format,
            isCompressed: true,
          });
        };

        img.onerror = () => {
          console.warn('[mediaCompressor.compressImage] Web image load failed, returning original.');
          resolve({ uri, isCompressed: false });
        };

        img.src = typeof uri === 'object' && uri.uri ? uri.uri : String(uri);
      } catch (err) {
        console.warn('[mediaCompressor.compressImage] Web canvas error:', err);
        resolve({ uri, isCompressed: false });
      }
    });
  }

  // NATIVE Implementation via expo-image-manipulator
  try {
    const ImageManipulator = require('expo-image-manipulator');
    const saveFormat = format === 'png'
      ? ImageManipulator.SaveFormat.PNG
      : ImageManipulator.SaveFormat.JPEG;

    const actions = [];
    if (maxWidth || maxHeight) {
      actions.push({ resize: { width: maxWidth, height: maxHeight } });
    }

    const manipResult = await ImageManipulator.manipulateAsync(
      uri,
      actions,
      {
        compress: Math.min(1, Math.max(0.1, quality)),
        format: saveFormat,
        base64,
      }
    );

    const size = await getFileSize(manipResult.uri);

    return {
      uri: manipResult.uri,
      width: manipResult.width,
      height: manipResult.height,
      base64: manipResult.base64,
      sizeBytes: size,
      isCompressed: true,
    };
  } catch (err) {
    console.warn('[mediaCompressor.compressImage] Native manipulateAsync fallback:', err);
    return { uri, isCompressed: false };
  }
};

/**
 * Universal compressImageToBase64 helper
 * Drop-in, safe replacement for both Web and Native environments.
 */
export const compressImageToBase64 = async (uri, size = 200, quality = 0.5) => {
  if (!uri) return '';
  const res = await compressImage(uri, {
    maxWidth: size,
    maxHeight: size,
    quality,
    base64: true,
    format: 'jpeg',
  });
  if (res.base64) {
    return `data:image/jpeg;base64,${res.base64}`;
  }
  if (res.uri && res.uri.startsWith('data:')) {
    return res.uri;
  }
  return uri;
};

/**
 * Batch compress an array of image URIs
 * @param {string[]} uris - List of image URIs
 * @param {object} options - Options forwarded to compressImage
 * @returns {Promise<string[]>} Compressed image URIs
 */
export const compressImagesBatch = async (uris = [], options = {}) => {
  if (!Array.isArray(uris) || uris.length === 0) return [];
  const results = await Promise.all(
    uris.map(async (u) => {
      try {
        const comp = await compressImage(u, options);
        return comp?.uri || u;
      } catch {
        return u;
      }
    })
  );
  return results.filter(Boolean);
};

const compressVideoOnWeb = async (uri, maxBytes, onProgress) => {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') return null;
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.src = uri;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    let recorder = null;
    let frameId = null;
    const chunks = [];
    const cleanup = () => {
      if (frameId) cancelAnimationFrame(frameId);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
    const fail = () => { cleanup(); resolve(null); };

    video.onloadedmetadata = async () => {
      try {
        const duration = Math.max(1, Number(video.duration) || 1);
        onProgress?.(3);
        // Browser encoding happens on-device. A compact 360p/15fps target is
        // much lighter on mobile browsers while remaining suitable for feeds.
        const scale = Math.min(1, 640 / (video.videoWidth || 640), 360 / (video.videoHeight || 360));
        const width = Math.max(2, Math.floor(((video.videoWidth || 640) * scale) / 2) * 2);
        const height = Math.max(2, Math.floor(((video.videoHeight || 360) * scale) / 2) * 2);
        const totalBitrate = Math.max(180000, Math.min(560000, Math.floor((maxBytes * 8 * 0.68) / duration)));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { alpha: false });
        if (!context || !canvas.captureStream) return fail();
        const canvasStream = canvas.captureStream(15);
        const sourceStream = video.captureStream?.() || video.mozCaptureStream?.();
        const outputStream = new MediaStream([
          ...canvasStream.getVideoTracks(),
          ...(sourceStream?.getAudioTracks?.() || []),
        ]);
        const mimeType = MediaRecorder.isTypeSupported?.('video/webm;codecs=vp8,opus')
          ? 'video/webm;codecs=vp8,opus' : 'video/webm';
        recorder = new MediaRecorder(outputStream, {
          mimeType,
          videoBitsPerSecond: Math.max(120000, totalBitrate - 48000),
          audioBitsPerSecond: 48000,
        });
        recorder.ondataavailable = (event) => { if (event.data?.size) chunks.push(event.data); };
        recorder.onerror = fail;
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: mimeType });
          cleanup();
          if (!blob.size || blob.size > maxBytes) return resolve(null);
          resolve({ uri: URL.createObjectURL(blob), sizeBytes: blob.size, mimeType });
        };
        const draw = () => {
          if (video.ended || video.paused) return;
          context.drawImage(video, 0, 0, width, height);
          onProgress?.(Math.min(96, Math.max(3, Math.round((video.currentTime / duration) * 96))));
          frameId = requestAnimationFrame(draw);
        };
        recorder.start(1000);
        await video.play();
        draw();
        video.onended = () => { if (recorder?.state === 'recording') recorder.stop(); };
      } catch (_) { fail(); }
    };
    video.onerror = fail;
  });
};

// ─── 3. Video Optimization & Verification ────────────────
/**
 * Inspect and optimize a video before upload.
 * Ensures video meets server limits (max 10MB) and duration constraints.
 * @param {string|object} videoAsset - Video URI or Asset object
 * @param {object} options
 * @param {number} [options.maxSizeBytes=10485760] - Max allowed bytes (10MB)
 * @returns {Promise<{ ok: boolean, uri: string, sizeBytes: number, sizeMB: string, isTooLarge: boolean, message?: string }>}
 */
export const compressVideo = async (videoAsset, options = {}) => {
  const maxBytes = options.maxSizeBytes || MAX_VIDEO_SIZE_BYTES;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const maxMB = (maxBytes / (1024 * 1024)).toFixed(0);
  // Expo picker duration milliseconds mein deta hai. Target bitrate ko duration
  // ke hisaab se choose karne se long videos ko baar-baar full re-encode nahi
  // karna padta.
  const rawDuration = Number(options.durationMs || videoAsset?.duration || 0);
  const durationSeconds = rawDuration > 1000 ? rawDuration / 1000 : rawDuration;

  const uri = typeof videoAsset === 'string'
    ? videoAsset
    : (videoAsset?.uri || videoAsset?.localUri || '');

  if (!uri) return { ok: false, message: 'Invalid video URI' };
  onProgress?.(1);

  let sizeBytes = 0;
  if (typeof videoAsset === 'object' && (videoAsset.fileSize || videoAsset.size)) {
    sizeBytes = Number(videoAsset.fileSize || videoAsset.size) || 0;
  } else {
    sizeBytes = await getFileSize(uri);
  }

  const sizeMB = (sizeBytes / (1024 * 1024)).toFixed(2);
  const isTooLarge = sizeBytes > maxBytes;

  // Small videos should retain their original quality and upload immediately.
  if (!isTooLarge) {
    onProgress?.(100);
    return {
      ok: true,
      uri,
      sizeBytes,
      sizeMB: `${sizeMB} MB`,
      isTooLarge: false,
      wasCompressed: false,
      message: 'Video is ready for upload.',
    };
  }

  // Web has no native VideoTrim module. Re-record the selected local video at
  // a lower resolution/bitrate so browser uploads follow the same 10 MB rule.
  if (Platform.OS === 'web') {
    const compressed = await compressVideoOnWeb(uri, maxBytes, onProgress);
    if (compressed) {
      onProgress?.(100);
      return {
        ok: true,
        uri: compressed.uri,
        sizeBytes: compressed.sizeBytes,
        sizeMB: `${(compressed.sizeBytes / (1024 * 1024)).toFixed(2)} MB`,
        isTooLarge: false,
        wasCompressed: true,
        mimeType: compressed.mimeType,
        message: 'Video compressed and ready for upload.',
      };
    }
  }

  // On Android/iOS, start with a compact profile. The previous implementation
  // tried four increasingly-small encodes, so a normal 15–30 MB upload could
  // wait through several full video passes. Two targeted profiles reach the
  // 10 MB limit faster while still retaining audio and full duration.
  if (Platform.OS !== 'web' && VideoTrim?.compress) {
    // Fixed 500k -> 320k passes long videos ko 10 MB tak nahi la pate the,
    // aur har pass poore video ko dobara encode karta tha. Ek duration-aware
    // pass use karo, jisse long upload ka wait aadha ya usse bhi kam ho.
    const targetTotalBitrate = durationSeconds > 0
      ? Math.floor((maxBytes * 8 * 0.82) / durationSeconds)
      : 320000;
    // VideoTrim source audio ko re-encode nahi karta on every Android device,
    // so original audio (often ~128 kbps) ke liye budget reserve zaroori hai.
    // Varna 3-minute video ka video track chhota hone par bhi final file 10 MB
    // se upar reh jati hai.
    const audioBitrate = 128000;
    const targetVideoBitrate = durationSeconds > 0
      ? Math.max(48000, targetTotalBitrate - audioBitrate)
      : 270000;
    const longVideo = durationSeconds > 600;
    const passes = [{
      bitrate: targetVideoBitrate,
      width: longVideo ? 360 : 480,
      quality: 'low',
    }];
    let lastUri = uri;
    let lastBytes = sizeBytes;
    let estimatedProgress = 3;
    const progressTimer = setInterval(() => {
      // Native encoder percentage JS me expose nahi karta. Isliye 1%-by-1%
      // visual progress rakho, taaki user ko jumpy 15% -> 100% na dikhe.
      estimatedProgress = Math.min(92, estimatedProgress + 1);
      onProgress?.(estimatedProgress);
    }, 280);
    for (const pass of passes) {
      try {
        const result = await VideoTrim.compress(lastUri, {
          ...pass,
          height: -1,
          frameRate: longVideo ? 15 : 24,
          outputExt: 'mp4',
          removeAudio: false,
        });
        const outputUri = result?.outputPath || result?.uri || '';
        if (!outputUri) continue;
        const outputBytes = await getFileSize(outputUri);
        if (!outputBytes) continue;
        lastUri = outputUri.startsWith('file://') ? outputUri : `file://${outputUri}`;
        lastBytes = outputBytes;
        if (outputBytes <= maxBytes) {
          clearInterval(progressTimer);
          onProgress?.(100);
          return {
            ok: true,
            uri: lastUri,
            sizeBytes: outputBytes,
            sizeMB: `${(outputBytes / (1024 * 1024)).toFixed(2)} MB`,
            isTooLarge: false,
            wasCompressed: true,
            message: 'Video compressed and ready for upload.',
          };
        }
      } catch (err) {
        console.warn('[mediaCompressor.compressVideo] Native compression pass failed:', err);
      }
    }
    clearInterval(progressTimer);
    // Fall through to FFmpegKit. Some Android gallery providers return a URI
    // that VideoTrim cannot read, while FFmpegKit can re-encode it normally.
    if (lastBytes <= maxBytes) {
      return {
        ok: true, uri: lastUri, sizeBytes: lastBytes,
        sizeMB: `${(lastBytes / (1024 * 1024)).toFixed(2)} MB`, isTooLarge: false, wasCompressed: true,
      };
    }
  }

  // Native fallback: always try a compact MP4 before showing a size error.
  // This covers both VideoTrim failures and builds where that encoder is absent.
  if (Platform.OS !== 'web' && FFmpegKit) {
    const input = String(uri).replace(/^file:\/\//i, '');
    const output = `${String(FileSystem.cacheDirectory || '').replace(/^file:\/\//i, '')}compressed_${Date.now()}.mp4`;
    const targetTotalBitrate = durationSeconds > 0
      ? Math.floor((maxBytes * 8 * 0.82) / durationSeconds)
      : 320000;
    const audioBitrate = durationSeconds > 600 ? 32000 : 48000;
    const videoBitrate = Math.max(48000, targetTotalBitrate - audioBitrate);
    const primaryAttempt = [
      'h264_mediacodec',
      `${Math.floor(videoBitrate / 1000)}k`,
      `${Math.floor(audioBitrate / 1000)}k`,
      durationSeconds > 600 ? '360:-2' : '480:-2',
    ];
    // Software fallback sirf hardware encoder unavailable hone par chalega.
    const attempts = [primaryAttempt, ['mpeg4', ...primaryAttempt.slice(1)]];
    for (const [encoder, bitrate, audioBitrate, scale] of attempts) {
      try {
        const args = [
          '-y', '-i', input, '-vf', `scale=${scale}`, '-r', '24',
          '-c:v', encoder, '-b:v', bitrate, '-maxrate', bitrate, '-bufsize', '1300k',
          '-c:a', 'aac', '-b:a', audioBitrate, '-movflags', '+faststart', output,
        ];
        const session = await FFmpegKit.executeWithArguments(args);
        const rc = await session.getReturnCode();
        if (!ReturnCode?.isSuccess?.(rc)) continue;
        const outputUri = `file://${output}`;
        const outputBytes = await getFileSize(outputUri);
        if (!outputBytes) continue;
        if (outputBytes <= maxBytes) {
          onProgress?.(100);
          return {
            ok: true, uri: outputUri, sizeBytes: outputBytes,
            sizeMB: `${(outputBytes / (1024 * 1024)).toFixed(2)} MB`, isTooLarge: false, wasCompressed: true,
            message: 'Video compressed and ready for upload.',
          };
        }
      } catch (err) {
        console.warn('[mediaCompressor.compressVideo] FFmpeg compression pass failed:', err);
      }
    }
  }

  if (isTooLarge) {
    return {
      ok: false,
      uri,
      sizeBytes,
      sizeMB: `${sizeMB} MB`,
      isTooLarge: true,
      maxAllowedMB: `${maxMB} MB`,
      message: `Video size is ${sizeMB} MB, which exceeds the maximum limit of ${maxMB} MB. Please trim or compress the video before posting.`,
    };
  }

  return {
    ok: true,
    uri,
    sizeBytes,
    sizeMB: `${sizeMB} MB`,
    isTooLarge: false,
    message: 'Video is ready for upload.',
  };
};

// ─── 4. Document / Generic File Verification & Compression ──
/**
 * Validate and compress/optimize a document or file asset before upload.
 * @param {string|object} fileAsset - File path, URI, or Asset object
 * @param {object} options
 * @param {number} [options.maxSizeBytes=15728640] - Max allowed bytes (15MB)
 * @param {string[]} [options.allowedExtensions] - List of allowed extensions
 * @returns {Promise<{ ok: boolean, uri: string, sizeBytes: number, sizeMB: string, name: string, isAllowed: boolean, error?: string }>}
 */
export const compressFile = async (fileAsset, options = {}) => {
  const maxBytes = options.maxSizeBytes || MAX_FILE_SIZE_BYTES;
  const maxMB = (maxBytes / (1024 * 1024)).toFixed(0);

  const uri = typeof fileAsset === 'string'
    ? fileAsset
    : (fileAsset?.uri || fileAsset?.localUri || '');

  const name = typeof fileAsset === 'object'
    ? (fileAsset.name || fileAsset.fileName || 'file')
    : String(uri).split('/').pop() || 'file';

  const ext = (name.split('.').pop() || '').toLowerCase();
  const allowed = options.allowedExtensions || ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'txt', 'csv'];

  let sizeBytes = 0;
  if (typeof fileAsset === 'object' && (fileAsset.size || fileAsset.fileSize)) {
    sizeBytes = Number(fileAsset.size || fileAsset.fileSize) || 0;
  } else {
    sizeBytes = await getFileSize(uri);
  }

  const sizeMB = (sizeBytes / (1024 * 1024)).toFixed(2);

  if (allowed.length > 0 && !allowed.includes(ext)) {
    return {
      ok: false,
      uri,
      name,
      sizeBytes,
      sizeMB: `${sizeMB} MB`,
      isAllowed: false,
      error: `File format .${ext} is not allowed. Supported formats: ${allowed.join(', ')}.`,
    };
  }

  if (sizeBytes > maxBytes) {
    return {
      ok: false,
      uri,
      name,
      sizeBytes,
      sizeMB: `${sizeMB} MB`,
      isAllowed: false,
      error: `File size (${sizeMB} MB) exceeds maximum allowed limit of ${maxMB} MB.`,
    };
  }

  return {
    ok: true,
    uri,
    name,
    sizeBytes,
    sizeMB: `${sizeMB} MB`,
    isAllowed: true,
  };
};

export default {
  compressImage,
  compressImageToBase64,
  compressImagesBatch,
  compressVideo,
  compressFile,
  getFileSize,
  MAX_IMAGE_SIZE_BYTES,
  MAX_VIDEO_SIZE_BYTES,
  MAX_FILE_SIZE_BYTES,
};
