import { useQuickMenuRedirect } from '../utils/useQuickMenuRedirect';
import React, { useEffect, useMemo, useState } from 'react';
import {
  View, TouchableOpacity, StyleSheet,
  ScrollView, Share, Linking, Clipboard, Platform, ImageBackground,
} from 'react-native';
import Text from '../components/RobotoText'; // Roboto (web + android + ios) — login pages jaisa
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { UserStore } from '../store/UserStore';
import { AuthAPI } from '../auth/ClientAPI/AuthApi';
import QRCode from 'react-native-qrcode-svg';
import { Image } from 'react-native';
import { normalizeReferral, resolveReferralShare } from '../utils/Referralservice';
import ModuleWebHeader from '../components/Modulewebheader';
import { useTheme } from '../contexts/ThemeContext';

const APP_NAME = 'RTI App';
const buildReferMessage = (code = '', link = '') => (
  `Join ${APP_NAME} using my referral code: ${code || 'RTI'}\n\n` +
  `Sign up, verify your mobile number and take a subscription.\n\n` +
  (link ? `Join: ${link}` : '')
);

const PLATFORMS = [
  { id: 'whatsapp', label: 'WhatsApp', icon: 'logo-whatsapp', color: '#25D366', bg: '#e9fbe9', getUrl: (msg) => `https://wa.me/?text=${encodeURIComponent(msg)}` },
  { id: 'whatsapp_status', label: 'WhatsApp Status', icon: 'logo-whatsapp', color: '#128C7E', bg: '#e0f4f2', getUrl: (msg) => `https://wa.me/?text=${encodeURIComponent(msg)}` },
  { id: 'gmail', label: 'Gmail', icon: 'mail-outline', color: '#EA4335', bg: '#fde9e7', getUrl: (msg) => `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(`${APP_NAME} Referral`)}&body=${encodeURIComponent(msg)}` },
  {
    id: 'sms',
    label: 'SMS',
    icon: 'chatbubble-outline',
    color: '#6366f1',
    bg: '#eeeffd',
    getUrl: (msg) => Platform.OS === 'ios' ? `sms:&body=${encodeURIComponent(msg)}` : `sms:?body=${encodeURIComponent(msg)}`,
  },
  { id: 'more', label: 'More Options', icon: 'share-social-outline', color: '#64748b', bg: '#f1f5f9', isNativeShare: true },
];

