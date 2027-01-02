// HomePromoPopup.js
// Home screen khulte hi aane wala FULL-SCREEN / Centered Web ad popup (image + video dono).
// Rules:
//  - Har ad (image ho ya video) sirf AD_SECONDS = 5 second chalta hai, phir apne aap agla ad.
//  - Skip button pehle 5 second tak "Skip in 5s" countdown dikhata hai, uske baad chalu hota hai.
//  - Skip dabane par POORA popup ek baar me band ho jaata hai.
//  - Backdrop / blur area par tap karne se popup KABHI band nahi hota.
//  - Aakhri ad par ruk jaata hai (loop nahi) — user Skip dabake band kare.
//  - Sirf ASLI image / video par tap karne se ad ka redirect khulta hai (canSkip ke baad).
//  - Video aur media ke aspect ratio ke hisaab se popup card ka size match hota hai (no black bars).

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  View,
  Image,

  TouchableOpacity,
  StyleSheet,
  Modal,
  StatusBar,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { Text } from './LocalizedText';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { VideoView, useVideoPlayer } from 'expo-video';
import { openExternalUrl } from '../utils/adRedirect';
import { useAdsHidden } from '../utils/adsVisibility';
import { safePause, safePlay, safeSetMuted } from '../utils/videoPlayerSafe';
import { toCorsSafeMediaUrl } from '../utils/videoWithMusic';

const AD_SECONDS = 5;          // har ad ka fixed time (image + video)
const AD_FIT = 'contain';      // ad poora dikhta hai (crop nahi); khaali jagah BLUR background se bharti hai
const IS_WEB = Platform.OS === 'web';

// ── WEB video: asli <video> tag ──────────────────────────────────────────────
function PromoVideoWeb({ uri, onSize, muted, onToggleMute }) {
  const safeUri = toCorsSafeMediaUrl(uri);
  // muted = popup ka apna state (default false => ads hamesha AWAZ ke saath). Sirf user button se mute karega.
  const elRef = useRef(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  // Browser kabhi-kabhi bina user-click ke awaaz wali autoplay rok deta hai.
  // Tab video pehle chalta hai aur user ke PEHLE touch/click/key par turant unmute ho jata hai.
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    const el = elRef.current;
    if (el) {
      if (!blocked) {
        el.muted = Boolean(muted);
        if (!muted) el.volume = 1;
      }
    }
  }, [muted, blocked]);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return undefined;
    let cleanup = () => { };

    // Default intent: UNMUTED with sound (volume = 1)
    el.muted = Boolean(mutedRef.current);
    el.volume = 1;

    const unmuteAndPlay = () => {
      cleanup();
      setBlocked(false);
      try {
        if (elRef.current) {
          elRef.current.muted = false;
          elRef.current.volume = 1;
          elRef.current.play?.().catch(() => { });
        }
      } catch (_) { }
    };

    const onBlocked = () => {
      if (mutedRef.current) {
        try { el.play?.().catch(() => { }); } catch (_) { }
        return;
      }
      // Agar browser ne bina click ke initial sound block ki, to video chalu rakho
      // aur screen par KISI BHI tap/click/touch par turant unmute kardo
      setBlocked(true);
      try {
        el.muted = true;
        el.play?.().catch(() => { });
      } catch (_) { }

      const evts = ['pointerdown', 'touchstart', 'mousedown', 'keydown', 'click', 'wheel'];
      evts.forEach((ev) => window.addEventListener(ev, unmuteAndPlay, { capture: true, once: true }));
      cleanup = () => evts.forEach((ev) => window.removeEventListener(ev, unmuteAndPlay, { capture: true }));
    };

    const pr = el.play?.();
    if (pr && pr.catch) pr.catch(onBlocked);

    if (el.videoWidth && el.videoHeight && onSize) {
      onSize({ w: el.videoWidth, h: el.videoHeight });
    }

    return () => {
      cleanup();
      try { el.pause?.(); } catch (_) { }
    };
  }, [uri, onSize]);

  const reportSize = (e) => {
    const v = e?.target || elRef.current;
    if (v?.videoWidth && v?.videoHeight && onSize) {
      onSize({ w: v.videoWidth, h: v.videoHeight });
    }
  };

  const shownMuted = Boolean(muted) || blocked;
  const handleMutePress = (e) => {
    e?.stopPropagation?.();
    const el = elRef.current;
    if (!el) return;
    if (shownMuted) {
      // Unmute immediately
      setBlocked(false);
      el.muted = false;
      el.volume = 1;
      el.play?.().catch(() => { });
      if (muted) onToggleMute && onToggleMute();
    } else {
      // Mute
      setBlocked(false);
      el.muted = true;
      if (!muted) onToggleMute && onToggleMute();
    }
  };

  // Keep hooks above this guard. The ad URL can arrive after the first render;
  // returning before hooks in that first render breaks React's hook order.
  if (!uri) return null;

  return (
    <View style={StyleSheet.absoluteFill}>
      {React.createElement('video', {
        ref: elRef,
        src: safeUri,
        autoPlay: true,
        loop: true,
        playsInline: true,
        controls: false,
        preload: 'auto',
        onLoadedMetadata: reportSize,
        onLoadedData: reportSize,
        onCanPlay: reportSize,
        style: {
          width: '100%',
          height: '100%',
          display: 'block',
          objectFit: 'contain',
          backgroundColor: '#000',
          pointerEvents: 'none',
        },
      })}
      <TouchableOpacity
        style={styles.muteBtn}
        onPress={handleMutePress}
        activeOpacity={0.8}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        accessibilityLabel={shownMuted ? 'Unmute' : 'Mute'}
      >
        <Ionicons name={shownMuted ? 'volume-mute' : 'volume-high'} size={22} color="#fff" />
      </TouchableOpacity>
    </View>
  );
}

