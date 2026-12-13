// pages/PaymentHistoryScreen.js
// ─────────────────────────────────────────────────────────────────
// Payment History — user ne ab tak kaunsa subscription kab liya,
// kitna pay kiya, kab shuru hua, kab khatam hoga — sab ek jagah.
// Sabhi module cover karta hai: Role/Membership, Ads, E-Commerce, Quiz.
//
// Data source: GET /payment-history (user ki apni history, token se user
// pehchana jaata hai). Module + status filter, date range aur pagination
// backend se hi hota hai. Agar API fail ho jaye to purana local
// payment_history (UserStore.getPaymentSummary) fallback ke taur pe dikhta hai.
// ─────────────────────────────────────────────────────────────────
import { useQuickMenuRedirect } from '../utils/useQuickMenuRedirect';
import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ImageBackground,
  ActivityIndicator,
  RefreshControl,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { UserStore } from '../store/UserStore';
import { AuthAPI } from '../auth/ClientAPI/AuthApi';
import { buildSubscriptionInvoiceHtml, loadInvoiceLogo, canInvoicePayment, downloadInvoicePdf, getPaymentInvoiceNo, sendInvoiceEmailCopy } from '../utils/invoiceGenerator';
import { useToast } from '../components/ui/ToastProvider';
import InvoiceViewerModal from '../components/InvoiceViewerModal';
import S from '../styles/Paymenthistorystyles';
import ModuleWebHeader from '../components/Modulewebheader';
import AppNavbar from '../components/AppNavbar';
import { useTheme } from '../contexts/ThemeContext';

// ── Module meta — icon/color/label har subscription type ke liye ──
const MODULES = {
  role:  { key: 'role',  label: 'Role / Membership', icon: 'award',        color: '#7C3AED', bg: '#F3E8FF' },
  ads:   { key: 'ads',   label: 'Ads',               icon: 'volume-2',      color: '#EA580C', bg: '#FFF7ED' },
  ecom:  { key: 'ecom',  label: 'E-Commerce',        icon: 'shopping-bag',  color: '#2563EB', bg: '#EFF6FF' },
  quiz:  { key: 'quiz',  label: 'Quiz',              icon: 'help-circle',   color: '#16A34A', bg: '#F0FDF4' },
};
const STATUS_FILTERS = [
  { key: 'all',     label: 'All Status' },
  { key: 'paid',    label: 'Paid' },
  { key: 'created', label: 'Pending' },
  { key: 'failed',  label: 'Failed' },
];
const PER_PAGE = 20;
const FILTERS = [
  { key: 'all',  label: 'All' },
  { key: 'role', label: 'Role' },
  { key: 'ads',  label: 'Ads' },
  { key: 'ecom', label: 'E-Commerce' },
  { key: 'quiz', label: 'Quiz' },
];

// ── Date/time ko readable banata hai (agar backend full timestamp de raha hai to time bhi dikhega) ──
const formatDateTime = (value) => {
  if (!value) return { date: '—', time: null };
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return { date: String(value), time: null };
  const hasTime = /\d{2}:\d{2}/.test(String(value));
  const date = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const time = hasTime ? d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : null;
  return { date, time };
};

const historyDate = (label, value) => {
  if (!value) return null;
  const { date, time } = formatDateTime(value);
  return `${label} ${date}${time ? ` · ${time}` : ''}`;
};

