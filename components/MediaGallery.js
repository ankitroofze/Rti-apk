import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, ScrollView, TouchableOpacity, Text, Platform, Modal, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import NewsMusicSync from './NewsMusicSync';
import AutoFitAdImage from './AutoFitAdImage';
import MediaControlBar, { isAudioUrl } from './MediaControlBar';
import NewsVideoControls, { isHoverDevice } from './NewsVideoControls';
import NewsFrameOverlay, { getLowerBannerHeight } from './NewsFrameOverlay';
import { MediaLogo, MediaWatermark } from './MediaBrandOverlay';
import { getFrameTemplate } from '../constants/frameTemplates';
import { subscribeUserScroll } from '../utils/feedScrollBus';
import { toCorsSafeMediaUrl } from '../utils/videoWithMusic';
import * as MediaDownloadButtonModule from './MediaDownloadButton';
const MediaDownloadButton = MediaDownloadButtonModule.MediaDownloadButton || MediaDownloadButtonModule.default;

// Video ka asli width/height ratio nikalta hai (native + web) taaki video bina zoom/crop/stretch ke
// bilkul waisa dikhe jaisa upload kiya gaya tha.
function useVideoRatio(uri, player) {
  const [ratio, setRatio] = useState(null);

  useEffect(() => {
    setRatio(null);
    if (!uri) return undefined;
    let alive = true;
    const subs = [];
    const apply = (size) => {
      if (alive && size && size.width > 0 && size.height > 0) setRatio(size.width / size.height);
    };

    if (player) {
      const read = () => { try { apply(player.videoTrack?.size); } catch (e) { /* ignore */ } };
      try {
        read();
        // Android/iOS: size alag-alag waqt par milta hai, isliye saare events + chhota polling fallback
        subs.push(player.addListener('videoTrackChange', (e) => apply(e?.videoTrack?.size)));
        subs.push(player.addListener('sourceLoad', (e) => { apply(e?.availableVideoTracks?.[0]?.size); read(); }));
        subs.push(player.addListener('statusChange', () => read()));
      } catch (e) { /* purana expo-video: 16:9 fallback */ }
      let tries = 0;
      const timer = setInterval(() => {
        tries += 1;
        read();
        if (tries >= 20) clearInterval(timer); // ~6 sec tak koshish
      }, 300);
      subs.push({ remove: () => clearInterval(timer) });
    }
    return () => { alive = false; subs.forEach((x) => { try { x?.remove?.(); } catch (e) { /* ignore */ } }); };
  }, [uri, player]);

  return ratio;
}

// Video frame ka size uske apne ratio se nikalta hai (width me fit, height maxHeight tak)
function getVideoBox(width, ratio, maxHeight) {
  const r = ratio || 16 / 9;
  let h = Math.round(width / r);
  let w = width;
  if (maxHeight && h > maxHeight) { h = maxHeight; w = Math.round(h * r); }
  return { w, h };
}

// WEB: browser ka apna <video> tag. Browser video ka asli size (videoWidth/videoHeight) khud jaanta hai,
// to video kabhi stretch/zoom nahi hota aur frame ki height asli ratio se hi banti hai.
// Audio-only file (videoWidth === 0) par browser ka alag "pill" player aata hai — usse hata kar
// hum apna video-jaisa control bar dikhate hain (MediaControlBar).
// Video chal raha ho aur user scroll karke use screen se bahar kar de to video khud pause ho jaye.
// Video chal raha ho aur user SCROLL kare => pause. Bina scroll kiye kabhi pause nahi.
// (auto-slide / sidebar / marquee ke scroll se nahi — sirf asli user scroll se: utils/feedScrollBus.js)
function useWebAutoPause(vref, enabled = true) {
  useEffect(() => {
    if (Platform.OS !== 'web' || !enabled) return undefined;
    const el = vref.current;
    if (!el) return undefined;
    let unsub = null;
    const stop = () => { if (unsub) { unsub(); unsub = null; } };
    const start = () => {
      stop();
      unsub = subscribeUserScroll(() => el, () => { try { el.pause(); } catch (e) { /* ignore */ } });
    };
    el.addEventListener('play', start);
    el.addEventListener('pause', stop);
    el.addEventListener('ended', stop);
    if (!el.paused) start();
    return () => {
      stop();
      el.removeEventListener('play', start);
      el.removeEventListener('pause', stop);
      el.removeEventListener('ended', stop);
    };
  }, [vref, enabled]);
}

