import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
 ActivityIndicator, Animated, Image, Modal, Platform, RefreshControl, ScrollView, StyleSheet,
   TouchableOpacity, View, useWindowDimensions,
} from 'react-native';
import { Text, TextInput } from '../components/LocalizedText';
import { useFocusEffect } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import AppNavbar from '../components/AppNavbar';
import AppFooter from '../components/AppFooter';
import WebLayout from '../components/WebLayout';
import { UserStore } from '../store/UserStore';
import { AuthAPI } from '../auth/ClientAPI/AuthApi';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import AdLeadFormModal from '../components/AdLeadFormModal';
import HomePromoPopup from '../components/HomePromoPopup';
import SubscriptionPromoPopup from '../components/SubscriptionPromoPopup';
import { getSiteCopy } from '../constants/siteCopy';
// import { IS_WEB, DEMO_STORIES, FEATURED_STATE_OPTIONS } from '../constants/homeData';
import { IS_WEB, FEATURED_STATE_OPTIONS } from '../constants/homeData';
import {
  normalizeStoryItem, dedupeStories, storyMatchesMenu,
  buildHomeStateFromParams, buildPanelContent, buildStateDistrictList, scoreStorySearch,
} from '../utils/storyHelpers';
import useRotatingRandomAds, { AD_ROTATE_MS } from '../utils/useRotatingAds';
import { getResponsiveWindowWidth, isMobileWebDevice } from '../utils/webDevice';
import { openExternalUrl, buildWhatsappUrl, openPhoneCall } from '../utils/adRedirect';
import { emitFeedScroll } from '../utils/feedScrollBus';
import useLiveRefresh from '../utils/useLiveRefresh';
import NewsFeedCard from '../components/NewsFeedCard';
import NewsMenuSidebar from '../components/NewsMenuSidebar';
import LeftEcomSidebar from '../components/LeftEcomSidebar';
import StateDirectorySection from '../components/StateDirectorySection';
import RightUtilityPanel from '../components/RightUtilityPanel';
import MarqueeMenuBar from '../components/MarqueeMenuBar';
import AutoFitAdImage from '../components/AutoFitAdImage';
import AdOverlayCta from '../components/AdOverlayCta';
import AdvertiserFollowButton from '../components/AdvertiserFollowButton';
import MediaGallery from '../components/MediaGallery';
import * as MediaDownloadButtonModule from '../components/MediaDownloadButton';
const MediaDownloadButton = MediaDownloadButtonModule.MediaDownloadButton || MediaDownloadButtonModule.default;
import { groupAdStories } from '../utils/adGrouping';
import { useAdsHidden, isAdsVisibilityLoaded, refreshAdsVisibility } from '../utils/adsVisibility';
const PINK = '#FF2D78';
const PINK_LIGHT = '#fff5f9';
const PINK_BORDER = '#ffe0ed';
const PINK_MUTED = '#fdf2f7';

function storyMatchesLanguage(story, selectedLanguage) {
  const activeLanguage = String(selectedLanguage || '').trim().toLowerCase();
  if (!activeLanguage) return true;
  const storyLanguage = String(story?.language || story?.lang || story?.news_language || '').trim().toLowerCase();
  if (!storyLanguage) return true;
  return storyLanguage === activeLanguage;
}

export function homeStoryFromAd(ad = {}) {
  const photo = String(
    ad.photo || ad.image || ad.image_url || ad.images?.[0] || ad.photos?.[0] || ''
  ).trim();
  return {
    ...ad,
    id: String(ad.feed_id || (ad.id ? (String(ad.id).startsWith('ad-feed-') ? String(ad.id) : `ad-feed-${ad.id}`) : (ad.ad_id ? `ad-feed-${ad.ad_id}` : 'ad-item'))),
    isAd: true,
    title: ad.title || 'Sponsored Advertisement',
    subtitle: 'Sponsored',
    excerpt: ad.description || '',
    description: ad.description || '',
    category: 'Sponsored',
    menuTags: ['latest', 'viral'],
    image: photo,
    images: Array.isArray(ad.images) && ad.images.length ? ad.images : (photo ? [photo] : []),
    video: ad.video || '',
    url: ad.url || ad.redirection_url || '',
    redirection_url: ad.redirection_url || ad.url || '',
    state: ad.state || '',
    district: ad.district || '',
    date: ad.created_at || ad.updated_at || '',
    created_at: ad.created_at || ad.updated_at || '',
    publishedAgo: ad.updated_at || ad.created_at || '',
    author_name: ad.owner_name || 'Advertiser',
    author_profile_image: ad.owner_profile_image || '',
    author_has_blue_tick: Boolean(ad.owner_has_blue_tick),
    createdBy: ad.owner_email || '',
    owner_email: ad.owner_email || '',
    owner_id: ad.owner_id ?? ad.user_id ?? null,
    user_id: ad.user_id ?? ad.owner_id ?? null,
    owner_name: ad.owner_name || 'Advertiser',
    owner_profile_image: ad.owner_profile_image || '',
    owner_role_label: ad.owner_role_label || 'Sponsored',
    owner_mobile: ad.owner_mobile || '',
    redirect: ad.redirect || 'profile',
    extraValues: ad.extraValues || {},
    allowCalls: ad.allowCalls !== false,
    originalAdId: ad.id,
    comments: 0,
    shares: 0,
    likes: 0,
    views: 0,
  };
}

function interleaveAdStories(stories = [], ads = []) {
  if (!ads.length) return stories;
  if (!stories.length) return ads;
  const mixed = [];
  let adIndex = 0;
  stories.forEach((story, index) => {
    mixed.push(story);
    if ((index + 1) % 3 === 0 && adIndex < ads.length) {
      mixed.push(ads[adIndex]);
      adIndex += 1;
    }
  });
  return [...mixed, ...ads.slice(adIndex)];
}
function homeStoryFromEcome(item = {}) {
  if (!item || item.is_deleted || item.is_deleted === 1 || item.is_deleted === '1') return null;
  // ✅ FIX: Out of Stock product home feed me bilkul nahi dikhna chahiye (null => hat jaata hai)
  if (item.in_stock === false || item.in_stock === 0 || item.in_stock === '0' || String(item.in_stock).toLowerCase() === 'false') return null;
  const images = Array.from(new Set([
    item.image,
    ...(Array.isArray(item.images) ? item.images : []),
    ...(Array.isArray(item.photos) ? item.photos : []),
    ...(Array.isArray(item.mediaItems) ? item.mediaItems.filter((media) => String(media?.type || 'image').toLowerCase() !== 'video').map((media) => media?.uri) : []),
  ].map((value) => typeof value === 'string' ? value : (value?.uri || value?.url || value?.image_url || value?.image || ''))
   .filter((u) => u && typeof u === 'string' && !u.includes('picsum.photos'))));
  const image = images[0] || '';
  return {
    id: `ecome-${item.id || item.ecom_id || Date.now()}`,
    isEcome: true,
    ecomId: item.id || item.ecom_id || '',
    title: item.product_name || item.title || 'Ecome listing',
    description: item.description || '',
    image,
    images,
    price: item.price || '',
    inStock: !(item.in_stock === false || item.in_stock === 0 || item.in_stock === '0'),
    city: item.city || item.location || '',
    category: item.category || 'Ecome',
    menuTags: ['latest'],
    sellerName: item.seller_name || item.owner_name || 'Verified seller',
  };
}

function interleaveHomeStories(news = [], ads = [], ecomeListings = []) {
  const combined = interleaveAdStories(news, ads);
  const validEcom = (Array.isArray(ecomeListings) ? ecomeListings : []).filter(Boolean);
  if (!validEcom.length) return combined;
  const result = [];
  let ecomeIndex = 0;
  combined.forEach((item, index) => {
    result.push(item);
    if ((index + 1) % 4 === 0) {
      for (let n = 0; n < 2 && ecomeIndex < validEcom.length; n += 1) result.push(validEcom[ecomeIndex++]);
    }
  });
  return [...result, ...validEcom.slice(ecomeIndex)];
}

// ✅ SPEED: Home feed ka last-successful snapshot phone me save hota hai. App khulte hi
// wahi turant dikhta hai (internet ka wait nahi), phir fresh data aate hi chupchap badal jaata hai.
const HOME_FEED_CACHE_KEY = 'home_feed_cache_v1';
const HOME_FEED_CACHE_MAX_ITEMS = 16;
let _memoryHomeFeedStories = null;
let _memoryHomeFeedAds = null;

// Eagerly pre-load feed from storage into memory cache at module evaluation for 0ms instant paint
AsyncStorage.getItem(HOME_FEED_CACHE_KEY).then((raw) => {
  if (!raw) return;
  try {
    const cached = JSON.parse(raw);
    if (Array.isArray(cached?.stories) && cached.stories.length) {
      _memoryHomeFeedStories = cached.stories.filter((st) => !st?.isAd && !st?.isEcome);
    }
    if (Array.isArray(cached?.ads) && cached.ads.length) {
      _memoryHomeFeedAds = cached.ads;
    }
  } catch (_) {}
}).catch(() => {});

function persistHomeFeedCache(stories, ads) {
  try {
    const slim = (Array.isArray(stories) ? stories : []).slice(0, HOME_FEED_CACHE_MAX_ITEMS).map((st) => {
      if (!st || typeof st !== 'object') return st;
      const copy = { ...st };
      delete copy.comments_list;
      return copy;
    });
    _memoryHomeFeedStories = slim;
    if (Array.isArray(ads)) _memoryHomeFeedAds = ads;
    AsyncStorage.setItem(HOME_FEED_CACHE_KEY, JSON.stringify({ at: Date.now(), stories: slim, ads: Array.isArray(ads) ? ads : [] })).catch(() => {});
  } catch (_) { /* ignore */ }
}
// Pehle kuch cards ki images pehle se download — scroll/open par turant dikhein
function prefetchHomeImages(stories) {
  (Array.isArray(stories) ? stories : []).slice(0, 6).forEach((st) => {
    const uri = st?.image || st?.thumbnail || st?.images?.[0] || st?.photo;
    if (typeof uri === 'string' && /^https?:/i.test(uri)) Image.prefetch(uri).catch(() => {});
  });
}

// E-commerce cards use the same 5-second, swipeable image gallery as news and ads.
function EcomeImageGallery({ item, style }) {
  const [width, setWidth] = useState(0);
  const images = (Array.isArray(item.images) && item.images.length ? item.images : (item.image ? [item.image] : []))
    .filter((u) => u && typeof u === 'string' && !u.includes('picsum.photos'));
  if (!images.length) return <View style={[style, ecomeRowStyles.imageFallback]}><Ionicons name="storefront-outline" size={28} color="#dc2626" /></View>;
  return (
    <View style={style} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {width ? <MediaGallery images={images} width={width} maxHeight={120} /> : null}
    </View>
  );
}

const EcomeGridCard = React.memo(function EcomeGridCard({ item, navigation, style, isDark = false, theme }) {
  const { language } = useLanguage();
  const copy = useMemo(() => getSiteCopy(language), [language]);
  const commonCopy = copy.common;
  return (
    <TouchableOpacity style={[ecomeRowStyles.cell, style, Platform.OS !== 'web' && isDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]} activeOpacity={0.88} onPress={() => navigation.navigate('FarmingBuy', { openListingId: item.ecomId ? String(item.ecomId) : undefined })}>
      <EcomeImageGallery item={item} style={ecomeRowStyles.image} />
      <View style={ecomeRowStyles.body}>
        <View style={ecomeRowStyles.topRow}>
          <Text style={ecomeRowStyles.badge}>{commonCopy?.ecom || 'ECOME'}</Text>
          <Text style={[ecomeRowStyles.category, Platform.OS !== 'web' && isDark && { color: theme.textMuted }]} numberOfLines={1}>{item.category}</Text>
        </View>
        <Text style={[ecomeRowStyles.title, Platform.OS !== 'web' && isDark && { color: theme.text }]} numberOfLines={2}>{item.title}</Text>
        <Text style={ecomeRowStyles.price} numberOfLines={1}>{item.price ? `₹${item.price}` : (commonCopy?.contactForPrice || 'Contact for price')}</Text>
        {item.inStock === false ? <Text style={{ color: '#dc2626', fontSize: 11, fontWeight: '800', marginTop: 2 }}>{commonCopy?.outOfStock || 'Out of Stock'}</Text> : null}
        <View style={[ecomeRowStyles.footer, Platform.OS !== 'web' && isDark && { borderTopColor: theme.cardBorder }]}>
          <Text style={[ecomeRowStyles.seller, Platform.OS !== 'web' && isDark && { color: theme.textMuted }]} numberOfLines={1}>{item.city || item.sellerName}</Text>
          <Ionicons name="arrow-forward" size={13} color="#dc2626" />
        </View>
      </View>
    </TouchableOpacity>
  );
});

// Ek line me 2 Ecom cards. Pehla card row banata hai, doosra (pair ka) null return karta hai.
function EcomeHomeRow({ story, index, list, navigation, compact }) {
  let pos = 0;
  for (let k = index - 1; k >= 0 && list[k]?.isEcome; k -= 1) pos += 1;
  if (pos % 2 === 1) return null;
  const partner = list[index + 1]?.isEcome ? list[index + 1] : null;
  return (
    <View style={[ecomeRowStyles.row, compact && ecomeRowStyles.rowCompact]}>
      <EcomeGridCard item={story} navigation={navigation} />
      {partner ? <EcomeGridCard item={partner} navigation={navigation} /> : <View style={ecomeRowStyles.cell} />}
    </View>
  );
}