const walletHistorySections = [
  {
    title: 'Referral Commission', icon: 'users', resultKey: 'commissions',
    fetch: AuthAPI.getWalletCommissionsApi,
    details: (row) => [
      MODULES[row.source_type?.replace(/_subscription$/, '')]?.label || 'Referral subscription',
      row.referred_user?.name || (row.referred_user?.id ? `Member #${row.referred_user.id}` : 'Referred member unavailable'),
      historyDate('Earned on', row.created_at),
      historyDate('Approved on', row.approved_at),
      row.reversal_reason,
    ],
  },
  {
    title: 'Wallet Adjustments', icon: 'credit-card', resultKey: 'transactions',
    fetch: (params) => AuthAPI.getWalletTransactionsApi({ ...params, type: ['adjustment_credit', 'adjustment_debit'] }),
    details: (row) => [
      row.direction === 'credit' ? 'Manual wallet credit' : 'Manual wallet debit',
      row.description,
      historyDate('Recorded on', row.created_at),
    ],
  },
  {
    title: 'Withdrawals', icon: 'arrow-up-right', resultKey: 'requests',
    fetch: AuthAPI.getWalletWithdrawalsApi,
    details: (row) => [
      [row.request_code, row.method === 'upi' ? 'UPI' : row.method === 'bank' ? 'Bank transfer' : null].filter(Boolean).join(' · '),
      historyDate('Requested on', row.requested_at),
      historyDate('Paid on', row.paid_at),
      row.net_amount != null ? `Net payout ₹${row.net_amount}` : null,
      row.payout_reference ? `Payout reference ${row.payout_reference}` : null,
      row.rejection_reason,
    ],
  },
];

