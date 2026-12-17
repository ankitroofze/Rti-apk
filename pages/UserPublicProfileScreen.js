import NameWithTick from '../components/NameWithTick';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, BackHandler, Clipboard, Image, ImageBackground, KeyboardAvoidingView, Linking, Modal,
  Platform, RefreshControl, ScrollView, Share, StatusBar, Text, TextInput,
  TouchableOpacity, TouchableWithoutFeedback, useWindowDimensions, View,
} from 'react-native';
import { AuthAPI } from '../auth/ClientAPI/AuthApi';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather, MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import ProfileAvatar from '../components/ProfileAvatar';
import ReportModal from '../components/ReportModal';
import AutoIdCardPreview from '../components/IdCardPreview';
import AutoIdCardBackPreview from '../components/IdCardBackPreview';
import ScaledCard from '../components/ScaledCard';
import AutoAppointmentLetterPreview from '../components/AppointmentLetterPreview';
import { hasPublicDocumentSource, getProfileTier, generateMemberId, getSubscriptionName, resolveAreaText, cleanRoleNames, pickPhoneNumber, safeName } from '../utils/profileHelpers';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { buildIdCardFrontAndBackHtml, buildAppointmentLetterHtml } from '../utils/documentGenerator';
import { cardFromProfile } from '../utils/idCardService';
import { useToast } from '../components/ui/ToastProvider';
import { loginMessage } from '../utils/loginMessages';
import VerifiedBadge from '../components/VerifiedBadge';
import VideoPreview from '../components/VideoPreview';
import { UserStore } from '../store/UserStore';
import { showFollowSparkle } from '../utils/followSparkle';
import { getEngagement, publishEngagement, defaultApplyEngagement, useEngagementSync, persistLikedLocal } from '../utils/newsEngagementStore';
import useLiveRefresh from '../utils/useLiveRefresh';
import ProfileContentTabs from '../components/ProfileContentTabs';
import PostMenuButton from '../components/PostMenuButton';
import DocumentThumb, { getPostFile, isImageFile } from '../components/DocumentThumb';
import { CONTENT_TABS, getPostKind } from '../components/profileContent';
import { getProfilePhotoUri, resolveMediaUrl } from '../utils/storyHelpers';
import { useTheme } from '../contexts/ThemeContext';
import { isIdbMediaUri, resolveIdbMediaUriToObjectUrl } from '../utils/webMediaStore';
import styles from '../styles/UserPublicProfileStyles';
import ProfileStyles from '../styles/ProfileStyles';
import {
  applyEditedCommentsToTree,
  clearEditedComment,
  deleteCommentFromTree,
  findCommentNodeInTree,
  refreshRepliesOnly,
  insertReplyInTree,
  toggleCommentLikeInTree,
  recordEditedComment,
  updateCommentTextInTree,
} from '../utils/commentPersistence';

// Red header image ko poore header me fill karne ke liye
const RED_HEADER_IMG = {
  position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
  width: '100%', height: '100%', resizeMode: 'cover',
};


// ── Helpers ────────────────────────────────────────────────────────────────────

const withTimeout = (promise, ms = 7000, fallback = null) =>
  Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);

function useResolvedUri(rawUri) {
  const [resolved, setResolved] = useState(() => {
    if (!rawUri || isIdbMediaUri(rawUri)) return null;
    return rawUri;
  });
  useEffect(() => {
    let alive = true;
    let objectUrl = null;
    if (!rawUri) { setResolved(null); return; }
    if (!isIdbMediaUri(rawUri)) { setResolved(rawUri); return; }
    resolveIdbMediaUriToObjectUrl(rawUri).then((url) => {
      if (!alive) { if (url) { try { URL.revokeObjectURL(url); } catch {} } return; }
      objectUrl = url;
      setResolved(url || null);
    }).catch(() => { if (alive) setResolved(null); });
    return () => {
      alive = false;
      try { if (objectUrl) URL.revokeObjectURL(objectUrl); } catch {}
    };
  }, [rawUri]);
  return resolved;
}

function PostCardImage({ rawUri, style, resizeMode = 'cover', natural = false }) {
  const resolved = useResolvedUri(rawUri);
  const [error, setError] = useState(false);
  const [ratio, setRatio] = useState(null);

  useEffect(() => { setError(false); setRatio(null); }, [rawUri]);

  // natural=true: image apne asli ratio me poori dikhe (crop nahi)
  useEffect(() => {
    if (!natural || !resolved) return undefined;
    let alive = true;
    try {
      Image.getSize(resolved, (w, h) => { if (alive && w > 0 && h > 0) setRatio(w / h); }, () => {});
    } catch (_) { /* ignore */ }
    return () => { alive = false; };
  }, [natural, resolved]);

  if (!resolved || error) {
    return (
      <View style={[style, { backgroundColor: '#f1f5f9', alignItems: 'center', justifyContent: 'center' }]}>
        <Feather name="image" size={22} color="#cbd5e1" />
      </View>
    );
  }
  if (natural) {
    const r = Math.min(2, Math.max(0.75, ratio || 16 / 9));
    return (
      <View style={[style, { height: undefined, aspectRatio: r, backgroundColor: '#0f172a', overflow: 'hidden' }]}>
        <Image
          source={{ uri: resolved }}
          style={{ width: '100%', height: '100%' }}
          resizeMode="contain"
          onError={() => setError(true)}
        />
      </View>
    );
  }
  return (
    <Image
      source={{ uri: resolved }}
      style={style}
      resizeMode={resizeMode}
      onError={() => setError(true)}
    />
  );
}

function stripHtml(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function formatAccountAge(joinDate) {
  if (!joinDate) return '';
  const ts = new Date(joinDate).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffDays = Math.max(0, Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24)));
  const years = Math.floor(diffDays / 365);
  if (years >= 1) return `${years}y`;
  const months = Math.floor(diffDays / 30);
  if (months >= 1) return `${months}mo`;
  return `${Math.max(1, diffDays)}d`;
}