// ── Native Video ad (awaaz ke saath) ─────────────────────────────────────────
function PromoVideo({ uri, poster, onSize, muted, onToggleMute }) {
  const player = useVideoPlayer(uri ? { uri } : null, (p) => {
    try {
      p.loop = true;
      p.muted = Boolean(muted);
      p.volume = 1;
      p.play();
    } catch (_) { }
  });

  useEffect(() => { safeSetMuted(player, muted); }, [player, muted]);

  useEffect(() => {
    if (!player || !onSize) return undefined;
    const report = (track) => {
      const sz = track?.size;
      if (sz?.width && sz?.height) onSize({ w: sz.width, h: sz.height });
    };
    try { report(player.videoTrack); } catch (_) { }
    let sub;
    try { sub = player.addListener?.('videoTrackChange', (e) => report(e?.videoTrack ?? e)); } catch (_) { }
    return () => { try { sub?.remove?.(); } catch (_) { } };
  }, [player, onSize]);

  useEffect(() => {
    safePlay(player);
    return () => { safePause(player); };
  }, [player]);

  return (
    <View style={StyleSheet.absoluteFill}>
      {poster ? <Image source={{ uri: poster }} style={StyleSheet.absoluteFill} resizeMode={AD_FIT} /> : null}
      <VideoView
        player={player}
        style={[StyleSheet.absoluteFill, IS_WEB ? { objectFit: AD_FIT, backgroundColor: 'transparent' } : null]}
        contentFit={AD_FIT}
        nativeControls={false}
        fullscreenOptions={{ enabled: false }}
        pointerEvents="none"
      />
      <TouchableOpacity
        style={styles.muteBtn}
        onPress={onToggleMute}
        activeOpacity={0.8}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        accessibilityLabel={muted ? 'Unmute' : 'Mute'}
      >
        <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={22} color="#fff" />
      </TouchableOpacity>
    </View>
  );
}

// Seen-wise ordered list helper
const SEEN_KEY = 'home_promo_ads_seen_v1';
// ✅ user ne popup Skip / close kar diya to usi Home visit me dobara auto-open NA ho (ads refresh hone par).
// Lekin jaise hi user Home se kisi dusre page par jaye, ye flag reset ho jata hai —
// isliye har baar jab user dusre page se Home par wapas aayega, popup phir se dikhega.
let promoDismissedThisSession = false;
const adKey = (a) => String(a?.id ?? a?.ad_id ?? '');
const orderBySeen = (src = [], seen = {}) => {
  const pos = new Map(src.map((a, i) => [a, i]));
  return [...src].sort((a, b) => {
    const sa = Number(seen[adKey(a)]) || 0;
    const sb = Number(seen[adKey(b)]) || 0;
    if (!sa && !sb) return pos.get(a) - pos.get(b);
    if (!sa) return -1;
    if (!sb) return 1;
    return (sa - sb) || (pos.get(a) - pos.get(b));
  });
};

