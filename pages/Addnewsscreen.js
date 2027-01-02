import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  ImageBackground,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,


  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Text, TextInput } from '../components/LocalizedText';
import KeyboardAwareScroll from '../components/KeyboardAwareScroll';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { CommonActions } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { loadPostFormDraft, savePostFormDraft } from '../utils/postFormDraft';
import { AuthAPI } from '../auth/ClientAPI/AuthApi';
import { MODULE_HEADER_HEIGHT_WEB } from '../constants/subscriptionThemes';
import ModuleWebHeader from '../components/Modulewebheader';
import FrameTemplatePicker from '../components/FrameTemplatePicker';
import { DEFAULT_FRAME_ID } from '../constants/frameTemplates';
import { Feather, Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
let RichEditor = null;
let RichToolbar = null;
let actions = null;
if (Platform.OS !== 'web') {
  // ✅ FIX: 'react-native-pell-rich-editor' web pe WebView use karta hai jo
  // support nahi karta — static import hone ki wajah se ye page load hote hi
  // crash/hang kar deta tha. Ab sirf native (Android/iOS) pe hi load hoga.
  const richEditorLib = require('react-native-pell-rich-editor');
  RichEditor = richEditorLib.RichEditor;
  RichToolbar = richEditorLib.RichToolbar;
  actions = richEditorLib.actions;
}
import VideoPreview from '../components/VideoPreview';
import NewsFrameOverlay from '../components/NewsFrameOverlay';
import { MediaLogo } from '../components/MediaBrandOverlay';
import NewsCameraModal from '../components/NewsCameraModal';
import { downloadMedia } from '../utils/downloadMedia';
import { compressImage } from '../utils/mediaCompressor';
import VideoAudioEditorModal from '../components/VideoAudioEditorModal';
import VideoCompressionOverlay from '../components/VideoCompressionOverlay';
import useVideoCompression from '../components/useVideoCompression';
import NewsLimitModal from '../components/NewsLimitModal';
import WebRichEditor from '../components/WebRichEditor';
import { useToast, useBusy } from '../components/ui/ToastProvider';
import { UserStore } from '../store/UserStore';
import { storeWebUriToIdbMedia } from '../utils/webMediaStore';
import { useLanguage, useAutoT } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { useFonts, Roboto_400Regular, Roboto_500Medium, Roboto_700Bold, Roboto_900Black } from '@expo-google-fonts/roboto';


// ✅ FIX: sirf real server URL (http/https) ko hi "valid" maano.
// blob:, file://, content://, data: jaise local-only URIs kisi doosre
// device/browser par kaam nahi karte — isliye unhe news record me save
// nahi karna chahiye, warna sirf poster ko hi image dikhti hai, baaki
// sabko broken/blank image dikhta hai.
const isRemoteImageUrl = (uri) =>
  typeof uri === 'string' && /^https?:\/\//i.test(uri.trim());

const INDIA_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
  'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka',
  'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli',
  'Daman and Diu', 'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry',
];

const REPORT_TYPES = [
  // Home header categories. "All" is only a feed filter, never a post type.
  'Latest News',
  'India',
  'Politics',
  'Business',
  'Sports',
  'Technology',
  'Entertainment',
  'Health',
  'Education',
  'Breaking News',
  'Investigation',
  'Opinion',
  'Feature',
  'Local News',
  'National',
  'International',
];

const ROLE_TYPES = [
  
  'Chief Editor',
  'Executive Editor',
  'Deputy Editor (National)',
  'Public Relations Officer',
  'National Bureau Chief',
  'Pratinidhi',
];
const MEDIA_TYPES = ['None', 'Image', 'Video', 'File'];
const NEWS_DRAFT_PREFIX = 'rti-news-draft:';

const UPLOADS_ROOT = FileSystem.documentDirectory
  ? `${FileSystem.documentDirectory}uploads`
  : null;

function shouldPersistLocalUri(uri) {
  if (!uri || typeof uri !== 'string') return false;
  return /^(file:|content:|ph:|asset:)/i.test(uri);
}

function getFileExtensionFromUri(uri, fallbackExt = '') {
  const safeFallback = String(fallbackExt || '').replace(/^\./, '');
  if (!uri || typeof uri !== 'string') return safeFallback;
  const cleaned = uri.split('?')[0].split('#')[0];
  const match = cleaned.match(/\.([a-z0-9]{2,6})$/i);
  return match ? match[1].toLowerCase() : safeFallback;
}

async function persistToUploadsDir({ uri, subdir, fallbackExt }) {
  if (!UPLOADS_ROOT || Platform.OS === 'web') return uri;
  if (!shouldPersistLocalUri(uri)) return uri;

  try {
    const targetDir = `${UPLOADS_ROOT}/${subdir}`;
    await FileSystem.makeDirectoryAsync(targetDir, { intermediates: true });
    const ext = getFileExtensionFromUri(uri, fallbackExt) || 'bin';
    const dest = `${targetDir}/${Date.now()}-${Math.floor(Math.random() * 1e9)}.${ext}`;
    await FileSystem.copyAsync({ from: uri, to: dest });
    return dest;
  } catch {
    try { console.warn('persistToUploadsDir failed', { uri, subdir }); } catch {}
    return uri;
  }
}

// ── Design tokens — matched to the Advertise (Ads) screen ──────────────────────
const C = {
  primary:      '#ea580c',
  primaryDark:  '#C8700F',
  gradientRed:  ['#450A0A', '#B91C1C', '#7F1D1D'],
  fieldBorder:  '#D1D5DB',
  uploadBg:     '#FDF1F1',
  dashedBorder: '#DDDDDD',
  neutral400:   '#A3A3A3',
  textMain:     '#353535',
  textBody:     '#111111',
  textSub:      '#6B6B6B',
  textMuted:    '#8F8F8F',
  headerBorder: '#E6E6E6',
  border:       '#E5E5E5',
  white:        '#ffffff',
  bg:           '#F7F7F7',
  danger:       '#EF4444',
  green:        '#16a34a',
  greenLight:   '#f0fdf4',
  greenBorder:  '#bbf7d0',
};

const FONT = {
  regular: 'Roboto_400Regular',
  medium:  'Roboto_500Medium',
  bold:    'Roboto_700Bold',
  black:   'Roboto_900Black',
};

// ── Section label — "1. Title *" style used throughout the Ads screen ─────────
function SectionLabel({ number, title, hint, optional }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  return (
    <View style={st.wrap}>
      <Text style={[st.title, nativeDark && { color: theme.text }]}>
        {number ? `${number}. ` : ''}<Text>{title}</Text>
        {optional ? (
          <Text style={st.optional}> (optional)</Text>
        ) : (
          <Text style={st.req}> *</Text>
        )}
      </Text>
      {hint ? <Text style={[st.hint, nativeDark && { color: theme.textSecondary }]}>{hint}</Text> : null}
    </View>
  );
}

const st = StyleSheet.create({
  wrap:     { flexDirection: 'column', marginBottom: 12 },
  title:    { fontSize: 15, fontFamily: FONT.bold, color: C.textBody },
  req:      { color: C.danger },
  optional: { color: C.neutral400, fontFamily: FONT.medium, fontSize: 13 },
  hint:     { fontSize: 12, fontFamily: FONT.medium, color: C.textSub, marginTop: 2 },
});