function WalletHistorySection({ section, refreshVersion }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const requestVersion = useRef(0);

  const loadPage = useCallback(async (page) => {
    const version = ++requestVersion.current;
    setBusy(true);
    setError('');
    const result = await section.fetch({ page, perPage: PER_PAGE });
    if (version !== requestVersion.current) return;
    if (result.ok) {
      setRows((previous) => page === 1 ? result[section.resultKey] : [...previous, ...result[section.resultKey]]);
      setMeta(result.meta);
    } else {
      setError(result.message || 'Unable to load history.');
    }
    setBusy(false);
  }, [section]);

  useFocusEffect(useCallback(() => {
    loadPage(1);
    return () => { requestVersion.current += 1; };
  }, [loadPage, refreshVersion]));

  const hasMore = meta && meta.current_page < meta.last_page;
  return (
    <>
      <Text style={[S.sectionTitle, nativeDark && { color: theme.text }]}>{section.title}</Text>
      {rows.map((row) => (
        <View key={row.id} style={[S.planCardRow, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
          <View style={[S.moduleIconWrap, { backgroundColor: '#FFF7ED' }]}>
            <Feather name={section.icon} size={19} color="#EA580C" />
          </View>
          <View style={S.planCardBody}>
            {row.status ? <Text style={[S.moduleLabel, nativeDark && { color: theme.textSecondary }]}>{row.status}</Text> : null}
            <Text style={[S.planCardPrice, nativeDark && { color: theme.text } ]}>₹{row.amount}</Text>
            {section.details(row).map((detail, index) => detail ? (
              <Text key={index} style={[S.planCardMetaValue, nativeDark && { color: theme.text }]}>{detail}</Text>
            ) : null)}
          </View>
        </View>
      ))}
      {busy ? <ActivityIndicator color="#dc2626" /> : null}
      {!busy && (error || rows.length === 0) ? (
        <View style={[S.emptyBox, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
          <Text style={[S.emptyText, nativeDark && { color: theme.textSecondary }]}>{error || 'No records found.'}</Text>
        </View>
      ) : null}
      {!busy && (error || hasMore) ? (
        <TouchableOpacity onPress={() => loadPage(error ? 1 : meta.current_page + 1)} style={[S.filterChip, { alignSelf: 'center', marginTop: 8 }]}>
          <Text style={S.filterChipText}>{error ? 'Retry' : 'Load more'}</Text>
        </TouchableOpacity>
      ) : null}
    </>
  );
}

const isPlanExpired = (expiresAt) => {
  if (!expiresAt) return false;
  const t = new Date(`${expiresAt}T23:59:59`).getTime();
  return !Number.isNaN(t) && Date.now() > t;
};

function PaymentHistoryScreen__Inner({ navigation }) {
  const { isDark, theme } = useTheme();
  const nativeDark = Platform.OS !== 'web' && isDark;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [walletRefreshVersion, setWalletRefreshVersion] = useState(0);
  const [activeFilter, setActiveFilter] = useState('all');
  const [currentPlans, setCurrentPlans] = useState([]); // [{module, plan_name, price, purchased_at, expires_at}]
  const [transactions, setTransactions] = useState([]);  // API rows (ya fallback local rows)
  const [statusFilter, setStatusFilter] = useState('all');
  const [meta, setMeta] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [usingFallback, setUsingFallback] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const { showToast } = useToast();
  const [invoiceBusyId, setInvoiceBusyId] = useState(null);
  const [invoiceView, setInvoiceView] = useState(null);   // { html, name, txn } — View Invoice popup

  // ✅ Paid payment ka invoice (PDF) — GET /payment-history ki row se banta hai
  const handleInvoice = useCallback(async (txn) => {
    const key = String(txn.payment_id);
    if (invoiceBusyId) return;
    setInvoiceBusyId(key);
    try {
      const user = (await UserStore.getCurrentUser()) || {};
      const logoSrc = await loadInvoiceLogo();
      const html = buildSubscriptionInvoiceHtml(txn, user, logoSrc);
      const res = await downloadInvoicePdf(html, getPaymentInvoiceNo(txn));
      showToast(res.message || (res.ok ? 'Invoice ready.' : 'Unable to generate the invoice.'), res.ok ? 'success' : 'error');
    } finally {
      setInvoiceBusyId(null);
    }
  }, [invoiceBusyId, showToast]);

  // ✅ Invoice ko download kiye bina app ke andar dekho (same HTML jo PDF me jaata hai)
  const handleViewInvoice = useCallback(async (txn) => {
    const key = `view-${txn.payment_id}`;
    if (invoiceBusyId) return;
    setInvoiceBusyId(key);
    try {
      const user = (await UserStore.getCurrentUser()) || {};
      const logoSrc = await loadInvoiceLogo();
      const html = buildSubscriptionInvoiceHtml(txn, user, logoSrc);
      setInvoiceView({ html, name: getPaymentInvoiceNo(txn), txn });
    } catch (_) {
      showToast('Unable to open the invoice.', 'error');
    } finally {
      setInvoiceBusyId(null);
    }
  }, [invoiceBusyId, showToast]);

  const handleEmailInvoice = useCallback(async (txn) => {
    const key = `email-${txn.payment_id}`;
    if (invoiceBusyId) return;
    setInvoiceBusyId(key);
    try {
      const res = await sendInvoiceEmailCopy(txn);
      showToast(res.message || (res.ok ? 'Invoice sent to your email.' : 'Could not send invoice email.'), res.ok ? 'success' : 'error');
    } catch (_) {
      showToast('Could not send invoice email.', 'error');
    } finally {
      setInvoiceBusyId(null);
    }
  }, [invoiceBusyId, showToast]);

  const downloadFromViewer = useCallback(async () => {
    if (!invoiceView || invoiceBusyId) return;
    setInvoiceBusyId('viewer');
    try {
      const res = await downloadInvoicePdf(invoiceView.html, invoiceView.name);
      showToast(res.message || (res.ok ? 'Invoice ready.' : 'Unable to generate the invoice.'), res.ok ? 'success' : 'error');
    } finally {
      setInvoiceBusyId(null);
    }
  }, [invoiceView, invoiceBusyId, showToast]);

  const emailFromViewer = useCallback(async () => {
    if (!invoiceView?.txn || invoiceBusyId) return;
    return handleEmailInvoice(invoiceView.txn);
  }, [invoiceView, invoiceBusyId, handleEmailInvoice]);

  const loadCurrentPlans = useCallback(async () => {
    const user = await UserStore.getCurrentUser();
    const plans = [];
    if (user?.subscription_plan?.plan_name) {
      plans.push({
        module: 'role',
        plan_name: user.subscription_plan.plan_name,
        price: user.subscription_plan.price,
        purchased_at: user.subscription_plan.purchased_at,
        expires_at: user.subscription_plan.expires_at,
      });
    }
    if (user?.ad_subscription?.plan_name) {
      plans.push({
        module: 'ads',
        plan_name: user.ad_subscription.plan_name,
        price: user.ad_subscription.price,
        purchased_at: user.ad_subscription.purchased_at,
        expires_at: user.ad_subscription.expires_at,
      });
    }
    if (user?.ecome_subscription?.plan_name) {
      plans.push({
        module: 'ecom',
        plan_name: user.ecome_subscription.plan_name,
        price: user.ecome_subscription.price,
        purchased_at: user.ecome_subscription.purchased_at,
        expires_at: user.ecome_subscription.expires_at,
      });
    }
    if (user?.quiz_subscription_plan?.plan_name || user?.quiz_subscription_expiry) {
      plans.push({
        module: 'quiz',
        plan_name: user?.quiz_subscription_plan?.plan_name || 'Quiz Subscription',
        price: user?.quiz_subscription_plan?.price,
        purchased_at: user?.quiz_subscription_plan?.purchased_at,
        expires_at: user?.quiz_subscription_expiry,
      });
    }
    setCurrentPlans(plans);
  }, []);

  // Local (purana) payment_history ko API-row shape me convert karta hai — sirf fallback ke liye
  const mapLocalTxn = (t, idx) => ({
    payment_id: `local-${idx}`,
    module: t.module || 'role',
    plan: { title: t.plan_name || 'Subscription Plan' },
    amount: t.amount,
    status: (() => {
      const st = String(t.status || '').toLowerCase();
      if (['success', 'paid', 'completed'].includes(st)) return 'paid';
      if (['failed', 'error'].includes(st)) return 'failed';
      return 'created';
    })(),
    purchase_date: t.date,
    start_date: null,
    end_date: null,
    validity_status: null,
  });

  const fetchPage = useCallback(async (page, moduleKey, stKey) => {
    return UserStore.getPaymentHistory({
      module: moduleKey,
      status: stKey,
      page,
      per_page: PER_PAGE,
    });
  }, []);

  const load = useCallback(async () => {
    await loadCurrentPlans();
    const res = await fetchPage(1, activeFilter, statusFilter);
    if (res?.ok) {
      setTransactions(res.items);
      setMeta(res.meta);
      setSummary(res.summary);
      setUsingFallback(false);
      setErrorMsg('');
    } else {
      // API fail -> local history dikhao, par user ko bata do
      const paymentSummary = await UserStore.getPaymentSummary();
      const local = Array.isArray(paymentSummary?.payment_history) ? paymentSummary.payment_history : [];
      setTransactions(local.map(mapLocalTxn));
      setMeta(null);
      setSummary(null);
      setUsingFallback(true);
      setErrorMsg(res?.isAuth ? 'Session expired. Please login again.' : (res?.message || 'Could not load the payment history.'));
    }
    setLoading(false);
    setRefreshing(false);
  }, [activeFilter, statusFilter, fetchPage, loadCurrentPlans]);

  const loadMore = useCallback(async () => {
    if (loadingMore || usingFallback || !meta || meta.current_page >= meta.last_page) return;
    setLoadingMore(true);
    const res = await fetchPage(meta.current_page + 1, activeFilter, statusFilter);
    if (res?.ok) {
      setTransactions((prev) => [...prev, ...res.items]);
      setMeta(res.meta);
      setSummary(res.summary || summary);
    }
    setLoadingMore(false);
  }, [loadingMore, usingFallback, meta, fetchPage, activeFilter, statusFilter, summary]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const onRefresh = () => {
    setRefreshing(true);
    setWalletRefreshVersion((version) => version + 1);
    load();
  };

   const filteredPlans = activeFilter === 'all' ? currentPlans : currentPlans.filter((p) => p.module === activeFilter);
  // Payment status (API): created / paid / failed
  const paymentBadge = (status) => {
    const st = String(status || '').toLowerCase();
    if (st === 'paid') return [S.badgeSuccess, S.badgeSuccessText, 'Paid'];
    if (st === 'failed') return [S.badgeFailed, S.badgeFailedText, 'Failed'];
    return [S.badgePending, S.badgePendingText, 'Pending'];
  };

   return (
    <SafeAreaView style={{ flex: 1 }} edges={['left', 'right', 'bottom']}>
      <View style={[S.root, Platform.OS !== 'web' && isDark && { backgroundColor: theme.pageBg }]}>
        <ModuleWebHeader title="Payment History" navigation={navigation} />
        {Platform.OS !== 'web' && (
          <ImageBackground
            source={require('../assets/images/profile-red.png')}
            style={S.headerImageWrap}
            imageStyle={S.headerImageInner}
            resizeMode="cover"
          >
            <TouchableOpacity onPress={() => navigation.goBack()} style={S.headerBackBtn}>
              <Feather name="arrow-left" size={20} color="#ffffff" />
              <Text style={S.headerBackBtnText}>Back</Text>
            </TouchableOpacity>
            <Text style={S.headerTitle}>Payment History</Text>
            <View style={{ width: 70 }} />
          </ImageBackground>
        )}
        {loading ? (
          <ActivityIndicator color="#dc2626" style={{ marginTop: 40 }} />
        ) : (
          <ScrollView
            contentContainerStyle={[S.scrollContent, { paddingBottom: 90 }, Platform.OS !== 'web' && isDark && { backgroundColor: theme.pageBg }]}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#dc2626']} tintColor="#dc2626" />}
          >
            {/* Filter chips */}
            <View style={S.filterRow}>
              {FILTERS.map((f) => (
                <TouchableOpacity
                  key={f.key}
                  onPress={() => { setLoading(true); setActiveFilter(f.key); }}
                  style={[S.filterChip, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }, activeFilter === f.key && S.filterChipActive]}
                  activeOpacity={0.8}
                >
                  <Text style={[S.filterChipText, nativeDark && { color: theme.textSecondary }, activeFilter === f.key && S.filterChipTextActive]}>{f.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Current Plans (across modules) */}
            <Text style={[S.sectionTitle, nativeDark && { color: theme.text }]}>Current Plans</Text>
            {filteredPlans.length === 0 ? (
              <View style={[S.emptyBox, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                <Feather name="inbox" size={28} color="#C7CBD4" />
                <Text style={[S.emptyText, nativeDark && { color: theme.textSecondary }]}>There is no active plan in this category.</Text>
              </View>
            ) : (
              filteredPlans.map((p, idx) => {
                const meta = MODULES[p.module] || MODULES.role;
                const expired = isPlanExpired(p.expires_at);
                const start = formatDateTime(p.purchased_at);
                const end = formatDateTime(p.expires_at);
                return (
                  <View key={`${p.module}_${idx}`} style={[S.planCardRow, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                    <View style={[S.moduleIconWrap, { backgroundColor: meta.bg }]}>
                      <Feather name={meta.icon} size={19} color={meta.color} />
                    </View>
                    <View style={S.planCardBody}>
                      <Text style={[S.moduleLabel, nativeDark && { color: theme.textMuted }]}>{meta.label}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={[S.planCardName, nativeDark && { color: theme.text }]} numberOfLines={1}>{p.plan_name}</Text>
                        {p.price != null ? <Text style={[S.planCardPrice, nativeDark && { color: '#fb923c' }]}>₹{p.price}</Text> : null}
                      </View>

                      <View style={S.planCardMetaRow}>
                        <View>
                          <Text style={[S.planCardMetaLabel, nativeDark && { color: theme.textMuted }]}>Started</Text>
                          <Text style={[S.planCardMetaValue, nativeDark && { color: theme.textSecondary }]}>{start.date}{start.time ? ` · ${start.time}` : ''}</Text>
                        </View>
                        <View>
                          <Text style={[S.planCardMetaLabel, nativeDark && { color: theme.textMuted }]}>Ends</Text>
                          <Text style={[S.planCardMetaValue, nativeDark && { color: theme.textSecondary }]}>{end.date}{end.time ? ` · ${end.time}` : ''}</Text>
                        </View>
                      </View>

                      <View style={[S.statusPill, expired ? S.statusPillExpired : S.statusPillActive, { marginTop: 8 }]}>
                        <Text style={[S.statusPillText, { color: expired ? '#B91C1C' : '#15803D' }]}>
                          {expired ? 'Expired' : 'Active'}
                        </Text>
                      </View>
                    </View>
                  </View>
                );
              })
            )}

            {/* All Transactions — GET /payment-history */}
            <Text style={[S.sectionTitle, nativeDark && { color: theme.text }]}>Subscription Payments</Text>

            {/* Status filter */}
            <View style={S.filterRow}>
              {STATUS_FILTERS.map((f) => (
                <TouchableOpacity
                  key={f.key}
                  onPress={() => { setLoading(true); setStatusFilter(f.key); }}
                  style={[S.filterChip, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }, statusFilter === f.key && S.filterChipActive]}
                  activeOpacity={0.8}
                >
                  <Text style={[S.filterChipText, nativeDark && { color: theme.textSecondary }, statusFilter === f.key && S.filterChipTextActive]}>{f.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {usingFallback && errorMsg ? (
              <View style={S.noteBox}>
                <Text style={S.noteText}>{errorMsg} Abhi phone me saved history dikh rahi hai.</Text>
              </View>
            ) : null}

            {summary ? (
              <Text style={[S.planCardMetaLabel, { marginBottom: 10 }]}>
                {summary.total_records ?? 0} payment{Number(summary.total_records) === 1 ? '' : 's'} · Paid total ₹{Number(summary.paid_amount || 0).toLocaleString('en-IN')}
              </Text>
            ) : null}

            {transactions.length === 0 ? (
                <View style={[S.emptyBox, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                <Feather name="file-text" size={28} color="#C7CBD4" />
                <Text style={[S.emptyText, nativeDark && { color: theme.textSecondary }]}>No transaction records found yet.</Text>
              </View>
            ) : (
              transactions.map((t, idx) => {
                const meta2 = MODULES[t.module] || MODULES.role;
                const [pillBg, pillTxt, pillLabel] = paymentBadge(t.status);
                const purchased = formatDateTime(t.purchase_date || t.created_at);
                const hasValidity = Boolean(t.validity_status);
                const expired = t.validity_status === 'expired';
                const startLabel = t.start_date ? formatDateTime(t.start_date).date : '—';
                const endLabel = t.end_date
                  ? formatDateTime(t.end_date).date
                  : (hasValidity ? 'No expiry' : '—');
                return (
                  <View key={String(t.payment_id ?? idx)} style={[S.planCardRow, nativeDark && { backgroundColor: theme.card, borderColor: theme.cardBorder }]}>
                    <View style={[S.moduleIconWrap, { backgroundColor: meta2.bg }]}>
                      <Feather name={meta2.icon} size={19} color={meta2.color} />
                    </View>
                    <View style={S.planCardBody}>
                      <Text style={[S.moduleLabel, nativeDark && { color: theme.textMuted }]}>{t.module_label || meta2.label}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={[S.planCardName, nativeDark && { color: theme.text }]} numberOfLines={1}>{t.plan?.title || 'Subscription Plan'}</Text>
                        {t.amount != null ? <Text style={[S.planCardPrice, nativeDark && { color: '#fb923c' }]}>₹{t.amount}</Text> : null}
                      </View>

                      <View style={S.planCardMetaRow}>
                        <View>
                          <Text style={[S.planCardMetaLabel, nativeDark && { color: theme.textMuted }]}>Paid on</Text>
                          <Text style={[S.planCardMetaValue, nativeDark && { color: theme.textSecondary }]}>{purchased.date}{purchased.time ? ` · ${purchased.time}` : ''}</Text>
                        </View>
                        <View>
                          <Text style={[S.planCardMetaLabel, nativeDark && { color: theme.textMuted }]}>Validity</Text>
                         <><Text style={[S.planCardMetaValue, nativeDark && { color: theme.textSecondary }]}>{startLabel}</Text><Text style={[S.planCardMetaValue, nativeDark && { color: theme.textSecondary }]}>→ {endLabel}</Text></>
                        </View>
                      </View>

                      <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
                        <View style={[S.statusPill, pillBg]}>
                          <Text style={[S.statusPillText, pillTxt]}>{pillLabel}</Text>
                        </View>
                        {hasValidity ? (
                          <View style={[S.statusPill, expired ? S.statusPillExpired : S.statusPillActive]}>
                            <Text style={[S.statusPillText, { color: expired ? '#B91C1C' : '#15803D' }]}>
                              {expired ? 'Expired' : 'Active'}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      {canInvoicePayment(t) ? (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        <TouchableOpacity
                          onPress={() => handleViewInvoice(t)}
                          disabled={!!invoiceBusyId}
                          activeOpacity={0.8}
                          style={{ marginTop: 10, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: '#fecaca' }}
                        >
                          <Feather name="eye" size={13} color="#dc2626" />
                          <Text style={{ color: '#dc2626', fontSize: 12, fontWeight: '700' }}>
                            {invoiceBusyId === `view-${t.payment_id}` ? 'Opening…' : 'View Invoice'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleInvoice(t)}
                          disabled={invoiceBusyId === String(t.payment_id)}
                          activeOpacity={0.8}
                          style={{ marginTop: 10, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca' }}
                        >
                          <Feather name="download" size={13} color="#dc2626" />
                          <Text style={{ color: '#dc2626', fontSize: 12, fontWeight: '700' }}>
                            {invoiceBusyId === String(t.payment_id) ? 'Preparing…' : 'Download Invoice'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleEmailInvoice(t)}
                          disabled={invoiceBusyId === `email-${t.payment_id}`}
                          activeOpacity={0.8}
                          style={{ marginTop: 10, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, backgroundColor: '#eff6ff', borderWidth: 1, borderColor: '#bfdbfe' }}
                        >
                          <Feather name="mail" size={13} color="#2563eb" />
                          <Text style={{ color: '#2563eb', fontSize: 12, fontWeight: '700' }}>
                            {invoiceBusyId === `email-${t.payment_id}` ? 'Sending…' : 'Email Copy'}
                          </Text>
                        </TouchableOpacity>
                        </View>
                      ) : null}
                      {t.status === 'failed' && t.failure_description ? (
                        <Text style={[S.planCardMetaLabel, { marginTop: 6 }]} numberOfLines={2}>{t.failure_description}</Text>
                      ) : null}
                    </View>
                  </View>
                );
              })
            )}

            {!usingFallback && meta && meta.current_page < meta.last_page ? (
              <TouchableOpacity
                onPress={loadMore}
                disabled={loadingMore}
                style={[S.filterChip, { alignSelf: 'center', marginTop: 8 }]}
                activeOpacity={0.8}
              >
                {loadingMore
                  ? <ActivityIndicator color="#dc2626" size="small" />
                  : <Text style={S.filterChipText}>Load more</Text>}
              </TouchableOpacity>
            ) : null}
            {walletHistorySections.map((section) => (
              <WalletHistorySection key={section.title} section={section} refreshVersion={walletRefreshVersion} />
            ))}
          </ScrollView>
        )}
      </View>
      <AppNavbar navigation={navigation} activeScreen="PaymentHistory" hideTopHeader={true} />
      <InvoiceViewerModal
        visible={!!invoiceView}
        html={invoiceView?.html}
        title={invoiceView?.name ? `Invoice ${invoiceView.name}` : 'Invoice'}
        onClose={() => setInvoiceView(null)}
        onDownload={downloadFromViewer}
        downloading={invoiceBusyId === 'viewer'}
        onEmail={emailFromViewer}
        emailing={invoiceBusyId === (invoiceView?.txn ? `email-${invoiceView.txn.payment_id}` : 'emailing')}
      />
    </SafeAreaView>
  );
}


// Desktop web par ye page hamesha sidebar wale shell (QuickMenu) ke andar khulta hai
export default function PaymentHistoryScreen(props) {
  const redirecting = useQuickMenuRedirect(props.navigation, 'PaymentHistory');
  if (redirecting) return null;
  return <PaymentHistoryScreen__Inner {...props} />;
}