export default function HomePromoPopup({ ad, ads, onPress, onOpen, onClose }) {
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();

  const [visible, setVisible] = useState(false);
  const [index, setIndex] = useState(0);
  const [remaining, setRemaining] = useState(AD_SECONDS);
  const [, setUnlocked] = useState(false);
  const [areaSize, setAreaSize] = useState({ w: 0, h: 0 });
  const [mediaNatural, setMediaNatural] = useState(null);
  // Popup ads hamesha unmuted — popup khulte hi false; user sirf button se mute kar sakta hai
  const [adMuted, setAdMuted] = useState(false);
  const toggleAdMuted = useCallback(() => setAdMuted((m) => !m), []);

  // `ads` (array) ho to wahi, warna purana single `ad`
  // ✅ ads_hidden=true => popup ad kabhi nahi khulega (aur khula ho to band ho jayega)
  const adsHidden = useAdsHidden();
  const rawList = useMemo(() => {
    if (adsHidden) return [];
    const src = Array.isArray(ads) && ads.length ? ads : (ad ? [ad] : []);
    return src.filter((a) => a && (a.video || a.image || a.brandLogo));
  }, [ads, ad, adsHidden]);

  const seenRef = useRef({});
  const rawListRef = useRef(rawList);
  rawListRef.current = rawList;
  const visibleRef = useRef(false);
  const [list, setList] = useState([]);
  // ✅ FIX: popup SIRF Home screen focus me ho tabhi khule. Home navigation stack me peeche mounted rehti hai,
  // isliye pehle ads late load hone par popup Profile / dusre modules ke upar khul jaata tha.
  const isFocused = useIsFocused();
  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;

  const loadSeen = useCallback(async () => {
    try {
      const raw = await AsyncStorage.getItem(SEEN_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      seenRef.current = parsed && typeof parsed === 'object' ? parsed : {};
    } catch { seenRef.current = {}; }
  }, []);

  // ✅ FIX: List tabhi freeze hoti hai jab popup sach me ek valid ad ke sath khula ho (list.length > 0).
  // Agar list abhi tak khali hai aur naye ads aa gaye, to list ko turant update karo.
  useEffect(() => {
    if (!visibleRef.current || list.length === 0) {
      if (rawList.length > 0) {
        setList(orderBySeen(rawList, seenRef.current));
      }
    }
  }, [rawList, list.length]);

  // Ads prefetch
  useEffect(() => {
    list.forEach((a) => {
      const uri = String(a.image || a.brandLogo || '').trim();
      if (uri) Image.prefetch(uri).catch(() => { });
    });
  }, [list]);

  const openPopupIfReady = useCallback((sourceList) => {
    const items = Array.isArray(sourceList) && sourceList.length ? sourceList : rawListRef.current;
    if (!items.length) return;
    if (visibleRef.current || promoDismissedThisSession || !isFocusedRef.current) return;
    visibleRef.current = true;
    const sorted = orderBySeen(items, seenRef.current);
    setList(sorted);
    setVisible(true);
    setAdMuted(false);
    setIndex(0);
    setRemaining(AD_SECONDS);
    setUnlocked(false);
    onOpen?.();
  }, [onOpen]);

  // Screen focus par dekhe hue ads load karke popup open karo
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      loadSeen().then(() => {
        if (!alive) return;
        if (rawListRef.current.length > 0) {
          openPopupIfReady(rawListRef.current);
        }
      });
      return () => { alive = false; };
    }, [loadSeen, openPopupIfReady])
  );

  // Agar ads network / cache se thoda late aayein to aate hi popup open ho
  useEffect(() => {
    if (isFocused && rawList.length > 0 && !visibleRef.current) {
      openPopupIfReady(rawList);
    }
  }, [rawList, openPopupIfReady, isFocused]);

  // User Home se kisi dusre page par chala gaya => popup wahan kabhi na dikhe.
  // (Skip nahi hua to Home par wapas aate hi 5 sec wala popup dobara aayega.)
  useEffect(() => {
    if (!isFocused) {
      // ✅ Home se bahar gaya => "dismissed" reset, taaki wapas aane par popup dobara khule
      promoDismissedThisSession = false;
      if (visibleRef.current) {
        visibleRef.current = false;
        setVisible(false);
      }
    }
  }, [isFocused]);

  // Component unmount (e.g. hide_ads toggle / Home remount) par bhi flag reset
  useEffect(() => () => { promoDismissedThisSession = false; }, []);

  useEffect(() => {
    if (adsHidden) {
      visibleRef.current = false;
      setVisible(false);
      setList([]);
    }
  }, [adsHidden]);

  const current = list.length ? list[Math.min(index, list.length - 1)] : null;
  const currentKey = current ? `${current.id ?? 'ad'}-${index}` : '';
  const isLast = index >= list.length - 1;

  // Mark seen
  useEffect(() => {
    if (!visible || !current) return;
    const key = adKey(current);
    if (!key) return;
    const next = { ...seenRef.current, [key]: Date.now() };
    const live = new Set(rawListRef.current.map(adKey));
    Object.keys(next).forEach((k) => { if (!live.has(k)) delete next[k]; });
    seenRef.current = next;
    AsyncStorage.setItem(SEEN_KEY, JSON.stringify(next)).catch(() => { });
  }, [visible, currentKey]);

  // Har ad ka 5s countdown
  useEffect(() => {
    if (!visible || !current) return undefined;
    setRemaining(AD_SECONDS);
    setUnlocked(false);
    const timer = setInterval(() => setRemaining((r) => (r > 0 ? r - 1 : 0)), 1000);
    return () => clearInterval(timer);
  }, [visible, index, Boolean(current)]);

  // 5 sec poore: agla ad
  useEffect(() => {
    if (!visible || !current || remaining > 0) return undefined;
    setUnlocked(true);
    if (isLast) return undefined;
    const t = setTimeout(() => setIndex((i) => i + 1), 150);
    return () => clearTimeout(t);
  }, [visible, current, remaining, isLast]);

  const canSkip = index > 0 || remaining <= 0;

  // Natural size calculation for images
  useEffect(() => {
    setMediaNatural(null);
    if (!current) return;
    if (String(current.video || '').trim()) return;
    const uri = String(current.image || current.brandLogo || '').trim();
    if (!uri) return;
    let alive = true;
    Image.getSize(uri, (w, h) => { if (alive && w && h) setMediaNatural({ w, h }); }, () => { });
    return () => { alive = false; };
  }, [currentKey]);

  const close = () => {
    promoDismissedThisSession = true;
    visibleRef.current = false;
    setVisible(false);
    onClose?.();
  };
  const handleSkip = () => { if (canSkip) close(); };

  if (!visible || !current) return null;

  const handlePress = () => {
    if (!canSkip) {
      // 5 sec se pehle tap redirect nahi hota, par audio unmute ho jata hai
      setAdMuted(false);
      return;
    }
    if (onPress) onPress(current);
    else if (current.ctaUrl) openExternalUrl(current.ctaUrl);
    close();
  };

  const videoUri = String(current.video || '').trim();
  const imageUri = String(current.image || current.brandLogo || '').trim();

  // ── Responsive Dimensions Calculation ──────────────────────────────────────
  // Web: Card dimensions match the video's actual aspect ratio (width and height)
  // Mobile: Full screen presentation
  let cardW = Math.min(440, winW * 0.92);
  let cardH = Math.min(760, winH * 0.82);
  const topPad = IS_WEB ? 14 : (insets.top || StatusBar.currentHeight || 24) + 8;
  const bottomPad = IS_WEB ? 16 : Math.max(insets.bottom, 12) + 6;

  const webVideoFit = IS_WEB && Boolean(videoUri);
  if (IS_WEB) {
    const maxW = Math.min(winW * 0.94, 960);
    const maxH = Math.min(winH * 0.88, 720);
    if (mediaNatural?.w && mediaNatural?.h) {
      const sc = Math.min(maxW / mediaNatural.w, maxH / mediaNatural.h);
      cardW = Math.max(280, Math.round(mediaNatural.w * sc));
      cardH = Math.max(200, Math.round(mediaNatural.h * sc));
    } else if (webVideoFit) {
      // metadata load hone tak 16:9 neutral card
      cardW = Math.min(640, maxW);
      cardH = Math.min(winH * 0.75, Math.round(cardW * (9 / 16)));
    } else {
      cardW = Math.min(480, winW * 0.92);
      cardH = Math.min(winH * 0.82, 680);
    }
  }

  let hit = { width: '100%', height: '100%' };
  if (!videoUri && areaSize.w && areaSize.h && mediaNatural?.w && mediaNatural?.h) {
    const scale = Math.min(areaSize.w / mediaNatural.w, areaSize.h / mediaNatural.h);
    hit = { width: Math.round(mediaNatural.w * scale), height: Math.round(mediaNatural.h * scale) };
  }

  const stage = (
    <View style={IS_WEB ? [styles.webCard, { width: cardW, height: cardH }] : styles.screen}>
      {/* Blurred background image if available */}
      {imageUri ? (
        <Image
          source={{ uri: imageUri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          blurRadius={Platform.OS === 'android' ? 25 : 40}
        />
      ) : null}
      <View style={[StyleSheet.absoluteFill, imageUri ? styles.blurTint : styles.noImageBg]} pointerEvents="none" />

      {/* Ad Media Area */}
      <View
        style={[
          styles.mediaArea,
          styles.mediaAreaCenter,
          webVideoFit ? { top: 0, bottom: 0 } : { top: topPad + 52, bottom: bottomPad },
        ]}
        pointerEvents="box-none"
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setAreaSize((p) => (p.w === width && p.h === height ? p : { w: width, h: height }));
        }}
      >
        <TouchableOpacity
          style={{ width: hit.width, height: hit.height, maxWidth: '100%', maxHeight: '100%' }}
          activeOpacity={canSkip ? 0.95 : 1}
          onPress={handlePress}
        >
          {videoUri ? (
            IS_WEB
              ? <PromoVideoWeb key={`v-${currentKey}`} uri={videoUri} onSize={setMediaNatural} muted={adMuted} onToggleMute={toggleAdMuted} />
              : <PromoVideo key={`v-${currentKey}`} uri={videoUri} poster={imageUri} onSize={setMediaNatural} muted={adMuted} onToggleMute={toggleAdMuted} />
          ) : (
            <Image
              key={`i-${currentKey}`}
              source={{ uri: imageUri }}
              style={StyleSheet.absoluteFill}
              resizeMode={AD_FIT}
            />
          )}
        </TouchableOpacity>
      </View>

      {webVideoFit ? <View style={styles.topScrim} pointerEvents="none" /> : null}

      {/* Top Header: Progress row + AD pill + Skip timer */}
      <View style={[styles.topBar, { paddingTop: topPad }]} pointerEvents="box-none">
        <View style={styles.progressRow} pointerEvents="none">
          {list.map((a, i) => {
            const done = i < index || (i === index && remaining <= 0);
            const active = i === index;
            const fill = done ? 1 : active ? (AD_SECONDS - remaining) / AD_SECONDS : 0;
            return (
              <View key={`progress-${a?.id ?? 'ad'}-${i}`} style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${Math.round(fill * 100)}%` }]} />
              </View>
            );
          })}
        </View>

        <View style={styles.topRow} pointerEvents="box-none">
          <View style={styles.adPill} pointerEvents="none">
            <Text style={styles.adCaption}>AD</Text>
            <View style={styles.adDot} />
            <Text style={styles.adCaptionLight}>Sponsored</Text>
          </View>
          <TouchableOpacity
            style={[styles.skipBtn, !canSkip && styles.skipBtnDisabled]}
            onPress={handleSkip}
            disabled={!canSkip}
            activeOpacity={0.8}
            accessibilityLabel={canSkip ? 'Skip advertisement' : `Skip available in ${remaining} seconds`}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            {canSkip ? (
              <>
                <Text style={styles.skipBtnText}>Skip</Text>
                <Ionicons name="close" size={16} color="#fff" />
              </>
            ) : (
              <Text style={styles.skipBtnText}>Skip in {remaining}s</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );

  return (
    <Modal
      visible={visible && Boolean(current)}
      transparent={IS_WEB}
      animationType="fade"
      statusBarTranslucent
      presentationStyle={IS_WEB ? undefined : 'fullScreen'}
      onRequestClose={() => { if (canSkip) close(); }}
    >
      {IS_WEB ? (
        <View style={styles.webBackdrop}>
          <View style={StyleSheet.absoluteFill} pointerEvents="auto" />
          {stage}
        </View>
      ) : stage}
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0f172a', overflow: 'hidden' },
  webBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15,23,42,0.40)',
    ...(IS_WEB ? { backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)' } : null),
  },
  webCard: {
    backgroundColor: '#0f172a',
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    ...(IS_WEB ? { boxShadow: '0 24px 70px rgba(0,0,0,0.50)' } : null),
  },
  blurTint: { backgroundColor: 'rgba(15,23,42,0.45)' },
  noImageBg: { backgroundColor: '#1e293b' },
  mediaArea: { position: 'absolute', left: 0, right: 0 },
  topScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 84,
    backgroundColor: 'rgba(0,0,0,0.30)',
  },
  mediaAreaCenter: { alignItems: 'center', justifyContent: 'center' },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 14 },
  progressRow: { flexDirection: 'row', gap: 4 },
  progressTrack: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.35)',
    overflow: 'hidden',
  },
  progressFill: { height: 3, backgroundColor: '#ffffff' },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
  adPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 28,
    paddingHorizontal: 11,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  adCaption: { fontSize: 11, color: '#fbbf24', fontWeight: '900', letterSpacing: 1 },
  adCaptionLight: { fontSize: 11, color: 'rgba(255,255,255,0.9)', fontWeight: '600', letterSpacing: 0.3 },
  adDot: { width: 3, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.6)' },
  skipBtn: {
    minWidth: 34,
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  skipBtnDisabled: { backgroundColor: 'rgba(0,0,0,0.5)', opacity: 0.9 },
  skipBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  muteBtn: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
});