function InfoHint({ text }) {
  return (
    <View style={ih.row}>
      <Ionicons name="information-circle-outline" size={14} color={C.textMuted} />
      <Text style={ih.text}>{text}</Text>
    </View>
  );
}
const ih = StyleSheet.create({
  row:  { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  text: { fontSize: 10, fontFamily: FONT.medium, color: C.textMuted },
});

// ── Shared list-picker modal (State / Report Type / Role Type) ─────────────────
// Same chrome as the Ads screen's modals: bottom sheet on mobile, centered box on web.
function ListPickerModal({ visible, title, options, selected, onSelect, onClose, searchable }) {
  const [search, setSearch] = useState('');
  const isWeb = Platform.OS === 'web';
  const { isDark, theme } = useTheme();
  const nativeDark = !isWeb && isDark;
  const darkSheet = nativeDark ? { backgroundColor: theme.card, borderColor: theme.cardBorder } : null;
  const darkText = nativeDark ? { color: theme.text } : null;
  const filtered = searchable
    ? options.filter((opt) => opt.toLowerCase().includes(search.toLowerCase()))
    : options;

  const body = (
    <>
      {searchable ? (
        <View style={[ms.searchWrap, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
          <Feather name="search" size={15} color={nativeDark ? theme.textSecondary : C.textSub} />
          <TextInput
          style={[ms.searchInput, darkText, nativeDark && { backgroundColor: theme.inputBg }]}
            placeholder="Search..."
            placeholderTextColor={C.neutral400}
            value={search}
            onChangeText={setSearch}
          />
        </View>
      ) : null}
      <ScrollView showsVerticalScrollIndicator={false} style={[ms.list, nativeDark && { backgroundColor: theme.card }]}>
        {filtered.map((opt) => (
          <TouchableOpacity
            key={opt}
            style={[ms.item, nativeDark && { borderBottomColor: theme.cardBorder }, selected === opt && (nativeDark ? { backgroundColor: theme.inputBg } : ms.itemActive)]}
            onPress={() => { onSelect(opt); onClose(); }}
          >
            <Text style={[ms.itemText, darkText, selected === opt && ms.itemTextActive]}>{opt}</Text>
            {selected === opt ? <Ionicons name="checkmark" size={16} color={C.primary} /> : null}
          </TouchableOpacity>
        ))}
      </ScrollView>
    </>
  );

  if (isWeb) {
    return (
      <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
        <View style={ms.webOverlay}>
          <TouchableOpacity style={ms.webBackdrop} activeOpacity={1} onPress={onClose} />
          <View style={ms.webBox}>
            <View style={ms.webHeader}>
              <TouchableOpacity onPress={onClose} style={ms.webCloseBtn}>
                <Ionicons name="arrow-back" size={18} color={C.textBody} />
              </TouchableOpacity>
              <Text style={ms.webHeaderTitle}>{title}</Text>
              <View style={{ width: 34 }} />
            </View>
            {body}
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={ms.overlay}>
        <View style={[ms.sheet, darkSheet]}>
          <View style={ms.handle} />
          <View style={[ms.header, nativeDark && { borderBottomColor: theme.cardBorder }]}>
            <TouchableOpacity onPress={onClose} style={[ms.backBtn, nativeDark && { backgroundColor: theme.inputBg }]}>
              <Ionicons name="arrow-back" size={20} color={nativeDark ? theme.text : C.textBody} />
            </TouchableOpacity>
            <Text style={[ms.headerTitle, darkText]}>{title}</Text>
          </View>
          {body}
        </View>
      </View>
    </Modal>
  );
}

const ms = StyleSheet.create({
  // mobile bottom sheet
  overlay:      { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet:        { backgroundColor: C.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '80%', paddingBottom: 20 },
  handle:       { width: 44, height: 4, backgroundColor: C.border, borderRadius: 99, alignSelf: 'center', marginTop: 12, marginBottom: 4 },
  header:       { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.headerBorder },
  backBtn:      { padding: 6, borderRadius: 8, backgroundColor: C.uploadBg },
  headerTitle:  { fontSize: 15, fontFamily: FONT.bold, color: C.textMain },
  // web centered box
  webOverlay:   { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  webBackdrop:  { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  webBox:       { width: '100%', maxWidth: 460, maxHeight: '80vh', backgroundColor: C.white, borderRadius: 16, overflow: 'hidden' },
  webHeader:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.headerBorder },
  webCloseBtn:  { width: 34, height: 34, borderRadius: 8, backgroundColor: C.uploadBg, alignItems: 'center', justifyContent: 'center' },
  webHeaderTitle: { fontSize: 15, fontFamily: FONT.bold, color: C.textBody },
  // shared list
  searchWrap:   { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 12, marginBottom: 4, borderWidth: 1, borderColor: C.dashedBorder, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.white },
  searchInput:  { flex: 1, fontSize: 13, fontFamily: FONT.regular, color: C.textBody, padding: 0 },
  list:         { paddingHorizontal: 8, marginTop: 4 },
  item:         { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, paddingHorizontal: 12, borderRadius: 8 },
  itemActive:   { backgroundColor: C.uploadBg },
  itemText:     { fontSize: 13, fontFamily: FONT.medium, color: C.textBody },
  itemTextActive: { color: C.primary, fontFamily: FONT.bold },
});

// ── Camera + Gallery source buttons (reference screenshot jaisa) ───────────────
function MediaSourceButtons({ onCamera, onGallery, galleryIcon = 'image', galleryLabel = 'Gallery', cameraLabel = 'Camera' }) {
  return (
    <View style={sb.row}>
      <TouchableOpacity style={sb.btn} onPress={onCamera} activeOpacity={0.8}>
        <Feather name="camera" size={26} color={C.textSub} />
        <Text style={sb.text}>{cameraLabel}</Text>
      </TouchableOpacity>
      <TouchableOpacity style={sb.btn} onPress={onGallery} activeOpacity={0.8}>
        <Feather name={galleryIcon} size={26} color={C.textSub} />
        <Text style={sb.text}>{galleryLabel}</Text>
      </TouchableOpacity>
    </View>
  );
}
const sb = StyleSheet.create({
  row:  { flexDirection: 'row', gap: 12 },
  btn:  { width: 92, height: 92, borderRadius: 14, borderWidth: 1, borderColor: C.border, backgroundColor: C.white, alignItems: 'center', justifyContent: 'center', gap: 8 },
  text: { fontSize: 12, fontFamily: FONT.medium, color: C.textBody },
});

// ✅ EDIT MODE helpers: server se aaye HTML/entities ko saaf text banao, aur existing media nikalo.
const cleanExistingText = (value) => String(value || '')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(div|p|li)>\s*<(div|p|li)[^>]*>/gi, '\n')
  .replace(/<[^>]*>/g, '')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;/gi, "'")
  .replace(/&amp;/gi, '&')
  .trim();
const getExistingImages = (item) => (
  Array.isArray(item?.images) ? item.images.filter(Boolean) : (item?.image ? [item.image] : [])
);
const getExistingVideo = (item) => (
  item?.video ? (typeof item.video === 'string' ? item.video : (item.video.uri || null)) : null
);
const getExistingMediaType = (item) => {
  if (!item) return 'None';
  if (getExistingImages(item).length) return 'Image';
  if (getExistingVideo(item)) return 'Video';
  if (item.file) return 'File';
  return Number(item.type) === 2 ? 'Video' : 'None';
};

const MAX_VIDEO_MB = 10;
const MAX_VIDEO_BYTES = MAX_VIDEO_MB * 1024 * 1024;
const VIDEO_TOO_LARGE_MSG = `Video size is too large. Please post a video of ${MAX_VIDEO_MB}MB or less.`;

export default function AddNewsScreen({ navigation, route }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const darkEditorStyle = nativeDark ? {
    ...s.richEditorInner,
    backgroundColor: theme.inputBg,
    color: theme.text,
    contentCSSText: 'font-size: 13px; font-family: sans-serif; padding: 10px; color: #f8fafc; caret-color: #f8fafc;',
  } : s.richEditorInner;
  const [fontsLoaded] = useFonts({
    Roboto_400Regular, Roboto_500Medium, Roboto_700Bold, Roboto_900Black,
  });

  // ✅ EDIT MODE: jab NewsFeedScreen se "Edit" pe click hota hai, ye screen
  // usi item ke saath khulti hai (navigation.navigate('Add News', { editItem }))
  const editItem = route?.params?.editItem || null;
  const isEditMode = Boolean(editItem);
  const { language } = useLanguage();
  const tr = useAutoT();
  const { showToast } = useToast();
  const { width: windowWidth } = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
  const isMobileWeb = isWeb && windowWidth <= 760;
   const isWebCompact = isWeb && windowWidth <= 640;
  const insets = useSafeAreaInsets();

  const decodeHtmlEntities = (value) => String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

  const htmlToPlain = (html) => String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/div>\s*<div>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();

  const escapeHtml = (text) => String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const plainToHtml = (text) => `<div>${escapeHtml(text).replace(/\n/g, '<br/>')}</div>`;

  const [saving, setSaving] = useState(false);
  useBusy(saving);
  // POST /news => 403 NEWS_LIMIT_REACHED par popup. Edit mode mein ye kabhi nahi dikhta.
  const [limitModal, setLimitModal] = useState({ visible: false, message: '' });
  // Free user ke liye "X free posts left" (backend `free_posts_remaining`). null => hide.
  const [freePostsLeft, setFreePostsLeft] = useState(null);
  const [userName, setUserName] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSubscribedUser, setIsSubscribedUser] = useState(false);
  const [locationState, setLocationState] = useState('');
  const [locationDistrict, setLocationDistrict] = useState('');
  const [locationTaluka, setLocationTaluka] = useState('');

  const [title, setTitle] = useState(() => cleanExistingText(editItem?.title));
  const [subtitle, setSubtitle] = useState(() => cleanExistingText(editItem?.subtitle || editItem?.sub_tittle));
  const [descriptionText, setDescriptionText] = useState(() => cleanExistingText(editItem?.description || editItem?.full_description || editItem?.fullDescription));
  const [reportType, setReportType] = useState(editItem?.report_type || editItem?.category || editItem?.reportType || '');
  const [roleType, setRoleType] = useState(editItem?.role_type || editItem?.roleType || '');
  const [titleExpanded, setTitleExpanded] = useState(false);
  const [subtitleExpanded, setSubtitleExpanded] = useState(false);
  const [postType, setPostType] = useState(Number(editItem?.type) === 2 ? 2 : 1); // 1 = News, 2 = Feed (Reel)
  const [mediaType, setMediaType] = useState(() => getExistingMediaType(editItem));
  const [images, setImages] = useState(() => getExistingImages(editItem));
  // Breaking-news template: default 'glossy2' news posts ke liye taaki video me frame hamesha sath rahe
  const [frameTemplate, setFrameTemplate] = useState(editItem ? (editItem.useFrame ? (editItem.frameTemplate || DEFAULT_FRAME_ID) : '') : DEFAULT_FRAME_ID);
  const useFrame = Boolean(frameTemplate);
  const [video, setVideo] = useState(() => getExistingVideo(editItem));
  const [videoThumb, setVideoThumb] = useState(null);
  const [attachment, setAttachment] = useState(() => (editItem?.file ? { uri: typeof editItem.file === 'string' ? editItem.file : (editItem.file.uri || ''), name: editItem.file_name || editItem.file?.name || 'attachment' } : null));
  const [selectedState, setSelectedState] = useState(editItem?.state || '');
  const [statePickerVisible, setStatePickerVisible] = useState(false);
  const [reportPickerVisible, setReportPickerVisible] = useState(false);
  const [rolePickerVisible, setRolePickerVisible] = useState(false);
  const [savedDraft, setSavedDraft] = useState(null);
  const [cameraVisible, setCameraVisible] = useState(false);
  const [cameraMode, setCameraMode] = useState('photo');
  const [audioEditorVisible, setAudioEditorVisible] = useState(false);
  const [audioMix, setAudioMix] = useState(null); // { music, musicId, musicUrl, musicVolume, voiceUri, muteOriginal }
  const [downloadingVideo, setDownloadingVideo] = useState(false);
  const { compress: compressSelectedVideo, overlayProps: videoCompressionOverlayProps } = useVideoCompression();
  const [videoBoxW, setVideoBoxW] = useState(0);

  const handleDownloadVideo = async () => {
    if (!video || downloadingVideo) return;
    setDownloadingVideo(true);
    showToast('Preparing video with frame & audio…', 'info');
    try {
      const plainTitle = htmlToPlain(titleHtmlRef.current || title) || 'RTI NEWS';
      const plainDesc = htmlToPlain(descriptionHtmlRef.current || descriptionText) || '';
      const frameOpts = {
        templateId: frameTemplate || DEFAULT_FRAME_ID,
        title: plainTitle,
        description: plainDesc,
      };

      const res = await downloadMedia(video, {
        type: 'video',
        musicUrl: audioMix?.musicUrl || audioMix?.music?.file || '',
        musicVolume: audioMix?.musicVolume ?? 0.6,
        muteOriginal: Boolean(audioMix?.muteOriginal),
        voiceUri: audioMix?.voiceUri || null,
        frame: frameOpts,
      });

      if (res?.ok) {
        showToast(res.message || (Platform.OS === 'web' ? 'Video downloaded successfully!' : 'Video saved to Gallery!'), 'success');
      } else {
        showToast(res?.message || 'Could not save video.', 'error');
      }
    } catch (err) {
      showToast(err?.message || 'Failed to save video.', 'error');
    } finally {
      setDownloadingVideo(false);
    }
  };

  const videoOriginalUriRef = useRef(null);
  const titleEditorRef = useRef(null);
  const titleHtmlRef = useRef(isEditMode && title ? plainToHtml(title) : '');
  const subtitleEditorRef = useRef(null);
  const subtitleHtmlRef = useRef(isEditMode && subtitle ? plainToHtml(subtitle) : '');
  const descriptionEditorRef = useRef(null);
  const descriptionHtmlRef = useRef(isEditMode && descriptionText ? plainToHtml(descriptionText) : '');
  const [editorReady, setEditorReady] = useState(false);

  useEffect(() => {
    const init = async () => {
      // ✅ FIX: subscription ki real status backend se sync karo, tabhi user check karo
      // Isse "subscription buy karne ke baad bhi maang raha hai" wala bug fix hoga
          const user = await UserStore.getCurrentUser();
      if (!user) {
        // ✅ FIX: login ke baad seedha wapas isi screen pe bhejne ke liye
        navigation.replace('Login', { redirectTo: 'Add News' });
        return;
      }
const admin = user.role === 'admin';
      // ✅ Backend se fresh subscription status sync karo, taaki purana/stale local flag na dikhe
      const syncedUser = admin ? user : (await UserStore.syncSubscriptionFromBackend()) || user;
      const hasSubscription = UserStore.hasActiveSubscription(syncedUser);

        setUserName(user.name || 'User');
      setIsAdmin(admin);
      setIsSubscribedUser(hasSubscription);
      const lastKnownFree = syncedUser?.free_news_credits ?? user.free_news_credits;
      setFreePostsLeft(!admin && !hasSubscription && lastKnownFree != null && Number.isFinite(Number(lastKnownFree)) ? Number(lastKnownFree) : null);
      setLocationState(user.state || '');
      setLocationDistrict(user.district || '');
      setLocationTaluka(user.taluka || '');

      // Let users fill the form before buying. Access is checked at submit time,
      // so nothing typed is lost when they are sent to purchase a plan.
      try {
        const draft = await loadPostFormDraft(`${NEWS_DRAFT_PREFIX}${String(user.email || '').toLowerCase()}`);
        if (draft) setSavedDraft(draft);
      } catch (_) { showToast('Could not restore the saved news draft.', 'error'); }

      // Edit mode me post ka apna state rehne do (user ka state upar se overwrite nahi karna)
      if (!isEditMode && hasSubscription && user.location_complete) {
        setSelectedState(user.state || '');
      }
    };

    init();
    const timer = setTimeout(() => setEditorReady(true), 300);
    return () => clearTimeout(timer);
  }, [navigation, showToast]);

  useEffect(() => {
    if (!savedDraft || !editorReady || isEditMode) return;
    setTitle(savedDraft.title || ''); setSubtitle(savedDraft.subtitle || '');
    setDescriptionText(savedDraft.descriptionText || ''); setReportType(savedDraft.reportType || '');
    setRoleType(savedDraft.roleType || ''); setMediaType(savedDraft.mediaType || 'None'); setPostType(Number(savedDraft.postType) === 2 ? 2 : 1);
    setImages(Array.isArray(savedDraft.images) ? savedDraft.images : []); setVideo(savedDraft.video || null);
    setVideoThumb(savedDraft.videoThumb || null); setAttachment(savedDraft.attachment || null);
    if (savedDraft.frameTemplate !== undefined) setFrameTemplate(savedDraft.frameTemplate);
    setAudioMix(savedDraft.audioMix || null);
    setSelectedState(savedDraft.selectedState || ''); videoOriginalUriRef.current = savedDraft.videoOriginalUri || null;
    titleHtmlRef.current = savedDraft.titleHtml || plainToHtml(savedDraft.title || '');
    subtitleHtmlRef.current = savedDraft.subtitleHtml || plainToHtml(savedDraft.subtitle || '');
    descriptionHtmlRef.current = savedDraft.descriptionHtml || plainToHtml(savedDraft.descriptionText || '');
    titleEditorRef.current?.setContentHTML(titleHtmlRef.current);
    subtitleEditorRef.current?.setContentHTML(subtitleHtmlRef.current);
    descriptionEditorRef.current?.setContentHTML(descriptionHtmlRef.current);
    setSavedDraft(null);
  }, [savedDraft, editorReady, isEditMode]);

  // ✅ EDIT MODE: editorReady hone ke baad existing news ke fields form me bhar do
  useEffect(() => {
    if (!isEditMode || !editorReady || !editItem) return;

    // Server se HTML aaye to bhi form me saaf text dikhe (tags nahi) — user seedha edit kar sake
    const cleanExisting = (value) => String(value || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(div|p|li)>\s*<(div|p|li)[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&amp;/gi, '&')
      .trim();
    const existingTitle = cleanExisting(editItem.title);
    const existingSubtitle = cleanExisting(editItem.subtitle || editItem.sub_tittle);
    const existingDescription = cleanExisting(editItem.description || editItem.full_description || editItem.fullDescription);

    setTitle(existingTitle);
    setSubtitle(existingSubtitle);
    setDescriptionText(existingDescription);
    setReportType(editItem.report_type || editItem.category || editItem.reportType || '');
    setRoleType(editItem.role_type || editItem.roleType || '');
    setSelectedState(editItem.state || '');
    setPostType(Number(editItem.type) === 2 ? 2 : 1);
    setFrameTemplate(editItem.useFrame ? (editItem.frameTemplate || DEFAULT_FRAME_ID) : '');

    const existingImages = Array.isArray(editItem.images)
      ? editItem.images.filter(Boolean)
      : (editItem.image ? [editItem.image] : []);
    const existingMediaType = existingImages.length ? 'Image' : editItem.video ? 'Video' : editItem.file ? 'File' : 'None';
    setMediaType(existingMediaType);
    setImages(existingImages);
    if (editItem.video) setVideo(typeof editItem.video === 'string' ? editItem.video : (editItem.video.uri || null));
    if (editItem.file) setAttachment({ uri: editItem.file, name: editItem.file_name || 'attachment' });

    titleHtmlRef.current = plainToHtml(existingTitle);
    subtitleHtmlRef.current = plainToHtml(existingSubtitle);
    descriptionHtmlRef.current = plainToHtml(existingDescription);
    titleEditorRef.current?.setContentHTML(titleHtmlRef.current);
    subtitleEditorRef.current?.setContentHTML(subtitleHtmlRef.current);
    descriptionEditorRef.current?.setContentHTML(descriptionHtmlRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditMode, editorReady, editItem]);

  // ✅ EDIT MODE: list se aaya item adhura ho (ya params kho jayein) to server se taaza poori news laao
  // aur jo fields abhi khaali hain unhe bhar do. User ne jo already type/badla hai use overwrite nahi karte.
  const [fetchedEdit, setFetchedEdit] = useState(null);
  useEffect(() => {
    if (!isEditMode || !editItem?.id) return undefined;
    let alive = true;
    (async () => {
      try {
        const summary = await UserStore.getNewsFeedSummary({ focusItemId: String(editItem.id), feedType: 'all' });
        const match = Array.isArray(summary?.items)
          ? summary.items.find((it) => String(it.id) === String(editItem.id))
          : null;
        if (alive && match) setFetchedEdit(match);
      } catch { /* list wala item hi kaafi hai */ }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditMode, editItem?.id]);

  useEffect(() => {
    if (!isEditMode || !editorReady || !fetchedEdit) return;
    const clean = (value) => String(value || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(div|p|li)>\s*<(div|p|li)[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&amp;/gi, '&')
      .trim();
    const fTitle = clean(fetchedEdit.title);
    const fDesc = clean(fetchedEdit.description);
    if (!title.trim() && fTitle) {
      setTitle(fTitle);
      titleHtmlRef.current = plainToHtml(fTitle);
      titleEditorRef.current?.setContentHTML(titleHtmlRef.current);
    }
    if (!descriptionText.trim() && fDesc) {
      setDescriptionText(fDesc);
      descriptionHtmlRef.current = plainToHtml(fDesc);
      descriptionEditorRef.current?.setContentHTML(descriptionHtmlRef.current);
    }
    if (!reportType) setReportType(fetchedEdit.report_type || fetchedEdit.category || '');
    if (!selectedState && fetchedEdit.state) setSelectedState(fetchedEdit.state);
    if (mediaType === 'None' || (mediaType === 'Image' && images.length === 0)) {
      const fImages = Array.isArray(fetchedEdit.images) ? fetchedEdit.images.filter(Boolean) : [];
      if (fImages.length) { setMediaType('Image'); setImages(fImages); }
      else if (fetchedEdit.video && !video) {
        setMediaType('Video');
        setVideo(typeof fetchedEdit.video === 'string' ? fetchedEdit.video : (fetchedEdit.video.uri || null));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchedEdit, editorReady]);

  // ============================================================
  // Everything above this line is a hook — safe to bail out now.
  // ============================================================
  if (!fontsLoaded) return null;

  const handleLogout = async () => {
    await UserStore.clearCurrentUser();
    navigation.replace('Login');
  };

  const ensureLibraryPermission = async () => {
    if (Platform.OS === 'web') return true;
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      showToast('Gallery permission needed.', 'error');
      return false;
    }
    return true;
  };

  const normalizeMediaType = (typeValue) => {
    if (!typeValue) return undefined;
    const normalized = String(typeValue).toLowerCase();
    if (normalized.includes('images')) return ImagePicker.MediaType?.Images || 'images';
    if (normalized.includes('videos')) return ImagePicker.MediaType?.Videos || 'videos';
    if (normalized.includes('all')) return ImagePicker.MediaType?.All || 'all';
    return typeValue;
  };

  const getImagePickerTypes = () => {
    const mediaType = ImagePicker.MediaType;
    const mediaOption = ImagePicker.MediaTypeOptions;
    return {
      images: normalizeMediaType(mediaType?.Images || mediaOption?.Images),
      videos: normalizeMediaType(mediaType?.Videos || mediaOption?.Videos),
      all: normalizeMediaType(mediaType?.All || mediaOption?.All),
    };
  };

  const isVideoAsset = (asset) => {
    if (!asset) return false;
    return (
      asset.type === 'video' ||
      (asset.mimeType && asset.mimeType.startsWith('video/')) ||
      (asset.name && /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(asset.name)) ||
      (asset.uri && /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(asset.uri))
    );
  };

  const validateVideoDuration = (durationMs) => {
    const safeDuration = Number(durationMs || 0);
    if (!safeDuration) return true;
    if (safeDuration > 30 * 60 * 1000) {
      showToast('Video must be 30 minutes or less.', 'error');
      return false;
    }
    return true;
  };

  const generateVideoThumbnail = (videoSrc) => {
    return new Promise((resolve) => {
      try {
        const thumbVid = document.createElement('video');
        thumbVid.src = videoSrc;
        thumbVid.crossOrigin = 'anonymous';
        thumbVid.muted = true;
        thumbVid.preload = 'metadata';
        thumbVid.addEventListener('loadedmetadata', () => {
          thumbVid.currentTime = 0.5;
        });
        thumbVid.addEventListener('seeked', () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = thumbVid.videoWidth || 640;
            canvas.height = thumbVid.videoHeight || 360;
            canvas.getContext('2d').drawImage(thumbVid, 0, 0);
            resolve(canvas.toDataURL('image/jpeg', 0.7));
          } catch {
            resolve(null);
          }
        });
        thumbVid.addEventListener('error', () => resolve(null));
        thumbVid.load();
      } catch {
        resolve(null);
      }
    });
  };

  // ── Image type check (backend sirf jpg / jpeg / png leta hai) ──────────────
  const IMG_TYPE_TITLE = 'Wrong image format';
  const IMG_TYPE_MSG = 'Please select a JPG, JPEG or PNG image. WEBP, HEIC, GIF and other formats are not supported.';
  const isAllowedImageAsset = (asset) => {
    const mime = String(asset?.mimeType || asset?.type || '').toLowerCase();
    if (mime.startsWith('image/')) return /^image\/(jpe?g|png)$/.test(mime);
    const name = String(asset?.fileName || asset?.name || asset?.uri || '').split('?')[0].toLowerCase();
    const dataMime = /^data:(image\/[a-z0-9.+-]+)/.exec(String(asset?.uri || '').toLowerCase());
    if (dataMime) return /^image\/(jpe?g|png)$/.test(dataMime[1]);
    const ext = /\.([a-z0-9]+)$/.exec(name);
    if (ext) return ['jpg', 'jpeg', 'png'].includes(ext[1]);
    return true; // type pata nahi (blob: uri) — backend check karega
  };

  const pickImages = async () => {
    try {
      const ok = await ensureLibraryPermission();
      if (!ok) return;

      const { images: imageTypes } = getImagePickerTypes();
      const imgPickResult = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: imageTypes || undefined,
        allowsMultipleSelection: true,
        base64: false,
        quality: 0.6,
        maxWidth: 1280,
        maxHeight: 1280,
        allowsEditing: false,
        exif: false,
      });

      if (!imgPickResult.canceled && imgPickResult.assets?.length) {
        const processedImages = [];
        const maxImages = 5;
        const remainingSlots = Math.max(0, maxImages - images.length);
        if (!remainingSlots) {
          showToast(`You can upload up to ${maxImages} images.`, 'info');
          return;
        }

        for (let i = 0; i < Math.min(imgPickResult.assets.length, remainingSlots); i++) {
          const asset = imgPickResult.assets[i];
          if (!isAllowedImageAsset(asset)) {
            showToast(IMG_TYPE_MSG, 'error', { title: IMG_TYPE_TITLE });
            continue;
          }
          try {
            const comp = await compressImage(asset.uri, { maxWidth: 1280, maxHeight: 1280, quality: 0.7 });
            processedImages.push(comp?.uri || asset.uri);
          } catch {
            processedImages.push(asset.uri);
          }
        }

        if (processedImages.length > 0) {
          setImages((prev) => [...prev, ...processedImages]);
          setTimeout(() => titleEditorRef.current?.focusContentEditor?.(), 180);
          if (imgPickResult.assets.length > remainingSlots) {
            showToast(`Only ${remainingSlots} more image${remainingSlots === 1 ? '' : 's'} added (maximum ${maxImages}).`, 'info');
          }
        }
      }
    } catch (err) {
      console.warn('Image picker error:', err);
      showToast('Unable to open image picker.', 'error');
    }
  };

  const removeImage = (index) => {
    setImages((prev) => prev.filter((_, itemIndex) => itemIndex !== index));
  };

  const pickVideo = async () => {
    try {
      if (Platform.OS === 'web') {
        const webResult = await DocumentPicker.getDocumentAsync({
          type: 'video/*',
          multiple: false,
          copyToCacheDirectory: true,
        });
        if (webResult.canceled) return;

        const asset = webResult.assets?.[0] || webResult;
        if (!isVideoAsset(asset)) {
          showToast('Please select a video file.', 'error');
          return;
        }

        const vComp = await compressSelectedVideo(asset);
        if (!vComp.ok) {
          showToast(vComp.message || VIDEO_TOO_LARGE_MSG, 'error');
          return;
        }

        if (!validateVideoDuration(asset.duration)) return;

        // Use the encoded output when the selected file was larger than the
        // upload limit; otherwise keep the original URI unchanged.
        const uploadVideoUri = vComp.uri || asset.uri;
        videoOriginalUriRef.current = uploadVideoUri;
        setVideo(uploadVideoUri);
        setAudioMix(null);
        storeWebUriToIdbMedia(uploadVideoUri, { prefix: 'video', mimeType: asset.mimeType || '' }).catch(() => {});
        setTimeout(() => setAudioEditorVisible(true), 350); // ✅ web par bhi music/voice editor

        const thumb = await generateVideoThumbnail(uploadVideoUri);
        if (thumb) setVideoThumb(thumb);

        showToast('Video selected.', 'success');
        return;
      }

      const ok = await ensureLibraryPermission();
      if (!ok) return;

      const { videos } = getImagePickerTypes();
      const nativeResult = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: videos || undefined,
        allowsMultipleSelection: false,
        base64: false,
        quality: 0.8,
        videoMaxDuration: 30 * 60,
        allowsEditing: false,
      });

      if (!nativeResult.canceled && nativeResult.assets?.[0]) {
        const asset = nativeResult.assets[0];

        const vComp = await compressSelectedVideo(asset);
        if (!vComp.ok) {
          showToast(vComp.message || VIDEO_TOO_LARGE_MSG, 'error');
          return;
        }

        if (!isVideoAsset(asset)) {
          showToast('Please select a video file.', 'error');
          return;
        }

        if (!validateVideoDuration(asset.duration)) return;
        setVideo(vComp.uri || asset.uri);
        setAudioMix(null);
        setTimeout(() => setAudioEditorVisible(true), 350);
        setTimeout(() => titleEditorRef.current?.focusContentEditor?.(), 180);
      }
    } catch (err) {
      console.warn('Video picker error:', err);
      showToast('Unable to open video picker.', 'error');
    }
  };

  // ── Camera: direct shoot (photo / video) ─────────────────────────────────────
  const openCamera = async (mode = 'photo') => {
    if (Platform.OS === 'web') {
      // Web / mobile-web: browser ka native camera capture
      try {
        const res = await ImagePicker.launchCameraAsync({
          mediaTypes: mode === 'video' ? ['videos'] : ['images'],
          quality: 0.7,
          videoMaxDuration: 30 * 60,
        });
        if (!res.canceled && res.assets?.[0]) {
          const a = res.assets[0];
          if (a.type !== 'video' && !isAllowedImageAsset(a)) {
            showToast(IMG_TYPE_MSG, 'error', { title: IMG_TYPE_TITLE });
            return;
          }
          handleCaptured({ type: a.type === 'video' ? 'video' : 'photo', uri: a.uri, durationMs: a.duration });
        }
      } catch {
        showToast('Unable to open camera.', 'error');
      }
      return;
    }
    setCameraMode(mode);
    setCameraVisible(true);
  };

  // Camera modal se aaya hua photo/video form me daalo. true => modal band karo.
  const handleCaptured = async ({ type, uri, durationMs }) => {
    if (!uri) return false;
    if (type === 'video') {
      if (!validateVideoDuration(durationMs)) return false;
      // Camera recordings and the camera modal's gallery shortcut also use
      // this callback, so keep their upload size consistent with pickVideo.
      const vComp = await compressSelectedVideo(uri);
      if (!vComp.ok) {
        showToast(vComp.message || VIDEO_TOO_LARGE_MSG, 'error');
        return false;
      }
      setImages([]);
      setAttachment(null);
      setMediaType('Video');
      setVideo(vComp.uri || uri);
      setAudioMix(null);
      setTimeout(() => setAudioEditorVisible(true), 350); // ✅ web par bhi music/voice editor
    } else {
      setVideo(null);
      setAttachment(null);
      setMediaType('Image');
      setImages((prev) => (prev.length >= 5 ? prev : [...prev, uri]));
    }
    setCameraVisible(false);
    return true;
  };

  const pickFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets?.[0] || result;
      if (!asset?.uri) return;
      setAttachment({
        uri: asset.uri,
        name: asset.name || 'attachment',
        size: asset.size || null,
        mimeType: asset.mimeType || asset.type || '',
      });
      setTimeout(() => titleEditorRef.current?.focusContentEditor?.(), 180);
    } catch (_err) {
      showToast('Unable to open file picker.', 'error');
    }
  };

  const handleSubmit = async () => {
    const titleHtml = titleHtmlRef.current || '';
    const subtitleHtml = subtitleHtmlRef.current || '';
    const descriptionHtml = descriptionHtmlRef.current || '';
    const titlePlain = htmlToPlain(titleHtml);
    const subtitlePlain = htmlToPlain(subtitleHtml);
    const descriptionPlain = htmlToPlain(descriptionHtml);

    if (!titlePlain) { showToast('Title is required.', 'error'); return; }
    if (!descriptionPlain) { showToast('Description is required.', 'error'); return; }
    if (!reportType) { showToast('Please select a report type.', 'error'); return; }

    // Location picker hata diya gaya hai — state ab user ki profile se automatically aati hai
    // (optional; khali ho to bhi news post ho jayegi).
    const stateValue = locationState || selectedState || '';
    if (mediaType === 'Image' && images.length === 0) { showToast('Please upload at least one image.', 'error'); return; }
    if (postType === 2 && mediaType !== 'Video' && mediaType !== 'Image') { showToast('Feed needs a video or at least one image.', 'error'); return; }
    if (mediaType === 'Video' && !video) { showToast('Please upload a video.', 'error'); return; }
    if (mediaType === 'File' && !attachment) { showToast('Please upload a file.', 'error'); return; }

    setSaving(true);
    const user = await UserStore.getCurrentUser();
    if (!user) {
      showToast('Login again.', 'error');
      setSaving(false);
      return;
    }
    // Credit lookup storage-bound hai; upload start hone se pehle serial wait
    // karne ke bajay isse request ke parallel chalne do.
    const creditsBeforePromise = isAdmin
      ? Promise.resolve(null)
      : UserStore.getRoleCreditsRemaining();

    // ✅ Free limit ab sirf backend enforce karta hai (POST /news => 403 NEWS_LIMIT_REACHED).
    // Yahan koi local pre-check nahi — edit (PUT /update-news/{id}) par koi limit hai hi nahi.



    // ── Map mediaType string to backend's numeric code ──
    const mediaTypeMap = { None: 0, Image: 1, Video: 2, File: 3 };
    const mediaTypeNum = mediaTypeMap[mediaType] ?? 0;

    // ── Pick the single media file to send ──
    let mediaUriToSend = null;
    let mediaNameToSend = 'media';
    let mediaMimeToSend = '';

    if (mediaType === 'Image' && images.length > 0) {
      mediaUriToSend = images[0];
      mediaNameToSend = 'image.jpg';
      mediaMimeToSend = 'image/jpeg';
    } else if (mediaType === 'Video' && video) {
      // Edit mode me purani video (https URL = backend ka final merged video) dobara upload nahi hoti
      mediaUriToSend = /^https?:/i.test(String(video || ''))
        ? null
        : (Platform.OS === 'web' && videoOriginalUriRef.current ? videoOriginalUriRef.current : video);
      mediaNameToSend = 'video.mp4';
      mediaMimeToSend = 'video/mp4';
    } else if (mediaType === 'File' && attachment) {
      mediaUriToSend = attachment.uri;
      mediaNameToSend = attachment.name || 'attachment';
      mediaMimeToSend = attachment.mimeType || '';
    }

    // ── Music / voice-over / mute: phone par merge NAHI — raw video + fields backend ko jaate hain,
    // backend final processed video banata hai aur `news.media` me wahi URL return karta hai.
    const audioMixToSend = (mediaType === 'Video' && audioMix && !/^https?:/i.test(String(video || '')))
      ? audioMix
      : null;

    console.log("video:", video);
console.log("videoOriginalUriRef:", videoOriginalUriRef.current);
console.log("mediaUriToSend:", mediaUriToSend);
console.log("Platform:", Platform.OS);
    // ── Call the real backend API (create vs update depending on mode) ──
    const apiPayload = {
      type: postType,
      title: titlePlain,

      description: descriptionPlain,
      reportType: reportType,
      mediaType: mediaTypeNum,
      mediaUri: mediaUriToSend,
      mediaName: mediaNameToSend,
      mediaMime: mediaMimeToSend,
      extraImages: mediaType === 'Image' ? images.slice(1) : [],
      // Music / voice-over — sirf nayi (local) video ke liye; backend ffmpeg se merge karta hai
      audioMix: audioMixToSend,
      // frame sirf image / video wali news par lagta hai (Feed / Reel par nahi lagta)
      useFrame: postType === 1 && useFrame && (mediaType === 'Image' || mediaType === 'Video'),
      frameTemplate: postType === 1 && useFrame && (mediaType === 'Image' || mediaType === 'Video') ? frameTemplate : '',
      // Feed (type 2) par admin approval nahi lagta — seedha publish
      status: postType === 2 ? 'approved' : '',
    };

    // ✅ FIX: post/edit se pehle ke bache credits yaad rakho — success par exactly 1 minus karne ke liye
    const apiResult = isEditMode
      ? await AuthAPI.updateNews(editItem.id, apiPayload)
      : await AuthAPI.createNews(apiPayload);

    if (!apiResult.ok) {
      setSaving(false);
      // Sirf CREATE par, sirf code === 'NEWS_LIMIT_REACHED' — generic toast nahi, popup.
      if (!isEditMode && apiResult.limitReached) {
        try {
          await savePostFormDraft(`${NEWS_DRAFT_PREFIX}${String(user.email || '').toLowerCase()}`, {
            title: titlePlain, subtitle: subtitlePlain, descriptionText: descriptionPlain,
            titleHtml, subtitleHtml, descriptionHtml, reportType, roleType, mediaType, postType,
            images, video, videoThumb, attachment, selectedState, frameTemplate, audioMix,
            videoOriginalUri: videoOriginalUriRef.current,
          });
        } catch (_) {
          showToast('Could not save your news draft. Please try again before leaving this page.', 'error');
          return;
        }
        setLimitModal({ visible: true, message: apiResult.message });
        return;
      }
      // Backend ka raw message ("The images.0 field must be a file of type: jpg, jpeg, png.")
      // client ko samajh nahi aata — isliye saaf heading + simple line dikhao.
      const rawMsg = String(apiResult.message || '');
      const typeErr = /images?\.(\d+)\s+field must be a file of type/i.exec(rawMsg);
      if (typeErr) {
        const n = Number(typeErr[1]) + 1;
        showToast(`Image ${n} is not supported. Please use a JPG, JPEG or PNG image and try again.`, 'error', { title: IMG_TYPE_TITLE });
        return;
      }
      showToast(rawMsg || `Failed to ${isEditMode ? 'update' : 'submit'} news to server.`, 'error', { title: `Could not ${isEditMode ? 'update' : 'post'} news` });
      return;
    }

    // ✅ Success (ADD ya EDIT dono): free_posts_remaining (free user) / remaining_credits (subscriber).
    if (!isEditMode) {
      const nextFree = apiResult.freePostsRemaining; // number | null
      setFreePostsLeft(nextFree);
      UserStore.setNewsFreePostsRemaining(nextFree);
    }
    // ✅ FIX: subscriber ke credits ADD aur EDIT dono par 1 minus (30 -> 29). Admin ke credits nahi ghatte.
    // Backend ka number kam aaye to wahi lete hain, warna local creditsBefore - 1 (30 ka 30 nahi rahega).
    if (!isAdmin) {
      creditsBeforePromise.then((creditsBefore) => UserStore.consumeRoleCredit(creditsBefore, apiResult.remainingCredits)).catch(() => {});
    }

    // ✅ EDIT MODE ends here — backend already has the updated record,
    // no need to duplicate it into the local news array like a fresh create.
    if (isEditMode) {
      setSaving(false);
      showToast('News updated successfully!', 'success');
      setTimeout(() => navigation.goBack(), 500);
      return;
    }


    // ✅ Post sirf SERVER par bani hai. Local `user.news` me koi copy save nahi hoti —
    // feed hamesha server (GET /news) se hi data lega.
    setSaving(false);

    // Draft cleanup success UI/navigation ko block na kare.
    AsyncStorage.removeItem(`${NEWS_DRAFT_PREFIX}${String(user.email || '').toLowerCase()}`).catch(() => {});

    showToast(
      postType === 2
        ? 'Feed posted successfully!'
        : user.role === 'admin'
        ? 'News published successfully!'
        : 'Submitted! Waiting for admin approval.',
      'success'
    );

    setTitle('');
    setSubtitle('');
    setDescriptionText('');
    setReportType('');
    setRoleType('');
    setMediaType('None');
    setImages([]);
    setVideo(null);
    setVideoThumb(null);
    setAttachment(null);
    setSelectedState('');
    titleHtmlRef.current = '';
    subtitleHtmlRef.current = '';
    descriptionHtmlRef.current = '';
    titleEditorRef.current?.setContentHTML('');
    subtitleEditorRef.current?.setContentHTML('');
    descriptionEditorRef.current?.setContentHTML('');

    setTimeout(() => {
      navigation.dispatch(
        CommonActions.reset({
          index: 0,
          // Feed (Reel) post => seedha Feed section, News post => My News
          routes: [{ name: postType === 2 ? 'Feed' : 'My News' }],
        })
      );
    }, 200);
  };

  const closeLimitModal = () => setLimitModal((prev) => ({ ...prev, visible: false }));
  const handleBuyRoleSubscription = () => {
    closeLimitModal();
    // Form draft already save hota hai, isliye kharidne ke baad data nahi jayega.
    // returnTo => payment verify ke baad user wapas Add News par aata hai.
    navigation.navigate('Subscription Plans', { returnTo: 'Add News' });
  };

  const freePostsHint = !isEditMode && !isAdmin && freePostsLeft !== null
    ? (freePostsLeft > 0
        ? `${freePostsLeft} free post${freePostsLeft === 1 ? '' : 's'} left`
        : 'No free posts left')
    : null;

  // Edit me purani server video: frame already video me merge hai — picker dikhana/dobara bhejna galat hoga
  const hasMergedServerVideo = isEditMode && mediaType === 'Video' && /^https?:/i.test(String(video || ''));

  // Video par final processing response se pehle backend me hoti hai — tab tak loading dikhao
  const submitLabel = saving
    ? (mediaType === 'Video' && !hasMergedServerVideo ? 'Processing video...' : isEditMode ? 'Updating...' : 'Posting...')
    : isEditMode ? 'Update' : isAdmin ? 'Publish News' : 'Post';

  // Pick the style-sheet (web vs mobile) — content/structure below is shared.
  const T = isWeb ? ws : s;

  // ── Post type (News / Feed) ──────────────────────────────────────────────────
  const handlePostTypeChange = (next) => {
    if (next === postType) return;
    setPostType(next);
    // Feed = video ya images. Media reset taaki purani image/file na jaye.
    setImages([]); setVideo(null); setVideoThumb(null); setAttachment(null);
    setMediaType(next === 2 ? 'Video' : 'None');
    if (next === 2) setFrameTemplate(null);
  };
  const postTypeSelector = (
    <View style={T.chipsRow}>
      {[{ v: 1, label: 'News', icon: 'file-text' }, { v: 2, label: 'Feed (Reel)', icon: 'film' }].map(({ v, label, icon }) => {
        const sel = postType === v;
        return (
          <TouchableOpacity key={v} onPress={() => handlePostTypeChange(v)} activeOpacity={0.85}>
            {sel ? (
              <LinearGradient colors={C.gradientRed} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={T.chip}>
                <Feather name={icon} size={13} color={C.white} />
                <Text style={[T.chipText, T.chipTextOn]}>{label}</Text>
              </LinearGradient>
            ) : (
                <View style={[T.chip, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                <Feather name={icon} size={13} color={nativeDark ? '#ffffff' : C.textSub} />
                <Text style={[T.chipText, nativeDark && { color: theme.textSecondary }]}>{label}</Text>
              </View>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );

  // ── Media type chips (shared) ────────────────────────────────────────────────
  const mediaTypeChips = (
    <View style={T.chipsRow}>
      {(postType === 2 ? ['Video', 'Image'] : MEDIA_TYPES).map((type) => {
        const sel = mediaType === type;
        const iconName = type === 'Image' ? 'image' : type === 'Video' ? 'video' : type === 'File' ? 'paperclip' : 'slash';
        return (
          <TouchableOpacity
            key={type}
            onPress={() => { setMediaType(type); setImages([]); setVideo(null); setAudioMix(null); setAttachment(null); }}
            activeOpacity={0.85}
          >
            {sel ? (
              <LinearGradient colors={C.gradientRed} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={T.chip}>
                <Feather name={iconName} size={13} color={C.white} />
                <Text style={[T.chipText, T.chipTextOn]}>{type}</Text>
              </LinearGradient>
            ) : (
              <View style={[T.chip, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                <Feather name={iconName} size={13} color={nativeDark ? '#ffffff' : C.textSub} />
                <Text style={[T.chipText, nativeDark && { color: theme.textSecondary }]}>{type}</Text>
              </View>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
  const imageUploadBlock = mediaType === 'Image' ? (
    <View style={T.mediaBlock}>
      <Text style={T.subLabel}>Upload one or more images (max 5, 10MB each).</Text>
      <Text style={T.subLabel}>Allowed image types: JPG, JPEG, PNG only.</Text>
      {images.length > 0 ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
            {images.map((img, idx) => (
              <View key={idx} style={T.thumbContainer}>
                <Image source={{ uri: img }} style={T.thumb} />
                <TouchableOpacity style={T.thumbRemoveBtn} onPress={() => removeImage(idx)}>
                  <Feather name="x" size={10} color="#fff" />
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity style={T.addMoreBtn} onPress={() => openCamera('photo')} activeOpacity={0.85}>
              <Feather name="camera" size={14} color={C.primary} />
              <Text style={T.addMoreBtnText}>Camera</Text>
            </TouchableOpacity>
            <TouchableOpacity style={T.addMoreBtn} onPress={pickImages} activeOpacity={0.85}>
              <Ionicons name="add" size={15} color={C.primary} />
              <Text style={T.addMoreBtnText}>Add More Images</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : (
        <MediaSourceButtons onCamera={() => openCamera('photo')} onGallery={pickImages} />
      )}
    </View>
  ) : null;

  const videoUploadBlock = mediaType === 'Video' ? (
    <View style={T.mediaBlock}>
      <Text style={T.subLabel}>Upload one video (up to 30 minutes). Large videos are compressed before upload.</Text>
      {video ? (
        <View
          style={[T.videoPreviewWrap, useFrame && frameTemplate ? { backgroundColor: '#000', borderRadius: 8, overflow: 'hidden' } : null]}
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w && w !== videoBoxW) setVideoBoxW(w);
          }}
        >
          <VideoPreview uri={video} style={T.videoPreview} contentFit="contain" hideWatermark={Boolean(useFrame && frameTemplate)} />
          {useFrame && frameTemplate && videoBoxW > 0 ? (
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <NewsFrameOverlay
                width={videoBoxW}
                height={190}
                title={title || 'RTI NEWS'}
                description={descriptionText || ''}
                templateId={frameTemplate}
              />
              <MediaLogo />
            </View>
          ) : null}
          <TouchableOpacity style={T.videoRemoveBtn} onPress={() => { setVideo(null); setAudioMix(null); }}>
            <Feather name="x" size={12} color="#fff" />
          </TouchableOpacity>
        </View>
      ) : null}
      {video ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          <TouchableOpacity
            onPress={pickVideo}
            activeOpacity={0.85}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: '#111827' }}
          >
            <Feather name="repeat" size={13} color="#fff" />
            <Text style={T.changeOverlayText}>Change Video</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleDownloadVideo}
            disabled={downloadingVideo}
            activeOpacity={0.85}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, backgroundColor: downloadingVideo ? '#047857' : '#059669' }}
          >
            {downloadingVideo ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Feather name="download" size={13} color="#fff" />
            )}
            <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>
              {downloadingVideo ? 'Saving Video…' : 'Save to Gallery'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {video ? (
        <TouchableOpacity style={T.audioEditBtn} onPress={() => setAudioEditorVisible(true)} activeOpacity={0.85}>
          <Text style={T.audioEditText}>
            {audioMix?.musicId || audioMix?.voiceUri || audioMix?.muteOriginal
              ? `${audioMix.musicId ? `🎵 ${audioMix.music?.title || 'Music'}` : '🔇 Original muted'}${audioMix.voiceUri ? '  •  🎙️ Voice' : ''}  (Edit)`
              : '🎵 Add Music  /  🎙️ Record Voice'}
          </Text>
        </TouchableOpacity>
      ) : null}
      {!video ? (
        <MediaSourceButtons onCamera={() => openCamera('video')} onGallery={pickVideo} galleryIcon="video" />
      ) : null}
    </View>
  ) : null;

  const fileUploadBlock = mediaType === 'File' ? (
    <View style={T.mediaBlock}>
      <Text style={T.subLabel}>Attach a supporting file (PDF, DOC, etc.).</Text>
      {attachment ? (
        <View style={T.fileInfoRow}>
          <Feather name="file-text" size={14} color={C.primary} />
          <Text style={T.fileInfoText} numberOfLines={1}>{attachment.name || 'attachment'}</Text>
          <TouchableOpacity style={T.fileRemoveBtn} onPress={() => setAttachment(null)}>
            <Feather name="x" size={12} color="#fff" />
          </TouchableOpacity>
        </View>
      ) : (
        <TouchableOpacity style={T.uploadOuter} onPress={pickFile} activeOpacity={0.85}>
          <View style={T.uploadInnerDashed}>
            <Feather name="paperclip" size={36} color={C.primary} />
            <Text style={T.uploadCaption}>Add a supporting file</Text>
          </View>
        </TouchableOpacity>
      )}
    </View>
  ) : null;

  // ── WEB LAYOUT ─────────────────────────────────────────────────────────────────
  if (isWeb) {
    return (
      <View style={ws.root}>
                {/* ✅ Web header — design ek hi jagah (components/ModuleWebHeader.js) se aata hai */}
                <ModuleWebHeader
                  title={isEditMode ? 'Edit news article' : 'Add news article'}
                  navigation={navigation}
                  onBack={() => navigation.goBack()}
                />

        <ScrollView style={ws.scroll} contentContainerStyle={ws.scrollContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="always">
          <View style={ws.innerWrap}>

            {/* 0. Post type */}
            <View style={ws.section}>
              <SectionLabel title="Post As" />
              {postTypeSelector}
            </View>

            {/* 1. Title */}
            <View style={ws.section}>
              <SectionLabel number="1" title="Write News Title" />
              <TextInput
                style={ws.input}
                placeholder={tr('Enter news title...')}
                placeholderTextColor={C.neutral400}
                value={title}
                onChangeText={(text) => { setTitle(text); titleHtmlRef.current = plainToHtml(text); }}
                multiline
              />
            </View>

            {/* 2. Subtitle
            <View style={ws.section}>
              <SectionLabel number="2" title="Write Sub Title" optional />
              <Text style={ws.subLabel}>A short one-line summary below the headline.</Text>
              <TextInput
                style={ws.input}
                placeholder={tr('Enter subtitle (optional)...')}
                placeholderTextColor={C.neutral400}
                value={subtitle}
                onChangeText={(text) => { setSubtitle(text); subtitleHtmlRef.current = plainToHtml(text); }}
                multiline
              />
            </View> */}

            {/* 3. Description */}
            <View style={ws.section}>
              <SectionLabel number="2" title="Write Description For News" />
              <TextInput
                style={ws.inputMulti}
                placeholder={tr('Enter description...')}
                placeholderTextColor={C.neutral400}
                value={descriptionText}
                onChangeText={(text) => { setDescriptionText(text); descriptionHtmlRef.current = plainToHtml(text); }}
                multiline
                numberOfLines={6}
                textAlignVertical="top"
              />
            </View>

            {/* 4. Report Type */}
            <View style={ws.section}>
              <SectionLabel number="3" title="Select Report Type" />
                          <TouchableOpacity style={ws.select} onPress={() => setReportPickerVisible(true)}>
                <Feather name="tag" size={14} color={C.textSub} />
                <Text style={[ws.selectText, !reportType && ws.selectPlaceholder]}>
                  {reportType || 'Select report type...'}
                </Text>
                <Feather name="chevron-down" size={14} color={C.textSub} />
              </TouchableOpacity>
            </View>

            {/* 5. Media Type */}
            <View style={ws.section}>
              <SectionLabel number="4" title="Select Media Type" optional />
              {mediaTypeChips}
              {imageUploadBlock}
              {videoUploadBlock}
              {fileUploadBlock}
              {postType === 1 && (mediaType === 'Image' || (mediaType === 'Video' && !hasMergedServerVideo)) ? (
                <FrameTemplatePicker
                  value={frameTemplate}
                  onChange={setFrameTemplate}
                  previewUri={mediaType === 'Image' ? (typeof images[0] === 'string' ? images[0] : images[0]?.uri) : (typeof videoThumb === 'string' ? videoThumb : videoThumb?.uri)}
                  previewTitle={title}
                  previewDescription={descriptionText}
                />
              ) : null}
            </View>

            {freePostsHint ? <Text style={s.freeHint}>{freePostsHint}</Text> : null}
            <View style={ws.footerRow}>
              <TouchableOpacity style={ws.cancelBtn} onPress={() => navigation.goBack()} activeOpacity={0.8}>
                <Text style={ws.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
                          <TouchableOpacity
                style={[ws.submitBtnWrap, saving && { opacity: 0.7 }]}
                onPress={handleSubmit}
                disabled={saving}
                activeOpacity={0.85}
              >
                <LinearGradient colors={C.gradientRed} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={ws.submitBtn}>
                  {saving ? (
                    <ActivityIndicator size="small" color="#fff" style={{ marginRight: 6 }} />
                  ) : (
                    <Feather name="send" size={15} color="#fff" />
                  )}
                  <Text style={ws.submitBtnText}>{submitLabel}</Text>
                </LinearGradient>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>

        <ListPickerModal
          visible={reportPickerVisible}
          title="Select Report Type"
          options={REPORT_TYPES}
          selected={reportType}
          onSelect={setReportType}
          onClose={() => setReportPickerVisible(false)}
        />
        {/* ✅ Web par bhi Music / Voice editor (pehle sirf mobile layout me tha, isliye web par khulta nahi tha) */}
        <VideoAudioEditorModal
          visible={audioEditorVisible}
          videoUri={video}
          initial={audioMix}
          frameTemplate={useFrame ? frameTemplate : ''}
          title={title}
          description={descriptionText}
          onClose={() => setAudioEditorVisible(false)}
          onDone={(mix) => {
            setAudioMix(mix.musicId || mix.voiceUri || mix.muteOriginal ? mix : null);
            setAudioEditorVisible(false);
          }}
        />
        <NewsLimitModal
          visible={limitModal.visible}
          message={limitModal.message}
          onBuy={handleBuyRoleSubscription}
          onCancel={closeLimitModal}
        />
      </View>
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // MOBILE LAYOUT
  // ─────────────────────────────────────────────────────────────────────────
  return (
      <View style={{ flex: 1 }}>
    <View style={[s.root, nativeDark && { backgroundColor: theme.pageBg }]}>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
          <ImageBackground
        source={require('../assets/images/profile-red.png')}
        resizeMode="cover"
        style={[s.header, { paddingTop: insets.top + 10 }]}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.backRow} activeOpacity={0.6}>
          <Ionicons name="arrow-back" size={22} color="#ffffff" />
        </TouchableOpacity>
        <View>
          <Text style={s.headerTitle}>{isEditMode ? 'Edit News' : 'Add News'}</Text>
          <Text style={s.headerSubtitle}>Share your report with everyone</Text>
        </View>
      </ImageBackground>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <KeyboardAwareScroll
          style={s.scroll}
          contentContainerStyle={s.scrollContent}
          keyboardShouldPersistTaps="always"
          keyboardDismissMode="none"
          showsVerticalScrollIndicator={false}
        >
          {/* 0. Post type */}
          <View style={s.section}>
            <SectionLabel title="Post As" />
            {postTypeSelector}
          </View>

          {/* 1. Title */}
          <View style={s.section}>
            <View style={s.fieldHeaderRow}>
              <SectionLabel number="1" title="Write News Title" />
              {title.length > 40 ? (
                <TouchableOpacity onPress={() => setTitleExpanded((prev) => !prev)}>
                  <Text style={s.moreToggleText}>{titleExpanded ? 'Less' : 'More'}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
                            {editorReady ? (
              <View style={[s.editorBox, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
                {Platform.OS === 'web' ? (
                  <WebRichEditor
                    ref={titleEditorRef}
                    initialHtml={isEditMode ? (editItem?.title || '') : ''}
                    style={[s.richEditor, titleExpanded && s.richEditorExpanded, nativeDark && { backgroundColor: theme.inputBg }]}
                    placeholder={tr('Enter news title...')}
                    onChange={(html) => { titleHtmlRef.current = html; setTitle(htmlToPlain(html)); }}
                  />
                ) : (
                  <RichEditor
                    ref={titleEditorRef}
                    style={[s.richEditor, titleExpanded && s.richEditorExpanded]}
                    placeholder={tr('Enter news title...')}
                    initialContentHTML=""
                    onChange={(html) => { titleHtmlRef.current = html; setTitle(htmlToPlain(html)); }}
                    editorStyle={darkEditorStyle}
                    useContainer={false}
                  />
                )}
              </View>
            ) : null}
          </View>

          {/* 2. Subtitle
          <View style={s.section}>
            <View style={s.fieldHeaderRow}>
              <SectionLabel number="2" title="Write Sub Title" optional />
              {subtitle.length > 60 ? (
                <TouchableOpacity onPress={() => setSubtitleExpanded((prev) => !prev)}>
                  <Text style={s.moreToggleText}>{subtitleExpanded ? 'Less' : 'More'}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            <Text style={s.subLabel}>Optional short subtitle.</Text>
                             {editorReady ? (
              <View style={[s.editorBox, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
                {Platform.OS === 'web' ? (
                  <WebRichEditor
                    ref={subtitleEditorRef}
                    style={[s.richEditor, subtitleExpanded && s.richEditorExpanded, nativeDark && { backgroundColor: theme.inputBg }]}
                    placeholder={tr('Enter subtitle (optional)...')}
                    onChange={(html) => { subtitleHtmlRef.current = html; setSubtitle(htmlToPlain(html)); }}
                  />
                ) : (
                  <RichEditor
                    ref={subtitleEditorRef}
                    style={[s.richEditor, subtitleExpanded && s.richEditorExpanded]}
                    placeholder={tr('Enter subtitle (optional)...')}
                    initialContentHTML=""
                    onChange={(html) => { subtitleHtmlRef.current = html; setSubtitle(htmlToPlain(html)); }}
                    editorStyle={darkEditorStyle}
                    useContainer={false}
                  />
                )}
              </View>
            ) : null}
          </View> */}

          {/* 3. Description */}
          <View style={s.section}>
<SectionLabel number="2" title="Write Description For News" />
            <Text style={s.subLabel}>Write the full report description.</Text>
                              {editorReady ? (
              <View style={[s.editorBox, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
                {Platform.OS === 'web' ? (
                  <WebRichEditor
                    ref={descriptionEditorRef}
                    initialHtml={isEditMode ? (editItem?.description || editItem?.full_description || editItem?.fullDescription || '') : ''}
                    style={[s.richEditor, { minHeight: 140 }, nativeDark && { backgroundColor: theme.inputBg }]}
                    placeholder={tr('Enter description...')}
                    onChange={(html) => {
                      descriptionHtmlRef.current = html;
                      setDescriptionText(decodeHtmlEntities(htmlToPlain(html)));
                    }}
                  />
                ) : (
                  <RichEditor
                    ref={descriptionEditorRef}
                    style={[s.richEditor, { minHeight: 140 }, nativeDark && { backgroundColor: theme.inputBg }]}
                    placeholder={tr('Enter description...')}
                    initialContentHTML=""
                    onChange={(html) => {
                      descriptionHtmlRef.current = html;
                      setDescriptionText(decodeHtmlEntities(htmlToPlain(html)));
                    }}
                    editorStyle={darkEditorStyle}
                    useContainer={false}
                  />
                )}
              </View>
            ) : null}
          </View>

          {/* 4. Report Type */}
          <View style={s.section}>
            <SectionLabel number="3" title="Select Report Type" />
                        <TouchableOpacity style={[s.select, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]} onPress={() => setReportPickerVisible(true)}>
              <Feather name="tag" size={16} color={nativeDark ? '#ffffff' : C.textSub} />
              <Text style={[s.selectText, !reportType && s.selectPlaceholder, nativeDark && { color: reportType ? theme.text : theme.textMuted }]}>
                {reportType || 'Select report type...'}
              </Text>
              <Feather name="chevron-down" size={16} color={nativeDark ? '#ffffff' : C.textSub} />
            </TouchableOpacity>
          </View>

          {/* 5. Media Type */}
          <View style={s.section}>
            <SectionLabel number="4" title="Select Media Type" optional />
            {mediaTypeChips}
            {imageUploadBlock}
            {videoUploadBlock}
            {fileUploadBlock}
            {postType === 1 && (mediaType === 'Image' || (mediaType === 'Video' && !hasMergedServerVideo)) ? (
              <FrameTemplatePicker
                value={frameTemplate}
                onChange={setFrameTemplate}
                previewUri={mediaType === 'Image' ? (typeof images[0] === 'string' ? images[0] : images[0]?.uri) : (typeof videoThumb === 'string' ? videoThumb : videoThumb?.uri)}
                previewTitle={title}
                previewDescription={descriptionText}
              />
            ) : null}
          </View>

          {freePostsHint ? <Text style={s.freeHint}>{freePostsHint}</Text> : null}
                  <TouchableOpacity
            style={saving && { opacity: 0.7 }}
            onPress={handleSubmit}
            disabled={saving}
            activeOpacity={0.85}
          >
            <LinearGradient colors={C.gradientRed} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.submitBtn}>
              {saving ? (
                <ActivityIndicator size="small" color="#fff" style={{ marginRight: 6 }} />
              ) : (
                <Feather name="send" size={16} color="#fff" />
              )}
              <Text style={s.submitBtnText}>{submitLabel}</Text>
            </LinearGradient>
          </TouchableOpacity>
        </KeyboardAwareScroll>
      </KeyboardAvoidingView>

      <VideoAudioEditorModal
        visible={audioEditorVisible}
        videoUri={video}
        initial={audioMix}
        frameTemplate={useFrame ? frameTemplate : ''}
        title={title}
        description={descriptionText}
        onClose={() => setAudioEditorVisible(false)}
        onDone={(mix) => {
          setAudioMix(mix.musicId || mix.voiceUri || mix.muteOriginal ? mix : null);
          setAudioEditorVisible(false);
        }}
      />

      <NewsCameraModal
        visible={cameraVisible}
        initialMode={cameraMode}
        onClose={() => setCameraVisible(false)}
        onCapture={handleCaptured}
        chips={REPORT_TYPES}
        selectedChip={reportType}
        onSelectChip={setReportType}
      />

      <ListPickerModal
        visible={reportPickerVisible}
        title="Select Report Type"
        options={REPORT_TYPES}
        selected={reportType}
        onSelect={setReportType}
        onClose={() => setReportPickerVisible(false)}
      />
      <NewsLimitModal
        visible={limitModal.visible}
        message={limitModal.message}
        onBuy={handleBuyRoleSubscription}
        onCancel={closeLimitModal}
      />
      <VideoCompressionOverlay {...videoCompressionOverlayProps} />
     </View>
    </View>
  );
}

// ── Shared style pieces reused by mobile (s) + web (ws) ─────────────────────────
const sharedField = {
  subLabel: { fontSize: 11, fontFamily: FONT.medium, color: C.textSub, marginTop: -6, marginBottom: 10 },

   select: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderColor: C.fieldBorder, borderRadius: 8,
    backgroundColor: C.white, paddingHorizontal: 12, paddingVertical: 13,
  },
  selectText: { flex: 1, fontSize: 13, fontFamily: FONT.medium, color: C.textBody },
  selectPlaceholder: { color: C.neutral400, fontFamily: FONT.regular },

  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4, marginBottom: 6 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20,
    borderWidth: 1, borderColor: C.neutral400, backgroundColor: C.white,
  },
  chipOn: { backgroundColor: C.primary, borderColor: C.primary },
  chipText: { fontSize: 12, fontFamily: FONT.medium, color: C.textSub },
  chipTextOn: { color: C.white, fontFamily: FONT.bold },

  mediaBlock: { marginTop: 12 },
  audioEditBtn: { marginTop: 10, backgroundColor: '#111827', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 14, alignItems: 'center' },
  audioEditText: { color: '#fff', fontSize: 13, fontFamily: FONT.bold },

   uploadOuter: {
    width: '100%', minHeight: 140,
    backgroundColor: C.uploadBg, borderWidth: 1, borderColor: C.fieldBorder,
    borderRadius: 8, overflow: 'hidden', padding: 10,
  },
  uploadInnerDashed: {
    flex: 1, minHeight: 120,
    borderWidth: 1, borderStyle: 'dashed', borderColor: C.dashedBorder, borderRadius: 8,
    alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 20,
  },
  uploadCaption: { fontSize: 12, fontFamily: FONT.regular, color: C.textBody, textAlign: 'center', paddingHorizontal: 16 },

  thumbContainer: { marginRight: 10, position: 'relative' },
  thumb: { width: 84, height: 84, borderRadius: 8, borderWidth: 1, borderColor: C.headerBorder },
  thumbRemoveBtn: {
    position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center',
  },
  addMoreBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderWidth: 1.5, borderColor: C.primary, borderRadius: 100,
    paddingVertical: 10, paddingHorizontal: 16, alignSelf: 'flex-start', backgroundColor: C.uploadBg,
  },
  addMoreBtnText: { fontSize: 12, fontFamily: FONT.bold, color: C.primary },

  videoPreviewWrap: { position: 'relative', borderRadius: 8, overflow: 'hidden' },
  videoPreview: { width: '100%', height: 190, borderRadius: 8 },
  changeOverlay: {
    position: 'absolute', bottom: 8, right: 8,
    backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 20,
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5,
  },
  changeOverlayText: { color: '#fff', fontSize: 11, fontFamily: FONT.medium },
  videoRemoveBtn: {
    position: 'absolute', top: 8, right: 8, width: 24, height: 24, borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center',
  },

  fileInfoRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderColor: C.dashedBorder, borderRadius: 8,
    backgroundColor: C.white, paddingHorizontal: 12, paddingVertical: 12,
  },
  fileInfoText: { flex: 1, fontSize: 12, fontFamily: FONT.medium, color: C.textBody },
  fileRemoveBtn: {
    width: 22, height: 22, borderRadius: 11, backgroundColor: C.danger,
    alignItems: 'center', justifyContent: 'center',
  },

  lockCard: { borderWidth: 1, borderColor: C.fieldBorder, borderRadius: 8, backgroundColor: C.white, padding: 12 },
  lockHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  lockTitle: { fontSize: 13, fontFamily: FONT.bold, color: C.textBody },
  lockSubtitle: { fontSize: 11, fontFamily: FONT.medium, color: C.textSub, marginTop: 2 },
   lockBadge: { borderRadius: 20, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  lockBadgeText: { fontSize: 9, fontFamily: FONT.bold, color: '#fff', letterSpacing: 0.5 },
  lockText: { fontSize: 12, fontFamily: FONT.medium, color: C.textBody, marginTop: 10 },

   submitBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderRadius: 100, paddingVertical: 14,
  },
  submitBtnText: { color: '#fff', fontSize: 15, fontFamily: FONT.bold },
};

// ── Mobile Styles ────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  freeHint: { fontSize: 12, fontFamily: FONT.medium, color: C.textSub, textAlign: 'center', marginBottom: 8 },
  ...sharedField,

  root: { flex: 1, backgroundColor: C.white },

  header: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 16, paddingVertical: 14,
  },
  backRow: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 18, marginLeft: -6 },
  headerTitle: { flex: 1, fontSize: 15, fontFamily: FONT.bold, color: '#ffffff' },
  headerSubtitle: { fontSize: 11, color: '#ffffff', marginTop: 1, fontFamily: FONT.regular },

  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 40 },

  section: { marginBottom: 20 },
  fieldHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  moreToggleText: { fontSize: 12, fontFamily: FONT.bold, color: C.primary },

    editorBox: { borderWidth: 1, borderColor: C.fieldBorder, borderRadius: 8, overflow: 'hidden', backgroundColor: C.white },
  richToolbar: { backgroundColor: C.white, height: 42, borderBottomWidth: 1, borderBottomColor: C.fieldBorder },
   editorBox: { borderWidth: 1, borderColor: C.fieldBorder, borderRadius: 8, overflow: 'hidden', backgroundColor: C.white },
   richEditor: { minHeight: 60, backgroundColor: C.white },
  richEditorExpanded: { minHeight: 140 },
  richEditorInner: { backgroundColor: C.white, color: C.textBody, placeholderColor: C.neutral400, contentCSSText: 'font-size: 13px; font-family: sans-serif; padding: 10px;' },
});

// ── Web Styles ─────────────────────────────────────────────────────────────────
const ws = StyleSheet.create({
  ...sharedField,

  root: { flex: 1, backgroundColor: C.bg, minHeight: '100vh' },

  topBar: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 8, paddingVertical: 10,
    backgroundColor: '#ffffff', borderBottomWidth: 1, borderBottomColor: C.headerBorder,
  },
  topBarCompact: { paddingHorizontal: 8 },
  backBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  topBarTitle: { fontSize: 15, fontFamily: FONT.bold, color: C.textMain },
  topBarTitleCompact: { flexShrink: 1 },

  scroll: { flex: 1 },
  scrollContent: { paddingBottom: 60, alignItems: 'center' },
  innerWrap: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingTop: 24, paddingHorizontal: 16 },

  section: { marginBottom: 22 },
  input: {
    minHeight: 48, borderWidth: 1, borderColor: C.fieldBorder, borderRadius: 8,
    backgroundColor: C.white, paddingHorizontal: 12, paddingVertical: 14, fontSize: 13, color: C.textBody,
  },
  inputMulti: {
    minHeight: 140, borderWidth: 1, borderColor: C.fieldBorder, borderRadius: 8,
    backgroundColor: C.white, paddingHorizontal: 12, paddingVertical: 14, fontSize: 13, color: C.textBody,
  },

  footerRow: { flexDirection: 'row', alignItems: 'stretch', gap: 12, marginTop: 10, marginBottom: 20 },
  cancelBtn: { flex: 1, borderWidth: 1.5, borderColor: C.primary, borderRadius: 100, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },
  cancelBtnText: { color: C.primary, fontFamily: FONT.bold, fontSize: 14 },
  // ✅ Web par footerRow ke andar is TouchableOpacity ko flex:1 na hone ki wajah se ye
  // Cancel button jitni width nahi le raha tha (sirf apne content jitna simat gaya tha).
  // flex:1 ab ISI wrapper par hai — LinearGradient andar-se-andar khud stretch ho jaata hai.
  submitBtnWrap: { flex: 1 },
  submitBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: C.primary, borderRadius: 100, paddingVertical: 13,
  },
});