function useNativeAutoPause(viewRef, player) {
  useEffect(() => {
    if (Platform.OS === 'web' || !player) return undefined;
    let unsub = null;
    const stop = () => { if (unsub) { unsub(); unsub = null; } };
    const start = () => {
      stop();
      unsub = subscribeUserScroll(() => viewRef.current, () => { try { player.pause(); } catch (e) { /* ignore */ } });
    };
    let sub;
    try {
      sub = player.addListener('playingChange', (e) => {
        const now = typeof e === 'object' ? e?.isPlaying : e;
        if (now) start(); else stop();
      });
    } catch (e) { /* purana expo-video */ }
    try { if (player.playing) start(); } catch (e) { /* ignore */ }
    return () => { stop(); try { sub?.remove?.(); } catch (e) { /* ignore */ } };
  }, [viewRef, player]);
}

// Ad video par news card jaise controls: prev | -5 | play/pause | +15 | next, progress bar, time, speed, fullscreen.
// Chalte time kuch second baad chhup jaate hain, video par tap karne se wapas aate hain.
function AdVideoControls({ player, playing, ended, buffering, onToggle, onFullscreen, bottomInset = 0 }) {
  const [visible, setVisible] = useState(true);
  const timerRef = useRef(null);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const hoverMode = useMemo(() => isHoverDevice(), []);
  const poke = useCallback(() => {
    setVisible(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    if (playingRef.current) timerRef.current = setTimeout(() => setVisible(false), 3500);
  }, []);
  useEffect(() => {
    if (!playing) { if (timerRef.current) clearTimeout(timerRef.current); setVisible(true); } else { poke(); }
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [playing, poke]);
  return (
    <>
      {/* mouse (laptop) par: video par click = play/pause, controls sirf hover par; touch par: tap = controls dikhao */}
      <TouchableOpacity activeOpacity={1} onPress={hoverMode ? onToggle : poke} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 3 }} />
      <NewsVideoControls
        player={player}
        visible={visible}
        paused={!playing}
        ended={ended}
        buffering={buffering}
        onTogglePlay={onToggle}
        onFullscreen={onFullscreen}
        onInteract={poke}
        bottomInset={bottomInset}   // frame banner ke upar (seek bar banner ke neeche na chhupe)
        compact
      />
    </>
  );
}

