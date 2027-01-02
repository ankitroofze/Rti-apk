import { useQuickMenuRedirect } from '../utils/useQuickMenuRedirect';
import { smartGoBack } from '../utils/smartBack';
import React, { useState, useCallback } from 'react';
import {
  View, ScrollView, TouchableOpacity,
  StyleSheet, Platform, StatusBar, Alert,
  useWindowDimensions, Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { UserStore } from '../store/UserStore';
import { useToast } from '../components/ui/ToastProvider';
import Text from '../components/RobotoText';
import ModuleWebHeader from '../components/Modulewebheader';
import ModuleMobileHeader from '../components/ModuleMobileHeader';
import AdVideoPlayer from '../components/AdVideoPlayer';
import { useTheme } from '../contexts/ThemeContext';

// ── Design Tokens ───
const C = {
  orange:       '#b91c1c',
  orangeLight:  '#FEF2F2',
  orangeMid:    '#FECACA',
  orangeBorder: '#FEE2E2',
  orangeDark:   '#991B1B',
  green:        '#16a34a',
  greenLight:   '#f0fdf4',
  greenBorder:  '#bbf7d0',
  red:          '#ef4444',
  redLight:     '#fff0f0',
  white:        '#ffffff',
  bg:           '#F8F8F8',
  text:         '#111111',
  textSub:      '#888888',
  border:       '#EEEEEE',
};

const SAFE_TOP = Platform.OS === 'android'
  ? (StatusBar.currentHeight || 24) + 10
  : 54;

// ── Credit Meter ───────────────────────────────────────────────────────────────
function CreditMeter({ credits, total = 20, nativeDark, theme }) {
  const pct = Math.min(100, Math.round((credits / total) * 100));
  const color = credits === 0 ? C.red : credits <= 3 ? '#dc2626' : C.orange;
  return (
    <View style={[cm.wrap, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
      <View style={cm.topRow}>
        <View style={cm.left}>
          <Text style={[cm.label, nativeDark && { color: theme.textSecondary }]}>Ad Credits</Text>
          <View style={cm.countRow}>
            <Text style={[cm.count, { color }]}>{credits}</Text>
            <Text style={[cm.countSub, nativeDark && { color: theme.textSecondary }]}> remaining</Text>
          </View>
        </View>
        <View style={[cm.badge, { backgroundColor: color + '18', borderColor: color + '44' }]}>
          <Ionicons name="flash" size={14} color={color} />
          <Text style={[cm.badgeText, { color }]}>{pct}% left</Text>
        </View>
      </View>
      <View style={[cm.bar, nativeDark && { backgroundColor: theme.inputBg }]}>
        <View style={[cm.fill, { width: `${pct}%`, backgroundColor: color }]} />
      </View>
      <View style={cm.hint}>
        <Ionicons name="information-circle-outline" size={12} color={nativeDark ? theme.textSecondary : C.textSub} />
        <Text style={[cm.hintText, nativeDark && { color: theme.textSecondary }]}>1 credit per post · 1 credit per edit</Text>
      </View>
    </View>
  );
}
const cm = StyleSheet.create({
  wrap:     { backgroundColor: C.white, borderRadius: 18, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: C.orangeBorder },
  topRow:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 },
  left:     { flex: 1 },
  label:    { fontSize: 11, fontWeight: '800', color: C.textSub, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 4 },
  countRow: { flexDirection: 'row', alignItems: 'baseline' },
  count:    { fontSize: 36, fontWeight: '900' },
  countSub: { fontSize: 14, color: C.textSub, fontWeight: '500' },
  badge:    { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, borderWidth: 1 },
  badgeText:{ fontSize: 12, fontWeight: '700' },
  bar:      { height: 8, backgroundColor: '#F0F0F0', borderRadius: 99, overflow: 'hidden', marginBottom: 8 },
  fill:     { height: '100%', borderRadius: 99 },
  hint:     { flexDirection: 'row', alignItems: 'center', gap: 4 },
  hintText: { fontSize: 11, color: C.textSub },
});

// ── Empty State ────────────────────────────────────────────────────────────────
function EmptyAds({ onPost, hasCredits, nativeDark, theme }) {
  return (
    <View style={[em.wrap, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
      <View style={[em.iconCircle, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
        <Ionicons name="megaphone-outline" size={36} color={C.orange} />
      </View>
      <Text style={[em.title, nativeDark && { color: theme.text }]}>No Ads Yet</Text>
      <Text style={[em.sub, nativeDark && { color: theme.textSecondary }]}>
        {hasCredits
          ? 'You have credits! Post your first ad now.'
          : 'Buy a credit plan to start advertising.'}
      </Text>
      <TouchableOpacity style={em.btn} onPress={onPost} activeOpacity={0.85}>
        <Ionicons name={hasCredits ? 'add-circle-outline' : 'flash-outline'} size={16} color="#fff" />
        <Text style={em.btnText}>
          {hasCredits ? 'Post First Ad' : 'Buy Credits'}
        </Text>
      </TouchableOpacity>
    </View>
  );
}
const em = StyleSheet.create({
  wrap:       { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24 },
  iconCircle: { width: 80, height: 80, borderRadius: 40, backgroundColor: C.orangeLight, alignItems: 'center', justifyContent: 'center', marginBottom: 16, borderWidth: 2, borderColor: C.orangeBorder },
  title:      { fontSize: 18, fontWeight: '800', color: C.text, marginBottom: 8 },
  sub:        { fontSize: 13, color: C.textSub, textAlign: 'center', marginBottom: 20, lineHeight: 19 },
  btn:        { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.orange, borderRadius: 14, paddingHorizontal: 22, paddingVertical: 12 },
  btnText:    { color: '#fff', fontSize: 14, fontWeight: '800' },
});

// ── Ad Status Badge ────────────────────────────────────────────────────────────
function StatusBadge({ status }) {
  const map = {
    active:  { bg: C.greenLight,  border: C.greenBorder, color: C.green,  label: 'Active',  icon: 'checkmark-circle' },
    pending: { bg: '#fefce8',     border: '#fde68a',     color: '#b45309', label: 'Pending', icon: 'time-outline' },
    expired: { bg: '#f3f4f6',     border: '#e5e7eb',     color: '#6b7280', label: 'Expired', icon: 'close-circle-outline' },
  };
  const cfg = map[status] || map.active;
  return (
    <View style={[sb.badge, { backgroundColor: cfg.bg, borderColor: cfg.border }]}>
      <Ionicons name={cfg.icon} size={11} color={cfg.color} />
      <Text style={[sb.text, { color: cfg.color }]}>{cfg.label}</Text>
    </View>
  );
}
const sb = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 20, borderWidth: 1 },
  text:  { fontSize: 11, fontWeight: '700' },
});

// ── Ad Card ────────────────────────────────────────────────────────────────────
function AdCard({ ad, onEdit, onDelete, isWeb, isWide, nativeDark, theme }) {
  const date = ad.created_at
    ? new Date(ad.created_at).toLocaleDateString('en-IN')
    : '—';
  const updatedDate = ad.updated_at
    ? new Date(ad.updated_at).toLocaleDateString('en-IN')
    : null;
  // ✅ NEW: start / end date (DD-MM-YYYY) — web jaisa Android me bhi dikhega
  const fmtAdDate = (v) => {
    const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
  };
  const startLabel = fmtAdDate(ad.start_date);
  const endLabel = fmtAdDate(ad.end_date);
  const imageUrls = Array.from(new Set([
    ad.photo,
    ad.image,
    ...(Array.isArray(ad.images) ? ad.images.map((item) => typeof item === 'string' ? item : (item?.url || item?.image_url || item?.image || '')) : []),
  ].filter(Boolean)));
  const coverImage = imageUrls[0] || '';

  return (
    <View style={[ac.card, isWeb && ac.cardWeb, isWide && ac.cardWide, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
      {/* Cover image */}
      <View style={ac.cover}>
        {coverImage ? (
          <Image source={{ uri: coverImage }} style={ac.coverImg} resizeMode="contain" />
        ) : ad.video ? (
          <AdVideoPlayer uri={ad.video} style={ac.coverVideo} />
        ) : (
          <View style={[ac.coverPlaceholder, nativeDark && { backgroundColor: theme.inputBg }]}>
            <Ionicons name="megaphone-outline" size={34} color={C.orangeMid} />
          </View>
        )}
        <View style={ac.coverBadgeLeft}>
          <StatusBadge status={ad.status || 'active'} />
        </View>
        <View style={ac.coverBadgeRight}>
          {ad.video ? (
            <View style={ac.mediaChip}><Ionicons name="videocam" size={12} color="#fff" /></View>
          ) : null}
          {imageUrls.length > 1 ? (
            <View style={ac.mediaChip}>
              <Ionicons name="images-outline" size={12} color="#fff" />
              <Text style={ac.mediaChipText}>{imageUrls.length}</Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* Body */}
      <View style={ac.body}>
        <Text style={[ac.title, nativeDark && { color: theme.text }]} numberOfLines={2}>{ad.title || 'Untitled Ad'}</Text>
        <Text style={[ac.desc, nativeDark && { color: theme.textSecondary }]} numberOfLines={2}>{ad.description || '—'}</Text>

        <View style={ac.chipRow}>
          <View style={[ac.chip, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
            <Ionicons name="time-outline" size={12} color={C.orange} />
            <Text style={[ac.chipText, nativeDark && { color: theme.textSecondary }]}>{updatedDate ? `Edited ${updatedDate}` : `Posted ${date}`}</Text>
          </View>
          {startLabel ? (
            <View style={[ac.chip, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
              <Ionicons name="calendar-outline" size={12} color={C.orange} />
              <Text style={[ac.chipText, nativeDark && { color: theme.textSecondary }]}>Start {startLabel}</Text>
            </View>
          ) : null}
          {endLabel ? (
            <View style={[ac.chip, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
              <Ionicons name="flag-outline" size={12} color={C.orange} />
              <Text style={[ac.chipText, nativeDark && { color: theme.textSecondary }]}>End {endLabel}</Text>
            </View>
          ) : null}
        </View>

        {ad.redirect ? (
          <View style={[ac.redirectRow, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
            <Ionicons name="link-outline" size={13} color={C.orange} />
            <Text style={[ac.redirectText, nativeDark && { color: theme.textSecondary }]} numberOfLines={1}>
              Redirect: <Text style={{ fontWeight: '700', color: C.orangeDark }}>{ad.redirect}</Text>
            </Text>
          </View>
        ) : null}

        <View style={ac.btnRow}>
          <TouchableOpacity style={ac.editBtn} onPress={() => onEdit(ad)} activeOpacity={0.85}>
            <Ionicons name="create-outline" size={15} color="#fff" />
            <Text style={ac.editBtnText}>Edit</Text>
            <View style={ac.creditPill}><Text style={ac.creditPillText}>1 credit</Text></View>
          </TouchableOpacity>
          <TouchableOpacity style={ac.deleteBtn} onPress={() => onDelete(ad.id)} activeOpacity={0.8}>
            <Ionicons name="trash-outline" size={16} color={C.orange} />
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}
const ac = StyleSheet.create({
  card: {
    backgroundColor: C.white, borderRadius: 16, overflow: 'hidden',
    marginBottom: 14,
    borderWidth: 1, borderColor: '#EDE8E1',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06, shadowRadius: 12, elevation: 3,
  },
  cardWeb:  { marginBottom: 0, width: '100%' },
  cardWide: { width: '48.8%' },

  cover:    { width: '100%', height: 150, backgroundColor: C.orangeLight },
  coverImg: { width: '100%', height: '100%' },
  coverVideo: { width: '100%', height: '100%' },
  coverPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.orangeLight },
  coverBadgeLeft:  { position: 'absolute', top: 10, left: 10 },
  coverBadgeRight: { position: 'absolute', top: 10, right: 10, flexDirection: 'row', gap: 6 },
  mediaChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.6)' },
  mediaChipText: { color: '#fff', fontSize: 11, fontWeight: '800' },

  body:  { padding: 14 },
  title: { fontSize: 15, fontWeight: '800', color: C.text, marginBottom: 4, lineHeight: 20 },
  desc:  { fontSize: 12.5, color: C.textSub, lineHeight: 18, marginBottom: 10 },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
  chip:    { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, backgroundColor: C.orangeLight, borderWidth: 1, borderColor: C.orangeBorder },
  chipText:{ fontSize: 11, fontWeight: '600', color: C.orangeDark },

  redirectRow: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#FAFAFA', borderRadius: 10, borderWidth: 1, borderColor: C.border,
    paddingHorizontal: 10, paddingVertical: 8, marginBottom: 12,
  },
  redirectText: { fontSize: 12, color: C.textSub, flex: 1 },

  btnRow:      { flexDirection: 'row', gap: 8 },
  editBtn:     { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 42, borderRadius: 12, backgroundColor: C.orange },
  editBtnText: { fontSize: 14, fontWeight: '800', color: '#fff' },
  creditPill:  { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.22)' },
  creditPillText: { fontSize: 10.5, fontWeight: '700', color: '#fff' },
  deleteBtn:   { width: 42, height: 42, borderRadius: 12, backgroundColor: C.orangeLight, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.orangeMid },
});

// ── Main Screen ────────────────────────────────────────────────────────────────
function MyAdsScreen__Inner({ navigation }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const { showToast } = useToast();
  const [credits, setCredits]   = useState(0);
  const [ads, setAds]           = useState([]);
  const [adPlan, setAdPlan]     = useState(null);
  const [loading, setLoading]   = useState(true);

  const { width: windowWidth } = useWindowDimensions();
  const isWeb   = Platform.OS === 'web';
  const isWide  = isWeb && windowWidth >= 860;
  const isCompactWeb = isWeb && windowWidth <= 640;

  const loadData = useCallback(async () => {
    setLoading(true);
    const summary = await UserStore.getAdCreditsSummary();
    if (summary) {
      setCredits(summary.credits || 0);
      setAds(Array.isArray(summary.ads) ? summary.ads : []);
      setAdPlan(summary.ad_subscription || null);
    }
    setLoading(false);
  }, []);

  useFocusEffect(useCallback(() => { loadData(); }, [loadData]));

  const handlePostAd = () => {
    if (credits <= 0) {
      if (Platform.OS === 'web') {
        showToast('You have no ad credits left. Redirecting to plans...', 'error');
        navigation.navigate('AdPlans', { returnTo: 'MyAds' });
        return;
      }
      Alert.alert(
        'No Credits',
        'You have no ad credits left. Buy a plan to continue posting ads.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Buy Credits', onPress: () => navigation.navigate('AdPlans', { returnTo: 'MyAds' }) },
        ]
      );
      return;
    }
    navigation.navigate('Advertise');
  };
  const handleEdit = (ad) => {
    const openEditPage = () => navigation.navigate('Advertise', { editAd: ad, useCredit: true });

    if (credits <= 0) {
      if (Platform.OS === 'web') {
        globalThis.alert?.('You need 1 credit to edit an ad. Buy more credits to continue.');
        return;
      }
      Alert.alert(
        'No Credits',
        'You need 1 credit to edit an ad. Buy more credits to continue.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Buy Credits', onPress: () => navigation.navigate('AdPlans', { returnTo: 'MyAds' }) },
        ]
      );
      return;
    }

    if (Platform.OS === 'web') {
      showToast('1 credit will be deducted when you submit the edit.', 'info');
      openEditPage();
      return;
    }
    Alert.alert(
      'Edit Ad',
      'If you edit the ad, 1 credit will be deducted at the time of submission. Continue?',
      [
        { text: 'No', style: 'cancel' },
        {
          text: 'Yes',
          onPress: openEditPage,
        },
      ]
    );
  };

  const handleDelete = (adId) => {
    const doDelete = async () => {
      const result = await UserStore.deleteAd(adId);
      if (result.ok) {
        setAds(prev => prev.filter(a => a.id !== adId));
      } else {
        if (Platform.OS === 'web') {
          showToast(result.message, 'error');
        } else {
          Alert.alert('Notice', result.message);
        }
      }
    };

    Alert.alert(
      'Delete Ad',
      'Are you sure you want to delete this ad? This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: doDelete },
      ]
    );
  };
  // ── WEB LAYOUT ──────────────────────────────────────────────────────────────
  if (isWeb) {
    return (
      <View style={ws.root}>
        {/* Top Bar — profile-red image header */}
        <ModuleWebHeader
          title="My Ads"
          navigation={navigation}
          onBack={() => smartGoBack(navigation, 'Settings')}
        />

        <ScrollView
          style={ws.scroll}
          contentContainerStyle={[ws.scrollContent, isCompactWeb && ws.scrollContentCompact]}
          showsVerticalScrollIndicator={false}
        >
          <View style={ws.innerWrap}>

            {/* Page Heading */}
            <View style={[ws.pageHeadRow, isCompactWeb && ws.pageHeadRowCompact]}>
              <View style={isCompactWeb && ws.pageHeadTextCompact}>
                <Text style={[ws.pageTitle, isCompactWeb && ws.pageTitleCompact]}>My Advertisements</Text>
                <Text style={ws.pageSub}>Manage your ads and credit balance.</Text>
              </View>
              <TouchableOpacity
                style={[ws.postBtn, isCompactWeb && ws.postBtnCompact, credits <= 0 && ws.postBtnDim]}
                onPress={handlePostAd}
                disabled={credits <= 0}
                activeOpacity={0.85}
              >
                <Ionicons name="add-circle-outline" size={17} color="#fff" />
                <Text style={ws.postBtnText}>Post New Ad</Text>
              </TouchableOpacity>
            </View>

            {/* Stats Row */}
            <View style={[ws.statsRow, isCompactWeb && ws.statsRowCompact]}>
              {/* Credit Meter */}
              <View style={[ws.statCard, isCompactWeb && ws.statCardCompact]}>
                <CreditMeter credits={credits} total={adPlan?.credits || 20} />
                <TouchableOpacity
                  style={ws.buyMoreBtn}
                  onPress={() => navigation.navigate('AdPlans', { returnTo: 'MyAds' })}
                  activeOpacity={0.8}
                >
                  <Ionicons name="flash-outline" size={14} color={C.orange} />
                  <Text style={ws.buyMoreText}>Buy More Credits</Text>
                </TouchableOpacity>
              </View>

              {/* Plan Info */}
              <View style={[ws.statCard, isCompactWeb && ws.statCardCompact]}>
                <Text style={ws.statCardTitle}>Current Plan</Text>
                {adPlan ? (
                  <>
                    <Text style={ws.planName}>{adPlan.plan_name}</Text>
                    <View style={ws.planMetaRow}>
                      <View style={ws.planMeta}>
                        <Ionicons name="flash" size={13} color={C.orange} />
                        <Text style={ws.planMetaText}>{adPlan.credits} credits purchased</Text>
                      </View>
                      <View style={ws.planMeta}>
                        <Ionicons name="calendar-outline" size={13} color={C.orange} />
                        <Text style={ws.planMetaText}>
                          Purchased {adPlan.purchased_at
                            ? new Date(adPlan.purchased_at).toLocaleDateString('en-IN')
                            : '—'}
                        </Text>
                      </View>
                      <View style={ws.planMeta}>
                        <Ionicons name="pricetag-outline" size={13} color={C.orange} />
                        <Text style={ws.planMetaText}>₹{adPlan.price}</Text>
                      </View>
                    </View>
                  </>
                ) : (
                  <View style={ws.noPlanWrap}>
                    <Text style={ws.noPlanText}>No active plan</Text>
                    <TouchableOpacity
                      style={ws.buyPlanBtn}
                      onPress={() => navigation.navigate('AdPlans', { returnTo: 'MyAds' })}
                      activeOpacity={0.85}
                    >
                      <Text style={ws.buyPlanBtnText}>View Plans →</Text>
                    </TouchableOpacity>
                    <Text style={ws.noPlanNote}>Note: Your plan is not active. Buy a plan to post ads.</Text>
                  </View>
                )}
              </View>

              {/* Ads count */}
              <View style={[ws.statCard, isCompactWeb && ws.statCardCompact]}>
                <Text style={ws.statCardTitle}>Total Ads</Text>
                <Text style={ws.statBigNum}>{ads.length}</Text>
                <Text style={ws.statSubLabel}>advertisements posted</Text>
              </View>
            </View>

            {/* Ads List */}
            <View style={ws.adsSection}>
              <Text style={ws.adsSectionTitle}>Your Ads</Text>
              {loading ? (
                <Text style={ws.loadingText}>Loading...</Text>
              ) : ads.length === 0 ? (
                <EmptyAds onPost={handlePostAd} hasCredits={credits > 0} />
              ) : (
                <View style={[ws.adsGrid, isWide && ws.adsGridWide]}>
                  {ads.map(ad => (
                    <AdCard
                      key={ad.id}
                      ad={ad}
                      onEdit={handleEdit}
                      onDelete={handleDelete}
                      isWeb
                      isWide={isWide}
                    />
                  ))}
                </View>
              )}
            </View>

          </View>
        </ScrollView>
      </View>
    );
  }

  // ── MOBILE LAYOUT ───────────────────────────────────────────────────────────
  return (
    <View style={[s.root, nativeDark && { backgroundColor: theme.pageBg }]}>

      {/* Header — profile-red image */}
      <ModuleMobileHeader
        title="My Advertisements"
        navigation={navigation}
        onBack={() => smartGoBack(navigation, 'Settings')}
        rightExtra={(
          <TouchableOpacity
            style={s.headerBuyBtn}
            onPress={() => navigation.navigate('AdPlans', { returnTo: 'MyAds' })}
            activeOpacity={0.8}
          >
            <Ionicons name="flash" size={14} color="#ffffff" />
            <Text style={s.headerBuyText}>Buy Credits</Text>
          </TouchableOpacity>
        )}
      />

      <ScrollView style={[s.scroll, nativeDark && { backgroundColor: theme.pageBg }]} contentContainerStyle={s.scrollContent} showsVerticalScrollIndicator={false}>

        {/* Credit Meter */}
        <CreditMeter credits={credits} total={adPlan?.credits || 20} nativeDark={nativeDark} theme={theme} />

        {/* Plan Info */}
        {adPlan && (
          <View style={[s.planCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
            <View style={s.planLeft}>
             <Text style={[s.planLabel, nativeDark && { color: theme.textSecondary }]}>Current Plan</Text>
              <Text style={[s.planName, nativeDark && { color: theme.text }]}>{adPlan.plan_name}</Text>
              <Text style={[s.planMeta, nativeDark && { color: theme.textSecondary }]}>{adPlan.credits} credits purchased · ₹{adPlan.price}{adPlan.purchased_at ? <> · <Text>Purchased</Text> {new Date(adPlan.purchased_at).toLocaleDateString('en-IN')}</> : ''}</Text>
            </View>
            <TouchableOpacity
              style={s.upgradePill}
              onPress={() => navigation.navigate('AdPlans', { returnTo: 'MyAds' })}
              activeOpacity={0.8}
            >
              <Text style={s.upgradePillText}>Upgrade</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Ads List */}
        <View style={s.adsSection}>
        <Text style={[s.sectionTitle, nativeDark && { color: theme.text }]}>Your Ads · {ads.length} advertisements posted</Text>
          {loading ? (
            <Text style={[s.loadingText, nativeDark && { color: theme.textSecondary }]}>Loading...</Text>
          ) : ads.length === 0 ? (
            <EmptyAds onPost={handlePostAd} hasCredits={credits > 0} nativeDark={nativeDark} theme={theme} />
          ) : (
            ads.map(ad => (
              <AdCard
                key={ad.id}
                ad={ad}
                onEdit={handleEdit}
                onDelete={handleDelete}
                isWeb={false}
                nativeDark={nativeDark}
                theme={theme}
              />
            ))
          )}
        </View>

        <View style={{ height: 100 }} />
      </ScrollView>

      {/* Fixed Bottom Post Button */}
      <View style={[s.bottomBar, nativeDark && { backgroundColor: theme.card, borderTopColor: theme.cardBorder }]}>
        <View style={s.bottomLeft}>
          <Ionicons name="flash" size={16} color={credits <= 0 ? (nativeDark ? theme.textMuted : C.textSub) : C.orange} />
          <Text style={[s.bottomCredits, nativeDark && { color: theme.text }, credits <= 0 && { color: nativeDark ? theme.textMuted : C.textSub }]}>
            {credits} credits left
          </Text>
        </View>
        <TouchableOpacity
          style={[s.postBtn, credits <= 0 && s.postBtnDim]}
          onPress={handlePostAd}
          disabled={credits <= 0}
          activeOpacity={0.85}
        >
          <Ionicons name="add-circle-outline" size={18} color="#fff" />
          <Text style={s.postBtnText}>Post New Ad</Text>
        </TouchableOpacity>
      </View>

    </View>
  );
}

// ── Mobile Styles ──────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingTop: SAFE_TOP, paddingBottom: 14, paddingHorizontal: 16,
    backgroundColor: '#b91c1c',
    borderBottomWidth: 1, borderBottomColor: '#991b1b',
    elevation: 3,
    shadowColor: C.orange, shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07, shadowRadius: 6,
  },
  backBtn:       { padding: 8, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.16)', marginRight: 10 },
  headerTitle:   { flex: 1, fontSize: 17, fontWeight: '800', color: '#ffffff' },
  headerBuyBtn:  { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)' },
  headerBuyText: { fontSize: 12, fontWeight: '700', color: '#ffffff' },

  scroll:        { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 120 },

  planCard: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: C.white, borderRadius: 16,
    padding: 14, marginBottom: 14,
    borderWidth: 1, borderColor: C.orangeBorder,
  },
  planLeft:    { flex: 1 },
  planLabel:   { fontSize: 10, fontWeight: '800', color: C.orange, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 2 },
  planName:    { fontSize: 15, fontWeight: '800', color: C.text, marginBottom: 2 },
  planMeta:    { fontSize: 12, color: C.textSub },
  upgradePill: { paddingHorizontal: 14, paddingVertical: 7, backgroundColor: C.orange, borderRadius: 20 },
  upgradePillText: { color: '#fff', fontSize: 12, fontWeight: '700' },

  adsSection:   { marginBottom: 14 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: C.text, marginBottom: 12 },
  loadingText:  { fontSize: 13, color: C.textSub, textAlign: 'center', paddingVertical: 20 },

  bottomBar: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: C.white,
    paddingHorizontal: 20, paddingVertical: 14, paddingBottom: 28,
    borderTopWidth: 1, borderTopColor: C.border,
    elevation: 12,
    shadowColor: C.orange, shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.08, shadowRadius: 8,
  },
  bottomLeft:    { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bottomCredits: { fontSize: 14, fontWeight: '700', color: C.orange },
  postBtn:       { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.orange, borderRadius: 14, paddingHorizontal: 20, paddingVertical: 13, elevation: 4, shadowColor: C.orange, shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.3, shadowRadius: 6 },
  postBtnDim:    { backgroundColor: '#ccc', opacity: 0.8, ...(Platform.OS === 'web' ? { cursor: 'not-allowed' } : {}) },
  postBtnText:   { color: '#fff', fontSize: 14, fontWeight: '800' },
});

// ── Web Styles ─────────────────────────────────────────────────────────────────
const ws = StyleSheet.create({
  root:        { flex: 1, backgroundColor: C.bg, minHeight: '100vh' },

  topBar:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 32, paddingVertical: 14, backgroundColor: '#b91c1c', borderBottomWidth: 1, borderBottomColor: '#991b1b' },
  topLeft:     { flexDirection: 'row', alignItems: 'center', gap: 4 },
  bcSep:       { fontSize: 15, color: 'rgba(255,255,255,0.7)', marginHorizontal: 4 },
  bcStep:      { fontSize: 13, color: 'rgba(255,255,255,0.85)' },
  bcCur:       { fontSize: 13, fontWeight: '600', color: '#ffffff' },
  backBtn:     { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', borderRadius: 8 },
  backBtnText: { fontSize: 13, fontWeight: '600', color: '#ffffff' },

  scroll:        { flex: 1 },
  scrollContent: { paddingHorizontal: 32, paddingTop: 28, paddingBottom: 60, alignItems: 'center' },
  innerWrap:     { width: '100%', maxWidth: 1100, alignSelf: 'center' },

  pageHeadRow:  { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 24, flexWrap: 'wrap', gap: 12 },
  pageTitle:    { fontSize: 24, fontWeight: '800', color: C.text, marginBottom: 4 },
  pageSub:      { fontSize: 14, color: C.textSub },
  postBtn:      { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: C.orange, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10, flexShrink: 0 },
  postBtnDim:   { backgroundColor: '#ccc', opacity: 0.8, ...(Platform.OS === 'web' ? { cursor: 'not-allowed' } : {}) },
  postBtnText:  { color: '#fff', fontSize: 14, fontWeight: '800' },

  statsRow:    { flexDirection: 'row', gap: 14, marginBottom: 24, flexWrap: 'wrap' },
  statCard:    { flex: 1, minWidth: 240, backgroundColor: C.white, borderRadius: 16, padding: 18, borderWidth: 1, borderColor: C.border },
  statCardTitle: { fontSize: 11, fontWeight: '800', color: C.textSub, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 10 },
  statBigNum:  { fontSize: 40, fontWeight: '900', color: C.text, marginBottom: 4 },
  statSubLabel:{ fontSize: 13, color: C.textSub },

  planName:    { fontSize: 18, fontWeight: '800', color: C.text, marginBottom: 10 },
  planMetaRow: { gap: 6 },
  planMeta:    { flexDirection: 'row', alignItems: 'center', gap: 6 },
  planMetaText:{ fontSize: 12, color: C.textSub, fontWeight: '500' },

  noPlanWrap:  { alignItems: 'flex-start', gap: 10 },
  noPlanText:  { fontSize: 14, color: C.textSub },
  noPlanNote:  { fontSize: 13, fontWeight: '800', color: '#dc2626', marginTop: 10 },
  buyPlanBtn:  { paddingHorizontal: 16, paddingVertical: 8, backgroundColor: C.orange, borderRadius: 10 },
  buyPlanBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },

  buyMoreBtn:  { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.border, justifyContent: 'center' },
  buyMoreText: { fontSize: 13, fontWeight: '700', color: C.orange },

  adsSection:      { width: '100%' },
  adsSectionTitle: { fontSize: 16, fontWeight: '800', color: C.text, marginBottom: 14 },
  loadingText:     { fontSize: 13, color: C.textSub, paddingVertical: 20 },
  adsGrid:         { gap: 12 },
  adsGridWide:     { flexDirection: 'row', flexWrap: 'wrap' },
});


// Desktop web par ye page hamesha sidebar wale shell (QuickMenu) ke andar khulta hai
export default function MyAdsScreen(props) {
  const redirecting = useQuickMenuRedirect(props.navigation, 'MyAds');
  if (redirecting) return null;
  return <MyAdsScreen__Inner {...props} />;
}
