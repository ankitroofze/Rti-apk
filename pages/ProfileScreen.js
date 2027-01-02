// ProfileScreen.js - Complete updated file with scroll fixes

import { smartGoBack } from '../utils/smartBack';
import { useQuickMenuRedirect } from '../utils/useQuickMenuRedirect';
import NameWithTick from '../components/NameWithTick';
import ProfileAvatar from '../components/ProfileAvatar';
import { Feather, MaterialIcons, MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';
import { AuthAPI } from '../auth/ClientAPI/AuthApi';
import { LinearGradient } from 'expo-linear-gradient';
import ModuleWebHeader from '../components/Modulewebheader';
import { useFocusEffect } from '@react-navigation/native';
import { getEngagement, defaultApplyEngagement, useEngagementSync, persistLikedLocal, getLikedLocal } from '../utils/newsEngagementStore';
import useLiveRefresh from '../utils/useLiveRefresh';
import { useTheme } from '../contexts/ThemeContext';

import * as ImagePicker from 'expo-image-picker';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Clipboard,
  Image,
  ImageBackground,
  Platform,
  Modal,
  Pressable,
  Share,
  ScrollView,


  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Text, TextInput } from '../components/LocalizedText';
import AutoAppointmentLetterPreview from '../components/AppointmentLetterPreview';
import AppNavbar from '../components/AppNavbar';
import AutoIdCardPreview from '../components/IdCardPreview';
import AutoIdCardBackPreview from '../components/IdCardBackPreview';
import ScaledCard from '../components/ScaledCard';
import PostGridThumb from '../components/PostGridThumb';
import DocumentThumb, { getPostFile, isImageFile } from '../components/DocumentThumb';
import ProfileContentTabs from '../components/ProfileContentTabs';
import { CONTENT_TABS, countPostsByKind, getPostKind as getContentKind, isProfileItemExpired } from '../components/profileContent';
import { PageLoader, useAppFontsReady } from '../components/WebReadyGate';
import VerifiedBadge from '../components/VerifiedBadge';
import { useToast } from '../components/ui/ToastProvider';
import { UserStore } from '../store/UserStore';
import { showFollowSparkle } from '../utils/followSparkle';
import { PROFILE_TIERS, SEAT_ID_TO_TIER } from '../constants/profileConstants';
import ProfileStyles from '../styles/ProfileStyles';
import { AVATAR_IMAGE } from '../utils/profileHelpers';
import { RankBadge, ReferralCodeCard, SavedProfileCard, ProfileCompletionRow, RankRow } from '../components/ProfileComponents';
import { initialForm, MAX_IMAGE_SIZE, DEFAULT_AVATAR } from '../constants/profileConstants';
import { getResponsiveWindowWidth } from '../utils/webDevice';
import {
  getRank,
  generateReferralCode,
  generateMemberId,
  hasDocumentSource,
  safeName,
  getProfileTier,
  requirePremium,
} from '../utils/profileHelpers';
import { compressImageToBase64 } from '../utils/imageHandling';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { buildIdCardFrontAndBackHtml, buildAppointmentLetterHtml } from '../utils/documentGenerator';

const withTimeout = (promise, ms = 7000, fallback = null) =>
  Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);

// The same news can arrive from the cached profile and `/my-news` with a
// different ID field name after an edit. Treat those aliases as one post.
const postIdentity = (item) => {
  const id = item?.id ?? item?._id ?? item?.news_id ?? item?.newsId;
  return id === undefined || id === null || String(id).trim() === '' ? '' : String(id);
};

// ── Web-only inline styles ─────────────────────────────────────────────────────
const WEB_COL = 935;
// ✅ Backend jab plan ka naam match nahi kar paata to 'Subscription Plan' placeholder aata hai —
// usse asli plan naam mat samjho, tab 'Premium User' (tier label) dikhao.
const realPlanName = (n) => { const v = String(n || '').trim(); return v && v.toLowerCase() !== 'subscription plan' ? v : ''; };

const ORANGE = '#F97316';

const w = {
  root:        { flex: 1, backgroundColor: '#ffffff', minHeight: '100vh', fontFamily: 'Roboto, sans-serif' },
  topBar:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24, paddingVertical: 13, backgroundColor: '#ffffff', borderBottomWidth: 1, borderBottomColor: '#dbdbdb' },
  topBarNarrow: { flexDirection: 'column', alignItems: 'stretch', gap: 12 },
  topLeft:     { flexDirection: 'row', alignItems: 'center', gap: 10 },
  topLeftNarrow: { flexWrap: 'wrap', gap: 12 },
  topRight:    { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topRightNarrow: { flexWrap: 'wrap', justifyContent: 'flex-start', width: '100%', gap: 8 },
  backBtn:     { width: 40, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  topBarTitle: { fontSize: 16, fontWeight: '700', color: '#0f172a', fontFamily: 'Roboto, sans-serif' },
  iconBtn:     { width: 36, height: 36, borderRadius: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent', borderWidth: 0 },
  scroll:      { flex: 1 },
  scrollContent: { alignItems: 'center', paddingBottom: 60 },
  col:         { width: WEB_COL, maxWidth: '100%', paddingHorizontal: 20 },

  // Profile header row
  profileRow:  { flexDirection: 'row', alignItems: 'flex-start', paddingTop: 44, paddingBottom: 28, gap: 80 },
  profileRowNarrow: { flexDirection: 'column', alignItems: 'center', gap: 24 },
  avatarWrap:  { width: 160, height: 160, borderRadius: 80, borderWidth: 3, borderColor: ORANGE, flexShrink: 0, overflow: 'hidden', backgroundColor: '#FFF7ED' },
  avatarWrapNarrow: { alignSelf: 'center' },
  avatar:      { width: '100%', height: '100%' },
  profileInfo: { flex: 1, paddingTop: 8 },
  profileInfoNarrow: { width: '100%' },

  legacyNameRow:     { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 20, flexWrap: 'wrap' },
  name:        { fontSize: 26, fontWeight: '300', color: '#0f172a', letterSpacing: -0.3, fontFamily: 'Roboto, sans-serif' },

  editBtn:     { paddingHorizontal: 18, paddingVertical: 8, borderRadius: 3, backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#dbdbdb' },
  editBtnText: { fontSize: 14, fontWeight: '600', color: '#0f172a', fontFamily: 'Roboto, sans-serif' },
  
  moreBtn:     { padding: 4 },

  statsRow:    { flexDirection: 'row', gap: 44, marginBottom: 18 },
  statsRowNarrow: { flexWrap: 'wrap', gap: 20, justifyContent: 'space-between' },
  legacyStatItem:    { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  legacyStatNum:     { fontSize: 16, fontWeight: '600', color: '#0f172a', fontFamily: 'Roboto, sans-serif' },
  legacyStatLabel:   { fontSize: 16, color: '#0f172a', fontFamily: 'Roboto, sans-serif' },

  bioSection:  { gap: 5 },
  bioName:     { fontSize: 14, fontWeight: '700', color: '#0f172a', fontFamily: 'Roboto, sans-serif' },
  bioText:     { fontSize: 14, color: '#0f172a', lineHeight: 20, fontFamily: 'Roboto, sans-serif' },
  bioMeta:     { fontSize: 14, color: '#737373', fontFamily: 'Roboto, sans-serif' },
  rankRow:     { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  rankText:    { fontSize: 14, fontWeight: '600', fontFamily: 'Roboto, sans-serif' },

  divider:     { height: 1, backgroundColor: '#dbdbdb', marginTop: 8 },

  // Info cards below divider
  cardsRow:    { paddingTop: 28, gap: 16 },
  cardsRowNarrow: { flexDirection: 'column' },

  // Combined stats row (Profile Completion, Referral, Rank in one line) - No border
  combinedStatsRow: { 
    flexDirection: 'row', 
    justifyContent: 'space-between', 
    alignItems: 'center',
    backgroundColor: '#ffffff', 
    borderRadius: 6, 
    padding: 16, 
    borderWidth: 0,
    borderColor: 'transparent',
    marginBottom: 16,
    gap: 12,
  },
  combinedStatsItem: { flex: 1, alignItems: 'center' },
  combinedStatsDivider: { width: 1, height: 40, backgroundColor: '#e2e8f0' },
  combinedStatsLabel: { fontSize: 11, color: '#64748b', fontWeight: '500', marginBottom: 4, textAlign: 'center', fontFamily: 'Roboto, sans-serif' },
  combinedStatsValue: { fontSize: 18, fontWeight: '700', color: '#0f172a', textAlign: 'center', fontFamily: 'Roboto, sans-serif' },
  combinedStatsSub: { fontSize: 10, color: '#64748b', marginTop: 2, textAlign: 'center', fontFamily: 'Roboto, sans-serif' },
  referralCodeCompact: { fontSize: 14, fontWeight: '800', color: ORANGE, textAlign: 'center', fontFamily: 'Roboto, sans-serif' },
  copyBtnCompact: { marginTop: 4, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: '#f1f5f9', borderRadius: 3 },
  copyBtnTextCompact: { fontSize: 10, fontWeight: '600', color: '#0f172a', fontFamily: 'Roboto, sans-serif' },

  // Progress card (keep for backward compatibility but hide if needed)
  progressCard: { backgroundColor: '#ffffff', borderRadius: 6, padding: 20, borderWidth: 1, borderColor: '#e2e8f0' },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 },
  progressLabel: { fontSize: 13, color: '#64748b', fontWeight: '600', marginBottom: 4, fontFamily: 'Roboto, sans-serif' },
  progressVal:   { fontSize: 24, fontWeight: '800', color: '#0f172a', fontFamily: 'Roboto, sans-serif' },
  memberIdLabel: { fontSize: 13, color: '#64748b', fontWeight: '600', marginBottom: 4, textAlign: 'right', fontFamily: 'Roboto, sans-serif' },
  memberIdVal:   { fontSize: 15, fontWeight: '800', color: ORANGE, textAlign: 'right', fontFamily: 'Roboto, sans-serif' },
  progressTrack: { height: 6, backgroundColor: '#f1f5f9', borderRadius: 3, marginBottom: 16, overflow: 'hidden' },
  progressFill:  { height: '100%', backgroundColor: '#0f172a', borderRadius: 3 },

  // Two-col layout for cards
  twoCol:      { flexDirection: 'row', gap: 16 },
  twoColNarrow: { flexDirection: 'column' },
  halfCard:    { flex: 1, backgroundColor: '#ffffff', borderRadius: 6, padding: 20, borderWidth: 1, borderColor: '#e2e8f0' },
  fullCard:    { backgroundColor: '#ffffff', borderRadius: 6, padding: 20, borderWidth: 1, borderColor: '#e2e8f0' },
  fullCardWithHeader: { backgroundColor: '#ffffff', borderRadius: 6, padding: 20, borderWidth: 0, position: 'relative' },
  
  // Edit button inside profile details card - now text only, orange, no border
  editInsideBtn: { position: 'absolute', top: 12, right: 12, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 3, backgroundColor: 'transparent', borderWidth: 0, zIndex: 10 },
  editInsideBtnText: { fontSize: 12, fontWeight: '600', color: ORANGE, fontFamily: 'Roboto, sans-serif' },

  sectionTitle: { fontSize: 14, fontWeight: '700', color: '#0f172a', marginBottom: 12, fontFamily: 'Roboto, sans-serif' },

  // Guest
  legacyGuestCard:   { backgroundColor: '#ffffff', borderRadius: 6, padding: 40, alignItems: 'center', gap: 14, borderWidth: 1, borderColor: '#e2e8f0', marginTop: 28 },
  legacyGuestTitle:  { fontSize: 22, fontWeight: '700', color: '#0f172a', fontFamily: 'Roboto, sans-serif' },
  legacyGuestText:   { fontSize: 14, color: '#64748b', textAlign: 'center', fontFamily: 'Roboto, sans-serif' },
  
  // Glossy Login Button
  loginBtn:    { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: ORANGE, paddingHorizontal: 28, paddingVertical: 14, borderRadius: 6, borderTopWidth: 1.5, borderTopColor: 'rgba(255, 255, 255, 0.55)', borderWidth: 1, borderColor: 'rgba(0, 0, 0, 0.08)', shadowColor: ORANGE, shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.4, shadowRadius: 8, elevation: 5, marginTop: 8 },
  loginBtnText: { fontSize: 15, fontWeight: '700', color: '#ffffff', textShadowColor: 'rgba(0, 0, 0, 0.25)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 2, fontFamily: 'Roboto, sans-serif' },
  
  // Post card styles
  postCard: { backgroundColor: '#ffffff', borderRadius: 6, padding: 16, borderWidth: 1, borderColor: '#e2e8f0', marginBottom: 12 },
  postHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  postMenuButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  postGridMenuButton: { position: 'absolute', top: 4, right: 4, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.65)' },
  expiredBadge: { alignSelf: 'flex-start', borderRadius: 4, backgroundColor: '#fee2e2', paddingHorizontal: 6, paddingVertical: 2 },
  expiredBadgeText: { color: '#991b1b', fontSize: 10, fontWeight: '700' },
  postMenuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  postAvatar: { width: 40, height: 40, borderRadius: 6, backgroundColor: '#f1f5f9' },
  postAuthor: { fontWeight: '700', color: '#0f172a', fontSize: 14, fontFamily: 'Roboto, sans-serif' },
  postTime: { fontSize: 12, color: '#64748b', marginTop: 2, fontFamily: 'Roboto, sans-serif' },
  postContent: { fontSize: 14, color: '#0f172a', lineHeight: 20, marginBottom: 12, fontFamily: 'Roboto, sans-serif' },
  postImage: { width: '100%', height: 200, borderRadius: 6, marginBottom: 12, backgroundColor: '#f1f5f9' },
  postActions: { flexDirection: 'row', gap: 24, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#e2e8f0' },
  postActionBtn: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  postActionText: { fontSize: 13, color: '#64748b', fontFamily: 'Roboto, sans-serif' },
  
  // Post view mode controls and grid styles
  postViewToggle: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  postViewBtn: { width: 42, height: 42, borderRadius: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0' },
  
  // Glossy Active View Button
  postViewBtnActive: { backgroundColor: ORANGE, borderTopWidth: 1.5, borderTopColor: 'rgba(255, 255, 255, 0.55)', borderWidth: 1, borderColor: 'rgba(0, 0, 0, 0.08)', shadowColor: ORANGE, shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.3, shadowRadius: 5, elevation: 3 },
  postGrid: { flexDirection: 'row', flexWrap: 'wrap', width: '100%' },
  postGridItem: { width: '33.333%', aspectRatio: 1, overflow: 'hidden', backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: '#ffffff' },
  postGridThumb: { width: '100%', height: '100%', overflow: 'hidden', backgroundColor: '#f1f5f9' },
  postGridImage: { width: '100%', height: '100%' },
  
  // Toggle buttons
  toggleContainer: { flexDirection: 'row', gap: 12, marginBottom: 16, backgroundColor: '#ffffff', borderRadius: 6, padding: 4, borderWidth: 1, borderColor: '#e2e8f0' },
  toggleBtn: { flex: 1, paddingVertical: 10, borderRadius: 3, alignItems: 'center' },
  
  // Glossy Active Segment Toggle Button
  toggleBtnActive: { backgroundColor: ORANGE, borderTopWidth: 1.5, borderTopColor: 'rgba(255, 255, 255, 0.55)', borderWidth: 1, borderColor: 'rgba(0, 0, 0, 0.08)', shadowColor: ORANGE, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 2 },
  toggleBtnText: { fontSize: 14, fontWeight: '600', color: '#64748b', fontFamily: 'Roboto, sans-serif' },
  toggleBtnTextActive: { color: '#ffffff', textShadowColor: 'rgba(0, 0, 0, 0.25)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 2 },

  // Edit form container with margin top
  editFormContainer: { marginTop: 20 },
  editTopCancel: { marginBottom: 12, alignSelf: 'flex-start' },
  editTopCancelBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 3, backgroundColor: '#f1f5f9' },
  editTopCancelText: { fontSize: 14, fontWeight: '600', color: '#0f172a', fontFamily: 'Roboto, sans-serif' },

  // SavedProfileCard style override - same as Shuru website style
  savedProfileCard: {
    container: { backgroundColor: '#ffffff', borderRadius: 6, borderWidth: 1, borderColor: '#e2e8f0', overflow: 'hidden' },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
    headerTitle: { fontSize: 14, fontWeight: '700', color: '#0f172a', fontFamily: 'Roboto, sans-serif' },
        body: { paddingHorizontal: 16, paddingVertical: 26 },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f8fafc' },
    rowLast: { borderBottomWidth: 0 },
    label: { fontSize: 13, color: '#64748b', fontWeight: '500', fontFamily: 'Roboto, sans-serif' },
    value: { fontSize: 13, color: '#0f172a', fontWeight: '600', fontFamily: 'Roboto, sans-serif' },
    valueLink: { fontSize: 13, color: ORANGE, fontWeight: '600', fontFamily: 'Roboto, sans-serif' },
    actionRow: { flexDirection: 'row', gap: 8, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
       actionBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 6, borderRadius: 3, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0' },
    // Glossy Primary Action Button
    actionBtnPrimary: { backgroundColor: ORANGE, borderTopWidth: 1.5, borderTopColor: 'rgba(255, 255, 255, 0.55)', borderWidth: 1, borderColor: 'rgba(0, 0, 0, 0.08)', shadowColor: ORANGE, shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.3, shadowRadius: 5, elevation: 3 },
      actionBtnText: { fontSize: 11, fontWeight: '600', color: '#0f172a', fontFamily: 'Roboto, sans-serif' },
    actionBtnTextPrimary: { color: '#ffffff', textShadowColor: 'rgba(0, 0, 0, 0.25)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 2 },
    badgeContainer: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, backgroundColor: '#f0fdf4' },
    badgeText: { fontSize: 11, fontWeight: '600', color: '#16a34a', fontFamily: 'Roboto, sans-serif' },
    idRow: { flexDirection: 'row', gap: 16, marginTop: 4 },
    idItem: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 10, backgroundColor: '#f8fafc', borderRadius: 3, borderWidth: 1, borderColor: '#e2e8f0' },
    idItemText: { fontSize: 12, color: '#0f172a', fontWeight: '500', fontFamily: 'Roboto, sans-serif' },
  },

  // ===== NEW WEB STYLES FOR RTI NEWS REFERENCE DESIGN =====
  page: { flex: 1, backgroundColor: '#f3f4f6', minHeight: '100vh' },
  topHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.2)' },
  topHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoBox: { width: 32, height: 32, borderRadius: 6, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  logoText: { fontSize: 16, fontWeight: '700', color: '#ffffff', letterSpacing: 0.5 },
  searchWrap: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    backgroundColor: 'rgba(255,255,255,0.15)', 
    borderRadius: 8, 
    paddingHorizontal: 16, 
    paddingVertical: 10, 
    flex: 1, 
    maxWidth: 400,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  searchInput: { flex: 1, paddingVertical: 4, paddingHorizontal: 8, color: '#ffffff', fontSize: 14, fontFamily: 'Roboto, sans-serif', outlineWidth: 0, borderWidth: 0, backgroundColor: 'transparent' },
  topHeaderRight: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  topIconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.15)' },
  topAvatarWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 20, paddingHorizontal: 8, paddingVertical: 4 },
  topAvatarImg: { width: 28, height: 28, borderRadius: 14 },
  
  // FIX: Make body scrollable
  body: { flexDirection: 'column', gap: 20, padding: 20, maxWidth: 960, width: '100%', marginHorizontal: 'auto', flex: 1 },
  bodyNarrow: { flexDirection: 'column', padding: 12 },
  
      navItemText: { fontSize: 14, color: '#4b5563', fontWeight: '400', fontFamily: 'Roboto, sans-serif' },
  tabBarRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 20, paddingTop: 16, borderBottomWidth: 1, borderBottomColor: '#e5e7eb', flexWrap: 'wrap' },
  tabBarItem: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  
  upgradeCard: { backgroundColor: '#ffffff', borderRadius: 8, padding: 16, marginTop: 16, borderWidth: 1, borderColor: '#e5e7eb' },
  upgradeIconWrap: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#fef3c7', alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  upgradeTitle: { fontSize: 14, fontWeight: '700', color: '#111827', marginBottom: 4 },
  upgradeSub: { fontSize: 12, color: '#6b7280', lineHeight: 18, marginBottom: 12 },
  upgradeBtn: { paddingVertical: 10, paddingHorizontal: 20, borderRadius: 6, alignItems: 'center' },
  upgradeBtnText: { fontSize: 13, fontWeight: '600', color: '#ffffff' },
  
  mainCol: { width: '100%', gap: 16, minWidth: 0 },
  rightCol: { display: 'none' },
  
  card: { backgroundColor: '#ffffff', borderRadius: 8, padding: 16, borderWidth: 1, borderColor: '#e5e7eb' },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  cardHeading: { fontSize: 16, fontWeight: '700', color: '#111827' },
  viewAllLink: { fontSize: 13, fontWeight: '500' },
  
  profileHeadRow: { flexDirection: 'row', gap: 20, alignItems: 'flex-start' },
  profileHeadRowNarrow: { flexDirection: 'column', alignItems: 'center', gap: 8 },
  
  avatarBox: { width: 120, height: 120, borderRadius: 60, position: 'relative', flexShrink: 0 },
  avatarImg: { width: '100%', height: '100%', borderRadius: 60 },
  crownBadge: { position: 'absolute', bottom: 0, right: 0, width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#ffffff' },
  cameraBtn: { position: 'absolute', bottom: 4, right: 4, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#ffffff' },
  
  profileInfoCol: { flex: 1, gap: 4 },
  // Mobile-web: flex:1 column me extra khali jagah bana raha tha — isliye auto height + center
  profileInfoColNarrow: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', width: '100%', alignItems: 'center', gap: 3 },
  nameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 6, flexWrap: 'wrap', width: '100%', minWidth: 0 },
   nameText: { fontSize: 22, fontWeight: '700', color: '#111827', flexShrink: 1, maxWidth: '100%', textAlign: 'left', fontFamily: "'Roboto', sans-serif" },
  memberIdText: { fontSize: 13, color: '#6b7280', fontWeight: '400', fontFamily: "'Roboto', sans-serif" },
  profileBioText: { fontSize: 13, color: '#374151', marginTop: 4, lineHeight: 18, fontWeight: '400', fontFamily: "'Roboto', sans-serif" },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  locationText: { fontSize: 13, color: '#6b7280', fontWeight: '400', fontFamily: "'Roboto', sans-serif" },
  tierPill: { alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, borderWidth: 1, marginTop: 4 },
  tierPillText: { fontSize: 12, fontWeight: '700', fontFamily: "'Roboto', sans-serif" },
  
  statsBox: { flexDirection: 'row', gap: 28, paddingTop: 4 },
  statsBoxNarrow: { width: '100%', justifyContent: 'space-around', gap: 0, paddingTop: 0, marginTop: 2 },
  statItem: { flexDirection: 'column', alignItems: 'center' },
  statNum: { fontSize: 18, fontWeight: '700', color: '#111827', fontFamily: "'Roboto', sans-serif" },
  statLabel: { fontSize: 13, color: '#6b7280', fontWeight: '400', fontFamily: "'Roboto', sans-serif" },
  
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#f3f4f6' },
 editProfileBtn: { width: '100%', height: 44, paddingHorizontal: 16, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  addPersonBtnRow: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 8 },
    editProfileBtnText: { fontSize: 14, fontWeight: '400', color: '#ffffff', fontFamily: "'Roboto', sans-serif" },
  addPersonBtn: { width: 44, height: 44, borderRadius: 6, borderWidth: 1, borderColor: '#e5e7eb', alignItems: 'center', justifyContent: 'center' },
  
  // ID Card & Appointment Letter styles
  documentSection: { marginTop: 16 },
  documentSectionTitle: { fontSize: 14, fontWeight: '700', color: '#111827', marginBottom: 12 },
  documentCard: { backgroundColor: '#ffffff', borderRadius: 8, padding: 16, borderWidth: 1, borderColor: '#e5e7eb', marginBottom: 12 },
  documentPreviewWrap: { alignItems: 'center', paddingVertical: 8 },
  downloadBtn: { marginTop: 12, width: '100%', borderRadius: 6, overflow: 'hidden' },
  downloadBtnGradient: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, paddingHorizontal: 16 },
  downloadBtnText: { fontSize: 13, fontWeight: '600', color: '#ffffff' },
  
  // Guest styles
  guestWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, minHeight: '70vh' },
  guestCard: { backgroundColor: '#ffffff', borderRadius: 12, padding: 48, alignItems: 'center', gap: 16, maxWidth: 400, width: '100%', borderWidth: 1, borderColor: '#e5e7eb' },
  guestIconWrap: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  guestTitle: { fontSize: 20, fontWeight: '700', color: '#111827' },
  guestText: { fontSize: 14, color: '#6b7280', textAlign: 'center' },
  
  // Empty state
  emptyBox: { alignItems: 'center', paddingVertical: 32, gap: 8 },
  emptyIconWrap: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 16, fontWeight: '600', color: '#111827' },
  emptySub: { fontSize: 13, color: '#6b7280', textAlign: 'center' },
  emptyBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 6, marginTop: 8 },
  emptyBtnText: { fontSize: 13, fontWeight: '600', color: '#ffffff' },
  
  // Post view toggle gradient buttons
  postViewGradientBtn: { width: 44, height: 44, borderRadius: 6, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#e2e8f0' },
  postViewGradientBtnActive: { borderColor: 'transparent' },
};

// Reusable SavedProfileCard component for both web and mobile
function SavedProfileCardComponent({ profile, onOpenIdCard, onOpenAppointmentLetter, onDownloadIdCard, onDownloadAppointmentLetter, isMobile, profileTier }) {
  // If mobile, use ProfileStyles, else use web styles
  const styles = isMobile ? ProfileStyles : w.savedProfileCard;
  return (
    <View style={styles.container}>
      <View style={styles.body}>
               <View style={{ flexDirection: 'column', alignItems: 'center', gap: 24 }}>
          {/* ── ID Card (front + back) + apna Download button ── */}
          <View style={{ alignItems: 'center', width: '100%', maxWidth: 260 }}>
            <TouchableOpacity onPress={onOpenIdCard} activeOpacity={0.85}>
              <View style={{ flexDirection: 'column', gap: 12, alignItems: 'center' }}>
                <ScaledCard width={220} naturalWidth={360}>
                  <AutoIdCardPreview profile={profile} />
                </ScaledCard>
                <ScaledCard width={220} naturalWidth={360}>
                  <AutoIdCardBackPreview />
                </ScaledCard>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={{ marginTop: 12, width: '100%', borderRadius: 6, overflow: 'hidden' }} onPress={onDownloadIdCard} activeOpacity={0.85}>
              <LinearGradient colors={profileTier?.gradientDark || ['#374151', '#6B7280', '#374151']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 6 }}>
                <Feather name="download" size={11} color="#ffffff" />
                <Text style={[styles.actionBtnText, { color: '#ffffff' }]}>Download ID</Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>

          {/* ── Appointment Letter + apna Download button ── */}
          <View style={{ alignItems: 'center', width: '100%', maxWidth: 260 }}>
            <TouchableOpacity onPress={onOpenAppointmentLetter} activeOpacity={0.85}>
              <ScaledCard width={194} naturalWidth={560}>
                <AutoAppointmentLetterPreview profile={profile} />
              </ScaledCard>
            </TouchableOpacity>
            <TouchableOpacity style={{ marginTop: 12, width: '100%', borderRadius: 6, overflow: 'hidden' }} onPress={onDownloadAppointmentLetter} activeOpacity={0.85}>
              <LinearGradient colors={profileTier?.gradientDark || ['#374151', '#6B7280', '#374151']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 6 }}>
                <Feather name="download" size={11} color="#ffffff" />
                <Text style={[styles.actionBtnText, { color: '#ffffff' }]}>Download Letter</Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── dono ke neeche ek line ── */}
        <View style={{ height: 1, backgroundColor: '#e2e8f0', marginTop: 18 }} />
      </View>
    </View>
  );
}
// ✅ Fonts/icons ready hone tak sirf loader — half-loaded page nahi dikhega
export default function ProfileScreen(props) {
  const fontsReady = useAppFontsReady();
  if (!fontsReady) return <PageLoader />;
  return <ProfileScreenInner {...props} />;
}