function ReferScreen__Inner({ navigation }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const insets = useSafeAreaInsets();
  const [copied, setCopied] = useState(false);
  const [summary, setSummary] = useState(null);
    const [loading, setLoading] = useState(true);
  const [eligible, setEligible] = useState(false);
  const [apiReferral, setApiReferral] = useState(null); // backend: { code, link, qr, qrIsImage }

  useEffect(() => {
    let mounted = true;

    const load = async () => {
      const cu = await UserStore.getCurrentUser();
      if (mounted) setEligible(Boolean(cu?.is_subscribed));
      const localSummary = await UserStore.getReferralSummary();
      if (mounted) setSummary(localSummary);

      const apiResult = await AuthAPI.getReferrals().catch(() => ({ ok: false }));

      if (mounted && apiResult.ok) {
        const referral = normalizeReferral(apiResult.data);
        const root = referral.raw;
        setApiReferral(referral);
        const referralCount = Number(root.total_referrals ?? root.referral_count ?? 0);
        const totalCommission = Number(root.total_commission ?? root.commission ?? 0);
        const currentTier = UserStore.getReferralTier(referralCount);
        const nextTier = UserStore.getNextReferralTier(referralCount);

        setSummary((prev) => ({
          ...prev,
          my_referral_code: referral.code || prev?.my_referral_code || '',
          referral_count: referralCount,
          total_commission: totalCommission,
          referred_users: Array.isArray(root.referred_users) ? root.referred_users : [],
          applied_referral: root.applied_referral || null,
          rank: currentTier.rank,
          bonus: currentTier.bonus,
          next_rank: nextTier,
          tiers: prev?.tiers || UserStore.getReferralTiers(),
        }));
      }

      if (mounted) setLoading(false);
    };

    load();
    return () => { mounted = false; };
  }, []);

  // API se referral code aaya to local update karo
useEffect(() => {
  if (summary?.my_referral_code) {
    UserStore.getCurrentUser().then(user => {
      if (user && summary.my_referral_code !== user.my_referral_code) {
        UserStore.updateUser(user.email, { 
          my_referral_code: summary.my_referral_code 
        });
      }
    });
  }
}, [summary?.my_referral_code]);

  const { code: referralCode, link: personalLink, qr: qrValue, qrIsImage } =
    resolveReferralShare(apiReferral, summary?.my_referral_code);
  const referMessage = useMemo(() => buildReferMessage(referralCode, personalLink), [referralCode, personalLink]);
  const nextRank = summary?.next_rank;
  const validCount = Number(summary?.referral_count || 0);
  const nextNeeded = nextRank ? Math.max(0, nextRank.min - validCount) : 0;
  // ✅ Subscription nahi li to referral screen locked rahegi
  if (!loading && !eligible) {
    return (
           <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
        <View style={[styles.root, nativeDark && { backgroundColor: theme.pageBg }]}>
          <ModuleWebHeader title="Refer & Earn" navigation={navigation} />
          {Platform.OS !== 'web' && (
            <ImageBackground
              source={require('../assets/images/profile-red.png')}
              resizeMode="cover"
              style={[styles.header, { paddingTop: insets.top + 8 }]}
            >
              <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} activeOpacity={0.7}>
                <Ionicons name="chevron-back" size={22} color="#ffffff" />
              </TouchableOpacity>
              <Text style={styles.headerTitle}>Refer & Earn</Text>
              <View style={{ width: 36 }} />
            </ImageBackground>
          )}
          <View style={[styles.content, Platform.OS === 'web' && styles.webContent, nativeDark && { backgroundColor: theme.pageBg }]}>
            <View style={[styles.banner, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder, borderWidth: 1 }]}>
              <Text style={styles.bannerTitle}>Referral Locked</Text>
              <Text style={[styles.bannerSub, nativeDark && { color: theme.textSecondary }]}>
                Referral code sirf un members ko milta hai jinhone role / premium subscription purchase ki hai. Subscription lene ke baad aapka referral code generate ho jayega.
              </Text>
            </View>
            <TouchableOpacity
              style={{ backgroundColor: '#1d4ed8', borderRadius: 12, paddingVertical: 14, alignItems: 'center' }}
              onPress={() => navigation.navigate('Subscription Plans')}
              activeOpacity={0.85}
            >
              <Text style={{ color: '#ffffff', fontWeight: '800', fontSize: 14 }}>Take Subscription</Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const handleCopy = (value = personalLink) => {
    if (!value) return;
    Clipboard.setString(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleShare = async (platform) => {
    if (platform.isNativeShare) {
      try {
        await Share.share(personalLink ? { message: referMessage, url: personalLink } : { message: referMessage });
      } catch (_e) {}
      return;
    }
    const url = platform.getUrl(referMessage, personalLink);
    Linking.openURL(url).catch(() => {
      Share.share({ message: referMessage });
    });
  };

  return (
      <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
    <View style={[styles.root, nativeDark && { backgroundColor: theme.pageBg }]}>
      <ModuleWebHeader title="Refer & Earn" navigation={navigation} />
      {Platform.OS !== 'web' && (
        <ImageBackground
          source={require('../assets/images/profile-red.png')}
          resizeMode="cover"
          style={[styles.header, { paddingTop: insets.top + 8 }]}
        >
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} activeOpacity={0.7}>
            <Ionicons name="chevron-back" size={22} color="#ffffff" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Refer & Earn</Text>
          <View style={{ width: 36 }} />
        </ImageBackground>
      )}

      <ScrollView contentContainerStyle={[styles.content, Platform.OS === 'web' && styles.webContent, nativeDark && { backgroundColor: theme.pageBg }]} showsVerticalScrollIndicator={false}>
        <View style={styles.banner}>
          <Text style={styles.bannerEmoji}>RTI</Text>
          <Text style={styles.bannerTitle}>Referral Bonus</Text>
                  <Text style={styles.bannerSub}>
            Referral benefits may continue for the eligible referral relationship during the applicable subscription/renewal period, subject to the referrer's continued eligibility, active required plan/status, qualifying purchases/renewals, applicable commission rules, platform policies and applicable law.
          </Text>
        </View>

        <View style={[styles.statsCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
          <View style={styles.statItem}>
            <Text style={[styles.statValue, nativeDark && { color: theme.text }]}>{summary?.rank || 'Member'}</Text>
            <Text style={[styles.statLabel, nativeDark && { color: theme.textSecondary }]}>Current Rank</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statItem}>
            <Text style={[styles.statValue, nativeDark && { color: theme.text }]}>{validCount}</Text>
            <Text style={[styles.statLabel, nativeDark && { color: theme.textSecondary }]}>Valid Referrals</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statItem}>
            <Text style={[styles.statValue, nativeDark && { color: theme.text }]}>Rs. {summary?.total_commission ?? summary?.bonus ?? 0}</Text>
            <Text style={[styles.statLabel, nativeDark && { color: theme.textSecondary }]}>Total Commission</Text>
          </View>
        </View>

        {nextRank ? (
          <View style={[styles.nextBox, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
            <Text style={[styles.nextText, nativeDark && { color: theme.text }]}>
              {nextNeeded} And with valid referrals, the {nextRank.rank} rank will be unlocked.
            </Text>
            <Text style={[styles.nextSub, nativeDark && { color: theme.textSecondary }]}>Bonus: Rs. {nextRank.bonus}</Text>
          </View>
        ) : null}

        <View style={Platform.OS === 'web' ? styles.twoCol : null}>
  <View style={[styles.linkBox, Platform.OS === 'web' && { flex: 1, marginBottom: 0 }, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
          <Text style={[styles.linkLabel, nativeDark && { color: theme.textSecondary }]}>Your Referral Code</Text>
          <View style={styles.codeRow}>
            <Text style={[styles.codeText, nativeDark && { color: theme.text }]}>{referralCode || 'Login required'}</Text>
            <TouchableOpacity
              style={[styles.copyBtn, copied && styles.copyBtnDone]}
              onPress={() => handleCopy(referralCode)}
              activeOpacity={0.8}
            >
              <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={16} color="#fff" />
              <Text style={styles.copyBtnText}>{copied ? 'Copied!' : 'Copy'}</Text>
            </TouchableOpacity>
          </View>

          <Text style={[styles.linkLabel, { marginTop: 14 }, nativeDark && { color: theme.textSecondary }]}>Your Refer Link</Text>
          <View style={[styles.linkRow, nativeDark && { backgroundColor: theme.inputBg, borderColor: theme.cardBorder }]}>
            <Text style={[styles.linkText, nativeDark && { color: theme.text }]} numberOfLines={1}>{personalLink || (loading ? 'Loading…' : 'Link not available yet')}</Text>
            <TouchableOpacity style={[styles.smallCopyBtn, nativeDark && { backgroundColor: theme.card }]} onPress={() => handleCopy(personalLink)} disabled={!personalLink} activeOpacity={0.8}>
              <Ionicons name="copy-outline" size={15} color={personalLink ? '#2563eb' : '#94a3b8'} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.linkLabel, { marginTop: 14 }, nativeDark && { color: theme.textSecondary }]}>Your Referral QR</Text>
          <View style={{ alignItems: 'center', paddingVertical: 10 }}>
            {qrValue ? (
              <View style={{ backgroundColor: '#fff', padding: 10, borderRadius: 10 }}>
                {qrIsImage ? (
                  <Image source={{ uri: qrValue }} style={{ width: 160, height: 160 }} resizeMode="contain" />
                ) : (
                  <QRCode value={qrValue} size={160} backgroundColor="#ffffff" color="#000000" />
                )}
              </View>
            ) : (
              <Text style={[styles.linkText, nativeDark && { color: theme.textSecondary }]}>{loading ? 'Loading…' : 'QR not available yet'}</Text>
            )}
          </View>
        </View>

        </View>
  <View style={Platform.OS === 'web' ? { flex: 1 } : null}>
    <Text style={[styles.sectionTitle, nativeDark && { color: theme.text }]}>Rank & Bonus</Text>
        <View style={[styles.tierBox, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
          {(summary?.tiers || UserStore.getReferralTiers()).map((tier) => (
            <View key={tier.rank} style={[styles.tierRow, nativeDark && { borderBottomColor: theme.border }]}>
              <Text style={[styles.tierRank, nativeDark && { color: theme.text }]}>{tier.rank}</Text>
              <Text style={[styles.tierMeta, nativeDark && { color: theme.textSecondary }]}>{tier.min} referrals</Text>
              <Text style={styles.tierBonus}>Rs. {tier.bonus}</Text>
            </View>
          ))}
        </View>
      </View>

      <Text style={[styles.sectionTitle, nativeDark && { color: theme.text }]}>Share via</Text>
        {(() => {
          const [primary, ...others] = PLATFORMS;
          return (
            <>
              <TouchableOpacity
                style={[styles.primaryShare, { backgroundColor: primary.color }]}
                onPress={() => handleShare(primary)}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel={`Share via ${primary.label}`}
              >
                <View style={styles.primaryIconCircle}>
                  <Ionicons name={primary.icon} size={26} color={primary.color} />
                </View>
                <Text style={styles.primaryShareText}>Share on {primary.label}</Text>
                <Ionicons name="chevron-forward" size={20} color="#ffffff" />
              </TouchableOpacity>

              <View style={styles.grid}>
                {others.map((p) => (
                  <TouchableOpacity
                    key={p.id}
                    style={[styles.platformCard, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}
                    onPress={() => handleShare(p)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={`Share via ${p.label}`}
                  >
                    <View style={[styles.iconCircle, { backgroundColor: p.bg }]}>
                      <Ionicons name={p.icon} size={24} color={p.color} />
                    </View>
                    <Text style={[styles.platformLabel, nativeDark && { color: theme.text }]} numberOfLines={1}>{p.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          );
        })()}
      </ScrollView>
    </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f8fafc' },
   header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingBottom: 16,
  },
  backBtn: {
    width: 36, height: 36,
    alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { fontSize: 19, fontWeight: '700', color: '#ffffff' },
  content: { padding: 16, paddingBottom: 40 },
webContent: {
  maxWidth: 720,
  width: '100%',
  alignSelf: 'center',
  paddingHorizontal: 24,
  paddingTop: 24,
  paddingBottom: 40,
},
twoCol: {
  flexDirection: 'row',
  gap: 14,
  marginBottom: 20,
  alignItems: 'flex-start',
},
  banner: {
    backgroundColor: '#1d4ed8', borderRadius: 20, padding: 24,
    alignItems: 'center', marginBottom: 14,
  },
  bannerEmoji: { fontSize: 22, fontWeight: '700', color: '#ffffff', marginBottom: 8, letterSpacing: 2 },
  bannerTitle: { fontSize: 24, fontWeight: '700', color: '#ffffff', marginBottom: 6 },
  bannerSub: { fontSize: 14, color: '#bfdbfe', textAlign: 'center', lineHeight: 22 },
  statsCard: {
    flexDirection: 'row', backgroundColor: '#ffffff', borderRadius: 16,
    borderWidth: 1, borderColor: '#e2e8f0', paddingVertical: 16,
    marginBottom: 12,
  },
  statItem: { flex: 1, alignItems: 'center', paddingHorizontal: 6 },
  statDivider: { width: 1, backgroundColor: '#e2e8f0' },
  statValue: { fontSize: 18, fontWeight: '700', color: '#0f172a', textAlign: 'center' },
  statLabel: { fontSize: 12.5, color: '#64748b', fontWeight: '500', marginTop: 4, textAlign: 'center' },
  nextBox: {
    backgroundColor: '#ecfdf5', borderColor: '#bbf7d0', borderWidth: 1,
    borderRadius: 14, padding: 12, marginBottom: 14,
  },
  nextText: { color: '#166534', fontSize: 14.5, fontWeight: '700' },
  nextSub: { color: '#15803d', fontSize: 13.5, fontWeight: '500', marginTop: 3 },
  linkBox: {
    backgroundColor: '#ffffff', borderRadius: 16, padding: 16,
    borderWidth: 1, borderColor: '#e2e8f0', marginBottom: 20,
  },
  linkLabel: {
    fontSize: 12.5, color: '#64748b', fontWeight: '500',
    marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.6,
  },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  codeText: { flex: 1, fontSize: 20, color: '#0f172a', fontWeight: '700', letterSpacing: 0.4 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  linkText: { flex: 1, fontSize: 14.5, color: '#334155', fontWeight: '400' },
  copyBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#2563eb', paddingHorizontal: 14, paddingVertical: 9,
    borderRadius: 10,
  },
  smallCopyBtn: {
    width: 34, height: 34, borderRadius: 10, alignItems: 'center',
    justifyContent: 'center', backgroundColor: '#eff6ff',
  },
  copyBtnDone: { backgroundColor: '#16a34a' },
  copyBtnText: { fontSize: 14.5, color: '#fff', fontWeight: '500' },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: '#0f172a', marginBottom: 12 },
  tierBox: {
    backgroundColor: '#ffffff', borderRadius: 16, borderWidth: 1,
    borderColor: '#e2e8f0', marginBottom: 22, overflow: 'hidden',
  },
  tierRow: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14,
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#f1f5f9',
  },
  tierRank: { flex: 1, fontSize: 15, fontWeight: '700', color: '#0f172a' },
  tierMeta: { width: 112, fontSize: 13.5, fontWeight: '500', color: '#64748b', textAlign: 'right' },
  tierBonus: { width: 88, fontSize: 14, fontWeight: '700', color: '#2563eb', textAlign: 'right' },
  primaryShare: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 12,
    ...(Platform.OS === 'web'
      ? { boxShadow: '0 6px 16px rgba(37,211,102,0.28)', cursor: 'pointer' }
      : { elevation: 3, shadowColor: '#25D366', shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } }),
  },
  primaryIconCircle: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: '#ffffff',
    alignItems: 'center', justifyContent: 'center',
  },
  primaryShareText: { flex: 1, fontSize: 17, color: '#ffffff', fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  platformCard: {
    flexBasis: '47%', flexGrow: 1,
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#ffffff', borderRadius: 16,
    paddingVertical: 12, paddingHorizontal: 12,
    borderWidth: 1, borderColor: '#e2e8f0',
    ...(Platform.OS === 'web'
      ? { boxShadow: '0 1px 3px rgba(15,23,42,0.06)', cursor: 'pointer' }
      : { elevation: 1 }),
  },
  iconCircle: {
    width: 46, height: 46, borderRadius: 14,
    alignItems: 'center', justifyContent: 'center',
  },
  platformLabel: { flex: 1, fontSize: 15, color: '#1e293b', fontWeight: '500' },
  platformNote: { fontSize: 10, color: '#94a3b8', textAlign: 'center', marginTop: 2 },
});


// Desktop web par ye page hamesha sidebar wale shell (QuickMenu) ke andar khulta hai
export default function ReferScreen(props) {
  const redirecting = useQuickMenuRedirect(props.navigation, 'Refer');
  if (redirecting) return null;
  return <ReferScreen__Inner {...props} />;
}