// ✅ Top 5 Ecom products — heading + red "View All" (Buy list par le jaata hai),
// niche horizontal auto-scroll cards. User haath se swipe kare to auto-scroll thodi der ruk jaata hai.
const ECOME_CARD_W = 165;
const ECOME_CARD_GAP = 10;
const ECOME_SPEED = 32; // px per second — constant speed (marquee), koi ruk-ruk nahi
function EcomeTopSection({ items = [], navigation, compact, isDark, theme }) {
  const { language } = useLanguage();
  const copy = useMemo(() => getSiteCopy(language), [language]);
  const commonCopy = copy.common;
  const scrollRef = useRef(null);
  const posRef = useRef(0);          // hamari apni float position (scrollTo integer round karta hai)
  const pausedUntilRef = useRef(0);
  const top = items.slice(0, 5);
  // ✅ SMOOTH: pehle har 2.5 sec me ek card ka jump (step) hota tha — isliye ruk-ruk kar chalta tha.
  // Ab frame-by-frame (requestAnimationFrame) constant speed se chalta hai, aur cards 2 baar render hote
  // hain taaki end par bina jhatke ke seamless loop ho. User swipe kare to ruk jaata hai, 3 sec baad phir chalta hai.
  useEffect(() => {
    if (top.length < 2) return undefined;
    const loopW = (ECOME_CARD_W + ECOME_CARD_GAP) * top.length;
    let raf = 0;
    let last = 0;
    const tick = (t) => {
      if (!last) last = t;
      const dt = Math.min(64, t - last); // tab switch / lag ke baad bada jump na ho
      last = t;
      if (Date.now() >= pausedUntilRef.current) {
        let x = posRef.current + (ECOME_SPEED * dt) / 1000;
        if (x >= loopW) x -= loopW;      // pehli copy khatam -> dusri copy se seamless wapas
        posRef.current = x;
        scrollRef.current?.scrollTo?.({ x, y: 0, animated: false });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [top.length]);
  if (!top.length) return null;
  const loopItems = top.length >= 2 ? [...top.map((i) => ({ ...i, __k: `${i.id}-a` })), ...top.map((i) => ({ ...i, __k: `${i.id}-b` }))] : top.map((i) => ({ ...i, __k: `${i.id}-a` }));
  const holdAuto = () => { pausedUntilRef.current = Date.now() + 60000; };            // touch / drag ke dauran ruko
  const resumeAuto = (e) => {
    const x = e?.nativeEvent?.contentOffset?.x;
    if (typeof x === 'number') posRef.current = x;                                      // user ne jahan chhoda wahin se
    pausedUntilRef.current = Date.now() + 3000;
  };
  return (
    <View style={[ecomeTopStyles.wrap, compact && ecomeTopStyles.wrapCompact, Platform.OS !== 'web' && isDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
      <View style={ecomeTopStyles.headRow}>
        <Text style={[ecomeTopStyles.heading, Platform.OS !== 'web' && isDark && { color: theme.text }]}>{commonCopy?.topEcomProducts || 'Top Ecom Products'}</Text>
        <TouchableOpacity onPress={() => navigation.navigate('FarmingBuy', { openListingId: undefined })} activeOpacity={0.7} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Text style={ecomeTopStyles.viewAll}>{commonCopy?.viewAll || 'View All'}</Text>
        </TouchableOpacity>
      </View>
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={ecomeTopStyles.listContent}
        scrollEventThrottle={64}
        nestedScrollEnabled
        removeClippedSubviews={false}
        onTouchStart={holdAuto}
        onScrollBeginDrag={holdAuto}
        onScrollEndDrag={resumeAuto}
        onMomentumScrollEnd={resumeAuto}
      >
        {loopItems.map((item) => (
          <EcomeGridCard key={item.__k} item={item} navigation={navigation} style={ecomeTopStyles.card} isDark={isDark} theme={theme} />
        ))}
      </ScrollView>
    </View>
  );
}

function EcomeHomeCard({ item, navigation }) {
  const { language } = useLanguage();
  const copy = useMemo(() => getSiteCopy(language), [language]);
  const commonCopy = copy.common;
  return (
    <TouchableOpacity style={ecomeStyles.card} activeOpacity={0.88} onPress={() => navigation.navigate('FarmingBuy', { openListingId: item.ecomId ? String(item.ecomId) : undefined })}>
      <EcomeImageGallery item={item} style={ecomeStyles.image} />
      <View style={ecomeStyles.body}>
        <View style={ecomeStyles.topRow}><Text style={ecomeStyles.badge}>{commonCopy?.ecom || 'ECOME'}</Text><Text style={ecomeStyles.category}>{item.category}</Text></View>
        <Text style={ecomeStyles.title} numberOfLines={2}>{item.title}</Text>
        {item.description ? <Text style={ecomeStyles.description} numberOfLines={2}>{item.description}</Text> : null}
        <View style={ecomeStyles.metaRow}>
          <Text style={ecomeStyles.price}>{item.price ? `₹${item.price}` : (commonCopy?.contactForPrice || 'Contact for price')}</Text>
          {item.inStock === false ? <Text style={[ecomeStyles.quantity, { color: '#dc2626' }]}>{commonCopy?.outOfStock || 'Out of Stock'}</Text> : null}
        </View>
        <View style={ecomeStyles.footer}><Text style={ecomeStyles.seller} numberOfLines={1}>{item.city || item.sellerName}</Text><Text style={ecomeStyles.cta}>{commonCopy?.viewListing || 'View listing'} <Ionicons name="arrow-forward" size={13} /></Text></View>
      </View>
    </TouchableOpacity>
  );
}

function RotatingSponsoredAd({ ads = [], onClose, onPress }) {
  const { language } = useLanguage();
  const copy = useMemo(() => getSiteCopy(language), [language]);
  const commonCopy = copy.common;
  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState(false);
  const dismissedRef = useRef(false);

  useEffect(() => {
    if (!ads.length || dismissedRef.current) { setVisible(false); return undefined; }
    setVisible(true);
    // Keep the same non-blocking popup open and only rotate its creative.
    const delay = 5000 + ((index % 2) * 1000); // 5, then 6 seconds
    const timer = setTimeout(() => {
      if (dismissedRef.current) return;
      setIndex((current) => (current + 1) % ads.length);
    }, delay);
    return () => clearTimeout(timer);
  }, [ads.length, index]);

  const dismiss = useCallback(() => {
    dismissedRef.current = true;
    setVisible(false);
    onClose?.();
  }, [onClose]);

  const ad = ads[index];
  const image = ad?.image || ad?.photo || ad?.image_url || ad?.images?.[0] || ad?.photos?.[0];
  if (!visible || !ad || !image) return null;

  return (
    <View style={popupStyles.overlay} pointerEvents="box-none">
        <View style={[popupStyles.card, index % 2 ? popupStyles.cardRight : popupStyles.cardLeft]} pointerEvents="auto">
          <TouchableOpacity style={popupStyles.close} onPress={dismiss} accessibilityLabel="Close advertisement">
            <Ionicons name="close" size={20} color="#fff" />
          </TouchableOpacity>
          <TouchableOpacity activeOpacity={0.9} onPress={() => onPress?.(ad)}>
            <Image source={{ uri: image }} style={popupStyles.image} resizeMode="cover" />
            <View style={popupStyles.label}><Text style={popupStyles.labelText}>{commonCopy?.sponsored ? commonCopy.sponsored.toUpperCase() : 'SPONSORED'}</Text></View>
          </TouchableOpacity>
        </View>
    </View>
  );
}

function TopRotatingAdSlot({ ads = [], onPress }) {
  const { language } = useLanguage();
  const copy = useMemo(() => getSiteCopy(language), [language]);
  const commonCopy = copy.common;
  const { width: winW } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (ads.length < 2) return undefined;
    const timer = setInterval(() => setIndex((current) => (current + 1) % ads.length), 120000); // 2 minute
    return () => clearInterval(timer);
  }, [ads.length]);
  const ad = ads[index];
  const image = ad?.image || ad?.photo || ad?.image_url || ad?.images?.[0] || ad?.photos?.[0];
  // video-only ads yahan rotate nahi hote (3 sec me badal jaate) — wo in-feed slot me chalte hain
  if (!image) return null;
  return (
    <TouchableOpacity style={styles.topAdSlot} activeOpacity={0.92} onPress={() => onPress?.(ad)}>
      <Text style={styles.adCaption}>{commonCopy?.advertisement ? commonCopy.advertisement.toUpperCase() : 'ADVERTISEMENT'}</Text>
<AutoFitAdImage uri={image} maxWidth={Math.min(winW - 24, 960)} maxHeight={260} />
    </TouchableOpacity>
  );
}

function FeedAdProfile({ ad, label, onOpenProfile, navigation }) {
  const ownerId = ad?.owner_id ?? ad?.user_id ?? ad?.author_id;
  const ownerEmail = ad?.owner_email || ad?.createdBy;
  const ownerName = ad?.owner_name || ad?.author_name || '';
  const ownerAvatar = ad?.owner_profile_image || ad?.author_profile_image || '';
  const [profile, setProfile] = useState(null);
  const [failedAvatar, setFailedAvatar] = useState(null);

  useEffect(() => {
    if (!ownerId || (ownerAvatar && ownerName && ownerName !== 'Advertiser')) return undefined;
    let active = true;
    UserStore.getPublicProfileById(ownerId).then((data) => {
      if (active) setProfile(data);
    });
    return () => { active = false; };
  }, [ownerId, ownerName, ownerAvatar]);

  const fullName = [profile?.firstname, profile?.lastname].filter(Boolean).join(' ');
  const name = profile?.name || fullName || ownerName || 'Advertiser';
  const avatar = ownerAvatar || profile?.avatar || '';
  const verified = Boolean(ad?.owner_has_blue_tick || ad?.author_has_blue_tick || profile?.has_blue_tick);
  const canOpenProfile = Boolean(ownerId || ownerEmail);

  return (
    <View style={styles.inFeedAdHeader}>
      <TouchableOpacity
        style={styles.inFeedAdProfile}
        activeOpacity={0.82}
        disabled={!canOpenProfile}
        accessibilityRole={canOpenProfile ? 'button' : undefined}
        accessibilityLabel={canOpenProfile ? `View profile for ${name}` : undefined}
        onPress={() => onOpenProfile?.({
          ...ad,
          author_name: name,
          author_profile_image: avatar,
          author_has_blue_tick: verified,
        })}
      >
        <View style={styles.inFeedAdAvatar}>
          {avatar && avatar !== failedAvatar ? (
            <Image source={{ uri: avatar }} style={styles.inFeedAdAvatarImage} onError={() => setFailedAvatar(avatar)} />
          ) : (
            <Text style={styles.inFeedAdAvatarInitial}>{name.trim().charAt(0).toUpperCase()}</Text>
          )}
        </View>
        <View style={styles.inFeedAdIdentity}>
          <View style={styles.inFeedAdNameRow}>
            <Text style={styles.inFeedAdName} numberOfLines={1}>{name}</Text>
            {verified && <Ionicons name="checkmark-circle" size={15} color="#60a5fa" accessibilityLabel="Verified" />}
          </View>
          <Text style={styles.inFeedAdLabel}>{label}</Text>
        </View>
      </TouchableOpacity>
      <AdvertiserFollowButton ownerId={ownerId} email={ownerEmail} navigation={navigation} />
    </View>
  );
}

function InFeedAdSlot({ ad, onPress, onOpenLeadForm, onOpenProfile, navigation }) {
  const { language } = useLanguage();
  const copy = useMemo(() => getSiteCopy(language), [language]);
  const commonCopy = copy.common;
  const { width: winW } = useWindowDimensions();
  const [slotWidth, setSlotWidth] = useState(0);
  const [page, setPage] = useState(0);
  const [slideHeights, setSlideHeights] = useState({});
  const groupScrollRef = React.useRef(null);
  const groupKey = Array.isArray(ad?.adGroup) ? ad.adGroup.map((x) => x?.id).join('|') : '';
  React.useEffect(() => { setPage(0); setSlideHeights({}); }, [groupKey]);
  const imageOf = (a) => a?.image || a?.photo || a?.image_url || a?.images?.[0] || a?.photos?.[0];
  const group = Array.isArray(ad?.adGroup) && ad.adGroup.length > 1 ? ad.adGroup : null;
  const contentW = slotWidth > 0 ? slotWidth - 2 : Math.min(winW - 22, 540);
  const slideW = contentW;
  const activeAd = group ? group[Math.min(page, group.length - 1)] : ad;
  const profileKey = activeAd?.owner_id ?? activeAd?.user_id ?? activeAd?.owner_email ?? activeAd?.id;
  const label = commonCopy?.sponsored || commonCopy?.advertisement || 'Sponsored';
  const profileHeader = <FeedAdProfile key={profileKey} ad={activeAd} label={label} onOpenProfile={onOpenProfile} navigation={navigation} />;
  const actions = (
    <AdOverlayCta ad={activeAd} placement="feed" onOpenLeadForm={onOpenLeadForm} onOpenProfile={onOpenProfile} />
  );

  const handleLayout = (e) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w && w !== slotWidth) setSlotWidth(w);
  };

  if (group) {
    return (
      <View style={styles.inFeedAdSlot} onLayout={handleLayout}>
        {profileHeader}
        <View style={{ width: slideW, position: 'relative' }}>
          <ScrollView
            horizontal
            pagingEnabled
            nestedScrollEnabled
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / slideW))}
            onScroll={Platform.OS === 'web' ? (e) => { const n = Math.round(e.nativeEvent.contentOffset.x / slideW); if (n !== page) setPage(n); } : undefined}
            ref={groupScrollRef}
            style={slideHeights[page] ? { height: slideHeights[page] } : undefined}
          >
            {group.map((a, gi) => (
              <TouchableOpacity
                key={`group-ad-${a?.id ?? 'ad'}-${gi}`}
                style={{ width: slideW, alignItems: 'center', alignSelf: 'flex-start' }}
                activeOpacity={0.92}
                onPress={() => onPress?.(a)}
                onLayout={(e) => {
                  const h = Math.round(e.nativeEvent.layout.height);
                  setSlideHeights((prev) => (prev[gi] === h ? prev : { ...prev, [gi]: h }));
                }}
              >
                {(() => {
                  const imgs = Array.isArray(a?.images) ? a.images.filter(Boolean) : [];
                  const first = imageOf(a);
                  if (a?.video || imgs.length > 1) {
                    return <MediaGallery images={imgs.length ? imgs : (first ? [first] : [])} video={a.video} width={slideW} maxHeight={420} adAutoPlay onPressImage={() => onPress?.(a)} />;
                  }
                  return first ? (
                    <View style={{ width: slideW, position: 'relative' }}>
                      <AutoFitAdImage uri={first} maxWidth={slideW} maxHeight={420} radius={10} />
                    </View>
                  ) : null;
                })()}
              </TouchableOpacity>
            ))}
          </ScrollView>
          {Platform.OS === 'web' ? (
            <>
              {page > 0 ? (
                <TouchableOpacity onPress={() => { const n = page - 1; setPage(n); groupScrollRef.current?.scrollTo({ x: n * slideW, animated: true }); }} style={{ position: 'absolute', left: 6, top: '45%', width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', zIndex: 5 }}>
                  <Text style={{ color: '#fff', fontSize: 18, lineHeight: 20 }}>‹</Text>
                </TouchableOpacity>
              ) : null}
              {page < group.length - 1 ? (
                <TouchableOpacity onPress={() => { const n = page + 1; setPage(n); groupScrollRef.current?.scrollTo({ x: n * slideW, animated: true }); }} style={{ position: 'absolute', right: 6, top: '45%', width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', zIndex: 5 }}>
                  <Text style={{ color: '#fff', fontSize: 18, lineHeight: 20 }}>›</Text>
                </TouchableOpacity>
              ) : null}
            </>
          ) : null}
        </View>
          <View style={styles.inFeedAdPages}>
            {group.map((a, i) => (
              <View key={`group-dot-${a?.id ?? 'ad'}-${i}`} style={{ width: i === page ? 16 : 6, height: 6, borderRadius: 3, backgroundColor: i === page ? '#f97316' : '#cbd5e1' }} />
            ))}
          </View>
        {actions}
      </View>
    );
  }

  const image = imageOf(ad);
  const gallery = Array.isArray(ad?.images) ? ad.images.filter(Boolean) : [];
  const hasVideo = Boolean(ad?.video);
  if (!image && !hasVideo) return null;

  if (gallery.length > 1 || hasVideo) {
    return (
      <View style={styles.inFeedAdSlot} onLayout={handleLayout}>
        {profileHeader}
        <View style={{ width: contentW, position: 'relative' }}>
          <MediaGallery
            images={gallery.length ? gallery : (image ? [image] : [])}
            video={ad.video}
            width={contentW}
            maxHeight={420}
            adAutoPlay
            onPressImage={() => onPress?.(ad)}
          />
        </View>
        {actions}
      </View>
    );
  }

  return (
    <View style={styles.inFeedAdSlot} onLayout={handleLayout}>
      {profileHeader}
      <TouchableOpacity style={{ width: contentW }} activeOpacity={0.92} onPress={() => onPress?.(ad)}>
        <AutoFitAdImage uri={image} maxWidth={contentW} maxHeight={420} />
      </TouchableOpacity>
      {actions}
    </View>
  );
}

const SUBSCRIPTION_PLANS = [
  {
    plan_id: 'plan-basic',
    plan_name: 'Basic Access',
    price: 199,
    duration: '30 Days',
    label: 'Starter',
    features: ['News Feed', 'e-Paper', 'Notifications'],
    accentColor: '#14b87a',
    accentLight: '#e6faf3',
    dotColor: '#14b87a',
    popular: false,
  },
  {
    plan_id: 'plan-pro',
    plan_name: 'Pro Access',
    price: 499,
    duration: '90 Days',
    label: 'Most Popular',
    features: ['News Feed', 'e-Paper', 'Live Streaming', 'Wallet', 'Certification'],
    accentColor: PINK,
    accentLight: PINK_LIGHT,
    dotColor: PINK,
    popular: true,
  },
  {
    plan_id: 'plan-premium',
    plan_name: 'Premium Access',
    price: 899,
    duration: '180 Days',
    label: 'Best Value',
    features: ['All Features', 'Priority Support', 'Certificate Download', 'Referral Bonus'],
    accentColor: '#8b5cf6',
    accentLight: '#f5f3ff',
    dotColor: '#8b5cf6',
    popular: false,
  },
];

function SeatSelectModal({ visible, stateName, seats, selectedSeatId, onSelectSeatId, onCancel, onConfirm }) {
  const { language } = useLanguage();
  const copy = useMemo(() => getSiteCopy(language), [language]);
  const commonCopy = copy.common;
  const baseSeats = Array.isArray(seats) ? seats.slice(0, 5) : [];
  const commonSeat = { id: 'seat-common', name: 'Common Seat', status: 'available' };
  const seatsToShow = [...baseSeats, commonSeat];
  const isLoadingSeats = baseSeats.length === 0;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <TouchableOpacity
        style={[
          { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
          Platform.OS === 'web' && seatStyles.overlayWeb,
        ]}
        activeOpacity={1}
        onPress={onCancel}
      >
      <View style={seatStyles.sheet}>
        <View style={seatStyles.handle} />
        <Text style={seatStyles.title}>{commonCopy?.selectSeat || 'Select your seat'}</Text>
        <View style={seatStyles.stateRow}>
          <View style={seatStyles.stateDot} />
          <Text style={seatStyles.subtitle}>{stateName || '-'}</Text>
        </View>
        <View style={{ marginTop: 14, gap: 8 }}>
          {isLoadingSeats && baseSeats.length === 0 ? (
            <Text style={seatStyles.loadingText}>{commonCopy?.loadingSeats || 'Loading seats…'}</Text>
          ) : null}
          {seatsToShow.map((seat, seatIdx) => {
            const isTaken = seat.status === 'taken';
            const isDisabled = seat.status === 'disabled';
            const isSelected = selectedSeatId === seat.id;
            const isCommon = seat.id === 'seat-common';
            const disabled = isTaken || isDisabled;
            return (
              <TouchableOpacity
                key={`seat-${seat.id ?? seatIdx}-${seatIdx}`}
                activeOpacity={0.85}
                disabled={disabled}
                onPress={() => onSelectSeatId(seat.id)}
                style={[
                  seatStyles.seatCard,
                  isSelected && seatStyles.seatCardSelected,
                  disabled && seatStyles.seatCardDisabled,
                  isCommon && seatStyles.seatCardCommon,
                ]}
              >
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={[
                    seatStyles.seatName,
                    disabled && seatStyles.seatNameDisabled,
                    isCommon && seatStyles.seatNameCommon,
                  ]}>
                    {seat.name}
                  </Text>
                  <Text style={[
                    seatStyles.seatStatus,
                    (isTaken || isDisabled) && seatStyles.seatStatusMuted,
                  ]}>
                    {isTaken ? 'Taken' : isDisabled ? 'Select state first' : 'Available'}
                  </Text>
                </View>
                {isSelected ? (
                  <View style={seatStyles.checkCircle}>
                    <Ionicons name="checkmark" size={13} color="#fff" />
                  </View>
                ) : (
                  <View style={seatStyles.checkCircleEmpty} />
                )}
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={{ marginTop: 16, flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity style={seatStyles.cancelBtn} onPress={onCancel} activeOpacity={0.85}>
            <Text style={seatStyles.cancelBtnText}>{commonCopy?.cancel || 'Cancel'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[seatStyles.confirmBtn, !selectedSeatId && seatStyles.confirmBtnDisabled]}
            onPress={onConfirm}
            activeOpacity={0.85}
            disabled={!selectedSeatId || isLoadingSeats}
          >
            <Text style={[seatStyles.confirmBtnText, !selectedSeatId && seatStyles.confirmBtnTextDisabled]}>
              {commonCopy?.payNow || 'Pay now'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
      </TouchableOpacity>
    </Modal>
  );
}

const seatStyles= StyleSheet.create({
  overlayWeb: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheet: {
    ...(Platform.OS === 'web'
      ? {
          width: '100%',
          maxWidth: 460,
          maxHeight: '85%',
          borderRadius: 24,
        }
      : {
          position: 'absolute',
          bottom: 0, left: 0, right: 0,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
        }),
    backgroundColor: '#ffffff',
    padding: 18,
    paddingBottom: 28,
  },
  handle: { width: 36, height: 4, backgroundColor: PINK_BORDER, borderRadius: 99, alignSelf: 'center', marginBottom: 18 },
  title: { fontSize: 15, fontWeight: '700', color: '#0f172a', marginBottom: 4, fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  stateRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stateDot: { width: 7, height: 7, borderRadius: 99, backgroundColor: PINK },
  subtitle: { fontSize: 12, color: '#b0b8cc', fontWeight: '500', fontFamily: Platform.OS === 'ios' ? 'Roboto_500Medium' : 'Roboto' },
  loadingText: { fontSize: 12, color: '#b0b8cc', fontWeight: '500', paddingVertical: 10, fontFamily: Platform.OS === 'ios' ? 'Roboto_500Medium' : 'Roboto' },
  seatCard: { borderWidth: 1.5, borderColor: '#f0f2f7', backgroundColor: '#fff', borderRadius: 16, padding: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  seatCardSelected: { borderColor: PINK, backgroundColor: PINK_LIGHT },
  seatCardDisabled: { borderColor: '#f5f5f5', backgroundColor: '#fafafa' },
  seatCardCommon: { borderColor: PINK_BORDER, backgroundColor: PINK_MUTED },
  seatName: { fontSize: 13, fontWeight: '600', color: '#0f172a', fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  seatNameDisabled: { color: '#b0b8cc' },
  seatNameCommon: { color: PINK },
  seatStatus: { marginTop: 3, fontSize: 11, fontWeight: '500', color: PINK, fontFamily: Platform.OS === 'ios' ? 'Roboto_500Medium' : 'Roboto' },
  seatStatusMuted: { color: '#b0b8cc' },
  checkCircle: { width: 22, height: 22, borderRadius: 99, backgroundColor: PINK, alignItems: 'center', justifyContent: 'center' },
  checkCircleEmpty: { width: 22, height: 22, borderRadius: 99, borderWidth: 1.5, borderColor: '#e2e8f0' },
  cancelBtn: { flex: 1, borderWidth: 1.5, borderColor: '#f0f2f7', backgroundColor: '#fff', borderRadius: 16, paddingVertical: 13, alignItems: 'center' },
  cancelBtnText: { color: '#0f172a', fontWeight: '600', fontSize: 13, fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  confirmBtn: { flex: 1, borderRadius: 16, paddingVertical: 13, alignItems: 'center', backgroundColor: PINK },
  confirmBtnDisabled: { backgroundColor: '#f0f2f7' },
  confirmBtnText: { color: '#fff', fontWeight: '600', fontSize: 13, fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  confirmBtnTextDisabled: { color: '#b0b8cc' },
});

function SubscriptionModal({ visible, pendingPlan, onPlanPress, onClose }) {
  const { language } = useLanguage();
  const copy = useMemo(() => getSiteCopy(language), [language]);
  const commonCopy = copy.common;
  if (!visible) return null;
  return (
    <View style={subStyles.overlay}>
      <View style={subStyles.modalContent}>
        <View style={subStyles.crownCircle}>
          <Ionicons name="star" size={22} color={PINK} />
        </View>
        <Text style={subStyles.modalTitle}>{commonCopy?.choosePlan || 'Choose your plan'}</Text>
        <Text style={subStyles.modalSubtitle}>{commonCopy?.unlockEverything || 'Unlock everything with one tap'}</Text>
        <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 380, marginTop: 16 }}>
          {SUBSCRIPTION_PLANS.map((plan) => {
            const isActive = pendingPlan?.plan_id === plan.plan_id;
            return (
              <TouchableOpacity
                key={plan.plan_id}
                style={[subStyles.planCard, isActive && { borderColor: plan.accentColor, backgroundColor: plan.accentLight }]}
                onPress={() => onPlanPress(plan)}
                activeOpacity={0.85}
              >
                <View style={[subStyles.badge, { backgroundColor: plan.accentLight }]}>
                  <Text style={[subStyles.badgeText, { color: plan.accentColor }]}>{plan.label}</Text>
                </View>
                <View style={subStyles.planHeader}>
                  <View>
                    <Text style={[subStyles.planName, { color: plan.accentColor }]}>{plan.plan_name}</Text>
                    <Text style={subStyles.planDuration}>{plan.duration}</Text>
                  </View>
                  <Text style={subStyles.planPrice}>₹{plan.price}</Text>
                </View>
                <View style={subStyles.divider} />
                <View style={subStyles.featureRow}>
                  {plan.features.map((feature, idx) => (
                    <View key={idx} style={subStyles.featureItem}>
                      <View style={[subStyles.featureDot, { backgroundColor: plan.dotColor }]} />
                      <Text style={subStyles.featureText}>{feature}</Text>
                    </View>
                  ))}
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        <TouchableOpacity style={subStyles.closeBtn} onPress={onClose} activeOpacity={0.8}>
          <Text style={subStyles.closeBtnText}>{commonCopy?.maybeLater || 'Maybe later'}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const subStyles = StyleSheet.create({
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', zIndex: 1000, padding: 20 },
  modalContent: { backgroundColor: '#fff', borderRadius: 28, padding: 22, width: '100%', maxWidth: Platform.OS === 'web' ? 560 : 400, alignItems: 'center' },
  crownCircle: { width: 48, height: 48, borderRadius: 99, backgroundColor: PINK_MUTED, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  modalTitle: { fontSize: 17, fontWeight: '700', color: '#0f172a', marginBottom: 4, fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  modalSubtitle: { fontSize: 12, color: '#b0b8cc', textAlign: 'center', fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  planCard: { backgroundColor: '#fff', borderRadius: 20, padding: 16, marginBottom: 10, borderWidth: 1.5, borderColor: PINK_BORDER, width: '100%' },
  badge: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, marginBottom: 8 },
  badgeText: { fontSize: 10, fontWeight: '600', letterSpacing: 0.3, fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  planHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 },
  planName: { fontSize: 15, fontWeight: '700', fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  planDuration: { fontSize: 11, color: '#b0b8cc', marginTop: 2, fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  planPrice: { fontSize: 22, fontWeight: '700', color: '#0f172a', fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  divider: { height: 1, backgroundColor: PINK_BORDER, marginBottom: 10 },
  featureRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  featureItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  featureDot: { width: 6, height: 6, borderRadius: 99 },
  featureText: { fontSize: 11, color: '#64748b', fontFamily: Platform.OS === 'ios' ? 'Roboto_400Regular' : 'Roboto' },
  closeBtn: { width: '100%', marginTop: 12, paddingVertical: 14, borderRadius: 18, backgroundColor: PINK_MUTED, alignItems: 'center' },
  closeBtnText: { fontSize: 13, fontWeight: '600', color: PINK, fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
});

// ── Main HomeScreen ───────────────────────────────────────────────────────────
export default function HomeScreen({ navigation, route }) {
  const { isDark, theme } = useTheme();
  const darkPageStyle = isDark && { backgroundColor: theme.pageBg };
  const { language } = useLanguage();
  const { showToast, showPopup } = useToast();
  const copy = useMemo(() => getSiteCopy(language), [language]);
  const commonCopy = copy.common;
  const homeCopy = copy.home;
  const { width, height: windowHeight } = useWindowDimensions();
  const responsiveWidth = getResponsiveWindowWidth(width);
  const isMobileDeviceWeb = isMobileWebDevice();
  const isDesktopRailLayout = IS_WEB && !isMobileDeviceWeb && responsiveWidth >= 1180;
  const isCompactLayout = !isDesktopRailLayout;
  const isMobileLayout = !IS_WEB || isMobileDeviceWeb || responsiveWidth < 768;
  // Desktop web: 3 independent scroll columns (left / center / right). Mouse jis column par hai wahi scroll hota hai.
  const isThreeColScroll = IS_WEB && isDesktopRailLayout;

  const routeInitialView = route?.params?.initialView;
  const routeInitialMenuKey = route?.params?.initialMenuKey;
  const routeInitialStateName = route?.params?.initialStateName;

  const fromRegistration = Boolean(route?.params?.fromRegistration);
  const registrationJustCompleted = Boolean(route?.params?.registrationJustCompleted);

  const handledRegistrationToastRef = useRef(false);
  const handledSubscriptionModalRef = useRef(false);
 const pageScrollRef = useRef(null);
  const newsCursorRef = useRef(null);
  const newsHasMoreRef = useRef(true);
  const newsLoadingRef = useRef(false);
  const newsReqIdRef = useRef(0);
  const newsStoriesRef = useRef([]);
  const adStoriesRef = useRef([]);
  const ecomeStoriesRef = useRef([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Pehla feed load ho jaye tab tak footer / khali UI nahi dikhana (footer beech me aa jata tha)
  const [feedReady, setFeedReady] = useState(() => Boolean(_memoryHomeFeedStories && _memoryHomeFeedStories.length > 0));
  const scrollYRef = useRef(0);
  const handleRailWheel = IS_WEB
    ? (e) => {
        const delta = e?.deltaY || 0;
        if (!delta) return;
        e.preventDefault?.();
        const nextY = Math.max(0, scrollYRef.current + delta);
        scrollYRef.current = nextY;
        pageScrollRef.current?.scrollTo?.({ y: nextY, animated: false });
      }
    : undefined;
  const [showSubscriptionModal, setShowSubscriptionModal] = useState(false);
  const [seatModalOpen, setSeatModalOpen] = useState(false);
  const [seatSummary, setSeatSummary] = useState(null);
  const [selectedSeatId, setSelectedSeatId] = useState('');
 const [pendingPlan, setPendingPlan] = useState(null);
  const [leadFormAd, setLeadFormAd] = useState(null);
  const [showAllAds, setShowAllAds] = useState(false);
  const [colsViewportHeight, setColsViewportHeight] = useState(0);
  const [showAllTrending, setShowAllTrending] = useState(false); // ✅ Trending "See All" -> saari news ka page
  const initialHomeState = buildHomeStateFromParams(route?.params);
  const [viewMode, setViewMode] = useState(initialHomeState.nextViewMode);
  const [selectedMenuKey, setSelectedMenuKey] = useState(initialHomeState.nextMenuKey);
  const [selectedStateName, setSelectedStateName] = useState(initialHomeState.nextStateName);
  const [selectedDistrictName, setSelectedDistrictName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [searchRowWidth, setSearchRowWidth] = useState(44);
  const searchInputRef = useRef(null);
  const searchExpansion = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!isMobileLayout) {
      searchExpansion.setValue(0);
      setIsMobileSearchOpen(false);
      return;
    }
    const animation = Animated.timing(searchExpansion, {
      toValue: isMobileSearchOpen ? 1 : 0,
      duration: 230,
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [isMobileLayout, isMobileSearchOpen, searchExpansion]);
  const [liveStories, setLiveStories] = useState(() => _memoryHomeFeedStories || []);
  const [activeAds, setActiveAds] = useState(() => _memoryHomeFeedAds || []);
  // ✅ ads_hidden (ad-free subscription) => SIRF POP-UP ad band. Right-side aur center feed ads phir bhi dikhte hain (2-2 sec me random).
  const adsHidden = useAdsHidden();
  // Cold start par hide_ads status abhi tak API se nahi aaya ho to ek baar check kar lo
  // (ads cache hit hone par getAdsDetails call nahi hota tha, to status load hi nahi hota tha
  // aur popup dikh jata tha).
  useEffect(() => {
    const t = setTimeout(() => {
      if (!isAdsVisibilityLoaded()) refreshAdsVisibility().catch(() => {});
    }, 2500);
    return () => clearTimeout(t);
  }, []);
  const feedFreshRef = useRef(false); // fresh API data aa chuka ho to cache usko overwrite na kare
  useEffect(() => {
    let alive = true;
    // Cold load fallback: ensure feedReady turns true within 1.2s max so user
    // immediately sees the UI / empty state instead of prolonged spinning
    const safetyTimer = setTimeout(() => {
      if (!alive) return;
      setFeedReady((ready) => (!ready ? true : ready));
    }, 1200);

    // Memory cache mein na ho to storage se load karo (0ms fallback)
    if (!_memoryHomeFeedStories || !_memoryHomeFeedStories.length) {
      AsyncStorage.getItem(HOME_FEED_CACHE_KEY).then((raw) => {
        if (!alive || feedFreshRef.current || !raw) return;
        const cached = JSON.parse(raw);
        if (!Array.isArray(cached?.stories) || !cached.stories.length) return;
        const pureStories = cached.stories.filter((st) => !st?.isAd && !st?.isEcome);
        _memoryHomeFeedStories = pureStories;
        setLiveStories(pureStories);
        setFeedReady(true);
      }).catch(() => {});
    }

    // ✅ SPEED: If ads are already in memory, display them instantly (0ms) without any network request.
    // We do NOT call getActiveAdsFeed() here on initial mount because the page's primary News API
    // (loadNewsStories) must run first without network competition.
    // Fresh ads are smoothly fetched in the background right after news completes in loadNewsStories().
    if (UserStore._adsCache?.data?.length) {
      const adStories = UserStore._adsCache.data.map(homeStoryFromAd);
      adStoriesRef.current = adStories;
      setActiveAds(adStories);
    }

    return () => { alive = false; clearTimeout(safetyTimer); };
  }, []);
  const [currentUser, setCurrentUser] = useState(() => UserStore.getCachedCurrentUser?.() || null);
  const [userChecked, setUserChecked] = useState(false); // popup ad se pehle user/plan load ho chuka hai ya nahi
  const [promoAdsReady, setPromoAdsReady] = useState(false);
  const [promoAdClosed, setPromoAdClosed] = useState(false);
  const handlePromoAdOpen = useCallback(() => setPromoAdClosed(false), []);
  const handlePromoAdClose = useCallback(() => setPromoAdClosed(true), []);
  const [leftRailHeight, setLeftRailHeight] = useState(0);
  const [rightRailHeight, setRightRailHeight] = useState(0);

  // Keep the rails in normal flow until their last card is fully visible.
  // After that point, bottom-align the rail in the viewport while the longer
  // center feed continues. This avoids a top gap and keeps all three columns
  // moving together at the start of scrolling.
  const railStickAfterFullyVisible = useCallback((railHeight) => {
    if (!IS_WEB || !isDesktopRailLayout || !railHeight || isThreeColScroll) return null; // 3-col mode me sticky nahi, har column apna scroll
    return {
      position: 'sticky',
      top: Math.min(0, windowHeight - railHeight),
      alignSelf: 'flex-start',
    };
  }, [isDesktopRailLayout, windowHeight]);

  useEffect(() => {
    const nextHomeState = buildHomeStateFromParams({
      initialView: routeInitialView,
      initialMenuKey: routeInitialMenuKey,
      initialStateName: routeInitialStateName,
    });
    setViewMode(nextHomeState.nextViewMode);
    setSelectedMenuKey(nextHomeState.nextMenuKey);
    setSelectedStateName(nextHomeState.nextStateName);
    setSelectedDistrictName('');
    setSearchQuery('');
  }, [routeInitialView, routeInitialMenuKey, routeInitialStateName]);

   const loadNewsStories = useCallback(async ({ loadMore = false } = {}) => {
    const sortByNewest = (a, b) => {
      const dateA = new Date(a.createdAt || a.created_at || a.date || 0).getTime() || 0;
      const dateB = new Date(b.createdAt || b.created_at || b.date || 0).getTime() || 0;
      if (dateB !== dateA) return dateB - dateA;
      return String(b.id || '').localeCompare(String(a.id || ''), undefined, { numeric: true });
    };

    if (loadMore && (newsLoadingRef.current || !newsHasMoreRef.current)) return; // duplicate / has_more=false
    const reqId = ++newsReqIdRef.current;
    newsLoadingRef.current = true;
    if (loadMore) setLoadingMore(true);

    try {
      const cursor = loadMore ? newsCursorRef.current : null;
      // ✅ SPEED PRIORITY 1: Fetch ONLY the critical primary news feed first!
      // Single network connection, zero competition with ads/ecom => returns in < 300ms!
      const summary = await UserStore.getNewsFeedSummary({
        feedType: 'all',
        type: 1,
        // First paint ke liye compact page: cards jaldi render honge; baaki
        // items infinite-scroll se aa jayenge.
        perPage: 8,
        ...(cursor ? { cursor } : {}),
      });

      if (reqId !== newsReqIdRef.current) return;   // purana response (refresh ke baad) ignore
      if (loadMore && !summary) return;             // temporary fail — cursor/hasMore jaisa tha waisa rahe

      const pageStories = Array.isArray(summary?.items)
        ? summary.items.map((item, index) => normalizeStoryItem(item, index)).filter(Boolean)
        : [];

      if (loadMore) {
        const seen = new Set(newsStoriesRef.current.map((s) => String(s.id)));
        newsStoriesRef.current = [...newsStoriesRef.current, ...pageStories.filter((s) => !seen.has(String(s.id)))];
      } else {
        newsStoriesRef.current = pageStories;
      }

      const pg = summary?.pagination || null;
      newsCursorRef.current = pg?.next_cursor || null;
      newsHasMoreRef.current = Boolean(pg?.has_more && pg?.next_cursor);

      // Render fresh news immediately!
      const news = [...newsStoriesRef.current].sort(sortByNewest);
      const mixed = [...news, ...groupAdStories(adStoriesRef.current)].sort(sortByNewest);
      const firstPageStories = interleaveHomeStories(mixed, [], ecomeStoriesRef.current);
      setLiveStories(firstPageStories);
      setFeedReady(true);
      newsLoadingRef.current = false;
      if (loadMore) setLoadingMore(false);

      if (!loadMore) {
        feedFreshRef.current = true;
        persistHomeFeedCache(firstPageStories, adStoriesRef.current);
        if (firstPageStories.length) prefetchHomeImages(firstPageStories);

        // ✅ SPEED PRIORITY 2: Secondary APIs (Ads & Ecom) deferred to background
        // Primary news paints first (< 1s), then ads and ecom weave in smoothly without blocking
        setTimeout(() => {
          if (reqId !== newsReqIdRef.current) return;
          // Background Ads fetch
          UserStore.getActiveAdsFeed().then((rawAds) => {
            if (reqId !== newsReqIdRef.current) return;
            if (Array.isArray(rawAds) && rawAds.length) {
              adStoriesRef.current = rawAds.map(homeStoryFromAd);
              setActiveAds(adStoriesRef.current);
              const newsNow = [...newsStoriesRef.current].sort(sortByNewest);
              const mixedNow = [...newsNow, ...groupAdStories(adStoriesRef.current)].sort(sortByNewest);
              const withAds = interleaveHomeStories(mixedNow, [], ecomeStoriesRef.current);
              setLiveStories(withAds);
              persistHomeFeedCache(withAds, adStoriesRef.current);
            }
          }).catch(() => {}).finally(() => {
            setPromoAdsReady(true);
          });

          // Background Ecom fetch
          UserStore.getEcomeMarketplaceSummary().then((ecomRes) => {
            if (reqId !== newsReqIdRef.current) return;
            ecomeStoriesRef.current = Array.isArray(ecomRes?.listings) ? ecomRes.listings.map(homeStoryFromEcome).filter(Boolean) : [];
            if (ecomeStoriesRef.current.length > 0) {
              const newsNow = [...newsStoriesRef.current].sort(sortByNewest);
              const mixedNow = [...newsNow, ...groupAdStories(adStoriesRef.current)].sort(sortByNewest);
              const withEcome = interleaveHomeStories(mixedNow, [], ecomeStoriesRef.current);
              setLiveStories(withEcome);
              persistHomeFeedCache(withEcome, adStoriesRef.current);
            }
          }).catch(() => {});
        }, 100);
      }
    } catch {
      if (!loadMore && reqId === newsReqIdRef.current) {
        setLiveStories([]);
        setPromoAdsReady(true);
      }
    } finally {
      if (reqId === newsReqIdRef.current) {
        newsLoadingRef.current = false;
        setLoadingMore(false);
        setFeedReady(true);
      }
    }
  }, []);

  // ✅ Pull-to-refresh: cursor reset, list replace, page 1 dobara
  const handleRefreshNews = useCallback(async () => {
    setRefreshing(true);
    AuthAPI.clearApiGetCache?.('/news');
    AuthAPI.clearApiGetCache?.('/ads');
    if (UserStore._adsCache) UserStore._adsCache = null;
    newsCursorRef.current = null;
    newsHasMoreRef.current = true;
    await loadNewsStories();
    setRefreshing(false);
  }, [loadNewsStories]);

  // ✅ Infinite scroll: next_cursor se agla page, append
  const handleLoadMoreNews = useCallback(() => {
    loadNewsStories({ loadMore: true });
  }, [loadNewsStories]);
  const loadCurrentUser = useCallback(async () => {
    try {
      const user = await UserStore.getCurrentUser();
      setCurrentUser(user || null);
    } catch { setCurrentUser(null); }
    setUserChecked(true);
  }, []);

  useFocusEffect(useCallback(() => {
    let mounted = true;
    // ✅ SPEED: Priority 1 — Primary feed & user info load immediately
    loadNewsStories();
    loadCurrentUser();

    // Priority 2 — Non-critical seat summary deferred so it doesn't block home feed load
    const seatTimer = setTimeout(() => {
      if (!mounted) return;
      UserStore.getStateSeatSummary().then((seats) => {
        if (!mounted) return;
        setSeatSummary(seats || null);
        const seatId = seats?.current_seat?.seat_id || '';
        setSelectedSeatId((prev) => prev || seatId);
      }).catch(() => {});
    }, 150);

    if (registrationJustCompleted && !handledRegistrationToastRef.current) {
      handledRegistrationToastRef.current = true;
      showToast('Registration successful! Welcome 🎉', 'success');
    }
    // ✅ Register ke baad user seedha Home par rehta hai — Subscription Plans par auto-redirect hata diya.
    if (fromRegistration && !handledSubscriptionModalRef.current) {
      handledSubscriptionModalRef.current = true;
    }
    return () => {
      mounted = false;
      clearTimeout(seatTimer);
    };
  }, [fromRegistration, loadCurrentUser, loadNewsStories, registrationJustCompleted, showToast]));

  // ✅ LIVE HOME FEED: naye posts / ads apne aap list ke upar aa jaate hain (scroll position aur "load more" ka
  // cursor bina chhede), aur like/comment counts UserStore se cards par live push hote hain.
  // Har 30 sec + app foreground par chalta hai. Focus par pehle se poora load hota hai.
  const silentRefreshNews = useCallback(async () => {
    if (newsLoadingRef.current) return;
    const reqId = newsReqIdRef.current;
    const [summary, rawAds] = await Promise.all([
      UserStore.getNewsFeedSummary({ feedType: 'all', type: 1, perPage: 10 }),
      UserStore.getActiveAdsFeed().catch(() => null),
    ]);
    if (!summary || newsLoadingRef.current || reqId !== newsReqIdRef.current) return;

    const fresh = Array.isArray(summary.items)
      ? summary.items.map((item, index) => normalizeStoryItem(item, index)).filter(Boolean)
      : [];
    const seen = new Set(newsStoriesRef.current.map((s) => String(s.id)));
    const added = fresh.filter((s) => !seen.has(String(s.id)));

    let adsChanged = false;
    if (Array.isArray(rawAds) && rawAds.length) {
      const nextAds = rawAds.map(homeStoryFromAd);
      const sig = (list) => list.map((a) => String(a.id)).join('|');
      if (sig(nextAds) !== sig(adStoriesRef.current)) {
        adStoriesRef.current = nextAds;
        setActiveAds(nextAds);
        adsChanged = true;
      }
    }
    if (!added.length && !adsChanged) return;

    const sortByNewest = (a, b) => {
      const dateA = new Date(a.createdAt || a.created_at || a.date || 0).getTime() || 0;
      const dateB = new Date(b.createdAt || b.created_at || b.date || 0).getTime() || 0;
      if (dateB !== dateA) return dateB - dateA;
      return String(b.id || '').localeCompare(String(a.id || ''), undefined, { numeric: true });
    };
    if (added.length) newsStoriesRef.current = [...added, ...newsStoriesRef.current];
    const news = [...newsStoriesRef.current].sort(sortByNewest);
    const mixed = [...news, ...groupAdStories(adStoriesRef.current)].sort(sortByNewest);
    const next = interleaveHomeStories(mixed, [], ecomeStoriesRef.current);
    setLiveStories(next);
    persistHomeFeedCache(next, adStoriesRef.current);
  }, []);
  useLiveRefresh(silentRefreshNews, { intervalMs: 30000, runOnFocus: false });

  const handlePlanPress = (plan) => {
    setPendingPlan(plan);
    const stateName = seatSummary?.state || currentUser?.state || '';
    if (!stateName) {
      showPopup('Please select your state first.', 'error', {
        primaryLabel: 'Open',
        secondaryLabel: 'Cancel',
        onPrimaryPress: () => navigation.navigate('StateSelect', { fromPremium: true, autoOpen: true }),
      });
      return;
    }
    const existingSeatId = seatSummary?.current_seat?.seat_id || '';
    if (existingSeatId) {
      setSelectedSeatId(existingSeatId);
      handleDirectSubscribe(plan, existingSeatId);
      return;
    }
    setSeatModalOpen(true);
  };

    const handleDirectSubscribe = async (plan, seatId) => {
    try {
      // ⚠️ FIX: saveSubscription() sirf local storage update karta tha, backend pe
      // asli payment verify nahi hota tha isliye referral commission trigger hi nahi
      // hoti thi. Ab SubscriptionPlansScreen jaisa hi real Razorpay order+verify flow.
      navigation.navigate('Subscription Plans', { preselectedPlanId: plan.plan_id, seatId });
    } catch (err) {
      console.error('Subscription save failed:', err);
      showToast(err?.message || 'Something went wrong. Please try again.', 'error');
    }
  };

  const handleSeatConfirm = async () => {
    if (!pendingPlan || !selectedSeatId) return;
    try {
      const seatResult = await UserStore.saveSelectedSeat(selectedSeatId);
      if (!seatResult?.ok) throw new Error(seatResult?.message || 'Unable to save selected seat.');
      const subscriptionResult = await UserStore.saveSubscription({
        plan_id: pendingPlan.plan_id, plan_name: pendingPlan.plan_name,
        seat_id: selectedSeatId, price: pendingPlan.price, duration: pendingPlan.duration,
      });
      if (!subscriptionResult?.ok) throw new Error(subscriptionResult?.message || 'Subscription could not be saved.');
      setCurrentUser((await UserStore.getCurrentUser()) || null);
      setSeatModalOpen(false);
      setShowSubscriptionModal(false);
      setPendingPlan(null);
      showToast(`${pendingPlan.plan_name} Subscription Successful! 🎉`, 'success');
    } catch (err) {
      console.error('Subscription save failed:', err);
      showToast(err?.message || 'Something went wrong. Please try again.', 'error');
    }
  };
const allStories = useMemo(() => dedupeStories([...liveStories]), [liveStories]);

  const firstNewsStory = useMemo(
    () => allStories.find((s) => !s.isAd && !s.isEcome) || null,
    [allStories]
  );

  // ✅ Ad-free user ke liye bhi ads list poori rahegi (side + center). Popup alag se `adsHidden` se band hota hai.
  const allAdsList = activeAds;

  const visibleStories = useMemo(() => {
    if (viewMode === 'states') return [];
    const q = String(searchQuery || '').trim().toLowerCase();
    if (q) {
      // ✅ Search: across all stories (regardless of menu category or state)
      return allStories
        .filter((story) => !story.isAd && !story.isEcome)
        .map((story, order) => ({ story, order, score: scoreStorySearch(story, q) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => (b.score - a.score) || (a.order - b.order))
        .map((x) => x.story);
    }
    let scopedStories = allStories
      .filter((story) => storyMatchesMenu(story, selectedMenuKey))
      .filter((story) => storyMatchesLanguage(story, language));
    if (selectedStateName) {
      scopedStories = scopedStories.filter((story) => String(story.state || '').toLowerCase() === selectedStateName.toLowerCase());
    }
    // Home shows only live API news; never pad the feed with dummy stories.
    // ✅ Web par center feed me sirf news cards — ecom/ads ko hata do (right panel me already dikh rahe hai)
    if (IS_WEB) {
       scopedStories = scopedStories.filter((story) => !story.isEcome);
    }
    return scopedStories;
  }, [allStories, language, searchQuery, selectedMenuKey, selectedStateName, viewMode]);

  // ✅ Search karte waqt result kam ho to aage ke pages bhi chupchap load karo (max 15 pages),
  // taaki purani news / purane users bhi search me mil sakein — sirf pehle 10 news tak limited na rahe.
  const searchPagesRef = useRef(0);
  useEffect(() => {
    const q = String(searchQuery || '').trim();
    if (!q) { searchPagesRef.current = 0; return undefined; }
    if (viewMode === 'states' || visibleStories.length >= 10) return undefined;
    if (loadingMore || !newsHasMoreRef.current || newsLoadingRef.current || searchPagesRef.current >= 15) return undefined;
    const t = setTimeout(() => { searchPagesRef.current += 1; handleLoadMoreNews(); }, 350);
    return () => clearTimeout(t);
  }, [searchQuery, viewMode, visibleStories.length, allStories.length, loadingMore, handleLoadMoreNews]);

  // ✅ CENTER FEED ADS: har ad slot har 2 second me RANDOM ad se badalta hai
  // (ad-free user ko bhi — unka sirf popup band hota hai)
  const adSlotByIndex = useMemo(() => {
    const map = {};
    let n = 0;
    visibleStories.forEach((st, i) => { if (st?.isAd) { map[i] = n; n += 1; } });
    return { map, count: n };
  }, [visibleStories]);
  const centerRotatingAds = useRotatingRandomAds(allAdsList, adSlotByIndex.count, AD_ROTATE_MS);
  const stateDistrictOptions = useMemo(() => buildStateDistrictList(allStories, selectedStateName), [allStories, selectedStateName]);

  const panelContent = useMemo(() => buildPanelContent({
    viewMode, selectedMenuKey, selectedStateName,
    districtCount: stateDistrictOptions.length, commonCopy, homeCopy,
  }), [commonCopy, homeCopy, selectedMenuKey, selectedStateName, stateDistrictOptions.length, viewMode]);
  const tabTitle = selectedStateName || viewMode === 'states' || selectedMenuKey !== 'latest'
    ? panelContent.title
    : 'Home';

  useEffect(() => {
    if (Platform.OS === 'web') navigation.setOptions({ title: tabTitle });
  }, [navigation, tabTitle]);

  const utilityLocationOptions = useMemo(() => {
    if (selectedStateName) return stateDistrictOptions;
    if (viewMode === 'states' || selectedMenuKey === 'states') return FEATURED_STATE_OPTIONS;
    return [];
  }, [selectedMenuKey, selectedStateName, stateDistrictOptions, viewMode]);

  const handleMenuSelection = useCallback((menuKey) => {
    setSearchQuery(''); setSelectedDistrictName('');
    if (menuKey === 'states') { setViewMode('states'); setSelectedMenuKey('states'); setSelectedStateName(''); return; }
    setViewMode('feed'); setSelectedMenuKey(menuKey); setSelectedStateName('');
  }, []);

  const handleStateSelection = useCallback((stateName) => {
    setSearchQuery(''); setViewMode('feed');
    setSelectedMenuKey((k) => (k === 'states' ? 'latest' : k));
    setSelectedStateName(stateName); setSelectedDistrictName('');
  }, []);

  const handleDistrictSelection = useCallback((districtName) => { setSelectedDistrictName(districtName); }, []);

  const handleOpenDetails = useCallback(async (story) => {
    if (!story) return;
    // View count background me — API slow / fail ho (ads par aksar hota hai) to bhi navigation block na ho
    try { if (story.id && !story.isAd) Promise.resolve(UserStore.updateNewsFeedItem(story.id, 'view')).catch(() => {}); } catch { }
    navigation?.navigate?.('NewsDetails', { article: story, id: story?.id });
  }, [navigation]);

  const handleOpenLocation = useCallback((stateName) => {
    if (!stateName) return;
    setSearchQuery(''); setViewMode('feed'); setSelectedMenuKey('all'); setSelectedStateName(stateName); setSelectedDistrictName('');
  }, []);

  const handleOpenCategory = useCallback((story) => {
    const menuTag = (story?.menuTags || []).find((tag) => tag !== 'latest');
    if (!menuTag) return;
    setSearchQuery(''); setViewMode('feed'); setSelectedStateName(''); setSelectedDistrictName(''); setSelectedMenuKey(menuTag);
  }, []);

  const handleOpenAuthorProfile = useCallback(async (story) => {
    if (!story) return;
    const fallbackAuthor = {
      name: story.author_name || '', author_profile_image: story.author_profile_image || '',
      author_seat_name: story.author_seat_name || '', author_role_label: story.author_role_label || '',
      author_has_blue_tick: Boolean(story.author_has_blue_tick || story.has_blue_tick),
      author_is_premium: Boolean(story.author_is_premium || story.is_premium),
      has_blue_tick: Boolean(story.author_has_blue_tick || story.has_blue_tick),
      subscription_plan: story.author_subscription_plan || story.subscription_plan || null,
    };
    if (!story.createdBy && !fallbackAuthor.name) return;
    const currentUser = await UserStore.getCurrentUser();
    const viewerEmail = String(currentUser?.email || '').trim().toLowerCase();
    const authorEmail = String(story.createdBy || '').trim().toLowerCase();
    const isOwnPost = (viewerEmail && authorEmail && viewerEmail === authorEmail)
      || (currentUser?.id && story.author_id && String(currentUser.id) === String(story.author_id));
    if (isOwnPost) {
      navigation?.navigate?.('Profile');
      return;
    }
    navigation?.navigate?.('UserPublicProfile', { email: story.createdBy || '', author: fallbackAuthor, userId: story.author_id || null });
  }, [navigation]);

const handleOpenLeadForm = useCallback(async (story) => {
  if (!story) return;
  // ✅ Login ke bina lead/enquiry form nahi khulega — Login screen par bhejo
  let user = null;
  try { user = await UserStore.getCurrentUser(); } catch {}
  if (!user) {
    showToast('Please login to send an enquiry.', 'error');
    navigation?.navigate?.('Login');
    return;
  }
  setLeadFormAd(story);
}, [navigation, showToast]);

  const handleOpenAdvertiserProfile = useCallback((ad) => {
    if (!ad) return;
    const authorId = ad.owner_id ?? ad.user_id ?? ad.author_id;
    const email = ad.createdBy || ad.owner_email || ad.created_by || '';
    if (!authorId && !email) return;
    return handleOpenAuthorProfile({
      ...ad,
      createdBy: email,
      author_id: authorId,
      author_name: ad.author_name || ad.owner_name || 'Advertiser',
      author_profile_image: ad.author_profile_image || ad.owner_profile_image || '',
      author_role_label: ad.author_role_label || ad.owner_role_label || 'Sponsored',
      author_has_blue_tick: Boolean(ad.author_has_blue_tick || ad.owner_has_blue_tick),
    });
  }, [handleOpenAuthorProfile]);

  const handleSponsoredAdPress = useCallback((ad) => {
    if (!ad) return;
    const hasAdvertiser = Boolean(ad.owner_id || ad.user_id || ad.author_id || ad.createdBy || ad.owner_email || ad.created_by);
    const redirect = String(ad.redirect || '').trim();
    const extra = ad.extraValues || {};

    if (redirect === 'lead_form') { handleOpenLeadForm(ad); return; }
    if (redirect === 'call' || redirect === 'contact') { openPhoneCall(ad); return; }
    if (redirect === 'whatsapp') {
      const waUrl = buildWhatsappUrl(ad);
      if (waUrl) {
        try {
          const adId = ad.originalAdId || ad.id;
          if (adId) {
            AuthAPI.createEcomEnquiry({
              ecom_id: adId,
              type: 'ads',
              message: 'Contacted via WhatsApp',
            }).catch(() => {});
          }
        } catch {}
        openExternalUrl(waUrl);
        return;
      }
    }
    if (redirect === 'website' || redirect === 'shop') {
      const link = redirect === 'shop' ? extra.shop_url : extra.website_url;
      if (String(link || '').trim()) { openExternalUrl(link); return; }
    }
    // redirect set nahi / link khaali: koi bhi available link, warna advertiser profile, warna details
    const anyLink = extra.website_url || extra.shop_url;
    if (!redirect && String(anyLink || '').trim()) { openExternalUrl(anyLink); return; }
    if (hasAdvertiser) { handleOpenAdvertiserProfile(ad); return; }
    handleOpenDetails(ad);
  }, [handleOpenAdvertiserProfile, handleOpenDetails, handleOpenLeadForm]);

  // ── Full-screen "promo" popup (Android home only) — built from the first
  // active sponsored ad, styled like a big brand offer card. ────────────
  const homePromoAds = useMemo(() => (allAdsList || []).map((source) => {
    const image = source.image || source.photo || source.image_url || source.images?.[0] || source.photos?.[0];
    // ✅ video-only ad (image nahi) bhi popup me aaye
    if (!image && !source.video) return null;
    const gallery = Array.isArray(source.images) && source.images.length
      ? source.images.slice(0, 3)
      : (image ? [image] : []);
    return {
      brandName: source.owner_name || 'Sponsored',
      headline: source.title || 'Great Deals. Bigger Savings.',
      subheadline: source.description || '',
      thumbnails: gallery,
      image,
      ctaLabel: 'SHOP NOW',
      redirect: source.redirect,
      extraValues: source.extraValues,
      owner_email: source.owner_email,
      owner_mobile: source.owner_mobile,
      ...source,
    };
  }).filter(Boolean), [allAdsList]);
  const showHomePromoAd = viewMode !== 'states' && userChecked && !adsHidden;
  const canShowRolePromo = viewMode !== 'states' && userChecked && (
    adsHidden || promoAdClosed || (promoAdsReady && homePromoAds.length === 0)
  );

  // Center feed ko upar scroll karo (desktop: center column, mobile/compact: page scroll)
  const scrollFeedToTop = useCallback(() => {
    const go = () => {
      try { pageScrollRef.current?.scrollTo?.({ y: 0, animated: true }); } catch (_) { /* ignore */ }
      try { if (IS_WEB && typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { /* ignore */ }
    };
    go();
    setTimeout(go, 60); // naya content render hone ke baad bhi top par rahe
  }, []);
  // ✅ "View More" (ads) — ab bich me inline nahi, ALAG PAGE (sirf ads) khulta hai
  const handleViewMoreAds = useCallback(() => { navigation?.navigate?.('AllAds'); }, [navigation]);
  // ✅ Trending News ke "See All" par: saari news ek page (center column) me, latest pehle
  const handleViewAllTrending = useCallback(() => {
    navigation?.navigate?.('AllNews'); // ✅ alag page (sirf news)
  }, [navigation]);
  // Dusre page (e.g. News Details) ke Trending "See All" se aaye to seedha All News list center me khule
  const routeShowAllTrending = route?.params?.showAllTrending;
  const routeShowAllTrendingTs = route?.params?.showAllTrendingTs;
  useEffect(() => {
    if (routeShowAllTrending) {
      // Dusre page (News Details) se aaye to bhi All News ALAG page me khule
      navigation?.setParams?.({ showAllTrending: undefined, showAllTrendingTs: undefined });
      navigation?.navigate?.('AllNews');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeShowAllTrending, routeShowAllTrendingTs]);
  const handleBackFromTrending = useCallback(() => { setShowAllTrending(false); scrollFeedToTop(); }, [scrollFeedToTop]);
  const allNewsList = useMemo(
    () => allStories
      .filter((s) => !s.isAd && !s.isEcome)
      .sort((a, b) => new Date(b?.date || b?.createdAt || 0) - new Date(a?.date || a?.createdAt || 0)),
    [allStories]
  );
  const handleBackFromAds = useCallback(() => { setShowAllAds(false); scrollFeedToTop(); }, [scrollFeedToTop]);
  const toggleMobileSearch = () => {
    if (isMobileSearchOpen) {
      searchInputRef.current?.blur();
    } else {
      searchInputRef.current?.focus();
    }
    setIsMobileSearchOpen(!isMobileSearchOpen);
  };
  const searchInput = (
    <TextInput
      ref={searchInputRef}
      value={searchQuery}
      onChangeText={setSearchQuery}
      onFocus={() => setIsSearchFocused(true)}
      onBlur={() => setIsSearchFocused(false)}
      accessibilityLabel={homeCopy.searchFeedPlaceholder}
      placeholder={homeCopy.searchFeedPlaceholder}
      placeholderTextColor="#64748b"
      style={styles.sectionSearchInput}
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType="search"
      tabIndex={isMobileLayout && !isMobileSearchOpen ? -1 : 0}
    />
  );
  const clearSearchButton = Boolean(searchQuery.trim()) && (
    <TouchableOpacity onPress={() => setSearchQuery('')} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="Clear search" style={styles.sectionClearSearch}>
      <Ionicons name="close-circle" size={18} color="#64748b" />
    </TouchableOpacity>
  );
  const renderSearchField = viewMode === 'states' ? null : (
    <View
      pointerEvents={isMobileLayout ? 'box-none' : 'auto'}
      style={isMobileLayout ? styles.mobileSearchOverlay : [IS_WEB && styles.sectionSearchSticky, darkPageStyle]}
    >
      <View
        pointerEvents={isMobileLayout ? 'box-none' : 'auto'}
        style={[styles.sectionSearchRow, isCompactLayout && styles.sectionSearchRowCompact]}
      >
        {isMobileLayout ? (
          <View pointerEvents="box-none" onLayout={({ nativeEvent }) => setSearchRowWidth(nativeEvent.layout.width)}>
            <Animated.View style={[
              styles.mobileSearchField,
              isSearchFocused && styles.sectionSearchFieldFocused,
              { width: searchExpansion.interpolate({ inputRange: [0, 1], outputRange: [44, searchRowWidth] }) },
            ]}>
              <Animated.View
                pointerEvents={isMobileSearchOpen ? 'auto' : 'none'}
                accessibilityElementsHidden={!isMobileSearchOpen}
                importantForAccessibility={isMobileSearchOpen ? 'auto' : 'no-hide-descendants'}
                style={[styles.mobileSearchInputRow, { width: Math.max(0, searchRowWidth - 44), opacity: searchExpansion }]}
              >
                {searchInput}
                {isMobileSearchOpen && clearSearchButton}
              </Animated.View>
              <TouchableOpacity
                style={styles.mobileSearchButton}
                onPress={toggleMobileSearch}
                accessibilityRole="button"
                accessibilityLabel={isMobileSearchOpen ? 'Close search' : homeCopy.searchFeedPlaceholder}
                accessibilityState={{ expanded: isMobileSearchOpen }}
              >
                <Ionicons name={isMobileSearchOpen ? 'close-outline' : 'search-outline'} size={22} color="#c2410c" />
              </TouchableOpacity>
            </Animated.View>
          </View>
        ) : (
          <View style={[styles.sectionSearchField, isSearchFocused && styles.sectionSearchFieldFocused]}>
            <View style={styles.sectionSearchIcon}>
              <Ionicons name="search-outline" size={20} color="#c2410c" />
            </View>
            {searchInput}
            {clearSearchButton}
          </View>
        )}
        {(!isMobileLayout || isMobileSearchOpen) && (selectedStateName || selectedMenuKey !== 'all' || searchQuery) ? (
          <TouchableOpacity
            style={[styles.sectionResetButton, isMobileLayout && styles.mobileSearchResetButton]}
            onPress={() => { setViewMode('feed'); setSelectedMenuKey('all'); setSelectedStateName(''); setSelectedDistrictName(''); setSearchQuery(''); }}
            activeOpacity={0.84}
          >
            <Ionicons name="refresh-outline" size={16} color="#f97316" />
            <Text style={styles.sectionResetButtonText}>{homeCopy.resetFeed}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );

  const utilityPanel = (
  <RightUtilityPanel
      navigation={navigation} panelContent={panelContent}
      selectedStateName={selectedStateName} selectedDistrictName={selectedDistrictName}
      locationOptions={utilityLocationOptions}
      onSelectState={handleStateSelection} onSelectDistrict={handleDistrictSelection}
      isCompactLayout={isCompactLayout} commonCopy={commonCopy} homeCopy={homeCopy}
      trendingStories={allStories.filter((s) => !s.isAd && !s.isEcome)} onOpenDetails={handleOpenDetails}
      ads={allAdsList} onOpenLeadForm={handleOpenLeadForm}
      onBackFromAds={handleBackFromAds}
      onViewAllTrending={handleViewAllTrending}
      showingAllAds={showAllAds} firstNewsStory={firstNewsStory}
    />
  );

  const shouldShowRightRail = viewMode !== 'states';

  // Center column scroll: infinite load + video pause (desktop 3-column mode)
  const handleCenterScroll = (e) => {
    const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
    scrollYRef.current = contentOffset.y;
    emitFeedScroll(contentOffset.y);
    if (viewMode !== 'states' && contentOffset.y + layoutMeasurement.height >= contentSize.height - 900) {
      handleLoadMoreNews();
    }
  };
  const LeftBox = isThreeColScroll ? ScrollView : View;
  const FeedBox = isThreeColScroll ? ScrollView : View;
  const RightBox = isThreeColScroll ? ScrollView : View;
  const colExtra = isThreeColScroll ? { showsVerticalScrollIndicator: Platform.OS === 'web' } : {};
  const feedBoxExtra = isThreeColScroll
    ? { ref: pageScrollRef, onScroll: handleCenterScroll, scrollEventThrottle: 16, showsVerticalScrollIndicator: Platform.OS === 'web', contentContainerStyle: { alignItems: 'center' } }
    : {};

  const pageContent = (
    <>
      <View style={[styles.pageBodyShell, darkPageStyle, isThreeColScroll && styles.pageBodyShellCols]}>

        {/* ✅ FULL WIDTH MARQUEE — search bar ke niche, sidebar ke upar, sirf web desktop pe
        {IS_WEB && !isMobileDeviceWeb && viewMode !== 'states' && (
          <View style={styles.marqueeFullWidthWrapper}>
            <MarqueeMenuBar
              activeMenuKey={selectedMenuKey}
              onSelectMenu={handleMenuSelection}
              commonCopy={commonCopy}
            />
          </View>
        )} */}


        <View style={[styles.pageBodyInner, isCompactLayout && styles.pageBodyInnerCompact, isMobileLayout && styles.pageBodyInnerMobile, isThreeColScroll && styles.pageBodyInnerCols]}>

          {/* ✅ Left sidebar — web desktop: Marketplace (Ecom) + Popular Posts. Native: category menu. */}
          {/* Desktop side rails are temporarily hidden.  The central home feed remains full-width. */}
          {!isMobileLayout && (
         <LeftBox
              {...colExtra}
              style={[
                styles.sidebarStickyWrapper,
                isCompactLayout && styles.sidebarStickyWrapperCompact,
                railStickAfterFullyVisible(leftRailHeight),
                isThreeColScroll && styles.colScroll,
              ]}
              onLayout={(event) => setLeftRailHeight(event.nativeEvent.layout.height)}
            >
              {IS_WEB ? (
                <LeftEcomSidebar
                  navigation={navigation}
                  stories={allStories.filter((s) => !s.isAd && !s.isEcome)}
                  onOpenDetails={handleOpenDetails}
                  commonCopy={commonCopy}
                />
              ) : (
                <NewsMenuSidebar activeMenuKey={selectedMenuKey} onSelectMenu={handleMenuSelection} isCompactLayout={isCompactLayout} commonCopy={commonCopy} />
              )}
            </LeftBox>
          )}

          <View style={[styles.workspaceShell, isCompactLayout && styles.workspaceShellCompact, isMobileLayout && styles.workspaceShellMobile, isThreeColScroll && styles.workspaceShellCols]}>
            {false && isCompactLayout && shouldShowRightRail && !isMobileLayout ? (
              <View style={[styles.utilityStickyWrapper, styles.utilityStickyWrapperCompact]}>{utilityPanel}</View>
            ) : null}
            <FeedBox
              {...feedBoxExtra}
              style={isThreeColScroll
                // ScrollView ke style me alignItems/justifyContent allowed nahi — wo contentContainerStyle (feedBoxExtra) me hai
                ? [styles.colScroll, styles.feedColumnShellScroll, viewMode === 'states' && styles.feedColumnShellStatesView]
                : [styles.feedColumnShell, viewMode === 'states' && styles.feedColumnShellStatesView, isCompactLayout && styles.feedColumnShellCompact, isMobileLayout && styles.feedColumnShellMobile]}
            >
              <View style={[styles.feedColumn, viewMode === 'states' && styles.feedColumnStatesView, isMobileLayout && styles.feedColumnMobile]}>
                {viewMode === 'states' ? (
                  <StateDirectorySection
                    stateSearchQuery={searchQuery} onSearchChange={setSearchQuery}
                    onSelectState={handleStateSelection} isCompactLayout={isCompactLayout} homeCopy={homeCopy}
                  />
         ) : showAllTrending ? (
                  <>
                    <TouchableOpacity onPress={handleBackFromTrending} activeOpacity={0.8} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                      <Ionicons name="arrow-back" size={16} color="#f97316" />
                      <Text style={{ color: '#f97316', fontWeight: '800', fontSize: 13 }}>{commonCopy?.backToFeed || 'Back to News Feed'}</Text>
                    </TouchableOpacity>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                      <Ionicons name="trending-up" size={20} color="#dc2626" />
                      <Text style={{ fontSize: 18, fontWeight: '800', color: '#0f172a' }}>{commonCopy?.allNews || 'All News'}</Text>
                      <Text style={{ fontSize: 12, fontWeight: '600', color: '#64748b' }}>({allNewsList.length})</Text>
                    </View>
                    <View style={[styles.storyCardsStack, isMobileLayout && styles.storyCardsStackMobile]}>
                      {allNewsList.length === 0 ? (
                        <Text style={{ color: '#64748b', fontSize: 14, paddingVertical: 24, textAlign: 'center' }}>{commonCopy?.noNewsAvailable || 'No news available right now.'}</Text>
                      ) : null}
                      {allNewsList.map((story, index) => (
                        <NewsFeedCard
                          key={`all-news-${story.id || 'item'}-${index}`} story={story} isCompactLayout={isMobileLayout}
                          altShade={isMobileLayout && index % 2 === 1}
                          navigation={navigation}
                          onOpenDetails={handleOpenDetails} onOpenLocation={handleOpenLocation}
                          onOpenCategory={handleOpenCategory} onOpenAuthorProfile={handleOpenAuthorProfile}
                          onOpenLeadForm={handleOpenLeadForm}
                          commonCopy={commonCopy}
                          currentUser={currentUser ? {
                            id: currentUser.id ?? currentUser.user_id ?? null,
                            name: currentUser.name,
                            avatar: currentUser.profile_image,
                            email: currentUser.email,
                            has_blue_tick: UserStore.hasBlueTick(currentUser),
                            state_seat: currentUser.state_seat,
                            is_subscribed: currentUser.is_subscribed,
                          } : null}
                        />
                      ))}
                    </View>
                  </>
                ) : showAllAds ? (
                  <>
                    <TouchableOpacity onPress={handleBackFromAds} activeOpacity={0.8} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12 }}>
                      <Ionicons name="arrow-back" size={16} color="#f97316" />
                      <Text style={{ color: '#f97316', fontWeight: '800', fontSize: 13 }}>{commonCopy?.backToFeed || 'Back to News Feed'}</Text>
                    </TouchableOpacity>
                    <View style={[styles.storyCardsStack, isMobileLayout && styles.storyCardsStackMobile]}>
                      {allAdsList.map((story, index) => (
                        <NewsFeedCard
                          key={`all-ad-${story.id || 'item'}-${index}`} story={story} isCompactLayout={isMobileLayout}
                          navigation={navigation}
                          onOpenDetails={handleOpenDetails} onOpenLocation={handleOpenLocation}
                          onOpenCategory={handleOpenCategory} onOpenAuthorProfile={handleOpenAuthorProfile}
                          onOpenLeadForm={handleOpenLeadForm}
                          commonCopy={commonCopy}
                                                currentUser={currentUser ? {
                            id: currentUser.id ?? currentUser.user_id ?? null,
                            name: currentUser.name,
                            avatar: currentUser.profile_image,
                            email: currentUser.email,
                            has_blue_tick: UserStore.hasBlueTick(currentUser),
                            state_seat: currentUser.state_seat,
                            is_subscribed: currentUser.is_subscribed,
                          } : null}
                        />
                      ))}
                    </View>
                  </>
                ) : (
                  <>
                    {!isMobileLayout && renderSearchField}
                                  {!IS_WEB && isMobileLayout && viewMode !== 'states' ? (
                      <MarqueeMenuBar
                        activeMenuKey={selectedMenuKey}
                        onSelectMenu={handleMenuSelection}
                        commonCopy={commonCopy}
                      />
                    ) : null}
                    {!feedReady && visibleStories.length === 0 ? (
                      <View style={{ minHeight: 360, alignItems: 'center', justifyContent: 'center' }}>
                        <ActivityIndicator size="large" color="#f97316" />
                      </View>
                    ) : null}
                    {String(searchQuery || '').trim() && visibleStories.length === 0 ? (
                      <Text style={{ color: '#64748b', fontSize: 15, fontWeight: '600', paddingVertical: 32, textAlign: 'center' }}>{loadingMore ? (commonCopy?.searching || 'Searching…') : (commonCopy?.noResultsFound || 'No results found')}</Text>
                    ) : null}
                    {feedReady && !String(searchQuery || '').trim() && visibleStories.length === 0 ? (
                      <View style={[styles.emptyFeedBox, isDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                        <View style={[styles.emptyFeedIconWrap, isDark && { backgroundColor: theme.inputBg }]}>
                          <Ionicons name="newspaper-outline" size={32} color="#dc2626" />
                        </View>
                        <Text style={[styles.emptyFeedTitle, isDark && { color: theme.text }]}>
                          {commonCopy?.noNews || 'No News Found'}
                        </Text>
                        <Text style={[styles.emptyFeedSubtitle, isDark && { color: theme.textSecondary }]}>
                          {commonCopy?.noNewsAvailable || 'No news stories available right now. Please check back later.'}
                        </Text>
                      </View>
                    ) : null}
                    <View style={[styles.storyCardsStack, isMobileLayout && styles.storyCardsStackMobile]}>
                      {visibleStories.map((story, index) => (
                        <React.Fragment key={`story-${story.id || 'item'}-${index}`}>
                        {story.isAd ? (
                          (() => {
                            const rotated = centerRotatingAds[adSlotByIndex.map[index]] || story;
                            return (
                              <InFeedAdSlot
                                key={`feed-ad-${adSlotByIndex.map[index]}-${rotated.id}`}
                                ad={rotated}
                                navigation={navigation}
                                onPress={handleSponsoredAdPress}
                                onOpenLeadForm={handleOpenLeadForm}
                                onOpenProfile={handleOpenAdvertiserProfile}
                              />
                            );
                          })()
                        ) : story.isEcome ? (
                      (visibleStories.findIndex((x) => x.isEcome) === index
                        ? <EcomeTopSection items={visibleStories.filter((x) => x.isEcome)} navigation={navigation} compact={isMobileLayout} isDark={isDark} theme={theme} />
                        : null)
                      ) : (
                                            <NewsFeedCard
                           key={`news-${story.id || 'item'}-${index}`} story={story} isCompactLayout={isMobileLayout}
                           altShade={isMobileLayout && index % 2 === 1}
  navigation={navigation}
  onOpenDetails={handleOpenDetails} onOpenLocation={handleOpenLocation}
  onOpenCategory={handleOpenCategory} onOpenAuthorProfile={handleOpenAuthorProfile}
  onOpenLeadForm={handleOpenLeadForm}  
  commonCopy={commonCopy}
    currentUser={currentUser ? {
    id: currentUser.id ?? currentUser.user_id ?? null,
    name: currentUser.name,
    avatar: currentUser.profile_image,
    email: currentUser.email,
    has_blue_tick: UserStore.hasBlueTick(currentUser),
    state_seat: currentUser.state_seat,
    is_subscribed: currentUser.is_subscribed,
  } : null}
                      />
                      )}
                    
                      </React.Fragment>
                      ))}
                    </View>
                  </>
                )}
              </View>
              {/* Desktop 3-column: loader + footer center column ke andar, feed ke turant baad (neeche khali space nahi) */}
              {isThreeColScroll ? (
                loadingMore ? <ActivityIndicator style={{ marginVertical: 16 }} color="#f97316" /> : null
              ) : null}
            </FeedBox>
            {!isCompactLayout && shouldShowRightRail ? (
              <RightBox
                {...colExtra}
                style={[styles.utilityStickyWrapper, railStickAfterFullyVisible(rightRailHeight), isThreeColScroll && styles.colScroll]}
                onLayout={(event) => setRightRailHeight(event.nativeEvent.layout.height)}
              >
                {utilityPanel}
              </RightBox>
            ) : null}
          </View>
        </View>
      </View>
      {/* Mobile / compact: loader footer ke UPAR, taaki footer ke neeche khali space/loader na aaye */}
      {!isThreeColScroll && loadingMore ? <ActivityIndicator style={{ marginVertical: 16 }} color="#f97316" /> : null}
      {IS_WEB && !isThreeColScroll && (feedReady || liveStories.length > 0) ? <AppFooter navigation={navigation} /> : null}
    </>
  );

  const page = (
    <View style={[styles.screenShell, darkPageStyle, IS_WEB && windowHeight > 0 && { height: windowHeight, overflow: 'hidden' }]}>
      <AppNavbar navigation={navigation} activeScreen="Home" hideBottomBar={true} />
      {isThreeColScroll ? (
        <ScrollView
          style={[styles.colsPageBody, darkPageStyle]}
          contentContainerStyle={{ flexGrow: 1 }}
          showsVerticalScrollIndicator={Platform.OS === 'web'}
          onLayout={(e) => setColsViewportHeight(Math.round(e.nativeEvent.layout.height))}
        >
          {/* Columns poori visible height lete hain; footer unke neeche full width me aata hai */}
          <View style={{ height: colsViewportHeight || Math.max(400, windowHeight - 70), width: '100%' }}>{pageContent}</View>
          {feedReady || liveStories.length > 0 ? (
            <View style={{ width: '100%', alignSelf: 'stretch' }}>
              <AppFooter navigation={navigation} />
            </View>
          ) : null}
        </ScrollView>
      ) : (
        <View style={styles.pageScrollRegion}>
          <ScrollView
            ref={pageScrollRef}
            onScroll={(e) => {
              const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
              scrollYRef.current = contentOffset.y;
              emitFeedScroll(contentOffset.y); // playing video card ko batao: user ne scroll kiya => pause
              if (viewMode !== 'states' && contentOffset.y + layoutMeasurement.height >= contentSize.height - 800) {
                handleLoadMoreNews();
              }
            }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefreshNews} tintColor="#f97316" colors={['#f97316']} />}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            scrollEventThrottle={16}
            style={[styles.pageScrollView, darkPageStyle]}
            contentContainerStyle={[
              styles.pageScrollContent,
              isMobileLayout && styles.pageScrollContentMobile,
              darkPageStyle,
              isMobileLayout && styles.pageScrollContentWithMobileNav,
            ]}
            showsVerticalScrollIndicator={Platform.OS === 'web'}
          >
            {pageContent}
          </ScrollView>
          {isMobileLayout && !showAllTrending && !showAllAds && renderSearchField}
        </View>
      )}
      {isMobileLayout && (
        <AppNavbar navigation={navigation} activeScreen="Home" hideTopHeader={true} />
      )}
      <SeatSelectModal
        visible={seatModalOpen}
        stateName={seatSummary?.state || currentUser?.state || ''}
        seats={seatSummary?.seats || []}
        selectedSeatId={selectedSeatId}
        onSelectSeatId={setSelectedSeatId}
        onCancel={() => { setSeatModalOpen(false); setPendingPlan(null); }}
        onConfirm={handleSeatConfirm}
      />
      <SubscriptionModal
        visible={showSubscriptionModal}
        pendingPlan={pendingPlan}
        onPlanPress={handlePlanPress}
        onClose={() => { setShowSubscriptionModal(false); setPendingPlan(null); }}
      />

      <AdLeadFormModal
  visible={Boolean(leadFormAd)}
  ad={leadFormAd}
  onClose={() => setLeadFormAd(null)}
/>
      {/* <RotatingSponsoredAd ads={allAdsList} onPress={handleSponsoredAdPress} /> */}

      <SubscriptionPromoPopup
        navigation={navigation}
        currentUser={currentUser}
        selectedStateName={selectedStateName}
        selectedDistrictName={selectedDistrictName}
        canShow={canShowRolePromo}
      />

      {/* Popup ad: Premium / Role se band NAHI hota — sirf tab band jab user ki active subscription me `hide_ads: true` ho */}
      {showHomePromoAd ? (
        <HomePromoPopup
          ads={homePromoAds}
          onPress={handleSponsoredAdPress}
          onOpen={handlePromoAdOpen}
          onClose={handlePromoAdClose}
        />
      ) : null}
    </View>
  );

  return IS_WEB ? <WebLayout>{page}</WebLayout> : page;
}

const styles = StyleSheet.create({
  screenShell: { flex: 1, backgroundColor: '#f1f5f9' },
  pageScrollRegion: { flex: 1 },
  pageScrollView: { flex: 1, backgroundColor: '#f1f5f9' },
  pageScrollContent: { paddingTop: 4, paddingBottom: 0, backgroundColor: '#f1f5f9' },
  pageScrollContentMobile: { paddingTop: 0, backgroundColor: '#f1f5f9' },
  pageScrollContentWithMobileNav: { paddingBottom: 90 },
  // ✅ center everything below the header: full-width row that centers its
  // child (pageBodyInner) horizontally, so the whole body section sits in
  // the middle of the page instead of drifting to one side
  pageBodyShell: { paddingHorizontal: 0, paddingTop: 0, marginTop: -1, backgroundColor: '#f1f5f9', width: '100%', alignItems: 'center' },
  pageBodyInner: { maxWidth: 1440, width: '100%', alignSelf: 'center', flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center', gap: 12 },
  pageBodyInnerCompact: { flexDirection: 'column' },
  // Desktop web 3 independent scroll columns
  colsPageBody: { flex: 1, minHeight: 0, backgroundColor: '#f1f5f9' },
  pageBodyShellCols: { flex: 1, minHeight: 0, marginTop: 0, paddingTop: 4 },
  pageBodyInnerCols: { flex: 1, minHeight: 0, alignItems: 'stretch' },
  workspaceShellCols: { alignItems: 'stretch', alignSelf: 'stretch', minHeight: 0 },
  colScroll: { alignSelf: 'stretch', minHeight: 0, flexGrow: 0, flexShrink: 0, ...(IS_WEB ? { overscrollBehavior: 'auto' } : {}) },
  pageBodyInnerMobile: { maxWidth: '100%' },

  // ✅ Full width marquee wrapper
  marqueeFullWidthWrapper: {
    width: '100%',
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#f0f2f7',
    marginBottom: 4,
  },
  topAdSlot: {
    width: '100%',
    maxWidth: 970,
    alignSelf: 'center',
    marginVertical: 10,
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 10,
    ...Platform.select({
      web: { boxShadow: '0 2px 10px rgba(15, 23, 42, 0.06), 0 1px 3px rgba(15, 23, 42, 0.04)' },
      default: { elevation: 2, shadowColor: '#0f172a', shadowOpacity: 0.06, shadowRadius: 6 },
    }),
  },
  topAdImage: { width: '100%', height: 90, maxWidth: 960, backgroundColor: '#e2e8f0' },
  adCaption: { fontSize: 9, color: '#64748b', fontWeight: '700', marginBottom: 3, letterSpacing: 0.3 },
   inFeedAdSlot: {
    marginHorizontal: 10,
    marginTop: 10,
    marginBottom: 6,
    alignItems: 'center',
    backgroundColor: '#0d1424',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#26344d',
    overflow: 'hidden',
    ...Platform.select({
      web: { boxShadow: '0 2px 10px rgba(15, 23, 42, 0.06), 0 1px 3px rgba(15, 23, 42, 0.04)' },
      default: { elevation: 2, shadowColor: '#0f172a', shadowOpacity: 0.06, shadowRadius: 6 },
    }),
  },
  inFeedAdHeader: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 60,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  inFeedAdProfile: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  inFeedAdAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#5a7198',
    backgroundColor: '#283958',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  inFeedAdAvatarImage: { width: '100%', height: '100%' },
  inFeedAdAvatarInitial: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  inFeedAdIdentity: { flex: 1, minWidth: 0, gap: 2 },
  inFeedAdNameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  inFeedAdName: { flexShrink: 1, color: '#ffffff', fontSize: 14, fontWeight: '700' },
  inFeedAdLabel: { color: '#c6d2e5', fontSize: 11, fontWeight: '600' },
  inFeedAdPages: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: 9 },
  inFeedAdImage: { width: '100%', height: 230, backgroundColor: '#e2e8f0' },

  sidebarStickyWrapper: {
    width: 300,
    // ✅ Left sidebar ko thoda aur left side shift kiya (screenshot request) —
    // negative marginLeft se ye workspace column ke aur kareeb / screen edge
    // ke aur paas chala jaata hai. Sirf desktop/web par lagta hai.
    // This must stay in normal document flow: the three columns scroll
    // together from the very first wheel movement. Once this shorter rail
    // ends, only the longer center feed continues—without a blank top gap.
    alignSelf: 'flex-start',
  },
  sidebarStickyWrapperCompact: { width: '100%', position: 'relative' },
  workspaceShell: { minWidth: 0, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'flex-start', gap: 2, paddingHorizontal: 0 },
  workspaceShellCompact: { width: '100%', flexDirection: 'column', paddingHorizontal: 12, gap: 12 },
  workspaceShellMobile: { paddingHorizontal: 0, gap: 0 },
  feedColumnShell: { width: 560, minWidth: 0, alignItems: 'center', paddingHorizontal: 0 },
  feedColumnShellStatesView: { width: 840 },
  feedColumnShellScroll: { width: 560, minWidth: 0, flexShrink: 1, ...(IS_WEB ? { overscrollBehaviorY: 'contain' } : {}) },
  feedColumnShellCompact: { width: '100%' },
  feedColumnShellMobile: { paddingHorizontal: 0, alignItems: 'stretch' },
  feedColumn: { width: '100%', minWidth: 0, maxWidth: 560, paddingBottom: 24, paddingTop: 4 },
  feedColumnMobile: { maxWidth: '100%', paddingTop: 8 },
  feedColumnStatesView: { maxWidth: 840 },

  // ✅ Right panel — top offset ab left sidebar ke barabar (0), pehle 60
  // tha jiski wajah se scroll karte waqt right side upar bada gap dikhta
  // tha aur left side sahi lagta tha
  utilityStickyWrapper: {
    width: 344,
    alignSelf: 'flex-start',
  },
  utilityStickyWrapperCompact: { width: '100%', position: 'relative' },

  sectionSearchSticky: {
    position: 'sticky',
    top: 0,
    zIndex: 10,
    backgroundColor: '#f1f5f9',
    paddingVertical: 6,
  },
  sectionSearchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 4, marginHorizontal: 10 },
  sectionSearchRowCompact: { flexDirection: 'column', alignItems: 'stretch' },
  mobileSearchOverlay: { position: 'absolute', top: 8, left: 0, right: 0, zIndex: 20 },
  mobileSearchResetButton: { alignSelf: 'flex-end' },
  mobileSearchField: {
    alignSelf: 'flex-end',
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#fff',
    overflow: 'hidden',
    justifyContent: 'center',
    ...(IS_WEB ? { boxShadow: '0 2px 8px rgba(15, 23, 42, 0.14)' } : { elevation: 2 }),
  },
  mobileSearchInputRow: {
    position: 'absolute',
    right: 43,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
  },
  mobileSearchButton: {
    alignSelf: 'flex-end',
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#ffedd5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionSearchField: {
    flex: 1,
    minHeight: IS_WEB ? 48 : 40,
    borderRadius: 14,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingHorizontal: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    ...(IS_WEB ? { boxShadow: '0 2px 8px rgba(15, 23, 42, 0.10)' } : {}),
  },
  sectionSearchFieldFocused: {
    borderColor: '#ea580c',
    ...(IS_WEB ? { boxShadow: '0 0 0 3px rgba(249, 115, 22, 0.22)' } : {}),
  },
  sectionSearchIcon: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: '#ffedd5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionSearchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: IS_WEB ? 42 : 34,
    fontSize: IS_WEB ? 15 : 13,
    fontWeight: '600',
    color: '#0f172a',
    paddingVertical: 0,
    fontFamily: IS_WEB ? "'Roboto', sans-serif" : 'Roboto_500Medium',
  },
  sectionClearSearch: { padding: 8 },
  sectionResetButton: {
    minHeight: Platform.OS === 'web' ? 42 : 36,
    borderRadius: 999,
    paddingHorizontal: 14,
    backgroundColor: '#fff7ed',
    borderWidth: 1,
    borderColor: '#fdba74',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionResetButtonText: { color: '#f97316', fontSize: 12, fontWeight: '800', fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
  storyCardsStack: { gap: 12 },
  storyCardsStackMobile: { gap: 0 },
  emptyFeedBox: {
    minHeight: 240,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    marginVertical: 14,
    marginHorizontal: IS_WEB ? 0 : 12,
    ...Platform.select({
      web: { boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)' },
      default: { elevation: 2, shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 6 },
    }),
  },
  emptyFeedIconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#fef2f2',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyFeedTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#1e293b',
    marginBottom: 6,
    textAlign: 'center',
    fontFamily: IS_WEB ? "'Roboto', sans-serif" : 'Roboto_700Bold',
  },
  emptyFeedSubtitle: {
    fontSize: 13,
    color: '#64748b',
    textAlign: 'center',
    maxWidth: 320,
    lineHeight: 18,
    fontFamily: IS_WEB ? "'Roboto', sans-serif" : 'Roboto_400Regular',
  },
});

const ecomeRowStyles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10, marginBottom: 12, alignItems: 'stretch' },
  rowCompact: { paddingHorizontal: 10, paddingTop: 10, marginBottom: 6 },
  cell: { flex: 1, minWidth: 0, backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#d1d5db', borderRadius: 9, overflow: 'hidden' },
  image: { width: '100%', height: 120, backgroundColor: '#f3f4f6' },
  imageFallback: { alignItems: 'center', justifyContent: 'center' },
  body: { padding: 8, flex: 1 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 6 },
  badge: { color: '#e21111', fontSize: 9, fontWeight: '900', letterSpacing: 0.6, backgroundColor: '#f5d8d7', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 2, fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
  category: { flex: 1, textAlign: 'right', color: '#64748b', fontSize: 10, fontWeight: '700', fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  title: { color: '#0f172a', fontSize: 13, fontWeight: '800', lineHeight: 18, fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
  price: { color: '#e21111', fontSize: 14, fontWeight: '900', marginTop: 6, fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
  footer: { borderTopWidth: 1, borderTopColor: '#e5e7eb', marginTop: 8, paddingTop: 7, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  seller: { flex: 1, color: '#64748b', fontSize: 10.5, fontWeight: '600', fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
});

const ecomeTopStyles = StyleSheet.create({
  wrap: {
    marginBottom: 12,
    marginHorizontal: 10,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingVertical: 10,
    ...Platform.select({
      web: { boxShadow: '0 2px 10px rgba(15, 23, 42, 0.06), 0 1px 3px rgba(15, 23, 42, 0.04)' },
      default: { elevation: 2, shadowColor: '#0f172a', shadowOpacity: 0.06, shadowRadius: 6 },
    }),
  },
  wrapCompact: { marginBottom: 6 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 12, marginBottom: 8 },
  heading: { color: '#0f172a', fontSize: 16, fontWeight: '800', fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
  viewAll: { color: '#dc2626', fontSize: 13, fontWeight: '800', fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
  listContent: { paddingHorizontal: 12, gap: ECOME_CARD_GAP },
  card: { flex: 0, width: ECOME_CARD_W },
});

const ecomeStyles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 12,
    ...Platform.select({
      web: { boxShadow: '0 2px 10px rgba(15, 23, 42, 0.06), 0 1px 3px rgba(15, 23, 42, 0.04)' },
      default: { elevation: 2, shadowColor: '#0f172a', shadowOpacity: 0.06, shadowRadius: 6 },
    }),
  },
  image: { width: 126, minHeight: 174, backgroundColor: '#f3f4f6' },
  imageFallback: { alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, padding: 13, minWidth: 0 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 7 },
  badge: { color: '#dc2626', fontSize: 10, fontWeight: '900', letterSpacing: 0.8, backgroundColor: '#fef2f2', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 4, fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
  category: { flex: 1, textAlign: 'right', color: '#64748b', fontSize: 10.5, fontWeight: '700', fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  title: { color: '#0f172a', fontSize: 15, fontWeight: '800', lineHeight: 20, fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
  description: { color: '#64748b', fontSize: 12, lineHeight: 17, marginTop: 5, fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
  metaRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginTop: 9 },
  price: { color: '#dc2626', fontSize: 16, fontWeight: '900', fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
  quantity: { color: '#64748b', fontSize: 11, fontWeight: '700', fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  footer: { borderTopWidth: 0.5, borderTopColor: '#fafafa', marginTop: 10, paddingTop: 9, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  seller: { flex: 1, color: '#64748b', fontSize: 11, fontWeight: '600', fontFamily: Platform.OS === 'ios' ? 'Roboto_700Bold' : 'Roboto' },
  cta: { color: '#802a15', fontSize: 11, fontWeight: '800', fontFamily: Platform.OS === 'ios' ? 'Roboto_900Black' : 'Roboto' },
});

const popupStyles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 50, justifyContent: 'flex-end', alignItems: 'center', padding: 16, paddingBottom: 88, pointerEvents: 'box-none' },
  card: {
    width: '92%', maxWidth: 480, overflow: 'hidden', borderRadius: 0,
    backgroundColor: '#fff', borderWidth: 1, borderColor: '#e2e8f0',
    shadowColor: '#0f172a', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.24, shadowRadius: 18, elevation: 12,
  },
  cardLeft: { alignSelf: 'flex-start' },
  cardRight: { alignSelf: 'flex-end' },
  image: { width: '100%', height: 220, backgroundColor: '#f1f5f9' },
  close: { position: 'absolute', zIndex: 2, right: 8, top: 8, width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(15,23,42,0.82)', alignItems: 'center', justifyContent: 'center' },
  label: { position: 'absolute', left: 0, bottom: 0, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: 'rgba(15,23,42,0.88)' },
  labelText: { color: '#fff', fontSize: 9, fontWeight: '800', letterSpacing: 0.7 },
});