function getNumericCount(value) {
  if (Array.isArray(value)) return value.length;
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

function roleLabelToEnglish(role = '') {
  const v = String(role || '').toLowerCase();
  if (v === 'reporter') return 'Reporter';
  if (v === 'editor') return 'Editor';
  if (v === 'admin') return 'Admin';
  return '';
}

const ORANGE = '#FF9967';
// Referral code ka color (label black rahega, sirf code red)
const REFERRAL_RED = '#DC2626';

// ── Modals ─────────────────────────────────────────────────────────────────────

const ProfileImageModal = ({ visible, imageUri, name, onClose }) => (
  <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
    <StatusBar backgroundColor="rgba(0,0,0,0.95)" barStyle="light-content" />
    <TouchableWithoutFeedback onPress={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', justifyContent: 'center', alignItems: 'center' }}>
        <TouchableOpacity onPress={onClose} style={{ position: 'absolute', top: 50, right: 20, zIndex: 10, backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 20, padding: 8 }} activeOpacity={0.8}>
          <Feather name="x" size={22} color="#ffffff" />
        </TouchableOpacity>
        {name ? <Text style={{ color: '#ffffff', fontSize: 16, fontWeight: '600', marginBottom: 20, letterSpacing: 0.3 }}>{name}</Text> : null}
        <TouchableWithoutFeedback>
          <ProfileAvatar uri={imageUri} size={360} iconSize={132} style={{ borderWidth: 3, borderColor: 'rgba(255,255,255,0.3)' }} placeholderStyle={{ borderWidth: 3, borderColor: 'rgba(255,255,255,0.3)', backgroundColor: 'rgba(255,255,255,0.08)' }} iconColor="#ffffff" />
        </TouchableWithoutFeedback>
      </View>
    </TouchableWithoutFeedback>
  </Modal>
);

// ── Profile share sheet: WhatsApp / Facebook / Telegram / X / Email / Copy / More ──────────────
// NOTE: web par profile ka public link yahan se banta hai. Agar aapka web route alag ho to
// sirf neeche ke 2 constants badal do.
const PROFILE_SHARE_BASE = (process.env.EXPO_PUBLIC_SITE_URL || 'https://uat.bhartiyamahitiadhikar.com').replace(/\/+$/, '');
const PROFILE_SHARE_PATH = '/UserPublicProfile';

const ShareProfileSheet = ({ visible, onClose, name, url, message, onCopy, onMore }) => {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const text = encodeURIComponent(message);
  const link = encodeURIComponent(url);
  const open = (target) => { onClose?.(); Linking.openURL(target).catch(() => {}); };
  const options = [
    { key: 'wa', label: 'WhatsApp', icon: 'whatsapp', color: '#25D366', onPress: () => open(`https://wa.me/?text=${text}`) },
    { key: 'fb', label: 'Facebook', icon: 'facebook', color: '#1877F2', onPress: () => open(`https://www.facebook.com/sharer/sharer.php?u=${link}`) },
    { key: 'tg', label: 'Telegram', icon: 'telegram', color: '#229ED9', onPress: () => open(`https://t.me/share/url?url=${link}&text=${encodeURIComponent(name + ' on RTI News')}`) },
    { key: 'x', label: 'X', icon: 'twitter', color: '#0f172a', onPress: () => open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(name + ' on RTI News')}&url=${link}`) },
    { key: 'mail', label: 'Email', icon: 'email-outline', color: '#EA4335', onPress: () => open(`mailto:?subject=${encodeURIComponent(name + ' - RTI News')}&body=${text}`) },
    { key: 'copy', label: 'Copy Link', icon: 'link-variant', color: ORANGE, onPress: () => { onClose?.(); onCopy?.(); } },
    { key: 'more', label: 'More', icon: 'share-variant', color: '#64748b', onPress: () => { onClose?.(); onMore?.(); } },
  ];
  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <TouchableWithoutFeedback onPress={onClose}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end', alignItems: 'center' }}>
          <TouchableWithoutFeedback>
            <View style={{ width: '100%', maxWidth: 520, backgroundColor: nativeDark ? theme.card : '#ffffff', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 12, paddingBottom: Platform.OS === 'ios' ? 36 : 24 }}>
              <View style={{ width: 40, height: 4, backgroundColor: '#e2e8f0', borderRadius: 2, alignSelf: 'center', marginBottom: 14 }} />
              <Text style={{ fontSize: 16, fontWeight: '800', color: nativeDark ? theme.text : '#0f172a', textAlign: 'center' }}>Share Profile</Text>
              <Text style={{ fontSize: 12, color: nativeDark ? theme.textSecondary : '#64748b', textAlign: 'center', marginTop: 2, marginBottom: 14, paddingHorizontal: 24 }} numberOfLines={1}>{name}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12 }}>
                {options.map((o) => (
                  <TouchableOpacity key={o.key} onPress={o.onPress} activeOpacity={0.75} style={{ width: '25%', alignItems: 'center', paddingVertical: 12 }}>
                    <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: o.color, justifyContent: 'center', alignItems: 'center' }}>
                      <MaterialCommunityIcons name={o.icon} size={26} color="#ffffff" />
                    </View>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: nativeDark ? theme.text : '#334155', marginTop: 6 }} numberOfLines={1}>{o.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity onPress={onClose} activeOpacity={0.7} style={{ paddingVertical: 14, alignItems: 'center', marginTop: 4 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: nativeDark ? theme.textSecondary : '#64748b' }}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </TouchableWithoutFeedback>
        </View>
      </TouchableWithoutFeedback>
    </Modal>
  );
};

const ProfileMenuSheet = ({ visible, anchor, onClose, onCopyLink, onReport, onBlock }) => {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  if (Platform.OS === 'web' || anchor) {
    const top = anchor?.top ?? 80;
    const left = anchor?.left ?? 80;
    return (
      <Modal visible={visible} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
        <TouchableWithoutFeedback onPress={onClose}>
          <View style={{ flex: 1, backgroundColor: 'transparent' }}>
            <TouchableWithoutFeedback>
              <View
                style={{
                  position: 'absolute',
                  top,
                  left,
                  width: 210,
                  backgroundColor: nativeDark ? theme.card : '#ffffff',
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: nativeDark ? theme.cardBorder : '#e2e8f0',
                  paddingVertical: 4,
                  ...Platform.select({
                    web: { boxShadow: '0 8px 24px rgba(15, 23, 42, 0.14)' },
                    default: { elevation: 12 },
                  }),
                }}
              >
                <TouchableOpacity
                  onPress={onCopyLink}
                  activeOpacity={0.8}
                  style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 14, gap: 10 }}
                >
                  <Feather name="link" size={16} color={ORANGE} />
                  <Text style={{ fontSize: 13.5, fontWeight: '600', color: nativeDark ? theme.text : '#0f172a' }}>Copy Profile Link</Text>
                </TouchableOpacity>
                <View style={{ height: 1, backgroundColor: nativeDark ? theme.border : '#f1f5f9' }} />
                <TouchableOpacity
                  onPress={onReport}
                  activeOpacity={0.8}
                  style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 14, gap: 10 }}
                >
                  <Feather name="flag" size={16} color="#f97316" />
                  <Text style={{ fontSize: 13.5, fontWeight: '600', color: nativeDark ? theme.text : '#0f172a' }}>Report account</Text>
                </TouchableOpacity>
                <View style={{ height: 1, backgroundColor: nativeDark ? theme.border : '#f1f5f9' }} />
                <TouchableOpacity
                  onPress={onBlock}
                  activeOpacity={0.8}
                  style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 14, gap: 10 }}
                >
                  <Feather name="slash" size={16} color="#ef4444" />
                  <Text style={{ fontSize: 13.5, fontWeight: '600', color: '#ef4444' }}>Block</Text>
                </TouchableOpacity>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    );
  }

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <TouchableWithoutFeedback onPress={onClose}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
          <TouchableWithoutFeedback>
            <View style={{ backgroundColor: nativeDark ? theme.card : '#ffffff', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 12, paddingBottom: Platform.OS === 'ios' ? 36 : 24 }}>
              <View style={{ width: 40, height: 4, backgroundColor: '#e2e8f0', borderRadius: 2, alignSelf: 'center', marginBottom: 16 }} />
              <TouchableOpacity onPress={onCopyLink} activeOpacity={0.7} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 16, paddingHorizontal: 24, gap: 16 }}>
                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: nativeDark ? theme.inputBg : '#FFF0E6', justifyContent: 'center', alignItems: 'center' }}><Feather name="link" size={18} color={ORANGE} /></View>
                <View><Text style={{ fontSize: 15, fontWeight: '600', color: nativeDark ? theme.text : '#0f172a' }}>Copy Profile Link</Text><Text style={{ fontSize: 12, color: nativeDark ? theme.textSecondary : '#64748b', marginTop: 2 }}>Share this profile with others</Text></View>
              </TouchableOpacity>
              <View style={{ height: 1, backgroundColor: nativeDark ? theme.border : '#f1f5f9', marginHorizontal: 24 }} />
              <TouchableOpacity onPress={onReport} activeOpacity={0.7} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 16, paddingHorizontal: 24, gap: 16 }}>
                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: nativeDark ? theme.inputBg : '#fff7ed', justifyContent: 'center', alignItems: 'center' }}><Feather name="flag" size={18} color="#f97316" /></View>
                <View><Text style={{ fontSize: 15, fontWeight: '600', color: nativeDark ? theme.text : '#0f172a' }}>Report account</Text><Text style={{ fontSize: 12, color: nativeDark ? theme.textSecondary : '#64748b', marginTop: 2 }}>Report this account for review</Text></View>
              </TouchableOpacity>
              <View style={{ height: 1, backgroundColor: nativeDark ? theme.border : '#f1f5f9', marginHorizontal: 24 }} />
              <TouchableOpacity onPress={onBlock} activeOpacity={0.7} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 16, paddingHorizontal: 24, gap: 16 }}>
                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: nativeDark ? theme.inputBg : '#fff1f2', justifyContent: 'center', alignItems: 'center' }}><Feather name="slash" size={18} color="#ef4444" /></View>
                <View><Text style={{ fontSize: 15, fontWeight: '600', color: '#ef4444' }}>Block</Text><Text style={{ fontSize: 12, color: nativeDark ? theme.textSecondary : '#64748b', marginTop: 2 }}>Block this user from your feed</Text></View>
              </TouchableOpacity>
              <View style={{ height: 8, backgroundColor: nativeDark ? theme.pageBg : '#f8fafc', marginTop: 8 }} />
              <TouchableOpacity onPress={onClose} activeOpacity={0.7} style={{ paddingVertical: 16, alignItems: 'center' }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: nativeDark ? theme.textSecondary : '#64748b' }}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </TouchableWithoutFeedback>
        </View>
      </TouchableWithoutFeedback>
    </Modal>
  );
};

const BlockConfirmModal = ({ visible, name, onCancel, onConfirm }) => {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
        <View style={{ width: '100%', maxWidth: 360, backgroundColor: nativeDark ? theme.card : '#ffffff', borderRadius: 16, padding: 24, borderWidth: nativeDark ? 1 : 0, borderColor: theme.cardBorder }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: nativeDark ? theme.text : '#0f172a', marginBottom: 8 }}>Block User</Text>
          <Text style={{ fontSize: 14, color: nativeDark ? theme.textSecondary : '#475569', marginBottom: 20 }}>{`Are you sure you want to block "${name}"?`}</Text>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <TouchableOpacity onPress={onCancel} activeOpacity={0.75} style={{ flex: 1, paddingVertical: 12, borderRadius: 10, borderWidth: 1, borderColor: nativeDark ? theme.cardBorder : '#e2e8f0', alignItems: 'center' }}>
              <Text style={{ fontSize: 14, fontWeight: '600', color: nativeDark ? theme.text : '#334155' }}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={onConfirm} activeOpacity={0.75} style={{ flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: '#ef4444', alignItems: 'center' }}>
              <Text style={{ fontSize: 14, fontWeight: '600', color: '#ffffff' }}>Block</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const COLLAPSE_CHAR_LIMIT = 180;
const ExpandableDescription = ({ text }) => {
  const [expanded, setExpanded] = useState(false);
  const cleaned = String(text || '').trim();
  const isLong = cleaned.length > COLLAPSE_CHAR_LIMIT;
  if (!cleaned) return null;
  const displayText = (!isLong || expanded) ? cleaned : cleaned.slice(0, COLLAPSE_CHAR_LIMIT).trimEnd();
  return (
    <View style={styles.expandableContainer}>
      <Text style={styles.feedDescription}>
        {displayText}
        {isLong && !expanded ? (
          <Text onPress={() => setExpanded(true)} style={{ color: ORANGE, fontWeight: '600', fontSize: 13 }}>
            {'... '}<Text style={{ color: ORANGE, fontWeight: '600', fontSize: 13 }}>more</Text>
          </Text>
        ) : null}
      </Text>
      {isLong && expanded ? (
        <TouchableOpacity onPress={() => setExpanded(false)} activeOpacity={0.7} style={{ marginTop: 2 }}>
          <Text style={{ color: ORANGE, fontWeight: '600', fontSize: 13 }}>less</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

// ── Screen ─────────────────────────────────────────────────────────────────────

export default function UserPublicProfileScreen({ route, navigation }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const { showToast } = useToast();
  // showToast ki identity har toast ke baad badal sakti hai — usse effect dobara chalta tha,
  // stale backend data aata tha aur followers count achanak 0 ho jata tha. Ref se stable rakho.
  const showToastRef = useRef(showToast);
  useEffect(() => { showToastRef.current = showToast; }, [showToast]);
  const { email, author, userId } = route?.params || {};
  const cleanId = (s) => (s == null || s === '' || String(s) === 'null' || String(s) === 'undefined') ? null : String(s);
  const cleanUserId = cleanId(userId);
  const safeAuthor = (author && typeof author === 'object') ? author : null;

  // ── Responsive width detection ─────────────────────────────────────────────
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const resolvedEmail = useMemo(
    () => (email ? String(email).trim().toLowerCase() : ''),
    [email]
  );

  // ✅ SPEED: route params se author mila hai to turant 0ms render karo (blank loader flash nahi)
  const [profile, setProfile] = useState(() => {
    if (safeAuthor) {
      return {
        ...safeAuthor,
        id: cleanId(safeAuthor.id) || cleanId(safeAuthor.author_id) || cleanUserId || null,
        name: safeAuthor.name || safeAuthor.author_name || safeAuthor.createdByName || '',
        avatar: safeAuthor.avatar || safeAuthor.profile_image || safeAuthor.author_profile_image || null,
        profile_image: safeAuthor.profile_image || safeAuthor.author_profile_image || safeAuthor.avatar || null,
        seat_name: safeAuthor.seat_name || safeAuthor.author_seat_name || safeAuthor.state_seat?.seat_name || '',
      };
    }
    return null;
  });
  const [loading, setLoading] = useState(() => !safeAuthor);
  const [posts, setPosts] = useState([]);
  // ✅ Silent reload trigger — screen par wapas aane / app foreground / har 45 sec par bump hota hai
  const [refreshTick, setRefreshTick] = useState(0);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const handlePullToRefresh = useCallback(async () => {
    setPullRefreshing(true);
    AuthAPI.clearApiGetCache?.('/news');
    AuthAPI.clearApiGetCache?.('/my-news');
    AuthAPI.clearApiGetCache?.('/profile');
    AuthAPI.clearApiGetCache?.('/comments');
    setRefreshTick((t) => t + 1);
    setTimeout(() => setPullRefreshing(false), 800);
  }, []);
  const [activeTab, setActiveTab] = useState('posts');
  const [gridView, setGridView] = useState(true);

  // ── Viewer / Current User ──────────────────────────────────────────────────
  const cachedMe = UserStore.getCachedCurrentUser?.();
  const [viewerEmail, setViewerEmail] = useState(() => String(cachedMe?.email || '').trim().toLowerCase());
  const [viewerId, setViewerId] = useState(() => cachedMe?.id ?? cachedMe?.user_id ?? '');
  const viewerEmailRef = useRef(viewerEmail);
  viewerEmailRef.current = viewerEmail;

  const profileEmailLc = String(resolvedEmail || profile?.email || '').trim().toLowerCase();
  const profileIdStr = String(userId ?? profile?.id ?? '').trim();
  const isOwnProfile = Boolean(
    (viewerEmail && profileEmailLc && viewerEmail === profileEmailLc)
    || (viewerId && profileIdStr && viewerId === profileIdStr)
  );

  // ── Follow states ──────────────────────────────────────────────────────────
  const [isFollowing, setIsFollowing] = useState(() => {
    return UserStore.checkIsFollowingSync?.(email, cleanUserId) ?? false;
  });
  const [followLoading, setFollowLoading] = useState(false);
  const [followStats, setFollowStats] = useState({ followers: 0, following: 0 });
  const [followLists, setFollowLists] = useState({ followers: [], following: [] });
  const [followModalType, setFollowModalType] = useState('');
  const [followModalLoading, setFollowModalLoading] = useState(false);
  const [followModalError, setFollowModalError] = useState('');
  const followListRequestRef = useRef(0);
  const [followOverrides, setFollowOverrides] = useState({});
  const [followActionInFlightId, setFollowActionInFlightId] = useState(null);

  useEffect(() => {
    const unsub = UserStore.subscribeFollowState((payload) => {
      if (!payload) return;
      const keyId = payload.id != null ? String(payload.id).trim() : '';
      const keyEmail = String(payload.email || '').trim().toLowerCase();
      setFollowOverrides((prev) => {
        const next = { ...prev };
        if (keyId) next[keyId] = payload.isFollowing;
        if (keyEmail) next[keyEmail] = payload.isFollowing;
        return next;
      });
    });
    return unsub;
  }, []);

  const openFollowListModal = useCallback(async (type) => {
    const requestId = ++followListRequestRef.current;
    setFollowModalType(type);
    setFollowModalError('');
    setFollowModalLoading(true);
    if (viewerEmailRef.current || viewerId) UserStore.prefetchMyFollowing().catch(() => {});
    let targetId = cleanUserId || cleanId(profile?.id) || cleanId(safeAuthor?.id) || cleanId(safeAuthor?.author_id) || cleanId(safeAuthor?.user_id) || null;
    if (!targetId && resolvedEmail) {
      targetId = await UserStore.resolveUserIdByEmail(resolvedEmail).catch(() => null);
    }
    if (!targetId && isOwnProfile) {
      targetId = viewerId;
    }

    try {
      if (requestId !== followListRequestRef.current) return;
      if (!targetId && !isOwnProfile) {
        setFollowModalError('Unable to identify this profile.');
        return;
      }
      const res = type === 'followers'
        ? await AuthAPI.getFollowersApi(isOwnProfile ? undefined : targetId, { skipCache: true })
        : await AuthAPI.getFollowingApi(isOwnProfile ? undefined : targetId, { skipCache: true });
      if (requestId !== followListRequestRef.current) return;

      const embeddedList = Array.isArray(profile?.[type]) ? profile[type] : null;
      const list = res?.ok ? res.list : embeddedList;
      if (Array.isArray(list)) {
        const normList = list.filter((user) => user && typeof user === 'object').map((u) => {
          const rawUser = u.user || u;
          const fn = [rawUser.firstname, rawUser.lastname].filter(Boolean).join(' ').trim();
          return {
            ...rawUser,
            id: rawUser.id ?? rawUser.user_id ?? null,
            name: fn || rawUser.name || rawUser.username || 'User',
            email: String(rawUser.email || rawUser.user_email || '').trim().toLowerCase(),
            profile_image: getProfilePhotoUri(rawUser),
          };
        });
        setFollowLists((prev) => ({
          ...prev,
          [type]: normList,
        }));
        const count = res?.ok ? res.count : profile?.[`${type}_count`];
        setFollowStats((prev) => ({ ...prev, [type]: count == null ? Math.max(prev[type] || 0, normList.length) : getNumericCount(count) }));
      } else {
        setFollowModalError(res?.message || 'Unable to load this list.');
      }
    } catch (err) {
      console.error('Error fetching follow list:', err);
      if (requestId === followListRequestRef.current) setFollowModalError('Unable to load this list.');
    } finally {
      if (requestId === followListRequestRef.current) setFollowModalLoading(false);
    }
  }, [cleanUserId, profile, safeAuthor, resolvedEmail, isOwnProfile, viewerId]);

  const handleToggleFollowUser = useCallback(async (targetUser, currentlyFollowing, event) => {
    const followButton = event?.currentTarget;
    let curEmail = viewerEmailRef.current;
    if (!curEmail) {
      const activeMe = await UserStore.getCurrentUser().catch(() => null);
      curEmail = String(activeMe?.email || '').trim().toLowerCase();
      if (curEmail) {
        viewerEmailRef.current = curEmail;
        setViewerEmail(curEmail);
        setViewerId(activeMe?.id ?? activeMe?.user_id ?? '');
      }
    }
    if (!curEmail) {
      showToast(loginMessage('follow'), 'info');
      return;
    }

    const targetId = targetUser?.id ?? targetUser?.user_id;
    const targetEmail = targetUser?.email;
    const key = String(targetId ?? targetEmail);
    if (!key) return;

    if (followActionInFlightId) return;
    setFollowActionInFlightId(key);

    const nextFollowing = !currentlyFollowing;
    setFollowOverrides((prev) => {
      const next = { ...prev };
      if (targetId) next[String(targetId)] = nextFollowing;
      if (targetEmail) next[String(targetEmail).toLowerCase()] = nextFollowing;
      return next;
    });

    try {
      if (currentlyFollowing) {
        // UNFOLLOW: viewer unfollows targetUser from viewer's own account
        const res = await UserStore.unfollowUser(targetEmail, targetId);
        if (res && res.ok === false) {
          setFollowOverrides((prev) => {
            const next = { ...prev };
            if (targetId) next[String(targetId)] = true;
            if (targetEmail) next[String(targetEmail).toLowerCase()] = true;
            return next;
          });
          showToast(res?.message || 'Unable to unfollow user.', 'error');
        } else {
          if (isOwnProfile) {
            setFollowLists((prev) => ({ ...prev, following: prev.following.filter((user) => user !== targetUser) }));
            setFollowStats((prev) => ({
              ...prev,
              following: Math.max(0, (Number(prev.following) || 1) - 1),
            }));
          }
        }
      } else {
        // FOLLOW: viewer follows targetUser from viewer's own account
        const res = await UserStore.followUser(targetEmail, targetId);
        if (res && res.ok === false) {
          setFollowOverrides((prev) => {
            const next = { ...prev };
            if (targetId) next[String(targetId)] = false;
            if (targetEmail) next[String(targetEmail).toLowerCase()] = false;
            return next;
          });
          showToast(res?.message || 'Unable to follow user.', 'error');
        } else {
          if (res?.ok) showFollowSparkle(followButton);
          if (isOwnProfile) {
            setFollowLists((prev) => ({ ...prev, following: [targetUser, ...prev.following.filter((user) => user !== targetUser)] }));
            setFollowStats((prev) => ({
              ...prev,
              following: (Number(prev.following) || 0) + 1,
            }));
          }
        }
      }
    } catch {
      setFollowOverrides((prev) => {
        const next = { ...prev };
        if (targetId) next[String(targetId)] = currentlyFollowing;
        if (targetEmail) next[String(targetEmail).toLowerCase()] = currentlyFollowing;
        return next;
      });
      showToast('Something went wrong. Please try again.', 'error');
    } finally {
      setFollowActionInFlightId(null);
    }
  }, [isOwnProfile, followActionInFlightId, showToast]);
  const selfFollowActionRef = useRef(false);
  const followActionInFlightRef = useRef(false);

  const [modalVisible, setModalVisible] = useState(false);
  const [blockConfirmVisible, setBlockConfirmVisible] = useState(false);
  const [modalImage, setModalImage] = useState('');
  const [modalName, setModalName] = useState('');
  const [menuVisible, setMenuVisible] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState(null);
  const topBarMoreRef = useRef(null);
  const cardMoreRef = useRef(null);

  const openProfileMenu = (targetRef) => {
    if (Platform.OS === 'web' && targetRef?.current?.measureInWindow) {
      targetRef.current.measureInWindow((x, y, w, h) => {
        const menuW = 210;
        const menuH = 130;
        const viewH = typeof window !== 'undefined' ? window.innerHeight : 800;
        const viewW = typeof window !== 'undefined' ? window.innerWidth : 1200;
        const openUp = y + h + menuH + 8 > viewH;
        setMenuAnchor({
          top: openUp ? Math.max(8, y - menuH - 4) : y + h + 4,
          left: Math.max(8, Math.min(x + w - menuW, viewW - menuW - 8)),
        });
        setMenuVisible(true);
      });
      return;
    }
    setMenuAnchor(null);
    setMenuVisible(true);
  };

  const closeProfileMenu = () => {
    setMenuVisible(false);
    setTimeout(() => setMenuAnchor(null), 250);
  };
  const [reportVisible, setReportVisible] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [contentTab, setContentTab] = useState('post'); // 'post' | 'reel' | 'ad' | 'ecom'

  const [commentModalVisible, setCommentModalVisible] = useState(false);
  const [activeCommentPostId, setActiveCommentPostId] = useState(null);
  const [activeComments, setActiveComments] = useState([]);
  const [commentText, setCommentText] = useState('');
  const [editingCommentId, setEditingCommentId] = useState(null);
  const [editingCommentText, setEditingCommentText] = useState('');
  const [replyingToCommentId, setReplyingToCommentId] = useState(null);
  const [replyText, setReplyText] = useState('');

  // ✅ Back action: seedha Home screen par navigate karo (user request)
  const handleBack = useCallback(() => {
    try {
      if (navigation?.navigate) {
        navigation.navigate('Home');
        return;
      }
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
        window.location.href = '/';
        return;
      }
      if (navigation?.canGoBack?.()) {
        navigation.goBack();
      }
    } catch {
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
        window.location.href = '/';
      }
    }
  }, [navigation]);

  // ✅ Android back hardware button handler
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBack();
      return true;
    });
    return () => sub.remove();
  }, [handleBack]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const user = await UserStore.getCurrentUser();
        if (!alive) return;
        setViewerEmail(String(user?.email || '').trim().toLowerCase());
        setViewerId(user?.id != null ? String(user.id).trim() : '');
      } catch { if (!alive) return; setViewerEmail(''); setViewerId(''); }
    })();
    return () => { alive = false; };
  }, []);

  // ── Plan fallback from the news feed ────────────────────────────────────────
  // ROOT CAUSE of "Common User": GET /profile/{id} (aur local cache) me kai baar subscription
  // plan hota hi nahi, jabki feed card ko plan /news list ke `author` object se milta hai.
  // Profile me plan na mile to usi feed data se is author ka plan utha lo.
  const [feedAuthorInfo, setFeedAuthorInfo] = useState(null);
  const [fallbackMobile, setFallbackMobile] = useState('');
  const [downloadingDoc, setDownloadingDoc] = useState(''); // 'id-card' | 'appointment-letter' | ''

  // ── Load profile + posts ────────────────────────────────────────────────────
  useEffect(() => {
    let active = true;
    // refreshTick > 0 => chupchap (silent) reload: loader / blank flash nahi, purana data tab tak dikhta rahe
    const silent = refreshTick > 0;
    (async () => {
      if (!silent && !profile) setLoading(true);

      let targetId = cleanUserId || cleanId(safeAuthor?.id) || cleanId(safeAuthor?.author_id) || cleanId(safeAuthor?.user_id) || cleanId(profile?.id) || null;
      const targetEmail = resolvedEmail || safeAuthor?.email || safeAuthor?.createdBy || null;

      if (!targetId && targetEmail) {
        targetId = await UserStore.resolveUserIdByEmail(targetEmail);
      }

      // ✅ SPEED: Priority 1 — Fetch critical profile and follow state first!
      const profilePromise = targetId
        ? withTimeout(UserStore.getPublicProfileById(targetId), 4000)
        : (targetEmail ? withTimeout(UserStore.getUser(targetEmail), 4000) : Promise.resolve(null));

      const followPromise = (targetEmail || targetId)
        ? withTimeout(UserStore.getFollowSummary(targetEmail, targetId), 4000)
        : Promise.resolve(null);

      const [userRes, followRes] = await Promise.allSettled([
        profilePromise,
        followPromise,
      ]);

      if (!active) return;

      let user = userRes.status === 'fulfilled' ? userRes.value : null;
      const summary = followRes.status === 'fulfilled' ? followRes.value : null;

      // Agar direct profile nahi mila lekin follow summary se resolvedId mila, full profile fetch karlo
      if (!user && summary?.resolvedId) {
        try {
          user = await withTimeout(UserStore.getPublicProfileById(summary.resolvedId), 3000);
        } catch { /* ignore */ }
      }

      if (!silent || user) {
        setProfile(user || author || null);
      }
      setLoading(false); // ✅ Profile header, name, avatar visible in < 300ms!

      const profileFollowers = getNumericCount(user?.followers_count ?? user?.followers ?? author?.followers_count ?? author?.followers ?? 0);
      const profileFollowing = getNumericCount(user?.following_count ?? user?.following ?? author?.following_count ?? author?.following ?? 0);

      if (active && !silent) {
        setFollowStats({
          followers: profileFollowers,
          following: profileFollowing,
        });
        const initialFollowers = Array.isArray(user?.followers) ? user.followers : [];
        const initialFollowing = Array.isArray(user?.following) ? user.following : [];
        if (initialFollowers.length || initialFollowing.length) {
          setFollowLists((prev) => ({
            followers: initialFollowers.length ? initialFollowers : (prev.followers || []),
            following: initialFollowing.length ? initialFollowing : (prev.following || []),
          }));
        }
      }

      if (active && (summary || !silent) && !(silent && followActionInFlightRef.current)) {
        const finalIsFollowing = typeof summary?.isFollowing === 'boolean'
          ? summary.isFollowing
          : (UserStore.checkIsFollowingSync?.(targetEmail, targetId) ?? isFollowing);
        setIsFollowing(Boolean(finalIsFollowing));

        if (summary) {
          setFollowLists((prev) => ({
            followers: summary.followersCount != null ? summary.followers : prev.followers,
            following: summary.followingCount != null ? summary.following : prev.following,
          }));
        }

        setFollowStats((prev) => ({
          followers: summary?.followersCount ?? prev.followers,
          following: summary?.followingCount ?? prev.following,
        }));
      }

      const isSelfTarget = Boolean(
        (viewerEmail && targetEmail && viewerEmail === String(targetEmail).trim().toLowerCase()) ||
        (viewerId && targetId && String(viewerId) === String(targetId).trim())
      );
      // ✅ SPEED: Priority 1 — Fetch author's primary posts first so the page renders fast (< 300ms)!
      const newsRes = await withTimeout(
        UserStore.getNewsFeedSummary({ skipBlockedUsers: true, feedType: isSelfTarget ? 'mine' : 'all', perPage: 50 }),
        4000
      ).catch(() => null);

      // ✅ SPEED: Priority 2 — Ads and Ecom fetched in background (instant if cached)
      const [adsRes, ecomRes] = await Promise.allSettled([
        withTimeout(UserStore.getActiveAdsFeed({ skipBlockedUsers: true }), 3000),
        withTimeout(UserStore.getMyEcomPosts({ email: targetEmail, id: targetId }), 3000),
      ]);

      if (!active) return;

      const newsFeed = newsRes;
      const publicAds = adsRes.status === 'fulfilled' ? (adsRes.value || []) : [];
      const ecomPosts = ecomRes.status === 'fulfilled' ? (ecomRes.value || []) : [];

      const allNewsItems = Array.isArray(newsFeed?.items) ? newsFeed.items : [];
      const effectiveId = String(userId ?? user?.id ?? author?.id ?? '').trim();
      const effectiveEmail = String(resolvedEmail || user?.email || author?.email || '').trim().toLowerCase();
      const authorName = String(user?.name || author?.name || author?.author_name || '').trim();
      const authorNmLower = authorName.toLowerCase();

      // Mobile fallback (ID card me Mo:- ke liye)
      const directPhone = pickPhoneNumber(user || {}) || pickPhoneNumber(author || {});
      if (directPhone) {
        setFallbackMobile(directPhone);
      } else {
        const hitPhone = allNewsItems.find((it) => {
          if (!pickPhoneNumber({ phone: it?.author_mobile })) return false;
          return (effectiveId && String(it.author_id ?? '') === effectiveId)
            || (effectiveEmail && String(it.createdBy || it.author_email || '').trim().toLowerCase() === effectiveEmail);
        });
        if (hitPhone) setFallbackMobile(pickPhoneNumber({ phone: hitPhone.author_mobile }));
      }

      // Subscription plan fallback agar profile me na ho
      const hasPlan = (o) => Boolean(o?.subscription_plan || o?.active_plan || o?.role_subscription_plan || o?.subscription);
      if (!hasPlan(user) && !hasPlan(author)) {
        const planItems = allNewsItems.filter((it) => it?.author_subscription_plan);
        let hitPlan = planItems.find((it) => (effectiveId && String(it.author_id ?? '') === effectiveId)
          || (effectiveEmail && String(it.createdBy || it.author_email || '').trim().toLowerCase() === effectiveEmail));
        if (!hitPlan && !effectiveId && !effectiveEmail && authorNmLower) {
          hitPlan = planItems.find((it) => String(it.author_name || '').trim().toLowerCase() === authorNmLower);
        }
        if (hitPlan) {
          setFeedAuthorInfo({
            plan: hitPlan.author_subscription_plan,
            type: hitPlan.author_subscription_type || '',
            isSub: Boolean(hitPlan.author_is_subscriber || hitPlan.author_is_premium),
          });
        }
      }

      const fromProfile = [
        ...(Array.isArray(user?.posts) ? user.posts : []),
        ...(Array.isArray(user?.news) ? user.news : []),
        ...(Array.isArray(user?.news_feed) ? user.news_feed : []),
      ];

      const fromFeed = allNewsItems.filter((it) => {
        const itemAuthorId = String(it?.author_id || it?.userId || '').trim();
        if (effectiveId && itemAuthorId && itemAuthorId === effectiveId) return true;
        const createdBy = String(it?.createdBy || it?.author_email || '').trim().toLowerCase();
        if (effectiveEmail && createdBy) return createdBy === effectiveEmail;
        if (!effectiveEmail && !effectiveId && authorName) {
          const itemAuthor = String(it?.author_name || it?.createdByName || it?.author || '').trim();
          return itemAuthor && itemAuthor.toLowerCase() === authorNmLower;
        }
        return false;
      });

      // Ads are public profile content too. Include both locally saved ads and
      // server ads so another user can see the advertiser's posts on profile.
      const localAds = Array.isArray(user?.ads)
        ? user.ads.map((ad) => ({ ...ad, owner_email: ad?.owner_email || user?.email || resolvedEmail }))
        : [];
      const profileAds = [...localAds, ...publicAds]
        .filter((ad) => {
          const owner = String(ad?.owner_email || ad?.createdBy || '').trim().toLowerCase();
          const adOwnerId = String(ad?.owner_id ?? ad?.user_id ?? '').trim();
          if (effectiveEmail && owner === effectiveEmail) return true;
          return Boolean(effectiveId && adOwnerId && adOwnerId === effectiveId);
        })
        .map((ad) => ({
          ...ad,
          ad_id: ad.id, // asli ad id (delete ke liye)
          id: String(ad.feed_id || `ad-${ad.id}`),
          isAd: true,
          title: ad.title || 'Sponsored Advertisement',
          description: ad.description || '',
          image: ad.image || ad.photo || '',
          images: ad.image || ad.photo ? [ad.image || ad.photo] : [],
          createdBy: ad.owner_email || resolvedEmail,
          author_name: ad.owner_name || user?.name || 'Advertiser',
          createdAt: ad.updated_at || ad.created_at || '',
          date: ad.updated_at || ad.created_at || '',
        }));

      // ✅ Ecom posts were already resolved in parallel above
      // ✅ Reels tab: apni profile ho to apni reels (type 2) bhi lao
      let ownReels = [];
      try {
        const viewer = await UserStore.getCurrentUser();
        const viewerEmailNow = String(viewer?.email || '').trim().toLowerCase();
        const viewerIdNow = viewer?.id != null ? String(viewer.id).trim() : '';
        const isSelf = Boolean((viewerEmailNow && effectiveEmail && viewerEmailNow === effectiveEmail) || (viewerIdNow && effectiveId && viewerIdNow === effectiveId));
        if (isSelf) {
          const reelSummary = await UserStore.getNewsFeedSummary({ type: 2, skipBlockedUsers: true });
          ownReels = Array.isArray(reelSummary?.items) ? reelSummary.items : [];
        }
      } catch { ownReels = []; }

      const merged = [...fromFeed, ...ownReels, ...fromProfile, ...profileAds, ...(Array.isArray(ecomPosts) ? ecomPosts : [])]
        .filter(Boolean)
        .filter((it, index, arr) => {
          const id = it?.id != null ? String(it.id) : '';
          if (!id) return arr.findIndex((x) => x === it) === index;
          return arr.findIndex((x) => x?.id != null && String(x.id) === id) === index;
        });

      // ✅ card / details / feed par abhi badla hua like-comment count server ke purane count se upar dikhe
      const mergedWithEngagement = merged.map((it) => {
        const eng = it && !it.isAd && !it.is_ad && !it.is_ecom ? getEngagement(it.id) : null;
        return eng ? defaultApplyEngagement(it, eng, viewerEmailRef.current) : it;
      });
      // silent reload me network fail hua (khaali list) to purani posts mat udao
      if (!silent || mergedWithEngagement.length) setPosts(mergedWithEngagement);
      setLoading(false);
    })();
    return () => { active = false; };
  // A profile may be opened with only userId (the following API does not
  // always provide email). Include it so moving between profiles reloads.
  }, [resolvedEmail, userId, author, refreshTick]);

  // ✅ LIVE REFRESH: post par like/comment, follow, ya naye post — wapas is screen par aate hi, app foreground par,
  // aur screen khuli rahe to har 45 sec me apne aap update (manual refresh nahi karna padega).
  useLiveRefresh(() => setRefreshTick((t) => t + 1), { intervalMs: 45000, skipFirstFocus: true });

  // ✅ FIX: is profile ke liye follow button + followers count ab app mein kahin
  // bhi (news card se bhi) follow/unfollow hote hi turant sync ho jayega.
  useEffect(() => {
    if (!resolvedEmail && userId == null) return undefined;
    const unsubscribe = UserStore.subscribeFollowState?.((payload) => {
      if (UserStore.matchesFollowTarget?.(payload, resolvedEmail, userId)) {
        setIsFollowing(Boolean(payload.isFollowing));
        if (!selfFollowActionRef.current) {
          setFollowStats((prev) => ({
            ...prev,
            followers: Math.max(0, Number(prev.followers || 0) + (payload.isFollowing ? 1 : -1)),
          }));
        }
      }
    });
    return () => { unsubscribe?.(); };
  }, [resolvedEmail, userId]);

  // ✅ LIVE SYNC: kisi bhi screen par is user ke post pe like / comment / share badle to yahan turant dikhe
  useEngagementSync(setPosts, (it, patch) => defaultApplyEngagement(it, patch, viewerEmailRef.current));
  // ── Derived profile values ──────────────────────────────────────────────────

  // Server profile (GET /profile/{id}) kai baar subscription_plan nahi bhejta, jabki feed
  // card ke paas plan hota hai -> profile "Common User" dikhata tha. Isliye plan na milne par
  // navigation `author` param aur is user ke posts (author_subscription_plan) se plan lo.
  const baseDisplay = profile || author || {};
  const _hasPlanInfo = (o) => Boolean(o?.subscription_plan || o?.active_plan || o?.role_subscription_plan || o?.subscription);
  const display = (() => {
    let resolved = baseDisplay;
    if (!_hasPlanInfo(resolved)) {
      const postsList = Array.isArray(posts) ? posts : [];
      const postWithPlan = postsList.find((p) => p?.author_subscription_plan);
      const fallbackPlan = author?.subscription_plan || author?.active_plan || postWithPlan?.author_subscription_plan || feedAuthorInfo?.plan || null;
      if (fallbackPlan) {
        const fallbackIsSub = Boolean(
          author?.is_subscribed || author?.author_is_subscriber || author?.author_is_premium || feedAuthorInfo?.isSub ||
          postsList.some((p) => p?.author_is_subscriber || p?.author_is_premium)
        );
        resolved = {
          ...resolved,
          subscription_plan: fallbackPlan,
          subscription_type: resolved?.subscription_type || author?.subscription_type || postWithPlan?.author_subscription_type || feedAuthorInfo?.type || '',
          is_subscribed: Boolean(resolved?.is_subscribed) || fallbackIsSub,
        };
      }
    }
    if (!resolved.has_blue_tick && (author?.has_blue_tick || author?.author_has_blue_tick || baseDisplay?.has_blue_tick || baseDisplay?.author_has_blue_tick)) {
      resolved = { ...resolved, has_blue_tick: true };
    }
    if (!resolved.is_premium && (author?.is_premium || author?.author_is_premium || baseDisplay?.is_premium || baseDisplay?.author_is_premium)) {
      resolved = { ...resolved, is_premium: true };
    }
    return resolved;
  })();
  const name = String(display?.name || display?.author_name || 'User').trim() || 'User';

  useEffect(() => {
    if (typeof document !== 'undefined' && name && name !== 'User') {
      document.title = `${name} | RTI News`;
    }
  }, [name]);
  const roleLabel = String(display?.role_label || display?.author_role_label || '').trim();
  const state = String(display?.state || display?.author_state || '').trim();
  const district = String(display?.district || display?.author_district || '').trim();
  const taluka = String(display?.taluka || display?.author_taluka || '').trim();
 const bio = String(display?.bio || '').trim();
  const rawReferralCode = String(display?.my_referral_code || display?.referral_code || '').trim();
    // Latest active Premium plan hamesha purane seat/role label se upar rahega
  const isVerified = Boolean(
    UserStore.hasBlueTick(display) ||
    display?.has_blue_tick ||
    display?.is_blue_tick ||
    display?.blue_tick ||
    display?.author_has_blue_tick ||
    author?.has_blue_tick ||
    author?.author_has_blue_tick ||
    (display?.is_premium && display?.is_subscriber !== false) ||
    (display?.author_is_premium && display?.author_is_subscriber !== false)
  );
  const _hasRoleTier = ['representative', 'executive', 'chief'].includes(getProfileTier({
    state_seat: display?.state_seat, seat_id: display?.seat_id, seat_name: display?.seat_name,
    role: display?.role || display?.author_role,
    subscription_plan: display?.subscription_plan,
  }).key);
  const latestIsPremium = isVerified && !_hasRoleTier;
  const seatName = latestIsPremium ? '' : String(display?.state_seat?.seat_name || display?.author_seat_name || '').trim();
  const seatId = latestIsPremium ? '' : String(display?.state_seat?.seat_id || display?.author_seat_id || '').trim();
  const roleId = latestIsPremium ? 'premium' : String(display?.role || display?.author_role || '').trim().toLowerCase();
  const _mapRoleId = (id) => { try { return UserStore.getSeatRoleNameForPlanRoleId?.(id) || ''; } catch { return ''; } };
  const purchasedRoleNames = cleanRoleNames(
    Array.isArray(display?.subscription_plan?.role_names) && display.subscription_plan.role_names.length
      ? display.subscription_plan.role_names
      : (display?.subscription_plan?.role_id_raw || display?.subscription_plan?.role_id || ''),
    _mapRoleId
  );
  // The purchased plan designation is the visible role.  Generic cached
  // labels (for example "Free Member") must not replace it.
  const rolePillText = latestIsPremium
    ? 'Premium User'
    : (purchasedRoleNames || roleLabelToEnglish(roleId) || roleLabel || seatName || (isVerified ? 'Premium User' : ''));
  const joinDate = String(display?.join_date || '').trim();
  const networkCount = (() => {
    const val = Number(display?.referral_count || 0);
    return isNaN(val) ? 0 : val;
  })();

  const baseFollowersCount = (() => {
    const val = getNumericCount(display?.followers_count ?? display?.followers ?? networkCount ?? 0);
    return isNaN(val) ? 0 : val;
  })();
  const followersCount = (() => {
    const fallback = baseFollowersCount;
    const val = followStats.followers !== undefined && followStats.followers !== null
      ? Number(followStats.followers)
      : fallback;
    return Number.isFinite(val) ? val : fallback;
  })();
  const followingCount = (() => {
    const fallback = getNumericCount(display?.following_count ?? display?.following ?? 0);
    const val = followStats.following !== undefined && followStats.following !== null
      ? Number(followStats.following)
      : fallback;
    return Number.isFinite(val) ? val : fallback;
  })();
  const locationLine = [taluka, district, state].filter(Boolean).join(', ');
  const accountAge = formatAccountAge(joinDate);

  const safePhotoUri = getProfilePhotoUri(display) || getProfilePhotoUri(author);
  const resolvedProfilePhoto = useResolvedUri(safePhotoUri || null);
  const documentProfile = { ...display, profile_image: safePhotoUri };
  const isSubscribedProfile = Boolean(
    display?.is_subscribed || display?.author_is_subscribed || ['basic', 'pro', 'premium'].includes(roleId)
  );
  // Role Based Profile Look — jis user ka profile visit ho raha hai, USKA tier
  // (color/background) yahan se decide hota hai — visitor ko humesha profile
  // owner ka role-color he dikhega, chahe visitor khud kisi bhi role ka ho.
  const profileTier = getProfileTier({
    state_seat: latestIsPremium ? null : (display?.state_seat || { seat_id: seatId, seat_name: seatName }),
    role: latestIsPremium ? 'premium' : (display?.role || display?.author_role),
    subscription_type: latestIsPremium ? 'premium' : (display?.subscription_type || display?.author_subscription_type),
    subscription_plan: display?.subscription_plan,
    has_blue_tick: isVerified,
    is_subscribed: isSubscribedProfile,
  });
  const pillTheme = { bg: `${profileTier.accent}1F`, border: profileTier.accent, text: profileTier.accent };
  // Role/seat wale user ka pill uske seat ka naam dikhata hai (jaise "State Bureau Chief"),
  // baaki tiers me Common User / Premium User / Verified User.
  const tierPillLabel = (['representative', 'executive', 'chief'].includes(profileTier.key) && seatName) ? seatName : profileTier.label;
  // Badge/pill me SUBSCRIPTION ka naam dikhao (role tiers ke liye) — seat_name (jagah ka naam) nahi.
  const isRoleTier = ['representative', 'executive', 'chief'].includes(profileTier.key);
  // Premium / Verified tier me bhi "Common User" ya generic "Premium User" ki jagah
  // user ke kharide hue plan ka naam (jaise "Premium Plan") dikhao.
  const isPaidPlanTier = ['premium', 'verified'].includes(profileTier.key);
  const subscriptionPillLabel = isRoleTier
    ? (getSubscriptionName(display) || rolePillText || tierPillLabel)
    : (isPaidPlanTier ? (getSubscriptionName(display) || tierPillLabel) : tierPillLabel);
  // Referral code tab dikhta hai jab profile owner ne koi role / subscription / premium liya ho
  // (yaani tier common se upar ho) — visitor chahe Common user ho ya kuch bhi.
  const hasPaidAccess = profileTier.key !== 'common' || isSubscribedProfile;
  // Web / mobile-web par pehle common user ka pill gayab rehta tha jabki Android/iOS par 'Common User' dikhta tha
  const shownPillText = (isPaidPlanTier ? subscriptionPillLabel : rolePillText) || tierPillLabel;
  const referralCode = hasPaidAccess ? rawReferralCode : '';
  // ID Card + Appointment Letter: sirf jab owner ne ROLE subscription liya ho (Premium/Verified/Common nahi).
  // Visitor koi bhi ho (Common bhi) use ye dikhna chahiye.
  const hasRoleSubscription = ['representative', 'executive', 'chief'].includes(profileTier.key);
  const showDocuments = hasRoleSubscription && hasPublicDocumentSource(display);

  // ── "ID & Letter" tab content — apne ProfileScreen ke "Documents" section jaisa hi layout ──
  // stacked=true  -> mobile web / Android / iOS: ID front + back upar-neeche (220px), phir letter
  // stacked=false -> desktop web: ID front + back side-by-side (220px), phir letter
  // Sizes ProfileScreen jaise hi: ID 220/360, Letter 194/560. Download buttons (PDF) ID aur Letter dono ke neeche.
  // ── ID Card / Appointment Letter PDF download (ProfileScreen jaisa hi flow) ──
  const handleDownloadDocument = async (type) => {
    if (downloadingDoc) return;
    try {
      setDownloadingDoc(type);
      const isWeb = Platform.OS === 'web' && typeof window !== 'undefined';
      let printWindow = null;
      if (isWeb) {
        try {
          printWindow = window.open('', '_blank');
          if (printWindow) {
            printWindow.document.open();
            printWindow.document.write('<!doctype html><html><head><meta charset="utf-8"/><title>Generating…</title></head><body style="font-family:Arial,sans-serif;padding:18px;color:#111827;"><h3 style="margin:0 0 8px 0;">Generating…</h3><div style="color:#6b7280;">Please wait while the document is being generated.</div></body></html>');
            printWindow.document.close();
          }
        } catch (_) {}
      }
      const opts = { webPreview: isWeb && Boolean(printWindow) };
      const downloadProfile = {
        ...documentProfile,
        profile_image: resolveMediaUrl(isIdbMediaUri(safePhotoUri) ? resolvedProfilePhoto : safePhotoUri),
      };
      const html = type === 'id-card'
        ? await buildIdCardFrontAndBackHtml(downloadProfile, opts)
        : await buildAppointmentLetterHtml(downloadProfile, opts);

      if (isWeb) {
        const filename = `${type === 'id-card' ? 'ID-Card' : 'Appointment-Letter'}-${safeName(display?.name || 'document')}.html`;
        try {
          const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
          const blobUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = blobUrl;
          link.download = filename;
          document.body.appendChild(link);
          link.click();
          setTimeout(() => {
            try { document.body.removeChild(link); URL.revokeObjectURL(blobUrl); } catch (_) {}
          }, 1200);
        } catch (_) {}

        if (printWindow) {
          try {
            printWindow.document.open();
            printWindow.document.write(html);
            printWindow.document.close();
            const start = Date.now();
            const timer = setInterval(() => {
              if (!printWindow || printWindow.closed) { clearInterval(timer); return; }
              if (printWindow.__PDF_READY__) {
                clearInterval(timer);
                try { printWindow.focus(); printWindow.print(); } catch (_) {}
                return;
              }
              if (Date.now() - start > 15000) {
                clearInterval(timer);
                try { printWindow.focus(); } catch (_) {}
              }
            }, 100);
          } catch (_) {}
        }
        showToast('Document downloaded! You can also save as PDF from print dialog.', 'success');
        return;
      }
      const { uri } = await Print.printToFileAsync({ html, base64: false, width: 595, height: 842 });
      const filename = `${type === 'id-card' ? 'ID-Card' : 'Appointment-Letter'}-${safeName(display?.name || 'document')}.pdf`;
      const saved = await trySaveAndroid(uri, filename);
      if (saved) { showToast('PDF saved successfully.', 'success'); return; }
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, {
          mimeType: 'application/pdf',
          dialogTitle: type === 'id-card' ? 'Save ID Card PDF' : 'Save Appointment Letter PDF',
          UTI: 'com.adobe.pdf',
        });
        showToast('PDF ready!', 'success');
      } else {
        showToast(`PDF saved: ${String(uri).split('/').pop()}`, 'success');
      }
    } catch (err) {
      showToast('Unable to generate PDF. Please try again.', 'error');
    } finally {
      setDownloadingDoc('');
    }
  };

  const trySaveAndroid = async (uri, filename) => {
    try {
      if (Platform.OS !== 'android') return false;
      const FileSystem = await import('expo-file-system/legacy');
      const SAF = FileSystem.StorageAccessFramework;
      if (!SAF?.requestDirectoryPermissionsAsync || !SAF?.createFileAsync) return false;
      const permissions = await SAF.requestDirectoryPermissionsAsync();
      if (!permissions?.granted) return false;
      const b64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
      const dest = await SAF.createFileAsync(permissions.directoryUri, filename, 'application/pdf');
      await FileSystem.writeAsStringAsync(dest, b64, { encoding: FileSystem.EncodingType.Base64 });
      return true;
    } catch (_) { return false; }
  };
  const renderDownloadBtn = (type, label) => (
    <TouchableOpacity
      onPress={() => handleDownloadDocument(type)}
      disabled={Boolean(downloadingDoc)}
      activeOpacity={0.85}
      style={{ marginTop: 12, width: '100%', borderRadius: 6, backgroundColor: '#B91C1C', paddingVertical: 10, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, opacity: downloadingDoc && downloadingDoc !== type ? 0.6 : 1 }}
    >
      <Feather name="download" size={15} color="#ffffff" />
      <Text style={{ fontSize: 13, fontWeight: '600', color: '#ffffff' }}>{downloadingDoc === type ? 'Preparing PDF…' : label}</Text>
    </TouchableOpacity>
  );
  const docCardStyle = { backgroundColor: '#ffffff', borderRadius: 8, padding: 16, borderWidth: 1, borderColor: '#e5e7eb', marginBottom: 12 };
  const renderDocumentsTab = (stacked = true) => (
    <View style={{ marginTop: 16, paddingHorizontal: 12, paddingBottom: 24, width: '100%' }}>
      <Text style={{ fontSize: 14, fontWeight: '700', color: '#111827', marginBottom: 12 }}>Documents</Text>

      {/* ID Card (front + back) */}
      <View
        style={[docCardStyle, { alignItems: 'center' }]}
        dataSet={Platform.OS === 'web' ? { colorScheme: 'light' } : undefined}
      >
        <View style={{ width: '100%', alignSelf: 'center', alignItems: 'center', paddingVertical: 8, flexDirection: stacked ? 'column' : 'row', ...(stacked ? {} : { flexWrap: 'wrap' }), justifyContent: 'center', gap: stacked ? 12 : 10 }}>
          <ScaledCard width={220} naturalWidth={360} style={{ alignSelf: 'center' }}>
            <AutoIdCardPreview profile={documentProfile} viewOnly fallbackMobile={fallbackMobile} />
          </ScaledCard>
          <ScaledCard width={220} naturalWidth={360} style={{ alignSelf: 'center' }}>
            <AutoIdCardBackPreview />
          </ScaledCard>
        </View>
        {renderDownloadBtn('id-card', 'Download ID Card (PDF)')}
      </View>

      {/* Appointment Letter */}
      <View
        style={docCardStyle}
        dataSet={Platform.OS === 'web' ? { colorScheme: 'light' } : undefined}
      >
        <View style={{ width: '100%', alignItems: 'center', paddingVertical: 8 }}>
          <ScaledCard width={194} naturalWidth={560}>
            <AutoAppointmentLetterPreview profile={documentProfile} />
          </ScaledCard>
        </View>
        {renderDownloadBtn('appointment-letter', 'Download Appointment Letter (PDF)')}
      </View>
    </View>
  );
  // Documents tab hide ho gaya (owner ka role badla) to posts par wapas
  const effectiveTab = activeTab === 'documents' && !showDocuments ? 'posts' : activeTab;
  // Bio + location bhi sirf paid (role / premium) owner ke public profile par.
  const shownBio = hasPaidAccess ? bio : '';
  const shownLocationLine = hasPaidAccess ? locationLine : '';
  const shownState = hasPaidAccess ? state : '';
  // ID No: pehle backend ke id-card ka id_number, phir member_id, tab jaake generated fallback
  const idCardInfo = (() => { try { return cardFromProfile(display); } catch { return null; } })();
  const memberIdText = String(idCardInfo?.id_number || display?.id_number || display?.member_id || display?.memberId || '').trim()
    || (display?.email || resolvedEmail ? generateMemberId(display?.email || resolvedEmail) : '');
  // Mobile: backend `phone` bhejta hai; baaki naam purane local records ke liye
  const mobileText = pickPhoneNumber(display) || fallbackMobile;
  // Role + Area: seat ka naam (jaise "State Bureau Chief") aur uska area (state / district / taluka)
  const roleAreaRole = shownPillText || tierPillLabel || '';
  const seatArea = String(
    display?.state_seat?.area || display?.state_seat?.area_name || display?.state_seat?.location || display?.area || display?.author_area || ''
  ).trim();
  const roleAreaPlace = seatArea || resolveAreaText(display) || locationLine;
  // Plan ki duration / validity (sirf jab subscription ho aur backend ne di ho)
  const _plan = display?.subscription_plan || display?.active_plan || display?.role_subscription_plan || null;
  const planDurationText = (() => {
    if (!_plan || typeof _plan !== 'object') return '';
    const label = String(_plan.duration_label || _plan.duration_text || '').trim();
    if (label) return label;
    const raw = _plan.duration ?? _plan.duration_days ?? _plan.validity_days ?? _plan.days;
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return n % 365 === 0 ? `${n / 365} Year` : n % 30 === 0 ? `${n / 30} Month` : `${n} Days`;
    return typeof raw === 'string' ? raw.trim() : '';
  })();
  const planValidTill = (() => {
    const raw = _plan?.expires_at || _plan?.expiry || _plan?.end_date;
    if (!raw) return '';
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  })();

  // Icon + value (label text nahi) — profile header ke andar hi simple details
  const detailItems = [
    { key: 'role', icon: 'award', value: roleAreaRole },
    { key: 'seat', icon: 'briefcase', value: (seatName || seatId) && (seatName || seatId) !== roleAreaRole ? (seatName || seatId) : '' },
    { key: 'plan', icon: 'clock', value: planDurationText ? `${planDurationText}${planValidTill ? ` · Valid till ${planValidTill}` : ''}` : (planValidTill ? `Valid till ${planValidTill}` : '') },
    { key: 'area', icon: 'map-pin', value: roleAreaPlace || shownLocationLine },
    { key: 'mobile', icon: 'phone', value: mobileText, onPress: mobileText ? () => Linking.openURL(`tel:${mobileText}`).catch(() => {}) : null },
    { key: 'since', icon: 'calendar', value: accountAge ? `Member ${accountAge}` : '' },
  ].filter((r) => r.value);
  const hasContactCard = detailItems.length > 0;
  const renderDetailRows = (columns = 1) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 10 }}>
      {detailItems.map((r) => (
        <TouchableOpacity
          key={r.key}
          activeOpacity={r.onPress ? 0.7 : 1}
          onPress={r.onPress || undefined}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, width: columns === 2 ? '46%' : '100%', minWidth: columns === 2 ? 220 : 0 }}
        >
          <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: pillTheme.bg || '#f1f5f9' }}>
            <Feather name={r.icon} size={14} color={profileTier.accent} />
          </View>
          <Text style={{ flexShrink: 1, fontSize: 13.5, fontWeight: '600', color: nativeDark ? theme.text : '#0f172a' }} numberOfLines={2}>{r.value}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
  const renderContactCard = (extraStyle) => (hasContactCard ? (
    <View style={[{ marginHorizontal: 12, marginTop: 12, backgroundColor: '#ffffff', borderRadius: 14, borderWidth: 1, borderColor: '#eef0f3', paddingVertical: 14, paddingHorizontal: 14 }, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }, extraStyle]}>
      {renderDetailRows(1)}
    </View>
  ) : null);

  // ── Sorted posts ────────────────────────────────────────────────────────────

  const allSortedPosts = useMemo(() => {
    const src = Array.isArray(posts) ? posts : [];
    const sortValue = (it) => {
      const createdAt = new Date(it?.createdAt || it?.date || 0).getTime();
      const idValue = Number(String(it?.id || '').replace(/\D/g, '')) || 0;
      return Number.isFinite(createdAt) && createdAt > 0 ? createdAt + idValue : idValue;
    };
    return [...src].sort((a, b) => sortValue(b) - sortValue(a));
  }, [posts]);

  // Instagram jaise 4 icon tabs: active tab ke hisaab se filter (Posts · Reels · Ads · Ecom)
  const sortedPosts = useMemo(
    () => allSortedPosts.filter((p) => getPostKind(p) === contentTab),
    [allSortedPosts, contentTab]
  );
  const contentTabLabel = ({ post: 'post', reel: 'reel', ad: 'ad', ecom: 'product' })[contentTab] || 'post';
  const contentEmptyText = (CONTENT_TABS.find((t) => t.key === contentTab) || CONTENT_TABS[0]).emptyText;

  const handleDeletePost = async (post) => {
    const result = await UserStore.deleteMyPost(post);
    if (result?.ok) {
      setPosts((prev) => (Array.isArray(prev) ? prev.filter((x) => String(x?.id || '') !== String(post?.id || '')) : prev));
      showToast('Deleted successfully', 'success');
    }
    return result;
  };

  // Detail page se delete hone par bhi list turant update
  useEffect(() => {
    const unsubscribe = UserStore.subscribePostDeleted?.(({ id }) => {
      setPosts((prev) => (Array.isArray(prev) ? prev.filter((x) => String(x?.id || '') !== String(id || '')) : prev));
    });
    return () => { unsubscribe?.(); };
  }, []);

  // Posts count: backend ka total (agar bheje) aur loaded posts me se jo bada ho.
  const postsCount = (() => {
    const backend = getNumericCount(display?.posts_count ?? display?.news_count ?? display?.total_posts ?? 0);
    return Math.max(allSortedPosts.length, Number.isFinite(backend) ? backend : 0);
  })();

  // ── Post helpers ────────────────────────────────────────────────────────────

  const patchPostById = (postId, patch) => {
    const pid = String(postId || '');
    if (!pid) return;
    setPosts((prev) => Array.isArray(prev) ? prev.map((p) => String(p?.id || '') !== pid ? p : { ...p, ...patch }) : prev);
  };

  const loadCommentsForPost = async (postId) => {
    const pid = String(postId || '').trim();
    if (!pid) return;
    try {
      const pageRes = await UserStore.getNewsCommentsPage(pid, { page: 1, limit: 30 }).catch(() => null);
      if (pageRes?.ok && Array.isArray(pageRes.comments)) {
        setActiveComments(pageRes.comments);
        patchPostById(pid, {
          comments: Math.max(
            0,
            Number(posts.find((post) => String(post?.id || '') === pid)?.comments || 0),
            Number(pageRes.commentsCount || 0),
            Number(pageRes.comments.length || 0)
          ),
        });
        return;
      }
      const summary = await UserStore.getNewsFeedSummary({ focusItemId: pid, feedType: 'all' });
      const item = Array.isArray(summary?.items) ? summary.items.find((it) => String(it?.id || '') === pid) : null;
      const list = Array.isArray(item?.comments_list) ? item.comments_list : (Array.isArray(item?.comments) ? item.comments : []);
      if (list.length > 0) {
        setActiveComments(applyEditedCommentsToTree(list));
      }
      patchPostById(pid, {
        comments: Number(item?.comments || list.length || 0),
        likes: Number(item?.likes || 0),
        shares: Number(item?.shares || 0),
        views: Number(item?.views || 0),
        liked_by: Array.isArray(item?.liked_by) ? item.liked_by : [],
      });
    } catch { /* keep existing comments */ }
  };

  const openPost = async (post) => {
    if (!post) return;
    // Ecom product: apni profile ho to My Listings, warna koi news detail nahi
    if (post.is_ecom) { if (isOwnProfile) navigation.navigate('MyListings'); return; }
    // ✅ Reel / Ad: NewsDetails nahi — Feed screen par usi reel / ad par redirect
    const contentKind = getPostKind(post);
    if (contentKind === 'reel' || contentKind === 'ad') {
      const feedPost = contentKind === 'ad'
        ? {
            ...post,
            owner_name: post.owner_name || post.author_name || name || '',
            owner_email: post.owner_email || post.createdBy || resolvedEmail || '',
            owner_profile_image: post.owner_profile_image || safePhotoUri || '',
            owner_has_blue_tick: Boolean(post.owner_has_blue_tick || UserStore.hasBlueTick(display)),
          }
        : {
            ...post,
            author_name: post.author_name || name || '',
            author_profile_image: post.author_profile_image || safePhotoUri || '',
            createdBy: post.createdBy || resolvedEmail || '',
            author_id: post.author_id ?? profile?.id ?? userId ?? null,
            author_has_blue_tick: Boolean(post.author_has_blue_tick || UserStore.hasBlueTick(display)),
          };
      if (contentKind === 'reel') { try { if (post.id) await UserStore.updateNewsFeedItem(post.id, 'view'); } catch {} }
      // Reel: is user ki saari reels bhi bhejo (profile me jis order me dikhti hain), taaki Feed me scroll par wahi reels aayein
      const reelsList = contentKind === 'reel'
        ? allSortedPosts.filter((p) => getPostKind(p) === 'reel').map((p) => ({
            ...p,
            author_name: p.author_name || name || '',
            author_profile_image: p.author_profile_image || safePhotoUri || '',
            createdBy: p.createdBy || resolvedEmail || '',
            author_id: p.author_id ?? profile?.id ?? userId ?? null,
            author_has_blue_tick: Boolean(p.author_has_blue_tick || UserStore.hasBlueTick(display)),
          }))
        : null;
      navigation.navigate('Feed', { id: String(feedPost.id), post: feedPost, ...(reelsList && reelsList.length ? { reels: reelsList } : {}) });
      return;
    }
    try { if (post.id) await UserStore.updateNewsFeedItem(post.id, 'view'); } catch {}
    navigation.navigate('NewsDetails', { article: post });
  };

  const likeBusyRef = useRef(new Set());
  const handleLikePost = async (post) => {
    if (!viewerEmailRef.current) { showToast(loginMessage('like'), 'info'); return; }
    const pid = String(post?.id || '').trim();
    if (!pid || likeBusyRef.current.has(pid)) return;   // double-tap par ulta (auto unlike) na ho
    likeBusyRef.current.add(pid);
    const eng = getEngagement(pid);
    const prevLiked = eng && eng.liked !== undefined
      ? eng.liked
      : Boolean(viewerEmail && Array.isArray(post?.liked_by) && post.liked_by.includes(viewerEmail));
    const prevLikes = Number(post?.likes || 0);
    const prevLikedBy = Array.isArray(post?.liked_by) ? post.liked_by : [];
    const likedByFor = (liked) => (liked ? (viewerEmail ? [viewerEmail] : []) : []);
    patchPostById(pid, {
      likes: Math.max(0, prevLikes + (prevLiked ? -1 : 1)),
      liked_by: likedByFor(!prevLiked),
    });
    try {
      const result = await UserStore.updateNewsFeedItem(pid, 'like', { liked: prevLiked });
      if (!result?.ok) {
        patchPostById(pid, { likes: prevLikes, liked_by: prevLikedBy });
        showToast(result?.message || 'Unable to update like.', 'error');
        return;
      }
      const finalLiked = typeof result.liked === 'boolean' ? result.liked : !prevLiked;
      const finalLikes = Number.isFinite(result.likesCount)
        ? result.likesCount
        : Math.max(0, prevLikes + (finalLiked ? 1 : 0) - (prevLiked ? 1 : 0));
      patchPostById(pid, { likes: finalLikes, liked_by: likedByFor(finalLiked) });
      if (viewerEmail) persistLikedLocal(viewerEmail, pid, finalLiked);
    } catch {
      patchPostById(pid, { likes: prevLikes, liked_by: prevLikedBy });
    } finally {
      likeBusyRef.current.delete(pid);
    }
  };

  const handleSharePost = async (post) => {
    const pid = String(post?.id || '').trim();
    if (!pid) return;
    const message = `📰 ${stripHtml(post?.title || 'News')}\n\n${stripHtml(post?.subtitle || post?.description || '')}`;
    try { await Share.share({ title: stripHtml(post?.title || 'RTI News'), message }); }
    catch { showToast('Share failed.', 'error'); return; }
    const result = await UserStore.updateNewsFeedItem(pid, 'share');
    if (!result?.ok) {
      showToast(result?.message || 'Unable to update share.', 'error');
      return;
    }
    const updatedShares = Number.isFinite(result.shareCount)
      ? result.shareCount
      : Number(post?.shares || 0) + 1;
    patchPostById(pid, { shares: updatedShares });
    publishEngagement(pid, { shares: updatedShares }, 'public-profile-share');
  };

  const openCommentsForPost = async (post) => {
    const pid = String(post?.id || '').trim();
    if (!pid) return;
    setActiveCommentPostId(pid);
    setCommentText('');
    setEditingCommentId(null);
    setEditingCommentText('');
    setReplyingToCommentId(null);
    setReplyText('');
    setCommentModalVisible(true);
    await loadCommentsForPost(pid);
  };

  const handleAddComment = async () => {
    if (!activeCommentPostId) return;
    const result = await UserStore.addNewsComment(activeCommentPostId, commentText);
    if (!result?.ok) { showToast(result?.message || 'Unable to add comment.', 'error'); return; }
    setCommentText('');
    await loadCommentsForPost(activeCommentPostId);
  };

  const handleLikeComment = async (commentId) => {
    if (!activeCommentPostId) return;
    setActiveComments((prev) => toggleCommentLikeInTree(prev, commentId, viewerEmail));
    const result = await UserStore.likeNewsComment(activeCommentPostId, commentId);
    if (!result?.ok) {
      setActiveComments((prev) => toggleCommentLikeInTree(prev, commentId, viewerEmail));
      showToast(result?.message || 'Unable to update comment.', 'error');
      return;
    }
    setActiveComments((prev) => toggleCommentLikeInTree(prev, commentId, viewerEmail, result));
  };

  const handleReplyComment = (commentId) => { setReplyingToCommentId(commentId); setReplyText(''); setEditingCommentId(null); setEditingCommentText(''); };
  const handleCancelReply = () => { setReplyingToCommentId(null); setReplyText(''); };

  const handleSubmitReply = async () => {
    if (!activeCommentPostId || !replyingToCommentId) return;
    const hit = findCommentNodeInTree(activeComments, replyingToCommentId);
    const rootCommentId = hit?.rootNode?.id || replyingToCommentId;
    const targetParentId = replyingToCommentId;
    const result = await UserStore.replyNewsComment(activeCommentPostId, targetParentId, replyText, {
      rootCommentId,
    });
    if (!result?.ok) { showToast(result?.message || 'Unable to add reply.', 'error'); return; }
    if (result?.comment) {
      setActiveComments((prev) => insertReplyInTree(prev, targetParentId, result.comment).comments);
    }
    handleCancelReply();
    if (!result?.isLocalOnly) {
      await loadCommentsForPost(activeCommentPostId);
    }
  };

  const handleStartEdit = (comment) => { setEditingCommentId(comment?.id || null); setEditingCommentText(comment?.text || comment?.comment || ''); };
  const handleCancelEdit = () => { setEditingCommentId(null); setEditingCommentText(''); };

  const handleSaveEdit = async () => {
    if (!activeCommentPostId || !editingCommentId) return;
    const commentId = editingCommentId;
    const textToSave = editingCommentText.trim();
    if (!textToSave) return;

    // Optimistic update (supports any nesting depth)
    const editHit = findCommentNodeInTree(activeComments, commentId);
    const editRootId = editHit?.parentNode ? editHit.rootNode?.id : null;   // sub-comment (reply) hai to parent comment ka id
    setActiveComments((prev) => updateCommentTextInTree(prev, commentId, textToSave));
    handleCancelEdit();

    const result = await UserStore.editNewsComment(activeCommentPostId, commentId, textToSave);
    if (!result?.ok) {
      showToast(result?.message || 'Unable to edit comment.', 'error');
      if (editRootId) await refreshRepliesOnly(setActiveComments, editRootId, UserStore.getCommentReplies);   // sirf replies reload
      else await loadCommentsForPost(activeCommentPostId);
      return;
    }
    recordEditedComment(commentId, textToSave, activeCommentPostId);
    if (editRootId) await refreshRepliesOnly(setActiveComments, editRootId, UserStore.getCommentReplies);   // GET /comments/{id}/replies
    patchPostById(activeCommentPostId, {
      comments: Math.max(
        0,
        Number(posts.find((post) => String(post?.id || '') === String(activeCommentPostId))?.comments || 0)
      ),
    });
    showToast('Comment updated successfully', 'success');
  };

  const handleDeleteComment = async (commentId) => {
    if (!activeCommentPostId) return;
    // Optimistic delete (supports any nesting depth)
    const delHit = findCommentNodeInTree(activeComments, commentId);
    const delRootId = delHit?.parentNode ? delHit.rootNode?.id : null;
    setActiveComments((prev) => deleteCommentFromTree(prev, commentId).nextComments);
    if (editingCommentId === commentId) handleCancelEdit();
    const result = await UserStore.deleteNewsComment(activeCommentPostId, commentId);
    if (!result?.ok) {
      showToast(result?.message || 'Unable to delete comment.', 'error');
      if (delRootId) { await refreshRepliesOnly(setActiveComments, delRootId, UserStore.getCommentReplies); return; }
      await loadCommentsForPost(activeCommentPostId);
      return;
    }
    clearEditedComment(commentId);
    if (delRootId) await refreshRepliesOnly(setActiveComments, delRootId, UserStore.getCommentReplies);   // GET /comments/{commentId}/replies
  };

  const openImageModal = (imageUri, personName) => { setModalImage(imageUri || ''); setModalName(personName || ''); setModalVisible(true); };

  const openAuthorProfile = (p) => {
    const authorEmail = String(p?.createdBy || p?.author_email || '').trim().toLowerCase();
    const authorName = String(p?.author_name || p?.createdByName || p?.author || '').trim();
    if (authorEmail && authorEmail === resolvedEmail) return;
    if (!authorEmail && authorName && authorName.toLowerCase() === name.toLowerCase()) return;
    // ✅ FIX: author_id bhi pass karo, warna target screen sirf local cache se
    // profile dhundhti hai aur profile.id kabhi milta nahi — isliye Block
    // jaisi actions (jinko real user id chahiye) API tak pahunchti hi nahi thi.
    navigation.push('UserPublicProfile', {
      email: authorEmail || undefined,
      userId: p?.author_id || undefined,
      author: {
        name: authorName || name,
        profile_image: p?.author_profile_image || p?.authorAvatar || safePhotoUri,
        role: p?.author_role || p?.createdByRole || roleId,
        role_label: p?.author_role_label || roleLabel,
        state: p?.state || state, district: p?.district || district, taluka: p?.taluka || taluka,
        author_seat_name: p?.author_seat_name || seatName,
        author_seat_id: p?.author_seat_id || seatId,
        subscription_plan: p?.author_subscription_plan || undefined,
        subscription_type: p?.author_subscription_type || undefined,
        is_subscribed: Boolean(p?.author_is_subscriber || p?.author_is_premium) || undefined,
      },
    });
  };

  // Public https link (WhatsApp / Facebook me clickable). userId ho to wahi, warna email.
  const shareUserId = String(userId || profile?.id || display?.id || '').trim();
  const profileShareUrl = shareUserId ? `${PROFILE_SHARE_BASE}/user/${encodeURIComponent(shareUserId)}` : `${PROFILE_SHARE_BASE}/user?email=${encodeURIComponent(resolvedEmail || '')}`;
  const profileShareMessage = `${name} on RTI News\n${profileShareUrl}`;

  const handleCopyProfileLink = () => {
    closeProfileMenu();
    Clipboard.setString(profileShareUrl);
    showToast('Profile link copied!', 'success');
  };

  const openShareSheet = () => setShareVisible(true);

  // "More": phone ka system share sheet (native) / browser ka share (web), na ho to link copy
  const handleShareMore = async () => {
    try {
      if (Platform.OS === 'web') {
        if (typeof navigator !== 'undefined' && navigator.share) {
          await navigator.share({ title: `${name} - RTI News`, text: `${name} on RTI News`, url: profileShareUrl });
        } else {
          Clipboard.setString(profileShareUrl);
          showToast('Profile link copied!', 'success');
        }
        return;
      }
      await Share.share({ title: `${name} - RTI News`, message: profileShareMessage, url: profileShareUrl });
    } catch { /* user ne cancel kiya */ }
  };
  const handleShareProfile = openShareSheet;

  const handleCopyReferralCode = () => {
    if (!referralCode) return;
    Clipboard.setString(referralCode);
    showToast('Referral code copied!', 'success');
  };

  // Report account: menu band -> ReportModal (reason dropdown) -> POST /users/{id}/report
  const handleReport = () => {
    closeProfileMenu();
    if (!viewerEmailRef.current) { showToast(loginMessage('report'), 'info'); return; }
    setReportVisible(true);
  };
  const submitAccountReport = async ({ reason, details }) => {
    const targetId = profile?.id ?? userId ?? null;
    return UserStore.reportUser(resolvedEmail, targetId, { reason, details });
  };

   const handleBlock = () => {
    closeProfileMenu();
    setBlockConfirmVisible(true);
  };

  const confirmBlock = async () => {
    setBlockConfirmVisible(false);
    const targetId = profile?.id ?? userId ?? null;
    console.log('[handleBlock] calling blockUser with', { resolvedEmail, targetId });
    try {
      const result = await UserStore.blockUser?.(resolvedEmail, targetId);
      console.log('[handleBlock] blockUser result:', result);
      if (result?.ok) {
        showToast(`"${name}" has been blocked.`, 'success');
        navigation.navigate('BlockedUsersScreen');
      } else {
        showToast(result?.message || 'Unable to block user. Please try again.', 'error');
      }
    } catch (err) {
      console.error('[handleBlock] blockUser threw:', err);
      showToast('Something went wrong while blocking.', 'error');
    }
  };
    const handleFollow = async (event) => {
    const followButton = event?.currentTarget;
    let curEmail = viewerEmailRef.current;
    if (!curEmail) {
      const activeMe = await UserStore.getCurrentUser().catch(() => null);
      curEmail = String(activeMe?.email || '').trim().toLowerCase();
      if (curEmail) {
        viewerEmailRef.current = curEmail;
        setViewerEmail(curEmail);
        setViewerId(activeMe?.id ?? activeMe?.user_id ?? '');
      }
    }
    if (!curEmail) { showToast(loginMessage('follow'), 'info'); return; }
    if (followLoading || followActionInFlightRef.current) return;
    followActionInFlightRef.current = true;
    if (resolvedEmail && resolvedEmail === viewerEmail) {
      followActionInFlightRef.current = false;
      showToast("You can't follow yourself.", 'error');
      return;
    }
    // ✅ FAST: loading state nahi — button turant badalta hai
    selfFollowActionRef.current = true;
    const nextFollowing = !isFollowing;
    setIsFollowing(nextFollowing);
    setFollowStats((prev) => ({
      ...prev,
      followers: Math.max(0, Number(prev.followers || 0) + (nextFollowing ? 1 : -1)),
    }));
    try {
      let targetId = cleanId(profile?.id) || cleanUserId || cleanId(safeAuthor?.id) || cleanId(safeAuthor?.author_id) || cleanId(safeAuthor?.user_id) || null;
      const targetEmail = resolvedEmail || profile?.email || safeAuthor?.email || safeAuthor?.createdBy || safeAuthor?.author_email || '';

      if (!targetId && targetEmail) {
        targetId = await UserStore.resolveUserIdByEmail(targetEmail);
      }

      if (!targetId) {
        setIsFollowing(!nextFollowing);
        setFollowStats((prev) => ({ ...prev, followers: Math.max(0, Number(prev.followers || 0) + (nextFollowing ? -1 : 1)) }));
        showToast('User ID is required to follow.', 'error');
        return;
      }

      let result;
      if (nextFollowing) {
        result = await UserStore.followUser(targetEmail, targetId);
      } else {
        result = await UserStore.unfollowUser(targetEmail, targetId);
      }
      if (result && result.ok === false) {
        setIsFollowing(!nextFollowing);
        setFollowStats((prev) => ({ ...prev, followers: Math.max(0, Number(prev.followers || 0) + (nextFollowing ? -1 : 1)) }));
        showToast(result?.message || 'Unable to update follow status.', 'error');
      } else {
        if (nextFollowing && result?.ok) showFollowSparkle(followButton);
        // NOTE: follow API ke response ka followers_count yahan use nahi karte — wo
        // stale/alag user ka aa sakta hai (isse count 1 se wapas 0 ho jata tha).
        // ✅ success toast hata diya — button/followers count turant badalte hain
        // Followers list me apna naam turant add/remove (pehle list purani rehti thi)
        try {
          const me = await UserStore.getCurrentUser();
          const meId = me?.id ?? me?.user_id ?? null;
          const meEmail = String(me?.email || '').trim().toLowerCase();
          const meItem = { id: meId, email: meEmail, name: me?.name || 'User', profile_image: me?.profile_image || '' };
          const isMe = (u) => Boolean((meId != null && u?.id != null && String(u.id) === String(meId)) || (meEmail && String(u?.email || '').toLowerCase() === meEmail));
          setFollowLists((prev) => {
            const rest = (prev.followers || []).filter((u) => !isMe(u));
            return { ...prev, followers: nextFollowing ? [meItem, ...rest] : rest };
          });
        } catch { /* ignore */ }
      }
    } catch (err) {
      setIsFollowing(!nextFollowing);
      setFollowStats((prev) => ({
        ...prev,
        followers: Math.max(0, Number(prev.followers || 0) + (nextFollowing ? -1 : 1)),
      }));
    showToast('Something went wrong. Please try again.', 'error');
   } finally {
      selfFollowActionRef.current = false;
      followActionInFlightRef.current = false;
      setFollowLoading(false);
    }
  };

  // ── Comment item renderer ────────────────────────────────────────────────────

  const renderCommentItem = (c, isReply = false, depth = 0) => {
    const ownerMatch = Boolean(
      c.is_mine ||
      (c.author_id && viewerId && String(c.author_id) === String(viewerId)) ||
      (c.author_email && viewerEmail && String(c.author_email).trim().toLowerCase() === viewerEmail) ||
      (!c.author_email && (c.author === viewerEmail))
    );
    const liked = Boolean(c.liked_by_me) || (viewerEmail && Array.isArray(c.liked_by) && c.liked_by.includes(viewerEmail));
    return (
      <View key={c.id} style={[isReply ? styles.commentReplyItem : styles.commentItem, depth > 1 && { marginLeft: 0 }]}>
        <View style={styles.commentTopRow}>
          <Text style={styles.commentAuthor}>{c.author || 'User'}</Text>
          <Text style={styles.commentDate}>{c.date || ''}{c.edited_at ? ' • Edited' : ''}</Text>
        </View>
        {editingCommentId === c.id ? (
          <TextInput style={styles.commentEditInput} value={editingCommentText} onChangeText={setEditingCommentText} multiline />
        ) : (
          <Text style={styles.commentText}>{c.text || c.comment || ''}</Text>
        )}
        <View style={styles.commentActionRow}>
          <TouchableOpacity style={[styles.commentActionBtn, liked && styles.commentActionBtnActive]} onPress={() => handleLikeComment(c.id)}>
            <Feather name="heart" size={13} color={liked ? '#ef4444' : '#e11d48'} />
            <Text style={[styles.commentActionText, liked && styles.commentActionTextActive]}>{liked ? 'Liked' : 'Like'}{c.likes ? ` (${c.likes})` : ''}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.commentActionBtn} onPress={() => handleReplyComment(c.id)}>
            <Feather name="message-circle" size={13} color="#64748b" />
            <Text style={styles.commentActionText}>Reply</Text>
          </TouchableOpacity>
          {ownerMatch ? (
            editingCommentId === c.id ? (
              <>
                <TouchableOpacity style={styles.commentMiniBtn} onPress={handleSaveEdit}><Feather name="check" size={13} color="#16a34a" /><Text style={[styles.commentMiniBtnText, { color: '#16a34a' }]}>Save</Text></TouchableOpacity>
                <TouchableOpacity style={styles.commentMiniBtn} onPress={handleCancelEdit}><Feather name="x" size={13} color="#64748b" /><Text style={styles.commentMiniBtnText}>Cancel</Text></TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity style={styles.commentMiniBtn} onPress={() => handleStartEdit(c)}><Feather name="edit-2" size={13} color={ORANGE} /><Text style={styles.commentMiniBtnText}>Edit</Text></TouchableOpacity>
                <TouchableOpacity style={styles.commentMiniBtn} onPress={() => handleDeleteComment(c.id)}><Feather name="trash-2" size={13} color="#ef4444" /><Text style={[styles.commentMiniBtnText, { color: '#ef4444' }]}>Delete</Text></TouchableOpacity>
              </>
            )
          ) : null}
        </View>
        {replyingToCommentId === c.id && (
          <View style={styles.commentReplyForm}>
            <TextInput style={styles.commentReplyInput} placeholder="Write a reply..." placeholderTextColor="#94a3b8" value={replyText} onChangeText={setReplyText} multiline />
            <View style={styles.commentReplyActions}>
              <TouchableOpacity style={styles.commentReplyBtn} onPress={handleSubmitReply} disabled={!replyText.trim()}><Text style={styles.commentReplyBtnText}>Reply</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.commentReplyBtn, styles.commentCancelBtn]} onPress={handleCancelReply}><Text style={styles.commentCancelBtnText}>Cancel</Text></TouchableOpacity>
            </View>
          </View>
        )}
        {Array.isArray(c.replies) && c.replies.length > 0 && (
          <View style={[styles.commentReplies, depth > 1 && { paddingLeft: 8 }]}>
            {c.replies.map((reply) => renderCommentItem(reply, true, depth + 1))}
          </View>
        )}
      </View>
    );
  };

  // ── Post grid thumb (native mobile) ─────────────────────────────────────────

  const renderGridThumb = (p) => {
    const imageCandidates = [
      ...(Array.isArray(p.images) ? p.images : []),
      p.image, p.thumbnail, p.thumb, p.cover_image, p.coverImage,
      p.featured_image, p.featuredImage, p.photo,
      (p.file && isImageFile(p.file)) ? p.file.uri : null,
      (p.media && isImageFile({ uri: p.media })) ? p.media : null,
      (p.media_url && isImageFile({ uri: p.media_url })) ? p.media_url : null,
    ]
      .map((u) => String(u || '').trim())
      .filter((u) => u && u !== 'null' && u !== 'undefined' && (u.startsWith('http') || u.startsWith('blob:') || u.startsWith('data:') || u.startsWith('/')));

    const thumb = imageCandidates.length ? imageCandidates[0] : null;
    const titleSnippet = String(p.title || '').trim().slice(0, 60);

    return (
      <TouchableOpacity
        key={p.id || p.title}
        style={styles.postThumb}
        onPress={() => openPost(p)}
        activeOpacity={0.85}
      >
        {thumb ? (
          <PostCardImage rawUri={thumb} style={styles.postThumbImage} resizeMode="cover" />
        ) : getPostFile(p) ? (
          <View style={styles.postThumbImage}><DocumentThumb file={getPostFile(p)} title={titleSnippet} /></View>
        ) : (
          <View style={[styles.postThumbImage, { backgroundColor: '#f1f5f9', alignItems: 'center', justifyContent: 'center', padding: 6 }]}>
            <Feather name="file-text" size={20} color="#cbd5e1" />
            {titleSnippet ? (
              <Text numberOfLines={3} style={{ fontSize: 9, color: '#94a3b8', textAlign: 'center', marginTop: 4, lineHeight: 12 }}>
                {titleSnippet}
              </Text>
            ) : null}
          </View>
        )}
        <View style={styles.postThumbOverlay}>
          <Feather name="eye" size={10} color="#ffffff" />
          <Text style={styles.postThumbOverlayText}>{Number(p.views || 0)}</Text>
        </View>
        <PostMenuButton canDelete={isOwnProfile} label={contentTabLabel} onDelete={() => handleDeletePost(p)} />
      </TouchableOpacity>
    );
  };

  // ── Feed card (list view) ────────────────────────────────────────────────────

  const renderFeedCard = (p) => {
    const postTitle = p.title || 'Untitled';
    const postDescription = stripHtml(p.description || p.body || p.content || p.summary || p.caption || p.excerpt || '');
    const postLocation = [p.taluka, p.district, p.state].filter(Boolean).join(', ');
    const postVideo = String(p.video || '').trim();
    // Every post on this page belongs to this profile owner. Use the same
    // live Premium Plan entitlement as the profile header.
    const postIsVerified = isVerified;

    const imageCandidates = [
      ...(Array.isArray(p.images) ? p.images : []),
      p.image, p.thumbnail, p.thumb, p.cover_image, p.coverImage,
      p.featured_image, p.featuredImage, p.photo,
      (p.file && isImageFile(p.file)) ? p.file.uri : null,
      (p.media && isImageFile({ uri: p.media })) ? p.media : null,
      (p.media_url && isImageFile({ uri: p.media_url })) ? p.media_url : null,
    ]
      .map((u) => String(u || '').trim())
      .filter((u) => u && u !== 'null' && u !== 'undefined');

    const postImages = Array.from(new Set(imageCandidates));
    const postThumb = postImages.length ? postImages[0] : null;
    const showPending = p.status && String(p.status).toLowerCase() !== 'approved';
    const postAuthorPhoto = String(p?.author_profile_image || p?.authorAvatar || safePhotoUri || '').trim();
    const postAuthorName = String(p?.author_name || p?.createdByName || p?.author || name).trim();
    const liked = Boolean(viewerEmail && Array.isArray(p.liked_by) && p.liked_by.includes(viewerEmail));

    return (
      <View key={p.id || `${postTitle}-${p.date}`} style={[styles.feedCard, { position: 'relative' }]}>
        <View style={styles.feedHeader}>
          <TouchableOpacity onPress={() => openImageModal(postAuthorPhoto, postAuthorName)} activeOpacity={0.8}>
            <ProfileAvatar uri={postAuthorPhoto} size={34} style={styles.feedAvatar} />
          </TouchableOpacity>
          <View style={styles.feedHeaderMain}>
            <View style={styles.feedNameRow}>
              {(isPaidPlanTier ? subscriptionPillLabel : rolePillText) ? <View style={styles.feedRoleMiniPill}><Text style={styles.feedRoleMiniText}>{isPaidPlanTier ? subscriptionPillLabel : rolePillText}</Text></View> : null}
              <TouchableOpacity onPress={() => openAuthorProfile(p)} activeOpacity={0.8}>
                <Text style={styles.feedName} numberOfLines={1}>{postAuthorName}</Text>
              </TouchableOpacity>
              {postIsVerified ? <VerifiedBadge size={18} iconSize={10} style={styles.feedVerifiedBadge} /> : null}
            </View>
            <View style={styles.feedMetaRow}>
              <Text style={styles.feedMetaText} numberOfLines={1}>{p.date || ''}</Text>
              {postLocation ? <><Text style={styles.feedMetaDot}>•</Text><Text style={styles.feedMetaText} numberOfLines={1}>{postLocation}</Text></> : null}
            </View>
          </View>
        </View>
        <TouchableOpacity onPress={() => openPost(p)} activeOpacity={0.85}>
          <Text style={styles.feedTitle} numberOfLines={3}>{stripHtml(postTitle)}</Text>
        </TouchableOpacity>
        {postDescription ? <ExpandableDescription text={postDescription} /> : null}
        {postVideo ? <View style={styles.feedVideoBox}><VideoPreview uri={postVideo} style={styles.feedVideo} contentFit="contain" /></View> : null}
        {postThumb ? (
          <TouchableOpacity onPress={() => openPost(p)} activeOpacity={0.9}>
            <PostCardImage natural rawUri={postThumb} style={styles.feedImage} resizeMode="contain" />
          </TouchableOpacity>
        ) : null}
        {postImages.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.feedGalleryScroll}>
            <View style={styles.feedGalleryRow}>
              {postImages.slice(1).map((uri, index) => (
                <PostCardImage key={`${uri}-${index}`} rawUri={uri} style={styles.feedGalleryThumb} resizeMode="cover" />
              ))}
            </View>
          </ScrollView>
        ) : null}
        {showPending ? <View style={styles.feedStatusPill}><Text style={styles.feedStatusText}>{String(p.status).toUpperCase()}</Text></View> : null}
        <View style={styles.feedActions}>
          <TouchableOpacity style={[styles.feedActionButton, liked && styles.feedActionButtonActive]} onPress={() => handleLikePost(p)} activeOpacity={0.8}>
            <Feather name="heart" size={16} color={liked ? '#ef4444' : '#0f172a'} />
            <Text style={styles.feedActionText}>{Number(p.likes || 0)}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.feedActionButton} onPress={() => openCommentsForPost(p)} activeOpacity={0.8}>
            <Feather name="message-circle" size={16} color="#0f172a" />
            <Text style={styles.feedActionText}>{Number(p.comments || 0)}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.feedActionButton} onPress={() => handleSharePost(p)} activeOpacity={0.8}>
            <Feather name="share-2" size={16} color="#0f172a" />
            <Text style={styles.feedActionText}>{Number(p.shares || 0)}</Text>
          </TouchableOpacity>
          <View style={[styles.feedActionItem, { marginLeft: 'auto' }]}>
            <Feather name="eye" size={16} color="#0f172a" />
            <Text style={styles.feedActionText}>{Number(p.views || 0)}</Text>
          </View>
        </View>
        <PostMenuButton dark canDelete={isOwnProfile} label={contentTabLabel} onDelete={() => handleDeletePost(p)} />
      </View>
    );
  };

  // ── Render flags ────────────────────────────────────────────────────────────

  const isWeb = Platform.OS === 'web';
  // TRUE on web when screen is narrow (mobile browser / PWA on phone)
  const isMobileWeb = isWeb && windowWidth < 768;

  // ── Desktop web styles ──────────────────────────────────────────────────────
  const WEB_COL_WIDTH = 935;
  const WEB_THUMB = Math.floor((WEB_COL_WIDTH - 40 - 6) / 3);

  const webSt = {
    root: { flex: 1, backgroundColor: '#fafafa' },
    topBar: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      paddingHorizontal: 24, paddingVertical: 14,
      backgroundColor: '#ffffff', borderBottomWidth: 1, borderBottomColor: '#dbdbdb',
    },
    backBtn: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f1f5f9', ...(Platform.OS === 'web' ? { cursor: 'pointer' } : null) },
    topBarTitle: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
    menuBtn: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
    scroll: { flex: 1 },
    scrollContent: { alignItems: 'center', paddingBottom: 60 },
    col: { width: '100%', maxWidth: 960, marginHorizontal: 'auto', paddingHorizontal: 16 },
    profileCard: { marginTop: 20, backgroundColor: '#ffffff', borderRadius: 18, borderWidth: 1, borderColor: '#e8ebf0', overflow: 'hidden', shadowColor: '#0f172a', shadowOpacity: 0.06, shadowRadius: 18, shadowOffset: { width: 0, height: 6 } },
    coverBand: { height: 110, width: '100%' },
    profileRow: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 28, gap: 28, marginTop: -56 },
    avatarWrap: { width: 132, height: 132, borderRadius: 66, borderWidth: 4, borderColor: '#ffffff', backgroundColor: '#ffffff', flexShrink: 0, overflow: 'hidden' },
    avatar: { width: '100%', height: '100%', borderRadius: 66 },
    profileInfo: { flex: 1, paddingTop: 64 },
    nameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14, marginBottom: 12, flexWrap: 'wrap' },
    name: { fontSize: 24, fontWeight: '700', color: '#0f172a', letterSpacing: -0.3 },
    followBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 18, paddingVertical: 9, borderRadius: 10, backgroundColor: '#0095f6' },
    followBtnActive: { backgroundColor: '#e5e7eb', borderWidth: 1, borderColor: '#d1d5db' },
    followBtnText: { fontSize: 14, fontWeight: '600', color: '#ffffff' },
    followBtnTextActive: { color: '#475569' },
    shareBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 10, backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#dbdbdb' },
    shareBtnText: { fontSize: 14, fontWeight: '600', color: '#0f172a' },
    moreBtn: { padding: 6 },
    statsRow: { flexDirection: 'row', gap: 32, marginBottom: 4 },
    statItem: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
    statNum: { fontSize: 17, fontWeight: '700', color: '#0f172a' },
    statLabel: { fontSize: 14, color: '#64748b', fontWeight: '500' },
    profileBody: { paddingHorizontal: 28, paddingTop: 18, paddingBottom: 24, gap: 12 },
    bioText: { fontSize: 14, color: '#334155', lineHeight: 21 },
    divider: { height: 1, backgroundColor: '#dbdbdb', marginBottom: 0 },
    tabsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 60, position: 'relative', marginBottom: 8 },
    tabBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 14, paddingHorizontal: 4, borderTopWidth: 1, borderTopColor: 'transparent' },
    tabBtnActive: { borderTopColor: '#0f172a' },
    tabText: { fontSize: 12, fontWeight: '600', color: '#737373', letterSpacing: 1 },
    tabTextActive: { color: '#0f172a' },
    gridToggle: { position: 'absolute', right: 0, top: 10, flexDirection: 'row', alignItems: 'center', gap: 14 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', width: '100%', marginTop: 0 },
    gridThumb: { width: '33.333%', aspectRatio: 1, overflow: 'hidden', backgroundColor: '#f1f5f9', position: 'relative', borderWidth: 1, borderColor: '#ffffff' },
    gridThumbImg: { width: '100%', height: '100%' },
    gridOverlay: { position: 'absolute', bottom: 8, left: 8, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },
    gridOverlayText: { fontSize: 11, color: '#ffffff', fontWeight: '600' },
    emptyCard: { alignItems: 'center', paddingVertical: 60 },
    emptyText: { fontSize: 14, color: '#737373', fontWeight: '500' },
  };

  // ── Shared Modals ─────────────────────────────────────────────────────────
  const sharedModals = (
    <>
      <ProfileImageModal visible={modalVisible} imageUri={modalImage} name={modalName} onClose={() => setModalVisible(false)} />
      <ShareProfileSheet visible={shareVisible} onClose={() => setShareVisible(false)} name={name} url={profileShareUrl} message={profileShareMessage} onCopy={handleCopyProfileLink} onMore={handleShareMore} />
      <ReportModal visible={reportVisible} kind="account" onClose={() => setReportVisible(false)} onSubmit={submitAccountReport} />
      <ProfileMenuSheet visible={menuVisible} anchor={menuAnchor} onClose={closeProfileMenu} onCopyLink={handleCopyProfileLink} onReport={handleReport} onBlock={handleBlock} />
      <BlockConfirmModal visible={blockConfirmVisible} name={name} onCancel={() => setBlockConfirmVisible(false)} onConfirm={confirmBlock} />
      <Modal visible={Boolean(followModalType)} transparent animationType="slide" onRequestClose={() => setFollowModalType('')}>
        <TouchableOpacity style={styles.followModalOverlay} activeOpacity={1} onPress={() => setFollowModalType('')}>
          <TouchableWithoutFeedback>
            <View style={[styles.followModalCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.border }]}>
              <View style={[styles.followModalHeader, nativeDark && { borderBottomColor: theme.border }]}>
                <Text style={[styles.followModalTitle, nativeDark && { color: theme.text }]}>{followModalType === 'followers' ? 'Followers' : 'Following'}</Text>
                <TouchableOpacity style={[styles.followModalClose, nativeDark && { backgroundColor: theme.inputBg }]} onPress={() => setFollowModalType('')} activeOpacity={0.75}>
                  <Feather name="x" size={18} color={nativeDark ? theme.text : '#0f172a'} />
                </TouchableOpacity>
              </View>
              <ScrollView style={[styles.followModalList, nativeDark && { backgroundColor: theme.card }]} contentContainerStyle={[styles.followModalListContent, nativeDark && { backgroundColor: theme.card }]}>
                {followModalLoading ? (
                  <View style={{ paddingVertical: 32, alignItems: 'center' }}>
                    <ActivityIndicator size="small" color="#e8732a" />
                    <Text style={[styles.followEmptyText, { marginTop: 8 }]}>Loading...</Text>
                  </View>
                ) : followModalError ? (
                  <Text style={[styles.followEmptyText, nativeDark && { color: theme.textSecondary }]}>{followModalError}</Text>
                ) : (followLists[followModalType] || []).length ? (
                  (followLists[followModalType] || []).map((item) => {
                    const itemUid = item.id != null ? String(item.id).trim() : (item.user_id != null ? String(item.user_id).trim() : '');
                    const itemEmail = String(item.email || item.user_email || '').trim().toLowerCase();
                    const itKey = itemUid || itemEmail || String(item.name || 'user');

                    // Logged-in user khud is row me ho to koi follow/unfollow button nahi dikhega
                    const isMe = Boolean(
                      (viewerId && itemUid && String(viewerId) === itemUid) ||
                      (viewerEmail && itemEmail && viewerEmail === itemEmail)
                    );

                    // Viewer ka is item ke sath follow relation (Instagram model):
                    // Viewer follow karta hai => 'Following'; nahi karta => 'Follow'
                    const isFollowedByViewer = (itemUid && itemUid in followOverrides)
                      ? Boolean(followOverrides[itemUid])
                      : ((itemEmail && itemEmail in followOverrides)
                          ? Boolean(followOverrides[itemEmail])
                          : (UserStore.checkIsFollowingSync?.(itemEmail, itemUid) ?? false));

                    const isBusy = Boolean(
                      followActionInFlightId && (
                        followActionInFlightId === itKey ||
                        (itemUid && followActionInFlightId === itemUid) ||
                        (itemEmail && followActionInFlightId === itemEmail)
                      )
                    );

                    return (
                      <View key={itKey} style={[styles.followUserRow, nativeDark && { borderBottomColor: theme.border, backgroundColor: theme.card }]}>
                        <TouchableOpacity
                          style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
                          activeOpacity={0.8}
                          onPress={() => {
                            setFollowModalType('');
                            navigation.push('UserPublicProfile', {
                              email: item.email,
                              userId: item.id || item.user_id || undefined,
                              author: item,
                            });
                          }}
                        >
                          <View style={{ marginRight: 14, flexShrink: 0 }}>
                            <ProfileAvatar uri={item.profile_image || ''} size={44} style={styles.followUserAvatar} />
                          </View>
                          <View style={styles.followUserInfo}>
                            <NameWithTick name={item.name || 'User'} user={item} style={[styles.followUserName, nativeDark && { color: theme.text }]} />
                            {item.email && (viewerId || viewerEmail) ? (
                              <Text style={[styles.followUserEmail, nativeDark && { color: theme.textSecondary }]} numberOfLines={1}>{item.email}</Text>
                            ) : null}
                          </View>
                        </TouchableOpacity>
                        {!isMe ? (
                          <TouchableOpacity
                            style={isFollowedByViewer ? styles.modalFollowingBtn : styles.modalFollowBtn}
                            activeOpacity={0.8}
                            onPress={(event) => handleToggleFollowUser(item, isFollowedByViewer, event)}
                            disabled={isBusy}
                          >
                            {isBusy ? (
                              <ActivityIndicator size="small" color={isFollowedByViewer ? '#475569' : '#ffffff'} />
                            ) : isFollowedByViewer ? (
                            <Text style={[styles.modalFollowingBtnText, nativeDark && { color: theme.text }]}>Following</Text>
                            ) : (
                              <Text style={styles.modalFollowBtnText}>Follow</Text>
                            )}
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    );
                  })
                ) : (
                  <Text style={[styles.followEmptyText, nativeDark && { color: theme.textSecondary }]}>{followModalType === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}</Text>
                )}
              </ScrollView>
            </View>
          </TouchableWithoutFeedback>
        </TouchableOpacity>
      </Modal>
      <Modal visible={commentModalVisible} transparent animationType="slide" statusBarTranslucent onRequestClose={() => setCommentModalVisible(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={0}>
          <TouchableOpacity style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' }} activeOpacity={1} onPress={() => setCommentModalVisible(false)} />
          <View style={{ backgroundColor: '#ffffff', borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '75%', paddingBottom: Platform.OS === 'android' ? 12 : 0 }}>
            <View style={styles.commentHeader}>
              <Text style={styles.commentTitle}>Comments</Text>
              <TouchableOpacity onPress={() => setCommentModalVisible(false)}><Feather name="x" size={20} color="#64748b" /></TouchableOpacity>
            </View>
            <ScrollView style={styles.commentList} contentContainerStyle={styles.commentListContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {activeComments?.length ? activeComments.map((c) => renderCommentItem(c)) : <Text style={styles.commentEmptyText}>No comments yet.</Text>}
            </ScrollView>
            <View style={[styles.commentInputRow, { borderTopWidth: 1, borderTopColor: '#f1f5f9', paddingTop: 10, paddingHorizontal: 16, paddingBottom: Platform.OS === 'ios' ? 24 : 12, backgroundColor: '#ffffff' }]}>
              <TextInput style={styles.commentInput} placeholder="Write a comment..." placeholderTextColor="#94a3b8" value={commentText} onChangeText={setCommentText} multiline blurOnSubmit={false} onKeyPress={(e) => { if (e?.nativeEvent?.key === 'Enter' && !e?.nativeEvent?.shiftKey) { e?.preventDefault?.(); if (commentText.trim()) handleAddComment(); } }} />
              <TouchableOpacity style={[styles.commentSendBtn, !commentText.trim() && { opacity: 0.6 }]} onPress={handleAddComment} disabled={!commentText.trim()}>
                <Feather name="send" size={16} color="#ffffff" />
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );

  // ══════════════════════════════════════════════════════════════════
  // MOBILE WEB LAYOUT — web par narrow screen (< 768px)
  // Native mobile jaisa layout, windowWidth se dynamic thumb size
  // ══════════════════════════════════════════════════════════════════
  if (isMobileWeb) {
    const MOB_THUMB = Math.floor((windowWidth - 2) / 3);

    return (
      <View style={[styles.root, { backgroundColor: '#fafafa' }, isDark && { backgroundColor: theme.pageBg }]}>
        {sharedModals}

        {/* Top Bar */}
        <ImageBackground source={profileTier.bgImage} resizeMode="cover" imageStyle={RED_HEADER_IMG} style={[styles.topBar, { backgroundColor: profileTier.gradientDark?.[1] || profileTier.accent, borderBottomColor: profileTier.gradientDark?.[2] || profileTier.accent, overflow: 'hidden' }]}>
          <TouchableOpacity style={[styles.backBtn, { backgroundColor: 'rgba(255,255,255,0.22)' }]} onPress={handleBack} activeOpacity={0.8}>
            <Feather name="arrow-left" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={[styles.topBarTitle, { color: '#FFFFFF' }]} numberOfLines={1}>{name}</Text>
          <TouchableOpacity style={[styles.menuBtn, { backgroundColor: 'rgba(255,255,255,0.22)' }]} onPress={() => setMenuVisible(true)} activeOpacity={0.8}>
            <Feather name="more-vertical" size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </ImageBackground>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={pullRefreshing}
              onRefresh={handlePullToRefresh}
              colors={['#b91c1c']}
              tintColor="#b91c1c"
            />
          }
        >

          {/* ── Profile Header ── */}
          <View style={styles.profileSection}>
            <View style={styles.profileTopRow}>
              {/* LEFT: Avatar */}
              <TouchableOpacity
                style={[styles.avatarWrap, { borderColor: pillTheme.border }]}
                
                onPress={() => openImageModal(resolvedProfilePhoto || safePhotoUri, name)}
                activeOpacity={0.85}
              >
               <ProfileAvatar uri={resolvedProfilePhoto || safePhotoUri} size={82} style={styles.avatar}  />
              </TouchableOpacity>

              {/* RIGHT: name + stats */}
              <View style={styles.profileInfo}>
                <View style={styles.nameRow}>
                  <Text style={styles.name} numberOfLines={2}>{name}</Text>
                  {isVerified ? <VerifiedBadge size={22} iconSize={12} /> : null}
                </View>
                <View style={styles.statsRow}>
                  <View style={styles.statBox}>
                    <Text style={styles.statValue}>{postsCount}</Text>
                    <Text style={styles.statLabel}>posts</Text>
                  </View>
                  <TouchableOpacity style={styles.statBox} onPress={() => openFollowListModal('followers')} activeOpacity={0.75}>
                    <Text style={styles.statValue}>
                      {followersCount}
                    </Text>
                    <Text style={styles.statLabel}>followers</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.statBox} onPress={() => openFollowListModal('following')} activeOpacity={0.75}>
                    <Text style={styles.statValue}>{String(followingCount)}</Text>
                    <Text style={styles.statLabel}>following</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {/* Bio + Pills + Location */}
            {shownLocationLine ? (
              <View style={styles.locationLine}>
                <Feather name="map-pin" size={13} color={ORANGE} />
                <Text style={styles.locationLineText} numberOfLines={2}>{shownLocationLine}</Text>
              </View>
            ) : null}
            {accountAge ? (
              <View style={styles.locationLine}>
                <Feather name="calendar" size={13} color="#94a3b8" />
                <Text style={[styles.locationLineText, { color: '#94a3b8' }]}>Member {accountAge}</Text>
              </View>
            ) : null}
                    {subscriptionPillLabel ? (
              <View style={[styles.rolePill, { backgroundColor: pillTheme.bg, borderColor: pillTheme.border }]}>
                <Feather name="star" size={12} color={pillTheme.text} />
                <Text style={[styles.rolePillText, { color: pillTheme.text }]} numberOfLines={1}>{subscriptionPillLabel}</Text>
              </View>
            ) : null}
            {(seatName || seatId) && (seatName || seatId) !== shownPillText ? (
              <View style={[styles.seatPill, { backgroundColor: pillTheme.bg, borderColor: pillTheme.border }]}>
                <Feather name="award" size={12} color={pillTheme.text} />
                <Text style={[styles.seatPillText, { color: pillTheme.text }]} numberOfLines={1}>{seatName || seatId}</Text>
              </View>
            ) : null}
            {shownBio ? <Text style={[styles.bioInline, { marginTop: 6 }]} numberOfLines={4}>{shownBio}</Text> : null}
            {referralCode ? (
  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6, gap: 6 }}>
    <Feather name="gift" size={12} color={REFERRAL_RED} />
    <Text style={{ fontSize: 12, fontWeight: '700', color: '#111111' }}>Referral Code: <Text style={{ color: REFERRAL_RED }}>{referralCode}</Text></Text>
  </View>
) : null}
          </View>

          {/* ── Action Buttons ── */}
          <View style={styles.actionRow}>
                      <TouchableOpacity
              style={[
                styles.subscribeBtn,
                !isFollowing && { backgroundColor: pillTheme.border },
                isFollowing && { backgroundColor: '#e5e7eb', borderWidth: 1, borderColor: '#d1d5db' },
                followLoading && { opacity: 0.7 },
              ]}
              onPress={handleFollow}
              activeOpacity={0.85}
              disabled={followLoading}
            >
              <Feather name={isFollowing ? 'user-check' : 'user-plus'} size={16} color={isFollowing ? '#475569' : '#ffffff'} />
              <Text style={[styles.subscribeBtnText, isFollowing && { color: '#475569' }]}>
                {followLoading ? '...' : isFollowing ? 'Following' : 'Follow'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.shareBtn} onPress={openShareSheet} activeOpacity={0.85}>
                           <Feather name="share-2" size={16} color={pillTheme.border} />
              <Text style={styles.shareBtnText}>Share Profile</Text>
            </TouchableOpacity>
          </View>

          {renderContactCard()}

          {/* ── Tabs ── */}
          <View style={styles.tabsRow}>
            <View style={styles.tabsLeft}>
              <TouchableOpacity
                style={[styles.tabBtn, activeTab === 'posts' && styles.tabBtnActive]}
                onPress={() => setActiveTab('posts')}
                activeOpacity={0.85}
              >
                <Text style={[styles.tabText, activeTab === 'posts' && styles.tabTextActive]}>Posts</Text>
              </TouchableOpacity>
              {showDocuments ? (
                <TouchableOpacity
                  style={[styles.tabBtn, activeTab === 'documents' && styles.tabBtnActive]}
                  onPress={() => setActiveTab('documents')}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.tabText, activeTab === 'documents' && styles.tabTextActive]}>ID & Letter</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            {activeTab === 'posts' && sortedPosts.length > 0 ? (
              <View style={styles.gridToggleIcons}>
                <TouchableOpacity onPress={() => setGridView(true)} activeOpacity={0.8}>
                  <Feather name="grid" size={18} color={gridView ? ORANGE : '#94a3b8'} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setGridView(false)} activeOpacity={0.8}>
                  <Feather name="list" size={18} color={!gridView ? ORANGE : '#94a3b8'} />
                </TouchableOpacity>
              </View>
            ) : null}
          </View>

          {effectiveTab !== 'documents' ? (
            <ProfileContentTabs active={contentTab} onChange={setContentTab} accent={profileTier?.accent || ORANGE} />
          ) : null}

          {/* ── Tab Content ── */}
          {effectiveTab === 'documents' ? (
            renderDocumentsTab(true)
          ) : sortedPosts.length ? (
            gridView ? (
              // 3-col grid — tiles sized from live windowWidth
              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                {sortedPosts.map((p) => {
                  const isFilePost = p.mediaType === 'File' || Number(p.type) === 3 || Number(p.media_type) === 3;
                  const imgCandidates = isFilePost ? [] : [
                    ...(Array.isArray(p.images) ? p.images : []),
                    p.image, p.thumbnail, p.thumb, p.cover_image, p.coverImage,
                    p.featured_image, p.featuredImage, p.photo,
                  ].map((u) => String(u || '').trim()).filter((u) => u && u !== 'null' && u !== 'undefined');
                  const thumb = imgCandidates.length ? imgCandidates[0] : null;
                  const hasVideo = Boolean(String(p.video || p.videoUrl || p.video_url || '').trim());
                  const titleSnippet = String(p.title || '').trim().slice(0, 60);
                  return (
                    <TouchableOpacity
                      key={p.id || p.title}
                      style={{ width: '33.333%', aspectRatio: 1, overflow: 'hidden', backgroundColor: '#f1f5f9', position: 'relative', borderWidth: 0.5, borderColor: '#ffffff' }}
                      onPress={() => openPost(p)}
                      activeOpacity={0.88}
                    >
                      {thumb ? (
                        <PostCardImage rawUri={thumb} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                      ) : hasVideo ? (
                        <View style={{ flex: 1, backgroundColor: '#0b1220', alignItems: 'center', justifyContent: 'center' }}>
                          <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' }}>
                            <Feather name="play" size={18} color="#ffffff" />
                          </View>
                          {titleSnippet ? <Text numberOfLines={2} style={{ fontSize: 9, color: 'rgba(255,255,255,0.7)', textAlign: 'center', marginTop: 4, paddingHorizontal: 4 }}>{titleSnippet}</Text> : null}
                        </View>
                      ) : getPostFile(p) ? (
                        <DocumentThumb file={getPostFile(p)} title={titleSnippet} />
                      ) : (
                        <View style={{ flex: 1, backgroundColor: '#f1f5f9', alignItems: 'center', justifyContent: 'center' }}>
                          <Feather name="file-text" size={22} color="#cbd5e1" />
                          {titleSnippet ? <Text numberOfLines={3} style={{ fontSize: 9, color: '#94a3b8', textAlign: 'center', marginTop: 4, paddingHorizontal: 4 }}>{titleSnippet}</Text> : null}
                        </View>
                      )}
                      <View style={{ position: 'absolute', bottom: 5, left: 5, flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 5, paddingHorizontal: 5, paddingVertical: 2 }}>
                        <Feather name="eye" size={10} color="#ffffff" />
                        <Text style={{ fontSize: 10, color: '#ffffff', fontWeight: '600' }}>{Number(p.views || 0)}</Text>
                      </View>
                      <PostMenuButton canDelete={isOwnProfile} label={contentTabLabel} onDelete={() => handleDeletePost(p)} />
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : (
              <View style={{ paddingTop: 10 }}>
                {sortedPosts.map((p) => renderFeedCard(p))}
              </View>
            )
          ) : (
            <View style={styles.activityCard}>
              <Text style={styles.mutedText}>{allSortedPosts.length ? contentEmptyText : 'No posts found.'}</Text>
            </View>
          )}

        </ScrollView>
      </View>
    );
  }

  // ══════════════════════════════════════════════════════════════════
  // DESKTOP WEB LAYOUT — Instagram-style (>= 768px)
  // ══════════════════════════════════════════════════════════════════
  if (isWeb) {
    return (
      <View style={webSt.root}>
        {sharedModals}

        {/* ── Top Bar ── */}
                  <ImageBackground source={profileTier.bgImage} resizeMode="cover" imageStyle={RED_HEADER_IMG} style={[webSt.topBar, { backgroundColor: profileTier.gradientDark?.[1] || profileTier.accent, borderBottomColor: profileTier.gradientDark?.[2] || profileTier.accent, overflow: 'hidden' }]}>
          <TouchableOpacity style={[webSt.backBtn, { backgroundColor: 'rgba(255,255,255,0.22)' }]} onPress={handleBack} activeOpacity={0.8}>
            <Feather name="arrow-left" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={[webSt.topBarTitle, { color: '#FFFFFF' }]}>Profile</Text>
          <TouchableOpacity ref={topBarMoreRef} style={[webSt.menuBtn, { backgroundColor: 'rgba(255,255,255,0.22)' }]} onPress={() => openProfileMenu(topBarMoreRef)} activeOpacity={0.8}>
            <Feather name="more-vertical" size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </ImageBackground>

        <ScrollView
          style={webSt.scroll}
          contentContainerStyle={webSt.scrollContent}
          showsVerticalScrollIndicator={Platform.OS === 'web'}
          refreshControl={
            <RefreshControl
              refreshing={pullRefreshing}
              onRefresh={handlePullToRefresh}
              colors={['#b91c1c']}
              tintColor="#b91c1c"
            />
          }
        >
          <View style={webSt.col}>

            {/* ── Profile Header Card (professional) ── */}
            <View style={webSt.profileCard}>
              <ImageBackground source={profileTier.bgImage} resizeMode="cover" imageStyle={RED_HEADER_IMG} style={[webSt.coverBand, { backgroundColor: profileTier.gradientDark?.[1] || profileTier.accent }]} />
              <View style={webSt.profileRow}>
                <TouchableOpacity
                  style={[webSt.avatarWrap, { borderColor: '#ffffff' }]}
                  onPress={() => openImageModal(resolvedProfilePhoto || safePhotoUri, name)}
                  activeOpacity={0.85}
                >
                  <ProfileAvatar uri={resolvedProfilePhoto || safePhotoUri} size={132} style={webSt.avatar}  />
                </TouchableOpacity>

                <View style={webSt.profileInfo}>
                  <View style={webSt.nameRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
                      <Text style={webSt.name} numberOfLines={2}>{name}</Text>
                      {isVerified ? <VerifiedBadge size={22} iconSize={13} /> : null}
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <TouchableOpacity
                        style={[webSt.followBtn, !isFollowing && { backgroundColor: pillTheme.border }, isFollowing && webSt.followBtnActive, followLoading && { opacity: 0.7 }]}
                        onPress={handleFollow}
                        activeOpacity={0.85}
                        disabled={followLoading}
                      >
                        <Feather name={isFollowing ? 'user-check' : 'user-plus'} size={15} color={isFollowing ? '#475569' : '#ffffff'} />
                        <Text style={[webSt.followBtnText, isFollowing && webSt.followBtnTextActive]}>
                          {followLoading ? '...' : isFollowing ? 'Following' : 'Follow'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={webSt.shareBtn} onPress={openShareSheet} activeOpacity={0.85}>
                        <Feather name="share-2" size={15} color="#0f172a" />
                        <Text style={webSt.shareBtnText}>Share Profile</Text>
                      </TouchableOpacity>
                      <TouchableOpacity ref={cardMoreRef} style={webSt.moreBtn} onPress={() => openProfileMenu(cardMoreRef)} activeOpacity={0.8}>
                        <Feather name="more-horizontal" size={20} color="#0f172a" />
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={webSt.statsRow}>
                    <View style={webSt.statItem}>
                      <Text style={webSt.statNum}>{postsCount}</Text>
                      <Text style={webSt.statLabel}>posts</Text>
                    </View>
                    <TouchableOpacity style={webSt.statItem} onPress={() => openFollowListModal('followers')} activeOpacity={0.75}>
                      <Text style={webSt.statNum}>{followersCount}</Text>
                      <Text style={webSt.statLabel}>followers</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={webSt.statItem} onPress={() => openFollowListModal('following')} activeOpacity={0.75}>
                      <Text style={webSt.statNum}>{followingCount}</Text>
                      <Text style={webSt.statLabel}>following</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>

              <View style={webSt.profileBody}>
                {shownBio ? <Text style={webSt.bioText}>{shownBio}</Text> : null}
                {hasContactCard ? renderDetailRows(2) : null}
                {referralCode ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: hasContactCard ? 10 : 0 }}>
                    <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FEF2F2' }}>
                      <Feather name="gift" size={14} color={REFERRAL_RED} />
                    </View>
                    <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#111111' }}>Referral Code: <Text style={{ color: REFERRAL_RED }}>{referralCode}</Text></Text>
                  </View>
                ) : null}
              </View>
            </View>

            <View style={{ height: 16 }} />

            {/* ── Divider ── */}
            <View style={webSt.divider} />

            {/* ── Tabs ── */}
            <View style={webSt.tabsRow}>
              <TouchableOpacity
                style={[webSt.tabBtn, activeTab === 'posts' && webSt.tabBtnActive]}
                onPress={() => setActiveTab('posts')}
                activeOpacity={0.85}
              >
                <Feather name="grid" size={12} color={activeTab === 'posts' ? '#0f172a' : '#737373'} />
                <Text style={[webSt.tabText, activeTab === 'posts' && webSt.tabTextActive]}>POSTS</Text>
              </TouchableOpacity>
              {showDocuments ? (
                <TouchableOpacity
                  style={[webSt.tabBtn, activeTab === 'documents' && webSt.tabBtnActive]}
                  onPress={() => setActiveTab('documents')}
                  activeOpacity={0.85}
                >
                  <Feather name="credit-card" size={12} color={activeTab === 'documents' ? '#0f172a' : '#737373'} />
                  <Text style={[webSt.tabText, activeTab === 'documents' && webSt.tabTextActive]}>ID & LETTER</Text>
                </TouchableOpacity>
              ) : null}

              {activeTab === 'posts' && sortedPosts.length > 0 ? (
                <View style={webSt.gridToggle}>
                  <TouchableOpacity onPress={() => setGridView(true)} activeOpacity={0.8}>
                    <Feather name="grid" size={18} color={gridView ? ORANGE : '#94a3b8'} />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setGridView(false)} activeOpacity={0.8}>
                    <Feather name="list" size={18} color={!gridView ? ORANGE : '#94a3b8'} />
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>

            {effectiveTab !== 'documents' ? (
              <ProfileContentTabs active={contentTab} onChange={setContentTab} accent={profileTier?.accent || ORANGE} />
            ) : null}

            {/* ── Posts Grid / List / Empty ── */}
            {effectiveTab === 'documents' ? (
              renderDocumentsTab(false)
            ) : sortedPosts.length ? (
              gridView ? (
                <View style={webSt.grid}>
                  {sortedPosts.map((p) => {
                    const isFilePost = p.mediaType === 'File' || Number(p.type) === 3 || Number(p.media_type) === 3;
                    const imageCandidates = isFilePost ? [] : [
                      ...(Array.isArray(p.images) ? p.images : []),
                      p.image, p.thumbnail, p.thumb, p.cover_image, p.coverImage,
                      p.featured_image, p.featuredImage, p.photo,
                    ].map((u) => String(u || '').trim()).filter((u) => u && u !== 'null' && u !== 'undefined');
                    const thumb = imageCandidates.length ? imageCandidates[0] : null;
                    const hasVideo = Boolean(String(p.video || p.videoUrl || p.video_url || '').trim());
                    const titleSnippet = String(p.title || '').trim().slice(0, 60);
                    return (
                      <TouchableOpacity
                        key={p.id || p.title}
                        style={webSt.gridThumb}
                        onPress={() => openPost(p)}
                        activeOpacity={0.88}
                      >
                        {thumb ? (
                          <PostCardImage rawUri={thumb} style={webSt.gridThumbImg} resizeMode="cover" />
                        ) : hasVideo ? (
                          <View style={[webSt.gridThumbImg, { backgroundColor: '#0b1220', alignItems: 'center', justifyContent: 'center' }]}>
                            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' }}>
                              <Feather name="play" size={22} color="#ffffff" />
                            </View>
                            {titleSnippet ? <Text numberOfLines={2} style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)', textAlign: 'center', marginTop: 8, paddingHorizontal: 8 }}>{titleSnippet}</Text> : null}
                          </View>
                        ) : getPostFile(p) ? (
                          <View style={webSt.gridThumbImg}><DocumentThumb file={getPostFile(p)} title={titleSnippet} /></View>
                        ) : (
                          <View style={[webSt.gridThumbImg, { backgroundColor: '#f1f5f9', alignItems: 'center', justifyContent: 'center' }]}>
                            <Feather name="file-text" size={28} color="#cbd5e1" />
                            {titleSnippet ? <Text numberOfLines={3} style={{ fontSize: 10, color: '#94a3b8', textAlign: 'center', marginTop: 6, paddingHorizontal: 8 }}>{titleSnippet}</Text> : null}
                          </View>
                        )}
                        <View style={webSt.gridOverlay}>
                          <Feather name="eye" size={13} color="#ffffff" />
                          <Text style={webSt.gridOverlayText}>{Number(p.views || 0)}</Text>
                        </View>
                        <PostMenuButton canDelete={isOwnProfile} label={contentTabLabel} onDelete={() => handleDeletePost(p)} />
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ) : (
                <View style={{ paddingTop: 10, maxWidth: 600, alignSelf: 'center', width: '100%' }}>
                  {sortedPosts.map((p) => renderFeedCard(p))}
                </View>
              )
            ) : (
              <View style={webSt.emptyCard}>
                <Feather name="camera-off" size={40} color="#cbd5e1" style={{ marginBottom: 12 }} />
                <Text style={webSt.emptyText}>{contentEmptyText}</Text>
              </View>
            )}

          </View>
        </ScrollView>
      </View>
    );
  }

  // ══════════════════════════════════════════════════════════════════
  // NATIVE MOBILE LAYOUT (iOS / Android)
  // Design: apni profile (ProfileScreen) jaisa — tier ka cover image,
  // beech me avatar, white card me naam/stats/pill, aur Edit Profile ki
  // jagah Follow + Share. Cover ka color profile OWNER ke role/tier se aata hai.
  // ══════════════════════════════════════════════════════════════════
  const showShield = profileTier.key !== 'common';
  const followedBg = '#E5E7EB';

  return (
    <View style={[{ flex: 1, backgroundColor: '#FFFFFF' }, nativeDark && { backgroundColor: theme.pageBg }]}>
      {sharedModals}

      <ScrollView style={ProfileStyles.scrollView} contentContainerStyle={{ paddingBottom: 40 }} showsVerticalScrollIndicator={false}>

        {/* ── Cover (tier image) + back / menu ── */}
        <ImageBackground
                  source={profileTier.bgImage}
          resizeMode="cover"
          style={[ProfileStyles.greenHeader, { backgroundColor: profileTier.gradientDark?.[1] || profileTier.accent }]}
          imageStyle={ProfileStyles.greenHeaderImage}
        >
          <View style={[ProfileStyles.greenHeaderTop, { paddingTop: insets.top + 8 }]}>
            <TouchableOpacity style={ProfileStyles.greenHeaderIcon} onPress={handleBack} activeOpacity={0.8}>
              <Feather name="arrow-left" size={20} color="#FFFFFF" />
            </TouchableOpacity>
            <TouchableOpacity style={ProfileStyles.greenHeaderIcon} onPress={() => setMenuVisible(true)} activeOpacity={0.8}>
              <Feather name="more-vertical" size={20} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </ImageBackground>

        {/* ── Profile card ── */}
        <View style={[ProfileStyles.summaryCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
          <View style={ProfileStyles.profileCardAvatarWrap}>
            <TouchableOpacity
              style={ProfileStyles.profileCardAvatarRing}
              onPress={() => openImageModal(resolvedProfilePhoto || safePhotoUri, name)}
              activeOpacity={0.85}
            >
              <ProfileAvatar uri={resolvedProfilePhoto || safePhotoUri} size={100} style={ProfileStyles.profileCardAvatar}  />
            </TouchableOpacity>
            {showShield ? (
              <View style={ProfileStyles.roleShieldBadge} pointerEvents="none">
                <MaterialCommunityIcons name="shield" size={40} color={profileTier.accent} />
                <MaterialCommunityIcons name="crown" size={17} color="#FFD700" style={ProfileStyles.roleShieldCrown} />
              </View>
            ) : null}
          </View>

          <View style={ProfileStyles.profileCardBody}>
            <View style={[ProfileStyles.profileCardNameRow, Platform.OS !== 'web' && { flexWrap: 'nowrap', paddingHorizontal: 16 }]}>
              <Text
                style={[ProfileStyles.profileCardName, nativeDark && { color: theme.text }, Platform.OS !== 'web' && { flexShrink: 1, textAlign: 'center' }]}
                numberOfLines={2}
                {...(Platform.OS !== 'web' ? { adjustsFontSizeToFit: true, minimumFontScale: 0.5 } : null)}
              >{name}</Text>
              {isVerified ? <VerifiedBadge size={20} /> : null}
            </View>
            {shownState || shownLocationLine ? (
              <View style={ProfileStyles.profileCardLocation}>
                <MaterialIcons name="location-on" size={11} color={nativeDark ? theme.textSecondary : '#555555'} />
                <Text style={[ProfileStyles.profileCardLocationText, nativeDark && { color: theme.textSecondary }]}>{shownState ? `${shownState}, India` : shownLocationLine}</Text>
              </View>
            ) : null}
            {shownBio ? <Text style={[ProfileStyles.profileCardBioText, nativeDark && { color: theme.textSecondary }]} numberOfLines={4}>{shownBio}</Text> : null}
          </View>

          <View style={ProfileStyles.profileStatsExact}>
            <View style={ProfileStyles.profileStatExact}>
              <Text style={[ProfileStyles.profileStatNumberExact, nativeDark && { color: theme.text }]}>{postsCount}</Text>
              <Text style={[ProfileStyles.profileStatLabelExact, nativeDark && { color: theme.textSecondary }]}>Posts</Text>
            </View>
            <TouchableOpacity style={ProfileStyles.profileStatExact} onPress={() => openFollowListModal('followers')} activeOpacity={0.75}>
              <Text style={[ProfileStyles.profileStatNumberExact, nativeDark && { color: theme.text }]}>{followersCount}</Text>
              <Text style={[ProfileStyles.profileStatLabelExact, nativeDark && { color: theme.textSecondary }]}>Followers</Text>
            </TouchableOpacity>
            <TouchableOpacity style={ProfileStyles.profileStatExact} onPress={() => openFollowListModal('following')} activeOpacity={0.75}>
              <Text style={[ProfileStyles.profileStatNumberExact, nativeDark && { color: theme.text }]}>{String(followingCount)}</Text>
              <Text style={[ProfileStyles.profileStatLabelExact, nativeDark && { color: theme.textSecondary }]}>Following</Text>
            </TouchableOpacity>
          </View>

          <LinearGradient
            colors={profileTier.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={ProfileStyles.premiumPillExact}
          >
            <Text style={ProfileStyles.premiumPillTextExact} numberOfLines={2}>{subscriptionPillLabel}</Text>
          </LinearGradient>

          {/* Edit Profile ki jagah Follow, add-person ki jagah Share */}
          <View style={ProfileStyles.profileActionsExact}>
            <TouchableOpacity
              style={[ProfileStyles.editProfileExact, followLoading && { opacity: 0.7 }]}
              onPress={handleFollow}
              activeOpacity={0.85}
              disabled={followLoading}
            >
              {isFollowing ? (
                <View style={[ProfileStyles.editProfileGradient, { flexDirection: 'row', gap: 6, backgroundColor: followedBg }]}>
                  <Feather name="user-check" size={15} color="#475569" />
                  <Text style={[ProfileStyles.editProfileExactText, { color: '#475569' }]}>{followLoading ? '...' : 'Following'}</Text>
                </View>
              ) : (
                <LinearGradient
                  colors={profileTier.gradientDark}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={[ProfileStyles.editProfileGradient, { flexDirection: 'row', gap: 6 }]}
                >
                  <Feather name="user-plus" size={15} color="#FFFFFF" />
                  <Text style={ProfileStyles.editProfileExactText}>{followLoading ? '...' : 'Follow'}</Text>
                </LinearGradient>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[ProfileStyles.addPersonExact, { height: 40, width: 44, borderColor: profileTier.accent }, nativeDark && { backgroundColor: theme.inputBg }]}
              onPress={handleShareProfile}
              activeOpacity={0.85}
            >
              <Feather name="share-2" size={16} color={profileTier.accent} />
            </TouchableOpacity>
          </View>
        </View>

        {/* ── Referral code (sirf jab owner ne role/subscription liya ho) — code red, label black ── */}
        {referralCode ? (
          <View style={[ProfileStyles.metricRowCard, { marginTop: 12 }, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
            <View style={[ProfileStyles.metricIconWrap, { backgroundColor: '#FEF2F2' }]}>
              <Feather name="gift" size={17} color={REFERRAL_RED} />
            </View>
            <View style={ProfileStyles.metricBody}>
              <Text style={[ProfileStyles.metricLabel, { color: nativeDark ? theme.textSecondary : '#111111' }]}>Referral Code</Text>
              <Text style={[ProfileStyles.metricValue, { color: REFERRAL_RED }]}>{referralCode}</Text>
            </View>
            <TouchableOpacity style={ProfileStyles.metricCopyBtn} onPress={handleCopyReferralCode} activeOpacity={0.8}>
              <Text style={ProfileStyles.metricCopyBtnText}>Copy</Text>
            </TouchableOpacity>
          </View>
        ) : null}


        {renderContactCard()}

        {/* ── Tabs: Posts | ID & Letter ── */}
        <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: nativeDark ? theme.border : '#E5E7EB', marginTop: 12 }}>
          {[{ key: 'posts', label: 'Posts' }, ...(showDocuments ? [{ key: 'documents', label: 'ID & Letter' }] : [])].map((t) => {
            const active = activeTab === t.key;
            return (
              <TouchableOpacity
                key={t.key}
                style={{ flex: 1, alignItems: 'center', paddingVertical: 12, borderBottomWidth: 2, borderBottomColor: active ? profileTier.accent : 'transparent' }}
                onPress={() => setActiveTab(t.key)}
                activeOpacity={0.85}
              >
              <Text style={{ fontSize: 14, fontWeight: '700', color: active ? profileTier.accent : (nativeDark ? theme.textSecondary : '#64748B') }}>{t.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {activeTab === 'posts' && sortedPosts.length > 0 ? (
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 10 }}>
            <TouchableOpacity onPress={() => setGridView(true)} activeOpacity={0.8}>
              <Feather name="grid" size={18} color={gridView ? profileTier.accent : '#94a3b8'} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setGridView(false)} activeOpacity={0.8}>
              <Feather name="list" size={18} color={!gridView ? profileTier.accent : '#94a3b8'} />
            </TouchableOpacity>
          </View>
        ) : null}

        {effectiveTab !== 'documents' ? (
          <View style={{ paddingTop: 8 }}>
            <ProfileContentTabs active={contentTab} onChange={setContentTab} accent={profileTier?.accent || ORANGE} />
          </View>
        ) : null}

        {/* ── Tab Content ── */}
        {effectiveTab === 'documents' ? (
          renderDocumentsTab(true)
        ) : sortedPosts.length ? (
          gridView ? (
            <View style={styles.postGrid}>
              {sortedPosts.map((p) => renderGridThumb(p))}
            </View>
          ) : (
            <View style={{ paddingTop: 4 }}>
              {sortedPosts.map((p) => renderFeedCard(p))}
            </View>
          )
        ) : (
          <View style={[styles.activityCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
            <Text style={[styles.mutedText, nativeDark && { color: theme.textSecondary }]}>{allSortedPosts.length ? contentEmptyText : 'No posts found.'}</Text>
          </View>
        )}

      </ScrollView>
    </View>
  );
}
