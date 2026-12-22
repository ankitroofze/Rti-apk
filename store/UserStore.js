import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

const SQLite = Platform.OS === 'web' ? null : require('expo-sqlite');
import {
  DEMO_PLAYBACK_URL,
  DEMO_STREAM_TITLE,
  YOUTUBE_RTMPS_URL,
  YOUTUBE_STREAM_KEY_PLACEHOLDER,
} from '../constants/liveStreamingConfig';
import { AuthAPI } from '../auth/ClientAPI/AuthApi';
import { resetAdsVisibility, refreshAdsVisibility } from '../utils/adsVisibility';
import { unregisterDeviceToken } from '../utils/Pushnotifications';
import { getAwardeeFontSize, generateMemberId } from '../utils/profileHelpers';
import { getScoreText } from '../utils/quizResultLogic';
import { makePasswordVerifier, verifyPasswordVerifier } from '../utils/localCredential';
import { getPostKind } from '../components/profileContent';
import { normalizeFrameTemplateId } from '../constants/frameTemplates';
import { getEngagement, publishEngagement, reconcileServerCounts, resetEngagement } from '../utils/newsEngagementStore';
import { clearIdCardVerification } from '../utils/idCardService';
import { clearReferralInfo } from '../utils/Referralservice';
import {
  ensureCommentPersistenceLoaded,
  recordEditedComment,
  clearEditedComment,
  applyEditedCommentsToTree,
  recordReplyParent,
  getReplyParent,
  removeReplyParent,
  buildNestedReplies,
  countCommentTree,
} from '../utils/commentPersistence';

const MEDIA_ORIGIN = process.env.EXPO_PUBLIC_API_ORIGIN || 'https://uatapi.bhartiyamahitiadhikar.com';
function resolveMediaUrl(path) {
  const value = String(path || '').trim();
  if (!value) return '';
  if (/^(https?:|blob:|data:|file:|content:|ph:|asset:)/i.test(value)) return value;
  const clean = value.replace(/^\/+/, '');
  if (clean.startsWith('storage/')) {
    return `${MEDIA_ORIGIN}/${clean}`;
  }
  return `${MEDIA_ORIGIN}/storage/${clean}`;
}

const USERS_KEY = 'users';
// 🔒 OTP_KEY / PENDING_REG_KEY ab sirf PURANE (legacy) AsyncStorage keys hain — inme kuch bhi likha nahi jata,
// bas app start par purana raw password/OTP data delete karne ke liye use hote hain (purgeLegacySensitiveStorage).
const OTP_KEY = 'mock_reset_otps';
const CURRENT_USER_KEY = 'current_user_email';
const STATE_SEATS_KEY = 'state_seat_allocations_v1';
const PENDING_REG_KEY = 'pending_registration_v1';
// 🔒 Pending registration (password + OTP) SIRF memory me rehti hai, expiry ke saath. Disk/AsyncStorage/localStorage me kabhi nahi.
const PENDING_REG_TTL_MS = 30 * 60 * 1000;      // register -> OTP -> location steps ke liye
const PENDING_REG_DONE_TTL_MS = 10 * 60 * 1000; // server par account ban chuka, sirf local save baaki
let _pendingRegistrationMemory = null;
let _pendingRegistrationTimer = null;
// 🔒 Reset-password OTP bhi sirf memory me (expiry ke saath)
const _resetOtpMemory = new Map();
let _legacyPurgeStarted = false;

const wipePendingRegistrationMemory = () => {
  _pendingRegistrationMemory = null;
  if (_pendingRegistrationTimer) { clearTimeout(_pendingRegistrationTimer); _pendingRegistrationTimer = null; }
};

const holdPendingRegistration = (payload, ttlMs) => {
  if (_pendingRegistrationTimer) { clearTimeout(_pendingRegistrationTimer); _pendingRegistrationTimer = null; }
  _pendingRegistrationMemory = { ...payload, expires_at: Date.now() + ttlMs };
  // Expiry par password/OTP memory se bhi hata do
  _pendingRegistrationTimer = setTimeout(wipePendingRegistrationMemory, ttlMs);
};

// Purane versions raw password/OTP AsyncStorage me likhte the — ek baar saaf kar do (best-effort)
const purgeLegacySensitiveStorage = () => {
  if (_legacyPurgeStarted) return;
  _legacyPurgeStarted = true;
  AsyncStorage.multiRemove([PENDING_REG_KEY, OTP_KEY]).catch(() => { });
};
const NEWS_ACTION_LOG_KEY = 'news_feed_action_log_v1';
const AD_LEAD_SUBMISSIONS_KEY = 'ad_lead_submissions_v1'; // 👈 NEW
const ENGAGEMENT_DB_NAME = 'rti_news_engagement_v1.db';
const ENGAGEMENT_FALLBACK_KEY = 'news_engagement_fallback_v1';

let engagementDbPromise = null;
let engagementDbInitialized = false;

const safeJsonParse = (value, fallback) => {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
};



const readEngagementFallback = async () => {
  const raw = await AsyncStorage.getItem(ENGAGEMENT_FALLBACK_KEY);
  const state = safeJsonParse(raw, {
    likesByPost: {},            // postId -> { [email]: true }
    sharesByPost: {},           // postId -> number
    viewsByPost: {},            // postId -> number
    commentsByPost: {},         // postId -> comment[]
    commentLikesById: {},       // commentId -> { [email]: true }
    bookmarksByPost: {},        // postId -> { [email]: true }
  });

  if (!state || typeof state !== 'object') {
    return {
      likesByPost: {},
      sharesByPost: {},
      viewsByPost: {},
      commentsByPost: {},
      commentLikesById: {},
      bookmarksByPost: {},
    };
  }

  state.likesByPost = state.likesByPost && typeof state.likesByPost === 'object' ? state.likesByPost : {};
  state.sharesByPost = state.sharesByPost && typeof state.sharesByPost === 'object' ? state.sharesByPost : {};
  state.viewsByPost = state.viewsByPost && typeof state.viewsByPost === 'object' ? state.viewsByPost : {};
  state.commentsByPost = state.commentsByPost && typeof state.commentsByPost === 'object' ? state.commentsByPost : {};
  state.commentLikesById = state.commentLikesById && typeof state.commentLikesById === 'object' ? state.commentLikesById : {};
  state.bookmarksByPost = state.bookmarksByPost && typeof state.bookmarksByPost === 'object' ? state.bookmarksByPost : {};
  return state;
};

const writeEngagementFallback = async (state) => {
  await AsyncStorage.setItem(ENGAGEMENT_FALLBACK_KEY, JSON.stringify(state || {}));
};

// ✅ NEW: bina-login (guest) like ke liye local storage — login ke baad backend/local user account me migrate hoga
const GUEST_LIKES_KEY = 'guest_pending_likes_v1';

const readGuestLikes = async () => {
  const raw = await AsyncStorage.getItem(GUEST_LIKES_KEY);
  return safeJsonParse(raw, {});
};

const writeGuestLikes = async (state) => {
  await AsyncStorage.setItem(GUEST_LIKES_KEY, JSON.stringify(state || {}));
};

const getEngagementDb = async () => {
  if (Platform.OS === 'web') return null;
  if (!engagementDbPromise) {
    engagementDbPromise = SQLite.openDatabaseAsync(ENGAGEMENT_DB_NAME);
  }
  const db = await engagementDbPromise;
  if (!engagementDbInitialized) {
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS post_likes (
        post_id TEXT NOT NULL,
        user_email TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (post_id, user_email)
      );

      CREATE TABLE IF NOT EXISTS post_shares (
        post_id TEXT PRIMARY KEY NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS post_views (
        post_id TEXT PRIMARY KEY NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS post_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        post_id TEXT NOT NULL,
        user_email TEXT,
        author TEXT,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        edited_at TEXT,
        parent_comment_id INTEGER,
        deleted INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS comment_likes (
        comment_id INTEGER NOT NULL,
        user_email TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (comment_id, user_email),
        FOREIGN KEY (comment_id) REFERENCES post_comments(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS post_bookmarks (
        post_id TEXT NOT NULL,
        user_email TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (post_id, user_email)
      );

      CREATE INDEX IF NOT EXISTS idx_post_likes_post ON post_likes(post_id);
      CREATE INDEX IF NOT EXISTS idx_post_comments_post ON post_comments(post_id);
      CREATE INDEX IF NOT EXISTS idx_comment_likes_comment ON comment_likes(comment_id);
      CREATE INDEX IF NOT EXISTS idx_post_bookmarks_user ON post_bookmarks(user_email);
    `);

    // Lightweight migration for older db files.
    try { await db.execAsync('ALTER TABLE post_comments ADD COLUMN parent_comment_id INTEGER'); } catch { }
    try { await db.execAsync('CREATE INDEX IF NOT EXISTS idx_post_comments_parent ON post_comments(parent_comment_id)'); } catch { }
    engagementDbInitialized = true;
  }
  return db;
};



const upsertCounter = async (db, table, postId) => {
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO ${table} (post_id, count, updated_at)
     VALUES (?, 1, ?)
     ON CONFLICT(post_id) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at`,
    postId,
    now
  );
};

const getEngagementForPostsSqlite = async (postIds = [], currentEmail = '', focusPostId = null) => {
  const db = await getEngagementDb();
  if (!db || !Array.isArray(postIds) || postIds.length === 0) {
    return { statsByPost: {}, commentsByPost: {} };
  }

  const ids = postIds.filter(Boolean).map((v) => String(v));
  if (ids.length === 0) return { statsByPost: {}, commentsByPost: {} };
  const placeholders = ids.map(() => '?').join(',');

  const likesRows = await db.getAllAsync(
    `SELECT post_id, COUNT(*) AS count
     FROM post_likes
     WHERE post_id IN (${placeholders})
     GROUP BY post_id`,
    ids
  );

  const commentsRows = await db.getAllAsync(
    `SELECT post_id, COUNT(*) AS count
     FROM post_comments
     WHERE deleted = 0 AND post_id IN (${placeholders})
     GROUP BY post_id`,
    ids
  );

  const sharesRows = await db.getAllAsync(
    `SELECT post_id, count
     FROM post_shares
     WHERE post_id IN (${placeholders})`,
    ids
  );

  const viewsRows = await db.getAllAsync(
    `SELECT post_id, count
     FROM post_views
     WHERE post_id IN (${placeholders})`,
    ids
  );

  const bookmarkedRows = currentEmail
    ? await db.getAllAsync(
      `SELECT post_id FROM post_bookmarks WHERE user_email = ? AND post_id IN (${placeholders})`,
      [currentEmail, ...ids]
    )
    : [];

  const likedRows = currentEmail
    ? await db.getAllAsync(
      `SELECT post_id FROM post_likes WHERE user_email = ? AND post_id IN (${placeholders})`,
      [currentEmail, ...ids]
    )
    : [];

  const likedSet = new Set((likedRows || []).map((r) => String(r.post_id)));
  const bookmarkedSet = new Set((bookmarkedRows || []).map((r) => String(r.post_id)));
  const likeMap = new Map((likesRows || []).map((r) => [String(r.post_id), Number(r.count || 0)]));
  const commentCountMap = new Map((commentsRows || []).map((r) => [String(r.post_id), Number(r.count || 0)]));
  const shareMap = new Map((sharesRows || []).map((r) => [String(r.post_id), Number(r.count || 0)]));
  const viewMap = new Map((viewsRows || []).map((r) => [String(r.post_id), Number(r.count || 0)]));

  const statsByPost = {};
  ids.forEach((id) => {
    statsByPost[id] = {
      likes: likeMap.get(id) || 0,
      comments: commentCountMap.get(id) || 0,
      shares: shareMap.get(id) || 0,
      views: viewMap.get(id) || 0,
      likedByCurrentUser: likedSet.has(id),
      bookmarkedByCurrentUser: bookmarkedSet.has(id),
    };
  });

  const commentsByPost = {};
  if (focusPostId) {
    const pid = String(focusPostId);
    const comments = await db.getAllAsync(
      `SELECT id, post_id, user_email, author, text, created_at, edited_at, parent_comment_id
       FROM post_comments
       WHERE post_id = ? AND deleted = 0
       ORDER BY created_at DESC
       LIMIT 300`,
      pid
    );

    const commentIds = (comments || []).map((c) => Number(c.id)).filter((n) => Number.isFinite(n));
    const likedCommentSet = new Set();
    const likesCountMap = new Map();

    if (commentIds.length) {
      const cph = commentIds.map(() => '?').join(',');
      const likeCounts = await db.getAllAsync(
        `SELECT comment_id, COUNT(*) AS count
         FROM comment_likes
         WHERE comment_id IN (${cph})
         GROUP BY comment_id`,
        commentIds
      );
      (likeCounts || []).forEach((r) => likesCountMap.set(Number(r.comment_id), Number(r.count || 0)));

      if (currentEmail) {
        const likedComments = await db.getAllAsync(
          `SELECT comment_id FROM comment_likes WHERE user_email = ? AND comment_id IN (${cph})`,
          [currentEmail, ...commentIds]
        );
        (likedComments || []).forEach((r) => likedCommentSet.add(Number(r.comment_id)));
      }
    }

    const normalized = (comments || []).map((c) => {
      const commentId = Number(c.id);
      const created = c.created_at ? new Date(c.created_at) : null;
      return {
        id: `cmt-${commentId}`,
        text: String(c.text || '').trim(),
        author: String(c.author || 'User'),
        author_email: String(c.user_email || ''),
        date: created ? created.toLocaleDateString('en-IN') : new Date().toLocaleDateString('en-IN'),
        edited_at: c.edited_at || null,
        likes: likesCountMap.get(commentId) || 0,
        liked_by: likedCommentSet.has(commentId) && currentEmail ? [currentEmail] : [],
        parent_comment_id: Number.isFinite(Number(c.parent_comment_id)) ? Number(c.parent_comment_id) : null,
      };
    });

    const byId = new Map(normalized.map((c) => [c.id, c]));
    const topLevel = [];
    normalized.forEach((c) => {
      const parentId = c.parent_comment_id;
      if (!parentId) { topLevel.push({ ...c, replies: [] }); return; }
      const parentKey = `cmt-${parentId}`;
      const parent = byId.get(parentKey);
      if (!parent) { topLevel.push({ ...c, replies: [] }); return; }
    });

    // Attach replies (second pass) using a map of top-level items.
    const topMap = new Map(topLevel.map((c) => [c.id, c]));
    normalized.forEach((c) => {
      const parentId = c.parent_comment_id;
      if (!parentId) return;
      const parentKey = `cmt-${parentId}`;
      const parent = topMap.get(parentKey);
      if (!parent) return;
      parent.replies = Array.isArray(parent.replies) ? parent.replies : [];
      parent.replies.push({ ...c });
    });

    // Keep newest-first for top-level and replies.
    topLevel.sort((a, b) => String(b.id).localeCompare(String(a.id)));
    topLevel.forEach((c) => {
      if (Array.isArray(c.replies)) c.replies.sort((a, b) => String(b.id).localeCompare(String(a.id)));
    });

    commentsByPost[pid] = topLevel;
  }

  return { statsByPost, commentsByPost };
};

const getEngagementForPostsFallback = async (postIds = [], currentEmail = '', focusPostId = null) => {
  const state = await readEngagementFallback();
  const ids = (postIds || []).filter(Boolean).map((v) => String(v));

  const statsByPost = {};
  ids.forEach((id) => {
    const likesMap = state.likesByPost?.[id] || {};
    const likedByCurrentUser = Boolean(currentEmail && likesMap[currentEmail]);
    const bookmarksMap = state.bookmarksByPost?.[id] || {};
    const bookmarkedByCurrentUser = Boolean(currentEmail && bookmarksMap[currentEmail]);
    statsByPost[id] = {
      likes: Object.keys(likesMap).length,
      comments: Array.isArray(state.commentsByPost?.[id]) ? state.commentsByPost[id].length : 0,
      shares: Number(state.sharesByPost?.[id] || 0),
      views: Number(state.viewsByPost?.[id] || 0),
      likedByCurrentUser,
      bookmarkedByCurrentUser,
    };
  });

  const commentsByPost = {};
  if (focusPostId) {
    const pid = String(focusPostId);
    const list = Array.isArray(state.commentsByPost?.[pid]) ? state.commentsByPost[pid] : [];
    const normalized = list.map((c) => ({
      ...c,
      liked_by: Array.isArray(c.liked_by) ? c.liked_by : [],
      parent_comment_id: c.parent_comment_id || null,
    }));

    const byId = new Map(normalized.map((c) => [String(c.id), c]));
    const topLevel = [];
    normalized.forEach((c) => {
      const parent = c.parent_comment_id ? String(c.parent_comment_id) : '';
      if (!parent) { topLevel.push({ ...c, replies: [] }); return; }
      const parentComment = byId.get(parent);
      if (!parentComment) topLevel.push({ ...c, replies: [] });
    });

    const topMap = new Map(topLevel.map((c) => [String(c.id), c]));
    normalized.forEach((c) => {
      const parent = c.parent_comment_id ? String(c.parent_comment_id) : '';
      if (!parent) return;
      const parentComment = topMap.get(parent);
      if (!parentComment) return;
      parentComment.replies = Array.isArray(parentComment.replies) ? parentComment.replies : [];
      parentComment.replies.push({ ...c });
    });

    commentsByPost[pid] = topLevel;
  }

  return { statsByPost, commentsByPost };
};
const STATE_SEAT_ROLES = [
  // National Level
  { id: 'chief_editor_published', name: 'Chief Editor / Publisher', level: 'national' },
  { id: 'executive_editor', name: 'Executive Editor', level: 'national' },
  { id: 'deputy_editor_national', name: 'Deputy Editor (National)', level: 'national' },
  { id: 'public_relations_officer', name: 'Public Relations Officer (PRO)', level: 'national' },
  { id: 'national_bureau_chief', name: 'National Bureau Chief', level: 'national' },
  // State Level
  { id: 'state_chief_editor', name: 'State Chief Editor', level: 'state' },
  { id: 'state_bureau_chief', name: 'State Bureau Chief', level: 'state' },
  { id: 'state_coordinator', name: 'State Coordinator', level: 'state' },
  { id: 'senior_state_correspondent', name: 'Senior State Correspondent', level: 'state' },
  { id: 'special_state_reporter', name: 'Special State Reporter', level: 'state' },
  // District Level
  { id: 'district_head', name: 'District Head', level: 'district' },
  { id: 'district_bureau_chief', name: 'District Bureau Chief', level: 'district' },
  { id: 'district_correspondent', name: 'District Correspondent', level: 'district' },
  { id: 'senior_district_reporter', name: 'Senior District Reporter', level: 'district' },
  { id: 'district_coordinator', name: 'District Coordinator', level: 'district' },
  // Taluka Level
  { id: 'taluka_head', name: 'Taluka Head', level: 'taluka' },
  { id: 'taluka_correspondent', name: 'Taluka Correspondent', level: 'taluka' },
  { id: 'sub_reporter', name: 'Sub-Reporter', level: 'taluka' },
  { id: 'taluka_representative', name: 'Taluka Representative', level: 'taluka' },
  { id: 'regional_reporter', name: 'Regional Reporter', level: 'taluka' },
  // Village Level
  { id: 'village_correspondent', name: 'Village Correspondent', level: 'village' },
  { id: 'village_representative', name: 'Village Representative', level: 'village' },
  { id: 'village_reporter', name: 'Village Reporter', level: 'village' },
  { id: 'public_communication_associate', name: 'Public Communication Associate', level: 'village' },
  { id: 'rural_reporter', name: 'Rural Reporter', level: 'village' },
];

// ✅ NEW: backend jo numeric role_id (1-6) plan ke saath bhejta hai, wo isi se
// STATE_SEAT_ROLES ke seat se match hota hai — purchase karte hi seat auto-assign hogi
const PLAN_ROLE_ID_TO_SEAT_ID = {
  '1': 'chief_editor_published',
  '2': 'executive_editor',
  '3': 'deputy_editor_national',
  '4': 'public_relations_officer',
  '5': 'national_bureau_chief',
  '6': 'state_chief_editor',
  '7': 'state_bureau_chief',
  '8': 'state_coordinator',
  '9': 'senior_state_correspondent',
  '10': 'special_state_reporter',
  '11': 'district_head',
  '12': 'district_bureau_chief',
  '13': 'district_correspondent',
  '14': 'senior_district_reporter',
  '15': 'district_coordinator',
  '16': 'taluka_head',
  '17': 'taluka_correspondent',
  '18': 'sub_reporter',
  '19': 'taluka_representative',
  '20': 'regional_reporter',
  '21': 'village_correspondent',
  '22': 'village_representative',
  '23': 'village_reporter',
  '24': 'public_communication_associate',
  '25': 'rural_reporter',
};
// eslint-disable-next-line import/namespace
const certificateDirectory = FileSystem['documentDirectory'];
const CERTIFICATE_DIR = certificateDirectory
  ? `${certificateDirectory}certificates/`
  : null;

const getRoleFromPlanId = (planId = '') => {
  const id = String(planId).toLowerCase();
  if (id === 'plan-premium') return 'premium';
  if (id === 'plan-pro') return 'pro';
  if (id === 'plan-basic') return 'basic';
  return 'free';
};

const ROLE_LABELS = {
  free: 'Free Member',
  basic: 'Basic Member',
  pro: 'Pro Member',
  premium: 'Premium Member',
};

const getRoleLabel = (role = 'free') => ROLE_LABELS[role] || 'Free Member';

// 5-level referral commission config — final % rate aap/business team decide kare
const COMMISSION_LEVELS = [
  { level: 1, rate: 0.10 },
  { level: 2, rate: 0.05 },
  { level: 3, rate: 0.03 },
  { level: 4, rate: 0.02 },
  { level: 5, rate: 0.01 },
];

// Sirf Verified Blue Tick / Approved Representative hi commission earn kar sakta hai
const isCommissionEligible = (user) => Boolean(hasBlueTick(user) || user.is_approved_representative);

const RANK_TIERS = [
  { rank: 'Director', min: 500, bonus: 10000 },
  { rank: 'Manager', min: 100, bonus: 2000 },
  { rank: 'Leader', min: 25, bonus: 500 },
  { rank: 'Promoter', min: 5, bonus: 100 },
  { rank: 'Starter', min: 1, bonus: 0 },
  { rank: 'Member', min: 0, bonus: 0 },
];

const calculateRank = (referralCount = 0) => {
  const tier = RANK_TIERS.find((t) => referralCount >= t.min);
  return tier ? tier.rank : 'Member';
};

const getReferralTier = (referralCount = 0) => (
  RANK_TIERS.find((t) => Number(referralCount || 0) >= t.min) || RANK_TIERS[RANK_TIERS.length - 1]
);

const getNextReferralTier = (referralCount = 0) => {
  const current = Number(referralCount || 0);
  const ascending = [...RANK_TIERS].reverse();
  return ascending.find((tier) => tier.min > current) || null;
};

const normalizeIndianMobileNumber = (value = '') => {
  const digits = String(value || '').replace(/\D+/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.slice(0, 10);
};

const isValidIndianMobileNumber = (value = '') => /^[6-9]\d{9}$/.test(normalizeIndianMobileNumber(value));

const generateReferralCode = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'RTI-';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
};

const generateUniqueReferralCode = (existingUsers = []) => {
  const usedCodes = new Set(existingUsers.map((u) => u.my_referral_code).filter(Boolean));
  let code;
  let attempts = 0;
  do {
    code = generateReferralCode();
    attempts++;
  } while (usedCodes.has(code) && attempts < 100);
  return code;
};

const defaultWalletTransactions = [
  {
    id: 'txn-welcome-credit',
    amount: 500,
    type: 'credit',
    source: 'bonus',
    date: '2026-03-24',
  },
];

// const defaultSubscriptionPlans = [
//   {
//     plan_id:   'plan-basic',
//     plan_name: 'Basic Access',
//     price:     199,
//     duration:  '30 Days',
//     features:  ['News Feed', 'e-Paper', 'Notifications'],
//     role:      'basic',
//   },
//   {
//     plan_id:   'plan-pro',
//     plan_name: 'Pro Access',
//     price:     499,
//     duration:  '90 Days',
//     features:  ['News Feed', 'e-Paper', 'Live Streaming', 'Wallet', 'Certification'],
//     role:      'pro',
//   },
//   {
//     plan_id:   'plan-premium',
//     plan_name: 'Premium Access',
//     price:     899,
//     duration:  '180 Days',
//     features:  ['All Features', 'Priority Support', 'Certificate Download', 'Referral Bonus'],
//     role:      'premium',
//   },
// ];


const PENDING_ROLE_PAYMENT_KEY = 'pending_role_payment_v1';
let cachedBackendPlans = [];
let roleLookupPlans = []; // bina user-filter wali poori plans list (active plan ka naam/price/roles dhoondhne ke liye)

// ✅ FIX: role ab plan ke NAME se decide hoga (numeric id se nahi), kyunki backend id har baar alag ho sakti hai
const getRoleFromPlanName = (planName = '') => {
  const name = String(planName).toLowerCase();
  if (name.includes('premium')) return 'premium';
  if (name.includes('pro')) return 'pro';
  if (name.includes('basic')) return 'basic';
  return 'free';
};


// ✅ NEW: plan ka location level — 'state' | 'district' | 'taluka' | 'village' | '' (level nahi)
const LOCATION_LEVELS = ['state', 'district', 'taluka', 'village'];
const normalizeLocationLevel = (v = '') => {
  const lvl = String(v || '').trim().toLowerCase();
  return LOCATION_LEVELS.includes(lvl) ? lvl : '';
};
// Level ke hisaab se location trim karta hai (district level me taluka/village nahi jaayega)
const trimLocationToLevel = (level = '', loc = {}) => {
  const lvl = normalizeLocationLevel(level);
  const out = { state: '', district: '', taluka: '', village: '' };
  if (!lvl) return { state: loc.state || '', district: loc.district || '', taluka: loc.taluka || '', village: loc.village || '' };
  const idx = LOCATION_LEVELS.indexOf(lvl);
  LOCATION_LEVELS.forEach((k, i) => { if (i <= idx) out[k] = String(loc[k] || '').trim(); });
  return out;
};
// Level ke liye kaun si location chahiye (jo missing ho uska naam)
const getMissingLocationField = (level = '', loc = {}) => {
  const lvl = normalizeLocationLevel(level);
  if (!lvl) return '';
  const idx = LOCATION_LEVELS.indexOf(lvl);
  return LOCATION_LEVELS.slice(0, idx + 1).find((k) => !String(loc[k] || '').trim()) || '';
};

const normalizeBackendPlan = (raw = {}) => {
  const locationLabel = [raw.taluka, raw.district, raw.state].filter(Boolean).join(', ');
  const planName = raw.title || raw.plan_name || raw.name || locationLabel || `Plan #${raw.id}`;

  const basePrice = Number(raw.price ?? 0);
  const offerPrice = raw.offer_price !== undefined && raw.offer_price !== null
    ? Number(raw.offer_price)
    : null;
  // ✅ offer_price hi asli chargeable price hai agar mojood hai
  const finalPrice = (offerPrice !== null && !Number.isNaN(offerPrice)) ? offerPrice : basePrice;

  return {
    plan_id: raw.id ?? raw.plan_id,          // ✅ real backend numeric id
    plan_name: planName,
    price: finalPrice,
    original_price: (offerPrice !== null && offerPrice !== basePrice) ? basePrice : null,
    duration: raw.days ? `${raw.days} Days` : (raw.duration || ''),
    credits: Number(raw.credits ?? 0),
    state: raw.state || '',
    district: raw.district || '',
    taluka: raw.taluka || '', village: raw.village || '',
    // ✅ NEW: admin plan ek baar banata hai aur level set karta hai (state/district/taluka/village).
    // Level plan me fixed location nahi hoti — user apni location chunta hai, Sold check
    // usi (plan + level tak ki location) par hota hai.
    location_level: normalizeLocationLevel(raw.location_level || raw.level || raw.seat_level || ''),
    description: raw.description || '',
    role_id_raw: raw.role_id || '',               // ✅ comma-separated multi-role id, ab handled
    validity_days: Number(raw.days || raw.validity_days || 30),
    // ✅ Sold flag — sirf tab true hoga jab backend plans list me ye field bheje
    // (is_sold / sold / is_taken / seat_taken / is_available:false). Warna false.
    is_sold: [raw.is_sold, raw.sold, raw.is_taken, raw.seat_taken].some((v) => v === true || v === 1 || v === '1' || String(v).toLowerCase() === 'true') || raw.is_available === false || raw.is_available === 0 || raw.is_available === '0',
    features: Array.isArray(raw.features) ? raw.features : [],
    // ✅ FIX: plan ke naam se hi role decide hoga (premium/pro/basic/free) — jo plan buy karoge wahi role milega
    role: getRoleFromPlanName(planName),
    is_premium: Boolean(
      raw.is_premium === true || raw.is_premium === 1 || raw.is_premium === '1' || String(raw.is_premium).toLowerCase() === 'true' ||
      raw.has_blue_tick === true || raw.has_blue_tick === 1 || raw.has_blue_tick === '1' ||
      String(planName).toLowerCase().includes('premium') ||
      String(raw.id ?? raw.plan_id ?? '').toLowerCase().includes('premium')
    ),
  };
};

// ✅ FIX (Issue #1): admin ne jis state/district/taluka ke liye plan banaya
// hai, wahi plan sirf usi state+district+taluka wale user ko dikhna chahiye.
// Agar admin ne koi field khaali chhodi hai to us level par restriction nahi maani jayegi.
const locationFieldMatches = (planValue = '', userValue = '') => {
  const plan = String(planValue || '').trim().toLowerCase();
  if (!plan) return true; // admin ne field set nahi ki -> is level pe restriction nahi
  return plan === String(userValue || '').trim().toLowerCase();
};

const planMatchesUserLocation = (plan, user) => {
  if (!plan) return false;
  return (
    locationFieldMatches(plan.state, user?.state) &&
    locationFieldMatches(plan.district, user?.district) &&
    locationFieldMatches(plan.taluka, user?.taluka)
  );
};

/// ✅ NEW: backend comment object -> app ke comment shape.  `me` = current user (liked_by / author_email sync ke liye)
const mapApiCommentToLocal = (raw = {}, me = null) => {
  const authorObj = raw.user || raw.author || {};
  const myEmail = String(me?.email || '').trim().toLowerCase();
  const isMine = Boolean(raw.is_mine);
  const likedByMe = Boolean(raw.liked_by_me);
  const rawId = raw.id ?? raw.comment_id;
  return {
    id: rawId ? `cmt-${rawId}` : `cmt-${Date.now()}`,
    text: String(raw.comment ?? raw.sub_comment ?? raw.text ?? raw.body ?? raw.content ?? '').trim(),
    author: authorObj.name || raw.author_name || raw.user_name || raw.name || 'User',
    author_email: String(authorObj.email || raw.author_email || raw.email || (isMine ? myEmail : '')).trim().toLowerCase(),
    author_id: authorObj.id != null ? String(authorObj.id) : (raw.user_id != null ? String(raw.user_id) : ''),
    author_avatar: authorObj.profile_image_url || authorObj.profile_image || authorObj.avatar || raw.author_profile_image || raw.profile_image || raw.avatar || '',
    author_has_blue_tick: Boolean(authorObj.has_blue_tick || raw.author_has_blue_tick || raw.has_blue_tick || hasBlueTick(authorObj)),
    date: raw.created_at ? new Date(raw.created_at).toLocaleDateString('en-IN') : new Date().toLocaleDateString('en-IN'),
    // backend ka `is_edited` use karo; purane response me ye field nahi hota to purana logic
    edited_at: raw.is_edited !== undefined
      ? (raw.is_edited ? (raw.updated_at || new Date().toISOString()) : null)
      : (raw.updated_at && raw.updated_at !== raw.created_at ? raw.updated_at : null),
    likes: Number(raw.likes_count ?? raw.likes ?? 0),
    liked_by: likedByMe && myEmail ? [myEmail] : [],
    liked_by_me: likedByMe,
    is_mine: isMine,
    replies_count: Number(raw.replies_count || 0),
    parent_comment_id: (() => {
      const p = raw.parent_id ?? raw.parent_comment_id ?? raw.parent_comment ?? raw.reply_to ?? raw.parent?.id;
      const num = Number(p);
      return Number.isFinite(num) && num > 0 ? String(num) : null;
    })(),
    parent_reply_id: (() => {
      const pr = raw.parent_reply_id;
      const num = Number(pr);
      return Number.isFinite(num) && num > 0 ? String(num) : null;
    })(),
  };
};

// ✅ NEW: reply ka id comment id se clash na kare isliye `rpl-` prefix. rpl-id -> root comment id yaha yaad rakhte hain.
const REPLY_PARENT_MAP = new Map();
const mapApiReplyToLocal = (raw = {}, me = null) => {
  const base = mapApiCommentToLocal({ ...raw, id: null, comment: raw.reply ?? raw.comment ?? raw.sub_comment ?? raw.text, comment_id: null }, me);
  const id = raw.id ? `rpl-${raw.id}` : `rpl-${Date.now()}`;
  const parentCommentId = raw.comment_id ?? raw.parent_comment_id ?? null;
  const parentReplyId = raw.parent_reply_id ?? (raw.parent_id && String(raw.parent_id) !== String(parentCommentId) ? raw.parent_id : null);
  if (raw.id && parentCommentId) REPLY_PARENT_MAP.set(id, String(parentCommentId));
  const rawChildReplies = Array.isArray(raw.replies) ? raw.replies : (Array.isArray(raw.sub_comments) ? raw.sub_comments : (Array.isArray(raw.children) ? raw.children : []));
  const mappedChildren = rawChildReplies.map((child) => mapApiReplyToLocal({ ...child, comment_id: child.comment_id ?? parentCommentId, parent_reply_id: child.parent_reply_id ?? raw.id }, me));
  return {
    ...base,
    id,
    replies_count: Math.max(Number(raw.replies_count || 0), mappedChildren.length),
    parent_comment_id: parentCommentId ? String(parentCommentId) : null,
    parent_reply_id: parentReplyId ? `rpl-${String(parentReplyId).replace(/^rpl-/i, '')}` : null,
    is_reply: true,
    replies: mappedChildren,
  };
};

// ✅ NEW: 'cmt-12' / 'rpl-5' / 12 / 'cmt-post-12' -> { kind, id }
const parseCommentRef = (value) => {
  const s = String(value ?? '').trim();
  const isReply = s.startsWith('rpl-');
  const clean = s.replace(/^(rpl-|cmt-)/i, '');
  const numMatch = clean.match(/\d+/g);
  const idNum = numMatch ? Number(numMatch[numMatch.length - 1]) : Number(clean);
  return { kind: isReply ? 'reply' : 'comment', id: Number.isFinite(idNum) ? idNum : Number(clean) };
};

// Backend kabhi replies parent ke andar (replies/sub_comments/children) bhejta hai, kabhi flat.
// Dono ko ek flat list me badal do, nested ke liye parent_id khud laga do.
const flattenApiComments = (rawList = []) => {
  const map = new Map();
  const order = [];
  const walk = (list, parentId = null) => {
    (Array.isArray(list) ? list : []).forEach((c) => {
      if (!c) return;
      const key = c.id != null ? String(c.id) : `anon-${order.length}`;
      const hasParent = Boolean(c.parent_id || c.parent_comment_id);
      if (map.has(key)) {
        const existing = map.get(key);
        if (parentId && !(existing.parent_id || existing.parent_comment_id)) existing.parent_id = parentId;
      } else {
        const item = { ...c };
        if (parentId && !hasParent) item.parent_id = parentId;
        map.set(key, item);
        order.push(key);
      }
      walk(c.replies || c.sub_comments || c.children || c.subComments, c.id ?? parentId);
    });
  };
  walk(rawList);
  return order.map((key) => map.get(key));
};

// ✅ NEW: flat comment list ko multi-level nested replies tree me convert karta hai
const buildCommentTreeFromApi = (rawList = [], { sort = true, me = null } = {}) => {
  if (__DEV__) console.log('[COMMENTS-RAW]', JSON.stringify((Array.isArray(rawList) ? rawList : []).slice(0, 8)));
  const normalized = flattenApiComments(rawList).map((c) => ({ ...mapApiCommentToLocal(c, me), replies: [] }));
  const allById = new Map(normalized.map((c) => [c.id, c]));
  const topLevel = [];

  normalized.forEach((c) => {
    const rawParent = c.parent_reply_id || c.parent_comment_id;
    const stored = getReplyParent(c.id);
    const parentKey = rawParent
      ? `cmt-${String(rawParent).replace(/^(cmt-|rpl-)/i, '')}`
      : (stored?.parentId || null);
    const parent = parentKey ? (allById.get(parentKey) || allById.get(`cmt-${String(parentKey).replace(/^(cmt-|rpl-)/i, '')}`)) : null;
    if (parent && parent !== c) {
      // Prevent cycles
      let cur = parent;
      let cycle = false;
      const seen = new Set([c.id]);
      while (cur) {
        if (seen.has(cur.id)) { cycle = true; break; }
        seen.add(cur.id);
        const cp = cur.parent_reply_id || cur.parent_comment_id;
        cur = cp ? allById.get(`cmt-${String(cp).replace(/^(cmt-|rpl-)/i, '')}`) : null;
      }
      if (!cycle) {
        parent.replies.push(c);
        return;
      }
    }
    topLevel.push(c);
  });

  if (sort) {
    const sortRecursive = (list) => {
      list.sort((a, b) => String(b.id).localeCompare(String(a.id)));
      list.forEach((c) => {
        if (Array.isArray(c.replies) && c.replies.length > 0) sortRecursive(c.replies);
      });
    };
    sortRecursive(topLevel);
  }
  return applyEditedCommentsToTree(topLevel);
};

// ✅ NEW: ek post ke comments backend se fetch karta hai (GET /comments/{newsId})
const fetchBackendCommentsForPost = async (postId) => {
  try {
    await ensureCommentPersistenceLoaded();
    const me = await UserStore.getCurrentUser().catch(() => null);
    const res = await AuthAPI.getCommentsDetailed(postId);
    let commentsList = res?.ok && Array.isArray(res.comments) ? res.comments : [];
    if (commentsList.length === 0) {
      try {
        const newsRes = await AuthAPI.getNewsById(postId);
        const rawNews = newsRes?.ok ? (newsRes.news || {}) : {};
        const fallbackList = Array.isArray(rawNews.comments) ? rawNews.comments : (Array.isArray(rawNews.comments_list) ? rawNews.comments_list : []);
        if (fallbackList.length > 0) commentsList = fallbackList;
      } catch (_) {}
    }
    if (commentsList.length === 0) return [];
    const tree = buildCommentTreeFromApi(commentsList, { sort: false, me });
    // detail screens ko nested replies chahiye — jin comments par replies hain unki pehli page laao
    await Promise.all(
      tree.filter((c) => c.replies_count > 0 || (Array.isArray(c.replies) && c.replies.length > 0)).map(async (c) => {
        if (c.replies_count > 0 && (!Array.isArray(c.replies) || c.replies.length === 0)) {
          const r = await AuthAPI.getReplies(String(c.id).replace('cmt-', ''));
          if (r.ok) {
            const mapped = r.replies.map((x) => mapApiReplyToLocal(x, me));
            c.replies = buildNestedReplies(mapped, c.id);
          }
        } else if (Array.isArray(c.replies) && c.replies.length > 0) {
          c.replies = buildNestedReplies(c.replies, c.id);
        }
      })
    );
    return applyEditedCommentsToTree(tree);
  } catch {
    return [];
  }
};

// ✅ Apne add kiye hue ecom product ki ids (device par) — backend list me owner info na aaye
// ya product list/pagination me na mile tab bhi "My Ecom" me hamesha dikhe.
const MY_ECOM_IDS_PREFIX = 'my_ecom_ids::';
// Product add/update/delete/stock par badhta hai — marketplace jaisi screens isse jaan leti hain ki reload zaroori hai
let ecomChangeVersion = 0;
const bumpEcomVersion = () => { ecomChangeVersion += 1; };
const isRemovedEcomDetail = (detail) => Boolean(detail?.deleted_at) || detail?.is_deleted === 0 || detail?.is_deleted === '0';

// 🐞 FIX (update ke baad data gayab): product update ke baad backend GET kabhi purana / adhura record deta tha aur merge me wahi jeet jaata tha,
// isliye edit kiya hua data screen se gayab ya purana dikhta tha. Ab jo fields user ne abhi update kiye unhe kuch der (3 min) yaad rakhte hain
// aur list me backend record ke upar laga dete hain — taaki update HAMESHA turant dikhe.
const recentEcomUpdates = new Map(); // product id -> { at, data }
const RECENT_ECOM_UPDATE_TTL_MS = 3 * 60 * 1000;
const rememberEcomUpdate = (id, data = {}) => {
  const key = String(id ?? '');
  if (!key) return;
  const prev = recentEcomUpdates.get(key);
  const prevData = prev && (Date.now() - prev.at < RECENT_ECOM_UPDATE_TTL_MS) ? prev.data : {};
  recentEcomUpdates.set(key, { at: Date.now(), data: { ...prevData, ...data } });
};
// Poora updated product bhi yaad rakho — backend list me na aaye to bhi product list se gayab na ho
const recentEcomListings = new Map(); // id -> { at, listing }
const rememberEcomListing = (id, listing) => { if (id != null && listing) recentEcomListings.set(String(id), { at: Date.now(), listing }); };
const applyRecentEcomUpdate = (item) => {
  const key = String(item?.id ?? '');
  const entry = key ? recentEcomUpdates.get(key) : null;
  if (!entry) return item;
  if (Date.now() - entry.at > RECENT_ECOM_UPDATE_TTL_MS) { recentEcomUpdates.delete(key); return item; }
  return { ...item, ...entry.data };
};
const readMyEcomIds = async (email) => {
  try {
    const raw = await AsyncStorage.getItem(`${MY_ECOM_IDS_PREFIX}${String(email || '').trim().toLowerCase()}`);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch { return []; }
};
const writeMyEcomIds = async (email, ids) => {
  try {
    await AsyncStorage.setItem(
      `${MY_ECOM_IDS_PREFIX}${String(email || '').trim().toLowerCase()}`,
      JSON.stringify(Array.from(new Set((ids || []).map(String))).slice(-200))
    );
  } catch { /* ignore */ }
};

// 🐞 FIX: backend ecom images kabhi relative path (jaise "ecom/abc.jpg") me aati hain. News wale code me resolveMediaUrl lagta tha
// par ecom me nahi — isliye product list me aata tha par image blank / broken dikhti thi. idb-media: (web local) ko as-is rakho.
const resolveEcomMediaUrl = (u) => {
  const value = String(u || '').trim();
  if (!value) return '';
  if (/^idb-media:/i.test(value)) return value;
  return resolveMediaUrl(value);
};

const normalizeEcomDetail = (raw = {}) => {
  const owner = raw.user || raw.owner || {};
  const rawImages = (Array.isArray(raw.images) && raw.images.length)
    ? raw.images
    : (Array.isArray(raw.mediaItems) && raw.mediaItems.length
      ? raw.mediaItems.map((m) => (typeof m === 'string' ? m : (m?.uri || m?.url || ''))).filter(Boolean)
      : (raw.image ? [raw.image] : (raw.photo ? [raw.photo] : [])));
  const cleanImages = rawImages
    .map((img) => (typeof img === 'string' ? img : (img?.url || img?.image_url || img?.image || img?.path || img?.uri || '')))
    .filter((u) => u && typeof u === 'string' && !u.includes('picsum.photos'))
    .map(resolveEcomMediaUrl)
    .filter(Boolean);
  const primaryImage = cleanImages[0] || (typeof raw.image === 'string' && !raw.image.includes('picsum.photos') ? resolveEcomMediaUrl(raw.image) : '') || '';
  const userId = String(raw.user_id ?? owner.id ?? '').trim();
  const ownerEmail = String(owner.email || raw.owner_email || raw.createdBy || '').trim().toLowerCase();
  return {
    id: raw.id,
    user_id: userId,
    owner_id: userId,
    ecom_sub_id: raw.ecom_sub_id || raw.category_id || '',
    title: raw.product_name || raw.title || 'E-Commerce Product',
    sector: raw.category || raw.sector || '',
    category: raw.category || raw.sector || '',
    description: raw.description || '',
    // ✅ quantity hata di — ab sirf stock status. Backend se in_stock nahi aaya (purana product) to In Stock maano
    in_stock: !(raw.in_stock === false || raw.in_stock === 0 || raw.in_stock === '0' || raw.in_stock === 'false'),
    price: String(raw.price ?? ''),
    city: raw.city || '',
    contact: raw.conatct || raw.contact || '',
    start_date: raw.start_date || '',
    end_date: raw.end_date || '',
    // status number (1/0) ya text (active/approved/pending/inactive...) dono aa sakte hain —
    // pehle text par Number() NaN ban kar product list se gayab ho jaata tha
    status: (() => {
      const st = raw.status;
      if (st === undefined || st === null || st === '') return 1;
      const asNum = Number(st);
      if (Number.isFinite(asNum)) return asNum;
      return ['inactive', 'rejected', 'blocked', 'disabled', 'deleted'].includes(String(st).trim().toLowerCase()) ? 0 : 1;
    })(),
    // 🐞 FIX (ROOT CAUSE): backend /ecom-details har LIVE product ke saath "is_deleted": 1 bhej raha hai (status:1 hone par bhi).
    // Pehle is_deleted == 1 ko "deleted" maan kar saare products list se hata diye jaate the — isliye data aane par bhi screen khali thi.
    // Ab sirf asli soft-delete marker (deleted_at) ko deleted maante hain. (Backend ko is_deleted ka matlab theek karna chahiye.)
    is_deleted: Boolean(raw.deleted_at),
    image: primaryImage,
    images: cleanImages,
    mediaItems: cleanImages.map((uri) => ({
      uri,
      type: 'image',
    })),
    createdBy: ownerEmail || userId,
    owner_email: ownerEmail,
    owner_name: owner.name || raw.author_name || raw.owner_name || 'Seller',
    owner_profile_image: resolveEcomMediaUrl(owner.profile_image || raw.author_profile_image || raw.owner_profile_image || ''),
    owner_has_blue_tick: Boolean(owner.has_blue_tick || raw.owner_has_blue_tick || hasBlueTick(owner)),
    is_mine: raw.is_mine === true,
    createdAt: raw.created_at || raw.createdAt || '',
    updatedAt: raw.updated_at || raw.updatedAt || '',
  };
};

const defaultActiveSubscription = {
  plan_id: 'plan-basic',
  plan_name: 'Basic Access',
  price: 199,
  duration: '30 Days',
};

// ✅ FIX: purana guess-based ID mapping (1,2,3) hata diya — ab plan_id backend ka real numeric id hai,
// isliye direct use hoga, extra mapping ki zaroorat nahi
const getBackendPlanId = (planId) => {
  const numeric = Number(planId);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
};

const getLocalPlanIdFromBackendId = (backendPlanId) => {
  const numeric = Number(backendPlanId);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
};

const defaultEPapers = [
  { id: 'epaper-1', title: 'RTI News - 24 March 2026', pdf_file: 'https://rti-news.local/papers/rti-news-2026-03-24.pdf', publish_date: '2026-03-24', views: 54, downloads: 18 },
  { id: 'epaper-2', title: 'RTI News - 23 March 2026', pdf_file: 'https://rti-news.local/papers/rti-news-2026-03-23.pdf', publish_date: '2026-03-23', views: 47, downloads: 13 },
  { id: 'epaper-3', title: 'RTI News - 22 March 2026', pdf_file: 'https://rti-news.local/papers/rti-news-2026-03-22.pdf', publish_date: '2026-03-22', views: 39, downloads: 10 },
];

const defaultStreams = [];

// ✅ NEW: Quiz result tier logic — 40% se neeche Fail (certificate nahi),
// 40-54% Pass (Learner badge), 55-79% Good (Aware badge), 80-100% Excellent (Expert badge)
const getQuizResultTier = (percentage = 0) => {
  const pct = Number(percentage) || 0;
  if (pct < 40) return { passed: false, result_type: 'Fail', badge_label: null };
  if (pct <= 54) return { passed: true, result_type: 'Pass', badge_label: 'Learner' };
  if (pct <= 79) return { passed: true, result_type: 'Good', badge_label: 'Aware' };
  return { passed: true, result_type: 'Excellent', badge_label: 'Expert' };
};

const defaultCertifications = [
  {
    id: 'cert-1', quiz_title: 'RTI Basics',
    questions: [
      { question: 'What does RTI stand for?', options: { A: 'Right to Information', B: 'Right to Income', C: 'Right to Integrity', D: 'None of the above' } },
      { question: 'Within how many days must RTI response be given?', options: { A: '15 days', B: '30 days', C: '45 days', D: '60 days' } },
      { question: 'Who can file an RTI?', options: { A: 'Only lawyers', B: 'Any Indian citizen', C: 'Only government employees', D: 'Journalists only' } },
    ],
    score: 78, result_type: 'Good', certificate_file: null, attempts: 1, downloads: 2,
  },
  {
    id: 'cert-2', quiz_title: 'RTI Advanced',
    questions: [
      { question: 'Which authority handles RTI appeals?', options: { A: 'District Court', B: 'Central Information Commission', C: 'Supreme Court', D: 'High Court' } },
      { question: 'What is the RTI fee for BPL cardholders?', options: { A: 'Rs. 10', B: 'Rs. 50', C: 'Free', D: 'Rs. 100' } },
    ],
    score: 42, result_type: 'Fail', certificate_file: null, attempts: 1, downloads: 0,
  },
];

const defaultNotifications = [
  { id: 'notif-1', title: 'Welcome to RTI News', message: 'Your account setup is complete and modules are ready to use.', date: '2026-03-24', status: 'Unread' },
  { id: 'notif-2', title: 'Wallet Bonus Added', message: 'Welcome bonus has been credited to your wallet successfully.', date: '2026-03-24', status: 'Read' },
  { id: 'notif-3', title: 'Profile Update Reminder', message: 'Complete your profile details to unlock better visibility.', date: '2026-03-23', status: 'Unread' },
];

const defaultSettings = { language: 'English', password: '' };

// ─── Normalizers ──────────────────────────────────────────────────────────────

const getWalletTransactionSortValue = (transaction = {}) => {
  const idValue = Number(String(transaction.id || '').replace(/\D/g, '')) || 0;
  const dateValue = new Date(transaction.date || 0).getTime();
  return Number.isFinite(dateValue) && dateValue > 0 ? dateValue + idValue : idValue;
};

const normalizeWalletTransactions = (transactions = []) => {
  if (!Array.isArray(transactions) || !transactions.length) return defaultWalletTransactions;
  return transactions
    .map((t, i) => ({
      id: t.id || `txn-${i + 1}`,
      amount: Number(t.amount || t.credit || 0),
      type: t.type || (Number(t.credit || 0) > 0 ? 'credit' : 'debit'),
      source: `${t.source || t.transaction_type || 'commission'}${String(t.status || '').toLowerCase() === 'pending' ? ' (Pending)' : ''}`,
      date: t.date || '2026-03-24',
    }))
    .sort((a, b) => getWalletTransactionSortValue(b) - getWalletTransactionSortValue(a));
};

const normalizeWithdrawRequests = (requests = []) => {
  if (!Array.isArray(requests)) return [];
  return requests.map((r, i) => ({
    ...r, // API ke extra fields (paid_at, fee, tds, net_amount, utr ...) — invoice / receipt me kaam aate hain
    id: r.id || `withdraw-${i + 1}`,
    amount: Number(r.amount || 0),
    payment_mode: r.payment_mode || r.method || 'bank',
    account_holder_name: r.account_holder_name || '',
    bank_name: r.bank_name || '',
    account_number: r.account_number || '',
    ifsc: r.ifsc_code || r.ifsc || '',
    ifsc_code: r.ifsc_code || r.ifsc || '',
    upi_id: r.upi_id || '',
    pan_number: r.pan_number || '',
    status: r.status || 'pending',
    payout_reference: r.payout_reference || null,
    rejection_reason: r.rejection_reason || null,
    date: r.date || r.created_at || '2026-03-24',
    created_at: r.created_at || r.date || null,
    processed_at: r.processed_at || r.paid_at || r.approved_at || r.updated_at || null,
  }));
};
const normalizeSubscription = (s = {}) => ({
  plan_id: s.plan_id || defaultActiveSubscription.plan_id,
  plan_name: s.plan_name || defaultActiveSubscription.plan_name,
  price: Number(s.price ?? defaultActiveSubscription.price),
  duration: s.duration || defaultActiveSubscription.duration,
  features: Array.isArray(s.features) ? s.features : [],
  credits: Number(s.credits ?? 0),
  // ✅ FIX: plan ke total credits (credits) aur bache hue credits (remaining_credits) alag rakhe jaate hain.
  // null => backend se abhi tak remaining nahi mila (tab plan ka total dikhega).
  remaining_credits: (s.remaining_credits === null || s.remaining_credits === undefined || s.remaining_credits === '' || !Number.isFinite(Number(s.remaining_credits)))
    ? null
    : Math.max(0, Number(s.remaining_credits)),
  role: s.role || getRoleFromPlanId(s.plan_id),
  purchased_at: s.purchased_at || null,
  role_id_raw: s.role_id_raw || '',
  validity_days: s.validity_days || undefined,
  expires_at: s.expires_at || null,
  is_premium: Boolean(s.is_premium),
});
const normalizeSubscriptionPlan = (plan) => {
  if (!plan || (!plan.plan_id && !plan.plan_name)) return null;
  return normalizeSubscription(plan);
};

const normalizeComments = (comments = []) => {
  if (!Array.isArray(comments)) return [];
  return comments.map((c, i) => {
    const likedBy = Array.isArray(c.liked_by) ? c.liked_by : [];
    const likes = Number(c.likes_count ?? c.likes ?? likedBy.length) || 0;
    return {
      id: c.id || `cmt-${i + 1}`,
      text: String(c.comment ?? c.text ?? c.sub_comment ?? c.body ?? c.content ?? '').trim(),
      author: c.author || c.author_name || c.user?.name || c.user_name || 'User',
      author_email: c.author_email || c.email || c.user?.email || c.authorEmail || '',
      author_avatar: c.author_avatar || c.authorAvatar || c.user?.profile_image_url || c.user?.profile_image || c.avatar || '',
      date: toSafeDateString(c.created_at ?? c.date) || 'Recent',
      edited_at: c.edited_at || c.updated_at || null,
      parent_comment_id: c.parent_comment_id || c.parentCommentId || null,
      liked_by: likedBy,
      likes,
      replies: normalizeComments(c.replies || c.sub_comments || c.children),
    };
  });
};

const decodeHtmlEntities = (value = '') =>
  String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

const cleanRichTextToPlain = (value = '') =>
  decodeHtmlEntities(
    String(value || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/div>\s*<div>/gi, '\n')
      .replace(/<\/p>\s*<p>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();

const normalizeNewsFeed = (items = []) => {
  const src = Array.isArray(items) && items.length ? items : [];
  return src.map((item, i) => ({
    id: item.id || `news-${i + 1}`,
    type: Number(item.type) === 2 ? 2 : 1,
    status: item.status,
    is_expired: item.is_expired,
    expires_at: item.expires_at || item.end_date,
    createdBy: String(item.createdBy || item.created_by || '').trim().toLowerCase(),
    // ✅ FIX: author_id (mapApiNewsToFeedItem se aata hai) pehle yahan drop ho
    // jaata tha — isliye NewsFeedCard se profile pe navigate karte waqt userId
    // hamesha null jaata tha aur follow API target id resolve nahi kar paata tha.
    author_id: item.author_id ?? item.authorId ?? null,
    author_email: String(item.author_email || '').trim().toLowerCase(),
    title: cleanRichTextToPlain(item.title || '') || 'News Update',
    description: cleanRichTextToPlain(item.description || item.subtitle || ''),
    subtitle: cleanRichTextToPlain(item.subtitle || ''),
    category: item.category || item.state || 'General',
    report_type: item.report_type || item.category || '',
    language: String(item.language || item.lang || item.news_language || '').trim().toLowerCase(),
    mediaType: item.mediaType || 'None',
    useFrame: Boolean(item.useFrame),
    frameTemplate: item.frameTemplate || '',
    frameMerged: Boolean(item.frameMerged),
    musicUrl: item.musicUrl || '',
    musicVolume: item.musicVolume ?? 0.6,
    muteOriginal: Boolean(item.muteOriginal),
    state: item.state || item.category || 'General',
    district: item.district || '',
    taluka: item.taluka || '',
    author_name: item.author_name || item.createdByName || item.createdBy || 'RTI News',
    author_profile_image: item.author_profile_image || item.authorProfileImage || item.createdByProfileImage || item.profile_image || '',
    author_subscription_plan: item.author_subscription_plan || item.authorSubscriptionPlan || null,
    author_subscription_type: item.author_subscription_type || item.authorSubscriptionType || '',
    author_mobile: item.author_mobile || item.authorMobile || item.author_phone || item.authorPhone || '',
    // Backend-provided public/share URL ko preserve karo; sharing layer is URL ko rewrite nahi karegi.
    url: item.url || item.share_url || item.share_link || item.shareUrl || item.public_url || item.canonical_url || item.permalink || item.link || item.image_url || item.media_url || item.image || (Array.isArray(item.images) ? item.images[0] : '') || '',
    author_area: item.author_area || item.authorArea || '',
    author_state: item.author_state || item.authorState || '',
    author_district: item.author_district || item.authorDistrict || '',
    author_taluka: item.author_taluka || item.authorTaluka || '',
    author_has_blue_tick: Boolean(item.author_has_blue_tick || item.authorHasBlueTick || item.createdByBlueTick || false),
    author_is_premium: Boolean(item.author_is_premium || item.createdByPremium || false),
    author_is_subscriber: Boolean(item.author_is_subscriber || item.author_is_premium || item.createdBySubscriber || false),
    author_role: item.author_role || item.authorRole || item.createdByRole || '',
    author_role_label: item.author_role_label || item.authorRoleLabel || item.createdByRoleLabel || '',
    author_seat_id: String(item.author_seat_id || item.authorSeatId || item.createdBySeatId || '').trim(),
    author_seat_name: String(item.author_seat_name || item.authorSeatName || item.createdBySeatName || '').trim(),
    liked_by: Array.isArray(item.liked_by) ? item.liked_by : [],
    liked_by_me: item.liked_by_me === undefined ? undefined : Boolean(item.liked_by_me),
    latest_comments: Array.isArray(item.latest_comments) ? item.latest_comments : [],
    comments_list: normalizeComments(item.comments_list),
    images: Array.isArray(item.images) ? item.images : [],
    video: item.video || null,
    file: item.file || null,
    media: item.media || item.video || null,
    media_type: item.media_type ?? (item.mediaType === 'Video' ? 2 : item.mediaType === 'File' ? 3 : item.mediaType === 'Image' ? 1 : 0),
    date: item.date || '2026-03-24',
    createdAt: item.createdAt || item.created_at || item.date || '',
    views: Number(item.views || 0),
    shares: Number(item.shares || 0),
    likes: Number(item.likes || 0),
    comments: Array.isArray(item.comments)
      ? countCommentTree(item.comments)
      : Number(item.comments ?? item.comments_count ?? (Array.isArray(item.comments_list) ? countCommentTree(item.comments_list) : 0)) || 0,
  }));
};

// ─────────────────────────────────────────────────────────
// Backend /news response ko feed item shape me convert karta hai.
// Laravel field names (tittle, sub_tittle, report_type, media_type, media)
// ko app ke expected fields (title, description, category, mediaType) me map karta hai.
// ─────────────────────────────────────────────────────────
// ✅ NEW: backend ki date kisi bhi shape me aaye (string / number / object), hamesha string banao.
// Isse "[object Object]" kabhi UI tak nahi pahunchega.
const toSafeDateString = (value) => {
  if (value == null || value === '') return '';
  if (typeof value === 'string') return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  if (typeof value === 'number') {
    const d = new Date(value < 1e12 ? value * 1000 : value);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }
  if (typeof value === 'object') {
    const inner = value.date ?? value.iso ?? value.$date ?? value.created_at ?? value.value ?? value.timestamp;
    if (inner != null && inner !== value) return toSafeDateString(inner);
    const firstDateLike = Object.values(value).find((v) => typeof v === 'string' && !Number.isNaN(new Date(v).getTime()));
    return firstDateLike || '';
  }
  return '';
};

const toApiCount = (...values) => {
  for (const value of values) {
    const count = Number(value);
    if (Number.isFinite(count) && count >= 0) return count;
  }
  return 0;
};

const mapApiNewsToFeedItem = (apiItem = {}) => {
  const rawAuthor = apiItem.user || apiItem.author || {};
  const author = {
    ...rawAuthor,
    has_blue_tick: rawAuthor.has_blue_tick ?? apiItem.author_has_blue_tick ?? apiItem.has_blue_tick ?? rawAuthor.is_blue_tick ?? rawAuthor.blue_tick,
    is_premium: rawAuthor.is_premium ?? apiItem.author_is_premium ?? apiItem.is_premium ?? rawAuthor.is_premium_user,
    is_subscriber: rawAuthor.is_subscriber ?? apiItem.author_is_subscriber ?? apiItem.is_subscriber ?? rawAuthor.is_subscribed,
    is_subscribed: rawAuthor.is_subscribed ?? apiItem.author_is_subscribed ?? apiItem.is_subscribed ?? rawAuthor.is_subscriber,
    subscription_plan: rawAuthor.subscription_plan || rawAuthor.active_plan || apiItem.author_subscription_plan || null,
    subscription_type: rawAuthor.subscription_type || apiItem.author_subscription_type || '',
    role: rawAuthor.role || apiItem.author_role || '',
    role_label: rawAuthor.role_label || apiItem.author_role_label || '',
  };
  const authorHasBlueTickCalculated = Boolean(
    hasBlueTick(author) ||
    author.has_blue_tick === true ||
    author.has_blue_tick === 1 ||
    author.has_blue_tick === '1' ||
    author.has_blue_tick === 'true' ||
    (isPremiumPlan(author.subscription_plan) && author.is_subscriber !== false && author.is_subscribed !== false) ||
    (author.is_premium && author.is_subscriber !== false && author.is_subscribed !== false) ||
    String(author.role || '').toLowerCase() === 'premium' ||
    String(author.subscription_type || '').toLowerCase() === 'premium'
  );
  const authorSeat = author.state_seat || author.seat || {};
  const mediaTypeRaw = apiItem.media_type ?? apiItem.mediaType ?? 0;
  // 1 = image, 2 = video, 3 = PDF, 4 = external URL
  const mediaTypeMap = { 0: 'None', 1: 'Image', 2: 'Video', 3: 'File', 4: 'Link' };
  let mediaType = 'None';
  if (typeof mediaTypeRaw === 'string' && ['none', 'image', 'video', 'file', 'link'].includes(mediaTypeRaw.trim().toLowerCase())) {
    mediaType = mediaTypeRaw.trim().charAt(0).toUpperCase() + mediaTypeRaw.trim().slice(1).toLowerCase();
  } else {
    mediaType = mediaTypeMap[Number(mediaTypeRaw)] || 'None';
  }

  const mediaPath = (value) => {
    const path = typeof value === 'string' ? value : (value?.uri || value?.url || value?.path);
    const normalized = String(path || '').trim();
    return /^(null|undefined)$/i.test(normalized) ? '' : normalized;
  };
  const rawVideo = [apiItem.video, apiItem.video_url, apiItem.videoUrl, apiItem.videoUri]
    .map(mediaPath).find(Boolean) || '';
  // ✅ FIX: kuch responses (/news list) me video ka URL media/video ke bajay doosri key me aata hai — fallback ke taur par lo
  const altVideoRaw = [apiItem.branded_video, apiItem.brandedVideo, apiItem.processed_video, apiItem.video_path,
    ...(Array.isArray(apiItem.videos) ? apiItem.videos : [])].map(mediaPath).find(Boolean) || '';
  const rawFrameTemplate = apiItem.frame_template ?? apiItem.frameTemplate ?? apiItem.template_id ?? apiItem.templateId ?? apiItem.frame_id ?? apiItem.frameId ?? '';
  const rawFrameEnabled = apiItem.use_frame ?? apiItem.useFrame;
  const isVideoExt = (u) => {
    const raw = String(u || '').split('?')[0].split('#')[0].toLowerCase();
    return /\.(mp4|m4v|webm|mov|mkv|3gp|avi|flv|ogv|m3u8)$/i.test(raw);
  };

  // ✅ Video ke liye backend ka `media` hi final processed video hai (music/voice/frame apply ho chuka) —
  // wahi URL player me use hota hai. Local selected video ka URL kabhi dobara nahi banate.
  const mediaUrl = (mediaType === 'Video'
    ? (mediaPath(apiItem.media) || mediaPath(apiItem.media_url) || altVideoRaw || rawVideo)
    : (mediaPath(apiItem.media_url) || mediaPath(apiItem.media) || rawVideo || altVideoRaw)) || '';

  // Agar media_type 0/None ho lekin URL me video ho ya rawVideo ho, to mediaType Video treat karo
  if (mediaType === 'None' && (isVideoExt(mediaUrl) || rawVideo || altVideoRaw)) {
    mediaType = 'Video';
  }

  // ✅ FIX: multiple images — pehli image (media_url) + baaki sab images (backend kisi bhi
  // key me bheje: images / news_images / media_images ...), duplicate hata ke ek list banao.
  const imageUrlOf = (x) => {
    if (!x) return '';
    if (typeof x === 'string') return x.trim();
    return String(x.url || x.image_url || x.media_url || x.image || x.path || x.file || x.src || '').trim();
  };
  const collectedImages = [];
  const seenImageKeys = new Set();
  // Same photo kabhi media_url me aur kabhi images[] me alag URL form (query/host) se aati hai —
  // isliye file name se dedupe karo, warna 2 photo post karne par 3 dikhti hain.
  const imageKeyOf = (u) => String(u).split('#')[0].split('?')[0].split('/').pop().toLowerCase();
  const pushImage = (x) => {
    const u = resolveMediaUrl(imageUrlOf(x));
    if (!u) return;
    const key = imageKeyOf(u) || u;
    if (seenImageKeys.has(key)) return;
    seenImageKeys.add(key);
    collectedImages.push(u);
  };
  const isImageByExt = (u) => {
    const raw = String(u || '').split('?')[0].split('#')[0].toLowerCase();
    const m = raw.match(/\.([a-z0-9]{1,5})$/);
    return m ? ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif', 'heic'].includes(m[1]) : false;
  };
  // ✅ FIX: Jab user ne Document add kiya ho (mediaType === 'File'), use hamesha Document hi treat karo, Image me convert mat karo
  const shouldCollectImages = mediaType === 'Image' || (mediaType !== 'File' && (isImageByExt(mediaUrl) || (Array.isArray(apiItem.images) && apiItem.images.length > 0)));
  if (shouldCollectImages) {
    pushImage(mediaUrl);
    [
      apiItem.images, apiItem.news_images, apiItem.media_images, apiItem.extra_images,
      apiItem.gallery, apiItem.photos, apiItem.media_urls, apiItem.medias, apiItem.media_files,
    ].forEach((src) => {
      if (Array.isArray(src)) {
        src.forEach(pushImage);
      } else if (typeof src === 'string' && src.trim().startsWith('[')) {
        try { JSON.parse(src).forEach(pushImage); } catch { /* ignore */ }
      }
    });
  }

  // 🔍 TEMP DEBUG — pehli 3 news ka raw data console me (images/date kaisa aa raha hai dekhne ke liye)
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    globalThis.__newsRawLog = (globalThis.__newsRawLog || 0) + 1;
    if (globalThis.__newsRawLog <= 3) {
      console.log('[DEBUG news raw]', apiItem.id, 'keys:', Object.keys(apiItem).join(','),
        '| media_url:', apiItem.media_url, '| images:', JSON.stringify(apiItem.images),
        '| created_at:', JSON.stringify(apiItem.created_at), '| final images:', collectedImages.length);
    }
  }

  return {
    // `/my-news` and update responses may use `news_id` / `newsId` instead
    // of `id`; preserve one canonical ID so UI lists do not render it twice.
    id: apiItem.id ?? apiItem._id ?? apiItem.news_id ?? apiItem.newsId,
    type: Number(apiItem.type) === 2 ? 2 : 1, // 1 = News, 2 = Feed (Reel); purani posts = 1
    status: apiItem.status,
    is_expired: apiItem.is_expired,
    expires_at: apiItem.expires_at || apiItem.end_date,
    author_id: author.id ?? apiItem.user_id ?? null,
    createdBy: String(author.email || apiItem.created_by || '').trim().toLowerCase(),
    author_email: String(author.email || apiItem.created_by || '').trim().toLowerCase(),
    title: apiItem.tittle || apiItem.title || '',
    subtitle: apiItem.sub_tittle || apiItem.sub_title || apiItem.subtitle || '',
    description: apiItem.description || '',
    category: apiItem.report_type || apiItem.category || 'General',
    report_type: apiItem.report_type || apiItem.category || '',
    // backend `use_frame` (1/0) — red breaking frame lagana hai ya nahi
    useFrame: rawFrameEnabled === undefined || rawFrameEnabled === null || rawFrameEnabled === ''
      ? Boolean(String(rawFrameTemplate || '').trim())
      : [1, '1', true, 'true'].includes(typeof rawFrameEnabled === 'string' ? rawFrameEnabled.toLowerCase() : rawFrameEnabled),
    // backend `frame_template` ab file name save karta hai ('frame-glossy2.png' ...) — purani posts me id ('glossy2') hoti hai.
    // Backend me null aaye to blank rakho; UI/export ko default frame create nahi karna.
    frameTemplate: normalizeFrameTemplateId(rawFrameTemplate),
    // backend `music_url` = assets/music wala file name (e.g. 'krasnoshchok-...-529078.mp3') — wahi gaana video ke saath chalta hai
    musicUrl: String(apiItem.music_url ?? apiItem.musicUrl ?? '').trim(),
    musicVolume: Number.isFinite(Number(apiItem.music_volume ?? apiItem.musicVolume)) ? Number(apiItem.music_volume ?? apiItem.musicVolume) : 0.6,
    muteOriginal: [1, '1', true, 'true'].includes(apiItem.mute_original ?? apiItem.muteOriginal),
    // Video par frame tabhi merged maana jayega jab backend explicitly `frame_merged: 1` bheje; backend raw video rakhta hai isliye default false hai.
    frameMerged: [1, '1', true, 'true'].includes(apiItem.frame_merged ?? apiItem.is_frame_merged),
    voiceUri: apiItem.voice_url ? resolveMediaUrl(apiItem.voice_url) : (apiItem.voice ? resolveMediaUrl(apiItem.voice) : (apiItem.voiceUri || null)),
    mediaType,
    media_type: Number(mediaTypeRaw) || (mediaType === 'Video' ? 2 : mediaType === 'File' ? 3 : mediaType === 'Image' ? 1 : 0),
    media: mediaType === 'Image' ? undefined : mediaUrl,
    images: mediaType === 'Image' ? collectedImages : [],
    // video hamesha plain string URL (cards String(video) karte hain; object => "[object Object]")
    video: (mediaType === 'Video' || isVideoExt(mediaUrl) || rawVideo) && (rawVideo || mediaUrl) ? resolveMediaUrl(rawVideo || mediaUrl) : null,
    file: mediaType === 'File' && mediaUrl ? { uri: mediaUrl, name: apiItem.media_name || 'file' } : null,
    author_name: author.name || apiItem.author_name || 'RTI News',
    url: apiItem.url || apiItem.share_url || apiItem.share_link || apiItem.shareUrl || apiItem.public_url || apiItem.canonical_url || apiItem.permalink || apiItem.link || apiItem.image_url || apiItem.media_url || apiItem.image || (Array.isArray(apiItem.images) ? apiItem.images[0] : '') || '',
    author_profile_image: author.profile_image_url || author.profile_image || '',
    // Keep subscription details with the author so all clients can apply the
    // same Premium Plan-only badge rule to an existing post.
    author_subscription_plan: author.subscription_plan || author.active_plan || apiItem.author_subscription_plan || null,
    author_subscription_type: author.subscription_type || apiItem.author_subscription_type || '',
    author_mobile: author.mobile || author.mobile_number || author.phone || author.phone_number || apiItem.author_mobile || '',
    author_area: author.area || authorSeat.area || authorSeat.area_name || apiItem.author_area || '',
    author_state: author.state || apiItem.author_state || '',
    author_district: author.district || apiItem.author_district || '',
    author_taluka: author.taluka || apiItem.author_taluka || '',
    author_has_blue_tick: authorHasBlueTickCalculated,
    has_blue_tick: authorHasBlueTickCalculated,
    author_is_premium: Boolean(author.is_premium || isPremiumPlan(author.subscription_plan)),
    author_is_subscriber: Boolean(author.is_subscriber || author.is_subscribed),
    // ✅ FIX: backend se author ka seat/role naam bhi map karo — pehle ye missing tha
    // isliye "Reporter" fallback hamesha dikhta tha chahe user ne koi bhi role liya ho
    author_seat_id: String(authorSeat.seat_id || apiItem.author_seat_id || '').trim(),
    author_seat_name: String(authorSeat.seat_name || apiItem.author_seat_name || '').trim(),
    author_role_label: author.role_label || apiItem.author_role_label || '',
    author_role: author.role || apiItem.author_role || '',
    date: toSafeDateString(apiItem.created_at ?? apiItem.date),
    createdAt: toSafeDateString(apiItem.created_at ?? apiItem.date),
    publishedAgo: getRelativeTimeLabel(apiItem.created_at ?? apiItem.date),
    // The API's view total is authoritative. Different deployments use
    // different field names, so preserve all common response variants.
    views: toApiCount(apiItem.views, apiItem.views_count, apiItem.view_count, apiItem.total_views),
    shares: Number(apiItem.shares_count ?? apiItem.share_count ?? apiItem.shares ?? apiItem.share ?? 0),
    likes: Number(apiItem.likes || apiItem.likes_count || 0),
    comments: Array.isArray(apiItem.comments)
      ? countCommentTree(apiItem.comments)
      : Number(apiItem.comments ?? apiItem.comments_count ?? 0) || 0,
    comments_list: Array.isArray(apiItem.comments_list) ? apiItem.comments_list : (Array.isArray(apiItem.comments) ? apiItem.comments : []),
    liked_by: Array.isArray(apiItem.liked_by) ? apiItem.liked_by : [],
    liked_by_me: apiItem.liked_by_me === undefined ? undefined : Boolean(apiItem.liked_by_me),
    latest_comments: Array.isArray(apiItem.latest_comments) ? apiItem.latest_comments.slice(0, 2) : [],
  };
};

const stripHtmlToText = (value = '') => cleanRichTextToPlain(value);

const getRelativeTimeLabel = (dateLike) => {
  const d = new Date(dateLike || 0);
  const t = d.getTime();
  if (!Number.isFinite(t) || t <= 0) return '';
  const diffMs = Date.now() - t;
  if (!Number.isFinite(diffMs) || diffMs < 0) return '';
  const sec = Math.floor(diffMs / 1000);
  if (sec < 10) return 'Just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hr${hr === 1 ? '' : 's'} ago`;
  const days = Math.floor(hr / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return d.toLocaleDateString('en-IN');
};

const REEL_TAG_COLORS = {
  Crime: '#ef4444',
  Murder: '#ef4444',
  Accident: '#f97316',
  Politics: '#3b82f6',
  Other: '#14b8a6',
  General: '#16a34a',
};

const getReelVideoUri = (item = {}) => {
  if (typeof item.video === 'string' && item.video.trim()) return item.video.trim();
  if (item.video && typeof item.video.uri === 'string' && item.video.uri.trim()) return item.video.uri.trim();
  if (typeof item.media === 'string' && item.media.trim() && String(item.mediaType || '').toLowerCase() === 'video') {
    return item.media.trim();
  }
  return null;
};

const getReelThumbnailUri = (item = {}) => {
  if (typeof item.thumbnail === 'string' && item.thumbnail.trim()) return item.thumbnail.trim();
  if (typeof item.image === 'string' && item.image.trim()) return item.image.trim();
  if (Array.isArray(item.images) && item.images.length) {
    const first = item.images.find((u) => typeof u === 'string' && u.trim());
    if (first) return first.trim();
  }
  return null;
};

const toReelPostFromNewsItem = (item = {}, currentEmail = '') => {
  const videoUri = getReelVideoUri(item);
  const hasVideo = Boolean(videoUri);
  const createdByEmail = String(item.createdBy || item.created_by || '').trim().toLowerCase();

  const tagBase = String(item.report_type || item.category || item.state || 'General');
  const tag = tagBase;
  const tagColor = REEL_TAG_COLORS[tagBase] || '#16a34a';

  const headline = stripHtmlToText(item.title || item.headline || 'News Update');
  const caption = stripHtmlToText(item.subtitle || item.caption || item.excerpt || item.description || '');
  const fullDescription = stripHtmlToText(item.description || item.fullDescription || caption);

  const locationParts = [item.taluka, item.district, item.state].filter(Boolean).map((v) => String(v).trim()).filter(Boolean);
  const location = String(item.author_seat_name || item.authorSeatName || locationParts.join(', ') || 'India');

  const likes = Number(item.likes || 0);
  const shares = Number(item.shares || 0);

  const likedBy = Array.isArray(item.liked_by) ? item.liked_by : [];
  const liked = Boolean(currentEmail && likedBy.includes(currentEmail));

  const commentsList = Array.isArray(item.comments_list) ? item.comments_list : [];
  const comments = commentsList
    .map((c, idx) => ({
      id: String(c.id || `cmt-${idx + 1}`),
      user: String(c.author || c.author_name || 'User'),
      text: String(c.text || '').trim(),
    }))
    .filter((c) => c.text);

  return {
    id: String(item.id || `reel-${Date.now()}`),
    // ✅ FIX: reel card se profile pe navigate karte waqt bhi userId chahiye
    author_id: item.author_id ?? item.authorId ?? null,
    user: String(item.author_name || item.createdByName || item.createdBy || 'User'),
    avatar: String(item.author_profile_image || item.authorProfileImage || item.createdByProfileImage || item.profile_image || ''),
    verified: Boolean(item.author_has_blue_tick || item.authorHasBlueTick || false),
    author_has_blue_tick: Boolean(item.author_has_blue_tick || item.authorHasBlueTick || false),
    role: String(item.author_role_label || item.authorRoleLabel || item.author_role || item.authorRole || ''),
    location,
    time: String(item.time || getRelativeTimeLabel(item.createdAt || item.date || '')),
    type: hasVideo ? 'video' : (Array.isArray(item.images) && item.images.length ? 'image' : 'image'),
    media: hasVideo ? videoUri : (getReelThumbnailUri(item) || ''),
    thumbnail: getReelThumbnailUri(item),
    image: Array.isArray(item.images) && item.images.length ? item.images[0] : (item.image || ''),
    headline,
    caption,
    fullDescription,
    likes: Number.isFinite(likes) ? likes : 0,
    shares: Number.isFinite(shares) ? shares : 0,
    comments,
    liked,
    bookmarked: Boolean(item.bookmarked),
    tag,
    tagColor,
    status: item.status || 'approved',
    createdAt: item.createdAt || item.date || null,
    createdBy: createdByEmail,
  };
};

const getNewsSortValue = (item = {}) => {
  const createdAtValue = new Date(item.createdAt || item.date || 0).getTime();
  const idValue = Number(String(item.id || '').replace(/\D/g, '')) || 0;
  return Number.isFinite(createdAtValue) && createdAtValue > 0 ? createdAtValue + idValue : idValue;
};

const normalizeUserNewsItems = (items = []) => {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => ({
      id: item.id,
      type: Number(item.type) === 2 ? 2 : 1,
      author_id: item.author_id ?? item.authorId ?? null,
      createdBy: String(item.createdBy || item.created_by || '').trim().toLowerCase(),
      title: cleanRichTextToPlain(item.title || ''),
      description: cleanRichTextToPlain(item.description || item.subtitle || ''),
      subtitle: cleanRichTextToPlain(item.subtitle || ''),
      media: item.media || item.video || null,
      category: item.category || item.state || 'General',
      language: String(item.language || item.lang || item.news_language || '').trim().toLowerCase(),
      mediaType: item.mediaType || 'None',
      useFrame: Boolean(item.useFrame),
      frameTemplate: item.frameTemplate || '',
      frameMerged: Boolean(item.frameMerged),
      musicUrl: item.musicUrl || '',
      musicVolume: item.musicVolume ?? 0.6,
      muteOriginal: Boolean(item.muteOriginal),
      state: item.state || item.category || 'General',
      district: item.district || '',
      taluka: item.taluka || '',
      author_name: item.author_name || item.createdByName || item.createdBy || 'RTI News',
      url: item.url || item.share_url || item.share_link || item.shareUrl || item.public_url || item.canonical_url || item.permalink || item.link || item.image_url || item.media_url || item.image || (Array.isArray(item.images) ? item.images[0] : '') || '',
      author_profile_image: item.author_profile_image || item.authorProfileImage || item.createdByProfileImage || item.profile_image || '',
      author_has_blue_tick: Boolean(item.author_has_blue_tick || item.authorHasBlueTick || item.createdByBlueTick || false),
      author_is_premium: Boolean(item.author_is_premium || item.createdByPremium || false),
      author_is_subscriber: Boolean(item.author_is_subscriber || item.author_is_premium || item.createdBySubscriber || false),
      author_role: item.author_role || item.authorRole || item.createdByRole || '',
      author_role_label: item.author_role_label || item.authorRoleLabel || item.createdByRoleLabel || '',
      author_seat_id: String(item.author_seat_id || item.authorSeatId || item.createdBySeatId || '').trim(),
      author_seat_name: String(item.author_seat_name || item.authorSeatName || item.createdBySeatName || '').trim(),
      liked_by: Array.isArray(item.liked_by) ? item.liked_by : [],
      comments_list: normalizeComments(item.comments_list),
      images: Array.isArray(item.images) ? item.images : [],
      image: Array.isArray(item.images) && item.images.length > 0
        ? item.images[0]
        : (item.image || ''),
      thumbnail: Array.isArray(item.images) && item.images.length > 0
        ? item.images[0]
        : (item.thumbnail || item.image || ''),
      video: item.video || null,
      file: item.file || null,
      date: item.date, createdAt: item.createdAt || item.date,
      status: item.status || 'approved',
      is_expired: item.is_expired,
      expires_at: item.expires_at || item.end_date,
      views: Number(item.views || 0), shares: Number(item.shares || 0),
      likes: Number(item.likes || 0),
      comments: Number(item.comments ?? (Array.isArray(item.comments_list) ? item.comments_list.length : 0)),
    }))
    .sort(() => Math.random() - 0.5);
};

const normalizeEmailValue = (value = '') => String(value || '').trim().toLowerCase();

const sanitizeNewsField = (value = '') => cleanRichTextToPlain(value);

const sanitizeNewsItemUpdates = (updates = {}) => ({
  title: sanitizeNewsField(updates.title),
  subtitle: sanitizeNewsField(updates.subtitle),
  description: sanitizeNewsField(updates.description),
  category: sanitizeNewsField(updates.category),
  state: sanitizeNewsField(updates.state),
  district: sanitizeNewsField(updates.district),
  taluka: sanitizeNewsField(updates.taluka),
});

const canManageNewsItem = (user, item = {}) => {
  const currentEmail = normalizeEmailValue(user?.email);
  if (!currentEmail) return false;
  if (String(user?.role || '').trim().toLowerCase() === 'admin') return true;
  const ownerEmail = normalizeEmailValue(item.createdBy || item.created_by);
  return Boolean(ownerEmail) && ownerEmail === currentEmail;
};

const updateNewsItemInCollection = (items, postId, buildNextItem) => {
  if (!Array.isArray(items) || !items.length) {
    return { items, found: false, changed: false, updatedItem: null };
  }

  let found = false;
  let changed = false;
  let updatedItem = null;

  const nextItems = items.map((item) => {
    if (String(item?.id || '').trim() !== postId) return item;
    found = true;
    const nextItem = buildNextItem(item);
    if (nextItem !== item) changed = true;
    updatedItem = nextItem;
    return nextItem;
  });

  return {
    items: found ? nextItems : items,
    found,
    changed,
    updatedItem,
  };
};

const removeNewsItemFromCollection = (items, postId) => {
  if (!Array.isArray(items) || !items.length) {
    return { items, found: false, changed: false };
  }

  const nextItems = items.filter((item) => String(item?.id || '').trim() !== postId);
  const found = nextItems.length !== items.length;

  return {
    items: found ? nextItems : items,
    found,
    changed: found,
  };
};

const clearNewsItemEngagement = async (postId) => {
  const normalizedPostId = String(postId || '').trim();
  if (!normalizedPostId) return;

  if (Platform.OS === 'web') {
    const state = await readEngagementFallback();
    const existingComments = Array.isArray(state.commentsByPost?.[normalizedPostId])
      ? state.commentsByPost[normalizedPostId]
      : [];

    existingComments.forEach((comment) => {
      const commentId = String(comment?.id || '').trim();
      if (commentId && state.commentLikesById?.[commentId]) {
        delete state.commentLikesById[commentId];
      }
    });

    delete state.likesByPost[normalizedPostId];
    delete state.sharesByPost[normalizedPostId];
    delete state.viewsByPost[normalizedPostId];
    delete state.commentsByPost[normalizedPostId];
    delete state.bookmarksByPost[normalizedPostId];

    await writeEngagementFallback(state);
    return;
  }

  const db = await getEngagementDb();
  if (!db) return;

  const commentRows = await db.getAllAsync(
    'SELECT id FROM post_comments WHERE post_id = ?',
    normalizedPostId
  );
  const commentIds = (commentRows || [])
    .map((row) => Number(row?.id))
    .filter((id) => Number.isFinite(id) && id > 0);

  if (commentIds.length) {
    const placeholders = commentIds.map(() => '?').join(',');
    await db.runAsync(
      `DELETE FROM comment_likes WHERE comment_id IN (${placeholders})`,
      commentIds
    );
  }

  await db.runAsync('DELETE FROM post_likes WHERE post_id = ?', normalizedPostId);
  await db.runAsync('DELETE FROM post_bookmarks WHERE post_id = ?', normalizedPostId);
  await db.runAsync('DELETE FROM post_shares WHERE post_id = ?', normalizedPostId);
  await db.runAsync('DELETE FROM post_views WHERE post_id = ?', normalizedPostId);
  await db.runAsync('DELETE FROM post_comments WHERE post_id = ?', normalizedPostId);
};

const normalizeEPapers = (items = []) => {
  const src = Array.isArray(items) && items.length ? items : defaultEPapers;
  return src
    .map((item, i) => ({
      id: item.id || `epaper-${i + 1}`,
      title: item.title || `e-Paper ${i + 1}`,
      description: item.description || '',
      pdf_file: item.pdf_file || '',
      publish_date: item.publish_date || item.date || item.createdAt?.slice(0, 10) || '2026-03-24',
      createdAt: item.createdAt || item.publish_date || item.date || '2026-03-24',
      createdBy: item.createdBy || '',
      state: item.state || '',
      status: item.status || 'approved',
      mediaType: item.mediaType || 'None',
      useFrame: Boolean(item.useFrame),
      frameTemplate: item.frameTemplate || '',
      musicUrl: item.musicUrl || '',
      musicVolume: item.musicVolume ?? 0.6,
      muteOriginal: Boolean(item.muteOriginal),
      images: Array.isArray(item.images) ? item.images : [],
      video: item.video || null,
      views: Number(item.views || 0),
      downloads: Number(item.downloads || 0),
    }))
    .sort((a, b) => new Date(b.createdAt || b.publish_date || 0) - new Date(a.createdAt || a.publish_date || 0));
};

const normalizeStreams = (items = []) => {
  const src = Array.isArray(items) && items.length ? items : [];
  return src.map((item, i) => {
    const status = (item.status || 'upcoming').toLowerCase();
    const streamUrl = item.stream_url || item.youtube_link || '';
    return {
      id: item.id || `stream-${i + 1}`,
      stream_title: item.stream_title || 'Live Stream',
      stream_url: streamUrl,
      ingest_url: item.ingest_url || '',
      stream_key: item.stream_key || '',
      status,
    };
  });
};
const normalizeCertifications = (items = []) => {
  const src = Array.isArray(items) && items.length ? items : defaultCertifications;
  return src.map((item, i) => ({
    id: item.id || item.quiz_type_id || item.quizTypeId || `cert-${i + 1}`,
    quiz_type_id: item.quiz_type_id || item.quizTypeId || item.id || null,
    quiz_title: item.quiz_title || item.quiz_id || `Quiz ${i + 1}`,
    // ✅ FIX (root cause of "certificate not generating after pass"): quiz_type
    // pehle yahan copy hi nahi hota tha, isliye AttemptQuizScreen tak quiz.quiz_type
    // hamesha undefined pahunchta tha aur certificate ka isExamQuiz check hamesha
    // false ban jaata tha — chahe quiz asal me "exam" type ka hi kyun na ho.
    quiz_type: item.quiz_type || null,
    questions: Array.isArray(item.questions) ? item.questions : [],
    score: item.score ?? null,
    result_type: item.result_type || (item.result === 'Passed' ? 'Pass' : item.result === 'Retry' ? 'Fail' : null),
    certificate_file: item.certificate_file || null,
    local_certificate_path: item.local_certificate_path || null,
    certificate_number: item.certificate_number || null,
    user_name: item.user_name || '',
    issued_at: item.issued_at || item.date || null,
    attempts: Number(item.attempts || 0),
    downloads: Number(item.downloads || 0),
  }));
};
const normalizeNotifications = (items = []) => {
  const src = Array.isArray(items) && items.length ? items : defaultNotifications;
  return src.map((item, i) => ({
    id: item.id || `notif-${i + 1}`,
    title: item.title || 'Notification',
    message: item.message || '',
    date: item.date || '2026-03-24',
    status: item.status || 'Unread',
    type: item.type || '',   // 👈 NEW
    submission_id: item.submission_id || '',    // 👈 NEW
  }));
};

const normalizeSettings = (s = {}) => ({
  language: s.language || defaultSettings.language,
  // 🔒 settings me raw password kabhi save nahi hota
  password: defaultSettings.password,
});

const normalizeStateKey = (state = '') => String(state || '').trim().toLowerCase();

// ✅ FIX (Issue #2): seat ab STATE ke bajaye poori TALUKA (state+district+taluka)
// ke level par lock hogi — Mumbai/Borivali ke liye alag lock, Pune/Kothrud ke liye alag.
const normalizeTalukaKey = (state = '', district = '', taluka = '') =>
  [state, district, taluka].map((v) => String(v || '').trim().toLowerCase()).join('|');

const UNLIMITED_SEAT_IDS = [];

// ✅ NEW: admin ne is particular plan ko kis level par banaya hai (state /
// state+district / state+district+taluka) — usi level par seat lock hogi
const getPlanSeatScopeKey = (plan, fallbackUser = null) => {
  const state = String(plan?.state || fallbackUser?.state || '').trim().toLowerCase();
  const district = String(plan?.district || '').trim().toLowerCase();
  const taluka = String(plan?.taluka || '').trim().toLowerCase();
  // ✅ NEW: Village-level plans bhi ab apni location par hi lock honge
  // (pehle village tha hi nahi, isliye village-level seat kabhi kisi
  // specific village se lock nahi hoti thi)
  const village = String(plan?.village || '').trim().toLowerCase();

  if (village) return `village|${state}|${district}|${taluka}|${village}`;
  if (taluka) return `taluka|${state}|${district}|${taluka}`;
  if (district) return `district|${state}|${district}`;
  if (state) return `state|${state}`;
  return ''; // plan me koi location hi nahi -> lock mat lagao
};

// ✅ NEW: kisi seat/role ke liye us user ko dikhne wala matching plan dhundta hai,
// taaki us plan ke apne state/district/taluka se scope decide ho sake
const findPlanForSeat = (seatId, user) => {
  const roleIdRaw = Object.keys(PLAN_ROLE_ID_TO_SEAT_ID)
    .find((key) => PLAN_ROLE_ID_TO_SEAT_ID[key] === seatId);
  if (!roleIdRaw) return null;
  return cachedBackendPlans.find((p) => {
    const planRoleIds = String(p.role_id_raw || '').split(',').map((id) => id.trim());
    return planRoleIds.includes(roleIdRaw) && planMatchesUserLocation(p, user);
  }) || null;
};

const getStateSeatRole = (seatRoleId = '') =>
  STATE_SEAT_ROLES.find((r) => r.id === seatRoleId) || null;

const normalizeStateSeat = (seat = null) => {
  if (!seat || typeof seat !== 'object') return null;
  const state = String(seat.state || '').trim();
  const seat_id = String(seat.seat_id || '').trim();
  if (!state || !seat_id) return null;
  const role = getStateSeatRole(seat_id);
  return {
    state,
    district: String(seat.district || '').trim(),
    taluka: String(seat.taluka || '').trim(),
    village: String(seat.village || '').trim(), // ✅ NEW
    seat_id,
    seat_name: String(seat.seat_name || role?.name || '').trim(),
    assigned_at: seat.assigned_at || null,
    plan_id: String(seat.plan_id || '').trim(),
  };
};

const getStateSeatAllocationsFromStorage = async () => {
  const raw = await AsyncStorage.getItem(STATE_SEATS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const normalizePaymentHistory = (items = []) => {
  const src = Array.isArray(items) ? items : [];
  return src.map((item, i) => ({
    order_id: item.order_id || `ORD_${i + 1}`,
    payment_id: item.payment_id || '',
    amount: Number(item.amount || 0),
    status: item.status || 'pending',
    date: item.date || '2026-03-24',
    plan_id: item.plan_id || '',
    plan_name: item.plan_name || '',
    module: item.module || 'role',
    signature: item.signature || '',
    gateway_order_id: item.gateway_order_id || item.razorpay_order_id || '',
  }));
};

const isPremiumPlan = (plan) => {
  if (!plan) return false;
  // Backend ka asli flag sabse upar: sirf is_premium plan hi "Premium" hai
  if (plan?.is_premium === true || plan?.is_premium === 1 || plan?.is_premium === '1' || String(plan?.is_premium).toLowerCase() === 'true') return true;
  if (plan?.has_blue_tick === true || plan?.has_blue_tick === 1 || plan?.has_blue_tick === '1' || String(plan?.has_blue_tick).toLowerCase() === 'true') return true;
  if (plan?.blue_tick === true || plan?.blue_tick === 1 || plan?.blue_tick === '1' || String(plan?.blue_tick).toLowerCase() === 'true') return true;

  const planName = String(plan?.plan_name || plan?.name || plan?.title || '')
    .trim().replace(/\s+/g, ' ').toLowerCase();
  const planId = String(plan?.plan_id || plan?.id || '').trim().toLowerCase();
  return (
    planName === 'premium' ||
    planName === 'premium plan' ||
    planName === 'premium access' ||
    planName.includes('premium') ||
    planId === 'plan-premium' ||
    planId.includes('premium')
  );
};
const getRoleSubscriptionPlan = (user = {}) => (
  user?.subscription_plan || user?.active_plan || user?.role_subscription_plan || user?.subscription || null
);
const hasBlueTick = (user = {}) => {
  if (!user) return false;
  // A locally known expiry wins over an old cached/server flag, so a badge
  // cannot remain visible after the subscription has ended.
  const plan = getRoleSubscriptionPlan(user);
  const expiresAt = plan?.expires_at || plan?.expiry || plan?.end_date;
  if (expiresAt && isExpiredValue(expiresAt)) return false;

  // 1. Explicit server flag (if true)
  const serverFlag = user.has_blue_tick ?? user.is_blue_tick ?? user.blue_tick ?? user.author_has_blue_tick ?? user.authorHasBlueTick;
  if (serverFlag === true || serverFlag === 1 || serverFlag === '1' || serverFlag === 'true') {
    return true;
  }

  // 2. User has an active Premium plan
  const hasCurrentPlan = Boolean(plan && (plan.plan_id || plan.id || plan.plan_name || plan.name || plan.title));
  if (hasCurrentPlan && isPremiumPlan(plan) && hasActiveSubscription(user)) {
    return true;
  }

  // 3. User object has premium flags / role_label from backend
  const isPremiumUser = Boolean(
    user.is_premium ||
    user.author_is_premium ||
    user.is_premium_user ||
    user.premium ||
    (plan && isPremiumPlan(plan)) ||
    hasPremiumAccess(user) ||
    String(user.role || '').toLowerCase() === 'premium' ||
    String(user.role_label || user.author_role_label || '').toLowerCase().includes('premium') ||
    String(user.subscription_type || '').toLowerCase().includes('premium') ||
    String(plan?.plan_name || plan?.name || '').toLowerCase().includes('premium')
  );
  if (isPremiumUser && user.is_subscriber !== false && user.is_subscribed !== false) {
    return true;
  }

  return false;
};

// ✅ NEW: Seat/Designation walo ko badge nahi, lekin Blue-Tick-jaise features
// chahiye (spec point 7). Badge dikhane ke liye hamesha hasBlueTick() use karo,
// feature-access (jahan bhi "blue tick users ko ye milta hai" wala gate ho)
// ke liye ye wala use karo.
const hasBlueTickFeatures = (user = {}) => {
  if (!user) return false;
  const hasActiveSeat = Boolean(user.state_seat?.seat_id) && Boolean(user.is_subscribed);
  return Boolean(hasBlueTick(user) || hasActiveSeat);
};
const hasPremiumAccess = (user = {}) => {
  if (!user) return false;
  return isPremiumPlan(user.subscription_plan) || String(user.subscription_type || '').toLowerCase() === 'premium';
};

// Expiry value kabhi date-only ("2026-12-31") aata hai, kabhi full datetime
// ("2026-12-31T10:00:00Z" / "2026-12-31 10:00:00"). Date-only ko din ke END tak valid maano,
// datetime ko exact time par. Pehle sab par "T23:59:59" jod diya jaata tha — datetime par
// date invalid ho jaati thi aur plan kabhi expire hua nahi maana jaata tha.
const parseExpiryMs = (value) => {
  if (value === undefined || value === null || value === '') return NaN;
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return new Date(`${str}T23:59:59`).getTime();
  return new Date(str.includes(' ') && !str.includes('T') ? str.replace(' ', 'T') : str).getTime();
};
const isExpiredValue = (value) => {
  const t = parseExpiryMs(value);
  return Number.isFinite(t) && Date.now() > t;
};

const hasActiveSubscription = (user = {}) => {
  if (!user) return false;
  const plan = getRoleSubscriptionPlan(user);
  const expiresAt = plan?.expires_at || plan?.expiry || plan?.end_date;
  if (expiresAt && isExpiredValue(expiresAt)) return false;
  const explicitSub = user.is_subscribed ?? user.is_subscriber ?? user.author_is_subscribed ?? user.author_is_subscriber;
  if (explicitSub !== undefined) return Boolean(explicitSub);
  // Public profile/news responses may provide the active plan but omit the
  // private `is_subscribed` flag. Respect an active server plan in that case.
  const planStatus = String(plan?.status || plan?.subscription_status || '').trim().toLowerCase();
  if (plan && !['cancelled', 'canceled', 'expired', 'inactive', 'failed'].includes(planStatus)) return true;
  // Legacy fallback: sirf RECENT ROLE payment ko maano (ads/ecom/quiz payment ya bahut purani
  // payment se user hamesha "subscribed" nahi banna chahiye).
  const history = Array.isArray(user.payment_history) ? user.payment_history : [];
  const yearAgo = Date.now() - 366 * 24 * 60 * 60 * 1000;
  if (history.some((h) => {
    if (String(h.status || '').toLowerCase() !== 'success') return false;
    const mod = String(h.module || 'role').toLowerCase();
    if (mod !== 'role') return false;
    const t = new Date(h.date || 0).getTime();
    return Number.isFinite(t) && t >= yearAgo;
  })) return true;
  return false;
};
// ✅ NEW: Kya is user ka role/plan ABHI active hai? (news card pe plan/role pill dikhane ke liye)
// Plan expire / cancel ho gaya ho to false -> koi bhi plan ka naam / tier UI me nahi dikhna chahiye.
const hasActiveRolePlan = (user = {}) => {
  if (!user || typeof user !== 'object') return false;
  const plan = getRoleSubscriptionPlan(user);
  if (plan) {
    const planStatus = String(plan?.status || plan?.subscription_status || '').trim().toLowerCase();
    if (['cancelled', 'canceled', 'expired', 'inactive', 'failed', 'refunded'].includes(planStatus)) return false;
    return hasActiveSubscription(user);
  }
  // User ke paas premium / subscriber flags hain to plan active maano
  if (user.is_premium || user.author_is_premium || user.is_subscriber || user.author_is_subscriber || user.is_subscribed) {
    return true;
  }
  // Plan object nahi mila: seat holder tabhi active jab server ne is_subscribed true bheja ho
  return Boolean(user.state_seat?.seat_id) && (user.is_subscribed === true || user.is_subscribed === 1 || user.is_subscribed === '1');
};
// Quiz subscription ab sirf expiry-date se nahi, balki bache hue "quiz count" se bhi
// gate hoti hai — jaise hi remaining count 0 ho jaata hai, expiry valid hone ke bawajood
// user ko dobara subscription lena padta hai. `quiz_subscription_remaining_count` undefined
// hone par (purane/legacy users) backward-compatible rehte hue sirf expiry check hota hai.
const hasActiveQuizSubscription = (user = {}) => {
  if (!user) return false;
  const expiry = user.quiz_subscription_expiry;
  if (!expiry) return false;
  if (!(new Date(expiry) > new Date())) return false;
  const remaining = user.quiz_subscription_remaining_count;
  if (remaining === undefined || remaining === null) return true; // legacy: no count tracked, unlimited till expiry
  return Number(remaining) > 0;
};

const getQuizSubscriptionRemainingCount = (user = {}) => {
  if (!user) return 0;
  if (!hasActiveQuizSubscription(user)) return 0;
  const remaining = user.quiz_subscription_remaining_count;
  return remaining === undefined || remaining === null ? null : Number(remaining); // null = unlimited (legacy)
};

// ✅ NEW: Ecom (Sell page) subscription active hai ya nahi — user.ecome_subscription
// + user.ecome_credits ki expiry check karta hai (getCreditExpiryState defined neeche,
// isliye ye function file me neeche declare hone ke baad hi use hoga — JS hoisting ke
// through call time par koi dikkat nahi aati kyunki dono `const` hain lekin function
// tabhi call hote hain jab actual gate check ho, tab tak dono declare ho chuke hote hain).
const hasActiveEcomSubscription = (user = {}) => {
  if (!user) return false;
  const state = getCreditExpiryState(user.ecome_credits, user.ecome_subscription);
  if (!state.subscription || state.expired) return false;
  return Number(state.credits) > 0; // 🔢 credits 0 ho gaye to bhi inactive
};

// ✅ NEW: Ads subscription — same dual condition: credits khatam YA date khatam, dono se expire hoga.
const hasActiveAdSubscription = (user = {}) => {
  if (!user) return false;
  const state = getCreditExpiryState(user.ad_credits, user.ad_subscription);
  if (!state.subscription || state.expired) return false;
  return Number(state.credits) > 0;
};
const normalizeEmailList = (items = []) => (
  Array.from(new Set(
    (Array.isArray(items) ? items : [])
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean)
  ))
);

const CREDIT_VALIDITY_DAYS = 30;

// ✅ Web/other device pe kiya purchase is device pe laane ke liye (backend /my-subscriptions se)
let lastCreditSyncAt = 0;
// Blocked-users list ek hi load me 2-3 baar mangi jaati thi (news + ads). Ab 30 sec tak ek hi network call.
let blockedUsersCache = { at: 0, promise: null };
const BLOCKED_USERS_TTL_MS = 30000;
const pickNum = (...vals) => {
  for (const v of vals) {
    if (v !== undefined && v !== null && v !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
};
const detectSubType = (s = {}) => {
  const t = String(s.type || s.category || s.subscription_type || s.plan_type || s.module || '').toLowerCase().trim();
  if (t.includes('quiz') || t.includes('certif') || t.includes('exam')) return 'quiz';
  const tn = t.replace(/[^a-z]/g, '');
  if (tn.includes('ecom')) return 'ecom';
  if (s.ecom_sub_id || s.ecom_subscription_id) return 'ecom';
  if (/^(ads?|advert\w*|adsubscription|adssubscription)$/.test(tn)) return 'ads';
  return null;
};
const isBackendSubActive = (s = {}) => {
  const status = String(s.status || '').toLowerCase();
  const paid = Number(s.payment_status) === 1 || status === 'active';
  if (!paid) return false;
  const exp = s.expires_at || s.expiry || s.end_date;
  if (exp) {
    const t = new Date(`${String(exp).slice(0, 10)}T23:59:59`).getTime();
    if (Number.isFinite(t) && Date.now() > t) return false;
  }
  return true;
};

const addDaysToDateString = (dateValue, days = CREDIT_VALIDITY_DAYS) => {
  const base = dateValue ? new Date(dateValue) : new Date();
  const safeBase = Number.isFinite(base.getTime()) ? base : new Date();
  safeBase.setDate(safeBase.getDate() + Number(days || CREDIT_VALIDITY_DAYS));
  return safeBase.toISOString().slice(0, 10);
};

const getCreditExpiryState = (credits = 0, subscription = null) => {
  const plan = subscription && typeof subscription === 'object' ? subscription : null;
  const expiresAt = plan?.expires_at || (plan?.purchased_at ? addDaysToDateString(plan.purchased_at) : '');
  const expiresTime = expiresAt ? new Date(`${expiresAt}T23:59:59`).getTime() : 0;
  const expired = Boolean(expiresTime && Date.now() > expiresTime);
  const normalizedPlan = plan ? { ...plan, expires_at: expiresAt, validity_days: Number(plan.validity_days || CREDIT_VALIDITY_DAYS) } : null;

  if (!expired) {
    return {
      credits: Number(credits || 0),
      subscription: normalizedPlan,
      expired: false,
      expires_at: expiresAt,
    };
  }

  return {
    credits: 0,
    subscription: normalizedPlan ? { ...normalizedPlan, status: 'expired', expired_at: expiresAt } : null,
    expired: true,
    expires_at: expiresAt,
  };
};

const normalizeUser = (user = {}) => {
  const referralCount = Number(user.referral_count || 0);
  const savedPlan = normalizeSubscriptionPlan(user.subscription_plan);
  const role = user.role || getRoleFromPlanId(savedPlan?.plan_id) || 'free';
  // ✅ FIX: is_subscribed pehle hi derive kar lo (role ke basis par bhi), taaki
  // has_blue_tick isse sahi tarah compute ho sake — nahi to raw user.is_subscribed
  // missing hone par premium user ko bhi blue tick nahi milta tha.
  const isSubscribed = user.is_subscribed !== undefined
    ? Boolean(user.is_subscribed)
    : role !== 'free';
  const normalizedMobile = normalizeIndianMobileNumber(user.mobile || user.mobile_number || user.contact_number || '');
  const normalizedMobileNumber = normalizeIndianMobileNumber(user.mobile_number || user.mobile || user.contact_number || '');

  // 🔒 Raw password kabhi save nahi hota: plain password aaye to salted verifier me badal do,
  // warna pehle se saved verifier hi rakho (offline mobile-number login ke liye).
  const plainPassword = typeof user.password === 'string' ? user.password : '';
  const passwordVerifier = plainPassword
    ? makePasswordVerifier(plainPassword)
    : (typeof user.password_verifier === 'string' ? user.password_verifier : '');

  return {
    ...user,
    password: undefined,
    password_verifier: passwordVerifier,
    // ✅ FIX: email hamesha lowercase save hogi
    id: user.id ?? user.user_id ?? null,
    email: user.email ? user.email.trim().toLowerCase() : '',
    name: user.name || '',
    mobile: normalizedMobile,
    contact_number: user.contact_number || user.mobile_number || user.mobile || '',
    phone_number: user.phone_number || '',
    mobile_number: normalizedMobileNumber,
    state: user.state || '',
    district: user.district || '',
    taluka: user.taluka || '',
    location_complete: user.location_complete !== undefined ? user.location_complete : false,
    state_seat: normalizeStateSeat(user.state_seat),
    subscription_type: user.subscription_type || role || 'free',
    role,
    role_label: getRoleLabel(role),
    // ✅ FIX: raw user.role/user.is_subscribed ki jagah derived role + isSubscribed
    // pass karo, taaki premium subscription lete hi blue tick turant milna shuru ho.
    // Backend ne flag bheja ho to wahi rakho; nahi bheja to plan se compute karo
    // (purana cached flag compute me shamil nahi hoga — warna tick hamesha sticky rehta tha).
    has_blue_tick: (() => {
      const { has_blue_tick: _hb, is_blue_tick: _ib, blue_tick: _bt, ...userNoFlag } = user;
      const explicit = [_hb, _ib, _bt].some((v) => v !== undefined && v !== null && v !== '');
      return explicit
        ? hasBlueTick(user)
        : hasBlueTick({ ...userNoFlag, role, is_subscribed: isSubscribed });
    })(),
    is_subscribed: isSubscribed,
    village: user.village || '',
    bio: user.bio || '',
    profile_image: user.profile_image || '',
    pending_phone: user.pending_phone ?? null,
    pending_bio: user.pending_bio ?? null,
    profile_update_status: user.profile_update_status ?? null,
    pending_profile_image: user.pending_profile_image ?? null,
    pending_profile_image_url: user.pending_profile_image_url ?? null,
    profile_image_change_count: Number(user.profile_image_change_count ?? 0) || 0,
    profile_edit_count: Number(user.profile_edit_count ?? 0) || 0,
    id_card: user.id_card || '',
    appointment_letter: user.appointment_letter || '',
    my_referral_code: isSubscribed ? (user.my_referral_code || '') : '',
    referred_by: user.referred_by || '',
    referral_code_used: user.referral_code_used || '',
    referral_count: referralCount,
    referral_qualified: Boolean(user.referral_qualified),
    referral_qualified_at: user.referral_qualified_at || '',
    referral_bonus_paid: Boolean(user.referral_bonus_paid),
    valid_referrals: Array.isArray(user.valid_referrals) ? user.valid_referrals : [],
    referral_bonus_milestones: Array.isArray(user.referral_bonus_milestones) ? user.referral_bonus_milestones : [],
    followers: normalizeEmailList(user.followers),
    following: normalizeEmailList(user.following),
    rank: calculateRank(referralCount),
    join_date: user.join_date || new Date().toISOString().slice(0, 10),
    wallet_transactions: normalizeWalletTransactions(user.wallet_transactions),
    withdraw_requests: normalizeWithdrawRequests(user.withdraw_requests),
    subscription_plan: savedPlan,
    payment_history: normalizePaymentHistory(user.payment_history),
    settings: normalizeSettings(user.settings),
    ad_credits: Number(user.ad_credits ?? 0),
    ad_subscription: user.ad_subscription || null,
    ads: Array.isArray(user.ads) ? user.ads : [],
    ecome_credits: Number(user.ecome_credits ?? 0),
    // Last-known `free_posts_remaining` from POST /news (display-only hint). null = unknown/subscriber.
    free_news_credits: user.free_news_credits == null ? null : Number(user.free_news_credits),
    ecome_subscription: user.ecome_subscription || null,
    ecome_listings: Array.isArray(user.ecome_listings) ? user.ecome_listings : [],
    ecome_enquiries: Array.isArray(user.ecome_enquiries) ? user.ecome_enquiries : [],
    farming_listings: Array.isArray(user.farming_listings) ? user.farming_listings : [],
    farming_enquiries: Array.isArray(user.farming_enquiries) ? user.farming_enquiries : [],
    farming_purchases: Array.isArray(user.farming_purchases) ? user.farming_purchases : [],
    farming_sell_offers: Array.isArray(user.farming_sell_offers) ? user.farming_sell_offers : [],
    farming_price_feedback: Array.isArray(user.farming_price_feedback) ? user.farming_price_feedback : [],
  };
};

// ─── Storage Helpers & In-Memory Fast Cache ─────────────────────────────────

// ✅ SPEED: In-memory cache for user records to eliminate redundant disk reads/JSON.parse (0ms)
let _cachedUsers = null;
let _cachedUsersTime = 0;
let _cachedCurrentUser = null;
let _cachedCurrentEmail = null;
let _cachedCurrentTime = 0;

const invalidateUserCache = () => {
  _cachedUsers = null;
  _cachedUsersTime = 0;
  _cachedCurrentUser = null;
  _cachedCurrentEmail = null;
  _cachedCurrentTime = 0;
};

// ✅ FIX: getUsersFromStorage mein email normalize karo
const hasLegacyPlainPassword = (u) =>
  Boolean(u && ((typeof u.password === 'string' && u.password) ||
    (u.settings && typeof u.settings.password === 'string' && u.settings.password)));

const getUsersFromStorage = async () => {
  if (_cachedUsers && (Date.now() - _cachedUsersTime < 8000)) {
    return _cachedUsers;
  }
  purgeLegacySensitiveStorage();
  const data = await AsyncStorage.getItem(USERS_KEY);
  const rawUsers = data ? JSON.parse(data) : [];
  const needsMigration = rawUsers.some(hasLegacyPlainPassword);
  const users = rawUsers.map((u) => normalizeUser({
    ...u,
    // ✅ Purane users jinka email uppercase tha, unhe bhi fix karo
    email: u.email ? u.email.trim().toLowerCase() : u.email,
  }));
  // 🔒 Purane saved users: raw password -> verifier me badal kar ek baar wapas save karo (login chalta rahega)
  if (needsMigration) {
    try { await AsyncStorage.setItem(USERS_KEY, JSON.stringify(users)); }
    catch (e) { console.warn('[UserStore] password migration write failed:', e?.message); }
  }
  _cachedUsers = users;
  _cachedUsersTime = Date.now();
  return users;
};

// ─── Network Helper ───────────────────────────────────────────────────────────

const getLevelFromCurrentUser = (user, currentUser, usersByEmail) => {
  if (!currentUser || !user?.email) return '-';
  if (user.email === currentUser.email) return '0';
  let level = 1;
  let cursor = user.referred_by;
  const visited = new Set();
  while (cursor && !visited.has(cursor)) {
    if (cursor === currentUser.email) return String(level);
    visited.add(cursor);
    const parent = usersByEmail.get(cursor);
    cursor = parent?.referred_by || '';
    level += 1;
  }
  return user.referred_by ? 'Linked' : 'Direct';
};

const recordQualifyingTransaction = async ({ buyerEmail, amount, packageType = 'subscription', transactionId, isRenewal = false }) => {
  // ✅ FIX: commission ab sirf backend (role + ads + ecom) se banta hai. Local AsyncStorage
  // commission band — warna UI me server se alag/fake commission dikhta tha.
  return { ok: true, credited: false };
  // ✅ Commission sirf ROLE subscription purchase par — quiz / ecommerce / ads par nahi
  if (packageType !== 'subscription') return { ok: true, credited: false };
  const normalizedEmail = String(buyerEmail || '').trim().toLowerCase();
  if (!normalizedEmail || !amount) return { ok: false, credited: false };

  const users = await getUsersFromStorage();
  const usersByEmail = new Map(users.map((u) => [String(u.email || '').trim().toLowerCase(), u]));
  const buyer = usersByEmail.get(normalizedEmail);
  if (!buyer) return { ok: true, credited: false };

  const today = new Date().toISOString().slice(0, 10);
  const updates = new Map(); // email -> partial update object
  let cursorEmail = String(buyer.referred_by || '').trim().toLowerCase();
  let creditedAny = false;

  for (const { level, rate } of COMMISSION_LEVELS) {
    if (!cursorEmail || !usersByEmail.has(cursorEmail)) break;
    const ancestor = usersByEmail.get(cursorEmail);

    if (isCommissionEligible(ancestor)) {
      const commissionAmount = Math.round(Number(amount) * rate * 100) / 100;
      const ledgerEntry = {
        id: `ledger-${Date.now()}-L${level}`,
        referrer_id: ancestor.email,
        referred_user_id: normalizedEmail,
        level,
        package_type: packageType,
        transaction_id: transactionId || `TXN-${Date.now()}`,
        purchase_date: today,
        is_renewal: isRenewal,
        eligible_amount: amount,
        commission_rate: rate,
        commission_amount: commissionAmount,
        status: 'approved', // Admin verification flow backend me lagega
      };
      const walletTxn = {
        id: `txn-comm-${Date.now()}-L${level}`,
        amount: commissionAmount,
        type: 'credit',
        source: isRenewal ? `referral_commission_renewal_L${level}` : `referral_commission_L${level}`,
        date: today,
      };
      const existing = updates.get(cursorEmail) || {
        commission_ledger: Array.isArray(ancestor.commission_ledger) ? ancestor.commission_ledger : [],
        wallet_transactions: normalizeWalletTransactions(ancestor.wallet_transactions),
        total_commission: Number(ancestor.total_commission || 0),
      };
      existing.commission_ledger = [ledgerEntry, ...existing.commission_ledger];
      existing.wallet_transactions = [walletTxn, ...existing.wallet_transactions];
      existing.total_commission += commissionAmount;
      updates.set(cursorEmail, existing);
      creditedAny = true;
    }
    cursorEmail = String(ancestor.referred_by || '').trim().toLowerCase();
  }

  if (!creditedAny) return { ok: true, credited: false };

  const updatedUsers = users.map((user) => {
    const email = String(user.email || '').trim().toLowerCase();
    const upd = updates.get(email);
    if (!upd) return user;
    return normalizeUser({ ...user, ...upd });
  });

  await AsyncStorage.setItem(USERS_KEY, JSON.stringify(updatedUsers));
  return { ok: true, credited: true };
};


// ─── Certificate SVG Builder ──────────────────────────────────────────────────

const escapeXml = (value = '') =>
  String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

// ✅ Certificate par Score + User ID (preview screen jaisa hi logic)
const getCertScoreLabel = (item = {}) => {
  const info = getScoreText(item || {});
  return info.full || `${Number(item?.percentage ?? item?.score ?? 0) || 0}%`;
};
const getCertUserIdLabel = (user = {}, item = {}) => {
  const direct = user?.member_id || user?.memberId || user?.id_number || item?.member_id || item?.user_member_id;
  if (direct) return String(direct);
  const email = user?.email || item?.user_email || '';
  if (email) return generateMemberId(email);
  const id = user?.id ?? user?.user_id ?? item?.user_id;
  return id != null && id !== '' ? `#${id}` : 'N/A';
};

const buildCertificateSvg = ({
  userName, quizTitle, score, resultType, issueDate,
  certificateNumber, photoUri, email, village, contactNumber,
  scoreText, userIdText,
}) => {
  const safePhoto = photoUri && !String(photoUri).startsWith('blob:') ? escapeXml(photoUri) : '';
  const nameFontSize = getAwardeeFontSize(userName, 44); // ✅ lamba naam chota font, ek line me fit
  const photoMarkup = safePhoto
    ? `<image href="${safePhoto}" x="1088" y="650" width="170" height="210" preserveAspectRatio="xMidYMid slice" clip-path="url(#photoClip)" />`
    : `<rect x="1088" y="650" width="170" height="210" rx="10" fill="#E5E7EB" /><text x="1173" y="760" text-anchor="middle" fill="#6B7280" font-size="24" font-weight="700">PHOTO</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="1400" height="990" viewBox="0 0 1400 990" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#c8a94a"/><stop offset="50%" stop-color="#f0d080"/><stop offset="100%" stop-color="#c8a94a"/>
    </linearGradient>
    <clipPath id="photoClip"><rect x="1088" y="650" width="170" height="210" rx="10" /></clipPath>
  </defs>
  <rect width="1400" height="990" fill="#e8d5a3"/>
  <rect x="20" y="20" width="1360" height="950" fill="#f5efe0" stroke="#c8a94a" stroke-width="8"/>
  <rect x="34" y="34" width="1332" height="922" fill="#fdfaf3" stroke="#c8a94a" stroke-width="3"/>
  <text x="120" y="105" fill="#003399" font-size="34" font-weight="900">BhaRTIya VOICE</text>
  <text x="120" y="130" fill="#555555" font-size="13">RNI/MAH/MUL/66399</text>
  <circle cx="700" cy="96" r="48" fill="#fff8e1" stroke="#c8a94a" stroke-width="4"/>
  <text x="700" y="105" text-anchor="middle" fill="#003399" font-size="14" font-weight="900">BHARTIYA VOICE</text>
  <text x="700" y="120" text-anchor="middle" fill="#cc0000" font-size="7" font-weight="700">ALL INDIA RTI NEWS NETWORK</text>
  <rect x="1115" y="68" width="170" height="48" rx="5" fill="#003399"/>
  <text x="1200" y="97" text-anchor="middle" fill="#FFFFFF" font-size="13" font-weight="700">All India RTI News Network</text>
  <text x="1110" y="132" fill="#555555" font-size="13">UDYAM-MH-29-0022246</text>
  <rect x="34" y="155" width="1332" height="58" fill="#cc0000"/>
  <text x="700" y="193" text-anchor="middle" fill="#FFFFFF" font-size="34" font-weight="900">Bhartiya Mahiti Adhikar</text>
  <text x="700" y="238" text-anchor="middle" fill="#333333" font-size="16">News Paper Published in Marathi, Hindi &amp; English language</text>
  <text x="700" y="260" text-anchor="middle" fill="#333333" font-size="16"><tspan font-weight="700">Hon. Mr. Shoukat Abdulkalam Naikwadi </tspan>Chief Editor</text>
  <rect x="450" y="290" width="500" height="62" rx="6" fill="url(#gold)" stroke="#8b6914" stroke-width="2"/>
  <text x="700" y="331" text-anchor="middle" fill="#4a2800" font-size="28">Certificate <tspan font-style="italic">of</tspan> <tspan font-weight="900">Excellence</tspan></text>
  <text x="700" y="397" text-anchor="middle" fill="#333333" font-size="22">This is to certify that</text>
   <text x="700" y="452" text-anchor="middle" fill="#cc0000" font-size="${nameFontSize}" font-weight="900">${escapeXml(userName)}</text>
  <text x="700" y="500" text-anchor="middle" fill="#333333" font-size="20">has successfully passed the examination conducted by</text>
  <text x="700" y="537" text-anchor="middle" fill="#1a1a1a" font-size="24" font-weight="700">${escapeXml(quizTitle)}</text>
  <text x="700" y="575" text-anchor="middle" fill="#333333" font-size="20">with</text>
  <line x1="320" y1="612" x2="1080" y2="612" stroke="#c8a94a" stroke-width="3"/>
  <text x="700" y="652" text-anchor="middle" fill="#1a5c1a" font-size="42" font-weight="900">${escapeXml(resultType)}</text>
  <line x1="320" y1="668" x2="1080" y2="668" stroke="#c8a94a" stroke-width="3"/>
    <text x="700" y="686" text-anchor="middle" fill="#333333" font-size="18">Subjected to the movement of Right to Information in the organisational social work field since "15th" Years</text>
  <text x="700" y="718" text-anchor="middle" fill="#3a2a1a" font-size="22" font-weight="700">Score: <tspan fill="#b00000" font-weight="900">${escapeXml(scoreText || `${Number(score) || 0}%`)}</tspan>     |     User ID: <tspan fill="#b00000" font-weight="900">${escapeXml(userIdText || 'N/A')}</tspan></text>
  <text x="700" y="754" text-anchor="middle" fill="#8b0000" font-size="26" font-style="italic" font-weight="700">Congratulations on your outstanding achievement!</text>
  <text x="160" y="790" fill="#333333" font-size="70">&#128220;</text>
  <rect x="300" y="770" width="520" height="150" rx="12" fill="#fff9eb" stroke="#ead9ab"/>
  <text x="324" y="800" fill="#8b6914" font-size="15" font-weight="800">MEMBER DETAILS</text>
  <text x="324" y="825" fill="#333333" font-size="15">Name: <tspan font-weight="800">${escapeXml(userName)}</tspan></text>
  <text x="324" y="848" fill="#333333" font-size="15">Email: <tspan font-weight="800">${escapeXml(email || '-')}</tspan></text>
  <text x="324" y="871" fill="#333333" font-size="15">Village: <tspan font-weight="800">${escapeXml(village || '-')}</tspan></text>
  <text x="324" y="894" fill="#333333" font-size="15">Contact: <tspan font-weight="800">${escapeXml(contactNumber || '-')}</tspan></text>
  <text x="324" y="917" fill="#333333" font-size="15">Certificate No: <tspan font-weight="800">${escapeXml(certificateNumber)}</tspan></text>
  <rect x="1082" y="644" width="182" height="222" rx="12" fill="#f0e6c8" stroke="#c8a94a" stroke-width="4"/>
  ${photoMarkup}
  <text x="700" y="948" text-anchor="middle" fill="#8b0000" font-size="18" font-weight="800">Hon. Mr. Shoukat Abdulkalam Naikwadi</text>
  <text x="700" y="965" text-anchor="middle" fill="#333333" font-size="13">Chief Editor / Owner / Publisher / All India President Bhartiya Mahiti Adhikar</text>
  <rect x="515" y="872" width="370" height="36" rx="18" fill="#fdfaf3" stroke="#8b6914"/>
  <text x="700" y="895" text-anchor="middle" fill="#333333" font-size="15">Date of Issue: ${escapeXml(issueDate)}</text>
  <rect x="34" y="970" width="1332" height="32" fill="#b22222"/>
  <text x="700" y="991" text-anchor="middle" fill="#FFFFFF" font-size="14" font-weight="600">Certificate No. ${escapeXml(certificateNumber)} | ritechek@gmail.com | www.bhartiyamahitiadhikar.com</text>
</svg>`;
};

const ensureCertificateDirectoryAsync = async () => {
  try {
    console.log("documentDirectory:", FileSystem.documentDirectory); // <-- add this

    if (!FileSystem.documentDirectory) {
      console.log("documentDirectory is null — check platform/permissions");
      return null;
    }

    const dir = FileSystem.documentDirectory + "Certificates/";
    const dirInfo = await FileSystem.getInfoAsync(dir);

    if (!dirInfo.exists) {
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    }

    return dir;
  } catch (error) {
    console.log("Directory Error:", error?.message, error?.stack); // <-- log full error
    return null;
  }
};

const saveCertificateSvg = async (svgMarkup, fileName) => {
  if (Platform.OS === 'web') {
    try {
      const blob = new Blob([svgMarkup], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      return { ok: true, savedPath: null, isLocalSvg: true };
    } catch (err) {
      return { ok: false, message: err?.message || 'Unable to download certificate.' };
    }
  }

  const dir = await ensureCertificateDirectoryAsync();
  if (!dir) {
    return { ok: false, message: 'Certificate directory not found.' };
  }

  const svgPath = `${dir}${fileName}`;
  await FileSystem.writeAsStringAsync(svgPath, svgMarkup, {
    encoding: FileSystem.EncodingType.UTF8,
  });

  return { ok: true, savedPath: svgPath, isLocalSvg: true };
};

// ─── Global Follow-State Pub/Sub ───────────────────────────────────────────
// ✅ Ek hi user_id/email ke follow buttons app mein kai jagah render hote hain
// (news card, public profile, followers/following list). Follow/unfollow hote
// hi sabko turant notify karne ke liye ye chhota pub/sub.
const _followStateListeners = new Set();
// Post / reel / ad / ecom delete hone par screens ko batane ke liye
const _postDeletedListeners = new Set();
const _emitPostDeleted = (payload) => { _postDeletedListeners.forEach((cb) => { try { cb(payload); } catch { } }); };
// The follow-list endpoints can briefly return an older snapshot immediately
// after a mutation. Keep successful mutations in this session so a screen
// focus/refetch cannot undo a follow the user has just made.
const _optimisticFollowing = new Map();
const _followOverrides = new Map();
let _myFollowingCache = null; // { timestamp, idSet: Set, emailSet: Set, list: [] }
let _myFollowingInflight = null;

const _fetchMyFollowing = async (forceRefresh = false) => {
  if (!forceRefresh && _myFollowingCache && (Date.now() - _myFollowingCache.timestamp < 30000)) {
    return _myFollowingCache;
  }
  if (!forceRefresh && _myFollowingInflight) return _myFollowingInflight;
  _myFollowingInflight = (async () => {
    try {
      const res = await AuthAPI.getFollowingApi().catch(() => ({ ok: false }));
      const list = _mergeFollowing((res.ok ? res.list : []).map(_normalizeFollowListItem));
      const idSet = new Set();
      const emailSet = new Set();
      list.forEach((u) => {
        if (u.id != null) idSet.add(String(u.id));
        if (u.user_id != null) idSet.add(String(u.user_id));
        const em = String(u.email || u.user_email || '').trim().toLowerCase();
        if (em) emailSet.add(em);
      });
      _myFollowingCache = { timestamp: Date.now(), idSet, emailSet, list };
      return _myFollowingCache;
    } catch {
      return _myFollowingCache || { timestamp: Date.now(), idSet: new Set(), emailSet: new Set(), list: [] };
    } finally {
      _myFollowingInflight = null;
    }
  })();
  return _myFollowingInflight;
};

const _followTargetKey = (email, id) => {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  // Following endpoint reliably returns ids but may omit email, so id must be
  // the canonical key whenever it is available.
  if (id != null) return `id:${String(id)}`;
  return normalizedEmail ? `email:${normalizedEmail}` : '';
};

const _rememberFollowing = (email, id, isFollowing, info = null) => {
  const normEmail = String(email || '').trim().toLowerCase();
  const idStr = id != null && String(id) !== '' ? String(id) : '';
  const isBool = Boolean(isFollowing);

  if (idStr) _followOverrides.set(`id:${idStr}`, isBool);
  if (normEmail) _followOverrides.set(`email:${normEmail}`, isBool);

  const key = idStr ? `id:${idStr}` : (normEmail ? `email:${normEmail}` : '');
  if (!key) return;

  if (isBool) {
    if (_myFollowingCache) {
      if (idStr) _myFollowingCache.idSet.add(idStr);
      if (normEmail) _myFollowingCache.emailSet.add(normEmail);
    }
    // name / profile_image bhi yaad rakho — pehle sirf {email,id} save hota tha, isliye
    // Following list me naam "User" aur photo blank dikhti thi.
    const prev = _optimisticFollowing.get(key) || {};
    _optimisticFollowing.set(key, {
      ...prev,
      email: normEmail,
      id: id ?? null,
      ...(info?.name ? { name: info.name } : {}),
      ...(info?.profile_image ? { profile_image: info.profile_image } : {}),
    });
  } else {
    if (_myFollowingCache) {
      if (idStr) _myFollowingCache.idSet.delete(idStr);
      if (normEmail) _myFollowingCache.emailSet.delete(normEmail);
    }
    _optimisticFollowing.delete(key);
    // Remove a legacy email-only entry too if the current action has an id.
    if (normEmail) _optimisticFollowing.delete(`email:${normEmail}`);
    if (idStr) _optimisticFollowing.delete(`id:${idStr}`);
  }
};

const _mergeFollowing = (following) => {
  const merged = new Map();
  (Array.isArray(following) ? following : []).forEach((user) => {
    const key = _followTargetKey(user?.email || user?.user_email, user?.id ?? user?.user_id);
    if (key) merged.set(key, user);
  });
  _followOverrides.forEach((isFollowing, key) => {
    if (!isFollowing) merged.delete(key);
  });
  // ✅ FIX: pehle optimistic entry (sirf {email,id}, naam/photo ke bina) backend ki asli
  // entry ko OVERWRITE kar deti thi — isliye list me naam "User" aur photo gayab thi.
  // Ab backend ki entry hi jeetegi; optimistic sirf tab add hoti hai jab backend list
  // me abhi tak wo user aaya hi nahi (stale read).
  _optimisticFollowing.forEach((user, key) => {
    if (!merged.has(key)) merged.set(key, _normalizeFollowListItem(user));
  });
  return [...merged.values()];
};

const _matchesFollowTarget = (payload, email, id) => {
  const normEmail = String(email || '').trim().toLowerCase();
  const payloadEmail = String(payload?.email || '').trim().toLowerCase();
  if (normEmail && payloadEmail && normEmail === payloadEmail) return true;
  if (id != null && payload?.id != null && String(id) === String(payload.id)) return true;
  return false;
};

const _broadcastFollowChange = (email, id, isFollowing, info = null) => {
  if (UserStore._folSumCache) UserStore._folSumCache.clear();
  _rememberFollowing(email, id, isFollowing, info);
  const payload = { email: String(email || '').trim().toLowerCase(), id: id ?? null, isFollowing };
  _followStateListeners.forEach((cb) => {
    try { cb(payload); } catch { /* listener error ignore */ }
  });
};

// Backend follower/following list items sirf { id, firstname, lastname, profile_image, bio }
// bhejte hain — koi top-level "name" ya "email" field nahi hoti. UI ko ek consistent
// "name" chahiye hota hai, isliye yahin normalize kar do taaki Followers/Following
// modal aur app mein kahin bhi yeh list use ho, sahi naam/image dikhe.
const _normalizeFollowListItem = (raw) => {
  const source = raw || {};
  const u = source.user || source.profile || source.blocked_user || source;
  const fullName = [
    u.first_name || u.firstName || u.firstname,
    u.middle_name || u.middleName || u.middlename,
    u.last_name || u.lastName || u.lastname,
  ].filter((p) => p && String(p).trim()).join(' ').trim();
  const name = fullName || u.full_name || u.fullName || u.display_name || u.name || u.username
    || source.blocked_user_name || source.full_name || source.fullName || source.display_name || source.name || source.username;
  return {
    ...source,
    ...u,
    id: u.id ?? u.user_id ?? source.user_id ?? source.blocked_user_id ?? null,
    name: String(name || '').trim() || 'User',
    email: String(u.email || u.user_email || source.email || source.user_email || '').trim().toLowerCase(),
    profile_image: resolveMediaUrl(
      u.profile_image || u.profile_image_url || u.profile_photo || u.profile_photo_url
      || u.avatar || u.avatar_url || u.photo || u.image
      || u.user?.profile_image || u.user?.profile_image_url || u.user?.avatar || ''
    ),
  };
};

// ─── User Store ───────────────────────────────────────────────────────────────
// ✅ Push notification inbox: Laravel API item -> screen item
const _mapApiNotification = (n = {}) => {
  const data = n.data && typeof n.data === 'object' ? n.data : {};
  return {
    ...data,
    id: String(n.id),
    title: n.title || 'Notification',
    message: n.body || '',
    date: n.created_at || null,
    status: n.is_read ? 'Read' : 'Unread',
    type: n.type || data.type || '',
    data,
  };
};

const _buildNotificationSummary = (user, res) => {
  const items = res.notifications.map(_mapApiNotification);
  const unreadInList = items.filter((i) => i.status === 'Unread').length;
  return {
    currentUser: user,
    items,
    unreadCount: res.unreadCount,
    readCount: Math.max(0, items.length - unreadInList),
    hasMore: res.hasMore,
    nextCursor: res.nextCursor,
  };
};

// ─── 🔒 Centralized logout cleanup ───────────────────────────────────────────
// Logout / delete-account / account switching ka EK hi raasta. Order zaroori hai:
//   1) push device token unregister (auth token abhi valid hai)  2) auth_token + current_user_email har storage se
//   3) account-specific in-memory caches  4) auth state listeners ko batao (AuthContext -> isLoggedIn=false)
const PUSH_UNREGISTER_TIMEOUT_MS = 4000; // offline / slow network par logout atke nahi
let _logoutPromise = null;
const _sessionClearedListeners = new Set();

const clearAccountMemoryCaches = () => {
  wipePendingRegistrationMemory();   // registration password/OTP
  _resetOtpMemory.clear();           // reset-password OTP
  blockedUsersCache = { at: 0, promise: null };
  _optimisticFollowing.clear();      // pichle user ke follow overrides
  _followOverrides.clear();
  lastCreditSyncAt = 0;              // agla user turant fresh credits sync kare
  cachedBackendPlans = [];           // plans user/location ke hisaab se aate hain
  recentEcomUpdates.clear();         // pichle user ke ecom update overrides
  recentEcomListings.clear();
  try { clearIdCardVerification(); } catch { }
  try { clearReferralInfo(); } catch { }
  try { resetEngagement(); } catch { }  // pichle user ka liked/views state
  try { resetAdsVisibility(); } catch { }  // pichle user ka ads_hidden status
};

export const UserStore = {

  // ✅ Notification inbox (GET /notifications). null => login zaroori.
  getNotificationsSummary: async () => {
    const user = await UserStore.getCurrentUser();
    if (!user) return null;
    const res = await AuthAPI.getNotifications({ perPage: 20 });
    if (!res.ok) {
      if (res.isAuth) return null;
      return { currentUser: user, items: [], unreadCount: 0, readCount: 0, hasMore: false, nextCursor: null, error: res.message };
    }
    return _buildNotificationSummary(user, res);
  },

  // ✅ Agla page (cursor pagination)
  getMoreNotifications: async (cursor) => {
    if (!cursor) return { ok: true, items: [], hasMore: false, nextCursor: null };
    const res = await AuthAPI.getNotifications({ perPage: 20, cursor });
    if (!res.ok) return res;
    return { ok: true, items: res.notifications.map(_mapApiNotification), hasMore: res.hasMore, nextCursor: res.nextCursor };
  },

  // ✅ Bell badge
  getUnreadNotificationCount: async () => {
    const res = await AuthAPI.getUnreadNotificationCount();
    return res.ok ? res.count : 0;
  },

  // ✅ Ek notification read mark karo
  updateNotificationItem: async (id) => {
    const res = await AuthAPI.markNotificationRead(id);
    return res.ok ? { ok: true } : { ok: false, message: res.message || 'Unable to mark as read.' };
  },

  markAllNotificationsRead: async () => {
    const res = await AuthAPI.markAllNotificationsRead();
    return res.ok ? { ok: true } : { ok: false, message: res.message || 'Unable to mark all as read.' };
  },

  deleteNotificationItem: async (id) => {
    const res = await AuthAPI.deleteNotification(id);
    return res.ok ? { ok: true } : { ok: false, message: res.message || 'Unable to delete notification.' };
  },

  // ✅ Kisi bhi follow/unfollow ka live update sunne ke liye subscribe karo.
  // callback(payload) milega jahan payload = { email, id, isFollowing }.
  // Match karne ke liye UserStore.matchesFollowTarget(payload, myEmail, myId) use karo.
  // Return hua function unsubscribe karta hai.
  subscribeFollowState: (callback) => {
    _followStateListeners.add(callback);
    return () => _followStateListeners.delete(callback);
  },
  matchesFollowTarget: (payload, email, id) => _matchesFollowTarget(payload, email, id),

  // ✅ SPEED: sync accessor for current logged-in user (0ms render on app open)
  getCachedCurrentUser: () => _cachedCurrentUser,

  // ✅ SPEED: sync check if currently following author (0ms render for feed cards)
  checkIsFollowingSync: (email, id) => {
    const idKey = id != null ? `id:${String(id)}` : '';
    const emailKey = email ? `email:${String(email).trim().toLowerCase()}` : '';
    if (idKey && _followOverrides.has(idKey)) return _followOverrides.get(idKey);
    if (emailKey && _followOverrides.has(emailKey)) return _followOverrides.get(emailKey);
    if (_myFollowingCache) {
      if (id != null && _myFollowingCache.idSet.has(String(id))) return true;
      if (email && _myFollowingCache.emailSet.has(String(email).trim().toLowerCase())) return true;
    }
    return false;
  },

  // ✅ SPEED: async check with single background cache fetch (avoids 45 duplicate requests)
  checkIsFollowing: async (email, id) => {
    const idKey = id != null ? `id:${String(id)}` : '';
    const emailKey = email ? `email:${String(email).trim().toLowerCase()}` : '';
    if (idKey && _followOverrides.has(idKey)) return _followOverrides.get(idKey);
    if (emailKey && _followOverrides.has(emailKey)) return _followOverrides.get(emailKey);
    const data = await _fetchMyFollowing();
    if (idKey && _followOverrides.has(idKey)) return _followOverrides.get(idKey);
    if (emailKey && _followOverrides.has(emailKey)) return _followOverrides.get(emailKey);
    if (id != null && data?.idSet?.has?.(String(id))) return true;
    if (email && data?.emailSet?.has?.(String(email).trim().toLowerCase())) return true;
    return false;
  },

  prefetchMyFollowing: async () => {
    return _fetchMyFollowing(false);
  },

  // ✅ Post delete hote hi (kahin se bhi) live update: callback({ id, kind }) milega.
  subscribePostDeleted: (callback) => {
    _postDeletedListeners.add(callback);
    return () => _postDeletedListeners.delete(callback);
  },

  // ✅ Resolve user ID by email using memory caches (ads, profiles, news, storage)
  resolveUserIdByEmail: async (email) => {
    const targetEmail = String(email || '').trim().toLowerCase();
    if (!targetEmail) return null;
    try {
      // 1. Check ads in memory / cache
      const ads = UserStore._adsCache?.data || [];
      for (const ad of ads) {
        const adEmail = String(ad.owner_email || ad.createdBy || ad.email || '').trim().toLowerCase();
        const adUid = ad.user_id ?? ad.owner_id ?? ad.author_id ?? null;
        if (adEmail === targetEmail && adUid != null && String(adUid) !== 'null' && String(adUid) !== 'undefined') {
          return String(adUid);
        }
      }
      // 2. Check public profile cache
      if (UserStore._pubProfCache) {
        for (const [k, v] of UserStore._pubProfCache.entries()) {
          const prof = v?.data;
          const profEmail = String(prof?.email || '').trim().toLowerCase();
          const profUid = prof?.id ?? prof?.user_id ?? null;
          if (profEmail === targetEmail && profUid != null && String(profUid) !== 'null' && String(profUid) !== 'undefined') {
            return String(profUid);
          }
        }
      }
      // 3. Check local users
      const local = await UserStore.getUser(targetEmail).catch(() => null);
      if (local?.id != null && String(local.id) !== 'null' && String(local.id) !== 'undefined') {
        return String(local.id);
      }
      // 4. If ads cache was empty, query ads feed to find creator ID
      if (!ads.length) {
        const freshAds = await UserStore.getActiveAdsFeed().catch(() => []);
        for (const ad of freshAds) {
          const adEmail = String(ad.owner_email || ad.createdBy || ad.email || '').trim().toLowerCase();
          const adUid = ad.user_id ?? ad.owner_id ?? ad.author_id ?? null;
          if (adEmail === targetEmail && adUid != null && String(adUid) !== 'null' && String(adUid) !== 'undefined') {
            return String(adUid);
          }
        }
      }
    } catch { /* ignore */ }
    return null;
  },

  // ✅ NEW: kisi bhi user ka public profile uske numeric id se laata hai
  // (GET /profile/{id}). posts[] ko mapApiNewsToFeedItem se normalize karta hai
  // taaki NewsFeedCard ise seedha render kar sake (media_type 2 = video bhi
  // isi mapper se handle hota hai).
  // ✅ SPEED: in-memory cache taaki baar-baar kholne par turant (0ms) dikhe.
  getPublicProfileById: async (id) => {
    try {
      if (!id) return null;
      const key = String(id).trim();
      if (!UserStore._pubProfCache) UserStore._pubProfCache = new Map();
      const cached = UserStore._pubProfCache.get(key);
      if (cached && (Date.now() - cached.timestamp < 30000)) {
        return cached.data;
      }
      const res = await AuthAPI.getPublicProfileById(key);
      if (!res?.ok) {
        UserStore._pubProfCache.set(key, { timestamp: Date.now(), data: null });
        return null;
      }
      const profile = res.profile || {};
      const normalized = {
        ...profile,
        id: profile.id ?? profile.user_id ?? null,
        avatar: profile.avatar || profile.profile_image || null,
        seat_name: String(profile.state_seat?.seat_name || '').trim(),
        has_blue_tick: Boolean(
          hasBlueTick(profile) ||
          profile.has_blue_tick ||
          profile.is_blue_tick ||
          profile.blue_tick ||
          (profile.is_premium && profile.is_subscriber !== false)
        ),
        posts: Array.isArray(profile.posts) ? profile.posts.map(mapApiNewsToFeedItem) : [],
      };
      UserStore._pubProfCache.set(key, { timestamp: Date.now(), data: normalized });
      return normalized;
    } catch (err) {
      console.error('[UserStore.getPublicProfileById] Error:', err);
      return null;
    }
  },

  // ✅ NEW: engagement store (post_likes SQLite / likesByPost localStorage — jisse story.liked_by
  // banta hai) ko sync karta hai. Jab bhi kahin se bhi like/unlike API call ho (feed card, details
  // screen, etc.) ye function call karna zaroori hai — warna wo jagah ka apna local "liked" flag
  // is asli source-of-truth se out-of-sync ho jaata hai aur poll/refresh par ulta "auto unlike" ho
  // jaata hai (feed card me exactly yehi bug tha).
  syncLocalLikeEngagement: async (postId, liked) => {
    try {
      const id = String(postId || '').trim();
      if (!id) return;
      const user = await UserStore.getCurrentUser();
      const email = String(user?.email || '').trim().toLowerCase();
      if (!email) return;

      if (Platform.OS === 'web') {
        const state = await readEngagementFallback();
        state.likesByPost[id] = state.likesByPost[id] || {};
        if (liked) {
          state.likesByPost[id][email] = true;
        } else {
          delete state.likesByPost[id][email];
        }
        await writeEngagementFallback(state);
      } else {
        const db = await getEngagementDb();
        if (db) {
          if (liked) {
            await db.runAsync(
              'INSERT OR IGNORE INTO post_likes (post_id, user_email, created_at) VALUES (?, ?, ?)',
              id,
              email,
              new Date().toISOString()
            );
          } else {
            await db.runAsync('DELETE FROM post_likes WHERE post_id = ? AND user_email = ?', id, email);
          }
        }
      }
    } catch { }
  },

  getUser: async (email) => {
    try {
      // ✅ FIX: search bhi lowercase se karo
      const normalizedEmail = email ? email.trim().toLowerCase() : '';
      const users = await getUsersFromStorage();
      return users.find((u) => u.email === normalizedEmail) || null;
    } catch { return null; }
  },

  getUserByReferralCode: async (code) => {
    try {
      if (!code) return null;
      const users = await getUsersFromStorage();
      return users.find((u) => u.my_referral_code === code.toUpperCase()) || null;
    } catch { return null; }
  },

  getAllUsers: async () => {
    try { return await getUsersFromStorage(); }
    catch { return []; }
  },

  hasPremiumAccess: (user) => hasPremiumAccess(user),
  hasActiveSubscription: (user) => hasActiveSubscription(user),
  hasActiveQuizSubscription: (user) => hasActiveQuizSubscription(user),
  getQuizSubscriptionRemainingCount: (user) => getQuizSubscriptionRemainingCount(user),
  hasActiveEcomSubscription: (user) => hasActiveEcomSubscription(user),
  hasActiveAdSubscription: (user) => hasActiveAdSubscription(user),

  // ✅ NEW: pehle backend se sync (await) karta hai, phir fresh user deta hai
  getCurrentUserSynced: async () => {
    try { await UserStore.syncCreditSubscriptionsFromBackend({ force: true }); } catch (e) { /* ignore */ }
    return UserStore.getCurrentUser();
  },
  syncCreditSubscriptionsFromBackend: async ({ force = false } = {}) => {
    try {
      if (!force && Date.now() - lastCreditSyncAt < 20000) return;
      lastCreditSyncAt = Date.now();

      const user = await UserStore.getCurrentUser();
      if (!user) return;

      const [res, quizRes] = await Promise.all([
        AuthAPI.getMySubscriptions(),
        AuthAPI.getMyQuizSubscriptions(),
      ]);
      if (!res?.ok && !quizRes?.ok) {
        console.warn('[syncCreditSubscriptions] both endpoints failed:', res?.message, quizRes?.message);
        return;
      }

      // Backend kabhi array, kabhi {ads:[..], ecom:[..], quiz:[..]} jaisa grouped object bhejta hai —
      // dono ko flat list me badal do, aur group ka naam 'type' bana do (agar record me type nahi hai).
      const TYPE_KEYS = ['type', 'category', 'subscription_type', 'plan_type', 'module'];
      const flatten = (raw, hint = null) => {
        if (!raw) return [];
        if (Array.isArray(raw)) return raw.flatMap((x) => flatten(x, hint));
        if (typeof raw !== 'object') return [];
        const isRecord = ['id', 'plan_id', 'plan_name', 'expires_at', 'status', 'payment_status', 'purchased_at']
          .some((k) => raw[k] !== undefined);
        if (isRecord) {
          const hasType = TYPE_KEYS.some((k) => raw[k]);
          return [hasType || !hint ? raw : { ...raw, type: hint }];
        }
        return Object.keys(raw).flatMap((k) => (
          raw[k] && typeof raw[k] === 'object' ? flatten(raw[k], ['data', 'subscriptions', 'items'].includes(k) ? hint : k) : []
        ));
      };

      const mainList = res?.ok ? flatten(res.subscriptions) : [];
      const quizList = quizRes?.ok ? flatten(quizRes.subscriptions, 'quiz').map((s) => ({ ...s, type: 'quiz' })) : [];
      const list = [...mainList, ...quizList];
      console.log('[syncCreditSubscriptions] backend list:', JSON.stringify(list));

      // ── Lenient active check: pending/failed/expired ko chhod kar baaki sab active ──
      const isActiveSub = (s = {}) => {
        const status = String(s.status ?? '').toLowerCase();
        if (['expired', 'inactive', 'cancelled', 'canceled', 'failed', 'refunded', 'pending', 'created'].includes(status)) return false;
        const ps = s.payment_status;
        if (ps !== undefined && ps !== null && ps !== '') {
          if (!['1', 'true', 'paid', 'success', 'captured', 'completed', 'active'].includes(String(ps).toLowerCase())) return false;
        }
        const exp = s.expires_at || s.expiry || s.end_date || s.expiry_date;
        if (exp) {
          const t = new Date(`${String(exp).slice(0, 10)}T23:59:59`).getTime();
          if (Number.isFinite(t) && Date.now() > t) return false;
        }
        return true;
      };

      // har type (ads / ecom / quiz) ki sabse nayi active subscription
      const latest = {};
      list.filter(isActiveSub).forEach((s) => {
        const type = detectSubType(s);
        if (!type) return;
        const stamp = String(s.purchased_at || s.created_at || s.start_date || '');
        if (!latest[type] || stamp > String(latest[type].purchased_at || latest[type].created_at || latest[type].start_date || '')) latest[type] = s;
      });
      console.log('[syncCreditSubscriptions] detected types:', Object.keys(latest).join(',') || 'NONE');

      const build = (s) => {
        const days = pickNum(s.days, s.validity_days, s.duration_days, s.plan?.days, s.plan?.validity_days);
        const purchasedAt = String(s.purchased_at || s.start_date || s.created_at || new Date().toISOString()).slice(0, 10);
        const expiresAt = String(s.expires_at || s.expiry || s.end_date || s.expiry_date || '').slice(0, 10)
          || addDaysToDateString(purchasedAt, days || CREDIT_VALIDITY_DAYS);
        return {
          plan_id: s.plan_id ?? s.plan?.id ?? s.id,
          plan_name: s.plan_name || s.title || s.name || s.plan?.title || s.plan?.plan_name || 'Subscription Plan',
          price: pickNum(s.price, s.amount, s.plan?.price) ?? 0,
          credits: pickNum(s.credits, s.plan?.credits) ?? 0,
          duration: `${days || CREDIT_VALIDITY_DAYS} Days`,
          validity_days: days || CREDIT_VALIDITY_DAYS,
          purchased_at: purchasedAt,
          expires_at: expiresAt,
          status: 'active',
        };
      };
      const isNew = (local, sub) => !local
        || String(local.plan_id) !== String(sub.plan_id)
        || String(local.purchased_at || '').slice(0, 10) !== sub.purchased_at
        || String(local.expires_at || '').slice(0, 10) !== sub.expires_at;

      const updates = {};

      if (latest.ads) {
        const sub = build(latest.ads);
        const backendCredits = pickNum(latest.ads.remaining_credits, latest.ads.credits_remaining, latest.ads.credits_left, latest.ads.ad_credits);
        if (isNew(user.ad_subscription, sub)) {
          updates.ad_subscription = sub;
          updates.ad_credits = backendCredits ?? sub.credits ?? 0;
        } else if (backendCredits !== null && backendCredits !== Number(user.ad_credits ?? 0)) {
          updates.ad_credits = backendCredits;
        }
      }

      if (latest.ecom) {
        const sub = build(latest.ecom);
        const backendCredits = pickNum(latest.ecom.remaining_credits, latest.ecom.credits_remaining, latest.ecom.credits_left, latest.ecom.ecome_credits);
        if (isNew(user.ecome_subscription, sub)) {
          updates.ecome_subscription = sub;
          updates.ecome_credits = backendCredits ?? sub.credits ?? 0;
        } else if (backendCredits !== null && backendCredits !== Number(user.ecome_credits ?? 0)) {
          updates.ecome_credits = backendCredits;
        }
      }

      if (latest.quiz) {
        const sub = build(latest.quiz);
        const total = pickNum(latest.quiz.quiz_count, latest.quiz.total_count, latest.quiz.plan?.quiz_count);
        const backendRemaining = pickNum(latest.quiz.remaining_count, latest.quiz.remaining_attempts, latest.quiz.quiz_remaining);
        if (isNew(user.quiz_subscription_plan, sub)) {
          updates.quiz_subscription_expiry = new Date(`${sub.expires_at}T23:59:59`).toISOString();
          updates.quiz_subscription_plan = {
            plan_id: sub.plan_id, plan_name: sub.plan_name, price: sub.price,
            duration: sub.validity_days, quiz_count: total,
            purchased_at: sub.purchased_at, expires_at: sub.expires_at,
          };
          updates.quiz_subscription_total_count = total;
          updates.quiz_subscription_remaining_count = backendRemaining ?? total;
        } else if (backendRemaining !== null && backendRemaining !== user.quiz_subscription_remaining_count) {
          updates.quiz_subscription_remaining_count = backendRemaining;
        }
      }

      console.log('[syncCreditSubscriptions] updates:', JSON.stringify(updates));
      if (Object.keys(updates).length) await UserStore.updateUser(user.email, updates);
    } catch (err) {
      console.warn('[syncCreditSubscriptionsFromBackend] failed:', err);
    }
  },

  getMySubscriptions: async () => {
    try {
      const res = await AuthAPI.getMySubscriptions();
      if (!res.ok) return { ok: false, isAuth: !!res.isAuth, items: [] };
      const items = (res.subscriptions || []).map((s) => ({
        id: s.id ?? s.plan_id,
        type: s.type || s.category || s.subscription_type || 'general',
        planName: s.plan_name || s.title || s.name || 'Subscription Plan',
        price: s.price !== undefined ? Number(s.price) : null,
        status: String(s.status || (Number(s.payment_status) === 1 ? 'active' : 'inactive')).toLowerCase(),
        purchasedAt: s.purchased_at || s.created_at || null,
        expiresAt: s.expires_at || s.expiry || null,
      }));
      return { ok: true, items };
    } catch { return { ok: false, isAuth: false, items: [] }; }
  },

  // ✅ NEW: backend se real ecom (Sell page) subscription plans fetch karta hai
  // GET /ecom-subscriptions
  getEcomSubscriptionPlans: async () => {
    try {
      const res = await AuthAPI.getEcomSubscriptions();
      if (!res.ok || !Array.isArray(res.plans) || !res.plans.length) return [];
      return res.plans.map((p) => {
        const validityDays = Number(p.days ?? p.validity_days ?? p.duration_days ?? 30);
        return {
          id: p.id ?? p.plan_id,
          label: p.title || p.plan_name || p.name || 'E-Commerce Plan',
          price: Number(p.price ?? 0),
          credits: Number(p.credits ?? p.listing_credits ?? p.listings ?? 0),
          duration: `${validityDays} Days`,
          validity_days: validityDays,
        };
      });
    } catch { return []; }
  },

  // ✅ NEW: backend se real quiz subscription plans fetch karta hai (no login needed)
  getQuizSubscriptionPlans: async () => {
    try {
      const res = await AuthAPI.getQuizSubscriptionPlans();
      if (!res.ok || !Array.isArray(res.plans)) return [];
      return res.plans.map((p) => {
        const days = Number(p.days ?? p.validity_days ?? p.duration_days ?? (Number(p.duration ?? p.months ?? p.validity_months ?? 1) * 30));
        const duration = days;
        // Backend field name abhi confirm nahi hai isliye common naming variants sab try karte hain.
        const quizCountRaw = p.quiz_count ?? p.quizCount ?? p.attempts ?? p.no_of_quiz ?? p.total_quiz ?? p.quiz_limit;
        const quizCount = quizCountRaw !== undefined && quizCountRaw !== null ? Number(quizCountRaw) : null; // null = unlimited/unspecified
        return {
          id: p.id,
          label: p.title || p.plan_name || p.name || `${days} Day${days > 1 ? 's' : ''}`,
          price: Number(p.price ?? 0),
          duration,
          days,
          unit: days > 1 ? 'days' : 'day',
          perMonth: days > 0 ? Math.round((Number(p.price ?? 0) / days) * 30) : Number(p.price ?? 0),
          quizCount,
        };
      }).filter((plan) => plan.id !== undefined && plan.id !== null);
    } catch { return []; }
  },

  // ✅ NEW: Razorpay order create karta hai quiz subscription plan ke liye
  createQuizSubscriptionOrder: async ({ planId }) => {
    try {
      const orderResult = await AuthAPI.purchaseQuizSubscription({ planId });
      if (!orderResult?.ok) return orderResult;
      return {
        ok: true,
        status: orderResult.status,
        razorpay: orderResult.razorpay,
        payment_id: orderResult.payment_id,
      };
    } catch {
      return { ok: false, message: 'Unable to create order.' };
    }
  },

  // ✅ NEW: Razorpay payment verify + local user state update (expiry/plan/notification)
  verifyQuizPayment: async ({ razorpay_order_id, razorpay_payment_id, razorpay_signature, plan }) => {
    try {
      const user = await UserStore.getCurrentUser();

      const verifyRes = await AuthAPI.verifyQuizSubscriptionPayment({
        razorpay_order_id, razorpay_payment_id, razorpay_signature,
      });
      if (!verifyRes?.ok) {
        return verifyRes;
      }
      refreshAdsVisibility().catch(() => { });   // plan badla — hide_ads dobara check
      if (!user) return { ok: true }; // server par verify ho chuka hai

      const validityDays = Number(plan?.days) || (Number(plan?.duration || 1) * 30);
      const expiryDate = new Date();
      expiryDate.setDate(expiryDate.getDate() + validityDays);
      const today = new Date().toISOString().slice(0, 10);

      // plan.quizCount === kitne quiz attempts is subscription me milte hain.
      // null/undefined matlab backend ne count nahi bheja — us case me legacy/unlimited-till-expiry
      // behaviour maintain karte hain (hasActiveQuizSubscription isko null treat karega).
      const quizCount = (plan?.quizCount !== undefined && plan?.quizCount !== null) ? Number(plan.quizCount) : null;

      const notification = {
        id: `notif-quiz-sub-${Date.now()}`,
        title: `🎉 Quiz Subscription Activated!`,
        message: quizCount
          ? `${plan?.label || 'Quiz'} Subscription is now active. You can now attempt ${quizCount} quizzes.`
          : `${plan?.label || 'Quiz'} Subscription is now active. You can now attempt quizzes.`,
        date: today,
        status: 'Unread',
      };

      const quizPayment = {
        order_id: `ORD_QUIZ_${Date.now()}`,
        payment_id: razorpay_payment_id || `PAY_QUIZ_${Date.now()}`,
        amount: Number(plan?.price || 0),
        status: 'success',
        date: today,
        plan_id: plan?.id,
        plan_name: plan?.label,
        module: 'quiz',
        signature: razorpay_signature || '',
      };

      const updatedUser = await UserStore.updateUser(user.email, {
        quiz_subscription_expiry: expiryDate.toISOString(),
        quiz_subscription_plan: {
          plan_id: plan?.id,
          plan_name: plan?.label,
          price: plan?.price,
          duration: plan?.duration,
          quiz_count: quizCount,
          purchased_at: today,
          expires_at: expiryDate.toISOString().slice(0, 10),
        },
        quiz_subscription_total_count: quizCount,
        quiz_subscription_remaining_count: quizCount,
        notifications: [notification, ...normalizeNotifications(user.notifications)],
        payment_history: [...normalizePaymentHistory(user.payment_history), quizPayment],
      });
      if (!updatedUser) return { ok: false, message: 'Could not save the subscription.' };
      try {
        const { sendInvoiceEmailCopy } = require('../utils/invoiceGenerator');
        sendInvoiceEmailCopy(quizPayment).catch(() => { });
      } catch (_) { }
      await recordQualifyingTransaction({
        buyerEmail: user.email,
        amount: Number(plan?.price || 0),
        packageType: 'quiz',
        transactionId: razorpay_payment_id || `TXN-${Date.now()}`,
        isRenewal: Boolean(user.quiz_subscription_expiry),
      });
      return { ok: true, user: updatedUser };
    } catch (err) {
      console.error('[UserStore.verifyQuizPayment] Error:', err);
      return { ok: false, message: 'Something went wrong during verification.' };
    }
  },

  // ✅ NEW: har successful quiz attempt (submit) ke baad quiz-subscription ka remaining
  // count ek se decrement karta hai. Legacy users jinke paas count hi track nahi ho raha
  // (remaining_count undefined/null) unke liye kuch nahi karta — unke liye subscription
  // abhi bhi purani tarah expiry-only rehti hai.
  consumeQuizAttempt: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const remaining = user.quiz_subscription_remaining_count;
      if (remaining === undefined || remaining === null) return { ok: true, remaining: null };
      const nextRemaining = Math.max(0, Number(remaining) - 1);
      const updatedUser = await UserStore.updateUser(user.email, {
        quiz_subscription_remaining_count: nextRemaining,
      });
      if (!updatedUser) return { ok: false, message: 'Unable to update quiz count.' };
      return { ok: true, remaining: nextRemaining };
    } catch (err) {
      console.error('[UserStore.consumeQuizAttempt] Error:', err);
      return { ok: false, message: 'Unable to update quiz count.' };
    }
  },
  hasBlueTick: (user) => hasBlueTick(user),
  hasBlueTickFeatures: (user) => hasBlueTickFeatures(user),
  isPremiumPlan: (plan) => isPremiumPlan(plan),
  // ✅ NEW: plan abhi active hai ya expire? (false => plan/role pill mat dikhao)
  hasActiveRolePlan: (user) => hasActiveRolePlan(user),
  // ✅ NEW: level-based plan helpers (SubscriptionPlansScreen use karta hai)
  trimLocationToLevel: (level, loc) => trimLocationToLevel(level, loc),
  getMissingLocationField: (level, loc) => getMissingLocationField(level, loc),
  // true agar expiry (date ya datetime) nikal chuki ho
  isExpired: (value) => isExpiredValue(value),
  getRoleFromPlanId,
  getRoleLabel,
  getSeatIdsForRoleId: (roleIdRaw) =>
    String(roleIdRaw || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .map((id) => PLAN_ROLE_ID_TO_SEAT_ID[id])
      .filter(Boolean),
  getSeatIdForRoleId: (roleIdRaw) => UserStore.getSeatIdsForRoleId(roleIdRaw)[0] || '',
  getSeatRoleNameForPlanRoleId: (roleIdRaw) =>
    UserStore.getSeatIdsForRoleId(roleIdRaw)
      .map((seatId) => getStateSeatRole(seatId)?.name)
      .filter(Boolean)
      .join(', '),
  getReferralTier,
  getNextReferralTier,
  getReferralTiers: () => [...RANK_TIERS].reverse().filter((tier) => tier.rank !== 'Member'),

  saveUser: async ({
    name,
    mobile,
    email,
    password,
    state = '',
    district = '',
    taluka = '',
    subscription_type = 'free',
    referral_code_used = null,
    profile_image = '',
    bio = '',
  }) => {
    try {
      // ✅ FIX: Register karte waqt email lowercase karo
      const normalizedEmail = email ? email.trim().toLowerCase() : '';
      const normalizedMobile = normalizeIndianMobileNumber(mobile);

      const users = await getUsersFromStorage();

      // ✅ FIX: Duplicate check normalized email se
      const existing = users.find((u) => u.email === normalizedEmail);
      if (existing) {
        return { ok: false, message: 'This email is already registered!' };
      }

      if (!isValidIndianMobileNumber(normalizedMobile)) {
        return { ok: false, message: 'Please enter a valid Indian mobile number.' };
      }

      const existingByMobile = users.find(
        (u) => normalizeIndianMobileNumber(u.mobile || u.mobile_number || u.contact_number) === normalizedMobile
      );
      if (existingByMobile) {
        return { ok: false, message: 'This mobile number is already registered!' };
      }

      const my_referral_code = '';

      let referred_by = '';
      if (referral_code_used) {
        const parentUser = users.find(
          (u) => u.my_referral_code === referral_code_used.toUpperCase().trim()
        );
        // Referral code ki asli validation server ne register par hi kar di hai (galat ho to 422).
        // Referrer is phone ki local list me na ho to bhi registration fail nahi honi chahiye.
        if (parentUser) referred_by = parentUser.email;
      }

      const newUser = normalizeUser({
        name,
        mobile: normalizedMobile,
        email: normalizedEmail, // ✅ lowercase email save karo
        password,
        state,
        district,
        taluka,
        profile_image,
        bio,
        location_complete: false,
        subscription_type,
        role: 'free',
        is_subscribed: false,
        my_referral_code,
        referred_by,
        referral_code_used: referral_code_used || '',
        referral_count: 0,
        join_date: new Date().toISOString().slice(0, 10),
        wallet_transactions: defaultWalletTransactions,
        withdraw_requests: [],
        subscription_plan: null,
        payment_history: [],
        settings: defaultSettings,
      });

      const updatedUsers = [...users, newUser];
      await AsyncStorage.setItem(USERS_KEY, JSON.stringify(updatedUsers));
      return { ok: true, user: newUser };
    } catch (_err) {
      return { ok: false, message: 'Registration failed. Please try again.' };
    }
  },

  saveUserFromApi: async ({ id, name, mobile, email, password = '', state = '', district = '', taluka = '', village = '' }) => {
    try {
      const normalizedEmail = email ? email.trim().toLowerCase() : '';
      if (!normalizedEmail) return { ok: false, message: 'Email missing.' };

      const users = await getUsersFromStorage();
      const existing = users.find((u) => u.email === normalizedEmail);

      const hasCompleteLoc = Boolean(state && district && taluka);

      // ✅ FIX: agar user pehle se hai lekin id ya location fields missing/incomplete hain, to yahin patch kar do
      if (existing) {
        const patch = {};
        if (id && !(Number.isFinite(Number(existing.id)) && Number(existing.id) > 0)) {
          patch.id = id;
        }
        if (state && (!existing.state || existing.state !== state)) patch.state = state;
        if (district && (!existing.district || existing.district !== district)) patch.district = district;
        if (taluka && (!existing.taluka || existing.taluka !== taluka)) patch.taluka = taluka;
        if (village && (!existing.village || existing.village !== village)) patch.village = village;
        if ((patch.state || existing.state) && (patch.district || existing.district) && (patch.taluka || existing.taluka)) {
          patch.location_complete = true;
        }
        if (Object.keys(patch).length > 0) {
          const patched = await UserStore.updateUser(normalizedEmail, patch);
          return { ok: true, user: patched || { ...existing, ...patch } };
        }
        return { ok: true, user: existing };
      }

      const normalizedMobile = normalizeIndianMobileNumber(mobile || '');
      const my_referral_code = await generateUniqueReferralCode(users);

      const newUser = normalizeUser({
        id: id ?? null, // ✅ FIX: backend ka real numeric id ab yahan save hoga
        name,
        mobile: normalizedMobile,
        email: normalizedEmail,
        password,
        state,
        district,
        taluka,
        village,
        location_complete: hasCompleteLoc,
        role: 'free',
        is_subscribed: false,
        my_referral_code,
        referred_by: '',
        referral_code_used: '',
        referral_count: 0,
        join_date: new Date().toISOString().slice(0, 10),
        wallet_transactions: defaultWalletTransactions,
        withdraw_requests: [],
        subscription_plan: null,
        payment_history: [],
        settings: defaultSettings,
      });

      const updatedUsers = [...users, newUser];
      await AsyncStorage.setItem(USERS_KEY, JSON.stringify(updatedUsers));
      return { ok: true, user: newUser };
    } catch (_err) {
      return { ok: false, message: 'Local sync failed.' };
    }
  },
  updateUser: async (email, updates) => {

    try {
      const data = await AsyncStorage.getItem(USERS_KEY);
      const users = data ? JSON.parse(data) : [];
      // ✅ FIX: update bhi lowercase email se match karo
      const normalizedEmail = email ? email.trim().toLowerCase() : '';
      // ✅ FIX: agar updates.email naya email de raha hai, wahi final email banega
      // (pehle yaha hamesha purana normalizedEmail hi force ho jaata tha, isliye
      // email change kabhi save hi nahi hota tha)
      const finalEmail = updates.email
        ? String(updates.email).trim().toLowerCase()
        : normalizedEmail;
      let updatedUser = null;

      const updatedUsers = users.map((user) => {
        const userEmail = user.email ? user.email.trim().toLowerCase() : '';
        if (userEmail !== normalizedEmail) return user;
        const mergedReferralCount = updates.referral_count !== undefined
          ? Number(updates.referral_count)
          : Number(user.referral_count || 0);

        updatedUser = normalizeUser({
          ...user,
          ...updates,
          email: finalEmail, // ✅ naya email (agar diya gaya ho) ab save hoga
          referral_count: mergedReferralCount,
          my_referral_code: updates.my_referral_code || user.my_referral_code || generateUniqueReferralCode(users),
          rank: calculateRank(mergedReferralCount),
          wallet_transactions: normalizeWalletTransactions(updates.wallet_transactions !== undefined ? updates.wallet_transactions : user.wallet_transactions),
          withdraw_requests: normalizeWithdrawRequests(updates.withdraw_requests !== undefined ? updates.withdraw_requests : user.withdraw_requests),
          subscription_plan: normalizeSubscriptionPlan(updates.subscription_plan !== undefined ? updates.subscription_plan : user.subscription_plan),
          payment_history: normalizePaymentHistory(updates.payment_history !== undefined ? updates.payment_history : user.payment_history),
          settings: normalizeSettings(updates.settings !== undefined ? updates.settings : user.settings),
        });
        return updatedUser;
      });

      if (!updatedUser) return null;
      await AsyncStorage.setItem(USERS_KEY, JSON.stringify(updatedUsers));
      invalidateUserCache();

      // ✅ FIX: email change hua toh session pointer (CURRENT_USER_KEY) bhi update karo,
      // warna agli baar getCurrentUser() purane email se dhoondega aur user record
      // "not found" ho jayega (login/profile silently reset ho sakta hai)
      if (finalEmail !== normalizedEmail) {
        const currentSessionEmail = await AsyncStorage.getItem(CURRENT_USER_KEY);
        if (currentSessionEmail && currentSessionEmail.trim().toLowerCase() === normalizedEmail) {
          await AsyncStorage.setItem(CURRENT_USER_KEY, finalEmail);
        }
      }

      return updatedUser;
    } catch { return null; }
  },
  activateBlueTickForCurrentUser: async () => {
    // Kept as a safe compatibility API for old navigation paths. A badge may
    // only come from a verified active "Premium Plan" subscription.
    return { ok: false, message: 'Blue tick is included only with an active Premium Plan.' };
  },

  completeLocationSetup: async (email, state, district = '', taluka = '', village = '', tokenOverride = null) => {
    try {
      // ✅ Sync location to backend /state API
      AuthAPI.updateState({ state, district, taluka, village }, tokenOverride).catch((e) => {
        console.warn('[UserStore.completeLocationSetup] State sync error:', e?.message || e);
      });
    } catch (_) { }
    return await UserStore.updateUser(email, { state, district, taluka, village, location_complete: true });
  },

  // ✅ FIX: setCurrentUser mein lowercase save karo
  setCurrentUser: async (email) => {
    try {
      invalidateUserCache();
      const normalizedEmail = email ? email.trim().toLowerCase() : '';
      await AsyncStorage.setItem(CURRENT_USER_KEY, normalizedEmail);
      // ✅ FIX: login turant baad, jab token fresh hota hai, tabhi ek baar id resolve/save kar lo.
      // Isse like/dislike ke time dobara /profile hit karne ki zaroorat nahi padegi.
      UserStore.ensureUserId().catch(() => { });
      // Guest likes are queued locally until a real login/token is available.
      // Sync them only after login, never while the visitor is logged out.
      UserStore.syncGuestLikesToUser(normalizedEmail).catch(() => { });
      return true;
    } catch { return false; }
  },

  // ✅ FIX: guest (bina-login) local likes ab exist hi nahi karte — likes
  // purely API-based hain aur login ke bina like possible nahi. Ye function
  // ab sirf backward-compatibility ke liye no-op hai.
  syncGuestLikesToUser: async () => { },

  // UserStore ke andar, getCurrentUser ke paas add karo
  // ensureUserId: async () => {
  //   try {
  //     const user = await UserStore.getCurrentUser();
  //     if (!user) return null;
  //     if (Number.isFinite(Number(user.id)) && Number(user.id) > 0) return user;

  //     // id missing hai — profile se fetch karke repair karo
  //     const profileRes = await AuthAPI.getProfile();
  //     if (profileRes.ok && profileRes.user?.id) {
  //       const updatedUser = await UserStore.updateUser(user.email, { id: profileRes.user.id });
  //       return updatedUser || user;
  //     }
  //     return user;
  //   } catch { return null; }
  // },

  getCurrentUser: async () => {
    try {
      const email = await AsyncStorage.getItem(CURRENT_USER_KEY);
      if (!email) {
        _cachedCurrentUser = null;
        _cachedCurrentEmail = null;
        return null;
      }
      const normalizedEmail = email.trim().toLowerCase();
      // ✅ FAST: In-memory cache hit (0ms)
      if (_cachedCurrentUser && _cachedCurrentEmail === normalizedEmail && (Date.now() - _cachedCurrentTime < 8000)) {
        return _cachedCurrentUser;
      }
      const users = await getUsersFromStorage();
      let found = users.find((u) => u.email === normalizedEmail) || null;

      // ✅ FIX: agar local record missing hai (purana broken login), auto-repair karo
      if (!found) {
        const profileRes = await AuthAPI.getProfile();
        if (profileRes.ok && profileRes.user) {
          const apiUser = profileRes.user?.profile || profileRes.user;
          const syncResult = await UserStore.saveUserFromApi({
            name: `${apiUser.firstname || ''} ${apiUser.lastname || ''}`.trim() || apiUser.name || '',
            mobile: apiUser.mobile_no || apiUser.mobile || apiUser.phone || '',
            email: normalizedEmail,
            state: apiUser.state || '',
            district: apiUser.district || '',
            taluka: apiUser.taluka || '',
            village: apiUser.village || '',
            id: apiUser.id,
          });
          if (syncResult.ok) {
            found = await UserStore.syncSubscriptionFromBackend(syncResult.user);
          }
        }
      }

      // ✅ AUTO-EXPIRE: 30 din (ya jo bhi validity) nikal chuki ho to user ko
      // turant "common user" bana do — role/subscription sab reset ho jayega,
      // taaki premium wali koi bhi cheez ab lock ho jaaye aur common user ki
      // functionality apply ho jaaye.
      if (found && found.is_subscribed) {
        const expiresAt = found.subscription_plan?.expires_at;
        if (expiresAt) {
          const expiresTime = new Date(`${expiresAt}T23:59:59`).getTime();
          if (!Number.isNaN(expiresTime) && Date.now() > expiresTime) {
            found = await UserStore.updateUser(found.email, {
              is_subscribed: false,
              role: 'free',
              role_label: getRoleLabel('free'),
              subscription_type: 'free',
              subscription_plan: null,
              state_seat: null,
              has_blue_tick: false,
            }) || found;
          }
        }
      }

      _cachedCurrentUser = found;
      _cachedCurrentEmail = normalizedEmail;
      _cachedCurrentTime = Date.now();
      return found;
    } catch { return null; }
  },

  ensureUserId: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      console.log('[ensureUserId] getCurrentUser ->', JSON.stringify(user));
      if (!user) return null;
      if (Number.isFinite(Number(user.id)) && Number(user.id) > 0) return user;

      const profileRes = await AuthAPI.getProfile();
      console.log('[ensureUserId] getProfile ->', JSON.stringify(profileRes));
      const resolvedId = profileRes.user?.profile?.id || profileRes.user?.id;
      if (profileRes.ok && resolvedId) {
        const updatedUser = await UserStore.updateUser(user.email, { id: resolvedId });
        console.log('[ensureUserId] updateUser ->', JSON.stringify(updatedUser));
        return updatedUser || user;
      }
      return user;
    } catch (err) { console.log('[ensureUserId] ERROR', err); return null; }
  },
  // 🔒 Centralized logout cleanup — saare logout paths (AuthContext.logout, clearCurrentUser) yahin aate hain.
  // Kabhi throw nahi karta; dobara call karna safe hai (in-flight call share hoti hai).
  logoutCleanup: () => {
    if (_logoutPromise) return _logoutPromise;
    _logoutPromise = (async () => {
      // 1) Push token backend se hatao — token hatne se PEHLE. Offline ho to timeout ke baad aage badho.
      let timer = null;
      try {
        await Promise.race([
          unregisterDeviceToken(),
          new Promise((resolve) => { timer = setTimeout(resolve, PUSH_UNREGISTER_TIMEOUT_MS); }),
        ]);
      } catch { }
      if (timer) clearTimeout(timer);
      // 2) auth_token + current_user_email (AsyncStorage + web localStorage/sessionStorage)
      try { await AuthAPI.clearSession(); } catch { }
      try { await AsyncStorage.removeItem(CURRENT_USER_KEY); } catch { }
      // 3) account-specific caches
      clearAccountMemoryCaches();
      // 4) auth state
      _sessionClearedListeners.forEach((cb) => { try { cb(); } catch { } });
      return true;
    })().finally(() => { _logoutPromise = null; });
    return _logoutPromise;
  },

  subscribeSessionCleared: (cb) => {
    _sessionClearedListeners.add(cb);
    return () => { _sessionClearedListeners.delete(cb); };
  },

  clearCurrentUser: async () => {
    try { await UserStore.logoutCleanup(); return true; }
    catch { return false; }
  },

  // Server ke news object ko feed item me badalta hai (video = backend `media`, useFrame, frameTemplate)
  mapApiNewsItem: (apiItem) => mapApiNewsToFeedItem(apiItem || {}),

  deleteCurrentUser: async () => {
    try {
      const email = await AsyncStorage.getItem(CURRENT_USER_KEY);
      const normalizedEmail = email ? email.trim().toLowerCase() : '';
      if (!normalizedEmail) return { ok: false, message: 'No account is logged in.' };

      const data = await AsyncStorage.getItem(USERS_KEY);
      const users = data ? JSON.parse(data) : [];
      const updatedUsers = users.filter((u) => String(u.email || '').trim().toLowerCase() !== normalizedEmail);

      if (updatedUsers.length === users.length) {
        await AsyncStorage.removeItem(CURRENT_USER_KEY);
        return { ok: false, message: 'Account not found.' };
      }

      await AsyncStorage.setItem(USERS_KEY, JSON.stringify(updatedUsers));
      await AsyncStorage.removeItem(CURRENT_USER_KEY);
      return { ok: true };
    } catch {
      return { ok: false, message: 'Unable to delete account.' };
    }
  },

  setPendingRegistration: async (data = {}) => {
    try {
      purgeLegacySensitiveStorage();
      const payload = {
        name: String(data.name || '').trim(),
        mobile: normalizeIndianMobileNumber(data.mobile || ''),
        email: String(data.email || '').trim().toLowerCase(),
        password: String(data.password || ''),
        referral_code_used: data.referral_code_used ? String(data.referral_code_used).trim() : '',
        profile_image: String(data.profile_image || ''),
        bio: String(data.bio || '').trim(),
        // ✅ Server registration location poori hone ke baad hogi — isliye form ka poora data (OTP ke saath) yahin rakhte hain
        first_name: String(data.first_name || '').trim(),
        middle_name: String(data.middle_name || '').trim(),
        last_name: String(data.last_name || '').trim(),
        referral_code: String(data.referral_code || '').trim(),
        otp: String(data.otp || '').trim(),
        // ✅ Location (names + available IDs) — register API ko saath me jaayega
        state: String(data.state || '').trim(),
        district: String(data.district || '').trim(),
        taluka: String(data.taluka || '').trim(),
        village: String(data.village || '').trim(),
        state_id: data.state_id ? String(data.state_id) : '',
        district_id: data.district_id ? String(data.district_id) : '',
        taluka_id: data.taluka_id ? String(data.taluka_id) : '',
        village_id: data.village_id ? String(data.village_id) : '',
        server_registered: Boolean(data.server_registered),
        created_at: new Date().toISOString(),
      };
      if (!payload.email) return false;
      // 🔒 Sirf memory (expiry ke saath) — password/OTP kabhi AsyncStorage me nahi jayega
      holdPendingRegistration(payload, PENDING_REG_TTL_MS);
      return true;
    } catch {
      return false;
    }
  },

  getPendingRegistration: async () => {
    try {
      const parsed = _pendingRegistrationMemory;
      if (!parsed || !parsed.email) return null;
      if (parsed.expires_at && Date.now() > parsed.expires_at) { wipePendingRegistrationMemory(); return null; }
      return {
        ...parsed,
        email: String(parsed.email).trim().toLowerCase(),
      };
    } catch {
      return null;
    }
  },

  // ✅ Account server par TABHI banta hai jab user location (state/district/taluka/village) poori kar leta hai.
  // Pehle Register screen par hi ban jaata tha, isliye beech me back karne par bhi data save ho jaata tha.
  commitPendingRegistration: async () => {
    const pending = await UserStore.getPendingRegistration();
    if (!pending?.email) {
      return { ok: false, missing: true, message: 'Registration data not found. Please register again.' };
    }
    if (pending.server_registered) return { ok: true, pending };
    const result = await AuthAPI.register({
      firstName: pending.first_name || String(pending.name || '').split(' ')[0] || '',
      middleName: pending.middle_name || '',
      lastName: pending.last_name || '',
      mobile: pending.mobile,
      email: pending.email,
      password: pending.password,
      referralCode: pending.referral_code || pending.referral_code_used || '',
      profileImage: pending.profile_image || '',
      otp: pending.otp || '',
      state: pending.state, district: pending.district, taluka: pending.taluka, village: pending.village,
      stateId: pending.state_id, districtId: pending.district_id, talukaId: pending.taluka_id, villageId: pending.village_id,
    });
    if (!result.ok) {
      return {
        ok: false,
        errors: result.errors || {},
        otpError: Boolean(result.otpError),
        isNetwork: Boolean(result.isNetwork),
        message: result.message || (result.otpError
          ? 'OTP expired or invalid. Please verify your email again.'
          : 'Registration failed. Please try again.'),
      };
    }
    // 🔒 OTP use ho chuka — turant memory se hata do; password sirf local save (saveUser) tak chahiye
    const { expires_at: _exp, ...rest } = pending;
    const done = { ...rest, server_registered: true, otp: '' };
    holdPendingRegistration(done, PENDING_REG_DONE_TTL_MS);
    return { ok: true, pending: done, token: result.token || result.data?.token || null };
  },

  clearPendingRegistration: async () => {
    wipePendingRegistrationMemory();
    try {
      await AsyncStorage.removeItem(PENDING_REG_KEY); // purana leftover bhi saaf
      return true;
    } catch {
      return false;
    }
  },

  getReferralSummary: async () => {
    try {
      const currentUser = await UserStore.getCurrentUser();
      if (!currentUser) return null;

      const users = await getUsersFromStorage();
      const directReferrals = users.filter((u) => u.referred_by === currentUser.email);
      const validReferrals = directReferrals.filter((u) => Boolean(u.referral_qualified || u.is_subscribed));
      const validCount = validReferrals.length;
      const currentTier = getReferralTier(validCount);
      const nextTier = getNextReferralTier(validCount);

      return {
        my_referral_code: currentUser.my_referral_code || '',
        referral_count: validCount,
        total_referrals: directReferrals.length,
        pending_referrals: Math.max(0, directReferrals.length - validCount),
        rank: currentTier.rank,
        bonus: currentTier.bonus,
        next_rank: nextTier,
        tiers: [...RANK_TIERS].reverse().filter((tier) => tier.rank !== 'Member'),
        direct_referrals: directReferrals.map((u) => ({
          name: u.name,
          email: u.email,
          join_date: u.join_date,
          rank: u.rank,
          state: u.state,
          qualified: Boolean(u.referral_qualified || u.is_subscribed),
          subscription: u.subscription_plan?.plan_name || '',
        })),
      };
    } catch { return null; }
  },

  getMyNetwork: async () => {
    try {
      const currentUser = await UserStore.getCurrentUser();
      if (!currentUser) return null;

      const users = await getUsersFromStorage();
      const usersByEmail = new Map(users.map((u) => [u.email, u]));

      // ✅ FIX: sirf apna account aur wahi users dikhao jinhone tumhara referral
      // use kiya hai (referred_by === currentUser.email) — baaki sabhi app-wide
      // users pehle yahan bina filter ke aa jaate the.
      const downlineEmails = new Set([String(currentUser.email || '').trim().toLowerCase()]);
      for (let i = 0; i < 5; i++) {
        users.forEach((u) => {
          const parent = String(u.referred_by || '').trim().toLowerCase();
          if (parent && downlineEmails.has(parent)) {
            downlineEmails.add(String(u.email || '').trim().toLowerCase());
          }
        });
      }
      const rows = users
        .filter((user) => downlineEmails.has(String(user.email || '').trim().toLowerCase()))
        .map((user) => ({
          user_id: user.email,
          name: user.name || 'Unnamed User',
          mobile: user.mobile || '-',
          state: user.state || '-',
          rank: user.rank || 'Member',
          role: user.role || 'free',
          role_label: getRoleLabel(user.role || 'free'),
          subscription_type: user.subscription_type || user.role || 'free',
          subscription_plan: user.subscription_plan || null,
          is_subscribed: hasActiveSubscription(user),
          referred_by: user.referred_by || 'Direct Signup',
          level: getLevelFromCurrentUser(user, currentUser, usersByEmail),
          join_date: user.join_date || '2026-03-24',
          commission: Number(user.total_commission || 0),
          isCurrentUser: user.email === currentUser.email,
        }))
        .sort((a, b) => {
          if (a.isCurrentUser) return -1;
          if (b.isCurrentUser) return 1;
          return a.name.localeCompare(b.name);
        });

      // Apni khud ki row network list / member count me nahi aani chahiye — sirf mere referred members.
      // (Commission total me apna commission phir bhi gina jaata hai, isliye total alag nikaal rahe hain.)
      const memberRows = rows.filter((r) => !r.isCurrentUser);
      let localCommissionTotal = rows.reduce((sum, r) => sum + (Number(r.commission) || 0), 0);
      let backendCommission = null; // server ka total (sabhi devices par same)
      const selfEmail = String(currentUser.email || '').trim().toLowerCase();
      const selfMobile = String(currentUser.mobile || currentUser.phone || '').replace(/\D/g, '').slice(-10);
      // ✅ Backend se wo log jinhone MERA referral code use kiya (dusre device ke bhi)
      let mergedRows = memberRows;
      try {
        const refRes = await AuthAPI.getReferrals();
        if (refRes?.ok) {
          // Referral APIs have returned both an object and a paginated array
          // under different key names. Read all supported shapes so linked
          // members registered on another device are not silently hidden.
          const payload = refRes.data || {};
          const root = Array.isArray(payload?.data) ? payload : (payload?.data || payload);
          const nestedRoot = root?.referral || root?.network_summary || {};
          const rawBackendCommission = root.total_commission ?? root.commission;
          if (rawBackendCommission !== undefined && rawBackendCommission !== null && Number.isFinite(Number(rawBackendCommission))) {
            backendCommission = Number(rawBackendCommission);
          }
          const arrayValue = (...values) => {
            for (const value of values) {
              if (Array.isArray(value)) return value;
              if (Array.isArray(value?.data)) return value.data;
            }
            return [];
          };
          const apiUsers = Array.isArray(root) ? root : arrayValue(
            root.referred_users, root.referredUsers, root.referral_users, root.referralUsers,
            root.referred_members, root.referredMembers, root.members, root.network,
            root.downline, root.referrals, root.users, root.results, root.data,
            nestedRoot.referred_users, nestedRoot.referrals, nestedRoot.members, nestedRoot.users,
          );
          const truthy = (v) => v === true || v === 1 || v === '1' || String(v || '').toLowerCase() === 'active';
          // Phone numbers can be shared by family/team accounts. Email is the
          // real identity, so never hide a referral merely because its phone
          // number matches the current account's phone.
          const seenEmails = new Set();
          const seenMobiles = new Set();
          if (selfEmail) seenEmails.add(selfEmail);
          if (selfMobile) seenMobiles.add(selfMobile);
          memberRows.forEach((r) => {
            const id = String(r.user_id || '').trim().toLowerCase();
            const mob = String(r.mobile || '').replace(/\D/g, '').slice(-10);
            if (id) seenEmails.add(id);
            if (mob) seenMobiles.add(mob);
          });
          const extra = [];
          if (apiUsers.length) console.log('[getMyNetwork] referred user sample:', JSON.stringify(apiUsers[0]));
          apiUsers.forEach((raw, idx) => {
            const u = { ...(raw?.user || raw?.referred_user || raw?.member || {}), ...raw };
            const email = String(u.email || u.email_address || '').trim().toLowerCase();
            const mobile = String(u.phone || u.mobile || u.mobile_number || u.mobile_no || u.phone_number || '').replace(/\D/g, '').slice(-10);
            if ((email && seenEmails.has(email)) || (!email && mobile && seenMobiles.has(mobile))) return;
            const fullName = String(
              u.name || u.full_name || u.fullname || u.user_name || u.username ||
              [u.firstname || u.first_name, u.middlename || u.middle_name, u.lastname || u.last_name].filter(Boolean).join(' ') || ''
            ).trim() || 'Unnamed User';
            const role = u.role || u.subscription_type || 'free';
            extra.push({
              user_id: email || `api-${u.id ?? idx}`,
              name: fullName,
              mobile: mobile || '-',
              state: u.state || '-',
              rank: u.rank || 'Member',
              role,
              role_label: getRoleLabel(role),
              subscription_type: u.subscription_type || role,
              subscription_plan: u.subscription_plan || null,
              is_subscribed: truthy(u.is_subscribed ?? u.subscribed ?? u.has_subscription ?? u.status),
              referred_by: currentUser.email,
              level: String(u.level || '1'),
              join_date: String(u.created_at || u.join_date || '').slice(0, 10) || '-',
              commission: Number(u.commission ?? u.total_commission ?? 0) || 0,
              isCurrentUser: false,
            });
            if (email) seenEmails.add(email);
            if (mobile) seenMobiles.add(mobile);
          });
          extra.sort((a, b) => a.name.localeCompare(b.name));
          mergedRows = [...memberRows, ...extra];
          localCommissionTotal += extra.reduce((sum, r) => sum + (Number(r.commission) || 0), 0);
        }
      } catch (e) {
        console.warn('[getMyNetwork] backend referred_users failed:', e);
      }

      return {
        currentUser,
        totalMembers: mergedRows.length,
        linkedMembers: mergedRows.filter((r) => r.level !== '-' && !r.isCurrentUser).length,
        rows: mergedRows,
        // Total commission: server ka total (phone/web sync) aur is device ka local total — jo bada ho wo.
        // ✅ FIX: server total hi source of truth (local fake commission mix mat karo)
        total_commission: backendCommission !== null ? backendCommission : localCommissionTotal,
      };
    } catch { return null; }
  },
  getWalletSummary: async () => {
    try {
      // ✅ Parallelize all three calls at once for 2x faster wallet dashboard load
      const [walletRes, txnRes, network] = await Promise.all([
        AuthAPI.getWalletApi(),
        AuthAPI.getWalletTransactionsApi({ perPage: 50 }),
        UserStore.getMyNetwork().catch(() => null),
      ]);
      if (!walletRes.ok || !walletRes.wallet) return null;
      const w = walletRes.wallet;
      const transactions = normalizeWalletTransactions(txnRes.ok ? txnRes.transactions : []);
      // ✅ FIX: server ka total_commission pehle se withdrawable_balance me hai — dobara mat jodo.
      // Expected = sirf pending commission.
      const expectedCommission = Number(w.pending_commission) || 0;
      return {
        expected_commission: expectedCommission,
        // Total Balance = wallet ka paisa + network commission (dono ka total)
        total_balance: (Number(w.withdrawable_balance) || 0) + expectedCommission,
        total_credit: w.total_earned || 0,
        total_debit: Math.max((w.total_earned || 0) - (w.withdrawable_balance || 0) - (w.pending_commission || 0), 0),
        transactions,
        wallet: w,
      };
    } catch { return null; }
  },

  getWithdrawSummary: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return null;
      const [walletRes, withdrawalsRes] = await Promise.all([
        AuthAPI.getWalletApi(),
        AuthAPI.getWalletWithdrawalsApi({ perPage: 100 }),
      ]);
      // ✅ Parallelize additional page fetches (up to 3 pages) instead of sequential loop
      if (withdrawalsRes.ok && withdrawalsRes.meta?.last_page > 1) {
        const last = Math.min(Number(withdrawalsRes.meta.last_page) || 1, 3);
        const extraPagePromises = [];
        for (let pg = 2; pg <= last; pg += 1) {
          extraPagePromises.push(AuthAPI.getWalletWithdrawalsApi({ page: pg, perPage: 100 }));
        }
        const extraResults = await Promise.all(extraPagePromises);
        extraResults.forEach((more) => {
          if (more.ok && Array.isArray(more.requests)) {
            withdrawalsRes.requests = [...withdrawalsRes.requests, ...more.requests];
          }
        });
      }
      if (!walletRes.ok || !walletRes.wallet) return null;
      const wallet = walletRes.wallet;
      const requests = normalizeWithdrawRequests(withdrawalsRes.ok ? withdrawalsRes.requests : [])
        .sort((a, b) => new Date(b.date) - new Date(a.date));
      return { currentUser: user, wallet, available_balance: wallet.withdrawable_balance || 0, requests };
    } catch { return null; }
  },

  createWithdrawRequest: async (payload) => {
    try {
      const res = await AuthAPI.createWithdrawalApi(payload);
      if (!res.ok) return { ok: false, message: res.message, errors: res.errors };
      return { ok: true, request: res.withdrawal, wallet: res.wallet };
    } catch { return { ok: false, message: 'Unable to create withdrawal request.' }; }
  },

  cancelWithdrawRequest: async (id) => {
    try {
      const res = await AuthAPI.cancelWithdrawalApi(id);
      if (!res.ok) return { ok: false, message: res.message };
      return { ok: true, wallet: res.wallet };
    } catch { return { ok: false, message: 'Unable to cancel withdrawal request.' }; }
  },

  // ✅ FIX: Backend se subscription ki real truth fetch karke local storage sync karo
  // Isse "buy karne ke baad bhi subscribe maang raha hai" wala mismatch bug fix hoga
  syncRoleSubscriptionV3: async (existingUser) => {
    try {
      const user = existingUser || await UserStore.getCurrentUser();
      if (!user) return null;
      const userEmail = String(user.email || '').trim().toLowerCase();
      if (!UserStore._syncSubCache) UserStore._syncSubCache = new Map();
      const cachedSub = userEmail ? UserStore._syncSubCache.get(userEmail) : null;
      if (cachedSub && (Date.now() - cachedSub.timestamp < 15000)) {
        return cachedSub.data;
      }

      const toList = (r) => {
        if (!r) return [];
        if (Array.isArray(r)) return r;
        if (typeof r === 'object') {
          const inner = r.user_subscriptions || r.subscriptions || r.data || r.role_subscriptions || r.items;
          if (Array.isArray(inner)) return inner;
          if (inner && typeof inner === 'object') return [inner];
          return [r];
        }
        return [];
      };

      const [roleRes, allRes] = await Promise.all([
        AuthAPI.getMyRoleSubscriptions(),
        AuthAPI.getMySubscriptions(),
      ]);
      if (!roleRes?.ok && !allRes?.ok) return user;

      const roleList = roleRes?.ok ? toList(roleRes.subscriptions) : [];
      const allList = allRes?.ok
        ? toList(allRes.subscriptions).filter((s) =>
          /role|member|premium/.test(String(s.type || s.category || s.subscription_type || s.plan_type || s.module || '').toLowerCase()))
        : [];
      const subs = [...roleList, ...allList];
      console.log('[syncRoleSubscriptionV3] role list:', JSON.stringify(roleRes?.subscriptions), '| combined list:', JSON.stringify(allRes?.subscriptions));

      const num = (...vals) => {
        for (const v of vals) {
          if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) return Number(v);
        }
        return null;
      };
      const LIVE_WORDS = ['active', 'success', 'paid'];
      const DEAD_WORDS = ['expired', 'inactive', 'cancelled', 'canceled', 'failed', 'refunded'];
      const isExpiredByDate = (s) => {
        const exp = s.expires_at || s.expiry || s.end_date;
        if (!exp) return false;
        const t = new Date(`${String(exp).slice(0, 10)}T23:59:59`).getTime();
        return Number.isFinite(t) && Date.now() > t;
      };
      const stateOf = (s = {}) => {
        const st = String(s.status ?? '').toLowerCase();
        if (DEAD_WORDS.includes(st) || isExpiredByDate(s)) return 'dead';
        const ps = s.payment_status;
        const hasPs = ps !== undefined && ps !== null && ps !== '';
        if (hasPs && Number(ps) !== 1 && !LIVE_WORDS.includes(st)) return 'pending';
        return 'live';
      };
      const stampOf = (s = {}) => String(s.purchased_at || s.created_at || '');
      const activeSub = subs.filter((s) => stateOf(s) === 'live').sort((a, b) => stampOf(b).localeCompare(stampOf(a)))[0];

      if (!activeSub) {
        const boughtAt = new Date(user.subscription_plan?.purchased_at || 0).getTime();
        const isFresh = Number.isFinite(boughtAt) && (Date.now() - boughtAt) < 10 * 60 * 1000;
        const allDead = subs.length > 0 && subs.every((s) => stateOf(s) === 'dead');
        if (allDead && user.is_subscribed && !isFresh) {
          const downgraded = await UserStore.updateUser(user.email, {
            is_subscribed: false,
            role: 'free',
            role_label: getRoleLabel('free'),
            subscription_type: 'free',
            subscription_plan: null,
            state_seat: null,
            has_blue_tick: false,
          });
          return downgraded || user;
        }
        return user;
      }

      if (!cachedBackendPlans.length) {
        try {
          const plansRes = await AuthAPI.getRoleSubscriptionPlans(user.id);
          if (plansRes.ok && Array.isArray(plansRes.plans)) {
            cachedBackendPlans = plansRes.plans.map(normalizeBackendPlan);
          }
        } catch (e) { /* ignore */ }
      }

      const nested = [activeSub.plan, activeSub.role_subscription_plan, activeSub.subscription_plan, activeSub.subscriptionPlan]
        .find((o) => o && typeof o === 'object') || {};
      const local = user.subscription_plan;
      const planIdRaw = activeSub.plan_id ?? activeSub.role_subscription_plan_id ?? activeSub.subscription_plan_id ?? nested.id ?? activeSub.id;
      const localPlanId = getLocalPlanIdFromBackendId(planIdRaw);
      const nameHint = activeSub.plan_name || activeSub.title || activeSub.name || nested.title || nested.plan_name || nested.name || '';

      // plan dhoondo: pehle user-filtered cache me, phir bina filter wali poori list me, phir naam se
      const findPlan = () => {
        for (const pool of [cachedBackendPlans, roleLookupPlans]) {
          const hit = (localPlanId && pool.find((p) => Number(p.plan_id) === localPlanId))
            || (nameHint && pool.find((p) => String(p.plan_name).trim().toLowerCase() === String(nameHint).trim().toLowerCase()));
          if (hit) return hit;
        }
        return null;
      };
      let matchedPlan = findPlan();
      if (!matchedPlan) {
        try {
          const allPlansRes = await AuthAPI.getRoleSubscriptionPlans(); // bina user filter
          if (allPlansRes.ok && Array.isArray(allPlansRes.plans)) {
            roleLookupPlans = allPlansRes.plans.map(normalizeBackendPlan);
            matchedPlan = findPlan();
          }
        } catch (e) { /* ignore */ }
      }

      const days = num(activeSub.days, activeSub.validity_days, activeSub.duration_days, nested.days, matchedPlan?.validity_days) || 30;
      const today = new Date().toISOString().slice(0, 10);
      const purchasedAt = String(
        activeSub.purchased_at || activeSub.start_date || activeSub.created_at || local?.purchased_at || today
      ).slice(0, 10);
      const expiresAt = String(activeSub.expires_at || activeSub.expiry || activeSub.end_date || '').slice(0, 10)
        || addDaysToDateString(purchasedAt, days);

      const localName = local?.plan_name && local.plan_name !== 'Subscription Plan' ? local.plan_name : '';
      const planName = matchedPlan?.plan_name || nameHint || localName || 'Subscription Plan';
      const newRole = matchedPlan?.role || getRoleFromPlanName(planName);

      // price: plan ka price -> backend ka paid amount -> is device ki payment history -> purana local
      const paidLocal = (Array.isArray(user.payment_history) ? user.payment_history : [])
        .filter((h) => h.module === 'role' && String(h.status).toLowerCase() === 'success'
          && (!localPlanId || String(h.plan_id) === String(localPlanId)))
        .slice(-1)[0];
      // ✅ Priority: backend ka ASLI paid amount pehle (taaki Android/iOS/Web sab par same dikhe),
      // phir plan ka offer price, phir baaki. Device-local values sabse last.
      const price = [
        activeSub.paid_amount, activeSub.amount, activeSub.total_amount, activeSub.final_price,
        matchedPlan?.price, activeSub.offer_price, nested.offer_price, activeSub.price, nested.price,
        paidLocal?.amount, local?.price,
      ].map(Number).find((n) => Number.isFinite(n) && n > 0) ?? 0;

      // roles (designations) — role_id comma-separated (1-6)
      const roleIdRaw = String(matchedPlan?.role_id_raw || activeSub.role_id || nested.role_id || local?.role_id_raw || '');

      // ✅ FIX: backend ke bache hue credits (news post hone par ghatte hain). Naam alag-alag ho sakte hain.
      const backendRemaining = num(
        activeSub.remaining_credits, activeSub.credits_remaining, activeSub.credits_left, activeSub.balance_credits,
        nested.remaining_credits, nested.credits_remaining, nested.credits_left,
      );
      const localRemaining = (local?.remaining_credits === null || local?.remaining_credits === undefined) ? null : Number(local.remaining_credits);
      const creditsUnchanged = backendRemaining === null || backendRemaining === localRemaining || (localRemaining !== null && backendRemaining > localRemaining && String(local?.purchased_at || '').slice(0, 10) === purchasedAt);

      const unchanged = user.is_subscribed && user.role === newRole && local
        && String(local.plan_id) === String(localPlanId ?? planIdRaw ?? local.plan_id)
        && String(local.purchased_at || '').slice(0, 10) === purchasedAt
        && String(local.expires_at || '').slice(0, 10) === expiresAt
        && Number(local.price) > 0 && Boolean(localName)
        && (!roleIdRaw || String(local.role_id_raw || '') === roleIdRaw)
        && creditsUnchanged;
      if (unchanged) return user;

      const mergedPlan = {
        ...(matchedPlan || {}),
        plan_id: localPlanId ?? planIdRaw ?? local?.plan_id,
        plan_name: planName,
        price,
        duration: `${days} Days`,
        validity_days: days,
        role: newRole,
        role_id_raw: roleIdRaw,
        is_premium: Boolean(matchedPlan?.is_premium ?? nested.is_premium ?? activeSub.is_premium),
        purchased_at: purchasedAt,
        expires_at: expiresAt,
        // backend ne bheja to wahi; nahi bheja to local (news post par ghataya hua) value; warna null
        // ✅ FIX: same plan + same purchase me credits sirf GHATTE hain. Backend stale (30) bheje to bhi
        // local ghataya hua (29) value wapas 30 nahi hona chahiye.
        remaining_credits: (() => {
          if (backendRemaining === null) return localRemaining;
          const b = Math.max(0, backendRemaining);
          const samePurchase = local
            && String(local.plan_id) === String(localPlanId ?? planIdRaw ?? local.plan_id)
            && String(local.purchased_at || '').slice(0, 10) === purchasedAt;
          return (samePurchase && localRemaining !== null) ? Math.min(b, localRemaining) : b;
        })(),
      };

      const updatedUser = await UserStore.updateUser(user.email, {
        subscription_plan: mergedPlan,
        subscription_type: newRole,
        role: newRole,
        role_label: getRoleLabel(newRole),
        is_subscribed: true,
        // A replacement plan must fully replace the old plan's benefits.
        // This prevents a previously saved Premium tick from sticking to a
        // non-Premium plan.
        has_blue_tick: isPremiumPlan(mergedPlan),
      });
      return updatedUser || user;
    } catch (err) {
      console.warn('[syncRoleSubscriptionV3] failed:', err);
      return await UserStore.getCurrentUser();
    }
  },

  syncRoleSubscriptionV2: async (existingUser) => {
    return UserStore.syncRoleSubscriptionV3(existingUser);
  },

  // ⚠️ purana version — ab use nahi hota, delete kar sakte ho
  _unusedV2Sync: async (existingUser) => {
    try {
      const user = existingUser || await UserStore.getCurrentUser();
      if (!user) return null;

      // response kisi bhi shape me ho — array / {data:[..]} / {data:{..}} / single object
      const toList = (r) => {
        if (!r) return [];
        if (Array.isArray(r)) return r;
        if (typeof r === 'object') {
          const inner = r.user_subscriptions || r.subscriptions || r.data || r.role_subscriptions || r.items;
          if (Array.isArray(inner)) return inner;
          if (inner && typeof inner === 'object') return [inner];
          return [r];
        }
        return [];
      };

      // dono endpoints try karo: /my-role-subscriptions aur combined /my-subscriptions (type=role)
      const [roleRes, allRes] = await Promise.all([
        AuthAPI.getMyRoleSubscriptions(),
        AuthAPI.getMySubscriptions(),
      ]);
      if (!roleRes?.ok && !allRes?.ok) return user; // network/auth problem — local jaisa hai waisa rehne do

      const roleList = roleRes?.ok ? toList(roleRes.subscriptions) : [];
      const allList = allRes?.ok
        ? toList(allRes.subscriptions).filter((s) =>
          /role|member|premium/.test(String(s.type || s.category || s.subscription_type || s.plan_type || s.module || '').toLowerCase()))
        : [];
      const subs = [...roleList, ...allList];
      console.log('[syncRoleSubscriptionV2] role list:', JSON.stringify(roleRes?.subscriptions), '| combined list:', JSON.stringify(allRes?.subscriptions));

      const num = (...vals) => {
        for (const v of vals) {
          if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) return Number(v);
        }
        return null;
      };
      const LIVE_WORDS = ['active', 'success', 'paid'];
      const DEAD_WORDS = ['expired', 'inactive', 'cancelled', 'canceled', 'failed', 'refunded'];
      const isExpiredByDate = (s) => {
        const exp = s.expires_at || s.expiry || s.end_date;
        if (!exp) return false;
        const t = new Date(`${String(exp).slice(0, 10)}T23:59:59`).getTime();
        return Number.isFinite(t) && Date.now() > t;
      };
      // 'live' | 'pending' | 'dead'
      const stateOf = (s = {}) => {
        const st = String(s.status ?? '').toLowerCase();
        if (DEAD_WORDS.includes(st) || isExpiredByDate(s)) return 'dead';
        const ps = s.payment_status;
        const hasPs = ps !== undefined && ps !== null && ps !== '';
        if (hasPs && Number(ps) !== 1 && !LIVE_WORDS.includes(st)) return 'pending';
        return 'live';
      };
      const stampOf = (s = {}) => String(s.purchased_at || s.created_at || '');
      const activeSub = subs.filter((s) => stateOf(s) === 'live').sort((a, b) => stampOf(b).localeCompare(stampOf(a)))[0];

      if (!activeSub) {
        // sirf tab downgrade karo jab backend me entries hon aur SAB clearly expire/cancel ho chuki hon.
        // Khaali list, pending, ya samajh na aane wali response pe kabhi downgrade nahi.
        const boughtAt = new Date(user.subscription_plan?.purchased_at || 0).getTime();
        const isFresh = Number.isFinite(boughtAt) && (Date.now() - boughtAt) < 10 * 60 * 1000;
        const allDead = subs.length > 0 && subs.every((s) => stateOf(s) === 'dead');
        if (allDead && user.is_subscribed && !isFresh) {
          const downgraded = await UserStore.updateUser(user.email, {
            is_subscribed: false,
            role: 'free',
            role_label: getRoleLabel('free'),
            subscription_type: 'free',
            subscription_plan: null,
            state_seat: null,
          });
          return downgraded || user;
        }
        return user;
      }

      // plans cache khaali ho (naya device / fresh login) to pehle plans laao
      if (!cachedBackendPlans.length) {
        try {
          const plansRes = await AuthAPI.getRoleSubscriptionPlans(user.id);
          if (plansRes.ok && Array.isArray(plansRes.plans)) {
            cachedBackendPlans = plansRes.plans.map(normalizeBackendPlan);
          }
        } catch (e) { /* plans na mile to bhi backend ke data se plan bana lenge */ }
      }

      const planIdRaw = activeSub.plan_id ?? activeSub.role_subscription_plan_id ?? activeSub.subscription_plan_id ?? activeSub.id;
      const localPlanId = getLocalPlanIdFromBackendId(planIdRaw);
      const matchedPlan = localPlanId ? (cachedBackendPlans.find((p) => Number(p.plan_id) === localPlanId) || null) : null;

      const days = num(activeSub.days, activeSub.validity_days, activeSub.duration_days, matchedPlan?.validity_days) || 30;
      const today = new Date().toISOString().slice(0, 10);
      const purchasedAt = String(
        activeSub.purchased_at || activeSub.start_date || activeSub.created_at || user.subscription_plan?.purchased_at || today
      ).slice(0, 10);
      const expiresAt = String(activeSub.expires_at || activeSub.seat?.expires_at || activeSub.expiry || activeSub.end_date || '').slice(0, 10)
        || addDaysToDateString(purchasedAt, days);
      // ✅ NEW: backend ab subscription ke andar `seat` {state,district,taluka,village,expires_at} deta hai —
      // isse active plan ki chuni hui location milti hai ("My Role Subscription" me dikhane ke liye,
      // aur level plan sirf usi location par "Currently active" dikhe uske liye).
      const seatObj = (activeSub.seat && typeof activeSub.seat === 'object') ? activeSub.seat : null;
      const seatLoc = seatObj
        ? trimLocationToLevel(matchedPlan?.location_level || normalizeLocationLevel(seatObj.level), {
          state: seatObj.state, district: seatObj.district, taluka: seatObj.taluka, village: seatObj.village,
        })
        : null;
      const sameSeatLoc = !seatLoc || ['state', 'district', 'taluka', 'village'].every((k) =>
        String(user.subscription_plan?.[k] || '').trim().toLowerCase() === String(seatLoc[k] || '').trim().toLowerCase());
      const planName = matchedPlan?.plan_name || activeSub.plan_name || activeSub.title || activeSub.name
        || activeSub.plan?.title || user.subscription_plan?.plan_name || 'Subscription Plan';
      const newRole = matchedPlan?.role || getRoleFromPlanName(planName);

      const local = user.subscription_plan;
      const unchanged = user.is_subscribed && user.role === newRole && local
        && String(local.plan_id) === String(localPlanId ?? planIdRaw ?? local.plan_id)
        && String(local.purchased_at || '').slice(0, 10) === purchasedAt
        && String(local.expires_at || '').slice(0, 10) === expiresAt
        && sameSeatLoc;
      if (unchanged) return user;

      const mergedPlan = {
        ...(matchedPlan || {}),
        ...(seatLoc || {}),
        plan_id: localPlanId ?? planIdRaw ?? local?.plan_id,
        plan_name: planName,
        price: matchedPlan?.price ?? num(activeSub.price, activeSub.amount, activeSub.plan?.price, local?.price) ?? 0,
        duration: `${days} Days`,
        validity_days: days,
        role: newRole,
        purchased_at: purchasedAt,
        expires_at: expiresAt,
      };

      const updatedUser = await UserStore.updateUser(user.email, {
        subscription_plan: mergedPlan,
        subscription_type: newRole,
        role: newRole,
        role_label: getRoleLabel(newRole),
        is_subscribed: true,
      });
      return updatedUser || user;
    } catch (err) {
      console.warn('[syncRoleSubscriptionV2] failed:', err);
      return await UserStore.getCurrentUser();
    }
  },

  syncSubscriptionFromBackend: async (existingUser) => {
    return UserStore.syncRoleSubscriptionV2(existingUser);
  },

  // ⚠️ purana version — ab use nahi hota, delete kar sakte ho
  _unusedOldSyncSubscription: async (existingUser) => {
    try {
      const user = existingUser || await UserStore.getCurrentUser();
      if (!user) return null;

      const res = await AuthAPI.getMyRoleSubscriptions();
      if (!res.ok) return user;

      // response kisi bhi shape me ho (array / {data:[..]} / single object) — sab handle
      let raw = res.subscriptions;
      if (raw && !Array.isArray(raw)) raw = raw.subscriptions || raw.data || raw.role_subscriptions || [raw];
      const subs = Array.isArray(raw) ? raw : [];
      console.log('[syncSubscriptionFromBackend] backend subs:', JSON.stringify(subs));

      const num = (...vals) => {
        for (const v of vals) {
          if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) return Number(v);
        }
        return null;
      };
      const isLive = (s = {}) => {
        const st = String(s.status || '').toLowerCase();
        const paid = Number(s.payment_status) === 1 || ['active', 'success', 'paid'].includes(st);
        if (!paid) return false;
        const exp = s.expires_at || s.expiry || s.end_date;
        if (exp) {
          const t = new Date(`${String(exp).slice(0, 10)}T23:59:59`).getTime();
          if (Number.isFinite(t) && Date.now() > t) return false;
        }
        return true;
      };
      const stampOf = (s = {}) => String(s.purchased_at || s.created_at || '');
      const activeSub = subs.filter(isLive).sort((a, b) => stampOf(b).localeCompare(stampOf(a)))[0];

      if (!activeSub) {
        // abhi kiya hua purchase (10 min ke andar) ho to backend delay ki wajah se downgrade mat karo
        const boughtAt = new Date(user.subscription_plan?.purchased_at || 0).getTime();
        const isFresh = Number.isFinite(boughtAt) && (Date.now() - boughtAt) < 10 * 60 * 1000;
        if (Array.isArray(raw) && user.is_subscribed && !isFresh) {
          const downgraded = await UserStore.updateUser(user.email, {
            is_subscribed: false,
            role: 'free',
            role_label: getRoleLabel('free'),
            subscription_type: 'free',
            subscription_plan: null,
            state_seat: null,
          });
          return downgraded || user;
        }
        return user;
      }

      // ✅ FIX: plans cache khaali ho (naya device / fresh login) to pehle plans laao,
      // warna matchedPlan null rehta tha aur subscription_plan null save ho jata tha
      if (!cachedBackendPlans.length) {
        try {
          const plansRes = await AuthAPI.getRoleSubscriptionPlans(user.id);
          if (plansRes.ok && Array.isArray(plansRes.plans)) {
            cachedBackendPlans = plansRes.plans.map(normalizeBackendPlan);
          }
        } catch (e) { /* plans na mile to bhi backend ke subscription data se plan bana lenge */ }
      }

      const planIdRaw = activeSub.plan_id ?? activeSub.role_subscription_plan_id ?? activeSub.subscription_plan_id;
      const localPlanId = getLocalPlanIdFromBackendId(planIdRaw);
      const matchedPlan = localPlanId ? (cachedBackendPlans.find((p) => Number(p.plan_id) === localPlanId) || null) : null;

      const days = num(activeSub.days, activeSub.validity_days, activeSub.duration_days, matchedPlan?.validity_days) || 30;
      const today = new Date().toISOString().slice(0, 10);
      const purchasedAt = String(
        activeSub.purchased_at || activeSub.start_date || activeSub.created_at || user.subscription_plan?.purchased_at || today
      ).slice(0, 10);
      const expiresAt = String(activeSub.expires_at || activeSub.expiry || activeSub.end_date || '').slice(0, 10)
        || addDaysToDateString(purchasedAt, days);
      const planName = matchedPlan?.plan_name || activeSub.plan_name || activeSub.title || activeSub.name
        || activeSub.plan?.title || user.subscription_plan?.plan_name || 'Subscription Plan';
      const newRole = matchedPlan?.role || getRoleFromPlanName(planName);

      const local = user.subscription_plan;
      const unchanged = user.is_subscribed && user.role === newRole && local
        && String(local.plan_id) === String(localPlanId ?? planIdRaw ?? local.plan_id)
        && String(local.purchased_at || '').slice(0, 10) === purchasedAt
        && String(local.expires_at || '').slice(0, 10) === expiresAt;
      if (unchanged) return user;

      const mergedPlan = {
        ...(matchedPlan || {}),
        plan_id: localPlanId ?? planIdRaw ?? local?.plan_id,
        plan_name: planName,
        price: matchedPlan?.price ?? num(activeSub.price, activeSub.amount, activeSub.plan?.price, local?.price) ?? 0,
        duration: `${days} Days`,
        validity_days: days,
        role: newRole,
        purchased_at: purchasedAt,
        expires_at: expiresAt,
      };

      const updatedUser = await UserStore.updateUser(user.email, {
        subscription_plan: mergedPlan,
        subscription_type: newRole,
        role: newRole,
        role_label: getRoleLabel(newRole),
        is_subscribed: true,
      });

      return updatedUser || user;
    } catch {
      return await UserStore.getCurrentUser();
    }
  },

  // ⚠️ purana version — ab use nahi hota (naya upar wala hai). Chaho to delete kar sakte ho.
  _oldSyncSubscriptionFromBackend: async (existingUser) => {
    try {
      const user = existingUser || await UserStore.getCurrentUser();
      if (!user) return null;

      const res = await AuthAPI.getMyRoleSubscriptions();
      if (!res.ok) return user;

      const subs = Array.isArray(res.subscriptions)
        ? res.subscriptions
        : (res.subscriptions ? [res.subscriptions] : []);

      const activeSub = subs.find(
        (s) => Number(s.payment_status) === 1 || String(s.status || '').toLowerCase() === 'active'
      );
      if (!activeSub) {
        // ✅ AUTO-EXPIRE: backend confirm karta hai ki ab koi active subscription
        // nahi hai — local user ko bhi turant common bana do.
        if (user.is_subscribed) {
          const downgraded = await UserStore.updateUser(user.email, {
            is_subscribed: false,
            role: 'free',
            role_label: getRoleLabel('free'),
            subscription_type: 'free',
            subscription_plan: null,
            state_seat: null,
          });
          return downgraded || user;
        }
        return user;
      }


      const localPlanId = getLocalPlanIdFromBackendId(activeSub.plan_id);
      if (!localPlanId) return user;

      // ✅ FIX: dummy array ki jagah cached backend plans se match karo
      const matchedPlan = cachedBackendPlans.find((p) => p.plan_id === localPlanId) || null;
      const newRole = matchedPlan ? matchedPlan.role : getRoleFromPlanName(activeSub.plan_name || activeSub.name || '');

      const backendExpiresAt = activeSub.expires_at || activeSub.expiry || null;
      const expiryUnchanged = !backendExpiresAt || backendExpiresAt === user.subscription_plan?.expires_at;
      if (user.role === newRole && user.is_subscribed && expiryUnchanged) return user;

      const mergedPlan = matchedPlan
        ? {
          ...matchedPlan,
          purchased_at: activeSub.purchased_at || activeSub.created_at || user.subscription_plan?.purchased_at || null,
          expires_at: activeSub.expires_at || activeSub.expiry || user.subscription_plan?.expires_at || null,
        }
        : user.subscription_plan;

      const updatedUser = await UserStore.updateUser(user.email, {
        subscription_plan: mergedPlan,
        subscription_type: newRole,
        role: newRole,
        role_label: getRoleLabel(newRole),
        is_subscribed: true,
      });

      return updatedUser || user;
    } catch {
      return await UserStore.getCurrentUser();
    }
  },   // 👈 YE COMMA hona chahiye, semicolon ya kuch aur nahi

  // ✅ FIX: Ye asli getStateSeatSummary tha — pehle galti se naam badal gaya tha
  getStateSeatSummary: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return null;

      const state = String(user.state || '').trim();
      const current_seat = normalizeStateSeat(user.state_seat);

      // ✅ state minimum chahiye hi hai (state-level plans ke liye bhi)
      if (!state) {
        return {
          currentUser: user,
          state: '',
          current_seat,
          seats: STATE_SEAT_ROLES.map((role) => ({ ...role, status: 'disabled' })),
        };
      }

      const allocations = await getStateSeatAllocationsFromStorage();
      const now = Date.now();

      const seats = STATE_SEAT_ROLES.map((role) => {
        // ✅ "Pratinidhi" kabhi lock nahi hoti — hamesha available rahegi
        if (UNLIMITED_SEAT_IDS.includes(role.id)) {
          const status = current_seat?.seat_id === role.id ? 'mine' : 'available';
          return { ...role, status };
        }

        // ✅ FIX: is role ka jo plan admin ne banaya hai, uske apne
        // state/district/taluka fields se decide hoga lock kis level par hai
        const matchedPlan = findPlanForSeat(role.id, user);
        const scopeKey = getPlanSeatScopeKey(matchedPlan, user);
        if (!scopeKey) {
          return { ...role, status: current_seat?.seat_id === role.id ? 'mine' : 'available' };
        }

        const scopeAlloc = allocations[scopeKey] && typeof allocations[scopeKey] === 'object'
          ? allocations[scopeKey]
          : {};
        const entry = scopeAlloc?.[role.id] || null;
        const expiresAt = entry?.expires_at ? new Date(entry.expires_at).getTime() : null;
        const isExpired = expiresAt !== null && !Number.isNaN(expiresAt) && expiresAt < now;
        const takenBy = (!isExpired && entry?.email) ? String(entry.email).trim().toLowerCase() : '';
        const status = takenBy
          ? (takenBy === user.email ? 'mine' : 'taken')
          : 'available';
        return { ...role, status };
      });

      return { currentUser: user, state, current_seat, seats };
    } catch { return null; }
  },

  // ✅ FAST: active plan sirf local saved user se (koi network call nahi) — screen turant dikha sake.
  // Fresh data baad me getSubscriptionSummary() se aata hai.
  getActivePlanQuick: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return null;
      return {
        currentUser: user,
        activePlan: UserStore.buildActivePlan(user, cachedBackendPlans),
        plans: cachedBackendPlans,
        currentRole: user.role || 'free',
        currentRoleLabel: getRoleLabel(user.role || 'free'),
      };
    } catch { return null; }
  },

  buildActivePlan: (user, plans = []) => {
    if (!hasActiveSubscription(user)) return null;
    const ap = normalizeSubscriptionPlan(user.subscription_plan);
    if (!ap) return null;
    const known = [...plans, ...roleLookupPlans].find((p) => String(p.plan_id) === String(ap.plan_id));
    const roleIdRaw = user.subscription_plan?.role_id_raw || ap.role_id_raw || known?.role_id_raw || '';
    const roleNamesStr = UserStore.getSeatRoleNameForPlanRoleId(roleIdRaw);
    const genericName = !ap.plan_name || ap.plan_name === 'Subscription Plan';
    return {
      ...ap,
      plan_name: genericName ? (known?.plan_name || ap.plan_name) : ap.plan_name,
      price: Number(ap.price) > 0 ? ap.price : (known?.price ?? ap.price),
      duration: ap.duration || known?.duration || '',
      // ✅ FIX: bache hue (remaining) credits ko priority — warna 0 bachne par bhi plan ke 30 dikhte the
      credits: ap.remaining_credits !== null && ap.remaining_credits !== undefined
        ? Number(ap.remaining_credits)
        : (Number(ap.credits ?? 0) || Number(known?.credits ?? 0)),
      credits_total: Number(ap.credits ?? 0) || Number(known?.credits ?? 0),
      credits_is_remaining: ap.remaining_credits !== null && ap.remaining_credits !== undefined,
      features: ap.features?.length ? ap.features : (known?.features || []),
      role_id_raw: roleIdRaw,
      role_names: roleNamesStr ? roleNamesStr.split(', ') : [],
    };
  },

  // opts.skipSync = true => backend sync chhod do (filter badalne par baar baar sync ki zaroorat nahi)
  getSubscriptionSummary: async (loc = {}, opts = {}) => {
    // null SIRF tab jab user sach me logged-out ho. Network / server error par ab null nahi
    // aata (pehle null milte hi screen Login par bhej deti thi), balki cached data + loadFailed.
    let baseUser = null;
    try { baseUser = await UserStore.getCurrentUser(); } catch { baseUser = null; }
    if (!baseUser) return null;

    const buildResult = (user, plans, extra = {}) => ({
      currentUser: user,
      activePlan: UserStore.buildActivePlan(user, plans),
      plans,
      currentRole: user.role || 'free',
      currentRoleLabel: getRoleLabel(user.role || 'free'),
      ...extra,
    });

    try {
      let user = baseUser;
      if (!opts.skipSync) {
        try { user = (await UserStore.syncSubscriptionFromBackend(baseUser)) || baseUser; } catch { user = baseUser; }
      }

      // ✅ is_sold har baar fresh chahiye (location/hold ke hisaab se badalta hai) — cache skip
      let plans = [];
      let loadFailed = false;
      const plansRes = await AuthAPI.getRoleSubscriptionPlans(user.id, loc);
      if (plansRes.ok && Array.isArray(plansRes.plans)) {
        plans = plansRes.plans.map(normalizeBackendPlan);
        cachedBackendPlans = plans; // ✅ cache kar liya taaki baar baar fetch na ho
      } else {
        console.warn('[getSubscriptionSummary] Plans fetch failed:', plansRes.message);
        plans = cachedBackendPlans;
        loadFailed = true;
      }

      // ✅ Ab har user ko sabhi states/districts/talukas ke plans dikhenge —
      // user kisi bhi location ka subscription browse aur purchase kar sakta hai.
      return buildResult(user, plans, loadFailed ? { loadFailed: true, loadError: plansRes.message || '' } : {});
    } catch (err) {
      console.warn('[getSubscriptionSummary] failed:', err?.message || err);
      return buildResult(baseUser, cachedBackendPlans, { loadFailed: true, loadError: 'Unable to refresh plans.' });
    }
  },

  getPaymentSummary: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return null;
      return { currentUser: user, pending_order: null, payment_history: normalizePaymentHistory(user.payment_history) };
    } catch { return null; }
  },

  // Backend ki single Payment History API (Role/Ads/Ecom/Quiz) — GET /payment-history
  getPaymentHistory: async (params = {}) => AuthAPI.getPaymentHistory(params),

  // News free-limit ab SIRF backend enforce karta hai (POST /news => 403 NEWS_LIMIT_REACHED).
  // Yahan sirf backend ki last-known `free_posts_remaining` value cache hoti hai (UI hint ke liye).
  // number => free user ke kitne posts bache, null => subscriber / unknown.
  setNewsFreePostsRemaining: async (value) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user?.email) return null;
      const next = value === null || value === undefined || !Number.isFinite(Number(value))
        ? null
        : Math.max(0, Number(value));
      if ((user.free_news_credits ?? null) === next) return next;
      await UserStore.updateUser(user.email, { free_news_credits: next });
      return next;
    } catch { return null; }
  },

  // ✅ FIX: News/Feed post ke baad backend ka `remaining_credits` local active plan me save karo,
  // taaki Subscription Plans ke Active card me "30" ki jagah 29 dikhe.
  // value null/undefined => kuch mat badlo (free user ya backend ne nahi bheja).
  setRoleCreditsRemaining: async (value) => {
    try {
      if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return null;
      const user = await UserStore.getCurrentUser();
      if (!user?.email || !user.subscription_plan) return null;
      const next = Math.max(0, Number(value));
      if (user.subscription_plan.remaining_credits === next) return next;
      await UserStore.updateUser(user.email, {
        subscription_plan: { ...user.subscription_plan, remaining_credits: next },
      });
      // 15 sec ka sync cache purana (30 wala) user lauta deta tha — hata do
      try { UserStore._syncSubCache?.clear?.(); } catch (e) { /* ignore */ }
      return next;
    } catch { return null; }
  },

  // ✅ FIX: post/edit se PEHLE ke bache hue credits (remaining ya, na ho to plan ke total).
  getRoleCreditsRemaining: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      const plan = user?.subscription_plan;
      if (!user?.email || !plan || !UserStore.hasActiveSubscription(user)) return null;
      if (plan.remaining_credits !== null && plan.remaining_credits !== undefined) return Number(plan.remaining_credits);
      const known = [...cachedBackendPlans, ...roleLookupPlans].find((p) => String(p.plan_id) === String(plan.plan_id));
      const total = Number(plan.credits ?? 0) || Number(known?.credits ?? 0);
      return Number.isFinite(total) && total > 0 ? total : null;
    } catch { return null; }
  },

  // ✅ FIX: News/Feed ADD ya EDIT hone par EXACTLY 1 credit minus karo.
  //  - creditsBefore  : post karne se pehle ke bache credits (getRoleCreditsRemaining se)
  //  - backendRemaining: server ne jo bheja (null/stale ho sakta hai)
  // Agar server ka number creditsBefore se kam hai => server sahi ghata raha hai, wahi lo.
  // Warna (server ne nahi bheja ya wahi 30 bheja) => local par creditsBefore - 1.
  consumeRoleCredit: async (creditsBefore, backendRemaining) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user?.email || !user.subscription_plan || !UserStore.hasActiveSubscription(user)) return null;
      const base = (creditsBefore === null || creditsBefore === undefined || !Number.isFinite(Number(creditsBefore)))
        ? await UserStore.getRoleCreditsRemaining()
        : Number(creditsBefore);
      if (base === null || base === undefined || !Number.isFinite(base)) return null;
      const be = (backendRemaining === null || backendRemaining === undefined || backendRemaining === '' || !Number.isFinite(Number(backendRemaining)))
        ? null : Number(backendRemaining);
      const next = Math.max(0, (be !== null && be < base) ? be : base - 1);
      return await UserStore.setRoleCreditsRemaining(next);
    } catch { return null; }
  },

  // Fallback: backend ne remaining_credits nahi diya to local active plan se 1 credit minus karo.
  decrementRoleCreditsLocal: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      const plan = user?.subscription_plan;
      if (!user?.email || !plan || !UserStore.hasActiveSubscription(user)) return null;
      const known = [...cachedBackendPlans, ...roleLookupPlans].find((p) => String(p.plan_id) === String(plan.plan_id));
      const base = (plan.remaining_credits !== null && plan.remaining_credits !== undefined)
        ? Number(plan.remaining_credits)
        : (Number(plan.credits ?? 0) || Number(known?.credits ?? 0));
      if (!Number.isFinite(base) || base <= 0) return null;
      return await UserStore.setRoleCreditsRemaining(base - 1);
    } catch { return null; }
  },

  createPaymentOrder: async ({ plan_id, seat_state, seat_district = '', seat_taluka = '', seat_village = '', seat_role_id, plan: passedPlan = null }) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { error: true, isAuth: true, message: 'Please login again.' };

      const backendPlanId = getBackendPlanId(plan_id);
      if (!backendPlanId) {
        return { error: true, message: 'This plan is not available right now. Please refresh and try again.' };
      }

      const seatMeta = getStateSeatRole(seat_role_id);
      // ✅ Clicked plan screen se seedha aata hai (cache khaali/purana ho sakta hai) — pehle yahi use karo,
      // warna premium plan galti se seat-lock wala plan maana ja sakta tha.
      const planForOrder = passedPlan || cachedBackendPlans.find((p) => p.plan_id === plan_id);
      // ✅ Full location + designation bhejte hain taaki backend seat-uniqueness check kar sake.
      // ✅ Premium plan par seat lock nahi hota — sirf plan_id jaayega
      // ✅ NEW: level plan par sirf level tak ki location bhejo (district plan = state+district),
      // taaki backend ka Sold check exact usi level par ho.
      const orderLoc = trimLocationToLevel(planForOrder?.location_level, {
        state: seat_state, district: seat_district, taluka: seat_taluka, village: seat_village,
      });
      const orderResult = await AuthAPI.purchaseRoleSubscription({
        planId: backendPlanId,
        isPremium: isPremiumPlan(planForOrder),
        state: orderLoc.state,
        district: orderLoc.district,
        taluka: orderLoc.taluka,
        village: orderLoc.village,
      });
      // ✅ 409 seat_unavailable yahin ruk jaata hai — Razorpay checkout khulega hi nahi
      if (!orderResult?.ok) {
        return {
          error: true,
          seatUnavailable: Boolean(orderResult?.seatUnavailable),
          isNetwork: Boolean(orderResult?.isNetwork),
          isAuth: Boolean(orderResult?.isAuth),
          message: orderResult?.message || 'Unable to create order.',
        };
      }
      if (!orderResult.razorpay?.order_id) {
        return { error: true, message: 'Payment could not be started. Please try again.' };
      }
      const activePlan = planForOrder || defaultActiveSubscription;

      return {
        order_id: orderResult.razorpay.order_id,
        amount: orderResult.razorpay.amount,
        plan_id: activePlan.plan_id,
        plan_name: activePlan.plan_name,
        duration: activePlan.duration,
        role: activePlan.role || getRoleFromPlanId(activePlan.plan_id),
        seat_state: seat_state || '',
        seat_district: seat_district || '',
        seat_taluka: seat_taluka || '',
        seat_village: seat_village || '',
        seat_role_id: seat_role_id || '',
        razorpay: orderResult.razorpay, // { key, order_id, amount, currency }
        seat: orderResult.seat || null, // reserved_until yahan milega (Premium par null)
      };
    } catch (err) {
      console.warn('[UserStore.createPaymentOrder] failed:', err?.message || err);
      return { error: true, isNetwork: true, message: 'Unable to create order. Please check your internet connection and try again.' };
    }
  },

  // ✅ NEW: payment fail / cancel — reserved seat turant release karne ke liye.
  // module 'role' -> /role-subscriptions/payment/failed
  // baaki (ads / ecom / quiz) -> purana shared /subscriptions/payment/failed
  markPaymentFailed: async (razorpay_order_id, error_code, error_description, module = 'shared') => {
    try {
      if (!razorpay_order_id) return { ok: false };
      const payload = { razorpay_order_id, error_code, error_description };
      if (module === 'role') return await AuthAPI.markRoleSubscriptionPaymentFailed(payload);
      if (module === 'quiz') return await AuthAPI.markQuizSubscriptionPaymentFailed(payload);
      return await AuthAPI.markSubscriptionPaymentFailed(payload);
    } catch (err) {
      console.error('[UserStore.markPaymentFailed] Error:', err);
      return { ok: false };
    }
  },


  verifyPayment: async ({ razorpay_order_id, razorpay_payment_id, razorpay_signature, plan_id, seat_state, seat_district = '', seat_taluka = '', seat_village = '', seat_role_id, plan: passedPlan }) => {
    try {
      const user = await UserStore.getCurrentUser();

      // ✅ Real verify — signature backend pe check hoti hai
      // (local user na ho tab bhi verify call jayegi, taaki commission/subscription server par ban jaye)
      const verifyRes = await AuthAPI.verifyRoleSubscriptionPayment({
        razorpay_order_id, razorpay_payment_id, razorpay_signature,
      });
      if (verifyRes?.ok) refreshAdsVisibility().catch(() => { });   // plan badla — hide_ads dobara check
      if (!verifyRes?.ok) {
        // ✅ seatUnavailable aage pass karo (409) taaki screen us plan ko Sold mark kar sake.
        // isNetwork / status bhi pass karo taaki caller decide kare: retry (network/5xx) ya final fail (4xx).
        return {
          ok: false,
          seatUnavailable: Boolean(verifyRes?.seatUnavailable),
          isNetwork: Boolean(verifyRes?.isNetwork),
          isAuth: Boolean(verifyRes?.isAuth),
          status: verifyRes?.status,
          message: verifyRes?.message || 'Payment verification failed.',
        };
      }

      if (!user) return { ok: true, role_label: '', user: null }; // server par verify ho chuka hai

      // ✅ FIX: pehle screen se passed asli plan use karo — cache lookup pe depend
      // mat karo (wo khaali ho sakta hai aur silently 'Basic Access' fallback deta
      // tha, jisse "premium" naam kho jaata tha aur role galat set hota tha)
      const basePlan = passedPlan
        || cachedBackendPlans.find((p) => p.plan_id === plan_id)
        || defaultActiveSubscription;
      // ✅ NEW: purchase date + expiry set karo (Ads/Ecom subscription jaisa hi pattern)
      // The verification response is authoritative: seat expiry is assigned
      // by the server only after payment has been verified.
      const verifiedData = verifyRes.data || {};
      const verifiedSubscription = verifiedData.subscription
        || verifiedData.role_subscription
        || verifiedData.data
        || {};
      const verifiedSeat = verifiedData.seat || verifiedSubscription.seat || null;
      const today = new Date().toISOString().slice(0, 10);
      const verifiedPurchasedAt = verifiedSubscription.purchased_at
        || verifiedSubscription.start_date
        || verifiedSubscription.created_at
        || verifiedData.purchased_at
        || today;
      const verifiedExpiresAt = verifiedSeat?.expires_at
        || verifiedSubscription.expires_at
        || verifiedSubscription.expiry
        || verifiedSubscription.end_date
        || verifiedData.expires_at
        || null;
      // ✅ NEW: level plan me location plan par fixed nahi hoti — jo location user ne
      // kharidte waqt chuni (level tak trim karke), wahi active plan ki location banegi.
      const boughtLoc = basePlan.location_level
        ? trimLocationToLevel(basePlan.location_level, {
          state: seat_state || verifiedSeat?.state,
          district: seat_district || verifiedSeat?.district,
          taluka: seat_taluka || verifiedSeat?.taluka,
          village: seat_village || verifiedSeat?.village,
        })
        : null;
      const activePlan = {
        ...basePlan,
        ...(boughtLoc || {}),
        purchased_at: String(verifiedPurchasedAt).slice(0, 10),
        expires_at: verifiedExpiresAt || basePlan.expires_at || addDaysToDateString(today, Number(basePlan.validity_days || 30)),
      };
      const newRole = activePlan.role || getRoleFromPlanName(activePlan.plan_name || '');
      // ✅ FIX: signature verify ho chuka hai matlab payment pakka successful hai —
      // is_subscribed turant TRUE karo, backend ke GET /my-role-subscriptions ka
      // wait mat karo (uska delay hi "purchase kar liya phir bhi dobara maang raha
      // hai" wale bug ki asli wajah tha)
      // ℹ️ Payment history ab local me nahi likhi jaati — server ki GET /payment-history hi source hai.
      let updatedUser = await UserStore.updateUser(user.email, {
        subscription_plan: activePlan,
        subscription_type: newRole,
        role: newRole,
        role_label: getRoleLabel(newRole),
        is_subscribed: true,
        // New plan replaces the old plan's premium entitlement immediately.
        has_blue_tick: isPremiumPlan(activePlan),
        // Role subscription ke baad free-limit hint stale ho jaata hai — clear karo.
        // (Backend har POST par live check karta hai, isliye extra flag nahi.)
        free_news_credits: null,
      });
      // ✅ NEW: plan ke role_id (1-6) ko seat me map karke automatically assign karo —
      // koi manual seat-selection modal nahi chahiye, purchase hi seat de dega
      const allowedSeatIds = UserStore.getSeatIdsForRoleId(activePlan.role_id_raw);
      // agar checkout ke time koi specific role/seat select kiya tha (seat_role_id), usi ko priority do,
      // warna plan ke allowed roles me se pehla free seat use karo
      const mappedSeatId = allowedSeatIds.includes(seat_role_id) ? seat_role_id : allowedSeatIds[0];
      // The backend owns the actual role+location lock. Preserve this legacy
      // local allocation only for older responses that do not return a seat.
      if (mappedSeatId && !verifiedSeat) {
        // ✅ FIX: activePlan pass karo taaki iski apni state/district/taluka
        // scope se hi lock decide ho, sirf taluka-level assume na kare
        const seatResult = await UserStore.saveSelectedSeat(mappedSeatId, activePlan);
        if (seatResult?.ok) {
          updatedUser = await UserStore.getCurrentUser();
        }
      }

      // Best-effort refresh — fail bhi ho jaye to koi farak nahi, is_subscribed already TRUE hai
      const syncedUser = await UserStore.syncSubscriptionFromBackend();
      updatedUser = syncedUser || updatedUser;

      // ✅ User ko 18% GST subscription invoice ki copy automatically email karo
      try {
        const { sendInvoiceEmailCopy } = require('../utils/invoiceGenerator');
        sendInvoiceEmailCopy({
          payment_id: razorpay_payment_id,
          order_id: razorpay_order_id,
          amount: activePlan.price,
          paid_at: verifiedPurchasedAt,
          plan: activePlan,
          plan_name: activePlan.plan_name,
          module: 'role',
          status: 'paid',
        }).catch(() => { });
      } catch (_) { }

      return { ok: true, role_label: getRoleLabel(newRole), user: updatedUser };
    } catch (err) {
      console.error('[UserStore.verifyPayment] Error:', err);
      // Local processing me error (server verify ho chuka ho sakta hai) — retry safe hai (verify idempotent hona chahiye)
      return { ok: false, isNetwork: true, message: 'Something went wrong during verification.' };
    }
  },

  // ───────────────────────────────────────────────────────────────
  // ✅ Pending role payment — paise kat gaye par verify fail hua to yeh record bachta hai
  // aur next screen-open par automatically dobara verify hota hai.
  // ───────────────────────────────────────────────────────────────
  savePendingRolePayment: async (info) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user?.email) return false;
      await AsyncStorage.setItem(PENDING_ROLE_PAYMENT_KEY, JSON.stringify({
        ...info, email: String(user.email).toLowerCase(), saved_at: Date.now(),
      }));
      return true;
    } catch { return false; }
  },
  getPendingRolePayment: async () => {
    try {
      const raw = await AsyncStorage.getItem(PENDING_ROLE_PAYMENT_KEY);
      if (!raw) return null;
      const info = JSON.parse(raw);
      const user = await UserStore.getCurrentUser();
      if (!info || !user?.email || String(info.email || '') !== String(user.email).toLowerCase()) return null;
      return info;
    } catch { return null; }
  },
  clearPendingRolePayment: async () => {
    try { await AsyncStorage.removeItem(PENDING_ROLE_PAYMENT_KEY); } catch { /* ignore */ }
  },
  // network / 5xx par thodi der ruk ke dobara try; 4xx / 409 par turant final result
  verifyPaymentWithRetry: async (params, { retries = 3, delayMs = 1500 } = {}) => {
    let res = null;
    for (let i = 0; i <= retries; i += 1) {
      res = await UserStore.verifyPayment(params);
      if (res?.ok || res?.seatUnavailable || res?.isAuth) return res;
      const retryable = Boolean(res?.isNetwork) || Number(res?.status) >= 500;
      if (!retryable || i === retries) return res;
      await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
    return res;
  },
  // Screen khulne par: agar pichla payment verify nahi hua tha to ab karo.
  // Return: null (kuch pending nahi) | { ok, message, plan_name, pending } 
  retryPendingRolePayment: async () => {
    const pending = await UserStore.getPendingRolePayment();
    if (!pending?.params) return null;
    const res = await UserStore.verifyPaymentWithRetry(pending.params, { retries: 1, delayMs: 1000 });
    const retryable = !res?.ok && !res?.seatUnavailable && !res?.isAuth && (Boolean(res?.isNetwork) || Number(res?.status) >= 500);
    if (!retryable) await UserStore.clearPendingRolePayment(); // success ya final reject — dobara try nahi
    return { ok: Boolean(res?.ok), seatUnavailable: Boolean(res?.seatUnavailable), stillPending: retryable, message: res?.message || '', plan_name: pending.plan_name || '' };
  },
  // verifyPayment: async ({ payment_id, order_id, signature, plan_id, seat_state, seat_role_id }) => {
  //   let allocationsBefore = null;
  //   try {
  //     const user = await UserStore.getCurrentUser();
  //     if (!user) return { ok: false, message: 'Please login again.' };

  //     // const today      = new Date().toISOString().slice(0, 10);
  //     // const activePlan = defaultSubscriptionPlans.find((p) => p.plan_id === plan_id) || defaultActiveSubscription;
  //     // const newRole    = getRoleFromPlanId(plan_id);
  //     // const newSubscriptionType = newRole;

  //    const today      = new Date().toISOString().slice(0, 10);
  //     // ✅ FIX: cached backend plans se match karo, dummy array se nahi
  //     const activePlan = cachedBackendPlans.find((p) => p.plan_id === plan_id) || defaultActiveSubscription;
  //     const newRole    = activePlan.role || getRoleFromPlanName(activePlan.plan_name || '');
  //     const newSubscriptionType = newRole;

  //     // ✅ FIX: Backend Sync — real server pe subscription activate karo, sirf local nahi
  //     const backendPlanId = getBackendPlanId(plan_id);
  //     if (backendPlanId) {
  //       const backendRes = await AuthAPI.purchaseRoleSubscription({
  //         planId: backendPlanId,
  //         paymentStatus: 1,
  //         transaction: payment_id || order_id || `TXN-${Date.now()}`,
  //       });
  //       if (!backendRes.ok) {
  //         return { ok: false, message: backendRes.message || 'Subscription activation failed on server. Please try again.' };
  //       }
  //     }

  //     const profileState = String(user.state || '').trim();
  //     const requestedSeatState = String(seat_state || '').trim();
  //     const requestedSeatRoleId = String(seat_role_id || '').trim();
  //     const wantsSeatSelection = Boolean(requestedSeatState || requestedSeatRoleId);

  //     const existingSeat = normalizeStateSeat(user.state_seat);
  //     const hasSeatInProfileState = Boolean(existingSeat?.state && normalizeStateKey(existingSeat.state) === normalizeStateKey(profileState));

  //     if (hasSeatInProfileState && wantsSeatSelection && requestedSeatRoleId && existingSeat?.seat_id && requestedSeatRoleId !== existingSeat.seat_id) {
  //       return { ok: false, message: `Aapne pehle se "${existingSeat.seat_name || existingSeat.seat_id}" seat select ki hai. Seat change nahi ho sakti.` };
  //     }

  //     let seatToAssign = null;

  //     if (profileState) {
  //       if (hasSeatInProfileState && requestedSeatState && normalizeStateKey(requestedSeatState) !== normalizeStateKey(profileState)) {
  //         return { ok: false, message: 'Selected seat state aapki profile state se match nahi karti.' };
  //       }

  //       if (!hasSeatInProfileState && !wantsSeatSelection) {
  //         return { ok: false, message: 'Payment se pehle apni state ki seat select karein.' };
  //       }

  //       if (!hasSeatInProfileState && wantsSeatSelection) {
  //         if (!requestedSeatState || !requestedSeatRoleId) {
  //           return { ok: false, message: 'Seat selection incomplete. Please select a seat again.' };
  //         }
  //         if (normalizeStateKey(requestedSeatState) !== normalizeStateKey(profileState)) {
  //           return { ok: false, message: 'Selected seat state aapki profile state se match nahi karti.' };
  //         }

  //         const roleMeta = getStateSeatRole(requestedSeatRoleId);
  //         if (!roleMeta) return { ok: false, message: 'Invalid seat selection. Please try again.' };

  //         allocationsBefore = await getStateSeatAllocationsFromStorage();
  //         const stateKey = normalizeStateKey(profileState);
  //         const stateAllocBefore = allocationsBefore[stateKey] && typeof allocationsBefore[stateKey] === 'object'
  //           ? allocationsBefore[stateKey]
  //           : {};

  //         const takenBy = String(stateAllocBefore?.[requestedSeatRoleId]?.email || '').trim().toLowerCase();
  //         if (takenBy && takenBy !== user.email) {
  //           return {
  //             ok: false,
  //             message: `"${roleMeta.name}" seat (${profileState}) already taken. Please select another seat.`,
  //           };
  //         }

  //         const allocationsAfter = {
  //           ...allocationsBefore,
  //           [stateKey]: {
  //             ...stateAllocBefore,
  //             [requestedSeatRoleId]: {
  //               email: user.email,
  //               name: user.name || '',
  //               assigned_at: today,
  //             },
  //           },
  //         };

  //         await AsyncStorage.setItem(STATE_SEATS_KEY, JSON.stringify(allocationsAfter));

  //         seatToAssign = {
  //           state: profileState,
  //           seat_id: requestedSeatRoleId,
  //           seat_name: roleMeta.name,
  //           assigned_at: today,
  //           plan_id: String(plan_id || '').trim(),
  //         };
  //       }
  //     }

  //     const newPayment = {
  //       order_id, payment_id,
  //       amount: activePlan.price || 0,
  //       status: 'success',
  //       date: today, plan_id,
  //       plan_name: activePlan.plan_name,
  //       signature,
  //     };

  //     const roleNotification = {
  //       id:      `notif-role-${Date.now()}`,
  //       title:   `🎉 ${activePlan.plan_name} Activated!`,
  //       message: `Your role has been upgraded to ${getRoleLabel(newRole)}. Enjoy your new features!`,
  //       date:    today,
  //       status:  'Unread',
  //     };

  //     const currentNotifications = normalizeNotifications(user.notifications);

  //     const updatedUser = await UserStore.updateUser(user.email, {
  //       subscription_plan: activePlan,
  //       subscription_type: newSubscriptionType,
  //       role:              newRole,
  //       role_label:        getRoleLabel(newRole),
  //       is_subscribed:     true,
  //       payment_history:   [...normalizePaymentHistory(user.payment_history).filter((item) => item.order_id !== order_id), newPayment],
  //       notifications:     [...currentNotifications, roleNotification],
  //       ...(seatToAssign ? { state_seat: seatToAssign } : {}),
  //     });

  //     if (!updatedUser) {
  //       if (allocationsBefore) await AsyncStorage.setItem(STATE_SEATS_KEY, JSON.stringify(allocationsBefore));
  //       return { ok: false, message: 'Payment verification failed.' };
  //     }
  //     await qualifyReferralForSubscribedUser(user.email);
  //     return { ok: true, role: newRole, role_label: getRoleLabel(newRole), plan: activePlan };
  //   } catch {
  //     if (allocationsBefore) {
  //       try { await AsyncStorage.setItem(STATE_SEATS_KEY, JSON.stringify(allocationsBefore)); } catch { /* noop */ }
  //     }
  //     return { ok: false, message: 'Payment verification failed.' };
  //   }
  // },

  getNewsFeedSummary: async (options = {}) => {
    try {
      const focusItemId = options && typeof options === 'object'
        ? (options.focusItemId ? String(options.focusItemId) : null)
        : null;
      const skipBlockedUsers = Boolean(options?.skipBlockedUsers);
      // ✅ FIX: 'all' = Home screen (GET /news, sabke posts), 'mine' (default) =
      // News Feed / Profile "My Posts" (GET /my-news, sirf apne posts)
      // 'feeds' = GET /feeds (sirf feed/reel posts, type 2)
      const feedType = options?.feedType === 'all' ? 'all' : options?.feedType === 'feeds' ? 'feeds' : 'mine';
      const feedCursor = options?.cursor || null;
      const feedContentType = options?.type === 1 || options?.type === 2 ? options.type : undefined; // 1 news, 2 reels
      const feedPerPage = options?.perPage || 10;
      let feedPagination = null;
      // ✅ SPEED: Instant synchronous current-user check if in memory
      const cachedCurrentUser = UserStore.getCachedCurrentUser?.();
      const hasCurrentUser = Boolean(cachedCurrentUser);
      // ✅ SPEED: Guest visitors have no blocked users; skip blocked-users request entirely for guests
      const blockedPromise = (skipBlockedUsers || !hasCurrentUser)
        ? Promise.resolve({ ok: true, list: [] })
        : UserStore.getBlockedUsers().catch(() => ({ ok: true, list: [] }));
      const currentUserPromise = cachedCurrentUser
        ? Promise.resolve(cachedCurrentUser)
        : UserStore.getCurrentUser();

      // ── Real news ab yahan se aati hai (dummy defaultNewsFeed hata diya) ──
      let apiItems = [];
      try {
        if (feedType === 'feeds') {
          const [apiRes, newsRes] = await Promise.all([
            AuthAPI.getFeeds({
              per_page: feedPerPage,
              ...(feedCursor ? { cursor: feedCursor } : {}),
              ...(options?.comments === 0 ? { comments: 0 } : {}),
            }),
            feedCursor ? null : AuthAPI.getNewsList({ per_page: 25 }).catch(() => ({ ok: false })),
          ]);
          feedPagination = apiRes.pagination || null;
          let rawList = [];
          if (apiRes.ok && Array.isArray(apiRes.news)) {
            rawList = apiRes.news;
          }
          // Video items from news list ko bhi reels me include karo agar unme valid video media ho
          if (newsRes?.ok && Array.isArray(newsRes.news)) {
            const videoNews = newsRes.news.filter(
              (n) => (Number(n.media_type) === 2 || n.type === 2) && Boolean(n.media || n.video)
            );
            for (const vn of videoNews) {
              if (!rawList.some((it) => String(it.id) === String(vn.id))) {
                rawList.push(vn);
              }
            }
          }
          apiItems = rawList;
        } else if (feedType === 'all') {
          // Home screen: sabhi users ke news, backend ke /news (index) route se
          let singleItemRes = null;
          if (focusItemId) {
            try {
              singleItemRes = await AuthAPI.getNewsById(focusItemId);
            } catch (_) { }
          }
          const apiRes = await AuthAPI.getNewsList({ per_page: feedPerPage, ...(feedContentType ? { type: feedContentType } : {}), ...(feedCursor ? { cursor: feedCursor } : {}) });
          feedPagination = apiRes.pagination || null;
          if (apiRes.ok && Array.isArray(apiRes.news)) {
            apiItems = apiRes.news;
          } else if (apiRes.ok && Array.isArray(apiRes.news?.data)) {
            apiItems = apiRes.news.data;
          }
          if (singleItemRes?.ok && singleItemRes?.news) {
            const single = singleItemRes.news;
            const singleId = String(single.id || '');
            if (!apiItems.some((it) => String(it.id || '') === singleId)) {
              apiItems.unshift(single);
            }
          }
        } else {
          // News Feed / My Posts: sirf isi user ke news, dedicated my-news routes se
          const apiRes = focusItemId
            ? await AuthAPI.getMyNewsById(focusItemId)
            : await AuthAPI.getMyNews({ type: feedContentType });
          if (apiRes.ok && focusItemId) {
            apiItems = Array.isArray(apiRes.news) ? apiRes.news : [apiRes.news];
          } else if (apiRes.ok && Array.isArray(apiRes.news)) {
            apiItems = apiRes.news;
          } else if (apiRes.ok && Array.isArray(apiRes.news?.data)) {
            apiItems = apiRes.news.data; // paginated Laravel response ({data:[...], ...})
          }
          // 🔍 TEMP DEBUG — Android me kitni posts backend se aa rahi hain, ye check karne ke liye.
          console.log('[DEBUG my-news]', Platform.OS, 'count:', apiItems.length, apiItems.map(i => i.id));
        }
      } catch (e) {
        console.warn('[UserStore.getNewsFeedSummary] news request failed:', e);
      }


      const currentUser = await currentUserPromise;

      // ✅ FIX: backend /news response mein author.has_blue_tick reliably nahi aata
      // (backend blue-tick track hi nahi karta), isliye premium user ka apna post
      // fetch hone ke baad blue tick gayab ho jaata tha. Ab apne hi posts ke liye
      // hum currentUser ka live blue-tick/premium/subscriber status use karte hain.
      const currentUserEmailForFeed = String(currentUser?.email || '').trim().toLowerCase();
      const currentUserHasBlueTickForFeed = Boolean(currentUser && UserStore.hasBlueTick(currentUser));
      const currentUserIsPremiumForFeed = Boolean(currentUser && UserStore.hasPremiumAccess(currentUser));
      const currentUserIsSubscriberForFeed = Boolean(currentUser && UserStore.hasActiveSubscription(currentUser));
      // ✅ FIX: apni hi post ka seat/role bhi live currentUser se lo — subscription
      // "PRO" se "Chief" (ya kisi bhi seat) me change hote he purani posts pe
      // bhi turant naya role/color aa jaayega.
      const currentUserSeatIdForFeed = String(currentUser?.state_seat?.seat_id || '').trim();
      const currentUserSeatNameForFeed = String(currentUser?.state_seat?.seat_name || '').trim();
      const currentUserRoleLabelForFeed = String(currentUser?.role_label || '').trim();

      const defaultItems = normalizeNewsFeed(apiItems.map(mapApiNewsToFeedItem)).map((item) => {
        const isOwnPost = Boolean(
          currentUserEmailForFeed
          && String(item.createdBy || item.created_by || '').trim().toLowerCase() === currentUserEmailForFeed
        );

        return {
          ...item,
          author_name: item.author_name || 'RTI News',
          author_profile_image: item.author_profile_image || '',
          author_seat_id: isOwnPost
            ? (currentUserSeatIdForFeed || item.author_seat_id)
            : item.author_seat_id,
          author_seat_name: isOwnPost
            ? (currentUserSeatNameForFeed || item.author_seat_name || 'Editorial Desk')
            : (item.author_seat_name || 'Editorial Desk'),
          author_role_label: isOwnPost
            ? (currentUserRoleLabelForFeed || item.author_role_label)
            : item.author_role_label,
          author_has_blue_tick: Boolean(
            isOwnPost
              ? currentUserHasBlueTickForFeed
              : (item.author_has_blue_tick || item.has_blue_tick || item.is_blue_tick || item.blue_tick || (item.author_is_premium && item.author_is_subscriber !== false))
          ),
          author_is_premium: Boolean(
            isOwnPost ? currentUserIsPremiumForFeed : (item.author_is_premium || item.is_premium)
          ),
          author_is_subscriber: Boolean(
            isOwnPost ? currentUserIsSubscriberForFeed : (item.author_is_subscriber || item.is_subscriber)
          ),
        };
      });
      /* Local aggregate intentionally disabled: feed content comes from /my-news.
      const aggregateItems = allUsers.flatMap((user) => {
        const injectAuthor = (item) => ({
          ...item,
          author_name:
            item.author_name || item.createdByName || user.name || '',
          author_profile_image:
            item.author_profile_image ||
            item.authorProfileImage ||
            item.createdByProfileImage ||
            item.profile_image ||
            user.profile_image || // ✅ FIX: user ka profile image inject karo
            '',
          author_has_blue_tick:
            Boolean(item.author_has_blue_tick || item.authorHasBlueTick || item.createdByBlueTick || hasBlueTick(user)),
          author_seat_name:
            item.author_seat_name ||
            item.authorSeatName ||
            user.state_seat?.seat_name ||
            '',
          author_is_premium:
            Boolean(item.author_is_premium || item.createdByPremium || hasPremiumAccess(user)),
          author_is_subscriber:
            Boolean(item.author_is_subscriber || item.createdBySubscriber || hasActiveSubscription(user)),
        });

        return [
          ...normalizeUserNewsItems(user.news).map(injectAuthor),
          ...normalizeNewsFeed(user.news_feed).map(injectAuthor),
        ];
      }); */

      // A just-created item has already been accepted by POST /news, but the
      // list endpoint may lag behind it. Include only this user's real
      // server-created records so it appears immediately on Feed and Home.
      const justSubmittedItems = feedCursor ? [] : normalizeUserNewsItems(currentUser?.news || [])
        .filter((item) => !feedContentType || item.type === feedContentType);
      // A public-profile screen loads its own posts and must not make a
      // blocked-users request merely because the profile was opened.
      const blockedRes = await blockedPromise;
      const blockedEmailsForFeed = new Set((blockedRes?.list || []).map((u) => u.email).filter(Boolean));
      const blockedIdsForFeed = new Set((blockedRes?.list || []).map((u) => (u.id != null ? String(u.id) : '')).filter(Boolean));
      const isBlockedFeedItem = (item) => {
        const itemEmail = String(item.createdBy || '').trim().toLowerCase();
        const itemAuthorId = item.author_id != null ? String(item.author_id) : '';
        if (itemEmail && blockedEmailsForFeed.has(itemEmail)) return true;
        if (itemAuthorId && blockedIdsForFeed.has(itemAuthorId)) return true;
        return false;
      };
      // The API list can contain only the primary media URL immediately after a
      // publish, while this device has the additional selected images stored in
      // the user's local news record. Enrich that matching API item before
      // deduplication so a two-image post reaches the carousel as two images.
      const localNewsById = new Map(
        justSubmittedItems
          .filter((item) => item?.id != null)
          .map((item) => [String(item.id), item])
      );
      const apiItemsWithLocalGallery = defaultItems.map((item) => {
        const localItem = localNewsById.get(String(item?.id || ''));
        const localImages = Array.isArray(localItem?.images) ? localItem.images : [];
        if (localImages.length < 2) return item;
        const images = Array.from(new Set([
          ...(Array.isArray(item.images) ? item.images : []),
          ...localImages,
        ].filter(Boolean)));
        return images.length > 1 ? { ...item, images, image: item.image || images[0], thumbnail: item.thumbnail || images[0] } : item;
      });
      // Sirf server (API) ka real data dikhao. Local/stored record ab alag item ban kar nahi judta,
      // wo sirf matching API item ki extra images enrich karne ke kaam aata hai (upar).
      const mergedItems = [...apiItemsWithLocalGallery]
        .filter((item) => !isBlockedFeedItem(item))
        // ✅ FIX: id missing/undefined hone par pehle ye galti se doosri post ko bhi
        // "duplicate" samajh kar hata deta tha (kyunki String(undefined) dono ke liye
        // same ban jaata tha). Ab id na ho to us item ko unique treat karo, kabhi drop na ho.
        .filter((item, index, arr) => {
          if (!item.id) return true;
          return arr.findIndex((e) => e.id && String(e.id) === String(item.id)) === index;
        })
        .sort((a, b) => getNewsSortValue(b) - getNewsSortValue(a));
      const currentEmail = String(currentUser?.email || '').trim().toLowerCase();
      const postIds = mergedItems.map((i) => i.id).filter(Boolean);

      // Engagement is optional decoration for a server-backed news feed.
      // Do not lose every news card on Android if SQLite is unavailable while
      // the development build is starting or its database is being migrated.
      let engagement = { statsByPost: {}, commentsByPost: {} };
      try {
        engagement = Platform.OS === 'web'
          ? await getEngagementForPostsFallback(postIds, currentEmail, focusItemId)
          : await getEngagementForPostsSqlite(postIds, currentEmail, focusItemId);
      } catch (error) {
        console.warn('[UserStore.getNewsFeedSummary] engagement lookup failed:', error);
      }

      // ✅ FIX: sirf jis post ki detail khuli hai uske comments backend se laao (GET /comments/{newsId})
      const focusItemComments = focusItemId ? await fetchBackendCommentsForPost(focusItemId) : [];

      const itemsWithEngagement = mergedItems.map((item) => {
        const id = String(item.id || '');
        const stat = engagement?.statsByPost?.[id];
        const next = { ...item };

        if (stat) {
          const baseComments = Number(item.comments || 0);
          const baseShares = Number(item.shares || 0);
          const baseViews = Number(item.views || 0);

          next.comments = baseComments;
          next.shares = baseShares;
          next.views = baseViews; // server view_count hi final hai (local SQLite views add nahi hote)

          // ✅ FIX: likes ab sirf backend API se aate hain — local SQLite/
          // AsyncStorage wala count/liked-by-me flag ab merge nahi hota,
          // taaki double-counting na ho.
          next.likes = Number(item.likes || 0);
          next.liked_by = Array.isArray(item.liked_by) ? item.liked_by : [];

          const legacyBookmarked = Boolean(item.bookmarked);
          next.bookmarked = Boolean(stat.bookmarkedByCurrentUser || legacyBookmarked);
        }

        if (focusItemId && id === focusItemId) {
          // ✅ FIX: comments ab local SQLite/AsyncStorage se nahi, seedha backend /comments/{newsId} se
          next.comments_list = focusItemComments;
        } else if (!next.comments_list && Array.isArray(item.comments)) {
          next.comments_list = item.comments;
        }

        return next;
      });


      // ✅ FIX: guest (bina-login) local-like overlay hata diya — likes ab
      // sirf backend API se, aur bina login ke like possible nahi hai.
      const finalItems = itemsWithEngagement;

      // ✅ LIVE SYNC: jab bhi server se fresh list aaye, uske like/comment/share/view counts
      // screen par mounted saare cards & lists par apne aap push ho jaate hain (refresh nahi karna padta).
      try { reconcileServerCounts(finalItems); } catch { /* best-effort */ }

      return {
        currentUser,
        items: finalItems,
        pagination: feedPagination,
        totalViews: finalItems.reduce((s, i) => s + (Number(i.views) || 0), 0),
        totalShares: finalItems.reduce((s, i) => s + (Number(i.shares) || 0), 0),
      };
    } catch {
      return null;
    }
  },

  getReelsFeedSummary: async (options = {}) => {
    try {
      const focusItemId = options && typeof options === 'object'
        ? (options.focusItemId ? String(options.focusItemId) : null)
        : null;
      const currentUser = await UserStore.getCurrentUser();
      const allUsers = await UserStore.getAllUsers();
      const currentEmail = String(currentUser?.email || '').trim().toLowerCase();

      const injected = allUsers.flatMap((user) => {
        const userEmail = String(user?.email || '').trim().toLowerCase();
        const injectAuthor = (item) => ({
          ...item,
          createdBy: item.createdBy || item.created_by || userEmail,
          author_name: item.author_name || item.createdByName || user.name || '',
          author_profile_image:
            item.author_profile_image ||
            item.authorProfileImage ||
            item.createdByProfileImage ||
            item.profile_image ||
            user.profile_image ||
            '',
          author_has_blue_tick: Boolean(
            item.author_has_blue_tick || item.authorHasBlueTick || item.createdByBlueTick || hasBlueTick(user)
          ),
          author_is_premium: Boolean(item.author_is_premium || hasPremiumAccess(user)),
          author_is_subscriber: Boolean(item.author_is_subscriber || hasActiveSubscription(user)),
          author_role: item.author_role || item.authorRole || user.role || '',
          author_role_label: item.author_role_label || item.authorRoleLabel || user.role_label || '',
          author_seat_id: String(item.author_seat_id || item.authorSeatId || user.state_seat?.seat_id || '').trim(),
          author_seat_name: String(item.author_seat_name || item.authorSeatName || user.state_seat?.seat_name || '').trim(),
        });

        // Feed section me sirf Feed/Reel posts (type 2) aayengi — News (type 1) yahan nahi.
        const rawItems = [
          ...(Array.isArray(user.news) ? user.news : []),
          ...(Array.isArray(user.news_feed) ? user.news_feed : []),
        ].filter((item) => Number(item?.type) === 2).map(injectAuthor);

        return rawItems;
      });

      // FeedScreen expects to show all users' posts (video OR image) without login-gated visibility.
      // We still skip items that have no playable media/thumbnail at all.
      const reels = injected
        .filter((item) => Boolean(getReelVideoUri(item) || getReelThumbnailUri(item)))
        .map((item) => toReelPostFromNewsItem(item, currentEmail))
        .sort((a, b) => getNewsSortValue(b) - getNewsSortValue(a));

      const postIds = reels.map((r) => r.id).filter(Boolean);
      const engagement = Platform.OS === 'web'
        ? await getEngagementForPostsFallback(postIds, currentEmail, focusItemId)
        : await getEngagementForPostsSqlite(postIds, currentEmail, focusItemId);

      const itemsWithEngagement = reels.map((item) => {
        const id = String(item.id || '');
        const stat = engagement?.statsByPost?.[id];
        const next = { ...item };
        if (stat) {
          // ✅ FIX: likes/liked ab sirf backend API se (item.likes / item.liked) —
          // local SQLite stat.likes ab merge nahi hota, double-count avoid karne ke liye.
          next.likes = Number(item.likes || 0);
          next.shares = Number(item.shares || 0);
          next.commentsCount = Number(stat.comments || 0);
          next.liked = Boolean(item.liked);
          next.bookmarked = Boolean(item.bookmarked || stat.bookmarkedByCurrentUser);
        }

        if (focusItemId && id === focusItemId) {
          const list = Array.isArray(engagement?.commentsByPost?.[focusItemId])
            ? engagement.commentsByPost[focusItemId]
            : [];
          next.comments = list.map((c) => ({
            id: String(c.id || ''),
            user: String(c.author || 'User'),
            text: String(c.text || ''),
            replies: Array.isArray(c.replies)
              ? c.replies.map((r) => ({
                id: String(r.id || ''),
                user: String(r.author || 'User'),
                text: String(r.text || ''),
              }))
              : [],
          }));
        }

        return next;
      });

      // ✅ FIX: guest local-like overlay hata diya (reels ke liye bhi) —
      // likes ab sirf backend API se.
      return { currentUser, items: itemsWithEngagement };
    } catch {
      return null;
    }
  },


  updateNewsFeedItem: async (itemId, action, meta = {}) => {
    try {
      const postId = String(itemId || '').trim();
      if (!postId) return { ok: false, message: 'Invalid post id.' };

      // ✅ FIX: like/unlike ab PURELY backend API ke through hota hai — koi
      // local SQLite/AsyncStorage tracking nahi. Guest (bina-login) users
      // ab like nahi kar sakte kyunki backend ko authenticated user chahiye.
      //
      // ✅ FIX 2: pehle hum har baar POST /likes call karke backend ke
      // "toggle" behavior pe bharosa karte the — agar app ke known state aur
      // backend ke real state mein kabhi mismatch ho (purane bug se ya kisi
      // aur session se), to har tap ulta result deta tha ("like → auto
      // unlike"). Ab hum caller se current known `liked` status (meta.liked
      // — jo khud API/liked_by se aaya hota hai) leke EXPLICIT endpoint
      // choose karte hain: already liked ho to DELETE /likes/{id} (unlike),
      // nahi to POST /likes (like). Isse result hamesha predictable rehta
      // hai, chahe backend POST khud toggle-style ho ya na ho.
      if (action === 'like') {
        const likeUser = await UserStore.getCurrentUser();
        if (!likeUser) return { ok: false, message: 'Please login to like this post.' };

        const wasLiked = Boolean(meta?.liked);

        if (wasLiked) {
          const res = await AuthAPI.unlikeNews(postId);
          if (!res.ok) {
            if (res.isAuth) return { ok: false, message: 'Session expired. Please login again.' };
            return { ok: false, message: res.message || 'Unable to unlike.' };
          }
          // ✅ Shared engagement store: har screen (Feed, Profile, Home cards, Details) par turant dikhe
          publishEngagement(postId, { liked: false, ...(Number.isFinite(res.likesCount) ? { likes: res.likesCount } : {}) }, 'userstore');
          return { ok: true, liked: false, likesCount: Number.isFinite(res.likesCount) ? res.likesCount : null };
        }

        // News likes are authenticated by the bearer token. Android users can
        // have a valid login before a numeric profile id has been hydrated, so
        // do not block their like action waiting for that unnecessary id.
        const res = await AuthAPI.likeNews({ newsId: postId });
        if (!res.ok) {
          if (res.isAuth) return { ok: false, message: 'Session expired. Please login again.' };
          return { ok: false, message: res.message || 'Unable to like.' };
        }
        publishEngagement(postId, { liked: Boolean(res.liked), ...(Number.isFinite(res.likesCount) ? { likes: res.likesCount } : {}) }, 'userstore');
        return { ok: true, liked: Boolean(res.liked), likesCount: Number.isFinite(res.likesCount) ? res.likesCount : null };
      }

      if (action === 'share') {
        let serverShares = null;
        try {
          const res = await AuthAPI.shareNews(postId);
          if (res?.ok && Number.isFinite(res.shareCount)) {
            serverShares = res.shareCount;
          }
        } catch (_) {}
        const currentEng = getEngagement(postId);
        const nextShares = serverShares !== null ? serverShares : (Number(currentEng?.shares || 0) + 1);
        publishEngagement(postId, { shares: nextShares }, 'userstore');
        AuthAPI.clearApiGetCache?.('/news');
        AuthAPI.clearApiGetCache?.('/my-news');
        AuthAPI.clearApiGetCache?.('/feeds');
        return { ok: true, shares: nextShares, shareCount: nextShares };
      }

      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };

      if (action && typeof action === 'object' && !Array.isArray(action)) {
        const updates = sanitizeNewsItemUpdates(action);
        if (!updates.title) return { ok: false, message: 'Title is required.' };

        const users = await UserStore.getAllUsers();
        let foundPost = false;
        let allowed = false;
        let updatedItem = null;

        const updatedUsers = users.map((entry) => {
          const nextFromNews = updateNewsItemInCollection(entry.news, postId, (item) => {
            foundPost = true;
            if (!canManageNewsItem(user, item)) return item;
            allowed = true;
            const nextItem = {
              ...item,
              ...updates,
              updatedAt: new Date().toISOString(),
            };
            updatedItem = nextItem;
            return nextItem;
          });

          const nextFromFeed = updateNewsItemInCollection(entry.news_feed, postId, (item) => {
            foundPost = true;
            if (!canManageNewsItem(user, item)) return item;
            allowed = true;
            const nextItem = {
              ...item,
              ...updates,
              updatedAt: new Date().toISOString(),
            };
            updatedItem = nextItem;
            return nextItem;
          });

          if (!nextFromNews.changed && !nextFromFeed.changed) {
            return entry;
          }

          return normalizeUser({
            ...entry,
            news: nextFromNews.items,
            news_feed: nextFromFeed.items,
          });
        });

        if (!foundPost) return { ok: false, message: 'News item not found.' };
        if (!allowed) return { ok: false, message: 'You cannot edit this news item.' };

        await AsyncStorage.setItem(USERS_KEY, JSON.stringify(updatedUsers));
        return { ok: true, item: updatedItem };
      }

      const email = String(user.email || '').trim().toLowerCase();
      const now = new Date().toISOString();

      // ✅ FIX: 'like' action ab upar hi (function ke shuru mein) purely API
      // se handle ho chuka hai — yahan koi local-storage wala like/unlike
      // logic nahi bacha. (Naya like-toggle code upar dekho.)

      if (Platform.OS === 'web') {
        const state = await readEngagementFallback();

        if (action === 'bookmark') {
          if (!email) return { ok: false, message: 'Email missing.' };
          state.bookmarksByPost[postId] = state.bookmarksByPost[postId] || {};
          const alreadySaved = Boolean(state.bookmarksByPost[postId][email]);
          if (alreadySaved) delete state.bookmarksByPost[postId][email];
          else state.bookmarksByPost[postId][email] = true;
          await writeEngagementFallback(state);
          return { ok: true, bookmarked: !alreadySaved };
        }

        if (action === 'share') {
          state.sharesByPost[postId] = Number(state.sharesByPost[postId] || 0) + 1;
          await writeEngagementFallback(state);
          return { ok: true };
        }

        if (action === 'view') {
          state.viewsByPost[postId] = Number(state.viewsByPost[postId] || 0) + 1;
          await writeEngagementFallback(state);
          return { ok: true };
        }

        return { ok: true };
      }


      const db = await getEngagementDb();
      if (!db) return { ok: false, message: 'SQLite not available.' };

      // ✅ FIX: like already backend se upar handle ho chuka hai is function ke shuru mein (dono platform ke liye)
      if (action === 'bookmark') {
        if (!email) return { ok: false, message: 'Email missing.' };
        const exists = await db.getFirstAsync(
          'SELECT 1 AS ok FROM post_bookmarks WHERE post_id = ? AND user_email = ? LIMIT 1',
          postId,
          email
        );
        if (exists) {
          await db.runAsync('DELETE FROM post_bookmarks WHERE post_id = ? AND user_email = ?', postId, email);
          return { ok: true, bookmarked: false };
        }
        await db.runAsync(
          'INSERT INTO post_bookmarks (post_id, user_email, created_at) VALUES (?, ?, ?)',
          postId,
          email,
          now
        );
        return { ok: true, bookmarked: true };
      }

      if (action === 'share') {
        await upsertCounter(db, 'post_shares', postId);
        return { ok: true };
      }

      if (action === 'view') {
        await upsertCounter(db, 'post_views', postId);
        return { ok: true };
      }

      return { ok: true };
    } catch { return { ok: false, message: 'Unable to update news item.' }; }
  },

  // ✅ FIX: pehle ye sirf local storage se delete karta tha (backend ka post bacha rehta tha aur
  // "News item not found" aa jata tha). Ab pehle DELETE /news/{id} chalta hai, phir local cache saaf hota hai.
  // Posts, Reels (type 2) dono isi route se delete hote hain.
  deleteNewsFeedItem: async (itemId) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };

      const postId = String(itemId || '').trim();
      if (!postId) return { ok: false, message: 'Invalid post id.' };

      const apiRes = await AuthAPI.deleteNews(postId);
      // 404 = server par pehle hi delete ho chuka — UI se hata dena hi sahi hai
      if (!apiRes.ok && !apiRes.notFound) {
        return { ok: false, isAuth: Boolean(apiRes.isAuth), message: apiRes.message || 'Unable to delete post.' };
      }

      // Local cache cleanup (best-effort — fail ho to bhi delete success hai)
      try {
        const users = await UserStore.getAllUsers();
        const updatedUsers = users.map((entry) => {
          const nextFromNews = removeNewsItemFromCollection(entry.news, postId);
          const nextFromFeed = removeNewsItemFromCollection(entry.news_feed, postId);
          if (!nextFromNews.changed && !nextFromFeed.changed) return entry;
          return normalizeUser({ ...entry, news: nextFromNews.items, news_feed: nextFromFeed.items });
        });
        await AsyncStorage.setItem(USERS_KEY, JSON.stringify(updatedUsers));
        await clearNewsItemEngagement(postId);
      } catch (e) {
        console.warn('[deleteNewsFeedItem] local cleanup failed:', e);
      }

      _emitPostDeleted({ id: postId, kind: 'post' });
      return { ok: true };
    } catch {
      return { ok: false, message: 'Unable to delete post.' };
    }
  },

  // ✅ Report API: post report -> POST /news/{id}/report
  reportNews: async (newsId, { reason, details } = {}) => {
    try {
      return await AuthAPI.reportNewsApi(newsId, { reason, details });
    } catch (error) {
      console.error('reportNews error:', error);
      return { ok: false, message: 'Unable to submit report.' };
    }
  },

  // ✅ Report API: account report -> POST /users/{id}/report
  // targetUserId na ho to email se local cache me numeric id dhundhta hai.
  reportUser: async (targetUserEmail, targetUserId, { reason, details } = {}) => {
    try {
      let targetId = targetUserId ?? null;
      if (!targetId && targetUserEmail) {
        const targetUser = await UserStore.getUser(String(targetUserEmail).trim().toLowerCase());
        targetId = targetUser?.id ?? targetUser?.user_id ?? null;
      }
      if (!targetId) return { ok: false, message: 'Unable to identify this account.' };
      return await AuthAPI.reportUserApi(targetId, { reason, details });
    } catch (error) {
      console.error('reportUser error:', error);
      return { ok: false, message: 'Unable to submit report.' };
    }
  },

  recordNewsFeedMenuAction: async (itemId, action, extra = {}) => {
    try {
      const postId = String(itemId || '').trim();
      const actionName = String(action || '').trim().toLowerCase();
      if (!postId || !actionName) return { ok: false, message: 'Invalid action.' };

      const user = await UserStore.getCurrentUser();
      const email = String(user?.email || '').trim().toLowerCase();
      const raw = await AsyncStorage.getItem(NEWS_ACTION_LOG_KEY);
      const state = safeJsonParse(raw, { actions: [] });
      const actions = Array.isArray(state.actions) ? state.actions : [];

      actions.unshift({
        id: `action-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        post_id: postId,
        action: actionName,
        user_email: email,
        created_at: new Date().toISOString(),
        ...extra,
      });

      await AsyncStorage.setItem(
        NEWS_ACTION_LOG_KEY,
        JSON.stringify({ actions: actions.slice(0, 500) })
      );
      return { ok: true };
    } catch {
      return { ok: false, message: 'Unable to save action.' };
    }
  },

  // ✅ NEW: cursor-based comments page (GET /comments/{newsId}) — backend order as-is
  getNewsCommentsPage: async (newsId, { cursor = null, perPage = 20 } = {}) => {
    try {
      await ensureCommentPersistenceLoaded();
      const me = await UserStore.getCurrentUser().catch(() => null);
      let res = await AuthAPI.getCommentsDetailed(newsId, { cursor, perPage });
      let commentsList = res?.ok && Array.isArray(res.comments) ? res.comments : [];

      if (commentsList.length === 0) {
        try {
          const newsRes = await AuthAPI.getNewsById(newsId);
          const rawNews = newsRes?.ok ? (newsRes.news || {}) : {};
          const fallbackList = Array.isArray(rawNews.comments) ? rawNews.comments : (Array.isArray(rawNews.comments_list) ? rawNews.comments_list : []);
          if (fallbackList.length > 0) {
            commentsList = fallbackList;
          }
        } catch (_) {}
      }

      if (commentsList.length === 0 && !res?.ok) return { ok: false, notFound: Boolean(res?.notFound), message: res?.message || 'Unable to load comments.' };
      const tree = buildCommentTreeFromApi(commentsList, { sort: false, me });
      // Fetch nested replies for comments with replies_count > 0 so they are immediately visible
      await Promise.all(
        tree.filter((c) => (Number(c.replies_count || 0) > 0 && (!Array.isArray(c.replies) || c.replies.length === 0)) || (Array.isArray(c.replies) && c.replies.length > 0)).map(async (c) => {
          try {
            if (Number(c.replies_count || 0) > 0 && (!Array.isArray(c.replies) || c.replies.length === 0)) {
              const rawId = String(c.id).replace(/^cmt-/, '');
              const r = await AuthAPI.getReplies(rawId);
              if (r?.ok && Array.isArray(r.replies)) {
                const mapped = r.replies.map((x) => mapApiReplyToLocal(x, me));
                c.replies = buildNestedReplies(mapped, c.id);
              }
            } else if (Array.isArray(c.replies) && c.replies.length > 0) {
              c.replies = buildNestedReplies(c.replies, c.id);
            }
          } catch (_) { }
        })
      );
      const comments = applyEditedCommentsToTree(tree);
      const commentsCount = countCommentTree(comments);
      if (!res?.hasMore) {
        publishEngagement(String(newsId || '').trim(), { comments: commentsCount }, 'userstore-comments-load');
      }
      return {
        ok: true,
        comments,
        commentsCount,
        hasMore: res?.hasMore,
        nextCursor: res?.nextCursor,
      };
    } catch { return { ok: false, message: 'Unable to load comments.' }; }
  },

  // ✅ NEW: ek comment ke replies (cursor pagination)  GET /comments/{commentId}/replies
  getCommentReplies: async (commentId, { cursor = null, perPage = 20 } = {}) => {
    try {
      await ensureCommentPersistenceLoaded();
      const me = await UserStore.getCurrentUser().catch(() => null);
      const ref = parseCommentRef(commentId);
      const res = await AuthAPI.getReplies(ref.id, { cursor, perPage });
      if (!res.ok) return { ok: false, notFound: Boolean(res.notFound), message: res.message };
      const mapped = res.replies.map((r) => mapApiReplyToLocal(r, me));
      return {
        ok: true,
        replies: buildNestedReplies(mapped, commentId),
        hasMore: res.hasMore,
        nextCursor: res.nextCursor,
      };
    } catch { return { ok: false, message: 'Unable to load replies.' }; }
  },

  addNewsComment: async (itemId, commentText, options = {}) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, isAuth: true, message: 'Please login again.' };
      const text = String(commentText || '').trim();
      if (!text) return { ok: false, message: 'Please enter a comment.' };
      if (text.length > 1000) return { ok: false, message: 'Comment can be at most 1000 characters.' };

      const postId = String(itemId || '').trim();
      if (!postId) return { ok: false, message: 'Invalid post id.' };

      const apiRes = await AuthAPI.postComment({
        newsId: options.isAd ? null : postId,
        adsId: options.isAd ? postId : null,
        text,
      });
      if (!apiRes.ok) {
        return { ok: false, isAuth: Boolean(apiRes.isAuth), message: apiRes.message || 'Unable to add comment.' };
      }

      const rawDetail = apiRes.comment && typeof apiRes.comment === 'object' ? apiRes.comment : {};
      const mapped = mapApiCommentToLocal({ ...rawDetail, is_mine: true }, user);
      if (!mapped.text) mapped.text = text;
      if (!rawDetail.user && !rawDetail.author) {
        mapped.author = String(user.name || user.email || 'User');
        mapped.author_email = String(user.email || '').trim().toLowerCase();
        mapped.author_avatar = user.profile_image || '';
        mapped.author_has_blue_tick = hasBlueTick(user);
      }
      // ✅ comment count har screen par turant (Feed, Home card, Details, Profile)
      if (!options.isAd && apiRes.commentsCount != null && Number.isFinite(Number(apiRes.commentsCount))) {
        publishEngagement(postId, { comments: Number(apiRes.commentsCount) }, 'userstore');
      }
      return { ok: true, comment: mapped, commentsCount: apiRes.commentsCount ?? null };
    } catch { return { ok: false, message: 'Unable to add comment.' }; }
  },
  // ✅ Reply -> supports nested replies (comment -> sub-comment -> sub-sub-comment)
  replyNewsComment: async (itemId, parentCommentId, replyText, options = {}) => {
    try {
      await ensureCommentPersistenceLoaded();
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, isAuth: true, message: 'Please login again.' };
      const text = String(replyText || '').trim();
      if (!text) return { ok: false, message: 'Please enter a reply.' };
      if (text.length > 1000) return { ok: false, message: 'Reply can be at most 1000 characters.' };

      const directRef = parseCommentRef(parentCommentId);
      const explicitRoot = options?.rootCommentId ? parseCommentRef(options.rootCommentId) : null;
      let rootNumericId = explicitRoot && Number.isFinite(explicitRoot.id) && explicitRoot.id > 0 && explicitRoot.kind === 'comment'
        ? explicitRoot.id
        : null;

      if (!rootNumericId) {
        if (directRef.kind === 'reply') {
          const fromMem = REPLY_PARENT_MAP.get(`rpl-${directRef.id}`);
          const fromStore = getReplyParent(parentCommentId);
          const resolvedRootStr = fromStore?.rootId || fromMem;
          if (resolvedRootStr) {
            const parsedRoot = parseCommentRef(resolvedRootStr);
            if (Number.isFinite(parsedRoot.id) && parsedRoot.id > 0) rootNumericId = parsedRoot.id;
          }
        } else if (Number.isFinite(directRef.id) && directRef.id > 0) {
          rootNumericId = directRef.id;
        }
      }

      const parentReplyNumericId = directRef.kind === 'reply' && Number.isFinite(directRef.id) && directRef.id > 0
        ? directRef.id
        : null;

      let res = null;
      if (rootNumericId || parentReplyNumericId) {
        res = await AuthAPI.addReply(rootNumericId || parentReplyNumericId, text, {
          parentReplyId: parentReplyNumericId,
          newsId: itemId,
        });
        // Fallback: If POST /comments/{id}/replies fails, try POST /comments with parent_id & sub_comment
        if (!res?.ok && !res?.isAuth && itemId) {
          try {
            const fallbackRes = await AuthAPI.postComment({
              newsId: itemId,
              text,
              parentId: rootNumericId || parentReplyNumericId,
              parentReplyId: parentReplyNumericId,
            });
            if (fallbackRes?.ok) {
              res = {
                ok: true,
                reply: fallbackRes.comment,
                repliesCount: fallbackRes.commentsCount,
              };
            }
          } catch (_) { }
        }
      }

      const rootIdStr = rootNumericId ? `cmt-${rootNumericId}` : (options?.rootCommentId ? String(options.rootCommentId) : null);

      if (res?.ok) {
        const rawReply = res.reply && typeof res.reply === 'object' ? res.reply : {};
        const mapped = mapApiReplyToLocal({
          ...rawReply,
          comment_id: rawReply.comment_id ?? rootNumericId ?? parentCommentId,
          parent_reply_id: rawReply.parent_reply_id ?? parentReplyNumericId,
          is_mine: true,
        }, user);
        if (!mapped.text) mapped.text = text;
        if (!rawReply.user) {
          mapped.author = String(user.name || user.email || 'User');
          mapped.author_email = String(user.email || '').trim().toLowerCase();
          mapped.author_avatar = user.profile_image || '';
          mapped.author_has_blue_tick = hasBlueTick(user);
        }
        if (rootNumericId) REPLY_PARENT_MAP.set(mapped.id, String(rootNumericId));
        if (parentReplyNumericId) {
          recordReplyParent(mapped.id, String(parentCommentId), rootIdStr, itemId);
        }
        return { ok: true, comment: mapped, repliesCount: res.repliesCount };
      }

      // ✅ RESILIENCE: Server error / offline hone par bhi local reply create karo taaki UI se reply GAYAB NA HO!
      const fallbackId = `rpl-local-${Date.now()}`;
      if (rootNumericId) REPLY_PARENT_MAP.set(fallbackId, String(rootNumericId));
      if (parentReplyNumericId) {
        recordReplyParent(fallbackId, String(parentCommentId), rootIdStr, itemId);
      }
      const localReply = {
        id: fallbackId,
        text,
        comment_id: rootNumericId ?? parentCommentId,
        parent_comment_id: rootNumericId ?? parentCommentId,
        parent_reply_id: parentReplyNumericId ? `rpl-${parentReplyNumericId}` : null,
        is_reply: true,
        is_mine: true,
        user: String(user.name || user.email || 'User'),
        author: String(user.name || user.email || 'User'),
        author_email: String(user.email || '').trim().toLowerCase(),
        author_avatar: user.profile_image || '',
        author_has_blue_tick: hasBlueTick(user),
        date: new Date().toLocaleDateString('en-IN'),
        likes: 0,
        liked_by: [],
        replies: [],
      };
      return { ok: true, comment: localReply, isLocalOnly: true };
    } catch {
      return { ok: false, message: 'Unable to add reply.' };
    }
  },

  // ✅ Like toggle -> POST /comments/{id}/like  ya  /comment-replies/{id}/like
  likeNewsComment: async (itemId, commentId) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, isAuth: true, message: 'Please login again.' };
      const ref = parseCommentRef(commentId);
      if (!Number.isFinite(ref.id) || ref.id <= 0) return { ok: false, message: 'Invalid comment id.' };

      const res = ref.kind === 'reply' ? await AuthAPI.likeReply(ref.id) : await AuthAPI.likeComment(ref.id);
      if (!res.ok) return { ok: false, isAuth: Boolean(res.isAuth), notFound: Boolean(res.notFound), message: res.message || 'Unable to update like.' };
      return { ok: true, liked: res.liked, likesCount: res.likesCount };
    } catch { return { ok: false, message: 'Unable to update like.' }; }
  },

  // ✅ Edit -> POST /comments/{id}  ya  /comment-replies/{id} + cross-screen edit persistence
  editNewsComment: async (itemId, commentId, nextText, options = {}) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, isAuth: true, message: 'Please login again.' };
      const text = String(nextText || '').trim();
      if (!text) return { ok: false, message: 'Please enter a comment.' };
      if (text.length > 1000) return { ok: false, message: 'Comment can be at most 1000 characters.' };
      const rawIdStr = String(commentId || '').trim();
      if (rawIdStr.startsWith('rpl-local-') || rawIdStr.startsWith('temp-') || rawIdStr.includes('cmt-temp')) {
        recordEditedComment(commentId, text, itemId);
        return { ok: true };
      }
      const ref = parseCommentRef(commentId);
      if (!Number.isFinite(ref.id) || ref.id <= 0) return { ok: false, message: 'Invalid comment id.' };

      const res = ref.kind === 'reply'
        ? await AuthAPI.editReply(ref.id, text, { newsId: itemId, commentId: REPLY_PARENT_MAP.get(rawIdStr) || getReplyParent(rawIdStr)?.rootId?.replace(/^cmt-/, '') })
        : await AuthAPI.editComment(ref.id, text, { newsId: itemId, adsId: options?.isAd ? itemId : null });
      if (!res.ok) {
        if (res.isAuth || res.status === 403 || res.notFound) {
          return { ok: false, isAuth: Boolean(res.isAuth), notFound: Boolean(res.notFound), message: res.message || 'Unable to edit comment.' };
        }
        return { ok: false, message: res.message || 'Unable to edit comment.' };
      }
      recordEditedComment(commentId, text, itemId);
      return { ok: true };
    } catch { return { ok: false, message: 'Unable to edit comment.' }; }
  },

  // ✅ Delete -> comment: purani DELETE /comments/{id} (comments_count milta hai) | reply: DELETE /comment-replies/{id} (replies_count milta hai)
  deleteNewsComment: async (itemId, commentId, options = {}) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, isAuth: true, message: 'Please login again.' };
      const rawIdStr = String(commentId || '').trim();
      if (rawIdStr.startsWith('rpl-local-') || rawIdStr.startsWith('temp-')) {
        clearEditedComment(commentId);
        removeReplyParent(commentId);
        return { ok: true, isReply: rawIdStr.startsWith('rpl-local-'), commentsCount: null };
      }
      const ref = parseCommentRef(commentId);
      if (!Number.isFinite(ref.id) || ref.id <= 0) return { ok: false, message: 'Invalid comment id.' };

      if (ref.kind === 'reply') {
        const res = await AuthAPI.deleteReply(ref.id);
        if (res.ok) {
          clearEditedComment(commentId);
          removeReplyParent(commentId);
          return { ok: true, isReply: true, repliesCount: res.repliesCount ?? null };
        }
        return { ok: false, isAuth: Boolean(res.isAuth), notFound: Boolean(res.notFound), message: res.message || 'Unable to delete reply.' };
      }
      const apiRes = await AuthAPI.deleteComment(ref.id, {
        newsId: itemId,
        isAd: Boolean(options?.isAd),
        adsId: options?.isAd ? itemId : undefined,
      });
      if (apiRes?.notFound) {
        clearEditedComment(commentId);
        removeReplyParent(commentId);
        return { ok: true, notFound: true, commentsCount: apiRes.commentsCount ?? null };
      }
      if (!apiRes.ok) {
        return { ok: false, isAuth: Boolean(apiRes.isAuth), notFound: Boolean(apiRes.notFound), message: apiRes.message || 'Unable to delete comment.' };
      }
      clearEditedComment(commentId);
      removeReplyParent(commentId);
      if (!options?.isAd && apiRes.commentsCount != null && Number.isFinite(Number(apiRes.commentsCount))) {
        publishEngagement(String(itemId || '').trim(), { comments: Number(apiRes.commentsCount) }, 'userstore');
      }
      return { ok: true, commentsCount: apiRes.commentsCount ?? null };
    } catch { return { ok: false, message: 'Unable to delete comment.' }; }
  },

  getEPaperSummary: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return null;
      const rawData = await AsyncStorage.getItem(USERS_KEY);
      const rawUsers = rawData ? JSON.parse(rawData) : [];
      const allPapers = rawUsers.flatMap((u) => {
        const epapers = Array.isArray(u.epapers) ? u.epapers : [];
        return epapers.map((paper) => ({
          id: paper.id || '',
          title: paper.title || '',
          description: paper.description || '',
          status: paper.status || 'approved',
          state: paper.state || '',
          publishDate: paper.publishDate || paper.createdAt?.slice(0, 10) || '',
          createdAt: paper.createdAt || '',
          createdBy: paper.createdBy || u.email || '',
          images: Array.isArray(paper.images) ? paper.images.slice(0, 1) : [],
          views: Number(paper.views || 0),
          downloads: Number(paper.downloads || 0),
        }));
      });
      // Deduplicate by id
      const seen = new Set();
      const papers = allPapers.filter((p) => {
        if (seen.has(p.id)) return false;
        seen.add(p.id);
        return true;
      });
      const allLayouts = rawUsers.flatMap((u) =>
        Array.isArray(u.newspaper_layouts) ? u.newspaper_layouts : []
      );
      return {
        currentUser: user,
        items: papers,
        layouts: allLayouts,
        totalViews: papers.reduce((s, i) => s + i.views, 0),
        totalDownloads: papers.reduce((s, i) => s + i.downloads, 0),
      };
    } catch { return null; }
  },

  updateEPaperItem: async (itemId, action) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const items = normalizeEPapers(user.epapers).map((item) => {
        if (item.id !== itemId) return item;
        return { ...item, views: action === 'view' ? item.views + 1 : item.views, downloads: action === 'download' ? item.downloads + 1 : item.downloads };
      });
      const updatedUser = await UserStore.updateUser(user.email, { epapers: items });
      if (!updatedUser) return { ok: false, message: 'Unable to update e-paper record.' };
      return { ok: true, items };
    } catch { return { ok: false, message: 'Unable to update e-paper record.' }; }
  },

  getLiveStreamingSummary: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return null;
      const apiResult = await AuthAPI.getYoutubeLiveList();
      if (!apiResult.ok) {
        return { currentUser: user, items: [], liveCount: 0, upcomingCount: 0, endedCount: 0, error: apiResult.message };
      }
      // Map YouTube / backend lifecycle values -> 'live' | 'upcoming' | 'ended'
      const toStatus = (raw) => {
        const v = String(raw || 'live').toLowerCase();
        if (['live', 'testing', 'livestarting', 'active'].includes(v)) return 'live';
        if (['upcoming', 'ready', 'created', 'scheduled', 'pending'].includes(v)) return 'upcoming';
        if (['ended', 'complete', 'completed', 'revoked', 'finished', 'stopped'].includes(v)) return 'ended';
        return 'live';
      };
      const streams = apiResult.items.map((stream, index) => ({
        id: stream.watch_url || stream.broadcast_id || stream.id || `youtube-live-${index}`,
        stream_title: stream.title || stream.stream_title || 'RTI Live',
        stream_url: stream.watch_url || '',
        status: toStatus(stream.status || stream.lifeCycleStatus || stream.life_cycle_status || stream.broadcast_status),
      }));
      // Counts always come from the API: use its own counts if it sends them, else count API items by status.
      const c = apiResult.counts || {};
      const pick = (...keys) => {
        for (const k of keys) {
          if (c[k] !== undefined && c[k] !== null && !Number.isNaN(Number(c[k]))) return Number(c[k]);
        }
        return null;
      };
      const countOf = (st) => streams.filter((x) => x.status === st).length;
      const liveCount = pick('live', 'live_count', 'liveCount') ?? countOf('live');
      const upcomingCount = pick('upcoming', 'upcoming_count', 'upcomingCount') ?? countOf('upcoming');
      const endedCount = pick('ended', 'ended_count', 'endedCount', 'complete', 'completed') ?? countOf('ended');
      return { currentUser: user, items: streams, liveCount, upcomingCount, endedCount };
    } catch { return null; }
  },

  updateStreamStatus: async (streamId, newStatus) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const streams = normalizeStreams(user.live_streams).map((s) => s.id === streamId ? { ...s, status: newStatus } : s);
      const updatedUser = await UserStore.updateUser(user.email, { live_streams: streams });
      if (!updatedUser) return { ok: false, message: 'Unable to update stream status.' };
      return { ok: true };
    } catch { return { ok: false, message: 'Unable to update stream status.' }; }
  },

  startLiveStream: async ({ stream_title, stream_url, ingest_url, stream_key }) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const existingStreams = normalizeStreams(user.live_streams).map((stream) => ({
        ...stream, status: stream.status === 'live' ? 'ended' : stream.status,
      }));
      const nextStream = {
        id: `stream-${Date.now()}`,
        stream_title: stream_title || 'Live Stream',
        stream_url: stream_url || '',
        ingest_url: ingest_url || YOUTUBE_RTMPS_URL,
        stream_key: stream_key || 'stream',
        status: 'live',
      };
      const updatedUser = await UserStore.updateUser(user.email, { live_streams: [nextStream, ...existingStreams] });
      if (!updatedUser) return { ok: false, message: 'Unable to create live stream.' };
      return { ok: true, stream: nextStream };
    } catch { return { ok: false, message: 'Unable to create live stream.' }; }
  },

  stopActiveLiveStream: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const streams = normalizeStreams(user.live_streams);
      const hasActive = streams.some((stream) => stream.status === 'live');
      if (!hasActive) return { ok: false, message: 'No active live stream found.' };
      const updatedUser = await UserStore.updateUser(user.email, {
        live_streams: streams.map((stream) => stream.status === 'live' ? { ...stream, status: 'ended' } : stream),
      });
      if (!updatedUser) return { ok: false, message: 'Unable to stop live stream.' };
      return { ok: true };
    } catch { return { ok: false, message: 'Unable to stop live stream.' }; }
  },

  connectYoutubeAccount: async () => {
    const result = await AuthAPI.getYoutubeAuthUrl();
    if (!result.ok) return result;
    try {
      const { Linking } = require('react-native');
      await Linking.openURL(result.url);
      return { ok: true };
    } catch {
      return { ok: false, message: 'Unable to open YouTube authorization.' };
    }
  },
  createYoutubeLive: async (streamTitle, privacyStatus = 'unlisted', scheduledStartTime) => {
    const apiResult = await AuthAPI.createYoutubeLive(streamTitle, privacyStatus, scheduledStartTime);
    if (!apiResult.ok) return apiResult;
    const { ingestion_address, stream_key } = apiResult.data || {};
    const localResult = await UserStore.startLiveStream({
      stream_title: streamTitle,
      stream_url: '',
      ingest_url: ingestion_address,
      stream_key: stream_key,
    });
    if (!localResult.ok) return localResult;

    return {
      ok: true,
      liveData: apiResult.data,
      stream: localResult.stream
    }
  },

  confirmYoutubeLive: async (broadcastId) => {
    return AuthAPI.startYoutubeBroadcast(broadcastId);
  },

  endYoutubeLive: async (broadcastId) => {
    const apiResult = await AuthAPI.endYoutubeBroadcast(broadcastId);
    await UserStore.stopActiveLiveStream();
    return apiResult;
  },

  // Pulls the real attempt history from /quiz/history?user_id=...&quiz_type=exam —
  // this is what "My Attempts" screen shows, independent of the practice/training/exam
  // listing APIs.
  // NOTE (updated): /quiz/history ab quiz_type field seedha bhejta hai (e.g. "exam").
  // typeById (3 listing APIs se banaya map) ab sirf fallback hai agar kabhi wo field
  // missing aaye — pehle isi map par hi poori tarah depend karte the jo ki galat tha.
  getQuizHistory: async () => {
    try {
      const user = await UserStore.ensureUserId(); // ✅ FIX: id missing ho to yahin repair kar lo
      if (!user) return null;
      const userId = user.id || user.user_id;
      const [historyRes, practiceRes, trainingRes, examRes] = await Promise.all([
        AuthAPI.getQuizHistory(userId),
        AuthAPI.getPracticeQuizzes(),
        AuthAPI.getTrainingQuizzes(),
        AuthAPI.getExamQuizzes(),
      ]);
      if (historyRes?.isAuth) return { authExpired: true, currentUser: user, items: [] };
      if (!historyRes?.ok) return { currentUser: user, items: [] };

      const typeById = new Map();
      [['practice', practiceRes], ['training', trainingRes], ['exam', examRes]].forEach(([type, res]) => {
        if (res?.ok && Array.isArray(res.quizzes)) {
          res.quizzes.forEach((q) => { if (q?.id != null) typeById.set(String(q.id), type); });
        }
      });

      const items = (historyRes.history || [])
        // status 0 = started but never submitted — skip those, they're not real results.
        .filter((item) => item.status === 1)
        .map((item, i) => {
          const percentage = Number(item.percentage ?? 0);
          const resultType = getQuizResultTier(percentage).result_type;
          return {
            id: item.attempt_id ?? `history-${i + 1}`,
            quiz_title: item.quiz_title || `Quiz ${i + 1}`,
            // ✅ FIX: backend /quiz/history ab quiz_type field seedha bhejta hai
            // (e.g. "exam"/"practice"/"training") — usko priority do. typeById
            // map (3 alag listing API se banaya) ab sirf fallback hai, jab kabhi
            // history response me quiz_type na aaye.
            quiz_type: item.quiz_type || typeById.get(String(item.quiz_type_id)) || null,
            score: item.obtained_marks ?? null,
            percentage,
            obtained_marks: item.obtained_marks ?? null,
            total_marks: item.total_marks ?? null,
            correct_answers: item.correct_answers ?? null,
            wrong_answers: item.wrong_answers ?? null,
            total_questions: item.total_questions ?? null,
            result_type: resultType,
            certificate_file: null,
            certificate_number: null,
            user_name: user.name || user.email || 'Participant',
            issued_at: item.submitted_at || item.started_at || null,
          };
        });
      return { currentUser: user, items };
    } catch { return null; }
  },

  getCertificationSummary: async (subject, testType, difficulty) => {
    try {
      const user = await UserStore.ensureUserId(); // ✅ FIX: id missing ho to yahin repair kar lo
      if (!user) return null;
      const userId = user.id || user.user_id;

      // If a Test Type is selected, only hit that endpoint — this also guarantees
      // difficulty is only ever sent to the Practice endpoint (Training/Exam never receive it).
      const [practiceRes, trainingRes, examRes, historyRes] = await Promise.all([
        (!testType || testType === 'practice') ? AuthAPI.getPracticeQuizzes(subject, difficulty) : Promise.resolve({ ok: false, quizzes: [] }),
        (!testType || testType === 'training') ? AuthAPI.getTrainingQuizzes(subject) : Promise.resolve({ ok: false, quizzes: [] }),
        (!testType || testType === 'exam') ? AuthAPI.getExamQuizzes(subject) : Promise.resolve({ ok: false, quizzes: [] }),
        AuthAPI.getQuizHistory(userId),
      ]);

      // If the token expired, don't fall back to locally-cached dummy data —
      // surface it so the screen can prompt a re-login instead.
      const authExpired = [practiceRes, trainingRes, examRes].some((r) => r?.isAuth);
      if (authExpired) {
        return { authExpired: true, currentUser: user, items: [], totalAttempts: 0, passedCount: 0, totalDownloads: 0 };
      }

      // Real DB result per quiz — /quiz/history is the actual saved-in-database source
      // (same endpoint "My Attempts" uses). Keyed by quiz_type_id so it can be merged
      // onto the practice/training/exam listing items (which only carry metadata, no result).
      const historyByQuizTypeId = new Map();
      if (historyRes?.ok && Array.isArray(historyRes.history)) {
        historyRes.history
          .filter((h) => h.status === 1) // 0 = started but never submitted
          .forEach((h) => {
            const key = String(h.quiz_type_id);
            const prev = historyByQuizTypeId.get(key);
            const isNewer = !prev || Number(h.attempt_id) > Number(prev.attempt_id);
            const percentage = Number(h.percentage ?? 0);
            historyByQuizTypeId.set(key, {
              attempt_id: isNewer ? h.attempt_id : prev.attempt_id,
              score: isNewer ? percentage : prev.score,
              result_type: isNewer ? getQuizResultTier(percentage).result_type : prev.result_type,
              obtained_marks: isNewer ? (h.obtained_marks ?? null) : prev.obtained_marks,
              total_marks: isNewer ? (h.total_marks ?? null) : prev.total_marks,
              issued_at: isNewer ? (h.submitted_at || h.started_at || null) : prev.issued_at,
              attempts: (prev?.attempts || 0) + 1,
            });
          });
      }

      // Local storage sirf non-result cheezein carry karta hai ab (jaise downloads count) —
      // asli result/score/attempts hamesha DB (history) se aate hain, kabhi local se nahi.
      const savedRaw = Array.isArray(user.certifications) ? user.certifications : [];
      const savedById = new Map(savedRaw.map((item) => [String(item.id), item]));
      const apiItems = [
        ['practice', practiceRes],
        ['training', trainingRes],
        ['exam', examRes],
      ].flatMap(([type, result]) => (
        result?.ok && Array.isArray(result.quizzes)
          ? result.quizzes.map((quiz) => ({
            ...quiz,
            quiz_type: type,
            quiz_title: quiz.quiz_title || quiz.title || quiz.name || `${type} Quiz`,
            questions: Array.isArray(quiz.questions) ? quiz.questions : [],
          }))
          : []
      ));
      // No dummy fallback: if the API genuinely has nothing (or the call failed),
      // show an empty list rather than bundled sample data.
      const items = apiItems.length
        ? normalizeCertifications(apiItems).map((item) => {
          const hist = historyByQuizTypeId.get(String(item.id));
          const saved = savedById.get(String(item.id)) || {};
          return {
            ...item,
            downloads: saved.downloads ?? item.downloads, // local-only field
            ...(hist ? {
              score: hist.score,
              result_type: hist.result_type,
              obtained_marks: hist.obtained_marks,
              total_marks: hist.total_marks,
              attempts: hist.attempts,
              issued_at: hist.issued_at,
            } : {}),
          };
        })
        : [];

      // ✅ FIX: Top 3 cards (Attempts / Passed / Downloads) ab seedha /quiz/history (DB) se
      // count hote hain — "My Attempts" screen ke same source se. Pehle listing items se
      // match karte the (id mismatch hone par sab 0 aata tha) aur downloads sirf local the.
      const submitted = (historyRes?.ok && Array.isArray(historyRes.history))
        ? historyRes.history.filter((h) => h.status === 1)
        : null;
      if (submitted) {
        const passedAttempts = submitted.filter((h) => getQuizResultTier(Number(h.percentage ?? 0)).passed);
        // Certificate sirf Exam type + Pass (40%+) attempt par milta hai
        const downloadable = passedAttempts.filter((h) => !h.quiz_type || String(h.quiz_type).trim().toLowerCase() === 'exam');
        return {
          currentUser: user,
          items,
          totalAttempts: submitted.length,
          passedCount: passedAttempts.length,
          totalDownloads: downloadable.length,
        };
      }
      // History fail ho gayi to purana item-based fallback
      return { currentUser: user, items, totalAttempts: items.reduce((s, i) => s + i.attempts, 0), passedCount: items.filter((i) => i.result_type && i.result_type !== 'Fail').length, totalDownloads: items.reduce((s, i) => s + i.downloads, 0) };
    } catch { return null; }
  },
  submitQuizAnswers: async (certId, answers) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      let submittedItem = null;
      const items = normalizeCertifications(user.certifications).map((item) => {
        if (item.id !== certId) return item;
        const totalQ = item.questions.length || 1;
        const answered = Object.keys(answers).length;
        const score = Math.min(Math.round((answered / totalQ) * 100), 100);
        const tier = getQuizResultTier(score);
        const pass = tier.passed;
        const issuedAt = new Date().toISOString();
        const certificateNumber = `RTI-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
        submittedItem = {
          ...item, score,
          result_type: tier.result_type,
          certificate_file: pass ? 'pending_local_generation' : null,
          local_certificate_path: null,
          certificate_number: pass ? certificateNumber : null,
          user_name: user.name || user.email || 'Participant',
          issued_at: issuedAt,
          attempts: item.attempts + 1,
        };
        return submittedItem;
      });
      const updatedUser = await UserStore.updateUser(user.email, { certifications: items });
      if (!updatedUser) return { ok: false, message: 'Unable to submit quiz.' };
      return {
        ok: true,
        score: submittedItem?.score ?? 0,
        result_type: submittedItem?.result_type ?? 'Fail',
        certificate_file: submittedItem?.certificate_file ?? null,
        local_certificate_path: submittedItem?.local_certificate_path ?? null,
        certificate_number: submittedItem?.certificate_number ?? null,
        user_name: submittedItem?.user_name ?? user.name ?? 'Participant',
        date: submittedItem?.issued_at
          ? new Date(submittedItem.issued_at).toLocaleDateString('en-IN')
          : new Date().toLocaleDateString('en-IN'),
      };
    } catch { return { ok: false, message: 'Unable to submit quiz answers.' }; }
  },

  downloadCertificate: async (certId) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const certifications = normalizeCertifications(user.certifications);
      const targetItem = certifications.find((item) => item.id === certId);
      if (!targetItem) {
        return { ok: false, message: 'Certificate not found.' };
      }
      const issueDate = new Date().toLocaleDateString('en-IN');
      const certificateNumber = targetItem.certificate_number || `RTI-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
      const svgMarkup = buildCertificateSvg({
        userName: targetItem.user_name || user.name || 'Participant',
        quizTitle: targetItem.quiz_title || 'Quiz Examination',
        score: targetItem.score ?? 0,
        scoreText: getCertScoreLabel(targetItem),
        userIdText: getCertUserIdLabel(user, targetItem),
        resultType: targetItem.result_type || 'Pass',
        issueDate, certificateNumber,
        photoUri: user.profile_image || '',
        email: user.email || '',
        village: user.village || '',
        contactNumber: user.contact_number || user.mobile || '',
      });

      const result = await saveCertificateSvg(svgMarkup, `certificate-${targetItem.id}.svg`);
      if (!result.ok) return result;

      const items = certifications.map((item) =>
        item.id !== certId ? item : {
          ...item,
          certificate_file: result.savedPath || 'downloaded',
          local_certificate_path: result.savedPath,
          certificate_number: certificateNumber,
          issued_at: item.issued_at || new Date().toISOString(),
          downloads: item.downloads + 1,
        }
      );
      const updatedUser = await UserStore.updateUser(user.email, { certifications: items });
      if (!updatedUser) return { ok: false, message: 'Unable to record download.' };
      return { ...result, certificateNumber };
    } catch (err) {
      console.error('downloadCertificate error:', err);
      return { ok: false, message: 'Unable to download certificate.' };
    }
  },

  // Builds and saves a certificate straight from a /quiz/history attempt item —
  // used by "My Attempts", since that history endpoint has no certificate_file of
  // its own and the attempt isn't necessarily present in local user.certifications.
  downloadCertificateForAttempt: async (item) => {
    try {
      const user = await UserStore.getCurrentUser();

      if (!user) {
        return { ok: false, message: "Please login again." };
      }

      if (String(item.quiz_type || '').trim().toLowerCase() !== 'exam') {
        return {
          ok: false,
          message: "Certificate is only available for Exam type quizzes.",
        };
      }

      // ✅ 40% se neeche Fail — certificate generate hi nahi hoga
      const tier = getQuizResultTier(item.percentage ?? 0);
      if (!tier.passed) {
        return {
          ok: false,
          message: "Certificate is only available when you pass (40% or above).",
        };
      }

      const issueDate = new Date().toLocaleDateString("en-IN");

      const certificateNumber =
        item.certificate_number ||
        `RTI-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;

      const svgMarkup = buildCertificateSvg({
        userName: user.name || "Participant",
        quizTitle: item.quiz_title || "Quiz Examination",
        score: item.percentage ?? 0,
        scoreText: getCertScoreLabel(item),
        userIdText: getCertUserIdLabel(user, item),
        resultType: tier.badge_label ? `${tier.result_type} — ${tier.badge_label}` : tier.result_type,
        issueDate,
        certificateNumber,
        photoUri: user.profile_image || "",
        email: user.email || "",
        village: user.village || "",
        contactNumber: user.contact_number || user.mobile || "",
      });

      const result = await saveCertificateSvg(svgMarkup, `certificate-${item.attempt_id}.svg`);
      if (!result.ok) return result;

      return { ...result, certificateNumber };
    } catch (err) {
      console.log("Certificate Error:", err);
      console.log("Error Message:", err?.message);
      console.log("Error Stack:", err?.stack);

      return {
        ok: false,
        message: err?.message || "Unable to download certificate.",
      };
    }
  },

  // ── OLD dynamic-question version — kept for future use ──
  // submitAdLeadForm_OLD_DYNAMIC: async (ad, answers = {}) => {
  //   ... (yaha purana poora method body comment ke andar paste karke rakh dena)
  // },

  // ── Ad Lead Form Submissions — FIXED FIELDS version ─────────────────────
  submitAdLeadForm: async (ad, { firstName, lastName, email, contact, message } = {}) => {
    try {
      if (!ad || !ad.id) return { ok: false, message: 'Invalid advertisement.' };

      const currentUser = await UserStore.getCurrentUser();
      const adId = ad.originalAdId || ad.id;

      // ✅ Real backend call — same /ecom-enquiries endpoint, "type: ads" se differentiate hoga
      const apiRes = await AuthAPI.createEcomEnquiry({
        ecom_id: adId,
        type: 'ads',
        first_name: firstName || '',
        last_name: lastName || '',
        email: email || currentUser?.email || '',
        contact: contact || currentUser?.mobile || '',
        message: message || '',
      });

      if (!apiRes.ok) return { ok: false, message: apiRes.message || 'Unable to submit form.' };

      // ✅ Submitter ko turant notification (usne kya answer diya wo dikhane ke liye)
      if (currentUser?.email) {
        const now = new Date().toISOString();
        const submissionId = `lead-sub-${Date.now()}`;
        const selfNotification = {
          id: `notif-ad-lead-self-${Date.now()}`,
          title: `You filled "${ad.title || 'Advertisement'}"`,
          message: `Name: ${firstName || ''} ${lastName || ''} | Email: ${email || ''} | Contact: ${contact || ''}${message ? ' | Message: ' + message : ''}`,
          date: now.slice(0, 10),
          status: 'Unread',
          type: 'ad_lead_self',
          submission_id: submissionId,
        };
        await UserStore.updateUser(currentUser.email, {
          notifications: [selfNotification, ...normalizeNotifications(currentUser.notifications)],
        });
      }

      return { ok: true, enquiry: apiRes.enquiry };
    } catch (err) {
      console.error('submitAdLeadForm error:', err);
      return { ok: false, message: 'Unable to submit form.' };
    }
  },
  getSettingsSummary: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return null;
      return { currentUser: user, settings: normalizeSettings(user.settings) };
    } catch { return null; }
  },

  updateSettings: async ({ language, password }) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      // 🔒 Naya password diya ho tabhi bhejo (normalizeUser use verifier me badal dega); settings me raw password nahi
      const updates = { settings: { language, password: '' } };
      if (password) updates.password = password;
      const updatedUser = await UserStore.updateUser(user.email, updates);
      if (!updatedUser) return { ok: false, message: 'Unable to update settings.' };
      return { ok: true, user: updatedUser };
    } catch { return { ok: false, message: 'Unable to update settings.' }; }
  },

  changeCurrentUserPassword: async ({ currentPassword, newPassword }) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      if (!currentPassword || !verifyPasswordVerifier(currentPassword, user.password_verifier)) return { ok: false, message: 'Current password is incorrect.' };
      if (!newPassword || newPassword.length < 4) return { ok: false, message: 'New password must be at least 4 characters.' };
      if (verifyPasswordVerifier(newPassword, user.password_verifier)) return { ok: false, message: 'New password must be different from the current password.' };
      const updatedUser = await UserStore.updateUser(user.email, { password: newPassword, settings: normalizeSettings(user.settings) });
      if (!updatedUser) return { ok: false, message: 'Unable to change password.' };
      return { ok: true, user: updatedUser };
    } catch { return { ok: false, message: 'Unable to change password.' }; }
  },

  updatePassword: async (email, password) => {
    try {
      // ✅ FIX: updatePassword bhi lowercase email se
      const normalizedEmail = email ? email.trim().toLowerCase() : '';
      const data = await AsyncStorage.getItem(USERS_KEY);
      const users = data ? JSON.parse(data) : [];
      const updated = users.map((u) => {
        const userEmail = u.email ? u.email.trim().toLowerCase() : '';
        if (userEmail !== normalizedEmail) return u;
        // 🔒 raw password nahi — salted verifier save karo (purana raw password/settings.password bhi hata do)
        const { password: _oldPlain, ...rest } = u;
        return {
          ...rest,
          password_verifier: makePasswordVerifier(password),
          settings: rest.settings ? { ...rest.settings, password: '' } : rest.settings,
        };
      });
      await AsyncStorage.setItem(USERS_KEY, JSON.stringify(updated));
      return updated.some((u) => (u.email || '').trim().toLowerCase() === normalizedEmail);
    } catch { return false; }
  },

  // 🔒 Reset OTP sirf memory me, expiry ke saath (AsyncStorage me kabhi nahi)
  saveResetOtp: async ({ email, otp, expiresAt }) => {
    try {
      const normalizedEmail = email ? email.trim().toLowerCase() : '';
      if (!normalizedEmail) return false;
      _resetOtpMemory.set(normalizedEmail, { otp, expiresAt: Number(expiresAt) || (Date.now() + 10 * 60 * 1000) });
      return true;
    } catch { return false; }
  },

  getResetOtp: async (email) => {
    try {
      const normalizedEmail = email ? email.trim().toLowerCase() : '';
      const record = _resetOtpMemory.get(normalizedEmail);
      if (!record) return null;
      if (record.expiresAt && Date.now() > record.expiresAt) {
        // expire ho gaya: OTP value hata do, sirf expiry time rakho (timer 0 dikhane ke liye)
        const expired = { otp: '', expiresAt: record.expiresAt, expired: true };
        _resetOtpMemory.set(normalizedEmail, expired);
        return expired;
      }
      return record;
    } catch { return null; }
  },

  clearResetOtp: async (email) => {
    try {
      const normalizedEmail = email ? email.trim().toLowerCase() : '';
      _resetOtpMemory.delete(normalizedEmail);
      return true;
    } catch { return false; }
  },

  // 🔒 Offline (mobile-number) login ke liye: raw password compare nahi hota, salted verifier check hota hai
  verifyLocalPassword: (user, password) => verifyPasswordVerifier(password, user?.password_verifier),

  followUser: async (targetUserEmail, targetUserId) => {
    try {
      const currentUser = await UserStore.getCurrentUser();
      if (!currentUser) return { ok: false, message: 'Please login again.' };
      const targetEmail = String(targetUserEmail || '').trim().toLowerCase();
      const currentEmail = String(currentUser.email || '').trim().toLowerCase();
      if (!targetEmail && !targetUserId) return { ok: false, message: 'User not found.' };

      const cleanId = (v) => {
        if (v == null) return null;
        const s = String(v).trim();
        if (!s || s === 'null' || s === 'undefined' || s === 'NaN') return null;
        return s;
      };

      let targetId = cleanId(targetUserId);
      if (!targetId && targetEmail) {
        targetId = await UserStore.resolveUserIdByEmail(targetEmail);
      }
      if (!targetId && targetEmail) {
        const targetUser = await UserStore.getUser(targetEmail);
        targetId = cleanId(targetUser?.id ?? targetUser?.user_id);
      }

      if (currentEmail && targetEmail && currentEmail === targetEmail) return { ok: false, message: 'Cannot follow yourself.' };
      if (currentUser.id && targetId && String(currentUser.id) === String(targetId)) return { ok: false, message: 'Cannot follow yourself.' };

      let apiResult = (targetId || targetEmail)
        ? await AuthAPI.followUserApi(targetId, targetEmail).catch(() => ({ ok: false }))
        : { ok: false };
      // Agar token missing/expired tha, silent re-login try karo
      if (!apiResult.ok && (apiResult.isAuth || String(apiResult.message || '').toLowerCase().includes('logged in') || String(apiResult.message || '').toLowerCase().includes('session'))) {
        if (currentUser.email && currentUser.password) {
          try {
            const relogin = await AuthAPI.login({ email: currentUser.email, password: currentUser.password });
            if (relogin.ok && (targetId || targetEmail)) {
              apiResult = await AuthAPI.followUserApi(targetId, targetEmail);
            }
          } catch { }
        }
      }

      if (!apiResult.ok) {
        return { ok: false, message: apiResult.message || 'Unable to follow user.' };
      }

      // Invalidate caches so next refresh fetches fresh data from server
      if (targetId) UserStore._pubProfCache?.delete?.(String(targetId));
      if (targetEmail) UserStore._pubProfCache?.delete?.(String(targetEmail));
      if (UserStore._folSumCache) UserStore._folSumCache.clear();

      try {
        const myFollowing = Array.isArray(currentUser.following) ? currentUser.following : [];
        if (targetEmail && !myFollowing.includes(targetEmail)) {
          // UI/API response ko storage write ke liye wait na karna pade.
          UserStore.updateUser(currentEmail, { following: [...myFollowing, targetEmail] }).catch(() => {});
        }
      } catch { /* best-effort cache sync */ }

      _broadcastFollowChange(targetEmail, targetId, true);

      (async () => {
        try {
          if (!targetId) return;
          const prof = await UserStore.getPublicProfileById(targetId);
          if (!prof) return;
          const fullName = [prof.firstname, prof.lastname].filter((x) => x && String(x).trim()).join(' ').trim();
          _rememberFollowing(targetEmail, targetId, true, {
            name: fullName || prof.name || '',
            profile_image: prof.profile_image || prof.profile_image_url || prof.avatar || '',
          });
        } catch { /* ignore */ }
      })();

      return {
        ok: true,
        message: 'Successfully followed user.',
        isFollowing: true,
        followersCount: apiResult.data?.followers_count ?? null,
        followingCount: apiResult.data?.following_count ?? null,
      };
    } catch (error) {
      console.error('followUser error:', error);
      return { ok: false, message: 'Unable to follow user.' };
    }
  },

  unfollowUser: async (targetUserEmail, targetUserId) => {
    try {
      const currentUser = await UserStore.getCurrentUser();
      if (!currentUser) return { ok: false, message: 'Please login again.' };
      const targetEmail = String(targetUserEmail || '').trim().toLowerCase();
      const currentEmail = String(currentUser.email || '').trim().toLowerCase();
      if (!targetEmail && !targetUserId) return { ok: false, message: 'User not found.' };

      const cleanId = (v) => {
        if (v == null) return null;
        const s = String(v).trim();
        if (!s || s === 'null' || s === 'undefined' || s === 'NaN') return null;
        return s;
      };

      let targetId = cleanId(targetUserId);
      if (!targetId && targetEmail) {
        targetId = await UserStore.resolveUserIdByEmail(targetEmail);
      }
      if (!targetId && targetEmail) {
        const targetUser = await UserStore.getUser(targetEmail);
        targetId = cleanId(targetUser?.id ?? targetUser?.user_id);
      }

      let apiResult = (targetId || targetEmail)
        ? await AuthAPI.unfollowUserApi(targetId, targetEmail).catch(() => ({ ok: false }))
        : { ok: false };
      if (!apiResult.ok && (apiResult.isAuth || String(apiResult.message || '').toLowerCase().includes('logged in') || String(apiResult.message || '').toLowerCase().includes('session'))) {
        if (currentUser.email && currentUser.password) {
          try {
            const relogin = await AuthAPI.login({ email: currentUser.email, password: currentUser.password });
            if (relogin.ok && (targetId || targetEmail)) {
              apiResult = await AuthAPI.unfollowUserApi(targetId, targetEmail);
            }
          } catch { }
        }
      }

      if (!apiResult.ok) {
        return { ok: false, message: apiResult.message || 'Unable to unfollow user.' };
      }

      // Invalidate caches so next refresh fetches fresh data from server
      if (targetId) UserStore._pubProfCache?.delete?.(String(targetId));
      if (targetEmail) UserStore._pubProfCache?.delete?.(String(targetEmail));
      if (UserStore._folSumCache) UserStore._folSumCache.clear();

      try {
        const myFollowing = Array.isArray(currentUser.following) ? currentUser.following : [];
        // UI/API response ko storage write ke liye wait na karna pade.
        UserStore.updateUser(currentEmail, { following: myFollowing.filter((e) => e !== targetEmail) }).catch(() => {});
      } catch { /* cache sync best-effort */ }

      _broadcastFollowChange(targetEmail, targetId, false);

      return {
        ok: true,
        message: 'Successfully unfollowed user.',
        isFollowing: false,
        followersCount: apiResult.data?.followers_count ?? null,
        followingCount: apiResult.data?.following_count ?? null,
      };
    } catch (error) {
      console.error('unfollowUser error:', error);
      return { ok: false, message: 'Unable to unfollow user.' };
    }
  },
  blockUser: async (targetUserEmail, targetUserId) => {
    try {
      let targetId = targetUserId ?? null;
      if (!targetId) {
        const targetUser = await UserStore.getUser(String(targetUserEmail || '').trim().toLowerCase());
        targetId = targetUser?.id ?? targetUser?.user_id ?? null;
      }
      if (!targetId) return { ok: false, message: 'Unable to resolve user id.' };
      // ✅ FIX: sirf POST /users/block hit karo — koi doosri API call nahi.
      // Backend khud follow-relation hata deta hai jab block hota hai, isliye
      // yahan se separate POST /users/unfollow call karne ki zaroorat nahi thi.
      blockedUsersCache = { at: 0, promise: null };
      const apiResult = await AuthAPI.blockUserApi(targetId);
      if (!apiResult.ok) return apiResult;

      // Local cache sirf update karo (koi network call nahi) taaki follow button
      // turant "not following" dikhaye, backend se dobara fetch kiye bina.
      try {
        const currentUser = await UserStore.getCurrentUser();
        const currentEmail = String(currentUser?.email || '').trim().toLowerCase();
        const targetEmail = String(targetUserEmail || '').trim().toLowerCase();
        if (currentUser && targetEmail) {
          const myFollowing = Array.isArray(currentUser.following) ? currentUser.following : [];
          await UserStore.updateUser(currentEmail, { following: myFollowing.filter((e) => e !== targetEmail) });
        }
        _broadcastFollowChange(targetEmail, targetId, false);
      } catch { /* local cache sync best-effort hai */ }

      return { ok: true, message: 'User blocked.' };
    } catch (error) {
      console.error('blockUser error:', error);
      return { ok: false, message: 'Unable to block user.' };
    }
  },

  unblockUser: async (targetUserEmail, targetUserId) => {
    try {
      let targetId = targetUserId ?? null;
      if (!targetId) {
        const targetUser = await UserStore.getUser(String(targetUserEmail || '').trim().toLowerCase());
        targetId = targetUser?.id ?? targetUser?.user_id ?? null;
      }
      if (!targetId) return { ok: false, message: 'Unable to resolve user id.' };
      blockedUsersCache = { at: 0, promise: null };
      const apiResult = await AuthAPI.unblockUserApi(targetId);
      if (!apiResult.ok) return apiResult;
      return { ok: true, message: 'User unblocked.' };
    } catch (error) {
      console.error('unblockUser error:', error);
      return { ok: false, message: 'Unable to unblock user.' };
    }
  },
  getBlockedUsers: async () => {
    const now = Date.now();
    if (blockedUsersCache.promise && now - blockedUsersCache.at < BLOCKED_USERS_TTL_MS) {
      return blockedUsersCache.promise;
    }
    const promise = UserStore.getBlockedUsersFresh();
    blockedUsersCache = { at: now, promise };
    // fail hua to cache mat rakho, agli baar dobara try ho
    promise.then((r) => { if (!r?.ok && blockedUsersCache.promise === promise) blockedUsersCache = { at: 0, promise: null }; })
      .catch(() => { if (blockedUsersCache.promise === promise) blockedUsersCache = { at: 0, promise: null }; });
    return promise;
  },

  getBlockedUsersFresh: async () => {
    const result = await AuthAPI.getBlockedUsersApi();
    if (!result.ok) return result;
    const list = (Array.isArray(result.list) ? result.list : []).map((raw) => {
      const u = raw?.blocked_user || raw?.user || raw?.profile || raw || {};
      const first = u.first_name || u.firstName || u.firstname || '';
      const middle = u.middle_name || u.middleName || u.middlename || '';
      const last = u.last_name || u.lastName || u.lastname || '';
      const name = [first, middle, last].filter((part) => String(part).trim()).join(' ').trim()
        || u.full_name || u.fullName || u.display_name || u.name || u.username
        || raw?.blocked_user_name || raw?.full_name || raw?.fullName || raw?.display_name || raw?.name || raw?.username;
      return {
        id: u.id ?? u.user_id ?? raw?.user_id ?? raw?.blocked_user_id ?? null,
        email: String(u.email || raw?.email || '').trim().toLowerCase(),
        name: String(name || '').trim() || 'User',
        profile_image: u.profile_image || u.avatar || u.profile_image_url || raw?.profile_image || raw?.avatar || '',
      };
    });
    return { ok: true, list };
  },

  getFollowStatus: async (targetUserEmail) => {
    try {
      const currentUser = await UserStore.getCurrentUser();
      if (!currentUser) return { isFollowing: false, followersCount: 0, followingCount: 0 };
      const targetEmail = String(targetUserEmail || '').trim().toLowerCase();

      const targetUser = await UserStore.getUser(targetEmail);
      if (!targetUser) return { isFollowing: false, followersCount: 0, followingCount: 0 };

      const isFollowing = normalizeEmailList(currentUser.following).includes(targetEmail);
      const followersCount = normalizeEmailList(targetUser.followers).length;
      const followingCount = normalizeEmailList(targetUser.following).length;

      return { isFollowing, followersCount, followingCount };
    } catch (error) {
      console.error('getFollowStatus error:', error);
      return { isFollowing: false, followersCount: 0, followingCount: 0 };
    }
  },

  // ✅ FIX (follow bugs):
  //  1. Pehle kisi DUSRE user ka summary mangne par uski following list me MERA optimistic
  //     follow bhi merge ho jata tha — isliye us user ki following me 1 dikhta tha aur
  //     list me wahi user khud dikhta tha (click karne par uska apna account khulta tha).
  //  2. isFollowing galat list se nikalta tha (target ki following me target ko dhundh
  //     raha tha). Ab hamesha MERI following list me target ko dhundhte hain.
  //  3. Backend ka followers list follow ke turant baad stale (0) aa sakta hai, isliye
  //     meri recent follow/unfollow action target ke followers me apply hoti hai.
  //  4. SPEED: in-memory cache taaki har render / focus par lag na ho.
  getFollowSummary: async (email, id) => {
    try {
      const targetEmail = String(email || '').trim().toLowerCase();
      let targetId = id != null && String(id) !== '' ? String(id) : '';
      if (!UserStore._folSumCache) UserStore._folSumCache = new Map();
      const cacheKey = `${targetEmail}::${targetId}`;
      const cached = UserStore._folSumCache.get(cacheKey);
      if (cached && (Date.now() - cached.timestamp < 15000)) {
        return cached.data;
      }

      const currentUser = await UserStore.getCurrentUser().catch(() => null);
      const myEmail = String(currentUser?.email || '').trim().toLowerCase();
      const myIdRaw = currentUser?.id ?? currentUser?.user_id ?? null;
      const myId = myIdRaw != null ? String(myIdRaw) : '';

      const isSelf = targetId
        ? Boolean(myId && myId === targetId)
        : (!targetEmail || (myEmail && targetEmail === myEmail));

      // Sirf email mila ho to local cache se numeric id resolve karne ki koshish.
      if (!isSelf && !targetId && targetEmail) {
        try {
          const cached = await UserStore.getUser(targetEmail);
          const cachedId = cached?.id ?? cached?.user_id ?? null;
          if (cachedId != null) targetId = String(cachedId);
        } catch { /* ignore */ }
      }

      const matchesTarget = (u) => {
        const uId = String(u?.id ?? u?.user_id ?? u?.following_id ?? u?.target_id ?? '').trim();
        const uEmail = String(u?.email || u?.user_email || '').trim().toLowerCase();
        if (targetId && uId && uId === String(targetId).trim()) return true;
        if (targetEmail && uEmail && uEmail === targetEmail) return true;
        return false;
      };

      // ── Apni profile: purana behaviour (meri lists + optimistic merge) ──
      if (isSelf) {
        const [followingRes, followersRes] = await Promise.all([
          AuthAPI.getFollowingApi(),
          AuthAPI.getFollowersApi(),
        ]);
        const following = _mergeFollowing((followingRes.ok ? followingRes.list : []).map(_normalizeFollowListItem));
        const followers = (followersRes.ok ? followersRes.list : []).map(_normalizeFollowListItem);
        const selfResult = {
          isFollowing: false,
          followingCount: followingRes.ok ? following.length : null,
          following,
          followersCount: followersRes.ok ? followers.length : null,
          followers,
          resolvedId: myIdRaw,
        };
        UserStore._folSumCache?.set?.(cacheKey, { timestamp: Date.now(), data: selfResult });
        return selfResult;
      }

      // ── Kisi aur ka profile ──
      // Meri following (isFollowing nikalne ke liye) + (agar id mili) target ki lists.
      const [myFollowingRes, targetFollowingRes, targetFollowersRes] = await Promise.all([
        AuthAPI.getFollowingApi(),
        targetId ? AuthAPI.getFollowingApi(targetId) : Promise.resolve(null),
        targetId ? AuthAPI.getFollowersApi(targetId) : Promise.resolve(null),
      ]);

      const myFollowing = _mergeFollowing((myFollowingRes.ok ? myFollowingRes.list : []).map(_normalizeFollowListItem));
      let resolvedId = targetId || null;
      const isFollowingInList = myFollowing.some((u) => {
        if (matchesTarget(u)) { if (resolvedId == null && u.id != null) resolvedId = u.id; return true; }
        return false;
      });
      if (!resolvedId) {
        const m = myFollowing.find(matchesTarget);
        if (m?.id != null) resolvedId = m.id;
      }

      const overrideKeyId = targetId ? `id:${targetId}` : '';
      const overrideKeyEmail = targetEmail ? `email:${targetEmail}` : '';
      const override = (overrideKeyId && _followOverrides.has(overrideKeyId))
        ? _followOverrides.get(overrideKeyId)
        : (overrideKeyEmail && _followOverrides.has(overrideKeyEmail) ? _followOverrides.get(overrideKeyEmail) : undefined);

      const isFollowing = override !== undefined ? Boolean(override) : isFollowingInList;

      // Target ki id nahi mili => uski lists nahi la sakte; MERI lists dikhane ka risk
      // nahi lenge. Counts null bhejte hain taaki screen purane counts na toote.
      if (!targetId || !targetFollowingRes || !targetFollowersRes) {
        return { isFollowing, followingCount: null, following: [], followersCount: null, followers: [], resolvedId };
      }

      // Target ki following — target khud isme kabhi nahi hona chahiye.
      const targetFollowing = (targetFollowingRes.ok ? targetFollowingRes.list : [])
        .map(_normalizeFollowListItem)
        .filter((u) => !matchesTarget(u));

      // Target ke followers — meri recent follow/unfollow action apply karo.
      let targetFollowers = (targetFollowersRes.ok ? targetFollowersRes.list : []).map(_normalizeFollowListItem);
      const fetchedFollowersCount = targetFollowers.length;
      const isMe = (u) => {
        const uId = String(u?.id ?? u?.user_id ?? '').trim();
        const uEmail = String(u?.email || '').trim().toLowerCase();
        return Boolean((myId && uId && uId === myId) || (myEmail && uEmail && uEmail === myEmail));
      };
      if (targetFollowersRes.ok && override === true && !targetFollowers.some(isMe) && (myId || myEmail)) {
        targetFollowers = [
          ...targetFollowers,
          _normalizeFollowListItem({
            id: myIdRaw,
            email: myEmail,
            name: currentUser?.name || '',
            profile_image: currentUser?.profile_image || '',
          }),
        ];
      } else if (override === false) {
        targetFollowers = targetFollowers.filter((u) => !isMe(u));
      }

      const otherResult = {
        isFollowing,
        followingCount: targetFollowingRes.ok ? targetFollowingRes.count ?? targetFollowing.length : null,
        following: targetFollowing,
        followersCount: targetFollowersRes.ok
          ? Math.max(0, (targetFollowersRes.count ?? fetchedFollowersCount) + targetFollowers.length - fetchedFollowersCount)
          : null,
        followers: targetFollowers,
        resolvedId,
      };
      UserStore._folSumCache?.set?.(cacheKey, { timestamp: Date.now(), data: otherResult });
      return otherResult;
    } catch (error) {
      console.error('getFollowSummary error:', error);
      return null;
    }
  },
  saveSelectedSeat: async (seatId, plan = null) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const seatRoleId = String(seatId || '').trim() === 'seat-common' ? 'common' : String(seatId || '').trim();
      if (!seatRoleId) return { ok: false, message: 'Invalid seat id.' };
      const profileState = String(user.state || '').trim();
      if (!profileState) return { ok: false, message: 'Please select your state first.' };
      const roleMeta = seatRoleId === 'common'
        ? { id: 'common', name: 'Common User' }
        : getStateSeatRole(seatRoleId);
      if (!roleMeta) return { ok: false, message: 'Invalid seat selection.' };
      const today = new Date().toISOString().slice(0, 10);
      const isUnlimitedSeat = UNLIMITED_SEAT_IDS.includes(seatRoleId);
      const expiresAt = plan?.expires_at || user.subscription_plan?.expires_at || null;

      // ✅ FIX: plan pass hua ho to usi se, warna user ko dikhne wale matching
      // plan se — scope (state/district/taluka) decide hoga
      const effectivePlan = plan || findPlanForSeat(seatRoleId, user);
      const scopeKey = isUnlimitedSeat ? '' : getPlanSeatScopeKey(effectivePlan, user);

      if (!isUnlimitedSeat && scopeKey) {
        const allocations = await getStateSeatAllocationsFromStorage();
        const scopeAlloc = allocations[scopeKey] && typeof allocations[scopeKey] === 'object' ? allocations[scopeKey] : {};
        const entry = scopeAlloc?.[seatRoleId] || null;
        const entryExpiresAt = entry?.expires_at ? new Date(entry.expires_at).getTime() : null;
        const isExpired = entryExpiresAt !== null && !Number.isNaN(entryExpiresAt) && entryExpiresAt < Date.now();
        const takenBy = (!isExpired && entry?.email) ? String(entry.email).trim().toLowerCase() : '';
        if (takenBy && takenBy !== user.email) {
          return { ok: false, message: `"${roleMeta.name}" seat is already taken here. Try again after it expires.` };
        }
        const updatedAllocations = {
          ...allocations,
          [scopeKey]: {
            ...scopeAlloc,
            [seatRoleId]: { email: user.email, name: user.name || '', assigned_at: today, expires_at: expiresAt },
          },
        };
        await AsyncStorage.setItem(STATE_SEATS_KEY, JSON.stringify(updatedAllocations));
      }

      const seatToAssign = {
        state: profileState,
        // ✅ FIX: pehle hamesha user ki profile location save hoti thi, chahe
        // plan kisi aur district/taluka/village ke liye bana ho. Ab plan ki
        // apni location (jis par seat actually lock hui hai) priority se
        // save hogi, user ki profile location sirf fallback hai.
        district: String(effectivePlan?.district || user.district || '').trim(),
        taluka: String(effectivePlan?.taluka || user.taluka || '').trim(),
        village: String(effectivePlan?.village || user.village || '').trim(), // ✅ NEW
        seat_id: seatRoleId,
        seat_name: roleMeta.name,
        assigned_at: today,
        plan_id: String(user.subscription_plan?.plan_id || '').trim(),
      };
      const updatedUser = await UserStore.updateUser(user.email, { state_seat: seatToAssign });
      if (!updatedUser) return { ok: false, message: 'Unable to save seat.' };
      return { ok: true, seat: seatToAssign };
    } catch (err) {
      console.error('saveSelectedSeat error:', err);
      return { ok: false, message: 'Unable to save seat.' };
    }
  },
  saveSubscription: async ({ plan_id, plan_name, seat_id, price, duration }) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      // ✅ FIX: cached backend plans se match karo, dummy array se nahi
      const activePlan = cachedBackendPlans.find((p) => p.plan_id === plan_id)
        || { plan_id, plan_name, price: Number(price || 0), duration: duration || '', features: [] };
      const newRole = activePlan.role || getRoleFromPlanName(plan_name || activePlan.plan_name || '');

      // ✅ FIX: Backend Sync — real server pe subscription activate karo, sirf local nahi
      const backendPlanId = getBackendPlanId(plan_id);
      if (backendPlanId) {
        const seatMeta = getStateSeatRole(seat_id);
        const backendRes = await AuthAPI.purchaseRoleSubscription({
          planId: backendPlanId,
          stateSeat: seatMeta?.name || '',
          paymentStatus: 1,
          transaction: `TXN-${Date.now()}`,
        });
        if (!backendRes.ok) {
          return { ok: false, message: backendRes.message || 'Subscription activation failed on server. Please try again.' };
        }
      }
      const today = new Date().toISOString().slice(0, 10);
      const newPayment = { order_id: `ORD_${Date.now()}`, payment_id: `PAY_${Date.now()}`, amount: Number(activePlan.price || price || 0), status: 'success', date: today, plan_id: activePlan.plan_id, plan_name: activePlan.plan_name, signature: '' };
      const roleNotification = { id: `notif-sub-${Date.now()}`, title: `🎉 ${activePlan.plan_name} Activated!`, message: `Your subscription has been activated. Enjoy your new features!`, date: today, status: 'Unread' };
      const currentNotifications = normalizeNotifications(user.notifications);
      const updatedUser = await UserStore.updateUser(user.email, {
        subscription_plan: activePlan,
        subscription_type: newRole,
        role: newRole,
        role_label: getRoleLabel(newRole),
        is_subscribed: true,
        has_blue_tick: isPremiumPlan(activePlan),
        payment_history: [...normalizePaymentHistory(user.payment_history), newPayment],
        notifications: [...currentNotifications, roleNotification],
      });
      if (!updatedUser) return { ok: false, message: 'Unable to save subscription.' };
      const wasAlreadySubscribed = Boolean(user.is_subscribed);
      await recordQualifyingTransaction({
        buyerEmail: user.email,
        amount: Number(activePlan.price || price || 0),
        packageType: 'subscription',
        transactionId: newPayment.payment_id,
        isRenewal: wasAlreadySubscribed,
      });
      // ✅ subscription change hua — ads_hidden ka latest status API se dobara lao
      refreshAdsVisibility().catch(() => { });
      return { ok: true, plan: activePlan, role: newRole };
    } catch (err) {
      console.error('saveSubscription error:', err);
      return { ok: false, message: 'Unable to save subscription.' };
    }
  },

  // ✅ NEW: /ads-views index API se real per-ad view counts fetch karta hai
  getAdViewsMap: async () => {
    try {
      const res = await AuthAPI.getAdViewsList();
      if (!res.ok || !Array.isArray(res.views)) return {};
      const map = {};
      res.views.forEach((v) => {
        const id = String(v.ads_id ?? v.ad_id ?? v.id ?? '');
        if (!id) return;
        map[id] = Number(v.views ?? v.count ?? v.total ?? 0);
      });
      return map;
    } catch { return {}; }
  },

  getAdCreditsSummary: async () => {
    await UserStore.syncCreditSubscriptionsFromBackend();
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return null;
      const creditState = getCreditExpiryState(user.ad_credits, user.ad_subscription);
      if (creditState.expired && Number(user.ad_credits ?? 0) > 0) {
        await UserStore.updateUser(user.email, {
          ad_credits: 0,
          ad_subscription: creditState.subscription,
        });
      }
      // ✅ FIX: ads-views index API se real view counts integrate kiye
      // ✅ FIX: purane ads (jinme local end_date save nahi thi) ke liye backend se
      // start_date/end_date le aao. 4 sec me jawab na aaye to skip (page slow na ho).
      let backendAdsList = [];
      try {
        if (UserStore._adsCache?.data?.length) {
          backendAdsList = UserStore._adsCache.data;
        } else {
          const backendRes = await Promise.race([
            AuthAPI.getAdsDetails(),
            new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
          ]);
          if (backendRes?.ok && Array.isArray(backendRes.ads)) backendAdsList = backendRes.ads;
        }
      } catch (e) { /* ignore */ }
      const backendAdsById = new Map(backendAdsList.map((b) => [String(b.id), b]));
      const localAds = (Array.isArray(user.ads) ? user.ads : []).filter((ad) => ad?.id != null);
      const ownAdsById = new Map(localAds.map((ad) => [String(ad.id), ad]));
      for (const ad of backendAdsList) {
        const ownerId = ad.user_id ?? ad.owner_id;
        if (ad.id == null || ownerId == null || String(ownerId) !== String(user.id) || ownAdsById.has(String(ad.id))) continue;

        const redirect = ad.redirect || ({ 1: 'profile', 2: 'website', 3: 'shop', 4: 'lead_form', 5: 'whatsapp' })[ad.redirection] || 'profile';
        const url = ad.redirection_url || ad.url || '';
        const redirectField = ({ website: 'website_url', shop: 'shop_url', whatsapp: 'whatsapp_number' })[redirect];
        const redirectValue = redirect === 'whatsapp' ? url.match(/wa\.me\/(?:\+?91)?(\d{10})(?!\d)/)?.[1] || '' : url;
        ownAdsById.set(String(ad.id), {
          ...ad,
          photo: ad.image || ad.photo || '',
          redirect,
          extraValues: redirectField ? { ...ad.extraValues, [redirectField]: redirectValue } : ad.extraValues,
          status: 'active',
        });
      }
      const adsWithViews = [...ownAdsById.values()]
        .map((ad) => {
          const b = backendAdsById.get(String(ad.id)) || {};
          return {
            ...ad,
            views: ad.views ?? 0,
            start_date: ad.start_date || b.start_date || '',
            end_date: ad.end_date || b.end_date || '',
          };
        });
      return {
        credits: creditState.credits,
        ads: adsWithViews,
        ad_subscription: creditState.subscription,
        expired: creditState.expired,
        expires_at: creditState.expires_at,
      };
    } catch { return null; }
  },

  // ✅ NEW: Profile "My Posts" ke liye — user ke apne Advertisement posts.
  // Sources: (1) user.ads (jo My Ads screen dikhati hai) + (2) backend GET /ads-details me
  // jahan owner_id / user_id / owner_email ya redirection_url (profile/<email>) is user se match kare.
  // Har ad ko post-shape me convert karta hai; id 'ad-<id>' hoti hai taaki news ki id se na takraye.
  getMyAdPosts: async () => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return [];
      const myEmail = String(user.email || '').trim().toLowerCase();
      const myId = user.id != null ? String(user.id) : '';

      const byId = new Map();
      (Array.isArray(user.ads) ? user.ads : []).forEach((ad) => {
        if (ad?.id != null) byId.set(String(ad.id), ad);
      });

      try {
        const adsList = (await AuthAPI.getAdsDetails())?.ads;
        if (Array.isArray(adsList)) {
          adsList.forEach((ad) => {
            if (ad?.id == null) return;
            const ownerId = (ad.owner_id ?? ad.user_id) != null ? String(ad.owner_id ?? ad.user_id) : '';
            const ownerEmail = String(ad.owner_email || '').trim().toLowerCase();
            const m = String(ad.redirection_url || '').match(/profile\/([^/?]+)/);
            let deepEmail = '';
            if (m?.[1]) { try { deepEmail = decodeURIComponent(m[1]).trim().toLowerCase(); } catch { deepEmail = m[1].trim().toLowerCase(); } }
            const isMine = ownerId && myId
              ? ownerId === myId
              : (ownerEmail || deepEmail) === myEmail && Boolean(myEmail);
            if (isMine) byId.set(String(ad.id), { ...(byId.get(String(ad.id)) || {}), ...ad });
          });
        }
      } catch (e) { /* backend fail ho to local ads hi dikhenge */ }

      return Array.from(byId.values()).map((ad) => {
        const created = ad.created_at || ad.createdAt || ad.start_date || '';
        const img = ad.image || ad.photo || '';
        const redirect = ad.redirect || ({ 1: 'profile', 2: 'website', 3: 'shop', 4: 'lead_form', 5: 'whatsapp' })[ad.redirection] || 'profile';
        const url = ad.redirection_url || ad.url || '';
        const redirectField = ({ website: 'website_url', shop: 'shop_url', whatsapp: 'whatsapp_number' })[redirect];
        const redirectValue = redirect === 'whatsapp' ? url.match(/wa\.me\/(?:\+?91)?(\d{10})(?!\d)/)?.[1] : url;
        const editableAd = {
          ...ad,
          photo: img,
          redirect,
          extraValues: { ...(redirectField && redirectValue ? { [redirectField]: redirectValue } : {}), ...ad.extraValues },
        };
        return {
          id: `ad-${ad.id}`,
          ad_id: ad.id,
          is_ad: true,
          post_type: 'ad',
          title: ad.title || 'Advertisement',
          content: ad.title || ad.description || '',
          description: ad.description || '',
          image: img,
          photo: img,
          createdAt: created,
          created_at: created,
          end_date: ad.end_date || '',
          status: ad.status,
          video: ad.video || ad.video_url || '',
          editableAd,
          views: Number(ad.views ?? 0),
          likes: 0,
          comments: 0,
        };
      });
    } catch (e) { console.log('[getMyAdPosts] failed:', e); return []; }
  },

  // ✅ NEW: Profile "Ecom" tab ke liye — user ke apne ecom products (GET /ecom-details + local listings).
  // Har product ko post-shape me convert karta hai; id 'ecom-<id>' hoti hai taaki news ki id se na takraye.
  getMyEcomPosts: async (target = {}) => {
    try {
      const me = await UserStore.getCurrentUser();
      const hasTarget = Boolean(target.email || target.id != null);
      const email = String((hasTarget ? target.email : me?.email) || '').trim().toLowerCase();
      const uid = String((hasTarget ? target.id : me?.id) ?? '').trim();
      if (!email && !uid) return [];
      const isOwnProfile = Boolean(
        (email && email === String(me?.email || '').trim().toLowerCase()) ||
        (uid && uid === String(me?.id ?? ''))
      );
      const summary = await UserStore.getEcomeMarketplaceSummary({ includeEnquiries: false });
      const allListings = Array.isArray(summary?.listings) ? summary.listings : [];
      return allListings
        .filter((item) => {
          if (isOwnProfile && item.is_mine === true) return true;
          if ([0, 2].includes(Number(item.status))) return false;
          const ownerEmail = String(item.owner_email || item.createdBy || '').trim().toLowerCase();
          const ownerId = String(item.user_id || item.owner_id || '').trim();
          return Boolean((uid && ownerId && ownerId === uid) || (email && ownerEmail && ownerEmail === email));
        })
        .map((item) => {
          const img = item.image || item.mediaItems?.[0]?.uri || '';
          return {
            id: `ecom-${item.id}`,
            ecom_id: item.id,
            is_ecom: true,
            post_type: 'ecom',
            title: item.title,
            content: item.title,
            description: item.description,
            price: item.price,
            in_stock: item.in_stock,
            status: item.status,
            end_date: item.end_date,
            editableListing: item,
            image: img,
            images: (item.mediaItems || []).map((m) => m?.uri || m).filter(Boolean),
            createdAt: item.createdAt,
            created_at: item.createdAt,
            owner_email: item.owner_email,
            owner_id: String(item.user_id || '').trim(),
            createdBy: item.owner_email,
            author_name: item.owner_name,
            views: 0,
            likes: 0,
            comments: 0,
          };
        });
    } catch (e) { console.log('[getMyEcomPosts] failed:', e); return []; }
  },

  // ✅ NEW: ek hi function se kisi bhi tarah ka apna post delete karo (post / reel / ad / ecom).
  // Profile, Public Profile aur Post detail — teeno yahi use karte hain.
  deleteMyPost: async (post = {}) => {
    try {
      const kind = getPostKind(post);
      let result;
      if (kind === 'ad') {
        const rawId = post.ad_id ?? post.adId ?? String(post.id || '').replace(/^ad-/, '');
        result = await UserStore.deleteAd(rawId);
      } else if (kind === 'ecom') {
        const rawId = post.ecom_id ?? String(post.id || '').replace(/^ecom-/, '');
        result = await UserStore.deleteEcomeListing(rawId);
      } else {
        result = await UserStore.deleteNewsFeedItem(post.id);
      }
      if (result?.ok && kind !== 'post') _emitPostDeleted({ id: String(post.id || ''), kind });
      return result || { ok: false, message: 'Unable to delete.' };
    } catch {
      return { ok: false, message: 'Unable to delete.' };
    }
  },

  archiveMyListing: async (post) => {
    const kind = getPostKind(post);
    if (kind === 'ecom' && post.ecom_id != null) {
      return UserStore.updateEcomeListingStatus(post.ecom_id, 2);
    }
    if (kind === 'ad' && post.ad_id != null) {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const result = await AuthAPI.updateAdsDetails(post.ad_id, { status: 0 });
      if (result.ok) {
        UserStore._adsCache = null;
        const ads = Array.isArray(user.ads) ? user.ads : [];
        const archivedAd = { ...post.editableAd, ...result.ad, id: post.ad_id, status: 0 };
        await UserStore.updateUser(user.email, {
          ads: [...ads.filter((ad) => String(ad.id) !== String(post.ad_id)), archivedAd],
        }).catch(() => {});
      }
      return result;
    }
    return { ok: false, message: 'Archive is unavailable for this item.' };
  },

  getActiveAdsFeed: async (options = {}) => {
    try {
      const ADS_CACHE_TTL = 180000; // 3 minutes cache for ultra-fast screen transitions
      if (!options?.skipCache && UserStore._adsCache && (Date.now() - UserStore._adsCache.timestamp < ADS_CACHE_TTL)) {
        return UserStore._adsCache.data;
      }
      if (!options?.skipCache && UserStore._activeAdsPromise) {
        return await UserStore._activeAdsPromise;
      }

      const fetchPromise = (async () => {
        const cachedUser = UserStore.getCachedCurrentUser?.();
        const hasUser = Boolean(cachedUser);

        // ✅ SPEED: ads API, blocked-users (only if logged in) & current-user in parallel
        const [res, blockedResRaw, currentUserForAds] = await Promise.all([
          AuthAPI.getAdsDetails({ force: Boolean(options?.skipCache) }), // GET /ads-details — no login required
          (options?.skipBlockedUsers || !hasUser)
            ? Promise.resolve({ ok: true, list: [] })
            : UserStore.getBlockedUsers().catch(() => ({ ok: true, list: [] })),
          cachedUser ? Promise.resolve(cachedUser) : UserStore.getCurrentUser().catch(() => null),
        ]);
        // ✅ hide_ads (ad-free subscription) => sirf POPUP band hota hai (HomePromoPopup khud handle karta hai).
        //    Side / center feed ads yahan se normal aate rahenge.
        if (!res.ok || !Array.isArray(res.ads)) {
          console.log('[ADS-DEBUG] ads-details fail/empty -> ok:', res?.ok, '| message:', res?.message, '| adsHidden:', res?.adsHidden);
          return [];
        }
        console.log('[ADS-DEBUG] backend ads:', res.ads.length, '| adsHidden(popup only):', Boolean(res?.adsHidden));

        const today = new Date().toISOString().slice(0, 10);

        const blockedRes = blockedResRaw;
        const blockedEmailsForAds = new Set((blockedRes?.list || []).map((u) => u.email).filter(Boolean));
        const blockedIdsForAds = new Set((blockedRes?.list || []).map((u) => (u.id != null ? String(u.id) : '')).filter(Boolean));
        const currentUserEmailForAds = String(currentUserForAds?.email || '').trim().toLowerCase();
        const currentUserHasBlueTickForAds = Boolean(currentUserForAds && hasBlueTick(currentUserForAds));
        const isBlockedAdOwner = (ad) => {
          const ownerEmail = String(ad?.owner_email || '').trim().toLowerCase();
          const ownerId = (ad?.owner_id ?? ad?.user_id) != null ? String(ad.owner_id ?? ad.user_id) : '';
          if (ownerEmail && blockedEmailsForAds.has(ownerEmail)) return true;
          if (ownerId && blockedIdsForAds.has(ownerId)) return true;
          return false;
        };

        const finalSortedAds = res.ads
          // ✅ FIX: same ad id do baar aaye (edit ke baad) to sirf ek rakho
          .filter((ad, idx, arr) => ad?.id == null || arr.findIndex((x) => String(x?.id) === String(ad.id)) === idx)
          .filter((ad) => Number(ad?.status ?? 1) === 1)
          // ✅ FIX: expired ads (end_date guzar chuki) ko Home feed pe mat dikhao
          .filter((ad) => !ad?.end_date || String(ad.end_date) >= today)
          .filter((ad) => !isBlockedAdOwner(ad))
          .map((ad) => {
            // ✅ FIX: actual field "redirection_url" hai ("url" nahi), aur usi
            // deep-link (rti-news://profile/<email>) se owner ka email nikal rahe hain
            const redirectionUrl = ad.redirection_url || ad.url || ad.redirect_url || '';
            const adOwnerObj = ad.owner || ad.user || ad.advertiser || ad.author || {};
            let ownerEmail = ad.owner_email || adOwnerObj.email || '';
            const profileMatch = redirectionUrl.match(/profile\/([^/?]+)/);
            if (!ownerEmail && profileMatch?.[1]) {
              try { ownerEmail = decodeURIComponent(profileMatch[1]); } catch { ownerEmail = profileMatch[1]; }
            }

            const rawRedir = String(ad.redirection ?? ad.redirect ?? '').trim().toLowerCase();
            let redirectType = 'profile';
            if (rawRedir === '5' || rawRedir === 'whatsapp' || rawRedir === 'my whatsapp number') {
              redirectType = 'whatsapp';
            } else if (rawRedir === '4' || rawRedir === 'lead_form' || rawRedir === 'lead form' || rawRedir === 'lead') {
              redirectType = 'lead_form';
            } else if (rawRedir === '3' || rawRedir === 'shop' || rawRedir === 'my shop') {
              redirectType = 'shop';
            } else if (rawRedir === '2' || rawRedir === 'website' || rawRedir === 'my website') {
              redirectType = 'website';
            } else if (rawRedir === '1' || rawRedir === 'profile' || rawRedir === 'my rti profile') {
              redirectType = 'profile';
            } else if (redirectionUrl.includes('wa.me') || redirectionUrl.includes('whatsapp.com')) {
              redirectType = 'whatsapp';
            } else if (redirectionUrl.includes('lead-form')) {
              redirectType = 'lead_form';
            } else if (redirectionUrl.startsWith('http://') || redirectionUrl.startsWith('https://')) {
              redirectType = 'website';
            }

            const extraValues = { ...(ad.extraValues || {}) };
            if (redirectType === 'website') extraValues.website_url = extraValues.website_url || redirectionUrl;
            if (redirectType === 'shop') extraValues.shop_url = extraValues.shop_url || redirectionUrl;

            const waFromUrl = (String(redirectionUrl).match(/wa\.me\/\+?(\d+)/i) || String(ad.url || '').match(/wa\.me\/\+?(\d+)/i) || [])[1] || '';
            const resolvedPhone = String(
              ad.owner_mobile ||
              ad.contact_number ||
              ad.mobile ||
              ad.phone ||
              ad.contact ||
              ad.conatct ||
              adOwnerObj.mobile ||
              adOwnerObj.phone ||
              adOwnerObj.contact_number ||
              adOwnerObj.contact ||
              ad.whatsapp_number ||
              ad.whatsapp ||
              extraValues.whatsapp_number ||
              waFromUrl ||
              ''
            ).trim();

            if (redirectType === 'whatsapp' || waFromUrl) {
              extraValues.whatsapp_number = String(waFromUrl || extraValues.whatsapp_number || resolvedPhone);
            }

            return {
              id: ad.id,
              feed_id: `ad-feed-${ad.id}`,
              title: ad.title || 'Sponsored Advertisement',
              description: ad.description || '',
              photo: ad.image || '',
              image: ad.image || '',
              images: (() => {
                const rawList = Array.isArray(ad.images) ? ad.images : [];
                const urls = rawList
                  .map((x) => (typeof x === 'string' ? x : (x?.url || x?.image_url || x?.image || '')))
                  .filter(Boolean);
                return Array.from(new Set([ad.image, ...urls].filter(Boolean)));
              })(),
              // ✅ video ad (media_type 2): backend `video` (ya `media`) me URL deta hai, image null hoti hai
              video: ad.video || ad.video_url || (Number(ad.media_type) === 2 ? (ad.media || '') : ''),
              media_type: Number(ad.media_type) || ((ad.video || ad.video_url) ? 2 : 1),
              url: redirectionUrl,
              redirect: redirectType,
              extraValues,
              state: ad.state || '',
              district: ad.district || '',
              owner_email: ownerEmail,
              owner_id: ad.owner_id ?? ad.user_id ?? null,
              // Real advertiser name: backend field -> nested owner/user object -> logged-in user (own ad) -> email id
              owner_name: (() => {
                const pick = (...v) => v.map((x) => String(x ?? '').trim()).find(Boolean) || '';
                const mine = ownerEmail && currentUserEmailForAds && String(ownerEmail).trim().toLowerCase() === currentUserEmailForAds;
                return pick(
                  ad.owner_name, ad.user_name, ad.advertiser_name, ad.author_name,
                  adOwnerObj.name, adOwnerObj.full_name, adOwnerObj.username,
                  mine ? currentUserForAds?.name : '',
                ) || (ownerEmail ? String(ownerEmail).split('@')[0] : '') || 'Advertiser';
              })(),
              owner_profile_image: ad.owner_profile_image || adOwnerObj.profile_image || adOwnerObj.avatar || adOwnerObj.photo
                || ((ownerEmail && currentUserEmailForAds && String(ownerEmail).trim().toLowerCase() === currentUserEmailForAds) ? (currentUserForAds?.profile_image || currentUserForAds?.avatar || '') : ''),
              owner_has_blue_tick: Boolean(
                ad.owner_has_blue_tick ||
                ad.has_blue_tick ||
                hasBlueTick(ad.owner || ad.user || {}) ||
                (ownerEmail && currentUserEmailForAds && String(ownerEmail).trim().toLowerCase() === currentUserEmailForAds && currentUserHasBlueTickForAds)
              ),
              owner_mobile: resolvedPhone,
              allowCalls: ad.allowCalls !== false,
              created_at: ad.created_at || '',
              updated_at: ad.updated_at || '',
            };
          })
          .sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')));
        UserStore._adsCache = { timestamp: Date.now(), data: finalSortedAds };
        return finalSortedAds;
      })();

      UserStore._activeAdsPromise = fetchPromise;
      try {
        return await fetchPromise;
      } finally {
        UserStore._activeAdsPromise = null;
      }
    } catch (e) { console.log('[DEBUG getActiveAdsFeed] failed:', e); return []; }
  },
  // getAdsDetailsFeed ab isi ko point kare — same function, ek jagah se maintain hoga
  getAdsDetailsFeed: async () => UserStore.getActiveAdsFeed(),

  recordAdImpression: async (adsId) => {
    if (!adsId) return { ok: false };
    return AuthAPI.recordAdView(adsId);
  },

  // News view count: news dikhne par ek baar backend ko batata hai
  recordNewsView: async (newsId) => {
    if (!newsId) return { ok: false };
    const res = await AuthAPI.recordNewsView(newsId);
    if (!res?.ok) return res;
    // POST /counts response se total view_count nikaalo (null = response me nahi aaya)
    const c = res.counts || {};
    const raw = c.view_count ?? c.views_count ?? c.views ?? c.total_views;
    const n = Number(raw);
    return { ...res, views: raw != null && raw !== '' && Number.isFinite(n) ? n : null };
  },

  // News share count: backend pe share count update karta hai (POST /news/{id}/share)
  recordShare: async (newsId) => {
    if (!newsId) return { ok: false };
    try {
      const res = await AuthAPI.shareNews(newsId);
      const serverCount = res?.ok && Number.isFinite(res.shareCount) ? res.shareCount : null;
      publishEngagement(newsId, { ...(serverCount != null ? { shares: serverCount } : {}) }, 'userstore');
      return { ok: true, shareCount: serverCount };
    } catch (e) {
      return { ok: false };
    }
  },




  createAdOrder: async ({ planId }) => {
    try {
      const orderResult = await AuthAPI.createAdSubscriptionOrder({ planId });
      if (!orderResult?.ok) return { ok: false, message: orderResult?.message };
      return { ok: true, razorpay: orderResult.razorpay };
    } catch { return { ok: false, message: 'Unable to create order.' }; }
  },

  verifyAdPayment: async ({ razorpay_order_id, razorpay_payment_id, razorpay_signature, plan }) => {
    try {
      // ✅ FIX: pehle server verify (commission yahin se banta hai), local user baad me.
      // Pehle local user na milne par verify API call hi nahi hoti thi.
      const verifyRes = await AuthAPI.verifySubscriptionPayment({
        razorpay_order_id, razorpay_payment_id, razorpay_signature,
      });
      if (!verifyRes?.ok) return { ok: false, message: verifyRes?.message || 'Payment verification failed.' };
      refreshAdsVisibility().catch(() => { });   // plan badla — hide_ads dobara check

      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: true, credits: Number(plan?.credits || 0) }; // server par verify ho chuka hai

      // ✅ FIX: verify safal hone ke baad local user record me credits actually add karo
      const today = new Date().toISOString().slice(0, 10);
      const currentState = getCreditExpiryState(user.ad_credits, user.ad_subscription);
      const addedCredits = Number(plan?.credits || 0);
      const newCredits = Number(currentState.credits || 0) + addedCredits;
      const validDays = Number(plan?.validity_days || CREDIT_VALIDITY_DAYS);

      const adSubscription = {
        plan_id: plan?.id,
        plan_name: plan?.name,
        price: Number(plan?.price || 0),
        credits: addedCredits,
        duration: plan?.duration || `${validDays} Days`,
        validity_days: validDays,
        purchased_at: today,
        expires_at: addDaysToDateString(today, validDays),
        status: 'active',
      };

      const adPayment = {
        order_id: `ORD_ADS_${Date.now()}`,
        payment_id: razorpay_payment_id || `PAY_ADS_${Date.now()}`,
        amount: adSubscription.price,
        status: 'success',
        date: today,
        plan_id: adSubscription.plan_id,
        plan_name: adSubscription.plan_name,
        module: 'ads',
        signature: razorpay_signature || '',
      };

      const updatedUser = await UserStore.updateUser(user.email, {
        ad_credits: newCredits,
        ad_subscription: adSubscription,
        payment_history: [...normalizePaymentHistory(user.payment_history), adPayment],
      });

      if (!updatedUser) return { ok: false, message: 'Could not save the credits.' };
      try {
        const { sendInvoiceEmailCopy } = require('../utils/invoiceGenerator');
        sendInvoiceEmailCopy(adPayment).catch(() => { });
      } catch (_) { }
      return { ok: true, credits: newCredits };
    } catch (err) {
      console.error('[UserStore.verifyAdPayment] Error:', err);
      return { ok: false, message: 'Verification failed.' };
    }
  },

  createEcomOrder: async ({ planId }) => {
    try {
      const orderResult = await AuthAPI.createEcomSubscriptionOrder({ planId });
      if (!orderResult?.ok) return { ok: false, message: orderResult?.message };
      return { ok: true, razorpay: orderResult.razorpay };
    } catch { return { ok: false, message: 'Unable to create order.' }; }
  },

  // ✅ FIX: pehle verify hone ke baad bhi local user record me ecom subscription
  // save nahi hoti thi, isliye Sell page hamesha "not subscribed" hi dikhta tha.
  // Ab verify safal hone ke baad user.ecome_subscription / ecome_credits update
  // karte hain — bilkul verifyAdPayment jaisa.
  verifyEcomPayment: async ({ razorpay_order_id, razorpay_payment_id, razorpay_signature, plan }) => {
    try {
      // ✅ FIX: pehle server verify (commission yahin se banta hai), local user baad me.
      // Pehle local user na milne par verify API call hi nahi hoti thi.
      const verifyRes = await AuthAPI.verifySubscriptionPayment({
        razorpay_order_id, razorpay_payment_id, razorpay_signature,
      });
      if (!verifyRes?.ok) return { ok: false, message: verifyRes?.message || 'Payment verification failed.' };
      refreshAdsVisibility().catch(() => { });   // plan badla — hide_ads dobara check

      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: true, credits: Number(plan?.credits || 0) }; // server par verify ho chuka hai

      const today = new Date().toISOString().slice(0, 10);
      const currentState = getCreditExpiryState(user.ecome_credits, user.ecome_subscription);
      const addedCredits = Number(plan?.credits || 0);
      const newCredits = Number(currentState.credits || 0) + addedCredits;
      const validDays = Number(plan?.validity_days || CREDIT_VALIDITY_DAYS);

      const ecomSubscription = {
        plan_id: plan?.id,
        plan_name: plan?.label || plan?.plan_name,
        price: Number(plan?.price || 0),
        credits: addedCredits,
        duration: plan?.duration || `${validDays} Days`,
        validity_days: validDays,
        purchased_at: today,
        expires_at: addDaysToDateString(today, validDays),
        status: 'active',
      };

      const wasAlreadyEcomSubscribed = Boolean(user.ecome_subscription);
      const updatedUser = await UserStore.updateUser(user.email, {
        ecome_credits: newCredits,
        ecome_subscription: ecomSubscription,
      });

      if (!updatedUser) return { ok: false, message: 'Unable to save your subscription.' };
      try {
        const { sendInvoiceEmailCopy } = require('../utils/invoiceGenerator');
        sendInvoiceEmailCopy({
          payment_id: razorpay_payment_id,
          order_id: `ORD_ECOM_${Date.now()}`,
          amount: ecomSubscription.price,
          status: 'paid',
          date: today,
          plan_id: ecomSubscription.plan_id,
          plan_name: ecomSubscription.plan_name,
          module: 'ecom',
        }).catch(() => { });
      } catch (_) { }
      await recordQualifyingTransaction({
        buyerEmail: user.email,
        amount: Number(ecomSubscription.price || 0),
        packageType: 'ecommerce',
        transactionId: razorpay_payment_id || `TXN-${Date.now()}`,
        isRenewal: wasAlreadyEcomSubscribed,
      });
      return { ok: true, credits: newCredits, subscription: ecomSubscription };
    } catch (err) {
      console.error('[UserStore.verifyEcomPayment] Error:', err);
      return { ok: false, message: 'Verification failed.' };
    }
  },
  // buyAdCredits: async ({ plan_id, plan_name, price, credits, duration, validity_days }) => {
  //   try {
  //     const user = await UserStore.getCurrentUser();
  //     if (!user) return { ok: false, message: 'Please login again.' };

  //     const today = new Date().toISOString().slice(0, 10);
  //     const currentState = getCreditExpiryState(user.ad_credits, user.ad_subscription);
  //     const validDays = Number(validity_days || CREDIT_VALIDITY_DAYS);
  //     const newCredits = Number(currentState.credits ?? 0) + Number(credits);

  //     const adSubscription = {
  //       plan_id,
  //       plan_name,
  //       price: Number(price),
  //       credits: Number(credits),
  //       duration: duration || `${validDays} Days`,
  //       validity_days: validDays,
  //       purchased_at: today,
  //       expires_at: addDaysToDateString(today, validDays),
  //       status: 'active',
  //     };

  //     const updatedUser = await UserStore.updateUser(user.email, {
  //       ad_credits: newCredits,
  //       ad_subscription: adSubscription,
  //     });

  //          const wasAlreadyAdSubscribed = Boolean(user.ad_subscription);
  // if (!updatedUser) return { ok: false, message: 'Unable to activate ad plan.' };
  // await recordQualifyingTransaction({
  //   buyerEmail: user.email,
  //   amount: Number(price || 0),
  //   packageType: 'ads',
  //   transactionId: `TXN-AD-${Date.now()}`,
  //   isRenewal: wasAlreadyAdSubscribed,
  // });
  // return { ok: true, credits: newCredits, plan: adSubscription };
  //   } catch { return { ok: false, message: 'Unable to activate ad plan.' }; }
  // },

  // useAdCredit ko replace karo — ab yeh POST /ads-details call karega
  useAdCredit: async (reason = 'post', adData = {}) => {
    try {
      if (reason === 'post' && adData.id != null) return { ok: false, message: 'Use the edit action to update an existing advertisement.' };
      if (reason !== 'post' && !adData.id) return { ok: false, message: 'Ad not found.' };

      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };

      const creditState = getCreditExpiryState(user.ad_credits, user.ad_subscription);
      if (creditState.expired) {
        await UserStore.updateUser(user.email, { ad_credits: 0, ad_subscription: creditState.subscription });
        return { ok: false, code: 'CREDITS_EXPIRED', message: 'Your ad credits have expired. Please buy a new monthly plan.' };
      }
      const currentCredits = Number(creditState.credits ?? 0);
      if (currentCredits <= 0) return { ok: false, message: 'No credits left. Please buy a new plan.' };

      const today = new Date().toISOString().slice(0, 10);

      const redirectType = String(adData.redirection || adData.redirect || '').trim().toLowerCase();
      const redirectUrl = redirectType === 'whatsapp'
          ? `https://wa.me/91${String(adData.extraValues?.whatsapp_number || '').replace(/\D/g, '')}`
          : redirectType === 'website'
            ? String(adData.extraValues?.website_url || '').trim()
            : redirectType === 'shop'
              ? String(adData.extraValues?.shop_url || '').trim()
              : redirectType === 'lead_form'
                ? 'rti-news://lead-form'
                : `rti-news://profile/${encodeURIComponent(user.email || '')}`;

      if (reason === 'post') {
        const startDate = adData.startDate || new Date().toISOString().slice(0, 10);
        // ✅ FIX: end_date ab fixed 30 din nahi jaayega — jo ad-subscription plan
        // purchase kiya hai (uska "days"/validity_days, e.g. 20) usi ke hisaab se jayega
        const subscriptionDays = Number(creditState.subscription?.validity_days);
        const durationDays = subscriptionDays > 0
          ? subscriptionDays
          : (Number(adData.durationDays) > 0 ? Number(adData.durationDays) : 30);
        const [sy, sm, sd] = startDate.split('-').map(Number);
        const endDate = new Date(Date.UTC(sy, sm - 1, sd + durationDays)).toISOString().slice(0, 10);
        // ✅ FIX: ab real backend pe ad create hoga
        const apiRes = await AuthAPI.createAdsDetails({
          title: adData.title || '',
          description: adData.description || '',
          image: adData.image || adData.photo || '',
          images: adData.images || [],
          video: adData.video || '',
          url: redirectUrl || adData.url || '',
          adsSubId: adData.adsSubId || adData.ads_sub_id || 1,
          redirection: adData.redirection || adData.redirect || 'profile',
          redirectionUrl: redirectUrl,
          startDate,
          endDate,
          status: 1,
        });
        if (!apiRes.ok) {
          console.warn('[UserStore.useAdCredit] createAdsDetails failed:', JSON.stringify(apiRes));
          return { ok: false, message: apiRes.message || 'Unable to create ad on server.' };
        }

        const backendAd = apiRes.ad || {};
        const newAd = {
          ...adData,
          id: backendAd.id, // ✅ ab real backend id
          title: backendAd.title || adData.title,
          description: backendAd.description || adData.description,
          image: backendAd.image || adData.image || adData.photo || '',
          photo: backendAd.image || adData.image || adData.photo || '',
          // ✅ FIX: local blob:/file: uri session ke baad mar jaati hai — backend ka URL prefer karo
          video: backendAd.video || backendAd.video_url || (Number(backendAd.media_type) === 2 ? backendAd.media : '') || adData.video,
          media_type: Number(backendAd.media_type) || (adData.video ? 2 : 1),
          images: (Array.isArray(backendAd.images) && backendAd.images.length) ? backendAd.images : adData.images,
          url: backendAd.url || adData.url,
          created_at: backendAd.created_at || today,
          // ✅ FIX: start/end date ab local ad me save hoti hai taaki Android My Ads me dikhe
          start_date: backendAd.start_date || startDate,
          end_date: backendAd.end_date || endDate,
          status: 'active',
        };
        const updatedAds = [newAd, ...(Array.isArray(user.ads) ? user.ads : []).filter((a) => String(a?.id) !== String(newAd.id))];
        const updatedUser = await UserStore.updateUser(user.email, { ad_credits: currentCredits - 1, ads: updatedAds });
        UserStore._adsCache = null; // Home feed ka 20s ads cache saaf
        if (!updatedUser) return { ok: false, message: 'Unable to use credit.' };
        return { ok: true, credits: currentCredits - 1, ad: newAd };
      }

      // ── reason !== 'post' → yeh update path hai ──
      const apiRes = await AuthAPI.updateAdsDetails(adData.id, {
        title: adData.title || '',
        description: adData.description || '',
        image: adData.image || adData.photo || '',
        video: adData.video || '',
        ...(redirectType ? {
          redirection: ({ profile: 1, website: 2, shop: 3, lead_form: 4, whatsapp: 5 })[redirectType] || 1,
          redirection_url: redirectUrl,
        } : {}),
      });
      if (!apiRes.ok) return { ok: false, message: apiRes.message || 'Unable to update ad on server.' };

      // ✅ FIX: edit ke baad backend ki nayi image/video use karo (purani `image` + nayi `photo` dono
      // rehne se same ad ke 2 images/cards ban jaate the) aur id String se compare karo (1 vs '1').
      const backendAd = apiRes.ad || {};
      const existingAds = Array.isArray(user.ads) ? user.ads : [];
      const existingAd = existingAds.find((ad) => String(ad?.id) === String(adData.id));
      const mediaType = Number(backendAd.media_type) || (adData.video ? 2 : 1);
      const freshImage = mediaType === 1 ? backendAd.image || adData.image || adData.photo || '' : '';
      const updatedAd = {
        ...existingAd,
        ...adData,
        id: existingAd?.id ?? adData.id,
        image: freshImage,
        photo: freshImage,
        images: Array.isArray(backendAd.images) ? backendAd.images : (freshImage ? [freshImage] : []),
        video: mediaType === 2 ? backendAd.video || backendAd.video_url || backendAd.media || adData.video || '' : '',
        media_type: mediaType,
        start_date: backendAd.start_date ?? existingAd?.start_date,
        end_date: backendAd.end_date ?? existingAd?.end_date,
        created_at: backendAd.created_at ?? existingAd?.created_at,
        updated_at: backendAd.updated_at || today,
        status: existingAd?.status || 'active',
      };
      const merged = existingAd
        ? existingAds.map((ad) => String(ad?.id) === String(adData.id) ? updatedAd : ad)
        : [updatedAd, ...existingAds];
      const updatedAds = merged.filter((a, idx, arr) => arr.findIndex((x) => String(x?.id) === String(a.id)) === idx);
      const nextCredits = Math.max(0, currentCredits - 1);
      const updatedUser = await UserStore.updateUser(user.email, { ad_credits: nextCredits, ads: updatedAds });
      UserStore._adsCache = null;
      if (!updatedUser) return { ok: false, message: 'Unable to save changes.' };
      return { ok: true, credits: nextCredits, ad: updatedAd };
    } catch (e) {
      console.error('[UserStore.useAdCredit] failed:', e);
      return { ok: false, message: `Unable to use credit. (${e?.message || 'unknown error'})` };
    }
  },

  // deleteAd ko replace karo — ab DELETE /ads-details/{id} bhi call hoga
  deleteAd: async (adId) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const apiRes = await AuthAPI.deleteAdsDetails(adId);
      if (!apiRes.ok) return { ok: false, message: apiRes.message || 'Unable to delete ad on server.' };
      const updatedAds = (Array.isArray(user.ads) ? user.ads : []).filter(ad => String(ad.id) !== String(adId));
      const updatedUser = await UserStore.updateUser(user.email, { ads: updatedAds });
      UserStore._adsCache = null;
      if (!updatedUser) return { ok: false, message: 'Unable to delete ad.' };
      return { ok: true };
    } catch { return { ok: false, message: 'Unable to delete ad.' }; }
  },

  getEcomePlans: () => ([
    { plan_id: 'ecome-starter-monthly', plan_name: 'Starter E-Commerce', price: 499, credits: 10, duration: '30 Days', validity_days: 30 },
    { plan_id: 'ecome-growth-monthly', plan_name: 'Growth E-Commerce', price: 899, credits: 25, duration: '30 Days', validity_days: 30 },
    { plan_id: 'ecome-power-monthly', plan_name: 'Power E-Commerce', price: 1499, credits: 50, duration: '30 Days', validity_days: 30 },
  ]),
  getEcomChangeVersion: () => ecomChangeVersion,
  getEcomeMarketplaceSummary: async (options = {}) => {
    // Sync background mein chale, UI ko block na kare
    UserStore.syncCreditSubscriptionsFromBackend().catch(() => { });
    try {
      const includeListings = options.includeListings !== false;
      const includeEnquiries = Boolean(options.includeEnquiries);
      const currentUser = await UserStore.getCurrentUser();
      const ecomeState = getCreditExpiryState(currentUser?.ecome_credits, currentUser?.ecome_subscription);
      if (currentUser && ecomeState.expired && Number(currentUser.ecome_credits ?? 0) > 0) {
        await UserStore.updateUser(currentUser.email, {
          ecome_credits: 0,
          ecome_subscription: ecomeState.subscription,
        });
      }
      const users = await getUsersFromStorage();
      const sellersByProduct = new Map();
      const buyersByProduct = new Map();
      const addByProduct = (map, productId, id, value) => {
        const key = String(productId || '');
        if (!key) return;
        const bucket = map.get(key) || new Map();
        bucket.set(String(id || `${key}-${bucket.size}`), value);
        map.set(key, bucket);
      };

      users.forEach((user) => {
        (Array.isArray(user.farming_sell_offers) ? user.farming_sell_offers : []).forEach((offer) => {
          addByProduct(sellersByProduct, offer.product_id, offer.id, {
            id: offer.id,
            name: offer.seller_name || offer.offerer_name || user.name || 'Seller',
            email: offer.seller_email || offer.offerer_email || user.email || '',
            crop: offer.product_name,
            price: offer.offer_price || offer.price || offer.product_price,
            quantity: offer.offer_quantity || offer.quantity || offer.product_quantity,
            contact: offer.seller_mobile || offer.offerer_mobile || '',
            created_at: offer.createdAt,
          });
        });

        (Array.isArray(user.farming_purchases) ? user.farming_purchases : []).forEach((purchase) => {
          addByProduct(buyersByProduct, purchase.product_id, purchase.id, {
            id: purchase.id,
            name: purchase.buyer_name || user.name || 'Buyer',
            email: purchase.buyer_email || user.email || '',
            crop: purchase.product_name,
            price: purchase.requested_price || purchase.price || purchase.product_price,
            quantity: purchase.requested_quantity || purchase.product_quantity,
            contact: purchase.buyer_mobile || '',
            created_at: purchase.createdAt,
          });
        });

        (Array.isArray(user.ecome_enquiries) ? user.ecome_enquiries : []).forEach((enquiry) => {
          addByProduct(buyersByProduct, enquiry.product_id, enquiry.id, {
            id: enquiry.id,
            name: enquiry.buyer_name || user.name || 'Buyer',
            email: enquiry.buyer_email || user.email || '',
            crop: enquiry.product_name,
            price: enquiry.requested_price || enquiry.product_price,
            quantity: enquiry.requested_quantity || enquiry.product_quantity,
            contact: enquiry.buyer_mobile || '',
            created_at: enquiry.createdAt,
          });
        });
      });
      // ✅ FIX: plans ab real backend /ecom-subscriptions se aayenge, dummy local getEcomePlans() sirf fallback ke liye
      let plans = UserStore.getEcomePlans();
      try {
        // Buy list ko plans chahiye hi nahi — skip karo
        const plansRes = options.includeListings !== false && !options.needPlans
          ? { ok: false }
          : await AuthAPI.getEcomSubscriptions();
        if (plansRes.ok && Array.isArray(plansRes.plans) && plansRes.plans.length > 0) {
          plans = plansRes.plans.map((p) => ({
            plan_id: p.plan_id ?? p.id,
            plan_name: p.plan_name ?? p.name,
            price: Number(p.price ?? 0),
            credits: Number(p.credits ?? p.listing_credits ?? 0),
            duration: `${Number(p.days ?? p.validity_days ?? 30)} Days`,
            validity_days: Number(p.days ?? p.validity_days ?? 30),
          }));
        }
      } catch (e) {
        console.warn('[getEcomeMarketplaceSummary] getEcomSubscriptions failed, using local fallback:', e);
      }

      // ✅ Listings: backend /ecom-details + local user listings (user ka apna product local me turant dikhe)
      let listings = [];
      let listingsError = null;
      if (includeListings) {
        try {
          const detailsRes = await AuthAPI.getEcomDetails({ skipCache: options.forceRefresh });
          const backendList = (detailsRes.ok && Array.isArray(detailsRes.details)) ? detailsRes.details : [];
          // 🐞 FIX: GET /ecom-details fail hone par pehle kuch pata hi nahi chalta tha (sirf local listing dikhti thi).
          // Ab error screen tak pahunchta hai taaki "GET fail hui ya list sach me khali hai" saaf dikhe.
          if (!detailsRes.ok) listingsError = detailsRes.message || 'Product list load nahi ho payi.';

          const blockedRes = options?.skipBlockedUsers
            ? { ok: true, list: [] }
            : await UserStore.getBlockedUsers();
          const blockedEmailsForEcom = new Set((blockedRes?.list || []).map((u) => u.email).filter(Boolean));
          const blockedIdsForEcom = new Set((blockedRes?.list || []).map((u) => (u.id != null ? String(u.id) : '')).filter(Boolean));
          const isBlockedEcomOwner = (item) => {
            const ownerEmail = String(item?.owner_email || '').trim().toLowerCase();
            const ownerCreatedBy = String(item?.createdBy || '').trim().toLowerCase();
            if (ownerEmail && blockedEmailsForEcom.has(ownerEmail)) return true;
            if (ownerCreatedBy && (blockedEmailsForEcom.has(ownerCreatedBy) || blockedIdsForEcom.has(ownerCreatedBy))) return true;
            return false;
          };

          const myEmailLc = String(currentUser?.email || '').trim().toLowerCase();
          const myIdStr = String(currentUser?.id ?? currentUser?.user_id ?? '').trim().toLowerCase();
          const myLocalIds = currentUser ? new Set(await readMyEcomIds(currentUser.email)) : new Set();
          (Array.isArray(currentUser?.ecome_listings) ? currentUser.ecome_listings : []).forEach((it) => {
            if (it?.id != null) myLocalIds.add(String(it.id));
          });

          const isOwnedByMe = (item) => {
            if (item?.is_mine === true) return true;
            if (myLocalIds.has(String(item.id))) return true;
            return [item.owner_email, item.createdBy, item.user_id, item.owner_id]
              .map((v) => String(v ?? '').trim().toLowerCase())
              .filter(Boolean)
              .some((o) => (myEmailLc && o === myEmailLc) || (myIdStr && o === myIdStr));
          };

          const removedIds = new Set(backendList.filter(isRemovedEcomDetail).map((item) => String(item.id)));
          const baseDetails = [...backendList];
          // Mere add kiye product jo list me nahi aaye (pagination / backend filter) — id se alag laao
          if (currentUser && myLocalIds.size) {
            const present = new Set(baseDetails.map((r) => String(r?.id)));
            const missing = Array.from(myLocalIds).filter((id) => !present.has(id)).slice(0, 20);
            if (missing.length) {
              const fetched = await Promise.all(missing.map((id) => AuthAPI.getEcomDetailsById(id).catch(() => null)));
              fetched.forEach((r, i) => {
                if (r?.status === 404 || isRemovedEcomDetail(r?.detail)) removedIds.add(missing[i]);
                else if (r?.ok && r.detail?.id != null) baseDetails.push(r.detail);
              });
            }
          }

          // 1. Normalize backend listings
          const normalizedBackend = baseDetails
            .filter((raw) => !removedIds.has(String(raw.id)))
            .map(normalizeEcomDetail)
            .map(applyRecentEcomUpdate)
            .map((item) => ({ ...item, is_mine: isOwnedByMe(item) }))
            .filter((item) => !item.is_deleted)
            .filter((item) => item.is_mine || ![0, 2].includes(Number(item.status)))
            .filter((item) => !isBlockedEcomOwner(item));

          // 2. Local user listings (guarantees local additions always appear immediately!)
          const localListings = (Array.isArray(currentUser?.ecome_listings) ? currentUser.ecome_listings : [])
            .filter((it) => it && !it.is_deleted && !removedIds.has(String(it.id)))
            .map(normalizeEcomDetail)
            .map((it) => ({
              ...it,
              is_mine: true,
              in_stock: it.in_stock !== false,
            }));

          // 3. Merge: prepend local products that are not yet in normalizedBackend
          const backendIdSet = new Set(normalizedBackend.map((b) => String(b.id)));
          const finalMerged = [];

          localListings.forEach((localIt) => {
            const locId = String(localIt.id);
            const backendMatch = normalizedBackend.find((b) => String(b.id) === locId);
            if (backendMatch) {
              backendMatch.is_mine = true;
              if (localIt.mediaItems?.length && (!backendMatch.mediaItems || !backendMatch.mediaItems.length)) {
                backendMatch.mediaItems = localIt.mediaItems;
                backendMatch.images = localIt.images;
                backendMatch.image = localIt.image;
              }
            } else {
              backendIdSet.add(locId);
              finalMerged.push(localIt);
            }
          });

          normalizedBackend.forEach((bIt) => {
            finalMerged.push(bIt);
          });

          // 🐞 FIX: abhi edit kiya hua product backend list me (stale/filter) na aaye to bhi gayab na ho — apni updated copy dikhao
          const presentIds = new Set(finalMerged.map((x) => String(x.id)));
          recentEcomListings.forEach((entry, rid) => {
            if (Date.now() - entry.at > RECENT_ECOM_UPDATE_TTL_MS) { recentEcomListings.delete(rid); return; }
            if (!removedIds.has(rid) && !presentIds.has(rid) && entry.listing && !entry.listing.is_deleted) {
              finalMerged.push({ ...normalizeEcomDetail(entry.listing), ...entry.listing, is_mine: true });
            }
          });

          listings = finalMerged
            .map((item) => ({
              ...item,
              sellers: Array.from(sellersByProduct.get(String(item.id))?.values?.() || []),
              buyers: Array.from(buyersByProduct.get(String(item.id))?.values?.() || []),
            }))
            .sort((a, b) => {
              const timeA = new Date(a.createdAt || 0).getTime() || 0;
              const timeB = new Date(b.createdAt || 0).getTime() || 0;
              return timeB - timeA;
            });
        } catch (e) {
          console.warn('[getEcomeMarketplaceSummary] getEcomDetails failed:', e);
          if (currentUser?.ecome_listings?.length) {
            listings = currentUser.ecome_listings
              .filter((it) => it && !it.is_deleted)
              .map(normalizeEcomDetail)
              .map((it) => ({ ...it, is_mine: true }));
          }
        }
      }

      // ✅ FIX: enquiries ab backend /ecom-enquiries se aayengi (seller dashboard ke liye)
      let enquiries = [];
      if (includeEnquiries && currentUser) {
        try {
          const enqRes = await AuthAPI.getEcomEnquiries();
          if (enqRes.ok) {
            enquiries = Array.isArray(enqRes.enquiries)
              ? enqRes.enquiries
              : (Array.isArray(enqRes.enquiries?.data) ? enqRes.enquiries.data : []);
          }
        } catch (e) {
          console.warn('[getEcomeMarketplaceSummary] getEcomEnquiries failed:', e);
        }
      }

      return {
        currentUser,
        credits: ecomeState.credits,
        subscription: ecomeState.subscription,
        expired: ecomeState.expired,
        expires_at: ecomeState.expires_at,
        listings,
        listingsError,
        enquiries,
        plans,
        priceFeedback: Array.isArray(currentUser?.farming_price_feedback) ? currentUser.farming_price_feedback : [],
      };
    } catch (e) {
      // 🐞 FIX: pehle yahan error chup-chaap nigal liya jaata tha aur har screen par list khali dikhti thi — ab kam se kam log hoga
      console.warn('[getEcomeMarketplaceSummary] failed:', e?.message || e);
      return { currentUser: null, credits: 0, subscription: null, listings: [], enquiries: [], plans: UserStore.getEcomePlans(), priceFeedback: [] };
    }
  },
  saveFarmingPriceFeedback: async (feedbackData = {}) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };

      const productId = String(feedbackData.productId || feedbackData.product_id || '').trim();
      const contactKey = String(feedbackData.contactKey || feedbackData.contact_key || '').trim();
      const response = String(feedbackData.response || '').trim().toLowerCase();
      if (!productId || !contactKey) return { ok: false, message: 'Feedback target missing.' };
      if (!['like', 'dislike'].includes(response)) return { ok: false, message: 'Invalid feedback.' };

      const now = new Date().toISOString();
      const existing = Array.isArray(user.farming_price_feedback) ? user.farming_price_feedback : [];
      const duplicate = existing.some((item) => (
        String(item.product_id || '') === productId
        && String(item.contact_key || '') === contactKey
      ));
      if (duplicate) return { ok: true, alreadySaved: true };

      const feedback = {
        id: `farm-price-feedback-${Date.now()}`,
        product_id: productId,
        contact_key: contactKey,
        contact_type: String(feedbackData.contactType || feedbackData.contact_type || '').trim(),
        contact_name: String(feedbackData.contactName || feedbackData.contact_name || '').trim(),
        contact_email: String(feedbackData.contactEmail || feedbackData.contact_email || '').trim().toLowerCase(),
        price: String(feedbackData.price || '').trim(),
        quantity: String(feedbackData.quantity || '').trim(),
        response,
        user_email: String(user.email || '').trim().toLowerCase(),
        user_name: user.name || '',
        createdAt: now,
      };

      const updatedUser = await UserStore.updateUser(user.email, {
        farming_price_feedback: [feedback, ...existing],
      });
      if (!updatedUser) return { ok: false, message: 'Unable to save feedback.' };
      return { ok: true, feedback };
    } catch {
      return { ok: false, message: 'Unable to save feedback.' };
    }
  },

  buyEcomeCredits: async ({ plan_id, plan_name, price, credits, duration, validity_days }) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const today = new Date().toISOString().slice(0, 10);
      const currentState = getCreditExpiryState(user.ecome_credits, user.ecome_subscription);
      const validDays = Number(validity_days || CREDIT_VALIDITY_DAYS);
      const nextCredits = Number(currentState.credits ?? 0) + Number(credits || 0);
      const plan = {
        plan_id,
        plan_name,
        price: Number(price || 0),
        credits: Number(credits || 0),
        duration: duration || `${validDays} Days`,
        validity_days: validDays,
        purchased_at: today,
        expires_at: addDaysToDateString(today, validDays),
        status: 'active',
      };
      const ecomPayment = {
        order_id: `ORD_ECOM_${Date.now()}`,
        payment_id: `PAY_ECOM_${Date.now()}`,
        amount: plan.price,
        status: 'success',
        date: today,
        plan_id: plan.plan_id,
        plan_name: plan.plan_name,
        module: 'ecom',
        signature: '',
      };
      const updatedUser = await UserStore.updateUser(user.email, {
        ecome_credits: nextCredits,
        ecome_subscription: plan,
        payment_history: [...normalizePaymentHistory(user.payment_history), ecomPayment],
      });
      if (!updatedUser) return { ok: false, message: 'Unable to activate E-Commerce credits.' };
      return { ok: true, credits: nextCredits, plan };
    } catch {
      return { ok: false, message: 'Unable to activate E-Commerce credits.' };
    }
  },

  createEcomeListing: async (listingData = {}) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const creditState = getCreditExpiryState(user.ecome_credits, user.ecome_subscription);
      if (creditState.expired) {
        await UserStore.updateUser(user.email, {
          ecome_credits: 0,
          ecome_subscription: creditState.subscription,
        });
        return { ok: false, code: 'CREDITS_EXPIRED', message: 'Your E-Commerce credits have expired. Please buy a new monthly plan.' };
      }

      const currentCredits = Number(creditState.credits ?? 0);
      if (currentCredits <= 0) return { ok: false, code: 'NO_CREDITS', message: 'No E-Commerce credits left. Please buy an E-Commerce credit plan.' };

      // ✅ FIX: ab real backend /ecom-details pe listing create hoti hai
      const images = (Array.isArray(listingData.mediaItems) ? listingData.mediaItems : [])
        .filter((item) => item && item.uri)
        .slice(0, 5)
        .map((item) => ({
          uri: item.uri,
          previewUri: item.previewUri || '',
          type: item.mimeType || 'image/jpeg',
          name: item.name || 'image.jpg',
        }));

      const apiRes = await AuthAPI.createEcomDetails({
        ecomSubId: Number(listingData.ecomSubId) || 1,
        category: listingData.sector || listingData.category || '',
        productName: listingData.title || '',
        inStock: listingData.inStock !== false,
        price: listingData.price || '',
        description: listingData.description || '',
        city: listingData.city || '',
        contact: listingData.contact || '',
        startDate: listingData.startDate || '',
        endDate: listingData.endDate || '',
        images,
      });

      if (!apiRes.ok) return {
        ok: false,
        isAuth: Boolean(apiRes.isAuth),
        message: apiRes.message || 'Unable to save your listing.',
      };

      const backendDetail = (apiRes.detail && typeof apiRes.detail === 'object') ? apiRes.detail : {};
      const resolvedId = backendDetail.id != null ? String(backendDetail.id) : (listingData.id || `ecom_${Date.now()}`);

      const newListing = {
        ...listingData,
        ...normalizeEcomDetail(backendDetail),
        id: resolvedId,
        title: backendDetail.product_name || backendDetail.title || listingData.title || 'E-Commerce Product',
        sector: backendDetail.category || listingData.sector || listingData.category || '',
        category: backendDetail.category || listingData.sector || listingData.category || '',
        price: String(backendDetail.price ?? listingData.price ?? ''),
        description: backendDetail.description || listingData.description || '',
        city: backendDetail.city || listingData.city || '',
        contact: backendDetail.conatct || backendDetail.contact || listingData.contact || '',
        in_stock: listingData.inStock !== false && backendDetail.in_stock !== false,
        status: 1,
        is_mine: true,
        owner_email: user.email,
        createdBy: user.email,
        owner_name: user.name || 'Seller',
        owner_profile_image: user.profile_image || '',
        user_id: String(backendDetail.user_id ?? user.id ?? user.user_id ?? ''),
        // 🐞 FIX: backend images kabhi objects ({id, url}) aati hain — raw array seedha rakhne se mediaItems[].uri object ban jaata tha.
        // normalizeEcomDetail(backendDetail) ki clean (full URL) images use karo, na mile to local picked images.
        images: (normalizeEcomDetail(backendDetail).images.length)
          ? normalizeEcomDetail(backendDetail).images
          : (listingData.mediaItems || []).map((m) => m?.uri).filter(Boolean),
        mediaItems: (normalizeEcomDetail(backendDetail).images.length)
          ? normalizeEcomDetail(backendDetail).images.map((uri) => ({ uri, type: 'image' }))
          : (listingData.mediaItems || []),
        image: normalizeEcomDetail(backendDetail).image || (listingData.mediaItems?.[0]?.uri || ''),
        createdAt: backendDetail.created_at || new Date().toISOString(),
      };

      // 1) Save to local user's ecome_listings (guarantees local app immediately has the item)
      const existingListings = Array.isArray(user.ecome_listings) ? user.ecome_listings : [];
      const updatedListings = [
        newListing,
        ...existingListings.filter((it) => String(it?.id) !== String(newListing.id)),
      ];

      // 2) Save ID into my_ecom_ids
      const ids = await readMyEcomIds(user.email);
      await writeMyEcomIds(user.email, [...ids, String(newListing.id)]);

      bumpEcomVersion();

      // 3) Update user record in storage
      try {
        await UserStore.updateUser(user.email, {
          ecome_credits: currentCredits - 1,
          ecome_listings: updatedListings,
        });
      } catch (e) {
        console.warn('[createEcomeListing] credit/listing update failed:', e);
      }
      return { ok: true, credits: currentCredits - 1, listing: newListing };
    } catch (err) {
      console.error('[createEcomeListing] failed:', err);
      return { ok: false, message: `Unable to save your listing. ${err?.message || ''}`.trim() };
    }
  },

  // ✅ NEW: single product view (backend /ecom-details/{id})
  getEcomeListingById: async (id) => {
    try {
      const apiRes = await AuthAPI.getEcomDetailsById(id);
      if (!apiRes.ok) return { ok: false, message: apiRes.message || 'Product not found.' };
      return { ok: true, listing: normalizeEcomDetail(apiRes.detail || {}) };
    } catch {
      return { ok: false, message: 'Unable to fetch product.' };
    }
  },

  // ✅ NEW: product update
  updateEcomeListing: async (id, fields = {}) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };

      // ✅ Har product update par 1 credit minus (add karne par bhi 1 minus hota hai)
      const creditState = getCreditExpiryState(user.ecome_credits, user.ecome_subscription);
      if (creditState.expired) {
        await UserStore.updateUser(user.email, {
          ecome_credits: 0,
          ecome_subscription: creditState.subscription,
        });
        return { ok: false, code: 'CREDITS_EXPIRED', message: 'Your E-Commerce credits have expired. Please buy a new monthly plan.' };
      }
      const currentCredits = Number(creditState.credits ?? 0);
      if (currentCredits <= 0) return { ok: false, code: 'NO_CREDITS', message: 'No E-Commerce credits left. Please buy an E-Commerce credit plan.' };

      const isFalsyStock = (v) => [false, 0, '0', 'false'].includes(v);
      const sectorValue = fields.sector || fields.category;

      // 🐞 FIX: update me images bheji hi nahi jaati thi — ab sirf NAYE (device/blob) images upload hote hain, purane http images backend pe pehle se hain
      const newImages = (Array.isArray(fields.images) ? fields.images : [])
        .filter((item) => item && item.uri && !/^https?:\/\//i.test(String(item.uri)))
        .slice(0, 5)
        .map((item) => ({
          uri: item.uri,
          previewUri: item.previewUri || '',
          type: item.mimeType || 'image/jpeg',
          name: item.name || 'image.jpg',
        }));

      const apiRes = await AuthAPI.updateEcomDetails(id, {
        ecom_sub_id: fields.ecomSubId,
        category: sectorValue,
        product_name: fields.title,
        // 0 = Out of Stock, 1 = In Stock
        in_stock: fields.inStock === undefined ? undefined : (isFalsyStock(fields.inStock) ? 0 : 1),
        price: fields.price,
        description: fields.description,
        city: fields.city,
        // create jaisa hi: backend field "conatct" (typo) aur "contact" dono bhejo
        conatct: fields.contact,
        contact: fields.contact,
        start_date: fields.startDate,
        end_date: fields.endDate,
        status: fields.status !== undefined ? fields.status : 1,
        // create me product live (admin approval ke bina) hota hai — edit ke baad bhi live rahe, pending/hidden na ho
        is_approved: (fields.status === undefined || Number(fields.status) === 1) ? 1 : undefined,
        images: newImages,
      });
      if (!apiRes.ok) return { ok: false, isAuth: Boolean(apiRes.isAuth), message: apiRes.message || 'Unable to update listing.' };
      bumpEcomVersion();

      // Backend response me asli product object (id ke saath) ho tabhi use karo
      const rawDetail = (() => {
        const d = apiRes.detail;
        if (!d || typeof d !== 'object') return null;
        const inner = d.ecom_detail || d.ecom_details || d.detail || d.data || d;
        return (inner && typeof inner === 'object' && !Array.isArray(inner) && inner.id != null) ? inner : null;
      })();
      const backendNorm = rawDetail ? normalizeEcomDetail(rawDetail) : null;

      // Jo fields user ne abhi submit kiye wahi "edited" hain — inhe sab jagah (local + list overlay) laagu karenge
      const edited = {};
      if (fields.title) edited.title = fields.title;
      if (sectorValue) { edited.sector = sectorValue; edited.category = sectorValue; }
      if (fields.ecomSubId) edited.ecom_sub_id = fields.ecomSubId;
      if (fields.price !== undefined) edited.price = String(fields.price);
      if (fields.description !== undefined) edited.description = fields.description;
      if (fields.city !== undefined) edited.city = fields.city;
      if (fields.contact !== undefined) edited.contact = fields.contact;
      if (fields.inStock !== undefined) edited.in_stock = !isFalsyStock(fields.inStock);
      rememberEcomUpdate(id, edited);

      // Local user.ecome_listings bhi update karo (purana record + naya edit, kuch gayab nahi hoga)
      const existingListings = Array.isArray(user.ecome_listings) ? user.ecome_listings : [];
      const existing = existingListings.find((it) => String(it?.id) === String(id)) || null;
      const baseFromForm = (fields.baseListing && fields.baseListing.id != null) ? fields.baseListing : null;
      const base = existing || backendNorm || baseFromForm || null;
      let merged = null;
      if (base) {
        merged = {
          ...base,
          ...edited,
          id: base.id ?? id,
          status: fields.status !== undefined ? fields.status : 1,
          is_mine: true,
          owner_email: base.owner_email || user.email,
          createdBy: base.createdBy || user.email,
          updatedAt: backendNorm?.updatedAt || new Date().toISOString(),
        };
        if (backendNorm?.images?.length) {
          merged.images = backendNorm.images;
          merged.mediaItems = backendNorm.mediaItems;
          merged.image = backendNorm.image;
        }
      }
      if (merged) rememberEcomListing(id, merged);
      const updatedListings = !merged
        ? existingListings
        : (existing
          ? existingListings.map((it) => (String(it?.id) === String(id) ? merged : it))
          : [merged, ...existingListings]);

      try {
        const ids = await readMyEcomIds(user.email);
        await writeMyEcomIds(user.email, [...ids, String(id)]);
      } catch { /* best-effort */ }

      // Listing backend pe update ho chuki hai — credit update fail ho to bhi success maano
      try {
        await UserStore.updateUser(user.email, {
          ecome_credits: currentCredits,
          ecome_listings: updatedListings,
        });
      } catch (e) {
        console.warn('[updateEcomeListing] credit update failed:', e);
      }
      return { ok: true, credits: currentCredits, listing: merged || backendNorm };
    } catch (e) {
      console.warn('[updateEcomeListing] failed:', e?.message || e);
      return { ok: false, message: 'Unable to update listing.' };
    }
  },

  // ✅ NEW: product status change (active/inactive)
  updateEcomeListingStatus: async (id, statusValue) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const apiRes = await AuthAPI.updateEcomDetailsStatus(id, statusValue);
      if (!apiRes.ok) return { ok: false, message: apiRes.message || 'Unable to update status.' };
      rememberEcomUpdate(id, { status: Number(statusValue) });
      bumpEcomVersion();
      return { ok: true, listing: normalizeEcomDetail(apiRes.detail || {}) };
    } catch {
      return { ok: false, message: 'Unable to update status.' };
    }
  },

  // ✅ NEW: In Stock / Out of Stock toggle (seller)
  updateEcomeListingStock: async (id, inStock) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const apiRes = await AuthAPI.updateEcomDetailsStock(id, inStock);
      if (!apiRes.ok) return { ok: false, isAuth: Boolean(apiRes.isAuth), message: apiRes.message || 'Unable to update stock.' };
      bumpEcomVersion();
      rememberEcomUpdate(id, { in_stock: Boolean(inStock) });
      const existingListings = Array.isArray(user.ecome_listings) ? user.ecome_listings : [];
      const updatedListings = existingListings.map((it) => {
        if (String(it?.id) !== String(id)) return it;
        return { ...it, in_stock: Boolean(inStock) };
      });
      await UserStore.updateUser(user.email, { ecome_listings: updatedListings });
      return { ok: true, listing: normalizeEcomDetail(apiRes.detail || {}) };
    } catch {
      return { ok: false, message: 'Unable to update stock.' };
    }
  },

  // ✅ NEW: product delete
  deleteEcomeListing: async (id) => {
    try {
      const user = await UserStore.getCurrentUser();
      if (!user) return { ok: false, message: 'Please login again.' };
      const apiRes = await AuthAPI.deleteEcomDetails(id);
      if (!apiRes.ok) return { ok: false, message: apiRes.message || 'Unable to delete listing.' };
      const detailRes = await AuthAPI.getEcomDetailsById(id, { skipCache: true });
      if (detailRes.status !== 404 && !isRemovedEcomDetail(detailRes.detail)) {
        return { ok: false, message: 'The server has not confirmed deletion. Refresh the listing and check again.' };
      }
      recentEcomUpdates.delete(String(id));
      recentEcomListings.delete(String(id));
      const ids = await readMyEcomIds(user.email);
      await writeMyEcomIds(user.email, ids.filter((x) => x !== String(id)));
      const existingListings = Array.isArray(user.ecome_listings) ? user.ecome_listings : [];
      const updatedListings = existingListings.filter((it) => String(it?.id) !== String(id));
      await UserStore.updateUser(user.email, { ecome_listings: updatedListings });
      bumpEcomVersion();
      return { ok: true };
    } catch {
      return { ok: false, message: 'Unable to delete listing.' };
    }
  },

  createEcomeEnquiry: async (productId, enquiryData = {}) => {
    try {
      const currentUser = await UserStore.getCurrentUser();
      if (!currentUser) return { ok: false, message: 'Please login again.' };

      const rawQty = enquiryData.quantity ?? enquiryData.qty ?? '';
      const fullName = [enquiryData.firstName, enquiryData.lastName].filter(Boolean).join(' ') || currentUser.name || '';
      const phoneVal = enquiryData.contact || enquiryData.phone || currentUser.mobile || '';
      const emailVal = enquiryData.email || currentUser.email || '';
      let finalMessage = (enquiryData.message || '').trim();
      if (rawQty && !/(?:qty|quantity)/i.test(finalMessage)) {
        finalMessage = finalMessage ? `${finalMessage} (Qty: ${rawQty})` : `Qty: ${rawQty}`;
      }

      const res = await AuthAPI.createEcomEnquiry({
        ecom_id: productId,
        type: 'ecom',
        message: finalMessage,
        quantity: rawQty,
        qty: rawQty,
        product_qty: rawQty,
        enquiry_qty: rawQty,
        order_qty: rawQty,
        name: fullName,
        first_name: enquiryData.firstName || '',
        last_name: enquiryData.lastName || '',
        email: emailVal,
        phone: phoneVal,
        contact: phoneVal,
      });

      if (!res.ok) return { ok: false, message: res.message || 'Unable to send enquiry.' };
      const enquiry = {
        ...(res.enquiry || {}),
        qty: res.enquiry?.qty ?? res.enquiry?.quantity ?? rawQty,
        quantity: res.enquiry?.quantity ?? res.enquiry?.qty ?? rawQty,
        order_qty: res.enquiry?.order_qty ?? rawQty,
        message: res.enquiry?.message || finalMessage,
      };
      return { ok: true, enquiry, data: enquiry, qty: rawQty, quantity: rawQty, message: res.message || 'Enquiry sent successfully.' };
    } catch {
      return { ok: false, message: 'Unable to send enquiry.' };
    }
  },

  createFarmingPurchase: async (productId, purchaseData = {}) => {
    try {
      const currentUser = await UserStore.getCurrentUser();
      if (!currentUser) return { ok: false, message: 'Please login again.' };

      const users = await getUsersFromStorage();
      let product = null;
      let sellerEmail = '';
      users.some((user) => {
        const match = (Array.isArray(user.farming_listings) ? user.farming_listings : [])
          .find((item) => String(item.id) === String(productId));
        if (match) {
          product = match;
          sellerEmail = String(user.email || '').trim().toLowerCase();
          return true;
        }
        return false;
      });

      if (!product || !sellerEmail) return { ok: false, message: 'Product not found.' };

      const now = new Date().toISOString();
      const buyerEmail = String(currentUser.email || '').trim().toLowerCase();
      const purchase = {
        id: `farm-buy-${Date.now()}`,
        product_id: product.id,
        product_name: product.title,
        product_sector: product.sector,
        product_quantity: product.quantity,
        product_price: product.price,
        product_city: product.city,
        product_contact: product.contact,
        buyer_email: buyerEmail,
        buyer_name: currentUser.name || buyerEmail || 'Buyer',
        buyer_mobile: purchaseData.callAllow === false
          ? ''
          : String(purchaseData.contact || currentUser.mobile || currentUser.mobile_number || currentUser.contact_number || '').trim(),
        seller_email: sellerEmail,
        seller_name: product.author_name || 'Seller',
        requested_quantity: String(purchaseData.quantity || product.quantity || '').trim(),
        requested_price: String(purchaseData.price || product.price || '').trim(),
        message: String(purchaseData.message || '').trim(),
        status: 'requested',
        createdAt: now,
      };

      const recipients = new Set([buyerEmail, sellerEmail, String(product.reporter_email || '').trim().toLowerCase()]);
      users.forEach((user) => {
        if (String(user.role || '').trim().toLowerCase() === 'admin') {
          recipients.add(String(user.email || '').trim().toLowerCase());
        }
      });
      recipients.delete('');

      const notification = {
        id: `notif-farm-buy-${Date.now()}`,
        title: 'New Farming Product Buy Request',
        message: `${purchase.buyer_name} wants to buy ${purchase.product_name} (${purchase.product_id}). Quantity: ${purchase.requested_quantity || purchase.product_quantity || 'N/A'}.`,
        date: now.slice(0, 10),
        status: 'Unread',
        product_id: purchase.product_id,
        purchase_id: purchase.id,
      };

      const updatedUsers = users.map((user) => {
        const email = String(user.email || '').trim().toLowerCase();
        if (!recipients.has(email)) return user;
        return normalizeUser({
          ...user,
          farming_purchases: [purchase, ...(Array.isArray(user.farming_purchases) ? user.farming_purchases : [])],
          notifications: [notification, ...normalizeNotifications(user.notifications)],
        });
      });

      await AsyncStorage.setItem(USERS_KEY, JSON.stringify(updatedUsers));
      return { ok: true, purchase };
    } catch {
      return { ok: false, message: 'Unable to send buy request.' };
    }
  },

  createFarmingSellOffer: async (productId, offerData = {}) => {
    try {
      const currentUser = await UserStore.getCurrentUser();
      if (!currentUser) return { ok: false, message: 'Please login again.' };

      const users = await getUsersFromStorage();
      let product = null;
      let ownerEmail = '';
      users.some((user) => {
        const match = (Array.isArray(user.farming_listings) ? user.farming_listings : [])
          .find((item) => String(item.id) === String(productId));
        if (match) {
          product = match;
          ownerEmail = String(user.email || '').trim().toLowerCase();
          return true;
        }
        return false;
      });

      if (!product || !ownerEmail) return { ok: false, message: 'Product not found.' };

      const now = new Date().toISOString();
      const sellerEmail = String(currentUser.email || '').trim().toLowerCase();
      const offer = {
        id: `farm-sell-${Date.now()}`,
        product_id: product.id,
        product_name: product.title,
        product_sector: product.sector,
        product_quantity: product.quantity,
        product_price: product.price,
        product_city: product.city,
        product_contact: product.contact,
        seller_email: sellerEmail,
        seller_name: currentUser.name || sellerEmail || 'Seller',
        seller_mobile: offerData.callAllow === false
          ? ''
          : String(offerData.contact || currentUser.mobile || currentUser.mobile_number || currentUser.contact_number || '').trim(),
        owner_email: ownerEmail,
        owner_name: product.author_name || 'Seller',
        offer_quantity: String(offerData.quantity || product.quantity || '').trim(),
        offer_price: String(offerData.price || product.price || '').trim(),
        message: String(offerData.message || '').trim(),
        status: 'offered',
        createdAt: now,
      };

      const recipients = new Set([sellerEmail, ownerEmail, String(product.reporter_email || '').trim().toLowerCase()]);
      users.forEach((user) => {
        if (String(user.role || '').trim().toLowerCase() === 'admin') {
          recipients.add(String(user.email || '').trim().toLowerCase());
        }
      });
      recipients.delete('');

      const notification = {
        id: `notif-farm-sell-${Date.now()}`,
        title: 'New Farming Product Sell Offer',
        message: `${offer.seller_name} wants to sell ${offer.product_name} (${offer.product_id}). Quantity: ${offer.offer_quantity || offer.product_quantity || 'N/A'}.`,
        date: now.slice(0, 10),
        status: 'Unread',
        product_id: offer.product_id,
        offer_id: offer.id,
      };

      const updatedUsers = users.map((user) => {
        const email = String(user.email || '').trim().toLowerCase();
        if (!recipients.has(email)) return user;
        return normalizeUser({
          ...user,
          farming_sell_offers: [offer, ...(Array.isArray(user.farming_sell_offers) ? user.farming_sell_offers : [])],
          notifications: [notification, ...normalizeNotifications(user.notifications)],
        });
      });

      await AsyncStorage.setItem(USERS_KEY, JSON.stringify(updatedUsers));
      return { ok: true, offer };
    } catch {
      return { ok: false, message: 'Unable to send sell offer.' };
    }
  },
};

export { buildCertificateSvg as buildCertificateSvgForPreview };