function ProfileScreenInner({ navigation, route }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  // Desktop web par Profile hamesha sidebar wale QuickMenu ke andar (alag bina-sidebar page nahi)
  const redirectingToSidebar = useQuickMenuRedirect(navigation, 'Profile');
  useEffect(() => {
    // Android hardware back button
    const backHandlerSub = Platform.OS === 'android'
      ? BackHandler.addEventListener('hardwareBackPress', () => {
          smartGoBack(navigation, 'Home');
          return true; // default back action ko rok diya
        })
      : null;

    // Browser back button (web) / iOS swipe-back gesture
    const unsubscribeBeforeRemove = navigation.addListener('beforeRemove', (e) => {
      // pichli screen ho to normal back (breadcrumb); sirf history na ho tab Home
      if (navigation.canGoBack()) return;
      e.preventDefault();
      navigation.navigate('Home');
    });

    return () => {
      backHandlerSub?.remove?.();
      unsubscribeBeforeRemove();
    };
  }, [navigation]);
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const webWidth = getResponsiveWindowWidth(windowWidth);
  // Desktop par sidebar (~260px) ke andar jo asli content width bachti hai, uske hisaab se layout chuno —
  // window width se nahi, warna 860-1100px par card pehle dabta (squeeze) hai aur load ke baad badalta hai.
  const [contentW, setContentW] = useState(0);
  const layoutW = contentW || (webWidth >= 1024 ? webWidth - 260 : webWidth);
  const isWebNarrow = Platform.OS === 'web' && layoutW < 860;

  const [loading, setLoading] = useState(true);
   const [initializing, setInitializing] = useState(true); 
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [downloadingDoc, setDownloadingDoc] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
   const [savedProfile, setSavedProfile] = useState(initialForm);
  // ✅ FIX: loadCurrentUser ko `savedProfile` ki latest value chahiye thi bina
  // use dependency array me daale — warna khud savedProfile update karne se
  // infinite loop ban jaata tha (naya reference → effect phir chalta →
  // phir update → ...). Ref se latest value milti hai bina re-render trigger kiye.
  const savedProfileRef = useRef(savedProfile);
  useEffect(() => { savedProfileRef.current = savedProfile; }, [savedProfile]);
  const [form, setForm] = useState(initialForm);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [profileStats, setProfileStats] = useState({ posts: 0, followers: 0, following: 0 });
  const [followLists, setFollowLists] = useState({ followers: [], following: [] });
  const [followModalType, setFollowModalType] = useState('');
   const followRevisionRef = useRef(0);
  const pendingImageUriRef = useRef(null); // NEW: image select hote hi API hit nahi, Save par hi bhejenge
  const [documentPreviewType, setDocumentPreviewType] = useState('');
  const [idCardSide, setIdCardSide] = useState('front');
  const [userPosts, setUserPosts] = useState([]);
  const contentCounts = countPostsByKind(userPosts);
  const [managedPost, setManagedPost] = useState(null);
  const [postMenuAction, setPostMenuAction] = useState('');
  const postMutationRef = useRef(false);
  const removedPostIds = useRef(new Set());
  const [postsLoaded, setPostsLoaded] = useState(false); // posts aane se pehle "No posts yet" na dikhe
   // Mobile (Android/iOS): profile kholte hi "My Posts" highlighted rehta hai, isliye posts seedha dikhein (click ki zarurat nahi).
   // Web par purana behaviour (Profile Details) hi default rehta hai.
   const [showSavedProfile, setShowSavedProfile] = useState(Platform.OS === 'web');
  const [activeMenu, setActiveMenu] = useState('posts'); // profile menu: jis item pe click kiya wo Edit Profile button ke color me dikhega
  const [postViewMode, setPostViewMode] = useState('grid');
  const [selectedContentTab, setContentTab] = useState(null);
  const contentTab = selectedContentTab || CONTENT_TABS.find(({ key }) => contentCounts[key] > 0)?.key || 'post';
  const [approvalNoticeDismissed, setApprovalNoticeDismissed] = useState(false); // NEW: approved/rejected banner ka cross button
    const loadCurrentUser = useCallback(async () => {
    const revisionAtStart = followRevisionRef.current;
    let user = await UserStore.getCurrentUser();
    if (!user) {
      setIsLoggedIn(false);
      setProfileStats({ posts: 0, followers: 0, following: 0 });
      setFollowLists({ followers: [], following: [] });
      setUserPosts([]);
      setLoading(false);
      setPostsLoaded(true);
       setInitializing(false);
      return;
    }

    // ✅ OPTIMISTIC PAINT: cached local user turant dikhado taaki screen 0ms par khule.
    // Loading sirf tab dikhana jab device storage me bilkul koi user na ho.
    const hasLocalUser = Boolean(user && user.email);
    if (!hasLocalUser) setLoading(true);

    const cachedRawImage = user.profile_image || '';
    const cachedSafeImage = cachedRawImage.startsWith('blob:') ? '' : cachedRawImage;
    let initialEditCount = Number(user.profile_edit_count ?? 0) || 0;
    try {
      const storedCount = await AsyncStorage.getItem(`@profile_edit_count_${(user.email || '').trim().toLowerCase()}`);
      if (storedCount && Number(storedCount) > initialEditCount) {
        initialEditCount = Number(storedCount);
      }
    } catch (_) {}
    const initialProfileData = {
      ...user,
      profile_image: cachedSafeImage,
      profile_edit_count: initialEditCount,
      referral_code: user.my_referral_code || '',
    };
    setSavedProfile(initialProfileData);
    setForm(initialProfileData);
    setIsLoggedIn(true);
    setInitializing(false);
    if (hasLocalUser) setLoading(false); // ✅ User already cached -> NEVER block with spinner!

    // ✅ OPTIMISTIC POSTS: cached local posts turant dikhao taaki initial render 0ms par ho
    const ownLocalPosts = [
      ...(Array.isArray(user.news) ? user.news : []),
      ...(Array.isArray(user.news_feed) ? user.news_feed : []),
    ].filter((item) => !removedPostIds.current.has(String(item.id)));
    if (ownLocalPosts.length > 0) {
      setUserPosts(ownLocalPosts);
      setPostsLoaded(true);
      setProfileStats((prev) => ({ ...prev, posts: ownLocalPosts.length }));
    }

    // Helper: Build merged & sorted posts with engagement
    let currentFeedPosts = [];
    let currentAdPosts = [];
    let currentEcomPosts = [];

    const rebuildAndSetPosts = () => {
      const allPosts = [...currentFeedPosts, ...ownLocalPosts, ...currentAdPosts, ...currentEcomPosts];
      const seenIds = new Set();
      const postTs = (item) => Date.parse(item?.createdAt || item?.created_at || item?.date || '') || 0;
      const merged = allPosts.filter((item) => {
        const key = postIdentity(item);
        if (!key) return true;
        if (removedPostIds.current.has(key)) return false;
        if (seenIds.has(key)) return false;
        seenIds.add(key);
        return true;
      }).sort((a, b) => postTs(b) - postTs(a))
        .map((item) => {
          const eng = item?.is_ecom ? null : getEngagement(item?.id);
          return eng ? defaultApplyEngagement(item, eng, user.email) : item;
        });

      setUserPosts(merged);
      setPostsLoaded(true);
      setProfileStats((prev) => ({ ...prev, posts: seenIds.size || merged.length }));
    };

    // ── PRIORITY 1 & 2 (Fast Parallel Fetch): Profile + Follow + Feed Posts ──
    // Sabhi primary requests parallel me bhejte hain taaki profile instant load ho (bina UI glitch ke)
    let profileRes = null;
    let followSummary = null;
    let feedSummary = null;
    try {
      [profileRes, followSummary, feedSummary] = await Promise.all([
        withTimeout(AuthAPI.getProfile().catch(() => null), 4000, null),
        withTimeout(UserStore.getFollowSummary(user.email).catch(() => null), 4000, null),
        withTimeout(UserStore.getNewsFeedSummary?.().catch?.(() => null) ?? Promise.resolve(null), 4000, null),
      ]);
    } catch { /* best-effort */ }

    if (profileRes?.ok && profileRes.user) {
      const apiUser = profileRes.user?.profile || profileRes.user;
      const backendFullName = [apiUser.firstname, apiUser.lastname]
        .filter((part) => part && String(part).trim())
        .join(' ')
        .trim();

      const synced = await UserStore.updateUser(user.email, {
        name: backendFullName || user.name,
        email: apiUser.email || user.email,
        contact_number: apiUser.phone !== undefined ? (apiUser.phone || '') : user.contact_number,
        phone_number: apiUser.phone !== undefined ? (apiUser.phone || '') : user.phone_number,
        mobile_number: apiUser.phone !== undefined ? (apiUser.phone || '') : user.mobile_number,
        bio: apiUser.bio ?? user.bio,
        pending_phone: apiUser.pending_phone ?? null,
        pending_bio: apiUser.pending_bio ?? null,
        profile_update_status: apiUser.profile_update_status ?? null,
        profile_image: apiUser.profile_image_url || apiUser.profile_image || user.profile_image,
        pending_profile_image: apiUser.pending_profile_image ?? null,
        pending_profile_image_url: apiUser.pending_profile_image_url ?? null,
        profile_image_change_count: Number(apiUser.profile_image_change_count ?? apiUser.profile?.profile_image_change_count ?? user.profile_image_change_count ?? 0) || 0,
        profile_edit_count: Number(apiUser.profile_edit_count ?? apiUser.profile?.profile_edit_count ?? user.profile_edit_count ?? (user.profile_update_status !== null && user.profile_update_status !== undefined ? 1 : 0)) || 0,
        state: apiUser.state || user.state,
        district: apiUser.district || user.district,
        taluka: apiUser.taluka || user.taluka,
        village: apiUser.village || user.village || '',
        my_referral_code: apiUser.referral_code || user.my_referral_code,
        has_blue_tick: apiUser.has_blue_tick ?? apiUser.is_blue_tick ?? apiUser.blue_tick ?? user.has_blue_tick,
        is_premium: apiUser.is_premium ?? user.is_premium,
        is_subscribed: apiUser.is_subscribed ?? apiUser.is_subscriber ?? user.is_subscribed,
        subscription_plan: apiUser.subscription_plan ?? user.subscription_plan,
        subscription_type: apiUser.subscription_type ?? user.subscription_type,
      });
      if (synced) user = synced;
      const rawImg = user.profile_image || '';
      const safeImg = rawImg.startsWith('blob:') ? '' : rawImg;
      const rCode = user.my_referral_code || '';
      const updatedProfile = { ...user, profile_image: safeImg, referral_code: rCode };
      setSavedProfile(updatedProfile);
      setForm(updatedProfile);
    }
    setLoading(false);

    if (revisionAtStart === followRevisionRef.current && followSummary) {
      if (followSummary.followersCount != null && followSummary.followingCount != null) {
        setProfileStats((prev) => ({
          ...prev,
          followers: Number(followSummary.followersCount),
          following: Number(followSummary.followingCount),
        }));
        setFollowLists({
          followers: Array.isArray(followSummary.followers) ? followSummary.followers : [],
          following: Array.isArray(followSummary.following) ? followSummary.following : [],
        });
      }
    }

    currentFeedPosts = Array.isArray(feedSummary?.items) ? feedSummary.items : [];
    rebuildAndSetPosts();

      // Check author subscription plan from posts
      const planNow = user?.subscription_plan;
      const localActive = Boolean(planNow) && UserStore.hasActiveSubscription(user);
      if (!localActive && currentFeedPosts.length > 0) {
        const withPlan = currentFeedPosts.find((it) => it?.author_subscription_plan && typeof it.author_subscription_plan === 'object');
        const feedPlan = withPlan?.author_subscription_plan || null;
        const feedSaysPremium = Boolean(withPlan?.author_is_premium) || Boolean(feedPlan && UserStore.hasPremiumAccess({ subscription_plan: feedPlan }));
        if (feedPlan && feedSaysPremium && UserStore.hasActiveSubscription({ subscription_plan: feedPlan })) {
          UserStore.updateUser(user.email, {
            subscription_plan: { plan_name: 'Premium Plan', ...feedPlan },
            subscription_type: 'premium',
            is_subscribed: true,
          }).then((merged) => {
            if (merged) {
              setSavedProfile((prev) => ({ ...prev, ...merged }));
              setForm((prev) => ({ ...prev, ...merged }));
            }
          }).catch(() => {});
        }
      }

    // ── PRIORITY 3: Deferred Secondary Data (Ads, Ecom, Subscription Sync) ──
    setTimeout(() => {
      Promise.all([
        withTimeout(UserStore.getMyAdPosts().catch(() => []), 4000, []),
        withTimeout(UserStore.getMyEcomPosts({ email: user.email, id: user.id }).catch(() => []), 4000, []),
        withTimeout(UserStore.syncSubscriptionFromBackend(user).catch(() => null), 4000, null),
      ]).then(([adPosts, ecomPosts, syncedSubUser]) => {
        if (syncedSubUser) {
          user = syncedSubUser;
          setSavedProfile((prev) => ({ ...prev, ...syncedSubUser }));
        }
        currentAdPosts = Array.isArray(adPosts) ? adPosts : [];
        currentEcomPosts = Array.isArray(ecomPosts) ? ecomPosts : [];
        if (currentAdPosts.length > 0 || currentEcomPosts.length > 0) {
          rebuildAndSetPosts();
        }
      }).catch(() => {});
    }, 80);
  }, [navigation, showToast]);

   useFocusEffect(useCallback(() => {
    loadCurrentUser();
  }, [loadCurrentUser]));

  useEffect(() => {
    const unsubscribe = UserStore.subscribeFollowState?.((payload) => {
      followRevisionRef.current += 1;
      setProfileStats((prev) => ({
        ...prev,
        following: Math.max(0, Number(prev.following || 0) + (payload.isFollowing ? 1 : -1)),
      }));
    });
    return () => { unsubscribe?.(); };
  }, []);

  // ✅ LIVE SYNC: kisi bhi screen par like / comment / share badle to My Posts me turant dikhe
  useEngagementSync(
    setUserPosts,
    (item, patch) => defaultApplyEngagement(item, patch, savedProfileRef.current?.email || '')
  );

  // ✅ Profile khula rahe to chupchap fresh data: app foreground par poora reload, har 30 sec me sirf
  // counts (post likes/comments + followers/following) — pull-to-refresh / manual refresh ki zarurat nahi.
  useLiveRefresh(
    async ({ reason } = {}) => {
      if (reason !== 'interval') { await loadCurrentUser(); return; }
      const mail = savedProfileRef.current?.email;
      const rev = followRevisionRef.current;
      const [, fs] = await Promise.all([
        UserStore.getNewsFeedSummary?.().catch?.(() => null),   // reconcile => post counts live push
        mail ? UserStore.getFollowSummary(mail).catch(() => null) : Promise.resolve(null),
      ]);
      if (fs && fs.followersCount != null && fs.followingCount != null && rev === followRevisionRef.current) {
        setProfileStats((prev) => ({ ...prev, followers: Number(fs.followersCount), following: Number(fs.followingCount) }));
        setFollowLists({
          followers: Array.isArray(fs.followers) ? fs.followers : [],
          following: Array.isArray(fs.following) ? fs.following : [],
        });
      }
    },
    { intervalMs: 30000, runOnFocus: false }
  );

  // ✅ FIX: Profile ke post par like dabane se count turant badalna chahiye (pehle server call hoti thi par
  // UI refresh ke baad hi badalta tha, aur 'liked' state na bhejne se unlike bhi nahi hota tha).
  const profileLikeBusyRef = useRef(new Set());
  const [profileLikedIds, setProfileLikedIds] = useState({});
  useEffect(() => {
    let alive = true;
    const mail = savedProfile?.email;
    if (!mail) return undefined;
    getLikedLocal(mail).then((m) => { if (alive) setProfileLikedIds(m || {}); }).catch(() => {});
    return () => { alive = false; };
  }, [savedProfile?.email]);
  const isProfilePostLiked = (post) => {
    const mail = String(savedProfile?.email || '').trim().toLowerCase();
    const eng = getEngagement(post?.id);
    if (eng && eng.liked !== undefined) return eng.liked;
    if (post?.liked_by_me !== undefined && post.liked_by_me !== null) return Boolean(post.liked_by_me) || Boolean(profileLikedIds[post.id]);
    return Boolean((mail && Array.isArray(post?.liked_by) && post.liked_by.some((e) => String(e || '').trim().toLowerCase() === mail)) || profileLikedIds[post?.id]);
  };
  const handleProfilePostLike = async (post) => {
    const pid = String(post?.id || '').trim();
    if (!pid || profileLikeBusyRef.current.has(pid)) return;
    profileLikeBusyRef.current.add(pid);
    const wasLiked = isProfilePostLiked(post);
    const prevLikes = Number(post.likes || 0);
    const apply = (liked, likes) => {
      setProfileLikedIds((m) => { const n = { ...m }; if (liked) n[pid] = true; else delete n[pid]; return n; });
      setUserPosts((prev) => prev.map((p) => (String(p.id) === pid && !p.is_ad ? { ...p, liked_by_me: liked, likes } : p)));
    };
    apply(!wasLiked, Math.max(0, prevLikes + (wasLiked ? -1 : 1)));   // instant UI
    try {
      const result = await UserStore.updateNewsFeedItem(pid, 'like', { liked: wasLiked });
      if (!result?.ok) {
        apply(wasLiked, prevLikes);
        showToast(result?.message || 'Unable to update like.', 'error');
        return;
      }
      const finalLiked = result.liked !== undefined ? Boolean(result.liked) : !wasLiked;
      const finalCount = Number.isFinite(result.likesCount)
        ? result.likesCount
        : Math.max(0, prevLikes + (finalLiked ? 1 : 0) - (wasLiked ? 1 : 0));
      apply(finalLiked, finalCount);
      if (savedProfile?.email) persistLikedLocal(savedProfile.email, pid, finalLiked);
    } catch {
      apply(wasLiked, prevLikes);
    } finally {
      profileLikeBusyRef.current.delete(pid);
    }
  };

  // ── Derived Profile Properties & Edit Permissions ────────────────
  const displayProfile = isEditing ? form : savedProfile;
  const profileSeatId = String(displayProfile?.state_seat?.seat_id || '').trim();
  const displayHasBlueTick = Boolean(isLoggedIn && UserStore.hasBlueTick(displayProfile));
  const hasPremiumSubscription = Boolean(isLoggedIn && UserStore.hasPremiumAccess(displayProfile));
  const profileTier = isLoggedIn
    ? getProfileTier({ ...displayProfile, has_blue_tick: displayHasBlueTick })
    : PROFILE_TIERS.common;
  const isYellowTier = Boolean(isLoggedIn && ['premium', 'verified'].includes(profileTier.key));
  const menuActiveColor = (profileTier.gradientDark && profileTier.gradientDark[1]) || profileTier.accent;
  const pillTheme = { bg: `${profileTier.accent}1F`, border: profileTier.accent, text: profileTier.accent };

  const isSubscribedUser = Boolean(
    UserStore.hasActiveSubscription(displayProfile)
    || UserStore.hasActiveRolePlan(displayProfile)
    || (profileTier && profileTier.key !== 'common')
  );

  // ✅ Common user: 1st time profile edit/add bilkul FREE kar sakta hai.
  // 2nd time onwards subscription zaroori hai.
  // Subscribed / Role / Verified users hamesha edit kar sakte hain.
  const profileEditCount = Number(
    displayProfile?.profile_edit_count
    ?? displayProfile?.profile?.profile_edit_count
    ?? (displayProfile?.profile_update_status !== null && displayProfile?.profile_update_status !== undefined ? 1 : 0)
    ?? (displayProfile?.pending_bio || displayProfile?.pending_phone ? 1 : 0)
    ?? 0
  ) || 0;
  const canEditProfile = isSubscribedUser || profileEditCount < 1;

  const canChangePhoto = UserStore.hasActiveSubscription(displayProfile);
  // ✅ Common user: sirf 1 baar photo FREE update kar sakta hai. Uske baad subscription zaroori hai.
  const photoChangeCount = Math.max(displayProfile?.pending_profile_image_url || displayProfile?.pending_profile_image ? 1 : 0, Number(
    displayProfile?.profile_image_change_count
    ?? displayProfile?.profile?.profile_image_change_count
    ?? 0
  ) || 0);
  const canPickPhoto = canChangePhoto || photoChangeCount < 1;

  const openEdit = () => {
    // 1st time common user bhi profile add/edit kar sakta hai.
    // 2nd time onwards common user bina subscription ke edit nahi kar sakta.
    if (!canEditProfile && !canPickPhoto) {
      showToast('Profile editing is available only after purchasing a subscription.', 'error', { title: 'Subscription required' });
      navigation?.navigate?.('Subscription Plans', { returnTo: 'Profile' });
      return;
    }
    // One state transition is shared by the web and native render branches.
    // Keeping Profile Details active prevents the post-view branch from
    // masking the edit form on Android/iOS.
    setForm({ ...savedProfile });
    setShowSavedProfile(true);
    setActiveMenu('profile'); // edit ke time My Posts highlight na rahe
    setIsEditing(true);
  };
  
  const closeEdit = () => { 
    setForm(savedProfile); 
    setIsEditing(false); 
    pendingImageUriRef.current = null; // NEW: cancel par pending image bhi discard
  };
  const handleChange = (k, v) => setForm((p) => ({ ...p, [k]: v }));
    // ID card + appointment letter ab in 5 official seat roles ke liye milega.
  // Pratinidhi (role 6) is list me NAHI hai — usko ab na color milega na
  // document, wo ek plain premium subscriber jaisa treat hoga.
  const documentProfile = isEditing ? form : savedProfile;
  const documentSeatId = String(documentProfile?.state_seat?.seat_id || documentProfile?.seat_id || documentProfile?.subscription_plan?.seat_id || documentProfile?.subscription_plan?.role_id || documentProfile?.subscription_plan?.role || documentProfile?.role || '').trim().toLowerCase();
  const DOCUMENT_ELIGIBLE_SEAT_IDS = [
    'chief_editor_published', '1', 'executive_editor', '2',
    'deputy_editor_national', '3', 'public_relations_officer', '4',
    'national_bureau_chief', '5',
    'state_chief_editor', '6', 'state_bureau_chief', '7',
    'state_coordinator', '8', 'senior_state_correspondent', '9',
    'special_state_reporter', '10',
    'district_head', '11', 'district_bureau_chief', '12',
    'district_correspondent', '13', 'senior_district_reporter', '14',
    'district_coordinator', '15',
    'taluka_head', '16', 'taluka_correspondent', '17',
    'sub_reporter', '18', 'taluka_representative', '19',
    'regional_reporter', '20',
    'village_correspondent', '21', 'village_representative', '22',
    'village_reporter', '23', 'public_communication_associate', '24',
    'rural_reporter', '25',
  ];
  const hasDocumentSubscription = Boolean(documentProfile?.is_subscribed)
    && [documentSeatId, String(documentProfile?.subscription_plan?.role_id_raw || '').split(',')[0].trim().toLowerCase()].some((v) => DOCUMENT_ELIGIBLE_SEAT_IDS.includes(v));
     // Backend numeric status bhejta hai: 1 = pending, 0 = approved, 2 = rejected
    const profileRequestStatus = { 1: 'pending', 0: 'approved', 2: 'rejected' }[Number(savedProfile.profile_update_status)] || null;
  const profileRequestSignature = `${savedProfile.profile_update_status ?? ''}|${savedProfile.pending_bio ?? ''}|${savedProfile.pending_phone ?? ''}|${savedProfile.pending_profile_image_url ?? ''}`;

  // Naya status aaye (se pending se approved/rejected, ya naya request submit ho)
  // to purana "dismissed" flag reset kardo taaki naya notice dikhe.
  // Refresh ke baad bhi dismiss yaad rahe isliye AsyncStorage me signature check karte hain.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const key = `dismissed_profile_update_${savedProfile.email || 'guest'}`;
        const storedSignature = await AsyncStorage.getItem(key);
        if (!cancelled) setApprovalNoticeDismissed(storedSignature === profileRequestSignature);
      } catch (_) {
        if (!cancelled) setApprovalNoticeDismissed(false);
      }
    })();
    return () => { cancelled = true; };
  }, [profileRequestSignature, savedProfile.email]);
  const profileRequestStatusMeta = {
    pending: { label: 'Pending admin approval', color: '#d97706', bg: '#fffbeb', border: '#fde68a' },
    approved: { label: 'Approved by admin', color: '#16a34a', bg: '#f0fdf4', border: '#bbf7d0' },
    rejected: { label: 'Rejected by admin', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
  }[profileRequestStatus] || null;
  const handleGoHome = useCallback(() => { 
    if (isEditing) {
      closeEdit();
    } else {
      smartGoBack(navigation, 'Home');
    }
  }, [navigation, isEditing]);
  const handleOpenSettings = useCallback(() => { navigation?.navigate?.('Settings'); }, [navigation]);
  const handleOpenNotifications = useCallback(() => { navigation?.navigate?.('Notifications'); }, [navigation]);

  const handleShareProfile = useCallback(async () => {
    try {
      const name = (savedProfile?.name || 'RTI News Member').trim();
      const code = savedProfile?.referral_code || '';
      const message = code ? `${name}\nReferral Code: ${code}\n\nRTI News App` : `${name}\n\nRTI News App`;
      await Share.share({ title: 'RTI News', message });
    } catch {}
  }, [savedProfile]);

  // Post News button removed from profile screen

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

  const openFollowList = async (type) => {
    if (!isLoggedIn) return;
    setFollowModalType(type);
    UserStore.prefetchMyFollowing().catch(() => {});
    const followSummary = await UserStore.getFollowSummary(savedProfile?.email, savedProfile?.id);
    if (followSummary) {
      setFollowLists((prev) => ({
        ...prev,
        followers: followSummary.followersCount != null ? followSummary.followers : prev.followers,
        following: followSummary.followingCount != null ? followSummary.following : prev.following,
      }));
      setProfileStats((prev) => ({
        ...prev,
        followers: followSummary.followersCount ?? prev.followers,
        following: followSummary.followingCount ?? prev.following,
      }));
    }
  };

  const handleToggleFollowUser = async (targetUser, currentlyFollowing, event) => {
    const followButton = event?.currentTarget;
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
        // UNFOLLOW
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
          setFollowLists((prev) => ({ ...prev, following: prev.following.filter((user) => user !== targetUser) }));
          setProfileStats((prev) => ({
            ...prev,
            following: Math.max(0, (Number(prev.following) || 1) - 1),
          }));
        }
      } else {
        // FOLLOW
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
          setFollowLists((prev) => ({ ...prev, following: [targetUser, ...prev.following.filter((user) => user !== targetUser)] }));
          setProfileStats((prev) => ({
            ...prev,
            following: (Number(prev.following) || 0) + 1,
          }));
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
  };
  const closeFollowList = () => setFollowModalType('');
  const closeDocumentPreview = () => { setDocumentPreviewType(''); setIdCardSide('front'); };

  const openDocumentPreview = (type) => {
    setIdCardSide('front');
    if (!hasDocumentSource(savedProfile)) {
      showToast('Complete profile to generate document.', 'error');
      return;
    }
    setDocumentPreviewType(type);
  };

  const promptSubscriptionRequired = useCallback((documentLabel) => {
    Alert.alert('Subscription Required', `A subscription is required to view your ${documentLabel}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Take Subscription', onPress: () => navigation.navigate('Subscription Plans') },
    ]);
  }, [navigation]);

  const handleCopyReferralCode = () => {
    const code = savedProfile.referral_code || '';
    if (!code) { showToast('You will get a referral code after taking a subscription.', 'info'); return; }
    if (Platform.OS === 'web' && navigator?.clipboard) { navigator.clipboard.writeText(code); }
    else { Clipboard.setString(code); }
    showToast('Referral code copied!', 'success');
  };

  // Free photo change use ho chuka: proper message + "Purchase Subscription" button
  const PHOTO_LIMIT_MESSAGE = 'Common users can change profile image only once for free. You have already used your 1 free photo change. To update your photo again, please purchase a subscription.';
  const promptPhotoLimit = (message) => {
    const text = message || PHOTO_LIMIT_MESSAGE;
    const goToPlans = () => navigation.navigate('Subscription Plans', { returnTo: 'Profile' });
    Alert.alert('Subscription Required', text, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Purchase Subscription', onPress: goToPlans },
    ]);
  };

const handlePickImage = async () => {
    if (!canPickPhoto) { promptPhotoLimit(); return; }
    try {
      setUploading(true);
      if (ImagePicker.requestMediaLibraryPermissionsAsync) {
        const p = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!p.granted) { showToast('Gallery permission is required.', 'error'); setUploading(false); return; }
      }
      const mediaType = ImagePicker.MediaTypeOptions?.Images || 'images';
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: mediaType, allowsEditing: true, aspect: [1, 1], quality: 0.8, base64: false, exif: false, maxWidth: 800, maxHeight: 800 });
      if (!r.canceled && r.assets?.length) {
        const asset = r.assets[0];
        if (asset.fileSize && asset.fileSize > MAX_IMAGE_SIZE) { showToast('Image is too large (max 5MB).', 'error'); setUploading(false); return; }
        let uri = asset.uri || '';
        
        // LOCAL PREVIEW (Universal compression)
        try { const dataUri = await compressImageToBase64(uri); handleChange('profile_image', dataUri); }
        catch { handleChange('profile_image', uri); }

             // STAGE ONLY — koi API hit nahi yahan. Actual upload Save button (handleSave) par hoga.
        pendingImageUriRef.current = uri;

        showToast('Image selected. Tap Admin Approval to submit.', 'info');
      }
    } catch (err) { showToast('Unable to pick image right now.', 'error'); }
    finally { setUploading(false); }
  };

  const handleDownloadDocument = async (type) => {
    const profile = isEditing ? form : savedProfile;
    if (!profile?.name?.trim()) { showToast('Please complete profile details first.', 'error'); return; }
    try {
      setDownloadingDoc(type);
      let printWindow = null;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        try {
          printWindow = window.open('', '_blank');
          if (printWindow) {
            printWindow.document.open();
            printWindow.document.write('<!doctype html><html><head><meta charset="utf-8"/><title>Generating…</title></head><body style="font-family:Arial,sans-serif;padding:18px;color:#111827;"><h3 style="margin:0 0 8px 0;">Generating…</h3><div style="color:#6b7280;">Please wait while your document is being generated.</div></body></html>');
            printWindow.document.close();
          }
        } catch (_) {}
      }
      const html = type === 'id-card'
        ? await buildIdCardFrontAndBackHtml(profile, { webPreview: Platform.OS === 'web' && Boolean(printWindow) })
        : await buildAppointmentLetterHtml(profile, { webPreview: Platform.OS === 'web' && Boolean(printWindow) });

      if (Platform.OS === 'web') {
        const filename = `${type === 'id-card' ? 'ID-Card' : 'Appointment-Letter'}-${safeName(profile?.name || 'document')}.html`;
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
      const a4 = { width: 595, height: 842 };
      let uri = '';
      try { ({ uri } = await Print.printToFileAsync({ html, base64: false, ...a4 })); } catch (e) { try { await Print.printAsync({ html, ...a4 }); showToast('Print opened.', 'success'); return; } catch (_) { throw e; } }
      const filename = `${type === 'id-card' ? 'ID-Card' : 'Appointment-Letter'}-${safeName(profile?.name)}.pdf`;
      const saved = await trySaveAndroid(uri, filename);
      if (saved) { showToast('PDF saved successfully.', 'success'); return; }
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) { await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: type === 'id-card' ? 'Save ID Card PDF' : 'Save Appointment Letter PDF', UTI: 'com.adobe.pdf' }); showToast('PDF ready!', 'success'); }
      else { showToast(`PDF saved: ${uri.split('/').pop()}`, 'success'); }
    } catch (err) { showToast('Unable to generate PDF. Please try again.', 'error'); }
    finally { setDownloadingDoc(''); }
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

    const handleSave = async () => {
    const nextBio = String(form.bio || '').trim();
    const nextContactRaw = String(form.contact_number || '').trim();
    const nextContactDigits = nextContactRaw.replace(/\D/g, '');

    // Sirf changed fields ka diff banao
    const prevBio = savedProfile.bio || '';
    const prevContact = String(savedProfile.contact_number || '').replace(/\D/g, '');

    const changedFields = {};
    if (nextBio !== prevBio) changedFields.bio = nextBio;
    if ((nextContactDigits || '') !== prevContact) {
      if (nextContactDigits && nextContactDigits.length !== 10) { showToast('Enter a valid 10-digit mobile number.', 'error'); return; }
      changedFields.contact_number = nextContactDigits || '';
      changedFields.phone_number = nextContactDigits || '';
      changedFields.mobile_number = nextContactDigits || '';
    }

    const pendingImageUri = pendingImageUriRef.current;
    const hasTextChanges = Object.keys(changedFields).length > 0;
    if (!hasTextChanges && !pendingImageUri) { showToast('No changes to save.', 'info'); return; }
    if (hasTextChanges && !canEditProfile) {
      showToast('Profile details can be edited with an active subscription.', 'error', { title: 'Subscription required' });
      navigation?.navigate?.('Subscription Plans', { returnTo: 'Profile' });
      return;
    }

    setSaving(true);
    let imageUpdatePayload = {};
    let imageMessage = '';
    if (pendingImageUri) {
      const imgResult = await AuthAPI.updateProfileImage(pendingImageUri);

      if (!imgResult.ok) {
        setSaving(false);
        if (imgResult.isAuth) { showToast('Session expired. Please login again.', 'error'); return; }
        if (imgResult.needsSubscription) {
          // Free change pehle hi use ho chuka — pending image hatao, purani photo wapas dikhao, subscription prompt do
          pendingImageUriRef.current = null;
          handleChange('profile_image', savedProfile.profile_image || '');
          promptPhotoLimit(imgResult.message);
          return;
        }
        showToast(imgResult.message || 'Unable to upload image.', 'error');
        return;
      }
      pendingImageUriRef.current = null; // image upload ho gayi — bio fail ho to retry par dobara upload na ho

      // profile_image_url = approved/current, pending_profile_image_url = approval pending.
      // Pending image kabhi approved image ko overwrite nahi karti.
      if (imgResult.requiresApproval) {
        imageUpdatePayload = {
          pending_profile_image: imgResult.pendingImagePath,
          pending_profile_image_url: imgResult.pendingImageUrl,
          profile_update_status: imgResult.profileUpdateStatus ?? 1,
        };
      } else if (imgResult.imageUrl) {
        imageUpdatePayload = { profile_image: imgResult.imageUrl, pending_profile_image: null, pending_profile_image_url: null };
      }
      imageMessage = imgResult.message;
      // Har successful upload par count +1 (backend value mile to wahi, warna local +1)
      imageUpdatePayload = {
        ...imageUpdatePayload,
        profile_image_change_count: Number(imgResult.imageChangeCount ?? (Number(savedProfile.profile_image_change_count || 0) + 1)) || 1,
      };
    }

    // FIX: ab asli backend endpoint POST /profile hit hota hai— phone/bio ka
    // pending state backend khud manage karta hai (pending_phone/pending_bio).
    // Naam/email fields is endpoint ke through pending nahi hote (backend contract
    // sirf phone+bio confirm karta hai), isliye unhe yahan se drop kar diya —
    // agar backend inhe bhi support karta hai to bata dena, alag se jod denge.
     let profile = {};
    if (hasTextChanges) {
      const apiResult = await AuthAPI.updateProfile({
        name: changedFields.name !== undefined ? changedFields.name : undefined,
        email: changedFields.email !== undefined ? changedFields.email : undefined,
        phone: changedFields.contact_number !== undefined ? changedFields.contact_number : undefined,
        bio: changedFields.bio !== undefined ? changedFields.bio : undefined,
      });
      if (!apiResult.ok) {
        if (imageMessage) {
          const savedPhoto = await UserStore.updateUser(savedProfile.account_email || savedProfile.email, imageUpdatePayload);
          if (savedPhoto) {
            setSavedProfile(savedPhoto);
            handleChange('profile_image', savedPhoto.profile_image || '');
          }
        }
        setSaving(false);
        if (apiResult.isAuth) { showToast('Session expired. Please login again.', 'error'); return; }
        showToast(apiResult.message || 'Unable to send request.', 'error');
        return;
      }
      profile = apiResult.profile || {};
    }
    setSaving(false);

       // Backend firstname/lastname alag-alag bhejta hai, "name" ek nahi —
    // dono ko jodkar frontend ka single `name` field banao.
    const backendFullName = [profile.firstname, profile.lastname]
      .filter((part) => part && String(part).trim())
      .join(' ')
      .trim();

    const nextEditCount = profileEditCount + (hasTextChanges ? 1 : 0);

    const updated = await UserStore.updateUser(savedProfile.account_email || savedProfile.email, {
      // Naam/email approval ke bina hi turant apply hote hain (pending nahi) —
      // isliye backend response (ya fallback me humne jo bheja tha) seedha save karo.
      name: backendFullName || changedFields.name || savedProfile.name,
      email: profile.email || changedFields.email || savedProfile.email,
      pending_phone: profile.pending_phone ?? savedProfile.pending_phone ?? null,
      pending_bio: profile.pending_bio ?? savedProfile.pending_bio ?? null,
      profile_update_status: profile.profile_update_status ?? imageUpdatePayload.profile_update_status ?? savedProfile.profile_update_status ?? null,
      profile_edit_count: nextEditCount,
      ...imageUpdatePayload,
    });
    if (!updated) { showToast('Error saving request locally.', 'error'); return; }

    try {
      const emailKey = (savedProfile.account_email || savedProfile.email || '').trim().toLowerCase();
      if (emailKey) {
        await AsyncStorage.setItem(`@profile_edit_count_${emailKey}`, String(nextEditCount));
      }
    } catch (_) {}

    pendingImageUriRef.current = null; // NEW: save ke baad clear
    setSavedProfile(updated); setForm(updated); setIsEditing(false);
    const doneMessage = imageMessage || 'Request successfully sent.';
    showToast(doneMessage, 'success');
    setSuccessMessage(doneMessage);
    setTimeout(() => setSuccessMessage(''), 3000);
  };
    
     

   
     const renderProfileUpdateRequest = () => {
    // Koi status hi nahi -> kabhi koi request submit hi nahi hui, banner mat dikhao
    if (!profileRequestStatus) return null;
    // Approved/Rejected ka message user cross dabakar hata chuka hai -> ab mat dikhao
    const canDismiss = profileRequestStatus === 'approved' || profileRequestStatus === 'rejected';
    if (canDismiss && approvalNoticeDismissed) return null;
    const pendingPhone = savedProfile.pending_phone;
    const pendingBio = savedProfile.pending_bio;
    const pendingImage = savedProfile.pending_profile_image_url || savedProfile.pending_profile_image;
    if (!pendingPhone && !pendingBio && !pendingImage) return null;
    return (
      <View style={[{ marginTop: 14, borderWidth: 1, borderColor: profileRequestStatusMeta?.border || '#e2e8f0', backgroundColor: profileRequestStatusMeta?.bg || '#f8fafc', borderRadius: 5, padding: 14, gap: 8 }, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Feather name="clock" size={15} color={profileRequestStatusMeta?.color || '#64748b'} />
            <Text style={{ fontSize: 13, fontWeight: '800', color: nativeDark ? theme.text : '#0f172a', fontFamily: 'Roboto, sans-serif' }}>Profile Update Request</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={{ fontSize: 12, fontWeight: '800', color: profileRequestStatusMeta?.color || '#64748b', fontFamily: 'Roboto, sans-serif' }}>
              {profileRequestStatusMeta?.label || 'Request saved'}
            </Text>
                    {canDismiss ? (
              <TouchableOpacity
                onPress={() => {
                  setApprovalNoticeDismissed(true);
                  const key = `dismissed_profile_update_${savedProfile.email || 'guest'}`;
                  AsyncStorage.setItem(key, profileRequestSignature).catch(() => {});
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Feather name="x" size={16} color={nativeDark ? theme.textSecondary : '#64748b'} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
        <Text style={{ fontSize: 12, color: nativeDark ? theme.textSecondary : '#64748b', fontFamily: 'Roboto, sans-serif' }}>
          {profileRequestStatus === 'rejected'
            ? 'This request has been rejected by the admin. These changes will not be applied.'
            : profileRequestStatus === 'approved'
            ? 'This request has been approved by the admin.'
            : 'These changes will be applied to your profile once approved by the admin.'}
        </Text>
        <View style={{ gap: 4 }}>
          {pendingPhone ? (
            <Text style={{ fontSize: 12, color: nativeDark ? theme.text : '#334155', fontFamily: 'Roboto, sans-serif' }}>Phone: <Text style={{ fontWeight: '700' }}>{pendingPhone}</Text></Text>
          ) : null}
          {pendingBio ? (
            <Text style={{ fontSize: 12, color: nativeDark ? theme.text : '#334155', fontFamily: 'Roboto, sans-serif' }} numberOfLines={2}>Bio: <Text style={{ fontWeight: '700' }}>{pendingBio}</Text></Text>
          ) : null}
          {pendingImage ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {savedProfile.pending_profile_image_url ? (
                <Image source={{ uri: savedProfile.pending_profile_image_url }} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#e2e8f0' }} />
              ) : null}
              <Text style={{ fontSize: 12, color: nativeDark ? theme.text : '#334155', fontFamily: 'Roboto, sans-serif' }}>Photo: <Text style={{ fontWeight: '700' }}>Pending admin approval</Text></Text>
            </View>
          ) : null}
        </View>
      </View>
    );
  };
  // Settings > "Update account and profile details" se aaye to seedha Edit Profile form khule.
  // Profile load hone ke baad (initializing false) ek hi baar chalega, phir param clear.
  useEffect(() => {
    if (!route?.params?.openEdit || initializing || !isLoggedIn) return;
    navigation.setParams?.({ openEdit: undefined });
    openEdit();
  }, [route?.params?.openEdit, initializing, isLoggedIn]);
    const profileSeatKeyLC = String(displayProfile?.state_seat?.seat_id || '').trim().toLowerCase();
  const purchasedRoleLabel = Array.isArray(displayProfile?.subscription_plan?.role_names)
    ? displayProfile.subscription_plan.role_names.filter(Boolean).join(', ')
    : UserStore.getSeatRoleNameForPlanRoleId?.(
      displayProfile?.subscription_plan?.role_id_raw || displayProfile?.subscription_plan?.role_id || ''
    );
  const profileTierLabel = purchasedRoleLabel || (SEAT_ID_TO_TIER[profileSeatKeyLC]
    ? displayProfile?.state_seat?.seat_name
    : ((profileTier.key === 'premium' && !displayHasBlueTick && realPlanName(displayProfile?.subscription_plan?.plan_name)) || profileTier.label));
  const referralCode = displayProfile.referral_code || '';
  const canSeeReferral = Boolean(isLoggedIn && UserStore.hasActiveSubscription(displayProfile));
  const rank = getRank(displayProfile.referral_count || 0);
  const completionPct = isLoggedIn
    ? (displayProfile.bio && displayProfile.contact_number && displayProfile.profile_image ? '88%' : '62%')
    : '0%';

  const editProfileForm = (
    <View style={[w.editFormContainer, nativeDark && { backgroundColor: theme.pageBg }]}>
      <View style={w.editTopCancel}>
        <Pressable
          style={({ pressed }) => [
            w.editTopCancelBtn,
            pressed ? { opacity: 0.8 } : null,
          ]}
          onPress={closeEdit}
        >
          <Text style={w.editTopCancelText}>Cancel</Text>
        </Pressable>
      </View>
      <View style={[ProfileStyles.formCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
       <View style={{ alignItems: 'center', marginBottom: 20 }}>
          <View style={{ position: 'relative' }}>
            <View style={w.avatarWrap}>
              <Image
               source={form.profile_image ? { uri: form.profile_image } : AVATAR_IMAGE}
                style={w.avatar}
                resizeMode="cover"
              />
            </View>
            <TouchableOpacity
              style={{
                position: 'absolute',
                bottom: 4,
                right: 4,
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: canPickPhoto ? ORANGE : '#64748b',
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 3,
                borderColor: '#ffffff',
              }}
              onPress={canPickPhoto ? handlePickImage : () => promptPhotoLimit()}
              disabled={uploading}
              activeOpacity={0.85}
              accessibilityLabel={canPickPhoto ? 'Change photo' : 'Subscription required to change photo'}
            >
              <Feather name={canPickPhoto ? 'camera' : 'lock'} size={16} color="#ffffff" />
            </TouchableOpacity>
          </View>
          <Text style={{ fontSize: 12, color: nativeDark ? (canPickPhoto ? theme.textSecondary : '#f87171') : (canPickPhoto ? '#64748b' : '#dc2626'), marginTop: 8, fontWeight: canPickPhoto ? '400' : '600' }}>
            {uploading ? 'Opening...' : (canPickPhoto ? (photoChangeCount === 0 ? 'Tap to change photo (1 free change)' : 'New photo will be sent for admin approval') : 'Free photo change used • Subscription required')}
          </Text>
        </View>

        <View style={ProfileStyles.sectionHeaderRow}>
          <View style={{ flex: 1 }}>
          <Text style={[ProfileStyles.sectionHeading, nativeDark && { color: theme.text }]}>Edit Profile</Text>
            <Text style={[ProfileStyles.sectionSubtitle, nativeDark && { color: theme.textSecondary }]}>
              {!isSubscribedUser && profileEditCount === 0
                ? 'First-time profile setup is free. Subsequent updates require a subscription.'
                : 'Update your basic details.'}
            </Text>
            {successMessage ? <Text style={[ProfileStyles.successText, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>{successMessage}</Text> : null}
          </View>
        </View>
        <View style={ProfileStyles.fieldGrid}>
               <View style={ProfileStyles.inputGroup}>
            <Text style={[ProfileStyles.inputLabel, nativeDark && { color: theme.textSecondary }]}>Mobile Number</Text>
            <View style={[ProfileStyles.inputWrap, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
              <Feather name="smartphone" size={16} color={nativeDark ? theme.textSecondary : '#8a94a6'} />
              <TextInput editable={canEditProfile} onSubmitEditing={handleSave} style={[ProfileStyles.input, nativeDark && { color: theme.text }]} value={form.contact_number} onChangeText={(v) => handleChange('contact_number', v)} placeholder="10-digit mobile" placeholderTextColor={nativeDark ? theme.textMuted || '#94a3b8' : '#94a3b8'} keyboardType="phone-pad" maxLength={14} />
            </View>
          </View>
          <View style={ProfileStyles.fullWidthGroup}>
            <Text style={[ProfileStyles.inputLabel, nativeDark && { color: theme.textSecondary }]}>Bio</Text>
            <View style={[ProfileStyles.inputWrap, ProfileStyles.textAreaWrap, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
              <Feather name="file-text" size={16} color={nativeDark ? theme.textSecondary : '#8a94a6'} style={ProfileStyles.textAreaIcon} />
              <TextInput editable={canEditProfile} style={[ProfileStyles.input, ProfileStyles.textArea, nativeDark && { color: theme.text }]} value={form.bio} onChangeText={(v) => handleChange('bio', v)} placeholder="Write something about you" placeholderTextColor={nativeDark ? theme.textMuted || '#94a3b8' : '#94a3b8'} multiline />
            </View>
          </View>
        </View>
        <View style={ProfileStyles.formFooterRow}>
    <TouchableOpacity style={[ProfileStyles.cancelButton, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]} onPress={closeEdit}>
            <Text style={[ProfileStyles.cancelButtonText, nativeDark && { color: theme.text }]}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity style={ProfileStyles.submitButtonWrap} onPress={async () => {
            try { await handleSave(); }
            catch (e) { setSaving(false); showToast(e?.message || 'Something went wrong. Please try again.', 'error'); }
          }} disabled={saving} activeOpacity={0.85}>
            <LinearGradient
              colors={profileTier.gradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={ProfileStyles.submitButton}
            >
              <Text style={ProfileStyles.submitButtonText}>{saving ? 'Sending...' : 'Admin Approval'}</Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
        {renderProfileUpdateRequest()}
      </View>
    </View>
  );

  // Follow modal
  const followModal = (
    <Modal visible={Boolean(followModalType)} transparent animationType={Platform.OS === 'web' ? 'fade' : 'slide'} onRequestClose={closeFollowList}>
      <View style={[ProfileStyles.followModalOverlay, Platform.OS === 'web' && { justifyContent: 'center', alignItems: 'center' }]}>
        {/* web par bahar click se band ho */}
        {Platform.OS === 'web' ? <TouchableOpacity style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} activeOpacity={1} onPress={closeFollowList} /> : null}
          <View style={[ProfileStyles.followModalCard, Platform.OS === 'web' && { width: 440, maxWidth: '92%', borderRadius: 12 }, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
          <View style={[ProfileStyles.followModalHeader, nativeDark && { borderBottomColor: theme.cardBorder }]}>
            <Text style={[ProfileStyles.followModalTitle, nativeDark && { color: theme.text }]}>
              {followModalType === 'followers' ? 'Followers' : 'Following'}
            </Text>
            <TouchableOpacity style={[ProfileStyles.followModalClose, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]} onPress={closeFollowList} activeOpacity={0.75}>
              <Feather name="x" size={18} color={nativeDark ? theme.text : '#111111'} />
            </TouchableOpacity>
          </View>
          <ScrollView style={ProfileStyles.followModalList} contentContainerStyle={ProfileStyles.followModalListContent}>
            {(followLists[followModalType] || []).length ? (
              (followLists[followModalType] || []).map((item) => {
                const itemUid = item.id != null ? String(item.id).trim() : (item.user_id != null ? String(item.user_id).trim() : '');
                const itemEmail = String(item.email || item.user_email || '').trim().toLowerCase();
                const itKey = itemUid || itemEmail || String(item.name || 'user');
                const myId = savedProfile?.id != null ? String(savedProfile.id).trim() : '';
                const myEmail = String(savedProfile?.email || '').trim().toLowerCase();
                const isMe = Boolean((myId && itemUid && myId === itemUid) || (myEmail && itemEmail && myEmail === itemEmail));

                const isFollowed = (itemUid && itemUid in followOverrides)
                  ? Boolean(followOverrides[itemUid])
                  : ((itemEmail && itemEmail in followOverrides)
                      ? Boolean(followOverrides[itemEmail])
                      : (followModalType === 'following' ? true : (UserStore.checkIsFollowingSync?.(itemEmail, itemUid) ?? false)));

                const isBusy = Boolean(
                  followActionInFlightId && (
                    followActionInFlightId === itKey ||
                    (itemUid && followActionInFlightId === itemUid) ||
                    (itemEmail && followActionInFlightId === itemEmail)
                  )
                );

                return (
                  <View key={itKey} style={[ProfileStyles.followUserRow, nativeDark && { backgroundColor: theme.card, borderBottomColor: theme.cardBorder }]}>
                    <TouchableOpacity
                      style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
                      activeOpacity={0.8}
                      onPress={() => {
                        closeFollowList();
                        navigation.navigate('UserPublicProfile', { userId: item.id || undefined, email: item.email, author: item });
                      }}
                    >
                      <View style={{ marginRight: 14, flexShrink: 0 }}>
                        <ProfileAvatar uri={item.profile_image} size={44} style={[ProfileStyles.followUserAvatar, { borderRadius: 22 }]} />
                      </View>
                      <View style={ProfileStyles.followUserInfo}>
                        <NameWithTick name={item.name || 'User'} user={item} style={[ProfileStyles.followUserName, nativeDark && { color: theme.text }]} />
                        <Text style={[ProfileStyles.followUserEmail, nativeDark && { color: theme.textSecondary }]} numberOfLines={1}>{item.email || ''}</Text>
                      </View>
                    </TouchableOpacity>
                    {!isMe ? (
                      <TouchableOpacity
                        style={[
                          isFollowed ? ProfileStyles.modalFollowingBtn : ProfileStyles.modalFollowBtn,
                          nativeDark && isFollowed && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder },
                        ]}
                        activeOpacity={0.8}
                        onPress={(event) => handleToggleFollowUser(item, isFollowed, event)}
                        disabled={isBusy}
                      >
                        {isBusy ? (
                          <ActivityIndicator size="small" color={isFollowed ? '#475569' : '#ffffff'} />
                        ) : isFollowed ? (
                          <Text style={[ProfileStyles.modalFollowingBtnText, nativeDark && { color: theme.textSecondary }]}>Following</Text>
                        ) : (
                          <Text style={ProfileStyles.modalFollowBtnText}>Follow Back</Text>
                        )}
                      </TouchableOpacity>
                    ) : null}
                  </View>
                );
              })
            ) : (
              <Text style={[ProfileStyles.followEmptyText, nativeDark && { color: theme.textSecondary }]}>
                {followModalType === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}
              </Text>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );

   const documentPreviewModal = (
    <Modal visible={Boolean(documentPreviewType)} transparent animationType="slide" onRequestClose={closeDocumentPreview}>
      <View style={[ProfileStyles.followModalOverlay, { justifyContent: 'flex-start' }]}>
        <View style={[ProfileStyles.followModalCard, { width: '100%', height: '100%', maxHeight: '100%', borderRadius: 0, marginTop: 0, flex: 1 }]}>
          <View style={ProfileStyles.followModalHeader}>
            <Text style={ProfileStyles.followModalTitle}>
              {documentPreviewType === 'id-card' ? 'ID Card' : 'Appointment Letter'}
            </Text>
            <TouchableOpacity style={ProfileStyles.followModalClose} onPress={closeDocumentPreview} activeOpacity={0.75}>
              <Feather name="x" size={18} color="#111111" />
            </TouchableOpacity>
          </View>
          {documentPreviewType === 'id-card' ? (
            <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, paddingTop: 10 }}>
              <TouchableOpacity
                onPress={() => setIdCardSide('front')}
                activeOpacity={0.85}
                style={{ paddingHorizontal: 16, paddingVertical: 6, borderRadius: 999, backgroundColor: idCardSide === 'front' ? '#EB8C28' : '#f1f5f9' }}
              >
                <Text style={{ fontSize: 12, fontWeight: '800', color: idCardSide === 'front' ? '#fff' : '#374151' }}>Front</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setIdCardSide('back')}
                activeOpacity={0.85}
                style={{ paddingHorizontal: 16, paddingVertical: 6, borderRadius: 999, backgroundColor: idCardSide === 'back' ? '#EB8C28' : '#f1f5f9' }}
              >
                <Text style={{ fontSize: 12, fontWeight: '800', color: idCardSide === 'back' ? '#fff' : '#374151' }}>Back</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          <ScrollView contentContainerStyle={{ padding: 16, alignItems: 'center', paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
            {documentPreviewType === 'id-card' ? (
              idCardSide === 'back' ? <AutoIdCardBackPreview /> : <AutoIdCardPreview profile={savedProfile} />
            ) : documentPreviewType === 'appointment-letter' ? (
              <AutoAppointmentLetterPreview profile={savedProfile} />
            ) : null}
            <TouchableOpacity
              style={[w.downloadBtn, { maxWidth: 360, marginTop: 20 }]}
              onPress={() => handleDownloadDocument(documentPreviewType)}
              disabled={Boolean(downloadingDoc)}
              activeOpacity={0.85}
            >
              <LinearGradient
                colors={profileTier.gradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={w.downloadBtnGradient}
              >
                <Feather name="download" size={15} color="#ffffff" />
                <Text style={w.downloadBtnText}>
                  {downloadingDoc === documentPreviewType
                    ? 'Preparing PDF…'
                    : documentPreviewType === 'id-card'
                    ? 'Download ID Card (PDF)'
                    : 'Download Appointment Letter (PDF)'}
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );

  const openUserPost = async (post) => {
    if (!post) return;
    // ✅ Reel / Ad: NewsDetails nahi — Feed screen par usi reel / ad par redirect
    const contentKind = getContentKind(post);
    if (contentKind === 'reel' || contentKind === 'ad') {
      const me = savedProfile || {};
      const feedPost = contentKind === 'ad'
        ? {
            ...post,
            owner_name: post.owner_name || me.name || '',
            owner_email: post.owner_email || me.email || '',
            owner_profile_image: post.owner_profile_image || me.profile_image || '',
            owner_has_blue_tick: Boolean(post.owner_has_blue_tick || me.has_blue_tick),
          }
        : {
            ...post,
            author_name: post.author_name || me.name || '',
            author_profile_image: post.author_profile_image || me.profile_image || '',
            createdBy: post.createdBy || me.email || '',
            author_id: post.author_id ?? me.id ?? null,
            author_has_blue_tick: Boolean(post.author_has_blue_tick || me.has_blue_tick),
          };
      if (contentKind === 'reel') { try { if (post.id) await UserStore.updateNewsFeedItem(post.id, 'view'); } catch {} }
      // Reel: usi user ki saari reels bhi bhejo, taaki Feed me scroll par wahi reels aayein
      const reelsList = contentKind === 'reel'
        ? userPosts.filter((p) => getContentKind(p) === 'reel').map((p) => ({
            ...p,
            author_name: p.author_name || me.name || '',
            author_profile_image: p.author_profile_image || me.profile_image || '',
            createdBy: p.createdBy || me.email || '',
            author_id: p.author_id ?? me.id ?? null,
            author_has_blue_tick: Boolean(p.author_has_blue_tick || me.has_blue_tick),
          }))
        : null;
      navigation.navigate('Feed', { id: String(feedPost.id), post: feedPost, ...(reelsList && reelsList.length ? { reels: reelsList } : {}) });
      return;
    }
    // ✅ Ecom product: news detail nahi, My Ecom Product (list + edit/stock) kholo
    if (post.is_ecom) { navigation.navigate('CommerceAdsCenter'); return; }
    try { if (post.id) await UserStore.updateNewsFeedItem(post.id, 'view'); } catch {}
    navigation.navigate('NewsDetails', { article: post });
  };

  // Render ID Card & Appointment Letter section
  const renderDocumentsSection = () => {
    if (!hasDocumentSubscription || !hasDocumentSource(savedProfile)) return null;
    
    return (
      <View style={w.documentSection}>
        <Text style={w.documentSectionTitle}>Documents</Text>
        
     {/* ID Card */}
        <View style={w.documentCard}>
          <View style={[w.documentPreviewWrap, { flexDirection: 'row', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }]}>
            <TouchableOpacity onPress={() => openDocumentPreview('id-card')} activeOpacity={0.85}>
              <ScaledCard width={220} naturalWidth={360}>
                <AutoIdCardPreview profile={savedProfile} />
              </ScaledCard>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => openDocumentPreview('id-card')} activeOpacity={0.85}>
              <ScaledCard width={220} naturalWidth={360}>
                <AutoIdCardBackPreview />
              </ScaledCard>
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={w.downloadBtn} onPress={() => handleDownloadDocument('id-card')} activeOpacity={0.85}>
            <LinearGradient
              colors={profileTier.gradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={w.downloadBtnGradient}
            >
              <Feather name="download" size={14} color="#ffffff" />
              <Text style={w.downloadBtnText}>Download ID Card</Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>

        {/* Appointment Letter */}
        <View style={w.documentCard}>
          <View style={w.documentPreviewWrap}>
            <TouchableOpacity onPress={() => openDocumentPreview('appointment-letter')} activeOpacity={0.85}>
              <ScaledCard width={194} naturalWidth={560}>
                <AutoAppointmentLetterPreview profile={savedProfile} />
              </ScaledCard>
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={w.downloadBtn} onPress={() => handleDownloadDocument('appointment-letter')} activeOpacity={0.85}>
            <LinearGradient
              colors={profileTier.gradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={w.downloadBtnGradient}
            >
              <Feather name="download" size={14} color="#ffffff" />
              <Text style={w.downloadBtnText}>Download Appointment Letter</Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  // Render user posts with grid/list toggle
  const closePostMenu = () => {
    if (postMutationRef.current) return;
    setManagedPost(null);
    setPostMenuAction('');
  };

  const shareProfilePost = async (post) => {
    const message = post.title || post.content || 'RTI News';
    try {
      if (Platform.OS === 'web' && !globalThis.navigator?.share) {
        await globalThis.navigator.clipboard.writeText(message);
        showToast('Copied to clipboard.', 'success');
      } else if (Platform.OS === 'web') {
        await globalThis.navigator.share({ title: 'RTI News', text: message });
      } else {
        await Share.share({ title: 'RTI News', message });
      }
    } catch (error) {
      if (error?.name !== 'AbortError') showToast('Unable to share this item.', 'error');
    }
  };

  const editProfilePost = (post) => {
    closePostMenu();
    const kind = getContentKind(post);
    if (kind === 'ad') {
      showToast('Editing an ad uses 1 credit when submitted.', 'info');
      navigation.navigate('Advertise', { editAd: post.editableAd, useCredit: true });
    } else if (kind === 'ecom') {
      navigation.navigate('Sell', { editListing: post.editableListing });
    } else {
      navigation.navigate('Add News', { editItem: { ...post, type: kind === 'reel' ? 2 : 1 } });
    }
  };

  const mutateProfilePost = async () => {
    if (!managedPost || postMutationRef.current) return;
    postMutationRef.current = true;
    const post = managedPost;
    const deleting = postMenuAction === 'Delete';
    setPostMenuAction(deleting ? 'Deleting…' : 'Archiving…');
    try {
      const result = deleting
        ? await UserStore.deleteMyPost(post)
        : await UserStore.archiveMyListing(post);
      if (!result?.ok) {
        showToast(result?.message || 'Unable to update this item.', 'error');
        return;
      }
      const id = String(post.id);
      if (deleting) {
        removedPostIds.current.add(id);
        setUserPosts((prev) => prev.filter((item) => String(item.id) !== id));
        setProfileStats((prev) => ({ ...prev, posts: Math.max(0, prev.posts - 1) }));
      } else {
        const status = getContentKind(post) === 'ad' ? 0 : 2;
        setUserPosts((prev) => prev.map((item) => String(item.id) === id ? { ...item, status } : item));
      }
      showToast(deleting ? 'Item deleted.' : 'Item archived.', 'success');
    } catch {
      showToast('Unable to update this item.', 'error');
    } finally {
      postMutationRef.current = false;
      closePostMenu();
    }
  };

  const renderPostMenuButton = (post, grid = false) => {
    if (!isLoggedIn || post.id == null) return null;
    return (
      <TouchableOpacity
        style={[w.postMenuButton, grid ? w.postGridMenuButton : { marginLeft: 'auto' }]}
        accessibilityRole="button"
        accessibilityLabel="Manage item"
        onPress={(event) => {
          event.stopPropagation();
          setManagedPost(post);
        }}
      >
        <Feather name="more-horizontal" size={20} color={grid ? '#fff' : '#475569'} />
      </TouchableOpacity>
    );
  };

  const managedKind = managedPost ? getContentKind(managedPost) : null;
  const canArchivePost = managedKind === 'ad'
    ? managedPost.ad_id != null && String(managedPost.status) !== '0' && managedPost.status !== 'inactive'
    : managedKind === 'ecom' && managedPost.ecom_id != null && ![0, 2].includes(Number(managedPost.status));
  const postMenu = managedPost && (
    <Modal visible transparent animationType="fade" onRequestClose={closePostMenu}>
      <View style={[ProfileStyles.followModalOverlay, { justifyContent: 'center', alignItems: 'center' }]}>
        <Pressable accessibilityLabel="Close item menu" onPress={closePostMenu} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
        <View style={[ProfileStyles.followModalCard, { width: 340, maxWidth: '92%', borderRadius: 12 }, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
          <View style={[ProfileStyles.followModalHeader, nativeDark && { borderBottomColor: theme.cardBorder }]}>
            <Text style={[ProfileStyles.followModalTitle, nativeDark && { color: theme.text }]}>{postMenuAction || 'Manage item'}</Text>
            <TouchableOpacity accessibilityLabel="Close item menu" onPress={closePostMenu}>
              <Feather name="x" size={22} color={nativeDark ? theme.textSecondary : '#475569'} />
            </TouchableOpacity>
          </View>
          {postMutationRef.current ? <ActivityIndicator style={{ margin: 20 }} /> : postMenuAction ? (
            <>
              <Text style={{ padding: 16, color: nativeDark ? theme.text : '#334155' }}>
                {postMenuAction === 'Delete' ? 'Permanently delete this item?' : 'Hide this item from public listings?'}
              </Text>
              <TouchableOpacity style={w.postMenuRow} onPress={mutateProfilePost}>
                <Text style={{ color: '#b91c1c', fontWeight: '700' }}>{postMenuAction}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity style={w.postMenuRow} onPress={() => editProfilePost(managedPost)}>
                <Feather name="edit-2" size={18} color={nativeDark ? theme.textSecondary : '#475569'} />
                <Text style={{ color: nativeDark ? theme.text : '#334155' }}>Edit</Text>
              </TouchableOpacity>
              {canArchivePost && (
                <TouchableOpacity style={w.postMenuRow} onPress={() => setPostMenuAction('Archive')}>
                  <Feather name="archive" size={18} color={nativeDark ? theme.textSecondary : '#475569'} />
                  <Text style={{ color: nativeDark ? theme.text : '#334155' }}>Archive</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={w.postMenuRow} onPress={() => {
                closePostMenu();
                shareProfilePost(managedPost);
              }}>
                <Feather name="share-2" size={18} color={nativeDark ? theme.textSecondary : '#475569'} />
                <Text style={{ color: nativeDark ? theme.text : '#334155' }}>Share</Text>
              </TouchableOpacity>
              <TouchableOpacity style={w.postMenuRow} onPress={() => setPostMenuAction('Delete')}>
                <Feather name="trash-2" size={18} color="#b91c1c" />
                <Text style={{ color: '#b91c1c' }}>Delete</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>
    </Modal>
  );

  const renderExpiredBadge = (post, grid = false) => isProfileItemExpired(post) && (
    <View style={[w.expiredBadge, grid && { position: 'absolute', left: 6, bottom: 6 }]}>
      <Text style={w.expiredBadgeText}>Expired</Text>
    </View>
  );

  const renderUserPosts = () => {
    const isGrid = postViewMode === 'grid';
    const isNativeApp = Platform.OS !== 'web';
    const gridGap = 3;
    const nativeGridWidth = Math.max(windowWidth - 24, 300);
    const nativeTileSize = Math.floor((nativeGridWidth - gridGap * 2) / 3);
    const isVideoUri = (value) => {
      const uri = String(value || '').trim();
      if (/^data:video/i.test(uri)) return true;
      return /\.(mp4|m4v|mov|webm|ogv|m3u8|avi|mkv|3gp)(\?.*)?(#.*)?$/i.test(uri);
    };
    const isImageUri = (value) => {
      const uri = String(value || '').trim();
      if (isVideoUri(uri)) return false;
      return /^(https?:|file:|content:|data:image|blob:)/i.test(uri);
    };
    const firstVideoUri = (values) => {
      for (const value of values) {
        if (Array.isArray(value)) {
          const nested = firstVideoUri(value);
          if (nested) return nested;
        } else if (value && typeof value === 'object') {
          const nested = firstVideoUri([value.uri, value.url]);
          if (nested) return nested;
        } else if (typeof value === 'string' && isVideoUri(value)) {
          return value.trim();
        }
      }
      return '';
    };
    const getPostVideo = (post = {}) => {
      const direct = [post.video, post.video_url, post.videoUrl, post.videoUri, post.videos];
      for (const v of direct) {
        const uri = typeof v === 'string' ? v : (Array.isArray(v) ? (typeof v[0] === 'string' ? v[0] : v[0]?.uri || v[0]?.url) : (v?.uri || v?.url));
        if (uri && String(uri).trim()) return String(uri).trim();
      }
      return firstVideoUri([post.media, post.images, post.image, post.file, post.attachment]);
    };
    const firstImageUri = (values) => {
      for (const value of values) {
        if (Array.isArray(value)) {
          const nested = firstImageUri(value);
          if (nested) return nested;
        } else if (isImageUri(value)) {
          return String(value).trim();
        }
      }
      return '';
    };
    const getPostImage = (post = {}) => {
      if (post.mediaType === 'File' || Number(post.type) === 3 || Number(post.media_type) === 3) return '';
      return firstImageUri([
      post.thumbnail,
      post.videoThumb,
      post.video_thumb,
      post.videoThumbnail,
      post.video_thumbnail,
      post.thumbnail_url,
      post.poster,
      post.image,
      post.cover_image,
      post.featured_image,
      post.photo,
      post.img,
      post.picture,
      post.imageUrl,
      post.image_url,
      post.coverImage,
      post.images,
      post.media,
      post.media_url,
    ]);
    };
    const getPostKind = (post = {}) => String(post.mediaType || post.type || '').toLowerCase();

    // Tab ke hisaab se filter (Posts / Reels / Ads / Ecom)
    const shownPosts = userPosts.filter((p) => getContentKind(p) === contentTab);
    const tabEmptyText = (CONTENT_TABS.find((t) => t.key === contentTab) || CONTENT_TABS[0]).emptyText;
    const isWebNarrowGrid = Platform.OS === 'web' && isWebNarrow;

    if (userPosts.length === 0) {
      return (
        <View style={[w.fullCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
          <Text style={{ textAlign: 'center', color: nativeDark ? theme.textSecondary : '#64748b', padding: 20 }}>
            No posts yet. 
          </Text>
        </View>
      );
    }

    return (
      <View>
        <View style={w.postViewToggle}>
          <TouchableOpacity
            onPress={() => setPostViewMode('grid')}
            activeOpacity={0.8}
          >
            <LinearGradient
              colors={isGrid ? profileTier.gradient : (nativeDark ? [theme.card, theme.card] : ['#f8fafc', '#f8fafc'])}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[w.postViewGradientBtn, isGrid && w.postViewGradientBtnActive]}
            >
              <Feather name="grid" size={18} color={isGrid ? '#ffffff' : (nativeDark ? theme.textSecondary : '#64748b')} />
            </LinearGradient>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setPostViewMode('list')}
            activeOpacity={0.8}
          >
            <LinearGradient
              colors={!isGrid ? profileTier.gradient : (nativeDark ? [theme.card, theme.card] : ['#f8fafc', '#f8fafc'])}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[w.postViewGradientBtn, !isGrid && w.postViewGradientBtnActive]}
            >
              <Feather name="list" size={18} color={!isGrid ? '#ffffff' : (nativeDark ? theme.textSecondary : '#64748b')} />
            </LinearGradient>
          </TouchableOpacity>
        </View>

        <ProfileContentTabs active={contentTab} onChange={setContentTab} accent={profileTier?.accent || ORANGE} counts={contentCounts} />

        {shownPosts.length === 0 ? (
          <View style={{ alignItems: 'center', paddingVertical: 32 }}>
            <Ionicons name={(CONTENT_TABS.find((t) => t.key === contentTab) || CONTENT_TABS[0]).ioIcon} size={34} color="#cbd5e1" />
            <Text style={{ marginTop: 8, color: nativeDark ? theme.textSecondary : '#64748b', fontSize: 14 }}>{tabEmptyText}</Text>
          </View>
        ) : isGrid ? (
          <View style={[w.postGrid, isNativeApp && { gap: 0, paddingHorizontal: 0 }]}>
            {shownPosts.map((post, index) => {
              const postImage = getPostImage(post);
              const postVideo = getPostVideo(post);
              const postKind = getPostKind(post);
              const isLastInRow = index % 3 === 2;
              return (
                <TouchableOpacity
                  key={post.id || index}
                  style={[
                    w.postGridItem,
                    nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder },
                    isWebNarrowGrid && { width: 'calc(33.333% - 2px)' },
                    isNativeApp && {
                      width: nativeTileSize,
                      height: nativeTileSize,
                      aspectRatio: undefined,
                      marginRight: isLastInRow ? 0 : gridGap,
                      marginBottom: gridGap,
                      borderRadius: 0,
                    },
                  ]}
                  onPress={() => openUserPost(post)}
                  activeOpacity={0.85}
                >
                  <PostGridThumb
                    imageUri={postImage}
                    videoUri={postVideo}
                    fallback={getPostFile(post) ? (
                      <View style={{ flex: 1, width: '100%', height: '100%' }}>
                        <DocumentThumb file={getPostFile(post)} title={post.title || post.content || ''} />
                        <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.4)', flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 6, paddingVertical: 3 }}>
                          <Feather name="eye" size={10} color="#fff" />
                          <Text style={{ fontSize: 10, color: '#fff', fontWeight: '700' }}>{post.views || post.likes || 0}</Text>
                        </View>
                      </View>
                    ) : (
                      <View style={{ flex: 1, width: '100%', height: '100%', backgroundColor: '#1e293b', alignItems: 'center', justifyContent: 'center', padding: 8 }}>
                        <Feather name={postKind.includes('video') ? 'video' : postKind.includes('file') ? 'file-text' : 'file'} size={18} color="#ffffff" style={{ marginBottom: 6 }} />
                        <Text style={{ fontSize: 11, color: '#ffffff', fontWeight: '600', textAlign: 'center', lineHeight: 15 }} numberOfLines={6}>
                          {post.content || post.title || post.description || '📰'}
                        </Text>
                        <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.4)', flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 6, paddingVertical: 3 }}>
                          <Feather name="eye" size={10} color="#fff" />
                          <Text style={{ fontSize: 10, color: '#fff', fontWeight: '700' }}>{post.views || post.likes || 0}</Text>
                        </View>
                      </View>
                    )}
                  />
                  {(postVideo || postKind.includes('video')) && (postImage || postVideo) ? (
                    <View pointerEvents="none" style={{ position: 'absolute', bottom: 6, right: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                      <Feather name="play" size={12} color="#ffffff" />
                    </View>
                  ) : null}
                  {Array.isArray(post.images) && post.images.length > 1 && !postVideo ? (
                    <View pointerEvents="none" style={{ position: 'absolute', bottom: 6, right: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                      <Feather name="copy" size={12} color="#ffffff" />
                    </View>
                  ) : null}
                  {post.is_ecom && post.in_stock === false && !isProfileItemExpired(post) ? (
                    <View pointerEvents="none" style={{ position: 'absolute', left: 6, bottom: 6, backgroundColor: '#dc2626', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 }}>
                      <Text style={{ fontSize: 9, fontWeight: '800', color: '#ffffff' }}>Out of Stock</Text>
                    </View>
                  ) : null}
                  {post.is_ad ? (
                    <View style={{ position: 'absolute', top: 6, left: 6, backgroundColor: '#f59e0b', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 }}>
                      <Text style={{ fontSize: 9, fontWeight: '800', color: '#ffffff' }}>AD</Text>
                    </View>
                  ) : null}
                  {renderExpiredBadge(post, true)}
                  {renderPostMenuButton(post, true)}
                </TouchableOpacity>
              );
            })}
          </View>
        ) : (
          shownPosts.map((post, index) => (
            <TouchableOpacity
              key={post.id || index}
              style={[w.postCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}
              onPress={() => openUserPost(post)}
              activeOpacity={0.85}
            >
              <View style={w.postHeader}>
                <Image
               source={savedProfile.profile_image ? { uri: savedProfile.profile_image } : AVATAR_IMAGE}
                  style={[w.postAvatar, nativeDark && { backgroundColor: theme.inputBg }]}
                />
                <View>
                  <Text style={[w.postAuthor, nativeDark && { color: theme.text }]}>{savedProfile.name || 'User'}</Text>
                  <Text style={[w.postTime, nativeDark && { color: theme.textSecondary }]}>{new Date(post.createdAt || post.date || Date.now()).toLocaleDateString()}{post.is_ad ? '  •  Advertisement' : ''}</Text>
                  {renderExpiredBadge(post)}
                </View>
                {renderPostMenuButton(post)}
              </View>
              <Text style={[w.postContent, nativeDark && { color: theme.text }]}>{post.content || post.title || post.description || ''}</Text>
              {(getPostImage(post) || getPostVideo(post)) ? (
                <View style={{ width: '100%', borderRadius: 6, marginBottom: 12, overflow: 'hidden', backgroundColor: '#0f172a' }}>
                  <PostGridThumb natural imageUri={getPostImage(post)} videoUri={getPostVideo(post)} />
                </View>
              ) : null}
              <View style={[w.postActions, nativeDark && { borderTopColor: theme.cardBorder }]}>
  {post.is_ad ? (
    <View style={w.postActionBtn}>
      <Feather name="eye" size={18} color={nativeDark ? theme.textSecondary : '#64748b'} />
      <Text style={[w.postActionText, nativeDark && { color: theme.textSecondary }]}>{post.views || 0}</Text>
    </View>
  ) : null}
  {!post.is_ad ? (
  <TouchableOpacity
    style={w.postActionBtn}
    activeOpacity={0.75}
    onPress={() => handleProfilePostLike(post)}
  >
    <Feather name="heart" size={18} color={isProfilePostLiked(post) ? '#ef4444' : (nativeDark ? theme.textSecondary : '#64748b')} />
    <Text style={[w.postActionText, nativeDark && { color: theme.textSecondary }, isProfilePostLiked(post) ? { color: '#ef4444' } : null]}>{Number(post.likes || 0)}</Text>
  </TouchableOpacity>
  ) : null}

  {!post.is_ad ? (
  <TouchableOpacity
    style={w.postActionBtn}
    activeOpacity={0.75}
    onPress={() => openUserPost(post)}
  >
    <Feather name="message-circle" size={18} color={nativeDark ? theme.textSecondary : '#64748b'} />
    <Text style={[w.postActionText, nativeDark && { color: theme.textSecondary }]}>{Array.isArray(post.comments) ? post.comments.length : (Number(post.comments) || 0)}</Text>
  </TouchableOpacity>
  ) : null}

  <TouchableOpacity
    style={w.postActionBtn}
    activeOpacity={0.75}
    onPress={() => shareProfilePost(post)}
  >
    <Feather name="share-2" size={18} color={nativeDark ? theme.textSecondary : '#64748b'} />
    <Text style={[w.postActionText, nativeDark && { color: theme.textSecondary }]}>Share</Text>
  </TouchableOpacity>
</View>
            </TouchableOpacity>
          ))
        )}
      </View>
    );
  };

  // Toggle buttons component
  const ToggleButtons = () => (
    <View style={w.toggleContainer}>
      <TouchableOpacity 
                style={[w.toggleBtn, !showSavedProfile && w.toggleBtnActive, !showSavedProfile && { backgroundColor: pillTheme.border, shadowColor: pillTheme.border }]}
        onPress={() => setShowSavedProfile(false)}
        activeOpacity={0.8}
      >
        <Text style={[w.toggleBtnText, !showSavedProfile && w.toggleBtnTextActive]}>
          My Posts
        </Text>
      </TouchableOpacity>
      <TouchableOpacity 
               style={[w.toggleBtn, showSavedProfile && w.toggleBtnActive, showSavedProfile && { backgroundColor: pillTheme.border, shadowColor: pillTheme.border }]}
        onPress={() => setShowSavedProfile(true)}
        activeOpacity={0.8}
      >
        <Text style={[w.toggleBtnText, showSavedProfile && w.toggleBtnTextActive]}>
          Profile Details
        </Text>
      </TouchableOpacity>
    </View>
  );

  // Combined Stats Row Component - No border
  const CombinedStatsRow = () => {
    const rankData = getRank(savedProfile.referral_count || 0);
    const nextRankNeeded = rankData.nextRankNeeded || 10;
    
    return (
      <View style={w.combinedStatsRow}>
        {/* Profile Completion */}
        <View style={w.combinedStatsItem}>
          <Text style={w.combinedStatsLabel}>Profile Completion</Text>
          <Text style={w.combinedStatsValue}>{completionPct}</Text>
        </View>
        
        <View style={w.combinedStatsDivider} />
        
        {/* Referral Code */}
        <View style={w.combinedStatsItem}>
          <Text style={w.combinedStatsLabel}>Referral Code</Text>
                    <Text style={[w.referralCodeCompact, { color: pillTheme.text }]}>{referralCode || '—'}</Text>
          <TouchableOpacity onPress={handleCopyReferralCode} style={w.copyBtnCompact}>
            <Text style={w.copyBtnTextCompact}>Copy</Text>
          </TouchableOpacity>
        </View>
        
        <View style={w.combinedStatsDivider} />
        
        {/* Your Rank */}
        <View style={w.combinedStatsItem}>
          <Text style={w.combinedStatsLabel}>Your Rank</Text>
          <Text style={w.combinedStatsValue}>{rankData.icon} {rankData.title}</Text>
          <Text style={w.combinedStatsSub}>{savedProfile.referral_count || 0} / {nextRankNeeded}</Text>
        </View>
      </View>
    );
  };

  // ══════════════════════════════════════════════════════════════════
  // WEB DESKTOP — RTI NEWS reference-design profile page.
  // ══════════════════════════════════════════════════════════════════
  const renderRtiNewsWebProfile = () => {
    const accent = profileTier.accent;
    const gradient = profileTier.gradient;
    // Yellow Premium artwork needs dark green copy for readable contrast.
    // Ordinary/free profiles keep their original neutral grey copy.
    const primaryProfileText = hasPremiumSubscription ? '#14532D' : '#111827';
    const secondaryProfileText = hasPremiumSubscription ? '#3F6F57' : '#6B7280';
    const joinedRaw = savedProfile.created_at || savedProfile.createdAt || '';
    const joinedLabel = joinedRaw
      ? new Date(joinedRaw).toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' })
      : '';
    const bioText = displayProfile.bio || 'RTI Activist | Transparency Advocate | Fighting for a better and transparent India.';

    if (!isLoggedIn) {
      return (
        <View style={w.page}>
          {renderWebTopHeader(accent, gradient)}
          <View style={w.guestWrap}>
            <View style={w.guestCard}>
              <View style={[w.guestIconWrap, { backgroundColor: `${accent}1A` }]}>
                <Feather name="user" size={30} color={accent} />
              </View>
              <Text style={w.guestTitle}>Login to view your profile</Text>
              <TouchableOpacity
                style={[w.emptyBtn, { backgroundColor: accent }]}
                onPress={() => navigation.navigate('Login')}
                activeOpacity={0.85}
              >
                <Feather name="log-in" size={15} color="#ffffff" />
                <Text style={w.emptyBtnText}>Login / Sign Up</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      );
    }

    // Profile data aane tak adha-bana card nahi — sirf header + loader (layout break / jump nahi hoga)
    if (initializing) {
      return (
        <View style={w.page}>
          {renderWebTopHeader(accent, gradient)}
          <View style={{ flex: 1, minHeight: 360, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator size="large" color={accent} />
          </View>
        </View>
      );
    }

    if (isEditing) {
      return (
        <View style={w.page}>
          {renderWebTopHeader(accent, gradient)}
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ alignItems: 'center', paddingVertical: 24 }}>
            <View style={{ width: '100%', maxWidth: 560 }}>{editProfileForm}</View>
          </ScrollView>
        </View>
      );
    }

    const NAV_ITEMS = [
      { key: 'profile', label: 'My Profile', icon: 'user', active: !showSavedProfile === false && true, onPress: () => setShowSavedProfile(true) },
      { key: 'posts', label: 'My Posts', icon: 'file-text', onPress: () => setShowSavedProfile(false) },
      { key: 'wallet', label: 'Wallet', icon: 'credit-card', onPress: () => navigation.navigate('Wallet', { returnTo: 'Profile' }) },
      { key: 'referral', label: 'Referral Program', icon: 'gift', onPress: () => navigation.navigate('Refer') },
    ];

    return (
      <View style={[w.page, { overflow: 'auto' }]}>
        {renderWebTopHeader(accent, gradient)}
       <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}>
          <View
            style={{ maxWidth: 1240, width: '100%', marginHorizontal: 'auto' }}
            onLayout={(e) => { const nw = Math.round(e.nativeEvent.layout.width); if (nw && Math.abs(nw - contentW) > 1) setContentW(nw); }}
          >
           <View style={[w.tabBarRow, { display: 'none' }]}>
              {NAV_ITEMS.map((item) => (
                <TouchableOpacity
                  key={item.key}
                  style={[w.tabBarItem, item.key === 'profile' && { borderBottomColor: accent, borderBottomWidth: 2 }]}
                  onPress={item.onPress}
                  activeOpacity={0.75}
                >
                  <Feather name={item.icon} size={16} color={item.key === 'profile' ? accent : '#4b5563'} />
                  <Text style={[w.navItemText, item.key === 'profile' && { color: accent, fontWeight: '700' }]}>
                    {item.label}
                  </Text>
                </TouchableOpacity>
              ))}
                           <TouchableOpacity style={w.tabBarItem} onPress={() => navigation.navigate('My Subscriptions')} activeOpacity={0.75}>
                <Feather name="star" size={16} color={accent} />
                <Text style={[w.navItemText, { color: accent, fontWeight: '700' }]}>
                  {realPlanName(savedProfile?.subscription_plan?.plan_name) || 'Premium'}
                </Text>
              </TouchableOpacity>
            </View>

       <View style={[w.body, isWebNarrow && w.bodyNarrow, { maxWidth: '100%', marginHorizontal: 0, paddingTop: 20 }]}>
            <View style={w.mainCol}>
              {/* Profile summary card */}
              <View style={w.card}>
                <View style={[w.profileHeadRow, isWebNarrow && w.profileHeadRowNarrow]}>
                 <View style={w.avatarBox}>
                    <Image
                     source={displayProfile.profile_image ? { uri: displayProfile.profile_image } : AVATAR_IMAGE}
                      style={w.avatarImg}
                    />
                <TouchableOpacity onPress={openEdit} activeOpacity={0.8} style={!canPickPhoto ? { display: 'none' } : null}>
                      <LinearGradient
                        colors={gradient}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={w.cameraBtn}
                      >
                        <Feather name="camera" size={14} color="#ffffff" />
                      </LinearGradient>
                    </TouchableOpacity>
                  </View>

                  <View style={[w.profileInfoCol, isWebNarrow && w.profileInfoColNarrow]}>
                    <View style={[w.nameRow, isWebNarrow && { justifyContent: 'center' }]}>
                      <Text
                        style={[w.nameText, { color: primaryProfileText }, isWebNarrow && { textAlign: 'center' }]}
                        numberOfLines={3}
                      >
                        {displayProfile.name || 'Your Name'}
                      </Text>
                      {displayHasBlueTick ? <VerifiedBadge size={16} /> : null}
                    </View>
                               {displayProfile.state ? (
                      <View style={[w.locationRow, isWebNarrow && { justifyContent: 'center' }]}>
                        <Feather name="map-pin" size={12} color={secondaryProfileText} />
                        <Text style={[w.locationText, { color: secondaryProfileText }]}>{displayProfile.state}, India</Text>
                      </View>
                    ) : null}
                    {displayProfile.bio ? (
                      <Text style={[w.profileBioText, { color: primaryProfileText }, isWebNarrow && { textAlign: 'center' }]}>{displayProfile.bio}</Text>
                    ) : null}
                    {canSeeReferral && referralCode ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: isWebNarrow ? 'center' : 'flex-start', gap: 8, marginTop: 4 }}>
                        <Text style={[w.memberIdText, { color: secondaryProfileText }]}>Referral Code:</Text>
                        <Text style={[w.referralCodeCompact, { color: accent }]}>{referralCode}</Text>
                        <TouchableOpacity onPress={handleCopyReferralCode} activeOpacity={0.7}>
                          <Feather name="copy" size={14} color={accent} />
                        </TouchableOpacity>
                      </View>
                    ) : null}
                    <View style={[w.tierPill, { backgroundColor: `${accent}1F`, borderColor: accent }, isWebNarrow && { alignSelf: 'center' }]}>
                                           <Text style={[w.tierPillText, { color: accent }]}>{profileTierLabel}</Text>
                    </View>
                  </View>

                  <View style={[w.statsBox, isWebNarrow && w.statsBoxNarrow]}>
                    <View style={w.statItem}>
                      <Text style={w.statNum}>{contentCounts.post}</Text>
                      <Text style={w.statLabel}>Posts</Text>
                    </View>
                    <TouchableOpacity style={w.statItem} activeOpacity={0.7} onPress={() => openFollowList('followers')}>
                      <Text style={w.statNum}>{profileStats.followers}</Text>
                      <Text style={w.statLabel}>Followers</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={w.statItem} activeOpacity={0.7} onPress={() => openFollowList('following')}>
                      <Text style={w.statNum}>{profileStats.following}</Text>
                      <Text style={w.statLabel}>Following</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                              <View style={[w.actionsRow, { alignItems: 'center' }, isWebNarrow && { marginTop: 8, paddingTop: 10 }]}>
                  <TouchableOpacity onPress={openEdit} activeOpacity={0.85} style={{ flex: 1 }}>
                    <LinearGradient
                      colors={gradient}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={w.editProfileBtn}
                    >
                      <Text style={[w.editProfileBtnText, isYellowTier && { color: '#111111', fontWeight: '600' }]}>Edit Profile</Text>
                    </LinearGradient>
                  </TouchableOpacity>
                </View>
              </View>

              {/* My Posts card */}
              <View style={w.card}>
                <View style={w.cardHeaderRow}>
                  <Text style={w.cardHeading}>My Posts</Text>
                </View>
                {!postsLoaded && userPosts.length === 0 ? (
                  <View style={[w.emptyBox, { minHeight: 180 }]}>
                    <ActivityIndicator size="small" color={accent} />
                  </View>
                ) : userPosts.length === 0 ? (
                  <View style={w.emptyBox}>
                    <View style={[w.emptyIconWrap, { backgroundColor: `${accent}14` }]}>
                      <Feather name="file-text" size={26} color={accent} />
                    </View>
                    <Text style={w.emptyTitle}>No posts yet</Text>
                    <Text style={w.emptySub}>You have not created any posts yet.</Text>
                    <TouchableOpacity
                      style={[w.emptyBtn, { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: accent }]}
                      onPress={() => navigation.navigate('Add News')}
                      activeOpacity={0.85}
                    >
                      <Text style={[w.emptyBtnText, { color: '#111827' }]}>Create Post</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={{ paddingTop: 4 }}>{renderUserPosts()}</View>
                )}
              </View>

              {/* Documents Section - ID Card & Appointment Letter */}
              {renderDocumentsSection()}
            </View>


          </View>
          </View>
        </ScrollView>
        {followModal}
        {postMenu}
      </View>
    );
  };

  // ✅ Profile ka web header ab baaki modules jaisa hi hai — wahi shared
  // component. Fark sirf itna: yahan background image user ke KHARIDE HUE
  // subscription/tier ki image hoti hai (profileTier.bgImage), isliye Chief
  // wale ko red, Executive ko purple, Premium ko green header dikhta hai.
  const renderWebTopHeader = (accent, gradient) => (
    <ModuleWebHeader
      title="My Profile"
      navigation={navigation}
      onBack={handleGoHome}
      bgImage={profileTier.bgImage}
     avatarUri={displayProfile.profile_image || null}
      avatarBgImage={profileTier.bgImage}
      avatarBgColor={profileTier.accent}
      highContrast={hasPremiumSubscription || isYellowTier}
    />
  );

  if (redirectingToSidebar) return null;

  if (Platform.OS === 'web') {
    return renderRtiNewsWebProfile();
  }

  // ══════════════════════════════════════════════════════════════════
  // MOBILE LAYOUT (iOS / Android) — unchanged
  // ══════════════════════════════════════════════════════════════════

       return (
    <View style={Platform.OS === 'web' ? { flex: 1, backgroundColor: theme.pageBg, minHeight: '100vh', width: '100%' } : { flex: 1, backgroundColor: theme.pageBg }}>
    <View style={[ProfileStyles.root, nativeDark && { backgroundColor: theme.pageBg }, Platform.OS === 'web' && { maxWidth: 800, width: '100%', marginHorizontal: 'auto', minHeight: '100vh' }]}>
      <ScrollView style={ProfileStyles.scrollView} contentContainerStyle={ProfileStyles.scrollContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <ImageBackground
  source={profileTier.bgImage}
  resizeMode="cover"
  style={[ProfileStyles.greenHeader, { backgroundColor: profileTier.gradientDark?.[1] || profileTier.accent }]}
  imageStyle={ProfileStyles.greenHeaderImage}
>

                 <View style={[ProfileStyles.greenHeaderTop, { paddingTop: insets.top + 8 }]}>
            <TouchableOpacity style={ProfileStyles.greenHeaderIcon} onPress={handleGoHome}>
              <Feather name="arrow-left" size={20} color={isYellowTier ? '#111111' : '#FFFFFF'} />
            </TouchableOpacity>

            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              {/* Web header jaisa: Subscription + Settings + Notifications */}
              <TouchableOpacity style={ProfileStyles.greenHeaderIcon} onPress={() => navigation?.navigate?.('Subscription Plans')} accessibilityLabel="Subscription">
                <Feather name="award" size={20} color={isYellowTier ? '#111111' : '#FFFFFF'} />
              </TouchableOpacity>
              <TouchableOpacity style={ProfileStyles.greenHeaderIcon} onPress={handleOpenSettings} accessibilityLabel="Settings">
                <Feather name="settings" size={20} color={isYellowTier ? '#111111' : '#FFFFFF'} />
              </TouchableOpacity>
              <TouchableOpacity style={ProfileStyles.greenHeaderIcon} onPress={handleOpenNotifications} accessibilityLabel="Notifications">
                <Feather name="bell" size={20} color={isYellowTier ? '#111111' : '#FFFFFF'} />
              </TouchableOpacity>
              <TouchableOpacity style={ProfileStyles.greenHeaderIcon} onPress={handleShareProfile}>
                <Feather name="more-vertical" size={20} color={isYellowTier ? '#111111' : '#FFFFFF'} />
              </TouchableOpacity>
            </View>
          </View>
        </ImageBackground>
              <View style={ProfileStyles.profileShell}>
                {isEditing ? (
            editProfileForm
          ) : initializing ? (
            <View style={[ProfileStyles.summaryCard, { alignItems: 'center', justifyContent: 'center', minHeight: 220 }]}>
              <ActivityIndicator size="large" color="#F97316" />
            </View>
          ) : (
            <>
              {isLoggedIn ? (
                // ── Role Based Profile Look — profileTier/getProfileTier same
                // rehta hai (Common/Premium/Verified/Representative/Executive/
                // Chief), sirf UI ab reference design ke according hai ────────
                <View style={[ProfileStyles.summaryCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                  <View style={ProfileStyles.profileCardAvatarWrap}>
                    <View style={ProfileStyles.profileCardAvatarRing}>
                      <Image
                        source={displayProfile.profile_image ? { uri: displayProfile.profile_image } : AVATAR_IMAGE}
                        style={ProfileStyles.profileCardAvatar}
                      />
                     <LinearGradient
  colors={profileTier.gradient}
  start={{ x: 0, y: 0 }}
  end={{ x: 1, y: 1 }}
style={[ProfileStyles.avatarCameraBadge, !canPickPhoto && { display: 'none' }]}
>
  <TouchableOpacity
    style={ProfileStyles.avatarCameraBadgeInner}
    onPress={openEdit}
    activeOpacity={0.8}
  >
    <Feather name="camera" size={12} color="#FFFFFF" />
  </TouchableOpacity>
</LinearGradient>
                    </View>

                    <View style={ProfileStyles.roleShieldBadge}>
                      <MaterialCommunityIcons name="shield" size={40} color={profileTier.accent} />
                      <MaterialCommunityIcons name="crown" size={17} color="#FFD700" style={ProfileStyles.roleShieldCrown} />
                    </View>
                  </View>

                  <View style={ProfileStyles.profileCardBody}>
                    <View style={[ProfileStyles.profileCardNameRow, { flexWrap: 'nowrap', paddingHorizontal: 16 }]}>
                      <Text
                        style={[ProfileStyles.profileCardName, nativeDark && { color: theme.text }, { flexShrink: 1, textAlign: 'center' }]}
                        numberOfLines={2}
                        adjustsFontSizeToFit
                        minimumFontScale={0.5}
                      >
                        {displayProfile.name || 'Your Name'}
                      </Text>
                      {displayHasBlueTick ? <VerifiedBadge size={20} /> : null}
                    </View>

                    {/* <Text style={ProfileStyles.profileCardUsername}>
                      @{displayProfile.username || 'ankityadav123'}
                    </Text> */}


                                       {displayProfile.state ? (
                      <View style={ProfileStyles.profileCardLocation}>
                        <MaterialIcons name="location-on" size={11} color={nativeDark ? theme.textMuted : '#555555'} />
                        <Text style={[ProfileStyles.profileCardLocationText, nativeDark && { color: theme.textSecondary }]}>
                          {displayProfile.state}, India
                        </Text>
                      </View>
                    ) : null}

                    {displayProfile.bio ? (
                      <Text style={[ProfileStyles.profileCardBioText, nativeDark && { color: theme.textSecondary }]}>{displayProfile.bio}</Text>
                    ) : null}
                  </View>

                  <View style={ProfileStyles.profileStatsExact}>
                    <View style={ProfileStyles.profileStatExact}>
                      <Text style={[ProfileStyles.profileStatNumberExact, nativeDark && { color: theme.text }]}>{contentCounts.post}</Text>
                      <Text style={[ProfileStyles.profileStatLabelExact, nativeDark && { color: theme.textSecondary }]}>Posts</Text>
                    </View>

                    <TouchableOpacity style={ProfileStyles.profileStatExact} onPress={() => openFollowList('followers')}>
                      <Text style={[ProfileStyles.profileStatNumberExact, nativeDark && { color: theme.text }]}>{profileStats.followers}</Text>
                      <Text style={[ProfileStyles.profileStatLabelExact, nativeDark && { color: theme.textSecondary }]}>Followers</Text>
                    </TouchableOpacity>

                    <TouchableOpacity style={ProfileStyles.profileStatExact} onPress={() => openFollowList('following')}>
                      <Text style={[ProfileStyles.profileStatNumberExact, nativeDark && { color: theme.text }]}>{profileStats.following}</Text>
                      <Text style={[ProfileStyles.profileStatLabelExact, nativeDark && { color: theme.textSecondary }]}>Following</Text>
                    </TouchableOpacity>
                  </View>

                   <LinearGradient
  colors={profileTier.gradient}
  start={{ x: 0, y: 0 }}
  end={{ x: 1, y: 1 }}
  style={ProfileStyles.premiumPillExact}
>
  <Text style={ProfileStyles.premiumPillTextExact}>
    {profileTierLabel}
  </Text>
</LinearGradient>
                  <View style={ProfileStyles.profileActionsExact}>
                   <TouchableOpacity style={ProfileStyles.editProfileExact} onPress={openEdit} activeOpacity={0.85}>
   <LinearGradient
    colors={profileTier.gradientDark}
    start={{ x: 0, y: 0 }}
    end={{ x: 1, y: 1 }}
    style={ProfileStyles.editProfileGradient}
  >
    <Text style={ProfileStyles.editProfileExactText}>Edit Profile</Text>
  </LinearGradient>
</TouchableOpacity>

                  </View>
                </View>
              ) : (
                <View style={[ProfileStyles.summaryCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                  <View style={ProfileStyles.summaryTopRow}>
                    <View style={ProfileStyles.avatarRing}>
                      <Image source={require('../assets/images/avatar.png')} style={ProfileStyles.avatar} />
                      <View style={ProfileStyles.onlineDot} />
                    </View>
                    <View style={ProfileStyles.summaryContent}>
                      <View style={ProfileStyles.headerNameRow}>
                        <View style={ProfileStyles.profileNameRow}>
                          <Text style={ProfileStyles.profileName}>RTI News Member</Text>
                        </View>
                      </View>
                      <View style={ProfileStyles.statsRow}>
                        <View style={ProfileStyles.statItem}>
                          <Text style={ProfileStyles.statValue}>{contentCounts.post}</Text>
                          <Text style={ProfileStyles.statLabel}>posts</Text>
                        </View>
                        <View style={ProfileStyles.statItem}>
                          <Text style={ProfileStyles.statValue}>0</Text>
                          <Text style={ProfileStyles.statLabel}>followers</Text>
                        </View>
                        <View style={ProfileStyles.statItem}>
                          <Text style={ProfileStyles.statValue}>0</Text>
                          <Text style={ProfileStyles.statLabel}>following</Text>
                        </View>
                      </View>
                      <View style={ProfileStyles.summaryRankRow}>
                        <Text style={ProfileStyles.summaryRankEmoji}>👤</Text>
                        <Text style={[ProfileStyles.summaryRankText, { color: '#AAAAAA' }]}>Guest</Text>
                      </View>
                    </View>
                  </View>
                </View>
              )}
              {!isLoggedIn ? (
                <View style={[ProfileStyles.loginPromptWrap, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                  <View style={ProfileStyles.loginPromptIconWrap}>
                    <Feather name="user" size={32} color="#F97316" />
                  </View>
                  <Text style={[ProfileStyles.loginPromptHeading, nativeDark && { color: theme.text }]}>Login</Text>
                  <Text style={ProfileStyles.loginPromptText}></Text>
                  <TouchableOpacity style={ProfileStyles.loginPromptBtn} onPress={() => navigation.navigate('Login')} activeOpacity={0.85}>
                    <Feather name="log-in" size={16} color="#ffffff" />
                    <Text style={ProfileStyles.loginPromptBtnText}>Login / Sign Up</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                            <View style={[ProfileStyles.profileMenuExact, nativeDark && { backgroundColor: theme.card }]}>
                  <TouchableOpacity style={ProfileStyles.profileMenuItemExact} onPress={() => { setActiveMenu('posts'); setShowSavedProfile(false); }} activeOpacity={0.75}>
                    <Feather name="file-text" size={20} color={activeMenu === 'posts' ? menuActiveColor : (nativeDark ? theme.textSecondary : '#263238')} />
                    <Text style={[ProfileStyles.profileMenuTextExact, nativeDark && { color: theme.textSecondary }, activeMenu === 'posts' && { color: menuActiveColor, fontWeight: '700' }]}>My Posts</Text>
                  </TouchableOpacity>

                  <TouchableOpacity style={ProfileStyles.profileMenuItemExact} onPress={() => { setActiveMenu('wallet'); navigation.navigate('Wallet', { returnTo: 'Profile' }); }} activeOpacity={0.75}>
                    <Feather name="credit-card" size={20} color={activeMenu === 'wallet' ? menuActiveColor : (nativeDark ? theme.textSecondary : '#263238')} />
                    <Text style={[ProfileStyles.profileMenuTextExact, nativeDark && { color: theme.textSecondary }, activeMenu === 'wallet' && { color: menuActiveColor, fontWeight: '700' }]}>Wallet</Text>
                  </TouchableOpacity>

                  {canSeeReferral ? (
                    <View style={ProfileStyles.profileMenuItemExact}>
                      <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0, paddingVertical: 10 }} onPress={() => { setActiveMenu('referral'); navigation.navigate('Refer'); }} activeOpacity={0.75}>
                        <Feather name="gift" size={20} color={activeMenu === 'referral' ? menuActiveColor : (nativeDark ? theme.textSecondary : '#263238')} />
                        <Text style={[ProfileStyles.profileMenuTextExact, { flexShrink: 1 }, nativeDark && { color: theme.textSecondary }, activeMenu === 'referral' && { color: menuActiveColor, fontWeight: '700' }]}>Referral Program</Text>
                      </TouchableOpacity>
                      {referralCode ? (
                        <TouchableOpacity onPress={handleCopyReferralCode} accessibilityRole="button" accessibilityLabel={`Copy referral code ${referralCode}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, padding: 8 }}>
                          <Text style={{ color: menuActiveColor, fontWeight: '700' }}>{referralCode}</Text>
                          <Feather name="copy" size={15} color={menuActiveColor} />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  ) : null}

                                      <TouchableOpacity style={ProfileStyles.profileMenuItemExact} onPress={() => navigation.navigate('My Subscriptions')} activeOpacity={0.75}>
                    <Feather name="star" size={20} color={profileTier.accent} />
                    <Text style={[ProfileStyles.profileMenuTextExact, ProfileStyles.profileMenuPremiumTextExact, nativeDark && { color: theme.textSecondary }, { color: profileTier.accent }]}>
                      {realPlanName(savedProfile?.subscription_plan?.plan_name) || 'Premium Features'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {isLoggedIn ? (
                <>
                  {showSavedProfile ? (
                    <>
                      <TouchableOpacity
                        onPress={() => { setShowSavedProfile(false); setActiveMenu('profile'); }}
                        style={[ProfileStyles.documentBackButton, { borderColor: profileTier.accent, backgroundColor: `${profileTier.accent}12` }]}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel="Close id and appoiment letter"
                      >
                        <Feather name="arrow-left" size={18} color={profileTier.accent} />
                        <Text style={[ProfileStyles.documentBackText, { color: profileTier.accent }]}>Close id and appoiment letter</Text>
                      </TouchableOpacity>
                      {renderProfileUpdateRequest()}
                      {hasDocumentSubscription ? <SavedProfileCard
                        profile={savedProfile}
                        profileTier={profileTier}
                        onEdit={openEdit}
                        onOpenIdCard={() => openDocumentPreview('id-card')}
                        onOpenAppointmentLetter={() => openDocumentPreview('appointment-letter')}
                        onDownloadIdCard={() => handleDownloadDocument('id-card')}
                        onDownloadAppointmentLetter={() => handleDownloadDocument('appointment-letter')}
                      /> : null}
                    </>
                  ) : (
                    <View style={{ paddingHorizontal: 8 }}>
                      {hasDocumentSubscription ? (
                        <TouchableOpacity
                          onPress={() => { setShowSavedProfile(true); setActiveMenu('documents'); }}
                          style={[ProfileStyles.documentAccessBlock, { marginBottom: 10, borderColor: profileTier.accent, backgroundColor: `${profileTier.accent}12` }]}
                          accessibilityRole="button"
                          accessibilityLabel="Check ID and appointment letter"
                          activeOpacity={0.8}
                        >
                          <View style={[ProfileStyles.documentAccessIcon, { backgroundColor: profileTier.accent }]}>
                            <Feather name="credit-card" size={19} color="#FFFFFF" />
                          </View>
                          <Text style={[ProfileStyles.documentAccessText, { color: profileTier.accent }]}>Check Id &amp; apointment</Text>
                          <Feather name="chevron-right" size={20} color={profileTier.accent} />
                        </TouchableOpacity>
                      ) : null}
                      {renderUserPosts()}
                    </View>
                  )}
                </>
              ) : null}
            </>
          )}
        </View>
      </ScrollView>

      {followModal}
      {documentPreviewModal}
      {postMenu}

           {Platform.OS !== 'web' ? (
        <View style={[ProfileStyles.bottomShell, nativeDark && { backgroundColor: theme.card, borderTopColor: theme.card, borderTopWidth: 0 }]}>
          <AppNavbar navigation={navigation} activeScreen="Profile" hideTopHeader={true} />
        </View>
      ) : null}
    </View>
    </View>
  );
}
