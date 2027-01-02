// components/VideoAudioEditorModal.js
// Full-screen editor to add Music and/or Voice to a video.
//
//  - Original sound is ALWAYS muted.
//  - "Music" tab : bundled Music Library. Tap a song to select it and preview it.
//  - "Voice" tab : Record Voice button. Tap to start, tap again to stop.
//  - Output      : onDone({ musicId, musicUrl, musicTitle, music, musicVolume, voiceUri, voiceMime, muteOriginal })
//
// Layout:
//  - Web    : video centered in a phone-width column, full height top to bottom.
//  - Mobile : full-screen video. Controls are a bottom sheet touching the bottom edge.
//
// Web audio uses plain HTMLAudioElement (music + voice) and MediaRecorder (recording),
// native uses expo-audio.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal, View,  TouchableOpacity, FlatList, StyleSheet, StatusBar, Alert, Platform,
  useWindowDimensions, Animated,
} from 'react-native';
import { Text } from './LocalizedText';
import { VideoView, useVideoPlayer } from 'expo-video';
import {
  useAudioPlayer, useAudioRecorder, RecordingPresets,
  requestRecordingPermissionsAsync, setAudioModeAsync,
} from 'expo-audio';
import { Ionicons, Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MUSIC_LIBRARY, resolveSong } from '../constants/musicLibrary';
import { isIdbMediaUri, resolveIdbMediaUriToObjectUrl } from '../utils/webMediaStore';
import NewsFrameOverlay from './NewsFrameOverlay';
import { getFrameTemplate } from '../constants/frameTemplates';
import { downloadMedia } from '../utils/downloadMedia';

const IS_WEB = Platform.OS === 'web';
const VOLUMES = [0.3, 0.6, 1.0];
const clamp01 = (n) => Math.max(0, Math.min(1, Number(n) || 0));

