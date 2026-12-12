// components/VideoOverlayHost.js
// NATIVE (Android / iOS) ONLY.
// Share hone wale video par burn karne ke liye TRANSPARENT overlay PNG banata hai:
//   • RTI logo (top-left)         — hamesha
//   • frame banner + title text   — agar news me frame laga ho
//   • @username / location badge  — agar frame ke saath mila ho
// Ye component app me ek baar (ToastProvider ke andar) mount hota hai. utils/videoOverlayNative.js
// `requestVideoOverlayPng()` se isse overlay maangta hai; ye offscreen render karke react-native-view-shot se PNG deta hai.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { getFrameTemplate } from '../constants/frameTemplates';
import { MediaLogo } from './MediaBrandOverlay';

const LW = 540;   // logical width — capture video ke size par scale hota hai
const squash = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const FONT = { fontFamily: 'Roboto_700Bold' };

let _listener = null;
let _busy = false;

/**
 * @param {{ frame?: object|null, width: number, height: number }} p  width/height = output PNG ka pixel size (video ke aspect me)
 * @returns {Promise<string|null>} PNG ka file uri, ya null
 */
export function requestVideoOverlayPng({ frame = null, width, height }) {
  return new Promise((resolve) => {
    if (Platform.OS === 'web' || !_listener || _busy) { resolve(null); return; }
    _busy = true;
    _listener({ frame, width, height, resolve });
  });
}

export default function VideoOverlayHost() {
  const [job, setJob] = useState(null);
  const [ready, setReady] = useState(false);
  const refView = useRef(null);
  const jobRef = useRef(null);
  const doneRef = useRef(false);

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    _listener = (j) => {
      jobRef.current = j;
      doneRef.current = false;
      setReady(!j.frame);          // frame ho to banner image load hone ka wait
      setJob(j);
    };
    return () => { _listener = null; };
  }, []);

  const finish = useCallback((uri) => {
    if (doneRef.current) return;
    doneRef.current = true;
    const j = jobRef.current;
    jobRef.current = null;
    _busy = false;
    setJob(null);
    if (j) j.resolve(uri || null);
  }, []);

  useEffect(() => {
    if (!job || !ready) return undefined;
    let alive = true;
    const t = setTimeout(async () => {
      if (!alive || doneRef.current) return;
      try {
        const out = await captureRef(refView, { format: 'png', result: 'tmpfile', width: job.width, height: job.height });
        finish(out);
      } catch (_) { finish(null); }
    }, 350);                         // layout + logo settle
    return () => { alive = false; clearTimeout(t); };
  }, [job, ready, finish]);

  useEffect(() => {
    if (!job) return undefined;
    const guard = setTimeout(() => finish(null), 12000);   // kuch atke to share rukna nahi chahiye
    return () => clearTimeout(guard);
  }, [job, finish]);

  if (!job || Platform.OS === 'web') return null;

  const LH = Math.max(2, Math.round((LW * job.height) / job.width));
  const frame = job.frame || null;
  const tpl = frame ? getFrameTemplate(frame.templateId) : null;
  const bannerH = tpl ? Math.round(LW / tpl.aspect) : 0;
  const title = squash(frame?.title);
  const desc = squash(frame?.description);
  const username = squash(frame?.username);
  const location = squash(frame?.location);

  return (
    <View pointerEvents="none" style={st.offscreen}>
      <View ref={refView} collapsable={false} style={[st.box, { width: LW, height: LH }]}>
        {tpl ? (
          <>
            <Image
              source={tpl.asset}
              style={{ position: 'absolute', left: 0, top: LH - bannerH, width: LW, height: bannerH }}
              resizeMode="stretch"
              fadeDuration={0}
              onLoad={() => setReady(true)}
              onError={() => setReady(true)}
            />
            {(tpl.bands || []).map((b, i) => {
              let text = '';
              if (b.source === 'title') text = title.toUpperCase();
              else if (b.source === 'description') text = desc || b.fallback || '';
              else text = [title, desc].filter(Boolean).join('   |   ');
              if (!text) return null;
              const bw = Math.round(LW * (b.right - b.left));
              const bh = Math.round(bannerH * b.height);
              return (
                <View
                  key={i}
                  style={{ position: 'absolute', left: LW * b.left, top: LH - bannerH + bannerH * b.top, width: bw, height: bh, overflow: 'hidden', justifyContent: 'center' }}
                >
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[FONT, { fontSize: Math.max(10, Math.round(bh * 0.62)), lineHeight: bh, color: b.color || '#fff', letterSpacing: 0.4, includeFontPadding: false }]}
                  >
                    {text}
                  </Text>
                </View>
              );
            })}
          </>
        ) : null}
        {frame && (username || location) ? (
          <View style={[st.watermark, { bottom: bannerH + 8 }]}>
            {username ? <Text numberOfLines={1} style={st.watermarkName}>@{username.replace(/^@+/, '')}</Text> : null}
            {location ? <Text numberOfLines={1} style={st.watermarkLocation}>{location}</Text> : null}
          </View>
        ) : null}
        {/* logo top-left — news card ke MediaLogo jaisa */}
        <MediaLogo size={Math.round(LW * 0.095)} />
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  offscreen: { position: 'absolute', left: -9000, top: 0 },
  box: { backgroundColor: 'transparent', overflow: 'hidden' },
  watermark: { position: 'absolute', right: 8, maxWidth: 230, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 7, backgroundColor: 'rgba(0,0,0,0.62)' },
  watermarkName: { color: '#fff', fontSize: 12, ...FONT },
  watermarkLocation: { color: '#e5e7eb', fontSize: 10, marginTop: 2 },
});