function WebVideoSlide({ uri, width, maxHeight, coverMode, onRatio, radius = 0, adAutoPlay = false, active = true, musicUrl = '', musicVolume = 0.6, muteOriginal = false, bannerH = 0, fullscreenBranding = null }) {
  const safeVideoUri = toCorsSafeMediaUrl(uri);
  const [ratio, setRatio] = useState(null);
  const [audioOnly, setAudioOnly] = useState(() => isAudioUrl(safeVideoUri));
  const [st, setSt] = useState({ playing: false, ended: false, cur: 0, dur: 0, muted: false });
  const [waiting, setWaiting] = useState(false);
  const [vel, setVel] = useState(null);
  const vref = useRef(null);
  const fullscreenRef = useRef(null);
  const [fullscreen, setFullscreen] = useState(false);
  const { width: screenW, height: screenH } = useWindowDimensions();
  // stable callback ref (naya function har render par banta to ref baar-baar reset hota)
  const setVideoNode = useCallback((n) => { vref.current = n; setVel(n); }, []);
  useWebAutoPause(vref, !adAutoPlay);
  const userPausedRef = useRef(false);

  // AD MODE: video apne aap chale + MUTE rahe; screen se bahar / dusri slide par jaye to pause,
  // wapas dikhe to chale (jab tak user ne khud pause na kiya ho).
  useEffect(() => {
    if (!adAutoPlay || !vel) return undefined;
    try { vel.muted = true; } catch (e) { /* ignore */ }
    const tryPlay = () => {
      if (userPausedRef.current) return;
      const pr = vel.play?.();
      if (pr && pr.catch) pr.catch(() => { try { vel.muted = true; vel.play?.().catch(() => {}); } catch (e) { /* ignore */ } });
    };
    let visible = true;
    let io = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver((entries) => {
        visible = entries.some((en) => en.isIntersecting && en.intersectionRatio >= 0.4);
        if (visible && active) tryPlay(); else { try { vel.pause?.(); } catch (e) { /* ignore */ } }
      }, { threshold: [0, 0.4, 1] });
      io.observe(vel);
    } else if (active) {
      tryPlay();
    }
    if (!active) { try { vel.pause?.(); } catch (e) { /* ignore */ } }
    return () => { try { io?.disconnect(); } catch (e) { /* ignore */ } };
  }, [adAutoPlay, vel, active]);

  const sync = (e) => {
    const v = e?.currentTarget || e?.target || vref.current;
    if (!v) return;
    setSt({
      playing: !v.paused && !v.ended,
      ended: !!v.ended,
      cur: v.currentTime || 0,
      dur: Number.isFinite(v.duration) ? v.duration : 0,
      muted: !!v.muted,
    });
  };

  const handleMeta = (e) => {
    const v = e?.currentTarget || e?.target;
    if (v && v.videoWidth > 0 && v.videoHeight > 0) {
      const r = v.videoWidth / v.videoHeight;
      setRatio(r);
      setAudioOnly(false);
      onRatio?.(uri, r);
    } else if (v) {
      setAudioOnly(true); // video track nahi hai -> audio ad
    }
    sync(e);
  };

  const toggle = () => {
    const v = vref.current;
    if (!v) return;
    if (v.paused || v.ended) { userPausedRef.current = false; if (v.ended) v.currentTime = 0; v.play?.(); } else { userPausedRef.current = true; v.pause(); }
  };

  const goFullscreen = () => {
    const target = fullscreenRef.current;
    if (!target) return;
    try {
      if (target.requestFullscreen) target.requestFullscreen();
      else if (target.webkitRequestFullscreen) target.webkitRequestFullscreen();
    } catch (err) { /* ignore */ }
  };
  const closeFullscreen = () => {
    try {
      if (document.fullscreenElement) document.exitFullscreen?.();
      else if (document.webkitFullscreenElement) document.webkitExitFullscreen?.();
    } catch (err) { /* ignore */ }
  };
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return undefined;
    const syncFullscreen = () => setFullscreen(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
    };
  }, []);

  // ✅ Frame hamesha poori width (kaala background) — video apne asli ratio me beech me, crop / stretch nahi.
  const frameH = coverMode ? Math.round(width * 9 / 16) : getVideoBox(width, ratio, maxHeight).h;
  // frame banner video ke neeche se maxHeight tak aata hai — jitna hissa video par chadhta hai utna controls upar
  const ctlInset = bannerH ? Math.max(0, frameH - (maxHeight - bannerH)) : 0;

  if (!uri) return null;

  const frameId = fullscreenBranding?.frameTemplate;
  const framed = Boolean(fullscreenBranding?.useFrame && frameId);
  const fullW = Math.max(1, Math.min(screenW, Math.round(screenH * (ratio || (16 / 9)))));
  const fullH = Math.max(1, Math.min(screenH, Math.round(fullW / (ratio || (16 / 9)))));
  const overlayW = framed ? screenW : fullW;
  const overlayH = framed ? Math.round(screenW * 9 / 16) : fullH;
  const frameTemplate = framed ? getFrameTemplate(frameId) : null;
  return (
    <View ref={fullscreenRef} style={fullscreen
      ? { width: '100vw', height: '100vh', backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }
      : { width, height: frameH, backgroundColor: '#000', borderRadius: radius || 0, overflow: 'hidden' }}>
      <View style={fullscreen ? { width: overlayW, height: overlayH, backgroundColor: '#000', overflow: 'hidden' } : { width: '100%', height: '100%', backgroundColor: '#000', overflow: 'hidden' }}>
      {React.createElement('video', {
        key: safeVideoUri,
        ref: setVideoNode,
        src: safeVideoUri,
        controls: false,
        playsInline: true,
        ...(adAutoPlay ? { autoPlay: true, muted: true, loop: true } : {}),
        preload: adAutoPlay ? 'auto' : 'metadata',
        onLoadedMetadata: handleMeta,
        onPlay: sync,
        onPause: sync,
        onEnded: sync,
        onTimeUpdate: sync,
        onDurationChange: sync,
        onVolumeChange: sync,
        onWaiting: () => setWaiting(true),
        onPlaying: () => setWaiting(false),
        onCanPlay: () => setWaiting(false),
        style: { width: '100%', height: '100%', objectFit: 'contain', display: 'block', backgroundColor: '#000' },
      })}
      {musicUrl && !adAutoPlay ? <NewsMusicSync videoEl={vel} musicUrl={musicUrl} volume={musicVolume} muteOriginal={muteOriginal} /> : null}
      {audioOnly ? (
        <>
          <TouchableOpacity activeOpacity={1} onPress={toggle} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 56 }} />
          <MediaControlBar
            playing={st.playing}
            current={st.cur}
            duration={st.dur}
            muted={st.muted}
            onToggle={toggle}
            onSeek={(t) => { if (vref.current) vref.current.currentTime = t; }}
            onMute={() => { if (vref.current) vref.current.muted = !vref.current.muted; }}
          />
        </>
      ) : (
        <AdVideoControls
          player={vel}
          playing={st.playing}
          ended={st.ended}
          buffering={waiting}
          onToggle={toggle}
          onFullscreen={goFullscreen}
          bottomInset={ctlInset}
        />
      )}
      {adAutoPlay && !audioOnly ? (
        <TouchableOpacity
          onPress={() => { if (vref.current) vref.current.muted = !vref.current.muted; }}
          activeOpacity={0.8}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel={st.muted ? 'Unmute' : 'Mute'}
          style={{ position: 'absolute', top: 10, right: 10, zIndex: 6, width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name={st.muted ? 'volume-mute' : 'volume-high'} size={20} color="#fff" />
        </TouchableOpacity>
      ) : null}
      {fullscreen && framed ? <NewsFrameOverlay width={overlayW} height={overlayH} title={fullscreenBranding.title || ''} description={fullscreenBranding.description || ''} templateId={frameTemplate.id} /> : null}
      {fullscreen && !fullscreenBranding?.frameMerged ? <MediaLogo /> : null}
      {fullscreen && !fullscreenBranding?.frameMerged ? <MediaWatermark username={fullscreenBranding?.username} location={fullscreenBranding?.location} bottom={framed ? getLowerBannerHeight(frameTemplate, overlayW) + 8 : 8} /> : null}
      {fullscreen ? (
        <TouchableOpacity onPress={closeFullscreen} accessibilityRole="button" accessibilityLabel="Close expanded video" style={{ position: 'absolute', top: 12, right: 12, zIndex: 30, width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.68)', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="close" size={24} color="#fff" />
        </TouchableOpacity>
      ) : null}
      </View>
    </View>
  );
}

function NativeVideoSlide({ uri, width, maxHeight, coverMode, onRatio, radius = 0, adAutoPlay = false, active = true, musicUrl = '', musicVolume = 0.6, muteOriginal = false, bannerH = 0, fullscreenBranding = null }) {
  const player = useVideoPlayer({ uri }, (p) => {
    p.loop = Boolean(adAutoPlay);
    if (adAutoPlay) { try { p.muted = true; p.play(); } catch (e) { /* ignore */ } }
  });
  const [adMuted, setAdMuted] = useState(true);
  const [userMuted, setUserMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [resumeAfterFullscreen, setResumeAfterFullscreen] = useState(false);
  const { width: screenW, height: screenH } = useWindowDimensions();
  const userPausedRef = useRef(false);
  // AD MODE: dusri slide par jaane par pause, wapas aane par (user ne pause na kiya ho to) play
  useEffect(() => {
    if (!adAutoPlay) return;
    try {
      if (!active) player.pause();
      else if (!userPausedRef.current) { player.muted = adMuted; player.play(); }
    } catch (e) { /* ignore */ }
  }, [active, adAutoPlay, player]);
  const ratio = useVideoRatio(uri, player);
  const [audioOnly, setAudioOnly] = useState(() => isAudioUrl(uri));
  const [st, setSt] = useState({ playing: false, cur: 0, dur: 0, muted: false });
  const [np, setNp] = useState({ playing: false, ended: false, loading: false });
  const boxRef = useRef(null);
  useNativeAutoPause(boxRef, adAutoPlay ? null : player);

  useEffect(() => { if (ratio) onRatio?.(uri, ratio); }, [ratio, uri, onRatio]);
  useEffect(() => { if (ratio) setAudioOnly(false); }, [ratio]);

  // Source load hone par video track na ho to audio-only maano
  useEffect(() => {
    let sub;
    try {
      sub = player.addListener('sourceLoad', (e) => {
        const tracks = e?.availableVideoTracks;
        if (Array.isArray(tracks) && tracks.length === 0) setAudioOnly(true);
      });
    } catch (e) { /* purana expo-video */ }
    return () => { try { sub?.remove?.(); } catch (e) { /* ignore */ } };
  }, [player]);

  // Play / end / loading state (ad controls ke liye)
  useEffect(() => {
    const subs = [];
    try {
      subs.push(player.addListener('playingChange', (e) => {
        const now = typeof e === 'object' ? Boolean(e?.isPlaying) : Boolean(e);
        setNp((prev) => ({ ...prev, playing: now, ended: now ? false : prev.ended, loading: now ? false : prev.loading }));
      }));
    } catch (e) { /* ignore */ }
    try {
      subs.push(player.addListener('playToEnd', () => setNp((prev) => ({ ...prev, playing: false, ended: true }))));
    } catch (e) { /* ignore */ }
    try {
      subs.push(player.addListener('statusChange', (e) => {
        const status = typeof e === 'object' ? e?.status : e;
        setNp((prev) => ({ ...prev, loading: status === 'loading' }));
      }));
    } catch (e) { /* ignore */ }
    return () => { subs.forEach((x) => { try { x?.remove?.(); } catch (e) { /* ignore */ } }); };
  }, [player]);

  // Audio bar ke liye time/play state (chhota polling — saare expo-video versions par chalta hai)
  useEffect(() => {
    if (!audioOnly) return undefined;
    const read = () => {
      try {
        setSt((prev) => {
          const next = {
            playing: !!player.playing,
            cur: Number(player.currentTime) || 0,
            dur: Number(player.duration) || 0,
            muted: !!player.muted,
          };
          return prev.playing === next.playing && prev.muted === next.muted
            && Math.abs(prev.cur - next.cur) < 0.2 && prev.dur === next.dur ? prev : next;
        });
      } catch (e) { /* ignore */ }
    };
    read();
    const timer = setInterval(read, 250);
    return () => clearInterval(timer);
  }, [audioOnly, player]);

  const toggle = () => {
    try {
      if (player.playing) { userPausedRef.current = true; player.pause(); return; }
      userPausedRef.current = false;
      const dur = Number(player.duration) || 0;
      if (np.ended || (dur > 0 && Number(player.currentTime) >= dur - 0.3)) player.currentTime = 0;
      player.play();
    } catch (e) { /* ignore */ }
  };

  const goFullscreen = () => {
    try {
      setResumeAfterFullscreen(Boolean(player.playing));
      setFullscreen(true);
    } catch (e) { /* ignore */ }
  };

  const closeFullscreen = () => {
    setFullscreen(false);
    if (resumeAfterFullscreen) {
      try { player.play(); } catch (e) { /* ignore */ }
    }
  };
  const toggleMute = () => {
    const next = !userMuted;
    setUserMuted(next);
    try { player.muted = next || Boolean(muteOriginal); } catch (e) { /* ignore */ }
  };

  // frame banner jitna video par chadhta hai utna controls (seek bar) upar rakho
  const ctlInset = bannerH ? Math.max(0, (coverMode ? Math.round(width * 9 / 16) : getVideoBox(width, ratio, maxHeight).h) - (maxHeight - bannerH)) : 0;

  const bar = audioOnly ? (
    <>
      <TouchableOpacity activeOpacity={1} onPress={toggle} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 56 }} />
      <MediaControlBar
        playing={st.playing}
        current={st.cur}
        duration={st.dur}
        muted={st.muted}
        onToggle={toggle}
        onSeek={(t) => { try { player.currentTime = t; } catch (e) { /* ignore */ } }}
        onMute={() => { try { player.muted = !player.muted; } catch (e) { /* ignore */ } }}
      />
    </>
  ) : (
    <AdVideoControls
      player={player}
      playing={np.playing}
      ended={np.ended}
      buffering={np.loading}
      onToggle={toggle}
      onFullscreen={goFullscreen}
      bottomInset={ctlInset}
    />
  );

  const surface = Platform.OS === 'android' ? 'textureView' : undefined;

  // ✅ Frame hamesha poori width (kaala background); video asli ratio me beech me (crop / stretch nahi)
  const frameH = coverMode ? Math.round(width * 9 / 16) : getVideoBox(width, ratio, maxHeight).h;
  return (
    <View ref={boxRef} collapsable={false} style={{ width, height: frameH, backgroundColor: '#000', borderRadius: radius || 0, overflow: 'hidden' }}>
      {!fullscreen ? <VideoView
        player={player}
        style={{ width: '100%', height: '100%' }}
        contentFit="contain"
        nativeControls={false}
        fullscreenOptions={{ enable: false }}
        surfaceType={surface}
      /> : null}
      {musicUrl && !adAutoPlay ? <NewsMusicSync player={player} musicUrl={musicUrl} volume={musicVolume} muted={userMuted} muteOriginal={muteOriginal} /> : null}
      {bar}
      {adAutoPlay && !audioOnly ? (
        <TouchableOpacity
          onPress={() => { try { const next = !adMuted; player.muted = next; setAdMuted(next); } catch (e) { /* ignore */ } }}
          activeOpacity={0.8}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel={adMuted ? 'Unmute' : 'Mute'}
          style={{ position: 'absolute', top: 10, right: 10, zIndex: 6, width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name={adMuted ? 'volume-mute' : 'volume-high'} size={20} color="#fff" />
        </TouchableOpacity>
      ) : null}
      <Modal
        visible={fullscreen}
        animationType="fade"
        presentationStyle="fullScreen"
        statusBarTranslucent
        onRequestClose={closeFullscreen}
      >
        {(() => {
          const frameId = fullscreenBranding?.frameTemplate;
          const framed = Boolean(fullscreenBranding?.useFrame && frameId);
          const fullW = Math.max(1, Math.min(screenW, Math.round(screenH * (ratio || (16 / 9)))));
          const fullH = Math.max(1, Math.min(screenH, Math.round(fullW / (ratio || (16 / 9)))));
          const overlayW = framed ? screenW : fullW;
          const overlayH = framed ? Math.round(screenW * 9 / 16) : fullH;
          const frameTemplate = framed ? getFrameTemplate(frameId) : null;
          const fullBannerH = framed ? getLowerBannerHeight(frameTemplate, overlayW) : 0;
          return (
            <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: overlayW, height: overlayH, backgroundColor: '#000', overflow: 'hidden' }}>
                <VideoView
                  player={player}
                  style={{ width: '100%', height: '100%' }}
                  contentFit="contain"
                  nativeControls={false}
                  fullscreenOptions={{ enable: false }}
                  surfaceType={surface}
                />
                {framed ? (
                  <NewsFrameOverlay
                    width={overlayW}
                    height={overlayH}
                    title={fullscreenBranding.title || ''}
                    description={fullscreenBranding.description || ''}
                    templateId={frameTemplate.id}
                  />
                ) : null}
                {!fullscreenBranding?.frameMerged ? <MediaLogo /> : null}
                {!fullscreenBranding?.frameMerged ? <MediaWatermark username={fullscreenBranding?.username} location={fullscreenBranding?.location} bottom={framed ? fullBannerH + 8 : 8} /> : null}
                <View style={{ position: 'absolute', top: 12, right: 12, zIndex: 20, elevation: 20, flexDirection: 'row', gap: 10 }}>
                  <TouchableOpacity
                    onPress={toggleMute}
                    accessibilityRole="button"
                    accessibilityLabel={userMuted ? 'Unmute video' : 'Mute video'}
                    style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.68)', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Ionicons name={userMuted ? 'volume-mute' : 'volume-high'} size={22} color="#fff" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={closeFullscreen}
                    accessibilityRole="button"
                    accessibilityLabel="Close expanded video"
                    style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.68)', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Ionicons name="close" size={24} color="#fff" />
                  </TouchableOpacity>
                </View>
                {!audioOnly ? (
                  <NewsVideoControls
                    player={player}
                    visible
                    paused={!np.playing}
                    ended={np.ended}
                    buffering={np.loading}
                    onTogglePlay={toggle}
                    onInteract={() => {}}
                    bottomInset={fullBannerH}
                    compact
                    showFullscreen={false}
                  />
                ) : null}
              </View>
            </View>
          );
        })()}
      </Modal>
    </View>
  );
}