export default function VideoAudioEditorModal({ visible, videoUri, initial, onClose, onDone, frameTemplate = '', title = '', description = '' }) {
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  // Web: centered phone-width column, full height (top to bottom). Mobile: full screen.
  const colW = IS_WEB ? Math.min(winW, 480) : winW;

  const [tab, setTab] = useState('music');                    // 'music' | 'voice'
  const [music, setMusic] = useState(initial?.music || null); // library item
  const [musicVolume, setMusicVolume] = useState(initial?.musicVolume ?? 0.6);
  const [voiceUri, setVoiceUri] = useState(initial?.voiceUri || null);
  const [voiceMime, setVoiceMime] = useState(initial?.voiceMime || null);
  const [muteOriginal, setMuteOriginal] = useState(initial?.muteOriginal ?? true); // mute_original: 1 = video ki original awaaz band
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  // Video stage (panel ke upar ka area) ka size — video + frame isi me device ke hisaab se fit hote hain
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [previewing, setPreviewing] = useState(false);
  const progressAnim = useRef(new Animated.Value(0)).current;   // 0..1 (no re-render while playing)
  const previewingRef = useRef(false);
  const selectedRef = useRef(initial?.music?.id || null);
  const resolvedCache = useRef({});                                // songId -> Promise<resolved song>

  // Web: video is stored in IndexedDB ("idb-media:") — the player needs a playable blob URL
  const [resolvedWebUri, setResolvedWebUri] = useState(null);
  useEffect(() => {
    let alive = true;
    let objectUrl = null;
    (async () => {
      if (!IS_WEB || !videoUri || !isIdbMediaUri(videoUri)) { setResolvedWebUri(null); return; }
      const next = await resolveIdbMediaUriToObjectUrl(videoUri);
      if (!alive) { if (next) { try { URL.revokeObjectURL(next); } catch {} } return; }
      objectUrl = next;
      setResolvedWebUri(next);
    })();
    return () => { alive = false; try { if (objectUrl) URL.revokeObjectURL(objectUrl); } catch {} };
  }, [videoUri]);
  const playUri = IS_WEB && isIdbMediaUri(videoUri) ? resolvedWebUri : videoUri;

  // Players
  const videoPlayer = useVideoPlayer(visible ? playUri : null, (p) => {
    p.loop = true;
    p.muted = Boolean(initial?.muteOriginal ?? true);
    try { p.playbackRate = 1; p.preservesPitch = true; } catch {}
    try { p.timeUpdateEventInterval = 0.25; } catch {}
  });
  const musicPlayer = useAudioPlayer(null);   // native only
  const voicePlayer = useAudioPlayer(null);   // native only
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY); // native only

  // Web-only helpers
  const webAudio = useRef({ music: null, voice: null });
  const webRec = useRef({ mr: null, stream: null, chunks: [], mime: '' });

  const playVideoFromStart = useCallback(async () => {
    try {
      videoPlayer.pause();
      videoPlayer.muted = Boolean(muteOriginal);
      videoPlayer.currentTime = 0;
      try { videoPlayer.playbackRate = 1; videoPlayer.preservesPitch = true; } catch {}
      await new Promise((r) => setTimeout(r, 60));
      videoPlayer.play();
      try { videoPlayer.playbackRate = 1; videoPlayer.preservesPitch = true; } catch {}
    } catch {}
  }, [videoPlayer, muteOriginal]);

  // One function to play an audio track (music / voice) on web or native
  const playAudio = useCallback((key, uri, volume = 1, loop = false) => {
    if (!uri) return;
    if (IS_WEB) {
      try {
        let a = webAudio.current[key];
        if (!a) { a = new window.Audio(); a.preload = 'auto'; webAudio.current[key] = a; }
        if (a.dataset.src !== uri) { a.src = uri; a.dataset.src = uri; }
        a.loop = loop;
        a.volume = clamp01(volume);
        a.playbackRate = 1;
        a.currentTime = 0;
        const p = a.play();
        if (p && p.catch) p.catch((e) => console.warn('web audio play failed', e));
      } catch (e) { console.warn('web audio failed', e); }
      return;
    }
    try {
      const player = key === 'music' ? musicPlayer : voicePlayer;
      player.replace({ uri });
      player.volume = clamp01(volume);
      player.loop = loop;
      player.seekTo(0);
      player.play();
    } catch (e) { console.warn('audio play failed', e); }
  }, [musicPlayer, voicePlayer]);

  const pauseAudio = useCallback(() => {
    if (IS_WEB) {
      ['music', 'voice'].forEach((k) => {
        try {
          const a = webAudio.current[k];
          if (a) {
            a.pause();
            a.currentTime = 0;
            a.playbackRate = 1;
          }
        } catch {}
      });
      return;
    }
    try { musicPlayer.pause(); musicPlayer.seekTo(0); } catch {}
    try { voicePlayer.pause(); voicePlayer.seekTo(0); } catch {}
  }, [musicPlayer, voicePlayer]);

  const stopAll = useCallback(() => {
    previewingRef.current = false;
    try {
      videoPlayer.pause();
      videoPlayer.currentTime = 0;
      try { videoPlayer.playbackRate = 1; videoPlayer.preservesPitch = true; } catch {}
    } catch {}
    pauseAudio();
    setPreviewing(false);
  }, [videoPlayer, pauseAudio]);

  // Reset every time the modal opens
  useEffect(() => {
    if (!visible) { stopAll(); return; }
    setTab('music');
    setMusic(initial?.music || null);
    setMusicVolume(initial?.musicVolume ?? 0.6);
    setVoiceUri(initial?.voiceUri || null);
    setVoiceMime(initial?.voiceMime || null);
    setMuteOriginal(initial?.muteOriginal ?? true);
    progressAnim.setValue(0);
    try { videoPlayer.muted = Boolean(initial?.muteOriginal ?? true); videoPlayer.currentTime = 0; } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => { previewingRef.current = previewing; }, [previewing]);
  useEffect(() => { selectedRef.current = music?.id || null; }, [music]);

  // Resolve all songs once in the background so taps respond instantly
  const getResolved = useCallback((song) => {
    if (!resolvedCache.current[song.id]) {
      resolvedCache.current[song.id] = resolveSong(song).catch((e) => { delete resolvedCache.current[song.id]; throw e; });
    }
    return resolvedCache.current[song.id];
  }, []);
  useEffect(() => {
    if (!visible) return;
    MUSIC_LIBRARY.forEach((sg) => { getResolved(sg).catch(() => {}); });
  }, [visible, getResolved]);

  const resumeAudio = useCallback(() => {
    if (IS_WEB) { ['music', 'voice'].forEach((k) => { try { webAudio.current[k]?.play?.()?.catch?.(() => {}); } catch {} }); return; }
    try { musicPlayer.play(); } catch {}
    try { voicePlayer.play(); } catch {}
  }, [musicPlayer, voicePlayer]);

  // Video finished -> loop smoothly or stop. Progress bar updates WITHOUT re-rendering the screen.
  // Video buffering -> pause audio, then resume + re-sync, so video and sound never drift apart.
  useEffect(() => {
    const subEnd = videoPlayer.addListener?.('playToEnd', () => {
      try {
        videoPlayer.currentTime = 0;
        videoPlayer.play();
      } catch {
        stopAll();
        progressAnim.setValue(0);
      }
    });
    const subTime = videoPlayer.addListener?.('timeUpdate', (e) => {
      const cur = Number(e?.currentTime ?? 0);
      const dur = Number(videoPlayer.duration || 0);
      if (dur > 0) progressAnim.setValue(Math.max(0, Math.min(1, cur / dur)));
      try {
        if (Math.abs((videoPlayer.playbackRate || 1) - 1) > 0.05) {
          videoPlayer.playbackRate = 1;
        }
      } catch {}
    });
    const subRate = videoPlayer.addListener?.('playbackRateChange', () => {
      try { if (Math.abs((videoPlayer.playbackRate || 1) - 1) > 0.05) videoPlayer.playbackRate = 1; } catch {}
    });
    const subStatus = videoPlayer.addListener?.('statusChange', (e) => {
      if (!previewingRef.current) return;
      if (e?.status === 'loading') pauseAudio();
      else if (e?.status === 'readyToPlay') resumeAudio();
    });
    return () => { subEnd?.remove?.(); subTime?.remove?.(); subRate?.remove?.(); subStatus?.remove?.(); };
  }, [videoPlayer, stopAll, pauseAudio, resumeAudio, progressAnim]);

  // Cleanup on unmount
  useEffect(() => () => {
    ['music', 'voice'].forEach((k) => {
      try { webAudio.current[k]?.pause(); webAudio.current[k] = null; } catch {}
    });
    try { webRec.current.stream?.getTracks?.().forEach((t) => t.stop()); } catch {}
  }, []);

  // Preview: video (muted) + music + voice together
  const startPreview = async () => {
    stopAll();
    await new Promise((r) => setTimeout(r, 80));
    if (!IS_WEB) { try { await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }); } catch {} }
    try {
      videoPlayer.muted = Boolean(muteOriginal);
      videoPlayer.currentTime = 0;
      try { videoPlayer.playbackRate = 1; videoPlayer.preservesPitch = true; } catch {}
      videoPlayer.play();
    } catch {}
    if (music?.url) playAudio('music', music.url, musicVolume, true);
    if (voiceUri) playAudio('voice', voiceUri, 1, false);
    previewingRef.current = true;
    setPreviewing(true);
  };

  const selectSong = async (song) => {
    if (recording) return;
    const same = selectedRef.current === song.id;
    stopAll();
    if (same) { selectedRef.current = null; setMusic(null); return; }
    selectedRef.current = song.id;
    setMusic(song);                                  // instant highlight (no waiting)
    let resolved;
    try { resolved = await getResolved(song); } catch (e) { console.warn('song resolve failed', e); return; }
    if (selectedRef.current !== song.id) return;     // user picked another song meanwhile
    setMusic(resolved);

    // Give ExoPlayer / browser video 80ms while paused to reset decode clock to 0 cleanly
    try {
      videoPlayer.currentTime = 0;
      try { videoPlayer.playbackRate = 1; videoPlayer.preservesPitch = true; } catch {}
    } catch {}
    await new Promise((r) => setTimeout(r, 80));
    if (selectedRef.current !== song.id) return;

    if (!IS_WEB) { try { await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }); } catch {} }

    try {
      videoPlayer.muted = Boolean(muteOriginal);
      videoPlayer.currentTime = 0;
      try { videoPlayer.playbackRate = 1; videoPlayer.preservesPitch = true; } catch {}
      videoPlayer.play();
      try { videoPlayer.playbackRate = 1; videoPlayer.preservesPitch = true; } catch {}
    } catch {}

    playAudio('music', resolved.url, musicVolume, true);
    previewingRef.current = true;
    setPreviewing(true);
  };

  const changeVolume = (v) => {
    setMusicVolume(v);
    if (IS_WEB) { try { if (webAudio.current.music) webAudio.current.music.volume = clamp01(v); } catch {} }
    else { try { musicPlayer.volume = v; } catch {} }
  };

  // Voice recording
  const startWebRecording = async () => {
    if (!navigator?.mediaDevices?.getUserMedia || typeof window.MediaRecorder === 'undefined') {
      Alert.alert('Recording', 'This browser does not support voice recording. Please use Chrome, Edge or Safari.');
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
      const mime = candidates.find((m) => window.MediaRecorder.isTypeSupported?.(m)) || '';
      const mr = mime ? new window.MediaRecorder(stream, { mimeType: mime }) : new window.MediaRecorder(stream);
      webRec.current = { mr, stream, chunks: [], mime: mr.mimeType || mime || 'audio/webm' };
      mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) webRec.current.chunks.push(e.data); };
      mr.start(250);
      return true;
    } catch (e) {
      console.warn('web record start failed', e);
      Alert.alert('Permission', 'Microphone permission is required. Please allow it in your browser and try again.');
      return false;
    }
  };

  const stopWebRecording = () => new Promise((resolve) => {
    const { mr, stream } = webRec.current;
    if (!mr) { resolve(null); return; }
    mr.onstop = () => {
      try { stream?.getTracks?.().forEach((t) => t.stop()); } catch {}
      const mime = webRec.current.mime || 'audio/webm';
      const blob = new Blob(webRec.current.chunks, { type: mime });
      webRec.current = { mr: null, stream: null, chunks: [], mime: '' };
      if (!blob.size) { resolve(null); return; }
      resolve({ uri: URL.createObjectURL(blob), mime });
    };
    try { mr.stop(); } catch { resolve(null); }
  });

  const toggleRecord = async () => {
    if (recording) {
      try {
        if (IS_WEB) {
          const res = await stopWebRecording();
          stopAll();
          setRecording(false);
          if (res?.uri) { setVoiceUri(res.uri); setVoiceMime(res.mime); }
          else Alert.alert('Recording', 'No audio was captured. Please try again.');
        } else {
          await recorder.stop();
          const uri = recorder.uri;
          stopAll();
          setRecording(false);
          if (uri) { setVoiceUri(uri); setVoiceMime('audio/mp4'); }
          try { await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }); } catch {}
        }
      } catch (e) {
        console.warn('stop record failed', e);
        setRecording(false);
      }
      return;
    }

    try {
      stopAll();
      if (IS_WEB) {
        const ok = await startWebRecording();
        if (!ok) return;
      } else {
        const perm = await requestRecordingPermissionsAsync();
        if (!perm?.granted) { Alert.alert('Permission', 'Microphone permission is required.'); return; }
        try { await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true }); } catch {}
        await recorder.prepareToRecordAsync();
        recorder.record();
      }
      setRecording(true);
      // The user speaks while watching the muted video (music plays softly if selected)
      playVideoFromStart();
      if (music?.url) playAudio('music', music.url, Math.min(musicVolume, 0.3), true);
    } catch (e) {
      console.warn('start record failed', e);
      Alert.alert('Recording', 'Could not start recording. Please try again.');
    }
  };

  const removeVoice = () => { stopAll(); setVoiceUri(null); setVoiceMime(null); };

  const finish = async () => {
    stopAll();
    let m = music;
    if (m && !m.url) { try { m = await getResolved(m); } catch { m = null; } }
    onDone?.({
      musicId: m?.id || null,
      musicUrl: m?.url || null,
      musicTitle: m?.title || null,
      music: m,
      musicVolume,
      voiceUri: voiceUri || null,
      voiceMime: voiceUri ? (voiceMime || null) : null,
      muteOriginal,
    });
  };

  const handleSave = async () => {
    if (!videoUri || saving || recording) return;
    setSaving(true);
    try {
      let m = music;
      if (m && !m.url) { try { m = await getResolved(m); } catch { m = null; } }
      const frameOpts = {
        templateId: frameTemplate || 'glossy2',
        title: title || 'RTI NEWS',
        description: description || '',
      };

      const res = await downloadMedia(videoUri, {
        type: 'video',
        musicUrl: m?.url || m?.file || '',
        musicVolume: clamp01(musicVolume),
        muteOriginal: Boolean(muteOriginal),
        voiceUri: voiceUri || null,
        frame: frameOpts,
      });

      if (res?.ok) {
        Alert.alert('Success', res.message || (Platform.OS === 'web' ? 'Video downloaded successfully!' : 'Video saved to Gallery!'));
      } else {
        Alert.alert('Error', res?.message || 'Could not save video.');
      }
    } catch (err) {
      Alert.alert('Error', err?.message || 'Failed to save video.');
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (recording) {
      if (IS_WEB) { try { webRec.current.mr?.stop(); webRec.current.stream?.getTracks?.().forEach((t) => t.stop()); } catch {} }
      else { try { recorder.stop(); } catch {} }
      setRecording(false);
    }
    stopAll();
    onClose?.();
  };

  const renderSong = ({ item }) => {
    const on = music?.id === item.id;
    return (
      <TouchableOpacity style={[s.song, on && s.songOn]} onPress={() => selectSong(item)} activeOpacity={0.85}>
        <View style={[s.cover, on && s.coverOn]}>
          <Ionicons name="musical-notes" size={20} color="#fff" />
        </View>
        <View style={s.songInfo}>
          <Text style={s.songTitle} numberOfLines={1}>{item.title}</Text>
          <Text style={s.songArtist} numberOfLines={1}>{item.artist}{item.code ? `  •  #${item.code}` : ''}</Text>
        </View>
        <Ionicons
          name={on ? 'checkmark-circle' : 'play-circle-outline'}
          size={28}
          color={on ? '#22c55e' : '#e5e7eb'}
        />
      </TouchableOpacity>
    );
  };

  const listMaxH = Math.max(150, Math.min(250, Math.round(winH * 0.26)));
  const frameTpl = frameTemplate ? getFrameTemplate(frameTemplate) : null;
  // Frame ho to video 16:9 box (feed jaisa) me, warna poore stage me; dono me video 'contain' = kabhi crop nahi
  const boxW = frameTpl ? Math.min(stage.w, Math.round(stage.h * 16 / 9)) : stage.w;
  const boxH = frameTpl ? Math.round(boxW * 9 / 16) : stage.h;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} statusBarTranslucent>
      <StatusBar barStyle="light-content" backgroundColor="#000" />
      <View style={s.root}>
        <View style={[s.column, { width: colW }]}>
          {/* VIDEO STAGE: panel ke upar ka poora area. Video + frame device ki size ke hisaab se auto fit */}
          <View
            style={s.stage}
            onLayout={(e) => {
              const w = Math.round(e.nativeEvent.layout.width);
              const h = Math.round(e.nativeEvent.layout.height);
              if (w && h && (w !== stage.w || h !== stage.h)) setStage({ w, h });
            }}
          >
            {stage.w > 0 ? (
              <View style={{ position: 'relative', width: boxW, height: boxH, backgroundColor: '#000', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
                {playUri ? (
                  <VideoView
                    player={videoPlayer}
                    style={[StyleSheet.absoluteFill, { width: boxW, height: boxH }, IS_WEB ? { objectFit: 'contain' } : null]}
                    contentFit="contain"
                    nativeControls={false}
                  />
                ) : null}
                {frameTpl ? (
                  <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                    <NewsFrameOverlay
                      width={boxW}
                      height={boxH}
                      title={title}
                      description={description}
                      templateId={frameTpl.id}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
            <View style={s.dim} pointerEvents="none" />

            {!recording ? (
              <TouchableOpacity
                style={s.centerPlay}
                onPress={() => (previewing ? stopAll() : startPreview())}
                activeOpacity={0.8}
              >
                <Ionicons name={previewing ? 'pause' : 'play'} size={32} color="#fff" style={!previewing && { marginLeft: 3 }} />
              </TouchableOpacity>
            ) : (
              <View style={[s.recPill, { top: insets.top + 60 }]} pointerEvents="none">
                <View style={s.recDot} />
                <Text style={s.recPillText}>Recording</Text>
              </View>
            )}
          </View>

          {/* TOP BAR */}
          <View style={[s.top, { paddingTop: insets.top + 8 }]}>
            <TouchableOpacity onPress={close} style={s.topBtn}>
              <Ionicons name="close" size={26} color="#fff" />
            </TouchableOpacity>
            <View style={s.badge}>
              <Feather name={muteOriginal ? 'volume-x' : 'volume-2'} size={13} color="#fff" />
              <Text style={s.badgeText}>{muteOriginal ? 'Original sound muted' : 'Original sound on'}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TouchableOpacity onPress={handleSave} style={[s.saveBtn, (recording || saving) && { opacity: 0.5 }]} disabled={recording || saving}>
                {saving ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <>
                    <Feather name="download" size={14} color="#fff" />
                    <Text style={s.saveBtnText}>Save</Text>
                  </>
                )}
              </TouchableOpacity>
              <TouchableOpacity onPress={finish} style={[s.doneBtn, recording && { opacity: 0.4 }]} disabled={recording}>
                <Text style={s.doneText}>Done</Text>
              </TouchableOpacity>
            </View>
          </View>
          <View style={[s.progressTrack, { top: insets.top + 52 }]} pointerEvents="none">
            <Animated.View style={[s.progressFill, { width: progressAnim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
          </View>

          {/* BOTTOM SHEET: touches the bottom edge */}
          <View style={[s.panel, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]}>
            <View style={s.tabs}>
              <TouchableOpacity onPress={() => setTab('music')} style={[s.tab, tab === 'music' && s.tabOn]}>
                <Ionicons name="musical-notes" size={15} color={tab === 'music' ? '#fff' : '#e5e7eb'} />
                <Text style={[s.tabText, tab === 'music' && s.tabTextOn]}>Music{music ? ' ✓' : ''}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setTab('voice')} style={[s.tab, tab === 'voice' && s.tabOn]}>
                <Ionicons name="mic" size={15} color={tab === 'voice' ? '#fff' : '#e5e7eb'} />
                <Text style={[s.tabText, tab === 'voice' && s.tabTextOn]}>Voice{voiceUri ? ' ✓' : ''}</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity onPress={() => setMuteOriginal((v) => !v)} activeOpacity={0.8} style={s.muteRow}>
              <Ionicons name={muteOriginal ? 'checkbox' : 'square-outline'} size={20} color={muteOriginal ? '#22c55e' : '#fff'} />
              <Text style={s.muteText}>Mute original video audio</Text>
            </TouchableOpacity>

            {tab === 'music' ? (
              <>
                <FlatList
                  data={MUSIC_LIBRARY}
                  keyExtractor={(i) => i.id}
                  renderItem={renderSong}
                  style={{ maxHeight: listMaxH, flexGrow: 0 }}
                  showsVerticalScrollIndicator={false}
                />
                <View style={s.volRow}>
                  <Text style={s.volLabel}>Music volume</Text>
                  {VOLUMES.map((v) => (
                    <TouchableOpacity key={v} onPress={() => changeVolume(v)} style={[s.volChip, musicVolume === v && s.volChipOn]}>
                      <Text style={[s.volText, musicVolume === v && { color: '#fff' }]}>{Math.round(v * 100)}%</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            ) : (
              <View style={s.voiceBox}>
                <TouchableOpacity onPress={toggleRecord} activeOpacity={0.85} style={[s.recBtn, recording && s.recBtnOn]}>
                  <Ionicons name={recording ? 'stop' : 'mic'} size={22} color="#fff" />
                  <Text style={s.recText}>{recording ? 'Stop Recording' : 'Record Voice'}</Text>
                </TouchableOpacity>
                <Text style={s.voiceHint}>
                  {recording
                    ? 'Recording… speak while watching the video.'
                    : voiceUri
                      ? 'Voice added. Tap ▶ on the video to preview video + voice.'
                      : 'Tap the button and record your voice. Only your voice will be in the final video.'}
                </Text>
                {voiceUri && !recording ? (
                  <TouchableOpacity onPress={removeVoice} style={s.removeVoice}>
                    <Feather name="trash-2" size={14} color="#fca5a5" />
                    <Text style={s.removeVoiceText}>Remove voice</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', alignItems: 'center' },
  column: { flex: 1, backgroundColor: '#000', overflow: 'hidden' },

  // video stage
  stage: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  dim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.12)' },
  centerPlay: {
    position: 'absolute', alignSelf: 'center', top: '50%', marginTop: -32, width: 64, height: 64, borderRadius: 32,
    backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)',
  },
  recPill: {
    position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(127,29,29,0.9)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14,
  },
  recDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#ef4444' },
  recPillText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  progressTrack: { position: 'absolute', left: 0, right: 0, height: 3, backgroundColor: 'rgba(255,255,255,0.2)' },
  progressFill: { height: 3, backgroundColor: '#ea580c' },

  // top bar
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingBottom: 6 },
  topBtn: { padding: 6 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  saveBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#059669', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18 },
  saveBtnText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  doneBtn: { backgroundColor: '#ea580c', paddingHorizontal: 20, paddingVertical: 8, borderRadius: 18 },
  doneText: { color: '#fff', fontWeight: '800', fontSize: 14 },

  // panel
  panel: { backgroundColor: 'rgba(17,24,39,0.98)', paddingTop: 12, paddingHorizontal: 12, borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  tabs: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.1)' },
  tabOn: { backgroundColor: '#ea580c' },
  tabText: { color: '#e5e7eb', fontWeight: '700', fontSize: 13 },
  tabTextOn: { color: '#fff' },

  // songs
  song: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderRadius: 12 },
  songOn: { backgroundColor: 'rgba(34,197,94,0.16)' },
  cover: { width: 46, height: 46, borderRadius: 10, backgroundColor: '#374151', alignItems: 'center', justifyContent: 'center' },
  coverOn: { backgroundColor: '#16a34a' },
  songInfo: { flex: 1, minWidth: 0 },
  songTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  songArtist: { color: '#9ca3af', fontSize: 12, marginTop: 1 },

  // volume
  muteRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 8 },
  muteText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  volRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 12 },
  volLabel: { color: '#d1d5db', fontSize: 12, flex: 1 },
  volChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.1)' },
  volChipOn: { backgroundColor: '#ea580c' },
  volText: { color: '#d1d5db', fontSize: 12, fontWeight: '700' },

  // voice
  voiceBox: { alignItems: 'center', paddingVertical: 18, gap: 14 },
  recBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#dc2626', paddingHorizontal: 28, paddingVertical: 14, borderRadius: 30 },
  recBtnOn: { backgroundColor: '#7f1d1d', borderWidth: 2, borderColor: '#ef4444' },
  recText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  voiceHint: { color: '#d1d5db', fontSize: 12, textAlign: 'center', paddingHorizontal: 16, lineHeight: 18 },
  removeVoice: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  removeVoiceText: { color: '#fca5a5', fontSize: 12, fontWeight: '700' },
});