function VideoSlide(props) {
  return Platform.OS === 'web' ? <WebVideoSlide {...props} /> : <NativeVideoSlide {...props} />;
}

// images = [url, url...], video = 'url' (optional). Swipe + auto-slide (Android, iOS, web)
export default function MediaGallery({ images = [], video = '', width, maxHeight = 420, onPressImage, radius = 0, fit = 'contain', adAutoPlay = false, downloadable = false, downloadOriginal = false, musicUrl = '', voiceUri = null, musicVolume = 0.6, muteOriginal = false, bannerH = 0, frame = null, brandedVideo = '', fullscreenBranding = null }) {
  const [page, setPage] = useState(0);
  const [failedUris, setFailedUris] = useState([]);
  const scrollRef = useRef(null);
  const pageRef = useRef(0);
  const touchingRef = useRef(false);
  const [videoRatios, setVideoRatios] = useState({});
  const [imageRatios, setImageRatios] = useState({});
  const handleImageRatio = useCallback((uri, r) => {
    setImageRatios((prev) => (prev[uri] === r ? prev : { ...prev, [uri]: r }));
  }, []);
  const handleVideoRatio = useCallback((uri, r) => {
    setVideoRatios((prev) => (prev[uri] === r ? prev : { ...prev, [uri]: r }));
  }, []);

  const slides = useMemo(() => {
    const list = [];
    const seen = new Set();
    (images || []).forEach((u) => {
      const s = String(u || '').trim();
      // jo image load nahi hui (khali slide) use gallery se hata do
      if (s && !seen.has(s) && !failedUris.includes(s)) { seen.add(s); list.push({ type: 'image', uri: s }); }
    });
    const v = String(video || '').trim();
    if (v) list.push({ type: 'video', uri: v });
    return list;
  }, [images, video, failedUris]);

  const count = slides.length;
  const hasVideoSlide = slides.some((x) => x.type === 'video');
  const coverMode = fit === 'cover';
  // cover mode: frame hamesha 16:9 (video jaisa) — image poora fill karti hai, chhoti nahi dikhti
  // video slide par frame ki height video ke asli ratio se aati hai (koi extra khali jagah nahi)
  const currentSlide = slides[Math.min(page, Math.max(0, slides.length - 1))];
  const frameHeight = coverMode
    ? Math.round((width || 0) * 9 / 16)
    : (currentSlide?.type === 'video'
      ? getVideoBox(width || 0, videoRatios[currentSlide.uri], maxHeight).h
      : (imageRatios[currentSlide?.uri]
        ? Math.min(Math.round((width || 0) / imageRatios[currentSlide.uri]), maxHeight)
        : Math.min(Math.round((width || 0) * 0.6), maxHeight)));
  const slidesKey = slides.map((s) => s.uri).join('|');

  const goTo = useCallback((i) => {
    if (!count || !width) return;
    const n = Math.max(0, Math.min(count - 1, i));
    pageRef.current = n;
    setPage(n);
    scrollRef.current?.scrollTo({ x: n * width, y: 0, animated: true });
  }, [count, width]);

  // Auto-slide: har 4 sec, user swipe kar raha ho to ruk jata hai.
  // AD MODE me video slide aa jaye to auto-slide ruk jata hai (video chalta rahe); user dots / arrows / swipe se aage ja sakta hai.
  const slidesRef = useRef(slides);
  slidesRef.current = slides;
  useEffect(() => {
    if (count < 2 || !width) return undefined;
    const timer = setInterval(() => {
      if (touchingRef.current) return;
      if (adAutoPlay && slidesRef.current[pageRef.current]?.type === 'video') return;
      goTo((pageRef.current + 1) % count);
    }, 4000);
    return () => clearInterval(timer);
  }, [count, width, goTo, adAutoPlay]);

  // Reset sirf tab jab images sach me badal jayein (reference badalne se nahi)
  useEffect(() => {
    pageRef.current = 0;
    setPage(0);
    scrollRef.current?.scrollTo({ x: 0, y: 0, animated: false });
  }, [slidesKey]);

  const syncPage = (e) => {
    if (!width) return;
    const next = Math.round(e.nativeEvent.contentOffset.x / width);
    if (next !== pageRef.current) {
      pageRef.current = next;
      setPage(next);
    }
  };

  if (!count || !width) return null;

  return (
    <View style={{ width, borderRadius: radius || 0, overflow: 'hidden' }}>
      <View style={{ borderRadius: radius || 0, overflow: 'hidden' }}>
        <ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          nestedScrollEnabled
          directionalLockEnabled
          bounces={false}
          overScrollMode="never"
          decelerationRate="fast"
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onScrollBeginDrag={() => { touchingRef.current = true; }}
          onScrollEndDrag={() => { setTimeout(() => { touchingRef.current = false; }, 2500); }}
          onMomentumScrollEnd={syncPage}
          onScroll={Platform.OS === 'web' ? syncPage : undefined}
          style={{ width, height: frameHeight }}
          contentContainerStyle={{ height: frameHeight }}
          removeClippedSubviews={false}
        >
          {slides.map((s, i) => (
            <View
              key={`${s.type}-${i}`}
              style={[
                { width, alignItems: 'center', justifyContent: 'center' },
                { height: frameHeight },
              ]}
            >
              {s.type === 'video' ? (
                <VideoSlide uri={s.uri} width={width} maxHeight={maxHeight} coverMode={coverMode} onRatio={handleVideoRatio} radius={radius} adAutoPlay={adAutoPlay} active={i === page} musicUrl={musicUrl} musicVolume={musicVolume} muteOriginal={muteOriginal} bannerH={bannerH} fullscreenBranding={fullscreenBranding} />
              ) : (
                <TouchableOpacity activeOpacity={0.92} disabled={!onPressImage} onPress={onPressImage}>
                  <AutoFitAdImage
                    uri={s.uri}
                    maxWidth={width}
                    maxHeight={coverMode ? frameHeight : maxHeight}
                    radius={coverMode ? 0 : radius}
                    fill={coverMode}
                    onRatio={handleImageRatio}
                    onError={() => setFailedUris((prev) => (prev.includes(s.uri) ? prev : [...prev, s.uri]))}
                  />
                </TouchableOpacity>
              )}
            </View>
          ))}
        </ScrollView>

        {count > 1 ? (
          <View style={{ position: 'absolute', top: 8, right: 8, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 }}>
            <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{page + 1}/{count}</Text>
          </View>
        ) : null}

        {/* Download button (current slide ki image / video) — top-right, mute / counter ke neeche */}
        {downloadable && !adAutoPlay && currentSlide ? (
          <View
            pointerEvents="box-none"
            style={{ position: 'absolute', top: count > 1 ? 46 : 10, right: 10, zIndex: 8, elevation: 8 }}
          >
            <MediaDownloadButton
              uri={downloadOriginal ? currentSlide.uri : currentSlide.type === 'video' && brandedVideo ? brandedVideo : currentSlide.uri}
              type={currentSlide.type}
              size={32}
              musicUrl={!downloadOriginal && currentSlide.type === 'video' ? musicUrl : ''}
              voiceUri={!downloadOriginal && currentSlide.type === 'video' ? voiceUri : null}
              musicVolume={musicVolume}
              muteOriginal={!downloadOriginal && muteOriginal}
              // A `brandedVideo` URL alone is not proof that its frame/logo is
              // already baked in. Skip export branding only when the story
              // explicitly confirms `frameMerged`; otherwise downloads must
              // retain the visible RTI frame, logo and watermark.
              frame={downloadOriginal || fullscreenBranding?.frameMerged ? null : frame}
            />
          </View>
        ) : null}

        {Platform.OS === 'web' && count > 1 ? (
          <>
            {page > 0 ? (
              <TouchableOpacity onPress={() => goTo(page - 1)} style={{ position: 'absolute', left: 6, top: '50%', marginTop: -16, width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="chevron-back" size={18} color="#fff" />
              </TouchableOpacity>
            ) : null}
            {page < count - 1 ? (
              <TouchableOpacity onPress={() => goTo(page + 1)} style={{ position: 'absolute', right: 6, top: '50%', marginTop: -16, width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="chevron-forward" size={18} color="#fff" />
              </TouchableOpacity>
            ) : null}
          </>
        ) : null}
      </View>

      {count > 1 ? (
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 8 }}>
          {slides.map((_, i) => (
            <TouchableOpacity
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`Show image ${i + 1}`}
              onPress={() => goTo(i)}
              hitSlop={8}
              style={{ paddingVertical: 5 }}
            >
              <View style={{ width: i === page ? 16 : 6, height: 6, borderRadius: 3, backgroundColor: i === page ? '#f97316' : '#cbd5e1' }} />
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
    </View>
  );
}
